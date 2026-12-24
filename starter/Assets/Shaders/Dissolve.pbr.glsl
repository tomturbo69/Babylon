// @name Dissolve
// @uniform float amount = 0.45 [0, 1] "Amount"
// @uniform bool animate = true "Animate"
// @uniform float speed = 0.6 [0, 4] "Speed"
// @uniform float noiseScale = 3.0 [0.5, 12] "Noise scale"
// @uniform float edgeWidth = 0.08 [0.005, 0.3] "Edge width"
// @uniform color edgeColor = #ff7a1a "Edge colour"
// @uniform float edgeGlow = 5.0 [0, 20] "Edge glow"

float dissolveHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float dissolveNoise(vec3 p) {
  vec3 cell = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(dissolveHash(cell), dissolveHash(cell + vec3(1, 0, 0)), f.x),
        mix(dissolveHash(cell + vec3(0, 1, 0)), dissolveHash(cell + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(dissolveHash(cell + vec3(0, 0, 1)), dissolveHash(cell + vec3(1, 0, 1)), f.x),
        mix(dissolveHash(cell + vec3(0, 1, 1)), dissolveHash(cell + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

void surface(inout Surface s) {
  vec3 p = s.worldPosition * noiseScale;
  float n = dissolveNoise(p) * 0.65 + dissolveNoise(p * 2.3) * 0.35;
  float threshold = animate ? amount * (0.5 + 0.5 * sin(time * speed)) : amount;
  if (n < threshold) discard;
  float edge = 1.0 - smoothstep(0.0, edgeWidth, n - threshold);
  // No glowing edge while nothing is dissolved.
  s.emissive += edgeColor * edge * edgeGlow * step(0.001, threshold);
}
