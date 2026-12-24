import { beforeEach, expect, it, vi } from 'vitest'

const replies: unknown[][] = []
const gate = { hold: null as Promise<void> | null, failReply: false }
let listener: (call: { id: number; tool: string; args: Record<string, unknown> }) => void = () => {}
const status = { enabled: true, running: true, port: 39217, url: 'http://127.0.0.1:39217/mcp', token: 't', exe: 'C:\\Program Files\\Studio\\babylonunity-studio.exe', error: null }
const backend = {
  mcpReply: vi.fn(async (...reply: unknown[]) => { if (gate.failReply) throw new Error('nobody waits'); replies.push(reply) }),
  onMcpCall: vi.fn(async (cb: typeof listener) => { listener = cb; return () => { listener = () => {} } }),
  mcpStatus: vi.fn(async () => status), mcpConfigure: vi.fn(async (enabled: boolean, port: number) => ({ ...status, enabled, running: enabled, port })), mcpNewToken: vi.fn(async () => ({ ...status, token: 'new' })),
}
vi.mock('@/lib/backend', () => ({ backend, errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)) }))
const order: string[] = []
vi.mock('./tools', () => {
  class ToolError extends Error {}
  return {
    ToolError,
    runTool: async (tool: string, args: { wait?: boolean }) => {
      order.push(`start ${tool}`)
      if (args.wait) await gate.hold
      order.push(`end ${tool}`)
      if (tool === 'bad_args') throw new ToolError('name must be a string.')
      if (tool === 'crash') throw new TypeError('x is undefined')
      return tool === 'nothing' ? undefined : { tool }
    },
  }
})

const { enqueue, startMcpBridge } = await import('./bridge')
const s = await import('./state')
const u = await import('@/stores/ui')

beforeEach(() => { replies.length = 0; order.length = 0; gate.hold = null; gate.failReply = false; u.clearLogs(); vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}) })

it('answers every call, whatever happens in the tool', async () => {
  await enqueue({ id: 1, tool: 'get_scene', args: {} })
  await enqueue({ id: 2, tool: 'bad_args', args: {} })
  await enqueue({ id: 3, tool: 'crash', args: {} })
  await enqueue({ id: 4, tool: 'nothing', args: {} })
  expect(replies).toEqual([
    [1, true, { tool: 'get_scene' }], [2, false, undefined, 'name must be a string.'],
    [3, false, undefined, 'The editor failed while running crash: x is undefined'], [4, true, {}],
  ])
  expect(u.ui.logs.map(l => [l.level, l.message])).toEqual([['action', 'Claude: get_scene'], ['action', 'Claude: bad_args'], ['action', 'Claude: crash'], ['action', 'Claude: nothing']])
})
it('runs calls one at a time in the order they arrive', async () => {
  let release = () => {}
  gate.hold = new Promise(resolve => { release = resolve })
  const off = await startMcpBridge()
  listener({ id: 1, tool: 'slow', args: { wait: true } })
  listener({ id: 2, tool: 'fast', args: {} })
  await new Promise(resolve => setTimeout(resolve, 5))
  expect(order).toEqual(['start slow'])
  release()
  await enqueue({ id: 3, tool: 'last', args: {} })
  expect(order).toEqual(['start slow', 'end slow', 'start fast', 'end fast', 'start last', 'end last'])
  expect(replies.map(r => r[0])).toEqual([1, 2, 3])
  off()
})
it('keeps going when a reply cannot be delivered', async () => {
  gate.failReply = true
  await enqueue({ id: 1, tool: 'a', args: {} })
  gate.failReply = false
  await enqueue({ id: 2, tool: 'b', args: {} })
  expect(replies).toEqual([[2, true, { tool: 'b' }]])
})

it('loads and changes the server status', async () => {
  expect(await s.refreshMcp()).toBe(true)
  expect(s.mcp.status).toEqual(status)
  await s.configureMcp(false, 40000)
  expect(s.mcp.status).toMatchObject({ enabled: false, running: false, port: 40000 })
  await s.newMcpToken()
  expect(s.mcp.status!.token).toBe('new')
  backend.mcpStatus.mockRejectedValueOnce(new Error('unknown command mcp_status'))
  expect(await s.refreshMcp()).toBe(false)
  expect(s.mcp.failure).toBe('unknown command mcp_status')
  expect(s.mcp.busy).toBe(false)
})
it('validates ports', () => {
  for (const ok of ['1024', '39217', '65535', ' 8080 ']) expect(s.portError(ok), ok).toBeNull()
  for (const bad of ['', '80', '1023', '65536', '12.5', '1e4', '-1', 'abc', '0x1F90']) expect(s.portError(bad), bad).toBe('Enter a whole number from 1024 to 65535')
})
it('writes snippets that survive spaces and backslashes', () => {
  const windows = 'C:\\Program Files\\BabylonUnity Studio\\babylonunity-studio.exe'
  expect(s.claudeCodeCommand(windows)).toBe('claude mcp add babylonunity -- "C:\\Program Files\\BabylonUnity Studio\\babylonunity-studio.exe" --mcp-stdio')
  expect(s.claudeCodeCommand('/opt/My "Studio"/$bin/studio')).toBe('claude mcp add babylonunity -- "/opt/My \\"Studio\\"/\\$bin/studio" --mcp-stdio')
  const config = s.claudeDesktopConfig(windows)
  expect(config).toContain('"command": "C:\\\\Program Files\\\\BabylonUnity Studio\\\\babylonunity-studio.exe"')
  expect(JSON.parse(config)).toEqual({ mcpServers: { babylonunity: { command: windows, args: ['--mcp-stdio'] } } })
})
