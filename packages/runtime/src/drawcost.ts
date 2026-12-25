import type { Matrix } from '@babylonjs/core/Maths/math.vector'
import type { Effect } from '@babylonjs/core/Materials/effect'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import type { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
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
