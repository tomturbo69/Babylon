// @name Steel
// Painted girders by the sea, in the colours of the model: flanges with rivets, and rust in patches where water stands.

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
  bool flat_ = n.y > 0.7;
  vec2 q = flat_ ? p.xz : vec2(n.x > n.z ? p.z : p.x, p.y);
  float patches = grain(q * 1.3) * 0.5 + grain(q * 4.1) * 0.3 + grain(q * 13.0) * 0.2, specks = grain(q * 38.0);
  // Paint that was once glossy: a little paler here and there, never striped, or it would look like wood.
  float bleach = 0.04 + 0.16 * grain(q * 0.45) + (flat_ && s.normal.y > 0.0 ? 0.12 : 0.0);
  vec3 c = mix(s.albedo, vec3(dot(s.albedo, vec3(0.3, 0.6, 0.1))) * 1.1 + 0.08, bleach);
  c *= 0.86 + 0.2 * patches - 0.28 * smoothstep(1.4, 0.1, p.y);
  // Flanges bolted together every few metres: a dark gap, rivets on both sides, and the rust that starts there.
  float to = abs(fract(q.y / 3.1) - 0.5) * 3.1, seam = flat_ ? 0.0 : smoothstep(1.55 - 0.03, 1.55 - 0.012, to);
  float rivet = flat_ ? 0.0 : smoothstep(0.034, 0.024, length(vec2((fract(q.x / 0.16) - 0.5) * 0.16, to - 1.43)));
  float wet = max(flat_ ? 0.35 : smoothstep(1.0, 1.55, to), smoothstep(0.9, 0.1, p.y));
  float rust = smoothstep(0.60, 0.68, patches * 0.86 + 0.20 * wet + 0.10 * (specks - 0.5));
  // A brown stain runs out below each patch.
  float stain = smoothstep(0.48, 0.66, patches * 0.86 + 0.20 * wet) * 0.35;
  c = mix(c, c * vec3(0.62, 0.42, 0.30), stain);
  c = mix(c, mix(vec3(0.075, 0.026, 0.012), vec3(0.24, 0.085, 0.026), specks), rust * 0.95);
  c *= 1.0 - 0.7 * seam;
  c *= 1.0 + 0.25 * rivet;
  s.albedo = c;
  s.metallic = 0.0;
  s.roughness = mix(0.42 + 0.2 * patches, 0.93, rust);
}
