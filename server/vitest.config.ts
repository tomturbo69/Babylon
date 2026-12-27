import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/** Apart from the other tests because these need the built server: `pnpm test:server`. */
export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  resolve: { alias: { '@studio/runtime': fileURLToPath(new URL('../packages/runtime/src', import.meta.url)) } },
  test: { include: ['server/*.test.ts'], testTimeout: 30_000, hookTimeout: 30_000 },
})
