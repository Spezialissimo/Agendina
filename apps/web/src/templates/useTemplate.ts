import type { NoteKind, PageKind } from '@agendina/contract'
import { skipToken, useQuery } from '@tanstack/react-query'
import { useApi } from '../app/AppProviders.tsx'

export const templateQueryKey = (kind: PageKind) => ['template', kind]

/**
 * The queries of what pages nobody wrote yet start from: below `templateQueryKey`, so reloading
 * the template reloads them too.
 */
export const templateForQueryKey = (kind: PageKind) => [...templateQueryKey(kind), 'for']

/**
 * The template page `key` starts from while nobody wrote it: the revision that applies to it
 * (ADR 0008), `null` when none does, `undefined` while loading. Notes have none, and nothing is
 * asked for them.
 */
export function useTemplateFor(kind: PageKind, key: string) {
  const api = useApi()
  return useQuery({
    queryKey: [...templateForQueryKey(kind), key],
    queryFn: kind === 'note' ? skipToken : () => api.templateFor(kind, key),
    initialData: kind === 'note' ? null : undefined,
  })
}

/** The template for `kind` pages: `null` when there is none, `undefined` while loading. */
export function useTemplate(kind: NoteKind) {
  const api = useApi()
  return useQuery({
    queryKey: templateQueryKey(kind),
    queryFn: () => api.template(kind),
  })
}
