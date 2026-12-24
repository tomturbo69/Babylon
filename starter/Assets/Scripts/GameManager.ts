import { Behaviour } from '@studio/runtime'
import { on } from './events'

/** Counts pickups, runs the timer and draws the HUD. */
export default class GameManager extends Behaviour {
  /** Scene loaded when the player restarts. @asset */
  nextScene = 'Assets/Scenes/Main.scene.json'
  winMessage = 'All collected!'

  private score = 0
  private remaining = 0
  private falls = 0
  private startedAt = 0
  private hud: HTMLDivElement | null = null
  private status: HTMLDivElement | null = null
  private message: HTMLDivElement | null = null

  onStart() {
    this.remaining = this.findByTag('pickup').length
    this.startedAt = this.time.elapsed
    this.createHud()
    this.onCleanup(on('pickup', ({ value }) => {
      this.score += value
      this.remaining--
      if (this.remaining === 0) this.win()
    }))
    this.onCleanup(on('playerFell', () => { this.falls++ }))
  }

  onUpdate() {
    if (this.input.pressed('KeyR')) this.loadScene(this.nextScene)
    if (this.remaining > 0) this.drawStatus()
  }

  private get seconds() { return (this.time.elapsed - this.startedAt).toFixed(1) }

  private drawStatus() {
    const text = `Score ${this.score}   Left ${this.remaining}   Time ${this.seconds}s${this.falls ? `   Falls ${this.falls}` : ''}`
    if (this.status && this.status.textContent !== text) this.status.textContent = text
  }

  private win() {
    this.drawStatus() // onUpdate stops drawing here, which freezes the timer on the winning time
    if (this.message) this.message.textContent = `${this.winMessage} ${this.seconds}s. Press R to play again.`
    this.log(`Won in ${this.seconds}s with ${this.falls} falls`)
  }

  private createHud() {
    const parent = this.scene.getEngine().getRenderingCanvas()?.parentElement
    if (!parent) return
    const add = (owner: HTMLElement, css: string, text = '') => {
      const element = document.createElement('div')
      element.style.cssText = css
      element.textContent = text
      owner.append(element)
      return element
    }
    const hud = add(parent, 'position:absolute;inset:0;pointer-events:none;color:#fff;font:600 16px system-ui,sans-serif;text-shadow:0 1px 3px #000;white-space:pre')
    this.hud = hud
    this.status = add(hud, 'position:absolute;top:44px;left:16px;font-variant-numeric:tabular-nums')
    this.message = add(hud, 'position:absolute;top:38%;width:100%;text-align:center;font-size:28px')
    add(hud, 'position:absolute;bottom:16px;left:16px;font-size:12px;opacity:.8', 'WASD roll   Space jump   Drag orbit   Wheel zoom   R restart')
    this.onCleanup(() => this.hud?.remove())
  }
}
