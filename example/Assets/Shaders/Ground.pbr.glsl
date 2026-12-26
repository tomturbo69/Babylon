// @name Bangkok streets
// Asphalt, paint, pavements, yards and lawns. The first texture coordinate says which, see tools/bangkok/ground.py; everything else follows from the world position.
// The material's emissive red is the amount of night and green how much it has rained, both set by DayNight.ts.
// @texture asphaltColor "Asphalt"
// @texture asphaltDetail "Asphalt normal and roughness"
// @texture pavingColor "Pavement"
// @texture pavingDetail "Pavement normal and roughness"
// @texture grassColor "Grass"
// @texture lampMap "Light of the street lamps"
// @texture grassDetail "Grass normal and roughness"
// @texture townHeight "Displacement of asphalt, paving, plaster and gravel"
// @texture townShade "Occlusion of asphalt, paving, plaster and gravel"
// @texture landHeight "Displacement of grass, sand, rock and leaves"
// @texture landShade "Occlusion of grass, sand, rock and leaves"

float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float valueNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
// Light of all street lamps and shop windows, worked out once by tools/bangkok/town.py. One picture covers the whole town.
vec3 townLight(vec2 p) {
  vec2 at = (p - vec2(-2050.0, -930.0)) / vec2(4040.0, 2020.0);
  // Outside the picture lie the suburbs, a little darker.
  if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) return vec3(0.42, 0.27, 0.13) * (0.35 + 0.4 * valueNoise(p * 0.06));
  vec3 c = texture(lampMap, at).rgb;
  return c * c * 13.0;
}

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
  vec3 p = s.worldPosition, n = s.normal; vec2 g = p.xz;
  int kind = int(s.uv.x + 0.5); float along = s.uv.y;
  s.metallic = 0.0;
  float away = 1.0 / gl_FragCoord.w; vec3 view = s.viewDirection;
  if (n.y > 0.5) {
    if (kind <= 2) g = sink(townHeight, vec4(1, 0, 0, 0), g, 3.0, view, 0.014, away);
    else if (kind == 3 || kind == 10) g = sink(townHeight, vec4(0, 1, 0, 0), g, 2.7, view, 0.012, away);
    else if (kind == 6) g = sink(landHeight, vec4(1, 0, 0, 0), g, 1.7, view, 0.06, away);
  }
  float broad = valueNoise(g * 0.07), stains = valueNoise(g * 0.45), fine = valueNoise(g * 2.3), rough = 0.9, puddle = 0.0;
  vec2 bump = vec2(0.0); vec3 c;
  if (kind <= 2) {
    // Two scales, one turned, so that the scan never shows its repeat.
    vec2 a = g / 3.0, b = vec2(g.y, -g.x) / 7.7; float blend = smoothstep(0.35, 0.65, valueNoise(g * 0.21));
    c = mix(texture(asphaltColor, a).rgb, texture(asphaltColor, b).rgb, blend);
    vec3 d1 = texture(asphaltDetail, a).rgb, d2 = texture(asphaltDetail, b).rgb;
    bump = mix(d1.xy * 2.0 - 1.0, vec2(1.0 - d2.y * 2.0, d2.x * 2.0 - 1.0), blend); rough = mix(d1.z, d2.z, blend); s.occlusion = mix(texture(townShade, a).r, texture(townShade, b).r, blend);
    c *= mix(0.85, 1.25, broad) * (1.0 - 0.22 * smoothstep(0.55, 0.9, stains) - 0.12 * fine);
    float turn = 0.42; vec2 r = vec2(g.x * cos(turn) + g.y * sin(turn), g.y * cos(turn) - g.x * sin(turn)); vec2 patch_ = floor(r / vec2(13.0, 7.0));
    c = mix(c, c * 0.6 + 0.004, step(0.88, hash21(patch_ + 3.0)) * step(0.25, fract(r.x / 13.0)) * step(0.3, fract(r.y / 7.0)) * 0.7);
    if (kind > 0) {
      float wear = smoothstep(0.02, 0.42, fine * 0.5 + dot(c, vec3(2.4))) * 0.9;
      c = mix(c, kind == 1 ? vec3(0.62, 0.61, 0.57) : vec3(0.70, 0.44, 0.05), wear); rough = 0.6;
    }
    puddle = max(soak * smoothstep(0.62 - 0.2 * soak, 0.72 - 0.1 * soak, stains * 0.6 + broad * 0.5), soak * 0.5);
  } else if (kind == 3 || kind == 10) {
    // Square concrete flags with grooves, many of them replaced, cracked or stained. Studded yellow ones for the blind.
    vec2 t = g / 0.3, id = floor(t), f = abs(fract(t) - 0.5), w = fwidth(t); float near = clamp(1.4 - max(w.x, w.y) * 1.8, 0.0, 1.0);
    vec3 scan = texture(pavingColor, g / 2.7).rgb; vec3 d = texture(pavingDetail, g / 2.7).rgb;
    float joint = smoothstep(0.455 - w.x, 0.49, max(f.x, f.y)), one = hash21(id), quarter = valueNoise(g * 0.013 + 9.0);
    vec3 paint = mix(vec3(1.05, 1.02, 0.95), mix(vec3(1.05, 0.70, 0.55), vec3(0.80, 0.86, 0.84), step(0.62, quarter)), step(0.5, quarter));
    c = scan * paint * mix(1.0, 0.80 + 0.34 * one, near);
    if (kind == 10) { float stud = near * (1.0 - smoothstep(0.10, 0.16, length(fract(t * 5.0) - 0.5) * 0.5)); c = vec3(0.62, 0.43, 0.10) * (0.7 + 0.4 * scan.r) * (1.0 + 0.25 * stud); }
    c *= (1.0 - 0.5 * joint * near) * mix(0.62, 1.08, stains * 0.5 + broad * 0.5) * (1.0 - 0.35 * smoothstep(0.72, 0.9, fine));
    bump = (d.xy * 2.0 - 1.0) * 0.8; rough = d.z * 0.95; s.occlusion = texture(townShade, g / 2.7).g * (1.0 - 0.5 * joint * near); puddle = soak * 0.45 * smoothstep(0.4, 0.8, stains);
  } else if (kind == 5 && valueNoise(g * 0.017 + 21.0) > 0.42) {
    // Most yards are old asphalt: grey, mended, with oil where cars stand.
    vec2 a = g / 3.4, b = vec2(g.y, -g.x) / 8.3; float blend = smoothstep(0.35, 0.65, valueNoise(g * 0.19 + 5.0));
    vec3 d = texture(asphaltDetail, a).rgb; c = mix(texture(asphaltColor, a).rgb, texture(asphaltColor, b).rgb, blend) * vec3(1.42, 1.36, 1.24) * mix(0.72, 1.2, broad);
    c = mix(c, c * 0.55, smoothstep(0.66, 0.84, valueNoise(g * 0.7 + 40.0)) * 0.6) * (1.0 - 0.14 * fine);
    bump = (d.xy * 2.0 - 1.0) * (1.0 - blend); rough = d.z; s.occlusion = mix(texture(townShade, a).r, 1.0, blend); puddle = soak * 0.6 * smoothstep(0.35, 0.75, stains);
  } else if (kind == 4 || kind == 5) {
    // Poured concrete with joints, patches and oil.
    vec3 scan = texture(pavingColor, g / 5.3).rgb, d = texture(pavingDetail, g / 5.3).rgb; vec2 t = g / vec2(2.4, 1.8), f = abs(fract(t) - 0.5), w = fwidth(t);
    float joint = max(smoothstep(0.494 - w.x, 0.498, f.x), smoothstep(0.493 - w.y, 0.498, f.y)) * clamp(1.2 - max(w.x, w.y) * 6.0, 0.0, 1.0);
    c = scan * (kind == 4 ? vec3(0.74, 0.72, 0.68) : vec3(0.86, 0.84, 0.79)) * (0.88 + 0.16 * hash21(floor(t))) * mix(0.55, 1.1, stains * 0.55 + broad * 0.45) * (1.0 - 0.3 * joint);
    c = mix(c, c * vec3(0.45, 0.50, 0.40), smoothstep(0.62, 0.85, valueNoise(g * 0.9 + 40.0)) * 0.5);
    bump = d.xy * 2.0 - 1.0; rough = d.z * 0.97; s.occlusion = texture(townShade, g / 5.3).g * (1.0 - 0.4 * joint); puddle = soak * 0.6 * smoothstep(0.35, 0.75, stains);
  } else if (kind == 6) {
    vec3 a = texture(grassColor, g / 1.7).rgb, b = texture(grassColor, vec2(g.y, -g.x) / 5.1).rgb;
    c = mix(a, b, 0.45) * mix(vec3(0.42, 0.80, 0.34), vec3(0.62, 0.86, 0.42), broad) * (0.65 + 0.5 * stains);
    c = mix(c, vec3(0.20, 0.13, 0.075), smoothstep(0.70, 0.86, valueNoise(g * 0.31 + 7.0)) * 0.6); vec3 d = texture(grassDetail, g / 1.7).rgb; bump = (d.xy * 2.0 - 1.0) * 1.3; rough = d.z; s.occlusion = texture(landShade, g / 1.7).r;
  } else if (kind == 7) {
    // Kerbs painted red and white, yellow and white, or left alone.
    float zone = hash21(vec2(floor(g / 60.0))), stripe = step(0.5, fract(along / 2.0)); vec3 bare = texture(pavingColor, vec2(along, p.y) / 1.3).rgb * 0.8;
    vec3 paint = zone < 0.45 ? mix(vec3(0.62, 0.045, 0.03), vec3(0.72), stripe) : zone < 0.62 ? mix(vec3(0.75, 0.46, 0.03), vec3(0.72), stripe) : zone < 0.75 ? mix(vec3(0.03), vec3(0.72), stripe) : bare;
    c = mix(paint, bare, smoothstep(0.45, 0.8, fine * 0.7 + stains * 0.4)) * (0.7 + 0.3 * smoothstep(0.0, 0.09, p.y)); rough = 0.75;
  } else if (kind == 8) {
    // Walls of the canals, green up to where the water reaches.
    c = texture(pavingColor, vec2(along, p.y) / 2.2).rgb * mix(vec3(0.20, 0.24, 0.15), vec3(0.72, 0.70, 0.64), smoothstep(-1.2, -0.4, p.y + 0.3 * fine)); rough = 0.85;
  } else { c = vec3(0.10, 0.085, 0.06) * (0.6 + 0.6 * fine); rough = 0.95; }
  c *= 1.0 - 0.42 * puddle; rough = mix(rough, 0.07, puddle); bump *= 1.0 - puddle;
  s.albedo = c; s.roughness = rough;
  if (n.y > 0.5) s.normal = normalize(vec3(bump.x * 0.8, 1.0, bump.y * 0.8));
  s.emissive = night > 0.01 ? c * townLight(g + n.xz) * night * 1.15 : vec3(0.0);
}
