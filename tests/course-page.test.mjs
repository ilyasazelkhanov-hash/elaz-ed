// The course page sells with the result, the price and the author before the scroll, and answers
// questions in a FAQ. Runs the real OGPractice screens with a tiny hook runtime: no browser, API or payments.
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFile} from 'node:fs/promises'
import {rolldown} from 'rolldown'
import {fileURLToPath} from 'node:url'
import {discoveryEvent} from '../src/lib/discovery-events.ts'
import * as coursePage from '../src/lib/course-page.ts'
import * as courseCover from '../src/lib/og-course-cover.ts'
import * as legal from '../src/lib/legal.ts'
import * as starsEconomy from '../src/lib/stars-economy.ts'
import * as practice from '../src/lib/og-practice.ts'
import {learningScope} from '../src/lib/learning-next.ts'

const faq = JSON.parse(await readFile(new URL('../content/ai-practice-2026-10-25/course-faq.json', import.meta.url), 'utf8'))
const expert = JSON.parse(await readFile(new URL('../content/expert/ilyas.json', import.meta.url), 'utf8'))
const compiled = {}
for (const file of ['screens/home/OGPractice.tsx', 'screens/home/CoursePayment.tsx', 'lib/og-course-access.ts']) {
 const bundle = await rolldown({input: fileURLToPath(new URL('../src/' + file, import.meta.url)), external: (_id, parent) => !!parent, transform: {jsx: {runtime: 'automatic'}}})
 try {compiled[file] = (await bundle.generate({format: 'cjs'})).output[0].code} finally {await bundle.close()}
}

function setup({access = false, subtitle = 'Составишь бриф.'} = {}) {
 let frame
 const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
 const react = {
  Fragment: 'fragment',
  useRef(initial) {const i = frame.index++; return frame.hooks[i] ??= {current: initial}},
  useState(initial) {const target = frame, i = target.index++; if (!(i in target.hooks)) target.hooks[i] = typeof initial === 'function' ? initial() : initial; return [target.hooks[i], value => {target.hooks[i] = typeof value === 'function' ? value(target.hooks[i]) : value}]},
  useMemo(fn, deps) {const i = frame.index++, old = frame.hooks[i]; if (!old || !same(old.deps, deps)) frame.hooks[i] = {deps, value: fn()}; return frame.hooks[i].value},
  useEffect(fn, deps) {const i = frame.index++, old = frame.hooks[i]; if (!old || !same(old.deps, deps)) {frame.hooks[i] = {deps, fn, cleanup: old?.cleanup}; frame.effects.push(i)}},
  useSyncExternalStore(_subscribe, snapshot) {return snapshot()},
 }
 const jsx = (type, props, key) => ({type, props: props ?? {}, key})
 const outline = practice.ogPracticeCourses.find(course => course.key === 'foundations')
 const [first, second, third] = outline.lessons
 const lessons = outline.lessons.map((lesson, index) => ({key: lesson.key, id: 90 + index, title: lesson.title, minutes: lesson.minutes, free_preview: index === 0, completed: false}))
 const course = {id: 40, title: outline.title, practice_key: 'foundations', price_stars: 250, invite_unlock: 3, lessons: lessons.length, done: 0, access, request: null, practice_lessons: lessons}
 const card = {id: 90, kind: 'lesson', course_id: 40, title: first.title, subtitle, published: true, free_preview: true, completed: false, minutes: first.minutes, quiz: [], xp: 20, body: '## Объяснение\n\nТекст.'}
 const events = []
 const state = {phase: 'ok', courses: [course], feed: [], me: {id: 7, invited: 0, xp: 0}, pop() {}, push() {}, toast() {}, guard() {}, async boot() {return 'ok'}, setMe() {}, markLessonCompleted() {}, setReward() {}}
 const useStore = selector => selector(state); useStore.getState = () => state; useStore.subscribe = () => () => {}
 const window = new EventTarget(), document = new EventTarget(), storage = new Map()
 window.localStorage = {getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key)}
 document.visibilityState = 'visible'
 const inert = new Proxy({}, {get: (_, key) => String(key)})
 const modules = {
  react, 'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'}, 'lucide-react': inert,
  store: {useStore}, ui: {Tap: 'Tap', celebrate() {}},
  api: {api: {async lesson() {return card}, async complete() {return {me: state.me, already: false}}}, ApiError: class extends Error {}, errorText: error => error.message, isDemo: false},
  tg: {canPayStars: true, inTelegram: true, haptic: {success() {}}, confirmDialog: async () => true, openInvoice: async () => 'cancelled', openLink() {}, telegram: null},
  track: {track: (name, props, lessonId) => events.push(discoveryEvent(name, props, lessonId))},
  'og-practice': {...practice, visiblePracticeCourses: () => [outline], readPracticeProgress: () => ({done: [], lastLesson: null}), writePracticeProgress() {}, subscribePracticeProgress: () => () => {}},
  'course-page': coursePage, legal, 'stars-economy': starsEconomy, 'og-course-cover': courseCover, 'learning-next': {learningScope},
  warmup: {readWarmup: () => null}, 'discovery-events': {WARMUP_ID: 'warmup'}, 'og-project-demos': {ogProjectDemos: {}},
  Course: {useCourseViewTelemetry: (id, source) => {if (id) events.push({name: 'course_view', props: {source, course_id: id}})}},
  FriendUnlock: {AccessTiersNote: 'AccessTiersNote', FriendUnlockCard: 'FriendUnlockCard'}, PracticeArtwork: {PracticeArtwork: 'PracticeArtwork'},
  LearningMotion: {EditorialCards: 'EditorialCards'}, LessonQuiz: {Quiz: 'Quiz'}, PracticeReader: {PracticeReader: 'PracticeReader'},
  visibility: {useElementVisible: () => false}, CoursePathway: {CoursePathway: 'CoursePathway'},
  'course-checkout': {checkCourseAccess() {}, openCourseAccess() {throw new Error('no payments in this test')}},
  'course-payment-state': {COURSE_PAYMENT_RETRY_MS: 1, createCoursePaymentStore: () => ({get: () => null, set() {}, subscribe: () => () => {}}), isUnresolvedPayment: () => false, paymentActionStatus: () => null, paymentMessage: () => null},
  sfx: {sfx: {levelUp() {}}},
 }
 const cache = {}
 function load(file) {
  if (cache[file]) return cache[file]
  const module = {exports: {}}
  vm.runInNewContext(compiled[file], {exports: module.exports, module, require(specifier) {
   if (specifier === './CoursePayment') return load('screens/home/CoursePayment.tsx')
   if (specifier.endsWith('/og-course-access')) return load('lib/og-course-access.ts')
   const key = specifier.split('/').at(-1)
   assert.ok(Object.hasOwn(modules, specifier) || Object.hasOwn(modules, key), `unexpected import ${specifier}`)
   return modules[specifier] ?? modules[key]
  }, setTimeout: fn => queueMicrotask(fn), clearTimeout() {}, window, document, Map, Set, Intl, console}, {filename: file})
  return cache[file] = module.exports
 }
 function mount(fn, props = {}) {
  const target = {hooks: [], effects: [], index: 0}
  return {render() {frame = target; target.index = 0; const tree = fn(props); for (const i of target.effects.splice(0)) {const hook = target.hooks[i]; hook.cleanup?.(); hook.cleanup = hook.fn()} return tree}, unmount() {for (const hook of target.hooks) hook?.cleanup?.()}}
 }
 /** Renders a nested function component in place, so the whole page reads as one tree. */
 function expand(tree) {
  if (!tree || typeof tree !== 'object') return tree
  if (Array.isArray(tree)) return tree.map(expand)
  if (typeof tree.type === 'function' && tree.type.name !== 'CoursePaymentAction') return expand(mount(tree.type, tree.props).render())
  return {...tree, props: {...tree.props, children: expand(tree.props.children)}}
 }
 const program = (source = 'course') => {const root = mount(load('screens/home/OGPractice.tsx').OGPractice, {path: '/og-practice/foundations', go() {}, source}); return expand(root.render())}
 const catalog = () => expand(mount(load('screens/home/OGPractice.tsx').OGPractice, {path: '/og-practice', go() {}}).render())
 const lesson = (key, source = 'course') => {
  const outlineLesson = outline.lessons.find(item => item.key === key)
  const screen = mount(load('screens/home/OGPractice.tsx').SecurePracticeLesson, {course: outline, lesson: outlineLesson, go() {}, source})
  return screen
 }
 return {events, state, course, outline, first, second, third, program, catalog, lesson, expand}
}
const nodes = tree => !tree || typeof tree !== 'object' ? [] : Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props?.children)]
const text = tree => tree == null || typeof tree === 'boolean' ? '' : Array.isArray(tree) ? tree.map(text).join('') : typeof tree === 'object' ? text(tree.props?.children) : String(tree)
const settle = async () => {for (let i = 0; i < 8; i++) await Promise.resolve()}

test('the first card of the program holds the title, the result, the price, the trial lesson and the purchase button', () => {
 const h = setup(), tree = h.program()
 const hero = nodes(tree).find(node => node.props?.['data-og-program-hero'])
 assert.ok(hero, 'program header card')
 const order = nodes(hero).map(node => node.type === 'h1' ? 'title' : text(node).startsWith('Результат:') && node.type === 'p' ? 'result' : node.props?.['data-course-price'] ? 'price' : node.type === 'Tap' && text(node).includes('Бесплатный пробный урок') ? 'trial' : node.type?.name === 'CoursePaymentAction' ? 'buy' : null).filter(Boolean)
 assert.deepEqual(order, ['title', 'result', 'price', 'trial', 'buy'])
 assert.match(text(nodes(hero).find(node => node.props?.['data-course-price'])), /^250 ⭐или 3 друга$/)
 assert.equal(nodes(hero).find(node => node.type === 'PracticeArtwork').props.size, 'program', 'the cover is 140 px high')
 assert.ok(!text(hero).includes('Результат: Личный набор:'))
})

test('the honest «no one checks the work» answer lives only in the FAQ, below the purchase button, next to the refund answer', async () => {
 const h = setup(), tree = h.program()
 const all = nodes(tree), buyAt = all.findIndex(node => node.type?.name === 'CoursePaymentAction')
 const faqBlock = all.find(node => node.props?.['data-og-course-faq'])
 assert.ok(buyAt >= 0 && all.indexOf(faqBlock) > buyAt)
 const before = text(all.slice(0, buyAt).filter(node => node.props?.['data-og-program-hero']))
 assert.ok(!before.includes('никто не проверяет'))
 assert.equal(all.filter(node => typeof node.props?.children === 'string' && node.props.children.includes('работу здесь никто не проверяет')).length, 0, 'never as a standalone sentence')
 const items = nodes(faqBlock).filter(node => node.props?.['data-faq'])
 assert.deepEqual(items.map(node => node.props['data-faq']), ['result', 'not-for', 'time', 'review', 'refund'])
 assert.match(text(items.find(node => node.props['data-faq'] === 'review')), /работу здесь никто не проверяет/)
 const refund = text(items.find(node => node.props['data-faq'] === 'refund'))
 assert.match(refund, /\/paysupport/)
 // The answer repeats what the bot really does for /paysupport.
 const api = await readFile(new URL('../supabase/functions/api/index.ts', import.meta.url), 'utf8')
 assert.match(api, /cmd === '\/paysupport'[\s\S]{0,260}paySupportText\(/)
 const { paySupportText } = await import('../supabase/functions/_shared/bot-copy.ts')
 assert.match(paySupportText([]), /курс не открылся, вернём звёзды/)
 assert.match(refund, /не открылся[\s\S]*вернём звёзды/)
 assert.match(text(items.find(node => node.props['data-faq'] === 'time')), /В курсе 6 уроков, всего около 3 ч 15 мин\. В темпе двух уроков в неделю это около 1 ч 5 мин в неделю, курс займёт 3 недели\./)
 const source = await readFile(new URL('../src/screens/home/OGPractice.tsx', import.meta.url), 'utf8')
 assert.doesNotMatch(source, /Качество проекта пока не подтверждено|Счётчик уроков показывает прочитанное/)
 assert.match(source, /Проверь проект по чек-листу/)
 // DESIGN.md, audit of 2 December: violet 12-14 px text on a violet tint is below 4.5:1 in the light theme.
 assert.doesNotMatch(source, /bg-violet\/(?:8|10|15)\b/)
})

test('the author block comes from content/expert/ilyas.json and links to the author page', () => {
 const h = setup(), tree = h.program()
 const author = nodes(tree).find(node => node.props?.['data-og-author'])
 assert.ok(author)
 assert.match(text(author), new RegExp(expert.name))
 assert.match(text(author), new RegExp(expert.lead.split('. ')[0]))
 assert.equal(nodes(author).find(node => node.type === 'a').props.href, '/ilyas')
})

test('the FAQ file has the five agreed questions, no owner placeholders on screen and no long dashes', () => {
 assert.deepEqual(faq.items.map(item => item.id), ['result', 'not-for', 'time', 'review', 'refund'])
 for (const course of practice.ogPracticeCourses) for (const item of coursePage.practiceFaq(course)) {
  assert.doesNotMatch(item.answer, /\{\w+\}|ЗАПОЛНИТЬ/, `${course.key}/${item.id}`)
  assert.doesNotMatch(item.question + item.answer, /[\u2013\u2014]/)
 }
 assert.match(faq.review, /Владелец утверждает/)
})

test('the end of the trial lesson names the next lesson and offers the price; a locked lesson has no extra exits', async () => {
 const h = setup()
 const trial = h.lesson(h.first.key); trial.render(); await settle()
 const reader = trial.render()
 assert.equal(reader.type, 'PracticeReader')
 const end = nodes(reader.props.children).find(node => node.props?.['data-trial-end'])
 assert.ok(end)
 assert.equal(text(nodes(end).find(node => node.props?.['data-trial-next'])), `Дальше: урок 2 · ${h.second.title.replace(/^\d+\.\s*/, '')} · ${h.second.minutes} мин`)
 assert.match(text(end), /^Бесплатный пробный урокВ этом уроке: составишь бриф\./)
 assert.ok(nodes(end).some(node => node.type?.name === 'CoursePrice'))
 assert.ok(nodes(end).some(node => node.type?.name === 'CoursePaymentAction'))
 assert.ok(reader.props.onStep && reader.props.resumeStep === undefined)
 trial.unmount()
 const locked = h.lesson(h.third.key), tree = h.expand(locked.render())
 assert.ok(tree.props['data-paid-lesson-locked'])
 assert.equal(nodes(tree).find(node => node.type === 'h1').props.children, h.third.title.replace(/^\d+\.\s*/, ''))
 assert.equal(nodes(tree).filter(node => node.type === 'Tap' && /К программе|Программа курса/.test(text(node))).length, 0, 'the reader header and window Back are the only exits')
 assert.ok(nodes(tree).some(node => node.type?.name === 'CoursePaymentAction'))
})

test('the trial line keeps ИИ and names at the start of a subtitle; a catalog card tells temporary access from a purchase', async () => {
 for (const [subtitle, line] of [['ИИ поможет собрать бриф.', 'В этом уроке: ИИ поможет собрать бриф.'], ['OpenCode Desktop и первая правка.', 'В этом уроке: OpenCode Desktop и первая правка.']]) {
  const h = setup({subtitle}), trial = h.lesson(h.first.key); trial.render(); await settle()
  const end = nodes(trial.render().props.children).find(node => node.props?.['data-trial-end'])
  assert.ok(text(end).includes(line), subtitle)
  trial.unmount()
 }
 const h = setup({access: true})
 const card = () => text(nodes(h.catalog()).find(node => node.props?.['data-og-course'] === 'foundations'))
 assert.match(card(), /Доступ открыт/)
 h.course.birthday_offer = {server_now: '2026-12-10T10:00:00Z', next_at: '2026-12-11T10:00:00Z', temporary: true}
 assert.match(card(), /Бесплатно в честь дня рождения/)
 assert.doesNotMatch(card(), /Доступ открыт/)
})

test('a course opened from a news post reports course_view and course_preview with source post', async () => {
 const h = setup()
 h.program('post')
 assert.deepEqual(h.events.find(event => event.name === 'course_view'), {name: 'course_view', props: {source: 'post', course_id: 40}})
 const trial = h.lesson(h.first.key, 'post'); trial.render(); await settle(); trial.render()
 assert.deepEqual(h.events.filter(event => event.name === 'course_preview'), [{lesson_id: 90, name: 'course_preview', props: {source: 'post', course_id: 40}}])
 const plain = setup(), other = plain.lesson(plain.first.key); other.render(); await settle(); other.render()
 assert.equal(plain.events.find(event => event.name === 'course_preview').props.source, 'course')
})
