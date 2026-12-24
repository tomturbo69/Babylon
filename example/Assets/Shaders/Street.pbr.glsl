// @name Street grid
// Draws the asphalt, lane markings, crossings and the land around the city from the world position.
// The numbers match Assets/Scripts/lib/layout.ts. The material's emissive red is the amount of night, set by DayNight.ts.
// @texture asphaltColor "Asphalt"
// @texture asphaltDetail "Asphalt normal and roughness"
// @texture sandColor "Sand"
// @texture sandDetail "Sand normal and roughness"
// @uniform float wet = 0.0 [0, 1] "Wetness"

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
// Lit shop windows throw their colours on the ground. The colours repeat the arithmetic of Building.pbr.glsl, the places
// follow blockKind in lib/layout.ts and the houses of tools/build-world.mjs.
float cellNoise(vec3 p) {
  p = fract(floor(p + 0.5) * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
// A row of windows whose glass is d metres away; u runs along it, `centre` and `ends` say how far it goes.
vec3 windowRow(float u, float d, float id, float centre, vec2 ends) {
  if (d < 0.02 || d > 12.0) return vec3(0.0);
  vec3 sum = vec3(0.0);
  float first = floor(u / 5.5 - 0.5), d2 = d * d;
  for (int k = 0; k < 2; k++) {
    float cell = first + float(k), from = cell * 5.5 + 0.3, rnd = cellNoise(vec3(cell, 0.0, id + 7.0)), at = abs(from + 2.45 - centre);
    // Nearly the angle the window fills, without an arctangent.
    vec2 e = vec2(from + 4.9, from) - u;
    e *= 1.5 * inversesqrt(e * e + d2);
    float wide = e.x - e.y;
    sum += mix(vec3(1.0, 0.42, 0.62), vec3(0.45, 0.85, 1.0), fract(rnd * 9.0)) * step(0.2, fract(rnd * 3.7)) * (0.4 + 0.8 * fract(rnd * 31.0)) * wide * step(ends.x, at) * step(at, ends.y);
  }
  return sum * (1.0 - d / sqrt(d2 + 10.0)) * smoothstep(12.0, 6.0, d) * 0.85;
}
vec3 shopLight(vec2 p) {
  vec2 b = floor((p + 315.0) / 90.0), centre = b * 90.0 - 270.0, l = p - centre, a = abs(l);
  if (b.x < 0.0 || b.x > 5.0 || b.y < 0.0 || b.y > 5.0 || (b.x == 0.0 && b.y > 0.0) || (b.x == 3.0 && (b.y == 1.0 || b.y == 3.0))) return vec3(0.0);
  bool beach = b.y == 0.0, own = (b == vec2(1.0, 2.0)) || (b == vec2(5.0, 3.0)) || (b == vec2(2.0, 4.0)) || (b == vec2(4.0, 1.0)) || (b == vec2(5.0, 1.0));
  bool towers = b.x > 1.0 && b.x < 5.0 && b.y > 1.0 && b.y < 5.0;
  float front = own ? 31.0 : towers ? 29.5 : 32.0, side = towers ? 29.5 : 31.7;
  vec3 sum = vec3(0.0);
  if (l.y > 0.0 || !(beach || own)) sum += windowRow(p.x, a.y - front, centre.y + (l.y > 0.0 ? front - 1.0 : -front), centre.x, vec2(-1.0, towers ? 29.0 : 31.0));
  if (beach) sum += windowRow(p.x, 12.0 - l.y, centre.y + 12.0, centre.x, vec2(-1.0, 31.0));
  if (!own && (l.y > 0.0 || !beach)) sum += windowRow(p.y, a.x - side, centre.x + (l.x > 0.0 ? 31.0 : -32.0), centre.y, vec2(towers ? 0.0 : 12.0, 31.0));
  return sum;
}
// Street lamps mirrored in a wet road, drawn out towards the viewer by the ripples.
vec3 lampMirror(vec3 p, vec3 look, vec3 n) {
  vec3 r = reflect(look, normalize(vec3(n.x * 0.25, 1.0, n.z * 0.25)));
  vec2 l = mod(p.xz + 315.0, 90.0) - 45.0;
  float sum = 0.0;
  for (int k = 0; k < 8; k++) {
    vec2 at = (k & 1) == 0 ? vec2(38.4, 20.0) : vec2(20.0, 38.4);
    at *= vec2((k & 2) == 0 ? 1.0 : -1.0, (k & 4) == 0 ? 1.0 : -1.0);
    // The nearest copy of this lamp in the direction of the reflection.
    vec2 d = at - l;
    d += 90.0 * step(d * sign(r.xz), vec2(-45.0)) * sign(r.xz);
    vec3 v = vec3(d.x, 6.3 - p.y, d.y);
    float t = max(dot(v, r), 0.1), wide = 0.30 + 0.022 * t;
    vec3 off = v - r * t;
    float across = length(off.xz - normalize(r.xz + 1e-4) * dot(off.xz, normalize(r.xz + 1e-4)));
    sum += exp(-across * across / (wide * wide)) * exp(-off.y * off.y / (wide * wide * 14.0)) / (1.0 + 0.0009 * t * t);
  }
  float grazing = 0.08 + 0.92 * pow(1.0 - clamp(-look.y, 0.0, 1.0), 4.0);
  return vec3(1.8, 1.0, 0.42) * sum * grazing * 2.6;
}
// Blocks with shops on their ground floor; follows kindOf in tools/build-world.mjs.
float hasShops(vec2 b) {
  if (b.x < 0.0 || b.x > 5.0 || b.y < 0.0 || b.y > 5.0) return 0.0;
  if (b.x == 3.0 && (b.y == 1.0 || b.y == 3.0)) return 0.0;
  return b.x == 0.0 && b.y > 0.0 ? 0.0 : 1.0;
}
float softBand(float v, float a, float b, float w) { return smoothstep(a - w, a + w, v) * (1.0 - smoothstep(b - w, b + w, v)); }
// What the reflected ray meets on the row of houses `away` metres off: lit shop windows and the neon above them.
vec3 shopFront(vec3 p, vec3 r, float away, float toward, float along, float slope, vec2 seed) {
  if (toward < 0.02) return vec3(0.0);
  float t = away / toward, y = p.y + r.y * t, u = along + slope * t;
  if (y > 9.0) return vec3(0.0);
  float w = 0.15 + 0.03 * t, cell = floor(u / 5.5), sign = floor(u / 13.0);
  float rnd = hash21(vec2(cell, seed.x * 7.0 + seed.y)), tube = hash21(vec2(sign + 40.0, seed.x * 3.0 + seed.y));
  vec3 c = mix(vec3(1.0, 0.42, 0.62), vec3(0.45, 0.85, 1.0), fract(rnd * 9.0)) * step(0.2, rnd) * softBand(y, 0.5, 3.8, w) * softBand(fract(u / 5.5), 0.06, 0.94, w / 5.5) * 0.55;
  vec3 neon = tube < 0.35 ? vec3(1.0, 0.08, 0.42) : tube < 0.6 ? vec3(0.05, 0.75, 1.0) : tube < 0.75 ? vec3(1.0, 0.62, 0.08) : vec3(0.0);
  c += neon * softBand(y, 4.6, 6.2, w) * softBand(fract(u / 13.0), 0.2, 0.75, w / 13.0) * 2.4;
  return c / (1.0 + 0.0006 * t * t);
}
vec3 shopMirror(vec3 p, vec2 f, vec3 look, vec3 n) {
  vec3 r = reflect(look, normalize(vec3(n.x * 0.12, 1.0, n.z * 0.12)));
  vec2 line = floor((p.xz + 360.0) / 90.0), s = vec2(r.x < 0.0 ? -1.0 : 1.0, r.z < 0.0 ? -1.0 : 1.0);
  vec3 sum = vec3(0.0);
  // Houses across a road along x, then those across a road along z. The hotels stand back from the beach road.
  if (abs(f.y) < 8.0) {
    float away = line.y == 0.0 && s.y > 0.0 ? 57.0 : 13.0, t = (away - f.y * s.y) / max(abs(r.z), 0.02), x = p.x + r.x * t;
    vec2 b = vec2(floor((x + 315.0) / 90.0), s.y > 0.0 ? line.y : line.y - 1.0);
    float within = step(abs(mod(x + 315.0, 90.0) - 45.0), 32.0);
    sum += hasShops(b) * within * shopFront(p, r, away - f.y * s.y, abs(r.z), p.x, r.x, b);
  }
  if (abs(f.x) < 8.0) {
    float t = (13.0 - f.x * s.x) / max(abs(r.x), 0.02), z = p.z + r.z * t;
    vec2 b = vec2(s.x > 0.0 ? line.x : line.x - 1.0, floor((z + 315.0) / 90.0));
    float within = step(abs(mod(z + 315.0, 90.0) - 45.0), 32.0) * step(0.5, b.y);
    sum += hasShops(b) * within * shopFront(p, r, 13.0 - f.x * s.x, abs(r.x), p.z, r.z, b + 11.0);
  }
  return sum * (0.05 + 0.95 * pow(1.0 - clamp(-look.y, 0.0, 1.0), 4.0)) * 1.3;
}
// 1 inside [a, b], softened by the pixel size.
float band(float v, float a, float b) {
  float w = fwidth(v) + 0.001;
  return smoothstep(a - w, a + w, v) * (1.0 - smoothstep(b - w, b + w, v));
}
// Markings of a road whose centre is `across` metres away, at `along` metres from the nearest crossing.
vec2 marks(float across, float along, float raw) {
  float a = abs(across), l = abs(along);
  float open = step(12.8, l);
  float yellow = band(a, 0.10, 0.22) * open;
  float dash = band(a, 3.94, 4.06) * open * step(0.62, fract(raw / 9.0));
  float edge = band(a, 7.35, 7.47) * open;
  float zebra = band(l, 8.7, 11.4) * band(fract(across / 1.2 + 0.5), 0.22, 0.78) * step(a, 7.4);
  float stopLine = band(l, 12.1, 12.55) * step(a, 7.5) * step(across * along, 0.0);
  return vec2(yellow, max(max(dash, edge), max(zebra, stopLine)));
}

void surface(inout Surface s) {
  // Emissive green is how much it has rained.
  float night = clamp(s.emissive.r, 0.0, 1.0), soak = max(wet, clamp(s.emissive.g, 0.0, 1.0)), mirror = 0.0;
  s.emissive = vec3(0.0);
  vec2 p = s.worldPosition.xz;
  vec2 f = mod(p + 315.0 + 45.0, 90.0) - 45.0;
  float inside = step(abs(p.x), 323.0) * step(abs(p.y), 323.0);
  float broad = valueNoise(p * 0.07), stains = valueNoise(p * 0.45), fine = valueNoise(p * 2.3);
  s.metallic = 0.0;

  if (inside > 0.5) {
    bool ns = abs(f.x) < 8.0, ew = abs(f.y) < 8.0;
    // Two scales, one turned, so that the scan never shows its repeat.
    vec2 a = p / 3.0, b = vec2(p.y, -p.x) / 7.7;
    float blend = smoothstep(0.35, 0.65, valueNoise(p * 0.21));
    vec3 c = mix(texture(asphaltColor, a).rgb, texture(asphaltColor, b).rgb, blend);
    vec3 d1 = texture(asphaltDetail, a).rgb, d2 = texture(asphaltDetail, b).rgb;
    vec2 bump = mix(d1.xy * 2.0 - 1.0, vec2(-(d2.y * 2.0 - 1.0), d2.x * 2.0 - 1.0), blend);
    float rough = mix(d1.z, d2.z, blend);

    float across = ns && !ew ? f.x : f.y;
    bool lane = ns != ew;
    // Tyres polish and darken two tracks in every lane; oil drips between them.
    float t = abs(across), inLane = t < 4.0 ? t - 2.2 : t - 5.8;
    float tracks = lane ? smoothstep(0.42, 0.12, abs(abs(inLane) - 0.78)) : 0.35;
    float oil = lane ? smoothstep(0.5, 0.0, abs(inLane)) * (0.35 + 0.65 * fine) : 0.3 * fine;
    c *= mix(0.95, 1.35, broad) * (1.0 - 0.2 * tracks) * (1.0 - 0.3 * oil);
    // Darker rectangles where the road has been opened and repaired.
    vec2 patchCell = floor(p / vec2(11.0, 17.0));
    float repair = step(0.86, hash21(patchCell + 3.0)) * step(0.2, fract(p.x / 11.0)) * step(0.35, fract(p.y / 17.0));
    c = mix(c, c * 0.55 + 0.008, repair * 0.75);

    vec2 m = vec2(0.0);
    if (ns && !ew) m = marks(f.x, f.y, p.y);
    if (ew && !ns) m = marks(-f.y, f.x, p.x);
    float wear = smoothstep(0.10, 0.45, fine * 0.55 + dot(c, vec3(2.2))) * (1.0 - 0.45 * tracks);
    c = mix(c, vec3(0.62, 0.36, 0.045), m.x * wear);
    c = mix(c, vec3(0.55, 0.54, 0.50), m.y * wear);
    rough = mix(rough, 0.55, max(m.x, m.y) * wear * 0.6) - 0.12 * tracks - 0.14 * oil;

    // Gutters stay damp.
    float gutter = lane ? smoothstep(7.2, 8.0, t) : 0.0;
    c *= 1.0 - 0.3 * gutter;
    float puddle = max(soak * smoothstep(0.62 - 0.2 * soak, 0.72 - 0.1 * soak, stains * 0.6 + broad * 0.5), soak * 0.55);
    mirror = max(soak - 0.15, 0.0) * (0.35 + 0.65 * puddle);
    c *= 1.0 - 0.45 * puddle;
    rough = mix(rough, 0.06, puddle);
    bump *= 1.0 - puddle;
    s.albedo = c;
    s.roughness = clamp(rough, 0.05, 1.0);
    s.normal = normalize(vec3(bump.x, 1.15, bump.y));
  } else {
    float dunes = valueNoise(p * 0.12) * 0.6 + valueNoise(p * 1.7) * 0.4;
    vec2 a = p / 2.6, b = vec2(p.y, -p.x) / 9.1;
    vec3 c = texture(sandColor, a).rgb * 0.6 + texture(sandColor, b).rgb * 0.4;
    c *= vec3(0.74, 0.70, 0.64);
    vec3 d = texture(sandDetail, a).rgb;
    float edge = max(abs(p.x), abs(p.y)) + dunes * 5.0;
    float damp = smoothstep(352.0, 361.0, edge);
    s.albedo = c * vec3(1.45, 1.5, 1.75) * mix(0.85, 1.1, dunes) * mix(1.0, 0.45, damp);
    s.roughness = mix(0.95, 0.3, damp);
    s.normal = normalize(vec3((d.x * 2.0 - 1.0) * (1.0 - damp), 1.0, (d.y * 2.0 - 1.0) * (1.0 - damp)));
  }
  if (inside < 0.5) {
    // The two lamps at the marina.
    vec3 q = vec3(abs(p.x), s.worldPosition.y, p.y);
    s.emissive = s.albedo * vec3(1.8, 1.0, 0.42) * (lampAt(q, vec3(0.0, 1.0, 0.0), vec2(8.0, -360.0)) + lampAt(q, vec3(0.0, 1.0, 0.0), vec2(-8.0, -360.0))) * night;
    return;
  }
  if (night <= 0.0) return;
  vec3 light = lampLight(s.worldPosition, vec3(0.0, 1.0, 0.0)) + shopLight(p);
  if (mirror <= 0.0) { s.emissive = s.albedo * light * night; return; }
  s.emissive = (s.albedo * light + (lampMirror(s.worldPosition, -normalize(s.viewDirection), s.normal) + shopMirror(s.worldPosition, f, -normalize(s.viewDirection), s.normal)) * mirror) * night;
}
