import { describe, expect, it } from 'vitest'
import { ISO_WEEK, US_WEEK } from './calendar.ts'
import { linkChoices } from './linkChoices.ts'
import { buildNoteTree, type TreeNote } from './noteTree.ts'

const note = (key: string, title: string, parentKey = 'root', createdAt = key): TreeNote => ({
  ...{ key, title, parentKey, createdAt },
})
const NOTES = [
  note('a', 'Apps'),
  note('b', 'Agendina', 'a'),
  note('c', 'Layout presets', 'b'),
  note('d', 'Weekly spread', 'c'),
  note('e', 'Home'),
  note('f', 'Books to read'),
  note('g', 'The answer'),
]
const SATURDAY = '2026-12-26'
const find = (query: string, notes = NOTES, today = SATURDAY, weekRule = ISO_WEEK) =>
  linkChoices(query, { tree: buildNoteTree(notes), today, weekRule, locale: 'en-US' })
const pages = (query: string, today?: string) =>
  find(query, NOTES, today).dates.map(({ page }) => `${page.kind}/${page.key}`)

describe('linkChoices', () => {
  it('has the notes first, then weeks and days, with the letters that match', () => {
    const { notes, dates } = find('we')

    expect(notes.map(({ label }) => label)).toEqual(['Weekly spread', 'The answer'])
    expect(notes[0]).toMatchObject({
      page: { kind: 'note', key: 'd' },
      words: 'Weekly spread',
      match: { from: 0, to: 2 },
    })
    expect(notes[0]?.above.map(({ title }) => title)).toEqual([
      ...['Notes', 'Apps', 'Agendina', 'Layout presets'],
    ])
    expect(notes[1]?.match).toEqual({ from: 7, to: 9 })
    expect(dates).toEqual([
      {
        page: { kind: 'week', key: '2026-12-21' },
        ...{ label: 'Week 52', words: 'Week 52', match: { from: 0, to: 2 } },
      },
      {
        page: { kind: 'week', key: '2026-12-28' },
        ...{ label: 'Week 53', words: 'Week 53', match: { from: 0, to: 2 } },
      },
      {
        page: { kind: 'day', key: '2026-12-23' },
        ...{ label: 'Wednesday', words: 'Wednesday', match: { from: 0, to: 2 } },
      },
    ])
  })

  it('has the best matches first: the whole title, its beginning, a word, anything', () => {
    const notes = [
      note('1', 'At the workshop'),
      note('2', 'Coworker'),
      note('3', 'Workbench'),
      note('4', 'Work'),
    ]
    expect(find('WORK', notes).notes.map(({ label }) => label)).toEqual([
      ...['Work', 'Workbench', 'At the workshop', 'Coworker'],
    ])
  })

  it('has at most 8 notes and 4 weeks and days', () => {
    const many = Array.from({ length: 20 }, (_, i) => note(String(i), `5 things ${String(i)}`))
    const { notes, dates } = find('5', many)
    expect(notes).toHaveLength(8)
    expect(dates.map(({ label }) => label)).toEqual(['Week 5', 'Week 52', 'Week 53', 'Week 51'])
  })

  it.each([
    ['52', ['week/2026-12-21']],
    ['week 52', ['week/2026-12-21']],
    // The nearest one: of next year.
    ['Week 13', ['week/2027-03-29']],
    ['wednesday', ['day/2026-12-23']],
    ['tomorrow', ['day/2026-12-27']],
    ['today', ['day/2026-12-26']],
    ['yest', ['day/2026-12-25']],
    ['Dec 24', ['day/2026-12-24']],
    ['24 december', ['day/2026-12-24']],
    ['jan 3', ['day/2027-01-03']],
    ['Jan 3, 2026', ['day/2026-01-03']],
    ['feb 29', ['day/2028-02-29']],
    ['2026-12-24', ['day/2026-12-24']],
    ['2026-02-30', []],
    ['feb 30', []],
    ['dec', []],
    ['99', []],
    ['day', []],
  ])('finds the page of %j', (query, expected) => {
    expect(pages(query)).toEqual(expected)
  })

  it('names a day found by another word by its weekday in the text', () => {
    expect(find('tom').dates).toMatchObject([
      { label: 'Tomorrow', words: 'Sunday', match: { from: 0, to: 3 } },
    ])
    const [date] = find('dec 24').dates
    expect(date).toMatchObject({ label: 'Thursday', words: 'Thursday' })
    expect(date?.match).toBeUndefined()
  })

  it('has a day once, also when two of its names match', () => {
    // A Tuesday.
    expect(find('t', [], '2026-12-22').dates.map(({ label }) => label)).toEqual([
      'Today',
      'Tomorrow',
      'Thursday',
    ])
  })

  it('follows the first day of the week', () => {
    const { dates } = find('week', NOTES, '2026-12-27', US_WEEK)
    expect(dates[0]?.page).toEqual({ kind: 'week', key: '2026-12-27' })
    expect(find('sun', NOTES, SATURDAY, US_WEEK).dates[0]?.page.key).toBe('2026-12-20')
  })

  it('offers the newest notes and the days at hand while nothing is typed', () => {
    const { notes, dates } = find('')
    expect(notes.map(({ page }) => page.key)).toEqual(['g', 'f', 'e', 'd', 'c', 'b', 'a'])
    expect(dates.map(({ label }) => label)).toEqual(['Week 52', 'Week 53', 'Today', 'Tomorrow'])
  })

  it('finds the top note, and notes without a title', () => {
    expect(find('notes').notes[0]).toMatchObject({ page: { kind: 'note', key: 'root' }, above: [] })
    expect(find('unt', [note('x', ' ')]).notes[0]).toMatchObject({ words: 'Untitled' })
  })

  it('tells whether a note has exactly that title', () => {
    expect(find('Home').isTitle).toBe(true)
    expect(find('home').isTitle).toBe(false)
    expect(find('Hom').isTitle).toBe(false)
    expect(find('Notes').isTitle).toBe(true)
    expect(find('Untitled', [note('x', '')]).isTitle).toBe(false)
  })

  it('marks the right letters also where lower case is longer', () => {
    const [found] = find('home', [note('x', 'İİ home')]).notes
    expect(found?.match).toEqual({ from: 3, to: 7 })
  })

  it('has only weeks and days while the notes are not known', () => {
    const { notes, dates } = linkChoices('we', {
      ...{ tree: undefined, today: SATURDAY, weekRule: ISO_WEEK, locale: 'en-US' },
    })
    expect(notes).toEqual([])
    expect(dates).toHaveLength(3)
  })
})
