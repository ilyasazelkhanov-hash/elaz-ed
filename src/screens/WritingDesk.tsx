import { useMemo, useState } from 'react'
import { Copy, PenLine } from 'lucide-react'
import { briefs, draftAdvice, writingPrompt, type Genre } from '../lib/writing'
import { readingWords } from '../../supabase/functions/_shared/reading-time'
import { copyText } from '../lib/tg'
import { Tap } from '../ui'

export function WritingDesk({genre, title, subtitle = '', body}: {genre: Genre; title: string; subtitle?: string; body: string}) {
 const notes = useMemo(() => draftAdvice(genre, title, subtitle, body), [genre,title,subtitle,body])
 const [copy, setCopy] = useState<{prompt: string; ok: boolean}>()
 const prompt = writingPrompt(genre, title)
 return <details className="writing-desk mt-4 rounded-2xl border border-line bg-card p-3">
  <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold"><PenLine size={17} className="shrink-0 text-violet"/>{briefs[genre]} · {readingWords(body)} сл.<span className="ml-auto text-xs text-violet">{notes.length ? `Советы (${notes.length})` : 'Промпт'}</span></summary>
  {notes.length > 0 && <ul className="mb-3 list-disc space-y-2 pl-5 text-sm leading-relaxed">{notes.map(note => <li key={note}>{note}</li>)}</ul>}
  <p className="selectable break-words whitespace-pre-line text-sm leading-relaxed text-mute">{prompt}</p>
  <Tap className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-violet px-3 text-sm font-semibold text-on-violet" onClick={async () => setCopy({prompt, ok: await copyText(prompt)})}><Copy size={16}/>Скопировать промпт</Tap>
  <p role="status" className="mt-1 text-xs text-mute">{copy?.prompt === prompt && (copy.ok ? 'Промпт скопирован' : 'Выдели и скопируй промпт вручную')}</p>
 </details>
}

export function CourseDesk() {
 const [copyStatus, setCopyStatus] = useState('')
 const [title,setTitle] = useState(''), [body,setBody] = useState('')
 return <details className="mt-3 rounded-2xl border border-line p-3">
  <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Подготовить урок</summary>
  <p className="text-xs leading-relaxed text-mute">Текст остаётся здесь до выхода из редактора. Сохрани его отдельно. Это проверка черновика без публикации.</p>
  <input aria-label="Тема урока" placeholder="Тема урока" className="mt-3 w-full rounded-xl bg-card2 p-3" value={title} onChange={e=>setTitle(e.target.value)}/>
  <textarea aria-label="Черновик урока" placeholder="Вставь текст урока для проверки" rows={6} className="mt-2 w-full rounded-xl bg-card2 p-3" value={body} onChange={e=>{setBody(e.target.value);setCopyStatus('')}}/>
  <WritingDesk genre="lesson" title={title} body={body}/>
  {body && <Tap className="mt-2 min-h-11 text-sm font-semibold text-violet" onClick={async ()=>setCopyStatus(await copyText(body)?'Черновик скопирован':'Выдели текст вручную')}>Скопировать черновик</Tap>}
  <p role="status" className="text-xs text-mute">{copyStatus}</p>
 </details>
}
