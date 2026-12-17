import { readFileSync } from "node:fs";
import type { look } from "../bench/src/bench.ts";
import { BENCH, expect, test } from "./browser.ts";

const file = (path: string) => readFileSync(new URL(path, import.meta.url));

/**
 * The shaders must give the answer PyTorch gives. training/reference.py records that answer.
 *
 * Two questions, kept apart. With 32-bit maps nothing but a mistake in a layer or in the weights
 * can cause a difference, so almost none is allowed. The app stores 16 bits, and a graphics chip
 * that really does so rounds after every layer. That may move the answer a little, but must stay
 * far below the network's own error in depth, which is about a tenth.
 */
const LIMITS = {
  full: { typical: 0.0001, worst: 0.0005 },
  half: { typical: 0.01, worst: 0.03 },
} as const;

const NAMES = {
  full: "is the network that was trained",
  half: "loses little to 16-bit rounding",
} as const;

for (const size of ["base", "lite"] as const) {
  for (const precision of ["full", "half"] as const) {
    test(`the ${size} network in shaders ${NAMES[precision]}`, async ({ page }) => {
      await page.goto(BENCH);
      await page.waitForFunction(() => "bench" in window);
      const models = `../apps/web/public/models/roomsense-${size}`;
      const { result } = await page.evaluate(
        ([s, picture, index, blob, p]) =>
          (window as unknown as { bench: { look: typeof look } }).bench.look(
            s as "base" | "lite",
            picture,
            JSON.parse(index),
            blob,
            p as "half" | "full",
          ),
        [
          size,
          `data:image/png;base64,${file("fixtures/room.png").toString("base64")}`,
          file(`${models}.json`).toString(),
          file(`${models}.bin`).toString("base64"),
          precision,
        ],
      );
      const bytes = file(`fixtures/roomsense-${size}.f32`);
      const right = new Float32Array(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
      );
      expect(result).toHaveLength(right.length);
      for (const [channel, name] of ["depth", "person"].entries()) {
        const errors: number[] = [];
        const values: number[] = [];
        for (let i = channel; i < right.length; i += 2) {
          errors.push(Math.abs(result[i] - right[i]));
          values.push(right[i]);
        }
        errors.sort((a, b) => a - b);
        const spread = Math.max(...values) - Math.min(...values);
        const typical = errors[Math.floor(errors.length / 2)] / spread;
        const worst = errors[Math.floor(errors.length * 0.99)] / spread;
        test.info().annotations.push({ type: name, description: `${typical}, ${worst}` });
        expect(typical, `${name}, typical`).toBeLessThan(LIMITS[precision].typical);
        expect(worst, `${name}, 99 of 100 pixels`).toBeLessThan(LIMITS[precision].worst);
      }
    });
  }
}
