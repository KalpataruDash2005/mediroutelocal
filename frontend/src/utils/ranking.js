/** The later of the stored ranking and the one this page was just given; either may be missing. */
export function newestRanking(stored, received) {
  if (!stored || !received) return stored ?? received ?? null;
  return received.createdAt > stored.createdAt ? received : stored;
}

/** Hospitals that meet the requirements, for asking them when no ranking can be shown. */
export function askable(incident, facilities) {
  const needed = incident.requirements.map((r) => r.code);
  const asked = new Set(
    incident.receivingRequests
      .filter((r) => ['pending', 'accepted', 'declined', 'withdrawn'].includes(r.status))
      .map((r) => r.facility.id)
  );
  return facilities.filter((facility) => {
    const offered = new Set(
      facility.capabilities.filter((c) => c.status === 'available').map((c) => c.code)
    );
    return (
      needed.length > 0 &&
      facility.isActive &&
      !asked.has(facility.id) &&
      facility.availability.status !== 'not_accepting' &&
      needed.every((code) => offered.has(code))
    );
  });
}
