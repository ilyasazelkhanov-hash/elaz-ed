import './screens/home/studio.css'
import { AnimatePresence, motion, MotionConfig } from 'motion/react'
import { useEffect, useRef, useState, type UIEvent } from 'react'
import { ScreenBoundary, lazyScreen } from './ScreenBoundary'
import { isDemo } from './lib/api'
import { RefreshNotice } from './RefreshNotice'
import { isWarmupStartParam, parseGuideStartParam } from './lib/discovery-events'
import { track } from './lib/track'
import { bindBack, entrySource, initTelegram, inTelegram, startParam } from './lib/tg'
import { applyTheme, watchTheme } from './lib/theme'
import { preloadMarkdown } from './Markdown'
import { FocusLayer } from './FocusLayer'
import { LegacyCourse } from './screens/LegacyCourse'
import { Home } from './screens/Home'
import { CompanionSettings } from './screens/home/Companion'
import { Blog } from './screens/Blog'
import { ShareSheet } from './screens/ShareSheet'
import { ErrorScreen, Gate, Outside, Setup, Splash } from './screens/States'
import { useStore, type Overlay } from './store'
import { enableSparks, Toasts } from './ui'
import { NavigationFrame } from './NavigationFrame'
import { navigationTab } from './lib/navigation-context'
import { appRouteHash, bindAppNavigation, initialNavigation, openEntryOnce, type NavigationSnapshot } from './lib/app-navigation'

// Экраны, на которые ведут ссылки снаружи: их чанк начинает грузиться вместе с boot.
const loadLesson = () => import('./screens/Lesson')
const loadProfile = () => import('./screens/Profile')
const loadTop = () => import('./screens/Top')
const loadCourses = () => import('./screens/Courses')
const loadAcademy = () => import('./screens/Academy')
const loadCertifications = () => import('./screens/Certifications')
const CourseScreen = lazyScreen(() => import('./screens/Course').then(m => ({ default: m.CourseScreen })))
const LessonScreen = lazyScreen(() => loadLesson().then(m => ({ default: m.LessonScreen })))
const Profile = lazyScreen(() => loadProfile().then(m => ({ default: m.Profile })))
const Stories = lazyScreen(() => import('./screens/Stories').then(m => ({ default: m.Stories })))
const Top = lazyScreen(() => loadTop().then(m => ({ default: m.Top })))
const RewardModal = lazyScreen(() => import('./screens/Reward').then(m => ({ default: m.RewardModal })))
// Экраны администрирования тоже загружаются по открытию.
const AdminScreen = lazyScreen(() => import('./screens/Admin').then((m) => ({ default: m.AdminScreen })))
const EditorScreen = lazyScreen(() => import('./screens/AdminEditor').then((m) => ({ default: m.EditorScreen })))
const AnalyticsScreen = lazyScreen(() => import('./screens/Analytics').then((m) => ({ default: m.AnalyticsScreen })))
const CoursesAdminScreen = lazyScreen(() => import('./screens/AdminCourses').then((m) => ({ default: m.CoursesAdminScreen })))
const CourseEditorScreen = lazyScreen(() => import('./screens/AdminCourses').then((m) => ({ default: m.CourseEditorScreen })))
const AccessAdminScreen = lazyScreen(() => import('./screens/AdminAccess').then((m) => ({ default: m.AccessAdminScreen })))
const LabScreen = lazyScreen(() => import('./screens/Lab').then((m) => ({ default: m.LabScreen })))
const JourneyScreen = lazyScreen(() => import('./screens/Experience').then((m) => ({ default: m.JourneyScreen })))
const ClubScreen = lazyScreen(() => import('./screens/Experience').then((m) => ({ default: m.ClubScreen })))
const ServicesScreen = lazyScreen(() => import('./screens/Experience').then((m) => ({ default: m.ServicesScreen })))
const CoursesScreen = lazyScreen(() => loadCourses().then((m) => ({ default: m.CoursesScreen })))
const MainCoursesTab = lazyScreen(() => loadCourses().then(m=>({default:m.MainCoursesTab})))
const AcademyScreen = lazyScreen(() => loadAcademy().then((m) => ({ default: m.AcademyScreen })))
// Адвент нужен только в сезон — грузим экраны календаря, игр и кассы по требованию.
const AdventSeasonScreen = lazyScreen(() => import('./screens/advent/Season').then(m => ({ default: m.AdventSeasonScreen })))
const AdventScreen = lazyScreen(() => import('./screens/advent/Advent').then((m) => ({ default: m.AdventScreen })))
const CertificationsScreen = lazyScreen(() => loadCertifications().then((m) => ({ default: m.CertificationsScreen })))
const DoorScreen = lazyScreen(() => import('./screens/advent/Door').then((m) => ({ default: m.DoorScreen })))
const AdventAdminScreen = lazyScreen(() => import('./screens/advent/AdventAdmin').then((m) => ({ default: m.AdventAdminScreen })))
const RedeemScreen = lazyScreen(() => import('./screens/Redeem').then((m) => ({ default: m.RedeemScreen })))

/** Страница кассира: …/?redeem открывается в обычном браузере, без входа через Telegram. */
const CASHIER = new URLSearchParams(location.search).has('redeem')

/** Экран, обещанный ссылкой: t.me/бот?startapp=g_warmup, open_blog_42, l12 и маршрут #/… в адресе. */
const entryNavigation = (advent = false) => initialNavigation(startParam, location.hash, { pathname: location.pathname, advent })
const entryChunks: Partial<Record<NavigationSnapshot['tab'] | Overlay['type'], () => Promise<unknown>>> = {
  courses: loadCourses, learning: loadCourses, lesson: loadLesson, academy: loadAcademy,
  certifications: loadCertifications, profile: loadProfile, top: loadTop,
}

/** Чанк целевого экрана грузится параллельно с boot, а не после первой отрисовки главной. */
function preloadEntryScreen(snapshot: NavigationSnapshot) {
  const load = entryChunks[snapshot.stack.at(-1)?.type ?? snapshot.tab]
  // Ошибку покажет сам экран со своей кнопкой «Повторить».
  load?.().catch(() => {})
}

/** Метка из ссылки точнее вывода по маршруту: она называет место публикации. */
function trackEntry(snapshot: NavigationSnapshot) {
  const landingParam = appRouteHash(location.hash) ? '' : startParam
  const guide = !!parseGuideStartParam(landingParam) || isWarmupStartParam(landingParam)
  const post = snapshot.stack.some(overlay => overlay.type === 'lesson' && overlay.post)
  track('discovery_open',{source:entrySource??(guide?'telegram_guide':post?'blog':/(?:^|_)l\d+(?:_|$)/.test(startParam)?'telegram_post':/(?:^|_)c\d+(?:_|$)/.test(startParam)?'telegram_course':'direct')})
}

export default function App() {
  const phase = useStore((s) => s.phase)

  useEffect(() => {
    initTelegram()
    applyTheme()
    watchTheme()
    const { boot, setPhase } = useStore.getState()
    if (CASHIER) return
    let closeEntry = () => {}
    if (!inTelegram && !isDemo) setPhase('outside')
    else {
      preloadEntryScreen(entryNavigation())
      // Маршрут ставится в том же обновлении, что и phase 'ok': Shell сразу рисует целевой экран.
      closeEntry = openEntryOnce(useStore, state => entryNavigation(!!state.advent), trackEntry)
      void boot()
    }
    const closeSparks = enableSparks()
    return () => { closeEntry(); closeSparks() }
  }, [])

  return (
    <MotionConfig reducedMotion="user">
      <div id="app" className="relative mx-auto h-full max-w-[480px] overflow-hidden">
        <div className="backdrop">
          <i />
          <i />
        </div>
        {CASHIER && (
          <ScreenBoundary onBack={() => location.assign('/')}>
            <RedeemScreen />
          </ScreenBoundary>
        )}
        <AnimatePresence mode="wait">
          {phase === 'loading' && !CASHIER && <Splash key="splash" />}
          {phase === 'ok' && <Shell key="shell" />}
          {phase === 'locked' && <Gate key="gate" />}
          {phase === 'setup' && <Setup key="setup" />}
          {phase === 'outside' && <Outside key="outside" />}
          {phase === 'error' && <ErrorScreen key="error" />}
        </AnimatePresence>
        <Toasts />
        {/* В полноэкранном режиме между системными кнопками Telegram остаётся полоса — ставим туда название. */}
        <div
          className="pointer-events-none fixed inset-x-0 z-[110] flex items-center justify-center overflow-hidden font-display text-[14px] font-bold text-ink/90"
          style={{ top: 'var(--tg-safe-area-inset-top, 0px)', height: 'var(--tg-content-safe-area-inset-top, 0px)' }}
        >
          OG CRE8R²
        </div>
      </div>
    </MotionConfig>
  )
}

function Shell() {
  const tab = useStore((s) => s.tab)
  const stack = useStore((s) => s.stack)
  const reward = useStore((s) => s.reward)
  const share = useStore((s) => s.share)
  const pop = useStore((s) => s.pop)
  const feed = useStore((s) => s.feed)
  const courses = useStore((s) => s.courses)
  const promotionClocks = useRef(new Map<number, {key: string; due: number; wall: number}>())
  useEffect(() => {
    const clocks = new Map<number, {key: string; due: number; wall: number}>()
    for (const course of courses) {
      const offer = course.birthday_offer
      if (!offer) continue
      const delta = Date.parse(offer.next_at) - Date.parse(offer.server_now)
      if (!(delta > 0)) continue
      const key = offer.server_now + '|' + offer.next_at
      const prior = promotionClocks.current.get(course.id)
      clocks.set(course.id, prior?.key === key ? prior : {key, due: performance.now() + delta, wall: Date.now() + delta})
    }
    promotionClocks.current = clocks
    if (!clocks.size) return
    let timer: number
    const remaining = (clock: {due: number; wall: number}) => Math.min(clock.due - performance.now(), clock.wall - Date.now())
    const schedule = () => {
      const delay = Math.min(...Array.from(clocks.values(), remaining))
      timer = window.setTimeout(() => {
        if (Array.from(clocks.values(), remaining).every(value => value > 0)) { schedule(); return }
        // Never retain a temporary entitlement or stale discounted quote while a refresh is pending.
        useStore.setState(state => ({courses: state.courses.map(course => {
          const clock = clocks.get(course.id), offer = course.birthday_offer
          if (!clock || !offer || clock.key !== offer.server_now + '|' + offer.next_at || remaining(clock) > 0) return course
          return {...course, birthday_offer: undefined, access: offer.temporary ? false : course.access, price_stars: offer.regular_stars ?? course.price_stars}
        })}))
        void useStore.getState().boot()
      }, Math.min(2_147_483_647, Math.max(1, Math.ceil(delay))))
    }
    const resume = () => {
      if (document.visibilityState !== 'visible') return
      window.clearTimeout(timer)
      schedule()
      // A paused WebView may not advance its monotonic clock while suspended.
      void useStore.getState().boot()
    }
    schedule()
    document.addEventListener('visibilitychange', resume)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', resume) }
  }, [courses])

  useEffect(() => bindBack(stack.length > 0 ? () => {
    if (reward?.stayInReader) useStore.getState().setReward(null)
    else if (stack[stack.length - 1]?.type === 'learning') window.dispatchEvent(new Event('og:courses-back'))
    else if (stack[stack.length - 1]?.type === 'academy') window.dispatchEvent(new Event('og:academy-back'))
    else pop()
  } : null), [stack, pop])

  // Полоса под системными кнопками проявляется, только когда под неё что-то уехало.
  const scrim = useRef<HTMLDivElement>(null)
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement
    if (scrim.current && el.dataset.tabScroll !== undefined) scrim.current.dataset.on = String(el.scrollTop > 6)
  }
  useEffect(() => {
    if (scrim.current) scrim.current.dataset.on = 'false'
  }, [tab])

  // Маршрут входа уже стоит в store (openEntryOnce): история браузера начинается с него.
  useEffect(() => {
    preloadMarkdown()
    return bindAppNavigation(useStore)
  }, [])

  // Вход по ссылке сразу в экран поверх главной: вкладку под ним не рисуем, пока человек к ней не вернулся.
  const [tabShown, setTabShown] = useState(() => useStore.getState().stack.length === 0)
  const showTab = tabShown || stack.length === 0
  useEffect(() => { if (showTab && !tabShown) setTabShown(true) }, [showTab, tabShown])

  return (
    <motion.div className="relative z-10 h-full" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
      <div className="h-full" inert={stack.length > 0 || !!reward || !!share}>
      <NavigationFrame active={!stack.length && !reward && !share} routeKey={tab} currentTab={tab}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} onScrollCapture={onScroll} className="h-full" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
          {showTab && tab === 'home' && <Home />}
          {showTab && tab === 'blog' && <Blog/>}
          {showTab && tab === 'courses' && <ScreenBoundary onBack={() => useStore.getState().setTab('home')}><MainCoursesTab/></ScreenBoundary>}
          {showTab && tab === 'top' && <ScreenBoundary onBack={() => useStore.getState().setTab('home')}><Top/></ScreenBoundary>}
          {showTab && tab === 'profile' && <ScreenBoundary onBack={() => useStore.getState().setTab('home')}><Profile/></ScreenBoundary>}
        </motion.div>
      </AnimatePresence>

      <div ref={scrim} className="glass top-scrim pointer-events-none absolute inset-x-0 top-0 z-20" />
      </NavigationFrame>
      </div>

      <AnimatePresence>
        {stack.map((o, i) => (
          <FocusLayer key={overlayKey(o, i)} active={i === stack.length - 1 && !reward && !share} label={o.type === 'companion-settings' ? 'Настроить своего Dots' : o.type === 'lesson' ? 'Публикация' : 'Экран приложения'} onClose={o.type === 'companion-settings' || o.type === 'lesson' ? pop : undefined}>
            <NavigationFrame active={i === stack.length - 1 && !reward && !share} key="navigation" routeKey={JSON.stringify(o)} currentTab={navigationTab(tab, o, feed)} overlay>
              <ScreenBoundary resetKey={JSON.stringify(o)} onBack={pop}><OverlayView overlay={o} /></ScreenBoundary>
            </NavigationFrame>
            {i === stack.length - 1 && !reward && !share && <RefreshNotice key="refresh" />}
          </FocusLayer>
        ))}
      </AnimatePresence>

      <AnimatePresence>{reward && <FocusLayer key="reward" active={!share} label="Награда" className="absolute inset-0 z-50"><ScreenBoundary key="reward-view" onBack={() => useStore.getState().setReward(null)}><RewardModal reward={reward} /></ScreenBoundary>{!share && <RefreshNotice key="refresh" />}</FocusLayer>}</AnimatePresence>

      {!stack.length && !reward && !share && <RefreshNotice />}
      <ShareSheet />
    </motion.div>
  )
}

function overlayKey(o: Overlay, i: number) {
  switch (o.type) {
    case 'lesson':
      return `lesson-${o.id}-${i}`
    case 'stories':
      return `stories-${o.id}-${i}`
    case 'course':
      return `course-${o.id}-${i}`
    case 'editor':
      return `editor-${o.lesson?.id ?? 'new'}-${i}`
    case 'course-editor':
      return `course-editor-${o.course?.id ?? 'new'}-${i}`
    case 'door':
      return `door-${o.day}-${i}`
    default:
      return `${o.type}-${i}`
  }
}

function OverlayView({ overlay }: { overlay: Overlay }) {
  const isAdmin=useStore(s=>s.me?.is_admin)
  switch (overlay.type) {
    case 'companion-settings': return <CompanionSettings/>
    case 'learning': return <CoursesScreen path={overlay.path} source={overlay.source}/>
    case 'academy': return <AcademyScreen path={overlay.path}/>
    case 'journey': return <JourneyScreen/>
    case 'club': return <ClubScreen/>
    case 'services': return <ServicesScreen/>
    case 'certifications': return <CertificationsScreen focusId={overlay.focusId}/>
    case 'lesson':
      return <LessonScreen id={overlay.id} from={overlay.from} post={overlay.post} />
    case 'stories':
      return <Stories startId={overlay.id} />
    case 'course':
      return isAdmin ? <CourseScreen id={overlay.id} from={overlay.from} /> : <LegacyCourse overlay={overlay} />
    case 'lab':
      return <LabScreen />
    case 'courses-admin':
      return <CoursesAdminScreen />
    case 'access-admin':
      return <AccessAdminScreen />
    case 'course-editor':
      return <CourseEditorScreen course={overlay.course} />
    case 'admin-content':
      return <AdminScreen scope={overlay.scope}/>
    case 'admin':
      return <AdminScreen />
    case 'analytics':
      return <AnalyticsScreen />
    case 'editor':
      return <EditorScreen lesson={overlay.lesson} kind={overlay.kind} />
    case 'advent-season':
      return <AdventSeasonScreen />
    case 'advent':
      return <AdventScreen season={overlay.season} />
    case 'door':
      return <DoorScreen day={overlay.day} season={overlay.season} />
    case 'advent-admin':
      return <AdventAdminScreen />
  }
}
