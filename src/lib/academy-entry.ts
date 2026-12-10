// Вход в AI Academy. OG видит Academy только через этот файл (дверь в scripts/zones.mjs).
// Настоящая Academy живёт в /academy/..., отдельное демо из четырёх вводных занятий в /academy/demo/....
// Курсам OG принадлежат только /courses, /courses/start/... и /courses/og-practice/....
// Пути внутри окна Academy разбирает src/lib/academy-routes.ts: так этот файл остаётся в чанке приложения
// и не тянет в сетевой журнал вкладки «Курсы» отдельный чанк Academy.

const course = '(CORE-000|(?:VC|ENG|AU|AG|CR|DS|MK|DT|BI)-(?:101|201|301))'
const courseCode = new RegExp(`^${course}$`)
// Разделы Academy, которые раньше открывались под /courses в окне курсов OG. Старые ссылки продолжают работать.
const areas = new Set(['catalog', 'directions', 'courses', 'read', 'lessons', 'assessments', 'my-learning', 'projects', 'library', 'admin', 'videos'])

const clean = (path = '') => path.replace(/^#/, '').replace(/\/+$/, '')

/** Старая ссылка /courses/<раздел Academy> или /courses/<код программы> ведёт в /academy/...; для курсов OG и чужих путей null. */
export function academyRoute(path: string): string | null {
  const rest = /^\/courses\/(.+)$/.exec(clean(path))?.[1]
  if (!rest) return null
  if (rest === 'catalog') return '/academy'
  if (courseCode.test(rest)) return `/academy/courses/${rest}`
  return areas.has(rest.split('/')[0]) ? `/academy/${rest}` : null
}

/** Telegram startapp parameters support only a catalog or known course, never an admin route.
 * Старые ссылки на программы Academy (#/courses/VC-101, startapp=course_VC-101) тоже открывают /academy. */
export function academyEntry(hash: string, pathname: string, startParam: string): string | null {
  if (hash === '#/academy' || hash.startsWith('#/academy/')) return hash.slice(1)
  const legacyHash = academyRoute(hash)
  if (legacyHash) return legacyHash
  if (pathname === '/academy' || pathname.startsWith('/academy/')) return pathname
  const legacyPath = academyRoute(pathname)
  if (legacyPath) return legacyPath
  if (startParam === 'academy') return '/academy'
  const code = new RegExp(`^(?:academy|course)_${course}$`).exec(startParam)?.[1]
  return code ? `/academy/courses/${code}` : null
}
