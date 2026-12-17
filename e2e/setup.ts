import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

/** A photo of two open hands, from MediaPipe's public test data. Not ours, so not in the repo. */
const PHOTO = "https://storage.googleapis.com/mediapipe-tasks/hand_landmarker/woman_hands.jpg";

/** Chrome plays this in a loop in place of a camera. */
export const FILM = new URL("./.cache/hands.y4m", import.meta.url).pathname;

/** The photo itself, for stills. */
export const STILL = new URL("./.cache/hands.jpg", import.meta.url).pathname;

const WIDTH = 1280;
const HEIGHT = 720;

export default async function setup(): Promise<void> {
  if (existsSync(FILM) && existsSync(STILL)) return;
  const response = await fetch(PHOTO);
  if (!response.ok) throw new Error(`The test photo did not load: ${response.status}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const photo = bytes.toString("base64");
  await mkdir(new URL("./.cache/", import.meta.url), { recursive: true });
  await writeFile(STILL, bytes);

  // Chrome refuses many JPEGs as a camera, so let it decode the photo and write plain video.
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  const planes = await page.evaluate(
    async ([source, width, height]) => {
      const image = new Image();
      image.src = `data:image/jpeg;base64,${source}`;
      await image.decode();
      const canvas = new OffscreenCanvas(width, height);
      const pen = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
      const k = Math.min(width / image.width, height / image.height);
      const [w, h] = [image.width * k, image.height * k];
      pen.fillStyle = "#6d7a70";
      pen.fillRect(0, 0, width, height);
      pen.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
      const { data } = pen.getImageData(0, 0, width, height);
      const out = new Uint8Array(width * height * 1.5);
      const quarter = (width * height) / 4;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          const [r, g, b] = data.subarray(i * 4, i * 4 + 3);
          out[i] = 16 + 0.257 * r + 0.504 * g + 0.098 * b;
          if (x % 2 || y % 2) continue;
          const c = width * height + (y / 2) * (width / 2) + x / 2;
          out[c] = 128 - 0.148 * r - 0.291 * g + 0.439 * b;
          out[c + quarter] = 128 + 0.439 * r - 0.368 * g - 0.071 * b;
        }
      }
      let text = "";
      for (let i = 0; i < out.length; i += 32768) {
        text += String.fromCharCode(...out.subarray(i, i + 32768));
      }
      return btoa(text);
    },
    [photo, WIDTH, HEIGHT] as const,
  );
  await browser.close();

  const frame = Buffer.concat([Buffer.from("FRAME\n"), Buffer.from(planes, "base64")]);
  const header = Buffer.from(`YUV4MPEG2 W${WIDTH} H${HEIGHT} F30:1 Ip A1:1 C420jpeg\n`);
  await writeFile(FILM, Buffer.concat([header, frame, frame, frame, frame]));
}
