import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,stat} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
import {pathExercises} from '../content/ai-practice-2026-10-25/path-exercises.mjs'
const root=new URL('../content/ai-practice-2026-10-25/',import.meta.url)

test('standalone course practice checks transfer, boundary cases and only the final lesson closes the course',async()=>{
 const p=JSON.parse(await readFile(new URL('paths.json',root),'utf8'))
 const all=p.courses.flatMap(c=>c.lessons)
 assert.equal(Object.keys(pathExercises).length,20)
 for(const [key,exercise]of Object.entries(pathExercises)){
  const lesson=all.find(l=>l.key===key)
  assert.ok(lesson,key)
  for(const text of [exercise.task,exercise.question,exercise.answer,...exercise.criteria])assert.ok(lesson.body.includes(text),`${key}: missing authored practice`)
  assert.doesNotMatch(lesson.body,/Повтори упражнение на новой копии брифа|Чем подтверждается выполнение: обещанием помощника/)
 }
 assert.equal(new Set(Object.values(pathExercises).map(e=>e.question)).size,20)
 assert.match(pathExercises['text-report'].answer,/40000 \/ 18/)
 assert.match(pathExercises['automation-project'].task,/C1.*C2.*C3/)
 for(const course of p.courses)for(const [index,lesson]of course.lessons.entries()){
  assert.equal(lesson.body.includes('## Завершение курса'),index===course.lessons.length-1,lesson.key)
  if(index<course.lessons.length-1)assert.ok(lesson.body.includes(`Следующий урок этого курса: ${index+2}.`),lesson.key)
 }
})

test('the lightweight OG course directory matches generated programs without lesson bodies',async()=>{
 const p=JSON.parse(await readFile(new URL('paths.json',root),'utf8'))
 const directory=JSON.parse(await readFile(new URL('course-directory.json',root),'utf8'))
 // Titles, goals and minutes follow the December 2026 server pack; the structure still follows the generated programs.
 // server_only lessons live in the database only (paid text stays out of the public repo).
 assert.deepEqual(directory.map(({key,emoji,lessons})=>({key,emoji,lessons:lessons.filter(l=>!l.server_only).map(({key})=>key)})),p.courses.map(({key,emoji,lessons})=>({key,emoji,lessons:lessons.map(({key})=>key)})))
 for(const course of directory){
  assert.ok(course.title&&course.goal&&course.project,course.key)
  for(const lesson of course.lessons)assert.ok(lesson.title&&Number.isInteger(lesson.minutes)&&lesson.minutes>0,lesson.key)
 }
 for(const course of directory){
  assert.equal(new Set(course.search_terms).size,course.search_terms.length)
  assert.ok(course.search_terms.length>0)
  assert.ok(!course.search_terms.some(term=>term.includes('Учебный бриф')),'own-site asset labels are not tool metadata')
 }
 assert.ok(directory.find(c=>c.key==='media').search_terms.includes('Suno'))
 assert.ok(directory.find(c=>c.key==='text').search_terms.includes('Perplexity'))
 assert.ok(directory.find(c=>c.key==='foundations').search_terms.includes('Perplexity'))
 assert.deepEqual(directory.flatMap(c=>c.lessons.filter(l=>l.server_only).map(l=>c.key+'/'+l.key)),['automation/automation-harness'])
 assert.ok(JSON.stringify(directory).length<20000)
 assert.doesNotMatch(JSON.stringify(directory),/"body"|"prompt"|"quiz"/)
})
async function fixture(){
 const db=new PGlite()
 await db.exec('create role anon; create role authenticated; create role service_role bypassrls;')
 for(const f of ['001_init.sql','006_courses_stars_freezes.sql','20261025215414_news_autopublishing.sql'])await db.exec(await readFile(new URL('../supabase/migrations/'+f,import.meta.url),'utf8'))
 await db.exec(await readFile(new URL('import.sql',root),'utf8'))
 await db.exec(`insert into lessons(id,title,body) overriding system value values(256,'Как выбирать пару шрифтов для ролика','old'),(258,'Аниме-мотокросс: удержать персонажа в видео','old'); insert into settings(key,value) values('content_import:elaz-ed-2026-10-v1','{"lessons":{"feed-56":256,"feed-58":258}}')`)
 for(const f of ['revision.sql','training.sql'])await db.exec(await readFile(new URL(f,root),'utf8'))
 return db
}
test('five courses preserve old lesson IDs, completions, XP, access and news; repeated split is stable',async()=>{
 const db=await fixture()
 try{
  const cid=(await db.query("select (value->>'course_id')::int as id from settings where key='content_revision:ai-practice-training-2026-10-26-v3'")).rows[0].id
  const ids=(await db.query('select id from lessons where course_id=$1 order by id',[cid])).rows.map(x=>x.id)
  const news=(await db.query('select id,title,body from lessons where course_id is null order by id')).rows
  const moved=(await db.query("select (value->'lessons'->>'block-2')::int as id from settings where key='content_revision:ai-practice-training-2026-10-26-v3'")).rows[0].id
  await db.query('update courses set invite_unlock=7 where id=$1',[cid])
  await db.query('insert into users(id,xp) values(42,500);')
  await db.query('insert into progress(user_id,lesson_id,xp_earned) values(42,$1,100)',[moved])
  await db.query("insert into course_access(user_id,course_id,source) values(42,$1,'admin')",[cid])
  await db.exec('insert into users(id,xp) values(43,0)')
  await db.query("insert into course_access(user_id,course_id,source) values(43,$1,'stars')",[cid])
  await db.exec('insert into users(id,xp) values(45,100)')
  await db.query('insert into progress(user_id,lesson_id,xp_earned) values(45,$1,100)',[moved])
  await db.exec("insert into settings(key,value) values('news_publishing','{\"enabled\":true,\"chat_id\":-100123}'); insert into news_publications(chat_id,lesson_id,status,message_id,sent_at,attempted_at) select -100123,id,'sent',id,now(),now()-interval '10 seconds' from lessons where course_id is null")
  const sql=await readFile(new URL('paths.sql',root),'utf8')
  await db.exec(sql)
  const after=(await db.query('select id,course_id,position from lessons where course_id is not null order by id')).rows
  await db.exec('insert into users(id,xp) values(44,0)')
  await db.query("insert into course_access(user_id,course_id,source) values(44,$1,'admin')",[cid])
  await db.exec(sql)
  assert.deepEqual((await db.query('select id,course_id,position from lessons where course_id is not null order by id')).rows,after)
      assert.equal(after.length,33);assert(ids.every(id=>after.some(x=>x.id===id)))
  assert.equal((await db.query('select * from courses where published')).rows.length,5)
  for(const c of (await db.query('select id from courses')).rows){
   const rows=(await db.query('select position from lessons where course_id=$1 order by position',[c.id])).rows
   assert.deepEqual(rows.map(x=>x.position),c.id===cid?[1,2,3,4,5,6]:c.id===(await db.query("select (value->'courses'->>'text')::int id from settings where key='content_revision:ai-practice-paths-2026-11-01-v5'")).rows[0].id?[1,2,3,4,5,6,7,8]:c.id===(await db.query("select (value->'courses'->>'automation')::int id from settings where key='content_revision:ai-practice-paths-2026-11-01-v5'")).rows[0].id?[1,2,3,4,5,6,7]:[1,2,3,4,5,6])
  }
  assert.notEqual(after.find(x=>x.id===moved).course_id,cid)
  assert.equal((await db.query('select lesson_id from progress where user_id=42')).rows[0].lesson_id,moved)
  assert.equal((await db.query('select xp from users where id=42')).rows[0].xp,500)
  assert.equal((await db.query('select * from course_access where user_id=42')).rows.length,5)
  assert.equal((await db.query('select * from course_access where user_id=43')).rows.length,1,'star payments must stay one revocable grant')
  assert.equal((await db.query('select * from course_access where user_id=44')).rows.length,1,'new individual grants must not spread on repeat import')
  assert.equal((await db.query('select * from course_access where user_id=45')).rows.length,1,'existing learner keeps the course containing their completed lesson')
  const access=(await db.query('select course_id from course_access where user_id=45')).rows[0].course_id
  assert.equal(access,after.find(x=>x.id===moved).course_id)
  assert.equal((await db.query('select count(*)::int as n from lessons where course_id is not null and free_preview')).rows[0].n,5)
  assert((await db.query('select price_stars from courses')).rows.every(c=>c.price_stars===250))
  assert((await db.query('select invite_unlock from courses')).rows.every(c=>c.invite_unlock===0))
  assert.deepEqual((await db.query('select id,title,body from lessons where course_id is null order by id')).rows,news)
  assert.equal((await db.query('select claim_news_post(-100123) as item')).rows[0].item,null)
 }finally{await db.close()}
})
test('a corrupted mapping cannot turn a news post into a course lesson and rolls back course creation',async()=>{
 const db=await fixture()
 try{
  const cid=(await db.query("select (value->>'course_id')::int as id from settings where key='content_revision:ai-practice-training-2026-10-26-v3'")).rows[0].id
  const news=(await db.query('select id,body from lessons where course_id is null order by id limit 1')).rows[0]
  await db.query("insert into settings(key,value) values('content_revision:ai-practice-paths-2026-11-01-v5',jsonb_build_object('courses',jsonb_build_object('foundations',$1::int),'lessons',jsonb_build_object('foundations-context',$2::int)))",[cid,news.id])
  await assert.rejects(db.exec(await readFile(new URL('paths.sql',root),'utf8')),/Lesson outside paths/)
  await db.exec('rollback')
  assert.equal((await db.query('select count(*)::int as n from courses')).rows[0].n,1)
  assert.equal((await db.query('select body from lessons where id=$1',[news.id])).rows[0].body,news.body)
 }finally{await db.close()}
})
test('every course includes guided lessons, visible result, advanced extension and deployable visuals',async()=>{
 const p=JSON.parse(await readFile(new URL('paths.json',root),'utf8'))
 assert.equal(p.courses.length,5)
 assert.deepEqual(p.courses.map(c=>c.key),['foundations','text','media','coding','automation'])
 assert.equal(p.courses.flatMap(c=>c.lessons).filter(l=>l.legacy).length,14)
 for(const c of p.courses){
  assert.equal(c.lessons.length,c.key==='text'?8:c.key==='automation'?7:6)
  assert(c.lessons.some(l=>l.body.includes('```lesson-animation')),c.key)
  for(const l of c.lessons){
   for(const text of ['Если ты новичок','Если уже работаешь с ИИ','Для продвинутых:','Критерии готовности',...(l.legacy?['Куда нажать / что ввести','Что должно появиться']:[])])assert(l.body.includes(text),l.key+': '+text)
   assert(!l.body.includes('undefined'))
   assert(l.body.includes('## Какие инструменты выбрать'),l.key)
   assert(l.body.includes('## Другие конкретные инструменты для этой задачи'),l.key)
   assert(l.body.includes('**Когда попробовать:**'),l.key)
   assert(l.body.includes('**Как начать:**'),l.key)
   assert(l.body.includes('**Что проверить:**'),l.key)
   assert.match(l.body,/https:\/\/(chatgpt.com|claude.ai|www.perplexity.ai|notebook.google.com|firefly.adobe.com|runway.com|elevenlabs.io|suno.com|opencode.ai|n8n.io|gamma.app|www.descript.com|openbot.run|desktop.github.com)/)
   const assets=new Set(l.body.match(/\/learning\/ai-practice\/[a-zA-Z0-9./-]+\.(?:png|webp|jpg|svg|zip|md|csv|json|html)/g))
   for(const asset of assets)assert((await stat(new URL('../public'+asset,import.meta.url))).size>50,asset)
  }
 }
 for(const key of ['presentation-brief','carousel-brief','deal-radar']){
  const lesson=p.courses.flatMap(c=>c.lessons).find(l=>l.key===key)
  assert.ok(lesson,`missing adapted DBA practice ${key}`)
  for(const section of ['## Чему научишься','## Пошагово в интерфейсе','## Запрос для разобранного примера','## Самостоятельная работа','## Критерии готовности'])assert(lesson.body.includes(section),key+': '+section)
 }
 assert.equal(p.courses[4].lessons[0].key,'block-native-automation')
 assert(p.courses[3].lessons.some(l=>l.title.includes('OpenCode')))
 const final=p.courses[3].lessons.at(-1)
 assert.equal(final.key,'block-agent-reach')
 assert(final.legacy)
 assert(final.title.includes('рабочая страница'))
 assert(!final.body.includes('ролик понятен без звука'))
 assert(p.courses[3].lessons[1].body.includes('OpenCode для этого урока ещё не нужен'))
 const intro=p.courses[0].lessons[0].body
 for(const name of ['ChatGPT','Claude','Perplexity','Gemini Notebook','Adobe Firefly','Runway','ElevenLabs','Suno','OpenCode Desktop','n8n'])assert(intro.includes('['+name+']('),name)
 assert(!intro.includes('Какой тип ИИ выбрать'))
 for(const name of ['DeepSeek','Gemini','Qwen Studio','Mistral Vibe'])assert(intro.includes('['+name+']('),name)
 const music=p.courses[2].lessons.find(l=>l.key==='block-music').body
 assert(music.includes('Udio')&&music.includes('отключены загрузки'))
})
