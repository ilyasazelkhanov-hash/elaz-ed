import type { EditorialMetadata } from './editorial'
export type { EditorialMetadata, EditorialSource } from './editorial'

export type Kind = 'lesson' | 'story'
export type GradientName = 'aurora' | 'sunset' | 'mint' | 'ocean' | 'candy' | 'lime'

export interface QuizQuestion {
  q: string
  options: string[]
  /** Editor/private seed only; member lessons omit this and explain entirely. */
  correct?: number
  explain?: string
}

export interface QuizFeedback {
  attemptId: string; index: number; answer: number; correct: boolean; correctIndex: number;
  explain: string; done: boolean; score: number; bonus: number; combo: number; gained: number
}
export interface LessonQuizAttempt {
  attemptId: string; questions: Pick<QuizQuestion, 'q' | 'options'>[]; answers: number[];
  feedback: QuizFeedback[]; practice: boolean; done: boolean; score: number; bonus: number; combo: number
}

export interface Card {
  id: number
  kind: Kind
  title: string
  subtitle: string
  category: string
  emoji: string
  gradient: GradientName
  cover_url: string | null
  minutes: number
  xp: number
  pinned: boolean
  published: boolean
  /** False keeps an archived/shared course reference out of news, while its direct link remains valid. */
  news_eligible?: boolean
  telegram_delivery?: { status: string; text_fallback: boolean }
  /** False: новость выходит только в Mini App, очередь канала её пропускает. Поле есть только в админских данных. */
  telegram_publish?: boolean
  published_at: string | null
  /** Missing on older material; never infer verification from publication date. */
  editorial?: EditorialMetadata | null
  views: number
  likes: number
  quiz_count: number
  has_video: boolean
  /** Тело приходит в ленте только у сторис. */
  body: string | null
  /** Урок закрытого курса: в общей ленте не показывается. */
  course_id: number | null
  position: number
  /** Открыт всем, даже без доступа к курсу. */
  free_preview: boolean
  completed: boolean
  liked: boolean
}

export interface Lesson extends Card {
  body: string
  video_url: string | null
  copy_text: string | null
  quiz: QuizQuestion[]
  score?: number | null
}

export interface Me {
  id: number
  name: string
  username: string | null
  photo: string | null
  xp: number
  streak: number
  base_xp?: number
  platform_xp?: number
  best_streak: number
  daily_claimed: boolean
  lessons_done: number
  is_admin: boolean
  achievements: string[]
  rank: number
  invited: number
  /** Заморозки стрика: каждая спасает один пропущенный день. */
  freezes: number
}

export interface Meta {
  channel: { title: string | null; invite: string | null }
  bot: { username: string | null; main_app: boolean }
}

export interface Course {
  id: number
  /** Stable public curriculum identity, supplied from the server's import receipt. */
  practice_key?: string
  /** Public outline only. Lesson bodies still require the authenticated lesson API. */
  practice_lessons?: PracticeLessonOutline[]
  birthday_offer?: {server_now: string; next_at: string; temporary: boolean; discount_percent?: number; regular_stars?: number}
  title: string
  subtitle: string
  description: string
  emoji: string
  gradient: GradientName
  /** 0 — курс не продаётся, доступ только по заявке или приглашениям. */
  price_stars: number
  /** Сколько друзей нужно привести, чтобы курс открылся сам. 0 — выключено. */
  invite_unlock: number
  lessons: number
  done: number
  access: boolean
  request: 'pending' | 'approved' | 'declined' | null
}

export interface PracticeLessonOutline {
  key: string
  id: number
  title: string
  minutes: number
  free_preview: boolean
  completed: boolean
}

export interface AdminCourse {
  id: number
  title: string
  subtitle: string
  description: string
  emoji: string
  gradient: GradientName
  price_stars: number
  invite_unlock: number
  position: number
  published: boolean
  students: number
}

export type CourseDraft = Omit<AdminCourse, 'id' | 'students'> & { id?: number }

export interface AccessRequest {
  user_id: number
  course_id: number
  created_at: string
  name: string
  username: string | null
}

/** Покупка курса за звёзды — для списка в админке. */
export interface Payment {
  id: number
  user_id: number | null
  course_id: number | null
  stars: number
  created_at: string
  refunded: boolean
  refund_pending?: boolean
  name: string
  username: string | null
  /** Название курса на момент запроса. */
  course: string
}

export type Boot = (
  | { status: 'ok'; me: Me; feed: Card[]; courses: Course[]; advent?: AdventSummary | null; new_achievements?: string[] }
  | { status: 'locked' | 'setup' }
) &
  Meta

// ---------- Адвент-календарь ----------

/** Оформление календаря: выбирает автор, у всех участников одно. */
export type AdventThemeId = 'standard' | 'halloween' | 'newyear'

/** Короткая сводка для главной: есть ли календарь, какой сегодня день, открыта ли дверь. */
export interface AdventSummary {
  /** Сезон кампании. Старый сервер поле не присылает: тогда это прежний календарь. */
  season?: string
  title: string
  /** Старый сервер тему не присылает — тогда стандартная. */
  theme?: AdventThemeId
  start: string
  days: number
  /** Номер дня кампании: 1 — первый день, 0 и меньше — до старта. */
  today: number
  opened: number
  today_open: boolean
  streak: number
}

export type DoorKind = 'quiz' | 'scratch' | 'arcade' | 'story'
/** open — открыта; today — дверь сегодняшнего дня; late — пропущена, можно догнать; missed — кампания закрыта; locked — ещё не наступила. */
export type DoorState = 'open' | 'today' | 'late' | 'missed' | 'locked'

export interface AdventCell {
  day: number
  kind: DoorKind
  /** У будущих дверей тема и иконка скрыты. */
  title: string | null
  emoji: string | null
  state: DoorState
  xp: number | null
}

/** Как выдаётся приз: за N дверей, подарок выбранных дней, мгновенный выигрыш или розыгрыш после окна. */
export type RewardMode = 'threshold' | 'day' | 'instant' | 'draw'

/** Вид приза: промокод с погашением на кассе, текст, ссылка, видео, урок или курс. */
export type RewardKind = 'promo' | 'message' | 'link' | 'video' | 'lesson' | 'course' | 'certification'

/** Содержимое приза — приходит только тому, кому приз уже выдан. */
export interface RewardContent {
  text?: string
  url?: string
  label?: string
  lesson_id?: number | null
  course_id?: number | null
  certification_id?: string
}

export interface AdventReward {
  id: number
  doors: number
  title: string
  description: string
  emoji: string
  stock: number | null
  /** Старый сервер вид не присылает — тогда это промокод. */
  kind?: RewardKind
  issued?: boolean
  /** Только у промокода. */
  code: string | null
  redeemed: boolean
  content?: RewardContent | null
  mode?: RewardMode
  day_from?: number | null
  day_to?: number | null
  /** Сколько осталось у приза с лимитом. */
  left?: number | null
  /** Розыгрыш уже прошёл. */
  drawn?: boolean
  /** Шансы в розыгрыше: сколько дверей окна человек открыл. */
  entries?: number | null
}

/** Чем можно заработать билет «догнать». */
export type CatchupMethod = 'quiz' | 'invite' | 'story' | 'stars'

export interface AdventCatchup {
  methods: CatchupMethod[]
  /** Цена билета в звёздах. */
  stars: number
  /** Свободные билеты. */
  tickets: number
  used: number
  earned: Partial<Record<CatchupMethod | 'admin', number>>
}

export interface AdventState {
  season?: string
  /** Архив завершённого сезона: только просмотр открытых дверей и полученных призов. */
  archived?: boolean
  /** Прежние сезоны, где у человека остались двери или призы. */
  archives?: { id: string; title: string }[]
  title: string
  theme?: AdventThemeId
  start: string
  days: number
  today: number
  closed: boolean
  opened: number
  streak: number
  doors: AdventCell[]
  rewards: AdventReward[]
  catchup?: AdventCatchup
}

export interface DoorQuestion {
  q: string
  options: string[]
  /** Приходят только после того, как дверь открыта. */
  correct?: number
  explain?: string
}

export interface DoorView {
  day: number
  kind: DoorKind
  title: string
  subtitle: string
  emoji: string
  xp: number
  late: boolean
  closed: boolean
  opened: { score: number; total: number; xp: number; late: boolean } | null
  quiz: DoorQuestion[]
  arcade: { seconds: number; cap: number } | null
  prize: string | null
  body: string | null
}

export interface NewCode {
  reward_id: number
  /** Только у промокода. */
  code: string | null
  kind?: RewardKind
  mode?: RewardMode
  title: string
  emoji: string
  content?: RewardContent | null
}

export interface AdventSettings {
  enabled: boolean
  title: string
  /** Первый день, ГГГГ-ММ-ДД. */
  start: string
  days: number
  catchup: { methods: CatchupMethod[]; stars: number }
}

/** Приз в редакторе админки — со всем содержимым. */
export interface AdminReward {
  id?: number
  doors: number
  title: string
  description: string
  emoji: string
  stock: number | null
  position: number
  kind: RewardKind
  payload: { text?: string; url?: string; label?: string; lesson_id?: number; course_id?: number; certification_id?: string }
  mode: RewardMode
  day_from: number | null
  day_to: number | null
  drawn_at?: string | null
}

/** Ход календаря для админа: билеты «догнать» и темп призов. */
export interface AdventPulse {
  today: number
  days: number
  catchup: {
    /** Сколько человек открывали окно «Как получить билет». */
    sheet_users: number
    /** Нажатия на способы. */
    tries: Partial<Record<CatchupMethod, number>>
    sources: Record<string, { earned: number; used: number; revoked: number }>
  }
  pacing: {
    id: number
    title: string
    emoji: string
    mode: RewardMode
    stock: number | null
    day_from: number | null
    day_to: number | null
    drawn: boolean
    issued: number
    redeemed: number
    /** Сколько случайных призов ожидалось к сегодняшнему дню при равномерном темпе. */
    expected: number | null
  }[]
}

/** Строка журнала «кто что получил». */
export interface AdventWinner {
  code: string
  status: 'issued' | 'redeemed'
  issued_at: string
  redeemed_at: string | null
  reward_id: number
  reward: string
  emoji: string
  kind: RewardKind
  user_id: number | null
  name: string
  username: string | null
  point: string | null
}

export interface AdminPoint {
  id: number
  name: string
  /** Заблокирована после перебора PIN. */
  locked: boolean
  redeemed: number
}

/** Дверь в редакторе админки — со всем содержимым, включая правильные ответы. */
export interface AdminDoor {
  day: number
  kind: DoorKind
  title: string
  subtitle: string
  emoji: string
  body: string
  quiz: QuizQuestion[]
  prize: string
  arcade: { seconds?: number; cap?: number }
  xp: number
}

export interface DoorResult {
  already: boolean
  gained: number
  score: number
  total: number
  opened: number | null
  new_codes: NewCode[]
  door: DoorView
  me: Me
}

export interface AdventAdmin {
  theme?: AdventThemeId
  participants: number
  opens: number
  by_day: { day: number; title: string; kind: DoorKind; opens: number; late: number }[]
  rewards: { id: number; title: string; doors: number; stock: number | null; issued: number; redeemed: number }[]
  points: { name: string; redeemed: number }[]
  settings?: AdventSettings
  /** Сколько дверей заведено в таблице: дней не может быть больше, чем дверей. */
  doors_defined?: number
  reward_list?: AdminReward[]
}

export interface CashierShift {
  token: string
  name: string
}

export interface RedeemCheck {
  status: 'issued' | 'redeemed'
  redeemed_at: string | null
  title: string
  emoji: string
}

export interface CompleteResult {
  already: boolean
  gained: number
  base: number
  bonus: number
  score: number
  total: number
  new_achievements: string[]
  me: Me
}

export interface DailyResult {
  gained: number
  /** Пропущенный день закрыла заморозка. */
  froze: boolean
  new_achievements: string[]
  me: Me
}

export interface TopUser {
  id: number
  name: string
  photo: string | null
  xp: number
  streak: number
}

export interface TopResult {
  top: TopUser[]
  rank: number
}

export interface AdminStats {
  users: number
  subscribed: number
  active: number
  completions: number
}

/** Виды, для которых сервер хранит картинку и готовит сообщение бота. */
export type ServerShareKind = 'level' | 'lesson' | 'streak' | 'achievement'
/** `guide` и `warmup` существуют только в приложении: сервер о них не знает. */
export type ShareKind = ServerShareKind | 'guide' | 'warmup'

export interface ClientEvent {
  name: 'share' | 'copy' | 'story_open' | 'theme' | 'lab' | 'catchup' | 'client_error' | 'guide_open' | 'guide_copy' | 'guide_try' | 'guide_feedback' | 'blog_save' | 'course_view' | 'course_preview' | 'checkout_start' | 'checkout_result' | 'discovery_open' | 'contact'
    | 'warmup_open' | 'warmup_finish' | 'gate_view' | 'gate_subscribe_click' | 'gate_check' | 'news_read_end' | 'news_practice_click' | 'news_source_click' | 'course_card_view' | 'invite_sent' | 'reminder_optin' | 'shortcut_add' | 'perf_vitals'
    | 'news_open' | 'news_read_complete' | 'news_next_click'
  lesson_id?: number
  props?: Record<string, string | number | boolean>
}

export interface Analytics {
  /** Measurement begins at migration deployment; absent on older servers and in demo. */
  discovery?: import('./discovery-analytics').DiscoveryReport
  client_errors?: { last24h: number; last7d: number } | null
  totals: { users: number; subscribed: number; new7: number; dau: number; wau: number; mau: number }
  series: { d: string; active: number; fresh: number; done: number }[]
  funnel: { opened: number; subscribed: number; done1: number; done3: number; streak3: number }
  /** d1/d7 — сколько вернулось, d1n/d7n — сколько человек в когорте. */
  retention: { d1: number; d1n: number; d7: number; d7n: number }
  lessons: { id: number; title: string; emoji: string; kind: Kind; opens: number; done: number; quiz: number | null; likes: number; shares: number }[]
  shares: { kind: string; channel: string; n: number }[]
  invited: number
  /** Выручка в звёздах Telegram за всё время. */
  stars: { total: number; count: number }
}

export type LessonDraft = Omit<Lesson, 'id' | 'completed' | 'liked' | 'views' | 'likes' | 'quiz_count' | 'has_video' | 'published_at' | 'score'> & {
  id?: number
}

export type AdminContentScope = 'blog' | 'stories' | 'legacy'
export type AdminListInput = {scope:AdminContentScope|'summary';cursor?:number|null;query?:string}

export type BlogCursor = { pinned: boolean; date: string | null; id: number }
export type BlogPage = { posts: Card[]; next: BlogCursor | null; /** Bounded boot selection from a server without archive pagination. */ legacy?: boolean }

export interface Api {
  learningGoal(): Promise<LearningGoalState>
  saveLearningGoal(input: LearningGoalInput): Promise<LearningGoalState>
  /** section: an API with the parameter returns only news or only guides; an older API ignores it and the client filters. */
  blogPage(cursor?: BlogCursor | null, section?: 'news' | 'library'): Promise<BlogPage>
  certificationCatalog(): Promise<import('./certifications').CertificationCatalog>
  certificationOpen(id: string): Promise<{url:string}>
  certificationProgress(id:string,status:import('./certifications').CertificationStatus): Promise<{ok:boolean;status:import('./certifications').CertificationStatus}>
  boot(force?: boolean): Promise<Boot>
  lesson(id: number): Promise<Lesson>
  quizStart(id: number): Promise<LessonQuizAttempt>
  quizAnswer(attemptId: string, index: number, answer: number): Promise<QuizFeedback>
  complete(id: number, answers: number[], attemptId?: string): Promise<CompleteResult>
  daily(): Promise<DailyResult>
  like(id: number): Promise<{ liked: boolean; likes: number }>
  top(): Promise<TopResult>
  track(events: ClientEvent[]): Promise<void>
  /** Кладёт картинку в хранилище и возвращает публичную ссылку; в демо-режиме — null. */
  shareUpload(image: string, kind: ServerShareKind): Promise<string | null>
  /** Готовит сообщение с картинкой и кнопкой; возвращает его id для Telegram. */
  shareMessage(kind: ServerShareKind, lessonId?: number): Promise<string | null>
  courseRequest(id: number): Promise<void>
  /** Ссылка на счёт в звёздах; null — демо-режим, оплата условная. */
  courseInvoice(id: number, expectedStars?: number): Promise<string | null>
  adminAnalytics(): Promise<Analytics>
  adminCourses(): Promise<{ courses: AdminCourse[]; requests: AccessRequest[] }>
  adminCourseSave(course: CourseDraft): Promise<AdminCourse>
  adminCourseDelete(id: number): Promise<void>
  adminRequest(userId: number, courseId: number, approve: boolean): Promise<void>
  /** Возвращает имя человека, которому открыт доступ. */
  adminGrant(courseId: number, username: string): Promise<string>
  adminPayments(input?: { cursor?: number | null; query?: string }): Promise<{ payments: Payment[]; next_cursor: number | null }>
  /** Возвращает звёзды через Telegram и закрывает доступ, выданный за эту оплату. */
  adminRefund(id: number): Promise<void>
  adminList(input?:AdminListInput): Promise<{ lessons: Lesson[]; stats: AdminStats; next?:number|null }>
  adminSave(lesson: LessonDraft): Promise<Lesson>
  adminDelete(id: number): Promise<void>
  adminAnnounce(id: number): Promise<{ queued?: boolean } | void>
  advent(season?: string): Promise<AdventState>
  adventDoor(day: number, season?: string): Promise<DoorView>
  /** answers — для квиза, score — для аркады; скретч и сторис открываются без данных. */
  adventOpen(day: number, input?: { answers?: number[]; score?: number }, season?: string): Promise<DoorResult>
  adminAdvent(): Promise<AdventAdmin>
  /** Меняет оформление календаря у всех участников. */
  adminAdventTheme(theme: AdventThemeId): Promise<void>
  /** Счёт на билет «догнать» в звёздах; null — демо, билет начисляется сразу. */
  adventTicketInvoice(): Promise<string | null>
  adminAdventSave(settings: Partial<AdventSettings>): Promise<void>
  adminAdventRewardSave(reward: AdminReward): Promise<AdminReward>
  adminAdventRewardDelete(id: number): Promise<void>
  /** Провести розыгрыш сейчас; возвращает число победителей. */
  adminAdventDraw(id: number): Promise<number>
  adminAdventDoors(): Promise<AdminDoor[]>
  adminAdventDoorSave(door: AdminDoor): Promise<AdminDoor>
  adminAdventDoorDelete(day: number): Promise<void>
  adminAdventPulse(): Promise<AdventPulse>
  adminAdventWinners(rewardId?: number): Promise<AdventWinner[]>
  /** Выдать билеты «догнать» по @username; возвращает имя. */
  adminAdventTicketGrant(username: string, count: number): Promise<string>
  adminAdventPoints(): Promise<AdminPoint[]>
  adminAdventPointSave(point: { id?: number; name: string; pin?: string }): Promise<{ id: number; key?: string }>
  adminAdventPointDelete(id: number): Promise<void>
  redeemLogin(key: string, pin: string): Promise<CashierShift>
  /** check — только проверить код, не гасить. */
  redeemCheck(token: string, code: string): Promise<RedeemCheck>
  redeem(token: string, code: string): Promise<{ title: string; emoji: string }>
}

export interface LearningGoalState { enabled: boolean; goal: number; day: number; hour: number; timezone: string; completed: number; nextLesson: { id: number; title: string } | null }
export interface LearningGoalInput { enabled: boolean; goal: number; day: number; hour: number; timezone: string }
