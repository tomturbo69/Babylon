// @name Airfield
// Grass, runway, taxiway and apron with their markings, all from the world position. Emissive red is the amount of night.
// @texture asphaltColor "Asphalt"
// @texture asphaltDetail "Asphalt normal and roughness"
// @texture grassColor "Grass"
// @texture grassDetail "Grass normal and roughness"
// @uniform float runway = -530.0 "Runway x"
// @uniform float taxiway = -470.0 "Taxiway x"
// @uniform float apron = -440.0 "Apron starts at x"
// @uniform float shift = 0.0 "Metres to the east"
// @uniform float halfLength = 310.0 "Half runway length"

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
float band(float v, float h) { float w = fwidth(v) + 0.01; return 1.0 - smoothstep(h - w, h + w, abs(v)); }

// Floodlight masts; the same list as FLOODS in Assets/Scripts/lib/layout.ts.
float flood(vec3 p, vec2 at) {
  vec3 d = vec3(at.x, 14.0, at.y) - p;
  float r2 = dot(d, d);
  return max(d.y, 0.0) / sqrt(r2) * 300.0 / (r2 + 20.0);
}
vec3 floodLight(vec3 p) {
  float sum = flood(p, vec2(-408.0, -94.0)) + flood(p, vec2(-408.0, -44.0)) + flood(p, vec2(-408.0, 44.0)) + flood(p, vec2(-408.0, 94.0))
    + flood(p, vec2(-432.0, 247.0)) + flood(p, vec2(-404.0, 247.0)) + flood(p, vec2(-462.0, 212.0)) + flood(p, vec2(-374.0, 212.0));
  return vec3(0.86, 1.0, 0.9) * sum;
}

void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0);
  s.emissive = vec3(0.0);
  s.metallic = 0.0;
  vec2 p = s.worldPosition.xz - vec2(shift, 0.0);
  if (s.normal.y < 0.5) { s.albedo = vec3(0.25, 0.23, 0.2); s.roughness = 0.95; return; }
  float x = p.x - runway, t = p.x - taxiway, onRunway = band(x, 15.0) * band(p.y, halfLength);
  float links = max(max(band(p.y - 270.0, 7.0), band(p.y, 7.0)), band(p.y + 270.0, 7.0)) * step(runway, p.x) * step(p.x, apron + 4.0);
  float paved = max(max(onRunway, band(t, 7.0) * band(p.y, 277.0)), max(links, step(apron, p.x) * band(p.y, 277.0)));

  float broad = valueNoise(p * 0.05), soft = valueNoise(p * 0.7);
  vec3 g = mix(texture(grassColor, p / 1.7).rgb, texture(grassColor, vec2(p.y, -p.x) / 4.6).rgb, 0.5) * vec3(0.95, 1.0, 0.62) * (0.7 + 0.6 * broad);
  vec3 gd = texture(grassDetail, p / 1.7).rgb;
  vec3 a = texture(asphaltColor, p / 3.0).rgb * mix(0.85, 1.35, broad) * (0.9 + 0.2 * soft);
  vec3 ad = texture(asphaltDetail, p / 3.0).rgb;
  // Concrete joints on the apron, rubber on the touchdown zones.
  vec2 j = abs(fract(p / 7.5) - 0.5) * 7.5;
  float apronOnly = step(apron, p.x);
  a = mix(a, vec3(0.42, 0.41, 0.38) * (0.8 + 0.4 * soft) * (texture(asphaltColor, p / 3.0).r * 3.2), apronOnly * 0.8);
  a *= 1.0 - 0.5 * apronOnly * smoothstep(3.70, 3.74, max(j.x, j.y));
  a *= 1.0 - 0.55 * onRunway * band(abs(x) - 3.4, 1.7) * smoothstep(120.0, 250.0, abs(p.y)) * (0.6 + 0.4 * soft);

  float zEnd = halfLength - abs(p.y);
  float white = onRunway * band(x, 0.45) * step(0.42, fract(p.y / 50.0)) * step(42.0, zEnd);
  white = max(white, onRunway * band(abs(x) - 14.0, 0.45));
  white = max(white, onRunway * band(zEnd - 20.0, 14.0) * step(0.5, fract((abs(x) - 1.0) / 2.6)) * step(1.0, abs(x)) * step(abs(x), 12.7));
  white = max(white, onRunway * band(zEnd - 110.0, 22.0) * band(abs(x) - 6.0, 1.8));
  float yellow = max(band(t, 0.12) * band(p.y, 277.0), links * max(max(band(p.y - 270.0, 0.12), band(p.y, 0.12)), band(p.y + 270.0, 0.12)));
  yellow *= 1.0 - onRunway;
  float worn = 0.72 + 0.28 * smoothstep(0.25, 0.6, valueNoise(p * 2.3));
  a = mix(a, vec3(0.78, 0.77, 0.73), white * worn);
  a = mix(a, vec3(0.75, 0.52, 0.08), yellow * worn);

  float edge = clamp(paved, 0.0, 1.0);
  s.albedo = mix(g, a, edge);
  s.roughness = mix(0.95, mix(clamp(ad.z, 0.55, 1.0), 0.6, white), edge);
  vec2 bump = mix(gd.xy, ad.xy, edge) * 2.0 - 1.0;
  s.normal = normalize(vec3(bump.x * 0.8, 1.0, bump.y * 0.8));
  // Runway lights: a warm dot every thirty metres along the edges, green and red ones across the ends.
  vec2 cell = vec2(abs(x) - 14.6, mod(p.y, 30.0) - 15.0);
  float lamp = exp(-dot(cell, cell) * 5.0) * band(p.y, halfLength);
  vec2 last = vec2(mod(x, 3.0) - 1.5, zEnd - 1.0);
  float ends = exp(-dot(last, last) * 6.0) * band(x, 14.0);
  vec2 blue = vec2(abs(t) - 7.0, mod(p.y, 20.0) - 10.0);
  s.emissive = night * (vec3(3.0, 2.1, 1.0) * lamp + vec3(0.2, 3.0, 0.8) * ends + vec3(0.1, 0.4, 3.0) * exp(-dot(blue, blue) * 9.0) * band(p.y, 277.0));
  s.emissive += night * s.albedo * floodLight(s.worldPosition - vec3(shift, 0.0, 0.0));
}
