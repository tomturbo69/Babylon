// @name Hologram
// @uniform color tint = #22d3ee "Tint"
// @uniform float scanDensity = 26.0 [1, 120] "Scan density"
// @uniform float scanSpeed = 1.5 [0, 10] "Scan speed"
// @uniform float rimPower = 2.2 [0.5, 8] "Rim power"
// @uniform float glow = 1.4 [0, 5] "Glow"
// @uniform float glitch = 0.05 [0, 0.5] "Glitch"

float holoHash(float n) { return fract(sin(n * 127.1) * 43758.5453); }

void vertex(inout Vertex v) {
  // A few times per second, shift a random horizontal slice sideways.
  float tick = floor(time * 9.0);
  float slice = floor(v.position.y * 7.0);
  float shifted = step(0.88, holoHash(tick + slice * 3.7));
  v.position.x += shifted * (holoHash(tick * 1.3 + slice) - 0.5) * 2.0 * glitch;
}

void surface(inout Surface s) {
  float facing = clamp(abs(dot(s.normal, s.viewDirection)), 0.0, 1.0);
  float rim = pow(1.0 - facing, rimPower);
  float scan = 0.5 + 0.5 * sin(s.worldPosition.y * scanDensity - time * scanSpeed * 6.2831853);
  float strength = rim + 0.15 + 0.35 * scan;
  s.albedo = vec3(0.0);
  s.metallic = 0.0;
  s.roughness = 1.0;
  s.emissive = tint * strength * glow;
  s.alpha *= clamp(strength, 0.05, 1.0);
}
