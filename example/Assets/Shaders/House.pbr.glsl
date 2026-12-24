// @name Suburban house
// Stucco, barrel tiles, door and windows for the House model of tools/models.mjs, all worked out from where a point lies in the block.
// The numbers match the suburb in tools/build-world.mjs. The material's emissive red is the amount of night, set by DayNight.ts.
// @texture plasterColor "Plaster"
// @texture plasterDetail "Plaster normal and roughness"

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
vec3 pastel(float r) {
  if (r < 0.17) return vec3(0.80, 0.52, 0.46);
  if (r < 0.34) return vec3(0.52, 0.72, 0.66);
  if (r < 0.50) return vec3(0.84, 0.72, 0.46);
  if (r < 0.66) return vec3(0.80, 0.77, 0.69);
  if (r < 0.83) return vec3(0.56, 0.68, 0.78);
  return vec3(0.82, 0.60, 0.44);
}

void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0);
  vec3 p = s.worldPosition, n = s.normal;
  s.emissive = vec3(0.0);
  s.metallic = 0.0;
  vec2 block = mod(p.xz + 315.0, 90.0) - 45.0, side = vec2(block.x < 0.0 ? -1.0 : 1.0, block.y < 0.0 ? -1.0 : 1.0);
  // Metres in the model's own axes, front door towards +z.
  vec3 q = vec3((block.x - 17.0 * side.x) * side.y, p.y - 0.15, (block.y - 19.0 * side.y) * side.y) / 1.25;
  float home = hash21(floor((p.xz + 315.0) / 90.0) * 2.0 + side + 5.0);
  vec3 wall = pastel(home), white = vec3(0.80, 0.78, 0.73);
  vec2 at = abs(n.x) > 0.5 ? p.zy : p.xy;
  vec3 plaster = texture(plasterColor, at / 2.6).rgb, d = texture(plasterDetail, at / 2.6).rgb;
  float grain = 0.72 + 0.6 * plaster.r, soft = valueNoise(at * 0.8);
  bool front = q.z > 4.005 && q.y < 3.0, chimney = abs(q.x - 3.2) < 0.43 && abs(q.z + 1.6) < 0.43 && q.y > 4.12;
  vec3 c;
  s.roughness = 0.92;

  if (chimney) {
    vec2 brick = vec2(at.x / 0.24 + 0.5 * floor(at.y / 0.08), at.y / 0.08);
    vec2 e = abs(fract(brick) - 0.5);
    float mortar = max(smoothstep(0.42, 0.47, e.x), smoothstep(0.36, 0.44, e.y)) * (1.0 - smoothstep(0.2, 0.8, fwidth(brick.y)));
    c = mix(vec3(0.42, 0.17, 0.11) * (0.7 + 0.6 * hash21(floor(brick))), vec3(0.55, 0.52, 0.47), mortar);
  } else if (q.y > 2.99 && (abs(n.y) > 0.3 || abs(q.x) > 5.05 || abs(q.z) > 4.05)) {
    // Barrel tiles run down the slope in rows.
    float run = p.x / 0.27, row = length(vec2(q.z, 5.72 - q.y)) * 1.25 / 0.38;
    float fade = 1.0 - smoothstep(0.35, 0.9, max(fwidth(run), fwidth(row)));
    float barrel = sin(run * 6.2831853), step_ = fract(row);
    float tile = hash21(vec2(floor(run), floor(row)));
    c = mix(vec3(0.50, 0.19, 0.10), vec3(0.62, 0.32, 0.19), tile) * (0.8 + 0.4 * valueNoise(p.xz * 0.9));
    c = mix(c, vec3(0.16, 0.13, 0.10), 0.45 * smoothstep(0.55, 0.85, valueNoise(p.xz * 1.7 + 9.0)));
    c *= mix(1.0, (0.72 + 0.28 * barrel) * mix(1.0, 0.5, smoothstep(0.86, 1.0, step_)), fade);
    if (n.y > 0.3) s.normal = normalize(n + vec3(cos(run * 6.2831853) * 0.55, 0.0, 0.0) * fade);
    else c = white * 0.8;
    s.roughness = 0.8;
  } else if (q.y < 0.26 && q.z > 3.9) {
    c = vec3(0.42, 0.40, 0.37) * (0.7 + 0.5 * soft);
  } else if ((front && q.z > 4.085 && abs(abs(q.x) - 3.2) < 0.82) || (abs(q.x) > 5.01 && q.y < 3.0)) {
    // Jalousie windows with curtains; about half of them are lit at night.
    float x = front ? abs(q.x) - 3.2 : q.z, wide = front ? 0.8 : 1.1;
    float slat = fract((q.y - 1.15) / 0.15), rnd = hash21(vec2(home * 91.0, front ? sign(q.x) : 3.0 + sign(q.x)));
    float bars = max(smoothstep(0.90, 0.96, abs(x) / wide), step(abs(x), 0.03)), lead = smoothstep(0.86, 0.93, slat) * (1.0 - smoothstep(0.3, 0.8, fwidth(q.y) / 0.15));
    float curtain = smoothstep(wide * 0.45, wide * 0.5, abs(x) + 0.03 * sin(x * 60.0));
    vec3 inside = mix(vec3(0.10, 0.09, 0.08), mix(vec3(0.62, 0.55, 0.42), vec3(0.45, 0.58, 0.56), rnd) * (0.75 + 0.25 * sin(x * 55.0)), curtain);
    c = mix(inside * 0.55, white, max(bars, lead * 0.6));
    s.roughness = mix(0.06, 0.6, max(bars, lead));
    float lit = step(0.45, rnd) * night;
    s.emissive = inside * vec3(1.5, 0.98, 0.52) * lit * (1.0 - bars) * (curtain > 0.5 ? 1.1 : 3.2);
  } else if (front && abs(q.x) < 0.56 && n.z * side.y > 0.5) {
    // Panelled door with a brass knob and a lantern's light on it.
    vec2 e = vec2(abs(q.x), q.y);
    float panel = max(abs(e.x - 0.25) / 0.17, abs(fract((e.y - 0.2) / 0.66) - 0.5) / 0.4);
    c = mix(vec3(0.16, 0.30, 0.33), vec3(0.42, 0.15, 0.10), step(0.5, fract(home * 7.0))) * mix(1.0, 0.62, smoothstep(0.93, 1.0, panel) * smoothstep(1.12, 1.03, panel));
    if (length(vec2(q.x - 0.43, q.y - 1.02)) < 0.045) { c = vec3(0.80, 0.56, 0.22); s.metallic = 1.0; s.roughness = 0.25; } else s.roughness = 0.45;
  } else if (front) {
    c = white * (0.85 + 0.2 * soft);
    s.roughness = 0.6;
  } else {
    // Stucco: streaks under the eaves, splashes of soil at the foot, a white band round the base of the gable.
    float streak = smoothstep(0.55, 0.9, valueNoise(vec2(at.x * 3.1, at.y * 0.25))) * smoothstep(0.8, 3.1, q.y);
    c = wall * grain * (0.9 + 0.16 * soft) * (1.0 - 0.28 * streak);
    c = mix(c, vec3(0.30, 0.24, 0.17), 0.55 * smoothstep(0.55, 0.0, q.y + 0.25 * soft));
    c = mix(c, white, step(abs(q.y - 3.1), 0.09));
    vec2 bump = (d.xy * 2.0 - 1.0) * 0.5;
    s.normal = normalize(n + (abs(n.x) > 0.5 ? vec3(0.0, bump.y, bump.x) : vec3(bump.x, bump.y, 0.0)));
  }
  s.albedo = c;
  // A lantern by the front door.
  vec3 lamp = vec3(0.95, 2.1, 4.35) - q;
  float porch = max(n.z * side.y, max(n.y, 0.0)) * max(lamp.z + 0.2, 0.0) / (0.25 + dot(lamp, lamp)) * step(3.9, q.z);
  s.emissive += c * (lampLight(p, n) + vec3(2.0, 1.25, 0.6) * porch * 0.8) * night;
}
