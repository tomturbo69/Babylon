/** Which cars a culture drives. Western streets have the engine's own; Thai ones the models of the project, as far as it has them. */
import { THAI_CARS } from '@studio/runtime/streets/culture'
import type { Culture } from '@studio/runtime/types'
import { project } from '@/stores/project'

const file = (car: string) => car.split('#')[0]!
export function fleet(culture: Culture): string[] {
  if (culture !== 'Thai') return []
  const files = new Set(project.files.map(f => f.path))
  return THAI_CARS.filter(car => files.has(file(car)))
}
export const hasFleet = (culture: Culture): boolean => fleet(culture).length > 0
/** What a list of cars stands for. */
export const fleetOf = (cars: readonly string[]): Culture | 'own' => !cars.length ? 'Western' : cars.every(c => THAI_CARS.includes(c)) ? 'Thai' : 'own'
