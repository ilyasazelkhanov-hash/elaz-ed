// OG CRE8R² API: проверка подписи Telegram, доступ по подписке на канал, XP, стрики, админка, вебхук бота.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { handleAcademy, AcademyError } from './academy.ts'
import { handleAcademyFiles } from './academy-files.ts'
import { learningLocalParts, localMidnightUtc } from './learning-reminders.ts'
import { newsTelegramPost } from '../_shared/news.ts'
import { rewardNotifications } from '../_shared/rewardNotifications.ts'
import { handleCertifications, CertificationError } from './certifications.ts'
import { processRefundJobs } from './payments.ts'
import { OG_CATALOG_REVISION } from './release-revision.ts'
import { observeCoursePayments } from './course-payment-monitor.ts'
import { telegramRequest, withDeadline, CHECKOUT_TIMEOUT_MS } from './telegram.ts'
import { cleanDiscoveryEvent, cleanLockedEvent, isDiscoveryEvent } from './discovery-events.ts'
import { cleanEntryCode, cleanEntryRoute, cleanEntryTag, ENTRY_CODE, entryRouteKind, splitEntrySource } from '../_shared/entry-sources.ts'
import { PUBLIC_CHANNEL_URL } from '../_shared/entry-intent.ts'
import { COMMANDS, DESCRIPTION, invoiceDescription, invoiceTitle, JOINED_TEXT, MENU_BUTTON, OPEN_APP_BUTTON, openedText, paySupportText, SHORT_DESCRIPTION, START_COURSE_BUTTON, startReply, SUBSCRIBE_BUTTON, type PaymentLine, type Receipt } from '../_shared/bot-copy.ts'
import { cleanClientError } from './client-error-event.ts'
import { levelOf } from '../_shared/game.ts'
import { normalizeEditorial } from '../_shared/editorial.ts'
import { assertNoCourseOverlap } from '../_shared/news-policy.ts'
import { HttpError, readJson, rateLimit, JSON_BODY_LIMIT, SHARE_BODY_LIMIT, ACADEMY_BODY_LIMIT, PUBLIC_BODY_LIMIT, API_USER_LIMIT, HEALTH_LIMIT } from './request-guards.ts'

const BOT_TOKEN = Deno.env.get('BOT_TOKEN') ?? ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''

function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (legacy) return legacy
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')
    return String(keys.default ?? Object.values(keys)[0] ?? '')
  } catch {
    return ''
  }
}

const db = createClient(SUPABASE_URL, serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } })

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, x-client-info, apikey',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
  'Access-Control-Expose-Headers': 'Retry-After',
}

const GRADIENTS = ['aurora', 'sunset', 'mint', 'ocean', 'candy', 'lime']
const SUB_TTL = 5 * 60_000
// How long a confirmed subscription keeps working while Telegram cannot be reached.
const SUB_GRACE = 24 * 3600_000
const CASHIER_ROUTES = new Set(['redeem', 'redeem_login'])
const OG_PLATFORM_ENABLED = Deno.env.get('OG_PLATFORM_ENABLED') === 'true'
const AUTH_TTL = 48 * 3600

function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', ...headers } })
}

// ---------- Telegram ----------

const enc = new TextEncoder()

async function hmac(key: BufferSource, msg: string) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)))
}

function hex(bytes: Uint8Array) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

let secretKey: Uint8Array<ArrayBuffer> | null = null

interface TgUser {
  id: number
  first_name?: string
  username?: string
  photo_url?: string
}

async function verifyInitData(initData: unknown): Promise<TgUser> {
  if (!BOT_TOKEN) throw new HttpError(503, 'no_token')
  if (typeof initData !== 'string' || !initData) throw new HttpError(401, 'no_auth')
  const params = new URLSearchParams(initData)
  const hash = params.get('hash') ?? ''
  params.delete('hash')
  const check = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n')
  secretKey ??= await hmac(enc.encode('WebAppData'), BOT_TOKEN)
  if (!safeEqual(hex(await hmac(secretKey, check)), hash)) throw new HttpError(401, 'bad_auth')
  const authDate = Number(params.get('auth_date') ?? 0)
  if (!authDate || Date.now() / 1000 - authDate > AUTH_TTL) throw new HttpError(401, 'expired')
  let user: TgUser
  try {
    user = JSON.parse(params.get('user') ?? '')
    if (!Number.isSafeInteger(user?.id) || user.id <= 0) throw new Error('no user')
  } catch {
    throw new HttpError(401, 'bad_auth')
  }
  // Only a verified identity may select a per-user quota. Never trust body IDs or IP headers.
  await rateLimit(db, `api:user:${user.id}`, API_USER_LIMIT)
  return user
}

async function tg(method: string, payload: Record<string, unknown> = {}, signal?: AbortSignal) {
  return await telegramRequest(BOT_TOKEN, method, payload, signal)
}

async function webhookSecret() {
  return hex(await hmac(enc.encode('elaz-ed-webhook'), BOT_TOKEN)).slice(0, 48)
}

async function membership(channelId: number, userId: number) {
  const r = await tg('getChatMember', { chat_id: channelId, user_id: userId }, AbortSignal.timeout(5000))
  if (!r?.ok) {
    const d = (r?.description ?? '').toLowerCase()
    if (d.includes('user not found') || d.includes('participant')) return { ok: true, member: false }
    return { ok: false, member: false }
  }
  const st = r.result?.status
  if (!['creator', 'administrator', 'member', 'restricted', 'left', 'kicked'].includes(st)) return { ok: false, member: false }
  const member = st === 'creator' || st === 'administrator' || st === 'member' || (st === 'restricted' && r.result.is_member === true)
  return { ok: true, member }
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// ---------- Настройки ----------

// deno-lint-ignore no-explicit-any
type Settings = Record<string, any>
let settingsCache: { at: number; data: Settings } | null = null

async function getSettings(fresh = false, signal?: AbortSignal): Promise<Settings> {
  if (!fresh && settingsCache && Date.now() - settingsCache.at < 15_000) return settingsCache.data
  const query = db.from('settings').select('key,value')
  const { data, error } = await (signal ? query.abortSignal(signal) : query)
  if (error) throw new HttpError(500, 'db')
  const s: Settings = {}
  for (const r of data ?? []) s[r.key] = r.value
  settingsCache = { at: Date.now(), data: s }
  return s
}

async function setSetting(key: string, value: unknown) {
  const { error } = await db.from('settings').upsert({ key, value, updated_at: new Date().toISOString() })
  settingsCache = null
  if (error) throw new HttpError(500, 'db')
}

// ---------- Пользователь ----------

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>

function clampTz(tz: unknown) {
  const n = Number(tz)
  return Number.isFinite(n) ? Math.max(-720, Math.min(840, Math.round(n))) : 180
}

function localDay(tz: unknown) {
  return new Date(Date.now() + clampTz(tz) * 60_000).toISOString().slice(0, 10)
}

// Часовой пояс человека хранится на сервере. Раньше он приходил с каждым запросом, и сменой пояса
// можно было забрать бонус дня два-три раза за сутки. Теперь пояс меняется не чаще раза в 20 часов.
const TZ_LOCK = 20 * 3600_000

function tzOf(row: Row, fallback?: unknown) {
  return row.tz ?? clampTz(fallback)
}

async function syncTz(row: Row, clientTz: unknown): Promise<Row> {
  const tz = clampTz(clientTz)
  if (row.tz === tz) return row
  const lockedUntil = row.tz_at ? Date.parse(row.tz_at) + TZ_LOCK : 0
  if (row.tz != null && Date.now() < lockedUntil) return row
  const patch = { tz, tz_at: new Date().toISOString() }
  await db.from('users').update(patch).eq('id', row.id)
  return { ...row, ...patch }
}

function dayDiff(a: string, b: string) {
  return Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000)
}

// ---------- Первое касание и воронка до замка ----------

// The Edge writes acquisition data only after the migration has left its marker, so an Edge released
// first keeps the old behaviour instead of logging errors on every boot.
const acquisitionReady = (s: Settings) => s['schema:og-acquisition-v1'] === true
type EntryMark = { tag: string | null; code: string | null }
/** Tag and code that the client sent to boot. The server never receives or stores the raw parameter. */
function bootEntry(body: Row): EntryMark {
  return { tag: cleanEntryTag(body.src), code: cleanEntryCode(body.k) }
}
// Analytics never breaks the request: a failed write is logged and the user goes on.
async function acquisitionRpc(name: string, args: Row) {
  const { data, error } = await db.rpc(name, args)
  if (error) console.error('acquisition', name, error.message)
  return error ? null : data
}

async function loadUser(tu: TgUser, sp?: string, first: EntryMark | null = null): Promise<Row> {
  const profile = {
    first_name: String(tu.first_name ?? '').slice(0, 64),
    username: tu.username ? String(tu.username).slice(0, 64) : null,
    photo_url: tu.photo_url ? String(tu.photo_url).slice(0, 500) : null,
    last_seen: new Date().toISOString(),
  }
  const { data: existing } = await db.from('users').select('*').eq('id', tu.id).maybeSingle()
  if (existing) {
    await db.from('users').update(profile).eq('id', tu.id)
    return { ...existing, ...profile }
  }
  let referred_by: number | null = null
  const ref = Number(/(?:^|_)r(\d+)/.exec(sp ?? '')?.[1] ?? 0)
  if (ref && ref !== tu.id) {
    const { data: r } = await db.from('users').select('id').eq('id', ref).maybeSingle()
    if (r) referred_by = ref
  }
  const { data: created } = await db.from('users').insert({ id: tu.id, ...profile, referred_by }).select('*').single()
  if (created) {
    // First touch, once: a later boot from another link never reaches this branch.
    if (first) {
      const route = entryRouteKind(sp ?? '') === 'other' ? null : cleanEntryRoute(sp ?? '')
      await acquisitionRpc('og_acquisition_first_touch', { p_user: tu.id, p_tag: first.tag, p_code: first.code, p_route: route })
    }
    return created
  }
  const { data: again } = await db.from('users').select('*').eq('id', tu.id).single()
  if (!again) throw new HttpError(500, 'db')
  return again
}

async function refreshSub(row: Row, s: Settings, force: boolean): Promise<Row> {
  const channelId = s.channel?.id
  if (!channelId) return row
  const age = row.sub_checked_at ? Date.now() - Date.parse(row.sub_checked_at) : Infinity
  const fresh = row.subscribed && Number.isFinite(age) && age >= 0 && age < SUB_TTL
  if (!force && fresh) return row
  const m = await membership(channelId, row.id)
  if (!m.ok) {
    // A Telegram outage proves neither membership nor departure, so keep the database
    // unchanged. Unsubscribed users stay on the gate as before. Confirmed members keep
    // access for a bounded grace period, so a Telegram outage does not take the whole
    // app down; a missing, invalid, future or older confirmation never grants access.
    // The mark tells the lock screen that the check failed, not that the person is outside the channel.
    if (!row.subscribed) return { ...row, sub_unavailable: true }
    const since = row.sub_checked_at ? Date.now() - Date.parse(row.sub_checked_at) : Infinity
    if (Number.isFinite(since) && since >= 0 && since < SUB_GRACE) return row
    throw new HttpError(503, 'membership_unavailable')
  }
  const patch = { subscribed: m.member, sub_checked_at: new Date().toISOString() }
  await db.from('users').update(patch).eq('id', row.id)
  return { ...row, ...patch }
}

async function resolveAdmin(userId: number): Promise<boolean> {
  if (!Number.isSafeInteger(userId) || userId <= 0) return false
  const { data, error } = await db.rpc('resolve_admin', { p_user: userId, p_username: '' })
  if (error) throw new HttpError(503, 'db')
  return data === true
}

// Журнал событий для аналитики. Сбой записи не должен ломать запрос пользователя.
// supabase-js не бросает исключений, а возвращает error — поэтому проверяем его, а не ловим.
async function logEvent(userId: number, name: string, lessonId: number | null = null, props: Row = {}) {
  const { error } = await db.from('events').insert({ user_id: userId, name, lesson_id: lessonId, props })
  if (error) console.error('event', name, error.message)
}

// Стрик, который ещё жив на сегодня: пропущен один день, но есть заморозка — его можно спасти.
function aliveStreak(row: Row) {
  const gap = row.last_claim ? dayDiff(localDay(tzOf(row)), row.last_claim) : Infinity
  return gap <= 1 || (gap === 2 && row.freezes > 0) ? row.streak : 0
}

// Команда из текста сообщения: без @имени бота и аргументов, в нижнем регистре.
function botCmd(text: string) {
  return (text.trim().split(/\s+/)[0] ?? '').split('@')[0].toLowerCase()
}

function botSender(msg: Row): number {
  const id = Number(msg?.from?.id ?? msg?.chat?.id)
  return Number.isInteger(id) && id > 0 ? id : 0
}

async function buildMe(row: Row) {
  const day = localDay(tzOf(row))
  // Место считаем среди подписчиков — так же, как строится таблица рейтинга.
  const { count, error: rankError } = await db.from('users').select('id', { count: 'exact', head: true }).eq('subscribed', true).or(`xp.gt.${Number(row.xp)},and(xp.eq.${Number(row.xp)},id.lt.${Number(row.id)})`)
  if (rankError) throw new HttpError(500, 'db')
  let combined: Row | null = null
  let combinedRank: number | null = null
  if (OG_PLATFORM_ENABLED) {
    const [progress, rating] = await Promise.all([
      db.rpc('az_og_progress_summary', { p_actor: row.id }),
      db.rpc('az_og_progress_top', { p_actor: row.id }),
    ])
    if (progress.error || rating.error || !progress.data) throw new HttpError(503, 'platform_not_ready')
    combined = progress.data
    combinedRank = rating.data?.rank ?? null
  }
  return {
    id: row.id,
    name: row.first_name || 'Друг',
    username: row.username,
    photo: row.photo_url,
    xp: combined?.totalXp ?? row.xp,
    ...(combined ? { base_xp: combined.baseXp, platform_xp: combined.platformXp } : {}),
    streak: aliveStreak(row),
    best_streak: row.best_streak,
    daily_claimed: !!row.last_claim && row.last_claim >= day,
    lessons_done: row.lessons_done,
    is_admin: row.is_admin,
    achievements: row.achievements ?? [],
    rank: combinedRank ?? (count ?? 0) + 1,
    invited: row.invited,
    freezes: row.freezes ?? 0,
  }
}

async function freshMe(id: number) {
  const { data } = await db.from('users').select('*').eq('id', id).single()
  if (!data) throw new HttpError(500, 'db')
  return buildMe(data)
}

async function signedUser(body: Row): Promise<Row> {
  const tu = await verifyInitData(body.auth)
  const { data, error } = await db.from('users').select('*').eq('id', tu.id).maybeSingle()
  // Сбой базы не должен выглядеть как «пользователя нет»: клиент повторит запрос, а не сбросит сессию.
  if (error) throw new HttpError(500, 'db')
  if (!data) throw new HttpError(401, 'no_user')
  return await refreshSub(data, await getSettings(), false)
}

// Авторизованный и подписанный пользователь — для всего, кроме boot.
async function member(body: Row, admin = false): Promise<Row> {
  const row = await signedUser(body)
  if (!row.subscribed) throw new HttpError(403, 'locked')
  row.is_admin = await resolveAdmin(row.id)
  if (admin && !row.is_admin) throw new HttpError(403, 'forbidden')
  return row
}

/**
 * Courses the person paid for: Stars or a manual grant by the author (the same table hasAccess reads).
 * Invites and Advent prizes are rewards for being in the community, so they stay behind the lock.
 */
async function paidCourseIds(userId: number): Promise<number[]> {
  const { data, error } = await db.from('course_access').select('course_id').eq('user_id', userId).in('source', ['stars', 'admin'])
  // A failed read must not lock a buyer out or let anyone in: the client retries.
  if (error) throw new HttpError(500, 'db')
  return [...new Set((data ?? []).map((a) => Number(a.course_id)).filter((id) => Number.isSafeInteger(id) && id > 0))]
}

/**
 * Lesson reading and progress (lesson, quiz_start, quiz_answer, complete). A subscriber passes as in member().
 * A buyer whose subscription ended keeps the courses they paid for (owner decision 2, variant A): the row is marked
 * paid_only, never admin, and buyerGate() lets it reach only lessons of those courses. Everyone else gets 403 locked as before.
 */
async function learner(body: Row): Promise<Row> {
  const row = await signedUser(body)
  if (row.subscribed) {
    row.is_admin = await resolveAdmin(row.id)
    return row
  }
  const paid = await paidCourseIds(row.id)
  if (!paid.length) throw new HttpError(403, 'locked')
  return { ...row, is_admin: false, paid_only: true, paid_courses: paid }
}

/** For a paid_only row: a lesson outside the paid courses (news, previews of other courses, unknown IDs) is locked exactly as for any non-subscriber. */
function buyerGate(row: Row, les: Row | null) {
  if (!row.paid_only) return
  const course = Number(les?.course_id ?? 0)
  if (!course || !(row.paid_courses as number[]).includes(course)) throw new HttpError(403, 'locked')
}

// ---------- Курсы ----------

function adminIds(s: Settings): number[] {
  return Object.values(s.admins ?? {}).filter((v): v is number => typeof v === 'number')
}

async function grantAccess(userId: number, courseId: number, source: 'stars' | 'admin' | 'invites') {
  const { error } = await db.rpc('grant_course_access', { p_user: userId, p_course: courseId, p_source: source })
  if (error) throw new HttpError(500, 'db')
  return true
}

async function hasAccess(userId: number, courseId: number) {
  const { data, error } = await db.from('course_access').select('course_id').eq('user_id', userId).eq('course_id', courseId).maybeSingle()
  // Ошибка чтения не равна отсутствию доступа: купивший курс не должен увидеть «закрыто» из-за сбоя.
  if (error) throw new HttpError(500, 'db')
  return !!data
}

// Урок из курса открыт, если он помечен бесплатным, у человека есть доступ к курсу или это админ.
async function canRead(row: Row, les: Row): Promise<boolean> {
  // Without the subscription only the paid courses are readable, whatever the lesson flags say.
  if (row.paid_only) return !!les.course_id && (row.paid_courses as number[]).includes(Number(les.course_id))
  if (!les.course_id || les.free_preview || row.is_admin) return true
  if (await hasAccess(row.id, les.course_id)) return true
  const { data, error } = await db.from('lesson_access').select('lesson_id').eq('user_id', row.id).eq('lesson_id', les.id).maybeSingle()
  if (error) throw new HttpError(500, 'db')
  if (data) return true
  const birthday = await db.rpc('og_birthday_open', { p_course: les.course_id })
  if (birthday.error) throw new HttpError(500, 'db')
  return birthday.data === true
}

/** only: the paid courses of a buyer without the subscription. Other courses, invite grants and offers are skipped for them. */
async function buildCourses(row: Row, feed: Row[], only: number[] | null = null) {
  const [courses, access, requests, settings, birthday] = await Promise.all([
    db.from('courses').select('*').eq('published', true).order('position').order('id'),
    db.from('course_access').select('course_id').eq('user_id', row.id),
    db.from('access_requests').select('course_id,status').eq('user_id', row.id),
    getSettings(),
    db.rpc('og_birthday_offers', { p_user: row.id }),
  ])
  // Сбой чтения не должен показать купленный курс закрытым или каталог пустым.
  if (courses.error || access.error || requests.error || birthday.error) throw new HttpError(500, 'db')
  const birthdayOffers = new Map<number, Row>()
  if (Array.isArray(birthday.data)) {
    for (const offer of birthday.data as Row[]) birthdayOffers.set(offer.course_id, offer)
  }
  // The import receipt is the identity source; titles, positions and numeric ID ranges are not.
  const receipt = settings['content_revision:ai-practice-paths-2026-11-01-v5']
    ?? settings['content_revision:ai-practice-paths-2026-10-26-v4']
  const courseMap = receipt?.courses && typeof receipt.courses === 'object' && !Array.isArray(receipt.courses) ? receipt.courses : {}
  const lessonMap = receipt?.lessons && typeof receipt.lessons === 'object' && !Array.isArray(receipt.lessons) ? receipt.lessons : {}
  const practiceKeys = ['foundations', 'text', 'media', 'coding', 'automation']
  const has = new Set((access.data ?? []).map((a) => a.course_id))
  const asked = new Map((requests.data ?? []).map((r) => [r.course_id, r.status]))
  const out = []
  for (const c of courses.data ?? []) {
    if (only && !only.includes(Number(c.id))) continue
    // «Открой с друзьями»: привёл нужное число людей — курс открывается сам.
    if (!only && !has.has(c.id) && c.invite_unlock > 0 && row.invited >= c.invite_unlock) {
      await grantAccess(row.id, c.id, 'invites')
      has.add(c.id)
    }
    const lessons = feed.filter((l) => l.course_id === c.id)
    const keys = practiceKeys.filter(key => Number.isSafeInteger(courseMap[key]) && courseMap[key] === c.id)
    const practiceKey = keys.length === 1 ? keys[0] : null
    const outline = practiceKey ? Object.entries(lessonMap).flatMap(([key, id]) => {
      if (!Number.isSafeInteger(id) || Number(id) <= 0 || !/^[a-z0-9-]+$/.test(key)) return []
      if (Object.values(lessonMap).filter(value => value === id).length !== 1) return []
      const lesson = lessons.find(l => l.id === id && l.kind === 'lesson' && l.published)
      return lesson ? [{key, id: lesson.id, title: lesson.title, minutes: lesson.minutes, free_preview: !!lesson.free_preview, completed: !!lesson.completed, position: lesson.position}] : []
    }).sort((a, b) => a.position - b.position || a.id - b.id).map(({position: _position, ...lesson}) => lesson) : []
    const offer = birthdayOffers.get(c.id)
    const permanent = row.is_admin || has.has(c.id) || (c.price_stars === 0 && lessons.length > 0 && lessons.every((l) => l.free_preview))
    const temp = offer?.free_now === true && !permanent
    const discounted = !permanent && offer?.discount_percent === 71 && Number.isSafeInteger(offer.stars) && offer.stars > 0 && offer.stars < c.price_stars
    out.push({
      id: c.id,
      ...(!permanent && offer?.next_at && offer.server_now ? { birthday_offer: {
        server_now: offer.server_now, next_at: offer.next_at, temporary: temp,
        ...(discounted ? { discount_percent: 71, regular_stars: c.price_stars } : {}),
      } } : {}),
      ...(practiceKey ? {practice_key: practiceKey, practice_lessons: outline} : {}),
      title: c.title,
      subtitle: c.subtitle,
      description: c.description,
      emoji: c.emoji,
      gradient: c.gradient,
      price_stars: discounted ? offer.stars : c.price_stars,
      invite_unlock: c.invite_unlock,
      lessons: lessons.length,
      done: lessons.filter((l) => l.completed).length,
      access: permanent || temp,
      request: asked.get(c.id) ?? null,
    })
  }
  return out
}

/** A purchase passes its receipt: the message then works as a check (amount, date, the end of the charge ID, /paysupport). */
async function notifyOpened(userId: number, course: Row, s: Settings, receipt: Receipt | null = null) {
  if (!s.app_url) return
  await tg('sendMessage', {
    chat_id: userId,
    parse_mode: 'HTML',
    text: openedText(String(course.title ?? ''), receipt),
    reply_markup: { inline_keyboard: [[{ text: START_COURSE_BUTTON, web_app: { url: `${s.app_url}/?sp=c${course.id}` } }]] },
  })
}

/** The last three course purchases for /paysupport. A failed read gives an empty list: the reply still names the contact. */
async function recentPayments(userId: number): Promise<PaymentLine[]> {
  const { data, error } = await db.from('payments').select('course_id,stars,charge_id,created_at,refunded_at,refund_pending,purpose')
    .eq('user_id', userId).order('created_at', { ascending: false }).limit(10)
  if (error || !data?.length) return []
  const rows = data.filter((p) => (p.purpose ?? 'course') === 'course' && p.course_id).slice(0, 3)
  if (!rows.length) return []
  const { data: courses } = await db.from('courses').select('id,title').in('id', rows.map((p) => p.course_id))
  const titles = new Map((courses ?? []).map((c) => [c.id, String(c.title)]))
  return rows.map((p) => ({ title: titles.get(p.course_id) ?? 'Курс', stars: Number(p.stars), paidAt: String(p.created_at), charge: String(p.charge_id),
    refunded: !!p.refunded_at, refundPending: p.refund_pending === true }))
}

/** The person's offset for the dates in bot messages; Moscow time when unknown or unreadable. */
async function userOffset(userId: number): Promise<number> {
  const { data, error } = await db.from('users').select('tz').eq('id', userId).maybeSingle()
  return error || data?.tz == null ? 180 : clampTz(data.tz)
}

// Решение по заявке: из админки или кнопкой прямо в чате с ботом.
async function decideRequest(courseId: number, userId: number, approve: boolean): Promise<string | null> {
  const { data: course } = await db.from('courses').select('id,title').eq('id', courseId).maybeSingle()
  if (!course) return null
  const { error } = await db.rpc('decide_course_request', { p_user: userId, p_course: courseId, p_approve: approve })
  if (error) throw new HttpError(500, 'db')
  if (approve) await notifyOpened(userId, course, await getSettings())
  return course.title
}

// Возврат звёзд: помечаем оплату и закрываем доступ, выданный за неё. Повторный вызов ничего не меняет.
async function markRefunded(chargeId: string, notifyCompleted = false) {
  const { data: p, error } = await db.rpc('apply_star_refund', { p_charge: chargeId })
  if (error || !p) throw new HttpError(500, 'db')
  // Билет за возвращённые звёзды отзываем, если он ещё не потрачен.
  await db.from('advent_tickets').update({ revoked_at: new Date().toISOString() }).eq('ref', `stars:${chargeId}`).is('used_at', null).is('revoked_at', null)
  if ((!p.new_refund && !notifyCompleted) || !p.user_id) return
  await logEvent(p.user_id, 'refund', null, { course: p.course_id, stars: p.stars })
  if (!p.course_id) {
    await tg('sendMessage', { chat_id: p.user_id, text: 'Звёзды за билет календаря возвращены. Если билет не был потрачен, он отменён.' })
    return
  }
  const { data: course } = await db.from('courses').select('title').eq('id', p.course_id).maybeSingle()
  await tg('sendMessage', { chat_id: p.user_id, text: `Звёзды за курс «${course?.title ?? ''}» возвращены. ${p.access_retained ? 'Доступ к курсу сохранён.' : 'Доступ к курсу закрыт.'}` })
}

async function buildFeed(userId: number) {
  const [lessons, stories, progress, likes] = await Promise.all([
    db.from('feed_cards').select('*').eq('published', true).eq('kind','lesson').order('pinned', {ascending:false}).order('published_at', { ascending: false }).order('id',{ascending:false}).limit(300),
    db.from('feed_cards').select('*').eq('published', true).eq('kind','story').order('published_at', { ascending: false }).order('id',{ascending:false}).limit(300),
    db.from('progress').select('lesson_id').eq('user_id', userId),
    db.from('likes').select('lesson_id').eq('user_id', userId),
  ])
  if (lessons.error || stories.error || progress.error || likes.error) throw new HttpError(500, 'db')
  const done = new Set((progress.data ?? []).map((p) => p.lesson_id))
  const liked = new Set((likes.data ?? []).map((l) => l.lesson_id))
  return [...(lessons.data ?? []),...(stories.data ?? [])].map((l) => ({ ...l, completed: done.has(l.id), liked: liked.has(l.id) }))
}

// ---------- Обработчики ----------

async function boot(body: Row) {
  const tu = await verifyInitData(body.auth)
  const s = await getSettings()
  const entry = bootEntry(body), tracked = acquisitionReady(s)
  let row = await loadUser(tu, typeof body.sp === 'string' ? body.sp : undefined, tracked ? entry : null)
  const meta = {
    channel: { title: s.channel?.title ?? null, invite: s.channel_invite ?? null },
    bot: { username: s.bot?.username ?? null, main_app: !!s.bot?.main_app },
  }
  const admin = await resolveAdmin(row.id)
  if (admin !== row.is_admin) {
    await db.from('users').update({ is_admin: admin }).eq('id', row.id)
    row = { ...row, is_admin: admin }
  }
  if (!s.channel?.id) return { status: 'setup', ...meta }
  row = await refreshSub(row, s, !!body.force)
  if (!row.subscribed) {
    // At most once a day per person, with the tag and the code of this visit; the lock date goes to acquisition.
    if (tracked) await acquisitionRpc('og_gate_seen', { p_user: row.id, p_tag: entry.tag, p_code: entry.code })
    else await logEvent(row.id, 'gate', null, { tag: entry.tag, code: entry.code })
    // A buyer keeps the paid courses. Only a client that can draw the reduced app asks for it (paid_scope);
    // an older client gets the lock as before, because its other screens would fail with 403.
    const paid = body.paid_scope === true ? await paidCourseIds(row.id) : []
    if (paid.length) return await paidBoot({ ...row, is_admin: false, paid_only: true, paid_courses: paid }, meta)
    // check: 'unavailable' separates «Telegram did not answer» from «not in the channel» on the lock screen.
    return { status: 'locked', ...(row.sub_unavailable ? { check: 'unavailable' } : {}), ...meta }
  }
  row = await syncTz(row, body.tz)
  const storyOwner = Number(/(?:^|_)st(\d+)/.exec(typeof body.sp === 'string' ? body.sp : '')?.[1] ?? 0)
  if (storyOwner) await storyVisit(storyOwner, row.id, s)
  if (row.referred_by && !row.ref_rewarded) {
    const { data: referrer } = await db.rpc('reward_referral', { p_user: row.id })
    if (referrer) await logEvent(row.id, 'referral', null, { by: referrer })
    const { data } = await db.from('users').select('*').eq('id', row.id).single()
    if (data) row = data
  }
  // «Амбассадор» раньше выдавался только при открытии рейтинга — теперь при любом входе.
  const fresh = row.invited >= 3 && !(row.achievements ?? []).includes('invite') ? ['invite'] : []
  if (fresh.length) {
    await db.rpc('grant_achievements', { p_user: row.id, p_codes: fresh })
    row = { ...row, achievements: [...(row.achievements ?? []), ...fresh] }
  }
  const feed = await buildFeed(row.id)
  const [me, courses, advent] = await Promise.all([
    buildMe(row),
    buildCourses(row, feed),
    adventSummary(row, s),
    logEvent(row.id, 'open', null, { platform: str(body.platform, 20), theme: str(body.theme, 10) }),
    // The first open: subscribed_at, and gate_pass if the person saw the lock before.
    tracked ? acquisitionRpc('og_gate_pass', { p_user: row.id, p_tag: entry.tag, p_code: entry.code }) : null,
  ])
  return { status: 'ok', me, feed, courses, advent, new_achievements: fresh, ...meta }
}

/**
 * The reduced app of a buyer without the subscription: the paid courses, their lessons and progress.
 * No news, Advent, referral rewards, invite grants or offers; scope tells the client to show only the courses.
 */
async function paidBoot(row: Row, meta: Row) {
  const paid = row.paid_courses as number[]
  const feed = (await buildFeed(row.id)).filter((l) => l.course_id && paid.includes(Number(l.course_id)))
  const [me, courses] = await Promise.all([buildMe(row), buildCourses(row, feed, paid)])
  return { status: 'ok', scope: 'paid', me, feed, courses, advent: null, new_achievements: [], ...meta }
}

async function learningGoal(body: Row) {
  const row = await member(body)
  if (body.action === 'save') {
    const x = body.settings as Row | undefined
    const enabled = x?.enabled === true
    const goal = int(x?.goal, 1, 7, 3)
    const day = int(x?.day, 0, 6, 0)
    const hour = int(x?.hour, 8, 21, 18)
    const timezone = str(x?.timezone, 64) || 'UTC'
    try { new Intl.DateTimeFormat('en', { timeZone: timezone }) } catch { throw new HttpError(400, 'bad_timezone') }
    const { error } = await db.from('users').update({ learning_reminders: enabled, learning_goal: goal, learning_reminder_day: day, learning_reminder_hour: hour, learning_timezone: timezone }).eq('id', row.id)
    if (error) throw new HttpError(500, 'db')
    Object.assign(row, { learning_reminders: enabled, learning_goal: goal, learning_reminder_day: day, learning_reminder_hour: hour, learning_timezone: timezone })
  } else if (body.action !== 'get') throw new HttpError(400, 'bad_action')
  const timezone = String(row.learning_timezone || 'UTC')
  const parts = learningLocalParts(timezone)
  const weekStart = localMidnightUtc(parts.week, timezone)
  const [progress, feed] = await Promise.all([
    db.from('progress').select('lesson_id', { count: 'exact', head: true }).eq('user_id', row.id).gte('completed_at', weekStart),
    buildFeed(row.id),
  ])
  if (progress.error) throw new HttpError(500, 'db')
  const next = feed.filter((item) => item.kind === 'lesson' && !item.completed).sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.published_at ?? '').localeCompare(String(a.published_at ?? '')))
  let nextLesson: { id: number; title: string } | null = null
  for (const item of next) if (await canRead(row, item)) { nextLesson = { id: item.id, title: item.title }; break }
  return { enabled: !!row.learning_reminders, goal: Number(row.learning_goal ?? 3), day: Number(row.learning_reminder_day ?? 0), hour: Number(row.learning_reminder_hour ?? 18), timezone, completed: progress.count ?? 0, nextLesson }
}

async function learningReminders(req: Request) {
  const s = await getSettings()
  if (!s.cron_key || !safeEqual(req.headers.get('x-cron-key') ?? '', String(s.cron_key))) return json({ ok: false }, 401)
  if (!s.app_url) return json({ ok: true, sent: 0, disabled: 0, reason: 'off' })
  const now = new Date()
  // Updating reminder eligibility removes rows from this query, so an offset can skip users.
  const pageSize = 500
  const query = () => db.from('users').select('id,learning_goal,learning_reminder_day,learning_reminder_hour,learning_timezone,learning_reminder_week').eq('learning_reminders', true).eq('subscribed', true).order('id').limit(pageSize)
  const { data: first, error } = await query()
  if (error) throw new HttpError(500, 'db')
  let sent = 0, disabled = 0
  let users = first ?? []
  while (users.length) {
   for (const user of users) {
    const parts = learningLocalParts(String(user.learning_timezone || 'UTC'), now)
    if (parts.day !== Number(user.learning_reminder_day ?? 0) || parts.hour < Number(user.learning_reminder_hour ?? 18) || String(user.learning_reminder_week ?? '') >= parts.week) continue
    const leaseBefore = new Date(now.getTime() - 30 * 60_000).toISOString()
    const claimed = await db.from('users').update({ learning_reminder_claimed_at: now.toISOString() }).eq('id', user.id).eq('learning_reminders', true).or(`learning_reminder_week.is.null,learning_reminder_week.lt.${parts.week}`).or(`learning_reminder_claimed_at.is.null,learning_reminder_claimed_at.lt.${leaseBefore}`).select('id').maybeSingle()
    if (claimed.error || !claimed.data) continue
    const row = await db.from('users').select('*').eq('id', user.id).single()
    if (row.error || !row.data || !row.data.learning_reminders || !row.data.subscribed) { await db.from('users').update({ learning_reminder_claimed_at: null }).eq('id', user.id); continue }
    const { count: completed, error: progressError } = await db.from('progress').select('lesson_id', { count: 'exact', head: true }).eq('user_id', user.id).gte('completed_at', localMidnightUtc(parts.week, String(user.learning_timezone || 'UTC')))
    if (progressError || completed == null) { await db.from('users').update({ learning_reminder_claimed_at: null }).eq('id', user.id); continue }
    if (completed >= Number(user.learning_goal ?? 3)) { await db.from('users').update({ learning_reminder_week: parts.week, learning_reminder_claimed_at: null }).eq('id', user.id); continue }
    const feed = await buildFeed(user.id)
    const candidate = feed.filter((item) => item.kind === 'lesson' && !item.completed).sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.published_at ?? '').localeCompare(String(a.published_at ?? '')))
    let next: Row | null = null
    for (const item of candidate) if (await canRead(row.data, item)) { next = item; break }
    if (!next) { await db.from('users').update({ learning_reminder_week: parts.week, learning_reminder_claimed_at: null }).eq('id', user.id); continue }
    const link = `${s.app_url}/?sp=l${next.id}_r${user.id}`
    const result = await tg('sendMessage', { chat_id: user.id, text: `На этой неделе уже ${completed} из ${Number(user.learning_goal ?? 3)} занятий. Продолжим с «${String(next.title).slice(0, 120)}»?`, reply_markup: { inline_keyboard: [[{ text: 'Продолжить урок', web_app: { url: link } }]] } })
    if (result.ok) {
      const { error: updateError } = await db.from('users').update({ learning_reminder_week: parts.week, learning_reminder_claimed_at: null }).eq('id', user.id).eq('learning_reminders', true)
      if (!updateError) sent++
    } else if (Number(result.error_code) === 403 || Number(result.error_code) === 400 && /chat not found|user is deactivated|PEER_ID_INVALID/i.test(String(result.description ?? ''))) {
      // Только недоставляемый получатель отключает напоминания. Прочие 400 - ошибка нашего сообщения, её повторит следующий запуск.
      const { error: updateError } = await db.from('users').update({ learning_reminders: false, learning_reminder_claimed_at: null }).eq('id', user.id)
      if (!updateError) disabled++
    } else await db.from('users').update({ learning_reminder_claimed_at: null }).eq('id', user.id)
   }
   if (users.length < pageSize) break
   const page = await query().gt('id', users[users.length - 1].id)
   if (page.error) throw new HttpError(500, 'db')
   users = page.data ?? []
  }
  return json({ ok: true, sent, disabled })
}

/** Keyset pagination supports actual newest-first discovery as well as the legacy editorial order. */
async function blogFeed(body: Row) {
  const row = await member(body)
  const chronological = body.order === 'newest'
  const cursor = body.cursor
  if (cursor != null && (typeof cursor !== 'object' || typeof cursor.pinned !== 'boolean' || !Number.isSafeInteger(cursor.id) || cursor.id < 0 ||
    (cursor.date !== null && (typeof cursor.date !== 'string' || !/^\d{4}-\d{2}-\d{2}T[\d:.+-]+Z?$/.test(cursor.date) || !Number.isFinite(Date.parse(cursor.date)))))) throw new HttpError(400, 'bad_cursor')
  const promoted = cursor?.pinned ?? true
  // Optional and additive: without it the response is the former mixed feed. News are editorial.kind = update.
  const section = body.section === 'news' || body.section === 'library' ? body.section : null
  let query = db.from('feed_cards').select('*').eq('published', true).eq('kind', 'lesson').is('course_id', null).neq('news_eligible',false)
    .order('published_at', {ascending:false,nullsFirst:false}).order('id', {ascending:false}).limit(31)
  if (section === 'news') query = query.eq('editorial->>kind', 'update')
  else if (section === 'library') query = query.or('editorial->>kind.is.null,editorial->>kind.neq.update')
  if (!chronological) query = query.eq('pinned', promoted)
  // id=0 denotes the beginning of the unpromoted group; real IDs are positive.
  if (cursor?.id) {
    if (cursor.date === null) query=query.is('published_at',null).lt('id',cursor.id)
    else query=query.or(`published_at.lt.${cursor.date},and(published_at.eq.${cursor.date},id.lt.${cursor.id}),published_at.is.null`)
  }
  const result=await query
  if(result.error) throw new HttpError(500,'db')
  const posts=(result.data??[]).slice(0,30),last=posts.at(-1)
  const next=(result.data??[]).length>30&&last?{pinned:chronological?false:promoted,date:last.published_at??null,id:last.id}:!chronological&&promoted?{pinned:false,date:null,id:0}:null
  const likes=posts.length?await db.from('likes').select('lesson_id').eq('user_id',row.id).in('lesson_id',posts.map(p=>p.id)):{data:[],error:null}
  if(likes.error)throw new HttpError(500,'db')
  const liked=new Set((likes.data??[]).map(l=>l.lesson_id))
  return {posts:posts.map(p=>({...p,liked:liked.has(p.id),completed:false})),next}
}

async function lesson(body: Row) {
  const row = await learner(body)
  const id = Number(body.id)
  const { data, error } = await db.from('lessons').select('*').eq('id', id).maybeSingle()
  if (error) throw new HttpError(500, 'db')
  buyerGate(row, data)
  if (!data || (!data.published && !row.is_admin)) throw new HttpError(404, 'not_found')
  if (!(await canRead(row, data))) throw new HttpError(403, 'course_locked')
  const [p, l] = await Promise.all([
    db.from('progress').select('score,total').eq('user_id', row.id).eq('lesson_id', id).maybeSingle(),
    db.from('likes').select('lesson_id').eq('user_id', row.id).eq('lesson_id', id).maybeSingle(),
    db.rpc('bump_views', { p_lesson: id }),
    logEvent(row.id, 'lesson_open', id),
  ])
  // Без этой проверки сбой чтения показал бы пройденный урок как непройденный.
  if (p.error || l.error) throw new HttpError(500, 'db')
  return {
    ...data,
    // Keys stay private even for completed lessons/practice and an admin's member view.
    quiz: publicQuiz(data.quiz),
    quiz_count: data.quiz?.length ?? 0,
    has_video: !!data.video_url,
    completed: !!p.data,
    score: p.data?.score ?? null,
    liked: !!l.data,
  }
}

function publicQuiz(quiz: unknown) {
  return (Array.isArray(quiz) ? quiz : []).map((q: Row) => ({ q: q.q, options: q.options }))
}

function quizDbError(error: { message?: string } | null) {
  if (!error) return
  const code = ['quiz_not_found', 'quiz_answer_invalid', 'quiz_answer_locked', 'quiz_sequence', 'quiz_required', 'quiz_answers_mismatch'].find(code => error.message?.includes(code))
  throw new HttpError(code === 'quiz_not_found' ? 404 : code === 'quiz_answer_invalid' ? 400 : code ? 409 : 500, code ?? 'db')
}

async function quizStart(body: Row) {
  const row = await learner(body)
  const id = Number(body.id)
  const { data: les, error: lessonError } = await db.from('lessons').select('id,quiz,published,course_id,free_preview').eq('id', id).maybeSingle()
  if (lessonError) throw new HttpError(500, 'db')
  buyerGate(row, les)
  if (!les || (!les.published && !row.is_admin)) throw new HttpError(404, 'not_found')
  if (!(await canRead(row, les))) throw new HttpError(403, 'course_locked')
  const { data, error } = await db.rpc('start_lesson_quiz', { p_user: row.id, p_lesson: id })
  quizDbError(error)
  if (!data) throw new HttpError(500, 'db')
  return { attemptId: data.id, questions: publicQuiz(data.quiz), answers: data.answers, feedback: data.feedback,
    practice: data.practice, done: !!data.completed_at, score: data.score, bonus: data.bonus, combo: data.combo }
}

async function quizAnswer(body: Row) {
  const row = await learner(body)
  if (typeof body.attemptId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.attemptId) || !Number.isInteger(body.index) || !Number.isInteger(body.answer) || body.index < 0 || body.answer < 0) throw new HttpError(400, 'quiz_answer_invalid')
  const { data: attempt, error: lookupError } = await db.from('lesson_quiz_attempts').select('lesson_id').eq('id', body.attemptId).eq('user_id', row.id).maybeSingle()
  if (lookupError) throw new HttpError(500, 'db')
  if (!attempt) throw new HttpError(404, 'quiz_not_found')
  const { data: les, error: lessonError } = await db.from('lessons').select('id,published,course_id,free_preview').eq('id', attempt.lesson_id).maybeSingle()
  if (lessonError) throw new HttpError(500, 'db')
  buyerGate(row, les)
  if (!les || (!les.published && !row.is_admin)) throw new HttpError(404, 'not_found')
  if (!(await canRead(row, les))) throw new HttpError(403, 'course_locked')
  const { data, error } = await db.rpc('answer_lesson_quiz', { p_user: row.id, p_attempt: body.attemptId, p_index: body.index, p_answer: body.answer })
  quizDbError(error)
  if (!data) throw new HttpError(500, 'db')
  return data
}

async function complete(body: Row) {
  const row = await learner(body)
  const id = Number(body.id)
  const { data: les, error: lessonError } = await db.from('lessons').select('id,kind,xp,quiz,published,course_id,free_preview').eq('id', id).maybeSingle()
  if (lessonError) throw new HttpError(500, 'db')
  buyerGate(row, les)
  if (!les || (!les.published && !row.is_admin)) throw new HttpError(404, 'not_found')
  if (!(await canRead(row, les))) throw new HttpError(403, 'course_locked')
  const { data: previous, error: progressError } = await db.from('progress').select('score,total').eq('user_id', row.id).eq('lesson_id', id).maybeSingle()
  if (progressError) throw new HttpError(500, 'db')
  if (body.attemptId !== undefined && (typeof body.attemptId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.attemptId))) throw new HttpError(400, 'quiz_answer_invalid')
  let quiz: Row[] = Array.isArray(les.quiz) ? les.quiz : []
  const query = db.from('lesson_quiz_attempts').select('*').eq('user_id', row.id).eq('lesson_id', id).eq('practice', false)
  if (body.attemptId !== undefined) query.eq('id', body.attemptId)
  const { data: attempt, error: attemptError } = await query.maybeSingle()
  if (attemptError) throw new HttpError(500, 'db')
  // Historical completions have no recorded attempt; keep them idempotent without regrading.
  if (previous && !attempt && !body.attemptId) {
    const {data:receipt,error}=await db.rpc('complete_lesson_awarded',{p_user:row.id,p_lesson:id,p_score:previous.score,p_total:previous.total,p_xp:0,p_tz:tzOf(row)})
    quizDbError(error)
    return { already: true, gained: 0, base: 0, bonus: 0, score: previous.score, total: previous.total, new_achievements: receipt.new_achievements, me: await freshMe(row.id) }
  }
  let answers: number[] = []
  let score = 0
  let bonus = 0
  if (quiz.length || attempt || body.attemptId !== undefined) {
    if (!attempt || !attempt.completed_at || attempt.answers.length !== attempt.quiz.length) throw new HttpError(409, 'quiz_required')
    answers = attempt.answers
    if (body.answers !== undefined && (!Array.isArray(body.answers) || body.answers.length !== answers.length || body.answers.some((value: unknown, index: number) => value !== answers[index]))) throw new HttpError(409, 'quiz_answers_mismatch')
    quiz = attempt.quiz
    score = attempt.score
    bonus = attempt.bonus
  }
  const gained = les.xp + bonus
  const { data: receipt, error } = await db.rpc('complete_lesson_awarded', {
    p_user: row.id,
    p_lesson: id,
    p_score: score,
    p_total: quiz.length,
    p_xp: gained,
    p_tz: tzOf(row),
  })
  // Раньше сбой базы выглядел как «урок уже пройден» и XP молча терялись.
  quizDbError(error)
  if (!receipt.inserted) return { already: true, gained: 0, base: 0, bonus: 0, score, total: quiz.length, new_achievements: receipt.new_achievements, me: await freshMe(row.id) }
  const fresh: string[] = receipt.new_achievements
  await logEvent(row.id, les.kind === 'story' ? 'story_done' : 'lesson_done', id, { score, total: quiz.length, xp: gained, answers: answers.slice(0, 10) })
  return { already: false, gained, base: les.xp, bonus, score, total: quiz.length, new_achievements: fresh, me: await freshMe(row.id) }
}

async function daily(body: Row) {
  const row = await member(body)
  const { data, error } = await db.rpc('claim_daily_awarded', { p_user: row.id, p_today: localDay(tzOf(row, body.tz)) })
  if (error) throw new HttpError(500, 'db')
  const res = Array.isArray(data) ? data[0] : data
  const gained = res?.gained ?? 0
  const streak = res?.new_streak ?? 0
  const fresh: string[] = res?.new_achievements ?? []
  if (gained > 0) await logEvent(row.id, 'daily', null, { streak, xp: gained, froze: !!res?.used_freeze })
  return { gained, froze: !!res?.used_freeze, new_achievements: fresh, me: await freshMe(row.id) }
}

async function like(body: Row) {
  const row = await member(body)
  const value = body.id
  const id = typeof value === 'number' || (typeof value === 'string' && /^[1-9]\d*$/.test(value)) ? Number(value) : 0
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'bad_id')
  const { data: les, error: lessonError } = await db.from('lessons').select('id,published,course_id,free_preview').eq('id', id).maybeSingle()
  if (lessonError) throw new HttpError(500, 'db')
  if (!les || (!les.published && !row.is_admin)) throw new HttpError(404, 'not_found')
  if (!(await canRead(row, les))) throw new HttpError(403, 'course_locked')
  const { data, error } = await db.rpc('toggle_like', { p_user: row.id, p_lesson: id })
  const res = Array.isArray(data) ? data[0] : data
  // A lost database response must not be presented as a successful removal.
  if (error || typeof res?.liked !== 'boolean' || !Number.isSafeInteger(res.likes) || res.likes < 0) throw new HttpError(500, 'db')
  if (res.liked) await logEvent(row.id, 'like', id)
  return { liked: res.liked, likes: res.likes }
}

// События с клиента: только из белого списка и небольшими пачками.
const CLIENT_EVENTS = ['share', 'copy', 'story_open', 'theme', 'lab', 'catchup', 'client_error']

async function track(body: Row) {
  const row = await member(body)
  const events = (Array.isArray(body.events) ? body.events : [])
    .slice(0, 20)
    .filter((e: Row) => CLIENT_EVENTS.includes(e?.name) || isDiscoveryEvent(e?.name))
    .map((e: Row) => {
      if (isDiscoveryEvent(e.name)) {
        const clean = cleanDiscoveryEvent(e)
        return clean ? {user_id:row.id,...clean} : null
      }
      if (e.name === 'client_error') {
        const props = cleanClientError(e.props)
        return props ? { user_id: row.id, name: e.name, lesson_id: null, props } : null
      }
      const lessonId = Number(e.lesson_id)
      const props = e.props && typeof e.props === 'object' && JSON.stringify(e.props).length <= 300 ? e.props : {}
      return { user_id: row.id, name: e.name, lesson_id: Number.isInteger(lessonId) && lessonId > 0 ? lessonId : null, props }
    }).filter((e): e is NonNullable<typeof e> => e !== null)
  if (events.length) {
    const {error}=await db.from('events').insert(events)
    if(error) throw new HttpError(500,'db')
  }
  return { ok: true }
}

// The lock screen cannot use track: member() answers 403 to a person without the subscription.
// This route checks the Telegram signature, has its own quota and takes only the three lock events.
const LOCKED_TRACK_LIMIT = 30
const LOCKED_TRACK_BODY_LIMIT = 8 * 1024
async function trackLocked(body: Row) {
  const tu = await verifyInitData(body.auth)
  await rateLimit(db, `api:locked:${tu.id}`, LOCKED_TRACK_LIMIT)
  const events = (Array.isArray(body.events) ? body.events : []).slice(0, 10).map(cleanLockedEvent)
    .filter((e): e is NonNullable<typeof e> => e !== null).map((e) => ({ user_id: tu.id, ...e }))
  if (!events.length) return { ok: true }
  // events.user_id references users: the row appears at the first boot, before the lock is shown.
  const { data, error } = await db.from('users').select('id').eq('id', tu.id).maybeSingle()
  if (error) throw new HttpError(500, 'db')
  if (!data) throw new HttpError(401, 'no_user')
  const { error: insertError } = await db.from('events').insert(events)
  if (insertError) throw new HttpError(500, 'db')
  return { ok: true }
}

// Картинка для сторис: Telegram умеет публиковать и сохранять файл только по ссылке, поэтому кладём её в хранилище.
const SHARE_KINDS = ['level', 'lesson', 'streak', 'achievement']

async function shareUpload(body: Row) {
  const row = await member(body)
  const kind = SHARE_KINDS.includes(body.kind) ? body.kind : 'level'
  if (typeof body.image !== 'string' || body.image.length > 1_300_000) throw new HttpError(400, 'bad_image')
  let bytes: Uint8Array
  try {
    bytes = Uint8Array.from(atob(body.image), (c) => c.charCodeAt(0))
  } catch {
    throw new HttpError(400, 'bad_image')
  }
  // Принимаем только JPEG: три первых байта у него всегда FF D8 FF.
  if (bytes.length < 1000 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new HttpError(400, 'bad_image')
  const file = `${row.id}/${kind}.jpg`
  const { error } = await db.storage.from('shares').upload(file, bytes, { contentType: 'image/jpeg', upsert: true, cacheControl: '60' })
  if (error) throw new HttpError(500, 'upload')
  return { url: `${SUPABASE_URL}/storage/v1/object/public/shares/${file}?v=${Date.now()}` }
}

// «Поделиться» карточкой с кнопкой: бот заранее готовит сообщение, а человек сам выбирает чат.
// Подпись и ссылку собирает сервер, чтобы от имени бота нельзя было отправить произвольный текст.
async function shareMessage(body: Row) {
  const row = await member(body)
  const s = await getSettings()
  if (!s.bot?.username) throw new HttpError(400, 'not_ready')
  const kind = SHARE_KINDS.includes(body.kind) ? body.kind : 'level'
  const lessonId = Number(body.lesson_id)
  let caption = 'Учусь в OG CRE8R²: уроки с XP, стриком и рейтингом.'
  let start = `r${row.id}`
  let articleLink: string | null = null
  if (kind === 'lesson' && lessonId > 0) {
    const { data: les, error } = await db.from('lessons').select('id,title,subtitle,body,emoji,editorial,course_id,free_preview').eq('id', lessonId).eq('published', true).maybeSingle()
    if (error) throw new HttpError(500, 'db')
    if (!les) throw new HttpError(404, 'not_found')
    if (!(await canRead(row, les))) throw new HttpError(403, 'course_locked')
    const post = newsTelegramPost(les, s.bot, row.id)
    caption = post.text
    articleLink = post.link
    start = `l${les.id}_r${row.id}`
  } else if (kind === 'streak') {
    // Сырой row.streak мог остаться от оборванного стрика — берём живой.
    caption = `Держу стрик в OG CRE8R²: ${aliveStreak(row)} дн. подряд.`
  } else if (kind === 'achievement') {
    caption = 'Открыл новую ачивку в OG CRE8R².'
  }
  const photo = `${SUPABASE_URL}/storage/v1/object/public/shares/${row.id}/${kind}.jpg?v=${Date.now()}`
  const r = await tg('savePreparedInlineMessage', {
    user_id: row.id,
    result: {
      type: 'photo',
      id: crypto.randomUUID().replace(/-/g, ''),
      photo_url: photo,
      thumbnail_url: photo,
      caption,
      ...(articleLink ? { parse_mode: 'HTML' } : {}),
      reply_markup: { inline_keyboard: [[{ text: articleLink ? 'Читать в OG' : 'Открыть OG CRE8R²', url: articleLink ?? `https://t.me/${s.bot.username}?${s.bot.main_app ? 'startapp' : 'start'}=${start}` }]] },
    },
    allow_user_chats: true,
    allow_group_chats: true,
    allow_channel_chats: true,
  })
  if (!r.ok) throw new HttpError(502, 'telegram')
  return { id: r.result.id }
}

async function courseRequest(body: Row) {
  const row = await member(body)
  const id = Number(body.id)
  const { data: course, error: courseError } = await db.from('courses').select('id,title,published,price_stars').eq('id', id).maybeSingle()
  if (courseError) throw new HttpError(500, 'db')
  if (!course?.published) throw new HttpError(404, 'not_found')
  if (await hasAccess(row.id, id)) return { request: 'approved' }
  // У курса с ценой бесплатной заявки нет: он открывается оплатой. Вручную доступ по-прежнему выдаёт автор.
  if (course.price_stars > 0) throw new HttpError(400, 'paid_only')
  // Пока заявка ждёт ответа, повторное нажатие ничего не шлёт: иначе админов можно завалить сообщениями.
  const { data: prev, error: prevError } = await db.from('access_requests').select('status').eq('user_id', row.id).eq('course_id', id).maybeSingle()
  // Иначе при сбое чтения повторное нажатие отправило бы админам вторую заявку.
  if (prevError) throw new HttpError(500, 'db')
  if (prev?.status === 'pending') return { request: 'pending' }
  const { error } = await db.from('access_requests').upsert({ user_id: row.id, course_id: id, status: 'pending', created_at: new Date().toISOString(), decided_at: null })
  if (error) throw new HttpError(500, 'db')
  await logEvent(row.id, 'course_request', null, { course: id })
  const who = `${row.first_name || 'Без имени'}${row.username ? ` (@${row.username})` : ''}`
  const s = await getSettings()
  await Promise.all(
    adminIds(s).map((admin) =>
      tg('sendMessage', {
        chat_id: admin,
        text: `Заявка на курс «${course.title}»\nОт: ${who}`,
        reply_markup: {
          inline_keyboard: [[
            { text: 'Открыть доступ', callback_data: `req:a:${id}:${row.id}` },
            { text: 'Отклонить', callback_data: `req:d:${id}:${row.id}` },
          ]],
        },
      }),
    ),
  )
  return { request: 'pending' }
}

// Счёт в звёздах Telegram. Доступ выдаёт вебхук, когда Telegram подтвердит оплату.
async function courseInvoice(body: Row) {
  const row = await member(body)
  const id = Number(body.id)
  const { data: c, error: courseError } = await db.from('courses').select('*').eq('id', id).maybeSingle()
  // Сбой чтения не должен выглядеть как «курс не продаётся».
  if (courseError) throw new HttpError(500, 'db')
  if (!c?.published || c.price_stars <= 0) throw new HttpError(400, 'not_for_sale')
  if (row.is_admin || (await hasAccess(row.id, id))) throw new HttpError(400, 'already_open')
  const quoted = body.expectedStars
  if (quoted !== undefined && (!Number.isSafeInteger(quoted) || quoted <= 0)) throw new HttpError(400, 'course_quote_changed')
  const { data: intent, error } = quoted === undefined
    ? await db.rpc('course_purchase_intent', { p_user: row.id, p_course: id })
    : await db.rpc('course_purchase_intent_quoted', { p_user: row.id, p_course: id, p_expected: quoted })
  if (error?.message === 'already_open' || error?.message === 'course_quote_changed' || error?.message === 'not_for_sale') throw new HttpError(409, error.message)
  if (error || !intent) throw new HttpError(500, 'db')
  if (intent.link) return { link: intent.link }
  // The count only words the description; a failed read keeps the old subtitle instead of failing the purchase.
  const lessons = await db.from('lessons').select('id', { count: 'exact', head: true }).eq('course_id', id).eq('kind', 'lesson').eq('published', true)
  const r = await tg('createInvoiceLink', {
    title: invoiceTitle(c.title), description: invoiceDescription(c.title, lessons.error ? 0 : Number(lessons.count ?? 0), c.subtitle),
    payload: intent.payload, provider_token: '', currency: 'XTR',
    prices: [{ label: 'Доступ к курсу', amount: intent.stars }],
  })
  if (!r.ok) throw new HttpError(502, 'telegram')
  const stored = await db.rpc('course_purchase_link', { p_user: row.id, p_payload: intent.payload, p_link: r.result })
  if (stored.error || !stored.data) throw new HttpError(500, 'db')
  await logEvent(row.id, 'invoice', null, { course: id, stars: intent.stars })
  return { link: stored.data }
}

// Билет календаря за звёзды. Выдаёт его вебхук после подтверждения оплаты Telegram.
async function adventTicketInvoice(body: Row) {
  const row = await member(body)
  const cfg = needAdvent(await getSettings())
  if (!cfg.catchup.methods.includes('stars')) throw new HttpError(400, 'not_for_sale')
  if (adventClosed(cfg, adventToday(cfg))) throw new HttpError(403, 'advent_closed')
  const r = await tg('createInvoiceLink', {
    title: 'Билет календаря',
    description: 'Открывает одну пропущенную дверь адвент-календаря.',
    payload: `catchup:${row.id}:${Date.now()}`,
    provider_token: '',
    currency: 'XTR',
    prices: [{ label: 'Билет', amount: cfg.catchup.stars }],
  })
  if (!r.ok) throw new HttpError(502, 'telegram')
  await logEvent(row.id, 'invoice', null, { catchup: true, stars: cfg.catchup.stars })
  return { link: r.result }
}

async function top(body: Row) {
  const row = await member(body)
  if (OG_PLATFORM_ENABLED) {
    const result = await db.rpc('az_og_progress_top', { p_actor: row.id })
    if (result.error || !result.data) throw new HttpError(503, 'platform_not_ready')
    return result.data
  }
  // В рейтинге только подписчики: экран так и подписан, и отписавшиеся не занимают места.
  const { data, error } = await db
    .from('users')
    .select('id,first_name,photo_url,xp,streak,last_claim,freezes,tz')
    .eq('subscribed', true)
    .gt('xp', 0)
    .order('xp', { ascending: false })
    .order('id')
    .limit(50)
  if (error) throw new HttpError(500, 'db')
  const me = await buildMe(row)
  return {
    top: (data ?? []).map((u) => ({ id: u.id, name: u.first_name || 'Друг', photo: u.photo_url, xp: u.xp, streak: aliveStreak(u) })),
    rank: me.rank,
  }
}

// ---------- Админка ----------

function str(v: unknown, max: number) {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

function httpsUrl(v: unknown) {
  const s = str(v, 500)
  return /^https:\/\/\S+$/.test(s) ? s : null
}

function int(v: unknown, min: number, max: number, fallback: number) {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback
}

function cleanLesson(input: Row) {
  const title = str(input.title, 120)
  if (!title) throw new HttpError(400, 'title_required')
  const quiz = (Array.isArray(input.quiz) ? input.quiz : [])
    .slice(0, 10)
    .map((q: Row) => {
      const options = (Array.isArray(q?.options) ? q.options : []).map((o: unknown) => str(o, 160)).filter(Boolean).slice(0, 4)
      return { q: str(q?.q, 300), options, correct: int(q?.correct, 0, Math.max(0, options.length - 1), 0), explain: str(q?.explain, 400) }
    })
    .filter((q: { q: string; options: string[] }) => q.q && q.options.length >= 2)
  if(Object.hasOwn(input,'news_eligible') && typeof input.news_eligible!=='boolean')throw new HttpError(400,'bad_news_eligibility')
  if(Object.hasOwn(input,'telegram_publish') && typeof input.telegram_publish!=='boolean')throw new HttpError(400,'bad_telegram_publish')
  let editorial
  if(Object.hasOwn(input,'editorial')) {
    try { editorial=normalizeEditorial(input.editorial,{requireUpdateReview:!!input.published}) }
    catch { throw new HttpError(400,'editorial_invalid') }
  }
  return {
    ...(Object.hasOwn(input,'news_eligible') ? {news_eligible:input.news_eligible} : {}),
    // Только Mini App: очередь канала такую новость не берёт (см. claim_news_post).
    ...(Object.hasOwn(input,'telegram_publish') ? {telegram_publish:input.telegram_publish} : {}),
    ...(editorial!==undefined ? {editorial} : {}),
    kind: input.kind === 'story' ? 'story' : 'lesson',
    title,
    subtitle: str(input.subtitle, 200),
    category: str(input.category, 30) || 'Уроки',
    emoji: [...str(input.emoji, 16)].slice(0, 8).join('') || '✨',
    gradient: GRADIENTS.includes(input.gradient) ? input.gradient : 'aurora',
    cover_url: httpsUrl(input.cover_url),
    body: typeof input.body === 'string' ? input.body.slice(0, 60_000) : '',
    video_url: httpsUrl(input.video_url),
    copy_text: typeof input.copy_text === 'string' && input.copy_text.trim() ? input.copy_text.slice(0, 20_000) : null,
    quiz,
    minutes: int(input.minutes, 1, 180, 3),
    xp: int(input.xp, 0, 500, 50),
    pinned: !!input.pinned,
    published: !!input.published,
    course_id: Number(input.course_id) > 0 ? Number(input.course_id) : null,
    position: int(input.position, 0, 999, 0),
    free_preview: !!input.free_preview,
    updated_at: new Date().toISOString(),
  }
}

function cleanCourse(input: Row) {
  const title = str(input.title, 80)
  if (!title) throw new HttpError(400, 'title_required')
  return {
    title,
    subtitle: str(input.subtitle, 160),
    description: typeof input.description === 'string' ? input.description.slice(0, 4000) : '',
    emoji: [...str(input.emoji, 16)].slice(0, 8).join('') || '🎓',
    gradient: GRADIENTS.includes(input.gradient) ? input.gradient : 'ocean',
    price_stars: int(input.price_stars, 0, 100_000, 0),
    invite_unlock: int(input.invite_unlock, 0, 100, 0),
    position: int(input.position, 0, 999, 0),
    published: !!input.published,
    updated_at: new Date().toISOString(),
  }
}

async function adminCourses(body: Row) {
  await member(body, true)
  const [courses, access, requests] = await Promise.all([
    db.from('courses').select('*').order('position').order('id'),
    db.rpc('og_admin_course_students'),
    db.from('access_requests').select('user_id,course_id,created_at,users(first_name,username)').eq('status', 'pending').order('created_at'),
  ])
  if ([courses, access, requests].some((result) => result.error || !result.data)) throw new HttpError(500, 'db')
  return {
    courses: (courses.data ?? []).map((c) => ({ ...c, students: access.data[c.id] ?? 0 })),
    // deno-lint-ignore no-explicit-any
    requests: (requests.data ?? []).map((r: any) => ({
      user_id: r.user_id,
      course_id: r.course_id,
      created_at: r.created_at,
      name: r.users?.first_name || 'Без имени',
      username: r.users?.username ?? null,
    })),
  }
}

async function adminCourseSave(body: Row) {
  await member(body, true)
  const input = body.course ?? {}
  const clean = cleanCourse(input)
  const id = Number(input.id)
  const query = id ? db.from('courses').update(clean).eq('id', id) : db.from('courses').insert(clean)
  const { data, error } = await query.select('*').single()
  if (error) throw new HttpError(500, 'db')
  return data
}

async function adminCourseDelete(body: Row) {
  await member(body, true)
  // Hard deletion detaches lessons/payments through ON DELETE SET NULL and
  // can turn a paid lesson into a standalone public material. Keep all links.
  // The editor can unpublish the course without destroying purchases/access.
  throw new HttpError(409, 'course_delete_disabled')
}

async function adminRequest(body: Row) {
  await member(body, true)
  const title = await decideRequest(Number(body.course_id), Number(body.user_id), !!body.approve)
  if (!title) throw new HttpError(404, 'not_found')
  return { ok: true }
}

// Доступ вручную по @username. Человек должен хотя бы раз открыть приложение — иначе его нет в базе.
async function adminGrant(body: Row) {
  await member(body, true)
  const username = str(body.username, 64).replace(/^@/, '')
  const courseId = Number(body.course_id)
  if (!username) throw new HttpError(400, 'user_not_found')
  // В шаблоне ilike знаки _ и % — подстановочные; экранируем, чтобы ivan_p не совпал с ivanxp.
  const { data: user, error } = await db.from('users').select('id,first_name').ilike('username', username.replace(/[\\%_]/g, '\\$&')).maybeSingle()
  if (error) throw new HttpError(500, 'db')
  if (!user) throw new HttpError(404, 'user_not_found')
  const title = await decideRequest(courseId, user.id, true)
  if (!title) throw new HttpError(404, 'not_found')
  return { name: user.first_name || username }
}

async function adminPayments(body: Row) {
  await member(body, true)
  const cursor = body.cursor
  if (cursor != null && (!Number.isSafeInteger(cursor) || cursor <= 0)) throw new HttpError(400, 'bad_cursor')
  const { data, error } = await db.rpc('admin_payment_page', { p_cursor: cursor ?? null, p_query: str(body.query, 100).trim() })
  if (error) throw new HttpError(500, 'db')
  return data
}

// Persist the refund intent before any Telegram call. The cron worker can recover
// after a successful remote refund even if this request crashes before DB commit.
async function adminRefund(body: Row) {
  await member(body, true)
  if (!Number.isSafeInteger(body.id) || body.id <= 0) throw new HttpError(400, 'bad_id')
  const queued = await db.rpc('queue_payment_refund', { p_payment: body.id })
  if (queued.error) {
    if (queued.error.message?.includes('payment_not_found')) throw new HttpError(404, 'not_found')
    if (queued.error.message?.includes('user_not_found')) throw new HttpError(404, 'user_not_found')
    throw new HttpError(500, 'db')
  }
  if (!queued.data) throw new HttpError(500, 'db')
  if (queued.data.refunded) return { ok: true }
  let completed = 0
  try {
    const result = await processRefundJobs(db, tg, queued.data.charge_id, charge => markRefunded(charge, true))
    completed = result.completed
  } catch (error) { console.error('manual refund pending', error) }
  // Another worker owns the lease or a failed attempt is in backoff. Never show
  // completed success until the payment's refund is actually committed.
  if (!completed) throw new HttpError(503, 'refund_pending')
  return { ok: true }
}

async function adminList(body: Row) {
  await member(body, true)
  const scope=body.scope
  if(scope!=null&&!['summary','blog','stories','legacy'].includes(scope))throw new HttpError(400,'bad_scope')
  if(body.cursor!=null&&(!Number.isSafeInteger(body.cursor)||body.cursor<=0))throw new HttpError(400,'bad_cursor')
  const search=String(body.query??'').trim().slice(0,120)
  let materials=db.from('lessons').select('*')
  if(scope==='stories')materials=materials.eq('kind','story')
  if(scope==='blog')materials=materials.eq('kind','lesson').is('course_id',null)
  if(scope==='legacy')materials=materials.eq('kind','lesson').not('course_id','is',null)
  if(scope&&body.cursor!=null)materials=materials.lt('id',body.cursor)
  if(scope&&search)materials=materials.ilike('title',`%${search.replace(/[\\%_]/g,'\\$&')}%`)
  const dayStart=new Date(Date.now()-24*3600_000).toISOString()
  const [lessons,users,subs,active,done]=await Promise.all([
    scope==='summary'?Promise.resolve({data:[],error:null}):scope?materials.order('id',{ascending:false}).limit(31):materials.order('created_at',{ascending:false}).limit(500),
    db.from('users').select('id',{count:'exact',head:true}),
    db.from('users').select('id',{count:'exact',head:true}).eq('subscribed',true),
    db.from('users').select('id',{count:'exact',head:true}).gte('last_seen',dayStart),
    db.from('progress').select('lesson_id',{count:'exact',head:true}),
  ])
  if([lessons,users,subs,active,done].some(result=>result.error))throw new HttpError(500,'db')
  const page=(lessons.data??[]).slice(0,scope?30:500)
  const settings=scope==='blog'&&page.length?await getSettings():null
  const chat=settings?.news_publishing?.chat_id
  let publicationStatus:'available'|'disabled'|'unavailable'|undefined
  let deliveryById=new Map<number,{status:string;text_fallback:boolean}>()
  if(settings){
    publicationStatus=settings.news_publishing?.enabled&&chat?'available':'disabled'
    if(publicationStatus==='available'){
      const receipts=await db.from('news_publications').select('lesson_id,status,error_code').eq('chat_id',chat).in('lesson_id',page.map(item=>item.id))
      if(receipts.error)publicationStatus='unavailable'
      else deliveryById=new Map((receipts.data??[]).map(row=>[Number(row.lesson_id),{status:row.status,text_fallback:row.error_code==='media_400_text_fallback'}]))
    }
  }
  const items=publicationStatus? page.map(item=>({...item,telegram_delivery:deliveryById.get(item.id)??{status:publicationStatus==='available'?'pending':publicationStatus,text_fallback:false}})):page
  return {lessons:items,next:scope&&(lessons.data??[]).length>30?page.at(-1)!.id:null,stats:{users:users.count??0,subscribed:subs.count??0,active:active.count??0,completions:done.count??0}}
}

async function paymentStarsSummary() {
  const stars = { total: 0, count: 0 }
  let beforeId: number | null = null
  // Page below the default PostgREST row cap. Descending IDs keep new payments
  // created during this request from extending the scan.
  for (;;) {
    let query = db.from('payments').select('id,stars').is('refunded_at', null).order('id', { ascending: false }).limit(500)
    if (beforeId !== null) query = query.lt('id', beforeId)
    const { data: page, error } = await query
    if (error || !page) throw new HttpError(500, 'db')
    if (!page.length) return stars
    const last = page[page.length - 1].id
    if (!Number.isSafeInteger(last) || last <= 0 || (beforeId !== null && last >= beforeId)) throw new HttpError(500, 'db')
    for (const payment of page) {
      stars.total += payment.stars
      stars.count++
    }
    beforeId = last
  }
}

async function adminAnalytics(body: Row) {
  await member(body, true)
  const { data, error } = await db.rpc('analytics_summary', { p_days: 14, p_tz: clampTz(body.tz) })
  if (error) throw new HttpError(500, 'db')
  const countErrors = (days: number) => db.from('events').select('id', { count: 'exact', head: true })
    .eq('name', 'client_error').gte('created_at', new Date(Date.now() - days * 86_400_000).toISOString())
  const [stars, discovery, last24h, last7d] = await Promise.all([
    paymentStarsSummary(), db.rpc('discovery_summary'), countErrors(1), countErrors(7),
  ])
  if(discovery.error) console.error('discovery_summary unavailable',discovery.error.code ?? 'db')
  const client_errors = last24h.error || last7d.error || last24h.count === null || last7d.count === null
    ? null : { last24h: last24h.count, last7d: last7d.count }
  return { ...data, stars, client_errors, discovery:discovery.error || !discovery.data ? {available:false} : discovery.data }
}

async function adminSave(body: Row) {
  await member(body, true)
  const input = body.lesson ?? {}
  const clean = cleanLesson(input)
  const id = Number(input.id)
  const prior=id?await db.from('lessons').select('published_at,news_eligible').eq('id',id).maybeSingle():null
  if(id&&!prior?.data)throw new HttpError(404,'not_found')
  const eligible=clean.news_eligible ?? prior?.data?.news_eligible ?? true
  if(clean.published && clean.kind==='lesson' && !clean.course_id && eligible){
    const courses=await db.from('lessons').select('id,body').not('course_id','is',null).eq('published',true)
    if(courses.error)throw new HttpError(500,'db')
    try{assertNoCourseOverlap(clean.body,(courses.data??[]).map(item=>({id:item.id,body:String(item.body??'')})))}
    catch{throw new HttpError(400,'course_material_in_news')}
  }
  if (id) {
    const prev=prior!.data
    if (!prev) throw new HttpError(404, 'not_found')
    const patch = { ...clean, published_at: prev.published_at ?? (clean.published ? new Date().toISOString() : null) }
    const { data, error } = await db.from('lessons').update(patch).eq('id', id).select('*').single()
    if (error) throw new HttpError(500, 'db')
    return data
  }
  const { data, error } = await db
    .from('lessons')
    .insert({ ...clean, published_at: clean.published ? new Date().toISOString() : null })
    .select('*')
    .single()
  if (error) throw new HttpError(500, 'db')
  return data
}

async function adminDelete(body: Row) {
  await member(body, true)
  // Older clients label this action as permanent deletion. The current
  // editor changes publication state explicitly through admin_save.
  throw new HttpError(409, 'lesson_delete_disabled')
}

// Анонс урока в канал: кнопка ведёт обратно в приложение.
async function adminAnnounce(body: Row) {
  await member(body, true)
  const s = await getSettings()
  const { data: les, error } = await db.from('lessons').select('*').eq('id', Number(body.id)).maybeSingle()
  if (error) throw new HttpError(500, 'db')
  if (!les || !les.published) throw new HttpError(400, 'not_published')
  if (les.course_id || les.kind !== 'lesson' || les.news_eligible===false) throw new HttpError(400, 'news_only')
  if (les.telegram_publish === false) throw new HttpError(400, 'miniapp_only')
  if (!s.channel?.id || !s.bot?.username) throw new HttpError(400, 'not_ready')
  // The durable queue owns news delivery; manual clicks must not duplicate it.
  if (s.news_publishing?.enabled && les.kind === 'lesson' && !les.course_id) return { ok: true, queued: true }
  const { text, link } = newsTelegramPost(les, s.bot)
  const r = await tg('sendMessage', {
    chat_id: s.channel.id,
    text,
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: [[{ text: 'Открыть в OG CRE8R²', url: link }]] },
  })
  if (!r.ok) throw new HttpError(502, 'telegram')
  return { ok: true }
}

// ---------- Бот: команды профиля и новостей ----------

// /profile (и псевдоним /me): та же аналитика, что во вкладке профиля — XP, уровень, стрик, место.
async function handleProfile(chatId: number, userId: number, s: Settings) {
  const appUrl = typeof s.app_url === 'string' ? s.app_url : ''
  try {
    const { data: row } = await db.from('users').select('*').eq('id', userId).maybeSingle()
    if (!row) {
      await tg('sendMessage', {
        chat_id: chatId,
        text: 'Профиля пока нет. Открой приложение один раз через /start, и появится статистика.',
        ...(appUrl
          ? { reply_markup: { inline_keyboard: [[{ text: 'Открыть OG CRE8R²', web_app: { url: appUrl } }]] } }
          : {}),
      })
      return
    }
    const me = await buildMe(row)
    const lvl = levelOf(me.xp)
    const achTotal = 9
    const achGot = Array.isArray(me.achievements) ? me.achievements.length : 0
    const lines = [
      `<b>${escapeHtml(me.name)}</b>: ${escapeHtml(lvl.emoji)} ${escapeHtml(lvl.title)}, уровень ${lvl.index}`,
      `⚡ ${me.xp} XP · 🏆 место ${me.rank}`,
      `🔥 стрик ${me.streak} · лучший ${me.best_streak}`,
      `📚 уроков: ${me.lessons_done} · 🏅 ачивки ${achGot}/${achTotal}`,
      `🤝 приглашено: ${me.invited} · ❄️ заморозки: ${me.freezes}`,
      lvl.next ? `До уровня «${escapeHtml(lvl.next.title)}» осталось ${lvl.left} XP.` : 'Максимальный уровень.',
      me.daily_claimed ? 'Бонус дня уже забран.' : 'Бонус дня ждёт в приложении.',
    ]
    await tg('sendMessage', {
      chat_id: chatId,
      text: lines.join('\n'),
      parse_mode: 'HTML',
      ...(appUrl
        ? { reply_markup: { inline_keyboard: [[{ text: 'Открыть профиль', web_app: { url: appUrl } }]] } }
        : {}),
    })
  } catch (e) {
    console.error('profile_cmd', e)
    await tg('sendMessage', { chat_id: chatId, text: 'Не получилось достать профиль. Загляни чуть позже.' })
  }
}

// /news: три свежих опубликованных урока из общей ленты (без уроков закрытых курсов).
async function handleNews(chatId: number, s: Settings) {
  const appUrl = typeof s.app_url === 'string' ? s.app_url : ''
  const botName = s.bot?.username ? String(s.bot.username) : ''
  try {
    const { data, error } = await db
      .from('lessons')
      .select('id,title,subtitle,emoji,minutes,xp,published_at')
      .eq('published', true)
      .eq('kind', 'lesson')
      .is('course_id', null)
      .order('published_at', { ascending: false })
      .limit(3)
    if (error) throw error
    const items = data ?? []
    if (!items.length) {
      await tg('sendMessage', { chat_id: chatId, text: 'Пока пусто. Первый урок появится здесь сразу после анонса.' })
      return
    }
    const lines = items.map((l: Row, i: number) => {
      const title = escapeHtml(String(l.title ?? 'Без названия'))
      const sub = str(l.subtitle, 120)
      const meta = `${Number(l.minutes) || 3} мин · +${Number(l.xp) || 0} XP`
      return `${i + 1}. ${escapeHtml(String(l.emoji ?? '✨'))} <b>${title}</b>\n${sub ? `${escapeHtml(sub)}\n` : ''}${escapeHtml(meta)}`
    })
    const payload: Row = { chat_id: chatId, text: `Свежее в OG CRE8R²:\n\n${lines.join('\n\n')}`, parse_mode: 'HTML' }
    if (appUrl) {
      payload.reply_markup = {
        inline_keyboard: items.map((l: Row) => [{ text: `Открыть: ${String(l.title ?? '').slice(0, 24) || 'урок'}`, web_app: { url: `${appUrl}/?sp=l${l.id}` } }]),
      }
    } else if (botName) {
      const mainApp = !!s.bot?.main_app
      payload.reply_markup = {
        inline_keyboard: items.map((l: Row) => [{ text: `Открыть: ${String(l.title ?? '').slice(0, 24) || 'урок'}`, url: `https://t.me/${botName}?${mainApp ? 'startapp' : 'start'}=l${l.id}` }]),
      }
    }
    await tg('sendMessage', payload)
  } catch (e) {
    console.error('news_cmd', e)
    await tg('sendMessage', { chat_id: chatId, text: 'Не получилось достать новости. Загляни чуть позже.' })
  }
}

// ---------- Бот ----------

async function webhook(req: Request) {
  if (!BOT_TOKEN) return json({ ok: false }, 503)
  if (!safeEqual(req.headers.get('x-telegram-bot-api-secret-token') ?? '', await webhookSecret())) return json({ ok: false }, 401)
  const update = await readJson(req)
  // One Telegram bot has one webhook. New module invoices use UUID payloads;
  // legacy course:/catchup: payments and bot commands stay on their existing path.
  const platformPayload = update.pre_checkout_query?.invoice_payload ?? update.message?.successful_payment?.invoice_payload ?? update.message?.refunded_payment?.invoice_payload
  if (typeof platformPayload === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(platformPayload)) {
    const appUrl = Deno.env.get('APP_URL')
    if (!appUrl) return json({ ok:false, error:'platform_not_configured' },503)
    const [{createHandler},{createGateway}] = await Promise.all([import('../_shared/handler.ts'),import('../_shared/gateway.ts')])
    const names = ['ADMIN_TELEGRAM_IDS','OIDC_CLIENT_ID','OIDC_CLIENT_SECRET','ALLOWED_ORIGINS','CRON_SECRET','INTEGRATION_WEBHOOK_SECRET','ADMIN_RETURN_PATH','API_PUBLIC_PATH']
    const env = {...Object.fromEntries(names.map(name=>[name,Deno.env.get(name)||''])),APP_URL:appUrl,BOT_TOKEN,SUPABASE_URL,ADMIN_TELEGRAM_IDS:Deno.env.get('ADMIN_TELEGRAM_IDS')||'',WEBHOOK_SECRET:await webhookSecret()}
    return await createHandler({env,gateway:createGateway(SUPABASE_URL,serviceKey())})(new Request(`${SUPABASE_URL}/functions/v1/az-master-api/v1/webhook`,{method:'POST',headers:{'Content-Type':'application/json','x-telegram-bot-api-secret-token':env.WEBHOOK_SECRET},body:JSON.stringify(update)}))
  }
  // Telegram allows ten seconds. Settings, DB reservation and acknowledgement
  // share a shorter deadline; a failed acknowledgement must not be HTTP 200.
  if (update.pre_checkout_query) {
    try {
      await withDeadline(async signal => {
        const pcq = update.pre_checkout_query
        const s = await getSettings(false, signal)
        let ok = false
        let reason = 'Курс сейчас недоступен или уже открыт. Звёзды не списаны.'
        if (pcq.currency === 'XTR' && /^(?:course:|purchase:)/.test(pcq.invoice_payload ?? '')) {
          const checked = await db.rpc('check_course_checkout', { p_user: pcq.from?.id, p_payload: pcq.invoice_payload, p_stars: pcq.total_amount, p_query: pcq.id }).abortSignal(signal)
          if (checked.error) throw new HttpError(500, 'db')
          ok = checked.data === true
        }
        // Билет календаря: цена из настроек, календарь должен быть открыт.
        const t = /^catchup:(\d+):\d+$/.exec(pcq.invoice_payload ?? '')
        if (t && pcq.currency === 'XTR' && Number(t[1]) === pcq.from?.id) {
          const cfg = adventCfg(s)
          ok = !!cfg && cfg.catchup.methods.includes('stars') && cfg.catchup.stars === pcq.total_amount && !adventClosed(cfg, adventToday(cfg))
          reason = 'Календарь сейчас не продаёт билеты. Звёзды не списаны.'
        }
        const answered = await tg('answerPreCheckoutQuery', {
          pre_checkout_query_id: pcq.id,
          ok,
          ...(ok ? {} : { error_message: reason }),
        }, signal)
        if (!answered.ok) throw new HttpError(502, 'telegram')
      }, CHECKOUT_TIMEOUT_MS)
      return json({ ok: true })
    } catch (error) {
      console.error('pre_checkout', error)
      return json({ ok: false }, 500)
    }
  }
  if (Deno.env.get('COURSE_PAYMENT_MONITOR_ENABLED') === 'true') {
    await observeCoursePayments(update.message, (receipt, signal) =>
      db.rpc('record_course_payment_receipt', receipt).abortSignal(signal),
    () => console.error('course_payment_monitor_receipt_unavailable'))
  }
  // Оплату нельзя потерять: если базу не удалось обновить, отвечаем ошибкой — Telegram пришлёт уведомление ещё раз.
  let retry = false
  try {
    const s = await getSettings(!!update.my_chat_member)

    const msg = update.message
    const cmd = msg?.chat?.type === 'private' && typeof msg.text === 'string' ? botCmd(msg.text) : ''
    if (cmd === '/start') {
      const payload = msg.text.split(/\s+/)[1]?.replace(/[^\w-]/g, '').slice(0, 64) ?? ''
      const appUrl = s.app_url
      const starter = botSender(msg)
      if (appUrl) {
        // A known subscriber gets no note about the lock and no subscribe button. A failed read keeps both.
        const known = starter ? await db.from('users').select('subscribed').eq('id', starter).maybeSingle() : null
        const subscribed = known?.data?.subscribed === true
        const reply = startReply(payload, { subscribed })
        const app = payload ? `${appUrl}/?sp=${payload}` : appUrl
        const channel = s.channel_invite || PUBLIC_CHANNEL_URL
        await tg('sendMessage', {
          chat_id: msg.chat.id,
          text: reply.text,
          reply_markup: {
            inline_keyboard: [
              [{ text: reply.button, web_app: { url: app } }],
              ...(subscribed ? [] : [[{ text: SUBSCRIBE_BUTTON, url: channel }]]),
            ],
          },
        })
        // The menu button of this chat opens the same promised screen: people often tap it instead of the message button.
        if (payload) await tg('setChatMenuButton', { chat_id: msg.chat.id, menu_button: { type: 'web_app', text: MENU_BUTTON, web_app: { url: app } } })
      }
      // The step «reached the bot» exists before the users row: only the tag, the code and the route kind are kept.
      if (starter && acquisitionReady(s)) {
        const mark = splitEntrySource(payload)
        await acquisitionRpc('og_bot_start', { p_user: starter, p_tag: mark.tag ?? (mark.source ? 'unknown' : null), p_code: mark.code, p_route_kind: entryRouteKind(mark.param) })
      }
    }

    if (cmd === '/paysupport') {
      const userId = botSender(msg)
      await tg('sendMessage', { chat_id: msg.chat.id, text: paySupportText(userId ? await recentPayments(userId) : [], userId ? await userOffset(userId) : 180) })
    }

    if (cmd === '/profile' || cmd === '/me') {
      const userId = botSender(msg)
      if (userId) await handleProfile(msg.chat.id, userId, s)
    }

    if (cmd === '/news') {
      await handleNews(msg.chat.id, s)
    }

    const paid = msg?.successful_payment
    if (paid && /^(?:course:|purchase:)/.test(paid.invoice_payload ?? '')) {
      const userId = msg.from?.id
      if (paid.currency !== 'XTR') throw new HttpError(400, 'payment_currency')
      const { data: payment, error } = await db.rpc('apply_course_purchase', {
        p_user: userId, p_payload: paid.invoice_payload, p_stars: paid.total_amount, p_charge: paid.telegram_payment_charge_id,
      })
      if (error || !payment) {
        console.error('payment', paid.telegram_payment_charge_id, error)
        retry = true
      } else if (!payment.duplicate && !payment.refunded && !payment.refund_pending) {
        await logEvent(userId, 'purchase', null, { course: payment.course_id, stars: paid.total_amount })
        const { data: course } = await db.from('courses').select('id,title').eq('id', payment.course_id).maybeSingle()
        const paidAt = Number.isFinite(Number(msg.date)) && Number(msg.date) > 0 ? Number(msg.date) * 1000 : Date.now()
        if (course) await notifyOpened(userId, course, s, { stars: paid.total_amount, paidAt, charge: String(paid.telegram_payment_charge_id), offsetMinutes: await userOffset(userId) })
      }
      if (payment?.refund_pending) {
        try { await processRefundJobs(db, tg, undefined, charge => markRefunded(charge, true)) } catch (error) { console.error('refund worker', error) }
      }
    }

    // Оплата билета календаря: запись в журнале и билет — обе операции можно повторять без дублей.
    const ticketPay = paid && /^catchup:(\d+):\d+$/.exec(paid.invoice_payload ?? '')
    if (ticketPay && Number(ticketPay[1]) === msg.from?.id) {
      const userId = Number(ticketPay[1])
      const charge = String(paid.telegram_payment_charge_id)
      const { data: payment, error } = await db.rpc('apply_ticket_payment', { p_user: userId, p_stars: paid.total_amount, p_charge: charge })
      if (error || !payment) retry = true
      else if (payment.inserted && !payment.refunded) {
        await logEvent(userId, 'purchase', null, { catchup: true, stars: paid.total_amount })
        await tg('sendMessage', { chat_id: userId, text: '🎟 Билет успешно получен! Открой календарь и выбери пропущенную дверь.' })
      }
    }

    // Звёзды вернули (из админки или через поддержку Telegram) — доступ закрываем.
    const refunded = msg?.refunded_payment
    if (refunded?.telegram_payment_charge_id) await markRefunded(String(refunded.telegram_payment_charge_id))

    const cb = update.callback_query
    if (typeof cb?.data === 'string' && cb.data.startsWith('req:')) {
      const [, action, courseId, userId] = cb.data.split(':')
      if (await resolveAdmin(cb.from?.id)) {
        const approve = action === 'a'
        await decideRequest(Number(courseId), Number(userId), approve)
        await tg('answerCallbackQuery', { callback_query_id: cb.id, text: approve ? 'Доступ открыт' : 'Заявка отклонена' })
        if (cb.message) {
          await tg('editMessageText', {
            chat_id: cb.message.chat.id,
            message_id: cb.message.message_id,
            text: `${cb.message.text ?? 'Заявка'}\n\n${approve ? 'Доступ открыт.' : 'Отклонено.'}`,
          })
        }
      } else {
        await tg('answerCallbackQuery', { callback_query_id: cb.id, text: 'Решать может только админ' })
      }
    }

    const mine = update.my_chat_member
    if (mine?.chat?.type === 'channel') {
      const st = mine.new_chat_member?.status
      if (st === 'administrator' && (s.channel?.id === mine.chat.id || (!s.channel?.id && adminIds(s).includes(Number(mine.from?.id))))) {
        await setSetting('channel', { id: mine.chat.id, title: mine.chat.title ?? '' })
        if (mine.from?.id) {
          await tg('sendMessage', { chat_id: mine.from.id, text: `Канал «${mine.chat.title ?? ''}» подключён. OG CRE8R² теперь проверяет подписку.` })
        }
      }
    }

    const cm = update.chat_member
    if (cm && s.channel?.id && cm.chat?.id === s.channel.id) {
      const st = cm.new_chat_member?.status
      const uid = cm.new_chat_member?.user?.id
      const isMember = ['creator', 'administrator', 'member'].includes(st) || (st === 'restricted' && cm.new_chat_member?.is_member === true)
      const old = cm.old_chat_member
      const wasMember = ['creator', 'administrator', 'member'].includes(old?.status) || (old?.status === 'restricted' && old?.is_member === true)
      if (uid) {
        const { data: known } = await db
          .from('users')
          .update({ subscribed: isMember, sub_checked_at: new Date().toISOString() })
          .eq('id', uid)
          .select('id')
        // Joining the channel, only for people who have opened the app (events need the users row).
        // A named invite link whose name is a campaign code tells which campaign brought the subscriber.
        if (isMember && !wasMember && known?.length) {
          const name = cm.invite_link?.name
          await logEvent(uid, 'channel_join', null, typeof name === 'string' && ENTRY_CODE.test(name) ? { code: name } : {})
        }
        // The lock screen may be closed by now: the bot tells the person to come back. Telegram refuses
        // the message to someone who never started the bot, and that refusal changes nothing here.
        if (isMember && !wasMember && s.app_url) {
          await tg('sendMessage', { chat_id: uid, text: JOINED_TEXT, reply_markup: { inline_keyboard: [[{ text: OPEN_APP_BUTTON, web_app: { url: s.app_url } }]] } })
        }
      }
    }

    // A channel with join requests: approve at once only when the owner switched it on (settings.auto_approve_join).
    // The chat_member update that follows the approval marks the subscription and sends the note above.
    const join = update.chat_join_request
    if (join && s.channel?.id && join.chat?.id === s.channel.id && s.auto_approve_join === true) {
      const uid = Number(join.from?.id)
      if (Number.isSafeInteger(uid) && uid > 0) {
        const approved = await tg('approveChatJoinRequest', { chat_id: s.channel.id, user_id: uid })
        if (!approved.ok) console.error('join_request', approved.description)
      }
    }
  } catch (e) {
    console.error('webhook', e)
    if (update.message?.successful_payment || update.message?.refunded_payment) retry = true
  }
  return retry ? json({ ok: false }, 500) : json({ ok: true })
}

// Идемпотентная настройка бота: вебхук, кнопка меню, команды. Секретов не возвращает.
async function setup(req: Request) {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  const secret = Deno.env.get('SETUP_SECRET')
  if (!secret) return json({ error: 'setup_disabled' }, 503)
  if (!safeEqual(req.headers.get('x-setup-secret') ?? '', secret)) return json({ error: 'forbidden' }, 403)
  if (!BOT_TOKEN) return json({ ok: false, error: 'no_token' }, 503)
  const s = await getSettings(true)
  const me = await tg('getMe')
  if (!me.ok) return json({ ok: false, error: 'bad_token' }, 502)
  await setSetting('bot', { id: me.result.id, username: me.result.username, main_app: !!me.result.has_main_web_app })
  // Адрес вебхука берём из проекта, в котором работает функция. Раньше он читался из settings.api_url,
  // а миграция 006 записывает туда адрес старого проекта — после переезда /setup вешал вебхук не туда.
  const hook = await tg('setWebhook', {
    url: `${SUPABASE_URL}/functions/v1/api/webhook`,
    secret_token: await webhookSecret(),
    allowed_updates: ['message', 'my_chat_member', 'chat_member', 'chat_join_request', 'pre_checkout_query', 'callback_query'],
  })
  let menu = false
  if (s.app_url) {
    const r = await tg('setChatMenuButton', { menu_button: { type: 'web_app', text: MENU_BUTTON, web_app: { url: s.app_url } } })
    menu = r.ok
  }
  await tg('setMyCommands', { commands: COMMANDS })
  await tg('setMyShortDescription', { short_description: SHORT_DESCRIPTION })
  // The text of the empty chat before START: what the bot gives and that the app opens for channel subscribers.
  const description = await tg('setMyDescription', { description: DESCRIPTION })
  return json({
    ok: true,
    bot: me.result.username,
    main_app: !!me.result.has_main_web_app,
    webhook: hook.ok,
    menu,
    description: description.ok,
    channel: s.channel?.title ?? null,
  })
}

async function health() {
  const { error } = await db.from('settings').select('key').limit(1)
  const [settings, catalog] = error ? [null, null] : await Promise.all([getSettings(), db.rpc('og_catalog_release_verified')])
  const s = settings ?? {}
  const schemaReady=!!s['release_schema:og-roadmap-v1']
  const receipt = catalog?.error ? null : catalog?.data
  return json({ ok: !error, token: !!BOT_TOKEN, db: !error, channel: s.channel?.title ?? null, app_url: s.app_url ?? null,
    release:{api:'og-roadmap-v1',content_revision:receipt?.receipt_present === true && receipt?.verified === true ? OG_CATALOG_REVISION : null,receipt_present:receipt?.receipt_present === true,schema_ready:schemaReady,
      capabilities:['blog_newest','practice_outline','discovery_events',...(schemaReady?['editorial_metadata','discovery_analytics']:[]),...(s['schema:og-birthday-campaign-v1']===true?['course_birthday_offer_v1']:[]),...(acquisitionReady(s)?['acquisition_v1']:[])]} })
}

// ---------- Адвент-календарь ----------
// Двери открываются по календарю кампании (пояс из settings.advent.tz), а не по поясу человека:
// у всех участников дверь №7 открывается в одну и ту же минуту. Все очки и награды считает сервер.

const ADVENT_THEMES = ['standard', 'halloween', 'newyear']
/** Чем можно заработать билет «догнать». Каждый способ проверяет сервер. */
const CATCHUP_METHODS = ['quiz', 'invite', 'story', 'stars']
/** Сколько билетов за переходы из сторис может получить один человек — защита от накрутки своими аккаунтами. */
const STORY_TICKETS = 5
const REWARD_KINDS = ['promo', 'message', 'link', 'video', 'lesson', 'course', 'certification']
/** Как выдаётся приз: за N дверей, в выбранные дни, мгновенный выигрыш или розыгрыш после окна. */
const REWARD_MODES = ['threshold', 'day', 'instant', 'draw']
const DOOR_KINDS = ['quiz', 'scratch', 'arcade', 'story']

interface CatchupCfg {
  methods: string[]
  stars: number
}

function catchupCfg(c: Row | undefined): CatchupCfg {
  const methods = Array.isArray(c?.methods) ? c.methods.filter((m: unknown) => CATCHUP_METHODS.includes(String(m))) : CATCHUP_METHODS
  return { methods, stars: int(c?.stars, 1, 10_000, 50) }
}

interface AdventCfg {
  /** Сезон кампании. Все двери, открытия, билеты и призы читаются и пишутся только в его пределах. */
  season: string
  title: string
  theme: string
  catchup: CatchupCfg
  start: string
  days: number
  tz: number
  grace: number
  push_hour: number
}

const SEASON_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
/** Сезон из настроек. Кампании до появления сезонов живут под меткой legacy. */
const seasonOf = (a: Row | null | undefined) => (typeof a?.season === 'string' && SEASON_RE.test(a.season) ? a.season : 'legacy')
/** Ключ билета. В новых сезонах он начинается с id сезона: то же действие в другой кампании даёт свой билет. */
const ticketRef = (season: string, ref: string) => (season === 'legacy' ? ref : `${season}:${ref}`)

function adventCfg(s: Settings): AdventCfg | null {
  return s.advent?.enabled ? parseAdvent(s.advent) : null
}

/** Настройки кампании без учёта флага enabled: так читается и идущий сезон, и снимок архивного. */
function parseAdvent(a: Row | null | undefined): AdventCfg | null {
  if (!a || typeof a.start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(a.start)) return null
  return {
    season: seasonOf(a),
    title: str(a.title, 60) || 'Адвент-календарь',
    theme: ADVENT_THEMES.includes(a.theme) ? a.theme : 'standard',
    catchup: catchupCfg(a.catchup),
    start: a.start,
    days: int(a.days, 1, 60, 24),
    tz: clampTz(a.tz ?? 300),
    grace: int(a.grace, 0, 30, 3),
    push_hour: int(a.push_hour, 0, 23, 10),
  }
}

/** Номер сегодняшнего дня кампании: 1 — первый день, 0 и меньше — до старта. */
const adventToday = (cfg: AdventCfg) => dayDiff(localDay(cfg.tz), cfg.start) + 1
const adventClosed = (cfg: AdventCfg, today: number) => today > cfg.days + cfg.grace

const QUIZ_POINT = 10
const LATE_RATE = 0.5
const arcadeCap = (door: Row) => int(door.arcade?.cap, 1, 1000, 40)
const arcadeSeconds = (door: Row) => int(door.arcade?.seconds, 10, 120, 30)

/** XP за дверь: база + 10 за верный ответ квиза или половина очков аркады (не выше потолка). Опоздание — вдвое меньше. */
function doorXp(door: Row, score: number, late: boolean) {
  const bonus = door.kind === 'quiz' ? score * QUIZ_POINT : door.kind === 'arcade' ? Math.floor(Math.min(score, arcadeCap(door)) / 2) : 0
  return Math.round((door.xp + bonus) * (late ? LATE_RATE : 1))
}

/** Серия: сколько дней подряд двери открывались в свой день, считая от сегодня (или вчера, если сегодня ещё нет). */
function adventStreak(opens: Row[], today: number) {
  const onTime = new Set(opens.filter((o) => !o.late).map((o) => o.day))
  let d = onTime.has(today) ? today : today - 1
  let n = 0
  while (d >= 1 && onTime.has(d)) {
    n++
    d--
  }
  return n
}

async function adventSummary(row: Row, s: Settings) {
  const cfg = adventCfg(s)
  if (!cfg) return null
  const today = adventToday(cfg)
  if (adventClosed(cfg, today)) return null
  const { data, error } = await db.from('advent_opens').select('day,late').eq('user_id', row.id).eq('season', cfg.season)
  if (error) {
    console.error('advent summary unavailable', error.code ?? 'db')
    return null
  }
  const opens = data ?? []
  return {
    season: cfg.season,
    title: cfg.title,
    theme: cfg.theme,
    start: cfg.start,
    days: cfg.days,
    today,
    opened: opens.length,
    today_open: opens.some((o) => o.day === today),
    streak: adventStreak(opens, today),
  }
}

/** Начало кампании как момент времени: полночь первого дня по поясу календаря. */
const campaignSince = (cfg: AdventCfg) => new Date(Date.parse(`${cfg.start}T00:00:00Z`) - cfg.tz * 60_000).toISOString()

/** Начисляет билеты за то, что уже сделано: уроки с квизом без ошибок и приглашённые друзья. Повторно ничего не дублирует. */
async function syncTickets(row: Row, cfg: AdventCfg) {
  const since = campaignSince(cfg)
  const fresh: Row[] = []
  if (cfg.catchup.methods.includes('quiz')) {
    const { data } = await db.from('progress').select('lesson_id,score,total').eq('user_id', row.id).gte('completed_at', since)
    for (const p of data ?? []) if (p.total > 0 && p.score === p.total) fresh.push({ user_id: row.id, season: cfg.season, source: 'quiz', ref: ticketRef(cfg.season, `quiz:${row.id}:${p.lesson_id}`) })
  }
  if (cfg.catchup.methods.includes('invite')) {
    // Друг засчитывается, только когда прошёл проверку подписки (ref_rewarded) и пришёл во время кампании.
    const { data } = await db.from('users').select('id').eq('referred_by', row.id).eq('ref_rewarded', true).gte('created_at', since)
    for (const u of data ?? []) fresh.push({ user_id: row.id, season: cfg.season, source: 'invite', ref: ticketRef(cfg.season, `invite:${u.id}`) })
  }
  if (fresh.length) await db.from('advent_tickets').upsert(fresh, { onConflict: 'ref', ignoreDuplicates: true })
}

async function ticketStats(userId: number, season: string) {
  const { data, error } = await db.from('advent_tickets').select('source,used_at,revoked_at').eq('user_id', userId).eq('season', season)
  if (error) throw new HttpError(500, 'db')
  const live = (data ?? []).filter((t) => !t.revoked_at)
  const earned: Record<string, number> = { quiz: 0, invite: 0, story: 0, stars: 0, admin: 0 }
  for (const t of live) earned[t.source] = (earned[t.source] ?? 0) + 1
  return { available: live.filter((t) => !t.used_at).length, used: live.filter((t) => t.used_at).length, earned }
}

/** Кто-то открыл приложение по ссылке из сторис — автору сторис билет. Себе и дважды от одного человека — нельзя. */
async function storyVisit(ownerId: number, visitorId: number, s: Settings) {
  const cfg = adventCfg(s)
  if (!cfg || !cfg.catchup.methods.includes('story') || ownerId === visitorId) return
  if (adventClosed(cfg, adventToday(cfg))) return
  const { count } = await db.from('advent_tickets').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('season', cfg.season).eq('source', 'story')
  if ((count ?? 0) >= STORY_TICKETS) return
  const { error } = await db.from('advent_tickets').insert({ user_id: ownerId, season: cfg.season, source: 'story', ref: ticketRef(cfg.season, `story:${ownerId}:${visitorId}`) })
  if (!error) await tg('sendMessage', { chat_id: ownerId, text: '🎟 По ссылке из твоей сторис зашёл человек. У тебя билет, чтобы догнать пропущенную дверь календаря.' })
}

function needAdvent(s: Settings) {
  const cfg = adventCfg(s)
  if (!cfg) throw new HttpError(404, 'advent_off')
  return cfg
}

interface AdventCtx {
  cfg: AdventCfg
  today: number
  /** Завершённый сезон из архива: только просмотр, без открытий, билетов и новых призов. */
  archived: boolean
}

/**
 * Какой сезон запрошен. Без body.season - идущая кампания. Другой сезон открывается только как архив
 * по снимку настроек из advent_seasons: день считается «после закрытия», поэтому открыть в нём ничего нельзя.
 */
async function adventContext(body: Row, s: Settings): Promise<AdventCtx> {
  const active = adventCfg(s)
  const want = typeof body.season === 'string' ? body.season : ''
  if (!want || want === active?.season) {
    const cfg = needAdvent(s)
    return { cfg, today: adventToday(cfg), archived: false }
  }
  if (!SEASON_RE.test(want)) throw new HttpError(404, 'advent_off')
  const { data, error } = await db.from('advent_seasons').select('id,config').eq('id', want).maybeSingle()
  if (error) throw new HttpError(500, 'db')
  const cfg = data ? parseAdvent({ ...(data.config ?? {}), season: data.id }) : null
  if (!cfg) throw new HttpError(404, 'advent_off')
  return { cfg, today: cfg.days + cfg.grace + 1, archived: true }
}

/** Прежние сезоны, где у человека остались открытые двери или выданные призы: их показываем в архиве. */
async function userArchives(userId: number, current: string) {
  const [seasons, opens, codes, rewards] = await Promise.all([
    db.from('advent_seasons').select('id,config'),
    db.from('advent_opens').select('season').eq('user_id', userId),
    db.from('reward_codes').select('reward_id').eq('user_id', userId),
    db.from('advent_rewards').select('id,season'),
  ])
  if (seasons.error || opens.error || codes.error || rewards.error) throw new HttpError(500, 'db')
  const mine = new Set((opens.data ?? []).map((o) => o.season ?? 'legacy'))
  const owned = new Set((codes.data ?? []).map((c) => c.reward_id))
  for (const r of rewards.data ?? []) if (owned.has(r.id)) mine.add(r.season ?? 'legacy')
  return (seasons.data ?? [])
    .filter((x) => x.id !== current && mine.has(x.id) && parseAdvent({ ...(x.config ?? {}), season: x.id }))
    .map((x) => ({ id: x.id, title: str(x.config?.title, 60) || 'Адвент-календарь' }))
}

async function advent(body: Row) {
  const row = await member(body)
  const s = await getSettings()
  const { cfg, today, archived } = await adventContext(body, s)
  const closed = archived || adventClosed(cfg, today)
  if (!archived) {
    await syncTickets(row, cfg)
    await runDueDraws(cfg, today, s)
  }
  const [doors, opens, rewards, codes, tickets, archives] = await Promise.all([
    db.from('advent_doors').select('day,kind,title,emoji').eq('season', cfg.season).lte('day', cfg.days).order('day'),
    db.from('advent_opens').select('day,score,total,xp,late').eq('user_id', row.id).eq('season', cfg.season),
    db.from('advent_rewards').select('id,doors,title,description,emoji,stock,kind,payload,mode,day_from,day_to,drawn_at').eq('season', cfg.season).order('doors').order('position'),
    db.from('reward_codes').select('code,reward_id,status,redeemed_at').eq('user_id', row.id),
    ticketStats(row.id, cfg.season),
    archived ? Promise.resolve([]) : userArchives(row.id, cfg.season),
  ])
  if (doors.error || opens.error || rewards.error || codes.error) throw new HttpError(500, 'db')
  const opened = new Map((opens.data ?? []).map((o) => [o.day, o]))
  const mine = new Map((codes.data ?? []).map((c) => [c.reward_id, c]))
  // Сколько осталось у призов с лимитом — показываем в календаре: «осталось 9 из 13».
  const issued = new Map<number, number>()
  await Promise.all(
    (rewards.data ?? [])
      .filter((r) => r.stock != null)
      .map(async (r) => {
        const { count } = await db.from('reward_codes').select('code', { count: 'exact', head: true }).eq('reward_id', r.id)
        issued.set(r.id, count ?? 0)
      }),
  )
  return {
    season: cfg.season,
    archived,
    archives,
    title: cfg.title,
    theme: cfg.theme,
    start: cfg.start,
    days: cfg.days,
    today,
    closed,
    opened: opened.size,
    streak: archived ? 0 : adventStreak(opens.data ?? [], today),
    // Будущие двери — сюрприз: тему и иконку не показываем, пока не наступил день.
    doors: (doors.data ?? []).map((d) => {
      const o = opened.get(d.day)
      const state = o ? 'open' : d.day > today ? 'locked' : closed ? 'missed' : d.day === today ? 'today' : 'late'
      return { day: d.day, kind: d.kind, title: d.day <= today ? d.title : null, emoji: d.day <= today ? d.emoji : null, state, xp: o?.xp ?? null }
    }),
    // Содержимое приза (текст, ссылка, урок) отдаём только тому, кому он уже выдан.
    rewards: (rewards.data ?? []).map((r) => {
      const c = mine.get(r.id)
      const kind = r.kind ?? 'promo'
      return {
        id: r.id,
        doors: r.doors,
        title: r.title,
        description: r.description,
        emoji: r.emoji,
        stock: r.stock,
        kind,
        issued: !!c,
        code: c && kind === 'promo' ? c.code : null,
        redeemed: c?.status === 'redeemed',
        content: c ? rewardContent(kind, r.payload) : null,
        mode: r.mode ?? 'threshold',
        day_from: r.day_from ?? null,
        day_to: r.day_to ?? null,
        left: r.stock != null ? Math.max(0, r.stock - (issued.get(r.id) ?? 0)) : null,
        drawn: !!r.drawn_at,
        // Шансы в розыгрыше: сколько дверей окна человек уже открыл.
        entries: r.mode === 'draw' ? (opens.data ?? []).filter((o) => inWindow(r, o.day)).length : null,
      }
    }),
    catchup: { methods: cfg.catchup.methods, stars: cfg.catchup.stars, tickets: tickets.available, used: tickets.used, earned: tickets.earned },
  }
}

function rewardContent(kind: string, payload: Row | null) {
  const p = payload ?? {}
  if (kind === 'message') return { text: String(p.text ?? '') }
  if (kind === 'link' || kind === 'video') return { url: String(p.url ?? ''), label: String(p.label ?? '') }
  if (kind === 'lesson') return { lesson_id: Number(p.lesson_id) || null }
  if (kind === 'course') return { course_id: Number(p.course_id) || null }
  if (kind === 'certification') return { certification_id: String(p.certification_id ?? '') }
  return null
}

/** Дверь, человек и день кампании. Будущую дверь не отдаём даже по прямому запросу. */
async function loadDoor(body: Row) {
  const row = await member(body)
  const { cfg, today, archived } = await adventContext(body, await getSettings())
  const day = int(body.day, 1, 60, 0)
  if (!day || day > cfg.days) throw new HttpError(404, 'not_found')
  if (day > today) throw new HttpError(403, 'door_locked')
  const [door, open] = await Promise.all([
    db.from('advent_doors').select('*').eq('season', cfg.season).eq('day', day).maybeSingle(),
    db.from('advent_opens').select('score,total,xp,late').eq('user_id', row.id).eq('season', cfg.season).eq('day', day).maybeSingle(),
  ])
  if (door.error || open.error) throw new HttpError(500, 'db')
  if (!door.data) throw new HttpError(404, 'not_found')
  return { row, cfg, today, archived, door: door.data as Row, open: open.data as Row | null }
}

/** Что видно на двери. До открытия — без правильных ответов, текста и приза: их нельзя подсмотреть в запросе. */
function doorView(door: Row, open: Row | null, cfg: AdventCfg, today: number, archived = false) {
  const quiz: Row[] = Array.isArray(door.quiz) ? door.quiz : []
  return {
    day: door.day,
    kind: door.kind,
    title: door.title,
    subtitle: door.subtitle,
    emoji: door.emoji,
    xp: door.xp,
    late: !open && door.day < today,
    closed: !open && (archived || adventClosed(cfg, today)),
    opened: open ? { score: open.score, total: open.total, xp: open.xp, late: open.late } : null,
    quiz: quiz.map((q) => ({ q: q.q, options: q.options, ...(open ? { correct: q.correct, explain: q.explain ?? '' } : {}) })),
    arcade: door.kind === 'arcade' ? { seconds: arcadeSeconds(door), cap: arcadeCap(door) } : null,
    prize: open ? door.prize : null,
    body: open ? door.body : null,
  }
}

async function adventDoor(body: Row) {
  const { row, cfg, today, archived, door, open } = await loadDoor(body)
  if (open && !archived) await recoverDoorRewards(row, cfg.season, door.day, today, await getSettings())
  return doorView(door, open, cfg, today, archived)
}

// Коды генерирует база (advent_grant): без похожих символов 0/O, 1/I/L — кассиру проще прочитать с экрана.
const normCode = (v: unknown) => {
  const s = str(v, 20).toUpperCase().replace(/[^A-Z0-9]/g, '')
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4)}` : s
}

/** Случайное число [0, 1) из криптографического генератора. */
const secureRandom = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4_294_967_296

const inWindow = (r: Row, day: number) => day >= (r.day_from ?? 1) && day <= (r.day_to ?? 60)

/**
 * Шанс мгновенного выигрыша при этом открытии. Темп считаем по открытиям в окне:
 * сколько уже было в день и сколько, значит, ещё будет до конца окна. Остаток делим на ожидаемые
 * открытия — так лимит расходится равномерно, а в последний день окна разыгрывается всё, что осталось.
 */
async function instantChance(r: Row, today: number, left: number) {
  const from = r.day_from ?? 1
  const to = r.day_to ?? 60
  const span = to - from + 1
  const elapsed = Math.min(Math.max(today - from + 1, 1), span)
  const { count, error } = await db.from('advent_opens').select('day', { count: 'exact', head: true }).eq('season', r.season ?? 'legacy').gte('day', from).lte('day', to)
  if (error) throw new HttpError(500, 'db')
  const rate = (count ?? 0) / elapsed
  const expected = rate * (span - elapsed) + 1
  return Math.min(1, left / expected)
}

/** Призы, которые можно получить этим открытием двери: за N дверей, подарок дня, мгновенный выигрыш. */
async function awardOnOpen(row: Row, season: string, opened: number, day: number, today: number, s: Settings, newOpen = false) {
  const [rewards, mine] = await Promise.all([
    db.from('advent_rewards').select('*').eq('season', season).order('doors').order('position'),
    db.from('reward_codes').select('reward_id').eq('user_id', row.id),
  ])
  if (rewards.error || mine.error) throw new HttpError(500, 'db')
  const have = new Set((mine.data ?? []).map((c) => c.reward_id))
  const fresh: Row[] = []
  for (const r of rewards.data ?? []) {
    if (have.has(r.id)) continue
    const mode = r.mode ?? 'threshold'
    let take: boolean | null = false
    if (mode === 'threshold') take = opened >= r.doors
    else if (mode === 'day') take = inWindow(r, day)
    else if (mode === 'instant') {
      // Old openings can recover a recorded win, even after the window has closed.
      take = null
      if (newOpen && inWindow(r, day) && inWindow(r, today) && r.stock != null) {
        const { count, error } = await db.from('reward_codes').select('code', { count: 'exact', head: true }).eq('reward_id', r.id)
        if (error) throw new HttpError(500, 'db')
        const left = r.stock - (count ?? 0)
        take = left > 0 && secureRandom() < (await instantChance(r, today, left))
      }
    }
    const decision = await db.rpc('advent_reward_decision', { p_user: row.id, p_day: day, p_reward: r.id, p_take: take })
    if (decision.error) throw new HttpError(500, 'db')
    if (!decision.data) continue
    // Лимит и повтор проверяет база под блокировкой: лишний приз не выпадет даже при одновременных открытиях.
    const { data: code, error } = await db.rpc('advent_grant', { p_user: row.id, p_reward: r.id })
    if (error) throw new HttpError(500, 'db')
    if (!code) continue
    const kind = r.kind ?? 'promo'
    fresh.push({ reward_id: r.id, code: kind === 'promo' ? code : null, kind, mode, title: r.title, emoji: r.emoji, content: rewardContent(kind, r.payload) })
  }
  if (fresh.length) await notifyRewards(row.id, fresh, s)
  return fresh
}

// Приз дублируем в чат с ботом: так он не потеряется, даже если человек закроет приложение.
async function notifyRewards(userId: number, fresh: Row[], s: Settings, heading = '🎉 <b>Поздравляем! Награда получена:</b>') {
  for (const text of rewardNotifications(fresh, heading)) await tg('sendMessage', {
    chat_id: userId,
    parse_mode: 'HTML',
    text,
    ...(s.app_url ? { reply_markup: { inline_keyboard: [[{ text: '🎁 Мои награды в календаре', web_app: { url: `${s.app_url}/?sp=advent` } }]] } } : {}),
  })
}

/** Розыгрыш одного приза: победителей выбирает база, мы сообщаем им в чат. */
async function runDraw(reward: Row, s: Settings) {
  const { data, error } = await db.rpc('advent_draw', { p_reward: reward.id })
  if (error) throw new HttpError(500, 'db')
  const winners: Row[] = Array.isArray(data) ? data : []
  const kind = reward.kind ?? 'promo'
  for (const w of winners) {
    await notifyRewards(
      w.winner_id,
      [{ reward_id: reward.id, code: kind === 'promo' ? w.winner_code : null, kind, title: reward.title, emoji: reward.emoji, content: rewardContent(kind, reward.payload) }],
      s,
      'Ты выиграл в розыгрыше календаря!',
    )
  }
  return winners.length
}

/** Розыгрыши, у которых окно уже закончилось, проводятся при первом же обращении к календарю. */
async function runDueDraws(cfg: AdventCfg, today: number, s: Settings) {
  const { data } = await db.from('advent_rewards').select('*').eq('season', cfg.season).eq('mode', 'draw').is('drawn_at', null)
  for (const r of data ?? []) {
    const end = Math.min(r.day_to ?? cfg.days, cfg.days)
    if (today > end) await runDraw(r, s)
  }
}

async function recoverDoorRewards(row: Row, season: string, day: number, today: number, s: Settings) {
  const { count, error } = await db.from('advent_opens').select('day', { count: 'exact', head: true }).eq('user_id', row.id).eq('season', season)
  if (error) throw new HttpError(500, 'db')
  return awardOnOpen(row, season, count ?? 0, day, today, s)
}

async function adventOpen(body: Row) {
  const { row, cfg, today, archived, door, open } = await loadDoor(body)
  const s = await getSettings()
  if (open) {
    // Архивный сезон только показывает уже открытое: новые призы и XP в нём не выдаются.
    const recovered = archived ? [] : await recoverDoorRewards(row, cfg.season, door.day, today, s)
    return { already: true, gained: 0, score: open.score, total: open.total, opened: null, new_codes: recovered, door: doorView(door, open, cfg, today, archived), me: await buildMe(row) }
  }
  if (archived || adventClosed(cfg, today)) throw new HttpError(403, 'advent_closed')
  const late = door.day < today
  let score = 0
  let total = 0
  if (door.kind === 'quiz') {
    const quiz: Row[] = Array.isArray(door.quiz) ? door.quiz : []
    const answers: unknown[] = Array.isArray(body.answers) ? body.answers : []
    total = quiz.length
    score = quiz.filter((q, i) => Number(answers[i]) === q.correct).length
  } else if (door.kind === 'arcade') {
    // Счёт аркады присылает клиент, поэтому он ограничен потолком: накрутка даёт не больше cap / 2 XP.
    total = arcadeCap(door)
    score = Math.min(int(body.score, 0, 100_000, 0), total)
  }
  const xp = doorXp(door, score, late)
  // Пропущенная дверь открывается только за билет; билет списывается в той же транзакции.
  if (late) await syncTickets(row, cfg)
  const { data, error } = late
    ? await db.rpc('advent_open_late', { p_season: cfg.season, p_user: row.id, p_day: door.day, p_score: score, p_total: total, p_xp: xp })
    : await db.rpc('advent_open', { p_season: cfg.season, p_user: row.id, p_day: door.day, p_score: score, p_total: total, p_xp: xp, p_late: false })
  if (error) throw new HttpError(500, 'db')
  const res = Array.isArray(data) ? data[0] : data
  if (late && res && !res.ticket) throw new HttpError(402, 'need_ticket')
  const inserted = !!res?.inserted
  const newCodes = await awardOnOpen(row, cfg.season, res?.opened ?? 0, door.day, today, s, inserted)
  if (inserted) await logEvent(row.id, 'advent_open', null, { season: cfg.season, day: door.day, kind: door.kind, score, late })
  const after = { score, total, xp, late }
  return {
    already: !inserted,
    gained: inserted ? xp : 0,
    score,
    total,
    opened: res?.opened ?? null,
    new_codes: newCodes,
    door: doorView(door, after, cfg, today),
    me: await freshMe(row.id),
  }
}

// ---------- Погашение кодов (страница кассира, без Telegram) ----------

async function sha256Hex(text: string) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text))))
}

const CASHIER_SHIFT_SECONDS = 12 * 3600

async function cashierPinHash(pin: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 600_000 }, key, 256)
  return hex(new Uint8Array(bits))
}

async function cashierSignature(keyHash: string, claims: string) {
  if (!BOT_TOKEN) throw new HttpError(503, 'no_token')
  return hex(await hmac(enc.encode(BOT_TOKEN), `og-cashier-shift:v1:${keyHash}:${claims}`))
}

async function cashierLogin(body: Row) {
  const key = typeof body.key === 'string' ? body.key.trim().toLowerCase() : ''
  if (!/^[a-f0-9]{32}$/.test(key)) throw new HttpError(403, 'cashier_invalid')
  const pin = typeof body.pin === 'string' ? body.pin : ''
  if (!/^\d{6,8}$/.test(pin)) throw new HttpError(400, 'bad_pin_format')
  const keyHash = await sha256Hex(key)
  const { data: point, error } = await db.from('advent_points').select('id,name').eq('cashier_key_hash', keyHash).maybeSingle()
  if (error) throw new HttpError(500, 'db')
  if (!point) throw new HttpError(403, 'cashier_invalid')
  await rateLimit(db, `api:cashier-login:${point.id}`, 20)
  const result = await db.rpc('cashier_check_pin', { p_point: point.id, p_key_hash: keyHash, p_pin_hash: await cashierPinHash(pin, keyHash) })
  if (result.error || !result.data) throw new HttpError(500, 'db')
  if (result.data !== 'ok') throw new HttpError(result.data === 'pin_locked' ? 429 : 403, result.data)
  const expires = Math.floor(Date.now() / 1000) + CASHIER_SHIFT_SECONDS
  const claims = `${point.id}.${expires}`
  return { name: point.name, token: `${claims}.${await cashierSignature(keyHash, claims)}` }
}

async function cashierPoint(body: Row) {
  const token = typeof body.token === 'string' ? body.token : ''
  const parts = /^([1-9]\d{0,15})\.(\d{10})\.([a-f0-9]{64})$/.exec(token)
  if (!parts || !Number.isSafeInteger(Number(parts[1])) || Number(parts[2]) <= Math.floor(Date.now() / 1000)) {
    throw new HttpError(401, 'cashier_session_expired')
  }
  const { data: point, error } = await db.from('advent_points').select('id,cashier_key_hash').eq('id', Number(parts[1])).maybeSingle()
  if (error) throw new HttpError(500, 'db')
  if (!point?.cashier_key_hash || !safeEqual(parts[3], await cashierSignature(point.cashier_key_hash, `${parts[1]}.${parts[2]}`))) {
    throw new HttpError(401, 'cashier_session_expired')
  }
  await rateLimit(db, `api:cashier:${point.id}`, 120)
  return point
}

async function redeem(body: Row) {
  const p = await cashierPoint(body)
  const code = normCode(body.code)
  if (body.check) {
    const { data: c, error: codeError } = await db.from('reward_codes').select('status,redeemed_at,advent_rewards(title,emoji)').eq('code', code).maybeSingle()
    // Кассир не должен услышать «кода нет», если база просто не ответила.
    if (codeError) throw new HttpError(500, 'db')
    if (!c) throw new HttpError(404, 'code_not_found')
    // deno-lint-ignore no-explicit-any
    const r: any = c.advent_rewards
    return { status: c.status, redeemed_at: c.redeemed_at, title: r?.title ?? '', emoji: r?.emoji ?? '🎁' }
  }
  const { data, error } = await db.rpc('redeem_code', { p_code: code, p_point: p.id })
  if (error) throw new HttpError(500, 'db')
  if (!data?.ok) throw new HttpError(data?.error === 'already' ? 409 : 404, data?.error === 'already' ? 'code_used' : 'code_not_found')
  return data
}

async function adminAdvent(body: Row) {
  await member(body, true)
  const s = await getSettings()
  const a = s.advent ?? {}
  const season = seasonOf(a)
  const { data, error } = await db.rpc('advent_summary', { p_season: season })
  if (error) throw new HttpError(500, 'db')
  const [full, doors] = await Promise.all([
    db.from('advent_rewards').select('*').eq('season', season).order('doors').order('position'),
    db.from('advent_doors').select('day', { count: 'exact', head: true }).eq('season', season),
  ])
  return {
    ...data,
    season,
    theme: ADVENT_THEMES.includes(a.theme) ? a.theme : 'standard',
    settings: {
      season,
      enabled: !!a.enabled,
      title: str(a.title, 60) || 'Адвент-календарь',
      start: typeof a.start === 'string' ? a.start : '',
      days: int(a.days, 1, 60, 24),
      catchup: catchupCfg(a.catchup),
    },
    doors_defined: doors.count ?? 0,
    reward_list: full.data ?? [],
  }
}

// Настройки календаря: число дней, название, старт, включение, способы догнать и цена билета.
async function adminAdventSave(body: Row) {
  await member(body, true)
  const input = body.settings ?? {}
  const s = await getSettings(true)
  const prev = s.advent ?? { enabled: false }
  const start = str(input.start, 10)
  if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new HttpError(400, 'bad_date')
  // Смена сезона: настройки идущей кампании сохраняются снимком в advent_seasons (по нему строится архив),
  // её двери, открытия, билеты и призы остаются под прежним id. Возврат к архивному сезону поднимает его снимок.
  const prevSeason = seasonOf(prev)
  const season = input.season == null ? prevSeason : String(input.season)
  if (!SEASON_RE.test(season)) throw new HttpError(400, 'bad_season')
  let base: Row = prev
  if (season !== prevSeason) {
    const saved = await db.from('advent_seasons').select('config').eq('id', season).maybeSingle()
    if (saved.error) throw new HttpError(500, 'db')
    const kept = await db.from('advent_seasons').upsert({ id: prevSeason, config: prev, archived_at: new Date().toISOString() }, { onConflict: 'id' })
    if (kept.error) throw new HttpError(500, 'db')
    if (!saved.data) {
      const made = await db.from('advent_seasons').upsert({ id: season, config: {} }, { onConflict: 'id', ignoreDuplicates: true })
      if (made.error) throw new HttpError(500, 'db')
    }
    base = parseAdvent(saved.data?.config) ? { ...saved.data!.config } : { ...prev }
  }
  const next = {
    ...base,
    season,
    title: str(input.title, 60) || base.title || 'Адвент-календарь',
    start: start || base.start,
    days: int(input.days, 1, 60, base.days ?? 24),
    enabled: input.enabled == null ? !!base.enabled : !!input.enabled,
    catchup: catchupCfg(input.catchup ?? base.catchup),
  }
  await setSetting('advent', next)
  return { ok: true, season }
}

// Приз: вид и содержимое проверяем до записи — пустую ссылку или несуществующий курс сохранить нельзя.
async function cleanReward(input: Row) {
  const kind = REWARD_KINDS.includes(input.kind) ? input.kind : 'promo'
  const title = str(input.title, 80)
  if (!title) throw new HttpError(400, 'title_required')
  const p = input.payload ?? {}
  let payload: Row = {}
  if (kind === 'message') {
    const text = typeof p.text === 'string' ? p.text.trim() : ''
    if (!text) throw new HttpError(400, 'reward_payload')
    if (text.length > 6000) throw new HttpError(400, 'reward_payload')
    payload = { text }
  } else if (kind === 'link' || kind === 'video') {
    const url = httpsUrl(p.url)
    if (!url) throw new HttpError(400, 'reward_payload')
    payload = { url, label: str(p.label, 40) }
  } else if (kind === 'lesson') {
    const { data } = await db.from('lessons').select('id').eq('id', Number(p.lesson_id)).maybeSingle()
    if (!data) throw new HttpError(400, 'reward_payload')
    payload = { lesson_id: data.id }
  } else if (kind === 'certification') {
    const { data } = await db.from('ai_certifications').select('id').eq('id', String(p.certification_id ?? '')).eq('published', true).maybeSingle()
    if (!data) throw new HttpError(400, 'reward_payload')
    payload = { certification_id: data.id }
  } else if (kind === 'course') {
    const { data } = await db.from('courses').select('id').eq('id', Number(p.course_id)).maybeSingle()
    if (!data) throw new HttpError(400, 'reward_payload')
    payload = { course_id: data.id }
  }
  const mode = REWARD_MODES.includes(input.mode) ? input.mode : 'threshold'
  const windowed = mode !== 'threshold'
  const dayFrom = windowed ? int(input.day_from, 1, 60, 1) : null
  const dayTo = windowed ? int(input.day_to, 1, 60, dayFrom ?? 1) : null
  if (windowed && dayTo! < dayFrom!) throw new HttpError(400, 'bad_window')
  // Мгновенный выигрыш и розыгрыш без лимита не имеют смысла: «выпадет всем» — это подарок дня.
  if ((mode === 'instant' || mode === 'draw') && !(Number(input.stock) >= 1)) throw new HttpError(400, 'stock_required')
  return {
    title,
    description: str(input.description, 300),
    emoji: [...str(input.emoji, 16)].slice(0, 8).join('') || '🎁',
    mode,
    day_from: dayFrom,
    day_to: dayTo,
    doors: int(input.doors, 1, 60, 1),
    stock: input.stock == null || input.stock === '' ? null : int(input.stock, 0, 1_000_000, 0),
    position: int(input.position, 0, 999, 0),
    kind,
    payload,
  }
}

async function adminAdventRewardSave(body: Row) {
  await member(body, true)
  const input = body.reward ?? {}
  const clean = await cleanReward(input)
  const id = Number(input.id)
  // Новый приз принадлежит идущему сезону; у существующего сезон не меняется.
  const query = id ? db.from('advent_rewards').update(clean).eq('id', id) : db.from('advent_rewards').insert({ ...clean, season: seasonOf((await getSettings(true)).advent) })
  const { data, error } = await query.select('*').single()
  if (error) throw new HttpError(500, 'db')
  return data
}

// Розыгрыш вручную — например, раньше конца окна. Повторно не проводится.
async function adminAdventDraw(body: Row) {
  await member(body, true)
  const { data: r } = await db.from('advent_rewards').select('*').eq('id', Number(body.id)).maybeSingle()
  if (!r || r.mode !== 'draw') throw new HttpError(404, 'not_found')
  if (r.drawn_at) throw new HttpError(409, 'already_drawn')
  return { winners: await runDraw(r, await getSettings()) }
}

// ---------- Двери календаря ----------

function cleanDoor(input: Row) {
  const day = int(input.day, 1, 60, 0)
  if (!day) throw new HttpError(400, 'bad_day')
  const title = str(input.title, 80)
  if (!title) throw new HttpError(400, 'title_required')
  const kind = DOOR_KINDS.includes(input.kind) ? input.kind : 'quiz'
  const quiz = (Array.isArray(input.quiz) ? input.quiz : [])
    .slice(0, 10)
    .map((q: Row) => {
      const options = (Array.isArray(q?.options) ? q.options : []).map((o: unknown) => str(o, 160)).filter(Boolean).slice(0, 4)
      return { q: str(q?.q, 300), options, correct: int(q?.correct, 0, Math.max(0, options.length - 1), 0), explain: str(q?.explain, 400) }
    })
    .filter((q: { q: string; options: string[] }) => q.q && q.options.length >= 2)
  if (kind === 'quiz' && quiz.length === 0) throw new HttpError(400, 'quiz_required')
  const prize = str(input.prize, 500)
  if (kind === 'scratch' && !prize) throw new HttpError(400, 'prize_required')
  return {
    day,
    kind,
    title,
    subtitle: str(input.subtitle, 160),
    emoji: [...str(input.emoji, 16)].slice(0, 8).join('') || '🎁',
    body: typeof input.body === 'string' ? input.body.slice(0, 20_000) : '',
    quiz: kind === 'quiz' ? quiz : [],
    prize: kind === 'scratch' ? prize : '',
    arcade: kind === 'arcade' ? { seconds: int(input.arcade?.seconds, 10, 120, 30), cap: int(input.arcade?.cap, 1, 1000, 40) } : {},
    xp: int(input.xp, 0, 500, 30),
    updated_at: new Date().toISOString(),
  }
}

async function adminAdventDoors(body: Row) {
  await member(body, true)
  const { data, error } = await db.from('advent_doors').select('*').eq('season', seasonOf((await getSettings(true)).advent)).order('day')
  if (error) throw new HttpError(500, 'db')
  return { doors: data ?? [] }
}

async function adminAdventDoorSave(body: Row) {
  await member(body, true)
  const clean = { ...cleanDoor(body.door ?? {}), season: seasonOf((await getSettings(true)).advent) }
  const { data, error } = await db.from('advent_doors').upsert(clean, { onConflict: 'season,day' }).select('*').single()
  if (error) throw new HttpError(500, 'db')
  return data
}

// Открытую кем-то дверь не удаляем: у людей пропали бы XP и прогресс.
async function adminAdventDoorDelete(body: Row) {
  await member(body, true)
  const day = Number(body.day)
  const season = seasonOf((await getSettings(true)).advent)
  const { count, error: counted } = await db.from('advent_opens').select('day', { count: 'exact', head: true }).eq('season', season).eq('day', day)
  if (counted) throw new HttpError(500, 'db')
  if ((count ?? 0) > 0) throw new HttpError(409, 'door_opened')
  const { error } = await db.from('advent_doors').delete().eq('season', season).eq('day', day)
  if (error) throw new HttpError(500, 'db')
  return { ok: true }
}

// ---------- Ход календаря для админа ----------

/**
 * Сводка для корректировки: билеты «догнать» (откуда пришли, сколько потрачено, кто открывал окно
 * и какие способы выбирал) и темп призов с окном — сколько выдано против ожидаемого к сегодняшнему дню.
 */
async function adminAdventPulse(body: Row) {
  await member(body, true)
  const s = await getSettings()
  const cfg = adventCfg(s)
  const a = s.advent ?? {}
  const days = int(a.days, 1, 60, 24)
  const today = cfg ? adventToday(cfg) : 0
  const season = seasonOf(a)
  const { data, error } = await db.rpc('og_admin_advent_activity', { p_season: season })
  if (error || !data?.catchup || !Array.isArray(data.rewards)) throw new HttpError(500, 'db')
  return {
    today,
    days,
    catchup: data.catchup,
    // Ожидание: лимит, равномерно разложенный по дням окна.
    pacing: data.rewards.map((r: Row) => {
      const from = r.day_from ?? 1
      const to = r.day_to ?? days
      const span = Math.max(1, to - from + 1)
      const elapsed = Math.min(Math.max(today - from + 1, 0), span)
      return {
        id: r.id,
        title: r.title,
        emoji: r.emoji,
        mode: r.mode ?? 'threshold',
        stock: r.stock,
        day_from: r.day_from,
        day_to: r.day_to,
        drawn: !!r.drawn_at,
        issued: r.issued,
        redeemed: r.redeemed,
        expected: r.mode === 'instant' && r.stock != null ? Math.round((r.stock * elapsed) / span) : null,
      }
    }),
  }
}

/** Кто что получил: приз, человек, код, погашение. Последние 500 — с фильтром по призу. */
async function adminAdventWinners(body: Row) {
  await member(body, true)
  // Журнал идущего сезона. Коды прежних кампаний остаются в базе и по-прежнему гасятся на кассе.
  const season = seasonOf((await getSettings()).advent)
  const own = await db.from('advent_rewards').select('id').eq('season', season)
  if (own.error) throw new HttpError(500, 'db')
  let q = db
    .from('reward_codes')
    .select('code,status,issued_at,redeemed_at,reward_id,users(id,first_name,username),advent_rewards(title,emoji,kind),advent_points(name)')
    .in('reward_id', (own.data ?? []).map((r) => r.id))
    .order('issued_at', { ascending: false })
    .limit(500)
  if (Number(body.reward_id) > 0) q = q.eq('reward_id', Number(body.reward_id))
  const { data, error } = await q
  if (error) throw new HttpError(500, 'db')
  return {
    // deno-lint-ignore no-explicit-any
    winners: (data ?? []).map((c: any) => ({
      code: c.code,
      status: c.status,
      issued_at: c.issued_at,
      redeemed_at: c.redeemed_at,
      reward_id: c.reward_id,
      reward: c.advent_rewards?.title ?? 'Приз удалён',
      emoji: c.advent_rewards?.emoji ?? '🎁',
      kind: c.advent_rewards?.kind ?? 'promo',
      user_id: c.users?.id ?? null,
      name: c.users?.first_name || 'Без имени',
      username: c.users?.username ?? null,
      point: c.advent_points?.name ?? null,
    })),
  }
}

/** Ручная корректировка: выдать человеку билеты «догнать» — например, если что-то пошло не так. */
async function adminAdventTicketGrant(body: Row) {
  await member(body, true)
  const username = str(body.username, 64).replace(/^@/, '')
  const count = int(body.count, 1, 10, 1)
  if (!username) throw new HttpError(400, 'user_not_found')
  const { data: user } = await db.from('users').select('id,first_name').ilike('username', username.replace(/[\\%_]/g, '\\$&')).maybeSingle()
  if (!user) throw new HttpError(404, 'user_not_found')
  const stamp = Date.now()
  const season = seasonOf((await getSettings(true)).advent)
  const rows = Array.from({ length: count }, (_, i) => ({ user_id: user.id, season, source: 'admin', ref: ticketRef(season, `admin:${user.id}:${stamp}:${i}`) }))
  const { error } = await db.from('advent_tickets').insert(rows)
  if (error) throw new HttpError(500, 'db')
  const s = await getSettings()
  const appUrl = typeof s.app_url === 'string' ? s.app_url : ''
  await tg('sendMessage', {
    chat_id: user.id,
    parse_mode: 'HTML',
    text: [
      `🎟 <b>Тебе начислены билеты календаря!</b>`,
      '',
      `Автор календаря выдал тебе ${count === 1 ? 'билет' : `билеты: <b>${count} шт.</b>`}`,
      `Теперь ты можешь открыть пропущенные двери и забрать награды! 🚪✨`,
    ].join('\n'),
    ...(appUrl ? { reply_markup: { inline_keyboard: [[{ text: '✨ Открыть календарь', web_app: { url: `${appUrl}/?sp=advent` } }]] } } : {}),
  })
  return { name: user.first_name || username, count }
}

// ---------- Точки погашения ----------

async function adminAdventPoints(body: Row) {
  await member(body, true)
  const [points, used] = await Promise.all([db.from('advent_points').select('id,name,locked_until').order('id'), db.from('reward_codes').select('point_id').not('point_id', 'is', null)])
  if (points.error || used.error) throw new HttpError(500, 'db')
  const counts = new Map<number, number>()
  for (const u of used.data ?? []) counts.set(u.point_id, (counts.get(u.point_id) ?? 0) + 1)
  return {
    points: (points.data ?? []).map((p) => ({ id: p.id, name: p.name, locked: !!p.locked_until && Date.parse(p.locked_until) > Date.now(), redeemed: counts.get(p.id) ?? 0 })),
  }
}

async function adminAdventPointSave(body: Row) {
  await member(body, true)
  const name = str(body.name, 60)
  if (!name) throw new HttpError(400, 'title_required')
  const id = body.id == null ? null : Number(body.id)
  if (id !== null && (!Number.isSafeInteger(id) || id < 1)) throw new HttpError(404, 'point_not_found')
  const pin = typeof body.pin === 'string' ? body.pin : ''
  if ((!id || pin) && !/^\d{6,8}$/.test(pin)) throw new HttpError(400, 'bad_pin_format')
  const patch: Row = { name }
  let key: string | undefined
  if (pin) {
    key = hex(crypto.getRandomValues(new Uint8Array(16)))
    const keyHash = await sha256Hex(key)
    Object.assign(patch, { cashier_key_hash: keyHash, pin_hash: await cashierPinHash(pin, keyHash), fails: 0, locked_until: null })
  }
  const query = id ? db.from('advent_points').update(patch).eq('id', id) : db.from('advent_points').insert(patch)
  const { data, error } = await query.select('id').maybeSingle()
  if (error) throw new HttpError(500, 'db')
  if (!data) throw new HttpError(404, 'point_not_found')
  return { id: data.id, key }
}

// Точку с погашениями не удаляем: в журнале «где погашен» осталась бы пустота. Можно сменить PIN.
async function adminAdventPointDelete(body: Row) {
  await member(body, true)
  const id = Number(body.id)
  const { count, error: countError } = await db.from('reward_codes').select('code', { count: 'exact', head: true }).eq('point_id', id)
  // Сбой подсчёта не означает «кодов нет»: без ответа базы удалять нельзя, вместе со строкой уйдут выданные коды.
  if (countError || count == null) throw new HttpError(500, 'db')
  if (count > 0) throw new HttpError(409, 'point_used')
  const { error } = await db.from('advent_points').delete().eq('id', id)
  if (error) throw new HttpError(500, 'db')
  return { ok: true }
}

// Выданный приз не удаляем: у людей остались коды и доступы, а статистика потеряла бы смысл.
async function adminAdventRewardDelete(body: Row) {
  await member(body, true)
  const id = Number(body.id)
  const { count, error: countError } = await db.from('reward_codes').select('code', { count: 'exact', head: true }).eq('reward_id', id)
  // Сбой подсчёта не означает «кодов нет»: без ответа базы удалять нельзя, вместе со строкой уйдут выданные коды.
  if (countError || count == null) throw new HttpError(500, 'db')
  if (count > 0) throw new HttpError(409, 'reward_issued')
  const { error } = await db.from('advent_rewards').delete().eq('id', id)
  if (error) throw new HttpError(500, 'db')
  return { ok: true }
}

// Оформление календаря меняется у всех сразу; остальные настройки адвента не трогаем.
async function adminAdventTheme(body: Row) {
  await member(body, true)
  if (!ADVENT_THEMES.includes(body.theme)) throw new HttpError(400, 'bad_theme')
  const s = await getSettings(true)
  await setSetting('advent', { ...(s.advent ?? { enabled: false }), theme: body.theme })
  return { ok: true }
}

// ---------- Напоминание о новой двери и вечерний пуш (вызывает cron / pg_net) ----------
// Telegram пропускает около 30 сообщений в секунду; шлём пачками по 25 с паузой в 1 сек.
// Поддерживает курсорную очередь: база любого размера обрабатывается без обрыва и таймаутов.

const PUSH_BATCH = 1000

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void }

async function adventPush(req: Request) {
  const s = await getSettings(true)
  if (!s.cron_key || !safeEqual(req.headers.get('x-cron-key') ?? '', String(s.cron_key))) return json({ ok: false }, 401)
  const cfg = adventCfg(s)
  if (!cfg || !s.app_url) return json({ ok: true, sent: 0, reason: 'off' })
  const today = adventToday(cfg)
  await runDueDraws(cfg, today, s)
  if (today < 1 || today > cfg.days) return json({ ok: true, sent: 0, reason: 'out_of_range' })

  const url = new URL(req.url)
  const bodyJson = await readJson(req)

  const type = String(bodyJson.type ?? url.searchParams.get('type') ?? 'morning')
  if (type !== 'morning' && type !== 'evening') throw new HttpError(400, 'invalid_push_type')
  const isEvening = type === 'evening'
  const reset = bodyJson.reset === true || url.searchParams.get('reset') === '1'
  const previous: Row | null = s[`advent_push_${type}`] ?? null
  if (Number(previous?.lease_until) > Date.now()) {
    return json({ ok: true, sent: 0, reason: 'in_progress', day: today, type })
  }
  const sameDay = previous?.day === today && (previous.season ?? cfg.season) === cfg.season
  const state: Row = sameDay && !reset
    ? { ...previous, season: cfg.season }
    : { season: cfg.season, day: today, cursor: 0, done: false, sent: 0 }
  if (state.done) return json({ ok: true, sent: 0, reason: 'already_completed', day: today, type })
  const cursor = Number(state.cursor) || 0

  const compareAndSet = async (expected: Row | null, next: Row) => {
    const { data, error } = await db.rpc('advent_push_compare_and_set', { p_type: type, p_previous: expected, p_next: next })
    if (error) throw new HttpError(500, 'db')
    return data === true
  }

  const [door, usersRes] = await Promise.all([
    db.from('advent_doors').select('title,emoji,kind,xp').eq('season', cfg.season).eq('day', today).maybeSingle(),
    db.from('users').select('id').eq('subscribed', true).gt('id', cursor).order('id').limit(PUSH_BATCH),
  ])

  if (door.error || usersRes.error) throw new HttpError(500, 'db')
  if (!door.data) return json({ ok: true, sent: 0, reason: 'no_door' })
  const users = usersRes.data ?? []
  if (!users.length) {
    const finished = await compareAndSet(previous, { ...state, done: true, lease: null, lease_until: null })
    if (finished && !isEvening) await setSetting('advent_push_day', today)
    return json({ ok: true, sent: 0, reason: finished ? 'completed' : 'in_progress', day: today, type })
  }

  // Only this page matters. Bounded ID batches fit URL and response limits.
  const userIds = users.map((u) => u.id)
  const skip = new Set<number>()
  for (let i = 0; i < userIds.length; i += 100) {
    const { data: done, error } = await db.from('advent_opens').select('user_id').eq('season', cfg.season).eq('day', today).in('user_id', userIds.slice(i, i + 100))
    if (error) throw new HttpError(500, 'db')
    for (const open of done ?? []) skip.add(open.user_id)
  }
  const queued = userIds.length - skip.size

  const kindHints: Record<string, string> = {
    quiz: '🧠 Внутри квиз: ответь без ошибок и получи билет «догнать»!',
    arcade: '🎮 Внутри аркада: набери комбо очков и забери максимум XP!',
    scratch: '✨ Внутри скретч-карта: сотри слой и забери скрытую награду!',
    story: '📖 Вдохновляющая история и свежий инсайт.',
  }
  const hint = kindHints[door.data.kind] ?? 'Загляни внутрь и забери награду!'
  const xpBadge = door.data.xp ? ` · <b>+${door.data.xp} XP</b>` : ''

  const text = isEvening
    ? [
        `⏳ <b>Дверь №${today} закроется через несколько часов!</b>`,
        '',
        `${escapeHtml(door.data.emoji)} <b>«${escapeHtml(door.data.title)}»</b>${xpBadge}`,
        `Не упусти шанс забрать XP и защитить свой стрик без траты заморозки или билета! 🔥`,
      ].join('\n')
    : [
        `🎄 <b>Адвент-календарь: Дверь №${today} открыта!</b>`,
        '',
        `${escapeHtml(door.data.emoji)} <b>«${escapeHtml(door.data.title)}»</b>${xpBadge}`,
        hint,
        '',
        `⚡ <i>Открой дверь сегодня, чтобы забрать максимум XP и не прерывать новогодний стрик!</i>`,
      ].join('\n')

  const markup = {
    inline_keyboard: [
      [{ text: isEvening ? `🚪 Успеть открыть дверь №${today}` : `✨ Открыть дверь №${today}`, web_app: { url: `${s.app_url}/?sp=advent` } }],
    ],
  }

  const nextCursor = users[users.length - 1].id
  const isLastBatch = users.length < PUSH_BATCH

  const leaseUntil = () => Date.now() + 90_000
  let checkpoint: Row = { ...state, lease: crypto.randomUUID(), lease_until: leaseUntil() }
  if (!await compareAndSet(previous, checkpoint)) {
    return json({ ok: true, sent: 0, reason: 'in_progress', day: today, type })
  }

  const send = async () => {
    let sent = Number(state.sent) || 0
    let complete = false
    try {
      for (let index = 0; index < userIds.length; index += 25) {
        const group = userIds.slice(index, index + 25)
        const ids = group.filter(id => !skip.has(id))
        // Reserve at most 25 recipients before calling Telegram. A restart resumes
        // after this group because sendMessage does not provide an idempotency key.
        const next = { ...checkpoint, cursor: group[group.length - 1], sent, lease_until: leaseUntil() }
        if (!await compareAndSet(checkpoint, next)) return
        checkpoint = next
        const responses = await Promise.all(ids.map(id => tg('sendMessage', { chat_id: id, text, parse_mode: 'HTML', reply_markup: markup })))
        sent += responses.filter(response => response.ok).length
        if (ids.length && index + 25 < userIds.length) await new Promise(resolve => setTimeout(resolve, 1000))
      }
      complete = isLastBatch
    } finally {
      const finished = await compareAndSet(checkpoint, {
        ...checkpoint, sent, done: complete, lease: null, lease_until: null, updated_at: new Date().toISOString(),
      })
      if (finished && !isEvening && complete) await setSetting('advent_push_day', today)
    }
  }

  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(send().catch(error => console.error('advent_push delivery failed', error)))
  else await send()

  return json({
    ok: true,
    type,
    day: today,
    queued,
    batch_size: users.length,
    cursor: nextCursor,
    last_batch: isLastBatch,
  })
}

// ---------- Роутер ----------

async function academy(body: Row) {
  const actor = await member(body)
  if (typeof body.action !== 'string') throw new HttpError(400, 'academy_unknown_action')
  try {
    if (['file_upload','file_finalize','file_download','portfolio_list','portfolio_publish','portfolio_revoke'].includes(body.action)) return await handleAcademyFiles(db,{id:actor.id,is_admin:!!actor.is_admin},body.action,body.payload??{})
    return await handleAcademy(db, { id: actor.id, is_admin: !!actor.is_admin }, body.action, body.payload ?? {})
  } catch (error) {
    if (error instanceof AcademyError) throw new HttpError(error.status, error.code)
    throw error
  }
}

const ACADEMY_PUBLIC_LIMIT = 1000
async function academyPublic(req:Request){
  // Do not key anonymous limits on caller-supplied forwarding headers. This fixed key is
  // enforced atomically in PostgreSQL, so changing request headers or scaling isolates cannot bypass it.
  const {data:allowed,error:limitError}=await db.rpc('az_rate_limit',{p_key:'academy_public:global',p_limit:ACADEMY_PUBLIC_LIMIT,p_seconds:60})
  if(limitError)throw new HttpError(503,'academy_unavailable')
  if(allowed!==true)throw new HttpError(429,'academy_rate_limited')
  let body:Row
  try{body=await readJson(req,PUBLIC_BODY_LIMIT)}catch(error){
    // Preserve the public lookup endpoint's existing validation error contract.
    if(error instanceof HttpError&&(error.status===400||error.status===413))throw new HttpError(400,'academy_invalid_payload')
    throw error
  }
  if(!body||Array.isArray(body)||typeof body!=='object'||!body.payload||Array.isArray(body.payload)||typeof body.payload!=='object')throw new HttpError(400,'academy_invalid_payload')
  if(!['certificate_public','portfolio_public'].includes(body.action))throw new HttpError(404,'not_found')
  const value=body.action==='certificate_public'?body.payload?.code:body.payload?.slug
  if(typeof value!=='string'||!/^[A-Za-z0-9_-]{12,120}$/.test(value))throw new HttpError(400,'academy_invalid_payload')
  try{return json(await handleAcademyFiles(db,null,body.action,body.payload??{}))}
  catch(error){if(error instanceof AcademyError)throw new HttpError(error.status,error.code);throw error}
}

async function certifications(body: Row) {
  const row=await member(body)
  try { return await handleCertifications(db,row.id,aliveStreak(row),String(body.action??'catalog'),body) }
  catch(error){if(error instanceof CertificationError)throw new HttpError(error.status,error.message);throw error}
}

const routes: Record<string, (body: Row) => Promise<unknown>> = {
  learning_goal: learningGoal,
  certifications,
  academy,
  boot,
  blog_feed: blogFeed,
  lesson,
  quiz_start: quizStart,
  quiz_answer: quizAnswer,
  complete,
  daily,
  like,
  top,
  track,
  track_locked: trackLocked,
  share_upload: shareUpload,
  share_message: shareMessage,
  course_request: courseRequest,
  course_invoice: courseInvoice,
  admin_courses: adminCourses,
  admin_course_save: adminCourseSave,
  admin_course_delete: adminCourseDelete,
  admin_request: adminRequest,
  admin_grant: adminGrant,
  admin_payments: adminPayments,
  admin_refund: adminRefund,
  admin_list: adminList,
  admin_analytics: adminAnalytics,
  admin_save: adminSave,
  admin_delete: adminDelete,
  admin_announce: adminAnnounce,
  advent,
  advent_door: adventDoor,
  advent_open: adventOpen,
  admin_advent: adminAdvent,
  admin_advent_theme: adminAdventTheme,
  admin_advent_save: adminAdventSave,
  admin_advent_reward_save: adminAdventRewardSave,
  admin_advent_reward_delete: adminAdventRewardDelete,
  admin_advent_draw: adminAdventDraw,
  admin_advent_pulse: adminAdventPulse,
  admin_advent_winners: adminAdventWinners,
  admin_advent_ticket_grant: adminAdventTicketGrant,
  admin_advent_points: adminAdventPoints,
  admin_advent_point_save: adminAdventPointSave,
  admin_advent_point_delete: adminAdventPointDelete,
  admin_advent_doors: adminAdventDoors,
  admin_advent_door_save: adminAdventDoorSave,
  admin_advent_door_delete: adminAdventDoorDelete,
  advent_ticket_invoice: adventTicketInvoice,
  // The browser cashier has its own credential and shift token.
  redeem,
  redeem_login: cashierLogin,
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  const route = new URL(req.url).pathname.split('/').filter(Boolean).pop() ?? ''
  try {
    if (route === 'webhook' && req.method === 'POST') return await webhook(req)
    if (route === 'setup') return await setup(req)
    if (route === 'health' || route === 'api') {
      await rateLimit(db, 'api:health', HEALTH_LIMIT)
      return await health()
    }
    if (route === 'payment_refunds' && req.method === 'POST') {
      const s = await getSettings()
      if (!s.cron_key || !safeEqual(req.headers.get('x-cron-key') ?? '', String(s.cron_key))) return json({ ok: false }, 401)
      return json(await processRefundJobs(db, tg, undefined, charge => markRefunded(charge, true)))
    }
    if (route === 'advent_push' && req.method === 'POST') return await adventPush(req)
    if (route === 'learning_reminders' && req.method === 'POST') return await learningReminders(req)
    if (route === 'academy_public' && req.method === 'POST') return await academyPublic(req)
    // Только собственные ключи: иначе адрес вроде /constructor попадал во встроенные методы объекта.
    const handler = Object.hasOwn(routes, route) ? routes[route] : null
    if (!handler || req.method !== 'POST') return json({ error: 'not_found' }, 404)
    // Signed-in routes are limited per verified Telegram user in verifyInitData. There is
    // no shared pre-login quota: one anonymous flood must not lock everyone out. Requests
    // without a valid signature stop at the HMAC check without touching the database.
    const limit = route === 'share_upload' ? SHARE_BODY_LIMIT : route === 'academy' ? ACADEMY_BODY_LIMIT : CASHIER_ROUTES.has(route) ? PUBLIC_BODY_LIMIT : route === 'track_locked' ? LOCKED_TRACK_BODY_LIMIT : JSON_BODY_LIMIT
    const body = await readJson(req, limit)
    return json(await handler(body))
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.code }, e.status, e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : {})
    console.error(route, e)
    return json({ error: 'server' }, 500)
  }
})
