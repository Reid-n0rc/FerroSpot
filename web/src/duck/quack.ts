// The duck's quack, synthesised with Web Audio: a sawtooth through a
// band-pass with a quick pitch drop, about 0.3 s. No sound file (nothing to
// download, no licence). Only ever played from a click, so the browser's
// autoplay rules allow it; anything that goes wrong stays silent.

type AudioCtor = new () => AudioContext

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

/** Play one quack; false when the browser couldn't. */
export function quack(make: AudioCtor | undefined = audioCtor()): boolean {
  if (!make) return false
  try {
    ctx ??= new make()
    ctx.resume().catch(() => undefined)
    const t0 = ctx.currentTime
    const end = t0 + 0.3
    const voice = ctx.createOscillator()
    voice.type = 'sawtooth'
    voice.frequency.setValueAtTime(560, t0)
    voice.frequency.exponentialRampToValueAtTime(320, end)
    const nose = ctx.createBiquadFilter()
    nose.type = 'bandpass'
    nose.Q.value = 4
    nose.frequency.setValueAtTime(1400, t0)
    nose.frequency.exponentialRampToValueAtTime(900, end)
    const level = ctx.createGain()
    level.gain.setValueAtTime(0.0001, t0)
    level.gain.exponentialRampToValueAtTime(0.3, t0 + 0.03)
    level.gain.exponentialRampToValueAtTime(0.0001, end)
    voice.connect(nose).connect(level).connect(ctx.destination)
    voice.start(t0)
    voice.stop(end + 0.02)
    return true
  } catch {
    return false
  }
}
