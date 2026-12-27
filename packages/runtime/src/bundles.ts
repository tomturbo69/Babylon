import { DETAIL_PLUGIN, detailKey } from './details'
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer'
import type { Material } from '@babylonjs/core/Materials/material'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import { Geometry } from '@babylonjs/core/Meshes/geometry'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Scene } from '@babylonjs/core/scene'
import { setMaterial } from './materials'
import { LAMPS } from './lamplight'
import { SurfaceShaderPlugin } from './shaderPlugin'
import { readVertices } from './vertices'
import type { ShadowController } from './shadows'

/** Metres. Bundles are larger than the cells of batches: they exist to save draw calls, not triangles. */
const CELL = 160
/** Vertices. Whatever has more is drawn faster as instances and would only take memory here. */
const LARGE = 12000
/** The same for what exists only once, such as a generated building: instances would save nothing there. */
const LARGE_SINGLE = 60000
const FULL = 400000
/** Frames a batch has to stay the same before it is worth copying, and between two searches for such batches. */
const QUIET = 90, SEARCH = 45
/** Milliseconds of copying per frame. */
const BUDGET = 2.5
/** The same three at the end of loading: nobody sees the frames, everything is there and nothing moves yet. */
const HURRIED = { quiet: 3, search: 2, budget: 400 }
/** So few batches that keep changing are not worth waiting for. */
const STRAGGLERS = 30
/** A batch that has come back this often stays by itself. */
const RESTLESS = 3
/** Draw distances that may share a bundle, which then uses the largest of them. */
const DISTANCES = [130, 200, 300, 450]

export interface Part { readonly mesh: Mesh; readonly world: Matrix; /** Linear colour of the instance. */ readonly color: Color3 | null }
/** What Bundles need to know about a batch. */
export interface Bundleable {
  readonly mesh: Mesh; readonly shared: Material | null
  readonly castShadows: boolean; readonly receiveShadows: boolean; readonly drawDistance: number
  /** Grows with every change. */
  readonly version: number
  /** Everything in it rests and has its final look. */
  isAtRest(): boolean
  parts(): Part[]
}
/** Textures a bundle can take over, because they lie on the first set of texture coordinates. */
const TEXTURES = ['albedoTexture', 'bumpTexture', 'metallicTexture'] as const
const isTextured = (m: PBRMaterial) => TEXTURES.some(t => m[t])
const surfaceOf = (m: PBRMaterial) => (m.pluginManager as unknown as { _plugins: object[] } | null)?._plugins.find((p): p is SurfaceShaderPlugin => p instanceof SurfaceShaderPlugin)
const SURFACE = 'surface:'
interface Member { batch: Bundleable; version: number; start: number; count: number; look: string; albedo: Color3; since: number; left: number; bundle: Bundle | null }

/** The parts of a material that have to be equal. The colour is not one of them, because it goes into the vertices. Null when it cannot be bundled. */
function lookOf(material: Material | null): string | null {
  if (!(material instanceof PBRMaterial) || material.needAlphaBlending() || material.needAlphaTesting() || material.alpha !== 1 || material.wireframe || material.isFrozen) return null
  const m = material as PBRMaterial & { _disableLighting?: boolean }
  // A surface shader knows the world position and the texture coordinates, so its material itself can draw a bundle. One that moves vertices cannot: it sees them before the transform.
  const surface = surfaceOf(m)
  if (surface) return surface.shader.vertex.trim() || Object.hasOwn(m, 'bindForSubMesh') ? null : `${SURFACE}${m.uniqueId}`
  const coat = m.clearCoat
  if (coat.isEnabled && (coat.texture || coat.textureRoughness || coat.bumpTexture || coat.isTintEnabled)) return null
  if (m.sheen.isEnabled || m.anisotropy.isEnabled || m.iridescence.isEnabled || m.subSurface.isRefractionEnabled || m.subSurface.isTranslucencyEnabled || m.detailMap.isEnabled) return null
  if (m.pluginManager && (m.pluginManager as unknown as { _plugins: { name: string }[] })._plugins.some(p => !BUILT_IN.has(p.name))) return null
  // A property that a script replaced by an observer or function of its own could do anything.
  if (m.onBindObservable.hasObservers() || Object.hasOwn(m, 'bindForSubMesh') || !!m.customShaderNameResolve) return null
  if (m.emissiveTexture || m.ambientTexture || m.opacityTexture || m.reflectivityTexture || m.lightmapTexture || m.reflectionTexture || m.microSurfaceTexture) return null
  if (TEXTURES.some(t => m[t] && (m[t]!.coordinatesIndex !== 0 || !m[t]!.isReady()))) return null
  const { r, g, b } = m.emissiveColor
  return [...TEXTURES.map(t => m[t]?.uniqueId ?? 0), m.bumpTexture?.level ?? 0, +m.invertNormalMapX, +m.invertNormalMapY, +m.useRoughnessFromMetallicTextureGreen, +m.useRoughnessFromMetallicTextureAlpha, +m.useMetallnessFromMetallicTextureBlue, +m.useAmbientOcclusionFromMetallicTextureRed,
    coat.isEnabled ? `${coat.intensity}/${coat.roughness}/${coat.indexOfRefraction}` : '', m.metallic, m.roughness, r, g, b, m.emissiveIntensity, m.directIntensity, m.environmentIntensity, m.specularIntensity, m.indexOfRefraction, m.metallicF0Factor, +m.backFaceCulling, +m.twoSidedLighting,
    +m.unlit, +!!m._disableLighting, m.maxSimultaneousLights, +m.fogEnabled, +m.enableSpecularAntiAliasing, m.sideOrientation, m.zOffset, detailKey(m)].join()
}
const BUILT_IN = new Set([DETAIL_PLUGIN, LAMPS, 'PBRBRDF', 'PBRClearCoat', 'PBRIridescence', 'PBRAnisotropic', 'Sheen', 'PBRSubSurface', 'DetailMap', 'PrePass', 'MRT'])

/** Copies of many small static things, as one mesh. */
class Bundle {
  readonly mesh: Mesh
  readonly members: Member[] = []
  readonly min = new Vector3(Infinity, Infinity, Infinity)
  readonly max = new Vector3(-Infinity, -Infinity, -Infinity)
  far = false
  /** It has taken over from its members. */
  live = false
  private readonly indices: Uint32Array

  constructor(scene: Scene, members: Member[], material: PBRMaterial, readonly drawDistance: number, keepVertices: boolean) {
    const parts = members.map(m => m.batch.parts())
    let vertices = 0, length = 0
    members.forEach(({ batch: { mesh } }, i) => { vertices += mesh.getTotalVertices() * parts[i]!.length; length += mesh.getTotalIndices() * parts[i]!.length })
    const positions = new Float32Array(vertices * 3), normals = new Float32Array(vertices * 3), colors = new Uint16Array(vertices * 4), indices = this.indices = new Uint32Array(length), uvs = isTextured(material) || surfaceOf(material) ? new Float32Array(vertices * 2) : null
    let v = 0, i = 0, x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
    members.forEach((member, k) => {
      const { mesh } = member.batch, p = readVertices(mesh, VertexBuffer.PositionKind)!, n = readVertices(mesh, VertexBuffer.NormalKind)!, c = readVertices(mesh, VertexBuffer.ColorKind), from = mesh.getIndices()!, uv = uvs && readVertices(mesh, VertexBuffer.UVKind)!
      const total = p.length / 3, wide = c ? c.length / total : 0
      member.start = i
      for (const { world: { m }, color } of parts[k]!) {
        const x = 1 / (m[0]! ** 2 + m[1]! ** 2 + m[2]! ** 2 || 1), y = 1 / (m[4]! ** 2 + m[5]! ** 2 + m[6]! ** 2 || 1), z = 1 / (m[8]! ** 2 + m[9]! ** 2 + m[10]! ** 2 || 1)
        const r = 65535 * member.albedo.r * (color?.r ?? 1), g = 65535 * member.albedo.g * (color?.g ?? 1), b = 65535 * member.albedo.b * (color?.b ?? 1)
        for (let s = 0; s < total; s++) {
          const px = p[s * 3]!, py = p[s * 3 + 1]!, pz = p[s * 3 + 2]!, nx = n[s * 3]! * x, ny = n[s * 3 + 1]! * y, nz = n[s * 3 + 2]! * z, o = (v + s) * 3, q = (v + s) * 4
          const ox = positions[o] = px * m[0]! + py * m[4]! + pz * m[8]! + m[12]!, oy = positions[o + 1] = px * m[1]! + py * m[5]! + pz * m[9]! + m[13]!, oz = positions[o + 2] = px * m[2]! + py * m[6]! + pz * m[10]! + m[14]!
          if (ox < x0) x0 = ox; if (oy < y0) y0 = oy; if (oz < z0) z0 = oz
          if (ox > x1) x1 = ox; if (oy > y1) y1 = oy; if (oz > z1) z1 = oz
          const ax = nx * m[0]! + ny * m[4]! + nz * m[8]!, ay = nx * m[1]! + ny * m[5]! + nz * m[9]!, az = nx * m[2]! + ny * m[6]! + nz * m[10]!, l = 1 / (Math.sqrt(ax * ax + ay * ay + az * az) || 1)
          normals[o] = ax * l; normals[o + 1] = ay * l; normals[o + 2] = az * l
          colors[q] = Math.min(65535, r * (c ? c[s * wide]! : 1)); colors[q + 1] = Math.min(65535, g * (c ? c[s * wide + 1]! : 1)); colors[q + 2] = Math.min(65535, b * (c ? c[s * wide + 2]! : 1)); colors[q + 3] = 65535
        }
        if (uv) uvs!.set(uv, v * 2)
        // A mirrored copy shows its triangles from the other side.
        const flip = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[1]! * (m[4]! * m[10]! - m[6]! * m[8]!) + m[2]! * (m[4]! * m[9]! - m[5]! * m[8]!) < 0
        for (let t = 0; t < from.length; t += 3) { indices[i++] = v + from[t]!; indices[i++] = v + from[t + (flip ? 2 : 1)]!; indices[i++] = v + from[t + (flip ? 1 : 2)]! }
        v += total
      }
      member.count = i - member.start
    })
    this.min.set(x0, y0, z0); this.max.set(x1, y1, z1)
    const first = members[0]!.batch, engine = scene.getEngine(), mesh = this.mesh = new Mesh('__bundle', scene), geometry = new Geometry(`__bundle${mesh.uniqueId}`, scene)
    geometry.setVerticesData(VertexBuffer.PositionKind, positions, false)
    geometry.setVerticesData(VertexBuffer.NormalKind, normals, false)
    if (uvs) geometry.setVerticesData(VertexBuffer.UVKind, uvs, false)
    geometry.setVerticesBuffer(new VertexBuffer(engine, colors, VertexBuffer.ColorKind, { size: 4, type: VertexBuffer.UNSIGNED_SHORT, normalized: true, updatable: false }))
    geometry.setIndices(indices, vertices, true)
    geometry.applyToMesh(mesh)
    mesh.isPickable = false
    mesh.doNotSerialize = true
    mesh.doNotSyncBoundingInfo = true
    mesh.hasVertexAlpha = false
    mesh.sideOrientation = first.mesh.sideOrientation
    mesh.layerMask = first.mesh.layerMask
    mesh.receiveShadows = first.receiveShadows
    mesh.freezeWorldMatrix()
    mesh.buildBoundingInfo(this.min, this.max, mesh.getWorldMatrix())
    setMaterial(mesh, material)
    // The graphics card has the vertices now. The copies in main memory would add up to a gigabyte in a large city, and nothing reads them.
    if (!keepVertices) for (const kind of geometry.getVerticesDataKinds()) (geometry.getVertexBuffer(kind) as unknown as { _buffer: { _data: unknown } })._buffer._data = null
    this.members.push(...members)
  }
  remove(member: Member): void {
    this.members.splice(this.members.indexOf(member), 1)
    this.indices.fill(0, member.start, member.start + member.count)
    if (this.members.length) this.mesh.updateIndices(this.indices)
  }
}

/**
 * Copies small static batches of one neighbourhood into one mesh. A city has many kinds of small things, each with a batch of its own in
 * every cell, and each batch costs a draw call in the picture and in every shadow cascade.
 *
 * The batches stay as they are and only stop being drawn. When anything about one changes, its copy is taken out and it draws itself again.
 */
export class Bundles {
  /** Set when other meshes have to be drawn than before. */
  dirty = false
  /** Multiplies every draw distance. */
  reach = 1
  private readonly members = new Map<Bundleable, Member>()
  private readonly bundles = new Set<Bundle>()
  private readonly byMesh = new Map<AbstractMesh, Bundle>()
  private readonly materials = new Map<string, { material: PBRMaterial; users: number }>()
  private queue: Member[][] = []
  private frame = 0
  /** Searches in a row that have found nothing to do. */
  private idle = 0
  /** `wait` while things are still being created, which would undo the work at once; `hurry` before the game begins. */
  pace: 'wait' | 'hurry' | 'spare' = 'spare'
  /** Batches the last search came too early for. */
  private early = Infinity

  /** `keepVertices` leaves the vertices of bundles readable, for tests. */
  constructor(private readonly scene: Scene, private readonly shadows: ShadowController, private readonly keepVertices = false) {
    const lost = scene.getEngine().onContextRestoredObservable, observer = lost.add(() => this.restore())
    scene.onDisposeObservable.addOnce(() => { lost.remove(observer) })
  }
  /** A lost graphics context took the vertices of the bundles along: the batches draw themselves again until there are new ones. */
  private restore(): void {
    for (const bundle of [...this.bundles]) for (const member of [...bundle.members]) { this.release(member.batch); member.left-- }
  }

  /** Whether something else draws the batch. */
  draws(batch: Bundleable): boolean { return !!this.members.get(batch)?.bundle?.live }
  /** Batches drawn by this mesh. */
  drawnBy(mesh: AbstractMesh): Bundleable[] { return this.byMesh.get(mesh)?.members.map(m => m.batch) ?? [] }
  get size(): number { return this.bundles.size }

  /** The batch is about to change or to go. */
  release(batch: Bundleable, gone = false): void {
    const member = this.members.get(batch)
    if (!member) return
    if (gone) this.members.delete(batch)
    member.since = this.frame
    this.idle = 0
    const { bundle } = member
    if (!bundle) return
    member.bundle = null
    member.left++
    if (bundle.live && !gone) this.shadows.setCaster(batch.mesh, batch.castShadows)
    bundle.remove(member)
    if (!bundle.members.length) this.dispose(bundle)
    this.dirty = true
  }

  update(batches: Iterable<Bundleable>, eye: Vector3 | undefined): void {
    if (this.pace === 'wait') return
    const hurried = this.pace === 'hurry'
    this.frame++
    // Once everything has found its place there is little left to find, and looking takes long in a large scene.
    if (this.frame % (hurried ? HURRIED.search : SEARCH * Math.min(8, 1 + (this.idle >> 2))) === 0 && !this.queue.length) { this.search(batches); if (eye) this.nearestLast(eye); this.idle = this.queue.length ? 0 : this.idle + 1 }
    const start = performance.now(), budget = hurried ? HURRIED.budget : BUDGET
    while (this.queue.length && performance.now() - start < budget) this.build(this.queue.pop()!)
    let n = 0
    const looks = this.bundles.size > 16 ? 32 : 8
    for (const bundle of this.bundles) {
      if (!bundle.live) { this.activate(bundle); continue }
      const turn = n++
      if (turn % 8 !== this.frame % 8) continue
      if (turn % looks === this.frame % looks) for (const member of [...bundle.members]) if (!this.fits(member)) this.release(member.batch)
      if (!bundle.drawDistance || !eye) continue
      const { min: a, max: b } = bundle, x = Math.max(a.x - eye.x, 0, eye.x - b.x), y = Math.max(a.y - eye.y, 0, eye.y - b.y), z = Math.max(a.z - eye.z, 0, eye.z - b.z)
      const far = x * x + y * y + z * z > (bundle.drawDistance * this.reach) ** 2
      if (far !== bundle.far) { bundle.far = far; bundle.mesh.isVisible = !far; this.dirty = true }
    }
  }
  /** Whether there is still something to merge that has been found or is about to be. */
  get busy(): boolean { return this.frame > 0 && (this.early > STRAGGLERS || this.queue.length > 0 || [...this.bundles].some(b => !b.live)) }
  /** Live bundles within their draw distance. */
  near(): Bundle[] { return [...this.bundles].filter(b => b.live && !b.far) }

  private fits({ batch, version, look, albedo }: Member): boolean {
    const m = batch.shared as PBRMaterial | null
    return batch.version === version && !!m && lookOf(m) === look && (look.startsWith(SURFACE) || m.albedoColor.equals(albedo))
  }

  private search(batches: Iterable<Bundleable>): void {
    const groups = new Map<string, Member[]>(), quiet = this.pace === 'hurry' ? HURRIED.quiet : QUIET
    this.early = 0
    for (const batch of batches) {
      let member = this.members.get(batch)
      if (!member) this.members.set(batch, member = { batch, version: -1, start: 0, count: 0, look: '', albedo: Color3.White(), since: this.frame, left: 0, bundle: null })
      if (member.bundle || member.left >= RESTLESS) continue
      if (batch.version !== member.version) { member.version = batch.version; member.since = this.frame; if (batch.isAtRest()) this.early++; continue }
      if (!batch.isAtRest()) continue
      if (this.frame - member.since < quiet) { this.early++; continue }
      const { mesh } = batch, look = lookOf(batch.shared), single = mesh.thinInstanceCount === 1
      if (!look || mesh.getTotalVertices() * mesh.thinInstanceCount > (single ? LARGE_SINGLE : LARGE) || !mesh.isVerticesDataPresent(VertexBuffer.NormalKind) || !mesh.getIndices()?.length) continue
      // Many copies of something with textures are drawn best as they are.
      if (look.startsWith(SURFACE) && !mesh.isVerticesDataPresent(VertexBuffer.UVKind)) continue
      if (isTextured(batch.shared as PBRMaterial) && (!single || !mesh.isVerticesDataPresent(VertexBuffer.UVKind) || mesh.isVerticesDataPresent(VertexBuffer.TangentKind))) continue
      member.look = look
      member.albedo = look.startsWith(SURFACE) ? Color3.White() : (batch.shared as PBRMaterial).albedoColor.clone()
      const { m } = batch.parts()[0]!.world, distance = batch.drawDistance ? DISTANCES.find(d => d >= batch.drawDistance) ?? batch.drawDistance : 0
      const key = [Math.floor(m[12]! / CELL), Math.floor(m[14]! / CELL), +batch.castShadows, +batch.receiveShadows, mesh.sideOrientation, mesh.layerMask, distance, look].join('|')
      const group = groups.get(key)
      if (group) group.push(member); else groups.set(key, [member])
    }
    for (const group of groups.values()) {
      let some: Member[] = [], vertices = 0
      for (const member of group) {
        const size = member.batch.mesh.getTotalVertices() * member.batch.mesh.thinInstanceCount
        if (vertices + size > FULL) { this.queue.push(some); some = []; vertices = 0 }
        some.push(member); vertices += size
      }
      this.queue.push(some)
    }
    this.queue = this.queue.filter(g => g.length > 1)
  }

  /** What is taken from the end is built first. */
  private nearestLast(eye: Vector3): void {
    const away = new Map(this.queue.map(group => { const m = group[0]!.batch.parts()[0]?.world.m; return [group, m ? (m[12]! - eye.x) ** 2 + (m[14]! - eye.z) ** 2 : Infinity] as const }))
    this.queue.sort((a, b) => away.get(b)! - away.get(a)!)
  }

  private build(group: Member[]): void {
    const members = group.filter(m => this.members.get(m.batch) === m && !m.bundle && this.fits(m) && m.batch.isAtRest())
    if (members.length < 2) return
    const bundle = new Bundle(this.scene, members, this.material(members[0]!), Math.max(...members.map(m => m.batch.drawDistance)), this.keepVertices)
    for (const m of members) m.bundle = bundle
    bundle.mesh.isVisible = false
    this.bundles.add(bundle)
    this.byMesh.set(bundle.mesh, bundle)
  }
  /** Its shader compiles in the background; until then the batches go on. */
  private activate(bundle: Bundle): void {
    if (!bundle.mesh.isReady(true)) return
    bundle.live = true
    bundle.mesh.isVisible = true
    for (const { batch } of bundle.members) this.shadows.setCaster(batch.mesh, false)
    this.shadows.setCaster(bundle.mesh, bundle.members[0]!.batch.castShadows)
    this.dirty = true
  }

  private material(member: Member): PBRMaterial {
    if (member.look.startsWith(SURFACE)) return member.batch.shared as PBRMaterial
    let entry = this.materials.get(member.look)
    if (!entry) {
      const scene = this.scene as unknown as { _blockMaterialDirtyMechanism: boolean }, blocked = scene._blockMaterialDirtyMechanism
      // Nothing uses it yet.
      scene._blockMaterialDirtyMechanism = true
      try {
        // Textures are shared, not copied, so cloning must not see them.
        const source = member.batch.shared as PBRMaterial, textures = TEXTURES.map(t => source[t])
        for (const t of TEXTURES) source[t] = null
        const material = source.clone('__bundle')
        TEXTURES.forEach((t, i) => { source[t] = material[t] = textures[i]! })
        material.albedoColor = Color3.White()
        material.doNotSerialize = true
        this.materials.set(member.look, entry = { material, users: 0 })
      } finally { scene._blockMaterialDirtyMechanism = blocked }
    }
    entry.users++
    return entry.material
  }
  private dispose(bundle: Bundle): void {
    this.bundles.delete(bundle)
    this.byMesh.delete(bundle.mesh)
    this.shadows.setCaster(bundle.mesh, false)
    for (const [look, entry] of this.materials) if (entry.material === bundle.mesh.material && !--entry.users) { this.materials.delete(look); entry.material.dispose(false, false) }
    bundle.mesh.dispose(false, false)
  }
  clear(): void {
    for (const bundle of [...this.bundles]) this.dispose(bundle)
    this.members.clear()
    this.queue = []
  }
}
