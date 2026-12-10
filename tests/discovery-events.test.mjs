import test from 'node:test'
import assert from 'node:assert/strict'
import { discoveryEvent, guideEvent, guideStartParam, parseGuideStartParam, normalizeDiscoverySource } from '../src/lib/discovery-events.ts'

test('guide telemetry contains identity and explicit revision, never learner text', () => {
 assert.deepEqual(guideEvent('open','first-request','free_start'), {name:'guide_open',props:{guide_id:'first-request',content_version:'free-guides-v2',source:'free_start'}})
 assert.equal(guideEvent('try','unknown','free_start'),null)
 assert.deepEqual(discoveryEvent('guide_feedback',{guide_id:'first-request',source:'home',useful:false,prompt:'private',answer:'secret',email:'person@example.org'}),{name:'guide_feedback',props:{guide_id:'first-request',content_version:'free-guides-v2',source:'home',useful:false}})
 assert.equal(discoveryEvent('guide_feedback',{guide_id:'first-request',useful:'yes'}),null)
})

test('course, save and checkout events reject invalid identities and unbounded values',()=>{
 assert.deepEqual(discoveryEvent('checkout_result',{course_id:7,status:'pending',source:'course',content_version:'course-v2',text:'secret'}),{name:'checkout_result',props:{source:'course',course_id:7,content_version:'course-v2',status:'pending'}})
 for(const course_id of [0,-1,Infinity,1.5,'7']) assert.equal(discoveryEvent('course_view',{course_id}),null)
 assert.equal(discoveryEvent('checkout_result',{course_id:7,status:'success'}),null)
 assert.deepEqual(discoveryEvent('blog_save',{saved:true,source:'post',content_version:'x'.repeat(100),title:'private'},42),{name:'blog_save',lesson_id:42,props:{source:'post',saved:true}})
 assert.equal(discoveryEvent('blog_save',{saved:true},-1),null)
 assert.equal(discoveryEvent('blog_save',{saved:true,content_version:'v1\n'},42).props.content_version,undefined)
 assert.equal(discoveryEvent('guide_open',{guide_id:'first-request',source:'private arbitrary source'}).props.source,'direct')
})

test('only exact known guide start parameters produce a source or route',()=>{
 assert.equal(guideStartParam('check-answer'),'g_check-answer')
 assert.deepEqual(parseGuideStartParam('g_first-request'),{guideId:'first-request',source:'telegram_guide'})
 for(const input of ['g_unknown','g_first-request_person@example.org','x_g_first-request','g_first-request\n','g_first-request?email=x',null,{},'g_'+ 'a'.repeat(10000)]) assert.equal(parseGuideStartParam(input),null)
 assert.equal(guideStartParam('unknown'),null)
 assert.equal(normalizeDiscoverySource('home'),'home')
 assert.equal(normalizeDiscoverySource('g_first-request'),'direct')
})

test('both allowlists hold the same names and keep the same properties for every new funnel event', async () => {
 const client = await import('../src/lib/discovery-events.ts')
 const server = await import('../supabase/functions/api/discovery-events.ts')
 assert.deepEqual([...client.discoveryEventNames], [...server.DISCOVERY_EVENT_NAMES])
 assert.deepEqual([...client.lockedEventNames], server.LOCKED_EVENT_NAMES)
 assert.deepEqual([...client.serverOnlyEventNames], server.SERVER_ONLY_EVENT_NAMES)
 for (const name of ['warmup_open','warmup_finish','gate_view','gate_subscribe_click','gate_check','news_read_end','news_practice_click','news_source_click','course_card_view','invite_sent','reminder_optin','shortcut_add','perf_vitals','contact']) assert.ok(client.discoveryEventNames.includes(name), name)
 for (const name of client.serverOnlyEventNames) {
  assert.equal(client.discoveryEventNames.includes(name), false, name)
  assert.equal(server.isDiscoveryEvent(name), false, name)
  assert.equal(server.cleanDiscoveryEvent({name, props: {source: 'direct'}}), null, name)
 }
 const forged = {prompt: 'PRIVATE', answer: 'SECRET', user_id: 999, url: 'https://example.org/?email=a@b.c', start_param: 'g_warmup_srcig_k3fa1'}
 const cases = [
  ['warmup_open', {source: 'telegram_guide'}],
  ['warmup_finish', {source: 'free_start', score: 3, total: 5}],
  ['warmup_finish', {source: 'free_start', score: 0, total: 5}],
  ['gate_view', {source: 'instagram', route: 'warmup'}],
  ['gate_view', {source: 'unknown'}],
  ['gate_subscribe_click', {source: 'facebook'}],
  ['gate_check', {source: 'telegram_ads', result: 'locked'}],
  ['news_read_end', {source: 'post'}, 41],
  ['news_practice_click', {source: 'post', course_id: 3, course_key: 'automation'}, 41],
  ['news_source_click', {source: 'post', position: 2}, 41],
  ['course_card_view', {source: 'home', course_key: 'video-editing'}],
  ['course_card_view', {source: 'home', course_id: 7}],
  ['invite_sent', {source: 'home', surface: 'warmup'}],
  ['reminder_optin', {source: 'home', enabled: true}],
  ['shortcut_add', {source: 'home', result: 'added'}],
  ['perf_vitals', {source: 'home', metric: 'lcp', value: 2412.6, rating: 'needs-improvement'}],
  ['perf_vitals', {source: 'home', metric: 'cls', value: 0.12345}],
 ]
 for (const [name, input, lessonId] of cases) {
  const event = client.discoveryEvent(name, {...input, ...forged}, lessonId)
  assert.ok(event, `${name} ${JSON.stringify(input)}`)
  assert.equal(Object.keys(event.props).some(key => key in forged), false, name)
  assert.deepEqual(server.cleanDiscoveryEvent({...event, props: {...event.props, ...forged}}), {name, lesson_id: event.lesson_id ?? null, props: event.props}, name)
 }
 assert.deepEqual(client.discoveryEvent('perf_vitals', {metric: 'lcp', value: 2412.6}).props, {source: 'direct', metric: 'lcp', value: 2413})
 assert.equal(client.discoveryEvent('perf_vitals', {metric: 'cls', value: 0.12345}).props.value, 0.123)
 const invalid = [
  ['warmup_finish', {score: 6, total: 5}], ['warmup_finish', {score: 1.5, total: 5}], ['warmup_finish', {score: 1}], ['warmup_finish', {score: 0, total: 0}],
  ['gate_check', {result: 'maybe'}], ['gate_check', {}],
  ['news_read_end', {}, undefined], ['news_practice_click', {}, -1], ['news_source_click', {}, 0],
  ['course_card_view', {}], ['course_card_view', {course_key: 'Bad Key'}], ['course_card_view', {course_id: '7'}],
  ['invite_sent', {surface: 'spam'}], ['invite_sent', {}],
  ['reminder_optin', {enabled: 'yes'}], ['shortcut_add', {result: 'sure'}],
  ['perf_vitals', {metric: 'fid', value: 10}], ['perf_vitals', {metric: 'lcp', value: -1}], ['perf_vitals', {metric: 'lcp', value: Infinity}], ['perf_vitals', {metric: 'lcp', value: 200000}],
 ]
 for (const [name, input, lessonId] of invalid) {
  assert.equal(client.discoveryEvent(name, input, lessonId), null, `${name} ${JSON.stringify(input)}`)
  assert.equal(server.cleanDiscoveryEvent({name, lesson_id: lessonId, props: input}), null, `server ${name} ${JSON.stringify(input)}`)
 }
 // A gate_view route is a kind from the shared list, never the raw parameter.
 assert.equal(client.discoveryEvent('gate_view', {route: 'g_warmup_srcig'}).props.route, undefined)
 assert.equal(server.cleanDiscoveryEvent({name: 'gate_view', props: {route: 'g_warmup_srcig'}}).props.route, undefined)
})

test('the lock route accepts only the three lock screen events', async () => {
 const server = await import('../supabase/functions/api/discovery-events.ts')
 const {gateEvent, warmupEvent} = await import('../src/lib/discovery-events.ts')
 for (const event of [gateEvent('view', 'instagram', {route: 'warmup'}), gateEvent('subscribe_click', 'direct'), gateEvent('check', 'direct', {result: 'ok'})]) {
  assert.ok(event)
  assert.deepEqual(server.cleanLockedEvent(event), {name: event.name, lesson_id: null, props: event.props})
 }
 assert.equal(gateEvent('check', 'direct'), null, 'a check without its result is refused')
 for (const event of [warmupEvent('open', 'free_start'), {name: 'guide_try', props: {guide_id: 'first-request', content_version: 'v2'}}, {name: 'gate', props: {}}, {name: 'gate_pass', props: {}}, {name: 'share', props: {}}, null, 'gate_view']) {
  assert.equal(server.cleanLockedEvent(event), null, JSON.stringify(event))
 }
})

test('warmup events carry only the source, the score and the total', async () => {
 const {warmupEvent} = await import('../src/lib/discovery-events.ts')
 assert.deepEqual(warmupEvent('open', 'telegram_guide'), {name: 'warmup_open', props: {source: 'telegram_guide'}})
 assert.deepEqual(warmupEvent('finish', 'free_start', {score: 4, total: 5}), {name: 'warmup_finish', props: {source: 'free_start', score: 4, total: 5}})
 assert.equal(warmupEvent('finish', 'free_start'), null)
})
