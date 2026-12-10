import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const read = name => readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8')
const MIGRATION = '20261210143500_og_acquisition.sql'

/** The real schema in the order of the migration feed: users, events, payments, discovery, then acquisition. */
async function schema(t) {
 const db = new PGlite(); t.after(() => db.close())
 await db.exec('create role anon; create role authenticated; create role service_role bypassrls;')
 await db.exec('create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit integer, allowed_mime_types text[]);')
 for (const name of ['001_init.sql', '004_analytics_shares_admins.sql', '006_courses_stars_freezes.sql', '007_refunds_webhook_url.sql', '20261203090000_events_retention.sql']) await db.exec(await read(name))
 await db.exec('alter table public.payments add column refund_pending boolean not null default false;')
 await db.exec(await read('20261107063101_discovery_editorial.sql'))
 await db.exec(await read(MIGRATION))
 return db
}
const one = async (db, sql, params) => (await db.query(sql, params)).rows[0]

test('the first touch is written once: a later call with another tag, code or route changes nothing', async t => {
 const db = await schema(t)
 await db.exec('insert into users(id) values (1), (2), (3);')
 assert.equal((await one(db, "select og_acquisition_first_touch(1, 'ig', '3fa1', 'g_warmup') as ok")).ok, true)
 assert.equal((await one(db, "select og_acquisition_first_touch(1, 'fb', 'zzzz', 'l15') as ok")).ok, false)
 assert.deepEqual(await one(db, 'select first_tag, first_code, first_route, gate_seen_at, subscribed_at from acquisition where user_id = 1'),
  { first_tag: 'ig', first_code: '3fa1', first_route: 'g_warmup', gate_seen_at: null, subscribed_at: null })
 // No tag and no code from the app: the first touch of the bot is used.
 assert.equal((await one(db, "select og_bot_start(2, 'ta', 'ab12', 'warmup') as starts")).starts, 1)
 assert.equal((await one(db, "select og_acquisition_first_touch(2, null, null, '') as ok")).ok, true)
 assert.deepEqual(await one(db, 'select first_tag, first_code, first_route from acquisition where user_id = 2'), { first_tag: 'ta', first_code: 'ab12', first_route: '' })
 // A tag from the app wins over the bot.
 await db.exec("select og_bot_start(3, 'ig', null, 'home')")
 await db.exec("select og_acquisition_first_touch(3, 'tg', null, 'l15')")
 assert.equal((await one(db, 'select first_tag from acquisition where user_id = 3')).first_tag, 'tg')
 // Only short checked values fit the columns.
 await db.exec('insert into users(id) values (4);')
 await assert.rejects(db.query("select og_acquisition_first_touch(4, 'Instagram!', null, null)"), /acquisition_first_tag_check/)
 await assert.rejects(db.query("select og_acquisition_first_touch(4, null, 'abc', null)"), /acquisition_first_code_check/)
 await assert.rejects(db.query("select og_acquisition_first_touch(4, null, null, 'g_warmup<script>')"), /acquisition_first_route_check/)
 await assert.rejects(db.query("select og_acquisition_first_touch(99, 'ig', null, null)"), /foreign key/)
 await db.exec('delete from users where id = 1;')
 assert.equal((await one(db, 'select count(*)::int as n from acquisition where user_id = 1')).n, 0, 'a deleted account takes its first touch with it')
})

test('bot contacts count every start and keep the first tag, code and route kind', async t => {
 const db = await schema(t)
 assert.equal((await one(db, "select og_bot_start(50, 'ig', '3fa1', 'warmup') as starts")).starts, 1)
 assert.equal((await one(db, "select og_bot_start(50, 'fb', null, 'open') as starts")).starts, 2)
 assert.equal((await one(db, "select og_bot_start(50, null, null, 'home') as starts")).starts, 3)
 const row = await one(db, 'select first_tag, first_code, route_kind, starts, last_start_at >= started_at as later from bot_contacts where user_id = 50')
 assert.deepEqual(row, { first_tag: 'ig', first_code: '3fa1', route_kind: 'warmup', starts: 3, later: true })
 // No users row is needed: START comes before the first open of the app.
 assert.equal((await one(db, 'select count(*)::int as n from users')).n, 0)
 await assert.rejects(db.query("select og_bot_start(0, null, null, 'home')"), /bot_contacts_user_id_check/)
 await assert.rejects(db.query("select og_bot_start(51, null, null, 'Home Page')"), /bot_contacts_route_kind_check/)
})

test('the gate event is written at most once a day and gate_pass only after the lock', async t => {
 const db = await schema(t)
 await db.exec("insert into users(id) values (1), (2), (3); select og_acquisition_first_touch(1, 'ig', '3fa1', 'g_warmup'); select og_acquisition_first_touch(2, null, null, '');")
 assert.equal((await one(db, "select og_gate_seen(1, 'ig', '3fa1') as ok")).ok, true)
 assert.equal((await one(db, "select og_gate_seen(1, 'ig', '3fa1') as ok")).ok, false)
 assert.equal((await one(db, "select og_gate_seen(1, null, null) as ok")).ok, false)
 const gates = async id => (await db.query("select props from events where user_id = $1 and name = 'gate' order by id", [id])).rows.map(row => row.props)
 assert.deepEqual(await gates(1), [{ tag: 'ig', code: '3fa1' }])
 const seen = (await one(db, 'select gate_seen_at from acquisition where user_id = 1')).gate_seen_at
 assert.ok(seen)
 await db.exec("update events set created_at = now() - interval '25 hours' where user_id = 1 and name = 'gate';")
 assert.equal((await one(db, "select og_gate_seen(1, 'tg', null) as ok")).ok, true)
 assert.deepEqual(await gates(1), [{ tag: 'ig', code: '3fa1' }, { tag: 'tg', code: null }])
 assert.deepEqual((await one(db, 'select gate_seen_at from acquisition where user_id = 1')).gate_seen_at, seen, 'the first lock date stays')
 // A person without an acquisition row (opened before the migration) still gets the daily gate event.
 assert.equal((await one(db, 'select og_gate_seen(3, null, null) as ok')).ok, true)
 assert.equal((await one(db, 'select og_gate_pass(3, null, null) as ok')).ok, false)

 assert.equal((await one(db, "select og_gate_pass(1, 'ig', '3fa1') as ok")).ok, true)
 assert.equal((await one(db, "select og_gate_pass(1, 'ig', '3fa1') as ok")).ok, false)
 assert.deepEqual((await db.query("select props from events where user_id = 1 and name = 'gate_pass'")).rows.map(row => row.props), [{ tag: 'ig', code: '3fa1' }])
 assert.ok((await one(db, 'select subscribed_at from acquisition where user_id = 1')).subscribed_at)
 // Subscribed before the first open: subscribed_at, but no gate_pass.
 assert.equal((await one(db, 'select og_gate_pass(2, null, null) as ok')).ok, false)
 assert.ok((await one(db, 'select subscribed_at from acquisition where user_id = 2')).subscribed_at)
 assert.equal((await one(db, "select count(*)::int as n from events where user_id = 2 and name = 'gate_pass'")).n, 0)
})

test('event retention never touches the first touch, bot contacts or campaign codes', async t => {
 const db = await schema(t)
 await db.exec(`insert into users(id) values (1);
  select og_acquisition_first_touch(1, 'ig', '3fa1', 'g_warmup'); select og_gate_seen(1, 'ig', '3fa1'); select og_bot_start(1, 'ig', '3fa1', 'warmup');
  insert into ad_links(code, channel, campaign, route, landing) values ('3fa1', 'meta_ig', 'December test', 'g_warmup', '/start/warmup');
  update events set created_at = now() - interval '400 days';
  update acquisition set first_seen_at = now() - interval '400 days';
  update bot_contacts set started_at = now() - interval '400 days';`)
 assert.equal(Number((await one(db, 'select prune_old_events(180) as deleted')).deleted), 1)
 for (const table of ['acquisition', 'bot_contacts', 'ad_links']) assert.equal((await one(db, `select count(*)::int as n from ${table}`)).n, 1, table)
})

test('campaign codes are short and named channels only', async t => {
 const db = await schema(t)
 await db.exec("insert into ad_links(code, channel) values ('k7f2a', 'tg_ads');")
 assert.deepEqual(await one(db, "select route, active from ad_links where code = 'k7f2a'"), { route: '', active: true })
 await assert.rejects(db.query("insert into ad_links(code, channel) values ('AB12', 'meta_ig')"), /ad_links_code_check/)
 await assert.rejects(db.query("insert into ad_links(code, channel) values ('ab12', 'instagram')"), /ad_links_channel_check/)
 await assert.rejects(db.query("insert into ad_links(code, channel, landing) values ('ab12', 'meta_ig', 'https://evil.example')"), /ad_links_landing_check/)
 await assert.rejects(db.query("insert into ad_links(code, channel, route) values ('ab13', 'meta_ig', 'g warmup')"), /ad_links_route_check/)
})

test('only the service role reads the tables and runs the functions', async t => {
 const db = await schema(t)
 await db.exec("insert into users(id) values (1); select og_acquisition_first_touch(1, 'ig', null, '');")
 for (const role of ['anon', 'authenticated']) {
  await db.exec(`set role ${role}`)
  for (const table of ['acquisition', 'bot_contacts', 'ad_links']) await assert.rejects(db.query(`select * from public.${table}`), /permission denied/, `${role} ${table}`)
  await assert.rejects(db.query("select public.og_gate_seen(1, null, null)"), /permission denied/)
  await assert.rejects(db.query("select public.og_bot_start(1, null, null, 'home')"), /permission denied/)
  await db.exec('reset role')
 }
 await db.exec('set role service_role')
 assert.equal((await one(db, 'select count(*)::int as n from public.acquisition')).n, 1)
 assert.equal((await one(db, "select public.og_bot_start(7, null, null, 'home') as starts")).starts, 1)
 await db.exec('reset role')
 for (const table of ['acquisition', 'bot_contacts', 'ad_links']) {
  assert.equal((await one(db, 'select relrowsecurity as on from pg_class where oid = $1::regclass', ['public.' + table])).on, true, table)
 }
})

test('activation counts a finished warmup as well as a tried guide', async t => {
 const db = await schema(t)
 await db.exec(`update settings set value='"2026-11-01T00:00:00Z"'::jsonb where key='discovery_measurement_started_at';
  insert into users(id, created_at) values (1, '2026-11-02'), (2, '2026-11-02'), (3, '2026-11-02'), (4, '2026-11-02');
  insert into events(user_id, name, props, created_at) values
   (1, 'guide_try', '{"guide_id":"first-request"}', '2026-11-03'),
   (2, 'warmup_finish', '{"score":3,"total":5}', '2026-11-04'),
   (3, 'warmup_open', '{}', '2026-11-04'),
   (4, 'warmup_finish', '{"score":5,"total":5}', '2026-11-12');`)
 const summary = (await one(db, "select discovery_summary('2026-11-20T00:00:00Z'::timestamptz) as value")).value
 assert.deepEqual(summary.activation, { eligible: 4, attempted: 2, waiting: 0 }, 'an open without a finish and a finish after 7 days do not count')
 assert.deepEqual(summary.return14, { eligible: 1, returned: 0, waiting: 0 }, 'return14 still starts from a tried guide')
 await db.exec('set role anon')
 await assert.rejects(db.query("select discovery_summary('2026-11-20'::timestamptz)"), /permission denied/)
})

test('the migration only adds: no drop, no change of users, events or earlier functions', async () => {
 const sql = (await read(MIGRATION)).replace(/^--.*$/gm, '').replace(/comment on table[^;]+;/g, '')
 assert.doesNotMatch(sql, /\b(drop|truncate|alter table public\.(users|events|payments))\b/i)
 assert.doesNotMatch(sql, /\b(az_|aa_|academy_)/)
 assert.equal((sql.match(/create or replace function/g) ?? []).length, 1, 'only discovery_summary is replaced')
 assert.match(sql, /schema:og-acquisition-v1/)
 assert.doesNotMatch(sql, /\b(ip|user_agent|utm_|fbclid)\b/i)
})

test('the SQL recipes of the tracking plan and the activation guide run on the real schema', async t => {
 const db = await schema(t)
 const doc = name => readFile(new URL('../docs/' + name, import.meta.url), 'utf8')
 const blocks = text => [...text.matchAll(/```sql\r?\n([\s\S]*?)```/g)].map(match => match[1].replace(/^ {3}/gm, ''))
 const [insert] = blocks(await doc('ACTIVATION.md'))
 await db.exec(insert)
 assert.equal((await one(db, "select route from ad_links where code = '3fa1'")).route, 'g_warmup')
 await db.exec(`insert into users(id, created_at) values (1, '2026-12-16'), (2, '2026-12-16'), (3, '2026-12-17'), (4, '2026-10-01');
  insert into acquisition(user_id, first_tag, first_code, first_route, first_seen_at, gate_seen_at, subscribed_at) values
   (1, 'ig', '3fa1', 'g_warmup', '2026-12-16', '2026-12-16', '2026-12-16 01:00'),
   (2, 'ig', '3fa1', 'g_warmup', '2026-12-16', '2026-12-16', null),
   (3, 'tg', null, '', '2026-12-17', null, '2026-12-17');
  insert into bot_contacts(user_id, first_tag, first_code, route_kind, started_at, starts) values (1, 'ig', '3fa1', 'warmup', '2026-12-16', 2), (9, 'ig', '3fa1', 'warmup', '2026-12-16', 1), (4, 'ig', '3fa1', 'warmup', '2026-12-16', 1);
  insert into events(user_id, name, props, created_at) values (1, 'warmup_finish', '{"score":4,"total":5}', '2026-12-16 02:00'), (1, 'gate', '{"tag":"ig","code":"3fa1"}', '2026-12-16'), (1, 'gate_pass', '{"tag":"ig","code":"3fa1"}', '2026-12-16 01:00');
  insert into courses(id, title, published) overriding system value values (1, 'Course', true);
  insert into payments(user_id, course_id, stars, charge_id, created_at) values (1, 1, 100, 'c1', '2026-12-18');`)
 const [funnel, bot, gate] = blocks(await doc('analytics/TRACKING-PLAN.md'))
 assert.ok(funnel && bot && gate, 'three recipes')
 const rows = (await db.query(funnel)).rows
 assert.deepEqual(rows.map(row => ({ ...row })), [
  { source: '3fa1', new_users: 2, saw_gate: 2, passed_gate: 1, activated_7d: 1, buyers: 1 },
  { source: 'tg', new_users: 1, saw_gate: 0, passed_gate: 0, activated_7d: 0, buyers: 0 },
 ])
 assert.deepEqual((await db.query(bot)).rows.map(row => ({ ...row })), [{ source: '3fa1', new_in_bot: 2, opened_app: 1, already_users: 1, start_presses: 4 }])
 assert.deepEqual((await db.query(gate)).rows.map(row => [row.name, row.events]), [['gate', 1], ['gate_pass', 1]])
})
