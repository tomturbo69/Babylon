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
  s.emissive = (s.albedo * lampLight(s.worldPosition, vec3(0.0, 1.0, 0.0)) + lampMirror(s.worldPosition, -normalize(s.viewDirection), s.normal) * mirror) * night * inside;
}
