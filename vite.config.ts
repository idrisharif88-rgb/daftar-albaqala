/// <reference types="vitest" />

import legacy from '@vitejs/plugin-legacy'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { readFileSync } from 'node:fs'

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

// https://vitejs.dev/config/
export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  plugins: [
    react(),
    legacy(),
    contractorHtml(),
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
