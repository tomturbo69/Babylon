import { mergeConfig, defineConfig } from 'vitest/config'
import base from './vite.config'
export default mergeConfig(base, defineConfig({ test: { include: ['tests/**/*.test.ts', 'packages/**/*.test.ts', 'src/**/*.test.ts'] } }))
