import { academyRoute } from './academy-entry.ts'

// Окно курсов OG: /courses/start/... (бесплатный старт) и /courses/og-practice/... (курсы с практикой).
// Разделы AI Academy, которые раньше жили под /courses, разбирает src/lib/academy-entry.ts.

/** Вход в курсы OG по ссылке. Старые ссылки Academy (#/courses/VC-101, course_VC-101) здесь не принимаются. */
export function coursesEntry(hash: string, pathname: string, start: string): string | null {
  if (hash === '#/courses' || hash.startsWith('#/courses/')) return academyRoute(hash) ? null : hash.slice(1)
  if (pathname === '/courses' || pathname.startsWith('/courses/')) return academyRoute(pathname) ? null : pathname
  return start === 'courses' ? '/courses' : null
}

/** Путь внутри окна курсов OG: /start/..., /og-practice/... */
export function coursesPath(path: string): string {
  const suffix = path.replace(/^#/, '').replace(/\/+$/, '').replace(/^\/?courses(?=\/|$)/, '').replace(/^\/+/, '')
  return suffix ? `/${suffix}` : ''
}

/** Адрес оверлея learning для пути из coursesPath. */
export function coursesUrl(path: string): string {
  return `/courses${path}`
}
