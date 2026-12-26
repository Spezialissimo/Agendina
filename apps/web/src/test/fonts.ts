import '../fonts.ts'

// Loaded before any test measures: a fallback font differs from one machine to the next.
await Promise.all(
  [
    '17px "Source Serif 4 Variable"',
    'italic 17px "Source Serif 4 Variable"',
    '14px "Inter Variable"',
  ].map((font) => document.fonts.load(font)),
)
await document.fonts.ready
