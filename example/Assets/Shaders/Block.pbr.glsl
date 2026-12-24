// @name City block
// Pavement around the edge, a filled yard inside.
// @uniform color pavement = #a9a49a "Pavement"
// @uniform color yard = #8b8a86 "Yard"
// @uniform float organic = 0.0 [0, 1] "Grass amount"

float cellHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float smoothNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cellHash(i), cellHash(i + vec2(1, 0)), f.x), mix(cellHash(i + vec2(0, 1)), cellHash(i + vec2(1, 1)), f.x), f.y);
}
float joints(vec2 p, float size) {
  vec2 g = abs(fract(p / size) - 0.5) * size, w = fwidth(p) + 0.012;
  vec2 l = smoothstep(size * 0.5 - w - 0.02, vec2(size * 0.5), g);
  return max(l.x, l.y) * clamp(1.0 - fwidth(p.x) * 4.0, 0.0, 1.0);
}

void surface(inout Surface s) {
  vec2 p = s.worldPosition.xz;
  vec2 local = abs(mod(p + 315.0, 90.0) - 45.0);
  float d = max(local.x, local.y);
  float soft = smoothNoise(p * 0.5) * 0.6 + smoothNoise(p * 4.0) * 0.4;
  float tile = cellHash(floor(p / 1.5));
  vec3 walk = pavement * (0.86 + 0.12 * tile + 0.1 * soft) * (1.0 - 0.35 * joints(p, 1.5));
  vec3 inner = mix(yard * (0.85 + 0.2 * soft) * (1.0 - 0.2 * joints(p, 4.0)), yard * (0.55 + 0.75 * soft), organic);
  vec3 kerb = vec3(0.62) * (0.9 + 0.15 * soft);
  s.albedo = mix(inner, walk, smoothstep(32.9, 33.0, d));
  s.albedo = mix(s.albedo, kerb, smoothstep(36.68, 36.72, d));
  s.metallic = 0.0;
  s.roughness = 0.9;
}
