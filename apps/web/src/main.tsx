import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider, createBrowserRouter } from 'react-router'
import { AppProviders } from './app/AppProviders.tsx'
import { routes } from './app/routes.tsx'
import { blurWhenKeyboardCloses } from './editor/softKeyboard.ts'
import './fonts.ts'
import './styles.css'

const root = document.getElementById('root')
if (root === null) throw new Error('Missing #root element')

const router = createBrowserRouter(routes)
blurWhenKeyboardCloses()

createRoot(root).render(
  <StrictMode>
    <AppProviders
      currentPath={() => router.state.location.pathname}
      currentState={() => router.state.location.state as unknown}
      onNavigation={(listener) => router.subscribe(listener)}
    >
      <RouterProvider router={router} />
    </AppProviders>
  </StrictMode>,
)
