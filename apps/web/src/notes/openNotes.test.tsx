import { ROOT_NOTE, type DayKey } from '@agendina/core'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { createMemoryRouter, NavigationType, RouterProvider } from 'react-router'
import { afterEach, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { forgetOpenNotes, OpenNotesContext, useOpenNotesActions } from './openNotes.ts'

const PLAN = '3f2a0000-0000-4000-8000-000000000002'

afterEach(() => {
  localStorage.clear()
  forgetOpenNotes()
})

it('adds nothing to the history for the note that is on show already', async () => {
  let entries = 0
  const here = {
    layoutId: 'one',
    shown: new Map(),
    currentDay: () => '2026-10-26' as DayKey,
    deletedPins: new Set<string>(),
    setPinDeleted: () => undefined,
    onGone: () => undefined,
  }
  const wrapper = ({ children }: { children: ReactNode }) => {
    const router = createMemoryRouter([
      { path: '*', element: <OpenNotesContext value={here}>{children}</OpenNotesContext> },
    ])
    router.subscribe(({ historyAction }) => {
      if (historyAction === NavigationType.Push) entries++
    })
    return (
      <AppProviders
        api={new Api(() => Promise.reject(new Error('offline')))}
        currentPath={() => router.state.location.pathname}
        currentState={() => router.state.location.state as unknown}
      >
        <RouterProvider router={router} />
      </AppProviders>
    )
  }
  const { result } = renderHook(() => useOpenNotesActions(), { wrapper })

  await act(async () => {
    result.current.showAt('browser', ROOT_NOTE)
    await Promise.resolve()
  })
  expect(entries).toBe(0)

  for (let i = 0; i < 2; i++) {
    await act(async () => {
      result.current.showAt('browser', PLAN)
      await Promise.resolve()
    })
  }
  expect(entries).toBe(1)
  expect(result.current.now().browser).toBe(PLAN)
})
