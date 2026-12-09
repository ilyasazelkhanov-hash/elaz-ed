/**
 * NEWS v2: the editorial format of a news item, shared by the publish CLI (errors),
 * the admin editor (warnings) and tests. Pure functions only: no Deno, Node or DOM
 * APIs, so the module runs in Edge Functions, Node and the browser bundle.
 * The standard itself is described in docs/editorial/NEWS-FORMAT.md.
 */
import { EDITORIAL_COVER_KINDS, EDITORIAL_NEWS_FORMATS } from './editorial.ts'
import { readingWords } from './reading-time.ts'

export const NEWS_FORMATS = EDITORIAL_NEWS_FORMATS
export type NewsFormat = typeof NEWS_FORMATS[number]
/** Closed list of news categories (rubrics). Guides and tutorials are not news. */
export const NEWS_CATEGORIES = ['Модели', 'Контент и визуалы', 'Код и агенты', 'Работа и команды', 'Исследования'] as const
export type NewsCategory = typeof NEWS_CATEGORIES[number]
export const NEWS_COVER_KINDS = EDITORIAL_COVER_KINDS
export type NewsCoverKind = typeof NEWS_COVER_KINDS[number]

export const NEWS_FORMAT_LIMITS = {
 brief: { minWords: 60, maxWords: 180, maxHeadings: 2, minImages: 0, maxImages: 1 },
 explainer: { minWords: 250, maxWords: 600, maxHeadings: 4, minImages: 1, maxImages: 3 },
 lead: { min: 60, max: 220 },
 bullets: { min: 3, max: 5, maxChars: 120 },
 hedges: 2,
 coverCredit: { min: 2, max: 40 },
 sources: { min: 1, max: 2 },
 imageAlt: 15,
} as const

/** Our own media locations. Covers elsewhere are hotlinks to a foreign CDN. */
export const NEWS_MEDIA_PREFIXES = [
 'https://elaz-ed.vercel.app/news/',
 'https://dcdepwdxvadhludnubis.supabase.co/storage/v1/object/public/news-media/',
] as const

export type NewsFormatCode =
 | 'format_iso_date' | 'format_dash' | 'format_banned_phrase' | 'format_source_in_body' | 'format_length'
 | 'format_template_heading' | 'format_hedges' | 'format_lead' | 'format_bullets' | 'format_structure'
 | 'format_inline_image' | 'cover_credit_required' | 'cover_kind' | 'source_title_generic' | 'category_unknown'
 | 'batch_template'
export interface NewsFormatIssue { code: NewsFormatCode; field: string; message: string; index?: number }
export interface NewsFormatDraft { title?: unknown; subtitle?: unknown; body?: unknown; category?: unknown; editorial?: unknown }

/** Phrases that turned earlier news into disclaimers. Matched case-insensitively, ё = е. */
export const NEWS_BANNED_PHRASES = ['Редакционный вывод', 'Это не обещание', 'наш пример', 'не измеренный результат', 'Дата события', 'Сверка первоисточника', 'могут меняться'] as const
/** Template headings from the old batches. «Зачем тебе» and «Доступ» replace all of them. */
const TEMPLATE_HEADINGS = ['идея для практики', 'важные границы', 'где попробовать', 'что проверить', 'не путать', 'статус важен', 'редакционный вывод', 'источники', 'первоисточники', 'кому пригодится', 'кому это полезно']
const BRIEF_HEADINGS = ['что нового', 'доступ']
const SKELETON_HEADINGS = new Set(['что нового', 'доступ', 'зачем тебе'])
/** Disclaimer markers. Two per text are fine; more means the text is defending itself instead of informing. */
const HEDGE_MARKERS = [
 /не обеща/g, /не гарантир/g, /не подтвержда/g, /не означает/g, /не доказывает/g, /не измерен/g, /не заменяет/g,
 /не следует выдавать/g, /не стоит воспринимать/g, /заявлени[яе] разработчика/g, /требует (?:просмотра|проверки)/g,
 /зависит от задачи/g, /мо(?:гут|жет) (?:меняться|измениться)/g, /наш(?:и)? (?:пример|вывод|вариант|рекомендаци)/g,
 /редакционный вывод/g, /не путай/g, /проверять отдельно/g, /проводить отдельно/g, /самостоятельно/g, /осторожно/g,
 /на ваш(?:их|ей) (?:задачах|выборке)/g,
]
const GENERIC_SOURCE_TITLE = /^(?:официальн\S*|первоисточник\S*|источник\S*|анонс\S*|публикаци\S*|материал\S*|объявлени\S*|пост|стать[яи]|блог\S*|пресс-релиз\S*|документаци\S*|новост\S*|official|announcement|source|blog|press release|docs?|documentation)(?:\s|$)/iu
const GENERIC_LINK_LABEL = /^(?:перво)?источник|^официальн\S*\s+(?:анонс|публикаци|материал|объявлени|пост|блог|страниц)|^(?:анонс\S*|стать[яиеу]|публикаци\S*|пост|блог\S*|пресс-релиз\S*)(?:\s|$)/iu
const MONTHS = 'январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр'
const LEAD_STARTS_WITH_DATE = new RegExp(`^(?:\\d{4}-\\d{2}-\\d{2}|(?:[а-яё]+\\s+){0,3}от\\s+\\d{1,2}\\s+(?:${MONTHS})|\\d{1,2}\\s+(?:${MONTHS}))`, 'iu')
const DASH = /\u2014|(?<!\d)\u2013|\u2013(?!\d)/u
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/
const ITEM = /^\s{0,3}(?:[-*+\u2022]|\d{1,2}[.)])\s+(.+)$/
const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/
const imagePattern = () => /!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)/g
const linkPattern = () => /(?<!!)\[([^\]]+)\]\(\s*<?([^\s)>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g
const rawUrlPattern = () => /<?\bhttps?:\/\/[^\s<>()\]]+>?/g

const str = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const fold = (value: string) => value.toLocaleLowerCase('ru').replaceAll('ё', 'е')
const quote = (value: string, max = 60) => `«${value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value}»`

/** Markdown lines with fenced code and inline code blanked: code is data, not prose. */
function proseLines(body: string): string[] {
 const out: string[] = []
 let fence: string | null = null
 for (const line of body.split(/\r?\n/)) {
  const delimiter = line.trim().match(/^(`{3,}|~{3,})/)
  if (delimiter) {
   if (!fence) fence = delimiter[1]
   else if (delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length) fence = null
   out.push('')
   continue
  }
  out.push(fence ? '' : line.replace(/`[^`\n]*`/g, ' '))
 }
 return out
}
const headingLabel = (line: string) => {
 const match = line.match(HEADING)
 return match ? match[2].replace(/\*\*|__/g, '').replace(/[:.]\s*$/, '').trim() : null
}
/** What a reader sees: link labels, image alt and caption; no URLs and no code. */
function visible(text: string): string {
 return text.replace(imagePattern(), (_all, alt: string, _url: string, a?: string, b?: string) => ` ${alt} ${a ?? b ?? ''} `)
  .replace(linkPattern(), '$1').replace(rawUrlPattern(), ' ')
}
function canonicalUrl(value: string): string | null {
 try {
  const url = new URL(value)
  url.hash = ''
  for (const key of [...url.searchParams.keys()]) if (/^utm_|^(fbclid|gclid)$/i.test(key)) url.searchParams.delete(key)
  url.searchParams.sort()
  return url.href.replace(/\/$/, '').toLowerCase()
 } catch { return null }
}

/** Headings of the body, outside code, as written. */
export function newsHeadings(body: string): string[] {
 return proseLines(body).map(headingLabel).filter((label): label is string => !!label)
}

/**
 * Items of the first Markdown list: the list under «Что нового» when that heading exists,
 * otherwise the first list of the body. The channel post uses the same items.
 */
export function newsFirstList(body: string): string[] {
 const lines = proseLines(body)
 const section = lines.findIndex(line => { const label = headingLabel(line); return label !== null && fold(label) === 'что нового' })
 const items: string[] = []
 for (let i = section >= 0 ? section + 1 : 0; i < lines.length; i++) {
  const line = lines[i]
  if (headingLabel(line) !== null) { if (items.length || section >= 0) break; continue }
  const item = line.match(ITEM)
  if (item) { items.push(item[1].trim()); continue }
  if (!items.length) continue
  if (!line.trim()) {
   const next = lines.slice(i + 1).find(candidate => candidate.trim())
   if (next && ITEM.test(next)) continue
   break
  }
  if (/^\s{2,}\S/.test(line)) { items[items.length - 1] += ` ${line.trim()}`; continue }
  break
 }
 return items
}

export interface NewsBodyImage { alt: string; url: string; caption: string }
export function newsBodyImages(body: string): NewsBodyImage[] {
 return [...proseLines(body).join('\n').matchAll(imagePattern())].map(match => ({ alt: match[1].trim(), url: match[2], caption: (match[3] ?? match[4] ?? '').trim() }))
}

export function isSelfHostedNewsMedia(value: string): boolean {
 try {
  // URL parsing resolves dot segments, so «/news/../x» cannot pass as our media.
  const url = new URL(value)
  return NEWS_MEDIA_PREFIXES.some(prefix => `${url.origin}${url.pathname}`.startsWith(prefix))
 } catch { return false }
}

/** «Официальный анонс» is a label, not a publisher; the reader needs the name of who announced it. */
export function isGenericSourceTitle(title: string): boolean {
 return GENERIC_SOURCE_TITLE.test(fold(title.trim()))
}

export function newsFormatOf(editorial: unknown): NewsFormat {
 return record(editorial).format === 'explainer' ? 'explainer' : 'brief'
}

/** Every problem at once, so an author fixes the draft in one pass. Empty array means the draft follows NEWS v2. */
export function newsFormatIssues(draft: NewsFormatDraft): NewsFormatIssue[] {
 const issues: NewsFormatIssue[] = []
 const add = (code: NewsFormatCode, field: string, message: string) => { issues.push({ code, field, message }) }
 const title = str(draft.title), subtitle = str(draft.subtitle), body = str(draft.body), category = str(draft.category)
 const editorial = record(draft.editorial), practice = record(editorial.practice)
 const format = newsFormatOf(editorial), limits = NEWS_FORMAT_LIMITS[format]
 const formatName = format === 'brief' ? 'короткой новости' : 'разбора'
 const lines = proseLines(body), prose = lines.join('\n'), bodyText = visible(prose)
 const headings = lines.map(headingLabel).filter((label): label is string => !!label)
 const texts: [string, string][] = [['title', title], ['subtitle', subtitle], ['body', bodyText]]

 for (const [field, text] of texts) {
  const date = text.match(ISO_DATE)
  if (date) add('format_iso_date', field, `ISO-дата «${date[0]}» в тексте. Дату события храни в event_on: это метаданные, а не текст. В тексте пиши словами («12 ноября»), если без даты не обойтись.`)
 }
 for (const [field, text] of [...texts, ['editorial.cover_credit', str(editorial.cover_credit)], ['editorial.practice.cta', str(practice.cta)]] as [string, string][]) {
  if (DASH.test(text)) add('format_dash', field, 'Длинное или среднее тире. Замени на двоеточие, запятую или точку; тире в диапазоне чисел допустимо.')
 }
 for (const [field, text] of texts) {
  const folded = fold(text), found = NEWS_BANNED_PHRASES.filter(phrase => folded.includes(fold(phrase)))
  if (found.length) add('format_banned_phrase', field, `Запрещённые фразы: ${found.map(phrase => `«${phrase}»`).join(', ')}. Они превращают новость в оправдание: скажи факт или убери предложение.`)
 }

 // One source, shown once under the lead. The body carries no source links or labels.
 const sourceUrls = new Set((Array.isArray(editorial.sources) ? editorial.sources : []).map(source => canonicalUrl(str(record(source).url))).filter(Boolean))
 const sourceProblems: string[] = []
 for (const paragraph of prose.split(/\n\s*\n/)) {
  const text = paragraph.trim()
  if (/^(?:\[[^\]]+\]\([^)]*\)|<?https?:\/\/\S+?>?)[.;!]?$/.test(text)) { sourceProblems.push(`Абзац из одной ссылки ${quote(text)}.`); break }
 }
 const labelled = lines.find(line => /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:перво)?источник(?:и)?(?:\s+анонса)?(?:\*\*|__)?\s*:/iu.test(line))
 if (labelled) sourceProblems.push(`Строка ${quote(labelled.trim())}.`)
 const sourceHeading = headings.find(label => /^(?:перво)?источники/u.test(fold(label)))
 if (sourceHeading) sourceProblems.push(`Раздел «${sourceHeading}».`)
 for (const link of prose.matchAll(linkPattern())) {
  const label = link[1].replace(/\*\*|__/g, '').trim(), url = canonicalUrl(link[2])
  if (GENERIC_LINK_LABEL.test(fold(label))) { sourceProblems.push(`Ссылка «${label}».`); break }
  if (url && sourceUrls.has(url)) { sourceProblems.push(`Ссылка на первоисточник «${label}».`); break }
 }
 const raw = prose.replace(imagePattern(), ' ').replace(linkPattern(), ' ').match(rawUrlPattern())
 if (raw) sourceProblems.push(`Сырая ссылка ${quote(raw[0])}.`)
 if (sourceProblems.length) add('format_source_in_body', 'body', `${sourceProblems.join(' ')} Источник хранится в editorial.sources и показывается отдельно от текста, в тексте ссылки на него не нужны.`)

 const words = readingWords(body)
 if (words < limits.minWords || words > limits.maxWords) add('format_length', 'body', `${words} слов, а для ${formatName} нужно ${limits.minWords}-${limits.maxWords}. ${format === 'brief' && words > limits.maxWords ? 'Сократи или выбери формат explainer с картинками.' : format === 'explainer' && words < limits.minWords ? 'Для короткого обновления выбери формат brief.' : 'Не растягивай и не обрезай факты ради счётчика.'}`)

 const template = headings.filter(label => TEMPLATE_HEADINGS.some(item => fold(label).startsWith(item)))
 if (template.length) add('format_template_heading', 'body', `Шаблонные подзаголовки: ${template.map(label => `«${label}»`).join(', ')}. Ограничения собери в «Доступ», пользу в «Зачем тебе».`)
 if (format === 'brief') {
  const extra = headings.filter(label => !BRIEF_HEADINGS.includes(fold(label)) && !template.includes(label))
  if (extra.length) add('format_template_heading', 'body', `В короткой новости подзаголовки только «Что нового» и «Доступ», а здесь ещё ${extra.map(label => `«${label}»`).join(', ')}.`)
 }
 if (headings.length > limits.maxHeadings) add('format_template_heading', 'body', `${headings.length} подзаголовков, для ${formatName} не больше ${limits.maxHeadings}.`)

 const hedgeText = fold(visible(`${subtitle}\n${prose}`))
 const hedges = HEDGE_MARKERS.flatMap(pattern => [...hedgeText.matchAll(pattern)].map(match => match[0]))
 if (hedges.length > NEWS_FORMAT_LIMITS.hedges) add('format_hedges', 'body', `${hedges.length} оговорок (${hedges.slice(0, 3).map(item => `«${item}»`).join(', ')}), допустимо ${NEWS_FORMAT_LIMITS.hedges}. Все ограничения пиши одной строкой в «Доступ».`)

 const lead = NEWS_FORMAT_LIMITS.lead
 if (subtitle.length < lead.min || subtitle.length > lead.max) add('format_lead', 'subtitle', `Лид ${subtitle.length} знаков, нужно ${lead.min}-${lead.max}: одно-два предложения с сутью и главным ограничением.`)
 else if (!/[.!?…][»")]?$/u.test(subtitle)) add('format_lead', 'subtitle', 'Лид должен быть законченным предложением с точкой в конце.')
 if (subtitle && LEAD_STARTS_WITH_DATE.test(subtitle)) add('format_lead', 'subtitle', 'Лид начинается с даты. Начни с того, что произошло: дата уже есть в мете.')

 const list = newsFirstList(body)
 if (format === 'brief') {
  if (!headings.some(label => fold(label) === 'что нового')) add('format_bullets', 'body', 'Нет блока «## Что нового» со списком из 3-5 пунктов.')
  else if (list.length < NEWS_FORMAT_LIMITS.bullets.min || list.length > NEWS_FORMAT_LIMITS.bullets.max) add('format_bullets', 'body', `В «Что нового» ${list.length} пунктов, нужно ${NEWS_FORMAT_LIMITS.bullets.min}-${NEWS_FORMAT_LIMITS.bullets.max}.`)
 }
 const longItem = list.find(item => visible(item).replace(/\*\*|__/g, '').trim().length > NEWS_FORMAT_LIMITS.bullets.maxChars)
 if (longItem) add('format_bullets', 'body', `Пункт ${quote(visible(longItem).trim(), 40)} длиннее ${NEWS_FORMAT_LIMITS.bullets.maxChars} знаков: пост в канал покажет его обрезанным. Один факт на пункт.`)

 const hasPart = (name: string) => headings.some(label => fold(label) === name) || lines.some(line => {
  const text = fold(line.replace(/\*\*|__/g, '').replace(/^\s*[-*+]\s+/, '').trim())
  return text.startsWith(`${name}:`) || text.startsWith(`${name}.`)
 })
 if (!hasPart('доступ')) add('format_structure', 'body', 'Нет «Доступ»: одной строки про тарифы, страны и бету. Это единственное место для ограничений.')
 if (!hasPart('зачем тебе')) add('format_structure', 'body', 'Нет строки «Зачем тебе:» с практической пользой в 1-2 предложениях.')

 const images = newsBodyImages(body)
 if (images.length < limits.minImages || images.length > limits.maxImages) add('format_inline_image', 'body', format === 'explainer' ? `В разборе ${images.length} картинок, нужно ${limits.minImages}-${limits.maxImages}: кадры продукта с подписью «Кадр: Компания».` : `В короткой новости не больше ${limits.maxImages} картинки в тексте, здесь ${images.length}.`)
 for (const image of images) {
  const problems = [
   image.alt.length < NEWS_FORMAT_LIMITS.imageAlt && `alt короче ${NEWS_FORMAT_LIMITS.imageAlt} знаков`,
   !/^Кадр:\s*\S/u.test(image.caption) && 'нет подписи «Кадр: Компания» в кавычках после ссылки',
   !/^https:\/\//i.test(image.url) && 'ссылка не https',
  ].filter(Boolean)
  if (problems.length) add('format_inline_image', 'body', `Картинка ${quote(image.alt || image.url, 40)}: ${problems.join(', ')}. Формат: ![что на кадре](https://... "Кадр: Google").`)
 }

 const credit = str(editorial.cover_credit)
 if (credit.length < NEWS_FORMAT_LIMITS.coverCredit.min || credit.length > NEWS_FORMAT_LIMITS.coverCredit.max) add('cover_credit_required', 'editorial.cover_credit', `Укажи, чей кадр на обложке (${NEWS_FORMAT_LIMITS.coverCredit.min}-${NEWS_FORMAT_LIMITS.coverCredit.max} знаков), например «Google». Из него собирается подпись «Кадр: Google».`)
 else if (/^кадр(?:[\s:.]|$)/iu.test(credit)) add('cover_credit_required', 'editorial.cover_credit', 'В cover_credit только имя: слово «Кадр:» интерфейс добавит сам.')
 if (!NEWS_COVER_KINDS.includes(editorial.cover_kind as NewsCoverKind)) add('cover_kind', 'editorial.cover_kind', `Обложка должна быть официальным кадром: cover_kind = ${NEWS_COVER_KINDS.join(', ')}. Самодельные слайды с текстом не подходят.`)

 const sources = Array.isArray(editorial.sources) ? editorial.sources.map(record) : []
 if (sources.length < NEWS_FORMAT_LIMITS.sources.min || sources.length > NEWS_FORMAT_LIMITS.sources.max) add('source_title_generic', 'editorial.sources', `Источников ${sources.length}, нужно ${NEWS_FORMAT_LIMITS.sources.min}-${NEWS_FORMAT_LIMITS.sources.max}: первоисточник анонса и при необходимости ещё один.`)
 for (const source of sources) {
  const name = str(source.title)
  if (name.length < 2 || name.length > 40 || isGenericSourceTitle(name)) add('source_title_generic', 'editorial.sources', `Название источника ${quote(name || 'пусто', 40)}: нужно имя издателя (Anthropic, Google, OpenAI) для строки «Источник».`)
 }

 if (!NEWS_CATEGORIES.includes(category as NewsCategory)) add('category_unknown', 'category', `Рубрика ${quote(category || 'пусто', 40)} вне списка: ${NEWS_CATEGORIES.map(item => `«${item}»`).join(', ')}.`)
 return issues
}

/** In a batch of three or more, a shared non-standard heading set means the texts were written to a template. */
export function newsBatchFormatIssues(drafts: NewsFormatDraft[]): NewsFormatIssue[] {
 if (drafts.length < 3) return []
 const groups = new Map<string, { labels: string[]; indexes: number[] }>()
 drafts.forEach((draft, index) => {
  const labels = [...new Set(newsHeadings(str(draft.body)).map(fold).filter(label => !SKELETON_HEADINGS.has(label)))].sort()
  if (labels.length < 2) return
  const key = JSON.stringify(labels), group = groups.get(key) ?? { labels, indexes: [] }
  group.indexes.push(index + 1)
  groups.set(key, group)
 })
 return [...groups.values()].filter(group => group.indexes.length > drafts.length / 2).map(group => ({
  code: 'batch_template' as const,
  field: 'body',
  message: `${group.indexes.length} из ${drafts.length} новостей (№ ${group.indexes.join(', ')}) повторяют один набор подзаголовков: ${group.labels.map(label => `«${label}»`).join(', ')}. Подзаголовки разбора пишутся под материал, а не по шаблону.`,
 }))
}
