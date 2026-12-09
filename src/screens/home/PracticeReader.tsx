import { ChevronDown, Clock3 } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Markdown } from '../../Markdown'
import { practiceSections } from '../../lib/og-practice'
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
}

const READER_NAV_INSET = 76
const PUBLISHED_PRACTICE = '\n\n## Дополнительная практика\n\n'

/** Receives an authorized lesson body. This component never imports the paid books. */
export function PracticeReader(props: PracticeReaderProps) {
 return <Reader key={`${props.userId ?? 'session'}:${props.course.key}:${props.lesson.key}`} {...props}/>
}

function Reader({course, lesson, index, total, userId, children}: PracticeReaderProps) {
 const [verified,setVerified]=useState<{body:string;key:string;value:OGLessonInteraction}|null>(null)
 const interactionKey=course.key+'/'+lesson.key
 const practiceStart=lesson.body.indexOf(PUBLISHED_PRACTICE)
 // The appended section leaves the original exercise and its saved work compatible.
 const originalBody=practiceStart<0?lesson.body:lesson.body.slice(0,practiceStart)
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
 return <article className="og-reader og-reader-continuous" data-og-lesson>
  <header className="og-reader-heading">
   <div className="og-reader-meta"><span>Урок {index + 1} из {total}</span><span><Clock3 size={14}/>{lesson.minutes} мин</span></div>
   <h2>{lesson.title.replace(/^\d+\.\s*/, '')}</h2>
   {lesson.subtitle && <p className="og-reader-intro">{lesson.subtitle}</p>}
  </header>
  <div className="og-reader-content" data-og-content data-section="all"><Markdown text={lesson.body}/></div>
  {additionalPractice && <details open className="og-reader-extra" data-og-extra-practice><summary>Дополнительная практика</summary><div className="og-reader-content"><Markdown text={additionalPractice}/></div></details>}
  {content.practice && <details className="og-reader-extra"><summary>Сохранить свою работу</summary><PracticeArtifact scope={userId} course={course.key} lesson={lesson.key} title={lesson.title} taskRevision={revision} task={lesson.subtitle || 'Выполни задание из урока.'} criteria={['Результат отвечает заданию и его ограничениям.','Факты и источники проверены, неподтверждённое отмечено.','Я могу объяснить своё решение и повторить его на другом примере.']}/></details>}
  {interaction && <details className="og-reader-extra"><summary>Интерактивный пример</summary><GuideJourney scrollInset={READER_NAV_INSET} scope={String(userId ?? 'demo')} guide={interaction} challenges={interaction.challenges}><p>Выполни пример в своём темпе.</p></GuideJourney></details>}
  {children && <details open className="og-reader-completion"><summary>Отметки и доступ к курсу<ChevronDown size={16} aria-hidden="true"/></summary>{children}</details>}
 </article>
}
