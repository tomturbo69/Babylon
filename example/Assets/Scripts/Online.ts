import { Vector3 } from '@babylonjs/core'
import { Behaviour, type NetObject } from '@studio/runtime'
import { C, CarState, FIELDS, HeroState, P, PersonState, Puppet, RPCS, vec, type Rival } from './lib/links'
import { Lobby } from './lib/lobby'
import { CAST, THAI } from './lib/people'
import { Sound } from './lib/sound'
import { G } from './lib/state'
import { town } from './lib/town'
import { clamp, flatDistance } from './lib/util'
import { WEAPON_ORDER, type WeaponId } from './lib/weapons'
import type Npc from './Npc'
import type Vehicle from './Vehicle'

const COLORS = ['#4fdcff', '#ffb13b', '#8dff7a', '#ff6fb5', '#c79bff', '#ffe45e', '#ff7d5c', '#5affd0']
/** Metres from another player at which people and vehicles begin to exist for them. */
const PEOPLE_NEAR = 170, CARS_NEAR = 320
/** Vehicles that one player asks for at a time. */
const CLAIMS = 3
const NAME = 'neon-bay-name', LOOK = 'neon-bay-look'
const stored = (key: string): string => { try { return localStorage.getItem(key) ?? '' } catch { return '' } }
const muzzle = new Vector3()

/**
 * Playing together. Every player's computer moves its own hero and the cars and people around it, and tells the others. What others move is
 * shown by puppets: the same figures and vehicles, which follow what they are told and pass on whatever hits them. A vehicle changes hands when
 * somebody gets in or drives up to it.
 */
export default class Online extends Behaviour {
  /** Whether players can hurt each other when a game begins. */
  fights = true

  readonly rivals = new Map<number, Rival>()
  private readonly people = new Map<Npc, NetObject<PersonState>>()
  private readonly cars = new Map<Vehicle, NetObject<CarState>>()
  private hero: NetObject<HeroState> | null = null
  private ready = false
  private wet = false
  private readonly me = new HeroState()
  private lobby: Lobby | null = null
  private check = 0
  private claimWait = 0
  private skyWait = 0
  kills = 0
  deaths = 0
  /** Whoever hurt the hero last, and when. */
  private readonly foe = { id: 0, at: -99 }

  onStart() {
    G.online = this
    const { net } = this
    net.setView(() => G.player?.position ?? null)
    net.register<PersonState>('person', {
      fields: FIELDS.person, rpcs: RPCS.person, options: { transform: 'position', range: PEOPLE_NEAR, rate: 10, transfer: 'fixed' },
      create: async o => {
        const state = new PersonState()
        if (net.isDedicated) return { target: state }
        const n = await G.traffic?.stranger(this.text(o, 'look'))
        if (!n) return { target: state }
        if (o.removed) { n.remove(); return { target: state } }
        n.follow(new Puppet(o, state))
        return { target: state, entity: n.entity }
      },
      remove: o => { if (!o.isMine) this.npcOf(o)?.unfollow() },
    })
    net.register<HeroState>('hero', {
      fields: FIELDS.hero, rpcs: RPCS.person, options: { transform: 'position', transfer: 'fixed' },
      create: async o => {
        const state = new HeroState(), id = o.owner, info = net.players.get(id)?.info ?? {}
        const rival: Rival = { id, state, npc: null, name: this.nameOf(id), color: COLORS[(id - 1) % COLORS.length]! }
        this.rivals.set(id, rival)
        if (net.isDedicated) return { target: state }
        const n = await G.traffic?.stranger(this.lookOf(id, info.look), true)
        if (!n || o.removed) { n?.remove(); return { target: state } }
        rival.npc = n
        n.follow(new Puppet(o, state, rival))
        return { target: state, entity: n.entity }
      },
      remove: o => { if (o.isMine) return; this.rivals.delete(o.owner); this.npcOf(o)?.unfollow() },
    })
    net.register<CarState>('car', {
      fields: FIELDS.car, rpcs: RPCS.car, options: { range: CARS_NEAR, transfer: 'request', ownerLeft: 'keep' },
      create: async o => {
        const state = new CarState()
        if (net.isDedicated) return { target: state }
        const car = await G.traffic?.create(this.text(o, 'kind'))
        if (!car) return { target: state }
        if (o.removed) { G.traffic?.retire(car); return { target: state } }
        state.car = car
        this.cars.set(car, o)
        car.puppet = new Puppet(o, state)
        return { target: state, entity: car.entity }
      },
      remove: o => {
        const car = o.target?.car
        if (!car) return
        this.cars.delete(car)
        if (!car.puppet) return
        car.puppet = null
        if (G.player?.car === car) G.player.leaveCar()
        if (!car.tag) G.traffic?.retire(car)
      },
      owned: o => this.changedHands(o),
      allow: (o, player) => this.mayTake(o, player),
    })
    this.listen()
    if (!net.isDedicated && net.launch?.role !== 'server') this.lobby = new Lobby(this)
    this.onCleanup(() => { this.lobby?.dispose(); if (G.online === this) G.online = null })
    // The scene has started again while the game goes on.
    if (net.online) this.begin()
  }

  get playing(): boolean { return this.net.online }
  /** The keyboard belongs to a menu or to the chat, although the game goes on. */
  get busy(): boolean { return this.lobby?.busy ?? false }
  /** The same for everyone: seconds by which trains and traffic lights run. */
  get clock(): number { return this.net.online ? this.net.time : this.time.elapsed }
  private text(o: NetObject, key: string): string { const d = o.data as Record<string, unknown> | null; return typeof d?.[key] === 'string' ? d[key] : '' }
  private npcOf(o: NetObject): Npc | null { for (const n of G.npcs) if (n.puppet?.object === o) return n; return null }
  nameOf(id: number): string { const name = this.net.players.get(id)?.info.name; return (typeof name === 'string' && name.trim() ? name.trim() : `Player ${id}`).slice(0, 24) }
  get myColor(): string { return COLORS[Math.max(0, this.net.id - 1) % COLORS.length]! }
  /** Whether players hurt each other. */
  get pvp(): boolean { return this.net.getState<boolean>('fights') ?? this.fights }
  setPvp(on: boolean) { this.net.setState('fights', on) }
  get name(): string { return stored(NAME) }
  get look(): string { return stored(LOOK) }
  /** Whoever has not chosen gets a look of their own, the same on every computer, or nobody could tell the players apart. */
  private lookOf(id: number, chosen: unknown): string {
    if (typeof chosen === 'string' && chosen) return chosen
    const all = (town().bangkok ? THAI : CAST).citizen
    return id === 1 ? 'Hero' : all[(id * 5) % all.length]!
  }
  remember(name: string, look: string) { try { localStorage.setItem(NAME, name); localStorage.setItem(LOOK, look) } catch { /* Private windows may refuse. */ } }

  // --- Coming and going -------------------------------------------------------------------------------------------------
  private listen() {
    const { net } = this
    const offs = [
      net.on('connected', () => this.begin()),
      net.on('disconnected', (code, message) => { this.stop(); if (code !== 'left') G.hud?.toast(message) }),
      net.on('playerJoined', p => G.hud?.toast(`${this.nameOf(p.id)} has joined.`)),
      net.on('playerLeft', p => { const { name } = p.info; G.hud?.toast(`${typeof name === 'string' && name ? name.slice(0, 24) : `Player ${p.id}`} has left.`); this.rivals.delete(p.id) }),
      net.on('state', (key, value) => {
        if (key === 'sky') this.followSky(value)
        if (key === 'rain' && !net.isHost) G.day?.rain?.follow(value === true)
      }),
      net.on('hostChanged', () => { if (net.isHost) G.hud?.toast('The game goes on; you are the host now.') }),
      net.receive<unknown[]>('shot', d => this.shotSeen(d)),
      net.receive<Record<string, unknown>>('rocket', d => { G.effects?.rocket(vec(d.at), vec(d.way, 1), 'rival', this.bodyOf(d.car), clamp(Number(d.speed) || 62, 10, 200), 0, true) }),
      net.receive<Record<string, unknown>>('toss', d => { const kind = d.kind; if (kind === 'grenade' || kind === 'molotov' || kind === 'c4') G.effects?.toss(kind, vec(d.at), vec(d.speed, 60), 'rival', true) }),
      net.receive<Record<string, unknown>>('boom', (d, from) => { this.blame(from); G.effects?.explode(vec(d.at), clamp(Number(d.radius) || 0, 0, 14), 'rival', this.carOf(d.car) ?? undefined, true) }),
      net.receive<Record<string, unknown>>('burn', (d, from) => { this.blame(from); G.effects?.burn(vec(d.at), clamp(Number(d.radius) || 0, 0, 6), clamp(Number(d.seconds) || 0, 0, 20), 'rival', true) }),
      net.receive<unknown>('horn', d => { const c = this.carOf(d); if (c) Sound.horn(0.7 * (G.effects?.loudAt(c.node.position, 80) ?? 0), 0.45, c.spec.bike ? 1.3 : 1) }),
      net.receive<unknown>('chat', (d, from) => { if (typeof d === 'string') this.lobby?.chat(this.nameOf(from), COLORS[(from - 1) % COLORS.length]!, d.slice(0, 200)) }),
      net.receive<unknown>('killed', (d, victim) => {
        const killer = typeof d === 'number' ? d : 0
        this.lobby?.feed(killer ? `${this.nameOf(killer)} took out ${this.nameOf(victim)}` : `${this.nameOf(victim)} died`)
        if (killer && killer === net.id && victim !== net.id) { this.kills++; G.hud?.big('TAKEN OUT', '#ffb13b', 2, this.nameOf(victim)); G.player?.pay(250) }
      }),
    ]
    this.onCleanup(() => { for (const off of offs) off() })
  }
  /** From playing alone to playing together. */
  private begin() {
    const { net } = this
    this.kills = this.deaths = 0
    this.time.scale = 1
    if (!net.isHost && !net.isDedicated) G.traffic?.sweep()
    if (net.isDedicated) return
    if (!net.isHost) {
      G.player?.leaveCar(); G.missions?.fail('')
      // Everyone starts in the same place, and two people do not fit into one.
      const p = G.player?.position
      if (p) { const spot = this.beside(p, 4, 20); G.player!.warp(spot.x, spot.z, G.camera?.yaw) }
    }
    this.shareAll()
    for (const [car, o] of this.cars) if (!o.isAuthority && !car.puppet) this.changedHands(o)
    this.me.who = G.player
    this.me.allow = () => this.pvp
    this.hero = net.create('hero', this.me, { entity: G.player!.entity })
    if (net.isHost) this.tellSky()
    else {
      this.followSky(net.getState('sky'))
      G.day?.rain?.follow(net.getState('rain') === true)
      this.startCoroutine(this.arrive())
    }
  }
  /** Everybody has these from the start: they are the same ones for all. */
  private shareAll() { this.ready = true; for (const car of G.cars) if (car.tag && !this.cars.has(car)) this.share(car) }
  /** Newcomers begin beside whoever is there already. */
  private *arrive() {
    let wait = 0
    while (!this.rivals.size && (wait += this.time.delta) < 4) yield 0
    const other = [...this.rivals.values()][0], player = G.player
    if (!other?.npc || !player || !this.net.online || player.state !== 'alive') return
    yield 0.4
    const p = other.npc.node.position
    if (flatDistance(player.position, p) < 40) return
    const spot = this.beside(p, 4, 22)
    player.warp(spot.x, spot.z, Math.atan2(p.x - spot.x, p.z - spot.z))
  }
  /** Somewhere on a pavement, so far from a place. */
  beside(p: { x: number; z: number }, least: number, most: number): { x: number; z: number } {
    const { walks } = town()
    for (const reach of [most, most * 2, most * 5]) {
      const list = walks.near(p, reach).map(([w, k]) => walks.point(w, k)).filter(q => Math.hypot(q.x - p.x, q.z - p.z) >= least && ![...G.npcs].some(n => !n.idle && flatDistance(n.node.position, q) < 0.9))
      if (list.length) return list[Math.floor(Math.random() * list.length)]!
    }
    return town().ashore(p)
  }
  /** Alone again. Cars and people that are here stay. */
  private stop() {
    this.rivals.clear()
    this.hero?.destroy()
    this.hero = null
    for (const o of this.people.values()) o.destroy()
    for (const [car, o] of [...this.cars]) if (car.tag) this.changedHands(o); else { this.cars.delete(car); if (!car.puppet) o.destroy() }
    this.people.clear()
    G.day?.rain?.follow(null)
    if (G.hud?.paused) this.time.scale = 0
  }

  // --- What is told to the others -------------------------------------------------------------------------------------------
  private share(car: Vehicle) {
    if (this.cars.has(car)) return
    const state = new CarState()
    state.car = car
    car.describe(state)
    const o = this.net.create('car', state, { data: { kind: car.kind }, entity: car.entity, ...(car.tag ? { key: car.tag } : {}) })
    this.cars.set(car, o)
    if (!o.isAuthority) car.puppet = new Puppet(o, state)
  }
  /** Whether anybody else is within so many metres. */
  near(p: { x: number; z: number }, reach: number): boolean { for (const r of this.rivals.values()) if (r.npc && flatDistance(r.npc.node.position, p) < reach) return true; return false }
  /** Others within so many metres of the hero, who fill the streets as well. */
  company(reach: number): number { let n = 0; const p = G.player?.position; if (p) for (const r of this.rivals.values()) if (r.npc && flatDistance(r.npc.node.position, p) < reach) n++; return n }
  /** Whether somebody else would see something appear or vanish there. */
  watched(x: number, z: number): boolean {
    for (const { npc, state } of this.rivals.values()) {
      if (!npc) continue
      const dx = x - npc.node.position.x, dz = z - npc.node.position.z, d = Math.hypot(dx, dz)
      if (d < 25 || (d < 130 && Math.cos(Math.atan2(dx, dz) - state.view) > 0.45)) return true
    }
    return false
  }
  private survey() {
    const { net } = this
    for (const car of G.cars) {
      if (car.puppet) continue
      const o = this.cars.get(car), p = car.node.position, there = car.entity.enabled && p.y > -4
      if (!o) { if (there && this.near(p, CARS_NEAR + 40)) this.share(car) } else if (!car.tag && (!there || !this.near(p, CARS_NEAR + 80))) { this.cars.delete(car); o.destroy() }
      else o.options.rate = car.driver === 'player' ? 0 : 10
    }
    for (const n of G.npcs) {
      if (n.puppet) continue
      const o = this.people.get(n), p = n.node.position, there = !n.idle && p.y > -4
      if (!o) {
        if (!there || !this.near(p, PEOPLE_NEAR + 20)) continue
        const state = new PersonState()
        state.who = n
        n.describe(state)
        this.people.set(n, net.create('person', state, { data: { look: n.look }, entity: n.entity }))
      } else if (!there || !this.near(p, PEOPLE_NEAR + 60)) { this.people.delete(n); o.destroy() }
    }
  }
  onUpdate(dt: number) {
    this.lobby?.update()
    if (!this.ready) this.shareAll()
    if (!this.net.online) return
    if ((this.check -= dt) < 0) { this.check = 0.2; this.survey() }
    if (this.net.isDedicated) return
    if ((this.claimWait -= dt) < 0) { this.claimWait = 0.15; this.claim() }
    if (this.net.isHost && ((this.skyWait -= dt) < 0 || this.wet !== (G.day?.rain?.falling ?? false))) this.tellSky()
  }
  onLateUpdate() {
    if (!this.net.online) return
    const player = G.player, { me } = this
    if (this.hero && player) {
      player.describe(me)
      me.view = G.camera?.yaw ?? 0
      me.car = player.car ? this.cars.get(player.car)?.id ?? 0 : 0
      me.seat = player.seat
      me.stars = G.wanted?.stars ?? 0
      me.kills = this.kills; me.deaths = this.deaths
    }
    for (const [n, o] of this.people) n.describe(o.target!)
    for (const [car, o] of this.cars) if (!car.puppet) car.describe(o.target!)
    this.lobby?.tags()
  }

  // --- Vehicles that change hands -------------------------------------------------------------------------------------------------
  /** Where a player is, for whoever has to decide. */
  private placeOf(id: number): { x: number; y: number; z: number } | null {
    if (id === this.net.id) return G.player?.position ?? null
    for (const o of this.net.objects.values()) if (o.kind === 'hero' && o.owner === id) return o.pose
    return null
  }
  private mayTake(o: NetObject<CarState>, player: number): boolean {
    const s = o.target
    if (!s || s.is(C.guest) || s.is(C.keep)) return false
    const p = o.pose, mine = this.placeOf(o.owner || this.net.hostId), theirs = this.placeOf(player), far = (q: { x: number; z: number } | null) => (q ? Math.hypot(q.x - p.x, q.z - p.z) : Infinity)
    return far(theirs) < far(mine) + 1 || far(mine) > 60
  }
  /** Asks for a vehicle, to get in. */
  async take(car: Vehicle): Promise<boolean> {
    const o = this.cars.get(car)
    if (!car.puppet || !o) return true
    return await o.requestOwnership()
  }
  /** Drives up to something that others move: it has to be the hero's before they touch, or it would stand there like a rock. */
  private claim() {
    const player = G.player
    if (!player) return
    const p = player.position, own = player.car && !player.car.puppet ? player.car : null, v = own?.body?.getLinearVelocity(), speed = v ? Math.hypot(v.x, v.z) : 0
    let left = CLAIMS
    for (const [car, o] of this.cars) {
      const { puppet } = car
      if (!puppet || puppet.asked || car.driver === 'guest' || puppet.state.is(C.keep) || !car.entity.enabled) continue
      const q = car.node.position, dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz)
      const ahead = !!own && speed > 2 && Math.abs(q.y - p.y) < 6 && d < 12 + speed * 1.1 && (d < 9 || (dx * v!.x + dz * v!.z) / (d * speed) > 0.75)
      // Police cars keep to their own hunt until somebody runs into them.
      if (car.driver === 'cop' && d > 7) continue
      let orphan = false
      if (!ahead && d < 120) { const owner = this.placeOf(o.owner || this.net.hostId); orphan = !owner || Math.hypot(owner.x - q.x, owner.z - q.z) > 175 }
      if (!ahead && !orphan) continue
      puppet.asked = true
      void o.requestOwnership().then(() => { setTimeout(() => { puppet.asked = false }, 700) })
      if (--left <= 0) return
    }
  }
  private changedHands(o: NetObject<CarState>) {
    const s = o.target, car = s?.car
    if (!s || !car) return
    if (o.isAuthority) {
      if (!car.puppet) return
      car.puppet = null
      car.wake()
      G.traffic?.adopt(car)
    } else if (!car.puppet) {
      car.puppet = new Puppet(o, s)
      car.puppet.crew = s.crew
      G.traffic?.forget(car)
      G.wanted?.forget(car)
      if (car === G.player?.car && !G.player.seat) G.player.leaveCar()
    }
  }
  private carOf(id: unknown): Vehicle | null { const o = typeof id === 'number' ? this.net.objects.get(id) : undefined; return o?.kind === 'car' ? (o.target as CarState | null)?.car ?? null : null }
  private bodyOf(id: unknown) { return this.carOf(id)?.body ?? null }
  /** Where a player's figure sits, or null. */
  seatOf(puppet: Puppet<PersonState>): { car: Vehicle; seat: number } | null {
    const s = puppet.rival?.state, car = s?.car ? this.carOf(s.car) : null
    return s && car && !car.wrecked && !s.is(P.down) ? { car, seat: s.seat } : null
  }
  /** Whether another player sits there. */
  taken(car: Vehicle, seat: number): boolean { const id = this.idOf(car); for (const r of this.rivals.values()) if (id && r.state.car === id && r.state.seat === seat) return true; return false }
  /** The place of the nearest other player. */
  nearest(p: { x: number; z: number }): Vector3 | null {
    let best: Vector3 | null = null, least = Infinity
    for (const { npc } of this.rivals.values()) if (npc) { const d = flatDistance(npc.node.position, p); if (d < least) { least = d; best = npc.node.position } }
    return best
  }
  /** Something stands somewhere else all at once; the others must not see it fly there. */
  moved(what: Vehicle | Npc | 'hero') { if (!this.net.online) return; (what === 'hero' ? this.hero : 'kind' in what ? this.cars.get(what) : this.people.get(what))?.warp() }
  /** For the maps. */
  get blips(): { x: number; z: number; color: string; big: boolean; letter?: string }[] { return [...this.rivals.values()].flatMap(({ npc, color, name }) => npc ? [{ x: npc.node.position.x, z: npc.node.position.z, color, big: true, letter: name[0]!.toUpperCase() }] : []) }
  idOf(car: Vehicle | null | undefined): number { return (car && this.cars.get(car)?.id) || 0 }

  // --- Shots and explosions -----------------------------------------------------------------------------------------------------------
  /** A bullet of this computer's: the others see it fly. */
  bullet(from: Vector3, to: Vector3, gun: WeaponId, shooter: { person?: unknown; car?: Vehicle | null }) {
    if (!this.net.online || !this.rivals.size || !this.near(from, 260)) return
    // A handful of pellets is one shot for everybody else.
    const key = shooter.person ?? shooter.car
    if (this.lastShot === key && this.shotAt === this.time.elapsed) return
    this.lastShot = key; this.shotAt = this.time.elapsed
    const who = shooter.person === G.player ? this.hero?.id : shooter.person ? this.people.get(shooter.person as Npc)?.id : 0
    this.net.send('shot', [from, to, WEAPON_ORDER.indexOf(gun), who ?? 0], 'others', false)
  }
  private lastShot: unknown = null
  private shotAt = -1
  private shotSeen(d: unknown) {
    if (!Array.isArray(d)) return
    const from = vec(d[0]), to = vec(d[1]), gun = WEAPON_ORDER[Number(d[2])] ?? 'pistol', o = this.net.objects.get(Number(d[3])), n = o && this.npcOf(o)
    if (n) { n.fired(muzzle); if (Vector3.DistanceSquared(muzzle, from) < 4) from.copyFrom(muzzle) }
    G.effects?.seen(from, to)
    if (G.camera) Sound.shot(gun, 0.5 * Sound.falloff(Vector3.Distance(G.camera.node.position, from), 130))
    for (const c of G.cars) if (!c.puppet && flatDistance(c.node.position, to) < 9) c.alarm()
    for (const p of G.npcs) if (!p.puppet && !p.idle && !p.down && flatDistance(p.node.position, from) < 30) p.scare(from)
  }
  launched(kind: 'rocket' | 'toss' | 'boom' | 'burn', { car, ...data }: Record<string, unknown> & { car?: Vehicle }) { if (this.net.online) this.net.send(kind, { ...data, ...(car ? { car: this.idOf(car) } : {}) }) }
  horn(car: Vehicle) { if (this.net.online) this.net.send('horn', this.idOf(car)) }
  say(text: string) { const t = text.trim().slice(0, 200); if (t) this.net.send('chat', t, 'all') }

  /** Somebody else has hurt the hero. */
  blame(id: number) { if (id && id !== this.net.id) { this.foe.id = id; this.foe.at = this.time.elapsed } }
  /** The hero is dead. */
  died() {
    if (!this.net.online) return
    this.deaths++
    const { foe } = this
    this.net.send('killed', this.time.elapsed - foe.at < 8 ? foe.id : 0, 'all')
    foe.at = -99
  }

  // --- The same sky for everyone ----------------------------------------------------------------------------------------------------------
  private tellSky() { this.skyWait = 15; this.wet = G.day?.rain?.falling ?? false; if (G.day) { this.net.setState('sky', { hour: G.day.hour, at: this.net.time, speed: G.day.speed }); this.net.setState('rain', this.wet) } }
  private followSky(value: unknown) {
    const s = value as { hour?: unknown; at?: unknown; speed?: unknown } | undefined
    if (this.net.isHost || !G.day || typeof s?.hour !== 'number' || typeof s.at !== 'number' || typeof s.speed !== 'number') return
    G.day.speed = clamp(s.speed, 0, 60)
    G.day.hour = (((s.hour + (this.net.time - s.at) * G.day.speed / 60) % 24) + 24) % 24
  }
}
