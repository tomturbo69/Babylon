// @name Country road
// Asphalt with its lines, verges, bridges and steel rails. The colour of a corner says what it belongs to, see tools/land/build.py: red = half the width times 20, green = kind times 20, blue = lanes times 40.
// Texture coordinates are metres: across from the middle, and along. Emissive red is the amount of night and green how wet it is, both set by DayNight.ts.
// @texture asphaltColor "Asphalt"
// @texture asphaltDetail "Asphalt normal and roughness"
// @texture concreteColor "Concrete"
// @texture gravelColor "Gravel"
// @texture grassColor "Grass"
// @texture gravelDetail "Gravel normal and roughness"
// @texture concreteDetail "Concrete normal and roughness"
// @texture townHeight "Displacement of asphalt, paving, plaster and gravel"
// @texture townShade "Occlusion of asphalt, paving, plaster and gravel"

float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float valueNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
// A line so wide around a place, no thinner than a pixel but paler instead.
float stripe(float at, float wide, float w) { float half_ = max(wide * 0.5, w * 0.5); return (1.0 - smoothstep(half_ - w * 0.5, half_ + w * 0.5, abs(at))) * min(1.0, wide / max(w, 0.001)); }
float dashes(float along, float on, float gap, float w) { float t = on + gap; return mix(smoothstep(on * 0.5 + w * 0.5, on * 0.5 - w * 0.5, abs(mod(along, t) - on * 0.5)), on / t, clamp(w / t * 1.5, 0.0, 1.0)); }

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
  vec3 code = s.albedo * 255.0; float half_ = code.r / 20.0; int kind = int(code.g / 20.0), lanes = int(code.b / 40.0 + 0.1);
  vec3 P = s.worldPosition, n = normalize(s.normal); vec2 g = P.xz; float u = s.uv.x, v = s.uv.y, w = max(fwidth(u), 0.0005), wv = fwidth(v);
  if (n.y > 0.5) { vec2 to = sink(townHeight, vec4(kind == 4 ? 0.0 : 1.0, 0.0, 0.0, kind == 4 ? 1.0 : 0.0), g, kind == 4 ? 2.1 : kind >= 9 ? 3.4 : 3.0, s.viewDirection, kind == 4 ? 0.06 : 0.014, 1.0 / gl_FragCoord.w); g = to; }
  float broad = valueNoise(g * 0.07), stains = valueNoise(g * 0.45), fine = valueNoise(g * 2.3), rough = 0.9, puddle = 0.0; vec2 bump = vec2(0.0); vec3 c;
  s.metallic = 0.0; s.emissive = vec3(0.0);
  if (kind >= 9) {
    // Airport: runway, taxiways, apron.
    vec2 a = g / 3.4; vec3 tar = mix(texture(asphaltColor, a).rgb, texture(asphaltColor, vec2(g.y, -g.x) / 8.3).rgb, 0.5), slab = texture(concreteColor, g / 3.1).rgb * vec3(0.42, 0.41, 0.39); float wide = code.r / 2.0, long_ = code.b * 20.0, x = abs(u), white = 0.0, yellow = 0.0; vec3 ad = kind == 11 ? texture(concreteDetail, g / 3.1).rgb : texture(asphaltDetail, a).rgb; rough = ad.z; bump = (ad.xy * 2.0 - 1.0) * 0.6; s.occlusion = kind == 11 ? texture(townShade, g / 3.1).b : texture(townShade, a).r;
    c = kind == 11 ? slab * mix(0.82, 1.08, broad) * (1.0 - 0.25 * smoothstep(0.6, 0.95, stains)) : tar * mix(0.9, 1.25, broad) * (kind == 9 ? 0.85 : 1.1);
    if (kind == 11) { vec2 q = abs(fract(g / 7.5) - 0.5) * 7.5; c *= 1.0 - 0.45 * max(stripe(3.75 - q.x, 0.06, w), stripe(3.75 - q.y, 0.06, w)); yellow = stripe(u + wide - 62.0, 0.3, w); }
    if (kind == 10) yellow = max(stripe(u, 0.3, w), max(stripe(x - wide + 1.2, 0.16, w), stripe(x - wide + 0.8, 0.16, w)));
    if (kind == 9) {
      float e = min(v, 2350.0 - v); c *= 1.0 - 0.5 * exp(-pow((x - 5.0) / 5.5, 2.0)) * smoothstep(120.0, 260.0, e) * smoothstep(800.0, 420.0, e) * (0.6 + 0.4 * stains);
      white = max(stripe(x - wide + 1.4, 0.9, w), stripe(u, 0.5, w) * dashes(v, 30.0, 20.0, wv) * step(75.0, e));
      if (e > 8.0 && e < 46.0 && x < 27.0 && x > 1.8) white = max(white, step(0.5, fract(x / 3.6 + 0.25)));
      if (x > 8.0 && x < 14.0 && e > 300.0 && e < 350.0) white = 1.0;
      if (x > 6.0 && x < 15.0 && e > 150.0 && e < 173.0) white = max(white, step(0.35, fract(x / 3.0)));
    }
    c = mix(c, vec3(0.66), white * (0.7 + 0.3 * fine)); c = mix(c, vec3(0.72, 0.47, 0.05), yellow); puddle = max(soak * smoothstep(0.6, 0.72, stains * 0.6 + broad * 0.5), soak * 0.45);
  } else if (kind <= 3) {
    vec2 a = g / 3.0, b = vec2(g.y, -g.x) / 7.7; float blend = smoothstep(0.35, 0.65, valueNoise(g * 0.21));
    c = mix(texture(asphaltColor, a).rgb, texture(asphaltColor, b).rgb, blend); vec3 d1 = texture(asphaltDetail, a).rgb, d2 = texture(asphaltDetail, b).rgb;
    bump = mix(d1.xy * 2.0 - 1.0, vec2(1.0 - d2.y * 2.0, d2.x * 2.0 - 1.0), blend); rough = mix(d1.z, d2.z, blend); s.occlusion = mix(texture(townShade, a).r, texture(townShade, b).r, blend);
    c *= mix(0.85, 1.25, broad) * (1.0 - 0.22 * smoothstep(0.55, 0.9, stains) - 0.12 * fine);
    if (half_ < 12.0) {
      float x = abs(u), free = half_ - 0.45, white = 0.0, yellow = 0.0, lane = kind == 2 ? free / float(max(lanes, 1)) : kind == 3 ? 2.0 * free / float(max(lanes, 1)) : free;
      // Where wheels roll it is darker and smoother, along the middle of a lane there is oil.
      float inLane = kind == 3 ? abs(fract((u + free) / lane) - 0.5) * lane : abs(mod(x, lane) - lane * 0.5), wheel = exp(-pow((inLane - 0.78) / 0.32, 2.0));
      c *= 1.0 - 0.17 * wheel - 0.10 * exp(-inLane * inLane * 9.0) * stains; rough -= 0.06 * wheel;
      // Cracks filled with tar, and patches.
      float crack = smoothstep(0.035, 0.0, abs(valueNoise(vec2(u * 0.9, v * 0.16)) - 0.5)) * smoothstep(0.62, 0.8, valueNoise(vec2(v * 0.02, 5.0)));
      c = mix(c, c * 0.35, crack * clamp(1.0 - w * 12.0, 0.0, 1.0));
      if (kind > 0) {
        white = stripe(x - free, 0.13, w);
        if (kind == 1) yellow = stripe(u, 0.12, w) * dashes(v, 3.0, 6.0, wv);
        if (kind == 2) { yellow = stripe(x - 0.16, 0.12, w); for (int k = 1; k < 4; k++) if (k < lanes) white = max(white, stripe(x - lane * float(k), 0.12, w) * dashes(v, 3.0, 6.0, wv)); }
        if (kind == 3) for (int k = 1; k < 5; k++) if (k < lanes) white = max(white, stripe(u + free - lane * float(k), 0.12, w) * dashes(v, 3.0, 6.0, wv));
      }
      float wear = 0.62 + 0.38 * smoothstep(0.15, 0.6, fine * 0.6 + stains * 0.5);
      c = mix(c, vec3(0.62, 0.61, 0.57), white * wear); c = mix(c, vec3(0.70, 0.44, 0.05), yellow * wear); rough = mix(rough, 0.55, max(white, yellow));
      // The edge crumbles.
      c = mix(c, c * 0.7, smoothstep(0.28, 0.0, half_ - x) * fine);
    }
    puddle = max(soak * smoothstep(0.62 - 0.2 * soak, 0.72 - 0.1 * soak, stains * 0.6 + broad * 0.5), soak * 0.5);
  } else if (kind == 4) {
    vec3 stones = texture(gravelColor, g / 2.1).rgb * vec3(0.72, 0.62, 0.50) * (0.75 + 0.4 * fine), grass = texture(grassColor, g / 1.9).rgb * vec3(0.55, 0.78, 0.36);
    c = mix(stones, grass, smoothstep(0.35, 0.75, (abs(u) - half_) * 0.42 + stains * 0.55)); vec3 gd = texture(gravelDetail, g / 2.1).rgb; rough = gd.z; bump = (gd.xy * 2.0 - 1.0) * 1.2; s.occlusion = texture(townShade, g / 2.1).a; puddle = soak * 0.3 * stains;
  } else if (kind == 5) {
    vec2 q = abs(n.y) > 0.6 ? g : vec2(v > 0.0 ? v : g.x + g.y, P.y); c = texture(concreteColor, q / 2.6).rgb * vec3(0.80, 0.78, 0.73) * mix(0.72, 1.08, valueNoise(q * vec2(0.5, 0.11)));
    c *= 1.0 - 0.45 * smoothstep(0.55, 0.9, valueNoise(vec2(q.x * 1.7, P.y * 0.18))) * step(abs(n.y), 0.6); vec3 cd = texture(concreteDetail, q / 2.6).rgb; rough = cd.z; bump = (cd.xy * 2.0 - 1.0) * 0.8; s.occlusion = texture(townShade, q / 2.6).b;
  } else {
    c = vec3(0.52, 0.54, 0.55) * (0.85 + 0.25 * fine); c = mix(c, vec3(0.26, 0.12, 0.05), smoothstep(0.80, 0.95, stains) * 0.6); s.metallic = 0.75; rough = 0.42;
    // Reflectors every twenty metres.
    float cat = step(abs(mod(v, 20.0) - 0.06), 0.06) * step(0.5, fract(P.y * 0.5 + 0.25)); c = mix(c, vec3(0.9, 0.35, 0.05), cat); s.emissive += vec3(0.5, 0.18, 0.02) * cat * night;
  }
  c *= 1.0 - 0.42 * puddle; rough = mix(rough, 0.07, puddle); bump *= 1.0 - puddle;
  s.albedo = c; s.roughness = clamp(rough, 0.05, 1.0);
  if (n.y > 0.5) s.normal = normalize(n + vec3(bump.x * 0.8, 0.0, bump.y * 0.8) * clamp(1.2 - w * 4.0, 0.0, 1.0));
}
