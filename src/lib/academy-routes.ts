// Пути внутри окна AI Academy (src/screens/Academy.tsx, src/screens/academy/CourseWindow.tsx).
// Настоящая Academy: /academy/...; демо Академии из четырёх вводных занятий: /academy/demo/....
// Старые адреса /courses/<раздел Academy> переводит в /academy/... дверь src/lib/academy-entry.ts до открытия окна.

const courseCode = /^(?:CORE-000|(?:VC|ENG|AU|AG|CR|DS|MK|DT|BI)-(?:101|201|301))$/
const sampleRoot = '/academy/demo'
const clean = (path = '') => path.replace(/^#/, '').replace(/\/+$/, '')

/** Демо Академии (локальный образец) или настоящая Academy. */
export function isAcademySample(path = ''): boolean {
  const value = clean(path)
  return value === sampleRoot || value.startsWith(`${sampleRoot}/`)
}

/** Путь внутри окна Academy: '' для каталога, /courses/VC-101, /lessons/..., /my-learning. sample: демо Академии. */
export function academyPath(path: string, sample: boolean): string {
  let value = clean(path)
  value = sample && isAcademySample(value) ? value.slice(sampleRoot.length) : value.replace(/^\/academy(?=\/|$)/, '')
  const suffix = value.replace(/^\/+/, '')
  if (!suffix || suffix === 'catalog') return ''
  // Короткий код программы (VC-101) означает /courses/VC-101.
  return courseCode.test(suffix) ? `/courses/${suffix}` : `/${suffix}`
}

/** Адрес оверлея academy для пути из academyPath. */
export function academyUrl(path: string, sample: boolean): string {
  return `${sample ? sampleRoot : '/academy'}${path}`
}
