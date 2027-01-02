import { merge3, pairsToCompare } from '@agendina/core'

/** Each is a whole page: long writing without a connection must not fill the memory. */
const MOST_TEXTS = 20

/**
 * `unanswered` with `sent` as the latest. Of too many the first and the latest stay: the first was
 * sent as the connection went, and may well have arrived.
 */
export function withUnanswered(unanswered: readonly string[], sent: string): string[] {
  const all = [...unanswered.filter((text) => text !== sent), sent]
  return all.length > MOST_TEXTS ? all.toSpliced(1, 1) : all
}

/** How many merges to try before a question is the better way. */
const MOST_MERGES = 50

/**
 * How much all of them may do together, in pairs of lines compared: a page of 10,000 lines changed
 * at both ends takes one such merge, and the app stands still meanwhile. Not a time, so that the
 * same page is asked about on every device.
 */
const MOST_WORK = 250_000_000
/** What a line costs that is only read, in the same measure: the diff compares many pairs at once. */
const READING_A_LINE = 2000

/**
 * Whether `text`, which the server answered a save with, may come from this tab alone: from `sent`
 * and those of the `unanswered` saves that arrived, all made on top of `base`. Then there is no
 * change from elsewhere in it. When finding out would take too long, the answer is no: the page then
 * merges or asks as for a change from elsewhere, and nothing is lost.
 *
 * Decided: a text that equals one sent from here counts as sent from here, although another device
 * may have written exactly the same. What then takes its place was typed here on top of that text.
 * Only an id for every save could tell the two apart.
 */
export function mayBeStored(
  text: string,
  { sent, unanswered, base }: { sent: string; unanswered: readonly string[]; base: string },
): boolean {
  if (text === sent || unanswered.includes(text)) return true
  if (hasOtherLines(text, [base, ...unanswered, sent])) return false

  const baseLines = base.split('\n')
  const works = new Map<string, number>()
  const workOf = (changed: string) => {
    let work = works.get(changed)
    if (work === undefined) {
      const lines = changed.split('\n')
      work = lines.length * READING_A_LINE + pairsToCompare(baseLines, lines)
      works.set(changed, work)
    }
    return work
  }

  // Each that arrived was merged into what was there by then.
  const stored = new Set(unanswered)
  let merges = 0
  let work = 0
  for (const next of [...unanswered, sent]) {
    for (const before of [...stored]) {
      work += workOf(next) + workOf(before)
      if (++merges > MOST_MERGES || work > MOST_WORK) return false
      const merged = merge3(base, next, before)
      if (merged.status === 'conflict') continue
      if (merged.text === text) return true
      stored.add(merged.text)
    }
  }
  return false
}

/** Whether `text` has a line that is in none of `texts`: no merge of those can give it. */
function hasOtherLines(text: string, texts: readonly string[]): boolean {
  const others = new Set(text.split('\n'))
  for (const each of texts) {
    for (const line of each.split('\n')) others.delete(line)
    if (others.size === 0) return false
  }
  return true
}
