import type { UserSettings } from '@agendina/contract'
import {
  MAX_CUSTOM_LAYOUTS,
  activeLayout,
  canAddLayout,
  deleteLayout,
  duplicateLayout,
  layoutsFor,
  selectLayout,
  type Layouts,
  type NamedLayout,
} from '@agendina/core'
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { CheckIcon, PlusIcon } from '../app/icons.tsx'
import { randomId } from '../app/randomId.ts'
import type { UpdateSettings } from '../planner/useSettings.ts'
import { LayoutPreview } from './LayoutPreview.tsx'

interface Props {
  settings: UserSettings
  onChange: UpdateSettings
  /** Edits a layout, and shows it; a preset is duplicated first. */
  onEditLayout: (id: string) => void
  /** Makes a new layout, starting from the one on show. */
  onNewLayout: () => void
  /** The layout whose card gets the focus when the cards come on show. */
  focusLayout?: string | undefined
  onFocused?: (() => void) | undefined
}

/**
 * The named layouts as cards with a miniature of each, to apply, edit, duplicate or delete; the
 * layout editor renames them (ADR 0005). A preset is duplicated to be edited.
 */
export function LayoutSettings({
  settings,
  onChange,
  onEditLayout,
  onNewLayout,
  focusLayout,
  onFocused,
}: Props) {
  const [deleting, setDeleting] = useState<string | undefined>(undefined)
  const listRef = useRef<HTMLUListElement>(null)
  const { layouts } = settings
  const appliedId = activeLayout(layouts, 'desktop').id
  const canAdd = canAddLayout(layouts)
  const changeLayouts = (change: (layouts: Layouts) => Layouts) => {
    onChange((current) => ({ ...current, layouts: change(current.layouts) }))
  }
  /**
   * Makes a change that takes away the button that asked for it, and moves the focus from there
   * to what `target` finds afterwards.
   */
  const changeAndFocus = (change: () => void, target: () => Element | null | undefined) => {
    flushSync(change)
    const element = target()
    if (element instanceof HTMLElement) element.focus()
  }
  // Once, as the cards appear. Before the page looks whether something in it has the focus.
  const focusCard = useEffectEvent(() => {
    if (focusLayout === undefined) return
    const cards = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-layout]') ?? [])]
    cards.find((card) => card.dataset.layout === focusLayout)?.focus()
    onFocused?.()
  })
  useLayoutEffect(() => {
    focusCard()
  }, [])
  const keep = () => {
    const card = listRef.current?.querySelector('[data-confirming]')
    changeAndFocus(
      () => {
        setDeleting(undefined)
      },
      () => card?.querySelector('[data-delete]'),
    )
  }

  // While a deletion is being asked, Escape keeps the layout, wherever the focus is. Listened to
  // before the page does (capture), which leaves Settings on an Escape nothing used.
  useEffect(() => {
    if (deleting === undefined) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      keep()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
    }
  })

  return (
    <>
      <p className="settings-lead">
        Choose which pages are on the screen and how they are arranged.
      </p>
      {!canAdd && (
        <p className="settings-lead">
          You have {MAX_CUSTOM_LAYOUTS} layouts of your own, the most there can be. Delete a layout
          to make another.
        </p>
      )}
      {/* The role: VoiceOver forgets that a list without bullets is one. */}
      <ul className="layout-cards" role="list" aria-label="Layouts" ref={listRef}>
        {layoutsFor(layouts, 'desktop').map((layout) => (
          <LayoutCard
            key={layout.id}
            layout={layout}
            applied={layout.id === appliedId}
            canAdd={canAdd}
            confirming={deleting === layout.id}
            onApply={(card) => {
              changeAndFocus(
                () => {
                  changeLayouts((current) => selectLayout(current, 'desktop', layout.id))
                },
                () => card.querySelector('.layout-applied'),
              )
            }}
            onEdit={() => {
              onEditLayout(layout.id)
            }}
            onDuplicate={(card) => {
              const newId = randomId()
              const duplicate = (current: Layouts) => duplicateLayout(current, layout.id, newId)
              const page = card.closest('main')
              flushSync(() => {
                changeLayouts(duplicate)
              })
              // With no room left, the button that had the focus is disabled.
              if (!canAddLayout(duplicate(layouts))) page?.querySelector<HTMLElement>('h2')?.focus()
            }}
            onAskDelete={() => {
              setDeleting(layout.id)
            }}
            onKeep={keep}
            onDelete={(card) => {
              const page = card.closest('main')
              changeAndFocus(
                () => {
                  setDeleting(undefined)
                  changeLayouts((current) => deleteLayout(current, layout.id))
                },
                () => page?.querySelector('h2'),
              )
            }}
          />
        ))}
        <li className="layout-new">
          <button type="button" disabled={!canAdd} onClick={onNewLayout}>
            <PlusIcon />
            New layout
          </button>
        </li>
      </ul>
    </>
  )
}

interface CardProps {
  layout: NamedLayout
  applied: boolean
  canAdd: boolean
  /** Whether the card is asking to confirm that its layout be deleted. */
  confirming: boolean
  onApply: (card: Element) => void
  onEdit: () => void
  onDuplicate: (card: Element) => void
  onAskDelete: () => void
  onKeep: () => void
  onDelete: (card: Element) => void
}

function LayoutCard({
  layout,
  applied,
  canAdd,
  confirming,
  onApply,
  onEdit,
  onDuplicate,
  onAskDelete,
  onKeep,
  onDelete,
}: CardProps) {
  const titleId = useId()
  const textId = useId()
  const { name, preset } = layout
  const cardOf = (element: Element) => element.closest('li') as Element

  return (
    <li
      className="layout-card"
      data-layout={layout.id}
      tabIndex={-1}
      data-applied={applied || undefined}
      data-confirming={confirming || undefined}
    >
      <LayoutPreview layout={layout.layout} />
      {confirming ? (
        <div
          className="layout-confirm"
          role="alertdialog"
          aria-labelledby={titleId}
          aria-describedby={textId}
        >
          <h3 id={titleId}>Delete “{name}”?</h3>
          <p id={textId}>Only the layout goes. Your writing stays.</p>
          <div className="settings-actions">
            <button type="button" className="button" autoFocus onClick={onKeep}>
              Keep
            </button>
            <button
              type="button"
              className="button danger"
              onClick={(event) => {
                onDelete(cardOf(event.currentTarget))
              }}
            >
              Delete layout
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="layout-card-title">
            <h3>{name}</h3>
            {applied ? (
              <span className="layout-applied" tabIndex={-1}>
                <CheckIcon />
                Applied
              </span>
            ) : (
              <button
                type="button"
                className="button"
                aria-label={`Apply ${name}`}
                onClick={(event) => {
                  onApply(cardOf(event.currentTarget))
                }}
              >
                Apply
              </button>
            )}
          </div>
          <div className="layout-card-actions">
            <button
              type="button"
              className="button quiet"
              aria-label={`${preset ? 'Duplicate and edit' : 'Edit'} ${name}`}
              disabled={preset && !canAdd}
              onClick={onEdit}
            >
              {preset ? 'Duplicate and edit' : 'Edit'}
            </button>
            {!preset && (
              <>
                <button
                  type="button"
                  className="button quiet"
                  aria-label={`Duplicate ${name}`}
                  disabled={!canAdd}
                  onClick={(event) => {
                    onDuplicate(cardOf(event.currentTarget))
                  }}
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  className="button quiet layout-delete"
                  aria-label={`Delete ${name}`}
                  data-delete=""
                  onClick={onAskDelete}
                >
                  Delete
                </button>
              </>
            )}
          </div>
        </>
      )}
    </li>
  )
}
