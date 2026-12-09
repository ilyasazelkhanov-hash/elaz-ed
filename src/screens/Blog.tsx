import { useRef } from 'react'
import { useStore } from '../store'
import { Feed } from './home/Feed'
import './home/free-first.css'

export function Blog() {
  const feed = useStore(s => s.feed)
  const scroller = useRef<HTMLElement>(null)
  return <main ref={scroller} className="scroll h-full px-5" data-tab-scroll style={{ paddingTop: 'calc(var(--top) + 23px)', paddingBottom: 'calc(32px + var(--bottom))' }}>
    <h1 className="reader-section-title mb-3">Новости</h1>
    <Feed lessons={feed} scroller={scroller}/>
  </main>
}
