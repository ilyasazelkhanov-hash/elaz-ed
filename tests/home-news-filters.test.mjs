import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as discovery from '../src/lib/discovery.ts'

const now = Date.parse('2026-11-07T10:00:00Z')
const card = (id, extra = {}) => ({ id, kind: 'lesson', course_id: null, published: true, published_at: '2026-11-06T10:00:00Z', title: `Новость ${id}`, subtitle: '', category: 'ИИ', minutes: 2, ...extra })
const defaults = { query: '', category: 'Все', topic: 'all', filter: 'new', section: 'news' }
const pad = value => String(value).padStart(2, '0')
const localDay = (offset = 0) => { const date = new Date(); date.setDate(date.getDate() - offset); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` }
const news = (id, extra = {}) => card(id, { editorial: { kind: 'update', event_on: localDay(0), sources: [{ title: 'Официальный анонс', url: 'https://openai.com/index/x' }], ...extra.editorial }, published_at: new Date(Date.now() - id * 60e3).toISOString(), ...Object.fromEntries(Object.entries(extra).filter(([key]) => key !== 'editorial')) })
const guide = (id, extra = {}) => card(id, { published_at: new Date(Date.now() - (100 + id) * 60e3).toISOString(), ...extra })

test('news filters combine topic, search, category and personal state across appended archive pages', () => {
 const legacy = { ...defaults, section: undefined }
 const firstPage = [card(1), card(2, { title: 'Дизайн в Figma' })]
 const nextPage = [card(3, { title: 'Автоматизация n8n', category: 'Инструменты' }), card(4, { title: 'Автоматизация n8n', course_id: 7 }), card(5, { title: 'Автоматизация n8n', published_at: '2026-12-01' })]
 const filters = { ...legacy, topic: 'automation', query: '  N8N ', category: 'Инструменты', filter: 'saved' }
 assert.deepEqual(discovery.filterNewsPosts(firstPage, filters, [], [3, 4, 5], now), [])
 assert.deepEqual(discovery.filterNewsPosts([...firstPage, ...nextPage], filters, [], [3, 4, 5], now).map(p => p.id), [3])
 assert.deepEqual(discovery.filterNewsPosts([...firstPage, ...nextPage], { ...filters, filter: 'unread' }, [3], [], now), [])
 assert.deepEqual(discovery.filterNewsPosts([...firstPage, ...nextPage], legacy, [3], [], now).map(p => p.id), [3, 2, 1])
 assert.equal(firstPage.length, 2)
})

let feedHarnessId = 0
async function feedPresentation() {
 const file = new URL('../src/screens/home/Feed.tsx', import.meta.url)
 let compiled = (await transformWithOxc(await readFile(file, 'utf8'), file.pathname, { lang: 'tsx', jsx: { runtime: 'automatic' } })).code
 const mocks = {
  '../../lib/blog-feed': 'useBlogFeed', '../../lib/blog-read': 'useReadPosts',
  '../../lib/blog-library': 'toggleFollowedTopic, toggleSavedPost, useFollowedTopics, useSavedPosts',
  '../../CoverImage': 'CoverImage', '../../store': 'useStore', '../../ui': 'Tap', './blog-view': 'defaultBlogView, useBlogView, useNewsQueue', '../../lib/track': 'track',
 }
 for (const [path, names] of Object.entries(mocks)) compiled = compiled.replace(new RegExp(`import[^;\\n]*from ["']${path.replaceAll('.', '\\.')}["'];?`, 'g'), `const { ${names} } = globalThis.__homeNewsHarness;`)
 compiled = compiled.replace(/import ["']\.\/free-first\.css["'];?/g, '')
 for (const name of ['react', 'react/jsx-runtime', 'lucide-react']) compiled = compiled.replaceAll(`from "${name}"`, `from ${JSON.stringify(import.meta.resolve(name))}`)
 compiled = compiled.replace(/from "\.\.\/\.\.\/lib\/([\w-]+)"/g, (_, name) => `from ${JSON.stringify(new URL(`../src/lib/${name}.ts`, import.meta.url).href)}`)
 compiled = compiled.replace('useState(defaultBlogView)', 'globalThis.__homeNewsHarness.useCompactView()')
 const state = { view: { ...defaults, searching: false }, compactView: { ...defaults }, posts: null, more: true, legacy: false, busy: false, error: '', read: [], saved: [], requests: [], clicks: [], actions: [], loadCalls: [], tracked: [], pushed: [], queue: null, covers: [] }
 const store = { me: { id: 1 }, push(overlay) { state.pushed.push(overlay) }, setTab(tab) { state.actions.push(tab) }, toast() {} }
 const useStore = selector => selector(store)
 useStore.getState = () => store
 globalThis.__homeNewsHarness = {
  defaultBlogView: defaults,
  useBlogView: () => ({ ...state.view, set: value => Object.assign(state.view, value) }),
  useNewsQueue: { getState: () => ({ set: cards => { state.queue = cards } }) },
  useCompactView: () => [state.compactView, update => {state.compactView = update(state.compactView)}],
  useStore,
  useBlogFeed: (enabled, user, revision, section) => { state.requests.push({ enabled, user, revision, section }); return { posts: state.posts, more: state.more, legacy: state.legacy, busy: state.busy, error: state.error, load: retry => { state.loadCalls.push(retry); state.actions.push('load') } } },
  useReadPosts: () => state.read, useSavedPosts: () => state.saved, useFollowedTopics: () => [],
  CoverImage: ({ src, className, fallback }) => { state.covers.push({ src, fallback }); return createElement('img', { src, className, alt: '' }) },
  toggleFollowedTopic() {}, toggleSavedPost() {}, track(name, props, id) { state.tracked.push({ name, props, id }) },
  Tap: ({ children, onClick, feedback, ...props }) => { state.clicks.push({ ...props, onClick, children }); return createElement('button', props, children) },
 }
 // Focus moves after the next frame; the harness records the scheduled callbacks.
 state.frames = []
 globalThis.requestAnimationFrame = callback => state.frames.push(callback)
 const { Feed } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}#fixture-${++feedHarnessId}`)
 return { state, render: (lessons, compact = true) => { state.clicks = []; state.covers = []; return renderToStaticMarkup(createElement(Feed, { lessons, compact })) } }
}
const articles = html => (html.match(/<article /g) || []).length
const cardButton = (state, title) => state.clicks.find(button => typeof button['aria-label'] === 'string' && button['aria-label'].startsWith(`Читать: ${title}`))

test('home shows the three latest news as one hero and compact rows, without archive controls', async () => {
 const { state, render } = await feedPresentation()
 const posts = [news(1, { cover_url: 'https://elaz-ed.vercel.app/news/a.webp' }), news(2), news(3), news(4), guide(5, { title: 'Гайд по промптам' })]
 let html = render(posts)
 assert.equal(articles(html), 3)
 assert.equal((html.match(/class="news-card news-card-hero"/g) || []).length, 1)
 assert.equal((html.match(/news-card-row"/g) || []).length, 2)
 assert.doesNotMatch(html, /Гайд по промптам|Раздел ленты|Рубрики|Поиск в новостях|<details/)
 assert.equal(state.requests[0].section, undefined, 'Home reads the mixed feed so it can fall back to guides')
 // The window grows in component state; enough loaded news means no extra page request.
 state.clicks.find(button => button.children === 'Показать ещё').onClick()
 assert.deepEqual(state.loadCalls, [])
 html = render(posts.slice(0, 3))
 assert.doesNotMatch(html, /Показать ещё/)
 // A feed without any news still fills the Home block with the latest guides.
 state.compactView = { ...defaults }
 html = render([guide(5, { title: 'Гайд по промптам' }), guide(6)])
 assert.match(html, /Гайд по промптам/)
 assert.equal(articles(html), 2)
})

test('cards are one button with publisher, date and minutes, a 44 px bookmark and no duplicate read link', async () => {
 const { state, render } = await feedPresentation()
 state.view = { ...defaults }; state.posts = [news(1, { title: 'Главная новость', cover_url: 'https://example.org/c.png', pinned: true }), news(2, { title: 'Вторая новость', cover_url: null, emoji: '🎙' })]; state.more = false
 state.saved = [2]; state.read = [2]
 const html = render([], false)
 assert.doesNotMatch(html, /Читать<|Читать ↗|мин чтения|aria-label="Читать публикацию/)
 assert.match(html, /OpenAI · \d+ [а-я]+ · 2 мин/)
 assert.match(html, /class="news-card-pick">Выбор автора/)
 assert.doesNotMatch(html, /bg-violet\/10[^"]*text-violet/)
 const hero = cardButton(state, 'Главная новость'), row = cardButton(state, 'Вторая новость')
 assert.ok(hero && row)
 assert.equal(row['aria-label'], 'Читать: Вторая новость. Прочитано')
 assert.match(html, /data-read="true"/)
 const bookmarks = state.clicks.filter(button => button.className === 'news-card-save')
 assert.equal(bookmarks.length, 2)
 assert.deepEqual(bookmarks.map(button => button['aria-pressed']), [false, true])
 // The broken cover and the missing cover both use the rubric gradient with the emoji.
 assert.ok(state.covers.every(cover => cover.fallback), 'CoverImage receives a fallback')
 assert.match(html, /news-cover-fallback[^>]*data-size="thumb"[\s\S]*🎙/)
 hero.onClick()
 assert.deepEqual(state.pushed.at(-1), { type: 'lesson', id: 1, post: true })
 assert.deepEqual(state.tracked.at(-1), { name: 'news_open', props: { source: 'blog', position: 1, card: 'hero', section: 'news' }, id: 1 })
 assert.deepEqual(state.queue.map(post => post.id), [1, 2])
})

test('the archive defaults to news, groups them by day and keeps guides and saved items in their own segments', async () => {
 const { state, render } = await feedPresentation()
 const old = new Date(); old.setDate(old.getDate() - 9)
 const oldDay = localDay(9)
 state.posts = [
  news(1, { title: 'Сегодняшняя' }), news(2, { title: 'Ещё сегодня' }),
  news(3, { title: 'Вчерашняя', editorial: { event_on: localDay(1) } }),
  news(4, { title: 'Давняя', editorial: { event_on: oldDay } }),
  guide(5, { title: 'Гайд по промптам', category: 'Промпты' }), guide(6, { title: 'Карточка инструмента', category: 'Инструменты', editorial: { kind: 'evergreen' } }),
 ]
 state.more = false; state.view = { ...defaults }
 let html = render([], false)
 assert.equal(state.requests.at(-1).section, 'news')
 assert.ok(state.clicks.some(button => button.children === 'Новости' && button['aria-pressed'] === true))
 assert.match(html, /role="group" aria-label="Раздел ленты"/)
 assert.doesNotMatch(html, /Гайд по промптам|Карточка инструмента|<details/)
 const labels = [...html.matchAll(/<h2 class="news-day">([^<]+)<\/h2>/g)].map(match => match[1])
 assert.deepEqual(labels, ['Сегодня', 'Вчера', discovery.dayInWords(oldDay, new Date().getFullYear())])
 assert.equal((html.match(/class="news-card news-card-hero"/g) || []).length, 3, 'the first news of each day is the hero')
 assert.ok(html.indexOf('Сегодняшняя') < html.indexOf('Ещё сегодня') && html.indexOf('Ещё сегодня') < html.indexOf('Вчерашняя'))
 state.clicks.find(button => button.children === 'Разборы').onClick()
 html = render([], false)
 assert.equal(state.requests.at(-1).section, 'library')
 assert.match(html, /Гайд по промптам/); assert.match(html, /Карточка инструмента/)
 assert.doesNotMatch(html, /Сегодняшняя|news-day|news-card-hero/)
 assert.ok(state.clicks.some(button => button.children === 'Промпты'), 'rubric chips follow the segment')
 state.saved = [1, 5]
 state.clicks.find(button => button.children === 'Сохранённые').onClick()
 html = render([], false)
 assert.equal(state.requests.at(-1).section, undefined, 'saved items come from both kinds')
 assert.match(html, /Сегодняшняя/); assert.match(html, /Гайд по промптам/); assert.doesNotMatch(html, /Вчерашняя|Карточка инструмента/)
 state.saved = []
 html = render([], false)
 assert.match(html, /Сохрани то, что пригодится/)
 state.view = { ...defaults }; state.posts = [guide(5)]
 html = render([], false)
 assert.match(html, /Свежих новостей пока нет/)
 state.clicks.find(button => button.children === 'Открыть разборы').onClick()
 assert.equal(state.view.section, 'library')
})

test('home news keeps error, loading and empty states distinct without losing cached posts or retry behavior', async () => {
 const { state, render } = await feedPresentation()
 state.busy = true
 let html = render([])
 assert.match(html, /Загружаем публикации/)
 assert.doesNotMatch(html, /reader-empty|В загруженной подборке пока пусто|Свежих новостей пока нет/)
 state.busy = false; state.error = 'PRIVATE_BACKEND_ERROR'
 html = render([])
 assert.match(html, /role="alert"/)
 assert.doesNotMatch(html, /PRIVATE_BACKEND_ERROR|reader-empty|В загруженной подборке пока пусто|Свежих новостей пока нет/)
 let retry = state.clicks.find(button => button.children === 'Повторить загрузку')
 assert.ok(retry); assert.equal(retry.disabled, false)
 retry.onClick(); assert.equal(state.loadCalls.at(-1), true)
 const cached = news(91, { title: 'Сохранённая загруженная новость' })
 html = render([cached]); assert.match(html, /Сохранённая загруженная новость/); assert.match(html, /role="alert"/)
 state.busy = true
 html = render([cached]); assert.match(html, /Сохранённая загруженная новость/)
 retry = state.clicks.find(button => button.children === 'Повторить загрузку'); assert.equal(retry.disabled, true)
 state.busy = false; state.error = ''; state.posts = []; state.more = false
 html = render([]); assert.match(html, /Свежих новостей пока нет/); assert.doesNotMatch(html, /role="alert"|Повторить загрузку|Открыть разборы/)
 state.posts = [cached]
 html = render([]); assert.match(html, /Сохранённая загруженная новость/); assert.doesNotMatch(html, /reader-empty|role="alert"/)
 state.legacy = true
 html = render([]); assert.match(html, /Показана загруженная подборка/)
 const refresh = state.clicks.find(button => button['aria-label'] === 'Обновить публикации')
 assert.ok(refresh); assert.equal(refresh.disabled, false)
})

test('archive rubric chips collapse only known duplicate categories, keep NEWS v2 rubrics first and retain legacy selections', async () => {
 const { state, render } = await feedPresentation()
 const posts = [news(101, { category: 'Видео' }), news(102, { category: 'Видео и монтаж' }), news(103, { category: 'Видео и контент' }), news(104, { category: 'Будущая рубрика' }), news(105, { category: 'Модели' })]
 state.posts = posts; state.more = false
 state.view = { ...defaults, category: 'Видео' }
 let html = render([], false)
 const chips = state.clicks.filter(button => typeof button.className === 'string' && button.className.includes('rounded-full border px-4')).map(button => button.children)
 assert.deepEqual(chips, ['Все', 'Модели', 'Видео и контент', 'Будущая рубрика'])
 assert.ok(state.clicks.some(button => button.children === 'Видео и контент' && button['aria-pressed'] === true))
 assert.equal(articles(html), 3)
 assert.match(html, /role="status">Видео</)
 state.posts = [posts[3]]
 html = render([], false)
 assert.ok(state.clicks.some(button => button.children === 'Видео и контент' && button['aria-pressed'] === true))
 assert.match(html, /По запросу пока пусто/)
 state.clicks.find(button => button.children === 'Будущая рубрика').onClick()
 html = render([], false)
 assert.equal(state.view.category, 'Будущая рубрика')
 assert.equal(articles(html), 1)
 state.clicks.find(button => button['aria-label'] === 'Сбросить выбранные фильтры').onClick()
 assert.equal(state.view.category, 'Все'); assert.equal(state.view.section, 'news')
 // «Сбросить» disappears with the selection, so focus returns to the chosen segment instead of the page body.
 assert.equal(state.frames.length, 1)
 state.frames[0]()
 const source = await readFile(new URL('../src/screens/home/Feed.tsx', import.meta.url), 'utf8')
 assert.match(source, /<div ref=\{segments\} className="reader-filter-tabs mb-3" role="group" aria-label="Раздел ленты">/)
 assert.match(source, /segments\.current\?\.querySelector<HTMLElement>\('\[aria-pressed="true"\]'\)\?\.focus\(\{ preventScroll: true \}\)/)
})

test('search opens from the icon, filters loaded cards by title, lead and publisher and resets with the selection', async () => {
 const { state, render } = await feedPresentation()
 state.posts = [news(1, { title: 'Кошелёк в ChatGPT' }), news(2, { title: 'Видео в Gemini', editorial: { sources: [{ title: 'Google', url: 'https://blog.google/x' }] } })]; state.more = false
 state.view = { ...defaults }
 let html = render([], false)
 assert.doesNotMatch(html, /Поиск в новостях/)
 state.view = { ...defaults, searching: true, query: 'google' }
 html = render([], false)
 assert.match(html, /aria-label="Поиск в новостях"/)
 // One clear button: the browser's own search cancel icon is hidden next to the 44 px «Очистить поиск».
 assert.match(html, /type="search"[^>]*class="news-search /)
 assert.match(html, /aria-label="Очистить поиск"/)
 const css = await readFile(new URL('../src/screens/home/free-first.css', import.meta.url), 'utf8')
 assert.match(css, /\.news-search::-webkit-search-cancel-button[^{]*\{ -webkit-appearance: none; appearance: none; \}/)
 assert.match(html, /Видео в Gemini/); assert.doesNotMatch(html, /Кошелёк в ChatGPT/)
 state.clicks.find(button => button['aria-label'] === 'Сбросить выбранные фильтры').onClick()
 assert.equal(state.view.query, '')
 const blog = await readFile(new URL('../src/screens/Blog.tsx', import.meta.url), 'utf8')
 assert.match(blog, /<h1 className="reader-section-title">Новости<\/h1>/)
 assert.match(blog, /aria-label=\{searching \? 'Закрыть поиск' : 'Поиск по новостям'\}/)
 assert.match(blog, /aria-expanded=\{searching\}/)
})

test('news cards normalize visible dashes and ISO dates without rewriting article data', async () => {
 const { render } = await feedPresentation()
 const original = news(99, { title: 'ИИ — практика', subtitle: 'Анонс от 2026-11-12 — сегодня' })
 const html = render([original])
 assert.ok(html.includes('ИИ - практика'))
 assert.ok(html.includes('Анонс от 12 ноября - сегодня'))
 assert.equal(original.title, 'ИИ — практика')
})

test('reading shortcuts open the matching segment; an older saved filter becomes the saved segment', async () => {
 const source = await readFile(new URL('../src/screens/home/blog-view.ts', import.meta.url), 'utf8')
 assert.match(source, /filter === 'saved' \? 'saved' : topic !== 'all' \? 'library' : 'news'/)
 assert.match(source, /next\.filter === 'saved' \? \{ \.\.\.next, section: 'saved', filter: 'new' \}/)
 // Topics are guides: «Все темы» on Home opens «Разборы», «Все» next to the news block opens «Новости».
 const home = await readFile(new URL('../src/screens/Home.tsx', import.meta.url), 'utf8')
 assert.match(home, /aria-label="Все темы публикаций" onClick=\{\(\) => openBlogArchive\(\{ section: 'library' \}\)\}/)
 assert.match(home, /aria-label="Открыть все новости"[^>]+onClick=\{\(\) => openBlogLibrary\(\)\}/)
})
