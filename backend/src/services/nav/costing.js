// Which Valhalla costing a vehicle gets. Sizes are metres, weight is tonnes.
const LARGE = { height: 2.2, width: 2.2, length: 6, weight: 3.5 };
const LARGE_TYPES = new Set(['truck', 'bus']);

export function costingFor({ type, ...size }) {
  if (type === 'two_wheeler') return { costing: 'motorcycle' };
  const given = Object.fromEntries(Object.entries(size).filter(([, value]) => value !== undefined));
  const large = LARGE_TYPES.has(type) || Object.entries(LARGE).some(([key, limit]) => given[key] > limit);
  const costing = large ? 'truck' : 'auto';
  return Object.keys(given).length ? { costing, costing_options: { [costing]: given } } : { costing };
}
