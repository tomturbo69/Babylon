<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import type { AssetType } from '@/lib/backend'
import { project, thumbUrl } from '@/stores/project'
import FieldRow from './FieldRow.vue'

const props = withDefaults(defineProps<{ modelValue: string; label?: string; /** Accessible name when there is no visible label. */ name?: string; types: AssetType[]; tooltip?: string; clearable?: boolean; placeholder?: string; disabled?: boolean }>(), { clearable: true, placeholder: 'None' })
const emit = defineEmits<{ 'update:modelValue': [path: string]; reject: [message: string] }>()

const open = ref(false)
const query = ref('')
const over = ref(false)
const root = ref<HTMLElement>()
const button = ref<HTMLElement>()
const search = ref<HTMLInputElement>()
const place = ref<Record<string, string>>({})

const assets = computed(() => project.files.filter(f => !f.isDir && (props.types.length === 0 || props.types.includes(f.assetType))))
const matches = computed(() => { const q = query.value.trim().toLowerCase(); return (q ? assets.value.filter(f => f.path.toLowerCase().includes(q)) : assets.value).slice(0, 200) })
const current = computed(() => project.files.find(f => f.path === props.modelValue))
const missing = computed(() => !!props.modelValue && !current.value)
const spoken = computed(() => props.label ?? props.name ?? 'Asset')
const fileName = computed(() => props.modelValue.split('/').pop() ?? '')

const outside = (e: PointerEvent) => { if (!root.value?.contains(e.target as Node)) close() }
async function toggle() {
  if (open.value) return close()
  const r = button.value!.getBoundingClientRect()
  const width = Math.max(240, r.width), below = innerHeight - r.bottom > 270
  place.value = { left: `${Math.max(4, Math.min(r.left, innerWidth - width - 4))}px`, width: `${width}px`, ...(below ? { top: `${r.bottom + 2}px` } : { bottom: `${innerHeight - r.top + 2}px` }) }
  open.value = true; query.value = ''
  window.addEventListener('pointerdown', outside, true); window.addEventListener('blur', close)
  await nextTick(); search.value?.focus()
}
function close() { open.value = false; window.removeEventListener('pointerdown', outside, true); window.removeEventListener('blur', close) }
onBeforeUnmount(close)
function pick(path: string) { close(); button.value?.focus(); if (path !== props.modelValue) emit('update:modelValue', path) }
function onDrop(e: DragEvent) {
  over.value = false
  if (props.disabled) return
  const path = e.dataTransfer?.getData('text/plain').trim()
  if (!path) return
  if (assets.value.some(f => f.path === path)) pick(path)
  else emit('reject', `${path.split('/').pop()} cannot be used here`)
}
</script>

<template>
  <component :is="label ? FieldRow : 'div'" v-bind="label ? { label, tooltip } : {}">
    <div ref="root" class="flex w-full min-w-0 items-center rounded border bg-input" :class="[over ? 'border-sky-400' : missing ? 'border-red-500/70' : 'border-line', disabled && 'opacity-50']"
      @dragover.prevent.stop="over = true" @dragleave="over = false" @drop.prevent.stop="onDrop">
      <button ref="button" type="button" class="flex min-w-0 flex-1 items-center gap-1.5 px-1.5 py-1 text-left text-[11px]" :disabled="disabled" aria-haspopup="dialog" :aria-expanded="open" :aria-label="`${spoken}: ${missing ? 'missing ' : ''}${fileName || placeholder}`" :title="missing ? `Missing: ${modelValue}` : modelValue || 'Choose, or drop an asset here'" @click="toggle" @keydown.esc="close">
        <img v-if="current?.assetType === 'texture'" :src="thumbUrl(current, 32)" class="size-4 shrink-0 rounded-sm object-cover" alt="" />
        <span class="truncate" :class="missing ? 'text-red-300' : modelValue ? 'text-neutral-200' : 'text-neutral-500'">{{ fileName || placeholder }}</span>
      </button>
      <button v-if="clearable && modelValue && !disabled" type="button" class="px-1.5 text-neutral-500 hover:text-white" :title="`Clear ${spoken}`" :aria-label="`Clear ${spoken}`" @click="pick('')"><i class="fa-solid fa-xmark text-[10px]" /></button>
      <div v-if="open" role="dialog" :aria-label="`Choose ${spoken}`" class="fixed z-50 flex max-h-64 flex-col rounded border border-line bg-panel shadow-xl" :style="place" @keydown.esc.stop="close(); button?.focus()">
        <input ref="search" v-model="query" class="m-1.5 rounded border border-line bg-input px-2 py-1 text-[11px] outline-none focus:border-sky-500" placeholder="Search assets…" aria-label="Search assets" @keydown.enter="matches[0] && pick(matches[0].path)" />
        <div class="overflow-y-auto pb-1">
          <button v-for="f in matches" :key="f.path" type="button" class="flex w-full items-center gap-2 px-2 py-1 text-left text-[11px] hover:bg-accent" :class="f.path === modelValue && 'bg-accent/50'" :title="f.path" @click="pick(f.path)">
            <img v-if="f.assetType === 'texture'" :src="thumbUrl(f, 32)" class="size-5 rounded-sm object-cover" loading="lazy" alt="" />
            <span class="truncate">{{ f.name }}</span>
          </button>
          <div v-if="!matches.length" class="px-2 py-3 text-center text-[11px] text-neutral-500">No matching assets in this project</div>
        </div>
      </div>
    </div>
  </component>
</template>
