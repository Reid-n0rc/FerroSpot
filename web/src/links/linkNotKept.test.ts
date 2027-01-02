import { describe, expect, it } from 'vitest'
import { decodeNotKept, linkNotKept, setLinkNotKept } from './linkNotKept.ts'

describe('a live link change not kept (#934)', () => {
  it("reads the stream's apply event for it, and nothing else", () => {
    expect(decodeNotKept({ applied: false, reason: 'link_not_kept', mode: 'm17', reflector: 'M17-XOR', module: 'A' })).toEqual({ mode: 'm17', reflector: 'M17-XOR', module: 'A' })
    // An unlink.
    expect(decodeNotKept({ applied: false, reason: 'link_not_kept', mode: 'm17', reflector: null, module: null })).toEqual({ mode: 'm17', reflector: null, module: null })
    // Other applies, and data that doesn't read as one.
    for (const data of [
      { applied: true },
      { applied: false, reason: 'invalid' },
      { reason: 'link_not_kept', reflector: 'M17-XOR', module: 'A' },
      { reason: 'link_not_kept', mode: 'm17', reflector: 7, module: 'A' },
      { reason: 'link_not_kept', mode: 'm17', reflector: 'M17-XOR' },
      null,
      'link_not_kept',
    ]) {
      expect(decodeNotKept(data), JSON.stringify(data)).toBeUndefined()
    }
  })

  it('counts each one, so the same change told twice is seen twice', () => {
    setLinkNotKept({ mode: 'm17', reflector: 'M17-XOR', module: 'A' })
    const first = linkNotKept.get()
    setLinkNotKept({ mode: 'm17', reflector: 'M17-XOR', module: 'A' })
    const second = linkNotKept.get()
    expect(second).toMatchObject({ mode: 'm17', reflector: 'M17-XOR', module: 'A' })
    expect(second!.n).toBe(first!.n + 1)
  })
})
