// @name City block
// Pavement around the edge, a filled yard inside. The material's emissive red is the amount of night, set by DayNight.ts.
// @texture walkColor "Pavement"
// @texture walkDetail "Pavement normal and roughness"
// @texture yardColor "Yard"
// @texture yardDetail "Yard normal and roughness"
// @uniform color tint = #ffffff "Yard tint"
// @uniform float yardSize = 2.0 [0.5, 8] "Yard texture size"
// @uniform float organic = 0.0 [0, 1] "Grass amount"
// @uniform float homes = 0.0 [0, 1] "Garden paths and driveways"
// @uniform float freight = 0.0 [0, 1] "Worn concrete where lorries load"

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float valueNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
// Sodium street lamps stand in the same places in every block, so their light is computed instead of using a light each.
float lampAt(vec3 p, vec3 n, vec2 at) {
  vec3 d = vec3(at.x, 6.3, at.y) - p;
  float r2 = dot(d, d);
  float cone = smoothstep(0.25, 0.75, d.y / sqrt(r2));
  return max(dot(n, d), 0.0) / sqrt(r2) * cone * 26.0 / (r2 + 2.0);
}
vec3 lampLight(vec3 p, vec3 n) {
  vec2 l = mod(p.xz + 315.0, 90.0) - 45.0, side = vec2(l.x < 0.0 ? -1.0 : 1.0, l.y < 0.0 ? -1.0 : 1.0);
  vec3 q = vec3(l.x * side.x, p.y, l.y * side.y), m = vec3(n.x * side.x, n.y, n.z * side.y);
  float sum = lampAt(q, m, vec2(38.4, 20.0)) + lampAt(q, m, vec2(20.0, 38.4)) + lampAt(q, m, vec2(51.6, 20.0)) + lampAt(q, m, vec2(20.0, 51.6));
  return vec3(1.8, 1.0, 0.42) * sum;
}
// Lit shop windows throw their colours on the ground. The colours repeat the arithmetic of Building.pbr.glsl, the places
// follow blockKind in lib/layout.ts and the houses of tools/build-world.mjs.
float cellNoise(vec3 p) {
  p = fract(floor(p + 0.5) * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
// A row of windows whose glass is d metres away; u runs along it, `centre` and `ends` say how far it goes.
vec3 windowRow(float u, float d, float id, float centre, vec2 ends) {
  if (d < 0.02 || d > 12.0) return vec3(0.0);
  vec3 sum = vec3(0.0);
  float first = floor(u / 5.5 - 0.5), d2 = d * d;
  for (int k = 0; k < 2; k++) {
    float cell = first + float(k), from = cell * 5.5 + 0.3, rnd = cellNoise(vec3(cell, 0.0, id + 7.0)), at = abs(from + 2.45 - centre);
    // Nearly the angle the window fills, without an arctangent.
    vec2 e = vec2(from + 4.9, from) - u;
    e *= 1.5 * inversesqrt(e * e + d2);
    float wide = e.x - e.y;
    sum += mix(vec3(1.0, 0.42, 0.62), vec3(0.45, 0.85, 1.0), fract(rnd * 9.0)) * step(0.2, fract(rnd * 3.7)) * (0.4 + 0.8 * fract(rnd * 31.0)) * wide * step(ends.x, at) * step(at, ends.y);
  }
  return sum * (1.0 - d / sqrt(d2 + 10.0)) * smoothstep(12.0, 6.0, d) * 0.85;
}
vec3 shopLight(vec2 p) {
  vec2 b = floor((p + 315.0) / 90.0), centre = b * 90.0 - 270.0, l = p - centre, a = abs(l);
  if (b.x < 0.0 || b.x > 5.0 || b.y < 0.0 || b.y > 5.0 || (b.x == 0.0 && b.y > 0.0) || (b.x == 3.0 && (b.y == 1.0 || b.y == 3.0))) return vec3(0.0);
  bool beach = b.y == 0.0, own = (b == vec2(1.0, 2.0)) || (b == vec2(5.0, 3.0)) || (b == vec2(2.0, 4.0)) || (b == vec2(4.0, 1.0)) || (b == vec2(5.0, 1.0));
  bool towers = b.x > 1.0 && b.x < 5.0 && b.y > 1.0 && b.y < 5.0;
  float front = own ? 31.0 : towers ? 29.5 : 32.0, side = towers ? 29.5 : 31.7;
  vec3 sum = vec3(0.0);
  if (l.y > 0.0 || !(beach || own)) sum += windowRow(p.x, a.y - front, centre.y + (l.y > 0.0 ? front - 1.0 : -front), centre.x, vec2(-1.0, towers ? 29.0 : 31.0));
  if (beach) sum += windowRow(p.x, 12.0 - l.y, centre.y + 12.0, centre.x, vec2(-1.0, 31.0));
  if (!own && (l.y > 0.0 || !beach)) sum += windowRow(p.y, a.x - side, centre.x + (l.x > 0.0 ? 31.0 : -32.0), centre.y, vec2(towers ? 0.0 : 12.0, 31.0));
  return sum;
}
// Gaps between slabs: x = darkness, yz = slope of the edges.
vec3 joints(vec2 p, float size) {
  vec2 g = (fract(p / size) - 0.5) * size, w = fwidth(p) + 0.006;
  vec2 l = smoothstep(vec2(size * 0.5 - 0.012) - w, vec2(size * 0.5), abs(g));
  float close = clamp(1.0 - fwidth(p.x) * 6.0, 0.0, 1.0);
  return vec3(max(l.x, l.y), l * sign(g)) * close;
}

void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0), soak = clamp(s.emissive.g, 0.0, 1.0);
  vec3 n = s.normal;
  vec2 p = n.y > 0.5 ? s.worldPosition.xz : vec2(s.worldPosition.x + s.worldPosition.z, s.worldPosition.y);
  vec2 local = abs(mod(s.worldPosition.xz + 315.0, 90.0) - 45.0);
  float d = max(local.x, local.y);
  float broad = valueNoise(p * 0.11), soft = valueNoise(p * 0.9), fine = valueNoise(p * 5.0);

  // Pavement slabs, each poured on another day, with gum and stains.
  vec3 j = joints(p, 1.5);
  float slab = hash21(floor(p / 1.5));
  vec3 wd = texture(walkDetail, p / 2.1 + slab * 0.37).rgb;
  vec3 walk = texture(walkColor, p / 2.1 + slab * 0.37).rgb * vec3(1.72, 1.64, 1.60) * (0.78 + 0.34 * slab) * (0.8 + 0.35 * soft);
  // Rain leaves darker runs, feet a paler middle.
  float grime = smoothstep(0.45, 0.8, valueNoise(p * 0.37 + 7.0) * 0.65 + fine * 0.35);
  walk *= mix(vec3(1.0), vec3(0.66, 0.63, 0.58), grime * 0.7) * (1.0 + 0.12 * smoothstep(1.4, 0.2, abs(d - 34.9)));
  float gum = smoothstep(0.035, 0.02, length(fract(p * 1.7) - 0.5 - 0.3 * (hash21(floor(p * 1.7)) - 0.5))) * step(0.72, hash21(floor(p * 1.7) + 9.0));
  walk *= (1.0 - 0.55 * j.x) * (1.0 - 0.4 * gum);

  vec2 a = p / yardSize, b = vec2(p.y, -p.x) / (yardSize * 2.7);
  float blend = smoothstep(0.3, 0.7, valueNoise(p * 0.33));
  vec3 yard = mix(texture(yardColor, a).rgb, texture(yardColor, b).rgb, blend) * tint;
  vec3 yd = mix(texture(yardDetail, a).rgb, texture(yardDetail, b).rgb, blend);
  yard *= mix(vec3(0.85 + 0.3 * soft), mix(vec3(0.62, 0.8, 0.5), vec3(1.2, 1.12, 0.8), broad) * (0.75 + 0.5 * fine), organic);

  // Lawns: tufts, patches the sun has burnt, and bare earth where people cut the corner.
  float tufts = valueNoise(p * 2.6) * 0.6 + valueNoise(p * 7.3) * 0.4;
  float burnt = smoothstep(0.52, 0.78, valueNoise(p * 0.19 + 31.0) * 0.7 + soft * 0.3);
  float bare = smoothstep(0.62, 0.8, valueNoise(p * 0.55 + 12.0) * 0.55 + soft * 0.2 + 0.4 * smoothstep(3.0, 0.0, abs(d - 33.0)));
  vec3 lawn = yard * mix(0.55, 1.3, tufts);
  lawn = mix(lawn, dot(lawn, vec3(0.4, 0.5, 0.1)) * vec3(1.45, 1.18, 0.62), burnt * 0.65);
  lawn = mix(lawn, vec3(0.20, 0.15, 0.10) * (0.7 + 0.6 * fine), bare * 0.8);
  yard = mix(yard, lawn, organic);
  if (homes > 0.5) {
    // From each of the four front doors to the pavement, and a drive with tyre marks beside the house.
    vec2 g = vec2(local.x - 17.0, local.y);
    float ragged = 0.05 * (fine - 0.5), out_ = step(24.0, g.y);
    float path = smoothstep(0.80, 0.74, abs(g.x) + ragged) * out_;
    float drive = smoothstep(1.62, 1.55, abs(local.x - 8.4) + ragged) * smoothstep(11.9, 12.0, g.y);
    vec2 stone = vec2(g.x, g.y / 1.2);
    vec3 slabs = texture(walkColor, p / 2.4).rgb * vec3(1.6, 1.5, 1.38) * (0.75 + 0.35 * hash21(floor(stone + 40.0)));
    slabs *= 1.0 - 0.5 * smoothstep(0.46, 0.49, abs(fract(stone.y) - 0.5));
    vec3 cement = texture(walkColor, p / 3.1).rgb * vec3(1.35, 1.30, 1.24) * (0.8 + 0.3 * soft);
    cement *= 1.0 - 0.28 * smoothstep(0.35, 0.1, abs(abs(local.x - 8.4) - 0.75)) - 0.35 * smoothstep(0.5, 0.0, abs(local.x - 8.4)) * smoothstep(0.5, 0.8, fine);
    yard = mix(mix(yard, slabs, path), cement, drive);
    yd = mix(yd, texture(walkDetail, p / 2.4).rgb, max(path, drive));
  }

  float slick = 0.0;
  if (freight > 0.5) {
    // Slabs of six metres with tarred joints, each patched and worn in its own way.
    vec2 slabAt = floor(p / 6.0), rim = (0.5 - abs(fract(p / 6.0) - 0.5)) * 6.0;
    float own = hash21(slabAt + 3.0), near = clamp(1.0 - fwidth(p.x) * 2.0, 0.0, 1.0), wear = valueNoise(p * 2.3) * 0.6 + fine * 0.4;
    yard *= 0.74 + 0.36 * own + 0.18 * (broad - 0.5);
    float seam = smoothstep(0.075, 0.035, min(rim.x, rim.y) + 0.03 * (fine - 0.5)) * near;
    // A slab that gave way has one crack from edge to edge, jagged, with a branch.
    vec2 q = (fract(p / 6.0) - 0.5) * 6.0;
    float turn = own * 40.0, run = dot(q, vec2(cos(turn), sin(turn))), across = dot(q, vec2(-sin(turn), cos(turn)));
    float jag = (valueNoise(vec2(run * 1.1, own * 90.0)) - 0.5) * 1.5 + (valueNoise(vec2(run * 4.7, own * 70.0)) - 0.5) * 0.36 + (valueNoise(vec2(run * 17.0, own * 50.0)) - 0.5) * 0.09;
    float vein = abs(across - jag), limb = abs(across - jag - max(run - 0.4, 0.0) * 0.8 - (valueNoise(vec2(run * 6.0, own * 30.0)) - 0.5) * 0.3) + step(run, 0.4);
    float thin = 0.008 + 0.014 * valueNoise(vec2(run * 2.0, own * 20.0)), soften = fwidth(p.x) + fwidth(p.y);
    float crack = smoothstep(thin + soften, thin * 0.3, min(vein, limb * 1.4)) * step(0.55, hash21(slabAt + 77.0)) * near;
    // Tyres of lorries turning in from the street.
    float tread = smoothstep(0.62, 0.85, valueNoise(vec2(p.x * 1.9 + 4.0 * broad, p.y * 0.07))) + smoothstep(0.66, 0.88, valueNoise(vec2(p.x * 0.07, p.y * 1.9 + 4.0 * broad)));
    // Oil dripped where engines stood: a dark heart and a wide pale halo.
    vec2 g = floor(p / 7.0), heart = (g + 0.2 + 0.6 * vec2(hash21(g + 5.0), hash21(g + 11.0))) * 7.0;
    float size = mix(0.3, 1.5, hash21(g + 23.0)), off = length(p - heart) + 0.9 * (soft - 0.5) + 0.3 * (fine - 0.5), here = step(0.52, hash21(g + 31.0));
    float oil = here * (0.75 * smoothstep(size * 0.6, size * 0.2, off) + 0.3 * smoothstep(size * 1.5, size * 0.5, off));
    // Yellow lines round the yard and bays along it, half rubbed off.
    float along = local.x > local.y ? local.y : local.x;
    float mark = smoothstep(0.075, 0.05, abs(d - 31.4)) + smoothstep(0.075, 0.05, abs(mod(along, 4.5) - 2.25)) * step(27.0, d) * step(d, 31.4) * step(along, 25.0);
    yard = mix(yard, vec3(0.62, 0.42, 0.07) * (0.7 + 0.4 * soft), min(mark, 1.0) * smoothstep(0.30, 0.62, wear) * 0.85);
    yard *= 1.0 - 0.34 * clamp(tread, 0.0, 1.0) * wear;
    yard *= (1.0 - 0.72 * max(seam, crack)) * (1.0 - 0.8 * min(oil, 1.0));
    slick = min(oil, 1.0);
  }

  if (organic < 0.5 && homes < 0.5 && freight < 0.5) {
    // A plaza of granite slabs in running bond, between bands of darker stone.
    vec2 bay = abs(fract(p / 7.2) - 0.5) * 7.2, w = fwidth(p) + 0.004;
    float edge = max(bay.x, bay.y), belt = smoothstep(3.2 - w.x, 3.2 + w.x, edge), near = clamp(1.0 - w.x * 7.0, 0.0, 1.0);
    vec2 size = mix(vec2(1.2, 0.6), vec2(0.4), step(3.2, edge)), q = p / size;
    q.x += 0.5 * mod(floor(q.y), 2.0) * (1.0 - step(3.2, edge));
    vec2 id = floor(q), rim = (0.5 - abs(fract(q) - 0.5)) * size;
    float own = hash21(id + 17.0), soft_ = max(w.x, w.y), gap = smoothstep(0.010 + 0.6 * soft_, 0.004, min(rim.x, rim.y)) * min(1.0, 0.016 / (0.008 + 0.7 * soft_)) * near;
    // Crystals: each slab is cut from another part of the block.
    vec3 fleck = texture(walkColor, p * 1.9 + own * 7.0).rgb, coarse = texture(walkColor, p * 0.55 + own * 3.0).rgb;
    float speck = (valueNoise(p * 160.0) - 0.5) * clamp(1.0 - w.x * 120.0, 0.0, 1.0);
    float grey = dot(fleck, vec3(0.6)) + dot(coarse, vec3(0.5));
    vec3 pale = mix(vec3(0.40, 0.375, 0.345), vec3(0.325, 0.30, 0.29), own), dark = mix(vec3(0.23, 0.22, 0.23), vec3(0.30, 0.24, 0.22), own);
    yard = mix(pale, dark, belt) * (0.62 + 0.42 * grey) * (0.86 + 0.24 * own) * (1.0 + 0.55 * speck) * tint;
    // Feet, rain and time.
    yard *= 1.0 - 0.26 * smoothstep(0.42, 0.8, broad * 0.5 + soft * 0.35 + fine * 0.15);
    yard *= 1.0 - 0.62 * gap;
    yd = vec3(texture(walkDetail, p * 1.9 + own * 7.0).xy, mix(0.62, 0.38, belt) + 0.12 * own - 0.1 * speck);
    yd.xy = mix(vec2(0.5), yd.xy, 0.55) + (vec2(own, fract(own * 7.0)) - 0.5) * 0.03;
  }

  float isWalk = smoothstep(32.95, 33.0, d), isKerb = smoothstep(36.66, 36.7, d);
  vec3 c = mix(yard, walk, isWalk);
  vec3 det = mix(yd, wd, isWalk);
  vec2 bump = (det.xy * 2.0 - 1.0) * mix(mix(0.6, 1.0, organic), 0.8, isWalk) + j.yz * 0.5 * isWalk * (1.0 - isKerb);
  c = mix(c, vec3(0.36, 0.35, 0.33) * (0.7 + 0.5 * soft), isKerb);
  // Dirt gathers where the slabs meet the yard and at the foot of the kerb.
  c *= 1.0 - 0.3 * smoothstep(0.35, 0.0, abs(d - 33.0)) * (0.5 + 0.5 * fine);
  if (n.y < 0.5) c *= 0.55 + 0.45 * smoothstep(0.0, 0.15, s.worldPosition.y);
  // Rain darkens stone more than grass and leaves a film on it.
  float film = soak * mix(1.0 - 0.75 * organic, 1.0, isWalk);
  c *= 1.0 - 0.42 * film;
  s.albedo = c;
  s.metallic = 0.0;
  s.roughness = clamp(mix(mix(det.z * (1.0 - 0.45 * slick * (1.0 - isWalk)), 0.8, isKerb), 0.16 + 0.25 * fine, film * 0.85), 0.1, 1.0);
  if (n.y > 0.5) s.normal = normalize(vec3(bump.x, 1.1, bump.y));
  s.emissive = vec3(0.0);
  if (night > 0.0) s.emissive = c * (lampLight(s.worldPosition, n) + (n.y > 0.5 ? shopLight(s.worldPosition.xz) : vec3(0.0))) * night;
}
