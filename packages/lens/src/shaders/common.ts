import { HEADER } from "@pocket/gl";

/**
 * Shared by every pass.
 *
 * Axes: the camera sits at the origin and looks along +z, with x to the right and y down, in
 * metres. Picture coordinates `uv` run from 0 to 1 with v down. Directions into the remembered
 * room are turned by `world` first, so the memory stays put when the camera turns.
 */
export const COMMON = `${HEADER}
#define PI 3.14159265359
#define HALF_PI 1.57079632679

uniform vec2 tanHalf;
uniform mat3 world;

vec3 rayOf(vec2 uv) { return vec3((uv * 2.0 - 1.0) * tanHalf, 1.0); }
vec2 uvOf(vec3 p) { return p.xy / (p.z * tanHalf) * 0.5 + 0.5; }
bool inFrame(vec3 p, vec2 uv) {
  return p.z > 0.0 && all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)));
}

/** A direction in the room as a place on the memory map, and back. */
vec2 mapOf(vec3 d) {
  d = normalize(world * d);
  return vec2(atan(d.x, d.z) / (2.0 * PI) + 0.5, asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5);
}
vec3 directionOf(vec2 map) {
  float lon = (map.x - 0.5) * 2.0 * PI;
  float lat = (map.y - 0.5) * PI;
  return vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
}

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;
