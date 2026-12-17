import type { Vec3 } from "@pocket/spacetime";
import { describe, expect, it } from "vitest";
import {
  Holders,
  LARGEST,
  locate,
  OneEuro,
  openness,
  poseOf,
  SMALLEST,
  Spring,
  type TrackedHand,
} from "../src/index.ts";
import photos from "./photos.json" with { type: "json" };

const TAN: [number, number] = [0.62, 0.35];

/** A right hand, palm to the camera, fingers up. `curl` folds the fingers over. Metres. */
function model(curl: number): Vec3[] {
  const joints: Vec3[] = [[0, 0.08, 0]];
  const chain = (x: number, y: number, lean: number, bones: number[], bend: number) => {
    let at: Vec3 = [x, y, 0];
    joints.push(at);
    let angle = 0;
    for (const b of bones) {
      angle += bend;
      at = [at[0] + lean * b, at[1] - b * Math.cos(angle), at[2] - b * Math.sin(angle)];
      joints.push(at);
    }
  };
  // Palm to the camera and thumb on the picture's left: a left hand.
  chain(-0.03, 0.06, -0.6, [0.035, 0.03, 0.025], curl * 0.6);
  for (const x of [-0.026, -0.004, 0.017, 0.036]) {
    chain(x, -0.005, 0, [0.042, 0.027, 0.022], curl * 1.55);
  }
  return joints;
}

function photograph(shape: Vec3[], offset: Vec3, noise = 0): TrackedHand {
  const points = new Float32Array(42);
  const flat = new Float32Array(63);
  shape.forEach(([x, y, z], i) => {
    const wobble = () => Math.sin(i * 12.9 + points.length * noise) * noise;
    const [X, Y, Z] = [x + offset[0], y + offset[1], z + offset[2]];
    points[i * 2] = (X / Z / TAN[0]) * 0.5 + 0.5 + wobble();
    points[i * 2 + 1] = (Y / Z / TAN[1]) * 0.5 + 0.5 + wobble();
    flat.set([x, y, z], i * 3);
  });
  return { points, shape: flat, left: true, score: 1 };
}

describe("finding the hand in the room", () => {
  it("recovers position exactly from a clean picture", () => {
    for (const offset of [
      [0, 0, 0.45],
      [-0.2, 0.1, 0.7],
      [0.12, -0.08, 0.28],
    ] as Vec3[]) {
      const found = locate(photograph(model(0.2), offset), TAN);
      expect(found).not.toBeNull();
      found?.forEach((v, i) => {
        expect(v).toBeCloseTo(offset[i], 5);
      });
    }
  });

  it("stays within a centimetre or so when joints are a pixel off", () => {
    const found = locate(photograph(model(0), [0.05, 0, 0.5], 1 / 1280), TAN);
    expect(Math.abs((found?.[2] ?? 0) - 0.5)).toBeLessThan(0.015);
  });

  it("turns down nonsense", () => {
    const hand = photograph(model(0), [0, 0, 0.5]);
    hand.points.fill(0.5);
    expect(locate(hand, TAN)).toBeNull();
  });

  it("points the palm at the camera when the palm faces the camera", () => {
    const pose = poseOf(photograph(model(0), [0, 0, 0.5]), TAN);
    expect(pose?.normal[2]).toBeLessThan(-0.95);
    // The same picture read as a right hand must show its back.
    const back = poseOf({ ...photograph(model(0), [0, 0, 0.5]), left: false }, TAN);
    expect(back?.normal[2]).toBeGreaterThan(0.95);
  });

  // Joints as MediaPipe really reported them, from photos where anyone can see which side shows.
  for (const photo of photos) {
    it(`sees the ${photo.shows} of a ${photo.left ? "left" : "right"} hand in ${photo.photo}`, () => {
      const points = Float32Array.from(photo.points);
      const shape = Float32Array.from(photo.shape);
      const pose = poseOf({ ...photo, points, shape }, [0.37, 0.66]);
      const towards = -(pose?.normal[2] ?? 0);
      expect(photo.shows === "palm" ? towards : -towards).toBeGreaterThan(0.6);
    });
  }
});

describe("grip", () => {
  it("runs from fist to open hand", () => {
    const values = [0, 0.25, 0.5, 0.75, 1].map((c) => openness(model(c)));
    expect(values[0]).toBe(1);
    expect(values[4]).toBe(0);
    for (let i = 1; i < 5; i++) expect(values[i]).toBeLessThanOrEqual(values[i - 1]);
  });
});

describe("holding a black hole", () => {
  const run = (holders: Holders, curl: number, from: number, seconds: number, x = 0) => {
    for (let t = from; t < from + seconds; t += 1 / 30) {
      const pose = poseOf(photograph(model(curl), [x, 0, 0.5]), TAN);
      if (pose) holders.update([pose], t);
      holders.advance(t, 1 / 30);
    }
    return from + seconds;
  };

  it("opens to a big hole, closes to nothing", () => {
    const holders = new Holders();
    let t = run(holders, 0, 0, 1.5);
    expect(holders.items[0].shadow).toBeCloseTo(LARGEST, 3);
    t = run(holders, 0.45, t, 1.5);
    expect(holders.items[0].shadow).toBeGreaterThan(SMALLEST);
    expect(holders.items[0].shadow).toBeLessThan(LARGEST * 0.8);
    run(holders, 1, t, 1.5);
    expect(holders.items[0].shadow).toBeLessThan(5e-4);
  });

  it("floats between the palm and the camera", () => {
    const holders = new Holders();
    const t = run(holders, 0, 0, 1);
    expect(holders.items[0].at(t)[2]).toBeLessThan(0.46);
    expect(holders.items[0].at(t)[2]).toBeGreaterThan(0.38);
  });

  it("survives a moment without tracking, then lets go", () => {
    const holders = new Holders();
    let t = run(holders, 0, 0, 1);
    holders.advance(t + 0.2, 0.2);
    expect(holders.items[0].shadow).toBeCloseTo(LARGEST, 3);
    for (; t < 3; t += 1 / 30) holders.advance(t, 1 / 30);
    expect(holders.items).toHaveLength(0);
  });

  it("stays empty after a merger until the hand closes and opens again", () => {
    const holders = new Holders();
    let t = run(holders, 0, 0, 1);
    holders.items[0].drop();
    t = run(holders, 0, t, 1);
    expect(holders.items[0].shadow).toBe(0);
    t = run(holders, 1, t, 0.6);
    run(holders, 0, t, 1.5);
    expect(holders.items[0].shadow).toBeCloseTo(LARGEST, 3);
  });

  it("takes over a merged hole without a jump in size or place", () => {
    const holders = new Holders();
    const t = run(holders, 0.2, 0, 1);
    const [holder] = holders.items;
    holder.take(0.06, [0.1, 0.05, 0.5], t);
    expect(holder.shadow).toBe(0.06);
    expect(holder.at(t)[0]).toBeCloseTo(0.1, 6);
    run(holders, 0.2, t, 1.5);
    expect(holder.shadow).toBeCloseTo(0.06, 2);
    expect(Math.abs(holder.at(t + 1.5)[0])).toBeLessThan(0.01);
  });

  it("keeps two hands apart when the tracker swaps their order", () => {
    const holders = new Holders();
    const left = poseOf(photograph(model(0), [-0.15, 0, 0.5]), TAN);
    const right = poseOf(photograph(model(0), [0.15, 0, 0.5]), TAN);
    if (!left || !right) throw new Error("no pose");
    for (let i = 0; i < 20; i++) {
      holders.update(i % 2 ? [left, right] : [right, left], i / 30);
      holders.advance(i / 30, 1 / 30);
    }
    expect(holders.items).toHaveLength(2);
    expect(Math.abs(holders.items[0].at(0.7)[0] - holders.items[1].at(0.7)[0])).toBeGreaterThan(
      0.2,
    );
  });
});

describe("smoothing", () => {
  it("settles jitter but keeps up with motion", () => {
    const still = new OneEuro(1.6, 14);
    let worst = 0;
    for (let i = 0; i < 90; i++) {
      const v = still.update(0.004 * Math.sin(i * 2.4), i / 30);
      if (i > 30) worst = Math.max(worst, Math.abs(v));
    }
    expect(worst).toBeLessThan(0.0025);

    const moving = new OneEuro(1.6, 14);
    let lag = 0;
    for (let i = 0; i < 60; i++) {
      moving.update(i / 30, i / 30);
      lag = i / 30 - moving.at(i / 30);
    }
    expect(Math.abs(lag)).toBeLessThan(0.012);
  });

  it("a spring arrives without overshooting, whatever the frame rate", () => {
    for (const dt of [1 / 120, 1 / 30, 0.2]) {
      const s = new Spring(0, 11);
      let most = 0;
      for (let t = 0; t < 2; t += dt) most = Math.max(most, s.advance(1, dt));
      expect(most).toBeLessThanOrEqual(1);
      expect(s.value).toBeGreaterThan(0.999);
    }
  });
});
