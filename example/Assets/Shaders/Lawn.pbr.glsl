// @name Lawn
// Blades of grass around the camera, planted by Lawn.ts. They take the colour of the lawn below them, so the noise is that of Block.pbr.glsl.
// uv.y is the height within a blade. The material's emissive red is the amount of night, set by DayNight.ts.
// @texture yardColor "Grass"
// @uniform color tint = #b2c78e "Tint"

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

void vertex(inout Vertex v) {
  float bend = v.uv.y * v.uv.y;
  v.position.x += bend * (sin(time * 1.7 + v.uv.x * 6.0) * 0.012 + sin(time * 4.3 + v.uv.x * 17.0) * 0.005);
  v.position.z += bend * sin(time * 1.3 + v.uv.x * 9.0) * 0.01;
}
void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0), soak = clamp(s.emissive.g, 0.0, 1.0), h = s.uv.y;
  vec2 p = s.worldPosition.xz;
  vec2 local = abs(mod(p + 315.0, 90.0) - 45.0);
  float d = max(local.x, local.y), away = 1.0 / gl_FragCoord.w;
  float broad = valueNoise(p * 0.11), soft = valueNoise(p * 0.9), fine = valueNoise(p * 5.0);
  float burnt = smoothstep(0.52, 0.78, valueNoise(p * 0.19 + 31.0) * 0.7 + soft * 0.3);
  float bare = smoothstep(0.62, 0.8, valueNoise(p * 0.55 + 12.0) * 0.55 + soft * 0.2 + 0.4 * smoothstep(3.0, 0.0, abs(d - 33.0)));
  // Shorter where feet have been, and shorter with the distance until nothing is left.
  if (h > 1.0 - bare * 1.3 || h > (20.5 - away) / 9.0) discard;
  vec2 a = p / 1.7, b = vec2(p.y, -p.x) / 4.59;
  vec3 c = mix(textureLod(yardColor, a, 4.0).rgb, textureLod(yardColor, b, 4.0).rgb, smoothstep(0.3, 0.7, valueNoise(p * 0.33))) * tint;
  c *= mix(vec3(0.62, 0.8, 0.5), vec3(1.2, 1.12, 0.8), broad) * (0.75 + 0.5 * fine);
  c = mix(c, dot(c, vec3(0.4, 0.5, 0.1)) * vec3(1.45, 1.18, 0.62), burnt * 0.65);
  c *= mix(0.45, 1.45, h) * (0.8 + 0.4 * fract(s.uv.x * 7.31)) * (1.0 - 0.2 * soak);
  s.albedo = c;
  s.metallic = 0.0;
  s.roughness = mix(0.75, 0.4, soak);
  // Lit like the ground, so that the lawn does not sparkle.
  s.normal = normalize(vec3(0.0, 1.0, 0.0) + s.normal * 0.25);
  s.emissive = c * lampLight(s.worldPosition, vec3(0.0, 1.0, 0.0)) * night;
}
