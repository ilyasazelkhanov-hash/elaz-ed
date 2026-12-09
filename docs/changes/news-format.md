# Пакет news-format: стандарт новостей NEWS v2, валидатор, пост в канал и шаринг

Ветка `claude/news-format`, база `main` 5637788 (9 декабря 2026). Основание: жалоба владельца «все новости это какая-то каша, лажа, везде зачем-то источники, мало картинок» и прожарка новостей (находки NEWS-2, NEWS-3, NEWS-5, NEWS-16, часть NEWS-4 и NEWS-13; пакеты P0-1, P0-2, P0-4 и валидация P1-3).

## Что сделано

1. **Модуль формата** `supabase/functions/_shared/news-format.ts`: чистые функции без Deno/Node/DOM API, импортируются из Node, Edge и фронтенда. `newsFormatIssues(draft)` возвращает все замечания сразу: `{code, field, message}` на русском. Правила: `format_iso_date`, `format_dash`, `format_banned_phrase`, `format_source_in_body`, `format_length` (brief 60-180 слов, explainer 250-600), `format_template_heading`, `format_hedges` (не больше 2), `format_lead` (60-220 знаков, законченное предложение, не с даты), `format_bullets` («Что нового» 3-5 пунктов до 120 знаков), `format_structure` («Доступ» и «Зачем тебе»), `format_inline_image`, `cover_credit_required`, `cover_kind`, `source_title_generic`, `category_unknown` (закрытый список «Модели», «Контент и визуалы», «Код и агенты», «Работа и команды», «Исследования»). `newsBatchFormatIssues` проверяет `batch_template`.
2. **Лёгкий модуль** `_shared/news-text.ts`: константы форматов и типов обложки, разбор подзаголовков, первого списка и названия источника. Его импортирует `news.ts`, поэтому в основной бандл не попадают валидатор и нормализатор (App +0,6 КБ gzip, бюджет `perf-budget` пройден).
3. **`scripts/publish-news.mjs`**:
   - сняты `visible_source_required` и `visible_event_date_required`; URL источника и ISO-дата в теле теперь ошибки формата;
   - ошибки формата блокируют публикацию до любой сети и базы: `news_format:<коды>` и массив `issues` с номером новости, полем и пояснением; CLI печатает их в JSON ошибки;
   - `telegram_preview`: пост до 1024 знаков, без ссылок, не меньше двух предложений;
   - `practice_unknown`: урок `editorial.practice` должен быть в корпусе курсов;
   - `cover_too_small` по размерам из уже скачанных байт (JPEG, PNG, WebP VP8/VP8L/VP8X, GIF): ширина от 1200 px (GIF от 800 px), соотношение 1,6-1,92; `verifyNewsImage` теперь возвращает `width`/`height`;
   - `cover_not_self_hosted` и `inline_image_not_self_hosted` только предупреждения (Storage недоступен);
   - dry run возвращает `warnings` и `telegram_previews` и печатает читаемое превью постов в stderr (stdout остаётся одним JSON);
   - дедупликация, курс-гард, проверка байтов и SSRF, атомарность, квитанции и ритм не менялись.
4. **Нормализатор** `_shared/editorial.ts` (его же реэкспортирует `src/lib/editorial.ts`) принимает необязательные `format` (`brief`/`explainer`), `publisher`, `cover_credit`, `cover_kind`, `cover_source_url`, `practice {course_key, lesson_key, cta}`, `offer` и `event_on`. Старые статьи без этих полей нормализуются как прежде (тест на опубликованных метаданных). `event_on` добавлен, потому что скрипт уже пишет его в `editorial`, а сохранение в редакторе его теряло.
5. **Пост в канал** `_shared/news.ts`: заголовок, лид целиком (до 220 знаков), до трёх пунктов первого списка («Что нового»), строка «Источник: <издатель>». Издатель из `editorial.publisher`, затем из названия источника, затем по известному хосту (anthropic.com, claude.com → Anthropic, blog.google → Google, openai.com → OpenAI и др.), иначе хост. Ссылка только в inline-кнопке «Читать в OG», строки «Читать полностью: URL» больше нет. Старые статьи без списка: лид и целые предложения тела, без служебных строк, подзаголовков, абзацев-ссылок и подписей ссылок; ISO-даты словами; абзац сразу под подзаголовком сохраняется (раньше вылетал вместе с заголовком). Шаринг: заголовок и лид без хвоста с длинным тире.
6. **Edge-совместимость**: `news-publisher` и `newsRefresh` подписывают кнопку «Читать в OG»; `refresh_news` загружает `emoji` и `editorial`, чтобы правка поста не меняла эмодзи и строку источника; `api` `share_message` загружает `editorial`, кнопка «Читать в OG». Все вызовы `newsTelegramPost` уже прикрепляют кнопку со ссылкой, поэтому ссылка из текста не теряется.
7. **Редактор** `src/screens/AdminEditor.tsx`: для публикации с типом «Изменение функций» под текстом блок «Стандарт новостей · замечаний: N» с названием поля и пояснением; сохранение не блокируется. Чипы рубрик для новости только из закрытого списка. В «Первоисточники и проверка» поля «Формат новости», «Чей кадр на обложке», «Тип обложки». Если старый API отбросил новые поля, редактор говорит об этом, а не «Сохранено» (`newsFieldsMatch`, по образцу `outdatedNoticeMatches`).
8. **Документы для ИИ-авторов**: новый главный стандарт `docs/editorial/NEWS-FORMAT.md` (форматы, скелет, заголовок и лид, картинки, источник, даты, запреты, рубрики, практика, пост в канал, таблица кодов, чек-лист, три эталона было/стало с превью поста). `docs/NEWS-AUTOMATION.md` переписан по-русски: правило «Do not use a fixed sequence of headings» и требование ISO-даты и URL в теле удалены, технические разделы о дублях, обложках, квитанциях и атомарности сохранены и дополнены. `docs/NEWS-PUBLISHING.md` описывает новый пост, шаринг и `refresh_news`. В `content/news-assets/README.md` слайды 16 ноября помечены историческими.
9. **Эталоны** `content/news/_examples/`: `brief-claude-meetings.json` (пример из раздела 6.3 прожарки), `brief-google-vids.json` (бесплатный лимит, `offer`, `cover_source_url`), `explainer-gemini-hydrogen.json` (разбор с кадром). Факты только из `content/news/2026-11-07.json` и `2026-11-16.json`. Адреса обложек и кадра это плейсхолдеры `https://elaz-ed.vercel.app/news/placeholder/...`, они перечислены в `content/news/_examples/README.md`.

## Решения и отклонения от спецификации

- **`batch_template` не считает скелет**: стандарт сам задаёт «Что нового / Доступ / Зачем тебе», поэтому сравниваются только свои подзаголовки сверх скелета. Иначе любые три короткие новости были бы «шаблоном».
- **`format_structure`** добавлен сверх таблицы раздела 7: без него скелет «Доступ / Зачем тебе» из спецификации никто не проверял бы.
- **Соотношение обложки 1,6-1,92** вместо 1,6-1,9: официальные hero-кадры 1200x630 (1,905) это стандарт og:image. GIF из демо принимаются от 800 px: анимация ограничена 2 МиБ.
- **`cover_too_small` проверяет `runPublisher`**, а не `verifyNewsImage`: проверка байтов осталась форматной (тесты GIF 1x1), а размер проверяется над её результатом.
- **Формат по умолчанию `brief`**, если `editorial.format` не указан.
- **Короткая новость**: подзаголовки только «Что нового» и «Доступ» (как в 6.1), «Зачем тебе» строкой `Зачем тебе: ...`.
- **Пункт «Что нового» до 120 знаков** проверяется валидатором, чтобы пост в канал никогда не резал пункт.
- **Оговорки** считаются по списку маркеров (`HEDGE_MARKERS` в `news-format.ts`): «не гарантир», «не означает», «наш вывод», «самостоятельно», «осторожно» и др. Это эвристика; список правится в одном месте.

## Изменённые тесты старого поведения

- `tests/news-publish.test.mjs`: фикстуры переписаны в формат NEWS v2 (раньше тело было «Дата события: ...» + 100 слов + URL); проверка `visible_source` заменена на `format_source_in_body`, `format_iso_date`, `category_unknown`; дубли в пакете проверяются по конкретной причине; копия курса для курс-гарда теперь валидная по формату короткая новость со 110 словами урока. Добавлены тесты размеров обложки, превью и предупреждений, практики, списка замечаний, `batch_template`.
- `tests/gif-image.test.mjs`: результат `verifyNewsImage` включает `width`/`height`.
- `tests/news-summary.test.mjs`: «пост содержит видимую прямую ссылку» заменено на «ссылка только в кнопке»; добавлены пост по стандарту, чистота постов всех эталонов и 10 опубликованных новостей, откат для старых, издатель.
- `tests/news-worker.test.mjs`: текстовый откат проверяет ссылку в кнопке «Читать в OG», а не в тексте.
- `tests/news-refresh.test.mjs`: новый тест вида отредактированного поста и загрузки `emoji,editorial`.
- `tests/api/run.mjs`: prepared share и ручной анонс проверяют ссылку в кнопке; share показывает «Источник: Google».
- `tests/admin-usability.test.mjs`: в окружение рендера добавлены `newsFormatIssues` и `NEWS_CATEGORIES`, новый тест блока замечаний.
- `tests/news-policy.test.mjs`, `tests/editorial.test.mjs`: эталоны не копируют курсы; новые поля нормализатора.
- Новый `tests/news-format.test.mjs` (в группе `test:news`): каждое правило парой «нарушение / чистый текст», эталоны проходят валидатор публикации, 10 опубликованных новостей ловятся на старых проблемах, документ содержит эталоны символ в символ и все коды.

## Файлы

- Новые: `supabase/functions/_shared/news-format.ts`, `supabase/functions/_shared/news-text.ts`, `docs/editorial/NEWS-FORMAT.md`, `content/news/_examples/{README.md,brief-claude-meetings.json,brief-google-vids.json,explainer-gemini-hydrogen.json}`, `tests/news-format.test.mjs`, этот файл.
- Изменены: `scripts/publish-news.mjs`, `supabase/functions/_shared/{editorial.ts,news.ts,newsRefresh.ts}`, `supabase/functions/news-publisher/index.ts`, `supabase/functions/api/index.ts` (одна выборка и подпись кнопки), `src/lib/editorial.ts`, `src/screens/AdminEditor.tsx`, `docs/NEWS-AUTOMATION.md`, `docs/NEWS-PUBLISHING.md`, `content/news-assets/README.md`, `package.json` (тест в `test:news`), тесты из списка выше.
- Не тронуты: лента, ридер, демо, Academy, мастер, миграции, `docs/ROADMAP-2026-11-07.md`, `docs/STATUS.md`, `AGENTS.md`.

## Как проверить

- `npm run test:news`, `npm run test:api`, `npm run test:admin-usability`, `npm run test:roadmap`, `npx tsc --noEmit`, `npm run test:all` (Node 24).
- Превью поста: `node --input-type=module -e "import {telegramPreview} from './scripts/publish-news.mjs';import fs from 'node:fs';console.log(telegramPreview(JSON.parse(fs.readFileSync('content/news/_examples/brief-claude-meetings.json','utf8'))))"`.
- Замечания: `node --input-type=module -e "import {newsFormatIssues} from './supabase/functions/_shared/news-format.ts';import fs from 'node:fs';console.log(newsFormatIssues(JSON.parse(fs.readFileSync('content/news/2026-11-16.json','utf8'))[0]))"`.
- Редактор в демо: временная сборка с `is_admin` в моке, Профиль → Админка → Публикация → тип «Изменение функций». Снимки (iPhone 13, светлая и тёмная, 320 px) в `/tmp/claude-0/s/583934340236/scratchpad/shots/`: `news-format-before-old-warnings.png`, `news-format-before-old-320-warnings.png` (до: замечаний нет), `news-format-after-old-warnings.png`, `news-format-after-old-warnings-end.png`, `news-format-after-old-fields.png`, `news-format-after-old-dark-warnings-end.png`, `news-format-after-old-dark-fields.png`, `news-format-after-old-320-warnings.png` (старая новость Claude Meetings: 14 замечаний), `news-format-after-example-warnings.png` (эталон: «замечаний нет»). Горизонтальной прокрутки нет.

## Результаты проверок

- `npm run test:all` на Node 24.22 (60 запусков: все группы `test:*`, `tsc`, сборка Vite, пререндеры): все прошли, код 0.
- Отдельно: `test:news` 100 из 100, `test:api` 151 из 151, `test:admin-usability` 15 из 15, `test:roadmap` 67 из 67, `test:copy`, `test:lint`, `npx tsc --noEmit`: прошли.
- Бюджет ассетов (`scripts/perf-assets.mjs` + `perf-budget.mjs` на временной сборке): App до 268 614 байт gzip, после 269 178 (+0,2%), бюджет пройден.

## Что требует production

- **Выпуск Edge Functions `api` и `news-publisher`** с обновлёнными `_shared/news.ts`, `_shared/news-text.ts`, `_shared/news-format.ts`, `_shared/editorial.ts`, `_shared/newsRefresh.ts`. До выпуска канал получает посты старого вида, а сохранение новости в редакторе теряет новые поля (редактор об этом предупреждает). Фронтенд можно выкатывать раньше: он работает со старым API.
- **Миграции не нужны.** Новые поля живут в существующем `lessons.editorial jsonb`.
- **Storage не нужен** для этого пакета: загрузка обложек в `news-media` не реализована (см. TODO).
- **Автоматизация Codex**: черновики в старом стиле (ISO-дата и URL в теле, «Официальный анонс», рубрика «Инструменты») теперь отклоняются с `news_format:...`. Автору нужно писать по `docs/editorial/NEWS-FORMAT.md`; это намеренно.
- **Уже отправленные посты** не меняются сами. Привести их к новому виду можно после выпуска `news-publisher` режимом `refresh_news` (до 10 ID за вызов, без новых сообщений). Это решение владельца, в пакете не выполнялось. Переписать тексты 10 опубликованных новостей (P2-1) тоже не входило в пакет.

## Риски

- Эвристики (маркеры оговорок, «общие» названия источника, начало лида с даты) могут дать ложное срабатывание. В редакторе это только подсказка, в CLI ошибка: список правится в `news-format.ts`, тест покажет последствия.
- Старый API + новый фронтенд: у 10 опубликованных новостей в `editorial` уже есть `event_on` (его пишет скрипт). Сохранение любой из них через редактор до выпуска `api` покажет «сервер отбросил поля новости»: поле действительно теряется (так было и раньше, но молча).
- Пост для старых статей стал длиннее на лид; для статей с первым списком-шагами (гайды) в пост попадут первые три шага.
- `isSelfHostedNewsMedia` знает два адреса: `https://elaz-ed.vercel.app/news/` и Storage проекта `dcdepwdxvadhludnubis` (`news-media`). Другой домен фронтенда даст предупреждение.
- До этого пакета: на ширине 320 px нижняя панель редактора обрезает «Опубликовать» (видно и на снимке до). Не исправлялось: вне пакета.

## TODO и что не сделано

- **Загрузка обложки в Storage** (P1-3): при `--publish` сохранять уже скачанные байты в `news-media/<ГГГГ-ММ-ДД>/<slug>.<ext>`, писать свой `cover_url`, исходный адрес в `cover_source_url`. Пока `cover_not_self_hosted` только предупреждение.
- Картинки в теле проверяются по форме (https, alt, подпись), их байты и размеры не скачиваются.
- Ридер и лента (следующий пакет): дата события словами в мете, строка «Источник: X ↗» под лидом вместо коробки «Первоисточники», `figcaption` «Кадр: X», блок практики из `editorial.practice`, общий список рубрик для фильтров ленты (`NEWS_CATEGORIES` пока в `news-format.ts`).
- Записи в `docs/ROADMAP-2026-11-07.md`, `docs/STATUS.md` и строка в `AGENTS.md` «Новости пишутся по docs/editorial/NEWS-FORMAT.md» оставлены интегратору.

## NOT VERIFIED

- Выпуск Edge и вид нового поста в настоящем Telegram (HTML-подпись, маркеры «•», кнопка) не проверены: production недоступен, сообщения не отправлялись. Проверены только тексты, которые функция отдаёт.
- Dry run против настоящей базы и CLI Supabase не запускался; размеры настоящих обложек проверены только на фикстурах и локальных файлах `public/news`.
- Сохранение новых полей через настоящий API не проверено; в демо `adminSave` мока сохраняет черновик как есть.
