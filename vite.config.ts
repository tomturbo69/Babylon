import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: { alias: { '@studio/runtime': fileURLToPath(new URL('./packages/runtime/src', import.meta.url)), '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  clearScreen: false,
  server: { port: 5183, strictPort: true, host: '127.0.0.1', watch: { ignored: ['**/src-tauri/**', '**/crates/**', '**/target/**'] } },
  build: { target: 'esnext', chunkSizeWarningLimit: 8000 },
  optimizeDeps: { exclude: ['@babylonjs/havok'] },
})
