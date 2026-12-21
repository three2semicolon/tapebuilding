import path from 'path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

// `vite dev` has no server to fill in TITLE, so read the repo's .env here
function devTitle(): Plugin {
  return {
    name: 'dev-title',
    apply: 'serve',
    transformIndexHtml: (page) => {
      const title = loadEnv('development', path.resolve(__dirname, '../../..'), 'TITLE').TITLE || 'the crate'
      const safe = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
      return page.replaceAll('the crate', () => safe)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), devTitle()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8000',
      '/files': 'http://localhost:8000',
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
})
