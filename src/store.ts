import { create } from 'zustand'
import { api, ApiError, isDemo } from './lib/api'
import { achievement } from './lib/game'
import { projectProgress } from './lib/journey'
import { demoPlatformXp } from './lib/experience'
import type { ShareCard } from './lib/shareCard'
import type { AdminCourse, AdventSummary, Card, CompleteResult, Course, Kind, Lesson, Me, Meta } from './lib/types'

export type Tab = 'home' | 'courses' | 'blog' | 'top' | 'profile'

/** Отступы карточки от краёв приложения — из неё раскрывается экран урока. */
export interface Inset {
  top: number
  right: number
  bottom: number
  left: number
}

export function insetOf(el: Element): Inset {
  const r = el.getBoundingClientRect()
  const root = (document.getElementById('app') ?? document.body).getBoundingClientRect()
  return { top: r.top - root.top, right: root.right - r.right, bottom: root.bottom - r.bottom, left: r.left - root.left }
}

export type Overlay =
  | { type: 'lesson'; id: number; from?: Inset; post?: boolean }
  | { type: 'stories'; id: number }
  | { type: 'course'; id: number; from?: Inset }
  | { type: 'lab' }
  | { type: 'companion-settings' }
  | { type: 'journey' | 'club' | 'services' }
  | { type: 'academy'; path?: string }
  /** `source: 'post'` marks a course opened from a news post, for the course_view and course_preview events. */
  | { type: 'learning'; path?: string; source?: 'post' }
  | { type: 'admin' }
  | { type: 'admin-content'; scope: 'blog' | 'stories' | 'legacy' }
  | { type: 'analytics' }
  | { type: 'courses-admin' }
  | { type: 'access-admin' }
  | { type: 'course-editor'; course: AdminCourse | null }
  | { type: 'editor'; lesson: Lesson | null; kind: Kind }
  | { type: 'advent'; season?: string }
  | { type: 'advent-season' }
  | { type: 'certifications'; focusId?: string }
  | { type: 'door'; day: number; season?: string }
  | { type: 'advent-admin' }

export interface Reward {
  result: CompleteResult
  fromXp: number
  lessonId: number
  stayInReader?: boolean
}

export interface Toast {
  id: number
  text: string
  emoji?: string
}

type Phase = 'loading' | 'outside' | 'ok' | 'locked' | 'setup' | 'error'

interface Store {
  phase: Phase
  errorCode: string | null
  refreshErrorCode: string | null
  refreshing: boolean
  me: Me | null
  feed: Card[]
  courses: Course[]
  /** Сводка адвента для главной; null — календарь выключен или закончился. */
  advent: AdventSummary | null
  meta: Meta
  tab: Tab
  stack: Overlay[]
  reward: Reward | null
  /** Карточка, для которой открыта шторка «Поделиться». */
  share: ShareCard | null
  toasts: Toast[]
  seen: number[]
  boot: (force?: boolean) => Promise<Phase>
  setPhase: (phase: Phase) => void
  setTab: (tab: Tab) => void
  /** Main navigation exits the reader and any parent overlays in one update. */
  navigateTab: (tab: Tab) => void
  push: (overlay: Overlay) => void
  pop: () => void
  setMe: (me: Me) => void
  setAdvent: (advent: AdventSummary | null) => void
  patchCard: (id: number, patch: Partial<Card>) => void
  /** Call only after the server confirms completion; never grants course access. */
  markLessonCompleted: (id: number) => void
  setReward: (reward: Reward | null) => void
  toast: (text: string, emoji?: string) => void
  unlocked: (codes: string[]) => void
  markSeen: (id: number) => void
  /** Сервер сказал, что подписки больше нет — закрываем приложение воротами. */
  guard: (e: unknown) => void
}

const SEEN_KEY = 'elaz-ed-seen'

function loadSeen(): number[] {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]')
  } catch {
    return []
  }
}

let bootRequest = 0
let toastId = 0
/** 2,6 с на короткое сообщение, плюс время на чтение длинного, но не дольше 6 с. */
export const toastDuration = (text: string) => Math.min(6000, 2600 + Math.max(0, text.length - 30) * 45)
const isDemoProgress = (me: Me) => isDemo ? projectProgress(me, demoPlatformXp()) : me

declare global {
  interface Window {
    __store?: unknown
  }
}

export const useStore = create<Store>((set, get) => ({
  phase: 'loading',
  errorCode: null,
  refreshErrorCode: null,
  refreshing: false,
  me: null,
  feed: [],
  courses: [],
  advent: null,
  meta: { channel: { title: null, invite: null }, bot: { username: null, main_app: false } },
  tab: 'home',
  stack: [],
  reward: null,
  share: null,
  toasts: [],
  seen: loadSeen(),

  boot: async (force) => {
    const request = ++bootRequest
    const background = get().phase === 'ok' && get().me !== null
    if (background) set({ refreshing: true })
    try {
      const b = await api.boot(force)
      if (request !== bootRequest) return get().phase
      const meta = { channel: b.channel, bot: b.bot }
      if (b.status === 'ok') {
        set({ phase: 'ok', me: isDemoProgress(b.me), feed: b.feed, courses: b.courses ?? [], advent: b.advent ?? null, meta, errorCode: null, refreshErrorCode: null, refreshing: false })
        if (b.new_achievements?.length) get().unlocked(b.new_achievements)
      } else set({ phase: b.status, meta, stack: [], reward: null, errorCode: null, refreshErrorCode: null, refreshing: false })
      return b.status
    } catch (e) {
      if (request !== bootRequest) return get().phase
      const code = e instanceof ApiError ? e.code : 'server'
      const accessDenied = e instanceof ApiError && (e.status === 401 || e.status === 403)
      if (background && get().phase === 'ok' && !accessDenied) {
        // The mutation already succeeded. A failed read must not unmount its result
        // or invite the user to repeat a payment, completion, or other write.
        set({ refreshErrorCode: code, refreshing: false })
      } else {
        set({ phase: code === 'locked' ? 'locked' : 'error', errorCode: code, refreshErrorCode: null, refreshing: false,
          ...(accessDenied ? { stack: [], reward: null } : {}) })
      }
      return 'error'
    }
  },

  setPhase: (phase) => {
    bootRequest++
    set({ phase, refreshing: false, refreshErrorCode: null })
  },
  setTab: (tab) => set({ tab, stack: [] }),
  navigateTab: (tab) => set({ tab, stack: [] }),
  push: (overlay) => set((s) => ({ stack: [...s.stack, overlay] })),
  pop: () => set((s) => ({ stack: s.stack.slice(0, -1) })),
  setMe: (me) => set({ me: isDemoProgress(me) }),
  setAdvent: (advent) => set({ advent }),
  patchCard: (id, patch) => set((s) => ({ feed: s.feed.map((c) => (c.id === id ? { ...c, ...patch } : c)) })),
  markLessonCompleted: (id) => set((s) => {
    const card = s.feed.find(item => item.id === id)
    return {
      feed: s.feed.map(item => item.id === id && !item.completed ? { ...item, completed: true } : item),
      courses: s.courses.map(course => {
        const lesson = course.practice_lessons?.find(item => item.id === id)
        const previous = lesson ?? (card?.kind === 'lesson' && card.course_id === course.id ? card : undefined)
        if (!previous || previous.completed) return course
        return {
          ...course,
          done: Math.min(course.lessons, course.done + 1),
          ...(lesson ? { practice_lessons: course.practice_lessons!.map(item => item.id === id ? { ...item, completed: true } : item) } : {}),
        }
      }),
    }
  }),
  setReward: (reward) => set({ reward }),

  // Длинное сообщение переносится на несколько строк и висит дольше: его нужно успеть прочитать.
  toast: (text, emoji) => {
    const id = ++toastId
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, emoji }] }))
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), toastDuration(text))
  },

  unlocked: (codes) => {
    codes.forEach((code, i) => {
      const a = achievement(code)
      if (a) setTimeout(() => get().toast(`Ачивка: ${a.title}`, a.emoji), 500 + i * 900)
    })
  },

  markSeen: (id) => {
    if (get().seen.includes(id)) return
    const seen = [...get().seen, id]
    set({ seen })
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-300)))
    } catch {
      /* приватный режим */
    }
  },

  guard: (e) => {
    if (e instanceof ApiError && e.code === 'locked') {
      bootRequest++
      set({ phase: 'locked', stack: [], reward: null, refreshing: false, refreshErrorCode: null })
    }
  },
}))

// Только в разработке: позволяет переключать состояния приложения из консоли.
if (import.meta.env.DEV) window.__store = useStore
