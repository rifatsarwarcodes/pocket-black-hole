import { readFile } from "node:fs/promises";
import { ALL_FORMATS, BufferSource, EncodedPacketSink, Input } from "mediabunny";
import { APP, expect, line, SOFT, test } from "./browser.ts";

test("two holes on the start page fall into each other", async ({ page }) => {
  await page.goto(APP);
  await expect(line(page)).toContainText("This one weighs");
  const box = await page.locator("#view").boundingBox();
  if (!box) throw new Error("There is no view.");
  const at = (x: number) => [box.x + box.width * x, box.y + box.height * 0.55] as const;
  await page.mouse.move(...at(0.39));
  await page.waitForTimeout(400);
  await page.mouse.click(...at(0.39));
  await page.mouse.move(...at(0.7), { steps: 4 });
  await expect(line(page)).toContainText("Now move yours close", { timeout: 20_000 });
  await page.mouse.move(...at(0.44), { steps: 8 });
  await expect(line(page)).toContainText(/Merged|Too close/, { timeout: 60_000 });
  await expect(line(page)).toContainText("left as gravitational waves", { timeout: 60_000 });
});

test("once the camera is open nothing leaves the page", async ({ page }) => {
  // Chrome also reports requests it refused, so count those that were let through.
  const asked: string[] = [];
  page.context().on("requestfinished", (r) => asked.push(r.url()));
  await page.goto(APP);
  await expect(line(page)).toContainText("This one weighs");
  await page.getByRole("button", { name: /camera/i }).click();
  await expect(page.locator(".note")).toContainText("has cut its own connection");
  const opened = asked.length;
  // Every way out that a page has.
  const ways = await page.evaluate(async () => {
    const out: Record<string, string> = {};
    const url = `${location.origin}/icon.svg`;
    const settle = (load: (ok: () => void, no: () => void) => void) =>
      new Promise<string>((done) => {
        load(
          () => done("open"),
          () => done("shut"),
        );
        setTimeout(() => done("shut"), 1500);
      });
    out.fetch = await settle((ok, no) => void fetch(url).then(ok, no));
    out.image = await settle((ok, no) => {
      const image = new Image();
      image.onload = ok;
      image.onerror = no;
      image.src = url;
    });
    out.socket = await settle((ok, no) => {
      try {
        const socket = new WebSocket(url.replace("http", "ws"));
        socket.onopen = ok;
        socket.onerror = no;
      } catch {
        no();
      }
    });
    out.script = await settle((ok, no) => {
      const script = document.createElement("script");
      script.onload = ok;
      script.onerror = no;
      script.src = "/sw.js";
      document.head.append(script);
    });
    out.style = await settle((ok, no) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.onload = ok;
      link.onerror = no;
      link.href = url;
      document.head.append(link);
    });
    out.peer = typeof RTCPeerConnection === "undefined" ? "shut" : "open";
    navigator.sendBeacon(url, "x");
    return out;
  });
  expect(new Set(Object.values(ways))).toEqual(new Set(["shut"]));
  await page.waitForTimeout(3000);
  const own = new URL(APP).origin;
  expect(asked.filter((u) => !u.startsWith(own) && !u.startsWith(`blob:${own}`))).toEqual([]);
  expect(asked.slice(opened).filter((u) => !u.startsWith("blob:"))).toEqual([]);
});

test("hands hold holes, and the clip runs smoothly", async ({ page }) => {
  test.skip(SOFT, "Without a graphics chip the tracker sees about one picture a second.");
  await page.goto(APP);
  await expect(line(page)).toContainText("This one weighs");
  await page.getByRole("button", { name: /camera/i }).click();
  await expect(line(page)).toContainText(/holding|in two hands/, { timeout: 60_000 });

  const shutter = page.locator(".shutter");
  await expect(shutter).toHaveAttribute("aria-label", /Save the last [4-9]/, { timeout: 60_000 });
  await shutter.click();
  const video = page.locator(".sheet video");
  await expect(video).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth))
    .toBeGreaterThan(400);

  // Judge the file, not the player: how smoothly it plays depends on what else the computer does.
  const saving = page.waitForEvent("download");
  await page.getByText("Save video").click();
  const bytes = await readFile(await (await saving).path());
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(bytes) });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error("The clip has no picture.");
  const times: number[] = [];
  for await (const packet of new EncodedPacketSink(track).packets()) times.push(packet.timestamp);
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  expect(times.length).toBeGreaterThan(60);
  // Pictures may be dropped on a busy computer, but the clip must never stand still.
  expect(Math.max(...gaps)).toBeLessThan(0.5);
  const typical = gaps.sort((x, y) => x - y)[Math.floor(gaps.length / 2)];
  expect(typical).toBeLessThan(0.06);
});

test("the camera stays off if the page cannot be sealed", async ({ page }) => {
  await page.addInitScript(() => {
    // A browser that ignores policies added by scripts.
    const append = Element.prototype.append;
    Element.prototype.append = function (...nodes) {
      const kept = nodes.filter((n) => !(n instanceof HTMLMetaElement));
      append.apply(this, kept);
    };
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (want) => {
      document.documentElement.dataset.asked = "yes";
      return ask(want);
    };
  });
  await page.goto(APP);
  await expect(line(page)).toContainText("This one weighs");
  await page.getByRole("button", { name: /camera/i }).click();
  await expect(line(page)).toContainText("the camera stays off", { timeout: 30_000 });
  await expect(page.locator("html")).not.toHaveAttribute("data-asked", "yes");
});
