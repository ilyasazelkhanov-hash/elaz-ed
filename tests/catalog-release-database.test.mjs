import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { OG_CATALOG_REVISION } from '../supabase/functions/api/release-revision.ts'

test('catalog receipt passes only for the full published editorial batch with matching hashes', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls')
  for (const name of ['001_init.sql','006_courses_stars_freezes.sql','20261205174312_og_verified_catalog_release.sql']) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${name}`,import.meta.url),'utf8'))
  }
  const check = async () => (await db.query('select public.og_catalog_release_verified() as result')).rows[0].result
  const verified = async () => (await check()).verified
  assert.deepEqual(await check(),{receipt_present:false,verified:false})
  await db.exec(`insert into courses(title,description,published)
      select 'Synthetic course '||n,'Описание '||n,true from generate_series(1,5) n;
    insert into lessons(title,body,course_id,published)
      select 'Synthetic lesson '||n,'Текст урока '||n,1,true from generate_series(1,43) n;`)
  await db.query(`insert into settings(key,value) values($1,jsonb_build_object(
    'lessons',(select jsonb_object_agg(id,md5(body)) from lessons),
    'descriptions',(select jsonb_object_agg(id,md5(description)) from courses)
  ))`,[`content_revision:${OG_CATALOG_REVISION}`])
  assert.equal(await verified(),true)

  await db.exec("update lessons set body='synthetic edited text' where id=1")
  assert.equal(await verified(),false)
  await db.exec("update lessons set body='Текст урока 1', published=false where id=1")
  assert.equal(await verified(),false)
  await db.exec("update lessons set published=true where id=1; update courses set description='Изменённое описание' where id=1")
  assert.equal(await verified(),false)
  await db.exec("update courses set description='Описание 1' where id=1")
  assert.equal(await verified(),true)
  await db.query("update settings set value=jsonb_set(value,'{lessons}','[]'::jsonb) where key=$1",[`content_revision:${OG_CATALOG_REVISION}`])
  assert.equal(await verified(),false)
})
