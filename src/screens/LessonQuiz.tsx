import { Check, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { api, errorText } from '../lib/api'
import { GRADIENTS } from '../lib/game'
import { sfx } from '../lib/sfx'
import { haptic } from '../lib/tg'
import type { LessonQuizAttempt, QuizQuestion } from '../lib/types'
import { useStore } from '../store'
import { Emoji, Tap } from '../ui'

export function Quiz({ lessonId, topic, onReviewLesson, quiz: initialQuiz, practice, onDone }: { lessonId: number; topic: string; onReviewLesson: () => void; quiz: QuizQuestion[]; practice: boolean; onDone: (attempt: LessonQuizAttempt) => void }) {
  const [step, setStep] = useState(0)
  const [attempt, setAttempt] = useState<LessonQuizAttempt | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const sending = useRef(false)
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone
  const [pop, setPop] = useState<{ id: number; text: string } | null>(null)
  const [shake, setShake] = useState(0)
  const reveal = useRef<HTMLDivElement>(null)
  const quiz = attempt?.questions ?? initialQuiz
  const answers = attempt?.answers ?? []
  const combo = attempt?.combo ?? 0
  const points = attempt?.bonus ?? 0
  const done = step >= quiz.length
  const q = quiz[Math.min(step, quiz.length - 1)]
  const picked = answers[step]
  const feedback = attempt?.feedback[step]
  const answered = !!feedback
  const score = attempt?.score ?? 0

  useEffect(() => {
    let alive = true
    setLoading(true)
    setFailed(false)
    api.quizStart(lessonId).then(value => {
      if (!alive) return
      setAttempt(value)
      setStep(value.done ? value.questions.length : Math.max(0, value.answers.length - 1))
      if (value.done) onDoneRef.current(value)
    }).catch(error => {
      useStore.getState().guard(error)
      if (alive) setFailed(true)
    }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [lessonId, reload])

  const pick = async (i: number) => {
    if (!attempt || answered || sending.current) return
    sending.current = true
    setSubmitting(true)
    try {
      const result = await api.quizAnswer(attempt.attemptId, step, i)
      setAttempt({ ...attempt, answers: [...attempt.answers, result.answer], feedback: [...attempt.feedback, result], done: result.done, score: result.score, bonus: result.bonus, combo: result.combo })
      if (result.correct) {
        setPop({ id: Date.now(), text: `+${result.gained}` })
        haptic.success()
        sfx.good(result.combo)
      } else {
        setShake((s) => s + 1)
        haptic.error()
        sfx.bad()
      }
    } catch (error) {
      useStore.getState().guard(error)
      useStore.getState().toast(errorText(error))
      // A response can be lost after the server committed. Resume before another pick.
      setReload(value => value + 1)
    } finally {
      sending.current = false
      setSubmitting(false)
    }
  }

  const next = () => {
    const last = step === quiz.length - 1
    setStep(step + 1)
    if (last && attempt?.done) onDone(attempt)
  }

  if (loading || failed || !attempt) return (
    <div className="rounded-[26px] border border-line bg-card p-5 text-center" role="status">
      <p className="text-[14px] text-mute">{loading ? 'Загружаем квиз…' : 'Не получилось загрузить квиз'}</p>
      {!loading && <Tap onClick={() => setReload(value => value + 1)} className="mt-3 rounded-xl bg-violet/15 px-4 py-2 text-[14px]">Повторить</Tap>}
    </div>
  )

  return (
    <div data-navigation-busy={submitting || undefined} className="rounded-[26px] border border-line bg-card p-4">
      <div className="flex items-center gap-2.5">
        <Emoji char="🕹️" size={22} />
        <p className="font-display text-[15px] font-semibold">Квиз</p>
        {(attempt.practice || practice) && <span className="rounded-full bg-veil/8 px-2 py-0.5 text-[11px] font-semibold text-mute">тренировка</span>}
        <div className="ml-auto flex items-center gap-2">
          <AnimatePresence>
            {combo >= 2 && !done && (
              <motion.span
                key={combo}
                initial={{ scale: 0.4, rotate: -10, opacity: 0 }}
                animate={{ scale: 1, rotate: 0, opacity: 1 }}
                exit={{ scale: 0.6, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 520, damping: 14 }}
                className="rounded-full px-2.5 py-1 font-display text-[11px] font-bold text-[#2a1020]"
                style={{ background: GRADIENTS.candy.css }}
              >
                серия ×{combo}
              </motion.span>
            )}
          </AnimatePresence>
          <span className="relative font-display text-[13px] font-semibold text-mint">
            +{points}
            <AnimatePresence>
              {pop && (
                <motion.span
                  key={pop.id}
                  initial={{ opacity: 1, y: 0, scale: 1 }}
                  animate={{ opacity: 0, y: -34, scale: 1.5 }}
                  transition={{ duration: 0.8, ease: 'easeOut' }}
                  onAnimationComplete={() => setPop(null)}
                  className="pointer-events-none absolute -top-1 right-0"
                >
                  {pop.text}
                </motion.span>
              )}
            </AnimatePresence>
          </span>
        </div>
      </div>

      <p role="status" className="mt-3 text-xs text-mute">{submitting ? 'Сохраняем ответ…' : answers.length ? 'Ответы сохранены. При возвращении продолжим эту попытку.' : 'Ответы сохраняются после выбора.'}</p>
      <div className="mt-3.5 flex gap-1.5">
        {quiz.map((_, i) => {
          const a = answers[i]
          const color = a === undefined ? 'var(--track)' : attempt.feedback[i]?.correct ? 'var(--color-mint)' : 'var(--color-rose)'
          return <motion.div key={i} animate={{ scaleY: i === step ? 1.6 : 1 }} className="h-1.5 flex-1 rounded-full transition-colors duration-300" style={{ background: color }} />
        })}
      </div>

      <AnimatePresence mode="wait">
        {done ? (
          <motion.div key="done" initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} className="py-6 text-center">
            <Emoji char={score === quiz.length ? '🏆' : score > 0 ? '👏' : '🫠'} size={64} animated className="mx-auto" />
            <p className="mt-3 font-display text-[19px] font-semibold">
              {score} из {quiz.length}
            </p>
            <p className="mt-1 text-[14px] text-mute">
              {attempt.practice || practice ? 'Тренировка без XP - урок уже засчитан.' : score === quiz.length ? `Чисто. Бонус +${points} XP` : score > 0 ? `Бонус +${points} XP` : 'Бывает. XP за урок всё равно твои.'}
            </p>
            {attempt.done && <section className="mt-5 space-y-3 text-left" aria-label="Разбор квиза"><h3 className="font-semibold">{attempt.feedback.some(item => !item.correct) ? 'Разбор ошибок' : 'Все ответы верны'}</h3><p className="text-sm text-mute">Тема урока: {topic}</p>{attempt.feedback.filter(item => !item.correct).map(item => { const question = quiz[item.index]; return question ? <article key={item.index} className="rounded-xl border border-line p-3"><h4 className="text-sm font-semibold">{question.q}</h4><p className="mt-2 text-sm">Твой ответ: {question.options[item.answer]}</p><p className="mt-1 text-sm">Верный ответ: {question.options[item.correctIndex]}</p><p className="mt-2 text-sm text-mute">{item.explain || 'Пояснение к этому вопросу пока не добавлено. Повтори материал урока.'}</p></article> : null })}<Tap className="min-h-11 text-sm font-semibold text-violet" onClick={onReviewLesson}>Вернуться к материалу урока ↑</Tap></section>}
          </motion.div>
        ) : (
          <motion.div
            key={step}
            initial={{ opacity: 0, x: 26 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -26 }}
            transition={{ duration: 0.2 }}
            className="mt-5"
          >
            <p className="text-[12px] font-semibold uppercase tracking-wider text-faint">
              Вопрос {step + 1} из {quiz.length}
            </p>
            <p className="selectable mt-1.5 text-[17px] font-semibold leading-snug">{q.q}</p>
            <motion.div key={shake} animate={shake ? { x: [0, -9, 9, -6, 6, 0] } : {}} transition={{ duration: 0.36 }} className="mt-4 space-y-2">
              {q.options.map((opt, i) => {
                const right = answered && i === feedback.correctIndex
                const wrong = answered && i === picked && i !== feedback.correctIndex
                return (
                  <Tap
                    key={i}
                    feedback="none"
                    onClick={() => pick(i)}
                    disabled={answered || submitting}
                    className={`flex w-full items-center gap-3 rounded-[18px] border p-3.5 text-left text-[15px] font-medium transition-colors ${
                      right ? 'border-mint/50 bg-mint/12 text-ink' : wrong ? 'border-rose/50 bg-rose/12 text-ink' : answered ? 'border-line bg-card2/50 text-faint' : 'border-line bg-card2 text-ink'
                    }`}
                  >
                    <span
                      className={`grid h-7 w-7 shrink-0 place-items-center rounded-full font-display text-[11px] font-bold ${
                        right ? 'bg-mint text-on-mint' : wrong ? 'bg-rose text-on-rose' : 'bg-veil/8 text-mute'
                      }`}
                    >
                      {right ? <Check size={14} strokeWidth={3.5} /> : wrong ? <X size={14} strokeWidth={3.5} /> : 'АБВГ'[i]}
                    </span>
                    <span className="flex-1">{opt}</span>
                  </Tap>
                )
              })}
            </motion.div>
            {submitting && <p role="status" className="mt-3 text-[13px] text-mute">Сохраняем ответ…</p>}

            <AnimatePresence>
              {answered && (
                <motion.div
                  ref={reveal}
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  // Пояснение и кнопка «Дальше» вырастают под вариантами — когда доросли, подкручиваем, чтобы их не закрыла нижняя панель.
                  onAnimationComplete={() => reveal.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })}
                  className="scroll-mb-36 overflow-hidden"
                >
                  {feedback?.explain && <p className="mt-3.5 rounded-[16px] bg-veil/5 p-3.5 text-[14px] leading-snug text-mute">{feedback.explain}</p>}
                  <Tap onClick={next} className="mt-3.5 h-12 w-full rounded-[18px] bg-inverse font-display text-[13.5px] font-semibold text-on-inverse">
                    {step === quiz.length - 1 ? 'Готово' : 'Дальше'}
                  </Tap>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
