import type { Vec3 } from "@pocket/spacetime";

/** What the tracker reports for one hand. */
export interface TrackedHand {
  /** 21 joints, (x, y) as a share of the picture's width and height. */
  points: Float32Array;
  /** The same joints in metres around the hand's own centre, turned as the camera sees it. */
  shape: Float32Array;
  /** Is this really a left hand? In a picture that is not mirrored. */
  left: boolean;
  score: number;
}

export interface HandPose {
  /** 21 joints in camera axes, metres. */
  joints: Vec3[];
  palm: Vec3;
  /** Unit vector out of the palm, the side the fingers curl towards. */
  normal: Vec3;
}

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [
  a[0] + b[0] * k,
  a[1] + b[1] * k,
  a[2] + b[2] * k,
];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const unit = (a: Vec3): Vec3 => scale(a, 1 / Math.max(length(a), 1e-9));

/**
 * Where is the hand in the room? We know its shape in metres and where each joint falls in the
 * picture. A joint at X + t must project to x, which for every joint gives two equations that
 * are linear in the unknown offset t:
 *
 *   tx − x·tz = x·Z − X        ty − y·tz = y·Z − Y
 *
 * Forty-two equations, three unknowns, solved in closed form. No iteration, no start value.
 */
export function locate(hand: TrackedHand, tanHalf: readonly [number, number]): Vec3 | null {
  let [sx, sy, sq, r1, r2, r3] = [0, 0, 0, 0, 0, 0];
  const n = 21;
  for (let i = 0; i < n; i++) {
    const x = (hand.points[i * 2] * 2 - 1) * tanHalf[0];
    const y = (hand.points[i * 2 + 1] * 2 - 1) * tanHalf[1];
    const [X, Y, Z] = hand.shape.subarray(i * 3, i * 3 + 3);
    const a = x * Z - X;
    const b = y * Z - Y;
    sx += x;
    sy += y;
    sq += x * x + y * y;
    r1 += a;
    r2 += b;
    r3 -= x * a + y * b;
  }
  const spread = sq - (sx * sx + sy * sy) / n;
  if (spread < 1e-6) return null;
  const z = (r3 + (sx * r1 + sy * r2) / n) / spread;
  // Nearer than a hand can be held, or farther than one can be seen.
  if (!(z > 0.1 && z < 3)) return null;
  return [(r1 + sx * z) / n, (r2 + sy * z) / n, z];
}

export function poseOf(hand: TrackedHand, tanHalf: readonly [number, number]): HandPose | null {
  const offset = locate(hand, tanHalf);
  if (!offset) return null;
  const joints: Vec3[] = [];
  for (let i = 0; i < 21; i++) {
    const [X, Y, Z] = hand.shape.subarray(i * 3, i * 3 + 3);
    joints.push(add(offset, [X, Y, Z]));
  }
  const palm = scale(
    [0, 5, 9, 13, 17].reduce<Vec3>((sum, i) => add(sum, joints[i]), [0, 0, 0]),
    1 / 5,
  );
  // Wrist to index × wrist to little finger. Which way that points depends on the hand.
  const out = unit(cross(sub(joints[5], joints[0]), sub(joints[17], joints[0])));
  return { joints, palm, normal: hand.left ? scale(out, -1) : out };
}

/** Radius of the flesh around each joint, as a share of the palm's length. */
const FLESH = [
  0.24, 0.2, 0.15, 0.12, 0.1, 0.17, 0.11, 0.1, 0.085, 0.17, 0.11, 0.1, 0.085, 0.16, 0.105, 0.095,
  0.08, 0.15, 0.1, 0.085, 0.075,
];

/** The hand as the renderer wants it: x, y, z and radius for each joint. */
export function fleshOf(pose: HandPose): Float32Array {
  const size = length(sub(pose.joints[9], pose.joints[0]));
  const out = new Float32Array(21 * 4);
  pose.joints.forEach((j, i) => {
    out.set([...j, FLESH[i] * size], i * 4);
  });
  return out;
}
