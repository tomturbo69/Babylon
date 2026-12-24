import { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator'
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { PointLight } from '@babylonjs/core/Lights/pointLight'
import type { SpotLight } from '@babylonjs/core/Lights/spotLight'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { LogFn } from './log'

type ShadowCastingLight = DirectionalLight | PointLight | SpotLight
/** Each map takes one or two of the 16 texture units a WebGL2 fragment shader has. */
const MAX_SHADOW_LIGHTS = 4

/** Keeps the set of casters in sync across all shadow-casting lights. */
export class ShadowController {
  private readonly generators = new Map<ShadowCastingLight, ShadowGenerator>()
  private readonly casters = new Set<AbstractMesh>()
  constructor(private readonly supported: boolean, private readonly log: LogFn) {}

  setLight(light: ShadowCastingLight, casts: boolean): void {
    const existing = this.generators.get(light)
    if (!casts) { if (existing) this.removeLight(light); return }
    if (existing || !this.supported) return
    if (this.generators.size >= MAX_SHADOW_LIGHTS) { this.log('warn', `Only ${MAX_SHADOW_LIGHTS} lights can cast shadows; '${light.name}' will not.`); return }
    const generator = this.create(light)
    this.generators.set(light, generator)
    for (const mesh of this.casters) generator.addShadowCaster(mesh, false)
  }
  private create(light: ShadowCastingLight): ShadowGenerator {
    if (light instanceof DirectionalLight && CascadedShadowGenerator.IsSupported) {
      const csm = new CascadedShadowGenerator(2048, light)
      csm.numCascades = 3
      csm.lambda = 0.85
      csm.stabilizeCascades = true
      csm.shadowMaxZ = 120
      csm.cascadeBlendPercentage = 0.08
      csm.filter = ShadowGenerator.FILTER_PCF
      csm.bias = 0.004
      csm.normalBias = 0.015
      return csm
    }
    const generator = new ShadowGenerator(light instanceof PointLight ? 512 : 1024, light)
    // Cube maps have no hardware comparison sampling.
    generator.filter = light instanceof PointLight ? ShadowGenerator.FILTER_POISSONSAMPLING : ShadowGenerator.FILTER_PCF
    generator.bias = light instanceof PointLight ? 0.01 : 0.0005
    generator.normalBias = 0.01
    return generator
  }
  removeLight(light: ShadowCastingLight): void { this.generators.get(light)?.dispose(); this.generators.delete(light) }
  setCaster(mesh: AbstractMesh, casts: boolean): void {
    if (casts === this.casters.has(mesh)) return
    if (casts) this.casters.add(mesh); else this.casters.delete(mesh)
    for (const g of this.generators.values()) casts ? g.addShadowCaster(mesh, false) : g.removeShadowCaster(mesh, false)
  }
  get lightCount(): number { return this.generators.size }
  dispose(): void { for (const g of this.generators.values()) g.dispose(); this.generators.clear(); this.casters.clear() }
}
