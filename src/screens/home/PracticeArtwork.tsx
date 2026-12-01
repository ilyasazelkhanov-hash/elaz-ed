import {courseCoverUrl} from '../../lib/og-course-cover'
import './practice.css'

export function PracticeArtwork({courseKey, compact = false}: {courseKey: string; compact?: boolean}) {
 return <img
  className={compact ? 'og-practice-art is-compact' : 'og-practice-art'}
  data-practice-artwork={courseKey}
  src={courseCoverUrl(courseKey)}
  width={768} height={512}
  loading={compact ? 'lazy' : 'eager'} decoding="async" alt=""
 />
}
