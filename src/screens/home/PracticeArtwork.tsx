import {courseCoverUrl} from '../../lib/og-course-cover'
import './practice.css'

/** `size`: catalog cards scale with the viewport. The program header stays compact to keep the price in view. */
export function PracticeArtwork({courseKey, compact = false, size}: {courseKey: string; compact?: boolean; size?: 'card' | 'program'}) {
 return <img
  className={'og-practice-art' + (compact ? ' is-compact' : '') + (size ? ` is-${size}` : '')}
  data-practice-artwork={courseKey}
  src={courseCoverUrl(courseKey)}
  width={768} height={512}
  loading={compact ? 'lazy' : 'eager'} decoding="async" alt=""
 />
}
