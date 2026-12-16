import { describe, expect, it } from "vitest";
import { Quality } from "../src/quality.ts";

/** Play `seconds` on a device whose frames take `dt(scale)`. */
function play(quality: Quality, seconds: number, dt: (scale: number) => number, from = 0): number {
  let now = from;
  while (now < from + seconds) {
    const step = dt(quality.scale);
    now += step;
    quality.tick(now, step);
  }
  return now;
}

describe("quality", () => {
  it("reaches full quality on a device that keeps up", () => {
    const quality = new Quality();
    play(quality, 20, () => 1 / 60);
    expect(quality.scale).toBe(1);
    expect(quality.share).toBe(1);
  });

  it("comes down within seconds on a device that shows three pictures a second", () => {
    const quality = new Quality();
    play(quality, 15, (scale) => 0.33 * scale ** 2);
    expect(quality.scale).toBe(0.4);
    expect(quality.share).toBe(0.25);
  });

  it("settles instead of swinging between two levels", () => {
    const quality = new Quality(0);
    // Full size is too much, the next size down is comfortable.
    const now = play(quality, 10, (scale) => (scale === 1 ? 0.03 : 0.0167));
    let changes = 0;
    let before = quality.scale;
    play(
      quality,
      60,
      (scale) => {
        if (scale !== before) changes++;
        before = scale;
        return scale === 1 ? 0.03 : 0.0167;
      },
      now,
    );
    expect(changes).toBeLessThanOrEqual(6);
  });

  it("does not blame the renderer for a tab that was in the background", () => {
    const quality = new Quality(0);
    let now = play(quality, 3, () => 1 / 60);
    quality.tick(now + 90, 90);
    now = play(quality, 3, () => 1 / 60, now + 90);
    expect(quality.scale).toBe(1);
  });
});
