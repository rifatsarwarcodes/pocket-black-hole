/**
 * Light around one or two black holes, as light in glass.
 *
 * Two holes at rest, at one instant, have an exact solution (Brill and Lindquist, 1963). Space
 * is flat apart from a stretch ψ⁴ with ψ = 1 + q, where q = Σ mᵢ / 2ρᵢ. The matching rate of
 * time α satisfies ∇²(αψ) = 0, and αψ = 1 − q solves it. Light then moves exactly as if space
 * were flat and filled with glass of index
 *
 *   n = ψ² / α = (1 + q)³ / (1 − q)
 *
 * For a single hole this is Schwarzschild, with no approximation. For two it treats the holes
 * as frozen while the light goes by, which is accurate when they move much slower than light.
 * The horizon is where q = 1. As two holes approach, that surface joins by itself.
 */

export type Vec3 = readonly [number, number, number];

export interface Hole {
  at: Vec3;
  /** Mass as a length, in the same unit as `at`. */
  mass: number;
}

/** n², and half its gradient, which is the acceleration of light in the parameter below. */
export function medium(holes: readonly Hole[], x: Vec3): { n2: number; pull: Vec3; q: number } {
  let q = 0;
  let gx = 0;
  let gy = 0;
  let gz = 0;
  for (const { at, mass } of holes) {
    const dx = x[0] - at[0];
    const dy = x[1] - at[1];
    const dz = x[2] - at[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    const own = mass / (2 * Math.sqrt(d2));
    q += own;
    gx -= (own / d2) * dx;
    gy -= (own / d2) * dy;
    gz -= (own / d2) * dz;
  }
  const n = (1 + q) ** 3 / (1 - q);
  // d(n²/2)/dq = n · dn/dq
  const slope = (n * (1 + q) ** 2 * (4 - 2 * q)) / (1 - q) ** 2;
  return { n2: n * n, pull: [gx * slope, gy * slope, gz * slope], q };
}

export interface Traced {
  swallowed: boolean;
  at: Vec3;
  /** Unit direction of travel. */
  heading: Vec3;
  steps: number;
}

/**
 * Follow light by the ray equations x' = p, p' = ∇n²/2 until it is `far` from every hole, or
 * gone. Fourth-order Runge–Kutta; `step` is the fraction of the distance to the nearest hole
 * covered at a time. This is the reference the shader is checked against.
 */
export function trace(
  holes: readonly Hole[],
  from: Vec3,
  heading: Vec3,
  far: number,
  step = 0.02,
): Traced {
  const n0 = Math.sqrt(medium(holes, from).n2);
  let x = from;
  let p: Vec3 = [heading[0] * n0, heading[1] * n0, heading[2] * n0];
  const along = (u: Vec3, v: Vec3, h: number): Vec3 => [
    u[0] + v[0] * h,
    u[1] + v[1] * h,
    u[2] + v[2] * h,
  ];
  let steps = 0;
  for (; steps < 200_000; steps++) {
    const here = medium(holes, x);
    if (here.q > 0.97) return { swallowed: true, at: x, heading: unit(p), steps };
    let near = Number.POSITIVE_INFINITY;
    let leaving = true;
    for (const { at } of holes) {
      const d: Vec3 = [x[0] - at[0], x[1] - at[1], x[2] - at[2]];
      near = Math.min(near, Math.hypot(...d));
      leaving &&= d[0] * p[0] + d[1] * p[1] + d[2] * p[2] > 0;
    }
    if (near > far && leaving) break;
    const h = (step * near * (1 - here.q)) / Math.sqrt(here.n2);
    const a1 = here.pull;
    const p2 = along(p, a1, h / 2);
    const a2 = medium(holes, along(x, p, h / 2)).pull;
    const p3 = along(p, a2, h / 2);
    const a3 = medium(holes, along(x, p2, h / 2)).pull;
    const p4 = along(p, a3, h);
    const a4 = medium(holes, along(x, p3, h)).pull;
    x = [0, 1, 2].map((i) => x[i] + (h / 6) * (p[i] + 2 * p2[i] + 2 * p3[i] + p4[i])) as never;
    p = [0, 1, 2].map((i) => p[i] + (h / 6) * (a1[i] + 2 * a2[i] + 2 * a3[i] + a4[i])) as never;
  }
  return { swallowed: false, at: x, heading: unit(p), steps };
}

function unit(v: Vec3): Vec3 {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
}
