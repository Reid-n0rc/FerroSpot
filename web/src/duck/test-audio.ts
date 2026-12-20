// Just enough of Web Audio, rendered offline, to hear what quack() builds in
// a unit test (jsdom has no audio). It follows the Web Audio spec for what
// the quack uses: AudioParam automation and modulation, oscillators with a
// normalised, band-limited PeriodicWave, band-pass biquads (Audio EQ
// Cookbook), buffer sources and gains. Nothing else.
import { vi } from 'vitest'

interface Event {
  t: number
  v: number
  kind: 'set' | 'linear' | 'exp'
}

class Param {
  readonly inputs: Node[] = []
  private readonly events: Event[] = []
  private readonly sampleRate: number
  value: number
  constructor(sampleRate: number, value: number) {
    this.sampleRate = sampleRate
    this.value = value
  }
  private add(e: Event) {
    this.events.push(e)
    this.events.sort((a, b) => a.t - b.t)
    return this
  }
  setValueAtTime(v: number, t: number) {
    return this.add({ t, v, kind: 'set' })
  }
  linearRampToValueAtTime(v: number, t: number) {
    return this.add({ t, v, kind: 'linear' })
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    return this.add({ t, v, kind: 'exp' })
  }
  /** The automated value at time `t`. */
  at(t: number): number {
    let prev = { t: 0, v: this.value }
    for (const e of this.events) {
      if (e.t <= t) {
        prev = e
        continue
      }
      const x = (t - prev.t) / (e.t - prev.t)
      if (e.kind === 'linear') return prev.v + (e.v - prev.v) * x
      if (e.kind === 'exp') return prev.v * (e.v / prev.v) ** x
      return prev.v
    }
    return prev.v
  }
  /** The value at sample `i`, plus every node connected to it. */
  read(i: number) {
    return this.inputs.reduce((sum, n) => sum + n.out(i), this.at(i / this.sampleRate))
  }
}

class Node {
  readonly inputs: Node[] = []
  private last = -1
  private value = 0
  protected readonly ctx: OfflineAudio
  constructor(ctx: OfflineAudio) {
    this.ctx = ctx
  }
  connect<T extends Node | Param>(next: T): T {
    next.inputs.push(this)
    return next
  }
  /** The node's output at sample `i`, computed once. */
  out(i: number) {
    if (i !== this.last) {
      this.last = i
      this.value = this.compute(i)
    }
    return this.value
  }
  protected input(i: number) {
    return this.inputs.reduce((sum, n) => sum + n.out(i), 0)
  }
  protected compute(i: number) {
    return this.input(i)
  }
}

class Scheduled extends Node {
  protected on = Infinity
  private off = Infinity
  start(t = 0) {
    this.on = t
  }
  stop(t: number) {
    this.off = t
  }
  protected playing(i: number) {
    const t = i / this.ctx.sampleRate
    return t >= this.on && t < this.off
  }
}

interface Wave {
  real: Float32Array
  imag: Float32Array
}

class Oscillator extends Scheduled {
  readonly frequency = new Param(this.ctx.sampleRate, 440)
  private wave: Wave | null = null
  private norm = 1
  private phase = 0
  setPeriodicWave(w: Wave) {
    this.wave = w
    // Normalised like a browser's: the full waveform peaks at 1.
    let peak = 0
    for (let p = 0; p < 1; p += 1 / 2048) peak = Math.max(peak, Math.abs(this.shape(p, 0)))
    this.norm = 1 / peak
  }
  private shape(p: number, f: number) {
    const w = this.wave
    if (!w) return Math.sin(2 * Math.PI * p)
    let v = 0
    // Band-limited: only partials below Nyquist.
    for (let k = 1; k < w.imag.length && k * f < this.ctx.sampleRate / 2; k++) {
      v += w.real[k]! * Math.cos(2 * Math.PI * k * p) + w.imag[k]! * Math.sin(2 * Math.PI * k * p)
    }
    return v
  }
  protected override compute(i: number) {
    if (!this.playing(i)) return 0
    const f = this.frequency.read(i)
    const v = this.shape(this.phase, f) * this.norm
    this.phase = (this.phase + f / this.ctx.sampleRate) % 1
    return v
  }
}

class Biquad extends Node {
  type: 'bandpass' | 'lowpass' = 'lowpass'
  readonly frequency = new Param(this.ctx.sampleRate, 350)
  readonly Q = new Param(this.ctx.sampleRate, 1)
  private x1 = 0
  private x2 = 0
  private y1 = 0
  private y2 = 0
  protected override compute(i: number) {
    const w0 = (2 * Math.PI * this.frequency.read(i)) / this.ctx.sampleRate
    const [cos, sin] = [Math.cos(w0), Math.sin(w0)]
    const q = this.Q.read(i)
    // Band-pass: Q is linear; low-pass: Q is in dB (the Web Audio spec).
    const band = this.type === 'bandpass'
    const alpha = band ? sin / (2 * q) : sin / (2 * 10 ** (q / 20))
    const [b0, b1, b2] = band ? [alpha, 0, -alpha] : [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]
    const x = this.input(i)
    const y = (b0 * x + b1 * this.x1 + b2 * this.x2 + 2 * cos * this.y1 - (1 - alpha) * this.y2) / (1 + alpha)
    ;[this.x2, this.x1, this.y2, this.y1] = [this.x1, x, this.y1, y]
    return y
  }
}

class Delay extends Node {
  readonly delayTime = new Param(this.ctx.sampleRate, 0)
  private readonly past: number[] = []
  protected override compute(i: number) {
    this.past[i] = this.input(i)
    return this.past[i - Math.round(this.delayTime.value * this.ctx.sampleRate)] ?? 0
  }
}

class Gain extends Node {
  readonly gain = new Param(this.ctx.sampleRate, 1)
  protected override compute(i: number) {
    return this.input(i) * this.gain.read(i)
  }
}

class BufferSource extends Scheduled {
  buffer: { getChannelData: (c: number) => Float32Array } | null = null
  readonly playbackRate = new Param(this.ctx.sampleRate, 1)
  protected override compute(i: number) {
    if (!this.playing(i)) return 0
    const at = Math.floor((i - Math.round(this.on * this.ctx.sampleRate)) * this.playbackRate.value)
    return this.buffer!.getChannelData(0)[at] ?? 0
  }
}

/** An OfflineAudioContext with one channel, in plain TypeScript. */
export class OfflineAudio {
  currentTime = 0
  readonly destination: Node = new Node(this)
  readonly sampleRate: number
  readonly length: number
  constructor(sampleRate: number, length: number) {
    this.sampleRate = sampleRate
    this.length = length
  }
  createOscillator() {
    return new Oscillator(this)
  }
  createPeriodicWave(real: Float32Array, imag: Float32Array): Wave {
    return { real, imag }
  }
  createBiquadFilter() {
    return new Biquad(this)
  }
  createDelay() {
    return new Delay(this)
  }
  createGain() {
    return new Gain(this)
  }
  createBufferSource() {
    return new BufferSource(this)
  }
  createBuffer(_channels: number, length: number) {
    const data = new Float32Array(length)
    return { getChannelData: () => data, duration: length / this.sampleRate }
  }
  /** Every sample of the destination. */
  render(): Float32Array {
    const out = new Float32Array(this.length)
    for (let i = 0; i < this.length; i++) out[i] = this.destination.out(i)
    return out
  }
}

/** A browser AudioContext for component tests: counts contexts, quacks
 * (each quack resumes the context once) and recordings played. It decodes
 * any bytes into a 0.36 s buffer, or fails like a browser given HTML when
 * `FakeAudio.decodes` is false. */
export class FakeAudio extends OfflineAudio {
  static made = 0
  static started: number[] = []
  static decodes = true
  /** The decoded recording's length, seconds. */
  static seconds = 0.36
  static played: { rate: number; at: number }[] = []
  override currentTime = 2
  resume = vi.fn(() => {
    FakeAudio.started.push(this.currentTime)
    return Promise.resolve()
  })
  /** What decodeAudioData made: the recording. */
  private recording: unknown = null
  decodeAudioData = vi.fn((_bytes: ArrayBuffer) => {
    if (!FakeAudio.decodes) return Promise.reject(new Error('EncodingError'))
    this.recording = this.createBuffer(1, Math.round(FakeAudio.seconds * this.sampleRate))
    return Promise.resolve(this.recording)
  })
  override createBufferSource() {
    const src = super.createBufferSource()
    const start = src.start.bind(src)
    src.start = (t = 0) => {
      if (src.buffer === this.recording) FakeAudio.played.push({ rate: src.playbackRate.value, at: t })
      start(t)
    }
    return src
  }
  constructor() {
    super(48_000, 0)
    FakeAudio.made++
  }
}
