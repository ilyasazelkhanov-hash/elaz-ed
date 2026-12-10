import { withRequestDeadline, responseJsonOr, RequestTimeoutError } from './request-deadline.ts'
import { ApiError } from './errors'
import { entryCampaign, entryTag, initData, inTelegram, platform, startParam } from './tg'
import { newestPosts } from './discovery'
import type { AdminDoor, AdminPoint, AdventWinner, Api, BlogPage, Boot, Card, ClientEvent } from './types'

const API_URL: string = import.meta.env.VITE_API_URL ?? ''

/** Вне Telegram приложение работает только как демо на локальных данных. */
export const isDemo = !inTelegram && (import.meta.env.DEV || new URLSearchParams(location.search).has('demo'))

export { ApiError }

async function call<T>(route: string, payload: Record<string, unknown> = {}, keepalive = false): Promise<T> {
  let receivedStatus: number | undefined
  try {
    return await withRequestDeadline(async signal => {
      // text/plain avoids a CORS preflight; keepalive supports background tracking.
      const body = route === 'redeem' || route === 'redeem_login'
        ? payload
        : { auth: initData, tz: -new Date().getTimezoneOffset(), ...payload }
      const res = await fetch(`${API_URL}/${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify(body),
        keepalive,
        signal,
      })
      receivedStatus = res.status
      const data = await responseJsonOr(res, null)
      const validBody = data !== null && typeof data === 'object' && !Array.isArray(data)
      if (!res.ok) {
        const fallback = res.status === 401 ? 'bad_auth' : res.status === 403 ? 'forbidden' : 'server'
        throw new ApiError(validBody && typeof data.error === 'string' ? data.error : fallback, res.status)
      }
      if (!validBody) throw new ApiError('server', 502)
      return data as T
    })
  } catch (error) {
    if (error instanceof ApiError) throw error
    // Known denials remain authoritative even when their body cannot be read.
    if (receivedStatus === 401 || receivedStatus === 403) {
      throw new ApiError(receivedStatus === 401 ? 'bad_auth' : 'forbidden', receivedStatus)
    }
    throw new ApiError(error instanceof RequestTimeoutError ? 'timeout' : 'network', 0)
  }
}

/** Old authenticated boot feeds are bounded; only clearly standalone news may enter the selection. */
function isLegacyNewsCard(value: unknown): value is Card {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const card = value as Record<string, unknown>
  return Number.isSafeInteger(card.id) && Number(card.id) > 0 && card.kind === 'lesson' && card.course_id === null &&
    card.published === true && card.news_eligible !== false && typeof card.title === 'string' && typeof card.subtitle === 'string' &&
    typeof card.category === 'string' && typeof card.minutes === 'number' && Number.isFinite(card.minutes) && card.minutes >= 0 &&
    (card.published_at === null || (typeof card.published_at === 'string' && Number.isFinite(Date.parse(card.published_at))))
}

async function blogPage(cursor?: Parameters<Api['blogPage']>[0], section?: Parameters<Api['blogPage']>[1]): Promise<BlogPage> {
  try {
    return await call<BlogPage>('blog_feed', { cursor, order: 'newest', ...(section ? { section } : {}) })
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404 || error.code !== 'not_found') throw error
  }
  // Read fresh data without repeating start/referral attribution from the initial boot.
  const boot = await call<Boot>('boot')
  if (boot?.status === 'locked') throw new ApiError('locked', 403)
  if (boot?.status === 'setup') throw new ApiError('platform_not_ready', 503)
  if (boot?.status !== 'ok' || !Number.isSafeInteger(boot.me?.id) || boot.me.id <= 0 || !Array.isArray(boot.feed)) throw new ApiError('server', 502)
  return { posts: newestPosts(boot.feed.filter(isLegacyNewsCard)), next: null, legacy: true }
}

const httpApi: Api = {
  learningGoal: () => call('learning_goal', { action: 'get' }),
  saveLearningGoal: (input) => call('learning_goal', { action: 'save', settings: input }),
  blogPage,
  certificationCatalog: () => call('certifications', { action:'catalog' }),
  certificationOpen: (id) => call('certifications', { action:'open',id }),
  certificationProgress: (id,status) => call('certifications', { action:'progress',id,status }),
  // sp is the route without the tag and the code; src and k travel separately and only as checked short values.
  boot: (force) => call('boot', { force: !!force, sp: startParam, src: entryTag ?? undefined, k: entryCampaign ?? undefined, platform, theme: document.documentElement.dataset.theme ?? '' }),
  lesson: (id) => call('lesson', { id }),
  quizStart: (id) => call('quiz_start', { id }),
  quizAnswer: (attemptId, index, answer) => call('quiz_answer', { attemptId, index, answer }),
  complete: (id, answers, attemptId) => call('complete', { id, answers, attemptId }),
  daily: () => call('daily'),
  like: (id) => call('like', { id }),
  top: () => call('top'),
  track: async (events) => {
    await call('track', { events }, true)
  },
  shareUpload: async (image, kind) => (await call<{ url: string }>('share_upload', { image, kind })).url,
  shareMessage: async (kind, lessonId) => (await call<{ id: string }>('share_message', { kind, lesson_id: lessonId })).id,
  courseRequest: async (id) => {
    await call('course_request', { id })
  },
  courseInvoice: async (id, expectedStars) => (await call<{ link: string }>('course_invoice', { id, expectedStars })).link,
  adminAnalytics: () => call('admin_analytics'),
  adminCourses: () => call('admin_courses'),
  adminCourseSave: (course) => call('admin_course_save', { course }),
  adminCourseDelete: async (id) => {
    await call('admin_course_delete', { id })
  },
  adminRequest: async (userId, courseId, approve) => {
    await call('admin_request', { user_id: userId, course_id: courseId, approve })
  },
  adminGrant: async (courseId, username) => (await call<{ name: string }>('admin_grant', { course_id: courseId, username })).name,
  adminPayments: (input) => call('admin_payments', input ?? {}),
  adminRefund: async (id) => {
    await call('admin_refund', { id })
  },
  adminList: (input) => call('admin_list', input??{}),
  adminSave: (lesson) => call('admin_save', { lesson }),
  adminDelete: async (id) => {
    await call('admin_delete', { id })
  },
  adminAnnounce: async (id) => {
    return await call<{ queued?: boolean }>('admin_announce', { id })
  },
  advent: (season) => call('advent', season ? { season } : {}),
  adventDoor: (day, season) => call('advent_door', { day, ...(season ? { season } : {}) }),
  adventOpen: (day, input, season) => call('advent_open', { day, ...input, ...(season ? { season } : {}) }),
  adminAdvent: () => call('admin_advent'),
  adminAdventTheme: async (theme) => {
    await call('admin_advent_theme', { theme })
  },
  adventTicketInvoice: async () => (await call<{ link: string }>('advent_ticket_invoice')).link,
  adminAdventSave: async (settings) => {
    await call('admin_advent_save', { settings })
  },
  adminAdventRewardSave: (reward) => call('admin_advent_reward_save', { reward }),
  adminAdventRewardDelete: async (id) => {
    await call('admin_advent_reward_delete', { id })
  },
  adminAdventDraw: async (id) => (await call<{ winners: number }>('admin_advent_draw', { id })).winners,
  adminAdventDoors: async () => (await call<{ doors: AdminDoor[] }>('admin_advent_doors')).doors,
  adminAdventDoorSave: (door) => call('admin_advent_door_save', { door }),
  adminAdventDoorDelete: async (day) => {
    await call('admin_advent_door_delete', { day })
  },
  adminAdventPulse: () => call('admin_advent_pulse'),
  adminAdventWinners: async (rewardId) => (await call<{ winners: AdventWinner[] }>('admin_advent_winners', { reward_id: rewardId ?? 0 })).winners,
  adminAdventTicketGrant: async (username, count) => (await call<{ name: string }>('admin_advent_ticket_grant', { username, count })).name,
  adminAdventPoints: async () => (await call<{ points: AdminPoint[] }>('admin_advent_points')).points,
  adminAdventPointSave: (point) => call('admin_advent_point_save', point),
  adminAdventPointDelete: async (id) => {
    await call('admin_advent_point_delete', { id })
  },
  redeemLogin: (key, pin) => call('redeem_login', { key, pin }),
  redeemCheck: (token, code) => call('redeem', { token, code, check: true }),
  redeem: (token, code) => call('redeem', { token, code }),
}

/**
 * Демо-данные (уроки, адвент, логика мока — ~45 КБ) нужны только вне Telegram.
 * Раньше они лежали в основном бандле у каждого подписчика; теперь грузятся при первом вызове в демо.
 */
const demoApi = Object.fromEntries(
  (Object.keys(httpApi) as (keyof Api)[]).map((key) => [
    key,
    async (...args: unknown[]) => {
      const { mockApi } = await import('./mock')
      return (mockApi[key] as (...a: unknown[]) => unknown)(...args)
    },
  ]),
) as unknown as Api

export const api: Api = isDemo ? demoApi : httpApi

/**
 * Funnel events at the subscription lock. A person without the subscription gets 403 from track,
 * so gate_view, gate_subscribe_click and gate_check use their own route with its own quota.
 * An older Edge answers 404: the events are dropped and the lock screen keeps working.
 */
export async function trackLocked(events: ClientEvent[]): Promise<void> {
  if (isDemo || !inTelegram || !events.length) return
  try {
    await call('track_locked', { events: events.slice(0, 10) }, true)
  } catch {
    // Telemetry never blocks the lock screen.
  }
}

export function errorText(e: unknown) {
  const code = e instanceof ApiError ? e.code : typeof e === 'string' ? e : ''
  switch (code) {
    case 'editorial_invalid': return 'Проверь источники, даты и ответственного за проверку материала'
    case 'course_material_in_news': return 'Этот текст повторяет материал курса. Оставь его в курсе, а для новости подготовь отдельную публикацию'
    case 'bad_news_eligibility': return 'Проверь настройку показа публикации в новостях'
    case 'streak_required': return 'Нужен активный стрик от 10 дней. Подаренные курсы доступны отдельно'
    case 'complete_first': return 'Сначала отметь, что курс пройден'
    case 'platform_not_ready':
      return 'Клуб обновляется. Попробуй открыть приложение немного позже'
    case 'timeout':
      return 'Сервер не ответил вовремя. Обнови данные, чтобы проверить результат действия'
    case 'network':
      return 'Нет связи. Проверь интернет'
    case 'rate_limited':
      return 'Слишком много действий. Подожди минуту и попробуй ещё раз'
    case 'rate_limit_unavailable':
      return 'Сервис временно недоступен. Попробуй немного позже'
    case 'membership_unavailable':
      return 'Проверка подписки в Telegram временно недоступна. Попробуй немного позже'
    case 'invalid_json':
      return 'Не получилось отправить запрос. Открой приложение заново'
    case 'request_too_large':
      return 'Слишком много данных в запросе. Сократи текст или уменьши размер изображения'
    case 'locked':
      return 'Подписка на канал не найдена'
    case 'expired':
    case 'bad_auth':
      return 'Сессия устарела. Открой приложение заново'
    case 'title_required':
      return 'Нужен заголовок'
    case 'not_published':
      return 'Сначала опубликуй урок'
    case 'news_only':
      return 'В группу отправляются только новости. Уроки остаются в курсах'
    case 'miniapp_only':
      return 'Эта новость отмечена «только в приложении» и в канал не отправляется'
    case 'lesson_delete_disabled':
      return 'Сними материал с публикации в редакторе. Его результаты сохранятся'
    case 'course_delete_disabled':
      return 'Удаление курса отключено. Сохрани его как черновик: уроки, покупки и доступы сохранятся'
    case 'course_locked':
      return 'Урок откроется вместе с курсом'
    case 'user_not_found':
      return 'Не нашёл такого @username. Человек должен хотя бы раз открыть приложение'
    case 'not_for_sale':
      return 'Этот курс не продаётся за звёзды'
    case 'bad_pin_format':
      return 'PIN должен содержать от 6 до 8 цифр'
    case 'point_used':
      return 'На этой точке уже гасили коды - удалить нельзя, можно сменить PIN'
    case 'stock_required':
      return 'У розыгрыша и случайного приза нужен лимит - сколько штук всего'
    case 'bad_window':
      return 'День «до» не может быть раньше дня «с»'
    case 'already_drawn':
      return 'Розыгрыш уже прошёл'
    case 'quiz_required':
      return 'Нужно пройти квиз: ответь на все вопросы'
    case 'quiz_answer_locked':
    case 'quiz_answers_mismatch':
      return 'Ответ уже сохранён. Открой урок заново, чтобы продолжить'
    case 'quiz_sequence':
      return 'Сначала ответь на предыдущий вопрос'
    case 'quiz_answer_invalid':
      return 'Не получилось отправить ответ. Открой урок заново'
    case 'quiz_not_found':
      return 'Попытка не найдена. Открой квиз заново'
    case 'prize_required':
      return 'Напиши, что под защитным слоем'
    case 'door_opened':
      return 'Эту дверь уже открывали - удалить нельзя, можно только поправить'
    case 'bad_day':
      return 'Номер дня - от 1 до 60'
    case 'need_ticket':
      return 'Нужен билет, чтобы догнать эту дверь'
    case 'reward_payload':
      return 'Проверь содержимое приза: текст, ссылку, урок или курс'
    case 'reward_issued':
      return 'Этот приз уже выдавали - удалить нельзя. Поставь лимит 0'
    case 'bad_date':
      return 'Дата старта - в формате ГГГГ-ММ-ДД'
    case 'paid_only':
      return 'Этот курс открывается за звёзды'
    case 'course_quote_changed':
      return 'Цена изменилась. Обнови каталог перед оплатой.'
    case 'already_open':
      return 'Курс уже открыт. Обнови приложение'
    case 'refund_pending':
      return 'Возврат принят в обработку. Повторно отправлять его не нужно. Обнови статус покупки позже'
    case 'bad_image':
    case 'upload':
      return 'Картинка не загрузилась. Попробуй ещё раз'
    case 'telegram':
      return 'Telegram не принял сообщение. Проверь права бота в канале'
    case 'door_locked':
      return 'Эта дверь ещё закрыта'
    case 'advent_closed':
      return 'Календарь закончился'
    case 'advent_off':
      return 'Календарь сейчас выключен'
    case 'cashier_invalid':
      return 'Проверь ключ кассы'
    case 'cashier_session_expired':
      return 'Смена закончилась. Войди в кассу снова'
    case 'bad_pin':
      return 'Неверный PIN точки'
    case 'pin_locked':
      return 'Слишком много попыток. Подожди 15 минут'
    case 'code_not_found':
      return 'Такого кода нет. Проверь буквы и цифры'
    case 'code_used':
      return 'Код уже погашен'
    case 'point_not_found':
      return 'Точка не найдена'
    default:
      return 'Что-то сломалось. Попробуй ещё раз'
  }
}
