# Networking

Games for several players, over the internet, in a local network or between browser tabs. The engine keeps the things you mark in step for everyone, moves them smoothly, and carries calls and messages. The same scripts run alone and together.

- **Two ways to play**: with a server that decides, or among equals who talk to each other directly (WebRTC). Often one setting is all that changes.
- **Networked entities** with synced script fields, ownership, calls from player to player, prediction and an interest range.
- **Rooms** with codes, passwords and a list.
- **Hosting** from the desktop build, on a dedicated server, or through a small relay. No outside service is needed or contacted.

Contents: [Quick start](#quick-start) · [Server or equals](#server-or-equals) · [The Network component](#the-network-component) · [Synced fields](#synced-fields) · [Calls](#calls) · [Ownership](#ownership) · [Prediction](#prediction) · [Things made by scripts](#things-made-by-scripts) · [Shared values and messages](#shared-values-and-messages) · [Rooms](#rooms) · [Hosting](#hosting) · [Launch parameters](#launch-parameters) · [Testing](#testing) · [Security](#security) · [Limits](#limits) · [Relay protocol](#relay-protocol-version-1) · [Own transports](#adding-a-transport)

## Quick start

**1. A player prefab.** Give an entity a **Network** component (Add Component > Network) and this script, and save it as `Assets/Prefabs/Player.prefab.json`. The component belongs on the root of the prefab.

```ts
// Assets/Scripts/Player.ts
import { Vector3 } from '@babylonjs/core'
import { Behaviour, type NetFields, type NetRpc } from '@studio/runtime'

export default class Player extends Behaviour {
  /** Fields that everyone sees. The player who controls the entity changes them. */
  static synced: NetFields = { health: 'u8', nickname: 'string' }
  /** Methods that can be called on other computers, and where they run. */
  static rpcs: Record<string, NetRpc> = { hit: 'owner' }

  speed = 5
  health = 100
  nickname = ''

  onUpdate(dt: number) {
    // Everyone has this entity, but only one of them steers it.
    if (!this.entity.isMine) return
    this.nickname = String(this.net.player?.info.name ?? 'Player')
    const move = new Vector3(this.input.axis('horizontal'), 0, this.input.axis('vertical'))
    this.node.position.addInPlace(move.scale(this.speed * dt))
  }

  onSynced(field: string) { if (field === 'health') this.log(`${this.nickname} has ${this.health} left`) }

  /** Anyone calls `player.rpc('hit', 10)`; it runs where the health is decided. */
  hit(damage: number) { this.health = Math.max(0, this.health - damage) }
}
```

**2. One for every player.** Put this script on any entity of the scene:

```ts
// Assets/Scripts/Game.ts
import { Behaviour } from '@studio/runtime'

export default class Game extends Behaviour {
  async onStart() {
    // A dedicated server runs this too, but nobody plays on it.
    if (this.net.isDedicated || this.net.launch?.role === 'server') return
    await this.net.spawn('Assets/Prefabs/Player.prefab.json', { position: { x: Math.random() * 4 - 2, y: 1, z: 0 } })
  }
}
```

It also works alone. When the player connects later, everything they own comes along and appears for the others.

**3. Try it.** Choose **2 players** beside the Play button and press Play. The second player gets a window of their own and joins.

**4. Let players connect.** The desktop build and the web player already understand [launch parameters](#launch-parameters). For a menu of your own:

```ts
// Assets/Scripts/Menu.ts
import { Behaviour, NetError } from '@studio/runtime'

export default class Menu extends Behaviour {
  async hostGame(name: string) {
    const code = await this.net.host({ info: { name } })
    // Empty if players meet on a server of the project settings.
    this.log(`Room ${code}`, this.net.addresses.join(' or '))
  }

  async joinGame(name: string, address: string, room?: string, password?: string) {
    try { await this.net.join({ url: address, room, password, info: { name } }) } catch (e) {
      if (e instanceof NetError && e.code === 'password') this.warn('Wrong password')
      else this.warn(e instanceof Error ? e.message : String(e))
    }
  }
}
```

## Server or equals

Project Settings > Networking > Players, or `net.host({ topology })`. Whoever joins gets what the room was opened with.

| | `server` | `peer` |
|---|---|---|
| Who decides | The host, about everything that belongs to nobody and everything with "Decided by: The server". A player about their own things, which the host can check | Every player about their own things, the host about the rest |
| Who talks to whom | Everyone with the host | Everyone with everyone, directly where possible |
| Delay between two players | The way to the host and on from there | The direct way |
| Each player sends | Their own things once | Their own things once per other player |
| The host leaves | The game is over | The player with the lowest id becomes host, the game goes on |
| Cheating | Can be prevented | Everyone is trusted |
| Roles (`net.role`) | `host` or `server` (nobody plays there), `client` | `peer` |

Take `server` for competitive games, shared physics, many players, and whenever a dedicated server runs. Take `peer` for a few friends, when quick reactions matter more than cheating and nobody should have to stay to the end.

Among equals, news of different players take different ways, so for a moment two of them can disagree about who has something, above all when somebody leaves. The host compares notes with everybody a second after each such change, and again three seconds later, so that all end up with the same.

"The host" below is always whoever decides: `net.isHost`. It is also true when playing alone.

## The Network component

It makes an entity exist for everyone. There are two ways to get one:

- **It is part of the scene.** Everyone has it from the start and it belongs to nobody in particular (`owner` 0), so the host decides about it. If it is destroyed, it is gone for everyone, including those who join later. It must have the same id for everyone, so entities that scripts add to the scene do not count.
- **`net.spawn(prefab, options)`** creates it during the game, on every computer. It belongs to whoever calls it. The host can create it for another player with `owner`. What is "Decided by: The server" only the host can create; for others the call fails, so ask for it with a call or a message.

`instantiate` makes a copy for this player only, also if the prefab has a Network component.

| Option (Inspector) | Values, default first | Meaning |
|---|---|---|
| `authority` (Decided by) | `owner`, `server` | Whose word counts: that of the player it belongs to, or always that of the host |
| `predict` (Predict) | `false` | With `server`: its player does not wait for the host, see [Prediction](#prediction) |
| `maxSpeed` (Speed Limit) | `0` | With `owner`: the host puts back what moves faster, in m/s. 0 = not checked. Only with a server |
| `transform` (Send) | `full`, `position`, `none` | What is sent of its place, relative to its parent |
| `rate` (Updates per Second) | `0` | At most so many; 0 = as in the project settings |
| `range` (Range) | `0` | Metres from a player beyond which it does not exist for them; 0 = everywhere |
| `transfer` (Others may take it) | `request`, `free`, `fixed` | Whether others may take it over: if its scripts agree, always, never |
| `ownerLeft` (When its owner leaves) | `destroy`, `keep` | It goes too, or stays with the host. What belongs to the scene always stays |

What is sent is the place of the entity itself. Its children, animations, sounds and materials are not; let the scripts derive them from synced fields.

**Physics.** A dynamic body is simulated only where it is decided about (and at its player, when predicted). Everywhere else it follows, and pushes what it meets. When control changes hands, so does the simulation, with the current speed.

**Putting something elsewhere.** Call `this.entity.net?.warp()` after a teleport, or others see it fly there.

**Range.** Distance is measured from the player's active camera, or from what `net.setView(() => position)` returns. Out of range, the entity is destroyed on that computer (`onDestroy` runs) and created anew when it comes back, so keep nothing there that is not synced. In the outer part of the range it is updated less often. Entities of the scene and the player's own things ignore the range.

**`entity.net`** is the networked object, `null` without a component or for a plain copy: `id`, `owner`, `isMine`, `isAuthority`, `data` (what was given to `spawn`), `options`, `requestOwnership()`, `giveTo(player)`, `warp()`, `destroy()`.

## Synced fields

`static synced` lists public fields of the script and how each is sent. The order counts and must be the same for everyone, which it is when all run the same version of the game.

| Type | Value | Bytes |
|---|---|---|
| `bool` | true or false | 1 |
| `u8` `i8` `u16` `i16` `u32` `i32` | Whole numbers, rounded and kept within what fits | 1, 2, 4 |
| `f32` `f64` | Numbers | 4, 8 |
| `unit`, `signed` | 0 to 1, -1 to 1 | 1 |
| `angle` | Radians | 2 |
| `string` | Text | length + 1 or more |
| `vec3` | `{ x, y, z }` or a `Vector3`, never `null` | 12 |
| `json` | Any plain value, but no entities or meshes; sent whole when anything in it changes | varies |

```ts
// Assets/Scripts/Turret.ts
import { Behaviour, type NetCodec, type NetFields } from '@studio/runtime'

/** A type of one's own: hours and minutes in two bytes. */
const clock: NetCodec<number> = { write: (w, v) => { w.u16(v * 60) }, read: r => r.u16() / 60, same: (a, b) => Math.round(a * 60) === Math.round(b * 60) }

export default class Turret extends Behaviour {
  static synced: NetFields = { aim: { type: 'angle', smooth: true }, ammo: 'u16', opensAt: clock }
  aim = 0
  ammo = 20
  opensAt = 7.5

  onUpdate(dt: number) {
    if (this.entity.isMine) this.aim += dt
    this.node.rotation.y = this.aim
  }
}
```

- Only the side that decides sends its fields (`entity.net.isAuthority`). Changes made elsewhere stay there and are overwritten by the next change that arrives.
- Fields are looked at once per message, 20 times a second by default. What changes back in between is never seen: use a call for events such as a shot.
- `smooth: true` lets others see the value glide. Good for what is shown, wrong for what is counted. A smooth `Vector3` becomes a plain `{ x, y, z }` for the others.
- `onSynced(field)` runs after a value from outside has been set, for smooth fields only the first time. For something that has just appeared it runs before `onStart`; in `onStart` the values are already there.
- Two scripts of one entity cannot sync fields of the same name.

## Calls

`static rpcs` lists methods and where they run. `this.rpc('method', ...arguments)` calls one. Arguments must be plain values: numbers, texts, lists, objects, `Uint8Array`, vectors (which arrive as `{ x, y, z }`).

| Target | Runs | May be called by, unless you say otherwise |
|---|---|---|
| `'server'` | At the host | Anyone |
| `'owner'` | At the player it belongs to; at the host if it belongs to nobody | Anyone |
| `'all'` | Everywhere, here included | The owner and the host |
| `'others'` | Everywhere but here | The owner and the host |

Write `{ to: 'all', from: 'anyone' }` to change who may call; `from` is `'anyone'`, `'owner'` (and the host) or `'server'`. Calls arrive in order at everybody who has the object; whoever is out of its range does not get them. During the call, `this.net.sender` is the player it came from. Alone, a call simply runs, except for `'others'`.

A door that anyone may open, decided by the host:

```ts
// Assets/Scripts/Door.ts, on an entity of the scene with "Decided by: The server" and "Send: Nothing"
import { Behaviour, type NetFields, type NetRpc } from '@studio/runtime'

export default class Door extends Behaviour {
  static synced: NetFields = { open: 'bool' }
  static rpcs: Record<string, NetRpc> = { use: 'server', creak: 'all' }
  open = false

  onUpdate() {
    if (this.input.pressed('KeyE')) this.rpc('use')
    this.node.rotation.y = this.open ? Math.PI / 2 : 0
  }

  use() {
    // At the host. Whoever asks may be anywhere, so it looks for itself.
    const view = this.net.players.get(this.net.sender)?.view
    if (view && Math.hypot(view.x - this.node.position.x, view.z - this.node.position.z) > 4) return
    this.open = !this.open
    this.rpc('creak')
  }

  creak() { void this.playSound('Assets/Audio/door.ogg') }
}
```

## Ownership

`entity.isMine` says whether this player controls it, `entity.net.isAuthority` whether what happens here counts. They differ only with "Decided by: The server": then the player has control, for example over [prediction](#prediction), and the host decides.

```ts
// Assets/Scripts/Crate.ts
import { Behaviour, type NetFields } from '@studio/runtime'

export default class Crate extends Behaviour {
  static synced: NetFields = { carried: 'bool' }
  carried = false

  async pickUp() {
    if (await this.entity.net!.requestOwnership()) this.carried = true
  }
  drop() { this.carried = false }
  /** Asked where it is decided: at the host or, among equals, at the owner. Without this method the answer is yes. */
  onOwnershipRequest(player: number) { this.log(`Player ${player} wants the crate`); return !this.carried }
  /** Also when the player who carried it has left. */
  onOwnerChanged() { this.carried = this.entity.net!.owner !== 0 }
}
```

- `requestOwnership()` resolves with whether it worked, after 3 seconds at the latest.
- `giveTo(player)` hands it over without asking, `giveTo(0)` back to the host. With a server only the host can do that, among equals whoever decides about it.
- With a server, `onOwnershipRequest` runs at the host, which must therefore know what the answer depends on. That is why `carried` is synced, and why `onOwnerChanged` sets it on every computer at once: the host then knows that the crate is taken even before its new owner has said so.
- Something that is given to a player who has left by then goes the way of all their things: `net.spawn` with such an `owner` rejects, or the host gets it with "When its owner leaves: keep it".

## Prediction

With "Decided by: The server", a player would see their own character react only after the way to the host and back. With **Predict**, both carry out the same input: the player at once, the host when it arrives. The host sends back where that led, and small differences are taken back unnoticed.

```ts
// Assets/Scripts/Ball.ts, on a prefab with a physics body, "Decided by: The server" and "Predict"
import { Vector3 } from '@babylonjs/core'
import { Behaviour, type NetFields } from '@studio/runtime'

export default class Ball extends Behaviour {
  /** What onNetInput returns, with the same types as for synced fields. */
  static input: NetFields = { x: 'signed', z: 'signed', jump: 'bool' }

  /** Runs where the player sits, before every physics step. */
  onNetInput() { return { x: this.input.axis('horizontal'), z: this.input.axis('vertical'), jump: this.input.isDown('Space') } }

  /** Runs at the player and at the host. Must depend on nothing but the input and the entity. */
  onNetStep(input: { x: number; z: number; jump: boolean }, dt: number) {
    const body = this.body!, v = body.getLinearVelocity(), standing = Math.abs(v.y) < 0.05
    body.setLinearVelocity(new Vector3(v.x + input.x * 20 * dt, input.jump && standing ? 5 : v.y, v.z + input.z * 20 * dt))
  }
}
```

The host creates it for each player, who then controls it:

```ts
// Assets/Scripts/Referee.ts
import { Behaviour, type NetPlayer } from '@studio/runtime'

export default class Referee extends Behaviour {
  onStart() {
    const { net } = this, add = (p: NetPlayer) => { if (net.isHost) net.spawn('Assets/Prefabs/Ball.prefab.json', { owner: p.id, position: { x: p.id * 2, y: 1, z: 0 } }).catch(() => { /* They have left while it was loading. */ }) }
    this.onCleanup(net.on('playerJoined', add))
    // Whoever is there already: everyone after a change of scene, otherwise the host.
    for (const p of net.players.values()) add(p)
    this.onCleanup(net.on('connected', () => { if (net.player) add(net.player) }))
  }
}
```

- The scene needs physics, since the steps are those of the physics. `onFixedUpdate` is not part of prediction.
- When no input arrives, the host repeats the last one for up to 12 steps.
- The correction moves the body; steps are not calculated again. A collision with something that only the host knew about shows as a short pull.
- Synced fields come from the host as always. Only the movement is predicted.

## Things made by scripts

Not everything is a prefab. `net.register` describes a kind of object, `net.create` makes one known to everyone. Everyone has to register the same kinds, best in `onStart`, before anything of them can arrive.

```ts
// Assets/Scripts/Drones.ts
import { MeshBuilder } from '@babylonjs/core'
import { Behaviour, type NetObject } from '@studio/runtime'

class Drone { battery = 100; lights = false }

export default class Drones extends Behaviour {
  onStart() {
    this.onCleanup(this.net.register<Drone>('drone', {
      fields: { battery: 'u8', lights: 'bool' },
      options: { range: 300, transform: 'full' },
      // Somebody else has made one. `data` is what they gave to `create`.
      create: o => ({ target: new Drone(), node: this.build(o.data as { size: number }) }),
      remove: o => { o.node?.dispose() },
      changed: (o, name) => { if (name === 'lights') this.log(`Lights of ${o.id}: ${o.target!.lights}`) },
      // At a server: whether to believe a player.
      check: (_, values) => values.battery === undefined || values.battery <= 100,
    }))
  }
  launch(size: number): NetObject<Drone> {
    const data = { size }
    return this.net.create('drone', new Drone(), { data, node: this.build(data) })
  }
  private build({ size }: { size: number }) { return MeshBuilder.CreateBox('drone', { size }, this.scene) }
}
```

Change the fields of the target and move the node; the rest happens by itself. `object.destroy()` removes it for everyone. `object.call(method, ...)` runs a method of the target, listed in the `rpcs` of the kind. `remove` is called for one's own objects too.

**The same thing for everyone from the start.** If every computer creates it anyway, for instance from a table of doors, give it a `key`: `net.create('door', target, { key: 'front' })`. Nothing is built elsewhere; equal keys are the same thing. It belongs to the host until somebody takes it over.

## Shared values and messages

```ts
// Assets/Scripts/Round.ts
import { Behaviour } from '@studio/runtime'

export default class Round extends Behaviour {
  onStart() {
    const { net } = this
    // Shared values: only the host sets them, everyone reads them, latecomers get them too.
    this.onCleanup(net.on('state', (key, value) => this.log(key, value)))
    const begin = () => { if (net.isHost && !net.getState('round')) net.setState('round', { number: 1, endsAt: net.time + 120 }) }
    // `connected` comes once for each connection. After a change of scene it is long past.
    if (net.online) begin()
    this.onCleanup(net.on('connected', begin))
    // Messages: to whoever is there right now.
    this.onCleanup(net.receive<string>('chat', (text, from) => this.log(`${String(net.players.get(from)?.info.name ?? 'Somebody')}: ${text}`)))
  }
  onUpdate() {
    const round = this.net.getState<{ number: number; endsAt: number }>('round')
    if (round && this.net.isHost && this.net.time > round.endsAt) this.net.setState('round', { number: round.number + 1, endsAt: this.net.time + 120 })
  }
  say(text: string) { this.net.send('chat', text, 'all') }
}
```

- `net.time` is a clock in seconds that is the same for everyone.
- Shared values survive a change of scene and, among equals, of host. Connecting starts with an empty set: what was set while alone is dropped, so set it in `connected`, or at once if `net.online` is already true.
- `net.send(name, data, to, reliable)`: `to` is `'others'` (default), `'all'`, `'server'` or a player's id. Messages arrive in order unless `reliable` is false; then they may get lost or overtake each other, but never wait.

**Changing the scene.** Only the host's `loadScene` counts; the others follow. What was spawned goes with the old scene. Scripts of the new one can spawn in `onStart`, as in the quick start. Calls and messages that reach a player who is still loading are kept until the scene runs there; those with `reliable: false` are not.

**Events**, all with `net.on(name, fn)`, which returns a function that ends it:

| Event | When |
|---|---|
| `connected` | Once for each connection, not for each scene. After it, `playerJoined` comes for everyone who is already there. |
| `disconnected` (code, message) | The connection has ended, also through `leave()`. |
| `failed` (code, message) | The connection of the launch parameters could not be made. |
| `playerJoined`, `playerLeft` (player) | Never for oneself, nor for a dedicated server. |
| `hostChanged` (id) | Among equals, when the host has left. |
| `state` (key, value) | A shared value is new or different. |
| `spawned`, `removed` (object), `ownerChanged` (object, before) | For every networked object. |

## Rooms

Players meet in rooms on a relay, a small server that passes messages on. Rooms of different games (the project name) never see each other.

- `net.host(options)` opens a room and resolves with its code: six letters and digits without those that look alike, or the `room` you ask for. Case does not matter. Options: `url`, `room`, `topology`, `maxPlayers`, `password`, `listed`, `meta`, `info`, `dedicated`.
- `net.join({ url, room, password, info })` resolves once this side knows what is going on. Without `room`, the server must have exactly one of this game.
- `net.rooms(url?)` lists open rooms: `{ room, players, max, meta, locked }`. `listed: false` hides one from it; those who know its code can still join.
- `net.updateRoom({ open, listed, meta })` and `net.kick(player, reason)` are for the host. `open: false` lets nobody else in.
- `net.leave()` ends it for this player. What others own disappears, and the game goes on alone.
- `info` is what players tell about themselves, `meta` what a room tells (2,048 characters of JSON at most).

**Where to connect.** An address can be `192.168.0.5`, `play.example.com:7000`, or complete (`ws://…`, `wss://…`). Without a port, the one of the project settings is used. Without an address:

- `host()`: the address the game was started with, then the server of the project settings. If there is none, the desktop build opens one on this computer. A web page then only has itself: the room exists, but nobody else can reach it. `net.canOpenServer` tells the two apart.
- `join()` and `rooms()`: the address the game was started with, then the server of the project settings.

**Failures** are `NetError`s with a `code` for programs and a `message` for people. `disconnected` carries the same two, and so does `failed`, which tells that the connection from the [launch parameters](#launch-parameters) could not be made.

| Code | Meaning |
|---|---|
| `address`, `unreachable`, `timeout` | Not an address, nobody there, no answer |
| `no-room`, `taken`, `full`, `closed`, `password` | No such room; the name is in use; no place left in the room or on the server; the room is closed or its host has left; wrong password |
| `kicked` | Removed by the host, or refused by `onJoin` or for another version of the game. The message says why |
| `version` | The relay speaks another version of the protocol |
| `lost`, `left` | The connection broke; this side left |
| `busy` | Already connected, or about to be |
| `too-big`, `too-much`, `too-slow`, `invalid` | Thrown out by the relay, see [Relay protocol](#relay-protocol-version-1) |

Host and players need the same version (Project Settings > Version).

## Hosting

### From the desktop build, in a local network

`net.host()` without a server in the project settings opens one inside the game, on the port of the settings (7777) or a free one if that is taken. `net.addresses` lists where others reach it, best guess first. Friends enter it, `192.168.0.5` is enough. Windows may ask whether to allow the connection. The server closes with `net.leave()` and with the game.

Over the internet, the router of the host has to forward the TCP port. Usually one of the following is easier.

### Dedicated server

Build > **Server** (or `build_game` with target `server`) writes a folder that runs the game without a screen, on any computer with Node.js 20 or newer:

```sh
node server.mjs --port 7777 --max 16 --room ARENA
```

`start.cmd` and `start.sh` do the same and check for Node.js first. It opens one room and opens it again should a script close it. Players enter the address and need no room name.

| Option | Meaning |
|---|---|
| `--port <number>` | Default: that of the project settings, also with `--relay-only` if the game is beside the program. 0 takes any free one |
| `--bind <address>` | Default: `0.0.0.0`, everyone who can reach the computer. `127.0.0.1`: only programs on it |
| `--room <name>`, `--password <text>` | Name of the room, default a random code; what players have to enter |
| `--max <number>` | Most players, the server itself not counted |
| `--topology server\|peer` | As in the project settings |
| `--meta <json>` | Shown to those who look for a room |
| `--relay-only` | Only a meeting point, see below |
| `--tls-cert <file>`, `--tls-key <file>` | PEM files, for `wss://` |
| `--game <folder>` | Default: `game` beside the program |

Each can be set in the environment as well: `GAME_PORT`, `GAME_PASSWORD`, `GAME_RELAY_ONLY=1`, also plain `PORT`. Prefer `GAME_PASSWORD`, because others on the computer can see command lines. Ctrl+C stops it and tells the players.

Scripts run there like everywhere, at 60 steps a second. `this.net.isDedicated` is true once the room is open, `this.net.launch?.role === 'server'` from the start. There is no camera, sound or input, and pictures are not included: a script that reads the pixels of a picture gets blank ones.

### Only a meeting point

```sh
node server.mjs --relay-only
```

Players open rooms of their own, and one of them hosts. Enter its address under Project Settings > Networking > Server address, and `net.host()` and `net.join({ room })` use it. It suits both ways to play; with `server`, all traffic passes through it. One relay can serve several games. For working from the source code there is the same in Rust: `cargo run -p studio-relay -- --port 7777`. It listens on `127.0.0.1` unless told otherwise with `--bind`, and `--origin https://play.example.com` limits which websites may use it.

### Web pages

A page served over `https` can only connect to `wss://`. Start the server with a certificate, or put a web server with one in front that passes WebSockets on. A web page cannot join a game hosted by a **desktop build** unless the page itself comes from this computer or the local network, see [Security](#security).

### Direct connections, STUN and TURN

Among equals, messages go from player to player where that works, and over the relay where it does not or no longer does. Nothing is lost when the way changes. `net.isDirect(player)` tells which it is.

Over the internet, finding the direct way needs a STUN server, and behind some routers a TURN server that passes the data on. Enter your own in the project settings, one per line:

```
stun:stun.example.com:3478
turn:turn.example.com:3478|user|password
```

None is set by default, because such a server learns the internet address of every player. Without one, direct connections usually come about only within a local network. The TURN login becomes part of the game, where anyone can read it. With "Connect directly" off, everything takes the way over the relay and players do not learn each other's address.

## Launch parameters

The desktop build takes them on the command line, a web page in its address. The game connects as soon as the first scene runs, unless a script has already called `host` or `join`; then that call uses them.

| Desktop | Web page | Meaning |
|---|---|---|
| `--host` | `?net=host` | Open a room and play |
| `--server` | `?net=server` | Open a room without playing |
| `--join [address]` | `?net=join&url=…` | Join. Without an address: at the server of the project settings |
| `--room <code>` | `&room=…` | Which room |
| `--name <name>` | `&name=…` | Becomes `info.name` |
| `--password <text>` | `&password=…` | |
| `--topology server\|peer` | `&topology=…` | When hosting |
| `--port <number>` | | Port to open, or of the address to join. When hosting: on this computer, even if the project settings name a server |
| `--bind <address>` | | Address of this computer to open the server on; default `0.0.0.0`. Otherwise like `--port` |
| | `&own=1` | What `--port` and `--bind` add when hosting |

```sh
MyGame.exe --host --name Anna
MyGame.exe --join 192.168.0.5 --name Ben
```

`--name=Anna` works as well, unknown options are ignored, and `--help` lists all. A web page that hosts needs a server to do it on (`url`, or the project settings). `--server` still draws a small picture; for a real server use the server build. Scripts find what was asked for in `net.launch`. If connecting fails, the game goes on alone and the reason is in the log.

## Testing

**Several players in the editor.** Beside the Play button, choose 1 to 4 players and what the main window does: **as host** it plays, **as server** it only decides, like a dedicated server. The others get windows of their own and join; their log appears in the Console as "Player 2: …". They play the scene as it is in the editor, saved or not. F5 in any of the windows stops the test. Everything stays on this computer.

With one player, a script can still call `net.host()`. The server of the editor listens on `127.0.0.1` only.

**The Network panel** (docked or in its own window) shows role, room, players with their ping and way, traffic, losses, and all objects with their owner.

**Bad connections.** The sliders of the panel add delay, variation and loss for every player of the test. By script: `Object.assign(this.net.simulate, { latency: 0.05, jitter: 0.02, loss: 0.05 })`, in seconds and as a share. Each side delays what it receives, so 0.05 on both adds 0.1 to the ping. Loss only affects what may get lost, such as movement. Try 0.05 / 0.02 / 0.02 before you call something finished.

**Hidden windows.** A build that is online keeps running while its tab or window is hidden. Offline, it pauses.

`net.stats` has bytes and messages per second, ping, loss and counts, for a display of your own.

## Security

**Whom does the host believe?** With a server, a player can:

- change place and fields of **their own** things with "Decided by: Its owner". Nothing else: neither the scene, nor what belongs to others, nor anything the server decides about;
- create prefabs and registered kinds, unless "Players may create" is off;
- call methods whose rule allows it, with **any** arguments, and send messages.

Among equals, everyone believes everyone about their own things; of the following only `onJoin` is asked, at the current host. Nobody can take what belongs to somebody else: a new owner counts once the previous one has confirmed it, or has left.

| Means | Use |
|---|---|
| "Decided by: The server" | The strongest: players only send wishes, as calls or as input |
| `maxSpeed` | Puts back what moves too fast. Distance is saved up for 1.5 seconds at most, so that messages arriving in bunches do no harm. A jump announced with `warp()` is let through, so a changed client can still jump: decide about places at the server if that matters |
| `check(object, values, player)` of a registered kind | Return false to ignore a change. The player is not told. If the very first values are refused, the object is removed. `values.pose.warp` changes with every announced jump. Not available for prefabs |
| `net.onSpawn(kind, player, data)` | Whether a player may create this |
| `net.onRelay(name, player, data)` | Whether a message from one player to others is passed on. Not asked for calls |
| `net.onJoin(info, id)` | Return a text to refuse somebody with. Has to answer at once, without waiting. Until then they receive nothing from the host, and after 10 seconds without an introduction they are removed. What players say about themselves later does not count |

```ts
// Assets/Scripts/Rules.ts
import { Behaviour } from '@studio/runtime'

export default class Rules extends Behaviour {
  onStart() {
    const { net } = this
    net.onJoin = info => (typeof info.name === 'string' && info.name.trim() ? undefined : 'Please enter a name')
    net.onSpawn = kind => kind === 'Assets/Prefabs/Player.prefab.json'
    net.onRelay = (name, _player, data) => name === 'chat' && typeof data === 'string' && data.length < 200
  }
}
```

Check arguments in every method that runs at the host: that a number is a number, that `net.sender` is close enough, that enough time has passed. `info`, `meta` and messages were written by other people; put them on the page with `textContent`, never as HTML.

Where a method runs follows from its rule in the scripts, never from what the caller sends.

**The connection.** `ws://` is not encrypted, room passwords included; `wss://` is. Use it over the internet. Direct connections are always encrypted, and show players each other's internet address.

**A server on a player's computer** (desktop build) can be reached by everyone in the network as soon as the game hosts; `--bind 127.0.0.1` prevents that. Since any website may try to connect to programs on the visitor's computer, it accepts only desktop games, pages from this computer or private addresses, and programs that are not browsers. The dedicated server accepts all websites, because web builds can be anywhere. A room without a password is open to whoever can reach it.

**A dedicated server** gives the scripts of the game all rights of the user who starts it. Use an account that may do nothing else.

## Limits

- 64 players per room, 8 by default. A dedicated server takes more with `--max`, up to 1,000, which has not been tried.
- 31 synced values per object, its place included.
- With a server, a player can have 512 things of their own making at the same time; more are removed again at once. Among equals it is 4,096. Things that come in large numbers, such as bullets, are better only shown: send the shot as a call and let everyone draw it.
- With a server, what a player makes it send to others (messages and calls, times the number of receivers) may be 512 KB/s on average and 4 MB at once. Whoever goes on beyond that is thrown out.
- 2 KB of `info` per player. If it is more, the player joins without any.
- 256 KiB per message, 16 levels of nesting.
- 128 KB/s to each player by default ("Data limit"). What does not fit waits, and what has waited longest goes first. A relay throws out who sends more than 1 MiB/s on average; a host may send that much for each member of the room.
- Speeds up to 512 m/s are sent.
- Others are shown a little in the past: at least "Smoothing" (0.1 s), more on bad connections. There is no built-in way to turn the clock back for hits.
- With a server, the game ends when the host leaves. Whoever loses the connection has to join again and is a new player with a new id.
- There is no voice chat, no accounts and no public list of games beyond one relay.

## Relay protocol, version 1

A relay brings the members of a room together and passes on what they say, without understanding it. The reference is `packages/runtime/src/net/relay.ts`; `crates/studio-relay` is the same in Rust. This is all it takes to write another.

**Connection.** WebSocket, one per member. Text frames are control messages in JSON, an object with a type `t`. Binary frames are data. Numbers in binary frames are little endian. Unknown types and fields are passed over. A relay should switch off Nagle's algorithm (TCP_NODELAY) and compression.

### From the client

| Message | Meaning |
|---|---|
| `{ t: 'join', v: 1, app, room, create, max, mesh, meta, listed, password, dedicated }` | Opens (`create: true`) or enters a room. Passed over if already in one |
| `{ t: 'list', app }` | Asks for rooms. Possible without having joined |
| `{ t: 'ping', n? }` | Sign of life |
| `{ t: 'signal', to, data }` | Any JSON to one member, for setting up direct connections. Only in a mesh |
| `{ t: 'update', open?, listed?, meta? }` | Changes the room. Only from the host |
| `{ t: 'kick', id, reason? }` | Removes a member. Only from the host |

`join` in detail:

- `v` must be 1. `app` is cut to 64 characters, `password` to 64, `room` to 32; all without spaces around them. `room` is turned into capitals. A room is identified by `app` and `room` together.
- With `create`: an empty `room` gets a random code of six characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`. `max` is at least 1, 8 if missing or 0, and at most what the relay allows. `mesh` is true only for `true`, `listed` false only for `false`. `dedicated: true` says that the host does not play: it takes a place in `max`, but the list of rooms shows one member and one place less. That ends when somebody else becomes host. `meta` has to be an object of at most 2,048 characters as JSON, otherwise it becomes `{}`.
- Without: an empty `room` means the only room of this `app`, listed or not. The other fields except `password` are ignored.

### From the relay

| Message | Meaning |
|---|---|
| `{ t: 'welcome', v: 1, id, room, host, mesh, max, peers, meta }` | You are in. `peers` are the ids of the others |
| `{ t: 'peer', id }`, `{ t: 'left', id }` | Somebody has come, has gone |
| `{ t: 'host', id }` | Somebody else is host now. Follows the `left` of the old one |
| `{ t: 'signal', from, data }` | |
| `{ t: 'rooms', rooms: [{ room, players, max, meta, locked }] }` | Listed and open rooms, 200 at most. `players` and `max` count all members but a dedicated host, `locked`: needs a password |
| `{ t: 'pong', n }` | `n` as it was sent |
| `{ t: 'error', code, message }` | The end. The connection is closed next, with code 4000 and `code` as the reason |

| Code | When |
|---|---|
| `version` | `v` is not 1 |
| `taken` | Creating: the room exists |
| `full` | Creating: no more rooms. Joining: no place |
| `no-room` | No such room, or none was named and there is not exactly one |
| `password`, `closed` | Wrong password; `open` is false, or the host of a room with a server has left |
| `kicked` | `message` is the reason given |
| `invalid` | Text that is not a JSON object |
| `too-big`, `too-much`, `too-slow`, `timeout` | See limits |

**Ids** count up from 1 to 32,767 in each room, then start again with the one that has been free for longest. The first member is the host. When the host of a mesh leaves, the member with the lowest id takes over; in a room with a server everyone else gets `closed`. An empty room is gone.

### Data

```
client to relay:   u16 to     u8 channel   payload …
relay to client:   u16 from   u8 channel   payload …
```

- `to` 0 means everyone else in the room. `channel` 0 is reliable, anything else unreliable.
- Without a mesh, members other than the host reach only the host. What is addressed elsewhere is dropped silently, as are frames shorter than 3 bytes.
- The relay keeps the order between two members. Unreliable frames are dropped instead of queued when more than 64 KiB wait for the receiver.

### Limits of the reference

| | |
|---|---|
| One message | 256 KiB (texts: characters), then `too-big` |
| Sent by one member | 1 MiB/s on average, 4 MiB at once, for a host both times the number of members; then `too-much`. Every message counts 64 bytes more, and one to everyone another 64 for each of them. The answer to `list` counts as sent by whoever asked |
| Waiting for one member | 8 MiB, then `too-slow` |
| Rooms, members of a room | 1,000 and 64 |
| Silence | 30 seconds, then `timeout`. Clients send `ping` about every 8 seconds |

The dedicated server uses WebSocket pings to find dead connections, and closes those that have not entered a room after 30 seconds, or earlier when others need their place. A client gives up when four pings in a row get no answer.

### Inside a mesh

The clients of this engine wrap their payload once more, so that nothing is lost or doubled when the way changes between relay and direct connection. The relay does not see a difference.

```
u8 0                  unreliable, followed by the message
u8 1   u32 number     reliable, followed by the message. Numbers count up from 1 for each pair and direction
u8 2   u32 number     confirms everything up to this number
```

The later member makes the WebRTC offer. `signal` carries `{ description }` or `{ candidate }` as browsers produce them. There are two data channels: `firm` (reliable, ordered) and `loose` (unordered, no retransmits). Reliable messages above 60,000 bytes take the way over the relay. What was sent over a direct connection and not confirmed when it breaks is sent again over the relay. Whoever leaves more than 16 MiB unconfirmed, or sends that much without a message that is missing before it, counts as having left. New offers are answered five times at once and then every 3 seconds.

What the messages of the game itself look like is not part of this protocol and may change with every version of the engine.

## Adding a transport

`registerNetTransport(scheme, factory)` adds another way to connect, for example the lobby service of a game shop. The rest of the engine sees only the `NetTransport` it returns.

```ts
// Assets/Scripts/shopTransport.ts
import { NetError, registerNetTransport, type NetTransport, type NetTransportEvents } from '@studio/runtime'

/** What the imagined shop offers. */
interface Lobby {
  me: number; owner: number; code: string; size: number; members: number[]
  send(to: number, data: Uint8Array, reliable: boolean): void
  remove(member: number): void
  leave(): void
  onJoin: (id: number) => void; onLeave: (id: number) => void; onData: (from: number, data: Uint8Array) => void; onEnd: (why: string) => void
}
declare const shop: { createLobby(app: string, size: number): Promise<Lobby>; joinLobby(app: string, code: string): Promise<Lobby | null> }

registerNetTransport('shop', async (o): Promise<NetTransport> => {
  const lobby = o.create ? await shop.createLobby(o.app, o.max) : await shop.joinLobby(o.app, o.room ?? '')
  if (!lobby) throw new NetError('no-room', 'There is no room with this name')
  const peers = new Set(lobby.members.filter(id => id !== lobby.me))
  // Whatever happens before the game listens must not get lost.
  let events: NetTransportEvents | null = null
  const early: ((e: NetTransportEvents) => void)[] = []
  const tell = (fn: (e: NetTransportEvents) => void) => { if (events) fn(events); else early.push(fn) }
  lobby.onJoin = id => { peers.add(id); tell(e => e.peer(id)) }
  lobby.onLeave = id => { peers.delete(id); tell(e => { if (id === lobby.owner) e.closed('closed', 'The host has left'); else e.left(id) }) }
  lobby.onData = (from, data) => tell(e => e.data(from, data))
  lobby.onEnd = why => tell(e => e.closed('lost', why))
  return {
    id: lobby.me, host: lobby.owner, room: lobby.code, max: lobby.size, mesh: false, meta: {}, peers,
    listen(e) { events = e; for (const fn of early.splice(0)) fn(e) },
    send: (to, reliable, data) => { for (const id of to ? [to] : peers) lobby.send(id, data, reliable) },
    kick: id => lobby.remove(id),
    update() {},
    close: () => lobby.leave(),
  }
})
```

What it has to keep to:

- Ids are whole numbers from 1 to 32,767, the same for everyone. Do not give one again soon after its member has left. `peers` does not contain oneself and is up to date before an event is told.
- Reliable messages arrive, once and in order. Unreliable ones may get lost, but must not wait. Both can be larger than one packet of the network.
- `mesh: false`: only host and member need to reach each other, and the end of the host is `closed`. `mesh: true`: everyone reaches everyone, and when the host leaves, all are told the same new one with `host`, after `left`.
- Refuse with a `NetError` and one of the codes above. After `close()` no more events may come.
- `direct(id)` and `alive()` are optional: whether messages to a member take the short way, and a call with every frame for a sign of life.

Import the file from a script of the start scene, so that it is registered before anything connects. `net.rooms()` only knows relays.
