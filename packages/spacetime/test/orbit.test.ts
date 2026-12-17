import { describe, expect, it } from "vitest";
import {
  CRITICAL_IMPACT,
  deflection,
  excessSweep,
  fromIsotropic,
  impactOf,
  index,
  orbitPoint,
  orbitTable,
  plungeSweep,
  readTable,
  toIsotropic,
  turningPoint,
} from "../src/index.ts";

describe("one black hole", () => {
  it("turning point and impact parameter undo each other", () => {
    for (const p of [3.0001, 3.5, 6, 40, 1e4]) {
      expect(turningPoint(impactOf(p)) / p).toBeCloseTo(1, 9);
    }
  });

  it("bends faint starlight the way Eddington measured", () => {
    // The Sun: M = 1.4766 km, light grazing its edge at 695,700 km bends by 1.75 arcseconds.
    const arcseconds = (deflection(695_700 / 1.476625) * 180 * 3600) / Math.PI;
    expect(arcseconds).toBeCloseTo(1.751, 3);
  });

  it("matches the weak-field series to fifth order", () => {
    const b = 400;
    const series =
      4 / b +
      (15 * Math.PI) / (4 * b ** 2) +
      128 / (3 * b ** 3) +
      (3465 * Math.PI) / (64 * b ** 4) +
      3584 / (5 * b ** 5);
    expect(Math.abs(deflection(b) / series - 1)).toBeLessThan(1e-10);
  });

  it("matches the strong-field limit, where light circles the hole", () => {
    // Darwin (1959), Bozza (2002): α → −ln(b/b_c − 1) + ln(216(7 − 4√3)) − π
    const b = CRITICAL_IMPACT * (1 + 1e-7);
    const limit = -Math.log(1e-7) + Math.log(216 * (7 - 4 * Math.sqrt(3))) - Math.PI;
    expect(Math.abs(deflection(b) - limit)).toBeLessThan(2e-5);
  });

  it("isotropic radius undoes itself and puts the horizon at M/2", () => {
    expect(toIsotropic(2)).toBeCloseTo(0.5, 12);
    expect(fromIsotropic(toIsotropic(7.3))).toBeCloseTo(7.3, 12);
  });

  it("conserves b = n ρ sin(angle) along the path", () => {
    const b = 9;
    const camera = 60;
    for (const a of [0.4, 1.2, 2.2, 3.0]) {
      const h = 1e-5;
      const [u, v, w] = [a - h, a, a + h].map((x) => orbitPoint(b, camera, x));
      const across = v.rho * (w.angle - u.angle);
      const sine = across / Math.hypot(across, w.rho - u.rho);
      expect(Math.abs((index(v.rho) * v.rho * sine) / b - 1)).toBeLessThan(1e-5);
    }
  });
});

describe("light that falls in", () => {
  it("sweeps the angle a fine step-by-step integration gives", () => {
    for (const b of [1, 4, 5.19]) {
      for (const u of [0.1, 1 / 3, 0.36, 0.5]) {
        let sum = 0;
        const n = 400_000;
        for (let i = 0; i < n; i++) {
          const x = ((i + 0.5) / n) * u;
          sum += u / n / Math.sqrt(1 - b * b * x * x * (1 - 2 * x));
        }
        expect(Math.abs(plungeSweep(b, u) / sum - 1)).toBeLessThan(1e-6);
      }
    }
  });
});

describe("orbit table", () => {
  const table = orbitTable();

  it("agrees with the integral to a small fraction of a pixel", () => {
    let worst = 0;
    for (let i = 0; i < 400; i++) {
      // From just outside the shadow (one part in 500) to the edge of the picture.
      const b = CRITICAL_IMPACT * (1 + 0.002 * 10 ** ((i / 399) * 4.3));
      const m = 1 / turningPoint(b);
      for (const a of [0.05, 0.31, 0.77, 1.1, Math.PI / 2]) {
        worst = Math.max(worst, Math.abs(readTable(table, m, a) - excessSweep(m, a)));
      }
    }
    // A 720p webcam pixel covers about 1.6 thousandths of a radian.
    expect(worst).toBeLessThan(4e-4);
  });
});
