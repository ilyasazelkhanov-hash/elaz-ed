// Targeted rewrite of already published news by a rewrites file (content/news/rewrites/*.json).
// node scripts/news-rewrite.mjs --file <rewrites.json> [--dry-run | --apply | --ids]
// Each entry names the old row by its exact title, subtitle and SHA-256 of the body, and carries the new
// title, subtitle, body, category, minutes and editorial. A row whose editorial was edited after publication
// (a date, a source, a note, the cover fields) is left for a person: the rewrite replaces editorial as a whole.
// ID, published_at, cover, emoji, likes, saves and access are never touched. The database is reached the same
// way as scripts/publish-news.mjs.
import {readFile} from 'node:fs/promises'
import {createHash,randomBytes} from 'node:crypto'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {readingMinutes} from '../supabase/functions/_shared/reading-time.ts'
import {normalizeEditorial} from '../supabase/functions/_shared/editorial.ts'
import {assertNoCourseOverlap} from '../supabase/functions/_shared/news-policy.ts'
import {isSelfHostedNewsMedia,newsBatchFormatIssues,newsFormatIssues,newsFormatWarnings} from '../supabase/functions/_shared/news-format.ts'
import {newsTelegramPost} from '../supabase/functions/_shared/news.ts'
import {calendarDate,canonicalSource,createCliQuery,loadLocalCourses,telegramPreviewIssues} from './publish-news.mjs'

const expectedProject='dcdepwdxvadhludnubis'
const fail=code=>{throw Error(code)}
export const sha256=value=>createHash('sha256').update(value,'utf8').digest('hex')
const record=value=>value&&typeof value==='object'&&!Array.isArray(value)
const sameKeys=(value,keys)=>record(value)&&Object.keys(value).sort().join(',')===[...keys].sort().join(',')
/** Key order does not change the meaning of JSON: the rewrite key and the editorial check ignore it. */
export function stableJson(value){
 if(Array.isArray(value))return `[${value.map(stableJson).join(',')}]`
 if(record(value))return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`
 return JSON.stringify(value)
}
/** One receipt per entry: the hash of what is matched and what is written. */
export const rewriteKey=entry=>sha256(stableJson({match:entry.match,new:entry.new}))
export const receiptKey=key=>`news-rewrite:receipt:${key}`
/** refresh_news edits at most ten channel posts per call. */
export const REFRESH_LIMIT=10
export function refreshBatches(ids){
 const batches=[]
 for(let i=0;i<ids.length;i+=REFRESH_LIMIT)batches.push({mode:'refresh_news',ids:ids.slice(i,i+REFRESH_LIMIT)})
 return batches
}

const MATCH_FIELDS=['old_title','old_body_sha256','old_subtitle']
const NEW_FIELDS=['title','subtitle','body','category','minutes','editorial']
// News speak to the reader as «ты»: no «вы/ваш» and no plural imperative («проверьте»).
const FORMAL_PRONOUN=/(?<![\p{L}])(?:вы|вас|вам|вами|ваш[а-яё]*)(?![\p{L}])/giu
const FORMAL_IMPERATIVE=/(?<![\p{L}])[а-яё]{2,}(?:йте|ьте)(?![\p{L}])/giu
const NOT_IMPERATIVE=new Set(['сайте'])
export function formalAddress(text){
 const found=[...String(text).matchAll(FORMAL_PRONOUN)].map(match=>match[0])
 for(const match of String(text).matchAll(FORMAL_IMPERATIVE))if(!NOT_IMPERATIVE.has(match[0].toLocaleLowerCase('ru')))found.push(match[0])
 return found
}

function formatFailure(issues){
 const error=Error(`news_rewrite_format:${[...new Set(issues.map(issue=>issue.code))].join(',')}`)
 error.issues=issues
 return error
}
function entryShape(entry){
 if(!sameKeys(entry,['match','new'])||!sameKeys(entry.match,MATCH_FIELDS))fail('rewrite_match_fields')
 // cover_url, emoji, published_at and the rest are not part of a rewrite: an unknown field is a mistake, not an extra.
 if(!sameKeys(entry.new,NEW_FIELDS))fail('rewrite_new_fields')
 const {old_title,old_body_sha256,old_subtitle}=entry.match
 if(typeof old_title!=='string'||!old_title.trim()||old_title.length>240)fail('rewrite_match_title')
 if(typeof old_body_sha256!=='string'||!/^[a-f0-9]{64}$/.test(old_body_sha256))fail('rewrite_match_sha256')
 if(typeof old_subtitle!=='string'||old_subtitle.length>500)fail('rewrite_match_subtitle')
 for(const [field,max] of [['title',240],['subtitle',500],['body',50000],['category',80]]){
  const value=entry.new[field]
  if(typeof value!=='string'||!value||value!==value.trim()||value.length>max)fail(`rewrite_new_${field}`)
 }
 if(!Number.isInteger(entry.new.minutes)||entry.new.minutes<1||entry.new.minutes>30)fail('rewrite_new_minutes')
 if(!record(entry.new.editorial))fail('rewrite_new_editorial')
}
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value

/**
 * Every problem of the file at once, before any database access. The new versions must pass the same NEWS v2
 * format, channel post and course-copy checks as a new publication; the branded OG cover is allowed here only.
 */
export function validateRewrites(value,{now=new Date(),localCourses=[]}={}){
 if(!Array.isArray(value)||value.length<1||value.length>20)fail('rewrite_file_must_be_one_to_twenty')
 value.forEach(entryShape)
 const today=calendarDate(now),issues=[],warnings=[]
 const practiceIds=new Set(localCourses.map(item=>item.id))
 const seenOld=new Map(),seenNew=new Map()
 const rewrites=value.map((entry,i)=>{
  const index=i+1,next=entry.new,add=(code,field,message)=>issues.push({index,code,field,message})
  for(const issue of [...newsFormatIssues(next),...telegramPreviewIssues(next)])issues.push({index,...issue})
  if(next.minutes!==readingMinutes(next.body))add('rewrite_minutes','minutes',`Время чтения ${next.minutes} мин, по тексту ${readingMinutes(next.body)}.`)
  let editorial=null
  try{editorial=normalizeEditorial(next.editorial,{requireUpdateReview:true,today})}catch(error){add('rewrite_editorial','editorial',String(error.message).slice(0,160))}
  if(editorial){
   if(editorial.kind!=='update')add('rewrite_editorial','editorial.kind','Новость переписывается как обновление: kind = update.')
   // What the editor and API would drop on the next save must not be written now.
   if(stableJson(editorial)!==stableJson(next.editorial))add('rewrite_editorial','editorial','Нормализатор отбрасывает или меняет поля editorial: запиши их в том виде, в каком их сохранит API.')
   if(!validDate(editorial.event_on))add('rewrite_event_on','editorial.event_on','Нужна дата события event_on (ГГГГ-ММ-ДД), как у опубликованной новости.')
   for(const source of editorial.sources??[]){try{canonicalSource(source.url)}catch{add('rewrite_source_url','editorial.sources',`Ссылка источника «${source.title}» должна вести на конкретный анонс по https.`)}}
   const practice=editorial.practice
   if(practice&&!practiceIds.has(`path:${practice.course_key}:${practice.lesson_key}`))add('practice_unknown','editorial.practice',`Урока ${practice.course_key}/${practice.lesson_key} нет в программе курсов.`)
   if(editorial.review_due&&editorial.review_due<today)warnings.push({index,code:'review_due_passed',message:`Срок проверки фактов (${editorial.review_due}) прошёл. Переписан только текст, факты не сверялись заново.`})
  }
  for(const [field,text] of [['title',next.title],['subtitle',next.subtitle],['body',next.body],['editorial.practice.cta',next.editorial?.practice?.cta??'']]){
   const found=formalAddress(text)
   if(found.length)add('rewrite_formal_address',field,`Обращение на «вы»: ${found.slice(0,3).map(word=>`«${word}»`).join(', ')}. Новости пишутся на «ты».`)
  }
  try{assertNoCourseOverlap(next.body,localCourses)}catch{add('course_overlap','body','Текст совпадает с уроком курса.')}
  const oldKey=`${entry.match.old_title}\n${entry.match.old_body_sha256}`
  if(seenOld.has(oldKey))add('rewrite_duplicate','match',`Та же новость уже переписывается в записи ${seenOld.get(oldKey)}.`)
  else seenOld.set(oldKey,index)
  if(seenNew.has(next.title))add('rewrite_duplicate','title',`Тот же новый заголовок в записи ${seenNew.get(next.title)}.`)
  else seenNew.set(next.title,index)
  for(const warning of newsFormatWarnings(next))warnings.push({index,...warning})
  return {index,key:rewriteKey(entry),match:entry.match,new:next,new_body_sha256:sha256(next.body)}
 })
 issues.push(...newsBatchFormatIssues(value.map(entry=>entry.new)))
 if(issues.length)throw formatFailure(issues)
 return {rewrites,warnings}
}

function sqlJson(value){
 const serialized=JSON.stringify(value)
 let tag
 do{tag='$rewrite_'+randomBytes(12).toString('hex')+'$'}while(serialized.includes(tag))
 return `${tag}${serialized}${tag}::jsonb`
}
const bodyHash=alias=>`encode(sha256(convert_to(${alias}.body,'UTF8')),'hex')`
// jsonb::text is canonical (sorted keys, fixed spacing): the same editorial always gives the same hash.
const editorialHash=alias=>`encode(sha256(convert_to(coalesce(${alias}.editorial::text,'null'),'UTF8')),'hex')`
/**
 * Read-only, enforced by a read-only transaction: standalone news rows whose title is an old or a new title of
 * the file, rows named by earlier receipts, and those receipts. Bodies never leave the database, only their
 * hashes. Editorial is read to see what an editor changed after publication; it is never printed.
 */
export function buildReadSql(rewrites){
 const p=sqlJson({titles:[...new Set(rewrites.flatMap(item=>[item.match.old_title,item.new.title]))],keys:rewrites.map(item=>receiptKey(item.key))})
 return `begin transaction read only;
select jsonb_build_object(
 'rows',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'title',l.title,'subtitle',l.subtitle,'body_sha256',${bodyHash('l')},'editorial',l.editorial,'editorial_sha256',${editorialHash('l')},'cover_url',l.cover_url,'emoji',l.emoji,'published',l.published) order by l.id)
  from public.lessons l
  where l.kind='lesson' and l.course_id is null and (
   l.title in (select jsonb_array_elements_text(input.p->'titles'))
   or l.id in (select (s.value->>'lesson_id')::bigint from public.settings s where s.key in (select jsonb_array_elements_text(input.p->'keys')) and s.value->>'lesson_id' ~ '^[1-9][0-9]{0,17}$'))),'[]'::jsonb),
 'receipts',coalesce((select jsonb_object_agg(s.key,s.value) from public.settings s where s.key in (select jsonb_array_elements_text(input.p->'keys'))),'{}'::jsonb)
) as result from (select ${p} as p) input;
commit;`
}

/**
 * Editorial keys an editor set after publication that the rewrite would lose or change. A clean row holds only
 * what the publish CLI stored (kind, checked_on, review_due, reviewer, sources, event_on), all of them kept by
 * the rewrite; source titles are renamed to the publisher on purpose, so sources compare by URL only.
 */
export function editorialChanges(current,next){
 if(!record(current))return []
 const urls=list=>JSON.stringify((Array.isArray(list)?list:[]).map(source=>record(source)?source.url??null:null))
 return Object.keys(current).filter(key=>{
  const value=current[key]
  if(value==null||value==='')return false
  if(key==='sources')return urls(value)!==urls(next?.[key])
  return stableJson(value)!==stableJson(next?.[key])
 }).sort()
}

/**
 * Status of every entry against the database snapshot:
 * matched (one row has the old title, subtitle and body hash), already_applied, and the cases that need a person:
 * hash_mismatch (the old title with another body: edited in the admin editor), subtitle_changed,
 * editorial_changed (dates, sources, notes or cover fields edited after publication), ambiguous,
 * changed_after_rewrite (a receipt exists, but the row is neither old nor new) and not_found.
 */
export function planRewrites(rewrites,snapshot){
 if(!record(snapshot)||!Array.isArray(snapshot.rows)||!record(snapshot.receipts))fail('rewrite_snapshot_response')
 const rows=snapshot.rows
 for(const row of rows)if(!Number.isSafeInteger(row?.id)||row.id<1||typeof row.title!=='string'||!/^[a-f0-9]{64}$/.test(row.body_sha256??'')||!/^[a-f0-9]{64}$/.test(row.editorial_sha256??''))fail('rewrite_snapshot_response')
 return rewrites.map(item=>{
  const {match}=item,receipt=snapshot.receipts[receiptKey(item.key)]
  const base={index:item.index,key:item.key,title:{from:match.old_title,to:item.new.title},subtitle:{from:match.old_subtitle,to:item.new.subtitle}}
  const old=rows.filter(row=>row.title===match.old_title&&row.body_sha256===match.old_body_sha256)
  if(old.length>1)return {...base,status:'ambiguous',id:null,ids:old.map(row=>row.id)}
  if(old.length===1){
   const row=old[0]
   if(row.subtitle!==match.old_subtitle)return {...base,status:'subtitle_changed',id:row.id,subtitle:{...base.subtitle,current:row.subtitle}}
   // Only key names leave the plan, never the values: a note or a date may be the editor's work in progress.
   const changed=editorialChanges(row.editorial,item.new.editorial)
   if(changed.length)return {...base,status:'editorial_changed',id:row.id,editorial_changed:changed}
   return {...base,status:'matched',id:row.id,row}
  }
  const rewritten=rows.filter(row=>row.title===item.new.title&&row.body_sha256===item.new_body_sha256&&(!receipt||row.id===Number(receipt.lesson_id)))
  if(rewritten.length===1)return {...base,status:'already_applied',id:rewritten[0].id,row:rewritten[0]}
  if(receipt){
   const row=rows.find(candidate=>candidate.id===Number(receipt.lesson_id))
   return {...base,status:row?'changed_after_rewrite':'not_found',id:row?.id??null}
  }
  const edited=rows.filter(row=>row.title===match.old_title)
  if(edited.length)return {...base,status:'hash_mismatch',id:edited.length===1?edited[0].id:null,ids:edited.map(row=>row.id)}
  return {...base,status:'not_found',id:null}
 })
}

/**
 * One transaction. Every planned row is locked and checked again (title, subtitle, body hash, editorial as read,
 * standalone lesson) before the first write: if any changed since the read, nothing is written and the conflict
 * is reported.
 */
export function buildApplySql(planned,{file='rewrites'}={}){
 const entries=planned.map(item=>({key:item.key,id:item.id,old_title:item.match.old_title,old_subtitle:item.match.old_subtitle,old_body_sha256:item.match.old_body_sha256,old_editorial_sha256:item.old_editorial_sha256,new_body_sha256:item.new_body_sha256,new:item.new}))
 if(!entries.length||entries.some(entry=>!Number.isSafeInteger(entry.id)||entry.id<1||!/^[a-f0-9]{64}$/.test(entry.old_editorial_sha256??'')))fail('rewrite_apply_plan')
 const p=sqlJson({file,entries})
 let block
 do{block='$apply_'+randomBytes(12).toString('hex')+'$'}while(p.includes(block))
 return `begin;
select pg_advisory_xact_lock(hashtext('news-rewrite:apply'));
create temporary table news_rewrite_result(result jsonb) on commit drop;
do ${block}
declare p jsonb := ${p}; e jsonb; r record; conflicts jsonb := '[]'::jsonb; updated jsonb := '[]'::jsonb;
begin
 for e in select value from jsonb_array_elements(p->'entries') loop
  select l.id,l.kind,l.course_id,l.title,l.subtitle,${bodyHash('l')} as body_sha256,${editorialHash('l')} as editorial_sha256 into r from public.lessons l where l.id=(e->>'id')::bigint for update;
  if not found or r.kind<>'lesson' or r.course_id is not null or r.title<>e->>'old_title' or r.subtitle<>e->>'old_subtitle' or r.body_sha256<>e->>'old_body_sha256' or r.editorial_sha256<>e->>'old_editorial_sha256' then
   conflicts := conflicts||jsonb_build_array(jsonb_build_object('id',(e->>'id')::bigint,'key',e->>'key'));
  end if;
 end loop;
 if jsonb_array_length(conflicts)>0 then
  insert into news_rewrite_result values(jsonb_build_object('status','conflict','conflicts',conflicts,'updated_ids','[]'::jsonb));
  return;
 end if;
 for e in select value from jsonb_array_elements(p->'entries') loop
  update public.lessons set title=e->'new'->>'title',subtitle=e->'new'->>'subtitle',body=e->'new'->>'body',category=e->'new'->>'category',minutes=(e->'new'->>'minutes')::int,editorial=e->'new'->'editorial',updated_at=clock_timestamp()
  where id=(e->>'id')::bigint;
  insert into public.settings(key,value) values('news-rewrite:receipt:'||(e->>'key'),jsonb_build_object('lesson_id',(e->>'id')::bigint,'rewrite_key',e->>'key','file',p->>'file','old_body_sha256',e->>'old_body_sha256','new_body_sha256',e->>'new_body_sha256','applied_at',clock_timestamp()))
  on conflict(key) do update set value=excluded.value,updated_at=clock_timestamp();
  updated := updated||to_jsonb((e->>'id')::bigint);
 end loop;
 insert into news_rewrite_result values(jsonb_build_object('status','applied','updated_ids',updated,'conflicts','[]'::jsonb));
end;
${block};
select result from news_rewrite_result;
commit;`
}

const previewBot={username:'preview_bot',main_app:true}
function entryReport(item,rewrite){
 const {row,...report}=item
 if(row)report.published=row.published===true
 if(row&&['matched','already_applied'].includes(item.status)){
  report.telegram_preview=newsTelegramPost({...rewrite.new,id:row.id,emoji:row.emoji,cover_url:row.cover_url},previewBot).text
  // The cover is not rewritten: the author checks that cover_kind still describes the picture in the row.
  report.cover={url:row.cover_url??null,kind:rewrite.new.editorial.cover_kind??null}
 }
 return report
}
function rowWarnings(plan){
 return plan.filter(item=>item.row&&!isSelfHostedNewsMedia(item.row.cover_url??'')).map(item=>({index:item.index,code:'cover_not_self_hosted',message:'Обложка лежит на чужом CDN. Адрес не меняется, но кадр стоит сохранить у нас (news-media или public/news).'}))
}

export async function runRewrite({payload,projectRef,query,mode='dry-run',now=new Date(),localCourses=[],file='rewrites'}){
 if(projectRef!==expectedProject)fail('project_ref_must_be_dcdepwdxvadhludnubis')
 if(!['dry-run','apply','ids'].includes(mode))fail('invalid_mode')
 const {rewrites,warnings}=validateRewrites(payload,{now,localCourses})
 const plan=planRewrites(rewrites,await query(buildReadSql(rewrites)))
 const byIndex=new Map(rewrites.map(item=>[item.index,item]))
 const entries=plan.map(item=>entryReport(item,byIndex.get(item.index)))
 const ids=status=>plan.filter(item=>item.status===status).map(item=>item.id)
 const counts=Object.fromEntries([...new Set(plan.map(item=>item.status))].map(status=>[status,ids(status).length]))
 const allWarnings=[...warnings,...rowWarnings(plan)].sort((a,b)=>a.index-b.index)
 if(mode==='ids'){
  const done=ids('already_applied').sort((a,b)=>a-b)
  return {status:'ids',ids:done,refresh_batches:refreshBatches(done),pending:plan.filter(item=>item.status!=='already_applied').map(item=>({index:item.index,status:item.status,id:item.id}))}
 }
 if(mode==='dry-run')return {status:'dry_run',counts,entries,warnings:allWarnings}
 const planned=plan.filter(item=>item.status==='matched').map(item=>({...byIndex.get(item.index),id:item.id,old_editorial_sha256:item.row.editorial_sha256}))
 const already=ids('already_applied')
 if(!planned.length)return {status:'nothing_to_apply',counts,updated_ids:[],ids:already.sort((a,b)=>a-b),refresh_batches:refreshBatches(already.sort((a,b)=>a-b)),entries}
 const result=await query(buildApplySql(planned,{file}))
 const expected=planned.map(item=>item.id)
 if(record(result)&&result.status==='conflict'&&Array.isArray(result.conflicts))return {status:'conflict',conflicts:result.conflicts,updated_ids:[],counts,entries}
 if(!record(result)||result.status!=='applied'||JSON.stringify(result.updated_ids)!==JSON.stringify(expected))fail('rewrite_response_uncertain_check_receipts')
 const all=[...expected,...already].sort((a,b)=>a-b)
 return {status:'applied',updated_ids:expected,ids:all,refresh_batches:refreshBatches(all),counts,entries:entries.map(item=>item.status==='matched'?{...item,status:'applied'}:item)}
}

const STATUS_TEXT={
 matched:'совпало, будет обновлено',applied:'обновлено',already_applied:'уже переписано',
 hash_mismatch:'текст отличается от опубликованного: новость правили после публикации, сверь вручную',
 subtitle_changed:'лид отличается от опубликованного: сверь вручную',ambiguous:'несколько строк с тем же текстом: сверь вручную',
 editorial_changed:'редакционные поля правили после публикации, запись их перезаписала бы: сверь вручную',
 changed_after_rewrite:'новость правили уже после переписывания: сверь вручную',not_found:'новость не найдена',
}
/** Human-readable copy for stderr: IDs, status, title and lead diff, channel post. Never other lessons or SQL. */
export function describe(result){
 const lines=[]
 for(const item of result.entries??[]){
  lines.push(`\n[${item.index}] ${item.id?`ID ${item.id}`:'ID нет'}${item.ids?.length>1?` (${item.ids.join(', ')})`:''}: ${STATUS_TEXT[item.status]??item.status}${item.published===false?' (снята с публикации)':''}`)
  lines.push(`  Заголовок: «${item.title.from}»`,`        → «${item.title.to}»`)
  lines.push(`  Лид: «${item.subtitle.current??item.subtitle.from}»`,`  → «${item.subtitle.to}»`)
  if(item.editorial_changed?.length)lines.push(`  Поля editorial, которые отличаются от файла: ${item.editorial_changed.join(', ')}`)
  if(item.cover)lines.push(`  Обложка (не меняется): ${item.cover.url??'нет'}, тип в новой версии: ${item.cover.kind??'не указан'}`)
  if(item.telegram_preview)lines.push('  Пост в канал:',...item.telegram_preview.split('\n').map(line=>`    ${line}`))
 }
 for(const warning of result.warnings??[])lines.push(`Предупреждение [${warning.index}] ${warning.code}: ${warning.message}`)
 if(result.status==='conflict')lines.push('\nНичего не изменено: строки поменялись между чтением и записью. Запусти dry-run заново и сверь новости вручную.')
 for(const batch of result.refresh_batches??[])lines.push(`\nrefresh_news: ${JSON.stringify(batch)}`)
 return lines.join('\n')
}

async function main(){
 const args=process.argv.slice(2)
 if(args.includes('--help')){console.log('node scripts/news-rewrite.mjs --file <rewrites.json> [--dry-run | --apply | --ids]\nRequires SUPABASE_CLI absolute executable and RELEASE_PROJECT_REF=dcdepwdxvadhludnubis.');return}
 let file,mode
 for(let i=0;i<args.length;i++){
  if(args[i]==='--file'&&!file){file=args[++i];if(!file||file.startsWith('--'))fail('file_required')}
  else if(['--dry-run','--apply','--ids'].includes(args[i])&&!mode)mode=args[i].slice(2)
  else fail('invalid_cli_arguments')
 }
 if(!file)fail('file_required')
 const projectRef=process.env.RELEASE_PROJECT_REF
 if(projectRef!==expectedProject)fail('project_ref_must_be_dcdepwdxvadhludnubis')
 const payload=JSON.parse(await readFile(path.resolve(file),'utf8'))
 const trainingFile=process.env.OG_PRIVATE_TRAINING_FILE,pathsFile=process.env.OG_PRIVATE_PATHS_FILE
 if(Boolean(trainingFile)!==Boolean(pathsFile)||[trainingFile,pathsFile].some(item=>item&&!path.isAbsolute(item)))fail('private_course_corpus_paths')
 const localCourses=await loadLocalCourses(trainingFile,pathsFile)
 const query=await createCliQuery({cli:process.env.SUPABASE_CLI,projectRef})
 const result=await runRewrite({payload,projectRef,query,mode:mode??'dry-run',localCourses,file:path.basename(file)})
 console.log(JSON.stringify(result))
 // Human-readable copy; stdout stays one JSON document.
 console.error(describe(result))
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{
 // CLI errors can contain SQL or credentials. Emit only known codes; format issues quote only the rewrites file.
 const code=String(error?.message??'')
 const issues=/^news_rewrite_format:[a-z_,]+$/.test(code)&&Array.isArray(error.issues)?{issues:error.issues}:{}
 console.error(JSON.stringify({status:'error',reason:/^(course_overlap:|news_rewrite_format:[a-z_,]+$|[a-z_]+(?:_dcdepwdxvadhludnubis)?$)/.test(code)?code:'rewrite_failed',...issues}));process.exitCode=1
})
