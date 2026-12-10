import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {refreshNewsMessage} from '../supabase/functions/_shared/newsRefresh.ts'
test('refresh edits existing message and never sends a duplicate',async()=>{
 const calls=[]
 const result=await refreshNewsMessage(async(method,payload)=>{calls.push({method,payload});return {ok:true}},-100,42,{id:7,title:'Title',body:'Body',cover_url:'https://example.org/new.jpg'},{username:'test_bot'})
 assert.equal(result.ok,true);assert.deepEqual(calls.map(x=>x.method),['editMessageMedia']);assert.equal(calls[0].payload.message_id,42)
})
test('refresh can edit text-only fallback and treats not-modified as success',async()=>{
 const calls=[]
 const result=await refreshNewsMessage(async(method)=>{calls.push(method);return method!=='editMessageText'?{ok:false,error_code:400,description:'message has no media'}:{ok:false,error_code:400,description:'Bad Request: message is not modified'}},-100,42,{id:7,title:'Title',body:'Body',cover_url:'https://example.org/new.jpg'},{username:'test_bot'})
 assert.equal(result.ok,true);assert.deepEqual(calls,['editMessageMedia','editMessageCaption','editMessageText'])
})
test('refresh stops on unknown network outcome',async()=>{
 let n=0;await assert.rejects(()=>refreshNewsMessage(async()=>{n++;throw Error('network')},-100,42,{id:7,title:'T',body:'B',cover_url:'https://example.org/a.jpg'},{username:'test_bot'}));assert.equal(n,1)
})
test('refresh edits an existing GIF as animation without creating a new announcement',async()=>{
 const calls=[]
 const result=await refreshNewsMessage(async(method,payload)=>{calls.push({method,payload});return {ok:true}},-100,151,{id:7,title:'Title',body:'Body',cover_url:'https://example.org/new.gif?signature=test'},{username:'test_bot'})
 assert.equal(result.ok,true);assert.deepEqual(calls.map(x=>x.method),['editMessageMedia']);assert.equal(calls[0].payload.message_id,151);assert.equal(calls[0].payload.media.type,'animation');assert.equal(calls[0].payload.media.media,'https://example.org/new.gif?signature=test')
})
test('refreshed post is the NEWS v2 post: rubric emoji, lead, items, publisher and the link only in the button',async()=>{
 const calls=[]
 const lesson={id:7,title:'Заголовок новости',subtitle:'Лид новости с сутью и главным ограничением.',body:'## Что нового\n\n- Первый факт.\n- Второй факт.\n- Третий факт.\n- Четвёртый факт.',emoji:'🎙',editorial:{kind:'update',sources:[{title:'Anthropic',url:'https://claude.com/x'}]},cover_url:'https://example.org/new.jpg'}
 assert.equal((await refreshNewsMessage(async(method,payload)=>{calls.push({method,payload});return {ok:true}},-100,42,lesson,{username:'test_bot'})).ok,true)
 const caption=calls[0].payload.media.caption
 assert.equal(caption,'🎙 <b>Заголовок новости</b>\n\nЛид новости с сутью и главным ограничением.\n\n• Первый факт.\n• Второй факт.\n• Третий факт.\n\nИсточник: Anthropic')
 assert.deepEqual(calls[0].payload.reply_markup.inline_keyboard,[[{text:'Читать в OG',url:'https://t.me/test_bot?start=l7'}]])
 // The worker must load what the post is built from, or a refresh would change the emoji and drop the source line.
 const worker=await readFile(new URL('../supabase/functions/news-publisher/index.ts',import.meta.url),'utf8')
 assert.match(worker,/select\('id,title,subtitle,body,cover_url,emoji,editorial'\)/)
})
