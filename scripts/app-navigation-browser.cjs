/** Local-only navigation/zoom checks. Start Vite first; all external traffic is blocked. */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const origin = process.env.UI_ORIGIN || 'http://127.0.0.1:5173'
const out = path.resolve('test-results/app-navigation-ui')
const launch = '#tgWebAppData=fixture&tgWebAppVersion=8.0'

/** Records, from the first byte of the page, when home and the promised course screen first appear in the DOM. */
function watchEntry() {
  window.__entry = { home: null, target: null, order: [] }
  const seen = name => { if (window.__entry[name] === null) { window.__entry[name] = performance.now(); window.__entry.order.push(name) } }
  new MutationObserver(() => {
    if (document.querySelector('#home-news-title, #daily-check-in')) seen('home')
    if (document.querySelector('section.og-course-screen')) seen('target')
  }).observe(document, { childList: true, subtree: true })
}

/** A Telegram client stub: launch data, the start parameter and the native Back button. */
function telegramClient(startParam) {
  window.Telegram = { WebApp: {
    initData: 'SYNTHETIC_ENTRY', initDataUnsafe: { user: { id: 55, first_name: 'Student' }, start_param: startParam },
    platform: 'android', colorScheme: 'light', isVersionAtLeast: () => false, ready() {}, expand() {}, onEvent() {}, offEvent() {},
    BackButton: { show() {}, hide() {}, onClick(fn) { window.__tgBack = fn }, offClick(fn) { if (window.__tgBack === fn) window.__tgBack = null } },
  } }
}

/** The smallest live boot: a new user, no news, and the GameDev course published by the server. */
const gamedevKeys = ['gamedev-setup', 'gamedev-mcp', 'gamedev-agents', 'gamedev-assets-qa', 'gamedev-toolkit', 'gamedev-cli', 'gamedev-ollama', 'gamedev-project']
const liveBoot = {
  status: 'ok',
  me: { id: 55, name: 'Student', username: null, photo: null, xp: 0, streak: 0, best_streak: 0, daily_claimed: false, lessons_done: 0, is_admin: false, achievements: [], rank: 1, invited: 0, freezes: 0 },
  feed: [],
  courses: [{ id: 901, practice_key: 'gamedev-starter', title: 'AI GameDev Starter', subtitle: '', description: '', emoji: '🎮', gradient: 'aurora', price_stars: 500, invite_unlock: 0, lessons: gamedevKeys.length, done: 0, access: false, request: null,
    practice_lessons: gamedevKeys.map((key, index) => ({ key, id: 9100 + index, title: key, minutes: 30, free_preview: index === 0, completed: false })) }],
  advent: null,
  channel: { title: null, invite: null }, bot: { username: 'elazart_bot', main_app: false },
}
;(async () => {
  await fs.mkdir(out, { recursive: true })
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' })
  await context.route('**/*', route => new URL(route.request().url()).origin === new URL(origin).origin ? route.continue() : route.abort())
  const page = await context.newPage(), errors = [], checks = []
  page.on('pageerror', error => errors.push(error.message))
  const check = async (name, run) => { await run(); checks.push(name); console.log('PASS ' + name) }
  const nav = () => page.getByRole('navigation', { name: 'Основные разделы' })
  const active = () => page.locator('[data-focus-layer][aria-modal="true"]').last()
  const hash = async value => { await page.evaluate(value => { location.hash = value }, value); await page.waitForFunction(value => location.hash === value, value) }
  try {
    await check('demo-link-opens-free-guide-without-rendering-home-first', async () => {
      const entry = await context.newPage()
      entry.on('pageerror', error => errors.push(error.message))
      await entry.addInitScript(watchEntry)
      await entry.goto(origin + '/?demo&sp=g_first-request', { waitUntil: 'domcontentloaded' })
      const guide = entry.locator('[data-focus-layer][aria-modal="true"]').last().getByRole('heading', { name: 'Первый запрос, который помогает', exact: true })
      await guide.waitFor()
      assert.deepEqual(await entry.evaluate(() => window.__entry.order), ['target'], 'home is not drawn under or before the promised screen')
      assert.equal(new URL(entry.url()).hash, '#/courses/start/first-request')
      await entry.setViewportSize({ width: 360, height: 780 })
      await entry.screenshot({ path: path.join(out, 'entry-guide-360.png') })
      await entry.locator('section.og-course-screen header').getByRole('button', { name: 'Назад', exact: true }).click()
      await entry.getByRole('heading', { name: /OG CRE8R/ }).waitFor()
      assert.equal(new URL(entry.url()).hash, '', 'Back from the promised screen opens home in one step')
      assert.deepEqual(await entry.evaluate(() => window.__entry.order), ['target', 'home'])
      await entry.close()
    })
    await check('telegram-start-param-opens-gamedev-program-while-boot-loads-its-chunk', async () => {
      const telegram = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' })
      let chunkRequested = null, bootAnswered = null
      await telegram.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url())
        // Every app API call is a POST; the dev server and the preview never receive one otherwise.
        if (request.method() === 'POST') {
          const name = url.pathname.split('/').pop()
          if (name === 'boot') {
            // A slow network: the target chunk must already be on its way while boot is still waiting.
            await new Promise(resolve => setTimeout(resolve, 1500))
            bootAnswered = Date.now()
            return route.fulfill({ json: liveBoot })
          }
          return route.fulfill({ json: name === 'blog_feed' ? { posts: [], next: null } : {} })
        }
        if (url.origin !== new URL(origin).origin) return route.abort()
        if (chunkRequested === null && /\/(?:src\/screens\/Courses\.tsx|assets\/Courses-[^/]+\.js)$/.test(url.pathname)) chunkRequested = Date.now()
        return route.continue()
      })
      await telegram.addInitScript(telegramClient, 'open_courses_og-practice_gamedev-starter')
      await telegram.addInitScript(watchEntry)
      const entry = await telegram.newPage()
      entry.on('pageerror', error => errors.push(error.message))
      await entry.goto(origin + '/' + launch, { waitUntil: 'domcontentloaded' })
      await entry.locator('section.og-course-screen').getByRole('heading', { name: 'AI GameDev Starter', exact: true }).waitFor()
      assert.ok(chunkRequested !== null && bootAnswered !== null && chunkRequested < bootAnswered, 'the course chunk starts loading in parallel with boot')
      assert.deepEqual(await entry.evaluate(() => window.__entry.order), ['target'], 'home is not drawn under or before the promised screen')
      assert.equal(new URL(entry.url()).hash, '#/courses/og-practice/gamedev-starter')
      await entry.screenshot({ path: path.join(out, 'entry-gamedev-telegram-375.png') })
      // Telegram's own Back button returns home in one step and keeps the app open.
      await entry.evaluate(() => window.__tgBack())
      await entry.getByRole('heading', { name: /OG CRE8R/ }).waitFor()
      assert.equal(new URL(entry.url()).hash, '')
      assert.deepEqual(await entry.evaluate(() => window.__entry.order), ['target', 'home'])
      await telegram.close()
    })
    await check('telegram-entry-survives-the-subscription-gate', async () => {
      const telegram = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' })
      let boots = 0
      await telegram.route('**/*', route => {
        const request = route.request(), url = new URL(request.url())
        if (request.method() === 'POST') {
          const name = url.pathname.split('/').pop()
          // Not subscribed on launch, subscribed on the next check.
          if (name === 'boot') return route.fulfill({ json: ++boots === 1 ? { status: 'locked', channel: liveBoot.channel, bot: liveBoot.bot } : liveBoot })
          return route.fulfill({ json: name === 'blog_feed' ? { posts: [], next: null } : {} })
        }
        return url.origin === new URL(origin).origin ? route.continue() : route.abort()
      })
      await telegram.addInitScript(telegramClient, 'g_warmup_r42')
      await telegram.addInitScript(watchEntry)
      const entry = await telegram.newPage()
      entry.on('pageerror', error => errors.push(error.message))
      await entry.goto(origin + '/' + launch, { waitUntil: 'domcontentloaded' })
      // The splash has no heading: a heading without the course screen is the gate.
      await entry.waitForFunction(() => document.querySelector('h1') && !document.querySelector('section.og-course-screen'))
      assert.equal(boots, 1)
      // Coming back from the channel re-checks the subscription, as the gate does in Telegram.
      await entry.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await entry.locator('section.og-course-screen').getByRole('heading', { name: 'Проверь, как ты работаешь с ИИ', exact: true }).waitFor()
      assert.equal(boots, 2)
      assert.equal(new URL(entry.url()).hash, '#/courses/start/warmup')
      assert.deepEqual(await entry.evaluate(() => window.__entry.order), ['target'])
      await telegram.close()
    })
    await page.goto(origin + '/?demo', { waitUntil: 'domcontentloaded' })
    await nav().waitFor()
    await check('home-profile-browser-back-forward', async () => {
      await nav().getByRole('button', { name: 'Профиль', exact: true }).click()
      await page.getByRole('heading', { name: 'Профиль', exact: true }).waitFor()
      await page.goBack(); await page.getByRole('heading', { name: /OG CRE8R/ }).waitFor()
      await page.goForward(); await page.getByRole('heading', { name: 'Профиль', exact: true }).waitFor()
    })
    await check('catalogue-course-lesson-back-forward', async () => {
      await nav().getByRole('button', { name: 'Курсы', exact: true }).click()
      await page.locator('[data-og-course="foundations"]').getByRole('button', { name: /Основы ИИ/ }).click()
      await active().getByRole('button', { name: /Бесплатный пробный урок|Вводные уроки бесплатно|Начать курс|Продолжить курс/ }).first().click()
      await page.waitForFunction(() => location.hash.includes('/foundations/'))
      const lesson = new URL(page.url()).hash
      await page.goBack(); await page.waitForFunction(() => location.hash.endsWith('/foundations'))
      await active().getByRole('heading', { name: 'Программа курса', exact: true }).waitFor()
      await page.goForward(); await page.waitForFunction(value => location.hash === value, lesson)
      await active().getByRole('button', { name: 'Назад', exact: true }).click()
      await page.waitForFunction(() => location.hash.endsWith('/foundations'))
    })
    await check('hash-switch-closes-reader-and-reload-restores-route', async () => {
      await hash('#/blog'); await page.getByRole('heading', { name: 'Новости', exact: true }).waitFor()
      await page.waitForFunction(() => document.querySelectorAll('[data-focus-layer]').length === 0)
      await hash('#/courses/start/first-request'); await active().getByRole('heading', { name: 'Первый запрос, который помогает', exact: true }).waitFor()
      await page.reload(); await active().getByRole('heading', { name: 'Первый запрос, который помогает', exact: true }).waitFor()
      await hash('#/profile'); await page.getByRole('heading', { name: 'Профиль', exact: true }).waitFor()
      // Unknown routes are replaced with the canonical home URL by the app,
      // so do not wait for the transient unknown hash to remain visible.
      await page.evaluate(() => { location.hash = '#/unknown' })
      await page.waitForFunction(() => location.hash === '')
      await page.getByRole('heading', { name: /OG CRE8R/ }).waitFor()
    })
    await check('profile-keyboard-disclosure-and-320-360-390-layout', async () => {
      await hash('#/profile'); await page.getByRole('heading', { name: 'Профиль', exact: true }).waitFor()
      const summary = page.locator('summary').filter({ hasText: 'Дополнительно' })
      await summary.focus(); await page.keyboard.press('Enter')
      await page.getByRole('button', { name: 'Демо Академии', exact: true }).waitFor()
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 844 })
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        assert.equal(await nav().getByRole('button').evaluateAll(buttons => buttons.every(button => { const r = button.getBoundingClientRect(); return r.width >= 44 && r.height >= 44 })), true)
        await page.screenshot({ path: path.join(out, `profile-${width}.png`) })
      }
    })
    await check('viewport-permits-200-percent-pinch-zoom', async () => {
      assert.doesNotMatch(await page.locator('meta[name="viewport"]').getAttribute('content'), /maximum-scale|user-scalable/)
      const cdp = await context.newCDPSession(page)
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 })
      assert.ok(await page.evaluate(() => visualViewport.scale >= 2))
      await page.screenshot({ path: path.join(out, 'profile-zoom-200.png') })
    })
    assert.deepEqual(errors, [])
  } finally {
    await fs.writeFile(path.join(out, 'checks.json'), JSON.stringify({ checks, errors }, null, 2))
    await browser.close()
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
