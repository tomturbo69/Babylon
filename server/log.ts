/** Date and time as the clock on this computer shows them. */
const localTime = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ')

export type Log = (level: 'info' | 'warn' | 'error', message: string) => void

/** The same line again within this many milliseconds is only counted: a script or a player must not be able to fill the disk. */
const QUIET = 10_000
/** Different lines per second at most. */
const MOST = 50

export function createLog(write: (level: 'info' | 'warn' | 'error', line: string) => void = (level, line) => { (level === 'info' ? process.stdout : process.stderr).write(`${line}\n`) }, now: () => number = Date.now): Log {
  const said = new Map<string, { at: number; more: number }>()
  let second = 0, lines = 0
  return (level, message) => {
    // Names of players end up here; they must not be able to forge lines or steer the terminal.
    const text = message.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, ' ').replace(/\n/g, '\n    ').slice(0, 4000), at = now(), key = `${level}${text}`, last = said.get(key)
    if (level !== 'info' && last && at - last.at < QUIET) { last.more++; return }
    if (Math.floor(at / 1000) !== second) { second = Math.floor(at / 1000); lines = 0 }
    if (++lines > MOST) { if (lines === MOST + 1) write('warn', 'Too many messages; some are left out.'); return }
    if (said.size > 500) said.clear()
    if (level !== 'info') said.set(key, { at, more: 0 })
    write(level, `${localTime(at)} ${level === 'info' ? '' : `${level.toUpperCase()} `}${text}${last?.more ? ` (and ${last.more} more times before)` : ''}`)
  }
}
