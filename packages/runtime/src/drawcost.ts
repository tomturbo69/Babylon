import type { Matrix } from '@babylonjs/core/Maths/math.vector'
import type { Effect } from '@babylonjs/core/Materials/effect'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import type { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
import type { Material } from '@babylonjs/core/Materials/material'
import type { Scene } from '@babylonjs/core/scene'
import type { Light } from '@babylonjs/core/Lights/light'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { SubMesh } from '@babylonjs/core/Meshes/subMesh'

/** What Babylon keeps for a sub-mesh and a pass. */
interface Wrapper { effect: Effect | null; _wasPreviouslyReady: boolean; _wasPreviouslyUsingInstances: boolean; _forceRebindOnNextCall: boolean; checked?: number; checkedFor?: unknown }
interface Drawn { _drawWrapper: Wrapper; materialDefines: { isDirty: boolean } | null; effect: Effect | null }
interface Pbr {
  isReadyForSubMesh(mesh: AbstractMesh, subMesh: SubMesh, useInstances?: boolean): boolean
  bindForSubMesh(world: Matrix, mesh: Mesh, subMesh: SubMesh): void
}

/** Frames until a surface that was ready is examined thoroughly again. Anything set on a material is noticed at once all the same. */
const TRUST = 16

/**
 * Babylon asks every surface in every frame whether its shader and textures are there, and sends lights, fog and exposure to the graphics
 * card again for every object. With hundreds of objects that is most of the work of a frame. Here what is known is not asked again, and
 * what the shader already has is not sent again. For that to happen often, objects of the same material should be drawn one after another.
 */
export function speedUpDrawing(): void {
  let base = PBRMaterial.prototype as unknown as Pbr
  while (!Object.hasOwn(base, 'bindForSubMesh')) base = Object.getPrototypeOf(base) as Pbr
  const own = base as Pbr & { fast?: true }
  if (own.fast) return
  own.fast = true
  const isReady = base.isReadyForSubMesh, bind = base.bindForSubMesh

  base.isReadyForSubMesh = function (this: PBRMaterial, mesh, subMesh, useInstances) {
    const s = subMesh as unknown as Drawn, w = s._drawWrapper, frame = this.getScene().getFrameId()
    if (w.effect && w._wasPreviouslyReady && w._wasPreviouslyUsingInstances === !!useInstances && w.checkedFor === this && s.materialDefines && !s.materialDefines.isDirty && !this.checkReadyOnEveryCall && frame - w.checked! < TRUST && frame >= w.checked!) return true
    const ready = isReady.call(this, mesh, subMesh, useInstances)
    // Not all of them in the same frame.
    if (ready) { w.checked = frame - (mesh.uniqueId % (TRUST / 2)); w.checkedFor = this }
    return ready
  }

  let lastMaterial: unknown = null, lastEffect: unknown = null, lastPass = -1, lastLights: readonly Light[] = [], lastShadows = false
  base.bindForSubMesh = function (this: PBRMaterial, world, mesh, subMesh) {
    const scene = this.getScene(), { effect } = subMesh, pass = scene.getRenderId(), lights = mesh.lightSources
    const same = lastMaterial === this && lastEffect === effect && lastPass === pass && lastShadows === mesh.receiveShadows && effect !== null
      && !scene.isCachedMaterialInvalid(this, effect, mesh.visibility) && !(subMesh as unknown as Drawn)._drawWrapper._forceRebindOnNextCall
      && lights.length === lastLights.length && lights.every((l, i) => l === lastLights[i])
    lastMaterial = this; lastEffect = effect; lastPass = pass; lastLights = lights; lastShadows = mesh.receiveShadows
    if (!same || this.isFrozen) { bind.call(this, world, mesh, subMesh); return }
    // For a frozen material Babylon only sends what belongs to the mesh.
    this.checkReadyOnlyOnce = true
    try { bind.call(this, world, mesh, subMesh) } finally { this.checkReadyOnlyOnce = false }
  }
}

interface Cascaded { bindShadowLight(lightIndex: string, effect: Effect): void; _computeMatrices(): void }
/** The matrices of the cascades change once per frame at most, so every shader needs them once per frame and not once per object. */
export function bindCascadesOnce(csm: CascadedShadowGenerator): void {
  const c = csm as unknown as Cascaded, bind = c.bindShadowLight.bind(csm), compute = c._computeMatrices.bind(csm), scene = csm.getLight().getScene()
  const known = new WeakMap<Effect, { version: number; index: string; frame: number }>()
  let version = 0
  c._computeMatrices = () => { version++; compute() }
  c.bindShadowLight = (index, effect) => {
    const k = known.get(effect), frame = scene.getFrameId()
    if (k && k.version === version && k.index === index && k.frame === frame && scene.shadowsEnabled && csm.getLight().shadowEnabled) { effect.setDepthStencilTexture(`shadowTexture${index}`, csm.getShadowMap()); return }
    if (k) { k.version = version; k.index = index; k.frame = frame } else known.set(effect, { version, index, frame })
    bind(index, effect)
  }
}

let quiet = false
/**
 * A copy of a material sets some hundred properties one after the other, and Babylon asks all meshes of the scene each time whether they
 * use it. In a city that takes a third of a second, although nothing can use a copy that is still being made.
 */
export function copyMaterialsQuietly(): void {
  if (quiet) return
  quiet = true
  const { clone } = PBRMaterial.prototype
  PBRMaterial.prototype.clone = function (...args) {
    // The public property would mark every material when it is switched back.
    const scene = this.getScene() as unknown as { _blockMaterialDirtyMechanism: boolean }, blocked = scene._blockMaterialDirtyMechanism
    scene._blockMaterialDirtyMechanism = true
    try { return clone.apply(this, args) } finally { scene._blockMaterialDirtyMechanism = blocked }
  }
}

/**
 * When something about the surroundings changes, such as the reflections, Babylon searches all meshes once for each material. In a city
 * that takes a third of a second. Here the meshes are sorted by material once, and each material only looks at its own.
 */
export function markMaterialsAtOnce(scene: Scene): void {
  const mark = scene.markAllMaterialsAsDirty.bind(scene)
  scene.markAllMaterialsAsDirty = (flag, predicate) => {
    if (scene.blockMaterialDirtyMechanism) return
    const all = scene.meshes, users = new Map<Material, Set<AbstractMesh>>()
    for (const mesh of all) for (const subMesh of mesh.subMeshes ?? []) {
      const wrappers = (subMesh as unknown as { _drawWrappers: unknown[] })._drawWrappers
      for (let pass = 0; pass < wrappers.length; pass++) {
        const material = wrappers[pass] ? subMesh.getMaterial(true, pass) : null
        if (!material) continue
        const own = users.get(material)
        if (own) own.add(mesh); else users.set(material, new Set([mesh]))
      }
    }
    try {
      mark(flag, material => {
        if (predicate && !predicate(material)) return false
        scene.meshes = [...users.get(material) ?? []]
        return true
      })
    } finally { scene.meshes = all }
  }
}
