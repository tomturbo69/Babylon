// @name Sea
// @uniform color shallow = #2ab7b0 "Shallow"
// @uniform float river = 0.0 "Muddy river without a shore"
// @uniform color deep = #0b4a6b "Deep"

vec2 swell(vec2 p, float t) {
  vec2 slope = vec2(0.0), dir = vec2(0.8, 0.6);
  float amp = 0.10, freq = 0.35;
  for (int i = 0; i < 5; i++) {
    slope += dir * cos(dot(p, dir) * freq + t * (0.8 + float(i) * 0.3)) * amp;
    dir = vec2(dir.x * 0.36 - dir.y * 0.93, dir.x * 0.93 + dir.y * 0.36);
    amp *= 0.82;
    freq *= 1.9;
  }
  return slope;
}

void surface(inout Surface s) {
  vec2 p = s.worldPosition.xz;
  float dist = min(max(abs(p.x), abs(p.y)) - 365.0, max(abs(p.x + 480.0) - 115.0, abs(p.y) - 340.0));
  // A river is the same everywhere: brown water in long streaks, no surf.
  if (river > 0.5) dist = 34.0 + 22.0 * sin(p.x * 0.05 + sin(p.y * 0.011) * 3.0);
  float calm = 1.0 / (1.0 + 2.2 * length(fwidth(p)));
  vec2 slope = swell(p, time) * calm;
  s.normal = normalize(vec3(-slope.x, 1.0, -slope.y));
  s.albedo = mix(shallow, deep, smoothstep(0.0, 70.0, dist + slope.x * 20.0));
  float foam = smoothstep(4.5, 0.0, dist + sin(time * 0.8 + p.x * 0.08 + p.y * 0.06) * 2.0 + slope.y * 12.0);
  s.albedo = mix(s.albedo, vec3(0.92), foam * 0.8);
  s.metallic = 0.0;
  // Far away the small waves blur into a rougher mirror.
  s.roughness = mix(mix(0.32, 0.12, calm), 0.8, foam);
  // Emissive red is the amount of night, set by DayNight.ts. Without the sun no light comes back out of the water.
  s.albedo *= 0.85 * mix(vec3(1.0), mix(vec3(0.16, 0.13, 0.20), vec3(0.55), foam), clamp(s.emissive.r, 0.0, 1.0));
  s.emissive = vec3(0.0);
}
