import { type Hole, medium, type Vec3 } from "@pocket/spacetime";

/**
 * A make-believe room whose every surface is known exactly, so there is a right answer to
 * compare the renderer with: somebody sitting at a webcam, holding up a hand.
 */

interface Ball {
  at: Vec3;
  radius: number;
  color: Vec3;
  name: "head" | "body" | "palm" | "finger" | "lamp";
}

export const WALLS = { min: [-1.9, -1.35, -1.6] as Vec3, max: [1.9, 1.15, 3.1] as Vec3 };

export const BALLS: Ball[] = [
  { name: "head", at: [0.16, -0.04, 0.78], radius: 0.115, color: [0.75, 0.52, 0.4] },
  { name: "body", at: [0.18, 0.46, 0.9], radius: 0.32, color: [0.15, 0.3, 0.5] },
  { name: "palm", at: [-0.1, 0.07, 0.53], radius: 0.045, color: [0.8, 0.56, 0.44] },
  { name: "finger", at: [-0.165, 0.0, 0.5], radius: 0.012, color: [0.85, 0.6, 0.48] },
  { name: "lamp", at: [-1.2, -0.5, 2.4], radius: 0.18, color: [1, 0.9, 0.6] },
];

export interface Hit {
  at: Vec3;
  color: Vec3;
  name: string;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + b[0] * t,
  a[1] + b[1] * t,
  a[2] + b[2] * t,
];

/** First surface on the straight piece from `a` going `d`, no further than `limit` × d. */
export function strike(a: Vec3, d: Vec3, limit: number): Hit | null {
  let best = limit;
  let hit: Hit | null = null;
  for (const ball of BALLS) {
    const rel = along(a, ball.at, -1);
    const dd = dot(d, d);
    const half = dot(rel, d);
    const inside = half * half - dd * (dot(rel, rel) - ball.radius ** 2);
    if (inside < 0) continue;
    const t = (-half - Math.sqrt(inside)) / dd;
    if (t <= 1e-9 || t >= best) continue;
    best = t;
    const at = along(a, d, t);
    const n = along(at, ball.at, -1).map((v) => v / ball.radius) as never as Vec3;
    const stripe =
      0.82 + 0.18 * Math.sign(Math.sin(n[1] * 14) * Math.sin(Math.atan2(n[0], n[2]) * 8));
    const shade = (0.65 - 0.35 * n[1]) * stripe;
    hit = { at, color: ball.color.map((c) => c * shade) as never, name: ball.name };
  }
  for (let i = 0; i < 3; i++) {
    for (const side of [WALLS.min, WALLS.max]) {
      const t = (side[i] - a[i]) / d[i];
      if (!(t > 1e-9) || t >= best || (side === WALLS.max) !== d[i] > 0) continue;
      best = t;
      const at = along(a, d, t);
      const [u, v] = [at[(i + 1) % 3], at[(i + 2) % 3]];
      const check = (Math.floor(u * 4) + Math.floor(v * 4)) & 1;
      const base: Vec3 = [
        [0.45, 0.6, 0.55],
        [0.55, 0.45, 0.35],
        [0.7, 0.66, 0.58],
      ][i] as never;
      const shade = (check ? 1 : 0.72) * (0.75 + 0.25 * Math.sin(u * 23) * Math.sin(v * 19));
      hit = { at, color: base.map((c) => c * shade) as never, name: "wall" };
    }
  }
  return hit;
}

/**
 * Where light seen in direction `d` really came from: full fourth-order integration in tiny
 * steps, checking every little piece against the exact surfaces. Null means swallowed.
 */
export function truth(holes: readonly Hole[], d: Vec3, step = 0.02): Hit | null {
  let x: Vec3 = [0, 0, 0];
  const n0 = Math.sqrt(medium(holes, x).n2);
  const l = Math.hypot(...d);
  let p: Vec3 = [(d[0] / l) * n0, (d[1] / l) * n0, (d[2] / l) * n0];
  for (let i = 0; i < 20_000; i++) {
    const here = medium(holes, x);
    if (here.q > 0.95) return null;
    let near = 0.25;
    for (const { at } of holes) near = Math.min(near, Math.hypot(...along(x, at, -1)));
    const h = (step * near * (1 - here.q)) / Math.sqrt(here.n2);
    const p2 = along(p, here.pull, h / 2);
    const a2 = medium(holes, along(x, p, h / 2)).pull;
    const p3 = along(p, a2, h / 2);
    const a3 = medium(holes, along(x, p2, h / 2)).pull;
    const p4 = along(p, a3, h);
    const a4 = medium(holes, along(x, p3, h)).pull;
    const go = [0, 1, 2].map((k) => (p[k] + 2 * p2[k] + 2 * p3[k] + p4[k]) / 6) as never as Vec3;
    const hit = strike(x, go, h);
    if (hit) return hit;
    x = along(x, go, h);
    p = [0, 1, 2].map(
      (k) => p[k] + (h / 6) * (here.pull[k] + 2 * a2[k] + 2 * a3[k] + a4[k]),
    ) as never;
  }
  return null;
}

/** What a camera without any black hole would record: colours, and exact inverse depth. */
export function photograph(width: number, height: number, tanHalf: readonly [number, number]) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const inverse = new Float32Array(width * height);
  const people = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d: Vec3 = [
        (((x + 0.5) / width) * 2 - 1) * tanHalf[0],
        (((y + 0.5) / height) * 2 - 1) * tanHalf[1],
        1,
      ];
      const hit = strike([0, 0, 0], d, 1e9);
      const i = y * width + x;
      inverse[i] = hit ? 1 / hit.at[2] : 0;
      people[i] = hit && hit.name !== "wall" && hit.name !== "lamp" ? 1 : 0;
      const c = hit?.color ?? [0, 0, 0];
      pixels.set([...c.map((v) => 255 * v ** (1 / 2.2)), 255], i * 4);
    }
  }
  return { image: new ImageData(pixels, width, height), inverse, people };
}
