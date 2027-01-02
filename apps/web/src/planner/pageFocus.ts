import { PageKind, type NoteKind } from '@agendina/contract'
import {
  treesOf,
  type DayKey,
  type NoteView,
  type PagePanel,
  type PageRef,
  type ResolvedLayout,
  type ResolvedNode,
} from '@agendina/core'
import { createContext, useContext, useLayoutEffect, useSyncExternalStore } from 'react'

/** Whether the cursor goes in a title: at its end, or with this selection. */
export type InTitle = boolean | readonly [start: number, end: number]

/** The page whose editor should get keyboard focus once it is ready. */
export interface FocusRequest extends PageRef {
  id: number
  /** The panel it is for, where that matters: a note can be in two, and is written in in one. */
  panel?: string | undefined
  /** The cursor goes in the title of the note, not in its text. */
  inTitle?: InTitle | undefined
  /** The day navigated to; the request lapses when another day is opened. */
  day: DayKey
}

/** A page on screen, for telling which one is being written in. */
export interface ShownPage extends PageRef {
  /** The id of the panel that shows it. */
  panel: string
  /** Whether it is the page of the selected day or week. */
  selected: boolean
  /** Makes a note inside it, as its button does; for a note in which that can be done. */
  newNote?: (() => void) | undefined
  /** Asks where to move it; for a note that can be moved. */
  move?: (() => void) | undefined
  /** Asks whether to delete it; for a note that can be deleted. */
  remove?: (() => void) | undefined
}

type PageInPanel = PageRef & Pick<ShownPage, 'panel'>

const isSamePage = (a: PageInPanel | undefined, b: PageInPanel | undefined) =>
  a?.panel === b?.panel && a?.kind === b?.kind && a?.key === b?.key

/**
 * The selected page of the kind asked for in `layout`, or else the first selected page; only
 * among the pages `among` accepts. Never a neighbour: a navigation is about the day it selects.
 */
export function focusTarget(
  layout: ResolvedLayout,
  side: NoteKind,
  among: (view: NoteView) => boolean = () => true,
): (PagePanel & { view: NoteView }) | undefined {
  const selected = treesOf(layout)
    .flatMap(selectedViews)
    .filter(({ view }) => among(view))
  return selected.find(({ view }) => view.kind === side) ?? selected[0]
}

function selectedViews(layout: ResolvedNode): (PagePanel & { view: NoteView })[] {
  if (layout.type === 'panel') {
    const { id: panel, view } = layout
    return view.type === 'note' && view.selected ? [{ panel, view }] : []
  }
  return layout.children.flatMap((c) => selectedViews(c.node))
}

/** A touch-only device: its primary pointer is coarse, and it has no fine one (mouse, trackpad). */
function coarsePointerOnly(): boolean {
  if (typeof window.matchMedia !== 'function') return false
  return (
    window.matchMedia('(pointer: coarse)').matches &&
    !window.matchMedia('(any-pointer: fine)').matches
  )
}

/**
 * Moves keyboard focus into the page arrived at after a navigation, once its editor is ready.
 * Also follows which kind of page the user was writing in (the "side"), through clicks on the week
 * strip and the command palette, which take focus away from the editor for a moment.
 *
 * A request lapses as soon as the user moves on: any focus change or pointer press, or another
 * day opened (e.g. with the browser's back button), so it never steals focus later.
 */
export class PageFocus {
  private current: FocusRequest | undefined
  private nextId = 1
  private readonly listeners = new Set<() => void>()
  /**
   * The kind of page the user was last in, or undefined after they left the pages: in its editor,
   * or anywhere in a note.
   */
  side: PageKind | undefined
  /** The panel of the note the user was last in, while `side` says so. */
  private notePanel: HTMLElement | undefined
  private lastInput: 'keyboard' | 'pointer' | 'touch' | undefined
  private readonly shown = new Set<ShownPage>()
  /** The page whose editor or title had focus last. */
  private lastWritten: PageInPanel | undefined

  /** Counts `page` as on screen until the returned function is called. */
  show(page: ShownPage): () => void {
    this.shown.add(page)
    this.notify()
    return () => {
      this.shown.delete(page)
      this.notify()
    }
  }

  wroteIn(page: PageInPanel): void {
    this.lastWritten = page
    this.notify()
  }

  /** The page whose editor or title has or last had focus, while it is on screen. */
  lastWrittenPage(): ShownPage | undefined {
    return [...this.shown].find((page) => isSamePage(page, this.lastWritten))
  }

  /**
   * The page being written in: `lastWrittenPage`, else the selected day, else the week, else the
   * only page there is, as Notes on the phone.
   */
  writingPage(): ShownPage | undefined {
    const shown = [...this.shown]
    const selected = shown.filter((p) => p.selected)
    const only = shown.length === 1 ? shown[0] : undefined
    return this.lastWrittenPage() ?? selected.find((p) => p.kind === 'day') ?? selected[0] ?? only
  }

  /** The panel of the note that the user is in, or was before using what keeps the side. */
  noteInUse(): HTMLElement | undefined {
    return this.side === 'note' && this.notePanel?.isConnected === true ? this.notePanel : undefined
  }

  /** The panel with the focus in it, also on the edge of a page under a note. */
  panelWithFocus(): string | undefined {
    const focused = document.activeElement?.closest<HTMLElement>('[data-panel], [data-strip-of]')
    return focused?.dataset.panel ?? focused?.dataset.stripOf
  }

  /** The panel that a move to another page starts from: the one with the focus, if any has. */
  panelInUse(): string | undefined {
    return this.panelWithFocus() ?? this.noteInUse()?.dataset.panel ?? this.lastWrittenPage()?.panel
  }

  get = (): FocusRequest | undefined => this.current

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  request(
    { kind, key, panel, inTitle }: PageRef & { panel?: string; inTitle?: InTitle | undefined },
    day: DayKey,
  ): void {
    this.set({ id: this.nextId++, kind, key, panel, inTitle, day })
  }

  /** Ends request `id` (fulfilled), or the current one. */
  cancel(id?: number): void {
    if (this.current !== undefined && (id === undefined || this.current.id === id))
      this.set(undefined)
  }

  /** Follows focus and pointer presses in `doc`; returns the cleanup. */
  connect(doc: Document): () => void {
    const moved = (event: Event) => {
      this.follow(event.target)
      this.cancel()
    }
    const pressed = (event: PointerEvent) => {
      this.lastInput = event.pointerType === 'touch' ? 'touch' : 'pointer'
      moved(event)
    }
    const typed = () => {
      this.lastInput = 'keyboard'
    }
    doc.addEventListener('focusin', moved, true)
    doc.addEventListener('pointerdown', pressed, true)
    doc.addEventListener('keydown', typed, true)
    return () => {
      doc.removeEventListener('focusin', moved, true)
      doc.removeEventListener('pointerdown', pressed, true)
      doc.removeEventListener('keydown', typed, true)
    }
  }

  /**
   * Whether a navigation now may put the cursor in the new page. Not when it was started by touch
   * (the last pointer press was a touch, or the device has no fine pointer at all and no key was
   * pressed since): bringing up the on-screen keyboard would hide the page that was just opened.
   * Keys, e.g. a shortcut on a tablet's physical keyboard, always may.
   */
  mayMoveFocus(): boolean {
    if (this.lastInput === 'keyboard') return true
    if (this.lastInput === 'touch') return false
    return !coarsePointerOnly()
  }

  private follow(target: EventTarget | null): void {
    if (!(target instanceof Element)) return
    const page = target.closest<HTMLElement>('[data-page-kind]')
    const kind = PageKind.safeParse(page?.dataset.pageKind).data
    if (kind === 'note' || (kind !== undefined && target.closest('[data-editor]') !== null)) {
      this.side = kind
      this.notePanel = kind === 'note' ? (page ?? undefined) : undefined
    } else if (target.closest('[data-keeps-page-side]') === null) this.side = undefined
  }

  private set(request: FocusRequest | undefined): void {
    this.current = request
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

export interface PageFocusApi {
  store: PageFocus
  /**
   * Opens the accordion children around the page `day` opens, on `side` (by default the side the
   * user was writing on, or else the day page), and asks for focus in it unless `moveFocus` is
   * false. With `keepOpenPage`, a selected page that is already open wins over the side: no
   * other accordion child opens, on the phone also from Notes. Call it right before navigating.
   * Without a `side`, a note that the user is in is left alone: it keeps its place on screen and
   * the cursor. One over a page that goes with the day counts as that page.
   */
  focusAfterNavigation: (
    day: DayKey,
    side?: NoteKind,
    options?: { moveFocus?: boolean; keepOpenPage?: boolean },
  ) => void
}

export const PageFocusContext = createContext<PageFocusApi | undefined>(undefined)

export function usePageFocus(): PageFocusApi {
  const context = useContext(PageFocusContext)
  if (context === undefined) throw new Error('Missing <PageFocusContext>')
  return context
}

/** Whether `page` is the one being written in; counts it as on screen while mounted. */
export function useWritingPage(page: ShownPage): boolean {
  const { store } = usePageFocus()
  const { kind, key, panel, selected, newNote, move, remove } = page
  useLayoutEffect(
    () => store.show({ kind, key, panel, selected, newNote, move, remove }),
    [store, kind, key, panel, selected, newNote, move, remove],
  )
  return useSyncExternalStore(store.subscribe, () => isSamePage(store.writingPage(), page))
}

/** A focus request as the editor it is for sees it. */
export interface EditorFocusRequest {
  id: number
  /** The cursor goes in the title, not in the text. */
  inTitle?: InTitle | undefined
  /** False once cancelled, which can happen before the editor has rendered without it. */
  pending: () => boolean
  done: () => void
}

/** The pending focus request for `page` in panel `panel`, with a function to end it once fulfilled. */
export function useFocusRequest(page: PageRef, panel: string): EditorFocusRequest | undefined {
  const { store } = usePageFocus()
  const request = useSyncExternalStore(store.subscribe, store.get)
  if (request === undefined || request.kind !== page.kind || request.key !== page.key)
    return undefined
  if (request.panel !== undefined && request.panel !== panel) return undefined
  const { id, inTitle } = request
  return {
    id,
    inTitle,
    pending: () => store.get()?.id === id,
    done: () => {
      store.cancel(id)
    },
  }
}
