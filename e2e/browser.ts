import type { Page } from "@playwright/test";

export { expect, test } from "@playwright/test";

/** Served from a folder, as on GitHub Pages, so an address that starts at the root shows up. */
export const FOLDER = "/pocket-black-hole/";
export const APP = `http://localhost:4173${FOLDER}`;
export const BENCH = "http://localhost:5199/";

export const line = (page: Page) => page.locator(".line");

/** No graphics chip: everything is drawn by the processor. */
export const SOFT = process.platform !== "darwin" || Boolean(process.env.SOFT);
