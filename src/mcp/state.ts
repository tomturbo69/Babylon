/** What the editor knows about its MCP server, and the texts users copy to connect a client. */
import { reactive } from 'vue'
import { backend, errorMessage, type McpStatus } from '@/lib/backend'

export const mcp = reactive({ status: null as McpStatus | null, dialogOpen: false, busy: false, /** Why the last request to the server failed. */ failure: '' })

async function request(run: () => Promise<McpStatus>): Promise<boolean> {
  mcp.busy = true
  try { mcp.status = await run(); mcp.failure = ''; return true } catch (e) { mcp.failure = errorMessage(e); return false } finally { mcp.busy = false }
}
export const refreshMcp = (): Promise<boolean> => request(() => backend.mcpStatus())
export const configureMcp = (enabled: boolean, port: number): Promise<boolean> => request(() => backend.mcpConfigure(enabled, port))
export const newMcpToken = (): Promise<boolean> => request(() => backend.mcpNewToken())

export const SERVER_NAME = 'babylonunity'
/** null when valid. Ports below 1024 need administrator rights on most systems. */
export function portError(text: string): string | null {
  return /^\d{1,5}$/.test(text.trim()) && Number(text) >= 1024 && Number(text) <= 65535 ? null : 'Enter a whole number from 1024 to 65535'
}
/** Command line that registers the editor with Claude Code. */
export function claudeCodeCommand(exe: string): string {
  // Windows shells take a quoted path literally; elsewhere the shell's own special characters need escaping.
  const quoted = /^[A-Za-z]:[\\/]|^\\\\/.test(exe) ? exe : exe.replace(/(["\\$`])/g, '\\$1')
  return `claude mcp add ${SERVER_NAME} -- "${quoted}" --mcp-stdio`
}
/** Entry for claude_desktop_config.json. */
export function claudeDesktopConfig(exe: string): string {
  return JSON.stringify({ mcpServers: { [SERVER_NAME]: { command: exe, args: ['--mcp-stdio'] } } }, null, 2)
}
