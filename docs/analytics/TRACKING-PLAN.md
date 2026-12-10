# План измерений OG CRE8R²

Словарь всех событий основного продукта: кто пишет, когда, с какими свойствами и где их смотреть. Путь человека из рекламы, словарь параметров запуска и чек-лист перед таргетом: [ACTIVATION.md](../ACTIVATION.md).

## Правило

Новое событие появляется сразу в двух белых списках и в тесте:

1. [`src/lib/discovery-events.ts`](../../src/lib/discovery-events.ts): имя в `discoveryEventNames` и правило свойств в `discoveryEvent`.
2. [`supabase/functions/api/discovery-events.ts`](../../supabase/functions/api/discovery-events.ts): то же имя и то же правило в `cleanDiscoveryEvent`.
3. [`tests/discovery-events.test.mjs`](../../tests/discovery-events.test.mjs): тест сверяет оба списка и прогоняет свойства через оба фильтра.
4. Строка в таблице ниже. [`tests/acquisition.test.mjs`](../../tests/acquisition.test.mjs) падает, если событие из кода не описано здесь.

Клиент не присылает свободный текст, ответы, промпты, сырые параметры запуска, UTM, адреса страниц и идентификаторы людей. Свойство без правила отбрасывается на клиенте и ещё раз на сервере. Событие, которое пишет только сервер (`gate`, `gate_pass`, `channel_join`), клиент прислать не может: оба списка его отклоняют.

Человек без подписки получает 403 от `track` (его вызывает `member()`). Для экрана замка есть отдельный маршрут `track_locked`: проверка подписи Telegram, своя квота 30 запросов в минуту, только `gate_view`, `gate_subscribe_click`, `gate_check`. Клиентская функция: `trackLocked` в [`src/lib/api.ts`](../../src/lib/api.ts).

## Где лежат данные

| Таблица | Что | Срок хранения |
| --- | --- | --- |
| `public.events` | Все события ниже | 180 дней, `prune_old_events` ([миграция](../../supabase/migrations/20261203090000_events_retention.sql)) |
| `public.acquisition` | Первое касание человека: `first_tag`, `first_code`, `first_route`, `first_seen_at`, `gate_seen_at`, `subscribed_at` | Без срока, удаляется вместе с аккаунтом |
| `public.bot_contacts` | Нажавшие START в боте, новые и давние: первая метка, код, вид маршрута, `started_at`, `last_start_at`, `starts` | Без срока |
| `public.ad_links` | Реестр кодов кампаний: канал, кампания, группа, креатив, маршрут, посадка | Без срока |
| `public.payments` | Оплаты и возвраты, правда о деньгах | Без срока |

Последние три таблицы и функции записи добавляет [миграция `og_acquisition`](../../supabase/migrations/20261210143500_og_acquisition.sql). Доступ только у `service_role`, RLS включён. Не храним IP, user agent, сырые UTM, `fbclid` и сырой параметр запуска. Маршрут хранится без `_r<id>` и `_st<id>`: это Telegram ID других людей.

## События

Статус «пишется» значит, что вызов есть в коде. «Зарегистрировано» значит, что оба списка уже принимают событие, а вызов добавит следующий пакет.

| Событие | Кто пишет | Когда | Свойства | Где отчёт | Статус |
| --- | --- | --- | --- | --- | --- |
| `open` | Сервер, `boot` | Каждый вход подписчика | `platform`, `theme` | `analytics_summary`: активные, D1, D7 | пишется |
| `gate` | Сервер, `boot` через `og_gate_seen` | Человек упёрся в замок, не чаще раза в сутки | `tag`, `code` этого входа | SQL ниже, `acquisition.gate_seen_at` | пишется |
| `gate_pass` | Сервер, `boot` через `og_gate_pass` | Первый вход после замка | `tag`, `code` этого входа | SQL ниже | пишется |
| `channel_join` | Сервер, вебхук `chat_member` | Вступление в канал человека, который уже открывал приложение | `code`, если ссылка-приглашение названа кодом | SQL ниже | пишется |
| `referral` | Сервер, `boot` | Приглашённый прошёл замок, пригласивший получил награду | `by` | Нет, только SQL | пишется |
| `lesson_open` | Сервер, `lesson` | Открыт урок или новость | `lesson_id` | `analytics_summary`, `discovery_summary` | пишется |
| `lesson_done`, `story_done` | Сервер, `complete` | Урок или история пройдены | `score`, `total`, `xp`, `answers` | Нет: `analytics_summary` считает таблицу `progress` | пишется |
| `daily` | Сервер, `daily` | Получен бонус дня | `streak`, `xp`, `froze` | Нет, только SQL | пишется |
| `like` | Сервер, `like` | Поставлен лайк | `lesson_id` | Нет: отчёт берёт счётчик `lessons.likes` | пишется |
| `course_request` | Сервер | Заявка на курс | `course` | Нет, только SQL | пишется |
| `invoice` | Сервер | Выставлен счёт в Stars | `course` или `catchup`, `stars` | Нет, только SQL | пишется |
| `purchase` | Сервер, вебхук оплаты | Оплата прошла | `course` или `catchup`, `stars` | Нет: отчёты берут таблицу `payments` | пишется |
| `refund` | Сервер | Возврат звёзд | `course`, `stars` | Нет: отчёты берут таблицу `payments` | пишется |
| `advent_open` | Сервер | Открыта дверь адвента | `season`, `day`, `kind`, `score`, `late` | Нет, только SQL | пишется |
| `share`, `copy`, `story_open`, `theme`, `lab`, `catchup` | Клиент, `track` | Поделиться, копирование, история, тема, лаборатория, догнать дверь | до 300 знаков JSON | `share` и `story_open` в `analytics_summary`, `catchup` в пульсе адвента, остальные только SQL | пишется |
| `client_error` | Клиент, `track` | Ошибка интерфейса | `kind`, `code`, `route` | «Аналитика», ошибки за 24 часа и 7 дней | пишется |
| `discovery_open` | Клиент, `track` | Первый вход в интерфейс за запуск | `source` | `discovery_summary.sources` | пишется |
| `guide_open`, `guide_copy`, `guide_try`, `guide_feedback` | Клиент, `track` | Бесплатные разборы | `guide_id`, `content_version`, `source`, `useful` | `discovery_summary` | пишется |
| `warmup_open` | Клиент, `track` ([Warmup.tsx](../../src/screens/home/Warmup.tsx)) | Открыт экран разминки | `source` | SQL ниже | пишется |
| `warmup_finish` | Клиент, `track` | Разминка пройдена до результата | `source`, `score`, `total` | `discovery_summary.activation` | пишется |
| `blog_save` | Клиент, `track` | Новость сохранена или убрана | `saved`, `lesson_id` | Пока нет в отчёте | пишется |
| `course_view`, `course_preview`, `checkout_start`, `checkout_result` | Клиент, `track` | Программа курса, пробный урок, начало и итог оплаты | `course_id`, `status`, `lesson_id` | `discovery_summary.courses` | пишется |
| `contact` | Клиент, `track` | «Написать автору» на витрине для бизнеса | `source: business` | Пока нет в отчёте | пишется |
| `gate_view` | Клиент, `track_locked` | Показан экран замка | `source`, `route` (вид входа) | SQL ниже | зарегистрировано, вызов в P0-06 |
| `gate_subscribe_click` | Клиент, `track_locked` | Нажата «Подписаться на канал» | `source` | SQL ниже | зарегистрировано, вызов в P0-06 |
| `gate_check` | Клиент, `track_locked` | Нажата «Я подписался» и пришёл ответ | `source`, `result`: ok, locked, unavailable, error | SQL ниже | зарегистрировано, вызов в P0-06 |
| `news_open` | Клиент, `track` | Публикация открыта из ленты | `source`, `lesson_id`, `section`, `card`, `position` | Пока нет в отчёте | вызов в клиенте |
| `news_read_complete` | Клиент, `track` | Видимая область достигла конца текста | `source`, `lesson_id`, `section` | Пока нет в отчёте | вызов в клиенте |
| `news_read_end` | Клиент, `track` | Ранее предусмотренное имя для конца новости | `source`, `lesson_id` | Пока нет в отчёте | принимается для совместимости, клиент отправляет `news_read_complete` |
| `news_practice_click` | Клиент, `track` | Переход из публикации в практику или программу курса | `source`, `lesson_id`, `course_id` или `course_key`, `kind`, `section` | Пока нет в отчёте | вызов в клиенте |
| `news_next_click` | Клиент, `track` | Открыта следующая публикация | `source`, `lesson_id`, `next_id`, `section` | Пока нет в отчёте | вызов в клиенте |
| `news_source_click` | Клиент, `track` | Открыт первоисточник новости | `source`, `lesson_id`, `position` | Будет в P1-16 | зарегистрировано |
| `course_card_view` | Клиент, `track` | Карточка курса показана на главной | `source`, `course_id` или `course_key` | Будет в P1-12 | зарегистрировано |
| `invite_sent` | Клиент, `track` | Отправлено приглашение | `source`, `surface`: warmup, guide, lesson, course, profile, rating, advent, news, home | Пока нет | зарегистрировано |
| `reminder_optin` | Клиент, `track` | Включены или выключены напоминания | `source`, `enabled` | Пока нет | зарегистрировано |
| `shortcut_add` | Клиент, `track` | Добавление ярлыка на экран | `source`, `result`: added, failed, unsupported | Пока нет | зарегистрировано |
| `perf_vitals` | Клиент, `track` | Замер скорости | `source`, `metric`: lcp, inp, cls, fcp, ttfb, `value`, `rating` | Будет в P1-14 | зарегистрировано |

Строки не в `events`:

| Запись | Кто пишет | Когда |
| --- | --- | --- |
| `acquisition` | Сервер, `loadUser` через `og_acquisition_first_touch` | Один раз при создании строки `users`. Метка и код из `boot` (`src`, `k`). Если их нет, берутся из `bot_contacts` (нажал START, а открыл приложение кнопкой меню). Повторный вход с другой меткой ничего не меняет |
| `acquisition.gate_seen_at` | `og_gate_seen` | Первый раз, когда человек упёрся в замок |
| `acquisition.subscribed_at` | `og_gate_pass` | Первый вход в приложение, с замком или без |
| `bot_contacts` | Вебхук `/start` через `og_bot_start` | Каждый START: первая метка, код и вид маршрута остаются, `starts` растёт |

## Источники

`source` в клиентских событиях: место внутри приложения (`home`, `free_start`, `guide_next`, `blog`, `post`, `course`), вход по ссылке Telegram (`telegram_guide`, `telegram_post`, `telegram_course`), площадка из метки (`instagram`, `facebook`, `telegram_channel`, `telegram_ads`, `author_page`, `youtube`, `tiktok`), `unknown` для незнакомой метки и `direct` для всего остального. Список меток один: [`supabase/functions/_shared/entry-sources.ts`](../../supabase/functions/_shared/entry-sources.ts).

## Определения

- **Новый человек**: строка `users` создана в периоде. Первое касание в `acquisition`.
- **Дошёл до бота**: строка в `bot_contacts`, а строки `users` нет или она появилась не раньше первого START. Человек мог не открыть приложение. Давние пользователи, нажавшие START после выпуска, тоже попадают в `bot_contacts`: у них `users.created_at` раньше `started_at`.
- **Упёрся в замок**: `acquisition.gate_seen_at` не пуст.
- **Прошёл замок**: событие `gate_pass` или `acquisition.subscribed_at` у того, кто видел замок.
- **Активирован**: `guide_try` или `warmup_finish` в первые 7 дней после создания аккаунта. Так считает `discovery_summary.activation.attempted`.
- **Покупатель**: строка в `payments` с `course_id`, без возврата и без ожидания возврата. Клиентское `checkout_result: paid` покупкой не считается.

## Отчёты

- «Аналитика» в админке (`src/screens/Analytics.tsx`): `analytics_summary` и `discovery_summary`. Блок «Откуда пришли новички» пока считает только `discovery_open`, то есть тех, кто прошёл замок.
- Отчёт по кампаниям со стоимостью шагов появится в пакете P1-16. До него используй запросы ниже в SQL Editor Supabase. Поменяй даты в первой строке. Запросы проверяет [`tests/acquisition-database.test.mjs`](../../tests/acquisition-database.test.mjs).

Воронка по первому касанию:

```sql
with period as (select timestamptz '2026-12-15' as since, timestamptz '2027-01-01' as till),
cohort as (
  select a.user_id, coalesce(a.first_code, a.first_tag, 'без метки') as source, a.first_seen_at, a.gate_seen_at, a.subscribed_at
  from public.acquisition a, period
  where a.first_seen_at >= period.since and a.first_seen_at < period.till
)
select c.source,
  count(*) as new_users,
  count(*) filter (where c.gate_seen_at is not null) as saw_gate,
  count(*) filter (where c.gate_seen_at is not null and c.subscribed_at is not null) as passed_gate,
  count(*) filter (where exists (
    select 1 from public.events e
    where e.user_id = c.user_id and e.name in ('guide_try', 'warmup_finish')
      and e.created_at >= c.first_seen_at and e.created_at < c.first_seen_at + interval '7 days')) as activated_7d,
  count(*) filter (where exists (
    select 1 from public.payments p
    where p.user_id = c.user_id and p.course_id is not null and p.refunded_at is null and not p.refund_pending)) as buyers
from cohort c
group by c.source
order by new_users desc;
```

Дошли до бота и открыли приложение. Первый START после выпуска нажимают и давние пользователи, поэтому они идут отдельной колонкой `already_users` и не попадают в `new_in_bot`:

```sql
with period as (select timestamptz '2026-12-15' as since, timestamptz '2027-01-01' as till)
select coalesce(b.first_code, b.first_tag, 'без метки') as source,
  count(*) filter (where u.id is null or u.created_at >= b.started_at) as new_in_bot,
  count(*) filter (where u.created_at >= b.started_at) as opened_app,
  count(*) filter (where u.created_at < b.started_at) as already_users,
  sum(b.starts) as start_presses
from public.bot_contacts b
cross join period
left join public.users u on u.id = b.user_id
where b.started_at >= period.since and b.started_at < period.till
group by 1
order by new_in_bot desc;
```

Поведение на замке (после P0-06):

```sql
with period as (select timestamptz '2026-12-15' as since, timestamptz '2027-01-01' as till)
select e.name, coalesce(e.props->>'result', '') as result, count(*) as events, count(distinct e.user_id) as people
from public.events e, period
where e.name in ('gate', 'gate_view', 'gate_subscribe_click', 'gate_check', 'gate_pass', 'channel_join')
  and e.created_at >= period.since and e.created_at < period.till
group by 1, 2
order by 1, 2;
```

## Как добавить событие

1. Название глаголом в прошедшем смысле или существительным с подчёркиванием, до 30 знаков: `news_read_end`.
2. Свойства только из коротких известных значений: номер, ключ курса, перечисление, логическое значение. Никакого текста человека.
3. Правило свойств в обоих списках, строка в тесте `tests/discovery-events.test.mjs`, строка в этой таблице.
4. Если событие пишется до подписки, добавь его в `lockedEventNames` и `LOCKED_EVENT_NAMES`, иначе `track` ответит 403.
5. Сервер принимает новое имя только после выпуска Edge `api`. До выпуска старый сервер молча отбросит событие: интерфейс от этого не ломается.
