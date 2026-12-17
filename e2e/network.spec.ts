import { readFileSync } from "node:fs";
import type { look } from "../bench/src/bench.ts";
import { BENCH, expect, test } from "./browser.ts";

const file = (path: string) => readFileSync(new URL(path, import.meta.url));

/** The shaders must give the answer PyTorch gives. training/reference.py records that answer. */
for (const size of ["base", "lite"] as const) {
  test(`the ${size} network in shaders is the network that was trained`, async ({ page }) => {
    await page.goto(BENCH);
    await page.waitForFunction(() => "bench" in window);
    const models = `../apps/web/public/models/roomsense-${size}`;
    const { result } = await page.evaluate(
      ([s, picture, index, blob]) =>
        (window as unknown as { bench: { look: typeof look } }).bench.look(
          s as "base" | "lite",
          picture,
          JSON.parse(index),
          blob,
        ),
      [
        size,
        `data:image/png;base64,${file("fixtures/room.png").toString("base64")}`,
        file(`${models}.json`).toString(),
        file(`${models}.bin`).toString("base64"),
      ],
    );
    const bytes = file(`fixtures/roomsense-${size}.f32`);
    const right = new Float32Array(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    );
    expect(result).toHaveLength(right.length);
    for (const channel of [0, 1]) {
      const errors: number[] = [];
      const values: number[] = [];
      for (let i = channel; i < right.length; i += 2) {
        errors.push(Math.abs(result[i] - right[i]));
        values.push(right[i]);
      }
      errors.sort((a, b) => a - b);
      const spread = Math.max(...values) - Math.min(...values);
      const typical = errors[Math.floor(errors.length / 2)] / spread;
      test
        .info()
        .annotations.push({ type: "error", description: `channel ${channel}: ${typical}` });
      expect(errors[Math.floor(errors.length / 2)] / spread).toBeLessThan(0.004);
      expect(errors[Math.floor(errors.length * 0.99)] / spread).toBeLessThan(0.02);
    }
  });
}
