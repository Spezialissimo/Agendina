import type { NoteTreeResponse } from '@agendina/contract'
import { ROOT_NOTE, type Screen } from '@agendina/core'
import { act, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { Session, SessionContext } from '../auth/session.ts'
import { UnresolvedContext, UnresolvedPages } from '../editor/unresolved.ts'
import { PageFocus, PageFocusContext } from '../planner/pageFocus.ts'
import { CreateNoteDialog } from './CreateNoteDialog.tsx'
import { DeleteNoteDialog } from './DeleteNoteDialog.tsx'
import { MoveNoteDialog } from './MoveNoteDialog.tsx'
import '../styles.css'

type Notes = NoteTreeResponse['notes']

const note = (key: string, title: string, parentKey: string = ROOT_NOTE): Notes[number] => ({
  ...{ key, title, parentKey, revision: 1, createdAt: key.padStart(8, '0') },
})
const FEW = [note('1', 'Apps'), note('2', 'Home'), note('3', 'Kitchen', '2')]
const MANY = Array.from({ length: 200 }, (_, i) => note(String(i + 1), `Note ${String(i + 1)}`))
/** Each inside the one before. */
const DEEP = Array.from({ length: 30 }, (_, i) =>
  note(String(i + 1), `Level ${String(i + 1)}`, i === 0 ? ROOT_NOTE : String(i)),
)
/** As long as a title can be. */
const LONG = 'A very long title '.repeat(12).slice(0, 200)

const nothing = () => undefined

async function show(dialog: ReactNode, notes: Notes, screen: Screen = 'phone') {
  const api = new Api(() => Promise.resolve(Response.json({ notes })))
  const focus = { store: new PageFocus(), focusAfterNavigation: nothing }
  await render(
    <AppProviders api={api} screen={screen}>
      <SessionContext value={new Session()}>
        <UnresolvedContext value={new UnresolvedPages()}>
          <PageFocusContext value={focus}>{dialog}</PageFocusContext>
        </UnresolvedContext>
      </SessionContext>
    </AppProviders>,
  )
}
const showCreate = (notes: Notes, usualPlace: string = ROOT_NOTE, title = 'packing list') =>
  show(
    <CreateNoteDialog
      title={title}
      usualPlace={usualPlace}
      onCreate={nothing}
      onClose={nothing}
      giveBack={nothing}
    />,
    notes,
  )

function find(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector)
  if (element === null) throw new Error(`no ${selector}`)
  return element
}
const dialogBox = () => find('.popup').getBoundingClientRect()
const buttons = () => [...document.querySelectorAll<HTMLElement>('.popup .button')]
const rows = () => [...document.querySelectorAll<HTMLElement>('.tree-row')]

/** Whether a finger can press the middle of `element`: it is on the screen, with nothing over it. */
function isWithinReach(element: Element): boolean {
  const { left, top, width, height } = element.getBoundingClientRect()
  const there = document.elementFromPoint(left + width / 2, top + height / 2)
  return there !== null && element.contains(there)
}

const realViewport = window.visualViewport
/** The on-screen keyboard: it covers the window's lower part, which stays as high as it is. */
class Keyboard extends EventTarget {
  offsetLeft = 0
  offsetTop = 0
  scale = 1
  width = window.innerWidth
  height = window.innerHeight
  set(change: { height?: number; offsetTop?: number; scale?: number }) {
    act(() => {
      Object.assign(this, change)
      this.dispatchEvent(new Event('resize'))
    })
  }
}
function withKeyboard(covered: number): Keyboard {
  const keyboard = new Keyboard()
  keyboard.height -= covered
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: keyboard })
  return keyboard
}

describe('the dialogs about a note on the phone', () => {
  beforeEach(async () => {
    await page.viewport(393, 852)
  })
  afterEach(() => {
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: realViewport })
  })

  const DIALOGS: [string, ReactNode][] = [
    [
      'where a new note goes',
      <CreateNoteDialog
        key="create"
        title="packing list"
        usualPlace={ROOT_NOTE}
        onCreate={nothing}
        onClose={nothing}
        giveBack={nothing}
      />,
    ],
    ['where to move one', <MoveNoteDialog key="move" noteKey="2" title="Home" onClose={nothing} />],
    ['deleting', <DeleteNoteDialog key="delete" noteKey="2" title="Home" onClose={nothing} />],
  ]

  it.each(DIALOGS)('rests at the bottom, with room for a finger: %s', async (_, dialog) => {
    await show(dialog, FEW)
    await expect
      .poll(() => page.getByText(/Choose the note|the note inside it/).query())
      .not.toBeNull()

    expect(dialogBox()).toMatchObject({ left: 8, right: 385, bottom: 840 })
    for (const button of buttons()) expect(button.offsetHeight).toBe(48)
    for (const row of rows()) expect(row.offsetHeight).toBe(52)
  })

  it('stays as it was on the desktop', async () => {
    await page.viewport(1440, 900)
    await show(<MoveNoteDialog noteKey="2" title="Home" onClose={nothing} />, FEW, 'desktop')
    await expect.poll(() => rows().length).toBeGreaterThan(0)

    expect(dialogBox()).toMatchObject({ left: 500, right: 940, top: 186 })
    expect(buttons()[0]?.offsetHeight).toBe(36)
  })

  it.each([
    ['upright', 393, 852],
    ['on its side', 667, 375],
    ['small', 320, 568],
  ])('scrolls 200 notes inside it, the buttons in view: %s', async (_, width, height) => {
    await page.viewport(width, height)
    await showCreate(MANY, '150')
    await expect.poll(() => rows().length).toBe(201)

    const tree = find('.tree-picker')
    expect(dialogBox().top).toBeGreaterThanOrEqual(8)
    expect(dialogBox().bottom).toBe(height - 12)
    expect(buttons().map(isWithinReach)).toEqual([true, true])
    expect(tree.clientHeight).toBeGreaterThanOrEqual(104)
    // The usual place is in view, however far down it is.
    expect(isWithinReach(find('[aria-selected="true"]'))).toBe(true)
    tree.scrollTop = tree.scrollHeight
    expect(isWithinReach(rows().at(-1) as HTMLElement)).toBe(true)
  })

  it('scrolls a deep tree sideways, and not itself', async () => {
    await showCreate(DEEP, '30')
    await expect.poll(() => rows().length).toBe(31)

    expect(isWithinReach(find('[aria-selected="true"] .tree-title'))).toBe(true)
    expect(find('.popup').scrollWidth).toBe(find('.popup').clientWidth)
    expect(dialogBox().right).toBe(385)
  })

  it.each([
    ['upright', 393, 852],
    ['on its side', 667, 375],
  ])('has everything within reach with the longest titles: %s', async (_, width, height) => {
    await page.viewport(width, height)
    await showCreate([note('1', LONG), ...MANY.slice(1)], '1', LONG)
    await expect.poll(() => rows().length).toBe(201)

    expect(buttons().map(isWithinReach)).toEqual([true, true])
    expect(find('.popup').scrollWidth).toBe(find('.popup').clientWidth)
    expect(find('.tree-picker').clientHeight).toBeGreaterThanOrEqual(104)
    find('.popup').scrollTop = find('.popup').scrollHeight
    expect(buttons().map(isWithinReach)).toEqual([true, true])
    find('.tree-picker').scrollTop = find('.tree-picker').scrollHeight
    expect(isWithinReach(rows().at(-1) as HTMLElement)).toBe(true)
  })

  it('shows what went wrong over the buttons, also where it scrolls', async () => {
    await page.viewport(667, 375)
    await show(<MoveNoteDialog noteKey="2" title={LONG} onClose={nothing} />, FEW)
    await userEvent.click(page.getByRole('treeitem', { name: 'Apps' }))
    // The answer is not the note.
    await userEvent.click(page.getByRole('button', { name: 'Move to Apps' }))

    await expect
      .poll(() => page.getByRole('alert').query()?.textContent)
      .toBe('The note could not be moved.')
    const popup = find('.popup')
    expect(popup.scrollHeight).toBeGreaterThan(popup.clientHeight)
    popup.scrollTop = 0
    expect(isWithinReach(find('.note-dialog-error'))).toBe(true)
    expect(buttons().map(isWithinReach)).toEqual([true, true])
  })

  it('asks about deleting a note with the longest title, on its side', async () => {
    await page.viewport(667, 375)
    await show(<DeleteNoteDialog noteKey="1" title={LONG} onClose={nothing} />, [note('1', LONG)])
    await expect.poll(() => page.getByText(/has no notes inside it/).query()).not.toBeNull()

    expect(dialogBox().top).toBeGreaterThanOrEqual(8)
    expect(buttons().map(isWithinReach)).toEqual([true, true])
  })

  it.each(DIALOGS)(
    'has its buttons within reach with text twice as large: %s',
    async (_, dialog) => {
      const style = document.createElement('style')
      // What a phone does with "text size 200%": every text, but no other size.
      style.textContent = `
      .popup h2 { font-size: 34px !important; line-height: 48px !important }
      .popup p { font-size: 28px !important; line-height: 42px !important }
      .popup .button, .popup .tree-title { font-size: 32px !important; line-height: 44px !important }
      .popup .tree-refused { font-size: 26px !important }`
      document.head.append(style)
      try {
        await show(dialog, FEW)
        await expect
          .poll(() => page.getByText(/Choose the note|the note inside it/).query())
          .not.toBeNull()
        for (const [width, height] of [
          [393, 852],
          [667, 375],
        ] as const) {
          await page.viewport(width, height)
          expect(buttons().map(isWithinReach)).toEqual([true, true])
          expect(find('.popup').scrollWidth).toBe(find('.popup').clientWidth)
          for (const button of buttons()) {
            expect(button.getBoundingClientRect().left).toBeGreaterThanOrEqual(dialogBox().left)
            expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(dialogBox().right)
          }
          for (const row of rows()) expect(row.offsetHeight).toBeGreaterThanOrEqual(44)
        }
      } finally {
        style.remove()
      }
    },
  )

  describe('with the on-screen keyboard up', () => {
    it.each([
      ['upright', 393, 852, 336],
      ['on its side', 667, 375, 160],
    ])('rests on the keyboard, and goes down with it: %s', async (_, width, height, covered) => {
      await page.viewport(width, height)
      const keyboard = withKeyboard(covered)
      await showCreate(MANY, '150')
      await expect.poll(() => rows().length).toBe(201)

      expect(dialogBox().bottom).toBe(height - covered - 12)
      expect(dialogBox().top).toBeGreaterThanOrEqual(0)
      expect(buttons().map(isWithinReach)).toEqual([true, true])

      keyboard.set({ height })
      expect(dialogBox().bottom).toBe(height - 12)
      expect(isWithinReach(find('[aria-selected="true"]'))).toBe(true)
    })

    it('stays in what shows when the page was pushed up', async () => {
      const keyboard = withKeyboard(336)
      await showCreate(MANY)
      await expect.poll(() => rows().length).toBe(201)
      keyboard.set({ offsetTop: 200 })

      expect(dialogBox().top).toBeGreaterThanOrEqual(200)
      expect(dialogBox().bottom).toBe(852 - 136 - 12)
    })

    it('takes no zoomed page for a keyboard', async () => {
      const keyboard = withKeyboard(0)
      await showCreate(FEW)
      keyboard.set({ scale: 2, height: 426 })
      expect(dialogBox().bottom).toBe(840)
    })
  })

  it('leaves the page behind it where it is', async () => {
    await show(
      <>
        <div className="behind" style={{ height: 300, overflow: 'auto' }}>
          <div style={{ height: 3000 }} />
        </div>
        <CreateNoteDialog
          title="x"
          usualPlace={ROOT_NOTE}
          onCreate={nothing}
          onClose={nothing}
          giveBack={nothing}
        />
      </>,
      MANY,
    )
    await expect.poll(() => rows().length).toBe(201)
    await userEvent.wheel(page.getByRole('heading'), { delta: { y: 400 } })
    await userEvent.wheel(page.getByRole('tree'), { delta: { y: 400 } })
    await expect.poll(() => find('.tree-picker').scrollTop).toBeGreaterThan(0)
    expect(find('.behind').scrollTop).toBe(0)
    expect(document.scrollingElement?.scrollTop).toBe(0)
  })
})
