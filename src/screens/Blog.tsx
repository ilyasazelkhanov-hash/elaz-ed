import { useRef } from 'react'
import { Search, X } from 'lucide-react'
import { useStore } from '../store'
import { Tap } from '../ui'
import { Feed } from './home/Feed'
import { useBlogView } from './home/blog-view'
import './home/free-first.css'

export function Blog() {
  const feed = useStore(s => s.feed)
  const scroller = useRef<HTMLElement>(null)
  const searching = useBlogView(s => s.searching || !!s.query)
  const toggleSearch = () => {
    if (searching) { useBlogView.getState().set({ searching: false, query: '' }); return }
    useBlogView.getState().set({ searching: true })
    // Only an explicit tap opens the keyboard; a query from a shortcut does not.
    requestAnimationFrame(() => document.getElementById('news-search')?.focus())
  }
  return <main ref={scroller} className="studio-blog scroll h-full px-5" data-tab-scroll style={{ paddingTop: 'calc(var(--top) + 23px)', paddingBottom: 'calc(32px + var(--bottom))' }}>
    <div className="mb-3 flex items-center justify-between gap-3">
      <h1 className="reader-section-title">Новости</h1>
      <Tap onClick={toggleSearch} aria-label={searching ? 'Закрыть поиск' : 'Поиск по новостям'} aria-expanded={searching} className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line bg-card text-ink">{searching ? <X size={19}/> : <Search size={19}/>}</Tap>
    </div>
    <Feed lessons={feed} scroller={scroller}/>
  </main>
}
