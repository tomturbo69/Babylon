/** Answers the tool calls that the Rust MCP server passes to the editor window. */
import { backend, errorMessage, type McpCall } from '@/lib/backend'
import { log } from '@/stores/ui'
import { refreshMcp } from './state'
import { runTool, ToolError } from './tools'

/** Calls run one after the other, in the order they arrive: each must see the result of the one before. */
let queue: Promise<void> = Promise.resolve()

export async function answer(call: McpCall): Promise<void> {
  log('action', `Claude: ${call.tool}`)
  let reply: [ok: boolean, result?: unknown, error?: string]
  try {
    reply = [true, (await runTool(call.tool, call.args)) ?? {}]
  } catch (e) {
    if (!(e instanceof ToolError)) console.error(`MCP tool ${call.tool}`, e)
    reply = [false, undefined, e instanceof ToolError ? e.message : `The editor failed while running ${call.tool}: ${errorMessage(e)}`]
  }
  // If Rust no longer waits for the answer there is nobody to tell.
  try { await backend.mcpReply(call.id, ...reply) } catch (e) { console.warn(`Answering MCP call ${call.id} failed`, e) }
}
export function enqueue(call: McpCall): Promise<void> {
  return (queue = queue.then(() => answer(call)))
}

/** Starts listening. Resolves to a function that stops it. */
export async function startMcpBridge(): Promise<() => void> {
  const off = await backend.onMcpCall(call => void enqueue(call))
  void refreshMcp()
  return off
}
