import { chirp, Recorder, type Sound } from "@pocket/clip";
import {
  type Carrier,
  Floating,
  fleshOf,
  type HandPose,
  Holders,
  poseOf,
  Spring,
} from "@pocket/hands";
import { type HandShape, Lens, type Provenance, type Scene, UPRIGHT } from "@pocket/lens";
import { RoomSense, type Weights } from "@pocket/roomsense";
import {
  CAPTURE_DISTANCE,
  earths,
  type Hole,
  Merger,
  shadowOfMass,
  slowdown,
  type Vec3,
} from "@pocket/spacetime";
import type { Camera } from "./camera.ts";
import { Quality } from "./quality.ts";
import type { Speaker } from "./speaker.ts";
import type { Seen, Tracker } from "./tracker/client.ts";

/** Total masses of time per second while two holes merge. */
const PACE = 200;
/** How long a picture may wait for its hands before it is shown with a prediction, in seconds. */
const PATIENCE = 0.05;
const REACH = 0.5;

interface Waiting {
  source: VideoFrame | ImageBitmap;
  time: number;
}

interface Merging {
  merger: Merger;
  from: [Carrier, Carrier];
  centre: Spring[];
  across: Vec3;
  up: Vec3;
}

/** What the interface needs to know to talk about what is going on. */
export interface Status {
  mode: "demo" | "camera";
  holes: number;
  earths: number;
  hands: number;
  merging: boolean;
  /** Earth masses lost as waves and how slowly it was shown, for a while after a merger. */
  merged: { lost: number; slower: number } | null;
  provenance: Provenance;
  clipSeconds: number;
  clipPossible: boolean;
  dropped: boolean;
}

export class Stage {
  readonly recorder = new Recorder();
  gas = false;
  truth = false;
  /** Called when something goes wrong that the person should hear about. */
  onTrouble: (message: string) => void = () => {};

  private readonly canvas: HTMLCanvasElement;
  private readonly lens: Lens;
  private readonly speaker: Speaker;
  private readonly quality: Quality;
  private readonly holders = new Holders();
  private readonly floats = new Map<number | "mouse" | "left", Floating>();
  private readonly gasLight = new Spring(0, 4);
  private readonly truthLight = new Spring(0, 14);
  private demo: { source: TexImageSource; width: number; height: number; tanHalf: number } | null =
    null;
  private weights: Weights | null = null;
  private network: RoomSense | null = null;
  private camera: Camera | null = null;
  private waiting: Waiting | null = null;
  private ready: Waiting | null = null;
  private shown = 0;
  private hands: HandShape[] = [];
  private world = UPRIGHT;
  private trust = 1;
  private merging: Merging | null = null;
  private merged: { lost: number; slower: number; until: number } | null = null;
  private armed = true;
  private gasTurn = 0;
  private last = 0;
  private running = false;
  private touched = false;
  private measured = 0;
  private demoLooks = 0;

  constructor(canvas: HTMLCanvasElement, speaker: Speaker) {
    this.canvas = canvas;
    this.speaker = speaker;
    const small = Math.min(screen.width, screen.height) < 600;
    this.lens = new Lens(canvas, {
      steps: 24,
      depthSize: small ? 288 : 384,
      memorySize: small ? 1024 : 2048,
    });
    this.quality = new Quality(small ? 2 : 1);
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.running = false;
      this.onTrouble("The graphics chip was reset. Reload the page to go on.");
    });
    this.bindPointer();
  }

  teach(weights: Weights): void {
    this.weights = weights;
    this.fitNetwork();
  }

  /** Show a still room. `around` is everything the camera would have seen by turning round. */
  showRoom(
    source: TexImageSource,
    width: number,
    height: number,
    tanHalf: number,
    around: ImageBitmap,
  ) {
    this.demo = { source, width, height, tanHalf };
    this.lens.look(this.demo, this.scene());
    this.lens.recall(around, 4);
    this.fitNetwork();
    this.floats.set("mouse", new Floating([-0.06, 0.06, REACH], 0.028));
  }

  /** The still room changed, for instance because its writing was set again. */
  repaint(source: TexImageSource): void {
    if (this.demo) this.demo.source = source;
    this.demoLooks = 0;
  }

  useCamera(camera: Camera, tracker: Tracker): void {
    this.camera?.stop();
    this.camera = camera;
    this.demo = null;
    this.floats.clear();
    this.holders.items.length = 0;
    this.merging = null;
    this.armed = true;
    this.hands = [];
    this.world = UPRIGHT;
    this.recorder.stop();
    this.lens.reset();
    tracker.reset();
    this.dropPictures();
    camera.onPicture(() => {
      if (this.camera === camera) void this.takePicture(camera, tracker);
    });
    camera.onEnd(() => this.onTrouble("The camera was disconnected. Reload the page to go on."));
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now() / 1000;
    const loop = () => {
      if (!this.running) return;
      this.tick(performance.now() / 1000);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  get status(): Status {
    const holes = this.holes();
    const now = performance.now() / 1000;
    return {
      mode: this.camera ? "camera" : "demo",
      holes: holes.length,
      earths: earths(holes.reduce((n, h) => n + h.mass, 0)),
      hands: this.holders.items.filter((h) => h.present(this.shown)).length,
      merging: this.merging !== null,
      merged: this.merged && this.merged.until > now ? this.merged : null,
      provenance: this.lens.provenance,
      clipSeconds: this.recorder.ready,
      clipPossible: !this.recorder.failed,
      dropped: this.floats.has("left"),
    };
  }

  // ---------------------------------------------------------------- pictures in

  private async takePicture(camera: Camera, tracker: Tracker): Promise<void> {
    const time = performance.now() / 1000;
    if (tracker.busy) {
      // The tracker is slower than the camera. Show this picture with the hands where they are
      // heading, unless one is still waiting its turn.
      if (!this.waiting) this.replaceReady({ source: await snapshot(camera.video), time });
      return;
    }
    const [width, height] = camera.size;
    if (!width) return;
    const picture: Waiting = { source: await snapshot(camera.video), time };
    this.closeWaiting();
    this.waiting = picture;
    const k = 512 / Math.max(width, height);
    const small = await createImageBitmap(picture.source, {
      resizeWidth: Math.round(width * k),
      resizeHeight: Math.round(height * k),
      resizeQuality: "low",
    });
    if (tracker.busy) {
      small.close();
      return;
    }
    const long = Math.max(width, height);
    const tan: [number, number] = [
      (camera.tanHalf * width) / long,
      (camera.tanHalf * height) / long,
    ];
    const seen = await tracker.look(small, time, tan);
    if (this.camera !== camera) return;
    this.learn(seen, tan, time);
    // Picture and hands were measured at the same instant, so showing them together leaves no
    // lag at all between the hand and the hole it holds.
    if (this.waiting === picture) {
      this.waiting = null;
      this.replaceReady(picture);
    }
  }

  private learn(seen: Seen, tan: [number, number], time: number): void {
    const poses = seen.hands
      .filter((h) => h.score > 0.5)
      .map((h) => poseOf(h, tan))
      .filter((p): p is HandPose => p !== null);
    this.holders.update(poses, time);
    this.hands = poses.map((p) => ({ joints: fleshOf(p) }));
    const w = seen.world;
    this.world = new Float32Array([w[0], w[3], w[6], w[1], w[4], w[7], w[2], w[5], w[8]]);
    this.trust = seen.trust;
    if (poses.length > 0) {
      this.floats.clear();
    }
  }

  private replaceReady(picture: Waiting): void {
    this.ready?.source.close();
    this.ready = picture;
  }

  private closeWaiting(): void {
    this.waiting?.source.close();
    this.waiting = null;
  }

  private dropPictures(): void {
    this.closeWaiting();
    this.ready?.source.close();
    this.ready = null;
  }

  // ---------------------------------------------------------------- every frame

  private tick(now: number): void {
    const dt = Math.min(0.1, now - this.last);
    this.quality.tick(now, now - this.last);
    this.last = now;
    if (document.hidden) return;

    if (this.waiting && now - this.waiting.time > PATIENCE) {
      this.replaceReady(this.waiting);
      this.waiting = null;
    }
    this.move(now, dt);
    const scene = this.scene();

    if (this.camera && this.ready) {
      const { source, time } = this.ready;
      this.ready = null;
      this.shown = time;
      const width = source instanceof VideoFrame ? source.displayWidth : source.width;
      const height = source instanceof VideoFrame ? source.displayHeight : source.height;
      if (this.network && this.network.width > this.network.height !== width > height) {
        this.fitNetwork(width, height);
      }
      this.lens.look(
        { source, width, height, tanHalf: this.camera.tanHalf },
        this.scene(),
        this.quality.share,
      );
      source.close();
    } else if (this.demo && this.demoLooks < 40) {
      // A still room needs only a few looks for its depth to settle.
      this.demoLooks++;
      this.lens.look(this.demo, scene);
    }

    const { width, height } = this.fitCanvas();
    const { scale } = this.quality;
    this.lens.draw(scene, Math.round(width * scale), Math.round(height * scale));
    this.lens.present(scene);
    if (this.camera) this.recorder.capture(this.canvas, now);
    if (now - this.measured > 0.2) {
      this.measured = now;
      this.lens.measure();
    }
  }

  private move(now: number, dt: number): void {
    const time = this.camera ? this.shown : now;
    this.holders.advance(time, dt);
    const mouse = this.floats.get("mouse");
    if (this.demo && !this.touched && mouse) {
      const t = now * 0.35;
      mouse.moveTo([0.13 * Math.sin(t) - 0.01, 0.05 * Math.sin(1.7 * t) - 0.02, REACH]);
    }
    for (const f of this.floats.values()) f.advance(dt);

    const merging = this.merging;
    if (merging) {
      const present = merging.from.map((c) => c.at(time));
      merging.centre.forEach((s, i) => {
        s.advance((present[0][i] + present[1][i]) / 2, dt);
      });
      merging.merger.advance(dt * PACE);
      if (merging.merger.settled) this.settle(merging, now, time);
    } else {
      this.tryCapture(now, time);
    }
    const single = this.holes().length === 1;
    this.gasLight.advance(this.gas && single ? 1 : 0, dt);
    this.truthLight.advance(this.truth ? 1 : 0, dt);
    this.gasTurn += dt * 1.1;
  }

  private carriers(): Carrier[] {
    return [...this.holders.items, ...this.floats.values()].slice(0, 2);
  }

  /** Two holes that come too close fall together. */
  private tryCapture(now: number, time: number): void {
    const [a, b] = this.carriers();
    if (!a || !b) return;
    const apart = Math.hypot(...minus(a.at(time), b.at(time)));
    const total = a.mass + b.mass;
    const limit = CAPTURE_DISTANCE * total;
    if (!this.armed) {
      // A hole just left behind must be left first.
      if (apart > 0.13) {
        this.armed = true;
        if (b instanceof Floating) b.grow(0.026);
      }
      return;
    }
    if (Math.min(a.shadow, b.shadow) < 0.006 || apart > limit) return;
    const merger = new Merger(a.mass, b.mass, apart);
    const [pa, pb] = [a.at(time), b.at(time)];
    const middle = pa.map((v, i) => v * merger.share + pb[i] * (1 - merger.share));
    const across = unit(minus(pa, pb));
    // The orbit faces the camera, tipped a little so that it has depth.
    const view = unit(middle as never);
    const flat = cross(view, across);
    const tipped = flat.map((v, i) => v + view[i] * 0.4) as never as Vec3;
    const up = unit(minus(tipped, across.map((v) => v * dot(tipped, across)) as never));
    this.merging = {
      merger,
      from: [a, b],
      centre: middle.map((v) => new Spring(v, 6)),
      across,
      up,
    };
    const sound: Sound = { at: now, samples: chirp(a.mass, b.mass, apart, PACE, 48_000) };
    a.drop();
    b.drop();
    this.recorder.hear(sound);
    this.speaker.play(sound.samples);
  }

  private settle({ merger, from, centre }: Merging, now: number, time: number): void {
    this.merging = null;
    const mass = merger.total * merger.remaining;
    const at = centre.map((s) => s.value) as never as Vec3;
    const gap = (c: Carrier) => Math.hypot(...minus(c.at(time), at));
    const [winner, other] = gap(from[0]) <= gap(from[1]) ? from : [from[1], from[0]];
    winner.take(shadowOfMass(mass), at, time);
    for (const [key, f] of this.floats) if (f === other) this.floats.delete(key);
    if (winner instanceof Floating && this.demo) {
      this.floats.clear();
      this.floats.set("mouse", winner);
    }
    this.merged = {
      lost: earths(merger.total - mass),
      slower: slowdown(merger.total, PACE),
      until: now + 7,
    };
  }

  private holes(): Hole[] {
    const { merging } = this;
    if (merging) {
      const { merger, centre, across, up } = merging;
      const size = merger.separation * merger.total;
      const c = Math.cos(merger.phase) * size;
      const s = Math.sin(merger.phase) * size;
      const place = (k: number): Vec3 =>
        centre.map((v, i) => v.value + k * (c * across[i] + s * up[i])) as never;
      const { share, total, remaining } = merger;
      return [
        { at: place(1 - share), mass: total * share * remaining },
        { at: place(-share), mass: total * (1 - share) * remaining },
      ];
    }
    const time = this.camera ? this.shown : this.last;
    return this.carriers()
      .filter((c) => c.shadow > 4e-4)
      .map((c) => ({ at: c.at(time), mass: c.mass }));
  }

  private scene(): Scene {
    const holes = this.holes();
    const light = this.gasLight.value;
    const axis = this.carriers().find((c) => c.shadow > 4e-4)?.axis ?? ([0, -1, 0] as const);
    return {
      holes,
      hands: this.hands,
      world: this.world,
      steady: this.trust > 0.4 ? 1 : 0,
      mirror: this.camera?.facing === "user",
      truth: this.truthLight.value,
      disc: light > 0.01 && holes.length === 1 ? { axis, light, turn: this.gasTurn } : undefined,
    };
  }

  // ---------------------------------------------------------------- sizes

  private fitCanvas(): { width: number; height: number } {
    const { clientWidth, clientHeight } = this.canvas;
    const ratio = Math.min(devicePixelRatio, 2);
    const k = Math.min(1, 1600 / (Math.max(clientWidth, clientHeight, 1) * ratio)) * ratio;
    // Video encoders want even sizes.
    const width = Math.max(2, Math.round((clientWidth * k) / 2) * 2);
    const height = Math.max(2, Math.round((clientHeight * k) / 2) * 2);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    return { width, height };
  }

  private fitNetwork(width = this.demo?.width ?? 16, height = this.demo?.height ?? 9): void {
    if (!this.weights) return;
    this.network?.dispose();
    const long = 256;
    const short = Math.max(width, height) / Math.min(width, height) > 1.45 ? 160 : 192;
    const size = width >= height ? ([long, short] as const) : ([short, long] as const);
    this.network = new RoomSense(this.lens.gpu, this.weights, size[0], size[1]);
    this.lens.attach(this.network);
    this.demoLooks = 0;
  }

  // ---------------------------------------------------------------- pointer

  private bindPointer(): void {
    const { canvas } = this;
    const place = (e: PointerEvent): Vec3 => {
      const box = canvas.getBoundingClientRect();
      const mirror = this.camera?.facing === "user";
      const [x, y] = this.lens.ahead(
        (e.clientX - box.left) / box.width,
        (e.clientY - box.top) / box.height,
        box.width / box.height,
        mirror,
      );
      return [x * REACH, y * REACH, REACH];
    };
    const keyOf = (e: PointerEvent) => (e.pointerType === "mouse" ? "mouse" : e.pointerId);
    const free = () => this.holders.items.length === 0;
    canvas.addEventListener("pointermove", (e) => {
      const held = this.floats.get(keyOf(e));
      if (!held || (this.camera && e.pointerType === "mouse" && e.buttons === 0)) return;
      this.touched = true;
      held.moveTo(place(e));
    });
    canvas.addEventListener("pointerdown", (e) => {
      if (!free() || this.merging) return;
      canvas.setPointerCapture(e.pointerId);
      this.touched = true;
      const key = keyOf(e);
      if (this.demo && key === "mouse") {
        const held = this.floats.get("mouse");
        if (!held || this.floats.has("left")) return;
        // Leave this one here and carry on with a new one.
        this.floats.clear();
        this.floats.set("left", held);
        this.floats.set("mouse", new Floating(place(e), 0));
        this.armed = false;
        return;
      }
      if (this.demo && key !== "mouse") this.floats.delete("mouse");
      if (this.floats.size >= 2) return;
      this.floats.set(key, new Floating(place(e), 0.026));
    });
    const lift = (e: PointerEvent) => {
      const key = keyOf(e);
      if (this.demo && key === "mouse") return;
      const held = this.floats.get(key);
      if (!held || this.merging) return;
      if (this.demo && this.floats.size === 1) {
        this.floats.clear();
        this.floats.set("mouse", held);
      } else {
        this.floats.delete(key);
      }
    };
    canvas.addEventListener("pointerup", lift);
    canvas.addEventListener("pointercancel", lift);
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.touched = true;
        this.floats.get("mouse")?.resize(Math.exp(-e.deltaY * 0.0016));
      },
      { passive: false },
    );
  }
}

/** The picture as it is at this instant; the video element moves on. */
async function snapshot(video: HTMLVideoElement): Promise<VideoFrame | ImageBitmap> {
  if (typeof VideoFrame !== "undefined") {
    return new VideoFrame(video, { timestamp: Math.round(performance.now() * 1000) });
  }
  return createImageBitmap(video);
}

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
