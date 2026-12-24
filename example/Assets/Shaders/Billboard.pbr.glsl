// @name Billboard
// One advertisement from the atlas on the broad faces of a box, floodlit by night. Emissive red is the amount of night.
// @texture atlas "Advertisements, 2 across and 4 down"
// @uniform float cell = 0.0 "Which one"

void surface(inout Surface s) {
  float night = clamp(s.emissive.r, 0.0, 1.0);
  s.emissive = vec3(0.0);
  s.metallic = 0.0;
  s.roughness = 0.7;
  vec3 n = s.normal, side = cross(n, vec3(0.0, 1.0, 0.0));
  // Whichever way round the texture coordinates of the box run.
  float across = dot(s.worldPosition, side), up = s.worldPosition.y;
  vec2 ga = vec2(dFdx(across), dFdy(across)), gu = vec2(dFdx(up), dFdy(up));
  vec2 du = vec2(dFdx(s.uv.x), dFdy(s.uv.x)), dv = vec2(dFdx(s.uv.y), dFdy(s.uv.y));
  bool turned = abs(dot(normalize(du + 1e-9), normalize(ga + 1e-9))) < abs(dot(normalize(dv + 1e-9), normalize(ga + 1e-9)));
  vec2 q = turned ? s.uv.yx : s.uv;
  if (dot(turned ? dv : du, ga) < 0.0) q.x = 1.0 - q.x;
  if (dot(turned ? du : dv, gu) < 0.0) q.y = 1.0 - q.y;
  q = clamp(q, 0.002, 0.998);
  float row = floor(cell / 2.0), column = cell - row * 2.0;
  vec2 at = vec2((column + q.x) / 2.0, 1.0 - (row + 1.0 - q.y) / 4.0);
  vec3 c = textureGrad(atlas, at, vec2(dFdx(q.x), dFdx(q.y)) / vec2(2.0, 4.0), vec2(dFdy(q.x), dFdy(q.y)) / vec2(2.0, 4.0)).rgb;
  if (abs(n.y) > 0.5 || max(fwidth(s.uv.x), fwidth(s.uv.y)) > 40.0) { s.albedo = vec3(0.12); return; }
  s.albedo = c * 0.85;
  // Four lamps on arms below the sheet.
  float beam = 0.45 + 0.55 * pow(0.5 + 0.5 * cos((q.x * 4.0 - 0.5) * 6.2832), 1.5) * (1.0 - 0.6 * q.y);
  s.emissive = c * vec3(1.0, 0.9, 0.74) * beam * (1.1 - 0.55 * q.y) * night;
}
