// Какие задачи CI нужны для PR: флаги og, academy, master и platform_kit по изменённым файлам.
// В PR сравнивает базу и голову ветки; при push в main, по расписанию, вручную или при любой ошибке включает всё.
//   node scripts/ci-changes.mjs --base origin/main [--head HEAD]   локально: что запустит CI
//   node scripts/ci-changes.mjs --files src/App.tsx docs/x.md       проверить классификацию списка
// В GitHub Actions пишет флаги в $GITHUB_OUTPUT и таблицу в $GITHUB_STEP_SUMMARY.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { buildGraph } from './check-boundaries.mjs'
import { CI_GLOBAL, CI_MASTER, TEST_GROUPS, zoneOf } from './zones.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PATH_REF = /(?:\.\.?\/)*((?:src|content|scripts|public|supabase|server|tests|docs)\/[\w@.\-/]*)/g

/**
 * Файлы, изменение которых может сломать тесты зоны: сама зона, тесты её групп,
 * их прямые импорты, файлы, которые прямо импортируют код зоны, и пути, которые тесты зоны читают по строке.
 * Транзитивное замыкание не берём: через ядро OG оно охватывает всё приложение. Глубокие поломки ловят
 * tsc по всему src в задаче verify и полный прогон на main и по расписанию.
 */
export function zoneSurface(zone, { root = ROOT, graph = buildGraph(root) } = {}) {
  const fileZone = zone === 'platform-kit' ? 'master' : zone
  const scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {}
  const tests = new Set()
  for (const group of TEST_GROUPS[zone] || []) for (const arg of String(scripts[group] || '').split(/\s+/)) if (/\.(mjs|js|cjs|ts)$/.test(arg)) tests.add(arg.replace(/^\.\//, ''))
  const inZone = file => zoneOf(file.replace(/\/$/, '/x')) === fileZone && !file.startsWith('Azelkhanov-master/')
  const seeds = new Set([...graph.files.filter(inZone), ...tests])
  const files = new Set(seeds), prefixes = new Set()
  for (const edge of graph.edges) {
    if (edge.from.startsWith('Azelkhanov-master/') || edge.to.startsWith('Azelkhanov-master/')) continue
    if (seeds.has(edge.from)) edge.to.endsWith('/') ? prefixes.add(edge.to) : files.add(edge.to)
    if (inZone(edge.to)) files.add(edge.from)
  }
  for (const test of tests) {
    let src = ''
    try { src = fs.readFileSync(path.join(root, test), 'utf8') } catch { continue }
    for (const m of src.matchAll(PATH_REF)) {
      const ref = m[1].replace(/[.]+$/, '')
      if (ref.endsWith('/') || !path.extname(ref)) prefixes.add(ref.endsWith('/') ? ref : ref + '/')
      else files.add(ref)
    }
  }
  return { files, prefixes: [...prefixes].filter(prefix => prefix.split('/').filter(Boolean).length > 1) }
}

const graphs = new Map()
const hits = (surface, file) => surface.files.has(file) || surface.prefixes.some(prefix => file.startsWith(prefix))

/** Флаги задач CI для списка изменённых файлов. */
export function classifyChanges(changed, { root = ROOT } = {}) {
  const files = [...new Set(changed.map(file => file.trim().replaceAll('\\', '/')).filter(Boolean))]
  const reasons = { og: [], academy: [], master: [], platform_kit: [], global: [] }
  const global = files.filter(file => CI_GLOBAL.some(re => re.test(file)))
  reasons.global = global
  if (!graphs.has(root)) graphs.set(root, buildGraph(root))
  const graph = graphs.get(root)
  const academy = zoneSurface('academy', { root, graph }), kit = zoneSurface('platform-kit', { root, graph })
  for (const file of files) {
    if (!file.startsWith('Azelkhanov-master/')) reasons.og.push(file)
    if (CI_MASTER.some(re => re.test(file))) reasons.master.push(file)
    if (zoneOf(file) === 'academy' || hits(academy, file)) reasons.academy.push(file)
    if ((zoneOf(file) === 'master' && !file.startsWith('Azelkhanov-master/')) || hits(kit, file)) reasons.platform_kit.push(file)
  }
  const flag = name => global.length > 0 || reasons[name].length > 0
  return { og: flag('og'), academy: flag('academy'), master: flag('master'), platform_kit: flag('platform_kit'), reasons, files }
}

const all = reason => ({ og: true, academy: true, master: true, platform_kit: true, full: true, reason })

/** Флаги для события CI; любая неясность включает полный прогон. */
export function decide({ event, base, head, files, root = ROOT }) {
  if (files) return { ...classifyChanges(files, { root }), full: false, reason: 'список файлов' }
  if (event && event !== 'pull_request') return all(`событие ${event}: полный прогон`)
  if (!base || !head) return all('нет базы или головы PR: полный прогон')
  const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', `${base}...${head}`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (diff.status !== 0) return all('git diff не сработал: полный прогон. ' + String(diff.stderr || diff.error || '').trim().slice(0, 300))
  const list = diff.stdout.split('\n').filter(Boolean)
  if (!list.length) return all('пустой список изменений: полный прогон')
  return { ...classifyChanges(list, { root }), full: false, reason: `изменено файлов: ${list.length}` }
}

/**
 * Какие зоны test:all может пропустить в PR: только те, чьих файлов и прямых связей PR не касается.
 * Если PR касается Academy, её группы идут и в verify, а не только в задаче AI Academy: пока обязательна
 * verify, а не Required checks, поломка Academy блокирует слияние, как до разделения, и проверяется на Windows.
 */
export function skipZones(result, event) {
  if (result.full || event !== 'pull_request') return ''
  return [...(result.academy ? [] : ['academy']), ...(result.platform_kit ? [] : ['platform-kit'])].join(',')
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const args = process.argv.slice(2), value = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined }
  const filesFlag = args.indexOf('--files')
  const event = process.env.GITHUB_EVENT_NAME || (value('--base') || filesFlag >= 0 ? 'pull_request' : undefined)
  let result
  try {
    result = decide({ event, base: value('--base') || process.env.CI_BASE_SHA, head: value('--head') || process.env.CI_HEAD_SHA || (value('--base') ? 'HEAD' : undefined), files: filesFlag >= 0 ? args.slice(filesFlag + 1) : undefined })
  } catch (error) {
    result = all('ошибка классификации: полный прогон. ' + error.message)
  }
  const outputs = { og: result.og, academy: result.academy, master: result.master, platform_kit: result.platform_kit, skip_zones: skipZones(result, event) }
  const lines = Object.entries(outputs).map(([key, val]) => `${key}=${val}`)
  console.log(`ci-changes: ${result.reason}`)
  for (const line of lines) console.log('  ' + line)
  if (result.reasons) for (const [key, list] of Object.entries(result.reasons)) if (list.length) console.log(`  ${key}: ${list.slice(0, 8).join(', ')}${list.length > 8 ? ` и ещё ${list.length - 8}` : ''}`)
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, lines.join('\n') + '\n')
  if (process.env.GITHUB_STEP_SUMMARY) {
    const table = ['| Задача | Запуск | Почему |', '| --- | --- | --- |']
    for (const key of ['og', 'academy', 'master', 'platform_kit']) table.push(`| ${key} | ${outputs[key] ? 'да' : 'нет'} | ${result.full ? result.reason : (result.reasons.global.length ? 'общие файлы: ' + result.reasons.global.slice(0, 3).join(', ') : (result.reasons[key].slice(0, 3).join(', ') || 'нет изменений зоны'))} |`)
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Зоны изменений\n\n${result.reason}. Пропуск групп в test:all: ${outputs.skip_zones || 'нет'}.\n\n${table.join('\n')}\n`)
  }
}
