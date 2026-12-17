import wasmLoader from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import wasmBinary from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";

/** Where one of the page's own files is. The site may live in a folder, not only at the root. */
export const own = (path: string) => `${import.meta.env.BASE_URL}${path}`;

/** Everything the camera mode needs is fetched before the page cuts its own connection. */
export interface TrackerFiles {
  loader: ArrayBuffer;
  binary: ArrayBuffer;
  model: ArrayBuffer;
}

export type Progress = (share: number) => void;

async function fetchBytes(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Could not load ${url}.`);
  const parts: Uint8Array[] = [];
  let length = 0;
  for (const reader = response.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    length += value.length;
    onBytes(value.length);
  }
  const all = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all.buffer;
}

/** Unpacked sizes, for an honest progress bar. Servers do not report them for packed files. */
const SIZES = { loader: 336_900, binary: 14_754_812, model: 7_819_105 };

export async function loadTracker(progress: Progress): Promise<TrackerFiles> {
  const total = SIZES.loader + SIZES.binary + SIZES.model;
  let got = 0;
  const count = (n: number) => {
    got += n;
    progress(Math.min(1, got / total));
  };
  const runtime = { loader: wasmLoader, binary: wasmBinary };
  if (import.meta.env.DEV) {
    // Vite serves workers as modules while developing, and they need the module build.
    runtime.loader = (
      await import("@mediapipe/tasks-vision/vision_wasm_module_internal.js?url")
    ).default;
    runtime.binary = (
      await import("@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url")
    ).default;
  }
  const [loader, binary, model] = await Promise.all([
    fetchBytes(runtime.loader, count),
    fetchBytes(runtime.binary, count),
    fetchBytes(own("models/hand_landmarker.task"), count),
  ]);
  return { loader, binary, model };
}

export async function loadImage(url: string): Promise<ImageBitmap> {
  return createImageBitmap(await (await fetch(url)).blob());
}
