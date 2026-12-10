import type { Card } from './types'
import type { Overlay, Tab } from '../store'

export function navigationTab(tab: Tab, overlay?: Overlay, feed: Card[] = []): Tab {
  if (!overlay) return tab
  if (overlay.type === 'lesson') return overlay.post || feed.some(card => card.id === overlay.id && card.kind === 'lesson' && card.course_id == null) ? 'blog' : 'courses'
  if (['learning', 'course', 'certifications'].includes(overlay.type)) return 'courses'
  // AI Academy отдельный продукт: вкладка «Курсы» OG под ней не подсвечивается.
  if (overlay.type === 'academy') return tab === 'courses' ? 'home' : tab
  // Экраны, которые открываются с разных вкладок, не меняют выделение: человек остаётся там, откуда пришёл.
  if (['stories', 'advent', 'advent-season', 'door', 'companion-settings'].includes(overlay.type)) return tab
  return 'profile'
}

export function mayDiscardEditor(stack: Overlay[]) {
  return stack.some(overlay => overlay.type === 'editor' || overlay.type === 'course-editor' || overlay.type === 'advent-admin' ||
    (overlay.type === 'learning' || overlay.type === 'academy') && /(?:^|\/)admin(?:\/|$)/.test(overlay.path ?? ''))
}
