import { Behaviour } from '@studio/runtime'
import { AIRFIELD, blockKind, BLOCKS, LAND, PITCH, ROAD, roadLine, type BlockKind } from './lib/layout'
import { length, type Point } from './lib/net'
import { BKK, COUNTRY, EDGE, RAIL, town } from './lib/town'
import { Sound } from './lib/sound'
import { G } from './lib/state'
import { clamp } from './lib/util'
import { Quality } from './lib/graphics'
import { WEAPONS, WEAPON_KEYS, WEAPON_ORDER, type WeaponId } from './lib/weapons'

const CSS = `
.nb{position:absolute;inset:0;pointer-events:none;overflow:hidden;color:#fff;font:600 15px/1.3 "Segoe UI",system-ui,sans-serif;text-shadow:0 1px 3px rgba(0,0,0,.8);user-select:none}
.nb>*{position:absolute}
.nb-top{top:26px;right:30px;text-align:right}
.nb-fps{font-size:17px;color:#ffe28a;font-variant-numeric:tabular-nums}
.nb-clock{font-size:19px;letter-spacing:.06em;opacity:.9}
.nb-money{font-size:31px;font-weight:800;color:#8dffb0;letter-spacing:.01em;font-variant-numeric:tabular-nums}
.nb-stars{font-size:25px;letter-spacing:.12em;color:rgba(255,255,255,.22)}
.nb-stars b{color:#ffd84d;text-shadow:0 0 12px rgba(255,190,40,.7)}
.nb-stars.search b{animation:nb-blink .7s steps(2) infinite}
.nb-gun{margin-top:6px;font-size:16px}.nb-gun b{font-size:23px;font-variant-numeric:tabular-nums}
.nb-map{left:28px;bottom:30px;width:232px}
.nb-map canvas{position:static;display:block;width:232px;height:168px;border-radius:6px;box-shadow:0 2px 14px rgba(0,0,0,.45)}
.nb-street{position:absolute;left:0;bottom:22px;width:220px;padding-left:10px;font-size:14px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.nb-bars{display:flex;gap:5px;margin-top:6px}.nb-bars i{flex:1;height:8px;border-radius:2px;background:rgba(0,0,0,.5);overflow:hidden}
.nb-bars u{display:block;height:100%;width:100%;transform-origin:left;background:#ff5fa2}.nb-bars i+i u{background:#4fdcff}
.nb-speed{right:32px;bottom:30px;text-align:right;font-variant-numeric:tabular-nums}.nb-speed b{font:italic 800 48px/1 "Segoe UI",system-ui}.nb-speed small{display:block;font-size:14px;opacity:.85}
.nb-goal{left:50%;bottom:56px;transform:translateX(-50%);max-width:min(720px,70vw);text-align:center;font-size:19px;text-wrap:balance}
.nb-say{left:50%;bottom:96px;transform:translateX(-50%);max-width:min(760px,74vw);text-align:center;font-size:21px;font-weight:500;text-wrap:balance}.nb-say b{color:#ff9ccb}
.nb-toast{left:30px;top:28px;display:flex;flex-direction:column;gap:6px}.nb-toast span{background:rgba(12,10,24,.66);padding:8px 14px;border-radius:4px;transition:opacity .4s}
.nb-cross{left:50%;top:50%;width:26px;height:26px;margin:-13px;opacity:.9}
.nb-cross:before{content:"";position:absolute;left:11px;top:11px;width:4px;height:4px;border-radius:2px;background:#fff;box-shadow:0 0 2px #000}
.nb-hit{inset:0;margin:auto;width:26px;height:26px;opacity:0;background:linear-gradient(45deg,transparent 47%,#fff 47% 53%,transparent 53%),linear-gradient(-45deg,transparent 47%,#fff 47% 53%,transparent 53%)}
.nb-scope{inset:0;display:none;background:radial-gradient(circle at center,transparent 0 37vh,#050505 37.6vh)}.nb-scope:before,.nb-scope:after{content:"";position:absolute;background:rgba(0,0,0,.8)}.nb-scope:before{left:50%;top:0;bottom:0;width:1.5px}.nb-scope:after{top:50%;left:0;right:0;height:1.5px}
.nb-hurt{inset:0;opacity:0;background:radial-gradient(ellipse at center,transparent 45%,rgba(190,0,20,.75))}
.nb-foe{left:50%;top:34px;width:300px;margin-left:-150px;text-align:center;opacity:0;transition:opacity .25s;font-size:14px;letter-spacing:.04em}.nb-foe i{display:block;height:7px;margin-top:5px;border-radius:2px;background:rgba(0,0,0,.55);overflow:hidden}.nb-foe u{display:block;height:100%;transform-origin:left;background:#d3192e;transition:transform .12s}
.nb-combo{right:17%;top:42%;text-align:center;font:italic 900 58px/1 "Segoe UI",system-ui;color:#fff;opacity:0;transition:opacity .2s;text-shadow:0 0 18px #ff2a45,0 3px 8px #000}.nb-combo small{display:block;font-size:17px;letter-spacing:.12em;color:#ff8f9c}
.nb-fade{inset:0;background:#050406;opacity:0;transition:opacity .6s}
.nb-big{inset:0;display:grid;place-content:center;text-align:center;opacity:0;transition:opacity .35s;font:italic 900 clamp(44px,8vw,108px)/1 "Segoe UI",system-ui;letter-spacing:.02em}
.nb-big small{display:block;font:600 22px/1.4 "Segoe UI",system-ui;margin-top:14px;letter-spacing:0}
.nb-title{inset:0;display:grid;align-content:center;padding-left:8vw;background:linear-gradient(90deg,rgba(18,6,38,.78),rgba(18,6,38,.12) 62%,transparent);opacity:0;transition:opacity .6s}.nb.front .nb-title{opacity:1}
/* Nothing lies under the title and the menu beside it. */
.nb-top,.nb-map{transition:opacity .6s}.nb.front :is(.nb-top,.nb-map,.nb-cross){opacity:0}
.nb-title h1{margin:0;font:italic 400 clamp(34px,min((86vw - 394px)/6.8,18vh),150px)/.95 "Brush Script MT","Segoe Script",cursive;color:#ff8fc6;white-space:nowrap;text-shadow:0 0 6px #ff4fa3,0 0 26px #ff2d8f,0 0 70px #b0126a}
.nb-title h2{margin:10px 0 34px;font:600 22px/1.3 "Segoe UI",system-ui;color:#8ff0ff}
.nb-title p{margin:0 0 26px;font-size:20px}.nb-keys{display:grid;grid-template-columns:auto auto;gap:5px 18px;width:max-content;font-weight:500;font-size:14.5px;opacity:.92}.nb-keys b{color:#ffd98a;font-weight:600}
.nb-pause{inset:0;display:none;place-content:center;text-align:center;background:rgba(10,6,24,.62);font-size:30px}.nb-pause small{display:block;font-size:16px;font-weight:500;margin-top:8px}
.nb-shop{left:50%;top:50%;transform:translate(-50%,-50%);display:none;min-width:400px;background:rgba(16,10,34,.93);border-radius:8px;padding:22px 26px}
.nb-shop h3{margin:0 0 12px;font-size:24px;color:#ffc7e2}.nb-shop div{display:flex;gap:14px;padding:6px 0;font-weight:500}.nb-shop div span{flex:1}.nb-shop div.no{opacity:.4}.nb-shop p{margin:12px 0 0;font-size:13.5px;font-weight:500;opacity:.8}
.nb-city{inset:0;display:none;place-content:center;background:rgba(14,8,30,.86)}.nb-city canvas{position:static;display:block;width:min(92vw,calc(84vh*1.36));aspect-ratio:1.36;border-radius:8px;box-shadow:0 6px 40px rgba(0,0,0,.6)}
.nb-city p{margin:12px 2px 0;display:flex;justify-content:space-between;gap:24px;font-weight:500}
@keyframes nb-blink{50%{opacity:.25}}
@media (max-height:720px){.nb-title h2{margin:4px 0 14px;font-size:18px}.nb-title p{margin-bottom:12px;font-size:17px}.nb-keys{gap:2px 16px;font-size:13px}}
@media (prefers-reduced-motion:reduce){.nb *{animation:none!important;transition:none!important}}
`
const KEYS: [string, string][] = [['W A S D', 'Walk, drive or fly'], ['Shift', 'Sprint, descend, wheelie'], ['Space', 'Jump, handbrake, climb'], ['F', 'Get in or out'], ['F, then Space', 'In the air: jump, open the parachute'], ['Mouse', 'Look, aim (right), fire (left)'], ['1 to 0, wheel', 'Choose a weapon'], ['1, then left / right', 'Fists: punch, kick'], ['Q  V', 'Block; kick at any time'], ['R  G', 'Reload, set off charges'], ['E', 'Skytrain, motorbike taxi, shop'], ['T  H', 'Radio, horn'], ['M', 'City map'], ['Enter', 'Chat, when playing together'], ['Esc', 'Pause'], ['P', 'Graphics: best or fast']]
/** Colours of the blocks on the map. */
const GROUND: Partial<Record<BlockKind, string>> = { park: '#7fa66a', suburb: '#a9bd8b', docks: '#a79f97', downtown: '#b9aebf', beach: '#e3b9bd' }
/** The big map shows this part of the world. */
const CITY = { x: -115, z: -12, w: 1040, h: 1040 / 1.36, pixels: 1632 }
/** Colour and extra width of the streets on the map of Bangkok, by class. */
const STREETS = [['#9a958f', 0], ['#a8a39c', 1], ['#f2eee4', 3], ['#f7e3a2', 5], ['#f2c46a', 6], ['#e08e4a', 2]] as const
const SQUARE = 250
export interface Blip { x: number; z: number; color: string; letter?: string; big?: boolean }

/** Everything drawn over the picture: health, money, stars, minimap, messages, shop and title. */
export default class Hud extends Behaviour {
  shopOpen = false
  root!: HTMLElement
  readonly el: Record<string, HTMLElement> = {}
  private map!: CanvasRenderingContext2D
  private city!: CanvasRenderingContext2D
  cityOpen = false
  /** Where the player wants to go. */
  destination: Point | null = null
  private readonly cursor = { x: 0, z: 0 }
  private shown: Record<string, string> = {}
  private red = 0
  private hitTime = 0
  private bigTime = 0
  private sayTime = 0
  paused = false
  /** The keyboard and the mouse belong to a map or a menu, although the game goes on: that is so among other players. */
  get away(): boolean { const o = G.online; return !!o?.playing && (this.paused || this.cityOpen || o.busy) }
  private fpsTime = 0

  onStart() {
    const host = this.scene.getEngine().getRenderingCanvas()?.parentElement
    if (!host) return
    const style = document.createElement('style')
    style.textContent = CSS
    this.root = document.createElement('div')
    this.root.className = 'nb'
    this.root.innerHTML = `
      <div class="nb-scope" data-k="scope"></div><div class="nb-hurt" data-k="hurt"></div>
      <div class="nb-top"><div class="nb-fps" data-k="fps"></div><div class="nb-clock" data-k="clock"></div><div class="nb-money" data-k="money"></div><div class="nb-stars" data-k="stars"></div><div class="nb-gun" data-k="gun"></div></div>
      <div class="nb-map"><canvas width="464" height="336" data-k="map"></canvas><div class="nb-street" data-k="street"></div><div class="nb-bars"><i><u data-k="health"></u></i><i><u data-k="armor"></u></i></div></div>
      <div class="nb-speed" data-k="speed"></div><div class="nb-goal" data-k="goal"></div><div class="nb-say" data-k="say" role="status"></div>
      <div class="nb-toast" data-k="toasts"></div><div class="nb-cross" data-k="cross"></div><div class="nb-hit" data-k="hit"></div>
      <div class="nb-foe" data-k="foe"><span data-k="foeName"></span><i><u data-k="foeHealth"></u></i></div><div class="nb-combo" data-k="combo"></div>
      <div class="nb-fade" data-k="fade"></div><div class="nb-big" data-k="big"></div>
      <div class="nb-shop" data-k="shop"></div>
      <div class="nb-city" data-k="city"><div><canvas width="1632" height="1200" data-k="cityMap"></canvas><p><span>Click: set destination &nbsp; Wheel: zoom &nbsp; Right click: remove it &nbsp; M: close</span><span data-k="tapes"></span></p></div></div>
      <div class="nb-pause" data-k="pause"><div><span data-k="pauseText">Paused</span><small>Click to go on</small><small data-k="graphics"></small></div></div>
      <div class="nb-title" data-k="title"><div><h1>${town().bangkok ? 'Neon Bay: Bangkok' : 'Neon Bay'}</h1><h2>${town().bangkok ? 'Silom and Sathorn, between the river and the park' : 'Miami, summer of 1980'}</h2><p>Click to play</p><div class="nb-keys">${KEYS.map(([k, t]) => `<b>${k}</b><span>${t}</span>`).join('')}</div></div></div>`
    for (const e of this.root.querySelectorAll<HTMLElement>('[data-k]')) this.el[e.dataset.k!] = e
    this.map = (this.el.map as HTMLCanvasElement).getContext('2d')!
    this.city = (this.el.cityMap as HTMLCanvasElement).getContext('2d')!
    host.append(style, this.root)
    this.onCleanup(() => { style.remove(); this.root.remove() })
    Quality.apply(this.world)
    G.hud = this
  }
  onDestroy() { if (G.hud === this) G.hud = null }

  // --- Messages ---------------------------------------------------------------------------------------------------------
  toast(text: string) {
    const span = document.createElement('span')
    span.textContent = text
    this.el.toasts!.append(span)
    while (this.el.toasts!.childElementCount > 5) this.el.toasts!.firstElementChild!.remove()
    setTimeout(() => { span.style.opacity = '0' }, 3600)
    setTimeout(() => span.remove(), 4100)
  }
  /** Instruction at the bottom; empty to remove it. */
  goal(text: string) { this.text('goal', text) }
  /** A line of dialogue. */
  say(who: string, line: string, seconds: number) {
    const name = document.createElement('b')
    name.textContent = who ? `${who}: ` : ''
    this.el.say!.replaceChildren(name, line)
    this.sayTime = seconds
  }
  big(text: string, color: string, seconds: number, below = '') {
    const e = this.el.big!, small = document.createElement('small')
    small.textContent = below
    e.replaceChildren(text, small)
    e.style.color = color
    e.style.textShadow = `0 0 26px ${color}, 0 3px 10px #000`
    e.style.opacity = '1'
    this.bigTime = seconds
  }
  hurt(amount: number) { this.red = Math.min(1, this.red + 0.15 + amount / 60) }
  hitMarker(head: boolean) { this.hitTime = 0.16; this.el.hit!.style.filter = head ? 'sepia(1) saturate(20) hue-rotate(-40deg)' : '' }
  flashStars() { this.el.stars!.animate([{ transform: 'scale(1.5)' }, { transform: 'scale(1)' }], 400) }
  setPaused(on: boolean) {
    // Without a mouse lock (a gamepad, an embedded page) the game simply goes on.
    if (on === this.paused || (on && !this.hadLock)) { this.hadLock ||= !on; return }
    if (on) this.showCity(false)
    this.paused = on
    this.hadLock = true
    this.time.scale = on && !G.online?.playing ? 0 : 1
    Sound.quiet(on && !G.online?.playing)
    if (on) this.showGraphics()
    this.el.pause!.style.display = on ? 'grid' : 'none'
    this.el.pauseText!.textContent = G.online?.playing ? 'The game goes on' : 'Paused'
  }
  private showGraphics(changed = false) {
    const fast = Quality.choice === 'fast'
    this.el.graphics!.textContent = `P: graphics ${fast ? 'fast' : 'best'}${changed ? '. The number of cars and people changes at the next start.' : ''}`
    if (changed && !this.paused) this.toast(`Graphics: ${fast ? 'fast' : 'best'}. The number of cars and people changes at the next start.`)
  }
  private hadLock = false
  /** A click goes on with the game, even where the browser refuses to lock the mouse. */
  resume() { if (this.paused) { this.input.lockPointer(); this.setPaused(false) } }

  // --- Gun shop ---------------------------------------------------------------------------------------------------------
  private readonly stock: WeaponId[] = WEAPON_ORDER.filter(id => WEAPONS[id].price > 0)
  openShop() { this.shopOpen = true; this.drawShop(); this.el.shop!.style.display = 'block' }
  private closeShop() { this.shopOpen = false; this.el.shop!.style.display = 'none' }
  private drawShop() {
    const money = G.player?.money ?? 0, rows = [...this.stock.map(id => [WEAPONS[id].name, `${WEAPONS[id].pack} rounds`, WEAPONS[id].price] as const), ['Body armour', '', 400] as const]
    this.el.shop!.innerHTML = `<h3>Gun shop</h3>${rows.map(([n, info, p], i) => `<div class="${p > money ? 'no' : ''}"><b>${i === 9 ? 0 : i === 10 ? '-' : i + 1}</b><span>${n}</span><em>${info}</em><b>$${p}</b></div>`).join('')}<p>Number to buy, E to leave</p>`
  }
  private updateShop() {
    const player = G.player
    if (!player) return
    if (this.input.pressed('KeyE') || this.input.pressed('KeyF') || player.state !== 'alive') { if (this.opened) this.closeShop(); this.opened = false; return }
    this.opened = true
    for (let i = 0; i <= this.stock.length; i++) if (this.input.pressed(WEAPON_KEYS[i]!)) {
      const id = this.stock[i], price = id ? WEAPONS[id].price : 400
      if (player.money < price) { this.toast('Not enough money.'); return }
      player.pay(-price)
      if (id) player.give(id); else player.armor = 100
      Sound.pickup()
      this.drawShop()
    }
  }
  private opened = false
  private combo = 0

  // --- Every frame ------------------------------------------------------------------------------------------------------
  private text(key: string, value: string) { if (this.shown[key] !== value) { this.shown[key] = value; this.el[key]!.textContent = value } }
  private html(key: string, value: string) { if (this.shown[key] !== value) { this.shown[key] = value; this.el[key]!.innerHTML = value } }
  private width(key: string, share: number) { this.el[key]!.style.transform = `scaleX(${clamp(share, 0, 1).toFixed(3)})` }

  onUpdate(dt: number) {
    // Twice a second, so that the number can be read.
    if (this.root && (this.fpsTime -= dt) <= 0) { this.fpsTime = 0.5; this.text('fps', `${Math.round(this.scene.getEngine().getFps())} FPS`) }
    const player = G.player
    if (!this.root || !player) return
    if (this.input.pressed('KeyP') && !G.online?.busy) { Quality.change(this.world); this.showGraphics(true) }
    if (this.shopOpen) this.updateShop()
    this.updateCity()
    this.root.classList.toggle('front', !G.started)
    this.red = Math.max(0, this.red - dt * 1.4)
    this.el.hurt!.style.opacity = String(Math.max(this.red, player.health < 25 ? 0.35 : 0))
    this.hitTime -= dt
    this.el.hit!.style.opacity = this.hitTime > 0 ? '1' : '0'
    if (this.bigTime > 0 && (this.bigTime -= dt) <= 0) this.el.big!.style.opacity = '0'
    if (this.sayTime > 0 && (this.sayTime -= dt) <= 0) this.el.say!.replaceChildren()

    this.text('clock', G.day?.clock ?? '')
    this.text('money', `$${player.money.toLocaleString('en-US')}`)
    const stars = G.wanted?.stars ?? 0
    this.html('stars', `<b>${'★'.repeat(stars)}</b>${'★'.repeat(5 - stars)}`)
    this.el.stars!.classList.toggle('search', !!G.wanted?.searching)
    const gun = WEAPONS[player.weapon], rounds = player.ammo.get(player.weapon)
    const scoped = player.scoped > 0
    this.el.scope!.style.display = scoped ? 'block' : 'none'
    if (player.car?.spec.armed || player.car?.spec.mode === 'tank') this.html('gun', player.car.spec.mode === 'tank' ? 'Cannon, machine gun' : 'Machine gun, rockets')
    else this.html('gun', gun.thrown ? `${gun.name} <b>${(rounds?.loaded ?? 0) + (rounds?.spare ?? 0)}</b>` : gun.magazine ? `${gun.name} <b>${player.reloading > 0 ? '--' : rounds?.loaded}</b> / ${rounds?.spare}` : gun.name)
    this.width('health', player.health / 100)
    this.width('armor', player.armor / 100)
    const foe = player.brawling ? player.foe : null
    this.el.foe!.style.opacity = foe ? '1' : '0'
    if (foe) { this.text('foeName', foe.puppet?.rival?.name ?? (foe.role === 'cop' ? 'Police officer' : foe.hard ? 'Brawler' : 'Passer-by')); this.width('foeHealth', foe.health / foe.full) }
    if (player.combo !== this.combo) {
      if (player.combo > this.combo && player.combo > 1) { this.html('combo', `${player.combo}<small>${player.combo > 11 ? 'UNSTOPPABLE' : player.combo > 7 ? 'BRUTAL' : 'HITS'}</small>`); this.el.combo!.animate([{ transform: 'scale(1.45)' }, { transform: 'scale(1)' }], 160) }
      this.combo = player.combo
      this.el.combo!.style.opacity = this.combo > 1 ? '1' : '0'
    }
    const car = player.car
    this.html('speed', car ? `<b>${Math.round(Math.abs(car.speed) * (town().bangkok ? 3.6 : 2.237))}</b> ${town().bangkok ? 'km/h' : 'mph'}<small>${car.spec.mode === 'heli' || car.spec.mode === 'plane' ? `${Math.max(0, Math.round(car.node.position.y * 3.281))} ft, ` : ''}${car.title}</small>` : '')
    this.el.cross!.style.display = !scoped && ((!car && player.weapon !== 'fists') || (car && (gun.driveBy || car.spec.armed || car.spec.mode === 'tank'))) ? '' : 'none'
    this.drawMap()
    this.nameStreet()
  }
  /** Darkens the picture, for example while time passes. */
  fade(on: boolean) { this.el.fade!.style.opacity = on ? '1' : '0' }
  private streetWait = 0
  private nameStreet() {
    if ((this.streetWait -= this.time.delta) > 0 || !town().bangkok) return
    this.streetWait = 0.6
    const p = G.player!.position, s = town().net.nearest(p, p.y)
    this.text('street', s && s.lane.street.name && Math.hypot(s.x - p.x, s.z - p.z) < s.lane.street.width / 2 + 9 ? s.lane.street.name : '')
  }

  // --- Maps -------------------------------------------------------------------------------------------------------------
  private showCity(on: boolean) {
    if (on === this.cityOpen) return
    this.cityOpen = on
    this.time.scale = on && !G.online?.playing ? 0 : 1
    this.el.city!.style.display = on ? 'grid' : 'none'
    if (on) { const p = this.destination ?? G.player!.position; if (town().bangkok) Object.assign(this.view, town().view); this.cursor.x = p.x; this.cursor.z = p.z }
  }
  private updateCity() {
    const { input, cursor } = this, player = G.player!
    if (this.destination && Math.hypot(player.position.x - this.destination.x, player.position.z - this.destination.z) < 14) { this.destination = null; this.toast('You have arrived.') }
    if ((input.pressed('KeyM') || input.padPressed(8)) && G.started && !this.paused && !this.shopOpen && (this.cityOpen || player.state === 'alive')) this.showCity(!this.cityOpen)
    if (!this.cityOpen) return
    // The wheel zooms around the cursor, and at the edge of the picture the map moves along.
    const { view } = this, all = town().bangkok ? town().view : CITY, turn = Math.sign(input.wheel) || (+input.padPressed(4) - +input.padPressed(5))
    const { w: before } = view, step = before / this.el.cityMap!.clientWidth, H = all.w / 1.36
    cursor.x = clamp(cursor.x + (input.mouseDelta.x + input.padAxis(0) * 9) * step, all.x - all.w / 2 + 5, all.x + all.w / 2 - 5)
    cursor.z = clamp(cursor.z - (input.mouseDelta.y + input.padAxis(1) * 9) * step, all.z - H / 2 + 5, all.z + H / 2 - 5)
    view.w = clamp(before * 1.35 ** turn, Math.min(700, all.w), all.w)
    const zoom = view.w / before, w = view.w / 2, h = w / 1.36, rim = view.w * 0.02
    view.x = cursor.x + (view.x - cursor.x) * zoom; view.z = cursor.z + (view.z - cursor.z) * zoom
    view.x = clamp(clamp(view.x, cursor.x - w + rim, cursor.x + w - rim), all.x - all.w / 2 + w, all.x + all.w / 2 - w)
    view.z = clamp(clamp(view.z, cursor.z - h + rim, cursor.z + h - rim), all.z - H / 2 + h, all.z + H / 2 - h)
    if (input.mousePressed() || input.padPressed(0)) { this.destination = { ...cursor }; Sound.click() }
    if (input.mousePressed('right') || input.padPressed(1)) this.destination = null
    this.drawCity()
  }
  /** What the large map shows: all of a small town, and around the hero in a large one. */
  private view = { ...CITY }
  private drawCity() {
    const g = this.city, { x: X, z: Z, w: W } = this.view, scale = CITY.pixels / W, h = CITY.pixels / 1.36, { cursor } = this, player = G.player!
    const px = (x: number) => (x - X) * scale + CITY.pixels / 2, py = (z: number) => h / 2 - (z - Z) * scale
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.fillStyle = '#2b8fa8'
    g.fillRect(0, 0, CITY.pixels, h)
    g.setTransform(scale, 0, 0, -scale, CITY.pixels / 2 - X * scale, h / 2 + Z * scale)
    this.ground(g)
    const way = this.way()
    this.line(g, way, Math.max(5, 4 / scale))
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.lineJoin = 'round'
    // From far away the names of the town would lie on top of each other.
    const near = W < 6500 || !town().bangkok, country = town().bangkok ? COUNTRY.spots : []
    for (const q of [...(near ? Object.values(town().places) : []), ...country]) if (q.icon && (near || q.icon !== 'F')) {
      this.dot(g, px(q.x), py(q.z), { ...q, letter: q.icon }, 1.25)
      g.font = '600 19px "Segoe UI"'; g.textAlign = 'center'; g.textBaseline = 'top'
      g.lineWidth = 5; g.strokeStyle = 'rgba(20,14,34,.85)'; g.strokeText(q.name, px(q.x), py(q.z) + 20)
      g.fillStyle = '#fff'; g.fillText(q.name, px(q.x), py(q.z) + 20)
    }
    for (const b of [...(G.missions?.blips ?? []), ...(G.online?.blips ?? [])]) this.dot(g, px(b.x), py(b.z), b, 1.25)
    if (this.destination) this.dot(g, px(this.destination.x), py(this.destination.z), { ...this.destination, color: '#ff4fd8', big: true }, 1.25)
    g.setTransform(1, 0, 0, 1, px(player.position.x), py(player.position.z))
    this.arrow(g, player.car ? player.car.yaw : player.facing, 1.5)
    g.setTransform(1, 0, 0, 1, px(cursor.x), py(cursor.z))
    g.beginPath(); g.arc(0, 0, 13, 0, 7); g.moveTo(-24, 0); g.lineTo(-6, 0); g.moveTo(6, 0); g.lineTo(24, 0); g.moveTo(0, -24); g.lineTo(0, -6); g.moveTo(0, 6); g.lineTo(0, 24)
    g.lineWidth = 6; g.strokeStyle = 'rgba(20,14,34,.8)'; g.stroke(); g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke()
    this.text('tapes', `${way.length ? `${(length(way) / 1609).toFixed(1)} miles to go,  ` : ''}mixtapes ${G.explore?.found.size ?? 0} of ${town().tapes.length}`)
  }
  private found: Point[] = []
  private foundFor = ''
  private foundAt = 0
  /** The way to the chosen destination or, in a car, to where the job goes on. */
  private way(): Point[] {
    const player = G.player!, mode = player.car?.spec.mode ?? 'car'
    if (mode !== 'car' && mode !== 'tank') return []
    const next = G.missions?.busy ? G.missions.blips[0] : undefined, to = this.destination ?? (player.car && next?.big ? next : null)
    if (!to) return this.found = []
    // The search costs a little in a town with a thousand junctions.
    const p = player.position, key = `${Math.round(to.x)} ${Math.round(to.z)}`
    if (key !== this.foundFor || this.time.elapsed - this.foundAt > 0.7 || this.time.scale === 0) { this.found = town().net.route(p, to, true, p.y); this.foundFor = key; this.foundAt = this.time.elapsed }
    return this.found
  }
  private line(g: CanvasRenderingContext2D, way: readonly Point[], width: number) {
    if (way.length < 2) return
    g.beginPath()
    for (const p of way) g.lineTo(p.x, p.z)
    g.lineJoin = g.lineCap = 'round'
    g.lineWidth = width + 3; g.strokeStyle = 'rgba(20,14,34,.7)'; g.stroke()
    g.lineWidth = width; g.strokeStyle = this.destination ? '#ff4fd8' : '#ffd84d'; g.stroke()
  }
  private dot(g: CanvasRenderingContext2D, x: number, y: number, b: Blip, size = 1) {
    g.beginPath()
    g.arc(x, y, (b.letter ? 13 : b.big ? 11 : 8) * size, 0, 7)
    g.fillStyle = b.color; g.fill()
    g.lineWidth = 2.5; g.strokeStyle = 'rgba(10,8,20,.85)'; g.stroke()
    if (b.letter) { g.fillStyle = '#14101f'; g.font = `800 ${17 * size}px "Segoe UI"`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(b.letter, x, y + 1) }
  }
  private arrow(g: CanvasRenderingContext2D, turn: number, size = 1) {
    g.rotate(turn)
    g.scale(size, size)
    g.beginPath(); g.moveTo(0, -15); g.lineTo(10, 11); g.lineTo(0, 5); g.lineTo(-10, 11); g.closePath()
    g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#14101f'; g.stroke()
  }
  /** Land, streets and blocks in metres. */
  private ground(g: CanvasRenderingContext2D, reach = Infinity) {
    if (town().bangkok) { this.bangkok(g, reach); return }
    g.fillStyle = '#d9c08c'
    g.fillRect(-LAND, -LAND, LAND * 2, LAND * 2)
    g.fillStyle = '#8f9a6d'
    g.fillRect(AIRFIELD.x - AIRFIELD.w / 2, AIRFIELD.z - AIRFIELD.l / 2, AIRFIELD.w, AIRFIELD.l)
    g.fillStyle = '#a5794f'
    for (const x of [-24, 0, 24]) g.fillRect(x - 1.5, -LAND - 33, 3, 34)
    g.fillStyle = '#56505f'
    g.fillRect(AIRFIELD.runway - 15, AIRFIELD.z - AIRFIELD.l / 2 + 15, 30, AIRFIELD.l - 30)
    const a = roadLine(0) - ROAD / 2, size = BLOCKS * PITCH + ROAD
    g.fillRect(a, a, size, size)
    g.fillRect(-LAND - 8, -188, LAND + 8 + a, 16)
    for (let i = 0; i < BLOCKS; i++) for (let j = 0; j < BLOCKS; j++) { g.fillStyle = GROUND[blockKind(i, j)] ?? '#c9b9c4'; g.fillRect(roadLine(i) + ROAD / 2, roadLine(j) + ROAD / 2, PITCH - ROAD, PITCH - ROAD) }
  }

  /** Streets in squares, so that the small map only draws those around. */
  private squares: Map<string, { x: number; z: number; classes: Path2D[] }> | null = null
  private bangkok(g: CanvasRenderingContext2D, reach: number) {
    const { net, airfield: a } = town(), at = G.player!.position
    if (!this.squares) {
      this.squares = new Map()
      for (const s of net.streets) {
        const line = [net.nodes[s.a]!, ...(s.mid ?? []), net.nodes[s.b]!]
        line.slice(1).forEach((p, k) => {
          const q = line[k]!, i = Math.floor((p.x + q.x) / 2 / SQUARE), j = Math.floor((p.z + q.z) / 2 / SQUARE), key = `${i},${j}`
          let c = this.squares!.get(key)
          if (!c) this.squares!.set(key, c = { x: (i + 0.5) * SQUARE, z: (j + 0.5) * SQUARE, classes: STREETS.map(() => new Path2D()) })
          c.classes[s.kind]!.moveTo(q.x, q.z); c.classes[s.kind]!.lineTo(p.x, p.z)
        })
      }
    }
    const fill = (color: string, rings: readonly number[][]) => {
      g.fillStyle = color
      for (const r of rings) { g.beginPath(); for (let k = 0; k < r.length; k += 2) g.lineTo(r[k]!, r[k + 1]!); g.fill() }
    }
    if (!this.relief) { this.relief = new Image(); this.relief.src = this.world.assets.url('Assets/Textures/CountryMap.jpg') }
    g.fillStyle = '#c9c1b2'; g.fillRect(EDGE.x0 - 650, EDGE.z0 - 650, EDGE.x1 - EDGE.x0 + 1300, EDGE.z1 - EDGE.z0 + 1300)
    // The picture has north at the top, the map's z grows upwards: turned over once more. See tools/land/build.py for its size.
    if (this.relief.complete && this.relief.naturalWidth) { g.save(); g.scale(1, -1); g.drawImage(this.relief, -5605, -8205, 12410, 12410); g.restore() }
    // The large airport: apron, taxiway and runway, see tools/land/design.py.
    g.fillStyle = '#b4b1aa'; g.fillRect(3330, -1719, 1650, 439); g.fillRect(2988, -1742, 2334, 23)
    g.fillStyle = '#6d6a70'; g.fillRect(2980, -1930, 2350, 60)
    fill('#2b8fa8', BKK.river); fill('#8fb87a', BKK.green)
    g.fillStyle = '#8f9a6d'; g.fillRect(a.x - a.w / 2, a.z - a.l / 2, a.w, a.l)
    g.fillStyle = '#56505f'; g.fillRect(a.runway - 15, a.z - a.l / 2 + 15, 30, a.l - 30)
    const seen = [...this.squares.values()].filter(c => Math.abs(c.x - at.x) < reach + SQUARE / 2 && Math.abs(c.z - at.z) < reach + SQUARE / 2)
    g.lineCap = 'round'
    STREETS.forEach(([color, more], k) => { g.strokeStyle = color; g.lineWidth = [2, 5, 9, 12, 16, 12][k]! + (reach === Infinity ? more : 0); for (const c of seen) g.stroke(c.classes[k]!) })
    // The skytrain and its stations.
    g.beginPath(); for (let k = 0; k < RAIL.line.length; k += 2) g.lineTo(RAIL.line[k]!, RAIL.line[k + 1]!)
    g.strokeStyle = '#0d7a3f'; g.lineWidth = reach === Infinity ? 7 : 4; g.stroke()
    for (const [x, z] of this.stations ??= stations()) { g.beginPath(); g.arc(x, z, reach === Infinity ? 13 : 9, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 4; g.stroke() }
  }
  private relief: HTMLImageElement | null = null
  private stations: (readonly [number, number])[] | null = null

  /** North turns with the camera; the hero stays in the middle. */
  private drawMap() {
    const g = this.map, w = 464, h = 336, player = G.player!, p = player.position, yaw = G.camera?.yaw ?? 0
    const scale = player.car ? 1.5 - Math.min(0.9, player.speed * 0.014) : 2.1
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.fillStyle = '#2b8fa8'
    g.fillRect(0, 0, w, h)
    g.translate(w / 2, h * 0.6)
    g.rotate(-yaw)
    g.scale(scale, -scale)
    g.translate(-p.x, -p.z)
    this.ground(g, 340)
    this.line(g, this.way(), 6)

    const blips: Blip[] = [...Object.values(town().places).filter(q => q.icon).map(q => ({ x: q.x, z: q.z, color: q.color, letter: q.icon })), ...(town().bangkok ? COUNTRY.spots.map(q => ({ x: q.x, z: q.z, color: q.color, letter: q.icon })) : []), ...(G.explore?.blips ?? []), ...(G.missions?.blips ?? []), ...(G.online?.blips ?? [])]
    if (this.destination) blips.push({ ...this.destination, color: '#ff4fd8', big: true })
    if (this.time.elapsed % 0.6 < 0.4) for (const c of G.wanted?.police ?? []) blips.push({ x: c.node.position.x, z: c.node.position.z, color: '#3f7bff' })
    const cos = Math.cos(yaw), sin = Math.sin(yaw)
    g.setTransform(1, 0, 0, 1, 0, 0)
    for (const b of blips) {
      const dx = (b.x - p.x) * scale, dz = (b.z - p.z) * scale
      let x = w / 2 + dx * cos - dz * sin, y = h * 0.6 - (dx * sin + dz * cos)
      const off = x < 16 || x > w - 16 || y < 16 || y > h - 16
      if (off && !b.big && !b.letter) continue
      x = clamp(x, 16, w - 16); y = clamp(y, 16, h - 16)
      this.dot(g, x, y, b)
    }
    g.translate(w / 2, h * 0.6)
    this.arrow(g, (player.car ? player.car.yaw : player.facing) - yaw)
  }
}
function stations(): (readonly [number, number])[] {
  const { line, stops } = RAIL
  return stops.map(({ at }) => {
    for (let k = 2; k < line.length; k += 2) {
      const x = line[k - 2]!, z = line[k - 1]!, d = Math.hypot(line[k]! - x, line[k + 1]! - z)
      if (at <= d) return [x + (line[k]! - x) * at / d, z + (line[k + 1]! - z) * at / d] as const
      at -= d
    }
    return [line.at(-2)!, line.at(-1)!] as const
  })
}
