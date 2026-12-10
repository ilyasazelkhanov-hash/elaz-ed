import { ArrowLeft, BookOpen } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef } from 'react'
import { LearningProvider } from '../../lib/academy-scope'
import { academyPath, academyUrl } from '../../lib/academy-routes'
import { useStore } from '../../store'
import { backWithinApp } from '../../lib/app-navigation'
import { Tap } from '../../ui'
import { Empty, useAcademy } from './shared'
import '../../academy.css'

// Окно AI Academy (#/academy/...). Раньше эти ветки жили в окне курсов OG под заголовком «Курсы».
const CourseCatalog = lazy(() => import('./catalog/Catalog').then(module => ({ default: module.CourseCatalog })))
const CourseMaterial = lazy(() => import('./catalog/Material').then(module => ({ default: module.CourseMaterial })))
const CourseProgram = lazy(() => import('./catalog/Program').then(module => ({ default: module.CourseProgram })))
const Lesson = lazy(() => import('./Learning').then(module => ({ default: module.Lesson })))
const MyLearning = lazy(() => import('./Learning').then(module => ({ default: module.MyLearning })))
const Admin = lazy(() => import('./Admin').then(module => ({ default: module.Admin })))
const Library = lazy(() => import('./Catalog').then(module => ({ default: module.Library })))

export function AcademyCourseWindow({ path }: { path?: string }) {
  return <LearningProvider demo={false}><CourseWindow initialPath={path}/></LearningProvider>
}

function areaTitle(area: string) {
  if (area === 'courses') return 'Программа курса'
  if (area === 'lessons' || area === 'assessments' || area === 'read') return 'Урок курса'
  if (area === 'my-learning' || area === 'projects') return 'Моё обучение'
  if (area === 'admin') return 'Студия'
  if (area === 'library') return 'Источники'
  return ''
}

function CourseWindow({ initialPath }: { initialPath?: string }) {
  const path = academyPath(initialPath || '', false)
  const scroller = useRef<HTMLElement>(null)
  const parts = path.split('/').filter(Boolean), area = parts[0] || ''
  let code = ''; try { code = decodeURIComponent(parts[1] || '') } catch { code = parts[1] || '' }
  const permissions = useAcademy('permissions', {}, area === 'admin')
  function go(next: string) {
    const value = academyPath(next, false)
    if (value === path) return
    useStore.setState(s => ({ stack: s.stack.map((o, i) => i === s.stack.length - 1 && o.type === 'academy' ? { ...o, path: academyUrl(value, false) } : o) }))
  }
  function back() {
    backWithinApp(() => {
      const course = /^(.+)-M\d+-L\d+/.exec(code)?.[1]
      if ((area === 'lessons' || area === 'assessments' || area === 'read') && course) go(`/courses/${course}`)
      else useStore.getState().pop()
    })
  }
  useEffect(() => { const listener = () => back(); window.addEventListener('og:academy-back', listener); return () => window.removeEventListener('og:academy-back', listener) })
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); scroller.current?.focus({ preventScroll: true }) }, [path])
  return <section className="academy absolute inset-0 z-30 flex flex-col bg-bg" aria-label="AI Academy" data-academy-window>
    <header className="flex shrink-0 items-center gap-3 border-b border-line px-5 pb-3" style={{ paddingTop: 'calc(var(--top) + 12px)' }}>
      <Tap onClick={back} aria-label="Назад" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-card"><ArrowLeft size={21}/></Tap>
      <p className="flex-1 font-display text-base font-semibold leading-tight">AI Academy{areaTitle(area) && <span className="block text-xs font-normal text-mute">{areaTitle(area)}</span>}</p>
      {area !== 'my-learning' && <Tap onClick={() => go('/my-learning')} aria-label="Моё обучение в AI Academy" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-card"><BookOpen size={20}/></Tap>}
    </header>
    <main ref={scroller} tabIndex={-1} key={path} className="scroll min-h-0 flex-1 px-5 py-5" style={{ paddingBottom: 'calc(32px + var(--bottom))' }}>
      <Suspense fallback={<p role="status" className="py-5 text-sm text-mute">Загружаем материалы…</p>}>
        {area === 'courses' && code ? <CourseProgram code={code} go={go}/>
          : area === 'read' && code ? <CourseMaterial code={code} go={go}/>
          : (area === 'lessons' || area === 'assessments') && code ? <Lesson code={code} go={go}/>
          : area === 'my-learning' || area === 'projects' ? <MyLearning go={go} projectId={area === 'projects' ? code : undefined}/>
          : area === 'admin' ? <Admin section={code} permissions={permissions.data}/>
          : area === 'library' ? <Library/>
          : area === 'videos' ? <Empty title="Демовидео убраны">Тексты, иллюстрации и практика находятся в уроках курса.</Empty>
          : <CourseCatalog directionCode={area === 'directions' ? code || undefined : undefined} go={go}/>}
      </Suspense>
    </main>
  </section>
}
