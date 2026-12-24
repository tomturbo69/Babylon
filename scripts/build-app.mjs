// `pnpm app:build [tauri build options]`
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { releaseEnv } from './release-env.mjs'

const cli = createRequire(import.meta.url).resolve('@tauri-apps/cli/tauri.js')
try {
  execFileSync(process.execPath, [cli, 'build', ...process.argv.slice(2)], { stdio: 'inherit', env: releaseEnv() })
} catch (error) {
  process.exit(error.status ?? 1)
}
