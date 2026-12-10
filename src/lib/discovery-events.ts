import { beginnerGuides } from './beginner-content.ts'
import type { ClientEvent } from './types'

/** Revision of the five free exercises; bump deliberately when their substance changes. v2: build, spot and sort tasks. */
export const GUIDE_CONTENT_VERSION = 'free-guides-v2'
export const discoveryEventNames = ['guide_open','guide_copy','guide_try','guide_feedback','blog_save','course_view','course_preview','checkout_start','checkout_result','discovery_open','contact','news_open','news_read_complete','news_practice_click','news_next_click'] as const
/** News funnel (open from the feed, read to the end, practice, next news). The Edge allowlist holds the same names and props. */
export const newsEventNames = ['news_open','news_read_complete','news_practice_click','news_next_click'] as const
type NewsEventName = typeof newsEventNames[number]
export type DiscoveryEventName = typeof discoveryEventNames[number]
// The last five name where a tagged link was published (src/lib/entry-source.ts). The Edge list must hold the same values.
const sources = ['direct','home','free_start','guide_next','telegram_guide','blog','post','course','telegram_post','telegram_course','instagram','telegram_channel','author_page','youtube','tiktok'] as const
export type DiscoverySource = typeof sources[number]
const knownGuide = (value: unknown): value is string => typeof value === 'string' && beginnerGuides.some(guide => guide.id === value)
const positiveId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const version = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value)
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | null => typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : null
export function normalizeDiscoverySource(value: unknown): DiscoverySource {
 return sources.includes(value as DiscoverySource) ? value as DiscoverySource : 'direct'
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
 if ((newsEventNames as readonly string[]).includes(name)) {
  if (!positiveId(lessonId)) return null
  const section = oneOf(input.section, ['news', 'library', 'saved']), card = oneOf(input.card, ['hero', 'row']), kind = oneOf(input.kind, ['practice', 'course'])
  if (section) props.section = section
  if (card) props.card = card
  if (kind) props.kind = kind
  if (typeof input.position === 'number' && Number.isSafeInteger(input.position) && input.position > 0 && input.position <= 1000) props.position = input.position
  if (positiveId(input.course_id)) props.course_id = input.course_id
  if (version(input.course_key)) props.course_key = input.course_key
  if (positiveId(input.next_id)) props.next_id = input.next_id
  if ((name as NewsEventName) === 'news_next_click' && !props.next_id) return null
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
export function guideEvent(action: 'open'|'copy'|'try'|'feedback', guideId: string, source: DiscoverySource = 'free_start', useful?: boolean) {
 return discoveryEvent(`guide_${action}`,{guide_id:guideId,source,useful})
}
