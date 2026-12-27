<script setup lang="ts">
import { computed } from 'vue'
import Section from '@/components/inputs/Section.vue'
import SelectField from '@/components/inputs/SelectField.vue'
import SliderField from '@/components/inputs/SliderField.vue'
import type { NetworkPanelState } from './panel'

const props = defineProps<{ state: NetworkPanelState | null; run: (action: string, args?: unknown) => void }>()
const net = computed(() => props.state?.net ?? null)
const ROLES: Record<string, string> = { host: 'Host: plays and decides', server: 'Server: decides without playing', client: 'Client on a server', peer: 'Among equals', offline: 'Alone' }
const bytes = (n: number): string => (n < 1000 ? `${n} B/s` : n < 1e6 ? `${(n / 1000).toFixed(1)} kB/s` : `${(n / 1e6).toFixed(1)} MB/s`)
const WIDTH = 300, HEIGHT = 56
/** The top of the graph. Never so low that the few bytes of an idle game look like a storm. */
const top = computed(() => Math.max(1000, ...(props.state?.history ?? []).flatMap(s => [s.in, s.out])))
const line = (key: 'in' | 'out'): string => (props.state?.history ?? []).map((s, i, all) => `${(WIDTH - (all.length - 1 - i) * WIDTH / 59).toFixed(1)},${(HEIGHT - s[key] / top.value * (HEIGHT - 2) - 1).toFixed(1)}`).join(' ')
const counts = [1, 2, 3, 4].map(value => ({ value, label: `${value} player${value > 1 ? 's' : ''}` }))
const roles = [{ value: 'host' as const, label: 'Hosts and plays' }, { value: 'server' as const, label: 'Is only the server' }]
const bad = computed(() => { const s = props.state?.simulate; return !!s && (s.latency > 0 || s.jitter > 0 || s.loss > 0) })
</script>

<template>
  <div class="space-y-2 overflow-y-auto p-2.5 text-[11px]">
    <template v-if="state">
      <div v-if="!net" class="space-y-2 rounded border border-line bg-input/60 p-3 text-neutral-300">
        <p>{{ state.playing ? 'The game runs, but it is not connected to anybody.' : 'Nothing is running.' }}</p>
        <p class="text-neutral-400">Choose two or more players below and press Play: the others get a window of their own and join. Or let a script connect with <code>this.net.host()</code> and <code>this.net.join()</code>. What should exist for everyone needs a Network component.</p>
      </div>
      <Section title="Test" icon="fa-solid fa-users text-sky-400">
        <SelectField label="Play with" :options="counts" :model-value="state.players" :disabled="state.playing" @update:model-value="v => run('players', v)" />
        <SelectField label="Main window" tooltip="As the server only, it shows the game but nobody plays in it, as on a dedicated server" :options="roles" :model-value="state.role" :disabled="state.playing" @update:model-value="v => run('role', v)" />
      </Section>

      <template v-if="net">
        <Section title="Connection" icon="fa-solid fa-tower-broadcast text-indigo-400">
          <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-neutral-300">
            <dt class="text-neutral-400">Role</dt><dd class="text-right">{{ ROLES[net.role] ?? net.role }}</dd>
            <dt class="text-neutral-400">Room</dt><dd class="select-text text-right font-mono">{{ net.room }}</dd>
            <template v-if="net.addresses.length"><dt class="text-neutral-400">Address</dt><dd class="select-text text-right font-mono"><div v-for="a in net.addresses" :key="a">{{ a }}</div></dd></template>
          </dl>
        </Section>
        <Section :title="`Players (${net.players.length})`" icon="fa-solid fa-user-group text-sky-400">
          <table class="w-full text-left tabular-nums">
            <thead class="text-neutral-400"><tr><th class="font-normal">Name</th><th class="font-normal">Way</th><th class="text-right font-normal">Ping</th></tr></thead>
            <tbody>
              <tr v-for="p in net.players" :key="p.id">
                <td class="max-w-40 truncate" :title="`Player id ${p.id}`">{{ p.name }}<span v-if="p.isHost" class="ml-1.5 text-indigo-300">host</span></td>
                <td class="text-neutral-400">{{ p.ping === null ? 'this window' : p.direct ? 'direct' : 'over the server' }}</td>
                <td class="text-right">{{ p.ping === null ? '' : `${p.ping} ms` }}</td>
              </tr>
            </tbody>
          </table>
        </Section>
        <Section title="Traffic" icon="fa-solid fa-chart-line text-emerald-400">
          <figure>
            <svg :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" preserveAspectRatio="none" role="img" :aria-label="`Traffic of the last minute, at most ${bytes(top)}`" class="h-14 w-full rounded bg-input">
              <polyline :points="line('out')" fill="none" stroke="#f59e0b" stroke-width="1.5" vector-effect="non-scaling-stroke" />
              <polyline :points="line('in')" fill="none" stroke="#38bdf8" stroke-width="1.5" vector-effect="non-scaling-stroke" />
            </svg>
            <figcaption class="mt-0.5 flex justify-between text-[10px] text-neutral-500"><span>Last minute</span><span>Top {{ bytes(top) }}</span></figcaption>
          </figure>
          <table class="w-full text-right tabular-nums">
            <tbody>
              <tr><th class="text-left font-normal text-neutral-300"><i class="fa-solid fa-arrow-down mr-1.5 text-sky-400" />In</th><td>{{ bytes(net.stats.in) }}</td><td>{{ net.stats.messagesIn }} messages/s</td></tr>
              <tr><th class="text-left font-normal text-neutral-300"><i class="fa-solid fa-arrow-up mr-1.5 text-amber-500" />Out</th><td>{{ bytes(net.stats.out) }}</td><td>{{ net.stats.messagesOut }} messages/s</td></tr>
              <tr title="Share of the messages that may get lost and did"><th class="text-left font-normal text-neutral-300">Lost</th><td>{{ net.stats.loss }} %</td><td /></tr>
            </tbody>
          </table>
        </Section>
      </template>

      <Section title="Simulated Connection" icon="fa-solid fa-gauge text-amber-400">
        <p v-if="bad" class="text-amber-300">Every player of the test has this bad connection.</p>
        <SliderField label="Delay (ms)" tooltip="In each direction" :max="500" :step="5" :model-value="Math.round(state.simulate.latency * 1000)" @update:model-value="v => run('simulate', { latency: v / 1000 })" />
        <SliderField label="Variation (ms)" tooltip="Up to so much more for each message" :max="250" :step="5" :model-value="Math.round(state.simulate.jitter * 1000)" @update:model-value="v => run('simulate', { jitter: v / 1000 })" />
        <SliderField label="Loss (%)" tooltip="Of the messages that may get lost, such as movement" :max="50" :step="1" :model-value="Math.round(state.simulate.loss * 100)" @update:model-value="v => run('simulate', { loss: v / 100 })" />
      </Section>

      <Section v-if="net" :title="`Objects (${net.objectCount})`" icon="fa-solid fa-cubes text-slate-300">
        <p v-if="!net.objectCount" class="text-neutral-400">Nothing is networked yet. Add a Network component to an entity, or create something with <code>this.net.spawn</code>.</p>
        <table v-else class="w-full table-fixed text-left">
          <thead class="text-neutral-400"><tr><th class="font-normal">Name</th><th class="w-16 font-normal">Id</th><th class="font-normal">Owner</th><th class="w-20 font-normal">Decided by</th><th class="w-9 text-right font-normal">Mine</th></tr></thead>
          <tbody>
            <tr v-for="o in net.objects" :key="o.id" :class="o.mine && 'text-emerald-300'" :title="o.mine ? 'Belongs to this window' : undefined">
              <td class="truncate" :title="o.name">{{ o.name }}</td><td class="truncate font-mono text-[10px]">{{ o.id.toString(16) }}</td><td class="truncate" :title="o.owner">{{ o.owner }}</td><td>{{ o.authority }}</td><td class="text-right"><i v-if="o.mine" class="fa-solid fa-check" role="img" aria-label="yes" /></td>
            </tr>
          </tbody>
        </table>
        <p v-if="net.objectCount > net.objects.length" class="text-neutral-500">The first {{ net.objects.length }} are listed.</p>
      </Section>
    </template>
  </div>
</template>
