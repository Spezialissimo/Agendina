import { pageAddress, type LinkTarget, type NoteTree } from '@agendina/core'
import { type EditorState, Facet } from '@codemirror/state'
import { Decoration, type EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import { linksOf, type Link } from './pageLinks.ts'
import { fullTree } from './tables.ts'

/** Opens what a link of the text leads to. */
export type OpenLink = (target: LinkTarget, how: { newTab: boolean }) => void

/** Without it, links are drawn but lead nowhere, as in a preview that is one button. */
export const linkOpener = Facet.define<OpenLink | undefined, OpenLink | undefined>({
  combine: (values) => values[0],
})

/** The notes there are; `undefined` while that is not known. */
export const noteTree = Facet.define<NoteTree | undefined, NoteTree | undefined>({
  combine: (values) => values[0],
})

/** How a link is drawn. A note counts as deleted only once the notes are known. */
export function linkClass(state: EditorState, target: LinkTarget): string {
  const tree = state.facet(noteTree)
  const gone =
    tree !== undefined &&
    target.type === 'page' &&
    target.page.kind === 'note' &&
    !tree.has(target.page.key)
  return gone ? 'cm-link cm-link-gone' : 'cm-link'
}

/** The links of `state` in a part of its text. */
export const linksWithin = (state: EditorState, part: { from: number; to: number }): Link[] =>
  linksOf(fullTree(state), (from, to) => state.doc.sliceString(from, to), part)

/**
 * What makes the words of a link one that opens. The only place where an address of the text gets
 * into an `href`, and it takes only a `LinkTarget`. Text being written has no tab stops in it.
 */
function anchorAttributes(state: EditorState, target: LinkTarget): Record<string, string> {
  return {
    ...(target.type === 'page'
      ? { href: pageAddress(target.page) }
      : { href: target.url, target: '_blank', rel: 'noopener noreferrer' }),
    // Or a drag would take the link along, instead of selecting.
    draggable: 'false',
    ...(state.readOnly ? {} : { tabindex: '-1' }),
  }
}

export function linkDecoration(state: EditorState, className: string, target: LinkTarget) {
  if (state.facet(linkOpener) === undefined) return Decoration.mark({ class: className })
  const attributes = anchorAttributes(state, target)
  return Decoration.mark({ tagName: 'a', class: className, attributes })
}

/** The words of a link in a table, whose cells are drawn by hand. `at` is where it is in there. */
export function linkElement(state: EditorState, target: LinkTarget, at: number): HTMLElement {
  const opens = state.facet(linkOpener) !== undefined
  const element = document.createElement(opens ? 'a' : 'span')
  element.className = linkClass(state, target)
  element.dataset.at = String(at)
  if (!opens) return element
  for (const [name, value] of Object.entries(anchorAttributes(state, target))) {
    element.setAttribute(name, value)
  }
  return element
}

const SVG = 'http://www.w3.org/2000/svg'

/** The arrow after a link that leaves the app. */
export function webArrow(): HTMLElement {
  const arrow = document.createElement('span')
  arrow.className = 'cm-link-arrow'
  arrow.setAttribute('aria-hidden', 'true')
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  const path = document.createElementNS(SVG, 'path')
  path.setAttribute('d', 'M6 4h6v6M12 4 5 11')
  svg.append(path)
  arrow.append(svg)
  return arrow
}

export class WebArrowWidget extends WidgetType {
  override eq() {
    return true
  }
  toDOM() {
    return webArrow()
  }
  override ignoreEvent() {
    return false
  }
}

/** How far the pointer moves before a press on a link is a drag, in pixels. */
const DRAG_DISTANCE = 4

interface Press {
  x: number
  y: number
  on: Element
  target: LinkTarget
  /** On the line being edited, whose markdown shows. */
  edited: boolean
}

/**
 * Clicks on links. A plain click opens one, but on the line being edited it puts the cursor there,
 * and only ⌘-click (Ctrl off a Mac) opens. A press that becomes a drag selects.
 */
export const linkClicks = ViewPlugin.fromClass(
  class {
    press: Press | undefined
    /** Whether a drag is being handed over to the editor. */
    selecting = false
  },
  {
    eventHandlers: {
      mousedown(event, view) {
        this.press = undefined
        if (this.selecting || view.state.facet(linkOpener) === undefined) return false
        const press = pressOn(event, view)
        if (press === undefined) return false
        const middle = event.button === 1
        if (!middle) {
          if (event.button !== 0 || event.shiftKey || event.altKey) return false
        }
        this.press = press
        // Text that is only read is selected by the browser, a drag from here on too.
        if (view.state.readOnly && !middle) return false
        // Neither the cursor nor, by touch, the on-screen keyboard: the user is leaving.
        event.preventDefault()
        return true
      },
      mousemove(event, view) {
        const { press } = this
        if (press === undefined || view.state.readOnly || !isFar(press, event)) return false
        this.press = undefined
        if (event.buttons !== 1) return false
        // As if the press had not been on a link: the editor goes on from there.
        this.selecting = true
        press.on.dispatchEvent(
          new MouseEvent('mousedown', {
            ...{ bubbles: true, cancelable: true, view: window },
            ...{ clientX: press.x, clientY: press.y, button: 0, buttons: 1, detail: 1 },
          }),
        )
        this.selecting = false
        return false
      },
      click(event, view) {
        const open = view.state.facet(linkOpener)
        const press = this.press
        this.press = undefined
        if (open === undefined) return false
        const anchor = event.target instanceof Element && event.target.closest('a.cm-link') !== null
        // Enter on a link, or a screen reader's click, comes without a press.
        const found = event.detail === 0 && anchor ? pressOn(event, view) : press
        // The second click of a double click may already be on the page that the first one opened.
        const opens =
          found !== undefined && event.detail <= 1 && (found !== press || !isFar(found, event))
        if (opens) open(found.target, { newTab: !found.edited && withKey(event) })
        // The browser would open it as well. In text to read, Shift may still open a window.
        if (anchor && !(event.shiftKey && view.state.readOnly)) event.preventDefault()
        return opens
      },
      auxclick(event, view) {
        const press = this.press
        this.press = undefined
        if (event.button !== 1 || press === undefined || isFar(press, event)) return false
        event.preventDefault()
        view.state.facet(linkOpener)?.(press.target, { newTab: true })
        return true
      },
    },
  },
)

const withKey = (event: MouseEvent) => event.metaKey || event.ctrlKey

const isFar = ({ x, y }: Press, event: MouseEvent) =>
  Math.hypot(event.clientX - x, event.clientY - y) >= DRAG_DISTANCE

/** The link that `event` is on. Its target is read from the text again, never from the page. */
function pressOn(event: MouseEvent, view: EditorView): Press | undefined {
  const on = event.target
  if (!(on instanceof Element)) return undefined
  const drawn = on.closest('a.cm-link, .cm-link-arrow')
  const pos = drawn === null ? editedPosition(event, view, on) : positionOf(drawn, view)
  if (pos === null) return undefined
  const link = linksWithin(view.state, { from: pos, to: pos }).find(
    ({ from, to }) => from <= pos && pos <= to,
  )
  if (link === undefined) return undefined
  return { x: event.clientX, y: event.clientY, on, target: link.target, edited: drawn === null }
}

/** Where in the text the words of a drawn link are. */
function positionOf(drawn: Element, view: EditorView): number {
  const grid = drawn.closest('.cm-table-widget')
  if (grid === null) return view.posAtDOM(drawn)
  const inCell = drawn.closest('a') ?? drawn.previousElementSibling
  return view.posAtDOM(grid) + Number(inCell instanceof HTMLElement ? inCell.dataset.at : NaN)
}

/** Where a click with the key, or the middle button, is in the markdown of an edited line. */
function editedPosition(event: MouseEvent, view: EditorView, on: Element): number | null {
  if (!withKey(event) && event.button !== 1) return null
  const words = on.closest('.cm-link')
  if (words !== null) return view.posAtDOM(words)
  return on.closest('.cm-line') === null
    ? null
    : view.posAtCoords({ x: event.clientX, y: event.clientY })
}
