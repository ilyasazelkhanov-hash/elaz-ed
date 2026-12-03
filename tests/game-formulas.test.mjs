import test from 'node:test'
import assert from 'node:assert/strict'
import {readdirSync, readFileSync} from 'node:fs'
import * as shared from '../supabase/functions/_shared/game.ts'
import * as client from '../src/lib/game.ts'

const root = new URL('../', import.meta.url)
const read = file => readFileSync(new URL(file, root), 'utf8')
const migrations = readdirSync(new URL('supabase/migrations/', root)).sort()
/** The last migration that defines a function is the one PostgreSQL runs. */
const lastDefinition = name => migrations.filter(file => new RegExp(`create (?:or replace )?function public\\.${name}\\(`).test(read(`supabase/migrations/${file}`))).at(-1)

test('levels change exactly at their thresholds', () => {
 shared.LEVELS.forEach((level, index) => {
  assert.equal(shared.levelOf(level.xp).index, index + 1, level.title)
  assert.equal(shared.levelOf(level.xp).title, level.title)
  if (index > 0) assert.equal(shared.levelOf(level.xp - 1).index, index, `${level.title}: one point below`)
 })
 assert.deepEqual(shared.LEVELS.map(level => level.xp), [...shared.LEVELS.map(level => level.xp)].sort((a, b) => a - b), 'thresholds grow')
 assert.equal(shared.LEVELS[0].xp, 0)
 assert.equal(new Set(shared.LEVELS.map(level => level.title)).size, shared.LEVELS.length)
})

test('distance and progress to the next level are consistent', () => {
 assert.deepEqual(shared.levelOf(0), {index: 1, title: 'Новичок', emoji: '🐣', next: shared.LEVELS[1], left: 100, progress: 0})
 const middle = shared.levelOf(175)
 assert.equal(middle.index, 2); assert.equal(middle.left, 75); assert.equal(middle.progress, 0.5)
 const top = shared.levelOf(999_999)
 assert.equal(top.index, shared.LEVELS.length); assert.equal(top.next, null); assert.equal(top.left, 0); assert.equal(top.progress, 1)
 for (let xp = 0; xp <= 5000; xp += 37) {
  const level = shared.levelOf(xp)
  assert.ok(level.progress >= 0 && level.progress <= 1, String(xp))
  if (level.next) assert.equal(level.left, level.next.xp - xp)
 }
})

test('the interface and the Edge API use one definition, not two copies', () => {
 for (const name of ['LEVELS', 'levelOf', 'comboPoints', 'dailyReward']) assert.equal(client[name], shared[name], name)
 const api = read('supabase/functions/api/index.ts')
 assert.match(api, /import \{ levelOf \} from '\.\.\/_shared\/game\.ts'/)
 assert.doesNotMatch(api, /const LEVELS\s*=|function levelOf\(/, 'the API must not grow its own copy again')
 assert.doesNotMatch(read('src/lib/game.ts'), /const LEVELS\s*=|function levelOf\(|const comboPoints\s*=|const dailyReward\s*=/)
})

test('the quiz reward matches the SQL that awards it', () => {
 const file = lastDefinition('answer_lesson_quiz')
 assert.equal(file, '20261016201213_ordinary_quiz_attempts.sql', 'a newer migration redefines the quiz: compare its formula with comboPoints')
 assert.ok(read(`supabase/migrations/${file}`).includes('gain := case when hit then 10 + 5 * least(next_combo - 1, 2) else 0 end;'))
 const sql = combo => 10 + 5 * Math.min(combo - 1, 2)
 for (let combo = 1; combo <= 12; combo += 1) assert.equal(shared.comboPoints(combo), sql(combo), `combo ${combo}`)
 assert.deepEqual([1, 2, 3, 4].map(shared.comboPoints), [10, 15, 20, 20])
 assert.deepEqual(client.quizScore([1, 1, 1, 1, 0], [1, 1, 1, 1, 1]), {score: 4, bonus: 65})
 assert.deepEqual(client.quizScore([1, 1, 1], [1, 0, 1]), {score: 2, bonus: 20}, 'a miss resets the run')
})

test('the daily bonus matches the SQL that awards it', () => {
 const file = lastDefinition('claim_daily')
 assert.equal(file, '006_courses_stars_freezes.sql', 'a newer migration redefines the daily bonus: compare its formula with dailyReward')
 assert.ok(read(`supabase/migrations/${file}`).includes('g := 10 + least(s, 7) * 5;'))
 const sql = streak => 10 + Math.min(streak, 7) * 5
 for (let streak = 1; streak <= 40; streak += 1) assert.equal(shared.dailyReward(streak), sql(streak), `streak ${streak}`)
 assert.deepEqual([1, 2, 7, 8, 30].map(shared.dailyReward), [15, 20, 45, 45, 45])
 assert.equal(shared.dailyReward(0), 15, 'the interface never shows less than the first day')
})
