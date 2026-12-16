import { CRITICAL_IMPACT, excessRate, plungeSweep, quadrature } from "./orbit.ts";

/**
 * The orbit table: φ − a for every path (rows) at every point along it (columns).
 *
 * It lets a shader jump straight to any point of any path with one lookup, exactly, instead of
 * stepping there. A curved ray can then be tested against the depth of the room wherever that
 * is useful, and errors never build up along the way.
 */
export const TABLE_WIDTH = 96;
export const TABLE_HEIGHT = 192;

/** The last row is the path that misses being swallowed by one part in a hundred thousand. */
export const TABLE_REACH = Math.log(1e5);

/** Row position in [0, 1] of the path with m = M / p. Crowds rows near the critical path. */
export function rowOf(m: number): number {
  return Math.sqrt(Math.min(1, -Math.log(1 - 3 * m) / TABLE_REACH));
}

export function massOfRow(row: number): number {
  return -Math.expm1(-row * row * TABLE_REACH) / 3;
}

export function orbitTable(): Float32Array {
  const out = new Float32Array(TABLE_WIDTH * TABLE_HEIGHT);
  for (let y = 0; y < TABLE_HEIGHT; y++) {
    const m = massOfRow(y / (TABLE_HEIGHT - 1));
    let sum = 0;
    for (let x = 1; x < TABLE_WIDTH; x++) {
      let from = ((x - 1) / (TABLE_WIDTH - 1)) * (Math.PI / 2);
      const end = (x / (TABLE_WIDTH - 1)) * (Math.PI / 2);
      // The last column holds the sharp peak, so close in on it in halving panels.
      for (let i = 0; x === TABLE_WIDTH - 1 && i < 16; i++) {
        const mid = (from + end) / 2;
        sum += quadrature((a) => excessRate(m, a), from, mid);
        from = mid;
      }
      sum += quadrature((a) => excessRate(m, a), from, end);
      out[y * TABLE_WIDTH + x] = sum;
    }
  }
  return out;
}

/** The same bilinear lookup the shader does. */
export function readTable(table: Float32Array, m: number, a: number): number {
  const x = Math.min(1, a / (Math.PI / 2)) * (TABLE_WIDTH - 1);
  const y = rowOf(m) * (TABLE_HEIGHT - 1);
  const x0 = Math.min(TABLE_WIDTH - 2, Math.floor(x));
  const y0 = Math.min(TABLE_HEIGHT - 2, Math.floor(y));
  const fx = x - x0;
  const fy = y - y0;
  const at = (i: number, j: number) => table[(y0 + j) * TABLE_WIDTH + x0 + i];
  return (
    (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy
  );
}

export const PLUNGE_SIZE = 64;

/**
 * The same idea for light that falls in: angle / b, by b (rows) and u = 1 / r up to the horizon
 * at u = 1/2 (columns). Needed only for what is in front of the hole: fingers and glowing gas.
 */
export function plungeTable(): Float32Array {
  const out = new Float32Array(PLUNGE_SIZE * PLUNGE_SIZE);
  for (let y = 0; y < PLUNGE_SIZE; y++) {
    const row = y / (PLUNGE_SIZE - 1);
    const b = CRITICAL_IMPACT * Math.min(1 - 1e-5, 1 - (1 - row) ** 2);
    for (let x = 0; x < PLUNGE_SIZE; x++) {
      out[y * PLUNGE_SIZE + x] = plungeSweep(b, (x / (PLUNGE_SIZE - 1)) * 0.5);
    }
  }
  return out;
}
