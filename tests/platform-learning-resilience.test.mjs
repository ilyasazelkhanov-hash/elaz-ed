import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createActionQueue } from '../src/platform-kit/src/platform/action-queue.ts'
import { homeworkDraftKey, readHomeworkDraft, writeHomeworkDraft, clearSubmittedHomework } from '../src/platform-kit/src/platform/learning-draft.ts'
import { usePlatform } from '../src/platform-kit/src/platform/store.ts'
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }

test('slow request queues quiz start, deduplicates repeated clicks and drains after a failure', async () => {
 const statuses=[], calls=[], gate=deferred(), queue=createActionQueue(n=>statuses.push(n))
 const first=queue('favorite',()=>{calls.push('favorite');return gate.promise})
 const start=queue('quiz.start',async()=>{calls.push('quiz.start');return 42})
 assert.equal(queue('quiz.start',async()=>{throw Error('duplicate')}),start)
 await Promise.resolve();assert.deepEqual(calls,['favorite']);assert.equal(statuses.at(-1),2)
 gate.reject(Error('offline'));await assert.rejects(first,/offline/)
 assert.equal(await start,42);assert.deepEqual(calls,['favorite','quiz.start']);assert.equal(statuses.at(-1),0)
})
test('store publishes responses in order and never drops quiz start while busy', async () => {
 const original=usePlatform.getState(), gate=deferred(),calls=[]
 const initial={me:{id:'learner',xp:0,points:0}}
 const api={dispatch:async action=>{calls.push(action);if(action==='favorite')await gate.promise;return {snapshot:{me:{id:'learner',xp:calls.length,points:0}},result:{attemptId:'attempt'}}}}
 try {
  usePlatform.setState({api,snapshot:initial})
  const first=usePlatform.getState().act('favorite')
  const start=usePlatform.getState().act('quiz.start',{entityId:'lesson'})
  await Promise.resolve();assert.equal(usePlatform.getState().busy,true);assert.equal(usePlatform.getState().pendingActions,2)
  gate.resolve();await first;assert.equal((await start).attemptId,'attempt');assert.deepEqual(calls,['favorite','quiz.start']);assert.equal(usePlatform.getState().busy,false)
 } finally {usePlatform.setState(original)}
})
test('queued actions and responses cannot cross to a changed API/account', async () => {
 const original=usePlatform.getState(), gate=deferred(),calls=[]
 const api={dispatch:async action=>{calls.push(action);await gate.promise;return {snapshot:{me:{id:'old',xp:1,points:0}}}}}
 try {
  usePlatform.setState({api,snapshot:{me:{id:'old',xp:0,points:0}}})
  const first=usePlatform.getState().act('favorite'), queued=usePlatform.getState().act('quiz.start',{entityId:'lesson'})
  await Promise.resolve();usePlatform.setState({api:{},snapshot:{me:{id:'new',xp:0,points:0}}})
  gate.resolve();assert.equal(await first,undefined);assert.equal(await queued,undefined);assert.equal(usePlatform.getState().snapshot.me.id,'new');assert.deepEqual(calls,['favorite'])
 } finally {usePlatform.setState(original)}
})
test('homework saves before navigation, isolates scope and keeps edits made during submit', () => {
 const values=new Map();globalThis.sessionStorage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}
 const key=homeworkDraftKey('app','one',true,'lesson'), submitted={body:'my draft',file:'file-id'}
 assert.equal(writeHomeworkDraft(key,submitted),true);assert.deepEqual(readHomeworkDraft(key),submitted)
 for(const other of [homeworkDraftKey('app','two',true,'lesson'),homeworkDraftKey('app','one',false,'lesson'),homeworkDraftKey('other','one',true,'lesson'),homeworkDraftKey('app','one',true,'other')])assert.deepEqual(readHomeworkDraft(other),{body:'',file:''})
 writeHomeworkDraft(key,{...submitted,body:'new text'});assert.equal(clearSubmittedHomework(key,submitted),false);assert.equal(readHomeworkDraft(key).body,'new text')
 assert.equal(clearSubmittedHomework(key,readHomeworkDraft(key)),true);assert.equal(readHomeworkDraft(key).body,'')
})
test('homework survives navigation in memory when session storage is unavailable', () => {
 globalThis.sessionStorage={setItem:()=>{throw Error('disabled')},getItem:()=>{throw Error('disabled')}}
 const key=homeworkDraftKey('app','offline',true,'lesson'), draft={body:'Do not lose this',file:''}
 assert.equal(writeHomeworkDraft(key,draft),false);assert.deepEqual(readHomeworkDraft(key),draft)
})

test('a new API session is not blocked by an old request and owns pending counters', async () => {
 const original=usePlatform.getState(), oldGate=deferred(), newGate=deferred()
 const snapshot=id=>({me:{id,xp:0,points:0}})
 try {
  usePlatform.setState({api:{dispatch:async()=>{await oldGate.promise;return {snapshot:snapshot('old')}}},snapshot:snapshot('old')})
  const old=usePlatform.getState().act('old');await Promise.resolve()
  usePlatform.setState({api:{dispatch:async()=>{await newGate.promise;return {snapshot:snapshot('new'),result:{ok:true}}}},snapshot:snapshot('new')})
  const current=usePlatform.getState().act('new');await Promise.resolve()
  assert.equal(usePlatform.getState().pendingActions,1)
  oldGate.resolve();await old;assert.equal(usePlatform.getState().pendingActions,1)
  newGate.resolve();assert.equal((await current).ok,true);assert.equal(usePlatform.getState().pendingActions,0);assert.equal(usePlatform.getState().snapshot.me.id,'new')
 } finally {usePlatform.setState(original)}
})

test('quiz drafts retain in-flight/practice state across navigation and isolate boot sessions', async () => {
 const { getQuizSession }=await import('../src/platform-kit/src/platform/quiz-session.ts')
 const api={}, draft=getQuizSession(api,'lesson'), values=[]
 const unsubscribe=draft.subscribe(()=>values.push(draft.get().picked))
 draft.set({initialized:true,attemptId:'practice',questions:[{question:'q',options:['a','b']}],picked:1})
 unsubscribe() // screen left before request returned
 draft.set({feedback:[{index:0,answer:1,correctIndex:0,explain:'Authored explanation'}],done:true,ready:true})
 assert.equal(getQuizSession(api,'lesson'),draft);assert.equal(getQuizSession(api,'lesson').get().picked,1);assert.equal(draft.get().done,true)
 assert.equal(getQuizSession(api,'other').get().attemptId,'');assert.equal(getQuizSession({},'lesson').get().attemptId,'')
 assert.deepEqual(values,[1])
})

test('store failure releases the queue and permits a subsequent quiz request', async () => {
 const original=usePlatform.getState(), calls=[]
 const snapshot={me:{id:'learner',xp:0,points:0}}
 try {
  usePlatform.setState({snapshot,message:()=>{},api:{dispatch:async action=>{
   calls.push(action)
   if(action==='failed')throw Error('temporary network error')
   return {snapshot,result:{attemptId:'recovered'}}
  }}})
  const failure=usePlatform.getState().act('failed')
  const recovery=usePlatform.getState().act('quiz.start',{entityId:'lesson'})
  assert.equal(await failure,undefined)
  assert.equal((await recovery).attemptId,'recovered')
  assert.deepEqual(calls,['failed','quiz.start'])
  assert.equal(usePlatform.getState().pendingActions,0)
  assert.equal(usePlatform.getState().busy,false)
 } finally {usePlatform.setState(original)}
})

test('quiz external-store snapshots stay stable until an update and prior snapshots remain immutable', async () => {
 const { createQuizSession }=await import('../src/platform-kit/src/platform/quiz-session.ts')
 const draft=createQuizSession(), initial=draft.get()
 assert.equal(draft.get(),initial)
 draft.set({initialized:true,picked:0})
 assert.notEqual(draft.get(),initial)
 assert.equal(initial.initialized,false)
 assert.equal(initial.picked,null)
 const pending=draft.get()
 draft.set({feedback:[{index:0,answer:0,correctIndex:1,explain:'Review'}],done:true})
 assert.equal(pending.done,false)
 assert.deepEqual(pending.feedback,[])
 assert.equal(draft.get().done,true)
})

// Compile the actual detail screens and run their callbacks against a synthetic store.
// In particular the old screen remains mounted while the exit animation runs.
const detailPaths = ['src/platform-kit/src/screens/Detail.tsx']
const masterDetail = 'Azelkhanov-master/src/screens/Detail.tsx'
// OG's isolated test-all checkout deliberately excludes the independent master project.
if (existsSync(new URL('../'+masterDetail, import.meta.url))) detailPaths.push(masterDetail)
for (const path of detailPaths) {
 test(path + ' matches lesson action and keeps delayed rewards, certificates and bookings on their routes', async () => {
  const {fileURLToPath}=await import('node:url')
  const {default:vm}=await import('node:vm')
  const {rolldown}=await import('rolldown')
  const bundle=await rolldown({input:fileURLToPath(new URL('../'+path,import.meta.url)),external:(_id,parent)=>!!parent,transform:{jsx:{runtime:'automatic'}}})
  let code
  try {code=(await bundle.generate({format:'cjs',exports:'named'})).output[0].code} finally {await bundle.close()}

  let pos=0, hooks=[], effects=[]
  const jsx=(type,props)=>({type,props})
  const react={
   useState(initial){
    const i=pos++
    if(!(i in hooks))hooks[i]=typeof initial==='function'?initial():initial
    return [hooks[i],value=>{hooks[i]=value}]
   },
   useRef(initial){const i=pos++;return hooks[i]??={current:initial}},
   useEffect(fn,deps){
    const i=pos++,old=hooks[i]
    if(!old||deps.some((dep,index)=>!Object.is(dep,old.deps[index]))) {
     hooks[i]={deps,cleanup:old?.cleanup}
     effects.push(()=>{hooks[i].cleanup?.();hooks[i].cleanup=fn()})
    }
   },
  }
  const course={id:'course',kind:'course',title:'Course',data:{},price:0}
  const lesson={id:'lesson',kind:'lesson',title:'Lesson',data:{courseId:course.id,order:1,xp:15},price:0}
  const reward={id:'gift',kind:'reward',title:'Gift',data:{},price:5}
  const event={id:'event',kind:'event',title:'Event',data:{},price:0}
  const snapshot={config:{id:'app'},me:{id:'learner',name:'Learner',points:10},entities:[course,lesson,reward,event],progress:[],favorites:[],reactions:[],bookings:[],homework:[]}
  const makeStack=id=>[{type:'home'},{type:'entity',id}]
  const calls=[], celebration=[], navigated=[]
  let pending
  const state={
   snapshot,stack:makeStack(lesson.id),
   act(action,payload){calls.push([action,Object.assign({},payload)]);return pending??Promise.resolve({ok:true})},
   push(view){navigated.push(Object.assign({},view));state.stack=[...state.stack,view]},
   celebrate(value){celebration.push(value)},
   message(){},
  }
  const usePlatform=()=>state
  usePlatform.getState=()=>state
  const modules={
   'react':react,'react/jsx-runtime':{jsx,jsxs:jsx},'store.ts':{usePlatform},
   'brand-context.ts':{useBrand:()=>({name:'Synthetic'})},
   'ui.tsx':{Button:'button'},
   'client.ts':{demoMode:()=>true},
   'learning-draft.ts':{homeworkDraftKey:()=>''},
   'use-homework-draft.ts':{useHomeworkDraft:()=>({body:'',file:''})},
   'entity-tag.ts':{entityTag:()=>''}, 'meeting-time.ts':{formatMeetingDateTime:()=>''},
  }
  const inert=new Proxy({}, {get:(_target,key)=>String(key)})
  const module={exports:{}}
  vm.runInNewContext(code,{module,exports:module.exports,crypto,location:{origin:'https://example.invalid'},
   require:id=>modules[id]??modules[id.split('/').at(-1)]??inert})
  function render(id) {
   pos=0
   const tree=module.exports.default({id})
   effects.splice(0).forEach(run=>run())
   return tree
  }
  const children=node=>[node?.props?.children].flat(Infinity)
  const text=node=>node==null||typeof node==='boolean'?'':typeof node==='object'?children(node).map(text).join(''):String(node)
  function find(node,predicate) {
   if(!node||typeof node!=='object')return
   if(predicate(node))return node
   for(const child of children(node)){const value=find(child,predicate);if(value)return value}
  }
  function button(tree,name) {
   const result=find(tree,n=>n.type==='button'&&text(n).includes(name))
   assert.ok(result, name)
   return result
  }
  const plain=render(lesson.id)
  assert.doesNotMatch(text(plain),/Проверить себя/)
  await button(plain,'Завершить урок · +15 XP').props.onClick()
  assert.deepEqual(calls,[['content.complete',{entityId:lesson.id}]])
  lesson.data.hasQuiz=true
  button(render(lesson.id),'Проверить себя · +15 XP').props.onClick()
  assert.deepEqual(navigated,[{type:'quiz',id:lesson.id}])
  assert.equal(calls.length,1)

  snapshot.progress=[{entityId:lesson.id,userId:snapshot.me.id}]
  state.stack=makeStack(course.id)
  celebration.length=0
  render(course.id) // flush route-reset effects
  const issue=button(render(course.id),'Получить сертификат').props.onClick
  let resolve
  pending=new Promise(yes=>{resolve=yes})
  const afterLeave=issue()
  state.push({type:'profile'})
  resolve({code:'LATE-CERTIFICATE'})
  await afterLeave
  assert.deepEqual(calls[1],['certificate.issue',{courseId:course.id}])
  assert.deepEqual(celebration,[])
  assert.doesNotMatch(text(render(course.id)),/LATE-CERTIFICATE/)
  await issue() // fading-out button; not even a new server request
  assert.equal(calls.length,2)

  state.stack=makeStack(course.id)
  pending=Promise.resolve({code:'CURRENT-CERTIFICATE'})
  await issue()
  assert.match(text(render(course.id)),/CURRENT-CERTIFICATE/)
  assert.deepEqual(celebration,['У вас получилось. Это ваш сертификат!'])

  for(const [entity, label, action, success] of [
   [reward,'Это моё','reward.claim','Ваш подарок уже в кошельке'],
   [event,'Я с вами','event.book','Ещё один хороший план в вашем календаре'],
  ]) {
   celebration.length=0
   state.stack=makeStack(entity.id)
   render(entity.id)
   const run=button(render(entity.id),label).props.onClick
   pending=new Promise(yes=>{resolve=yes})
   const afterLeaving=run()
   const originalStack=state.stack
   state.stack=[...originalStack,{type:'profile'}]
   // Back may restore the same screen before its first exit completes, but this is a new visit.
   state.stack=originalStack.slice()
   resolve({ok:true})
   await afterLeaving
   assert.deepEqual(calls.at(-1),[action,{entityId:entity.id}])
   assert.equal(state.stack.at(-1).id,entity.id)
   assert.deepEqual(celebration,[])
   pending=Promise.resolve({ok:true})
   await run()
   assert.deepEqual(celebration,[success])
   assert.equal(state.stack.at(-1).type,entity===reward?'wallet':'entity')
  }
 })
}
