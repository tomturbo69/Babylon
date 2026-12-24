/**
 * Groups continuous edits into undo steps. A gesture starts at pointer/focus and ends with the DOM `change` event,
 * so every `input` of one slider drag or one typed number gets the same key and the next one gets a new key.
 * The 'gesture:' prefix tells the scene store not to split slow drags.
 */
let gesture = 0
const next = () => { gesture++ }
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', next, true)
  window.addEventListener('focusin', next, true)
  window.addEventListener('change', next) // bubble phase: after the component's own handler
}
export const gestureKey = (key: string): string => `gesture:${gesture}:${key}`
export const endGesture = next
