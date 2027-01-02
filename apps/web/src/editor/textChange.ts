import { lineEdits } from '@agendina/core'

/** A replacement in a text, which can be one of several, all in terms of the text before. */
export interface TextChange {
  from: number
  to: number
  insert: string
}

/** The changes turning `before` into `after`, leaving alone what is between them. */
export function separateChanges(before: string, after: string): TextChange[] {
  return lineEdits(before, after).flatMap(({ from, to, insert }) => {
    const change = minimalChange(before.slice(from, to), insert)
    return change === undefined
      ? []
      : [{ from: from + change.from, to: from + change.to, insert: change.insert }]
  })
}

/**
 * The smallest single replacement turning `before` into `after`, or undefined if they are equal.
 * Applying new text from outside (a merge, another device) this way keeps the cursor and the
 * undo history meaningful, instead of replacing the whole document.
 */
export function minimalChange(before: string, after: string): TextChange | undefined {
  if (before === after) return undefined
  let start = 0
  const limit = Math.min(before.length, after.length)
  while (start < limit && before[start] === after[start]) start++
  let endBefore = before.length
  let endAfter = after.length
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--
    endAfter--
  }
  return { from: start, to: endBefore, insert: after.slice(start, endAfter) }
}
