/**
 * Exact paths of light around one non-rotating black hole.
 *
 * Lengths are in units of the hole's mass M (G = c = 1), so the horizon is at r = 2. A path is
 * fixed by its impact parameter b. It comes in, turns round at r = p, and leaves. With
 * s = p / r and m = 1 / p the orbit equation is
 *
 *   (ds/dφ)² = 1 − s² − 2m(1 − s³)
 *
 * Writing s = sin a removes the singularity at the turning point, and what is left is smooth:
 *
 *   dφ/da = sqrt( (1 + s) / (1 + s − 2m(1 + s + s²)) )
 *
 * With no mass this is 1, so `a` is the angle along a straight line. Everything gravity does is
 * the difference between φ and a.
 */

/** Light aimed closer than this is swallowed. */
export const CRITICAL_IMPACT = 3 * Math.sqrt(3);

/** Distance of closest approach for light that escapes (b > CRITICAL_IMPACT). */
export function turningPoint(b: number): number {
  return ((2 * b) / Math.sqrt(3)) * Math.cos(Math.acos(-CRITICAL_IMPACT / b) / 3);
}

/** The impact parameter whose light turns round at r = p. */
export function impactOf(p: number): number {
  return p / Math.sqrt(1 - 2 / p);
}

const NODES = [0.1488743389816312, 0.4333953941292472, 0.6794095682990244, 0.8650633666889845];
const WEIGHTS = [0.2955242247147529, 0.2692667193099963, 0.219086362515982, 0.1494513491505806];
const LAST_NODE = 0.9739065285171717;
const LAST_WEIGHT = 0.0666713443086881;

/** Ten-point Gauss–Legendre quadrature. */
export function quadrature(f: (x: number) => number, from: number, to: number): number {
  const mid = (from + to) / 2;
  const half = (to - from) / 2;
  let sum = LAST_WEIGHT * (f(mid - half * LAST_NODE) + f(mid + half * LAST_NODE));
  for (let i = 0; i < 4; i++) {
    sum += WEIGHTS[i] * (f(mid - half * NODES[i]) + f(mid + half * NODES[i]));
  }
  return sum * half;
}

/** dφ/da − 1: how much faster the path turns than a straight line would. */
export function excessRate(m: number, a: number): number {
  const s = Math.sin(a);
  const pull = 2 * m * (1 + s + s * s);
  const rest = 1 + s - pull;
  const rate = Math.sqrt((1 + s) / rest);
  // rate² − 1 = pull / rest, so this form keeps its digits when m is tiny.
  return pull / rest / (rate + 1);
}

/** φ − a, from far away (a = 0) to the point where r = p / sin a. */
export function excessSweep(m: number, a: number): number {
  // Near-critical light circles the hole, and all of that happens close to a = π/2.
  // Panels that shrink towards it resolve the peak without wasting points elsewhere.
  let sum = 0;
  let from = 0;
  let gap = Math.PI / 2;
  while (from < a) {
    gap /= 2;
    const to = gap < 1e-7 ? a : Math.min(a, Math.PI / 2 - gap);
    sum += quadrature((x) => excessRate(m, x), from, to);
    from = to;
  }
  return sum;
}

/** Total bending, in radians, of light that comes from far away and leaves again. */
export function deflection(b: number): number {
  return 2 * excessSweep(1 / turningPoint(b), Math.PI / 2);
}

/**
 * Isotropic radius ρ: the radial coordinate in which space is drawn without distorting angles.
 * The camera picture and the black hole share one set of axes, so this is the one we draw with.
 */
export function toIsotropic(r: number): number {
  return (r - 1 + Math.sqrt(r * (r - 2))) / 2;
}

export function fromIsotropic(rho: number): number {
  return rho * (1 + 1 / (2 * rho)) ** 2;
}

/** How slowly light moves at ρ, as a refractive index. */
export function index(rho: number): number {
  const q = 1 / (2 * rho);
  return (1 + q) ** 3 / (1 - q);
}

export interface OrbitPoint {
  /** Isotropic distance from the hole. */
  rho: number;
  /** Angle round the hole, measured from the camera's direction. */
  angle: number;
}

/**
 * Where light is, when traced backwards from a camera at isotropic distance `camera` with
 * impact parameter b. `a` runs from the camera's own value up to π/2 (closest approach) and on
 * to π (infinitely far away on the other side).
 */
export function orbitPoint(b: number, camera: number, a: number): OrbitPoint {
  const p = turningPoint(b);
  const m = 1 / p;
  const sweep = (x: number) => x + excessSweep(m, x);
  const start = sweep(Math.asin(Math.min(1, p / fromIsotropic(camera))));
  const inbound = a <= Math.PI / 2;
  const folded = inbound ? a : Math.PI - a;
  const angle = inbound ? sweep(a) - start : 2 * sweep(Math.PI / 2) - sweep(folded) - start;
  const r = p / Math.max(Math.sin(folded), 1e-300);
  return { rho: toIsotropic(r), angle };
}

/**
 * Light aimed inside the critical path never turns round. Its angle round the hole, from far
 * away to r = 1 / u, divided by b (which keeps it finite for light aimed straight at the hole).
 */
export function plungeSweep(b: number, u: number): number {
  const rate = (x: number) => 1 / Math.sqrt(Math.max(1e-12, 1 - b * b * x * x * (1 - 2 * x)));
  // Light just inside the critical path lingers near r = 3, so close in on it from both sides.
  const turn = 1 / 3;
  const towards = (end: number, stop: number) => {
    let sum = 0;
    let x = end;
    for (let i = 0; i < 14 && x !== stop; i++) {
      const half = (x + turn) / 2;
      const next = i === 13 || (end < turn ? half >= stop : half <= stop) ? stop : half;
      sum += Math.abs(quadrature(rate, x, next));
      x = next;
    }
    return sum;
  };
  return u <= turn ? towards(0, u) : towards(0, turn) + towards(u, turn);
}
