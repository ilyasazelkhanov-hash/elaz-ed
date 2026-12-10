// Проверка границ зон: текущее дерево проходит, новые запрещённые связи во временной копии падают.
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { extractImports, migrationObjects, readBaseline } from '../scripts/check-boundaries.mjs'
import { TEST_GROUPS, isAggregateCommand, testGroupsOf, testGroupZone, zoneOf } from '../scripts/zones.mjs'
import { classifyChanges, decide, skipZones } from '../scripts/ci-changes.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const script = path.join(root, 'scripts/check-boundaries.mjs')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const run = (args, cwd = root) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' })
const json = result => JSON.parse(result.stdout)

function copyTree() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-boundaries-'))
  for (const name of ['src', 'supabase', 'server', 'scripts', 'tests', 'package.json']) fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true, filter: source => !source.split(path.sep).includes('node_modules') })
  return dir
}
const write = (dir, file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text) }

test('текущее дерево не добавляет новых нарушений, у каждого исключения есть объяснение', () => {
  const result = run([])
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, / 0 новых нарушений/)
  const baseline = readBaseline(path.join(root, 'scripts/boundaries.baseline.json'))
  for (const entry of [...baseline.imports, ...baseline.data, ...baseline.migrations, ...baseline.demoLinks]) {
    assert.ok(typeof entry.reason === 'string' && entry.reason.length > 20 && !/^TODO/i.test(entry.reason), JSON.stringify(entry))
    assert.doesNotMatch(entry.reason, /[\u2013\u2014]/u)
  }
  // Храповик P1-13: вкладка и окно «Курсы» OG не связаны с Academy, база не растёт выше 56 записей (было 68).
  const entries = [...baseline.imports, ...baseline.data, ...baseline.migrations, ...baseline.demoLinks]
  assert.ok(entries.length <= 56, `записей в базе: ${entries.length}`)
  assert.ok(!baseline.imports.some(entry => entry.from === 'src/screens/Courses.tsx' || entry.from.startsWith('src/screens/courses/')), 'курсы OG снова тянут Academy')
})

test('зоны определяются по путям без переезда файлов', () => {
  const cases = {
    'src/App.tsx': 'og', 'src/screens/Courses.tsx': 'og', 'src/screens/home/OGPractice.tsx': 'og',
    'src/screens/academy/Admin.tsx': 'academy', 'src/screens/Academy.tsx': 'academy', 'src/AcademyPublic.tsx': 'academy',
    'src/lib/academy-entry.ts': 'academy', 'src/academy.css': 'academy', 'src/screens/academy/catalog/Program.tsx': 'academy',
    'src/lib/academy-scope.tsx': 'academy', 'src/lib/academy-materials.ts': 'academy', 'src/lib/learning-entry.ts': 'og',
    'src/screens/courses/CoursePathway.tsx': 'og', 'src/screens/courses/course-window.css': 'og', 'content/ai-academy/catalog.public.json': 'academy',
    'supabase/functions/api/academy.ts': 'academy', 'supabase/migrations/20261018080000_ai_academy.sql': 'academy',
    'src/platform-kit/src/App.tsx': 'master', 'src/PlatformSpace.tsx': 'master', 'server/platform-kit/handler.ts': 'master',
    'Azelkhanov-master/package.json': 'master', 'supabase/functions/_shared/handler.ts': 'master', 'supabase/migrations/20261016195015_az_master.sql': 'master',
    'src/lib/mock.ts': 'demo', 'src/lib/mockOgPractice.ts': 'demo', 'src/lib/seed.json': 'demo', 'src/lib/adventSeasonSeed.json': 'demo',
    'src/lib/game.ts': 'shared', 'supabase/functions/_shared/news.ts': 'shared', 'supabase/functions/_shared/newsRefresh.ts': 'og',
    'package.json': 'outside',
  }
  for (const [file, zone] of Object.entries(cases)) assert.equal(zoneOf(file), zone, file)
})

test('разбор импортов отличает статические, ленивые и типовые связи и не видит импорты в комментариях и строках', () => {
  const src = [
    "import a from './a'",
    "import type { B } from './b'",
    "import { type C, type D } from './c'",
    "import{e}from'./e.ts'",
    "import './side.css'",
    "export { f } from './f'",
    "export type { G } from './g'",
    "const h = lazy(() => import('./h').then(m => ({ default: m.H })))",
    "type I = import('./i').I",
    "type J = typeof import('./j')",
    "// import k from './k'",
    "/* import l from './l' */",
    "const sample = 'import m from \"./m\"'",
    "const code = `import n from './n'`",
    "const re = /['\"]/g; const ok = '</div>'",
    "const el = <div className=\"x\">текст</div>",
    "const p = require('./p')",
    "const q = new URL('../q.json', import.meta.url)",
    "const r = import.meta.glob('./r/*.json', { eager: true })",
  ].join('\n')
  const found = Object.fromEntries(extractImports(src, 'x.tsx').map(item => [item.spec, item.kind]))
  assert.deepEqual(found, {
    './a': 'static', './b': 'type', './c': 'type', './e.ts': 'static', './side.css': 'static', './f': 'static', './g': 'type',
    './h': 'lazy', './i': 'type', './j': 'type', './p': 'static', '../q.json': 'static', './r/*.json': 'static',
  })
})

test('миграции: объекты и цели берутся из create, alter и drop, а не из format() и комментариев', () => {
  const sql = [
    '-- create table az_comment(id int);',
    'create table if not exists public.aa_nodes(id int);',
    'create or replace function public.academy_action() returns int language sql as $$ select 1 $$;',
    'create index aa_nodes_idx on public.aa_nodes(id);',
    'create policy "read" on public.az_plans for select using (true);',
    "execute format('alter table public.%I enable row level security', t);",
    'alter table public.users add column x int;',
    'drop function if exists public.az_rate_limit(text,int,int);',
  ].join('\n')
  assert.deepEqual(migrationObjects(sql).map(item => item.action + ' ' + item.object), [
    'create table aa_nodes', 'create function academy_action', 'create index on aa_nodes', 'create policy on az_plans',
    'alter table users', 'drop function az_rate_limit',
  ])
})

test('запрещённые связи во временной копии дают ошибку с файлом, правилом и подсказкой', () => {
  const dir = copyTree()
  try {
    write(dir, 'src/screens/BoundaryProbe.tsx', [
      "import { Empty } from './academy/shared'",
      "import { createClient } from '../platform-kit/src/platform/client'",
      "import { resetDemo } from '../lib/mock'",
      "export const probe = [Empty, createClient, resetDemo]",
    ].join('\n'))
    write(dir, 'src/screens/academy/BoundaryProbe.tsx', "import { knowledgeTopics } from '../../lib/knowledge'\nexport const topics = knowledgeTopics\n")
    write(dir, 'src/platform-kit/src/BoundaryProbe.ts', "import { api } from '../../lib/api'\nexport const x = api\n")
    write(dir, 'Azelkhanov-master/src/BoundaryProbe.ts', "import { api } from '../../src/lib/api'\nexport const x = api\n")
    write(dir, 'supabase/functions/api/boundary-probe.ts', "export const probe = (db: any) => db.rpc('az_probe_limit', {})\n")
    write(dir, 'supabase/migrations/20261210000000_og_probe.sql', 'create table public.az_probe(id int);\ncreate table aa_probe(id int);\n')
    write(dir, 'supabase/migrations/20261210000001_az_probe.sql', 'create table public.og_probe(id int);\n')
    // Замороженная ленивая связь (кнопка «Сбросить демо») стала статической.
    const profile = path.join(dir, 'src/screens/Profile.tsx')
    fs.appendFileSync(profile, "\nimport '../lib/mock'\n")
    const scripts = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    scripts.scripts['test:news'] += ' tests/boundary-probe.test.mjs tests/boundary-read-probe.test.mjs'
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(scripts, null, 2))
    write(dir, 'tests/boundary-probe.test.mjs', "import '../src/lib/academy.ts'\n")
    write(dir, 'tests/boundary-read-probe.test.mjs', "import { readFileSync } from 'node:fs'\nfor (const file of ['../src/lib/news-reader.ts', '../src/screens/academy/Learning.tsx']) readFileSync(new URL(file, import.meta.url), 'utf8')\n")

    const result = run(['--root', dir, '--json'])
    assert.equal(result.status, 1)
    const errors = json(result).errors.map(item => [item.rule, item.from || item.file, item.to || item.object, item.stronger || ''].join(' '))
    for (const expected of [
      'import src/screens/BoundaryProbe.tsx src/screens/academy/shared.tsx ',
      'import src/screens/BoundaryProbe.tsx src/platform-kit/src/platform/client.ts ',
      'import src/screens/BoundaryProbe.tsx src/lib/mock.ts ',
      'import src/screens/academy/BoundaryProbe.tsx src/lib/knowledge.ts ',
      'import src/platform-kit/src/BoundaryProbe.ts src/lib/api.ts ',
      'master-standalone Azelkhanov-master/src/BoundaryProbe.ts src/lib/api.ts ',
      'data supabase/functions/api/boundary-probe.ts az_probe_limit ',
      'migration supabase/migrations/20261210000000_og_probe.sql az_probe ',
      'migration supabase/migrations/20261210000000_og_probe.sql aa_probe ',
      'migration supabase/migrations/20261210000001_az_probe.sql og_probe ',
      'import src/screens/Profile.tsx src/lib/mock.ts lazy',
      'test-og tests/boundary-probe.test.mjs src/lib/academy.ts ',
      'test-og tests/boundary-read-probe.test.mjs src/screens/academy/Learning.tsx ',
    ]) assert.ok(errors.includes(expected), `нет ошибки ${expected}\n${errors.join('\n')}`)
    assert.ok(!errors.some(item => item.includes('src/lib/news-reader.ts')), 'чтение файла OG тестом OG не нарушение')

    const text = run(['--root', dir])
    assert.equal(text.status, 1)
    assert.match(text.stdout, /НОВОЕ НАРУШЕНИЕ \[импорт og -> academy\] src\/screens\/BoundaryProbe\.tsx:1 импортирует src\/screens\/academy\/shared\.tsx \(статически\)/)
    assert.match(text.stdout, /Как исправить: OG открывает Academy только через src\/lib\/academy-entry\.ts/)
    assert.match(text.stdout, /\(было лениво, стало статически\)/)
    assert.match(text.stdout, /\[тест OG -> academy\] tests\/boundary-read-probe\.test\.mjs:2 читает src\/screens\/academy\/Learning\.tsx \(путь в строке\)/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('разрешённые двери, ветки isDemo и исчезнувшие записи не роняют проверку', () => {
  const dir = copyTree()
  try {
    write(dir, 'src/screens/BoundaryDoors.tsx', [
      "import { lazy } from 'react'",
      "import { isDemo } from '../lib/api'",
      "import { parseAcademyEntry } from '../lib/academy-entry'",
      "import type { Data } from '../platform-kit/src/platform/contracts'",
      "// import { Empty } from './academy/shared'",
      "const Academy = lazy(() => import('./Academy'))",
      "export const href = isDemo ? '/?demo#/courses' : '/'",
      "export function link() {",
      "  if (isDemo) {",
      "    return '/?demo#/blog'",
      "  }",
      "  return '/'",
      "}",
      "export const all = [Academy, parseAcademyEntry, href] as unknown as Data",
    ].join('\n'))
    // Удалённая связь из базы: проверка подсказывает почистить базу, но не падает.
    const card = path.join(dir, 'src/screens/academy/catalog/CourseCard.tsx')
    const cardSource = fs.readFileSync(card, 'utf8')
    const knowledgeImport = /^import \{courseGuide\} from '\.\.\/\.\.\/\.\.\/lib\/knowledge'\r?\n/m
    assert.match(cardSource, knowledgeImport)
    fs.writeFileSync(card, cardSource.replace(knowledgeImport, ''))
    // Ослабленная связь (статическая стала типовой): не падает, но база должна запомнить новый уровень.
    const weak = "import {matchesCourseLevel,orderedPathwayCourses} from '../../../lib/course-pathways'"
    const scope = path.join(dir, 'src/screens/academy/catalog/Catalog.tsx'), scopeSource = fs.readFileSync(scope, 'utf8')
    assert.ok(scopeSource.includes(weak))
    fs.writeFileSync(scope, scopeSource.replace(weak, weak.replace('import {', 'import type {')))
    const result = run(['--root', dir])
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, / 0 новых нарушений, 0 предупреждений/)
    assert.match(result.stdout, /ушло: import src\/screens\/academy\/catalog\/CourseCard\.tsx src\/lib\/knowledge\.ts/)
    assert.match(result.stdout, /ослабла: import src\/screens\/academy\/catalog\/Catalog\.tsx src\/lib\/course-pathways\.ts \(было статически, стало только типы\)/)
    assert.match(result.stdout, /--prune-baseline/)
    // Храповик: после --prune-baseline возврат к статическому импорту снова падает.
    assert.equal(run(['--root', dir, '--prune-baseline']).status, 0)
    const pruned = readBaseline(path.join(dir, 'scripts/boundaries.baseline.json'))
    assert.equal(pruned.imports.find(item => item.from === 'src/screens/academy/catalog/Catalog.tsx' && item.to === 'src/lib/course-pathways.ts').kind, 'type')
    assert.ok(!pruned.imports.some(item => item.from === 'src/screens/academy/catalog/CourseCard.tsx' && item.to === 'src/lib/knowledge.ts'))
    fs.writeFileSync(scope, scopeSource)
    const restored = run(['--root', dir, '--json'])
    assert.equal(restored.status, 1)
    assert.ok(json(restored).errors.some(item => item.from === 'src/screens/academy/catalog/Catalog.tsx' && item.stronger === 'type'))
    fs.writeFileSync(scope, scopeSource.replace(weak, weak.replace('import {', 'import type {')))

    write(dir, 'src/screens/BoundaryDemo.tsx', "export const Try = () => <a href=\"/?demo#/courses\">Попробовать</a>\n")
    const warned = run(['--root', dir])
    assert.equal(warned.status, 0)
    assert.match(warned.stdout, /ПРЕДУПРЕЖДЕНИЕ \[ссылка \?demo\] src\/screens\/BoundaryDemo\.tsx:1 содержит "\/\?demo#\/courses" вне ветки isDemo/)
    assert.equal(run(['--root', dir, '--strict']).status, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('исключение без объяснения не проходит', () => {
  const dir = copyTree()
  try {
    const file = path.join(dir, 'scripts/boundaries.baseline.json'), baseline = JSON.parse(fs.readFileSync(file, 'utf8'))
    baseline.imports[0].reason = 'TODO: объясни'
    fs.writeFileSync(file, JSON.stringify(baseline, null, 1))
    const result = run(['--root', dir])
    assert.equal(result.status, 1)
    assert.match(result.stdout, /ИСКЛЮЧЕНИЕ БЕЗ ОБЪЯСНЕНИЯ/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('каждая группа test:* относится ровно к одной зоне, агрегаторы не гоняются в test:all дважды', () => {
  const groups = testGroupsOf(pkg.scripts)
  for (const group of groups) assert.ok(testGroupZone(group), `группа ${group} не распределена по зонам в scripts/zones.mjs`)
  const listed = Object.values(TEST_GROUPS).flat()
  assert.equal(new Set(listed).size, listed.length, 'группа указана в двух зонах')
  for (const group of listed) assert.ok(pkg.scripts[group], `в package.json нет ${group}`)
  assert.ok(TEST_GROUPS.og.includes('test:boundaries'))
  for (const group of ['test:academy', 'test:course-freshness', 'test:multiple-assessments', 'test:platform-safety', 'test:meeting-time']) assert.ok(!TEST_GROUPS.og.includes(group))
  for (const name of ['test:og', 'test:platform-kit']) assert.ok(isAggregateCommand(pkg.scripts[name]), name)
  assert.ok(!groups.includes('test:og') && !groups.includes('test:platform-kit'))
})

test('фильтр CI: документы и OG не запускают Academy и мастер, общие файлы запускают всё', () => {
  const flags = files => { const result = classifyChanges(files, { root }); return [result.og, result.academy, result.master, result.platform_kit].map(Number).join('') }
  assert.equal(flags(['docs/STATUS.md']), '1000')
  assert.equal(flags(['src/screens/Home.tsx', 'content/news/x.md']), '1000')
  assert.equal(flags(['Azelkhanov-master/src/App.tsx']), '0010')
  assert.equal(flags(['src/platform-kit/src/App.tsx']), '1011')
  assert.equal(flags(['content/ai-academy/authored/VC-101.json']), '1100')
  assert.equal(flags(['src/ui.tsx']), '1100')
  assert.equal(flags(['supabase/migrations/20261018080000_ai_academy.sql']), '1100')
  assert.equal(flags(['package.json']), '1111')
  assert.equal(flags(['.github/workflows/verify.yml']), '1111')
  const push = decide({ event: 'push' })
  assert.equal(push.full, true)
  assert.equal(skipZones(push, 'push'), '')
  const broken = decide({ event: 'pull_request', base: 'no-such-base-sha', head: 'HEAD', root })
  assert.equal(broken.full, true, 'при ошибке git diff запускается всё')
  // verify пропускает в PR только зоны, которых PR не касается: обязательная проверка не теряет Academy и кит.
  assert.equal(skipZones(classifyChanges(['src/screens/Home.tsx'], { root }), 'pull_request'), 'academy,platform-kit')
  assert.equal(skipZones(classifyChanges(['src/PlatformSpace.tsx'], { root }), 'pull_request'), 'academy')
  assert.equal(skipZones(classifyChanges(['src/screens/academy/catalog/Catalog.tsx'], { root }), 'pull_request'), 'platform-kit')
  assert.equal(skipZones(classifyChanges(['src/lib/api.ts'], { root }), 'pull_request'), '')
})
