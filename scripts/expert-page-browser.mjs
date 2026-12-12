// Run after npm run test:all against its isolated build, not the public site.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {createServer} from 'node:net'
import path from 'node:path'
import {chromium} from 'playwright'
import {EXPERT_CONTENT} from './expert-prerender.mjs'

const content = JSON.parse(await readFile(EXPERT_CONTENT, 'utf8'))
const aggregate = JSON.parse(await readFile('test-results/audit-validation.json', 'utf8'))
const output = 'test-results/expert-page-browser'
await mkdir(output, {recursive:true})
const port = await new Promise((resolve, reject) => {
 const socket = createServer().once('error', reject)
 socket.listen(0, '127.0.0.1', () => {
  const selected = socket.address().port
  socket.close(error => error ? reject(error) : resolve(selected))
 })
})
const origin = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--outDir', path.join(aggregate.out, 'dist')], {stdio:'inherit'})
const checks = []
let browser

try {
 for (let i = 0; ; i++) {
  if (await fetch(origin + '/ilyas/').then(r => r.ok, () => false)) break
  if (i >= 40 || server.exitCode !== null) throw Error('Preview did not start')
  await new Promise(resolve => setTimeout(resolve, 250))
 }
 browser = await chromium.launch({headless:true, ...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {})})
 for (const width of [320,390,1280]) for (const colorScheme of ['light','dark']) {
  const page = await browser.newPage({viewport:{width,height:844},colorScheme,reducedMotion:colorScheme === 'light' ? 'reduce' : 'no-preference',hasTouch:width<820,isMobile:width<820,deviceScaleFactor:1})
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  await page.goto(origin + '/ilyas/', {waitUntil:'domcontentloaded'})
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.locator('h1').textContent(), content.hero.title)
  assert.equal(await page.locator('.xp-hero img').count(), 1)
  const main = page.locator('.xp-hero a.btn')
  assert.equal(await main.getAttribute('href'), content.primary.href)
  assert.ok(await main.evaluate(n => n.getBoundingClientRect().bottom <= innerHeight), 'hero CTA must fit')
  assert.ok(await main.evaluate(n => {
   const luminance = value => {
    const rgb = value.match(/\d+/g).slice(0,3).map(channel => +channel/255).map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4)
    return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]
   }
   const button = getComputedStyle(n), body = getComputedStyle(document.body)
   return [[button.color,button.backgroundColor],[body.color,body.backgroundColor],[getComputedStyle(document.querySelector('.lead')).color,body.backgroundColor]].every(pair => {
    const [darker,lighter] = pair.map(luminance).sort((a,b)=>a-b)
    return (lighter+.05)/(darker+.05)>=4.5
   })
  }), 'body, lead and CTA must meet the 4.5:1 text contrast target')
  const ribbon = page.locator('.xp-ribbon')
  const toggle = ribbon.getByRole('button',{name:'Движение ленты'})
  const track = ribbon.locator('.xp-ribbon-track')
  const playState = () => track.evaluate(n => getComputedStyle(n).animationPlayState)
  if (colorScheme === 'light') {
   assert.ok(!(await toggle.isVisible()))
   assert.ok(!(await ribbon.locator('.xp-ribbon-copy').isVisible()))
   assert.equal(await track.evaluate(n => getComputedStyle(n).animationName),'none')
  } else {
   await ribbon.scrollIntoViewIfNeeded()
   await page.waitForFunction(() => document.querySelector('.xp-ribbon').classList.contains('xp-ribbon-running'))
   assert.equal(await playState(),'running')
   await toggle.press('Enter')
   assert.equal(await toggle.getAttribute('aria-pressed'),'false')
   assert.equal(await playState(),'paused')
   await toggle.press('Enter')
   assert.equal(await toggle.getAttribute('aria-pressed'),'true')
   assert.equal(await playState(),'running')
   await page.emulateMedia({reducedMotion:'reduce'})
   await page.waitForFunction(() => document.querySelector('.xp-ribbon-toggle').hidden)
   assert.ok(!(await toggle.isVisible()))
   assert.equal(await track.evaluate(n => getComputedStyle(n).animationName),'none')
   await page.emulateMedia({reducedMotion:'no-preference'})
   await page.waitForFunction(() => !document.querySelector('.xp-ribbon-toggle').hidden)
  }
  const proof = page.locator('.xp-facts b')
  const expected = content.proofFacts.map(fact => fact.value)
  assert.deepEqual(await proof.allTextContents(), expected)
  await proof.first().scrollIntoViewIfNeeded()
  assert.deepEqual(await proof.allTextContents(), expected)
  const disclosure = page.locator('.xp-org-more summary')
  assert.equal(await page.locator('.xp-org-pills li:visible').count(), 6)
  await disclosure.focus()
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('.xp-org-pills li:visible').count(),29)
  assert.equal(await page.locator('[aria-labelledby="xp-organizations"] a').count(),0)
  for (const img of await page.locator('.xp-org-logo img').all()) await img.scrollIntoViewIfNeeded()
  await page.waitForFunction(() => [...document.querySelectorAll('.xp-org-logo img')].filter(n => n.complete && n.naturalWidth > 0).length === 27)
  await disclosure.focus()
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('.xp-org-pills li:visible').count(), 6)
  for (const selector of ['.xp-plan summary','.xp-faq summary']) {
   const question = page.locator(selector).first()
   await question.focus()
   assert.ok(await question.evaluate(n => n.matches(':focus-visible') && getComputedStyle(n).outlineStyle !== 'none'))
   assert.ok((await question.boundingBox()).height >= 44)
   await page.keyboard.press('Space')
   assert.equal(await question.evaluate(n => n.parentElement.open),true)
   // Browsers may scroll a focused element behind the dock: verify that real scroll padding works.
   assert.ok(await question.evaluate(n => {
    const dock = document.querySelector('.xp-dock')
    return dock.hidden || getComputedStyle(dock).display === 'none' || n.getBoundingClientRect().bottom <= dock.getBoundingClientRect().top
   }))
   await page.keyboard.press('Space')
   assert.equal(await question.evaluate(n => n.parentElement.open),false)
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.evaluate(() => window.scrollTo(0,0))
  await page.screenshot({path:path.join(output,`top-${width}-${colorScheme}.png`)})
  for (const img of await page.locator('.xp-demos img').all()) await img.scrollIntoViewIfNeeded()
  await page.screenshot({path:path.join(output,`full-${width}-${colorScheme}.png`),fullPage:true})
  if (width === 390 && colorScheme === 'light') {
   for (const [name, mode] of [['Кофейня','club'],['Команда','team'],['Обучение','academy']]) {
    await page.getByRole('link',{name:'Открыть демо: ' + name,exact:true}).click()
    assert.equal(new URL(page.url()).searchParams.get('mode'),mode)
    await page.waitForFunction(() => document.querySelector('#root')?.querySelector('button'))
    await page.goBack()
    await page.getByRole('heading',{name:content.hero.title,exact:true}).waitFor()
   }
  }
  assert.deepEqual(errors,[])
  checks.push({width,colorScheme,staticProof:true,logos:27,names:29,horizontalOverflow:false,keyboard:true,pageErrors:0})
  await page.close()
 }
 const staticPage = await browser.newPage({viewport:{width:320,height:720},javaScriptEnabled:false})
 await staticPage.goto(origin + '/ilyas/')
 assert.equal(await staticPage.locator('h1').textContent(),content.hero.title)
 assert.ok(await staticPage.locator('.xp-ribbon li').first().isVisible())
 assert.ok(!(await staticPage.locator('.xp-ribbon-toggle').isVisible()))
 assert.ok(!(await staticPage.locator('.xp-ribbon-copy').isVisible()))
 await staticPage.locator('.xp-org-more summary').click()
 assert.equal(await staticPage.locator('.xp-org-pills li:visible').count(),29)
 assert.ok(await staticPage.locator('.xp-final a.btn').isVisible())
 checks.push({javascriptDisabled:true,nativeDisclosure:true})
} finally {
 await browser?.close()
 server.kill()
 await writeFile(path.join(output,'checks.json'),JSON.stringify(checks,null,2)+'\n')
}
