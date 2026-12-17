import { defineConfig } from "@playwright/test";
import { FOLDER, SOFT } from "./e2e/browser.ts";
import { FILM } from "./e2e/setup.ts";

const ci = Boolean(process.env.CI);
const gpu = SOFT
  ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
  : ["--use-angle=metal", "--enable-gpu"];

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/setup.ts",
  // One graphics chip, so one test at a time.
  workers: 1,
  timeout: ci ? 240_000 : 90_000,
  expect: { timeout: SOFT ? 90_000 : 5_000 },
  retries: ci ? 1 : 0,
  reporter: ci ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    // Without a graphics chip a full-size picture takes seconds.
    viewport: SOFT ? { width: 480, height: 400 } : { width: 1280, height: 820 },
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chrome",
      use: {
        browserName: "chromium",
        channel: "chrome",
        permissions: ["camera"],
        launchOptions: {
          args: [
            ...gpu,
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            `--use-file-for-fake-video-capture=${FILM}`,
          ],
        },
      },
    },
    // The engine of Safari. Here it has no stand-in for a camera, gets no mouse events on a canvas
    // (an empty page gets none either), and needs a graphics chip.
    ...(SOFT
      ? []
      : [
          {
            name: "webkit",
            grepInvert: /camera|hands|start page|picture/,
            use: { browserName: "webkit" as const },
          },
        ]),
  ],
  webServer: [
    {
      // Built too: the development server reloads the page when a source file changes.
      command:
        "pnpm --filter @pocket/bench exec vite build && pnpm --filter @pocket/bench exec vite preview --port 5199",
      port: 5199,
      reuseExistingServer: !ci,
    },
    {
      // The built app, because only that one carries the security policy.
      command: `pnpm --filter @pocket/web build && pnpm --filter @pocket/web preview --port 4173 --base ${FOLDER}`,
      port: 4173,
      reuseExistingServer: !ci,
    },
  ],
});
