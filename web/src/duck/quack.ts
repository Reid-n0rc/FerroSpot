// The duck's quack (docs/ux.md "Easter eggs", #369). A short CC0 recording
// of a mallard hen (quack.mp3; its source and licence are on the Attributions page,
// web/src/about/components.ts, and in docs/ux.md) is fetched the
// first time the duck appears, never at page load, decoded on the shared
// AudioContext at the first click and played with a little variety. When
// the recording can't be fetched or decoded, a synthesised quack plays
// instead (Web Audio, no file). Only ever from a click, so the browser's
// autoplay rules allow it; anything that goes wrong stays silent.
import SAMPLE_URL from './quack.mp3?no-inline'

type AudioCtor = new () => AudioContext

/** How it sounds; plain numbers so the offline tests can take parts out. */
export const QUACK = {
  /** Fundamental, Hz (±2.5 % per quack). */
  pitch: 300,
  /** Seconds (±10 % per quack). */
  length: 0.32,
  /** Envelope peak; the output peaks near 0.27. */
  level: 0.7,
  /** The voiced buzz, and the breathy noise through the same formants. */
  voice: 1,
  breath: 0.13,
  /** Cycle-to-cycle pitch jitter and amplitude shimmer, as fractions. */
  jitter: 0.03,
  shimmer: 0.15,
  /** The recording's level and its random playback rate range. */
  sample: 0.4,
  rate: [0.92, 1.08] as const,
  /** How often a click plays the mallard's 2-3 quack descending series. */
  series: 0.2,
}

let ctx: AudioContext | undefined
let bytes: Promise<ArrayBuffer | null> | undefined
let decoded: Promise<AudioBuffer | null> | undefined

/** The browser's AudioContext, if it has one. */
export function audioCtor(): AudioCtor | undefined {
  const w = globalThis as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor }
  return w.AudioContext ?? w.webkitAudioContext
}

/** Forget the shared context and the recording (tests). */
export function resetQuack() {
  ctx = undefined
  bytes = undefined
  decoded = undefined
}

/** Fetch the recording once (when the duck first appears); null when it can't. */
export function prefetchQuack(): Promise<ArrayBuffer | null> {
  bytes ??= (async () => {
    try {
      const r = await fetch(SAMPLE_URL)
      return r.ok ? await r.arrayBuffer() : null
    } catch {
      return null
    }
  })()
  return bytes
}

/** The recording, decoded once on `c`; null when it isn't usable (a deploy
 * answered HTML for it, the browser can't decode MP3). */
function recording(c: BaseAudioContext): Promise<AudioBuffer | null> {
  decoded ??= prefetchQuack()
    .then((b) => (b ? c.decodeAudioData(b) : null))
    .catch(() => null)
  return decoded
}

/** Smoothed noise in -1..1: a new random target every `step` seconds,
 * joined by straight lines, `seconds` long. */
function wander(c: BaseAudioContext, seconds: number, step: number, random: () => number) {
  const n = Math.round(c.sampleRate * seconds)
  const buffer = c.createBuffer(1, n, c.sampleRate)
  const data = buffer.getChannelData(0)
  const per = Math.max(1, Math.round(c.sampleRate * step))
  let from = random() * 2 - 1
  let to = random() * 2 - 1
  for (let i = 0; i < n; i++) {
    if (i % per === 0 && i > 0) [from, to] = [to, random() * 2 - 1]
    data[i] = from + ((to - from) * (i % per)) / per
  }
  const src = c.createBufferSource()
  src.buffer = buffer
  return src
}

function filter(c: BaseAudioContext, type: BiquadFilterType, frequency: number, q: number) {
  const f = c.createBiquadFilter()
  f.type = type
  f.frequency.value = frequency
  f.Q.value = q
  return f
}

function gain(c: BaseAudioContext, value: number) {
  const g = c.createGain()
  g.gain.value = value
  return g
}

/** The reed's buzz: every harmonic, falling off slower than a sawtooth's. */
function buzz(c: BaseAudioContext) {
  const real = new Float32Array(40)
  const imag = new Float32Array(40)
  for (let k = 1; k < 40; k++) imag[k] = 1 / k ** 0.7
  return c.createPeriodicWave(real, imag)
}

/**
 * Schedule one synthesised quack on `c` at `t0` into `out`; returns its end.
 * A mallard's quack is nasal and buzzy with little pitch movement (a clean
 * glide sounds like a cat's mew), and a real voice is never perfectly
 * steady (perfect periodicity sounds robotic): a ~300 Hz reed, softened
 * above 4.5 kHz, with noise-driven pitch jitter and amplitude shimmer;
 * breathy noise; two formants that open on "qua" and close on "ack"; a
 * damped beak click; a two-part envelope; a tiny room tail.
 */
export function voice(c: BaseAudioContext, out: AudioNode, t0: number, random: () => number, lower = 1, level = 1): number {
  const f0 = QUACK.pitch * lower * (1 + (random() - 0.5) * 0.05)
  const len = QUACK.length * (1 + (random() - 0.5) * 0.2)
  const end = t0 + len
  const sources: AudioScheduledSourceNode[] = []

  // The reed: nearly flat (a 3 % rise, a 12 % drop as it fades), jittering.
  const reed = c.createOscillator()
  reed.setPeriodicWave(buzz(c))
  const f = reed.frequency
  f.setValueAtTime(f0, t0)
  f.linearRampToValueAtTime(f0 * 1.03, t0 + len * 0.4)
  f.linearRampToValueAtTime(f0 * 1.02, t0 + len * 0.7)
  f.exponentialRampToValueAtTime(f0 * 0.88, end)
  const jitter = wander(c, len + 0.03, 1 / f0, random)
  jitter.connect(gain(c, f0 * QUACK.jitter)).connect(f)
  // Shimmer: the level wanders by about ±15 %, at 30-60 changes a second.
  const rasp = gain(c, QUACK.voice)
  const shimmer = wander(c, len + 0.03, 0.02, random)
  shimmer.connect(gain(c, QUACK.voice * QUACK.shimmer)).connect(rasp.gain)
  reed.connect(filter(c, 'lowpass', 4500, 0)).connect(rasp)
  sources.push(reed, jitter, shimmer)

  // Voice and breath go through the same two nasal formants, which move.
  const throat = c.createGain()
  rasp.connect(throat)
  const breath = wander(c, len + 0.03, 1 / c.sampleRate, random)
  breath.connect(gain(c, QUACK.breath)).connect(throat)
  sources.push(breath)

  const env = c.createGain()
  const formants: [number, number, number, number, number][] = [
    // from, open, close Hz; Q; level
    [900, 1300, 1000, 5, 1],
    [2200, 2700, 2350, 6, 0.8],
  ]
  for (const [from, open, close, q, mix] of formants) {
    const nose = filter(c, 'bandpass', from, q)
    nose.frequency.setValueAtTime(from, t0)
    nose.frequency.linearRampToValueAtTime(open, t0 + len * 0.3)
    nose.frequency.linearRampToValueAtTime(close, end)
    throat.connect(nose).connect(gain(c, mix)).connect(env)
  }

  // The two-part envelope: a fast "qua", a dip, the main "ack", a short fade.
  const g = env.gain
  const peak = QUACK.level * level
  g.setValueAtTime(0, t0)
  g.linearRampToValueAtTime(peak, t0 + 0.012)
  g.linearRampToValueAtTime(peak * 0.4, t0 + 0.075)
  g.linearRampToValueAtTime(peak, t0 + 0.115)
  g.linearRampToValueAtTime(peak * 0.75, end - 0.05)
  g.linearRampToValueAtTime(0, end)

  // The beak click: a 3 kHz ring that dies in a couple of milliseconds.
  const n = Math.round(c.sampleRate * 0.008)
  const tick = c.createBuffer(1, n, c.sampleRate)
  const d = tick.getChannelData(0)
  for (let i = 0; i < n; i++) d[i] = Math.sin((2 * Math.PI * 3000 * i) / c.sampleRate) * Math.exp(-i / (c.sampleRate * 0.0015))
  const click = c.createBufferSource()
  click.buffer = tick
  const mouth = c.createGain()
  env.connect(mouth)
  click.connect(gain(c, 0.12 * level)).connect(mouth)
  sources.push(click)

  // Dry, plus a tiny room: two quiet, darker echoes at 31 and 47 ms.
  mouth.connect(out)
  const room = filter(c, 'lowpass', 3000, 0)
  for (const delay of [0.031, 0.047]) {
    const tap = c.createDelay(0.1)
    tap.delayTime.value = delay
    mouth.connect(tap).connect(room)
  }
  room.connect(gain(c, 0.1)).connect(out)

  for (const s of sources) {
    s.start(t0)
    s.stop(end + 0.03)
  }
  return end
}

/** The calls of one click: 1, or now and then the 2-3 quack descending
 * series, each quieter and lower. */
function calls(random: () => number) {
  return random() < QUACK.series ? (random() < 0.5 ? 2 : 3) : 1
}

/** Gap between the quacks of a series, seconds. */
const BETWEEN = 0.06

/** Play the recording `count` times in a row, each a bit lower and quieter;
 * returns when the last one ends (its duration over its playback rate). */
function playRecording(c: BaseAudioContext, buffer: AudioBuffer, count: number, random: () => number): number {
  const [lo, hi] = QUACK.rate
  let at = c.currentTime + 0.01
  let rate = lo + random() * (hi - lo)
  let level = QUACK.sample * (0.9 + random() * 0.2)
  for (let i = 0; i < count; i++) {
    const src = c.createBufferSource()
    src.buffer = buffer
    src.playbackRate.value = rate
    src.connect(gain(c, level)).connect(c.destination)
    src.start(at)
    at += buffer.duration / rate + BETWEEN
    rate *= 0.95
    level *= 0.75
  }
  return at - BETWEEN
}

/** The synthesised fallback, `count` quacks in a row; returns its end. */
function playSynth(c: BaseAudioContext, count: number, random: () => number): number {
  let at = c.currentTime + 0.01
  for (let i = 0; i < count; i++) at = voice(c, c.destination, at, random, 0.95 ** i, 0.75 ** i) + BETWEEN
  return at - BETWEEN
}

/** What a click plays: how long from now until the last quack ends, in
 * seconds, and how many quacks (the speech bubble follows it). */
export interface Played {
  seconds: number
  count: number
}

/** Play a quack from a click; false when the browser has no audio. The
 * sound itself starts once the recording is decoded (a few milliseconds),
 * or falls back to the synthesis; then `played` hears how long it lasts. */
export function quack(
  make: AudioCtor | undefined = audioCtor(),
  random: () => number = Math.random,
  played?: (p: Played) => void,
): boolean {
  if (!make) return false
  try {
    const c = (ctx ??= new make())
    c.resume().catch(() => undefined)
    const count = calls(random)
    recording(c)
      .then((buffer) => {
        const now = c.currentTime
        const end = buffer ? playRecording(c, buffer, count, random) : playSynth(c, count, random)
        played?.({ seconds: end - now, count })
      })
      .catch(() => undefined)
    return true
  } catch {
    return false
  }
}
