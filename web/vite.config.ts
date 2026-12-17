/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Dev server proxies the API to a locally running `ferrospot` binary.
export default defineConfig({
  plugins: [react()],
  server: {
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
      // Floors a little below the coverage of main when they were set
      // (docs/methodology.md, "Coverage"). Raise them as tests are added;
      // never lower them to make a PR pass.
      thresholds: {
        statements: 95,
        branches: 92,
        functions: 92,
        lines: 97,
      },
    },
  },
})
