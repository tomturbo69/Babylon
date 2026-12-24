import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url))
export type Variant = 'lean' | 'full'

/** One player variant. `pnpm build:player` (build.mjs) builds both; STUDIO_VARIANT selects one for `vite build` alone. */
export const playerConfig = (variant: Variant) => defineConfig({
  root: path('.'),
  // Relative URLs, so a build runs from any subpath.
  base: './',
  resolve: { alias: { '@studio/runtime': path('../packages/runtime/src') } },
  plugins: [{ name: 'studio-entry', transformIndexHtml: { order: 'pre', handler: html => html.replace('%ENTRY%', `main-${variant}.ts`) } }],
  build: {
    outDir: path(`../dist-player/${variant}`),
    emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 10000, reportCompressedSize: false,
  },
})
export default playerConfig((process.env.STUDIO_VARIANT as Variant | undefined) ?? 'lean')
