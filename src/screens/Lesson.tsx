import { learningDraftKey, readLearningDraft, writeLearningDraft, clearLearningDraft } from '../lib/learning-drafts'
import { plainDashes } from '../lib/plain-dashes'
import { CoverImage } from '../CoverImage'
import { Check, ChevronLeft, Copy, Eye, Heart, Send } from 'lucide-react'
import { motion, useMotionValue } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { api, ApiError, errorText, isDemo } from '../lib/api'
import { GRADIENTS, iconFor } from '../lib/game'
import { appLink } from '../lib/links'
import { sfx } from '../lib/sfx'
import { copyText, haptic, inTelegram, shareLink } from '../lib/tg'
import { track } from '../lib/track'
import { Video } from '../Video'
import { Quiz } from './LessonQuiz'
import { PostScreen } from './Post'
import { isBlogPost } from '../lib/content'
import { newsShareText } from '../../supabase/functions/_shared/news'
import type { Lesson, LessonQuizAttempt } from '../lib/types'
import { Markdown } from '../Markdown'
import { useStore, type Inset } from '../store'
import { Cta, Emoji, Pattern, Tap } from '../ui'

const clip = (i: Inset, radius: number) => `inset(${i.top}px ${i.right}px ${i.bottom}px ${i.left}px round ${radius}px)`
const OPEN = { top: 0, right: 0, bottom: 0, left: 0 }

export function LessonScreen(props: { id: number; from?: Inset; post?: boolean }) {
  const actor = useStore(s => s.me?.id)
  return <LessonSession key={`${actor}:${props.id}`} {...props}/>
}
function LessonSession({ id, from, post = false }: { id: number; from?: Inset; post?: boolean }) {
  const card = useStore((s) => s.feed.find((c) => c.id === id))
  const feed = useStore((s) => s.feed)
  const courses = useStore((s) => s.courses)
  const me = useStore((s) => s.me)!
  const pop = useStore((s) => s.pop)
  const { setMe, patchCard, markLessonCompleted, setReward, toast, guard } = useStore.getState()
  const [lesson, setLesson] = useState<Lesson | null>(null)
  const [failed, setFailed] = useState<false | 'load' | 'locked'>(false)
  const [answers, setAnswers] = useState<number[] | null>(null)
  const [quizResult, setQuizResult] = useState<LessonQuizAttempt | null>(null)
  const [busy, setBusy] = useState(false)
  const completing = useRef(false)
  const [revision,setRevision]=useState(0)
  const draftKey = learningDraftKey(isDemo ? 'og-demo' : 'og-live', me?.id, id)
  const restoredScroll = useRef(false)
  const [draftStatus, setDraftStatus] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const quizRef = useRef<HTMLDivElement>(null)
  const read = useMotionValue(0)

  useEffect(() => {
    let alive = true
    api
      .lesson(id)
      .then((l) => alive && setLesson(l))
      .catch((e) => {
        guard(e)
        if (alive) setFailed(e instanceof ApiError && e.code === 'course_locked' ? 'locked' : 'load')
      })
    return () => {
      alive = false
    }
  }, [id, guard, revision])

  const view = lesson ?? card
  const g = GRADIENTS[view?.gradient ?? 'aurora'] ?? GRADIENTS.aurora
  const completed = lesson?.completed ?? card?.completed ?? false
  const liked = lesson?.liked ?? card?.liked ?? false
  const likes = lesson?.likes ?? card?.likes ?? 0
  const quiz = lesson?.quiz ?? []
  const quizPending = !completed && quiz.length > 0 && !answers
  const bonus = quizResult?.bonus ?? 0
  const course = courses.find(c => c.id === view?.course_id)
  const courseLessons = course ? feed.filter(c => c.kind === 'lesson' && c.course_id === course.id).sort((a, b) => a.position - b.position || a.id - b.id) : []
  const lessonIndex = courseLessons.findIndex(item => item.id === id)
  const nextLesson = lessonIndex >= 0 ? courseLessons[lessonIndex + 1] : undefined
  const canOpenNext = !!nextLesson && (!!course?.access || nextLesson.free_preview)
  const previewed = useRef<string | null>(null)
  useEffect(() => {
    if (!me?.id || !lesson || lesson.id !== id || lesson.kind !== 'lesson' || !lesson.published || !lesson.free_preview || !course || course.access) return
    const key = `${me.id}:${course.id}:${lesson.id}`
    if (previewed.current === key) return
    previewed.current = key
    track('course_preview', {course_id: course.id, source: 'course'}, lesson.id)
  }, [id, lesson, course?.id, course?.access, me?.id])

  useEffect(() => {
    if (!lesson || restoredScroll.current) return
    restoredScroll.current = true
    const saved = readLearningDraft(draftKey)
    if (saved && scroller.current) { scroller.current.scrollTop = Math.max(0, Number(saved.scrollTop) || 0); setDraftStatus('Место в уроке восстановлено') }
  }, [lesson, draftKey])

  const onScroll = () => {
    const el = scroller.current
    if (el && !completed && restoredScroll.current) setDraftStatus(writeLearningDraft(draftKey, { scrollTop: el.scrollTop }) ? 'Место в уроке сохранено в этом сеансе' : 'Не удалось сохранить место в уроке')
    if (el) read.set(Math.min(1, el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)))
  }

  const finish = async () => {
    if (!lesson || completed || completing.current) return
    completing.current = true
    setBusy(true)
    try {
      const fromXp = me.xp
      const res = await api.complete(id, answers ?? [], quizResult?.attemptId)
      setMe(res.me)
      clearLearningDraft(draftKey)
      markLessonCompleted(id)
      setLesson({ ...lesson, completed: true })
      if (!res.already) setReward({ result: res, fromXp, lessonId: id })
    } catch (e) {
      guard(e)
      toast(errorText(e))
    } finally {
      completing.current = false
      setBusy(false)
    }
  }

  const likePending = useRef(false)
  const toggleLike = async () => {
    if (!lesson || likePending.current) return
    likePending.current = true
    const next = !liked
    if (next) sfx.pop()
    setLesson({ ...lesson, liked: next, likes: Math.max(0, likes + (next ? 1 : -1)) })
    try {
      const res = await api.like(id)
      setLesson((l) => (l ? { ...l, ...res } : l))
      patchCard(id, res)
    } catch (e) {
      setLesson(lesson)
      guard(e)
      toast(isBlogPost(lesson)?'Не удалось сохранить лайк. Попробуй ещё раз.':errorText(e))
    } finally {
      likePending.current = false
    }
  }

  const copyForAi = async () => {
    if (!lesson) return
    const text = lesson.copy_text?.trim() || `# ${lesson.title}\n\n${lesson.body}`
    if (await copyText(text)) {
      haptic.success()
      toast('Скопировано. Вставь в нейронку', '📋')
      track('copy', undefined, id)
    }
  }

  const share = () => {
    const link = appLink(id)
    if (!link || !view) return toast('Ссылка появится, когда бот будет настроен')
    shareLink(link, newsShareText({ title: view.title, subtitle: view.subtitle, body: lesson?.body ?? '' }))
    track('share', { kind: 'lesson', channel: 'link' }, id)
  }

  if(isBlogPost(view) || (!view && post)) return <PostScreen id={id} post={lesson} preview={card} error={!!failed} retry={()=>{setFailed(false);setRevision(v=>v+1)}} like={()=>void toggleLike()} share={share}/>

  return (
    <motion.div
      className="absolute inset-0 z-30 bg-bg" data-navigation-busy={busy || undefined}
      initial={from ? { clipPath: clip(from, 26), opacity: 0.6 } : { y: '100%' }}
      animate={from ? { clipPath: clip(OPEN, 0), opacity: 1 } : { y: 0 }}
      exit={from ? { clipPath: clip(from, 26), opacity: 0 } : { y: '100%' }}
      transition={{ type: 'spring', stiffness: 300, damping: 34, mass: 0.9 }}
    >
      <div ref={scroller} onScroll={onScroll} className="scroll h-full" style={{ paddingBottom: 'calc(120px + var(--bottom))' }}>
        <div className="relative overflow-hidden" style={{ background: g.css, color: g.ink, paddingTop: 'calc(var(--top) + 54px)' }}>
          <Pattern name={view?.gradient ?? 'aurora'} full />
          {view?.cover_url ? (
            <CoverImage src={view.cover_url} loading="eager" className="relative mx-auto mb-12 h-[190px] w-[calc(100%-40px)] rounded-[24px] object-cover" />
          ) : (
            <div className="relative flex justify-center pb-14">
              <motion.div initial={{ scale: 0.5, rotate: -12 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 220, damping: 14, delay: 0.12 }}>
                <div className="floaty">
                  <Emoji char={view ? iconFor(view) : '✨'} size={132} animated />
                </div>
              </motion.div>
            </div>
          )}
        </div>

        <div className="relative -mt-7 rounded-t-[30px] bg-bg px-5 pt-6">
          {view && (
            <>
              {course && lessonIndex >= 0 && <div className="mb-4 rounded-[18px] border border-line bg-card p-4"><p className="text-xs font-semibold text-violet">Урок {lessonIndex + 1} из {courseLessons.length}</p><p className="mt-1 text-sm text-mute">{course.title}</p><div className="mt-3 h-1.5 overflow-hidden rounded-full bg-veil/8" role="progressbar" aria-label="Место в курсе" aria-valuemin={1} aria-valuemax={courseLessons.length} aria-valuenow={lessonIndex + 1}><div className="h-full rounded-full bg-violet" style={{width:`${(lessonIndex + 1) / courseLessons.length * 100}%`}} /></div></div>}
              <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-semibold">
                <span className="rounded-full bg-violet/15 px-2.5 py-1 text-violet">{view.category}</span>
                <span className="rounded-full bg-veil/8 px-2.5 py-1 text-mute">{view.minutes} мин</span>
                <span className="rounded-full bg-veil/8 px-2.5 py-1 text-mute">+{view.xp} XP</span>
                <span className="flex items-center gap-1 rounded-full bg-veil/8 px-2.5 py-1 text-mute">
                  <Eye size={12} /> {view.views}
                </span>
              </div>
              <h1 className="selectable mt-3.5 font-display text-[25px] font-semibold leading-[1.15]">{plainDashes(view.title)}</h1>
              {view.subtitle && <p className="selectable mt-2.5 text-[16px] leading-snug text-mute">{plainDashes(view.subtitle)}</p>}
            </>
          )}

          {!lesson && !failed && (
            <div className="mt-7 space-y-3">
              {[92, 100, 78, 96, 60].map((w, i) => (
                <div key={i} className="skeleton h-4 rounded-full" style={{ width: `${w}%` }} />
              ))}
            </div>
          )}

          {failed && (
            <div className="mt-8 rounded-[22px] border border-line bg-card p-5 text-center">
              <p className="font-semibold">{failed === 'locked' ? 'Этот урок из закрытого курса' : 'Урок не загрузился'}</p>
              <p className="mt-1 text-[14px] text-mute">{failed === 'locked' ? 'Он откроется вместе с курсом.' : 'Проверь связь и открой его ещё раз.'}</p>
              {failed === 'locked' && card?.course_id && (
                <Cta
                  className="mt-4 w-full"
                  onClick={() => {
                    const courseId = card.course_id!
                    pop()
                    useStore.getState().push({ type: 'course', id: courseId })
                  }}
                >
                  Открыть курс
                </Cta>
              )}
            </div>
          )}

          {lesson && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-6">
              {lesson.video_url && (
                <div className="mb-6">
                  <Video url={lesson.video_url} />
                </div>
              )}

              {/* Подзаголовок часто повторяет первую фразу текста — второй раз её не показываем. */}
              <Markdown text={lesson.subtitle && lesson.body.startsWith(lesson.subtitle) ? lesson.body.slice(lesson.subtitle.length).trimStart() : lesson.body} />

              {lesson.subtitle && <section className="mt-8 rounded-[20px] border border-violet/20 bg-violet/10 p-4" aria-label="Тема урока"><h2 className="text-xs font-semibold uppercase tracking-wide text-violet">Вспомним тему</h2><p className="mt-2 text-sm leading-relaxed">{lesson.subtitle}</p></section>}

              <Tap onClick={copyForAi} className="mt-8 flex w-full items-center gap-3.5 rounded-[22px] border border-line bg-card p-4 text-left">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-violet/15 text-violet">
                  <Copy size={19} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">Скопировать для нейронки</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-mute">{lesson.copy_text ? 'Готовый промпт из урока' : 'Текст урока целиком - разбери на своём примере'}</span>
                </span>
              </Tap>

              {draftStatus && <p role="status" className="mt-4 text-xs text-mute">{draftStatus}</p>}
              {quiz.length > 0 && (
                <div ref={quizRef} className="mt-8 scroll-mt-6">
                  <Quiz key={`${draftKey}`} lessonId={id} topic={lesson.title} onReviewLesson={() => scroller.current?.scrollTo({ top: 0, behavior: 'smooth' })} quiz={quiz} practice={completed && !answers} onDone={(attempt) => { setAnswers(attempt.answers); setQuizResult(attempt) }} />
                </div>
              )}
              {nextLesson && <div className="mt-8 rounded-[20px] border border-line bg-card p-4"><p className="text-xs font-semibold uppercase tracking-wide text-violet">Следующий урок</p><p className="mt-2 font-semibold">{nextLesson.title}</p><p className="mt-1 text-xs text-mute">{nextLesson.minutes} мин{!canOpenNext ? ' · откроется вместе с курсом' : ''}</p>{canOpenNext && <><p className="mt-2 text-xs leading-relaxed text-mute">Переход не завершает текущий урок: отметь его пройденным отдельно.</p><Tap className="mt-3 min-h-11 text-sm font-semibold text-violet" onClick={() => { pop(); useStore.getState().push({type:'lesson',id:nextLesson.id}) }}>Открыть следующий урок →</Tap></>}</div>}
            </motion.div>
          )}
        </div>
      </div>

      {!inTelegram && (
        <Tap onClick={pop} aria-label="Назад" className="absolute left-4 z-20 grid h-10 w-10 place-items-center rounded-full bg-black/30 text-white backdrop-blur-md" style={{ top: 'calc(var(--top) + 10px)' }}>
          <ChevronLeft size={22} />
        </Tap>
      )}
      <Tap onClick={share} aria-label="Поделиться" className="absolute right-4 z-20 grid h-10 w-10 place-items-center rounded-full bg-black/30 text-white backdrop-blur-md" style={{ top: 'calc(var(--top) + 10px)' }}>
        <Send size={18} />
      </Tap>

      <div className="absolute inset-x-0 bottom-0 z-10 px-4 pt-10" style={{ paddingBottom: 'calc(14px + var(--bottom))', background: 'linear-gradient(to top, var(--color-bg) 62%, transparent)' }}>
        <div className="mb-3 h-[3px] overflow-hidden rounded-full bg-veil/8">
          <motion.div className="h-full origin-left rounded-full" style={{ scaleX: read, background: 'var(--aurora)' }} />
        </div>
        <div className="flex items-center gap-2.5">
          <Tap onClick={toggleLike} feedback="soft" aria-label="Нравится" className="flex h-[54px] min-w-[54px] items-center justify-center gap-1.5 rounded-[20px] border border-line bg-card2 px-3.5">
            <motion.span key={String(liked)} initial={{ scale: liked ? 0.4 : 1 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 520, damping: 12 }}>
              <Heart size={21} className={liked ? 'text-pink' : 'text-mute'} fill={liked ? 'currentColor' : 'none'} />
            </motion.span>
            {likes > 0 && <span className="text-[13px] font-semibold text-mute">{likes}</span>}
          </Tap>
          {completed ? (
            <div className="flex h-[54px] flex-1 items-center justify-center gap-2 rounded-[20px] border border-mint/25 bg-mint/10 font-display text-[14px] font-semibold text-mint">
              <Check size={18} strokeWidth={3} /> Пройдено
            </div>
          ) : quizPending ? (
            <Tap
              onClick={() => quizRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="h-[54px] flex-1 rounded-[20px] border border-violet/40 bg-violet/15 font-display text-[14px] font-semibold text-ink"
            >
              К квизу · {quiz.length} {quiz.length === 1 ? 'вопрос' : quiz.length < 5 ? 'вопроса' : 'вопросов'}
            </Tap>
          ) : (
            <Cta className="tabular flex-1" onClick={finish} disabled={!lesson} busy={busy}>
              Забрать +{(view?.xp ?? 0) + bonus} XP
            </Cta>
          )}
        </div>
      </div>
    </motion.div>
  )
}

// ---------- Видео ----------

export { Video } from '../Video'
