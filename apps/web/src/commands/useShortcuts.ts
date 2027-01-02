import { lookupCommand, type KeymapEntry, type Platform } from '@agendina/core'
import { useEffect } from 'react'
import { usePlatform } from '../app/AppProviders.tsx'
import { isComposing } from '../app/composition.ts'
import { WRITTEN_IN } from '../editor/focusedEditor.ts'
import type { CommandId } from './registry.ts'

/**
 * Runs commands from key presses anywhere on the page, except while typing in a form field. The
 * title of a note is part of its page: the commands of the text editor do not work in it, all
 * others do.
 */
export function useShortcuts(
  keymap: KeymapEntry<CommandId>[],
  run: (id: CommandId) => void,
  enabled: boolean,
) {
  const platform = usePlatform()

  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isFormField(event.target) || isTyping(event, platform)) return
      const context =
        event.target instanceof Element && event.target.closest('[data-editor]') !== null
          ? 'editor'
          : 'global'
      const id = lookupCommand(keymap, event, context, platform)
      if (id === undefined) return
      event.preventDefault()
      run(id)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [keymap, run, enabled, platform])
}

/** Keys of an input method or of AltGr type a character, whatever modifiers they come with. */
function isTyping(event: KeyboardEvent, platform: Platform): boolean {
  // Off a Mac AltGr arrives as Ctrl+Alt. On a Mac some browsers say it of Option, which is for
  // shortcuts there (ADR 0007).
  return isComposing(event) || (platform !== 'mac' && event.getModifierState('AltGraph'))
}

/** Text fields that are not part of a page (search boxes, forms) keep all keys to themselves. */
function isFormField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement) || target.closest(WRITTEN_IN) !== null) return false
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable
  )
}
