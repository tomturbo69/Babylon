import { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator'
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { PointLight } from '@babylonjs/core/Lights/pointLight'
import type { SpotLight } from '@babylonjs/core/Lights/spotLight'
import { Matrix } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { Scene } from '@babylonjs/core/scene'
import type { LogFn } from './log'

type ShadowCastingLight = DirectionalLight | PointLight | SpotLight
/** Each map takes one or two of the 16 texture units a WebGL2 fragment shader has. */
const MAX_SHADOW_LIGHTS = 4
/** Radius of the smallest shadow worth drawing, where 1 is half the width of a cascade. */
const SPECK = 0.0025

/**
 * Babylon draws every caster into every cascade. The cascades look along the light, so a caster matters only if it lies within the
 * sides of the box; how near or far it is does not count, because depth is clamped.
 */
function cullCascades(csm: CascadedShadowGenerator, scene: Scene): void {
  const map = csm.getShadowMap()!, visible: AbstractMesh[] = []
  map.getCustomRenderList = (_cascade, list, length) => {
    if (!list) return null
    // At this point the scene looks through the cascade.
    const { m } = scene.getTransformMatrix()
    const w = Math.hypot(m[0]!, m[4]!, m[8]!), h = Math.hypot(m[1]!, m[5]!, m[9]!)
    visible.length = 0
    for (let i = 0; i < length; i++) {
      const mesh = list[i]!, { centerWorld: c, radiusWorld: r } = mesh.getBoundingInfo().boundingSphere
      const x = c.x * m[0]! + c.y * m[4]! + c.z * m[8]! + m[12]!, y = c.x * m[1]! + c.y * m[5]! + c.z * m[9]! + m[13]!
      // Smaller than two or three texels: its shadow would only shimmer.
      if (r * Math.max(w, h) < SPECK) continue
      if (Math.abs(x) <= 1 + r * w && Math.abs(y) <= 1 + r * h) visible.push(mesh)
    }
    return visible
  }
}

interface CascadeInternals {
  _computeMatrices(): void
  _viewMatrices: Matrix[]; _projectionMatrices: Matrix[]; _transformMatrices: Matrix[]; _transformMatricesAsArray: Float32Array
}
interface MapInternals { _renderToTarget(face: number, postProcess: boolean, dump: boolean, layer?: number, pass?: number): void }
/** How far the last cascade may slide between two of its pictures, where 1 is half its width. */
const DRIFT = 0.05

/**
 * The last cascade holds most of the casters and is too far away for anyone to see it lag one frame. It is drawn every other frame
 * and keeps the matrices it was drawn with, so that its shadows stay in place. When the view turns fast it is drawn at once.
 */
export function restLastCascade(csm: CascadedShadowGenerator): void {
  const c = csm as unknown as CascadeInternals, map = csm.getShadowMap() as unknown as MapInternals, last = csm.numCascades - 1
  const compute = c._computeMatrices.bind(csm), render = map._renderToTarget.bind(map)
  const lists = [c._viewMatrices, c._projectionMatrices, c._transformMatrices], held = lists.map(() => new Matrix())
  let rested = true, draw = true
  c._computeMatrices = () => {
    compute()
    const now = c._transformMatrices[last]!.m, then = held[2]!.m
    draw = rested || Math.abs(now[12]! - then[12]!) > DRIFT || Math.abs(now[13]! - then[13]!) > DRIFT
    rested = !draw
    lists.forEach((list, k) => { if (draw) held[k]!.copyFrom(list[last]!); else list[last]!.copyFrom(held[k]!) })
    if (!draw) held[2]!.copyToArray(c._transformMatricesAsArray, last * 16)
  }
  map._renderToTarget = (face, postProcess, dump, layer = 0, ...rest) => { if (draw || layer !== last) render(face, postProcess, dump, layer, ...rest) }
}

/** Keeps the set of casters in sync across all shadow-casting lights. */
export class ShadowController {
  private readonly generators = new Map<ShadowCastingLight, ShadowGenerator>()
  private readonly casters = new Set<AbstractMesh>()
  constructor(private readonly supported: boolean, private readonly log: LogFn, private readonly playing = false) {}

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
      cullCascades(csm, light.getScene())
      // The editor may stop drawing after any frame, so there every frame has to be complete.
      if (this.playing) restLastCascade(csm)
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
