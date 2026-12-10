import '@fontsource-variable/onest'
import '@fontsource-variable/unbounded'
import { Component, Suspense, lazy, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ScreenLoading } from './ScreenLoading'
const App = lazy(() => import('./App'))
const AcademyPublic = lazy(() => import('./AcademyPublic'))
import './index.css'
import { platformRoute } from './lib/platform-route'
const PlatformSpace = lazy(() => import('./PlatformSpace'))
const academyPublic = /^\/academy\/(verify|portfolio)\/[^/]+\/?$/.test(location.pathname)
// Клуб мастера только с флагом сборки или как витрина «Для бизнеса»; иначе /space и ?platform ведут на главную OG.
const platformEntry = platformRoute(location, import.meta.env.VITE_PLATFORM_ENABLED === 'true')
if (platformEntry.redirect) history.replaceState(history.state, '', platformEntry.redirect)
const platform = platformEntry.open

// После выкладки файлы прошлой версии с сервера исчезают. Если кусок приложения не загрузился,
// один раз перезагружаемся за свежей версией; повторно в течение минуты — нет, чтобы не зациклиться.
window.addEventListener('vite:preloadError', (e) => {
  const KEY = 'elaz-ed-reloaded'
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 60_000) return
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    return
  }
  e.preventDefault()
  location.reload()
})

const reportError = (kind: 'boundary' | 'error' | 'rejection', error: unknown) => {
  void import('./lib/track').then(m => m.reportClientError(kind, error)).catch(() => {})
}

window.addEventListener('error', (e) => {
  reportError('error', e.error)
})

window.addEventListener('unhandledrejection', (e) => {
  reportError('rejection', e.reason)
})

/** Последний рубеж: вместо пустого экрана — понятное сообщение и перезапуск. */
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error(error)
    reportError('boundary', error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="flex h-full flex-col items-center justify-center px-8 text-center">
        <p className="font-display text-[22px] font-semibold">Что-то сломалось</p>
        <p className="mt-2 text-[15px] text-mute">Перезапусти приложение - прогресс сохранён.</p>
        <button onClick={() => location.reload()} className="mt-6 h-[52px] rounded-[20px] border border-line bg-card px-7 text-[14.5px] font-semibold">
          Перезапустить
        </button>
      </div>
    )
  }
}

createRoot(document.getElementById('root')!).render(
  <Boundary>
    {academyPublic ? <Suspense fallback={<ScreenLoading/>}><AcademyPublic/></Suspense> : platform ? <Suspense fallback={<ScreenLoading/>}><PlatformSpace /></Suspense> : <Suspense fallback={<ScreenLoading/>}><App /></Suspense>}
  </Boundary>,
)
