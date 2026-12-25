// @name Building facade
// Windows with rooms behind them, shop fronts and roofs from the world position, so one box is a whole building.
// The material's emissive red is the amount of night, set by DayNight.ts; lit windows depend on it.
// @texture plasterColor "Plaster"
// @texture plasterDetail "Plaster normal and roughness"
// @uniform color wall = #c8b8a0 "Wall"
// @uniform color trim = #7d7468 "Trim"
// @uniform color glass = #26384a "Glass"
// @uniform float bay = 3.2 [1.5, 8] "Window spacing"
// @uniform float storey = 3.5 [2.5, 6] "Storey height"
// @uniform float fill = 0.55 [0.2, 0.96] "Window size"
// @uniform float bands = 0.0 [0, 1] "Coloured bands"
// @uniform bool shops = true "Shop fronts"
// @uniform bool mirror = false "Mirrored curtain wall"
// @uniform bool corrugated = false "Corrugated metal with roller doors"
// @uniform bool bricks = false "Brickwork"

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

// A skin of mirrored panes from the first floor to the roof, with a strip of darker panes in front of every ceiling.
void curtainWall(inout Surface s, vec3 p, vec3 n, vec3 tangent, float u, float y, float night) {
  vec2 size = vec2(bay * 0.62, storey), at = vec2(u, y - 4.2) / size, cell = floor(at), q = fract(at) - 0.5;
  vec2 w = max(fwidth(vec2(u, y)) / size, vec2(0.002));
  float blur = clamp(max(w.x, w.y) * 1.6 - 0.25, 0.0, 1.0);
  float rnd = cellNoise(vec3(cell, floor(dot(p, n) * 0.37) + 3.0));
  float bars = max(1.0 - inBand(q.x, 0.5 - 0.028 / size.x, w.x), 1.0 - inBand(q.y, 0.5 - 0.03 / size.y, w.y));
  float strip = smoothstep(0.24 - w.y, 0.24 + w.y, q.y);
  bars = max(bars, inBand(q.y - 0.24, 0.02 / size.y, w.y));
  // A column in the body colour every few panes keeps the wall from being one sheet.
  float column = inBand(fract(at.x / 6.0) * 6.0 - 3.0, 0.16, w.x);

  vec2 tilt = (vec2(rnd, fract(rnd * 23.0)) - 0.5) * 0.030 + 0.006 * vec2(sin(q.x * 3.1 + rnd * 6.0), cos(q.y * 3.1));
  vec3 bent = normalize(n + (tangent * tilt.x + vec3(0.0, tilt.y, 0.0)) * (1.0 - blur * 0.7));
  // The houses across the street stand in the lower part of the reflection. The sky above comes from the environment.
  vec3 back = reflect(-s.viewDirection, bent);
  float way = atan(back.x, back.z) * 7.0, rise = back.y / max(length(back.xz), 0.05);
  float roof = (0.10 + 0.5 * hash21(vec2(floor(way), 3.0)) - 0.12 * step(0.7, fract(way * 2.0))) * clamp(1.25 - p.y / 75.0, 0.15, 1.0);
  float town = smoothstep(0.012, -0.012, rise - roof);
  float panes = step(0.42, fract(way * 9.0)) * step(0.45, fract(rise * 26.0));
  vec3 across = mix(vec3(0.34, 0.31, 0.29), vec3(0.50, 0.44, 0.38), hash21(vec2(floor(way), 8.0))) * (1.0 - 0.45 * panes * (1.0 - blur));

  vec3 tone = glass * mix(1.0, 0.62, strip) * (0.92 + 0.16 * rnd);
  s.albedo = mix(tone, tone * across, town);
  s.metallic = 0.92;
  s.roughness = 0.05 + 0.05 * strip;
  s.normal = bent;
  float metal = clamp(max(bars * (1.0 - blur * 0.8), column), 0.0, 1.0);
  s.albedo = mix(s.albedo, column > 0.5 ? wall : trim, metal);
  s.metallic = mix(s.metallic, 0.35, metal);
  s.roughness = mix(s.roughness, 0.45, metal);

  // By night the offices show: whole floors with their lights on, some rooms dark.
  float lit = step(0.45, hash21(vec2(cell.y, floor(cell.x / 5.0) + floor(dot(n, vec3(3.0, 0.0, 7.0)) + 0.5)))) * step(0.22, rnd);
  vec3 ray = -s.viewDirection, into = vec3(dot(ray, tangent), ray.y, -dot(ray, n));
  vec3 inside = blur > 0.98 ? vec3(0.4) : mix(room(q * size, into, size * 0.5, 5.0, 0.2 + 0.2 * rnd), vec3(0.4), blur);
  vec3 bulb = mix(vec3(1.0, 0.78, 0.5), vec3(0.8, 0.95, 1.0), step(0.55, hash21(vec2(cell.y, 5.0))));
  s.emissive = inside * bulb * mix(vec3(1.0), glass * 1.6, 0.45) * mix(lit, 0.42, blur) * (1.0 - strip) * (1.0 - metal) * night * 1.1;
}

void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0);
  vec3 p = s.worldPosition, n = s.normal;
  s.emissive = vec3(0.0);
  s.metallic = 0.0;
  if (n.y > 0.5) {
    vec3 d = texture(plasterDetail, p.xz / 3.0).rgb;
    s.albedo = vec3(0.34, 0.33, 0.31) * texture(plasterColor, p.xz / 3.0).r * 1.4 * (0.6 + 0.6 * valueNoise(p.xz * 0.4));
    s.roughness = 0.95;
    s.normal = normalize(vec3(d.x * 2.0 - 1.0, 1.0, d.y * 2.0 - 1.0));
    return;
  }
  bool alongZ = abs(n.x) > 0.5;
  vec3 tangent = alongZ ? vec3(0, 0, 1) : vec3(1, 0, 0);
  float u = alongZ ? p.z : p.x, side = alongZ ? p.x : p.z;
  float y = p.y - 0.15;
  bool ground = shops && y < 4.2;
  if (mirror && !ground) { curtainWall(s, p, n, tangent, u, y, night); return; }
  vec2 cellSize = ground ? vec2(5.5, 4.2) : vec2(bay, storey);
  vec2 at = vec2(u, ground ? y : (shops ? y - 4.2 : y)) / cellSize;
  vec2 cell = floor(at), q = fract(at) - 0.5;
  vec2 w = max(fwidth(vec2(u, y)) / cellSize, vec2(0.002));
  // Far away the pattern melts into its average instead of flickering.
  float blur = clamp(max(w.x, w.y) * 1.6 - 0.25, 0.0, 1.0);
  vec2 halfPane = ground ? vec2(0.45, 0.37) : vec2(fill * 0.5, mix(0.30, 0.45, fill));
  vec2 c0 = q + vec2(0.0, ground ? 0.03 : 0.02);
  float opening = inBand(c0.x, halfPane.x, w.x) * inBand(c0.y, halfPane.y, w.y);
  vec2 frame = vec2(0.055) / cellSize;
  float inner = inBand(c0.x, halfPane.x - frame.x, w.x) * inBand(c0.y, halfPane.y - frame.y, w.y);
  float bars = max(inBand(c0.x, frame.x * 0.45, w.x), ground ? 0.0 : inBand(c0.y - halfPane.y * 0.25, frame.y * 0.45, w.y));
  float pane = inner * (1.0 - bars);
  float rnd = cellNoise(vec3(cell, floor(side - dot(n, alongZ ? vec3(1, 0, 0) : vec3(0, 0, 1)) * 0.37) + 7.0));

  // Stucco: scanned grain, sun-bleached at the top, streaks under the sills, grime near the pavement.
  vec2 st = vec2(u, p.y) / 2.4;
  vec3 det = texture(plasterDetail, st).rgb;
  float grain = texture(plasterColor, st).r * 1.38, large = texture(plasterColor, st * 0.17).r * 1.38;
  vec3 paint = mix(wall, trim, bands * step(0.5, fract(cell.y * 0.5)) * 0.75);
  float streak = smoothstep(0.35, 0.95, valueNoise(vec2(u * 3.1, p.y * 0.16))) * smoothstep(-0.05, -0.5, c0.y);
  vec3 wallColor = paint * grain * mix(0.8, 1.08, large) * (1.0 - 0.28 * streak);
  wallColor *= mix(vec3(0.55, 0.52, 0.48), vec3(1.0), smoothstep(0.0, 1.6, y + 0.5 * valueNoise(vec2(u * 0.8, 3.0))));
  // Warehouses: corrugated sheets, two metres high and four wide, screwed on over the years, and a roller door in every other bay.
  float gate = 0.0, rusty = 0.0;
  vec2 ribs = vec2(0.0);
  if (corrugated) {
    float near = clamp(1.4 - fwidth(u) * 11.0, 0.0, 1.0), phase = u / 0.22 * 6.2832, level = p.y / 2.05;
    float other = hash21(vec2(floor(u / 4.0 + 0.5 * step(0.5, fract(level * 0.5))), floor(level) + side * 0.1));
    float dirt = valueNoise(vec2(u * 5.0, p.y * 0.4)) * 0.6 + valueNoise(vec2(u * 19.0, p.y * 1.7)) * 0.4;
    float patches = valueNoise(vec2(u, p.y) * 1.1) * 0.5 + valueNoise(vec2(u, p.y) * 4.3) * 0.3 + valueNoise(vec2(u, p.y) * 15.0) * 0.2;
    float lap = smoothstep(0.03, 0.0, fract(level) * 2.05) * near;
    wallColor = paint * (0.86 + 0.24 * other) * mix(1.0, 0.80 + 0.22 * sin(phase), near) * (1.0 - 0.35 * smoothstep(0.4, 0.95, dirt)) * (1.0 - 0.5 * lap);
    ribs = vec2(0.75 * cos(phase) * near, -0.4 * lap);
    rusty = smoothstep(0.60, 0.70, patches * 0.82 + 0.20 * smoothstep(0.5, 0.0, fract(level) * 2.05) + 0.22 * smoothstep(1.3, 0.0, y) + 0.10 * (other - 0.5));
    vec2 g = vec2(q.x * cellSize.x, y);
    if (bay > 5.0 && cell.y < 0.5 && hash21(vec2(cell.x, floor(side * 0.09) + 5.0)) > 0.45 && abs(g.x) < 2.35 && g.y < 4.75) {
      gate = 1.0;
      opening = pane = 0.0;
      float slat = fract(g.y / 0.115), rim = max(abs(g.x) - 2.15, g.y - 4.55);
      wallColor = mix(vec3(0.52, 0.53, 0.52), trim, 0.35) * (0.72 + 0.35 * mix(0.5, slat, near)) * (0.75 + 0.35 * patches) * (1.0 - 0.3 * smoothstep(0.4, 0.95, dirt));
      wallColor *= 1.0 - 0.5 * smoothstep(1.0, 0.0, g.y) * dirt;
      ribs = vec2(0.0, (slat - 0.5) * 0.9 * near);
      rusty *= 0.6;
      if (rim > 0.0) {
        // Black and yellow on the posts, as far up as lorries reach.
        vec3 stripes = mix(vec3(0.02), vec3(0.62, 0.42, 0.04), step(0.5, fract((g.x + g.y) / 0.42)));
        wallColor = g.y < 2.4 ? stripes * (0.6 + 0.5 * patches) : trim * 0.7;
        ribs = vec2(0.0);
      }
    }
    wallColor = mix(wallColor, mix(vec3(0.080, 0.028, 0.012), vec3(0.26, 0.095, 0.030), valueNoise(vec2(u, p.y) * 31.0)), rusty * 0.9);
  }
  // Bricks in a running bond. Seen from far away they and their mortar melt into one colour, the same on average.
  if (bricks && !ground) {
    vec2 b = vec2(u / 0.225, p.y / 0.075);
    b.x += 0.5 * mod(floor(b.y), 2.0);
    vec2 bw = fwidth(vec2(u / 0.225, p.y / 0.075)), f = abs(fract(b) - 0.5);
    float near = clamp(1.5 - 1.6 * max(bw.x, bw.y), 0.0, 1.0);
    vec2 edge = smoothstep(vec2(0.478, 0.434) - bw * 0.7, vec2(0.484, 0.452) + bw * 0.7, f);
    float mortar = max(edge.x, edge.y), one = hash21(floor(b) + floor(side) * 7.0), burnt = step(0.90, fract(one * 7.3));
    vec3 fired = paint * mix(vec3(0.72, 0.66, 0.64), vec3(1.22, 1.12, 1.04), one) * (1.0 - 0.45 * burnt);
    vec3 laid = mix(fired * (0.8 + 0.3 * grain), vec3(0.47, 0.44, 0.40) * grain, mortar);
    // Soot and rain have worked on it for sixty years.
    float age = mix(0.74, 1.08, large) * (1.0 - 0.34 * streak) * mix(0.84, 1.08, valueNoise(vec2(u * 0.35, p.y * 0.22)));
    wallColor = mix(mix(paint * 0.93, vec3(0.42, 0.39, 0.36), 0.16), laid, near) * age;
    ribs = near * vec2(-sign(fract(b.x) - 0.5) * edge.x, -sign(fract(b.y) - 0.5) * edge.y) * -0.5;
    // Stone over each window.
    float lintel = inBand(c0.x, halfPane.x + 0.05, w.x) * inBand(c0.y - halfPane.y - 0.035, 0.035, w.y);
    wallColor = mix(wallColor, vec3(0.60, 0.56, 0.49) * grain * age, lintel);
    ribs *= 1.0 - lintel;
  }
  // The sill and the shade the window head throws give the opening its depth.
  float sill = inBand(c0.x, halfPane.x + 0.03, w.x) * inBand(c0.y + halfPane.y + 0.02, 0.018, w.y) * (1.0 - blur) * (1.0 - gate);
  wallColor = mix(wallColor, trim * 1.15, sill * (ground ? 0.0 : 1.0));
  // Shops: a painted board above the window with a chrome edge, tiles below it and a door in every other window.
  float shop = hash21(vec2(floor(cell.x * 0.5), floor(side * 0.09) + 11.0)), wood = 0.0;
  if (ground) {
    float board = smoothstep(0.375 - w.y, 0.375 + w.y, q.y);
    float tiles = (1.0 - smoothstep(-0.40 - w.y, -0.40 + w.y, q.y)) * (1.0 - blur);
    vec2 tile = vec2(u, y) / 0.15, tw = fwidth(tile);
    float joint = max(smoothstep(0.44 - tw.x, 0.5, abs(fract(tile.x) - 0.5)), smoothstep(0.44 - tw.y, 0.5, abs(fract(tile.y) - 0.5))) * clamp(1.0 - tw.x, 0.0, 1.0);
    wallColor = mix(trim * grain, gaudy(shop) * mix(0.75, 1.0, grain * 0.7), board);
    wallColor = mix(wallColor, mix(gaudy(shop + 0.33) * 0.6, vec3(0.5), joint * 0.6), tiles);
    wallColor = mix(wallColor, vec3(0.75), inBand(q.y - 0.385, 0.006, w.y) * (1.0 - blur));
    float door = step(0.5, fract(cell.x * 0.5 + 0.25)) * (1.0 - blur), dx = q.x * cellSize.x - 1.55;
    wood = door * inBand(abs(dx) - 0.55, 0.05, w.x * cellSize.x);
    wood = max(wood, door * step(abs(dx), 0.55) * max(step(q.y, -0.33), inBand(q.y + 0.02, 0.012, w.y)));
    pane *= 1.0 - wood;
  }
  vec3 frameColor = ground ? vec3(0.30, 0.29, 0.28) : mix(vec3(0.62, 0.60, 0.56), trim, 0.25);

  vec3 ray = -s.viewDirection;
  vec3 into = vec3(dot(ray, tangent), ray.y, -dot(ray, n));
  vec3 inside = blur > 0.98 ? vec3(0.35) : mix(room(q * cellSize, into, cellSize * 0.5, ground ? 7.0 : 4.5, rnd), vec3(0.35), blur);
  float shown = 0.0;
  if (ground && blur < 0.98) {
    vec4 goods = display(q * cellSize, into, cellSize * 0.5, rnd, max(w.x * cellSize.x, w.y * cellSize.y));
    shown = goods.a * (1.0 - blur);
    inside = mix(inside, goods.rgb, shown);
  }
  // Curtains and blinds behind some of the panes.
  float drawn = step(0.62, fract(rnd * 13.0)) * (ground ? 0.0 : 1.0);
  float cover = drawn * step(1.0 - 1.5 * fract(rnd * 5.0), abs(c0.x) / halfPane.x + 0.35);
  float folds = 0.75 + 0.25 * sin(u * 34.0);
  vec3 cloth = mix(vec3(0.72, 0.66, 0.55), wall, 0.35) * mix(folds, 0.85, blur);
  inside = mix(inside, cloth, cover);

  float shade = 1.0 - 0.75 * smoothstep(halfPane.y - 0.10, halfPane.y, c0.y) * opening * (1.0 - blur);
  // Shops keep their lights on by day; upstairs only what the sky lets in, and the curtains right behind the glass.
  vec3 dayPane = glass * (ground ? 0.12 : 0.22) + inside * (ground ? mix(0.42, 0.70, shown) : mix(0.15, 0.42, cover));
  s.albedo = mix(wallColor, mix(frameColor, dayPane, mix(pane, 0.85, blur)), opening) * mix(1.0, shade, opening);
  float isGlass = opening * mix(pane, 0.85, blur);
  s.roughness = mix(corrugated ? 0.48 + 0.45 * rusty : clamp(det.z, 0.6, 1.0), 0.04, isGlass);
  s.metallic = 0.0;
  // No two panes hang quite straight, which breaks up what they reflect.
  vec2 tilt = (vec2(rnd, fract(rnd * 23.0)) - 0.5) * 0.035 + 0.004 * vec2(sin(u * 2.1 + rnd * 9.0), cos(p.y * 1.7));
  vec2 bump = mix(corrugated || bricks && !ground ? ribs : (det.xy * 2.0 - 1.0) * 0.55, tilt, isGlass) * (1.0 - blur * 0.8);
  bump.y += (inBand(c0.y - halfPane.y, 0.012, w.y) - inBand(c0.y + halfPane.y, 0.012, w.y)) * 0.6 * opening * (1.0 - blur);
  s.normal = normalize(n + tangent * bump.x + vec3(0.0, bump.y, 0.0));
  // Glass mirrors more of the sky than plain paint would; metallic with a bright tint does that.
  s.metallic = isGlass * (ground ? 0.2 : 0.4);

  float lit = step(ground ? 0.2 : 0.58, fract(rnd * 3.7));
  vec3 bulb = mix(vec3(1.0, 0.60, 0.26), vec3(0.72, 0.86, 1.0), step(0.84, fract(rnd * 17.0)));
  if (ground) bulb = mix(vec3(1.0, 0.42, 0.62), vec3(0.45, 0.85, 1.0), fract(rnd * 9.0));
  s.emissive = inside * bulb * mix(lit, 0.42, blur) * isGlass * night * (ground ? 1.75 : 1.5) * (0.4 + 0.8 * fract(rnd * 31.0));
  // By day the lamps in the shops still count in the shade.
  if (ground) s.emissive += inside * vec3(1.0, 0.88, 0.72) * isGlass * (1.0 - night) * mix(0.26, 0.20, shown);
  s.emissive += s.albedo * lampLight(p, n) * night * (1.0 - isGlass);
}
