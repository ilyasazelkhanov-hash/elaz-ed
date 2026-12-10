import { Check, ChevronLeft, ChevronRight, Lock, Send, Star, Users } from 'lucide-react'
import { motion } from 'motion/react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { api, errorText, isDemo } from '../lib/api'
import { GRADIENTS, lessonsWord, plural } from '../lib/game'
import { appLink } from '../lib/links'
import { sfx } from '../lib/sfx'
import { canPayStars, confirmDialog, haptic, inTelegram, openInvoice, shareLink } from '../lib/tg'
import { track } from '../lib/track'
import {courseCoverKey, courseCoverUrl} from '../lib/og-course-cover'
import { Markdown } from '../Markdown'
import { insetOf, useStore, type Inset } from '../store'
import { Bar, celebrate, Cta, Emoji, Pattern, Tap } from '../ui'

const clip = (i: Inset, radius: number) => `inset(${i.top}px ${i.right}px ${i.bottom}px ${i.left}px round ${radius}px)`
const OPEN = { top: 0, right: 0, bottom: 0, left: 0 }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

// A payment overlay can sit above the same mounted program. Count that course once.
const activeCourseViews = new Map<string, number>()
export function useCourseViewTelemetry(courseId: number | undefined, source: 'course' | 'post' = 'course') {
  const userId = useStore(s => s.me?.id)
  const viewed = useRef<string | null>(null)
  useEffect(() => {
    if (!userId || !courseId || !Number.isSafeInteger(courseId) || courseId <= 0) return
    const key = `${userId}:${courseId}`
    const active = activeCourseViews.get(key) ?? 0
    activeCourseViews.set(key, active + 1)
    if (!active && viewed.current !== key) track('course_view', {course_id: courseId, source})
    viewed.current = key
    return () => {
      const remaining = (activeCourseViews.get(key) ?? 1) - 1
      if (remaining > 0) activeCourseViews.set(key, remaining)
      else activeCourseViews.delete(key)
    }
  }, [courseId, userId, source])
}

/** Страница закрытого курса: программа, цена и способы открыть доступ. */
export function CourseScreen({ id, from }: { id: number; from?: Inset }) {
  const course = useStore((s) => s.courses.find((c) => c.id === id))
  const feed = useStore((s) => s.feed)
  const me = useStore((s) => s.me)!
  const { pop, push, toast, boot, guard } = useStore.getState()
  const [busy, setBusy] = useState<string | null>(null)
  const [nudge, setNudge] = useState(0)
  const purchasePending = useRef(false)
  const lessons = useMemo(() => feed.filter((c) => c.course_id === id).sort((a, b) => a.position - b.position || a.id - b.id), [feed, id])
  useCourseViewTelemetry(course?.id)

  if (!course) return null
  const cover = courseCoverKey(course)
  const g = GRADIENTS[course.gradient] ?? GRADIENTS.ocean
  const next = lessons.find((l) => !l.completed)
  const finished = course.access && lessons.length > 0 && !next
  const friendsLeft = Math.max(0, course.invite_unlock - me.invited)
  // Называем только те способы открыть курс, которые у него включены.
  // Курс с ценой открывается оплатой, без цены — по заявке; друзья — отдельный способ, если он включён.
  const paid = course.price_stars > 0
  const byFriends = course.invite_unlock > 0
  const howToOpen = paid
    ? `Курс закрыт. Открой его за звёзды${byFriends ? ' или вместе с друзьями' : ''}.`
    : byFriends
      ? 'Курс закрыт. Открой его по заявке или вместе с друзьями.'
      : 'Курс закрыт. Доступ открывает автор - по заявке.'
  // Высота нижней панели зависит от того, какие кнопки на ней есть.
  const panel = 80 + (paid ? 104 : 0) + (!paid || byFriends ? 58 : 0)

  const open = (lessonId: number, el: Element) => push({ type: 'lesson', id: lessonId, from: insetOf(el) })

  const opened = async () => {
    celebrate()
    sfx.levelUp()
    haptic.success()
    toast('Курс открыт', '🔓')
  }

  // Доступ выдаёт сервер, когда Telegram подтвердит оплату, — это занимает пару секунд.
  const waitForAccess = async () => {
    for (let i = 0; i < 8; i++) {
      await boot()
      const current = useStore.getState().courses.find((c) => c.id === id)
      if (current?.access && !current.birthday_offer?.temporary) return true
      await wait(1200)
    }
    return false
  }

  const buy = async () => {
    if (busy || purchasePending.current) return
    purchasePending.current = true
    let started = false, reported = false
    const report = (status: 'paid' | 'cancelled' | 'failed' | 'pending') => {
      reported = true
      track('checkout_result', {course_id: id, source: 'course', status})
    }
    try {
      if (!isDemo && !canPayStars) return toast('Оплата звёздами работает в приложении Telegram')
      // В демо настоящего счёта нет, поэтому курс открывается только после явного согласия.
      if (isDemo && !(await confirmDialog(`Это демо. В Telegram здесь откроется счёт на ${course.price_stars} звёзд, и без оплаты курс не откроется. Открыть курс условно, чтобы посмотреть?`))) return
      setBusy('buy')
      track('checkout_start', {course_id: id, source: 'course'})
      started = true
      const link = await api.courseInvoice(id, course.price_stars)
      if (!link) {
        if (!isDemo) throw new Error('Не удалось открыть счёт. Попробуй ещё раз.')
        await boot()
        toast('В демо оплата условная: звёзды не списаны')
        await opened()
        return
      }
      const status = await openInvoice(link)
      report(status)
      if (status === 'paid') {
        if (await waitForAccess()) await opened()
        else toast('Оплата прошла. Курс откроется через минуту - обнови приложение')
      } else if (status === 'failed') {
        toast('Оплата не прошла. Звёзды не списаны')
      } else if (status === 'pending') {
        toast('Платёж обрабатывается. Доступ появится после подтверждения оплаты')
      } else if (status === 'cancelled') {
        toast('Оплата отменена')
      }
    } catch (e) {
      if (started && !reported) report('failed')
      guard(e)
      toast(errorText(e))
    } finally {
      purchasePending.current = false
      setBusy(null)
    }
  }

  const request = async () => {
    if (busy) return
    setBusy('request')
    try {
      await api.courseRequest(id)
      await boot()
      haptic.success()
      toast('Заявка отправлена. Ответ придёт в чат с ботом', '📨')
    } catch (e) {
      guard(e)
      toast(errorText(e))
    } finally {
      setBusy(null)
    }
  }

  const invite = () => {
    const link = appLink()
    if (!link) return toast('Ссылка появится, когда бот будет настроен')
    shareLink(link, `Зову в OG CRE8R². Если придёшь, у меня откроется курс «${course.title}».`)
  }

  return (
    <motion.div
      className="absolute inset-0 z-30 bg-bg"
      initial={from ? { clipPath: clip(from, 26), opacity: 0.6 } : { y: '100%' }}
      animate={from ? { clipPath: clip(OPEN, 0), opacity: 1 } : { y: 0 }}
      exit={from ? { clipPath: clip(from, 26), opacity: 0 } : { y: '100%' }}
      transition={{ type: 'spring', stiffness: 300, damping: 34, mass: 0.9 }}
    >
      <div className="scroll h-full" style={{ paddingBottom: `calc(${course.access ? 120 : panel}px + var(--bottom))` }}>
        <div className="relative overflow-hidden px-5 pb-14" style={{ background: g.css, color: cover ? '#fff' : g.ink, paddingTop: 'calc(var(--top) + 62px)' }}>
          {cover ? <><img src={courseCoverUrl(cover)} alt="" className="absolute inset-0 h-full w-full object-cover"/><div aria-hidden="true" className="absolute inset-0 bg-linear-to-r from-black/90 via-black/65 to-black/10"/></> : <Pattern name={course.gradient} full />}
          <div className="relative flex items-end gap-4">
            <div className="min-w-0 flex-1">
              <p className="w-fit rounded-full bg-black/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider">Курс · {course.lessons} {lessonsWord(course.lessons)}</p>
              <h1 className="mt-3 font-display text-[27px] font-semibold leading-[1.1]">{course.title}</h1>
              {course.subtitle && <p className="mt-2 text-[15px] font-medium leading-snug opacity-85">{course.subtitle}</p>}
            </div>
            {!cover && <div className="floaty -mb-2 shrink-0">
              <Emoji char={course.emoji} size={96} animated />
            </div>}
          </div>
        </div>

        <div className="relative -mt-7 rounded-t-[30px] bg-bg px-5 pt-6">
          {course.access ? (
            <div className="rounded-[20px] border border-line bg-card p-4">
              <div className="flex items-baseline justify-between text-[13.5px]">
                <span className="font-semibold">{finished ? 'Курс пройден' : 'Твой прогресс'}</span>
                <span className="tabular text-mute">
                  {course.done} из {course.lessons}
                </span>
              </div>
              <Bar progress={course.lessons ? course.done / course.lessons : 0} className="mt-2.5" />
            </div>
          ) : (
            <div className="flex items-center gap-3 rounded-[20px] border border-line bg-card p-4">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-veil/8 text-mute">
                <Lock size={18} />
              </span>
              <p className="text-[14px] leading-snug text-mute">
                {course.request === 'pending' ? 'Заявка у автора. Как только он ответит, бот напишет тебе.' : howToOpen}
              </p>
            </div>
          )}

          {course.description && (
            <div className="mt-6">
              <h2 className="mb-3 font-display text-[15px] font-semibold">О курсе</h2>
              <Markdown text={course.description} />
            </div>
          )}

          {lessons.length > 0 && <div className="mt-6 rounded-[20px] border border-line bg-card p-4"><p className="text-xs font-semibold uppercase tracking-wide text-violet">Как устроено обучение</p><p className="mt-2 text-sm leading-relaxed">{lessons.length} {lessonsWord(lessons.length)} · {lessons.reduce((sum, item) => sum + item.minutes, 0)} мин на материалы</p><p className="mt-1 text-sm leading-relaxed text-mute">{course.access ? 'Выбирай урок в программе или продолжи с того места, где остановился.' : lessons.some(l => l.free_preview) ? 'Открытые уроки можно изучить до получения доступа к курсу.' : howToOpen}</p></div>}

          <h2 className="mb-3 mt-7 font-display text-[15px] font-semibold">Программа</h2>
          <div className="overflow-hidden rounded-[22px] border border-line bg-card/80">
            {lessons.map((l, i) => {
              const available = course.access || l.free_preview
              const moduleStart = l.category.startsWith('Модуль ') && (i === 0 || lessons[i - 1].category !== l.category)
              const moduleLessons = moduleStart ? lessons.filter(item => item.category === l.category) : []
              return (
                <Fragment key={l.id}>
                  {moduleStart && (
                    <div className="border-b border-line bg-violet/8 px-4 py-4">
                      <h3 className="font-display text-[14px] font-semibold leading-snug text-violet">{l.category}</h3>
                      <p className="mt-1 text-[12px] text-mute">{moduleLessons.length} {lessonsWord(moduleLessons.length)} · {moduleLessons.reduce((sum, item) => sum + item.minutes, 0)} мин · {moduleLessons.filter(item => item.completed).length} пройдено</p>
                    </div>
                  )}
                <button
                  type="button"
                  onClick={(e) => {
                    if (available) {
                      haptic.tap()
                      open(l.id, e.currentTarget)
                    } else {
                      haptic.error()
                      setNudge((n) => n + 1)
                    }
                  }}
                  className="flex w-full items-center gap-3.5 border-b border-line px-4 py-3.5 text-left last:border-b-0 active:bg-veil/5"
                >
                  <span className={`tabular grid h-8 w-8 shrink-0 place-items-center rounded-full font-display text-[12px] font-semibold ${l.completed ? 'bg-mint/15 text-mint' : 'bg-veil/8 text-mute'}`}>
                    {l.completed ? <Check size={15} strokeWidth={3} /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[15px] font-semibold leading-snug ${available ? '' : 'text-mute'}`}>{l.title}</span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-mute">
                      {l.minutes} мин · +{l.xp} XP
                      {l.free_preview && !course.access && <span className="rounded-full bg-mint/15 px-2 py-0.5 text-[11px] font-semibold text-mint">открыт</span>}
                    </span>
                  </span>
                  {available ? <ChevronRight size={18} className="shrink-0 text-faint" /> : <Lock size={16} className="shrink-0 text-faint" />}
                </button>
                </Fragment>
              )
            })}
            {lessons.length === 0 && <p className="px-4 py-6 text-center text-[14px] text-mute">Уроки появятся здесь, как только автор их опубликует.</p>}
          </div>
        </div>
      </div>

      {!inTelegram && (
        <Tap onClick={pop} aria-label="Назад" className="absolute left-4 z-20 grid h-10 w-10 place-items-center rounded-full bg-black/30 text-white backdrop-blur-md" style={{ top: 'calc(var(--top) + 10px)' }}>
          <ChevronLeft size={22} />
        </Tap>
      )}

      <div className="absolute inset-x-0 bottom-0 z-10 px-4 pt-10" style={{ paddingBottom: 'calc(12px + var(--bottom))', background: 'linear-gradient(to top, var(--color-bg) 68%, transparent)' }}>
        {course.access ? (
          finished ? (
            <div className="flex h-[54px] items-center justify-center gap-2 rounded-[18px] border border-mint/25 bg-mint/10 font-display text-[14px] font-semibold text-mint">
              <Check size={18} strokeWidth={3} /> Все уроки пройдены
            </div>
          ) : (
            <Cta className="w-full" disabled={!next} onClick={(e) => next && open(next.id, e.currentTarget)}>
              {course.done > 0 ? 'Продолжить' : 'Начать курс'}
            </Cta>
          )
        ) : (
          <motion.div key={nudge} animate={nudge ? { x: [0, -10, 10, -6, 6, 0] } : {}} transition={{ duration: 0.38 }} className="space-y-2">
            {paid && (
              <Cta className="w-full" busy={busy === 'buy'} onClick={buy}>
                Открыть за <Star size={17} fill="currentColor" strokeWidth={0} /> <span className="tabular">{course.price_stars}</span>
              </Cta>
            )}
            {(!paid || byFriends) && (
              <div className="flex gap-2">
                {!paid && (
                  <Tap
                    onClick={request}
                    disabled={course.request === 'pending' || !!busy}
                    className="flex h-[50px] flex-1 items-center justify-center gap-2 rounded-[18px] border border-line bg-card2 text-[14px] font-semibold disabled:text-mute"
                  >
                    <Send size={16} /> {course.request === 'pending' ? 'Заявка отправлена' : 'Запросить доступ'}
                  </Tap>
                )}
                {byFriends && (
                  <Tap onClick={invite} className="flex h-[50px] flex-1 items-center justify-center gap-2 rounded-[18px] border border-line bg-card2 text-[14px] font-semibold">
                    <Users size={16} /> Ещё {friendsLeft} {plural(friendsLeft, ['друг', 'друга', 'друзей'])}
                  </Tap>
                )}
              </div>
            )}
            {paid && <p className="px-2 pt-1 text-center text-[12px] leading-snug text-faint">Оплата звёздами Telegram. Вопрос по оплате - команда /paysupport в чате с ботом.</p>}
          </motion.div>
        )}
      </div>
    </motion.div>
  )
}
