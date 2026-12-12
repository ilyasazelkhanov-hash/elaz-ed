import { ReadingSize, useLargeText } from './ReadingSize'
import { plainDashes } from '../lib/plain-dashes'
import { CoverImage } from '../CoverImage'
import { ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, Heart, Send } from 'lucide-react'
import { useCallback, useEffect } from 'react'
import type { Card, Lesson } from '../lib/types'
import { markPostRead } from '../lib/blog-read'
import { toggleSavedPost, useSavedPosts } from '../lib/blog-library'
import { newsArticleBody, newsCourseRecommendations, newsPractice, readingMinutes } from '../lib/news-reader'
import { newsTextDates } from '../lib/news-dates'
import { dayInWords, isDatedNews, newsCardSource, newsDay, nextNewsPost, sectionReadingOrder } from '../lib/discovery'
import { normalizeEditorial, primarySourcesForReader } from '../lib/editorial'
import { newsSourceLinks } from '../../supabase/functions/_shared/news'
import { practiceOffer } from '../lib/og-course-access'
import { practicePath } from '../lib/og-practice'
import { track } from '../lib/track'
import { useStore } from '../store'
import { Video } from '../Video'
import { Markdown } from '../Markdown'
import { EditorialMetadata } from '../EditorialMetadata'
import { useNewsQueue } from './home/blog-view'
import { Cta, Tap } from '../ui'
import './home/free-first.css'

type Editorial = { cover_credit?: unknown; cover_kind?: unknown }
const thisYear = () => new Date().getFullYear()
/** Sources the reader shows once (line under the lead or footer box): their links disappear from the text. */
function shownSources(editorial: unknown, news: boolean) {
  if (news) return newsSourceLinks(editorial).filter(source => source.url)
  try { return primarySourcesForReader(normalizeEditorial(editorial)?.sources) } catch { return [] }
}
/**
 * «Кадр: Google» only when the frame is credited or marked official: legacy self-made slides get no false credit.
 * A rewritten old news keeps its branded slide as `brand_template`: «Обложка: OG CRE8R», never «Кадр».
 */
function coverCaption(editorial: unknown, publisher: string) {
  const meta = (editorial && typeof editorial === 'object' ? editorial : {}) as Editorial
  const credit = typeof meta.cover_credit === 'string' ? meta.cover_credit.trim() : ''
  if (meta.cover_kind === 'brand_template') return `Обложка: ${credit || 'OG CRE8R'}`
  const name = credit || (typeof meta.cover_kind === 'string' && meta.cover_kind ? publisher : '')
  return name ? `Кадр: ${name}` : undefined
}

/** Blog reading has no quiz, completion call or XP claim. */
export function PostScreen({ id, post, preview, error, retry, like, share }: { id: number; post: Lesson | null; preview: Card | undefined; error: boolean; retry: () => void; like: () => void; share: () => void }) {
  const large = useLargeText()
  const me = useStore(s => s.me)
  const pop = useStore(s => s.pop)
  const push = useStore(s => s.push)
  const feed = useStore(s => s.feed)
  const queue = useNewsQueue(s => s.cards)
  const view = post ?? preview
  const saved = useSavedPosts(me?.id ?? 0)
  const isSaved = !!id && saved.includes(id)
  const courses = useStore(s => s.courses)
  const news = !!view && isDatedNews(view)
  const section = news ? 'news' : 'library'
  const day = view ? newsDay(view) : null
  const articleYear = Number(day?.slice(0, 4)) || thisYear()
  const date = day ? dayInWords(day, thisYear()) : ''
  const sources = news ? newsSourceLinks(view?.editorial) : []
  const caption = view ? coverCaption(view.editorial, sources[0]?.name ?? '') : undefined
  const practice = post ? newsPractice(post.editorial, courses) : null
  const recommendations = post && !practice ? newsCourseRecommendations(post, courses) : []
  const next = view ? nextNewsPost(id, queue, sectionReadingOrder(feed, section)) : null
  // Older bodies repeat the lead as their first paragraph.
  const authored = post ? (post.subtitle && post.body.startsWith(post.subtitle) ? post.body.slice(post.subtitle.length).trimStart() : post.body) : ''
  const body = post ? newsTextDates(newsArticleBody(authored, { sources: shownSources(post.editorial, news), news }), articleYear) : ''
  // Карточка в ленте показывает card.minutes: то же число должно стоять в читалке, расчёт по тексту только как запасной вариант.
  const minutes = view?.minutes || (post ? readingMinutes(newsArticleBody(post.body)) : 0)
  const save = () => {
    if (!me || !id) return
    const selected = toggleSavedPost(me.id, id, (selected) => track('blog_save',{source:'post',saved:selected},id))
    useStore.getState().toast(selected ? 'Добавлено в сохранённые' : 'Удалено из сохранённых')
  }
  const openPractice = () => {
    if (!practice) return
    track('news_practice_click', { source: 'post', kind: 'practice', course_key: practice.outline.key, course_id: practice.course.id, section }, id)
    push({ type: 'learning', path: practicePath(practice.outline.key, practice.lesson.key), source: 'post' })
  }
  const openNext = () => {
    if (!next) return
    track('news_next_click', { source: 'post', next_id: next.id, section }, id)
    push({ type: 'lesson', id: next.id, post: true })
  }
  useEffect(() => { if (post && me) markPostRead(me.id, post.id) }, [post?.id, me?.id])
  // Read to the end: the marker after the text came into view once while this article was open.
  // Markdown mounts the marker only with the rendered text: next to the loading placeholder it was visible at once.
  const postId = post?.id
  const readEnd = useCallback((node: HTMLDivElement | null) => {
    if (!node || !postId || typeof IntersectionObserver === 'undefined') return
    let sent = false
    // A jump to the end (End key, a long fling) can carry the marker past the view between two frames: above the view counts too.
    const observer = new IntersectionObserver(entries => {
      if (sent || !entries.some(entry => entry.isIntersecting || (!!entry.rootBounds && entry.boundingClientRect.bottom <= entry.rootBounds.top))) return
      sent = true
      observer.disconnect()
      track('news_read_complete', { source: 'post', section }, postId)
    }, { root: node.closest('article') })
    observer.observe(node)
    return () => observer.disconnect()
  }, [postId, section])

  return <section className="studio-article absolute inset-0 z-30 flex flex-col bg-bg" data-large={large} aria-label="Новость">
    <header className="flex shrink-0 items-center gap-2 border-b border-line px-4 pb-3" style={{ paddingTop: 'calc(var(--top) + 12px)' }}>
      <Tap onClick={pop} aria-label="Назад" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-card"><ArrowLeft size={21}/></Tap>
      <span className="min-w-0 flex-1 font-display text-sm font-semibold">OG · {news ? 'Новости' : 'Разборы'}</span>
      <ReadingSize/>
      <Tap onClick={save} disabled={!view} aria-label={isSaved ? 'Убрать из сохранённых' : 'Сохранить публикацию'} aria-pressed={isSaved} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-card text-violet"><Bookmark size={19} fill={isSaved ? 'currentColor' : 'none'}/></Tap>
      <Tap onClick={share} disabled={!view} aria-label="Поделиться публикацией" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-card"><Send size={19}/></Tap>
    </header>
    <article className="scroll selectable min-h-0 flex-1 px-5 pb-6 pt-5">
      <div className="article-line" aria-hidden="true"/>
      {view && <>
        {view.cover_url && <CoverImage src={view.cover_url} loading="eager" className="aspect-video w-full rounded-2xl object-cover" figureClassName="mb-5" caption={caption} fallback={null}/>}
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs leading-relaxed text-mute"><span className="font-semibold text-violet">{view.category || 'ИИ и инструменты'}</span>{date && <><span aria-hidden="true">·</span><time dateTime={day ?? undefined}>{date}</time></>}{minutes > 0 && <><span aria-hidden="true">·</span><span>{minutes} мин</span></>}</p>
        <h1 className="mt-3 font-display text-[23px] font-semibold leading-[1.28] tracking-tight" style={{ overflowWrap: 'anywhere' }}>{plainDashes(view.title)}</h1>
        {view.subtitle && <p className="mt-3 text-[17px] leading-relaxed text-mute">{plainDashes(newsTextDates(view.subtitle, articleYear))}</p>}
        {sources.length > 0 && <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-sm"><span className="text-mute">Источник:</span>{sources.map((source, index) => <span key={source.name} className="inline-flex items-center">{source.url ? <a href={source.url} target="_blank" rel="noopener noreferrer" aria-label={`Источник: ${source.name}, откроется сайт издателя`} className="inline-flex min-h-11 items-center gap-0.5 font-semibold text-violet">{source.name}<ArrowUpRight size={15} aria-hidden="true"/></a> : <span className="font-semibold">{source.name}</span>}{index < sources.length - 1 && <span className="text-mute">,</span>}</span>)}</p>}
        <EditorialMetadata metadata={view.editorial} news/>
      </>}
      {!post && !error && <div role="status" aria-label="Загрузка публикации" className="mt-6 space-y-3">{[1, 2, 3].map(i => <div key={i} className="skeleton h-5 rounded-full"/>)}</div>}
      {error && <div role="alert" className="mt-6 rounded-2xl border border-line bg-card p-5"><p>Публикация не загрузилась. Попробуй ещё раз.</p><Cta className="mt-4" onClick={retry}>Повторить загрузку</Cta></div>}
      {post && <>
        {post.video_url && <div className="mt-5"><Video url={post.video_url}/></div>}
        <div className="mt-6"><Markdown className="prose-ed prose-news" text={body}><div ref={readEnd} aria-hidden="true" className="h-px"/></Markdown></div>
        <EditorialMetadata metadata={post.editorial} section="sources" news showSources={!news}/>
        {practice ? <section aria-label="Практика по теме новости" className="news-practice mt-8">
          <p className="reader-eyebrow text-violet">Попробуй за 5 минут</p>
          <h2 className="mt-2 text-lg font-semibold leading-snug">Урок {practice.number}. {plainDashes(practice.title)}</h2>
          <p className="mt-1 text-sm leading-relaxed text-mute">Курс «{plainDashes(practice.course.title || practice.outline.title)}» · {practiceOffer(practice.course).label}</p>
          {practice.cta && <p className="mt-2 text-base leading-relaxed">{plainDashes(practice.cta)}</p>}
          <Tap onClick={openPractice} className="mt-4 inline-flex min-h-12 items-center gap-2 rounded-2xl bg-violet px-5 text-base font-semibold text-on-violet">Открыть урок<ArrowRight size={18} aria-hidden="true"/></Tap>
        </section> : recommendations.length > 0 && <section aria-label="Курсы по теме новости" className="reader-course mt-8 rounded-2xl border border-line p-5">
          <p className="reader-eyebrow text-mute">Попробуй на практике</p>
          <h2 className="mt-2 text-lg font-semibold">Курсы по теме</h2>
          {recommendations.map(({ outline, course, reason }) => <Tap key={course.id} onClick={() => { track('news_practice_click', { source: 'post', kind: 'course', course_key: outline.key, course_id: course.id, section }, id); push({ type: 'learning', path: practicePath(outline.key), source: 'post' }) }} className="mt-3 flex min-h-16 w-full items-start gap-3 rounded-xl border border-line bg-card p-4 text-left"><span className="min-w-0 flex-1"><b className="block text-base">{course.title}</b><span className="mt-2 block text-sm leading-relaxed text-mute">{reason}</span><span className="mt-2 block text-sm leading-relaxed text-mute">{outline.project}</span><span className="mt-2 block text-sm text-mute">{practiceOffer(course).label}</span><span className="mt-3 block text-sm font-semibold text-violet">Открыть программу курса</span></span><ArrowRight size={19} className="mt-1 shrink-0 text-violet" aria-hidden="true"/></Tap>)}
        </section>}
        <footer className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-5">
          <Tap onClick={like} aria-label="Нравится" aria-pressed={post.liked} className="flex min-h-11 items-center gap-2 rounded-full border border-line bg-card px-4"><Heart size={19} className={post.liked ? 'text-pink' : 'text-mute'} fill={post.liked ? 'currentColor' : 'none'}/><span>{post.likes || 0}</span></Tap>
          <Tap onClick={save} aria-pressed={isSaved} className="flex min-h-11 items-center gap-2 rounded-full border border-line bg-card px-4 text-sm"><Bookmark size={17} fill={isSaved ? 'currentColor' : 'none'}/>{isSaved ? 'Сохранено' : 'Сохранить'}</Tap>
          <Tap onClick={share} aria-label="Поделиться" className="grid h-11 w-11 place-items-center rounded-full border border-line bg-card"><Send size={17}/></Tap>
        </footer>
        {next && <section aria-label={news ? 'Следующая новость' : 'Следующий разбор'} className="mt-6">
          <p className="reader-eyebrow mb-2 text-mute">{news ? 'Следующая новость' : 'Следующий разбор'}</p>
          <Tap onClick={openNext} aria-label={`${news ? 'Следующая новость' : 'Следующий разбор'}: ${plainDashes(next.title)}`} className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-line bg-card p-4 text-left">
            <span className="min-w-0 flex-1"><span className="block text-xs text-mute">{[newsCardSource(next), (() => { const nextDay = newsDay(next); return nextDay ? dayInWords(nextDay, thisYear()) : '' })()].filter(Boolean).join(' · ')}</span><span className="mt-1 block text-base font-semibold leading-snug" style={{ overflowWrap: 'anywhere' }}>{plainDashes(next.title)}</span></span>
            <ArrowRight size={19} className="shrink-0 text-violet" aria-hidden="true"/>
          </Tap>
        </section>}
      </>}
    </article>
  </section>
}
