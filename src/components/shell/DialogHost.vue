<script setup lang="ts">
/** Confirm, prompt and save dialogs. The native <dialog> provides the focus trap, Escape and focus restoration. */
import { computed, nextTick, ref, watch } from 'vue'
import { nextDialog, ui, type SaveChoice } from '@/stores/ui'

const element = ref<HTMLDialogElement>()
const input = ref<HTMLInputElement>()
const value = ref('')
const touched = ref(false)
const danger = computed(() => ui.dialog?.kind === 'confirm' && ui.dialog.options.danger)
const confirmLabel = computed(() => (ui.dialog && ui.dialog.kind !== 'save' && ui.dialog.options.confirmLabel) || 'OK')
const error = computed(() => (ui.dialog?.kind === 'prompt' ? ui.dialog.options.validate?.(value.value) ?? null : null))

watch(() => ui.dialog, async request => {
  if (!request) return
  value.value = request.kind === 'prompt' ? request.options.value ?? '' : ''
  touched.value = false
  await nextTick()
  if (!element.value?.open) element.value?.showModal()
  if (request.kind !== 'prompt') return
  input.value?.focus()
  // Select the base name so typing keeps the extension.
  const dot = value.value.indexOf('.')
  input.value?.setSelectionRange(0, dot > 0 ? dot : value.value.length)
}, { immediate: true })

function finish(answer: () => void): void {
  element.value?.close()
  answer()
  nextDialog()
}
function accept(): void {
  const d = ui.dialog
  if (!d) return
  touched.value = true
  if (d.kind === 'confirm') finish(() => d.resolve(true))
  else if (d.kind === 'save') choose('save')
  else if (!error.value) { const text = value.value; finish(() => d.resolve(text)) }
}
function cancel(): void {
  const d = ui.dialog
  if (d?.kind === 'confirm') finish(() => d.resolve(false))
  else if (d?.kind === 'prompt') finish(() => d.resolve(null))
  else choose('cancel')
}
function choose(choice: SaveChoice): void {
  const d = ui.dialog
  if (d?.kind === 'save') finish(() => d.resolve(choice))
}
</script>

<template>
  <dialog ref="element" class="w-full max-w-md overflow-hidden rounded-lg border border-line bg-panel shadow-2xl" aria-labelledby="dialog-title" aria-describedby="dialog-message" @cancel.prevent="cancel" @keydown.stop>
    <form v-if="ui.dialog" @submit.prevent="accept">
      <h2 id="dialog-title" class="border-b border-line bg-header px-4 py-2.5 text-sm font-semibold text-white">{{ ui.dialog.options.title }}</h2>
      <div class="space-y-3 p-4">
        <p v-if="ui.dialog.options.message" id="dialog-message" class="selectable whitespace-pre-line break-words text-neutral-300">{{ ui.dialog.options.message }}</p>
        <template v-if="ui.dialog.kind === 'prompt'">
          <input ref="input" v-model="value" class="field" spellcheck="false" :aria-label="ui.dialog.options.title" :aria-invalid="!!(touched && error)" aria-errormessage="dialog-error" @input="touched = true" />
          <p id="dialog-error" class="min-h-4 text-red-300" aria-live="polite">{{ touched ? error : '' }}</p>
        </template>
      </div>
      <div class="flex justify-end gap-2 border-t border-line bg-header/60 px-4 py-2.5">
        <button type="button" class="btn" :autofocus="danger" @click="cancel">Cancel</button>
        <button v-if="ui.dialog.kind === 'save'" type="button" class="btn" @click="choose('discard')">Don't save</button>
        <button type="submit" class="btn" :class="danger ? 'btn-danger' : 'btn-primary'" :autofocus="!danger && ui.dialog.kind !== 'prompt'">{{ ui.dialog.kind === 'save' ? 'Save' : confirmLabel }}</button>
      </div>
    </form>
  </dialog>
</template>
