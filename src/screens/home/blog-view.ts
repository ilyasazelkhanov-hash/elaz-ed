import { create } from 'zustand'
import { useStore } from '../../store'

export type BlogFilter = 'new' | 'unread' | 'saved'
export type BlogView = { filter: BlogFilter; topic: string; query: string; category: string }
export const defaultBlogView: BlogView = { filter: 'new', topic: 'all', query: '', category: 'Все' }
export const useBlogView = create<BlogView & { set: (value: Partial<BlogView>) => void }>((set) => ({ ...defaultBlogView, set }))

export function openBlogArchive(view: BlogView) {
  useBlogView.getState().set(view)
  useStore.getState().setTab('blog')
}

/** A reading shortcut opens the same filters used by the full updates screen. */
export function openBlogLibrary(filter: BlogFilter = 'new', topic = 'all') {
  openBlogArchive({ ...defaultBlogView, filter, topic })
}
