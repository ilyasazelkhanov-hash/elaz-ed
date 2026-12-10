/**
 * Every text the bot sends, in one place: the reply to /start, the button labels, the bot profile,
 * /paysupport, the receipt after a purchase and the note after joining the channel.
 * Plain hyphens only (no long dash), «ты», and the limits of the Bot API are checked by tests/bot-copy.test.mjs.
 */
import { entryIntent, type EntryIntentKind } from './entry-intent.ts'

/** Bot API limits the texts must fit. */
export const TELEGRAM_LIMITS = {
 message: 4096,
 shortDescription: 120,
 description: 512,
 commandDescription: 256,
 button: 64,
 invoiceTitle: 32,
 invoiceDescription: 255,
} as const

export const SUPPORT_USERNAME = 'elazart'
export const MENU_BUTTON = 'OG CRE8R²'
export const SUBSCRIBE_BUTTON = 'Подписаться на канал'
export const OPEN_APP_BUTTON = 'Открыть OG CRE8R²'
export const START_COURSE_BUTTON = 'Начать курс'

export const SHORT_DESCRIPTION = 'Научись работать с ИИ на практике: разминка за 2 минуты, 5 бесплатных разборов и новости об ИИ.'
export const DESCRIPTION = [
 'OG CRE8R² учит работать с ИИ на практике.',
 '',
 '• AI-разминка: 5 заданий за 2 минуты',
 '• 5 бесплатных разборов с заданиями',
 '• Новости об ИИ с примерами',
 '• Курсы с итоговым проектом за звёзды Telegram',
 '',
 'Нажми START: бот пришлёт кнопку приложения. Приложение открывается подписчикам бесплатного канала с новостями об ИИ.',
].join('\n')

export const COMMANDS = [
 { command: 'start', description: 'Открыть OG CRE8R²' },
 { command: 'profile', description: 'Мой прогресс' },
 { command: 'news', description: 'Три свежие новости' },
 { command: 'paysupport', description: 'Вопрос по оплате' },
]

/** The reply to /start opens with what the link promised; the button names the same thing. */
const START: Record<EntryIntentKind, { text: string; button: string }> = {
 warmup: { text: 'AI-разминка готова: 5 заданий за 2 минуты. В конце увидишь, с какого разбора тебе лучше начать.', button: 'Начать разминку' },
 guide: { text: 'Пять бесплатных разборов по 5 минут: соберёшь запрос из блоков, найдёшь выдуманное в ответе ИИ и выберешь инструмент под задачу.', button: 'Открыть разборы' },
 news: { text: 'Новость об ИИ коротко и с примером, как применить её в работе.', button: 'Читать новость' },
 course: { text: 'Курс с практикой и итоговым проектом. Программа курса и доступ к нему в приложении.', button: 'Открыть курс' },
 courses: { text: 'Курсы с практикой: от основ ИИ до автоматизации и вайбкодинга. Каждый заканчивается итоговым проектом.', button: 'Смотреть курсы' },
 home: { text: 'Научись работать с ИИ на практике: разминка за 2 минуты, 5 бесплатных разборов, новости об ИИ с примерами и курсы с итоговым проектом.', button: OPEN_APP_BUTTON },
}
const GATE_NOTE = 'Приложение открывается подписчикам канала с новостями об ИИ. Подписка бесплатная, кнопка ниже.'

/** subscribed: the person is known to be in the channel, so the reply drops the note about the subscription. */
export function startReply(payload: string, { subscribed = false }: { subscribed?: boolean } = {}) {
 const copy = START[entryIntent(payload).kind]
 return { text: subscribed ? copy.text : `${copy.text}\n\n${GATE_NOTE}`, button: copy.button }
}

export const JOINED_TEXT = 'Подписка есть, открывай. Разминка, разборы и новости об ИИ ждут в приложении.'

const two = (value: number) => String(value).padStart(2, '0')
/** The date as the person sees it: their stored offset in minutes, Moscow time when it is unknown. */
export function formatDay(value: string | number | Date, offsetMinutes = 180) {
 const at = new Date(new Date(value).getTime() + offsetMinutes * 60_000)
 return Number.isFinite(at.getTime()) ? `${two(at.getUTCDate())}.${two(at.getUTCMonth() + 1)}.${at.getUTCFullYear()}` : ''
}

/** The end of the Telegram charge ID: enough to find the payment, short enough to read aloud. */
export function chargeTail(charge: unknown) {
 const value = String(charge ?? '').replace(/[^\w-]/g, '')
 return value ? `…${value.slice(-8)}` : ''
}

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export type Receipt = { stars: number; paidAt: string | number | Date; charge: string; offsetMinutes?: number }

/** The message after access opens. A purchase adds the receipt: amount, date, the end of the charge ID and /paysupport. HTML. */
export function openedText(title: string, receipt: Receipt | null = null) {
 const lines = [`Курс <b>«${escapeHtml(String(title).slice(0, 200))}»</b> открыт.`, '', 'Все уроки курса ждут тебя в разделе «Курсы».']
 if (receipt) {
  lines.push('', `Оплачено: ${receipt.stars} ⭐, ${formatDay(receipt.paidAt, receipt.offsetMinutes)}`, `Номер платежа: ${chargeTail(receipt.charge)}`, 'Вопрос по оплате: /paysupport')
 }
 return lines.join('\n')
}

export type PaymentLine = { title: string; stars: number; paidAt: string; charge: string; refunded: boolean; refundPending: boolean }

/** /paysupport: the last purchases with their numbers, then whom to write. Plain text. */
export function paySupportText(payments: PaymentLine[], offsetMinutes = 180) {
 const contact = `Если что-то не так, напиши @${SUPPORT_USERNAME} и пришли номер платежа из списка. Если курс не открылся, вернём звёзды.`
 if (!payments.length) return `Вопрос по оплате? Напиши @${SUPPORT_USERNAME}: название курса, дату и номер платежа из сообщения об оплате. Если курс не открылся, вернём звёзды.`
 const status = (p: PaymentLine) => p.refunded ? 'звёзды возвращены' : p.refundPending ? 'возврат в обработке' : 'оплачено'
 const rows = payments.slice(0, 3).map(p => '• ' + [`«${String(p.title).slice(0, 80)}»`, `${p.stars} ⭐`, formatDay(p.paidAt, offsetMinutes), `номер ${chargeTail(p.charge)}`].filter(Boolean).join(', ') + `: ${status(p)}`)
 return ['Твои последние оплаты:', '', ...rows, '', contact].join('\n')
}

const lessonsWord = (n: number) => {
 const mod10 = n % 10, mod100 = n % 100
 if (mod10 === 1 && mod100 !== 11) return 'урок'
 if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'урока'
 return 'уроков'
}

/**
 * Telegram allows 32 characters in an invoice title. A longer name keeps its part before the colon
 * («Монтаж видео: от референса до…» becomes «Монтаж видео»), otherwise it is cut at a word boundary, never inside a word.
 */
export function invoiceTitle(title: unknown) {
 const full = String(title ?? '').replace(/\s+/g, ' ').trim() || 'Курс'
 const limit = TELEGRAM_LIMITS.invoiceTitle
 if (full.length <= limit) return full
 const head = full.split(':')[0].trim()
 if (head && head.length <= limit && head.length < full.length) return head
 const words = full.split(' ')
 let out = ''
 for (const word of words) {
  const next = out ? `${out} ${word}` : word
  if (next.length > limit - 1) break
  out = next
 }
 out = out.replace(/[\s,.;:!?-]+$/, '')
 return out ? `${out}…` : `${full.slice(0, limit - 1)}…`
}

/** «N уроков и итоговый проект»; a shortened title puts the full name first. Without a lesson count the old subtitle stays. */
export function invoiceDescription(title: unknown, lessons: number, fallback: unknown) {
 const full = String(title ?? '').replace(/\s+/g, ' ').trim()
 const short = invoiceTitle(full)
 const body = lessons > 0 ? `${lessons} ${lessonsWord(lessons)} и итоговый проект` : String(fallback || full).trim()
 const text = short !== full && full ? `${full}. ${body}` : body
 return (text || 'Доступ к курсу').slice(0, TELEGRAM_LIMITS.invoiceDescription)
}
