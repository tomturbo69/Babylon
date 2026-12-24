// @name Towed banner
// Flutters more towards its loose end.
// @texture cloth "Lettering"

float flutter(float along) { return sin(along * 9.0 - time * 6.5) * 0.45 * along + sin(along * 23.0 - time * 13.0) * 0.10 * along; }
void vertex(inout Vertex v) {
  v.position.x += flutter(v.uv.x) * 2.0;
  v.position.y -= v.uv.x * v.uv.x * 0.8;
}
void surface(inout Surface s) {
  // The text runs from the aeroplane to the loose end on one side, and must not be mirrored on the other.
  vec2 uv = s.uv;
  vec3 c = texture(cloth, uv.y > 1.5 ? vec2(1.0 - uv.x, uv.y - 2.0) : uv).rgb;
  float fold = flutter(uv.x + 0.01) - flutter(uv.x - 0.01);
  s.albedo = c * (0.9 - 0.5 * clamp(fold, -0.5, 0.5));
  s.roughness = 0.9;
  s.metallic = 0.0;
  // Sunlight shines through the cloth.
  s.emissive = c * 0.06;
}
