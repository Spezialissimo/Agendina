import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useSession } from '../auth/session.ts'
import { useBlocker, useLocation, useNavigate, type Blocker } from 'react-router'

const ADDRESS_SETTLES_MS = 200

interface Options {
  /** Whether leaving now would lose something. */
  atRisk: boolean
  /** Whether the address `pathname` keeps what is at risk on screen. Must be stable. */
  staysHere: (pathname: string) => boolean
}

/**
 * Asks before something at risk is left: any navigation elsewhere (also Back and Forward),
 * closing the tab, and actions passed to `leave`. The caller shows the question while `asking`.
 */
export function useLeaveGuard({ atRisk, staysHere }: Options) {
  const navigate = useNavigate()
  // An action that leaves (Sign out), waiting for an answer.
  const [pending, setPending] = useState<() => void>()
  // Whether a confirmed leave is under way, and the wait for the address to settle.
  const leaving = useRef(false)
  const settling = useRef<ReturnType<typeof setTimeout>>(undefined)
  const released = useRef(false)
  const blocker = useBlocker(
    useCallback(
      ({ nextLocation }: { nextLocation: { pathname: string } }) => {
        const block = atRisk && !released.current && !staysHere(nextLocation.pathname)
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

  // A question about an action stays one: a Back pressed meanwhile is dropped.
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

  const { drafts } = useSession()
  useEffect(() => {
    if (!atRisk) return
    const draft = {}
    drafts.add(draft)
    return () => {
      drafts.delete(draft)
    }
  }, [atRisk, drafts])

  useEffect(() => {
    if (!atRisk) return
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!released.current) event.preventDefault()
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [atRisk])

  return {
    asking,
    /** Whether the question is about an action passed to `leave`, not a navigation. */
    aboutAction: pending !== undefined,
    /** Does `action`, which leaves, after asking if something would be lost. */
    leave: (action: () => void) => {
      // An open question stays about what it was asked for.
      if (asking) return
      if (atRisk) setPending(() => action)
      else action()
    },
    /** The answer "leave". */
    goAhead,
    /** The answer "stay". */
    stay: () => {
      if (pending === undefined && blocker.state === 'blocked') blocker.reset()
      setPending(undefined)
    },
    /** Nothing is asked any more: for Save and Cancel, which leave on purpose. */
    release: () => {
      released.current = true
      leaving.current = true
      clearTimeout(settling.current)
    },
  }
}
