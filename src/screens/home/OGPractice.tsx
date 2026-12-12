import {learningScope} from '../../lib/learning-next'
import {ArrowLeft, ArrowRight, BookOpen, Check, ListChecks, LockKeyhole, PenLine, Search, X, Zap} from 'lucide-react'
import {useEffect, useMemo, useRef, useState} from 'react'
import {api, ApiError, errorText, isDemo} from '../../lib/api'
import {practiceAuthor, practiceFaq} from '../../lib/course-page'
import {WARMUP_ID} from '../../lib/discovery-events'
import {legalLink} from '../../lib/legal'
import {canOpenPracticeLesson, practiceOffer, resolvePracticeCourse, resolvePracticeLesson} from '../../lib/og-course-access'
import {findPracticeMatchingLesson, getPracticeResume, lessonsLabel, ogPracticeCourses, practiceDuration, practiceMatches, practiceMinutes as minutes, practicePath, practiceResult, practiceTopics, practiceProgressStorageKey, practiceProjectLesson, readPracticeProgress, subscribePracticeProgress, writePracticeProgress, visiblePracticeCourses, type PracticeCourse, type PracticeStep} from '../../lib/og-practice'
import {openLink} from '../../lib/tg'
import type {Lesson} from '../../lib/types'
import {readWarmup} from '../../lib/warmup'
import {useStore} from '../../store'
import {track} from '../../lib/track'
import {useCourseViewTelemetry} from '../Course'
import {Tap} from '../../ui'
import {CoursePaymentAction, CoursePrice, useCoursePaymentRecovery} from './CoursePayment'
import {AccessTiersNote, FriendUnlockCard} from './FriendUnlock'
import {ogProjectDemos} from '../../lib/og-project-demos'
import {PracticeArtwork} from './PracticeArtwork'
import {EditorialCards} from './LearningMotion'
import {Quiz} from '../LessonQuiz'
import type {LessonQuizAttempt} from '../../lib/types'
import {PracticeReader} from './PracticeReader'
import {useElementVisible} from '../../lib/visibility'
import {CoursePathway} from '../courses/CoursePathway'

type Route = (path: string) => void
/** Where the courses window was opened from: a news post or the app itself. Only analytics read it. */
type Source = 'course' | 'post'
const chip = (active: boolean) => 'min-h-11 shrink-0 rounded-full border px-4 text-xs font-semibold ' + (active ? 'border-violet bg-violet text-on-violet' : 'border-line bg-card text-mute')
const plaque = 'inline-flex rounded-xl bg-card2 px-3 py-1 text-sm font-semibold'
const cleanTitle = (title: string) => title.replace(/^\d+\.\s*/, '')
/** «Составишь бриф» after a colon reads «составишь бриф»; ИИ, OpenCode and other names keep their case. */
const afterColon = (text: string) => /^[А-ЯЁ][а-яё]/.test(text) ? text.charAt(0).toLocaleLowerCase('ru') + text.slice(1) : text
function allLessonsFree(course: PracticeCourse, live: ReturnType<typeof resolvePracticeCourse>, feed: ReturnType<typeof useStore.getState>['feed']) {
 return live?.price_stars === 0 && course.lessons.length > 0 && course.lessons.length === live.lessons
  && course.lessons.every(lesson => resolvePracticeLesson(live, lesson, feed)?.free_preview)
}
export function OGPractice({path, go, source = 'course'}: {path: string; go: Route; source?: Source}) {
 useCoursePaymentRecovery()
 const parts = path.split('/').filter(Boolean)
 const liveCourses = useStore(state => state.courses), feed = useStore(state => state.feed), user = useStore(state => state.me?.id ?? 0)
 const catalog = useMemo(() => visiblePracticeCourses(liveCourses, isDemo), [liveCourses])
 const course = catalog.find(item => item.key === parts[1]) ?? ogPracticeCourses.find(item => item.key === parts[1])
 const lesson = course?.lessons.find(item => item.key === parts[2])
 const [filter, setFilter] = useState('Все'), [query, setQuery] = useState(''), [searchOpen, setSearchOpen] = useState(false)
 const scope = useMemo(() => ({userId: user || undefined, mode: isDemo ? 'demo' as const : 'live' as const}), [user, isDemo])
 const scopeKey = practiceProgressStorageKey(scope)
 const [savedProgress, setProgress] = useState(() => ({key: scopeKey, value: readPracticeProgress(scope)}))
 const courses = useMemo(() => catalog.filter(c => practiceMatches(c, filter, query)), [catalog, filter, query])
 useEffect(() => {
  const refresh = () => setProgress({key: scopeKey, value: readPracticeProgress(scope)})
  refresh(); return subscribePracticeProgress(scope, refresh)
 }, [scope, scopeKey])
 const progress = savedProgress.key === scopeKey ? savedProgress.value : readPracticeProgress(scope)
 const resume = useMemo(() => {
  if (course) return null
  const serverDone = ogPracticeCourses.flatMap(item => {
   const live = resolvePracticeCourse(item, liveCourses)
   return item.lessons.filter(lesson => resolvePracticeLesson(live, lesson, feed)?.completed).map(lesson => lesson.key)
  })
  return getPracticeResume({...progress, done: serverDone}, (item, lesson) => {
   const live = resolvePracticeCourse(item, liveCourses)
   return canOpenPracticeLesson(live, resolvePracticeLesson(live, lesson, feed))
  })
 }, [course, progress, liveCourses, feed])
 if ((parts[1] && !course) || (parts[2] && !lesson) || parts.length > 3) return <section className="rounded-3xl border border-line bg-card p-5">
  <h1 className="font-display text-xl font-semibold">Этот урок не найден</h1><p className="mt-2 text-sm text-mute">Открой программу и выбери урок из списка.</p>
  <Tap onClick={() => go(course ? practicePath(course.key) : '/og-practice')} className="mt-4 flex min-h-11 items-center gap-2 font-semibold text-violet"><ArrowLeft size={17}/>{course ? 'К программе' : 'Все курсы'}</Tap>
 </section>
 if (course && lesson) return <ContinuousCourse key={`${scopeKey}:${course.key}/${lesson.key}`} course={course} first={lesson} go={go} source={source}/>
 if (course) return <PracticeProgram course={course} go={go} source={source}/>
 const filtered = !!query.trim() || filter !== 'Все'
 const reset = () => {setFilter('Все'); setQuery('')}
 const warmup = readWarmup(`${isDemo ? 'demo' : 'live'}:${user}`)
 const lengths = catalog.flatMap(item => item.lessons.map(current => current.minutes))
 return <section aria-label="Курсы OG Cre8r" data-og-catalog>
  <div className="mb-4 flex items-start gap-3">
   <div className="min-w-0 flex-1">
    <h1 className="font-display text-[26px] font-semibold leading-tight">Курсы с практикой</h1>
    <p className="mt-2 text-sm leading-relaxed text-mute">Выбери, что хочешь создать. Каждый урок приближает тебя к готовому проекту.</p>
   </div>
   <Tap aria-label="Поиск и темы курсов" aria-expanded={searchOpen} aria-controls="og-course-search" onClick={() => setSearchOpen(value => !value)} className={'relative grid h-11 w-11 shrink-0 place-items-center rounded-full border ' + (searchOpen ? 'border-violet bg-violet text-on-violet' : 'border-line bg-card text-ink')}><Search size={18} aria-hidden="true"/>{filtered && !searchOpen && <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-violet" aria-hidden="true"/>}</Tap>
  </div>
  {searchOpen && <div id="og-course-search" className="mb-4">
   <label className="flex min-h-12 items-center gap-3 rounded-2xl border border-line bg-card pl-4 pr-1 focus-within:border-violet focus-within:ring-2 focus-within:ring-violet/20"><Search size={17} className="shrink-0 text-mute"/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Курс, инструмент или урок" aria-label="Найти учебную тему" className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none"/>{query && <Tap aria-label="Очистить поиск" onClick={() => setQuery('')} className="grid h-11 w-11 shrink-0 place-items-center text-mute"><X size={17}/></Tap>}</label>
   <div className="no-bar mt-3 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Темы обучения">{practiceTopics.map(item => <Tap key={item} aria-pressed={filter === item} onClick={() => setFilter(item)} className={chip(filter === item)}>{item}</Tap>)}</div>
  </div>}
  <div className={filtered ? 'mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1' : 'sr-only'}>
   <p role="status" className="min-w-0 break-words text-xs text-mute">{filtered ? `Найдено: ${courses.length}${filter !== 'Все' ? ' · ' + filter : ''}${query ? ' · «' + query + '»' : ''}` : `${courses.length} программ`}</p>
   {filtered ? <Tap onClick={reset} className="min-h-11 text-xs font-semibold text-violet">Сбросить фильтры</Tap> : null}
  </div>
  {isDemo && <p role="note" className="mb-3 text-xs leading-relaxed text-mute">Демо: короткие примеры, без списания звёзд. Настоящие цены доступны в Telegram.</p>}
  {!filtered && (resume
   ? <Tap onClick={() => go(practicePath(resume.course.key, resume.lesson.key))} className="mb-4 flex min-h-20 w-full items-center gap-3 rounded-2xl border border-violet/30 bg-card p-4 text-left" data-og-first-card="resume"><span className="min-w-0 flex-1"><span className="block text-xs font-semibold text-violet">Продолжить обучение</span><b className="mt-1 block text-sm leading-snug">{cleanTitle(resume.lesson.title)}</b><span className="mt-1 block text-xs text-mute">{resume.course.title}{isDemo ? ' · место чтения на этом устройстве' : ''}</span></span><ArrowRight size={18} className="shrink-0 text-violet"/></Tap>
   : <Tap onClick={() => go('/start/' + WARMUP_ID)} className="mb-4 flex min-h-20 w-full items-center gap-3 rounded-2xl border border-violet/30 bg-card p-4 text-left" data-og-first-card="warmup"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-violet text-on-violet"><Zap size={20} aria-hidden="true"/></span><span className="min-w-0 flex-1"><span className="block text-xs font-semibold text-violet">AI-разминка · 2 минуты · бесплатно</span><b className="mt-1 block text-sm leading-snug">{warmup ? `Твой результат: ${warmup.score} из ${warmup.total}` : 'Проверь, как ты работаешь с ИИ'}</b><span className="mt-1 block text-xs text-mute">{warmup ? 'Пройди ещё раз или выбери курс ниже.' : 'Пять заданий и подсказка, с чего начать.'}</span></span><ArrowRight size={18} className="shrink-0 text-violet"/></Tap>)}
  <EditorialCards revision={courses.map(item => item.key).join(',')}>{courses.map(item => {
   const live = resolvePracticeCourse(item, liveCourses), free = allLessonsFree(item, live, feed)
   const count = item.lessons.filter(current => resolvePracticeLesson(live, current, feed)?.completed).length
   const matching = findPracticeMatchingLesson(item, query)
   return <article key={item.key} className="editorial-card overflow-hidden rounded-[22px] border border-line bg-card" data-editorial-card data-og-course={item.key}>
    <Tap onClick={() => go(practicePath(item.key))} className="block w-full text-left">
     <span className="catalog-photo">
      <PracticeArtwork courseKey={item.key} compact size="card"/>
      <span className="catalog-arrow" aria-hidden="true"><ArrowRight size={20}/></span>
     </span>
     <span className="block p-4">
      <b className="block font-display text-[17px] font-semibold leading-snug">{item.title}</b>
      <span className="mt-1.5 block text-sm leading-relaxed text-mute">Результат: {practiceResult(item)}</span>
      <span className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
       {free ? <span className={plaque + ' text-success'}>Бесплатно</span> : live?.access ? <span className={plaque + ' text-success'}>{practiceOffer(live).label}</span> : live ? <CoursePrice course={live}/> : <span className={plaque + ' text-mute'}>{practiceOffer(null).label}</span>}
       <span className="text-xs text-mute">{lessonsLabel(item.lessons.length)} · {minutes(practiceDuration(item))}{live?.access && count ? ` · ${count} отмечено` : ''}</span>
      </span>
      {matching && <span className="mt-2 block text-xs leading-relaxed text-violet">В программе: {matching.title}</span>}
     </span>
    </Tap>
   </article>
  })}{!courses.length && <div className="rounded-2xl border border-dashed border-line p-5 text-center"><p className="text-sm text-mute">По этому запросу курсов нет.</p><Tap onClick={reset} className="mt-3 min-h-11 text-sm font-semibold text-violet">Сбросить поиск и фильтры</Tap></div>}</EditorialCards>
  <section className="mt-5 rounded-2xl border border-line bg-card p-4" aria-labelledby="og-lesson-format" data-og-lesson-format>
   <h2 id="og-lesson-format" className="text-sm font-semibold">Как устроен урок</h2>
   <ul className="mt-3 space-y-2.5 text-sm leading-relaxed">
    <li className="flex gap-3"><BookOpen size={18} className="mt-0.5 shrink-0 text-violet" aria-hidden="true"/><span><b className="font-semibold">Понять.</b> Объяснение и разобранный пример{lengths.length ? `, урок от ${Math.min(...lengths)} до ${Math.max(...lengths)} минут` : ''}.</span></li>
    <li className="flex gap-3"><PenLine size={18} className="mt-0.5 shrink-0 text-violet" aria-hidden="true"/><span><b className="font-semibold">Сделать.</b> Задание на твоей задаче и форма для результата.</span></li>
    <li className="flex gap-3"><ListChecks size={18} className="mt-0.5 shrink-0 text-violet" aria-hidden="true"/><span><b className="font-semibold">Проверить.</b> Чек-лист готовности и вопрос с разбором.</span></li>
   </ul>
  </section>
  <details className="mt-3 border-b border-line">
   <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-violet">Подобрать курс под задачу</summary>
   <CoursePathway key={learningScope(user, isDemo)} scope={learningScope(user, isDemo)} mode="practice" go={go}/>
  </details>
  {!filtered && <section className="mt-4 rounded-2xl border border-line bg-card p-4" aria-label="Пример готового проекта" data-og-project-example>
   <h2 className="text-sm font-semibold">Пример готового проекта</h2>
   <p className="mt-1 text-xs leading-relaxed text-mute">В программе каждого курса есть открытый пример: что на входе, готовый результат и как его проверить. Здесь можно самому проверить форму из курса по вайбкодингу.</p>
   <a className="mt-1 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-violet" href="/learning/demo-qa/index.html" target="_blank" rel="noopener">Посмотреть пример готового проекта<ArrowRight size={16} aria-hidden="true"/></a>
  </section>}
  <AccessTiersNote courses={liveCourses.filter(item => ogPracticeCourses.some(outline => resolvePracticeCourse(outline, liveCourses)?.id === item.id))}/>
 </section>
}

function PracticeProgram({course, go, source}: {course: PracticeCourse; go: Route; source: Source}) {
 const liveCourses = useStore(state => state.courses), feed = useStore(state => state.feed)
 const live = resolvePracticeCourse(course, liveCourses)
 useCourseViewTelemetry(live?.id, source)
 const free = allLessonsFree(course, live, feed)
 const outline = course.lessons.map(lesson => ({lesson, remote: resolvePracticeLesson(live, lesson, feed)}))
 const previews = outline.filter(item => item.remote?.free_preview)
 const preview = previews[0], next = outline.find(item => item.remote && !item.remote.completed), count = outline.filter(item => item.remote?.completed).length
 const duration = practiceDuration(course), projectLesson = practiceProjectLesson(course)
 const demo = ogProjectDemos[course.key]
 const projectIndex = projectLesson ? course.lessons.findIndex(lesson => lesson.key === projectLesson.key) : -1
 const lengths = course.lessons.map(lesson => lesson.minutes)
 const refund = legalLink('refund')
 const open = live?.access || free
 return <section data-og-program={course.key}>
  <div className="overflow-hidden rounded-[24px] border border-line bg-card" data-og-program-hero>
   <PracticeArtwork courseKey={course.key} size="program"/>
   <div className="p-5">
    <p className="text-[11px] font-bold uppercase tracking-[.12em] text-violet">Курс · {lessonsLabel(course.lessons.length)} · {minutes(duration)}</p>
    <h1 className="mt-2 font-display text-[24px] font-semibold leading-tight">{course.title}</h1>
    <p className="mt-2 text-sm leading-relaxed text-mute"><b className="font-semibold text-ink">Результат:</b> {practiceResult(course)}</p>
    <div className="mt-4" data-course-access>
     {open ? <><p className="flex items-center gap-2 text-sm font-semibold text-success"><Check size={17}/>{free ? 'Бесплатный курс' : live?.birthday_offer?.temporary ? 'Бесплатно в честь дня рождения' : 'Доступ к курсу открыт'}</p><p className="mt-2 text-xs text-mute">Отмечено {count} из {course.lessons.length} уроков</p><div role="progressbar" aria-label="Отмеченные уроки" aria-valuemin={0} aria-valuemax={course.lessons.length} aria-valuenow={count} className="mt-2 h-1.5 overflow-hidden rounded-full bg-card2"><div className="h-full rounded-full bg-violet" style={{width: count / course.lessons.length * 100 + '%'}}/></div>{next && <Tap onClick={() => go(practicePath(course.key, next.lesson.key))} className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-violet px-4 text-sm font-semibold text-on-violet">{count ? 'Продолжить курс' : 'Начать курс'}<ArrowRight size={17}/></Tap>}{!next && count === course.lessons.length && <><p role="status" className="mt-3 text-sm text-success">Все уроки отмечены.</p>{projectLesson && <Tap onClick={() => go(practicePath(course.key, projectLesson.key))} className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-violet/35 px-3 text-sm font-semibold text-violet"><ListChecks size={17} aria-hidden="true"/>Проверь проект по чек-листу</Tap>}</>}</>
     : live ? <>
      <CoursePrice course={live}/>
      {preview && <Tap onClick={() => go(practicePath(course.key, preview.lesson.key))} className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-violet/35 bg-card px-3 text-sm font-semibold text-violet"><BookOpen size={17}/>{previews.length > 1 ? `Вводные уроки бесплатно: ${previews.length}` : 'Бесплатный пробный урок'}</Tap>}
      <CoursePaymentAction course={live}/>
     </> : <><p className="text-sm font-semibold">Продажи курса пока не открыты</p><p className="mt-2 text-xs leading-relaxed text-mute">Программа уже доступна для знакомства. Условия доступа появятся после публикации курса.</p></>}
     {isDemo && <p className="mt-3 text-xs leading-relaxed text-mute">Демо с короткими примерами. Условная оплата без списания звёзд.</p>}
    </div>
   </div>
  </div>
  {live && !open && <FriendUnlockCard course={live}/>}
  <section className="mt-4 rounded-[23px] border border-line bg-card p-5" aria-labelledby="og-program-includes" data-og-program-includes>
   <h2 id="og-program-includes" className="font-display text-lg font-semibold">Что входит</h2>
   <dl className="mt-3 space-y-3 text-sm leading-relaxed">
    <div><dt className="font-semibold">Уроки</dt><dd className="mt-0.5 text-mute">{lessonsLabel(course.lessons.length)}{lengths.length ? ` от ${Math.min(...lengths)} до ${Math.max(...lengths)} минут` : ''}. В каждом объяснение, разобранный пример, своё задание и чек-лист готовности.</dd></div>
    <div><dt className="font-semibold">Время</dt><dd className="mt-0.5 text-mute">Около {minutes(duration)}, в своём темпе.</dd></div>
    <div><dt className="font-semibold">Итоговый проект</dt><dd className="mt-0.5 text-mute">{course.project}</dd></div>
   </dl>
   {projectLesson && <Tap onClick={() => go(practicePath(course.key, projectLesson.key))} className="mt-2 flex min-h-11 items-center gap-2 text-sm font-semibold text-violet">Задание итогового проекта<ArrowRight size={16}/></Tap>}
   {demo && <details className="mt-2 border-t border-line pt-1" data-og-project-demo={course.key}>
    <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-violet">Пример результата: {demo.title}</summary>
    <p className="mb-3 text-xs leading-relaxed text-mute">Учебный пример. Бесплатно, без начисления XP.</p>
    <dl className="space-y-3 text-sm leading-relaxed">
     <div><dt className="font-semibold">Что на входе</dt><dd className="mt-1 text-mute">{demo.input}</dd></div>
     <div><dt className="font-semibold">Что получилось</dt><dd className="mt-1 text-mute">{demo.output}</dd></div>
     <div><dt className="font-semibold">Как проверить</dt><dd className="mt-1 text-mute">{demo.check}</dd></div>
    </dl>
    {course.key === 'foundations' && <p className="mt-3 text-xs leading-relaxed text-mute">Достаточно доступного ИИ-чата и текстового редактора. Если нативный навык не доступен, сохрани инструкцию в файле и повтори проверку вручную.</p>}
    {course.key === 'coding' && <a className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-violet" href="/learning/demo-qa/index.html" target="_blank" rel="noopener">Проверить форму самому<ArrowRight size={16} aria-hidden="true"/></a>}
   </details>}
  </section>
  <section className="mt-4 flex items-center gap-4 rounded-[23px] border border-line bg-card p-4" aria-label="Автор курса" data-og-author>
   {practiceAuthor.photo ? <img src={practiceAuthor.photo} alt="" width={56} height={56} className="h-14 w-14 shrink-0 rounded-full object-cover"/> : <span aria-hidden="true" className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-violet text-base font-semibold text-on-violet">{practiceAuthor.name.split(/\s+/).map(word => word[0]).join('').slice(0, 2)}</span>}
   <span className="min-w-0 flex-1">
    <span className="block text-xs font-semibold uppercase tracking-wide text-violet">Автор курса</span>
    <b className="mt-0.5 block text-sm">{practiceAuthor.name}</b>
    <span className="mt-0.5 block text-xs leading-relaxed text-mute">{practiceAuthor.line}</span>
    <a href={practiceAuthor.href} onClick={event => {event.preventDefault(); openLink(practiceAuthor.href)}} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-violet">Страница автора<ArrowRight size={15} aria-hidden="true"/></a>
   </span>
  </section>
  <h2 className="mb-2 mt-7 font-display text-lg font-semibold">Программа курса</h2><p className="mb-3 text-xs leading-relaxed text-mute">{open ? 'Выбирай урок и сохраняй результат практики.' : preview ? previews.length > 1 ? 'Вводные уроки открыты бесплатно. Остальные уроки - после получения доступа к курсу.' : 'Пробный урок открыт бесплатно. Остальные уроки - после получения доступа к курсу.' : live ? 'Уроки полной программы открываются после получения доступа к курсу.' : 'Материалы появятся после публикации курса.'}</p>
  <div className="overflow-hidden rounded-[23px] border border-line bg-card">{outline.map(({lesson, remote}, index) => {
   const available = canOpenPracticeLesson(live, remote)
   return <Tap key={lesson.key} onClick={() => go(practicePath(course.key, lesson.key))} className="flex min-h-[82px] w-full items-center gap-3 border-b border-line px-4 py-4 text-left last:border-b-0" data-practice-lesson={lesson.key}>
    <span className={'grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-semibold ' + (remote?.completed ? 'bg-mint/15 text-success' : 'bg-bg text-mute')}>{remote?.completed ? <Check size={16}/> : String(index + 1).padStart(2, '0')}</span><span className="min-w-0 flex-1"><b className="block text-sm leading-snug">{cleanTitle(lesson.title)}</b><span className="mt-1 block text-xs text-mute">{minutes(lesson.minutes)}{projectIndex >= 0 && index > projectIndex ? ' · дополнительная практика' : ''}{remote?.completed ? ' · отмечено' : remote?.free_preview || live?.birthday_offer?.temporary ? ' · бесплатно' : ' · в платном курсе'}</span></span>{available ? <ArrowRight size={16} className="shrink-0 text-violet"/> : <LockKeyhole size={15} className="shrink-0 text-mute"/>}
   </Tap>
  })}</div>
  <section className="mt-7" aria-labelledby="og-course-faq" data-og-course-faq>
   <h2 id="og-course-faq" className="mb-2 font-display text-lg font-semibold">Вопросы о курсе</h2>
   <div className="overflow-hidden rounded-[23px] border border-line bg-card">{practiceFaq(course).map(item => <details key={item.id} className="group border-b border-line px-4 last:border-b-0" data-faq={item.id}>
    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">{item.question}<ArrowRight size={16} aria-hidden="true" className="shrink-0 text-violet transition-transform group-open:rotate-90"/></summary>
    <p className="pb-4 text-sm leading-relaxed text-mute">{item.answer}{item.id === 'refund' && refund ? <> <a href={refund} onClick={event => {event.preventDefault(); openLink(refund)}} className="font-semibold text-violet">Условия возврата</a></> : null}</p>
   </details>)}</div>
  </section>
  <div className="mt-4 flex flex-wrap items-center gap-x-5">
   <Tap onClick={() => go('/og-practice')} className="flex min-h-12 items-center gap-2 text-sm font-semibold text-violet"><ArrowLeft size={16}/>Все курсы</Tap>
   <Tap onClick={() => go('/start')} className="flex min-h-12 items-center gap-2 text-sm font-semibold text-violet">Пока изучаю ИИ - начать бесплатно<ArrowRight size={16}/></Tap>
  </div>
 </section>
}

function ContinuousCourse({course, first, go, source}: {course: PracticeCourse; first: PracticeCourse['lessons'][number]; go: Route; source: Source}) {
 const liveCourses = useStore(state => state.courses), feed = useStore(state => state.feed)
 const live = resolvePracticeCourse(course, liveCourses)
 const ref = useRef<HTMLElement>(null)
 const start = course.lessons.findIndex(lesson => lesson.key === first.key)
 const [positioned, setPositioned] = useState(start <= 0)
 const accessible = course.lessons.map(lesson => canOpenPracticeLesson(live, resolvePracticeLesson(live, lesson, feed)))
 const selectedAllowed = accessible[start]
 const left = start > 0 ? accessible.lastIndexOf(false, start - 1) + 1 : 0
 const blocked = accessible.indexOf(false, start + 1)
 const visible = selectedAllowed ? course.lessons.slice(left, blocked < 0 ? undefined : blocked) : [first]
 const projectLesson = practiceProjectLesson(course)
 const projectOpen = projectLesson && accessible[course.lessons.findIndex(lesson => lesson.key === projectLesson.key)]
 const goToProject = () => {
  if (!projectLesson) return
  if (projectLesson.key !== first.key) {go(practicePath(course.key, projectLesson.key)); return}
  ref.current?.querySelector<HTMLElement>('[data-course-reading-lesson="' + projectLesson.key + '"] h2')?.scrollIntoView({block:'start'})
 }
 useEffect(() => {
  if (start <= 0 || !selectedAllowed) return
  const frame = requestAnimationFrame(() => {
   const target = Array.from(ref.current?.querySelectorAll<HTMLElement>('[data-course-reading-lesson]') ?? []).find(item => item.dataset.courseReadingLesson === first.key)
   target?.scrollIntoView({block:'start', behavior:'instant'})
   setPositioned(true)
  })
  return () => cancelAnimationFrame(frame)
 }, [first.key, start, selectedAllowed])
 return <section ref={ref} className="og-course-reading" aria-label={`Курс ${course.title}`}>
  <div className="og-course-reading-progress" aria-hidden="true"><span/></div>
  <Tap className="og-reader-back" onClick={() => go(practicePath(course.key))}><ArrowLeft size={17}/>К программе</Tap>
  <header className="og-course-reading-cover">
   <PracticeArtwork courseKey={course.key}/>
   <div><span>Курс OG CRE8R²</span><h1>{course.title}</h1></div>
  </header>
  {visible.map(lesson => <LazyCourseLesson key={lesson.key} course={course} lesson={lesson} go={go} eager={lesson.key === first.key} observe={positioned} source={source}/>)}
  {selectedAllowed && <footer className="mt-5 rounded-3xl border border-line bg-card p-5" aria-label="Дальше по курсу">
   <h2 className="font-display text-lg font-semibold">{blocked >= 0 ? 'Продолжение курса' : 'Конец программы'}</h2>
   <p className="mt-2 text-sm leading-relaxed text-mute">{blocked >= 0 ? 'Условия доступа к следующим урокам есть в программе курса.' : projectOpen ? 'Сверь свою работу с заданием итогового проекта.' : 'К любому открытому уроку можно вернуться из программы.'}</p>
   <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
    {blocked < 0 && projectOpen && <Tap onClick={goToProject} className="min-h-11 rounded-xl bg-violet px-4 text-sm font-semibold text-on-violet">К заданию итогового проекта</Tap>}
    <Tap onClick={() => go(practicePath(course.key))} className="min-h-11 text-sm font-semibold text-violet">К программе</Tap>
   </div>
  </footer>}
 </section>
}

function LazyCourseLesson({course, lesson, go, eager, observe, source}: {course: PracticeCourse; lesson: PracticeCourse['lessons'][number]; go: Route; eager: boolean; observe: boolean; source: Source}) {
 const ref = useRef<HTMLDivElement>(null)
 const [opened, setOpened] = useState(eager)
 const visible = useElementVisible(ref, observe && !opened)
 useEffect(() => {if (visible) setOpened(true)}, [visible])
 return <div className="og-course-reading-lesson" data-course-reading-lesson={lesson.key}>
  {opened ? <SecurePracticeLesson course={course} lesson={lesson} go={go} remember={eager} source={source}/> : <div ref={ref} className="og-course-reading-placeholder" aria-label={`Далее: ${lesson.title}`}>{lesson.title}</div>}
 </div>
}

/**
 * `remember` is false for lessons that the single-scroll reader loads ahead: only the lesson the learner opened
 * becomes the place to continue from, together with the step reached inside it.
 * `source` is 'post' when the courses window was opened from a news post.
 */
export function SecurePracticeLesson({course, lesson, go, remember = true, source = 'course'}: {course: PracticeCourse; lesson: PracticeCourse['lessons'][number]; go: Route; remember?: boolean; source?: Source}) {
 const liveCourses = useStore(state => state.courses), feed = useStore(state => state.feed), me = useStore(state => state.me)
 const live = resolvePracticeCourse(course, liveCourses), remote = resolvePracticeLesson(live, lesson, feed), allowed = canOpenPracticeLesson(live, remote)
 const [result, setResult] = useState<{id: number; courseId: number; owner: string | null; lesson: Lesson | null; error?: string} | null>(null), [retry, setRetry] = useState(0)
 const [busy, setBusy] = useState(false), finishing = useRef(false)
 const [quizOpen, setQuizOpen] = useState(false)
 const [quizResult, setQuizResult] = useState<LessonQuizAttempt | null>(null)
 const quizPanel = useRef<HTMLDivElement>(null)
 useEffect(() => {if (quizOpen) quizPanel.current?.focus({preventScroll: true})}, [quizOpen])
 const account = me?.id, scope = useMemo(() => ({userId: account, mode: isDemo ? 'demo' as const : 'live' as const}), [account, isDemo])
 const owner = practiceProgressStorageKey(scope), session = useRef<{active: boolean} | null>(null)
 const previewed = useRef<string | null>(null)
 const id = remote?.id, courseId = live?.id
 useEffect(() => {
  const token = {active: true}; session.current = token; finishing.current = false; setBusy(false)
  setQuizOpen(false); setQuizResult(null)
  return () => {token.active = false}
 }, [id, courseId, owner, allowed])
 useEffect(() => {
  if (!allowed || !id || !courseId) return
  let active = true
  setResult({id, courseId, owner, lesson: null})
  api.lesson(id).then(value => {
   if (!active || useStore.getState().me?.id !== account) return
   if (value.id !== id || value.course_id !== courseId || value.kind !== 'lesson' || !value.published) {setResult({id, courseId, owner, lesson: null, error: 'not_found'}); return}
   setResult({id, courseId, owner, lesson: value})
   if (remember) {const progress = readPracticeProgress(scope); writePracticeProgress(scope, {...progress, lastLesson: lesson.key})}
  }).catch(error => {if (active && useStore.getState().me?.id === account) {useStore.getState().guard(error); setResult({id, courseId, owner, lesson: null, error: error instanceof ApiError ? error.code : 'network'})}})
  return () => {active = false}
 }, [id, courseId, allowed, retry, lesson.key, account, scope, owner, remember])
 // Owner tags make render safety independent of the parent's keyed remount and effect timing.
 const currentResult = result?.id === id && result?.courseId === courseId && result?.owner === owner ? result : null
 const loaded = currentResult?.lesson ?? null, error = currentResult?.error
 const completed = !!loaded?.completed || !!remote?.completed
 useEffect(() => {
  if (!me?.id || !courseId || !loaded || !loaded.free_preview || live?.access || loaded.course_id !== courseId) return
  const key = `${me.id}:${courseId}:${loaded.id}`
  if (previewed.current === key) return
  previewed.current = key
  track('course_preview', {course_id: courseId, source}, loaded.id)
 }, [loaded, courseId, live?.access, me?.id, source])
 const resumeStep = useMemo(() => {
  if (!remember) return undefined
  const saved = readPracticeProgress(scope).step
  return saved?.lesson === lesson.key ? saved.step : undefined
 }, [remember, scope, lesson.key])
 const onStep = (step: PracticeStep) => {
  if (!remember || useStore.getState().me?.id !== account) return
  writePracticeProgress(scope, {...readPracticeProgress(scope), lastLesson: lesson.key, step: {lesson: lesson.key, step}})
 }
 const back = () => go(practicePath(course.key))
 const index = course.lessons.findIndex(item => item.key === lesson.key), next = course.lessons[index + 1]
 // The reader above already has «К программе» and the window has Back: the locked lesson adds no third exit.
 if (!allowed || error === 'course_locked') return <section className="rounded-[25px] border border-line bg-card p-5" data-paid-lesson-locked><p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-violet"><LockKeyhole size={15} className="shrink-0" aria-hidden="true"/>Урок {index + 1} из {course.lessons.length} · {minutes(lesson.minutes)} · в полной программе</p><h1 className="mt-2 font-display text-[21px] font-semibold leading-tight">{cleanTitle(lesson.title)}</h1><p className="mt-3 text-sm leading-relaxed text-mute">{live && remote ? 'Этот урок входит в полную программу. Открой курс, чтобы перейти к материалам и практике.' : 'Урок пока недоступен. Открой программу, чтобы посмотреть опубликованные материалы.'}</p>{live && !live.access && <div className="mt-4"><CoursePrice course={live}/></div>}{live && <CoursePaymentAction course={live}/>}</section>
 if (!loaded) return <section className="rounded-[25px] border border-line bg-card p-5" aria-busy={!error}><Tap onClick={back} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-violet"><ArrowLeft size={17}/>К программе</Tap><h1 className="mt-3 font-display text-xl font-semibold">{cleanTitle(lesson.title)}</h1><p role="status" className="mt-3 text-sm text-mute">{error ? 'Не удалось загрузить урок. Проверь соединение и попробуй ещё раз.' : 'Открываем урок…'}</p>{error && <Tap onClick={() => setRetry(value => value + 1)} className="mt-4 min-h-11 font-semibold text-violet">Повторить загрузку</Tap>}</section>
 const finish = async () => {
  const token = session.current
  const current = () => !!token?.active && session.current === token && useStore.getState().me?.id === account
  if (!current() || finishing.current || completed || (loaded.quiz.length > 0 && (!quizResult?.done || quizResult.practice))) return
  finishing.current = true; setBusy(true)
  try {
   const store = useStore.getState(), fromXp = store.me?.xp ?? 0
   const response = await api.complete(loaded.id, quizResult?.answers ?? [], quizResult?.attemptId)
   if (!current()) return
   store.setMe(response.me); store.markLessonCompleted(loaded.id); setResult({id: loaded.id, courseId: loaded.course_id!, owner, lesson: {...loaded, completed: true}})
   const progress = readPracticeProgress(scope); writePracticeProgress(scope, {lastLesson: lesson.key, done: [...progress.done, lesson.key]})
   if (quizResult) {
    if (!response.already) store.setReward({result: response, fromXp, lessonId: loaded.id, stayInReader: true})
    setQuizOpen(false); setQuizResult(null)
    return
   }
   if (!response.already) store.toast('Ознакомление отмечено' + (response.gained ? ` · +${response.gained} XP за участие` : ''))
   await store.boot()
  } catch (error) {if (current()) {useStore.getState().guard(error); useStore.getState().toast(errorText(error))}}
  finally {if (current()) {finishing.current = false; setBusy(false)}}
 }
 const nextOpen = next && canOpenPracticeLesson(live, resolvePracticeLesson(live, next, feed))
 const trial = !live?.access && !allLessonsFree(course, live, feed)
 return <PracticeReader course={course} lesson={{key: lesson.key, title: loaded.title, minutes: loaded.minutes, subtitle: loaded.subtitle, body: loaded.body}} index={index} total={course.lessons.length} userId={account === undefined ? undefined : `${scope.mode}:${account}`} resumeStep={resumeStep} onStep={onStep}>
  <div data-navigation-busy={busy || undefined} className="mt-5 rounded-[22px] border border-line bg-card p-4">
   <p className="text-sm font-semibold">{loaded.quiz.length ? completed ? 'Урок пройден' : 'Проверка понимания' : completed ? 'Ознакомление отмечено' : 'Отметить ознакомление'}</p>
   <p className="mt-2 text-xs leading-relaxed text-mute">{loaded.quiz.length ? 'Квиз проверяет ответы по уроку. Он не проверяет твою практическую работу или итоговый проект.' : 'Отметь урок, когда сделаешь задание и сверишь работу с критериями в шаге «Сделать». Отметку ставишь ты сам, работу она не проверяет.'} {isDemo ? 'Демо: отметка относится только к этому режиму.' : 'Отметка сохраняется в аккаунте.'}</p>
   {loaded.quiz.length > 0 ? quizOpen ? <div ref={quizPanel} tabIndex={-1} className="mt-3">
    <Quiz lessonId={loaded.id} topic={loaded.title} quiz={loaded.quiz} practice={completed} onDone={setQuizResult} onReviewLesson={() => quizPanel.current?.closest('article')?.querySelector('header')?.scrollIntoView({block: 'start'})}/>
    {quizResult?.done && !completed && !quizResult.practice && <Tap onClick={finish} disabled={busy} className="mt-3 min-h-12 w-full rounded-2xl bg-violet px-3 text-sm font-semibold text-on-violet">{busy ? 'Сохраняем…' : 'Забрать +' + (loaded.xp + quizResult.bonus) + ' XP'}</Tap>}
   </div> : <Tap onClick={() => setQuizOpen(true)} className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-violet px-3 text-sm font-semibold text-on-violet">{completed ? 'Повторить проверку' : 'Проверить понимание'}<ArrowRight size={17}/></Tap>
   : <Tap onClick={finish} disabled={busy || completed} className={'mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border px-3 text-sm font-semibold ' + (completed ? 'border-mint/30 bg-mint/10 text-success' : 'border-violet bg-violet text-on-violet')}>{completed ? <><Check size={17}/>Ознакомление отмечено</> : busy ? 'Сохраняем…' : <>Я ознакомился<Check size={17}/></>}</Tap>}
   {completed && nextOpen && !trial && <Tap onClick={() => go(practicePath(course.key, next.key))} className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 font-semibold text-violet">Следующий урок<ArrowRight size={17} aria-hidden="true"/></Tap>}
  </div>
  {trial && <div className="mt-4 rounded-[22px] border border-violet/30 bg-card p-4" data-trial-end>
   <p className="text-xs font-semibold uppercase tracking-wide text-violet">Бесплатный пробный урок</p>
   <p className="mt-2 text-sm font-semibold leading-snug">{completed ? `Ты сделал: пробный урок «${cleanTitle(loaded.title)}»` : loaded.subtitle ? `В этом уроке: ${afterColon(loaded.subtitle)}` : `Пробный урок «${cleanTitle(loaded.title)}»`}</p>
   {next ? <p className="mt-2 text-sm leading-snug" data-trial-next>Дальше: урок {index + 2} · {cleanTitle(next.title)} · {minutes(next.minutes)}</p> : <p className="mt-2 text-sm leading-snug">Дальше: итоговый проект курса.</p>}
   {nextOpen ? <Tap onClick={() => go(practicePath(course.key, next.key))} className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-violet px-3 text-sm font-semibold text-on-violet">Открыть урок {index + 2}<ArrowRight size={17} aria-hidden="true"/></Tap>
    : live ? <><p className="mt-2 text-xs leading-relaxed text-mute">Следующие уроки и итоговый проект входят в полную программу.</p><div className="mt-3"><CoursePrice course={live}/></div><CoursePaymentAction course={live}/></> : null}
  </div>}
 </PracticeReader>
}
