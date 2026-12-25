import type { NoteKind } from '@agendina/contract'

/** What leaving the templates now would lose. */
export interface AtStake {
  /** The templates with changes not saved. */
  changed: NoteKind[]
  /** The templates being saved and applied. */
  saving: NoteKind[]
  /** The saved templates with pages that still need a decision, and how many pages. */
  undecided: { kind: NoteKind; pages: number }[]
}

export interface LeaveQuestion {
  title: string
  text: string
  confirm: string
  cancel: string
}

const templates = (kinds: NoteKind[]) =>
  `${kinds.join(' and ')} template${kinds.length > 1 ? 's' : ''}`

/** What to ask before leaving; undefined when nothing would be lost. */
export function leaveQuestion({ changed, saving, undecided }: AtStake): LeaveQuestion | undefined {
  const sentences: string[] = []
  if (saving.length > 0) {
    const verb = saving.length > 1 ? 'are' : 'is'
    sentences.push(
      `The ${templates(saving)} ${verb} still being saved. If you leave now and saving fails, your changes will be lost, and pages that need a decision will be left as they are.`,
    )
  }
  for (const { kind, pages } of undecided) {
    sentences.push(
      pages === 1
        ? `The ${kind} template is saved, but 1 page still needs a decision. It will be left as it is.`
        : `The ${kind} template is saved, but ${String(pages)} pages still need a decision. They will be left as they are.`,
    )
  }
  if (changed.length > 0) {
    sentences.push(`Your changes to the ${templates(changed)} will be lost.`)
  }
  if (sentences.length === 0) return undefined
  const text = sentences.join(' ')
  if (saving.length > 0) {
    return { title: 'Leave while saving?', text, confirm: 'Leave anyway', cancel: 'Stay' }
  }
  if (changed.length > 0) {
    return {
      title: 'Leave without saving?',
      text,
      confirm: 'Leave without saving',
      cancel: 'Keep editing',
    }
  }
  const one = undecided.length === 1 && undecided[0]?.pages === 1
  return {
    title: 'Leave without deciding?',
    text,
    confirm: one ? 'Leave it as it is' : 'Leave them as they are',
    cancel: 'Keep deciding',
  }
}
