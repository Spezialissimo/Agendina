import { UNTITLED } from '@agendina/core'

export { UNTITLED }

/** What a note is called where its title shows. */
export const titleOf = ({ title }: { title: string | null }) =>
  title === null || title.trim() === '' ? UNTITLED : title
