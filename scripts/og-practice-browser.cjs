
/** Local Chromium regression for the continuous OG reader. Start the Vite dev server first. */
const assert = require('node:assert/strict')
const {mkdir, writeFile} = require('node:fs/promises')
const {chromium} = require('playwright')

const expect = locator => ({
  toBeVisible: () => locator.waitFor({state:'visible',timeout:12000}),
  async toBeInViewport() {
    await locator.waitFor({state:'visible',timeout:12000})
    const bounds = await locator.boundingBox()
    assert.ok(bounds && bounds.y >= 0 && bounds.y < locator.page().viewportSize().height, JSON.stringify(bounds))
  },
  async toHaveCount(count) {assert.equal(await locator.count(),count)},
})

const base = new URL(process.env.OG_PRACTICE_URL || 'http://127.0.0.1:5173/')
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'Run against local Vite only')
const target = new URL('/?demo', base)
const out = 'test-results/og-practice'
const evidence = []

async function configure(page) {
  await page.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
  await page.goto(target.href)
  await page.waitForFunction(() => window.__store?.getState().phase === 'ok')
}

const openLesson = (page, key) => page.evaluate(lesson => {
  location.hash = '#/courses/og-practice/foundations/' + lesson
}, key)

async function run() {
  await mkdir(out, {recursive: true})
  const browser = await chromium.launch()
  try {
    for (const [width, height] of [[320,640],[390,844]]) for (const theme of ['light','dark']) {
      const page = await browser.newPage({viewport:{width,height}, colorScheme:theme, reducedMotion:'reduce'})
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await configure(page)
      const fixture = await page.evaluate(async () => {
        const {mockApi} = await import('/src/lib/mock.ts')
        const store = window.__store.getState()
        const course = store.courses.find(item => item.practice_key === 'foundations')
        const [first,,third,fourth] = course.practice_lessons
        const last = course.practice_lessons.at(-1)
        const trace = window.__readerCheck = {lessons:[], starts:[], completes:[]}
        const lesson = mockApi.lesson, quizStart = mockApi.quizStart, complete = mockApi.complete
        mockApi.lesson = async id => {trace.lessons.push(id); return lesson(id)}
        mockApi.quizStart = async id => {const attempt = await quizStart(id); trace.starts.push(attempt.attemptId); return attempt}
        mockApi.complete = async (id, answers, attempt) => {trace.completes.push({id,answers,attempt}); return complete(id,answers,attempt)}
        return {first,third,fourth,last,courseId:course.id}
      })
      const scope = page.locator('.og-course-reading:not([inert] *)')
      const block = lesson => scope.locator('[data-course-reading-lesson="' + lesson.key + '"]')
      const footer = scope.locator('footer[aria-label="Дальше по курсу"]')

      await openLesson(page, fixture.first.key)
      await expect(block(fixture.first).getByRole('heading', {level:2}).first()).toBeVisible()
      const extra = block(fixture.first).locator('[data-og-extra-practice]')
      const extraHeading = extra.getByRole('heading', {name:'Модель отвечает, ученик проверяет'})
      await expect(extraHeading).toBeVisible()
      await extra.locator('summary').focus()
      await page.keyboard.press('Enter')
      assert.equal(await extraHeading.isVisible(), false)
      await page.keyboard.press('Enter')
      await expect(extraHeading).toBeVisible()
      await expect(footer.getByText('Продолжение курса')).toBeVisible()
      assert.deepEqual(await page.evaluate(() => window.__readerCheck.lessons.slice()), [fixture.first.id])
      await footer.getByRole('button', {name:'К программе', exact:true}).click()
      await expect(page.getByRole('button',{name:/Бесплатный пробный урок/})).toBeVisible()
      await openLesson(page, fixture.last.key)
      const locked = page.locator('[data-paid-lesson-locked]:not([inert] *)')
      await expect(locked).toBeVisible()
      await expect(page.locator('[data-og-extra-practice]:not([inert] *)')).toHaveCount(0)
      await locked.getByRole('button',{name:'К программе',exact:true}).click()
      await expect(page.getByRole('button',{name:/Бесплатный пробный урок/})).toBeVisible()

      await page.evaluate(async ({courseId, third}) => {
        const {mockApi} = await import('/src/lib/mock.ts')
        await mockApi.courseInvoice(courseId)
        await mockApi.adminSave({id:third.id, quiz:[{q:'Что сравнить с исходником?',options:['Факты','Цвет кнопки'],correct:0}]})
        await window.__store.getState().boot()
        window.__readerCheck.lessons.length = 0
      }, fixture)

      await openLesson(page, fixture.third.key)
      const section = block(fixture.third)
      await expect(section.getByRole('heading',{level:2}).first()).toBeInViewport()
      assert.deepEqual(await page.evaluate(() => window.__readerCheck.lessons.slice()), [fixture.third.id])
      await block(fixture.fourth).scrollIntoViewIfNeeded()
      await expect(block(fixture.fourth).getByRole('heading',{level:2}).first()).toBeVisible()
      assert.ok((await page.evaluate(() => window.__readerCheck.lessons)).includes(fixture.fourth.id))

      const check = section.getByRole('button',{name:'Проверить понимание',exact:true})
      await check.focus()
      await page.keyboard.press('Enter')
      await section.getByRole('button',{name:/Факты/}).click()
      await section.getByRole('button',{name:'Готово',exact:true}).click()
      await expect(section.getByText('1 из 1',{exact:true})).toBeVisible()
      await page.goBack()
      await expect(page.getByRole('button',{name:/^(Начать|Продолжить) курс$/})).toBeVisible()
      await openLesson(page, fixture.third.key)
      await section.getByRole('button',{name:'Проверить понимание',exact:true}).click()
      await expect(section.getByText('1 из 1',{exact:true})).toBeVisible()
      await section.getByRole('button',{name:/Забрать/}).click()
      await page.getByRole('dialog',{name:'Награда'}).getByRole('button',{name:'Дальше',exact:true}).click()
      await expect(section.getByRole('button',{name:'Повторить проверку',exact:true})).toBeVisible()
      const trace = await page.evaluate(() => window.__readerCheck)
      assert.equal(trace.starts[0], trace.starts[1])
      assert.deepEqual(trace.completes, [{id:fixture.third.id,answers:[0],attempt:trace.starts[0]}])
      await section.getByRole('button',{name:'Повторить проверку',exact:true}).click()
      await section.getByRole('button',{name:/Факты/}).click()
      await section.getByRole('button',{name:'Готово',exact:true}).click()
      await expect(section.getByText(/Тренировка без XP/)).toBeVisible()
      await expect(section.getByRole('button',{name:/Забрать/})).toHaveCount(0)
      await section.getByRole('button',{name:'Следующий урок',exact:true}).click()
      await expect(block(fixture.fourth).getByRole('heading',{level:2}).first()).toBeInViewport()

      await openLesson(page, fixture.last.key)
      await expect(block(fixture.last).getByRole('heading',{name:'Сколько стоит принятый результат'})).toBeVisible()
      await expect(footer.getByText('Конец программы')).toBeVisible()
      await expect(footer.getByRole('button',{name:'К заданию итогового проекта'})).toBeVisible()
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
      assert.equal(await scope.evaluate(el=>el.scrollWidth > el.clientWidth + 1), false)
      assert.deepEqual(errors, [])
      await page.screenshot({path:out + '/' + width + '-' + theme + '.png'})
      evidence.push({width,height,theme,paidQuiz:true,resumed:true,practiceWithoutReward:true,singleOpenRequest:true,courseEnd:true,supplementalPractice:true,lockedPracticeHidden:true})
      await page.close()
    }
  } finally {
    await browser.close()
    await writeFile(out + '/checks.json', JSON.stringify(evidence, null, 2) + '\n')
  }
}

run().catch(error => {console.error(error);process.exitCode=1})
