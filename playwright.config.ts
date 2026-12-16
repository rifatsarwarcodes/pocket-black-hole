import { defineConfig } from "@playwright/test";
import { SOFT } from "./e2e/browser.ts";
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
  retries: ci ? 1 : 0,
  reporter: ci ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    browserName: "chromium",
    channel: "chrome",
    viewport: { width: 1280, height: 820 },
    trace: "retain-on-failure",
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
  webServer: [
    {
      command: "pnpm --filter @pocket/bench exec vite",
      port: 5199,
      reuseExistingServer: !ci,
    },
    {
      // The built app, because only that one carries the security policy.
      command: "pnpm --filter @pocket/web build && pnpm --filter @pocket/web preview --port 4173",
      port: 4173,
      reuseExistingServer: !ci,
    },
  ],
});
