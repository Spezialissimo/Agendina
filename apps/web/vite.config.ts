import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    // The service worker precaches the app's own files and never touches /api (ADR 0015).
    // Off switch: add `selfDestroying: true` here and deploy (ADR 0015).
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script',
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2,webmanifest}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        importScripts: ['/sw-api-bypass.js'],
        // autoUpdate sets these only with injectRegister 'auto': a new worker takes over at once.
        skipWaiting: true,
        clientsClaim: true,
      },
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
