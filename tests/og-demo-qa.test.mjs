import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const candidates = [
  new URL('../public/learning/demo-qa/', import.meta.url),
  new URL('./og-demo-qa/', import.meta.url),
]
const dir = candidates.find(url=>{
  try {readFileSync(new URL('index.html', url)); return true}
  catch {return false}
})
assert.ok(dir, 'static QA demo files are present')
const {cases, assess} = await import(new URL('cases.mjs', dir).href)

test('QA demo treats an unanswered record as ungraded', ()=>{
  const result = assess(cases,new Map([['normal',false]]))
  assert.equal(result.count,1)
  assert.equal(result.complete,false)
  assert.deepEqual(result.results.filter(item=>!item.answered).map(item=>item.id),['email','duplicate'])
})

test('QA demo handles correct and wrong observations without a blanket bug label', ()=>{
  assert.deepEqual(cases.map(({bug})=>bug),[false,true,true])
  const result = assess(cases,new Map([['normal',false],['email',false],['duplicate',true]]))
  assert.equal(result.count,2)
  assert.equal(result.complete,true)
  assert.deepEqual(result.results.filter(item=>!item.correct).map(item=>item.id),['email'])
})

test('all supported answers satisfy exactly three new cases', ()=>{
  const result=assess(cases,new Map(cases.map(({id,bug})=>[id,bug])))
  assert.equal(new Set(cases.map(({id})=>id)).size,3)
  assert.equal(result.count,3)
  assert.equal(result.complete,true)
})

test('QA demo uses local assets and no user data submission or storage', ()=>{
  const html=readFileSync(new URL('index.html',dir),'utf8')
  const js=readFileSync(new URL('lab.mjs',dir),'utf8')
  assert.match(html, /src="\.\/lab\.mjs"/)
  assert.match(html, /href="\.\/style\.css"/)
  assert.match(html, /role="status"/)
  assert.match(js, /event\.preventDefault\(\)/)
  assert.doesNotMatch(html+js, /https?:\/\/|fetch\(|localStorage|sessionStorage|XMLHttpRequest|sendBeacon/)
})
