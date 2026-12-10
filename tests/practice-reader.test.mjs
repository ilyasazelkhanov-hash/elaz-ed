import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {practiceReaderRevision} from '../src/lib/practice-reader.ts'
import {lessonAssignment, lessonCheck, practiceSections} from '../src/lib/og-practice.ts'

const paths = JSON.parse(await readFile(new URL('../content/ai-practice-2026-10-25/paths.json', import.meta.url), 'utf8'))
const GENERIC = ['Результат отвечает заданию и его ограничениям.', 'Факты и источники проверены, неподтверждённое отмечено.', 'Я могу объяснить своё решение и повторить его на другом примере.']

/** Compiles the real reader with a tiny hook runtime; GuideJourney, Markdown and the form are markers. */
async function loadReader() {
 const {transformWithOxc} = await import('vite')
 const file = new URL('../src/screens/home/PracticeReader.tsx', import.meta.url)
 let code = (await transformWithOxc(await readFile(file, 'utf8'), file.pathname, {lang: 'tsx', jsx: {runtime: 'automatic'}})).code
 code = code.replace(/import[^;\n]*from ["']react["'];?/g, 'const {useState,useEffect,useMemo,useRef,useId}=globalThis.__readerLife;')
 for (const [path, names] of Object.entries({'./GuideJourney': 'GuideJourney', '../../lib/og-lesson-interactions': 'ogLessonInteraction', './PracticeArtifact': 'PracticeArtifact', '../../Markdown': 'Markdown'})) code = code.replace(new RegExp(`import[^;\\n]*from ["']${path.replaceAll('.', '\\.')}["'];?`, 'g'), `const {${names}}=globalThis.__readerLife;`)
 code = code.replace(/import ["']\.\/practice\.css["'];?/g, '')
 // A data URL cannot resolve relative modules: point them at the real files.
 code = code.replace(/from ["']([^"']+\/extra-practice\.json)["'];?/g, (_, path) => `from ${JSON.stringify(new URL(path, file).href)} with {type:'json'};`)
 code = code.replace(/from ["']\.\.\/\.\.\/lib\/(og-practice|practice-reader)["']/g, (_, name) => `from ${JSON.stringify(new URL(`../../lib/${name}.ts`, file).href)}`)
 for (const name of ['react/jsx-runtime', 'lucide-react']) code = code.replaceAll(`from "${name}"`, `from ${JSON.stringify(import.meta.resolve(name))}`)
 return code
}
const code = await loadReader()

function harness() {
 const states = [], effects = [], refs = [], queued = [], pending = []
 let si = 0, ei = 0, ri = 0, writes = 0
 const Journey = () => null, Markdown = () => null, Artifact = () => null
 globalThis.__readerLife = {GuideJourney: Journey, Markdown, PracticeArtifact: Artifact,
  useState: init => {const i = si++; if (!(i in states)) states[i] = typeof init === 'function' ? init() : init; return [states[i], v => {writes++; states[i] = typeof v === 'function' ? v(states[i]) : v}]},
  useEffect: (fn, deps) => {const i = ei++, old = effects[i]; if (!old || deps.some((v, n) => v !== old.deps[n])) queued.push(() => {old?.cleanup?.(); effects[i] = {deps, cleanup: fn()}})},
  useMemo: fn => fn(), useRef: init => {const i = ri++; return refs[i] ??= {current: init}}, useId: () => ':test:',
  ogLessonInteraction: (course, lesson, body) => new Promise(resolve => pending.push({course, lesson, body, resolve}))}
 return {states, effects, queued, pending, Journey, Markdown, Artifact, get writes() {return writes},
  reset() {si = 0; ei = 0; ri = 0}, flush() {while (queued.length) queued.shift()()}}
}
const nodes = t => !t || typeof t !== 'object' ? [] : [t, ...[t.props?.children].flat(Infinity).flatMap(nodes)]
const settle = () => new Promise(resolve => setImmediate(resolve))
const markdownTexts = (tree, Markdown) => nodes(tree).filter(n => n.type === Markdown).map(n => n.props.text)

let copies = 0
async function mount(props, h) {
 // The compiled module reads its hooks when it loads: each harness gets its own copy.
 const {PracticeReader} = await import(`data:text/javascript;base64,${Buffer.from(`${code}\n// copy ${++copies}`).toString('base64')}`)
 return () => {h.reset(); const outer = PracticeReader(props); return outer.type(outer.props)}
}

test('stale hashes and unmounted results never show an interaction; every part of the source stays readable', async () => {
 const h = harness()
 try {
  const body = text => `## Объяснение\n${text}\n## Самостоятельная работа\nЗадание\n## Критерии готовности\n- Первое\n- Второе\n## Проверь себя\nВопрос?\n## Разбор ответа\nОтвет.\n## Ссылки для практики\n[Сайт](https://example.com)`
  const flow = {id: 'flow', steps: [], challenges: []}
  const props = {course: {key: 'foundations', title: 'Основы'}, lesson: {key: 'block-1', title: 'Урок', minutes: 5, body: body('A')}, index: 0, total: 1}
  const render = await mount(props, h)
  const assertSource = (tree, text) => {
   assert.ok(markdownTexts(tree, h.Markdown).some(value => value.includes(text)))
   assert.ok(!nodes(tree).some(n => n.type === h.Journey))
  }
  assertSource(render(), 'A'); h.flush()
  props.lesson = {...props.lesson, body: body('B')}; assertSource(render(), 'B'); h.flush()
  h.pending[0].resolve(flow); await settle(); assertSource(render(), 'B')
  h.pending[1].resolve(flow); await settle(); let tree = render()
  const sections = practiceSections(body('B'))
  const shown = markdownTexts(tree, h.Markdown).join('\n')
  for (const part of ['B', 'Ссылки для практики', 'Вопрос?']) assert.ok(shown.includes(part), part)
  assert.ok(sections.resources && shown.includes(sections.resources))
  assert.ok(nodes(tree).some(n => n.type === h.Journey), 'verified training is shown')
  const interaction = nodes(tree).find(n => n.props?.['data-og-interaction'])
  assert.ok(interaction && interaction.type === 'div', 'the interaction is an open block, not a collapsed one')
  // December 2026 lessons carry their own practice, so no bundled copy is appended.
  assert.ok(!nodes(tree).some(n => n.props?.['data-og-extra-practice']), 'no bundled practice for rebuilt lessons')
  const published = body('B') + '\n\n## Дополнительная практика\n\n### Задание из базы'
  props.lesson = {...props.lesson, body: published}
  tree = render(); h.flush()
  assert.ok(!nodes(tree).some(n => n.props?.['data-og-extra-practice']), 'server text suppresses the bundled copy')
  assert.ok(markdownTexts(nodes(tree).find(n => n.props?.['data-og-published-practice']), h.Markdown).includes('### Задание из базы'))
  assert.ok(nodes(tree).some(n => n.type === h.Journey), 'appending practice preserves the verified interaction')
  assert.ok(nodes(tree).some(n => n.props?.taskRevision === practiceReaderRevision(body('B'))))
  assert.equal(h.pending.length, 2, 'appending practice preserves the verification input')
  props.lesson = {...props.lesson, body: body('C')}; assertSource(render(), 'C') // before effect cleanup too
  h.flush(); h.pending[2].resolve(undefined); await settle(); assertSource(render(), 'C')
  props.lesson = {...props.lesson, body: body('D')}; render(); h.flush()
  for (const effect of h.effects) effect?.cleanup?.()
  const before = h.writes; h.pending[3].resolve(flow); await settle(); assert.equal(h.writes, before, 'unmounted hash must not set state')
 } finally {delete globalThis.__readerLife}
})

test('a v5 lesson reads in steps: the verified interaction sits above tools and links, the answer waits behind a button', async () => {
 const h = harness()
 try {
  const source = paths.courses[0].lessons[0], flow = {id: 'flow', steps: [], challenges: []}
  const reached = []
  const props = {course: {key: 'foundations', title: 'Основы'}, lesson: {key: source.key, title: source.title, minutes: 30, body: source.body}, index: 0, total: 6, userId: 'live:1', children: {type: 'completion', props: {}}, onStep: step => reached.push(step)}
  const render = await mount(props, h)
  render(); h.flush(); h.pending[0].resolve(flow); await settle()
  let tree = render()
  const order = nodes(tree).map(n => n.props?.['data-practice-step'] ?? (n.props?.['data-og-interaction'] ? 'interaction' : n.props?.['data-og-resources'] ? 'resources' : n.type === 'completion' ? 'completion' : n.type === h.Artifact ? 'form' : null)).filter(Boolean)
  assert.deepEqual(order, ['understand', 'try', 'interaction', 'do', 'form', 'check', 'completion', 'resources'])
  const nav = nodes(tree).find(n => n.type === 'nav')
  assert.deepEqual(nodes(nav).filter(n => n.type === 'button').map(n => [n.props.children].flat().at(-1)), ['Понять', 'Попробуй', 'Сделать', 'Проверь себя'])
  const resources = nodes(tree).find(n => n.props?.['data-og-resources'])
  assert.equal(resources.type, 'details'); assert.ok(!resources.props.open, 'tools and links are collapsed')
  assert.match(nodes(resources).find(n => n.type === 'summary').props.children[0], /^Инструменты и ссылки \(\d+\)$/)
  const check = lessonCheck(practiceSections(source.body).check)
  assert.ok(!markdownTexts(tree, h.Markdown).includes(check.answer), 'the answer is hidden at first')
  const toggle = nodes(tree).find(n => n.type === 'button' && [n.props.children].flat().includes('Показать разбор'))
  assert.equal(toggle.props['aria-expanded'], false)
  toggle.props.onClick(); tree = render()
  assert.ok(markdownTexts(tree, h.Markdown).includes(check.answer))
  assert.ok(nodes(tree).some(n => n.type === 'button' && [n.props.children].flat().includes('Скрыть разбор')))
  nodes(nodes(tree).find(n => n.type === 'nav')).filter(n => n.type === 'button')[2].props.onClick()
  assert.deepEqual(reached, ['do'], 'the step list reports the reached step')
  assert.equal(nodes(render()).find(n => n.props?.['aria-current'] === 'step').props.children.at(-1), 'Сделать')
  // Choosing a step moves keyboard focus to its heading, without a second scroll.
  const focused = []
  for (const section of nodes(render()).filter(n => n.props?.['data-practice-step'])) {
   const heading = nodes(section).find(n => n.type === 'h3')
   assert.equal(heading.props.tabIndex, -1, 'the step heading can take focus')
   const title = {focus: options => focused.push([section.props['data-practice-step'], options])}
   section.props.ref({closest: () => null, scrollIntoView() {}, querySelector: selector => selector === '.og-reader-step-title' ? title : null})
  }
  nodes(nodes(render()).find(n => n.type === 'nav')).filter(n => n.type === 'button')[3].props.onClick()
  assert.deepEqual(focused, [['check', {preventScroll: true}]])
 } finally {delete globalThis.__readerLife}
})

test('for all 33 v5 lessons the form asks the lesson’s own task and readiness criteria, not three common ones', async () => {
 const lessons = paths.courses.flatMap(course => course.lessons.map(lesson => ({course: course.key, lesson})))
 assert.equal(lessons.length, 33)
 const flat = text => text.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').toLocaleLowerCase('ru')
 for (const {course, lesson} of lessons) {
  const h = harness()
  try {
   const render = await mount({course: {key: course, title: course}, lesson: {key: lesson.key, title: lesson.title, minutes: 30, body: lesson.body}, index: 0, total: 1, userId: 'live:1'}, h)
   const form = nodes(render()).find(n => n.type === h.Artifact)
   assert.ok(form, `${course}/${lesson.key} has the practice form open in the «Сделать» step`)
   const section = lesson.body.split(/^(?=## )/m)
   const criteriaSource = flat(section.find(part => part.startsWith('## Критерии готовности')))
   const taskSource = flat(section.find(part => part.startsWith('## Самостоятельная работа')).replace(/^## .*\n/, ''))
   assert.ok(form.props.criteria.length >= 3, `${course}/${lesson.key}: ${form.props.criteria.length} criteria`)
   assert.notDeepEqual(form.props.criteria, GENERIC)
   for (const item of form.props.criteria) assert.ok(criteriaSource.includes(flat(item).slice(1)), `${course}/${lesson.key}: «${item}» comes from the lesson`)
   assert.ok(flat(form.props.task).startsWith(taskSource.trim()), `${course}/${lesson.key}: the task is «Самостоятельная работа»`)
   assert.deepEqual(form.props.criteria, lessonAssignment(practiceSections(lesson.body).practice).criteria)
  } finally {delete globalThis.__readerLife}
 }
})
