// The duck's quack, synthesised with Web Audio (docs/ux.md "Easter eggs"),
// so there is no sound file to download or license. A mallard's quack is
// harsh, nasal and buzzy with little pitch movement, not a clean glide (that
// reads as a cat's mew, #369): a reedy many-harmonic buzz at about 300 Hz,
// roughened by a fast amplitude wobble, through two nasal formants (about
// 1.1 and 2.5 kHz), with a breathy noise burst at the onset and a two-part
// "qua-ack" envelope. Only ever played from a click, so the browser's
// autoplay rules allow it; anything that goes wrong stays silent.

type AudioCtor = new () => AudioContext

/** The shape of one quack; each one varies a little around it. */
export const QUACK = {
  /** Fundamental, Hz (±2.5 % per quack). */
  pitch: 300,
  /** Seconds (±10 % per quack). */
  length: 0.32,
  /** Envelope peak; after the formant filters the output peaks near 0.27. */
  level: 0.95,
  /** Nasal formants: centre Hz, Q, level. */
  formants: [
    [1150, 5, 1],
    [2500, 6, 0.8],
  ],
  /** How often a second, slightly lower quack follows. */
  double: 0.2,
} as const

let ctx: AudioContext | undefined

/** The browser's AudioContext, if it has one. */
export function audioCtor(): AudioCtor | undefined {
  const w = globalThis as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor }
  return w.AudioContext ?? w.webkitAudioContext
}

/** Forget the shared context (tests). */
export function resetQuack() {
  ctx = undefined
}

/** The reed's buzz: every harmonic, falling off slower than a sawtooth's. */
function buzz(c: BaseAudioContext) {
  const n = 40
  const real = new Float32Array(n)
  const imag = new Float32Array(n)
  for (let k = 1; k < n; k++) imag[k] = 1 / k ** 0.7
  return c.createPeriodicWave(real, imag)
}

/** Schedule one quack on `c` at `t0` into `out`; returns its end time. */
export function voice(c: BaseAudioContext, out: AudioNode, t0: number, random: () => number, lower = 1): number {
  const f0 = QUACK.pitch * lower * (1 + (random() - 0.5) * 0.05)
  const len = QUACK.length * (1 + (random() - 0.5) * 0.2)
  const end = t0 + len

  // Pitch: nearly flat, a slight rise, then a ~12 % drop as it fades.
  const reed = c.createOscillator()
  reed.setPeriodicWave(buzz(c))
  reed.frequency.setValueAtTime(f0, t0)
  reed.frequency.linearRampToValueAtTime(f0 * 1.03, t0 + len * 0.4)
  reed.frequency.linearRampToValueAtTime(f0 * 1.02, t0 + len * 0.7)
  reed.frequency.exponentialRampToValueAtTime(f0 * 0.88, end)

  // The rasp: the level wobbles 40-55 times a second.
  const rasp = c.createGain()
  rasp.gain.value = 0.7
  const wobble = c.createOscillator()
  wobble.frequency.value = 40 + random() * 15
  const depth = c.createGain()
  depth.gain.value = 0.3
  wobble.connect(depth).connect(rasp.gain)
  reed.connect(rasp)

  // The two-part envelope: a fast "qua", a dip, the main "ack", a short fade.
  const env = c.createGain()
  const g = env.gain
  const peak = QUACK.level
  g.setValueAtTime(0, t0)
  g.linearRampToValueAtTime(peak, t0 + 0.012)
  g.linearRampToValueAtTime(peak * 0.4, t0 + 0.075)
  g.linearRampToValueAtTime(peak, t0 + 0.115)
  g.linearRampToValueAtTime(peak * 0.75, end - 0.05)
  g.linearRampToValueAtTime(0, end)
  env.connect(out)

  for (const [freq, q, level] of QUACK.formants) {
    const nose = c.createBiquadFilter()
    nose.type = 'bandpass'
    nose.frequency.value = freq
    nose.Q.value = q
    const mix = c.createGain()
    mix.gain.value = level
    rasp.connect(nose).connect(mix).connect(env)
  }

  // A breathy burst at the onset.
  const burst = Math.round(c.sampleRate * 0.04)
  const buffer = c.createBuffer(1, burst, c.sampleRate)
  const noise = buffer.getChannelData(0)
  for (let i = 0; i < burst; i++) noise[i] = (random() * 2 - 1) * (1 - i / burst)
  const breath = c.createBufferSource()
  breath.buffer = buffer
  const hiss = c.createBiquadFilter()
  hiss.type = 'bandpass'
  hiss.frequency.value = 1800
  hiss.Q.value = 1.2
  const hissLevel = c.createGain()
  hissLevel.gain.value = 0.25
  breath.connect(hiss).connect(hissLevel).connect(env)

  for (const node of [reed, wobble, breath]) {
    node.start(t0)
    node.stop(end + 0.02)
  }
  return end
}

/** Play a quack (now and then a double one); false when the browser couldn't. */
export function quack(make: AudioCtor | undefined = audioCtor(), random: () => number = Math.random): boolean {
  if (!make) return false
  try {
    ctx ??= new make()
    ctx.resume().catch(() => undefined)
    const end = voice(ctx, ctx.destination, ctx.currentTime + 0.01, random)
    if (random() < QUACK.double) voice(ctx, ctx.destination, end + 0.07, random, 0.96)
    return true
  } catch {
    return false
  }
}
