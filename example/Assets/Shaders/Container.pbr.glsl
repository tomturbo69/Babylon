// @name Container
// Painted corrugated steel after years at sea: bleached, dirty, rusting from the edges. The model's texture coordinates run once
// along each long side and up from 0 to 1; on the other faces x is below 0.
// @uniform float line = 0.0 "Shipping line, 0 to 5"
// @texture lettering "Names and numbers, 6 rows"

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float grain(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

void surface(inout Surface s) {
  vec3 p = s.worldPosition, n = abs(s.normal);
  bool top = n.y > 0.7, side = s.uv.x >= 0.0;
  vec2 q = top ? p.xz : vec2(n.x > n.z ? p.z : p.x, p.y);
  float h = clamp(s.uv.y, 0.0, 1.0), own = floor(p.y / 2.6) * 7.0;
  // Names stand across the middle of the side, numbers in its upper corner.
  vec2 name = (s.uv - vec2(0.09, 0.36)) / vec2(0.56, 0.42), number = (s.uv - vec2(0.76, 0.66)) / vec2(0.21, 0.26);
  bool inName = side && all(greaterThan(name, vec2(0.0))) && all(lessThan(name, vec2(1.0)));
  bool inNumber = side && all(greaterThan(number, vec2(0.0))) && all(lessThan(number, vec2(1.0)));
  vec2 at = inName ? vec2(name.x * 0.72, name.y) : vec2(0.745 + number.x * 0.25, number.y);
  vec2 dx = dFdx(s.uv) * vec2(1.2, 0.4), dy = dFdy(s.uv) * vec2(1.2, 0.4);
  float ink = inName || inNumber ? textureGrad(lettering, vec2(at.x, (5.0 - line + at.y) / 6.0), dx, dy).r : 0.0;

  // The sun takes the colour out of the paint, unevenly.
  float bleach = 0.12 + 0.30 * grain(q * vec2(0.35, 0.8) + own) + (top ? 0.18 : 0.0);
  vec3 paint = mix(s.albedo, vec3(dot(s.albedo, vec3(0.3, 0.6, 0.1))) * 1.15 + 0.10, bleach);
  paint = mix(paint, vec3(0.78, 0.77, 0.72), ink * (0.72 + 0.2 * grain(q * 9.0)));
  // Water runs down the ribs and carries dirt; more of it gathers at the bottom.
  float run = grain(vec2(q.x * 7.0, q.y * 0.55) + own), fine = grain(vec2(q.x * 31.0, q.y * 2.3) + own), spots = grain(q * 13.0) * 0.6 + grain(q * 37.0) * 0.4;
  paint *= top ? 0.72 + 0.4 * grain(q * 2.1) : 1.0 - 0.42 * smoothstep(0.35, 0.9, run * 0.6 + fine * 0.4) - 0.28 * smoothstep(0.30, 0.0, h);
  // Rust starts at the seams above and below and wherever something hit the paint.
  float edge = top ? 0.12 : max(smoothstep(0.80, 1.0, h), smoothstep(0.17, 0.0, h));
  float rust = smoothstep(0.60, 0.78, spots * 0.42 + run * 0.32 + edge * 0.34 + 0.10 * grain(q * 0.7 + 3.0));
  rust = max(rust, 0.75 * smoothstep(0.72, 0.86, run) * smoothstep(0.35, 0.95, h) * smoothstep(0.3, 0.7, fine));
  vec3 iron = mix(vec3(0.095, 0.030, 0.012), vec3(0.30, 0.105, 0.030), grain(q * 21.0));
  s.albedo = mix(paint, iron, rust * 0.92);
  s.metallic = 0.0;
  s.roughness = mix(0.52 + 0.25 * run, 0.93, rust);
}
