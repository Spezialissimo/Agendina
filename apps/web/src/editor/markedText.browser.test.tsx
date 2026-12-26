import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-react'
import { MarkdownView } from './MarkdownView.tsx'
import '../styles.css'

describe('marked text with the page’s styles', () => {
  it('takes the page’s colours, not the browser’s for a mark', async () => {
    await render(<MarkdownView text="eight" marks={[{ from: 0, to: 5 }]} />)
    const mark = () => document.querySelector<HTMLElement>('mark.cm-differs')

    await expect.poll(mark).not.toBeNull()
    const style = getComputedStyle(mark() as HTMLElement)
    const around = getComputedStyle(mark()?.parentElement as HTMLElement)
    expect(style.color).toBe(around.color)
    // --tint, light or dark.
    expect(['rgb(228, 239, 232)', 'rgb(32, 52, 42)']).toContain(style.backgroundColor)
  })
})
