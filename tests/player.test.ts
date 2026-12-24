import { expect, it } from 'vitest'
import { pauseWhileHidden } from '../player/visibility'

function setup(paused = false, hidden = false) {
  const page = Object.assign(new EventTarget(), { hidden }) as EventTarget & { hidden: boolean }
  const world = { paused }
  pauseWhileHidden(world, page as unknown as Document)
  return { world, show: (visible: boolean) => { page.hidden = !visible; page.dispatchEvent(new Event('visibilitychange')) } }
}

it('pauses a hidden game and resumes it', () => {
  const { world, show } = setup()
  show(false); expect(world.paused).toBe(true)
  show(true); expect(world.paused).toBe(false)
  const started = setup(false, true)
  expect(started.world.paused).toBe(true)
  started.show(true); expect(started.world.paused).toBe(false)
})

it('leaves a game paused that a script had paused', () => {
  const { world, show } = setup(true)
  show(false); show(true)
  expect(world.paused).toBe(true)
  world.paused = false
  show(false); show(true)
  expect(world.paused).toBe(false)
})
