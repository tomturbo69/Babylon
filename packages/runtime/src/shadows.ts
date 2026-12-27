import { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator'
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { PointLight } from '@babylonjs/core/Lights/pointLight'
import type { SpotLight } from '@babylonjs/core/Lights/spotLight'
import { Matrix } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { Scene } from '@babylonjs/core/scene'
import { bindCascadesOnce } from './drawcost'
import type { LogFn } from './log'

type ShadowCastingLight = DirectionalLight | PointLight | SpotLight
/** Each map takes one or two of the 16 texture units a WebGL2 fragment shader has. */
const MAX_SHADOW_LIGHTS = 4
/** Radius of the smallest shadow worth drawing, where 1 is half the width of a cascade, from the nearest to the farthest. */
const SPECK = [0.0025, 0.005, 0.011]

/** How far a shadow starts behind what casts it, as a share of the depth of a cascade, from the nearest to the farthest. About the width of a texel near the camera, so that blades and pebbles have shadows, and more where texels are too coarse for them. */
const BIAS = [0.0005, 0.0007, 0.004]
/** Grass and pebbles are drawn into this many cascades: in the farthest a blade is much thinner than a texel. */
const FINE_CASCADES = 2

/** With more casters than this, only those near the camera are looked at in every picture. Which these are is found anew after so many pictures; metres to spare for tall things whose shadows reach into view, and for driving on. */
const MANY_CASTERS = 600, CLOSE_FRAMES = 40, CLOSE_SPARE = 160

/**
 * Babylon draws every caster into every cascade. The cascades look along the light, so a caster matters only if it lies within the
 * sides of the box; how near or far it is does not count, because depth is clamped.
 */
function cullCascades(csm: CascadedShadowGenerator, scene: Scene, fine: ReadonlySet<AbstractMesh>): void {
  const map = csm.getShadowMap()!, visible: AbstractMesh[] = [], close: AbstractMesh[] = []
  let age = 0, known: unknown = null, count = -1
  map.getCustomRenderList = (cascade, list, length) => {
    if (!list) return null
    const speck = SPECK[Math.min(cascade, SPECK.length - 1)]!
    csm.bias = BIAS[Math.min(cascade, BIAS.length - 1)]!
    // At this point the scene looks through the cascade.
    const { m } = scene.getTransformMatrix()
    const w = Math.hypot(m[0]!, m[4]!, m[8]!), h = Math.hypot(m[1]!, m[5]!, m[9]!)
    // Of the thousands of casters in a town only those within reach of the shadows are looked at, and the others now and then.
    const eye = scene.activeCamera?.globalPosition
    if (length < MANY_CASTERS || !eye) { close.length = 0; for (let i = 0; i < length; i++) close.push(list[i]!); count = -1 }
    else if (known !== list || count !== length || age++ >= CLOSE_FRAMES) {
      known = list; count = length; age = 0; close.length = 0
      const far = csm.shadowMaxZ + CLOSE_SPARE
      for (let i = 0; i < length; i++) {
        const mesh = list[i]!, { centerWorld: c, radiusWorld: r } = mesh.getRawBoundingInfo().boundingSphere, x = c.x - eye.x, z = c.z - eye.z
        if (x * x + z * z < (far + r) ** 2) close.push(mesh)
      }
    }
    visible.length = 0
    for (const mesh of close) {
      if (mesh.isDisposed() || (cascade >= FINE_CASCADES && fine.has(mesh))) continue
      const { centerWorld: c, radiusWorld: r } = mesh.getBoundingInfo().boundingSphere
      const x = c.x * m[0]! + c.y * m[4]! + c.z * m[8]! + m[12]!, y = c.x * m[1]! + c.y * m[5]! + c.z * m[9]! + m[13]!
      // Smaller than two or three texels: its shadow would only shimmer.
      if (r * Math.max(w, h) < speck) continue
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
/** How far a cascade may slide between two of its pictures, where 1 is half its width. */
const DRIFT = 0.05
/** Milliseconds a cascade lasts, from the nearest to the farthest. Half a frame less than what is wanted, because frames are not exact. */
const LAST = [0, 12, 28]

/**
 * The farther a cascade, the more casters it holds and the less anyone sees it lag a moment. So the nearest one is drawn in every frame,
 * the others when their time has come, never two of them in the same frame, and never one in two frames in a row. A resting cascade
 * keeps the matrices it was drawn with, so that its shadows stay in place. When the view turns fast it is drawn at once.
 */
export function restCascades(csm: CascadedShadowGenerator, clock: () => number = () => performance.now()): void {
  const c = csm as unknown as CascadeInternals, map = csm.getShadowMap() as unknown as MapInternals
  const compute = c._computeMatrices.bind(csm), render = map._renderToTarget.bind(map)
  const lists = () => [c._viewMatrices, c._projectionMatrices, c._transformMatrices]
  const layers = Array.from({ length: csm.numCascades }, () => ({ held: [new Matrix(), new Matrix(), new Matrix()], drawn: -Infinity, rested: true, draw: true }))
  c._computeMatrices = () => {
    compute()
    const now = clock()
    let busy = false
    // The farthest first: it waits longest, so its turn must not be lost.
    for (let k = layers.length - 1; k >= 0; k--) {
      const l = layers[k]!, m = c._transformMatrices[k]!.m, then = l.held[2]!.m
      const jumped = l.drawn === -Infinity || Math.abs(m[12]! - then[12]!) > DRIFT || Math.abs(m[13]! - then[13]!) > DRIFT
      l.draw = k === 0 || jumped || (!busy && l.rested && now - l.drawn >= LAST[Math.min(k, LAST.length - 1)]!)
      l.rested = !l.draw
      if (l.draw) { if (k) busy = true; l.drawn = now }
      lists().forEach((list, i) => { if (l.draw) l.held[i]!.copyFrom(list[k]!); else list[k]!.copyFrom(l.held[i]!) })
      if (!l.draw) l.held[2]!.copyToArray(c._transformMatricesAsArray, k * 16)
    }
  }
  map._renderToTarget = (face, postProcess, dump, layer = 0, ...rest) => { if (layers[layer]?.draw ?? true) render(face, postProcess, dump, layer, ...rest) }
}

/** The bounds of all casters only tell how deep the maps have to be, so they need not be collected from thousands of casters in every frame. */
function boundSeldom(csm: CascadedShadowGenerator): void {
  const c = csm as unknown as { _computeShadowCastersBoundingInfo(): void }, compute = c._computeShadowCastersBoundingInfo.bind(csm)
  let n = 0
  c._computeShadowCastersBoundingInfo = () => { if (n++ % 16 === 0) compute() }
}

/** Metres from the camera. */
const SHADOWS = 120

/** Keeps the set of casters in sync across all shadow-casting lights. */
export class ShadowController {
  private readonly generators = new Map<ShadowCastingLight, ShadowGenerator>()
  private readonly casters = new Set<AbstractMesh>()
  /** Casters made of many tiny shapes. Only the sun draws them, and only near the camera. */
  private readonly fine = new Set<AbstractMesh>()
  constructor(private readonly supported: boolean, private readonly log: LogFn, private readonly playing = false) {}

  setLight(light: ShadowCastingLight, casts: boolean): void {
    const existing = this.generators.get(light)
    if (!casts) { if (existing) this.removeLight(light); return }
    if (existing || !this.supported) return
    if (this.generators.size >= MAX_SHADOW_LIGHTS) { this.log('warn', `Only ${MAX_SHADOW_LIGHTS} lights can cast shadows; '${light.name}' will not.`); return }
    const generator = this.create(light)
    this.generators.set(light, generator)
    for (const mesh of this.casters) generator.addShadowCaster(mesh, false)
    if (generator instanceof CascadedShadowGenerator) for (const mesh of this.fine) generator.addShadowCaster(mesh, false)
  }
  private create(light: ShadowCastingLight): ShadowGenerator {
    if (light instanceof DirectionalLight && CascadedShadowGenerator.IsSupported) {
      const csm = new CascadedShadowGenerator(2048, light)
      csm.numCascades = 3
      csm.lambda = 0.85
      csm.stabilizeCascades = true
      csm.shadowMaxZ = SHADOWS * this.reach
      csm.cascadeBlendPercentage = 0.08
      csm.filter = ShadowGenerator.FILTER_PCF
      csm.normalBias = 0.015
      cullCascades(csm, light.getScene(), this.fine)
      // The editor may stop drawing after any frame, so there every frame has to be complete.
      if (this.playing) restCascades(csm)
      bindCascadesOnce(csm)
      if (this.playing) boundSeldom(csm)
      return csm
    }
    const generator = new ShadowGenerator(light instanceof PointLight ? 512 : 1024, light)
    // Cube maps have no hardware comparison sampling.
    generator.filter = light instanceof PointLight ? ShadowGenerator.FILTER_POISSONSAMPLING : ShadowGenerator.FILTER_PCF
    generator.bias = light instanceof PointLight ? 0.01 : 0.0005
    generator.normalBias = 0.01
    return generator
  }
  private reach = 1
  /** Shortens the distance up to which the sun casts shadows; 1 = all of it. */
  setReach(share: number): void {
    this.reach = share
    for (const g of this.generators.values()) if (g instanceof CascadedShadowGenerator) g.shadowMaxZ = SHADOWS * share
  }
  removeLight(light: ShadowCastingLight): void { this.generators.get(light)?.dispose(); this.generators.delete(light) }
  setCaster(mesh: AbstractMesh, casts: boolean): void {
    if (casts === this.casters.has(mesh)) return
    if (casts) this.casters.add(mesh); else this.casters.delete(mesh)
    for (const g of [...this.generators.values(), ...this.guests]) casts ? g.addShadowCaster(mesh, false) : g.removeShadowCaster(mesh, false)
  }
  /** The same for grass and pebbles. */
  setFineCaster(mesh: AbstractMesh, casts: boolean): void {
    if (casts === this.fine.has(mesh)) return
    if (casts) this.fine.add(mesh); else this.fine.delete(mesh)
    for (const g of this.generators.values()) if (g instanceof CascadedShadowGenerator) casts ? g.addShadowCaster(mesh, false) : g.removeShadowCaster(mesh, false)
  }
  /** Generators that others own but that draw the same casters. */
  private readonly guests = new Set<ShadowGenerator>()
  follow(guest: ShadowGenerator): void { this.guests.add(guest); for (const mesh of this.casters) guest.addShadowCaster(mesh, false) }
  unfollow(guest: ShadowGenerator): void { this.guests.delete(guest) }
  get lightCount(): number { return this.generators.size }
  dispose(): void { for (const g of this.generators.values()) g.dispose(); this.generators.clear(); this.casters.clear(); this.fine.clear() }
}
