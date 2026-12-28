import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const build = JSON.parse(process.env.LUMEN_BUILD || 'null')
export default defineConfig({
  define: { __LUMEN_BUILD__: JSON.stringify(build) },
  build: { outDir: build ? 'dist-' + (build.lab ? 'lab' : 'production') : 'dist' },
  // Only explicitly selected production desktops get the IPC calls and daily timer.
  resolve: { alias: build?.lab === false ? [] : [{
    find: /^\.\/(?:ui\/)?Updates$/,
    replacement: fileURLToPath(new URL('./src/ui/ManualUpdates.ts', import.meta.url)),
  }] },
  plugins: [react(), {
    name: 'desktop-identity',
    transformIndexHtml(html) {
      if (!build?.lab) return html
      return html.replaceAll('Lumen', build.productName)
        .replace('#15dfbb', build.colors[0]).replace('#168cf7', build.colors[1]).replace('#8c3ce7', build.colors[2])
    },
  }],
  server: { proxy: { '/api': process.env.LUMEN_API || 'http://127.0.0.1:8000' } },
})
