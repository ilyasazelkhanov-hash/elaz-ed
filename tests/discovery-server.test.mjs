import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanDiscoveryEvent } from '../supabase/functions/api/discovery-events.ts'
import { discoveryEvent } from '../src/lib/discovery-events.ts'

test('server discovery allowlist preserves client contract and drops sensitive/forged properties',()=>{
 for(const name of ['guide_open','guide_copy','guide_try','guide_feedback','blog_save','course_view','course_preview','checkout_start','checkout_result','discovery_open']){
  const event=discoveryEvent(name,{guide_id:'first-request',source:'telegram_guide',useful:true,saved:true,course_id:1,status:'paid'},11)
  assert.ok(event,name)
  assert.deepEqual(cleanDiscoveryEvent({...event,props:{...event.props,prompt:'PRIVATE',answer:'SECRET',user_id:999}}),{name:event.name,lesson_id:event.lesson_id??null,props:event.props})
 }
 assert.equal(cleanDiscoveryEvent({name:'purchase',props:{course_id:1}}),null)
 assert.equal(cleanDiscoveryEvent({name:'guide_try',props:{guide_id:'invented',content_version:'v1'}}),null)
 assert.equal(cleanDiscoveryEvent({name:'checkout_result',props:{course_id:1,status:'success'}}),null)
 assert.equal(cleanDiscoveryEvent({name:'blog_save',lesson_id:-1,props:{saved:true}}),null)
})

test('news funnel events keep the article and allowlisted props on both sides; an older client name stays rejected elsewhere',()=>{
 const cases=[
  ['news_open',{source:'blog',position:3,card:'hero',section:'news'}],
  ['news_read_complete',{source:'post',section:'library'}],
  ['news_practice_click',{source:'post',kind:'practice',course_key:'media',course_id:61,section:'news'}],
  ['news_next_click',{source:'post',next_id:43,section:'news'}],
 ]
 for(const [name,props] of cases){
  const event=discoveryEvent(name,{...props,title:'PRIVATE',query:'SECRET'},42)
  assert.deepEqual(event,{name,lesson_id:42,props},name)
  assert.deepEqual(cleanDiscoveryEvent({...event,props:{...event.props,body:'PRIVATE',user_id:9}}),{name,lesson_id:42,props},name)
 }
 for(const name of ['news_open','news_read_complete','news_practice_click','news_next_click'])assert.equal(cleanDiscoveryEvent({name,props:{source:'blog'}}),null,`${name} needs the article`)
 assert.equal(discoveryEvent('news_next_click',{source:'post'},42),null)
 assert.equal(cleanDiscoveryEvent({name:'news_next_click',lesson_id:42,props:{source:'post'}}),null)
 assert.deepEqual(cleanDiscoveryEvent({name:'news_open',lesson_id:42,props:{source:'blog',position:100000,card:'giant',section:'everything',course_key:'../x'}}),{name:'news_open',lesson_id:42,props:{source:'blog'}})
})
