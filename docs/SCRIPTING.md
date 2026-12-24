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

## Tips

- `entity.enabled = false` hides the entity and stops its scripts, physics and sound, including everything below it. Enabling it restarts an autoplay sound. Toggling a child that has a mesh changes the collider of a body above it; the body keeps its velocity.
- Static bodies and triggers follow a moving parent by jumping to its position each step, so they do not push things. Use a kinematic body for platforms and doors.
- Browsers allow sound only after the first click, touch or key press. Looping sounds start then; other sounds played earlier are skipped, also autoplay ones. The same goes for sounds played while the game is paused. Desktop builds have no such limit.
- After `loadScene`, code of an old script that still runs after an `await` no longer finds entities, and changing or destroying its old ones does nothing.
- `world.paused = true` stops the game until you set it to `false`. Builds also pause while hidden, and resume only if they were running before.
- Entities with a physics body use `node.rotationQuaternion`, so turn them with `node.rotate(...)`, not `node.rotation.y += ...`.
- Lights shine along the entity's forward axis (+Z). Rotate the entity to aim one.
- For scripts that need to talk to each other, use `entity.get(OtherScript)` or a small event module; see `Assets/Scripts/events.ts` in the starter.
- Builds include assets reached from the start scene, and full `'Assets/...'` string literals in scripts. If you assemble paths at run time, turn on "Include all assets".

## Template scripts

Scripts from the original HTML template still work: a `.js` file with top-level `onStart(target, scene, api)` / `onUpdate(target, dt, scene, api)` and no imports or exports. They see the global `BABYLON`. Using one makes the build ship the larger "full" player.
