import { ReadingSize, useLargeText } from './ReadingSize'
import { ArrowLeft, BookOpen } from 'lucide-react'
import { useEffect,useRef } from 'react'
import { coursesPath,coursesUrl } from '../lib/learning-entry'
import { useStore } from '../store'
import { backWithinApp, entryOverHome } from '../lib/app-navigation'
import { Tap } from '../ui'
import { OGPractice } from './home/OGPractice'
import { FreeStart } from './home/FreeStart'
import './courses/course-window.css'

// Вкладка и окно курсов OG. AI Academy открывается своим окном (src/screens/Academy.tsx) и сюда не грузится.
export function MainCoursesTab(){
 const push=useStore(s=>s.push)
 return <main className="og-courses-tab scroll h-full px-5" data-tab-scroll style={{paddingTop:'calc(var(--top) + 20px)',paddingBottom:'calc(32px + var(--bottom))'}}><OGPractice path="/og-practice" go={path=>push({type:'learning',path})}/></main>
}
export function CoursesScreen({path,source}:{path?:string;source?:'post'}){return <CourseWindow initialPath={path} source={source}/>}
function CourseWindow({initialPath,source}:{initialPath?:string;source?:'post'}){
 const large = useLargeText()
 const path=coursesPath(initialPath||'/og-practice')||'/og-practice'
 const scroller=useRef<HTMLElement>(null)
 const parts=path.split('/').filter(Boolean),area=parts[0]
 function go(next:string){if(next===path)return;useStore.setState(s=>({stack:s.stack.map((o,i)=>i===s.stack.length-1&&o.type==='learning'?{...o,path:coursesUrl(next)}:o)}))}
 function back(){backWithinApp(()=>{
  const parent=area==='start'?(parts[1]?'/start':null):area==='og-practice'?(parts[2]?`/og-practice/${parts[1]}`:parts[1]?'/og-practice':null):null
  // Экран из ссылки открыт поверх главной: «Назад» сразу ведёт на главную, как если бы его открыли с неё.
  if(entryOverHome(useStore.getState()))useStore.getState().pop()
  else if(parent)go(parent)
  else useStore.getState().pop()
 })}
 useEffect(()=>{const listener=()=>back();window.addEventListener('og:courses-back',listener);return()=>window.removeEventListener('og:courses-back',listener)})
 useEffect(()=>{scroller.current?.scrollTo({top:0});scroller.current?.focus({preventScroll:true})},[path])
 const title=area==='start'?'Бесплатный старт':'Курсы с практикой'
 // «Моё обучение» в OG одно: практика курсов OG, как в профиле.
 return <section data-large={large} className="og-course-screen absolute inset-0 z-30 flex flex-col bg-bg" aria-label="Курсы OG CRE8R">
  <header className="flex shrink-0 items-center gap-3 border-b border-line px-5 pb-3" style={{paddingTop:'calc(var(--top) + 12px)'}}><Tap onClick={back} aria-label="Назад" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-card"><ArrowLeft size={21}/></Tap><p className="flex-1 font-display text-base font-semibold">{title}</p>{area==='og-practice' && parts[2] && <ReadingSize/>}{area==='start'&&<Tap onClick={()=>go('/og-practice')} aria-label="Моё обучение" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-card"><BookOpen size={20}/></Tap>}</header>
  <main ref={scroller} tabIndex={-1} key={path} className="scroll min-h-0 flex-1 px-5 py-5" style={{paddingBottom:'calc(32px + var(--bottom))'}}>
   {area==='start'?<FreeStart path={path} go={go}/>:<OGPractice path={area==='og-practice'?path:'/og-practice'} go={go} source={source}/>}
  </main>
 </section>
}
