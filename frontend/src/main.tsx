import '@fontsource/mukta/400.css'
import '@fontsource/mukta/600.css'
import '@fontsource/mukta/700.css'
import '@fontsource/rozha-one/devanagari-400.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { GuestPage } from './components/GuestPage'

const group = new URLSearchParams(window.location.search).get('group')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {group ? <GuestPage token={group} /> : <App />}
  </StrictMode>,
)
