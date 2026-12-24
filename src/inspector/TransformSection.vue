<script setup lang="ts">
import { computed, ref } from 'vue'
import type { EntityDef, Transform, Vec3 } from '@studio/runtime/types'
import { entity } from '@/stores/scene'
import { toast } from '@/stores/ui'
import Section from '@/components/inputs/Section.vue'
import Vec3Field from '@/components/inputs/Vec3Field.vue'
import { editEntities } from './edits'
import { aimAtOrigin, directionToRotation, normalize, rotationToDirection } from './transform'
import { tidy } from '@/components/inputs/number'

const props = defineProps<{ entities: EntityDef[] }>()
const first = computed(() => props.entities[0]!)
const ids = computed(() => props.entities.map(e => e.id))

function mixed(part: keyof Transform) {
  const differs = (a: 'x' | 'y' | 'z') => props.entities.some(e => e.transform[part][a] !== first.value.transform[part][a])
  return { x: differs('x'), y: differs('y'), z: differs('z') }
}
const mix = computed(() => ({ position: mixed('position'), rotation: mixed('rotation'), scale: mixed('scale') }))
const setAxis = (part: keyof Transform, axis: 'x' | 'y' | 'z', value: number) =>
  editEntities(`Change ${part}`, ids.value, `transform.${part}.${axis}`, e => { e.transform[part][axis] = value })
const reset = () => editEntities('Reset transform', ids.value, 'transform.reset', e => {
  e.transform = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }
})

// A typed direction need not be unit length. Keep what was typed until the rotation changes some other way.
const draft = ref<{ id: string; rotation: string; value: Vec3 } | null>(null)
const direction = computed<Vec3>(() => {
  const d = draft.value, r = first.value.transform.rotation
  return d && d.id === first.value.id && d.rotation === JSON.stringify(r) ? d.value : rotationToDirection(r)
})
function applyDirection(value: Vec3) {
  const id = first.value.id, rotation = directionToRotation(value, first.value.transform.rotation.z)
  if (rotation) editEntities('Change direction', [id], 'transform.direction', e => { e.transform.rotation = rotation })
  // A zero vector has no direction: remember the text but leave the rotation alone.
  draft.value = { id, rotation: JSON.stringify(first.value.transform.rotation), value }
}
function normalise() {
  const n = normalize(direction.value)
  if (n) applyDirection({ x: tidy(n.x, 3), y: tidy(n.y, 3), z: tidy(n.z, 3) }); else draft.value = null
}
function aim() {
  const rotation = aimAtOrigin(first.value, id => entity(id) ?? undefined)
  if (!rotation) return toast('The object is already at the origin', 'warn')
  editEntities('Aim at origin', [first.value.id], 'transform.aim', e => { e.transform.rotation = rotation })
}
</script>

<template>
  <Section title="Transform" icon="fa-solid fa-up-down-left-right text-sky-400">
    <template #actions><button type="button" class="text-[10px] text-neutral-400 hover:text-sky-400" @click="reset">Reset</button></template>
    <Vec3Field label="Position" :model-value="first.transform.position" :mixed="mix.position" @axis="(a, v) => setAxis('position', a, v)" />
    <Vec3Field label="Rotation (°)" :step="1" :model-value="first.transform.rotation" :mixed="mix.rotation" @axis="(a, v) => setAxis('rotation', a, v)" />
    <Vec3Field v-if="entities.length === 1" label="Direction" :step="0.05" :model-value="direction" @axis="(a, v) => applyDirection({ ...direction, [a]: v })">
      <template #actions>
        <span class="flex gap-2 text-[10px]">
          <button type="button" class="text-sky-400 hover:text-sky-300" @click="normalise">Normalize</button>
          <button type="button" class="text-sky-400 hover:text-sky-300" @click="aim">Aim at origin</button>
        </span>
      </template>
    </Vec3Field>
    <Vec3Field label="Scale" :model-value="first.transform.scale" :mixed="mix.scale" @axis="(a, v) => setAxis('scale', a, v)" />
  </Section>
</template>
