import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/bodoni-moda/opsz.css'
import '@fontsource-variable/jost'
import { App } from './App'
import { SignIn } from './SignIn'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SignIn><App /></SignIn>
  </StrictMode>,
)

// Lets phones install mtgDB as an app.
if (import.meta.env.PROD) navigator.serviceWorker?.register('/sw.js').catch(() => {})
