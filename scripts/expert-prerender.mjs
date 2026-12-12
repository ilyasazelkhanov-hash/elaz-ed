// Static page about the author, plus sitemap.xml and robots.txt for the pages that are already public.
// Every statement on the page comes from content/expert/ilyas.json: an empty list hides its section,
// so the page never shows a case or a fact that the owner has not written down.
import {mkdir, readFile, readdir, writeFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {e, origin, page} from './free-start-prerender.mjs'

import {studioModules} from './expert-modules/studio.mjs'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
export const EXPERT_PATH = '/ilyas'
export const EXPERT_CONTENT = 'content/expert/ilyas.json'
/** Folders of dist that hold prerendered public pages. The app shell and demo pages are not listed.
 * The Academy catalog (/courses) is not listed either: it is a plan that is not released to learners,
 * so its pages carry noindex and stay out of the sitemap. Decision of 10 December 2026, see the roadmap. */
export const PUBLIC_ROOTS = ['start', 'ilyas']

const TELEGRAM = /^https:\/\/t\.me\/(?:elazart_bot|OGCRE8R|elazart)(?:\?start=[\w-]{1,64})?$/
const LOCAL = /^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/
const demoLinks = new Map([
 ['coffee', '/?platform=&demo=&mode=club&industry=coffee'],
 ['company', '/?platform=&demo=&mode=team&industry=company'],
 ['expert', '/?platform=&demo=&mode=academy&industry=expert'],
])
/** Real phone screenshots of OG CRE8R² and its demos, public/expert/shots/<id>.webp, 585×1266. */
export const SHOTS = new Set(['home', 'courses', 'start', 'coffee', 'team', 'academy'])
const shot = (value, name) => {
 if (typeof value !== 'string' || !SHOTS.has(value)) throw new Error(`Expert page: ${name} must name a known screenshot`)
 return value
}
const text = (value, name, max) => {
 if (typeof value !== 'string' || !value.trim()) throw new Error(`Expert page: ${name} must be a non-empty string`)
 if (value.length > max) throw new Error(`Expert page: ${name} is longer than ${max} characters`)
 return value.trim()
}
const href = (value, name) => {
 if (typeof value !== 'string' || !(TELEGRAM.test(value) || LOCAL.test(value))) throw new Error(`Expert page: ${name} must be a local path or a known Telegram address`)
 return value
}
const list = (value, name, min, max) => {
 if (!Array.isArray(value) || value.length < min || value.length > max) throw new Error(`Expert page: ${name} must have from ${min} to ${max} items`)
 return value
}
const button = (value, name) => ({label: text(value?.label, `${name}.label`, 40), href: href(value?.href, `${name}.href`)})

const organizationLogos = (source, names) => {
 const result = Object.create(null)
 for (const name of names) {
  const logo = Object.hasOwn(source ?? {}, name) ? source[name] : null
  if (logo == null) continue
  if (typeof logo.file !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*\.webp$/.test(logo.file) || (logo.dark != null && typeof logo.dark !== 'boolean')) throw new Error('Expert page: invalid organization logo')
  result[name] = {file: logo.file, dark: logo.dark === true}
 }
 return result
}

/** Returns a checked copy of the content file or throws: a broken page must stop the build, not reach the site. */
export function checkExpert(source) {
 const modules = [...new Set(list(source?.modules ?? [], 'modules', 0, 2))]
 for (const id of modules) {
  if (typeof id !== 'string' || !Object.hasOwn(studioModules, id)) throw new Error('Expert page: unknown studio module')
 }
 const description = text(source?.description, 'description', 200)
 if (description.length < 60) throw new Error('Expert page: description must be at least 60 characters for a link preview')
 const demos = list(source.demos ?? [], 'demos', 0, demoLinks.size).map((item, index) => {
  const field = 'demos[' + index + ']'
  if (!demoLinks.has(item?.id)) throw new Error('Expert page: ' + field + ' must reference a known demo')
  return {id: item.id, label: text(item.label, field + '.label', 40), text: text(item.text, field + '.text', 200), shot: item.shot == null ? '' : shot(item.shot, field + '.shot')}
 })
 const hero = source.hero, example = hero?.example
 const organizations = [...new Set(list(source.organizations ?? [], 'organizations', 0, 60).map((name, index) => text(name, 'organizations[' + index + ']', 80)))]
 return {
  modules,
  name: text(source.name, 'name', 60),
  tagline: text(source.tagline, 'tagline', 60),
  description,
  // The first sentence is also the author line on course pages in the app (src/lib/course-page.ts).
  lead: text(source.lead, 'lead', 400),
  hero: {
   eyebrow: text(hero?.eyebrow, 'hero.eyebrow', 60),
   title: text(hero?.title, 'hero.title', 90),
   text: text(hero?.text, 'hero.text', 260),
   shots: list(hero?.shots ?? [], 'hero.shots', 0, 1).map((item, index) => shot(item, `hero.shots[${index}]`)),
   example: example == null ? null : {
    label: text(example.label, 'hero.example.label', 60),
    process: text(example.process, 'hero.example.process', 60),
    before: text(example.before, 'hero.example.before', 40),
    after: text(example.after, 'hero.example.after', 40),
    measure: text(example.measure, 'hero.example.measure', 60),
   },
  },
  primary: button(source.primary, 'primary'),
  secondary: button(source.secondary, 'secondary'),
  painsTitle: text(source.painsTitle, 'painsTitle', 60),
  pains: list(source.pains ?? [], 'pains', 0, 4).map((item, index) => text(item, `pains[${index}]`, 140)),
  offersTitle: text(source.offersTitle, 'offersTitle', 60),
  offers: list(source.offers, 'offers', 1, 4).map((item, index) => ({
   title: text(item?.title, `offers[${index}].title`, 60),
   who: text(item?.who, `offers[${index}].who`, 100),
   text: text(item?.text, `offers[${index}].text`, 240),
   term: text(item?.term, `offers[${index}].term`, 30),
  })),
  offersNote: source.offersNote == null ? '' : text(source.offersNote, 'offersNote', 200),
  proofTitle: text(source.proofTitle, 'proofTitle', 60),
  proofText: text(source.proofText, 'proofText', 400),
  proofFacts: list(source.proofFacts ?? [], 'proofFacts', 0, 4).map((item, index) => ({
   value: text(item?.value, `proofFacts[${index}].value`, 8), label: text(item?.label, `proofFacts[${index}].label`, 60),
  })),
  proofScreens: list(source.proofScreens ?? [], 'proofScreens', 0, 4).map((item, index) => ({shot: shot(item?.shot, `proofScreens[${index}].shot`), caption: text(item?.caption, `proofScreens[${index}].caption`, 60)})),
  proofLink: source.proofLink == null ? null : button(source.proofLink, 'proofLink'),
  organizations,
  organizationLogos: organizationLogos(source.organizationLogos, organizations),
  casesTitle: text(source.casesTitle, 'casesTitle', 60),
  cases: list(source.cases ?? [], 'cases', 0, 6).map((item, index) => ({
   title: text(item?.title, `cases[${index}].title`, 100),
   client: item?.client == null ? '' : text(item.client, `cases[${index}].client`, 80),
   result: text(item?.result, `cases[${index}].result`, 400),
  })),
  demosTitle: demos.length ? text(source.demosTitle, 'demosTitle', 60) : '',
  demos,
  faqTitle: text(source.faqTitle, 'faqTitle', 60),
  faq: list(source.faq ?? [], 'faq', 0, 6).map((item, index) => ({q: text(item?.q, `faq[${index}].q`, 100), a: text(item?.a, `faq[${index}].a`, 300)})),
  finalTitle: text(source.finalTitle, 'finalTitle', 60),
  finalText: text(source.finalText, 'finalText', 240),
  note: text(source.note, 'note', 240),
 }
}

const external = link => link.startsWith('https://') ? ' rel="noopener"' : ''
const organizationPills = (names, logos) => `<ul class="xp-org-pills">${names.map(name => {
 const logo = logos[name]
 return `<li>${logo ? `<span class="xp-org-logo${logo.dark ? ' xp-org-logo-dark' : ''}"><img src="/expert/partners/${e(logo.file)}" alt="" width="112" height="32" loading="lazy" decoding="async"></span>` : ''}<span>${e(name)}</span></li>`
}).join('')}</ul>`
const organizationList = (names, logos) => {
 const featured = names.slice(0, 6), rest = names.slice(6)
 return `<p class="xp-org-intro">Организации из моих проектов, мероприятий и образовательных программ.</p>${organizationPills(featured, logos)}${rest.length ? `<details class="xp-org-more"><summary>Все организации (${names.length})</summary>${organizationPills(rest, logos)}</details>` : ''}`
}

const mainButton = (content, extra = '') => `<a class="btn main${extra}" href="${e(content.primary.href)}"${external(content.primary.href)}>${e(content.primary.label)}</a>`
const exampleCard = example => `<details class="xp-plan">
<summary>${e(example.label)}: ${e(example.process)}</summary>
<dl><div><dt>Исходная точка</dt><dd>${e(example.before)}</dd></div><div><dt>Цель</dt><dd>${e(example.after)}</dd></div></dl>
<p>${e(example.measure)}</p>
</details>`

const shotImage = (id, alt, eager = false) => `<img src="/expert/shots/${e(id)}.webp" width="585" height="1266" alt="${e(alt)}"${eager ? ' fetchpriority="high"' : ' loading="lazy" decoding="async"'}>`
const ribbonTags = ['Telegram Mini App', 'Курсы с практикой', 'Бесплатный старт', 'Отраслевые демо', 'Автотесты перед выпуском']
const ribbonItems = ribbonTags.map(label => `<li>${e(label)}</li>`).join('')
const ribbon = `<div class="xp-ribbon" data-xp-ribbon>
<div class="xp-ribbon-window"><div class="xp-ribbon-track"><ul aria-label="Что внутри OG CRE8R²">${ribbonItems}</ul><ul class="xp-ribbon-copy" aria-hidden="true">${ribbonItems}</ul></div></div>
<button class="xp-ribbon-toggle" type="button" aria-pressed="true" aria-label="Движение ленты" hidden><span aria-hidden="true"></span></button>
</div>`
const HERO_CAPTION = {home: 'Главная моего приложения в Telegram: следующий шаг и бонус дня.'}
const SHOT_ALT = {home: 'Главная OG CRE8R²: следующий шаг и бонус дня', courses: 'Курсы OG CRE8R²', start: 'Бесплатный старт OG CRE8R²', coffee: 'Витрина демо для кофейни', team: 'Экран демо для команды', academy: 'Учебный маршрут в демо'}

function expertPage(content) {
 const title = `${content.name}: ${content.tagline}`
 const sameAs = [...new Set([content.primary.href, content.secondary.href].filter(link => link?.startsWith('https://t.me/')))]
 const handle = new URL(content.primary.href, 'https://t.me').pathname.match(/^\/(elazart|OGCRE8R|elazart_bot)$/)?.[1]
 const contact = handle && content.primary.href.startsWith('https://t.me/') ? `<p class="xp-handle">@${e(handle)}</p>` : ''
 const modules = content.modules.map(id => studioModules[id])
 const studio = modules.map(module => module.render({contact: 'https://t.me/elazart'})).join('\n')
 const section = (id, heading, inner) => `<section class="xp-sec" aria-labelledby="xp-${id}"><h2 id="xp-${id}">${e(heading)}</h2>${inner}</section>`
 const leadShot = content.hero.shots[0]
 const sections = [
  content.pains.length ? section('pains', content.painsTitle, `<ul class="xp-pains">${content.pains.map(item => `<li>${e(item)}</li>`).join('')}</ul>`) : '',
  section('offers', content.offersTitle, `<ol class="xp-offers">${content.offers.map(offer => `<li><div class="xp-offer-top"><h3>${e(offer.title)}</h3><span class="xp-term">${e(offer.term)}</span></div><p class="xp-who">${e(offer.who)}</p><p>${e(offer.text)}</p></li>`).join('')}</ol>${content.offersNote ? `<p class="xp-aside">${e(content.offersNote)}</p>` : ''}${content.hero.example ? exampleCard(content.hero.example) : ''}`),
  section('proof', content.proofTitle, `<p class="xp-copy">${e(content.proofText)}</p>${content.proofFacts.length ? `<ul class="xp-facts">${content.proofFacts.map(fact => `<li><b>${e(fact.value)}</b><span>${e(fact.label)}</span></li>`).join('')}</ul>` : ''}${content.proofScreens.length ? `<div class="xp-screens">${content.proofScreens.map(item => `<figure>${shotImage(item.shot, SHOT_ALT[item.shot])}<figcaption>${e(item.caption)}</figcaption></figure>`).join('')}</div>` : ''}${content.proofLink ? `<p class="xp-more"><a href="${e(content.proofLink.href)}"${external(content.proofLink.href)}>${e(content.proofLink.label)}</a></p>` : ''}`),
  content.cases.length ? section('cases', content.casesTitle, `<ul class="xp-cases">${content.cases.map(item => `<li>${item.client ? `<p class="xp-kicker">${e(item.client)}</p>` : ''}<h3>${e(item.title)}</h3><p>${e(item.result)}</p></li>`).join('')}</ul>`) : '',
  content.demos.length ? section('demos', content.demosTitle, `<p class="xp-copy">Открываются в браузере, без регистрации, реальных заказов и оплат. Вернуться сюда можно кнопкой браузера «Назад».</p><ul class="xp-demos">${content.demos.map(demo => `<li><a href="${e(demoLinks.get(demo.id))}" aria-label="Открыть демо: ${e(demo.label)}">${demo.shot ? `<span class="xp-demo-shot">${shotImage(demo.shot, '')}</span>` : ''}<span class="xp-demo-copy"><strong>${e(demo.label)}</strong><span>${e(demo.text)}</span><span class="xp-demo-link">Открыть демо <span aria-hidden="true">→</span></span></span></a></li>`).join('')}</ul>`) : '',
  content.organizations.length ? section('organizations', 'Работал с', organizationList(content.organizations, content.organizationLogos)) : '',
  studio,
  content.faq.length ? section('faq', content.faqTitle, `<div class="xp-faq">${content.faq.map(item => `<details><summary>${e(item.q)}</summary><p>${e(item.a)}</p></details>`).join('')}</div>`) : '',
 ].filter(Boolean)
 return {
  headAssets: [`<link rel="stylesheet" href="/expert/ilyas.css">`, `<script defer src="/expert/ilyas.js"></script>`, ...modules.map(module => module.assets)].join('\n'),
  pathname: EXPERT_PATH, title, description: content.description, image: '/og/ilyas.png', type: 'profile', note: content.note, sourceDefault: 'me',
  ld: {'@context': 'https://schema.org', '@type': 'ProfilePage', inLanguage: 'ru', mainEntity: {'@type': 'Person', name: content.name, description: content.description, ...(sameAs.length ? {sameAs} : {})}},
  body: `<header class="xp-hero">
<div class="xp-mast"><p>${e(content.hero.eyebrow)}</p><nav aria-label="На этой странице"><a href="#xp-offers">Услуги</a>${content.cases.length ? '<a href="#xp-cases">Опыт</a>' : ''}${content.demos.length ? '<a href="#xp-demos">Демо</a>' : ''}</nav></div>
<div class="xp-hero-copy">
<p class="xp-kicker">${e(content.tagline)}</p>
<h1>${e(content.hero.title)}</h1>
<p class="lead">${e(content.hero.text)}</p>
<div class="cta" data-xp-cta>${mainButton(content)}</div>
${contact}
</div>
${leadShot ? `<figure class="xp-stage">${shotImage(leadShot, SHOT_ALT[leadShot], true)}<figcaption><b>OG CRE8R²</b><span>${e(HERO_CAPTION[leadShot] ?? SHOT_ALT[leadShot])}</span></figcaption></figure>` : ''}
</header>
${leadShot ? ribbon : ''}
${sections.join('\n')}
<section class="xp-final" aria-labelledby="xp-final"><h2 id="xp-final">${e(content.finalTitle)}</h2><p>${e(content.finalText)}</p><div class="cta" data-xp-cta>${mainButton(content)}</div>${contact}</section>
<p class="xp-learn"><a href="${e(content.secondary.href)}"${external(content.secondary.href)}>${e(content.secondary.label)}</a></p>
<div class="xp-dock" data-xp-dock hidden>${mainButton(content, ' xp-dock-btn')}</div>`,
 }
}

export async function readExpert(root = ROOT) {
 return checkExpert(JSON.parse(await readFile(path.join(root, EXPERT_CONTENT), 'utf8')))
}

/** Pure: the same content and address give the same document. */
export function buildExpertPage(content, {siteUrl = ''} = {}) {
 return page(expertPage(checkExpert(content)), origin(siteUrl))
}

/** Public paths that really exist in the build, in a stable order. */
export async function publicPagePaths(distDir) {
 const found = []
 const walk = async (directory, url) => {
  let entries
  try { entries = await readdir(directory, {withFileTypes: true}) } catch (error) { if (error.code === 'ENOENT') return; throw error }
  if (entries.some(entry => entry.isFile() && entry.name === 'index.html')) found.push(url)
  for (const entry of entries) if (entry.isDirectory()) await walk(path.join(directory, entry.name), `${url}/${entry.name}`)
 }
 for (const name of PUBLIC_ROOTS) await walk(path.join(distDir, name), `/${name}`)
 return found.sort()
}

export function buildSitemap(paths, siteOrigin) {
 return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map(pathname => `<url><loc>${e(siteOrigin + pathname)}</loc></url>`).join('\n')}
</urlset>
`
}

export const buildRobots = siteOrigin => `User-agent: *\nAllow: /\n\nSitemap: ${siteOrigin}/sitemap.xml\n`

export async function prerenderExpert({distDir = path.join(ROOT, 'dist'), root = ROOT, siteUrl = process.env.VITE_SITE_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL || ''} = {}) {
 const destination = path.join(distDir, ...EXPERT_PATH.split('/').filter(Boolean), 'index.html')
 await mkdir(path.dirname(destination), {recursive: true})
 await writeFile(destination, buildExpertPage(await readExpert(root), {siteUrl}), 'utf8')
 // A sitemap needs absolute addresses. Without a known address nothing is written instead of a guess.
 const siteOrigin = origin(siteUrl)
 if (!siteOrigin) return {pages: 1, sitemap: 0}
 const paths = await publicPagePaths(distDir)
 await writeFile(path.join(distDir, 'sitemap.xml'), buildSitemap(paths, siteOrigin), 'utf8')
 await writeFile(path.join(distDir, 'robots.txt'), buildRobots(siteOrigin), 'utf8')
 return {pages: 1, sitemap: paths.length}
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
 const result = await prerenderExpert()
 console.log(`Author page: prerendered ${EXPERT_PATH}. ${result.sitemap ? `Sitemap: ${result.sitemap} public pages.` : 'Sitemap skipped: site address is unknown.'}`)
}
