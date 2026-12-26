import { type NoteKind } from '@agendina/contract'
import {
  DRAWER_EDGES,
  activeLayout,
  treesOf,
  addDays,
  canAddLayout,
  copyName,
  drawerWithPage,
  isDayKey,
  layoutsFor,
  nextLayoutName,
  pageInDirection,
  resolveKeymap,
  resizeDrawer,
  resizeLayout,
  resolveLayout,
  revealPage,
  saveEditedLayout,
  weekStart,
  type DayKey,
  type Direction,
  type Edge,
  type Layout,
  type NoteView,
  type ResolvedLayout,
  type ResolvedNode,
} from '@agendina/core'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ContextType } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { useApi, useLocale, useScreen, useToday } from '../app/AppProviders.tsx'
import { CommandPalette } from '../commands/CommandPalette.tsx'
import { COMMANDS, type CommandId } from '../commands/registry.ts'
import { useShortcuts } from '../commands/useShortcuts.ts'
import { toggleAtCursor } from '../editor/checkboxes.ts'
import { applyToFocusedEditor, focusedEditor } from '../editor/focusedEditor.ts'
import { addColumn, addRow } from '../editor/tables.ts'
import { SettingsPage } from '../settings/SettingsPage.tsx'
import { parseSettingsPath, settingsPath, type SettingsCategory } from '../settings/settingsPath.ts'
import { DrawerFrame } from './DrawerFrame.tsx'
import { LayoutEditor } from './LayoutEditor.tsx'
import { LayoutView } from './LayoutView.tsx'
import { TemplateDialog } from '../templates/TemplateDialog.tsx'
import { TopBar } from './TopBar.tsx'
import { MonthPopupContext, PlannerContext } from './PlannerContext.tsx'
import { PageFocus, PageFocusContext, focusTarget, type PageFocusApi } from './pageFocus.ts'
import { useCurrentDay } from './useCurrentDay.ts'
import { useLiveUpdates } from './useLiveUpdates.ts'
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
import { nextTextSize, readTextSize, writeTextSize, type PageKind } from './textSize.ts'

/** The page being typed in (or last typed in), else the day page. Read when a command runs. */
function targetPageKind(): PageKind {
  const kind = focusedEditor()?.dom.closest('[data-page-kind]')?.getAttribute('data-page-kind')
  return kind === 'week' ? 'week' : 'day'
}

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

/** The first note page in `layout`, in reading order. */
function firstNotePage(layout: ResolvedNode): NoteView | undefined {
  if (layout.type === 'panel') return layout.view.type === 'note' ? layout.view : undefined
  for (const { node } of layout.children) {
    const found = firstNotePage(node)
    if (found !== undefined) return found
  }
  return undefined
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
      settingsOpen={settingsAt.open}
      settingsCategory={settingsAt.open ? settingsAt.category : undefined}
    />
  )
}

function Planner({
  focus,
  settingsOpen,
  settingsCategory,
}: {
  focus: DayKey
  settingsOpen: boolean
  settingsCategory: SettingsCategory | undefined
}) {
  const today = useToday()
  const screen = useScreen()
  const locale = useLocale()
  const api = useApi()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { settings, isError, saveFailed, update, flush } = useSettings()
  const live = useLiveUpdates()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  // The template pop-up: `from` is the selected page of its kind when it opened.
  const [templateEdit, setTemplateEdit] = useState<{ kind: NoteKind; from: DayKey } | undefined>(
    undefined,
  )
  // The layout being edited (`editing` is its id, undefined for a new one), until it is saved
  // or cancelled. Meanwhile the planner shows only the layout editor: no pages, no navigation,
  // no shortcuts.
  const [layoutDraft, setLayoutDraft] = useState<
    { editing: string | undefined; layout: Layout; name: string } | undefined
  >(undefined)
  const editingLayout = layoutDraft !== undefined
  // Stable: the layout editor listens to the pointer with it.
  const changeLayoutDraft = useCallback((layout: Layout) => {
    setLayoutDraft((draft) => (draft === undefined ? draft : { ...draft, layout }))
  }, [])
  const changeLayoutName = useCallback((name: string) => {
    setLayoutDraft((draft) => (draft === undefined ? draft : { ...draft, name }))
  }, [])
  const [signOutFailed, setSignOutFailed] = useState(false)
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
  /** Opens the layout editor on layout `id`, or on a new layout made from the one on show. */
  const startLayoutEdit = useCallback(
    (id: string | undefined) => {
      if (screen !== 'desktop' || layouts === undefined || active === undefined) return
      const edited = layoutsFor(layouts, 'desktop').find((l) => l.id === id)
      setLayoutDraft({
        editing: id,
        layout: (edited ?? active).layout,
        name:
          edited === undefined
            ? nextLayoutName(layouts)
            : edited.preset
              ? copyName(layouts, edited.name)
              : edited.name,
      })
    },
    [screen, layouts, active],
  )
  const editTemplate = useCallback(
    (kind: NoteKind) => {
      if (weekRule === undefined) return
      const day = currentDay()
      setTemplateEdit({ kind, from: kind === 'day' ? day : weekStart(day, weekRule) })
    },
    [weekRule, currentDay],
  )

  const [pageFocus] = useState(() => new PageFocus())
  useEffect(() => pageFocus.connect(document), [pageFocus])
  const editing = editingLayout || templateEdit !== undefined
  // Settings never covers an editor with unsaved work, and the planner is hidden only when there
  // is something to show in its place.
  const settingsShown = settingsOpen && settings !== undefined && !editing
  const { viewRef, remember, forget } = useReturnFocus(settingsShown, pageFocus)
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
  /**
   * Opens the accordion children around `page`, read and written at call time, and the drawer
   * holding it, at once.
   */
  const reveal = useCallback(
    (resolved: ResolvedLayout, page: Pick<NoteView, 'kind' | 'key'>) => {
      if (active === undefined) return
      const open = readOpenChildren(active.id)
      const revealed = revealPage(resolved, page, open)
      if (revealed !== open) writeOpenChildren(active.id, revealed)
      openDrawer(drawerWithPage(resolved, page))
    },
    [active, openDrawer],
  )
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
      const preferred = side ?? pageFocus.side ?? 'day'
      const open = keepOpenPage && active !== undefined ? readOpenChildren(active.id) : undefined
      const target =
        (open === undefined
          ? undefined
          : focusTarget(
              resolved,
              preferred,
              (page) => revealPage(resolved, page, open) === open,
            )) ?? focusTarget(resolved, preferred)
      if (target === undefined) return
      // Opened even by touch, which leaves the cursor where it is.
      reveal(resolved, target)
      if (moveFocus && pageFocus.mayMoveFocus()) pageFocus.request(target.kind, target.key, day)
    },
    [pageFocus, layout, weekRule, active, reveal],
  )
  /**
   * Puts the cursor in the page on that side of the one being written in, or, before any page
   * was, in the selected day page. The selected day stays the same.
   */
  const moveToPage = useCallback(
    (direction: Direction) => {
      if (active === undefined || weekRule === undefined) return
      const day = currentDay()
      const resolved = resolveLayout(active.layout, day, weekRule)
      const page = focusedEditor()?.dom.closest<HTMLElement>('[data-page-kind]')?.dataset
      const kind = page?.pageKind
      const key = page?.pageKey
      const target =
        page === undefined
          ? focusTarget(resolved, 'day')
          : (kind === 'day' || kind === 'week') && key !== undefined && isDayKey(key)
            ? pageInDirection(
                resolved,
                { kind, key },
                direction,
                readOpenChildren(active.id),
                openEdgesNow().filter((edge) => resolved.drawers[edge] !== undefined),
              )
            : undefined
      if (target === undefined) return
      reveal(resolved, target)
      pageFocus.request(target.kind, target.key, day)
    },
    [pageFocus, weekRule, currentDay, active, reveal, openEdgesNow],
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
      const child = accordionChild(resolveLayout(layout, day, weekRule), accordionId, childId)
      const target =
        child === undefined
          ? undefined
          : (focusTarget({ weekStrip: false, main: child, drawers: {} }, 'day') ??
            firstNotePage(child))
      if (target !== undefined) {
        pageFocus.request(target.kind, target.key, day)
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
    [active, layout, weekRule, pageFocus, currentDay],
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
      if (layout === undefined || weekRule === undefined || !pageFocus.mayMoveFocus()) {
        slide(open, { edge })
        return
      }
      const day = currentDay()
      const drawer = resolveLayout(layout, day, weekRule).drawers[edge]
      const target =
        drawer === undefined
          ? undefined
          : (focusTarget({ weekStrip: false, main: drawer.node, drawers: {} }, 'day') ??
            firstNotePage(drawer.node))
      if (target !== undefined) {
        pageFocus.request(target.kind, target.key, day)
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
    [layout, weekRule, pageFocus, currentDay, openDrawer, closeDrawer, openEdgesNow],
  )
  /**
   * Shows the drawers on `edges` and hides the others, from a shortcut: the cursor stays where it
   * is, unless it was in a drawer that closes, when it goes to the selected page of the main area.
   */
  const showDrawers = useCallback(
    (edges: readonly Edge[]) => {
      if (layout === undefined || weekRule === undefined) return
      const closing = openEdgesNow().filter((edge) => !edges.includes(edge))
      const focused = document.activeElement
      const lostFocus = closing.some(
        (edge) => focused?.closest(`[data-drawer="${edge}"] > .drawer-pages`) != null,
      )
      const [sliding, ...others] = [
        ...closing,
        ...edges.filter((edge) => !openEdgesNow().includes(edge)),
      ]
      slide(
        () => {
          setOpenEdges(edges)
        },
        // The main area is marked for one drawer's slide only (slide.ts).
        sliding !== undefined && others.length === 0 ? { edge: sliding } : {},
      )
      if (!lostFocus || !pageFocus.mayMoveFocus()) return
      const day = currentDay()
      const main = resolveLayout(layout, day, weekRule).main
      const target =
        focusTarget({ weekStrip: false, main, drawers: {} }, pageFocus.side ?? 'day') ??
        firstNotePage(main)
      if (target !== undefined) pageFocus.request(target.kind, target.key, day)
    },
    [layout, weekRule, pageFocus, currentDay, openEdgesNow, setOpenEdges],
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

  const signOut = useCallback(async () => {
    setSignOutFailed(false)
    try {
      // First, while still signed in: a setting changed a moment ago is not saved yet.
      await flush()
      await api.logout()
      await queryClient.resetQueries()
    } catch {
      setSignOutFailed(true)
    }
  }, [api, queryClient, flush])

  const plannerContext = useMemo<ContextType<typeof PlannerContext>>(
    () => (weekRule === undefined ? undefined : { weekRule }),
    [weekRule],
  )

  const run = useCallback(
    (id: CommandId) => {
      const go = (day: DayKey, keepOpenPage = false) => {
        focusAfterNavigation(day, undefined, { keepOpenPage })
        void navigate(`/day/${day}`)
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
          go(today)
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
          const kind = targetPageKind()
          writeTextSize(kind, nextTextSize(readTextSize(kind)))
          break
        }
        case 'settings.open':
          remember()
          void navigate(settingsPath(currentDay()))
          break
        case 'layout.edit':
          if (active !== undefined && canEditLayout) startLayoutEdit(active.id)
          break
        case 'template.editDay':
          editTemplate('day')
          break
        case 'template.editWeek':
          editTemplate('week')
          break
        case 'account.signOut':
          void signOut()
          break
        case 'editor.toggleCheckbox':
          applyToFocusedEditor(toggleAtCursor)
          break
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
      today,
      navigate,
      signOut,
      editTemplate,
      focusAfterNavigation,
      moveToPage,
      active,
      canEditLayout,
      startLayoutEdit,
      toggleAllDrawers,
      toggleOneDrawer,
      remember,
    ],
  )

  /** Closes Settings for something on the day's page, which takes the focus from there. */
  const leaveSettings = () => {
    forget()
    // Replaced, so that Back does not return to Settings from there.
    void navigate(`/day/${currentDay()}`, { replace: true })
  }

  const busy = paletteOpen || settingsShown || editing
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
      <div className="planner" data-screen={screen}>
        {/* Back or Forward to Settings while an editor is open leads to the day's page. */}
        {settingsOpen && editing && <Navigate to={`/day/${focus}`} replace />}
        {/* Kept while Settings is open: editors, choices and scroll positions stay. */}
        <div className="planner-view" ref={viewRef} hidden={settingsShown}>
          {editingLayout ? (
            // Nothing leads away from the layout being edited.
            <header className="topbar">
              <span className="brand">Agendina</span>
            </header>
          ) : (
            <PlannerContext value={live ? plannerContext : undefined}>
              <MonthPopupContext value={monthPopup}>
                <TopBar focus={focus} weekStrip={layout?.weekStrip === true} onRun={run} />
              </MonthPopupContext>
            </PlannerContext>
          )}
          <main className="pages">
            {!settingsShown && notices}
            {settings !== undefined && editingLayout && (
              <LayoutEditor
                layout={layoutDraft.layout}
                name={layoutDraft.name}
                onRename={changeLayoutName}
                onChange={changeLayoutDraft}
                onCancel={() => {
                  setLayoutDraft(undefined)
                }}
                onSave={() => {
                  const layouts = saveEditedLayout(settings.layouts, {
                    ...layoutDraft,
                    screen: 'desktop',
                  })
                  if (layouts !== settings.layouts) update({ ...settings, layouts })
                  // The saved layout may have other drawers on the same edges: all start closed.
                  if (layoutDraft.editing !== undefined) forgetOpenDrawers(layoutDraft.editing)
                  setLayoutDraft(undefined)
                }}
              />
            )}
            {settings !== undefined && active !== undefined && live && !editingLayout && (
              <PlannerContext value={plannerContext}>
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
                          layouts: resizeLayout(settings.layouts, active.id, splitId, sizes),
                        })
                      }}
                    />
                  )}
                />
              </PlannerContext>
            )}
          </main>
        </div>
        {settingsShown && (
          <SettingsPage
            day={focus}
            category={settingsCategory}
            notices={notices}
            settings={settings}
            onChange={update}
            onEditTemplate={(kind) => {
              leaveSettings()
              run(kind === 'day' ? 'template.editDay' : 'template.editWeek')
            }}
            onEditLayout={(id) => {
              leaveSettings()
              startLayoutEdit(id)
            }}
            onNewLayout={() => {
              leaveSettings()
              startLayoutEdit(undefined)
            }}
            onSignOut={() => void signOut()}
          />
        )}
        {templateEdit !== undefined && plannerContext !== undefined && (
          <PlannerContext value={plannerContext}>
            <TemplateDialog
              key={templateEdit.kind}
              kind={templateEdit.kind}
              from={templateEdit.from}
              onClose={() => {
                setTemplateEdit(undefined)
              }}
            />
          </PlannerContext>
        )}
        {paletteOpen && (
          <CommandPalette
            keymap={keymap}
            isAvailable={(id) => {
              if (id === 'layout.edit') return canEditLayout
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
    </PageFocusContext>
  )
}
