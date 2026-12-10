# Зоны репозитория: OG, Academy, мастер, демо и shared

В одном репозитории живут четыре продукта: основной OG CRE8R² (Mini App, новости, курсы OG, оплаты), AI Academy, мастер (Azelkhanov-master и его копия в OG) и демо-режим. Файлы пока не переезжают. Зона файла определяется по пути, а машина проверяет, что зоны не срастаются дальше.

Источник правды для путей и правил: [scripts/zones.mjs](../../scripts/zones.mjs). Проверка: [scripts/check-boundaries.mjs](../../scripts/check-boundaries.mjs). Замороженный долг: [scripts/boundaries.baseline.json](../../scripts/boundaries.baseline.json). Анализ и план: SEPARATION-4, SEPARATION-5, SEPARATION-11, SEPARATION-13 из прожарки «Разделение» от 9 декабря 2026.

## Зоны

| Зона | Что это | Папки и файлы | Когда трогать |
| --- | --- | --- | --- |
| OG | Основной продукт. Зона по умолчанию | всё в `src`, `supabase/functions/api`, `supabase/functions/news-publisher`, `content`, `public`, `scripts`, `tests`, `docs`, что не перечислено ниже | По умолчанию. «Курсы», «курсы OG», «практика» означают курсы OG: `content/ai-practice-2026-10-25`, `src/screens/home/OGPractice.tsx` |
| Academy | AI Academy: каталог 28 программ, уроки, проверки, студия | `src/screens/academy/**` (каталог, программа и книга в `src/screens/academy/catalog`), `src/screens/Academy.tsx`, `src/AcademyPublic.tsx`, `src/lib/academy*.ts` и `src/lib/academy*.tsx` (`academy-entry`, `academy-routes`, `academy-scope`, `academy-materials`), `src/academy.css`, `content/ai-academy/**`, `public/learning/{academy,courses}/**`, `supabase/functions/api/academy*.ts`, миграции с `academy` в имени, `scripts/academy-*`, `scripts/check-multiple-assessments.mjs`, `scripts/course-materials.mjs`, `tests/academy-*`, `tests/api/academy-*`, `docs/ai-academy/**` | Только если владелец прямо написал «Academy» или «Академия» |
| Мастер | Переносимый мастер и его копия в OG (клуб, витрины «Для бизнеса») | `Azelkhanov-master/**`, `src/platform-kit/**`, `src/PlatformSpace.tsx` (адаптер), `server/platform-kit/**`, `supabase/functions/az-master-api/**`, `supabase/functions/_shared/{handler,gateway,crypto,validation,errors,env}.ts`, миграции `*_az_*`, `.platform-kit-og.json`, `public/{platform-assets,showcases}/**`, `tests/platform-*`, `docs/platform-kit/**`, `docs/PLATFORM-KIT.md` | Правки делаются в `Azelkhanov-master` и приходят в копию через `sync-og` |
| Демо | Локальные данные режима `?demo` | `src/lib/mock*.ts` (`mock`, `mockAdvent`, `mockOgPractice`), `src/lib/seed.json`, `src/lib/adventSeed.json`, `src/lib/adventSeasonSeed.json`, `content/ai-academy/demo.sample.json` | Не улучшаем. Не ломаем сборку. Не ссылаемся из production-экранов |
| shared | Чистый код без стора, экранов и сети, общий для интерфейса и Edge | `src/lib/{request-deadline,errors,game,visibility,plain-dashes,emoji}.ts`, `supabase/functions/_shared/{game,reading-time,news,editorial,cover-media,news-policy}.ts`, `supabase/functions/api/client-error-event.ts` | Любая зона, но shared импортирует только shared |

Узнать зону файла: `node scripts/check-boundaries.mjs --zone src/screens/Courses.tsx`.

Маршруты Mini App по зонам (P1-13):

| Адрес | Зона | Экран |
| --- | --- | --- |
| `#/courses`, `#/courses/start/...`, `#/courses/og-practice/...`, `startapp=courses` | OG | вкладка и окно «Курсы» (`src/screens/Courses.tsx`) |
| `#/academy/...`, `startapp=academy`, `academy_<код>`, `course_<код>` | Academy | окно «AI Academy» (`src/screens/academy/CourseWindow.tsx` через `src/screens/Academy.tsx`) |
| старые `#/courses/<код>`, `#/courses/{catalog,directions,courses,read,lessons,assessments,my-learning,projects,library,admin,videos}/...` | Academy | переводятся в `#/academy/...` (`academyRoute` в `src/lib/academy-entry.ts`) |
| `#/academy/demo/...` | Academy, демо | демо Академии из четырёх вводных занятий с локальным прогрессом |
| `/space`, `?platform` | Мастер | только при `VITE_PLATFORM_ENABLED=true` или как витрина `?demo&industry=...`, иначе главная OG (`src/lib/platform-route.ts`) |

## Владельцы данных

Все миграции лежат в одной ленте `supabase/migrations` одного проекта Supabase. Владельца объекта определяет префикс имени.

| Префикс | Зона | Миграции | Хранилище |
| --- | --- | --- | --- |
| `az_*` | Мастер | `20261016195015_az_master.sql`, `20261018120000_az_expansion.sql`, `20261018133000_az_expansion_review.sql`, `20261018140000_az_refund_retry.sql`, `20261018143000_az_early_access.sql` | бакет `az-private` |
| `aa_*`, `academy_*` | Academy | `20261018080000_ai_academy.sql`, `20261018150000_ai_academy_completion.sql`, `20261018170000_ai_academy_files.sql`, `20261028091000_academy_version_policy.sql`, `20261029090000_academy_multiple_checks.sql` | бакет `academy-private` |
| без префикса (`users`, `progress`, `lessons`, `courses`, оплаты, новости, адвент) | OG | `001_init.sql` ... `011_advent_prize_modes.sql` и все остальные миграции | бакет `shares` |

Известные межзонные связи в данных (не удалять как «чужое»):

- API OG вызывает функцию мастера `az_rate_limit` на каждом подписанном запросе (`supabase/functions/api/request-guards.ts`) и в `academy_public`. Если убрать `az_*` из базы, OG ответит 503 на всё. План: своя миграция `og_rate_limit` (SEPARATION-2).
- `boot` и `top` OG при `OG_PLATFORM_ENABLED` читают `az_og_progress_summary` и `az_og_progress_top` (R-86).
- Таблицы `aa_*` ссылаются на `public.users` внешними ключами (R-45), миграции мастера тоже читают `public.users`.
- `20261203090000_events_retention.sql` упоминает `aa_events` только в комментарии: эту таблицу очистка не трогает.

Правила для миграций, которые проверяет машина:

1. Файл без `_az_` в имени не создаёт, не меняет и не удаляет объекты `az_*`, включая индексы, триггеры и политики на таблицах `az_*`.
2. Файл без `academy` в имени не трогает так же объекты `aa_*` и `academy_*`.
3. Миграция мастера создаёт только объекты `az_*`, миграция Academy только `aa_*` и `academy_*`.

Соглашение об именах (машина его не проверяет, зону она определяет по `_az_` и `academy` в имени): новая миграция называется по шаблону `ГГГГММДДччммсс_<зона>_<суть>.sql`, `og_` для OG, `az_` для мастера, `academy_` для Academy. В имени миграции OG не должно быть слов `academy` и `_az_`, иначе проверка отнесёт её к чужой зоне. Существующие миграции не переименовываем.

Порядок выпуска не меняется: сначала миграция, затем Edge, затем фронтенд. Фронтенд выкатывается раньше Edge, поэтому изменения API обратно совместимы.

## Матрица импорта

| Из \ В | OG | shared | Academy | Мастер | Демо |
| --- | --- | --- | --- | --- | --- |
| OG | да | да | только `src/lib/academy-entry.ts` и лениво `src/screens/Academy.tsx`, `src/AcademyPublic.tsx` | только лениво `src/PlatformSpace.tsx` и `import type` из `src/platform-kit/src/platform/contracts.ts` | только `src/lib/api.ts` лениво (`import('./mock')`) |
| Academy | только ядро: `src/store.ts`, `src/lib/api.ts`, `src/lib/tg.ts`, `src/ui.tsx`, `src/Markdown.tsx`, `src/lib/types.ts`, `src/lib/app-navigation.ts`, `src/lib/learning-drafts.ts` | да | да | нет | только `src/lib/academy.ts` лениво (`demo.sample.json`) |
| Мастер | нет. Адаптер `src/PlatformSpace.tsx` читает `src/lib/api.ts` и `src/lib/og-config.ts` | нет (свои копии) | нет | да | свой `demo.ts` внутри кита |
| shared | нет | да | нет | нет | нет |
| Демо | да | да | да | нет | да |

«Лениво» значит динамический `import()`: код грузится отдельным чанком только по требованию. Статический импорт там, где разрешён только ленивый, считается нарушением. Связь «стала сильнее» (была ленивой или только типовой, стала статической) тоже нарушение.

## Что проверяет машина

`node scripts/check-boundaries.mjs` разбирает `import`, `export ... from`, `import()`, `require()`, `import.meta.glob` и `new URL(..., import.meta.url)` в `.ts`, `.tsx`, `.js`, `.mjs`, `.cjs` и `@import` в `.css` в папках `src`, `supabase/functions`, `server`, `scripts`, `tests` и `Azelkhanov-master`. Импорты в комментариях и внутри строк не считаются. Пакеты из `node_modules` не учитываются.

| Правило | Что ловит | Уровень |
| --- | --- | --- |
| импорт | связь между зонами против матрицы выше | ошибка |
| тест OG | тест из групп `test:og` импортирует код Academy или мастера или читает его файл по относительному пути в строке (`readFileSync(new URL('../src/...', import.meta.url))`), и `test:og` перестаёт быть самостоятельным | ошибка |
| мастер самодостаточен | файл `Azelkhanov-master` тянет что-то за пределами своей папки | ошибка |
| данные | `.rpc('az_*')`, `.from('aa_*')` и подобные вызовы из кода чужой зоны | ошибка |
| миграция | правила 1-3 из раздела «Владельцы данных» | ошибка |
| ссылка `?demo` | строка с `?demo` или `&demo` и `searchParams.set('demo')` в production-коде OG и Academy вне ветки `isDemo` | предупреждение (`--strict` делает ошибкой) |

Ветка `isDemo` распознаётся, если `isDemo` стоит в той же строке, в том же выражении до ссылки, в `if (isDemo) { ... }` или в JSX `{isDemo && ...}`. Сложнее этого проверка не понимает, поэтому для `?demo` это предупреждение, а не ошибка.

Существующие нарушения на `5637788` заморожены в базе: было 68 записей. После пакета P1-13 (вкладка «Курсы» без Academy, каталог Academy в `src/screens/academy/catalog`) осталось 56: 14 импортов production-кода, 24 импорта и чтения в тестах OG, 3 в мастере, 4 вызова данных мастера из OG, 11 ссылок в демо. Проверка падает только на новых записях и на связи, ставшей сильнее. Когда запись исчезает, проверка пишет «ушло», а когда связь ослабла (статическая стала ленивой или типовой), пишет «ослабла». В обоих случаях она просит обновить базу, чтобы храповик держал новый уровень.

Пример вывода:

```
НОВОЕ НАРУШЕНИЕ [импорт og -> academy] src/screens/Home.tsx:12 импортирует src/screens/academy/shared.tsx (статически)
  Как исправить: OG открывает Academy только через src/lib/academy-entry.ts и ленивые src/screens/Academy.tsx, src/AcademyPublic.tsx. ...
check-boundaries: 622 файлов, 1772 импортов, 56 замороженных записей, 1 новых нарушений, 0 предупреждений, 0 исчезнувших.
```

## Как запустить

- `npm run boundaries`: проверка с понятным выводом, около секунды.
- `npm run test:boundaries`: тест проверки (текущее дерево проходит, запрещённые связи во временной копии падают). Входит в `test:all` и `test:og`.
- `node scripts/check-boundaries.mjs --zone <путь>`: зона файла.
- `node scripts/check-boundaries.mjs --json`: машинный вывод.
- `node scripts/check-boundaries.mjs --strict`: предупреждения `?demo` становятся ошибками.

## Как добавлять исключения

Исключение добавляется только с объяснением и только когда связь нельзя убрать сейчас.

1. Сначала попробуй исправить по подсказке «Как исправить»: перенеси код в свою зону или в shared, сделай импорт ленивым или типовым.
2. Если связь нужна, выполни `node scripts/check-boundaries.mjs --update-baseline`. Новые записи попадут в базу с `reason: "TODO..."`, и проверка будет падать, пока ты не заменишь TODO на объяснение: почему связь существует, на какой пункт плана или решение владельца она опирается и куда её уберут.
3. Постоянный и намеренный проход (как `src/lib/academy-entry.ts`) оформляется не в базе, а дверью в `DOORS` в `scripts/zones.mjs`, с полем `why`. Новая дверь и новый пункт ядра Academy требуют решения владельца.
4. Когда связь исчезла или ослабла, выполни `node scripts/check-boundaries.mjs --prune-baseline`: исчезнувшие записи уйдут, у ослабленных запишется новый уровень. База только убывает.

## Раздельные тесты

| Команда | Что запускает |
| --- | --- |
| `npm run test:og` | все группы OG по списку `TEST_GROUPS.og`, включая `test:boundaries`, без Academy и кита |
| `npm run test:academy` | как раньше: тесты Academy (42 файла) |
| `node scripts/test-group.mjs academy` | `test:academy`, `test:course-freshness`, `test:multiple-assessments` (так их запускает CI) |
| `npm run test:platform-kit` | `test:platform-safety`, `test:meeting-time` |
| `npm run test:all` | всё в изолированной копии и production-сборка, как раньше |

Группы запускает `scripts/test-group.mjs` без оболочки, отдельным процессом node на группу, с тем же окружением и `--test-concurrency=1`, как `scripts/test-all.mjs`. `test:all` пропускает агрегаторы `test:og` и `test:platform-kit`, чтобы не гонять тесты дважды. Каждая новая группа `test:*` должна быть в `TEST_GROUPS` ровно одной зоны, иначе падает `test:boundaries`.

Смешанные группы `test:learning-resilience` и `test:review-resilience` пока числятся за OG: в них есть тесты копии кита и Academy (они заморожены в базе как «тест OG»). Их стоит разделить при переезде.

## CI

`.github/workflows/verify.yml`:

| Задача | Когда идёт в PR | Что делает |
| --- | --- | --- |
| `Changed zones` | всегда | `scripts/ci-changes.mjs`: флаги `og`, `academy`, `master`, `platform_kit` по `git diff` базы и головы PR |
| `Master platform and client templates` | при изменениях `Azelkhanov-master`, `src/platform-kit`, `src/PlatformSpace.tsx`, `server/platform-kit`, `az-master-api`, модулей мастера в `_shared`, миграций `*_az_*` | как раньше, плюс `node scripts/check-boundaries.mjs` (PR только в `Azelkhanov-master` не запускает `verify`) |
| `AI Academy` (новая) | при изменениях зоны Academy, её тестов, файлов, которые Academy прямо импортирует или которые прямо импортируют Academy, и путей, которые читают тесты Academy | `node scripts/test-group.mjs academy` |
| `verify` | при любых изменениях вне `Azelkhanov-master` | `test:all`, но в PR без групп Academy и без групп кита, если PR не касается их зоны и прямых связей. Если касается, группы Academy идут и здесь: пока обязательна `verify`, поломка Academy блокирует слияние, как раньше, и проверяется на Windows |
| `Edge API and release tools`, `Edge API typecheck` | всегда | как раньше |
| `Required checks` (новая) | всегда | падает, если любая запущенная задача упала или отменена; пропуск по фильтру не ошибка |

Изменения `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `vercel.json`, `.github/**`, сборочных скриптов и самих скриптов зон включают всё. На push в main, по расписанию (ежедневно в 03:41 UTC) и при ручном запуске все флаги true и идёт полный прогон. Если классификация упала, пустые флаги тоже запускают всё.

Глубокие поломки (изменение OG через два импорта ломает тест Academy) фильтр в PR может не увидеть. Их ловят `tsc` по всему `src` в `verify`, полный прогон на main и ночной прогон.

Защита ветки: старые имена обязательных проверок сохранены (`verify`, `Master platform and client templates`, `Edge API and release tools`, `Edge API typecheck`). GitHub считает задачу, пропущенную по условию `if`, успешной, поэтому PR не зависнет. Рекомендуемый следующий шаг владельца: сделать обязательной `Required checks`, а четыре старые проверки снять. Тогда упавшая задача `AI Academy` или `Changed zones` тоже блокирует слияние, и группы Academy можно убрать из `verify` в PR (`skipZones` в `scripts/ci-changes.mjs`).

### Vercel: пропуск сборки (рекомендация, не включено)

Предложение из SEPARATION-5 `"ignoreCommand": "git diff --quiet HEAD^ HEAD -- . ':(exclude)Azelkhanov-master' ':(exclude)docs' ':(exclude)*.md'"` в `vercel.json` не включено:

- `':(exclude)*.md'` исключает и `public/materials/vibe-atlas-2026-11-22.md`, которая публикуется на сайте, и Markdown в `content`. Правка такого файла не попала бы на production.
- `HEAD^` видит только последний коммит. Если в main за один push пришло несколько коммитов (слияние rebase), а последний меняет только документы, сборка пропустит и код из предыдущих коммитов.
- Поведение Vercel на кодах выхода, отличных от 0 и 1, и глубина клона не проверены: production и настройки проекта недоступны.

Безопаснее, если владелец захочет: в настройках проекта Vercel (Ignored Build Step) использовать `git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD -- . ':(exclude)Azelkhanov-master' ':(exclude)docs'` и сначала проверить на preview: коммит только в `docs` пропускает сборку, коммит в `src` собирает, первый деплой ветки собирает.

## Порядок будущих переездов

Каждый шаг отдельным PR, после него `test:all`, `deno check`, `verify-og-portable` и отчёт `sync-og`.

| Шаг | Что | Статус |
| --- | --- | --- |
| 0 | Зоны, проверка с базой, раздельные тесты, фильтры CI (этот документ) | сделано в пакете boundaries |
| 0a | Раздел «Зоны» в корневом `AGENTS.md`, словарь «Курсы» и `AGENTS.md` по папкам (ниже) | пакет инструкций для ИИ |
| 1 | Убрать чужие входы из production-интерфейса: «Демо Академии», «Доступ к клубу» без флага, `/space` без флага, два «Моё обучение» | сделано в P1-13 |
| 2 | Вкладка «Курсы» без статического импорта Academy: ушли все 8 записей `Courses.tsx`, окно Academy открывается оверлеем `academy` | сделано в P1-13 |
| 3 | Своя `og_rate_limit`: уйдут записи «данные» про `az_rate_limit` | нужен выпуск миграции и Edge |
| 4 | Сборка OG без генератора Academy, команда `academy:check` | отдельный пакет |
| 5 | Переезд `src/screens/academy`, `src/screens/Academy.tsx`, `src/AcademyPublic.tsx`, `src/lib/academy*`, `src/academy.css` в `src/academy/` через `git mv` (каталог Academy и `academy-materials.ts` уже вынесены из папок OG в P1-13) | одно окно без других слияний |
| 6 | Переезд `src/lib/mock*.ts`, `seed.json`, `adventSeed*.json`, `demo.sample.json` в `src/demo/` | вместе с шагом 5 или после |
| 7 | Модули мастера из `supabase/functions/_shared` в `supabase/functions/_master`, мост вебхука только при `OG_PLATFORM_ENABLED` | нужен выпуск Edge |
| 8 | Публичные адреса: `/courses` для OG, Academy на `/academy/*` с постоянными редиректами | нужна проверка на production |

При переезде меняются только пути в `scripts/zones.mjs` (зона станет папкой), в базе и в импортах. Правила остаются прежними.

## Что сознательно не делаем

- Монорепозиторий `apps/og`, `apps/academy`, `apps/master` с отдельными `package.json`. Он ломает пути Vercel, Supabase, `vercel.json`, сотни тестов и `verify-og-portable` ради структуры, которую проверка уже даёт без переезда. Вернуться к вопросу после шагов 5-8 и только по решению владельца.
- `CODEOWNERS`: владелец один, файл ничего не даст. Вместо него зоны, проверка и метки PR.
- Сторонние линтеры (dependency-cruiser, eslint-plugin-boundaries): новые зависимости ради одной таблицы правил не нужны, проверка без зависимостей работает на Windows и Linux.
- Отдельный проект Supabase для Academy или мастера: данные уже разделены префиксами, переезд базы требует production.

## AGENTS.md по папкам

Нужны (их напишет пакет инструкций для ИИ, этот пакет их не создаёт):

| Файл | Суть |
| --- | --- |
| `AGENTS.md` (раздел «Зоны» вместо «Границы подсистем») | таблица зон из этого документа, словарь: «Курсы» значит курсы OG, Academy только по прямому слову владельца; перед PR `npm run boundaries` |
| `src/screens/academy/AGENTS.md` | это Academy; задачи про курсы OG сюда не относятся; из OG только ядро; вкладку «Курсы» OG отсюда не менять |
| `src/screens/courses/AGENTS.md` | все файлы здесь OG; каталог, программа и книга Academy переехали в `src/screens/academy/catalog` |
| `src/platform-kit/AGENTS.md` | копия `Azelkhanov-master`; правки только в мастере, затем `node Azelkhanov-master/scripts/sync-og.mjs --target .`; импортов из OG нет |
| `supabase/AGENTS.md` | `api` это OG, `az-master-api` и модули мастера в `_shared` это мастер; OG не вызывает RPC `az_*` вне `OG_PLATFORM_ENABLED` (кроме замороженного `az_rate_limit`) |
| `supabase/migrations/AGENTS.md` | префиксы `az_`, `aa_`, `academy_`, остальное OG; шаблон имени новой миграции; порядок выпуска |
| `content/ai-academy/AGENTS.md` | контент Academy; курсы OG лежат в `content/ai-practice-2026-10-25` |
| `docs/AGENTS.md` | состояние OG в `docs/STATUS.md`, Academy в `docs/ai-academy`, мастер в `docs/platform-kit`; архив не править |
