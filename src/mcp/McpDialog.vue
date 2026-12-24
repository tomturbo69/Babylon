<script setup lang="ts">
/** Help > Connect Claude (MCP): switches the server on and off and shows how to connect a client. */
import { computed, nextTick, ref, watch } from 'vue'
import { toast } from '@/stores/ui'
import { claudeCodeCommand, claudeDesktopConfig, configureMcp, mcp, newMcpToken, portError, refreshMcp } from './state'

const element = ref<HTMLDialogElement>()
const port = ref('')
watch(() => mcp.dialogOpen, async open => {
  if (!open) return
  await refreshMcp()
  port.value = String(mcp.status?.port ?? '')
  await nextTick()
  element.value?.showModal()
})

const status = computed(() => mcp.status)
const invalid = computed(() => portError(port.value))
const portChanged = computed(() => !!status.value && !invalid.value && Number(port.value) !== status.value.port)
const command = computed(() => claudeCodeCommand(status.value?.exe ?? ''))
const config = computed(() => claudeDesktopConfig(status.value?.exe ?? ''))

async function setEnabled(enabled: boolean): Promise<void> {
  if (!status.value || invalid.value) return
  await configureMcp(enabled, Number(port.value))
}
async function applyPort(): Promise<void> {
  if (status.value && portChanged.value) await configureMcp(status.value.enabled, Number(port.value))
}
async function renewToken(): Promise<void> {
  if (await newMcpToken()) toast('New token made. Connected clients reconnect by themselves.')
}
async function copy(text: string, what: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast(`${what} copied`) } catch { toast(`${what} could not be copied. Select the text and copy it yourself.`, 'warn') }
}
</script>

<template>
  <dialog ref="element" class="w-full max-w-xl overflow-hidden rounded-lg border border-line bg-panel shadow-2xl" aria-labelledby="mcp-title" @close="mcp.dialogOpen = false" @click.self="element?.close()" @keydown.stop>
    <div v-if="mcp.dialogOpen">
      <h2 id="mcp-title" class="border-b border-line bg-header px-4 py-2.5 text-sm font-semibold text-white"><i class="fa-solid fa-plug mr-2 text-sky-400" aria-hidden="true" />Connect Claude (MCP)</h2>
      <div class="max-h-[70vh] space-y-4 overflow-y-auto p-4 text-neutral-300">
        <p>While this is on, Claude and other MCP clients on this computer can read and change the open project's files and scene, play it and build it. The server listens only on this computer and needs a secret token.</p>

        <p v-if="!status" role="alert" class="rounded border border-red-800 bg-red-950/50 px-3 py-2 text-red-200">The MCP server is not available: {{ mcp.failure || 'no answer from the editor' }}</p>
        <template v-else>
          <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
            <label class="flex items-center gap-2 font-semibold text-white">
              <input type="checkbox" role="switch" class="h-4 w-4 accent-sky-500" :checked="status.enabled" :disabled="mcp.busy || !!invalid" @change="setEnabled(($event.target as HTMLInputElement).checked)" />
              Allow MCP clients
            </label>
            <label class="flex items-center gap-2">Port
              <input v-model="port" type="text" inputmode="numeric" class="field !w-20" :aria-invalid="!!invalid" aria-describedby="mcp-port-error" @keydown.enter.prevent="applyPort" />
            </label>
            <button v-if="portChanged" type="button" class="btn" :disabled="mcp.busy" @click="applyPort">Use this port</button>
          </div>
          <p id="mcp-port-error" class="text-red-300" :class="{ hidden: !invalid }">{{ invalid }}</p>

          <p role="status" class="rounded border px-3 py-2" :class="status.error || mcp.failure ? 'border-red-800 bg-red-950/50 text-red-200' : status.running ? 'border-emerald-800 bg-emerald-950/40 text-emerald-200' : 'border-line bg-bg text-neutral-400'">
            <template v-if="mcp.failure">{{ mcp.failure }}</template>
            <template v-else-if="status.error">The server could not start: {{ status.error }}</template>
            <template v-else-if="status.running">Running at <span class="selectable font-mono">{{ status.url }}</span></template>
            <template v-else>Off</template>
          </p>

          <section aria-labelledby="mcp-code">
            <h3 id="mcp-code" class="mb-1 font-semibold text-white">Claude Code</h3>
            <p class="mb-1">Run this once in a terminal:</p>
            <div class="flex items-start gap-2">
              <pre class="selectable min-w-0 flex-1 overflow-x-auto rounded border border-line bg-input px-2 py-1.5 font-mono text-[11px] text-neutral-100">{{ command }}</pre>
              <button type="button" class="btn shrink-0" aria-label="Copy the Claude Code command" @click="copy(command, 'Command')"><i class="fa-regular fa-copy" aria-hidden="true" />Copy</button>
            </div>
          </section>
          <section aria-labelledby="mcp-desktop">
            <h3 id="mcp-desktop" class="mb-1 font-semibold text-white">Claude Desktop</h3>
            <p class="mb-1">Add this to <span class="font-mono">claude_desktop_config.json</span> (Settings &gt; Developer &gt; Edit Config), then restart Claude Desktop:</p>
            <div class="flex items-start gap-2">
              <pre class="selectable min-w-0 flex-1 overflow-x-auto rounded border border-line bg-input px-2 py-1.5 font-mono text-[11px] text-neutral-100">{{ config }}</pre>
              <button type="button" class="btn shrink-0" aria-label="Copy the Claude Desktop configuration" @click="copy(config, 'Configuration')"><i class="fa-regular fa-copy" aria-hidden="true" />Copy</button>
            </div>
          </section>
          <p class="text-neutral-400">Both start this editor's program as a small connector, which finds the running editor and its token by itself. The editor must be open with a project, and this switch on.</p>

          <div class="flex items-center gap-3 border-t border-line pt-3">
            <button type="button" class="btn" :disabled="mcp.busy" @click="renewToken">New token</button>
            <span class="text-neutral-400">Shuts out anything that learned the old token. The connectors above pick up the new one.</span>
          </div>
        </template>
      </div>
      <div class="flex justify-end border-t border-line px-4 py-2.5"><button type="button" class="btn" autofocus @click="element?.close()">Close</button></div>
    </div>
  </dialog>
</template>
