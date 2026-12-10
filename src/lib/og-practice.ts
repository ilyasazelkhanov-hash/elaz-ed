import directory from '../../content/ai-practice-2026-10-25/course-directory.json' with {type:'json'}

import gamedevCourse from './gamedev-course.json' with {type:'json'}
import videoEditingCourse from './video-editing-course.json' with {type:'json'}
import { resolvePracticeCourse } from './og-course-access.ts'
import type { Course } from './types'

// A lesson marked server_only exists only in the live database (its text is paid and stays out of
// this public repo), so the offline demo, which reads bundled bodies, leaves it out.
type DirectoryLesson = {key: string; title: string; minutes: number; server_only?: boolean}
const outlines = directory as Array<Omit<typeof directory[number], 'lessons'> & {lessons: DirectoryLesson[]}>
export const ogPracticeDemoCourses = outlines.map(course => ({...course, lessons: course.lessons.filter(lesson => !lesson.server_only)}))
const liveOnlyCourses = [gamedevCourse, videoEditingCourse]
export const ogPracticeCourses = [...outlines, ...liveOnlyCourses]
export type PracticeCourse = typeof ogPracticeCourses[number]

export function visiblePracticeCourses(courses: Course[], demo: boolean): PracticeCourse[] {
 if (demo) return ogPracticeDemoCourses
 const published = [...outlines, ...liveOnlyCourses.filter(outline => resolvePracticeCourse(outline, courses))]
 return published.map(outline => {
  const mapped = resolvePracticeCourse(outline, courses)?.practice_lessons
  if (!mapped) return outline
  const keys = new Set(mapped.map(lesson => lesson.key))
  return {...outline, lessons: outline.lessons.filter(lesson => keys.has(lesson.key))}
 })
}
/** The four parts of a lesson in reading order. Tools and links are a collapsed appendix, not a step. */
export const practiceSteps = ['understand', 'try', 'do', 'check'] as const
export type PracticeStep = typeof practiceSteps[number]
export const practiceStepTitles: Record<PracticeStep, string> = {understand: 'Понять', try: 'Попробуй', do: 'Сделать', check: 'Проверь себя'}
const isPracticeStep = (value: unknown): value is PracticeStep => typeof value === 'string' && (practiceSteps as readonly string[]).includes(value)
/** `step` is the place inside `lastLesson`; a step saved for another lesson is dropped, never carried over. */
export type PracticeProgress = {done: string[]; lastLesson: string | null; step?: {lesson: string; step: PracticeStep}}
export const practiceTopics = ['Все', 'С нуля', 'Текст', 'Дизайн', 'Видео', 'Код', 'Автоматизация']
const topics: Record<string, string[]> = {
 foundations: ['С нуля'], text: ['Текст', 'Дизайн'], media: ['Дизайн', 'Видео'],
 coding: ['Код'], 'gamedev-starter': ['Код'], 'video-editing-workshop': ['С нуля', 'Видео'], automation: ['Автоматизация'],
}
const lessonKeys = new Set(ogPracticeCourses.flatMap(course => course.lessons.map(lesson => lesson.key)))
export type PracticeProgressScope = {userId: string | number | undefined; mode: 'demo' | 'live'}
const changeEvent = 'og:practice-progress'
// Bump when the lesson sequence or completion meaning changes. Unowned v1 data is never adopted.
const catalogVersion = '2026-11-11'
type ProgressStorage = Pick<Storage, 'getItem'>
type WritableProgressStorage = ProgressStorage & Pick<Storage, 'setItem'>

export function practiceProgressStorageKey(scope: PracticeProgressScope): string | null {
 const user = scope.userId
 if (scope.mode === 'live' && (user === undefined || user === '' || user === 0)) return null
 return `og-practice-v2:${scope.mode}:${encodeURIComponent(String(user ?? 'guest'))}`
}
function normalize(progress: PracticeProgress): PracticeProgress {
 const lastLesson = progress.lastLesson && lessonKeys.has(progress.lastLesson) ? progress.lastLesson : null
 const step = progress.step
 return {
  done: [...new Set(progress.done.filter(key => lessonKeys.has(key)))],
  lastLesson,
  ...(lastLesson && step && step.lesson === lastLesson && isPracticeStep(step.step) ? {step: {lesson: lastLesson, step: step.step}} : {}),
 }
}
export function readPracticeProgress(scope: PracticeProgressScope, storage?: ProgressStorage): PracticeProgress {
 const empty: PracticeProgress = {done: [], lastLesson: null}, key = practiceProgressStorageKey(scope)
 if (!key) return empty
 try {
  const value: unknown = JSON.parse((storage ?? localStorage).getItem(key) || 'null')
  if (!value || typeof value !== 'object') return empty
  const record = value as Record<string, unknown>
  if (record.version !== 2 || record.catalogVersion !== catalogVersion || record.mode !== scope.mode || record.userId !== String(scope.userId ?? 'guest') || typeof record.updatedAt !== 'number' || !Number.isFinite(record.updatedAt)) return empty
  const lastLesson = typeof record.lastLesson === 'string' ? record.lastLesson : null
  const course = ogPracticeCourses.find(course => course.lessons.some(lesson => lesson.key === lastLesson))
  return normalize({
   // Server progress is authoritative in live mode. Local data can only suggest a reading position.
   done: scope.mode === 'demo' && Array.isArray(record.done) ? record.done.filter((key): key is string => typeof key === 'string') : [],
   lastLesson: course && course.key === record.courseKey ? lastLesson : null,
   ...(record.step && typeof record.step === 'object' ? {step: record.step as PracticeProgress['step']} : {}),
  })
 } catch { return empty }
}
export function writePracticeProgress(scope: PracticeProgressScope, progress: PracticeProgress, storage?: WritableProgressStorage): boolean {
 const key = practiceProgressStorageKey(scope)
 if (!key) return false
 try {
  const value = normalize(progress), course = ogPracticeCourses.find(course => course.lessons.some(lesson => lesson.key === value.lastLesson))
  ;(storage ?? localStorage).setItem(key, JSON.stringify({version: 2, catalogVersion, userId: String(scope.userId ?? 'guest'), mode: scope.mode, ...value, done: scope.mode === 'demo' ? value.done : [], courseKey: course?.key ?? null, updatedAt: Date.now()}))
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(changeEvent))
  return true
 } catch { return false }
}
export function subscribePracticeProgress(scope: PracticeProgressScope, listener: () => void) {
 const key = practiceProgressStorageKey(scope)
 const onStorage = (event: StorageEvent) => { if (key && (!event.key || event.key === key)) listener() }
 window.addEventListener(changeEvent, listener)
 window.addEventListener('storage', onStorage)
 return () => { window.removeEventListener(changeEvent, listener); window.removeEventListener('storage', onStorage) }
}
/** The project assignment is not necessarily the last lesson: some courses have extra applications. */
const projectLessons: Record<string, string> = {foundations: 'foundations-compare', text: 'text-project', media: 'media-project', coding: 'block-agent-reach', automation: 'automation-project', 'gamedev-starter': 'gamedev-project', 'video-editing-workshop': 'video-editing-project'}
export function practiceProjectLesson(course: PracticeCourse) {
 return course.lessons.find(lesson => lesson.key === projectLessons[course.key]) ?? null
}
export function practicePath(courseKey: string, lessonKey?: string) {
 return `/og-practice/${courseKey}${lessonKey ? `/${lessonKey}` : ''}`
}
export function getPracticeResume(progress: PracticeProgress, canOpen: (course: PracticeCourse, lesson: PracticeCourse['lessons'][number]) => boolean = () => true) {
 const {done, lastLesson} = normalize(progress)
 const recent = ogPracticeCourses.find(course => course.lessons.some(lesson => lesson.key === lastLesson))
 if (recent) {
  const lesson = recent.lessons.find(lesson => lesson.key === lastLesson && !done.includes(lesson.key) && canOpen(recent, lesson))
   ?? recent.lessons.find(lesson => !done.includes(lesson.key) && canOpen(recent, lesson))
  if (lesson) return {course: recent, lesson}
 }
 for (const course of ogPracticeCourses) {
  if (!course.lessons.some(lesson => done.includes(lesson.key))) continue
  const lesson = course.lessons.find(lesson => !done.includes(lesson.key) && canOpen(course, lesson))
  if (lesson) return {course, lesson}
 }
 return null
}
const searchable = (value: string) => value.toLocaleLowerCase('ru').replaceAll('ё', 'е')
const practiceTokens = (query: string) => searchable(query).trim().split(/\s+/).filter(Boolean)
export function findPracticeMatchingLesson(course: Pick<PracticeCourse, 'lessons'>, query: string) {
 const tokens = practiceTokens(query)
 return tokens.length ? course.lessons.find(lesson => {
  const title = searchable(lesson.title)
  return tokens.every(token => title.includes(token))
 }) : undefined
}
const courseTools: Record<string, string> = {
 foundations: 'Agent Skills, Claude Projects, коннекторы, Context7',
 text: 'Gemini Notebook, Deep Research, Gamma, Claude Docs',
 media: 'CapCut, Descript, ElevenLabs, Suno, HyperFrames',
 coding: 'Context7, Playwright MCP, Antigravity, OpenCode, Codex, Claude Code, GitHub Pages',
 automation: 'ChatGPT Work, Claude Schedule, Gemini Задачи, коннекторы, Skills',
 'gamedev-starter': 'Godot, GUT, Playwright MCP, Blender, itch.io',
 'video-editing-workshop': 'FFmpeg, Auto-Editor, PySceneDetect, faster-whisper, HyperFrames, Remotion, OpenTimelineIO',
}
export function practiceMatches(course: Omit<PracticeCourse, 'search_terms'> & {search_terms?: string[]}, topic: string, query: string) {
 if (topic !== 'Все' && !topics[course.key]?.includes(topic)) return false
 const terms = course.search_terms ?? ogPracticeCourses.find(item => item.key === course.key)?.search_terms ?? []
 const text = searchable([course.title, course.goal, course.project, ...course.lessons.map(lesson => lesson.title), ...terms, courseTools[course.key] ?? ''].join(' '))
 return practiceTokens(query).every(term => text.includes(term))
}
/** What a beginner gets from a course, in plain words, for the catalog card and the program header. */
const courseResults: Record<string, string> = {
 foundations: 'свой набор для работы с ИИ (бриф, свой Skill и сравнение двух сервисов)',
 text: 'справка с доказательствами, проверенный отчёт и пять слайдов',
 media: 'обложка, ролик на 15 секунд, голос и музыка с проверкой прав',
 coding: 'рабочая учебная страница с критериями приёмки и историей версий',
 automation: 'сводка по расписанию, отчёт из файлов и пилот своего агента на две недели',
 'gamedev-starter': 'мини-арена в Godot с врагом, здоровьем и опытом, собранная для браузера',
 'video-editing-workshop': 'вертикальный ролик с чистым голосом и субтитрами и монтажный лист для повторной сборки',
}
/** Without a written result the project line is used, lower-cased and without an inner colon. */
export function practiceResult(course: Pick<PracticeCourse, 'key' | 'project'>): string {
 const known = courseResults[course.key]
 if (known) return known
 const text = course.project.trim().replace(/\.$/, '').replace(/^([^:]{1,40}):\s*/, '$1 (').replace(/^(.+\([^)]*)$/, '$1)')
 // «Справка…» becomes «справка…», but ИИ, Godot or OpenCode at the start keep their case.
 return /^[А-ЯЁ][а-яё]/.test(text) ? text.charAt(0).toLocaleLowerCase('ru') + text.slice(1) : text
}

export type PracticeSection = 'reading' | 'practice' | 'check' | 'resources'
/** Keep complete Markdown sections, including fenced examples, together when switching reader views. */
export function practiceSections(markdown: string): Record<PracticeSection, string> {
 const groups: Record<PracticeSection, string[]> = {reading: [], practice: [], check: [], resources: []}
 let section: PracticeSection = 'reading', fence: {marker: string; length: number} | null = null
 for (const line of markdown.split('\n')) {
  const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
  if (marker) {
   if (!fence) fence = {marker: marker[1][0], length: marker[1].length}
   else if (marker[1][0] === fence.marker && marker[1].length >= fence.length && !marker[2].trim()) fence = null
  } else if (!fence) {
   const title = /^##\s+(.+)$/.exec(line)?.[1]
   if (title) section = /^(Самостоятельная работа|Сделай по шагам|Для продвинутых|Дополнительная практика|Критерии готовности|Завершение курса)/i.test(title) ? 'practice'
    : /^(Проверь себя|Разбор ответа|Самопроверка)/i.test(title) ? 'check'
    : /^(Ссылки|Какие инструменты|Бесплатно и платно|Другие конкретные инструменты)/i.test(title) ? 'resources' : 'reading'
  }
  groups[section].push(line)
 }
 return Object.fromEntries(Object.entries(groups).map(([key, lines]) => [key, lines.join('\n').trim()])) as Record<PracticeSection, string>
}

type Subsection = {title: string | null; text: string}
/** `## ` parts of one section group, keeping fenced code inside its part. */
function subsections(markdown: string): Subsection[] {
 const parts: Subsection[] = []
 let current: Subsection = {title: null, text: ''}, fence: {marker: string; length: number} | null = null
 for (const line of markdown.split('\n')) {
  const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
  if (marker) {
   if (!fence) fence = {marker: marker[1][0], length: marker[1].length}
   else if (marker[1][0] === fence.marker && marker[1].length >= fence.length && !marker[2].trim()) fence = null
  }
  const title = !fence && !marker ? /^##\s+(.+)$/.exec(line)?.[1] : undefined
  if (title !== undefined) { if (current.title !== null || current.text.trim()) parts.push(current); current = {title: title.trim(), text: ''} }
  current.text += line + '\n'
 }
 if (current.title !== null || current.text.trim()) parts.push(current)
 return parts.map(part => ({...part, text: part.text.trim()}))
}
const bodyOf = (part: Subsection) => part.text.replace(/^##[^\n]*\n?/, '').trim()
const join = (parts: Subsection[]) => parts.map(part => part.text).join('\n\n').trim()
/** Plain text for the practice form and its exported file: links keep their label, emphasis marks go. */
export function plainLessonText(markdown: string): string {
 return markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '').replace(/^\s*[-*]\s+/gm, '• ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}
const sentence = (text: string) => { const value = plainLessonText(text).replace(/^•\s*/, '').replace(/[.;]\s*$/, '').trim(); return value.charAt(0).toLocaleUpperCase('ru') + value.slice(1) }

export type LessonAssignment = {
 /** Walkthrough before the assignment, e.g. «Сделай по шагам». */
 before: string
 /** The lesson's own «Самостоятельная работа», plus what to save from «Критерии готовности». */
 task: string | null
 /** Checkboxes from the lesson's «Критерии готовности»: list items, or a sentence split by semicolons. */
 criteria: string[]
 /** «Для продвинутых», «Завершение курса» and anything else after the criteria. */
 after: string
}
/** Splits the practice group of a lesson so the form asks exactly what the lesson asks. */
export function lessonAssignment(practice: string): LessonAssignment {
 const parts = subsections(practice)
 const taskAt = parts.findIndex(part => /^Самостоятельная работа/i.test(part.title ?? ''))
 const criteriaAt = parts.findIndex(part => /^Критерии готовности/i.test(part.title ?? ''))
 const end = Math.max(taskAt, criteriaAt)
 if (end < 0) return {before: practice.trim(), task: null, criteria: [], after: ''}
 const criteriaBody = criteriaAt >= 0 ? bodyOf(parts[criteriaAt]) : ''
 const items = [...criteriaBody.matchAll(/^\s*(?:[-*]|\d+[.)])\s+(.+(?:\n(?!\s*(?:[-*]|\d+[.)])\s)(?!\s*\n).+)*)/gm)].map(match => sentence(match[1].replace(/\s*\n\s*/g, ' ')))
 const paragraphs = criteriaBody.split(/\n\s*\n/).map(text => text.trim()).filter(text => text && !/^\s*(?:[-*]|\d+[.)])\s/.test(text))
 let criteria = items, notes = paragraphs
 if (!criteria.length && paragraphs.length) {
  criteria = paragraphs[0].split(/;\s*/).map(sentence).filter(Boolean)
  notes = paragraphs.slice(1)
 }
 const taskText = [taskAt >= 0 ? bodyOf(parts[taskAt]) : '', ...notes].filter(Boolean).map(plainLessonText).join('\n\n')
 return {
  before: join(parts.filter((_, index) => index < end && index !== taskAt && index !== criteriaAt)),
  task: taskText || null,
  criteria: criteria.filter(text => text.length > 0).slice(0, 12),
  after: join(parts.slice(end + 1)),
 }
}

/** «Проверь себя» stays open, «Разбор ответа» waits behind a button. */
export function lessonCheck(check: string): {question: string; answer: string} {
 const parts = subsections(check)
 const answer = parts.filter(part => /^(Разбор ответа)/i.test(part.title ?? ''))
 const question = parts.filter(part => !answer.includes(part)).map(part => /^Проверь себя/i.test(part.title ?? '') ? {...part, text: bodyOf(part)} : part)
 return {question: join(question), answer: join(answer.map(part => ({...part, text: bodyOf(part)})))}
}

/** Distinct web links in a Markdown fragment, for the «Инструменты и ссылки (N)» counter. */
export function practiceLinkCount(markdown: string): number {
 return new Set([...markdown.matchAll(/\]\((https?:\/\/[^)\s]+)\)|<(https?:\/\/[^>\s]+)>/g)].map(match => match[1] ?? match[2])).size
}

const plural = (n: number, forms: [string, string, string]) => {
 const a = Math.abs(n) % 100, b = a % 10
 return a > 10 && a < 20 ? forms[2] : b === 1 ? forms[0] : b >= 2 && b <= 4 ? forms[1] : forms[2]
}
export const lessonsLabel = (n: number) => `${n} ${plural(n, ['урок', 'урока', 'уроков'])}`
export const practiceMinutes = (n: number) => n >= 60 ? Math.floor(n / 60) + ' ч' + (n % 60 ? ' ' + n % 60 + ' мин' : '') : n + ' мин'
export const practiceDuration = (course: Pick<PracticeCourse, 'lessons'>) => course.lessons.reduce((sum, lesson) => sum + lesson.minutes, 0)
