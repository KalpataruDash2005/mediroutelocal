import express, { Router } from 'express';
import { authorizePermission } from '../middlewares/authorizePermission.js';
import { validateRequest } from '../middlewares/validateRequest.js';
import * as testRepo from '../repositories/postgres/testCenter.js';
import * as executionService from '../services/testCenter/executionService.js';
import * as secPerfService from '../services/testCenter/securityAndPerfService.js';
import * as simEngine from '../services/testCenter/simulationEngine.js';
import { conflict, notFound } from '../utils/errors.js';
import { ok } from '../utils/respond.js';
import * as schemas from '../validators/testCenter.js';
import { authenticated } from './guard.js';

export function testCenterRoutes() {
  const router = Router();
  router.use(express.json({ limit: '64kb' }));
  // Strictly SUPER_ADMIN only (platform:manage permission)
  router.use(...authenticated, authorizePermission('platform:manage'));

  // Overview & Production Monitoring (strictly separated)
  router.get('/overview', async (_req, res) => {
    const [simulation, production] = await Promise.all([
      testRepo.getOverviewMetrics(),
      testRepo.getProductionMonitoringSummary(),
    ]);
    ok(res, { simulation, production });
  });

  router.get('/monitoring', async (_req, res) => {
    ok(res, await testRepo.getProductionMonitoringSummary());
  });

  // Scenarios
  router.get('/scenarios', async (req, res) => {
    ok(
      res,
      await testRepo.listScenarios({
        category: req.query.category || undefined,
        archived: req.query.archived === 'true',
      }),
    );
  });
  router.post('/scenarios', validateRequest(schemas.createScenarioSchema), async (req, res) => {
    ok(res, await testRepo.createScenario(req.validated.body, req.context.userId), 201);
  });
  router.get('/scenarios/:id', validateRequest(schemas.uuidParam), async (req, res) => {
    const row = await testRepo.getScenario(req.validated.params.id);
    if (!row) throw notFound('Scenario not found.');
    ok(res, row);
  });
  router.patch('/scenarios/:id', validateRequest(schemas.updateScenarioSchema), async (req, res) => {
    const row = await testRepo.updateScenario(req.validated.params.id, req.validated.body);
    if (!row) throw notFound('Scenario not found.');
    ok(res, row);
  });
  router.post('/scenarios/:id/duplicate', validateRequest(schemas.uuidParam), async (req, res) => {
    const row = await testRepo.duplicateScenario(req.validated.params.id, req.context.userId);
    if (!row) throw notFound('Scenario not found.');
    ok(res, row, 201);
  });

  // Test Groups
  router.get('/groups', async (req, res) => {
    ok(res, await testRepo.listGroups({ archived: req.query.archived === 'true' }));
  });
  router.post('/groups', validateRequest(schemas.createGroupSchema), async (req, res) => {
    ok(res, await testRepo.createGroup(req.validated.body, req.context.userId), 201);
  });
  router.patch('/groups/:id', validateRequest(schemas.updateGroupSchema), async (req, res) => {
    const row = await testRepo.updateGroup(req.validated.params.id, req.validated.body);
    if (!row) throw notFound('Test group not found.');
    ok(res, row);
  });
  router.post('/groups/:id/execute', validateRequest(schemas.uuidParam), async (req, res) => {
    ok(res, await executionService.runGroupExecution({ groupId: req.validated.params.id, userId: req.context.userId }));
  });

  // Driver Simulation
  router.get('/simulations', async (_req, res) => {
    ok(res, await testRepo.listSimulations());
  });
  router.post('/simulations', validateRequest(schemas.initSimulationSchema), async (req, res) => {
    ok(res, await simEngine.initializeSimulation(req.validated.body, req.context.userId), 201);
  });
  router.get('/simulations/:id', validateRequest(schemas.uuidParam), async (req, res) => {
    const sim = await testRepo.getSimulation(req.validated.params.id);
    if (!sim) throw notFound('Simulation session not found.');
    ok(res, sim);
  });
  router.post('/simulations/:id/tick', validateRequest(schemas.tickSimulationSchema), async (req, res) => {
    ok(res, await simEngine.tickSimulation(req.validated.params.id, req.validated.body));
  });

  // Executions & Reports
  router.get('/executions', async (req, res) => {
    ok(
      res,
      await testRepo.listExecutions({
        result: req.query.result || undefined,
        category: req.query.category || undefined,
        environment: req.query.environment || undefined,
        scenarioId: req.query.scenarioId || undefined,
        groupId: req.query.groupId || undefined,
        limit: req.query.limit,
      }),
    );
  });
  router.post('/executions', validateRequest(schemas.executeScenarioSchema), async (req, res) => {
    ok(
      res,
      await executionService.runScenarioExecution({
        scenarioId: req.validated.body.scenarioId,
        environment: req.validated.body.environment,
        userId: req.context.userId,
      }),
      201,
    );
  });
  router.post('/executions/recover-stale', async (_req, res) => {
    ok(res, { recovered: await testRepo.recoverStaleExecutions(15) });
  });
  router.get('/executions/:id', validateRequest(schemas.uuidParam), async (req, res) => {
    const exec = await testRepo.getExecution(req.validated.params.id);
    if (!exec) throw notFound('Execution not found.');
    const events = await testRepo.listExecutionEvents(exec.id);
    ok(res, { ...exec, events });
  });
  router.post('/executions/:id/cancel', validateRequest(schemas.uuidParam), async (req, res) => {
    ok(res, await executionService.cancelExecution(req.validated.params.id));
  });

  // Findings & Dev Task Handoff
  router.get('/findings', async (req, res) => {
    ok(
      res,
      await testRepo.listFindings({
        status: req.query.status || undefined,
        severity: req.query.severity || undefined,
        category: req.query.category || undefined,
      }),
    );
  });
  router.post('/findings', validateRequest(schemas.createFindingSchema), async (req, res) => {
    if (req.validated.body.status === 'Wont Fix' && !req.validated.body.wontFixReason) {
      throw conflict("Justification (wontFixReason) is required for 'Wont Fix' status.");
    }
    ok(res, await testRepo.createFinding(req.validated.body, req.context.userId), 201);
  });
  router.patch('/findings/:id', validateRequest(schemas.updateFindingSchema), async (req, res) => {
    const body = req.validated.body;
    if (body.status === 'Wont Fix' && !body.wontFixReason) {
      throw conflict("Justification (wontFixReason) is required for 'Wont Fix' status.");
    }
    const existing = await testRepo.getFinding(req.validated.params.id);
    if (!existing) throw notFound('Finding not found.');

    let devTask = existing.dev_task;
    if (body.convertToDevTask) {
      devTask = {
        createdAt: new Date().toISOString(),
        problem: body.title ?? existing.title,
        affectedModule: body.affectedComponent ?? existing.affected_component ?? 'Unassigned',
        reproductionSteps: body.reproductionSteps ?? existing.reproduction_steps,
        expectedResult: body.expectedBehaviour ?? existing.expected_behaviour,
        actualResult: body.actualBehaviour ?? existing.actual_behaviour,
        evidence: body.evidence ?? existing.evidence,
        rootCause: body.rootCause ?? existing.root_cause,
        recommendedInvestigation: body.recommendedFix ?? existing.recommended_fix,
        acceptanceCriteria: 'Fix verified via scenario retest and automated regression suite.',
        requiredRegressionTests: body.regressionTestRef ?? existing.regression_test_ref ?? 'Add unit + integration regression test',
      };
    }

    ok(res, await testRepo.updateFinding(req.validated.params.id, { ...body, devTask }));
  });

  // Notes
  router.get('/notes', async (req, res) => {
    ok(
      res,
      await testRepo.listNotes({
        q: req.query.q || undefined,
        category: req.query.category || undefined,
        severity: req.query.severity || undefined,
        scenarioId: req.query.scenarioId || undefined,
        executionId: req.query.executionId || undefined,
        findingId: req.query.findingId || undefined,
      }),
    );
  });
  router.post('/notes', validateRequest(schemas.createNoteSchema), async (req, res) => {
    ok(res, await testRepo.createNote(req.validated.body, req.context.userId), 201);
  });
  router.patch('/notes/:id', validateRequest(schemas.updateNoteSchema), async (req, res) => {
    const updated = await testRepo.updateNote(req.validated.params.id, req.validated.body);
    if (!updated) throw notFound('Note not found.');
    if (req.validated.body.convertToFinding) {
      const finding = await testRepo.createFinding(
        {
          title: updated.title,
          description: updated.content,
          category: 'functional',
          severity: updated.severity === 'info' ? 'medium' : updated.severity,
          scenarioId: updated.scenario_id ?? undefined,
          executionId: updated.execution_id ?? undefined,
        },
        req.context.userId,
      );
      await testRepo.updateNote(updated.id, { findingId: finding.id });
      return ok(res, { note: { ...updated, finding_id: finding.id }, finding });
    }
    return ok(res, { note: updated });
  });

  // Security Center & Performance Lab
  router.get('/security/checks', async (_req, res) => {
    ok(res, await testRepo.listSecurityChecks());
  });
  router.post('/security/run', async (req, res) => {
    ok(res, await secPerfService.runControlledSecurityChecks({ userId: req.context.userId }));
  });
  router.get('/performance/runs', async (_req, res) => {
    ok(res, await testRepo.listPerfRuns());
  });
  router.post('/performance/run', validateRequest(schemas.perfRunSchema), async (req, res) => {
    const { virtualAmbulances, maxEvents, confirmedHighLoad } = req.validated.body;
    if ((virtualAmbulances > 10 || maxEvents > 60) && !confirmedHighLoad) {
      throw conflict('High-load performance test requires explicit confirmation (confirmedHighLoad: true).');
    }
    ok(res, await secPerfService.runBoundedPerformanceTest(req.validated.body, req.context.userId), 201);
  });

  return router;
}
