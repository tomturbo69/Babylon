// @name Water
// Rivers and bays, without surf.
// @uniform color shallow = #2f8f8c "Shallow"
// @uniform color deep = #0d4358 "Deep"

void surface(inout Surface s) {
  vec2 p = s.worldPosition.xz, slope = vec2(0.0), dir = vec2(0.8, 0.6);
  float calm = 1.0 / (1.0 + 2.2 * length(fwidth(p))), amp = 0.07, freq = 0.5;
  for (int i = 0; i < 6; i++) {
    slope += dir * cos(dot(p, dir) * freq + time * (0.8 + float(i) * 0.35)) * amp;
    dir = vec2(dir.x * 0.36 - dir.y * 0.93, dir.x * 0.93 + dir.y * 0.36);
    amp *= 0.80;
    freq *= 1.8;
  }
  slope *= calm;
  s.normal = normalize(vec3(-slope.x, 1.0, -slope.y));
  s.albedo = mix(deep, shallow, 0.35 + slope.x * 1.5) * 0.8;
  s.metallic = 0.0;
  s.roughness = mix(0.34, 0.10, calm);
}
