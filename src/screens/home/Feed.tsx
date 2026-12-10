import { plainDashes } from '../../lib/plain-dashes'
import { CoverImage } from '../../CoverImage'
import { Bookmark, Check, Plus, RefreshCw, Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Card, GradientName } from '../../lib/types'
import { dayInWords, filterNewsPosts, groupNewsByDay, newestPosts, newsCardSource, newsDay, newsSectionOf, postTeaser, type NewsSection } from '../../lib/discovery'
import { newsTextDates } from '../../lib/news-dates'
import { useBlogFeed } from '../../lib/blog-feed'
import { useReadPosts } from '../../lib/blog-read'
import { toggleFollowedTopic, toggleSavedPost, useFollowedTopics, useSavedPosts } from '../../lib/blog-library'
import { knowledgeTopics } from '../../lib/knowledge'
import { feedCategories, newsCategory } from '../../lib/news-categories'
import { GRADIENTS } from '../../lib/game'
import { useStore } from '../../store'
import { Tap } from '../../ui'
import { defaultBlogView, useBlogView, useNewsQueue, type BlogView } from './blog-view'
import { track } from '../../lib/track'
import './free-first.css'

const sections: [NewsSection, string][] = [['news', 'Новости'], ['library', 'Разборы'], ['saved', 'Сохранённые']]
// The closed NEWS v2 rubrics keep one colour each; older labels use the card's own gradient.
const rubricGradients: Record<string, GradientName> = { 'Модели': 'aurora', 'Контент и визуалы': 'sunset', 'Код и агенты': 'ocean', 'Работа и команды': 'mint', 'Исследования': 'candy' }
const yearOf = (card: Card) => Number((newsDay(card) ?? '').slice(0, 4)) || new Date().getFullYear()

/** A missing or broken cover: the rubric gradient with the card emoji, never a broken image icon. */
function CoverFallback({ card, size }: { card: Card; size: 'hero' | 'thumb' }) {
  const gradient = GRADIENTS[rubricGradients[newsCategory(card.category)] ?? card.gradient] ?? GRADIENTS.aurora
  return <div className="news-cover-fallback" data-size={size} aria-hidden="true">
    <span className="news-cover-fallback-tint" style={{ background: gradient.css }}/>
    <span className="news-cover-fallback-emoji">{card.emoji || '📰'}</span>
  </div>
}

function NewsCover({ card, size }: { card: Card; size: 'hero' | 'thumb' }) {
  const fallback = <CoverFallback card={card} size={size}/>
  return card.cover_url ? <CoverImage src={card.cover_url} className="h-full w-full object-cover" fallback={fallback}/> : fallback
}

type CardProps = { card: Card; onOpen: (card: Card, kind: 'hero' | 'row') => void }

function useCardState(card: Card) {
  const me = useStore(s => s.me)
  const read = useReadPosts(me?.id ?? 0)
  const saved = useSavedPosts(me?.id ?? 0)
  const isSaved = saved.includes(card.id)
  const isRead = read.includes(card.id)
  const title = plainDashes(card.title)
  const day = newsDay(card)
  const meta = [newsCardSource(card), day ? dayInWords(day, new Date().getFullYear()) : '', card.minutes > 0 ? `${card.minutes} мин` : ''].filter(Boolean).join(' · ')
  const save = () => {
    if (!me) return
    const value = toggleSavedPost(me.id, card.id, saved => track('blog_save', { saved, source: 'blog' }, card.id))
    useStore.getState().toast(value ? 'Добавлено в сохранённые' : 'Удалено из сохранённых')
  }
  const label = `Читать: ${title}${isRead ? '. Прочитано' : ''}`
  return { isSaved, isRead, title, meta, save, label }
}

function SaveButton({ saved, onClick }: { saved: boolean; onClick: () => void }) {
  return <Tap onClick={onClick} aria-label={saved ? 'Убрать из сохранённых' : 'Сохранить публикацию'} aria-pressed={saved} className="news-card-save"><Bookmark size={19} fill={saved ? 'currentColor' : 'none'}/></Tap>
}

function CardMeta({ meta, isRead }: { meta: string; isRead: boolean }) {
  return <span className="news-card-meta">{isRead && <Check size={13} className="shrink-0" aria-hidden="true"/>}<span className="min-w-0 truncate">{meta}</span></span>
}
/** Editorial choice: violet text on the card surface with a border, never on a violet tint (DESIGN.md contrast). */
const Pick = ({ pinned }: { pinned: boolean }) => pinned ? <span className="news-card-pick">Выбор автора</span> : null

/** The first news of a day: cover 16:9 on top, publisher, date and minutes, title, a two-line lead. */
export function NewsHeroCard({ card, onOpen }: CardProps) {
  const { isSaved, isRead, title, meta, save, label } = useCardState(card)
  const teaser = plainDashes(newsTextDates(postTeaser(card), yearOf(card)))
  return <article className="news-card news-card-hero" data-read={isRead || undefined}>
    <Tap onClick={() => onOpen(card, 'hero')} className="news-card-open" aria-label={label}>
      <span className="news-card-cover"><NewsCover card={card} size="hero"/></span>
      <span className="news-card-body">
        <CardMeta meta={meta} isRead={isRead}/>
        <span className="news-card-title news-card-title-hero">{title}</span>
        {teaser && teaser !== title && <span className="news-card-lead">{teaser}</span>}
        <Pick pinned={!!card.pinned}/>
      </span>
    </Tap>
    {/* The bookmark sits in the space the meta line leaves free, aligned under the cover. */}
    <span className="news-card-hero-actions"><span className="news-card-cover-space"/><span className="flex justify-end px-1.5 pt-1"><SaveButton saved={isSaved} onClick={save}/></span></span>
  </article>
}

/** Every other item: a 92 px thumbnail, meta and a title of up to three lines; the bookmark has its own column. */
export function NewsRowCard({ card, onOpen }: CardProps) {
  const { isSaved, isRead, title, meta, save, label } = useCardState(card)
  return <article className="news-card news-card-row" data-read={isRead || undefined}>
    <Tap onClick={() => onOpen(card, 'row')} className="news-card-open news-card-row-open" aria-label={label}>
      <span className="news-card-thumb"><NewsCover card={card} size="thumb"/></span>
      <span className="news-card-row-text">
        <CardMeta meta={meta} isRead={isRead}/>
        <span className="news-card-title">{title}</span>
        <Pick pinned={!!card.pinned}/>
      </span>
    </Tap>
    <SaveButton saved={isSaved} onClick={save}/>
  </article>
}

/** Latest means chronological: editorial choices are labelled, with no artificial XP gate. */
export function Feed({ lessons, scroller, compact = false }: { lessons: Card[]; scroller?: RefObject<HTMLElement | null>; compact?: boolean }) {
  const archiveView = useBlogView()
  const [compactView, setCompactView] = useState(defaultBlogView)
  const { query, category, filter, topic } = compact ? compactView : archiveView
  // Home always shows the news section; the archive keeps the chosen segment.
  const section: NewsSection = compact ? 'news' : archiveView.section ?? 'news'
  const searching = !compact && (archiveView.searching || !!query)
  const set = (value: Partial<BlogView>) => {
    if (compact) setCompactView(view => ({ ...view, ...value }))
    else archiveView.set(value)
  }
  const [revision, setRevision] = useState(0)
  const [homeWindow, setHomeWindow] = useState({ key: '', count: 3 })
  const me = useStore(s => s.me)
  const push = useStore(s => s.push)
  const read = useReadPosts(me?.id ?? 0)
  const saved = useSavedPosts(me?.id ?? 0)
  const followed = useFollowedTopics(me?.id ?? 0)
  // Saved items and Home's fallback need both kinds, so only the archive's news and guides ask the server for one section.
  const remote = useBlogFeed(true, me?.id ?? 0, `${revision}:${lessons.map(p => `${p.id}:${p.pinned}:${p.published_at}`).join('|')}`, compact || section === 'saved' ? undefined : section)
  const sentinel = useRef<HTMLDivElement>(null)
  const posts = useMemo(() => newestPosts(remote.posts ?? lessons), [lessons, remote.posts])
  const sectionPosts = section === 'saved' ? posts.filter(post => saved.includes(post.id)) : posts.filter(post => newsSectionOf(post) === section)
  const categories = ['Все', ...feedCategories(sectionPosts.map(p => p.category), category)]
  const selectedCategory = newsCategory(category)
  const currentTopic = knowledgeTopics.find(item => item.id === topic)
  const selection = { query, category, topic, filter, section }
  let found = filterNewsPosts(posts, selection, read, saved)
  // Without any loaded news, Home still shows the latest guides instead of an empty block.
  const homeFallback = compact && !found.length
  if (homeFallback) found = filterNewsPosts(posts, { ...selection, section: undefined }, read, saved)
  const grouped = section === 'news' && !homeFallback
  const groups = grouped ? groupNewsByDay(found) : [{ day: null, label: '', posts: found }]
  const ordered = groups.flatMap(group => group.posts)
  const selectionKey = JSON.stringify([query, category, topic, filter, section])
  const visibleLimit = homeWindow.key === selectionKey ? homeWindow.count : 3
  const visible = compact ? ordered.slice(0, visibleLimit) : ordered
  // Home grows only on request; the archive retains its existing infinite scroll.
  const showMore = () => {
    setHomeWindow({ key: selectionKey, count: visibleLimit + 3 })
    if (ordered.length <= visibleLimit) void remote.load(true)
  }
  const segments = useRef<HTMLDivElement>(null)
  // «Сбросить» disappears with the selection: keep keyboard and screen reader focus on the chosen segment.
  const reset = () => {
    set({ ...defaultBlogView, section })
    if (!compact) requestAnimationFrame(() => segments.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true }))
  }
  const open = (card: Card, kind: 'hero' | 'row') => {
    useNewsQueue.getState().set(ordered)
    track('news_open', { source: compact ? 'home' : 'blog', position: ordered.indexOf(card) + 1, card: kind, section: compact ? newsSectionOf(card) : section }, card.id)
    push({ type: 'lesson', id: card.id, post: true })
  }
  const hasSelection = !!query.trim() || category !== 'Все' || topic !== 'all'
  const activeFilters = hasSelection || filter === 'unread'
  useEffect(() => {
    const node = sentinel.current
    if (compact || !node || !remote.more || remote.busy || remote.error || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) void remote.load() }, { root: scroller?.current ?? node.closest('[data-tab-scroll]'), rootMargin: '400px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [compact, remote.more, remote.busy, remote.error, remote.load, posts.length, found.length, scroller])

  const empty = section === 'saved'
    ? ['Сохрани то, что пригодится', 'Нажми на закладку у публикации, и она появится здесь.']
    : filter === 'unread' ? ['Всё прочитано', 'Новые материалы появятся здесь после публикации.']
    : section === 'library' ? ['Пока без разборов', 'Здесь появятся гайды, промпты и обзоры инструментов.']
    : ['Свежих новостей пока нет', 'Новости появляются здесь в день публикации. Пока загляни в разборы.']
  const emptyHeading = remote.legacy ? 'В загруженной подборке пока пусто' : remote.more ? compact ? 'В загруженной подборке пока пусто' : 'Ищем публикации…' : hasSelection ? 'По запросу пока пусто' : empty[0]
  const emptyDescription = remote.legacy ? 'Попробуй другие фильтры или обнови подборку, чтобы проверить новые публикации.' : remote.more ? compact ? 'В архиве могут быть другие новости. Загрузи следующую страницу.' : 'Подгружаем архив, чтобы найти подходящее.' : hasSelection ? 'Попробуй другую рубрику или сократи поисковый запрос.' : empty[1]
  const filterSummary = [filter === 'unread' ? 'Непрочитанные' : '', query.trim() ? `«${query.trim()}»` : '', currentTopic?.label ?? '', category !== 'Все' ? category : ''].filter(Boolean).join(' · ')
  const renderCard = (card: Card, hero: boolean) => hero ? <NewsHeroCard key={card.id} card={card} onOpen={open}/> : <NewsRowCard key={card.id} card={card} onOpen={open}/>
  return <section aria-label={compact ? 'Последние новости' : 'Лента новостей'}>
    {searching && <label className="mb-3 flex min-h-12 items-center gap-3 rounded-2xl border border-line bg-card px-4"><Search size={18} className="shrink-0 text-mute" aria-hidden="true"/><input id="news-search" type="search" aria-label="Поиск в новостях" placeholder="Название, тема или издатель" className="news-search min-w-0 flex-1 bg-transparent py-3 text-base outline-none" value={query} onChange={e => set({ query: e.target.value })}/>{query && <Tap aria-label="Очистить поиск" onClick={() => set({ query: '' })} className="grid h-11 w-11 shrink-0 place-items-center"><X size={17}/></Tap>}</label>}
    {!compact && <div ref={segments} className="reader-filter-tabs mb-3" role="group" aria-label="Раздел ленты">{sections.map(([id, label]) => <Tap key={id} aria-pressed={section === id} onClick={() => set({ section: id, category: 'Все' })}>{label}</Tap>)}</div>}
    {!compact && (categories.length > 2 || category !== 'Все') && <div className="no-bar -mx-5 mb-3 flex gap-2 overflow-x-auto px-5 pb-1" role="group" aria-label="Рубрики">{categories.map(item => <Tap key={item} aria-pressed={selectedCategory === item} onClick={() => set({ category: item })} className={`min-h-11 shrink-0 rounded-full border px-4 text-sm ${selectedCategory === item ? 'border-violet bg-violet text-on-violet' : 'border-line bg-card text-mute'}`}>{item}</Tap>)}</div>}
    {activeFilters && <div className="mb-3 flex items-center justify-between gap-2"><p className="min-w-0 break-words text-xs text-mute" role="status">{filterSummary}</p><Tap onClick={reset} aria-label="Сбросить выбранные фильтры" className="min-h-11 shrink-0 px-2 text-xs font-semibold text-violet">Сбросить</Tap></div>}
    {!compact && currentTopic && <div className="mb-3 rounded-2xl border border-line bg-card p-4"><p className="text-sm leading-relaxed text-mute">{currentTopic.beginner}</p><Tap aria-pressed={followed.includes(currentTopic.id)} onClick={() => { if (me) toggleFollowedTopic(me.id, currentTopic.id) }} className="mt-2 flex min-h-11 items-center gap-1.5 text-sm font-semibold text-violet">{followed.includes(currentTopic.id) ? <Check size={16}/> : <Plus size={16}/>}{followed.includes(currentTopic.id) ? 'В моих темах' : 'Добавить в мои темы'}</Tap></div>}
    {remote.legacy && <div className="mb-4 flex items-center justify-between gap-3"><p className="text-xs leading-relaxed text-mute">Показана загруженная подборка. Обнови её, чтобы проверить новые публикации.</p><Tap disabled={remote.busy} aria-label="Обновить публикации" onClick={() => setRevision(value => value + 1)} className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line bg-card text-violet disabled:opacity-40"><RefreshCw size={18} className={remote.busy ? 'animate-spin' : ''}/></Tap></div>}
    {remote.busy && <p className="mb-3 text-xs text-mute" role="status">Загружаем публикации…</p>}
    {found.length > 0
      ? compact
        ? <div className="space-y-3">{visible.map((card, index) => renderCard(card, index === 0))}</div>
        : <div className="space-y-5">{groups.map(group => <div key={group.day ?? 'all'} className="space-y-3">{grouped && <h2 className="news-day">{group.label}</h2>}{group.posts.map((card, index) => renderCard(card, grouped && index === 0))}</div>)}</div>
      : !remote.error && !remote.busy ? <div className="reader-empty"><Bookmark size={25} className="mx-auto mb-3 text-violet" aria-hidden="true"/><h2 className="text-lg font-semibold">{emptyHeading}</h2><p className="mt-2 text-base leading-relaxed text-mute">{emptyDescription}</p>{!compact && section === 'news' && !remote.more && !hasSelection && filter !== 'unread' && <Tap onClick={() => set({ section: 'library', category: 'Все' })} className="mt-4 min-h-11 rounded-full border border-violet/40 bg-card px-4 text-sm font-semibold text-violet">Открыть разборы</Tap>}</div> : null}
    <div ref={sentinel} className="mt-4 pb-4" aria-live="polite">
      {remote.error ? <div className="rounded-2xl border border-line bg-card p-4 text-base"><p role="alert">Не удалось загрузить публикации. Попробуй ещё раз.</p><Tap disabled={remote.busy} onClick={() => void remote.load(true)} className="mt-3 min-h-12 w-full rounded-xl border border-line text-sm font-semibold">Повторить загрузку</Tap></div> : compact && ordered.length > visible.length ? <Tap onClick={showMore} className="min-h-12 w-full rounded-2xl border border-line bg-card text-sm font-semibold">Показать ещё</Tap> : remote.more ? <Tap disabled={remote.busy} aria-label="Загрузить следующую страницу публикаций" onClick={() => compact ? showMore() : void remote.load(true)} className="min-h-12 w-full rounded-2xl border border-line bg-card text-sm font-semibold">{remote.busy ? 'Загружаем публикации…' : compact && !found.length ? 'Искать дальше в архиве' : 'Ещё публикации'}</Tap> : null}
    </div>
  </section>
}
