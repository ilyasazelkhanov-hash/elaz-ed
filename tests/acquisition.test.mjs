// P0-05 on the client: the start parameter is split once, boot carries only the checked tag and code,
// the lock events have their own route and the warmup reports its open and its score.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import { cleanDiscoveryEvent } from '../supabase/functions/api/discovery-events.ts'
import { initialGuideAnswer } from '../src/lib/guide-interactions.ts'
import { warmupTasks, WARMUP_TOTAL } from '../src/lib/warmup.ts'

const moduleUrl = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
const real = path => new URL(path, import.meta.url).href
let generation = 0
/** Compiles a source file and points every import at an explicit module: nothing else is loaded. */
async function compile(path, imports) {
 const file = new URL(path, import.meta.url)
 let { code } = await transformWithOxc(await readFile(file, 'utf8'), file.pathname, { lang: path.endsWith('.tsx') ? 'tsx' : 'ts', jsx: { runtime: 'automatic' } })
 code = code.replaceAll('import.meta.env', '({ VITE_API_URL: "https://api.example", DEV: false })')
 code = code.replace(/from (["'])([^"']+)\1/g, (_, _quote, name) => {
  if (!(name in imports)) throw new Error(`${path}: no module for ${name}`)
  return `from ${JSON.stringify(imports[name])}`
 })
 code = code.replace(/^import (["'])([^"']+\.css)\1;?$/gm, '')
 return moduleUrl(`${code}\n// ${generation += 1}`)
}

/** tg.ts reads the Telegram SDK at import: each case gets a fresh module over its own window. */
async function telegramEntry({ startParam, search = '' }) {
 globalThis.window = { Telegram: { WebApp: startParam === undefined ? undefined : { initData: 'signed', initDataUnsafe: { start_param: startParam }, platform: 'ios' } } }
 globalThis.location = { search, origin: 'https://app.example' }
 try {
  return await import(await compile('../src/lib/tg.ts', { './entry-source.ts': real('../src/lib/entry-source.ts') }))
 } finally {
  delete globalThis.window
  delete globalThis.location
 }
}

test('tg.ts removes the tag and the code before routing and exports them separately', async () => {
 const tagged = await telegramEntry({ startParam: 'g_warmup_srcig_k3fa1' })
 assert.deepEqual([tagged.startParam, tagged.entrySource, tagged.entryTag, tagged.entryCampaign], ['g_warmup', 'instagram', 'ig', '3fa1'])
 const unknown = await telegramEntry({ startParam: 'open_courses_start_srcxx' })
 assert.deepEqual([unknown.startParam, unknown.entrySource, unknown.entryTag, unknown.entryCampaign], ['open_courses_start', 'unknown', 'unknown', null])
 const codeOnly = await telegramEntry({ startParam: 'g_warmup_kab12cd' })
 assert.deepEqual([codeOnly.startParam, codeOnly.entryTag, codeOnly.entryCampaign], ['g_warmup', null, 'ab12cd'])
 // The bot button opens the app with ?sp=: the same split applies.
 const fromBot = await telegramEntry({ search: '?sp=open_courses_start_srcfb_k3fa1' })
 assert.deepEqual([fromBot.startParam, fromBot.entryTag, fromBot.entryCampaign], ['open_courses_start', 'fb', '3fa1'])
 const plain = await telegramEntry({ startParam: 'l15' })
 assert.deepEqual([plain.startParam, plain.entrySource, plain.entryTag, plain.entryCampaign], ['l15', null, null, null])
})

async function apiWith(tg) {
 // api.ts decides at import whether it runs as the demo: outside Telegram it reads location.search.
 globalThis.location = { search: '' }
 try { return await importApi(tg) } finally { delete globalThis.location }
}
async function importApi(tg) {
 return import(await compile('../src/lib/api.ts', {
  './request-deadline.ts': real('../src/lib/request-deadline.ts'),
  './errors': await compile('../src/lib/errors.ts', {}),
  './tg': moduleUrl(`export const initData = "signed", inTelegram = ${tg.inTelegram ?? true}, platform = "ios", startParam = ${JSON.stringify(tg.startParam)}, entryTag = ${JSON.stringify(tg.entryTag)}, entryCampaign = ${JSON.stringify(tg.entryCampaign)}`),
  './discovery': real('../src/lib/discovery.ts'),
 }))
}
async function captured(run) {
 const original = globalThis.fetch, requests = []
 globalThis.fetch = async (url, init) => {
  requests.push({ route: String(url).split('/').pop(), body: JSON.parse(init.body), keepalive: init.keepalive })
  return new Response('{"status":"locked"}', { status: 200 })
 }
 try { await run() } finally { globalThis.fetch = original }
 return requests
}

test('boot sends the route, the tag and the code, never the raw start parameter', async () => {
 globalThis.document = { documentElement: { dataset: { theme: 'dark' } } }
 try {
  const { api } = await apiWith({ startParam: 'g_warmup', entryTag: 'ig', entryCampaign: '3fa1' })
  const [boot] = await captured(() => api.boot(true))
  assert.equal(boot.route, 'boot')
  assert.deepEqual({ ...boot.body, tz: undefined }, { auth: 'signed', tz: undefined, force: true, sp: 'g_warmup', src: 'ig', k: '3fa1', platform: 'ios', theme: 'dark' })
  assert.doesNotMatch(JSON.stringify(boot.body), /_srcig|_k3fa1/)
  const { api: untagged } = await apiWith({ startParam: '', entryTag: null, entryCampaign: null })
  const [plain] = await captured(() => untagged.boot(false))
  assert.equal('src' in plain.body || 'k' in plain.body, false, 'no tag: the fields are absent, an older Edge sees the old body')
 } finally {
  delete globalThis.document
 }
})

test('lock events go to track_locked, quietly and only inside Telegram', async () => {
 const { trackLocked } = await apiWith({ startParam: '', entryTag: null, entryCampaign: null })
 const events = Array.from({ length: 12 }, () => ({ name: 'gate_view', props: { source: 'instagram' } }))
 const [request] = await captured(() => trackLocked(events))
 assert.equal(request.route, 'track_locked')
 assert.equal(request.body.events.length, 10)
 assert.equal(request.keepalive, true)
 assert.deepEqual(await captured(() => trackLocked([])), [])
 const outside = await apiWith({ inTelegram: false, startParam: '', entryTag: null, entryCampaign: null })
 assert.deepEqual(await captured(() => outside.trackLocked(events)), [])
 const original = globalThis.fetch
 globalThis.fetch = async () => new Response('{"error":"not_found"}', { status: 404 })
 try { await assert.doesNotReject(trackLocked(events), 'an older Edge without the route never breaks the lock screen') } finally { globalThis.fetch = original }
})

/** Minimal hooks: the component runs as a plain function, effects run at once, setters are recorded. */
function hooks() {
 const harness = { overrides: [], tracked: [], set: [] }
 globalThis.__warmupHarness = harness
 return harness
}
const reactStub = moduleUrl(`
 const h = () => globalThis.__warmupHarness
 export const useState = init => { const o = h().overrides; const value = o.length ? o.shift() : typeof init === 'function' ? init() : init; return [value, next => h().set.push(next)] }
 export const useEffect = fn => { fn() }
 export const useRef = current => ({ current })
 export const useId = () => 'id'
`)
const icons = ['ArrowLeft', 'ArrowRight', 'Check', 'RotateCcw', 'Share2', 'Sparkles', 'X', 'Zap']
async function warmupModule() {
 return import(await compile('../src/screens/home/Warmup.tsx', {
  'lucide-react': moduleUrl(icons.map(name => `export const ${name} = () => null`).join('\n')),
  react: reactStub,
  'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'),
  '../../lib/beginner-content': real('../src/lib/beginner-content.ts'),
  '../../lib/discovery-events': real('../src/lib/discovery-events.ts'),
  '../../lib/guide-interactions': real('../src/lib/guide-interactions.ts'),
  '../../lib/links': moduleUrl('export const freeStartLink = () => ""'),
  '../../lib/practice-sparks': moduleUrl('export const scoreAnswer = () => ({gained:0,combo:0}), scoreFinish = () => ({gained:0}), sparkKey = () => "k", sparksEnabled = () => false, sparksWord = () => ""'),
  '../../lib/shareCard': moduleUrl('export const warmupCard = () => null'),
  '../../lib/track': moduleUrl('export const track = (name, props) => globalThis.__warmupHarness.tracked.push([name, props])'),
  '../../lib/use-practice-sparks': moduleUrl('export const useSparks = () => ({total:0,best:0})'),
  '../../lib/warmup': real('../src/lib/warmup.ts'),
  '../../store': moduleUrl('export const useStore = { setState() {} }'),
  '../../ui': moduleUrl('export const Tap = "button"'),
  './GuideTask': moduleUrl('export const GuideTaskInput = () => null'),
  './practice-effects': moduleUrl('export const answerEffect = () => {}, finishEffect = () => {}, revealGuideNav = () => {}'),
 }))
}
const flat = node => node == null || typeof node === 'boolean' ? [] : Array.isArray(node) ? node.flatMap(flat) : typeof node === 'object' ? [node, ...flat(node.props?.children)] : []
const text = node => node == null || typeof node === 'boolean' ? '' : typeof node !== 'object' ? String(node) : Array.isArray(node) ? node.map(text).join('') : text(node.props?.children)

test('the warmup sends warmup_open on mount and warmup_finish with the score, through the shared allowlist', async () => {
 const storage = new Map()
 globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) }
 globalThis.requestAnimationFrame = () => 0
 try {
  const { Warmup } = await warmupModule()
  const props = { scope: 'live:7', source: 'telegram_guide', go() {}, openGuide() {} }
  const session = Warmup(props)
  const harness = hooks()
  session.type(session.props)
  assert.deepEqual(harness.tracked, [['warmup_open', { source: 'telegram_guide' }]])
  // The last task is checked: «К результату» finishes the run with 4 of 5.
  const marks = [true, false, true, true, true]
  harness.overrides.push(null, { step: WARMUP_TOTAL - 1, answers: warmupTasks.map(task => initialGuideAnswer(task.question)), marks, checked: true, gained: 0, last: null }, 0)
  const tree = session.type(session.props)
  const finish = flat(tree).find(node => node.type === 'button' && text(node).includes('К результату'))
  assert.ok(finish, 'the finish button is rendered')
  finish.props.onClick()
  const finished = harness.tracked.filter(([name]) => name === 'warmup_finish')
  assert.deepEqual(finished, [['warmup_finish', { source: 'telegram_guide', score: 4, total: WARMUP_TOTAL }]])
  for (const [name, eventProps] of harness.tracked) assert.deepEqual(cleanDiscoveryEvent({ name, props: eventProps })?.props, eventProps, name)
  assert.deepEqual(JSON.parse([...storage.values()][0]).marks, marks, 'the run is still saved on the device')
  // Without a source the warmup counts as opened from the free start.
  const plain = hooks()
  const other = Warmup({ ...props, source: undefined })
  other.type(other.props)
  assert.deepEqual(plain.tracked, [['warmup_open', { source: 'free_start' }]])
 } finally {
  delete globalThis.localStorage
  delete globalThis.requestAnimationFrame
  delete globalThis.__warmupHarness
 }
})

test('the free start passes the warmup its entry: a g_warmup link counts as an entry from Telegram', async () => {
 const source = await readFile(new URL('../src/screens/home/FreeStart.tsx', import.meta.url), 'utf8')
 assert.match(source, /guideId===WARMUP_ID && isWarmupStartParam\(startParam\)/)
 assert.match(source, /<Warmup scope=\{scope\} source=\{source\}/)
})

const repo = new URL('../', import.meta.url)
const DOCS = ['docs/ACTIVATION.md', 'docs/analytics/TRACKING-PLAN.md']

test('the activation guide and the tracking plan exist and every link leads to an existing file', async () => {
 const { existsSync } = await import('node:fs')
 for (const doc of DOCS) {
  const at = new URL(doc, repo), text = await readFile(at, 'utf8')
  assert.doesNotMatch(text, /[–—]/, `${doc}: no long or middle dash`)
  const links = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map(match => match[1]).filter(link => !/^(?:https?:|mailto:|#)/.test(link))
  assert.ok(links.length > 5, `${doc} links to the code it describes`)
  for (const link of links) assert.ok(existsSync(new URL(link.split('#')[0], at)), `${doc}: ${link}`)
  const paths = [...text.matchAll(/`((?:src|supabase|scripts|public|tests|docs|content)\/[^`\s]+\.(?:ts|tsx|js|mjs|cjs|sql|md|json))`/g)].map(match => match[1])
  for (const path of paths) assert.ok(existsSync(new URL(path, repo)), `${doc}: ${path}`)
 }
})

test('the tracking plan describes every event the code can write', async () => {
 const plan = await readFile(new URL('docs/analytics/TRACKING-PLAN.md', repo), 'utf8')
 const described = new Set([...plan.matchAll(/`([a-z_]+)`/g)].map(match => match[1]))
 const client = await import('../src/lib/discovery-events.ts')
 const api = await readFile(new URL('supabase/functions/api/index.ts', repo), 'utf8')
 const legacy = JSON.parse(/const CLIENT_EVENTS = (\[[^\]]+\])/.exec(api)[1].replaceAll("'", '"'))
 const server = [...api.matchAll(/logEvent\([^,]+, '([a-z_]+)'/g)].map(match => match[1])
 const sql = await readFile(new URL('supabase/migrations/20261210143500_og_acquisition.sql', repo), 'utf8')
 const database = [...sql.matchAll(/insert into public\.events \(user_id, name, props\) values \(p_user, '([a-z_]+)'/g)].map(match => match[1])
 assert.deepEqual([...new Set(database)].sort(), ['gate', 'gate_pass'])
 for (const name of [...client.discoveryEventNames, ...client.lockedEventNames, ...client.serverOnlyEventNames, ...legacy, ...server, ...database, 'lesson_done', 'story_done']) {
  assert.ok(described.has(name), `docs/analytics/TRACKING-PLAN.md has no row for ${name}`)
 }
})

test('every source from the shared tag list has a readable name in the admin report', async () => {
 const { ENTRY_SOURCES } = await import('../src/lib/entry-source.ts')
 const screen = await readFile(new URL('src/screens/Analytics.tsx', repo), 'utf8')
 const labels = /const DISCOVERY_SOURCE: Record<string,string> = \{([\s\S]*?)\n\}/.exec(screen)[1]
 for (const source of [...Object.values(ENTRY_SOURCES), 'unknown']) assert.match(labels, new RegExp(`\\b${source}:'[^']+'`), source)
})

test('the activation hint in the admin report names both actions that discovery_summary counts', async () => {
 const screen = await readFile(new URL('src/screens/Analytics.tsx', repo), 'utf8')
 const hint = /label="Попробовали за 7 суток"[\s\S]*?hint="([^"]+)"/.exec(screen)[1]
 const sql = await readFile(new URL('supabase/migrations/20261210143500_og_acquisition.sql', repo), 'utf8')
 assert.match(sql, /e\.name in \('guide_try','warmup_finish'\)/)
 assert.match(hint, /«Попробовал»/)
 assert.match(hint, /разминк/, 'a finished warmup counts as an attempt, the hint has to say so')
})
