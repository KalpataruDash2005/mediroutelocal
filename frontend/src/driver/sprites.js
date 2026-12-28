// Canvas drawing of the 3D objects and screen-space markers.
const TEAL = '#00aeb5';

export function fill(ctx, points, colour) {
  if (points.length < 3) return;
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = colour;
  ctx.fill();
}

/** A box from four ground corners (counter-clockwise), with painter-ordered walls and roof. */
export function prism(ctx, camera, corners, z0, z1, colours) {
  const walls = corners.map((a, i) => {
    const b = corners[(i + 1) % 4];
    const depth = camera.depth([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z0]);
    return { a, b, depth, colour: i % 2 ? colours.side : colours.front };
  });
  walls.sort((p, q) => q.depth - p.depth);
  for (const { a, b, colour } of walls) {
    fill(
      ctx,
      camera.polygon([
        [...a, z0],
        [...b, z0],
        [...b, z1],
        [...a, z1]
      ]),
      colour
    );
  }
  fill(ctx, camera.polygon(corners.map((c) => [...c, z1])), colours.top);
}

export const rectangle = (x, y, w, d) => [
  [x, y],
  [x + w, y],
  [x + w, y + d],
  [x, y + d]
];

const BLOCKS = { top: '#f7f9fb', front: '#dde4ea', side: '#c9d3dc' };

export function building(ctx, camera, b) {
  fill(ctx, camera.polygon(rectangle(b.x + 9, b.y - 9, b.w, b.d)), 'rgba(11,42,68,0.07)');
  prism(ctx, camera, rectangle(b.x, b.y, b.w, b.d), 0, b.h, BLOCKS);
}

export function tree(ctx, camera, { x, y }) {
  const base = camera.point([x, y, 0]);
  const crown = camera.point([x, y, 16]);
  if (!base || !crown) return;
  const radius = 9 * crown.scale;
  ctx.fillStyle = 'rgba(11,42,68,0.1)';
  ctx.beginPath();
  ctx.ellipse(base.x, base.y, radius, radius * 0.45, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#86ad84';
  ctx.beginPath();
  ctx.arc(crown.x, crown.y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function redCross(ctx, camera, x, y, z, arm, dx = 0, dy = 1) {
  const bar = (along, across) =>
    camera.polygon(
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1]
      ].map(([a, b]) => [
        x + a * along * dx + b * across * dy,
        y + a * along * dy - b * across * dx,
        z
      ])
    );
  fill(ctx, bar(arm, arm / 3), '#d93a45');
  fill(ctx, bar(arm / 3, arm), '#d93a45');
}

export function hospitalBuilding(ctx, camera, { x, y }) {
  const front = y - 45;
  prism(ctx, camera, rectangle(x - 105, front, 210, 100), 0, 100, BLOCKS);
  prism(ctx, camera, rectangle(x - 45, front + 12, 90, 76), 100, 140, BLOCKS);
  for (let i = -88; i <= 68; i += 39) {
    for (const z of [16, 58]) {
      const window = [
        [x + i, front - 1, z],
        [x + i + 22, front - 1, z],
        [x + i + 22, front - 1, z + 28],
        [x + i, front - 1, z + 28]
      ];
      fill(ctx, camera.polygon(window), '#8fc3d1');
    }
  }
  redCross(ctx, camera, x, y + 5, 141, 30);
}

export function ambulance(ctx, camera, { x, y, dx, dy }, k = 1) {
  const halo = [];
  for (let i = 0; i < 28; i += 1) {
    const a = (i / 28) * Math.PI * 2;
    halo.push([x + Math.cos(a) * 46 * k, y + Math.sin(a) * 46 * k, 0]);
  }
  fill(ctx, camera.polygon(halo), 'rgba(0,200,200,0.25)');
  // Corners expressed along the heading (f) and to its right (r).
  const at = (f, r) => [x + k * (f * dx + r * dy), y + k * (f * dy - r * dx)];
  const box = (f0, f1, w) => [at(f0, -w), at(f0, w), at(f1, w), at(f1, -w)];
  const white = { top: '#ffffff', front: '#e3e8ee', side: '#cbd4dd' };
  fill(ctx, camera.polygon(box(-30, 32, 17).map((c) => [...c, 0])), 'rgba(11,42,68,0.25)');
  prism(ctx, camera, box(-28, 12, 14), 5 * k, 34 * k, white);
  prism(ctx, camera, box(12, 29, 13), 5 * k, 24 * k, {
    top: '#dfe8ef',
    front: '#46637a',
    side: '#cbd4dd'
  });
  prism(ctx, camera, box(-28.5, -24, 14.5), 8 * k, 13 * k, {
    top: '#0a4f5c',
    front: '#0a4f5c',
    side: '#0a4f5c'
  });
  prism(ctx, camera, box(2, 7, 11), 34 * k, 38 * k, {
    top: '#d93a45',
    front: '#b32d37',
    side: '#2b6cc4'
  });
  redCross(ctx, camera, ...at(-10, 0), 34.5 * k, 9 * k, dx, dy);
}

export function chip(ctx, at, text) {
  if (!at) return;
  ctx.font = '600 13px Inter, sans-serif';
  const width = ctx.measureText(text).width + 22;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.beginPath();
  ctx.roundRect(at.x - width / 2, at.y - 13, width, 26, 8);
  ctx.fill();
  ctx.fillStyle = '#31475a';
  ctx.textAlign = 'center';
  ctx.fillText(text, at.x, at.y + 5);
}

/** Map pin with a white label card beside it. */
export function pin(ctx, at, { colour, glyph, title, detail, tint }) {
  if (!at) return;
  ctx.font = '600 14px Inter, sans-serif';
  const width = Math.max(ctx.measureText(title).width, ctx.measureText(detail ?? '').width) + 40;
  const height = detail ? 46 : 34;
  const top = at.y - 62;
  ctx.fillStyle = tint ?? 'rgba(255,255,255,0.96)';
  ctx.beginPath();
  ctx.roundRect(at.x, top, width, height, 12);
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0b2a44';
  ctx.fillText(title, at.x + 30, top + 21);
  if (detail) {
    ctx.font = '500 13px Inter, sans-serif';
    ctx.fillText(detail, at.x + 30, top + 38);
  }
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(at.x, at.y);
  ctx.bezierCurveTo(at.x - 30, at.y - 34, at.x - 24, at.y - 62, at.x, at.y - 62);
  ctx.bezierCurveTo(at.x + 24, at.y - 62, at.x + 30, at.y - 34, at.x, at.y);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.font = '700 24px Inter, sans-serif';
  ctx.fillText(glyph, at.x, at.y - 32);
}

export { TEAL };
