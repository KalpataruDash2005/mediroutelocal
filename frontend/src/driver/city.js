// Fictional city around the route: blocks, trees, parks and a river. Pure decoration,
// generated deterministically so it does not flicker between frames.
import { BLOCK, LENGTH } from './route.js';

const ROAD = 46;

function random(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

/** The river runs across the far right corner. */
export const riverX = (y) => 620 + Math.max(0, LENGTH - y) * 0.9;

function cell(column, row) {
  const next = random((column + 40) * 7919 + (row + 40) * 104729);
  const x = column * BLOCK + ROAD / 2;
  const y = row * BLOCK + ROAD / 2;
  const size = BLOCK - ROAD;
  const park = next() < 0.12;
  const buildings = [];
  const trees = [];
  if (x + size > riverX(y) - 30) return { x, y, size, park: false, water: true, buildings, trees };
  if (park) {
    for (let i = 0; i < 7; i += 1) {
      trees.push({ x: x + 12 + next() * (size - 24), y: y + 12 + next() * (size - 24) });
    }
  } else {
    const half = size / 2;
    for (const [ox, oy] of [
      [0, 0],
      [half, 0],
      [0, half],
      [half, half]
    ]) {
      if (next() < 0.2) continue;
      const w = half - 16 - next() * 8;
      const d = half - 16 - next() * 8;
      buildings.push({ x: x + ox + 12, y: y + oy + 12, w, d, h: 18 + next() * next() * 85 });
    }
    // Trees stand just inside the block so their crowns do not cover the road or the route.
    for (let i = 0; i < 4; i += 1) {
      const edge = 8 + next() * (size - 16);
      trees.push(i % 2 ? { x: x + edge, y: y + 5 } : { x: x + 5, y: y + edge });
    }
  }
  return { x, y, size, park, water: false, buildings, trees };
}

const cache = new Map();

function cellAt(column, row) {
  const key = `${column}:${row}`;
  if (!cache.has(key)) cache.set(key, cell(column, row));
  return cache.get(key);
}

/** Cells in view, with decoration removed where the hospital stands. */
export function cellsAround(focusX, fromY, toY, hospital) {
  const cells = [];
  const first = Math.floor((focusX - 1300) / BLOCK);
  const last = Math.floor((focusX + 1300) / BLOCK);
  for (let row = Math.floor(fromY / BLOCK); row <= Math.floor(toY / BLOCK); row += 1) {
    for (let column = first; column <= last; column += 1) {
      const item = cellAt(column, row);
      const taken =
        hospital &&
        Math.abs(item.x + item.size / 2 - hospital.x) < BLOCK * 1.2 &&
        Math.abs(item.y + item.size / 2 - hospital.y) < BLOCK * 1.2;
      cells.push(taken ? { ...item, park: true, buildings: [], trees: [] } : item);
    }
  }
  return cells;
}

export { ROAD };
