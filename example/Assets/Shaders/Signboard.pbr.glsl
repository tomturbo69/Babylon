// @name Bangkok signs
// Lit boxes with a picture on both broad sides; the narrow sides have texture coordinates below 0. Lamps come on with the emissive red set by DayNight.ts.
// @texture atlas "Signs"

float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0);
  s.metallic = 0.0; s.emissive = vec3(0.0);
  if (s.uv.x < -0.5) { s.albedo = vec3(0.22); s.roughness = 0.6; return; }
  vec3 c = texture(atlas, s.uv).rgb; vec2 at = floor(s.worldPosition.xz / 6.0);
  float grime = 0.82 + 0.18 * hash21(floor(s.worldPosition.xz * 0.5) + floor(s.worldPosition.y));
  s.albedo = c * 0.85 * grime; s.roughness = 0.38;
  // Some tubes have failed.
  s.emissive = c * night * (0.35 + 0.85 * step(0.16, hash21(at + 3.0))) * 1.15;
}
