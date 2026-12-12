import test from 'node:test'
import assert from 'node:assert/strict'
import {access, mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises'
import {readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {runInNewContext} from 'node:vm'
import {buildExpertPage, buildRobots, buildSitemap, checkExpert, SHOTS, EXPERT_CONTENT, EXPERT_PATH, prerenderExpert, publicPagePaths} from '../scripts/expert-prerender.mjs'
import {buildFreeStartPages} from '../scripts/free-start-prerender.mjs'
import {scanText} from '../scripts/copy-slop.mjs'

const root = new URL('../', import.meta.url)
const SITE = 'https://elaz-ed.vercel.app'
const content = JSON.parse(readFileSync(new URL(EXPERT_CONTENT, root), 'utf8'))
const html = buildExpertPage(content, {siteUrl: SITE})
const meta = (page, key) => page.match(new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`))?.[1]
const visible = page => page.slice(page.indexOf('<main>')).replace(/<[^>]+>/g, ' ')
const sampleCase = {title: 'Клуб для школы <b>дизайна</b>', client: 'Школа & партнёры', result: 'Запустили приложение за три недели.'}

test('the author page carries a complete link preview and one canonical address', () => {
 assert.match(html, /^<!doctype html>\n<html lang="ru">/)
 const title = html.match(/<title>([^<]+)<\/title>/)[1]
 assert.equal(title, `${content.name}: ${content.tagline} · OG CRE8R²`)
 assert.equal(meta(html, 'description'), content.description)
 assert.ok(content.description.length >= 60 && content.description.length <= 200)
 assert.equal(meta(html, 'og:description'), content.description)
 assert.equal(meta(html, 'og:type'), 'profile')
 assert.equal(meta(html, 'og:url'), SITE + EXPERT_PATH)
 assert.equal(html.match(/<link rel="canonical" href="([^"]+)"/)[1], SITE + EXPERT_PATH)
 assert.equal((html.match(/rel="canonical"/g) ?? []).length, 1)
 assert.equal(meta(html, 'og:image'), `${SITE}/og/ilyas.png`)
 assert.equal(meta(html, 'og:image:width'), '1200'); assert.equal(meta(html, 'og:image:height'), '630')
 assert.equal(meta(html, 'twitter:card'), 'summary_large_image')
})

test('the page works without JavaScript, links only to known addresses and follows the copy rules', () => {
 const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
 // 10 December 2026: the page became a one-offer landing for teams. The learner scene and the brief form left it,
 // the only script of its own shows the phone dock with the same single action.
 assert.equal(scripts.length, 3)
 assert.match(scripts[0][1], /type="application\/ld\+json"/)
 assert.equal(scripts[1][1], ' defer src="/entry-source.js" data-default="me"'); assert.equal(scripts[1][2], '')
 assert.deepEqual(scripts.slice(2).map(script => script[1]), [' defer src="/expert/ilyas.js"'])
 assert.doesNotMatch(html, /data-og-scene|data-og-brief/)
 const data = JSON.parse(scripts[0][2])
 assert.equal(data['@type'], 'ProfilePage'); assert.equal(data.mainEntity['@type'], 'Person'); assert.equal(data.mainEntity.name, content.name)
 for (const link of data.mainEntity.sameAs ?? []) assert.match(link, /^https:\/\/t\.me\/(?:OGCRE8R|elazart)$/)
 assert.doesNotMatch(html, /\son[a-z]+=|javascript:|<iframe|https?:\/\/(?!elaz-ed\.vercel\.app|t\.me\/(?:elazart_bot|OGCRE8R|elazart)\b|schema\.org)/)
 const publicPages = new Set([EXPERT_PATH, ...buildFreeStartPages().keys()])
 const demos = new Set([
  '/?platform=&amp;demo=&amp;mode=club&amp;industry=coffee',
  '/?platform=&amp;demo=&amp;mode=team&amp;industry=company',
  '/?platform=&amp;demo=&amp;mode=academy&amp;industry=expert',
 ])
 const links = [...html.slice(html.indexOf('<main>')).matchAll(/<a\b[^>]*href="([^"]+)"([^>]*)>/g)]
 assert.ok(links.length >= 4)
 for (const [, href, rest] of links) {
  if (href.startsWith('#')) assert.ok(html.includes(`id="${href.slice(1)}"`), `missing target ${href}`)
  else if (href.startsWith('/')) assert.ok(publicPages.has(href) || demos.has(href), `${href} is not a public page`)
  else { assert.match(href, /^https:\/\/t\.me\/(?:elazart_bot|OGCRE8R|elazart)(?:\?start=[\w-]+)?$/); assert.match(rest, /rel="noopener"/) }
 }
 assert.deepEqual(new Set(links.map(link => link[1]).filter(href => href.startsWith('/?platform='))), demos)
 assert.equal((html.match(/<h1>/g) ?? []).length, 1)
 assert.doesNotMatch(html, /[—–]/, 'long dash')
 assert.deepEqual(scanText(visible(html)).hits, [])
 assert.doesNotMatch(html, /Тренировки не ставят оценку/, 'the training note belongs to the free start pages')
 assert.ok(html.includes(`<p class="note">${content.note}</p>`))
})

test('one action: the main button repeats in the hero, the final block and the phone dock, the learner link stays secondary', () => {
 const buttons = [...html.matchAll(/<a class="btn main[^"]*" href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(match => `${match[1]} ${match[2]}`)
 assert.deepEqual(buttons, Array(3).fill(`${content.primary.href} ${content.primary.label}`))
 assert.doesNotMatch(html, /class="btn alt"/)
 assert.equal((html.match(new RegExp(`href="${content.secondary.href}"`, 'g')) ?? []).length, 1)
 assert.match(html, /<div class="xp-dock" data-xp-dock hidden>/)
 assert.equal((html.match(/data-xp-cta/g) ?? []).length, 2)
 // A single real screen follows the offer and contact. The pilot target is a separate example.
 const hero = html.slice(html.indexOf('<header class="xp-hero">'), html.indexOf('</header>'))
 assert.ok(hero.indexOf('<h1>') < hero.indexOf('data-xp-cta') && hero.indexOf('data-xp-cta') < hero.indexOf('xp-stage'))
 assert.equal((hero.match(/<img src="\/expert\/shots\/[a-z]+\.webp"/g) ?? []).length, content.hero.shots.length)
 assert.ok(html.indexOf('</header>') < html.indexOf('xp-plan'))
 assert.match(html.slice(html.indexOf('xp-plan')), /Пример пилота/)
 for (const offer of content.offers) assert.ok(html.includes(`<span class="xp-term">${offer.term}</span>`))
 assert.doesNotMatch(visible(html), /₸|\$|руб/, 'prices are discussed in person')
})

test('cases appear only when the content file lists them, and nothing is shown for an empty list', () => {
 const without = buildExpertPage({...content, cases: []}, {siteUrl: SITE})
 assert.ok(!without.includes(`>${content.casesTitle}</h2>`))
 const withCase = buildExpertPage({...content, cases: [sampleCase]}, {siteUrl: SITE})
 assert.ok(withCase.includes(`<h2 id="xp-cases">${content.casesTitle}</h2>`))
 assert.ok(withCase.includes('<p class="xp-kicker">Школа &amp; партнёры</p><h3>Клуб для школы &lt;b&gt;дизайна&lt;/b&gt;</h3><p>Запустили приложение за три недели.</p>'))
 assert.doesNotMatch(visible(withCase), /[<>]/)
 // Optional blocks disappear together with their headings.
 const bare = buildExpertPage({...content, pains: [], proofFacts: [], faq: [], cases: [], demos: [], organizations: [], hero: {...content.hero, example: null}})
 assert.ok(!bare.includes('class="xp-facts"') && !bare.includes(`>${content.faqTitle}</h2>`) && !bare.includes(`>${content.painsTitle}</h2>`) && !bare.includes('xp-plan'))
 assert.equal((bare.match(/<h2 /g) ?? []).length, 3)
})

test('the organizations section lists each name once and expands without JavaScript', () => {
 const block = html.match(/<section[^>]*aria-labelledby="xp-organizations"[\s\S]*?<\/section>/)?.[0]
 assert.ok(block)
 assert.equal(content.organizations.length, 29)
 assert.equal((block.match(/<li>/g) ?? []).length, 29)
 assert.equal(new Set([...block.matchAll(/<span>([^<]+)<\/span><\/li>/g)].map(match => match[1])).size, 29)
 assert.match(block, /<details class="xp-org-more"><summary>Все организации \(29\)<\/summary>/)
 assert.ok(block.indexOf('BCC HUB') < block.indexOf('<details'))
 assert.ok(block.indexOf('Documentolog') > block.indexOf('<details'))
 assert.doesNotMatch(block, /<a\b/)
 const logos = [...block.matchAll(/<img src="(\/expert\/partners\/[a-z0-9-]+\.webp)" alt=""[^>]*loading="lazy"/g)]
 assert.equal(logos.length, 27)
 assert.equal(new Set(logos.map(match => match[1])).size, 27)
 for (const [, src] of logos) assert.ok(readFileSync(new URL('../public' + src, import.meta.url)).length > 0)
 assert.match(block, /<li><span>QADAM<\/span><\/li>/)
 assert.match(block, /<li><span>Арт-студия MiA<\/span><\/li>/)
 assert.throws(() => buildExpertPage({...content, organizationLogos: {'BCC HUB': {file: '../other.webp'}}}), /invalid organization logo/)
 const custom = buildExpertPage({...content, organizations: ['<b>Студия</b>', '<b>Студия</b>']})
 assert.match(custom, /<li><span>&lt;b&gt;Студия&lt;\/b&gt;<\/span><\/li>/)
 assert.doesNotMatch(custom, /xp-org-more/)
 assert.doesNotMatch(buildExpertPage({...content, organizations: []}), /xp-organizations/)
})

test('a broken or unsafe content file stops the build', () => {
 assert.doesNotThrow(() => checkExpert(content))
 const broken = change => () => checkExpert({...structuredClone(content), ...change})
 assert.throws(broken({name: ''}), /name must be a non-empty string/)
 assert.throws(broken({description: 'Коротко'}), /at least 60 characters/)
 assert.throws(broken({description: 'д'.repeat(201)}), /longer than 200/)
 assert.throws(broken({offers: []}), /offers must have from 1 to 4 items/)
 assert.throws(broken({cases: [{title: 'Без результата'}]}), /cases\[0\]\.result/)
 assert.throws(broken({demos: [{id: 'unlisted'}]}), /known demo/)
 for (const href of ['https://example.com', 'https://t.me/someone_else', 'http://t.me/elazart', 'javascript:alert(1)', '//evil.example', '/start?next=//evil', 'https://t.me/elazart/../x']) {
  assert.throws(broken({secondary: {label: 'Написать', href}}), /local path or a known Telegram address/, href)
 }
 assert.doesNotThrow(broken({primary: {label: 'Открыть в Telegram', href: 'https://t.me/elazart_bot?start=open_courses_start'}}))
})

test('without a known address the links stay root-relative and no sitemap is written', async () => {
 const local = buildExpertPage(content)
 assert.equal(meta(local, 'og:image'), '/og/ilyas.png'); assert.equal(meta(local, 'og:url'), EXPERT_PATH)
 const dist = await mkdtemp(path.join(tmpdir(), 'expert-'))
 assert.deepEqual(await prerenderExpert({distDir: dist, siteUrl: ''}), {pages: 1, sitemap: 0})
 assert.equal(await readFile(path.join(dist, 'ilyas', 'index.html'), 'utf8'), local)
 await assert.rejects(access(path.join(dist, 'sitemap.xml')))
 await assert.rejects(access(path.join(dist, 'robots.txt')))
})

test('the sitemap lists exactly the prerendered public pages of the build', async () => {
 const dist = await mkdtemp(path.join(tmpdir(), 'expert-'))
 for (const folder of ['start', 'start/warmup', 'courses', 'courses/BI-101', 'learning/demo-qa', 'assets']) {
  await mkdir(path.join(dist, folder), {recursive: true})
  await writeFile(path.join(dist, folder, 'index.html'), '<!doctype html>')
 }
 await writeFile(path.join(dist, 'index.html'), '<!doctype html>')
 assert.deepEqual(await prerenderExpert({distDir: dist, siteUrl: SITE}), {pages: 1, sitemap: 3})
 // The Academy catalog is built but stays out of the sitemap: it carries noindex.
 const expected = ['/ilyas', '/start', '/start/warmup']
 assert.deepEqual(await publicPagePaths(dist), expected)
 const sitemap = await readFile(path.join(dist, 'sitemap.xml'), 'utf8')
 assert.equal(sitemap, buildSitemap(expected, SITE))
 assert.deepEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]), expected.map(pathname => SITE + pathname))
 assert.doesNotMatch(sitemap, /courses|demo-qa|assets|<loc>https:\/\/elaz-ed\.vercel\.app\/?<\/loc>/)
 assert.equal(await readFile(path.join(dist, 'robots.txt'), 'utf8'), buildRobots(SITE))
 assert.equal(buildRobots(SITE), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`)
 assert.equal(await readFile(path.join(dist, 'ilyas', 'index.html'), 'utf8'), html)
})

test('hosting serves the public author page with an explicit static rewrite', () => {
 const {rewrites} = JSON.parse(readFileSync(new URL('vercel.json', root), 'utf8'))
 const sources = rewrites.map(rule => rule.source)
 const index = sources.indexOf(EXPERT_PATH)
 assert.ok(index >= 0)
 assert.equal(rewrites[index].destination, `${EXPERT_PATH}/index.html`)
})

test('the scene and brief can be removed independently from the author page', () => {
 for (const id of ['scene', 'brief']) {
  const other = id === 'scene' ? 'brief' : 'scene'
  const page = buildExpertPage({...content, modules: [id]}, {siteUrl: SITE})
  assert.ok(page.includes(`/expert/${id}.js`))
  assert.ok(!page.includes(`/expert/${other}.js`))
  assert.ok(page.includes(`data-og-${id}`))
  assert.ok(!page.includes(`data-og-${other}`))
  assert.ok(page.includes(`href="${content.primary.href}"`))
 }
 assert.throws(() => checkExpert({...content, modules: ['constructor']}), /unknown studio module/)
})

test('the composition question gives feedback for both choices and keeps the free exercise', () => {
 const modules = buildExpertPage({...content, modules: ['scene']}, {siteUrl: SITE})
 assert.match(modules, /<legend>Какой кадр выбрать, если зритель на телефоне должен разглядеть экран\?<\/legend>/)
 assert.match(modules, /value="wide"><label/)
 assert.match(modules, /value="detail"><label/)
 assert.match(modules, /data-og-shot-feedback="wide">Общий план знакомит с темой/)
 assert.match(modules, /data-og-shot-feedback="detail">Для деталей лучше акцент на экране/)
 assert.match(modules, /data-og-shot-status role="status"/)
 assert.match(modules, /href="\/start\/image-brief">Сделать самому/)
})

const setupBrief = clipboard => {
 const script = readFileSync(new URL('public/expert/brief.js', root), 'utf8')
 const events = {}, buttonEvents = {}, navigation = []
 const task = {value: '  Проверь на телефоне.\nОставь пример.  '}, type = {value: 'Клуб'}
 const status = {textContent: ''}
 const manualText = {value: '', focused: false, selected: false, focus() { this.focused = true }, select() { this.selected = true }}
 const manual = {hidden: true, querySelector: () => manualText}
 const button = {addEventListener: (name, callback) => { buttonEvents[name] = callback }}
 const elements = {'[data-og-brief-copy]': button, '[data-og-brief-manual]': manual, '[data-og-brief-status]': status}
 const form = {
  elements: {task, type}, hidden: true, dataset: {contact: 'https://t.me/elazart'},
  querySelector: selector => elements[selector],
  reportValidity: () => Boolean(task.value && type.value),
  addEventListener: (name, callback) => { events[name] = callback },
 }
 runInNewContext(script, {document: {querySelector: () => form}, navigator: {clipboard}, URL, location: {assign: value => navigation.push(value)}})
 return {form, task, navigation, status, manual, manualText, copy: buttonEvents.click, events}
}

test('copy and Telegram use the same validated multiline brief without automatic navigation on copy', async () => {
 const clipboard = {written: [], writeText(text) { this.written.push(text) }}
 const {form, task, navigation, status, copy, events} = setupBrief(clipboard)
 assert.equal(form.hidden, false)
 await copy()
 assert.equal(navigation.length, 0)
 assert.equal(status.textContent, 'Бриф скопирован.')
 const copied = clipboard.written[0]
 assert.match(copied, /Проект: Клуб\nЗадача: Проверь на телефоне\.\nОставь пример\.$/)
 events.submit({preventDefault() {}})
 assert.equal(navigation[0].origin + navigation[0].pathname, 'https://t.me/elazart')
 assert.equal(navigation[0].searchParams.get('text'), copied)
 task.value = '   '
 await copy()
 assert.equal(clipboard.written.length, 1)
 assert.equal(navigation.length, 1)
})

test('clipboard failure offers selected text and an edit clears the stale manual copy', async () => {
 const modules = buildExpertPage({...content, modules: ['brief']}, {siteUrl: SITE})
 assert.match(modules, /type="button" data-og-brief-copy>Скопировать бриф/)
 assert.match(modules, /for="og-brief-text">Текст брифа для ручного копирования/)
 assert.match(modules, /data-og-brief-status role="status"/)
 const {manual, manualText, status, task, navigation, copy, events} = setupBrief({async writeText() { throw new Error('denied') }})
 await copy()
 assert.equal(manual.hidden, false)
 assert.equal(manualText.focused, true)
 assert.equal(manualText.selected, true)
 assert.match(manualText.value, /Проект: Клуб\nЗадача: Проверь на телефоне\.\nОставь пример\.$/)
 assert.match(status.textContent, /скопировать не удалось/)
 task.value = 'Другой бриф'
 events.input({target: task})
 assert.equal(manual.hidden, true)
 assert.equal(manualText.value, '')
 assert.equal(status.textContent, '')
 assert.equal(navigation.length, 0)
})

test('the dock does not hide a focused contact link and never animates text', () => {
 const script = readFileSync(new URL('public/expert/ilyas.js', root), 'utf8')
 const hero = {}, final = {}, telephone = {}
 let observe, afterFocus, delayed
 const dock = {
  hidden: true,
  contains: node => node === telephone,
  addEventListener: (event, fn) => { assert.equal(event, 'focusout'); afterFocus = fn },
 }
 const document = {querySelector: () => dock, querySelectorAll: () => [hero, final], activeElement: null}
 class IntersectionObserver { constructor(fn) { observe = fn } observe() {} }
 runInNewContext(script, {document, window: {IntersectionObserver, setTimeout: fn => { delayed = fn }}, Set})
 observe([{target: hero, isIntersecting: true}, {target: final, isIntersecting: false}])
 assert.equal(dock.hidden, true)
 observe([{target: hero, isIntersecting: false}])
 assert.equal(dock.hidden, false)
 document.activeElement = telephone
 observe([{target: final, isIntersecting: true}])
 assert.equal(dock.hidden, false)
 afterFocus()
 document.activeElement = null
 delayed()
 assert.equal(dock.hidden, true)
 assert.doesNotMatch(script, /requestAnimationFrame|innerHTML|textContent/)
})

test('proof facts and headline start complete; experience, demo and logos are distinct', () => {
 assert.ok(html.includes(`<h1>${content.hero.title}</h1>`))
 assert.doesNotMatch(html, /data-xp-count|data-xp-reveal|xp-marquee/)
 assert.equal((html.match(/fetchpriority="high"/g) ?? []).length, 1)
 for (const fact of content.proofFacts) assert.ok(html.includes(`<b>${fact.value}</b><span>${fact.label}</span>`))
 assert.ok(html.includes('>@elazart</p>'))
 const order = ['pains', 'offers', 'proof', 'cases', 'demos', 'organizations', 'faq', 'final']
 const positions = order.map(id => html.indexOf(`id="xp-${id}"`))
 assert.ok(positions.every((position, i) => position >= 0 && (i === 0 || position > positions[i - 1])))
})
test('the feature ribbon has a static list, an ignored duplicate and an optional accessible switch', () => {
 assert.match(html, /<ul aria-label="Что внутри OG CRE8R²"><li>Telegram Mini App<\/li>/)
 assert.match(html, /<ul class="xp-ribbon-copy" aria-hidden="true">/)
 assert.match(html, /<button class="xp-ribbon-toggle" type="button" aria-pressed="true" aria-label="Движение ленты" hidden>/)
 const css = readFileSync(new URL('public/expert/ilyas.css', root), 'utf8')
 assert.match(css, /prefers-reduced-motion:no-preference/)
 assert.match(css, /animation-play-state:paused/)
})

test('every screenshot on the page exists, has its size and a text alternative where it is not decorative', () => {
 for (const [, id, rest] of html.matchAll(/<img src="\/expert\/shots\/([a-z]+)\.webp"([^>]*)>/g)) {
  assert.ok(SHOTS.has(id)); readFileSync(new URL(`public/expert/shots/${id}.webp`, root))
  assert.match(rest, /width="585" height="1266"/)
 }
 const outside = html.slice(html.indexOf('</header>'))
 assert.match(html, /alt="Главная OG CRE8R²:/)
 assert.equal((outside.match(/aria-label="Открыть демо: /g) ?? []).length, 3)
 assert.throws(() => checkExpert({...content, hero: {...content.hero, shots: ['../secret']}}), /known screenshot/)
 assert.throws(() => checkExpert({...content, demos: [{...content.demos[0], shot: 'nope'}]}), /known screenshot/)
})
