import type { Overlay, Tab } from '../store'
import { academyEntry, academyRoute } from './academy-entry.ts'
import { isWarmupStartParam, parseGuideStartParam, WARMUP_ID } from './discovery-events.ts'
import { coursesEntry } from './learning-entry.ts'
import { entryHashFromParam } from './outside-entry.ts'

export type NavigationSnapshot = { tab: Tab; stack: Overlay[] }
type NavigationStore = {
  getState(): NavigationSnapshot
  setState(state: NavigationSnapshot & { share?: null; reward?: null }): void
  subscribe(listener: (state: NavigationSnapshot, previous: NavigationSnapshot) => void): () => void
}
type Browser = Pick<Window, 'history' | 'location' | 'addEventListener' | 'removeEventListener'>
const stateKey = '__ogNavigation'
const session = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
let sequence = 0
let activeBack: (() => boolean) | undefined
let activeReplace: ((action: () => void) => void) | undefined

function learningRoute(path = '', academy = false) {
  const root = academy ? '/academy' : '/courses'
  const value = path.replace(/^#/, '').replace(/\/+$/, '')
  return value === root || value.startsWith(`${root}/`) ? value : `${root}${value.startsWith('/') ? value : `/${value}`}`.replace(/\/$/, '')
}

/** Only public route identifiers belong in a URL, never editor drafts or user data. */
export function navigationHash(state: NavigationSnapshot): string {
  for (const overlay of [...state.stack].reverse()) {
    if (overlay.type === 'advent') return '#/advent'
    if (overlay.type === 'advent-season') return '#/ai-practice-season'
    if (overlay.type === 'learning') return `#${learningRoute(overlay.path || '/og-practice')}`
    if (overlay.type === 'academy') return `#${learningRoute(overlay.path, true)}`
    if (overlay.type === 'lesson' && overlay.post) return `#/blog/${overlay.id}`
  }
  return state.tab === 'home' ? '' : `#/${state.tab}`
}

/** Telegram can reserve the fragment for WebApp launch data. */
export function appRouteHash(hash: string): string {
  return hash.startsWith('#/') ? hash : ''
}

/** A new hash replaces the visible route, including any stale reader/overlay. */
export function navigationFromHash(hash: string): NavigationSnapshot {
  const route = hash.replace(/\/+$/, '')
  if (route === '#/advent') return { tab: 'home', stack: [{ type: 'advent' }] }
  if (route === '#/ai-practice-season') return { tab: 'home', stack: [{ type: 'advent-season' }] }
  const tab = /^#\/(blog|profile|top|courses)$/.exec(route)?.[1] as Tab | undefined
  if (tab) return { tab, stack: [] }
  const post = /^#\/blog\/([1-9]\d*)$/.exec(route)
  if (post && Number.isSafeInteger(Number(post[1]))) return { tab: 'blog', stack: [{ type: 'lesson', id: Number(post[1]), post: true }] }
  // AI Academy открывается своим окном поверх главной: вкладка «Курсы» принадлежит курсам OG.
  const academy = route === '#/academy' || route.startsWith('#/academy/') ? route.slice(1) : academyRoute(route)
  if (academy) return { tab: 'home', stack: [{ type: 'academy', path: academy }] }
  if (route.startsWith('#/courses/')) return { tab: 'courses', stack: [{ type: 'learning', path: route.slice(1) }] }
  return { tab: 'home', stack: [] }
}

export type EntryContext = {
  /** Landing path of a static page or a browser visit, e.g. /courses/start/first-request. */
  pathname?: string
  /** The server has an active Advent season: the reminder opens it instead of the local practice calendar. */
  advent?: boolean
}

/**
 * The first screen for every kind of entry, decided before the shell renders.
 * An app route in the URL (`#/...`: reload, demo link) keeps its section, as on any hash change.
 * A link from outside (Telegram start parameter or landing path) opens the promised screen over
 * home, so Back from it returns home and nothing else is drawn underneath first.
 */
export function initialNavigation(startParam: string, hash: string, { pathname = '/', advent = false }: EntryContext = {}): NavigationSnapshot {
  const route = appRouteHash(hash)
  if (route) return navigationFromHash(route)
  const overHome = (overlay: Overlay): NavigationSnapshot => ({ tab: 'home', stack: [overlay] })
  const linked = entryHashFromParam(startParam)
  if (linked) {
    const target = navigationFromHash(linked)
    return target.stack.length ? { tab: 'home', stack: target.stack } : target
  }
  const courses = coursesEntry('', pathname, startParam)
  if (courses) return courses === '/courses' ? { tab: 'courses', stack: [] } : overHome({ type: 'learning', path: courses })
  const academy = academyEntry('', pathname, startParam)
  if (academy) return overHome({ type: 'academy', path: academy })
  const guide = parseGuideStartParam(startParam)
  if (guide) return overHome({ type: 'learning', path: `/courses/start/${guide.guideId}` })
  if (isWarmupStartParam(startParam)) return overHome({ type: 'learning', path: `/courses/start/${WARMUP_ID}` })
  // Bot posts and buttons: l<lesson>[_r<inviter>], c<course>, certifications, advent.
  const lesson = Number(/(?:^|_)l(\d+)/.exec(startParam)?.[1] ?? 0)
  if (Number.isSafeInteger(lesson) && lesson > 0) return overHome({ type: 'lesson', id: lesson })
  const course = Number(/(?:^|_)c(\d+)/.exec(startParam)?.[1] ?? 0)
  if (Number.isSafeInteger(course) && course > 0) return overHome({ type: 'course', id: course })
  if (startParam === 'certifications') return overHome({ type: 'certifications' })
  // Until the server opens a season, the reminder shows the local practice calendar, not an empty screen.
  if (/(?:^|_)advent(?:_|$)/.test(startParam)) return overHome({ type: advent ? 'advent' : 'advent-season' })
  return { tab: 'home', stack: [] }
}

type EntryStore<S extends { phase: string }> = {
  getState(): S
  setState(state: NavigationSnapshot): void
  subscribe(listener: (state: S, previous: S) => void): () => void
}

/**
 * Applies the entry route once per launch, in the same store update that makes the shell available,
 * so the shell's first render already shows the target. A subscription gate (locked, setup, error)
 * keeps the route until the person is let in; a later lock does not reopen it.
 * It runs inside boot's own state update: a failing resolver or analytics call must not turn a
 * successful boot into the error screen. The route then falls back to home and the error is
 * rethrown outside the update, where the global error reporter sees it.
 */
export function openEntryOnce<S extends { phase: string }>(store: EntryStore<S>, resolve: (state: S) => NavigationSnapshot, opened?: (snapshot: NavigationSnapshot) => void): () => void {
  let done = false
  const report = (error: unknown) => { queueMicrotask(() => { throw error }) }
  const open = (state: S) => {
    done = true
    let snapshot: NavigationSnapshot = { tab: 'home', stack: [] }
    try { snapshot = resolve(state) } catch (error) { report(error) }
    store.setState(snapshot)
    try { opened?.(snapshot) } catch (error) { report(error) }
  }
  if (store.getState().phase === 'ok') { open(store.getState()); return () => {} }
  const unsubscribe = store.subscribe((state, previous) => {
    if (done || state.phase !== 'ok' || previous.phase === 'ok') return
    unsubscribe()
    open(state)
  })
  return () => { done = true; unsubscribe() }
}

/**
 * A screen a link opened over home has no in-app parent yet. With no in-app history, Back from it
 * returns home in one step, as if the person had opened it from home. Inside a section opened by an
 * app route (`#/courses/...`) Back still walks up to the section's parent screens.
 */
export function entryOverHome(state: NavigationSnapshot): boolean {
  return state.tab === 'home' && state.stack.length === 1
}

/** App/Telegram Back never leaves the app on a direct entry. */
export function backWithinApp(fallback: () => void) {
  if (!activeBack?.()) { if (activeReplace) activeReplace(fallback); else fallback() }
}

/** One writer owns browser history; screens only update navigation state. */
export function bindAppNavigation(store: NavigationStore, browser: Browser = window) {
  type Entry = { id: string; previous?: string; state: NavigationSnapshot; url: string }
  const entries = new Map<string, Entry>()
  let current: Entry | undefined
  let restoring = false
  let replacing = false
  let pendingBack = false
  let queued: NavigationSnapshot | undefined
  const snapshot = (state: NavigationSnapshot): NavigationSnapshot => ({ tab: state.tab, stack: state.stack })
  const equal = (a: NavigationSnapshot, b: NavigationSnapshot) => a.tab === b.tab && JSON.stringify(a.stack) === JSON.stringify(b.stack)
  const url = (state: NavigationSnapshot) => {
    // An explicit home hash overrides /courses or /academy entry paths on reload.
    const hash = navigationHash(state) || (/^\/(courses|academy)(?:\/|$)/.test(browser.location.pathname) ? '#/' : '')
    return `${browser.location.pathname}${browser.location.search}${hash}`
  }
  const locationUrl = () => `${browser.location.pathname}${browser.location.search}${browser.location.hash}`
  const write = (state: NavigationSnapshot, replace = false) => {
    if (!replace && current && equal(current.state, state) && current.url === locationUrl()) return
    const entry = { id: `${session}:${++sequence}`, previous: replace ? current?.previous : current?.id, state: snapshot(state), url: url(state) }
    entries.set(entry.id, entry)
    current = entry
    // Store just an opaque ID. Reload restores a public route, not stale private overlays.
    browser.history[replace ? 'replaceState' : 'pushState']({ ...browser.history.state, [stateKey]: entry.id }, '', entry.url)
  }
  const apply = (state: NavigationSnapshot) => {
    restoring = true
    store.setState({ ...state, share: null, reward: null })
    restoring = false
  }
  const goBack = () => {
    if (pendingBack) return true
    if (!current?.previous || !entries.has(current.previous)) return false
    pendingBack = true
    browser.history.back()
    return true
  }
  const restore = () => {
    const known = entries.get(browser.history.state?.[stateKey])
    if (known && known.url === locationUrl()) {
      current = known
      apply(known.state)
    } else {
      // hashchange may inherit the previous entry's state. Trust it only with its URL.
      const state = navigationFromHash(browser.location.hash)
      current = undefined
      write(state, true)
      apply(state)
    }
    pendingBack = false
    if (queued) { const next = queued; queued = undefined; write(next); apply(next) }
  }
  write(store.getState(), true)
  activeBack = goBack
  const replace = (action: () => void) => { replacing = true; try { action() } finally { replacing = false } }
  activeReplace = replace
  browser.addEventListener('popstate', restore)
  browser.addEventListener('hashchange', restore)
  const unsubscribe = store.subscribe((next, previous) => {
    if (restoring || equal(next, previous)) return
    if (replacing) { write(next, true); return }
    if (pendingBack) { queued = snapshot(next); return }
    // Resolving a legacy course is a redirect, not another user navigation.
    if (next.stack.length === previous.stack.length && previous.stack.at(-1)?.type === 'course' && next.stack.at(-1)?.type === 'learning') { write(next, true); return }
    // A dismissed overlay returns to its original entry, rather than adding a new
    // entry that Back would immediately reopen. No known parent: normalize in place.
    if (next.tab === previous.tab && next.stack.length < previous.stack.length) {
      let parent = current?.previous && entries.get(current.previous), distance = 1
      while (parent && !equal(parent.state, next)) { parent = parent.previous && entries.get(parent.previous); distance++ }
      if (parent) { pendingBack = true; browser.history.go(-distance) }
      else write(next, true)
    } else write(next)
  })
  return () => {
    unsubscribe()
    browser.removeEventListener('popstate', restore)
    browser.removeEventListener('hashchange', restore)
    if (activeBack === goBack) { activeBack = undefined; activeReplace = undefined }
  }
}
