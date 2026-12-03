import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    // Manifest only for now; the service worker comes with the offline work.
    VitePWA({
      injectRegister: false,
      manifest: {
        name: 'Agendina',
        short_name: 'Agendina',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        theme_color: '#ededed',
        background_color: '#ededed',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
    }),
  ],
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
})
