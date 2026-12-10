import { create } from 'zustand'
import { useStore } from '../../store'
import type { NewsSection } from '../../lib/discovery'
import type { Card } from '../../lib/types'

export type BlogFilter = 'new' | 'unread' | 'saved'
/** section: «Новости» (dated events), «Разборы» (guides) or «Сохранённые». filter adds «непрочитанные» on top. */
export type BlogView = { filter: BlogFilter; topic: string; query: string; category: string; section: NewsSection }
export const defaultBlogView: BlogView = { filter: 'new', topic: 'all', query: '', category: 'Все', section: 'news' }
export const useBlogView = create<BlogView & { searching: boolean; set: (value: Partial<BlogView & { searching: boolean }>) => void }>((set) => ({ ...defaultBlogView, searching: false, set }))

/** An older «saved» filter is the «Сохранённые» section now. */
export function normalizeBlogView(view: Partial<BlogView>): BlogView {
  const next = { ...defaultBlogView, ...view }
  return next.filter === 'saved' ? { ...next, section: 'saved', filter: 'new' } : next
}

export function openBlogArchive(view: Partial<BlogView>) {
  const next = normalizeBlogView(view)
  useBlogView.getState().set({ ...next, searching: !!next.query.trim() })
  useStore.getState().setTab('blog')
}

/** A reading shortcut opens the same feed: saved items, unread news, or guides of a topic. */
export function openBlogLibrary(filter: BlogFilter = 'new', topic = 'all') {
  const section: NewsSection = filter === 'saved' ? 'saved' : topic !== 'all' ? 'library' : 'news'
  openBlogArchive({ ...defaultBlogView, filter: filter === 'saved' ? 'new' : filter, topic, section })
}

/** The list a reader was opened from, in its visible order: «Следующая новость» continues it. */
export const useNewsQueue = create<{ cards: Card[]; set: (cards: Card[]) => void }>((set) => ({ cards: [], set: cards => set({ cards }) }))
