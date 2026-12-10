import {useEffect, useState, useSyncExternalStore} from 'react'
import {ArrowRight, RefreshCw} from 'lucide-react'
import {api, ApiError, errorText, isDemo} from '../../lib/api'
import {checkCourseAccess, openCourseAccess, type CourseAccessDeps} from '../../lib/course-checkout'
import {COURSE_PAYMENT_RETRY_MS, createCoursePaymentStore, isUnresolvedPayment, paymentActionStatus, paymentMessage} from '../../lib/course-payment-state'
import {legalLink} from '../../lib/legal'
import {practiceOffer} from '../../lib/og-course-access'
import {starsEstimate} from '../../lib/stars-economy'
import {canPayStars, confirmDialog, haptic, openInvoice, openLink, telegram} from '../../lib/tg'
import {sfx} from '../../lib/sfx'
import {track} from '../../lib/track'
import type {Course} from '../../lib/types'
import {useStore} from '../../store'
import {celebrate, Tap} from '../../ui'

const payments = createCoursePaymentStore(() => window.localStorage)
const scopeFor = (id: number) => `${isDemo ? 'demo' : 'telegram'}:${id}`
const currentScope = () => scopeFor(useStore.getState().me?.id ?? 0)

function dependencies(scope: string, id: number): CourseAccessDeps {
 let unknownAt: number | undefined
 const active = () => currentScope() === scope && useStore.getState().phase === 'ok'
 return {
  demo: isDemo, canPay: canPayStars, confirm: confirmDialog,
  // Closing/reloading the app can lose Telegram's callback. Release the UI lock,
  // preserving an uncertain result instead of inventing cancellation or failure.
  openInvoice: link => new Promise((resolve, reject) => {
   let timedOut = false
   const timeout = setTimeout(() => { timedOut = true; reject(new Error('invoice_result_unknown')) }, 60_000)
   openInvoice(link).then(status => {
    // The user may spend longer than a minute in Telegram's invoice. Keep its
    // eventual result, but never overwrite a newer attempt or confirmed access.
    const latest = payments.get(scope, id)
    if (timedOut && latest?.status === 'unknown' && latest.updatedAt === unknownAt) {
     payments.set(scope, id, {status: status === 'paid' ? 'waiting' : status, updatedAt: Date.now()})
     if (active() && (status === 'paid' || status === 'pending')) void checkAccess(scope, id)
    }
    resolve(status)
   }, reject).finally(() => clearTimeout(timeout))
  }),
  invoice: (courseId, expectedStars) => {
   if (!active()) throw new ApiError('bad_auth', 401)
   return api.courseInvoice(courseId, expectedStars)
  },
  request: courseId => api.courseRequest(courseId),
  refresh: async () => {
   if (!active()) throw new ApiError('bad_auth', 401)
   const phase = await useStore.getState().boot()
   const state = useStore.getState()
   if (!active()) throw new ApiError('bad_auth', 401)
   if (phase !== 'ok' || state.refreshErrorCode) throw new ApiError(state.refreshErrorCode ?? state.errorCode ?? 'network', 0)
  },
  hasAccess: courseId => {
   const course = useStore.getState().courses.find(course => course.id === courseId)
   return active() && course?.access === true && !course.birthday_offer?.temporary
  },
  paymentStatus: () => paymentActionStatus(payments.get(scope, id)),
  onPaymentStatus: status => {
   if (isDemo) return
   const updatedAt = Date.now()
   unknownAt = status === 'unknown' ? updatedAt : undefined
   payments.set(scope, id, status ? {status, updatedAt} : null)
  },
  track: (name, props) => { if (active()) track(name, props) },
  notify: (text, emoji) => { if (active()) useStore.getState().toast(text, emoji) },
  guard: error => { if (active()) useStore.getState().guard(error) }, errorText,
  celebrate: () => { if (active()) {celebrate(); sfx.levelUp(); haptic.success()} },
  wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
 }
}

async function checkAccess(scope: string, id: number) {
 const previous = payments.get(scope, id)
 if (previous?.checking) return
 if (previous) payments.set(scope, id, {...previous, checking: true, error: undefined})
 const result = await checkCourseAccess(id, dependencies(scope, id))
 const latest = payments.get(scope, id)
 if (latest) payments.set(scope, id, {...latest, checking: false, error: result === 'error' ? 'Не удалось проверить доступ. Проверь соединение и попробуй ещё раз.' : undefined})
}

/** All purchase entry points share the same account-scoped state. */
export function CoursePaymentAction({course, compact = false}: {course: Course; compact?: boolean}) {
 const userId = useStore(state => state.me?.id ?? 0), scope = scopeFor(userId)
 const state = useSyncExternalStore(payments.subscribe, () => payments.get(scope, course.id))
 const [, refreshClock] = useState(0)
 const status = paymentActionStatus(state)
 useEffect(() => {
  if (state?.status !== 'pending' && state?.status !== 'unknown') return
  const remaining = state.updatedAt + COURSE_PAYMENT_RETRY_MS - Date.now()
  if (remaining > 0) {
   const timer = window.setTimeout(() => refreshClock(value => value + 1), remaining)
   return () => window.clearTimeout(timer)
  }
 }, [state?.status, state?.updatedAt])
 const unresolved = isUnresolvedPayment(status), busy = status === 'opening' || state?.checking
 const message = status && paymentMessage(status)
 const purchase = () => {
  if (currentScope() !== scope) return
  // Re-read current access rather than trusting a stale rendered card.
  const live = useStore.getState().courses.find(item => item.id === course.id)
  if (live) void openCourseAccess(live, dependencies(scope, course.id))
 }
 if (course.access) return null
 return <div className={compact ? 'px-4 pb-4' : 'mt-3'} data-course-payment={status ?? 'idle'}>
  {message && <div role="status" aria-live="polite" className="rounded-2xl border border-violet/20 bg-violet/8 p-3"><p className="text-sm font-semibold">{message.title}</p><p className="mt-1 text-xs leading-relaxed text-mute">{message.description}</p>{unresolved && state?.status !== 'opening' && <p className="mt-2 text-xs leading-relaxed text-mute">Если доступ долго не появляется, открой чат с ботом и отправь /paysupport.</p>}</div>}
  {state?.error && <p role="alert" className="mt-2 text-xs leading-relaxed text-mute">{state.error}</p>}
  {state && <Tap disabled={!!busy} onClick={() => void checkAccess(scope, course.id)} className="mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-violet/35 px-3 text-sm font-semibold text-violet disabled:opacity-60"><RefreshCw size={16} className={state.checking ? 'animate-spin' : ''}/>{state.checking ? 'Проверяем доступ…' : 'Проверить доступ'}</Tap>}
  {!unresolved && <Tap onClick={purchase} disabled={!!busy} className={'mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-3 text-sm font-semibold disabled:opacity-60 '+(compact ? 'border border-violet/35 text-violet' : 'bg-violet text-on-violet')}>{practiceOffer(course).action}<ArrowRight size={17}/></Tap>}
  {!unresolved && <PriceNote stars={course.price_stars}/>}
 </div>
}

/** What the Stars price means in tenge, plus the offer once it is published. An estimate, not a quote. */
export function PriceNote({stars}: {stars: number}) {
 const estimate = starsEstimate(stars), offer = legalLink('offer')
 if (!estimate && !offer) return null
 return <p className="mt-2 text-center text-xs leading-relaxed text-mute" data-price-note>
  {estimate && `Около ${estimate.buyerKzt.toLocaleString('ru-RU')} ₸ при покупке звёзд в Telegram`}
  {estimate && offer && '. '}
  {offer && <a href={offer} onClick={event => {event.preventDefault(); openLink(offer)}} className="inline-flex min-h-11 items-center font-semibold text-violet underline-offset-2 hover:underline">Условия покупки (оферта)</a>}
 </p>
}

/** Price plaque for course cards and the program header: the current price, the regular one struck out during a discount, and the friends option. */
export function CoursePrice({course, className = ''}: {course: Course | null; className?: string}) {
 const offer = practiceOffer(course)
 if (!course || course.access || offer.stars === null) return offer.available && !course?.access ? <span className={'inline-flex rounded-full bg-card2 px-3 py-1 text-sm font-semibold text-ink '+className} data-course-price>{offer.label}</span> : null
 const {discount} = offer
 return <span className={'inline-flex flex-wrap items-baseline gap-x-1.5 rounded-full bg-card2 px-3 py-1 text-sm font-semibold text-ink '+className} data-course-price={discount ? 'discount' : 'regular'}>
  {discount && <><span className="sr-only">Обычная цена </span><s className="font-normal text-mute">{discount.regular} ⭐</s><span className="sr-only">, сейчас </span></>}
  <span className="whitespace-nowrap">{offer.stars} ⭐</span>
  {discount?.until && <span className="font-normal text-mute">до {discount.until}</span>}
  {offer.friends && <span className="whitespace-nowrap font-normal text-mute">или {offer.friends}</span>}
 </span>
}

/** Fresh server access wins. Returning/reloading only reads access; never starts another payment. */
export function useCoursePaymentRecovery() {
 const userId = useStore(state => state.me?.id ?? 0)
 useEffect(() => {
  if (!userId || isDemo) return
  const scope = scopeFor(userId)
  const reconcile = () => {
   if (currentScope() !== scope) return
   for (const course of useStore.getState().courses) {
    if (course.access && !course.birthday_offer?.temporary && payments.get(scope, course.id)) payments.set(scope, course.id, null)
   }
  }
  let lastCheck = 0
  const recover = () => {
   if (document.visibilityState === 'hidden' || currentScope() !== scope || Date.now() - lastCheck < 5000) return
   reconcile()
   const course = useStore.getState().courses.find(item => isUnresolvedPayment(paymentActionStatus(payments.get(scope, item.id))))
   if (course) { lastCheck = Date.now(); void checkAccess(scope, course.id) }
  }
  const unsubscribe = useStore.subscribe(reconcile)
  recover()
  window.addEventListener('focus', recover)
  window.addEventListener('pageshow', recover)
  document.addEventListener('visibilitychange', recover)
  telegram?.onEvent?.('activated', recover)
  return () => {
   unsubscribe()
   window.removeEventListener('focus', recover)
   window.removeEventListener('pageshow', recover)
   document.removeEventListener('visibilitychange', recover)
   telegram?.offEvent?.('activated', recover)
  }
 }, [userId])
}
