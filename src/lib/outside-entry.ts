import { isWarmupStartParam, parseGuideStartParam, WARMUP_ID } from './discovery-events.ts'
import { START_PARAM_LIMIT, splitEntrySource, withEntrySource } from './entry-source.ts'
import { ogPracticeCourses, ogPracticeDemoCourses } from './og-practice.ts'

const courseCode = '(?:CORE-000|(?:VC|ENG|AU|AG|CR|DS|MK|DT|BI)-(?:101|201|301))'
const courseRoute = new RegExp(`^/(?:courses/(?:courses/)?|academy/courses/)${courseCode}$`)

/** Public content only. Never relay search strings, drafts, admin routes or account data. */
export function publicEntryHash(value: string): string | null {
  const path = value.replace(/^#/, '').replace(/\/$/, '')
  if (['/blog', '/courses', '/courses/start', `/courses/start/${WARMUP_ID}`, '/courses/og-practice', '/academy'].includes(path)) return `#${path}`
  const post = /^\/blog\/([1-9]\d*)$/.exec(path)
  if (post && Number.isSafeInteger(Number(post[1]))) return `#${path}`
  const guide = /^\/courses\/start\/([a-z-]+)$/.exec(path)
  if (guide && parseGuideStartParam(`g_${guide[1]}`)) return `#${path}`
  // All OG practice courses, including the ones the server publishes separately (GameDev, video editing).
  const practice = /^\/courses\/og-practice\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?$/.exec(path)
  if (practice) {
    const course = ogPracticeCourses.find(item => item.key === practice[1])
    if (course && (!practice[2] || course.lessons.some(item => item.key === practice[2]))) return `#${path}`
  }
  return courseRoute.test(path) ? `#${path}` : null
}

/**
 * Bot /start transports at most 64 URL-safe characters, also accepted by startapp. The source tag and the
 * campaign code are removed before this (splitEntrySource). Besides `open_<path>`, the free guides and the
 * warmup (`g_<id>`, `g_warmup`, both with an optional inviter) resolve to their public route as well.
 */
export function entryHashFromParam(param: string): string | null {
  // Telegram never delivers a longer parameter intact, so it is refused before any route lookup.
  if (param.length > START_PARAM_LIMIT) return null
  const guide = parseGuideStartParam(param)
  if (guide) return publicEntryHash(`/courses/start/${guide.guideId}`)
  if (isWarmupStartParam(param)) return publicEntryHash(`/courses/start/${WARMUP_ID}`)
  if (!/^open_[A-Za-z0-9_-]+$/.test(param)) return null
  return publicEntryHash('/' + param.slice(5).replaceAll('_', '/'))
}

export type EntryParam = { hash: string; param: string } | { hash: string; param: null; reason: 'too_long' }

/** The start parameter for a public route, or the explicit reason it cannot travel through the bot. */
export function entryParamForHash(value: string): EntryParam | null {
  const hash = publicEntryHash(value)
  if (!hash) return null
  const param = 'open_' + hash.slice(2).replaceAll('/', '_')
  if (param.length > START_PARAM_LIMIT) return { hash, param: null, reason: 'too_long' }
  return entryHashFromParam(param) === hash ? { hash, param } : null
}

/**
 * The bot link for a public route. A lesson whose parameter exceeds 64 characters (all lessons of
 * «Монтаж видео») opens its course instead: the lesson is refused by name, never cut to an unknown route.
 */
export function telegramEntryParam(value: string): string | null {
  const entry = entryParamForHash(value)
  if (!entry) return null
  if (entry.param !== null) return entry.param
  const course = /^#(\/courses\/og-practice\/[a-z0-9-]+)\/[a-z0-9-]+$/.exec(entry.hash)?.[1]
  const parent = course ? entryParamForHash(course) : null
  return parent?.param ?? null
}

/**
 * The browser demo has only the demo catalog. A course the server publishes separately (GameDev,
 * «Монтаж видео») would read «Продажи курса пока не открыты» there, although it is on sale in
 * Telegram, so its demo link opens the catalog of courses with practice instead.
 */
function demoHash(hash: string): string {
  const course = /^#\/courses\/og-practice\/([a-z0-9-]+)/.exec(hash)?.[1]
  return course && !ogPracticeDemoCourses.some(item => item.key === course) ? '#/courses/og-practice' : hash
}

export function outsideEntryLinks(location: Pick<Location, 'hash' | 'pathname' | 'search'>) {
  // The source tag and the campaign code are not part of the route: they are set aside here and returned to the Telegram link below.
  const { param: start, tag, code } = splitEntrySource(new URLSearchParams(location.search).get('sp') || '')
  // A present hash takes precedence, including an unknown or explicit home hash.
  let hash = location.hash ? publicEntryHash(location.hash) : publicEntryHash(location.pathname)
  if (!location.hash && !hash && location.pathname === '/') {
    hash = entryHashFromParam(start)
    const post = /^(?:l)([1-9]\d*)(?:_r[1-9]\d*)?$/.exec(start)
    if (!hash && post) hash = publicEntryHash(`/blog/${post[1]}`)
    const guide = parseGuideStartParam(start)
    if (!hash && guide) hash = publicEntryHash(`/courses/start/${guide.guideId}`)
    if (!hash && isWarmupStartParam(start)) hash = publicEntryHash(`/courses/start/${WARMUP_ID}`)
    if (!hash && start === 'courses') hash = '#/courses'
    if (!hash && start === 'academy') hash = '#/academy'
    if (!hash && start.startsWith('course_')) hash = publicEntryHash(`/courses/${start.slice(7)}`)
    if (!hash && start.startsWith('academy_')) hash = publicEntryHash(`/academy/courses/${start.slice(8)}`)
  }
  // Fail closed: an unknown route opens the bot and the demo home, never a guessed destination.
  const param = hash ? telegramEntryParam(hash) : null
  return {
    telegram: param ? `https://t.me/elazart_bot?start=${withEntrySource(param, tag, code)}` : 'https://t.me/elazart_bot',
    demo: hash ? `/?demo${demoHash(hash)}` : '/?demo',
  }
}
