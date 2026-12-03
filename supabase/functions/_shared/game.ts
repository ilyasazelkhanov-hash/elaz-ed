/**
 * Game formulas shared by the interface (src/lib/game.ts re-exports them) and the Edge API.
 * XP itself is awarded only in PostgreSQL: claim_daily and answer_lesson_quiz hold the two reward
 * formulas in SQL. tests/game-formulas.test.mjs keeps this file and those migrations in step.
 */
export const LEVELS = [
  { xp: 0, title: 'Новичок', emoji: '🐣' },
  { xp: 100, title: 'Искатель', emoji: '🧭' },
  { xp: 250, title: 'Вайбкодер', emoji: '⚡' },
  { xp: 500, title: 'Промптер', emoji: '🧠' },
  { xp: 900, title: 'Билдер', emoji: '🛠️' },
  { xp: 1500, title: 'Архитектор', emoji: '🚀' },
  { xp: 2500, title: 'Нейромаг', emoji: '🔮' },
  { xp: 4000, title: 'Легенда', emoji: '👑' },
]

export function levelOf(xp: number) {
  let i = 0
  while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1].xp) i++
  const cur = LEVELS[i]
  const next = LEVELS[i + 1] ?? null
  return {
    index: i + 1,
    title: cur.title,
    emoji: cur.emoji,
    next,
    left: next ? next.xp - xp : 0,
    progress: next ? (xp - cur.xp) / (next.xp - cur.xp) : 1,
  }
}

/** Points for a correct answer: an unbroken run raises the reward from 10 to 20. Same as answer_lesson_quiz. */
export const comboPoints = (combo: number) => 10 + 5 * Math.min(Math.max(combo, 1) - 1, 2)

/** Daily bonus for a given streak. Same as claim_daily. */
export const dailyReward = (streak: number) => 10 + Math.min(Math.max(streak, 1), 7) * 5
