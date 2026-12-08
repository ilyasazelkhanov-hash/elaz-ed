import '../showcase.css'
import { ArrowLeft, ArrowUpRight, Check, ChevronRight, Compass, RefreshCw, Star } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'
import {curatedPracticeCourses} from '../lib/knowledge'
import {practicePath} from '../lib/og-practice'
import { GOALS } from '../lib/journey'
import { experienceAction, experienceApi, experienceEnabled, openShowcase } from '../lib/experience'
import { isDemo } from '../lib/api'
import { confirmDialog, openInvoice, openLink } from '../lib/tg'
import { track } from '../lib/track'
import { useStore } from '../store'
import { Cta, Emoji, Tap } from '../ui'
import type { Entity, Snapshot } from '../platform-kit/src/platform/contracts'

const GOAL_KEY = 'og:personal-goal:v1'
const panel = 'rounded-[24px] border border-line bg-card/90 p-5'
function Frame({ title, children }: { title: string; children: ReactNode }) {
  // Match the other navigation screens so later stack entries render above this one.
  return <motion.div className="absolute inset-0 z-30 flex flex-col bg-bg" initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', stiffness: 330, damping: 36 }}>
    <header className="flex items-center gap-3 border-b border-line px-5 pb-4" style={{ paddingTop: 'calc(var(--top) + 16px)' }}><Tap aria-label="Назад" onClick={useStore.getState().pop} className="grid h-11 w-11 place-items-center rounded-full bg-card"><ArrowLeft size={21}/></Tap><h1 className="font-display text-[19px] font-semibold">{title}</h1></header>
    <div className="scroll flex-1 space-y-4 px-5 py-5" style={{ paddingBottom: 'calc(40px + var(--bottom))' }}>{children}</div>
  </motion.div>
}
function useExperience() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  async function refresh() {
    if (!experienceEnabled) return
    setLoading(true); setError('')
    try { setSnapshot(await (await experienceApi()).bootstrap()) } catch(e) { setError(e instanceof Error ? e.message : 'Не удалось загрузить данные') } finally { setLoading(false) }
  }
  useEffect(() => { void refresh() }, [])
  return { snapshot, error, loading, refresh }
}
export function JourneyScreen() {
  const { push, me, toast } = useStore()
  const { snapshot } = useExperience()
  const [goal, setGoal] = useState(() => { try { return localStorage.getItem(GOAL_KEY) || GOALS[0].id } catch { return GOALS[0].id } })
  const [saving, setSaving] = useState(false)
  useEffect(() => { const id = (snapshot as Snapshot & { journey?: { entityId: string } } | null)?.journey?.entityId; if (GOALS.some((g) => g.id === id)) { setGoal(id!); try { localStorage.setItem(GOAL_KEY, id!) } catch {} } }, [snapshot])
  const courses = curatedPracticeCourses(goal)
  async function choose(id: string) {
    if (saving) return
    setSaving(true)
    try {
      if (experienceEnabled) await experienceAction('journey.choose', { entityId: id })
      try { localStorage.setItem(GOAL_KEY, id) } catch {}
      setGoal(id)
    } catch(e) { toast(e instanceof Error ? e.message : 'Не удалось сохранить цель') } finally { setSaving(false) }
  }
  return <Frame title="Мой маршрут"><Cta onClick={()=>push({type:'learning',path:'/og-practice'})}>Все темы OG →</Cta><p className="text-[15px] leading-relaxed text-mute">Выбери цель: покажем подходящие курсы OG от основы к практике. В каждом - задание, свой результат и критерии проверки.</p>
    <div className="grid gap-2">{GOALS.map((g) => <Tap disabled={saving} key={g.id} aria-pressed={goal === g.id} onClick={() => void choose(g.id)} className={`${panel} flex items-center gap-3 text-left ${goal === g.id ? 'ring-2 ring-violet' : ''}`}><Emoji char={g.emoji} size={30}/><span className="flex-1"><b className="block text-[14px]">{g.title}</b><span className="mt-1 block text-[12px] text-mute">{g.caption}</span></span>{goal === g.id && <Check size={20} className="text-violet"/>}</Tap>)}</div>
    <section className={panel}><h2 className="font-semibold">Твой следующий шаг</h2><p className="mt-2 text-sm leading-relaxed text-mute">Проходи темы в этом порядке или выбери нужную сейчас. Отмечай урок после самостоятельной работы и проверки результата.</p>{courses.map((course,i)=><Tap key={course.key} onClick={()=>push({type:'learning',path:practicePath(course.key)})} className="flex w-full items-start gap-3 border-b border-line py-4 text-left last:border-0"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-violet/10 text-sm font-semibold text-violet">{i+1}</span><span className="min-w-0 flex-1"><b className="text-sm">{course.title}</b><span className="mt-1 block text-xs leading-relaxed text-mute">{course.goal}</span><span className="mt-2 block text-xs text-violet">Результат: {course.project}</span></span><ChevronRight size={17}/></Tap>)}</section>
    <section className={panel}><p className="font-semibold">Практика и XP</p><p className="mt-2 text-sm leading-relaxed text-mute">Отметки практики сохраняются в этом браузере. В профиле - {me?.xp ?? 0} XP за уроки и активности клуба. Отметка самостоятельной работы сама по себе XP не начисляет.</p></section>
  </Frame>
}
export function ClubScreen() {
  const { snapshot, loading, error, refresh } = useExperience()
  const [busy, setBusy] = useState(false)
  const [paymentNote, setPaymentNote] = useState('')
  const plans = snapshot?.entities.filter((e) => e.kind === 'course' && e.data.subscription === true) ?? []
  const memberships = (snapshot as Snapshot & { membership?: { entityId: string; expiresAt: string; status: string }[] } | null)?.membership ?? []
  async function buy(plan: Entity) {
    if (busy) return
    if (isDemo && !await confirmDialog('Демонстрация подписки: настоящего списания Stars не будет. Показать доступ на 30 дней?')) return
    setBusy(true); setPaymentNote('')
    try {
      const r = await experienceAction('stars.invoice', { entityId: plan.id })
      if (isDemo && String(r.result?.link).startsWith('demo:')) {
        await experienceAction('demo.purchase', {entityId:plan.id})
      } else if (r.result?.link && !isDemo) {
        const result = await openInvoice(String(r.result.link))
        if (result === 'cancelled') return
        setPaymentNote(result === 'failed' ? 'Не удалось завершить оплату. Можно попробовать снова.' : 'Проверяем подтверждение оплаты. Доступ появится после ответа Telegram.')
      }
      await refresh()
    } catch(e) { setPaymentNote(e instanceof Error ? e.message : 'Не удалось открыть оплату') } finally { setBusy(false) }
  }
  return <Frame title="Клуб OG"><section className={`${panel} relative overflow-hidden`}><div className="mb-5 inline-flex rounded-full bg-violet/15 px-3 py-1 text-[12px] text-violet">{isDemo ? 'Демо клуба' : 'Подписка на 30 дней'}</div><h2 className="font-display text-[29px] leading-tight">Быть в кругу<br/>своих.</h2><p className="mt-4 text-[15px] leading-relaxed text-mute">Практика, материалы и встречи с автором. Состав доступа указан в каждой программе ниже.</p><Star size={64} className="absolute right-4 top-7 text-violet/15"/></section>
    {loading && <p role="status">Загружаем условия…</p>}{error && <section role="alert" className={panel}><p>{error}</p><Tap className="mt-3 flex items-center gap-2 text-violet" onClick={() => void refresh()}><RefreshCw size={16}/>Повторить</Tap></section>}
    {!loading && !error && !plans.length && <section className={panel}><h2 className="font-semibold">Готовимся к открытию</h2><p className="mt-2 text-sm text-mute">Автор опубликует наполнение и стоимость перед стартом подписки.</p></section>}
    {plans.map((p) => { const membership = memberships.find((m) => m.entityId === p.id && m.status === 'active' && Date.parse(m.expiresAt) > Date.now()); return <section key={p.id} className={panel}><h2 className="font-display text-[19px]">{p.title}</h2><p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed text-mute">{p.body}</p><p className="my-5 text-[18px] font-semibold">{p.price} Stars <span className="text-sm font-normal text-mute">/ 30 дней</span></p>{membership ? <p role="status" className="rounded-xl bg-violet/15 p-3 text-sm">Доступ до {new Date(membership.expiresAt).toLocaleDateString('ru')}. Материалы - в клубном пространстве.</p> : <><p className="mb-4 text-xs leading-relaxed text-mute">Автопродление каждые 30 дней. Управление подпиской - в Telegram. Разовые покупки курсов сохраняются отдельно.</p><Cta busy={busy} onClick={() => void buy(p)}>{isDemo ? 'Посмотреть демо доступа' : 'Вступить в клуб'}</Cta></>}{membership && <Tap className="mt-4 text-violet" onClick={() => { const u = new URL(location.href); u.searchParams.set('platform',''); location.assign(u.href) }}>Открыть клуб →</Tap>}</section> })}
    {paymentNote && <section role="status" className={panel}><p>{paymentNote}</p><Tap onClick={() => void refresh()} className="mt-3 text-violet">Проверить доступ</Tap></section>}
  </Frame>
}
const showcases = [
  { id:'coffee', mode:'club', title:'Кофейня', emoji:'☕', category:'ЕДА И СЕРВИС', text:'Предзаказ, клубная карта, подарок другу и сезонная коллекция.' },
  { id:'fashion', mode:'club', title:'Одежда', emoji:'👟', category:'МАГАЗИН', text:'Подбор образа, размеры, примерка и ранний доступ.' },
  { id:'construction', mode:'services', title:'Строительство и услуги', emoji:'🏗️', category:'УСЛУГИ', text:'Бриф, предварительный расчёт и кабинет проекта.' },
  { id:'company', mode:'team', title:'Компания', emoji:'🤝', category:'КОМАНДА', text:'30 дней знакомства с командой, благодарности и события.' },
  { id:'expert', mode:'academy', title:'Эксперт', emoji:'🎓', category:'ОБУЧЕНИЕ', text:'Диагностика, маршрут, практика, наставник и клуб.' },
]
export function ServicesScreen() {
  function contactAuthor() {
    track('contact', {source:'business'})
    openLink('https://t.me/elazart')
  }

  return <Frame title="Для бизнеса">
    <section className="business-showcase-lead">
      <h2>Мини-приложения для рабочих задач</h2>
      <p>Откройте пример для вашей отрасли или напишите, чтобы обсудить свою задачу.</p>
      <Tap className="business-showcase-open mt-4" onClick={contactAuthor}>Написать автору <ArrowUpRight size={16} aria-hidden="true"/></Tap>
    </section>
    <p className="business-showcase-note">В демо используются вымышленные данные.</p>
    <div className="business-showcase-list">{showcases.map((item,index) => <section key={item.id} className="business-showcase-card">
      <div aria-hidden="true" className={'business-showcase-image business-showcase-image--' + item.id}><span>{String(index+1).padStart(2,'0')}</span></div>
      <div className="business-showcase-copy">
        <span className="business-showcase-category">{item.category}</span>
        <h2>{item.title}</h2>
        <p>{item.text}</p>
        <div className="business-showcase-actions">
          <Tap aria-label={'Попробовать: ' + item.title} className="business-showcase-open" onClick={() => openShowcase(item.mode,item.id)}>Попробовать <ArrowUpRight size={16} aria-hidden="true"/></Tap>
        </div>
      </div>
    </section>)}</div>
  </Frame>
}
export function JourneyCard() {
  const push = useStore((s) => s.push)
  return <Tap onClick={() => push({type:'journey'})} className="mx-5 mt-3 flex w-[calc(100%-40px)] items-center gap-3 rounded-[24px] border border-line bg-card/80 p-4 text-left"><span className="grid h-11 w-11 place-items-center rounded-[15px] bg-violet/15 text-violet"><Compass size={23}/></span><span className="flex-1"><b className="block text-[14px]">Мой следующий шаг</b><span className="mt-1 block text-[12px] text-mute">Короткий маршрут к твоей цели</span></span><ChevronRight size={18}/></Tap>
}
