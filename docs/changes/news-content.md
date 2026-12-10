# Пакет news-content: 10 опубликованных новостей по стандарту NEWS v2

Ветка `claude/news-content`, база `8ce0dc8` (main с пакетами `news-format` и `news-ui`). Основание: жалоба владельца «все новости это каша, лажа, везде источники, мало картинок». Интерфейс и валидатор уже исправлены, но 10 опубликованных новостей (`content/news/2026-11-07.json` и `2026-11-16.json`, они же в production-базе) остались в старом виде: шаблонные подзаголовки «Идея для практики OG» и «Важные границы», оговорки «это наш пример, не измеренный результат», ISO-даты в тексте, ссылки-источники в теле, обращение на «вы». Это пункт P2-1 прожарки новостей.

## Что сделано

1. **Новые тексты** в `content/news/rewrites/2026-12-10.json`: 10 записей `{match, new}`.
   - `match`: точные `old_title`, `old_subtitle` и SHA-256 старого `body` из `content/news`. Тест сверяет их с файлами.
   - `new`: `title`, `subtitle`, `body`, `category`, `minutes`, `editorial`. Обложка, эмодзи, ID и дата публикации в файл не входят и не меняются.
   - Факты только из старых текстов этих же новостей, ничего из памяти или интернета. Осторожные формулировки сохранены по смыслу, но собраны одной строкой в «Доступ» («общая доступность и дата запуска не подтверждены», «готовность прототипа к реальным пользователям Google не обещает»).
   - Все 10 в формате `brief`: для разбора нужны 1-3 настоящих кадра продукта, а их нет. Скелет: заголовок, лид, «Что нового» 3-4 пункта, «Доступ», «Зачем тебе». Ни одного шаблонного подзаголовка, ISO-даты, длинного тире, ссылки в теле и «вы».
   - Убрано из старых текстов: разделы «Идея для практики OG», «Важные границы», «Статус важен», «Не путать», «Редакционный вывод», строки «Дата события» и «Сверка первоисточника», ссылки «Первоисточник», «Официальный анонс», «Анонс OpenAI». Строка о сбое подключения Claude Meetings 16 ноября убрана: это статус сервиса на дату проверки, а не факт анонса (по стандарту её место в `outdated_note` после проверки).
   - `editorial`: `kind: update`, `format: brief`, `publisher` и `sources[].title` по имени издателя (Google, Anthropic, OpenAI, ElevenLabs) с прежним URL, `event_on` как было, `checked_on`, `review_due` и `reviewer` как было (факты заново не сверялись). `offer: true` у Google Vids (бесплатный лимит). Обложки: 4 внешних кадра Google и Anthropic `official_hero` с `cover_credit` по издателю и `cover_source_url` = прежний адрес; 6 GIF из `public/news` `brand_template` с `cover_credit: OG CRE8R`.
   - Практика у 8 из 10, только уроки из `content/ai-practice-2026-10-25/paths.json`, их проверяет тот же `practice_unknown`. Без практики Guided Learning и ChatGPT Wallet: подходящего урока в программе нет, ридер показывает прежние рекомендации курсов.
2. **Тип обложки `brand_template`** (`_shared/news-text.ts`). Слайды 16 ноября нарисованы нами, а стандарт требует официальный кадр. Чтобы переписанная новость прошла формат и не врала подписью «Кадр: Anthropic», добавлен тип фирменной обложки:
   - формат (`newsFormatIssues`) его принимает, `newsFormatWarnings` выдаёт предупреждение `cover_brand_template`;
   - `scripts/publish-news.mjs` останавливает новую публикацию с `brand_template` кодом `cover_brand_template`: новые новости по-прежнему только с официальным кадром;
   - ридер подписывает такую обложку «Обложка: OG CRE8R», а не «Кадр»; в редакторе появился пункт «Фирменная обложка OG (только старые новости)», подсказка подписи учитывает тип;
   - нормализатор `editorial.ts` принимает тип; стандарт `NEWS-FORMAT.md` описывает его в разделе 4 и в таблице кодов.
3. **`scripts/news-rewrite.mjs`**: адресное переписывание опубликованных новостей.
   - Подключение как у `publish-news.mjs`: Supabase CLI `db query --linked`, `RELEASE_PROJECT_REF=dcdepwdxvadhludnubis`, временный SQL в `test-results/news-publisher/`, в вывод только коды ошибок. Новых зависимостей нет, миграция не нужна: SQL собирается в скрипте.
   - До любой сети и базы проверяет файл: форму записей (лишнее поле в `new`, например `cover_url`, это ошибка), формат NEWS v2, пост в канал (`telegram_preview`), `batch_template`, время чтения, нормализатор `editorial` (поля, которые API выбросил бы при сохранении, не пишутся), `event_on`, ссылки источников, урок практики, совпадение с курсами, обращение на «вы». Ошибки приходят все сразу: `news_rewrite_format:<коды>` с номером записи.
   - `--dry-run` (по умолчанию) только читает: стандалон-новости (`kind = lesson`, `course_id is null`) с заголовком из файла, хеши их тел (сами тела из базы не выходят) и квитанции. По каждой записи печатает ID, статус, заголовок и лид «было → стало» и пост в канал через `newsTelegramPost`. Тексты других уроков и секреты не печатает.
   - Статусы: `matched`, `already_applied`, и требующие человека `hash_mismatch` (новость правили в редакторе), `subtitle_changed`, `ambiguous`, `changed_after_rewrite`, `not_found`.
   - `--apply`: одна транзакция с advisory-блокировкой; строки блокируются `for update`, у каждой заново сверяются заголовок, лид, хеш тела и то, что это самостоятельная новость. Если хоть одна изменилась после чтения, ничего не пишется, ответ `conflict` со списком ID. Иначе обновляются только `title`, `subtitle`, `body`, `category`, `minutes`, `editorial` и `updated_at` у совпавших строк и пишется квитанция `news-rewrite:receipt:<SHA-256 записи>` (ID, хеши старого и нового тела, файл, время; без текстов), как `news-automation:receipt:*` у публикации. Повторный `--apply` ничего не пишет (`nothing_to_apply`).
   - `--ids`: ID уже переписанных новостей и готовые тела `{"mode":"refresh_news","ids":[...]}` до 10 ID в каждом.
4. **Тесты** `tests/news-rewrite.test.mjs` в группе `test:news` (12 тестов) на PGlite, как `tests/news-publish.test.mjs`: все 10 текстов проходят валидатор, предупреждения перечислены; старые хеши, лиды и заголовки совпадают с `content/news`; `editorial` сохраняет событие, проверку и URL источника; в новых текстах нет ISO-дат, U+2014 и U+2013, ссылок, шаблонных подзаголовков, «вы/ваш» и повелительного «-те»; файл проверяется до базы; dry-run только читает и не печатает чужие тексты; `--apply` меняет 10 строк и не трогает ID, дату, обложку, эмодзи, лайки, просмотры, соседнюю новость и урок курса с тем же заголовком; повторный `--apply` и `--ids` идемпотентны; несовпадение хеша оставляет строку как есть; гонка (правка или удаление строки между чтением и записью) не меняет ничего; лид, дубли, отсутствие и правка после переписывания; CLI без проекта. В `news-format`, `news-publish` и `post-navigation` добавлены проверки `brand_template`.
5. **Документы**: раздел «Переписать опубликованные новости» в `docs/NEWS-PUBLISHING.md` с командами и таблицей «что делать при несовпадении», ссылка из `docs/NEWS-AUTOMATION.md`, `brand_template` в `docs/editorial/NEWS-FORMAT.md`.

## Итог валидатора по 10 текстам

Проверка `validateRewrites` на 10 декабря 2026: `newsFormatIssues`, `telegram_preview`, `batch_template`, время чтения, нормализатор, `practice_unknown`, совпадение с курсами, обращение на «вы». **Ошибок 0.** Знаки: заголовок / лид / слова.

| № | Было | Стало | Рубрика | Знаки | Обложка | Практика | Предупреждения |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | В Google Vids заявлены три бесплатных ИИ-видео в месяц | Google Vids даёт три бесплатных ИИ-ролика по 15 секунд в месяц | Контент и визуалы | 62 / 107 / 70 | official_hero | media/block-5 | review_due_passed, cover_not_self_hosted |
| 2 | Google показал создание прототипа приложения по рисунку | Gemini превращает фото эскиза в прототип приложения в Canvas | Код и агенты | 60 / 112 / 88 | official_hero | coding/block-7 | review_due_passed, cover_not_self_hosted |
| 3 | Google расширяет Guided Learning для обучения | Google выводит Guided Learning в Classroom по всему миру и переносит его в поиск | Работа и команды | 80 / 113 / 89 | official_hero | нет | review_due_passed, cover_not_self_hosted |
| 4 | Anthropic изучила 207 тысяч исследовательских сессий с Claude | Anthropic разобрала 207 тысяч исследовательских сессий с Claude и Claude Code | Исследования | 77 / 157 / 76 | official_hero | text/block-2 | review_due_passed, cover_not_self_hosted |
| 5 | Claude Meetings: работа начинается прямо на созвоне | Claude вошёл в Google Meet и собирает документ прямо на созвоне | Работа и команды | 63 / 168 / 88 | brand_template | media/block-6 | review_due_passed, cover_brand_template |
| 6 | ChatGPT Wallet: покупка через агента, подтверждение за человеком | В ChatGPT Wallet агент оформляет покупку, а оплату подтверждаешь ты | Код и агенты | 67 / 146 / 98 | brand_template | нет | review_due_passed, cover_brand_template |
| 7 | Gemini 4 Hydrogen: быстрый исполнитель для ежедневных задач | Google выпустила Gemini 4 Hydrogen для быстрой работы с кодом и инструментами | Модели | 77 / 162 / 98 | brand_template | foundations/foundations-compare | review_due_passed, cover_brand_template |
| 8 | Gemini Decisions API: выбрать вариант вместо длинного ответа | Gemini Decisions API выбирает вариант из списка вместо развёрнутого ответа | Код и агенты | 74 / 160 / 82 | brand_template | automation/automation-canvas | review_due_passed, cover_brand_template |
| 9 | Claude for Manufacturing: от заявки до черновика отчёта | Anthropic выпустила плагин Claude for Manufacturing с 17 навыками для производства | Работа и команды | 82 / 152 / 86 | brand_template | foundations/block-connections | review_due_passed, cover_brand_template |
| 10 | ElevenLabs Routines: работа до звонка и после него | ElevenLabs анонсировала Routines, чтобы агенты работали до звонка и после него | Код и агенты | 78 / 133 / 89 | brand_template | automation/block-8 | review_due_passed, cover_brand_template |

Предупреждения не блокируют запись:

- `review_due_passed` (10): срок проверки фактов (21 и 23 ноября) прошёл, переписан только текст.
- `cover_brand_template` (6): обложка это фирменный слайд OG, а не кадр продукта.
- `cover_not_self_hosted` (4, считается в dry-run по адресу обложки из базы): кадры Google и Anthropic лежат на их CDN.

Оговорок по счётчику `format_hedges` не больше одной на текст. Пост в канал у всех 10: заголовок, лид, три пункта «Что нового», «Источник: издатель», от 336 до 507 знаков при лимите 1024.

## Решения и отклонения

- **`brand_template` не входит в исходный стандарт.** Задача требует сохранить `cover_url` и пометить 6 обложек этим типом, а валидатор знал только официальные типы. Тип принят форматом, но новая публикация с ним останавливается (`cover_brand_template`), поэтому стандарт «только официальный кадр» для новых новостей не ослаблен.
- **Подпись «Обложка: OG CRE8R»** вместо «Кадр»: на слайде написано «Схема возможностей, не интерфейс продукта», это не кадр.
- **Совпадение строже задачи**: кроме заголовка и хеша тела сверяется и лид (`old_subtitle`). Иначе правка лида в редакторе молча перезаписалась бы. Такой случай получает статус `subtitle_changed`.
- **Эмодзи не меняется**: его нет в списке полей задачи. Посты 16 ноября после `refresh_news` по-прежнему начинаются с «✦».
- **`review_due` не сдвигался**: факты по первоисточникам заново не проверялись, сдвиг дал бы ложное «проверено».
- **Рубрики**: Guided Learning в «Работа и команды» (рубрики про обучение в закрытом списке нет), ChatGPT Wallet и ElevenLabs Routines в «Код и агенты» (агенты и автоматизация), Claude for Manufacturing в «Работа и команды» (бизнес-процессы).
- **Без миграции**: запись идёт SQL из скрипта, как у `publish-news.mjs`. Функция в базе не нужна.
- **`refresh_news` через `pg_net`** в документации: ключ `cron_key` читается в базе и не попадает в терминал и историю команд.

## Как применить в production

1. Слить PR в main после проверок, дождаться выкладки фронтенда на Vercel (подпись «Обложка: OG CRE8R», пункт в редакторе). Старый фронтенд покажет у 6 новостей «Кадр: OG CRE8R».
2. Выпустить Edge `api` (нормализатор принимает `brand_template`) и `news-publisher` (пост NEWS v2, если он ещё не выпущен после пакета `news-format`). Миграции не нужны.
3. Задать `SUPABASE_CLI` (абсолютный путь) и `RELEASE_PROJECT_REF=dcdepwdxvadhludnubis`, из рабочей копии на свежем main:

   ```powershell
   node scripts/news-rewrite.mjs --file content/news/rewrites/2026-12-10.json --dry-run
   ```

   Ожидаемо `counts = {"matched": 10}` и 20 предупреждений (10 `review_due_passed`, 6 `cover_brand_template`, 4 `cover_not_self_hosted`). Прочитать дифф и 10 постов в stderr.
4. Если какая-то запись не `matched`: не применять её вслепую, действовать по таблице «Если запись не совпала» в [публикациях](../NEWS-PUBLISHING.md#если-запись-не-совпала). Остальные записи `--apply` обновит, несовпавшие не тронет.
5. Записать:

   ```powershell
   node scripts/news-rewrite.mjs --file content/news/rewrites/2026-12-10.json --apply
   ```

   Ожидаемо `status: applied`, 10 `updated_ids`. При `conflict` ничего не записано: повторить шаг 3.
6. Проверить: `select count(*) from public.settings where key like 'news-rewrite:receipt:%';` = 10; открыть 2-3 новости в Mini App (лента «Новости», ридер, «Поделиться»).
7. Получить ID для канала:

   ```powershell
   node scripts/news-rewrite.mjs --file content/news/rewrites/2026-12-10.json --ids
   ```

   Для каждого элемента `refresh_batches` (сейчас один, 10 ID) выполнить SQL `net.http_post` к `news-publisher` с `{"mode":"refresh_news","ids":[...]}` из [публикаций](../NEWS-PUBLISHING.md#переписать-опубликованные-новости), затем прочитать `net._http_response` и сверить посты в канале.
8. Откат: обратного режима у скрипта нет, старые тексты не проходят NEWS v2. Если нужно вернуть старую версию, поля `title`, `subtitle`, `body`, `category`, `minutes`, `editorial` (с `event_on`) восстанавливаются из `content/news/<дата>.json` адресным SQL по ID из квитанций, квитанции удаляются, затем снова `refresh_news`. Перед шагом 5 стоит сохранить резервную копию базы по [операциям](../OPERATIONS.md).

## Риски

- **Факты не перепроверены по первоисточникам.** Тексты переписаны из старых версий 7 и 16 ноября; статусы «бета», «только США», «дата запуска не подтверждена» могли устареть. Код проверяет форму, а не правдивость. Перед `refresh_news` стоит открыть 10 источников.
- **«Мало картинок» этим пакетом не решено.** 6 обложек остаются нашими слайдами с подписями «Схема возможностей, не интерфейс продукта» и «Доступность не подтверждена»; картинок в тексте нет ни у одной новости. Нужны официальные кадры: отдельная адресная правка `cover_url` и `cover_kind`.
- 4 внешние обложки лежат на CDN Google и Anthropic (`cover_not_self_hosted`). Обложка Guided Learning 1440×450 (3,2:1) не прошла бы `cover_too_small` у новой публикации; лента обрезает её до 16:9.
- Если `api` не выпущен, сохранение любой из 6 новостей в редакторе вернёт ошибку типа обложки (API пакета `news-format`) или молча выбросит поля NEWS v2 (более старый API).
- Строки в базе могли отличаться от `content/news` (правки в редакторе после 16 ноября). Тогда записи получат `hash_mismatch` или `subtitle_changed` и потребуют ручной сверки; скрипт их не перезапишет.
- `refresh_news` правит уже отправленные посты: подписчики увидят изменённые сообщения без уведомления; у GIF-обложек Telegram заново загружает медиа.
- Эмодзи «✦» у постов 16 ноября остаётся.
- Эвристика «вы/ваш» и повелительного «-те» в скрипте: исключение только «сайте», возможны ложные срабатывания на будущих текстах.

## NOT VERIFIED

- Запуск против production-базы: dry-run, `--apply` и `--ids` через Supabase CLI не выполнялись. SQL проверен только на PGlite (Postgres в WebAssembly): `sha256`, `for update`, advisory-блокировка, временная таблица результата.
- Совпадение хешей с production: проверено только против `content/news/*.json`, а не против строк базы.
- `refresh_news` и вызов через `pg_net` на настоящем канале, вид отредактированных постов в Telegram.
- Обложка Anthropic в ридере: `www-cdn.anthropic.com` недоступен из песочницы, на снимках запасной вид.
- Настоящий Telegram на iOS и Android: снимки только Chromium (Playwright, профиль iPhone 13).
- Факты по первоисточникам (см. «Риски»).

## Проверки

Node 24.22, итоговый код ветки:

- `npm run test:news`: 119 из 119 (было 105; добавлены 12 тестов `news-rewrite` и 2 теста `brand_template`).
- `npx tsc --noEmit`: без ошибок. `npm run lint`: 207 файлов, 0 замечаний.
- `npm run test:all`: код 0, 1372 теста `node:test`, ни одного упавшего; сборка Vite и пререндеры прошли.
- `npm run boundaries`: в этой ветке такого скрипта нет (он в ветке `claude/boundaries`). Проверка границ запущена только на чтение скриптом из той рабочей копии (`check-boundaries.mjs --root <эта ветка> --baseline <её baseline>`) на базе `8ce0dc8` и на итоговом коде: одни и те же 2 нарушения (`_shared/editorial.ts` и `_shared/news.ts` импортируют `_shared/news-text.ts`, появились в пакете `news-format`), новых нет.
- `node scripts/copy-slop.mjs` по файлу переписанных новостей и документам: находок нет, кроме длинного тире в старом лиде `match.old_subtitle` (это точная копия опубликованного текста для сверки).

## Снимки

Сценарий `/tmp/claude-0/s/583934340236/scratchpad/news-content-shots.cjs` на демо-сборке `/tmp/claude-0/s/583934340236/scratchpad/dist-news-content` (iPhone 13, 390 px, светлая и тёмная тема). В localStorage демо подставлены 10 новостей с применёнными записями файла (как после `--apply`: новые поля, прежние обложка и эмодзи), даты событий сдвинуты к сегодняшнему дню. Обложки отдаются через `page.route`: GIF из `public/news`, кадры Google из локальной копии; CDN Anthropic отвечает 404. `OLD=1` подставляет опубликованные версии для сравнения. Демо в репозитории не менялось.

Файлы в `/tmp/claude-0/s/583934340236/scratchpad/shots/`:

- после: `news-content-after-feed*.png` (лента, три прокрутки), `news-content-after-post-{meetings,wallet,vids,research}*.png` (ридер и прокрутка), то же с суффиксом `-dark`;
- до: `news-content-before-*.png`.

Что видно: каждая новость читается как у The Rundown: заголовок с сутью, лид, одна строка «Источник: Anthropic ↗», «Что нового» списком, «Доступ» одной строкой, «Зачем тебе», затем практика. Ридер короче на 16-22%: Claude Meetings 2376 → 1887 px, ChatGPT Wallet 2338 → 1952, Google Vids 2124 → 1666, исследование Anthropic 1958 → 1561. Подписи: «Обложка: OG CRE8R» у фирменных слайдов, «Кадр: Google» у кадра Vids. Ссылок в тексте ноль (было: «статус сервиса» у Claude Meetings). Горизонтальной прокрутки нет, ошибок страницы нет.

## Файлы

- Новые: `content/news/rewrites/2026-12-10.json`, `scripts/news-rewrite.mjs`, `tests/news-rewrite.test.mjs`, этот файл.
- Изменены: `supabase/functions/_shared/news-text.ts`, `supabase/functions/_shared/news-format.ts`, `supabase/functions/_shared/editorial.ts`, `scripts/publish-news.mjs`, `src/screens/Post.tsx`, `src/screens/AdminEditor.tsx`, `tests/news-format.test.mjs`, `tests/news-publish.test.mjs`, `tests/post-navigation.test.mjs`, `package.json` (тест в `test:news`), `docs/NEWS-PUBLISHING.md`, `docs/NEWS-AUTOMATION.md`, `docs/editorial/NEWS-FORMAT.md`.
- Не тронуты: `docs/ROADMAP-2026-11-07.md`, `docs/STATUS.md`, `AGENTS.md`, миграции, `content/news/2026-11-07.json` и `2026-11-16.json` (история опубликованного), эталоны `content/news/_examples/`.
