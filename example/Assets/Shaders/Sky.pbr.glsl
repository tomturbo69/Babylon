// @name Sky
// Photographs of a day, a sunset and a late evening, turned so that their sun stands where the game's sun stands.
// Emissive carries values from DayNight.ts: red = night, green = sunset, blue = compass direction of the sun in radians / 2 pi.
// @texture dayPhoto "Day"
// @texture duskPhoto "Sunset"
// @texture latePhoto "Late evening"

float skyHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0), sunset = clamp(s.emissive.g, 0.0, 1.0), turn = s.emissive.b;
  vec3 d = -normalize(s.viewDirection);
  float h = max(d.y, 0.0);
  // Mipmaps would show a line where the angle wraps round.
  float u = atan(d.x, d.z) / 6.2831853 - turn, v = clamp(asin(clamp(d.y, 0.0, 1.0)) / 1.5707963, 0.004, 0.996);
  vec3 day = pow(textureLod(dayPhoto, vec2(u + 0.5947, v), 0.0).rgb, vec3(1.08)) * vec3(0.95, 1.0, 1.06);
  vec3 dusk = textureLod(duskPhoto, vec2(u + 0.6900, v), 0.0).rgb;
  // Miami: the haze over the sea takes the whole scale from gold through pink to violet.
  float toSun = 0.5 + 0.5 * cos(u * 6.2831853);
  vec3 glow = mix(vec3(1.10, 0.80, 0.82), vec3(1.42, 0.92, 0.60), toSun * smoothstep(0.35, 0.0, h));
  dusk = max(mix(vec3(dot(dusk, vec3(0.2126, 0.7152, 0.0722))), dusk, 1.55), 0.0);
  dusk *= mix(glow, vec3(0.70, 0.86, 1.12), smoothstep(0.05, 0.75, h));
  vec3 late = textureLod(latePhoto, vec2(u + 0.5950, v), 0.0).rgb * mix(vec3(0.95, 0.48, 0.62), vec3(0.42, 0.40, 0.85), smoothstep(0.0, 0.5, h)) * 0.55;
  vec3 dark = mix(vec3(0.062, 0.042, 0.082), vec3(0.010, 0.014, 0.038), pow(h, 0.45));

  vec3 c = mix(day, dusk, smoothstep(0.0, 0.7, sunset));
  c = mix(c, late, smoothstep(0.02, 0.5, night));
  c = mix(c, dark, smoothstep(0.45, 1.0, night));
  float low = smoothstep(0.0, 0.05, h);
  vec2 g = vec2(u * 260.0, v * 120.0);
  float star = step(0.988, skyHash(floor(g))) * smoothstep(0.16, 0.0, length((fract(g) - 0.5) * vec2(max(1.0 - v, 0.2) + 0.2, 1.0)));
  c += star * smoothstep(0.75, 1.0, night) * low * 0.8;
  s.albedo = vec3(0.0);
  s.metallic = 1.0;
  s.roughness = 1.0;
  s.emissive = c;
}
