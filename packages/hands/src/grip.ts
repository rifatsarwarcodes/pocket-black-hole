import type { Vec3 } from "@pocket/spacetime";
import { length, sub } from "./pose.ts";

const FINGERS = [
  [5, 8],
  [9, 12],
  [13, 16],
  [17, 20],
] as const;

/**
 * 0 for a fist, 1 for a spread hand. Fingertips measured from the wrist, against the knuckles:
 * the same for any size of hand, any distance and any angle to the camera.
 */
export function openness(joints: readonly Vec3[]): number {
  const wrist = joints[0];
  let reach = 0;
  for (const [knuckle, tip] of FINGERS) {
    reach += length(sub(joints[tip], wrist)) / length(sub(joints[knuckle], wrist)) / 4;
  }
  return Math.min(1, Math.max(0, (reach - 1.12) / (1.82 - 1.12)));
}
