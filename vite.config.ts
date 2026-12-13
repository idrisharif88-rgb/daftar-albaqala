/// <reference types="vitest" />

import legacy from '@vitejs/plugin-legacy'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'

// The app version for the error log (src/lib/errorLog.ts), read from the Android build.
function appVersion(): string {
  try { return readFileSync('android/app/build.gradle', 'utf8').match(/versionName\s+"([^"]+)"/)![1] } catch { return 'dev' }
}

// index.html is the grocery build's. For the contractor build, swap what is
// painted before any script runs — the name, and the green app-icon placeholder
// (its scene opens on dark grey, so a green flash would come first).
function contractorHtml(): Plugin {
  return {
    name: 'contractor-html',
    transformIndexHtml(html) {
      if (process.env.VITE_FLAVOR !== 'contractor') return html
      return html
        .replaceAll('Shopbook | فَلْيَكْتُبْ', 'دفتر المقاول')
        .replaceAll('فَلْيَكْتُبْ', 'دفتر المقاول')
        .replace(/<div id="boot-splash"[\s\S]*?<\/svg>\s*<\/div>/,
          '<div id="boot-splash" style="position:fixed;inset:0;z-index:300000;background:#2B2B2B"></div>')
    },
  }
}

// The web version's service worker (scripts/sw.template.js): filled with this
// build's own files so the app opens offline on an iPhone. Legacy chunks are
// left out (every iPhone that can add to the home screen runs the modern ones),
// and so are big media files from public/.
function serviceWorker(): Plugin {
  const MAX = 1_000_000
  const publicFiles = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) return publicFiles(p)
    // Videos are skipped: Safari plays them with range requests a cache cannot answer.
    return statSync(p).size <= MAX && !p.endsWith('.mp4') ? ['/' + relative('public', p).split('\\').join('/')] : []
  })
  return {
    name: 'service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle)
        .filter((f) => !f.includes('-legacy') && !f.endsWith('.map') && f !== 'index.html')
        .map((f) => '/' + f)
      const files = [...new Set([...built, ...publicFiles('public')])].sort()
      const version = createHash('sha256').update(files.join('|')).digest('hex').slice(0, 12)
      const source = readFileSync('scripts/sw.template.js', 'utf8')
        .replace("'__VERSION__'", JSON.stringify(version))
        .replace('= __PRECACHE__;', `= ${JSON.stringify(files)};`)
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  plugins: [
    react(),
    legacy(),
    contractorHtml(),
    serviceWorker(),
  ],
  // jeep-sqlite is a Stencil component that lazy-loads its own chunks; Vite's
  // dep pre-bundler mangles them ("file does not exist in deps directory").
  // Excluding it lets the browser load it straight from node_modules.
  optimizeDeps: {
    exclude: ['jeep-sqlite'],
  },
  // Dev-only proxy: the app calls relative '/api/*' and Vite forwards it on, so
  // there's no CORS in development. On device builds the app uses VITE_API_BASE
  // (a full https URL) instead — see src/config.ts.
  //   target = the DROPLET (real server) — sync now reaches shopbook.shahed.uk.
  //   To go back to the local backend, set target to 'http://localhost:3002'.
  server: {
    proxy: {
      '/api': {
        target: 'https://shopbook.shahed.uk',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
    // App unit tests live under src/. The server has its own suite that runs on
    // the node:test runner against MySQL, so keep Vitest from collecting it.
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
  }
})
