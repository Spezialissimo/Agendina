import { CreateNoteRequest } from '@agendina/contract'
import { ROOT_NOTE } from '@agendina/core'
import { expect, it } from 'vitest'
import { newNoteKey } from './newNote.ts'

it('makes keys that the server takes, each a new one', () => {
  const keys = Array.from({ length: 200 }, newNoteKey)

  for (const key of keys) {
    const request = { key, title: '', parentKey: ROOT_NOTE }
    expect(CreateNoteRequest.safeParse(request).success).toBe(true)
  }
  expect(new Set(keys).size).toBe(200)
})
