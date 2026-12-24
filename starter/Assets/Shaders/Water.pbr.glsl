// @name Water
// Animated waves for flat, upward-facing surfaces.
// @uniform color shallow = #2dd4bf "Shallow"
// @uniform color deep = #0c4a6e "Deep"
// @uniform float waveScale = 1.2 [0.1, 8] "Wave scale"
// @uniform float waveHeight = 0.35 [0, 1.5] "Wave height"
// @uniform float waveSpeed = 1.0 [0, 5] "Wave speed"
// @uniform vec2 flow = 0.15, 0.08 "Flow"

// xy = slope, z = height of four summed directional waves.
vec3 waterWaves(vec2 p, float t) {
  vec3 sum = vec3(0.0);
  float amplitude = 0.5;
  float frequency = 1.0;
  vec2 direction = vec2(0.8, 0.6);
  for (int i = 0; i < 4; i++) {
    float phase = dot(p, direction) * frequency + t * (1.0 + float(i) * 0.35);
    sum.xy += direction * cos(phase) * amplitude * frequency;
    sum.z += sin(phase) * amplitude;
    direction = vec2(direction.x * 0.36 - direction.y * 0.93, direction.x * 0.93 + direction.y * 0.36);
    amplitude *= 0.5;
    frequency *= 1.9;
  }
  return sum;
}

void surface(inout Surface s) {
  vec2 p = (s.worldPosition.xz + flow * time) * waveScale;
  vec3 waves = waterWaves(p, time * waveSpeed);
  s.normal = normalize(vec3(-waves.x * waveHeight, 1.0, -waves.y * waveHeight));
  float fresnel = pow(1.0 - clamp(dot(s.normal, s.viewDirection), 0.0, 1.0), 3.0);
  s.albedo = mix(deep, shallow, clamp(waves.z * 0.35 + 0.35, 0.0, 1.0));
  s.metallic = 0.0;
  s.roughness = 0.08;
  s.alpha = clamp(s.alpha + fresnel * 0.4, 0.0, 1.0);
}
