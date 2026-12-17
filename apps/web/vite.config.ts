import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { defineConfig, type Plugin } from "vite";

/** What the page may do before it seals itself: talk to its own server and nobody else. */
const POLICY = [
  "default-src 'self'",
  "script-src 'self' blob: 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "connect-src 'self' blob:",
  "img-src 'self' blob: data:",
  "media-src blob: mediastream:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const policy: Plugin = {
  name: "content-security-policy",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: POLICY },
      injectTo: "head-prepend",
    },
  ],
};

/** The site hands out other people's work too, so their licences go with it. */
const licences: Plugin = {
  name: "licences",
  apply: "build",
  generateBundle() {
    const text = (path: string | URL) => readFileSync(path, "utf8");
    const font = createRequire(import.meta.url).resolve(
      "@fontsource-variable/mona-sans/package.json",
    );
    const notice = text(new URL("../../NOTICE", import.meta.url));
    const fontLicence = text(font.replace("package.json", "LICENSE"));
    this.emitFile({
      type: "asset",
      fileName: "NOTICE.txt",
      source: `${notice}\n---- Mona Sans ----\n\n${fontLicence}`,
    });
    this.emitFile({
      type: "asset",
      fileName: "LICENSE.txt",
      source: text(new URL("../../LICENSE", import.meta.url)),
    });
  },
  transformIndexHtml: () => [
    { tag: "link", attrs: { rel: "license", href: "./NOTICE.txt" }, injectTo: "head" },
  ],
};

export default defineConfig({
  // Every address is relative, so the same files work at the root of a site or in a folder of it.
  base: "./",
  plugins: [policy, licences],
  // One script and one style sheet: after the page seals itself nothing more can be loaded.
  build: { target: "es2023", assetsInlineLimit: 0, modulePreload: false },
  worker: { format: "iife" },
});
