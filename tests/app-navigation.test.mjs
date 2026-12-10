import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { outsideEntryLinks, entryHashFromParam, entryParamForHash, publicEntryHash, telegramEntryParam } from '../src/lib/outside-entry.ts'
import directory from '../content/ai-practice-2026-10-25/course-directory.json' with {type:'json'}
import gamedevCourse from '../src/lib/gamedev-course.json' with {type:'json'}
import videoEditingCourse from '../src/lib/video-editing-course.json' with {type:'json'}
import { ogPracticeCourses, ogPracticeDemoCourses } from '../src/lib/og-practice.ts'
import { appRouteHash, bindAppNavigation, backWithinApp, entryOverHome, initialNavigation, navigationFromHash, navigationHash, openEntryOnce } from '../src/lib/app-navigation.ts'
import { platformRoute } from '../src/lib/platform-route.ts'

function harness(initial = { tab: 'home', stack: [] }, href = 'https://app.test/?demo') {
  let value = initial, index = 0
  const listeners = new Map(), changes = []
  const records = [{ url: new URL(href), state: null }]
  const emit = event => { for (const fn of listeners.get(event) || []) fn() }
  const browser = {
    get location() { return records[index].url },
    history: {
      get state() { return records[index].state },
      pushState(state, _, url) { records.splice(index + 1); records.push({ state, url: new URL(url, browser.location) }); index++; changes.push('push') },
      replaceState(state, _, url) { records[index] = { state, url: new URL(url, browser.location) }; changes.push('replace') },
      back() { this.go(-1) },
      go(delta) { queueMicrotask(() => { if (index + delta < 0 || index + delta >= records.length) return; index += delta; emit('popstate'); emit('hashchange') }) },
    },
    addEventListener(event, fn) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn) },
    removeEventListener(event, fn) { listeners.get(event)?.delete(fn) },
  }
  const subscribers = new Set()
  const store = { getState: () => value, setState(next) { const prev = value; value = { ...value, ...next }; for (const fn of subscribers) fn(value, prev) }, subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn) } }
  const close = bindAppNavigation(store, browser)
  const hash = value => { browser.history.pushState(browser.history.state, '', value); emit('hashchange') }
  const tab = tab => store.setState({ tab, stack: [] })
  const push = overlay => store.setState({ stack: [...value.stack, overlay] })
  const route = path => store.setState({ stack: value.stack.map((o, i) => i === value.stack.length - 1 ? { ...o, path } : o) })
  const pop = () => store.setState({ stack: value.stack.slice(0, -1) })
  return { browser, store, hash, tab, push, route, pop, close, records, changes, get value() { return value } }
}
const tick = () => new Promise(resolve => setImmediate(resolve))

test('home → profile → browser Back/Forward renders the matching tab without leaving the app', async () => {
  const h = harness(); h.tab('profile')
  assert.equal(h.browser.location.hash, '#/profile'); assert.equal(h.records.length, 2)
  h.browser.history.back(); await tick(); assert.equal(h.value.tab, 'home'); assert.equal(h.browser.location.hash, '')
  h.browser.history.go(1); await tick(); assert.equal(h.value.tab, 'profile')
  h.tab('profile'); assert.equal(h.records.length, 2, 'repeated selection must not add history')
  h.close()
})

test('catalogue → course → lesson supports Back, Forward and app/Telegram Back', async () => {
  const h = harness({tab:'courses',stack:[]}, 'https://app.test/?demo#/courses')
  h.push({type:'learning',path:'/og-practice/foundations'})
  h.route('/courses/og-practice/foundations/block-1')
  h.browser.history.back(); await tick()
  assert.equal(h.value.stack.at(-1).path, '/og-practice/foundations')
  h.browser.history.go(1); await tick()
  assert.match(h.browser.location.hash, /block-1$/)
  backWithinApp(() => assert.fail('in-app history exists')); await tick()
  assert.equal(h.browser.location.hash, '#/courses/og-practice/foundations')
  backWithinApp(() => assert.fail('catalogue is in history')); await tick()
  assert.deepEqual(h.value.stack, []); assert.equal(h.value.tab, 'courses')
  h.close()
})

test('legacy course resolution replaces its entry so Back cannot redirect in a loop', async () => {
  const h=harness();h.push({type:'course',id:40})
  h.store.setState({stack:[{type:'learning',path:'/courses/og-practice/foundations'}]})
  assert.equal(h.records.length,2)
  h.browser.history.back();await tick();assert.equal(h.value.tab,'home');assert.deepEqual(h.value.stack,[])
  h.browser.history.go(1);await tick();assert.equal(h.value.stack[0].type,'learning');h.close()
})

test('external hashes replace an open lesson, clear transient dialogs, and normalize unknown routes', () => {
  const h = harness(); h.push({type:'learning',path:'/start/first-request'})
  h.store.setState({share:{title:'test'},reward:{test:true}})
  for (const [hash, tab] of [['#/blog','blog'],['#/profile','profile'],['#/courses','courses'],['#/unknown','home']]) {
    h.hash(hash); assert.equal(h.value.tab, tab); assert.deepEqual(h.value.stack, []); assert.equal(h.value.share,null); assert.equal(h.value.reward,null)
  }
  h.hash('#/blog/42'); assert.deepEqual(h.value.stack,[{type:'lesson',id:42,post:true}])
  h.hash('#/academy/courses/VC-101'); assert.equal(h.value.stack[0].type,'academy')
  h.hash('#/courses/start/first-request'); assert.equal(h.value.stack[0].type,'learning')
  assert.equal(h.browser.location.search,'?demo'); h.close()
})

test('closing nested overlays restores their origin and Forward restores the closed route', async () => {
  const h = harness({tab:'blog',stack:[]})
  h.push({type:'lesson',id:42,post:true}); h.push({type:'learning',path:'/og-practice/coding'}); h.route('/og-practice/coding/block-1')
  h.pop(); await tick()
  assert.deepEqual(h.value.stack,[{type:'lesson',id:42,post:true}]); assert.equal(h.browser.location.hash,'#/blog/42')
  h.pop(); await tick(); assert.deepEqual(h.value.stack,[]); assert.equal(h.browser.location.hash,'#/blog')
  h.browser.history.go(1); await tick(); assert.equal(h.value.stack[0].id,42)
  h.close()
})

test('a newer destination wins while an earlier Back is pending; repeated Back is coalesced', async () => {
  const h = harness(); h.tab('blog'); h.push({type:'lesson',id:42,post:true})
  backWithinApp(() => {}); backWithinApp(() => {}); h.tab('profile'); await tick()
  assert.equal(h.value.tab,'profile'); assert.deepEqual(h.value.stack,[]); assert.equal(h.browser.location.hash,'#/profile')
  h.close()
})

test('direct lesson entry Back normalizes its parent without a Back loop or leaving the app', () => {
  const initial = navigationFromHash('#/courses/og-practice/foundations/block-1')
  const h = harness(initial,'https://app.test/?demo#/courses/og-practice/foundations/block-1')
  backWithinApp(() => h.route('/og-practice/foundations'))
  backWithinApp(() => h.route('/og-practice'))
  backWithinApp(() => h.pop())
  assert.equal(h.records.length,1); assert.equal(h.browser.location.hash,'#/courses'); assert.deepEqual(h.value.stack,[])
  h.close()
})

test('home hash overrides pathname entry on reload and listener cleanup stops synchronization', () => {
  const h = harness({tab:'courses',stack:[]},'https://app.test/courses?demo')
  h.tab('home'); assert.equal(h.browser.location.hash,'#/'); assert.deepEqual(navigationFromHash('#/'),{tab:'home',stack:[]})
  const count=h.changes.length; h.close(); h.tab('profile'); assert.equal(h.changes.length,count)
})

test('history state contains no editor data; fresh binding restores only explicitly provided route state', () => {
  const h=harness(); h.push({type:'editor',lesson:{body:'private draft'},kind:'lesson'})
  assert.doesNotMatch(JSON.stringify(h.browser.history.state),/private|draft|body/)
  assert.equal(navigationHash(h.value),''); h.close()
  assert.deepEqual(navigationFromHash('#/blog/9007199254740993'),{tab:'home',stack:[]})
})

test('zoom is enabled, daily rituals follow Dots, and profile groups optional destinations', async () => {
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8')
  assert.doesNotMatch(html,/maximum-scale|user-scalable/); assert.match(html,/viewport-fit=cover/)
  const home=await readFile(new URL('../src/screens/Home.tsx',import.meta.url),'utf8')
  const daily = home.indexOf('id="daily-check-in"'), news = home.indexOf('aria-labelledby="home-news-title"')
  assert.ok(home.indexOf('<Companion') < daily && daily < home.indexOf('<AdventBanner') && home.indexOf('<AdventBanner') < news)
  const profile=await readFile(new URL('../src/screens/Profile.tsx',import.meta.url),'utf8')
  assert.ok(profile.indexOf('Моё обучение')<profile.indexOf('Настройки'))
  assert.ok(profile.indexOf('<HoloCard')<profile.indexOf('Моё обучение'))
  assert.ok(profile.indexOf('<HoloCard')<profile.indexOf('<details'))
  assert.equal((profile.match(/<HoloCard/g) || []).length, 1)
  assert.ok(profile.indexOf('<details')<profile.indexOf('label:\'Рейтинг\''))
  assert.ok(profile.lastIndexOf('<details')<profile.indexOf('onClick={()=>push({type:\'academy\''))
})

test('Dots settings use one real navigation entry, Back/Forward, close and no personal data in history', async () => {
 const h=harness();h.push({type:'companion-settings'})
 assert.equal(h.records.length,2);assert.equal(h.browser.location.hash,'')
 assert.doesNotMatch(JSON.stringify(h.browser.history.state),/name|draft|color|accessory/)
 h.browser.history.back();await tick();assert.deepEqual(h.value.stack,[]);assert.equal(h.value.tab,'home')
 h.browser.history.go(1);await tick();assert.deepEqual(h.value.stack,[{type:'companion-settings'}])
 h.pop();await tick();assert.deepEqual(h.value.stack,[])
 h.close()
 const app=await readFile(new URL('../src/App.tsx',import.meta.url),'utf8')
 assert.match(app,/case 'companion-settings': return <CompanionSettings\/>/)
 assert.match(app,/onClose=\{o.type === 'companion-settings' \|\| o.type === 'lesson' \? pop : undefined\}/)
})


// Every lesson route of the seven OG practice courses, split by whether it fits Telegram's 64 characters.
const practiceRoutes = ogPracticeCourses.flatMap(course => course.lessons.map(lesson => ({ course: course.key, route: `/courses/og-practice/${course.key}/${lesson.key}` })))
const fitsTransport = ({ route }) => ('open_' + route.slice(1).replaceAll('/', '_')).length <= 64
// The browser demo has only the demo catalog: GameDev and «Монтаж видео» are sold through the server alone.
const liveOnly = [gamedevCourse.key, videoEditingCourse.key]
const demoLink = route => liveOnly.some(key => route.startsWith(`/courses/og-practice/${key}`)) ? '/?demo#/courses/og-practice' : `/?demo#${route}`

test('outside entry round-trips every OG practice lesson and public article through the existing bot transport', () => {
  const routes = ['/blog', '/blog/42', '/courses', '/courses/start', '/courses/start/first-request', '/courses/og-practice', '/courses/VC-101', '/courses/courses/VC-101', '/academy', '/academy/courses/VC-101',
    ...ogPracticeCourses.map(course => `/courses/og-practice/${course.key}`), ...practiceRoutes.filter(fitsTransport).map(item => item.route)]
  for (const route of routes) {
    const links = outsideEntryLinks(new URL(`https://app.test/?auth=private#${route}`))
    const param = new URL(links.telegram).searchParams.get('start')
    assert.ok(param.length <= 64, route)
    assert.match(param, /^[A-Za-z0-9_-]+$/)
    assert.equal(entryHashFromParam(param), `#${route}`)
    assert.equal(links.demo, demoLink(route), route)
    const botButton = new URL(`https://app.test/?sp=${param}`)
    assert.deepEqual(outsideEntryLinks(botButton), links)
    assert.doesNotMatch(JSON.stringify(links), /private|auth/)
  }
})

test('outside entry only retains known content; unknown, private and malformed destinations fall back safely', () => {
  for (const hash of ['#/admin', '#/courses/admin', '#/academy/admin', '#/profile', '#/courses/projects/private', '#/blog/0', '#/blog/9007199254740993', '#/blog/42?token=secret', '#/blog/42/extra', '#/courses/start/unknown', '#/courses/og-practice/unknown', '#/courses/og-practice/text/block-1', '#/courses/og-practice/foundations/block-1/extra', '#/courses/../admin', '#//evil.test', '#/courses/%2e%2e/admin']) {
    assert.equal(publicEntryHash(hash), null, hash)
    const links = outsideEntryLinks(new URL(`https://app.test/?sp=l42&token=secret${hash}`))
    assert.deepEqual(links, {telegram:'https://t.me/elazart_bot',demo:'/?demo'}, hash)
  }
  for (const param of ['open_courses_admin', 'open_blog_42_r123', 'open_blog_42%3Ftoken=secret', 'open_blog_42/extra', 'open_' + 'a'.repeat(60), 'other_blog_42']) assert.equal(entryHashFromParam(param), null, param)
  assert.deepEqual(outsideEntryLinks(new URL('https://app.test/?sp=l42#/')), {telegram:'https://t.me/elazart_bot',demo:'/?demo'})
})

test('pathname and legacy sp content routes survive without relaying referrals or arbitrary queries', () => {
  for (const [url, hash] of [
    ['https://app.test/courses/start/first-request?token=secret', '#/courses/start/first-request'],
    ['https://app.test/?sp=l42_r123', '#/blog/42'],
    ['https://app.test/?sp=g_first-request', '#/courses/start/first-request'],
    ['https://app.test/?sp=course_VC-101', '#/courses/VC-101'],
    ['https://app.test/?sp=academy_VC-101', '#/academy/courses/VC-101'],
    ['https://app.test/courses/start?sp=l42#/blog/43', '#/blog/43'],
  ]) {
    const links = outsideEntryLinks(new URL(url))
    assert.equal(links.demo, `/?demo${hash}`)
    assert.equal(entryHashFromParam(new URL(links.telegram).searchParams.get('start')), hash)
    assert.doesNotMatch(JSON.stringify(links), /secret|r123/)
  }
})

test('Telegram launch fragments allow the start parameter while explicit app routes take priority', () => {
  const telegramLaunch = appRouteHash('#tgWebAppData=fixture&tgWebAppVersion=8.0')
  assert.equal(telegramLaunch, '')
  assert.equal(telegramLaunch || entryHashFromParam('open_blog_42'), '#/blog/42')
  assert.equal(appRouteHash('#/') || entryHashFromParam('open_blog_42'), '#/')
  assert.equal(appRouteHash('#/courses'), '#/courses')
  // The same priority decides the first screen before the shell renders.
  assert.deepEqual(initialNavigation('open_blog_42', '#tgWebAppData=fixture&tgWebAppVersion=8.0'), {tab:'home',stack:[{type:'lesson',id:42,post:true}]})
  assert.deepEqual(initialNavigation('open_blog_42', '#/'), {tab:'home',stack:[]})
  assert.deepEqual(initialNavigation('open_blog_42', '#/courses'), {tab:'courses',stack:[]})
})

test('returned article is a real post route and direct-entry Back returns home without reopening a stale reader', async () => {
  const hash = entryHashFromParam('open_blog_42')
  assert.deepEqual(navigationFromHash(hash), {tab:'blog',stack:[{type:'lesson',id:42,post:true}]}, 'an in-app hash change keeps the news section')
  const h = harness(initialNavigation('open_blog_42', '#tgWebAppData=fixture&tgWebAppVersion=8.0'), 'https://app.test/?sp=open_blog_42')
  assert.deepEqual(h.value, {tab:'home',stack:[{type:'lesson',id:42,post:true}]})
  assert.equal(h.browser.location.hash, '#/blog/42')
  h.pop(); await tick()
  assert.deepEqual(h.value, {tab:'home',stack:[]}); assert.equal(h.browser.location.hash, '')
  assert.equal(h.records.length, 1)
  h.close()
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  assert.match(app, /initialNavigation\(startParam, location\.hash, \{ pathname: location\.pathname, advent \}\)/)
  assert.match(app, /openEntryOnce\(useStore, state => entryNavigation\(!!state\.advent\), trackEntry\)/)
  assert.doesNotMatch(app, /useStore\.getState\(\)\.(?:push\(|setTab\('courses'\))/, 'the entry is one snapshot, not a sequence of navigations after the first render')
  // The section under a promised screen is drawn only when the person returns to it.
  assert.match(app, /useState\(\(\) => useStore\.getState\(\)\.stack\.length === 0\)/)
  for (const tab of ["'home' && <Home />", "'blog' && <Blog/>", "'courses' && <ScreenBoundary", "'top' && <ScreenBoundary", "'profile' && <ScreenBoundary"]) assert.ok(app.includes(`{showTab && tab === ${tab}`), tab)
  const outside = await readFile(new URL('../src/screens/States.tsx', import.meta.url), 'utf8')
  for (const event of ['hashchange', 'popstate']) {
    assert.ok(outside.includes(`window.addEventListener('${event}', refresh)`))
    assert.ok(outside.includes(`window.removeEventListener('${event}', refresh)`))
  }
  assert.match(outside, /href=\{links.telegram\}/)
  assert.match(outside, /href=\{links.demo\}/)
})

const launch = '#tgWebAppData=fixture&tgWebAppVersion=8.0'
const overHome = overlay => ({tab:'home',stack:[overlay]})
const learning = path => overHome({type:'learning',path})

test('every one of the seven OG practice courses opens from an ad link, a bot button and the outside screen', () => {
  const keys = ogPracticeCourses.map(course => course.key)
  assert.deepEqual(keys, [...directory.map(course => course.key), gamedevCourse.key, videoEditingCourse.key])
  assert.equal(keys.length, 7)
  // The demo would say «Продажи курса пока не открыты» for a course it lacks, so its link opens the demo catalog.
  assert.deepEqual(ogPracticeDemoCourses.map(course => course.key), directory.map(course => course.key))
  for (const key of keys) {
    const param = `open_courses_og-practice_${key}`
    assert.equal(entryHashFromParam(param), `#/courses/og-practice/${key}`, key)
    for (const hash of ['', launch]) assert.deepEqual(initialNavigation(param, hash), learning(`/courses/og-practice/${key}`), `${key} ${hash}`)
    const links = outsideEntryLinks(new URL(`https://app.test/#/courses/og-practice/${key}`))
    assert.equal(links.telegram, `https://t.me/elazart_bot?start=${param}`, key)
    assert.equal(links.demo, liveOnly.includes(key) ? '/?demo#/courses/og-practice' : `/?demo#/courses/og-practice/${key}`, key)
    assert.deepEqual(outsideEntryLinks(new URL(`https://app.test/?sp=${param}`)), links, key)
    // A tagged ad link keeps the route and adds the source only while it fits.
    assert.equal(entryHashFromParam(new URL(outsideEntryLinks(new URL(`https://app.test/?sp=${param}_srcig`)).telegram).searchParams.get('start').replace(/_srcig$/, '')), `#/courses/og-practice/${key}`)
  }
  assert.equal(entryHashFromParam('open_courses_og-practice_gamedev-starter_gamedev-project'), '#/courses/og-practice/gamedev-starter/gamedev-project')
  assert.equal(entryHashFromParam('open_courses_og-practice_gamedev-starter_unknown'), null)
})

test('a lesson link longer than 64 characters is refused by name and the bot link opens its course', () => {
  const long = practiceRoutes.filter(item => !fitsTransport(item))
  assert.deepEqual([...new Set(long.map(item => item.course))], [videoEditingCourse.key], 'only «Монтаж видео» lesson keys outgrow the transport today')
  assert.equal(long.length, videoEditingCourse.lessons.length)
  for (const {course, route} of long) {
    const param = 'open_' + route.slice(1).replaceAll('/', '_')
    assert.ok(param.length > 64)
    assert.equal(entryHashFromParam(param), null, 'Telegram never delivers it, so the app does not guess a route from it')
    assert.deepEqual(entryParamForHash(route), {hash:`#${route}`,param:null,reason:'too_long'})
    assert.equal(telegramEntryParam(route), `open_courses_og-practice_${course}`)
    const links = outsideEntryLinks(new URL(`https://app.test/#${route}`))
    assert.equal(links.telegram, `https://t.me/elazart_bot?start=open_courses_og-practice_${course}`)
    assert.equal(links.demo, '/?demo#/courses/og-practice', 'the browser demo lists only the demo catalog')
    assert.deepEqual(initialNavigation('', `#${route}`), {tab:'courses',stack:[{type:'learning',path:route}]}, 'the app route itself still opens the lesson')
  }
  for (const {route} of practiceRoutes.filter(fitsTransport)) assert.equal(telegramEntryParam(route), 'open_' + route.slice(1).replaceAll('/', '_'))
  assert.equal(entryParamForHash('/courses/og-practice/unknown'), null)
})

test('initialNavigation returns the promised screen for every kind of launch parameter', () => {
  const cases = [
    ['', {tab:'home',stack:[]}],
    ['unknown', {tab:'home',stack:[]}],
    ['l12', overHome({type:'lesson',id:12})],
    ['l12_r34', overHome({type:'lesson',id:12})],
    ['g_first-request', learning('/courses/start/first-request')],
    ['g_first-request_r42', learning('/courses/start/first-request')],
    ['g_warmup', learning('/courses/start/warmup')],
    ['g_warmup_r42', learning('/courses/start/warmup')],
    ['g_unknown', {tab:'home',stack:[]}],
    ['open_courses_og-practice_video-editing-workshop', learning('/courses/og-practice/video-editing-workshop')],
    ['open_courses_og-practice_gamedev-starter', learning('/courses/og-practice/gamedev-starter')],
    ['open_courses_og-practice_foundations_block-1', learning('/courses/og-practice/foundations/block-1')],
    ['open_courses_start_warmup', learning('/courses/start/warmup')],
    ['open_courses_start', learning('/courses/start')],
    ['open_courses_og-practice', learning('/courses/og-practice')],
    ['open_blog_42', overHome({type:'lesson',id:42,post:true})],
    ['open_blog', {tab:'blog',stack:[]}],
    ['open_courses', {tab:'courses',stack:[]}],
    ['open_academy', overHome({type:'academy',path:'/academy'})],
    // Старые ссылки на программы Academy открывают её окно (P1-13), а не окно курсов OG.
    ['open_courses_VC-101', overHome({type:'academy',path:'/academy/courses/VC-101'})],
    ['courses', {tab:'courses',stack:[]}],
    ['course_VC-101', overHome({type:'academy',path:'/academy/courses/VC-101'})],
    ['course_XX-999', {tab:'home',stack:[]}],
    ['c40', overHome({type:'course',id:40})],
    ['c40_r34', overHome({type:'course',id:40})],
    // Links the app shares (src/lib/links.ts): an invitation or an Advent story is not a lesson or a course.
    ['r55', {tab:'home',stack:[]}],
    ['st55_r55', {tab:'home',stack:[]}],
    ['academy', overHome({type:'academy',path:'/academy'})],
    ['academy_VC-101', overHome({type:'academy',path:'/academy/courses/VC-101'})],
    ['certifications', overHome({type:'certifications'})],
    ['advent', overHome({type:'advent-season'})],
    // Refused or private parameters open home, never a guessed screen.
    ['open_courses_admin', {tab:'home',stack:[]}],
    ['open_blog_42%3Ftoken=secret', {tab:'home',stack:[]}],
    ['open_courses_og-practice_video-editing-workshop_video-editing-cut', {tab:'home',stack:[]}],
    ['open_blog_9007199254740993', {tab:'home',stack:[]}],
    ['l9007199254740993', {tab:'home',stack:[]}],
  ]
  for (const [param, expected] of cases) {
    assert.deepEqual(initialNavigation(param, ''), expected, param)
    assert.deepEqual(initialNavigation(param, launch), expected, `${param} with Telegram launch data`)
  }
  assert.deepEqual(initialNavigation('advent', '', {advent:true}), overHome({type:'advent'}))
  assert.deepEqual(initialNavigation('x_advent_y', '', {advent:true}), overHome({type:'advent'}))
})

test('an app route in the URL wins over the start parameter and keeps its section; a landing path opens over home', () => {
  assert.deepEqual(initialNavigation('open_blog_42', '#/courses'), {tab:'courses',stack:[]})
  assert.deepEqual(initialNavigation('open_blog_42', '#/'), {tab:'home',stack:[]})
  assert.deepEqual(initialNavigation('g_warmup', '#/blog/7'), {tab:'blog',stack:[{type:'lesson',id:7,post:true}]})
  assert.deepEqual(initialNavigation('', '#/courses/og-practice/foundations'), navigationFromHash('#/courses/og-practice/foundations'))
  assert.deepEqual(initialNavigation('', '#/unknown'), {tab:'home',stack:[]})
  assert.deepEqual(initialNavigation('', '', {pathname:'/courses/start/first-request'}), learning('/courses/start/first-request'))
  assert.deepEqual(initialNavigation('', '', {pathname:'/courses'}), {tab:'courses',stack:[]})
  assert.deepEqual(initialNavigation('', '', {pathname:'/academy'}), overHome({type:'academy',path:'/academy'}))
  assert.deepEqual(initialNavigation('open_blog_42', '', {pathname:'/courses/start'}), overHome({type:'lesson',id:42,post:true}), 'the start parameter outranks the landing path')
})

// The fallback of the course window's Back button when there is no in-app history (src/screens/Courses.tsx).
const courseBack = (h, parent) => backWithinApp(() => entryOverHome(h.value) ? h.pop() : parent ? h.route(parent) : h.pop())

test('Back from a promised screen returns home in one step, in place, without leaving the app', async () => {
  for (const [param, parent] of [
    ['g_first-request', '/courses/start'],
    ['g_warmup_r42', '/courses/start'],
    ['open_courses_og-practice_gamedev-starter', '/courses/og-practice'],
    ['open_courses_og-practice_video-editing-workshop', '/courses/og-practice'],
    ['open_courses_og-practice_foundations_block-1', '/courses/og-practice/foundations'],
    ['course_VC-101', null],
    ['l12_r34', null],
    ['open_blog_42', null],
  ]) {
    const h = harness(initialNavigation(param, launch), `https://app.test/?sp=${param}${launch}`)
    assert.equal(h.value.tab, 'home'); assert.equal(h.value.stack.length, 1)
    assert.equal(entryOverHome(h.value), true, param)
    if (h.value.stack[0].type === 'learning') courseBack(h, parent); else backWithinApp(() => h.pop())
    await tick()
    assert.deepEqual(h.value, {tab:'home',stack:[]}, param)
    assert.equal(h.browser.location.hash, '', param)
    assert.equal(h.records.length, 1, `${param}: Back never adds an entry that would reopen the target`)
    h.close()
  }
  const courses = await readFile(new URL('../src/screens/Courses.tsx', import.meta.url), 'utf8')
  assert.match(courses, /if\(entryOverHome\(useStore\.getState\(\)\)\)useStore\.getState\(\)\.pop\(\)\r?\n\s*else if\(parent\)go\(parent\)/, 'the entry check runs before the parent walk')
})

test('inside the app Back keeps walking up the section; only a link entry over home skips it', async () => {
  // An app route (reload, demo link) keeps its section and parents.
  const reload = harness(initialNavigation('', '#/courses/og-practice/foundations/block-1'), 'https://app.test/?demo#/courses/og-practice/foundations/block-1')
  assert.equal(entryOverHome(reload.value), false)
  courseBack(reload, '/courses/og-practice/foundations'); await tick()
  assert.equal(reload.browser.location.hash, '#/courses/og-practice/foundations')
  reload.close()
  // Opened from home: Back uses the real history entry, the fallback is never asked.
  const fromHome = harness()
  fromHome.push({type:'learning',path:'/courses/og-practice/gamedev-starter'})
  fromHome.route('/courses/og-practice/gamedev-starter/gamedev-setup')
  backWithinApp(() => assert.fail('history exists')); await tick()
  assert.equal(fromHome.browser.location.hash, '#/courses/og-practice/gamedev-starter')
  backWithinApp(() => assert.fail('history exists')); await tick()
  assert.deepEqual([fromHome.value.tab, fromHome.value.stack], ['home', []])
  fromHome.close()
  // Deeper screens reached from a link entry return to it through history, then home.
  const deeper = harness(initialNavigation('open_courses_og-practice_gamedev-starter', launch), `https://app.test/?sp=open_courses_og-practice_gamedev-starter${launch}`)
  deeper.route('/courses/og-practice/gamedev-starter/gamedev-setup')
  courseBack(deeper, '/courses/og-practice/gamedev-starter'); await tick()
  assert.deepEqual(deeper.value.stack, [{type:'learning',path:'/courses/og-practice/gamedev-starter'}])
  courseBack(deeper, '/courses/og-practice'); await tick()
  assert.deepEqual([deeper.value.tab, deeper.value.stack], ['home', []])
  deeper.close()
})

function entryStore(phase = 'loading') {
  let value = {phase, tab:'home', stack:[], advent:null}
  const listeners = new Set(), renders = []
  const store = {
    getState: () => value,
    setState(next) { const previous = value; value = {...value, ...next}; for (const fn of [...listeners]) fn(value, previous) },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
  }
  // A screen subscribed before the entry sees only the final state of each update.
  store.subscribe(state => renders.push(`${state.phase}:${state.tab}:${state.stack.map(o => o.type).join('/')}`))
  return {store, renders, listeners, get value() { return value }}
}

test('the entry route is set in the same update that lets the shell render, once, and survives the subscription gate', () => {
  const t = entryStore()
  const opened = []
  const close = openEntryOnce(t.store, state => initialNavigation(state.advent ? 'advent' : 'g_warmup', '', {advent: !!state.advent}), snapshot => opened.push(snapshot))
  t.store.setState({phase:'locked', stack:[]})
  assert.deepEqual(t.value.stack, [], 'the gate is not covered by a screen')
  t.store.setState({phase:'ok'})
  assert.deepEqual(t.value.stack, [{type:'learning',path:'/courses/start/warmup'}])
  assert.equal(t.value.tab, 'home')
  assert.equal(opened.length, 1)
  t.store.setState({phase:'locked', stack:[]}); t.store.setState({phase:'ok'})
  assert.deepEqual(t.value.stack, [], 'a later lock does not reopen the entry')
  assert.equal(opened.length, 1)
  close()

  const ready = entryStore('ok')
  openEntryOnce(ready.store, () => initialNavigation('open_blog_42', ''))
  assert.deepEqual(ready.value.stack, [{type:'lesson',id:42,post:true}], 'a shell that is already available gets the entry at once')

  const advent = entryStore()
  openEntryOnce(advent.store, state => initialNavigation('advent', '', {advent: !!state.advent}))
  advent.store.setState({phase:'ok', advent:{today_open:false}})
  assert.deepEqual(advent.value.stack, [{type:'advent'}], 'the advent choice uses the booted season')

  const cancelled = entryStore()
  openEntryOnce(cancelled.store, () => initialNavigation('g_warmup', ''))()
  cancelled.store.setState({phase:'ok'})
  assert.deepEqual(cancelled.value.stack, [])
  assert.equal(cancelled.listeners.size, 1, 'cleanup removes the entry listener')
})

test('a failing entry resolver or analytics call never turns a successful boot into the error screen', () => {
  const queued = [], original = globalThis.queueMicrotask
  globalThis.queueMicrotask = fn => queued.push(fn)
  try {
    // The store's setState runs the listener inside boot's try block: a throw here would reach its catch.
    const broken = entryStore()
    openEntryOnce(broken.store, () => { throw new Error('route') }, () => { throw new Error('track') })
    assert.doesNotThrow(() => broken.store.setState({phase:'ok'}))
    assert.deepEqual([broken.value.phase, broken.value.tab, broken.value.stack], ['ok', 'home', []], 'home instead of the error screen')
    const tracked = entryStore()
    openEntryOnce(tracked.store, () => initialNavigation('g_warmup', ''), () => { throw new Error('track') })
    assert.doesNotThrow(() => tracked.store.setState({phase:'ok'}))
    assert.deepEqual(tracked.value.stack, [{type:'learning',path:'/courses/start/warmup'}], 'analytics cannot cancel the promised screen')
  } finally { globalThis.queueMicrotask = original }
  // Each error still reaches the global reporter, outside the store update.
  assert.deepEqual(queued.map(fn => { try { fn(); return null } catch (error) { return error.message } }), ['route', 'track', 'track'])
})

test('an asynchronously loaded screen has a local pending and recovery state', async () => {
  const fromSrc = name => readFile(new URL('../src/' + name, import.meta.url), 'utf8')
  const [app, boundary, status, root] = await Promise.all(['App.tsx', 'ScreenBoundary.tsx', 'ScreenLoading.tsx', 'main.tsx'].map(fromSrc))
  assert.doesNotMatch(app, /fallback=\{null\}/)
  assert.match(app, /<ScreenBoundary resetKey=\{JSON.stringify\(o\)\} onBack=\{pop\}><OverlayView/)
  assert.match(boundary, /fallback=\{<ScreenLoading\/>\}/)
  assert.match(status, /role="status"/)
  assert.match(boundary, /onClick=\{this.retry\}.*Повторить/)
  assert.match(boundary, /onClick=\{this.props.onBack\}.*Назад/)
  assert.match(root, /<Boundary>/)
})

test('старые ссылки Academy под /courses открывают окно AI Academy, курсы OG остаются во вкладке «Курсы»', () => {
  for (const [hash, path] of [['#/courses/VC-101', '/academy/courses/VC-101'], ['#/courses/catalog', '/academy'], ['#/courses/courses/VC-101', '/academy/courses/VC-101'], ['#/courses/lessons/CORE-000-M1-L1', '/academy/lessons/CORE-000-M1-L1'], ['#/courses/my-learning', '/academy/my-learning'], ['#/courses/admin', '/academy/admin'], ['#/academy', '/academy'], ['#/academy/demo', '/academy/demo']]) {
    const route = navigationFromHash(hash)
    assert.deepEqual(route, { tab: 'home', stack: [{ type: 'academy', path }] }, hash)
    // Адрес окна после перезагрузки остаётся адресом Academy.
    assert.deepEqual(navigationFromHash(navigationHash(route)), route, hash)
  }
  for (const hash of ['#/courses/og-practice/foundations', '#/courses/start/first-request', '#/courses/unknown']) assert.deepEqual(navigationFromHash(hash), { tab: 'courses', stack: [{ type: 'learning', path: hash.slice(1) }] }, hash)
  assert.deepEqual(navigationFromHash('#/courses'), { tab: 'courses', stack: [] })
})

test('клуб мастера на домене OG открывается только с флагом сборки или как витрина «Для бизнеса»', () => {
  const place = url => { const value = new URL(url); return { pathname: value.pathname, search: value.search, hash: value.hash } }
  assert.deepEqual(platformRoute(place('https://app.test/space'), false), { open: false, redirect: '/' })
  assert.deepEqual(platformRoute(place('https://app.test/space/admin#tgWebAppData=x'), false), { open: false, redirect: '/#tgWebAppData=x' })
  assert.deepEqual(platformRoute(place('https://app.test/?platform'), false), { open: false, redirect: '/' })
  assert.deepEqual(platformRoute(place('https://app.test/?demo&platform='), false), { open: false, redirect: '/?demo=' })
  assert.deepEqual(platformRoute(place('https://app.test/?platform=&demo=&mode=club&industry=coffee'), false), { open: true, redirect: null })
  for (const industry of ['coffee', 'fashion', 'construction', 'company', 'expert']) assert.equal(platformRoute(place(`https://app.test/space?demo&industry=${industry}`), false).open, true, industry)
  // Неизвестная витрина открыла бы настоящий клуб мастера со входом в управление.
  assert.deepEqual(platformRoute(place('https://app.test/space?demo&industry=other'), false), { open: false, redirect: '/?demo=&industry=other' })
  assert.deepEqual(platformRoute(place('https://app.test/?platform&demo&industry=club#tgWebAppData=x'), false), { open: false, redirect: '/?demo=&industry=club#tgWebAppData=x' })
  assert.deepEqual(platformRoute(place('https://app.test/space'), true), { open: true, redirect: null })
  assert.deepEqual(platformRoute(place('https://app.test/?platform'), true), { open: true, redirect: null })
  assert.deepEqual(platformRoute(place('https://app.test/#/courses'), false), { open: false, redirect: null })
})

test('main.tsx подключает кит только через platformRoute и флаг сборки', async () => {
  const main = await readFile(new URL('../src/main.tsx', import.meta.url), 'utf8')
  assert.match(main, /platformRoute\(location, import\.meta\.env\.VITE_PLATFORM_ENABLED === 'true'\)/)
  assert.match(main, /history\.replaceState\(history\.state, '', platformEntry\.redirect\)/)
  assert.doesNotMatch(main, /\.has\('platform'\)|startsWith\('\/space'\)/)
})
