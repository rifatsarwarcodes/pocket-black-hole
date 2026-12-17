import {
  type Gpu,
  GpuError,
  HEADER,
  type Pass,
  type Target,
  type Texture,
  type UniformValue,
} from "@pocket/gl";
import type { Tensor, Weights } from "./weights.ts";

/**
 * Runs the RoomSense network inside the renderer's own WebGL2 context.
 *
 * A feature map is a texture array with four channels per layer, and a layer of the network is
 * a fragment shader that writes up to four texture layers at once. The picture goes in as a
 * texture and depth comes out as a texture. Nothing is copied to the processor and back, and no
 * second machine-learning runtime has to be downloaded.
 *
 * training/network.py defines the same network. tests/e2e compares the two on real pictures.
 */

export interface Feature {
  texture: Texture;
  layers: number;
}

/**
 * How feature maps are stored. The app uses "half": 16-bit floats take half the memory and every
 * phone can blend them. Rounding then shifts the answer slightly on chips that really store 16
 * bits. "full" keeps 32 bits and gives PyTorch's answer; the tests use it to check the layers.
 */
export type Precision = "half" | "full";

interface Step {
  pass: Pass;
  target: Target;
  uniforms: Record<string, UniformValue>;
  textures: Record<string, Texture>;
  block: WebGLBuffer;
}

const DEPTHS = [2, 3, 4, 3];
/** Layers written per pass. Every WebGL2 device offers at least four. */
const FAN = 4;

const outputs = (n: number) =>
  Array.from({ length: n }, (_, i) => `layout(location = ${i}) out vec4 o${i};`).join("\n");

/** 3x3, one filter per channel. */
const depthwise = (n: number) => `${HEADER}
uniform sampler2DArray x;
uniform int first;
uniform int stride;
layout(std140) uniform Block { vec4 k[${n * 10}]; };
${outputs(n)}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * stride;
  ivec2 size = textureSize(x, 0).xy;
${Array.from({ length: n }, (_, i) => `  vec4 s${i} = k[${i * 10 + 9}];`).join("\n")}
  for (int j = 0; j < 9; j++) {
    ivec2 at = p + ivec2(j % 3 - 1, j / 3 - 1);
    if (any(lessThan(at, ivec2(0))) || any(greaterThanEqual(at, size))) continue;
${Array.from(
  { length: n },
  (_, i) => `    s${i} += k[${i * 10} + j] * texelFetch(x, ivec3(at, first + ${i}), 0);`,
).join("\n")}
  }
${Array.from({ length: n }, (_, i) => `  o${i} = clamp(s${i}, 0.0, 6.0);`).join("\n")}
}`;

/** 1x1: mix channels. Can add another map, read smoothly if it is smaller. */
const pointwise = (
  n: number,
  inputs: number,
  add: "none" | "same" | "half",
  relu: boolean,
) => `${HEADER}
uniform sampler2DArray x;
${add === "none" ? "" : "uniform sampler2DArray plus;"}
uniform int first;
layout(std140) uniform Block { mat4 w[${n * inputs}]; vec4 bias[${n}]; };
${outputs(n)}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (textureSize(x, 0).x == 1) p = ivec2(0);
${Array.from({ length: n }, (_, i) => `  vec4 s${i} = bias[${i}];`).join("\n")}
  for (int j = 0; j < ${inputs}; j++) {
    vec4 v = texelFetch(x, ivec3(p, j), 0);
${Array.from({ length: n }, (_, i) => `    s${i} += w[${i * inputs} + j] * v;`).join("\n")}
  }
${
  add === "none"
    ? ""
    : Array.from({ length: n }, (_, i) =>
        add === "same"
          ? `  s${i} += texelFetch(plus, ivec3(gl_FragCoord.xy, first + ${i}), 0);`
          : `  s${i} += textureLod(plus, vec3(gl_FragCoord.xy / (2.0 * vec2(textureSize(plus, 0).xy)), first + ${i}), 0.0);`,
      ).join("\n")
}
${Array.from({ length: n }, (_, i) => `  o${i} = ${relu ? `clamp(s${i}, 0.0, 6.0)` : `s${i}`};`).join("\n")}
}`;

/** The first layer: 3x3, stride 2, from a colour picture that may have any size. */
const stem = (n: number) => `${HEADER}
uniform sampler2D picture;
uniform vec2 size;
layout(std140) uniform Block { mat4 w[${n * 9}]; vec4 bias[${n}]; };
${outputs(n)}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 2;
${Array.from({ length: n }, (_, i) => `  vec4 s${i} = bias[${i}];`).join("\n")}
  for (int j = 0; j < 9; j++) {
    ivec2 at = p + ivec2(j % 3 - 1, j / 3 - 1);
    if (any(lessThan(at, ivec2(0))) || any(greaterThanEqual(at, ivec2(size)))) continue;
    vec4 v = vec4(texelFetch(picture, at, 0).rgb * 2.0 - 1.0, 0.0);
${Array.from({ length: n }, (_, i) => `    s${i} += w[${i * 9} + j] * v;`).join("\n")}
  }
${Array.from({ length: n }, (_, i) => `  o${i} = clamp(s${i}, 0.0, 6.0);`).join("\n")}
}`;

/** The average of every pixel, so each one can know about the whole picture. */
const average = (n: number) => `${HEADER}
uniform sampler2DArray x;
uniform int first;
${outputs(n)}
void main() {
  ivec2 size = textureSize(x, 0).xy;
${Array.from({ length: n }, (_, i) => `  o${i} = vec4(0.0);`).join("\n")}
  for (int v = 0; v < size.y; v++) for (int u = 0; u < size.x; u++) {
${Array.from({ length: n }, (_, i) => `    o${i} += texelFetch(x, ivec3(u, v, first + ${i}), 0);`).join("\n")}
  }
  float count = float(size.x * size.y);
${Array.from({ length: n }, (_, i) => `  o${i} /= count;`).join("\n")}
}`;

/** Shrink the camera picture with a proper area average, so thin edges do not flicker. */
const shrink = `${HEADER}
uniform sampler2D picture;
uniform vec2 size;
out vec4 color;
void main() {
  vec2 cell = 1.0 / size;
  vec3 sum = vec3(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    sum += textureLod(picture, (floor(gl_FragCoord.xy) + (vec2(i, j) + 0.5) / 4.0) * cell, 0.0).rgb;
  }
  sum /= 16.0;
  // The camera texture is read as linear light. The network learned from ordinary pictures.
  vec3 display = mix(sum * 12.92, 1.055 * pow(sum, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, sum));
  color = vec4(display, 1.0);
}`;

export class RoomSense {
  /** Red: inverse depth, unknown scale. Green: how likely a person is, as a logit. */
  readonly output: Texture;
  readonly width: number;
  readonly height: number;
  /** The shrunken picture the network saw. */
  readonly seen: Texture;
  private readonly gpu: Gpu;
  private readonly weights: Weights;
  private readonly precision: Precision;
  private readonly steps: Step[] = [];
  private readonly passes = new Map<string, Pass>();
  private readonly owned: (Texture | Target)[] = [];
  private readonly shrinkPass: Pass;
  private readonly seenTarget: Target;
  private cursor = 0;

  /** Width and height are those of the picture given to the network: multiples of 32. */
  constructor(
    gpu: Gpu,
    weights: Weights,
    width: number,
    height: number,
    precision: Precision = "half",
  ) {
    if (width % 32 || height % 32) throw new GpuError("The network needs multiples of 32.");
    if (
      precision === "full" &&
      !(
        gpu.gl.getExtension("EXT_color_buffer_float") &&
        gpu.gl.getExtension("OES_texture_float_linear")
      )
    ) {
      throw new GpuError("This graphics chip cannot blend 32-bit float textures.");
    }
    this.precision = precision;
    this.gpu = gpu;
    this.weights = weights;
    this.width = width;
    this.height = height;
    this.shrinkPass = gpu.pass(shrink);
    this.seen = gpu.texture("rgba8", width, height, { filter: "linear" });
    this.seenTarget = gpu.target([this.seen]);

    let x = this.stemLayer();
    const skips = [x];
    for (let i = 0; i < 4; i++) {
      x = this.depthwise(`down.${i}.dw`, x, 2);
      x = this.mix(`down.${i}.pw`, x, { relu: true });
      for (let j = 0; j < DEPTHS[i]; j++) {
        const y = this.mix(`body.${i}.${j}.up`, x, { relu: true });
        const z = this.depthwise(`body.${i}.${j}.dw`, y, 1);
        x = this.mix(`body.${i}.${j}.down`, z, { plus: x });
      }
      skips.push(x);
    }
    x = this.context(x);
    for (let i = 0; i < 4; i++) {
      const low = this.mix(`up.${i}.lateral`, x, {});
      const sum = this.mix(`up.${i}.skip`, skips[3 - i], { plus: low, grow: true, relu: true });
      x = this.mix(`up.${i}.pw`, this.depthwise(`up.${i}.dw`, sum, 1), { relu: true });
    }
    this.output = this.mix("head", x, {}).texture;
  }

  get parameters(): number {
    let n = 0;
    for (const t of this.weights.tensors.values()) n += t.data.length;
    return n;
  }

  /** How many shader passes one full look takes. */
  get length(): number {
    return this.steps.length;
  }

  /**
   * Run a share of the network. Returns true when a new result is ready. Spreading one look
   * over several frames keeps a slow phone smooth; the room does not change that fast.
   */
  advance(picture: Texture, share = 1): boolean {
    if (this.cursor === 0) {
      this.shrinkPass.draw(this.seenTarget, { size: [this.width, this.height] }, { picture });
    }
    const { gl } = this.gpu;
    const end = Math.min(this.steps.length, this.cursor + Math.ceil(this.steps.length * share));
    for (; this.cursor < end; this.cursor++) {
      const { pass, target, uniforms, textures, block } = this.steps[this.cursor];
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, block);
      pass.draw(target, uniforms, textures);
    }
    if (this.cursor < this.steps.length) return false;
    this.cursor = 0;
    return true;
  }

  dispose(): void {
    const { gl } = this.gpu;
    for (const { block } of this.steps) if (block) gl.deleteBuffer(block);
    this.gpu.free(
      ...this.owned,
      ...this.passes.values(),
      this.shrinkPass,
      this.seenTarget,
      this.seen,
    );
  }

  // ---------------------------------------------------------------- layers

  private stemLayer(): Feature {
    const w = this.tensor("stem.weight");
    const bias = this.tensor("stem.bias");
    const out = this.feature(this.width / 2, this.height / 2, w.shape[0] / 4);
    for (let first = 0; first < out.layers; first += FAN) {
      const n = Math.min(FAN, out.layers - first);
      const block = new Float32Array(n * 9 * 16 + n * 4);
      for (let o = 0; o < n * 4; o++) {
        for (let c = 0; c < 3; c++) {
          for (let j = 0; j < 9; j++) {
            const at = ((o >> 2) * 9 + j) * 16 + c * 4 + (o & 3);
            block[at] = w.data[((first * 4 + o) * 3 + c) * 9 + j];
          }
        }
        block[n * 9 * 16 + o] = bias.data[first * 4 + o];
      }
      this.push(`stem${n}`, stem(n), out, first, n, block, { picture: this.seen }, {});
    }
    return out;
  }

  private depthwise(name: string, x: Feature, stride: number): Feature {
    const w = this.tensor(`${name}.weight`);
    const bias = this.tensor(`${name}.bias`);
    const { width, height } = x.texture;
    const out = this.feature(Math.ceil(width / stride), Math.ceil(height / stride), x.layers);
    for (let first = 0; first < out.layers; first += FAN) {
      const n = Math.min(FAN, out.layers - first);
      const block = new Float32Array(n * 40);
      for (let o = 0; o < n * 4; o++) {
        const base = (o >> 2) * 40 + (o & 3);
        for (let j = 0; j < 9; j++) block[base + j * 4] = w.data[(first * 4 + o) * 9 + j];
        block[base + 36] = bias.data[first * 4 + o];
      }
      this.push(`dw${n}`, depthwise(n), out, first, n, block, { x: x.texture }, { stride });
    }
    return out;
  }

  private mix(
    name: string,
    x: Feature,
    { relu = false, plus, grow = false }: { relu?: boolean; plus?: Feature; grow?: boolean },
  ): Feature {
    const w = this.tensor(`${name}.weight`);
    const bias = this.tensor(`${name}.bias`);
    const [channels, inputs] = w.shape;
    const layers = Math.ceil(channels / 4);
    const size = x.texture.width === 1 && plus ? plus.texture : x.texture;
    const out = this.feature(size.width, size.height, layers);
    const inLayers = inputs / 4;
    const add = plus ? (grow ? "half" : "same") : "none";
    // Some phones allow only 16 KB of weights per pass. Write fewer layers at a time there.
    const { gl } = this.gpu;
    const room = gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE) as number;
    const fan = Math.max(1, Math.min(FAN, Math.floor(room / (inLayers * 64 + 16))));
    for (let first = 0; first < layers; first += fan) {
      const n = Math.min(fan, layers - first);
      const block = new Float32Array(n * inLayers * 16 + n * 4);
      for (let o = 0; o < n * 4 && first * 4 + o < channels; o++) {
        for (let i = 0; i < inputs; i++) {
          const at = ((o >> 2) * inLayers + (i >> 2)) * 16 + (i & 3) * 4 + (o & 3);
          block[at] = w.data[(first * 4 + o) * inputs + i];
        }
        block[n * inLayers * 16 + o] = bias.data[first * 4 + o];
      }
      const textures: Record<string, Texture> = { x: x.texture };
      if (plus) textures.plus = plus.texture;
      this.push(
        `pw${n},${inLayers},${add},${relu}`,
        pointwise(n, inLayers, add, relu),
        out,
        first,
        n,
        block,
        textures,
        {},
      );
    }
    return out;
  }

  private context(x: Feature): Feature {
    const mean = this.feature(1, 1, x.layers);
    for (let first = 0; first < x.layers; first += FAN) {
      const n = Math.min(FAN, x.layers - first);
      this.push(`mean${n}`, average(n), mean, first, n, null, { x: x.texture }, {});
    }
    return this.mix("context.mix", mean, { plus: x });
  }

  // ---------------------------------------------------------------- plumbing

  private tensor(name: string): Tensor {
    const t = this.weights.tensors.get(name);
    if (!t) throw new GpuError(`The weights have no ${name}.`);
    return t;
  }

  private feature(width: number, height: number, layers: number): Feature {
    const format = this.precision === "full" ? "rgba32f" : "rgba16f";
    const texture = this.gpu.texture(format, width, height, { layers, filter: "linear" });
    this.owned.push(texture);
    return { texture, layers };
  }

  private push(
    key: string,
    source: string,
    out: Feature,
    first: number,
    count: number,
    data: Float32Array | null,
    textures: Record<string, Texture>,
    uniforms: Record<string, number>,
  ): void {
    const { gl } = this.gpu;
    let pass = this.passes.get(key);
    if (!pass) {
      pass = this.gpu.pass(source);
      this.passes.set(key, pass);
      const at = gl.getUniformBlockIndex(pass.program, "Block");
      if (at !== gl.INVALID_INDEX) gl.uniformBlockBinding(pass.program, at, 0);
    }
    const block = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, block);
    gl.bufferData(gl.UNIFORM_BUFFER, data ?? new Float32Array(4), gl.STATIC_DRAW);
    const target = this.gpu.target(
      [out.texture],
      Array.from({ length: count }, (_, i) => first + i),
    );
    this.owned.push(target);
    const all = { ...uniforms, first, size: [this.width, this.height] };
    this.steps.push({ pass, target, uniforms: all, textures, block });
  }
}
