/** Orbit camera of the editor: left drag orbits, middle drag pans, wheel zooms, right drag looks around with WASD/QE flight. */
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera'
import type { ArcRotateCameraPointersInput } from '@babylonjs/core/Cameras/Inputs/arcRotateCameraPointersInput'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { Scene } from '@babylonjs/core/scene'
import type { ViewPreset } from './view'

export interface CameraView { alpha: number; beta: number; radius: number; target: [number, number, number] }
export const DEFAULT_VIEW: CameraView = { alpha: -Math.PI / 2.6, beta: Math.PI / 3.1, radius: 13, target: [0, 1.2, 0] }
const FLY_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight'])

export class EditorCamera {
  readonly camera: ArcRotateCamera
  /** False while a game is playing: input on the canvas and keyboard then belongs to the game. */
  private attached = false
  private flying = false
  private speed = 6
  private keys = new Set<string>()
  private abort = new AbortController()

  constructor(private scene: Scene, canvas: HTMLCanvasElement, view: CameraView) {
    const c = this.camera = new ArcRotateCamera('__editorCamera', view.alpha, view.beta, view.radius, Vector3.FromArray(view.target), scene)
    c.minZ = 0.05
    c.maxZ = 5000
    c.fov = 0.9
    c.lowerRadiusLimit = 0.05
    c.lowerBetaLimit = 0.01
    c.upperBetaLimit = Math.PI - 0.01
    c.wheelDeltaPercentage = 0.03
    c.inertia = 0.6
    c.panningInertia = 0.5
    c.inputs.removeByType('ArcRotateCameraKeyboardMoveInput')
    const pointers = c.inputs.attached.pointers as ArcRotateCameraPointersInput
    pointers.buttons = [0, 1]
    this.attach()

    const on = <K extends keyof WindowEventMap>(target: EventTarget, type: K, fn: (e: WindowEventMap[K]) => void, capture = false) =>
      target.addEventListener(type, fn as EventListener, { signal: this.abort.signal, capture })
    on(canvas, 'pointerdown', e => {
      if (e.button !== 2 || !this.attached) return
      this.flying = true
      canvas.setPointerCapture(e.pointerId)
    })
    on(canvas, 'pointermove', e => { if (this.flying) this.look(e.movementX, e.movementY) })
    on(window, 'pointerup', e => { if (e.button === 2) this.stopFlying() })
    on(window, 'blur', () => this.stopFlying())
    on(canvas, 'contextmenu', e => e.preventDefault())
    // Capture phase, so W and E fly instead of switching tools.
    on(window, 'keydown', e => {
      if (!this.flying || !FLY_KEYS.has(e.code)) return
      this.keys.add(e.code)
      e.preventDefault()
      e.stopImmediatePropagation()
    }, true)
    on(window, 'keyup', e => { this.keys.delete(e.code) }, true)
    on(canvas, 'wheel', e => {
      if (!this.flying) return
      this.speed = Math.min(200, Math.max(0.5, this.speed * (e.deltaY < 0 ? 1.2 : 1 / 1.2)))
      e.preventDefault()
      e.stopImmediatePropagation()
    }, true)
  }

  attach(): void { this.attached = true; this.camera.attachControl(true, false, 1) }
  detach(): void { this.attached = false; this.stopFlying(); this.camera.detachControl() }
  dispose(): void { this.abort.abort(); this.camera.dispose() }

  get view(): CameraView {
    const { alpha, beta, radius, target } = this.camera
    return { alpha, beta, radius, target: [target.x, target.y, target.z] }
  }

  /** Call once per frame. */
  update(): void {
    const c = this.camera
    c.panningSensibility = 900 / Math.max(c.radius, 0.2)
    if (!this.flying || !this.keys.size) return
    const k = (a: string, b: string) => (this.keys.has(a) ? 1 : 0) - (this.keys.has(b) ? 1 : 0)
    const local = new Vector3(k('KeyD', 'KeyA'), 0, k('KeyW', 'KeyS'))
    const move = c.getDirection(local)
    move.y += k('KeyE', 'KeyQ')
    if (move.lengthSquared() < 1e-6) return
    const fast = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 4 : 1
    const dt = Math.min(this.scene.getEngine().getDeltaTime() / 1000, 0.1)
    c.target.addInPlace(move.normalize().scaleInPlace(this.speed * fast * dt))
  }

  preset(p: ViewPreset): void {
    const c = this.camera
    c.inertialAlphaOffset = c.inertialBetaOffset = c.inertialRadiusOffset = 0
    if (p === 'persp') {
      c.alpha = DEFAULT_VIEW.alpha; c.beta = DEFAULT_VIEW.beta; c.radius = DEFAULT_VIEW.radius
      c.target.copyFromFloats(...DEFAULT_VIEW.target)
    } else {
      c.alpha = p === 'side' ? 0 : -Math.PI / 2
      c.beta = p === 'top' ? 0.01 : Math.PI / 2
    }
  }
  /** Looks from one point at another. */
  aim(eye: Vector3, at: Vector3): void {
    const c = this.camera, d = eye.subtract(at)
    c.inertialAlphaOffset = c.inertialBetaOffset = c.inertialRadiusOffset = 0
    c.target.copyFrom(at)
    c.radius = Math.max(0.5, d.length())
    c.beta = Math.min(Math.PI - 0.01, Math.max(0.01, Math.acos(d.y / Math.max(d.length(), 1e-6))))
    c.alpha = Math.atan2(d.z, d.x)
  }
  focus(center: Vector3, radius: number): void {
    this.camera.target.copyFrom(center)
    this.camera.radius = Math.max(0.5, (radius * 1.4) / Math.sin(this.camera.fov / 2))
  }

  private stopFlying(): void { this.flying = false; this.keys.clear() }
  /** Turns the camera in place: the eye stays, the orbit target moves. */
  private look(dx: number, dy: number): void {
    const c = this.camera
    const offset = () => new Vector3(Math.cos(c.alpha) * Math.sin(c.beta), Math.cos(c.beta), Math.sin(c.alpha) * Math.sin(c.beta)).scaleInPlace(c.radius)
    const eye = c.target.add(offset())
    c.alpha -= dx * 0.003
    c.beta = Math.min(Math.PI - 0.01, Math.max(0.01, c.beta - dy * 0.003))
    c.target.copyFrom(eye.subtractInPlace(offset()))
  }
}
