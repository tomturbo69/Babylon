import { createServer, type RequestListener } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { RELAY_OVERHEAD, type Relay } from '@studio/runtime/net/relay'
import { WebSocketServer, type WebSocket } from 'ws'

export interface GateOptions {
  port: number; bind: string
  tls?: { cert: Buffer; key: Buffer }
  /** Told to somebody who opens the address in a browser. */ greeting: string
  /** Bytes per second from one connection on average, and at once. */ rate: number; burst: number
  /** Connections at most. */ most: number
  /** Seconds that somebody may take to enter a room, and to answer when asked for a sign of life. */ patience?: number
  joined?(room: string, id: number): void
  left?(room: string, id: number): void
}
export interface Gate { readonly port: number; readonly connections: number; close(): Promise<void> }

/** Lets the outside world into a relay. Rejects with a plain sentence if the port cannot be opened. */
export async function openGate(relay: Relay, o: GateOptions): Promise<Gate> {
  const patience = (o.patience ?? 30) * 1000
  const answer: RequestListener = (_, r) => { r.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(`${o.greeting}\n`) }
  const http = o.tls ? createSecureServer(o.tls, answer) : createServer(answer)
  // A little more than the relay takes, so that it can still say what is wrong. Compression would cost more time than it saves.
  const sockets = new WebSocketServer({ server: http, maxPayload: relay.limits.message + 1024, perMessageDeflate: false })
  const alive = new Map<WebSocket, number>()
  /** Who has not entered a room yet, the oldest first. */
  const outside = new Set<WebSocket>()

  sockets.on('error', () => { /* `http` reports it as well */ })
  sockets.on('connection', ws => {
    if (sockets.clients.size > o.most) {
      // Players enter a room at once. Whoever only occupies places makes room for them.
      const [idle] = outside
      if (!idle) { ws.on('error', () => {}); ws.close(1013, 'full'); return }
      outside.delete(idle)
      idle.terminate()
    }
    outside.add(ws)
    const bye = (code: string, message: string) => { ws.send(JSON.stringify({ t: 'error', code, message })); ws.close(4000, code) }
    let place: { room: string; id: number } | null = null, tokens = o.burst, seen = performance.now()
    alive.set(ws, seen)
    const end = relay.connect({
      send: data => {
        if (typeof data === 'string' && !place && data.startsWith('{"t":"welcome"')) {
          const { room, id } = JSON.parse(data) as { room: string; id: number }
          place = { room, id }
          clearTimeout(waiting)
          outside.delete(ws)
          o.joined?.(room, id)
        }
        ws.send(data)
      },
      close: (code, reason) => ws.close(code, reason),
      get buffered() { return ws.bufferedAmount },
    })
    // Whoever only wants to know which rooms there are does not take long.
    const waiting = setTimeout(() => bye('timeout', 'Nobody has entered a room'), patience)
    ws.on('message', (data: Buffer, binary) => {
      const now = performance.now(), all = binary && data[0] === 0 && data[1] === 0
      tokens = Math.min(o.burst, tokens + (now - seen) / 1000 * o.rate) - data.length - RELAY_OVERHEAD * (all ? alive.size : 1)
      seen = now
      alive.set(ws, now)
      if (tokens < 0) { bye('too-much', 'Too many messages'); return }
      // Not a Buffer, whose `slice` shares its memory instead of copying.
      end.receive(binary ? new Uint8Array(data.buffer, data.byteOffset, data.length) : data.toString())
    })
    ws.on('pong', () => { alive.set(ws, performance.now()) })
    ws.on('error', () => { /* `close` follows */ })
    ws.on('close', () => { clearTimeout(waiting); alive.delete(ws); outside.delete(ws); end.closed(); if (place) o.left?.(place.room, place.id) })
  })
  // Browsers answer by themselves, also in a tab in the background, where the timers of the game are held up.
  const pulse = setInterval(() => {
    const now = performance.now()
    for (const [ws, at] of alive) if (now - at > patience) ws.terminate(); else if (ws.readyState === ws.OPEN) ws.ping()
  }, patience / 3)

  try {
    await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen(o.port, o.bind, () => { http.off('error', reject); resolve() }) })
  } catch (e) {
    clearInterval(pulse)
    const { code, message } = e as NodeJS.ErrnoException
    throw new Error(code === 'EADDRINUSE' ? `Port ${o.port} is already in use. Choose another one with --port.` : code === 'EACCES' ? `Port ${o.port} may not be opened. Choose one above 1023 with --port.` : code === 'EADDRNOTAVAIL' ? `This computer does not have the address ${o.bind}.` : `Port ${o.port} cannot be opened: ${message}`)
  }
  http.on('error', () => { /* a single connection went wrong */ })
  return {
    port: (http.address() as AddressInfo).port,
    get connections() { return sockets.clients.size },
    close: () => new Promise(resolve => {
      clearInterval(pulse)
      for (const ws of sockets.clients) ws.close(1001, 'closed')
      const force = setTimeout(() => { for (const ws of sockets.clients) ws.terminate(); http.closeAllConnections() }, 1000)
      sockets.close()
      http.close(() => { clearTimeout(force); resolve() })
      http.closeIdleConnections()
    }),
  }
}
