import { metres } from './geo.js';

/**
 * Points every `step` metres along a `[lat, lng]` line, starting `ahead` metres in and covering `length`
 * metres or whatever is left of the line.
 */
export function stretchOf(line, { ahead, length, step }) {
  const points = [];
  let travelled = 0;
  let wanted = Math.max(0, ahead);
  const end = wanted + length;
  for (let i = 1; i < line.length && wanted <= end; i += 1) {
    const [aLat, aLng] = line[i - 1];
    const [bLat, bLng] = line[i];
    const span = metres({ latitude: aLat, longitude: aLng }, { latitude: bLat, longitude: bLng });
    for (; span && wanted <= travelled + span && wanted <= end; wanted += step) {
      const share = (wanted - travelled) / span;
      points.push({ latitude: aLat + (bLat - aLat) * share, longitude: aLng + (bLng - aLng) * share });
    }
    travelled += span;
  }
  // A line shorter than `ahead`: use all of it.
  return points.length || !line.length ? points : stretchOf(line, { ahead: 0, length, step });
}
