// @name Land
// Open country: grass that turns dry and patchy, bare earth on slopes, sand near the water.
// @texture grass "Grass"
// @texture grassDetail "Grass normal and roughness"
// @texture sand "Sand"
// @uniform color tint = #a9c08a "Tint"
// @uniform float shore = -2.6 [-20, 20] "Height of the beach"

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
// Two sizes and directions of one photograph, mixed by noise, so that no pattern repeats.
vec3 broken(sampler2D photo, vec2 p, float size) {
  return mix(texture2D(photo, p / size).rgb, texture2D(photo, vec2(p.y, -p.x) / (size * 2.7)).rgb, smoothstep(0.3, 0.7, valueNoise(p * 0.33)));
}

void surface(inout Surface s) {
  vec2 p = s.worldPosition.xz;
  float broad = valueNoise(p * 0.02) * 0.6 + valueNoise(p * 0.11) * 0.4, fine = valueNoise(p * 0.9), steep = 1.0 - s.normal.y;
  vec3 c = broken(grass, p, 1.7) * tint;
  c *= mix(vec3(0.62, 0.80, 0.50), vec3(1.20, 1.12, 0.80), broad) * (0.85 + 0.3 * fine);
  float dry = smoothstep(0.50, 0.80, valueNoise(p * 0.035 + 31.0) * 0.7 + fine * 0.3);
  c = mix(c, dot(c, vec3(0.4, 0.5, 0.1)) * vec3(1.45, 1.18, 0.62), dry * 0.6);
  vec3 earth = broken(sand, p, 3.0) * vec3(0.62, 0.50, 0.36);
  c = mix(c, earth, smoothstep(0.045, 0.11, steep + (fine - 0.5) * 0.04));
  c = mix(c, broken(sand, p, 2.4), smoothstep(shore + 1.2, shore, s.worldPosition.y + (fine - 0.5) * 0.8));
  s.albedo = c;
  vec3 d = texture2D(grassDetail, p / 1.7).xyz;
  float near = clamp(1.0 - length(fwidth(p)) * 1.5, 0.0, 1.0);
  s.normal = normalize(s.normal + vec3(d.x - 0.5, 0.0, d.y - 0.5) * 0.9 * near);
  s.metallic = 0.0;
  s.roughness = 0.92;
}
