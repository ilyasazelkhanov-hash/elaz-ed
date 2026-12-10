/**
 * What a start parameter promised: the warmup, the free guides, a news post, a course, the catalog or just the app.
 * One reading for the bot reply to /start (supabase/functions/_shared/bot-copy.ts) and the subscription lock in the app
 * (src/lib/gate-copy.ts), so both speak about the same thing the person tapped in the ad or the post.
 */
import { cleanEntryRoute, splitEntrySource } from './entry-sources.ts'

/** The public channel named on the author page. The lock and the bot fall back to it when settings carry no invite link. */
export const PUBLIC_CHANNEL_URL = 'https://t.me/OGCRE8R'

export type EntryIntentKind = 'warmup' | 'guide' | 'news' | 'course' | 'courses' | 'home'
export type EntryIntent = {
 kind: EntryIntentKind
 /** The link carried an inviter `_r<id>`: a friend shared it. The ID itself never leaves this check. */
 invited: boolean
 /** OG practice course key from `open_courses_og-practice_<key>`. */
 courseKey: string | null
 /** Server course ID from `c<id>`. */
 courseId: number | null
}

export function entryIntent(value: unknown): EntryIntent {
 const param = splitEntrySource(typeof value === 'string' ? value : '').param
 const invited = /(?:^|_)r\d+(?=_|$)/.test(param)
 const route = cleanEntryRoute(param) ?? ''
 const plain = (kind: EntryIntentKind): EntryIntent => ({ kind, invited, courseKey: null, courseId: null })
 if (route === 'g_warmup' || route === 'open_courses_start_warmup') return plain('warmup')
 if (/^g_[a-z-]+$/.test(route) || /^open_courses_start(?:_[a-z-]+)?$/.test(route)) return plain('guide')
 if (/(?:^|_)l\d+(?:_|$)/.test(route) || /^open_blog(?:_\d+)?$/.test(route)) return plain('news')
 const practice = /^open_courses_og-practice_([a-z0-9-]+)/.exec(route)
 if (practice) return { kind: 'course', invited, courseKey: practice[1], courseId: null }
 const course = Number(/(?:^|_)c(\d+)(?:_|$)/.exec(route)?.[1] ?? 0)
 if (Number.isSafeInteger(course) && course > 0) return { kind: 'course', invited, courseKey: null, courseId: course }
 if (route === 'courses' || route.startsWith('course_') || route === 'open_courses' || route === 'open_courses_og-practice') return plain('courses')
 return plain('home')
}
