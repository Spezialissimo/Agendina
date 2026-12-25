import { type AuthState, type NoteKind, type UserSettings } from '@agendina/contract'
import {
  MAX_CUSTOM_LAYOUTS,
  activeLayout,
  addDays,
  layoutsFor,
  canAddLayout,
  deleteLayout,
  selectLayout,
  type WeekRule,
  type Weekday,
} from '@agendina/core'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useApi, useLocale, useScreen } from '../app/AppProviders.tsx'
import { AUTH_QUERY, useAuthState } from '../auth/AuthGate.tsx'
import { format } from '../planner/weeks.ts'
import { LayoutPreview } from './LayoutPreview.tsx'

interface Props {
  settings: UserSettings
  onChange: (settings: UserSettings) => void
  onEditTemplate: (kind: NoteKind) => void
  /** Edits a layout, and shows it; a preset is duplicated first. */
  onEditLayout: (id: string) => void
  /** Makes a new layout, starting from the one on show. */
  onNewLayout: () => void
  onClose: () => void
  /** The planner's error messages, hidden with it. */
  notices: ReactNode
}

const WEEKDAYS: Weekday[] = [1, 2, 3, 4, 5, 6, 7]
// Monday 26 October 2026, to name the weekdays in the UI language.
const A_MONDAY = '2026-10-26'

const NUMBERING: { minimalDays: WeekRule['minimalDays']; label: string }[] = [
  { minimalDays: 4, label: 'First week with 4 days (ISO)' },
  { minimalDays: 1, label: 'Week with January 1' },
]

/** The user's preferences; changes apply right away and are saved shortly after. */
export function SettingsDialog({
  settings,
  onChange,
  onEditTemplate,
  onEditLayout,
  onNewLayout,
  onClose,
  notices,
}: Props) {
  const locale = useLocale()
  const screen = useScreen()
  const titleId = useId()
  const { weekRule } = settings
  const setWeekRule = (rule: Partial<WeekRule>) => {
    onChange({ ...settings, weekRule: { ...weekRule, ...rule } })
  }
  const numbering = NUMBERING.some((n) => n.minimalDays === weekRule.minimalDays)
    ? NUMBERING
    : [
        ...NUMBERING,
        {
          minimalDays: weekRule.minimalDays,
          label: `First week with ${String(weekRule.minimalDays)} days`,
        },
      ]

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }

  return (
    <div className="palette-backdrop dialog-backdrop" onPointerDown={onClose}>
      <div
        className="popup settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          event.stopPropagation()
        }}
      >
        <header className="settings-header">
          <h2 id={titleId}>Settings</h2>
          <button type="button" className="button quiet" onClick={onClose}>
            Close
          </button>
        </header>
        {notices}
        <fieldset>
          <legend>Weeks</legend>
          <label>
            Weeks start on
            <select
              className="field-control"
              autoFocus
              value={weekRule.firstDay}
              onChange={(event) => {
                setWeekRule({ firstDay: Number(event.target.value) as Weekday })
              }}
            >
              {WEEKDAYS.map((day) => (
                <option key={day} value={day}>
                  {format(addDays(A_MONDAY, day - 1), locale, { weekday: 'long' })}
                </option>
              ))}
            </select>
          </label>
          <label>
            Week 1 is
            <select
              className="field-control"
              value={weekRule.minimalDays}
              onChange={(event) => {
                setWeekRule({
                  minimalDays: Number(event.target.value) as WeekRule['minimalDays'],
                })
              }}
            >
              {numbering.map(({ minimalDays, label }) => (
                <option key={minimalDays} value={minimalDays}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        {screen === 'desktop' && (
          <LayoutSettings
            settings={settings}
            onChange={onChange}
            onEditLayout={onEditLayout}
            onNewLayout={onNewLayout}
          />
        )}
        <fieldset>
          <legend>Templates</legend>
          <p>New pages start from their template.</p>
          <div className="settings-actions">
            {(['day', 'week'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                className="button"
                onClick={() => {
                  onEditTemplate(kind)
                }}
              >
                Edit {kind} template
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>Your pages</legend>
          <p>
            <a href="/api/export" download>
              Download all pages
            </a>{' '}
            <span>as markdown files in a zip</span>
          </p>
        </fieldset>
        <SignupSetting />
      </div>
    </div>
  )
}

/**
 * The named layouts as cards with a miniature of each: clicking one shows it, its buttons edit
 * and delete it; the layout editor renames it (ADR 0005). A preset is duplicated to be edited.
 */
function LayoutSettings({
  settings,
  onChange,
  onEditLayout,
  onNewLayout,
}: Pick<Props, 'settings' | 'onChange' | 'onEditLayout' | 'onNewLayout'>) {
  const group = useId()
  const [deleting, setDeleting] = useState<string | undefined>(undefined)
  const { layouts } = settings
  const activeId = activeLayout(layouts, 'desktop').id
  const canAdd = canAddLayout(layouts)
  const setLayouts = (next: typeof layouts) => {
    if (next !== layouts) onChange({ ...settings, layouts: next })
  }

  return (
    <fieldset>
      <legend>Layout</legend>
      <p>Choose which pages are on the screen and how they are arranged.</p>
      <div role="radiogroup" aria-label="Layouts" className="layout-cards">
        {layoutsFor(layouts, 'desktop').map((layout) => (
          <div
            key={layout.id}
            className="layout-card"
            data-active={layout.id === activeId || undefined}
            data-confirming={deleting === layout.id || undefined}
          >
            <div className="layout-card-title">
              <span className="layout-card-name">{layout.name}</span>
              {layout.preset && <span className="layout-card-tag">Preset</span>}
            </div>
            <div className="layout-card-body">
              <label className="layout-card-choice">
                <input
                  type="radio"
                  name={group}
                  aria-label={layout.name}
                  checked={layout.id === activeId}
                  onChange={() => {
                    setLayouts(selectLayout(layouts, 'desktop', layout.id))
                  }}
                />
                <LayoutPreview layout={layout.layout} />
              </label>
              <div className="layout-card-actions">
                {deleting === layout.id ? (
                  <>
                    <span>Delete {layout.name}?</span>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => {
                        setDeleting(undefined)
                        setLayouts(deleteLayout(layouts, layout.id))
                      }}
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      autoFocus
                      onClick={() => {
                        setDeleting(undefined)
                      }}
                    >
                      Keep
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      aria-label={`${layout.preset ? 'Duplicate and edit' : 'Edit'} ${layout.name}`}
                      disabled={layout.preset && !canAdd}
                      onClick={() => {
                        onEditLayout(layout.id)
                      }}
                    >
                      {layout.preset ? 'Duplicate and edit' : 'Edit'}
                    </button>
                    {!layout.preset && (
                      <button
                        type="button"
                        className="danger"
                        aria-label={`Delete ${layout.name}`}
                        onClick={() => {
                          setDeleting(layout.id)
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        ))}
        <button
          type="button"
          className="layout-card layout-card-new"
          disabled={!canAdd}
          onClick={onNewLayout}
        >
          <span aria-hidden="true">+</span> New layout
        </button>
      </div>
      {!canAdd && (
        <p>
          You have {MAX_CUSTOM_LAYOUTS} layouts of your own, the most there can be. Delete a layout
          to make another.
        </p>
      )}
    </fieldset>
  )
}

/** For the admin: whether anyone can create an account on this instance. */
function SignupSetting() {
  const api = useApi()
  const queryClient = useQueryClient()
  const auth = useAuthState()
  const save = useMutation({
    mutationFn: (signupOpen: boolean) => api.setInstanceSettings({ signupOpen }),
    onSuccess: ({ signupOpen }) => {
      queryClient.setQueryData<AuthState>(AUTH_QUERY, (state) =>
        state === undefined ? state : { ...state, signupOpen },
      )
    },
  })
  if (auth.data?.user?.role !== 'admin') return null
  return (
    <fieldset>
      <legend>This server</legend>
      <label className="settings-check">
        <input
          type="checkbox"
          checked={auth.data.signupOpen}
          disabled={save.isPending}
          onChange={(event) => {
            save.mutate(event.target.checked)
          }}
        />
        Anyone can create an account
      </label>
      {save.isError && <p role="alert">The change could not be saved. Try again.</p>}
    </fieldset>
  )
}
