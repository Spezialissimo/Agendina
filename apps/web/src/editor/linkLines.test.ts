import type { PageRef } from '@agendina/core'
import { describe, expect, it } from 'vitest'
import { linkLines } from './linkLines.ts'

const HOME = '3f2a0000-0000-4000-8000-000000000001'
const OTHER = '3f2a0000-0000-4000-8000-000000000002'
const TO_HOME = `(/note/${HOME})`

const isHome = ({ kind, key }: PageRef) => kind === 'note' && key === HOME

/** Each line with the words of the links in angle quotes. */
const lines = (text: string) =>
  linkLines(text, isHome).map(({ text: line, words }) => {
    let marked = ''
    let done = 0
    for (const { from, to } of words) {
      marked += `${line.slice(done, from)}‹${line.slice(from, to)}›`
      done = to
    }
    return marked + line.slice(done)
  })

describe('the lines of a text that link to a page', () => {
  it('are those with a link to it, in order, with its words', () => {
    const text = `first\nsee [Home]${TO_HOME} now\n[else](/note/${OTHER})\n\n[at home]${TO_HOME}`

    expect(lines(text)).toEqual(['see ‹Home› now', '‹at home›'])
  })

  it('are none without a link to it', () => {
    expect(lines('')).toEqual([])
    expect(lines(`Home, /note/${HOME}, [Home](/note/${OTHER})`)).toEqual([])
  })

  it('has a line once that links to it twice', () => {
    expect(lines(`from [Home]${TO_HOME} to [home]${TO_HOME}!`)).toEqual(['from ‹Home› to ‹home›!'])
  })

  it.each([
    ['a heading', `## The [Home]${TO_HOME} plan ##`, 'The ‹Home› plan'],
    ['a heading with a line under it', `The [Home]${TO_HOME} plan\n===`, 'The ‹Home› plan'],
    ['a task', `- [ ] paint [Home]${TO_HOME}`, 'paint ‹Home›'],
    ['a task that is done', `  * [x] paint [Home]${TO_HOME}`, 'paint ‹Home›'],
    ['a numbered list', `12. paint [Home]${TO_HOME}`, 'paint ‹Home›'],
    ['a quote', `> > she said [Home]${TO_HOME}`, 'she said ‹Home›'],
    ['a task in a quote', `> - [ ] see [Home]${TO_HOME}`, 'see ‹Home›'],
    [
      'a row of a table',
      `| Room | Size | |\n| --- | --- | --- |\n| [Home]${TO_HOME} | 12 \\| 13 | [x] |`,
      '‹Home› · 12 | 13',
    ],
    ['the header of a table', `| | [Home]${TO_HOME} |\n| --- | --- |\n| a | b |`, '‹Home›'],
    ['formatting', `**very** *~~old~~* \`code\` [Home]${TO_HOME}`, 'very old code ‹Home›'],
    ['formatted words', `a [**big** \`Home\`]${TO_HOME} b`, 'a ‹big Home› b'],
    ['escaped characters', `2 \\* 3 [a \\[b\\]]${TO_HOME}`, '2 * 3 ‹a [b]›'],
    ['a link with a title', `[Home](/note/${HOME} "My home") b`, '‹Home› b'],
    ['other links', `[x](https://example.com), <https://a.example>, [Home]${TO_HOME}`],
    ['a line of Windows', `see [Home]${TO_HOME}\r\nnext\r`, 'see ‹Home›'],
  ])('reads as on the page: %s', (_, text, shown = 'x, https://a.example, ‹Home›') => {
    expect(lines(text)).toEqual([shown])
  })

  it('has a link over two lines as one', () => {
    expect(lines(`go [far\nHome]${TO_HOME} now\nnext`)).toEqual(['go ‹far Home› now'])
  })

  it('knows no link in code', () => {
    const text = `\`[Home]${TO_HOME}\`\n\n\`\`\`\n[Home]${TO_HOME}\n\`\`\`\n\n    [Home]${TO_HOME}`

    expect(lines(text)).toEqual([])
    expect(lines(`\`[a](b)\` [Home]${TO_HOME}`)).toEqual(['[a](b) ‹Home›'])
  })

  it('shows as it is written what the page shows so: HTML, unsafe links and one without words', () => {
    expect(lines(`<b>x</b> [y](javascript:alert) [Home]${TO_HOME}`)).toEqual([
      '<b>x</b> [y](javascript:alert) ‹Home›',
    ])
    expect(lines(`see []${TO_HOME}`)).toEqual([`see ‹[]${TO_HOME}›`])
  })

  describe('that are very long', () => {
    const words = (count: number) => 'lorem ipsum '.repeat(count)

    it('are cut between words around the first link', () => {
      const [line, ...more] = lines(`${words(500)}[Home]${TO_HOME} ${words(500)}`)

      expect(more).toEqual([])
      expect(line).toMatch(/^…(lorem|ipsum) .*(lorem|ipsum) ‹Home› (lorem|ipsum) .*(lorem|ipsum)…$/)
      expect(line?.length).toBeLessThan(310)
    })

    it('keep their beginning if the link is there', () => {
      expect(lines(`See [Home]${TO_HOME} ${words(500)}`)[0]).toMatch(/^See ‹Home› lorem .*…$/)
    })

    it('are cut also without a space, never through a character, and in the words', () => {
      for (const before of ['', 'x']) {
        const [far = ''] = lines(`${before}${'😀'.repeat(500)}[Home]${TO_HOME}${'😀'.repeat(500)}`)
        expect(far).toContain('😀‹Home›😀')
        expect(far.isWellFormed()).toBe(true)
        const [long = ''] = lines(`${before}[${'😀'.repeat(500)}]${TO_HOME} end`)
        expect(long).toMatch(/^x?‹(😀)+›…$/u)
        expect(long.length).toBeLessThan(310)
      }
    })
  })

  it('is quick for a page with very many of them', () => {
    const text = `- see [Home]${TO_HOME} again\n`.repeat(5000)
    const start = performance.now()

    expect(lines(text)).toHaveLength(5000)

    // About 50 ms; one that reads the text again for each line takes many seconds.
    expect(performance.now() - start).toBeLessThan(2000)
  })
})
