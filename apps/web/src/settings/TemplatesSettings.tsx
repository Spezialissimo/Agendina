import type { NoteKind, Template } from '@agendina/contract'
import { merge3, weekStart, type DayKey } from '@agendina/core'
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
  /** The text into which another device's changes were last merged. */
  merged?: string | undefined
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
  // Whether a confirmed leave is under way, and the wait for the address to settle.
  const leaving = useRef(false)
  const settling = useRef<ReturnType<typeof setTimeout>>(undefined)
  const blocker = useBlocker(
    useCallback(
      ({ nextLocation }: { nextLocation: { pathname: string } }) => {
        const block = atRisk && !staysHere(nextLocation.pathname)
        if (block) leaving.current = false
        return block
      },
      [atRisk, staysHere],
    ),
  )
  const blocked = blocker.state === 'blocked'
  const asking = blocked || pending !== undefined

  // The router takes a render to say it is on its way: a blocked navigation goes ahead only once.
  const proceeded = useRef<Blocker>(undefined)
  const goAhead = () => {
    if (pending !== undefined) pending()
    else if (blocker.state === 'blocked' && proceeded.current !== blocker) {
      proceeded.current = blocker
      // From here on the address is the new page's, also before React has shown it.
      leaving.current = true
      clearTimeout(settling.current)
      blocker.proceed()
    }
    setPending(undefined)
  }

  // A question about signing out stays one: a Back pressed meanwhile is dropped.
  useEffect(() => {
    if (pending !== undefined && blocker.state === 'blocked') blocker.reset()
  }, [pending, blocker])

  // What was saved while the question was open needs no answer any more.
  const answerItself = useEffectEvent(goAhead)
  useEffect(() => {
    // It goes where the user asked to, which is outside React: only the question is cleared.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (asking && !atRisk) answerItself()
  }, [asking, atRisk])

  // The router undoes a blocked Back or Forward by going the other way again. A second Back that
  // arrives before that is done can leave the address behind the page, and have the router ignore
  // the one after: once things are still, the address is put back.
  const { pathname } = useLocation()
  useEffect(() => {
    if (!atRisk) return
    const onPopState = () => {
      clearTimeout(settling.current)
      settling.current = setTimeout(() => {
        const address = window.location.pathname
        if (leaving.current || !address.startsWith('/day/') || staysHere(address)) return
        // Pushed, so that the entry gone back to is there again; it closes the question too.
        void navigate(pathname)
      }, ADDRESS_SETTLES_MS)
    }
    window.addEventListener('popstate', onPopState, true)
    return () => {
      clearTimeout(settling.current)
      window.removeEventListener('popstate', onPopState, true)
    }
  }, [atRisk, staysHere, navigate, pathname])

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
        // An open question stays about what it was asked for.
        if (asking) return
        if (atRisk) setPending(() => action)
        else action()
      },
    }),
    [atRisk, asking],
  )

  return (
    <div className="templates">
      <div className="templates-head">
        {title}
        <div className="template-switch" role="group" aria-label="Template">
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
                merged={state.merged}
                changed={changed.includes(of)}
                saved={!changed.includes(of) && state.saved === contentOf(of)}
                from={state.from ?? (of === 'day' ? day : weekStart(day, weekRule))}
                phase={state.phase}
                autoFocus={of === focusKind}
                onDraft={(text) => {
                  update(of, (current) => {
                    const base = current.draft === undefined ? data : current.draft.base
                    // Back to what was saved, or to what it was changed from: no draft. But not
                    // while a save is on its way, which is about to change what is saved.
                    const { phase } = current
                    const onItsWay =
                      (phase.type === 'saving' && phase.sent !== undefined) ||
                      phase.type === 'template-conflict'
                    const untouched =
                      !onItsWay &&
                      (text === (data?.content ?? '') || text === (base?.content ?? ''))
                    return {
                      ...current,
                      merged: undefined,
                      saved: undefined,
                      draft: untouched ? undefined : { text, base },
                    }
                  })
                }}
                onResolved={(text, base) => {
                  update(of, (current) => ({
                    ...current,
                    merged: undefined,
                    draft: { text, base },
                  }))
                }}
                onDiscard={() => {
                  update(of, (current) => ({ ...current, merged: undefined, draft: undefined }))
                }}
                onSaved={(next, sent) => {
                  update(of, (current) => {
                    const { draft } = current
                    // The text to show: what was stored, with anything typed meanwhile on top
                    // (the server may have merged another device's changes into what was sent).
                    const combined = merge3(sent, draft?.text ?? sent, next.content)
                    // Where that clashes, the old base stays: the next save then asks.
                    if (combined.status === 'conflict') return current
                    const { text } = combined
                    return {
                      ...current,
                      merged: next.content === sent ? undefined : text,
                      draft: text === next.content ? undefined : { text, base: next },
                    }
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
            if (pending !== undefined) {
              setStates(UNTOUCHED)
              setGeneration((n) => n + 1)
            }
            goAhead()
          }}
          onCancel={() => {
            if (pending === undefined && blocker.state === 'blocked') blocker.reset()
            setPending(undefined)
          }}
        />
      )}
    </div>
  )
}
