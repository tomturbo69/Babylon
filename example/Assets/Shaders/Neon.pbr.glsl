// @name Neon sign
// One cell of the sign atlas on the broad faces of a box, whichever way round its texture coordinates run.
// @texture atlas "Signs, 4 across and 8 down"
// @uniform float cell = 0.0 "Which sign"

void surface(inout Surface s) {
  vec3 n = s.normal, side = cross(n, vec3(0.0, 1.0, 0.0));
  float across = dot(s.worldPosition, side), up = s.worldPosition.y;
  vec2 ga = vec2(dFdx(across), dFdy(across)), gu = vec2(dFdx(up), dFdy(up));
  vec2 du = vec2(dFdx(s.uv.x), dFdy(s.uv.x)), dv = vec2(dFdx(s.uv.y), dFdy(s.uv.y));
  bool turned = abs(dot(normalize(du + 1e-9), normalize(ga + 1e-9))) < abs(dot(normalize(dv + 1e-9), normalize(ga + 1e-9)));
  vec2 q = turned ? s.uv.yx : s.uv;
  if (dot(turned ? dv : du, ga) < 0.0) q.x = 1.0 - q.x;
  if (dot(turned ? du : dv, gu) < 0.0) q.y = 1.0 - q.y;
  q = clamp(q, 0.004, 0.996);
  float row = floor(cell / 4.0), column = cell - row * 4.0;
  vec2 at = vec2((column + q.x) / 4.0, 1.0 - (row + 1.0 - q.y) / 8.0);
  vec3 c = textureGrad(atlas, at, vec2(dFdx(q.x), dFdx(q.y)) / vec2(4.0, 8.0), vec2(dFdy(q.x), dFdy(q.y)) / vec2(4.0, 8.0)).rgb;
  bool thin = abs(n.y) > 0.5 || max(fwidth(s.uv.x), fwidth(s.uv.y)) > 40.0;
  float buzz = 0.94 + 0.06 * sin(time * 47.0 + cell * 5.0) * step(0.985, fract(sin(floor(time * 3.0) + cell * 12.9) * 43758.5));
  s.albedo = vec3(0.03);
  s.emissive = thin ? vec3(0.0) : c * c * 2.6 * buzz;
  s.roughness = 0.35;
  s.metallic = 0.0;
}
