/** What changed under the driver without their doing, or null. */
export function missionNotice(previous, missions, current) {
  if (!previous) return null;
  if (!missions.some((m) => m.id === previous.id)) {
    // After arrival the mission ends with the handover, which needs no warning.
    if (previous.status === 'arrived') return null;
    return `Mission #${previous.reference} is no longer assigned to this unit: it was cancelled, reassigned or closed. Contact control.`;
  }
  const before = previous.destination;
  if (before && current?.id === previous.id && current.destination?.id !== before.id) {
    return `DESTINATION CHANGED from ${before.name} to ${current.destination?.name ?? 'none'}.`;
  }
  return null;
}
