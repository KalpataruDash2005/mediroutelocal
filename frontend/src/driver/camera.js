// Pinhole camera over the ground plane (x right, y forward, z up). Pitch 90° is the flat view.
const NEAR = 40;

export const VIEWS = {
  '3d': { pitch: (31 * Math.PI) / 180, height: 420 },
  flat: { pitch: Math.PI / 2, height: 1450 }
};

export function createCamera({ view, width, height, zoom, focus, anchor }) {
  const { pitch, height: base } = VIEWS[view];
  const cos = Math.cos(pitch);
  const sin = Math.sin(pitch);
  const eye = base / zoom;
  const lens = Math.max(width * 0.6, height) * 0.8;
  const cx = width / 2;
  const cy = height * 0.45;
  // Place the camera so that `focus` appears at `anchor` (a fraction of the screen height).
  const ratio = (cy - height * anchor) / lens;
  const back = (eye * (cos + ratio * sin)) / (sin - ratio * cos);
  const eyeY = focus.y - back;
  const eyeX = focus.x;

  const toCamera = ([x, y, z = 0]) => {
    const forward = y - eyeY;
    return [x - eyeX, forward * sin - (eye - z) * cos, forward * cos + (eye - z) * sin];
  };
  const toScreen = ([x, up, depth]) => ({
    x: cx + (lens * x) / depth,
    y: cy - (lens * up) / depth,
    scale: lens / depth
  });

  /** Projects a world polygon, clipping what lies behind the near plane. */
  function polygon(points) {
    const source = points.map(toCamera);
    const clipped = [];
    source.forEach((a, i) => {
      const b = source[(i + 1) % source.length];
      if (a[2] >= NEAR) clipped.push(a);
      if (a[2] >= NEAR !== b[2] >= NEAR) {
        const t = (NEAR - a[2]) / (b[2] - a[2]);
        clipped.push(a.map((value, k) => value + (b[k] - value) * t));
      }
    });
    return clipped.map(toScreen);
  }

  const point = (world) => {
    const camera = toCamera(world);
    return camera[2] >= NEAR ? toScreen(camera) : null;
  };

  return { polygon, point, eyeY, depth: (world) => toCamera(world)[2] };
}
