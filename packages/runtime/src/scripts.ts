import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { Scene } from '@babylonjs/core/scene'
import type { TargetCamera } from '@babylonjs/core/Cameras/targetCamera'
import type { Light } from '@babylonjs/core/Lights/light'
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { AssetSource } from './assets'
import { Behaviour, constructBehaviour, type Coroutine, type CoroutineYield, type Entity, type ScriptHost } from './behaviour'

type BehaviourClass = new () => Behaviour
interface LegacyHooks { onStart?: ((target: unknown, scene: Scene, api: LegacyApi) => void) | null; onUpdate?: ((target: unknown, dt: number, scene: Scene, api: LegacyApi) => void) | null }
type LegacyFactory = (babylon: unknown) => LegacyHooks
export type ScriptModule = { kind: 'behaviour'; type: BehaviourClass } | { kind: 'legacy'; factory: LegacyFactory } | { kind: 'module' }

/** The `api` argument of template-era scripts. */
export interface LegacyApi {
  log(message: unknown): void
  entity: unknown; node: TransformNode; light: Light | null; camera: unknown; pipeline: unknown
  registerCleanup(fn: () => void): void
}

interface CompileDiagnostic { path: string; line: number; column: number; severity: string; message: string }

/** A script that failed to compile or load. `diagnostics` is filled for compile errors. */
export class ScriptLoadError extends Error {
  constructor(message: string, readonly path: string) { super(message) }
}

/** `file.ts:12: message` (exported scripts are named `file.ts.js`) using the first stack frame inside project assets. Works for Chromium, Firefox and Safari stacks. */
export function describeError(error: unknown, fallbackPath: string): string {
  const message = error instanceof Error ? error.message || error.name : String(error)
  const at = error instanceof Error ? /(Assets\/[^?#()\n]+?\.[jt]s)(?:\.js)?(?:\?[^\s:)]*)?:(\d+)(?::\d+)?/.exec(decodeStack(error.stack)) : null
  return at ? `${at[1]}:${at[2]}: ${message}` : `${fallbackPath}: ${message}`
}
const decodeStack = (stack = ''): string => { try { return decodeURI(stack) } catch { return stack } }

export async function loadScript(assets: AssetSource, path: string): Promise<ScriptModule> {
  const url = new URL(assets.url(path), typeof document === 'undefined' ? undefined : document.baseURI).href
  let module: { default?: unknown }
  try {
    module = await import(/* @vite-ignore */ url)
  } catch (e) {
    throw new ScriptLoadError(await explainImportFailure(url, path, e), path)
  }
  const main = module.default
  if (typeof main !== 'function') return { kind: 'module' }
  if (main.prototype instanceof Behaviour) return { kind: 'behaviour', type: main as BehaviourClass }
  if (/^class\b/.test(Function.prototype.toString.call(main))) throw new ScriptLoadError(`${path}: the default export must extend Behaviour`, path)
  return { kind: 'legacy', factory: main as LegacyFactory }
}

/** The browser hides why a module failed; ask the server, which answers 422 with compiler diagnostics. */
async function explainImportFailure(url: string, path: string, cause: unknown): Promise<string> {
  const response = await fetch(url).catch(() => null)
  if (response?.status === 422) {
    const list = await response.json().catch(() => []) as CompileDiagnostic[]
    const errors = list.filter(d => d.severity === 'error').map(d => `${d.path}:${d.line}: ${d.message}`)
    if (errors.length) return errors.join('\n')
  }
  if (response && !response.ok) return `${path}: script not found (HTTP ${response.status})`
  return describeError(cause, path)
}

const RESERVED = new Set(['constructor', 'entity', '_host', 'world', 'scene', 'input', 'time', 'node', 'body', 'light', 'camera', 'net'])

/** Copies Inspector values onto a new instance. Vectors keep their class so script code can rely on it. */
export function applyProps(target: object, props: Record<string, unknown> | undefined): string[] {
  const unknown: string[] = []
  const fields = target as Record<string, unknown>
  for (const [key, value] of Object.entries(props ?? {})) {
    if (RESERVED.has(key) || !Object.hasOwn(target, key)) { unknown.push(key); continue }
    const current = fields[key]
    if (current instanceof Vector3 && isVec3(value)) current.set(value.x, value.y, value.z)
    else fields[key] = typeof value === 'object' && value !== null ? structuredClone(value) : value
  }
  return unknown
}
const isVec3 = (v: unknown): v is { x: number; y: number; z: number } =>
  typeof v === 'object' && v !== null && ['x', 'y', 'z'].every(k => typeof (v as Record<string, unknown>)[k] === 'number')

/** Runs template-era `onStart`/`onUpdate` scripts with the arguments they were written for. */
class LegacyBehaviour extends Behaviour {
  hooks!: LegacyHooks
  api!: LegacyApi
  target: unknown
  private syncLight: (() => void) | null = null

  override onStart(): void {
    const { node, camera } = this
    const q = node.rotationQuaternion
    // Old scripts animate node.rotation, which Babylon ignores while a quaternion is set.
    if (q && !this.body) { node.rotation = q.toEulerAngles(); node.rotationQuaternion = null }
    if (this.light) this.syncLight = detachLight(this.light, node)
    if (camera) addOrbitProperties(camera, node)
    this.target = camera ?? node
    this.hooks.onStart?.(this.target, this.scene, this.api)
    this.syncLight?.()
  }
  override onUpdate(dt: number): void {
    this.hooks.onUpdate?.(this.target, dt, this.scene, this.api)
    this.syncLight?.()
  }
}

export function createInstance(module: Exclude<ScriptModule, { kind: 'module' }>, host: ScriptHost, entity: Entity, babylon: unknown, pipeline: () => unknown): Behaviour {
  if (module.kind === 'behaviour') return constructBehaviour(module.type, host, entity)
  const b = constructBehaviour(LegacyBehaviour, host, entity)
  b.hooks = module.factory(babylon) ?? {}
  b.api = {
    log: m => b.log(m),
    entity: { ...entity.def, position: entity.def.transform.position, rotationDeg: entity.def.transform.rotation, scale: entity.def.transform.scale, scripts: entity.def.components.scripts?.map(s => s.src) ?? [] },
    node: entity.node,
    light: entity.light,
    get camera() { return host.world.scene.activeCamera },
    get pipeline() { return pipeline() },
    registerCleanup: fn => { if (typeof fn === 'function') b.onCleanup(fn) },
  }
  return b
}

/**
 * Old scripts treat light.position/direction as world space and expect the object to follow the light.
 * Unparent the light, then keep the two in step in whichever direction the script moved.
 */
function detachLight(light: Light, node: TransformNode): () => void {
  const l = light as Light & { position?: Vector3; direction?: Vector3 }
  node.computeWorldMatrix(true)
  light.parent = null
  l.position?.copyFrom(node.absolutePosition)
  if (l.direction) l.direction.copyFrom(node.getDirection(Vector3.Forward()))
  const seen = l.position?.clone()
  return () => {
    if (l.position && seen) {
      if (!l.position.equals(seen)) node.setAbsolutePosition(l.position)
      else { node.computeWorldMatrix(true); l.position.copyFrom(node.absolutePosition) }
      seen.copyFrom(l.position)
    }
  }
}

/** The template's camera was an ArcRotateCamera; emulate alpha/beta/radius around the point it was looking at. */
function addOrbitProperties(camera: TargetCamera, node: TransformNode): void {
  if ('alpha' in camera) return
  node.computeWorldMatrix(true)
  const position = node.absolutePosition.clone()
  const forward = node.getDirection(Vector3.Forward()).normalize()
  const orbit = { alpha: 0, beta: 0, radius: Math.max(2, -Vector3.Dot(position, forward)) }
  const pivot = position.add(forward.scale(orbit.radius))
  const offset = position.subtract(pivot)
  orbit.alpha = Math.atan2(offset.z, offset.x)
  orbit.beta = Math.acos(Math.max(-1, Math.min(1, offset.y / orbit.radius)))
  const place = () => {
    const s = Math.sin(orbit.beta)
    const p = pivot.add(new Vector3(Math.cos(orbit.alpha) * s, Math.cos(orbit.beta), Math.sin(orbit.alpha) * s).scale(orbit.radius))
    node.setAbsolutePosition(p)
    const d = pivot.subtract(p).normalize()
    const world = Quaternion.RotationYawPitchRoll(Math.atan2(d.x, d.z), -Math.asin(Math.max(-1, Math.min(1, d.y))), 0)
    const parent = node.parent as TransformNode | null
    const local = parent ? Quaternion.Inverse(parent.absoluteRotationQuaternion).multiply(world) : world
    if (node.rotationQuaternion) node.rotationQuaternion.copyFrom(local)
    else node.rotation.copyFrom(local.toEulerAngles())
  }
  for (const key of ['alpha', 'beta', 'radius'] as const) {
    Object.defineProperty(camera, key, { configurable: true, get: () => orbit[key], set: (v: number) => { orbit[key] = v; place() } })
  }
}

interface Running { owner: Behaviour; stack: Coroutine[]; wait: number; until: (() => boolean) | null; pending: boolean; failure: { error: unknown } | null; stopped: boolean; /** Started earlier in this frame, so it first resumes in the next one. */ fresh: boolean }

export class Coroutines {
  private readonly running = new Set<Running>()
  private updatePending = false
  constructor(private readonly onError: (owner: Behaviour, error: unknown) => void) {}

  start(owner: Behaviour, routine: Coroutine): () => void {
    const r: Running = { owner, stack: [routine], wait: 0, until: null, pending: false, failure: null, stopped: false, fresh: this.updatePending }
    this.running.add(r)
    this.step(r)
    return () => this.stop(r)
  }
  stopAll(owner?: Behaviour): void { for (const r of [...this.running]) if (!owner || r.owner === owner) this.stop(r) }

  /** Call before any script runs in a frame that will also call `update`. */
  beginFrame(): void { this.updatePending = true }
  update(dt: number, active: (owner: Behaviour) => boolean): void {
    this.updatePending = false
    for (const r of [...this.running]) {
      if (r.fresh) { r.fresh = false; continue }
      if (r.stopped || r.pending || !active(r.owner)) continue
      if (r.wait > 0) { r.wait -= dt; if (r.wait > 1e-9) continue; r.wait = 0 }
      try { if (r.until && !r.until()) continue } catch (e) { this.fail(r, e); continue }
      r.until = null
      this.step(r)
    }
  }

  private step(r: Running): void {
    try {
      while (!r.stopped) {
        const top = r.stack[r.stack.length - 1]
        if (!top) { this.running.delete(r); return }
        const failure = r.failure
        r.failure = null
        const { done, value } = failure ? top.throw(failure.error) : top.next()
        if (done) { r.stack.pop(); if (r.stack.length) continue; this.running.delete(r); return }
        const v = value as CoroutineYield
        if (typeof v === 'number') r.wait = v
        else if (typeof v === 'function') r.until = v
        else if (v && 'next' in v) { r.stack.push(v); continue }
        else if (v && 'then' in v) {
          r.pending = true
          v.then(() => { r.pending = false }, error => { r.pending = false; r.failure = { error } })
        }
        return
      }
    } catch (e) { this.fail(r, e) }
  }
  private fail(r: Running, e: unknown): void { this.stop(r); this.onError(r.owner, e) }
  private stop(r: Running): void {
    if (r.stopped) return
    r.stopped = true
    this.running.delete(r)
    // Run `finally` blocks, unless the coroutine is stopping itself mid-step.
    for (const g of r.stack.reverse()) { try { g.return(undefined) } catch { /* already running or threw */ } }
  }
}
