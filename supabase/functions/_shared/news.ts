import { isGenericSourceTitle, newsFirstList } from './news-text.ts'

export interface NewsArticle { id?: number; title?: string; subtitle?: string; body?: string; emoji?: string; editorial?: unknown }

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const str = (value: unknown) => typeof value === 'string' ? value.trim() : ''
/** Older bodies start with «2026-11-13 OpenAI представила...». A post reads «13 ноября». */
const wordDates = (text: string) => text.replace(/\b\d{4}-(\d{2})-(\d{2})\b/g, (all, month: string, day: string) => {
  const name = MONTHS[Number(month) - 1]
  return name && Number(day) >= 1 && Number(day) <= 31 ? `${Number(day)} ${name}` : all
})
/** The reader's plain-dashes rule: a dash between digits is a range and stays. */
const plainDashes = (text: string) => text.replace(/\u2014/g, '-').replace(/(?<!\d)\u2013|\u2013(?!\d)/g, '-')

function plain(value: string) {
  return plainDashes(wordDates(value
    .replace(/```[\s\S]*?```/g, '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_`~]/g, '')
    .replace(/^[\s>#-]+/gm, '')
    .replace(/\s+/g, ' ').trim()))
}

const sentences = (text: string) => text.split(/(?<=[.!?…][»")]?)\s+(?=[«"(]?[\p{Lu}\d])/u).map(item => item.trim()).filter(Boolean)
/** Whole sentences first. Only a single sentence longer than the limit is cut, at a word, with an ellipsis. */
function clip(text: string, max: number) {
  if (text.length <= max) return text
  let out = ''
  for (const sentence of sentences(text)) {
    const next = out ? `${out} ${sentence}` : sentence
    if (next.length > max) break
    out = next
  }
  if (out) return out
  const cut = text.slice(0, max - 1), space = cut.lastIndexOf(' ')
  return `${(space > max * .6 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`
}

// Lines that are service data, not the story: headings, status stamps, ISO date stamps, lone links and source labels.
const SERVICE_LINE = /^\s*(?:#{1,6}\s|-{3,}\s*$|>\s*Модуль|(?:\*\*)?Статус:|\[Изображение|!\[)/i
const DATE_LINE = /^\s*(?:\*\*)?(?:Дата события|Сверка первоисточника)/i
const LINK_ONLY = /^\s*(?:[-*+]\s+)?(?:\[[^\]]+\]\([^)]*\)|<?https?:\/\/\S+>?)[.;!]?\s*$/
const SOURCE_LINE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:перво)?источник(?:и)?(?:\s+анонса)?(?:\*\*|__)?\s*:/i

/** Paragraphs of prose. A heading line is dropped by itself, because older bodies put the paragraph right under it. */
function bodyParagraphs(body: string): string[] {
  const paragraphs: string[] = []
  let current: string[] = [], fence = false
  const flush = () => { if (current.length) paragraphs.push(current.join(' ')); current = [] }
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) { fence = !fence; flush(); continue }
    if (fence) continue
    if (!line.trim() || SERVICE_LINE.test(line) || DATE_LINE.test(line) || LINK_ONLY.test(line) || SOURCE_LINE.test(line)) { flush(); continue }
    current.push(line.trim())
  }
  flush()
  return paragraphs.map(plain).filter(Boolean)
}

/** Fallback for articles without a «Что нового» list: complete sentences, never a dangling link caption. */
export function newsExcerpt(article: NewsArticle, max = 480) {
  return clip(bodyParagraphs(String(article.body ?? '')).join(' ') || plain(article.subtitle ?? ''), max)
}

/** Older articles copied the start of the body into the subtitle, sometimes cut at 200 characters mid-word. */
function subtitleCopiesBody(article: NewsArticle): boolean {
  const lead = plain(article.subtitle ?? '')
  return lead.length >= 20 && bodyParagraphs(String(article.body ?? '')).join(' ').startsWith(lead)
}

/** Older subtitles were cut by a 200-character limit and end mid-word («...обещания фиксированн»). */
const cutSubtitle = (lead: string) => lead.length >= 150 && !/[.!?…][»")]?$/u.test(lead)

/** The lead (subtitle) is the card teaser, the first line of the post and the share text. */
export function newsLead(article: NewsArticle, max = 220) {
  const lead = plain(article.subtitle ?? '')
  if (!cutSubtitle(lead)) return clip(lead, max)
  // A cut copy of the body: whole sentences of the same text. Otherwise only the complete sentences of the subtitle.
  if (subtitleCopiesBody(article)) return newsExcerpt(article, max)
  const whole = sentences(lead).slice(0, -1).join(' ')
  return whole ? clip(whole, max) : `${clip(lead, max).replace(/…$/, '').replace(/\s+\S*$/, '').replace(/[\s,;:.-]+$/, '')}…`
}

const KNOWN_PUBLISHERS: [RegExp, string][] = [
  [/(?:^|\.)(?:anthropic\.com|claude\.com|claude\.ai)$/, 'Anthropic'],
  [/(?:^|\.)openai\.com$/, 'OpenAI'],
  [/(?:^|\.)(?:blog\.google|google\.com|googleblog\.com|deepmind\.google)$/, 'Google'],
  [/(?:^|\.)elevenlabs\.io$/, 'ElevenLabs'],
  [/(?:^|\.)microsoft\.com$/, 'Microsoft'],
  [/(?:^|\.)(?:meta\.com|fb\.com)$/, 'Meta'],
  [/(?:^|\.)github\.(?:com|blog)$/, 'GitHub'],
  [/(?:^|\.)x\.ai$/, 'xAI'],
  [/(?:^|\.)mistral\.ai$/, 'Mistral AI'],
  [/(?:^|\.)adobe\.com$/, 'Adobe'],
  [/(?:^|\.)canva\.com$/, 'Canva'],
  [/(?:^|\.)figma\.com$/, 'Figma'],
  [/(?:^|\.)notion\.(?:so|com)$/, 'Notion'],
  [/(?:^|\.)perplexity\.ai$/, 'Perplexity'],
  [/(?:^|\.)runwayml\.com$/, 'Runway'],
  [/(?:^|\.)midjourney\.com$/, 'Midjourney'],
  [/(?:^|\.)huggingface\.co$/, 'Hugging Face'],
]

/**
 * Who announced it: editorial.publisher, else a source title that names a publisher,
 * else a known host, else the host itself. Never «Официальный анонс».
 */
export function newsPublisher(editorial: unknown): string {
  const meta = record(editorial)
  const explicit = str(meta.publisher)
  if (explicit) return explicit.slice(0, 40)
  const names: string[] = []
  for (const source of (Array.isArray(meta.sources) ? meta.sources : []).slice(0, 2)) {
    const name = sourcePublisher(source)
    if (name && !names.includes(name)) names.push(name)
  }
  return names.join(', ')
}

function sourcePublisher(source: unknown): string {
  const title = str(record(source).title)
  if (title.length >= 2 && title.length <= 40 && !isGenericSourceTitle(title)) return title
  try {
    const host = new URL(str(record(source).url)).hostname.replace(/^www\./, '').toLowerCase()
    return KNOWN_PUBLISHERS.find(([pattern]) => pattern.test(host))?.[1] ?? host
  } catch { return '' }
}

export interface NewsSourceLink { name: string; url: string }
const httpUrl = (value: string) => { try { const url = new URL(value); return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password } catch { return false } }
/**
 * The reader's single «Источник: X ↗» line: up to two sources, each named by its publisher.
 * editorial.publisher names the first source. A name without a safe link stays plain text (url is empty).
 */
export function newsSourceLinks(editorial: unknown): NewsSourceLink[] {
  const meta = record(editorial)
  const explicit = str(meta.publisher).slice(0, 40)
  const links: NewsSourceLink[] = []
  const sources = (Array.isArray(meta.sources) ? meta.sources : []).slice(0, 2)
  sources.forEach((source, index) => {
    const url = str(record(source).url)
    const name = index === 0 && explicit ? explicit : sourcePublisher(source)
    if (name && !links.some(link => link.name === name)) links.push({ name, url: httpUrl(url) ? url : '' })
  })
  if (explicit && !links.length) links.push({ name: explicit, url: '' })
  return links
}

/** Title and lead. The link travels separately (Telegram share URL or inline button), so the text has no tail. */
export function newsShareText(article: NewsArticle) {
  return [clip(plain(article.title ?? ''), 120), newsLead(article) || newsExcerpt(article, 300)].filter(Boolean).join('\n\n')
}

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/**
 * Channel post: title, lead, up to three items of the first list («Что нового») and «Источник: издатель».
 * No raw URL in the text: every caller attaches the article link as an inline button.
 * Articles without a list fall back to whole sentences of the body.
 */
export function newsTelegramPost(article: NewsArticle, bot: {username: string; main_app?: boolean}, referral?: number) {
  if (!/^[a-zA-Z0-9_]+$/.test(bot.username) || !Number.isSafeInteger(article.id) || Number(article.id) <= 0) throw new Error('invalid_news_link')
  const link = `https://t.me/${bot.username}?${bot.main_app ? 'startapp' : 'start'}=l${article.id}${referral ? `_r${referral}` : ''}`
  // The title is escaped as written (only dashes normalized), so nothing in it silently disappears.
  const header = `${escape((article.emoji ?? '📰').slice(0, 8))} <b>${escape(clip(plainDashes((article.title ?? '').trim()), 120))}</b>`
  const lead = newsLead(article)
  const publisher = newsPublisher(article.editorial)
  // A list of bare links («- [blocks.so](https://blocks.so/)») would leave only link captions in the post.
  const items = newsFirstList(String(article.body ?? ''))
    .filter(item => !LINK_ONLY.test(item) && !SOURCE_LINE.test(item) && !DATE_LINE.test(item))
    .map(plain).filter(Boolean).slice(0, 3)
  const compose = (blocks: string[]) => [header, ...blocks.filter(Boolean).map(escape), ...(publisher ? [escape(`Источник: ${publisher}`)] : [])].join('\n\n')
  let text = ''
  if (items.length) {
    for (let size = 120; size >= 40; size -= 20) {
      text = compose([lead, items.map(item => `• ${clip(item, size)}`).join('\n')])
      if (text.length <= 1024) break
    }
  } else {
    // A lead copied from the body would repeat the excerpt word for word.
    const ownLead = subtitleCopiesBody(article) ? '' : lead
    for (let limit = ownLead ? 360 : 480; limit >= 80; limit -= 40) {
      text = compose([ownLead, newsExcerpt(article, limit)])
      if (text.length <= 1024) break
    }
  }
  if (text.length > 1024) text = compose([])
  return { text, link }
}
