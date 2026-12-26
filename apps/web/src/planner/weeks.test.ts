import { ISO_WEEK, US_WEEK, type ResolvedNode } from '@agendina/core'
import { describe, expect, it } from 'vitest'
import { nodeTitle, pageSubtitle, pageTitle, weekTitle } from './weeks.ts'

describe('day pages', () => {
  it('are titled by the weekday, with the date as subtitle', () => {
    expect(pageTitle('day', '2026-11-06', 'en-US', ISO_WEEK)).toBe('Friday')
    expect(pageSubtitle('day', '2026-11-06', 'en-US')).toBe('Nov 6, 2026')
  })

  it('have the week range as the subtitle of a week page', () => {
    // Intl puts thin spaces around the dash.
    expect(pageSubtitle('week', '2026-11-02', 'en-US').replace(/\s/g, ' ')).toBe('Nov 2 – 8, 2026')
  })
})

describe('weekTitle', () => {
  it('names a week by its number under the week rule', () => {
    expect(weekTitle('2027-01-03', ISO_WEEK)).toBe('Week 53')
    expect(weekTitle('2027-01-03', US_WEEK)).toBe('Week 2')
  })

  it('is the title of a week page', () => {
    expect(pageTitle('week', '2026-10-26', 'en-GB', ISO_WEEK)).toBe(
      weekTitle('2026-10-26', ISO_WEEK),
    )
  })
})

describe('nodeTitle', () => {
  it('names the notes browser "Notes"', () => {
    const browser: ResolvedNode = { type: 'panel', id: 'b', view: { type: 'notesBrowser' } }

    expect(nodeTitle(browser, 'en-US', ISO_WEEK)).toBe('Notes')
  })

  const note = (id: string, kind: 'day' | 'week'): ResolvedNode => ({
    type: 'panel',
    id,
    view: { type: 'note', kind, key: '2026-12-21', selected: true },
  })

  it('names every page inside, separated by commas', () => {
    const node: ResolvedNode = {
      type: 'split',
      id: 's',
      direction: 'column',
      children: [
        {
          size: 0.5,
          node: { type: 'panel', id: 'c', view: { type: 'calendar', focus: '2026-12-21' } },
        },
        {
          size: 0.5,
          node: {
            type: 'accordion',
            id: 'a',
            direction: 'column',
            children: [
              { size: 0.5, node: note('w', 'week') },
              { size: 0.5, node: note('d', 'day') },
            ],
          },
        },
      ],
    }

    expect(nodeTitle(node, 'en-US', ISO_WEEK)).toBe('Calendar, Week 52, Monday')
  })
})

describe('short subtitles', () => {
  it('leave the year out, as on the phone', () => {
    expect(pageSubtitle('day', '2026-12-23', 'en-US', { year: false })).toBe('Dec 23')
    expect(pageSubtitle('week', '2026-12-21', 'en-US', { year: false }).replace(/\s/g, ' ')).toBe(
      'Dec 21 – 27',
    )
  })
})
