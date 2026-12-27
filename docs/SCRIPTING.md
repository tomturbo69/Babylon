# Scripting

Scripts are TypeScript (or JavaScript) modules in `Assets/`. A script that default-exports a class extending `Behaviour` can be attached to any entity.

```ts
import { Vector3 } from '@babylonjs/core'
import { Behaviour, type Entity } from '@studio/runtime'

export default class Bumper extends Behaviour {
  /** Launch speed in m/s. @range 0 30 0.5 */
  power = 8

  onCollisionEnter(other: Entity) {
    if (other.hasTag('player')) other.body?.setLinearVelocity(new Vector3(0, this.power, 0))
  }
}
```

Import from `@studio/runtime`, `@babylonjs/core` and your own files (`./events`). Other npm packages are not supported and are reported as errors.

## Inspector fields

Public class fields with a literal initial value appear in the Inspector, and each entity stores its own values. Skipped: names starting with `_`, and `private`, `protected`, `static`, `readonly` or `declare` fields.

| Initial value | Control |
| --- | --- |
| `1.5`, `true`, `'text'` | number, checkbox, text |
| `new Vector3(0, 1, 0)` or `{ x: 0, y: 1, z: 0 }` | three numbers |
| `'#ff8800'` with `@color` | colour picker |
| `'Assets/...'` with `@asset` | asset picker |

JSDoc on the field sets the tooltip (its description), `@range min max [step]` and `@label Text`.

## Lifecycle

| Hook | When |
| --- | --- |
| `onStart()` | Once, after every entity in the scene exists |
| `onFixedUpdate(dt)` | Every physics step; apply forces here |
| `onUpdate(dt)` | Every frame |
| `onLateUpdate(dt)` | Every frame after all updates; for cameras |
| `onCollisionEnter(other, info)`, `onCollisionExit(other)` | Solid contacts |
| `onTriggerEnter(other)`, `onTriggerExit(other)` | Bodies marked as trigger |
| `onDestroy()` | The entity is removed or play stops |
| `onSynced(field)`, `onOwnerChanged()`, `onOwnershipRequest(player)`, `onNetInput()`, `onNetStep(input, dt)` | Network games, see [below](#network-games) |

`dt` is in seconds.

- Each pair of touching bodies gives one enter and one exit, however many contact points it has. `info` describes the hardest contact.
- If either body is disabled or destroyed while touching, the scripts that got the enter event get the exit too, except those on the destroyed entity.
- A hook that throws, or an `async` hook that rejects, is reported once and not called again for that entity. The script's other hooks keep running.
- `destroy()` takes effect at the end of the frame, also when called from `onDestroy`.

## Available on `this`

- `entity`, `node` (a Babylon `Mesh`/`TransformNode`), `body`, `light`, `camera`, `scene`, `world`. The component getters are `null` when the entity lacks that component.
- `time`: `delta`, `fixedDelta`, `elapsed`, `frame`, and a writable `scale` for slow motion or fast forward. Physics keeps up with the clock, but drops time beyond 60 steps in one frame.
- `input`: `axis('horizontal' | 'vertical')` (WASD, arrows, stick, d-pad), `isDown/pressed/released('Space')` using `KeyboardEvent.code` names, `mouseDown`, `mouseDelta`, `wheel`, `lockPointer()`, `padAxis`, `padDown`.
- `find(name)`, `findByTag(tag)`, `raycast(from, to)`.
- `instantiate(prefabPath, position?)` (async; what `onStart` creates is finished before the game begins), `destroy(entity?)`, `loadScene(path)`, `playSound(path)` (resolves with the sound, or with `null` if it could not be heard now).
- `startCoroutine(generator)`: yield seconds, a predicate, a promise, or nothing for the next frame. The first resume is never in the frame that started it.
- `onCleanup(fn)`: runs when the script is destroyed. Use it to remove DOM elements and listeners.
- `log(...)`, `warn(...)`: written to the Console.
- `net`: the connection to other players, `rpc(method, ...args)`: calls a method at another player, see [below](#network-games).

## Network games

[Networking](NETWORKING.md) explains how it all fits together. In short: an entity with a Network component exists for everyone if it is part of the scene or was made with `net.spawn`. The same scripts run without a connection; then everything belongs to the player.

```ts
import { Behaviour, type NetFields, type NetRpc } from '@studio/runtime'

export default class Tank extends Behaviour {
  static synced: NetFields = { health: 'u8', turret: { type: 'angle', smooth: true } }
  static rpcs: Record<string, NetRpc> = { hit: 'owner', explode: 'all' }
  health = 100
  turret = 0

  onUpdate(dt: number) {
    if (this.entity.isMine) this.turret += this.input.axis('horizontal') * dt
  }
  hit(damage: number) {
    this.health = Math.max(0, this.health - damage)
    if (!this.health) this.rpc('explode')
  }
  explode() { this.log(`${this.entity.name} explodes`) }
}
```

**In the class**

| | |
|---|---|
| `static synced: NetFields` | Public fields that everyone sees: `bool`, `u8` `i8` `u16` `i16` `u32` `i32`, `f32` `f64`, `unit` (0 to 1), `signed` (-1 to 1), `angle`, `string`, `vec3`, `json`, a `NetCodec` of your own, or `{ type, smooth: true }` |
| `static rpcs: Record<string, NetRpc>` | Methods for `rpc` and where they run: `'server'`, `'owner'`, `'all'`, `'others'`, or `{ to, from: 'anyone' \| 'owner' \| 'server' }` |
| `static input: NetFields` | What `onNetInput` returns |
| `onSynced(field)` | Another player has changed a synced field. Not for every step of smooth ones |
| `onOwnerChanged()` | It belongs to somebody else now |
| `onOwnershipRequest(player)` | Whether another player may take it over; asked where it is decided. Default: yes |
| `onNetInput()`, `onNetStep(input, dt)` | Prediction: what the player wants, and one step of movement from it |

**`this.entity`**: `isMine` (this player controls it; always true alone), `net` (the networked object or `null`): `id`, `owner`, `isAuthority`, `data`, `requestOwnership()`, `giveTo(player)`, `warp()` after a teleport.

**`this.net`**

| | |
|---|---|
| `host(options?)`, `join(options?)`, `leave()`, `rooms(url?)` | Open a room (resolves with its code), enter one, end it, look for some. Failures are `NetError`s with a `code` |
| `kick(player, reason?)`, `updateRoom({ open, listed, meta })` | Only at the host |
| `online`, `role`, `isHost`, `isDedicated`, `topology` | `isHost`: this side decides about what belongs to nobody; also true alone. `role`: `offline`, `host`, `server`, `client`, `peer` |
| `id`, `player`, `players`, `hostId`, `sender` | `players` is a map from id to `{ id, info, isLocal, isHost, rtt, view }`. `sender`: whose call is being carried out |
| `room`, `addresses`, `canOpenServer`, `launch` | Code of the room; where others reach a game that this computer hosts; whether it can; what the game was started with |
| `spawn(prefab, { position, owner, data, prepare })` | Creates a prefab for everyone |
| `register(kind, definition)`, `create(kind, target, { data, node, entity, owner, key })`, `objects`, `objectOf(entity)` | Networked things made by scripts |
| `getState(key)`, `setState(key, value)` | Values that are the same for everyone. Only the host sets them |
| `send(name, data, to?, reliable?)`, `receive(name, fn)` | Messages, by default to all others |
| `on(event, fn)` | `connected`, `disconnected`, `playerJoined`, `playerLeft`, `hostChanged`, `state`, `spawned`, `removed`, `ownerChanged` |
| `onJoin`, `onSpawn`, `onRelay` | What the host allows |
| `time` | Seconds on a clock that is the same for everyone |
| `setView(fn)`, `stats`, `isDirect(player)`, `simulate` | From where this player sees the game; traffic; whether messages go directly; a bad connection for tests |

`on`, `receive` and `register` return a function that ends them. Hand it to `onCleanup`, because the connection outlives the scene.

## Tips

- `entity.enabled = false` hides the entity and stops its scripts, physics and sound, including everything below it. Enabling it restarts an autoplay sound. Toggling a child that has a mesh changes the collider of a body above it; the body keeps its velocity.
- Static bodies and triggers follow a moving parent by jumping to its position each step, so they do not push things. Use a kinematic body for platforms and doors.
- Browsers allow sound only after the first click, touch or key press. Looping sounds start then; other sounds played earlier are skipped, also autoplay ones. The same goes for sounds played while the game is paused. Desktop builds have no such limit.
- After `loadScene`, code of an old script that still runs after an `await` no longer finds entities, and changing or destroying its old ones does nothing.
- `world.paused = true` stops the game until you set it to `false`. Builds also pause while hidden, and resume only if they were running before. While connected to other players they go on instead.
- Entities with a physics body use `node.rotationQuaternion`, so turn them with `node.rotate(...)`, not `node.rotation.y += ...`.
- Lights shine along the entity's forward axis (+Z). Rotate the entity to aim one.
- For scripts that need to talk to each other, use `entity.get(OtherScript)` or a small event module; see `Assets/Scripts/events.ts` in the starter.
- Builds include assets reached from the start scene, and full `'Assets/...'` string literals in scripts. If you assemble paths at run time, turn on "Include all assets".

## Template scripts

Scripts from the original HTML template still work: a `.js` file with top-level `onStart(target, scene, api)` / `onUpdate(target, dt, scene, api)` and no imports or exports. They see the global `BABYLON`. Using one makes the build ship the larger "full" player.
