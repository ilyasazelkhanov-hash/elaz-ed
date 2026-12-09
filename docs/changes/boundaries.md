# boundaries: строгое разделение зон OG, Academy, мастера и демо на уровне инструментов

Ветка `claude/boundaries` от `5637788`. Файлы не переезжают, продуктовый интерфейс не меняется. Основание: прожарка «Разделение» от 9 декабря 2026, пункты SEPARATION-4, SEPARATION-5, SEPARATION-11, SEPARATION-13 и раздел «План строгого разделения».

## Что сделано

1. **Проверка границ** `scripts/check-boundaries.mjs` (без зависимостей, около секунды). Таблица зон, матрица импорта, именованные двери и группы тестов лежат в одном месте: `scripts/zones.mjs`. Проверка разбирает `import`, `export ... from`, `import()`, `require()`, `import.meta.glob`, `new URL(..., import.meta.url)` и CSS `@import` в `src`, `supabase/functions`, `server`, `scripts`, `tests`, `Azelkhanov-master`. Импорты в комментариях и строках не считаются, ленивые и типовые связи отличаются от статических. Правила:
   - импорт между зонами по матрице из плана (двери: `academy-entry.ts`, ленивые `Academy.tsx`, `AcademyPublic.tsx`, `PlatformSpace.tsx`, типы `contracts.ts`, демо только через `src/lib/api.ts`, ядро OG для Academy);
   - тесты групп OG не тянут код Academy и мастера (иначе `test:og` не самостоятелен);
   - `Azelkhanov-master` не импортирует ничего за пределами своей папки;
   - код OG не вызывает `.rpc()` и `.from()` объектов `az_*`, `aa_*`, `academy_*`;
   - миграции: файл без `_az_` в имени не создаёт, не меняет и не удаляет `az_*`, без `academy` не трогает `aa_*` и `academy_*`; миграции мастера и Academy создают только свои префиксы. На текущих 40 миграциях нарушений нет;
   - ссылки `?demo` в production-коде OG и Academy вне ветки `isDemo`: предупреждение (ветка распознаётся эвристикой, поэтому не ошибка; `--strict` делает ошибкой).
2. **База** `scripts/boundaries.baseline.json`: 64 замороженные записи с объяснением каждой (25 импортов production-кода, 21 импорт в тестах OG, 3 в мастере, 4 вызова `az_*` из API OG, 11 ссылок в демо). Проверка падает только на новых записях, на связи, ставшей сильнее (ленивая стала статической), и на исключении без объяснения или с `TODO`. Исчезнувшие записи она перечисляет и предлагает `--prune-baseline`.
3. **Тест** `tests/boundaries.test.mjs` и `npm run test:boundaries`: текущее дерево проходит; во временной копии запрещённые импорты, миграции, вызовы данных, импорт из мастера наружу, тест OG с кодом Academy и усиление связи падают с файлом, правилом и подсказкой; двери, ветки `isDemo` и закомментированные импорты не падают; группы `test:*` распределены по зонам ровно один раз; фильтр CI классифицирует изменения. `test:all` подхватывает группу сам.
4. **Раздельные команды**: `npm run test:og` (48 групп OG по явному списку, включая `test:boundaries`), `npm run test:platform-kit` (`test:platform-safety`, `test:meeting-time`), `test:academy` без изменений, `node scripts/test-group.mjs academy` для трёх групп Academy. Запуск через `scripts/test-group.mjs`: отдельный процесс node на группу, без оболочки. `npm run boundaries` печатает отчёт проверки.
5. **test:all**: пропускает агрегаторы `test:og` и `test:platform-kit` (иначе тесты шли бы дважды); принимает необязательный `TEST_SKIP_ZONES=academy,platform-kit` или `--skip-zone`. Без параметров работает как раньше. Пропущенные группы пишутся в `audit-validation.json` полем `skipped`.
6. **CI** `.github/workflows/verify.yml`: задача `Changed zones` (`scripts/ci-changes.mjs`) выдаёт флаги `og`, `academy`, `master`, `platform_kit`. Задача мастера идёт только при изменениях мастера или его копии. Новая задача `AI Academy` запускает три группы Academy при изменениях Academy, её прямых связей с OG и путей, которые читают её тесты. `verify` в PR пропускает группы Academy (их проверяет своя задача) и группы кита без изменений кита, и не идёт при изменениях только в `Azelkhanov-master`. Итоговая `Required checks` с `if: always()` падает, если любая запущенная задача упала или отменена. На push в main, по расписанию (ежедневно, 03:41 UTC) и вручную идёт всё. Общие файлы (`package.json`, lockfile, `tsconfig`, `vite.config.ts`, `vercel.json`, `.github`, сборочные скрипты и скрипты зон) включают всё. Любая ошибка классификации тоже включает всё.
7. **Документ** `docs/architecture/ZONES.md`: таблица зон, владельцы таблиц, миграций и бакетов, матрица импорта, правила проверки, запуск, порядок добавления исключений, раздельные тесты, CI, порядок будущих переездов (`src/academy/`, `src/demo/`, `supabase/functions/_master`), что сознательно не делаем (монорепозиторий `apps/*`), какие `AGENTS.md` по папкам нужны. Ссылки на него добавлены в `CONTRIBUTING.md` и `docs/OPERATIONS.md`.

## Почему

Разделение держалось на двух абзацах в `AGENTS.md`. Ни одна проверка не падала, если OG начинал тянуть Academy или мастер, а обязательная задача мастера с Playwright шла на каждом PR OG. Теперь новая межзонная связь падает с подсказкой, а PR OG не ждут чужих зон, если их не трогают.

## Файлы

- новые: `scripts/zones.mjs`, `scripts/check-boundaries.mjs`, `scripts/boundaries.baseline.json`, `scripts/test-group.mjs`, `scripts/ci-changes.mjs`, `tests/boundaries.test.mjs`, `docs/architecture/ZONES.md`, `docs/changes/boundaries.md`;
- изменены: `package.json` (`test:boundaries`, `boundaries`, `test:og`, `test:platform-kit`), `scripts/test-all.mjs`, `.github/workflows/verify.yml`, `CONTRIBUTING.md`, `docs/OPERATIONS.md`.

Существующие тесты не менялись.

## Как проверить

- `npm run boundaries`: `0 новых нарушений`, 64 замороженные записи.
- `npm run test:boundaries`: 9 тестов.
- Добавь в `src/screens/Home.tsx` строку `import { Empty } from './academy/shared'` и запусти `npm run boundaries`: код выхода 1 и подсказка «OG открывает Academy только через ...». Верни файл.
- `node scripts/ci-changes.mjs --files docs/STATUS.md` (только `og`), `--files Azelkhanov-master/src/App.tsx` (только `master`), `--files src/ui.tsx` (`og` и `academy`), `--files package.json` (всё).
- `node scripts/ci-changes.mjs --base origin/main` на ветке PR показывает, какие задачи CI пойдут.
- `npm run test:og`, `npm run test:platform-kit`, `node scripts/test-group.mjs academy`, `npm run test:all`.

## Результаты проверок (Linux, Node 24.22.3, Python 3.13, FFmpeg 6.1)

- `npm run test:boundaries`: 9 из 9.
- `npm run boundaries`: 617 файлов, 1748 импортов, 64 замороженные записи, 0 новых.
- `npx tsc --noEmit`: без ошибок.
- `npm run test:og`: 48 групп прошли, около 110 секунд, отслеживаемые файлы не изменились.
- `npm run test:platform-kit`: 2 группы прошли.
- `node scripts/test-group.mjs academy`: 3 группы прошли, около 20 секунд.
- `npm run test:all`: 61 из 61 (было 60, добавился `test:boundaries`; агрегаторы не запускались).
- `TEST_SKIP_ZONES=academy,platform-kit npm run test:all`: 56 из 56, 5 групп пропущены и записаны в `skipped`.

## Что требует production и владельца

- Edge, миграции и Storage не менялись. Выпуск не нужен.
- **Защита ветки (GitHub, настройки владельца).** Старые имена обязательных проверок сохранены: `verify`, `Master platform and client templates`, `Edge API and release tools`, `Edge API typecheck`. GitHub считает задачу, пропущенную по `if`, успешной, поэтому ничего менять не обязательно. Рекомендация: после первого зелёного прогона сделать обязательной `Required checks` и снять четыре старые. Пока это не сделано, падение новой задачи `AI Academy` видно в PR, но слияние не блокирует.
- **Vercel `ignoreCommand` не включён.** Вариант из плана с `':(exclude)*.md'` и `HEAD^` небезопасен: на сайте публикуется `public/materials/vibe-atlas-2026-11-22.md`, а `HEAD^` не видит предыдущих коммитов одного push. Безопасный вариант с `$VERCEL_GIT_PREVIOUS_SHA` описан в `docs/architecture/ZONES.md` как рекомендация с проверкой на preview.

## Риски

- Ложное срабатывание блокирует PR. Снижение: база с храповиком, понятная подсказка, выход через `--update-baseline` с обязательным объяснением, откат удалением `test:boundaries` из `package.json`.
- Параллельные пакеты, которые добавят межзонные импорты (например, правка вкладки «Курсы» или профиля), после слияния дадут новые записи или «ушло». Интегратору: исправить связь или добавить её в базу с объяснением, исчезнувшие убрать `node scripts/check-boundaries.mjs --prune-baseline`.
- Фильтр путей в PR может не запустить тест Academy, который сломался через два импорта OG. Снижение: прямые связи Academy с OG включают её задачу, `tsc` идёт по всему `src` в `verify`, на main и ночью идёт всё.
- Новая задача `Changed zones` делает полный клон без содержимого файлов (`filter: blob:none`). Если она упадёт, остальные задачи запустятся полностью, но `Required checks` покажет ошибку.
- Эвристика `isDemo` для `?demo` распознаёт только простые ветки, поэтому это предупреждение.

## NOT VERIFIED

- Реальный прогон нового `verify.yml` в GitHub Actions: YAML проверен разбором, логика флагов проверена на истории последних 10 слияний main (`ci-changes.mjs` с базой и головой каждого PR), сам workflow не запускался.
- Поведение `actions/checkout@v7` с `filter: blob:none` и пропущенных обязательных проверок в защите ветки этого репозитория (по документации GitHub пропуск по `if` считается успехом).
- Работа проверки и `test-group.mjs` на Windows: пути нормализуются, переводы строк CRLF учтены в разборе, но запуск был только на Linux.
- Настройки защиты ветки и проекта Vercel.
