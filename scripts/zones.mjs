// Карта зон репозитория: одна таблица для проверки границ, раздельных тестов и фильтров CI.
// Описание для людей: docs/architecture/ZONES.md. Файлы не переезжают: зона определяется по пути.
// Порядок важен: первая подходящая зона побеждает, OG стоит последней как зона по умолчанию.

export const ZONES = [
  {
    name: 'demo',
    title: 'Демо',
    paths: [
      /^src\/lib\/mock[^/]*\.ts$/,
      /^src\/lib\/(seed|adventSeed|adventSeasonSeed)\.json$/,
      /^content\/ai-academy\/demo\.sample\.json$/,
    ],
  },
  {
    name: 'master',
    title: 'Мастер (Azelkhanov-master и его копия в OG)',
    paths: [
      /^Azelkhanov-master\//,
      /^src\/platform-kit\//,
      /^src\/PlatformSpace\.tsx$/,
      /^server\/platform-kit\//,
      /^supabase\/functions\/az-master-api\//,
      /^supabase\/functions\/_shared\/(handler|gateway|crypto|validation|errors|env)\.ts$/,
      /^supabase\/migrations\/[^/]*_az_[^/]*\.sql$/,
      /^\.platform-kit-og\.json$/,
      /^public\/(platform-assets|showcases)\//,
      /^tests\/platform-[^/]*$/,
      /^docs\/platform-kit\//,
      /^docs\/PLATFORM-KIT\.md$/,
    ],
  },
  {
    name: 'academy',
    title: 'AI Academy',
    paths: [
      /^src\/screens\/academy\//,
      /^src\/screens\/Academy\.tsx$/,
      /^src\/AcademyPublic\.tsx$/,
      /^src\/lib\/academy[^/]*\.ts$/,
      /^src\/academy\.css$/,
      // Каталог, программа и книга Academy пока лежат рядом с файлами курсов OG (SEPARATION-3).
      /^src\/screens\/courses\/(Catalog|CourseCard|Program|Material)\.tsx$/,
      /^src\/lib\/course-materials\.ts$/,
      /^content\/ai-academy\//,
      /^public\/learning\/(academy|courses)\//,
      /^supabase\/functions\/api\/academy[^/]*\.ts$/,
      /^supabase\/migrations\/[^/]*academy[^/]*\.sql$/,
      /^scripts\/academy-[^/]*$/,
      /^scripts\/(check-multiple-assessments|course-materials)\.mjs$/,
      /^tests\/(api\/)?academy-[^/]*$/,
      /^docs\/ai-academy\//,
    ],
  },
  {
    // Чистый код без стора, экранов и сети: одинаковые формулы для интерфейса и Edge.
    name: 'shared',
    title: 'Общий чистый код',
    paths: [
      /^src\/lib\/(request-deadline|errors|game|visibility|plain-dashes|emoji)\.ts$/,
      /^supabase\/functions\/_shared\/(game|reading-time|news|editorial|cover-media|news-policy)\.ts$/,
      /^supabase\/functions\/api\/client-error-event\.ts$/,
    ],
  },
  {
    name: 'og',
    title: 'OG (основной продукт)',
    paths: [/^(src|supabase|server|content|public|scripts|tests|docs)\//],
  },
]

export const ZONE_NAMES = ZONES.map(zone => zone.name)

/** Зона файла по пути от корня репозитория; 'outside' для корневых конфигов и чужих папок. */
export function zoneOf(rel) {
  const file = String(rel).replaceAll('\\', '/').replace(/^\.\//, '')
  return ZONES.find(zone => zone.paths.some(re => re.test(file)))?.name ?? 'outside'
}

// Какие зоны может импортировать каждая зона без отдельной двери (SEPARATION-4, «Правила импорта»).
export const ALLOW = {
  og: ['og', 'shared'],
  academy: ['academy', 'shared'],
  master: ['master'],
  shared: ['shared'],
  demo: ['demo', 'og', 'shared', 'academy'],
}

// Ядро OG, которое экраны Academy используют сегодня. Новый пункт требует решения владельца.
export const ACADEMY_KERNEL = [
  'src/store.ts',
  'src/lib/api.ts',
  'src/lib/tg.ts',
  'src/ui.tsx',
  'src/Markdown.tsx',
  'src/lib/types.ts',
  'src/lib/app-navigation.ts',
  'src/lib/learning-scope.tsx',
  'src/lib/learning-entry.ts',
  'src/lib/learning-drafts.ts',
]

// Именованные двери между зонами. from: зона или файл; to: файл.
// lazy: только динамический import(); typeOnly: только import type.
export const DOORS = [
  { from: 'og', to: 'src/lib/academy-entry.ts', why: 'разбор входа ?startapp=academy_*' },
  { from: 'og', to: 'src/screens/Academy.tsx', lazy: true, why: 'оверлей Academy открывается лениво' },
  { from: 'og', to: 'src/AcademyPublic.tsx', lazy: true, why: 'публичные проверки Academy, точка входа main.tsx' },
  { from: 'og', to: 'src/PlatformSpace.tsx', lazy: true, why: 'клуб мастера, точка входа main.tsx' },
  { from: 'og', to: 'src/platform-kit/src/platform/contracts.ts', typeOnly: true, why: 'типы контракта клуба' },
  { from: 'src/lib/api.ts', to: 'src/lib/mock.ts', lazy: true, why: 'демо-API подключается только в режиме ?demo' },
  { from: 'src/lib/academy.ts', to: 'content/ai-academy/demo.sample.json', lazy: true, why: 'образец Academy для демо' },
  { from: 'src/PlatformSpace.tsx', to: 'src/lib/api.ts', why: 'адаптер клуба читает сессию OG' },
  { from: 'src/PlatformSpace.tsx', to: 'src/lib/og-config.ts', why: 'адаптер клуба читает настройки OG' },
  ...ACADEMY_KERNEL.map(to => ({ from: 'academy', to, why: 'ядро OG для экранов Academy' })),
]

// Подсказки «как исправить» для каждого запрещённого направления.
export const HINTS = {
  'og->academy': 'OG открывает Academy только через src/lib/academy-entry.ts и ленивые src/screens/Academy.tsx, src/AcademyPublic.tsx. Вынеси общий код в OG или shared, а экран Academy подключи лениво через оверлей academy.',
  'og->master': 'OG открывает мастер только лениво через src/PlatformSpace.tsx и типы contracts.ts. Исправления кита делаются в Azelkhanov-master и приходят через sync-og.',
  'og->demo': 'Демо подключает только src/lib/api.ts через ленивый import(\'./mock\'). Проверяй isDemo и бери данные через api.',
  'academy->og': 'Academy берёт из OG только ядро (ACADEMY_KERNEL в scripts/zones.mjs). Перенеси нужный код в Academy или в shared; новый пункт ядра только по решению владельца.',
  'academy->master': 'Academy не зависит от мастера.',
  'academy->demo': 'Демо Academy подключает только src/lib/academy.ts лениво.',
  'master->og': 'Копия мастера не импортирует OG. Перенеси файл внутрь src/platform-kit через Azelkhanov-master и sync-og; читать OG может только адаптер src/PlatformSpace.tsx.',
  'master->shared': 'Мастер держит свои копии общего кода: перенеси функцию в Azelkhanov-master и синхронизируй.',
  'master->academy': 'Мастер не зависит от Academy.',
  'master->demo': 'У кита свой demo.ts внутри src/platform-kit.',
  'shared->og': 'shared импортирует только shared: перенеси нужный тип или функцию в shared-файл.',
  'shared->academy': 'shared импортирует только shared.',
  'shared->master': 'shared импортирует только shared.',
  'shared->demo': 'shared импортирует только shared.',
  'demo->master': 'Демо OG не трогает клуб мастера: у кита свой demo.ts.',
}

// Группы test:* по зонам. test:og и test:platform-kit запускают их через scripts/test-group.mjs.
// Смешанные группы (learning-resilience, review-resilience) пока в OG: в них есть тесты OG и кита.
export const TEST_GROUPS = {
  og: [
    'test:news-assets', 'test:api', 'test:api-guards', 'test:profile', 'test:frontend-errors', 'test:database',
    'test:experience', 'test:og-practice', 'test:discovery', 'test:course-payment', 'test:lesson-completion',
    'test:legacy-course', 'test:news', 'test:content-revision', 'test:training', 'test:lesson-animations',
    'test:advent-premium', 'test:certifications', 'test:audit-fixes', 'test:knowledge', 'test:audit-remediation',
    'test:roadmap', 'test:og-birthday', 'test:learning-resilience', 'test:review-resilience', 'test:news-reader',
    'test:news-categories', 'test:app-navigation', 'test:companion', 'test:editorial-motion', 'test:home-hierarchy',
    'test:highlights', 'test:plain-dashes', 'test:practice-artifact', 'test:learner-accessibility',
    'test:admin-usability', 'test:access', 'test:copy', 'test:guide-interactions', 'test:og-lesson-interactions',
    'test:theme-contrast', 'test:home-assembly', 'test:advent-season', 'test:growth', 'test:acquisition', 'test:bot-copy', 'test:perf-budget',
    'test:game-formulas', 'test:lint', 'test:boundaries',
  ],
  academy: ['test:academy', 'test:course-freshness', 'test:multiple-assessments'],
  'platform-kit': ['test:platform-safety', 'test:meeting-time'],
}

// Скрипты, которые сами запускают группы: test-all.mjs их пропускает, чтобы не гонять тесты дважды.
export const isAggregateCommand = command => /^node\s+scripts\/test-(group|all)\.mjs\b/.test(String(command))

/** Группы test:* из package.json, которые запускает test:all, кроме агрегаторов. */
export function testGroupsOf(scripts) {
  return Object.entries(scripts)
    .filter(([name, command]) => name.startsWith('test:') && name !== 'test:ui-audit' && !isAggregateCommand(command))
    .map(([name]) => name)
}

/** Зона группы test:*, или undefined, если группа не распределена. */
export function testGroupZone(group) {
  return Object.keys(TEST_GROUPS).find(zone => TEST_GROUPS[zone].includes(group))
}

// Изменение этих файлов в PR включает все задачи CI: они влияют на сборку, зависимости или саму маршрутизацию CI.
export const CI_GLOBAL = [
  /^package(-lock)?\.json$/,
  /^tsconfig\.json$/,
  /^vite\.config\.ts$/,
  /^index\.html$/,
  /^vercel\.json$/,
  /^\.github\//,
  /^scripts\/(test-all|test-group|test-environment|zones|ci-changes|check-boundaries)\.mjs$/,
  /^scripts\/boundaries\.baseline\.json$/,
  /^scripts\/(build|vercel-build)\.mjs$/,
]

// Задача CI «Master platform and client templates» нужна только при изменениях мастера или его копии.
export const CI_MASTER = [
  /^Azelkhanov-master\//,
  /^src\/platform-kit\//,
  /^src\/PlatformSpace\.tsx$/,
  /^server\/platform-kit\//,
  /^supabase\/functions\/az-master-api\//,
  /^supabase\/functions\/_shared\/(handler|gateway|crypto|validation|errors|env)\.ts$/,
  /^supabase\/migrations\/[^/]*_az_[^/]*\.sql$/,
  /^\.platform-kit-og\.json$/,
]
