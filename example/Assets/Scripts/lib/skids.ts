import { Color3, DynamicTexture, Matrix, Mesh, MeshBuilder, PBRMaterial, Quaternion, Vector3, type Scene } from '@babylonjs/core'

const MOST = 900, STEP = 0.3
/** The end of a mark that is still being drawn. */
export interface Trail { x: number; y: number; z: number; dark: number }
const matrix = new Matrix(), middle = new Vector3(), size = new Vector3(), ahead = new Vector3(), side = new Vector3(), up = new Vector3(), turn = new Quaternion()

/** Rubber that sliding tyres leave on the road. One draw call; the oldest marks make room for new ones. */
export class Skids {
  private readonly mesh: Mesh
  private readonly matrices = new Float32Array(MOST * 16)
  private readonly shades = new Float32Array(MOST * 4).fill(1)
  private next = 0
  private count = 0
  private changed = false

  constructor(scene: Scene) {
    // Grooves of the tread along the mark, softer towards its edges.
    const texture = new DynamicTexture('tread', { width: 64, height: 64 }, scene, true), g = texture.getContext() as CanvasRenderingContext2D
    const image = g.createImageData(64, 64)
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const u = Math.abs(x - 31.5) / 32, groove = Math.abs((x / 64 * 5) % 1 - 0.5) < 0.1 ? 0.55 : 1, o = (y * 64 + x) * 4
      image.data[o] = image.data[o + 1] = image.data[o + 2] = 255
      image.data[o + 3] = 255 * Math.min(1, (1 - u) * 5) * groove * (0.72 + 0.28 * Math.random())
    }
    g.putImageData(image, 0, 0)
    texture.hasAlpha = true
    texture.update()
    const material = new PBRMaterial('Skid marks', scene)
    material.albedoColor = new Color3(0.012, 0.012, 0.013)
    material.metallic = 0
    material.roughness = 0.62
    material.opacityTexture = texture
    material.alpha = 0.999
    material.disableDepthWrite = true
    material.zOffset = -2
    const mesh = this.mesh = MeshBuilder.CreateGround('skids', { width: 1, height: 1 }, scene)
    mesh.material = material
    mesh.isPickable = false
    mesh.receiveShadows = true
    mesh.alwaysSelectAsActiveMesh = true
    mesh.isVisible = false
    mesh.hasVertexAlpha = true
    mesh.thinInstanceSetBuffer('matrix', this.matrices, 16, false)
    mesh.thinInstanceSetBuffer('color', this.shades, 4, false)
    mesh.thinInstanceCount = 0
  }

  /** Goes on drawing `trail` to a point on the ground, or begins a new mark. `dark` is 0 to 1; returns the new end. */
  draw(trail: Trail | null, at: Vector3, normal: Vector3, dark: number, wide = 0.2): Trail {
    if (!trail) return { x: at.x, y: at.y, z: at.z, dark: 0 }
    ahead.set(at.x - trail.x, at.y - trail.y, at.z - trail.z)
    const long = ahead.length()
    if (long < STEP) return trail
    if (long > 3) return { x: at.x, y: at.y, z: at.z, dark: 0 }
    ahead.scaleInPlace(1 / long)
    Vector3.CrossToRef(normal, ahead, side); side.normalize()
    Vector3.CrossToRef(ahead, side, up)
    Quaternion.RotationQuaternionFromAxisToRef(side, up, ahead, turn)
    middle.set((trail.x + at.x) / 2, (trail.y + at.y) / 2, (trail.z + at.z) / 2).addInPlace(up.scaleInPlace(0.008 + this.next % 7 * 0.0004))
    Matrix.ComposeToRef(size.set(wide, 1, long * 1.03), turn, middle, matrix)
    // Begins and ends gently.
    const shade = trail.dark + (dark - trail.dark) * 0.4
    matrix.copyToArray(this.matrices, this.next * 16)
    this.shades[this.next * 4 + 3] = shade
    this.next = (this.next + 1) % MOST
    this.count = Math.min(MOST, this.count + 1)
    this.changed = true
    trail.x = at.x; trail.y = at.y; trail.z = at.z; trail.dark = shade
    return trail
  }
  update(): void {
    if (!this.changed) return
    this.changed = false
    this.mesh.isVisible = true
    this.mesh.thinInstanceCount = this.count
    this.mesh.thinInstanceBufferUpdated('matrix')
    this.mesh.thinInstanceBufferUpdated('color')
  }
  get marks(): number { return this.count }
}
