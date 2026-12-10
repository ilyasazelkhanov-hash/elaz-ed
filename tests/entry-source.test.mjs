import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {ENTRY_SOURCES, START_PARAM_LIMIT, cleanEntryCode, cleanEntryRoute, cleanEntryTag, entryRouteKind, splitEntrySource, withEntrySource} from '../src/lib/entry-source.ts'
import * as shared from '../supabase/functions/_shared/entry-sources.ts'
import * as client from '../src/lib/entry-source.ts'
import {ogPracticeCourses} from '../src/lib/og-practice.ts'
import {discoveryEvent, isWarmupStartParam, normalizeDiscoverySource, parseGuideStartParam} from '../src/lib/discovery-events.ts'
import {entryHashFromParam, outsideEntryLinks} from '../src/lib/outside-entry.ts'
import {beginnerGuides} from '../src/lib/beginner-content.ts'
import {cleanDiscoveryEvent} from '../supabase/functions/api/discovery-events.ts'
import {buildFreeStartPages} from '../scripts/free-start-prerender.mjs'
import {buildExpertPage, EXPERT_CONTENT} from '../scripts/expert-prerender.mjs'

const root = new URL('../', import.meta.url)
const tags = Object.keys(ENTRY_SOURCES)
const script = readFileSync(new URL('public/entry-source.js', root), 'utf8')
const directory = JSON.parse(readFileSync(new URL('content/ai-practice-2026-10-25/course-directory.json', root), 'utf8'))

/** Runs the page script against plain objects: no browser is needed to check which links it rewrites. */
function runPageScript({search = '', defaultTag = null, launch = null, hrefs}) {
 const links = hrefs.map(href => ({href, getAttribute() { return this.href }, setAttribute(_name, value) { this.href = value }}))
 const attributes = {'data-default': defaultTag, 'data-launch': launch}
 vm.runInNewContext(script, {
  URLSearchParams,
  location: {search},
  document: {currentScript: {getAttribute: name => attributes[name] ?? null}, querySelectorAll: () => links},
 })
 return links.map(link => link.href)
}
const plainSplit = param => ({param, tag: null, source: null, code: null})

test('the tag is split from the end of a start parameter and the route is left untouched', () => {
 assert.deepEqual(splitEntrySource('g_first-request_srcig'), {param: 'g_first-request', tag: 'ig', source: 'instagram', code: null})
 assert.deepEqual(splitEntrySource('open_courses_start_srcme'), {param: 'open_courses_start', tag: 'me', source: 'author_page', code: null})
 assert.deepEqual(splitEntrySource('g_warmup_r42_srctg'), {param: 'g_warmup_r42', tag: 'tg', source: 'telegram_channel', code: null})
 assert.deepEqual(splitEntrySource('srcyt'), {param: '', tag: 'yt', source: 'youtube', code: null})
 assert.deepEqual(splitEntrySource('l15_srctt'), {param: 'l15', tag: 'tt', source: 'tiktok', code: null})
 assert.deepEqual(splitEntrySource('open_courses_start_srcfb'), {param: 'open_courses_start', tag: 'fb', source: 'facebook', code: null})
 assert.deepEqual(splitEntrySource('g_warmup_srcta'), {param: 'g_warmup', tag: 'ta', source: 'telegram_ads', code: null})
 for (const plain of ['', 'g_first-request', 'l15_r7', 'srcig_l15', 'asrcig', 'g_first-request_SRCIG', 'open_courses_start_src', 'g_first-request_srcabcdefg', 'g_warmup_k12', 'g_warmup_k1234567', 'g_warmup_K3FA1', 'k3fa1_l15', 'courses', 'academy_CORE-000', 'advent', 'certifications']) {
  assert.deepEqual(splitEntrySource(plain), plainSplit(plain), plain)
 }
 for (const value of [null, undefined, 15, {}, ['srcig']]) assert.deepEqual(splitEntrySource(value), plainSplit(''))
})

test('an unknown label is removed before the route check and counts as an unknown source', () => {
 assert.deepEqual(splitEntrySource('open_courses_start_srcxx'), {param: 'open_courses_start', tag: null, source: 'unknown', code: null})
 assert.deepEqual(splitEntrySource('g_first-request_srcxx'), {param: 'g_first-request', tag: null, source: 'unknown', code: null})
 assert.deepEqual(splitEntrySource('g_srcigx'), {param: 'g', tag: null, source: 'unknown', code: null})
 assert.deepEqual(splitEntrySource('srcabcdef'), {param: '', tag: null, source: 'unknown', code: null})
 assert.deepEqual(splitEntrySource('g_warmup_srcli_k3fa1'), {param: 'g_warmup', tag: null, source: 'unknown', code: '3fa1'})
 assert.equal(entryHashFromParam(splitEntrySource('open_courses_start_srcxx').param), '#/courses/start')
})

test('a campaign code is split in either order, alone or with the tag', () => {
 assert.deepEqual(splitEntrySource('g_warmup_k3fa1'), {param: 'g_warmup', tag: null, source: null, code: '3fa1'})
 assert.deepEqual(splitEntrySource('g_warmup_srcig_k3fa1'), {param: 'g_warmup', tag: 'ig', source: 'instagram', code: '3fa1'})
 assert.deepEqual(splitEntrySource('g_warmup_k3fa1_srcig'), {param: 'g_warmup', tag: 'ig', source: 'instagram', code: '3fa1'})
 assert.deepEqual(splitEntrySource('g_warmup_r42_srcfb_kab12cd'), {param: 'g_warmup_r42', tag: 'fb', source: 'facebook', code: 'ab12cd'})
 assert.deepEqual(splitEntrySource('k3fa1'), {param: '', tag: null, source: null, code: '3fa1'})
 assert.deepEqual(splitEntrySource('srcig_k3fa1'), {param: '', tag: 'ig', source: 'instagram', code: '3fa1'})
 // Only one tag and one code are removed: a repeated suffix stays and the strict route check refuses it.
 assert.deepEqual(splitEntrySource('g_warmup_k3fa1_k9999'), {param: 'g_warmup_k3fa1', tag: null, source: null, code: '9999'})
 assert.deepEqual(splitEntrySource('g_warmup_srcig_srctg'), {param: 'g_warmup_srcig', tag: 'tg', source: 'telegram_channel', code: null})
})

test('routes survive the full matrix of tags, codes and unknown labels', () => {
 const routes = ['', 'g_warmup', 'g_warmup_r42', 'g_first-request', 'open_courses_start', 'open_courses_start_first-request', 'l15', 'l15_r7', 'c3', 'courses', 'advent', 'open_courses_og-practice']
 const labels = [...Object.keys(ENTRY_SOURCES), 'xx', 'li', null]
 for (const route of routes) for (const label of labels) for (const code of ['3fa1', 'ab12cd', null]) {
  const param = [route, label ? 'src' + label : '', code ? 'k' + code : ''].filter(Boolean).join('_')
  const split = splitEntrySource(param)
  assert.equal(split.param, route, param)
  assert.equal(split.code, code, param)
  assert.equal(split.tag, label && label in ENTRY_SOURCES ? label : null, param)
  assert.equal(split.source, label ? (ENTRY_SOURCES[label] ?? 'unknown') : null, param)
 }
 for (const param of ['g_warmup_srcfb', 'g_warmup_srcxx', 'g_warmup_k3fa1', 'g_warmup_srcig_k3fa1', 'g_warmup_r42_srcfb_k3fa1']) {
  assert.equal(isWarmupStartParam(splitEntrySource(param).param), true, param)
  assert.equal(entryHashFromParam(splitEntrySource(param).param), '#/courses/start/warmup', param)
 }
 assert.equal(entryHashFromParam(splitEntrySource('g_first-request_r7_srcxx').param), '#/courses/start/first-request')
 for (const param of ['g_warmup_srcfb', 'open_courses_start_srcxx', 'g_first-request_srcig_k3fa1']) assert.equal(entryHashFromParam(param), null, `${param}: the raw parameter is never a route`)
 for (const param of ['open_courses_start_srcxx', 'open_courses_start_srcfb', 'open_courses_start_k3fa1', 'open_courses_start_srcta_k3fa1']) assert.equal(entryHashFromParam(splitEntrySource(param).param), '#/courses/start', param)
})

test('a tag is added once and only when the parameter still fits the transport', () => {
 assert.equal(withEntrySource('g_first-request', 'ig'), 'g_first-request_srcig')
 assert.equal(withEntrySource('', 'me'), 'srcme')
 assert.equal(withEntrySource('g_first-request_srcig', 'tg'), 'g_first-request_srcig')
 assert.equal(withEntrySource('g_first-request', null), 'g_first-request')
 assert.equal(withEntrySource('g_first-request', 'xx'), 'g_first-request')
 assert.equal(withEntrySource('g_first-request', 'constructor'), 'g_first-request')
 const fits = 'a'.repeat(START_PARAM_LIMIT - 6), tooLong = 'a'.repeat(START_PARAM_LIMIT - 5)
 assert.equal(withEntrySource(fits, 'ig').length, START_PARAM_LIMIT)
 assert.equal(withEntrySource(tooLong, 'ig'), tooLong)
 for (const tag of tags) assert.deepEqual(splitEntrySource(withEntrySource('l15', tag)), {param: 'l15', tag, source: ENTRY_SOURCES[tag], code: null})
})

test('the code goes first when the limit is reached, the route is never cut', () => {
 assert.equal(withEntrySource('g_warmup', 'ig', '3fa1'), 'g_warmup_srcig_k3fa1')
 assert.equal(withEntrySource('g_warmup', null, '3fa1'), 'g_warmup_k3fa1')
 assert.equal(withEntrySource('', 'ig', '3fa1'), 'srcig_k3fa1')
 assert.equal(withEntrySource('', null, '3fa1'), 'k3fa1')
 assert.equal(withEntrySource('g_warmup', 'ig', 'BAD!'), 'g_warmup_srcig')
 assert.equal(withEntrySource('g_warmup', 'ig', '1234567'), 'g_warmup_srcig')
 assert.equal(withEntrySource('g_warmup_k3fa1', 'ig', '9999'), 'g_warmup_k3fa1', 'an existing code is kept')
 assert.equal(withEntrySource('g_warmup_srcxx', 'ig', '9999'), 'g_warmup_srcxx', 'an unknown label is not stacked over')
 // 64 = route + _srcig (6) + _kab12cd (8): every length between the cut points.
 for (let length = 40; length <= START_PARAM_LIMIT + 2; length += 1) {
  const route = 'open_' + 'a'.repeat(length - 5)
  const result = withEntrySource(route, 'ig', 'ab12cd')
  assert.ok(result.startsWith(route), `${length}: the route is kept whole`)
  assert.ok(result.length <= Math.max(START_PARAM_LIMIT, route.length), `${length}: within the limit`)
  const split = splitEntrySource(result)
  assert.equal(split.param, route)
  if (route.length + 14 <= START_PARAM_LIMIT) assert.deepEqual([split.tag, split.code], ['ig', 'ab12cd'], `${length}: both fit`)
  else if (route.length + 6 <= START_PARAM_LIMIT) assert.deepEqual([split.tag, split.code], ['ig', null], `${length}: the code goes first`)
  else assert.deepEqual([split.tag, split.code], [null, null], `${length}: then the tag`)
 }
})

test('one list of tags for the app and the Edge API; boot values are checked on the server', () => {
 assert.equal(client.ENTRY_SOURCES, shared.ENTRY_SOURCES)
 assert.equal(client.splitEntrySource, shared.splitEntrySource)
 assert.deepEqual(tags, ['ig', 'fb', 'tg', 'ta', 'me', 'yt', 'tt'])
 for (const tag of tags) assert.equal(cleanEntryTag(tag), tag)
 assert.equal(cleanEntryTag('unknown'), 'unknown')
 for (const value of ['instagram', 'IG', 'constructor', '__proto__', 'abcdefg', 'v-k', '', null, 7]) assert.equal(cleanEntryTag(value), null, String(value))
 // A newer app may know a tag this Edge does not: the entry still counts as tagged, never as direct.
 for (const value of ['vk', 'srcig', 'x1']) assert.equal(cleanEntryTag(value), 'unknown', value)
 for (const value of ['3fa1', 'ab12cd', 'test1']) assert.equal(cleanEntryCode(value), value)
 for (const value of ['3fa', '1234567', 'AB12', 'a-b1', '', null, 1234]) assert.equal(cleanEntryCode(value), null, String(value))
})

test('the stored route drops people and keeps only the parameter alphabet', () => {
 assert.equal(cleanEntryRoute('g_warmup_r42_srcig_k3fa1'), 'g_warmup')
 assert.equal(cleanEntryRoute('st12_l3'), 'l3')
 assert.equal(cleanEntryRoute('r42'), '')
 assert.equal(cleanEntryRoute('open_courses_og-practice_r2d2'), 'open_courses_og-practice_r2d2')
 assert.equal(cleanEntryRoute('g_warmup<script>'), null)
 assert.equal(cleanEntryRoute('a'.repeat(65)), null)
 assert.equal(cleanEntryRoute(42), null)
 const kinds = {'': 'home', g_warmup_r42: 'warmup', 'g_first-request_srcig': 'guide', open_courses_start_k3fa1: 'open', l15: 'post', c3: 'course', courses: 'courses', 'course_VC-101': 'courses', 'academy_CORE-000': 'academy', advent: 'advent', certifications: 'certifications', 'what?': 'other', zzz: 'other'}
 for (const [param, kind] of Object.entries(kinds)) assert.equal(entryRouteKind(param), kind, param)
})

test('strict route parsers reject a tagged parameter, so the tag must be removed first', () => {
 const guide = beginnerGuides[0].id
 assert.equal(parseGuideStartParam(`g_${guide}_srcig`), null)
 assert.equal(parseGuideStartParam(splitEntrySource(`g_${guide}_srcig`).param)?.guideId, guide)
 assert.equal(isWarmupStartParam('g_warmup_srcig'), false)
 assert.equal(isWarmupStartParam(splitEntrySource('g_warmup_srcig').param), true)
 assert.equal(entryHashFromParam(splitEntrySource('open_courses_start_srcme').param), '#/courses/start')
 // The server finds the inviter anywhere in the parameter, so the tag after it changes nothing.
 assert.equal(/(?:^|_)r(\d+)/.exec('g_warmup_r42_srcig')[1], '42')
 assert.equal(/(?:^|_)st(\d+)/.exec('g_warmup_srctg'), null)
})

test('no content identifier can be mistaken for a tag or a code', () => {
 const reserved = /^(?:src[a-z0-9]{1,6}|k[a-z0-9]{4,6})$/
 for (const guide of beginnerGuides) assert.doesNotMatch(guide.id, reserved)
 for (const course of [...directory, ...ogPracticeCourses]) {
  assert.doesNotMatch(course.key, reserved)
  for (const lesson of course.lessons) assert.doesNotMatch(lesson.key, reserved)
 }
 for (const word of ['courses', 'academy', 'advent', 'certifications', 'warmup', 'start', 'og-practice']) assert.doesNotMatch(word, reserved)
})

test('every tagged source is accepted by the client and by the server list, unknown values become direct', () => {
 for (const source of [...Object.values(ENTRY_SOURCES), 'unknown']) {
  assert.equal(normalizeDiscoverySource(source), source)
  assert.equal(discoveryEvent('discovery_open', {source}).props.source, source)
  assert.equal(cleanDiscoveryEvent({name: 'discovery_open', props: {source}}).props.source, source)
 }
 assert.equal(cleanDiscoveryEvent({name: 'discovery_open', props: {source: 'ig'}}).props.source, 'direct')
 assert.equal(cleanDiscoveryEvent({name: 'discovery_open', props: {source: 'facebook', campaign: 'private'}}).props.campaign, undefined)
 // The existing values keep working: the reports are grouped by them.
 for (const source of ['direct', 'telegram_guide', 'telegram_post', 'telegram_course', 'blog']) {
  assert.equal(cleanDiscoveryEvent({name: 'discovery_open', props: {source}}).props.source, source)
 }
})

test('the page script tags the bot links and keeps the tag across static pages', () => {
 const hrefs = ['https://t.me/elazart_bot?start=g_first-request', 'https://t.me/elazart_bot', '/start', '/start/warmup', '/?demo#/courses/start', 'https://t.me/elazart', 'https://t.me/OGCRE8R', 'https://t.me/elazart_bot?start=g_warmup_srctg', `https://t.me/elazart_bot?start=${'a'.repeat(60)}`, '//evil.example/start', '/start?next=1']
 assert.deepEqual(runPageScript({search: '?s=ig', hrefs}), [
  'https://t.me/elazart_bot?start=g_first-request_srcig', 'https://t.me/elazart_bot?start=srcig', '/start?s=ig', '/start/warmup?s=ig',
  '/?demo#/courses/start', 'https://t.me/elazart', 'https://t.me/OGCRE8R', 'https://t.me/elazart_bot?start=g_warmup_srctg', `https://t.me/elazart_bot?start=${'a'.repeat(60)}`, '//evil.example/start', '/start?next=1',
 ])
 assert.deepEqual(runPageScript({search: '', hrefs}), hrefs, 'no tag: nothing changes')
 assert.deepEqual(runPageScript({search: '?s=facebook', hrefs}), hrefs, 'unknown tag: nothing changes')
 assert.deepEqual(runPageScript({search: '?s=%3Cscript%3E', hrefs}), hrefs)
 assert.deepEqual(runPageScript({search: '?k=%3Cscript%3E', hrefs}), hrefs, 'a code outside the alphabet is ignored')
 assert.deepEqual(runPageScript({search: '?k=1234567', hrefs}), hrefs)
})

test('the warmup landing carries the tag and the campaign code into the bot link', () => {
 const hrefs = ['https://t.me/elazart_bot?start=g_warmup', 'https://t.me/elazart_bot', '/start', `https://t.me/elazart_bot?start=open_${'a'.repeat(47)}`, `https://t.me/elazart_bot?start=open_${'a'.repeat(53)}`, 'https://t.me/elazart_bot?start=g_warmup_k9999']
 assert.deepEqual(runPageScript({search: '?s=ig&k=3fa1', hrefs}), [
  'https://t.me/elazart_bot?start=g_warmup_srcig_k3fa1', 'https://t.me/elazart_bot?start=srcig_k3fa1', '/start?s=ig&k=3fa1',
  `https://t.me/elazart_bot?start=open_${'a'.repeat(47)}_srcig_k3fa1`, `https://t.me/elazart_bot?start=open_${'a'.repeat(53)}_srcig`, 'https://t.me/elazart_bot?start=g_warmup_k9999',
 ])
 assert.deepEqual(runPageScript({search: '?k=3fa1', hrefs: hrefs.slice(0, 3)}), ['https://t.me/elazart_bot?start=g_warmup_k3fa1', 'https://t.me/elazart_bot?start=k3fa1', '/start?k=3fa1'])
 // The app and ad_links accept lower case only, so a code typed in capitals is not lost on the way.
 assert.deepEqual(runPageScript({search: '?s=IG&k=3FA1', hrefs: hrefs.slice(0, 3)}), ['https://t.me/elazart_bot?start=g_warmup_srcig_k3fa1', 'https://t.me/elazart_bot?start=srcig_k3fa1', '/start?s=ig&k=3fa1'])
 assert.deepEqual(runPageScript({search: '?k=3f-a1', hrefs: hrefs.slice(0, 1)}), hrefs.slice(0, 1), 'a code outside the alphabet is dropped')
 for (const href of runPageScript({search: '?s=ig&k=ab12cd', hrefs})) {
  const start = /\?start=(.+)$/.exec(href)?.[1]
  if (start) assert.ok(start.length <= START_PARAM_LIMIT, href)
 }
})

test('utm_source names the platform only when there is no s', () => {
 const hrefs = ['https://t.me/elazart_bot?start=g_warmup', '/start']
 for (const [utm, tag] of [['instagram', 'ig'], ['ig', 'ig'], ['Instagram', 'ig'], ['facebook', 'fb'], ['fb', 'fb'], ['telegram', 'tg'], ['tg', 'tg']]) {
  assert.deepEqual(runPageScript({search: `?utm_source=${utm}&utm_campaign=dec_test&fbclid=abc123`, hrefs}), [`https://t.me/elazart_bot?start=g_warmup_src${tag}`, `/start?s=${tag}`], utm)
 }
 assert.deepEqual(runPageScript({search: '?s=tt&utm_source=instagram', hrefs}), ['https://t.me/elazart_bot?start=g_warmup_srctt', '/start?s=tt'], 's wins')
 assert.deepEqual(runPageScript({search: '?utm_source=newsletter', hrefs}), hrefs, 'an unknown utm_source changes nothing')
 assert.deepEqual(runPageScript({search: '?utm_source=constructor', hrefs}), hrefs)
 assert.deepEqual(runPageScript({search: '?utm_source=instagram&k=3fa1', hrefs}), ['https://t.me/elazart_bot?start=g_warmup_srcig_k3fa1', '/start?s=ig&k=3fa1'])
})

test('data-launch=startapp opens the Mini App directly, start stays the default', () => {
 const hrefs = ['https://t.me/elazart_bot?start=g_warmup', 'https://t.me/elazart_bot', '/start', 'https://t.me/OGCRE8R']
 assert.deepEqual(runPageScript({search: '?s=ig&k=3fa1', launch: 'startapp', hrefs}), ['https://t.me/elazart_bot?startapp=g_warmup_srcig_k3fa1', 'https://t.me/elazart_bot?startapp=srcig_k3fa1', '/start?s=ig&k=3fa1', 'https://t.me/OGCRE8R'])
 assert.deepEqual(runPageScript({launch: 'startapp', hrefs}), ['https://t.me/elazart_bot?startapp=g_warmup', 'https://t.me/elazart_bot?startapp', '/start', 'https://t.me/OGCRE8R'], 'without a tag the launch mode still applies')
 assert.deepEqual(runPageScript({launch: 'start', hrefs}), hrefs)
 assert.deepEqual(runPageScript({launch: 'other', hrefs}), hrefs)
})

test('the author page tags its own visitors, and a tag from the address wins', () => {
 const hrefs = ['/start', 'https://t.me/elazart_bot?start=open_courses_start']
 assert.deepEqual(runPageScript({defaultTag: 'me', hrefs}), ['/start?s=me', 'https://t.me/elazart_bot?start=open_courses_start_srcme'])
 assert.deepEqual(runPageScript({search: '?s=ig', defaultTag: 'me', hrefs}), ['/start?s=ig', 'https://t.me/elazart_bot?start=open_courses_start_srcig'])
 assert.deepEqual(runPageScript({search: '?s=nope', defaultTag: 'me', hrefs}), ['/start?s=me', 'https://t.me/elazart_bot?start=open_courses_start_srcme'])
 assert.deepEqual(runPageScript({defaultTag: 'nope', hrefs}), hrefs)
})

test('the script and the app agree on the tags, and every tagged page link is a parameter the app can route', () => {
 assert.match(script, new RegExp(`var TAGS = \\[${tags.map(tag => `'${tag}'`).join(', ')}\\]`))
 assert.match(script, new RegExp(`var LIMIT = ${START_PARAM_LIMIT}\\b`))
 assert.ok(script.includes(`var CODE = ${shared.ENTRY_CODE}`), 'the code alphabet is the shared one')
 const expert = buildExpertPage(JSON.parse(readFileSync(new URL(EXPERT_CONTENT, root), 'utf8')))
 const pages = [...buildFreeStartPages().values(), expert]
 for (const html of pages) {
  assert.equal((html.match(/<script defer src="\/entry-source\.js"/g) ?? []).length, 1)
  const hrefs = [...html.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(match => match[1])
  for (const tag of tags) for (const code of [null, 'ab12cd']) for (const href of runPageScript({search: `?s=${tag}${code ? '&k=' + code : ''}`, hrefs})) {
   const start = /^https:\/\/t\.me\/elazart_bot\?start=(.+)$/.exec(href)?.[1]
   if (!start) continue
   assert.ok(start.length <= START_PARAM_LIMIT, href)
   const split = splitEntrySource(start)
   assert.equal(split.tag, tag, href)
   assert.ok(entryHashFromParam(split.param) || parseGuideStartParam(split.param) || isWarmupStartParam(split.param), `${href}: the app cannot route ${split.param}`)
  }
 }
 assert.match(expert, /<script defer src="\/entry-source\.js" data-default="me"><\/script>/)
 assert.doesNotMatch([...buildFreeStartPages().values()][0], /data-default/)
})

test('a browser visitor outside Telegram keeps the tag on the way back into Telegram', () => {
 const at = search => outsideEntryLinks({hash: '', pathname: '/', search})
 assert.equal(at('?sp=g_first-request_srcig').telegram, 'https://t.me/elazart_bot?start=open_courses_start_first-request_srcig')
 assert.equal(at('?sp=g_first-request_srcig').demo, '/?demo#/courses/start/first-request')
 assert.equal(at('?sp=g_first-request').telegram, 'https://t.me/elazart_bot?start=open_courses_start_first-request')
 assert.equal(at('?sp=srcig').telegram, 'https://t.me/elazart_bot')
 assert.equal(at('?sp=g_warmup_srcig_k3fa1').telegram, 'https://t.me/elazart_bot?start=open_courses_start_warmup_srcig_k3fa1')
 assert.equal(at('?sp=g_warmup_srcxx').telegram, 'https://t.me/elazart_bot?start=open_courses_start_warmup', 'an unknown label is dropped, the route stays')
})
