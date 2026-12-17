import {
  CRITICAL_IMPACT,
  PLUNGE_SIZE,
  TABLE_HEIGHT,
  TABLE_REACH,
  TABLE_WIDTH,
} from "@pocket/spacetime";
import { COMMON } from "./common.ts";

const f = (x: number) => (Number.isInteger(x) ? `${x}.0` : `${x}`);

/**
 * One black hole: every point of the ray is a lookup in the orbit table, so the walk below can
 * place its tests wherever it likes and refine them without any error building up.
 */
const ORBIT = `
uniform sampler2D orbit;
uniform sampler2D plunge;

float excess(float m, float a) {
  float x = clamp(a / HALF_PI, 0.0, 1.0) * ${f(TABLE_WIDTH - 1)};
  float y = sqrt(clamp(-log(max(1.0 - 3.0 * m, 1e-9)) / ${f(TABLE_REACH)}, 0.0, 1.0)) * ${f(TABLE_HEIGHT - 1)};
  ivec2 at = ivec2(min(vec2(x, y), vec2(${f(TABLE_WIDTH - 2)}, ${f(TABLE_HEIGHT - 2)})));
  vec2 t = vec2(x, y) - vec2(at);
  return mix(
    mix(texelFetch(orbit, at, 0).r, texelFetch(orbit, at + ivec2(1, 0), 0).r, t.x),
    mix(texelFetch(orbit, at + ivec2(0, 1), 0).r, texelFetch(orbit, at + ivec2(1, 1), 0).r, t.x),
    t.y);
}

float fallen(float b, float u) {
  float x = clamp(u * 2.0, 0.0, 1.0) * ${f(PLUNGE_SIZE - 1)};
  float y = (1.0 - sqrt(max(0.0, 1.0 - b / ${f(CRITICAL_IMPACT)}))) * ${f(PLUNGE_SIZE - 1)};
  ivec2 at = ivec2(min(vec2(x, y), vec2(${f(PLUNGE_SIZE - 2)})));
  vec2 t = vec2(x, y) - vec2(at);
  return b * mix(
    mix(texelFetch(plunge, at, 0).r, texelFetch(plunge, at + ivec2(1, 0), 0).r, t.x),
    mix(texelFetch(plunge, at + ivec2(0, 1), 0).r, texelFetch(plunge, at + ivec2(1, 1), 0).r, t.x),
    t.y);
}

vec3 toCamera;
vec3 side;
float mass;
float impact;
float closest;    // turning point, in masses
float pull;       // 1 / closest
float startSweep;
float halfSweep;
float cameraU;
bool swallowed;

/** Point of the ray at parameter s: 0 at the camera, 1 infinitely far away or at the horizon. */
vec3 rayAt(float s) {
  float angle;
  float r;
  if (swallowed) {
    float u = mix(cameraU, 0.4999, s);
    angle = fallen(impact, u) - startSweep;
    r = 1.0 / u;
  } else {
    float from = asin(min(1.0, closest * cameraU));
    float a = mix(from, PI, s);
    float folded = a <= HALF_PI ? a : PI - a;
    float sweep = folded + excess(pull, folded);
    angle = (a <= HALF_PI ? sweep : 2.0 * halfSweep - sweep) - startSweep;
    r = closest / max(sin(folded), 2e-4);
  }
  float rho = 0.5 * (r - 1.0 + sqrt(max(0.0, r * (r - 2.0))));
  return holes[0].xyz + mass * rho * (cos(angle) * toCamera + sin(angle) * side);
}

float begin(vec3 d) {
  mass = holes[0].w;
  float far = length(holes[0].xyz) / mass;
  toCamera = -holes[0].xyz / (far * mass);
  vec3 across = d + toCamera * dot(d, -toCamera);
  float sine = length(across);
  side = across / max(sine, 1e-7);
  float q = 0.5 / far;
  impact = (1.0 + q) * (1.0 + q) * (1.0 + q) / (1.0 - q) * far * sine;
  cameraU = 1.0 / (far * (1.0 + q) * (1.0 + q));
  swallowed = impact < ${f(CRITICAL_IMPACT)};
  if (swallowed) {
    startSweep = fallen(impact, cameraU);
  } else {
    closest = 1.15470053838 * impact * cos(acos(-${f(CRITICAL_IMPACT)} / impact) / 3.0);
    pull = 1.0 / closest;
    float from = asin(min(1.0, closest * cameraU));
    startSweep = from + excess(pull, from);
    halfSweep = HALF_PI + excess(pull, HALF_PI);
  }
  return impact;
}
`;

/** Two black holes: no table can hold every arrangement, so follow the ray step by step. */
const MEDIUM = `
vec3 walkAt;
vec3 walkGo;

/** Pull on the light in xyz, and q, the strength of the field, in w. */
vec4 field(vec3 x) {
  vec3 a = x - holes[0].xyz;
  vec3 b = x - holes[1].xyz;
  float a2 = dot(a, a);
  float b2 = dot(b, b);
  float qa = 0.5 * holes[0].w / sqrt(a2);
  float qb = 0.5 * holes[1].w / sqrt(b2);
  float q = min(qa + qb, 0.985);
  float p = 1.0 + q;
  float m = 1.0 - q;
  float slope = p * p * p * p * p * (4.0 - 2.0 * q) / (m * m * m);
  return vec4(-slope * (qa / a2 * a + qb / b2 * b), q);
}
float indexOf(float q) { return (1.0 + q) * (1.0 + q) * (1.0 + q) / (1.0 - q); }

/** Distance to the nearer hole, less its horizon. */
float clear(vec3 x) {
  return min(length(x - holes[0].xyz) - 0.45 * holes[0].w, length(x - holes[1].xyz) - 0.45 * holes[1].w);
}

/** One midpoint step of about \`reach\` metres. */
float advance(float reach) {
  vec4 here = field(walkAt);
  float n = indexOf(here.w);
  float h = reach / n;
  vec3 half_ = walkGo + here.xyz * h * 0.5;
  vec4 mid = field(walkAt + walkGo * h * 0.5);
  walkAt += half_ * h;
  walkGo += mid.xyz * h;
  // Light keeps |p| = n. Putting that back each step removes most of the drift.
  float q = field(walkAt).w;
  walkGo *= indexOf(q) / length(walkGo);
  return q;
}
`;

/**
 * Glowing gas in orbit: the thin disc of Shakura and Sunyaev, with the shift in colour and
 * brightness that comes from its speed and from climbing out of the hole's gravity.
 */
const DISC = `
uniform vec4 disc;        // axis, and how bright (0 = none)
uniform float discTurn;   // how far the gas has turned at r = 6, in radians

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 t = fract(p);
  t = t * t * (3.0 - 2.0 * t);
  // The angle wraps every 64 cells.
  vec2 j = vec2(mod(i.x + 1.0, 64.0), i.y + 1.0);
  i.x = mod(i.x, 64.0);
  return mix(mix(hash(i), hash(vec2(j.x, i.y)), t.x), mix(hash(vec2(i.x, j.y)), hash(j), t.x), t.y);
}
vec3 blackbody(float kelvin) {
  vec3 x = 14388.0 / (vec3(0.610, 0.550, 0.465) * kelvin);
  vec3 light = vec3(11.84, 19.87, 45.99) / (exp(x) - 1.0);
  return light / max(luma(light), 1e-6);
}

/**
 * Light and opacity where a ray crosses the disc at \`rel\`. \`spin\` is the ray's angular momentum
 * about the axis, followed backwards from the camera, so the real light carries the opposite.
 */
vec4 gas(vec3 rel, float spin) {
  float r = length(rel);
  if (r < 6.0 || r > 15.0) return vec4(0.0);
  vec3 u = normalize(abs(disc.y) < 0.9 ? cross(disc.xyz, vec3(0, 1, 0)) : cross(disc.xyz, vec3(1, 0, 0)));
  vec3 v = cross(disc.xyz, u);
  float angle = atan(dot(rel, v), dot(rel, u));
  float turn = pow(r / 6.0, -1.5);
  float g = sqrt(1.0 - 3.0 / r) / (1.0 + pow(r, -1.5) * spin);
  // Two layers of streaks that take turns, so the shear never winds them up into noise.
  float streaks = 0.0;
  for (int k = 0; k < 2; k++) {
    float age = fract(discTurn / 25.0 + 0.5 * float(k));
    float a = (angle - turn * age * 25.0) / (2.0 * PI) * 64.0 + float(k) * 17.0;
    float n = 0.65 * noise(vec2(a * 0.25, r * 3.0)) + 0.35 * noise(vec2(a * 0.5, r * 9.0));
    streaks += n * (1.0 - abs(2.0 * age - 1.0));
  }
  float heat = max(0.0, (1.0 - sqrt(6.0 / r)) / (r * r * r)) / 2.62e-4;
  float density = smoothstep(6.0, 6.8, r) * (1.0 - smoothstep(9.0, 15.0, r));
  density *= smoothstep(0.15, 0.75, streaks);
  float kelvin = 4600.0 * pow(heat, 0.25) * g;
  vec3 light = blackbody(max(kelvin, 900.0)) * pow(heat, 0.8) * pow(g, 4.0) * 1.6;
  return vec4(light, 0.92) * density;
}
`;

/**
 * The walk: follow the bent ray away from the camera until it meets the room.
 *
 * The camera picture plus its depth is a surface. The ray hits it where the ray's own distance
 * first exceeds the distance stored at the same place in the picture. A ray that slips behind
 * something, or out of the picture, carries on against the remembered room instead.
 */
export function lensShader(
  kind: "solo" | "pair",
  { steps, probe = false }: { steps: number; probe?: boolean },
): string {
  const pair = kind === "pair";
  return `${COMMON}
uniform sampler2D frame;
uniform sampler2D depth;
uniform sampler2D roomColor;
uniform sampler2D roomRange;
uniform sampler2D guessColor;
uniform sampler2D guessRange;
uniform vec4 holes[2];
uniform vec4 view;         // screen to picture: scale, offset
uniform vec2 size;
uniform float sharpness;   // extra texture detail, in mip levels
uniform float flatWall;    // above 0: ignore depth and pretend the room is this far away (metres)
layout(location = 0) out vec4 color;
${pair ? MEDIUM : ORBIT}
${DISC}

const int SEEN = 0;
const int REMEMBERED = 1;
const int GUESSED = 2;

float liveInverse(vec2 uv) {
  return flatWall > 0.0 ? 1.0 / flatWall : textureLod(depth, uv, 0.0).r;
}

/** 1 / distance of the remembered room in direction d. */
float roomInverse(vec3 d) {
  if (flatWall > 0.0) return 1.0 / flatWall;
  vec2 map = mapOf(d);
  vec2 r = textureLod(roomRange, map, 0.0).rg;
  return mix(textureLod(guessRange, map, 0.0).r, r.r, smoothstep(0.05, 0.3, r.g));
}

/** Above zero while p is in front of what the camera sees in the same direction. */
float beforeLive(vec3 p) { return 1.0 / p.z - liveInverse(uvOf(p)); }
float beforeRoom(vec3 p) { return 1.0 / length(p) - roomInverse(p); }

/**
 * Is p really on a surface? Where one thing stands in front of another, the smoothed depth map
 * joins them with a sheet that is not there. So compare with the nearest and the farthest
 * surface around p, never with the blend between them.
 */
bool onSurface(vec3 p) {
  if (flatWall > 0.0) return true;
  vec2 cell = 0.75 / vec2(textureSize(depth, 0));
  vec2 uv = uvOf(p);
  float lo = 1e3;
  float hi = 0.0;
  for (int i = 0; i < 4; i++) {
    float v = textureLod(depth, uv + cell * vec2(i % 2 * 2 - 1, i / 2 * 2 - 1), 0.0).r;
    lo = min(lo, v);
    hi = max(hi, v);
  }
  float own = 1.0 / p.z;
  float slack = 0.02 + 0.03 * own;
  return own > lo - slack && own < hi + slack && min(own - lo, hi - own) < slack;
}

vec3 guess(vec3 d) {
  // Nothing has ever been seen here. Continue the room from what is known nearby.
  return textureLod(guessColor, mapOf(d), 0.0).rgb;
}

void main() {
  vec2 screen = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) / size;
  vec2 uv = screen * view.xy + view.zw;
  vec3 d = normalize(rayOf(uv));

  bool done = false;
  bool hidden = false;       // behind something the camera sees
  bool gone = false;
  int source = SEEN;
  vec3 hit = d * 100.0;
  vec4 glow = vec4(0.0);     // gas in front of whatever the ray ends on
  vec3 last = vec3(0.0);
  float lastLive = 1e3;
  float lastRoom = 1e3;
  float edge = 1.0;

${
  pair
    ? `
  walkAt = vec3(0.0);
  walkGo = d * indexOf(field(vec3(0.0)).w);
  vec3 flow = d;
  float reachNow = 0.0;`
    : `
  float b = begin(d);
  // How much of this pixel lies outside the shadow.
  float width = max(fwidth(b), 1e-4);
  edge = smoothstep(-0.5 * width, 0.5 * width, b - ${f(CRITICAL_IMPACT)});
  gone = swallowed;
  float lastS = 0.0;
  // Skip the empty stretch between the camera and the hole's surroundings.
  float firstS = swallowed ? 0.12 : max(0.0, (asin(min(1.0, closest / max(18.0, 1.6 * closest))) - asin(min(1.0, closest * cameraU)))
    / (PI - asin(min(1.0, closest * cameraU))));`
}
  float discSide = dot(last - holes[0].xyz, disc.xyz);

  for (int i = 0; i < ${steps} && !done; i++) {
${
  pair
    ? `
    float room_ = clear(walkAt);
    float q = advance(max(room_ * 0.17, 0.02 * min(holes[0].w, holes[1].w)));
    vec3 p = walkAt;
    flow = walkGo;
    gone = q > 0.9;
    if (gone) break;`
    : `
    float s = mix(firstS, swallowed ? 1.0 : 0.9985, float(i) / ${f(steps - 1)});
    vec3 p = rayAt(s);`
}

    if (disc.w > 0.0) {
      float now = dot(p - holes[0].xyz, disc.xyz);
      if (now * discSide < 0.0 && glow.a < 0.98) {
        float t = discSide / (discSide - now);
        ${
          pair
            ? "vec3 c = mix(last, p, t);"
            : `float sc = mix(lastS, s, t);
        vec3 c = rayAt(sc);
        float err = dot(c - holes[0].xyz, disc.xyz);
        // One more secant step lands on the plane to well under a pixel.
        t = err * discSide > 0.0 ? mix(t, 1.0, err / (err - now)) : t * discSide / (discSide - err);
        sc = mix(lastS, s, t);
        c = rayAt(sc);`
        }
        vec3 rel = (c - holes[0].xyz) / holes[0].w;
        float rho = length(rel);
        rel *= (1.0 + 0.5 / rho) * (1.0 + 0.5 / rho);
        ${
          pair
            ? "float spin = dot(cross(rel * rho / length(rel), flow), disc.xyz);"
            : "float spin = impact * dot(cross(toCamera, side), disc.xyz);"
        }
        vec4 g = gas(rel, spin) * disc.w;
        // Gas behind a finger stays behind it.
        vec2 at = uvOf(c);
        if (inFrame(c, at) && 1.0 / c.z < liveInverse(at)) g = vec4(0.0);
        glow += g * (1.0 - glow.a);
      }
      discSide = now;
    }

    vec2 at = uvOf(p);
    bool visible = inFrame(p, at);
    float live = visible ? beforeLive(p) : 1.0;
    float room = 1.0;
    if (visible && !hidden && live < 0.0) {
      // Crossed the surface somewhere since the last point. Close in on it.
      ${pair ? "vec3 p0 = last; vec3 p1 = p;" : "float s0 = lastS; float s1 = s;"}
      float f0 = min(lastLive, 1e2);
      float f1 = live;
      vec3 c = p;
      float fc = live;
      // Halve first, which survives jumps. Then false position with the Illinois rule, which
      // lands precisely on smooth surfaces, so the last point tried is also the best one.
      int stuck = 0;
      for (int k = 0; k < 7; k++) {
        float t = k < 2 ? 0.5 : f0 / (f0 - f1);
        ${pair ? "c = mix(p0, p1, t);" : "float sc = mix(s0, s1, t); c = rayAt(sc);"}
        fc = inFrame(c, uvOf(c)) ? beforeLive(c) : 1.0;
        if (fc > 0.0) {
          ${pair ? "p0 = c;" : "s0 = sc;"}
          f0 = fc;
          if (stuck == 1) f1 *= 0.5;
          stuck = 1;
        } else {
          ${pair ? "p1 = c;" : "s1 = sc;"}
          f1 = fc;
          if (stuck == -1) f0 *= 0.5;
          stuck = -1;
        }
      }
      if (inFrame(c, uvOf(c)) && onSurface(c)) {
        hit = c;
        source = SEEN;
        done = true;
      } else {
        hidden = true;
        lastRoom = beforeRoom(c);
      }
    } else if (visible && hidden && live > 0.0) {
      hidden = false;
    }
    if (!done && (hidden || !visible)) {
      room = beforeRoom(p);
      if (room < 0.0 && lastRoom > 0.0) {
        ${pair ? "vec3 p0 = last; vec3 p1 = p;" : "float s0 = lastS; float s1 = s;"}
        float f0 = min(lastRoom, 1e2);
        float f1 = room;
        hit = p;
        for (int k = 0; k < 4 && i > 0; k++) {
          float t = k == 0 ? 0.5 : f0 / (f0 - f1);
          ${pair ? "hit = mix(p0, p1, t);" : "float sc = mix(s0, s1, t); hit = rayAt(sc);"}
          float fc = beforeRoom(hit);
          if (fc > 0.0) { ${pair ? "p0 = hit;" : "s0 = sc;"} f0 = fc; }
          else { ${pair ? "p1 = hit;" : "s1 = sc;"} f1 = fc; }
        }
        source = REMEMBERED;
        done = true;
      }
    }
    lastRoom = room;
    lastLive = live;
    last = p;
    ${pair ? "" : "lastS = s;"}
  }

  if (!done && !gone) {
    // The ray got away without meeting anything: look up where it is heading.
    hit = last;
    vec2 at = uvOf(hit);
    source = inFrame(hit, at) && !hidden ? SEEN : REMEMBERED;
  }

  vec3 light = vec3(0.0);
  vec2 at = uvOf(hit);
  // Sample as finely as the picture is squeezed here. Neighbours that hit other things would
  // give nonsense, hence the limit.
  vec2 gx = dFdx(at);
  vec2 gy = dFdy(at);
  if (!gone || done) {
    if (source == SEEN) {
      vec2 texels = vec2(textureSize(frame, 0));
      float squeeze = max(length(gx * texels), length(gy * texels));
      float level = clamp(log2(max(squeeze, 1e-3)) + sharpness, 0.0, 4.0);
      light = textureLod(frame, at, level).rgb;
    } else {
      vec2 map = mapOf(hit);
      float sure = smoothstep(0.05, 0.3, textureLod(roomRange, map, 0.0).g);
      light = mix(guess(hit), textureLod(roomColor, map, 0.0).rgb, sure);
      if (sure < 0.5) source = GUESSED;
    }
    ${pair ? "" : "if (!swallowed) light *= edge;"}
  }
  bool black = gone && !done;
  light = light * (1.0 - glow.a) + glow.rgb;
${
  probe
    ? `  color = vec4(black ? vec3(0.0) : hit, black ? -1.0 : float(source));`
    : `  // Alpha says where the light came from: 1 black, 0.75 seen, 0.5 remembered, 0.25 guessed.
  color = vec4(light, black ? 1.0 : 0.75 - 0.25 * float(source));`
}
}`;
}

/** No hole at all: just the picture. */
export const PLAIN = `${COMMON}
uniform sampler2D frame;
uniform vec4 view;
uniform vec2 size;
out vec4 color;
void main() {
  vec2 screen = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) / size;
  color = vec4(textureLod(frame, screen * view.xy + view.zw, 0.0).rgb, 0.75);
}`;

/** Put the finished picture on the screen: glow around bright gas, display encoding, dither. */
export const PRESENT = `${COMMON}
uniform sampler2D picture;
uniform vec2 size;
uniform float truth;       // 0 to 1: colour the light by where it came from
uniform float bloom;
uniform float seed;
uniform float smoothing;   // 1 while light is bent
out vec4 result;

float tone(vec3 light) { return sqrt(luma(min(light, 1.0))); }

/**
 * Bent light makes hard edges where neighbouring rays end on different things. One more ray per
 * pixel would cost as much as the whole picture, so find those edges afterwards and blur along
 * them, never across: the idea of FXAA (Lottes, 2009).
 */
vec3 smoothed(vec2 uv, vec3 centre) {
  vec2 px = 1.0 / vec2(textureSize(picture, 0));
  float m = tone(centre);
  float nw = tone(textureLod(picture, uv + px * vec2(-0.5, -0.5), 0.0).rgb);
  float ne = tone(textureLod(picture, uv + px * vec2(0.5, -0.5), 0.0).rgb);
  float sw = tone(textureLod(picture, uv + px * vec2(-0.5, 0.5), 0.0).rgb);
  float se = tone(textureLod(picture, uv + px * vec2(0.5, 0.5), 0.0).rgb);
  float lo = min(m, min(min(nw, ne), min(sw, se)));
  float hi = max(m, max(max(nw, ne), max(sw, se)));
  if (hi - lo < max(0.04, 0.12 * hi)) return centre;
  vec2 along = vec2(sw + se - nw - ne, nw + sw - ne - se);
  float least = max((nw + ne + sw + se) * 0.03, 0.008);
  along = clamp(along / (min(abs(along.x), abs(along.y)) + least), -8.0, 8.0) * px;
  vec3 near = 0.5 * (textureLod(picture, uv - along / 6.0, 0.0).rgb
    + textureLod(picture, uv + along / 6.0, 0.0).rgb);
  vec3 far = 0.5 * near + 0.25 * (textureLod(picture, uv - along / 2.0, 0.0).rgb
    + textureLod(picture, uv + along / 2.0, 0.0).rgb);
  float reached = tone(far);
  // The long blur left the edge if it found something brighter or darker than both its sides.
  return reached < lo || reached > hi ? near : far;
}

void main() {
  vec2 uv = gl_FragCoord.xy / size;
  vec4 c = textureLod(picture, uv, 0.0);
  vec3 light = smoothing > 0.0 ? smoothed(uv, c.rgb) : c.rgb;
  if (bloom > 0.0) {
    vec3 halo = vec3(0.0);
    for (float level = 2.0; level < 7.0; level += 1.0) halo += max(textureLod(picture, uv, level).rgb - 0.9, 0.0);
    light += halo * bloom;
  }
  if (truth > 0.0) {
    float grey = luma(light) * 0.75;
    vec3 tint = c.a > 0.9 ? vec3(0.0)
      : c.a > 0.65 ? vec3(grey)
      : c.a > 0.4 ? vec3(0.05, 0.42, 0.62) * (0.25 + grey * 1.6)
      : vec3(0.95, 0.33, 0.05) * (0.25 + grey * 1.6);
    light = mix(light, tint, truth);
  }
  // Roll off only what is brighter than the camera can record.
  light = mix(light, 1.0 - 0.2 * exp(-(light - 0.8) / 0.2), step(0.8, light));
  vec3 shown = mix(light * 12.92, 1.055 * pow(max(light, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, light));
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + seed) * 43758.5453);
  result = vec4(shown + (grain - 0.5) / 255.0, 1.0);
}`;
