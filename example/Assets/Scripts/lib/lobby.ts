import { Matrix, Vector3 } from '@babylonjs/core'
import type { NetError, NetHostOptions } from '@studio/runtime'
import type Online from '../Online'
import { CAST, THAI } from './people'
import { Sound } from './sound'
import { G } from './state'
import { town } from './town'
import { cast } from './util'

const CSS = `
.nb-lobby{right:6vw;top:50%;transform:translateY(-50%);width:330px;max-height:86vh;overflow:auto;padding:20px 22px;border-radius:8px;background:rgba(16,10,34,.93);pointer-events:auto;user-select:text;font-weight:500;font-size:14.5px;z-index:3}
.nb-lobby[hidden]{display:none}.nb-lobby h3{margin:0 0 12px;font-size:21px;color:#ffc7e2}
.nb-lobby label{display:block;margin:0 0 10px;color:#cfc6e6}.nb-lobby input:not([type=checkbox]),.nb-lobby select{display:block;box-sizing:border-box;width:100%;margin-top:3px;padding:8px 10px;border:1px solid #5b4c86;border-radius:4px;background:#0d0820;color:#fff;font:inherit}
.nb-lobby button{padding:9px 14px;border:0;border-radius:4px;background:#ff4fa3;color:#1a0612;font:700 14.5px "Segoe UI",system-ui;cursor:pointer}.nb-lobby button.plain{background:#3a2d63;color:#fff}.nb-lobby button:disabled{opacity:.5;cursor:default}
.nb-lobby :focus-visible{outline:2px solid #8ff0ff;outline-offset:2px}
.nb-lobby hr{border:0;border-top:1px solid #3a2d63;margin:16px 0}.nb-lobby .row{display:flex;gap:8px;align-items:end}.nb-lobby .row label{flex:1;margin:0}.nb-lobby .row+label{margin:10px 0 0}
.nb-lobby .code{font:800 30px/1.2 ui-monospace,Consolas,monospace;letter-spacing:.14em;color:#8dffb0}.nb-lobby .bad{color:#ff9aa8;min-height:1.3em;margin:10px 0 0}
.nb-lobby p{margin:6px 0 10px}.nb-lobby .check{display:flex;gap:8px;align-items:center;margin:12px 0}
.nb-list{width:100%;border-collapse:collapse;margin:4px 0 12px;font-variant-numeric:tabular-nums}.nb-list td,.nb-list th{padding:4px 6px 4px 0;text-align:right;font-weight:500}.nb-list td:first-child,.nb-list th:first-child{text-align:left}.nb-list th{color:#a89cc9;font-size:12.5px}.nb-list i{display:inline-block;width:9px;height:9px;border-radius:5px;margin-right:7px}
.nb-tag{left:0;top:0;white-space:nowrap;font-size:14px;will-change:transform}.nb-tag span{display:block;transform:translate(-50%,-100%);text-align:center}.nb-tag u{display:block;height:3px;margin:3px auto 0;width:46px;border-radius:2px;background:rgba(0,0,0,.55);overflow:hidden}.nb-tag u b{display:block;height:100%;background:currentColor;transform-origin:left}
.nb-chat{left:28px;bottom:262px;width:360px;display:flex;flex-direction:column;gap:4px;font-weight:500}.nb-chat div{transition:opacity .6s}.nb-chat input{pointer-events:auto;box-sizing:border-box;width:100%;padding:7px 10px;border:1px solid #8ff0ff;border-radius:4px;background:rgba(12,10,24,.86);color:#fff;font:inherit}
.nb-feed{right:30px;top:215px;text-align:right;display:flex;flex-direction:column;gap:4px;font-size:14px}.nb-feed div{transition:opacity .6s}
.nb-board{left:50%;top:18%;transform:translateX(-50%);min-width:380px;padding:16px 22px;border-radius:8px;background:rgba(16,10,34,.86)}.nb-board[hidden]{display:none}
`
const LEAST = 6
const head = new Vector3(), screen = new Vector3(), from = new Vector3()
const element = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e }

interface Tag { root: HTMLElement; name: Text; bar: HTMLElement; seen: boolean; wait: number }
/** Everything about playing together that is drawn over the picture: the menu, names above heads, chat, and who took out whom. */
export class Lobby {
  private readonly style = element('style', { textContent: CSS })
  private readonly panel = element('section', { className: 'nb-lobby', ariaLabel: 'Play together' })
  private readonly chatBox = element('div', { className: 'nb-chat' })
  private readonly feedBox = element('div', { className: 'nb-feed' })
  private readonly board = element('div', { className: 'nb-board', hidden: true })
  private readonly tagBox = element('div')
  private readonly list = new Map<number, Tag>()
  private typing: HTMLInputElement | null = null
  private placed = false
  private working = false
  private error = ''
  private shown = ''
  private tick = 0
  private readonly name = element('input', { maxLength: 24, autocomplete: 'off', spellcheck: false })
  private readonly look = element('select')
  private readonly server = element('input', { placeholder: 'this computer', autocomplete: 'off', spellcheck: false })
  private readonly code = element('input', { placeholder: 'any open game', maxLength: 12, autocomplete: 'off', spellcheck: false })

  /** Only there once a game has asked for one. */
  private readonly secret = element('input', { type: 'password', maxLength: 64, autocomplete: 'off' })
  private locked = false

  constructor(private readonly online: Online) {
    const { launch } = online.net, name = launch?.info?.name
    this.name.value = typeof name === 'string' ? name : online.name
    if (launch?.role === 'client') { this.server.value = launch.url ?? ''; this.code.value = launch.room ?? '' }
    online.onCleanup(online.net.on('failed', (code, message) => this.failed(code, message)))
    const looks = town().bangkok ? THAI : CAST
    this.look.append(new Option('Surprise me', ''), new Option('Hero', 'Hero'), ...[...new Set(Object.values(looks).flat())].map(l => new Option(l.replace(/^Th(?=[A-Z])/, ''), l)))
    this.look.value = online.look
  }
  private failed(code: string, message: string) {
    this.error = message || 'That did not work.'
    if (code !== 'password') return
    // Nothing was wrong yet if nobody has been asked for it.
    if (!this.secret.value && !this.online.net.launch?.password) this.error = 'This game has a password.'
    this.locked = true
    this.secret.value = ''
  }
  dispose() { for (const e of [this.style, this.panel, this.chatBox, this.feedBox, this.board, this.tagBox]) e.remove() }
  get busy(): boolean { return !!this.typing }

  private place() {
    const { hud } = G
    if (this.placed || !hud?.root) return
    this.placed = true
    hud.root.parentElement!.append(this.style)
    hud.root.append(this.tagBox, this.chatBox, this.feedBox, this.board, this.panel)
    // The canvas behind the menu must not take part.
    for (const type of ['pointerdown', 'wheel'] as const) this.panel.addEventListener(type, e => e.stopPropagation())
  }
  update() {
    this.place()
    const { online } = this, { hud } = G, { net, input } = online
    if (!hud || !this.placed) return
    const open = !G.started || hud.paused
    this.panel.hidden = !open
    if ((this.tick -= online.time.delta || 0.016) < 0 || !open !== this.closed) { this.tick = 0.5; this.closed = !open; if (open) this.draw() }
    const scores = online.playing && !open && !this.typing && input.isDown('Tab')
    if (this.board.hidden === scores) { this.board.hidden = !scores; if (scores) this.board.replaceChildren(this.scores()) }
    if (online.playing && !open && !hud.cityOpen && !this.typing && (input.pressed('Enter') || input.pressed('NumpadEnter'))) this.type()
    if (this.typing && (!net.online || open)) this.stopTyping()
  }
  private closed = false

  // --- The menu -----------------------------------------------------------------------------------------------------------
  private draw() {
    const { online } = this, { net } = online
    const key = JSON.stringify([net.online, this.working, this.error, this.locked, net.room, net.isHost, online.pvp, net.addresses, net.online && this.rows().map(r => r.slice(0, 4))])
    if (key === this.shown) return
    // Whoever writes in a field keeps it.
    const focus = document.activeElement
    this.shown = key
    const say = element('p', { className: 'bad', textContent: this.error, role: 'alert' })
    if (net.online) {
      const fights = element('input', { type: 'checkbox', checked: online.pvp, disabled: !net.isHost, onchange: () => online.setPvp(fights.checked) })
      const where = net.addresses.length ? [element('p', {}, `Others join with this code. In the same network their server is ${net.addresses[0]}.`)] : [element('p', {}, 'Others join with this code.')]
      this.panel.replaceChildren(element('h3', { textContent: 'Playing together' }), element('div', { className: 'code', textContent: net.room }), ...where, this.scores(), element('label', { className: 'check' }, fights, net.isHost ? 'Players can hurt each other' : `Players ${online.pvp ? 'can' : 'cannot'} hurt each other`),
        element('button', { className: 'plain', textContent: 'Leave the game', onclick: () => net.leave() }), say)
      return
    }
    const host = element('button', { textContent: 'Open a game', disabled: this.working, onclick: () => void this.go(() => this.host({ ...this.who(), ...(this.server.value.trim() ? { url: this.server.value.trim() } : {}), meta: { name: this.who().info.name || 'Neon Bay' }, listed: true })) })
    const join = element('button', { textContent: this.working ? 'Please wait' : 'Join', disabled: this.working, onclick: () => void this.go(() => this.join()) })
    this.panel.replaceChildren(element('h3', { textContent: 'Play together' }), element('label', {}, 'Your name', this.name), element('label', {}, 'How others see you', this.look), host, element('hr'),
      element('label', {}, 'Address of the server', this.server), element('div', { className: 'row' }, element('label', {}, 'Code', this.code), join), ...(this.locked ? [element('label', {}, 'Password of the game', this.secret)] : []), say)
    if (focus instanceof HTMLElement && this.panel.contains(focus)) focus.focus()
  }
  private who() { return { info: { name: this.name.value.trim().slice(0, 24), look: this.look.value } } }
  private async host(o: NetHostOptions) {
    const { net } = this.online
    // The room would only exist in this page.
    if (!o.url && !net.canOpenServer && !net.launch?.url && !net.settings.server) throw new Error('A web page cannot be a server. Enter the address of one, or use the desktop game.')
    return net.host(o)
  }
  private async join() {
    const { net } = this.online, url = this.server.value.trim() || 'localhost', room = this.code.value.trim().toUpperCase()
    await net.join({ ...this.who(), url, ...(room ? { room } : {}), ...(this.locked ? { password: this.secret.value } : {}) })
  }
  private async go(start: () => Promise<unknown>) {
    if (this.working) return
    this.working = true
    this.error = ''
    this.online.remember(this.name.value.trim(), this.look.value)
    Sound.unlock()
    this.draw()
    try {
      await start()
      // Straight into the game. Where the browser refuses the mouse, the next click takes it.
      if (!G.started) { G.started = true; this.online.input.lockPointer() }
      G.player?.hold()
      G.hud?.resume()
      if (this.online.net.isHost) G.hud?.toast(`Your game is open. Code: ${this.online.net.room}`)
    } catch (e) { this.failed((e as NetError).code, (e as NetError).message) }
    this.working = false
    this.shown = ''
    this.draw()
  }
  /** Name, kills, deaths, delay and colour of everyone. */
  private rows(): (string | number)[][] {
    const { online } = this, { net } = online
    return [...net.players.values()].map(p => { const s = online.rivals.get(p.id)?.state; return [online.nameOf(p.id) + (p.isLocal ? ' (you)' : ''), p.isLocal ? online.kills : s?.kills ?? 0, p.isLocal ? online.deaths : s?.deaths ?? 0, online.rivals.get(p.id)?.color ?? online.myColor, p.isLocal ? 0 : Math.round(p.rtt * 1000)] }).sort((a, b) => (b[1] as number) - (a[1] as number))
  }
  private scores(): HTMLElement {
    const cell = (tag: 'td' | 'th', ...c: (Node | string)[]) => element(tag, {}, ...c)
    return element('table', { className: 'nb-list' }, element('tr', {}, cell('th', 'Player'), cell('th', 'Kills'), cell('th', 'Deaths'), cell('th', 'Delay')),
      ...this.rows().map(([name, kills, deaths, color, delay]) => { const dot = element('i'); dot.style.background = String(color); return element('tr', {}, cell('td', dot, String(name)), cell('td', String(kills)), cell('td', String(deaths)), cell('td', delay ? `${delay} ms` : '')) }))
  }

  // --- Chat and news ---------------------------------------------------------------------------------------------------------
  private type() {
    const input = this.typing = element('input', { maxLength: 200, placeholder: 'Message to everyone', ariaLabel: 'Message to everyone', autocomplete: 'off' })
    input.addEventListener('keydown', e => {
      e.stopPropagation()
      if (e.key === 'Enter') { this.online.say(input.value); this.stopTyping() } else if (e.key === 'Escape') this.stopTyping()
    })
    input.addEventListener('blur', () => this.stopTyping())
    this.chatBox.append(input)
    input.focus({ preventScroll: true })
  }
  private stopTyping() {
    const input = this.typing
    if (!input) return
    this.typing = null
    input.remove()
    this.online.scene.getEngine().getRenderingCanvas()?.focus({ preventScroll: true })
  }
  private line(box: HTMLElement, line: HTMLElement, most: number, seconds: number) {
    if (this.typing && box === this.chatBox) box.insertBefore(line, this.typing); else box.append(line)
    const lines = [...box.children].filter(e => e !== this.typing)
    for (const e of lines.slice(0, Math.max(0, lines.length - most))) e.remove()
    setTimeout(() => { line.style.opacity = '0' }, seconds * 1000)
    setTimeout(() => line.remove(), seconds * 1000 + 700)
  }
  chat(name: string, color: string, text: string) {
    const who = element('b', { textContent: `${name}: ` })
    who.style.color = color
    this.line(this.chatBox, element('div', {}, who, text), 7, 12)
    Sound.click()
  }
  feed(text: string) { this.line(this.feedBox, element('div', { textContent: text }), 5, 7) }

  // --- Names above heads -----------------------------------------------------------------------------------------------------
  tags() {
    const { online } = this, { scene } = online, camera = scene.activeCamera, canvas = scene.getEngine().getRenderingCanvas()
    for (const [id, t] of this.list) if (!online.rivals.has(id)) { t.root.remove(); this.list.delete(id) }
    if (!camera || !canvas || !this.placed) return
    const w = canvas.clientWidth, h = canvas.clientHeight
    for (const { id, npc, name, color, state } of online.rivals.values()) {
      let t = this.list.get(id)
      if (!t) {
        const text = document.createTextNode(name), fill = element('b'), root = element('div', { className: 'nb-tag' }, element('span', {}, text, element('u', {}, fill)))
        root.style.color = color; root.style.position = 'absolute'
        this.tagBox.append(root)
        this.list.set(id, t = { root, name: text, bar: fill, seen: false, wait: 0 })
      }
      let show = false
      if (npc && !npc.idle) {
        const p = npc.node.position, far = Vector3.Distance(p, camera.globalPosition)
        if (far < 160) {
          if ((t.wait -= online.time.delta) < 0) {
            t.wait = 0.25
            head.set(p.x, p.y + 1.6, p.z)
            const hit = far > LEAST ? cast(scene, from.copyFrom(camera.globalPosition), head, G.player?.car?.body ?? G.player?.body) : null
            t.seen = !hit || hit.distance > far - 3.5
          }
          head.set(p.x, p.y + (online.seatOf(npc.puppet!) ? 1.75 : 2.05), p.z)
          Vector3.ProjectToRef(head, Matrix.IdentityReadOnly, scene.getTransformMatrix(), camera.viewport.toGlobal(w, h), screen)
          show = t.seen && screen.z > 0 && screen.z < 1
          if (show) { t.root.style.transform = `translate(${screen.x.toFixed(1)}px,${screen.y.toFixed(1)}px)`; t.root.style.opacity = String(Math.min(1, (160 - far) / 40)); t.bar.style.transform = `scaleX(${Math.min(1, state.health / 100)})` }
        }
      }
      t.root.style.display = show ? '' : 'none'
    }
  }
}
