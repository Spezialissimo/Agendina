/** Whether a key belongs to an input method, such as the Enter that ends a word in one. */
export const isComposing = (event: KeyboardEvent): boolean =>
  // Safari ends the composition before the key: only this code tells.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  event.isComposing || event.keyCode === 229
