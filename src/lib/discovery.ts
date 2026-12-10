import type { Card } from './types'
import { isNewsPost } from './content.ts'
import { topicForPost } from './knowledge.ts'
import { matchesNewsCategory, newsCategory } from './news-categories.ts'
import { newsSourceLinks } from '../../supabase/functions/_shared/news.ts'
import { dayInWords, isCalendarDay } from './news-dates.ts'

export { dayInWords, isCalendarDay }

/** «Новости» are dated events, «Разборы» are guides, prompts and tool cards, «Сохранённые» is the personal shelf. */
export type NewsSection = 'news' | 'library' | 'saved'
export type NewsFilters = { query: string; category: string; topic: string; filter: 'new' | 'unread' | 'saved'; section?: NewsSection }

type EditorialFields = { kind?: unknown; event_on?: unknown }
const editorialOf = (card: Pick<Card, 'editorial'>) => (card.editorial && typeof card.editorial === 'object' ? card.editorial : {}) as EditorialFields

/** A news item is an event: editorial.kind = update. Older material without editorial is a guide. */
export function isDatedNews(card: Pick<Card, 'editorial'>): boolean {
 return editorialOf(card).kind === 'update'
}
export function newsSectionOf(card: Pick<Card, 'editorial'>): 'news' | 'library' {
 return isDatedNews(card) ? 'news' : 'library'
}

/** Apply the same selection on Home and in the archive, after each appended page. */
export function filterNewsPosts<T extends Card>(cards: T[], selection: NewsFilters, readIds: number[], savedIds: number[], now = Date.now()): T[] {
 const read = new Set(readIds), saved = new Set(savedIds), query = selection.query.trim().toLocaleLowerCase('ru')
 const section = selection.section
 return newestPosts(cards, now).filter(post =>
  (!section || section === 'saved' || newsSectionOf(post) === section) &&
  matchesNewsCategory(post.category, selection.category) &&
  (selection.topic === 'all' || topicForPost(post) === selection.topic) &&
  (selection.filter !== 'unread' || !read.has(post.id)) &&
  ((selection.filter !== 'saved' && section !== 'saved') || saved.has(post.id)) &&
  `${post.title} ${post.subtitle} ${post.category} ${newsCategory(post.category)} ${newsCardSource(post)}`.toLocaleLowerCase('ru').includes(query)
 )
}

/** Actual publication order, separate from editorial promotion. Never label a future draft "new". */
export function newestPosts<T extends Card>(cards: T[], now = Date.now()): T[] {
 return cards.filter(card => isNewsPost(card) && card.published !== false && (!Number.isFinite(Date.parse(card.published_at || '')) || Date.parse(card.published_at!) <= now))
  .slice().sort((a,b) => (Date.parse(b.published_at || '') || 0) - (Date.parse(a.published_at || '') || 0) || b.id - a.id)
}
export function updateSummary(cards: Card[], readIds: number[], now = Date.now(), section?: 'news' | 'library') {
 const posts = newestPosts(cards, now).filter(post => !section || newsSectionOf(post) === section), read = new Set(readIds)
 return {posts, unread: posts.filter(post => !read.has(post.id)).length, latest: posts.find(post => Number.isFinite(Date.parse(post.published_at || '')))?.published_at || null}
}
export function beginnerPicks(cards: Card[], limit = 3, now = Date.now()) {
 const count = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 3
 const rank = (card: Card) => {
  const value = (card.title + ' ' + card.subtitle).toLowerCase()
  return (/первый|первого|начать|с нуля|нович/.test(value) ? 3 : 0) + (/прост|основ|провер|запрос|промпт/.test(value) ? 1 : 0)
 }
 return newestPosts(cards, now).sort((a,b) => rank(b)-rank(a)).slice(0,count)
}
export function postTeaser(card: Card) {
 return (card.subtitle || card.title).replace(/\s+/g, ' ').trim()
}

/** Who announced it (Google, OpenAI); a guide without sources shows its rubric instead. */
export function newsCardSource(card: Pick<Card, 'editorial' | 'category'>): string {
 return newsSourceLinks(card.editorial)[0]?.name || card.category || ''
}

const pad = (value: number) => String(value).padStart(2, '0')
const localDay = (time: number) => { const date = new Date(time); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` }

/** The event day of news (editorial.event_on), otherwise the local publication day. */
export function newsDay(card: Pick<Card, 'editorial' | 'published_at'>): string | null {
 const event = editorialOf(card).event_on
 if (isCalendarDay(event)) return event
 const published = Date.parse(card.published_at || '')
 return Number.isFinite(published) ? localDay(published) : null
}
export function newsDayLabel(day: string | null, now = Date.now()): string {
 if (!day) return 'Без даты'
 if (day === localDay(now)) return 'Сегодня'
 const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1)
 if (day === localDay(yesterday.getTime())) return 'Вчера'
 return dayInWords(day, new Date(now).getFullYear())
}

export type NewsDayGroup<T> = { day: string | null; label: string; posts: T[] }
/** Day sections: the newest event day first, the loaded publication order inside a day. */
export function groupNewsByDay<T extends Card>(posts: readonly T[], now = Date.now()): NewsDayGroup<T>[] {
 const ordered = posts.map((post, index) => ({ post, index, day: newsDay(post) }))
  .sort((a, b) => (b.day ?? '').localeCompare(a.day ?? '') || a.index - b.index)
 const groups: NewsDayGroup<T>[] = []
 for (const item of ordered) {
  const last = groups.at(-1)
  if (last && last.day === item.day) last.posts.push(item.post)
  else groups.push({ day: item.day, label: newsDayLabel(item.day, now), posts: [item.post] })
 }
 return groups
}

/** Reading order of a section: news by event day, guides by publication. */
export function sectionReadingOrder<T extends Card>(cards: T[], section: 'news' | 'library', now = Date.now()): T[] {
 const posts = newestPosts(cards, now).filter(post => newsSectionOf(post) === section)
 return section === 'news' ? groupNewsByDay(posts, now).flatMap(group => group.posts) : posts
}

/**
 * «Следующая новость»: the item after the current one in the list it was opened from.
 * A direct link has no such list, so the reader offers the first other item of the fallback order.
 */
export function nextNewsPost<T extends Pick<Card, 'id'>>(currentId: number, queue: readonly T[], fallback: readonly T[] = []): T | null {
 const list = queue.some(post => post.id === currentId) ? queue : fallback
 const index = list.findIndex(post => post.id === currentId)
 if (index >= 0) return list[index + 1] ?? null
 return list.find(post => post.id !== currentId) ?? null
}
