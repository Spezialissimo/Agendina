import type { NoteKind } from '@agendina/contract'
import {
  DRAWER_EDGES,
  ROOT_NOTE,
  activeLayout,
  treesOf,
  addDays,
  canAddLayout,
  changedPanels,
  drawerWithPage,
  firstPage,
  isDayKey,
  pageInDirection,
  resolveKeymap,
  resizeDrawer,
  resizeLayout,
  openNoteAt,
  panelsOf,
  resolveLayout,
  resolvedPanels,
  revealPage,
  saveEditedLayout,
  shownNotes,
  weekStart,
  whereNoteOpens,
  type DayKey,
  type NoteView,
  type OpenNotes,
  type Direction,
  type Edge,
  type PageAt,
  type PagePanel,
  type PageRef,
  type ResolvedLayout,
  type ResolvedNode,
} from '@agendina/core'
import { useQueryClient } from '@tanstack/react-query'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ContextType,
} from 'react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { ConfirmDialog } from '../app/ConfirmDialog.tsx'
import { useAuthClient } from '../auth/authClient.ts'
import { useSession } from '../auth/session.ts'
import { UnresolvedContext } from '../editor/unresolved.ts'
import {
  useApi,
  useCurrentPath,
  useCurrentState,
  useLocale,
  useScreen,
  useToday,
} from '../app/AppProviders.tsx'
import { useKeyboardUser } from '../app/useKeyboardUser.ts'
import { CommandPalette } from '../commands/CommandPalette.tsx'
import { COMMANDS, type CommandId } from '../commands/registry.ts'
import { useShortcuts } from '../commands/useShortcuts.ts'
import { toggleAtCursor } from '../editor/checkboxes.ts'
import {
  applyToFocusedEditor,
  focusedEditor,
  returnFocus,
  titleInUse,
  writingField,
} from '../editor/focusedEditor.ts'
import { linkAtCursor, openLinkAtCursor, type OpenLink } from '../editor/openLinks.ts'
import { addColumn, addRow } from '../editor/tables.ts'
import { LayoutEditor } from '../layoutEditor/LayoutEditor.tsx'
import { useLayoutDraft } from '../layoutEditor/useLayoutDraft.ts'
import { SettingsPage } from '../settings/SettingsPage.tsx'
import { parseSettingsPath, settingsPath, type SettingsCategory } from '../settings/settingsPath.ts'
import { DrawerFrame } from './DrawerFrame.tsx'
import { LayoutView } from './LayoutView.tsx'
import {
  OpenNotesContext,
  openNotesOn,
  useOpenNotes,
  useOpenNotesActionsIn,
  forgetOpenNotes,
  useOpenNotesHistory,
  withoutNotes,
} from '../notes/openNotes.ts'
import { AskedPage } from '../notes/AskedPage.tsx'
import { isNoteGone } from '../notes/deleteNote.ts'
import { LinkedFromContext } from '../notes/LinkedFrom.tsx'
import { ChoosePinnedContext } from '../notes/PinnedNote.tsx'
import { OpenPageContext, type OpenPage } from '../notes/useOpenPage.ts'
import { DeletedNotice } from './DeletedNotice.tsx'
import { OpenLinkContext, openLinkOn } from './openLink.ts'
import { TopBar } from './TopBar.tsx'
import { MonthPopupContext, PlannerContext } from './PlannerContext.tsx'
import {
  PageFocus,
  PageFocusContext,
  focusTarget,
  type InTitle,
  type PageFocusApi,
} from './pageFocus.ts'
import { useCurrentDay } from './useCurrentDay.ts'
import { useLiveUpdates } from './useLiveUpdates.ts'
import { useDeletedNotice } from './useDeletedNotice.ts'
import { useOpenDay } from './useOpenDay.ts'
import { useShowToday } from './useShowToday.ts'
import { useKeptScroll } from './useKeptScroll.ts'
import { useReturnFocus } from './useReturnFocus.ts'
import { useSettings } from './useSettings.ts'
import { nodeTitle } from './weeks.ts'
import { readOpenChildren, useOpenChildren, writeOpenChildren } from './openChildren.ts'
import {
  forgetOpenDrawers,
  readOpenDrawers,
  useOpenDrawers,
  writeOpenDrawers,
} from './openDrawers.ts'
import { slide } from './slide.ts'
import { focusPanel } from './writingPlace.ts'
import { nextTextSize, readTextSize, writeTextSize } from './textSize.ts'

/** Does `action`, which leaves, after asking if something on screen would be lost. */
type Leave = (action: () => void) => void

/** What the user has agreed to lose by signing out: this many conflicts, and unsaved text. */
interface Agreed {
  conflicts: number
  unsaved: boolean
}

/** A question of signing out; going ahead agrees to `agreed`. */
interface Dropping {
  title: string
  text: string
  agreed: Agreed
  leave: Leave
}

const conflictsText = (count: number) =>
  count === 1
    ? '1 page changed on two devices and still needs your choice. If you sign out, your version of it will be lost.'
    : `${String(count)} pages changed on two devices and still need your choice. If you sign out, your version of them will be lost.`

const unsavedText = (count: number) =>
  `Text on ${count === 1 ? '1 page' : `${String(count)} pages`} is not saved yet. If you sign out, it will be lost.`

/** The child `childId` of accordion `accordionId` in `layout`, if there is one. */
function accordionChild(
  layout: ResolvedLayout,
  accordionId: string,
  childId: string,
): ResolvedNode | undefined {
  for (const tree of treesOf(layout)) {
    const found = accordionChildIn(tree, accordionId, childId)
    if (found !== undefined) return found
  }
  return undefined
}

function accordionChildIn(
  layout: ResolvedNode,
  accordionId: string,
  childId: string,
): ResolvedNode | undefined {
  if (layout.type === 'panel') return undefined
  for (const { node } of layout.children) {
    if (layout.type === 'accordion' && layout.id === accordionId && node.id === childId) return node
    const found = accordionChildIn(node, accordionId, childId)
    if (found !== undefined) return found
  }
  return undefined
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Focuses the first focusable element of the open child `childId` of accordion `accordionId`. */
function focusAccordionChild(accordionId: string, childId: string): void {
  const child = [...document.querySelectorAll<HTMLElement>('[data-accordion-child]')].find(
    (el) => el.dataset.accordion === accordionId && el.dataset.accordionChild === childId,
  )
  child?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
}

/** Focuses the first focusable element in the pages of the open drawer on `edge`. */
function focusDrawer(edge: Edge): void {
  document
    .querySelector(`[data-drawer="${edge}"] > .drawer-pages`)
    ?.querySelector<HTMLElement>(FOCUSABLE)
    ?.focus()
}

/** The page that `found`, a panel, shows while the notes in `open` are. */
function pageOn({ panel, view }: PagePanel, open: OpenNotes): PageRef & { panel: string } {
  const pinned = view.type === 'pinnedNote' ? view.noteKey : undefined
  const note = view.type === 'notesBrowser' ? open.browser : (open.covers[panel]?.note ?? pinned)
  if (note !== undefined) return { kind: 'note', key: note, panel }
  // Without a note there, the panel shows its own page.
  const { kind, key } = view as NoteView
  return { kind, key, panel }
}

/** The edge a "Toggle … drawer" command acts on; undefined for any other command. */
function drawerEdgeOf(id: CommandId): Edge | undefined {
  switch (id) {
    case 'drawer.toggleLeft':
      return 'left'
    case 'drawer.toggleRight':
      return 'right'
    default:
      return undefined
  }
}

export function PlannerPage() {
  const { day, '*': rest = '' } = useParams()
  const today = useToday()
  if (day === undefined || !isDayKey(day)) return <Navigate to={`/day/${today}`} replace />
  const settingsAt = parseSettingsPath(rest)
  if (settingsAt === undefined) return <Navigate to={`/day/${day}`} replace />
  return (
    <Planner
      focus={day}
      settingsOpen={settingsAt.open && settingsAt.editing !== true}
      editingLayout={settingsAt.open && settingsAt.editing === true}
      settingsCategory={settingsAt.open ? settingsAt.category : undefined}
      templateKind={settingsAt.open ? settingsAt.kind : undefined}
    />
  )
}

function Planner({
  focus,
  settingsOpen,
  editingLayout,
  settingsCategory,
  templateKind,
}: {
  focus: DayKey
  settingsOpen: boolean
  /** The address is the layout editor's: it takes the planner's place. */
  editingLayout: boolean
  settingsCategory: SettingsCategory | undefined
  templateKind: NoteKind | undefined
}) {
  const screen = useScreen()
  const phone = screen === 'phone'
  const locale = useLocale()
  const api = useApi()
  const navigate = useNavigate()
  const openDay = useOpenDay()
  const queryClient = useQueryClient()
  const authClient = useAuthClient()
  const { settings, isError, saveFailed, update, save, flush } = useSettings({
    isBeingEdited: editingLayout,
  })
  const live = useLiveUpdates()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  useKeyboardUser()
  const [signOutFailed, setSignOutFailed] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  // Also from the command palette, which has no button to show it on.
  const signOutUnderWay = useRef(false)
  const session = useSession()
  // Conflicts left undecided: signing out ends them.
  const { unresolved } = session
  /** What signing out asks before it drops something, one question at a time. */
  const [dropping, setDropping] = useState<Dropping>()
  const currentDay = useCurrentDay(focus)
  const keymap = useMemo(() => resolveKeymap(COMMANDS, settings?.keymap ?? {}), [settings?.keymap])

  const weekRule = settings?.weekRule
  const layouts = settings?.layouts
  const active = useMemo(
    () => (layouts === undefined ? undefined : activeLayout(layouts, screen)),
    [layouts, screen],
  )
  const layout = active?.layout
  const openChildren = useOpenChildren(active?.id ?? '')
  // The drawers on show stay as the user left them, per layout and on this device only (ADR 0005).
  // Edges without a drawer in the active layout are ignored. Handlers read them at call time: a
  // key pressed again before React renders must see the drawer the first press opened.
  const activeId = active?.id
  const drawerState = useOpenDrawers(activeId ?? '')
  const openDrawers = useMemo(
    () => drawerState.open.filter((edge) => layout?.drawers[edge] !== undefined),
    [drawerState, layout],
  )
  /** The edges open in the active layout, at call time. */
  const openEdgesNow = useCallback(
    () => (activeId === undefined ? [] : readOpenDrawers(activeId).open),
    [activeId],
  )
  const setOpenEdges = useCallback(
    (edges: readonly Edge[]) => {
      if (activeId !== undefined) writeOpenDrawers(activeId, edges)
    },
    [activeId],
  )
  const openDrawer = useCallback(
    (edge: Edge | undefined) => {
      const open = openEdgesNow()
      if (edge !== undefined && !open.includes(edge)) setOpenEdges([...open, edge])
    },
    [openEdgesNow, setOpenEdges],
  )
  const closeDrawer = useCallback(
    (edge: Edge) => {
      const open = openEdgesNow()
      if (open.includes(edge)) setOpenEdges(open.filter((e) => e !== edge))
    },
    [openEdgesNow, setOpenEdges],
  )
  const isGone = useCallback(
    (key: string) => isNoteGone({ queryClient, session, unresolved }, key),
    [queryClient, session, unresolved],
  )
  const layoutInUse = useMemo(() => {
    if (activeId === undefined || layout === undefined || weekRule === undefined) return undefined
    return {
      id: activeId,
      hasBrowser: panelsOf(layout).some(({ panel }) => panel.type === 'notesBrowser'),
      on: (day: DayKey) => resolveLayout(layout, day, weekRule),
    }
  }, [activeId, layout, weekRule])
  /**
   * Opens the accordion children around `page`, read and written at call time, and the drawer
   * holding it, at once.
   */
  const reveal = useCallback(
    (resolved: ResolvedLayout, page: PageAt) => {
      if (active === undefined) return
      const open = readOpenChildren(active.id)
      const revealed = revealPage(resolved, page, open)
      if (revealed !== open) writeOpenChildren(active.id, revealed)
      openDrawer(drawerWithPage(resolved, page))
    },
    [active, openDrawer],
  )
  /**
   * On the phone, Back and Forward show what they did: they open the part of the accordion in which
   * a note opened or closed, unless one that changed is open.
   */
  const showReturned = (before: OpenNotes, after: OpenNotes) => {
    if (!phone || active === undefined || layoutInUse === undefined) return
    const resolved = layoutInUse.on(currentDay())
    const changed = changedPanels(resolved, before, after)
    const open = readOpenChildren(active.id)
    if (changed.some((panel) => revealPage(resolved, { panel }, open) === open)) return
    if (changed[0] !== undefined) reveal(resolved, { panel: changed[0] })
  }
  useOpenNotesHistory(layoutInUse, isGone, showReturned)
  useEffect(() => {
    session.whenEnded(forgetOpenNotes)
  }, [session])
  const { open: openNotesAs } = useOpenNotesActionsIn(activeId ?? '', currentDay)
  const currentState = useCurrentState()
  const currentPath = useCurrentPath()
  /** What is open once `resolved` is on screen, as of now; with `side`, that page is asked for. */
  const openIn = useCallback(
    (resolved: ResolvedLayout, side?: NoteKind) =>
      openNotesOn(activeId ?? '', currentState(), resolved, side),
    [activeId, currentState],
  )
  const openNotes = useOpenNotes(activeId ?? '')
  const { deleted, sayDeleted, forgetDeleted, follow, onGone } = useDeletedNotice()
  const [deletedPins, setDeletedPins] = useState<ReadonlySet<string>>(new Set())
  const setPinDeleted = useCallback((key: string, isDeleted: boolean) => {
    setDeletedPins(
      (pins) => new Set([...pins].filter((pin) => pin !== key).concat(isDeleted ? key : [])),
    )
  }, [])
  const openNotesHere = useMemo<ContextType<typeof OpenNotesContext>>(() => {
    if (active === undefined || weekRule === undefined) return undefined
    const resolved = resolveLayout(active.layout, focus, weekRule)
    const shown = shownNotes(resolved, openNotes, {
      ...{ openChildren, openDrawers },
      deleted: deletedPins,
    })
    return { layoutId: active.id, shown, currentDay, onGone, deletedPins, setPinDeleted }
  }, [
    active,
    weekRule,
    focus,
    openChildren,
    openDrawers,
    openNotes,
    currentDay,
    onGone,
    deletedPins,
    setPinDeleted,
  ])
  // The month closes with the top bar's controls, so that it is not open when they are back.
  if (calendarOpen && editingLayout) setCalendarOpen(false)
  const monthPopup = useMemo(
    () => ({ open: calendarOpen, setOpen: setCalendarOpen }),
    [calendarOpen],
  )
  // A preset is edited as a new copy, for which there must be room. Layouts are made on the
  // desktop only: the phone shows its preset.
  const canEditLayout =
    screen === 'desktop' &&
    layouts !== undefined &&
    active !== undefined &&
    (!active.preset || canAddLayout(layouts))
  const layoutDraft = useLayoutDraft({
    routeDay: editingLayout ? focus : undefined,
    currentDay,
    layouts,
    active,
    screen,
  })
  const { draft, start: startLayoutEdit } = layoutDraft
  const [pageFocus] = useState(() => new PageFocus())
  useEffect(() => pageFocus.connect(document), [pageFocus])
  // The planner is hidden only when there is something to show in its place.
  const settingsShown = settingsOpen && settings !== undefined
  const { viewRef, remember, forget } = useReturnFocus(settingsShown, pageFocus)
  useKeptScroll(settingsShown, viewRef)
  // Settings can come up under an open palette (Forward, or settings that were slow to load),
  // which would keep the keyboard: what is typed there must not change a setting.
  useLayoutEffect(() => {
    if (!settingsShown || !paletteOpen) return
    remember()
    // In an effect on purpose: the focus is read, above, before the palette goes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPaletteOpen(false)
  }, [settingsShown, paletteOpen, remember])
  // A request for another day lapses (e.g. the browser's back button went elsewhere meanwhile).
  // Compared with the day open right now, not the one rendered: a second shortcut pressed before
  // this render has already asked for the day after, and that request must stay.
  useEffect(() => {
    const request = pageFocus.get()
    if (request !== undefined && request.day !== currentDay()) pageFocus.cancel(request.id)
  }, [pageFocus, focus, currentDay])
  const focusAfterNavigation = useCallback(
    (
      day: DayKey,
      side?: NoteKind,
      {
        moveFocus = true,
        keepOpenPage = false,
      }: { moveFocus?: boolean; keepOpenPage?: boolean } = {},
    ) => {
      if (layout === undefined || weekRule === undefined) return
      const resolved = resolveLayout(layout, day, weekRule)
      const open = openIn(resolved, side)
      const note = side === undefined ? pageFocus.noteInUse() : undefined
      const panel = resolvedPanels(resolved).find(({ id }) => id === note?.dataset.panel)
      const stays =
        // On the phone it hides the day, which only the week arrows leave closed.
        (panel?.view.type === 'notesBrowser' && (keepOpenPage || !phone)) ||
        panel?.view.type === 'pinnedNote' ||
        open.covers[panel?.id ?? ''] !== undefined
      if (note !== undefined && stays) {
        // The palette or a button may have taken the focus from it.
        if (!moveFocus || note.contains(document.activeElement)) return
        const field = pageFocus.mayMoveFocus() ? writingField() : undefined
        // The panel itself can always have it, and brings up no on-screen keyboard.
        returnFocus(field !== undefined && note.contains(field) ? field : note)
        return
      }
      // A note that goes with the day gives way to the page that it lay over.
      const under = note !== undefined && panel?.view.type === 'note' ? panel.view.kind : undefined
      const last = pageFocus.side === 'note' ? under : pageFocus.side
      const preferred = side ?? last ?? 'day'
      const parts = keepOpenPage && active !== undefined ? readOpenChildren(active.id) : undefined
      const kept =
        parts &&
        focusTarget(resolved, preferred, (page) => revealPage(resolved, page, parts) === parts)
      // The open part of the phone is Notes, which stays.
      if (phone && parts !== undefined && kept === undefined) return
      const target = kept ?? focusTarget(resolved, preferred)
      if (target === undefined) return
      // Opened even by touch, which leaves the cursor where it is.
      reveal(resolved, target)
      if (moveFocus && pageFocus.mayMoveFocus()) pageFocus.request(pageOn(target, open), day)
    },
    [pageFocus, layout, weekRule, active, reveal, openIn, phone],
  )
  /**
   * Puts the cursor in the page on that side of the one with the focus, else of the one last
   * written in, or, before any page was, in the selected day page. The selected day stays the same.
   */
  const moveToPage = useCallback(
    (direction: Direction) => {
      if (active === undefined || weekRule === undefined) return
      const day = currentDay()
      const resolved = resolveLayout(active.layout, day, weekRule)
      const from = pageFocus.panelInUse()
      if (from === undefined) {
        const target = focusTarget(resolved, 'day')
        if (target === undefined) return
        reveal(resolved, target)
        pageFocus.request(pageOn(target, openIn(resolved)), day)
        return
      }
      const target = pageInDirection(
        resolved,
        { panel: from },
        direction,
        readOpenChildren(active.id),
        openEdgesNow().filter((edge) => resolved.drawers[edge] !== undefined),
      )
      if (target === undefined) return
      reveal(resolved, { panel: target.panel })
      pageFocus.request(pageOn(target, openIn(resolved)), day)
    },
    [pageFocus, weekRule, currentDay, active, reveal, openEdgesNow, openIn],
  )
  /** What `useOpenPage` gives the pages: the one way in which a page is opened by its name. */
  const openPage = useCallback<OpenPage>(
    ({ kind, key }, from, { replace = false, inTitle = false } = {}) => {
      if (active === undefined || weekRule === undefined) return
      const day = currentDay()
      if (kind !== 'note') {
        const inOpenWeek = weekStart(key, weekRule) === weekStart(day, weekRule)
        const to = kind === 'week' && inOpenWeek ? day : key
        focusAfterNavigation(to, kind)
        openDay(to, { replace: replace || to === day, side: kind })
        return
      }
      const resolved = resolveLayout(active.layout, day, weekRule)
      const open = openIn(resolved)
      const onScreen = { openChildren: readOpenChildren(active.id), openDrawers: openEdgesNow() }
      const opening = whereNoteOpens(resolved, open, onScreen, key, from?.panelId, {
        overItsPage: phone,
      })
      if (opening === undefined) return
      reveal(resolved, { panel: opening.panelId })
      if (opening.action !== 'focus') {
        openNotesAs(openNoteAt(resolved, open, opening, key), { replace })
      }
      if (inTitle || pageFocus.mayMoveFocus()) pageFocus.request({ kind, key, inTitle }, day)
    },
    [
      active,
      weekRule,
      currentDay,
      focusAfterNavigation,
      openDay,
      openIn,
      openEdgesNow,
      reveal,
      openNotesAs,
      pageFocus,
      phone,
    ],
  )
  const openLink = useCallback<OpenLink>(
    (target, how) => {
      openLinkOn({ openPage, isGone, sayDeleted, follow }, target, how)
    },
    [openPage, isGone, sayDeleted, follow],
  )
  /**
   * Opens a closed child from its bar. The bar goes away with its focus, so the cursor goes into
   * the child's selected page, or else its first page, unless by touch. A child without a page
   * (a calendar) gets focus on its first control instead.
   */
  const openChild = useCallback(
    (accordionId: string, childId: string) => {
      if (active === undefined) return
      const write = () => {
        writeOpenChildren(active.id, { ...readOpenChildren(active.id), [accordionId]: childId })
      }
      if (layout === undefined || weekRule === undefined || !pageFocus.mayMoveFocus()) {
        slide(write)
        return
      }
      const day = currentDay()
      const resolved = resolveLayout(layout, day, weekRule)
      const child = accordionChild(resolved, accordionId, childId)
      const target =
        child === undefined
          ? undefined
          : (focusTarget({ weekStrip: false, main: child, drawers: {} }, 'day') ?? firstPage(child))
      if (target !== undefined) {
        pageFocus.request(pageOn(target, openIn(resolved)), day)
        slide(write)
        return
      }
      // Rendered right away, to focus a control in it.
      slide(write, {
        after: () => {
          focusAccordionChild(accordionId, childId)
        },
      })
    },
    [active, layout, weekRule, pageFocus, currentDay, openIn],
  )
  /**
   * Slides the drawer on `edge` in or out. Opened, its button goes to the far side, so the cursor
   * goes into the drawer's selected page, or else its first page, unless by touch; a drawer
   * without a page gets focus on its first control instead.
   */
  const toggleDrawer = useCallback(
    (edge: Edge) => {
      if (openEdgesNow().includes(edge)) {
        slide(
          () => {
            closeDrawer(edge)
          },
          { edge },
        )
        return
      }
      const open = () => {
        openDrawer(edge)
      }
      if (
        layout === undefined ||
        activeId === undefined ||
        weekRule === undefined ||
        !pageFocus.mayMoveFocus()
      ) {
        slide(open, { edge })
        return
      }
      const day = currentDay()
      const resolved = resolveLayout(layout, day, weekRule)
      const drawer = resolved.drawers[edge]
      const target =
        drawer === undefined
          ? undefined
          : (focusTarget({ weekStrip: false, main: drawer.node, drawers: {} }, 'day') ??
            firstPage(drawer.node))
      if (target !== undefined) {
        pageFocus.request(pageOn(target, openIn(resolved)), day)
        slide(open, { edge })
        return
      }
      slide(open, {
        edge,
        after: () => {
          focusDrawer(edge)
        },
      })
    },
    [
      layout,
      activeId,
      weekRule,
      pageFocus,
      currentDay,
      openDrawer,
      closeDrawer,
      openEdgesNow,
      openIn,
    ],
  )
  /**
   * Shows the drawers on `edges` and hides the others, from a shortcut: the cursor stays where it
   * is, unless it was in a drawer that closes. Then it goes to where the note it was in can be
   * written in from now on, if that is on screen too, or else to the selected page of the main area.
   */
  const showDrawers = useCallback(
    (edges: readonly Edge[]) => {
      if (layout === undefined || activeId === undefined || weekRule === undefined) return
      const closing = openEdgesNow().filter((edge) => !edges.includes(edge))
      const focused = document.activeElement
      const lostFocus = closing.some(
        (edge) => focused?.closest(`[data-drawer="${edge}"] > .drawer-pages`) != null,
      )
      const day = currentDay()
      const resolved = resolveLayout(layout, day, weekRule)
      // The note with the cursor, if it can be written in elsewhere once the drawer is closed.
      const noteKey = lostFocus
        ? focused?.closest<HTMLElement>('[data-page-kind="note"]')?.dataset.pageKey
        : undefined
      const onScreen = { openChildren: readOpenChildren(activeId), openDrawers: edges }
      const elsewhere = [...shownNotes(resolved, openIn(resolved), onScreen)].find(
        ([, { note, editable }]) => note === noteKey && editable,
      )?.[0]
      const goesOn = elsewhere !== undefined && pageFocus.mayMoveFocus()
      let inTitle: InTitle = false
      const [sliding, ...others] = [
        ...closing,
        ...edges.filter((edge) => !openEdgesNow().includes(edge)),
      ]
      slide(
        () => {
          // As late as this: what is typed before the slide starts still goes there.
          if (focused instanceof HTMLTextAreaElement && focused.matches('[data-page-title]')) {
            inTitle = [focused.selectionStart, focused.selectionEnd]
          }
          setOpenEdges(edges)
        },
        {
          // The main area is marked for one drawer's slide only (slide.ts).
          ...(sliding !== undefined && others.length === 0 ? { edge: sliding } : {}),
          // Not before: until then it is only read there.
          after: () => {
            if (!goesOn || noteKey === undefined) return
            pageFocus.request({ kind: 'note', key: noteKey, panel: elsewhere, inTitle }, day)
          },
        },
      )
      if (!lostFocus || goesOn) return
      const { main } = resolved
      const side = pageFocus.side === 'week' ? 'week' : 'day'
      const target = focusTarget({ weekStrip: false, main, drawers: {} }, side) ?? firstPage(main)
      if (target === undefined) return
      if (pageFocus.mayMoveFocus()) pageFocus.request(pageOn(target, openIn(resolved)), day)
      else {
        const panels = [...document.querySelectorAll<HTMLElement>('.drawer-main [data-panel]')]
        const panel = panels.find(({ dataset }) => dataset.panel === target.panel)
        if (panel !== undefined) focusPanel(panel, pageFocus)
      }
    },
    [layout, activeId, weekRule, pageFocus, currentDay, openEdgesNow, setOpenEdges, openIn],
  )
  /** ⌘\: closes every drawer if one is open, else reopens those open last, or all of them. */
  const toggleAllDrawers = useCallback(() => {
    if (layout === undefined || activeId === undefined) return
    const edges = DRAWER_EDGES.filter((edge) => layout.drawers[edge] !== undefined)
    if (openEdgesNow().some((edge) => edges.includes(edge))) {
      showDrawers([])
      return
    }
    const last = readOpenDrawers(activeId).last.filter((edge) => edges.includes(edge))
    showDrawers(last.length > 0 ? last : edges)
  }, [layout, activeId, openEdgesNow, showDrawers])
  const toggleOneDrawer = useCallback(
    (edge: Edge | undefined) => {
      if (edge === undefined || layout?.drawers[edge] === undefined) return
      const open = openEdgesNow()
      showDrawers(open.includes(edge) ? open.filter((e) => e !== edge) : [...open, edge])
    },
    [layout, openEdgesNow, showDrawers],
  )
  const pageFocusApi = useMemo<PageFocusApi>(
    () => ({ store: pageFocus, focusAfterNavigation }),
    [pageFocus, focusAfterNavigation],
  )

  // Also for a page that is no longer on screen; a conflict is not saved by closing.
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (unresolved.size > 0) event.preventDefault()
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [unresolved])

  const logOut = useCallback(async () => {
    if (signOutUnderWay.current) return
    signOutUnderWay.current = true
    setSigningOut(true)
    // Before the server is told: nothing may follow it there.
    session.close()
    try {
      await api.logout()
      session.end()
      // The entry on screen would tell the next account what was open here.
      void navigate(currentPath(), { replace: true, state: withoutNotes(currentState()) })
      await authClient.resetQueries()
    } catch {
      session.reopen()
      setSignOutFailed(true)
      setSigningOut(false)
      signOutUnderWay.current = false
    }
  }, [api, authClient, session, navigate, currentPath, currentState])
  /**
   * Signs out, once nothing is lost by it or the user has agreed to the loss: conflicts are asked
   * about first, then text that cannot be saved, and last what `leave` asks. Staying at any of them
   * leaves the rest as it was.
   */
  const attemptSignOut = useCallback(
    async (agreed: Agreed, leave: Leave) => {
      if (signOutUnderWay.current) return
      const askAbout = (dropping: Dropping) => {
        setPaletteOpen(false)
        setDropping(dropping)
      }
      const conflicts = () => {
        askAbout({
          title: 'Sign out without deciding?',
          text: conflictsText(unresolved.size),
          agreed: { ...agreed, conflicts: unresolved.size },
          leave,
        })
      }
      if (unresolved.size > agreed.conflicts) {
        conflicts()
        return
      }
      signOutUnderWay.current = true
      setSigningOut(true)
      setSignOutFailed(false)
      // First, while still signed in: what was changed a moment ago is not saved yet.
      const [, unsaved] = await Promise.all([flush(), session.saveAll()])
      signOutUnderWay.current = false
      // A save may have found a conflict.
      if (unresolved.size > agreed.conflicts) {
        setSigningOut(false)
        conflicts()
      } else if (unsaved > 0 && !agreed.unsaved) {
        setSigningOut(false)
        askAbout({
          title: 'Sign out without saving?',
          text: unsavedText(unsaved),
          agreed: { ...agreed, unsaved: true },
          leave,
        })
      } else {
        setSigningOut(false)
        leave(() => void logOut())
      }
    },
    [unresolved, session, flush, logOut],
  )
  const signOut = useCallback(
    (
      leave: Leave = (action) => {
        action()
      },
    ) => {
      void attemptSignOut({ conflicts: 0, unsaved: false }, leave)
    },
    [attemptSignOut],
  )

  const plannerContext = useMemo<ContextType<typeof PlannerContext>>(
    () => (weekRule === undefined ? undefined : { weekRule }),
    [weekRule],
  )

  /** Opens a template in Settings from a command, with the cursor in it. */
  const editTemplate = useCallback(
    (kind: NoteKind) => {
      remember()
      void navigate(settingsPath(currentDay(), 'templates', kind), {
        state: { focusTemplate: true },
      })
    },
    [remember, navigate, currentDay],
  )

  const showToday = useShowToday(focusAfterNavigation)
  const run = useCallback(
    (id: CommandId) => {
      const go = (day: DayKey, keepOpenPage = false) => {
        focusAfterNavigation(day, undefined, { keepOpenPage })
        openDay(day)
      }
      switch (id) {
        case 'focus.previousDay':
          go(addDays(currentDay(), -1))
          break
        case 'focus.nextDay':
          go(addDays(currentDay(), 1))
          break
        case 'focus.previousWeek':
          go(addDays(currentDay(), -7), true)
          break
        case 'focus.nextWeek':
          go(addDays(currentDay(), 7), true)
          break
        case 'focus.today':
          showToday()
          break
        case 'calendar.open':
          setCalendarOpen(true)
          break
        case 'page.moveLeft':
          moveToPage('left')
          break
        case 'page.moveDown':
          moveToPage('down')
          break
        case 'page.moveUp':
          moveToPage('up')
          break
        case 'page.moveRight':
          moveToPage('right')
          break
        case 'notes.open': {
          const panelId = pageFocus.writingPage()?.panel
          // On the phone, in the part for notes, unless "Notes" is open already, over a day too: it
          // stays there.
          const from = phone || panelId === undefined ? undefined : { panelId }
          openPage({ kind: 'note', key: ROOT_NOTE }, from)
          break
        }
        case 'note.new':
          pageFocus.lastWrittenPage()?.newNote?.()
          break
        case 'note.move':
          pageFocus.lastWrittenPage()?.move?.()
          break
        case 'note.delete':
          pageFocus.lastWrittenPage()?.remove?.()
          break
        case 'drawer.toggleAll':
          toggleAllDrawers()
          break
        case 'drawer.toggleLeft':
        case 'drawer.toggleRight':
          toggleOneDrawer(drawerEdgeOf(id))
          break
        case 'palette.open':
          setPaletteOpen(true)
          break
        case 'page.nextTextSize': {
          const kind = pageFocus.writingPage()?.kind ?? 'day'
          writeTextSize(kind, nextTextSize(readTextSize(kind)))
          break
        }
        case 'settings.open':
          remember()
          void navigate(settingsPath(currentDay()))
          break
        case 'layout.edit':
          if (active !== undefined && canEditLayout) {
            startLayoutEdit(active.id, { fromSettings: false })
          }
          break
        case 'template.editDay':
          editTemplate('day')
          break
        case 'template.editWeek':
          editTemplate('week')
          break
        case 'account.signOut':
          signOut()
          break
        case 'editor.toggleCheckbox':
          applyToFocusedEditor(toggleAtCursor)
          break
        case 'editor.openLink': {
          const editor = focusedEditor()
          if (editor !== undefined) openLinkAtCursor(editor)
          break
        }
        case 'editor.addTableRow':
          applyToFocusedEditor(addRow)
          break
        case 'editor.addTableColumn':
          applyToFocusedEditor(addColumn)
          break
      }
    },
    [
      currentDay,
      showToday,
      navigate,
      openDay,
      signOut,
      editTemplate,
      focusAfterNavigation,
      moveToPage,
      openPage,
      pageFocus,
      phone,
      active,
      canEditLayout,
      startLayoutEdit,
      toggleAllDrawers,
      toggleOneDrawer,
      remember,
    ],
  )

  const choosePinned = (panelId: string) => {
    startLayoutEdit(active?.id, { fromSettings: false, choosePinned: panelId })
  }
  /** From Settings, which the editor takes the place of. */
  const editFromSettings = (id: string | undefined) => {
    // The control that had the focus there goes with the planner it was opened from.
    forget()
    startLayoutEdit(id, { fromSettings: true })
  }
  /** Saves the layout being edited, and returns its id; undefined when that failed. */
  const saveLayout = async () => {
    if (settings === undefined || draft === undefined) return undefined
    const layouts = saveEditedLayout(settings.layouts, { ...draft, screen: 'desktop' })
    const isNew = !settings.layouts.custom.some(({ id }) => id === layouts.active.desktop)
    let id = layouts.active.desktop
    if (layouts !== settings.layouts) {
      const saved = await save({ ...settings, layouts })
      if (saved === undefined) return undefined
      // Another device may have made one with the same id meanwhile: this one then got its own.
      if (isNew) id = saved.layouts.active.desktop
    }
    // The saved layout may have other drawers on the same edges: all start closed.
    if (draft.editing !== undefined) forgetOpenDrawers(draft.editing)
    return id
  }

  const busy = paletteOpen || settingsShown || editingLayout || dropping !== undefined
  useShortcuts(keymap, run, !busy)

  const notices = (
    <>
      {isError && <p role="alert">Your settings could not be loaded.</p>}
      {saveFailed && (
        <p role="alert">Your settings could not be saved. They will be saved when possible.</p>
      )}
      {signOutFailed && (
        <p role="alert">Could not sign out. Check your connection and try again.</p>
      )}
    </>
  )

  return (
    <PageFocusContext value={pageFocusApi}>
      <UnresolvedContext value={unresolved}>
        <div className="planner" data-screen={screen}>
          {/* Nothing is being edited: after a reload, say, or with Forward. */}
          {editingLayout && draft === undefined && (
            <Navigate to={settingsPath(focus, 'layout')} replace />
          )}
          {/* Kept while Settings is open: editors, choices and scroll positions stay. */}
          <div className="planner-view" ref={viewRef} hidden={settingsShown}>
            {!editingLayout && (
              <PlannerContext value={live ? plannerContext : undefined}>
                <MonthPopupContext value={monthPopup}>
                  <TopBar focus={focus} weekStrip={layout?.weekStrip === true} onRun={run} />
                </MonthPopupContext>
              </PlannerContext>
            )}
            <main className={editingLayout ? 'pages pages-editor' : 'pages'}>
              {!settingsShown && notices}
              {settings !== undefined && draft !== undefined && (
                <LayoutEditor
                  draft={draft}
                  focus={focus}
                  weekRule={settings.weekRule}
                  onRename={layoutDraft.rename}
                  onChange={layoutDraft.change}
                  onSave={saveLayout}
                  onClose={layoutDraft.close}
                />
              )}
              {settings !== undefined && active !== undefined && live && !editingLayout && (
                <PlannerContext value={plannerContext}>
                  <OpenNotesContext value={openNotesHere}>
                    <OpenLinkContext value={openLink}>
                      <OpenPageContext value={openPage}>
                        <LinkedFromContext value={settings.linkedFrom}>
                          <ChoosePinnedContext value={canEditLayout ? choosePinned : undefined}>
                            <AskedPage isGone={isGone} sayDeleted={sayDeleted} />
                            <DrawerFrame
                              layout={resolveLayout(active.layout, focus, settings.weekRule)}
                              openDrawers={openDrawers}
                              nameOf={(node) => nodeTitle(node, locale, settings.weekRule)}
                              onToggle={toggleDrawer}
                              resizable={!active.preset}
                              onResizeDrawer={(edge, size) => {
                                update({
                                  ...settings,
                                  layouts: resizeDrawer(settings.layouts, active.id, edge, size),
                                })
                              }}
                              renderNode={(node) => (
                                <LayoutView
                                  layout={node}
                                  open={openChildren}
                                  onOpen={openChild}
                                  onResize={(splitId, sizes) => {
                                    update({
                                      ...settings,
                                      layouts: resizeLayout(
                                        settings.layouts,
                                        active.id,
                                        splitId,
                                        sizes,
                                      ),
                                    })
                                  }}
                                />
                              )}
                            />
                          </ChoosePinnedContext>
                        </LinkedFromContext>
                      </OpenPageContext>
                    </OpenLinkContext>
                  </OpenNotesContext>
                </PlannerContext>
              )}
            </main>
          </div>
          {!editingLayout && <DeletedNotice about={deleted} onClose={forgetDeleted} />}
          {settingsShown && (
            <PlannerContext value={plannerContext}>
              <SettingsPage
                day={focus}
                category={settingsCategory}
                templateKind={templateKind}
                notices={notices}
                settings={settings}
                onChange={update}
                onEditLayout={editFromSettings}
                onNewLayout={() => {
                  editFromSettings(undefined)
                }}
                focusLayout={layoutDraft.returnTo}
                onLayoutFocused={layoutDraft.returned}
                onSignOut={signOut}
                signingOut={signingOut}
              />
            </PlannerContext>
          )}
          {paletteOpen && (
            <CommandPalette
              keymap={keymap}
              isAvailable={(id) => {
                if (id === 'layout.edit') return canEditLayout
                if (id === 'note.new') return pageFocus.lastWrittenPage()?.newNote !== undefined
                if (id === 'note.move') return pageFocus.lastWrittenPage()?.move !== undefined
                if (id === 'note.delete') return pageFocus.lastWrittenPage()?.remove !== undefined
                if (id === 'editor.openLink') {
                  const editor = titleInUse() === undefined ? focusedEditor() : undefined
                  return editor !== undefined && linkAtCursor(editor) !== undefined
                }
                // They would change another page than the one whose title is written in.
                if (id.startsWith('editor.')) return titleInUse() === undefined
                if (id === 'drawer.toggleAll') return Object.keys(layout?.drawers ?? {}).length > 0
                const edge = drawerEdgeOf(id)
                return edge === undefined || layout?.drawers[edge] !== undefined
              }}
              onRun={run}
              onClose={() => {
                setPaletteOpen(false)
              }}
            />
          )}
        </div>
        {dropping !== undefined && (
          <ConfirmDialog
            // A new one for each question, with the focus on "Stay" again.
            key={dropping.title}
            title={dropping.title}
            text={dropping.text}
            confirm="Sign out"
            cancel="Stay"
            onConfirm={() => {
              setDropping(undefined)
              void attemptSignOut(dropping.agreed, dropping.leave)
            }}
            onCancel={() => {
              setDropping(undefined)
            }}
          />
        )}
      </UnresolvedContext>
    </PageFocusContext>
  )
}
