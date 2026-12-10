import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { scanText } from '../scripts/copy-slop.mjs'
import * as copy from '../supabase/functions/_shared/bot-copy.ts'
import { entryIntent, PUBLIC_CHANNEL_URL } from '../supabase/functions/_shared/entry-intent.ts'
import { ogPracticeCourses } from '../src/lib/og-practice.ts'

const { TELEGRAM_LIMITS: LIMIT } = copy
const DASHES = /[–—]/
const PAYLOADS = ['', 'g_warmup', 'g_warmup_srcig', 'g_warmup_r42_srcig_k3fa1', 'g_first-request', 'open_courses_start', 'open_courses_start_warmup', 'l42', 'l42_r7', 'open_blog_42',
 'c5', 'open_courses_og-practice_media', 'open_courses_og-practice_video-editing-workshop', 'open_courses', 'r42', 'advent', 'certifications', 'garbage!!']
const titles = ogPracticeCourses.map(course => course.title)
const longTitle = 'Очень длинное название курса '.repeat(30)
const payments = [
 { title: longTitle, stars: 250, paidAt: '2026-12-10T09:00:00Z', charge: 'stxCHARGE0001', refunded: false, refundPending: false },
 { title: 'Монтаж видео: от референса до финального кадра', stars: 500, paidAt: '2026-12-01T22:30:00Z', charge: 'stxCHARGE0002', refunded: true, refundPending: false },
 { title: 'AI GameDev Starter', stars: 120, paidAt: '2026-11-01T00:00:00Z', charge: 'stxCHARGE0003', refunded: false, refundPending: true },
 { title: 'Четвёртый не показывается', stars: 1, paidAt: '2026-10-01T00:00:00Z', charge: 'stxCHARGE0004', refunded: false, refundPending: false },
]

/** Every text the bot can send, with the limit it must fit. */
function allTexts() {
 const out = [
  ['short description', copy.SHORT_DESCRIPTION, LIMIT.shortDescription],
  ['description', copy.DESCRIPTION, LIMIT.description],
  ['joined', copy.JOINED_TEXT, LIMIT.message],
  ...[copy.MENU_BUTTON, copy.SUBSCRIBE_BUTTON, copy.OPEN_APP_BUTTON, copy.START_COURSE_BUTTON].map(text => ['button', text, LIMIT.button]),
  ...copy.COMMANDS.map(c => ['command ' + c.command, c.description, LIMIT.commandDescription]),
  ['receipt', copy.openedText(longTitle, { stars: 250, paidAt: Date.now(), charge: 'x'.repeat(200) }), LIMIT.message],
  ['opened', copy.openedText('Курс'), LIMIT.message],
  ['paysupport', copy.paySupportText(payments), LIMIT.message],
  ['paysupport empty', copy.paySupportText([]), LIMIT.message],
 ]
 for (const payload of PAYLOADS) for (const subscribed of [false, true]) {
  const reply = copy.startReply(payload, { subscribed })
  out.push([`start ${payload} ${subscribed}`, reply.text, LIMIT.message], [`start button ${payload}`, reply.button, LIMIT.button])
 }
 for (const title of [...titles, longTitle, 'Слово'.repeat(20)]) {
  out.push([`invoice title ${title}`, copy.invoiceTitle(title), LIMIT.invoiceTitle], [`invoice description ${title}`, copy.invoiceDescription(title, 6, 'подзаголовок'), LIMIT.invoiceDescription])
 }
 return out
}

test('no bot text has a long or a middle dash and every text fits the Bot API limit', () => {
 for (const [name, text, limit] of allTexts()) {
  assert.equal(typeof text, 'string', name)
  assert.ok(text.length > 0, `${name} is empty`)
  assert.ok(text.length <= limit, `${name}: ${text.length} > ${limit}`)
  assert.doesNotMatch(text, DASHES, name)
 }
 for (const c of copy.COMMANDS) assert.match(c.command, /^[a-z0-9_]{1,32}$/)
})

test('the module itself carries no stock phrases or long dashes', () => {
 for (const file of ['../supabase/functions/_shared/bot-copy.ts', '../supabase/functions/_shared/entry-intent.ts']) {
  const hits = scanText(readFileSync(new URL(file, import.meta.url), 'utf8'), { code: true }).hits
  assert.deepEqual(hits.map(hit => `${hit.line} [${hit.kind}] ${hit.context}`), [], file)
 }
})

test('the reply to /start opens with the promise of the link, names AI and is honest about the channel', () => {
 const expected = { g_warmup_srcig: /^AI-разминка готова: 5 заданий за 2 минуты/, 'g_first-request': /^Пять бесплатных разборов/, l42_r7: /^Новость об ИИ/,
  c5: /^Курс с практикой/, open_courses: /^Курсы с практикой/, '': /^Научись работать с ИИ на практике/ }
 for (const [payload, start] of Object.entries(expected)) {
  const { text } = copy.startReply(payload)
  assert.match(text, start, payload)
  assert.match(text, /подписчикам канала с новостями об ИИ\. Подписка бесплатная/, payload)
  assert.doesNotMatch(copy.startReply(payload, { subscribed: true }).text, /подписчикам|Подписка/, payload)
 }
 assert.equal(copy.startReply('g_warmup_srcig').button, 'Начать разминку')
 assert.match(copy.SHORT_DESCRIPTION, /ИИ/)
 assert.match(copy.DESCRIPTION, /ИИ/)
})

test('the entry intent reads every promised route the same way for the bot and the lock', () => {
 const kinds = Object.fromEntries(PAYLOADS.map(payload => [payload, entryIntent(payload).kind]))
 assert.deepEqual(kinds, {
  '': 'home', g_warmup: 'warmup', g_warmup_srcig: 'warmup', g_warmup_r42_srcig_k3fa1: 'warmup', 'g_first-request': 'guide', open_courses_start: 'guide', open_courses_start_warmup: 'warmup',
  l42: 'news', l42_r7: 'news', open_blog_42: 'news', c5: 'course', 'open_courses_og-practice_media': 'course', 'open_courses_og-practice_video-editing-workshop': 'course',
  open_courses: 'courses', r42: 'home', advent: 'home', certifications: 'home', 'garbage!!': 'home',
 })
 assert.deepEqual(entryIntent('open_courses_og-practice_media_media-intro'), { kind: 'course', invited: false, courseKey: 'media', courseId: null })
 assert.deepEqual(entryIntent('c5_r7'), { kind: 'course', invited: true, courseKey: null, courseId: 5 })
 assert.equal(entryIntent('g_warmup_r42_srcig').invited, true)
 assert.equal(entryIntent('g_warmup_srcig').invited, false)
 assert.equal(entryIntent(undefined).kind, 'home')
 assert.match(PUBLIC_CHANNEL_URL, /^https:\/\/t\.me\/[A-Za-z0-9_]{5,32}$/)
})

test('the invoice title never ends inside a word for any of the seven courses', () => {
 assert.equal(titles.length, 7)
 for (const title of titles) {
  const short = copy.invoiceTitle(title)
  assert.ok(short.length <= 32, short)
  const words = short.replace(/…$/, '').split(' ')
  const source = title.split(/[\s:]+/).filter(Boolean)
  words.forEach((word, index) => assert.equal(word.replace(/:$/, ''), source[index], `${title} -> ${short}`))
  assert.doesNotMatch(short, /[\s,.;:!?-]$/)
 }
 assert.deepEqual(titles.map(copy.invoiceTitle), ['Основы ИИ и инструменты', 'Текст и исследования с ИИ', 'Медиа с ИИ', 'Вайбкодинг', 'Автоматизация с ИИ', 'AI GameDev Starter', 'Монтаж видео'])
 assert.equal(copy.invoiceTitle('Очень длинное название курса без двоеточия вообще'), 'Очень длинное название курса…')
 assert.equal(copy.invoiceTitle('Сверхдлинноесловобезпробеловкотороененапишешь'), 'Сверхдлинноесловобезпробеловкот…')
 assert.equal(copy.invoiceDescription('Основы ИИ и инструменты', 6, ''), '6 уроков и итоговый проект')
 assert.equal(copy.invoiceDescription('Медиа с ИИ: изображения, видео и звук', 1, ''), 'Медиа с ИИ: изображения, видео и звук. 1 урок и итоговый проект')
 assert.equal(copy.invoiceDescription('Курс', 22, ''), '22 урока и итоговый проект')
 assert.equal(copy.invoiceDescription('Курс', 0, 'Старый подзаголовок'), 'Старый подзаголовок')
})

test('the receipt and /paysupport give the amount, the local date and the end of the charge ID', () => {
 const receipt = copy.openedText('<Курс & co>', { stars: 500, paidAt: '2026-12-10T21:30:00Z', charge: 'stxABCDEF1234567890', offsetMinutes: 300 })
 assert.match(receipt, /^Курс <b>«&lt;Курс &amp; co&gt;»<\/b> открыт\./)
 assert.match(receipt, /Оплачено: 500 ⭐, 11\.12\.2026/, 'the date of the buyer, not of the server')
 assert.match(receipt, /Номер платежа: …34567890/)
 assert.match(receipt, /\/paysupport/)
 assert.doesNotMatch(receipt, /квиз|профил/i)
 assert.doesNotMatch(copy.openedText('Курс'), /Оплачено|Номер платежа/, 'a manual grant has no receipt')
 const support = copy.paySupportText(payments)
 assert.equal(support.split('\n').filter(line => line.startsWith('• ')).length, 3)
 assert.match(support, /звёзды возвращены/)
 assert.match(support, /возврат в обработке/)
 assert.match(support, /@elazart/)
 assert.equal(copy.chargeTail(''), '')
 assert.equal(copy.formatDay('not a date'), '')
})
