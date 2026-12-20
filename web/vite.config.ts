/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { catalogues, stripNotes } from './tools/i18n.ts'

// Dev server proxies the API to a locally running `ferrospot` binary. It
// listens on loopback only; run `ferrospot` with
// FSP_ALLOWED_HOSTS=localhost:5173,127.0.0.1:5173 (README, never `*`).
export default defineConfig({
  // stripNotes: the catalogues' translator notes stay out of the bundle;
  // catalogues: the language list with coverage, and each translation as its
  // own chunk loaded on demand (docs/i18n.md).
  plugins: [stripNotes(), catalogues(), react()],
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
