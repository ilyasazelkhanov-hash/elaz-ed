// Проверка серверной функции без сети: поддельные база и Telegram, настоящая подпись initData.
// Запуск: npm run test:api
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { registerHooks } from 'node:module'
import { resolve } from 'node:path'
import { test as nodeTest } from 'node:test'
import { pathToFileURL } from 'node:url'
import { reset, state } from './fake-supabase.mjs'
import { learningLocalParts } from '../../supabase/functions/api/learning-reminders.ts'

const TOKEN = 'test-token'
let setupSecret
let paymentMonitorEnabled = false
const SUPABASE_URL = 'https://test-project.supabase.co'
const CHANNEL = -1001
const ADMIN = 1
const BUYER = 2
const OTHER = 3

// --- Окружение Deno и подмена библиотек ---
globalThis.Deno = {
  env: { get: (k) => ({ BOT_TOKEN: TOKEN, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'test', SETUP_SECRET: setupSecret, COURSE_PAYMENT_MONITOR_ENABLED: paymentMonitorEnabled ? 'true' : undefined })[k] },
  serve: (handler) => {
    globalThis.__handler = handler
  },
}
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('npm:@supabase/supabase-js')) return { url: new URL('./fake-supabase.mjs', import.meta.url).href, shortCircuit: true }
    return next(specifier, context)
  },
})

// --- Поддельный Telegram: записываем вызовы, отвечаем заготовками ---
const calls = []
let replies = {}
globalThis.fetch = async (url, init) => {
  const method = String(url).split('/').pop()
  const payload = JSON.parse(init?.body ?? '{}')
  calls.push({ method, payload })
  const reply = replies[method]
  const result = typeof reply === 'function' ? reply(payload) : reply
  return new Response(JSON.stringify(result ?? { ok: true, result: defaults(method) }))
}
function defaults(method) {
  if (method === 'getChatMember') return { status: 'member' }
  if (method === 'createInvoiceLink') return 'https://t.me/$invoice-test'
  if (method === 'getMe') return { id: 100000001, username: 'test_bot', has_main_web_app: false }
  return true
}
const sent = (method) => calls.filter((c) => c.method === method)

// API_FILE позволяет прогнать те же проверки на другой версии функции.
await import(process.env.API_FILE ? pathToFileURL(resolve(process.env.API_FILE)).href : '../../supabase/functions/api/index.ts')
const handler = globalThis.__handler

// --- Помощники ---
const hmac = (key, msg) => createHmac('sha256', key).update(msg).digest()
function initData(user, { age = 0, tamper = false } = {}) {
  const params = new URLSearchParams({ user: JSON.stringify(user), auth_date: String(Math.floor(Date.now() / 1000) - age) })
  const check = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n')
  const hash = hmac(hmac('WebAppData', TOKEN), check).toString('hex')
  if (tamper) params.set('user', JSON.stringify({ ...user, id: user.id + 1 }))
  params.set('hash', hash)
  return params.toString()
}
const person = (id, username) => ({ id, first_name: `User${id}`, username })
const AUTH = { [ADMIN]: initData(person(ADMIN, 'boss')), [BUYER]: initData(person(BUYER, 'ivan_p')), [OTHER]: initData(person(OTHER, 'ivanxp')) }

async function call(route, body = {}, as) {
  const res = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/${route}`, { method: 'POST', body: JSON.stringify({ ...(as ? { auth: AUTH[as] } : {}), ...body }) }))
  return { status: res.status, body: await res.json() }
}
const webhookSecret = hmac('elaz-ed-webhook', TOKEN).toString('hex').slice(0, 48)
async function hook(update, secret = webhookSecret) {
  const res = await handler(
    new Request(`${SUPABASE_URL}/functions/v1/api/webhook`, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secret }, body: JSON.stringify(update) }),
  )
  return res.status
}
const paidUpdate = (userId, courseId, charge, stars = 500) => ({
  message: { chat: { id: userId, type: 'private' }, from: { id: userId }, successful_payment: { currency: 'XTR', total_amount: stars, invoice_payload: `course:${courseId}:${userId}`, telegram_payment_charge_id: charge } },
})
const access = (userId, courseId) => state.tables.course_access.filter((a) => a.user_id === userId && a.course_id === courseId)

function seed() {
  reset({
    settings: [
      { key: 'channel', value: { id: CHANNEL, title: 'Канал' } },
      { key: 'admins', value: { boss: ADMIN, unassigned: null } },
      { key: 'bot', value: { username: 'test_bot' } },
      { key: 'app_url', value: 'https://app.example' },
      // Устаревший адрес из старого проекта: вебхук на него ставиться не должен.
      { key: 'api_url', value: 'https://old-project.supabase.co/functions/v1/api' },
    ],
    users: [],
    courses: [
      { id: 1, title: 'Платный курс', subtitle: 'Двадцать уроков', price_stars: 500, invite_unlock: 0, published: true, position: 0 },
      { id: 2, title: 'Курс по заявке', subtitle: '', price_stars: 0, invite_unlock: 0, published: true, position: 1 },
    ],
    lessons: [
      { id: 10, kind: 'lesson', title: 'Закрытый урок', course_id: 1, free_preview: false, published: true, xp: 50, quiz: [] },
      { id: 11, kind: 'lesson', title: 'Пробный урок', course_id: 1, free_preview: true, published: true, xp: 50, quiz: [] },
    ],
    course_access: [],
    access_requests: [],
    payments: [],
    events: [],
    progress: [],
    likes: [],
  })
  calls.length = 0
  replies = {}
}
// Все трое открыли приложение: появились в базе, админ привязался по @username.
async function everyoneBoots() {
  for (const id of [ADMIN, BUYER, OTHER]) assert.equal((await call('boot', {}, id)).body.status, 'ok')
  calls.length = 0
}

const tests = []
const test = (name, fn) => tests.push({ name, fn })

// ---------- Вход и роутер ----------

test('birthday sale opens only scoped lessons, retains progress and honors exact viewer quote', async () => {
  await everyoneBoots()
  const times = { server_now: '2031-01-06T00:00:00Z', next_at: '2031-01-08T13:00:00Z' }
  state.tables.test_birthday_offers = [{user_id:BUYER,course_id:1,stars:500,free_now:true,...times}]
  const active = await call('boot', {}, BUYER)
  const offer = active.body.courses.find(c=>c.id===1)
  assert.equal(offer.access,true)
  assert.deepEqual(offer.birthday_offer,{temporary:true,...times})
  assert.equal((await call('lesson',{id:10},BUYER)).status,200)
  assert.equal((await call('complete',{id:10,answers:[]},BUYER)).status,200)
  assert.deepEqual(await call('course_invoice',{id:1,expectedStars:500},BUYER),{status:409,body:{error:'already_open'}})
  assert.equal(sent('createInvoiceLink').length,0)
  assert.equal(access(BUYER,1).length,0)

  state.tables.test_birthday_offers=[{user_id:BUYER,course_id:1,stars:145,discount_percent:71,free_now:false,...times}]
  const ended=await call('boot',{},BUYER)
  const after=ended.body.courses.find(c=>c.id===1)
  assert.equal(after.access,false)
  assert.equal(after.done,1)
  assert.equal(after.price_stars,145)
  assert.equal(after.birthday_offer.regular_stars,500)
  assert.equal((await call('lesson',{id:10},BUYER)).status,403)
  assert.equal((await call('lesson',{id:11},BUYER)).status,200)
  assert.deepEqual(await call('course_invoice',{id:1,expectedStars:500},BUYER),{status:409,body:{error:'course_quote_changed'}})
  assert.equal(sent('createInvoiceLink').length,0)
  assert.equal((await call('course_invoice',{id:1,expectedStars:145},BUYER)).status,200)
  assert.equal(sent('createInvoiceLink')[0].payload.prices[0].amount,145)
  assert.equal((await call('boot',{},OTHER)).body.courses.find(c=>c.id===1).price_stars,500)
})

test('без подписи Telegram запрос не проходит', async () => {
  assert.deepEqual(await call('boot'), { status: 401, body: { error: 'no_auth' } })
})

test('подделанные данные пользователя отклоняются', async () => {
  const res = await call('boot', { auth: initData(person(BUYER, 'ivan_p'), { tamper: true }) })
  assert.deepEqual(res, { status: 401, body: { error: 'bad_auth' } })
})

test('подпись старше двух суток не принимается', async () => {
  const res = await call('boot', { auth: initData(person(BUYER, 'ivan_p'), { age: 49 * 3600 }) })
  assert.deepEqual(res, { status: 401, body: { error: 'expired' } })
})

test('встроенные методы объекта не считаются адресами API', async () => {
  for (const route of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
    assert.deepEqual(await call(route, { probe: 1 }), { status: 404, body: { error: 'not_found' } }, route)
  }
})

test('цель недели хранится только у авторизованного пользователя и принимает IANA-часовой пояс', async () => {
  assert.deepEqual(await call('learning_goal', { action: 'get' }), { status: 401, body: { error: 'no_auth' } })
  await everyoneBoots()
  const saved = await call('learning_goal', { action: 'save', settings: { enabled: true, goal: 5, day: 2, hour: 19, timezone: 'Asia/Almaty' } }, BUYER)
  assert.equal(saved.status, 200)
  assert.deepEqual([saved.body.enabled, saved.body.goal, saved.body.day, saved.body.hour, saved.body.timezone], [true, 5, 2, 19, 'Asia/Almaty'])
  assert.equal(state.tables.users.find((u) => u.id === BUYER).learning_reminders, true)
  assert.deepEqual(await call('learning_goal', { action: 'save', settings: { enabled: true, timezone: 'Not/A_Real_Zone' } }, BUYER), { status: 400, body: { error: 'bad_timezone' } })
})

test('рассылка недельных напоминаний закрыта без cron-секрета', async () => {
  const res = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/learning_reminders`, { method: 'POST', body: '{}' }))
  assert.equal(res.status, 401)
})

test('недельное напоминание учитывает выполненную цель и не отправляется повторно', async () => {
  state.tables.settings.push({ key: 'cron_key', value: 'secret-cron' })
  await everyoneBoots()
  await handler(new Request(`${SUPABASE_URL}/functions/v1/api/advent_push`, { method: 'POST' }))
  const now = new Date()
  const timezone = ['UTC', 'Etc/GMT+12', 'Etc/GMT-12'].find(zone => { const hour = learningLocalParts(zone, now).hour; return hour >= 8 && hour <= 21 })
  const parts = learningLocalParts(timezone, now)
  Object.assign(state.tables.users.find(u => u.id === BUYER), { learning_reminders: true, subscribed: true, learning_goal: 1, learning_reminder_day: parts.day, learning_reminder_hour: 8, learning_timezone: timezone })
  state.tables.progress.push({ user_id: BUYER, lesson_id: 11, completed_at: now.toISOString() })
  const run = () => handler(new Request(`${SUPABASE_URL}/functions/v1/api/learning_reminders`, { method: 'POST', headers: { 'x-cron-key': 'secret-cron' } }))
  calls.length = 0
  assert.equal((await run()).status, 200)
  assert.equal(sent('sendMessage').length, 0)
  const user = state.tables.users.find(u => u.id === BUYER)
  user.learning_reminder_week = null
  state.tables.progress = []
  assert.equal((await run()).status, 200)
  assert.equal(sent('sendMessage').length, 1)
  assert.match(sent('sendMessage')[0].payload.text, /0 из 1/)
  assert.equal((await run()).status, 200)
  assert.equal(sent('sendMessage').length, 1)
})

test('weekly reminders do not skip the second page when a first-page user is disabled', async () => {
  state.tables.settings.push({ key: 'cron_key', value: 'secret-cron' })
  await handler(new Request(`${SUPABASE_URL}/functions/v1/api/advent_push`, { method: 'POST' }))
  const now = new Date()
  const timezone = ['UTC', 'Etc/GMT+12', 'Etc/GMT-12'].find(zone => { const hour = learningLocalParts(zone, now).hour; return hour >= 8 && hour <= 21 })
  const { day } = learningLocalParts(timezone, now)
  const users = Array.from({ length: 501 }, (_, index) => ({ id: index + 10, subscribed: true, learning_reminders: true, learning_timezone: timezone,
    learning_reminder_day: index === 0 || index === 500 ? day : (day + 1) % 7, learning_reminder_hour: 8 }))
  state.tables.users.push(...users)
  // A publicly accessible lesson in buildFeed; no access or provider data needed.
  state.tables.lessons.push({ id: 12, kind: 'lesson', title: 'Тестовый открытый урок', course_id: null, published: true, xp: 0 })
  replies.sendMessage = payload => payload.chat_id === 10 ? { ok: false, error_code: 403 } : { ok: true, result: true }
  const res = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/learning_reminders`, { method: 'POST', headers: { 'x-cron-key': 'secret-cron' } }))
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { ok: true, sent: 1, disabled: 1 })
  assert.deepEqual(sent('sendMessage').map(call => call.payload.chat_id), [10, 510])
  assert.equal(state.tables.users.find(user => user.id === 10).learning_reminders, false)
})

test('админские адреса закрыты для обычного подписчика', async () => {
  await everyoneBoots()
  for (const route of ['admin_list', 'admin_courses', 'admin_payments', 'admin_refund', 'admin_save', 'admin_delete', 'admin_course_save', 'admin_course_delete', 'admin_grant', 'admin_request', 'admin_analytics', 'admin_announce', 'admin_advent_theme', 'admin_advent_save', 'admin_advent_reward_save', 'admin_advent_reward_delete', 'admin_advent_pulse', 'admin_advent_winners', 'admin_advent_ticket_grant', 'admin_advent_points', 'admin_advent_point_save', 'admin_advent_point_delete']) {
    assert.deepEqual(await call(route, { id: 1 }, BUYER), { status: 403, body: { error: 'forbidden' } }, route)
  }
  assert.equal(state.tables.courses.length, 2)
})

test('человек без подписки на канал получает отказ', async () => {
  await everyoneBoots()
  state.tables.users.find((u) => u.id === BUYER).subscribed = false
  replies.getChatMember = { ok: true, result: { status: 'left' } }
  assert.deepEqual(await call('lesson', { id: 11 }, BUYER), { status: 403, body: { error: 'locked' } })
})

// ---------- Закрытые уроки ----------

test('урок платного курса закрыт без доступа, пробный — открыт', async () => {
  await everyoneBoots()
  assert.deepEqual(await call('lesson', { id: 10 }, BUYER), { status: 403, body: { error: 'course_locked' } })
  assert.deepEqual(await call('complete', { id: 10, answers: [] }, BUYER), { status: 403, body: { error: 'course_locked' } })
  assert.equal((await call('lesson', { id: 11 }, BUYER)).status, 200)
})

test('second distinct course charge queues automatic refund and preserves original access',async()=>{
 await everyoneBoots()
 await hook(paidUpdate(BUYER,1,'original'))
 replies.refundStarPayment={ok:false,description:'temporary failure'}
 await hook(paidUpdate(BUYER,1,'extra'))
 assert.equal(access(BUYER,1).length,1)
 assert.equal(state.tables.payments.find(p=>p.charge_id==='extra').refund_pending,true)
 assert.equal(state.tables.payment_refund_jobs.length,1)
 await hook(paidUpdate(BUYER,1,'extra'))
 assert.equal(state.tables.payment_refund_jobs.length,1)
})

test('payment refund worker requires external cron secret',async()=>{
 const res=await handler(new Request(SUPABASE_URL+'/functions/v1/api/payment_refunds',{method:'POST'}))
 assert.equal(res.status,401)
})

// ---------- Счёт и проверка перед оплатой ----------

test('счёт выставляется по цене из базы, а не из запроса', async () => {
  await everyoneBoots()
  const res = await call('course_invoice', { id: 1, price_stars: 1, amount: 1 }, BUYER)
  assert.equal(res.status, 200)
  const [invoice] = sent('createInvoiceLink')
  assert.equal(invoice.payload.currency, 'XTR')
  assert.deepEqual(invoice.payload.prices, [{ label: 'Доступ к курсу', amount: 500 }])
  assert.match(invoice.payload.payload, /^purchase:[a-f0-9-]{36}$/)
  assert.deepEqual(await call('course_invoice', { id: 1 }, BUYER),res)
  assert.equal(sent('createInvoiceLink').length,1)
})

test('курс без цены не продаётся', async () => {
  await everyoneBoots()
  assert.deepEqual(await call('course_invoice', { id: 2 }, BUYER), { status: 400, body: { error: 'not_for_sale' } })
})

test('за уже открытый курс счёт не выставляется', async () => {
  await everyoneBoots()
  state.tables.course_access.push({ user_id: BUYER, course_id: 1, source: 'admin', manual_source: 'admin' })
  assert.deepEqual(await call('course_invoice', { id: 1 }, BUYER), { status: 400, body: { error: 'already_open' } })
})

test('вебхук без секрета Telegram отклоняется', async () => {
  assert.equal(await hook(paidUpdate(BUYER, 1, 'ch-1'), 'wrong'), 401)
  assert.equal(state.tables.course_access.length, 0)
})

test('проверка перед оплатой: верный счёт проходит', async () => {
  await everyoneBoots()
  await hook({ pre_checkout_query: { id: 'q1', from: { id: BUYER }, currency: 'XTR', total_amount: 500, invoice_payload: `course:1:${BUYER}` } })
  assert.equal(sent('answerPreCheckoutQuery')[0].payload.ok, true)
})

test('проверка перед оплатой: чужая сумма, чужой счёт и чужая валюта не проходят', async () => {
  await everyoneBoots()
  const bad = [
    { total_amount: 1, invoice_payload: `course:1:${BUYER}`, currency: 'XTR' },
    { total_amount: 500, invoice_payload: `course:1:${OTHER}`, currency: 'XTR' },
    { total_amount: 500, invoice_payload: `course:1:${BUYER}`, currency: 'USD' },
    { total_amount: 0, invoice_payload: `course:2:${BUYER}`, currency: 'XTR' },
    { total_amount: 500, invoice_payload: 'course:1:2;drop', currency: 'XTR' },
  ]
  for (const [i, q] of bad.entries()) await hook({ pre_checkout_query: { id: `q${i}`, from: { id: BUYER }, ...q } })
  assert.deepEqual(sent('answerPreCheckoutQuery').map((c) => c.payload.ok), [false, false, false, false, false])
})

test('проверка перед оплатой: второй раз за открытый курс не берём', async () => {
  await everyoneBoots()
  state.tables.course_access.push({ user_id: BUYER, course_id: 1, source: 'stars' })
  await hook({ pre_checkout_query: { id: 'q1', from: { id: BUYER }, currency: 'XTR', total_amount: 500, invoice_payload: `course:1:${BUYER}` } })
  const [answer] = sent('answerPreCheckoutQuery')
  assert.equal(answer.payload.ok, false)
  assert.match(answer.payload.error_message, /уже открыт/)
})

// ---------- Оплата ----------

test('оплата открывает курс, пишется в журнал и приходит сообщение', async () => {
  await everyoneBoots()
  assert.equal(await hook(paidUpdate(BUYER, 1, 'ch-1')), 200)
  assert.deepEqual(access(BUYER, 1).map((a) => a.source), ['stars'])
  assert.deepEqual(state.tables.payments.map((p) => [p.user_id, p.course_id, p.stars, p.charge_id]), [[BUYER, 1, 500, 'ch-1']])
  assert.equal(sent('sendMessage').length, 1)
  assert.equal((await call('lesson', { id: 10 }, BUYER)).status, 200)
})

test('повторное уведомление об оплате ничего не дублирует', async () => {
  await everyoneBoots()
  await hook(paidUpdate(BUYER, 1, 'ch-1'))
  assert.equal(await hook(paidUpdate(BUYER, 1, 'ch-1')), 200)
  assert.equal(state.tables.payments.length, 1)
  assert.equal(access(BUYER, 1).length, 1)
  assert.equal(sent('sendMessage').length, 1)
})

test('оплата с чужим счётом доступ не выдаёт', async () => {
  await everyoneBoots()
  const update = paidUpdate(BUYER, 1, 'ch-1')
  update.message.from.id = OTHER
  await hook(update)
  assert.equal(state.tables.course_access.length, 0)
  assert.equal(state.tables.payments.length, 0)
})

test('сбой записи оплаты откатывает транзакцию, повторная доставка выдаёт доступ', async () => {
  await everyoneBoots()
  state.failNext = { table: 'payments', op: 'insert' }
  assert.equal(await hook(paidUpdate(BUYER, 1, 'ch-1')), 500)
  assert.equal(access(BUYER, 1).length, 0)
  assert.equal(state.tables.payments.length, 0)
  assert.equal(await hook(paidUpdate(BUYER, 1, 'ch-1')), 200)
  assert.equal(state.tables.payments.length, 1)
  assert.equal(sent('sendMessage').length, 1)
})

test('сбой базы при выдаче доступа: Telegram пришлёт уведомление ещё раз', async () => {
  await everyoneBoots()
  state.failNext = { table: 'course_access', op: 'upsert' }
  assert.equal(await hook(paidUpdate(BUYER, 1, 'ch-1')), 500)
  assert.equal(await hook(paidUpdate(BUYER, 1, 'ch-1')), 200)
  assert.equal(access(BUYER, 1).length, 1)
  assert.equal(state.tables.payments.length, 1)
})

// ---------- Возврат ----------

test('возврат из админки: Telegram возвращает звёзды, доступ закрывается', async () => {
  await everyoneBoots()
  await hook(paidUpdate(BUYER, 1, 'ch-1'))
  calls.length = 0
  const list = await call('admin_payments', {}, ADMIN)
  assert.deepEqual(list.body.payments.map((p) => [p.username, p.course, p.stars, p.refunded]), [['ivan_p', 'Платный курс', 500, false]])
  assert.deepEqual(await call('admin_refund', { id: list.body.payments[0].id }, ADMIN), { status: 200, body: { ok: true } })
  assert.deepEqual(sent('refundStarPayment')[0].payload, { user_id: BUYER, telegram_payment_charge_id: 'ch-1' })
  assert.equal(access(BUYER, 1).length, 0)
  assert.ok(state.tables.payments[0].refunded_at)
  assert.deepEqual(await call('lesson', { id: 10 }, BUYER), { status: 403, body: { error: 'course_locked' } })
  // Повторный возврат звёзды второй раз не трогает.
  await call('admin_refund', { id: list.body.payments[0].id }, ADMIN)
  assert.equal(sent('refundStarPayment').length, 1)
})

test('если Telegram отказал в возврате, доступ остаётся', async () => {
  await everyoneBoots()
  await hook(paidUpdate(BUYER, 1, 'ch-1'))
  replies.refundStarPayment = { ok: false, description: 'Bad Request: CHARGE_NOT_FOUND' }
  assert.deepEqual(await call('admin_refund', { id: state.tables.payments[0].id }, ADMIN), { status: 503, body: { error: 'refund_pending' } })
  assert.equal(state.tables.payments[0].refund_pending, true)
  assert.equal(access(BUYER, 1).length, 1)
  assert.equal(state.tables.payments[0].refunded_at, null)
})

test('возврат, пришедший от Telegram, закрывает доступ', async () => {
  await everyoneBoots()
  await hook(paidUpdate(BUYER, 1, 'ch-1'))
  await hook({ message: { chat: { id: BUYER, type: 'private' }, from: { id: BUYER }, refunded_payment: { currency: 'XTR', total_amount: 500, invoice_payload: `course:1:${BUYER}`, telegram_payment_charge_id: 'ch-1' } } })
  assert.equal(access(BUYER, 1).length, 0)
  assert.ok(state.tables.payments[0].refunded_at)
})

test('возврат не отнимает доступ, выданный автором вручную', async () => {
  await everyoneBoots()
  state.tables.course_access.push({ user_id: BUYER, course_id: 1, source: 'admin', manual_source: 'admin' })
  state.tables.payments.push({ id: 1, user_id: BUYER, course_id: 1, stars: 500, charge_id: 'ch-1', refunded_at: null })
  await call('admin_refund', { id: 1 }, ADMIN)
  assert.deepEqual(access(BUYER, 1).map((a) => a.source), ['admin'])
})

test('повторное уведомление об оплате после возврата не открывает курс снова', async () => {
  await everyoneBoots()
  await hook(paidUpdate(BUYER, 1, 'ch-1'))
  await call('admin_refund', { id: state.tables.payments[0].id }, ADMIN)
  assert.equal(await hook(paidUpdate(BUYER, 1, 'ch-1')), 200)
  assert.equal(access(BUYER, 1).length, 0)
  assert.equal(state.tables.payments.length, 1)
})

test('сбой записи после возврата исправляется durable worker без повторного запроса администратора', async () => {
  await everyoneBoots()
  await hook(paidUpdate(BUYER, 1, 'ch-1'))
  const id = state.tables.payments[0].id
  replies.refundStarPayment = () => sent('refundStarPayment').length > 1 ? { ok: false, description: 'Bad Request: ALREADY_REFUNDED' } : { ok: true }
  state.failNext = { table: 'course_access', op: 'delete' }
  assert.equal((await call('admin_refund', { id }, ADMIN)).status, 503)
  assert.equal(access(BUYER, 1).length, 1)
  assert.equal(state.tables.payment_refund_jobs.length, 1)
  assert.equal(state.tables.payment_refund_jobs[0].completed_at, undefined)
  state.tables.payment_refund_jobs[0].lease_until = new Date(Date.now() - 1).toISOString()
  const { processRefundJobs } = await import('../../supabase/functions/api/payments.ts')
  const { createClient } = await import('./fake-supabase.mjs')
  const done = await processRefundJobs(createClient(), async (method, payload) => (await fetch('https://fake/' + method, { body: JSON.stringify(payload) })).json())
  assert.equal(done.completed, 1)
  assert.equal(access(BUYER, 1).length, 0)
  assert.equal(sent('refundStarPayment').length, 2)
})

test('сбой записи возврата вызывает повторную доставку вебхука', async () => {
  await everyoneBoots()
  await hook(paidUpdate(BUYER, 1, 'ch-1'))
  const update = { message: { refunded_payment: { telegram_payment_charge_id: 'ch-1' } } }
  state.failNext = { table: 'payments', op: 'update' }
  assert.equal(await hook(update), 500)
  assert.equal(await hook(update), 200)
  assert.equal(access(BUYER, 1).length, 0)
  assert.ok(state.tables.payments[0].refunded_at)
})

test('manual refund never contacts Telegram if durable enqueue fails', async () => {
  await everyoneBoots()
  await hook(paidUpdate(BUYER, 1, 'enqueue-failure'))
  state.failNext = { rpc: 'queue_payment_refund' }
  assert.equal((await call('admin_refund', { id: state.tables.payments[0].id }, ADMIN)).status, 500)
  assert.equal(sent('refundStarPayment').length, 0)
  assert.equal(access(BUYER, 1).length, 1)
})

test('pre-checkout retries unsuccessful Telegram acknowledgements and DB failures', async () => {
  await everyoneBoots()
  const update = { pre_checkout_query: { id: 'ack-failure', from: { id: BUYER }, currency: 'XTR', invoice_payload: `course:1:${BUYER}`, total_amount: 500 } }
  replies.answerPreCheckoutQuery = { ok: false, error_code: 500, description: 'temporary' }
  assert.equal(await hook(update), 500)
  replies.answerPreCheckoutQuery = { ok: true, result: true }
  assert.equal(await hook(update), 200)
  state.failNext = { rpc: 'check_course_checkout' }
  assert.equal(await hook(update), 500)
})

test('Advent save and theme reject failed persistence', async () => {
  await everyoneBoots()
  state.tables.settings.push({ key: 'advent', value: { enabled: true, title: 'Before' } })
  for (const [route, body] of [['admin_advent_save', { settings: { enabled: false } }], ['admin_advent_theme', { theme: 'halloween' }]]) {
    state.failNext = { table: 'settings', op: 'upsert' }
    const result = await call(route, body, ADMIN)
    assert.equal(result.status, 500, route)
    assert.equal(state.tables.settings.find(s => s.key === 'advent').value.enabled, true)
  }
})

// ---------- Заявки и ручной доступ ----------

test('на платный курс бесплатная заявка не принимается', async () => {
  await everyoneBoots()
  assert.deepEqual(await call('course_request', { id: 1 }, BUYER), { status: 400, body: { error: 'paid_only' } })
  assert.equal(state.tables.access_requests.length, 0)
  assert.equal(sent('sendMessage').length, 0)
})

test('повторная заявка не заваливает админа сообщениями', async () => {
  await everyoneBoots()
  await call('course_request', { id: 2 }, BUYER)
  await call('course_request', { id: 2 }, BUYER)
  await call('course_request', { id: 2 }, BUYER)
  assert.equal(sent('sendMessage').length, 1)
  // После отказа попросить ещё раз можно.
  await call('admin_request', { course_id: 2, user_id: BUYER, approve: false }, ADMIN)
  await call('course_request', { id: 2 }, BUYER)
  assert.equal(sent('sendMessage').length, 2)
})

test('кнопку «Открыть доступ» в чате может нажать только админ', async () => {
  await everyoneBoots()
  await hook({ callback_query: { id: 'c1', from: { id: OTHER }, data: `req:a:1:${OTHER}` } })
  assert.equal(state.tables.course_access.length, 0)
  await hook({ callback_query: { id: 'c2', from: { id: ADMIN }, data: `req:a:1:${OTHER}` } })
  assert.equal(access(OTHER, 1).length, 1)
})

test('доступ по @username с подчёркиванием выдаётся именно этому человеку', async () => {
  await everyoneBoots()
  assert.deepEqual(await call('admin_grant', { course_id: 1, username: '@ivan_p' }, ADMIN), { status: 200, body: { name: `User${BUYER}` } })
  assert.equal(access(BUYER, 1).length, 1)
  assert.equal(access(OTHER, 1).length, 0)
  assert.deepEqual(await call('admin_grant', { course_id: 1, username: '%' }, ADMIN), { status: 404, body: { error: 'user_not_found' } })
})

// ---------- Адвент ----------

test('оформление календаря меняет только админ и только на известную тему', async () => {
  await everyoneBoots()
  state.tables.settings.push({ key: 'advent', value: { enabled: false, start: '2026-12-08', days: 24 } })
  assert.deepEqual(await call('admin_advent_theme', { theme: 'halloween' }, BUYER), { status: 403, body: { error: 'forbidden' } })
  assert.deepEqual(await call('admin_advent_theme', { theme: '<script>' }, ADMIN), { status: 400, body: { error: 'bad_theme' } })
  assert.deepEqual(await call('admin_advent_theme', { theme: 'newyear' }, ADMIN), { status: 200, body: { ok: true } })
  const advent = state.tables.settings.find((s) => s.key === 'advent').value
  assert.equal(advent.theme, 'newyear')
  // Остальные настройки адвента не потерялись.
  assert.equal(advent.start, '2026-12-08')
  assert.equal(advent.enabled, false)
})

// ---------- Адвент: билеты «догнать» и призы ----------

const DAY = 86_400_000
// Сегодня — пятый день кампании по поясу календаря (UTC+5).
const campaignStart = () => new Date(Date.now() + 300 * 60_000 - 4 * DAY).toISOString().slice(0, 10)
// Функция кэширует настройки на 15 секунд — сдвигаем часы, чтобы она перечитала их после правки.
const realNow = Date.now
let skew = 0
Date.now = () => realNow() + skew
function adventOn(extra = {}) {
  skew += 20_000
  state.tables.settings.push({ key: 'advent', value: { enabled: true, start: campaignStart(), days: 10, tz: 300, grace: 3, catchup: { methods: ['quiz', 'invite', 'story', 'stars'], stars: 50 }, ...extra } })
  state.tables.advent_doors = Array.from({ length: 10 }, (_, i) => ({ day: i + 1, kind: 'story', title: `Дверь ${i + 1}`, emoji: '🎁', xp: 30, quiz: [], body: 'текст', prize: '' }))
  state.tables.advent_opens = []
  state.tables.advent_tickets = []
  state.tables.advent_rewards = []
  state.tables.reward_codes = []
  state.tables.lesson_access = []
}
const tickets = (id) => state.tables.advent_tickets.filter((t) => t.user_id === id)

test('пропущенную дверь без билета не открыть, сегодняшнюю — можно', async () => {
  await everyoneBoots()
  adventOn()
  assert.deepEqual(await call('advent_open', { day: 2 }, BUYER), { status: 402, body: { error: 'need_ticket' } })
  assert.equal((await call('advent_open', { day: 5 }, BUYER)).status, 200)
  assert.equal(state.tables.advent_opens.length, 1)
})

test('урок с квизом без ошибок даёт билет, им открывается одна пропущенная дверь', async () => {
  await everyoneBoots()
  adventOn()
  const now = new Date().toISOString()
  state.tables.progress.push({ user_id: BUYER, lesson_id: 11, score: 3, total: 3, completed_at: now })
  // С ошибками и без квиза — не считается.
  state.tables.progress.push({ user_id: BUYER, lesson_id: 12, score: 2, total: 3, completed_at: now }, { user_id: BUYER, lesson_id: 13, score: 0, total: 0, completed_at: now })
  const state1 = await call('advent', {}, BUYER)
  assert.equal(state1.body.catchup.tickets, 1)
  assert.equal((await call('advent_open', { day: 2 }, BUYER)).status, 200)
  assert.equal(state.tables.advent_opens.find((o) => o.day === 2).late, true)
  assert.deepEqual(await call('advent_open', { day: 3 }, BUYER), { status: 402, body: { error: 'need_ticket' } })
  // Повторный запрос состояния не начисляет билет за тот же урок второй раз.
  assert.equal((await call('advent', {}, BUYER)).body.catchup.tickets, 0)
  assert.equal(tickets(BUYER).length, 1)
})

test('урок, пройденный до старта календаря, билет не даёт', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.progress.push({ user_id: BUYER, lesson_id: 11, score: 3, total: 3, completed_at: new Date(Date.now() - 30 * DAY).toISOString() })
  assert.equal((await call('advent', {}, BUYER)).body.catchup.tickets, 0)
})

test('приглашённый друг даёт билет, только когда прошёл проверку подписки', async () => {
  await everyoneBoots()
  adventOn()
  const now = new Date().toISOString()
  state.tables.users.push({ id: 50, first_name: 'Друг', referred_by: BUYER, ref_rewarded: false, created_at: now, subscribed: false, xp: 0 })
  assert.equal((await call('advent', {}, BUYER)).body.catchup.tickets, 0)
  state.tables.users.find((u) => u.id === 50).ref_rewarded = true
  assert.equal((await call('advent', {}, BUYER)).body.catchup.tickets, 1)
})

test('переход по ссылке из сторис: билет автору, не себе и не дважды от одного человека', async () => {
  await everyoneBoots()
  adventOn()
  calls.length = 0
  await call('boot', { sp: `st${BUYER}` }, OTHER)
  await call('boot', { sp: `st${BUYER}` }, OTHER)
  await call('boot', { sp: `st${BUYER}` }, BUYER)
  assert.deepEqual(tickets(BUYER).map((t) => t.source), ['story'])
  assert.equal(sent('sendMessage').filter((c) => c.payload.chat_id === BUYER).length, 1)
})

test('способ, выключенный в настройках, билетов не даёт', async () => {
  await everyoneBoots()
  adventOn({ catchup: { methods: ['stars'], stars: 50 } })
  state.tables.progress.push({ user_id: BUYER, lesson_id: 11, score: 3, total: 3, completed_at: new Date().toISOString() })
  await call('boot', { sp: `st${BUYER}` }, OTHER)
  assert.equal((await call('advent', {}, BUYER)).body.catchup.tickets, 0)
})

test('билет за звёзды: цена из настроек, повтор уведомления и возврат', async () => {
  await everyoneBoots()
  adventOn()
  calls.length = 0
  assert.equal((await call('advent_ticket_invoice', {}, BUYER)).status, 200)
  const inv = sent('createInvoiceLink')[0].payload
  assert.deepEqual(inv.prices, [{ label: 'Билет', amount: 50 }])
  await hook({ pre_checkout_query: { id: 'q1', from: { id: BUYER }, currency: 'XTR', total_amount: 50, invoice_payload: inv.payload } })
  await hook({ pre_checkout_query: { id: 'q2', from: { id: BUYER }, currency: 'XTR', total_amount: 1, invoice_payload: inv.payload } })
  await hook({ pre_checkout_query: { id: 'q3', from: { id: OTHER }, currency: 'XTR', total_amount: 50, invoice_payload: inv.payload } })
  assert.deepEqual(sent('answerPreCheckoutQuery').map((c) => c.payload.ok), [true, false, false])
  const paid = { message: { chat: { id: BUYER, type: 'private' }, from: { id: BUYER }, successful_payment: { currency: 'XTR', total_amount: 50, invoice_payload: inv.payload, telegram_payment_charge_id: 'tk-1' } } }
  assert.equal(await hook(paid), 200)
  assert.equal(await hook(paid), 200)
  assert.deepEqual(tickets(BUYER).map((t) => t.source), ['stars'])
  assert.equal(state.tables.payments.length, 1)
  assert.equal(state.tables.payments[0].purpose, 'catchup')
  // Возврат: неиспользованный билет отзывается, повтор уведомления его не возвращает.
  const pay = (await call('admin_payments', {}, ADMIN)).body.payments[0]
  assert.equal(pay.course, 'Билет календаря')
  await call('admin_refund', { id: pay.id }, ADMIN)
  assert.ok(tickets(BUYER)[0].revoked_at)
  await hook(paid)
  assert.equal((await call('advent', {}, BUYER)).body.catchup.tickets, 0)
  assert.equal(state.tables.course_access.length, 0)
})

test('возврат звёзд за уже потраченный билет дверь не закрывает', async () => {
  await everyoneBoots()
  adventOn()
  const paid = { message: { chat: { id: BUYER, type: 'private' }, from: { id: BUYER }, successful_payment: { currency: 'XTR', total_amount: 50, invoice_payload: `catchup:${BUYER}:1`, telegram_payment_charge_id: 'tk-2' } } }
  await hook(paid)
  assert.equal((await call('advent_open', { day: 1 }, BUYER)).status, 200)
  await call('admin_refund', { id: state.tables.payments[0].id }, ADMIN)
  assert.equal(tickets(BUYER)[0].revoked_at ?? null, null)
  assert.ok(state.tables.advent_opens.some((o) => o.user_id === BUYER && o.day === 1))
})

test('призы: код, сообщение, урок и курс выдаются по порогу; содержимое скрыто до выдачи', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.advent_rewards = [
    { id: 1, doors: 1, title: 'Промокод', description: '', emoji: '🎟', stock: null, position: 0, kind: 'promo', payload: {} },
    { id: 2, doors: 1, title: 'Секрет', description: '', emoji: '💬', stock: null, position: 0, kind: 'message', payload: { text: 'Тайное слово' } },
    { id: 3, doors: 1, title: 'Урок', description: '', emoji: '📚', stock: null, position: 0, kind: 'lesson', payload: { lesson_id: 10 } },
    { id: 4, doors: 2, title: 'Курс', description: '', emoji: '🎓', stock: null, position: 0, kind: 'course', payload: { course_id: 1 } },
  ]
  const before = (await call('advent', {}, BUYER)).body.rewards
  assert.ok(before.every((r) => !r.issued && r.content === null && r.code === null))
  assert.deepEqual(await call('lesson', { id: 10 }, BUYER), { status: 403, body: { error: 'course_locked' } })
  const res = await call('advent_open', { day: 5 }, BUYER)
  assert.deepEqual(res.body.new_codes.map((c) => c.kind).sort(), ['lesson', 'message', 'promo'])
  const after = (await call('advent', {}, BUYER)).body.rewards
  assert.match(after.find((r) => r.id === 1).code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
  assert.deepEqual(after.find((r) => r.id === 2).content, { text: 'Тайное слово' })
  assert.equal(after.find((r) => r.id === 2).code, null)
  // Урок призом открыт, а весь курс — ещё нет.
  assert.equal((await call('lesson', { id: 10 }, BUYER)).status, 200)
  assert.equal(access(BUYER, 1).length, 0)
  assert.equal(after.find((r) => r.id === 4).issued, false)
})

test('приз «курс» открывает курс после нужного числа дверей', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.advent_rewards = [{ id: 4, doors: 1, title: 'Курс', description: '', emoji: '🎓', stock: null, position: 0, kind: 'course', payload: { course_id: 1 } }]
  await call('advent_open', { day: 5 }, BUYER)
  assert.deepEqual(access(BUYER, 1).map((a) => a.source), ['advent'])
})

test('админ: приз с пустой ссылкой или чужим уроком не сохраняется, выданный — не удаляется', async () => {
  await everyoneBoots()
  adventOn()
  const bad = [
    { title: 'Видео', kind: 'video', doors: 2, payload: { url: 'javascript:alert(1)' } },
    { title: 'Ссылка', kind: 'link', doors: 2, payload: { url: '' } },
    { title: 'Урок', kind: 'lesson', doors: 2, payload: { lesson_id: 999 } },
    { title: 'Сообщение', kind: 'message', doors: 2, payload: { text: '   ' } },
  ]
  for (const reward of bad) assert.deepEqual(await call('admin_advent_reward_save', { reward }, ADMIN), { status: 400, body: { error: 'reward_payload' } }, reward.kind)
  const ok = await call('admin_advent_reward_save', { reward: { title: 'Видео', kind: 'video', doors: 1, stock: 5, payload: { url: 'https://youtu.be/abcdefghijk' } } }, ADMIN)
  assert.equal(ok.status, 200)
  assert.equal(ok.body.stock, 5)
  assert.deepEqual((await call('admin_advent_reward_save', { reward: { title: 'x', kind: 'promo' } }, BUYER)).status, 403)
  await call('advent_open', { day: 5 }, BUYER)
  assert.deepEqual(await call('admin_advent_reward_delete', { id: ok.body.id }, ADMIN), { status: 409, body: { error: 'reward_issued' } })
})

test('админ: настройки календаря — дни, способы и цена билета, тема и старт сохраняются', async () => {
  await everyoneBoots()
  adventOn({ theme: 'halloween' })
  const r = await call('admin_advent_save', { settings: { days: 14, catchup: { methods: ['quiz', 'hack'], stars: 75 } } }, ADMIN)
  assert.equal(r.status, 200)
  const a = state.tables.settings.find((s) => s.key === 'advent').value
  assert.equal(a.days, 14)
  assert.deepEqual(a.catchup, { methods: ['quiz'], stars: 75 })
  assert.equal(a.theme, 'halloween')
  assert.equal(a.start, campaignStart())
  assert.deepEqual(await call('admin_advent_save', { settings: { start: '14.10.2026' } }, ADMIN), { status: 400, body: { error: 'bad_date' } })
})

// ---------- Новость только для Mini App ----------

test('новость «только в приложении»: отметка сохраняется, ручной анонс в канал отклоняется', async () => {
  await everyoneBoots()
  const post = { kind: 'lesson', title: 'Swarm', subtitle: 'Только здесь', category: 'Блог', emoji: '✨', gradient: 'aurora', body: 'Текст новости для приложения.', quiz: [], minutes: 1, xp: 0, pinned: false, published: true, course_id: null, position: 0, free_preview: false }
  assert.deepEqual(await call('admin_save', { lesson: { ...post, telegram_publish: 'no' } }, ADMIN), { status: 400, body: { error: 'bad_telegram_publish' } })
  const saved = await call('admin_save', { lesson: { ...post, telegram_publish: false } }, ADMIN)
  assert.equal(saved.status, 200)
  const stored = state.tables.lessons.find((l) => l.id === saved.body.id)
  assert.equal(stored.telegram_publish, false)
  assert.notEqual(stored.news_eligible, false)
  assert.deepEqual(await call('admin_announce', { id: stored.id }, ADMIN), { status: 400, body: { error: 'miniapp_only' } })
  // Правка без поля отметку не сбрасывает.
  assert.equal((await call('admin_save', { lesson: { ...post, id: stored.id, title: 'Swarm 2' } }, ADMIN)).status, 200)
  assert.equal(state.tables.lessons.find((l) => l.id === stored.id).telegram_publish, false)
})

// ---------- Сбой базы не маскируется под отказ в доступе ----------

test('сбой чтения доступа, урока или прогресса даёт 500, а не «закрыто», «не найдено» или «не пройдено»', async () => {
  await everyoneBoots()
  const paid = state.tables.lessons.find((l) => l.course_id && !l.free_preview && l.published)
  assert.ok(paid)
  state.tables.course_access.push({ user_id: BUYER, course_id: paid.course_id, source: 'stars' })
  assert.equal((await call('lesson', { id: paid.id }, BUYER)).status, 200)
  for (const table of ['course_access', 'lessons', 'progress', 'likes', 'users']) {
    state.failNext = { table, op: 'select' }
    assert.deepEqual(await call('lesson', { id: paid.id }, BUYER), { status: 500, body: { error: 'db' } }, table)
    state.failNext = null
  }
  // Без купленного курса и без сбоя ответ остаётся прежним отказом.
  assert.deepEqual(await call('lesson', { id: paid.id }, OTHER), { status: 403, body: { error: 'course_locked' } })
  state.failNext = { table: 'lesson_access', op: 'select' }
  assert.deepEqual(await call('lesson', { id: paid.id }, OTHER), { status: 500, body: { error: 'db' } })
  for (const route of ['quiz_start', 'complete']) {
    state.failNext = { table: 'lessons', op: 'select' }
    assert.deepEqual(await call(route, { id: paid.id }, BUYER), { status: 500, body: { error: 'db' } }, route)
  }
  state.failNext = null
  for (const table of ['courses', 'course_access', 'access_requests']) {
    state.failNext = { table, op: 'select' }
    assert.equal((await call('boot', {}, BUYER)).status, 500, table)
    state.failNext = null
  }
  assert.equal((await call('boot', {}, BUYER)).status, 200)
})

test('like uses lesson visibility and access, keeps successful toggles, and reports database failures', async () => {
  await everyoneBoots()
  const post = { id: 12, kind: 'lesson', course_id: null, published: true }
  state.tables.lessons.push(post, { ...post, id: 13, published: false })
  for (const id of [undefined, null, true, 0, 1.1, [12], '12.0', Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(await call('like', { id }, BUYER), { status: 400, body: { error: 'bad_id' } })
  }
  for (const id of [13, 999]) assert.deepEqual(await call('like', { id }, BUYER), { status: 404, body: { error: 'not_found' } })
  assert.deepEqual(await call('like', { id: 10 }, BUYER), { status: 403, body: { error: 'course_locked' } })
  assert.equal(state.tables.likes.length, 0)
  assert.deepEqual(await call('like', { id: '12' }, BUYER), { status: 200, body: { liked: true, likes: 1 } })
  state.failNext = { rpc: 'toggle_like' }
  assert.deepEqual(await call('like', { id: 12 }, BUYER), { status: 500, body: { error: 'db' } })
  assert.equal(state.tables.likes.length, 1)
  assert.deepEqual(await call('like', { id: 12 }, BUYER), { status: 200, body: { liked: false, likes: 0 } })
  state.failNext = { table: 'lessons', op: 'select' }
  assert.deepEqual(await call('like', { id: 11 }, BUYER), { status: 500, body: { error: 'db' } })
  assert.deepEqual(await call('like', { id: 11 }, BUYER), { status: 200, body: { liked: true, likes: 1 } })
  state.tables.course_access.push({ user_id: BUYER, course_id: 1, source: 'stars' })
  assert.deepEqual(await call('like', { id: 10 }, BUYER), { status: 200, body: { liked: true, likes: 1 } })
  assert.deepEqual(await call('like', { id: 13 }, ADMIN), { status: 200, body: { liked: true, likes: 1 } })
})

test('сбой чтения курса или заявки не выглядит как отказ и не создаёт повторную заявку', async () => {
  await everyoneBoots()
  const paid = state.tables.courses.find((c) => c.published && c.price_stars > 0)
  assert.ok(paid)
  state.failNext = { table: 'courses', op: 'select' }
  assert.deepEqual(await call('course_invoice', { id: paid.id }, OTHER), { status: 500, body: { error: 'db' } })
  state.failNext = { table: 'courses', op: 'select' }
  assert.deepEqual(await call('course_request', { id: paid.id }, OTHER), { status: 500, body: { error: 'db' } })
  const open = state.tables.courses.find((c) => c.published && !(c.price_stars > 0))
  assert.ok(open)
  state.tables.access_requests.push({ user_id: OTHER, course_id: open.id, status: 'pending' })
  const before = state.tables.access_requests.length
  const messagesBefore = sent('sendMessage').length
  state.failNext = { table: 'access_requests', op: 'select' }
  assert.deepEqual(await call('course_request', { id: open.id }, OTHER), { status: 500, body: { error: 'db' } })
  assert.equal(state.tables.access_requests.length, before)
  assert.equal(sent('sendMessage').length, messagesBefore)
  state.failNext = null
})

// ---------- Адвент: сезоны ----------

const SEASON = 'ai-winter-2026'
const legacyStart = () => new Date(Date.now() - 40 * DAY).toISOString().slice(0, 10)
/** Идёт новый сезон (сегодня пятый день); прежняя кампания закончена, её данные лежат рядом под меткой legacy. */
function seasonOn(extra = {}) {
  adventOn({ season: SEASON, title: 'Новогодний AI-адвент', theme: 'newyear', ...extra })
  const legacyDoors = state.tables.advent_doors.map((d) => ({ ...d, title: `Старая ${d.day}`, body: 'старый текст' }))
  const freshDoors = state.tables.advent_doors.map((d) => ({ ...d, season: SEASON, title: `Новая ${d.day}`, body: 'новый текст', xp: 15 }))
  state.tables.advent_doors = [...legacyDoors, ...freshDoors]
  state.tables.advent_seasons = [
    { id: 'legacy', config: { enabled: true, title: 'Creator Vault', theme: 'standard', start: legacyStart(), days: 10, tz: 300, grace: 3 } },
    { id: SEASON, config: {} },
  ]
  state.tables.advent_opens = [1, 2, 3].map((day) => ({ user_id: BUYER, day, score: 0, total: 0, xp: 30, late: false }))
  state.tables.advent_rewards = [reward({ id: 1, title: 'Старый приз', doors: 3 }), reward({ id: 2, season: SEASON, title: 'Новый приз', doors: 1 })]
  state.tables.reward_codes = [{ code: 'OLDC-ODE2', user_id: BUYER, reward_id: 1, status: 'issued', redeemed_at: null }]
}
const xpOf = (id) => state.tables.users.find((u) => u.id === id).xp ?? 0

test('новый сезон начинается с нуля: прежние открытия, призы и коды не смешиваются', async () => {
  await everyoneBoots()
  seasonOn()
  const before = xpOf(BUYER)
  const view = (await call('advent', {}, BUYER)).body
  assert.equal(view.season, SEASON)
  assert.equal(view.archived, false)
  assert.equal(view.opened, 0)
  assert.deepEqual(view.doors.slice(0, 5).map((d) => d.state), ['late', 'late', 'late', 'late', 'today'])
  assert.equal(view.doors[4].title, 'Новая 5')
  assert.deepEqual(view.rewards.map((r) => [r.id, r.issued]), [[2, false]])
  assert.deepEqual(view.archives, [{ id: 'legacy', title: 'Creator Vault' }])
  const boot = (await call('boot', {}, BUYER)).body.advent
  assert.equal(boot.season, SEASON)
  assert.equal(boot.opened, 0)

  const opened = (await call('advent_open', { day: 5 }, BUYER)).body
  assert.equal(opened.already, false)
  assert.equal(opened.gained, 15)
  assert.equal(opened.opened, 1)
  assert.deepEqual(opened.new_codes.map((c) => c.reward_id), [2])
  assert.equal(opened.me.xp, before + 15)
  assert.equal(xpOf(BUYER), before + 15)
  const again = (await call('advent_open', { day: 5 }, BUYER)).body
  assert.equal(again.already, true)
  assert.equal(again.gained, 0)
  assert.equal(xpOf(BUYER), before + 15)
  assert.deepEqual(state.tables.advent_opens.filter((o) => o.season === 'legacy').map((o) => o.day), [1, 2, 3])
  assert.deepEqual(state.tables.advent_opens.filter((o) => o.season === SEASON).map((o) => o.day), [5])
  assert.equal(state.tables.reward_codes.find((c) => c.code === 'OLDC-ODE2').status, 'issued')
})

test('архив прежнего сезона: двери и призы видны, открыть или получить XP нельзя', async () => {
  await everyoneBoots()
  seasonOn()
  const before = xpOf(BUYER)
  const archive = (await call('advent', { season: 'legacy' }, BUYER)).body
  assert.equal(archive.archived, true)
  assert.equal(archive.closed, true)
  assert.equal(archive.title, 'Creator Vault')
  assert.equal(archive.opened, 3)
  assert.equal(archive.streak, 0)
  assert.deepEqual(archive.doors.map((d) => d.state), ['open', 'open', 'open', ...Array(7).fill('missed')])
  assert.deepEqual(archive.rewards.map((r) => [r.id, r.issued, r.code]), [[1, true, 'OLDC-ODE2']])
  assert.deepEqual(archive.archives, [])
  const door = (await call('advent_door', { day: 1, season: 'legacy' }, BUYER)).body
  assert.equal(door.body, 'старый текст')
  assert.equal(door.opened.xp, 30)
  const missed = (await call('advent_door', { day: 4, season: 'legacy' }, BUYER)).body
  assert.equal(missed.closed, true)
  assert.equal(missed.body, null)
  assert.deepEqual(await call('advent_open', { day: 4, season: 'legacy' }, BUYER), { status: 403, body: { error: 'advent_closed' } })
  const replay = (await call('advent_open', { day: 1, season: 'legacy' }, BUYER)).body
  assert.equal(replay.already, true)
  assert.deepEqual(replay.new_codes, [])
  assert.equal(xpOf(BUYER), before)
  assert.equal(state.tables.advent_opens.length, 3)
  assert.equal(state.tables.reward_codes.length, 1)
  for (const season of ['nope', 'Bad Season!']) assert.deepEqual(await call('advent', { season }, BUYER), { status: 404, body: { error: 'advent_off' } })
  // У человека без истории в прежнем сезоне архив не предлагается.
  assert.deepEqual((await call('advent', {}, OTHER)).body.archives, [])
})

test('билеты действуют только в своём сезоне', async () => {
  await everyoneBoots()
  seasonOn()
  state.tables.advent_tickets = [{ id: 1, user_id: BUYER, source: 'admin', ref: 'admin:old', used_at: null, revoked_at: null }]
  assert.equal((await call('advent', {}, BUYER)).body.catchup.tickets, 0)
  assert.deepEqual(await call('advent_open', { day: 2 }, BUYER), { status: 402, body: { error: 'need_ticket' } })
  state.tables.progress.push({ user_id: BUYER, lesson_id: 11, score: 3, total: 3, completed_at: new Date().toISOString() })
  assert.equal((await call('advent', {}, BUYER)).body.catchup.tickets, 1)
  const fresh = state.tables.advent_tickets.find((t) => t.source === 'quiz')
  assert.equal(fresh.season, SEASON)
  assert.equal(fresh.ref, `${SEASON}:quiz:${BUYER}:11`)
  assert.equal((await call('advent_open', { day: 2 }, BUYER)).status, 200)
  assert.equal(state.tables.advent_tickets.find((t) => t.ref === 'admin:old').used_at, null)
  assert.equal((await call('advent', { season: 'legacy' }, BUYER)).body.catchup.tickets, 1)
  assert.equal((await call('admin_advent_ticket_grant', { username: 'ivan_p', count: 2 }, ADMIN)).status, 200)
  const manual = state.tables.advent_tickets.filter((t) => t.source === 'admin' && t.season === SEASON)
  assert.equal(manual.length, 2)
  assert.ok(manual.every((t) => t.ref.startsWith(`${SEASON}:admin:`)))
})

test('админ правит двери и призы только идущего сезона', async () => {
  await everyoneBoots()
  seasonOn()
  const list = (await call('admin_advent_doors', {}, ADMIN)).body.doors
  assert.equal(list.length, 10)
  assert.ok(list.every((d) => d.season === SEASON))
  const saved = await call('admin_advent_door_save', { door: { day: 1, kind: 'story', title: 'Правка', xp: 15 } }, ADMIN)
  assert.equal(saved.status, 200)
  assert.equal(state.tables.advent_doors.find((d) => d.season === 'legacy' && d.day === 1).title, 'Старая 1')
  assert.equal(state.tables.advent_doors.find((d) => d.season === SEASON && d.day === 1).title, 'Правка')
  // У дня 1 есть открытия только в прежнем сезоне: дверь нового сезона удаляется, прежняя остаётся.
  assert.equal((await call('admin_advent_door_delete', { day: 1 }, ADMIN)).status, 200)
  assert.equal(state.tables.advent_doors.filter((d) => d.day === 1).length, 1)
  assert.equal(state.tables.advent_opens.length, 3)
  const prize = await call('admin_advent_reward_save', { reward: { title: 'Ещё приз', kind: 'promo', doors: 2 } }, ADMIN)
  assert.equal(prize.body.season, SEASON)
  const admin = (await call('admin_advent', {}, ADMIN)).body
  assert.equal(admin.season, SEASON)
  assert.equal(admin.doors_defined, 9)
  assert.deepEqual(admin.reward_list.map((r) => r.title).sort(), ['Ещё приз', 'Новый приз'])
})

test('смена сезона сохраняет снимок прежних настроек и умеет вернуться к нему', async () => {
  await everyoneBoots()
  adventOn({ title: 'Первый', theme: 'halloween' })
  state.tables.advent_seasons = []
  const first = campaignStart()
  assert.deepEqual(await call('admin_advent_save', { settings: { season: 'Не id' } }, ADMIN), { status: 400, body: { error: 'bad_season' } })
  assert.deepEqual(await call('admin_advent_save', { settings: { season: SEASON } }, BUYER), { status: 403, body: { error: 'forbidden' } })
  const moved = await call('admin_advent_save', { settings: { season: SEASON, title: 'Второй', start: '2026-11-14', days: 53 } }, ADMIN)
  assert.deepEqual(moved, { status: 200, body: { ok: true, season: SEASON } })
  const now = () => state.tables.settings.find((s) => s.key === 'advent').value
  assert.deepEqual([now().season, now().title, now().start, now().days], [SEASON, 'Второй', '2026-11-14', 53])
  const kept = state.tables.advent_seasons.find((x) => x.id === 'legacy')
  assert.deepEqual([kept.config.title, kept.config.start, kept.config.days], ['Первый', first, 10])
  assert.ok(kept.archived_at)
  assert.ok(state.tables.advent_seasons.some((x) => x.id === SEASON))
  skew += 20_000
  assert.equal((await call('admin_advent_save', { settings: { season: 'legacy' } }, ADMIN)).status, 200)
  assert.deepEqual([now().season, now().title, now().start, now().days], ['legacy', 'Первый', first, 10])
  assert.equal(state.tables.advent_seasons.find((x) => x.id === SEASON).config.start, '2026-11-14')
})

// ---------- Адвент: режимы выдачи призов и двери ----------

const reward = (over) => ({ id: 1, doors: 1, title: 'Приз', description: '', emoji: '🎁', stock: null, position: 0, kind: 'promo', payload: {}, mode: 'threshold', day_from: null, day_to: null, drawn_at: null, ...over })
const winners = (id) => state.tables.reward_codes.filter((c) => c.reward_id === id).map((c) => c.user_id)

test('подарок дня: достаётся открывшим дверь своего окна, пока не кончится лимит', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.advent_rewards = [reward({ mode: 'day', day_from: 5, day_to: 5, stock: 2 })]
  state.tables.users.push({ id: 60, first_name: 'Четвёртый', username: 'u60', subscribed: true, sub_checked_at: new Date(Date.now() + 9e9).toISOString(), xp: 0 })
  // Окно — только пятый день: шестой день тут ни при чём, а четвёртый открывают за билет.
  for (const id of [BUYER, OTHER, ADMIN]) await call('advent_open', { day: 5 }, id)
  assert.deepEqual(winners(1).sort(), [BUYER, OTHER].sort())
})

test('мгновенный выигрыш: в последний день окна разыгрывается всё, что осталось, но не больше лимита', async () => {
  await everyoneBoots()
  adventOn()
  // Окно закончилось сегодня (5-й день) — шанс 100%, пока есть призы.
  state.tables.advent_rewards = [reward({ mode: 'instant', day_from: 1, day_to: 5, stock: 2 })]
  for (const id of [BUYER, OTHER, ADMIN]) await call('advent_open', { day: 5 }, id)
  assert.equal(winners(1).length, 2)
})

test('мгновенный выигрыш в начале длинного окна выпадает не всем', async () => {
  await everyoneBoots()
  adventOn({ days: 30 })
  state.tables.advent_doors = Array.from({ length: 30 }, (_, i) => ({ day: i + 1, kind: 'story', title: `Дверь ${i + 1}`, emoji: '🎁', xp: 30, quiz: [], body: '', prize: '' }))
  // Сотня открытий уже была: темп высокий, впереди ещё 25 дней — шанс маленький.
  for (let u = 0; u < 100; u++) state.tables.advent_opens.push({ user_id: 1000 + u, day: 1 + (u % 5), score: 0, total: 0, xp: 0, late: false })
  state.tables.advent_rewards = [reward({ mode: 'instant', day_from: 1, day_to: 30, stock: 3 })]
  for (const id of [BUYER, OTHER, ADMIN]) await call('advent_open', { day: 5 }, id)
  assert.ok(winners(1).length < 3)
})

test('повторный просмотр восстанавливает записанный выигрыш, новые броски вне окна не выдаются', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.advent_rewards = [reward({ mode: 'instant', day_from: 1, day_to: 4, stock: 3 })]
  state.tables.advent_opens = [{ user_id: BUYER, day: 3, score: 0, total: 0, xp: 0, late: false }]
  assert.equal((await call('advent_door', { day: 3 }, BUYER)).status, 200)
  assert.deepEqual(winners(1), [])
  state.tables.advent_reward_decisions = [{ user_id: BUYER, day: 3, reward_id: 1, take: true }]
  assert.equal((await call('advent_door', { day: 3 }, BUYER)).status, 200)
  assert.deepEqual(winners(1), [BUYER])
  assert.equal((await call('admin_advent_ticket_grant', { username: 'ivanxp', count: 1 }, ADMIN)).status, 200)
  assert.equal((await call('advent_open', { day: 4 }, OTHER)).status, 200)
  assert.deepEqual(winners(1), [BUYER])
})

test('розыгрыш: проходит после окна, ровно по лимиту, разным людям; до окна — нет', async () => {
  await everyoneBoots()
  adventOn()
  // Окно 1–3 закончилось, окно 1–7 — ещё нет.
  for (const [uid, days] of [[BUYER, [1, 2, 3]], [OTHER, [2]], [ADMIN, [1, 3]]]) for (const d of days) state.tables.advent_opens.push({ user_id: uid, day: d, score: 0, total: 0, xp: 0, late: false })
  state.tables.advent_rewards = [reward({ id: 1, mode: 'draw', day_from: 1, day_to: 3, stock: 2 }), reward({ id: 2, mode: 'draw', day_from: 1, day_to: 7, stock: 1 })]
  calls.length = 0
  const st = (await call('advent', {}, BUYER)).body
  assert.equal(winners(1).length, 2)
  assert.equal(new Set(winners(1)).size, 2)
  assert.equal(winners(2).length, 0)
  assert.ok(state.tables.advent_rewards[0].drawn_at)
  assert.equal(sent('sendMessage').length, 2)
  // Шансы в незакончившемся розыгрыше — число открытых дверей окна.
  assert.equal(st.rewards.find((r) => r.id === 2).entries, 3)
  // Повторный заход розыгрыш не повторяет.
  await call('advent', {}, OTHER)
  assert.equal(winners(1).length, 2)
})

test('розыгрыш вручную: только админ и только один раз', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.advent_opens.push({ user_id: BUYER, day: 1, score: 0, total: 0, xp: 0, late: false })
  state.tables.advent_rewards = [reward({ mode: 'draw', day_from: 1, day_to: 9, stock: 5 })]
  assert.deepEqual(await call('admin_advent_draw', { id: 1 }, BUYER), { status: 403, body: { error: 'forbidden' } })
  assert.deepEqual(await call('admin_advent_draw', { id: 1 }, ADMIN), { status: 200, body: { winners: 1 } })
  assert.deepEqual(await call('admin_advent_draw', { id: 1 }, ADMIN), { status: 409, body: { error: 'already_drawn' } })
})

test('приз «за N дверей» по-прежнему выдаётся по порогу', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.advent_rewards = [reward({ doors: 1 })]
  await call('advent_open', { day: 5 }, BUYER)
  assert.deepEqual(winners(1), [BUYER])
})

test('админ: розыгрыш и мгновенный приз без лимита и с перевёрнутым окном не сохраняются', async () => {
  await everyoneBoots()
  adventOn()
  assert.deepEqual(await call('admin_advent_reward_save', { reward: { title: 'x', mode: 'draw', day_from: 1, day_to: 7 } }, ADMIN), { status: 400, body: { error: 'stock_required' } })
  assert.deepEqual(await call('admin_advent_reward_save', { reward: { title: 'x', mode: 'day', day_from: 7, day_to: 2 } }, ADMIN), { status: 400, body: { error: 'bad_window' } })
  const ok = await call('admin_advent_reward_save', { reward: { title: 'x', mode: 'instant', day_from: 1, day_to: 24, stock: 13 } }, ADMIN)
  assert.equal(ok.status, 200)
  assert.deepEqual([ok.body.mode, ok.body.day_from, ok.body.day_to, ok.body.stock], ['instant', 1, 24, 13])
})

test('админ: дверь сохраняется с проверкой, открытую дверь удалить нельзя', async () => {
  await everyoneBoots()
  adventOn()
  assert.deepEqual(await call('admin_advent_door_save', { door: { day: 11, kind: 'quiz', title: 'Квиз', quiz: [] } }, ADMIN), { status: 400, body: { error: 'quiz_required' } })
  assert.deepEqual(await call('admin_advent_door_save', { door: { day: 11, kind: 'scratch', title: 'Скретч' } }, ADMIN), { status: 400, body: { error: 'prize_required' } })
  const saved = await call('admin_advent_door_save', { door: { day: 11, kind: 'quiz', title: 'Квиз', xp: 9999, quiz: [{ q: 'Вопрос?', options: ['Да', 'Нет'], correct: 7 }] } }, ADMIN)
  assert.equal(saved.status, 200)
  assert.equal(saved.body.xp, 500)
  assert.equal(saved.body.quiz[0].correct, 1)
  assert.equal((await call('admin_advent_doors', {}, ADMIN)).body.doors.length, 11)
  assert.deepEqual(await call('admin_advent_door_save', { door: { day: 12, title: 'x' } }, BUYER), { status: 403, body: { error: 'forbidden' } })
  await call('advent_open', { day: 5 }, BUYER)
  assert.deepEqual(await call('admin_advent_door_delete', { day: 5 }, ADMIN), { status: 409, body: { error: 'door_opened' } })
  assert.deepEqual(await call('admin_advent_door_delete', { day: 11 }, ADMIN), { status: 200, body: { ok: true } })
})

// ---------- Адвент: ход календаря, журнал призов, точки погашения ----------

test('точка погашения: PIN хранится хешем, по новому PIN касса гасит код, повторно — нет', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.advent_points = []
  assert.deepEqual(await call('admin_advent_point_save', { name: 'Касса', pin: '12' }, ADMIN), { status: 400, body: { error: 'bad_pin_format' } })
  const { body } = await call('admin_advent_point_save', { name: 'Касса 1', pin: '482913' }, ADMIN)
  const point = state.tables.advent_points[0]
  assert.equal(point.id, body.id)
  assert.ok(!JSON.stringify(point).includes('482913'))
  state.tables.advent_rewards = [reward({ doors: 1 })]
  await call('advent_open', { day: 5 }, BUYER)
  const code = state.tables.reward_codes[0].code
  assert.match(body.key, /^[a-f0-9]{32}$/)
  assert.ok(!JSON.stringify(point).includes(body.key))
  assert.equal((await call('redeem_login', { key: body.key, pin: '000000' })).status, 403)
  const shift = await call('redeem_login', { key: body.key, pin: '482913' })
  assert.equal(shift.status, 200)
  assert.equal(shift.body.name, 'Касса 1')
  const [pointId, expiry, signature] = shift.body.token.split('.')
  assert.equal(signature, hmac(TOKEN, `og-cashier-shift:v1:${point.cashier_key_hash}:${pointId}.${expiry}`).toString('hex'))
  assert.equal((await call('redeem', { token: shift.body.token, code })).status, 200)
  assert.equal((await call('redeem', { token: shift.body.token, code })).status, 409)

  await call('admin_advent_point_save', { id: point.id, name: 'Касса 1', pin: '123459' }, ADMIN)
  assert.equal((await call('redeem', { token: shift.body.token, code, check: true })).status, 401)
  assert.equal((await call('redeem_login', { key: body.key, pin: '482913' })).status, 403)
})

test('касса сообщает о сбое базы при проверке кода, не погашая его', async () => {
  await everyoneBoots()
  state.tables.advent_points = []
  const { body: point } = await call('admin_advent_point_save', { name: 'Касса', pin: '482913' }, ADMIN)
  state.tables.reward_codes = [{ code: 'AAAA-AAAA', user_id: BUYER, reward_id: 1, status: 'issued' }]
  const { body: shift } = await call('redeem_login', { key: point.key, pin: '482913' })
  const check = { token: shift.token, code: 'AAAA-AAAA', check: true }
  state.failNext = { table: 'reward_codes', op: 'select' }
  assert.deepEqual(await call('redeem', check), { status: 500, body: { error: 'db' } })
  assert.equal(state.tables.reward_codes[0].status, 'issued')
  assert.deepEqual(await call('redeem', { ...check, code: 'BBBB-BBBB' }), { status: 404, body: { error: 'code_not_found' } })
})

test('точку с погашениями удалить нельзя, пустую — можно', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.advent_points = [{ id: 1, name: 'A', pin_hash: 'x', fails: 0, locked_until: null }, { id: 2, name: 'B', pin_hash: 'x', fails: 0, locked_until: null }]
  state.tables.reward_codes = [{ code: 'AAAA-AAAA', user_id: BUYER, reward_id: 1, status: 'redeemed', point_id: 1 }]
  assert.deepEqual(await call('admin_advent_point_delete', { id: 1 }, ADMIN), { status: 409, body: { error: 'point_used' } })
  assert.deepEqual(await call('admin_advent_point_delete', { id: 2 }, ADMIN), { status: 200, body: { ok: true } })
  const list = (await call('admin_advent_points', {}, ADMIN)).body.points
  assert.deepEqual(list.map((p) => [p.name, p.redeemed]), [['A', 1]])
})

test('журнал «кто что получил»: человек, приз, код и точка погашения', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.advent_points = [{ id: 1, name: 'Касса 1' }]
  state.tables.advent_rewards = [reward({ id: 1, title: 'Промокод' }), reward({ id: 2, title: 'Курс', kind: 'course', payload: { course_id: 1 } })]
  state.tables.reward_codes = [
    { code: 'AAAA-AAAA', user_id: BUYER, reward_id: 1, status: 'redeemed', point_id: 1, issued_at: '2026-12-08T10:00:00Z', redeemed_at: '2026-12-09T10:00:00Z' },
    { code: 'BBBB-BBBB', user_id: OTHER, reward_id: 2, status: 'issued', point_id: null, issued_at: '2026-12-09T10:00:00Z' },
  ]
  const all = (await call('admin_advent_winners', {}, ADMIN)).body.winners
  assert.deepEqual(all.map((w) => [w.username, w.reward, w.status, w.point]).sort(), [['ivan_p', 'Промокод', 'redeemed', 'Касса 1'], ['ivanxp', 'Курс', 'issued', null]].sort())
  const one = (await call('admin_advent_winners', { reward_id: 2 }, ADMIN)).body.winners
  assert.deepEqual(one.map((w) => w.username), ['ivanxp'])
})

test('ручной билет: админ выдаёт по @username, человеку приходит сообщение', async () => {
  await everyoneBoots()
  adventOn()
  calls.length = 0
  assert.deepEqual(await call('admin_advent_ticket_grant', { username: '@ivan_p', count: 2 }, ADMIN), { status: 200, body: { name: `User${BUYER}`, count: 2 } })
  assert.equal((await call('advent', {}, BUYER)).body.catchup.tickets, 2)
  assert.equal(sent('sendMessage').filter((c) => c.payload.chat_id === BUYER).length, 1)
  assert.deepEqual(await call('admin_advent_ticket_grant', { username: 'nobody' }, ADMIN), { status: 404, body: { error: 'user_not_found' } })
})

test('ход календаря: нажатия «догнать», билеты по источникам и темп случайных призов', async () => {
  await everyoneBoots()
  adventOn()
  await call('track', { events: [{ name: 'catchup', props: { step: 'open' } }, { name: 'catchup', props: { step: 'try', method: 'stars' } }, { name: 'catchup', props: { step: 'try', method: 'stars' } }] }, BUYER)
  await call('track', { events: [{ name: 'catchup', props: { step: 'open' } }] }, OTHER)
  state.tables.advent_tickets.push({ user_id: BUYER, source: 'quiz', ref: 'q1', used_at: '2026-12-08' }, { user_id: BUYER, source: 'stars', ref: 's1', revoked_at: '2026-12-09' })
  state.tables.advent_rewards = [reward({ id: 1, mode: 'instant', day_from: 1, day_to: 10, stock: 20 })]
  const p = (await call('admin_advent_pulse', {}, ADMIN)).body
  assert.equal(p.today, 5)
  assert.equal(p.catchup.sheet_users, 2)
  assert.deepEqual(p.catchup.tries, { stars: 2 })
  assert.deepEqual(p.catchup.sources.quiz, { earned: 1, used: 1, revoked: 0 })
  assert.deepEqual(p.catchup.sources.stars, { earned: 0, used: 0, revoked: 1 })
  // 5-й день из 10 — к сегодняшнему дню ожидается половина лимита.
  assert.equal(p.pacing[0].expected, 10)
})

// ---------- Настройка бота ----------

test('вебхук ставится на адрес своего проекта, а не на адрес из настроек', async () => {
  setupSecret = 'test-setup-secret'
  const forbidden = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/setup`, {method:'POST'}))
  assert.equal(forbidden.status,403)
  assert.equal(sent('setWebhook').length,0)
  const res = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/setup`, {method:'POST',headers:{'x-setup-secret':setupSecret}}))
  setupSecret = undefined
  assert.equal(res.status, 200)
  assert.equal(sent('setWebhook')[0].payload.url, `${SUPABASE_URL}/functions/v1/api/webhook`)
  assert.ok(!JSON.stringify(await res.json()).includes(TOKEN))
})

test('advent push leaves its cursor alone if the subscriber page or opened doors fail to load', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.settings.push({ key: 'cron_key', value: 'secret-cron' })
  const run = () => handler(new Request(`${SUPABASE_URL}/functions/v1/api/advent_push`, { method: 'POST', headers: { 'x-cron-key': 'secret-cron' } }))
  for (const table of ['advent_doors', 'users', 'advent_opens']) {
    state.failNext = { table, op: 'select' }
    const res = await run()
    assert.equal(res.status, 500, table)
    assert.deepEqual(await res.json(), { error: 'db' })
    assert.equal(sent('sendMessage').length, 0)
    assert.equal(state.tables.settings.some(setting => setting.key === 'advent_push_morning'), false)
  }
  assert.equal((await run()).status, 200)
  assert.deepEqual(sent('sendMessage').map(call => call.payload.chat_id), [ADMIN, BUYER, OTHER])
})

test('advent push reserves a page once when cron invocations overlap', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.settings.push({ key: 'cron_key', value: 'secret-cron' })
  state.tables.advent_doors[4].emoji = '<gift>&'
  const request = () => handler(new Request(`${SUPABASE_URL}/functions/v1/api/advent_push`, {
    method: 'POST', headers: { 'x-cron-key': 'secret-cron' },
  }))
  const responses = await Promise.all([request(), request()])
  assert.ok(responses.every(response => response.ok))
  assert.deepEqual(sent('sendMessage').map(call => call.payload.chat_id), [ADMIN, BUYER, OTHER])
  assert.match(sent('sendMessage')[0].payload.text, /&lt;gift&gt;&amp;/)
})

test('advent push continues after the last reserved recipients when a lease expires', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.settings.push(
    { key: 'cron_key', value: 'secret-cron' },
    { key: 'advent_push_morning', value: { season: 'legacy', day: 5, cursor: ADMIN, lease: 'expired', lease_until: Date.now() - 1, done: false } },
  )
  const response = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/advent_push`, {
    method: 'POST', headers: { 'x-cron-key': 'secret-cron' },
  }))
  assert.equal(response.status, 200)
  assert.deepEqual(sent('sendMessage').map(call => call.payload.chat_id), [BUYER, OTHER])
})

test('напоминание о двери: утренний пуш с подсказкой и вечернее напоминание', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.settings.push({ key: 'cron_key', value: 'secret-cron' })
  calls.length = 0

  // Без ключа — 401
  const bad = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/advent_push`, { method: 'POST' }))
  assert.equal(bad.status, 401)

  // Утренний пуш
  const res = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/advent_push`, {
    method: 'POST',
    headers: { 'x-cron-key': 'secret-cron' },
    body: JSON.stringify({ type: 'morning' }),
  }))
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.ok, true)
  assert.equal(body.day, 5)

  // Сообщение содержит HTML и кнопку
  const msgs = sent('sendMessage')
  assert.ok(msgs.length > 0)
  assert.equal(msgs[0].payload.parse_mode, 'HTML')
  assert.match(msgs[0].payload.text, /Адвент-календарь: Дверь №5 открыта/)
  assert.ok(msgs[0].payload.reply_markup.inline_keyboard[0][0].web_app.url.includes('sp=advent'))

  // Повторный вызов в тот же день — already_completed
  calls.length = 0
  const again = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/advent_push`, {
    method: 'POST',
    headers: { 'x-cron-key': 'secret-cron' },
  }))
  assert.equal((await again.json()).reason, 'already_completed')
  assert.equal(sent('sendMessage').length, 0)

  // Вечерний пуш
  const eve = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/advent_push`, {
    method: 'POST',
    headers: { 'x-cron-key': 'secret-cron' },
    body: JSON.stringify({ type: 'evening' }),
  }))
  assert.equal(eve.status, 200)
  const eveMsgs = sent('sendMessage')
  assert.ok(eveMsgs.length > 0)
  assert.match(eveMsgs[0].payload.text, /закроется через несколько часов/)
})

// ---------- Ordinary lesson quizzes: answer keys stay private until committed ----------
function quizLesson() {
  const questions = [
    { q: 'First?', options: ['No', 'Yes'], correct: 1, explain: 'First explanation' },
    { q: 'Second?', options: ['Yes', 'No'], correct: 0, explain: 'Second explanation' },
    { q: 'Third?', options: ['No', 'Yes'], correct: 1, explain: 'Third explanation' },
  ]
  state.tables.lessons.push({ id: 20, kind: 'lesson', title: 'Secure quiz', course_id: null, published: true, xp: 50, quiz: questions })
  return questions
}

test('ordinary public lesson never reveals answer keys or explanations, including completed practice', async () => {
  await everyoneBoots()
  quizLesson()
  for (const completed of [false, true]) {
    if (completed) state.tables.progress.push({ user_id: BUYER, lesson_id: 20, score: 1, total: 3 })
    const res = await call('lesson', { id: 20 }, BUYER)
    assert.equal(res.status, 200)
    for (const question of res.body.quiz) {
      assert.equal(Object.hasOwn(question, 'correct'), false)
      assert.equal(Object.hasOwn(question, 'explain'), false)
    }
  }
})

test('old direct forged perfect answers cannot create progress, XP or catchup tickets', async () => {
  await everyoneBoots()
  quizLesson()
  const xp = state.tables.users.find(u => u.id === BUYER).xp ?? 0
  const res = await call('complete', { id: 20, answers: [1, 0, 1] }, BUYER)
  assert.deepEqual(res, { status: 409, body: { error: 'quiz_required' } })
  assert.equal(state.tables.progress.length, 0)
  assert.equal(state.tables.users.find(u => u.id === BUYER).xp ?? 0, xp)
  adventOn()
  assert.equal((await call('advent', {}, BUYER)).body.catchup.tickets, 0)
})

test('reward attempt resumes and locks each answer before any feedback; sequence and actor enforced', async () => {
  await everyoneBoots()
  quizLesson()
  const start = await call('quiz_start', { id: 20, practice: true }, BUYER)
  assert.equal(start.status, 200)
  assert.equal(start.body.practice, false)
  assert.equal(start.body.questions[0].correct, undefined)
  assert.equal(start.body.questions[0].explain, undefined)
  const attemptId = start.body.attemptId
  assert.equal((await call('quiz_start', { id: 20 }, BUYER)).body.attemptId, attemptId)
  assert.equal((await call('quiz_answer', { attemptId, index: 1, answer: 0 }, BUYER)).body.error, 'quiz_sequence')
  assert.equal((await call('quiz_answer', { attemptId, index: 0, answer: 1 }, OTHER)).status, 404)
  const first = await call('quiz_answer', { attemptId, index: 0, answer: 0 }, BUYER)
  assert.equal(first.status, 200)
  assert.equal(first.body.correct, false)
  assert.equal(first.body.correctIndex, 1)
  assert.equal(first.body.explain, 'First explanation')
  assert.equal((await call('quiz_answer', { attemptId, index: 0, answer: 1 }, BUYER)).body.error, 'quiz_answer_locked')
  assert.deepEqual((await call('quiz_answer', { attemptId, index: 0, answer: 0 }, BUYER)).body, first.body)
  const resumed = await call('quiz_start', { id: 20 }, BUYER)
  assert.deepEqual(resumed.body.answers, [0])
  assert.equal(resumed.body.feedback.length, 1)
  assert.equal(resumed.body.questions[1].correct, undefined)
  assert.equal((await call('complete', { id: 20, answers: [1, 0, 1], attemptId }, BUYER)).body.error, 'quiz_required')
})

test('completion derives score/combo from immutable snapshot and rewards only once', async () => {
  await everyoneBoots()
  quizLesson()
  const attemptId = (await call('quiz_start', { id: 20 }, BUYER)).body.attemptId
  for (const [index, answer] of [1, 0, 1].entries()) {
    const res = await call('quiz_answer', { attemptId, index, answer }, BUYER)
    assert.equal(res.status, 200)
    assert.equal(res.body.score, index + 1)
    assert.equal(res.body.gained, [10, 15, 20][index])
  }
  // Editor changes after start cannot rewrite already committed quiz grading.
  state.tables.lessons.find(l => l.id === 20).quiz[0].correct = 0
  const complete = await call('complete', { id: 20, answers: [1, 0, 1], attemptId }, BUYER)
  assert.equal(complete.status, 200)
  assert.equal(complete.body.score, 3)
  assert.equal(complete.body.bonus, 45)
  assert.equal(complete.body.gained, 95)
  assert.equal(state.tables.progress.find(p => p.lesson_id === 20).score, 3)
  const xp = state.tables.users.find(u => u.id === BUYER).xp
  assert.equal((await call('complete', { id: 20, answers: [1, 0, 1] }, BUYER)).body.already, true)
  assert.equal((await call('complete', { id: 20, answers: [0, 0, 1] }, BUYER)).body.error, 'quiz_answers_mismatch')
  assert.equal(state.tables.users.find(u => u.id === BUYER).xp, xp)
  adventOn()
  assert.equal((await call('advent', {}, BUYER)).body.catchup.tickets, 1)
})

test('changed answer array and foreign or practice attempt cannot upgrade a first result', async () => {
  await everyoneBoots()
  quizLesson()
  const attemptId = (await call('quiz_start', { id: 20 }, BUYER)).body.attemptId
  for (const [index, answer] of [0, 0, 1].entries()) await call('quiz_answer', { attemptId, index, answer }, BUYER)
  assert.equal((await call('complete', { id: 20, answers: [1, 0, 1], attemptId }, BUYER)).body.error, 'quiz_answers_mismatch')
  const result = await call('complete', { id: 20, answers: [0, 0, 1] }, BUYER)
  assert.equal(result.body.score, 2)
  assert.equal(result.body.bonus, 25)
  const practice = await call('quiz_start', { id: 20 }, BUYER)
  assert.equal(practice.body.practice, true)
  assert.notEqual(practice.body.attemptId, attemptId)
  for (const [index, answer] of [1, 0, 1].entries()) await call('quiz_answer', { attemptId: practice.body.attemptId, index, answer }, BUYER)
  assert.equal((await call('complete', { id: 20, answers: [1, 0, 1], attemptId: practice.body.attemptId }, BUYER)).body.error, 'quiz_required')
  assert.equal(state.tables.progress.find(p => p.lesson_id === 20).score, 2)
  adventOn()
  assert.equal((await call('advent', {}, BUYER)).body.catchup.tickets, 0)
})

test('quiz requests reject malformed indexes/answers, locked lessons and DB errors without committing', async () => {
  await everyoneBoots()
  quizLesson()
  assert.equal((await call('quiz_start', { id: 10 }, BUYER)).status, 403)
  const attemptId = (await call('quiz_start', { id: 20 }, BUYER)).body.attemptId
  for (const payload of [{ index: -1, answer: 0 }, { index: 0, answer: 9 }, { index: '0', answer: 1 }, { index: 0, answer: '1' }, { index: 0, answer: null }]) {
    assert.equal((await call('quiz_answer', { attemptId, ...payload }, BUYER)).status, 400)
  }
  state.failNext = { table: 'lesson_quiz_attempts', op: 'answer' }
  assert.equal((await call('quiz_answer', { attemptId, index: 0, answer: 1 }, BUYER)).status, 500)
  assert.deepEqual((await call('quiz_start', { id: 20 }, BUYER)).body.answers, [])
})

test('new module payments share the OG webhook and await the private master payment handler', async () => {
  const priorEnv=Deno.env.get, priorFetch=globalThis.fetch, recorded=[]
  Deno.env.get=k=>k==='APP_URL'?'https://og.example':priorEnv(k)
  globalThis.fetch=async(url,init)=>{
    if(String(url).includes('/rest/v1/rpc/az_webhook')) {recorded.push(JSON.parse(init.body));return Response.json({preCheckoutId:'platform-pcq',accepted:true})}
    return priorFetch(url,init)
  }
  try {
    const secret=webhookSecret
    const update={update_id:990,pre_checkout_query:{id:'platform-pcq',from:{id:BUYER},invoice_payload:'12345678-1234-1234-1234-123456789abc',currency:'XTR',total_amount:40}}
    const res=await handler(new Request(`${SUPABASE_URL}/functions/v1/api/webhook`,{method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':secret},body:JSON.stringify(update)}))
    assert.equal(res.status,200);assert.deepEqual(recorded,[{p_update:update}])
    assert.ok(sent('answerPreCheckoutQuery').some(c=>c.payload.pre_checkout_query_id==='platform-pcq'&&c.payload.ok===true))
    assert.equal(state.tables.payments.length,0)
  }finally{Deno.env.get=priorEnv;globalThis.fetch=priorFetch}
})

test('new module webhook database failure returns an error for Telegram retry', async () => {
  const priorEnv=Deno.env.get,priorFetch=globalThis.fetch
  Deno.env.get=k=>k==='APP_URL'?'https://og.example':priorEnv(k)
  globalThis.fetch=async(url,init)=>String(url).includes('/rest/v1/rpc/az_webhook')?Response.json({message:'temporary_failure',code:'XX000'},{status:500}):priorFetch(url,init)
  try{
    const secret=webhookSecret
    const res=await handler(new Request(`${SUPABASE_URL}/functions/v1/api/webhook`,{method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':secret},body:JSON.stringify({update_id:991,message:{from:{id:BUYER},successful_payment:{invoice_payload:'12345678-1234-1234-1234-123456789abc'}}})}))
    assert.ok(res.status>=400)
  }finally{Deno.env.get=priorEnv;globalThis.fetch=priorFetch}
})

// ---------- Запуск ----------

test('academy uses existing Telegram authentication and never trusts supplied actor', async () => {
  assert.equal((await call('academy', { action:'catalog', payload:{} })).status,401)
  assert.deepEqual(state.academyCalls,[])
  await everyoneBoots()
  const response=await call('academy',{action:'catalog',payload:{},actor_id:ADMIN,is_admin:true},BUYER)
  assert.equal(response.status,200)
  assert.equal(state.academyCalls[0].p_actor,BUYER)
  assert.equal(state.academyCalls[0].p_action,'catalog')
  assert.deepEqual(state.academyCalls[0].p_payload,{})
})

test('academy propagates SQL permission/conflict errors and rejects malformed actions', async () => {
  await everyoneBoots()
  state.academyReply={data:null,error:{message:'academy_forbidden'}}
  assert.equal((await call('academy',{action:'admin_save',payload:{entity:{}}},BUYER)).status,403)
  state.academyReply={data:null,error:{message:'academy_version_conflict'}}
  assert.equal((await call('academy',{action:'admin_save',payload:{entity:{}}},ADMIN)).status,409)
  const count=state.academyCalls.length
  assert.equal((await call('academy',{action:'constructor',payload:{}},ADMIN)).status,400)
  assert.equal((await call('academy',{action:'catalog',payload:[]},ADMIN)).status,400)
  assert.equal(state.academyCalls.length,count)
})

test('shared news contains a short article excerpt and the direct article link in its button', async () => {
  await everyoneBoots()
  state.tables.lessons.push({id:20,title:'Новости ИИ',kind:'lesson',published:true,course_id:null,body:'Инструмент готовит презентацию по источникам. '+ 'Деталь. '.repeat(500),subtitle:'Описание',emoji:'🤖',editorial:{kind:'update',sources:[{title:'Google',url:'https://blog.google/x'}]}})
  replies.savePreparedInlineMessage={ok:true,result:{id:'prepared-news'}}
  const response=await call('share_message',{kind:'lesson',lesson_id:20},BUYER)
  assert.equal(response.status,200)
  const result=sent('savePreparedInlineMessage')[0].payload.result
  assert(result.caption.includes('Инструмент готовит презентацию'))
  assert(result.caption.endsWith('Источник: Google'))
  // NEWS v2: the referral link travels only in the button, never as a raw URL in the caption.
  assert(!result.caption.includes('https://'))
  assert.deepEqual(result.reply_markup.inline_keyboard[0][0],{text:'Читать в OG',url:'https://t.me/test_bot?start=l20_r2'})
  assert(result.caption.length<=1024)
})

test('share cannot leak an excerpt from a locked course lesson', async () => {
  await everyoneBoots()
  assert.equal((await call('share_message',{kind:'lesson',lesson_id:10},BUYER)).status,403)
  assert.equal(sent('savePreparedInlineMessage').length,0)
})

test('manual announcement is short and links the article from its button', async () => {
  await everyoneBoots()
  state.tables.lessons.push({id:20,title:'Новости ИИ',kind:'lesson',published:true,course_id:null,body:'Инструмент готовит презентацию по источникам. '+ 'Деталь. '.repeat(500),emoji:'🤖'})
  assert.equal((await call('admin_announce',{id:20},ADMIN)).status,200)
  const payload=sent('sendMessage')[0].payload,text=payload.text
  assert(text.includes('Инструмент готовит презентацию'))
  assert(!text.includes('https://'))
  assert.equal(payload.reply_markup.inline_keyboard[0][0].url,'https://t.me/test_bot?start=l20')
  assert(text.length<=1024)
})

test('fully readable zero-price course opens without a request; mixed access stays locked', async () => {
  await everyoneBoots()
  state.tables.lessons.push({id:21,title:'Free course lesson',kind:'lesson',published:true,course_id:2,free_preview:true,quiz:[]})
  let response=await call('boot',{},OTHER)
  assert.equal(response.body.courses.find(c=>c.id===2).access,true)
  state.tables.lessons.push({id:22,title:'Private course lesson',kind:'lesson',published:true,course_id:2,free_preview:false,quiz:[]})
  response=await call('boot',{},OTHER)
  assert.equal(response.body.courses.find(c=>c.id===2).access,false)
  assert.equal(response.body.courses.find(c=>c.id===1).access,false)
})

test('split courses are paid independently: one purchase opens only that course', async () => {
  await everyoneBoots()
  state.tables.courses.push(...[31,32,33].map(id=>({id,title:'Bundle '+id,published:true,price_stars:500,invite_unlock:0})))
  state.tables.courses.forEach(c=>c.price_stars=500)
  state.tables.settings.push({key:'content_revision:ai-practice-paths-2026-10-26-v4',value:{payment_scheme:'individual',courses:{foundations:1,text:2,media:31,coding:32,automation:33}}})
  for(const id of [2,31,32,33])state.tables.lessons.push({id:100+id,title:'Private bundle lesson',kind:'lesson',published:true,course_id:id,free_preview:false,quiz:[]})
  await hook(paidUpdate(BUYER,2,'bundle-payment',500))
  let response=await call('boot',{},BUYER)
  assert.equal(response.body.courses.filter(c=>c.access).length,1)
  assert.equal(state.tables.course_access.filter(a=>a.user_id===BUYER).length,1)
  assert.equal((await call('lesson',{id:10},BUYER)).status,403)
  assert.equal((await call('lesson',{id:102},BUYER)).status,200)
  await call('admin_refund',{id:state.tables.payments.find(p=>p.charge_id==='bundle-payment').id},ADMIN)
  response=await call('boot',{},BUYER)
  assert.equal(response.body.courses.filter(c=>c.access).length,0)
  assert.equal((await call('lesson',{id:10},BUYER)).status,403)
})

test('manual announcement never sends a course lesson, including free previews', async () => {
  await everyoneBoots()
  const lesson=state.tables.lessons.find(l=>l.id===10)
  lesson.body='Секретное содержимое платного урока.'
  lesson.subtitle='Публичный анонс урока.'
  for(const preview of [false,true]){
    lesson.free_preview=preview
    assert.equal((await call('admin_announce',{id:10},ADMIN)).status,400)
  }
  assert.equal(sent('sendMessage').length,0)
})

test('premium reward text is retained when editing a long pack', async () => {
  await everyoneBoots()
  const text='Готовое задание с критериями. '.repeat(140)
  const response=await call('admin_advent_reward_save',{reward:{title:'Premium pack',kind:'message',mode:'threshold',doors:3,payload:{text}}},ADMIN)
  assert.equal(response.status,200)
  assert.equal(state.tables.advent_rewards.at(-1).payload.text,text.trim())
})

function certificationSeed(streak=9,age=0){
  const user=state.tables.users.find(u=>u.id===BUYER)
  user.streak=streak;user.freezes=0;user.tz=0
  user.last_claim=new Date(Date.now()-age*86400000).toISOString().slice(0,10)
  state.tables.ai_certifications=[{id:'test-ai',title:'AI Foundations',provider:'Provider',credential:'certificate',topic:'fundamentals',url:'https://provider.example/ai',published:true,free_course:true,free_credential:true,position:0}]
  state.tables.certification_progress=[]
}
test('certification catalog previews are available but never leak enrollment links below streak10',async()=>{
 await everyoneBoots();certificationSeed()
 const r=await call('certifications',{action:'catalog'},BUYER)
 assert.equal(r.status,200);assert.equal(r.body.unlocked,false);assert.equal(r.body.items.length,1)
 assert(!JSON.stringify(r.body).includes('https://'))
 assert.equal((await call('certifications',{action:'open',id:'test-ai'},BUYER)).status,403)
})
test('certification access rechecks live streak and relocks immediately after it expires',async()=>{
 await everyoneBoots();certificationSeed(10)
 assert.equal((await call('certifications',{action:'open',id:'test-ai'},BUYER)).body.url,'https://provider.example/ai')
 state.tables.users.find(u=>u.id===BUYER).last_claim='2026-01-01'
 assert.equal((await call('certifications',{action:'open',id:'test-ai'},BUYER)).status,403)
 assert.equal((await call('certifications',{action:'progress',id:'test-ai',status:'completed'},BUYER)).status,403)
})
test('certification completion and receipt are separate self-reported, actor-bound marks',async()=>{
 await everyoneBoots();certificationSeed(10)
 assert.equal((await call('certifications',{action:'progress',id:'test-ai',status:'received'},BUYER)).status,409)
 assert.equal((await call('certifications',{action:'progress',id:'test-ai',status:'completed',user_id:ADMIN},BUYER)).status,200)
 assert.equal((await call('certifications',{action:'progress',id:'test-ai',status:'received'},BUYER)).status,200)
 assert.equal(state.tables.certification_progress[0].user_id,BUYER)
 assert.equal(state.tables.certification_progress[0].status,'received')
 state.tables.users.find(u=>u.id===BUYER).last_claim='2026-01-01'
 const r=await call('certifications',{action:'catalog'},BUYER)
 assert.equal(r.body.items[0].status,'received');assert.equal(r.body.unlocked,false)
})

test('an advent prize opens only its exact certification independently of the streak',async()=>{
 await everyoneBoots();certificationSeed(0)
 state.tables.advent_rewards=[{id:99,kind:'certification',payload:{certification_id:'test-ai'}}]
 state.tables.reward_codes=[{user_id:BUYER,reward_id:99}]
 const catalog=await call('certifications',{action:'catalog'},BUYER)
 assert.equal(catalog.body.unlocked,false);assert.equal(catalog.body.items[0].available,true)
 assert.equal((await call('certifications',{action:'open',id:'test-ai'},BUYER)).status,200)
 assert.equal((await call('certifications',{action:'open',id:'other-ai'},BUYER)).status,403)
 state.tables.reward_codes=[{user_id:ADMIN,reward_id:99}]
 assert.equal((await call('certifications',{action:'open',id:'test-ai'},BUYER)).status,403)
})

test('revoking admin blocks direct actions and private reads without boot',async()=>{
 await everyoneBoots()
 state.tables.settings.find(s=>s.key==='admins').value={}
 assert.equal((await call('admin_list',{},ADMIN)).status,403)
 assert.equal((await call('lesson',{id:10},ADMIN)).status,403)
})
test('failed access grant leaves request pending and sends no success',async()=>{
 await everyoneBoots()
 state.tables.access_requests.push({user_id:BUYER,course_id:2,status:'pending'})
 state.failNext={table:'course_access',op:'upsert'}
 const r=await call('admin_request',{course_id:2,user_id:BUYER,approve:true},ADMIN)
 assert.equal(r.status,500)
 assert.equal(state.tables.access_requests[0].status,'pending')
 assert.equal(access(BUYER,2).length,0)
 assert.equal(sent('sendMessage').length,0)
})
test('reward failure after opening is retried without extra XP or reroll',async()=>{
 await everyoneBoots();adventOn()
 state.tables.advent_rewards=[{id:1,doors:1,title:'Gift',kind:'message',mode:'day',day_from:5,day_to:5,payload:{text:'Gift'}}]
 state.failNext={table:'reward_codes',op:'grant'}
 assert.equal((await call('advent_open',{day:5},BUYER)).status,500)
 const xp=state.tables.users.find(u=>u.id===BUYER).xp
 const retry=await call('advent_open',{day:5},BUYER)
 assert.equal(retry.status,200);assert.equal(retry.body.already,true);assert.equal(retry.body.new_codes.length,1)
 assert.equal(state.tables.users.find(u=>u.id===BUYER).xp,xp)
 assert.equal((await call('advent_open',{day:5},BUYER)).body.new_codes.length,0)
})
test('reopening an already opened door recovers a pending reward',async()=>{
 await everyoneBoots();adventOn()
 state.tables.advent_rewards=[{id:1,doors:1,title:'Gift',kind:'message',mode:'day',day_from:5,day_to:5,payload:{text:'Gift'}}]
 state.failNext={table:'reward_codes',op:'grant'}
 assert.equal((await call('advent_open',{day:5},BUYER)).status,500)
 assert.equal((await call('advent_door',{day:5},BUYER)).status,200)
 assert.equal(state.tables.reward_codes.length,1)
})


test('blog archive paginates past 300, promotes old posts, breaks date ties and ends at the first', async()=>{
 await everyoneBoots()
 state.tables.lessons=Array.from({length:367},(_,i)=>({id:i+1,kind:'lesson',course_id:null,published:true,pinned:i<38,title:`Post ${i+1}`,published_at:i<2?null:'2026-01-01T00:00:00Z'}))
 state.tables.lessons.push({id:1000,kind:'story',published:true,pinned:true},{id:1001,kind:'lesson',course_id:1,published:true,pinned:true},{id:1002,kind:'lesson',course_id:null,published:false,pinned:true})
 state.tables.likes=[{user_id:BUYER,lesson_id:3}]
 let cursor=null,posts=[],pages=0
 do{const response=await call('blog_feed',{cursor},BUYER);assert.equal(response.status,200);posts.push(...response.body.posts);cursor=response.body.next;assert.ok(++pages<20)}while(cursor)
 assert.equal(posts.length,367);assert.equal(new Set(posts.map(p=>p.id)).size,367)
 assert.deepEqual(posts.slice(0,38).map(p=>p.id),Array.from({length:36},(_,i)=>38-i).concat([2,1]));assert.equal(posts.find(p=>p.id===3).liked,true)
 assert.equal(posts[38].id,367);assert.equal(posts.at(-1).id,39)
})
test('blog pagination requires membership, validates cursor, and preserves database errors',async()=>{
 await everyoneBoots()
 assert.equal((await call('blog_feed')).status,401)
 for(const cursor of [{pinned:true,id:1,date:'bad'},{pinned:true,id:-1,date:null},{pinned:'yes',id:1,date:null},{pinned:false,id:1,date:'2026-01-01T00:00:00Z,id.gt.0'}])assert.equal((await call('blog_feed',{cursor},BUYER)).status,400)
 state.failNext={table:'feed_cards',op:'select'}
 assert.equal((await call('blog_feed',{},BUYER)).status,500)
})
test('admin can promote and unpromote a blog post; ordinary members cannot',async()=>{
 await everyoneBoots()
 const draft={kind:'lesson',title:'Promoted blog',body:'Actual text',pinned:true,published:true,course_id:null}
 assert.equal((await call('admin_save',{lesson:draft},BUYER)).status,403)
 const saved=await call('admin_save',{lesson:draft},ADMIN);assert.equal(saved.status,200);assert.equal(saved.body.pinned,true)
 const updated=await call('admin_save',{lesson:{...saved.body,pinned:false}},ADMIN);assert.equal(updated.status,200);assert.equal(updated.body.pinned,false)
})

test('admin content sections paginate their entire own archive without mixing stories or course lessons',async()=>{
 await everyoneBoots()
 state.tables.lessons=[
  ...Array.from({length:620},(_,i)=>({id:i+1,kind:'lesson',course_id:null,title:`Blog ${i+1}`,quiz:[],published:i%2===0})),
  ...Array.from({length:400},(_,i)=>({id:1001+i,kind:'story',course_id:null,title:`Story ${i+1}`,quiz:[],published:true})),
  ...Array.from({length:10},(_,i)=>({id:2001+i,kind:'lesson',course_id:1,title:`Legacy ${i+1}`,quiz:[],published:true})),
 ]
 for(const [scope,total] of [['blog',620],['stories',400],['legacy',10]]){
  let cursor=null,all=[],pages=0
  do{const response=await call('admin_list',{scope,cursor},ADMIN);assert.equal(response.status,200);all.push(...response.body.lessons);cursor=response.body.next;assert.ok(++pages<30)}while(cursor)
  assert.equal(all.length,total);assert.equal(new Set(all.map(item=>item.id)).size,total)
  assert.ok(all.every(item=>scope==='stories'?item.kind==='story':item.kind==='lesson'&&(scope==='blog'?item.course_id==null:item.course_id!=null)))
 }
 assert.equal((await call('admin_list',{scope:'summary'},ADMIN)).body.lessons.length,0)
})
test('admin section search reaches old titles and treats SQL wildcard characters literally',async()=>{
 await everyoneBoots()
 state.tables.lessons=[{id:1,kind:'lesson',course_id:null,title:'Old 100%_ literal',quiz:[]},...Array.from({length:600},(_,i)=>({id:i+2,kind:'lesson',course_id:null,title:`New ${i}`,quiz:[]})),{id:900,kind:'story',course_id:null,title:'Old 100%_ story',quiz:[]}]
 for(const query of ['Old','%_']){
  const response=await call('admin_list',{scope:'blog',query},ADMIN);assert.equal(response.status,200);assert.deepEqual(response.body.lessons.map(item=>item.id),[1]);assert.equal(response.body.next,null)
 }
})
test('scoped admin content list retains admin authorization and reports database failures',async()=>{
 await everyoneBoots()
 assert.equal((await call('admin_list',{scope:'blog'},BUYER)).status,403)
 for(const body of [{scope:'invalid'},{scope:'blog',cursor:-1},{scope:'stories',cursor:'10'}])assert.equal((await call('admin_list',body,ADMIN)).status,400)
 state.failNext={table:'lessons',op:'select'}
 assert.equal((await call('admin_list',{scope:'blog'},ADMIN)).status,500)
})

test('setup fails closed and GET never mutates',async()=>{
 const before=calls.length
 assert.equal((await handler(new Request(SUPABASE_URL+'/functions/v1/api/setup'))).status,405)
 assert.equal((await handler(new Request(SUPABASE_URL+'/functions/v1/api/setup',{method:'POST'}))).status,503)
 assert.equal(calls.length,before)
})
test('admin payment pages expose cursor and search old charges',async()=>{
 await everyoneBoots()
 state.tables.payments=Array.from({length:105},(_,i)=>({id:i+1,user_id:BUYER,course_id:1,stars:500,created_at:'2026-01-01',charge_id:'charge-'+(i+1)}))
 const first=await call('admin_payments',{},ADMIN)
 assert.equal(first.body.payments.length,50)
 assert.equal(first.body.next_cursor,56)
 assert.equal((await call('admin_payments',{cursor:56},ADMIN)).body.payments[0].id,55)
 assert.ok((await call('admin_payments',{query:'charge-1'},ADMIN)).body.payments.some(p=>p.id===1))
 assert.equal((await call('admin_payments',{cursor:-1},ADMIN)).status,400)
 state.tables.users.push(...Array.from({length:1002},(_,i)=>({id:10000+i,first_name:'Matching Person',username:'match'+i})))
 state.tables.payments.push({id:106,user_id:11001,course_id:1,stars:500,charge_id:'literal%_charge',refund_pending:true})
 const named=await call('admin_payments',{query:'Matching'},ADMIN)
 assert.deepEqual(named.body.payments.map(p=>p.id),[106])
 assert.equal(named.body.payments[0].refund_pending,true)
 assert.deepEqual((await call('admin_payments',{query:'%_'},ADMIN)).body.payments.map(p=>p.id),[106])
 state.failNext={table:'payments',op:'select'}
 assert.equal((await call('admin_payments',{},ADMIN)).status,500)
})
test('failed access request write sends no notification',async()=>{
 await everyoneBoots()
 const before=sent('sendMessage').length
 state.failNext={table:'access_requests',op:'upsert'}
 assert.equal((await call('course_request',{id:2},BUYER)).status,500)
 assert.equal(sent('sendMessage').length,before)
})
test('course hard-delete is disabled and keeps paid lesson and purchase links', async()=>{
 await everyoneBoots()
 state.tables.payments.push({id:1,user_id:BUYER,course_id:1,stars:500,charge_id:'keep-me'})
 state.tables.course_access.push({user_id:BUYER,course_id:1})
 const before=JSON.stringify({courses:state.tables.courses,lessons:state.tables.lessons,payments:state.tables.payments,access:state.tables.course_access})
 for(const id of [1,999,null]) assert.deepEqual(await call('admin_course_delete',{id},ADMIN), {status:409,body:{error:'course_delete_disabled'}})
 assert.equal(JSON.stringify({courses:state.tables.courses,lessons:state.tables.lessons,payments:state.tables.payments,access:state.tables.course_access}),before)
 assert.equal((await call('lesson',{id:10},OTHER)).status,403)
 assert.equal((await call('lesson',{id:10},BUYER)).status,200)
 assert.equal((await call('lesson',{id:11},OTHER)).status,200)
})
test('course can be hidden and restored without detaching paid lessons or access', async()=>{
 await everyoneBoots()
 state.tables.course_access.push({user_id:BUYER,course_id:1})
 for(const published of [false,true]) {
  const result=await call('admin_course_save',{course:{...state.tables.courses.find(c=>c.id===1),published}},ADMIN)
  assert.equal(result.status,200)
  assert.equal(state.tables.courses.find(c=>c.id===1).published,published)
  assert.equal(state.tables.lessons.find(l=>l.id===10).course_id,1)
  assert.equal((await call('lesson',{id:10},OTHER)).status,403)
  assert.equal((await call('lesson',{id:10},BUYER)).status,200)
 }
})
test('deprecated material delete preserves the lesson and progress',async()=>{
 await everyoneBoots()
 const before=structuredClone({lessons:state.tables.lessons,progress:state.tables.progress})
 const result=await call('admin_delete',{id:10},ADMIN)
 assert.equal(result.status,409)
 assert.deepEqual({lessons:state.tables.lessons,progress:state.tables.progress},before)
})
test('admin deletes report failed writes',async()=>{
 await everyoneBoots()
 for(const [route,table,body] of [['admin_advent_door_delete','advent_doors',{day:1}],['admin_advent_point_delete','advent_points',{id:1}],['admin_advent_reward_delete','advent_rewards',{id:1}]]){
 state.failNext={table,op:'delete'}
 assert.equal((await call(route,body,ADMIN)).status,500,route)
 }
})
test('tied XP uses the same deterministic personal rank and top order',async()=>{
 await everyoneBoots()
 for(const u of state.tables.users)u.xp=100
 const top=await call('top',{},BUYER)
 assert.equal(top.body.rank,2)
})
test('boot preserves stories when the blog has more than 300 promoted entries',async()=>{
 await everyoneBoots()
 state.tables.lessons=Array.from({length:310},(_,i)=>({id:i+100,kind:'lesson',course_id:null,published:true,pinned:true,published_at:'2026-10-29',quiz:[]}))
 state.tables.lessons.push({id:900,kind:'story',published:true,pinned:false,published_at:'2025-01-01',quiz:[]})
 const result=await call('boot',{},BUYER)
 assert.ok(result.body.feed.some(l=>l.id===900))
})
test('first channel binding requires an already bound administrator ID',async()=>{
 state.tables.settings.find(s=>s.key==='channel').value={}
 await call('boot',{force:true},BUYER)
 await hook({my_chat_member:{chat:{id:-1999,type:'channel',title:'Foreign'},from:{id:777,username:'boss'},new_chat_member:{status:'administrator'}}})
 assert.deepEqual(state.tables.settings.find(s=>s.key==='channel').value,{})
 state.tables.settings.find(s=>s.key==='admins').value={boss:ADMIN}
 await call('boot',{force:true},BUYER)
 await hook({my_chat_member:{chat:{id:-1998,type:'channel',title:'Owned'},from:{id:ADMIN},new_chat_member:{status:'administrator'}}})
 assert.equal(state.tables.settings.find(s=>s.key==='channel').value.id,-1998)
})
test('achievement failure returns error without XP and replay repairs a missing receipt',async()=>{
 await everyoneBoots()
 state.failNext={table:'users',op:'award'}
 assert.equal((await call('complete',{id:11},BUYER)).status,500)
 assert.equal(state.tables.progress.length,0)
 const first=await call('complete',{id:11},BUYER)
 assert.equal(first.status,200)
 assert.ok(first.body.new_achievements.includes('first'))
 const xp=state.tables.users.find(u=>u.id===BUYER).xp
 state.tables.users.find(u=>u.id===BUYER).achievements=[]
 const replay=await call('complete',{id:11},BUYER)
 assert.equal(replay.body.already,true)
 assert.ok(replay.body.new_achievements.includes('first'))
 assert.equal(state.tables.users.find(u=>u.id===BUYER).xp,xp)
})
test('newest discovery paginates fresh posts ahead of old editorial promotions without gaps',async()=>{
 await everyoneBoots()
 for(let index=0;index<52;index++)state.tables.lessons.push({id:500+index,kind:'lesson',title:'Publication '+index,course_id:null,published:true,pinned:index<35,published_at:new Date(Date.UTC(index<35?2024:2025,0,1,0,0,index)).toISOString(),quiz:[]})
 let cursor=null;const ids=[]
 do{
  const response=await call('blog_feed',{order:'newest',cursor},BUYER)
  assert.equal(response.status,200)
  if(!ids.length)assert.equal(response.body.posts[0].id,551)
  ids.push(...response.body.posts.map(post=>post.id));cursor=response.body.next
 }while(cursor)
 assert.equal(ids.length,52);assert.equal(new Set(ids).size,52)
 assert.deepEqual(ids.slice(0,17),Array.from({length:17},(_,index)=>551-index))
})

test('OG course import receipts expose published outlines, while paid bodies remain protected',async()=>{
 state.tables.settings.push({key:'content_revision:ai-practice-paths-2026-11-01-v5',value:{courses:{foundations:1,text:2},lessons:{'block-1':11,'foundations-context':10,foreign:22,hidden:12}}})
 Object.assign(state.tables.lessons.find(lesson=>lesson.id===10),{position:2,minutes:30,body:'PRIVATE PAID BODY'})
 Object.assign(state.tables.lessons.find(lesson=>lesson.id===11),{position:1,minutes:25,body:'FREE PREVIEW'})
 state.tables.lessons.push({id:22,kind:'lesson',title:'Other course',course_id:2,free_preview:false,published:true,position:1},{id:12,kind:'lesson',title:'Hidden',course_id:1,published:false,body:'PRIVATE DRAFT'})
 // This existing cron route refreshes the 15-second settings cache before rejecting the missing cron key.
 await handler(new Request(`${SUPABASE_URL}/functions/v1/api/advent_push`,{method:'POST'}))
 const response=await call('boot',{},BUYER)
 assert.equal(response.status,200)
 const course=response.body.courses.find(course=>course.id===1)
 assert.equal(course.practice_key,'foundations')
 assert.deepEqual(course.practice_lessons.map(lesson=>lesson.key),['block-1','foundations-context'])
 assert.equal(course.access,false)
 assert.ok(!JSON.stringify(course).includes('PRIVATE'))
 assert.ok(!JSON.stringify(course.practice_lessons).includes('body'))
 assert.equal((await call('lesson',{id:10},BUYER)).status,403)
 assert.equal((await call('lesson',{id:11},BUYER)).status,200)
})
test('v4 receipt resolves the existing course without declaring the current catalog verified',async()=>{
 state.tables.settings.push({key:'content_revision:ai-practice-paths-2026-10-26-v4',value:{courses:{foundations:1},lessons:{'block-1':11,'foundations-context':10}}})
 await handler(new Request(SUPABASE_URL+'/functions/v1/api/advent_push',{method:'POST'}))
 const result=await call('boot',{},BUYER)
 assert.equal(result.status,200)
 const course=result.body.courses.find(course=>course.id===1)
 assert.equal(course.practice_key,'foundations')
 assert.deepEqual(course.practice_lessons.map(lesson=>lesson.key).sort(),['block-1','foundations-context'])
 assert.equal((await call('lesson',{id:10},BUYER)).status,403)
 const health=await handler(new Request(SUPABASE_URL+'/functions/v1/api/health'))
 assert.equal((await health.json()).release.content_revision,null)
})
test('health advertises a catalog revision only after database verification', async () => {
  const health = () => handler(new Request(SUPABASE_URL + '/functions/v1/api/health')).then(response => response.json())
  state.tables.test_catalog_verification = [{ receipt_present: true, verified: false }]
  const mismatch = (await health()).release
  assert.equal(mismatch.receipt_present, true)
  assert.equal(mismatch.content_revision, null)
  state.tables.test_catalog_verification[0].verified = true
  assert.equal((await health()).release.content_revision, 'og-catalog-desktop-motion-2026-12-01')
  state.failNext = { rpc: 'og_catalog_release_verified' }
  assert.equal((await health()).release.content_revision, null)
})
test('ambiguous OG import receipts cannot assign one course to two programs',async()=>{
 state.tables.settings.push({key:'content_revision:ai-practice-paths-2026-11-01-v5',value:{courses:{foundations:1,text:1},lessons:{'block-1':11}}})
 await handler(new Request(`${SUPABASE_URL}/functions/v1/api/advent_push`,{method:'POST'}))
 const response=await call('boot',{},BUYER)
 assert.equal(response.status,200)
 const course=response.body.courses.find(course=>course.id===1)
 assert.equal(course.practice_key,undefined)
 assert.equal(course.practice_lessons,undefined)
})

test('discovery tracking sanitizes self reports and never accepts a client payment',async()=>{
 await everyoneBoots()
 const before=state.tables.events.length
 const response=await call('track',{events:[
  {name:'guide_try',props:{guide_id:'first-request',content_version:'free-guides-v1',source:'telegram_guide',answer:'PRIVATE'}},
  {name:'purchase',props:{course_id:1,stars:500}},
  {name:'guide_feedback',props:{guide_id:'first-request',content_version:'free-guides-v1',source:'free_start',useful:true}},
  {name:'guide_try',props:{guide_id:'unknown',content_version:'v1'}},
 ]},BUYER)
 assert.equal(response.status,200)
 const rows=state.tables.events.slice(before)
 assert.deepEqual(rows.map(e=>e.name),['guide_try','guide_feedback'])
 assert.ok(!JSON.stringify(rows).includes('PRIVATE'))
 assert.ok(rows.every(e=>e.user_id===BUYER))
 state.failNext={table:'events',op:'insert'}
 assert.equal((await call('track',{events:[{name:'guide_open',props:{guide_id:'first-request',content_version:'free-guides-v1'}}]},BUYER)).status,500)
})
test('editorial metadata survives author save and rejects incomplete published updates',async()=>{
 await everyoneBoots()
 const incomplete=await call('admin_save',{lesson:{title:'News',published:true,editorial:{kind:'update'}}},ADMIN)
 assert.equal(incomplete.status,400)
 assert.equal(incomplete.body.error,'editorial_invalid')
 const editorial={kind:'update',checked_on:'2026-11-01',review_due:'2026-12-01',reviewer:'Author',sources:[{title:'Official',url:'https://example.org/docs'}],outdated_note:'This API version was retired',outdated_source_url:'https://example.org/deprecations'}
 const saved=await call('admin_save',{lesson:{title:'News',published:true,editorial}},ADMIN)
 assert.equal(saved.status,200)
 assert.deepEqual(saved.body.editorial,editorial)
 const legacy=await call('admin_save',{lesson:{id:10,title:'Legacy',published:true}},ADMIN)
 assert.equal(legacy.status,200)
})

test('news eligibility excludes archived course references without removing their direct reader',async()=>{
 await everyoneBoots()
 state.tables.lessons.push({id:250,kind:'lesson',course_id:null,published:true,news_eligible:false,title:'Archived reference',body:'Archived standalone body',quiz:[]},{id:251,kind:'lesson',course_id:null,published:true,news_eligible:true,title:'Actual news',body:'Separate news',quiz:[]})
 const page=await call('blog_feed',{order:'newest'},BUYER)
 assert.equal(page.status,200)
 assert.ok(page.body.posts.some(p=>p.id===251))
 assert.ok(!page.body.posts.some(p=>p.id===250))
 assert.equal((await call('lesson',{id:250},BUYER)).status,200)
 assert.equal((await call('admin_announce',{id:250},ADMIN)).status,400)
})
test('blog_feed section separates dated news from guides and stays the mixed feed without the parameter',async()=>{
 await everyoneBoots()
 const at=index=>new Date(Date.UTC(2026,10,10,0,0,index)).toISOString()
 for(let index=0;index<40;index++)state.tables.lessons.push({id:700+index,kind:'lesson',course_id:null,published:true,news_eligible:true,pinned:false,title:'Item '+index,quiz:[],published_at:at(index),
  editorial:index%4===0?{kind:'update',event_on:'2026-11-09'}:index%4===1?{kind:'evergreen'}:index%4===2?null:{audience:'без типа'}})
 const read=async section=>{let cursor=null;const ids=[];do{const response=await call('blog_feed',{order:'newest',cursor,...(section?{section}:{})},BUYER);assert.equal(response.status,200);ids.push(...response.body.posts.map(post=>post.id));cursor=response.body.next}while(cursor);return ids}
 const news=await read('news'),library=await read('library'),mixed=await read(),ignored=await read('everything')
 const ours=ids=>ids.filter(id=>id>=700&&id<740)
 assert.deepEqual(ours(news),Array.from({length:10},(_,index)=>736-index*4))
 assert.equal(ours(library).length,30)
 assert.ok(ours(library).every(id=>(id-700)%4!==0))
 assert.equal(ours(mixed).length,40);assert.deepEqual(ours(ignored),ours(mixed))
 assert.deepEqual([...ours(news),...ours(library)].sort(),ours(mixed).sort())
})
test('published standalone news cannot copy a course body while archived references remain editable',async()=>{
 await everyoneBoots()
 const body='Distinct authored paid practice with a specific project and checks.'
 state.tables.lessons.find(l=>l.id===10).body=body
 const response=await call('admin_save',{lesson:{title:'Copied news',body,published:true}},ADMIN)
 assert.equal(response.status,400)
 assert.equal(response.body.error,'course_material_in_news')
 const archived=await call('admin_save',{lesson:{title:'Archived reference',body,published:true,news_eligible:false}},ADMIN)
 assert.equal(archived.status,200)
 assert.equal(archived.body.news_eligible,false)
})

// Admin financial/access summaries must distinguish an outage from an empty dataset.
test('top reports a failed ranking read and keeps a valid empty leaderboard', async () => {
  await everyoneBoots()
  state.failNext = { table: 'users', op: 'select', skip: 1 }
  assert.deepEqual(await call('top', {}, BUYER), { status: 500, body: { error: 'db' } })
  const retry = await call('top', {}, BUYER)
  assert.equal(retry.status, 200)
  assert.deepEqual(retry.body.top, [])
})

test('cashier distinguishes a failed point lookup from an invalid shift key', async () => {
  const credentials = { key: 'a'.repeat(32), pin: '482913' }
  state.failNext = { table: 'advent_points', op: 'select' }
  assert.deepEqual(await call('redeem_login', credentials), { status: 500, body: { error: 'db' } })
  assert.deepEqual(await call('redeem_login', credentials), { status: 403, body: { error: 'cashier_invalid' } })
})

test('boot logs a failed Advent summary and stays available while Advent recovers', async () => {
  adventOn()
  state.tables.advent_opens.push({ user_id: BUYER, day: 5, late: false })
  state.failNext = { table: 'advent_opens', op: 'select' }
  const originalError = console.error
  const errors = []
  console.error = (...args) => errors.push(args)
  let boot
  try {
    boot = await call('boot', {}, BUYER)
  } finally {
    console.error = originalError
  }
  assert.equal(boot.status, 200)
  assert.equal(boot.body.status, 'ok')
  assert.equal(boot.body.me.id, BUYER)
  assert.equal(boot.body.advent, null)
  assert.deepEqual(errors, [['advent summary unavailable', 'XX000']])
  const retry = await call('boot', {}, BUYER)
  assert.equal(retry.status, 200)
  assert.equal(retry.body.advent.opened, 1)
})

test('advent reports a failed ticket read instead of showing a zero balance', async () => {
  await everyoneBoots()
  adventOn()
  state.tables.advent_tickets.push({ user_id: BUYER, source: 'admin', ref: 'advent-db-test' })
  state.failNext = { table: 'advent_tickets', op: 'select' }
  assert.deepEqual(await call('advent', {}, BUYER), { status: 500, body: { error: 'db' } })
  const retry = await call('advent', {}, BUYER)
  assert.equal(retry.status, 200)
  assert.equal(retry.body.catchup.tickets, 1)
})

test('advent pulse distinguishes an aggregate error from a valid empty season', async () => {
  await everyoneBoots()
  adventOn()
  state.failNext = { rpc: 'og_admin_advent_activity' }
  assert.deepEqual(await call('admin_advent_pulse', {}, ADMIN), { status: 500, body: { error: 'db' } })
  const retry = await call('admin_advent_pulse', {}, ADMIN)
  assert.equal(retry.status, 200)
  assert.deepEqual(retry.body.catchup, { sheet_users: 0, sources: {}, tries: {} })
})

test('admin point statistics report failed point and redemption reads', async () => {
  await everyoneBoots()
  for (const table of ['advent_points', 'reward_codes']) {
    state.failNext = { table, op: 'select' }
    assert.deepEqual(await call('admin_advent_points', {}, ADMIN), { status: 500, body: { error: 'db' } }, table)
  }
  assert.deepEqual(await call('admin_advent_points', {}, ADMIN), { status: 200, body: { points: [] } })
})

test('manual access grant reports a failed user lookup without granting access', async () => {
  await everyoneBoots()
  state.failNext = { table: 'users', op: 'select', skip: 1 }
  assert.deepEqual(await call('admin_grant', { course_id: 1, username: '@ivan_p' }, ADMIN), { status: 500, body: { error: 'db' } })
  assert.deepEqual(access(BUYER, 1), [])
  assert.deepEqual(sent('sendMessage'), [])
})

test('manual announcement reports a failed lesson lookup without sending to Telegram', async () => {
  await everyoneBoots()
  state.failNext = { table: 'lessons', op: 'select' }
  assert.deepEqual(await call('admin_announce', { id: 10 }, ADMIN), { status: 500, body: { error: 'db' } })
  assert.deepEqual(sent('sendMessage'), [])
})

test('admin financial summary fails instead of reporting zero revenue on database failure', async () => {
  await everyoneBoots()
  state.failNext = { table: 'payments', op: 'select' }
  assert.deepEqual(await call('admin_analytics', {}, ADMIN), { status: 500, body: { error: 'db' } })
  assert.equal(sent('refundStarPayment').length, 0)
})

test('admin financial summary keeps successful empty and nonempty results', async () => {
  await everyoneBoots()
  assert.deepEqual((await call('admin_analytics', {}, ADMIN)).body.stars, { total: 0, count: 0 })
  state.tables.payments.push({id:1,stars:100,refunded_at:null},{id:2,stars:50,refunded_at:null},{id:3,stars:700,refunded_at:'2026-11-01'})
  assert.deepEqual((await call('admin_analytics', {}, ADMIN)).body.stars, { total: 150, count: 2 })
})

test('admin payment totals cross PostgREST page limits and exclude refunded payments', async () => {
  await everyoneBoots()
  state.readCaps.payments = 450
  state.tables.payments.push(...Array.from({ length: 1050 }, (_, index) => ({
    id: index + 1, stars: index + 1, refunded_at: index === 0 || index === 700 ? '2026-11-01' : null,
  })))
  const result = await call('admin_analytics', {}, ADMIN)
  assert.equal(result.status, 200)
  assert.deepEqual(result.body.stars, { total: 1050 * 1051 / 2 - 1 - 701, count: 1048 })
  state.failNext = { table: 'payments', op: 'select', skip: 1 }
  assert.deepEqual(await call('admin_analytics', {}, ADMIN), { status: 500, body: { error: 'db' } })
})

for (const table of ['courses', 'access_requests']) test(`admin courses does not invent empty access data when ${table} fails`, async () => {
  await everyoneBoots()
  state.failNext = { table, op: 'select' }
  assert.deepEqual(await call('admin_courses', {}, ADMIN), { status: 500, body: { error: 'db' } })
})

test('course monitor sees only authenticated Stars receipts; retries do not duplicate', async () => {
  paymentMonitorEnabled = true
  try {
    await everyoneBoots()
    const event = paidUpdate(BUYER,1,'monitor-real')
    assert.equal(await hook(event,'bad-secret'),401)
    assert.equal((state.tables.course_payment_receipts ?? []).length,0)
    assert.equal(await hook(event),200)
    assert.equal(await hook(event),200)
    assert.deepEqual(state.tables.course_payment_receipts,[{charge_id:'monitor-real',event:'paid'}])
    assert.equal(access(BUYER,1).length,1)
    assert.equal(state.tables.payments.length,1)
    const malformed = paidUpdate(BUYER,1,'non-stars')
    malformed.message.successful_payment.currency = 'USD'
    assert.equal(await hook(malformed),500)
    assert.equal(state.tables.course_payment_receipts.length,1)
    const refund = event.message.successful_payment
    assert.equal(await hook({message:{refunded_payment:refund}}),200)
    assert.equal(state.tables.course_payment_receipts.length,2)
    assert.equal(state.tables.course_payment_receipts[1].event,'refunded')
  } finally { paymentMonitorEnabled = false }
})

test('course monitor preserves observed receipt when payment ledger fails', async () => {
  paymentMonitorEnabled = true
  try {
    await everyoneBoots()
    state.failNext = {table:'apply_course_purchase',op:'rpc'}
    assert.equal(await hook(paidUpdate(BUYER,1,'monitor-write-failed')),500)
    assert.deepEqual(state.tables.course_payment_receipts,[{charge_id:'monitor-write-failed',event:'paid'}])
    assert.equal(state.tables.payments.length,0)
    assert.equal(await hook(paidUpdate(BUYER,1,'monitor-write-failed')),200)
    assert.equal(state.tables.course_payment_receipts.length,1)
    assert.equal(access(BUYER,1).length,1)
  } finally { paymentMonitorEnabled = false }
})

test('course monitor is opt-in and a failed diagnostic write does not stop fulfillment', async () => {
  await everyoneBoots()
  assert.equal(await hook(paidUpdate(BUYER,1,'with-observer-off')),200)
  assert.equal((state.tables.course_payment_receipts ?? []).length,0)
  paymentMonitorEnabled = true
  try {
    state.failNext = {table:'record_course_payment_receipt',op:'rpc'}
    assert.equal(await hook(paidUpdate(OTHER,1,'observer-failed')),200)
    assert.equal((state.tables.course_payment_receipts ?? []).length,0)
    assert.equal(access(OTHER,1).length,1)
  } finally { paymentMonitorEnabled = false }
})

test('admin aggregates report database failures and include complete counts', async () => {
  await everyoneBoots()
  state.readCaps.course_access = 1000
  state.tables.course_access.push(...Array.from({ length: 1050 }, (_, i) => ({ user_id: 100 + i, course_id: 1 })))
  const courses = await call('admin_courses', {}, ADMIN)
  assert.equal(courses.status, 200)
  assert.equal(courses.body.courses.find(row => row.id === 1).students, 1050)
  state.failNext = { rpc: 'og_admin_course_students' }
  assert.deepEqual(await call('admin_courses', {}, ADMIN), { status: 500, body: { error: 'db' } })
  state.failNext = { rpc: 'og_admin_advent_activity' }
  assert.deepEqual(await call('admin_advent_pulse', {}, ADMIN), { status: 500, body: { error: 'db' } })
})

test('track stores only error categories, including for an older frontend', async () => {
  await everyoneBoots()
  const result = await call('track', { events: [
    { name: 'client_error', lesson_id: 42, props: { kind: 'error', code: 'type', route: 'courses', message: 'synthetic text' } },
    { name: 'client_error', props: { kind: 'rejection', route: '#/blog/42', message: 'legacy details' } },
    { name: 'client_error', props: { kind: 'invented' } },
  ] }, BUYER)
  assert.equal(result.status, 200)
  const events = state.tables.events.filter(row => row.name === 'client_error')
  assert.deepEqual(events.map(row => [row.lesson_id, row.props]), [
    [null, { kind: 'error', code: 'type', route: 'courses' }],
    [null, { kind: 'rejection', code: 'unknown', route: 'other' }],
  ])
  const analytics = await call('admin_analytics', {}, ADMIN)
  assert.equal(analytics.status, 200)
  assert.deepEqual(analytics.body.client_errors, { last24h: 2, last7d: 2 })
  state.failNext = { table: 'events', op: 'select' }
  assert.equal((await call('admin_analytics', {}, ADMIN)).body.client_errors, null)
})

// ---------- Первое касание и воронка до замка (P0-05) ----------

// The marker of the migration 20261210143500_og_acquisition.sql. The clock moves so that the cached settings are re-read.
function acquisitionOn() {
  skew += 20_000
  state.tables.settings.push({ key: 'schema:og-acquisition-v1', value: true })
}
const NEWBIE = 4
AUTH[NEWBIE] = initData(person(NEWBIE, 'newbie'))
const acquisitionOf = (id) => (state.tables.acquisition ?? []).find((row) => row.user_id === id)
const eventsNamed = (id, name) => state.tables.events.filter((row) => row.user_id === id && row.name === name)
const startUpdate = (id, text) => ({ message: { chat: { id, type: 'private' }, from: { id }, text } })
const memberUpdate = (id, oldStatus, newStatus, inviteName) => ({ chat_member: { chat: { id: CHANNEL, type: 'channel' }, from: { id }, date: 1,
  old_chat_member: { status: oldStatus, user: { id } }, new_chat_member: { status: newStatus, user: { id } }, ...(inviteName ? { invite_link: { invite_link: 'https://t.me/+x', name: inviteName } } : {}) } })

test('boot writes the first touch once and a later boot with another tag does not overwrite it', async () => {
  acquisitionOn()
  assert.equal((await call('boot', { sp: 'g_warmup', src: 'ig', k: '3fa1' }, BUYER)).body.status, 'ok')
  assert.deepEqual({ ...acquisitionOf(BUYER), first_seen_at: undefined, subscribed_at: undefined },
    { user_id: BUYER, first_tag: 'ig', first_code: '3fa1', first_route: 'g_warmup', first_seen_at: undefined, gate_seen_at: null, subscribed_at: undefined })
  assert.ok(acquisitionOf(BUYER).subscribed_at, 'an open without the lock still marks the first pass into the app')
  assert.equal(eventsNamed(BUYER, 'gate_pass').length, 0, 'no lock, no gate_pass')
  assert.equal((await call('boot', { sp: 'l15', src: 'fb', k: 'zzzz', force: true }, BUYER)).body.status, 'ok')
  assert.equal(state.tables.acquisition.length, 1)
  assert.equal(acquisitionOf(BUYER).first_tag, 'ig')
  assert.equal(acquisitionOf(BUYER).first_code, '3fa1')
  // Values outside the alphabet are dropped; the referral id never reaches the stored route.
  assert.equal((await call('boot', { sp: 'g_warmup_r2', src: 'instagram', k: '<script>' }, OTHER)).body.status, 'ok')
  assert.deepEqual([acquisitionOf(OTHER).first_tag, acquisitionOf(OTHER).first_code, acquisitionOf(OTHER).first_route], [null, null, 'g_warmup'])
  assert.equal(state.tables.users.find((u) => u.id === OTHER).referred_by, BUYER, 'the referral still works')
  assert.equal((await call('boot', { sp: 'what?is_this', src: 'unknown' }, ADMIN)).body.status, 'ok')
  assert.deepEqual([acquisitionOf(ADMIN).first_tag, acquisitionOf(ADMIN).first_route], ['unknown', null])
})

test('a person who pressed START and opened the app from the menu gets the first touch of the bot', async () => {
  acquisitionOn()
  assert.equal(await hook(startUpdate(NEWBIE, '/start g_warmup_srcta_kab12')), 200)
  assert.equal((await call('boot', {}, NEWBIE)).body.status, 'ok')
  assert.deepEqual([acquisitionOf(NEWBIE).first_tag, acquisitionOf(NEWBIE).first_code, acquisitionOf(NEWBIE).first_route], ['ta', 'ab12', ''])
})

test('/start writes bot_contacts, a repeated /start increases starts and keeps the first touch', async () => {
  acquisitionOn()
  const contact = (id) => (state.tables.bot_contacts ?? []).find((row) => row.user_id === id)
  assert.equal(await hook(startUpdate(50, '/start g_warmup_srcig_k3fa1')), 200)
  assert.deepEqual({ ...contact(50), started_at: undefined, last_start_at: undefined }, { user_id: 50, first_tag: 'ig', first_code: '3fa1', route_kind: 'warmup', started_at: undefined, last_start_at: undefined, starts: 1 })
  // The app still receives the whole payload: it removes the tag and the code itself.
  assert.match(sent('sendMessage').at(-1).payload.reply_markup.inline_keyboard[0][0].web_app.url, /\?sp=g_warmup_srcig_k3fa1$/)
  assert.equal(await hook(startUpdate(50, '/start open_courses_start_srcfb')), 200)
  assert.equal(contact(50).starts, 2)
  assert.deepEqual([contact(50).first_tag, contact(50).first_code, contact(50).route_kind], ['ig', '3fa1', 'warmup'])
  assert.equal(await hook(startUpdate(51, '/start g_warmup_srcxx')), 200)
  assert.deepEqual([contact(51).first_tag, contact(51).route_kind], ['unknown', 'warmup'])
  assert.equal(await hook(startUpdate(52, '/start')), 200)
  assert.deepEqual([contact(52).first_tag, contact(52).first_code, contact(52).route_kind], [null, null, 'home'])
  // A failed write never costs the person the answer of the bot.
  const before = sent('sendMessage').length
  state.failNext = { rpc: 'og_bot_start' }
  assert.equal(await hook(startUpdate(53, '/start g_warmup_srcig')), 200)
  assert.equal(sent('sendMessage').length, before + 1)
  assert.equal(contact(53), undefined)
})

test('the gate event is written at most once a day per person and carries the tag and the code', async () => {
  acquisitionOn()
  replies.getChatMember = { ok: true, result: { status: 'left' } }
  const entry = { sp: 'g_warmup', src: 'ig', k: '3fa1' }
  assert.equal((await call('boot', entry, BUYER)).body.status, 'locked')
  assert.equal((await call('boot', { ...entry, force: true }, BUYER)).body.status, 'locked')
  assert.equal((await call('boot', { force: true }, BUYER)).body.status, 'locked')
  assert.deepEqual(eventsNamed(BUYER, 'gate').map((row) => row.props), [{ tag: 'ig', code: '3fa1' }])
  const seen = acquisitionOf(BUYER).gate_seen_at
  assert.ok(seen)
  eventsNamed(BUYER, 'gate')[0].created_at = new Date(Date.now() - 25 * 3600_000).toISOString()
  assert.equal((await call('boot', { force: true, src: 'tg' }, BUYER)).body.status, 'locked')
  assert.deepEqual(eventsNamed(BUYER, 'gate').map((row) => row.props), [{ tag: 'ig', code: '3fa1' }, { tag: 'tg', code: null }])
  assert.equal(acquisitionOf(BUYER).gate_seen_at, seen, 'the first lock date stays')
  // The first open after the lock: gate_pass once, subscribed_at once.
  replies.getChatMember = { ok: true, result: { status: 'member' } }
  assert.equal((await call('boot', { ...entry, force: true }, BUYER)).body.status, 'ok')
  assert.deepEqual(eventsNamed(BUYER, 'gate_pass').map((row) => row.props), [{ tag: 'ig', code: '3fa1' }])
  const passed = acquisitionOf(BUYER).subscribed_at
  assert.ok(passed)
  assert.equal((await call('boot', { force: true }, BUYER)).body.status, 'ok')
  assert.equal(eventsNamed(BUYER, 'gate_pass').length, 1)
  assert.equal(acquisitionOf(BUYER).subscribed_at, passed)
  // A database failure in the funnel never changes the answer.
  replies.getChatMember = { ok: true, result: { status: 'left' } }
  state.failNext = { rpc: 'og_gate_seen' }
  assert.equal((await call('boot', { force: true }, OTHER)).body.status, 'locked')
})

test('an Edge released before the migration keeps the old gate event and writes no acquisition', async () => {
  skew += 20_000 // re-read the settings without the marker
  replies.getChatMember = { ok: true, result: { status: 'left' } }
  assert.equal((await call('boot', { sp: 'g_warmup', src: 'ig', k: '3fa1' }, BUYER)).body.status, 'locked')
  assert.equal((await call('boot', { force: true }, BUYER)).body.status, 'locked')
  assert.deepEqual(eventsNamed(BUYER, 'gate').map((row) => row.props), [{ tag: 'ig', code: '3fa1' }, { tag: null, code: null }])
  assert.equal(await hook(startUpdate(50, '/start g_warmup_srcig')), 200)
  assert.equal(state.tables.acquisition, undefined)
  assert.equal(state.tables.bot_contacts, undefined)
  const health = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/health`))
  assert.equal((await health.json()).release.capabilities.includes('acquisition_v1'), false)
  acquisitionOn()
  const ready = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/health`))
  assert.equal((await ready.json()).release.capabilities.includes('acquisition_v1'), true)
})

test('joining the channel writes channel_join with the campaign code of a named invite link', async () => {
  await everyoneBoots()
  assert.equal(await hook(memberUpdate(BUYER, 'left', 'member', '3fa1')), 200)
  assert.deepEqual(eventsNamed(BUYER, 'channel_join').map((row) => row.props), [{ code: '3fa1' }])
  assert.equal(await hook(memberUpdate(BUYER, 'member', 'administrator')), 200)
  assert.equal(eventsNamed(BUYER, 'channel_join').length, 1, 'a role change is not a join')
  assert.equal(await hook(memberUpdate(OTHER, 'kicked', 'member', 'Реклама декабря')), 200)
  assert.deepEqual(eventsNamed(OTHER, 'channel_join').map((row) => row.props), [{}], 'a link name that is not a code is not stored')
  assert.equal(await hook(memberUpdate(OTHER, 'member', 'left')), 200)
  assert.equal(state.tables.users.find((u) => u.id === OTHER).subscribed, false)
  assert.equal(await hook(memberUpdate(999, 'left', 'member', '3fa1')), 200)
  assert.equal(eventsNamed(999, 'channel_join').length, 0, 'someone who never opened the app has no users row')
})

test('track_locked takes only the lock events, works without the subscription and has its own quota', async () => {
  await everyoneBoots()
  state.tables.users.find((u) => u.id === BUYER).subscribed = false
  replies.getChatMember = { ok: true, result: { status: 'left' } }
  const events = [
    { name: 'gate_view', props: { source: 'instagram', route: 'warmup', email: 'a@b.c' } },
    { name: 'gate_check', props: { source: 'instagram', result: 'locked' } },
    { name: 'gate_subscribe_click', props: { source: 'instagram' } },
    { name: 'gate_pass', props: { tag: 'ig' } },
    { name: 'guide_try', props: { guide_id: 'first-request', content_version: 'v2' } },
    { name: 'share', props: {} },
  ]
  assert.deepEqual(await call('track_locked', { events }, BUYER), { status: 200, body: { ok: true } })
  assert.deepEqual(state.tables.events.filter((row) => row.user_id === BUYER && row.name.startsWith('gate')).map((row) => [row.name, row.props]), [
    ['gate_view', { source: 'instagram', route: 'warmup' }],
    ['gate_check', { source: 'instagram', result: 'locked' }],
    ['gate_subscribe_click', { source: 'instagram' }],
  ])
  assert.deepEqual(await call('track', { events }, BUYER), { status: 403, body: { error: 'locked' } }, 'track still needs the subscription')
  assert.equal((await call('track_locked', { events }, NEWBIE)).status, 401, 'no users row yet')
  assert.equal((await call('track_locked', { events: [] }, NEWBIE)).status, 200)
  assert.equal((await call('track_locked', { events })).status, 401)
  // The server never takes the server-only events from a subscribed client either.
  await call('track', { events: [{ name: 'gate_pass', props: {} }, { name: 'channel_join', props: {} }, { name: 'gate', props: {} }] }, OTHER)
  assert.equal(state.tables.events.filter((row) => row.user_id === OTHER && ['gate_pass', 'channel_join', 'gate'].includes(row.name)).length, 0)
  let last
  for (let i = 0; i < 30; i += 1) last = await call('track_locked', { events: [{ name: 'gate_view', props: {} }] }, ADMIN)
  assert.equal(last.status, 200)
  assert.deepEqual(await call('track_locked', { events: [{ name: 'gate_view', props: {} }] }, ADMIN), { status: 429, body: { error: 'rate_limited' } })
})

// ---------- Замок, бот и купленные курсы (P0-06) ----------

const settingsSet = (key, value) => {
  skew += 20_000
  state.tables.settings = state.tables.settings.filter((row) => row.key !== key).concat(value === undefined ? [] : [{ key, value }])
}
const leaves = (id) => {
  state.tables.users.find((u) => u.id === id).subscribed = false
  replies.getChatMember = { ok: true, result: { status: 'left' } }
}
const keyboard = (message) => message.payload.reply_markup.inline_keyboard

test('/start opens with the promise of the link, keeps the route in the button and the chat menu, and offers the channel', async () => {
  settingsSet('channel_invite', 'https://t.me/+invite')
  assert.equal(await hook(startUpdate(50, '/start g_warmup_srcig')), 200)
  const [reply] = sent('sendMessage')
  assert.match(reply.payload.text, /^AI-разминка готова: 5 заданий за 2 минуты/, 'the reply starts with what the person came for')
  assert.doesNotMatch(reply.payload.text, /[—–]/)
  assert.match(reply.payload.text, /подписчикам канала с новостями об ИИ/)
  assert.deepEqual(keyboard(reply).map((row) => row.map((button) => Object.keys(button).sort().join(','))), [['text,web_app'], ['text,url']])
  assert.equal(keyboard(reply)[0][0].text, 'Начать разминку')
  assert.equal(keyboard(reply)[0][0].web_app.url, 'https://app.example/?sp=g_warmup_srcig')
  assert.deepEqual(keyboard(reply)[1][0], { text: 'Подписаться на канал', url: 'https://t.me/+invite' })
  const [menu] = sent('setChatMenuButton')
  assert.deepEqual(menu.payload, { chat_id: 50, menu_button: { type: 'web_app', text: 'OG CRE8R²', web_app: { url: 'https://app.example/?sp=g_warmup_srcig' } } })
  // Without a payload the global menu button stays; without an invite link the public channel is offered.
  calls.length = 0
  settingsSet('channel_invite', undefined)
  assert.equal(await hook(startUpdate(51, '/start')), 200)
  assert.match(sent('sendMessage')[0].payload.text, /^Научись работать с ИИ на практике/)
  assert.equal(keyboard(sent('sendMessage')[0])[0][0].web_app.url, 'https://app.example')
  assert.equal(keyboard(sent('sendMessage')[0])[1][0].url, 'https://t.me/OGCRE8R')
  assert.equal(sent('setChatMenuButton').length, 0)
  // Each kind of link names its own first step.
  for (const [payload, start, button] of [['g_first-request', /^Пять бесплатных разборов/, 'Открыть разборы'], ['l42_r7', /^Новость об ИИ/, 'Читать новость'],
    ['c5', /^Курс с практикой/, 'Открыть курс'], ['open_courses_og-practice_media', /^Курс с практикой/, 'Открыть курс'], ['open_courses', /^Курсы с практикой/, 'Смотреть курсы']]) {
    calls.length = 0
    assert.equal(await hook(startUpdate(52, `/start ${payload}`)), 200)
    assert.match(sent('sendMessage')[0].payload.text, start, payload)
    assert.equal(keyboard(sent('sendMessage')[0])[0][0].text, button, payload)
  }
  // A known subscriber gets the promise and the app button only.
  await everyoneBoots()
  assert.equal(await hook(startUpdate(BUYER, '/start g_warmup')), 200)
  const known = sent('sendMessage')[0]
  assert.doesNotMatch(known.payload.text, /подписчикам/)
  assert.equal(keyboard(known).length, 1)
})

test('a buyer without the subscription keeps lessons and progress of the paid course and nothing else', async () => {
  await everyoneBoots()
  state.tables.courses.push({ id: 3, title: 'Чужой курс', subtitle: '', price_stars: 300, invite_unlock: 0, published: true, position: 2 })
  state.tables.lessons.push(
    { id: 12, kind: 'lesson', title: 'Новость', course_id: null, free_preview: false, published: true, xp: 10, quiz: [] },
    { id: 13, kind: 'lesson', title: 'Пробный урок чужого курса', course_id: 3, free_preview: true, published: true, xp: 10, quiz: [] },
    { id: 14, kind: 'lesson', title: 'Черновик курса', course_id: 1, free_preview: false, published: false, xp: 10, quiz: [] },
  )
  assert.equal(await hook(paidUpdate(BUYER, 1, 'ch-paid')), 200)
  leaves(BUYER)
  leaves(OTHER)
  // The paid course: reading and progress.
  assert.equal((await call('lesson', { id: 10 }, BUYER)).status, 200)
  assert.equal((await call('lesson', { id: 11 }, BUYER)).status, 200)
  const done = await call('complete', { id: 10, answers: [] }, BUYER)
  assert.equal(done.status, 200)
  assert.equal(done.body.already, false)
  assert.ok(state.tables.progress.some((p) => p.user_id === BUYER && p.lesson_id === 10))
  assert.deepEqual(await call('lesson', { id: 14 }, BUYER), { status: 404, body: { error: 'not_found' } }, 'a draft stays hidden')
  // Everything else is behind the lock, exactly as before.
  for (const [route, body] of [['lesson', { id: 12 }], ['lesson', { id: 13 }], ['lesson', { id: 999 }], ['complete', { id: 12, answers: [] }], ['quiz_start', { id: 13 }],
    ['like', { id: 10 }], ['daily', {}], ['top', {}], ['blog_feed', {}], ['track', { events: [] }], ['course_invoice', { id: 3 }], ['share_message', { kind: 'lesson', lesson_id: 10 }], ['admin_list', {}]]) {
    assert.deepEqual(await call(route, body, BUYER), { status: 403, body: { error: 'locked' } }, `${route} ${JSON.stringify(body)}`)
  }
  // Without a purchase nothing opens.
  for (const id of [10, 11, 12]) assert.deepEqual(await call('lesson', { id }, OTHER), { status: 403, body: { error: 'locked' } })
  assert.deepEqual(await call('complete', { id: 11, answers: [] }, OTHER), { status: 403, body: { error: 'locked' } })
  // The old client gets the lock; the new one gets the reduced app with the paid course only.
  assert.equal((await call('boot', { force: true }, BUYER)).body.status, 'locked')
  const reduced = await call('boot', { force: true, paid_scope: true }, BUYER)
  assert.equal(reduced.body.status, 'ok')
  assert.equal(reduced.body.scope, 'paid')
  assert.deepEqual(reduced.body.courses.map((c) => [c.id, c.access]), [[1, true]])
  assert.deepEqual(reduced.body.feed.map((l) => l.id).sort(), [10, 11])
  assert.equal(reduced.body.feed.find((l) => l.id === 10).completed, true)
  assert.equal(reduced.body.advent, null)
  assert.equal(reduced.body.me.is_admin, false)
  assert.deepEqual(await call('boot', { force: true, paid_scope: true }, OTHER).then((r) => r.body.status), 'locked')
  // A subscriber with the same purchase gets the whole app as before.
  replies.getChatMember = { ok: true, result: { status: 'member' } }
  const full = await call('boot', { force: true, paid_scope: true }, BUYER)
  assert.equal(full.body.status, 'ok')
  assert.equal(full.body.scope, undefined)
  assert.deepEqual(full.body.courses.map((c) => c.id), [1, 2, 3])
})

test('only Stars and the author grant keep a course after unsubscribing; invites, Advent and a refund do not', async () => {
  await everyoneBoots()
  leaves(BUYER)
  for (const source of ['invites', 'advent']) {
    state.tables.course_access = [{ user_id: BUYER, course_id: 1, source, manual_source: source }]
    assert.deepEqual(await call('lesson', { id: 10 }, BUYER), { status: 403, body: { error: 'locked' } }, source)
    assert.equal((await call('boot', { force: true, paid_scope: true }, BUYER)).body.status, 'locked', source)
  }
  state.tables.course_access = [{ user_id: BUYER, course_id: 1, source: 'admin', manual_source: 'admin' }]
  assert.equal((await call('lesson', { id: 10 }, BUYER)).status, 200, 'a manual grant by the author is a paid access')
  state.tables.course_access = []
  assert.deepEqual(await call('lesson', { id: 10 }, BUYER), { status: 403, body: { error: 'locked' } }, 'a refunded purchase no longer counts')
  // A failed read of the purchases is an error, not a lock and not a pass.
  state.tables.course_access = [{ user_id: BUYER, course_id: 1, source: 'stars', manual_source: null }]
  state.failNext = { table: 'course_access', op: 'select' }
  assert.deepEqual(await call('lesson', { id: 10 }, BUYER), { status: 500, body: { error: 'db' } })
})

test('a failed membership check of a non-subscriber says unavailable instead of «not in the channel»', async () => {
  await everyoneBoots()
  leaves(OTHER)
  replies.getChatMember = { ok: false, description: 'Internal Server Error', error_code: 500 }
  assert.deepEqual((await call('boot', { force: true }, OTHER)).body, { status: 'locked', check: 'unavailable', channel: { title: 'Канал', invite: null }, bot: { username: 'test_bot', main_app: false } })
  assert.equal(state.tables.users.find((u) => u.id === OTHER).subscribed, false, 'the failure changes nothing in the database')
  replies.getChatMember = { ok: true, result: { status: 'left' } }
  assert.equal((await call('boot', { force: true }, OTHER)).body.check, undefined, 'a real answer is a plain lock')
  // A confirmed subscriber keeps the grace period as before.
  replies.getChatMember = { ok: false, description: 'Internal Server Error', error_code: 500 }
  assert.equal((await call('boot', { force: true }, BUYER)).body.status, 'ok')
})

test('the invoice keeps whole words in the title and names the lessons and the project', async () => {
  await everyoneBoots()
  state.tables.courses[0].title = 'Монтаж видео: от референса до финального кадра'
  state.tables.lessons.push({ id: 15, kind: 'lesson', title: 'Ещё урок', course_id: 1, free_preview: false, published: true, xp: 10, quiz: [] })
  assert.equal((await call('course_invoice', { id: 1 }, BUYER)).status, 200)
  const [invoice] = sent('createInvoiceLink')
  assert.equal(invoice.payload.title, 'Монтаж видео')
  assert.equal(invoice.payload.description, 'Монтаж видео: от референса до финального кадра. 3 урока и итоговый проект')
})

test('the purchase message is a receipt, /paysupport lists the payments, joining the channel brings the person back', async () => {
  await everyoneBoots()
  const update = paidUpdate(BUYER, 1, 'stxPAYMENTCHARGE12345678')
  update.message.date = Date.UTC(2026, 11, 10, 9, 0) / 1000
  assert.equal(await hook(update), 200)
  const receipt = sent('sendMessage').at(-1)
  assert.match(receipt.payload.text, /Курс <b>«Платный курс»<\/b> открыт\./)
  assert.match(receipt.payload.text, /Оплачено: 500 ⭐, 10\.12\.2026/)
  assert.match(receipt.payload.text, /Номер платежа: …12345678/)
  assert.match(receipt.payload.text, /\/paysupport/)
  assert.doesNotMatch(receipt.payload.text, /квиз|профил|[—–]/i)
  assert.equal(keyboard(receipt)[0][0].web_app.url, 'https://app.example/?sp=c1')
  state.tables.payments.find((p) => p.charge_id === 'stxPAYMENTCHARGE12345678').created_at = '2026-12-10T09:00:00Z'
  calls.length = 0
  assert.equal(await hook(startUpdate(BUYER, '/paysupport')), 200)
  const support = sent('sendMessage')[0].payload.text
  assert.match(support, /• «Платный курс», 500 ⭐, 10\.12\.2026, номер …12345678: оплачено/)
  assert.match(support, /@elazart/)
  assert.doesNotMatch(support, /[—–]/)
  calls.length = 0
  assert.equal(await hook(startUpdate(OTHER, '/paysupport')), 200)
  assert.match(sent('sendMessage')[0].payload.text, /^Вопрос по оплате\? Напиши @elazart/)
  // Joining: the bot writes once per join, with the app button.
  calls.length = 0
  assert.equal(await hook(memberUpdate(OTHER, 'left', 'member')), 200)
  const joined = sent('sendMessage')
  assert.equal(joined.length, 1)
  assert.equal(joined[0].payload.chat_id, OTHER)
  assert.match(joined[0].payload.text, /^Подписка есть, открывай/)
  assert.deepEqual(keyboard(joined[0]), [[{ text: 'Открыть OG CRE8R²', web_app: { url: 'https://app.example' } }]])
  assert.equal(await hook(memberUpdate(OTHER, 'member', 'administrator')), 200)
  assert.equal(await hook(memberUpdate(OTHER, 'member', 'left')), 200)
  assert.equal(sent('sendMessage').length, 1, 'a role change or leaving sends nothing')
})

test('join requests are approved only when the owner turns it on, and only for the bound channel', async () => {
  const request = (chat) => ({ chat_join_request: { chat: { id: chat, type: 'channel' }, from: { id: OTHER }, user_chat_id: OTHER, date: 1 } })
  assert.equal(await hook(request(CHANNEL)), 200)
  assert.equal(sent('approveChatJoinRequest').length, 0, 'off by default')
  settingsSet('auto_approve_join', true)
  assert.equal(await hook(request(-999)), 200)
  assert.equal(sent('approveChatJoinRequest').length, 0, 'another chat')
  assert.equal(await hook(request(CHANNEL)), 200)
  assert.deepEqual(sent('approveChatJoinRequest').map((c) => c.payload), [{ chat_id: CHANNEL, user_id: OTHER }])
})

test('setup writes the bot profile from the shared copy and asks Telegram for join requests', async () => {
  setupSecret = 'test-setup-secret'
  const res = await handler(new Request(`${SUPABASE_URL}/functions/v1/api/setup`, { method: 'POST', headers: { 'x-setup-secret': setupSecret } }))
  setupSecret = undefined
  assert.equal(res.status, 200)
  assert.equal((await res.json()).description, true)
  assert.ok(sent('setWebhook')[0].payload.allowed_updates.includes('chat_join_request'))
  assert.match(sent('setMyShortDescription')[0].payload.short_description, /ИИ/)
  assert.match(sent('setMyDescription')[0].payload.description, /ИИ/)
  for (const method of ['setMyShortDescription', 'setMyDescription', 'setMyCommands', 'setChatMenuButton']) {
    assert.doesNotMatch(JSON.stringify(sent(method)[0].payload), /[—–]/, method)
  }
})

for (const { name, fn } of tests) {
  await nodeTest(name, async () => {
    seed()
    await fn()
  })
}
