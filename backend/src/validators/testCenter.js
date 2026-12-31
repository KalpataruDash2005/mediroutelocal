import { z } from 'zod';

const coordSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  label: z.string().max(160).optional(),
});

const hurdleSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  type: z.enum([
    'full_blockage',
    'partial_blockage',
    'heavy_traffic',
    'accident',
    'construction',
    'flooded_road',
    'temporary_restriction',
    'gps_loss',
    'gps_delay',
    'gps_drift',
    'gps_jump',
    'gps_stale',
    'gps_invalid',
    'gps_duplicate',
    'gps_out_of_order',
    'route_deviation',
    'network_interruption',
  ]),
  severity: z.enum(['low', 'medium', 'high', 'critical']).default('high'),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  activateAtStep: z.number().int().min(0).max(500).default(2),
  durationSteps: z.number().int().min(1).max(500).default(10),
  description: z.string().max(240).optional(),
});

export const uuidParam = { params: z.object({ id: z.string().uuid() }) };

export const createScenarioSchema = {
  body: z.object({
    code: z.string().trim().min(2).max(40).optional(),
    name: z.string().trim().min(2).max(140),
    description: z.string().max(1000).optional(),
    category: z.enum(['road_traffic', 'gps', 'routing', 'network_infra', 'performance', 'security']),
    severity: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
    environment: z.enum(['simulation', 'staging', 'isolated_test']).default('simulation'),
    origin: coordSchema,
    destination: coordSchema,
    vehicleConfig: z
      .object({
        vehicleType: z.string().max(60).default('ALS Ambulance'),
        fuelConsumptionLPer100Km: z.number().positive().max(100).default(14.5),
        speedKph: z.number().positive().max(180).default(45),
      })
      .optional(),
    routeConfig: z.record(z.string(), z.unknown()).optional(),
    hurdles: z.array(hurdleSchema).max(25).optional(),
    triggerConditions: z.record(z.string(), z.unknown()).optional(),
    durationSec: z.number().int().min(5).max(3600).default(120),
    expectedOutcomes: z.record(z.string(), z.unknown()).optional(),
    acceptanceCriteria: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
    tags: z.array(z.string().max(40)).max(20).optional(),
  }),
};

export const updateScenarioSchema = {
  ...uuidParam,
  body: createScenarioSchema.body.partial().extend({
    archived: z.boolean().optional(),
  }),
};

export const createGroupSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(120),
    description: z.string().max(500).optional(),
    executionMode: z.enum(['sequential', 'parallel']).default('sequential'),
    maxConcurrency: z.number().int().min(1).max(5).default(2),
    scenarioIds: z.array(z.string().uuid()).max(50).optional(),
  }),
};

export const updateGroupSchema = {
  ...uuidParam,
  body: createGroupSchema.body.partial().extend({
    archived: z.boolean().optional(),
  }),
};

export const initSimulationSchema = {
  body: z.object({
    scenarioId: z.string().uuid().optional(),
    origin: coordSchema,
    destination: coordSchema,
    vehicleConfig: z
      .object({
        vehicleType: z.string().max(60).default('ALS Ambulance'),
        fuelConsumptionLPer100Km: z.number().positive().max(100).default(14.5),
        speedKph: z.number().positive().max(180).default(45),
      })
      .optional(),
    hurdles: z.array(hurdleSchema).max(25).optional(),
    playbackSpeed: z.union([z.literal(0.5), z.literal(1), z.literal(2), z.literal(5), z.literal(10)]).default(1),
  }),
};

export const tickSimulationSchema = {
  ...uuidParam,
  body: z.object({
    action: z.enum([
      'start',
      'pause',
      'resume',
      'stop',
      'reset',
      'replay',
      'step_forward',
      'step_backward',
      'set_speed',
      'inject_gps',
      'inject_hurdle',
      'remove_hurdle',
      'simulate_delay',
    ]),
    delaySeconds: z.number().min(60).max(3600).optional(),
    playbackSpeed: z.union([z.literal(0.5), z.literal(1), z.literal(2), z.literal(5), z.literal(10)]).optional(),
    gpsCondition: z
      .enum([
        'normal',
        'delayed',
        'lost',
        'stale',
        'drift',
        'jump',
        'invalid',
        'duplicate',
        'out_of_order',
        'low_frequency',
        'network_interruption',
        'reconnection',
        'route_deviation',
        'return_to_route',
      ])
      .optional(),
    customCoord: z
      .object({
        latitude: z.number(),
        longitude: z.number(),
        accuracy: z.number().optional(),
        timestamp: z.string().optional(),
      })
      .optional(),
    hurdle: hurdleSchema.optional(),
    hurdleId: z.string().optional(),
  }),
};

export const executeScenarioSchema = {
  body: z.object({
    scenarioId: z.string().uuid(),
    environment: z.enum(['simulation', 'staging', 'isolated_test']).default('simulation'),
  }),
};

export const createFindingSchema = {
  body: z.object({
    title: z.string().trim().min(3).max(180),
    description: z.string().max(2000).optional(),
    category: z.enum(['functional', 'routing', 'gps', 'security', 'performance', 'ui', 'data_isolation']).default('functional'),
    severity: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
    priority: z.enum(['P0', 'P1', 'P2', 'P3']).default('P2'),
    status: z
      .enum([
        'New',
        'Investigating',
        'Confirmed',
        'Fix Required',
        'In Progress',
        'Fixed',
        'Ready for Retest',
        'Retest Passed',
        'Retest Failed',
        'Closed',
        'Wont Fix',
      ])
      .default('New'),
    scenarioId: z.string().uuid().optional(),
    executionId: z.string().uuid().optional(),
    expectedBehaviour: z.string().max(1000).optional(),
    actualBehaviour: z.string().max(1000).optional(),
    reproductionSteps: z.string().max(2000).optional(),
    evidence: z.record(z.string(), z.unknown()).optional(),
    logs: z.string().max(5000).optional(),
    rootCause: z.string().max(1000).optional(),
    recommendedFix: z.string().max(1000).optional(),
    wontFixReason: z.string().max(500).optional(),
    cvssScore: z.number().min(0).max(10).optional(),
    affectedComponent: z.string().max(180).optional(),
    regressionTestRef: z.string().max(180).optional(),
  }),
};

export const updateFindingSchema = {
  ...uuidParam,
  body: createFindingSchema.body.partial().extend({
    retestStatus: z.enum(['pending', 'passed', 'failed', 'not_applicable']).optional(),
    convertToDevTask: z.boolean().optional(),
  }),
};

export const createNoteSchema = {
  body: z.object({
    title: z.string().trim().min(2).max(160),
    content: z.string().max(3000).optional(),
    category: z.string().max(60).default('observation'),
    severity: z.enum(['info', 'low', 'medium', 'high', 'critical']).default('info'),
    scenarioId: z.string().uuid().optional(),
    executionId: z.string().uuid().optional(),
    findingId: z.string().uuid().optional(),
    tags: z.array(z.string().max(40)).max(15).optional(),
  }),
};

export const updateNoteSchema = {
  ...uuidParam,
  body: createNoteSchema.body.partial().extend({
    convertToFinding: z.boolean().optional(),
  }),
};

export const perfRunSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(120).default('Controlled Simulation Load Test'),
    virtualAmbulances: z.number().int().min(1).max(25).default(5),
    gpsIntervalMs: z.number().int().min(100).max(5000).default(500),
    concurrentScenarios: z.number().int().min(1).max(5).default(2),
    maxEvents: z.number().int().min(5).max(250).default(30),
    confirmedHighLoad: z.boolean().default(false),
  }),
};
