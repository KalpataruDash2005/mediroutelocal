// Hard safety rules, checked by the backend whatever the optimizer says.

/** A decline or withdrawal outlasts later rows; otherwise the status of the newest request. */
export function receivingStatusOf(requests) {
  const refused = requests.find((r) => r.status === 'declined' || r.status === 'withdrawn');
  if (refused) return refused.status;
  return requests[0]?.status ?? 'none'; // repository order: newest first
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
