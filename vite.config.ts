import { defineConfig } from 'vite'

export default defineConfig({
  root: 'client',
  server: { fs: { allow: ['.', '../node_modules', '../shared'] } },
  build: { outDir: '../dist', emptyOutDir: true }
})
