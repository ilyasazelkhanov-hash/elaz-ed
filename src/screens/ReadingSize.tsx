import { useSyncExternalStore } from 'react'
import { Tap } from '../ui'

const key = 'og:reading-size'
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
 listeners.add(listener)
 return () => { listeners.delete(listener) }
}
let large = false
try { large = localStorage.getItem(key) === 'large' } catch { /* Use the session preference. */ }

export function useLargeText() {
 return useSyncExternalStore(subscribe, () => large)
}

export function ReadingSize() {
 const enabled = useLargeText()
 function toggle() {
  large = !large
  try { localStorage.setItem(key, large ? 'large' : 'regular') } catch { /* Storage is optional. */ }
  listeners.forEach(listener => listener())
 }
 return <Tap className="reading-size" aria-pressed={enabled} aria-label="Крупный текст" onClick={toggle}>Аа</Tap>
}
