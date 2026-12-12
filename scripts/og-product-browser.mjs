import assert from 'node:assert/strict'
import {readFile, writeFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {createServer} from 'node:net'
import path from 'node:path'
import {chromium} from 'playwright'

const evidence = JSON.parse(await readFile('test-results/audit-validation.json', 'utf8'))
const port = await new Promise((resolve, reject) => {
 const socket = createServer().once('error', reject)
 socket.listen(0, '127.0.0.1', () => {
  const selected = socket.address().port
  socket.close(error => error ? reject(error) : resolve(selected))
 })
})
const base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--outDir', path.join(evidence.out, 'dist')], {stdio:'inherit'})
const checks = []
let browser
try {
 for (let i = 0; ; i++) {
  if (await fetch(base).then(r => r.ok, () => false)) break
  if (i >= 40 || server.exitCode !== null) throw Error('Preview did not start')
  await new Promise(resolve => setTimeout(resolve, 250))
 }
 browser = await chromium.launch({headless:true})
 for (const width of [320, 390]) for (const theme of ['light', 'dark']) {
  const page = await browser.newPage({viewport:{width,height:844},colorScheme:theme,reducedMotion:'reduce'})
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/telegram.org/**', route => route.abort())
  await page.goto(base+'/?demo')
  await page.getByText('Демо · прогресс на этом устройстве', {exact:true}).waitFor()
  const next = page.locator('[data-learning-next]')
  await next.getByRole('button',{name:'Попробовать бесплатно'}).waitFor()
  const learningBeforeBonus = await next.evaluate(node => node.getBoundingClientRect().top < document.querySelector('#daily-check-in').getBoundingClientRect().top)
  assert.equal(learningBeforeBonus,true)
  await page.goto(base+'/?demo#/courses/start')
  const atlas = page.getByRole('heading',{name:/VIBE ATLAS/}).locator('..')
  await atlas.getByText('Попробовать первую задачу',{exact:true}).click()
  const draft = atlas.getByLabel('Мой результат')
  await draft.fill('Экран записи, свободный слот и подтверждение.')
  await atlas.getByRole('button',{name:'Сохранить',exact:true}).click()
  await atlas.getByText('Работа сохранена на этом устройстве.', {exact:true}).waitFor()
  await page.reload()
  await atlas.getByText('Попробовать первую задачу',{exact:true}).click()
  assert.match(await draft.inputValue(), /свободный слот/)
  assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
  const overflow = await atlas.evaluate(element => element.closest('main').scrollWidth > element.closest('main').clientWidth + 1)
  assert.equal(overflow,false)
  await page.getByRole('button',{name:'Назад',exact:true}).first().click()
  await page.goto(base+'/?demo#/blog')
  await page.locator('.studio-blog .news-card-open').first().click()
  const article = page.getByRole('region',{name:'Новость',exact:true})
  const prose = article.locator('.prose-news')
  await prose.waitFor()
  const regular = await prose.evaluate(node => parseFloat(getComputedStyle(node).fontSize))
  await article.getByRole('button',{name:'Крупный текст'}).click()
  assert.ok(await prose.evaluate(node => parseFloat(getComputedStyle(node).fontSize)) > regular)
  assert.equal(await article.locator('article').evaluate(node => node.scrollWidth > node.clientWidth + 1),false)
  const figure = article.locator('.learning-figure').first()
  await figure.scrollIntoViewIfNeeded()
  assert.equal(await figure.locator('img').evaluate(async img => {await img.decode();return img.naturalWidth > 0}), true)
  await article.getByRole('button',{name:/Следующая новость/}).click()
  await page.locator('.studio-article h1').filter({hasText:'Claude'}).waitFor()
  await page.reload()
  await page.getByRole('region',{name:'Новость',exact:true}).getByRole('button',{name:'Крупный текст',pressed:true}).waitFor()
  assert.deepEqual(errors,[])
  checks.push({width,theme,learningBeforeBonus,draftReload:true,newsTab:true,inlineImage:true,largeTextReload:true,pageErrors:errors.length})
  await page.close()
 }
} finally {
 await browser?.close()
 server.kill()
 await writeFile('test-results/og-product-browser.json',JSON.stringify({checks},null,2)+'\n')
}
