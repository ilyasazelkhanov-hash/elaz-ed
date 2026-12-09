import { haptic } from '../../lib/tg'
import { sfx } from '../../lib/sfx'
import { sparksEnabled } from '../../lib/practice-sparks'
import { burst, celebrate } from '../../ui'

/**
 * Feedback for the learner's own action in a formative exercise. Nothing here runs on a timer.
 * Sound follows the existing app setting; `burst` and `celebrate` skip confetti for reduced motion.
 * A mistake gets a soft tap and no buzzer: retrying is part of the exercise.
 */
export function answerEffect(correct: boolean, combo: number) {
  // Without the sparks layer the check button keeps its plain tap, as before.
  if (!sparksEnabled()) { haptic.tap(); return }
  if (correct) { haptic.success(); sfx.good(Math.max(1, combo)) }
  else haptic.soft()
}
/** Every task of one exercise set is answered. */
export function finishEffect(origin?: Element | null) {
  if (!sparksEnabled()) return
  sfx.win()
  burst(origin)
}
/** The learner marked the whole free guide as tried. */
export function guideDoneEffect() {
  if (!sparksEnabled()) { haptic.tap(); return }
  haptic.success()
  sfx.win()
  celebrate()
}

/** After an answer is checked the next action must be on screen, above the bottom navigation. */
export function revealGuideNav(origin?: Element | null) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    let scope: Element | null | undefined = origin
    while (scope && !scope.querySelector('[data-guide-nav]')) scope = scope.parentElement
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    scope?.querySelector('[data-guide-nav]')?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'instant' : 'smooth' })
  }))
}
