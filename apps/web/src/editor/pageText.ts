import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorView } from '@codemirror/view'
import { livePreviewExtension } from './livePreview.ts'

/** How a page's markdown is read and drawn, whether or not it can be written in. */
export const pageText = [
  markdown({ base: markdownLanguage }),
  livePreviewExtension,
  EditorView.lineWrapping,
]
