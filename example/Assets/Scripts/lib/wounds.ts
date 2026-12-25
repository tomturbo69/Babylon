import { MaterialPluginBase, Matrix, Mesh, PBRMaterial, Vector3, VertexBuffer, type AbstractMesh, type FloatArray, type UniformBuffer } from '@babylonjs/core'
import type { MaterialDefines, SubMesh } from '@babylonjs/core'

const MOST = 6
/** Per person: x, y, z on the body as it was modelled, in metres, and the radius; 0 = none. */
const bleeding = new WeakMap<AbstractMesh, Wounds>()
const NONE = new Float32Array(MOST * 4)
const treated = new WeakMap<PBRMaterial, PBRMaterial>()

/** Blood on skin and clothes. All copies of a person share one material; what differs is handed over with each mesh. */
class WoundPlugin extends MaterialPluginBase {
  constructor(material: PBRMaterial) {
    super(material, 'Wounds', 210, { WOUNDS: '0' }, false, false)
    this.doNotSerialize = true
    this.registerForExtraEvents = true
    this._pluginManager._addPlugin(this)
    this._enable(true)
  }
  override getClassName(): string { return 'WoundPlugin' }
  // Compiled shaders are kept by their defines alone, from one run of the game to the next. So the code has to show in one of them.
  override prepareDefines(defines: MaterialDefines): void { (defines as unknown as Record<string, unknown>).WOUNDS = SIGNATURE }
  // Loose uniforms instead of the material's buffer, which all people of a kind share within a frame.
  override getUniforms() { return { externalUniforms: ['wounds', 'fist', 'handL', 'handR', 'handBackL', 'handBackR'] } }
  override hardBindForSubMesh(_buffer: UniformBuffer, _scene: unknown, _engine: unknown, subMesh: SubMesh): void {
    const { effect } = subMesh, own = bleeding.get(subMesh.getMesh())
    if (!effect) return
    effect.setArray4('wounds', (own?.data ?? NONE) as unknown as number[])
    effect.setFloat('fist', own?.hands ? own.fist : 0)
    if (own?.hands && own.fist > 0) ['handL', 'handR', 'handBackL', 'handBackR'].forEach((name, k) => effect.setMatrix(name, own.hands![k]!))
  }
  override getCustomCode(stage: string): Record<string, string> | null {
    if (stage === 'vertex') return {
      // The skeleton ends at the wrists. In the space of a hand, in centimetres, X runs along the fingers, +Y is where they curl to and the
      // thumb is on the +Z side of the right one.
      CUSTOM_VERTEX_DEFINITIONS: `varying vec3 vBody;
uniform float fist;
uniform mat4 handL, handR, handBackL, handBackR;
void clench(mat4 into, mat4 back, float side, inout vec3 at, inout vec3 n) {
  vec3 p = (into * vec4(at, 1.0)).xyz;
  if (p.x < 3.5 || p.x > 15.0 || abs(p.y) > 9.0 || abs(p.z) > 8.0) return;
  vec3 m = normalize(mat3(into) * n);
  p.z *= side; m.z *= side;
  float thumb = smoothstep(3.2, 4.2, p.z) * step(p.x, 11.5);
  if (thumb > 0.5) {
    float a = fist * smoothstep(4.0, 8.5, p.x) * 0.75, c = cos(a), s = sin(a);
    p.xz = vec2(4.5, 4.4) + mat2(c, -s, s, c) * (p.xz - vec2(4.5, 4.4));
    m.xz = mat2(c, -s, s, c) * m.xz;
    p.y += 2.2 * fist * smoothstep(4.0, 9.0, p.x);
  } else if (p.y > 1.9 && p.x > 6.0) {
    // The outer joints roll up around a line across the hand.
    const float R = 1.35, X = 9.8;
    float t = p.y - 1.9, a = min(t / R, 2.7 * fist), c = cos(a), s = sin(a), rest = t - a * R, r = R + p.x - X;
    p.xy = vec2(X - R, 1.9) + r * vec2(c, s) + rest * vec2(-s, c);
    m.xy = mat2(c, s, -s, c) * m.xy;
  }
  p.z *= side; m.z *= side;
  at = (back * vec4(p, 1.0)).xyz;
  n = normalize(mat3(back) * m);
}`,
      CUSTOM_VERTEX_UPDATE_POSITION: `vBody = position;
#ifdef NORMAL
if (fist > 0.0) { clench(handL, handBackL, -1.0, positionUpdated, normalUpdated); clench(handR, handBackR, 1.0, positionUpdated, normalUpdated); }
#endif`,
    }
    if (stage !== 'fragment') return null
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `varying vec3 vBody;
uniform vec4 wounds[${MOST}];
float bloody = 0.0, pierced = 0.0;
float woundHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1130, 0.1377)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float woundNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(woundHash(i), woundHash(i + vec3(1,0,0)), f.x), mix(woundHash(i + vec3(0,1,0)), woundHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(woundHash(i + vec3(0,0,1)), woundHash(i + vec3(1,0,1)), f.x), mix(woundHash(i + vec3(0,1,1)), woundHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float woundAt(vec4 w, vec3 p, float rough, float runs) {
  if (w.w <= 0.0) return 0.0;
  float hole = step(10.0, w.w);
  w.w -= 10.0 * hole;
  vec3 d = p - w.xyz;
  // Below the wound it runs down in a few narrow lines.
  float below = max(-d.y, 0.0), line = smoothstep(0.52, 0.72, runs) * smoothstep(w.w * 0.9, w.w * 0.3, length(d.xz)) * smoothstep(w.w * 4.5, w.w, below);
  pierced = max(pierced, hole * (1.0 - smoothstep(0.0045, 0.0075, length(d) + (rough - 0.5) * 0.003)));
  return max(1.0 - smoothstep(0.55, 1.0, length(d) / w.w + (rough - 0.5) * 1.1), step(0.0, -d.y) * line);
}`,
      CUSTOM_FRAGMENT_UPDATE_ALBEDO: `
if (wounds[0].w > 0.0) {
  float rough = woundNoise(vBody * 95.0) * 0.65 + woundNoise(vBody * 260.0) * 0.35, runs = woundNoise(vec3(vBody.x * 170.0, vBody.y * 9.0, vBody.z * 170.0));
  bloody = max(max(max(woundAt(wounds[0], vBody, rough, runs), woundAt(wounds[1], vBody, rough, runs)), max(woundAt(wounds[2], vBody, rough, runs), woundAt(wounds[3], vBody, rough, runs))), max(woundAt(wounds[4], vBody, rough, runs), woundAt(wounds[5], vBody, rough, runs)));
  surfaceAlbedo = mix(surfaceAlbedo, mix(vec3(0.16, 0.006, 0.005), vec3(0.055, 0.002, 0.002), rough), bloody * 0.94);
  surfaceAlbedo = mix(surfaceAlbedo, vec3(0.006, 0.001, 0.001), pierced);
}`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: 'metallicRoughness = mix(metallicRoughness, vec2(0.0, 0.2), bloody);',
    }
  }
}

let SIGNATURE = '1'
for (const c of JSON.stringify(['vertex', 'fragment'].map(s => WoundPlugin.prototype.getCustomCode(s)))) SIGNATURE = String((Number(SIGNATURE) * 31 + c.charCodeAt(0)) % 1000003)

export type Spot = 'nose' | 'mouth' | 'browL' | 'browR' | 'cheekL' | 'cheekR' | 'chest' | 'belly'
const noses = new WeakMap<object, [number, number, number]>()

/** The vertex closest to a point. */
export function nearest(points: FloatArray, p: { x: number; y: number; z: number }): number {
  let best = 0, least = Infinity
  for (let i = 0; i < points.length; i += 3) { const d = (points[i]! - p.x) ** 2 + (points[i + 1]! - p.y) ** 2 + (points[i + 2]! - p.z) ** 2; if (d < least) { least = d; best = i / 3 } }
  return best
}

/** The wounds of one person. */
export class Wounds {
  readonly data = new Float32Array(MOST * 4)
  /** 0 = relaxed hands, 1 = clenched fists. */
  fist = 0
  /** From the modelled body to the left and right hand, and back. */
  hands: Matrix[] | null = null
  private readonly nose: [number, number, number] = [0, 1.64, 0.13]
  private next = 0
  /** What each wound still has to grow to. */
  private readonly goal = new Float32Array(MOST)
  private skin: Mesh | null = null
  constructor(meshes: readonly AbstractMesh[]) {
    for (const mesh of meshes) {
      const { material } = mesh
      if (!(mesh instanceof Mesh) || !mesh.skeleton || !(material instanceof PBRMaterial)) continue
      let own = treated.get(material)
      if (!own) {
        // A plugin has to be there before the shader is built, so each kind of person gets one fresh material.
        own = material.clone(material.name)!
        new WoundPlugin(own)
        treated.set(material, own)
        treated.set(own, own)
      }
      mesh.material = own
      bleeding.set(mesh, this)
      this.skin = mesh
      const wrists = ['L', 'R'].map(side => mesh.skeleton!.bones.find(b => b.name === `Bip01 ${side} Hand`)?.getAbsoluteInverseBindMatrix().clone())
      if (wrists[0] && wrists[1]) this.hands = [wrists[0], wrists[1], Matrix.Invert(wrists[0]), Matrix.Invert(wrists[1])]
      this.nose = this.findNose(mesh)
    }
  }
  /** The foremost point of the face. */
  private findNose(mesh: Mesh): [number, number, number] {
    const key = mesh.geometry!, known = noses.get(key)
    if (known) return known
    const p = mesh.getVerticesData(VertexBuffer.PositionKind)!
    let top = 0
    for (let i = 1; i < p.length; i += 3) top = Math.max(top, p[i]!)
    const best: [number, number, number] = [0, top - 0.14, 0]
    for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i]!) < 0.02 && p[i + 1]! > top - 0.19 && p[i + 1]! < top - 0.1 && p[i + 2]! > best[2]) { best[0] = p[i]!; best[1] = p[i + 1]!; best[2] = p[i + 2]! }
    noses.set(key, best)
    return best
  }
  /** Opens a wound or makes the one that is there worse. */
  add(spot: Spot, size: number): void {
    const [, y, z] = this.nose, { data } = this
    const at = spot === 'nose' ? [0, y - 0.012, z - 0.012] : spot === 'mouth' ? [0.008, y - 0.045, z - 0.022] : spot === 'browL' ? [0.034, y + 0.058, z - 0.032] : spot === 'browR' ? [-0.034, y + 0.058, z - 0.032]
      : spot === 'cheekL' ? [0.05, y - 0.01, z - 0.045] : spot === 'cheekR' ? [-0.05, y - 0.01, z - 0.045] : spot === 'chest' ? [0.02, y - 0.33, z - 0.01] : spot === 'belly' ? [-0.03, y - 0.52, z] : [0, 0, 0]
    for (let k = 0; k < MOST; k++) if (data[k * 4 + 3]! > 0 && data[k * 4 + 3]! < 10 && Math.hypot(data[k * 4]! - at[0]!, data[k * 4 + 1]! - at[1]!, data[k * 4 + 2]! - at[2]!) < 0.012) { data[k * 4 + 3] = Math.min(size * 2.2, data[k * 4 + 3]! + size * 0.35); return }
    data.set([at[0]!, at[1]!, at[2]!, size], this.next * 4)
    this.next = (this.next + 1) % MOST
  }
  /** A bullet enters. `at` is given in the space of a joint, in centimetres; the hole opens at the nearest spot of the skin and soaks the cloth around it. */
  pierce(joint: string, at: Vector3, size: number): void {
    const { skin } = this, bone = skin?.skeleton?.bones.find(b => b.name === joint)
    if (!skin || !bone) return
    const points = skin.getVerticesData(VertexBuffer.PositionKind)!
    this.open(points, nearest(points, Vector3.TransformCoordinates(at, Matrix.Invert(bone.getAbsoluteInverseBindMatrix()))), size)
  }
  /** The same for a mesh that has no skeleton: opens a wound at one of its vertices. Returns which wound it is. */
  open(points: FloatArray, vertex: number, size: number): number {
    const k = this.next, i = vertex * 3
    this.data.set([points[i]!, points[i + 1]!, points[i + 2]!, 10.012], k * 4)
    this.goal[k] = 10 + size
    this.next = (k + 1) % MOST
    return k
  }
  move(wound: number, points: FloatArray, vertex: number): void { for (let i = 0; i < 3; i++) this.data[wound * 4 + i] = points[vertex * 3 + i]! }
  /** Hands these wounds to a mesh that has the material of a person already. */
  wear(mesh: AbstractMesh): void { bleeding.set(mesh, this) }
  /** Blood keeps soaking in. */
  soak(dt: number): void {
    const { data, goal } = this
    for (let k = 0; k < MOST; k++) if (goal[k]! > data[k * 4 + 3]!) data[k * 4 + 3] = Math.min(goal[k]!, data[k * 4 + 3]! + (goal[k]! - data[k * 4 + 3]!) * Math.min(1, dt * 0.55) + dt * 0.002)
  }
  heal(): void { this.data.fill(0); this.goal.fill(0); this.next = 0 }
  get any(): boolean { return this.data[3]! > 0 }
}
