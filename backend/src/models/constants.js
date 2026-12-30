// Domain enumerations. They mirror the CHECK constraints in backend/migrations.
const values = (...items) => Object.freeze(items);

export const TENANT_TYPES = values('hospital_group', 'ambulance_operator', 'emergency_coordination');
export const ROLES = values(
  'tenant_admin',
  'operations_manager',
  'dispatcher',
  'ambulance_operator',
  'hospital_operator',
  'paramedic',
);
export const USER_STATUSES = values('invited', 'active', 'disabled');
export const CAPABILITY_STATUSES = values('available', 'unavailable', 'unknown');
export const FACILITY_STATUSES = values('accepting', 'limited', 'not_accepting', 'unknown');
export const AMBULANCE_STATUSES = values('available', 'assigned', 'out_of_service');
export const LOCATION_SOURCES = values('manual', 'simulated', 'gps');
export const INCIDENT_STATUSES = values(
  'open',
  'awaiting_acceptance',
  'destination_confirmed',
  'arrived',
  'handed_over',
  'cancelled',
);
export const CLOSED_INCIDENT_STATUSES = values('handed_over', 'cancelled');
export const RECEIVING_STATUSES = values(
  'pending',
  'accepted',
  'declined',
  'withdrawn',
  'expired',
  'cancelled',
);
export const OPEN_RECEIVING_STATUSES = values('pending', 'accepted');
/** Channels a person records on a hospital's behalf; `portal` is the hospital answering itself. */
export const RECORDING_CHANNELS = values('phone', 'radio', 'in_person');
export const DRIVER_REPORT_TYPES = values('obstruction', 'contact_request');
export const RECEIVING_DECISIONS = values('accept', 'decline', 'withdraw');
export const DECISION_TYPES = values('selection', 'change');
export const OBJECTIVES = values('eta', 'distance');
export const RUN_STATUSES = values('feasible', 'infeasible', 'failed');
export const OUTBOX_STATUSES = values('pending', 'done', 'dead');
