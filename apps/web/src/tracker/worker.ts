import { HandLandmarker, type HandLandmarkerResult } from "@mediapipe/tasks-vision";
import type { TrackedHand } from "@pocket/hands";
import { Heading, identity } from "@pocket/heading";
import type { FromTracker, ToTracker } from "./protocol.ts";

/** Finds hands and the camera's direction, away from the thread that draws. */

const post = (message: FromTracker) => self.postMessage(message);

// The page's seal already stops this. Refuse here too, so no attempt is even made.
const realFetch = self.fetch.bind(self);
self.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  return url.startsWith("blob:")
    ? realFetch(input, init)
    : Promise.reject(new TypeError("This page does not use the network."));
};

let landmarker: HandLandmarker | null = null;
let heading: Heading | null = null;
const GREY = { width: 96, height: 54 };
let small: OffscreenCanvasRenderingContext2D | null = null;
let last = 0;

async function start(loader: ArrayBuffer, binary: ArrayBuffer, model: ArrayBuffer) {
  const blob = (data: ArrayBuffer, type: string) => URL.createObjectURL(new Blob([data], { type }));
  const files = {
    wasmLoaderPath: blob(loader, "text/javascript"),
    wasmBinaryPath: blob(binary, "application/wasm"),
  };
  const make = (delegate: "GPU" | "CPU") =>
    HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetBuffer: new Uint8Array(model.slice(0)), delegate },
      canvas: new OffscreenCanvas(1, 1),
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  try {
    landmarker = await make("GPU");
    post({ kind: "ready", graphics: true });
  } catch {
    landmarker = await make("CPU");
    post({ kind: "ready", graphics: false });
  }
}

function read(result: HandLandmarkerResult): TrackedHand[] {
  return result.landmarks.map((joints, i) => {
    const points = new Float32Array(42);
    const shape = new Float32Array(63);
    joints.forEach((p, j) => {
      points.set([p.x, p.y], j * 2);
    });
    result.worldLandmarks[i].forEach((p, j) => {
      shape.set([p.x, p.y, p.z], j * 3);
    });
    const side = result.handedness[i][0];
    return { points, shape, left: side.categoryName === "Left", score: side.score };
  });
}

function grey(picture: ImageBitmap): { data: Float32Array; width: number; height: number } {
  const tall = picture.height > picture.width;
  const width = tall ? GREY.height : GREY.width;
  const height = tall ? GREY.width : GREY.height;
  if (!small || small.canvas.width !== width) {
    small = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  }
  if (!small) throw new Error("No 2D canvas in this worker.");
  small.drawImage(picture, 0, 0, width, height);
  const { data } = small.getImageData(0, 0, width, height);
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i++) {
    out[i] = (data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11) / 255;
  }
  return { data: out, width, height };
}

self.onmessage = async ({ data }: MessageEvent<ToTracker>) => {
  try {
    if (data.kind === "start") {
      await start(data.loader, data.binary, data.model);
    } else if (data.kind === "reset") {
      heading = null;
    } else if (landmarker) {
      const { id, picture, tanHalf } = data;
      const began = performance.now();
      // The tracker insists on time moving forward.
      last = Math.max(last + 1, Math.round(data.time * 1000));
      const hands = read(landmarker.detectForVideo(picture, last));
      heading ??= new Heading(tanHalf);
      const view = grey(picture);
      const { world, trust } = heading.update(view.data, view.width, view.height);
      picture.close();
      post({ kind: "seen", id, hands, world, trust, took: performance.now() - began });
    } else {
      data.picture.close();
      post({ kind: "seen", id: data.id, hands: [], world: identity(), trust: 1, took: 0 });
    }
  } catch (error) {
    post({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
  }
};
