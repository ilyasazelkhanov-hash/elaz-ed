import type { Card, Course, PracticeLessonOutline } from './types'

type CourseIdentity = {key: string; title: string}
type LessonIdentity = {key: string; title: string; previousTitle?: string}
const normalizedTitle = (title: string) => title.trim().replace(/\s+/g, ' ').normalize('NFKC').toLocaleLowerCase('ru').replaceAll('ё', 'е')
const validId = (id: number) => Number.isSafeInteger(id) && id > 0

/** Identity matching never grants access: every body is fetched through api.lesson. */
export function resolvePracticeCourse(outline: CourseIdentity, courses: Course[]): Course | null {
 const mapped = courses.filter(course => course.practice_key === outline.key && validId(course.id))
 if (mapped.length) return mapped.length === 1 ? mapped[0] : null
 // Compatibility with a server deployed before practice_key existed. Do not guess IDs or use fuzzy titles.
 const legacy = courses.filter(course => course.practice_key === undefined && validId(course.id) && normalizedTitle(course.title) === normalizedTitle(outline.title))
 return legacy.length === 1 ? legacy[0] : null
}

/** Which OG practice course a server course id is, using the same matching as the practice screens. */
export function practiceKeyForCourse(id: number, courses: Course[], outlines: CourseIdentity[]): string | null {
 if (!validId(id)) return null
 const matches = outlines.filter(outline => resolvePracticeCourse(outline, courses)?.id === id)
 return matches.length === 1 ? matches[0].key : null
}

export function resolvePracticeLesson(course: Course | null, outline: LessonIdentity, feed: Card[]): PracticeLessonOutline | null {
 if (!course) return null
 if (course.practice_lessons !== undefined) {
  const matches = course.practice_lessons.filter(lesson => lesson.key === outline.key && validId(lesson.id))
  return matches.length === 1 ? matches[0] : null
 }
 const titles = new Set([normalizedTitle(outline.title)])
 if (outline.previousTitle) titles.add(normalizedTitle(outline.previousTitle))
 const legacy = feed.filter(lesson => lesson.kind === 'lesson' && lesson.published && lesson.course_id === course.id && validId(lesson.id) && titles.has(normalizedTitle(lesson.title)))
 return legacy.length === 1 ? {key: outline.key, id: legacy[0].id, title: legacy[0].title, minutes: legacy[0].minutes, free_preview: legacy[0].free_preview, completed: legacy[0].completed} : null
}

export function canOpenPracticeLesson(course: Course | null, lesson: PracticeLessonOutline | null): boolean {
 return !!course && !!lesson && (course.access || lesson.free_preview)
}

const friendsWord = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'друг' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'друга' : 'друзей'}`

export type FriendUnlock = {need: number; have: number; left: number; ready: boolean}

/**
 * The only way to open a course without paying that the server verifies: it grants access on the next
 * load once enough invited friends have opened the app. The counter itself comes from the server.
 */
export function friendUnlock(course: Pick<Course, 'access' | 'invite_unlock'> | null, invited: number): FriendUnlock | null {
 if (!course || course.access || !Number.isSafeInteger(course.invite_unlock) || course.invite_unlock <= 0) return null
 const have = Math.min(course.invite_unlock, Math.max(0, Math.floor(Number(invited)) || 0))
 return {need: course.invite_unlock, have, left: course.invite_unlock - have, ready: have >= course.invite_unlock}
}

/** A temporary price below the regular one: the old price and the moment it ends come from the server. */
export type PriceDiscount = {regular: number; percent: number; until: string | null}

const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']

/** «12 января, 18:00» in the learner's time zone; null for an unreadable date. */
export function offerDeadline(iso: string | undefined, timeZone?: string): string | null {
 const time = iso ? Date.parse(iso) : NaN
 if (!Number.isFinite(time)) return null
 try {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone}).formatToParts(new Date(time)).map(part => [part.type, part.value]))
  const month = months[Number(parts.month) - 1]
  return month ? `${Number(parts.day)} ${month}, ${parts.hour}:${parts.minute}` : null
 } catch { return null }
}

/**
 * Any discount the server quotes, not only the birthday 71%: the percent is computed from the two prices,
 * so the label never claims a cut that the regular price does not show.
 */
export function priceDiscount(course: Pick<Course, 'price_stars' | 'birthday_offer'> | null, timeZone?: string): PriceDiscount | null {
 const offer = course?.birthday_offer, price = course?.price_stars, regular = offer?.regular_stars
 if (!offer || !Number.isSafeInteger(price) || !Number.isSafeInteger(regular) || !(price! > 0) || !(regular! > price!)) return null
 return {regular: regular!, percent: Math.round((1 - price! / regular!) * 100), until: offerDeadline(offer.next_at, timeZone)}
}

export type PracticeOffer = {label: string; action: string; available: boolean; stars: number | null; discount: PriceDiscount | null; friends: string | null}

export function practiceOffer(course: Course | null, timeZone?: string): PracticeOffer {
 const none = {stars: null, discount: null, friends: null}
 if (!course) return {label: 'Пока недоступен', action: 'Продажи пока не открыты', available: false, ...none}
 if (course.access) return {label: course.birthday_offer?.temporary ? 'Бесплатно в честь дня рождения' : 'Доступ открыт', action: 'Продолжить обучение', available: true, ...none}
 const unlock = friendUnlock(course, 0), friends = unlock ? friendsWord(unlock.need) : null
 if (Number.isFinite(course.price_stars) && course.price_stars > 0) {
  const discount = priceDiscount(course, timeZone)
  const sale = discount ? ` вместо ${discount.regular} ⭐${discount.until ? ` до ${discount.until}` : ''}` : ''
  return {label: `${course.price_stars} ⭐${sale}${friends ? ` или ${friends}` : ''}`, action: `Открыть курс за ${course.price_stars} ⭐`, available: true, stars: course.price_stars, discount, friends}
 }
 return {label: course.request === 'pending' ? 'Заявка отправлена' : friends ? `Заявка или ${friends}` : 'Доступ по заявке', action: 'Условия доступа', available: true, ...none, friends}
}

export type AccessTiers = {
 /** Lessons the server marks as open before any access is granted. */
 previews: number
 friends: {title: string; need: number; left: number}[]
 /** Lowest and highest Stars price among courses the learner has not opened yet. */
 stars: {from: number; to: number; count: number} | null
 opened: number
}

/** What is free, what opens for invited friends and what is sold, from live server data only. */
export function accessTiers(courses: Course[], invited: number): AccessTiers {
 const closed = courses.filter(course => !course.access)
 const prices = closed.map(course => course.price_stars).filter(price => Number.isFinite(price) && price > 0)
 return {
  previews: courses.reduce((sum, course) => sum + (course.practice_lessons ?? []).filter(lesson => lesson.free_preview).length, 0),
  friends: closed.flatMap(course => {
   const unlock = friendUnlock(course, invited)
   return unlock ? [{title: course.title, need: unlock.need, left: unlock.left}] : []
  }),
  stars: prices.length ? {from: Math.min(...prices), to: Math.max(...prices), count: prices.length} : null,
  opened: courses.filter(course => course.access).length,
 }
}
