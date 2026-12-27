import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useTypeAhead } from './typeAhead.ts'

const LABELS = ['Apps', 'Home', 'Last']

/** A list whose keys are on place `at`, and that tells where each letter goes. */
function List({ at, found }: { at: number; found: (to: number | undefined) => void }) {
  const typeAhead = useTypeAhead()
  return (
    <ul
      role="listbox"
      onKeyDown={(event) => {
        found(typeAhead(event, LABELS, at).to)
      }}
    />
  )
}

it.each([
  ['the last', 'la', 2],
  ['the first', 'ap', 0],
])('finds %s entry while the keys are on none', (_, word, place) => {
  const found: (number | undefined)[] = []
  render(<List at={-1} found={(to) => found.push(to)} />)

  for (const key of word) fireEvent.keyDown(screen.getByRole('listbox'), { key })

  expect(found).toEqual([place, place])
})
