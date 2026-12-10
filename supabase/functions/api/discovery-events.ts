/** Untrusted telemetry is allowlisted separately from server payment records. */
import { ENTRY_ROUTE_KINDS, ENTRY_SOURCES, UNKNOWN_SOURCE } from '../_shared/entry-sources.ts'

// The same names and property rules as src/lib/discovery-events.ts: a new event goes into both lists and the test.
// Dictionary for people: docs/analytics/TRACKING-PLAN.md.
const names = ['guide_open','guide_copy','guide_try','guide_feedback','blog_save','course_view','course_preview','checkout_start','checkout_result','discovery_open','contact',
 'warmup_open','warmup_finish','gate_view','gate_subscribe_click','gate_check','news_read_end','news_practice_click','news_source_click','course_card_view','invite_sent','reminder_optin','shortcut_add','perf_vitals',
 'news_open','news_read_complete','news_next_click']
const funnel = names.slice(names.indexOf('warmup_open'))
/** The lock screen sends only these through track_locked. */
export const LOCKED_EVENT_NAMES = ['gate_view','gate_subscribe_click','gate_check']
/** Written by the server only (boot, chat_member). A client copy is refused. */
export const SERVER_ONLY_EVENT_NAMES = ['gate','gate_pass','channel_join']
const guides = ['first-request','check-answer','choose-tool','image-brief','safe-workflow']
const sources = ['direct','home','free_start','guide_next','telegram_guide','blog','post','course','telegram_post','telegram_course',...Object.values(ENTRY_SOURCES),UNKNOWN_SOURCE]
const surfaces = ['warmup','guide','lesson','course','profile','rating','advent','news','home']
const checks = ['ok','locked','unavailable','error']
const shortcuts = ['added','failed','unsupported']
const metrics = ['lcp','inp','cls','fcp','ttfb']
const ratings = ['good','needs-improvement','poor']
const routeKinds: readonly string[] = ENTRY_ROUTE_KINDS
const id = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
const token = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(v)
const key = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(v)
const count = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max
const among = (list: readonly string[], v: unknown): v is string => typeof v === 'string' && list.includes(v)
type Clean = { name:string; lesson_id:number|null; props:Record<string,string|number|boolean> }
function funnelProps(name: string, p: Record<string,unknown>, lessonId: unknown, props: Clean['props']): Clean | null {
 let lesson: number | null = null
 switch (name) {
  case 'warmup_open': case 'gate_subscribe_click': break
  case 'warmup_finish': if(!count(p.total,1,20)||!count(p.score,0,p.total))return null;props.score=p.score;props.total=p.total;break
  case 'gate_view': if(among(routeKinds,p.route))props.route=p.route;break
  case 'gate_check': if(!among(checks,p.result))return null;props.result=p.result;break
  case 'news_read_end': case 'news_source_click': case 'news_open': case 'news_read_complete': case 'news_practice_click': case 'news_next_click':
   if(!id(lessonId))return null
   lesson=lessonId
   if(among(['news','library','saved'],p.section))props.section=p.section
   if(token(p.content_version))props.content_version=p.content_version
   if(name==='news_open'){
    if(among(['hero','row'],p.card))props.card=p.card
    if(count(p.position,1,1000))props.position=p.position
   }
   if(name==='news_practice_click'){
    if(id(p.course_id))props.course_id=p.course_id
    if(key(p.course_key))props.course_key=p.course_key
    if(among(['practice','course'],p.kind))props.kind=p.kind
   }
   if(name==='news_next_click'){
    if(!id(p.next_id))return null
    props.next_id=p.next_id
   }
   if(name==='news_source_click'&&count(p.position,0,19))props.position=p.position
   break
  case 'course_card_view':
   if(id(p.course_id))props.course_id=p.course_id
   if(key(p.course_key))props.course_key=p.course_key
   if(props.course_id===undefined&&props.course_key===undefined)return null
   break
  case 'invite_sent': if(!among(surfaces,p.surface))return null;props.surface=p.surface;break
  case 'reminder_optin': if(typeof p.enabled!=='boolean')return null;props.enabled=p.enabled;break
  case 'shortcut_add': if(!among(shortcuts,p.result))return null;props.result=p.result;break
  case 'perf_vitals':
   if(!among(metrics,p.metric)||typeof p.value!=='number'||!Number.isFinite(p.value)||p.value<0||p.value>120000)return null
   props.metric=p.metric;props.value=p.metric==='cls'?Math.round(p.value*1000)/1000:Math.round(p.value)
   if(among(ratings,p.rating))props.rating=p.rating
   break
  default: return null
 }
 return {name,lesson_id:lesson,props}
}
export function cleanDiscoveryEvent(value: unknown): Clean | null {
 if (!value || typeof value !== 'object') return null
 const e=value as Record<string,unknown>
 if (typeof e.name!=='string' || !names.includes(e.name) || !e.props || typeof e.props!=='object' || Array.isArray(e.props)) return null
 const p=e.props as Record<string,unknown>
 if (e.name === 'contact') return p.source === 'business' ? {name:e.name,lesson_id:null,props:{source:'business'}} : null
 const props:Clean['props']={source:sources.includes(String(p.source))?String(p.source):'direct'}
 if (funnel.includes(e.name)) return funnelProps(e.name,p,e.lesson_id,props)
 if (e.name.startsWith('guide_')) {
  if (!guides.includes(String(p.guide_id)) || !token(p.content_version)) return null
  props.guide_id=String(p.guide_id); props.content_version=p.content_version
  if(e.name==='guide_feedback'){if(typeof p.useful!=='boolean')return null;props.useful=p.useful}
 } else if(e.name==='blog_save') {
  if(!id(e.lesson_id)||typeof p.saved!=='boolean')return null
  props.saved=p.saved
 } else if(e.name!=='discovery_open') {
  if(!id(p.course_id))return null
  props.course_id=p.course_id
  if(e.name==='course_preview'&&!id(e.lesson_id))return null
  if(e.name==='checkout_result'){if(!['paid','cancelled','failed','pending'].includes(String(p.status)))return null;props.status=String(p.status)}
 }
 if(!e.name.startsWith('guide_')&&token(p.content_version))props.content_version=p.content_version
 return {name:e.name,lesson_id:(e.name==='blog_save'||e.name==='course_preview')&&id(e.lesson_id)?e.lesson_id:null,props}
}
export const isDiscoveryEvent = (name: unknown) => typeof name==='string' && names.includes(name)
/** track_locked accepts the three lock screen events and nothing else. */
export function cleanLockedEvent(value: unknown): Clean | null {
 const name = value && typeof value === 'object' ? (value as Record<string,unknown>).name : null
 return among(LOCKED_EVENT_NAMES, name) ? cleanDiscoveryEvent(value) : null
}
/** For tests and the tracking plan: the client-sendable names in their declared order. */
export const DISCOVERY_EVENT_NAMES: readonly string[] = names
