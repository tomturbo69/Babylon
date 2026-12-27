import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { Constants } from '@babylonjs/core/Engines/constants'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import type { Effect } from '@babylonjs/core/Materials/effect'
import type { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { Scene } from '@babylonjs/core/scene'
import { describe, expect, it } from 'vitest'
import { bindCascadesOnce, copyMaterialsQuietly, markMaterialsAtOnce } from '../src/drawcost'

describe('drawing with less work', () => {
  it('tells every material that something has changed, and only its own meshes', () => {
    const scene = new Scene(new NullEngine()), names = ['a', 'b', 'c'], marked: string[] = []
    names.forEach(name => {
      const box = CreateBox(name, {}, scene), sub = box.subMeshes[0]!
      box.material = new PBRMaterial(name, scene)
      // As if it had been drawn before.
      const wrapper = (sub as unknown as { _getDrawWrapper(pass?: number, create?: boolean): { defines: unknown; materialContext: unknown } })._getDrawWrapper(undefined, true)
      wrapper.defines = { markAllAsDirty() {}, markAsTexturesDirty() { marked.push(name) } }
      wrapper.materialContext = (box.material as unknown as { _materialContext: unknown })._materialContext
    })
    const { meshes } = scene
    markMaterialsAtOnce(scene)
    scene.markAllMaterialsAsDirty(Constants.MATERIAL_TextureDirtyFlag)
    expect(marked).toEqual(names)
    expect(scene.meshes).toBe(meshes)
    marked.length = 0
    scene.markAllMaterialsAsDirty(Constants.MATERIAL_TextureDirtyFlag, m => m.name === 'b')
    expect(marked).toEqual(['b'])
    marked.length = 0
    scene.blockMaterialDirtyMechanism = true
    scene.markAllMaterialsAsDirty(Constants.MATERIAL_TextureDirtyFlag)
    expect(marked).toEqual([])
  })

  it('copies a material without asking every mesh whether it uses the copy', () => {
    copyMaterialsQuietly()
    const scene = new Scene(new NullEngine()), box = CreateBox('box', {}, scene), { subMeshes } = box, m = new PBRMaterial('m', scene)
    m.albedoColor.set(0.1, 0.2, 0.3); m.roughness = 0.7; m.clearCoat.isEnabled = true
    let asked = 0
    Object.defineProperty(box, 'subMeshes', { get: () => { asked++; return subMeshes } })
    const copy = m.clone('copy')
    expect(asked).toBe(0)
    expect([copy.name, copy.albedoColor.g, copy.roughness, copy.clearCoat.isEnabled]).toEqual(['copy', 0.2, 0.7, true])
    copy.roughness = 0.4
    expect(asked).toBeGreaterThan(0)
  })

  it('sends the cascades to each shader once per frame, and again when they have moved', () => {
    let frame = 1, sent = 0, textures = 0
    const scene = { getFrameId: () => frame, shadowsEnabled: true }
    const csm = { getLight: () => ({ getScene: () => scene, shadowEnabled: true }), getShadowMap: () => null, bindShadowLight() { sent++ }, _computeMatrices() {} }
    bindCascadesOnce(csm as unknown as CascadedShadowGenerator)
    const shader = () => ({ setDepthStencilTexture() { textures++ } }) as unknown as Effect, a = shader(), b = shader()
    const bind = (effect: Effect) => csm.bindShadowLight.call(csm, ...(['0', effect] as unknown as []))
    bind(a); bind(a); bind(b); bind(a)
    expect([sent, textures]).toEqual([2, 2])
    csm._computeMatrices()
    bind(a)
    expect(sent).toBe(3)
    frame++
    bind(a)
    expect(sent).toBe(4)
  })
})
