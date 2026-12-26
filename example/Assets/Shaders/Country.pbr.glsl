// @name Country
// Everything that is not town: rice fields, meadows, jungle, bare rock, beaches and the yards of the suburbs. What grows where stands in a picture made by tools/land/build.py:
// red = forest, green = fields, blue = distance from the shore. The material's emissive red is the amount of night and green how wet it is, both set by DayNight.ts.
// @texture mapPhoto "What grows where"
// @texture grassColor "Grass"
// @texture grassDetail "Grass normal and roughness"
// @texture sandColor "Sand"
// @texture sandDetail "Sand normal and roughness"
// @texture rockColor "Rock"
// @texture rockDetail "Rock normal and roughness"
// @texture floorColor "Forest floor"
// @texture floorDetail "Forest floor normal and roughness"
// @texture landHeight "Displacement of grass, sand, rock and leaves"
// @texture landShade "Occlusion of grass, sand, rock and leaves"

float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float valueNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
// Two sizes and directions of one photograph, so that no pattern repeats.
vec3 broken(sampler2D photo, vec2 p, float size, float blend) { return mix(texture(photo, p / size).rgb, texture(photo, vec2(p.y, -p.x) / (size * 2.7)).rgb, blend); }
// Seen from the side as well, for steep ground.
vec3 around(sampler2D photo, vec3 p, vec3 w, float size) { return texture(photo, p.zy / size).rgb * w.x + texture(photo, p.xz / size).rgb * w.y + texture(photo, p.xy / size).rgb * w.z; }

// Displacement: follows the view down into the relief of a scan and says where it meets it. `pick` is the channel, `deep` metres. Only close by, where one can see it.
vec2 sink(sampler2D heights, vec4 pick, vec2 p, float size, vec3 v, float deep, float away) {
  if (away > 13.0 || v.y < 0.05) return p;
  vec2 lean = v.xz / max(v.y, 0.24) * deep * (1.0 - away / 13.0), gx = dFdx(p) / size, gy = dFdy(p) / size;
  float before = 0.0, last = 0.0;
  for (int i = 0; i <= 8; i++) {
    float t = float(i) / 8.0, low = 1.0 - dot(textureGrad(heights, (p - lean * t) / size, gx, gy), pick);
    if (t >= low) { float a = last - before, b = t - low; return p - lean * (t - 0.125 * b / max(a + b, 1e-3)); }
    last = low; before = t;
  }
  return p - lean;
}
void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0), soak = clamp(s.emissive.g, 0.0, 1.0);
  vec3 P = s.worldPosition, n = normalize(s.normal); vec2 p = P.xz;
  vec3 map = texture(mapPhoto, (p + vec2(5605.0, 4205.0)) / 12410.0).rgb;
  float shore = (map.b - 0.502) * 510.0, forest = map.r, field = map.g, far = length(fwidth(p));
  float broad = valueNoise(p * 0.011) * 0.6 + valueNoise(p * 0.047) * 0.4, mid = valueNoise(p * 0.21), fine = valueNoise(p * 0.9), near = clamp(1.0 - far * 1.4, 0.0, 1.0), blend = smoothstep(0.3, 0.7, valueNoise(p * 0.33));
  float steep = 1.0 - n.y, away = 1.0 / gl_FragCoord.w, lie = 1.0 - smoothstep(0.12, 0.3, steep);
  float onBeach = step(P.y, 1.0) * step(shore, 75.0), under = step(0.35, forest) * (1.0 - onBeach);
  p = sink(landHeight, vec4((1.0 - onBeach) * (1.0 - under), onBeach, 0.0, under), p, onBeach > 0.5 ? 2.3 : under > 0.5 ? 3.1 : 1.9, s.viewDirection, (onBeach > 0.5 ? 0.05 : 0.09) * lie, away);
  P.xz = p; vec3 bump = vec3(0.0); float rough = 0.93;
  // Meadow.
  vec3 c = broken(grassColor, p, 1.9, blend) * mix(vec3(0.36, 0.52, 0.24), vec3(0.70, 0.74, 0.40), broad) * (0.78 + 0.34 * mid);
  float dry = smoothstep(0.55, 0.82, valueNoise(p * 0.019 + 31.0) * 0.7 + fine * 0.3);
  c = mix(c, dot(c, vec3(0.4, 0.5, 0.1)) * vec3(1.20, 0.98, 0.58), dry * 0.6);
  vec3 gd = texture(grassDetail, p / 1.9).xyz; bump = vec3(gd.x - 0.5, 0.0, gd.y - 0.5) * 1.5; rough = mix(0.93, gd.z, near); float open = texture(landShade, p / 1.9).r;
  // Fields: long plots behind low dikes, each at another stage: young rice under water, green, ripe, stubble.
  if (field > 0.02) {
    float bend = 0.28 * sin(p.x * 0.0011 + 1.0) + 0.22 * sin(p.y * 0.0013); vec2 q = vec2(p.x * cos(bend) + p.y * sin(bend), p.y * cos(bend) - p.x * sin(bend));
    vec2 size = vec2(78.0, 34.0), id = floor(q / size); float shift = hash21(vec2(id.y, 3.0)) * size.x; id.x = floor((q.x + shift) / size.x);
    vec2 f = abs(fract((q + vec2(shift, 0.0)) / size) - 0.5) * size, edge = size * 0.5 - f; float dike = min(edge.x, edge.y), own = hash21(id + 11.0), w = max(far, 0.05);
    float rows = 0.5 + 0.5 * sin(q.y * 6.2831853 / 0.55), rowsSeen = clamp(1.0 - far * 5.0, 0.0, 1.0);
    vec3 young = mix(vec3(0.055, 0.085, 0.045), vec3(0.12, 0.24, 0.035), 0.25 + 0.5 * rows * rowsSeen + 0.25 * (1.0 - rowsSeen)), green = vec3(0.12, 0.25, 0.03), ripe = vec3(0.42, 0.33, 0.07), stubble = vec3(0.26, 0.20, 0.11);
    vec3 crop = own < 0.3 ? young : own < 0.68 ? green * (0.8 + 0.5 * hash21(id + 5.0)) : own < 0.86 ? ripe : stubble;
    crop *= (0.72 + 0.4 * mid + 0.18 * fine) * mix(1.0, 0.72 + 0.5 * rows, rowsSeen * 0.5);
    float bank = 1.0 - smoothstep(0.7, 0.7 + w + 0.25, dike); crop = mix(crop, c * 0.9, bank);
    c = mix(c, crop, smoothstep(0.35, 0.55, field + (fine - 0.5) * 0.2));
    // Standing water mirrors the sky.
    float water = step(own, 0.3) * (1.0 - bank) * smoothstep(0.4, 0.6, field) * (1.0 - 0.6 * rows * rowsSeen); rough = mix(rough, 0.12, water * 0.8); bump *= 1.0 - water; open = mix(open, 1.0, water);
  }
  // Jungle: close by its floor of leaves and earth, from afar the crowns themselves, lit from one side.
  if (forest > 0.02) {
    vec3 leaf = broken(floorColor, p, 3.1, blend) * vec3(0.52, 0.56, 0.36) * (0.6 + 0.6 * mid);
    vec2 t = p / 9.0, id = floor(t); float crown = 0.0, tone = 0.0;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) { vec2 o = vec2(i, j), k = id + o; float r = 0.42 + 0.36 * hash21(k + 3.0), d = length(t - k - 0.2 - 0.6 * vec2(hash21(k), hash21(k + 7.0))), h = r * sqrt(max(0.0, 1.0 - d * d / (r * r * 1.7))) * (0.75 + 0.5 * hash21(k + 19.0)); if (h > crown) { crown = h; tone = hash21(k + 29.0); } }
    vec3 top = mix(vec3(0.030, 0.062, 0.016), vec3(0.085, 0.150, 0.032), clamp(crown * 1.35, 0.0, 1.0)) * mix(0.62, 1.42, tone) * mix(vec3(1.0), vec3(1.15, 1.02, 0.75), step(0.9, tone)) * (0.72 + 0.55 * broad);
    float away_ = smoothstep(0.35, 0.9, far);
    top = mix(top, vec3(0.050, 0.092, 0.022) * (0.65 + 0.7 * broad), smoothstep(3.0, 9.0, far));
    vec3 lit = mix(leaf, top, away_); float cover = smoothstep(0.18, 0.5, forest + (mid - 0.5) * 0.25);
    c = mix(c, lit, cover); vec3 fd = texture(floorDetail, p / 3.1).xyz; bump = mix(bump, vec3(fd.x - 0.5, 0.0, fd.y - 0.5) * 1.7 * (1.0 - away_), cover); rough = mix(rough, mix(fd.z, 0.95, away_), cover); open = mix(open, texture(landShade, p / 3.1).a, cover);
  }
  // Rock and red earth where it is too steep for anything.
  vec3 w3 = pow(abs(n), vec3(4.0)); w3 /= w3.x + w3.y + w3.z;
  // The highest stones look out first.
  float knob = dot(vec3(texture(landHeight, P.zy / 7.3).b, texture(landHeight, P.xz / 7.3).b, texture(landHeight, P.xy / 7.3).b), w3);
  float bare = smoothstep(0.24, 0.36, steep + (mid - 0.5) * 0.10 + (fine - 0.5) * 0.05 + (knob - 0.5) * 0.12), earth = smoothstep(0.10, 0.22, steep + (mid - 0.5) * 0.10) * (1.0 - smoothstep(0.3, 0.6, forest) * 0.7);
  c = mix(c, around(sandColor, P, w3, 3.7) * vec3(0.56, 0.36, 0.22) * (0.7 + 0.5 * fine), earth * 0.75);
  if (bare > 0.01) {
    vec3 stone = around(rockColor, P, w3, 7.3) * mix(vec3(0.62, 0.56, 0.48), vec3(1.0, 0.95, 0.86), valueNoise(vec2(P.y * 0.19, (p.x + p.y) * 0.02))); vec3 rd = around(rockDetail, P, w3, 7.3);
    stone = mix(stone, stone * vec3(0.42, 0.52, 0.30), smoothstep(0.45, 0.75, valueNoise(p * 0.12 + P.y * 0.09)) * 0.7);
    c = mix(c, stone, bare); bump = mix(bump, vec3(rd.x - 0.5, rd.y - 0.5, 0.0) * 1.8, bare); rough = mix(rough, rd.z, bare); open = mix(open, dot(vec3(texture(landShade, P.zy / 7.3).b, texture(landShade, P.xz / 7.3).b, texture(landShade, P.xy / 7.3).b), w3), bare);
  }
  // Sand along the sea; dark and firm where the waves reach.
  float beach = smoothstep(1.35, 0.55, P.y + (fine - 0.5) * 0.35 + (mid - 0.5) * 0.4) * smoothstep(95.0, 55.0, shore) * step(-1.5, shore + 400.0) * (1.0 - smoothstep(0.2, 0.4, steep));
  if (beach > 0.01) {
    vec3 sand = broken(sandColor, p, 2.3, blend) * vec3(0.55, 0.475, 0.36) * (0.82 + 0.26 * broad) * (0.9 + 0.2 * mid), sd = texture(sandDetail, p / 2.3).xyz; float wetSand = smoothstep(-0.62, -1.0, P.y + 0.12 * sin(p.x * 0.07 + p.y * 0.09 + time * 0.35));
    sand *= mix(1.0, 0.52, wetSand); c = mix(c, sand, beach); bump = mix(bump, vec3(sd.x - 0.5, 0.0, sd.y - 0.5) * (1.0 - wetSand) * 2.0, beach); rough = mix(rough, mix(sd.z, 0.24, wetSand), beach); open = mix(open, mix(texture(landShade, p / 2.3).g, 1.0, wetSand), beach);
  }
  // Bushes cling to the cliffs of the islands.
  if (shore < -40.0 && P.y > 3.0) { float green = smoothstep(0.50, 0.62, valueNoise(vec2(p.x + p.y, P.y * 0.7) * 0.075) * 0.55 + fine * 0.2 + mid * 0.25 + n.y * 0.35 + P.y * 0.0009); c = mix(c, vec3(0.045, 0.085, 0.022) * (0.55 + 0.9 * fine), green); rough = mix(rough, 0.95, green); }
  c *= 1.0 - 0.3 * soak; rough = mix(rough, 0.5, soak * 0.5 * n.y);
  s.albedo = c; s.metallic = 0.0; s.roughness = rough; s.occlusion = mix(1.0, open, near); s.normal = normalize(n + bump * near); s.emissive = vec3(0.0);
}
