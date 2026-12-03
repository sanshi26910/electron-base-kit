import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['index.ts'],
  format: ['cjs'],
  target: 'node20',
  dts: true,
  clean: true,
  sourcemap: false,
  splitting: false,
})
