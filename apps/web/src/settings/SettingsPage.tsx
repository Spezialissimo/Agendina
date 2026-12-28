import type { NoteKind, UserSettings } from '@agendina/contract'
import type { DayKey } from '@agendina/core'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Link, Navigate, useNavigate } from 'react-router'
import { useLocale, useScreen } from '../app/AppProviders.tsx'
import { ArrowLeftIcon, ChevronRightIcon } from '../app/icons.tsx'
import { useAuthState } from '../auth/authClient.ts'
import type { UpdateSettings } from '../planner/useSettings.ts'
import { GeneralSettings } from './GeneralSettings.tsx'
import { LayoutSettings } from './LayoutSettings.tsx'
import { PagesSettings } from './PagesSettings.tsx'
import { ServerSettings } from './ServerSettings.tsx'
import { TemplatesSettings, type TemplatesHandle } from './TemplatesSettings.tsx'
import { SETTINGS_CATEGORIES, settingsPath, type SettingsCategory } from './settingsPath.ts'
import { weekdayName } from './weekdayName.ts'

interface Props {
  /** The day Settings was opened from, where it leads back. */
  day: DayKey
  /** What the address names; without it the desktop shows General and the phone the list. */
  category: SettingsCategory | undefined
  /** The template the address names; the day's without one. */
  templateKind: NoteKind | undefined
  settings: UserSettings
  onChange: UpdateSettings
  onEditLayout: (id: string) => void
  onNewLayout: () => void
  /** The layout whose card gets the focus, coming back from the layout editor. */
  focusLayout?: string | undefined
  onLayoutFocused?: () => void
  /** Signs out; `leave` asks about what would be lost here, when it is this page's turn. */
  onSignOut: (leave: TemplatesHandle['leave']) => void
  /** Signing out is waiting for the server. */
  signingOut?: boolean
  /** The planner's error messages, hidden with it. */
  notices: ReactNode
}

const TITLES: Record<SettingsCategory, string> = {
  general: 'General',
  layout: 'Layout',
  templates: 'Templates',
  pages: 'Your pages',
  server: 'This server',
}

/**
 * Settings, in place of the planner: its categories beside the one on show, or on the phone a
 * list of them and each on a screen of its own.
 */
export function SettingsPage(props: Props) {
  const { day, category, settings, onSignOut, notices } = props
  const phone = useScreen() === 'phone'
  const locale = useLocale()
  const navigate = useNavigate()
  const role = useAuthState().data?.user?.role
  const pageRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const templatesRef = useRef<TemplatesHandle>(null)

  const inList = phone && category === undefined
  const shown = category ?? 'general'
  const back = phone && !inList ? settingsPath(day) : `/day/${day}`
  // Not while it is not known yet who this is.
  const unavailable =
    (phone && category === 'layout') ||
    (category === 'server' && role !== undefined && role !== 'admin')
  const categories = SETTINGS_CATEGORIES.filter(
    (c) => !(c === 'layout' && phone) && !(c === 'server' && role !== 'admin'),
  )

  // To the heading when Settings opens, and when a change of category took away what had the
  // focus: never to a field, which a stray key would change.
  useEffect(() => {
    if (pageRef.current?.contains(document.activeElement) !== true) headingRef.current?.focus()
  }, [category, phone])

  // Escape does what the back link does, wherever the focus is, unless something used it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      event.preventDefault()
      void navigate(back)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [navigate, back])

  if (unavailable) return <Navigate to={settingsPath(day)} replace />

  const signOut = (className: string) => (
    <button
      type="button"
      className={className}
      // Not `disabled`, which would drop the focus.
      aria-disabled={props.signingOut || undefined}
      onClick={(event) => {
        if (props.signingOut) return
        // Safari does not focus a clicked button, and a question gives the focus back to it.
        event.currentTarget.focus()
        // Asked before signing out, not after.
        onSignOut((action) => {
          if (templatesRef.current === null) action()
          else templatesRef.current.leave(action)
        })
      }}
    >
      {props.signingOut ? 'Signing out…' : 'Sign out'}
    </button>
  )
  /** Keyed, so that a new category's heading is a new one, to be read out when focused. */
  const heading = (Level: 'h1' | 'h2', title: string) => (
    <Level key={title} className="settings-title" ref={headingRef} tabIndex={-1}>
      {title}
    </Level>
  )
  const about: Record<SettingsCategory, string> = {
    general: `Weeks start on ${weekdayName(settings.weekRule.firstDay, locale)}`,
    layout: '',
    templates: 'What new pages start with',
    pages: 'Download everything you wrote',
    server: 'Who can create an account',
  }

  const templates = (Level: 'h1' | 'h2') => (
    <TemplatesSettings
      key={day}
      ref={templatesRef}
      day={day}
      kind={props.templateKind ?? 'day'}
      title={heading(Level, TITLES.templates)}
    />
  )

  // Outside what scrolls: in view wherever the user is, as is what failed (Sign out, a change).
  const messages = <div className="settings-notices">{notices}</div>

  return (
    <div className="settings" ref={pageRef}>
      <header className="settings-top">
        <Link className="button quiet" to={back}>
          <ArrowLeftIcon />
          {!phone ? 'Back to planner' : inList ? 'Planner' : 'Settings'}
        </Link>
      </header>
      {phone ? (
        <main className="settings-screen">
          {messages}
          <div className="settings-scroll">
            {shown !== 'templates' && heading('h1', inList ? 'Settings' : TITLES[shown])}
            {inList ? (
              <>
                <nav className="settings-card settings-list" aria-label="Settings">
                  {categories.map((c) => (
                    <CategoryRow
                      key={c}
                      to={settingsPath(day, c)}
                      title={TITLES[c]}
                      about={about[c]}
                    />
                  ))}
                </nav>
                {signOut('button quiet settings-sign-out')}
              </>
            ) : shown === 'templates' ? (
              templates('h1')
            ) : (
              <div className="settings-card">
                <CategoryContent {...props} category={shown} />
              </div>
            )}
          </div>
        </main>
      ) : (
        <div className="settings-columns">
          <nav className="settings-nav" aria-label="Settings">
            <h1 className="settings-title">Settings</h1>
            {categories.map((c) => (
              // Replaced: Settings is one step in the history, so that Back leaves it.
              <Link
                key={c}
                className="settings-nav-item"
                to={settingsPath(day, c)}
                replace
                aria-current={c === shown ? 'page' : undefined}
              >
                {TITLES[c]}
              </Link>
            ))}
            {signOut('settings-nav-item settings-sign-out')}
          </nav>
          <main className="settings-card settings-panel">
            {messages}
            <div className="settings-scroll">
              {shown === 'templates' ? (
                templates('h2')
              ) : (
                <>
                  {heading('h2', TITLES[shown])}
                  <CategoryContent {...props} category={shown} />
                </>
              )}
            </div>
          </main>
        </div>
      )}
    </div>
  )
}

/** A category in the phone's list: its name, and a line on what is in it. */
function CategoryRow({ to, title, about }: { to: string; title: string; about: string }) {
  const titleId = useId()
  const aboutId = useId()
  return (
    <Link to={to} aria-labelledby={titleId} aria-describedby={aboutId}>
      <span className="settings-list-text">
        <span id={titleId} className="setting-title">
          {title}
        </span>
        <span id={aboutId} className="setting-hint">
          {about}
        </span>
      </span>
      <ChevronRightIcon />
    </Link>
  )
}

function CategoryContent({
  category,
  settings,
  onChange,
  onEditLayout,
  onNewLayout,
  focusLayout,
  onLayoutFocused,
}: Props & { category: Exclude<SettingsCategory, 'templates'> }) {
  switch (category) {
    case 'general':
      return <GeneralSettings settings={settings} onChange={onChange} />
    case 'layout':
      return (
        <LayoutSettings
          settings={settings}
          onChange={onChange}
          onEditLayout={onEditLayout}
          onNewLayout={onNewLayout}
          focusLayout={focusLayout}
          onFocused={onLayoutFocused}
        />
      )
    case 'pages':
      return <PagesSettings />
    case 'server':
      return <ServerSettings />
  }
}
