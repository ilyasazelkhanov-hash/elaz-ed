import {courseCoverUrl} from '../../lib/og-course-cover'
import './practice.css'

/** `size`: a catalog card keeps the cover at 120 px, a program header at 140 px, so the price fits the first screen. */
export function PracticeArtwork({courseKey, compact = false, size}: {courseKey: string; compact?: boolean; size?: 'card' | 'program'}) {
 return <img
  className={'og-practice-art' + (compact ? ' is-compact' : '') + (size ? ` is-${size}` : '')}
  data-practice-artwork={courseKey}
  src={courseCoverUrl(courseKey)}
  width={768} height={512}
  loading={compact ? 'lazy' : 'eager'} decoding="async" alt=""
 />
}
