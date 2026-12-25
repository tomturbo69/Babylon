import { Color3, DynamicTexture, Mesh, MeshBuilder, PBRMaterial, type Scene, type Vector3 } from '@babylonjs/core'
import { G } from './state'

/** Metres beyond which nobody misses it. */
const REACH = 110
const MOST = 160

/**
 * The darkness right under cars and people. Shadow maps only know the sun; in the shade and at night everything would seem to float,
 * because nothing keeps the light of the sky from getting under it. One draw call for all of them.
 */
export class ContactShadows {
  private readonly mesh: Mesh
  private readonly matrices = new Float32Array(MOST * 16)
  /** Only the alpha differs: people let more light under them than cars. */
  private readonly shades = new Float32Array(MOST * 4)
  private count = 0

  constructor(scene: Scene) {
    const size = 64, texture = new DynamicTexture('contact', size, scene, true), g = texture.getContext() as CanvasRenderingContext2D
    const image = g.createImageData(size, size), smooth = (v: number) => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t) }
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      // Distance to a rounded box: dark as far as the bodywork reaches, soft beyond it.
      const u = Math.max(0, Math.abs((x + 0.5) / size * 2 - 1) - 0.6) / 0.4, v = Math.max(0, Math.abs((y + 0.5) / size * 2 - 1) - 0.74) / 0.26
      image.data[(y * size + x) * 4 + 3] = 255 * smooth(1 - Math.hypot(u, v))
    }
    g.putImageData(image, 0, 0)
    texture.hasAlpha = true
    texture.update()
    const material = new PBRMaterial('Contact', scene)
    material.unlit = true
    material.albedoColor = Color3.Black()
    material.opacityTexture = texture
    material.alpha = 0.999
    material.disableDepthWrite = true
    material.zOffset = -2
    const mesh = this.mesh = MeshBuilder.CreateGround('contact', { width: 1, height: 1 }, scene)
    mesh.material = material
    mesh.isPickable = false
    mesh.alwaysSelectAsActiveMesh = true
    mesh.isVisible = false
    mesh.hasVertexAlpha = true
    mesh.thinInstanceSetBuffer('matrix', this.matrices, 16, false)
    mesh.thinInstanceSetBuffer('color', this.shades, 4, false)
  }

  private add(m: ArrayLike<number> | null, at: Vector3, width: number, length: number, dark: number) {
    if (this.count >= MOST) return
    const o = this.count++ * 16, t = this.matrices, lift = 0.03
    for (let k = 0; k < 3; k++) {
      t[o + k] = (m ? m[k]! : k === 0 ? 1 : 0) * width
      t[o + 4 + k] = m ? m[4 + k]! : k === 1 ? 1 : 0
      t[o + 8 + k] = (m ? m[8 + k]! : k === 2 ? 1 : 0) * length
      t[o + 12 + k] = (m ? m[12 + k]! : k === 0 ? at.x : k === 1 ? at.y : at.z) + t[o + 4 + k]! * lift
    }
    t[o + 15] = 1
    this.shades[o / 4 + 3] = dark
  }

  update(eye: Vector3 | undefined) {
    if (!eye) return
    this.count = 0
    const near = (p: Vector3) => (p.x - eye.x) ** 2 + (p.z - eye.z) ** 2 < REACH * REACH
    for (const c of G.cars) {
      const p = c.node.position
      if ((c.spec.mode !== 'car' && c.spec.mode !== 'tank') || c.grounded < 2 || p.y < -1 || !near(p)) continue
      this.add(c.node.computeWorldMatrix().m, p, c.spec.size[0] * 1.42, c.spec.size[2] * 1.16, 0.88)
    }
    for (const n of G.npcs) if (!n.idle && !n.helpless && n.grounded && near(n.node.position)) this.add(null, n.node.position, 0.72, 0.66, 0.4)
    const { player } = G
    if (player && !player.car && player.grounded) this.add(null, player.node.position, 0.72, 0.66, 0.4)
    this.mesh.isVisible = this.count > 0
    this.mesh.thinInstanceCount = this.count
    if (!this.count) return
    this.mesh.thinInstanceBufferUpdated('matrix')
    this.mesh.thinInstanceBufferUpdated('color')
  }
}
