/** Dates of the news feed and reader in words. Small and pure: the feed, the reader and the API client share it. */
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']

/** A real calendar day ГГГГ-ММ-ДД, not 2026-02-31. */
export function isCalendarDay(value: unknown): value is string {
 return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
}

/** «12 ноября»; another year is written out: «12 ноября 2025». */
export function dayInWords(day: string, referenceYear: number): string {
 if (!isCalendarDay(day)) return ''
 const [year, month, date] = day.split('-').map(Number)
 return `${date} ${MONTHS[month - 1]}${year === referenceYear ? '' : ` ${year}`}`
}

// Code spans, link targets and URLs keep their exact characters: a date there is data, not prose.
const PROTECTED = /(`+)[\s\S]*?\1|\]\([^)]*\)|<https?:\/\/[^>]*>|https?:\/\/[^\s)>\]]+/g
const ISO_DATE = /(?<![\p{L}\p{N}_./-])(\d{4}-\d{2}-\d{2})(?![\p{L}\p{N}_/-]|-\d)/gu
const inText = (text: string, referenceYear: number) => text.replace(ISO_DATE, (all, day: string) => {
 const words = dayInWords(day, referenceYear)
 return !words ? all : /\d{4}$/.test(words) ? `${words} года` : words
})

/**
 * Display only: «В анонсе от 2026-11-12» reads «В анонсе от 12 ноября». The year stays when it differs
 * from the article's own year. Fenced and indented code, code spans, link targets and URLs are not touched.
 */
export function newsTextDates(markdown: string, referenceYear: number): string {
 let fence: string | null = null
 return markdown.split('\n').map(line => {
  const delimiter = line.trim().match(/^(`{3,}|~{3,})/)
  if (delimiter) {
   if (!fence) fence = delimiter[1]
   else if (delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length) fence = null
   return line
  }
  if (fence || /^(?: {4}|\t)/.test(line)) return line
  let out = '', last = 0
  for (const match of line.matchAll(PROTECTED)) {
   out += inText(line.slice(last, match.index), referenceYear) + match[0]
   last = match.index! + match[0].length
  }
  return out + inText(line.slice(last), referenceYear)
 }).join('\n')
}
