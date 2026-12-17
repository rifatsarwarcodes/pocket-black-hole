import { COMMON } from "./common.ts";

/** Joints in a hand, and the bones (and webbing) drawn between them. */
export const JOINTS = 21;
export const BONES: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [0, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [0, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [5, 9],
  [9, 13],
  [13, 17],
  [1, 5],
];

/**
 * The network knows shapes but not sizes. The hand does have a known size, so it is the ruler:
 * its distance fixes one point of the line  1/metres = scale · network + shift,  and the far end
 * of the room, assumed to be an ordinary room's depth away, fixes the other.
 *
 * Draws into a single pixel that remembers (scale, shift).
 */
export const RULER = `${COMMON}
uniform sampler2DArray net;
uniform sampler2D before;
uniform vec2 palm[6];
uniform float palmInverse;   // 1 / metres, or 0 when no hand is in view
uniform vec2 farLine;         // what the network's far reading means in 1 / metres
uniform float usual;         // scale to start from
uniform float pace;
out vec4 state;
void main() {
  vec4 old = texelFetch(before, ivec2(0), 0);
  // The far end: the soft minimum over a coarse grid.
  float far = 1e3;
  for (int j = 0; j < 8; j++) {
    for (int i = 0; i < 12; i++) {
      vec2 uv = (vec2(i, j) + 0.5) / vec2(12.0, 8.0);
      far = min(far, textureLod(net, vec3(uv, 0.0), 0.0).r);
    }
  }
  far = old.a > 0.0 ? mix(old.b, far, pace) : far;
  float farInverse = clamp(farLine.x + farLine.y * far, 0.1, 0.8);
  float scale = old.a > 0.0 ? old.r : usual;
  if (palmInverse > 0.0) {
    float seen = 0.0;
    for (int i = 0; i < 6; i++) seen += textureLod(net, vec3(palm[i], 0.0), 0.0).r / 6.0;
    float wanted = (palmInverse - farInverse) / max(seen - far, 0.05);
    wanted = clamp(wanted, usual * 0.2, usual * 5.0);
    scale = old.a > 0.0 ? mix(scale, wanted, pace) : wanted;
  }
  state = vec4(scale, farInverse - scale * far, far, 1.0);
}`;

/**
 * From a small, soft depth map to a sharp one in metres.
 * Red: 1 / distance along the view axis. Green: person. Blue: hand.
 */
export const DEPTH = `${COMMON}
uniform sampler2DArray net;
uniform sampler2D seen;      // the small picture the network looked at
uniform sampler2D frame;
uniform sampler2D ruler;
uniform sampler2D before;
uniform vec2 size;
uniform float keep;          // how much of the last result to hold on to
uniform vec4 joints[${JOINTS * 2}];      // camera-space position, and the flesh's radius
uniform int hands;
uniform vec4 reach[2];       // picture bounds of each hand
uniform float noNet;         // 1 before the network is ready: assume a flat wall
out vec4 result;

const ivec2 bones[${BONES.length}] = ivec2[](${BONES.map(([a, b]) => `ivec2(${a}, ${b})`).join(", ")});

vec3 display(vec3 c) { return pow(c, vec3(1.0 / 2.2)); }

void main() {
  vec2 uv = gl_FragCoord.xy / size;
  vec3 here = display(textureLod(frame, uv, 1.0).rgb);

  // Average the nearby network pixels that share this pixel's colour, so that depth changes
  // where the picture changes.
  vec2 cells = vec2(textureSize(net, 0).xy);
  vec2 base = floor(uv * cells - 0.5);
  vec3 sum = vec3(0.0);
  for (int j = -1; j <= 2; j++) {
    for (int i = -1; i <= 2; i++) {
      vec2 at = (base + vec2(i, j) + 0.5) / cells;
      vec2 away = (uv - at) * cells;
      vec3 dc = textureLod(seen, at, 0.0).rgb - here;
      float w = exp(-dot(away, away) * 0.7 - dot(dc, dc) * 60.0) + 1e-5;
      sum += vec3(textureLod(net, vec3(at, 0.0), 0.0).rg, 1.0) * w;
    }
  }
  vec2 raw = sum.xy / sum.z;
  vec2 line = texelFetch(ruler, ivec2(0), 0).rg;
  float inverse = noNet > 0.5 ? 0.4 : clamp(raw.x * line.x + line.y, 0.05, 6.0);
  float person = noNet > 0.5 ? 0.0 : 1.0 / (1.0 + exp(-raw.y));

  vec4 old = textureLod(before, uv, 0.0);
  float jump = abs(old.r - inverse) / max(inverse, 0.1);
  float hold = keep * (1.0 - smoothstep(0.1, 0.4, jump));
  inverse = mix(inverse, old.r, hold);
  person = mix(person, old.g, hold);

  // The hand itself: rounded bones, each at its own distance.
  float hand = 0.0;
  for (int h = 0; h < hands; h++) {
    if (any(lessThan(uv, reach[h].xy)) || any(greaterThan(uv, reach[h].zw))) continue;
    for (int k = 0; k < ${BONES.length}; k++) {
      vec4 a = joints[h * ${JOINTS} + bones[k].x];
      vec4 b = joints[h * ${JOINTS} + bones[k].y];
      // Work on the plane one metre away, where lengths along x and y are equal.
      vec2 p = (uv * 2.0 - 1.0) * tanHalf;
      vec2 pa = a.xy / a.z;
      vec2 pb = b.xy / b.z;
      float t = clamp(dot(p - pa, pb - pa) / max(dot(pb - pa, pb - pa), 1e-8), 0.0, 1.0);
      float inv = mix(1.0 / a.z, 1.0 / b.z, t);
      float radius = mix(a.w, b.w, t) * inv;
      vec2 middle = mix(pa, pb, t);
      float d = length(p - middle) / radius;
      if (d > 1.45) continue;
      // Sure of the core. Near the edge, ask whether the colour is still the hand's.
      vec3 skin = display(textureLod(frame, middle / tanHalf * 0.5 + 0.5, 2.0).rgb);
      vec3 dc = skin - here;
      float sure = 1.0 - smoothstep(0.75, 1.0, d);
      float alike = exp(-dot(dc, dc) * 40.0) * (1.0 - smoothstep(1.2, 1.45, d));
      float cover = max(sure, alike);
      float front = 1.0 / (1.0 / inv - mix(a.w, b.w, t) * sqrt(max(0.0, 1.0 - d * d)));
      if (cover > 0.5 && (hand < 0.5 || front > inverse)) {
        inverse = front;
        hand = cover;
      }
    }
  }
  result = vec4(inverse, max(person, hand), hand, 1.0);
}`;
