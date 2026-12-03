// Imported by the generated service worker (vite.config.ts). Requests to /api skip the worker
// entirely where the browser supports static routing (Chromium): there, a keepalive save sent as
// the page closes is otherwise lost when it has to pass through the worker (ADR 0015).
self.addEventListener('install', (event) => {
  if ('addRoutes' in event && 'URLPattern' in self) {
    event.waitUntil(
      event.addRoutes([
        { condition: { urlPattern: new URLPattern({ pathname: '/api/*' }) }, source: 'network' },
      ]),
    )
  }
})
