import { town } from './town'
import { pick } from './util'

/** Who may appear in which part. Files are Assets/Prefabs/People/<name>.prefab.json, made by tools/build-world.mjs. */
export const CAST = {
  citizen: ['Polo', 'Rose', 'Clerk', 'Disco', 'Manager', 'Blonde', 'Runner', 'Violet', 'Trainer', 'Suit', 'Denim'],
  cop: ['Officer'],
  swat: ['Swat'],
  gang: ['Hood', 'Denim', 'Suit'],
  soldier: ['Soldier'],
} as const
/** The people of Bangkok, made by tools/people/thai.py. */
export const THAI = {
  citizen: ['ThSomchai', 'ThMalee', 'ThNat', 'ThPaa', 'ThPrasit', 'ThPloy', 'ThWit', 'ThKan', 'ThLung', 'ThDao', 'ThKrit', 'ThNok', 'ThTee', 'ThFah'],
  win: ['ThWin1', 'ThWin2'],
  cop: ['ThPolice'],
  swat: ['Swat'],
  gang: ['ThGang1', 'ThGang2', 'ThGang3'],
  soldier: ['ThSoldier'],
  guard: ['ThSecurity'],
} as const
export type Part = keyof typeof CAST
export const FEMALE: ReadonlySet<string> = new Set(['Rose', 'Violet', 'Blonde', 'Disco', 'Trainer', 'ThMalee', 'ThPloy', 'ThPaa', 'ThNok', 'ThFah', 'ThDao', 'ThKan'])
export const personFile = (name: string): string => 'Assets/Prefabs/People/' + name + '.prefab.json' // The export takes along every folder it finds written out.
export const anyone = (part: Part): string => pick(town().cast[part])
