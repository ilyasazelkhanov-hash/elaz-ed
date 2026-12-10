/**
 * Source tag and campaign code at the end of a Telegram start parameter: `<route>_src<tag>_k<code>`.
 * One list for the app (src/lib/entry-source.ts), the Edge API and the static pages
 * (public/entry-source.js is checked against it by tests/entry-source.test.mjs).
 * A tag names where a link was published, a code names one campaign or creative from ad_links.
 * Neither is an account, a raw referrer or a free text.
 */
export const ENTRY_SOURCES = {
 ig: 'instagram',
 fb: 'facebook',
 tg: 'telegram_channel',
 ta: 'telegram_ads',
 me: 'author_page',
 yt: 'youtube',
 tt: 'tiktok',
} as const
export type EntrySourceTag = keyof typeof ENTRY_SOURCES
/** A `_src<label>` suffix with a label this build does not know: the route survives, the source is `unknown`. */
export const UNKNOWN_SOURCE = 'unknown'
export type EntrySource = typeof ENTRY_SOURCES[EntrySourceTag] | typeof UNKNOWN_SOURCE

/** Bot /start and startapp carry at most 64 URL-safe characters. */
export const START_PARAM_LIMIT = 64
/** Campaign code from the ad_links registry. */
export const ENTRY_CODE = /^[a-z0-9]{4,6}$/
const TAG_SUFFIX = /(?:^|_)src([a-z0-9]{1,6})$/
const CODE_SUFFIX = /(?:^|_)k([a-z0-9]{4,6})$/

export type EntrySplit = {
 /** The route without the tag and the code. */
 param: string
 tag: EntrySourceTag | null
 source: EntrySource | null
 code: string | null
}

export const isEntrySourceTag = (value: unknown): value is EntrySourceTag =>
 typeof value === 'string' && Object.hasOwn(ENTRY_SOURCES, value)

/**
 * Removes the code and the tag from the end, in either order, before any route check.
 * An unknown label is removed too: a new tag must never turn a working route into the home screen.
 */
export function splitEntrySource(value: unknown): EntrySplit {
 if (typeof value !== 'string') return {param: '', tag: null, source: null, code: null}
 let param = value, label: string | null = null, code: string | null = null
 for (let step = 0; step < 2; step += 1) {
  const codeMatch: RegExpExecArray | null = code === null ? CODE_SUFFIX.exec(param) : null
  if (codeMatch) {code = codeMatch[1]; param = param.slice(0, codeMatch.index); continue}
  const tagMatch: RegExpExecArray | null = label === null ? TAG_SUFFIX.exec(param) : null
  if (tagMatch) {label = tagMatch[1]; param = param.slice(0, tagMatch.index); continue}
  break
 }
 const tag = isEntrySourceTag(label) ? label : null
 return {param, tag, source: tag ? ENTRY_SOURCES[tag] : label === null ? null : UNKNOWN_SOURCE, code}
}

/**
 * Adds the tag and the code to a clean route. The route is never cut: when the result does not fit
 * the transport, the code goes first, then the tag. A parameter that already carries either stays as it is.
 */
export function withEntrySource(param: string, tag: EntrySourceTag | null, code: string | null = null): string {
 const known = isEntrySourceTag(tag) ? tag : null
 const campaign = typeof code === 'string' && ENTRY_CODE.test(code) ? code : null
 const current = splitEntrySource(param)
 if (current.source || current.code) return param
 const join = (...parts: string[]) => parts.filter(Boolean).join('_')
 const candidates = [
  join(param, known ? 'src' + known : '', campaign ? 'k' + campaign : ''),
  join(param, known ? 'src' + known : ''),
 ]
 return candidates.find(candidate => candidate.length <= START_PARAM_LIMIT) ?? param
}

/**
 * The tag a client reported in boot: a known tag, `unknown`, or nothing. A short label this Edge does not know
 * (a newer app released before the Edge with a new tag) still says «came from a tagged link», so it is `unknown`.
 */
export function cleanEntryTag(value: unknown): EntrySourceTag | typeof UNKNOWN_SOURCE | null {
 if (isEntrySourceTag(value)) return value
 return value === UNKNOWN_SOURCE || (typeof value === 'string' && /^[a-z0-9]{1,6}$/.test(value)) ? UNKNOWN_SOURCE : null
}

export function cleanEntryCode(value: unknown): string | null {
 return typeof value === 'string' && ENTRY_CODE.test(value) ? value : null
}

export const ENTRY_ROUTE_KINDS = ['home', 'warmup', 'guide', 'open', 'post', 'course', 'courses', 'academy', 'advent', 'certifications', 'other'] as const
export type EntryRouteKind = typeof ENTRY_ROUTE_KINDS[number]

/**
 * The route without people: the inviter `_r<id>` and the story owner `_st<id>` are Telegram IDs,
 * so they never reach acquisition reports. Anything outside the parameter alphabet is refused.
 */
export function cleanEntryRoute(value: unknown): string | null {
 if (typeof value !== 'string') return null
 const route = splitEntrySource(value).param.replace(/(?:^|_)(?:r|st)\d+(?=_|$)/g, '').replace(/^_+/, '')
 return route.length <= START_PARAM_LIMIT && /^[A-Za-z0-9_-]*$/.test(route) ? route : null
}

/** A coarse kind of the entry for reports: which promise brought the person in. */
export function entryRouteKind(value: unknown): EntryRouteKind {
 const route = cleanEntryRoute(value)
 if (route === null) return 'other'
 if (route === '') return 'home'
 if (route === 'g_warmup') return 'warmup'
 if (/^g_[a-z-]+$/.test(route)) return 'guide'
 if (/^open_[A-Za-z0-9_-]+$/.test(route)) return 'open'
 if (/(?:^|_)l\d+(?:_|$)/.test(route)) return 'post'
 if (/(?:^|_)c\d+(?:_|$)/.test(route)) return 'course'
 if (route === 'courses' || route.startsWith('course_')) return 'courses'
 if (route === 'academy' || route.startsWith('academy_')) return 'academy'
 if (/(?:^|_)advent(?:_|$)/.test(route)) return 'advent'
 if (route === 'certifications') return 'certifications'
 return 'other'
}
