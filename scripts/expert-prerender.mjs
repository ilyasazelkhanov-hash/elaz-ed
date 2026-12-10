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
  return {id: item.id, label: text(item.label, field + '.label', 40), text: text(item.text, field + '.text', 200)}
 })
 return {
  modules,
  name: text(source.name, 'name', 60),
  tagline: text(source.tagline, 'tagline', 60),
  description,
  lead: text(source.lead, 'lead', 400),
  facts: list(source.facts ?? [], 'facts', 0, 4).map((item, index) => text(item, `facts[${index}]`, 40)),
  primary: button(source.primary, 'primary'),
  secondary: button(source.secondary, 'secondary'),
  offersTitle: text(source.offersTitle, 'offersTitle', 60),
  offers: list(source.offers, 'offers', 1, 4).map((item, index) => ({
   title: text(item?.title, `offers[${index}].title`, 80), text: text(item?.text, `offers[${index}].text`, 320), ...button(item, `offers[${index}]`),
  })),
  casesTitle: text(source.casesTitle, 'casesTitle', 60),
  cases: list(source.cases ?? [], 'cases', 0, 6).map((item, index) => ({
   title: text(item?.title, `cases[${index}].title`, 100),
   client: item?.client == null ? '' : text(item.client, `cases[${index}].client`, 80),
   result: text(item?.result, `cases[${index}].result`, 400),
  })),
  demosTitle: demos.length ? text(source.demosTitle, 'demosTitle', 60) : '',
  demos,
  principlesTitle: text(source.principlesTitle, 'principlesTitle', 60),
  principles: list(source.principles ?? [], 'principles', 0, 5).map((item, index) => ({
   title: text(item?.title, `principles[${index}].title`, 80), text: text(item?.text, `principles[${index}].text`, 320),
  })),
  channel: source.channel == null ? null : {
   title: text(source.channel.title, 'channel.title', 60), text: text(source.channel.text, 'channel.text', 200), ...button(source.channel, 'channel'),
  },
  note: text(source.note, 'note', 240),
 }
}

const external = link => link.startsWith('https://') ? ' rel="noopener"' : ''
const cta = content => `<div class="cta"><a class="btn main" href="${e(content.primary.href)}"${external(content.primary.href)}>${e(content.primary.label)}</a><a class="btn alt" href="${e(content.secondary.href)}"${external(content.secondary.href)}>${e(content.secondary.label)}</a></div>`

function expertPage(content) {
 const title = `${content.name}: ${content.tagline}`
 const sameAs = [...new Set([content.primary.href, content.secondary.href, content.channel?.href].filter(link => link?.startsWith('https://t.me/')))]
 const modules = content.modules.map(id => studioModules[id])
 const studio = modules.map(module => module.render({contact: 'https://t.me/elazart'})).join('\n')
 const sections = [
  `<h2>${e(content.offersTitle)}</h2>
<ul class="plain">${content.offers.map(offer => `<li class="card"><a href="${e(offer.href)}"${external(offer.href)}><b>${e(offer.title)}</b><span>${e(offer.text)}</span><small>${e(offer.label)}</small></a></li>`).join('')}</ul>`,
  content.cases.length ? `<h2>${e(content.casesTitle)}</h2>
<ul class="plain">${content.cases.map(item => `<li class="card"><b>${e(item.title)}</b>${item.client ? `<small>${e(item.client)}</small>` : ''}<span>${e(item.result)}</span></li>`).join('')}</ul>` : '',
  content.demos.length ? `<h2>${e(content.demosTitle)}</h2>
<ul class="plain">${content.demos.map(demo => `<li class="card"><a href="${e(demoLinks.get(demo.id))}"><b>${e(demo.label)}</b><span>${e(demo.text)}</span></a></li>`).join('')}</ul>` : '',
  content.principles.length ? `<h2>${e(content.principlesTitle)}</h2>
<ol class="steps">${content.principles.map(item => `<li><div><b>${e(item.title)}</b><span>${e(item.text)}</span></div></li>`).join('')}</ol>` : '',
  content.channel ? `<h2>${e(content.channel.title)}</h2>
<ul class="plain"><li class="card"><a href="${e(content.channel.href)}"${external(content.channel.href)}><b>${e(content.channel.label)}</b><span>${e(content.channel.text)}</span></a></li></ul>` : '',
 ].filter(Boolean)
 return {
  headAssets: modules.map(module => module.assets).join('\n'),
  pathname: EXPERT_PATH, title, description: content.description, image: '/og/ilyas.png', type: 'profile', note: content.note, sourceDefault: 'me',
  ld: {'@context': 'https://schema.org', '@type': 'ProfilePage', inLanguage: 'ru', mainEntity: {'@type': 'Person', name: content.name, description: content.description, ...(sameAs.length ? {sameAs} : {})}},
  body: `<p class="crumbs"><a href="/start">OG CRE8R²</a> · Автор</p>
<h1>${e(title)}</h1>
<p class="lead">${e(content.lead)}</p>
${studio}
${content.facts.length ? `<ul class="facts">${content.facts.map(fact => `<li>${e(fact)}</li>`).join('')}</ul>\n` : ''}${cta(content)}
${sections.join('\n')}
${cta(content)}`,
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
