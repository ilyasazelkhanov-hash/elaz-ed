import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, ZoomIn } from 'lucide-react'

/**
 * A titled image (`![что на кадре](url "Кадр: Google")`) is a figure with its caption; the zoom hint moves
 * onto the picture. Images without a title keep the former hint line under them.
 */
export function MarkdownImage({ src, alt = '', title }: { src?: string; alt?: string; title?: string }) {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (open) dialog.current?.showModal() }, [open])
  if (!src) return null
  const caption = title?.trim()
  const zoom = <button type="button" className={caption ? 'learning-image learning-image-figure' : 'learning-image'} aria-label={`Увеличить изображение: ${alt || caption || ''}`.trim()} onClick={() => setOpen(true)}>
    <img src={src} alt={alt} loading="lazy" />
    {caption ? <span className="learning-image-zoom" aria-hidden="true"><ZoomIn size={16} /></span> : <span><ZoomIn size={14} /> Нажми, чтобы увеличить</span>}
  </button>
  return <>
    {caption ? <figure className="learning-figure">{zoom}<figcaption>{caption}</figcaption></figure> : zoom}
    {open && createPortal(<dialog ref={dialog} className="learning-image-dialog" aria-label={alt || caption || 'Увеличенное изображение'} onClose={() => setOpen(false)} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}>
      <button type="button" className="learning-image-close" aria-label="Закрыть изображение" onClick={() => dialog.current?.close()}><X size={22} /></button>
      <div className="learning-image-full"><img src={src} alt={alt} /></div>
      {(alt || caption) && <p>{[alt, caption].filter(Boolean).join('. ')}</p>}
    </dialog>, document.body)}
  </>
}
