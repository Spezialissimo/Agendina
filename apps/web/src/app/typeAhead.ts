import { useRef, type KeyboardEvent } from 'react'

/** Letters typed closer together than this are one word. */
const SAME_WORD_MS = 700

/**
 * Finds what begins with the letters typed in a list. The function returned says whether `event`
 * was such a letter, and the place in `labels` to go to from `at`, if anything begins so.
 */
export function useTypeAhead() {
  const typed = useRef({ word: '', time: 0 })
  return (
    event: KeyboardEvent,
    labels: readonly string[],
    at: number,
  ): { typed: boolean; to?: number } => {
    const { key, timeStamp: time } = event
    const word = time - typed.current.time > SAME_WORD_MS ? '' : typed.current.word
    // A space in a word, as in "day after", is part of it; any other is a key of the list.
    if (key.length !== 1 || (key === ' ' && word === '')) {
      // Any other key ends the word, but Shift is part of typing one.
      if (key !== 'Shift') typed.current = { word: '', time: 0 }
      return { typed: false }
    }
    const longer = word + key.toLowerCase()
    typed.current = { word: longer, time }
    // One letter, also again and again, goes on to the next that begins with it; a word that goes
    // on may stay where it is.
    const first = longer.charAt(0)
    const repeated = longer === first.repeat(longer.length)
    const prefix = repeated ? first : longer
    // `at` is -1 while the keys are on nothing.
    const start = Math.max(repeated ? at + 1 : at, 0)
    for (let i = 0; i < labels.length; i++) {
      const to = (start + i) % labels.length
      if (labels[to]?.toLowerCase().startsWith(prefix) === true) return { typed: true, to }
    }
    return { typed: true }
  }
}
