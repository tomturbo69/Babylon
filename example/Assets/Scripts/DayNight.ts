import { Color3, ColorCurves, PBRMaterial, Vector3, type HDRCubeTexture, type TransformNode } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { Rain } from './lib/rain'
import { town } from './lib/town'
import { G } from './lib/state'
import { clamp } from './lib/util'

const linear = (hex: string) => Color3.FromHexString(hex).toLinearSpace()
// Babylon wants the fog as it looks on screen and converts it itself.
const DAY = { fog: Color3.FromHexString('#a3b6c4'), sun: linear('#fff0d8'), ambient: linear('#fff1de') }
const DUSK = { fog: Color3.FromHexString('#b08f92'), sun: linear('#ffa458'), ambient: linear('#e4d0c2') }
const NIGHT_BKK = { fog: new Color3(0.072, 0.056, 0.05).toGammaSpace(), sun: linear('#9aa0c4'), ambient: linear('#6f6878') }, DAY_BKK = { fog: Color3.FromHexString('#b7bfc2'), sun: linear('#fff0d2'), ambient: linear('#fff3e0') }, DUSK_BKK = { fog: Color3.FromHexString('#b89a86'), sun: linear('#ffae60'), ambient: linear('#e8d3bd') }
const NIGHT = { fog: new Color3(0.062, 0.042, 0.082).toGammaSpace(), sun: linear('#8494d8'), ambient: linear('#5d5aa0') }
/** Compass direction of the moon, also in Sky.pbr.glsl. */
const MOON = Math.PI * 1.1
const IBL = { day: 'Assets/Textures/IblDay.hdr', dusk: 'Assets/Textures/IblDusk.hdr', night: 'Assets/Textures/IblNight.hdr', rain: 'Assets/Textures/IblRain.hdr' }

/** Moves the sun and tells the sky, street and building shaders what time it is through their emissive colour. */
export default class DayNight extends Behaviour {
  /** Time of day at the start, in hours. @range 0 24 0.25 */
  hour = 18.4
  /** Game minutes per real second. @range 0 60 0.5 */
  speed = 1

  /** 0 by day, 1 by night. */
  night = 0
  /** Showers; `rain.start()` in the console brings one at once. */
  rain!: Rain
  private shaded: PBRMaterial[] = []
  private sky: PBRMaterial | null = null
  private ibl = IBL.day
  private sea: TransformNode | null = null

  onStart() {
    const sky = this.find('Sky')
    for (const m of sky?.meshes ?? []) {
      // The camera stands inside the ball and takes it along, so that nobody flies out of the sky.
      m.applyFog = false
      // It only follows the camera when it hangs on nothing else.
      m.setParent(null)
      m.infiniteDistance = true
      m.alwaysSelectAsActiveMesh = true
      if (m.material) { m.material.backFaceCulling = false; m.material.disableDepthWrite = true }
    }
    this.sea = this.find('Sea')?.node ?? null
    const materials = this.scene.materials.filter((m): m is PBRMaterial => m instanceof PBRMaterial)
    this.sky = materials.find(m => m.name.includes('Materials/Sky.')) ?? null
    this.shaded = materials.filter(m => /Materials\/(Building_|Block_|Billboard_|Street\.|Airfield\.|Sea\.)/.test(m.name))
    this.rain = new Rain(this.scene)
    G.day = this
    // Ready before they are needed. Turned a little at once, because the first turn makes Babylon examine every material.
    for (const path of Object.values(IBL)) void this.world.prepareEnvironment(path).then(t => { if (t) (t as HDRCubeTexture).rotationY ||= 0.01 })
  }
  onDestroy() { this.rain?.dispose(); if (G.day === this) G.day = null }

  get clock(): string {
    const m = Math.floor(this.hour * 60) % 1440
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  }

  /** The picture as film would keep it: warm lights, cool shadows, and by night a touch of violet. */
  private readonly curves = new ColorCurves()
  private grade(dusk: number, wet: number) {
    const image = this.world.pipeline?.imageProcessing?.imageProcessingConfiguration
    if (!image) return
    const { curves, night } = this
    curves.globalSaturation = 14 - dusk * 6 - wet * 22 * (1 - night)
    curves.highlightsHue = 32; curves.highlightsDensity = (22 + dusk * 16) * (1 - night) * (1 - wet)
    // Bangkok's nights are lit by sodium lamps and shop windows, Miami's by neon.
    curves.shadowsHue = 215 + night * (town().bangkok ? -8 : 40); curves.shadowsDensity = (24 + night * (town().bangkok ? -8 : 12)) * (1 - dusk * 0.75)
    // The photograph of the evening sky is pink, which over streets of grey asphalt is too much.
    curves.midtonesHue = 88; curves.midtonesDensity = town().bangkok && this.ibl === IBL.dusk ? 38 * Math.max(dusk, 1 - night) * (night < 0.9 ? 1 : 0) : 0
    curves.midtonesSaturation = 6
    if (image.colorCurves !== curves) { image.colorCurves = curves; image.colorCurvesEnabled = true }
  }

  /** Turns the photograph in the reflections until its sun stands where the game's sun stands. */
  private turnReflections(sun: number) {
    const photo = this.scene.environmentTexture as HDRCubeTexture | null
    if (photo?.getClassName() !== 'HDRCubeTexture') return
    const light = photo.sphericalPolynomial
    if (!light) return
    const { x, z } = light, turn = Math.atan2(x.x + x.y + x.z, z.x + z.y + z.z) - sun
    if (Math.abs(photo.rotationY - turn) > 0.01) photo.rotationY = turn
  }

  onUpdate(dt: number) {
    if (G.started) this.hour = (this.hour + dt * this.speed / 60) % 24
    // Sunrise at 6, sunset at 20. It passes over the sea in the south.
    const angle = (this.hour - 6) / 14 * Math.PI, height = Math.sin(angle)
    const day = this.hour > 5 && this.hour < 21
    this.night = day ? 1 - clamp((height + 0.16) / 0.26, 0, 1) : 1
    const dusk = day ? clamp(1 - Math.abs(height - 0.12) / 0.42, 0, 1) * (1 - this.night) : 0
    const [d, e, n] = town().bangkok ? [DAY_BKK, DUSK_BKK, NIGHT_BKK] : [DAY, DUSK, NIGHT], mix = (k: 'fog' | 'sun' | 'ambient') => Color3.Lerp(Color3.Lerp(d[k], e[k], dusk), n[k], this.night)

    const { scene, light } = this
    const eye = G.camera?.node.position, { rain } = this, wet = rain.strength
    if (G.started) rain.update(dt, eye, Color3.Lerp(new Color3(0.55, 0.60, 0.66), new Color3(0.16, 0.16, 0.22), this.night))
    const haze = mix('fog'), grey = (haze.r + haze.g + haze.b) / 3 * 0.86
    scene.fogColor.copyFrom(Color3.Lerp(haze, new Color3(grey * 0.96, grey, grey * 1.05), wet * 0.85))
    scene.fogDensity = town().bangkok ? 0.00017 + 0.0015 * wet : 0.0008 + 0.0013 * wet
    // Reflections come from a photograph of a similar sky.
    const moon = this.night > 0.9
    const wanted = moon ? IBL.night : wet > 0.5 && this.night < 0.5 ? IBL.rain : dusk > 0.45 || this.night > 0.3 ? IBL.dusk : IBL.day
    if (wanted !== this.ibl) {
      this.ibl = wanted
      void this.world.setEnvironment({
        clearColor: '#9cc4e0', ambientIntensity: 0.12, ambientColor: '#dfeaff', iblIntensity: 0.95, iblTexture: wanted, skybox: false,
        fog: { enabled: true, color: '#b4cbdc', density: scene.fogDensity },
      })
    }
    this.turnReflections(moon ? MOON : 0.55 * Math.PI + 0.9 * Math.PI * clamp(angle / Math.PI, 0, 1))
    scene.environmentIntensity = 0.95 - this.night * 0.68 - dusk * 0.25 - wet * 0.22 * (1 - this.night)
    const ambient = scene.getLightByName('__ambient')
    if (ambient) { ambient.intensity = 0.27 - dusk * 0.06 + this.night * 0.19 + rain.flash * 2.4; ambient.diffuse.copyFrom(mix('ambient')) }
    if (light) {
      light.diffuse.copyFrom(mix('sun'))
      light.intensity = 0.75 * this.night + (4.9 + dusk) * (1 - this.night) * clamp(height * 2.2 + 0.3, 0.15, 1)
      light.intensity *= 1 - 0.82 * wet
    }
    // By night the same light is the moon, high in the south.
    const up = this.night > 0.5 ? 0.9 : Math.max(0.1, 1.12 * height), compass = this.night > 0.5 ? MOON : Math.PI * (0.55 + 0.9 * clamp(angle / Math.PI, 0, 1))
    const sun = new Vector3(Math.sin(compass) * Math.cos(up), Math.sin(up), Math.cos(compass) * Math.cos(up))
    this.node.rotation.set(Math.atan2(sun.y, Math.hypot(sun.x, sun.z)), Math.atan2(-sun.x, -sun.z), 0)
    this.grade(dusk, wet)
    this.sky?.emissiveColor.set(this.night, dusk, (0.55 + 0.9 * clamp(angle / Math.PI, 0, 1)) / 2)
    // The sky's own colour is free, so it says how overcast it is.
    // In the open country it also learns the colour of the haze: linear, as square roots in eight bits each, which are fine enough for the dark.
    const far = scene.fogColor.toLinearSpace(), bits = (v: number) => Math.round(Math.sqrt(clamp(v, 0, 1)) * 255)
    this.sky?.albedoColor.set(1 - wet, rain.flash, town().bangkok ? Math.max(2, bits(far.r) * 65536 + bits(far.g) * 256 + bits(far.b)) : 1)
    for (const m of this.shaded) m.emissiveColor.set(this.night, rain.wetness, 0)
    if (eye && this.sea) { this.sea.position.x = eye.x; this.sea.position.z = eye.z }
    if (eye) this.node.position.set(eye.x + sun.x * 120, 120, eye.z + sun.z * 120)
  }
}
