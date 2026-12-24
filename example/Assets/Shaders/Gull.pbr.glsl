// @name Gulls
// Wing beats of a flock. uv.x tells the birds apart, uv.y is the distance from the body.

void vertex(inout Vertex v) {
  float t = time * (0.9 + 0.25 * v.uv.x) + v.uv.x * 40.0;
  // A few beats, then a glide with the wings held in a shallow V.
  float beat = smoothstep(0.1, 0.4, sin(t * 0.7)), angle = mix(0.16, sin(t * 9.0) * 0.75, beat);
  v.position.y += v.uv.y * angle + 0.35 * v.uv.y * v.uv.y * (1.0 - beat) * -0.6 - beat * sin(t * 9.0) * 0.03 + sin(t * 0.6) * 0.5;
}
void surface(inout Surface s) {
  s.roughness = 0.8;
  s.metallic = 0.0;
}
