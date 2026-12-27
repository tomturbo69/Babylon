/** Argument checks for MCP tools. Messages are read by a model, so each says what was wrong and what is accepted. */
import { completeLayer, defaultCamera, defaultLight, defaultMaterial, defaultNetwork, defaultPhysics, defaultPostFx, MAX_LAYERS } from '@studio/runtime/defaults'
import type { AudioComponent, CameraComponent, EntityComponents, EnvironmentDef, LightComponent, MaterialDef, MaterialLayer, MeshComponent, NetworkComponent, PhysicsComponent, PostFx, ScriptRef, ShaderParamValue, Transform, Vec3 } from '@studio/runtime/types'
import type { AssetType } from '@/lib/backend'

/** A failure the caller can act on. Anything else thrown is reported as an internal error. */
export class ToolError extends Error {}
/** The project list has no such file. It may only be behind the disk. */
export class MissingFile extends ToolError {}
export const fail = (message: string): never => { throw new ToolError(message) }

export type Args = Record<string, unknown>
/** Resolves a project path to its exact spelling, or fails. Injected so that this file needs no store. */
export type FileCheck = (path: string, what: string, types: AssetType[]) => string

const isObject = (v: unknown): v is Args => typeof v === 'object' && v !== null && !Array.isArray(v)
const list = (values: readonly unknown[]) => values.map(v => JSON.stringify(v)).join(', ')

export function object(v: unknown, what: string): Args {
  return isObject(v) ? v : fail(`${what} must be an object.`)
}
/** Rejects misspelt keys, which would otherwise be ignored without a word. */
export function only(v: Args, what: string, keys: readonly string[]): void {
  const unknown = Object.keys(v).filter(k => !keys.includes(k))
  if (unknown.length) fail(`${what} has unknown ${unknown.length > 1 ? 'fields' : 'field'} ${list(unknown)}. Allowed: ${keys.join(', ')}.`)
}
export function string(v: unknown, what: string, allowEmpty = false): string {
  if (typeof v !== 'string') return fail(`${what} must be a string.`)
  return allowEmpty || v.trim() ? v : fail(`${what} must not be empty.`)
}
export function boolean(v: unknown, what: string): boolean {
  return typeof v === 'boolean' ? v : fail(`${what} must be true or false.`)
}
export function number(v: unknown, what: string, min = -Infinity, max = Infinity): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fail(`${what} must be a finite number.`)
  if (v < min || v > max) return fail(`${what} must be ${max === Infinity ? `at least ${min}` : min === -Infinity ? `at most ${max}` : `between ${min} and ${max}`}; got ${v}.`)
  return v
}
export function integer(v: unknown, what: string, min: number, max: number): number {
  const n = number(v, what, min, max)
  return Number.isInteger(n) ? n : fail(`${what} must be a whole number.`)
}
export function oneOf<T extends string | number>(v: unknown, what: string, options: readonly T[]): T {
  return options.includes(v as T) ? v as T : fail(`${what} must be one of ${list(options)}; got ${JSON.stringify(v) ?? 'nothing'}.`)
}
export function colour(v: unknown, what: string): string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fail(`${what} must be a colour such as "#ff8800"; got ${JSON.stringify(v) ?? 'nothing'}.`)
}
export function strings(v: unknown, what: string): string[] {
  if (!Array.isArray(v)) return fail(`${what} must be an array of strings.`)
  return v.map((item, i) => string(item, `${what}[${i}]`))
}
/** Applies `read` to every field that is present. */
export function fields<T extends object>(v: Args, what: string, readers: { [K in keyof T]-?: (value: unknown, what: string) => T[K] }): Partial<T> {
  only(v, what, Object.keys(readers))
  const out: Partial<T> = {}
  for (const key of Object.keys(readers) as (keyof T & string)[]) if (v[key] !== undefined) out[key] = readers[key](v[key], `${what}.${key}`)
  return out
}

const partialVec3 = (v: unknown, what: string): Partial<Vec3> => fields<Vec3>(object(v, what), what, { x: number, y: number, z: number })
export function vec3(v: unknown, what: string): Vec3 {
  const p = partialVec3(v, what)
  return p.x === undefined || p.y === undefined || p.z === undefined ? fail(`${what} needs x, y and z.`) : p as Vec3
}
/** Merges what is given into `base`; missing axes keep their value. */
export function transform(v: unknown, base: Transform): Transform {
  const t = object(v, 'transform')
  only(t, 'transform', ['position', 'rotation', 'scale'])
  const merge = (key: keyof Transform): Vec3 => (t[key] === undefined ? { ...base[key] } : { ...base[key], ...partialVec3(t[key], `transform.${key}`) })
  return { position: merge('position'), rotation: merge('rotation'), scale: merge('scale') }
}

const SHAPES = ['box', 'sphere', 'cylinder', 'cone', 'capsule', 'torus', 'plane', 'ground'] as const
const unit = (v: unknown, what: string) => number(v, what, 0, 1)
const positive = (v: unknown, what: string) => number(v, what, 0)
const above = (min: number) => (v: unknown, what: string) => (number(v, what) > min ? v as number : fail(`${what} must be greater than ${min}; got ${String(v)}.`))

function mesh(v: unknown, file: FileCheck): MeshComponent {
  const m = object(v, 'components.mesh')
  const kind = oneOf(m.kind, 'components.mesh.kind', ['primitive', 'model', 'building', 'car', 'prop'] as const)
  const shadows = { castShadows: m.castShadows === undefined ? true : boolean(m.castShadows, 'components.mesh.castShadows'), receiveShadows: m.receiveShadows === undefined ? true : boolean(m.receiveShadows, 'components.mesh.receiveShadows'), ...(m.drawDistance === undefined ? {} : { drawDistance: number(m.drawDistance, 'components.mesh.drawDistance', 0) }) }
  if (kind === 'primitive') {
    only(m, 'components.mesh', ['kind', 'shape', 'castShadows', 'receiveShadows', 'drawDistance'])
    return { kind, shape: oneOf(m.shape, 'components.mesh.shape', SHAPES), ...shadows }
  }
  const sized = (key: string, min: number, max: number) => (m[key] === undefined ? {} : { [key]: number(m[key], `components.mesh.${key}`, min, max) })
  const paint = m.color === undefined ? {} : { color: colour(m.color, 'components.mesh.color') }
  if (kind === 'building') {
    only(m, 'components.mesh', ['kind', 'style', 'width', 'depth', 'floors', 'seed', 'color', 'base', 'castShadows', 'receiveShadows', 'drawDistance'])
    return {
      kind, style: m.style === undefined ? 'deco' : oneOf(m.style, 'components.mesh.style', ['office', 'apartment', 'deco', 'house', 'warehouse'] as const),
      width: 16, depth: 14, floors: m.floors === undefined ? 4 : integer(m.floors, 'components.mesh.floors', 1, 100), ...sized('width', 4, 200), ...sized('depth', 4, 200), ...sized('seed', 0, 1e6), ...sized('base', 0, 50), ...paint, ...shadows,
    }
  }
  if (kind === 'prop') {
    only(m, 'components.mesh', ['kind', 'prop', 'seed', 'castShadows', 'receiveShadows', 'drawDistance'])
    return { kind, prop: oneOf(m.prop, 'components.mesh.prop', ['lamp', 'bin', 'bags', 'bench', 'planter'] as const), ...sized('seed', 0, 1e6), ...shadows }
  }
  if (kind === 'car') {
    only(m, 'components.mesh', ['kind', 'body', 'seed', 'color', 'castShadows', 'receiveShadows', 'drawDistance'])
    return { kind, ...(m.body === undefined ? {} : { body: oneOf(m.body, 'components.mesh.body', ['sedan', 'coupe', 'wagon', 'van'] as const) }), ...sized('seed', 0, 1e6), ...paint, ...shadows }
  }
  only(m, 'components.mesh', ['kind', 'src', 'castShadows', 'receiveShadows', 'drawDistance', 'animation', 'animationLoop'])
  return {
    kind, src: file(string(m.src, 'components.mesh.src'), 'components.mesh.src', ['model']), ...shadows,
    ...(m.animation === undefined ? {} : { animation: string(m.animation, 'components.mesh.animation', true) }),
    ...(m.animationLoop === undefined ? {} : { animationLoop: boolean(m.animationLoop, 'components.mesh.animationLoop') }),
  }
}

function shaderParams(v: unknown): Record<string, ShaderParamValue> {
  const what = 'components.material.shaderParams'
  const out: Record<string, ShaderParamValue> = {}
  for (const [key, value] of Object.entries(object(v, what))) {
    const ok = typeof value === 'boolean' || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
      || (Array.isArray(value) && value.length >= 2 && value.length <= 4 && value.every(n => typeof n === 'number' && Number.isFinite(n)))
    if (!ok) fail(`${what}.${key} must be a number, true or false, a colour or texture path, or an array of 2 to 4 numbers.`)
    out[key] = value as ShaderParamValue
  }
  return out
}
function material(v: unknown, file: FileCheck): string | MaterialDef {
  const what = 'components.material'
  if (typeof v === 'string') return file(v, what, ['material'])
  const texture = (value: unknown, name: string) => (value === '' ? '' : file(string(value, name), name, ['texture', 'proctexture']))
  const given = fields<MaterialDef>(object(v, `${what} (a *.mat.json path or an object)`), what, {
    color: colour, emissive: colour, emissiveIntensity: positive, metallic: unit, roughness: unit, clearCoat: unit, clearCoatRoughness: unit, alpha: unit,
    texturePattern: (x, w) => oneOf(x, w, ['', 'grid', 'checker', 'carbon'] as const),
    albedoTexture: texture, normalTexture: texture, ormTexture: texture, emissiveTexture: texture,
    tiling: (x, w) => { const t = fields<{ u: number; v: number }>(object(x, w), w, { u: number, v: number }); return { u: t.u ?? 1, v: t.v ?? 1 } },
    doubleSided: boolean, unlit: boolean,
    shader: (x, w) => (x === '' ? '' : file(string(x, w), w, ['shader'])),
    shaderParams,
    macroVariation: unit,
    layers: (x, w) => {
      if (!Array.isArray(x) || x.length > MAX_LAYERS) return fail(`${w} must be an array of at most ${MAX_LAYERS} layers.`)
      return x.map((item, i) => {
        const at = `${w}[${i}]`
        return completeLayer(fields<MaterialLayer>(object(item, at), at, {
          albedo: texture, normal: texture, roughness: texture, metallic: texture, height: texture, size: above(0), offsetX: number, offsetZ: number, rotation: number,
          opacity: unit, coverage: unit, patchSize: above(0), heightBlend: unit, relief: positive, tint: colour, untile: boolean, normalStrength: positive, roughnessScale: positive, specular: unit,
        }))
      })
    },
  })
  return { ...defaultMaterial(), ...given }
}
function light(v: unknown): LightComponent {
  const what = 'components.light'
  const l = object(v, what)
  const kind = oneOf(l.kind, `${what}.kind`, ['directional', 'point', 'spot', 'hemispheric'] as const)
  const given = fields<LightComponent>(l, what, {
    kind: () => kind, color: colour, intensity: positive, range: above(0), castShadows: boolean, groundColor: colour,
    angleDeg: (x, w) => (number(x, w, 0, 180) > 0 ? x as number : fail(`${w} must be greater than 0.`)),
  })
  return { ...defaultLight(kind), ...given }
}
function postFx(v: unknown, what: string): PostFx {
  const given = fields<PostFx>(object(v, what), what, {
    toneMapping: (x, w) => oneOf(x, w, ['none', 'standard', 'aces', 'neutral'] as const),
    exposure: positive, contrast: positive, bloom: boolean, bloomWeight: positive, bloomThreshold: positive, vignette: boolean, vignetteWeight: positive, fxaa: boolean,
    msaaSamples: (x, w) => oneOf(x, w, [1, 2, 4, 8] as const),
    chromaticAberration: positive, grain: positive, ssao: boolean, depthOfField: boolean, focusDistance: positive, sunShafts: positive, sharpen: positive,
    volumetricFog: positive, clouds: positive, lut: (x, w) => string(x, w, true), lutWeight: positive,
  })
  return { ...defaultPostFx(), ...given }
}
function camera(v: unknown): CameraComponent {
  const what = 'components.camera'
  const given = fields<CameraComponent>(object(v, what), what, { fovDeg: (x, w) => number(x, w, 1, 179), near: above(0), far: above(0), main: boolean, postFx })
  // A second main camera would be ambiguous, so a new camera is only main when asked.
  const out = { ...defaultCamera(), main: false, ...given }
  return out.far > out.near ? out : fail(`${what}.far (${out.far}) must be greater than near (${out.near}).`)
}
function physics(v: unknown): PhysicsComponent {
  const what = 'components.physics'
  const given = fields<PhysicsComponent>(object(v, what), what, {
    body: (x, w) => oneOf(x, w, ['static', 'dynamic', 'kinematic'] as const),
    shape: (x, w) => oneOf(x, w, ['auto', 'box', 'sphere', 'capsule', 'cylinder', 'convex', 'mesh'] as const),
    mass: positive, friction: positive, restitution: unit, linearDamping: positive, angularDamping: positive, trigger: boolean,
  })
  return { ...defaultPhysics(), ...given }
}
function network(v: unknown): NetworkComponent {
  const what = 'components.network'
  const out = { ...defaultNetwork(), ...fields<NetworkComponent>(object(v, what), what, {
    authority: (x, w) => oneOf(x, w, ['owner', 'server'] as const),
    transform: (x, w) => oneOf(x, w, ['none', 'position', 'full'] as const),
    rate: (x, w) => number(x, w, 0, 60), range: positive,
    transfer: (x, w) => oneOf(x, w, ['fixed', 'request', 'free'] as const),
    ownerLeft: (x, w) => oneOf(x, w, ['destroy', 'keep'] as const),
    maxSpeed: positive, predict: boolean,
  }) }
  if (out.predict && out.authority !== 'server') fail(`${what}.predict only works with authority "server"; an owner never waits for anybody.`)
  if (out.maxSpeed && out.authority !== 'owner') fail(`${what}.maxSpeed only works with authority "owner"; what the server moves itself is not checked.`)
  return out
}
function audio(v: unknown, file: FileCheck): AudioComponent {
  const what = 'components.audio'
  const a = object(v, what)
  const given = fields<AudioComponent>(a, what, {
    src: (x, w) => file(string(x, w), w, ['audio']), volume: unit, loop: boolean, autoplay: boolean, spatial: boolean, maxDistance: above(0),
  })
  if (given.src === undefined) fail(`${what}.src is required: the project path of an mp3, ogg or wav file.`)
  return { src: '', volume: 1, loop: false, autoplay: true, spatial: false, ...given }
}
function scripts(v: unknown, file: FileCheck): ScriptRef[] {
  if (!Array.isArray(v)) return fail('components.scripts must be an array of { src, enabled?, props? }.')
  return v.map((item, i) => {
    const what = `components.scripts[${i}]`
    const s = object(item, what)
    only(s, what, ['src', 'enabled', 'props'])
    return {
      src: file(string(s.src, `${what}.src`), `${what}.src`, ['script']),
      ...(s.enabled === undefined ? {} : { enabled: boolean(s.enabled, `${what}.enabled`) }),
      ...(s.props === undefined ? {} : { props: structuredClone(object(s.props, `${what}.props`)) }),
    }
  })
}

export const COMPONENTS = ['mesh', 'material', 'light', 'camera', 'physics', 'network', 'audio', 'scripts'] as const
export type ComponentKey = typeof COMPONENTS[number]
/** Complete components for those given; `null` marks one for removal. Missing fields get the editor's defaults. */
export function components(v: unknown, file: FileCheck): { [K in ComponentKey]?: EntityComponents[K] | null } {
  const c = object(v, 'components')
  only(c, 'components', COMPONENTS)
  const read: { [K in ComponentKey]: (value: unknown) => EntityComponents[K] } = {
    mesh: x => mesh(x, file), material: x => material(x, file), light, camera, physics, network, audio: x => audio(x, file), scripts: x => scripts(x, file),
  }
  const out: Record<string, unknown> = {}
  for (const key of COMPONENTS) if (c[key] !== undefined) out[key] = c[key] === null ? null : read[key](c[key])
  return out
}

/** Merges the given fields into `base`. */
export function environment(v: Args, base: EnvironmentDef, file: FileCheck): EnvironmentDef {
  const what = 'environment'
  const given = fields<Omit<EnvironmentDef, 'fog'> & { fog: Partial<EnvironmentDef['fog']> }>(v, what, {
    clearColor: colour, ambientIntensity: positive, ambientColor: colour, iblIntensity: positive, skybox: boolean,
    iblTexture: (x, w) => (x === '' ? '' : file(string(x, w), w, ['environment'])),
    fog: (x, w) => fields<EnvironmentDef['fog']>(object(x, w), w, { enabled: boolean, color: colour, density: positive }),
  })
  return { ...base, ...given, fog: { ...base.fog, ...given.fog } }
}
