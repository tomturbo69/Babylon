// @name Neon sign
// Signs from an atlas. The texture coordinates pick the sign; they are below 0 on the narrow faces.
// @texture atlas "Signs, 4 across and 8 down"

void surface(inout Surface s) {
  bool thin = s.uv.x < 0.0;
  vec3 c = texture(atlas, s.uv).rgb;
  float cell = floor(s.uv.x * 4.0) + 4.0 * floor((1.0 - s.uv.y) * 8.0);
  float buzz = 0.94 + 0.06 * sin(time * 47.0 + cell * 5.0) * step(0.985, fract(sin(floor(time * 3.0) + cell * 12.9) * 43758.5));
  s.albedo = vec3(0.03);
  s.emissive = thin ? vec3(0.0) : c * c * 2.6 * buzz;
  s.roughness = 0.35;
  s.metallic = 0.0;
}
