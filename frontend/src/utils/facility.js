// What the hospital form changed, so saving cannot overwrite what someone else reported meanwhile.

/** Only the facilities ticked or unticked since the form was opened on `previous`. */
export function changedCapabilities(previous, ticked) {
  const known = new Map((previous?.capabilities ?? []).map((c) => [c.code, c]));
  return ticked.flatMap(({ code, checked }) => {
    const before = known.get(code);
    if ((before?.status === 'available') === checked) return [];
    return [
      {
        code,
        status: checked ? 'available' : 'unavailable',
        expectedUpdatedAt: before?.updatedAt ?? null
      }
    ];
  });
}

export const changedFields = (previous, fields) =>
  Object.fromEntries(Object.entries(fields).filter(([key, value]) => previous[key] !== value));
