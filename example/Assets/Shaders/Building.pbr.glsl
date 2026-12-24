// @name Building facade
// Windows, shop fronts and roofs from the world position, so one box is a whole building.
// The material's emissive red is the amount of night, set by DayNight.ts; lit windows depend on it.
// @uniform color wall = #c8b8a0 "Wall"
// @uniform color trim = #7d7468 "Trim"
// @uniform color glass = #26384a "Glass"
// @uniform float bay = 3.2 [1.5, 8] "Window spacing"
// @uniform float storey = 3.5 [2.5, 6] "Storey height"
// @uniform float fill = 0.55 [0.2, 0.96] "Window size"
// @uniform bool shops = true "Shop fronts"

float cellNoise(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float inBand(float v, float half_, float w) { return 1.0 - smoothstep(half_ - w, half_ + w, abs(v)); }

void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0);
  vec3 p = s.worldPosition, n = s.normal;
  s.emissive = vec3(0.0);
  s.metallic = 0.0;
  if (n.y > 0.5) {
    s.albedo = trim * (0.75 + 0.25 * cellNoise(floor(p * 1.3)));
    s.roughness = 0.95;
    return;
  }
  bool alongZ = abs(n.x) > 0.5;
  float u = alongZ ? p.z : p.x, side = alongZ ? p.x : p.z;
  float y = p.y - 0.15;
  bool ground = shops && y < 4.2;
  float cellW = ground ? 5.5 : bay, cellH = ground ? 4.2 : storey;
  float v = ground ? y : (shops ? y - 4.2 : y);
  vec2 cell = floor(vec2(u / cellW, v / cellH));
  vec2 q = fract(vec2(u / cellW, v / cellH)) - 0.5;
  vec2 w = max(fwidth(vec2(u / cellW, v / cellH)), vec2(0.004));
  float size = ground ? 0.86 : fill;
  // Far away the pattern melts into its average instead of flickering.
  float blur = clamp(max(w.x, w.y) * 1.6 - 0.25, 0.0, 1.0);
  float pane = inBand(q.x, size * 0.5, w.x) * inBand(q.y + (ground ? 0.06 : 0.0), (ground ? 0.72 : mix(0.62, 0.9, fill)) * 0.5, w.y);
  pane = mix(pane, size * 0.65, blur);
  float mullion = inBand(q.x, 0.012, w.x) * (1.0 - blur);
  float rnd = cellNoise(vec3(cell, floor(side) + 7.0));

  vec3 wallColor = wall * (0.92 + 0.08 * cellNoise(floor(vec3(u * 2.0, y * 4.0, side))));
  wallColor *= 1.0 - 0.18 * inBand(q.y - 0.5, 0.04, w.y) * (1.0 - blur);
  wallColor *= mix(0.72, 1.0, smoothstep(0.0, 2.5, y));
  if (ground) wallColor = trim * 0.8;
  vec3 paneColor = glass * (0.7 + 0.6 * rnd);
  s.albedo = mix(wallColor, mix(paneColor, trim, mullion), pane);
  s.roughness = mix(0.88, 0.08, pane * (1.0 - mullion));
  s.metallic = mix(0.0, 0.55, pane * (1.0 - mullion));

  float lit = step(ground ? 0.25 : 0.62, rnd);
  vec3 warm = mix(vec3(1.0, 0.62, 0.25), vec3(0.65, 0.82, 1.0), step(0.86, fract(rnd * 17.0)));
  if (ground) warm = mix(vec3(1.0, 0.25, 0.65), vec3(0.2, 0.85, 1.0), fract(rnd * 9.0));
  float glow = mix(lit, 0.38, blur) * pane * (1.0 - mullion * 0.8);
  s.emissive = warm * glow * night * (ground ? 1.1 : 0.75) * (0.5 + 0.7 * fract(rnd * 31.0));
}
