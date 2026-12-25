/** Icons for lights, cameras and other meshless objects, plus wire helpers for the selected ones. Drawn on an overlay. */
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import { CreateLineSystem } from '@babylonjs/core/Meshes/Builders/linesBuilder'
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder'
import type { Camera } from '@babylonjs/core/Cameras/camera'
import type { Scene } from '@babylonjs/core/scene'
import type { EntityDef } from '@studio/runtime/types'

type IconKind = 'sun' | 'bulb' | 'camera' | 'audio' | 'empty'
interface Helper { icon: Mesh; lines: Mesh | null; key: string }

function iconKind(def: EntityDef): IconKind | null {
  const c = def.components
  if (c.mesh || c.streets) return null
  if (c.camera) return 'camera'
  if (c.light) return c.light.kind === 'directional' || c.light.kind === 'hemispheric' ? 'sun' : 'bulb'
  return c.audio ? 'audio' : 'empty'
}
const DRAW: Record<IconKind, (g: CanvasRenderingContext2D) => void> = {
  sun(g) {
    g.beginPath(); g.arc(32, 32, 11, 0, 7); g.fill()
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4
      g.beginPath(); g.moveTo(32 + Math.cos(a) * 17, 32 + Math.sin(a) * 17); g.lineTo(32 + Math.cos(a) * 25, 32 + Math.sin(a) * 25); g.stroke()
    }
  },
  bulb(g) {
    g.beginPath(); g.arc(32, 26, 14, 0, 7); g.fill()
    g.fillRect(25, 36, 14, 8); g.fillRect(27, 47, 10, 5)
  },
  camera(g) {
    g.fillRect(10, 20, 30, 24)
    g.beginPath(); g.moveTo(42, 30); g.lineTo(55, 21); g.lineTo(55, 43); g.lineTo(42, 34); g.fill()
  },
  audio(g) {
    g.beginPath(); g.moveTo(12, 26); g.lineTo(21, 26); g.lineTo(33, 15); g.lineTo(33, 49); g.lineTo(21, 38); g.lineTo(12, 38); g.fill()
    for (const r of [9, 17]) { g.beginPath(); g.arc(35, 32, r, -0.8, 0.8); g.stroke() }
  },
  empty(g) { g.beginPath(); g.moveTo(32, 16); g.lineTo(32, 48); g.moveTo(16, 32); g.lineTo(48, 32); g.stroke() },
}
const COLORS: Record<IconKind, string> = { sun: '#fde047', bulb: '#fbbf24', camera: '#34d399', audio: '#c084fc', empty: '#cbd5e1' }

const circle = (r: number, at: (a: number) => [number, number, number]) =>
  Array.from({ length: 49 }, (_, i) => Vector3.FromArray(at((i * Math.PI * 2) / 48)).scaleInPlace(r))

/** Wire shape in the entity's local space (+Z forward), unscaled. */
function wires(def: EntityDef, aspect: number): Vector3[][] | null {
  const { light, camera } = def.components
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z)
  if (camera) {
    const near = Math.max(camera.near, 0.05), far = Math.min(camera.far, 8)
    const t = Math.tan((camera.fovDeg * Math.PI) / 360)
    const rect = (d: number) => { const h = t * d, w = h * aspect; return [v(-w, -h, d), v(w, -h, d), v(w, h, d), v(-w, h, d)] }
    const n = rect(near), f = rect(far)
    return [[...n, n[0]!], [...f, f[0]!], ...n.map((p, i) => [p, f[i]!])]
  }
  if (!light) return null
  if (light.kind === 'directional') {
    return [circle(0.4, a => [Math.cos(a), Math.sin(a), 0]), [v(0, 0, 0), v(0, 0, 2.5)],
      [v(0.2, 0, 2.1), v(0, 0, 2.5), v(-0.2, 0, 2.1)], [v(0, 0.2, 2.1), v(0, 0, 2.5), v(0, -0.2, 2.1)]]
  }
  const range = Math.min(light.range && light.range > 0 ? light.range : 5, 500)
  if (light.kind === 'point') {
    return [circle(range, a => [Math.cos(a), Math.sin(a), 0]), circle(range, a => [Math.cos(a), 0, Math.sin(a)]), circle(range, a => [0, Math.cos(a), Math.sin(a)])]
  }
  if (light.kind === 'spot') {
    const half = (Math.min(light.angleDeg ?? 45, 175) * Math.PI) / 360
    const r = Math.sin(half) * range, d = Math.cos(half) * range
    const ring = circle(1, a => [Math.cos(a) * r, Math.sin(a) * r, d])
    return [ring, ...[0, 12, 24, 36].map(i => [v(0, 0, 0), ring[i]!])]
  }
  return null
}

export class HelperLayer {
  private helpers = new Map<string, Helper>()
  private materials = new Map<IconKind, StandardMaterial>()
  private owner = new Map<AbstractMesh, string>()

  constructor(private scene: Scene, private nodeOf: (id: string) => TransformNode | undefined) {}

  set(def: EntityDef, selected: boolean): void {
    const kind = iconKind(def)
    if (!kind) return this.remove(def.id)
    const aspect = this.scene.getEngine().getAspectRatio(this.scene.activeCamera as Camera) || 1.78
    const key = JSON.stringify([kind, selected, selected && [def.components.light, def.components.camera], selected && kind === 'camera' && aspect.toFixed(2)])
    if (this.helpers.get(def.id)?.key === key) return
    this.remove(def.id)
    const icon = CreatePlane('__icon', { size: 1 }, this.scene)
    icon.billboardMode = Mesh.BILLBOARDMODE_ALL
    icon.material = this.material(kind)
    this.owner.set(icon, def.id)
    const shape = selected ? wires(def, aspect) : null
    let lines: Mesh | null = null
    if (shape) {
      const system = CreateLineSystem('__wires', { lines: shape }, this.scene)
      system.color = Color3.FromHexString(COLORS[kind])
      system.isPickable = false
      system.rotationQuaternion = new Quaternion()
      lines = system
    }
    this.helpers.set(def.id, { icon, lines, key })
  }
  remove(id: string): void {
    const h = this.helpers.get(id)
    if (!h) return
    this.owner.delete(h.icon)
    h.icon.dispose()
    h.lines?.dispose()
    this.helpers.delete(id)
  }
  /** Follows the entities; icons keep a constant size on screen. */
  update(eye: Vector3): void {
    const scale = new Vector3(), matrix = new Matrix()
    for (const [id, h] of this.helpers) {
      const node = this.nodeOf(id)
      const visible = !!node?.isEnabled()
      h.icon.setEnabled(visible)
      h.lines?.setEnabled(visible)
      if (!node || !visible) continue
      const position = node.getAbsolutePosition()
      h.icon.position.copyFrom(position)
      h.icon.scaling.setAll(Math.max(0.02, Vector3.Distance(eye, position) * 0.045))
      if (h.lines) {
        matrix.copyFrom(node.getWorldMatrix())
        matrix.decompose(scale, h.lines.rotationQuaternion!, h.lines.position)
      }
    }
  }
  pick(x: number, y: number, camera: Camera): string | null {
    const hit = this.scene.pick(x, y, m => this.owner.has(m) && m.isEnabled(), false, camera)
    return (hit?.pickedMesh && this.owner.get(hit.pickedMesh)) || null
  }

  private material(kind: IconKind): StandardMaterial {
    let m = this.materials.get(kind)
    if (m) return m
    const texture = new DynamicTexture(`__icon_${kind}`, 64, this.scene, true)
    texture.hasAlpha = true
    const g = texture.getContext() as unknown as CanvasRenderingContext2D
    g.clearRect(0, 0, 64, 64)
    g.fillStyle = g.strokeStyle = COLORS[kind]
    g.lineWidth = 4
    g.lineCap = 'round'
    g.shadowColor = '#000'
    g.shadowBlur = 5
    DRAW[kind](g)
    texture.update()
    m = new StandardMaterial(`__icon_${kind}`, this.scene)
    m.emissiveTexture = texture
    m.opacityTexture = texture
    m.disableLighting = true
    m.backFaceCulling = false
    this.materials.set(kind, m)
    return m
  }
}
