import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {transformWithOxc} from 'vite'
import {createElement,useState} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {editorialReviewLabel,editorialReviewStatus} from '../src/lib/editorial.ts'
import {starsEstimateText} from '../src/lib/stars-economy.ts'
import * as accessGrant from '../src/lib/access-grant.ts'
import {plural,lessonsWord} from '../src/lib/game.ts'
import {ogPracticeCourses} from '../src/lib/og-practice.ts'
import {NEWS_CATEGORIES,newsFormatIssues} from '../supabase/functions/_shared/news-format.ts'
let nonce=0
const Tap=({children,feedback,onClick,...props})=>createElement('button',props,children)
const state={push(){throw Error('render cannot navigate')},pop(){},stack:[],feed:[],guard(){},toast(){},boot(){}}
const useStore=selector=>selector(state);useStore.getState=()=>state
async function load(file, overrides={}, initial=[]){
 const url=new URL(`../src/screens/${file}.tsx`,import.meta.url)
 let code=(await transformWithOxc(await readFile(url,'utf8'),url.pathname,{lang:'tsx',jsx:{runtime:'automatic'}})).code
 code=code.replace(/import \{([^}]+)\} from ["'](\.\.?\/[^"']+)["'];?/g,(_,names)=>`const {${names}}=globalThis.__adminUX;`)
 for(const name of ['react','react/jsx-runtime','motion/react','lucide-react'])code=code.replaceAll(`from "${name}"`,`from ${JSON.stringify(import.meta.resolve(name))}`)
 let index=0;globalThis.__adminState=value=>useState(index in initial?initial[index++]:((index++),value))
 code=code.replace(/useState\(/g,'globalThis.__adminState(')
 globalThis.__adminUX={WritingDesk:()=>null,CourseDesk:()=>null,useStore,Tap,Cta:Tap,EmojiTile:()=>null,Spinner:()=>null,CoverImage:()=>null,inTelegram:false,sheet:{},Header:({title,right})=>createElement('header',null,title,right),api:new Proxy({},{get(){throw Error('SSR cannot call API')}}),errorText:String,editorialReviewLabel,editorialReviewStatus,NEWS_CATEGORIES,newsFormatIssues,GRADIENT_NAMES:[],GRADIENTS:{},readMinutes:()=>1,newsCategories:()=>[],slidesOf:()=>[''],starsEstimateText,plural,lessonsWord,ogPracticeCourses,...accessGrant,appLink:()=>null,confirmDialog:async()=>false,copyText:async()=>false,haptic:{},...overrides}
 return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}#${++nonce}`)
}
test('admin task hub prioritizes create and keeps statistics/archive folded',async()=>{
 const {AdminScreen}=await load('Admin')
 const html=renderToStaticMarkup(createElement(AdminScreen))
 assert.match(html,/Быстрые действия/);assert.match(html,/Курсы OG/)
 assert.match(html,/<details[^>]*><summary[^>]*tabindex="0"[^>]*>Статистика приложения/)
 assert.match(html,/Архивные курсы и доступы/)
 assert.doesNotMatch(html,/<details[^>]*open/)
 assert.ok(html.indexOf('Быстрые действия')<html.indexOf('Статистика приложения'))
})
test('content filters disclose loaded-only scope and keep global title search',async()=>{
 const {AdminScreen}=await load('Admin')
 const html=renderToStaticMarkup(createElement(AdminScreen,{scope:'blog'}))
 assert.match(html,/Поиск по заголовку во всём разделе/)
 assert.match(html,/Статус материалов/);assert.match(html,/Черновики/)
 assert.match(html,/только на загруженные материалы/)
 assert.match(html,/aria-pressed="true"[^>]*>Все/)
})
test('editor folds secondary fields, shows publication state and clearly marks saving preview',async()=>{
 const {EditorScreen}=await load('AdminEditor')
 const html=renderToStaticMarkup(createElement(EditorScreen,{lesson:null,kind:'lesson'}))
 for(const label of ['Оформление и цвет','Первоисточники и проверка','Обложка и медиа','Дополнительные настройки']) assert.ok(html.includes(label),label)
 assert.doesNotMatch(html,/<details[^>]*open/)
 assert.match(html,/aria-label="Заголовок"/);assert.match(html,/aria-label="Текст материала"/)
 assert.match(html,/Сохранить<br\/>и смотреть/)
 assert.doesNotMatch(html,/Удалить навсегда/)
})
test('published material can be hidden from inside the editor without offering deletion',async()=>{
 const {EditorScreen}=await load('AdminEditor')
 const lesson={id:7,title:'Article',body:'Text',kind:'lesson',published:true,editorial:{kind:'evergreen'},quiz:[],minutes:1,xp:0,gradient:'aurora',emoji:'✨',course_id:null}
 const html=renderToStaticMarkup(createElement(EditorScreen,{lesson,kind:'lesson'}))
 assert.doesNotMatch(html.slice(0,html.indexOf('</header>')),/Удалить/)
 assert.match(html,/Снять с публикации/)
 assert.doesNotMatch(html,/Удаление материала|Удалить навсегда/)
})
test('news editor lists NEWS v2 warnings under the fields without blocking save; guides get none',async()=>{
 const {EditorScreen}=await load('AdminEditor')
 const news={id:8,title:'Сервис получил функцию',subtitle:'Коротко',body:'Дата события: 2026-11-12. [Официальный анонс](https://example.org/a).',kind:'lesson',published:false,category:'Инструменты',editorial:{kind:'update',sources:[{title:'Официальный анонс',url:'https://example.org/a'}]},quiz:[],minutes:1,xp:0,gradient:'aurora',emoji:'✨',course_id:null}
 const html=renderToStaticMarkup(createElement(EditorScreen,{lesson:news,kind:'lesson'}))
 assert.match(html,/aria-label="Стандарт новостей"/)
 assert.match(html,/Стандарт новостей · замечаний: \d+/)
 assert.match(html,/ISO-дата «2026-11-12»/);assert.match(html,/Рубрика «Инструменты» вне списка/)
 assert.match(html,/Подсказки не мешают сохранить/)
 for(const category of NEWS_CATEGORIES)assert.ok(html.includes(`>${category}</button>`),category)
 assert.match(html,/Формат новости/);assert.match(html,/Чей кадр на обложке/);assert.match(html,/Тип обложки/)
 assert.ok(html.indexOf('Стандарт новостей')<html.indexOf('Первоисточники и проверка'),'warnings sit right under the text fields')
 const guide=renderToStaticMarkup(createElement(EditorScreen,{lesson:{...news,editorial:{kind:'evergreen'}},kind:'lesson'}))
 assert.doesNotMatch(guide,/Стандарт новостей|Формат новости/)
 assert.match(guide,/>Туториалы<\/button>/)
})
test('legacy operations open on requests instead of an endless list plus payment controls',async()=>{
 const {CoursesAdminScreen}=await load('AdminCourses')
 const html=renderToStaticMarkup(createElement(CoursesAdminScreen))
 assert.match(html,/Управление архивными курсами/);assert.match(html,/Загружаем заявки/)
 assert.doesNotMatch(html,/Вернуть|Новый курс|Поиск покупок/)
})

test('draft filter never hides pagination when loaded page contains only published posts',async()=>{
 const items=[{id:1,title:'Published',published:true,kind:'lesson',editorial:{kind:'evergreen'}}]
 const {AdminScreen}=await load('Admin',{},[items,null,'','',null,12,false,'draft',false,'',0,false])
 const html=renderToStaticMarkup(createElement(AdminScreen,{scope:'blog'}))
 assert.doesNotMatch(html,/Редактировать: Published/)
 assert.match(html,/Сбросить фильтры/);assert.match(html,/Загрузить ещё/)
 assert.match(html,/Показано 0 из 1 загруженных/)
})
test('payment view retains search, refresh and error recovery without course editor clutter',async()=>{
 const {CoursesAdminScreen}=await load('AdminCourses',{},[[],[],'payments',''])
 const html=renderToStaticMarkup(createElement(CoursesAdminScreen))
 assert.match(html,/Поиск покупок/);assert.match(html,/Обновить статусы/)
 assert.doesNotMatch(html,/Новый курс|Новых заявок нет/)
})
test('course request failure has retry instead of endless loading',async()=>{
 const {CoursesAdminScreen}=await load('AdminCourses',{},[null,[],'requests','Offline'])
 const html=renderToStaticMarkup(createElement(CoursesAdminScreen))
 assert.match(html,/role="alert"/);assert.match(html,/Повторить загрузку/)
 assert.doesNotMatch(html,/Загружаем заявки/)
})

test('course editor cannot hard-delete purchases and offers reversible hiding',async()=>{
 const {CourseEditorScreen}=await load('AdminCourses')
 const html=renderToStaticMarkup(createElement(CourseEditorScreen,{course:{id:1,title:'Paid',published:true,price_stars:500,invite_unlock:0,emoji:'🎓',gradient:'aurora'}}))
 assert.doesNotMatch(html,/Удалить курс/)
 assert.match(html,/сохрани его как черновик/)
 assert.match(html,/покупки и выданные доступы сохранятся/)
})

test('course editor translates a Stars price into buyer and payout estimates and explains what counts as a friend',async()=>{
 const {CourseEditorScreen}=await load('AdminCourses')
 const html=renderToStaticMarkup(createElement(CourseEditorScreen,{course:{id:1,title:'Paid',published:true,price_stars:500,invite_unlock:3,emoji:'🎓',gradient:'aurora'}}))
 const estimate=html.match(/data-price-estimate[^>]*>([^<]+)</)?.[1]??''
 assert.match(estimate,/Ориентир на/);assert.match(estimate,/5 890 ₸/);assert.match(estimate,/\$6\.50/)
 assert.match(html,/Репост или лайк проверить нельзя/)
 const free=renderToStaticMarkup(createElement(CourseEditorScreen,{course:{id:1,title:'Free',published:true,price_stars:0,invite_unlock:0,emoji:'🎓',gradient:'aurora'}}))
 assert.doesNotMatch(free,/data-price-estimate|Репост или лайк/)
})
test('admin hub offers manual access as a first-class tool',async()=>{
 const {AdminScreen}=await load('Admin')
 const html=renderToStaticMarkup(createElement(AdminScreen))
 assert.match(html,/Доступы/);assert.match(html,/по логину в Telegram/)
 assert.ok(html.indexOf('Доступы')<html.indexOf('Аналитика'))
})
test('access screen reads logins, lists every course and states what the server will do',async()=>{
 const courses=[{id:1,title:'Основы',published:true,price_stars:250,invite_unlock:3,students:4},{id:2,title:'GameDev',published:false,price_stars:0,invite_unlock:0,students:0}]
 const {AccessAdminScreen}=await load('AdminAccess',{},[courses,2,'',0,'@ivan_p, t.me/Aruzhan_K bad! ivan_p',[1,2],false,null,[]])
 const html=renderToStaticMarkup(createElement(AccessAdminScreen))
 assert.match(html,/aria-label="Логины в Telegram"/)
 assert.match(html,/Распознано: @ivan_p, @Aruzhan_K\./);assert.match(html,/Не похоже на логин: bad!/)
 assert.equal((html.match(/type="checkbox"/g)??[]).length,2)
 assert.match(html,/Основы/);assert.match(html,/или 3 друга/);assert.match(html,/Черновик/);assert.match(html,/без цены/)
 assert.match(html,/Открыть доступ: 2 человека, 2 курса/)
 assert.match(html,/хотя бы раз открыть приложение/);assert.match(html,/Бот пишет ему про каждый открытый курс/)
 assert.match(html,/Заявки на доступ · 2/)
 assert.match(html,/Забрать выданный доступ и посмотреть список людей с доступом: сервер таких операций пока не даёт/)
 assert.doesNotMatch(html,/Результат/)
})
test('access screen keeps the action disabled until both a login and a course are chosen',async()=>{
 const courses=[{id:1,title:'Основы',published:true,price_stars:250,invite_unlock:0,students:4}]
 for(const initial of [[courses,0,'',0,'',[1]],[courses,0,'',0,'@ivan_p',[]]]){
  const {AccessAdminScreen}=await load('AdminAccess',{},[...initial,false,null,[]])
  const html=renderToStaticMarkup(createElement(AccessAdminScreen))
  assert.match(html,/<button[^>]*disabled=""[^>]*>(?:<svg[^>]*>.*?<\/svg>)?Открыть доступ<\/button>/)
 }
})
test('access results report each pair as the server answered and offer a retry only for the unopened',async()=>{
 const courses=[{id:1,title:'Основы',published:true,price_stars:250,invite_unlock:0,students:4},{id:2,title:'Тексты',published:true,price_stars:250,invite_unlock:0,students:1}]
 const results=[{username:'ivan_p',courseId:1,status:'granted',name:'Иван'},{username:'ghost_user',courseId:1,status:'user_not_found'},{username:'ghost_user',courseId:2,status:'skipped'}]
 const {AccessAdminScreen}=await load('AdminAccess',{},[courses,0,'',0,'',[],false,null,results])
 const html=renderToStaticMarkup(createElement(AccessAdminScreen))
 assert.match(html,/Открыто 1 из 3/)
 assert.match(html,/@ivan_p · Иван/);assert.match(html,/Человек не найден/);assert.match(html,/Пропущено: человек не найден/)
 assert.match(html,/Не нашлись: @ghost_user\./);assert.match(html,/Скопировать ссылку на приложение/)
 assert.match(html,/Повторить для неоткрытых: 2/)
 assert.doesNotMatch(html,/Открыто 3 из 3/)
})

test('Academy studio is signed as a separate product and OG courses are read-only',async()=>{
 const {AdminScreen}=await load('Admin')
 state.me={id:1,is_admin:true}
 const pushes=[];state.push=value=>pushes.push(value)
 try{
  const html=renderToStaticMarkup(createElement(AdminScreen))
  assert.doesNotMatch(html,/Материалы курсов/)
  const other=html.slice(html.indexOf('aria-label="Другие продукты"'))
  assert.match(other,/Другие продукты/);assert.match(other,/AI Academy: студия/);assert.match(other,/Курсы OG здесь не меняются/)
  assert.ok(html.indexOf('Курсы OG')<html.indexOf('Другие продукты'))
  const og=html.slice(html.indexOf('data-og-courses'),html.indexOf('</details>',html.indexOf('data-og-courses')))
  assert.equal((og.match(/<li>/g)||[]).length,ogPracticeCourses.length)
  assert.match(og,new RegExp(`${ogPracticeCourses.length} ${plural(ogPracticeCourses.length,['курс','курса','курсов'])} с практикой`))
  assert.match(og,/docs\/playbooks\/edit-og-lesson\.md/);assert.match(og,/content\/ai-practice-2026-10-25/)
  assert.doesNotMatch(og,/<input|<textarea|Сохранить|Удалить/)
  const source=await readFile(new URL('../src/screens/Admin.tsx',import.meta.url),'utf8')
  assert.match(source,/push\(\{type:'academy',path:'\/academy\/admin'\}\)/)
  assert.doesNotMatch(source,/type:'learning',path:'\/courses\/admin'/)
 }finally{delete state.me;state.push=()=>{throw Error('render cannot navigate')}}
})
