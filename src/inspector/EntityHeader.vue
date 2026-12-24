<script setup lang="ts">
import { computed, ref } from 'vue'
import type { EntityDef } from '@studio/runtime/types'
import { editEntities } from './edits'

const props = defineProps<{ entities: EntityDef[] }>()
const ids = computed(() => props.entities.map(e => e.id))
const single = computed(() => props.entities.length === 1 ? props.entities[0]! : null)
const allEnabled = computed(() => props.entities.every(e => e.enabled))
const someEnabled = computed(() => props.entities.some(e => e.enabled))
const allStatic = computed(() => props.entities.every(e => e.static))
const someStatic = computed(() => props.entities.some(e => e.static))
const name = ref<string | null>(null)
const tag = ref('')
const tags = computed(() => [...new Set(props.entities.flatMap(e => e.tags ?? []))])

function rename(e: Event) {
  name.value = (e.target as HTMLInputElement).value
  const v = name.value.trim()
  if (v) editEntities('Rename', ids.value, 'name', x => { x.name = v }) // an empty box keeps the old name
}
function addTag() {
  const t = tag.value.trim()
  tag.value = ''
  if (t) editEntities('Add tag', ids.value, 'tags', e => { if (!e.tags?.includes(t)) e.tags = [...(e.tags ?? []), t] })
}
const removeTag = (t: string) => editEntities('Remove tag', ids.value, 'tags', e => { const rest = (e.tags ?? []).filter(x => x !== t); if (rest.length) e.tags = rest; else delete e.tags })
</script>

<template>
  <div class="space-y-1.5 rounded-md border border-line bg-bg/70 p-2">
    <div class="flex items-center gap-2">
      <input type="checkbox" class="accent-accent-bright" title="Enabled" :checked="allEnabled" :indeterminate.prop="someEnabled && !allEnabled" @change="editEntities('Toggle enabled', ids, 'enabled', e => { e.enabled = ($event.target as HTMLInputElement).checked })" />
      <input v-if="single" class="w-full min-w-0 rounded border border-line bg-input px-2 py-1 font-medium text-white outline-none focus:border-sky-500" aria-label="Name" spellcheck="false" :value="name ?? single.name" @input="rename" @blur="name = null" @keydown.enter="($event.target as HTMLInputElement).blur()" />
      <span v-else class="font-medium text-white">{{ entities.length }} objects selected</span>
      <label class="flex shrink-0 items-center gap-1 text-[10px] text-neutral-400" title="Never moves while playing, which makes it much cheaper to draw"><input type="checkbox" class="accent-accent-bright" :checked="allStatic" :indeterminate.prop="someStatic && !allStatic" @change="editEntities('Toggle static', ids, 'static', e => { if (($event.target as HTMLInputElement).checked) e.static = true; else delete e.static })" />Static</label>
    </div>
    <div class="flex flex-wrap items-center gap-1">
      <span v-for="t in tags" :key="t" class="flex items-center gap-1 rounded bg-accent/60 px-1.5 py-0.5 text-[10px]">{{ t }}<button type="button" class="hover:text-red-300" :title="`Remove tag ${t}`" @click="removeTag(t)"><i class="fa-solid fa-xmark text-[8px]" /></button></span>
      <input v-model="tag" class="w-20 flex-1 bg-transparent px-1 text-[10px] outline-none placeholder:text-neutral-500" placeholder="+ add tag" @keydown.enter="addTag" @blur="addTag" />
    </div>
  </div>
</template>
