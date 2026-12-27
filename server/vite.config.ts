import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url))

/** The dedicated server as one file that needs nothing but Node.js, with the WebAssembly files beside it. */
export default defineConfig({
  root: path('.'),
  // Addresses of files beside the program.
  experimental: { renderBuiltUrl: file => ({ runtime: `new URL(${JSON.stringify(file)}, import.meta.url).href` }) },
  resolve: { alias: { '@studio/runtime': path('../packages/runtime/src') } },
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: 'main.ts', ssrEmitAssets: true, outDir: path('../dist-player/server'), emptyOutDir: true, target: 'node20', minify: true, assetsInlineLimit: 0, assetsDir: '', chunkSizeWarningLimit: 20000, reportCompressedSize: false,
    rolldownOptions: { output: { entryFileNames: 'server.mjs', assetFileNames: '[name][extname]', codeSplitting: false } },
  },
})
