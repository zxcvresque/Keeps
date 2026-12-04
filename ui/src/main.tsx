import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import './styles.css'
import { applyMotion } from './motion.ts'

// The online demo (GitHub Pages build): answer the app's /api calls in the browser, with synthetic chats.
if (import.meta.env.VITE_PAGES === '1') (await import('./pagesDemo/fake.ts')).installFake()

// Apply the saved theme before the first paint (no flash).
const theme = localStorage.getItem('sorter-theme')
if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
applyMotion()
// Accent: Mac blue by default; green (the landing's colour) if chosen in Settings.
if (localStorage.getItem('sorter-accent') === 'green') document.documentElement.dataset.accent = 'green'
document.documentElement.dataset.spoiler = localStorage.getItem('sorter-spoiler') || 'dust'

// The visible height, which shrinks when an on-screen keyboard opens (iOS keeps the layout height, so read
// visualViewport). Sign-in fits its card into --vvh, and hides the floating pills while typing.
const vv = window.visualViewport
if (vv) {
  // The tallest height seen at this width is the keyboard-closed height; much shorter means a keyboard is up.
  let full = { w: 0, h: 0 }
  const sync = () => {
    const root = document.documentElement
    if (vv.width !== full.w) full = { w: vv.width, h: 0 }
    full.h = Math.max(full.h, vv.height)
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`)
    root.classList.toggle('kb-open', vv.height < full.h * 0.75)
  }
  vv.addEventListener('resize', sync)
  sync()
}
// A focused field is scrolled into the middle of what's visible once the keyboard has settled.
document.addEventListener('focusin', (e) => {
  const el = e.target as HTMLElement
  if (!el.matches?.('.onboard input, .onboard textarea')) return
  setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 320)
})

// Sign-in, welcome and landing follow dark mode: the app's own theme setting, or the system when it is Auto.
const darkQuery = matchMedia('(prefers-color-scheme: dark)')
const syncDark = () => {
  const t = document.documentElement.dataset.theme
  document.documentElement.classList.toggle('ui-dark', t === 'dark' || (t !== 'light' && darkQuery.matches))
}
darkQuery.addEventListener('change', syncDark)
new MutationObserver(syncDark).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
syncDark()
// The landing (an iframe on the same site) can switch the theme too; follow it here.
window.addEventListener('storage', (e) => {
  if (e.key !== 'sorter-theme') return
  if (e.newValue === 'light' || e.newValue === 'dark') document.documentElement.dataset.theme = e.newValue
  else delete document.documentElement.dataset.theme
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
