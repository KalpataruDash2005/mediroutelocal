import * as testRepo from '../../repositories/postgres/testCenter.js';
import { conflict, notFound } from '../../utils/errors.js';
import { evaluateScenarioAssertions } from './assertionEngine.js';
import { initializeSimulation, tickSimulation } from './simulationEngine.js';

const GPS_HURDLE_MAP = {
  gps_loss: 'lost',
  gps_delay: 'delayed',
  gps_drift: 'drift',
  gps_jump: 'jump',
  gps_stale: 'stale',
  gps_invalid: 'invalid',
  gps_duplicate: 'duplicate',
  gps_out_of_order: 'out_of_order',
  route_deviation: 'route_deviation',
};

export async function runScenarioExecution({ scenarioId, groupId = null, environment = 'simulation', userId }) {
  const scenario = await testRepo.getScenario(scenarioId);
  if (!scenario) throw notFound('Test scenario not found.');

  const exec = await testRepo.createExecution(
    {
      scenarioId: scenario.id,
      groupId,
      environment,
      status: 'RUNNING',
      result: 'NOT_RUN',
      config: {
        vehicleConfig: scenario.vehicle_config,
        routeConfig: scenario.route_config,
        hurdles: scenario.hurdles,
      },
      expectedOutput: scenario.expected_outcomes,
      startedAt: new Date().toISOString(),
    },
    userId,
  );

  let seq = 0;
  const logEvent = async (eventType, level, message, payload = {}) => {
    seq += 1;
    return testRepo.appendExecutionEvent(exec.id, { seq, eventType, level, message, payload });
  };

  try {
    await logEvent('execution_started', 'info', `Started scenario ${scenario.code}: ${scenario.name}`);

    const { simulation, routingResponseMs, routingError } = await initializeSimulation(
      {
        scenarioId: scenario.id,
        environment,
        origin: scenario.origin,
        destination: scenario.destination,
        vehicleConfig: scenario.vehicle_config,
        hurdles: scenario.hurdles,
      },
      userId,
    );

    await testRepo.updateExecution(exec.id, { simulation_id: simulation.id });

    if (routingError) {
      await logEvent('routing_error', 'error', `Initial Valhalla route failed: ${routingError}`, { routingResponseMs });
      const { assertions, overallResult } = evaluateScenarioAssertions({
        scenario,
        simulation,
        routingResult: { ok: false, error: routingError, responseMs: routingResponseMs },
        events: [],
      });
      return testRepo.updateExecution(exec.id, {
        status: 'BLOCKED',
        result: overallResult,
        assertions,
        failure_reason: routingError,
        metrics: { routingResponseMs },
        ended_at: new Date().toISOString(),
      });
    }

    await logEvent('initial_route', 'info', `Calculated initial route (${simulation.initial_route.distanceKm} km, ${simulation.initial_route.durationSeconds}s)`, {
      routingResponseMs,
    });

    await tickSimulation(simulation.id, { action: 'start' });

    const totalSteps = Math.min(12, Math.max(4, (simulation.gps_points?.length ?? 5) - 1));
    const hurdles = Array.isArray(scenario.hurdles) ? scenario.hurdles : [];
    let latestReroute = null;
    const collectedEvents = [];

    for (let step = 1; step <= totalSteps; step += 1) {
      // Check if execution was cancelled externally
      const fresh = await testRepo.getExecution(exec.id);
      if (fresh?.status === 'CANCELLED') {
        await logEvent('execution_cancelled', 'warn', 'Execution cancelled by Super Admin.');
        return fresh;
      }

      const activeGpsHurdle = hurdles.find(
        (h) => GPS_HURDLE_MAP[h.type] && step >= (h.activateAtStep ?? 2) && step < (h.activateAtStep ?? 2) + (h.durationSteps ?? 3),
      );
      const gpsCondition = activeGpsHurdle ? GPS_HURDLE_MAP[activeGpsHurdle.type] : 'normal';

      // If a road blockage hurdle activates at this step and has no coords, place it on the route midpoint
      const activatingRoadHurdle = hurdles.find(
        (h) => !GPS_HURDLE_MAP[h.type] && step === (h.activateAtStep ?? 2),
      );
      if (activatingRoadHurdle && (!Number.isFinite(activatingRoadHurdle.latitude) || !Number.isFinite(activatingRoadHurdle.longitude))) {
        const geom = simulation.initial_route?.geometry ?? [];
        const mid = geom[Math.floor(geom.length / 2)] ?? [scenario.origin.latitude, scenario.origin.longitude];
        activatingRoadHurdle.latitude = mid[0];
        activatingRoadHurdle.longitude = mid[1];
        const injectRes = await tickSimulation(simulation.id, { action: 'inject_hurdle', hurdle: activatingRoadHurdle });
        if (injectRes.reroute) latestReroute = injectRes.reroute;
        const ev = await logEvent('hurdle_injected', 'warn', `Activated hurdle ${activatingRoadHurdle.type} at [${mid[0].toFixed(5)}, ${mid[1].toFixed(5)}]`, {
          hurdle: activatingRoadHurdle,
          reroute: injectRes.reroute ? { ok: injectRes.reroute.ok, responseMs: injectRes.reroute.responseMs, avoidanceVerified: injectRes.reroute.avoidanceVerified } : null,
        });
        collectedEvents.push(ev);
      }

      const tickRes = await tickSimulation(simulation.id, {
        action: 'step_forward',
        gpsCondition,
      });
      if (tickRes.reroute) latestReroute = tickRes.reroute;

      const ev = await logEvent('gps_step', tickRes.rejected ? 'warn' : 'info', tickRes.eventNote || `GPS step ${step}/${totalSteps} (${gpsCondition})`, {
        step,
        condition: gpsCondition,
        rejected: Boolean(tickRes.rejected),
        signalStatus: tickRes.simulation.gps_signal_status,
      });
      collectedEvents.push(ev);
    }

    const finalSim = await testRepo.getSimulation(simulation.id);
    await tickSimulation(simulation.id, { action: 'stop' });

    const { assertions, overallResult } = evaluateScenarioAssertions({
      scenario,
      simulation: finalSim,
      routingResult: latestReroute ?? { ok: true, responseMs: routingResponseMs },
      events: collectedEvents,
    });

    const initialFuel = finalSim.initial_route?.fuel ?? null;
    const currentFuel = finalSim.current_route?.fuel ?? null;
    const routingComparison = {
      initialRoute: finalSim.initial_route
        ? {
            distanceKm: finalSim.initial_route.distanceKm,
            durationSeconds: finalSim.initial_route.durationSeconds,
            geometry: finalSim.initial_route.geometry,
          }
        : null,
      finalRoute: finalSim.current_route
        ? {
            distanceKm: finalSim.current_route.distanceKm,
            durationSeconds: finalSim.current_route.durationSeconds,
            geometry: finalSim.current_route.geometry,
          }
        : null,
      rerouteCount: finalSim.reroute_count,
      deviationCount: finalSim.deviation_count,
      avoidanceVerified: latestReroute?.avoidanceVerified ?? null,
      minHurdleClearanceM: latestReroute?.minHurdleClearanceM ?? null,
    };

    const fuelComparison =
      initialFuel && currentFuel
        ? {
            initial: initialFuel,
            final: currentFuel,
            distanceDiffKm: Math.round((currentFuel.distanceKm - initialFuel.distanceKm) * 1000) / 1000,
            fuelDiffLiters: Math.round((currentFuel.estimatedFuelLiters - initialFuel.estimatedFuelLiters) * 1000) / 1000,
            co2DiffKg: Math.round((currentFuel.estimatedCo2Kg - initialFuel.estimatedCo2Kg) * 1000) / 1000,
            note: 'Estimated from route distance and configured consumption; not live vehicle telemetry.',
          }
        : null;

    await logEvent('execution_completed', overallResult === 'PASS' ? 'info' : 'warn', `Execution finished with result: ${overallResult}`);

    return testRepo.updateExecution(exec.id, {
      status: overallResult === 'BLOCKED' ? 'BLOCKED' : overallResult === 'FAIL' ? 'FAILED' : 'COMPLETED',
      result: overallResult,
      actual_output: {
        rerouteCount: finalSim.reroute_count,
        deviationCount: finalSim.deviation_count,
        gpsSignalStatus: finalSim.gps_signal_status,
      },
      assertions,
      routing_comparison: routingComparison,
      fuel_comparison: fuelComparison,
      metrics: {
        routingResponseMs,
        reroutingResponseMs: latestReroute?.responseMs ?? null,
        totalSteps,
      },
      ended_at: new Date().toISOString(),
    });
  } catch (err) {
    await logEvent('execution_error', 'error', err.message || 'Execution failed');
    return testRepo.updateExecution(exec.id, {
      status: 'FAILED',
      result: 'FAIL',
      failure_reason: err.message,
      ended_at: new Date().toISOString(),
    });
  }
}

export async function runGroupExecution({ groupId, userId }) {
  const group = await testRepo.getGroup(groupId);
  if (!group) throw notFound('Test group not found.');
  const scenarios = group.scenarios ?? [];
  if (scenarios.length === 0) throw conflict('Test group has no scenarios.');

  const results = [];
  if (group.execution_mode === 'parallel') {
    const concurrency = Math.min(5, Math.max(1, group.max_concurrency || 2));
    for (let i = 0; i < scenarios.length; i += concurrency) {
      const batch = scenarios.slice(i, i + concurrency);
      const batchRes = await Promise.all(
        batch.map((s) => runScenarioExecution({ scenarioId: s.id, groupId: group.id, userId })),
      );
      results.push(...batchRes);
    }
  } else {
    for (const s of scenarios) {
      const res = await runScenarioExecution({ scenarioId: s.id, groupId: group.id, userId });
      results.push(res);
    }
  }
  return { group, executions: results };
}

export async function cancelExecution(executionId) {
  const exec = await testRepo.getExecution(executionId);
  if (!exec) throw notFound('Execution not found.');
  if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(exec.status)) {
    return exec;
  }
  return testRepo.updateExecution(executionId, {
    status: 'CANCELLED',
    result: exec.result === 'NOT_RUN' ? 'BLOCKED' : exec.result,
    failure_reason: 'Cancelled by Super Admin.',
    ended_at: new Date().toISOString(),
  });
}
