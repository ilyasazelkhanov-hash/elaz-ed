import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {ogPracticeCourses} from '../src/lib/og-practice.ts'
import {ogProjectDemos} from '../src/lib/og-project-demos.ts'

test('every OG course has a distinct worked example and a concrete check', () => {
 assert.deepEqual(Object.keys(ogProjectDemos).sort(), ogPracticeCourses.map(course => course.key).sort())
 const examples = Object.values(ogProjectDemos)
 assert.equal(new Set(examples.map(item => item.title)).size, examples.length)
 for (const item of examples) for (const field of ['input','output','check']) assert.ok(item[field].length > 45)
})

test('public QA entry has local runtime and is linked from the OG catalog and courses', async () => {
 const read = path => readFile(new URL(path, import.meta.url), 'utf8')
 const [html, js, source] = await Promise.all([
  read('../public/learning/demo-qa/index.html'), read('../public/learning/demo-qa/lab.mjs'), read('../src/screens/home/OGPractice.tsx'),
 ])
 assert.match(html, /src="\.\/lab\.mjs"/)
 assert.doesNotMatch(html, /<(?:script|iframe)[^>]*https?:/)
 assert.doesNotMatch(js, /\b(?:fetch|XMLHttpRequest|WebSocket|localStorage)\b/)
 assert.equal((source.match(/\/learning\/demo-qa\/index\.html/g) ?? []).length, 2)
})
