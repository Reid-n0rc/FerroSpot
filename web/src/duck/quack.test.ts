import { afterEach, describe, expect, it, vi } from 'vitest'
import { audioCtor, quack, resetQuack } from './quack.ts'
import { FakeAudio } from './test-audio.ts'

afterEach(() => {
  resetQuack()
  FakeAudio.made = 0
  FakeAudio.started = []
  vi.unstubAllGlobals()
})

describe('quack', () => {
  it('plays a short note on one shared context', () => {
    const make = FakeAudio as unknown as new () => AudioContext
    expect(quack(make)).toBe(true)
    expect(quack(make)).toBe(true)
    expect(FakeAudio.made).toBe(1)
    expect(FakeAudio.started).toEqual([2, 2])
  })

  it('ignores a context that refuses to resume', async () => {
    const refusing = class extends FakeAudio {
      override resume = vi.fn(() => Promise.reject(new Error('not allowed')))
    } as unknown as new () => AudioContext
    expect(quack(refusing)).toBe(true)
    await Promise.resolve()
  })

  it('stays silent without Web Audio or when it fails', () => {
    expect(quack(undefined)).toBe(false)
    const broken = class {
      constructor() {
        throw new Error('no audio device')
      }
    } as unknown as new () => AudioContext
    expect(quack(broken)).toBe(false)
  })

  it('finds the browser context, prefixed or not', () => {
    vi.stubGlobal('AudioContext', undefined)
    vi.stubGlobal('webkitAudioContext', FakeAudio)
    expect(audioCtor()).toBe(FakeAudio)
    vi.stubGlobal('AudioContext', Array)
    expect(audioCtor()).toBe(Array)
    expect(quack()).toBe(false)
  })
})
