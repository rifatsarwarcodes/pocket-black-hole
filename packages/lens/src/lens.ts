import { Gpu, type Pass, PingPong, type Target, type Texture } from "@pocket/gl";
import type { RoomSense } from "@pocket/roomsense";
import {
  type Hole,
  orbitTable,
  PLUNGE_SIZE,
  plungeTable,
  TABLE_HEIGHT,
  TABLE_WIDTH,
  type Vec3,
} from "@pocket/spacetime";
import { DEPTH, JOINTS, RULER } from "./shaders/depth.ts";
import { lensShader, PLAIN, PRESENT } from "./shaders/lens.ts";
import { GATHER, RECALL, REMEMBER, SPREAD } from "./shaders/memory.ts";

/** A picture from a camera, and how wide it sees. */
export interface Picture {
  source: TexImageSource;
  /** The same picture before anything was painted on it. Paint has no shape, so look here for it. */
  unpainted?: TexImageSource;
  width: number;
  height: number;
  /** tan of half the angle of view along the longer side. */
  tanHalf: number;
}

export interface HandShape {
  /** x, y, z in camera axes and the radius of the flesh, in metres, for each joint. */
  joints: Float32Array;
}

export interface Disc {
  axis: Vec3;
  /** 0 to 1. */
  light: number;
  /** How far the innermost gas has turned, in radians. */
  turn: number;
}

export interface Scene {
  holes: readonly Hole[];
  hands: readonly HandShape[];
  /** Turns camera axes into room axes. Column by column. */
  world: Float32Array;
  /** 1 when `world` can be trusted, 0 while it cannot. */
  steady: number;
  mirror: boolean;
  disc?: Disc;
  /** 0 to 1: show where each pixel's light came from. */
  truth?: number;
  /** Ignore depth: everything is on a wall this far away, as other renderers assume. */
  flatWall?: number;
}

export interface LensOptions {
  steps: number;
  /** Longest side of the sharpened depth map. */
  depthSize: number;
  /** Width of the memory map. It is twice as wide as tall. */
  memorySize: number;
  /** Output hit positions instead of colours. For tests. */
  probe: boolean;
}

/** Share of the bent light that the camera sees now, saw before, or never saw. */
export interface Provenance {
  seen: number;
  remembered: number;
  guessed: number;
}

export const UPRIGHT = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);

const FULL: LensOptions = { steps: 26, depthSize: 384, memorySize: 2048, probe: false };
const GUESS_WIDTH = 256;
/**
 * What the network's numbers mean in ordinary rooms, for when there is nothing to measure by.
 * Chosen on 600 rooms by training/calibrate.py.
 */
const USUAL_SCALE = 1.05;
/** 1 / distance of the farthest thing in view = first + second x the network's reading there. */
const FAR_LINE = [0.125, 1.5];

interface Surface {
  textures: Texture[];
  target: Target;
}

interface Sized {
  frame: Texture;
  depth: PingPong<Surface>;
  memory: PingPong<Surface>;
  tanHalf: [number, number];
}

export class Lens {
  readonly gpu: Gpu;
  private readonly options: LensOptions;
  private readonly tables: { orbit: Texture; plunge: Texture };
  private readonly passes = new Map<string, Pass>();
  private readonly ruler: PingPong<Surface>;
  private readonly gathered: Surface;
  private readonly guess: Surface;
  private readonly noNet: Texture;
  private readonly noSeen: Texture;
  private sized: Sized | null = null;
  private picture: Surface | null = null;
  private net: RoomSense | null = null;
  private netReady = false;
  private fresh = false;
  private remembering = 0;
  private tally: { buffer: WebGLBuffer; fence: WebGLSync } | null = null;
  private tallySurface: Surface | null = null;
  provenance: Provenance = { seen: 1, remembered: 0, guessed: 0 };

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, options: Partial<LensOptions> = {}) {
    this.gpu = Gpu.on(canvas);
    this.options = { ...FULL, ...options };
    const { gpu } = this;
    this.tables = {
      orbit: gpu.texture("r32f", TABLE_WIDTH, TABLE_HEIGHT, {}, orbitTable()),
      plunge: gpu.texture("r32f", PLUNGE_SIZE, PLUNGE_SIZE, {}, plungeTable()),
    };
    this.ruler = new PingPong(() => this.surface(["rgba16f"], 1, 1));
    const wide = { filter: "mipmap", wrapS: "repeat" } as const;
    this.gathered = this.surface(["rgba16f", "rg16f"], GUESS_WIDTH, GUESS_WIDTH / 2, wide);
    this.guess = this.surface(["rgba16f", "rg16f"], GUESS_WIDTH, GUESS_WIDTH / 2, {
      filter: "linear",
      wrapS: "repeat",
    });
    this.noNet = gpu.texture("rgba16f", 1, 1, { layers: 1, filter: "linear" });
    this.noSeen = gpu.texture("rgba8", 1, 1, { filter: "linear" });
    for (const name of ["plain", "solo", "pair"] as const) this.pass(name);
  }

  /** Plug in the depth network. Until then the room is taken to be a wall. */
  attach(net: RoomSense): void {
    this.net = net;
    this.netReady = false;
  }

  /** Forget everything that belongs to one camera. */
  reset(): void {
    const { sized, gpu } = this;
    if (sized) {
      for (const pair of [sized.depth, sized.memory]) {
        for (const s of [pair.now, pair.next]) gpu.free(...s.textures, s.target);
      }
      gpu.free(sized.frame);
    }
    this.sized = null;
    this.netReady = false;
    for (const s of [this.ruler.now, this.ruler.next, this.guess, this.gathered]) {
      gpu.clear(s.target);
    }
  }

  /**
   * Take in a new camera picture and learn from it. `share` is how much of the network to run
   * for this picture; the rest waits for the next ones.
   */
  look(picture: Picture, scene: Scene, share = 1): void {
    const sized = this.fit(picture);
    const { gpu } = this;
    gpu.upload(sized.frame, picture.unpainted ?? picture.source);
    gpu.mipmap(sized.frame);
    const common = { tanHalf: sized.tanHalf, world: scene.world };
    if (this.net?.advance(sized.frame, share)) {
      this.fresh = true;
      this.netReady = true;
    }
    const net = this.net?.output ?? this.noNet;

    const palm = scene.hands[0];
    const uvs = new Float32Array(12);
    let inverse = 0;
    if (palm) {
      [0, 5, 9, 13, 17, 1].forEach((j, i) => {
        const [x, y, z] = palm.joints.subarray(j * 4, j * 4 + 3);
        uvs[i * 2] = (x / z / sized.tanHalf[0]) * 0.5 + 0.5;
        uvs[i * 2 + 1] = (y / z / sized.tanHalf[1]) * 0.5 + 0.5;
        inverse += 1 / (z - palm.joints[j * 4 + 3]) / 6;
      });
    }
    if (this.fresh) {
      this.pass("ruler").draw(
        this.ruler.next.target,
        {
          ...common,
          palm: uvs,
          palmInverse: inverse,
          farLine: FAR_LINE,
          usual: USUAL_SCALE,
          pace: 0.12,
        },
        { net, before: this.ruler.now.textures[0] },
      );
      this.ruler.swap();
    }

    const joints = new Float32Array(JOINTS * 2 * 4);
    const reach = new Float32Array(8);
    scene.hands.slice(0, 2).forEach((hand, h) => {
      joints.set(hand.joints, h * JOINTS * 4);
      reach.set(bounds(hand.joints, sized.tanHalf), h * 4);
    });
    const { depth } = sized;
    this.pass("depth").draw(
      depth.next.target,
      {
        ...common,
        size: [depth.next.target.width, depth.next.target.height],
        keep: this.fresh ? 0.55 : 0.85,
        joints,
        reach,
        hands: Math.min(2, scene.hands.length),
        noNet: this.netReady ? 0 : 1,
      },
      {
        net,
        seen: this.net?.seen ?? this.noSeen,
        frame: sized.frame,
        ruler: this.ruler.now.textures[0],
        before: depth.now.textures[0],
      },
    );
    depth.swap();
    if (picture.unpainted) {
      gpu.upload(sized.frame, picture.source);
      gpu.mipmap(sized.frame);
    }
    if (this.netReady) this.remember(sized, common, scene);
    this.fresh = false;
  }

  /**
   * Start out remembering a whole panorama, straight ahead in the middle, with everything in it
   * `distance` metres away. Call after the first `look`.
   */
  recall(around: ImageBitmap, distance: number): void {
    const { sized, gpu } = this;
    if (!sized) return;
    const texture = gpu.texture("srgb8", around.width, around.height, {
      filter: "linear",
      wrapS: "repeat",
    });
    gpu.upload(texture, around);
    for (const s of [sized.memory.now, sized.memory.next]) {
      this.pass("recall").draw(
        s.target,
        { size: [s.target.width, s.target.height], inverse: 1 / distance },
        { around: texture },
      );
    }
    gpu.free(texture);
  }

  /**
   * Screen to picture. Cover the screen: cut off what does not fit rather than leave bars.
   * Returns scale x, scale y, offset x, offset y.
   */
  private viewOf(aspect: number, mirror: boolean): [number, number, number, number] {
    const [tx, ty] = this.sized?.tanHalf ?? [1, 1];
    const own = tx / ty;
    const sx = Math.min(1, aspect / own) * (mirror ? -1 : 1);
    const sy = Math.min(1, own / aspect);
    return [sx, sy, 0.5 - sx / 2, 0.5 - sy / 2];
  }

  /**
   * The point one metre ahead that shows up at a place on the screen, given as a share of its
   * width and height from the top left.
   */
  ahead(x: number, y: number, aspect: number, mirror: boolean): [number, number] {
    const [tx, ty] = this.sized?.tanHalf ?? [1, 1];
    const [sx, sy, ox, oy] = this.viewOf(aspect, mirror);
    return [((x * sx + ox) * 2 - 1) * tx, ((y * sy + oy) * 2 - 1) * ty];
  }

  /** Draw the bent room. `width` and `height` are the size of the picture to make. */
  draw(scene: Scene, width: number, height: number): void {
    const { sized, gpu } = this;
    if (!sized) return;
    const out = this.pictureOf(width, height);
    const holes = scene.holes.filter((h) => h.mass > 1e-5);
    const name = holes.length === 0 ? "plain" : holes.length === 1 ? "solo" : "pair";
    const block = new Float32Array(8);
    holes.slice(0, 2).forEach((h, i) => {
      block.set([...h.at, h.mass], i * 4);
    });
    const { disc } = scene;
    this.pass(name).draw(
      out.target,
      {
        tanHalf: sized.tanHalf,
        world: scene.world,
        holes: block,
        view: this.viewOf(width / height, scene.mirror),
        size: [width, height],
        sharpness: -0.5,
        flatWall: scene.flatWall ?? 0,
        disc: disc ? [...disc.axis, disc.light] : [0, 1, 0, 0],
        discTurn: disc?.turn ?? 0,
      },
      {
        frame: sized.frame,
        depth: sized.depth.now.textures[0],
        roomColor: sized.memory.now.textures[0],
        roomRange: sized.memory.now.textures[1],
        guessColor: this.guess.textures[0],
        guessRange: this.guess.textures[1],
        ...this.tables,
      },
    );
    if (disc && disc.light > 0) gpu.mipmap(out.textures[0]);
  }

  /** Show what `draw` made. */
  present(scene: Scene): void {
    if (!this.picture) return;
    const { gl } = this.gpu;
    this.pass("present").draw(
      null,
      {
        size: [gl.drawingBufferWidth, gl.drawingBufferHeight],
        truth: scene.truth ?? 0,
        bloom: scene.disc && scene.holes.length > 0 ? 0.12 * scene.disc.light : 0,
        seed: Math.random() * 10,
        smoothing: scene.holes.length > 0 ? 1 : 0,
      },
      { picture: this.picture.textures[0] },
    );
  }

  /**
   * Count where the light came from, without making the graphics chip wait: ask now, collect
   * on a later call. Returns the latest finished count.
   */
  measure(): Provenance {
    const { gl } = this.gpu;
    if (!this.picture) return this.provenance;
    if (this.tally) {
      const status = gl.clientWaitSync(this.tally.fence, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) return this.provenance;
      const bytes = new Uint8Array(64 * 64 * 4);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.tally.buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bytes);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.deleteBuffer(this.tally.buffer);
      gl.deleteSync(this.tally.fence);
      this.tally = null;
      const count = { seen: 0, remembered: 0, guessed: 0 };
      for (let i = 3; i < bytes.length; i += 4) {
        const a = bytes[i] / 255;
        if (a > 0.9) continue;
        if (a > 0.65) count.seen++;
        else if (a > 0.4) count.remembered++;
        else count.guessed++;
      }
      const all = Math.max(1, count.seen + count.remembered + count.guessed);
      this.provenance = {
        seen: count.seen / all,
        remembered: count.remembered / all,
        guessed: count.guessed / all,
      };
      return this.provenance;
    }
    this.tallySurface ??= this.surface(["rgba8"], 64, 64);
    const { target } = this.tallySurface;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.picture.target.handle);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.handle);
    this.pass("sample").draw(target, {}, { picture: this.picture.textures[0] });
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, 64 * 64 * 4, gl.STREAM_READ);
    gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence) this.tally = { buffer, fence };
    return this.provenance;
  }

  /** For tests: the raw result of `draw`, row by row from the bottom. */
  readPicture(): Float32Array {
    if (!this.picture) throw new Error("Nothing has been drawn.");
    return this.gpu.read(this.picture.target);
  }

  /** For tests: replace the estimated depth (1 / metres) and people mask with known ones. */
  forceDepth(
    inverse: Float32Array,
    people: Float32Array,
    width: number,
    height: number,
    scene: Scene,
  ): void {
    if (!this.sized) throw new Error("Look at a picture first.");
    const data = new Float32Array(width * height * 4);
    inverse.forEach((v, i) => {
      data.set([v, people[i], 0, 1], i * 4);
    });
    const texture = this.gpu.texture("rgba16f", width, height, { filter: "linear" });
    const { gl } = this.gpu;
    gl.bindTexture(gl.TEXTURE_2D, texture.handle);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, data);
    const { now } = this.sized.depth;
    this.gpu.free(...now.textures);
    now.textures[0] = texture;
    this.remembering = 0;
    this.remember(this.sized, { tanHalf: this.sized.tanHalf, world: scene.world }, scene);
  }

  /** For tests: the sharpened depth map. */
  readDepth(): { data: Float32Array; width: number; height: number } {
    if (!this.sized) throw new Error("Look at a picture first.");
    const { target } = this.sized.depth.now;
    return { data: this.gpu.read(target), width: target.width, height: target.height };
  }

  // ---------------------------------------------------------------- inside

  private remember(sized: Sized, common: Record<string, Float32Array | number[]>, scene: Scene) {
    const { memory } = sized;
    this.pass("remember").draw(
      memory.next.target,
      { ...common, steady: scene.steady },
      {
        frame: sized.frame,
        depth: sized.depth.now.textures[0],
        oldColor: memory.now.textures[0],
        oldDepth: memory.now.textures[1],
      },
    );
    memory.swap();
    // The filled-in version is soft, so it does not need to keep up with every picture.
    if (this.remembering++ % 6 !== 0) return;
    const size = [GUESS_WIDTH, GUESS_WIDTH / 2];
    const [color, range] = memory.now.textures;
    this.pass("gather").draw(this.gathered.target, { ...common, size }, { color, range });
    for (const t of this.gathered.textures) this.gpu.mipmap(t);
    const [gatheredColor, gatheredRange] = this.gathered.textures;
    this.pass("spread").draw(
      this.guess.target,
      { ...common, size },
      { color: gatheredColor, range: gatheredRange },
    );
  }

  private fit(picture: Picture): Sized {
    const { width, height, tanHalf } = picture;
    const long = Math.max(width, height);
    const wanted: [number, number] = [(tanHalf * width) / long, (tanHalf * height) / long];
    const { sized, gpu } = this;
    if (sized && sized.frame.width === width && sized.frame.height === height) {
      sized.tanHalf = wanted;
      return sized;
    }
    this.reset();
    const k = Math.min(1, this.options.depthSize / long);
    const dw = Math.round(width * k);
    const dh = Math.round(height * k);
    const map = this.options.memorySize;
    const made: Sized = {
      frame: gpu.texture("srgb8", width, height, { filter: "mipmap" }),
      depth: new PingPong(() => this.surface(["rgba16f"], dw, dh, { filter: "linear" })),
      memory: new PingPong(() =>
        this.surface(["srgb8", "rg16f"], map, map / 2, { filter: "linear", wrapS: "repeat" }),
      ),
      tanHalf: wanted,
    };
    for (const pair of [made.depth, made.memory]) {
      for (const s of [pair.now, pair.next]) gpu.clear(s.target);
    }
    this.sized = made;
    return made;
  }

  private pictureOf(width: number, height: number): Surface {
    const { target } = this.picture ?? {};
    if (!this.picture || target?.width !== width || target.height !== height) {
      if (this.picture) this.gpu.free(...this.picture.textures, this.picture.target);
      const format = this.options.probe ? "rgba32f" : "rgba16f";
      const filter = this.options.probe ? "nearest" : "mipmap";
      this.picture = this.surface([format], width, height, { filter });
    }
    return this.picture;
  }

  private surface(
    formats: ("srgb8" | "rgba8" | "rgba16f" | "rg16f" | "rgba32f")[],
    width: number,
    height: number,
    options: { filter?: "nearest" | "linear" | "mipmap"; wrapS?: "clamp" | "repeat" } = {},
  ): Surface {
    const textures = formats.map((f) => this.gpu.texture(f, width, height, options));
    return { textures, target: this.gpu.target(textures) };
  }

  private pass(name: string): Pass {
    let pass = this.passes.get(name);
    if (!pass) {
      const { steps, probe } = this.options;
      const source = {
        ruler: () => RULER,
        depth: () => DEPTH,
        recall: () => RECALL,
        remember: () => REMEMBER,
        gather: () => GATHER,
        spread: () => SPREAD,
        plain: () => PLAIN,
        solo: () => lensShader("solo", { steps, probe }),
        pair: () => lensShader("pair", { steps: Math.round(steps * 3.2), probe }),
        present: () => PRESENT,
        sample: () => SAMPLE,
      }[name];
      if (!source) throw new Error(`No pass called ${name}.`);
      pass = this.gpu.pass(source());
      this.passes.set(name, pass);
    }
    return pass;
  }
}

const SAMPLE = `#version 300 es
precision highp float;
uniform sampler2D picture;
out vec4 color;
void main() {
  color = texelFetch(picture, ivec2(gl_FragCoord.xy / 64.0 * vec2(textureSize(picture, 0))), 0);
}`;

/** The part of the picture a hand can touch, with room for the soft edge. */
function bounds(joints: Float32Array, tanHalf: [number, number]): number[] {
  let [x0, y0, x1, y1] = [1, 1, 0, 0];
  for (let j = 0; j < joints.length; j += 4) {
    const [x, y, z, r] = joints.subarray(j, j + 4);
    const u = (x / z / tanHalf[0]) * 0.5 + 0.5;
    const v = (y / z / tanHalf[1]) * 0.5 + 0.5;
    const du = ((1.5 * r) / z / tanHalf[0]) * 0.5;
    const dv = ((1.5 * r) / z / tanHalf[1]) * 0.5;
    x0 = Math.min(x0, u - du);
    x1 = Math.max(x1, u + du);
    y0 = Math.min(y0, v - dv);
    y1 = Math.max(y1, v + dv);
  }
  return [x0, y0, x1, y1];
}
