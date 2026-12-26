import { Behaviour } from '@studio/runtime'
import { loadLand } from './lib/land'

/** Brings the map of the country, which others ask for heights and woods. */
export default class Country extends Behaviour {
  onStart() { void loadLand(this.world.assets.url('Assets/Data/Country.bin')).catch(e => console.error('The map of the country is missing.', e)) }
}
