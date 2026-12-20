import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { audioCtor, prefetchQuack, quack, QUACK, resetQuack, voice } from './quack.ts'
import { FakeAudio, OfflineAudio } from './test-audio.ts'

const SAVED = { ...QUACK }
const fetched = vi.fn(async (_url: string) => new Response(new Uint8Array([1, 2, 3])))

beforeEach(() => {
  vi.stubGlobal('fetch', fetched)
})

afterEach(() => {
  resetQuack()
  Object.assign(QUACK, SAVED)
  FakeAudio.made = 0
  FakeAudio.started = []
  FakeAudio.played = []
  FakeAudio.decodes = true
  fetched.mockClear()
  vi.unstubAllGlobals()
})

/** Let the fetch and decode promises settle. */
const settle = () => new Promise((r) => setTimeout(r, 0))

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

/** Cycle-to-cycle jitter: the period found about once a cycle (short-window
 * autocorrelation, interpolated), then the mean change between neighbours
 * over the mean period, where the quack is loud. */
function jitter(x: Float32Array) {
  const [lo, hi, w] = [Math.floor(RATE / 450), Math.ceil(RATE / 180), 320]
  const loud = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) * 0.3
  const periods: number[] = []
  for (let s = 0; s + w + hi < x.length; s += 160) {
    if (x.subarray(s, s + w).every((v) => Math.abs(v) < loud)) continue
    const r = (l: number) => {
      let sum = 0
      for (let i = s; i < s + w; i++) sum += x[i]! * x[i + l]!
      return sum
    }
    let lag = lo
    for (let l = lo; l <= hi; l++) if (r(l) > r(lag)) lag = l
    const [a, b, c] = [r(lag - 1), r(lag), r(lag + 1)]
    periods.push(lag + (a - c) / (2 * (a - 2 * b + c)))
  }
  const steps = periods.slice(1).map((p, i) => Math.abs(p - periods[i]!))
  return steps.reduce((a, d) => a + d, 0) / steps.length / (periods.reduce((a, p) => a + p, 0) / periods.length)
}

const energy = (x: Float32Array) => x.reduce((a, v) => a + v * v, 0)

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

describe('the quack sounds natural, not robotic (#369)', () => {
  it('is not perfectly periodic: cycle-to-cycle jitter over 0.5 %', () => {
    const natural = jitter(render(seeded(11)))
    // The same quack held perfectly steady, to show the measure works.
    Object.assign(QUACK, { jitter: 0, shimmer: 0, breath: 0 })
    const steady = jitter(render(seeded(11)))
    console.info('jitter', { natural: +natural.toFixed(4), steady: +steady.toFixed(4) })
    expect(natural).toBeGreaterThan(0.005)
    expect(steady).toBeLessThan(0.005)
  })

  it('breathes 12-18 dB under the voice', () => {
    Object.assign(QUACK, { voice: 0 })
    const breath = energy(render(seeded(3)))
    Object.assign(QUACK, { voice: SAVED.voice, breath: 0 })
    const voiced = energy(render(seeded(3)))
    const db = 10 * Math.log10(breath / voiced)
    console.info('breath dB', +db.toFixed(1))
    expect(db).toBeGreaterThan(-18)
    expect(db).toBeLessThan(-12)
  })
})

describe('the recorded quack (CC0, web/src/about/components.ts)', () => {
  const make = FakeAudio as unknown as new () => AudioContext

  it('is fetched once, only when asked (the duck appears), never on import', async () => {
    expect(fetched).not.toHaveBeenCalled()
    await prefetchQuack()
    await prefetchQuack()
    expect(fetched).toHaveBeenCalledTimes(1)
    expect(String(fetched.mock.calls[0]![0])).toMatch(/quack.*\.mp3/)
  })

  it('plays from a click at a random rate of 0.92-1.08', async () => {
    expect(quack(make, () => 0.99)).toBe(true)
    await settle()
    expect(FakeAudio.played).toHaveLength(1)
    expect(FakeAudio.played[0]!.rate).toBeGreaterThanOrEqual(0.92)
    expect(FakeAudio.played[0]!.rate).toBeLessThanOrEqual(1.08)
    // Decoded once, on the shared context.
    quack(make, () => 0.99)
    await settle()
    expect(FakeAudio.played).toHaveLength(2)
  })

  it('now and then plays the descending series, each lower', async () => {
    const rolls = [0, 0.9, 0.5, 0.5]
    let i = 0
    quack(make, () => rolls[i++] ?? 0.5)
    await settle()
    const rates = FakeAudio.played.map((p) => p.rate)
    expect(rates).toHaveLength(3)
    expect(rates[1]!).toBeLessThan(rates[0]!)
    expect(rates[2]!).toBeLessThan(rates[1]!)
    expect(FakeAudio.played[1]!.at).toBeGreaterThan(FakeAudio.played[0]!.at)
  })

  it('tells how long it plays: the recording over its playback rate (#372)', async () => {
    const played = vi.fn()
    quack(make, () => 0.99, played)
    await settle()
    // One quack at 0.92 + 0.99 × 0.16 = 1.0784, after a 10 ms lead.
    expect(played).toHaveBeenCalledTimes(1)
    expect(played.mock.calls[0]![0].count).toBe(1)
    expect(played.mock.calls[0]![0].seconds).toBeCloseTo(0.01 + 0.36 / 1.0784, 4)
  })

  it('tells how long a series plays, up to the end of its last quack (#372)', async () => {
    const rolls = [0, 0.9, 0.5, 0.5]
    let i = 0
    const played = vi.fn()
    quack(make, () => rolls[i++] ?? 0.5, played)
    await settle()
    // Three quacks at rates 1, 0.95 and 0.9025, 60 ms apart.
    const seconds = 0.01 + 0.36 / 1 + 0.06 + 0.36 / 0.95 + 0.06 + 0.36 / 0.9025
    expect(played).toHaveBeenCalledWith({ seconds: expect.closeTo(seconds, 4), count: 3 })
  })

  it.each([
    ['the fetch fails', () => fetched.mockRejectedValueOnce(new Error('offline'))],
    ['the server answers an error', () => fetched.mockResolvedValueOnce(new Response('', { status: 404 }))],
    ['the bytes are not audio (a deploy answered HTML)', () => (FakeAudio.decodes = false)],
  ])('falls back to the synthesis when %s', async (_why, fail) => {
    fail()
    const synth = vi.spyOn(FakeAudio.prototype, 'createOscillator')
    expect(quack(make, () => 0.99)).toBe(true)
    await settle()
    expect(FakeAudio.played).toHaveLength(0)
    expect(synth).toHaveBeenCalled()
  })

  it('stays silent when even playing fails', async () => {
    const failing = class extends FakeAudio {
      override createBufferSource(): never {
        throw new Error('gone')
      }
    } as unknown as new () => AudioContext
    expect(quack(failing)).toBe(true)
    await settle()
  })

  it('is served from /assets/, which the demo revalidates instead of pinning (#364)', () => {
    const headers = readFileSync('demo/_headers', 'utf8')
    const rule = headers.slice(headers.indexOf('/assets/*'))
    expect(rule).toMatch(/Cache-Control: public, max-age=0, must-revalidate/)
    expect(rule).not.toMatch(/immutable/)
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

  it('synthesises the series too, each quack quieter', async () => {
    FakeAudio.decodes = false
    const voices = vi.spyOn(FakeAudio.prototype, 'createPeriodicWave')
    const rolls = [0, 0.1]
    let i = 0
    const played = vi.fn()
    quack(FakeAudio as unknown as new () => AudioContext, () => rolls[i++] ?? 0.5, played)
    await settle()
    expect(voices).toHaveBeenCalledTimes(2)
    // Its length too: two synthesised quacks of 0.29-0.35 s, 60 ms apart (#372).
    const { seconds, count } = played.mock.calls[0]![0]
    expect(count).toBe(2)
    expect(seconds).toBeGreaterThan(0.01 + 2 * 0.288 + 0.06 - 0.001)
    expect(seconds).toBeLessThan(0.01 + 2 * 0.352 + 0.06 + 0.001)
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
