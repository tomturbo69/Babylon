import { DeepCopier } from '@babylonjs/core/Misc/deepCopier'

type Bag = Record<string, unknown>
type DeepCopy = (source: object, destination: object, doNotCopy?: string[], mustCopy?: string[], shallow?: boolean, skip?: (name: string) => boolean) => void
const copier = DeepCopier as unknown as { _DeepCopy: DeepCopy }
/** Names a class and its parents may have a value under. Methods are left out, as Babylon never copies those. */
const known = new WeakMap<object, readonly string[]>()

function namesOf(prototype: object | null): readonly string[] {
  if (!prototype) return []
  let names = known.get(prototype)
  if (!names) {
    const all = new Set<string>()
    for (let p: object | null = prototype; p; p = Object.getPrototypeOf(p) as object | null) {
      for (const name of Object.getOwnPropertyNames(p)) all.add(name)
    }
    names = [...all].filter(name => {
      for (let p: object | null = prototype; p; p = Object.getPrototypeOf(p) as object | null) {
        const d = Object.getOwnPropertyDescriptor(p, name)
        if (d) return typeof d.value !== 'function'
      }
      return false
    })
    known.set(prototype, names)
  }
  return names
}

/**
 * Babylon searches a list of hundreds of names once for each of them, for every mesh it clones, which made up a sixth of
 * the time a city takes to load. This hands it an object that has only the names worth looking at; it still does the copying.
 */
export function speedUpCloning(): void {
  const original = copier._DeepCopy as DeepCopy & { fast?: true }
  if (original.fast) return
  const fast: DeepCopy & { fast?: true } = (source, destination, doNotCopy, mustCopy, shallow, skip) => {
    const view = Object.create(null) as Bag, must = mustCopy && new Set(mustCopy), not = doNotCopy && new Set(doNotCopy)
    const offer = (name: string) => {
      if ((name[0] === '_' && !must?.has(name)) || name.endsWith('Observable') || not?.has(name) || name in view) return
      Object.defineProperty(view, name, { get: () => (source as Bag)[name] })
    }
    for (const name of Object.getOwnPropertyNames(source)) offer(name)
    for (const name of namesOf(Object.getPrototypeOf(source) as object | null)) offer(name)
    original.call(DeepCopier, view, destination, doNotCopy, mustCopy, shallow, skip)
  }
  fast.fast = true
  copier._DeepCopy = fast
}
