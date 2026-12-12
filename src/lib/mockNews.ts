import type { Lesson } from './types'
import meeting from '../../content/news/_examples/brief-claude-meetings.json' with { type: 'json' }

// Fixed archive dates and stable local IDs. These examples never enter the publication queue.
const archive: Lesson[] = [
 {
  id: 8_800_001, title: 'OpenAI добавила в ChatGPT Plus агента для фоновых задач',
  subtitle: 'Dot может следить за изменениями в подключённых приложениях и готовить черновики, даже когда ты закрыл чат.',
  category: 'Работа и команды', minutes: 1, emoji: '🟣', gradient: 'aurora',
  cover_url: '/news/editorial/dots-activity.webp',
  body: `## Что нового

- У Dot есть свой облачный компьютер и браузер. Для работы в облаке ноутбук можно выключить.
- В разделе Activity видно, какие шаги агент уже выполнил и где ждёт твоего решения.
- Для повторяющихся задач можно задать расписание и правила согласования.

![Подключение приложений и согласование письма в Dot](/news/editorial/dots-privacy.webp "Кадр: OpenAI. Для отправки письма нужно подтверждение.")

Доступ: на момент анонса функция входила в Plus для пользователей от 18 лет в поддерживаемых регионах. Объём фоновой работы ограничен.

Зачем тебе: перед встречей с заказчиком попроси Dot собрать из переписки только правки, которые ещё не попали в макет. Пусть приложит ссылки на письма, чтобы ты мог сверить формулировки.`,
  editorial: {kind:'update', format:'brief', event_on:'2026-12-02', cover_credit:'OpenAI', cover_kind:'official_screenshot',
   sources:[{title:'OpenAI',url:'https://openai.com/index/bringing-dots-to-more-people-in-chatgpt/'}]},
  published_at:'2026-12-03T03:44:11Z',
 },
 {
  id: 8_800_002, title:meeting.title, subtitle:meeting.subtitle, body:meeting.body,
  emoji:meeting.emoji, category:meeting.category, minutes:meeting.minutes, gradient:'sunset',
  cover_url:'/news/claude-meetings-20261116.gif', published_at:'2026-11-16T08:00:00Z',
  editorial:{kind:'update', format:'brief', event_on:meeting.event_on, sources:meeting.editorial.sources, cover_credit:'OG CRE8R', cover_kind:'brand_template'},
 },
].map(item => ({...item, kind:'lesson', course_id:null, quiz:[], video_url:null, copy_text:null, xp:0, pinned:false,
 published:true, position:0, free_preview:false, completed:false, liked:false, views:0, likes:0, has_video:false, quiz_count:0} as Lesson))

export function withDemoNews(lessons: Lesson[]) {
 return [...lessons, ...archive.filter(item => !lessons.some(existing => existing.id === item.id || existing.title === item.title))]
}
