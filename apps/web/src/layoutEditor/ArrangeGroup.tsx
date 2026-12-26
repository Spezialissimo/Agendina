import { arrangeGroup, groupOf, type Arrangement } from '@agendina/core'
import { useEditor } from './editorContext.ts'
import { listNames, namesIn } from './placeName.ts'
import { useArrangePlace } from './useArrangePlace.ts'

/** How a group can be arranged, each with a drawing of it on a 16px grid. */
const ARRANGEMENTS: { label: string; path: string; arrangement: Arrangement }[] = [
  {
    label: 'Side by side',
    path: 'M2.5 3h4.5v10H2.5zM9 3h4.5v10H9z',
    arrangement: { type: 'split', direction: 'row' },
  },
  {
    label: 'Stacked',
    path: 'M2.5 2.5h11v4.5h-11zM2.5 9h11v4.5h-11z',
    arrangement: { type: 'split', direction: 'column' },
  },
  {
    label: 'One at a time, side by side',
    path: 'M2.5 3h7.5v10H2.5zM12 3v10M14 3v10',
    arrangement: { type: 'accordion', direction: 'row' },
  },
  {
    label: 'One at a time, stacked',
    path: 'M2.5 2.5h11v7h-11zM2.5 12h11M2.5 14h11',
    arrangement: { type: 'accordion', direction: 'column' },
  },
]

/**
 * The ways to arrange the innermost group of the page `panelId`, over its frame. A page alone in
 * its area has none.
 */
export function ArrangeGroup({ panelId }: { panelId: string }) {
  const { layout, arrange } = useEditor()
  const group = groupOf(layout, panelId)
  const popup = useArrangePlace()

  if (group === undefined || group.children.length < 2) return null
  const title = `Arrange with ${listNames(namesIn(layout, group, panelId))}`
  return (
    <div className="editor-arrange-room">
      <div
        ref={popup}
        className="popup editor-arrange"
        role="group"
        aria-label={title}
        data-control
      >
        <p aria-hidden="true">{title}</p>
        <div className="editor-arrange-choices">
          {ARRANGEMENTS.map(({ label, path, arrangement }) => (
            <button
              key={label}
              type="button"
              aria-pressed={
                group.type === arrangement.type && group.direction === arrangement.direction
              }
              onClick={() => {
                arrange(arrangeGroup(layout, group.id, arrangement), panelId)
              }}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={path} />
              </svg>
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
