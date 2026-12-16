import { describe, expect, it } from "vitest";
import { angleOf, Heading, type Mat3, multiply, rotation, transpose } from "../src/index.ts";

const TAN: [number, number] = [0.62, 0.35];
const [W, H] = [96, 54];

/** A room painted on a sphere: soft blobs and edges in every direction. */
function paint(x: number, y: number, z: number): number {
  const l = Math.hypot(x, y, z);
  const [a, b, c] = [x / l, y / l, z / l];
  const wave = Math.sin(a * 9 + b * 4) * Math.cos(b * 11 - c * 3) + 0.6 * Math.sin(c * 14 + a * 6);
  return 0.5 + 0.16 * wave + (Math.sin(a * 5 + c * 4) > 0.3 ? 0.15 : 0);
}

function shoot(world: Mat3, extra?: (x: number, y: number) => number | null, gain = 1) {
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const px = (((x + 0.5) / W) * 2 - 1) * TAN[0];
      const py = (((y + 0.5) / H) * 2 - 1) * TAN[1];
      const at = (i: number) => world[i] * px + world[i + 1] * py + world[i + 2];
      out[y * W + x] = extra?.(x / W, y / H) ?? paint(at(0), at(3), at(6)) * gain;
    }
  }
  return out;
}

const off = (a: Mat3, b: Mat3) => (angleOf(multiply(transpose(a), b)) * 180) / Math.PI;

describe("heading", () => {
  it("follows a slow sweep across the room to within half a degree", () => {
    const heading = new Heading(TAN);
    let truth = rotation(0, 0, 0);
    let reading = heading.update(shoot(truth), W, H);
    for (let i = 1; i <= 60; i++) {
      truth = rotation(0.1 * Math.sin(i / 12), i * 0.02, 0.05 * Math.sin(i / 9));
      reading = heading.update(shoot(truth), W, H);
      expect(reading.trust).toBeGreaterThan(0.5);
    }
    // 69 degrees of turning, over several key pictures.
    expect(off(truth, reading.world)).toBeLessThan(0.5);
  });

  it("does not drift while the camera stands still, though somebody moves in front of it", () => {
    const heading = new Heading(TAN);
    const still = rotation(0, 0, 0);
    let worst = 0;
    for (let i = 0; i < 200; i++) {
      const x0 = 0.5 + 0.12 * Math.sin(i / 7);
      const person = (x: number, y: number) =>
        Math.hypot((x - x0) / 0.2, (y - 0.7) / 0.55) < 1 ? 0.3 + 0.2 * Math.sin(y * 30 + i) : null;
      worst = Math.max(worst, off(still, heading.update(shoot(still, person), W, H).world));
    }
    expect(worst).toBeLessThan(0.25);
  });

  it("is not fooled when the camera changes its exposure", () => {
    const heading = new Heading(TAN);
    heading.update(shoot(rotation(0, 0, 0)), W, H);
    const truth = rotation(0, 0.04, 0);
    expect(off(truth, heading.update(shoot(truth, undefined, 1.06), W, H).world)).toBeLessThan(0.6);
  });

  it("says so when it is lost", () => {
    const heading = new Heading(TAN);
    heading.update(shoot(rotation(0, 0, 0)), W, H);
    expect(heading.update(new Float32Array(W * H).fill(0.02), W, H).trust).toBe(0);
  });
});
