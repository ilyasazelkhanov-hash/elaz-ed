import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'

test('OG birthday uses server time, finite scoped access, preserved progress and one Stars quote',async t=>{
 const db=new PGlite();t.after(()=>db.close())
 await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema extensions;
  create function extensions.gen_random_bytes(n integer) returns bytea language sql as $$select decode(repeat(md5(random()::text),ceil(n/16.0)::int),'hex')$$;`)
 async function migrate(file) {
  const sql=await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8')
  await db.exec(sql.replaceAll(/create extension[^;]+;/gi,''))
 }
 for(const name of ['001_init.sql','006_courses_stars_freezes.sql','007_refunds_webhook_url.sql','009_advent.sql','010_advent_catchup_rewards.sql','011_advent_prize_modes.sql','20261028090000_core_atomic_operations.sql','20261030030734_payment_purchase_intents.sql','20261202070000_og_birthday_campaign.sql'])await migrate(name)
 const val=async(sql,params=[]) => (await db.query(sql,params)).rows[0]?.v
 const quote=(u,c,at)=>val('select og_birthday_offer($1,$2,$3) v',[u,c,at])
 const intent=(u,c)=>val('select course_purchase_intent($1,$2) v',[u,c])
 const checkout=(u,p,price,q)=>val('select check_course_checkout($1,$2,$3,$4) v',[u,p,price,q])
 await db.exec(`
  insert into users(id) values (1),(2),(3),(4),(5),(6),(7);
  insert into courses(title,price_stars,published)
   select 'Course '||i,case when i=7 then 0 else 250 end,true from generate_series(1,8) i;
  insert into lessons(course_id,title,published,free_preview,position)
   select c.id,'Lesson '||i,true,i=1 or c.id=7,i from courses c cross join generate_series(1,4) i order by c.id,i;
  insert into lessons(course_id,title,published,free_preview,position) values (1,'draft',false,false,-20);
  insert into course_access(user_id,course_id,source) values (7,1,'admin');
 `)
 const manifest=(await db.query(`select course_id,min(id) filter(where position=1) first_lesson_id,min(id) filter(where position=2) second_lesson_id from lessons where published and course_id<=7 group by course_id order by course_id`)).rows
 await assert.rejects(()=>val('select og_birthday_intro_plan($1::jsonb) v',[JSON.stringify(manifest.slice(0,6))]),/birthday_manifest/)
 await assert.rejects(()=>val('select og_birthday_intro_plan($1::jsonb) v',[JSON.stringify(manifest.map(r=>r.course_id===1?{...r,second_lesson_id:r.second_lesson_id+1}:r))]),/birthday_preview_stale/)
 assert.equal(await val('select count(*)::int v from lessons where course_id=1 and free_preview'),1)
 await val('select og_birthday_intro_plan($1::jsonb) v',[JSON.stringify(manifest)])
 assert.equal(await val('select count(*)::int v from lessons where course_id=1 and free_preview'),2)
 assert.equal(await val('select count(*)::int v from lessons where course_id=7 and free_preview'),4)
 assert.equal(await val('select count(*)::int v from lessons where course_id=8 and free_preview'),1)
 assert.equal(await quote(1,1,'2031-01-06T10:00:00Z'),null,'disabled by default')
 assert.equal(await val('select og_birthday_open(1) v'),false)

 await db.exec(`
  update og_birthday_campaign set enabled=true,starts_at='2031-01-05T07:00:00Z',ends_at='2031-01-08T13:00:00Z',discount_until='2031-01-12T13:00:00Z';
  insert into progress(user_id,lesson_id,completed_at) values
  (1,2,'2031-01-05T07:00:00Z'), (2,1,'2031-01-06T07:00:00Z'), (3,2,'2031-01-05T06:59:59Z'),
  (4,2,'2031-01-08T13:00:00Z'), (5,3,'2031-01-08T12:59:59Z');
 `)
 assert.equal((await quote(1,1,'2031-01-05T06:59:59.999Z')).free_now,false)
 assert.equal((await quote(1,1,'2031-01-05T07:00:00Z')).free_now,true)
 assert.equal((await quote(1,7,'2031-01-08T12:59:59.999Z')).free_now,true)
 assert.equal(await quote(1,8,'2031-01-06T00:00:00Z'),null,'scope excludes archival course')
 const discounted=await quote(1,1,'2031-01-08T13:00:00Z')
 assert.equal(discounted.free_now,false)
 assert.equal(discounted.stars,72)
 assert.equal(discounted.discount_percent,71)
 // The client label reads the server quote: old price struck out and the discount end, whatever the percent.
 const {practiceOffer}=await import('../src/lib/og-course-access.ts')
 const label=practiceOffer({id:1,title:'Course 1',access:false,price_stars:discounted.stars,birthday_offer:{server_now:discounted.server_now,next_at:discounted.next_at,temporary:false,discount_percent:discounted.discount_percent,regular_stars:250}},'UTC').label
 assert.equal(label,'72 ⭐ вместо 250 ⭐ до 12 января, 13:00')
 assert.equal((await quote(1,2,'2031-01-08T13:00:00Z')).stars,250,'eligibility belongs to the course')
 assert.equal((await quote(5,1,'2031-01-08T13:00:00Z')).stars,72)
 for(const u of [2,3,4])assert.equal((await quote(u,1,'2031-01-08T13:00:00Z')).stars,250)
 assert.equal((await quote(1,1,'2031-01-12T13:00:00Z')).stars,250)
 assert.equal(await val('select count(*)::int v from course_access'),1,'promo never writes ownership')

 // Exercise real purchase functions using the same DB clock, without changing wall time.
 await db.exec(`update og_birthday_campaign set starts_at=now()+'1 hour'::interval,ends_at=now()+'2 hours'::interval,discount_until=null;`)
 const prior=await intent(6,1)
 const held=await intent(5,1)
 assert.equal(await checkout(6,prior.payload,250,'old-confirmed'),true)
 await db.exec(`update og_birthday_campaign set starts_at=now()-'1 hour'::interval,ends_at=now()+'3 hours'::interval;`)
 assert.equal(await val('select og_birthday_open(1) v'),true)
 assert.equal(await val('select og_birthday_open(8) v'),false)
 await assert.rejects(()=>intent(1,1),/already_open/)
 assert.equal(await checkout(5,held.payload,250,'new-in-window'),false)
 assert.equal(await checkout(6,prior.payload,250,'old-confirmed'),true,'only same authorized query can replay')
 await db.exec(`update og_birthday_campaign set starts_at=now()-'4 hours'::interval,ends_at=now()-'2 hours'::interval,discount_until=now()+'2 hours'::interval;
  update progress set completed_at=now()-'3 hours'::interval where user_id in(1,5);`)
 assert.equal(await val('select og_birthday_open(1) v'),false)
 assert.equal(await val('select count(*)::int v from progress'),5,'all progress persists after the campaign')
 assert.equal(await val('select count(*)::int v from course_access where user_id=7 and course_id=1'),1)
 assert.equal(await checkout(5,held.payload,250,'stale-full-price'),false)
 await assert.rejects(()=>val('select course_purchase_intent_quoted(1,1,250) v'),/course_quote_changed/)
 assert.equal(await val('select count(*)::int v from course_purchase_intents where user_id=1'),0,'mismatched quote rolls back')
 const cheap=await val('select course_purchase_intent_quoted(1,1,72) v')
 assert.equal(cheap.stars,72)
 assert.deepEqual(await intent(1,1),cheap)
 assert.equal(await checkout(1,cheap.payload,72,'discount-query'),true)
 const unused=await intent(5,1);assert.equal(unused.stars,72)
 await db.exec(`update og_birthday_campaign set discount_until=now()-'1 hour'::interval`)
 assert.equal(await checkout(5,unused.payload,72,'expired-quote'),false)
 const finalized=await val('select apply_course_purchase(1,$1,72,$2) v',[cheap.payload,'local-test-charge'])
 assert.equal(finalized.course_id,1)
 assert.equal(await val('select count(*)::int v from course_access where user_id=1 and course_id=1'),1)
 assert.equal(await intent(5,1).then(x=>x.stars),250)
 await db.exec('set role authenticated')
 await assert.rejects(()=>val('select og_birthday_open(1) v'),/permission denied/)
 await assert.rejects(()=>db.query('select * from og_birthday_campaign'),/permission denied/)
})
