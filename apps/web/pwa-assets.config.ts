import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config'

const paper = '#ededed'

export default defineConfig({
  preset: {
    ...minimal2023Preset,
    transparent: { ...minimal2023Preset.transparent, padding: 0 },
    maskable: {
      ...minimal2023Preset.maskable,
      padding: 0,
      resizeOptions: { background: paper },
    },
    apple: { ...minimal2023Preset.apple, padding: 0, resizeOptions: { background: paper } },
  },
  images: ['public/icon.svg'],
})
