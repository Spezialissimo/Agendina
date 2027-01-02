import { PageTarget } from '@agendina/contract'
import { pageAddress, pageLink } from '@agendina/core'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { linksIn, pageTargets } from './pageLinks.ts'

const NOTE = '3f2a0000-0000-4000-8000-000000000001'
const HOME = { kind: 'note', key: NOTE } as const

/** The links of `text` as "words → where to". */
const found = (text: string) =>
  linksIn(text).map(({ words, target }) => {
    const to = target.type === 'web' ? target.url : pageAddress(target.page)
    return `${words} → ${to}`
  })

describe('a title that becomes a link', () => {
  const title = fc
    .array(
      fc.oneof(
        fc.constantFrom(
          ...['|', '\\', '[', ']', '*', '**', '_', '__', '~', '~~', '`', '``', '<', '>', '(', ')'],
          ...['&amp;', '&#42;', '&', '!', '!['],
          ...['https://a.example', 'www.a.example', 'a@b.example', '<b>', '](x)', '🎂', '👩‍👩‍👧', 'é'],
          ...[' ', '#', '-', '1.', '^', ':smile:', '"', "'", '$', 'a', 'Home', '\u00a0', 'x'],
        ),
        fc.string({ maxLength: 3, unit: 'grapheme' }),
      ),
      { minLength: 1, maxLength: 12 },
    )
    .map((parts) => parts.join('').replace(/[\p{Cc}\u2028\u2029]/gu, ''))
    .filter((text) => text.trim() !== '')

  it.each([
    ['a paragraph', (link: string) => `Pick one from ${link} today`],
    ['a list item', (link: string) => `- first\n- ${link}\n- last`],
    ['a to-do', (link: string) => `- [ ] ${link}`],
    ['a heading', (link: string) => `## ${link}`],
    ['a table cell', (link: string) => `| a | b |\n|---|---|\n| ${link} | c |`],
    ['the first line', (link: string) => link],
  ])('keeps its words in %s', (_where, write) => {
    fc.assert(
      fc.property(title, (words) => {
        const links = linksIn(write(pageLink(words, HOME)))
        expect(links.map((link) => [link.words, link.target])).toEqual([
          [words, { type: 'page', page: HOME }],
        ])
      }),
      { numRuns: 1000 },
    )
  })
})

describe('linksIn', () => {
  it('finds links to pages and to the web, in order', () => {
    const text = `[Home](/note/${NOTE}) on [Saturday](/day/2026-12-26), see [the plan](https://example.com/plan "Plan")`
    expect(found(text)).toEqual([
      `Home → /note/${NOTE}`,
      'Saturday → /day/2026-12-26',
      'the plan → https://example.com/plan',
    ])
  })

  it('finds them in headings, bold text, quotes, to-dos and table cells', () => {
    const text = [
      '# To [a](/day/2026-01-01)',
      '**see [b](/day/2026-01-02)**',
      '> [c](/day/2026-01-03)',
      '- [ ] [d](/day/2026-01-04)',
      '',
      '| [e](/day/2026-01-05) | f |',
      '|---|---|',
      '| g | [h](/day/2026-01-06) |',
    ].join('\n')
    expect(linksIn(text).map((link) => link.words)).toEqual(['a', 'b', 'c', 'd', 'e', 'h'])
  })

  it('finds web addresses written bare, or in angle brackets', () => {
    expect(
      found('At https://a.example/x and <https://b.example> and <mailto:me@c.example>.'),
    ).toEqual([
      'https://a.example/x → https://a.example/x',
      'https://b.example → https://b.example',
      'mailto:me@c.example → mailto:me@c.example',
    ])
  })

  it('leaves out addresses without a scheme', () => {
    expect(found('www.example.com and me@example.com and <me@example.com>')).toEqual([])
  })

  it.each([
    ['inline code', '`[a](/note/root)` and `https://a.example`'],
    ['fenced code', '```\n[a](/note/root)\nhttps://a.example\n```'],
    ['indented code', 'text\n\n    [a](/note/root) https://a.example'],
    ['an image', '![a](https://a.example/a.png) ![b](/note/root)'],
    ['a link inside the words of an image', '![[a](/note/root)](https://a.example/a.png)'],
    ['a link by reference', '[a][b]\n\n[b]: https://a.example'],
    ['an unsafe address', '[a](javascript:alert(1)) [b](data:text/html,x) [c](//a.example)'],
    ['an unsafe address in disguise', '[a](&#106;avascript:alert(1)) [b](java\\script:x)'],
    ['a script with a letter as an entity', '[a](&#106;avascript:alert(1)) [b](&#x6A;avascript:x)'],
    [
      'a script with its colon as an entity',
      '[a](javascript&colon;alert(1)) [b](javascript&#58;x)',
    ],
    ['a script split by an entity', '[a](java&Tab;script:x) [b](java&NewLine;script:x)'],
    ['a script after an entity', '[a](&#1;javascript:x) [b](&Tab;javascript:x) [c](&nbsp;data:x)'],
    [
      'a web address with a control character',
      '[a](https://a.example/&Tab;x) [b](https://&#10;a.b)',
    ],
    ['an address with an unknown character', '[a](https://a&#0;.example)'],
    ['an address that cannot be read', '[a](https://[x) https://%zz <https://a.example:99999>'],
    ['a web address as the words of an unsafe one', '[https://a.example](javascript:alert(1))'],
    ['the same in bold', '[**https://a.example**](javascript:alert(1))'],
    ['an unknown page', '[a](/note/x) [b](/day/2026-02-30) [c](/day/2026-12-26/settings)'],
    ['a file', '[a](other.md) [b](#here)'],
  ])('leaves out %s', (_what, text) => {
    expect(found(text)).toEqual([])
  })

  it.each([
    ['&quot;', '"'],
    ['&amp;', '&'],
    ['&amp;quot;', '&quot;'],
    ['&lt;&GT;', '<>'],
    ['&#34;&#x22;&#X22;', '"""'],
    ['&auml;&NotEqualTilde;&Afr;', 'ä≂̸𝔄'],
    ['&semi;', ';'],
    ['\\&quot;', '&quot;'],
    ['&unknown;&quot', '&unknown;&quot'],
    ['&notit;', '&notit;'],
    ['&constructor;', '&constructor;'],
    ['&#12345678;', '&#12345678;'],
    ['&#128512;', '😀'],
    ['&#x110000;&#9999999;&#xD800;', '\ufffd\ufffd\ufffd'],
  ])('reads %s in an address as markdown does', (written, meant) => {
    expect(found(`[a](https://a.example/?q=${written})`)).toEqual([
      `a → https://a.example/?q=${meant}`,
    ])
  })

  it('reads a page whose address has entities in it', () => {
    expect(found('[a](&sol;day/2026&#45;12-26)')).toEqual(['a → /day/2026-12-26'])
  })

  it('leaves an address in angle brackets as it shows', () => {
    expect(found('<https://a.example/?a&amp;b>')).toEqual([
      'https://a.example/?a&amp;b → https://a.example/?a&amp;b',
    ])
  })

  it('leaves out a bare address whose scheme is in capitals, which markdown does not link', () => {
    expect(found('HTTPS://A.example')).toEqual([])
    expect(found('[a](HTTPS://A.example) <HTTPS://A.example>')).toEqual([
      'a → HTTPS://A.example',
      'HTTPS://A.example → HTTPS://A.example',
    ])
  })

  it('goes by the address, whatever the words look like', () => {
    expect(found(`[https://a.example](/note/${NOTE}) [**https://b.example**](/note/root)`)).toEqual(
      [`https://a.example → /note/${NOTE}`, 'https://b.example → /note/root'],
    )
  })

  it('reads an address as markdown does', () => {
    expect(
      found(
        `[a](</note/${NOTE}>) [b](https://a.example/x\\_y?a=1&amp;b=2) [c](<https://a.example/a b>)`,
      ),
    ).toEqual([
      `a → /note/${NOTE}`,
      'b → https://a.example/x_y?a=1&b=2',
      'c → https://a.example/a b',
    ])
  })

  it('has the words as they show, without the syntax in them', () => {
    expect(found('[**Ship** _it_ ~~now~~ `x` \\*](/note/root)')).toEqual([
      'Ship it now x * → /note/root',
    ])
  })

  it('says where each is, also with Windows line endings', () => {
    const text = `one\r\n\r\n- two [Home](/note/${NOTE})\r\n\r\n| a |\r\n|---|\r\n| [b](/day/2026-12-26) |\r\nhttps://a.example\r\n`
    expect(linksIn(text).map(({ from, to }) => text.slice(from, to))).toEqual([
      `[Home](/note/${NOTE})`,
      '[b](/day/2026-12-26)',
      'https://a.example',
    ])
  })
})

describe('pageTargets', () => {
  it('lists each page once, and no web address', () => {
    const text = `[a](/note/${NOTE}) [b](/week/2026-12-21) https://a.example [c](/note/${NOTE}) [d](/day/2026-12-21) [e](/note/x)`
    expect(pageTargets(text)).toEqual([
      { kind: 'note', key: NOTE },
      { kind: 'week', key: '2026-12-21' },
      { kind: 'day', key: '2026-12-21' },
    ])
  })

  it('is empty for a text without links', () => {
    expect(pageTargets('')).toEqual([])
    expect(pageTargets('## Plain\n\ntext')).toEqual([])
  })

  it('has at most 1000, the first ones', () => {
    const key = (i: number) => `3f2a0000-0000-4000-8000-${String(i).padStart(12, '0')}`
    const text = Array.from({ length: 1500 }, (_, i) => `- [n](/note/${key(i)})`).join('\n')
    const targets = pageTargets(text)
    expect(targets).toHaveLength(1000)
    expect(targets.at(-1)).toEqual({ kind: 'note', key: key(999) })
  })

  it('has only what the server accepts', () => {
    const digit = fc.constantFrom('0', '1', '4', '8', '9', 'a', 'b', 'c', 'f', 'A', 'F')
    const digits = (length: number) =>
      fc.array(digit, { minLength: length, maxLength: length }).map((each) => each.join(''))
    const key = fc.oneof(
      fc.tuple(digits(8), digits(4), digits(4), digits(4), digits(12)).map((p) => p.join('-')),
      fc.uuid(),
      fc.constantFrom('root', '2026-12-26', '2026-02-30', '0000-01-01', '9999-12-31'),
      fc.constantFrom(
        '00000000-0000-0000-0000-000000000000',
        'ffffffff-ffff-ffff-ffff-ffffffffffff',
      ),
    )
    fc.assert(
      fc.property(fc.constantFrom('note', 'day', 'week'), key, (kind, key) => {
        for (const target of pageTargets(`[a](/${kind}/${key})`)) {
          expect(PageTarget.safeParse(target).success).toBe(true)
        }
      }),
      { numRuns: 2000 },
    )
  })
})
