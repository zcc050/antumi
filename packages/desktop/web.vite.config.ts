import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

// Builds Antumi's real renderer (packages/desktop/src/renderer) for the browser.
// Two adaptations: @antumi/protocol's coreUrl points at the gateway's /rpc, and window.antumi
// gets a browser shim (see packages/web/src/shim.ts).
export default defineConfig({
  root: path.resolve(here, '../web'),
  base: '/',
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^@antumi\/protocol$/, replacement: path.resolve(here, '../web/src/protocol-shim.ts') },
    ],
  },
  build: {
    outDir: path.resolve(here, '../web/dist'),
    emptyOutDir: true,
    target: 'es2022',
  },
})
