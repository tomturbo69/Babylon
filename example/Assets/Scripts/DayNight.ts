import { Color3, PBRMaterial, Texture, Vector3, type HDRCubeTexture, type TransformNode } from '@babylonjs/core'
import { Behaviour, type World } from '@studio/runtime'
import { landHeight } from './lib/land'
import { Rain } from './lib/rain'
import { dress } from './lib/surfaces'
import { town } from './lib/town'
import { G } from './lib/state'
import { clamp } from './lib/util'

const linear = (hex: string) => Color3.FromHexString(hex).toLinearSpace()
// Babylon wants the fog as it looks on screen and converts it itself.
const DAY = { fog: Color3.FromHexString('#a3b6c4'), sun: linear('#fff0d8'), ambient: linear('#fff1de') }
const DUSK = { fog: Color3.FromHexString('#b08f92'), sun: linear('#ffa458'), ambient: linear('#e4d0c2') }
const NIGHT_BKK = { fog: new Color3(0.072, 0.056, 0.05).toGammaSpace(), sun: linear('#9aa0c4'), ambient: linear('#6f6878') }, DAY_BKK = { fog: Color3.FromHexString('#b7bfc2'), sun: linear('#fff0d2'), ambient: linear('#fff3e0') }, DUSK_BKK = { fog: Color3.FromHexString('#b89a86'), sun: linear('#ffae60'), ambient: linear('#e8d3bd') }
const NIGHT = { fog: new Color3(0.062, 0.042, 0.082).toGammaSpace(), sun: linear('#8494d8'), ambient: linear('#5d5aa0') }
/** Colour of distance on a clear day. */
const CLEAR = Color3.FromHexString('#8fb3d8')
/** Compass direction of the moon, also in Sky.pbr.glsl. */
const MOON = Math.PI * 1.1
const IBL = { day: 'Assets/Textures/IblDay.hdr', dusk: 'Assets/Textures/IblDusk.hdr', night: 'Assets/Textures/IblNight.hdr', rain: 'Assets/Textures/IblRain.hdr' }

const LUT = { day: 'Assets/Textures/Luts/Day.cube', dusk: 'Assets/Textures/Luts/Dusk.cube', night: 'Assets/Textures/Luts/Night.cube', rain: 'Assets/Textures/Luts/Rain.cube' }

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
    dress(this.world)
    if (town().bangkok) {
      // The street lamps make the fog above the streets glow.
      const texture = new Texture(this.world.assets.url('Assets/Textures/BangkokLight.jpg'), this.scene, false, false)
      texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE
      this.lamps = { texture, x: -2050, z: -930, width: 4040, depth: 2020, color: new Color3(), height: 9 }
      this.onCleanup(() => { this.world.air.lamps = null; texture.dispose() })
    }
    G.day = this
    // Ready before they are needed. Turned a little at once, because the first turn makes Babylon examine every material.
    for (const path of Object.values(IBL)) void this.world.prepareEnvironment(path).then(t => { if (t) (t as HDRCubeTexture).rotationY ||= 0.01 })
  }
  onDestroy() { this.world.setGrade(null); this.rain?.dispose(); if (G.day === this) G.day = null }

  get clock(): string {
    const m = Math.floor(this.hour * 60) % 1440
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  }

  /** The picture as film would keep it: a colour table for each light, mixed. */
  private grade(dusk: number, wet: number) {
    const { night } = this, dry = 1 - wet * (1 - night), day = (1 - night) * dry
    this.world.setGrade([{ lut: LUT.day, weight: day * (1 - dusk) }, { lut: LUT.dusk, weight: day * dusk }, { lut: LUT.night, weight: night }, { lut: LUT.rain, weight: 1 - night - day }])
  }

  private lamps: NonNullable<World['air']['lamps']> | null = null
  private readonly mist = new Color3()
  private readonly heaven = new Color3()
  /** Fog that lies in the valleys, thickest around sunrise, and clouds that close when it rains. */
  private air(dusk: number, wet: number, eye: Vector3 | undefined) {
    const { air } = this.world, { night, hour } = this, dawn = Math.exp(-(((hour - 6.6) / 1.3) ** 2)), ground = eye ? landHeight(eye.x, eye.z) : 0, wild = clamp((ground - 8) / 60, 0, 1)
    air.fog = 0.16 + dusk * 0.2 + night * 0.24 + dawn * 0.75 + wet * 0.7 + wild * 0.2
    air.fogBase += (Math.max(0, ground - 12) - air.fogBase) * 0.02
    air.fogFalloff = 42 + wild * 30 + wet * 60
    air.fogPatches = 0.55 + 0.3 * wild
    this.scene.fogColor.toLinearSpaceToRef(this.mist)
    air.fogColor = this.mist.scaleInPlace(0.8)
    // Blue from above by day, a last pink in the evening; by night the town lights them from below.
    const { heaven } = this
    heaven.set(0.42, 0.50, 0.62).scaleInPlace((1 - night) * (1 - dusk * 0.45)); heaven.r += dusk * 0.10 + night * 0.030; heaven.g += dusk * 0.045 + night * 0.024; heaven.b += dusk * 0.06 + night * 0.028
    air.cloudColor = heaven.scaleInPlace(1 - wet * 0.45)
    air.clouds = 1 + wet * 1.1
    air.cloudShadows = 0.38 * (1 - wet)
    if (this.lamps) { this.lamps.color.set(1.5, 1.35, 1.1).scaleInPlace(night * night); air.lamps = night > 0.02 ? this.lamps : null }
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
    // Among others it does not wait for this player's first click.
    if (G.started || G.online?.playing) this.hour = (this.hour + dt * this.speed / 60) % 24
    // Sunrise at 6, sunset at 20. It passes over the sea in the south.
    const angle = (this.hour - 6) / 14 * Math.PI, height = Math.sin(angle)
    const day = this.hour > 5 && this.hour < 21
    this.night = day ? 1 - clamp((height + 0.16) / 0.26, 0, 1) : 1
    const dusk = day ? clamp(1 - Math.abs(height - 0.12) / 0.42, 0, 1) * (1 - this.night) : 0
    const [d, e, n] = town().bangkok ? [DAY_BKK, DUSK_BKK, NIGHT_BKK] : [DAY, DUSK, NIGHT], mix = (k: 'fog' | 'sun' | 'ambient') => Color3.Lerp(Color3.Lerp(d[k], e[k], dusk), n[k], this.night)

    const { scene, light } = this
    const eye = G.camera?.node.position, { rain } = this, wet = rain.strength
    if (G.started || G.online?.playing) rain.update(dt, eye, Color3.Lerp(new Color3(0.55, 0.60, 0.66), new Color3(0.16, 0.16, 0.22), this.night))
    // From high up one looks through clear air, and what is far away turns blue.
    const aloft = town().bangkok ? clamp(((eye?.y ?? 0) - 120) / 1800, 0, 1) * (1 - this.night) * (1 - dusk) : 0, haze = Color3.Lerp(mix('fog'), CLEAR, 0.25 * (1 - this.night) * (1 - dusk) + aloft * 0.6), grey = (haze.r + haze.g + haze.b) / 3 * 0.86
    scene.fogColor.copyFrom(Color3.Lerp(haze, new Color3(grey * 0.96, grey, grey * 1.05), wet * 0.85))
    scene.fogDensity = town().bangkok ? 0.00017 * (1 - aloft * 0.4) + 0.0015 * wet : 0.0008 + 0.0013 * wet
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
    if (ambient) { ambient.intensity = 0.2 - dusk * 0.04 + this.night * 0.08; ambient.diffuse.copyFrom(mix('ambient')) }
    if (light) {
      light.diffuse.copyFrom(mix('sun'))
      light.intensity = 0.75 * this.night + (4.9 + dusk) * (1 - this.night) * clamp(height * 2.2 + 0.3, 0.15, 1)
      light.intensity *= 1 - 0.82 * wet
      // Lightning lights the streets like a second sun.
      light.intensity += rain.flash * 5
    }
    // By night the same light is the moon, high in the south.
    const up = this.night > 0.5 ? 0.9 : Math.max(0.1, 1.12 * height), compass = this.night > 0.5 ? MOON : Math.PI * (0.55 + 0.9 * clamp(angle / Math.PI, 0, 1))
    const sun = new Vector3(Math.sin(compass) * Math.cos(up), Math.sin(up), Math.cos(compass) * Math.cos(up))
    this.node.rotation.set(Math.atan2(sun.y, Math.hypot(sun.x, sun.z)), Math.atan2(-sun.x, -sun.z), 0)
    this.grade(dusk, wet)
    this.air(dusk, wet, eye)
    this.sky?.emissiveColor.set(this.night, dusk, (0.55 + 0.9 * clamp(angle / Math.PI, 0, 1)) / 2 + (this.world.detail >= 0.75 ? 2 : 0))
    // The sky's own colour is free, so it says how overcast it is.
    // In the open country it also learns the colour of the haze: linear, as square roots in eight bits each, which are fine enough for the dark.
    const far = scene.fogColor.toLinearSpace(), bits = (v: number) => Math.round(Math.sqrt(clamp(v, 0, 1)) * 255)
    this.sky?.albedoColor.set(1 - wet, rain.flash, town().bangkok ? Math.max(2, bits(far.r) * 65536 + bits(far.g) * 256 + bits(far.b)) : 1)
    for (const m of this.shaded) m.emissiveColor.set(this.night, rain.wetness, 0)
    if (eye && this.sea) { this.sea.position.x = eye.x; this.sea.position.z = eye.z }
    if (eye) this.node.position.set(eye.x + sun.x * 120, 120, eye.z + sun.z * 120)
  }
}
