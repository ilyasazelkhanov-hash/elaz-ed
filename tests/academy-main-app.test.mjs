import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import { rolldown } from 'rolldown'
import { academyEntry, academyRoute } from '../src/lib/academy-entry.ts'
import { academyProgramPreview, academyPreviewTitles } from '../src/lib/academy-programs.ts'
import { createAcademyEngine } from '../src/lib/academy-domain.ts'
import { requestAcademyApi } from '../src/lib/academy-transport.ts'
import { publicAcademyCatalog } from '../scripts/academy-public.mjs'
import { managementQuery, academyReleasePlan } from '../scripts/academy-release.mjs'

const response = (body, status = 200) => async () => new Response(JSON.stringify(body), { status })
const api = (action, payload = {}, fetch = response({})) => requestAcademyApi(action, payload, 'test-init-data', 'https://api.example', { fetch, preview: academyProgramPreview })

test('main-app programs contain all 28 courses and 448 lesson outlines with no grading keys or bodies', async () => {
  const authored = JSON.parse(await readFile(new URL('../content/ai-academy/catalog.learning.json', import.meta.url)))
  const publicCatalog = publicAcademyCatalog(authored)
  const encoded = JSON.stringify(publicCatalog)
  assert.equal(publicCatalog.entities.filter(n => n.kind === 'course').length, 28)
  assert.equal(publicCatalog.entities.filter(n => n.kind === 'lesson').length, 448)
  assert.ok(publicCatalog.entities.every(n => n.state === 'outline'))
  assert.doesNotMatch(encoded, /content_blocks|"questions"|"answer"|"correct"|"rubric_code"/)
  const injected = publicAcademyCatalog({ entities: [{ code: 'X', kind: 'lesson', title: 'Example', position: 0, data: { outcome: 'Goal', assessment: { answer: 'PRIVATE' }, content_blocks: ['PRIVATE'], minutes: 10 }, state: 'published' }] })
  assert.doesNotMatch(JSON.stringify(injected), /PRIVATE/)
})

test('program directory is generated from the same public schema as the deployed course previews', async () => {
  const base = JSON.parse(await readFile(new URL('../content/ai-academy/catalog.learning.json', import.meta.url)))
  const publicCatalog = JSON.parse(await readFile(new URL('../content/ai-academy/catalog.public.json', import.meta.url)))
  const directory = JSON.parse(await readFile(new URL('../content/ai-academy/course-directory.json', import.meta.url)))
  assert.deepEqual(publicCatalog, publicAcademyCatalog(base))
  assert.deepEqual(directory, publicCatalog.entities.filter(n => n.kind === 'course'))
})

test('the browser catalog, course program and public reader use the same titles', async () => {
  const read = async file => JSON.parse(await readFile(new URL(`../content/ai-academy/${file}`, import.meta.url)))
  const [normalized, publicCatalog, reader] = await Promise.all(['catalog.normalized.json', 'catalog.public.json', 'materials-manifest.json'].map(read))
  const projected = academyPreviewTitles(normalized)
  const canonical = new Map(publicCatalog.entities.map(node => [node.code, node.title]))
  for (const { course, modules, lessons } of reader.courses) {
    for (const item of [course, ...modules, ...lessons]) assert.equal(item.title, canonical.get(item.code), item.code)
  }
  assert.deepEqual(projected.entities.map(node => node.title), normalized.entities.map(node => canonical.get(node.code) ?? node.title))
  assert.deepEqual(projected, {
    ...normalized,
    entities: normalized.entities.map(node => ({ ...node, title: canonical.get(node.code) ?? node.title })),
  })

  const actor = { id: 101, is_admin: false }
  let state = {
    ...structuredClone(normalized),
    enrollments: [{ id: 'existing-enrollment', user_id: actor.id, course_code: 'CORE-000', state: 'active' }],
    progress: [{ user_id: actor.id, lesson_code: 'CORE-000-M1-L1', state: 'completed' }],
    submissions: [], attempts: [], placements: [], certificates: [], audit: [],
  }
  const editedLesson = state.entities.find(node => node.code === 'CORE-000-M1-L2')
  editedLesson.title = 'Локальная редактура'
  editedLesson.version = 2
  const engine = createAcademyEngine(projected, { load: () => academyPreviewTitles(state), save: snapshot => { state = snapshot } })
  const catalog = await engine(actor, 'catalog', { limit: 100 })
  const program = await engine(actor, 'course', { code: 'CORE-000' })
  const learning = await engine(actor, 'my')
  assert.equal(catalog.courses.find(node => node.code === 'CORE-000').title, program.course.title)
  assert.equal(program.lessons[0].title, canonical.get('CORE-000-M1-L1'))
  assert.equal(program.lessons[1].title, 'Локальная редактура')
  assert.equal(learning.enrollments[0].id, 'existing-enrollment')
  assert.equal(learning.enrollments[0].course.title, program.course.title)
  assert.equal(learning.enrollments[0].progress.completed, 1)
  await assert.rejects(engine(actor, 'lesson', { code: 'CORE-000-M1-L1' }), /not_published/)
})

test('program previews support course navigation, direction filtering, search and pagination without enrollment', () => {
  const all = academyProgramPreview('catalog', { limit: 100 })
  assert.equal(all.total, 28); assert.equal(all.directions.length, 9)
  assert.equal(academyProgramPreview('catalog', { direction: 'DT', limit: 100 }).total, 3)
  assert.equal(academyProgramPreview('catalog', { q: 'DT-201' }).courses[0].code, 'DT-201')
  assert.deepEqual(academyProgramPreview('catalog', { offset: 12, limit: 12 }).courses, all.courses.slice(12, 24))
  for (const course of all.courses) {
    const preview = academyProgramPreview('course', { code: course.code })
    assert.equal(preview.modules.length, 4); assert.equal(preview.lessons.length, 16)
    assert.equal(preview.enrollment, null); assert.equal(preview.progress, null)
  }
  for (const action of ['lesson','enroll','complete','quiz_start','admin_save','my']) assert.equal(academyProgramPreview(action, { code: 'CORE-000' }), null)
})

test('unavailable or empty curriculum shows clearly marked programs, while live data stays authoritative', async () => {
  const offline = await api('course', { code: 'DT-201' }, async () => { throw new TypeError('offline') })
  assert.equal(offline.preview_only, true)
  assert.equal((await api('catalog', {}, response({ error: 'academy_not_ready' }, 500))).total, 28)
  assert.equal((await api('catalog', {}, response({ directions: [], courses: [], total: 0 }))).preview_only, true)
  const live = { course: { code: 'DT-201', state: 'published' }, enrollment: { state: 'active' } }
  assert.deepEqual(await api('course', { code: 'DT-201' }, response(live)), live)
  const filtered = { directions: [{ code: 'DT' }], courses: [], total: 0 }
  assert.deepEqual(await api('catalog', { q: 'absent' }, response(filtered)), filtered)
})

test('program fallback cannot bypass Telegram auth, protected lessons or writes', async () => {
  for (const status of [401, 403]) await assert.rejects(api('course', { code: 'CORE-000' }, response({ error: 'forbidden' }, status)), /forbidden/)
  for (const action of ['lesson','enroll','complete','quiz_start','admin_save','my']) await assert.rejects(api(action, { code: 'CORE-000' }, response({ error: 'academy_not_ready' }, 500)), /academy_not_ready/)
  await assert.rejects(api('course', { code: 'UNKNOWN' }, response({ error: 'academy_not_found' }, 404)), /academy_not_found/)
  await assert.rejects(api('enroll', {}, async () => { throw new TypeError('offline') }), /network/)
})

test('real API requests keep Telegram auth and preserve the text/plain transport', async () => {
  await api('course', { code: 'CORE-000' }, async (url, request) => {
    assert.equal(url, 'https://api.example/academy')
    assert.equal(request.headers['Content-Type'], 'text/plain;charset=UTF-8')
    assert.deepEqual(JSON.parse(request.body), { auth: 'test-init-data', action: 'course', payload: { code: 'CORE-000' } })
    return new Response(JSON.stringify({ course: { code: 'CORE-000' } }))
  })
})

test('Telegram opens Academy catalog or specific courses, alongside existing URL routes', () => {
  assert.equal(academyEntry('', '/', 'academy'), '/academy')
  assert.equal(academyEntry('', '/', 'academy_ENG-201'), '/academy/courses/ENG-201')
  assert.equal(academyEntry('#/academy/courses/DT-101', '/', 'academy'), '/academy/courses/DT-101')
  assert.equal(academyEntry('', '/academy/courses/VC-101', ''), '/academy/courses/VC-101')
  for (const value of ['academy_admin','academy_X-101','academy_CORE-301','course_admin','course_X-101','l12','c2']) assert.equal(academyEntry('', '/', value), null)
  assert.equal(academyEntry('#/academyevil', '/academy-evil', ''), null)
})

test('old Academy links under /courses and course_* open the AI Academy window, OG course routes stay in OG', () => {
  assert.equal(academyEntry('', '/', 'course_VC-101'), '/academy/courses/VC-101')
  assert.equal(academyEntry('#/courses/VC-101', '/', ''), '/academy/courses/VC-101')
  assert.equal(academyEntry('#/courses/catalog', '/', ''), '/academy')
  assert.equal(academyEntry('', '/courses/VC-101', ''), '/academy/courses/VC-101')
  for (const [legacy, route] of [['/courses/courses/VC-101', '/academy/courses/VC-101'], ['/courses/lessons/CORE-000-M1-L1', '/academy/lessons/CORE-000-M1-L1'], ['/courses/read/CORE-000-M1-L1', '/academy/read/CORE-000-M1-L1'], ['/courses/my-learning', '/academy/my-learning'], ['/courses/library', '/academy/library'], ['/courses/admin', '/academy/admin'], ['/courses/directions/VC', '/academy/directions/VC'], ['/courses/projects/x', '/academy/projects/x']]) assert.equal(academyRoute(legacy), route, legacy)
  for (const og of ['/courses', '/courses/start', '/courses/start/first-request', '/courses/og-practice', '/courses/og-practice/text/prompt-brief', '/courses/unknown', '/blog/42']) assert.equal(academyRoute(og), null, og)
  for (const hash of ['#/courses/og-practice', '#/courses/start/warmup']) assert.equal(academyEntry(hash, '/', ''), null, hash)
})

async function renderAcademyWindow(path, modules = {}) {
  const bundle = await rolldown({ input: fileURLToPath(new URL('../src/screens/academy/CourseWindow.tsx', import.meta.url)), external: (_id, parent) => !!parent, transform: { jsx: { runtime: 'automatic' } } })
  let code
  try { code = (await bundle.generate({ format: 'cjs' })).output[0].code } finally { await bundle.close() }
  const module = { exports: {} }, stub = name => ({ [name]: () => null })
  const known = {
    react: React, 'react/jsx-runtime': jsxRuntime, 'lucide-react': { ArrowLeft: () => null, BookOpen: () => null },
    '../../lib/academy-scope': { LearningProvider: ({ children }) => children },
    '../../lib/academy-routes': await import('../src/lib/academy-routes.ts'),
    '../../store': { useStore: Object.assign(select => select({ stack: [] }), { getState: () => ({ pop() {} }), setState() {} }) },
    '../../lib/app-navigation': { backWithinApp: fallback => fallback() },
    '../../ui': { Tap: ({ children, ...props }) => React.createElement('button', props, children) },
    './shared': { Empty: ({ title }) => React.createElement('p', null, title), useAcademy: () => ({ data: null }) },
    '../../academy.css': {}, ...modules,
  }
  vm.runInNewContext(code, { module, exports: module.exports, window: { addEventListener() {}, removeEventListener() {} }, require(name) { if (!(name in known)) throw Error(`Unexpected import ${name}`); return known[name] } })
  return renderToStaticMarkup(React.createElement(module.exports.AcademyCourseWindow, { path }))
}

test('the real Academy window is titled AI Academy, not «Курсы», and its catalog keeps its own filters', async () => {
  for (const [path, area] of [['/academy/courses/VC-101', 'Программа курса'], ['/academy', ''], ['/academy/lessons/CORE-000-M1-L1', 'Урок курса'], ['/academy/admin', 'Студия']]) {
    const html = await renderAcademyWindow(path)
    assert.match(html, /aria-label="AI Academy"/)
    assert.match(html, /<p class="[^"]*font-display[^"]*">AI Academy/)
    if (area) assert.match(html, new RegExp(area))
    assert.doesNotMatch(html, />Курсы</)
  }
  assert.match(await renderAcademyWindow('/academy'), /aria-label="Моё обучение в AI Academy"/)
  // Перенесено из tests/course-pathways.test.mjs: каталог Academy живёт в src/screens/academy/catalog.
  const catalog = await readFile(new URL('../src/screens/academy/catalog/Catalog.tsx', import.meta.url), 'utf8')
  assert.match(catalog, /setQ\(''\);setTopic\('Все'\);setLevel\('all'\)/)
  assert.doesNotMatch(catalog, /code\.endsWith\(/)
  assert.match(catalog, /onClick=\{\(\)=>go\(`/)
  // Окно Academy подключается лениво из двери src/screens/Academy.tsx; демо Академии остаётся в /academy/demo.
  const door = await readFile(new URL('../src/screens/Academy.tsx', import.meta.url), 'utf8')
  assert.match(door, /lazy\(\(\) => import\('\.\/academy\/CourseWindow'\)/)
  assert.match(door, /isAcademySample\(path\)/)
})

test('malformed server responses fall back only to public programs', async () => {
  assert.equal((await api('course', { code: 'CORE-000' }, response(null))).preview_only, true)
  assert.equal((await api('catalog', {}, async () => new Response('<html>Gateway</html>'))).preview_only, true)
  await assert.rejects(api('course', { code: 'CORE-000' }, response(null, 403)), /academy_not_ready/)
})

test('release transport constrains the project host and does not echo provider errors or credentials', async () => {
  await assert.rejects(managementQuery('invalid/path', 'TEST_SECRET', '', async () => { throw Error('must not fetch') }), /Invalid Supabase project/)
  await assert.rejects(managementQuery('dcdepwdxvadhludnubis', '', 'select 1'), /secure environment settings/)
  await assert.rejects(managementQuery('dcdepwdxvadhludnubis', 'TEST_SECRET', 'select 1', async (url, request) => {
    assert.equal(url, 'https://api.supabase.com/v1/projects/dcdepwdxvadhludnubis/database/query')
    assert.equal(request.headers.Authorization, 'Bearer TEST_SECRET')
    assert.equal(JSON.parse(request.body).query, 'select 1')
    return new Response('TEST_SECRET private provider response', { status: 403 })
  }), error => error.message.includes('HTTP 403') && !error.message.includes('TEST_SECRET'))
  assert.throws(() => academyReleasePlan({}, [], '1;drop table users'), /administrator Telegram ID/)
})
