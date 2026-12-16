import { describe, expect, it } from "vitest";
import {
  CRITICAL_IMPACT,
  deflection,
  index,
  medium,
  orbitPoint,
  trace,
  type Vec3,
} from "../src/index.ts";

/** Aim from (0, 0, −D) at a hole in the origin so that the impact parameter is b. */
function aim(b: number, distance: number): Vec3 {
  const sine = b / (distance * index(distance));
  return [sine, 0, Math.sqrt(1 - sine * sine)];
}

describe("light as a ray in glass", () => {
  const one = [{ at: [0, 0, 0] as Vec3, mass: 1 }];

  it("gives exactly the one-hole orbit", () => {
    for (const b of [5.4, 7, 12, 40]) {
      const camera = 58;
      const end = trace(one, [0, 0, -camera], aim(b, camera), 300, 0.01);
      const rho = Math.hypot(...end.at);
      // Find the same distance on the exact orbit, on the way out.
      let lo = Math.PI / 2;
      let hi = Math.PI;
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (orbitPoint(b, camera, mid).rho < rho) lo = mid;
        else hi = mid;
      }
      const { angle } = orbitPoint(b, camera, lo);
      const exact: Vec3 = [rho * Math.sin(angle), 0, -rho * Math.cos(angle)];
      expect(Math.hypot(end.at[0] - exact[0], end.at[2] - exact[2]) / rho).toBeLessThan(1e-6);
    }
  });

  it("swallows light inside the critical impact parameter and nothing outside it", () => {
    const at = (b: number) => trace(one, [0, 0, -58], aim(b, 58), 100).swallowed;
    expect(at(CRITICAL_IMPACT * 0.999)).toBe(true);
    expect(at(CRITICAL_IMPACT * 1.001)).toBe(false);
  });

  it("acceleration is half the gradient of n²", () => {
    const two = [
      { at: [0, 0, 0] as Vec3, mass: 1 },
      { at: [5, 1, 0] as Vec3, mass: 0.6 },
    ];
    const x: Vec3 = [2, 1.5, -1];
    const { pull } = medium(two, x);
    for (let i = 0; i < 3; i++) {
      const shift = (h: number) => x.map((v, k) => (k === i ? v + h : v)) as never as Vec3;
      const slope = (medium(two, shift(1e-5)).n2 - medium(two, shift(-1e-5)).n2) / 4e-5;
      expect(pull[i] / slope).toBeCloseTo(1, 6);
    }
  });

  it("two holes far from the path bend light by the sum of their pulls", () => {
    const b = 3000;
    const two = [
      { at: [0, 0, 0] as Vec3, mass: 1 },
      { at: [0, 0, 40] as Vec3, mass: 1 },
    ];
    const { heading } = trace(two, [b, 0, -3e6], [0, 0, 1], 3e6, 0.01);
    expect(Math.abs(Math.atan2(-heading[0], heading[2]) / (2 * deflection(b)) - 1)).toBeLessThan(
      2e-3,
    );
  });

  it("two holes share one horizon once they are close", () => {
    const gap = (d: number) =>
      medium(
        [
          { at: [-d / 2, 0, 0], mass: 1 },
          { at: [d / 2, 0, 0], mass: 1 },
        ],
        [0, 0, 0],
      ).q;
    expect(gap(2.1)).toBeLessThan(1);
    expect(gap(1.9)).toBeGreaterThan(1);
  });
});
