import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {validateNewsPayload, validateNewsBatch, buildCatalogSql, buildPublishSql, runPublisher as publishNews, verifyNewsImage, contentKey, calendarDate, createCliQuery, parseCliEnvelope, loadLocalCourses, imageSize, assertCoverSize, publishWarnings} from '../scripts/publish-news.mjs'
import {newsFormatIssues} from '../supabase/functions/_shared/news-format.ts'
import {normalizedNewsText} from '../supabase/functions/_shared/news-policy.ts'
import {readFile,writeFile,mkdir,rm,readdir} from 'node:fs/promises'
import path from 'node:path'

const now=new Date(),today=calendarDate(now),tomorrow=calendarDate(new Date(now.valueOf()+86400000))
// NEWS v2 brief: no ISO date and no source URL in the body; the source lives in editorial.sources.
const brief=tag=>`## Что нового\n\n- Экспорт ${tag} сохраняет заголовки, списки и таблицы из заметки.\n- Файл открывается в редакторе документов без ручной правки.\n- Выгрузка длинной заметки занимает несколько секунд.\n\n## Доступ\n\nПлатные тарифы, сначала в веб-версии. Мобильное приложение получит функцию позже, точный срок компания пока не назвала.\n\nЗачем тебе: черновик из заметок сразу превращается в документ для команды, без копирования по абзацам и ручной правки форматирования.`
const payload=()=>({title:'Сервис заметок получил экспорт в формат редактора',subtitle:'Заметки теперь можно выгрузить в документ и продолжить работу в редакторе. Функция доступна на платных тарифах.',category:'Работа и команды',minutes:3,cover_url:'https://cdn.example.org/news.jpg',event_on:today,body:brief('заметок'),editorial:{kind:'update',format:'brief',checked_on:today,review_due:tomorrow,reviewer:'Редактор',cover_credit:'Example',cover_kind:'official_screenshot',sources:[{title:'Example',url:'https://example.org/blog/release'}]}})
const runPublisher=options=>publishNews({imageChecker:async()=>({mime:'image/jpeg',bytes:512,width:1600,height:900}),...options})
async function database(){
 const db=new PGlite()
 await db.exec(`create table lessons(id bigint generated always as identity primary key,kind text,title text,subtitle text,body text,category text,minutes int,emoji text,gradient text,cover_url text,course_id bigint,news_eligible boolean,published boolean,published_at timestamptz,editorial jsonb); create table settings(key text primary key,value jsonb,updated_at timestamptz default now());`)
 return db
}
async function catalog(db){return (await db.query(buildCatalogSql())).rows[0].result}
async function publish(db,p=payload(),snapshot){return db.exec(buildPublishSql(validateNewsPayload(p,{now}),snapshot??await catalog(db),{now}))}
const article=index=>{
 const item=payload();item.title+=` ${index}`
 item.body=brief(`номер ${index}`)
 item.editorial.sources[0].url+=`-${index}`
 return item
}
const queryDatabase=db=>async sql=>{
 const results=await db.exec(sql)
 return results.flatMap(result=>result.rows).find(row=>Object.hasOwn(row,'result'))?.result
}
test('a concise NEWS v2 brief is published without padding, an ISO date or a URL in the body', () => {
 const item=payload()
 assert.ok(item.body.split(/\s+/).length < 80)
 assert.doesNotMatch(item.body,/https?:\/\/|\d{4}-\d{2}-\d{2}/)
 const result=validateNewsPayload(item,{now})
 assert.equal(result.body,item.body)
 assert.equal(result.editorial.event_on,today,'the event date is stored as metadata, not in the text')
 assert.equal(result.editorial.format,'brief')
})

test('news dates, visible provenance, payload shape and freshness fail closed',()=>{
 assert.equal(calendarDate(new Date('2026-11-06T20:00:00Z')),'2026-11-07')
 assert.equal(validateNewsPayload(payload(),{now}).editorial.kind,'update')
 for(const change of [{event_on:tomorrow},{event_on:'2020-10-01'},{course_id:9},{published:false},{published:0},{news_eligible:false},{news_eligible:0},{body:'nothing'},{minutes:0},{cover_url:null},{cover_url:''},{cover_url:'http://cdn.example.org/image.jpg'},{cover_url:'https://user:secret@cdn.example.org/image.jpg'}])assert.throws(()=>validateNewsPayload({...payload(),...change},{now}))
 assert.throws(()=>validateNewsPayload({...payload(),editorial:{...payload().editorial,reviewer:''}},{now}))
 // The old rules required a visible URL and ISO date in the body; NEWS v2 rejects both.
 assert.throws(()=>validateNewsPayload({...payload(),body:payload().body+'\n\n[Официальный анонс](https://example.org/blog/release).'},{now}),/news_format:.*format_source_in_body/)
 assert.throws(()=>validateNewsPayload({...payload(),body:`${today}. `+payload().body},{now}),/news_format:.*format_iso_date/)
 assert.throws(()=>validateNewsPayload({...payload(),category:'Новости ИИ'},{now}),/news_format:category_unknown/)
 assert.equal(contentKey(validateNewsPayload(payload(),{now})),contentKey(validateNewsPayload({...payload(),body:payload().body+'  '},{now})))
})
test('missing, private or invalid cover images stop both dry run and publish before any database write',async()=>{
 for(const url of ['https://localhost/a.jpg','https://localhost.localdomain/a.jpg','https://127.1/a.jpg','https://10.0.0.1/a.jpg','https://169.254.169.254/a.jpg','https://[::1]/a.jpg','https://[::ffff:127.0.0.1]/a.jpg','https://192.168.1.2/a.jpg','https://100.64.0.1/a.jpg'])assert.throws(()=>validateNewsPayload({...payload(),cover_url:url},{now}),/cover_/)
 for(const publish of [false,true]){
  let writes=0,checks=0
  await assert.rejects(runPublisher({payload:[article(1),article(2)],projectRef:'dcdepwdxvadhludnubis',now,publish,localCourses:[],imageChecker:async()=>{checks++;throw Error('cover_image_invalid')},query:async sql=>{
   if(sql!==buildCatalogSql())writes++
   return {signature:'a'.repeat(32),news:[],courses:[],last:null}
  }}),/cover_image_invalid/)
  assert.ok(checks>0);assert.equal(writes,0)
 }
})
const jpeg=()=>{const bytes=Buffer.alloc(512,1);Buffer.from([255,216,255,224]).copy(bytes);bytes[510]=255;bytes[511]=217;return bytes}
const publicDns=async()=>[{address:'93.184.216.34',family:4}]
const imageResponse=(bytes=jpeg(),type='image/jpeg')=>new Response(bytes,{headers:{'content-type':type,'content-length':String(bytes.length)}})
test('cover verification requires matching MIME and image bytes with bounded size and deadline',async()=>{
 const good=await verifyNewsImage(payload().cover_url,{resolveHost:publicDns,fetcher:async()=>imageResponse()})
 assert.equal(good.mime,'image/jpeg');assert.equal(good.bytes,512);assert.match(good.sha256,/^[a-f0-9]{64}$/)
 for(const fetcher of [async()=>imageResponse(Buffer.from('<html>'+'.'.repeat(500)+'</html>')),async()=>imageResponse(jpeg(),'text/html'),async()=>imageResponse(Buffer.from([255,216,255,217])),async()=>imageResponse(Buffer.alloc(2097153,1)),async()=>new Response(Buffer.alloc(2097153,1),{headers:{'content-type':'image/jpeg'}}),async()=>new Response(null,{status:404})])await assert.rejects(verifyNewsImage(payload().cover_url,{resolveHost:publicDns,fetcher}),/cover_image_/)
 await assert.rejects(verifyNewsImage(payload().cover_url,{resolveHost:publicDns,timeoutMs:20,fetcher:async()=>new Promise(()=>{})}),/cover_image_timeout/)
 await assert.rejects(verifyNewsImage(payload().cover_url,{resolveHost:publicDns,timeoutMs:20,fetcher:async()=>new Response(new ReadableStream({start(controller){controller.enqueue(jpeg().subarray(0,64))}}),{headers:{'content-type':'image/jpeg'}})}),/cover_image_timeout/)
 await assert.rejects(verifyNewsImage(payload().cover_url,{resolveHost:publicDns,fetcher:async()=>new Response(jpeg(),{status:206,headers:{'content-type':'image/jpeg','content-range':'bytes 0-511/1024'}})}),/cover_image_range/)
 const png=Buffer.alloc(512,1);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.write('IHDR',12);Buffer.from([73,69,78,68,174,66,96,130]).copy(png,504)
 const webp=Buffer.alloc(512,1);webp.write('RIFF');webp.writeUInt32LE(504,4);webp.write('WEBPVP8 ',8)
 for(const [bytes,mime] of [[png,'image/png'],[webp,'image/webp']]){
  assert.equal((await verifyNewsImage(payload().cover_url,{resolveHost:publicDns,fetcher:async()=>imageResponse(bytes,mime)})).mime,mime)
  await assert.rejects(verifyNewsImage(payload().cover_url,{resolveHost:publicDns,fetcher:async()=>imageResponse(bytes,'image/jpeg')}),/cover_image_signature/)
 }
})
test('cover redirects validate every destination and DNS result before fetching',async()=>{
 let requests=0
 await assert.rejects(verifyNewsImage(payload().cover_url,{resolveHost:publicDns,fetcher:async()=>{requests++;return new Response(null,{status:302,headers:{location:'https://127.0.0.1/private'}})}}),/cover_/)
 assert.equal(requests,1)
 requests=0
 await assert.rejects(verifyNewsImage(payload().cover_url,{resolveHost:async()=>[{address:'10.0.0.1',family:4}],fetcher:async()=>{requests++;return imageResponse()}}),/cover_image_private_address/)
 assert.equal(requests,0)
 await assert.rejects(verifyNewsImage(payload().cover_url,{resolveHost:async()=>[{address:'93.184.216.34',family:4},{address:'::1',family:6}],fetcher:async()=>imageResponse()}),/cover_image_private_address/)
 requests=0
 const result=await verifyNewsImage(payload().cover_url,{resolveHost:publicDns,fetcher:async(url,options)=>{
  assert.equal(options.redirect,'manual');assert.deepEqual(options.addresses,[{address:'93.184.216.34',family:4}])
  requests++;return requests===1?new Response(null,{status:302,headers:{location:'https://other.example.org/final.jpg'}}):imageResponse()
 }})
 assert.equal(requests,2);assert.equal(result.bytes,512)
 await assert.rejects(verifyNewsImage(payload().cover_url,{resolveHost:publicDns,fetcher:async()=>new Response(null,{status:302,headers:{location:'/again'}})}),/cover_image_redirect_limit/)
})
test('dry run queries once and does not write; wrong target never queries',async()=>{
 let queries=0
 const query=async sql=>{queries++;assert.equal(sql,buildCatalogSql());return {signature:'a'.repeat(32),news:[],courses:[],last:null}}
 const result=await runPublisher({payload:payload(),projectRef:'dcdepwdxvadhludnubis',query,now,localCourses:[]})
 assert.equal(result.status,'dry_run');assert.equal(queries,1)
 await assert.rejects(runPublisher({payload:payload(),projectRef:'wrong',query,now,localCourses:[]}),/project_ref/)
 assert.equal(queries,1)
})
test('atomic publication writes exactly one news and receipts while preserving other settings',async()=>{
 const db=await database()
 try{
 await db.exec(`insert into settings values ('other','{"keep":true}',now());`)
 await publish(db)
 const rows=(await db.query('select * from lessons')).rows
 assert.equal(rows.length,1);assert.equal(rows[0].course_id,null);assert.equal(rows[0].news_eligible,true);assert.equal(rows[0].published,true)
 assert.deepEqual((await db.query("select value from settings where key='other'")).rows[0].value,{keep:true})
 assert.equal((await db.query("select count(*)::int n from settings where key like 'news-automation:receipt:%'")).rows[0].n,1)
 const last=(await db.query("select value from settings where key='news-automation:last'")).rows[0].value
 assert.equal(last.published_on,today)
 await publish(db)
 assert.equal((await db.query('select count(*)::int n from lessons')).rows[0].n,1)
 }finally{await db.close()}
})
test('SQL treats hostile dollar quotes and apostrophes as article text',async()=>{
 const db=await database()
 try{
 const article=payload();article.body+=" $publish$; delete from public.lessons; -- ' $$ ";article.title+=" ' $publish$"
 await publish(db,article)
 assert.equal((await db.query('select body from lessons')).rows[0].body,article.body.trim())
 }finally{await db.close()}
})
test('matching source article, normalized title or body is idempotent across edits',async()=>{
 for(const field of ['title','body','source','legacy_source']){
  const article=payload(),old={id:99,title:'Other older title',body:'Different body',editorial:{sources:[]}}
  if(field==='title')old.title=article.title.toUpperCase()
  if(field==='body')old.body=article.body.toUpperCase()
  if(field==='source')old.editorial.sources=[{url:article.editorial.sources[0].url+'?utm_source=old#fragment'}]
  if(field==='legacy_source')old.body='Old article with [source]('+article.editorial.sources[0].url+'?utm_campaign=old).'
  const result=await runPublisher({payload:article,projectRef:'dcdepwdxvadhludnubis',query:async sql=>{assert.equal(sql,buildCatalogSql());return {signature:'a'.repeat(32),news:[old],courses:[],last:null}},publish:true,now,localCourses:[]})
  assert.equal(result.status,'duplicate');assert.equal(result.id,99)
 }
})
test('cadence admits the third local calendar day and refuses earlier days',async()=>{
 const db=await database()
 try{
 await db.exec("insert into settings(key,value) values('news-automation:last',jsonb_build_object('published_on',((clock_timestamp() at time zone 'Asia/Qyzylorda')::date-2)::text))")
 await assert.rejects(publish(db),/cadence_not_due/)
 await db.exec('rollback')
 await db.exec("update settings set value=jsonb_build_object('published_on',((clock_timestamp() at time zone 'Asia/Qyzylorda')::date-3)::text) where key='news-automation:last'")
 await publish(db)
 assert.equal((await db.query('select count(*)::int n from lessons')).rows[0].n,1)
 }finally{await db.close()}
})
test('CLI transport uses executable arguments, only one result envelope, private temporary SQL and cleanup',async()=>{
 const workdir=path.resolve('test-results/news-publish-transport')
 await mkdir(workdir,{recursive:true})
 try{
 const query=await createCliQuery({cli:process.execPath,projectRef:'dcdepwdxvadhludnubis',workdir,execute:async(exe,args,options)=>{
  assert.equal(exe,process.execPath);assert.equal(options.shell,false);assert.equal(options.windowsHide,true)
  assert.deepEqual(args.slice(0,5),['db','query','--linked','--project-ref','dcdepwdxvadhludnubis'])
  assert.deepEqual(args.slice(-2),['--output','json'])
  assert.equal(await readFile(args[6],'utf8'),'select private_body')
  return {stdout:'{"rows":[{"result":{"status":"dry_run"}}]}'}
 }})
 assert.deepEqual(await query('select private_body'),{status:'dry_run'})
 assert.deepEqual(await readdir(path.join(workdir,'test-results/news-publisher')),[])
 assert.throws(()=>parseCliEnvelope('{"rows":[{"result":{}},{"result":{}}]}'),/cli_result_envelope/)
 assert.throws(()=>parseCliEnvelope('private database error'),/cli_json_response/)
 }finally{
  const base=path.resolve('test-results'),target=path.resolve(workdir),relative=path.relative(base,target)
  assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative))
  await rm(target,{recursive:true,force:true})
 }
})
test('batch validation rejects any invalid entry or duplicate before querying or writing',async()=>{
 let reads=0
 const query=async()=>{reads++;throw Error('unexpected_query')}
 const sameSource=article(2);sameSource.editorial.sources=article(1).editorial.sources
 const sameBody=article(2);sameBody.body=article(1).body
 for(const [entries,reason] of [[[],/batch_size/],[Array.from({length:21},(_,i)=>article(i)),/batch_size/],[[article(1),{...article(2),minutes:0}],/payload_minutes/],[[article(1),article(1)],/batch_duplicate_article/],[[article(1),{...article(2),title:article(1).title}],/batch_duplicate_article/],[[article(1),sameBody],/batch_duplicate_article/],[[article(1),sameSource],/batch_duplicate_article/],[[article(1),{...article(2),category:'Инструменты'}],/news_format:category_unknown/]]){
  await assert.rejects(runPublisher({payload:entries,projectRef:'dcdepwdxvadhludnubis',query,now,publish:true,localCourses:[]}),reason)
 }
 assert.equal(reads,0)
 assert.equal(validateNewsBatch([article(1),article(2)],{now}).length,2)
})
test('batch is atomic, idempotent, and subject to one cadence check',async()=>{
 const db=await database()
 try{
 const query=queryDatabase(db),entries=[article(1),article(2),article(3)]
 const prepared=buildPublishSql(entries,await catalog(db),{now})
 const dry=await runPublisher({payload:entries,projectRef:'dcdepwdxvadhludnubis',query,now,localCourses:[]})
 assert.equal(dry.status,'dry_run');assert.equal(dry.publish_count,3)
 assert.equal((await db.query('select count(*)::int n from lessons')).rows[0].n,0)
 const result=await runPublisher({payload:entries,projectRef:'dcdepwdxvadhludnubis',query,now,publish:true,localCourses:[]})
 assert.equal(result.status,'published');assert.deepEqual(result.ids,[1,2,3])
 const last=(await db.query("select value from settings where key='news-automation:last'")).rows[0].value
 assert.deepEqual(last.lesson_ids,[1,2,3]);assert.equal(last.batch_key,result.batch_key)
 const durableRetry=await query(prepared)
 assert.equal(durableRetry.status,'duplicate');assert.deepEqual(durableRetry.ids,[1,2,3])
 const retry=await runPublisher({payload:entries,projectRef:'dcdepwdxvadhludnubis',query,now,publish:true,localCourses:[]})
 assert.equal(retry.status,'duplicate');assert.deepEqual(retry.ids,[1,2,3]);assert.equal(retry.batch_key,result.batch_key)
 const blocked=await runPublisher({payload:[article(4),article(5)],projectRef:'dcdepwdxvadhludnubis',query,now,publish:true,localCourses:[]})
 assert.equal(blocked.status,'not_due')
 assert.equal((await db.query('select count(*)::int n from lessons')).rows[0].n,3)
 }finally{await db.close()}
})
test('failing the second article rolls back the whole batch and every receipt',async()=>{
 const db=await database()
 try{
 await db.exec("alter table lessons add constraint reject_second check(title not like '% 2')")
 await assert.rejects(runPublisher({payload:[article(1),article(2),article(3)],projectRef:'dcdepwdxvadhludnubis',query:queryDatabase(db),now,publish:true,localCourses:[]}),/reject_second/)
 await db.exec('rollback')
 assert.equal((await db.query('select count(*)::int n from lessons')).rows[0].n,0)
 assert.equal((await db.query('select count(*)::int n from settings')).rows[0].n,0)
 await db.exec("alter table lessons drop constraint reject_second; alter table settings add constraint reject_batch_receipt check(key not like 'news-automation:batch-receipt:%')")
 await assert.rejects(runPublisher({payload:[article(1),article(2)],projectRef:'dcdepwdxvadhludnubis',query:queryDatabase(db),now,publish:true,localCourses:[]}),/reject_batch_receipt/)
 await db.exec('rollback')
 assert.equal((await db.query('select count(*)::int n from lessons')).rows[0].n,0)
 assert.equal((await db.query('select count(*)::int n from settings')).rows[0].n,0)
 }finally{await db.close()}
})
test('partial existing batch skips exact existing articles and publishes the remainder together',async()=>{
 const db=await database()
 try{
 const query=queryDatabase(db)
 await runPublisher({payload:article(1),projectRef:'dcdepwdxvadhludnubis',query,now,publish:true,localCourses:[]})
 let result=await runPublisher({payload:[article(1),article(2)],projectRef:'dcdepwdxvadhludnubis',query,now,publish:true,localCourses:[]})
 assert.equal(result.status,'not_due')
 await db.exec("update settings set value=jsonb_build_object('published_on',((clock_timestamp() at time zone 'Asia/Qyzylorda')::date-3)::text) where key='news-automation:last'")
 result=await runPublisher({payload:[article(1),article(2)],projectRef:'dcdepwdxvadhludnubis',query,now,publish:true,localCourses:[]})
 assert.equal(result.status,'published');assert.deepEqual(result.ids,[1,2]);assert.deepEqual(result.inserted_ids,[2])
 assert.equal((await db.query('select count(*)::int n from lessons')).rows[0].n,2)
 }finally{await db.close()}
})
test('a rolling source can announce a later dated event without duplicating the same event',async()=>{
 const current=article(1),old={...article(2),id:10}
 current.editorial.sources[0].url='https://example.org/changelog'
 delete old.event_on
 old.editorial.sources=[{url:'https://example.org/changelog'}];old.editorial.event_on=today
 const query=async sql=>{
  assert.equal(sql,buildCatalogSql())
  return {signature:'a'.repeat(32),news:[old],courses:[],last:null}
 }
 assert.equal((await runPublisher({payload:current,projectRef:'dcdepwdxvadhludnubis',query,now,localCourses:[]})).status,'duplicate')
 old.editorial.event_on=calendarDate(new Date(now.valueOf()-86400000))
 assert.equal((await runPublisher({payload:current,projectRef:'dcdepwdxvadhludnubis',query,now,localCourses:[]})).status,'dry_run')
 delete old.editorial.event_on
 assert.equal((await runPublisher({payload:current,projectRef:'dcdepwdxvadhludnubis',query,now,localCourses:[]})).status,'dry_run')
})
test('published course and historical authored bodies are both protected',async()=>{
 const sample=payload()
 for(const local of [false,true])await assert.rejects(runPublisher({payload:sample,projectRef:'dcdepwdxvadhludnubis',query:async()=>({signature:'a'.repeat(32),news:[],courses:local?[]:[{id:5,body:sample.body}],last:null}),now,localCourses:local?[{id:'archive:5',body:sample.body}]:[]}),/course_overlap/)
 const localCourses=await loadLocalCourses()
 assert.equal(localCourses.length,47)
 assert.ok(localCourses.some(item=>item.id==='path:foundations:block-1'))
 const paths=JSON.parse(await readFile(new URL('../content/ai-practice-2026-10-25/paths.json',import.meta.url),'utf8'))
 const pathLesson=paths.courses[0].lessons[0]
 // A format-valid brief whose «Зачем тебе» copies 110 contiguous words of a paid lesson is still blocked.
 const words=normalizedNewsText(pathLesson.body).split(' ')
 let copy
 for(let start=0;start+110<=words.length&&!copy;start++){
  const candidate=article(20);candidate.body=candidate.body.replace(/Зачем тебе: .*$/s,`Зачем тебе: ${words.slice(start,start+110).join(' ')}.`)
  if(!newsFormatIssues(candidate).length)copy=candidate
 }
 assert.ok(copy,'a format-valid copy of the course text exists')
 await assert.rejects(runPublisher({payload:copy,projectRef:'dcdepwdxvadhludnubis',query:async()=>({signature:'a'.repeat(32),news:[],courses:[],last:null}),now,localCourses}),/course_overlap/)
 await assert.rejects(loadLocalCourses(new URL('../content/ai-practice-2026-10-25/training.json',import.meta.url),new URL('../test-results/missing-path-course.json',import.meta.url)),/ENOENT/)
})
test('catalog changes, cadence and receipt failure leave no partial publication',async()=>{
 const db=await database()
 try{
 const snapshot=await catalog(db)
 await db.exec("insert into lessons(title,kind,body,published) values('changed','lesson','body',false)")
 await assert.rejects(publish(db,payload(),snapshot),/catalog_changed/)
 await db.exec('rollback')
 assert.equal((await db.query('select count(*)::int n from settings')).rows[0].n,0)
 await publish(db)
 const second=payload();second.title+=' второй';second.body+=' Уникальное продолжение.';second.editorial.sources[0].url+='-2'
 await assert.rejects(publish(db,second),/cadence_not_due/)
 await db.exec('rollback')
 assert.equal((await db.query('select count(*)::int n from lessons')).rows[0].n,2)
 await db.exec("delete from settings where key='news-automation:last'; alter table settings add constraint reject_receipt check (key not like 'news-automation:receipt:%') not valid;")
 await assert.rejects(publish(db,second),/reject_receipt/)
 await db.exec('rollback')
 assert.equal((await db.query('select count(*)::int n from lessons')).rows[0].n,2)
 }finally{await db.close()}
})

const projectRef='dcdepwdxvadhludnubis',emptyCatalog=async()=>({signature:'a'.repeat(32),news:[],courses:[],last:null})
const jpegSized=(width,height)=>Buffer.concat([
 Buffer.from([255,216]),
 Buffer.from([255,224,0,16]),Buffer.from('JFIF\0'),Buffer.from([1,1,0,0,1,0,1,0,0]),
 Buffer.from([255,192,0,17,8,height>>8,height&255,width>>8,width&255,3,1,34,0,2,17,1,3,17,1]),
 Buffer.from([255,218,0,2]),Buffer.alloc(400,1),Buffer.from([255,217]),
])
test('cover pixel size is read from the already downloaded bytes of every accepted format',async()=>{
 assert.deepEqual(imageSize(jpegSized(1600,900),'image/jpeg'),{width:1600,height:900})
 assert.equal(imageSize(jpeg(),'image/jpeg'),null,'a JPEG without a frame header has no known size')
 const png=Buffer.alloc(64,0);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.write('IHDR',12);png.writeUInt32BE(1440,16);png.writeUInt32BE(810,20)
 assert.deepEqual(imageSize(png,'image/png'),{width:1440,height:810})
 const vp8x=Buffer.alloc(64,0);vp8x.write('RIFF');vp8x.write('WEBPVP8X',8);vp8x.writeUIntLE(1199,24,3);vp8x.writeUIntLE(674,27,3)
 assert.deepEqual(imageSize(vp8x,'image/webp'),{width:1200,height:675})
 const vp8=Buffer.alloc(64,0);vp8.write('RIFF');vp8.write('WEBPVP8 ',8);Buffer.from([0x9d,0x01,0x2a]).copy(vp8,23);vp8.writeUInt16LE(1280,26);vp8.writeUInt16LE(720,28)
 assert.deepEqual(imageSize(vp8,'image/webp'),{width:1280,height:720})
 const vp8l=Buffer.alloc(64,0);vp8l.write('RIFF');vp8l.write('WEBPVP8L',8);vp8l[20]=0x2f;vp8l.writeUInt32LE((1919)|(1079<<14),21)
 assert.deepEqual(imageSize(vp8l,'image/webp'),{width:1920,height:1080})
 const gif=Buffer.alloc(16,0);gif.write('GIF89a');gif.writeUInt16LE(960,6);gif.writeUInt16LE(540,8)
 assert.deepEqual(imageSize(gif,'image/gif'),{width:960,height:540})
 const result=await verifyNewsImage(payload().cover_url,{resolveHost:publicDns,fetcher:async()=>imageResponse(jpegSized(1440,810))})
 assert.equal(result.width,1440);assert.equal(result.height,810)
})
test('NEWS v2 cover is a wide frame from 1200 px: small, square or unknown sizes stop the run before the catalog read',async()=>{
 for(const image of [{mime:'image/jpeg',width:960,height:540},{mime:'image/png',width:1600,height:1600},{mime:'image/webp',width:1600,height:600},{mime:'image/jpeg'},{mime:'image/gif',width:640,height:360}])assert.throws(()=>assertCoverSize(image),/cover_too_small/,JSON.stringify(image))
 for(const image of [{mime:'image/jpeg',width:1200,height:675},{mime:'image/png',width:1200,height:630},{mime:'image/webp',width:2400,height:1350},{mime:'image/gif',width:800,height:450}])assert.doesNotThrow(()=>assertCoverSize(image),JSON.stringify(image))
 let reads=0
 await assert.rejects(publishNews({payload:payload(),projectRef,now,localCourses:[],imageChecker:async()=>({mime:'image/jpeg',bytes:900,width:960,height:540}),query:async()=>{reads++;return emptyCatalog()}}),/cover_too_small/)
 assert.equal(reads,0)
})
test('dry run returns the channel post preview and warns about hotlinked media without blocking',async()=>{
 const result=await runPublisher({payload:payload(),projectRef,query:emptyCatalog,now,localCourses:[]})
 assert.equal(result.status,'dry_run')
 assert.deepEqual(result.warnings.map(warning=>warning.code),['cover_not_self_hosted'])
 const [post]=result.telegram_previews
 assert.match(post,/^📰 <b>Сервис заметок получил экспорт/)
 assert.match(post,/Заметки теперь можно выгрузить в документ/)
 assert.match(post,/• Экспорт заметок сохраняет заголовки/)
 assert.match(post,/Источник: Example$/)
 assert.doesNotMatch(post,/https?:|\d{4}-\d{2}-\d{2}|Читать полностью/)
 assert.ok(post.length<=1024)
 const hosted=await runPublisher({payload:{...payload(),cover_url:'https://elaz-ed.vercel.app/news/2026-12-09/export.webp'},projectRef,query:emptyCatalog,now,localCourses:[]})
 assert.deepEqual(hosted.warnings,[])
 const withImage={...payload(),body:payload().body+'\n\n![Окно экспорта заметки в редактор документов](https://cdn.example.org/export.webp "Кадр: Example")'}
 assert.deepEqual(publishWarnings([withImage]).map(warning=>warning.code),['cover_not_self_hosted','inline_image_not_self_hosted'])
})
test('the practice block must name an existing course lesson',async()=>{
 const item=payload();item.editorial.practice={course_key:'media',lesson_key:'block-6',cta:'Преврати запись встречи в текст'}
 assert.equal((await runPublisher({payload:item,projectRef,query:emptyCatalog,now,localCourses:[{id:'path:media:block-6',body:'урок'}]})).status,'dry_run')
 await assert.rejects(runPublisher({payload:item,projectRef,query:emptyCatalog,now,localCourses:[{id:'path:media:block-5',body:'урок'}]}),/practice_unknown/)
 assert.throws(()=>validateNewsPayload({...item,editorial:{...item.editorial,practice:{course_key:'Media!',lesson_key:'block-6'}}},{now}),/editorial_incomplete/)
})
test('a new publication cannot use the branded OG cover kept for rewritten old news',()=>{
 const item=payload();item.editorial={...item.editorial,cover_kind:'brand_template',cover_credit:'OG CRE8R'}
 assert.throws(()=>validateNewsPayload(item,{now}),error=>error.message==='news_format:cover_brand_template'&&error.issues[0].field==='editorial.cover_kind')
 assert.throws(()=>validateNewsBatch([article(1),item],{now}),error=>error.issues.some(issue=>issue.index===2&&issue.code==='cover_brand_template'))
})
test('format errors list every issue with the article number before any network or database access',async()=>{
 let reads=0,checks=0
 const bad=article(2);bad.body+=`\n\nДата события: ${today}.`;bad.category='Инструменты'
 const error=await publishNews({payload:[article(1),bad],projectRef,now,localCourses:[],imageChecker:async()=>{checks++},query:async()=>{reads++}}).catch(error=>error)
 assert.match(error.message,/^news_format:/)
 assert.ok(error.issues.every(issue=>issue.index===2&&issue.message&&issue.field))
 assert.deepEqual([...new Set(error.issues.map(issue=>issue.code))].sort(),['category_unknown','format_banned_phrase','format_iso_date'])
 assert.equal(reads+checks,0)
})
test('three explainers built on one set of extra headings are a template batch',async()=>{
 const example=JSON.parse(await readFile(new URL('../content/news/_examples/explainer-gemini-hydrogen.json',import.meta.url),'utf8'))
 const at=new Date('2026-11-16T08:00:00Z')
 const copies=[1,2,3].map(index=>({...example,title:`${example.title} ${index}`,body:example.body.replace('Зачем тебе:',`Вариант ${index}.\n\nЗачем тебе:`),editorial:{...example.editorial,sources:[{title:'Google',url:`https://blog.google/example-${index}`}]}}))
 assert.throws(()=>validateNewsBatch(copies,{now:at}),error=>error.message==='news_format:batch_template'&&/3 из 3/.test(error.issues[0].message))
 assert.equal(validateNewsBatch(copies.slice(0,2),{now:at}).length,2,'two articles are not a batch pattern')
 assert.equal(validateNewsBatch([article(1),article(2),article(3)],{now}).length,3,'the shared NEWS v2 skeleton is not a template')
})
