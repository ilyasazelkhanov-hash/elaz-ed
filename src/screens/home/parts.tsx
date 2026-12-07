import { plainDashes } from '../../lib/plain-dashes'
import { GRADIENTS, iconFor } from '../../lib/game'
import type { Card } from '../../lib/types'
import { useStore } from '../../store'
import { Emoji, Pattern, Tap } from '../../ui'

export function StoryBubble({ card, index }: { card: Card; index: number }) {
  const seen = useStore((s) => s.seen.includes(card.id) || card.completed)
  const push = useStore((s) => s.push)
  const g = GRADIENTS[card.gradient] ?? GRADIENTS.aurora
  return (
    <Tap
      onClick={() => push({ type: 'stories', id: card.id })}
      className="w-[70px] shrink-0"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.05 * index }}
    >
      <div className={seen ? 'rounded-full p-[2.5px]' : 'relative rounded-full p-[2.5px]'} style={{ background: seen ? 'var(--track-strong)' : g.css }}>
        <div className="rounded-full bg-bg p-[2.5px]">
          <div className={`relative grid h-[60px] w-[60px] place-items-center overflow-hidden rounded-full ${seen ? 'opacity-60 saturate-50' : ''}`} style={{ background: g.css }}>
            <Pattern name={card.gradient} full />
            <Emoji char={iconFor(card)} size={36} animated={!seen} className="relative drop-shadow-[0_3px_4px_rgb(0_0_0/0.25)]" />
          </div>
        </div>
      </div>
      <p className={`mt-1.5 line-clamp-2 text-center text-[11px] font-medium leading-tight ${seen ? 'text-faint' : 'text-ink'}`}>{plainDashes(card.title)}</p>
    </Tap>
  )
}
