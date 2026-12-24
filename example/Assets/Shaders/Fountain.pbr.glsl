// @name Fountain water
// @uniform float still = 0.0 [0, 1] "Garden pool"
// Basins with rings running outwards, and curtains of falling water. A fountain stands in the middle of its block.
// The material's emissive red is the amount of night, set by DayNight.ts.

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float valueNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
// Sodium street lamps stand in the same places in every block, so their light is computed instead of using a light each.
float lampAt(vec3 p, vec3 n, vec2 at) {
  vec3 d = vec3(at.x, 6.3, at.y) - p;
  float r2 = dot(d, d);
  float cone = smoothstep(0.25, 0.75, d.y / sqrt(r2));
  return max(dot(n, d), 0.0) / sqrt(r2) * cone * 26.0 / (r2 + 2.0);
}
vec3 lampLight(vec3 p, vec3 n) {
  vec2 l = mod(p.xz + 315.0, 90.0) - 45.0, side = vec2(l.x < 0.0 ? -1.0 : 1.0, l.y < 0.0 ? -1.0 : 1.0);
  vec3 q = vec3(l.x * side.x, p.y, l.y * side.y), m = vec3(n.x * side.x, n.y, n.z * side.y);
  float sum = lampAt(q, m, vec2(38.4, 20.0)) + lampAt(q, m, vec2(20.0, 38.4)) + lampAt(q, m, vec2(51.6, 20.0)) + lampAt(q, m, vec2(20.0, 51.6));
  return vec3(1.8, 1.0, 0.42) * sum;
}

void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0);
  vec3 n = s.normal, w = s.worldPosition;
  vec2 q = mod(w.xz + 315.0, 90.0) - 45.0;
  float r = still > 0.5 ? 60.0 : length(q), turn = atan(q.y, q.x);
  vec3 lamps = vec3(0.10, 0.62, 0.70);
  s.metallic = 0.0;
  if (n.y > 0.7) {
    // Rings from where the curtain lands, broken up by smaller ripples.
    float low = step(w.y, 1.0), from = abs(r - 2.86);
    float ring = cos(from * 11.0 - time * 7.0 + valueNoise(q * 2.0) * 3.0) * exp(-from * 0.75);
    vec2 e = vec2(0.05, 0.0), k = q * 3.2 + vec2(time * 0.7, -time * 0.5);
    float base = valueNoise(k);
    vec2 slope = vec2(valueNoise(k + e.xy) - base, valueNoise(k + e.yx) - base) * 2.6 + q / max(r, 0.1) * ring * 0.35;
    s.normal = normalize(vec3(-slope.x, 1.0, -slope.y));
    float foam = smoothstep(0.55, 0.05, from + 0.35 * valueNoise(q * 6.0 + time * 1.5)) * low;
    vec2 tile = abs(fract((q + slope * 0.25) * 2.5) - 0.5);
    float grout = smoothstep(0.44, 0.48, max(tile.x, tile.y)) * low;
    vec3 c = mix(vec3(0.10, 0.34, 0.38), vec3(0.18, 0.44, 0.46), grout);
    c *= 0.85 + 0.5 * pow(valueNoise(q * 2.4 + slope + time * 0.3), 3.0);
    s.albedo = mix(c, vec3(0.85), foam * 0.8);
    s.roughness = mix(0.06, 0.7, foam);
    s.emissive = s.albedo * (lamps * (0.5 + 0.7 * still + 1.6 * exp(-r * 0.3)) + lampLight(w, vec3(0.0, 1.0, 0.0))) * night;
    return;
  }
  // The falling sheet tears into strands on its way down.
  float drop = w.y > 2.2 ? 3.32 - w.y : 2.21 - w.y;
  if (w.y > 3.33) drop = 0.5 + (w.y - 3.33) * 0.5;
  float fall = w.y * 1.6 + time * 5.5 - drop * 0.6;
  float strand = valueNoise(vec2(turn * 34.0, fall * 0.5)) * 0.6 + valueNoise(vec2(turn * 95.0, fall * 1.5)) * 0.4;
  if (strand < 0.38 + 0.22 * clamp(drop, 0.0, 1.0)) discard;
  s.albedo = mix(vec3(0.42, 0.55, 0.58), vec3(0.93), smoothstep(0.45, 0.9, strand));
  s.roughness = 0.2;
  s.normal = normalize(n + vec3(strand - 0.5, 0.3, 0.5 - strand));
  s.emissive = s.albedo * (lamps * 0.9 + lampLight(w, n)) * night;
}
