import { Vector2 } from '@babylonjs/core/Maths/math.vector'

export type MouseButton = 'left' | 'middle' | 'right'
const BUTTONS: readonly MouseButton[] = ['left', 'middle', 'right']

/** An active touch, in CSS pixels relative to the canvas. */
export interface TouchPoint { id: number; x: number; y: number; deltaX: number; deltaY: number }

/** Down state plus the edges since the last frame. A press and release within one frame reports both. */
class Buttons<T> {
  private readonly down = new Set<T>()
  private readonly pressedNow = new Set<T>()
  private readonly releasedNow = new Set<T>()
  press(b: T): void { if (!this.down.has(b)) { this.down.add(b); this.pressedNow.add(b) } }
  release(b: T): void { if (this.down.delete(b)) this.releasedNow.add(b) }
  releaseAll(): void { for (const b of [...this.down]) this.release(b) }
  isDown(b: T): boolean { return this.down.has(b) }
  pressed(b: T): boolean { return this.pressedNow.has(b) }
  released(b: T): boolean { return this.releasedNow.has(b) }
  endFrame(): void { this.pressedNow.clear(); this.releasedNow.clear() }
}

const isEditable = (t: EventTarget | null): boolean =>
  typeof HTMLElement !== 'undefined' && t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
const deadzone = (v: number): number => (Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85)
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab', 'PageUp', 'PageDown', 'Home', 'End'])

/**
 * Keyboard, mouse, touch and gamepad state. Keys are `KeyboardEvent.code` values ('KeyW', 'Space', 'ArrowLeft').
 * Edges (`pressed`/`released`) last one rendered frame; read them in `onUpdate`, not in `onFixedUpdate`.
 */
export class Input {
  /** Pointer position in CSS pixels relative to the canvas. */
  readonly mousePosition = new Vector2()
  /** Pointer movement this frame; keeps working while the pointer is locked. */
  readonly mouseDelta = new Vector2()
  /** Wheel movement this frame; positive scrolls down. */
  wheel = 0
  /** Fingers currently on the canvas. */
  readonly touches: TouchPoint[] = []

  private readonly keys = new Buttons<string>()
  private readonly mouse = new Buttons<MouseButton>()
  private readonly pads = new Map<number, Buttons<number>>()
  private readonly abort = new AbortController()
  private wantsLock = false

  /** @internal */
  constructor(private readonly canvas: HTMLCanvasElement | null) {
    if (!canvas || typeof window === 'undefined') return
    const on = <E extends Event>(target: EventTarget, type: string, fn: (e: E) => void, passive = true) =>
      target.addEventListener(type, fn as EventListener, { signal: this.abort.signal, passive })
    if (canvas.tabIndex < 0) canvas.tabIndex = 0
    // Otherwise the browser scrolls or zooms and cancels the touch.
    canvas.style.touchAction = 'none'

    on<KeyboardEvent>(window, 'keydown', e => {
      if (isEditable(e.target)) return
      if (SCROLL_KEYS.has(e.code) && (e.target === canvas || e.target === document.body)) e.preventDefault()
      this.keys.press(e.code)
    }, false)
    on<KeyboardEvent>(window, 'keyup', e => this.keys.release(e.code))
    on(window, 'blur', () => this.releaseAll())
    on(document, 'visibilitychange', () => { if (document.hidden) this.releaseAll() })

    on<PointerEvent>(canvas, 'pointerdown', e => {
      canvas.focus({ preventScroll: true })
      this.move(e)
      if (e.pointerType === 'touch') this.touches.push({ id: e.pointerId, x: this.mousePosition.x, y: this.mousePosition.y, deltaX: 0, deltaY: 0 })
      const button = BUTTONS[e.button]
      if (button) this.mouse.press(button)
      if (this.wantsLock && e.pointerType === 'mouse') this.requestLock()
    })
    on<PointerEvent>(window, 'pointermove', e => {
      const touch = this.touches.find(t => t.id === e.pointerId)
      const fromX = touch?.x ?? 0, fromY = touch?.y ?? 0
      this.move(e)
      this.mouseDelta.x += e.movementX
      this.mouseDelta.y += e.movementY
      if (touch) {
        touch.x = this.mousePosition.x; touch.y = this.mousePosition.y
        touch.deltaX += touch.x - fromX; touch.deltaY += touch.y - fromY
      }
      // Chorded mouse buttons arrive as pointermove, not pointerdown/up.
      if (e.pointerType === 'mouse' && e.button >= 0) this.syncButtons(e.buttons)
    })
    const up = (e: PointerEvent) => {
      const i = this.touches.findIndex(t => t.id === e.pointerId)
      if (i >= 0) this.touches.splice(i, 1)
      const button = BUTTONS[e.button]
      // Touches share the left button: it stays down until the last finger lifts.
      if (e.pointerType === 'touch' || !button) { if (this.touches.length === 0) this.mouse.releaseAll() }
      else this.mouse.release(button)
    }
    on<PointerEvent>(window, 'pointerup', up)
    on<PointerEvent>(window, 'pointercancel', up)
    on<WheelEvent>(canvas, 'wheel', e => { e.preventDefault(); this.wheel += e.deltaY }, false)
    on(canvas, 'contextmenu', e => e.preventDefault(), false)
  }

  /** Key is held. */
  isDown(code: string): boolean { return this.keys.isDown(code) }
  /** Key went down this frame. */
  pressed(code: string): boolean { return this.keys.pressed(code) }
  /** Key went up this frame. */
  released(code: string): boolean { return this.keys.released(code) }

  mouseDown(button: MouseButton = 'left'): boolean { return this.mouse.isDown(button) }
  mousePressed(button: MouseButton = 'left'): boolean { return this.mouse.pressed(button) }
  mouseReleased(button: MouseButton = 'left'): boolean { return this.mouse.released(button) }

  /** First connected gamepad, or the one at `index`. */
  gamepad(index?: number): Gamepad | null {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return null
    const pads = navigator.getGamepads()
    return (index === undefined ? pads.find(p => p?.connected) : pads[index]) ?? null
  }
  /** Standard mapping: 0 = A/Cross, 1 = B/Circle, 2 = X/Square, 3 = Y/Triangle, 4/5 bumpers, 6/7 triggers, 12-15 d-pad. */
  padDown(button: number, index?: number): boolean { return this.gamepad(index)?.buttons[button]?.pressed ?? false }
  padPressed(button: number, index?: number): boolean { return this.padButtons(index)?.pressed(button) ?? false }
  padReleased(button: number, index?: number): boolean { return this.padButtons(index)?.released(button) ?? false }
  /** Stick axis with a dead zone: 0/1 left x/y, 2/3 right x/y. */
  padAxis(axis: number, index?: number): number { return deadzone(this.gamepad(index)?.axes[axis] ?? 0) }

  /** Combined WASD, arrow keys, left stick and d-pad, from -1 to 1. Positive is right / forward. */
  axis(name: 'horizontal' | 'vertical'): number {
    const [neg, negAlt, pos, posAlt, stick, padNeg, padPos] = name === 'horizontal'
      ? ['KeyA', 'ArrowLeft', 'KeyD', 'ArrowRight', this.padAxis(0), 14, 15] as const
      : ['KeyS', 'ArrowDown', 'KeyW', 'ArrowUp', -this.padAxis(1), 13, 12] as const
    const held = (a: string, b: string, pad: number) => (this.isDown(a) || this.isDown(b) || this.padDown(pad) ? 1 : 0)
    return Math.max(-1, Math.min(1, held(pos, posAlt, padPos) - held(neg, negAlt, padNeg) + stick))
  }

  get pointerLocked(): boolean { return typeof document !== 'undefined' && !!this.canvas && document.pointerLockElement === this.canvas }
  /** Captures the mouse. Browsers need a click first, so the lock is (re)taken on the next click on the canvas. */
  lockPointer(): void { this.wantsLock = true; this.requestLock() }
  unlockPointer(): void { this.wantsLock = false; if (this.pointerLocked) document.exitPointerLock() }

  /** @internal Called once per frame before scripts. */
  beginFrame(): void {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return
    const connected = navigator.getGamepads()
    // Unplugged while held: let go, so the button can be pressed again later.
    for (const [index, state] of this.pads) if (!connected[index]) state.releaseAll()
    for (const pad of connected) {
      if (!pad) continue
      let state = this.pads.get(pad.index)
      if (!state) this.pads.set(pad.index, state = new Buttons())
      pad.buttons.forEach((b, i) => (b.pressed ? state.press(i) : state.release(i)))
    }
  }
  /** @internal Called once per frame after scripts. */
  endFrame(): void {
    this.keys.endFrame(); this.mouse.endFrame()
    for (const p of this.pads.values()) p.endFrame()
    this.mouseDelta.set(0, 0); this.wheel = 0
    for (const t of this.touches) { t.deltaX = 0; t.deltaY = 0 }
  }
  /** @internal */
  dispose(): void { this.unlockPointer(); this.abort.abort(); this.releaseAll() }

  private padButtons(index?: number): Buttons<number> | undefined {
    const pad = this.gamepad(index)
    return pad ? this.pads.get(pad.index) : undefined
  }
  private releaseAll(): void { this.keys.releaseAll(); this.mouse.releaseAll(); this.touches.length = 0 }
  private move(e: PointerEvent): void {
    if (!this.canvas || this.pointerLocked) return
    const rect = this.canvas.getBoundingClientRect()
    this.mousePosition.set(e.clientX - rect.left, e.clientY - rect.top)
  }
  private syncButtons(mask: number): void {
    const bits: Record<MouseButton, number> = { left: 1, right: 2, middle: 4 }
    for (const b of BUTTONS) { if (mask & bits[b]) this.mouse.press(b); else this.mouse.release(b) }
  }
  private requestLock(): void {
    // Rejected without a user gesture; the next click retries.
    const result = this.canvas?.requestPointerLock?.() as Promise<void> | undefined
    result?.catch(() => {})
  }
}
