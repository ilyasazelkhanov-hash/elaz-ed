// Проверка границ зон OG, Academy, мастера, демо и shared без зависимостей.
// Зоны и правила: scripts/zones.mjs. Описание: docs/architecture/ZONES.md.
// Существующие нарушения заморожены в scripts/boundaries.baseline.json и могут только убывать.
//
//   node scripts/check-boundaries.mjs                  проверка (код 1 при новых нарушениях)
//   node scripts/check-boundaries.mjs --prune-baseline убрать из базы исчезнувшие записи и записать ослабевшие связи
//   node scripts/check-boundaries.mjs --update-baseline убрать исчезнувшие и добавить новые с reason "TODO"
//   node scripts/check-boundaries.mjs --zone <путь>... показать зону файла
//   --root <папка> --baseline <файл> --json --strict (предупреждения ?demo становятся ошибками)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ZONES, ALLOW, DOORS, HINTS, TEST_GROUPS, zoneOf } from './zones.mjs'

const SCRIPT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCAN_DIRS = ['src', 'supabase/functions', 'server', 'scripts', 'tests', 'Azelkhanov-master']
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'test-results', '.temp', '.vercel', 'coverage'])
const CODE = /\.(tsx?|mts|cts|jsx?|mjs|cjs|css)$/
const RESOLVE_EXTS = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css']
const RANK = { type: 0, lazy: 1, static: 2 }
const KIND_TEXT = { type: 'только типы', lazy: 'лениво', static: 'статически' }
const TODO = /^\s*TODO/i

// ---------- Разбор исходника ----------

const REGEX_PREV = new Set('(,=:[!&|?{};+-*%<>~^'.split(''))
const REGEX_WORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof'])

/**
 * Делит исходник на маски одной длины (переносы строк сохраняются, номера строк совпадают):
 * imports: без комментариев и без текста шаблонных строк, обычные строки целы (там спецификаторы импорта);
 * code: без комментариев и без содержимого любых литералов, чтобы искать идентификаторы вроде isDemo.
 * literals: строковые литералы с позициями.
 */
export function lex(src) {
  const n = src.length
  const imports = src.split(''), code = src.split(''), literals = []
  const blank = (masks, a, b) => { for (const mask of masks) for (let k = a; k < b && k < n; k++) if (mask[k] !== '\n') mask[k] = ' ' }
  const braces = []
  const template = start => {
    let j = start
    while (j < n) {
      if (src[j] === '\\') { j += 2; continue }
      if (src[j] === '`' || (src[j] === '$' && src[j + 1] === '{')) {
        blank([imports, code], start, j)
        literals.push({ start, end: j, value: src.slice(start, j), template: true })
        return src[j] === '`' ? { pos: j + 1, open: false } : { pos: j + 2, open: true }
      }
      j++
    }
    blank([imports, code], start, n)
    return { pos: n, open: false }
  }
  let i = 0, last = '', word = ''
  while (i < n) {
    const c = src[i], d = src[i + 1]
    if (c === '/' && d === '/') { let e = src.indexOf('\n', i); if (e < 0) e = n; blank([imports, code], i, e); i = e; continue }
    if (c === '/' && d === '*') { let e = src.indexOf('*/', i + 2); e = e < 0 ? n : e + 2; blank([imports, code], i, e); i = e; continue }
    if (c === '"' || c === "'") {
      let j = i + 1
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1
      blank([code], i + 1, j)
      literals.push({ start: i + 1, end: j, value: src.slice(i + 1, j) })
      i = j + 1; last = c; word = ''; continue
    }
    if (c === '`') { const r = template(i + 1); if (r.open) braces.push('tpl'); i = r.pos; last = '`'; word = ''; continue }
    if (c === '{') { braces.push('code'); i++; last = c; word = ''; continue }
    if (c === '}') {
      if (braces.pop() === 'tpl') { const r = template(i + 1); if (r.open) braces.push('tpl'); i = r.pos; last = '`'; word = ''; continue }
      i++; last = c; word = ''; continue
    }
    if (c === '/') {
      // JSX: </tag> и /> не начинают регулярное выражение.
      const regex = src[i - 1] !== '<' && d !== '>' && (last === '' || REGEX_PREV.has(last) || (last === 'w' && REGEX_WORDS.has(word)))
      if (regex) {
        let j = i + 1, cls = false
        while (j < n && src[j] !== '\n') {
          if (src[j] === '\\') { j += 2; continue }
          if (cls) { if (src[j] === ']') cls = false } else if (src[j] === '[') cls = true; else if (src[j] === '/') break
          j++
        }
        if (src[j] === '/') { blank([code], i + 1, j); j++; while (/[a-z]/i.test(src[j] || '')) j++; i = j; last = 'r'; word = ''; continue }
      }
      i++; last = c; word = ''; continue
    }
    if (/[\w$]/.test(c)) { let j = i + 1; while (j < n && /[\w$]/.test(src[j])) j++; word = src.slice(i, j); last = 'w'; i = j; continue }
    if (!/\s/.test(c)) { last = c; word = '' }
    i++
  }
  return { imports: imports.join(''), code: code.join(''), literals }
}

const lineAt = (text, index) => { let line = 1; for (let k = 0; k < index; k++) if (text.charCodeAt(k) === 10) line++; return line }

const IMPORT_PATTERNS = [
  // import X from 'x', import type {A} from 'x', import {type A} from 'x'
  { re: /(?<![\w$.])import(?=[\s{*])\s*(type\s+)?([\w$*{}\s,]*?)\s*from\s*(['"])([^'"\n]+)\3/g, spec: 4, kind: m => m[1] || allTypeSpecifiers(m[2]) ? 'type' : 'static' },
  { re: /(?<![\w$.])import\s*(['"])([^'"\n]+)\1/g, spec: 2, kind: () => 'static' },
  { re: /(?<![\w$.])export(?=[\s{*])\s*(type\s+)?(\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"\n]+)\3/g, spec: 4, kind: m => m[1] || allTypeSpecifiers(m[2]) ? 'type' : 'static' },
  // import('x').then(...) работает во время выполнения; import('x').Type и typeof import('x') это типы.
  { re: /(typeof\s+)?(?<![\w$.])import\s*\(\s*(['"])([^'"\n]+)\2\s*(?:,[^)]*)?\)(?:\s*\.\s*([\w$]+))?/g, spec: 3, kind: m => m[1] || (m[4] && !['then', 'catch', 'finally'].includes(m[4])) ? 'type' : 'lazy' },
  { re: /(?<![\w$.])require\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g, spec: 2, kind: () => 'static' },
  { re: /new\s+URL\(\s*(['"])(\.{1,2}\/[^'"\n]+)\1\s*,\s*import\.meta\.url\s*\)/g, spec: 2, kind: () => 'static', via: 'new URL' },
]

function allTypeSpecifiers(clause) {
  const inner = /^\{([\s\S]*)\}$/.exec(String(clause).trim())
  if (!inner) return false
  const parts = inner[1].split(',').map(part => part.trim()).filter(Boolean)
  return parts.length > 0 && parts.every(part => /^type\s/.test(part))
}

/** Все импорты файла: спецификатор, вид связи и строка. */
export function extractImports(src, file = '') {
  const out = []
  if (/\.css$/.test(file)) {
    for (const m of src.replace(/\/\*[\s\S]*?\*\//g, s => s.replace(/[^\n]/g, ' ')).matchAll(/@import\s+(?:url\(\s*)?(['"])([^'"]+)\1/g)) out.push({ spec: m[2], kind: 'static', line: lineAt(src, m.index) })
    return out
  }
  const { imports, literals } = lex(src)
  // Код внутри строковых литералов (примеры, моки ответов) не является импортом файла.
  const inLiteral = pos => { let lo = 0, hi = literals.length - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (literals[mid].end < pos) lo = mid + 1; else if (literals[mid].start > pos) hi = mid - 1; else return true } return false }
  for (const pattern of IMPORT_PATTERNS) for (const m of imports.matchAll(pattern.re)) if (!inLiteral(m.index + m[0].search(/\S/))) out.push({ spec: m[pattern.spec], kind: pattern.kind(m), line: lineAt(imports, m.index), ...(pattern.via ? { via: pattern.via } : {}) })
  for (const m of imports.matchAll(/import\.meta\.glob\s*(?:<[^>]*>)?\s*\(\s*(\[[^\]]*\]|(['"])[^'"\n]*\2)\s*(,\s*\{[^}]*\})?/g)) {
    const eager = /eager\s*:\s*true/.test(m[3] || '')
    for (const p of m[1].matchAll(/(['"])([^'"\n]+)\1/g)) out.push({ spec: p[2], kind: eager ? 'static' : 'lazy', line: lineAt(imports, m.index), glob: true })
  }
  return out
}

const PATH_LITERAL = /^\.{1,2}\/[\w@.\-/]+$/

/** Относительные пути в обычных строках: тесты читают файлы так, например readFileSync(new URL(path, import.meta.url)). */
export function extractPathReads(src) {
  return lex(src).literals.filter(item => !item.template && PATH_LITERAL.test(item.value)).map(item => ({ spec: item.value, line: lineAt(src, item.start) }))
}

// ---------- Файлы и граф ----------

const rel = (root, file) => path.relative(root, file).replaceAll('\\', '/')

export function collectFiles(root) {
  const files = []
  const walk = dir => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (CODE.test(entry.name)) files.push(full)
    }
  }
  for (const dir of SCAN_DIRS) walk(path.join(root, dir))
  return files.sort()
}

const isFile = file => { try { return fs.statSync(file).isFile() } catch { return false } }

function resolveSpec(root, fromFile, spec) {
  const clean = spec.split(/[?#]/)[0]
  if (!/^\.{1,2}(\/|$)/.test(clean)) return null
  const base = path.resolve(path.dirname(fromFile), clean)
  const candidates = [base, ...RESOLVE_EXTS.map(ext => base + ext), ...RESOLVE_EXTS.map(ext => path.join(base, 'index' + ext))]
  if (/\.js$/.test(base)) candidates.push(base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'))
  const hit = candidates.find(isFile)
  return hit ? rel(root, hit) : null
}

/**
 * Рёбра импорта между файлами репозитория (только относительные пути, пакеты не учитываются).
 * reads: чтения файлов тестами по строке пути, которые не являются импортом. Они нужны только правилу «тест OG».
 */
export function buildGraph(root = SCRIPT_ROOT) {
  const files = collectFiles(root), edges = [], reads = []
  for (const file of files) {
    const from = rel(root, file)
    let src
    try { src = fs.readFileSync(file, 'utf8') } catch { continue }
    const own = new Set()
    for (const item of extractImports(src, file)) {
      let to
      if (item.glob) {
        const prefix = item.spec.split('*')[0]
        if (!/^\.{1,2}\//.test(prefix)) continue
        to = rel(root, path.resolve(path.dirname(file), prefix)) + '/'
      } else to = resolveSpec(root, file, item.spec)
      if (to && to !== from) { own.add(to); edges.push({ from, to, kind: item.kind, line: item.line, ...(item.via ? { via: item.via } : {}) }) }
    }
    if (!from.startsWith('tests/') || /\.css$/.test(from)) continue
    for (const item of extractPathReads(src)) {
      const target = path.resolve(path.dirname(file), item.spec)
      let stat
      try { stat = fs.statSync(target) } catch { continue }
      const to = rel(root, target) + (stat.isDirectory() ? '/' : '')
      if (to !== from && !own.has(to)) { own.add(to); reads.push({ from, to, kind: 'static', line: item.line, via: 'путь в строке' }) }
    }
  }
  return { files: files.map(file => rel(root, file)), edges, reads }
}

// Сводит несколько импортов одной пары в одно ребро с самым сильным видом связи.
function mergeEdges(edges) {
  const map = new Map()
  for (const edge of edges) {
    const key = edge.from + ' -> ' + edge.to, prev = map.get(key)
    if (!prev || RANK[edge.kind] > RANK[prev.kind]) map.set(key, { ...edge })
  }
  return [...map.values()]
}

// ---------- Правила ----------

function testRunners(root) {
  // Какие группы test:* запускают файл: тесты OG не должны тянуть код Academy и мастера.
  let scripts = {}
  try { scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {} } catch {}
  const runners = new Map()
  for (const [zone, groups] of Object.entries(TEST_GROUPS)) for (const group of groups) {
    for (const arg of String(scripts[group] || '').split(/\s+/)) if (/\.(mjs|js|cjs|ts)$/.test(arg)) {
      const file = arg.replaceAll('\\', '/').replace(/^\.\//, '')
      if (!runners.has(file)) runners.set(file, new Set())
      runners.get(file).add(zone)
    }
  }
  return runners
}

function doorFor(edge, fz) {
  return DOORS.find(door => (door.from === fz || door.from === edge.from) && door.to === edge.to
    && (!door.lazy || edge.kind !== 'static') && (!door.typeOnly || edge.kind === 'type'))
}

function importRules(root, graph) {
  const runners = testRunners(root), out = []
  for (const edge of mergeEdges([...graph.edges, ...(graph.reads || [])])) {
    const fz = zoneOf(edge.from), tz = zoneOf(edge.to.replace(/\/$/, '/x'))
    if (edge.from.startsWith('Azelkhanov-master/')) {
      // Переносимый мастер самодостаточен: никаких путей за пределы своей папки.
      if (!edge.to.startsWith('Azelkhanov-master/')) out.push({ rule: 'master-standalone', ...edge, fz, tz })
      continue
    }
    if (edge.from.startsWith('tests/')) {
      // Тест группы OG не должен зависеть от Academy и мастера: иначе test:og не самостоятелен.
      const zones = runners.get(edge.from)
      if (zones?.has('og') && (tz === 'academy' || tz === 'master')) out.push({ rule: 'test-og', ...edge, fz: 'og', tz })
      continue
    }
    if (fz === 'outside' || tz === 'outside' || fz === tz) continue
    if (ALLOW[fz]?.includes(tz) || doorFor(edge, fz)) continue
    out.push({ rule: 'import', ...edge, fz, tz })
  }
  return out
}

const dataOwner = name => /^az_/.test(name) ? 'master' : /^(aa|academy)_/.test(name) ? 'academy' : 'og'

function dataRules(root, graph) {
  // Код зоны вызывает RPC и таблицы чужой схемы: az_* принадлежит мастеру, aa_* и academy_* Academy.
  const out = []
  for (const from of graph.files) {
    if (from.startsWith('tests/') || from.startsWith('Azelkhanov-master/') || /\.css$/.test(from)) continue
    const fz = zoneOf(from)
    if (fz === 'outside') continue
    const src = fs.readFileSync(path.join(root, from), 'utf8'), { imports } = lex(src), seen = new Set()
    for (const m of imports.matchAll(/\.(rpc|from)\(\s*(['"])((?:az|aa|academy)_[A-Za-z0-9_]+)\2/g)) {
      const object = m[3], owner = dataOwner(object)
      if (owner === fz || seen.has(object)) continue
      seen.add(object)
      out.push({ rule: 'data', file: from, object, owner, fz, line: lineAt(imports, m.index) })
    }
  }
  return out
}

/** Объекты, которые миграция создаёт или меняет, с зоной-владельцем по префиксу имени. */
export function migrationObjects(sql) {
  const text = sql.replace(/\/\*[\s\S]*?\*\//g, s => s.replace(/[^\n]/g, ' ')).replace(/--[^\n]*/g, s => ' '.repeat(s.length))
  const out = [], name = '(?:public\\.)?"?([A-Za-z_][\\w]*)"?'
  const add = (action, object, index, end) => {
    // public.%I в format() и схемы вроде extensions.x это не имя объекта public.
    if (text[end] === '.' || text[end] === '%') return
    out.push({ action, object: object.toLowerCase(), line: lineAt(text, index) })
  }
  for (const m of text.matchAll(new RegExp(`\\bcreate\\s+(?:or\\s+replace\\s+)?(?:temp(?:orary)?\\s+)?(?:unlogged\\s+)?(table|view|materialized\\s+view|function|procedure|type|sequence|domain)\\s+(?:if\\s+not\\s+exists\\s+)?(?!extensions\\.)${name}`, 'gi'))) add('create ' + m[1].toLowerCase().replace(/\s+/g, ' '), m[2], m.index, m.index + m[0].length)
  for (const m of text.matchAll(new RegExp(`\\bcreate\\s+(?:unique\\s+)?index\\s+(?:concurrently\\s+)?(?:if\\s+not\\s+exists\\s+)?(?:"?[A-Za-z_]\\w*"?\\s+)?on\\s+(?:only\\s+)?${name}`, 'gi'))) add('create index on', m[1], m.index, m.index + m[0].length)
  for (const m of text.matchAll(new RegExp(`\\bcreate\\s+(?:or\\s+replace\\s+)?(?:constraint\\s+)?trigger\\s+"?[A-Za-z_]\\w*"?[^;]{0,300}?\\bon\\s+${name}`, 'gi'))) add('create trigger on', m[1], m.index, m.index + m[0].length)
  for (const m of text.matchAll(new RegExp(`\\bcreate\\s+policy\\s+(?:"[^"]+"|[A-Za-z_]\\w*)\\s+on\\s+${name}`, 'gi'))) add('create policy on', m[1], m.index, m.index + m[0].length)
  for (const m of text.matchAll(new RegExp(`\\b(alter|drop)\\s+(table|view|materialized\\s+view|function|procedure|type|sequence|domain)\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${name}`, 'gi'))) add(m[1].toLowerCase() + ' ' + m[2].toLowerCase().replace(/\s+/g, ' '), m[3], m.index, m.index + m[0].length)
  for (const m of text.matchAll(new RegExp(`\\bdrop\\s+(trigger|policy)\\s+(?:if\\s+exists\\s+)?(?:"[^"]+"|[A-Za-z_]\\w*)\\s+on\\s+${name}`, 'gi'))) add('drop ' + m[1].toLowerCase() + ' on', m[2], m.index, m.index + m[0].length)
  return out
}

export const migrationOwner = file => /_az_/.test(path.basename(file)) ? 'master' : /academy/.test(path.basename(file)) ? 'academy' : 'og'

function migrationRules(root) {
  const dir = path.join(root, 'supabase/migrations'), out = []
  let names = []
  try { names = fs.readdirSync(dir).filter(name => name.endsWith('.sql')).sort() } catch { return out }
  for (const name of names) {
    const file = 'supabase/migrations/' + name, owner = migrationOwner(file), seen = new Set()
    for (const item of migrationObjects(fs.readFileSync(path.join(dir, name), 'utf8'))) {
      const objectOwner = dataOwner(item.object)
      // Миграция OG может создавать свои объекты без префикса; мастер и Academy только со своим префиксом.
      if (objectOwner === owner || seen.has(item.object)) continue
      seen.add(item.object)
      out.push({ rule: 'migration', file, object: item.object, action: item.action, owner, objectOwner, line: item.line })
    }
  }
  return out
}

const DEMO_LINK = /[?&]demo(?=$|[=&#$\s"'<])/
const DEMO_URL = /[^\s"'<>`]*[?&]demo(?=$|[=&#$\s"'<])[^\s"'<>`]*/g

function demoGuarded(code, pos) {
  const lineStart = code.lastIndexOf('\n', pos - 1) + 1, lineEnd = code.indexOf('\n', pos)
  if (/\bisDemo\b/.test(code.slice(lineStart, lineEnd < 0 ? code.length : lineEnd))) return true
  // Начало текущего выражения до ближайшей ; { } на том же уровне вложенности: многострочный тернарный isDemo ? ... : ...
  let depth = 0
  for (let k = pos - 1, opened = 0; k >= 0; k--) {
    const ch = code[k]
    if (ch === ')' || ch === ']' || ch === '}') { depth++; continue }
    if (ch === '(' || ch === '[' || ch === '{') {
      if (depth) { depth--; continue }
      const before = code.slice(Math.max(0, k - 200), k + 1), after = code.slice(k + 1, k + 60)
      if (ch === '{' && (/\bif\s*\(\s*[^()]*\bisDemo\b[^()]*\)\s*\{$/.test(before) || /^\s*isDemo\s*(&&|\?)/.test(after))) return true
      if (ch === '{' && ++opened >= 8) return false
      continue
    }
    if (!depth && ch === ';') return /\bisDemo\b/.test(code.slice(k, pos))
  }
  return false
}

function demoRules(root, graph) {
  // Ссылки ?demo в production-коде OG и Academy: только внутри веток isDemo.
  const out = []
  for (const from of graph.files) {
    const fz = zoneOf(from)
    if (!['og', 'academy', 'shared'].includes(fz) || /\.css$/.test(from)) continue
    if (!(from.startsWith('src/') || from.startsWith('supabase/functions/') || /^scripts\/[^/]*-prerender\.mjs$/.test(from))) continue
    const src = fs.readFileSync(path.join(root, from), 'utf8'), { code, literals } = lex(src), seen = new Set()
    const hits = literals.filter(item => DEMO_LINK.test(item.value)).flatMap(item => [...item.value.matchAll(DEMO_URL)].map(m => ({ text: m[0], pos: item.start + m.index })))
    for (const m of src.matchAll(/searchParams\.(?:set|append)\(\s*(['"])demo\1/g)) hits.push({ text: m[0], pos: m.index })
    for (const hit of hits) {
      const text = hit.text.slice(0, 120)
      if (seen.has(text) || demoGuarded(code, hit.pos)) continue
      seen.add(text)
      out.push({ rule: 'demo-link', file: from, text, fz, line: lineAt(src, hit.pos) })
    }
  }
  return out
}

// ---------- База и сравнение ----------

const keyOf = item => item.rule === 'migration' || item.rule === 'data' ? `${item.rule}|${item.file}|${item.object}`
  : item.rule === 'demo-link' ? `${item.rule}|${item.file}|${item.text}`
    : `${item.rule}|${item.from}|${item.to}`

const SECTIONS = { import: 'imports', 'test-og': 'imports', 'master-standalone': 'imports', data: 'data', migration: 'migrations', 'demo-link': 'demoLinks' }

export function readBaseline(file) {
  if (!fs.existsSync(file)) return { imports: [], data: [], migrations: [], demoLinks: [] }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  return { imports: raw.imports || [], data: raw.data || [], migrations: raw.migrations || [], demoLinks: raw.demoLinks || [], about: raw.about }
}

function baselineEntries(baseline) {
  return [
    ...(baseline.imports || []).map(item => ({ ...item, rule: item.rule || 'import' })),
    ...(baseline.data || []).map(item => ({ ...item, rule: 'data' })),
    ...(baseline.migrations || []).map(item => ({ ...item, rule: 'migration' })),
    ...(baseline.demoLinks || []).map(item => ({ ...item, rule: 'demo-link' })),
  ]
}

/** Полная проверка: найденные нарушения, сравнение с базой, ошибки и предупреждения. */
export function checkBoundaries({ root = SCRIPT_ROOT, baselineFile, strict = false } = {}) {
  const graph = buildGraph(root)
  const found = [...importRules(root, graph), ...dataRules(root, graph), ...migrationRules(root), ...demoRules(root, graph)]
  const file = baselineFile || path.join(root, 'scripts/boundaries.baseline.json')
  const baseline = readBaseline(file), known = new Map(baselineEntries(baseline).map(item => [keyOf(item), item]))
  const fresh = [], frozen = [], weaker = [], problems = []
  for (const item of found) {
    const base = known.get(keyOf(item))
    if (!base) fresh.push(item)
    else if (item.kind && base.kind && RANK[item.kind] > RANK[base.kind]) fresh.push({ ...item, stronger: base.kind })
    else {
      frozen.push(item)
      // Связь ослабла (статическая стала ленивой или типовой): база должна запомнить новый уровень, иначе возврат не поймать.
      if (item.kind && base.kind && RANK[item.kind] < RANK[base.kind]) weaker.push({ ...item, was: base.kind })
    }
  }
  const foundKeys = new Set(found.map(keyOf))
  const gone = [...known.values()].filter(item => !foundKeys.has(keyOf(item)))
  for (const item of known.values()) if (typeof item.reason !== 'string' || !item.reason.trim() || TODO.test(item.reason)) problems.push(item)
  const errors = fresh.filter(item => item.rule !== 'demo-link' || strict)
  const warnings = fresh.filter(item => item.rule === 'demo-link' && !strict)
  return { files: graph.files.length, edges: graph.edges.length, found, fresh, frozen, weaker, gone, problems, errors, warnings, baselineFile: file, baseline }
}

// ---------- Вывод ----------

const RULE_TEXT = {
  import: item => `импорт ${item.fz} -> ${item.tz}`,
  'test-og': item => `тест OG -> ${item.tz}`,
  'master-standalone': () => 'мастер самодостаточен',
  data: item => `данные ${item.fz} -> ${item.owner}`,
  migration: item => `миграция ${item.owner} -> ${item.objectOwner}`,
  'demo-link': () => 'ссылка ?demo',
}

function describe(item) {
  const head = `[${RULE_TEXT[item.rule](item)}]`
  if (item.rule === 'import' || item.rule === 'test-og' || item.rule === 'master-standalone') {
    if (item.via === 'путь в строке') return `${head} ${item.from}:${item.line} читает ${item.to} (путь в строке)`
    const how = item.stronger ? ` (было ${KIND_TEXT[item.stronger]}, стало ${KIND_TEXT[item.kind]})` : ` (${KIND_TEXT[item.kind]}${item.via ? ', через ' + item.via : ''})`
    return `${head} ${item.from}:${item.line} импортирует ${item.to}${how}`
  }
  if (item.rule === 'data') return `${head} ${item.file}:${item.line} обращается к ${item.object}`
  if (item.rule === 'migration') return `${head} ${item.file}:${item.line} ${item.action} ${item.object}`
  return `${head} ${item.file}:${item.line} содержит "${item.text}" вне ветки isDemo`
}

function hint(item) {
  if (item.stronger) return 'Связь стала сильнее замороженной. Верни ленивый import() или import type, либо обоснуй новое ребро.'
  if (item.rule === 'import') return HINTS[`${item.fz}->${item.tz}`] || 'Это направление запрещено матрицей зон.'
  if (item.rule === 'test-og') return 'Тесты групп OG (test:og) не зависят от Academy и мастера. Перенеси тест в группу своей зоны (TEST_GROUPS в scripts/zones.mjs) или проверяй только код OG.'
  if (item.rule === 'master-standalone') return 'Azelkhanov-master собирается отдельно. Скопируй нужный код внутрь Azelkhanov-master.'
  if (item.rule === 'data') return item.owner === 'master'
    ? 'Объекты az_* принадлежат мастеру (SEPARATION-2). OG держит свою функцию или таблицу с префиксом og_ в миграции OG.'
    : 'Объекты aa_* и academy_* принадлежат Academy. OG получает данные Academy через её API или через черновики, а не прямым запросом.'
  if (item.rule === 'migration') return item.owner === 'og'
    ? `Объект ${item.object} принадлежит зоне ${item.objectOwner}: создавай его в миграции с ${item.objectOwner === 'master' ? '_az_' : 'academy'} в имени файла.`
    : `Миграция зоны ${item.owner} создаёт объекты только со своим префиксом (${item.owner === 'master' ? 'az_' : 'aa_ или academy_'}).`
  return 'Ссылки на демо в production-интерфейсе показывай только при isDemo, иначе платный пользователь уходит в демо-режим. Если проверка ошиблась (ветка isDemo не распознана), добавь запись в базу с объяснением.'
}

function zoneSummary(found) {
  const counts = {}
  for (const item of found) { const key = RULE_TEXT[item.rule](item); counts[key] = (counts[key] || 0) + 1 }
  return Object.entries(counts).sort().map(([key, count]) => `${key}: ${count}`).join('; ')
}

function report(result) {
  const lines = [], shortBase = path.relative(process.cwd(), result.baselineFile).replaceAll('\\', '/') || result.baselineFile
  for (const item of result.errors) {
    lines.push('НОВОЕ НАРУШЕНИЕ ' + describe(item))
    lines.push('  Как исправить: ' + hint(item))
  }
  for (const item of result.warnings) {
    lines.push('ПРЕДУПРЕЖДЕНИЕ ' + describe(item))
    lines.push('  Как исправить: ' + hint(item))
  }
  if (result.errors.length || result.warnings.length) lines.push(`  Если связь действительно нужна: node scripts/check-boundaries.mjs --update-baseline, затем замени reason "TODO" в ${shortBase} на объяснение и сошлись на решение владельца.`)
  for (const item of result.problems) lines.push(`ИСКЛЮЧЕНИЕ БЕЗ ОБЪЯСНЕНИЯ ${keyOf(item).replaceAll('|', ' ')}: впиши в поле reason в ${shortBase}, почему это допустимо.`)
  if (result.gone.length) {
    lines.push(`Исчезло замороженных записей: ${result.gone.length}. Хорошая новость: удали их из базы командой node scripts/check-boundaries.mjs --prune-baseline.`)
    for (const item of result.gone) lines.push('  ушло: ' + keyOf(item).replaceAll('|', ' '))
  }
  if (result.weaker.length) {
    lines.push(`Ослабло замороженных связей: ${result.weaker.length}. Запиши новый уровень командой node scripts/check-boundaries.mjs --prune-baseline, чтобы возврат к прежнему уровню снова падал.`)
    for (const item of result.weaker) lines.push(`  ослабла: ${keyOf(item).replaceAll('|', ' ')} (было ${KIND_TEXT[item.was]}, стало ${KIND_TEXT[item.kind]})`)
  }
  if (result.frozen.length) lines.push(`Заморожено (известный долг, смотри reason в базе): ${zoneSummary(result.frozen)}.`)
  lines.push(`check-boundaries: ${result.files} файлов, ${result.edges} импортов, ${result.frozen.length} замороженных записей, ${result.errors.length} новых нарушений, ${result.warnings.length} предупреждений, ${result.gone.length} исчезнувших.`)
  return lines.join('\n')
}

function writeBaseline(result, { add }) {
  const current = new Map(result.found.map(item => [keyOf(item), item]))
  const entries = baselineEntries(result.baseline).filter(item => current.has(keyOf(item))).map(item => {
    const now = current.get(keyOf(item))
    return now.kind && item.kind && RANK[now.kind] < RANK[item.kind] ? { ...item, kind: now.kind } : item
  })
  if (add) for (const item of result.fresh) {
    const index = entries.findIndex(entry => keyOf(entry) === keyOf(item))
    if (index >= 0) entries[index] = { ...entries[index], kind: item.kind, reason: `TODO: связь стала сильнее (было ${KIND_TEXT[item.stronger]}). ${entries[index].reason || ''}`.trim() }
    else entries.push({ ...item, reason: 'TODO: объясни, почему это исключение допустимо, и сошлись на решение владельца' })
  }
  const sections = { imports: [], data: [], migrations: [], demoLinks: [] }
  for (const entry of entries.sort((a, b) => keyOf(a).localeCompare(keyOf(b)))) sections[SECTIONS[entry.rule]].push(stripEntry(entry))
  const about = result.baseline.about || 'Замороженные нарушения границ зон на момент введения проверки. Записи могут только убывать. Каждая запись обязана иметь reason с объяснением. Подробнее: docs/architecture/ZONES.md.'
  fs.writeFileSync(result.baselineFile, JSON.stringify({ about, ...sections }, null, 1) + '\n')
}

function stripEntry(item) {
  if (item.rule === 'migration' || item.rule === 'data') return { file: item.file, object: item.object, reason: item.reason }
  if (item.rule === 'demo-link') return { file: item.file, text: item.text, reason: item.reason }
  return { rule: item.rule, from: item.from, to: item.to, kind: item.kind, reason: item.reason }
}

// ---------- Запуск ----------

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const args = process.argv.slice(2), value = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined }
  const root = path.resolve(value('--root') || SCRIPT_ROOT)
  if (args.includes('--zone')) {
    for (const item of args.slice(args.indexOf('--zone') + 1).filter(arg => !arg.startsWith('--'))) {
      const zone = zoneOf(path.isAbsolute(item) ? rel(root, item) : item)
      console.log(`${item}: ${zone} (${ZONES.find(z => z.name === zone)?.title || 'вне зон'})`)
    }
    process.exit(0)
  }
  const baselineFile = value('--baseline') ? path.resolve(value('--baseline')) : undefined
  const result = checkBoundaries({ root, baselineFile, strict: args.includes('--strict') })
  if (args.includes('--prune-baseline') || args.includes('--update-baseline')) {
    writeBaseline(result, { add: args.includes('--update-baseline') })
    const after = checkBoundaries({ root, baselineFile, strict: args.includes('--strict') })
    console.log(report(after))
    process.exitCode = after.errors.length || after.problems.length ? 1 : 0
  } else if (args.includes('--json')) {
    console.log(JSON.stringify({ files: result.files, edges: result.edges, errors: result.errors, warnings: result.warnings, frozen: result.frozen.length, weaker: result.weaker, gone: result.gone, problems: result.problems }, null, 1))
    process.exitCode = result.errors.length || result.problems.length ? 1 : 0
  } else {
    console.log(report(result))
    process.exitCode = result.errors.length || result.problems.length ? 1 : 0
  }
}
