import type { Comparison } from "../bench/src/bench.ts";
import { BENCH, expect, test } from "./browser.ts";

/**
 * Every pixel near the hole, against step-by-step integration of the light's path through a
 * room whose shape is known exactly.
 */
const LIMITS: Record<string, { median: number; close: number; shadow: number }> = {
  one: { median: 0.2, close: 0.96, shadow: 0.999 },
  small: { median: 0.2, close: 0.9, shadow: 0.999 },
  two: { median: 1.5, close: 0.88, shadow: 0.995 },
};

test.beforeEach(async ({ page }) => {
  await page.goto(BENCH);
  await page.waitForFunction(() => "bench" in window);
});

const compare = (page: import("@playwright/test").Page, name: string, flatWall = 0) =>
  page.evaluate(
    ([n, wall]) =>
      (window as unknown as { bench: { compare: typeof run } }).bench.compare(n as string, {
        flatWall: wall as number,
      }),
    [name, flatWall],
  );
declare function run(name: string, options: object): Promise<Comparison>;

for (const [name, limit] of Object.entries(LIMITS)) {
  test(`light arrives from the right place: ${name}`, async ({ page }) => {
    const result = await compare(page, name);
    expect(result.compared).toBeGreaterThan(1000);
    expect(result.median).toBeLessThan(limit.median);
    expect(result.close).toBeGreaterThan(limit.close);
    expect(result.shadowAgreement).toBeGreaterThan(limit.shadow);
  });
}

test("real depth beats a flat wall by a wide margin", async ({ page }) => {
  const real = await compare(page, "one");
  const flat = await compare(page, "one", 2.5);
  expect(flat.median).toBeGreaterThan(20 * real.median);
});
