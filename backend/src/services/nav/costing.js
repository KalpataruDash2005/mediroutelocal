// Which Valhalla costing a vehicle gets. Sizes are metres, weight is tonnes.
const LARGE = { height: 2.2, width: 2.2, length: 6, weight: 3.5 };
const LARGE_TYPES = new Set(['truck', 'bus']);

// Safe public-road defaults: never route through private property, driveways, or unpaved tracks.
const SAFE_ROAD_OPTIONS = {
  private_access_penalty: 10000,
  use_tracks: 0,
  use_living_streets: 0.1,
  service_penalty: 150,
  service_factor: 10,
  exclude_unpaved: true,
};

export function costingFor({ type, ...size } = {}) {
  if (type === 'two_wheeler') {
    return { costing: 'motorcycle', costing_options: { motorcycle: { ...SAFE_ROAD_OPTIONS } } };
  }
  const given = Object.fromEntries(Object.entries(size).filter(([, value]) => value !== undefined));
  const large = LARGE_TYPES.has(type) || Object.entries(LARGE).some(([key, limit]) => given[key] > limit);
  const costing = large ? 'truck' : 'auto';
  return {
    costing,
    costing_options: {
      [costing]: { ...SAFE_ROAD_OPTIONS, ...given },
    },
  };
}
