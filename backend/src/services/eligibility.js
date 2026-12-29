// Hard safety rules, checked by the backend whatever the optimizer says.

const ANSWERED_OR_OPEN = new Set(['pending', 'accepted', 'declined', 'withdrawn']);

/**
 * A decline or withdrawal outlasts expired and cancelled rows. Only a newer request, which needs a
 * written reason to send, supersedes it.
 */
export function receivingStatusOf(requests) {
  // Repository order: newest first.
  const decisive = requests.find((r) => ANSWERED_OR_OPEN.has(r.status));
  return decisive?.status ?? requests[0]?.status ?? 'none';
}

/** Empty array means eligible. `requests` are this incident's requests to this facility. */
export function eligibilityProblems(facility, requirementCodes, requests = []) {
  const problems = [];
  const add = (code, message) => problems.push({ code, message });
  if (!facility.isActive) add('FACILITY_INACTIVE', 'The facility is not active.');
  const statuses = new Map(facility.capabilities.map((c) => [c.code, c.status]));
  for (const code of requirementCodes) {
    const status = statuses.get(code);
    if (status === 'available') continue;
    if (status === undefined) add('MISSING_CAPABILITY', `Required capability '${code}' is not recorded.`);
    else if (status === 'unavailable') {
      add('CAPABILITY_UNAVAILABLE', `Required capability '${code}' is unavailable.`);
    } else add('CAPABILITY_UNKNOWN', `Required capability '${code}' has unknown availability.`);
  }
  if (facility.latestStatus?.status === 'not_accepting') {
    add('NOT_ACCEPTING', "The latest operational report is 'not accepting'.");
  }
  const receiving = receivingStatusOf(requests);
  if (receiving === 'declined') add('DECLINED', 'The facility declined the receiving request.');
  if (receiving === 'withdrawn') add('WITHDRAWN', 'The facility withdrew its acceptance.');
  return problems;
}
