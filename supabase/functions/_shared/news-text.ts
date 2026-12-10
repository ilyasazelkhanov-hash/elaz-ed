/**
 * Small pure helpers for the structure of a news body. Kept apart from news-format.ts
 * so the channel post and the share text (news.ts, also in the reader bundle) do not
 * pull the whole validator and the editorial normalizer.
 */
export const NEWS_FORMATS = ['brief', 'explainer'] as const
/**
 * brand_template is the OG CRE8R branded cover of news published before NEWS v2 (the 16 November slides).
 * The format accepts it so a rewrite keeps the old cover honestly labelled; a new publication still needs
 * an official frame (publish-news.mjs stops it with cover_brand_template).
 */
export const NEWS_COVER_KINDS = ['official_hero', 'official_screenshot', 'demo_frame', 'product_photo', 'brand_template'] as const
export const NEWS_BRAND_COVER_KIND = 'brand_template'
/** Closed list of news categories (rubrics). Guides and tutorials are not news. The feed shows them first. */
export const NEWS_CATEGORIES = ['Модели', 'Контент и визуалы', 'Код и агенты', 'Работа и команды', 'Исследования'] as const

export const fold = (value: string) => value.toLocaleLowerCase('ru').replaceAll('ё', 'е')
const ITEM = /^\s{0,3}(?:[-*+\u2022]|\d{1,2}[.)])\s+(.+)$/
const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/
const GENERIC_SOURCE_TITLE = /^(?:официальн\S*|первоисточник\S*|источник\S*|анонс\S*|публикаци\S*|материал\S*|объявлени\S*|пост|стать[яи]|блог\S*|пресс-релиз\S*|документаци\S*|новост\S*|official|announcement|source|blog|press release|docs?|documentation)(?:\s|$)/iu

/** Markdown lines with fenced code and inline code blanked: code is data, not prose. */
export function proseLines(body: string): string[] {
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
export const headingLabel = (line: string) => {
 const match = line.match(HEADING)
 return match ? match[2].replace(/\*\*|__/g, '').replace(/[:.]\s*$/, '').trim() : null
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

/** «Официальный анонс» is a label, not a publisher; the reader needs the name of who announced it. */
export function isGenericSourceTitle(title: string): boolean {
 return GENERIC_SOURCE_TITLE.test(fold(title.trim()))
}

