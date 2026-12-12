import { StrictMode, Suspense, lazy } from 'react'
import { isDevHqPathname, isDevOfficePathname } from './dev-hq/officeSimEngine.ts'
import { isMinigamePathname } from './minigame/fruitBoxEngine.ts'
import { applyIosSafariDocumentFlag } from './utils/iosSafariCompat.ts'
import { mountReactRoot } from './utils/mountReactRoot.ts'
import { registerOfflineMinigameServiceWorker } from './utils/offlineGameBridge.ts'
import './index.css'
import './styles/weatherGlassSurface.css'
import App from './App.jsx'

const FruitBoxGamePage = lazy(() => import('./minigame/FruitBoxGamePage.tsx'))
const DevHqApp = lazy(() => import('./dev-hq/DevHqApp.tsx'))
const ExecSuiteSlicePage = lazy(() =>
  import('./dev-hq/exec-slice/ExecSuiteSlicePage.tsx').then((m) => ({ default: m.ExecSuiteSlicePage }))
)

const PRELOAD_RELOAD_SESSION_KEY = 'ainventory_preload_reload_v1'

applyIosSafariDocumentFlag()

// Tier 1 Google Maps Platform quota & auth failure listener
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    let alreadyReloaded = false
    try {
      alreadyReloaded = window.sessionStorage.getItem(PRELOAD_RELOAD_SESSION_KEY) === '1'
      if (!alreadyReloaded) {
        window.sessionStorage.setItem(PRELOAD_RELOAD_SESSION_KEY, '1')
      }
    } catch {
      return
    }
    if (!alreadyReloaded) {
      event.preventDefault()
      window.location.reload()
    }
  })
  window.gm_authFailure = () => {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'))
  }
  const origConsoleError = console.error
  console.error = (...args) => {
    origConsoleError.apply(console, args)
    const msg = args.map((a) => String(a)).join(' ')
    if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'))
    }
  }
  if (!window.Capacitor?.isNativePlatform?.()) {
    window.addEventListener(
      'load',
      () => {
        void registerOfflineMinigameServiceWorker()
      },
      { once: true }
    )
  }
}

const isMiniGameRoute =
  typeof window !== 'undefined' && isMinigamePathname(window.location.pathname)
const isDevOfficeRoute =
  typeof window !== 'undefined' && isDevOfficePathname(window.location.pathname)
const isDevHqRoute =
  typeof window !== 'undefined' && isDevHqPathname(window.location.pathname)

mountReactRoot(
  document.getElementById('root'),
  <StrictMode>
    {isMiniGameRoute ? (
      <Suspense fallback={<div style={{ minHeight: '100dvh', background: '#060410' }} />}>
        <FruitBoxGamePage />
      </Suspense>
    ) : isDevOfficeRoute ? (
      <Suspense fallback={<div style={{ minHeight: '100dvh', background: '#F5F5F7' }} />}>
        <DevHqApp />
      </Suspense>
    ) : isDevHqRoute ? (
      <Suspense fallback={<div style={{ height: '100dvh', background: '#0E0F12' }} />}>
        <div style={{ position: 'fixed', inset: 0, overflow: 'hidden', background: '#0E0F12' }}>
          <ExecSuiteSlicePage />
        </div>
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>
)


