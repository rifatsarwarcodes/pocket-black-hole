import { describe, expect, it } from "vitest";
import {
  CAPTURE_DISTANCE,
  EARTH_MASS_LENGTH,
  earths,
  Merger,
  massOfShadow,
  radiatedShare,
  ringAngle,
  timeToMerge,
} from "../src/index.ts";

describe("two holes merging", () => {
  it("falls together in the time Peters gives", () => {
    const m = new Merger(1, 1, 100);
    expect(m.separation).toBe(CAPTURE_DISTANCE);
    while (!m.plunging) m.advance(0.25);
    const expected = timeToMerge(CAPTURE_DISTANCE, 0.25) - timeToMerge(m.separation, 0.25);
    expect(Math.abs(m.time / expected - 1)).toBeLessThan(0.01);
  });

  it("turns through the angle the theory gives", () => {
    const m = new Merger(1, 1, 100);
    while (!m.plunging) m.advance(0.25);
    const expected = (CAPTURE_DISTANCE ** 2.5 - m.separation ** 2.5) / (32 * 0.25);
    expect(Math.abs(m.phase / expected - 1)).toBeLessThan(0.01);
  });

  it("rises in pitch, never jumps, then fades", () => {
    const m = new Merger(1, 0.8, 100);
    let rate = 0;
    let separation = m.separation;
    let loudest = 0;
    while (!m.settled) {
      m.advance(0.5);
      expect(m.turnRate).toBeGreaterThanOrEqual(rate - 1e-12);
      expect(separation - m.separation).toBeGreaterThan(0);
      expect(separation - m.separation).toBeLessThan(0.2);
      rate = m.turnRate;
      separation = m.separation;
      loudest = Math.max(loudest, m.loudness);
    }
    expect(loudest).toBeGreaterThan(0.8);
    expect(m.loudness).toBeLessThan(0.01);
    expect(m.time).toBeLessThan(800);
  });

  it("loses 4.8% of its mass when the holes are equal", () => {
    expect(radiatedShare(0.25)).toBeCloseTo(0.0484, 4);
    const m = new Merger(1, 1, 100);
    while (!m.settled) m.advance(1);
    expect(1 - m.remaining).toBeCloseTo(0.0484, 3);
  });
});

describe("scale", () => {
  it("a hole with a 4 cm shadow outweighs the Earth", () => {
    expect(earths(massOfShadow(0.04))).toBeCloseTo(1.736, 2);
    expect(EARTH_MASS_LENGTH * 2).toBeCloseTo(0.00887, 5);
  });

  it("a palm just behind the hole keeps its shape while the wall wraps round it", () => {
    const mass = massOfShadow(0.04);
    const shadow = 0.04 / 0.45;
    expect(ringAngle(mass, 0.45, 0.48)).toBeLessThan(shadow);
    expect(ringAngle(mass, 0.45, 3)).toBeGreaterThan(2.5 * shadow);
    expect(ringAngle(mass, 0.45, 0.4)).toBe(0);
  });
});
