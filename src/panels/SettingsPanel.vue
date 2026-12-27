<script setup lang="ts">
/** Project settings. Each valid change is saved to project.studio.json when the field is committed. */
import { computed, ref, watch } from 'vue'
import { completeNetworkSettings } from '@studio/runtime/defaults'
import type { NetworkSettings, ProjectSettings } from '@studio/runtime/types'
import { filesOfType, project, saveSettings } from '@/stores/project'
import AssetField from '@/components/inputs/AssetField.vue'
import { reportError, toast } from '@/stores/ui'

/** Projects from before there were network games have no settings for them. */
type Draft = ProjectSettings & { network: NetworkSettings }
const clone = (s: ProjectSettings): Draft => JSON.parse(JSON.stringify({ ...s, network: completeNetworkSettings(s.network) })) as Draft
const draft = ref<Draft | null>(null)
/** One per line. Kept as typed until it is saved, so that a new line does not vanish at once. */
const iceText = ref('')
function setIce(text: string): void { iceText.value = text; if (draft.value) draft.value.network.iceServers = text.split('\n').map(l => l.trim()).filter(Boolean) }
const status = ref('')
watch(() => project.info?.settings, s => { draft.value = s ? clone(s) : null; iceText.value = draft.value?.network.iceServers.join('\n') ?? '' }, { immediate: true, deep: true })

const scenes = computed(() => filesOfType('scene').map(f => f.path))
const errors = computed(() => {
  const d = draft.value
  const out: Record<string, string> = {}
  if (!d) return out
  const range = (key: string, value: unknown, min: number, max: number, whole = false): void => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (whole && !Number.isInteger(value))) out[key] = `Enter a${whole ? ' whole' : ''} number from ${min} to ${max}`
  }
  if (!d.name.trim()) out.name = 'Enter a name'
  if (!/^\d+\.\d+\.\d+$/.test(d.version)) out.version = 'Use the form 1.2.3'
  range('width', d.window.width, 200, 16384, true)
  range('height', d.window.height, 150, 16384, true)
  range('maxPixelRatio', d.rendering.maxPixelRatio, 0.25, 4)
  if (d.build.maxTextureSize !== 0) range('maxTextureSize', d.build.maxTextureSize, 64, 16384, true)
  range('fixedTimeStep', d.physics.fixedTimeStep, 0.002, 0.1)
  for (const axis of ['x', 'y', 'z'] as const) range('gravity', d.physics.gravity[axis], -1000, 1000)
  const n = d.network
  if (/\s/.test(n.server.trim()) || /^(?!(wss?|https?):\/\/)[a-z][a-z0-9+.-]*:\/\//i.test(n.server.trim())) out.server = 'Enter an address such as wss://play.example.com, or nothing'
  range('port', n.port, 1, 65535, true)
  range('maxPlayers', n.maxPlayers, 1, 64, true)
  range('sendRate', n.sendRate, 1, 60)
  range('interpolation', n.interpolation, 0, 2)
  range('maxBytes', n.maxBytes, 8192, 1e8)
  if (out.maxBytes) out.maxBytes = 'Enter a number from 8 to 97656'
  const odd = n.iceServers.find(s => !/^(stuns?|turns?):[^\s|]+(\|[^|]+\|[^|]+)?$/i.test(s))
  if (odd && n.topology === 'peer' && n.direct) out.iceServers = `"${odd}" is not such an address. Write stun:host:port or turn:host:port|user|password`
  return out
})
const kilobytes = computed({ get: () => (draft.value ? draft.value.network.maxBytes / 1024 : 0), set: v => { if (draft.value) draft.value.network.maxBytes = Math.round(Number(v) * 1024) } })

function setIcon(path: string): void { if (draft.value) { draft.value.build.icon = path; status.value = ''; commit() } }

let queue = Promise.resolve()
function commit(): void {
  const d = draft.value
  if (!d || !project.info || Object.keys(errors.value).length) return
  const root = project.info.root
  const next = clone(d)
  queue = queue.then(async () => {
    if (!project.info || project.info.root !== root) return
    const before = project.info.settings
    if (JSON.stringify(before) === JSON.stringify(next)) return
    project.info.settings = next
    try { await saveSettings(); status.value = 'Saved' } catch (e) {
      if (project.info?.root === root) project.info.settings = before
      status.value = 'Not saved'
      reportError('Saving project settings', e)
    }
  })
}
</script>

<template>
  <form v-if="draft" class="h-full overflow-y-auto bg-panel p-4" @submit.prevent @change="status = ''; commit()">
    <div class="mx-auto max-w-xl space-y-6">
      <div class="flex items-baseline justify-between"><h2 class="text-sm font-semibold text-white">Project settings</h2><span class="text-neutral-500" role="status">{{ Object.keys(errors).length ? 'Fix the marked fields to save' : status }}</span></div>

      <fieldset class="space-y-2"><legend class="mb-2 font-semibold text-neutral-200">Game</legend>
        <label class="row"><span>Name</span><span><input v-model="draft.name" class="field" :aria-invalid="!!errors.name" /><small v-if="errors.name">{{ errors.name }}</small></span></label>
        <label class="row"><span>Version</span><span><input v-model="draft.version" class="field" :aria-invalid="!!errors.version" /><small v-if="errors.version">{{ errors.version }}</small></span></label>
        <label class="row"><span>Start scene</span><select v-model="draft.startScene" class="field"><option v-if="!scenes.includes(draft.startScene)" :value="draft.startScene">{{ draft.startScene ? `${draft.startScene} (missing)` : 'Choose a scene' }}</option><option v-for="s in scenes" :key="s" :value="s">{{ s }}</option></select></label>
      </fieldset>

      <fieldset class="space-y-2"><legend class="mb-2 font-semibold text-neutral-200">Window</legend>
        <label class="row"><span>Title</span><input v-model="draft.window.title" class="field" /></label>
        <label class="row"><span>Width</span><span><input v-model.number="draft.window.width" type="number" class="field" :aria-invalid="!!errors.width" /><small v-if="errors.width">{{ errors.width }}</small></span></label>
        <label class="row"><span>Height</span><span><input v-model.number="draft.window.height" type="number" class="field" :aria-invalid="!!errors.height" /><small v-if="errors.height">{{ errors.height }}</small></span></label>
        <label class="row"><span>Fullscreen</span><input v-model="draft.window.fullscreen" type="checkbox" /></label>
        <label class="row"><span>Resizable</span><input v-model="draft.window.resizable" type="checkbox" /></label>
      </fieldset>

      <fieldset class="space-y-2"><legend class="mb-2 font-semibold text-neutral-200">Rendering</legend>
        <label class="row"><span>Antialiasing</span><input v-model="draft.rendering.antialias" type="checkbox" /></label>
        <label class="row"><span title="Caps resolution on high-density displays. Lower is faster.">Max pixel ratio</span><span><input v-model.number="draft.rendering.maxPixelRatio" type="number" step="0.25" class="field" :aria-invalid="!!errors.maxPixelRatio" /><small v-if="errors.maxPixelRatio">{{ errors.maxPixelRatio }}</small></span></label>
      </fieldset>

      <fieldset class="space-y-2"><legend class="mb-2 font-semibold text-neutral-200">Physics</legend>
        <div class="row"><span>Gravity (m/s²)</span><span><span class="grid grid-cols-3 gap-1.5"><input v-for="axis in (['x', 'y', 'z'] as const)" :key="axis" v-model.number="draft.physics.gravity[axis]" type="number" step="0.1" class="field" :aria-label="`Gravity ${axis}`" :aria-invalid="!!errors.gravity" /></span><small v-if="errors.gravity">{{ errors.gravity }}</small></span></div>
        <label class="row"><span>Fixed step (s)</span><span><input v-model.number="draft.physics.fixedTimeStep" type="number" step="any" class="field" :aria-invalid="!!errors.fixedTimeStep" /><small v-if="errors.fixedTimeStep">{{ errors.fixedTimeStep }}</small></span></label>
      </fieldset>

      <fieldset class="space-y-2"><legend class="mb-2 font-semibold text-neutral-200">Networking</legend>
        <label class="row"><span title="Who decides what happens">Players</span><select v-model="draft.network.topology" class="field"><option value="server">talk to a server: the host decides</option><option value="peer">are equals: everyone decides about what is theirs</option></select></label>
        <label class="row"><span title="Where players meet. Without one, the desktop build opens a server on the computer of the host, for the local network.">Server address</span><span><input v-model="draft.network.server" class="field" placeholder="None: the host opens one" :aria-invalid="!!errors.server" /><small v-if="errors.server">{{ errors.server }}</small></span></label>
        <label class="row"><span title="On which the game opens a server, and used for addresses without a port">Port</span><span><input v-model.number="draft.network.port" type="number" step="1" class="field" :aria-invalid="!!errors.port" /><small v-if="errors.port">{{ errors.port }}</small></span></label>
        <label class="row"><span title="In one room, the host included">Most players</span><span><input v-model.number="draft.network.maxPlayers" type="number" step="1" class="field" :aria-invalid="!!errors.maxPlayers" /><small v-if="errors.maxPlayers">{{ errors.maxPlayers }}</small></span></label>
        <label class="row"><span title="More is more exact and needs more data">Messages per second</span><span><input v-model.number="draft.network.sendRate" type="number" step="1" class="field" :aria-invalid="!!errors.sendRate" /><small v-if="errors.sendRate">{{ errors.sendRate }}</small></span></label>
        <label class="row"><span title="How far in the past others are shown at least. More is smoother on bad connections.">Smoothing (s)</span><span><input v-model.number="draft.network.interpolation" type="number" step="0.01" class="field" :aria-invalid="!!errors.interpolation" /><small v-if="errors.interpolation">{{ errors.interpolation }}</small></span></label>
        <label class="row"><span title="To one player at most">Data limit (KB/s)</span><span><input v-model.number="kilobytes" type="number" step="1" class="field" :aria-invalid="!!errors.maxBytes" /><small v-if="errors.maxBytes">{{ errors.maxBytes }}</small></span></label>
        <label v-if="draft.network.topology === 'server'" class="row"><span title="Off: only the server can create things during the game">Players may create</span><input v-model="draft.network.clientObjects" type="checkbox" /></label>
        <template v-else>
          <label class="row"><span title="Off: everything goes over the server, and players do not learn each other's internet address">Connect directly</span><input v-model="draft.network.direct" type="checkbox" /></label>
          <label v-if="draft.network.direct" class="row"><span>STUN and TURN servers</span><span><textarea class="field font-mono" rows="3" spellcheck="false" placeholder="stun:stun.example.com:3478" :value="iceText" :aria-invalid="!!errors.iceServers" @input="setIce(($event.target as HTMLTextAreaElement).value)" /><small v-if="errors.iceServers">{{ errors.iceServers }}</small><em>One per line. Direct connections over the internet need a STUN server, and behind some routers a TURN server; without them, players there talk over the game server. None is set by default, because such a server learns the internet address of every player. A TURN server with a login: turn:host:port|user|password. It is part of the game, so anyone can read it.</em></span></label>
        </template>
      </fieldset>

      <fieldset class="space-y-2"><legend class="mb-2 font-semibold text-neutral-200">Build</legend>
        <label class="row"><span title="Off: only assets reachable from the start scene are shipped.">Include all assets</span><input v-model="draft.build.includeAllAssets" type="checkbox" /></label>
        <label class="row"><span title="Larger textures, including those inside models, are scaled down in builds. GIFs, KTX2 images and environment maps keep their size. 0 keeps the original size.">Max texture size</span><span><input v-model.number="draft.build.maxTextureSize" type="number" step="1" class="field" :aria-invalid="!!errors.maxTextureSize" /><small v-if="errors.maxTextureSize">{{ errors.maxTextureSize }}</small></span></label>
        <div class="row"><span title="A square image, ideally a PNG of 256 px or more. Used for the Windows executable and the web page.">Game icon</span><AssetField name="Game icon" :model-value="draft.build.icon ?? ''" :types="['texture']" @update:model-value="setIcon" @reject="toast($event, 'warn')" /></div>
      </fieldset>
    </div>
  </form>
</template>

<style scoped>
.row { display: grid; grid-template-columns: 10rem 1fr; align-items: center; gap: 0.75rem; color: #a3a3a3; }
.row input[type="checkbox"] { justify-self: start; }
em { display: block; margin-top: 0.25rem; font-style: normal; font-size: 11px; color: #a3a3a3; }
small { display: block; margin-top: 0.125rem; color: #fca5a5; }
</style>
