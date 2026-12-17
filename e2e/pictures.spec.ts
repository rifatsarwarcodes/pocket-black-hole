import { readFileSync, writeFileSync } from "node:fs";
import type { hold, Recorded } from "../bench/src/bench.ts";
import { APP, BENCH, expect, line, SOFT, test } from "./browser.ts";
import { STILL } from "./setup.ts";

/**
 * Pictures for people to look at. Numbers cannot tell whether a sleeve looks torn. Find them in
 * test-results/pictures. GitHub keeps only those of the start page.
 */

const file = (path: string) => readFileSync(new URL(path, import.meta.url));
const folder = new URL("../test-results/pictures/", import.meta.url);

test.beforeAll(async () => {
  const { mkdirSync } = await import("node:fs");
  mkdirSync(folder, { recursive: true });
});

const hands = (
  JSON.parse(file("../packages/hands/test/photos.json").toString()) as (Recorded & {
    photo: string;
  })[]
).filter((h) => h.photo === "woman_hands");

for (const size of ["base", "lite"] as const) {
  for (const truth of [0, 1]) {
    test(`picture: a hole in each hand, ${size} network${truth ? ", light sources" : ""}`, async ({
      page,
    }) => {
      await page.goto(BENCH);
      await page.waitForFunction(() => "bench" in window);
      const models = `../apps/web/public/models/roomsense-${size}`;
      const url = await page.evaluate(
        ([photo, recorded, index, blob, t]) =>
          (window as unknown as { bench: { hold: typeof hold } }).bench.hold(
            photo as string,
            recorded as Recorded[],
            JSON.parse(index as string),
            blob as string,
            { truth: t as number },
          ),
        [
          `data:image/jpeg;base64,${readFileSync(STILL).toString("base64")}`,
          hands,
          file(`${models}.json`).toString(),
          file(`${models}.bin`).toString("base64"),
          truth,
        ],
      );
      const png = Buffer.from(url.split(",")[1], "base64");
      writeFileSync(new URL(`hands-${size}${truth ? "-sources" : ""}.png`, folder), png);
      expect(png.length).toBeGreaterThan(100_000);
    });
  }
}

test("picture: the start page", async ({ page }) => {
  const save = (name: string) =>
    page.screenshot({ path: new URL(`${name}.png`, folder).pathname, timeout: 120_000 });
  if (!SOFT) await page.setViewportSize({ width: 1200, height: 760 });
  await page.goto(APP);
  await expect(line(page)).toContainText("This one weighs");
  await page.waitForTimeout(8000);
  await save("start");
  await page.getByRole("button", { name: "Light sources" }).click({ timeout: 60_000 });
  await page.waitForTimeout(8000);
  await save("sources");
});
