import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { linkTarget, pageAddress, pageLink } from './links.ts'

const NOTE = '3f2a0000-0000-4000-8000-000000000001'

describe('linkTarget', () => {
  it.each([
    [`/note/${NOTE}`, { kind: 'note', key: NOTE }],
    ['/note/root', { kind: 'note', key: 'root' }],
    ['/day/2026-12-26', { kind: 'day', key: '2026-12-26' }],
    ['/week/2026-12-23', { kind: 'week', key: '2026-12-23' }],
  ])('takes %s as a page', (address, page) => {
    expect(linkTarget(address)).toEqual({ type: 'page', page })
  })

  it.each([
    'https://example.com/a?b=c#d',
    'http://localhost:3000',
    'HTTPS://Example.com',
    'mailto:me@example.com',
    'https://example.com/day/2026-12-26',
    `http://other.example/note/${NOTE}`,
    'https://example.com/a b',
  ])('takes %s as a web address', (address) => {
    expect(linkTarget(address)).toEqual({ type: 'web', url: address })
  })

  it.each([
    ['a script', 'javascript:alert(1)'],
    ['a script in mixed case', 'JaVaScRiPt:alert(1)'],
    ['a script after a space', ' javascript:alert(1)'],
    ['a script after a control character', '\u0001javascript:alert(1)'],
    ['a script split by a tab', 'java\tscript:alert(1)'],
    ['a script split by a line break', 'java\nscript:alert(1)'],
    ['a script that has an address in it', 'javascript:"https://example.com"'],
    ['data', 'data:text/html,<script>alert(1)</script>'],
    ['a file', 'file:///etc/passwd'],
    ['another script', 'vbscript:msgbox(1)'],
    ['a blob', 'blob:https://example.com/1'],
    ['a page of source', 'view-source:https://example.com'],
    ['another host without a scheme', '//evil.example'],
    ['another host behind backslashes', '/\\evil.example'],
    ['an address that begins with a space', ' https://example.com'],
    ['an address that ends in a space', 'https://example.com '],
    ['an address with a line break', 'https://example.com/\nx'],
    ['an address with a control character', 'https://exa\u0000mple.com'],
    ['a scheme without a host', 'https://'],
    ['a scheme without slashes', 'https:example.com'],
    ['a scheme with backslashes', 'https:\\\\example.com'],
    ['a scheme with a path only', 'https:///example.com'],
    ['nothing to mail to', 'mailto:'],
    ['a host that is not closed', 'https://[x'],
    ['a host with a broken escape', 'https://%zz'],
    ['a port that does not exist', 'https://a.example:99999'],
    ['a host with a space', 'https://a b'],
    ['nothing', ''],
    ['a file beside it', 'other.md'],
    ['an anchor', '#here'],
    ['another page of the app', '/settings'],
    ['a note without a key', '/note/x'],
    ['a note in capitals', `/note/${NOTE.toUpperCase()}`],
    ['the top of the notes for a day', '/day/root'],
    ['a day that does not exist', '/day/2026-02-30'],
    ['a week that does not exist', '/week/2026-13-01'],
    ['more than a day', '/day/2026-12-26/settings'],
    ['a day with a slash after it', '/day/2026-12-26/'],
    ['a day with a query', '/day/2026-12-26?x=1'],
    ['a day without its slash', 'day/2026-12-26'],
    ['a way out of the notes', '/note/../day/2026-12-26'],
  ])('does not take %s', (_what, address) => {
    expect(linkTarget(address)).toBeUndefined()
  })

  it('takes nothing that a browser would not open as a page of the app or on the web', () => {
    const pieces = fc.constantFrom(
      ...['java', 'script', 'data', 'http', 'https', 'mailto', 'file', ':', '/', '//', '\\', '#'],
      ...['?', '@', '.', '\t', '\n', '\0', ' ', 'a', 'day', 'note', 'root', '2026-12-26'],
    )
    const base = 'https://agendina.example'
    fc.assert(
      fc.property(
        fc.array(pieces, { maxLength: 8 }).map((parts) => parts.join('')),
        (address) => {
          const target = linkTarget(address)
          if (target === undefined) return
          const { URL } = globalThis as unknown as {
            URL: {
              canParse: (address: string, base: string) => boolean
              new (
                address: string,
                base: string,
              ): { origin: string; protocol: string; pathname: string }
            }
          }
          // One that cannot be parsed opens nothing.
          if (!URL.canParse(address, base)) return
          const opened = new URL(address, base)
          if (target.type === 'page') {
            expect(opened.origin + opened.pathname).toBe(base + address)
          } else {
            expect(['http:', 'https:', 'mailto:']).toContain(opened.protocol)
          }
        },
      ),
      { numRuns: 5000 },
    )
  })
})

describe('pageLink', () => {
  it('writes an ordinary markdown link', () => {
    expect(pageLink('Agendina', { kind: 'note', key: NOTE })).toBe(`[Agendina](/note/${NOTE})`)
    expect(pageLink('Saturday', { kind: 'day', key: '2026-12-26' })).toBe(
      '[Saturday](/day/2026-12-26)',
    )
  })

  it('escapes what markdown would take for its own, and nothing else', () => {
    const page = { kind: 'note', key: 'root' } as const
    expect(pageLink('Plan [draft] | a*b_c `d` ~e~ \\ <f> &amp;', page)).toBe(
      '[Plan \\[draft\\] \\| a\\*b\\_c \\`d\\` \\~e\\~ \\\\ \\<f\\> \\&amp;](/note/root)',
    )
    expect(pageLink("Dad's 60th: cake, (music) & 1.5 #1 — 🎂!", page)).toBe(
      "[Dad's 60th: cake, (music) \\& 1.5 #1 — 🎂!](/note/root)",
    )
  })

  it('keeps an address in the words from becoming a link of its own', () => {
    const page = { kind: 'note', key: 'root' } as const
    expect(pageLink('https://a.example, www.b.example or me@c.example: ask', page)).toBe(
      '[https\\://a.example, www\\.b.example or me\\@c.example: ask](/note/root)',
    )
  })

  it('has an address that is read as the same page', () => {
    for (const page of [
      { kind: 'note', key: NOTE },
      { kind: 'week', key: '2026-12-21' },
    ] as const) {
      expect(linkTarget(pageAddress(page))).toEqual({ type: 'page', page })
    }
  })
})
