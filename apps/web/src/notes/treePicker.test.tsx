import { ROOT_NOTE, buildNoteTree, type NoteTree, type TreeNote } from '@agendina/core'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { TreePicker } from './TreePicker.tsx'

/** The notes, made in this order, each with the one it is in; a title is also the key. */
function treeOf(places: Record<string, string>): NoteTree {
  return buildNoteTree(
    Object.entries(places).map(([key, parent], i): TreeNote => ({
      key,
      title: key,
      parentKey: parent === 'Notes' ? ROOT_NOTE : parent,
      createdAt: String(i).padStart(6, '0'),
    })),
  )
}

const TREE = treeOf({
  Apps: 'Notes',
  Agendina: 'Apps',
  Links: 'Agendina',
  Recipes: 'Apps',
  Home: 'Notes',
  Kitchen: 'Home',
  Books: 'Notes',
})

function Picker({
  tree,
  startAt,
  selected,
  refused = {},
}: {
  tree: NoteTree
  startAt?: string
  selected?: string
  refused?: Record<string, string>
}) {
  const [chosen, setChosen] = useState(selected)
  return (
    <TreePicker
      tree={tree}
      startAt={startAt}
      selected={chosen}
      onSelect={setChosen}
      refused={(key) => refused[key]}
    />
  )
}

describe('the tree picker', () => {
  const show = (props: Partial<Parameters<typeof Picker>[0]> = {}) => {
    const user = userEvent.setup()
    const view = render(<Picker tree={TREE} {...props} />)
    return {
      user,
      change: (changed: Partial<Parameters<typeof Picker>[0]>) => {
        view.rerender(<Picker tree={TREE} {...props} {...changed} />)
      },
    }
  }
  const rows = () => screen.getAllByRole('treeitem')
  const names = () => rows().map((each) => each.querySelector('.tree-title')?.textContent)
  const row = (name: string) => screen.getByRole('treeitem', { name })
  const chosen = () => rows().filter((each) => each.getAttribute('aria-selected') === 'true')
  const stops = () => rows().filter((each) => each.tabIndex === 0)

  it('starts with the way to the selected note open, and the rest closed', () => {
    show({ selected: 'Links' })

    expect(names()).toEqual(['Notes', 'Apps', 'Agendina', 'Links', 'Recipes', 'Home', 'Books'])
    expect(row('Links')).toHaveAttribute('aria-selected', 'true')
    expect(row('Home')).toHaveAttribute('aria-expanded', 'false')
    expect(row('Books')).not.toHaveAttribute('aria-expanded')
    expect(row('Links')).toHaveAttribute('aria-level', '4')
  })

  it('starts at another note where nothing is selected yet', () => {
    show({ startAt: 'Agendina' })

    expect(names()).toEqual(['Notes', 'Apps', 'Agendina', 'Recipes', 'Home', 'Books'])
    expect(chosen()).toEqual([])
    expect(stops()).toEqual([row('Agendina')])
  })

  it('says where each note is among those beside it', () => {
    show()

    expect(row('Home')).toHaveAttribute('aria-posinset', '2')
    expect(row('Home')).toHaveAttribute('aria-setsize', '3')
  })

  it('is one stop for Tab, at the note the keys were on last', async () => {
    const { user } = show()
    await user.tab()
    expect(row('Notes')).toHaveFocus()

    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(row('Home')).toHaveFocus()
    expect(stops()).toEqual([row('Home')])

    await user.tab()
    expect(document.body).toHaveFocus()
    await user.tab({ shift: true })
    expect(row('Home')).toHaveFocus()
  })

  it('goes up and down through what shows, and stops at the ends', async () => {
    const { user } = show()
    await user.tab()

    await user.keyboard('{ArrowUp}')
    expect(row('Notes')).toHaveFocus()
    await user.keyboard('{End}')
    expect(row('Books')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(row('Books')).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(row('Home')).toHaveFocus()
    await user.keyboard('{Home}')
    expect(row('Notes')).toHaveFocus()
  })

  it('opens a note with Right, then goes in; Left goes out, then closes it', async () => {
    const { user } = show({ selected: 'Home' })
    await user.tab()

    await user.keyboard('{ArrowRight}')
    expect(row('Home')).toHaveFocus()
    expect(row('Home')).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{ArrowRight}')
    expect(row('Kitchen')).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(row('Kitchen')).toHaveFocus()

    await user.keyboard('{ArrowLeft}')
    expect(row('Home')).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(screen.queryByRole('treeitem', { name: 'Kitchen' })).not.toBeInTheDocument()
    await user.keyboard('{ArrowLeft}')
    expect(row('Notes')).toHaveFocus()
  })

  it('goes to what begins with the letters typed, round the end', async () => {
    const { user } = show({
      tree: treeOf({ Books: 'Notes', Beans: 'Notes', Apps: 'Notes', 'Be quick': 'Notes' }),
    })
    await user.tab()

    await user.keyboard('b')
    expect(row('Books')).toHaveFocus()
    await user.keyboard('b')
    expect(row('Beans')).toHaveFocus()
    await user.keyboard('{Home}be q')
    expect(row('Be quick')).toHaveFocus()
    expect(chosen()).toEqual([])
    await user.keyboard('{Home}{End}b')
    expect(row('Books')).toHaveFocus()
  })

  it.each(['{Enter}', ' '])('chooses with "%s", not by going there', async (key) => {
    const { user } = show()
    await user.tab()

    await user.keyboard('{ArrowDown}')
    expect(chosen()).toEqual([])
    await user.keyboard(key)

    expect(chosen()).toEqual([row('Apps')])
  })

  it('chooses with a click, and opens and closes with the arrow without choosing', async () => {
    const { user } = show()

    await user.click(row('Home'))
    expect(chosen()).toEqual([row('Home')])
    expect(row('Home')).toHaveFocus()
    expect(row('Home')).toHaveAttribute('aria-expanded', 'false')

    await user.click(screen.getByRole('button', { name: 'Open Apps' }))
    expect(names()).toContain('Recipes')
    expect(chosen()).toEqual([row('Home')])
    await user.click(screen.getByRole('button', { name: 'Close Apps' }))
    expect(names()).not.toContain('Recipes')
  })

  it('does not choose a refused note, says why, and still goes through it', async () => {
    const { user } = show({ refused: { Apps: 'Here now' } })
    expect(row('Apps')).toHaveAttribute('aria-disabled', 'true')
    expect(row('Apps')).toHaveAccessibleDescription('Here now')
    expect(row('Home')).not.toHaveAttribute('aria-disabled')

    await user.click(row('Apps'))
    await user.keyboard('{Enter} ')
    expect(chosen()).toEqual([])

    await user.keyboard('{ArrowRight}{ArrowRight}')
    expect(row('Agendina')).toHaveFocus()
  })

  it('leaves keys with a modifier, and those of a composition, alone', async () => {
    const { user } = show()
    await user.tab()

    expect(fireEvent.keyDown(row('Notes'), { key: 'ArrowDown', metaKey: true })).toBe(true)
    fireEvent.keyDown(row('Notes'), { key: 'Enter', isComposing: true })

    expect(row('Notes')).toHaveFocus()
    expect(chosen()).toEqual([])
  })

  it('calls a note without a title "Untitled"', () => {
    show({
      tree: buildNoteTree([{ key: 'new', title: ' ', parentKey: ROOT_NOTE, createdAt: '' }]),
    })

    expect(names()).toEqual(['Notes', 'Untitled'])
  })

  describe('when the notes change', () => {
    it('shows a note renamed or moved, and keeps what was open and the focus', async () => {
      const { user, change } = show({ selected: 'Kitchen' })
      await user.tab()

      change({ tree: treeOf({ Home: 'Notes', Kitchen: 'Home', Plans: 'Home', Apps: 'Home' }) })

      expect(names()).toEqual(['Notes', 'Home', 'Kitchen', 'Plans', 'Apps'])
      expect(row('Kitchen')).toHaveFocus()
    })

    it.each([
      ['is gone', treeOf({ Home: 'Notes' }), 'Notes'],
      ['is in a closed note', treeOf({ Home: 'Notes', Apps: 'Notes', Kitchen: 'Apps' }), 'Apps'],
    ])('keeps the focus in the tree when its note %s', async (_, tree, at) => {
      const { user, change } = show({ selected: 'Kitchen' })
      await user.tab()
      expect(row('Kitchen')).toHaveFocus()

      change({ tree })

      expect(row(at)).toHaveFocus()
      expect(stops()).toEqual([row(at)])
    })

    it('does not take the focus from elsewhere', () => {
      const { change } = show({ selected: 'Kitchen' })

      change({ tree: treeOf({ Home: 'Notes' }) })

      expect(document.body).toHaveFocus()
      expect(stops()).toHaveLength(1)
    })
  })
})
