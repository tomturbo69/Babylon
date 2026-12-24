import { Color3, Constants, DynamicTexture, Mesh, MeshBuilder, PBRMaterial, VertexBuffer, VertexData, type AbstractMesh, type InstancedMesh, type Scene, type TransformNode } from '@babylonjs/core'

/** Cell of the palette texture in tools/vehicles/kit.py, and what the lamp looks like when it is lit. */
const LAMPS = {
  brake: { cell: 7, glow: [4.5, 0.05, 0.03] },
  tail: { cell: 7, glow: [1.5, 0.03, 0.02] },
  head: { cell: 6, glow: [7, 6.1, 4.6] },
} as const
export type Lamp = keyof typeof LAMPS
export type Lamps = Partial<Record<Lamp, InstancedMesh>>

const known = new WeakMap<Scene, Map<string, Partial<Record<Lamp, Mesh>>>>()

/** The faces of `parts` that show one cell of the palette, a few millimetres further out. */
function cut(parts: AbstractMesh, cell: number, lift: number): VertexData | null {
  const at = parts.getVerticesData(VertexBuffer.PositionKind), normals = parts.getVerticesData(VertexBuffer.NormalKind)
  const uvs = parts.getVerticesData(VertexBuffer.UVKind), indices = parts.getIndices()
  if (!at || !normals || !uvs || !indices) return null
  const positions: number[] = [], up: number[] = [], faces: number[] = []
  const inside = (v: number) => Math.floor(uvs[v * 2]! * 8) === cell % 8 && Math.floor((1 - uvs[v * 2 + 1]!) * 8) === Math.floor(cell / 8)
  for (let i = 0; i < indices.length; i += 3) {
    const corners = [indices[i]!, indices[i + 1]!, indices[i + 2]!]
    if (!corners.every(inside)) continue
    for (const v of corners) {
      faces.push(positions.length / 3)
      for (let k = 0; k < 3; k++) { positions.push(at[v * 3 + k]! + normals[v * 3 + k]! * lift); up.push(normals[v * 3 + k]!) }
    }
  }
  if (!faces.length) return null
  const data = new VertexData()
  data.positions = positions
  data.normals = up
  data.indices = faces
  return data
}

const pools = new WeakMap<Scene, Mesh>()

/** What two dipped headlamps throw on the road, for vehicles that have no real light of their own. */
export function fitBeam(parent: TransformNode, nose: number): InstancedMesh {
  const scene = parent.getScene()
  let pool = pools.get(scene)
  if (!pool) {
    const size = 128, texture = new DynamicTexture('beam', size, scene, true), g = texture.getContext() as CanvasRenderingContext2D
    g.fillStyle = '#000'
    g.fillRect(0, 0, size, size)
    g.globalCompositeOperation = 'lighter'
    for (const x of [0.36, 0.64]) {
      g.save()
      g.translate(x * size, 0.66 * size)
      g.scale(0.3, 0.62)
      const spot = g.createRadialGradient(0, 22, 4, 0, 0, size * 0.5)
      spot.addColorStop(0, 'rgba(255,232,190,.85)')
      spot.addColorStop(0.4, 'rgba(255,226,180,.32)')
      spot.addColorStop(1, 'rgba(255,220,170,0)')
      g.fillStyle = spot
      g.beginPath(); g.arc(0, 0, size * 0.5, 0, Math.PI * 2); g.fill()
      g.restore()
    }
    texture.update()
    const material = new PBRMaterial('Beam', scene)
    material.unlit = true
    material.albedoColor = Color3.Black()
    material.emissiveTexture = texture
    material.emissiveColor = new Color3(0.75, 0.68, 0.54)
    material.alpha = 0.999
    material.alphaMode = Constants.ALPHA_ADD
    material.disableDepthWrite = true
    material.zOffset = -2
    material.backFaceCulling = false
    pools.set(scene, pool = MeshBuilder.CreateGround('beam', { width: 7, height: 15 }, scene))
    pool.material = material
    pool.applyFog = false
    pool.isPickable = false
    pool.setEnabled(false)
  }
  const one = pool.createInstance('beam')
  one.isPickable = false
  one.parent = parent
  one.position.set(0, 0.05, nose + 6.5)
  one.setEnabled(false)
  return one
}

/** Lit lamps for one vehicle, switched off at first. Vehicles of a kind share their geometry. */
export function fitLamps(kind: string, parts: AbstractMesh): Lamps {
  const scene = parts.getScene()
  let kinds = known.get(scene)
  if (!kinds) known.set(scene, kinds = new Map())
  let sources = kinds.get(kind)
  if (!sources) {
    kinds.set(kind, sources = {})
    for (const lamp of Object.keys(LAMPS) as Lamp[]) {
      const { cell, glow } = LAMPS[lamp], data = cut(parts, cell, lamp === 'brake' ? 0.006 : 0.004)
      if (!data) continue
      const mesh = sources[lamp] = new Mesh(`lamp ${lamp}`, scene)
      data.applyToMesh(mesh)
      let material = scene.getMaterialByName(`Lamp ${lamp}`) as PBRMaterial | null
      if (!material) {
        material = new PBRMaterial(`Lamp ${lamp}`, scene)
        material.albedoColor = Color3.Black()
        material.metallic = 0
        material.roughness = 0.4
        material.emissiveColor = new Color3(...glow)
        material.backFaceCulling = false
      }
      mesh.material = material
      mesh.isPickable = false
      mesh.setEnabled(false)
    }
  }
  const lamps: Lamps = {}
  for (const lamp of Object.keys(sources) as Lamp[]) {
    const one = lamps[lamp] = sources[lamp]!.createInstance(`lamp ${lamp}`)
    one.isPickable = false
    one.parent = parts
    one.setEnabled(false)
  }
  return lamps
}
