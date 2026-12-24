import { Behaviour } from '@studio/runtime'
import type { Blip } from './Hud'
import { G, type Attacker } from './lib/state'
import type Vehicle from './Vehicle'

/** Runs the story. */
export default class Missions extends Behaviour {
  blips: Blip[] = []

  onStart() { G.missions = this }
  onDestroy() { if (G.missions === this) G.missions = null }

  fail(_reason: string) {}
  enteredCar(_car: Vehicle) {}
  carDestroyed(_car: Vehicle, _by: Attacker) {}
}
