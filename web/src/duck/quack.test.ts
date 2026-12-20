import { afterEach, describe, expect, it, vi } from 'vitest'
import { audioCtor, quack, QUACK, resetQuack, voice } from './quack.ts'
import { FakeAudio, OfflineAudio } from './test-audio.ts'

afterEach(() => {
  resetQuack()
  FakeAudio.made = 0
  FakeAudio.started = []
  vi.unstubAllGlobals()
})

const RATE = 48_000

/** A repeatable random sequence (mulberry32). */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** One quack, rendered offline. */
function render(random: () => number) {
  const c = new OfflineAudio(RATE, RATE / 2)
  voice(c as unknown as BaseAudioContext, c.destination as unknown as AudioNode, 0, random)
  return c.render()
}

/** Power spectrum (radix-2 FFT, zero-padded), bin width RATE / n. */
function spectrum(x: Float32Array) {
  const n = 1 << Math.ceil(Math.log2(x.length))
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  re.set(x)
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j]!, re[i]!]
      ;[im[i], im[j]] = [im[j]!, im[i]!]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const [c, s] = [Math.cos(a * k), Math.sin(a * k)]
        const [p, q] = [i + k, i + k + len / 2]
        const tr = re[q]! * c - im[q]! * s
        const ti = re[q]! * s + im[q]! * c
        ;[re[q], im[q]] = [re[p]! - tr, im[p]! - ti]
        ;[re[p], im[p]] = [re[p]! + tr, im[p]! + ti]
      }
    }
  }
  const power = Array.from({ length: n / 2 }, (_, k) => re[k]! ** 2 + im[k]! ** 2)
  return { power, hz: RATE / n }
}

/** Fundamental per 20 ms frame (autocorrelation, 180-450 Hz), where it's loud. */
function pitches(x: Float32Array) {
  const frame = 1024
  const rms: number[] = []
  for (let s = 0; s + frame <= x.length; s += frame / 2) {
    rms.push(Math.sqrt(x.subarray(s, s + frame).reduce((a, v) => a + v * v, 0) / frame))
  }
  const loud = Math.max(...rms) * 0.3
  const out: number[] = []
  rms.forEach((r, f) => {
    if (r < loud) return
    const w = x.subarray((f * frame) / 2, (f * frame) / 2 + frame)
    let best = 0
    let lag = 0
    for (let l = Math.floor(RATE / 450); l <= Math.ceil(RATE / 180); l++) {
      let sum = 0
      for (let i = 0; i + l < frame; i++) sum += w[i]! * w[i + l]!
      if (sum > best) [best, lag] = [sum, l]
    }
    out.push(RATE / lag)
  })
  return out
}

function measure(x: Float32Array) {
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
  const heard = (v: number) => Math.abs(v) > peak * 0.01
  const duration = (x.findLastIndex(heard) - x.findIndex(heard)) / RATE
  const { power, hz } = spectrum(x)
  const total = power.reduce((a, p) => a + p, 0)
  const centroid = power.reduce((a, p, k) => a + p * k * hz, 0) / total
  const band = (lo: number, hi: number) => power.reduce((a, p, k) => (k * hz >= lo && k * hz < hi ? a + p : a), 0) / total
  const f0 = pitches(x)
  return {
    peak,
    duration,
    centroid,
    formant1: band(1000, 1300),
    formant2: band(2200, 2800),
    pitchSpread: Math.max(...f0) / Math.min(...f0) - 1,
    f0: f0.reduce((a, f) => a + f, 0) / f0.length,
  }
}

describe('the quack sounds like a duck, not a mew (#369)', () => {
  // Several random variations, each rendered offline.
  it.each([1, 2, 3, 4, 5])('variation %i', (seed) => {
    const m = measure(render(seeded(seed)))
    console.info(`quack ${seed}`, JSON.stringify(m, (_, v: unknown) => (typeof v === 'number' ? +v.toFixed(3) : v)))
    // Nasal and bright: the energy sits in the formants, not the fundamental.
    expect(m.centroid).toBeGreaterThan(900)
    expect(m.centroid).toBeLessThan(2500)
    expect(m.formant1).toBeGreaterThan(0.15)
    expect(m.formant2).toBeGreaterThan(0.05)
    // A low, nearly flat fundamental: no glide.
    expect(m.f0).toBeGreaterThan(250)
    expect(m.f0).toBeLessThan(350)
    expect(m.pitchSpread).toBeLessThan(0.2)
    // Short, modest and never clipping.
    expect(m.duration).toBeGreaterThan(0.25)
    expect(m.duration).toBeLessThan(0.45)
    expect(m.peak).toBeGreaterThan(0.2)
    expect(m.peak).toBeLessThanOrEqual(0.32)
  })

  it('has a two-part qua-ack envelope with a dip after the onset', () => {
    const x = render(seeded(7))
    const level = (from: number, to: number) =>
      x.subarray(from * RATE, to * RATE).reduce((m, v) => Math.max(m, Math.abs(v)), 0)
    const onset = level(0, 0.04)
    const dip = level(0.07, 0.085)
    const body = level(0.11, 0.2)
    expect(dip).toBeLessThan(onset * 0.8)
    expect(dip).toBeLessThan(body * 0.8)
  })
})

describe('quack', () => {
  it('plays on one shared context', () => {
    const make = FakeAudio as unknown as new () => AudioContext
    expect(quack(make)).toBe(true)
    expect(quack(make)).toBe(true)
    expect(FakeAudio.made).toBe(1)
    expect(FakeAudio.started).toEqual([2, 2])
  })

  it('now and then quacks twice', () => {
    const make = FakeAudio as unknown as new () => AudioContext
    const rolls = [0.5, 0.5, 0.5, QUACK.double - 0.01]
    let i = 0
    expect(quack(make, () => rolls[i++] ?? 0.5)).toBe(true)
    // The last roll chose a second voice, which rolls again.
    expect(i).toBeGreaterThan(rolls.length)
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
