/** The little WebGL2 this project needs: programs, textures, targets, one full-screen triangle. */

export type Gl = WebGL2RenderingContext;

export type UniformValue = number | Float32Array | readonly number[];

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

export const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
`;

export class GpuError extends Error {}

export interface Texture {
  readonly handle: WebGLTexture;
  readonly target: number;
  readonly width: number;
  readonly height: number;
}

export interface TextureOptions {
  /** Number of array layers. Leave out for a plain 2D texture. */
  layers?: number;
  filter?: "nearest" | "linear" | "mipmap";
  wrapS?: "clamp" | "repeat";
}

const FORMATS = {
  srgb8: (gl: Gl) => [gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE],
  rgba8: (gl: Gl) => [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE],
  rgba16f: (gl: Gl) => [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT],
  rg16f: (gl: Gl) => [gl.RG16F, gl.RG, gl.HALF_FLOAT],
  r32f: (gl: Gl) => [gl.R32F, gl.RED, gl.FLOAT],
  rgba32f: (gl: Gl) => [gl.RGBA32F, gl.RGBA, gl.FLOAT],
} as const;

export type Format = keyof typeof FORMATS;

/** One draw call's worth of shader, with uniforms set by name. */
export class Pass {
  readonly program: WebGLProgram;
  private readonly places = new Map<string, WebGLUniformLocation>();
  private readonly kinds = new Map<string, number>();
  private readonly units = new Map<string, number>();
  private readonly gpu: Gpu;

  constructor(gpu: Gpu, fragment: string) {
    this.gpu = gpu;
    const { gl } = gpu;
    this.program = gl.createProgram();
    const compile = (kind: number, source: string) => {
      const shader = gl.createShader(kind);
      if (!shader) throw new GpuError("The graphics context was lost.");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(this.program, shader);
      return shader;
    };
    const shaders = [compile(gl.VERTEX_SHADER, VERTEX), compile(gl.FRAGMENT_SHADER, fragment)];
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const log = shaders.map((s) => gl.getShaderInfoLog(s)).join("\n");
      throw new GpuError(`${log}\n${gl.getProgramInfoLog(this.program)}`);
    }
    for (const s of shaders) gl.deleteShader(s);
    const count = gl.getProgramParameter(this.program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(this.program, i);
      const place = info && gl.getUniformLocation(this.program, info.name);
      if (!info || !place) continue;
      const name = info.name.replace("[0]", "");
      this.places.set(name, place);
      this.kinds.set(name, info.type);
      if (info.type === gl.SAMPLER_2D || info.type === gl.SAMPLER_2D_ARRAY) {
        this.units.set(name, this.units.size);
      }
    }
  }

  /** Draw into `target`, or the screen when it is null. Unused names are ignored. */
  draw(
    target: Target | null,
    uniforms: Record<string, UniformValue>,
    textures: Record<string, Texture> = {},
  ): void {
    const { gl } = this.gpu;
    gl.useProgram(this.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.handle ?? null);
    gl.viewport(
      0,
      0,
      target?.width ?? gl.drawingBufferWidth,
      target?.height ?? gl.drawingBufferHeight,
    );
    for (const [name, unit] of this.units) {
      const texture = textures[name];
      if (!texture) throw new GpuError(`Nothing bound to ${name}.`);
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(texture.target, texture.handle);
      gl.uniform1i(this.places.get(name) ?? null, unit);
    }
    for (const [name, value] of Object.entries(uniforms)) this.set(name, value);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private set(name: string, value: UniformValue): void {
    const place = this.places.get(name);
    if (!place) return;
    const { gl } = this.gpu;
    const list = typeof value === "number" ? [value] : value;
    switch (this.kinds.get(name)) {
      case gl.FLOAT:
        gl.uniform1fv(place, list);
        break;
      case gl.FLOAT_VEC2:
        gl.uniform2fv(place, list);
        break;
      case gl.FLOAT_VEC3:
        gl.uniform3fv(place, list);
        break;
      case gl.FLOAT_VEC4:
        gl.uniform4fv(place, list);
        break;
      case gl.FLOAT_MAT3:
        gl.uniformMatrix3fv(place, false, list);
        break;
      case gl.INT:
        gl.uniform1iv(place, list);
        break;
      case gl.INT_VEC2:
        gl.uniform2iv(place, list);
        break;
      default:
        throw new GpuError(`${name} has a type this helper does not handle.`);
    }
  }
}

export interface Target {
  readonly handle: WebGLFramebuffer;
  readonly width: number;
  readonly height: number;
}

export class Gpu {
  readonly gl: Gl;
  /** Anything freed together with this object. */
  constructor(gl: Gl) {
    this.gl = gl;
    if (
      !gl.getExtension("EXT_color_buffer_float") &&
      !gl.getExtension("EXT_color_buffer_half_float")
    ) {
      throw new GpuError("This graphics chip cannot draw to 16-bit float textures.");
    }
    gl.bindVertexArray(gl.createVertexArray());
    gl.disable(gl.DITHER);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  static on(canvas: HTMLCanvasElement | OffscreenCanvas): Gpu {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    }) as Gl | null;
    if (!gl) throw new GpuError("This browser does not offer WebGL2.");
    return new Gpu(gl);
  }

  pass(fragment: string): Pass {
    return new Pass(this, fragment);
  }

  texture(
    format: Format,
    width: number,
    height: number,
    options: TextureOptions = {},
    data: ArrayBufferView | null = null,
  ): Texture {
    const { gl } = this;
    const { layers, filter = "nearest", wrapS = "clamp" } = options;
    const target = layers ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
    const handle = gl.createTexture();
    const [internal, external, type] = FORMATS[format](gl);
    const levels = filter === "mipmap" ? Math.floor(Math.log2(Math.max(width, height))) + 1 : 1;
    gl.bindTexture(target, handle);
    if (layers) gl.texStorage3D(target, levels, internal, width, height, layers);
    else gl.texStorage2D(target, levels, internal, width, height);
    if (data && layers) {
      gl.texSubImage3D(target, 0, 0, 0, 0, width, height, layers, external, type, data);
    } else if (data) {
      gl.texSubImage2D(target, 0, 0, 0, width, height, external, type, data);
    }
    const smooth = filter !== "nearest";
    gl.texParameteri(
      target,
      gl.TEXTURE_MIN_FILTER,
      filter === "mipmap" ? gl.LINEAR_MIPMAP_LINEAR : smooth ? gl.LINEAR : gl.NEAREST,
    );
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrapS === "repeat" ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { handle, target, width, height };
  }

  /** Make one or more textures (or layers of one) something a pass can draw into. */
  target(textures: readonly Texture[], layers?: readonly number[]): Target {
    const { gl } = this;
    const handle = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, handle);
    const count = layers?.length ?? textures.length;
    const slots = [];
    for (let i = 0; i < count; i++) {
      const slot = gl.COLOR_ATTACHMENT0 + i;
      slots.push(slot);
      if (layers)
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, slot, textures[0].handle, 0, layers[i]);
      else gl.framebufferTexture2D(gl.FRAMEBUFFER, slot, gl.TEXTURE_2D, textures[i].handle, 0);
    }
    gl.drawBuffers(slots);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) {
      throw new GpuError(`Cannot draw into this texture (status ${status.toString(16)}).`);
    }
    return { handle, width: textures[0].width, height: textures[0].height };
  }

  upload(texture: Texture, source: TexImageSource): void {
    const { gl } = this;
    gl.bindTexture(texture.target, texture.handle);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  mipmap(texture: Texture): void {
    this.gl.bindTexture(texture.target, texture.handle);
    this.gl.generateMipmap(texture.target);
  }

  clear(target: Target, r = 0, g = 0, b = 0, a = 0): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.handle);
    gl.clearColor(r, g, b, a);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** Read floats back. Stalls the pipeline, so only for tests and one-off checks. */
  read(target: Target, slot = 0): Float32Array {
    const { gl } = this;
    const out = new Float32Array(target.width * target.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.handle);
    gl.readBuffer(gl.COLOR_ATTACHMENT0 + slot);
    gl.readPixels(0, 0, target.width, target.height, gl.RGBA, gl.FLOAT, out);
    return out;
  }

  free(...items: (Texture | Target | Pass)[]): void {
    for (const item of items) {
      if (item instanceof Pass) this.gl.deleteProgram(item.program);
      else if ("target" in item) this.gl.deleteTexture(item.handle);
      else this.gl.deleteFramebuffer(item.handle);
    }
  }
}

/** Two copies of a target: read one while drawing the other. */
export class PingPong<T> {
  private items: [T, T];

  constructor(make: () => T) {
    this.items = [make(), make()];
  }

  get now(): T {
    return this.items[0];
  }

  get next(): T {
    return this.items[1];
  }

  swap(): void {
    this.items.reverse();
  }
}
