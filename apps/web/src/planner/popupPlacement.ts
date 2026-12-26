const GAP = 8

/**
 * How far right of its button's right edge a pop-up that opens below it has to reach to stay on
 * the screen: 0, the usual place, when it fits left of that edge.
 */
export function popupShift(button: { right: number }, popup: { width: number }): number {
  return Math.max(0, GAP + popup.width - button.right)
}
