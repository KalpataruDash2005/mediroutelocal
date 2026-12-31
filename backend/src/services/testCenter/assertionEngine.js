/**
 * Expected vs Actual Assertion Engine.
 * Never marks a scenario PASS merely because HTTP 200 was returned;
 * evaluates explicit behavioural assertions from scenario configuration.
 */
export function evaluateScenarioAssertions({ scenario, simulation, routingResult, events = [] }) {
  const expected = scenario.expected_outcomes ?? {};
  const assertions = [];

  // 1. Initial Route Availability
  const hasInitialRoute = Boolean(simulation.initial_route?.geometry?.length >= 2);
  assertions.push({
    metric: 'Initial route calculated',
    expected: 'Valid Valhalla route geometry',
    actual: hasInitialRoute ? `${simulation.initial_route.distanceKm} km (${simulation.initial_route.durationSeconds}s)` : 'No route returned',
    comparisonRule: 'geometry.length >= 2',
    difference: hasInitialRoute ? '0' : 'Missing geometry',
    status: hasInitialRoute ? 'PASS' : 'BLOCKED',
    evidence: hasInitialRoute ? 'Valhalla returned valid road polyline' : 'Routing provider unavailable or no road path',
  });

  // 2. Rerouting Triggered (if expected by scenario)
  if (expected.reroutingTriggered !== undefined) {
    const actualRerouted = simulation.reroute_count > 0;
    const pass = Boolean(expected.reroutingTriggered) === actualRerouted;
    assertions.push({
      metric: 'Rerouting triggered',
      expected: expected.reroutingTriggered ? 'Yes' : 'No',
      actual: actualRerouted ? `Yes (${simulation.reroute_count}x)` : 'No',
      comparisonRule: 'reroute_count > 0 === expected',
      difference: pass ? '0' : `Expected ${expected.reroutingTriggered}, got ${actualRerouted}`,
      status: pass ? 'PASS' : 'FAIL',
      evidence: `reroute_count=${simulation.reroute_count}`,
    });
  }

  // 3. Blockage Avoidance Verified (geometry check, not just request flag)
  if (expected.blockageAvoided !== undefined) {
    const verified = routingResult?.avoidanceVerified;
    const clearance = routingResult?.minHurdleClearanceM;
    const status = verified === undefined ? 'NOT_RUN' : verified === expected.blockageAvoided ? 'PASS' : 'FAIL';
    assertions.push({
      metric: 'Road blockage avoided',
      expected: expected.blockageAvoided ? 'New geometry clears hurdle > 25m' : 'Unavoidable / blocked',
      actual: clearance !== undefined && clearance !== null ? `Min clearance ${clearance}m` : 'Not evaluated',
      comparisonRule: 'minHurdleClearanceM > 25m',
      difference: clearance !== undefined && clearance !== null ? `${clearance}m` : '—',
      status,
      evidence: routingResult?.error || `avoidanceVerified=${verified}`,
    });
  }

  // 4. GPS Stale / Loss / Invalid Detection
  if (expected.gpsConditionHandled) {
    const target = expected.gpsConditionHandled;
    const matched = events.some((e) => e.payload?.condition === target || e.payload?.rejected || e.payload?.signalStatus === target);
    assertions.push({
      metric: `GPS condition (${target})`,
      expected: `Detected and handled (${target})`,
      actual: matched ? 'Handled in pipeline' : 'Not detected',
      comparisonRule: 'event logged with condition/status',
      difference: matched ? '0' : 'Missing handling event',
      status: matched ? 'PASS' : 'FAIL',
      evidence: `Checked ${events.length} execution events`,
    });
  }

  // 5. Route Deviation Detection
  if (expected.deviationDetected !== undefined) {
    const detected = simulation.deviation_count > 0;
    const pass = Boolean(expected.deviationDetected) === detected;
    assertions.push({
      metric: 'Route deviation detected',
      expected: expected.deviationDetected ? 'Yes' : 'No',
      actual: detected ? `Yes (${simulation.deviation_count} fixes)` : 'No',
      comparisonRule: 'deviation_count > 0',
      difference: pass ? '0' : `deviation_count=${simulation.deviation_count}`,
      status: pass ? 'PASS' : 'FAIL',
      evidence: `OFF_ROUTE_M=50m, OFF_ROUTE_FIXES=2`,
    });
  }

  // 6. Routing API Response Latency
  if (Number.isFinite(expected.maxRoutingMs)) {
    const actualMs = routingResult?.responseMs ?? null;
    const pass = actualMs !== null && actualMs <= expected.maxRoutingMs;
    assertions.push({
      metric: 'Routing API response time',
      expected: `<= ${expected.maxRoutingMs} ms`,
      actual: actualMs !== null ? `${actualMs} ms` : 'N/A',
      comparisonRule: 'responseMs <= maxRoutingMs',
      difference: actualMs !== null ? `${actualMs - expected.maxRoutingMs} ms` : '—',
      status: actualMs === null ? 'NOT_RUN' : pass ? 'PASS' : 'FAIL',
      evidence: `Measured Valhalla roundtrip`,
    });
  }

  const statuses = assertions.map((a) => a.status);
  let overallResult = 'PASS';
  if (statuses.includes('BLOCKED') && !hasInitialRoute) overallResult = 'BLOCKED';
  else if (statuses.every((s) => s === 'NOT_RUN')) overallResult = 'NOT_RUN';
  else if (statuses.includes('FAIL') && statuses.includes('PASS')) overallResult = 'PARTIAL';
  else if (statuses.includes('FAIL')) overallResult = 'FAIL';

  return { assertions, overallResult };
}
