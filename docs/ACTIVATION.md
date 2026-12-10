# Путь из рекламы и активация

Один документ о том, как человек из рекламы попадает в OG CRE8R², что при этом записывается и что проверить перед запуском таргета. Словарь событий и SQL-отчёты: [план измерений](analytics/TRACKING-PLAN.md).

## Путь человека

| Шаг | Что видит человек | Что делает код | Что записывается |
| --- | --- | --- | --- |
| 1 | Объявление в Instagram, Facebook или Telegram Ads | Ссылка на посадку `/start/warmup?s=ig&k=<код>` | Ничего |
| 2 | Посадка «AI-разминка» | Страницу собирает [`scripts/free-start-prerender.mjs`](../scripts/free-start-prerender.mjs). [`public/entry-source.js`](../public/entry-source.js) дописывает к кнопке метку и код: `?start=g_warmup_srcig_k<код>`. Без `?s` метку даёт `utm_source` | Ничего |
| 3 | Чат бота, кнопка START | Вебхук `/start` в [`supabase/functions/api/index.ts`](../supabase/functions/api/index.ts) отвечает кнопкой Mini App с тем же параметром `?sp=` | Строка `bot_contacts`: метка, код, вид маршрута, число стартов |
| 4 | Mini App открывается | [`src/lib/tg.ts`](../src/lib/tg.ts) снимает метку и код ([`entry-sources.ts`](../supabase/functions/_shared/entry-sources.ts)), [`src/lib/app-navigation.ts`](../src/lib/app-navigation.ts) выбирает экран до первой отрисовки | Ничего на клиенте |
| 5 | Заставка загрузки | `boot` из [`src/lib/api.ts`](../src/lib/api.ts) отправляет маршрут `sp`, метку `src` и код `k` | Строки `users` и `acquisition` (первое касание, один раз) |
| 6 | Замок подписки, если человек не в канале | Экран `Gate` в [`src/screens/States.tsx`](../src/screens/States.tsx) | `gate` с меткой и кодом не чаще раза в сутки, `acquisition.gate_seen_at`. После P0-06: `gate_view`, `gate_subscribe_click`, `gate_check` через `track_locked` |
| 7 | Вступление в канал, «Я подписался» | Вебхук `chat_member`, повторный `boot` | `channel_join`, затем `gate_pass` и `acquisition.subscribed_at` |
| 8 | Обещанный экран: разминка | [`src/screens/home/Warmup.tsx`](../src/screens/home/Warmup.tsx) из [`FreeStart.tsx`](../src/screens/home/FreeStart.tsx) | `warmup_open`, затем `warmup_finish` со счётом |
| 9 | Разборы, новости, курсы | Бесплатный старт, лента, каталог курсов OG | `guide_*`, `lesson_open`, `course_view`, `checkout_start` |
| 10 | Покупка курса за Stars | Счёт и вебхук оплаты в `index.ts` | `payments`, `purchase` |

Если у бота включено главное Mini App и посадка подключает `entry-source.js` с атрибутом `data-launch="startapp"`, шаг 3 пропускается: ссылка `?startapp=` открывает Mini App сразу, а `bot_contacts` не заполняется. Переключение посадок делает пакет P0-07.

Человек, который нажал START, но открыл приложение кнопкой меню без параметра, всё равно получает первое касание: сервер берёт метку и код из `bot_contacts`.

## Параметр запуска

Telegram передаёт в `start` и `startapp` не больше 64 знаков `A-Z a-z 0-9 _ -`. Параметр состоит из маршрута и необязательных суффиксов в конце.

| Часть | Пример | Что значит | Где разбирается |
| --- | --- | --- | --- |
| `g_<разбор>` | `g_first-request` | Один из пяти бесплатных разборов | `parseGuideStartParam` в [`discovery-events.ts`](../src/lib/discovery-events.ts) |
| `g_warmup` | `g_warmup` | AI-разминка | `isWarmupStartParam` там же |
| `open_<путь>` | `open_courses_start`, `open_courses_og-practice_gamedev-starter` | Публичный экран, `/` заменён на `_` | `entryHashFromParam` в [`outside-entry.ts`](../src/lib/outside-entry.ts) |
| `l<id>` | `l42` | Новость или урок | `initialNavigation` |
| `c<id>` | `c3` | Курс по номеру | `initialNavigation` |
| `courses` | `courses` | Каталог курсов | [`learning-entry.ts`](../src/lib/learning-entry.ts) |
| `certifications`, `advent` | `advent` | Аттестации, адвент | `initialNavigation` |
| `course_<код>`, `academy`, `academy_<код>` | `academy_CORE-000` | Входы Academy, отдельный продукт | [`learning-entry.ts`](../src/lib/learning-entry.ts), [`academy-entry.ts`](../src/lib/academy-entry.ts) |
| `_r<id>` | `g_warmup_r42` | Пригласивший друг, его Telegram ID | Сервер, `loadUser` |
| `st<id>` | `st42_l15` | Владелец сторис | Сервер, `boot` |
| `_src<метка>` | `g_warmup_srcig` | Где опубликована ссылка | `splitEntrySource` в [`entry-sources.ts`](../supabase/functions/_shared/entry-sources.ts) |
| `_k<код>` | `g_warmup_srcig_k3fa1` | Код кампании из `ad_links`, 4-6 знаков `a-z 0-9` | `splitEntrySource` |

Правила суффиксов:

- Порядок `_src<метка>_k<код>`. Разбор понимает и обратный порядок.
- Метка и код снимаются до проверки маршрута. Незнакомая метка `_src<1-6 знаков>` тоже снимается: маршрут работает, источник записывается как `unknown`.
- Если параметр не помещается в 64 знака, первым отбрасывается код, затем метка. Маршрут не обрезается никогда (`withEntrySource`).
- В `boot` уходят маршрут без суффиксов, метка и код. Сырой параметр на сервер не отправляется.

### Метки площадок

| Метка | Площадка | Источник в отчётах | `utm_source`, который даёт эту метку |
| --- | --- | --- | --- |
| `ig` | Instagram | `instagram` | `instagram`, `ig` |
| `fb` | Facebook | `facebook` | `facebook`, `fb` |
| `tg` | Канал Telegram | `telegram_channel` | `telegram`, `tg` |
| `ta` | Telegram Ads | `telegram_ads` | нет, только `?s=ta` |
| `me` | Страница автора | `author_page` | ставится на `/ilyas` сама |
| `yt` | YouTube | `youtube` | нет, только `?s=yt` |
| `tt` | TikTok | `tiktok` | нет, только `?s=tt` |

Новая метка добавляется в одном месте, [`entry-sources.ts`](../supabase/functions/_shared/entry-sources.ts), и в строку `TAGS` файла [`public/entry-source.js`](../public/entry-source.js). Тест [`tests/entry-source.test.mjs`](../tests/entry-source.test.mjs) падает, если списки разошлись. До выпуска Edge с новой меткой первое касание и `bot_contacts` запишут её как `unknown`, а `discovery_open` как `direct`.

## Какие ссылки ставить в рекламу

1. Заведи код кампании в `ad_links`. Пока нет экрана в админке (пакет P1-16), это одна строка в SQL Editor:

   ```sql
   insert into public.ad_links (code, channel, campaign, adset, creative, route, landing)
   values ('3fa1', 'meta_ig', 'Декабрь, разминка', 'Новички 25-34', 'Видео 1', 'g_warmup', '/start/warmup');
   ```

   Код: 4-6 строчных латинских букв и цифр, один код на креатив. Канал: `meta_ig`, `meta_fb`, `tg_ads`, `tg_post`, `yt`, `tt`, `partner`, `organic`.
2. В объявление ставь посадку: `https://<сайт>/start/warmup?s=ig&k=3fa1`. Для Facebook `s=fb`, для Telegram Ads ссылка прямо на бота: `https://t.me/elazart_bot?start=g_warmup_srcta_k3fa1`.
3. Не ставь в рекламу корень сайта и `/ilyas`: корень вне Telegram показывает заставку с кнопкой в демо, а страница автора написана для компаний.
4. UTM можно оставить для кабинета Meta: посадка возьмёт из `utm_source` только площадку, остальные метки UTM никуда не уходят.

## Замок подписки

Сейчас приложение открывается только подписчикам канала: это решение владельца. Неподписанный видит экран замка, а бесплатная разминка откроется после подписки. Режим «сначала польза» не включён. Купившего курс замок не должен лишать купленного: это делает пакет P0-06.

## Чек-лист перед таргетом

- [ ] Миграция `20261210143500_og_acquisition.sql` применена. `/health` отвечает `capabilities` с `acquisition_v1`.
- [ ] Edge-функция `api` выпущена с этим кодом. До выпуска сервер не пишет первое касание, `bot_contacts` и код кампании, а входы с метками `fb` и `ta` в `discovery_open` считает прямыми (`direct`).
- [ ] Фронтенд и посадки выпущены: на `/start/warmup?s=ig&k=test1` кнопка ведёт на `?start=g_warmup_srcig_ktest1`.
- [ ] Ссылка на канал в настройке `channel_invite` открывает канал без ручного одобрения заявки.
- [ ] Если посадки ведут на `startapp`, у бота включено главное Mini App (`bot.main_app` в ответе `/setup`).
- [ ] Текст ответа бота на START и описание бота соответствуют обещанию рекламы (пакет P0-06).
- [ ] Код кампании заведён в `ad_links`.
- [ ] Тестовый вход в настоящем Telegram на iOS и Android: `/start/warmup?s=ig&k=test1`. В базе строка `bot_contacts` с `first_tag = 'ig'` и `first_code = 'test1'`, строка `acquisition` с теми же значениями, событие `gate` с `{"tag":"ig","code":"test1"}`, после подписки `gate_pass`, после разминки `warmup_finish`.
- [ ] Пиксель Meta не подключён, пока нет опубликованной политики конфиденциальности (пакет P0-07). Telegram ID в Meta не передаётся.
- [ ] Отчёт по кампании открывается запросами из [плана измерений](analytics/TRACKING-PLAN.md#отчёты).
