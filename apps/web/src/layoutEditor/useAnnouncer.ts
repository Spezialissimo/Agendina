import { useState } from 'react'

/** What a screen reader is told last; counted, so that the same words are said again. */
export function useAnnouncer() {
  const [said, setSaid] = useState({ count: 0, text: '' })
  return {
    said,
    /** '' forgets what was said. */
    say: (text: string) => {
      setSaid((last) => ({ count: last.count + 1, text }))
    },
  }
}
