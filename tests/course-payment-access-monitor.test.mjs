import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'

test('course-payment monitor deduplicates, resolves and never mutates payment or access', async t => {
 const db=new PGlite(); t.after(()=>db.close())
 await db.exec(`create schema extensions; create function extensions.gen_random_bytes(n integer) returns bytea language sql as $$select decode(repeat(md5(random()::text),ceil(n/16.0)::int),'hex')$$; create role anon;create role authenticated;create role service_role bypassrls;`)
 for (const name of ['001_init.sql','006_courses_stars_freezes.sql','007_refunds_webhook_url.sql','009_advent.sql','010_advent_catchup_rewards.sql','011_advent_prize_modes.sql','20261028090000_core_atomic_operations.sql','20261030030734_payment_purchase_intents.sql','20261111231000_payment_reliability.sql','20261205120000_course_payment_access_monitor.sql']) {
  await db.exec((await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8')).replace('create extension if not exists pgcrypto with schema extensions;',''))
 }
 const counts=async() => {
  const {open_count,opened,resolved}=(await db.query('select public.scan_course_payment_access() value')).rows[0].value
  return [open_count,opened,resolved]
 }
 const age=async()=>db.exec("update public.course_payment_receipts set observed_at=now()-interval '6 minutes'; update public.payments set created_at=now()-interval '6 minutes'")
 await db.exec("insert into users(id) values(1),(2),(3),(4),(5); insert into courses(title,price_stars,published) values('Synthetic course',100,true)")
 await t.test('confirmed Telegram receipt without ledger alerts only after grace, once',async()=>{
  await db.exec("set role service_role;select record_course_payment_receipt('late-ledger','paid'),record_course_payment_receipt('late-ledger','paid');reset role;")
  assert.equal((await db.query("select count(*)::int n from course_payment_receipts")).rows[0].n,1)
  assert.deepEqual(await counts(),[0,0,0])
  await age()
  const before=(await db.query("select * from course_payment_receipts")).rows
  await db.exec("select record_course_payment_receipt('late-ledger','paid')")
  assert.deepEqual((await db.query("select * from course_payment_receipts")).rows,before)
  assert.deepEqual(await counts(),[1,1,0])
  assert.deepEqual(await counts(),[1,0,0])
  assert.equal((await db.query("select reason from course_payment_access_incidents")).rows[0].reason,'missing_payment_record')
  assert.equal((await db.query("select count(*)::int n from payments")).rows[0].n,0)
 })
 await t.test('grant resolves once; independent access counts; later loss opens distinct incident',async()=>{
  await db.exec("select apply_star_payment(1,1,100,'late-ledger')")
  assert.deepEqual(await counts(),[0,0,1])
  assert.deepEqual(await counts(),[0,0,0])
  await db.exec("delete from course_access where user_id=1")
  await age()
  assert.deepEqual(await counts(),[1,1,0])
  const history=(await db.query("select id,resolved_at is not null resolved from course_payment_access_incidents where charge_id='late-ledger' order by id")).rows
  assert.equal(history.length,2)
  assert.deepEqual(history.map(r=>r.resolved),[true,false])
  await db.exec("select grant_course_access(1,1,'admin')")
  assert.deepEqual(await counts(),[0,0,1])
 })
 await t.test('manual refund pending is still entitled; duplicate and completed refunds are not flagged',async()=>{
  await db.exec("select apply_star_payment(2,1,100,'primary'); select apply_star_payment(2,1,100,'duplicate'); select queue_payment_refund(id) from payments where charge_id='primary'; delete from course_access where user_id=2;")
  await age()
  assert.deepEqual(await counts(),[1,1,0])
  assert.deepEqual((await db.query("select charge_id from course_payment_access_incidents where resolved_at is null")).rows,[{charge_id:'primary'}])
  await db.exec("select apply_star_refund('primary'); select apply_star_refund('duplicate');")
  assert.deepEqual(await counts(),[0,0,1])
 })
 await t.test('refund-first receipt suppresses missing ledger and leaves other paid rights intact',async()=>{
  await db.exec("select record_course_payment_receipt('cancelled','refunded'),record_course_payment_receipt('cancelled','paid'); insert into payments(user_id,stars,charge_id,purpose) values(3,100,'ticket','catchup');")
  await age()
  assert.deepEqual(await counts(),[0,0,0])
  await db.exec("select apply_star_refund('late-ledger')")
  assert.deepEqual((await db.query('select source,manual_source from course_access where user_id=1')).rows,[{source:'admin',manual_source:'admin'}])
  assert.deepEqual(await counts(),[0,0,0])
 })
 await t.test('journal and monitor RPCs are not available to app roles',async()=>{
  for(const role of ['anon','authenticated']) {
   await db.exec('set role '+role)
   for(const sql of ["select * from course_payment_receipts","select * from course_payment_access_incidents","select scan_course_payment_access()","select record_course_payment_receipt('x','paid')"]) await assert.rejects(db.query(sql),/permission denied/)
   await db.exec('reset role')
  }
 })
})
