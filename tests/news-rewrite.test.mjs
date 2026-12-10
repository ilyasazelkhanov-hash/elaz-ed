import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {readFile} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {buildApplySql, buildReadSql, describe, editorialChanges, formalAddress, planRewrites, receiptKey, refreshBatches, rewriteKey, runRewrite, sha256, validateRewrites} from '../scripts/news-rewrite.mjs'
import {loadLocalCourses, telegramPreview} from '../scripts/publish-news.mjs'
import {NEWS_CATEGORIES, newsBatchFormatIssues, newsFormatIssues} from '../supabase/functions/_shared/news-format.ts'
import {readingMinutes} from '../supabase/functions/_shared/reading-time.ts'

const root = new URL('../', import.meta.url)
const read = async file => JSON.parse(await readFile(new URL(file, root), 'utf8'))
const rewrites = await read('content/news/rewrites/2026-12-10.json')
const published = [...await read('content/news/2026-11-07.json'), ...await read('content/news/2026-11-16.json')]
const paths = await read('content/ai-practice-2026-10-25/paths.json')
const localCourses = await loadLocalCourses()
const projectRef = 'dcdepwdxvadhludnubis'
// The rewrite date: the old checks are in the past, the event dates are kept as they were.
const now = new Date('2026-12-10T08:00:00Z')
const clone = value => structuredClone(value)
const oldOf = entry => published.find(item => item.title === entry.match.old_title)

async function database() {
 const db = new PGlite()
 await db.exec(`create table lessons(id bigint generated always as identity primary key,kind text not null default 'lesson',title text not null,subtitle text not null default '',body text not null default '',category text,minutes int,emoji text,gradient text,cover_url text,course_id bigint,news_eligible boolean default true,published boolean,published_at timestamptz,editorial jsonb,views int not null default 0,likes int not null default 0,updated_at timestamptz not null default now());
 create table settings(key text primary key,value jsonb not null,updated_at timestamptz not null default now());
 create table likes(user_id bigint,lesson_id bigint);
 insert into settings values('other','{"keep":true}',now());`)
 // An unrelated news and a course lesson that shares an old title must never be read in full or changed.
 await db.query(`insert into lessons(title,subtitle,body,category,minutes,emoji,cover_url,published,published_at,editorial) values('Другая новость','Лид другой новости.','ЧУЖОЙ ТЕКСТ НЕ ДЛЯ ВЫВОДА','Модели',1,'📰','https://elaz-ed.vercel.app/news/x.webp',true,'2026-11-01T06:00:00Z','{"kind":"update"}')`)
 for (const [i, item] of published.entries()) {
  await db.query(`insert into lessons(title,subtitle,body,category,minutes,emoji,cover_url,published,published_at,editorial,likes,views) values($1,$2,$3,$4,$5,$6,$7,true,$8,$9,$10,$11)`,
   [item.title, item.subtitle, item.body, item.category, item.minutes, item.emoji, item.cover_url, `2026-11-${String(7 + i).padStart(2, '0')}T06:00:00Z`, JSON.stringify({...item.editorial, event_on: item.event_on}), i + 1, 100 + i])
 }
 await db.query(`insert into lessons(title,subtitle,body,category,minutes,course_id,published,published_at) values($1,$2,$3,'Курс',3,7,true,now())`, [published[0].title, published[0].subtitle, published[0].body])
 await db.exec(`insert into likes select 1,id from lessons;`)
 return db
}
const queryDatabase = (db, log = []) => async sql => {
 log.push(sql)
 const results = await db.exec(sql)
 return results.flatMap(result => result.rows).find(row => Object.hasOwn(row, 'result'))?.result
}
const state = async db => (await db.query(`select id,title,subtitle,body,category,minutes,emoji,cover_url,course_id,published,published_at,editorial,views,likes from lessons order by id`)).rows
const receipts = async db => (await db.query(`select key,value from settings where key like 'news-rewrite:receipt:%' order by key`)).rows
const run = (db, mode, options = {}) => runRewrite({payload: rewrites, projectRef, query: queryDatabase(db, options.log), mode, now, localCourses, ...options})

test('all ten rewrites pass NEWS v2, the channel post check and the batch check, with warnings listed', () => {
 assert.equal(rewrites.length, 10)
 const {rewrites: checked, warnings} = validateRewrites(rewrites, {now, localCourses})
 assert.equal(checked.length, 10)
 for (const entry of rewrites) {
  assert.deepEqual(newsFormatIssues(entry.new), [], entry.new.title)
  assert.ok(entry.new.title.length >= 40 && entry.new.title.length <= 90, entry.new.title)
  assert.ok(entry.new.subtitle.length >= 60 && entry.new.subtitle.length <= 200, entry.new.subtitle)
  assert.equal(entry.new.editorial.format, 'brief', 'no real product frames for an explainer: every rewrite is a brief')
  assert.equal(entry.new.minutes, readingMinutes(entry.new.body))
  assert.ok(NEWS_CATEGORIES.includes(entry.new.category))
  const post = telegramPreview(entry.new)
  assert.ok(post.length <= 1024 && /\nИсточник: \S/.test(post) && !/https?:/.test(post), entry.new.title)
 }
 assert.deepEqual(newsBatchFormatIssues(rewrites.map(entry => entry.new)), [])
 const byCode = code => warnings.filter(warning => warning.code === code).map(warning => warning.index)
 assert.deepEqual(byCode('cover_brand_template'), [5, 6, 7, 8, 9, 10])
 assert.deepEqual(byCode('review_due_passed'), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
 assert.equal(warnings.length, 16)
})

test('old titles, subtitles and body hashes are exactly the published content/news texts', () => {
 for (const entry of rewrites) {
  const old = oldOf(entry)
  assert.ok(old, entry.match.old_title)
  assert.equal(entry.match.old_body_sha256, sha256(old.body))
  assert.equal(entry.match.old_subtitle, old.subtitle)
  assert.equal(old.body, old.body.trim(), 'the publish CLI stored the trimmed body, the same bytes are hashed')
 }
 assert.equal(new Set(rewrites.map(entry => entry.match.old_title)).size, 10)
 assert.equal(new Set(rewrites.map(rewriteKey)).size, 10)
})

test('editorial keeps the event, the check and the source URL, names the publisher and labels the cover honestly', () => {
 const lessons = new Set(paths.courses.flatMap(course => course.lessons.map(lesson => `${course.key}/${lesson.key}`)))
 for (const entry of rewrites) {
  const old = oldOf(entry), editorial = entry.new.editorial
  assert.equal(editorial.kind, 'update')
  assert.equal(editorial.event_on, old.event_on)
  assert.equal(editorial.checked_on, old.editorial.checked_on)
  assert.equal(editorial.review_due, old.editorial.review_due)
  assert.deepEqual(editorial.sources.map(source => source.url), old.editorial.sources.map(source => source.url))
  assert.ok(editorial.sources.every(source => source.title === editorial.publisher), editorial.publisher)
  const ours = old.cover_url.startsWith('https://elaz-ed.vercel.app/news/')
  assert.equal(editorial.cover_kind, ours ? 'brand_template' : 'official_hero', old.title)
  assert.equal(editorial.cover_credit, ours ? 'OG CRE8R' : editorial.publisher)
  if (!ours) assert.equal(editorial.cover_source_url, old.cover_url)
  if (editorial.practice) assert.ok(lessons.has(`${editorial.practice.course_key}/${editorial.practice.lesson_key}`), JSON.stringify(editorial.practice))
 }
 assert.equal(rewrites.filter(entry => entry.new.editorial.cover_kind === 'official_hero').length, 4)
 assert.deepEqual(rewrites.filter(entry => entry.new.editorial.offer).map(entry => entry.match.old_title), ['В Google Vids заявлены три бесплатных ИИ-видео в месяц'])
})

test('new texts carry no ISO date, long or en dash, link, template heading or formal address', () => {
 for (const entry of rewrites) {
  const {title, subtitle, body, editorial} = entry.new
  for (const text of [title, subtitle, body, editorial.practice?.cta ?? '']) {
   assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}/)
   assert.doesNotMatch(text, /[\u2014\u2013]/)
   assert.doesNotMatch(text, /https?:\/\/|\]\(|www\./)
   assert.deepEqual(formalAddress(text), [], text)
   assert.doesNotMatch(text, /(?<![\p{L}])[а-яё]{3,}(?:ите|йте|ьте)(?![\p{L}])/iu, 'no plural imperative')
  }
  assert.deepEqual(body.match(/^## .+$/gm), ['## Что нового', '## Доступ'])
  assert.match(body, /\nЗачем тебе: \S/)
  assert.doesNotMatch(body, /Идея для практики|Важные границы|наш пример|не измеренный результат|Источник:/i)
 }
 assert.deepEqual(formalAddress('Проверьте, что ваш аккаунт готов. Вы увидите.'), ['ваш', 'Вы', 'Проверьте'])
 assert.deepEqual(formalAddress('Выбор на сайте, выводы и вывоз.'), [])
})

test('the file is checked before any database access: shape, format and target project', async () => {
 let reads = 0
 const query = async () => { reads++; return {rows: [], receipts: {}} }
 const withCover = clone(rewrites); withCover[0].new.cover_url = 'https://example.org/x.webp'
 await assert.rejects(runRewrite({payload: withCover, projectRef, query, now, localCourses}), /rewrite_new_fields/)
 const badHash = clone(rewrites); badHash[1].match.old_body_sha256 = 'abc'
 await assert.rejects(runRewrite({payload: badHash, projectRef, query, now, localCourses}), /rewrite_match_sha256/)
 const broken = clone(rewrites); broken[2].new.body = broken[2].new.body.replace('Зачем тебе:', 'Дата: 2026-11-03. Проверьте ваш аккаунт.\n\nЗачем тебе:')
 const error = await runRewrite({payload: broken, projectRef, query, now, localCourses}).catch(error => error)
 assert.match(error.message, /^news_rewrite_format:/)
 assert.ok(error.issues.some(issue => issue.index === 3 && issue.code === 'format_iso_date'))
 assert.ok(error.issues.some(issue => issue.index === 3 && issue.code === 'rewrite_formal_address'))
 const practice = clone(rewrites); practice[0].new.editorial.practice.lesson_key = 'no-such-lesson'
 assert.ok((await runRewrite({payload: practice, projectRef, query, now, localCourses}).catch(error => error)).issues.some(issue => issue.code === 'practice_unknown'))
 const dropped = clone(rewrites); dropped[0].new.editorial.secret_field = 'x'
 assert.ok((await runRewrite({payload: dropped, projectRef, query, now, localCourses}).catch(error => error)).issues.some(issue => issue.code === 'rewrite_editorial'))
 await assert.rejects(runRewrite({payload: rewrites, projectRef: 'wrong', query, now, localCourses}), /project_ref/)
 assert.equal(reads, 0)
})

test('dry run matches all ten rows read-only, prints the diff and the channel post, never other lessons', async () => {
 const db = await database()
 try {
  const before = await state(db), log = []
  const result = await run(db, 'dry-run', {log})
  assert.equal(result.status, 'dry_run')
  assert.deepEqual(result.counts, {matched: 10})
  assert.deepEqual(result.entries.map(item => item.id), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 'the course lesson with the same title is not a candidate')
  assert.equal(log.length, 1)
  assert.doesNotMatch(log[0], /\b(?:update|insert|delete)\b/i)
  // Postgres itself refuses a write inside the read: the dry run cannot change data even by mistake.
  assert.match(log[0], /^begin transaction read only;\n/); assert.match(log[0], /\ncommit;$/)
  assert.deepEqual(await state(db), before)
  assert.deepEqual(await receipts(db), [])
  assert.ok(result.entries.every(item => item.published === true))
  const first = result.entries[0]
  assert.equal(first.title.to, rewrites[0].new.title); assert.equal(first.subtitle.from, rewrites[0].match.old_subtitle)
  assert.match(first.telegram_preview, /^🎬 <b>Google Vids даёт три бесплатных/)
  assert.match(first.telegram_preview, /Источник: Google$/)
  assert.deepEqual(result.warnings.filter(warning => warning.code === 'cover_not_self_hosted').map(warning => warning.index), [1, 2, 3, 4])
  const output = JSON.stringify(result) + describe(result)
  assert.doesNotMatch(output, /ЧУЖОЙ ТЕКСТ|Другая новость/)
  for (const item of published) assert.ok(!output.includes(item.body.slice(0, 80)), 'old bodies are not printed')
  assert.match(describe(result), /\[1\] ID 2: совпало, будет обновлено/)
  assert.deepEqual(result.entries[4].cover, {url: published[4].cover_url, kind: 'brand_template'})
  assert.match(describe(result), /Обложка \(не меняется\): https:\/\/elaz-ed\.vercel\.app\/news\/claude-meetings-20261116\.gif, тип в новой версии: brand_template/)
  assert.doesNotMatch(output, /"editorial":/, 'the current editorial is compared, never printed')
 } finally { await db.close() }
})

test('apply rewrites the ten rows in one transaction, keeps ID, date, cover, emoji and reactions, writes receipts; a repeat is a no-op', async () => {
 const db = await database()
 try {
  const before = await state(db)
  const result = await run(db, 'apply')
  assert.equal(result.status, 'applied')
  assert.deepEqual(result.updated_ids, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  assert.deepEqual(result.refresh_batches, [{mode: 'refresh_news', ids: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]}])
  const after = await state(db)
  for (const [i, entry] of rewrites.entries()) {
   const row = after.find(item => item.id === i + 2), old = before.find(item => item.id === i + 2)
   assert.equal(row.title, entry.new.title); assert.equal(row.subtitle, entry.new.subtitle); assert.equal(row.body, entry.new.body)
   assert.equal(row.category, entry.new.category); assert.equal(row.minutes, entry.new.minutes); assert.deepEqual(row.editorial, entry.new.editorial)
   for (const field of ['id', 'emoji', 'cover_url', 'course_id', 'published', 'published_at', 'views', 'likes']) assert.deepEqual(row[field], old[field], field)
  }
  assert.deepEqual(after.filter(row => row.id === 1 || row.id === 12), before.filter(row => row.id === 1 || row.id === 12), 'other news and the course lesson are untouched')
  assert.equal((await db.query('select count(*)::int n from likes')).rows[0].n, 12)
  assert.deepEqual((await db.query("select value from settings where key='other'")).rows[0].value, {keep: true})
  const written = await receipts(db)
  assert.equal(written.length, 10)
  for (const entry of rewrites) {
   const receipt = written.find(item => item.key === receiptKey(rewriteKey(entry)))
   assert.ok(receipt, entry.new.title)
   assert.equal(receipt.value.new_body_sha256, sha256(entry.new.body)); assert.equal(receipt.value.old_body_sha256, entry.match.old_body_sha256)
   assert.doesNotMatch(JSON.stringify(receipt.value), /Что нового/, 'a receipt holds hashes and IDs, not texts')
  }
  // A second apply reads, finds every entry already applied and writes nothing.
  const log = [], stamp = (await db.query('select max(updated_at) t from lessons')).rows[0].t
  const again = await run(db, 'apply', {log})
  assert.equal(again.status, 'nothing_to_apply'); assert.deepEqual(again.counts, {already_applied: 10}); assert.equal(log.length, 1)
  assert.deepEqual(again.refresh_batches, result.refresh_batches)
  assert.deepEqual((await db.query('select max(updated_at) t from lessons')).rows[0].t, stamp)
  assert.equal((await receipts(db)).length, 10)
  const ids = await run(db, 'ids')
  assert.deepEqual(ids, {status: 'ids', ids: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], refresh_batches: [{mode: 'refresh_news', ids: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]}], pending: []})
  assert.match(describe(ids), /refresh_news: \{"mode":"refresh_news","ids":\[2,3,4,5,6,7,8,9,10,11\]\}/)
 } finally { await db.close() }
})

test('a body edited after publication is a hash mismatch: that row is reported and left alone, the rest is applied', async () => {
 const db = await database()
 try {
  await db.query(`update lessons set body=body||' Правка редактора.' where id=4`)
  const edited = (await state(db)).find(row => row.id === 4)
  const dry = await run(db, 'dry-run')
  assert.deepEqual(dry.counts, {matched: 9, hash_mismatch: 1})
  assert.deepEqual(dry.entries[2], {...dry.entries[2], status: 'hash_mismatch', id: 4})
  assert.match(describe(dry), /\[3\] ID 4: текст отличается от опубликованного: новость правили после публикации, сверь вручную/)
  const result = await run(db, 'apply')
  assert.equal(result.status, 'applied')
  assert.deepEqual(result.updated_ids, [2, 3, 5, 6, 7, 8, 9, 10, 11])
  assert.deepEqual((await state(db)).find(row => row.id === 4), edited)
  assert.equal((await receipts(db)).length, 9)
  const ids = await run(db, 'ids')
  assert.deepEqual(ids.ids, [2, 3, 5, 6, 7, 8, 9, 10, 11]); assert.deepEqual(ids.pending, [{index: 3, status: 'hash_mismatch', id: 4}])
 } finally { await db.close() }
})

test('a row changed between the read and the write makes the whole apply a no-op with a conflict report', async () => {
 const db = await database()
 try {
  const before = await state(db)
  const base = queryDatabase(db)
  let reads = 0
  // The race: someone saves news 7 in the editor right after the script has read the catalog.
  const query = async sql => {
   const result = await base(sql)
   if (++reads === 1) await db.query(`update lessons set body=body||' Правка.' where id=7`)
   return result
  }
  const result = await runRewrite({payload: rewrites, projectRef, query, mode: 'apply', now, localCourses})
  assert.equal(result.status, 'conflict')
  assert.deepEqual(result.conflicts.map(item => item.id), [7])
  assert.deepEqual(result.updated_ids, [])
  const after = await state(db)
  assert.deepEqual(after.filter(row => row.id !== 7), before.filter(row => row.id !== 7), 'nothing else was written either')
  assert.deepEqual(await receipts(db), [])
  assert.match(describe(result), /Ничего не изменено/)
  // A row deleted after the read is a conflict too, not a partial rewrite.
  const removed = await runRewrite({payload: rewrites, projectRef, now, localCourses, mode: 'apply', query: async sql => {
   const result = await base(sql)
   if (/^begin transaction read only;/.test(sql)) await db.query(`delete from lessons where id=11`)
   return result
  }})
  // News 7 is already a hash mismatch at the read and is not planned; the deleted news 11 is the conflict.
  assert.equal(removed.status, 'conflict'); assert.deepEqual(removed.conflicts.map(item => item.id), [11])
  assert.equal(removed.entries.find(item => item.id === 7).status, 'hash_mismatch')
  assert.deepEqual(await receipts(db), [])
 } finally { await db.close() }
})

test('editorial edited after publication (a recheck, a note, a cover) is left for a person, also in a race', async () => {
 const db = await database()
 try {
  // An editor rechecked news 2, marked news 6 outdated and replaced the cover fields of news 10 in the admin.
  await db.query(`update lessons set editorial=editorial||'{"checked_on":"2026-12-01","review_due":"2026-12-15"}' where id=2`)
  await db.query(`update lessons set editorial=editorial||'{"outdated_note":"Сбой подключения устранён.","outdated_source_url":"https://status.claude.com/"}' where id=6`)
  await db.query(`update lessons set editorial=editorial||'{"cover_kind":"official_hero","cover_credit":"Anthropic"}' where id=10`)
  const dry = await run(db, 'dry-run')
  assert.deepEqual(dry.counts, {editorial_changed: 3, matched: 7})
  assert.deepEqual(dry.entries[0].editorial_changed, ['checked_on', 'review_due'])
  assert.deepEqual(dry.entries[4].editorial_changed, ['outdated_note', 'outdated_source_url'])
  assert.deepEqual(dry.entries[8].editorial_changed, ['cover_credit', 'cover_kind'])
  assert.match(describe(dry), /\[5\] ID 6: редакционные поля правили после публикации[^\n]*\n(?:.*\n){4}  Поля editorial, которые отличаются от файла: outdated_note, outdated_source_url/)
  assert.doesNotMatch(JSON.stringify(dry) + describe(dry), /Сбой подключения устранён|status\.claude\.com/, 'key names only, never the values')
  const changed = (await state(db)).filter(row => [2, 6, 10].includes(row.id))
  const applied = await run(db, 'apply')
  assert.deepEqual(applied.updated_ids, [3, 4, 5, 7, 8, 9, 11])
  assert.deepEqual((await state(db)).filter(row => [2, 6, 10].includes(row.id)), changed)
  // Source titles are renamed to the publisher on purpose; only another URL counts as an edit.
  const old = oldOf(rewrites[0]), next = rewrites[0].new.editorial
  assert.deepEqual(editorialChanges({...old.editorial, event_on: old.event_on}, next), [])
  assert.deepEqual(editorialChanges({...old.editorial, sources: [{title: 'Google', url: 'https://blog.google/other/'}]}, next), ['sources'])
  assert.deepEqual(editorialChanges(null, next), [])
 } finally { await db.close() }
 // The race on editorial alone: saved in the editor between the read and the write.
 const fresh = await database()
 try {
  const base = queryDatabase(fresh)
  const result = await runRewrite({payload: rewrites, projectRef, now, localCourses, mode: 'apply', query: async sql => {
   const result = await base(sql)
   if (/^begin transaction read only;/.test(sql)) await fresh.query(`update lessons set editorial=editorial||'{"correction_note":"Исправлена дата."}' where id=8`)
   return result
  }})
  assert.equal(result.status, 'conflict'); assert.deepEqual(result.conflicts.map(item => item.id), [8])
  assert.deepEqual(await receipts(fresh), [])
 } finally { await fresh.close() }
})

test('subtitle edits, duplicate rows, missing news and edits after a rewrite need a person', async () => {
 const db = await database()
 try {
  await db.query(`update lessons set subtitle='Лид поправили в редакторе.' where id=2`)
  await db.query(`insert into lessons(title,subtitle,body,category,published) select title,subtitle,body,category,true from lessons where id=3`)
  await db.query(`delete from lessons where id=5`)
  const dry = await run(db, 'dry-run')
  const status = index => dry.entries[index - 1]
  assert.equal(status(1).status, 'subtitle_changed'); assert.equal(status(1).subtitle.current, 'Лид поправили в редакторе.')
  assert.equal(status(2).status, 'ambiguous'); assert.deepEqual(status(2).ids, [3, 13])
  assert.equal(status(4).status, 'not_found')
  assert.deepEqual(dry.counts, {subtitle_changed: 1, ambiguous: 1, matched: 7, not_found: 1})
  const applied = await run(db, 'apply')
  assert.deepEqual(applied.updated_ids, [4, 6, 7, 8, 9, 10, 11])
  // An editor saves a rewritten news again: the receipt exists, the row is neither old nor new.
  await db.query(`update lessons set body=body||' Ещё правка.' where id=6`)
  const later = await run(db, 'dry-run')
  assert.equal(later.entries[4].status, 'changed_after_rewrite'); assert.equal(later.entries[4].id, 6)
  assert.equal((await run(db, 'apply')).status, 'nothing_to_apply')
 } finally { await db.close() }
})

test('refresh batches hold at most ten IDs and the apply SQL refuses an empty or invalid plan', () => {
 assert.deepEqual(refreshBatches([]), [])
 const ids = Array.from({length: 23}, (_, i) => i + 1)
 assert.deepEqual(refreshBatches(ids).map(batch => batch.ids.length), [10, 10, 3])
 assert.ok(refreshBatches(ids).every(batch => batch.mode === 'refresh_news'))
 assert.throws(() => buildApplySql([]), /rewrite_apply_plan/)
 assert.throws(() => buildApplySql([{key: 'k', id: 0, match: rewrites[0].match, new: rewrites[0].new, new_body_sha256: 'x'}]), /rewrite_apply_plan/)
 const hostile = clone(rewrites[0]); hostile.match.old_title = "Заголовок с $$ и ' кавычкой"
 const {rewrites: [checked]} = validateRewrites([hostile], {now, localCourses})
 assert.match(buildReadSql([checked]), /\$rewrite_[a-f0-9]{24}\$/)
 assert.throws(() => planRewrites([checked], {rows: [{id: 'x'}], receipts: {}}), /rewrite_snapshot_response/)
 assert.throws(() => planRewrites([checked], {rows: [{id: 1, title: 't', body_sha256: 'a'.repeat(64)}], receipts: {}}), /rewrite_snapshot_response/, 'the editorial hash is required for the race check')
 assert.throws(() => buildApplySql([{...checked, id: 1}]), /rewrite_apply_plan/, 'no apply without the editorial hash read before it')
})

test('CLI refuses to run without the target project and prints only a code', () => {
 const script = fileURLToPath(new URL('../scripts/news-rewrite.mjs', import.meta.url))
 const env = {...process.env}; delete env.RELEASE_PROJECT_REF
 const result = spawnSync(process.execPath, ['--experimental-strip-types', script, '--file', 'content/news/rewrites/2026-12-10.json', '--apply'], {cwd: fileURLToPath(root), env, encoding: 'utf8'})
 assert.equal(result.status, 1)
 assert.deepEqual(JSON.parse(result.stderr.trim().split('\n').at(-1)), {status: 'error', reason: 'project_ref_must_be_dcdepwdxvadhludnubis'})
 const bad = spawnSync(process.execPath, ['--experimental-strip-types', script, '--file', 'x.json', '--apply', '--ids'], {cwd: fileURLToPath(root), env, encoding: 'utf8'})
 assert.equal(JSON.parse(bad.stderr.trim().split('\n').at(-1)).reason, 'invalid_cli_arguments')
})
