/**
 * Which way is the camera pointing? Read from the pictures alone, with no motion sensor and so
 * no permission prompt.
 *
 * Each small grey picture is lined up with a key picture by the rotation that best maps one
 * onto the other (inverse-compositional Lucas–Kanade on three levels). Lining up with a key
 * picture, not with the previous one, means a camera that stands still never drifts. People
 * move too, so pixels that disagree with the majority are given little say.
 */

export type Mat3 = Float64Array;

export const identity = (): Mat3 => Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1);

/** Row-major product. */
export function multiply(a: Mat3, b: Mat3): Mat3 {
  const out = new Float64Array(9);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    }
  }
  return out;
}

export const transpose = (m: Mat3): Mat3 =>
  Float64Array.of(m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]);

/** Rotation by |w| radians about w (Rodrigues). */
export function rotation(x: number, y: number, z: number): Mat3 {
  const angle = Math.hypot(x, y, z);
  if (angle < 1e-12) return identity();
  const [a, b, c] = [x / angle, y / angle, z / angle];
  const s = Math.sin(angle);
  const k = 1 - Math.cos(angle);
  return Float64Array.of(
    1 - k * (b * b + c * c),
    k * a * b - s * c,
    k * a * c + s * b,
    k * a * b + s * c,
    1 - k * (a * a + c * c),
    k * b * c - s * a,
    k * a * c - s * b,
    k * b * c + s * a,
    1 - k * (a * a + b * b),
  );
}

export function angleOf(m: Mat3): number {
  return Math.acos(Math.min(1, Math.max(-1, (m[0] + m[4] + m[8] - 1) / 2)));
}

interface Level {
  width: number;
  height: number;
  grey: Float32Array;
}

interface KeyLevel extends Level {
  /** How brightness at each pixel changes as the camera turns about x, y and z. */
  jacobian: Float32Array;
  /** Typical difference from the middle grey: how much there is to disagree about. */
  contrast: number;
}

const LEVELS = 3;

function pyramid(grey: Float32Array, width: number, height: number): Level[] {
  const levels: Level[] = [{ width, height, grey }];
  for (let l = 1; l < LEVELS; l++) {
    const up = levels[l - 1];
    const w = up.width >> 1;
    const h = up.height >> 1;
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * 2 * up.width + x * 2;
        out[y * w + x] =
          (up.grey[i] + up.grey[i + 1] + up.grey[i + up.width] + up.grey[i + up.width + 1]) / 4;
      }
    }
    levels.push({ width: w, height: h, grey: out });
  }
  return levels;
}

export interface Reading {
  /** Turns camera axes into room axes. */
  world: Mat3;
  /** Share of the picture that agrees, 0 to 1. */
  trust: number;
}

export class Heading {
  private key: KeyLevel[] | null = null;
  private keyWorld = identity();
  /** Turns current camera axes into the key picture's. */
  private turn = identity();
  private weak = 0;
  private readonly tanHalf: readonly [number, number];

  constructor(tanHalf: readonly [number, number]) {
    this.tanHalf = tanHalf;
  }

  update(grey: Float32Array, width: number, height: number): Reading {
    const levels = pyramid(grey, width, height);
    if (!this.key || this.key[0].width !== width || this.key[0].height !== height) {
      this.rekey(levels);
      return { world: this.keyWorld, trust: 1 };
    }
    let turn = this.turn;
    let trust = 0;
    for (let l = LEVELS - 1; l >= 0; l--) {
      for (let i = 0; i < 8; i++) {
        const step = this.improve(this.key[l], levels[l], turn);
        if (!step) break;
        trust = step.trust;
        turn = multiply(rotation(...step.w), turn);
        if (Math.hypot(...step.w) < 2e-5) break;
      }
    }
    // Coarse levels can be dragged off by somebody walking past. If the camera's last direction
    // explains the picture as well, it has not moved.
    const moved = this.improve(this.key[0], levels[0], turn);
    const stayed = this.improve(this.key[0], levels[0], this.turn);
    if (moved && stayed && stayed.spread <= moved.spread * 1.02) {
      turn = this.turn;
      trust = stayed.trust;
    }
    const jump = angleOf(multiply(transpose(this.turn), turn));
    if (trust < 0.35 || jump > 0.35) {
      // Lost: a hand over the lens, or a light switched off. Stay where we were.
      if (++this.weak > 12) this.rekey(levels);
      return { world: multiply(this.keyWorld, this.turn), trust: 0 };
    }
    this.weak = 0;
    this.turn = turn;
    const world = multiply(this.keyWorld, turn);
    if (angleOf(turn) > 0.21) this.rekey(levels);
    return { world, trust };
  }

  private rekey(levels: Level[]): void {
    this.keyWorld = multiply(this.keyWorld, this.turn);
    this.turn = identity();
    this.weak = 0;
    const [tx, ty] = this.tanHalf;
    this.key = levels.map(({ width, height, grey }) => {
      const jacobian = new Float32Array(width * height * 3);
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const i = y * width + x;
          const px = (((x + 0.5) / width) * 2 - 1) * tx;
          const py = (((y + 0.5) / height) * 2 - 1) * ty;
          const gx = ((grey[i + 1] - grey[i - 1]) / 2) * (width / (2 * tx));
          const gy = ((grey[i + width] - grey[i - width]) / 2) * (height / (2 * ty));
          // A turn w moves the point (px, py, 1) by w × p, seen again on the plane z = 1.
          jacobian[i * 3] = gx * -px * py + gy * (-1 - py * py);
          jacobian[i * 3 + 1] = gx * (1 + px * px) + gy * px * py;
          jacobian[i * 3 + 2] = gx * -py + gy * px;
        }
      }
      return { width, height, grey, jacobian, contrast: contrastOf(grey) };
    });
  }

  /** One Gauss–Newton step on one level. */
  private improve(key: KeyLevel, now: Level, turn: Mat3) {
    const { width, height, jacobian } = key;
    const [tx, ty] = this.tanHalf;
    const back = transpose(turn);
    const errors = new Float32Array(width * height).fill(Number.NaN);
    const sample: number[] = [];
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const px = (((x + 0.5) / width) * 2 - 1) * tx;
        const py = (((y + 0.5) / height) * 2 - 1) * ty;
        const z = back[6] * px + back[7] * py + back[8];
        if (z < 0.2) continue;
        const u = (((back[0] * px + back[1] * py + back[2]) / z / tx) * 0.5 + 0.5) * width - 0.5;
        const v = (((back[3] * px + back[4] * py + back[5]) / z / ty) * 0.5 + 0.5) * height - 0.5;
        if (u < 0 || v < 0 || u >= width - 1 || v >= height - 1) continue;
        const iu = Math.floor(u);
        const iv = Math.floor(v);
        const fu = u - iu;
        const fv = v - iv;
        const j = iv * width + iu;
        const g = now.grey;
        const value =
          (g[j] * (1 - fu) + g[j + 1] * fu) * (1 - fv) +
          (g[j + width] * (1 - fu) + g[j + width + 1] * fu) * fv;
        const i = y * width + x;
        errors[i] = value - key.grey[i];
        if (i % 3 === 0) sample.push(errors[i]);
      }
    }
    if (sample.length < 40) return null;
    // Cameras change exposure as they turn, so take out the overall change in brightness.
    const bias = sample.sort((a, b) => a - b)[sample.length >> 1];
    const spread = sample.map((e) => Math.abs(e - bias)).sort((a, b) => a - b)[sample.length >> 1];
    const limit = Math.max(0.02, 4.7 * 1.48 * spread);
    const h = new Float64Array(6);
    const r = new Float64Array(3);
    const close = Math.min(0.06, 0.5 * key.contrast);
    let agreeing = 0;
    let counted = 0;
    for (let i = 0; i < errors.length; i++) {
      const e = errors[i] - bias;
      if (Number.isNaN(e)) continue;
      counted++;
      const t = e / limit;
      if (Math.abs(e) < close) agreeing++;
      if (Math.abs(t) >= 1) continue;
      const w = (1 - t * t) ** 2;
      const a = jacobian[i * 3];
      const b = jacobian[i * 3 + 1];
      const c = jacobian[i * 3 + 2];
      h[0] += w * a * a;
      h[1] += w * a * b;
      h[2] += w * a * c;
      h[3] += w * b * b;
      h[4] += w * b * c;
      h[5] += w * c * c;
      r[0] += w * a * e;
      r[1] += w * b * e;
      r[2] += w * c * e;
    }
    const w = solve(h, r);
    // Judge by the whole key picture, so a tiny overlap cannot look like a good match.
    return w && { w, spread, trust: agreeing / Math.max(counted, 0.6 * errors.length) };
  }
}

function contrastOf(grey: Float32Array): number {
  const middle = (v: Float32Array) => v.sort()[v.length >> 1];
  const centre = middle(grey.slice());
  return middle(grey.map((g) => Math.abs(g - centre)));
}

/** Solve the symmetric 3×3 system; null when the picture has too little to hold on to. */
function solve(h: Float64Array, r: Float64Array): [number, number, number] | null {
  const damp = 1e-4 * (h[0] + h[3] + h[5]) + 1e-6;
  const [a, b, c, d, e, f] = [h[0] + damp, h[1], h[2], h[3] + damp, h[4], h[5] + damp];
  const A = d * f - e * e;
  const B = c * e - b * f;
  const C = b * e - c * d;
  const det = a * A + b * B + c * C;
  if (!(det > 1e-9)) return null;
  return [
    (A * r[0] + B * r[1] + C * r[2]) / det,
    (B * r[0] + (a * f - c * c) * r[1] + (b * c - a * e) * r[2]) / det,
    (C * r[0] + (b * c - a * e) * r[1] + (a * d - b * b) * r[2]) / det,
  ];
}
