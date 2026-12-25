// @name Concrete wall
// Cast in panels: joints, the holes of the ties that held the forms, streaks where rain runs off the top, dirt at the foot.
// @texture plasterColor "Grain"
// @uniform float top = 3.0 [1, 12] "Height of the top edge"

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
  if (n.y > 0.5) { s.albedo *= 0.8 + 0.3 * grain(p.xz * 3.0); return; }
  vec2 q = vec2(n.x > n.z ? p.z : p.x, p.y);
  float cast_ = hash(vec2(floor(q.x / 2.6), 3.0)), fine = texture(plasterColor, q / 2.1).r * 1.38, large = texture(plasterColor, q * 0.11).r * 1.38;
  float w = max(fwidth(q.x), 0.002), close = clamp(1.3 - w * 12.0, 0.0, 1.0);
  float joint = 1.0 - smoothstep(0.012, 0.012 + w, abs(fract(q.x / 2.6 + 0.5) - 0.5) * 2.6);
  vec2 tie = vec2(abs(fract(q.x / 1.3) - 0.5) * 1.3, abs(fract((top - q.y) / 1.3) - 0.5) * 1.3);
  float hole = (1.0 - smoothstep(0.022, 0.022 + w, length(tie))) * close;
  float down = top - q.y, run = grain(vec2(q.x * 7.0, q.y * 0.25)) * 0.6 + grain(vec2(q.x * 23.0, q.y * 0.6)) * 0.4;
  float streak = smoothstep(0.42, 0.80, run) * exp(-max(down, 0.0) * 0.55);
  vec3 c = s.albedo * (0.86 + 0.2 * cast_) * mix(1.0, fine, 0.75) * mix(0.78, 1.1, large);
  c *= 1.0 - 0.55 * streak - 0.22 * exp(-max(down, 0.0) * 6.0);
  c = mix(c, c * vec3(0.62, 0.58, 0.48), smoothstep(0.9, 0.0, q.y - 0.5 * grain(vec2(q.x * 1.7, 1.0))));
  c *= (1.0 - 0.6 * joint) * (1.0 - 0.7 * hole);
  s.albedo = c;
  s.roughness = 0.93;
}
