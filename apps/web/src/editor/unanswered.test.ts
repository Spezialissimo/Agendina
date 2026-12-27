import { describe, expect, it } from 'vitest'
import { mayBeStored, withUnanswered } from './unanswered.ts'

describe('saves without an answer', () => {
  it('are remembered once each, and of very many the first and the latest', () => {
    const texts = Array.from({ length: 100 }, (_, i) => `text ${String(i)}`)
    const kept = [...texts, 'text 99'].reduce<string[]>(withUnanswered, [])

    expect(kept.length).toBeLessThan(30)
    expect(kept[0]).toBe('text 0')
    expect(kept.slice(-3)).toEqual(['text 97', 'text 98', 'text 99'])
  })

  it('are not combined in every way there is, which would take forever', () => {
    const lines = Array.from({ length: 60 }, (_, i) => `line ${String(i)}`)
    const base = lines.join('\n')
    const unanswered = Array.from({ length: 20 }, (_, i) =>
      base.replace(`line ${String(i * 3)}\n`, `mine ${String(i)}\n`),
    )

    expect(mayBeStored(`${base}\nTHEIRS`, { sent: base, unanswered, base })).toBe(false)
  })
})
