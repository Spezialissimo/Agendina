import { merge3 } from '@agendina/core'

/** How many merges to try before a question is the better way: each takes a while on a long page. */
const MOST_MERGES = 50

/**
 * Whether `text`, which the server answered a save with, may come from this tab alone: from `sent`
 * and those of the `unanswered` saves that arrived, all made on top of `base`. Then there is no
 * change from elsewhere in it.
 */
export function mayBeStored(
  text: string,
  { sent, unanswered, base }: { sent: string; unanswered: readonly string[]; base: string },
): boolean {
  if (text === sent || unanswered.includes(text)) return true
  // Each that arrived was merged into what was there by then.
  const stored = new Set(unanswered)
  let merges = 0
  for (const next of [...unanswered, sent]) {
    for (const before of [...stored]) {
      if (++merges > MOST_MERGES) return false
      const merged = merge3(base, next, before)
      if (merged.status === 'conflict') continue
      if (merged.text === text) return true
      stored.add(merged.text)
    }
  }
  return false
}
