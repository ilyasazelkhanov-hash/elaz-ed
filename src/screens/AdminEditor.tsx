import { WritingDesk } from './WritingDesk'
import { CoverImage } from '../CoverImage'
import { Eye, Megaphone, Plus, X } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, errorText } from '../lib/api'
import { GRADIENT_NAMES, GRADIENTS, readMinutes, slidesOf } from '../lib/game'
import { editorialReviewLabel, newsFieldsMatch, normalizeEditorial, outdatedNoticeMatches } from '../lib/editorial'
import { newsCategories } from '../lib/news-categories'
import { NEWS_CATEGORIES, newsFormatIssues } from '../../supabase/functions/_shared/news-format'
import { confirmDialog, haptic } from '../lib/tg'
import type { AdminCourse, EditorialMetadata, GradientName, Kind, Lesson, LessonDraft, QuizQuestion } from '../lib/types'
import { useStore } from '../store'
import { EmojiTile, Spinner, Tap } from '../ui'
import { Header, sheet } from './Admin'

// Редактор урока и сторис. Грузится отдельно от списка: открывают его реже.

const field = 'w-full rounded-[16px] border border-line bg-card px-4 py-3.5 text-[16px] text-ink outline-none placeholder:text-faint focus:border-violet/60'

function Label({ children, hint }: { children: string; hint?: string }) {
  return (
    <p className="mb-2 mt-5 flex items-baseline gap-2 text-[13px] font-semibold text-mute">
      {children}
      {hint && <span className="font-normal text-faint">{hint}</span>}
    </p>
  )
}

function blank(kind: Kind): LessonDraft {
  return {
    kind,
    title: '',
    subtitle: '',
    category: kind === 'story' ? 'Новости' : 'Блог',
    emoji: kind === 'story' ? '📣' : '✨',
    gradient: 'aurora',
    cover_url: null,
    body: '',
    video_url: null,
    copy_text: null,
    quiz: [],
    minutes: 3,
    xp: kind === 'story' ? 5 : 0,
    pinned: false,
    published: false,
    course_id: null,
    position: 0,
    free_preview: false,
    editorial: kind === 'lesson' ? { kind: 'evergreen' } : null,
  }
}

// Labels for NEWS v2 warnings: the author sees which field to fix.
const ISSUE_FIELDS: Record<string, string> = {
  title: 'Заголовок',
  subtitle: 'Подзаголовок',
  body: 'Текст',
  category: 'Категория',
  'editorial.cover_credit': 'Чей кадр',
  'editorial.cover_kind': 'Тип обложки',
  'editorial.sources': 'Первоисточники',
  'editorial.practice.cta': 'Практика',
}

const COVER_KINDS = [
  ['official_hero', 'Главный кадр анонса'],
  ['official_screenshot', 'Скриншот интерфейса'],
  ['demo_frame', 'Кадр из демо-видео'],
  ['product_photo', 'Фото продукта'],
  ['brand_template', 'Фирменная обложка OG (только старые новости)'],
] as const

const TOOLS: { label: string; wrap: [string, string] }[] = [
  { label: 'Заголовок', wrap: ['\n## ', '\n'] },
  { label: 'Жирный', wrap: ['**', '**'] },
  { label: 'Список', wrap: ['\n- ', ''] },
  { label: 'Цитата', wrap: ['\n> ', ''] },
  { label: 'Код', wrap: ['\n```\n', '\n```\n'] },
]

export function EditorScreen({ lesson, kind }: { lesson: Lesson | null; kind: Kind }) {
  const { push, toast, guard, boot } = useStore.getState()
  const feed = useStore((s) => s.feed)
  const categories = useMemo(() => {
    const labels = feed.filter((c) => c.kind === 'lesson' && (lesson?.course_id ? c.course_id != null : c.course_id == null)).map((c) => c.category)
    return lesson?.course_id ? [...new Set(labels)] : newsCategories(labels)
  }, [feed, lesson?.course_id])
  const [d, setD] = useState<LessonDraft>(() => (lesson ? { ...lesson } : blank(kind)))
  const [autoMinutes, setAutoMinutes] = useState(!lesson)
  const [courses, setCourses] = useState<AdminCourse[]>([])

  useEffect(() => {
    if(!lesson?.course_id)return
    api
      .adminCourses()
      .then((r) => setCourses(r.courses))
      .catch(() => {})
  }, [lesson?.course_id])
  const [busy, setBusy] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const story = d.kind === 'story'
  const post = !story && !d.course_id
  // NEWS v2 applies to dated updates only; evergreen guides keep their free structure.
  const newsDraft = post && d.editorial?.kind === 'update'
  const formatIssues = useMemo(
    () => (newsDraft ? newsFormatIssues({ title: d.title, subtitle: d.subtitle, body: d.body, category: d.category, editorial: d.editorial }) : []),
    [newsDraft, d.title, d.subtitle, d.body, d.category, d.editorial],
  )
  const set = <K extends keyof LessonDraft>(key: K, value: LessonDraft[K]) => setD((prev) => ({ ...prev, [key]: value }))

  const insert = ([before, after]: [string, string]) => {
    const el = area.current
    if (!el) return
    const { selectionStart: a, selectionEnd: b, value } = el
    const next = value.slice(0, a) + before + value.slice(a, b) + after + value.slice(b)
    set('body', next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(a + before.length, b + before.length)
    })
  }

  const save = async (publish?: boolean) => {
    if (!d.title.trim()) {
      haptic.error()
      toast('Нужен заголовок')
      return null
    }
    setBusy('save')
    try {
      // Пустые варианты выкидываем, а номер верного ответа пересчитываем под оставшиеся.
      const quiz = d.quiz
        .map((q) => {
          const kept = q.options.map((o, i) => ({ o: o.trim(), i })).filter((x) => x.o)
          return { ...q, options: kept.map((x) => x.o), correct: Math.max(0, kept.findIndex((x) => x.i === q.correct)) }
        })
        .filter((q) => q.q.trim() && q.options.length >= 2)
      const editorial = normalizeEditorial(d.editorial, { requireUpdateReview: post && (publish ?? d.published) })
      const draft = { ...d, editorial, quiz, published: publish ?? d.published, minutes: autoMinutes ? readMinutes(d.body) : d.minutes }
      const saved = await api.adminSave(draft)
      if (!outdatedNoticeMatches(editorial, saved.editorial)) {
        // Preserve the unsaved notice and the confirmed article id; do not create a duplicate on retry.
        setD({ ...saved, editorial })
        haptic.error()
        toast('Текст сохранён, но отметка устаревания не сохранилась. Нужна актуальная версия сервера.')
        void boot()
        return null
      }
      if (!newsFieldsMatch(editorial, saved.editorial)) {
        setD({ ...saved, editorial })
        haptic.error()
        toast('Текст сохранён, но сервер отбросил поля новости: формат, обложку, практику или дату события. Нужна актуальная версия сервера.')
        void boot()
        return null
      }
      setD({ ...saved })
      haptic.success()
      toast(saved.published ? 'Сохранено и опубликовано' : 'Черновик сохранён', saved.published ? '🚀' : '📝')
      void boot()
      return saved
    } catch (e) {
      guard(e)
      toast(errorText(e))
      return null
    } finally {
      setBusy(null)
    }
  }

  const preview = async () => {
    const saved = await save()
    if (saved) push(saved.kind === 'story' && saved.published ? { type: 'stories', id: saved.id } : { type: 'lesson', id: saved.id })
  }

  const announce = async () => {
    if (!d.id || !(await confirmDialog(`Отправить анонс «${d.title}» в канал?`))) return
    setBusy('announce')
    try {
      const result = await api.adminAnnounce(d.id)
      haptic.success()
      toast(result?.queued ? 'Материал публикуется автоматически через очередь' : 'Анонс ушёл в канал', '📣')
    } catch (e) {
      toast(errorText(e))
    } finally {
      setBusy(null)
    }
  }

  const setQuiz = (i: number, patch: Partial<QuizQuestion>) =>
    set(
      'quiz',
      d.quiz.map((q, j) => (j === i ? { ...q, ...patch } : q)),
    )

  return (
    <motion.div {...sheet} className="absolute inset-0 z-[31] bg-bg" data-navigation-busy={!!busy || undefined}>
      <div className="scroll h-full" style={{ paddingTop: 'calc(var(--top) + 16px)', paddingBottom: 'calc(130px + var(--bottom))' }}>
        <Header
          title={story ? (d.id?'Редактирование сторис':'Новая сторис') : post ? (d.id?'Редактирование публикации':'Новая публикация') : 'Архивный урок'}
          right={<span className={`shrink-0 rounded-full px-2 py-1 text-xs font-semibold ${d.published?'bg-mint/15 text-mint':'bg-amber/15 text-amber'}`}>{d.published?'Опубликовано':'Черновик'}</span>}
        />

        <div className="px-5">
          <p className="mt-4 text-sm leading-relaxed text-mute">{story?'Настройки сторис: слайды, оформление и награда за просмотр.':post?'Настройки блога: текст статьи, обложка, категория и продвижение.':'Материал старого курса. Актуальные курсы OG перечислены в разделе «Курсы OG».'}</p>
          <details className="mt-4 rounded-2xl border border-line p-3"><summary tabIndex={0} className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Оформление и цвет</summary><div className="mt-3 flex items-center gap-3.5">
            <EmojiTile emoji={d.emoji || '✨'} gradient={d.gradient} size={68} radius={22} />
            <div className="min-w-0 flex-1">
              <input value={d.emoji} onChange={(e) => set('emoji', e.target.value)} placeholder="Эмодзи" maxLength={8} className={`${field} mb-2 py-2.5`} />
              <div className="flex gap-2">
                {GRADIENT_NAMES.map((name: GradientName) => (
                  <Tap key={name} feedback="select" onClick={() => set('gradient', name)} aria-label={GRADIENTS[name].label} className="h-8 flex-1 rounded-full" style={{ background: GRADIENTS[name].css, outline: d.gradient === name ? '2px solid #fff' : 'none', outlineOffset: 2 }} />
                ))}
              </div>
            </div>
          </div>

          </details>

          <Label>Заголовок</Label>
          <input aria-label="Заголовок" value={d.title} onChange={(e) => set('title', e.target.value)} placeholder={story ? 'Вышло обновление' : 'Как собрать бота за вечер'} maxLength={120} className={field} />

          {!story && (
            <>
              <Label>Подзаголовок</Label>
              <input aria-label="Подзаголовок" value={d.subtitle} onChange={(e) => set('subtitle', e.target.value)} placeholder={post?'Одна строка: о чём публикация':'Одна строка: о чём урок'} maxLength={200} className={field} />

              <Label>Категория</Label>
              <input aria-label="Категория" value={d.category} onChange={(e) => set('category', e.target.value)} placeholder="Блог" maxLength={30} className={field} />
              <div className="no-bar mt-2 flex gap-1.5 overflow-x-auto">
                {(newsDraft ? [...NEWS_CATEGORIES] : [...new Set([...categories, 'Блог', 'Туториалы', 'Промпты', 'Разборы'])]).map((c) => (
                  <Tap key={c} feedback="select" onClick={() => set('category', c)} className={`h-8 shrink-0 rounded-full border px-3 text-[12.5px] font-semibold ${d.category === c ? 'border-violet/60 bg-violet/15 text-ink' : 'border-line text-mute'}`}>
                    {c}
                  </Tap>
                ))}
              </div>
            </>
          )}

          {!story && <WritingDesk genre={!post ? 'lesson' : newsDraft ? d.editorial?.format ?? 'brief' : 'guide'} title={d.title} subtitle={d.subtitle} body={d.body}/>}
          <Label hint={story ? `слайдов: ${slidesOf(d.body).length}` : 'Markdown'}>{story ? 'Слайды' : 'Текст'}</Label>
          <div className="no-bar mb-2 flex gap-1.5 overflow-x-auto">
            {(story ? [{ label: 'Новый слайд', wrap: ['\n\n---\n\n## ', ''] as [string, string] }, TOOLS[0], TOOLS[1]] : TOOLS).map((t) => (
              <Tap key={t.label} feedback="select" onClick={() => insert(t.wrap)} className="h-8 shrink-0 rounded-full border border-line bg-card px-3 text-[12.5px] font-semibold text-mute">
                {t.label}
              </Tap>
            ))}
          </div>
          <textarea
            aria-label={story ? 'Слайды' : 'Текст материала'}
            ref={area}
            value={d.body}
            onChange={(e) => set('body', e.target.value)}
            placeholder={story ? '# Первый слайд\n\nКороткая мысль.\n\n---\n\n## Второй слайд' : newsDraft && d.editorial?.format === 'explainer' ? 'Начни с конкретной ситуации. Покажи, что изменилось, кому доступно и как применить.' : newsDraft ? '## Что нового\n\n- Факт с цифрой: лимит, цена, платформа\n\n## Доступ\n\nТарифы, страны, бета.\n\nЗачем тебе: польза в одном-двух предложениях.' : 'Текст материала. Заголовки - через ##, код - в тройных кавычках.'}
            rows={story ? 8 : 12}
            className={`${field} resize-y font-mono text-[14.5px] leading-relaxed`}
          />

          {newsDraft && (
            <section aria-label="Стандарт новостей" className="mt-4 rounded-2xl border border-line bg-card/60 p-4">
              <h2 className="text-sm font-semibold">{formatIssues.length ? `Стандарт новостей · замечаний: ${formatIssues.length}` : 'Стандарт новостей · замечаний нет'}</h2>
              {formatIssues.length > 0 && (
                <ul className="mt-2 space-y-2">
                  {formatIssues.map((issue, index) => (
                    <li key={index} className="text-[13px] leading-relaxed text-mute">
                      <span className="font-semibold text-ink">{ISSUE_FIELDS[issue.field] ?? 'Текст'}.</span> {issue.message}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs leading-relaxed text-mute">Подсказки не мешают сохранить. Скрипт автопубликации новость с замечаниями не пропустит. Правила: docs/editorial/NEWS-FORMAT.md.</p>
            </section>
          )}

          {post && <details className="mt-5 rounded-2xl border border-line p-3"><summary tabIndex={0} className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Первоисточники и проверка<span className="mt-1 block font-normal text-mute">{editorialReviewLabel(d.editorial)}</span></summary><EditorialFields value={d.editorial} onChange={value => set('editorial', value)}/></details>}

          {!story && (
            <details className="mt-5 rounded-2xl border border-line p-3"><summary tabIndex={0} className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Обложка и медиа{d.cover_url ? ' · добавлены' : ''}</summary>
              <Label hint="YouTube, Rutube, VK или mp4">Видео</Label>
              <input value={d.video_url ?? ''} onChange={(e) => set('video_url', e.target.value || null)} placeholder="https://" inputMode="url" className={field} />

              <Label hint="HTTPS-ссылка: JPEG, PNG, WebP или GIF">Обложка</Label>
              <input value={d.cover_url ?? ''} onChange={(e) => set('cover_url', e.target.value || null)} placeholder="https://" inputMode="url" className={field} />
              {d.cover_url && /^https:\/\//i.test(d.cover_url) && <CoverImage src={d.cover_url} className="mt-3 max-h-64 w-full rounded-2xl object-cover"/>}
              <p className="mt-2 text-xs leading-relaxed text-mute">Для GIF используй прямую ссылку с .gif на заранее проверенный файл. Автопубликация принимает до 2 МБ. Редактор сохраняет ссылку без проверки содержимого; движение управляется настройкой GIF в профиле и системной настройкой уменьшения движения.</p>

              {!post&&<>
              <Label hint="если пусто - копируется весь урок">Текст для «Скопировать для нейронки»</Label>
              <textarea value={d.copy_text ?? ''} onChange={(e) => set('copy_text', e.target.value || null)} placeholder="Готовый промпт" rows={3} className={`${field} resize-y font-mono text-[14.5px]`} />
              </>}
            </details>
          )}

          <details className="mt-5 rounded-2xl border border-line p-3"><summary tabIndex={0} className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Дополнительные настройки</summary>
          <div className="mt-5 grid grid-cols-2 gap-2">
            {!post&&<div>
              <p className="mb-2 text-[13px] font-semibold text-mute">XP за {story ? 'просмотр' : 'урок'}</p>
              <input type="number" inputMode="numeric" value={d.xp} onChange={(e) => set('xp', Number(e.target.value))} min={0} max={500} className={field} />
            </div>}
            {!story && (
              <div>
                <p className="mb-2 text-[13px] font-semibold text-mute">Минут {autoMinutes && <span className="font-normal text-faint">авто</span>}</p>
                <input
                  type="number"
                  inputMode="numeric"
                  value={autoMinutes ? readMinutes(d.body) : d.minutes}
                  onChange={(e) => {
                    setAutoMinutes(false)
                    set('minutes', Number(e.target.value))
                  }}
                  min={1}
                  max={180}
                  className={field}
                />
              </div>
            )}
          </div>

          {post && <Check label="Публиковать в канале" hint="Выключи, чтобы новость вышла только в приложении. В ленте и блоге она останется." on={d.telegram_publish !== false} onChange={(v) => set('telegram_publish', v)} />}
          {post && <Check label="Продвигать" hint="Показывать в начале блога и ленты на главной. Среди продвигаемых сначала новые." on={d.pinned} onChange={(v) => set('pinned', v)} />}

          {!story && !post && (
            <>
              <Label hint="до 10 вопросов">Квиз</Label>
              <div className="space-y-3">
                {d.quiz.map((q, i) => (
                  <div key={i} className="rounded-[20px] border border-line bg-card/60 p-3">
                    <div className="flex items-center gap-2">
                      <input value={q.q} onChange={(e) => setQuiz(i, { q: e.target.value })} placeholder={`Вопрос ${i + 1}`} maxLength={300} className={`${field} py-3`} />
                      <Tap
                        onClick={() =>
                          set(
                            'quiz',
                            d.quiz.filter((_, j) => j !== i),
                          )
                        }
                        aria-label="Убрать вопрос"
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-veil/8 text-mute"
                      >
                        <X size={17} />
                      </Tap>
                    </div>
                    <div className="mt-2 space-y-1.5">
                      {[0, 1, 2, 3].map((j) => (
                        <div key={j} className="flex items-center gap-2">
                          <Tap
                            feedback="select"
                            onClick={() => setQuiz(i, { correct: j })}
                            aria-label="Верный ответ"
                            className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border font-display text-[11px] font-bold ${q.correct === j ? 'border-mint bg-mint text-on-mint' : 'border-line text-faint'}`}
                          >
                            {'АБВГ'[j]}
                          </Tap>
                          <input
                            value={q.options[j] ?? ''}
                            onChange={(e) => {
                              const options = [...q.options]
                              options[j] = e.target.value
                              setQuiz(i, { options })
                            }}
                            placeholder={j < 2 ? 'Вариант' : 'Вариант (необязательно)'}
                            maxLength={160}
                            className={`${field} py-2.5 text-[15px]`}
                          />
                        </div>
                      ))}
                    </div>
                    <input value={q.explain ?? ''} onChange={(e) => setQuiz(i, { explain: e.target.value })} placeholder="Пояснение после ответа" maxLength={400} className={`${field} mt-2 py-2.5 text-[15px]`} />
                  </div>
                ))}
              </div>
              {d.quiz.length < 10 && (
                <Tap onClick={() => set('quiz', [...d.quiz, { q: '', options: ['', ''], correct: 0, explain: '' }])} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[16px] border border-dashed border-veil/15 text-[14px] font-semibold text-mute">
                  <Plus size={16} /> Вопрос
                </Tap>
              )}

              <Check label="В фокусе" hint="Большая карточка наверху главной" on={d.pinned} onChange={(v) => set('pinned', v)} />

              {courses.length > 0 && (
                <>
                  <Label hint="назначение в архиве старых курсов">Курс</Label>
                  <div className="no-bar flex gap-1.5 overflow-x-auto">
                    {courses.map((c) => (
                      <Tap key={c.id ?? 'none'} feedback="select" onClick={() => set('course_id', c.id)} className={`h-9 shrink-0 rounded-full border px-3.5 text-[13px] font-semibold ${d.course_id === c.id ? 'border-violet/60 bg-violet/15 text-ink' : 'border-line text-mute'}`}>
                        {c.title}
                      </Tap>
                    ))}
                  </div>
                  {d.course_id && (
                    <>
                      <Label hint="номер урока в программе">Порядок в курсе</Label>
                      <input id="lesson-position" type="number" inputMode="numeric" value={d.position} onChange={(e) => set('position', Math.max(0, Number(e.target.value)))} min={0} className={field} />
                      <Check label="Открыт всем" hint="Пробный урок: доступен без покупки курса" on={d.free_preview} onChange={(v) => set('free_preview', v)} />
                    </>
                  )}
                </>
              )}
            </>
          )}

          </details>

          {d.id && d.published && <Tap onClick={async () => {
            if (await confirmDialog('Снять материал с публикации? Его можно будет опубликовать снова из редактора.')) await save(false)
          }} disabled={!!busy} className="mt-5 min-h-12 w-full rounded-2xl border border-line bg-card2 px-4 font-semibold">Снять с публикации</Tap>}
          {d.id && d.published && !d.course_id && d.kind === 'lesson' && (
            <Tap onClick={announce} disabled={!!busy} className="mt-5 flex h-[52px] w-full items-center justify-center gap-2 rounded-[18px] border border-line bg-card2 text-[14.5px] font-semibold">
              {busy === 'announce' ? <Spinner size={18} /> : <Megaphone size={18} />} Анонсировать в канале
            </Tap>
          )}
        </div>
      </div>

      <div className="absolute inset-x-0 bottom-0 flex gap-2 px-4 pt-8" style={{ paddingBottom: 'calc(14px + var(--bottom))', background: 'linear-gradient(to top, var(--color-bg) 65%, transparent)' }}>
        <Tap onClick={preview} disabled={!!busy} aria-label="Сохранить и посмотреть" className="flex h-[54px] min-w-0 flex-col items-center justify-center rounded-[20px] border border-line bg-card2 px-3 text-[10px] leading-tight">
          <Eye size={18} /><span className="mt-1">Сохранить<br/>и смотреть</span>
        </Tap>
        {d.published ? (
          <>
            <Tap onClick={() => save(false)} disabled={!!busy} className="h-[54px] shrink-0 rounded-[20px] border border-line bg-card2 px-4 text-[14px] font-semibold text-mute">
              Снять
            </Tap>
            <Tap onClick={() => save()} disabled={!!busy} className="flex h-[54px] flex-1 items-center justify-center rounded-[20px] font-display text-[14px] font-semibold text-[#12091c]" style={{ background: 'var(--aurora)' }}>
              {busy === 'save' ? <Spinner size={20} /> : 'Сохранить'}
            </Tap>
          </>
        ) : (
          <>
            <Tap onClick={() => save()} disabled={!!busy} className="h-[54px] shrink-0 rounded-[20px] border border-line bg-card2 px-4 text-[14px] font-semibold">
              Черновик
            </Tap>
            <Tap onClick={() => save(true)} disabled={!!busy} className="flex h-[54px] flex-1 items-center justify-center rounded-[20px] font-display text-[14px] font-semibold text-[#12091c]" style={{ background: 'var(--aurora)' }}>
              {busy === 'save' ? <Spinner size={20} /> : 'Опубликовать'}
            </Tap>
          </>
        )}
      </div>
    </motion.div>
  )
}

function EditorialFields({ value, onChange }: { value?: EditorialMetadata | null; onChange: (value: EditorialMetadata) => void }) {
  const update = <K extends keyof EditorialMetadata>(key: K, next: EditorialMetadata[K]) => onChange({ kind: 'evergreen', ...value, [key]: next })
  const today = new Date().toISOString().slice(0, 10)
  const textFields = [
    ['audience', 'Для кого', 240, 'Например, новичку с небольшой рабочей задачей'],
    ['outcome', 'Что получится', 300, 'Конкретный результат после своей попытки'],
    ['access_note', 'Что понадобится и какие есть ограничения', 400, 'Бесплатный способ повторения, аккаунт или ограничения операции'],
    ['reviewer', 'Ответственный за проверку', 80, 'Имя автора или редактора'],
  ] as const
  return <section aria-label="Качество и актуальность" className="mt-6 rounded-[20px] border border-line bg-card/60 p-4">
    <h2 className="text-base font-semibold">Качество и актуальность</h2>
    <p role="status" className="mt-2 text-sm leading-relaxed text-mute">{editorialReviewLabel(value)}</p>
    {!value ? <><p className="mt-2 text-sm leading-relaxed text-mute">У старого материала сведения не заполнены. Дата публикации не считается проверкой.</p><Tap onClick={() => onChange({ kind: 'evergreen' })} className="mt-3 min-h-11 w-full rounded-2xl border border-line px-3 text-sm font-semibold text-violet">Добавить сведения</Tap></> : <>
      <label className="mt-4 block text-sm font-semibold text-mute">Тип материала
        <select value={value.kind} onChange={e => update('kind', e.target.value as EditorialMetadata['kind'])} className={`${field} mt-2`}>
          <option value="evergreen">Практика и устойчивые принципы</option><option value="update">Изменение функций, цен или условий</option>
        </select>
      </label>
      <p className="mt-2 text-sm leading-relaxed text-mute">{value.kind === 'update' ? 'Перед публикацией нужны первоисточник, выполненная проверка, ответственный и следующая дата. Данные о тарифах и функциях сверь в самом сервисе.' : 'Добавь пример и критерии результата. Дату и имя указывай только после выполненной проверки; они не заполняются автоматически.'}</p>
      {value.kind === 'update' && <>
        <label className="mt-4 block text-sm font-semibold text-mute">Формат новости
          <select value={value.format ?? 'brief'} onChange={e => update('format', e.target.value as EditorialMetadata['format'])} className={`${field} mt-2`}>
            <option value="brief">Короткая, 60-180 слов</option><option value="explainer">Разбор с кадрами, 180-600 слов</option>
          </select>
        </label>
        <label className="mt-4 block text-sm font-semibold text-mute">Чей кадр на обложке<input value={value.cover_credit ?? ''} onChange={e => update('cover_credit', e.target.value)} maxLength={40} placeholder="Например, Google" className={`${field} mt-2`}/></label>
        <label className="mt-4 block text-sm font-semibold text-mute">Тип обложки
          <select value={value.cover_kind ?? ''} onChange={e => update('cover_kind', (e.target.value || undefined) as EditorialMetadata['cover_kind'])} className={`${field} mt-2`}>
            <option value="">Не выбран</option>{COVER_KINDS.map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
          </select>
        </label>
        <p className="mt-2 text-xs leading-relaxed text-mute">Обложка: официальный кадр 16:9 от 1200 px. Слайды с надписями не подходят. Подпись к обложке: «{value.cover_kind === 'brand_template' ? `Обложка: ${value.cover_credit || 'OG CRE8R'}` : `Кадр: ${value.cover_credit || 'Google'}`}».</p>
      </>}
      {textFields.map(([key, title, max, placeholder]) => <label key={key} className="mt-4 block text-sm font-semibold text-mute">{title}<input value={value[key] ?? ''} onChange={e => update(key, e.target.value)} maxLength={max} placeholder={placeholder} className={`${field} mt-2`}/></label>)}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">{(['checked_on', 'review_due'] as const).map(key => <label key={key} className="block min-w-0 text-sm font-semibold text-mute">{key === 'checked_on' ? 'Когда проверено' : 'Следующая проверка'}<input type="date" value={value[key] ?? ''} max={key === 'checked_on' ? today : undefined} onChange={e => update(key, e.target.value)} className={`${field} mt-2 min-w-0`}/></label>)}</div>
      <label className="mt-4 block text-sm font-semibold text-mute">Пример и его разбор<textarea value={value.example ?? ''} onChange={e => update('example', e.target.value)} rows={3} maxLength={1500} placeholder="Исходные данные, наблюдаемый результат и почему он подходит или не подходит" className={`${field} mt-2 resize-y`}/></label>
      <label className="mt-4 block text-sm font-semibold text-mute">Критерии результата, по одному в строке<textarea value={(value.criteria ?? []).join('\n')} onChange={e => update('criteria', e.target.value.split('\n'))} rows={3} placeholder="До пяти конкретных проверок" className={`${field} mt-2 resize-y`}/></label>
      <h3 className="mt-5 text-sm font-semibold text-mute">Первоисточники · до 5</h3>
      <p className="mt-2 text-xs leading-relaxed text-mute">Только оригинальное объявление, документация или исследование автора. Пересказы СМИ не становятся первоисточниками. В новости этот список показывается один раз в конце, отдельный список в тексте не нужен.</p>
      {(value.sources ?? []).map((source, index) => <fieldset key={index} className="mt-3 min-w-0 space-y-2 rounded-2xl border border-line p-3"><legend className="px-1 text-xs text-mute">Источник {index + 1}</legend><input aria-label={`Название источника ${index + 1}`} value={source.title} onChange={e => update('sources', value.sources!.map((item, i) => i === index ? { ...item, title: e.target.value } : item))} maxLength={120} placeholder={value.kind === 'update' ? 'Издатель, например Anthropic' : 'Официальная документация или объявление автора'} className={field}/><input aria-label={`Ссылка источника ${index + 1}`} type="url" inputMode="url" value={source.url} onChange={e => update('sources', value.sources!.map((item, i) => i === index ? { ...item, url: e.target.value } : item))} maxLength={2048} placeholder="https://" className={field}/><Tap onClick={() => update('sources', value.sources!.filter((_, i) => i !== index))} className="min-h-11 px-2 text-sm text-mute">Убрать источник</Tap></fieldset>)}
      {(value.sources?.length ?? 0) < 5 && <Tap onClick={() => update('sources', [...value.sources ?? [], { title: '', url: '' }])} className="mt-3 min-h-11 w-full rounded-2xl border border-line px-3 text-sm font-semibold text-violet">Добавить первоисточник</Tap>}
      <fieldset className="mt-5 space-y-3 rounded-2xl border border-line p-3"><legend className="px-1 text-sm font-semibold">Подтверждённое устаревание</legend>
        <p className="text-xs leading-relaxed text-mute">Заполняй оба поля только после проверки: что именно больше не действует и где это подтверждено автором инструмента. Срок следующей проверки сам по себе не показывает предупреждение читателю. Для снятия отметки очисти оба поля.</p>
        <label className="block text-sm font-semibold text-mute">Что устарело<textarea value={value.outdated_note ?? ''} onChange={e => update('outdated_note', e.target.value)} rows={3} maxLength={1000} className={`${field} mt-2 resize-y`}/></label>
        <label className="block text-sm font-semibold text-mute">Первоисточник, подтверждающий изменение<input type="url" inputMode="url" value={value.outdated_source_url ?? ''} onChange={e => update('outdated_source_url', e.target.value)} maxLength={2048} placeholder="https://" className={`${field} mt-2`}/></label>
      </fieldset>
      <label className="mt-4 block text-sm font-semibold text-mute">Что исправлено<textarea value={value.correction_note ?? ''} onChange={e => update('correction_note', e.target.value)} rows={3} maxLength={1000} placeholder="Например: исправлена формула и пояснён расчёт. Эта заметка видна читателю." className={`${field} mt-2 resize-y`}/></label>
      <p className="mt-3 text-xs leading-relaxed text-mute">Изменение статьи само по себе не отправляет новый анонс в канал.</p>
    </>}
  </section>
}

function Check({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <Tap role="switch" aria-label={label} aria-checked={on} feedback="select" onClick={() => onChange(!on)} className="mt-5 flex w-full items-center gap-3 rounded-[18px] border border-line bg-card p-4 text-left">
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{label}</span>
        <span className="mt-0.5 block text-[12.5px] text-mute">{hint}</span>
      </span>
      <span className="flex h-7 w-12 items-center rounded-full p-0.5 transition-colors" style={{ background: on ? '#8e7bff' : 'var(--track-strong)' }}>
        <motion.span layout transition={{ type: 'spring', stiffness: 600, damping: 34 }} className="h-6 w-6 rounded-full bg-white" style={{ marginLeft: on ? 20 : 0 }} />
      </span>
    </Tap>
  )
}
