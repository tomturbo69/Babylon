// @name Street grid
// Draws the asphalt, lane markings, crossings and the land around the city from the world position.
// The numbers match Assets/Scripts/lib/layout.ts.
// @uniform color asphalt = #3b3d44 "Asphalt"
// @uniform color sand = #e2c48d "Sand"
// @uniform color grass = #5b8a3c "Grass"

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
// 1 inside [a, b], softened by the pixel size.
float band(float v, float a, float b) {
  float w = fwidth(v) + 0.001;
  return smoothstep(a - w, a + w, v) * (1.0 - smoothstep(b - w, b + w, v));
}
// Markings of a road whose centre is `across` metres away, at `along` metres from the nearest crossing.
vec2 marks(float across, float along, float raw) {
  float a = abs(across), l = abs(along);
  float open = step(12.8, l);
  float yellow = band(a, 0.10, 0.26) * open;
  float dash = band(a, 3.93, 4.07) * open * step(0.5, fract(raw / 8.0));
  float edge = band(a, 7.55, 7.70) * open;
  float zebra = band(l, 8.7, 11.4) * band(fract(across / 1.2 + 0.5), 0.22, 0.78) * step(a, 7.4);
  float stopLine = band(l, 12.1, 12.55) * step(a, 7.5) * step(across * along, 0.0);
  return vec2(yellow, max(max(dash, edge), max(zebra, stopLine)));
}

void surface(inout Surface s) {
  vec2 p = s.worldPosition.xz;
  float edge = 323.0;
  vec2 f = mod(p + 315.0 + 45.0, 90.0) - 45.0;
  float inside = step(abs(p.x), edge) * step(abs(p.y), edge);
  float nearby = 1.0 - smoothstep(0.02, 0.2, fwidth(p.x) + fwidth(p.y));
  float grain = valueNoise(p * 9.0) * 0.5 + valueNoise(p * 31.0) * 0.5;
  float stains = valueNoise(p * 0.35);
  vec3 road = asphalt * (0.82 + 0.25 * stains) * mix(1.0, 0.75 + 0.5 * grain, nearby);

  bool ns = abs(f.x) < 8.0, ew = abs(f.y) < 8.0;
  vec2 m = vec2(0.0);
  if (ns && !ew) m = marks(f.x, f.y, p.y);
  if (ew && !ns) m = marks(-f.y, f.x, p.x);
  float wear = 0.65 + 0.35 * smoothstep(0.25, 0.6, valueNoise(p * 2.3));
  road = mix(road, vec3(0.85, 0.52, 0.05), m.x * wear);
  road = mix(road, vec3(0.78), m.y * wear);

  float dunes = valueNoise(p * 0.12) * 0.6 + valueNoise(p * 1.7) * 0.4;
  float beach = smoothstep(-318.0, -330.0, p.y + dunes * 6.0);
  float shore = smoothstep(340.0, 356.0, max(abs(p.x), abs(p.y)) + dunes * 8.0);
  vec3 land = mix(grass * (0.6 + 0.6 * dunes), sand * (0.8 + 0.3 * dunes), max(beach, shore));

  s.albedo = mix(land, road, inside);
  s.metallic = 0.0;
  s.roughness = mix(0.95, 0.78 - 0.2 * stains, inside);
}
