/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { catalogues, stripNotes } from './tools/i18n.ts'

// Dev server proxies the API to a locally running `ferrospot` binary. It
// listens on loopback only; run `ferrospot` with
// FSP_ALLOWED_HOSTS=localhost:5173,127.0.0.1:5173 (README, never `*`).
/**
 * One build for any base path (#205 part B, decision 84). With `base: './'`
 * the bundle finds its chunks, preloads and CSS assets relative to itself,
 * wherever it is served; `index.html` keeps root paths (`/assets/…`), as
 * with `base: '/'`, and the server moves them under the base path when there
 * is one (`rebase_html` in crates/ferrospot/src/app.rs).
 */
export function rootPathsInIndex(): Plugin {
  return {
    name: 'ferrospot-root-paths-in-index',
    transformIndexHtml: {
      order: 'post',
      handler: (html) => html.replace(/(\s(?:src|href)=")\.\//g, '$1/'),
    },
  }
}

export default defineConfig({
  base: './',
  // stripNotes: the catalogues' translator notes stay out of the bundle;
  // catalogues: the language list with coverage, and each translation as its
  // own chunk loaded on demand (docs/i18n.md).
  plugins: [stripNotes(), catalogues(), react(), rootPathsInIndex()],
  build: {
    // Leaflet's CSS names images (its layer switcher and default marker)
    // that the map never shows (#176: CSS pins): kept as files, which are
    // never fetched, instead of inlined into the map chunk's CSS.
    assetsInlineLimit: (file) => (file.includes('/node_modules/leaflet/') ? false : undefined),
  },
  server: {
    host: '127.0.0.1',
    proxy: { '/api': 'http://127.0.0.1:8080' },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/test-setup.ts'],
      reporter: ['text-summary', 'text', 'lcov'],
      reportsDirectory: './coverage',
      // Floors a little below the coverage when they were set (100 % on
      // every measure, December 2026; docs/methodology.md, "Coverage").
      // Never lower them to make a PR pass.
      thresholds: {
        statements: 98,
        branches: 96,
        functions: 98,
        lines: 98,
      },
    },
  },
})
