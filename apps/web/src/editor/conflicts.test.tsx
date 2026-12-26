import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { editorText, replaceText } from '../test/editor.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'

const TODAY = 'Monday, October 26, 2026'

describe('resolving a conflict', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
  })

  afterEach(async () => {
    await server.close()
  })

  /** Opens today's page on `base`, lets "another device" save `theirs`, then types `mine`. */
  const conflict = async (base: string, theirs: string, mine: string) => {
    await api.saveNote('day', '2026-10-26', base, 0)
    const view = renderApp(server, '/day/2026-10-26')
    const textbox = await screen.findByRole('textbox', { name: TODAY })
    await waitFor(() => {
      expect(editorText(textbox)).toBe(base)
    })
    await api.saveNote('day', '2026-10-26', theirs, 1)
    replaceText(textbox, mine)
    const resolver = await screen.findByRole(
      'group',
      { name: 'This page also changed on another device' },
      { timeout: 3000 },
    )
    return { ...view, resolver }
  }
  const stored = async () => (await api.getNote('day', '2026-10-26'))?.content
  const editor = () => screen.findByRole('textbox', { name: TODAY })

  it('shows both versions of each clashing part, keeping both by default', async () => {
    const { resolver } = await conflict('Run 5km', 'Run 10km', 'Run 8km')

    const choice = within(resolver).getByRole('radiogroup', { name: 'Change 1 of 1' })
    expect(within(choice).getByRole('radio', { name: /Keep mine/ })).toHaveAccessibleDescription(
      'Run 8km',
    )
    expect(
      within(choice).getByRole('radio', { name: /Keep the other version/ }),
    ).toHaveAccessibleDescription('Run 10km')
    expect(within(choice).getByRole('radio', { name: /Keep both/ })).toBeChecked()
  })

  it.each([
    ['Keep mine', 'Run 8km'],
    ['Keep the other version', 'Run 10km'],
    ['Keep both', 'Run 8km\nRun 10km'],
  ])('%s', async (option, expected) => {
    const { user, resolver } = await conflict('Run 5km', 'Run 10km', 'Run 8km')

    await user.click(within(resolver).getByRole('radio', { name: new RegExp(option) }))
    await user.click(within(resolver).getByRole('button', { name: 'Save page' }))

    expect(editorText(await editor())).toBe(expected)
    await waitFor(async () => {
      expect(await stored()).toBe(expected)
    })
    await waitFor(() => {
      expect(
        within(screen.getByRole('region', { name: TODAY })).getByRole('status'),
      ).toHaveTextContent('Saved')
    })
  })

  it('decides each clashing part separately and keeps the lines around them', async () => {
    const { user, resolver } = await conflict(
      'a\nb\nc\nd\ne',
      'a\nB-other\nc\nD-other\ne',
      'a\nB-mine\nc\nD-mine\ne',
    )

    expect(within(resolver).getAllByRole('radiogroup')).toHaveLength(2)
    expect(within(resolver).getByText('c')).toBeInTheDocument()
    await user.click(
      within(within(resolver).getByRole('radiogroup', { name: 'Change 1 of 2' })).getByRole(
        'radio',
        { name: /Keep mine/ },
      ),
    )
    await user.click(
      within(within(resolver).getByRole('radiogroup', { name: 'Change 2 of 2' })).getByRole(
        'radio',
        { name: /Keep the other version/ },
      ),
    )
    await user.click(within(resolver).getByRole('button', { name: 'Save page' }))

    await waitFor(async () => {
      expect(await stored()).toBe('a\nB-mine\nc\nD-other\ne')
    })
  })

  it('can discard my version and take the other one', async () => {
    const { user, resolver } = await conflict('Run 5km', 'Run 10km', 'Run 8km')

    await user.click(within(resolver).getByRole('button', { name: 'Discard my version' }))

    expect(editorText(await editor())).toBe('Run 10km')
    expect(await stored()).toBe('Run 10km')
  })

  const option = (resolver: HTMLElement, name: string, change = 'Change 1 of 1') =>
    within(within(resolver).getByRole('radiogroup', { name: change })).getByRole('radio', { name })

  it('keeps the page formatted', async () => {
    const { resolver } = await conflict(
      '## Today\n\n- [ ] Call Anna\n\nRun **5km**',
      '## Today\n\n- [ ] Call Anna\n\nRun **10km**',
      '## Today\n\n- [ ] Call Anna\n\nRun **8km**',
    )

    expect(within(resolver).getByText('Today')).toBeInTheDocument()
    expect(within(resolver).getByRole('checkbox', { name: 'Not done' })).toBeInTheDocument()
    expect(resolver.textContent).not.toMatch(/##|- \[|\*\*/)
    expect(option(resolver, 'Keep mine')).toHaveAccessibleDescription('Run 8km')
  })

  it('names the checkboxes of an option by whether the to-do is done', async () => {
    const { resolver } = await conflict('- [ ] Call Anna', '- [ ] Call Ben', '- [x] Call Anna')

    const described = (name: string) => {
      const id = option(resolver, name).getAttribute('aria-describedby') ?? ''
      return within(document.getElementById(id) as HTMLElement).getByRole('checkbox')
    }
    expect(described('Keep mine')).toHaveAccessibleName('Done')
    expect(described('Keep the other version')).toHaveAccessibleName('Not done')
  })

  it('counts the choices left, the one already selected included', async () => {
    const { user, resolver } = await conflict(
      'a\nb\nc\nd\ne',
      'a\nB-other\nc\nD-other\ne',
      'a\nB-mine\nc\nD-mine\ne',
    )
    const count = () => resolver.querySelector('.conflict-count')

    expect(count()).toHaveTextContent('2 choices to make on this page')
    expect(count()).toHaveAttribute('aria-live', 'polite')
    await user.click(option(resolver, 'Keep both', 'Change 1 of 2'))
    expect(count()).toHaveTextContent('1 choice to make on this page')
    await user.click(option(resolver, 'Keep mine', 'Change 1 of 2'))
    expect(count()).toHaveTextContent('1 choice to make on this page')
    option(resolver, 'Keep both', 'Change 2 of 2').focus()
    await user.keyboard(' ')
    expect(count()).toHaveTextContent('All choices made')
  })

  it('goes to the next open clash from the count', async () => {
    const { user, resolver } = await conflict(
      'a\nb\nc\nd\ne',
      'a\nB-other\nc\nD-other\ne',
      'a\nB-mine\nc\nD-mine\ne',
    )
    const next = () => within(resolver).getByRole('button', { name: /to make on this page/ })
    const checked = (change: string) => option(resolver, 'Keep both', change)

    await user.click(next())
    expect(checked('Change 1 of 2')).toHaveFocus()
    await user.click(next())
    expect(checked('Change 2 of 2')).toHaveFocus()
    // Around, and past the ones decided.
    await user.click(next())
    expect(checked('Change 1 of 2')).toHaveFocus()
    await user.keyboard(' ')
    await user.click(next())
    expect(checked('Change 2 of 2')).toHaveFocus()
    await user.keyboard(' ')
    expect(within(resolver).queryByRole('button', { name: /to make on this page/ })).toBeNull()
    expect(resolver.querySelector('.conflict-count')).toHaveTextContent('All choices made')
  })

  it.each(['Save page', 'Discard my version'])(
    'puts the cursor in the page after %s',
    async (name) => {
      const { user, resolver } = await conflict('Run 5km', 'Run 10km', 'Run 8km')
      // The screen itself takes no focus when it appears.
      expect(resolver).not.toContainElement(document.activeElement as HTMLElement)

      await user.click(within(resolver).getByRole('button', { name }))

      expect(await editor()).toHaveFocus()
    },
  )

  it('leaves the focus alone when a finger saved, so that no keyboard comes up', async () => {
    const { user, resolver } = await conflict('Run 5km', 'Run 10km', 'Run 8km')

    await user.pointer({
      keys: '[TouchA]',
      target: within(resolver).getByRole('button', { name: 'Save page' }),
    })

    expect(await editor()).not.toHaveFocus()
  })

  it('saves at any time, keeping both where nothing was chosen', async () => {
    const { user, resolver } = await conflict('a\nb\nc', 'a\nB-other\nc', 'a\nB-mine\nc')

    await user.click(within(resolver).getByRole('button', { name: 'Save page' }))

    await waitFor(async () => {
      expect(await stored()).toBe('a\nB-mine\nB-other\nc')
    })
  })

  it('takes a click on the text of an option as choosing it', async () => {
    const { user, resolver } = await conflict('Run 5km', 'Run 10km', 'Run 8km')

    await user.click(within(resolver).getAllByText('8km', { selector: 'mark' })[0] as HTMLElement)

    expect(option(resolver, 'Keep mine')).toBeChecked()
    expect(option(resolver, 'Keep mine')).toHaveFocus()
  })

  it('shows lines that one side removed', async () => {
    const { resolver } = await conflict('a\nb\nc', 'a\nc', 'a\nB\nc')

    expect(option(resolver, 'Keep the other version')).toHaveAccessibleDescription(
      'Nothing: these lines were removed',
    )
    expect(option(resolver, 'Keep both')).toHaveAccessibleDescription('B')
  })

  it('says when the two differ in spaces only', async () => {
    const { resolver } = await conflict('a b', 'a   b', 'a  b')

    const change = within(resolver).getByRole('radiogroup', { name: 'Change 1 of 1' })
    expect(change).toHaveAccessibleDescription('The only difference is in spaces or line breaks.')
    expect(resolver.querySelector('mark')).toBeNull()
  })

  it.each([
    ['only the address differs', '[the list]', '[the list]'],
    ['the text differs too', '[my list]', '[their list]'],
  ])('shows the address of a link after it, where %s', async (_, mine, theirs) => {
    const { resolver } = await conflict(
      'Shop',
      `Shop ${theirs}(https://theirs.example/x)`,
      `Shop ${mine}(https://mine.example/x)`,
    )

    // jsdom leaves spaces out between elements: the browser test checks them.
    const read = (label: string, host: string) =>
      `${label.slice(1, -1).replace(' ', ' ?')} ?\\(https://${host}\\.example/x\\)`
    expect(option(resolver, 'Keep mine')).toHaveAccessibleDescription(
      new RegExp(`^Shop ${read(mine, 'mine')}$`),
    )
    expect(option(resolver, 'Keep the other version')).toHaveAccessibleDescription(
      new RegExp(`^Shop ${read(theirs, 'theirs')}$`),
    )
    expect(option(resolver, 'Keep both')).toHaveAccessibleDescription(
      new RegExp(`${read(mine, 'mine')}.*${read(theirs, 'theirs')}`),
    )
    const addresses = [...resolver.querySelectorAll('.cm-link-address')]
    expect(addresses).toHaveLength(4)
    for (const address of addresses) expect(address.querySelector('mark')).not.toBeNull()
    // The lines around the clash have no address added.
    expect(resolver.querySelector('.conflict-page > .markdown-view .cm-link-address')).toBeNull()
  })

  it('says when keeping both breaks a table, and saves both all the same', async () => {
    const table = (name: string) => `| ${name} | Mo |\n|---|---|\n| Squat | a |`
    const { user, resolver } = await conflict(table('Exercise'), table('Lift'), table('Move'))

    expect(option(resolver, 'Keep both')).toHaveAccessibleDescription(
      /^Keeping both breaks this table\./,
    )
    expect(option(resolver, 'Keep mine')).not.toHaveAccessibleDescription(/breaks/)
    await user.click(within(resolver).getByRole('button', { name: 'Save page' }))

    await waitFor(async () => {
      expect(await stored()).toBe('| Move | Mo |\n| Lift | Mo |\n|---|---|\n| Squat | a |')
    })
  })

  it('saves exactly the chosen text of a clash inside a table', async () => {
    const table = (squat: string) =>
      `## Training\n\n| Exercise | Mo |\n|----------|:--:|\n${squat}\n| Row      | [ ] |\n\nEnd  `
    const { user, resolver } = await conflict(
      table('| Squat | [ ] |'),
      table('| Back squat   | [ ] |'),
      table('|Front squat|[x]|'),
    )

    for (const name of ['Keep mine', 'Keep the other version']) {
      expect(option(resolver, name)).toHaveAccessibleDescription(/^Exercise ?Mo/)
    }
    await user.click(option(resolver, 'Keep mine'))
    await user.click(within(resolver).getByRole('button', { name: 'Save page' }))

    await waitFor(async () => {
      expect(await stored()).toBe(table('|Front squat|[x]|'))
    })
  })

  it('asks again if the page changes once more before saving the resolution', async () => {
    const { user, resolver } = await conflict('Run 5km', 'Run 10km', 'Run 8km')

    await api.saveNote('day', '2026-10-26', 'Run 12km', 2)
    await user.click(within(resolver).getByRole('radio', { name: /Keep mine/ }))
    await user.click(within(resolver).getByRole('button', { name: 'Save page' }))

    const again = await screen.findByRole('group', {
      name: 'This page also changed on another device',
    })
    expect(
      within(again).getByRole('radio', { name: /Keep the other version/ }),
    ).toHaveAccessibleDescription('Run 12km')
    expect(await stored()).toBe('Run 12km')
  })
})
