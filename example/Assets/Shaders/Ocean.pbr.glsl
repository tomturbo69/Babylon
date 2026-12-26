// @name Ocean
// The sea around the country, the river and everything between them. Depth and distance from the shore come from the picture of tools/land/build.py, so that the water is clear over sand, turquoise in the bays and blue outside.
// @texture mapPhoto "What grows where"
// @uniform color shallow = #2ab7a8 "Shallow"
// @uniform color deep = #0b4668 "Deep"
// @uniform color mud = #575238 "River"

vec2 swell(vec2 p, float t, float calm) {
  vec2 slope = vec2(0.0), dir = vec2(0.8, 0.6); float amp = 0.10, freq = 0.16;
  for (int i = 0; i < 7; i++) {
    float seen = clamp(1.6 - calm * freq * 0.9, 0.0, 1.0);
    slope += dir * cos(dot(p, dir) * freq + t * (0.7 + float(i) * 0.28)) * amp * seen;
    dir = vec2(dir.x * 0.36 - dir.y * 0.93, dir.x * 0.93 + dir.y * 0.36); amp *= 0.84; freq *= 1.75;
  }
  return slope;
}
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float valueNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
void surface(inout Surface s) {
  vec2 p = s.worldPosition.xz, at = (p + vec2(5605.0, 4205.0)) / 12410.0; float night = clamp(s.emissive.r, 0.0, 1.0), blur = length(fwidth(p));
  bool known = at.x > 0.0 && at.y > 0.0 && at.x < 1.0 && at.y < 1.0; float off = known ? (0.502 - texture(mapPhoto, at).b) * 510.0 : 260.0;
  // The river runs between -2900 and -1330 and stains the sea off its mouth.
  float bed = smoothstep(-1000.0, -1330.0, p.x) * smoothstep(-2960.0, -2860.0, p.x) * smoothstep(-2950.0, -2700.0, p.y) + 0.75 * smoothstep(900.0, 150.0, length((p - vec2(-2560.0, -3150.0)) * vec2(1.0, 0.75))); bed = clamp(bed, 0.0, 1.0);
  vec2 slope = swell(p, time, blur) * mix(1.0, 0.55, bed); s.normal = normalize(vec3(-slope.x, 1.0, -slope.y));
  float patch_ = valueNoise(p * 0.006) * 0.6 + valueNoise(p * 0.023) * 0.4, depth = max(off, 0.0) * 0.042;
  // Sand shows through the first metres, dark weed and reefs in patches further out.
  vec3 c = mix(vec3(0.60, 0.56, 0.40), shallow, smoothstep(0.0, 1.5, depth + slope.x * 0.6)); c = mix(c, deep, smoothstep(1.6, 8.5, depth + (patch_ - 0.5) * 2.2));
  c = mix(c, c * vec3(0.45, 0.62, 0.60), smoothstep(0.56, 0.72, patch_) * smoothstep(0.7, 1.6, depth) * smoothstep(7.0, 3.0, depth) * 0.7);
  c = mix(c, mud * mix(0.8, 1.15, valueNoise(p * vec2(0.03, 0.006))), bed);
  // Waves run up the beach one after the other and break.
  float jag = valueNoise(p * 0.05) * 5.0 + valueNoise(p * 0.21) * 2.0, wave = fract(off / 17.0 + time * 0.085 + jag * 0.05), breaker = smoothstep(0.80, 0.97, wave) * smoothstep(1.0, 0.985, wave) * smoothstep(48.0, 8.0, off);
  float edge = smoothstep(3.2 + 1.8 * sin(time * 0.53 + jag), 0.4, off), lace = smoothstep(0.35, 0.7, valueNoise(p * 1.7 + slope * 3.0) * 0.6 + valueNoise(p * 4.1) * 0.4), foam = clamp(max(breaker * (0.45 + 0.55 * lace), edge * (0.35 + 0.65 * lace)), 0.0, 1.0) * (1.0 - bed);
  foam = max(foam, 0.5 * smoothstep(0.155, 0.22, length(slope)) * smoothstep(5.0, 9.0, depth) * lace * (1.0 - bed) * clamp(1.0 - blur * 0.4, 0.0, 1.0));
  s.albedo = mix(c, vec3(0.90, 0.93, 0.93), foam * 0.85) * 0.85 * mix(vec3(1.0), mix(vec3(0.13, 0.13, 0.18), vec3(0.5), foam), night);
  s.metallic = 0.0; s.roughness = mix(mix(0.10, 0.34, clamp(blur * 0.25, 0.0, 1.0)), 0.8, foam); s.emissive = vec3(0.0);
}
