import type { World } from '@studio/runtime'

const SAVE = 'neon-bay-graphics'
export type Graphics = 'best' | 'fast'

/** What the player has chosen; kept from one visit to the next. */
export const Quality = {
  get choice(): Graphics { try { return localStorage.getItem(SAVE) === 'fast' ? 'fast' : 'best' } catch { return 'best' } },
  /** Share of the traffic and the passers-by that is on the road. Decided when the city is filled. */
  get crowd(): number { return this.choice === 'fast' ? 0.55 : 1 },
  apply(world: World): void { world.detail = this.choice === 'fast' ? 0.5 : 1 },
  change(world: World): Graphics {
    const next: Graphics = this.choice === 'fast' ? 'best' : 'fast'
    try { localStorage.setItem(SAVE, next) } catch { /* Private windows may refuse. */ }
    this.apply(world)
    return next
  },
}
