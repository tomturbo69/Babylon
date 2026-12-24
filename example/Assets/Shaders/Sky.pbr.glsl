// @name Sky
// Emissive carries values from DayNight.ts: red = night, green = sunset, blue = sun angle in radians.
// @uniform color zenith = #2f74c9 "Zenith"
// @uniform color horizon = #b9d9ee "Horizon"
// @uniform color dusk = #ff8a4c "Dusk"

float skyHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float skyNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(skyHash(i), skyHash(i + vec2(1, 0)), f.x), mix(skyHash(i + vec2(0, 1)), skyHash(i + vec2(1, 1)), f.x), f.y);
}
float clouds(vec2 p) {
  float sum = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { sum += skyNoise(p) * a; p = p * 2.03 + 11.7; a *= 0.5; }
  return sum;
}

void surface(inout Surface s) {
  float night = s.emissive.r, sunset = s.emissive.g, angle = s.emissive.b;
  vec3 d = -normalize(s.viewDirection);
  vec3 sun = normalize(vec3(0.55 * cos(angle), sin(angle), -0.83 * cos(angle)));
  float h = clamp(d.y, 0.0, 1.0), toSun = max(dot(d, sun), 0.0);
  vec3 day = mix(horizon, zenith, pow(h, 0.55));
  vec3 evening = mix(dusk, vec3(0.16, 0.10, 0.34), pow(h, 0.45));
  vec3 dark = mix(vec3(0.030, 0.035, 0.085), vec3(0.004, 0.006, 0.022), pow(h, 0.5));
  vec3 c = mix(day, evening, sunset * (0.45 + 0.55 * pow(toSun, 1.5)));
  c = mix(c, dark, night);
  c += (vec3(1.0, 0.75, 0.45) * pow(toSun, 24.0) * 0.35 + vec3(1.0, 0.9, 0.7) * smoothstep(0.9993, 0.9997, toSun) * 8.0) * (1.0 - night);
  if (d.y > 0.02) {
    vec2 p = d.xz / (d.y + 0.12) * 1.1 + time * 0.004;
    float cover = smoothstep(0.5, 0.82, clouds(p)) * smoothstep(0.02, 0.2, d.y);
    vec3 cloud = mix(mix(vec3(0.95), vec3(1.0, 0.55, 0.42), sunset), vec3(0.03, 0.035, 0.06), night);
    c = mix(c, cloud, cover * 0.75);
    vec2 g = d.xz / (d.y + 0.35) * 90.0;
    float star = step(0.985, skyHash(floor(g))) * smoothstep(0.35, 0.0, length(fract(g) - 0.5));
    c += star * night * (1.0 - cover) * 0.9;
  }
  s.albedo = vec3(0.0);
  s.metallic = 1.0;
  s.roughness = 1.0;
  s.emissive = c;
}
