import { fleshOf, Holders, poseOf, type TrackedHand } from "@pocket/hands";
import { Lens, type Scene, UPRIGHT } from "@pocket/lens";
import { type Precision, RoomSense, readWeights } from "@pocket/roomsense";
import { type Hole, massOfShadow, type Vec3 } from "@pocket/spacetime";
import { photograph, strike, truth } from "./room.ts";

/** Runs in the browser; the Playwright tests and the evaluation call these by name. */

const WIDTH = 1280;
const HEIGHT = 720;
const TAN: [number, number] = [0.62, (0.62 * HEIGHT) / WIDTH];

export const ARRANGEMENTS: Record<string, Hole[]> = {
  one: [{ at: [-0.1, -0.02, 0.45], mass: massOfShadow(0.035) }],
  small: [{ at: [-0.1, 0.0, 0.48], mass: massOfShadow(0.015) }],
  two: [
    { at: [-0.16, 0.0, 0.45], mass: massOfShadow(0.026) },
    { at: [0.02, 0.02, 0.48], mass: massOfShadow(0.022) },
  ],
};

const sceneOf = (holes: Hole[], more: Partial<Scene> = {}): Scene => ({
  holes,
  hands: [],
  world: UPRIGHT,
  steady: 1,
  mirror: false,
  ...more,
});

let photo: ReturnType<typeof photograph> | null = null;
const lenses = new Map<string, Lens>();

async function lensFor(probe: boolean, steps: number): Promise<Lens> {
  photo ??= photograph(WIDTH, HEIGHT, TAN);
  const key = `${probe} ${steps}`;
  let lens = lenses.get(key);
  if (!lens) {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    document.body.append(canvas);
    lens = new Lens(canvas, { probe, steps });
    const source = await createImageBitmap(photo.image);
    lens.look({ source, width: WIDTH, height: HEIGHT, tanHalf: TAN[0] }, sceneOf([]));
    lens.forceDepth(photo.inverse, photo.people, WIDTH, HEIGHT, sceneOf([]));
    lenses.set(key, lens);
  }
  return lens;
}

export interface Comparison {
  /** Pixels whose light really comes from something the camera can see. */
  compared: number;
  /** Distance on the picture between the right source and the one used, in pixels. */
  median: number;
  p90: number;
  /** Share within three pixels of the right place. */
  close: number;
  /** Share of pixels where renderer and truth agree on whether light was swallowed. */
  shadowAgreement: number;
  /** A few of the largest errors: x, y, pixels, where the renderer took its light, right surface. */
  worst: (number | string)[][];
  byName: Record<string, { count: number; median: number }>;
}

const uvOf = ([x, y, z]: Vec3) => [(x / z / TAN[0]) * 0.5 + 0.5, (y / z / TAN[1]) * 0.5 + 0.5];
const middle = (v: number[], q = 0.5) =>
  [...v].sort((a, b) => a - b)[Math.floor(v.length * q)] ?? 0;

/** Check the shader against step-by-step integration through the exact room. */
export async function compare(
  name: string,
  { flatWall = 0, steps = 26, stride = 9, around = 0.2 } = {},
): Promise<Comparison> {
  const holes = ARRANGEMENTS[name];
  const lens = await lensFor(true, steps);
  lens.draw(sceneOf(holes, { flatWall }), WIDTH, HEIGHT);
  const got = lens.readPicture();
  const errors: number[] = [];
  const named: Record<string, number[]> = {};
  const worst: (number | string)[][] = [];
  let agree = 0;
  let all = 0;
  for (let y = 4; y < HEIGHT; y += stride) {
    for (let x = 4; x < WIDTH; x += stride) {
      const d: Vec3 = [
        (((x + 0.5) / WIDTH) * 2 - 1) * TAN[0],
        (((y + 0.5) / HEIGHT) * 2 - 1) * TAN[1],
        1,
      ];
      const near = holes.some(
        (h) => Math.hypot(d[0] - h.at[0] / h.at[2], d[1] - h.at[1] / h.at[2]) < around * 2,
      );
      if (!near) continue;
      const right = truth(holes, d);
      const i = ((HEIGHT - 1 - y) * WIDTH + x) * 4;
      const swallowed = got[i + 3] < 0;
      all++;
      if (swallowed === (right === null)) agree++;
      if (!right || swallowed) continue;
      const [u, v] = uvOf(right.at);
      if (right.at[2] <= 0 || u < 0 || u > 1 || v < 0 || v > 1) continue;
      // Skip what the camera cannot see because something stands in front of it.
      const straight = strike([0, 0, 0], right.at, 2);
      if (!straight || Math.hypot(...right.at) > Math.hypot(...straight.at) * 1.002) continue;
      const at: Vec3 = [got[i], got[i + 1], got[i + 2]];
      let error = 1e4;
      if (at[2] > 0) {
        const [gu, gv] = uvOf(at);
        error = Math.min(1e4, Math.hypot((gu - u) * WIDTH, (gv - v) * HEIGHT));
      }
      if (error > 5 && worst.length < 4000) {
        worst.push([x, y, Math.round(error), got[i + 3], right.name]);
      }
      errors.push(error);
      named[right.name] ??= [];
      named[right.name].push(error);
    }
  }
  return {
    compared: errors.length,
    median: middle(errors),
    p90: middle(errors, 0.9),
    close: errors.filter((e) => e < 3).length / errors.length,
    shadowAgreement: agree / all,
    worst: worst.filter((_, i) => i % Math.ceil(worst.length / 12) === 0),
    byName: Object.fromEntries(
      Object.entries(named).map(([k, v]) => [k, { count: v.length, median: middle(v) }]),
    ),
  };
}

/** Draw an arrangement on screen, to look at. */
export async function show(name: string, more: Partial<Scene> = {}, steps = 26): Promise<void> {
  const lens = await lensFor(false, steps);
  const scene = sceneOf(name ? ARRANGEMENTS[name] : [], more);
  lens.draw(scene, WIDTH, HEIGHT);
  lens.present(scene);
}

/** Milliseconds per drawn frame, waiting for the graphics chip to finish each one. */
export async function speed(name: string, width: number, height: number, steps = 24) {
  const lens = await lensFor(false, steps);
  const scene = sceneOf(name ? ARRANGEMENTS[name] : []);
  const pixel = new Float32Array(4);
  const wait = () => {
    const { gl } = lens.gpu;
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixel);
  };
  const times: number[] = [];
  for (let i = 0; i < 12; i++) {
    const t = performance.now();
    lens.draw(scene, width, height);
    wait();
    times.push(performance.now() - t);
  }
  return middle(times);
}

/** What the depth network makes of a picture that already has the size it wants. */
export async function look(
  size: "base" | "lite",
  picture: string,
  index: object,
  blob: string,
  precision: Precision = "half",
) {
  const { gpu } = await lensFor(false, 24);
  const bytes = await (await fetch(`data:application/octet-stream;base64,${blob}`)).arrayBuffer();
  const weights = readWeights(index as Parameters<typeof readWeights>[0], bytes);
  if (weights.size !== size) throw new Error(`These are the ${weights.size} weights.`);
  const image = await createImageBitmap(await (await fetch(picture)).blob(), {
    colorSpaceConversion: "none",
  });
  const texture = gpu.texture("srgb8", image.width, image.height, { filter: "nearest" });
  gpu.upload(texture, image);
  const net = new RoomSense(gpu, weights, image.width, image.height, precision);
  net.advance(texture);
  const out = gpu.target([net.output], [0]);
  const rgba = gpu.read(out);
  const result: number[] = [];
  for (let i = 0; i < rgba.length; i += 4) result.push(rgba[i], rgba[i + 1]);
  net.dispose();
  gpu.free(out, texture);
  return { result, parameters: net.parameters, passes: net.length };
}

export interface Recorded {
  left: boolean;
  score: number;
  points: number[];
  shape: number[];
}

/**
 * One still of a photo with a hole in every hand, made the way the app makes it: estimated depth,
 * the hand as ruler, the holder's own idea of where a hole floats. Needs no camera and no hurry.
 */
export async function hold(
  photo: string,
  hands: Recorded[],
  index: object,
  blob: string,
  more: Partial<Scene> = {},
): Promise<string> {
  const [width, height, tanHalf] = [720, 1280, 0.66];
  const image = await createImageBitmap(await (await fetch(photo)).blob());
  const paper = new OffscreenCanvas(width, height);
  const pen = paper.getContext("2d") as OffscreenCanvasRenderingContext2D;
  pen.fillStyle = "#6d7a70";
  pen.fillRect(0, 0, width, height);
  const tall = (image.height * width) / image.width;
  pen.drawImage(image, 0, (height - tall) / 2, width, tall);
  const picture = { source: await createImageBitmap(paper), width, height, tanHalf };

  const tracked: TrackedHand[] = hands.map((h) => ({
    ...h,
    points: Float32Array.from(h.points),
    shape: Float32Array.from(h.shape),
  }));
  const poses = tracked.flatMap((h) => poseOf(h, [(tanHalf * width) / height, tanHalf]) ?? []);
  const holders = new Holders();
  let time = 0;
  for (let i = 0; i < 90; i++) {
    time = i / 30;
    holders.update(poses, time);
    holders.advance(time, 1 / 30);
  }
  const holes = holders.items.map((h) => ({ at: h.at(time), mass: h.mass }));
  const scene = sceneOf(holes, {
    hands: poses.map((p) => ({ joints: fleshOf(p) })),
    mirror: true,
    ...more,
  });

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const lens = new Lens(canvas);
  lens.look(picture, scene);
  const bytes = await (await fetch(`data:application/octet-stream;base64,${blob}`)).arrayBuffer();
  const weights = readWeights(index as Parameters<typeof readWeights>[0], bytes);
  lens.attach(new RoomSense(lens.gpu, weights, 160, 256));
  for (let i = 0; i < 10; i++) lens.look(picture, scene);
  lens.draw(scene, width, height);
  lens.present(scene);
  return canvas.toDataURL("image/png");
}

Object.assign(window, { bench: { compare, hold, look, show, speed } });
