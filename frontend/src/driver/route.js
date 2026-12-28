// The simulated route on the fictional street grid. No road data exists (DECISIONS D20), so the
// shape, street names and turns are invented; only its end points stand for real positions.
export const BLOCK = 150;
export const LENGTH = BLOCK * 6;

const STREETS = ['Station Road', 'Green Park Rd', 'Central Ave', 'Lake View Rd', 'Market Street'];

/** Stable small number from a string, so one mission always shows the same streets. */
export function seedOf(text) {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

export function buildRoute(seed) {
  const side = seed % 2 ? 1 : -1;
  const offset = BLOCK * side;
  const points = [
    [0, 0],
    [0, BLOCK * 3],
    [offset, BLOCK * 3],
    [offset, BLOCK * 5],
    [0, BLOCK * 5],
    [0, LENGTH]
  ].map(([x, y]) => ({ x, y }));
  const names = points.slice(1).map((_, i) => STREETS[(seed + i) % STREETS.length]);

  let total = 0;
  const segments = points.slice(1).map((end, i) => {
    const start = points[i];
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const segment = {
      start,
      end,
      length,
      from: total,
      name: names[i],
      dx: (end.x - start.x) / length,
      dy: (end.y - start.y) / length
    };
    total += length;
    return segment;
  });
  return { points, segments, total };
}

export function positionAt(route, progress) {
  const travelled = Math.min(1, Math.max(0, progress)) * route.total;
  const segment =
    route.segments.find((s) => travelled < s.from + s.length) ?? route.segments.at(-1);
  const along = travelled - segment.from;
  return {
    x: segment.start.x + segment.dx * along,
    y: segment.start.y + segment.dy * along,
    dx: segment.dx,
    dy: segment.dy
  };
}

/** The next turn, or arrival, with the share of the whole route left until it. */
export function nextManeuver(route, progress) {
  const travelled = progress * route.total;
  const index = route.segments.findIndex((s) => travelled < s.from + s.length);
  const current = route.segments[index === -1 ? route.segments.length - 1 : index];
  const next = index === -1 ? undefined : route.segments[index + 1];
  const share = Math.max(0, current.from + current.length - travelled) / route.total;
  if (!next) return { type: 'arrive', street: current.name, share };
  // y grows forward, so a negative cross product is a clockwise (right) turn.
  const cross = current.dx * next.dy - current.dy * next.dx;
  return { type: cross < 0 ? 'right' : 'left', street: next.name, share };
}
