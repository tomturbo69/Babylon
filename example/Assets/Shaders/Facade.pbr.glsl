// @name Bangkok facades
// Every wall, roof and fitting of the town. Texture coordinates say what it is: u = 256 * style + bays, v = 256 * seed + storeys, see tools/bangkok/buildings.py.
// The colour of the vertices is the paint. The material's emissive red is the amount of night, set by DayNight.ts.
// @texture plasterColor "Plaster"
// @texture plasterDetail "Plaster normal and roughness"
// @texture lampMap "Light of the street lamps"
// @texture townHeight "Displacement of asphalt, paving, plaster and gravel"
// @texture townShade "Occlusion of asphalt, paving, plaster and gravel"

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
float cellNoise(vec3 p) {
  p = fract(floor(p + 0.5) * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float inBand(float v, float half_, float w) { return 1.0 - smoothstep(half_ - w, half_ + w, abs(v)); }
// What is seen of a room of the given half size behind the window, by following the view through a box.
vec3 room(vec2 at, vec3 ray, vec2 size, float deep, float rnd) {
  vec3 r = vec3(abs(ray.x) < 1e-3 ? 1e-3 : ray.x, abs(ray.y) < 1e-3 ? 1e-3 : ray.y, max(ray.z, 1e-3));
  vec2 t2 = (sign(r.xy) * size - at) / r.xy;
  float tz = deep / r.z, t = min(min(t2.x, t2.y), tz);
  vec3 hit = vec3(at, 0.0) + r * t;
  vec3 paint = mix(vec3(0.78, 0.68, 0.55), mix(vec3(0.75, 0.45, 0.42), vec3(0.42, 0.60, 0.62), step(0.5, fract(rnd * 7.0))), step(0.45, fract(rnd * 3.0)));
  vec3 c = paint;
  if (t == t2.y) c = r.y < 0.0 ? vec3(0.26, 0.16, 0.10) : vec3(0.82);
  else if (t == tz) {
    // Furniture as dark shapes against the back wall, and a picture.
    float low = step(hit.y, -size.y * (0.15 + 0.4 * fract(rnd * 11.0))) * step(abs(hit.x - size.x * (rnd - 0.5)), size.x * 0.6);
    float picture = step(abs(hit.x + size.x * 0.4), 0.45) * step(abs(hit.y - 0.3), 0.35);
    c = mix(mix(c, vec3(0.13, 0.09, 0.07), low), vec3(0.2, 0.3, 0.4), picture);
  }
  // Light from the ceiling and shadow in the corners.
  return c * (0.45 + 0.55 * smoothstep(-size.y, size.y, hit.y)) * mix(1.0, 0.45, hit.z / deep);
}

// Light of all street lamps and shop windows, worked out once by tools/bangkok/town.py. One picture covers the whole town.
vec3 townLight(vec2 p) {
  vec2 at = (p - vec2(-2050.0, -930.0)) / vec2(4040.0, 2020.0);
  // Outside the picture lie the suburbs, a little darker.
  if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) return vec3(0.42, 0.27, 0.13) * (0.35 + 0.4 * valueNoise(p * 0.06));
  vec3 c = texture(lampMap, at).rgb;
  return c * c * 11.0;
}
// Bright paints of the shops and their goods.
vec3 gaudy(float k) {
  k = fract(k) * 6.0;
  return k < 1.0 ? vec3(0.86, 0.22, 0.38) : k < 2.0 ? vec3(0.10, 0.50, 0.52) : k < 3.0 ? vec3(0.90, 0.80, 0.62) : k < 4.0 ? vec3(0.92, 0.50, 0.20) : k < 5.0 ? vec3(0.16, 0.22, 0.48) : vec3(0.88, 0.62, 0.70);
}
// What stands right behind a shop window: dressed dummies, shelves full of goods or posters. The alpha says where something is.
vec4 display(vec2 at, vec3 ray, vec2 size, float rnd, float w) {
  float far_ = 0.75 / max(ray.z, 0.15);
  vec2 h = at + ray.xy * far_;
  float soft = clamp(w * 1.5, 0.008, 0.2), base = -1.30;
  if (abs(h.x) > size.x - 0.1) return vec4(0.0);
  if (h.y < base) return vec4(vec3(0.62, 0.58, 0.52) * (0.7 + 0.3 * smoothstep(base - 0.5, base, h.y)), 1.0);
  float kind = fract(rnd * 19.0);
  if (kind < 0.42) {
    // Dummies on the plinth, each in its own colours.
    float step_ = 1.15, k = floor(h.x / step_), x = (fract(h.x / step_) - 0.5) * step_, y = h.y - base, own = hash21(vec2(k, rnd * 40.0));
    if (own < 0.18) return vec4(0.0);
    bool dress = own > 0.55;
    // Half the width of the figure: hips, waist, chest and sloping shoulders, and a skirt that widens downwards.
    float body = mix(0.135, 0.105, smoothstep(0.86, 1.06, y));
    body = mix(body, 0.165, smoothstep(1.06, 1.34, y));
    body *= 1.0 - 0.75 * smoothstep(1.36, 1.47, y);
    if (dress) body += 0.10 * smoothstep(0.95, 0.45, y);
    float legs = dress ? step(0.45, y) : mix(1.0, step(0.022, abs(x)), step(y, 0.82));
    if (!dress && y < 0.82) body = mix(0.085, 0.135, y / 0.82);
    float inside_ = 1.0 - smoothstep(body - soft, body + soft, abs(x)), bare = dress ? 0.036 : 0.0;
    float cloth = inside_ * step(y, 1.45) * step(0.04, y) * legs;
    float lean = abs(x) - 0.205 - 0.05 * smoothstep(1.35, 0.8, y);
    float arm = (1.0 - smoothstep(0.030, 0.030 + soft, abs(lean))) * step(0.74, y) * step(y, 1.40);
    float head = 1.0 - smoothstep(0.074, 0.074 + soft, length(vec2(x, (y - 1.63) * 0.74)));
    float skin = max(max(head, step(abs(x), 0.034) * step(1.40, y) * step(y, 1.6)), max(arm, bare > 0.0 ? step(abs(abs(x) - 0.055), bare) * step(0.04, y) * step(y, 0.5) : 0.0));
    vec3 c = y > 0.98 || dress ? gaudy(own * 7.0) : gaudy(own * 7.0 + 0.45) * 0.55;
    // A belt, folds and the round of the body.
    c *= 1.0 - 0.45 * inBand(y - 0.98, 0.018, 0.01);
    c *= 0.86 + 0.14 * sin(x * 70.0 + sin(y * 9.0)) * step(y, 0.95);
    c *= 0.38 + 0.52 * cos(clamp(x / body, -1.0, 1.0) * 1.45 - 0.35);
    vec3 plaster = vec3(0.50, 0.41, 0.33) * (0.62 + 0.38 * cos(clamp(x / 0.075, -1.4, 1.4) - 0.4));
    if (arm > cloth && y > 1.12) plaster = c;
    return cloth > 0.02 ? vec4(c, cloth) : vec4(plaster, skin);
  }
  if (kind < 0.80) {
    // Shelves in front of a panel. Every bay of 1.3 m holds one sort of goods: record sleeves, bottles or boxes.
    float y = h.y - base, shelf = floor(y / 0.62), v = fract(y / 0.62) * 0.62, bay_ = floor(h.x / 1.3), bx = h.x - bay_ * 1.3;
    if (shelf > 2.5) return vec4(0.0);
    float sort = hash21(vec2(bay_ + 5.0, shelf * 0.5 + rnd * 60.0)), far = clamp(soft * 5.0 - 0.3, 0.0, 0.8);
    // The lamp sits above: each board shades what is right below it, and goods shade the panel behind them.
    float under = mix(0.42, 1.0, smoothstep(0.585, 0.30, v)), post = smoothstep(0.022 + soft, 0.022, min(bx, 1.3 - bx));
    if (v > 0.585) return vec4(vec3(0.62, 0.55, 0.46) * (0.75 + 0.35 * smoothstep(0.585, 0.62, v)), 1.0);
    vec3 back = mix(vec3(0.34, 0.27, 0.22), vec3(0.42, 0.40, 0.38), step(0.5, fract(rnd * 23.0))) * under;
    back *= 1.0 - 0.08 * step(0.5, fract(h.x * 6.0)) * (1.0 - far);
    back = mix(back, vec3(0.50, 0.44, 0.37) * under, post);
    float wide = sort < 0.36 ? 0.325 : sort < 0.68 ? 0.108 : 0.1625 + 0.0542 * step(0.84, sort), k = floor(bx / wide), x = bx - (k + 0.5) * wide;
    float own = hash21(vec2(k + bay_ * 17.0, shelf + rnd * 60.0)), own2 = fract(own * 57.0), thing = 0.0;
    vec3 c = gaudy(own * 13.0);
    if (sort < 0.36) {
      // Sleeves lean against the panel; the art is a sun, stripes or a portrait-like blot, with a line of lettering.
      vec2 q = vec2(x, v - 0.165);
      thing = (1.0 - smoothstep(0.148, 0.148 + soft, abs(q.x))) * (1.0 - smoothstep(0.150, 0.150 + soft, abs(q.y)));
      vec3 second = gaudy(own * 13.0 + 0.37 + 0.3 * own2);
      float art = own2 < 0.34 ? 1.0 - smoothstep(0.075, 0.075 + soft, length(q - vec2(0.0, 0.02))) : own2 < 0.67 ? smoothstep(0.45, 0.55, fract((q.x + q.y) * 11.0)) : 1.0 - smoothstep(0.05, 0.05 + soft, length(q * vec2(1.0, 0.72) - vec2(0.02, 0.01)));
      c = mix(mix(c, c * 0.45, smoothstep(0.12, -0.15, q.y)), second, art * 0.9);
      c = mix(c, vec3(0.92, 0.88, 0.80), inBand(q.y - 0.118, 0.011, soft) * step(abs(q.x), 0.05 + 0.08 * own) * (1.0 - far));
      c *= 0.82 + 0.25 * smoothstep(-0.15, 0.15, q.y);
    } else if (sort < 0.68) {
      // Bottles: shoulders, a neck, a cap, a paper label and the glare of the lamp along one side.
      float tall = 0.27 + 0.10 * fract(own * 7.0 + sort * 3.0), r = mix(0.041, 0.014, smoothstep(tall * 0.60, tall * 0.76, v));
      thing = (1.0 - smoothstep(r, r + soft * 0.6, abs(x))) * step(v, tall) * step(0.07, own);
      vec3 liquor = own2 < 0.3 ? vec3(0.05, 0.16, 0.07) : own2 < 0.6 ? vec3(0.42, 0.17, 0.035) : own2 < 0.8 ? vec3(0.50, 0.52, 0.50) : vec3(0.30, 0.04, 0.05);
      float round_ = cos(clamp(x / r, -1.0, 1.0) * 1.4);
      c = liquor * (0.45 + 0.75 * round_);
      float label = inBand(v - tall * 0.30, tall * 0.15, soft);
      c = mix(c, mix(vec3(0.80, 0.75, 0.62), gaudy(own * 5.0), step(abs(v - tall * 0.30), tall * 0.05)) * (0.35 + 0.65 * round_), label);
      c = mix(c, gaudy(own * 9.0) * (0.4 + 0.6 * round_), step(tall * 0.91, v));
      c += vec3(0.55) * (1.0 - smoothstep(0.0025, 0.006 + soft * 0.4, abs(x + r * 0.45))) * (1.0 - label) * (1.0 - far);
    } else {
      // Boxes show their front and, off to the side, one flank.
      float tall = 0.17 + 0.26 * fract(own * 7.0), half_ = wide * (0.36 + 0.10 * own2), turn = clamp(-ray.x / max(ray.z, 0.3), -0.8, 0.8) * 0.05, front = 1.0 - smoothstep(half_, half_ + soft, abs(x));
      float flank = step(abs(x - sign(turn) * half_), abs(turn)) * step(0.0, (x - sign(turn) * half_) * turn);
      thing = max(front, flank) * step(v, tall) * step(0.09, own);
      float line = v / tall;
      c = mix(c, vec3(0.90, 0.86, 0.78), step(0.62, line) * step(line, 0.84) * step(abs(x), half_ * 0.8) * step(0.35, own2));
      c = mix(c, gaudy(own * 13.0 + 0.4), max(step(line, 0.16), (1.0 - smoothstep(0.0, soft, length(vec2(x, v - tall * 0.40)) - 0.032)) * step(own2, 0.6)));
      c = mix(c, vec3(0.10, 0.09, 0.12), inBand(line - 0.73, 0.03, soft * 4.0) * step(abs(x), half_ * 0.55) * step(0.35, own2) * (1.0 - far));
      c *= mix(0.42, 0.85 + 0.2 * line, front);
    }
    // A soft shadow on the panel around whatever stands in front of it.
    back *= 1.0 - 0.35 * smoothstep(0.34, 0.05, v);
    c = mix(c, vec3(0.42, 0.36, 0.33), far * 0.8) * mix(0.62, 1.0, under);
    return vec4(mix(back, c, thing * (1.0 - post)), 1.0);
  }
  // Posters on a board.
  float k = floor(h.x / 1.3), own = hash21(vec2(k, rnd * 90.0));
  vec2 q = vec2((fract(h.x / 1.3) - 0.5) * 1.3, h.y + 0.25);
  float sheet = (1.0 - smoothstep(0.48, 0.48 + soft, abs(q.x))) * (1.0 - smoothstep(0.70, 0.70 + soft, abs(q.y)));
  float seedling = fract(own * 41.0), rise = q.y - 0.12, wash = smoothstep(-0.5, 0.6, q.y);
  vec3 c = mix(gaudy(own * 5.0), gaudy(own * 5.0 + 0.4), wash);
  if (seedling < 0.5) {
    // A sun sinking in bands behind the sea, and a palm in front of it.
    c = mix(vec3(0.95, 0.42, 0.24), vec3(0.24, 0.10, 0.40), smoothstep(-0.25, 0.65, q.y));
    float sun = 1.0 - smoothstep(0.25, 0.25 + soft, length(vec2(q.x, rise)));
    sun *= step(0.30 * clamp(0.6 - rise * 4.0, 0.0, 1.0), fract(rise * 16.0));
    c = mix(c, mix(vec3(1.0, 0.36, 0.42), vec3(1.0, 0.84, 0.36), smoothstep(-0.2, 0.25, rise)), sun);
    c = mix(c, vec3(0.05, 0.20, 0.32) + vec3(0.7, 0.35, 0.2) * step(0.82, fract(q.y * 23.0)) * step(abs(q.x), 0.22), step(q.y, -0.10));
    vec2 t = q - vec2(-0.20 + 0.10 * (q.y + 0.1) * (q.y + 0.1), 0.24);
    float leaf = atan(t.y, t.x), frond = 0.20 * (0.45 + 0.55 * abs(sin(leaf * 3.5 + own * 6.0))) * (1.0 - 0.35 * smoothstep(0.0, -1.5, leaf));
    float palm = max(1.0 - smoothstep(frond, frond + soft, length(t)), (1.0 - smoothstep(0.012, 0.012 + soft, abs(t.x))) * step(t.y, 0.0) * step(-0.42, q.y));
    c = mix(c, vec3(0.03, 0.02, 0.06), palm);
  } else if (seedling < 0.8) {
    // Slanting stripes and a big disc, as every record company printed them.
    c = mix(vec3(0.92, 0.86, 0.72), gaudy(own * 5.0 + floor(clamp((q.x + q.y * 0.6) * 9.0, -3.0, 3.0)) * 0.17), step(abs(q.x + q.y * 0.6), 0.33));
    c = mix(c, vec3(0.06, 0.06, 0.08), 1.0 - smoothstep(0.19, 0.19 + soft, length(q - vec2(0.05, 0.16))));
    c = mix(c, gaudy(own * 9.0), 1.0 - smoothstep(0.06, 0.06 + soft, length(q - vec2(0.05, 0.16))));
  } else c = mix(c, vec3(0.95, 0.88, 0.55), 1.0 - smoothstep(0.24, 0.24 + soft, length(q - vec2(0.0, 0.18))));
  // Lettering of different lengths, and the white edge of the paper.
  float row_ = floor(q.y * 9.0), word = 0.18 + 0.2 * hash21(vec2(row_, own * 30.0));
  c = mix(c, seedling < 0.5 ? vec3(0.96, 0.90, 0.78) : vec3(0.08, 0.07, 0.12), step(q.y, -0.44) * step(-0.64, q.y) * step(abs(q.x), word) * step(0.35, fract(q.y * 9.0)) * (0.35 + 0.65 * step(0.25, fract(q.x * 13.0 + row_ * 0.3))));
  c = mix(c, vec3(0.90, 0.87, 0.80), max(step(0.455, abs(q.x)), step(0.675, abs(q.y))));
  return vec4(c, sheet);
}


vec2 sizeOf(int k) {
  return k == 0 ? vec2(4.0, 3.4) : k == 1 ? vec2(3.6, 3.1) : k == 2 ? vec2(3.3, 3.6) : k == 3 ? vec2(1.5, 4.0) : k == 4 ? vec2(3.8, 3.1) : k == 5 ? vec2(3.6, 3.3) : k == 6 ? vec2(8.0, 5.0) : k == 7 ? vec2(3.6, 3.6) : k == 8 ? vec2(7.5, 3.0) : k == 9 ? vec2(4.2, 3.3) : k == 10 ? vec2(3.4, 7.0) : vec2(1.5, 4.0);
}
float box2(vec2 q, vec2 half_, vec2 w) { return inBand(q.x, half_.x, w.x) * inBand(q.y, half_.y, w.y); }
// The town that stands in the panes: roofs against the sky.
vec4 across(vec3 back, float y, float blur) {
  float way = atan(back.x, back.z) * 7.0, rise = back.y / max(length(back.xz), 0.05);
  float roof = (0.08 + 0.55 * hash21(vec2(floor(way), 3.0)) - 0.12 * step(0.7, fract(way * 2.0))) * clamp(1.2 - y / 110.0, 0.12, 1.0);
  float panes = step(0.42, fract(way * 9.0)) * step(0.45, fract(rise * 26.0));
  vec3 c = mix(vec3(0.36, 0.33, 0.31), vec3(0.55, 0.50, 0.44), hash21(vec2(floor(way), 8.0))) * (1.0 - 0.45 * panes * (1.0 - blur));
  // Haze takes the edge off the roofs the higher the pane is, for then they are far away.
  float soft = mix(0.012, 0.10, clamp(y / 90.0, 0.0, 1.0)), town = smoothstep(soft, -soft, rise - roof);
  return vec4(mix(vec3(1.0), mix(c * 1.5, vec3(0.86, 0.90, 0.94), clamp(y / 160.0, 0.0, 0.6)), town), town);
}
void fitting(inout Surface s, int style, float u, float v, float seed, float night, float dither) {
  vec3 p = s.worldPosition, n = s.normal, tint = s.albedo;
  float far_ = length(fwidth(p));
  if (style == 15) {
    vec3 d = texture(plasterDetail, p.xz / 3.0).rgb;
    float dirt = valueNoise(p.xz * 0.23) * 0.6 + valueNoise(p.xz * 1.7) * 0.4;
    s.albedo = tint * texture(plasterColor, p.xz / 3.0).r * 1.35 * mix(0.55, 1.1, dirt);
    s.roughness = d.z; s.occlusion = texture(townShade, p.xz / 3.0).b;
    s.normal = normalize(vec3(d.x * 2.0 - 1.0, 1.4, d.y * 2.0 - 1.0));
  } else if (style == 16) {
    // Rows of tiles, each a little lower at its foot.
    vec2 t = vec2(u / 0.24, v / 0.30); t.x += 0.5 * mod(floor(t.y), 2.0);
    float near = clamp(1.3 - fwidth(t.y) * 1.6, 0.0, 1.0), one = hash21(floor(t));
    s.albedo = tint * mix(1.0, 0.75 + 0.4 * one, near) * mix(1.0, 0.45 + 0.55 * smoothstep(0.0, 0.22, fract(t.y)), near) * (0.75 + 0.4 * valueNoise(vec2(u, v) * 0.6));
    s.roughness = 0.55 + 0.2 * one;
    s.normal = normalize(n + vec3(0.0, (fract(t.y) - 0.5) * 0.5 * near, 0.0));
  } else if (style == 17) {
    float near = clamp(1.4 - fwidth(u) * 8.0, 0.0, 1.0), rib = sin(u * 6.2832 / 0.2), lap = step(0.97, fract(v / 2.4)) * near;
    float rust = smoothstep(0.52, 0.78, valueNoise(vec2(u * 0.9, v * 0.35)) * 0.7 + valueNoise(vec2(u * 6.0, v * 1.3)) * 0.35);
    vec3 c = tint * mix(1.0, 0.8 + 0.25 * rib, near) * (0.8 + 0.3 * hash21(vec2(floor(u / 0.9), floor(v / 2.4)))) * (1.0 - 0.4 * lap);
    s.albedo = mix(c, vec3(0.24, 0.095, 0.035) * (0.6 + 0.8 * valueNoise(vec2(u, v) * 9.0)), rust);
    s.metallic = 0.35 * (1.0 - rust); s.roughness = mix(0.42, 0.9, rust);
    s.normal = normalize(n + vec3(cos(u * 6.2832 / 0.2) * 0.35 * near, 0.0, 0.0));
  } else if (style == 19) {
    // Outdoor units: slats on the upright faces, a grille with the fan behind it.
    float slat = abs(n.y) < 0.5 ? smoothstep(0.3, 0.6, abs(fract(p.y / 0.045) - 0.5) * 2.0) : 1.0;
    s.albedo = tint * mix(0.35 + 0.65 * slat, 0.72, clamp(far_ * 30.0 - 0.2, 0.0, 1.0)) * (0.72 + 0.3 * valueNoise(p.xz * 3.0 + p.y * 2.0));
    s.roughness = 0.6;
  } else if (style == 20) {
    float k = step(0.5, fract(u / 0.9));
    s.albedo = mix(tint, vec3(0.72, 0.70, 0.64), k * step(0.35, seed)) * (0.7 + 0.35 * valueNoise(p.xz * 1.6)) * (n.y < 0.0 ? 0.55 : 1.0);
    s.roughness = 0.88;
    s.emissive = s.albedo * night * 0.10;
  } else if (style == 21) { s.metallic = 0.85; s.roughness = 0.34 + 0.25 * valueNoise(p.xz * 3.0 + p.y); s.albedo = tint * 0.95;
  } else if (style == 25) { s.metallic = 0.12; s.roughness = 0.2; s.albedo = tint;
  } else if (style == 22) { s.emissive = tint * (0.25 + 2.6 * night); s.albedo = tint * 0.5; s.roughness = 0.4;
  } else if (style == 23) {
    // Iron bars. Far away only some of the pixels stay, as many as there is iron.
    vec2 g = vec2(u, v) / vec2(0.13, 0.62), w = fwidth(g);
    float bars = max(1.0 - smoothstep(0.07, 0.07 + w.x, abs(fract(g.x) - 0.5)), 1.0 - smoothstep(0.025, 0.025 + w.y, abs(fract(g.y) - 0.5)));
    float away = clamp(w.x * 2.2 - 0.3, 0.0, 1.0), some = mix(bars, 0.3, away);
    if (some < mix(0.5, 0.04 + 0.92 * dither, max(away, 0.35))) { s.roughness = -1.0; return; }
    s.albedo = tint * 0.55; s.metallic = 0.4; s.roughness = 0.55;
  } else if (style == 24) {
    float slat = abs(n.y) < 0.5 ? smoothstep(0.2, 0.7, fract(p.y / 0.22)) : 0.6;
    s.albedo = tint * (0.3 + 0.7 * slat); s.roughness = 0.6; s.metallic = 0.3;
  } else {
    float grain = texture(plasterColor, (abs(n.y) > 0.5 ? p.xz : vec2(p.x + p.z, p.y)) / 1.7).r * 1.35;
    s.albedo = tint * grain * (0.78 + 0.28 * valueNoise(vec2(p.x + p.z, p.y) * 0.9)); s.roughness = 0.85;
  }
}

void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0);
  vec3 p = s.worldPosition, n = s.normal, tint = s.albedo;
  s.emissive = vec3(0.0); s.metallic = 0.0;
  float sf = floor((s.uv.x + 8.0) / 256.0), seed = floor((s.uv.y + 8.0) / 256.0);
  int style = int(sf + 0.5);
  float u = s.uv.x - 256.0 * sf, v = s.uv.y - 256.0 * seed;
  // Street light on walls: strongest at the height of the lamps, taken a little in front of the wall.
  vec3 lamps = night > 0.01 ? townLight(p.xz + n.xz * 2.5) * exp(-max(p.y - 5.0, 0.0) * 0.16) * (abs(n.y) > 0.5 ? step(p.y, 6.0) : 0.55) * night : vec3(0.0);
  if (style == 14 && abs(n.y) > 0.8) style = 18;
  if (style > 14) { fitting(s, style, u, v, hash21(vec2(seed, floor(p.y))), night, fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))); if (s.roughness < 0.0) discard; s.emissive += s.albedo * lamps; return; }
  vec3 tangent = normalize(vec3(-n.z, 0.0, n.x));
  vec2 size = sizeOf(style), st = vec2(dot(p, tangent), p.y) / 2.6;
  // Displacement of the render, one step along the view.
  float near_ = clamp(1.0 - length(fwidth(st)) * 60.0, 0.0, 1.0);
  st -= vec2(dot(s.viewDirection, tangent), s.viewDirection.y) / max(dot(s.viewDirection, n), 0.3) * (1.0 - texture(townHeight, st).b) * 0.012 / 2.6 * near_;
  float grain = texture(plasterColor, st).r * 1.38, large = texture(plasterColor, st * 0.15 + seed * 0.13).r * 1.38;
  vec3 det = texture(plasterDetail, st).rgb; float open = mix(1.0, texture(townShade, st).b, near_);
  // Years of monsoon: black streaks from every ledge, mould under the roof, splashed mud at the foot.
  float along = dot(p, tangent), run = valueNoise(vec2(along * 2.7, p.y * 0.11 + seed)), age = fract(seed * 0.377);
  float black = smoothstep(0.45, 0.95, run * 0.75 + 0.35 * valueNoise(vec2(along * 11.0, p.y * 0.5))) * mix(0.22, 0.85, age);
  vec3 wallColor = tint * grain * mix(0.82, 1.08, large) * mix(vec3(1.0), vec3(0.34, 0.33, 0.30), black * 0.62);
  wallColor *= mix(vec3(0.58, 0.54, 0.48), vec3(1.0), smoothstep(0.0, 1.5, p.y + 0.5 * valueNoise(vec2(along * 0.8, 3.0))));
  s.roughness = clamp(det.z, 0.55, 1.0); s.occlusion = open;
  vec3 bumped = normalize(n + (tangent * (det.x * 2.0 - 1.0) + vec3(0.0, det.y * 2.0 - 1.0, 0.0)) * 0.55);
  if (style == 14) { s.albedo = wallColor; s.normal = bumped; s.emissive = s.albedo * lamps; return; }

  vec2 at = vec2(u, v), cell = floor(at), q = fract(at) - 0.5;
  bool ground = v < 1.0 && (style == 0 || (style > 1 && style < 7) || style == 11), shop = ground && mod(seed, 2.0) > 0.5;
  if (ground) size.y = style == 3 || style == 11 || style == 6 ? 5.7 : 4.1;
  vec2 w = max(fwidth(at), vec2(0.002));
  float blur = clamp(max(w.x, w.y) * 1.6 - 0.25, 0.0, 1.0), rnd = cellNoise(vec3(cell, seed * 3.0 + floor(n.x * 3.0 + 0.5) + 7.0)), rnd2 = fract(rnd * 37.7);
  vec3 ray = -s.viewDirection, into = vec3(dot(ray, tangent), ray.y, -dot(ray, n)), back = reflect(ray, n);
  float fluorescent = step(0.42, rnd2);
  vec3 bulb = mix(vec3(1.0, 0.72, 0.42), vec3(0.78, 0.96, 1.0), fluorescent);

  if (shop) {
    // Glass fronts with goods, open fronts with bright tubes, and roller shutters.
    float two = floor(cell.x / 2.0), kind = hash21(vec2(two, seed * 1.7 + 4.0)); bool grand = style != 0;
    float board = smoothstep(0.295 - w.y, 0.295 + w.y, q.y), shut = grand ? 0.0 : step(kind, 0.26);
    vec2 pane = vec2(grand ? 0.485 : 0.455, 0.385), c0 = q + vec2(0.0, 0.095);
    float inside = box2(c0, pane, w), frame = inside - box2(c0, pane - 0.05 / size, w); frame = max(frame, inside * inBand(q.x, 0.02 / size.x, w.x) * step(0.45, kind));
    vec3 c = wallColor * 0.9;
    if (shut > 0.5) {
      float slat = fract(p.y / 0.085), near = clamp(1.3 - fwidth(p.y) * 14.0, 0.0, 1.0);
      vec3 metal = mix(vec3(0.50, 0.52, 0.53), gaudy(kind * 23.0) * 0.8, 0.3 * step(0.13, kind));
      c = mix(c, metal * mix(0.85, 0.6 + 0.5 * slat, near) * (0.65 + 0.4 * valueNoise(p.xz + p.y * 1.3)), inside);
      s.metallic = 0.3 * inside; s.roughness = mix(0.9, 0.5, inside); s.albedo = c;
    } else {
      vec4 goods = display(vec2(q.x * size.x, (q.y + 0.095) * size.y - 0.1), into, vec2(size.x * 0.5, 2.0), fract(kind * 7.1), length(w * size));
      vec3 deep = room(vec2(q.x, q.y + 0.095) * size, into, vec2(size.x * 0.5, size.y * 0.42), 6.0, fract(kind * 5.3));
      vec3 seen = mix(mix(deep, goods.rgb, goods.a * step(0.3, kind)), vec3(0.5, 0.47, 0.42), blur);
      float glassy = step(0.4, kind) * inside * (1.0 - frame);
      s.albedo = mix(c, seen * 0.30, inside); s.albedo = mix(s.albedo, vec3(0.55, 0.56, 0.57), frame);
      s.roughness = mix(0.9, 0.06, glassy); s.metallic = 0.0;
      s.emissive = seen * mix(vec3(1.0, 0.86, 0.66), vec3(0.88, 0.98, 1.0), fluorescent) * inside * (1.0 - frame) * (0.16 + 1.35 * night * (0.5 + 0.5 * rnd));
      s.normal = glassy > 0.5 ? n : bumped;
    }
    s.albedo = mix(s.albedo, tint * 0.5 * grain, board * 0.6);
    s.emissive += s.albedo * lamps; return;
  }
  if (ground) {
    // The side nobody buys on: a door here, a barred window there.
    float door = step(rnd, 0.24) * box2(vec2(q.x, q.y + 0.24), vec2(0.13 * 4.0 / size.x, 0.26), w), hole = step(0.62, rnd) * box2(vec2(q.x, q.y - 0.02), vec2(0.2, 0.15), w);
    s.albedo = mix(mix(wallColor, vec3(0.22, 0.25, 0.27), door), vec3(0.04, 0.05, 0.055), hole);
    s.roughness = mix(0.9, 0.12, hole); s.normal = hole > 0.5 ? n : bumped;
    s.emissive = s.albedo * lamps + bulb * hole * night * step(0.8, rnd2) * 0.5; return;
  }
  if (style == 3 || style == 11) {
    // Curtain walls. Panes one and a half metres wide, a dark strip in front of every ceiling.
    float bars = max(1.0 - inBand(q.x, 0.5 - 0.03 / size.x, w.x), 1.0 - inBand(q.y, 0.5 - 0.035 / size.y, w.y)), strip = smoothstep(0.27 - w.y, 0.27 + w.y, q.y) * (style == 3 ? 1.0 : 0.6);
    vec2 tilt = (vec2(rnd, rnd2) - 0.5) * 0.022;
    vec3 bent = normalize(n + (tangent * tilt.x + vec3(0.0, tilt.y, 0.0)) * (1.0 - blur * 0.7)), view; vec4 mirror = across(reflect(ray, bent), p.y, blur); view = mirror.rgb;
    view = mix(view, vec3(dot(view, vec3(0.3, 0.6, 0.1))), 0.35);
    vec3 tone = tint * mix(1.0, 0.6, strip) * (0.9 + 0.2 * rnd);
    float metal = bars * (1.0 - blur * 0.75);
    s.albedo = mix(tone * view, tint * 0.5 + 0.12, metal); s.metallic = mix(0.92, 0.5, metal); s.roughness = mix(0.05 + 0.06 * strip, 0.42, metal); s.normal = bent;
    float lit = step(0.42, hash21(vec2(cell.y, floor(cell.x / 6.0) + seed))) * step(0.2, rnd);
    vec3 inside = blur > 0.98 ? vec3(0.4) : mix(room(q * size, into, size * 0.5, 6.0, 0.2 + 0.2 * rnd), vec3(0.4), blur);
    vec3 office = mix(vec3(1.0, 0.84, 0.62), vec3(0.84, 0.96, 1.0), step(0.4, hash21(vec2(cell.y, seed + 5.0))));
    s.emissive = inside * office * mix(lit, 0.40, blur) * (1.0 - strip) * (1.0 - metal) * night * 0.95;
    // The probe knows nothing but dark ground below the horizon; by day the town there is as bright as this one.
    s.emissive += tone * view * mirror.a * (1.0 - metal) * (1.0 - night) * 0.20;
    s.emissive += s.albedo * lamps * 0.3; return;
  }
  vec2 half_ = style == 0 ? vec2(0.37, 0.27) : style == 1 ? vec2(0.27, 0.22) : style == 2 ? vec2(0.47, 0.26) : style == 4 ? vec2(0.44, 0.40) : style == 5 ? vec2(0.36, 0.34) : style == 6 ? vec2(0.0) : style == 7 ? vec2(0.42, 0.30) : style == 8 ? vec2(0.47, 0.30) : style == 9 ? vec2(0.41, 0.38) : vec2(0.15, 0.34);
  // Not every wall of a shophouse has a window in each bay.
  if (style < 2 && rnd2 < 0.10) half_ *= 0.0;
  vec2 c0 = q - vec2(0.0, style == 8 ? 0.12 : style == 7 ? 0.08 : 0.0);
  float hole = box2(c0, half_, w) * step(0.01, half_.x), pane = box2(c0, half_ - 0.05 / size, w) * step(0.01, half_.x);
  float shade = inBand(c0.y - half_.y - 0.05, 0.05, w.y) * inBand(c0.x, half_.x + 0.04, w.x) * step(0.01, half_.x);
  vec3 c = wallColor;
  // Lines of the floors, columns between the bays.
  float ledge = 1.0 - inBand(q.y, 0.5 - 0.10 / size.y, w.y);
  if (style == 0 || style == 2 || style == 9 || style == 4) c = mix(c, c * (style == 9 ? 0.8 : 1.14), ledge * (1.0 - blur));
  c *= 1.0 - 0.45 * shade * (1.0 - blur);
  vec3 room_ = blur > 0.98 ? vec3(0.42) : mix(room(c0 * size, into, half_ * size, style == 4 ? 4.0 : 4.5, rnd), vec3(0.42), blur);
  float lit = step(style == 2 ? 0.55 : style == 5 ? 0.62 : 0.56, rnd2);
  if (style == 8 || style == 9 || (style == 7 && mod(seed, 4.0) < 2.0)) {
    // Open floors: a deep shadow, the slab above and a parapet in front.
    float depth_ = clamp((c0.y + half_.y) / (2.0 * half_.y), 0.0, 1.0);
    vec3 dark = tint * mix(0.20, 0.05, depth_) * (0.8 + 0.4 * rnd);
    if (style == 7) { float d = inBand(fract(q.x * 2.0) - 0.5, 0.14, w.x) * step(c0.y, half_.y * 0.55); dark = mix(tint * 0.34 * mix(1.0, 0.55, depth_), vec3(0.10, 0.12, 0.13), d); }
    s.albedo = mix(c, dark, hole); s.roughness = 0.92; s.normal = hole > 0.5 ? n : bumped;
    s.emissive = (style == 9 ? vec3(0.0) : vec3(0.75, 0.95, 0.9) * hole * smoothstep(0.4, 1.0, depth_) * night * 0.22 * step(0.3, rnd)) + s.albedo * lamps; return;
  }
  // Panes: sliding windows in aluminium, curtains, some tinted green or brown.
  float bars = max(inBand(fract((c0.x / max(half_.x, 0.01) * 0.5 + 0.5) * (style == 2 ? 3.0 : 2.0)) - 0.5, 0.5, 0.001) < 0.5 ? 1.0 : 0.0, inBand(abs(c0.x) - (style == 2 ? half_.x * 0.34 : 0.0), 0.022 / size.x, w.x));
  bars = max(bars, style == 4 || style == 5 ? 0.0 : inBand(c0.y - half_.y * 0.45, 0.02 / size.y, w.y)) * (1.0 - blur);
  vec3 glassTone = mix(vec3(0.10, 0.16, 0.17), mix(vec3(0.13, 0.17, 0.12), vec3(0.17, 0.13, 0.09), step(0.5, fract(seed * 0.21))), step(0.5, fract(seed * 0.13)));
  float curtain = step(0.35, rnd) * smoothstep(half_.x * (0.15 + 0.7 * rnd2), half_.x * (0.2 + 0.7 * rnd2), abs(c0.x));
  vec3 behind = mix(glassTone * (0.35 + 0.5 * room_), mix(vec3(0.42, 0.38, 0.32), vec3(0.30, 0.38, 0.42), rnd2) * 0.42, curtain * 0.8);
  c = mix(c, vec3(0.50, 0.51, 0.51), hole * (1.0 - pane)); c = mix(c, behind, pane); c = mix(c, vec3(0.50, 0.51, 0.51), pane * bars);
  float clear_ = pane * (1.0 - bars);
  // The balcony of a flat: a rail in front, and the slab above throws its shade.
  if (style == 4) {
    float rail = step(q.y, -0.16) * step(-0.44, q.y), post = inBand(fract(u * 14.0) - 0.5, 0.10, fwidth(u) * 14.0), solid_ = step(0.5, fract(seed * 0.29));
    float bar = rail * mix(max(post, inBand(q.y + 0.17, 0.012, w.y)), 1.0, max(solid_, 0.0)); bar = mix(bar, rail * mix(0.3, 1.0, solid_), clamp(fwidth(u) * 14.0 - 0.6, 0.0, 1.0));
    c *= mix(1.0, 0.52, hole * smoothstep(0.1, 0.42, q.y)); c = mix(c, solid_ > 0.5 ? wallColor * 1.05 : vec3(0.32), bar); clear_ *= 1.0 - bar;
  }
  if (style == 10) { float rim = hole - pane + box2(c0 - vec2(0.0, half_.y + 0.05), vec2(half_.x * 0.7, 0.05), w); c = mix(c, vec3(0.75, 0.48, 0.12), clamp(rim, 0.0, 1.0)); }
  if (style == 6) { float seam = max(1.0 - inBand(q.x, 0.497, w.x), 1.0 - inBand(fract(q.y * 3.0) - 0.5, 0.49, w.y * 3.0)) * (1.0 - blur); c = wallColor * (1.0 - 0.35 * seam); }
  s.albedo = c;
  s.roughness = mix(0.9, 0.07, clear_); s.normal = normalize(mix(bumped, n, clear_));
  s.metallic = 0.0;
  s.emissive = mix(room_, vec3(0.62, 0.55, 0.44), curtain * 0.7) * bulb * clear_ * mix(lit, 0.42, blur) * night * 0.85;
  s.emissive += s.albedo * lamps;
}
