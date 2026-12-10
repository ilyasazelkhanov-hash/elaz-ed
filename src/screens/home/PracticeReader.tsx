import { ChevronDown, Clock3 } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Markdown } from '../../Markdown'
import { lessonAssignment, lessonCheck, practiceLinkCount, practiceSections, practiceSteps, practiceStepTitles, type PracticeStep } from '../../lib/og-practice'
import { practiceReaderRevision } from '../../lib/practice-reader'
import './practice.css'
import { GuideJourney } from './GuideJourney'
import { ogLessonInteraction, type OGLessonInteraction } from '../../lib/og-lesson-interactions'
import { PracticeArtifact } from './PracticeArtifact'
import extraPractice from '../../../content/ai-practice-2026-10-25/extra-practice.json'

const extraPracticeByLesson: Readonly<Partial<Record<string, string>>> = extraPractice

export type PracticeReaderProps = {
 course: {key: string; title: string}
 lesson: {key: string; title: string; minutes: number; subtitle?: string; body: string}
 index: number
 total: number
 userId?: string | number
 children?: ReactNode
 /** The step this learner stopped at in this lesson; the reader scrolls to it once. */
 resumeStep?: PracticeStep
 /** Reports the step the learner reached, by scrolling or the step list. Never carries lesson text. */
 onStep?: (step: PracticeStep) => void
}

const READER_NAV_INSET = 76
/** Room for the sticky reading progress above a step title. */
const STEP_INSET = 34
/** Scrolls only the reader's own scroller: scrollIntoView would also move the fixed app shell. */
function scrollToStep(node: HTMLElement | null | undefined) {
 if (!node) return
 const scroller = node.closest<HTMLElement>('.scroll')
 if (!scroller) { node.scrollIntoView({block: 'start'}); return }
 scroller.scrollTo({top: scroller.scrollTop + node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - STEP_INSET})
}
const PUBLISHED_PRACTICE = '\n\n## Дополнительная практика\n\n'
/** Only for a lesson whose text has no «Критерии готовности»: the old common checklist. */
const FALLBACK_CRITERIA = ['Результат отвечает заданию и его ограничениям.', 'Факты и источники проверены, неподтверждённое отмечено.', 'Я могу объяснить своё решение и повторить его на другом примере.']

/** Receives an authorized lesson body. This component never imports the paid books. */
export function PracticeReader(props: PracticeReaderProps) {
 return <Reader key={`${props.userId ?? 'session'}:${props.course.key}:${props.lesson.key}`} {...props}/>
}

function Reader({course, lesson, index, total, userId, children, resumeStep, onStep}: PracticeReaderProps) {
 const [verified,setVerified]=useState<{body:string;key:string;value:OGLessonInteraction}|null>(null)
 const interactionKey=course.key+'/'+lesson.key
 const practiceStart=lesson.body.indexOf(PUBLISHED_PRACTICE)
 // The appended section leaves the original exercise and its saved work compatible.
 // The interaction lock hashes exactly this text, as before the lesson was split into steps.
 const originalBody=practiceStart<0?lesson.body:lesson.body.slice(0,practiceStart)
 const publishedPractice=practiceStart<0?'':lesson.body.slice(practiceStart).trim().replace(/^## Дополнительная практика\s*/,'')
 const additionalPractice=practiceStart<0?extraPracticeByLesson[interactionKey]:undefined
 const interaction=verified?.body===originalBody&&verified.key===interactionKey?verified.value:undefined
 useEffect(()=>{
  let active=true
  setVerified(null)
  void ogLessonInteraction(course.key,lesson.key,originalBody).then(value=>{
   if(active&&value)setVerified({body:originalBody,key:interactionKey,value})
  })
  return ()=>{active=false}
 },[course.key,lesson.key,originalBody,interactionKey])
 const content = useMemo(() => practiceSections(originalBody), [originalBody])
 const revision = useMemo(() => practiceReaderRevision(originalBody), [originalBody])
 const assignment = useMemo(() => lessonAssignment(content.practice), [content.practice])
 const check = useMemo(() => lessonCheck(content.check), [content.check])
 const links = useMemo(() => practiceLinkCount(content.resources), [content.resources])
 const steps = practiceSteps.filter(step => step === 'understand' ? !!content.reading : step === 'try' ? !!(interaction || publishedPractice || additionalPractice) : step === 'do' ? !!content.practice : !!(check.question || check.answer))
 const stepKey = steps.join(',')
 const [current, setCurrent] = useState<PracticeStep | null>(resumeStep ?? null)
 const [answerOpen, setAnswerOpen] = useState(false)
 const base = useId()
 const sections = useRef<Partial<Record<PracticeStep, HTMLElement | null>>>({})
 const reported = useRef<PracticeStep | null>(resumeStep ?? null)
 const restoring = useRef(!!resumeStep && resumeStep !== steps[0])
 const reach = (step: PracticeStep) => {
  setCurrent(step)
  if (reported.current === step) return
  reported.current = step
  onStep?.(step)
 }
 const jump = (step: PracticeStep) => {
  reach(step)
  const node = sections.current[step]
  scrollToStep(node)
  // Keyboard and screen reader users continue from the step they chose, not from the step list.
  node?.querySelector<HTMLElement>('.og-reader-step-title')?.focus({preventScroll: true})
 }
 // Resume where the learner stopped. Markdown and the verified interaction arrive after the first frame and
 // push the step down, so the scroll repeats until nothing above is loading and the position holds still,
 // for at most five seconds.
 // Any touch, wheel or key from the learner ends it at once.
 useEffect(() => {
  if (!restoring.current || !resumeStep) { restoring.current = false; return }
  let frame = 0, stable = 0, last = NaN
  const started = Date.now()
  const finish = () => {
   restoring.current = false
   if (frame) cancelAnimationFrame(frame)
   frame = 0
   for (const name of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.removeEventListener(name, finish)
  }
  const settle = () => {
   const target = sections.current[resumeStep]
   if (target) {
    scrollToStep(target)
    const top = target.getBoundingClientRect().top
    const loading = !!target.closest('[data-og-lesson]')?.querySelector('.skeleton')
    stable = !loading && Math.abs(top - last) < 1 ? stable + 1 : 0
    last = top
   }
   if (stable >= 12 || Date.now() - started > 5000) { finish(); return }
   frame = requestAnimationFrame(settle)
  }
  for (const name of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(name, finish, {passive: true})
  frame = requestAnimationFrame(settle)
  return finish
 }, [])
 // Then follow the step that crosses the upper third of the screen.
 useEffect(() => {
  if (typeof IntersectionObserver !== 'function') return
  const observer = new IntersectionObserver(entries => {
   if (restoring.current) return
   const entry = entries.find(item => item.isIntersecting)
   const step = (entry?.target as HTMLElement | undefined)?.dataset.practiceStep
   if (step && (practiceSteps as readonly string[]).includes(step)) reach(step as PracticeStep)
  }, {rootMargin: '-25% 0px -65% 0px'})
  for (const step of practiceSteps) { const node = sections.current[step]; if (node) observer.observe(node) }
  return () => observer.disconnect()
 }, [stepKey])
 const active = current && steps.includes(current) ? current : steps[0]
 const body = (step: PracticeStep): ReactNode => {
  if (step === 'understand') return <div className="og-reader-content" data-og-content data-section="reading"><Markdown text={content.reading}/></div>
  if (step === 'try') return <>
   {interaction && <div className="og-reader-try" data-og-interaction><p className="og-reader-try-title">Интерактивный пример</p><GuideJourney scrollInset={READER_NAV_INSET} scope={String(userId ?? 'demo')} guide={interaction} challenges={interaction.challenges}><p>Выполни пример в своём темпе.</p></GuideJourney></div>}
   {publishedPractice && <details open className="og-reader-extra" data-og-published-practice><summary>Дополнительная практика</summary><div className="og-reader-content"><Markdown text={publishedPractice}/></div></details>}
   {additionalPractice && <details open className="og-reader-extra" data-og-extra-practice><summary>Дополнительная практика</summary><div className="og-reader-content"><Markdown text={additionalPractice}/></div></details>}
  </>
  if (step === 'do') return <>
   {assignment.before && <div className="og-reader-content" data-og-content data-section="practice"><Markdown text={assignment.before}/></div>}
   <div className="og-reader-work"><PracticeArtifact scope={userId} course={course.key} lesson={lesson.key} title={lesson.title} taskRevision={revision} task={assignment.task || lesson.subtitle || 'Выполни задание из урока.'} criteria={assignment.criteria.length ? assignment.criteria : FALLBACK_CRITERIA}/></div>
   {assignment.after && <div className="og-reader-content" data-og-content data-section="practice-after"><Markdown text={assignment.after}/></div>}
  </>
  return <div className="og-reader-content" data-og-content data-section="check">
   {check.question && <Markdown text={check.question}/>}
   {check.answer && <>
    <button type="button" className="og-reader-answer-toggle" aria-expanded={answerOpen} aria-controls={`${base}-answer`} onClick={() => setAnswerOpen(value => !value)}>{answerOpen ? 'Скрыть разбор' : 'Показать разбор'}<ChevronDown size={16} aria-hidden="true"/></button>
    <div id={`${base}-answer`} hidden={!answerOpen} data-og-answer>{answerOpen && <Markdown text={check.answer}/>}</div>
   </>}
  </div>
 }
 return <article className="og-reader og-reader-continuous og-reader-stepped" data-og-lesson>
  <header className="og-reader-heading">
   <div className="og-reader-meta"><span>Урок {index + 1} из {total}</span><span><Clock3 size={14}/>{lesson.minutes} мин</span></div>
   <h2>{lesson.title.replace(/^\d+\.\s*/, '')}</h2>
   {lesson.subtitle && <p className="og-reader-intro">{lesson.subtitle}</p>}
  </header>
  {steps.length > 1 && <nav className="og-reader-steps" aria-label="Шаги урока"><ol>{steps.map((step, number) => <li key={step}><button type="button" aria-current={active === step ? 'step' : undefined} onClick={() => jump(step)}><span aria-hidden="true">{number + 1}</span>{practiceStepTitles[step]}</button></li>)}</ol></nav>}
  {steps.map((step, number) => <section key={step} ref={node => { sections.current[step] = node }} id={`${base}-${step}`} className="og-reader-step" data-practice-step={step} aria-labelledby={`${base}-${step}-title`}>
   <h3 id={`${base}-${step}-title`} tabIndex={-1} className="og-reader-step-title"><span>Шаг {number + 1} из {steps.length}</span>{practiceStepTitles[step]}</h3>
   {body(step)}
  </section>)}
  {children && <div className="og-reader-completion" data-og-completion>{children}</div>}
  {content.resources && <details className="og-reader-extra og-reader-resources" data-og-resources><summary>{links ? `Инструменты и ссылки (${links})` : 'Инструменты и ссылки'}<ChevronDown size={16} aria-hidden="true"/></summary><div className="og-reader-content" data-section="resources"><Markdown text={content.resources}/></div></details>}
 </article>
}
