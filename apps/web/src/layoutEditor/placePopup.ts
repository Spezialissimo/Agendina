export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

interface Placing {
  size: { width: number; height: number }
  /** The selected page, its toolbar and its "add" buttons, which the pop-up keeps off. */
  page: Box
  toolbar: Box
  adds: Box[]
  /** What the pop-up stays inside. */
  bounds: Box
}

/** From the page's foot to the pop-up, inside the page: clear of the "add" button there. */
const FOOT = 24
/** Between a page and a pop-up beside or below it: clear of the "add" button on that side. */
const BESIDE = 24
const UNDER_TOOLBAR = 8

function shared(a: Box, b: Box): number {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left)
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  return width > 0 && height > 0 ? width * height : 0
}

const hasMiddle = (box: Box, of: Box) => {
  const x = (of.left + of.right) / 2
  const y = (of.top + of.bottom) / 2
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
}

/**
 * Where the arrangement pop-up goes: at the foot of its page as drawn; where that would cover a
 * control, below or beside the page. Where no place is clear of everything, one that leaves the
 * toolbar and the middles of the "add" buttons free.
 */
export function placePopup({ size, page, toolbar, adds, bounds }: Placing) {
  const centred = (page.left + page.right - size.width) / 2
  const right = page.right + BESIDE
  const left = page.left - BESIDE - size.width
  const lowest = bounds.bottom - size.height
  const places = [
    [centred, page.bottom - FOOT - size.height],
    [centred, page.bottom + BESIDE],
    [right, toolbar.top],
    [left, toolbar.top],
    [right, lowest],
    [left, lowest],
    [centred, toolbar.bottom + UNDER_TOOLBAR],
    [centred, lowest],
    [bounds.left, lowest],
    [bounds.right - size.width, lowest],
  ] as const
  const within = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))
  const rated = places.map(([x, y]) => {
    const at = {
      left: within(x, bounds.left, bounds.right - size.width),
      top: within(y, bounds.top, lowest),
    }
    const box = { ...at, right: at.left + size.width, bottom: at.top + size.height }
    // In order of importance.
    const cost = [
      shared(box, toolbar),
      adds.filter((add) => hasMiddle(box, add)).length,
      adds.reduce((sum, add) => sum + shared(box, add), 0),
    ]
    return { at, cost }
  })
  const worse = (a: number[], b: number[]) => {
    const i = a.findIndex((value, index) => value !== b[index])
    return i !== -1 && (a[i] ?? 0) > (b[i] ?? 0)
  }
  return rated.reduce((best, next) => (worse(best.cost, next.cost) ? next : best)).at
}
