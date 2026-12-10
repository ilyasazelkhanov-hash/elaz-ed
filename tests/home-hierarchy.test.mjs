import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {transformWithOxc} from 'vite'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {lessonsWord, plural} from '../src/lib/game.ts'
import {activeStories} from '../src/lib/highlights.ts'

let nonce=0
async function load(file, mocks){
 const url=new URL(`../src/${file}`,import.meta.url)
 let code=(await transformWithOxc(await readFile(url,'utf8'),url.pathname,{lang:'tsx',jsx:{runtime:'automatic'}})).code
 code=code.replace(/import \{([^}]+)\} from ["'](\.\.?\/[^"']+)["'];?/g,(_,names)=>`const {${names}}=globalThis.__homeHierarchy;`)
 code=code.replace(/import ["'][^"']+\.css["'];?/g,'')
 for(const name of ['react','react/jsx-runtime','motion/react','lucide-react'])code=code.replaceAll(`from "${name}"`,`from ${JSON.stringify(import.meta.resolve(name))}`)
 globalThis.__homeHierarchy=mocks
 return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}#${++nonce}`)
}
const button=({children,feedback,onClick,...props})=>createElement('button',props,children)

test('home places one server XP target beside avatar and daily state replaces itself, without redundant greetings',async()=>{
 const story={id:1,kind:'story',published:true,course_id:null,category:'Практика'}
 const state={me:{id:1,name:'Ильяс',xp:1234,streak:0,daily_claimed:false},feed:[story,{...story,id:2,published:false},{...story,id:3,course_id:4}],setTab(){}}
 let saved=[]
 const {Home}=await load('screens/Home.tsx',{
  activeStories,useStore:selector=>selector(state),useSavedPosts:()=>saved,useFollowedTopics:()=>[],knowledgeTopics:[],
  Avatar:()=>createElement('span',{'data-avatar':true}),Odometer:({value})=>value,Tap:button,
  Companion:()=>createElement('span',{'data-companion':true}),DailyCard:()=>createElement('span',null,'REWARD_AVAILABLE'),StreakCard:()=>createElement('span',null,'REWARD_CLAIMED'),
  HomeAssembly:()=>null,isDemo:true,LearningNext:()=>createElement('span',{'data-learning-next':true}),AdventBanner:()=>null,MainCourses:()=>null,Feed:()=>null,StoryBubble:({card})=>createElement('span',{'data-story-id':card.id}),openBlogLibrary(){},openBlogArchive(){},
 })
 let html=renderToStaticMarkup(createElement(Home))
 assert.equal((html.match(/id="xp-pill"/g)||[]).length,1)
 const header=html.slice(html.indexOf('<header'),html.indexOf('</header>'))
 assert.match(header,/1234/);assert.match(header,/id="xp-pill"/);assert.match(header,/data-avatar/)
 assert.match(header,/Профиль, 1234 XP/)
 assert.match(html,/REWARD_AVAILABLE/);assert.doesNotMatch(html,/REWARD_CLAIMED|Рад видеть|Маленький бонус|Мой прогресс|Отложить на потом/)
 assert.match(html,/<details[^>]+aria-label="Темы публикаций"/)
 assert.doesNotMatch(html,/<details[^>]+open/)
 assert.match(html,/id="daily-check-in" tabindex="-1"/)
 assert.match(html,/Демо · прогресс на этом устройстве/)
 assert.ok(html.indexOf('data-learning-next') < html.indexOf('data-companion'))
 assert.match(html,/data-story-id="1"/);assert.doesNotMatch(html,/data-story-id="[23]"/)
 state.me.daily_claimed=true;state.me.xp=1244;saved=[3]
 html=renderToStaticMarkup(createElement(Home))
 assert.match(html,/REWARD_CLAIMED/);assert.doesNotMatch(html,/REWARD_AVAILABLE/)
 assert.match(html,/1244/);assert.match(html,/Сохранённые · 1/)
})

test('confirmed daily card shows inline weekly progress, never grants a second reward',async()=>{
 const state={me:{streak:7,best_streak:12,freezes:2}}
 const useStore=selector=>selector(state);useStore.setState=()=>{}
 const {StreakCard}=await load('screens/home/Daily.tsx',{
  useStore,dailyReward:n=>n*10,days:n=>`${n} дней`,Tap:button,
  api:{daily(){throw Error('render cannot claim')}},errorText:String,sfx:{},streakCard(){},haptic:{},Emoji:()=>null,burst(){},flyPoints(){},Pattern:()=>null,GRADIENTS:{},
 })
 const html=renderToStaticMarkup(createElement(StreakCard))
 assert.match(html,/Отметка за сегодня получена/);assert.match(html,/Серия 7 дней · завтра \+80 XP/)
 assert.doesNotMatch(html,/<details|Серия и заморозки|Забрать бонус дня/)
 assert.match(html,/role="meter"/);assert.match(html,/aria-valuenow="7"/);assert.match(html,/aria-valuetext="7 из 7 дней"/)
 assert.match(html,/Запас заморозок полон/);assert.match(html,/Поделиться стриком/)
 state.me={streak:1,best_streak:2,freezes:0}
 const first=renderToStaticMarkup(createElement(StreakCard))
 assert.match(first,/aria-valuenow="1"/);assert.match(first,/6 дней до заморозки/)
 assert.match(first,/Заморозок в запасе: 0/)
})

test('profile retains XP and member card instead of duplicating a new home progress panel',async()=>{
 const source=await readFile(new URL('../src/screens/Profile.tsx',import.meta.url),'utf8')
 assert.match(source,/<HoloCard me={me}/)
 assert.match(source,/me\.xp.*<Counter value={me\.xp}/)
 assert.match(source,/стрик · рекорд \$?\{me.best_streak\}/)
})

test('advent banner uses original compact layout with honest local season label',async()=>{
 const {AdventBanner}=await load('screens/advent/Banner.tsx',{
  useStore:selector=>selector({push(){}}),Tap:button,dayMonth:()=> '14 ноября',plural:(n,forms)=>forms[0],
  ADVENT_START:'2026-11-14',seasonDates:()=>['2026-11-14'],useSeasonToday:()=> '2026-11-14',
  themeOf:()=>({hero:'black',ink:'white',chip:'gray',id:'newyear'}),ThemeScene:()=>null,
 })
 const html=renderToStaticMarkup(createElement(AdventBanner))
 assert.match(html,/Новогодний AI-адвент/);assert.match(html,/Практика дня 1/)
 assert.doesNotMatch(html,/ждёт тебя|открыта|XP|билетов|Сведения о календаре/)
 assert.match(html,/min-h-\[88px\]/)
})

test('home courses combine the offer without hiding paid status',async()=>{
 const {MainCourses}=await load('screens/home/AcademyCourses.tsx',{
  useStore:selector=>selector({push(){},courses:[]}),Tap:button,isDemo:false,lessonsWord,plural,visiblePracticeCourses:()=>[{lessons:[{},{}]},{lessons:[{}]}],
 })
 const html=renderToStaticMarkup(createElement(MainCourses))
 assert.match(html,/2 платные программы · 3 урока/)
 assert.match(html,/Посмотреть программы/);assert.doesNotMatch(html,/Направления курсов|Хочешь освоить/)
})

test('home omits the retired focus and weekly goal blocks while Profile keeps its learning goal', async () => {
 const home = await readFile(new URL('../src/screens/Home.tsx', import.meta.url), 'utf8')
 const profile = await readFile(new URL('../src/screens/Profile.tsx', import.meta.url), 'utf8')
 const parts = await readFile(new URL('../src/screens/home/parts.tsx', import.meta.url), 'utf8')
 assert.doesNotMatch(home, /HeroCarousel|WeeklyGoal|KnowledgeHub|SeasonBanner/)
 assert.doesNotMatch(parts, /export function (SectionTitle|CourseCard)/)
 assert.match(profile, /<LearningGoalCard\b/)
})

test('the stories row wraps full captions and the demo news introduction describes available actions', async () => {
 const parts = await readFile(new URL('../src/screens/home/parts.tsx', import.meta.url), 'utf8')
 assert.match(parts, /break-words[^"]+text-center/)
 assert.doesNotMatch(parts, /line-clamp/)
 const seed = JSON.parse(await readFile(new URL('../src/lib/seed.json', import.meta.url), 'utf8'))
 const intro = seed.find(card => card.title === 'Как тут всё устроено')
 assert.equal(intro.pinned, true)
 assert.deepEqual(intro.quiz, [])
 assert.doesNotMatch(intro.body + intro.subtitle, /квиз|XP/i)
 assert.match(intro.body, /Сохранённые|бесплатного разбора/)
})
