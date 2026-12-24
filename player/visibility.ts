/** Pauses the game while its tab or window is hidden, without resuming one that a script had paused itself. */
export function pauseWhileHidden(world: { paused: boolean }, page: Pick<Document, 'hidden' | 'addEventListener'> = document): void {
  let pausedHere = false
  const update = () => {
    if (page.hidden && !world.paused) world.paused = pausedHere = true
    else if (!page.hidden && pausedHere) world.paused = pausedHere = false
  }
  update()
  page.addEventListener('visibilitychange', update)
}
