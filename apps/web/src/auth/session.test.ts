import { expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { Accounts } from './session.ts'

const api = new Api(() => Promise.reject(new Error('Not used')))

it('writes nothing for an account whose signing out fails once another is signed in', () => {
  const accounts = new Accounts()
  const { session } = accounts.enter('one', api)
  session.close()
  accounts.enter('two', api)

  session.reopen()

  expect(session.open).toBe(false)
  expect(session.isAway()).toBe(true)
  expect(accounts.enter('one', api).session).toBe(session)
  expect(session.open).toBe(true)
})

it('writes again for an account whose signing out failed', () => {
  const { session } = new Accounts().enter('one', api)
  session.close()
  expect(session.open).toBe(false)

  session.reopen()

  expect(session.open).toBe(true)
})
