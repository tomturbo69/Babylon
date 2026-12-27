import type { Material } from '@babylonjs/core/Materials/material'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import type { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { ShadowDepthWrapper } from '@babylonjs/core/Materials/shadowDepthWrapper'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import type { Scene } from '@babylonjs/core/scene'
import type { AssetSource } from './assets'
import thaiSigns from './thai-signs.jpg?inline'
import weatheringAtlas from './weathering.png?inline'
import { builtinMaterial, builtinPixels } from './builtin'
import { completeMaterial } from './defaults'
import type { LogFn } from './log'
import { parseShaderLog, SurfaceShaderPlugin, validateSurfaceShader, writesAlpha } from './shaderPlugin'
import { packStack, stackKey, TileStackPlugin } from './tilestack'
import { createImageTexture, createPixelTexture, createProceduralTexture, createSolidTexture, type ProceduralTextureDef } from './textures'
import type { CompiledShader, MaterialDef } from './types'

const MAX_LIGHTS = 8
export const linearColor = (hex: string | undefined, fallback = '#ffffff'): Color3 =>
  Color3.FromHexString(hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex : fallback).toLinearSpace()

/**
 * Babylon drops the specular term when every light has pure black specular, and clear coat then reads uninitialised values
 * (seen as solid white). An imperceptible amount keeps the term.
 */
export const safeSpecular = (c: Color3): Color3 => new Color3(Math.max(c.r, 1e-4), Math.max(c.g, 1e-4), Math.max(c.b, 1e-4))

type Slot = 'albedoTexture' | 'bumpTexture' | 'metallicTexture' | 'emissiveTexture'
const SLOTS: [Slot, 'albedoTexture' | 'normalTexture' | 'ormTexture' | 'emissiveTexture'][] = [
  ['albedoTexture', 'albedoTexture'], ['bumpTexture', 'normalTexture'], ['metallicTexture', 'ormTexture'], ['emissiveTexture', 'emissiveTexture'],
]
interface MeshInternals { _internalAbstractMeshDataInfo: { _material: Material | null; _sideOrientationHint: boolean }; _setMaterial(value: Material | null): void }
/** The material Babylon has for the mesh. `mesh.material` may be intercepted by the Batcher; these two never are. */
export const getMaterial = (mesh: AbstractMesh): Material | null => (mesh as unknown as MeshInternals)._internalAbstractMeshDataInfo._material ?? null
export function setMaterial(mesh: AbstractMesh, value: Material | null): void {
  const m = mesh as unknown as MeshInternals
  // Same as Babylon's setter: the mesh decides about its front side.
  if (value && (getMaterial(mesh)?.sideOrientation === null || m._internalAbstractMeshDataInfo._sideOrientationHint)) value.sideOrientation = null
  m._setMaterial(value)
}

type Defines = { markAllAsDirty?: unknown }
interface DrawWrapper { defines: Defines | string | null; materialContext: unknown }
interface MaterialInternals { meshMap: Record<string, AbstractMesh | undefined> | null; _materialContext: unknown; _blockDirtyMechanism: boolean; _drawCacheVersion: number; _markAllSubMeshesAsDirty(func: (defines: Defines) => void): void }
/** Babylon asks every mesh of the scene whenever any property of a material changes, which is quadratic when many materials change. */
function visitOwnMeshesOnly(material: Material): void {
  const m = material as unknown as MaterialInternals
  if (!m.meshMap) return
  m._markAllSubMeshesAsDirty = func => {
    m._drawCacheVersion++
    if (material.getScene().blockMaterialDirtyMechanism || m._blockDirtyMechanism) return
    for (const id in m.meshMap) for (const sub of m.meshMap[id]?.subMeshes ?? []) {
      for (const wrapper of (sub as unknown as { _drawWrappers: (DrawWrapper | undefined)[] })._drawWrappers) {
        if (wrapper?.defines && typeof wrapper.defines === 'object' && wrapper.defines.markAllAsDirty && wrapper.materialContext === m._materialContext) func(wrapper.defines)
      }
    }
  }
}

interface OwnedTexture { key: string; texture: Texture }
let nextId = 1

/** The material written into one entity. Entities with equal ones are drawn together until something needs a separate copy. */
export class InlineMaterial {
  def!: MaterialDef
  /** Equal for materials that can be drawn together; null when this one cannot. */
  key: string | null = null
  /** The colour differs per instance and is not part of the key. */
  tinted = false
  /** Its private Babylon material, once it needed one. */
  own: StudioMaterial | null = null
  /** The definition `own` shows. */
  ownDef: MaterialDef | null = null
  /** A script holds on to `own` and may change it, so the entity keeps it for good. */
  locked = false
  blends = false
  constructor(readonly name: string, def: Partial<MaterialDef>) { this.update(def) }
  update(input: Partial<MaterialDef>): void {
    this.def = completeMaterial(input)
    this.blends = false
    // User shaders read the albedo before the instance colour could be applied.
    this.tinted = !this.def.shader
    this.key = this.def.alpha < 1 ? null : JSON.stringify(this.tinted ? { ...this.def, color: '' } : this.def)
  }
}

/** One PBR material built from a MaterialDef and updated in place. Only a change of shader replaces the Babylon object. */
export class StudioMaterial {
  readonly id = nextId++
  /** False while textures or the shader are still being fetched. */
  settled = true
  /** Everything was there at least once. */
  loaded = false
  pbr: PBRMaterial
  private def: MaterialDef | null = null
  private plugin: SurfaceShaderPlugin | null = null
  private shaderKey = ''
  private stack: TileStackPlugin | null = null
  private stackKey = ''
  private readonly owned = new Map<string, OwnedTexture>()
  private readonly meshes = new Set<AbstractMesh>()
  private sequence = 0
  private disposed = false
  /** Settles when the latest apply() finished. */
  ready: Promise<void> = Promise.resolve()

  constructor(readonly name: string, private readonly library: MaterialLibrary) { this.pbr = this.create() }

  private create(): PBRMaterial {
    const scene = this.library.scene as unknown as { _blockMaterialDirtyMechanism: boolean }
    const blocked = scene._blockMaterialDirtyMechanism
    // Nothing uses it yet. The public property would mark every material when it is switched back.
    scene._blockMaterialDirtyMechanism = true
    try { return this.construct() } finally { scene._blockMaterialDirtyMechanism = blocked }
  }
  private construct(): PBRMaterial {
    const pbr = new PBRMaterial(this.name, this.library.scene)
    pbr.maxSimultaneousLights = MAX_LIGHTS
    pbr.useRoughnessFromMetallicTextureAlpha = false
    pbr.useRoughnessFromMetallicTextureGreen = true
    pbr.useMetallnessFromMetallicTextureBlue = true
    pbr.useAmbientOcclusionFromMetallicTextureRed = true
    pbr.enableSpecularAntiAliasing = true
    // The editor's wireframe view covers materials that appear later.
    pbr.wireframe = this.library.wireframe
    visitOwnMeshesOnly(pbr)
    return pbr
  }

  assign(mesh: AbstractMesh): void { this.meshes.add(mesh); if (getMaterial(mesh) !== this.pbr) setMaterial(mesh, this.pbr) }
  unassign(mesh: AbstractMesh): void { this.meshes.delete(mesh); if (getMaterial(mesh) === this.pbr) setMaterial(mesh, null) }
  get useCount(): number { return this.meshes.size }

  apply(input: Partial<MaterialDef>): Promise<void> {
    const def = completeMaterial(input)
    this.def = def
    this.applyValues(def)
    const sequence = ++this.sequence
    const stale = () => this.disposed || sequence !== this.sequence
    this.settled = false
    this.ready = this.applyAssets(def, stale).finally(() => { if (!stale()) this.settled = this.loaded = true })
    return this.ready
  }
  /** Reloads every texture and the shader after a file change. */
  reload(): Promise<void> {
    if (!this.def) return Promise.resolve()
    this.shaderKey = ''
    this.stackKey = ''
    for (const [slot, owned] of this.owned) this.owned.set(slot, { ...owned, key: '' })
    return this.apply(this.def)
  }
  uses(path: string): boolean {
    const d = this.def
    return !!d && (d.shader === path || SLOTS.some(([, key]) => d[key] === path) || !!d.layers?.some(l => Object.values(l).includes(path)) || Object.values(d.shaderParams ?? {}).includes(path))
  }

  private applyValues(d: MaterialDef): void {
    const m = this.pbr
    m.albedoColor = linearColor(d.color)
    m.emissiveColor = linearColor(d.emissive, '#000000').scale(d.emissiveIntensity ?? 1)
    m.metallic = d.metallic
    m.roughness = d.roughness
    m.clearCoat.isEnabled = (d.clearCoat ?? 0) > 0
    m.clearCoat.intensity = d.clearCoat ?? 0
    m.clearCoat.roughness = d.clearCoatRoughness ?? 0
    m.useAlphaFromAlbedoTexture = d.albedoTexture === 'builtin:weathering.atlas'
    m.alpha = d.alpha
    m.unlit = d.unlit ?? false
    m.backFaceCulling = !d.doubleSided
    m.twoSidedLighting = !!d.doubleSided
    this.updateTransparency(d)
    for (const [slot] of SLOTS) this.applyTiling(this.owned.get(slot)?.texture, d)
    this.plugin?.setParams(d.shaderParams ?? {})
    if (d.layers?.length) this.stack?.set(d.layers, d.macroVariation ?? 0.25)
  }
  private updateTransparency(d: MaterialDef): void {
    const blend = this.pbr.useAlphaFromAlbedoTexture || d.alpha < 1 || (!!this.plugin?.isEnabled && writesAlpha(this.plugin.shader))
    this.pbr.transparencyMode = blend ? PBRMaterial.PBRMATERIAL_ALPHABLEND : PBRMaterial.PBRMATERIAL_OPAQUE
  }
  private applyTiling(texture: Texture | undefined, d: MaterialDef): void {
    if (texture) { texture.uScale = d.tiling?.u ?? 1; texture.vScale = d.tiling?.v ?? 1 }
  }

  private async applyAssets(d: MaterialDef, stale: () => boolean): Promise<void> {
    const { log } = this.library
    // A stack takes the place of the shader and the textures.
    if (d.layers?.length) d = { ...d, shader: '', albedoTexture: '', normalTexture: '', ormTexture: '', texturePattern: '' }
    if ((d.shader ?? '') !== this.shaderKey || !!d.layers?.length !== !!this.stack) {
      let shader: CompiledShader | null = null
      if (d.shader) {
        try { shader = await this.library.assets.json<CompiledShader>(d.shader) }
        catch (e) { log('error', (e as Error).message, { path: d.shader }) }
        if (stale()) return
      }
      this.replaceShader(d, shader)
    }
    await Promise.all(SLOTS.map(async ([slot, key]) => {
      const path = d[key] || (key === 'albedoTexture' && d.texturePattern ? `pattern:${d.texturePattern}` : '')
      if (path === (this.owned.get(slot)?.key ?? '')) return
      const texture = path ? await this.createTexture(path, stale, () => { if (this.owned.get(slot)?.texture === texture) this.setSlot(slot, '', null) }) : null
      if (stale()) { texture?.dispose(); return }
      this.setSlot(slot, path, texture)
      this.applyTiling(texture ?? undefined, d)
    }))
    if (stale()) return
    if (d.layers?.length) await this.applyStack(d, stale)
    if (stale() || !this.plugin) return
    const plugin = this.plugin
    await Promise.all(plugin.shader.textures.map(async ({ name }) => {
      const slot = `shader:${name}`, value = d.shaderParams?.[name], path = typeof value === 'string' ? value : ''
      if (path === (this.owned.get(slot)?.key ?? '')) return
      const texture = path ? await this.createTexture(path, stale, () => { if (this.owned.get(slot)?.texture === texture) { plugin.setTexture(name, null); this.release(slot) } }) : null
      if (stale()) { texture?.dispose(); return }
      plugin.setTexture(name, texture)
      this.release(slot)
      if (texture) this.owned.set(slot, { key: path, texture })
    }))
  }

  private async applyStack(d: MaterialDef, stale: () => boolean): Promise<void> {
    const layers = d.layers!, key = stackKey(layers)
    if (!this.stack || key === this.stackKey) return
    const textures = await packStack(layers, this.library.assets, this.library.scene, (path, message) => this.library.log('error', `Texture ${path}: ${message}`, { path }))
    if (stale()) { textures?.color.dispose(); textures?.data.dispose(); return }
    this.stackKey = key
    this.stack.setTextures(textures)
  }

  private setSlot(slot: Slot, key: string, texture: Texture | null): void {
    this.pbr[slot] = texture
    this.release(slot)
    if (texture) this.owned.set(slot, { key, texture })
  }
  private release(slot: string): void { this.owned.get(slot)?.texture.dispose(); this.owned.delete(slot) }

  private async createTexture(path: string, stale: () => boolean, onFailed: () => void): Promise<Texture | null> {
    const { scene, assets, log } = this.library
    if (path === 'builtin:weathering.atlas') {
      const texture = createImageTexture(weatheringAtlas, scene, onFailed)
      texture.hasAlpha = true
      return texture
    }
    if (path === 'builtin:thai.signs') return createImageTexture(thaiSigns, scene, onFailed)
    if (path.startsWith('builtin:')) {
      const pixels = builtinPixels(path)
      if (!pixels) log('error', `There is no built-in texture ${path}`)
      return pixels && createPixelTexture(path, pixels.data, pixels.size, pixels.gamma, scene)
    }
    if (path.startsWith('pattern:')) return createProceduralTexture({ pattern: path.slice(8), primary: '#38bdf8', secondary: '#0f172a' }, scene)
    if (path.endsWith('.tex.json')) {
      try { const def = await assets.json<ProceduralTextureDef>(path); return stale() ? null : createProceduralTexture(def, scene) }
      catch (e) { log('error', (e as Error).message, { path }); return null }
    }
    // A texture that never becomes ready would keep the mesh invisible, so a failed one is removed.
    return createImageTexture(assets.url(path), scene, message => { log('error', `Texture ${path}: ${message}`, { path }); queueMicrotask(onFailed) })
  }

  /** Plugins cannot be removed from a Babylon material, so a different shader needs a new one. */
  private replaceShader(d: MaterialDef, shader: CompiledShader | null): void {
    this.shaderKey = d.shader ?? ''
    if (!shader && !this.plugin && !this.stack && !d.layers?.length) return
    const old = this.pbr
    this.pbr = this.create()
    this.plugin = null
    // Its textures go with the old material. A plugin has to be there before the material is first used.
    this.stack = d.layers?.length ? new TileStackPlugin(this.pbr) : null
    this.stackKey = ''
    if (shader) this.attachShader(shader, d)
    for (const [slot] of SLOTS) { this.pbr[slot] = this.owned.get(slot)?.texture ?? null; old[slot] = null }
    for (const slot of [...this.owned.keys()]) if (slot.startsWith('shader:')) this.release(slot)
    this.applyValues(d)
    for (const mesh of this.meshes) setMaterial(mesh, this.pbr)
    disposeMaterial(old)
  }
  private attachShader(shader: CompiledShader, d: MaterialDef): void {
    const { log, scene } = this.library
    const path = d.shader!
    const invalid = validateSurfaceShader(shader, (scene.getEngine() as { _gl?: WebGL2RenderingContext })._gl)
    if (invalid.length) {
      for (const e of invalid) log('error', e.line ? `${path}:${e.line} ${e.message}` : `${path}: ${e.message}`, { path })
      return
    }
    let plugin: SurfaceShaderPlugin
    try { plugin = new SurfaceShaderPlugin(this.pbr, shader, this.library.white) }
    catch (e) { log('error', `Shader ${path}: ${String(e)}`, { path }); return }
    plugin.timeSource = this.library.time
    this.plugin = plugin
    // The generic depth material would cast the shadow of the undisplaced mesh.
    if (shader.vertex.trim()) this.pbr.shadowDepthWrapper = new ShadowDepthWrapper(this.pbr, scene)
    this.pbr.onError = (_effect, errors) => {
      if (!plugin.isEnabled) return
      // Valid on its own, so this is a conflict with Babylon's code; line numbers would not refer to the user's file.
      log('error', `Shader ${path} does not work with this material: ${parseShaderLog(errors)[0]?.message ?? errors.split('\n')[0]}`, { path })
      // Fall back to plain PBR so that the object stays visible. Deferred: Babylon is in the middle of preparing this effect.
      queueMicrotask(() => {
        plugin.disable()
        this.pbr.shadowDepthWrapper?.dispose()
        this.pbr.shadowDepthWrapper = null
        if (this.def && !this.disposed) this.updateTransparency(this.def)
      })
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const mesh of [...this.meshes]) this.unassign(mesh)
    for (const [slot] of SLOTS) this.pbr[slot] = null
    for (const slot of [...this.owned.keys()]) this.release(slot)
    disposeMaterial(this.pbr)
  }
}

function disposeMaterial(m: PBRMaterial): void {
  m.shadowDepthWrapper?.dispose()
  m.shadowDepthWrapper = null
  m.onError = null as never
  // Never force-dispose textures: the BRDF lookup and the environment are shared.
  m.dispose(false, false)
}

/** Creates every material the engine makes. *.mat.json materials are shared between all their users. */
export class MaterialLibrary {
  private readonly shared = new Map<string, StudioMaterial>()
  private readonly inline = new Set<StudioMaterial>()
  private whiteTexture: Texture | null = null
  constructor(readonly scene: Scene, readonly assets: AssetSource, readonly log: LogFn, readonly time: () => number) {}

  get white(): Texture { return (this.whiteTexture ??= createSolidTexture(this.scene, 255, 255, 255)) }

  get wireframe(): boolean {
    for (const m of [this.inline, this.shared]) for (const other of m.values()) return other.pbr.wireframe
    return false
  }

  /** The material of a *.mat.json file, or one that comes with the engine (`builtin:<name>`). */
  asset(path: string): StudioMaterial {
    let material = this.shared.get(path)
    if (!material) {
      material = new StudioMaterial(path, this)
      this.shared.set(path, material)
      this.loadShared(path, material)
    }
    return material
  }
  createInline(name: string, def: MaterialDef): StudioMaterial {
    const material = new StudioMaterial(name, this)
    this.inline.add(material)
    void material.apply(def)
    return material
  }
  /** The private copy of an inline material, up to date. */
  ownCopy(inline: InlineMaterial): StudioMaterial {
    if (!inline.own) inline.own = this.createInline(inline.name, inline.def)
    else if (inline.ownDef !== inline.def) void inline.own.apply(inline.def)
    inline.ownDef = inline.def
    return inline.own
  }
  private loadShared(path: string, material: StudioMaterial): void {
    const known = builtinMaterial(path)
    if (known) { void material.apply(known); return }
    material.settled = false
    material.ready = this.assets.json<MaterialDef>(path).then(
      def => { if (this.shared.get(path) === material) return material.apply(def) },
      e => { material.settled = material.loaded = true; this.log('error', (e as Error).message, { path }) },
    ) as Promise<void>
  }
  /** Disposes a material nothing uses any more. */
  releaseIfUnused(material: StudioMaterial): void {
    if (material.useCount > 0) return
    if (this.inline.delete(material)) material.dispose()
    else for (const [path, m] of this.shared) if (m === material) { this.shared.delete(path); material.dispose() }
  }
  async invalidate(path: string): Promise<void> {
    const shared = this.shared.get(path)
    if (shared) this.loadShared(path, shared)
    const users = [...this.shared.values(), ...this.inline].filter(m => m !== shared && m.uses(path))
    await Promise.all([shared?.ready, ...users.map(m => m.reload())])
  }
  dispose(): void {
    for (const m of [...this.shared.values(), ...this.inline]) m.dispose()
    this.shared.clear(); this.inline.clear()
    this.whiteTexture?.dispose(); this.whiteTexture = null
  }
}
