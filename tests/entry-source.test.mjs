import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {ENTRY_SOURCES, START_PARAM_LIMIT, splitEntrySource, withEntrySource} from '../src/lib/entry-source.ts'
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
function runPageScript({search = '', defaultTag = null, hrefs}) {
 const links = hrefs.map(href => ({href, getAttribute() { return this.href }, setAttribute(_name, value) { this.href = value }}))
 vm.runInNewContext(script, {
  URLSearchParams,
  location: {search},
  document: {currentScript: {getAttribute: name => name === 'data-default' ? defaultTag : null}, querySelectorAll: () => links},
 })
 return links.map(link => link.href)
}

test('the tag is split from the end of a start parameter and the route is left untouched', () => {
 assert.deepEqual(splitEntrySource('g_first-request_srcig'), {param: 'g_first-request', tag: 'ig', source: 'instagram'})
 assert.deepEqual(splitEntrySource('open_courses_start_srcme'), {param: 'open_courses_start', tag: 'me', source: 'author_page'})
 assert.deepEqual(splitEntrySource('g_warmup_r42_srctg'), {param: 'g_warmup_r42', tag: 'tg', source: 'telegram_channel'})
 assert.deepEqual(splitEntrySource('srcyt'), {param: '', tag: 'yt', source: 'youtube'})
 assert.deepEqual(splitEntrySource('l15_srctt'), {param: 'l15', tag: 'tt', source: 'tiktok'})
 for (const plain of ['', 'g_first-request', 'l15_r7', 'srcig_l15', 'g_srcigx', 'asrcig', 'g_first-request_srcxx', 'g_first-request_SRCIG', 'open_courses_start_src']) {
  assert.deepEqual(splitEntrySource(plain), {param: plain, tag: null, source: null}, plain)
 }
 for (const value of [null, undefined, 15, {}, ['srcig']]) assert.deepEqual(splitEntrySource(value), {param: '', tag: null, source: null})
})

test('a tag is added once and only when the parameter still fits the transport', () => {
 assert.equal(withEntrySource('g_first-request', 'ig'), 'g_first-request_srcig')
 assert.equal(withEntrySource('', 'me'), 'srcme')
 assert.equal(withEntrySource('g_first-request_srcig', 'tg'), 'g_first-request_srcig')
 assert.equal(withEntrySource('g_first-request', null), 'g_first-request')
 assert.equal(withEntrySource('g_first-request', 'xx'), 'g_first-request')
 const fits = 'a'.repeat(START_PARAM_LIMIT - 6), tooLong = 'a'.repeat(START_PARAM_LIMIT - 5)
 assert.equal(withEntrySource(fits, 'ig').length, START_PARAM_LIMIT)
 assert.equal(withEntrySource(tooLong, 'ig'), tooLong)
 for (const tag of tags) assert.deepEqual(splitEntrySource(withEntrySource('l15', tag)), {param: 'l15', tag, source: ENTRY_SOURCES[tag]})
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

test('no content identifier can be mistaken for a tag', () => {
 const reserved = /^src(?:ig|tg|me|yt|tt)$/
 for (const guide of beginnerGuides) assert.doesNotMatch(guide.id, reserved)
 for (const course of directory) {
  assert.doesNotMatch(course.key, reserved)
  for (const lesson of course.lessons) assert.doesNotMatch(lesson.key, reserved)
 }
})

test('every tagged source is accepted by the client and by the server list, unknown values become direct', () => {
 assert.deepEqual(tags, ['ig', 'tg', 'me', 'yt', 'tt'])
 for (const source of Object.values(ENTRY_SOURCES)) {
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
 const expert = buildExpertPage(JSON.parse(readFileSync(new URL(EXPERT_CONTENT, root), 'utf8')))
 const pages = [...buildFreeStartPages().values(), expert]
 for (const html of pages) {
  assert.equal((html.match(/<script defer src="\/entry-source\.js"/g) ?? []).length, 1)
  const hrefs = [...html.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(match => match[1])
  for (const tag of tags) for (const href of runPageScript({search: `?s=${tag}`, hrefs})) {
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
})
