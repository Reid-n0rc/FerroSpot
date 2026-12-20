import { vi } from 'vitest'

/** Just enough of Web Audio to follow what quack() builds. */
export class FakeAudio {
  static made = 0
  static started: number[] = []
  currentTime = 2
  destination = { node: 'out' }
  resume = vi.fn(() => Promise.resolve())
  constructor() {
    FakeAudio.made++
  }
  private param = () => ({ value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() })
  private node<T extends object>(extra: T) {
    const n = { ...extra, connect: (next: unknown) => next }
    return n
  }
  createOscillator() {
    return this.node({
      type: '',
      frequency: this.param(),
      start: (t: number) => FakeAudio.started.push(t),
      stop: vi.fn(),
    })
  }
  createBiquadFilter() {
    return this.node({ type: '', Q: this.param(), frequency: this.param() })
  }
  createGain() {
    return this.node({ gain: this.param() })
  }
}
