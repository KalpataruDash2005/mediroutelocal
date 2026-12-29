const id = encodeURIComponent;
const medical = '/v1/medical';
const incident = (incidentId) => `/v1/incidents/${id(incidentId)}`;

export const paths = {
  users: '/v1/users',
  invite: '/v1/users/invite',
  tenant: '/v1/tenant',
  reinvite: (userId) => `/v1/users/${id(userId)}/reinvite`,
  user: (userId) => `/v1/users/${id(userId)}`,
  capabilities: `${medical}/capabilities`,
  facilities: `${medical}/facilities`,
  facility: (facilityId) => `${medical}/facilities/${id(facilityId)}`,
  facilityCapabilities: (facilityId) => `${medical}/facilities/${id(facilityId)}/capabilities`,
  facilityStatus: (facilityId) => `${medical}/facilities/${id(facilityId)}/status`,
  ambulances: '/v1/ambulances',
  ambulanceLocations: (ambulanceId) => `/v1/ambulances/${id(ambulanceId)}/locations`,
  incidents: '/v1/incidents',
  incident,
  incidentAmbulance: (incidentId) => `${incident(incidentId)}/ambulance`,
  route: (incidentId) => `${incident(incidentId)}/route`,
  timeline: (incidentId) => `${incident(incidentId)}/timeline`,
  requirements: (incidentId) => `${incident(incidentId)}/requirements`,
  recommendations: (incidentId) => `${incident(incidentId)}/recommendations`,
  latestRecommendation: (incidentId) => `${incident(incidentId)}/recommendations/latest`,
  receivingRequests: (incidentId) => `${incident(incidentId)}/receiving-requests`,
  receivingResponses: '/v1/receiving-responses',
  destination: (incidentId) => `${incident(incidentId)}/destination`,
  arrival: (incidentId) => `${incident(incidentId)}/arrival`,
  handover: (incidentId) => `${incident(incidentId)}/handover`,
  cancel: (incidentId) => `${incident(incidentId)}/cancel`,
  revertArrival: (incidentId) => `${incident(incidentId)}/arrival/revert`,
  patientOnBoard: (incidentId) => `${incident(incidentId)}/patient-on-board`,
  acknowledgeReports: (incidentId) => `${incident(incidentId)}/driver-reports/acknowledge`,
  driverReports: (incidentId) => `${incident(incidentId)}/driver-reports`
};
