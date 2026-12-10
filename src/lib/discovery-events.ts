import { beginnerGuides } from './beginner-content.ts'
import { ENTRY_ROUTE_KINDS, ENTRY_SOURCES, UNKNOWN_SOURCE, type EntrySource } from './entry-source.ts'
import type { ClientEvent } from './types'

/** Revision of the five free exercises; bump deliberately when their substance changes. v2: build, spot and sort tasks. */
export const GUIDE_CONTENT_VERSION = 'free-guides-v2'
/**
 * Every event a client may send. The Edge list (supabase/functions/api/discovery-events.ts) holds the same names
 * and the same property rules: a new event goes into both lists and tests/discovery-events.test.mjs together.
 * Dictionary for people: docs/analytics/TRACKING-PLAN.md.
 */
export const discoveryEventNames = ['guide_open','guide_copy','guide_try','guide_feedback','blog_save','course_view','course_preview','checkout_start','checkout_result','discovery_open','contact',
 'warmup_open','warmup_finish','gate_view','gate_subscribe_click','gate_check','news_read_end','news_practice_click','news_source_click','course_card_view','invite_sent','reminder_optin','shortcut_add','perf_vitals',
 'news_open','news_read_complete','news_next_click'] as const
export type DiscoveryEventName = typeof discoveryEventNames[number]
/** The lock screen sends only these, through track_locked: a person without the subscription gets 403 from track. */
export const lockedEventNames = ['gate_view','gate_subscribe_click','gate_check'] as const
/** Registered names that only the server writes. A client never sends them; both lists refuse them. */
export const serverOnlyEventNames = ['gate','gate_pass','channel_join'] as const
// Place inside the app, then the tagged publication places (src/lib/entry-source.ts) and an unknown tag.
const baseSources = ['direct','home','free_start','guide_next','telegram_guide','blog','post','course','telegram_post','telegram_course'] as const
export type DiscoverySource = typeof baseSources[number] | EntrySource
const sources: readonly string[] = [...baseSources, ...Object.values(ENTRY_SOURCES), UNKNOWN_SOURCE]
const knownGuide = (value: unknown): value is string => typeof value === 'string' && beginnerGuides.some(guide => guide.id === value)
const positiveId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const version = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value)
export function normalizeDiscoverySource(value: unknown): DiscoverySource {
 return sources.includes(value as string) ? value as DiscoverySource : 'direct'
}
type Props = NonNullable<ClientEvent['props']>
const courseKey = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value)
const count = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
export const INVITE_SURFACES = ['warmup','guide','lesson','course','profile','rating','advent','news','home'] as const
export const GATE_CHECK_RESULTS = ['ok','locked','unavailable','error'] as const
export const SHORTCUT_RESULTS = ['added','failed','unsupported'] as const
export const VITAL_METRICS = ['lcp','inp','cls','fcp','ttfb'] as const
const VITAL_RATINGS = ['good','needs-improvement','poor']
const oneOf = (list: readonly string[], value: unknown): value is string => typeof value === 'string' && list.includes(value)
/** Funnel events added for paid traffic. Mirrors funnelProps in the Edge list rule for rule. */
function funnelEvent(name: DiscoveryEventName, input: Record<string, unknown>, lessonId: number | undefined, source: DiscoverySource): ClientEvent | null {
 const props: Props = {source}
 switch (name) {
  case 'warmup_open': case 'gate_subscribe_click': break
  case 'warmup_finish':
   if (!count(input.total, 1, 20) || !count(input.score, 0, input.total)) return null
   props.score = input.score; props.total = input.total; break
  case 'gate_view': if (oneOf(ENTRY_ROUTE_KINDS, input.route)) props.route = input.route; break
  case 'gate_check': if (!oneOf(GATE_CHECK_RESULTS, input.result)) return null; props.result = input.result; break
  case 'news_read_end': case 'news_source_click': case 'news_open': case 'news_read_complete': case 'news_practice_click': case 'news_next_click':
   if (!positiveId(lessonId)) return null
   if (oneOf(['news','library','saved'], input.section)) props.section = input.section
   if (version(input.content_version)) props.content_version = input.content_version
   if (name === 'news_open') {
    if (oneOf(['hero','row'], input.card)) props.card = input.card
    if (count(input.position, 1, 1000)) props.position = input.position
   }
   if (name === 'news_practice_click') {
    if (positiveId(input.course_id)) props.course_id = input.course_id
    if (courseKey(input.course_key)) props.course_key = input.course_key
    if (oneOf(['practice','course'], input.kind)) props.kind = input.kind
   }
   if (name === 'news_next_click') {
    if (!positiveId(input.next_id)) return null
    props.next_id = input.next_id
   }
   if (name === 'news_source_click' && count(input.position, 0, 19)) props.position = input.position
   return {name, lesson_id: lessonId, props}
  case 'course_card_view':
   if (positiveId(input.course_id)) props.course_id = input.course_id
   if (courseKey(input.course_key)) props.course_key = input.course_key
   if (props.course_id === undefined && props.course_key === undefined) return null
   break
  case 'invite_sent': if (!oneOf(INVITE_SURFACES, input.surface)) return null; props.surface = input.surface; break
  case 'reminder_optin': if (typeof input.enabled !== 'boolean') return null; props.enabled = input.enabled; break
  case 'shortcut_add': if (!oneOf(SHORTCUT_RESULTS, input.result)) return null; props.result = input.result; break
  case 'perf_vitals': {
   if (!oneOf(VITAL_METRICS, input.metric) || typeof input.value !== 'number' || !Number.isFinite(input.value) || input.value < 0 || input.value > 120000) return null
   props.metric = input.metric
   props.value = input.metric === 'cls' ? Math.round(input.value * 1000) / 1000 : Math.round(input.value)
   if (oneOf(VITAL_RATINGS, input.rating)) props.rating = input.rating
   break
  }
  default: return null
 }
 return {name, props}
}
export function guideStartParam(guideId: string): string | null {
 return knownGuide(guideId) ? 'g_' + guideId : null
}
/** A challenge link may carry the inviter as `_r<id>`. The server reads it from the same parameter; the client only routes. */
const referral = /_r[1-9]\d{0,19}$/
/** Free two-minute quiz. It is an entry of the free start, not one of the five guides. */
export const WARMUP_ID = 'warmup'
export function parseGuideStartParam(value: unknown): {guideId: string; source: 'telegram_guide'} | null {
 if (typeof value !== 'string' || value.length > 64 || !value.startsWith('g_')) return null
 const guideId = value.slice(2).replace(referral, '')
 return knownGuide(guideId) ? {guideId,source:'telegram_guide'} : null
}
export function isWarmupStartParam(value: unknown): boolean {
 return typeof value === 'string' && value.length <= 64 && value.replace(referral, '') === 'g_' + WARMUP_ID
}
/** This is an allowlist, not a generic property copier. Never send prompts, answers or raw entry parameters. */
export function discoveryEvent(name: DiscoveryEventName, input: Record<string, unknown> = {}, lessonId?: number): ClientEvent | null {
 if (!discoveryEventNames.includes(name)) return null
 if (name === 'contact') return input.source === 'business' ? {name,props:{source:'business'}} : null
 const source = normalizeDiscoverySource(input.source)
 if (funnelEventNames.includes(name)) return funnelEvent(name, input, lessonId, source)
 if (name.startsWith('guide_')) {
  if (!knownGuide(input.guide_id)) return null
  const props: NonNullable<ClientEvent['props']> = {guide_id:input.guide_id,content_version:GUIDE_CONTENT_VERSION,source}
  if (name === 'guide_feedback') {
   if (typeof input.useful !== 'boolean') return null
   props.useful = input.useful
  }
  return {name,props}
 }
 const props: NonNullable<ClientEvent['props']> = {source}
 if (name === 'blog_save') {
  if (!positiveId(lessonId) || typeof input.saved !== 'boolean') return null
  props.saved = input.saved
  if (version(input.content_version)) props.content_version = input.content_version
  return {name,lesson_id:lessonId,props}
 }
 if (name !== 'discovery_open') {
  if (!positiveId(input.course_id)) return null
  props.course_id = input.course_id
  if (version(input.content_version)) props.content_version = input.content_version
 }
 if (name === 'course_preview') {
  if (!positiveId(lessonId)) return null
 }
 if (name === 'checkout_result') {
  if (!['paid','cancelled','failed','pending'].includes(input.status as string)) return null
  props.status = input.status as string
 }
 return {...(name === 'course_preview' ? {lesson_id:lessonId} : {}),name,props}
}
const funnelEventNames: readonly DiscoveryEventName[] = discoveryEventNames.slice(discoveryEventNames.indexOf('warmup_open'))
export function guideEvent(action: 'open'|'copy'|'try'|'feedback', guideId: string, source: DiscoverySource = 'free_start', useful?: boolean) {
 return discoveryEvent(`guide_${action}`,{guide_id:guideId,source,useful})
}
/** The warmup is an entry of the free start, not one of the five guides: it has its own two events. */
export function warmupEvent(action: 'open'|'finish', source: DiscoverySource, result?: {score: number; total: number}) {
 return discoveryEvent(`warmup_${action}`, {source, ...result})
}
/** Lock screen events: route is the kind of the promised entry (warmup, guide, open...), never the raw parameter. */
export function gateEvent(action: 'view'|'subscribe_click'|'check', source: DiscoverySource, input: {route?: string; result?: string} = {}) {
 return discoveryEvent(`gate_${action}`, {source, ...input})
}
