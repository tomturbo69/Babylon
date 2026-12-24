/** Minimal typed event bus so scripts can talk without holding references to each other. */
export interface GameEvents {
  pickup: { value: number }
  playerFell: undefined
}

type Listener<T> = (payload: T) => void
const listeners = new Map<keyof GameEvents, Set<Listener<never>>>()

/** Returns an unsubscribe function; pass it to `this.onCleanup`. */
export function on<K extends keyof GameEvents>(event: K, listener: Listener<GameEvents[K]>): () => void {
  let set = listeners.get(event)
  if (!set) listeners.set(event, (set = new Set()))
  set.add(listener as Listener<never>)
  return () => void set.delete(listener as Listener<never>)
}

export function emit<K extends keyof GameEvents>(event: K, payload: GameEvents[K]): void {
  for (const listener of [...(listeners.get(event) ?? [])]) (listener as Listener<GameEvents[K]>)(payload)
}
