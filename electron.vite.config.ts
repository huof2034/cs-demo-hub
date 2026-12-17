import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

export default defineConfig({
  main: { plugins: [externalizeDepsPlugin()], build: { rollupOptions: { input: { index:resolve('src/main/index.ts'),mcp:resolve('src/main/mcp/server.ts') } } } },
  preload: { plugins: [externalizeDepsPlugin()], build: { rollupOptions: { input: resolve('src/preload/index.ts') } } },
  renderer: { root: 'src/renderer', plugins: [react(), { name: 'dev-refresh-csp', apply: 'serve', transformIndexHtml: html => html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'") }], build: { rollupOptions: { input: resolve('src/renderer/index.html') } } }
})
