// Real keyboard regression checks against the local Vite app; synthetic demo data only.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const fs = require('node:fs/promises')
const path = require('node:path')
const output = path.resolve(process.env.UI_ARTIFACT_DIR || 'test-results/ui-accessibility')
;(async () => {
 const browser = await chromium.launch({headless:true})
 const failures=[],results=[]
 await fs.mkdir(output,{recursive:true})
 try {
  for (const scenario of ['focus','bonus','bonus-space','bonus-pointer','contrast'])
   for (const width of scenario==='focus'?[320,390,1024]:[390,1024])
   for (const theme of scenario==='focus'?['light','dark']:['light']) {
   if(process.env.UI_CASE && scenario!==process.env.UI_CASE)continue
   const page=await browser.newPage({viewport:{width,height:width===320?640:844},colorScheme:theme,reducedMotion:'reduce'})
   page.setDefaultTimeout(10000)
   try {
    await page.route('**/telegram.org/**', route => route.abort())
    await page.goto(process.env.UI_ORIGIN || 'http://127.0.0.1:5173/?demo', {waitUntil:'domcontentloaded'})
    await page.waitForLoadState('networkidle')
    await page.waitForFunction(async()=> (await import('/src/store.ts')).useStore.getState().phase==='ok')
    if(scenario==='focus') {
     let releaseLesson
     const lessonPending = new Promise(resolve => { releaseLesson = resolve })
     await page.route('**/src/screens/Lesson.tsx*', async route => {
      await lessonPending
      await route.continue()
     })
     const homeOpener=page.getByRole('button',{name:/Читать публикацию:/}).first()
     await homeOpener.focus();await homeOpener.press('Enter')
     const articleDialog=page.getByRole('dialog',{name:'Публикация',exact:true})
     const post=page.getByRole('region',{name:'Новость'})
     try {
      await articleDialog.getByRole('status').filter({hasText:'Загружаем'}).waitFor()
      assert.equal(await articleDialog.evaluate(el=>el===document.activeElement),true,'the dialog owns focus while the lesson chunk loads')
     } finally { releaseLesson() }
     await page.waitForFunction(()=>document.activeElement?.closest('[aria-label="Новость"]'))
     await post.getByRole('button',{name:'Назад',exact:true}).press('Enter')
     await page.waitForFunction(()=>document.querySelectorAll('[data-focus-layer]').length===0)
     assert.equal(await homeOpener.evaluate(el=>el===document.activeElement),true,'Back restores the Home card')
     await page.getByRole('navigation',{name:'Основные разделы',exact:true}).getByRole('button',{name:'Новости',exact:true}).click()
     await page.getByRole('heading',{name:'Новости',level:1,exact:true}).waitFor()
     const opener=page.getByRole('button',{name:/Читать публикацию:/}).first()
     await opener.focus();await opener.press('Enter')
     await post.waitFor()
     assert.equal(await post.evaluate(el=>el.contains(document.activeElement)),true,'opening must focus the article')
     const nav=page.getByRole('navigation',{name:'Основные разделы',exact:true,includeHidden:true})
     assert.equal(await nav.count(),1,'only the active screen mounts its navigation')
     const articleNav=articleDialog.getByRole('navigation',{name:'Основные разделы',exact:true})
     assert.equal(await articleNav.count(),1,'the article dialog owns the active navigation')
     let reachedNav=false
     for(const key of ['Tab','Shift+Tab'])for(let i=0;i<25;i++){
      await page.keyboard.press(key)
      assert.equal(await articleDialog.evaluate(el=>el.contains(document.activeElement)),true,'Tab stays inside the article dialog')
      reachedNav ||= await articleNav.evaluate(el=>el.contains(document.activeElement))
     }
     assert.equal(reachedNav,true,'keyboard navigation reaches the active dock')
     const share=post.getByRole('button',{name:'Поделиться публикацией'})
     await share.focus()
     // Blog share opens Telegram directly. Open the app's share sheet with a synthetic card.
     await page.evaluate(async()=> {const {useStore}=await import('/src/store.ts');const {levelCard}=await import('/src/lib/shareCard.ts');useStore.setState({share:levelCard(useStore.getState().me)})})
     await page.waitForFunction(()=>!!document.activeElement?.closest('[role="dialog"][aria-label="Поделиться"]'))
     await page.keyboard.press('Escape')
     await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Поделиться публикацией')
     // A nested screen must isolate the article, then restore its triggering control.
     await page.evaluate(async()=> (await import('/src/store.ts')).useStore.getState().push({type:'club'}))
     await page.waitForFunction(()=>document.querySelectorAll('[data-focus-layer]').length===2)
     assert.equal(await post.evaluate(el=>!!el.closest('[inert]')),true)
     await page.evaluate(async()=> (await import('/src/store.ts')).useStore.getState().pop())
     await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Поделиться публикацией')
     await page.keyboard.press('Escape')
     await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')?.startsWith('Читать публикацию:'))
     await page.waitForFunction(()=>document.querySelectorAll('[data-focus-layer]').length===0)
     assert.equal(await opener.evaluate(el=>el===document.activeElement),true,'Back restores the News card')
    } else if(scenario.startsWith('bonus')) {
     await page.evaluate(async()=>{const {api}=await import('/src/lib/api.ts');const original=api.daily;window.dailyCalls=0;api.daily=async()=>{window.dailyCalls++;await new Promise(r=>setTimeout(r,500));return original()}})
     const bonus=page.getByRole('button',{name:/бонус дня/})
     assert.equal(await bonus.evaluate(el=>el.tagName),'BUTTON','bonus must support native keyboard activation')
     if(scenario==='bonus-pointer') {
      await bonus.scrollIntoViewIfNeeded()
      // Wait for the card's entrance animation before starting a physical hold.
      await page.waitForFunction(()=>[...document.getAnimations()].every(a=>a.effect?.getComputedTiming().iterations===Infinity || a.playState!=='running'))
      await bonus.hover();await page.mouse.down();await page.waitForFunction(()=>window.dailyCalls===1);await page.waitForFunction(()=>document.querySelector('button[aria-label="Забрать бонус дня"]')?.disabled);await page.mouse.up()
     } else {
      const key=scenario==='bonus-space'?'Space':'Enter'
      await bonus.focus();await page.keyboard.down(key);await page.keyboard.down(key);await page.keyboard.up(key);await page.keyboard.press(key)
     }
     assert.equal(await bonus.isDisabled(),true,'busy claim disables input')
     assert.equal(await page.evaluate(()=>window.dailyCalls),1,'autorepeat and busy input must not duplicate claim')
    } else {
     const ratios=await page.evaluate(()=>{
      const b=document.createElement('button');b.className='cta cta-aurora';document.body.append(b)
      const color=getComputedStyle(b).color.match(/[\d.]+/g).slice(0,3).map(Number);b.remove()
      const lum=c=>c.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0)
      const stops=[[[124,107,255],[178,107,255],[255,133,192]],[[255,106,0],[255,179,71]],[[232,51,74],[255,209,102],[62,224,143]]]
      return stops.flatMap(gradient=>gradient.slice(1).flatMap((end,i)=>Array.from({length:101},(_,j)=>gradient[i].map((v,k)=>v+(end[k]-v)*j/100)))).map(c=>(Math.max(lum(c),lum(color))+.05)/(Math.min(lum(c),lum(color))+.05))
     });assert.ok(ratios.every(r=>r>=4.5),`CTA contrast: ${ratios}`)
    }
    await page.screenshot({path:path.join(output,`${scenario}-${width}-${theme}.png`)})
    console.log(`PASS ${scenario} ${width} ${theme}`)
    results.push({scenario,width,theme,passed:true})
   } catch(e){failures.push(`${scenario} ${width} ${theme}: ${e.message}`);console.error(e.stack);console.error(await page.evaluate(()=>({active:document.activeElement?.outerHTML.slice(0,250),layers:[...document.querySelectorAll('[data-focus-layer]')].map(e=>({label:e.getAttribute('aria-label'),inert:e.inert}))})));console.error(`FAIL ${failures.at(-1)}`)} finally{await page.close()}
  }
 }finally{await browser.close()}
 await fs.writeFile(path.join(output,'checks.json'),JSON.stringify({results,failures},null,2))
 if(failures.length)throw Error(failures.join('\n'))
})().catch(e=>{console.error(e);process.exitCode=1})
