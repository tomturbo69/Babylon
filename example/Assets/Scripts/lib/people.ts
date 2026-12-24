import { pick } from './util'

/** Who may appear in which part. Files are Assets/Prefabs/People/<name>.prefab.json, made by tools/build-world.mjs. */
export const CAST = {
  citizen: ['Polo', 'Rose', 'Clerk', 'Disco', 'Manager', 'Blonde', 'Runner', 'Violet', 'Trainer', 'Suit', 'Denim'],
  cop: ['Officer'],
  swat: ['Swat'],
  gang: ['Hood', 'Denim', 'Suit'],
  soldier: ['Soldier'],
} as const
export type Part = keyof typeof CAST
export const FEMALE: ReadonlySet<string> = new Set(['Rose', 'Violet', 'Blonde', 'Disco', 'Trainer'])
export const personFile = (name: string): string => 'Assets/Prefabs/People/' + name + '.prefab.json' // The export takes along every folder it finds written out.
export const anyone = (part: Part): string => pick(CAST[part])
