import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { clearQueries } from './query.ts'

afterEach(() => {
  cleanup()
  // The REST cache outlives a page (query.ts): start each test without it.
  clearQueries()
})
