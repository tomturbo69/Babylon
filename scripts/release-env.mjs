// Environment for release builds: keeps this machine's folders, and with them the user name, out of shipped binaries.
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SEPARATOR = '\x1f' // cargo's own, so paths may contain spaces

export function releaseEnv(env = process.env) {
  const given = env.CARGO_ENCODED_RUSTFLAGS?.split(SEPARATOR) ?? env.RUSTFLAGS?.split(' ') ?? []
  // The last matching prefix wins, so the more specific one comes last.
  const flags = [`--remap-path-prefix=${homedir()}=/home`, `--remap-path-prefix=${root}=/studio`]
  if (process.platform === 'win32') flags.push('-Clink-arg=/PDBALTPATH:%_PDB%') // file name only
  const all = [...given.filter(f => f && !flags.includes(f)), ...flags]
  const out = { ...env, CARGO_ENCODED_RUSTFLAGS: all.join(SEPARATOR) }
  // C code in dependencies (TLS) puts __FILE__ into its error messages. CFLAGS can't carry a path with spaces.
  const trim = `/d1trimfile:${homedir()}\\`
  if (process.platform === 'win32' && !/\s/.test(trim) && !env.CFLAGS?.includes(trim)) out.CFLAGS = [env.CFLAGS, trim].filter(Boolean).join(' ')
  return out
}
