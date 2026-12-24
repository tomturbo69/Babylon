import { Effect } from '@babylonjs/core/Materials/effect'
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder'
import type { Scene } from '@babylonjs/core/scene'

const SIZE = 2000
Effect.ShadersStore.studioGridVertexShader = `
precision highp float;
attribute vec3 position;
uniform mat4 viewProjection;
uniform vec3 eye;
varying vec3 vWorld;
void main() { vWorld = vec3(position.x + eye.x, 0., position.z + eye.z); gl_Position = viewProjection * vec4(vWorld, 1.); }`
Effect.ShadersStore.studioGridFragmentShader = `
precision highp float;
uniform vec3 eye;
varying vec3 vWorld;
float lines(vec2 p, float cell) {
  vec2 q = p / cell, w = fwidth(q);
  vec2 g = abs(fract(q - .5) - .5) / max(w, vec2(1e-6));
  return (1. - min(min(g.x, g.y), 1.)) * (1. - smoothstep(.25, .6, max(w.x, w.y)));
}
void main() {
  float d = distance(eye, vWorld);
  float level = max(0., log2(max(abs(eye.y), 1.) / 8.) / log2(10.));
  float cell = pow(10., floor(level)), blend = fract(level);
  float a = max(lines(vWorld.xz, cell) * .28 * (1. - blend), lines(vWorld.xz, cell * 10.) * .5);
  vec3 color = vec3(.48, .53, .6);
  vec2 axis = abs(vWorld.xz) / max(fwidth(vWorld.xz), vec2(1e-6));
  if (axis.y < 1.) { color = vec3(.85, .3, .3); a = .8; }
  else if (axis.x < 1.) { color = vec3(.3, .5, .95); a = .8; }
  a *= 1. - smoothstep(30., 160., d / max(cell, 1.));
  if (a < .01) discard;
  gl_FragColor = vec4(color, a);
}`

/** Reference grid on y = 0 that follows the camera and changes scale with height. */
export function createGrid(scene: Scene): Mesh {
  const material = new ShaderMaterial('__editorGrid', scene, 'studioGrid',
    { attributes: ['position'], uniforms: ['viewProjection', 'eye'], needAlphaBlending: true })
  material.backFaceCulling = false
  material.disableDepthWrite = true
  const mesh = CreateGround('__editorGrid', { width: SIZE, height: SIZE }, scene)
  mesh.material = material
  mesh.isPickable = false
  mesh.alwaysSelectAsActiveMesh = true
  mesh.doNotSerialize = true
  mesh.onBeforeRenderObservable.add(() => {
    const eye = scene.activeCamera?.globalPosition
    if (eye) material.setVector3('eye', eye)
  })
  return mesh
}
