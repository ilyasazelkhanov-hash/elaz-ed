import assert from 'node:assert/strict'
import test from 'node:test'
import {practiceReaderRevision} from '../src/lib/practice-reader.ts'

test('actual reader blocks stale hashes and unmounted results while preserving source fallback',async()=>{
 const {readFile}=await import('node:fs/promises'),{transformWithOxc}=await import('vite')
 const {practiceSections}=await import('../src/lib/og-practice.ts')
 const file=new URL('../src/screens/home/PracticeReader.tsx',import.meta.url)
 let code=(await transformWithOxc(await readFile(file,'utf8'),file.pathname,{lang:'tsx',jsx:{runtime:'automatic'}})).code
 code=code.replace(/import[^;\n]*from ["']react["'];?/g,'const {useState,useEffect,useMemo,useRef,useId}=globalThis.__readerLife;')
 for(const [path,names]of Object.entries({'./GuideJourney':'GuideJourney','../../lib/og-lesson-interactions':'ogLessonInteraction','./PracticeArtifact':'PracticeArtifact','../../Markdown':'Markdown','../../lib/og-practice':'practiceSections','../../lib/practice-reader':'practiceReaderRevision'}))code=code.replace(new RegExp(`import[^;\\n]*from ["']${path.replaceAll('.','\\.')}["'];?`,'g'),`const {${names}}=globalThis.__readerLife;`)
 code=code.replace(/import ["']\.\/practice\.css["'];?/g,'')
 // The compiled component is imported through a data URL, which cannot resolve relative JSON imports.
 code=code.replace(/from ["']([^"']+\/extra-practice\.json)["'];?/g,(_,path)=>`from ${JSON.stringify(new URL(path,file).href)} with {type:'json'};`)
 for(const name of ['react/jsx-runtime','lucide-react'])code=code.replaceAll(`from "${name}"`,`from ${JSON.stringify(import.meta.resolve(name))}`)
 const states=[],effects=[],queued=[],pending=[];let si=0,ei=0,writes=0
 const Journey=()=>null,Markdown=()=>null
 globalThis.__readerLife={GuideJourney:Journey,Markdown,Tap:()=>null,PracticeArtifact:()=>null,practiceSections,practiceReaderRevision,
  useState:init=>{const i=si++;if(!(i in states))states[i]=typeof init==='function'?init():init;return[states[i],v=>{writes++;states[i]=typeof v==='function'?v(states[i]):v}]},
  useEffect:(fn,deps)=>{const i=ei++,old=effects[i];if(!old||deps.some((v,n)=>v!==old.deps[n]))queued.push(()=>{old?.cleanup?.();effects[i]={deps,cleanup:fn()}})},
  useMemo:fn=>fn(),useRef:()=>({current:null}),useId:()=>':test:',
  ogLessonInteraction:(course,lesson,body)=>new Promise(resolve=>pending.push({course,lesson,body,resolve}))}
 const nodes=t=>!t||typeof t!=='object'?[]:[t,...[t.props?.children].flat(Infinity).flatMap(nodes)]
 const body=text=>`## Объяснение\n${text}\n## Самостоятельная работа\nЗадание`
 const flow={id:'flow',steps:[],challenges:[]}
 try{
  const {PracticeReader}=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
  const props={course:{key:'foundations',title:'Основы'},lesson:{key:'block-1',title:'Урок',minutes:5,body:body('A')},index:0,total:1,onBack(){}}
  const render=()=>{si=0;ei=0;const outer=PracticeReader(props);return outer.type(outer.props)}
  const flush=()=>{while(queued.length)queued.shift()()}
  const settle=()=>new Promise(resolve=>setImmediate(resolve))
  const assertSource=(tree,text)=>{assert.ok(nodes(tree).some(n=>n.type===Markdown&&n.props.text.includes(text)));assert.ok(!nodes(tree).some(n=>n.type===Journey))}
  assertSource(render(),'A');flush()
  props.lesson={...props.lesson,body:body('B')};assertSource(render(),'B');flush()
  pending[0].resolve(flow);await settle();assertSource(render(),'B')
  pending[1].resolve(flow);await settle();let tree=render()
  assert.ok(nodes(tree).some(n=>n.type===Markdown&&n.props.text===body('B')))
  const practice=nodes(tree).find(n=>n.props?.['data-og-extra-practice'])
  assert.ok(nodes(practice).some(n=>n.type===Markdown&&n.props.text.includes('Модель отвечает, ученик проверяет')))
  assert.ok(nodes(tree).some(n=>n.type===Journey),'verified training remains available alongside the full source')
  assert.ok(nodes(tree).some(n=>n.type==='details'&&n.props.className==='og-reader-extra'&&!n.props.open),'learner opens training explicitly')
  const published=body('B')+'\n\n## Дополнительная практика\n\n### Задание из базы'
  props.lesson={...props.lesson,body:published}
  tree=render();flush()
  assert.ok(nodes(tree).some(n=>n.type===Markdown&&n.props.text===published))
  assert.ok(!nodes(tree).some(n=>n.props?.['data-og-extra-practice']),'server text suppresses the bundled copy')
  assert.ok(nodes(tree).some(n=>n.type===Journey),'appending practice preserves the verified interaction')
  assert.ok(nodes(tree).some(n=>n.props?.taskRevision===practiceReaderRevision(body('B'))))
  assert.equal(pending.length,2,'appending practice preserves the verification input')
  props.lesson={...props.lesson,body:body('C')};assertSource(render(),'C') // before effect cleanup too
  flush();pending[2].resolve(undefined);await settle();assertSource(render(),'C')
  props.lesson={...props.lesson,body:body('D')};render();flush()
  for(const effect of effects)effect?.cleanup?.()
  const before=writes;pending[3].resolve(flow);await settle();assert.equal(writes,before,'unmounted hash must not set state')
 }finally{delete globalThis.__readerLife}
})
