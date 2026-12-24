<script lang="ts">
import { reactive } from 'vue'
/** Collapsed state is remembered by title while the editor is open. */
const collapsed = reactive(new Set<string>())
</script>
<script setup lang="ts">
const props = defineProps<{ title: string; icon?: string; removable?: boolean }>()
const emit = defineEmits<{ remove: [] }>()
function toggle() { if (!collapsed.delete(props.title)) collapsed.add(props.title) }
</script>

<template>
  <section class="rounded-md border border-line bg-bg/60">
    <header class="flex items-center gap-1.5 rounded-t-md bg-header/80 px-2 py-1.5">
      <button type="button" class="flex min-w-0 flex-1 items-center gap-1.5 text-left font-semibold text-neutral-200" :aria-expanded="!collapsed.has(title)" @click="toggle">
        <i class="fa-solid w-2.5 text-[9px] text-neutral-500" :class="collapsed.has(title) ? 'fa-chevron-right' : 'fa-chevron-down'" />
        <i v-if="icon" :class="icon" /><span class="truncate">{{ title }}</span>
      </button>
      <slot name="actions" />
      <button v-if="removable" type="button" class="px-1 text-neutral-500 hover:text-red-400" :title="`Remove ${title}`" @click="emit('remove')"><i class="fa-solid fa-trash text-[10px]" /></button>
    </header>
    <div v-if="!collapsed.has(title)" class="space-y-2 p-2.5"><slot /></div>
  </section>
</template>
