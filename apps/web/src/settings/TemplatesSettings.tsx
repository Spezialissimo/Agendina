import type { NoteKind, Template } from '@agendina/contract'
import { weekStart, type DayKey } from '@agendina/core'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import { useBlocker, useLocation, useNavigate, type Blocker } from 'react-router'
import { ConfirmDialog } from '../app/ConfirmDialog.tsx'
import { usePlannerContext } from '../planner/PlannerContext.tsx'
import { TemplateEditor, type TemplatePhase } from '../templates/TemplateEditor.tsx'
import { useTemplate } from '../templates/useTemplate.ts'
import { leaveQuestion, type AtStake } from './leaveQuestion.ts'
import { settingsPath } from './settingsPath.ts'

const KINDS = ['day', 'week'] as const

const ADDRESS_SETTLES_MS = 200

export interface TemplatesHandle {
  /** Does `action`, which leaves the templates, after asking if something would be lost. */
  leave: (action: () => void) => void
}

/** What is being done with a template, kept while the other one is on show. */
interface TemplateState {
  /** The text as changed here, and the template it was changed from: the base of the merge. */
  draft?: { text: string; base: Template | null } | undefined
  /** The text as just saved and applied. */
  saved?: string | undefined
  /** The first page to apply to, if another than the day's was picked. */
  from?: DayKey | undefined
  phase: TemplatePhase
}

type States = Record<NoteKind, TemplateState>

const UNTOUCHED: States = {
  day: { phase: { type: 'editing' } },
  week: { phase: { type: 'editing' } },
}

interface Props {
  day: DayKey
  kind: NoteKind
  /** The category's heading, beside which the switch sits. */
  title: ReactNode
  ref: Ref<TemplatesHandle>
}

/**
 * The templates in Settings: the day's or the week's, each with its own unsaved text, which lasts
 * as long as Settings stays on them. Leaving asks first when something would be lost.
 */
export function TemplatesSettings({ day, kind, title, ref }: Props) {
  const navigate = useNavigate()
  const { weekRule } = usePlannerContext()
  const queries = { day: useTemplate('day'), week: useTemplate('week') }
  const switcher = useRef<HTMLDivElement>(null)
  const [states, setStates] = useState(UNTOUCHED)
  // Given up with the drafts, so that an editor left behind reports to nothing.
  const [generation, setGeneration] = useState(0)
  // Sign out, waiting for an answer.
  const [pending, setPending] = useState<() => void>()
  // A command asks for the cursor in the editor; choosing the category does not.
  const focusTemplate = (useLocation().state as { focusTemplate?: boolean } | null)?.focusTemplate
  const [focusKind, setFocusKind] = useState(focusTemplate === true ? kind : undefined)

  const update = (of: NoteKind, change: (state: TemplateState) => TemplateState) => {
    setStates((current) => ({ ...current, [of]: change(current[of]) }))
  }

  const contentOf = (of: NoteKind) => queries[of].data?.content ?? ''
  const changed = KINDS.filter((of) => {
    const draft = states[of].draft
    return draft !== undefined && draft.text !== contentOf(of)
  })
  const atStake: AtStake = {
    changed,
    saving: KINDS.filter((of) => states[of].phase.type === 'saving'),
    undecided: KINDS.flatMap((of) => {
      const { phase } = states[of]
      return phase.type === 'pages' ? [{ kind: of, pages: phase.conflicts.length }] : []
    }),
  }
  const question = leaveQuestion(atStake)
  const atRisk = question !== undefined

  const here = settingsPath(day, 'templates')
  // The day's template, or either by name: the switch between them loses nothing.
  const staysHere = useCallback(
    (pathname: string) =>
      [here, `${here}/day`, `${here}/week`].includes(pathname.replace(/\/$/, '')),
    [here],
  )
  const blocker = useBlocker(
    useCallback(
      ({ nextLocation }: { nextLocation: { pathname: string } }) =>
        atRisk && !staysHere(nextLocation.pathname),
      [atRisk, staysHere],
    ),
  )
  const blocked = blocker.state === 'blocked'
  const asking = blocked || pending !== undefined

  // The router takes a render to say it is on its way: a blocked navigation goes ahead only once.
  const proceeded = useRef<Blocker>(undefined)
  const goAhead = () => {
    if (blocker.state !== 'blocked') pending?.()
    else if (proceeded.current !== blocker) {
      proceeded.current = blocker
      blocker.proceed()
    }
    setPending(undefined)
  }

  // What was saved while the question was open needs no answer any more.
  const answerItself = useEffectEvent(goAhead)
  useEffect(() => {
    // It goes where the user asked to, which is outside React: only the question is cleared.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (asking && !atRisk) answerItself()
  }, [asking, atRisk])

  // The router undoes a blocked Back by going forward again. A second Back that arrives before
  // that is done can leave the address behind the page: once things are still, it is put back.
  const { pathname } = useLocation()
  useEffect(() => {
    if (!blocked) return
    let timer: ReturnType<typeof setTimeout>
    const check = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const address = window.location.pathname
        // Pushed, so that the entry gone back to is there again; it closes the question too.
        if (address.startsWith('/day/') && !staysHere(address)) void navigate(pathname)
      }, ADDRESS_SETTLES_MS)
    }
    check()
    window.addEventListener('popstate', check)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('popstate', check)
    }
  }, [blocked, staysHere, navigate, pathname])

  useEffect(() => {
    if (!atRisk) return
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [atRisk])

  useImperativeHandle(
    ref,
    () => ({
      leave(action) {
        if (atRisk) setPending(() => action)
        else action()
      },
    }),
    [atRisk],
  )

  return (
    <div className="templates">
      <div className="templates-head">
        {title}
        <div className="template-switch" ref={switcher} role="group" aria-label="Template">
          {KINDS.map((of) => (
            <button
              key={of}
              type="button"
              aria-pressed={of === kind}
              onClick={() => {
                setFocusKind(undefined)
                // Replaced: Settings is one step in the history, so that Back leaves it.
                void navigate(settingsPath(day, 'templates', of), { replace: true })
              }}
            >
              {of === 'day' ? 'Day' : 'Week'}
            </button>
          ))}
        </div>
      </div>
      {KINDS.map((of) => {
        const { data, isError, refetch } = queries[of]
        const state = states[of]
        return (
          <div key={`${of}-${String(generation)}`} className="template-pane" hidden={of !== kind}>
            {data !== undefined && (
              <TemplateEditor
                kind={of}
                template={state.draft === undefined ? data : state.draft.base}
                draft={state.draft?.text ?? contentOf(of)}
                changed={changed.includes(of)}
                saved={!changed.includes(of) && state.saved === contentOf(of)}
                from={state.from ?? (of === 'day' ? day : weekStart(day, weekRule))}
                phase={state.phase}
                autoFocus={of === focusKind}
                onDraft={(text) => {
                  update(of, (current) => {
                    const base = current.draft === undefined ? data : current.draft.base
                    // Back to what was saved, or to what it was changed from: no draft.
                    const untouched =
                      text === (data?.content ?? '') || text === (base?.content ?? '')
                    return {
                      ...current,
                      saved: undefined,
                      draft: untouched ? undefined : { text, base },
                    }
                  })
                }}
                onResolved={(text, base) => {
                  update(of, (current) => ({ ...current, draft: { text, base } }))
                }}
                onDiscard={() => {
                  update(of, (current) => ({ ...current, draft: undefined }))
                }}
                onSaved={(next, sent) => {
                  update(of, (current) => {
                    const { draft } = current
                    if (draft === undefined || draft.text === sent) {
                      return { ...current, draft: undefined }
                    }
                    // Typed on meanwhile. After a merge on the server, the old base stays: the
                    // next save then merges again, and keeps what the other device wrote.
                    const base = next.content === sent ? next : draft.base
                    return { ...current, draft: { text: draft.text, base } }
                  })
                }}
                onApplied={(content) => {
                  update(of, (current) => ({ ...current, saved: content }))
                }}
                onFrom={(from) => {
                  update(of, (current) => ({ ...current, from }))
                }}
                onPhase={(change) => {
                  update(of, (current) => ({ ...current, phase: change(current.phase) }))
                }}
                onLeaveText={() => {
                  switcher.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
                }}
              />
            )}
            {isError && data === undefined && (
              <div className="template-failed">
                <p role="alert">
                  The template could not be loaded. Check your connection and try again.
                </p>
                <button type="button" className="button" onClick={() => void refetch()}>
                  Try again
                </button>
              </div>
            )}
          </div>
        )
      })}
      {asking && question !== undefined && (
        <ConfirmDialog
          {...question}
          onConfirm={() => {
            // After a navigation these templates are gone, drafts and all. A sign out may fail and
            // leave them here, so for that they are reset now. (Not before a navigation: the
            // question would look answered by itself, and go ahead twice.)
            if (blocker.state !== 'blocked') {
              setStates(UNTOUCHED)
              setGeneration((n) => n + 1)
            }
            goAhead()
          }}
          onCancel={() => {
            if (blocker.state === 'blocked') blocker.reset()
            setPending(undefined)
          }}
        />
      )}
    </div>
  )
}
