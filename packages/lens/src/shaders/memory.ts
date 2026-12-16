import { COMMON } from "./common.ts";

/**
 * What the room looks like in every direction the camera has ever pointed, kept on one map.
 *
 * A black hole shows light from places the camera cannot see right now: past the edge of the
 * picture, and behind the person holding it. The camera may have seen those places earlier.
 * People and hands are left out, because they move.
 */
export const REMEMBER = `${COMMON}
uniform sampler2D frame;
uniform sampler2D depth;
uniform sampler2D oldColor;
uniform sampler2D oldDepth;
uniform float steady;        // 1 when the camera's direction is known well
layout(location = 0) out vec4 color;
layout(location = 1) out vec4 range;   // 1 / metres from the camera, and how sure
void main() {
  vec2 map = gl_FragCoord.xy / vec2(textureSize(oldColor, 0));
  color = textureLod(oldColor, map, 0.0);
  range = textureLod(oldDepth, map, 0.0);
  vec3 d = transpose(world) * directionOf(map);
  if (d.z < 0.05) return;
  vec2 uv = uvOf(d);
  vec2 edge = min(uv, 1.0 - uv);
  if (min(edge.x, edge.y) < 0.004) return;

  // Keep clear of people by a margin: their outline is the least certain part of the mask.
  float person = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    person = max(person, textureLod(depth, uv + vec2(i, j) * 0.018, 0.0).g);
  }
  if (person > 0.35) return;

  float inverse = textureLod(depth, uv, 0.0).r * d.z;
  float sure = range.g;
  // Something nearer than what we remember is probably passing by. Believe it slowly.
  float nearer = smoothstep(1.15, 1.6, inverse / max(range.r, 0.05));
  float rate = sure < 0.05 ? 1.0 : mix(0.12, 0.015, nearer) * steady;
  color = vec4(mix(color.rgb, textureLod(frame, uv, 0.0).rgb, rate), 1.0);
  range = vec4(mix(range.r, inverse, rate), mix(sure, 1.0, max(rate, 0.1)), 0.0, 1.0);
}`;

/** Gather the known parts of the map into a small picture whose mipmaps average only those. */
export const GATHER = `${COMMON}
uniform sampler2D color;
uniform sampler2D range;
uniform vec2 size;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outRange;
void main() {
  outColor = vec4(0.0);
  outRange = vec4(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec2 at = (floor(gl_FragCoord.xy) + (vec2(i, j) + 0.5) / 4.0) / size;
    vec2 r = textureLod(range, at, 0.0).rg;
    outColor += vec4(textureLod(color, at, 0.0).rgb, 1.0) * r.g / 16.0;
    outRange += vec4(r.r, 1.0, 0.0, 0.0) * r.g / 16.0;
  }
}`;

/** Fill what was never seen by spreading what was: nearest knowledge first, then wider averages. */
export const SPREAD = `${COMMON}
uniform sampler2D color;
uniform sampler2D range;
uniform vec2 size;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outRange;
void main() {
  vec2 at = gl_FragCoord.xy / size;
  vec4 c = vec4(0.0);
  vec2 r = vec2(0.0);
  for (float level = 0.0; level < 8.0; level += 1.0) {
    float room = 1.0 - c.a;
    if (room < 0.01) break;
    vec4 s = textureLod(color, at, level);
    vec2 t = textureLod(range, at, level).rg;
    float w = min(1.0, s.a * 2.0) * room / max(s.a, 1e-4);
    c += s * w;
    r += t * w;
  }
  outColor = vec4(c.rgb / max(c.a, 1e-3), 1.0);
  outRange = vec4(r.x / max(r.y, 1e-3), 0.0, 0.0, 1.0);
}`;

/** Fill the whole memory from a finished panorama. */
export const RECALL = `${COMMON}
uniform sampler2D around;
uniform vec2 size;
uniform float inverse;
layout(location = 0) out vec4 color;
layout(location = 1) out vec4 range;
void main() {
  color = vec4(textureLod(around, gl_FragCoord.xy / size, 0.0).rgb, 1.0);
  range = vec4(inverse, 1.0, 0.0, 1.0);
}`;
