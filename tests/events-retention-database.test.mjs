import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('prune_old_events enforces minimum retention and deletes only expired rows', async (t) => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;')
  await db.exec('create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit integer, allowed_mime_types text[]);')
  for (const file of ['001_init.sql', '004_analytics_shares_admins.sql', '20261203090000_events_retention.sql']) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8'))
  }
  await db.exec(`insert into users(id) values (1);`)
  await db.exec(`
    insert into events(user_id, name, created_at) values
      (1, 'open', now() - interval '200 days'),
      (1, 'open', now() - interval '181 days'),
      (1, 'open', now() - interval '10 days'),
      (1, 'client_error', now() - interval '1 day');
  `)

  await assert.rejects(db.query('select public.prune_old_events(44)'), /invalid_retention_days/)

  const res = await db.query('select public.prune_old_events(180) as deleted')
  assert.equal(Number(res.rows[0].deleted), 2)

  const left = await db.query('select count(*)::int as n from public.events')
  assert.equal(left.rows[0].n, 2)
})
