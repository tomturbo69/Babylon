// @name Billboard
// Advertisements from an atlas, floodlit by night. The texture coordinates pick the picture; they are below 0 on the narrow faces.
// Emissive red is the amount of night, set by DayNight.ts.
// @texture atlas "Advertisements, 2 across and 4 down"

void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0);
  s.emissive = vec3(0.0);
  s.metallic = 0.0;
  s.roughness = 0.7;
  vec3 c = texture(atlas, s.uv).rgb;
  if (s.uv.x < 0.0) { s.albedo = vec3(0.12); return; }
  s.albedo = c * 0.85;
  // Four lamps on arms below the sheet.
  vec2 q = fract(s.uv * vec2(2.0, 4.0));
  float beam = 0.45 + 0.55 * pow(0.5 + 0.5 * cos((q.x * 4.0 - 0.5) * 6.2832), 1.5) * (1.0 - 0.6 * q.y);
  s.emissive = c * vec3(1.0, 0.9, 0.74) * beam * (1.1 - 0.55 * q.y) * night;
}
