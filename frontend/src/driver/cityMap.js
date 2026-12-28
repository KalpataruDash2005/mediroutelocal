// Canvas map following the driver mockups. The city is fictional; only the positions passed in
// stand for data.
import { createCamera } from './camera.js';
import { ROAD, cellsAround, riverX } from './city.js';
import { BLOCK, LENGTH, positionAt } from './route.js';
import { TEAL, ambulance, building, chip, fill, hospitalBuilding, pin, tree } from './sprites.js';

const FRAME_MS = 33;

/** Quads covering a polyline with the given width, joints extended to stay closed. */
function ribbon(points, width) {
  const half = width / 2;
  return points.slice(1).map((b, i) => {
    const a = points[i];
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ux = ((b.x - a.x) / length) * half;
    const uy = ((b.y - a.y) / length) * half;
    return [
      [a.x - ux - uy, a.y - uy + ux],
      [b.x + ux - uy, b.y + uy + ux],
      [b.x + ux + uy, b.y + uy - ux],
      [a.x - ux + uy, a.y - uy - ux]
    ];
  });
}

export function createCityMap(canvas) {
  const ctx = canvas.getContext('2d');
  const view = { mode: '3d', zoom: 1, panX: 0, panY: 0, width: 0, height: 0 };
  let scene = { route: null, progress: 0, incident: null, hospital: null };
  let drag = null;
  let phase = 0;
  let last = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = rect.width * ratio;
    canvas.height = rect.height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    view.width = rect.width;
    view.height = rect.height;
  }

  const unitPose = () =>
    scene.route ? positionAt(scene.route, scene.progress) : { x: 0, y: 0, dx: 0, dy: 1 };

  function drawGround(camera, cells) {
    ctx.fillStyle = '#e4e9ee';
    ctx.fillRect(0, 0, view.width, view.height);
    for (const c of cells) {
      if (c.water) continue;
      const corners = [
        [c.x, c.y],
        [c.x + c.size, c.y],
        [c.x + c.size, c.y + c.size],
        [c.x, c.y + c.size]
      ];
      fill(ctx, camera.polygon(corners), c.park ? '#cfe3c8' : '#d9e0e7');
    }
  }

  function drawStreets(camera, unit) {
    const from = unit.y - 900;
    const to = unit.y + 2600;
    const quad = (x0, y0, x1, y1, colour) =>
      fill(
        ctx,
        camera.polygon([
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1]
        ]),
        colour
      );
    for (let y = Math.floor(from / BLOCK) * BLOCK; y <= to; y += BLOCK) {
      quad(
        unit.x - 1600,
        y - ROAD / 2,
        Math.min(riverX(y), unit.x + 1600),
        y + ROAD / 2,
        '#ffffff'
      );
    }
    const first = Math.floor((unit.x - 1500) / BLOCK) * BLOCK;
    for (let x = first; x <= unit.x + 1500; x += BLOCK) {
      // A street ends where it meets the river.
      const end = x > 620 ? Math.min(to, LENGTH - (x - 620) / 0.9) : to;
      if (end > from) quad(x - ROAD / 2, from, x + ROAD / 2, end, '#ffffff');
    }
    const bank = [];
    for (let y = from; y <= to + 300; y += 100) bank.push([riverX(y) + Math.sin(y / 190) * 20, y]);
    const water = [...bank, ...[...bank].reverse().map(([x, y]) => [x + 190, y])];
    fill(ctx, camera.polygon(water), '#a9d4ee');
  }

  function drawRoute(camera) {
    if (!scene.route) return;
    const approach = [{ x: 0, y: -600 }, ...scene.route.points];
    for (const [width, colour] of [
      [36, '#ffffff'],
      [28, TEAL]
    ]) {
      for (const quad of ribbon(approach, width)) fill(ctx, camera.polygon(quad), colour);
    }
    for (let along = (phase % 1) * 90; along < scene.route.total; along += 90) {
      const p = positionAt(scene.route, along / scene.route.total);
      const tip = (f, r) => [p.x + f * p.dx + r * p.dy, p.y + f * p.dy - r * p.dx];
      const chevron = [tip(9, 0), tip(-7, 10), tip(-2, 0), tip(-7, -10)];
      fill(ctx, camera.polygon(chevron), 'rgba(255,255,255,0.9)');
    }
  }

  function drawHalo(camera, at) {
    const ring = [];
    const radius = 34 + Math.sin(phase * 4) * 4;
    for (let i = 0; i < 28; i += 1) {
      const a = (i / 28) * Math.PI * 2;
      ring.push([at.x + Math.cos(a) * radius, at.y + Math.sin(a) * radius]);
    }
    fill(ctx, camera.polygon(ring), 'rgba(217,58,69,0.22)');
  }

  function drawObjects(camera, cells, unit) {
    const items = [];
    const add = (x, y, draw) => {
      const depth = camera.depth([x, y, 0]);
      const p = depth > 60 && depth < 3000 && camera.point([x, y, 0]);
      if (p && p.x > -200 && p.x < view.width + 200) items.push({ depth, draw });
    };
    for (const c of cells) {
      for (const b of c.buildings)
        add(b.x + b.w / 2, b.y + b.d / 2, () => building(ctx, camera, b));
      for (const t of c.trees) add(t.x, t.y, () => tree(ctx, camera, t));
    }
    if (scene.hospital) {
      const spot = hospitalSpot();
      add(spot.x, spot.y, () => hospitalBuilding(ctx, camera, spot));
    }
    add(unit.x, unit.y, () => ambulance(ctx, camera, unit, view.mode === 'flat' ? 1.8 : 1.15));
    items.sort((a, b) => b.depth - a.depth).forEach((item) => item.draw());
  }

  const hospitalSpot = () => ({ x: 140, y: LENGTH + 40 });

  function drawLabels(camera, unit) {
    if (scene.route) {
      const seen = new Set();
      for (const s of scene.route.segments) {
        if (s.length < BLOCK * 1.5 || seen.has(s.name)) continue;
        seen.add(s.name);
        const mid = { x: (s.start.x + s.end.x) / 2, y: (s.start.y + s.end.y) / 2 };
        chip(ctx, camera.point([mid.x + 95, mid.y, 0]), s.name);
      }
    }
    if (scene.incident) {
      pin(ctx, camera.point([scene.incident.x, scene.incident.y, 0]), {
        colour: '#d93a45',
        glyph: '!',
        title: 'Incident Location',
        detail: scene.incident.detail,
        tint: 'rgba(255,240,241,0.97)'
      });
    }
    if (scene.hospital) {
      const spot = hospitalSpot();
      pin(ctx, camera.point([spot.x - 90, spot.y, 150]), {
        colour: '#0f8b8d',
        glyph: '+',
        title: scene.hospital.name
      });
    }
    return unit;
  }

  function render() {
    if (!view.width || !view.height) return;
    const unit = unitPose();
    const camera = createCamera({
      view: view.mode,
      width: view.width,
      height: view.height,
      zoom: view.zoom,
      focus: { x: unit.x + view.panX, y: unit.y + view.panY },
      // On narrow screens the bottom bar is taller, so the ambulance sits higher.
      anchor: view.width <= 820 ? 0.57 : 0.7
    });
    const spot = scene.hospital ? hospitalSpot() : null;
    const cells = cellsAround(unit.x, unit.y - 900, unit.y + 2500, spot);
    drawGround(camera, cells);
    drawStreets(camera, unit);
    drawRoute(camera);
    if (scene.incident) drawHalo(camera, scene.incident);
    drawObjects(camera, cells, unit);
    if (view.mode === '3d') {
      const haze = ctx.createLinearGradient(0, 0, 0, view.height * 0.3);
      haze.addColorStop(0, 'rgba(226,236,244,0.95)');
      haze.addColorStop(1, 'rgba(226,236,244,0)');
      ctx.fillStyle = haze;
      ctx.fillRect(0, 0, view.width, view.height * 0.3);
    }
    drawLabels(camera, unit);
  }

  const zoomTo = (value) => {
    view.zoom = Math.min(1.8, Math.max(0.6, value));
  };
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  new ResizeObserver(resize).observe(canvas);
  canvas.addEventListener('pointerdown', (event) => {
    drag = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const speed = 1.1 / view.zoom;
    view.panX = Math.max(-700, Math.min(700, view.panX - (event.clientX - drag.x) * speed));
    view.panY = Math.max(-500, Math.min(1100, view.panY + (event.clientY - drag.y) * speed));
    drag = { x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener('pointerup', () => {
    drag = null;
  });
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      zoomTo(view.zoom - event.deltaY * 0.001);
    },
    { passive: false }
  );
  const loop = (now) => {
    requestAnimationFrame(loop);
    if (now - last < FRAME_MS) return;
    last = now;
    if (!still) phase += 0.02;
    render();
  };
  requestAnimationFrame(loop);

  return {
    /** next: {route, progress, incident: {x, y, detail}|null, hospital: {name}|null} */
    setScene(next) {
      scene = next;
    },
    zoomIn: () => zoomTo(view.zoom * 1.2),
    zoomOut: () => zoomTo(view.zoom / 1.2),
    recentre() {
      view.panX = 0;
      view.panY = 0;
      view.zoom = 1;
    },
    toggleView() {
      view.mode = view.mode === '3d' ? 'flat' : '3d';
      return view.mode;
    }
  };
}
