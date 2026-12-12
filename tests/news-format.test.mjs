import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile, readdir} from 'node:fs/promises'
import {NEWS_BANNED_PHRASES, NEWS_CATEGORIES, NEWS_COVER_KINDS, countWord, isSelfHostedNewsMedia, newsBatchFormatIssues, newsFirstList, newsFormatIssues, newsFormatWarnings} from '../supabase/functions/_shared/news-format.ts'
import {normalizeEditorial} from '../supabase/functions/_shared/editorial.ts'
import {newsFieldsMatch} from '../src/lib/editorial.ts'
import {validateNewsBatch, validateNewsPayload} from '../scripts/publish-news.mjs'
import {scanText} from '../scripts/copy-slop.mjs'

const root = new URL('../', import.meta.url)
const read = file => readFile(new URL(file, root), 'utf8')
const examplesDir = new URL('content/news/_examples/', root)
const exampleNames = (await readdir(examplesDir)).filter(name => name.endsWith('.json')).sort()
const examples = await Promise.all(exampleNames.map(async name => JSON.parse(await readFile(new URL(name, examplesDir), 'utf8'))))
const published = (await Promise.all(['2026-11-07', '2026-11-16'].map(async day => JSON.parse(await read(`content/news/${day}.json`))))).flat()
const clone = value => structuredClone(value)
const codes = draft => newsFormatIssues(draft).map(issue => issue.code)
const brief = () => clone(examples.find(item => item.editorial.format === 'brief'))
const explainer = () => clone(examples.find(item => item.editorial.format === 'explainer'))
/** A rule is proven by a pair: the broken draft has the code, the base draft does not. */
function rule(code, broken, base = brief()) {
 assert.ok(!codes(base).includes(code), `${code}: base draft must be clean`)
 assert.ok(codes(broken).includes(code), `${code}: broken draft must be caught, got ${codes(broken).join(',') || 'nothing'}`)
}
const words = count => Array.from({length: count}, (_, i) => `слово${i}`).join(' ')
const withBody = (draft, body) => ({...draft, body})

test('examples follow NEWS v2 and pass the full publication validator on their check date', () => {
 assert.deepEqual(exampleNames, ['brief-claude-meetings.json', 'brief-google-vids.json', 'explainer-gemini-hydrogen.json'])
 for (const [index, example] of examples.entries()) {
  assert.deepEqual(newsFormatIssues(example), [], exampleNames[index])
  const result = validateNewsPayload(example, {now: new Date(`${example.editorial.checked_on}T08:00:00Z`)})
  assert.equal(result.editorial.event_on, example.event_on)
  assert.equal(result.editorial.format, example.editorial.format)
  assert.deepEqual(result.editorial.practice, example.editorial.practice)
 }
 assert.deepEqual(examples.map(example => example.editorial.format), ['brief', 'brief', 'explainer'])
})

test('the ten published news are caught on their old problems', () => {
 assert.equal(published.length, 10)
 const all = new Set()
 for (const article of published) {
  const found = new Set(codes(article))
  for (const code of found) all.add(code)
  // Every old text put an ISO date and a link caption in the body and named its source «Официальный ...».
  for (const code of ['format_iso_date', 'format_source_in_body', 'source_title_generic', 'cover_credit_required', 'cover_kind', 'format_bullets', 'format_structure', 'format_template_heading', 'category_unknown']) assert.ok(found.has(code), `${article.title}: ${code}`)
 }
 for (const code of ['format_banned_phrase', 'format_hedges', 'format_lead', 'format_dash']) assert.ok(all.has(code), code)
 for (const day of ['2026-11-07', '2026-11-16']) {
  const batch = published.filter(article => article.editorial.checked_on === day)
  assert.throws(() => validateNewsBatch(batch, {now: new Date(`${day}T08:00:00Z`)}), error => /^news_format:/.test(error.message) && error.issues.every(issue => issue.index >= 1 && issue.message))
 }
})

test('format_iso_date: an ISO date in title, lead or body, but not inside a media URL', () => {
 rule('format_iso_date', {...brief(), title: 'Claude вошёл в Google Meet 2026-11-12'})
 rule('format_iso_date', withBody(brief(), `${brief().body}\n\nНа 2026-11-16 сервис работал.`))
 const draft = explainer()
 draft.body = draft.body.replace('placeholder/gemini-hydrogen-ai-studio.webp', 'news-media/2026-11-12/hydrogen.webp')
 assert.ok(!codes(draft).includes('format_iso_date'))
})

test('format_dash: long and en dashes are rejected, a numeric range stays', () => {
 rule('format_dash', {...brief(), subtitle: brief().subtitle.replace(':', ' \u2014')})
 rule('format_dash', withBody(brief(), brief().body.replace('Зачем тебе:', 'Зачем тебе \u2013')))
 rule('format_dash', {...brief(), editorial: {...brief().editorial, cover_credit: 'Anthropic \u2014 кадр'}})
 assert.ok(!codes(withBody(brief(), brief().body.replace('Бета на тарифах', 'Ролики 10\u201315 секунд. Бета на тарифах'))).includes('format_dash'))
})

test('format_banned_phrase: every disclaimer phrase of the old batches', () => {
 for (const phrase of NEWS_BANNED_PHRASES) rule('format_banned_phrase', withBody(brief(), `${brief().body} ${phrase.toUpperCase()}.`))
 rule('format_banned_phrase', {...brief(), subtitle: 'Сверка первоисточника показала, что Claude теперь участвует во встречах команды Google Meet.'})
})

test('format_source_in_body: lone links, source labels, links to the source and raw URLs; an ordinary link stays', () => {
 const body = brief().body, source = brief().editorial.sources[0].url
 for (const tail of [
  '[Официальный анонс](https://claude.com/x).',
  'Источник: [Anthropic](https://claude.com/x)',
  'Подробнее в [анонсе Anthropic](https://claude.com/x) и у нас.',
  `Подробности [на странице функции](${source}?utm_source=x) в блоге.`,
  'Подробности на https://claude.com/x в блоге.',
  '## Первоисточники',
 ]) rule('format_source_in_body', withBody(brief(), `${body}\n\n${tail}`))
 const status = withBody(brief(), body.replace('Участников нужно предупредить о помощнике.', 'Перед тестом проверь [страницу статуса](https://status.claude.com/).'))
 assert.ok(!codes(status).includes('format_source_in_body'))
})

test('format_length: brief 60-180 words, explainer 180-600 words', () => {
 const base = brief(), padding = count => base.body.replace('Зачем тебе:', `${words(count)}.\n\nЗачем тебе:`)
 rule('format_length', withBody(base, base.body.replace(/Зачем тебе: .*$/s, 'Зачем тебе: быстрее.').replace(/Бета на тарифах.*/, 'Бета.')))
 rule('format_length', withBody(base, padding(120)))
 assert.ok(!codes(withBody(base, padding(100))).includes('format_length'))
 rule('format_length', {...explainer(), body: words(179)}, explainer())
 rule('format_length', {...explainer(), body: explainer().body.replace('Зачем тебе:', `${words(320)}.\n\nЗачем тебе:`)}, explainer())
})

test('format_template_heading: old template headings, extra headings in a brief, more than four in an explainer', () => {
 rule('format_template_heading', withBody(brief(), brief().body.replace('## Доступ', '## Важные границы')))
 rule('format_template_heading', withBody(brief(), brief().body.replace('## Доступ', '## Как устроено\n\nОтдельный участник.\n\n## Доступ')))
 rule('format_template_heading', {...explainer(), body: explainer().body.replace('## Чем Hydrogen не является', '## Не путать')}, explainer())
 rule('format_template_heading', {...explainer(), body: explainer().body.replace('Доступ:', '## Ещё один раздел\n\nТекст.\n\nДоступ:')}, explainer())
 assert.ok(!codes({...explainer(), body: explainer().body.replace('## Как устроена связка', '## Планировщик и исполнитель')}).includes('format_template_heading'))
})

test('format_hedges: at most two disclaimer markers per text', () => {
 const two = withBody(brief(), brief().body.replace('Зачем тебе:', 'Это не означает доступ для всех. Результат зависит от задачи.\n\nЗачем тебе:'))
 assert.ok(!codes(two).includes('format_hedges'))
 rule('format_hedges', withBody(two, two.body.replace('Зачем тебе:', 'Наш вывод простой.\n\nЗачем тебе:')))
 rule('format_hedges', withBody(two, two.body.replace('Зачем тебе:', 'Подключай сервисы осторожно.\n\nЗачем тебе:')))
 // Whole words only: an ordinary adjective or noun is not a disclaimer.
 assert.ok(!codes(withBody(two, two.body.replace('Зачем тебе:', 'Подходит для самостоятельной работы, нужна осторожность с доступами.\n\nЗачем тебе:'))).includes('format_hedges'))
})

test('format_lead: 60-200 characters, a complete sentence, not opening with a date', () => {
 // 201 characters: the API (str(subtitle, 200)) and the editor input (maxLength 200) would cut it on the next save.
 rule('format_lead', {...brief(), subtitle: `${'Claude собирает документ на созвоне. '.repeat(6)}Итог готов.`.padEnd(201, 'я').slice(0, 200) + '.'})
 assert.ok(!codes({...brief(), subtitle: `${'Claude собирает документ на созвоне. '.repeat(5)}Итог готов.`}).includes('format_lead'))
 rule('format_lead', {...brief(), subtitle: 'Claude теперь участвует во встречах.'})
 assert.ok(!codes({...brief(), subtitle: 'Модель Gemini работает от 3 до 5 раз быстрее на простых шагах с кодом и инструментами.'}).includes('format_lead'), 'a range is not a date')
 rule('format_lead', {...brief(), subtitle: `${'Очень длинный лид без конца. '.repeat(8)}`.trim()})
 rule('format_lead', {...brief(), subtitle: 'Claude становится видимым участником встречи и собирает документ прямо во время звонка'})
 for (const subtitle of ['Обновление от 5 ноября: ролики до 15 секунд и понятный лимит для первого знакомства.', 'Обновление Gemini 4 от 12 ноября: модель быстрее выполняет шаги с кодом и инструментами.', '12 ноября Anthropic показала, как Claude собирает документ прямо во время звонка в Google Meet.']) rule('format_lead', {...brief(), subtitle})
})

test('messages count in Russian: the editor shows them to a person', () => {
 assert.deepEqual([1, 2, 5, 11, 21, 22, 112, 1032].map(n => countWord(n, ['знак', 'знака', 'знаков'])), ['1 знак', '2 знака', '5 знаков', '11 знаков', '21 знак', '22 знака', '112 знаков', '1032 знака'])
 const message = draft => newsFormatIssues(draft).map(issue => issue.message).join('\n')
 assert.match(message({...brief(), title: 'Claude в Google Meet: 21 знак'.slice(0, 21)}), /Заголовок: 21 знак,/)
 const three = withBody(brief(), brief().body.replace('Зачем тебе:', 'Это не означает доступ для всех. Результат зависит от задачи. Наш вывод простой.\n\nЗачем тебе:'))
 assert.match(message(three), /3 оговорки \(«не означает», «зависит от задачи», «наш вывод»\)/)
 assert.match(message(published[4]), /«не обещание», «не измеренный», «наш пример»/, 'whole words, not regex stems')
 assert.match(message(withBody(brief(), brief().body.replace(/- По ходу[^\n]*\n- Claude подключается[^\n]*\n/, ''))), /В «Что нового» 2 пункта,/)
 assert.doesNotMatch(message(published[4]), /\b[2-4] подзаголовков|\b1 подзаголовков|\b[2-4] оговорок|\b[2-4] пунктов/)
})

test('format_title: 40-90 characters, so the API never cuts it at 120 on the next save', () => {
 rule('format_title', {...brief(), title: 'Claude в Google Meet'})
 rule('format_title', {...brief(), title: `${brief().title}, а после звонка оставляет заметки, расшифровку и созданные материалы`})
 for (const example of examples) assert.ok(!codes(example).includes('format_title'), example.title)
})

test('format_bullets: a brief opens with «Что нового» and 3-5 short items', () => {
 const base = brief()
 rule('format_bullets', withBody(base, base.body.replace('## Что нового', '## Доступ')))
 rule('format_bullets', withBody(base, base.body.replace(/- По ходу[^\n]*\n- Claude подключается[^\n]*\n/, '')))
 rule('format_bullets', withBody(base, base.body.replace('- По ходу', '- Пункт.\n- Пункт.\n- По ходу')))
 rule('format_bullets', withBody(base, base.body.replace('- По ходу разговора Claude отвечает на вопросы участников.', `- ${'Очень длинный пункт '.repeat(8)}.`)))
 assert.deepEqual(newsFirstList(base.body).length, 4)
 assert.deepEqual(newsFirstList('Вступление.\n\n- один\n\n- два\n  продолжение\n\nТекст.\n\n- другой список'), ['один', 'два продолжение'])
})

test('format_structure: «Доступ» and «Зачем тебе» exist as a heading or a lead-in line', () => {
 rule('format_structure', withBody(brief(), brief().body.replace('## Доступ\n\n', '')))
 rule('format_structure', withBody(brief(), brief().body.replace('Зачем тебе:', 'Польза:')))
 assert.ok(!codes(withBody(brief(), brief().body.replace('## Доступ\n\nБета', '**Доступ:** бета'))).includes('format_structure'))
})

test('format_inline_image: an explainer shows 1-3 captioned frames; a brief at most one', () => {
 const image = '![Окно подключения Claude к звонку](https://elaz-ed.vercel.app/news/a.webp "Кадр: Anthropic")'
 rule('format_inline_image', {...explainer(), body: explainer().body.replace(/!\[[^\n]*\n/, '')}, explainer())
 rule('format_inline_image', {...explainer(), body: `${explainer().body}\n\n${image}\n\n${image}\n\n${image}`}, explainer())
 for (const bad of ['![Окно](https://elaz-ed.vercel.app/news/a.webp "Кадр: Anthropic")', '![Окно подключения Claude к звонку](https://elaz-ed.vercel.app/news/a.webp)', '![Окно подключения Claude к звонку](http://elaz-ed.vercel.app/news/a.webp "Кадр: Anthropic")']) {
  rule('format_inline_image', withBody(brief(), `${brief().body}\n\n${bad}`))
 }
 assert.ok(!codes(withBody(brief(), `${brief().body}\n\n${image}`)).includes('format_inline_image'))
 rule('format_inline_image', withBody(brief(), `${brief().body}\n\n${image}\n\n${image}`))
})

test('cover_credit_required and cover_kind: an official frame with a short credit', () => {
 const editorial = brief().editorial
 for (const cover_credit of [undefined, 'A', 'Кадр: Anthropic', 'x'.repeat(41)]) rule('cover_credit_required', {...brief(), editorial: {...editorial, cover_credit}})
 for (const cover_kind of [undefined, 'slide', 'illustration']) rule('cover_kind', {...brief(), editorial: {...editorial, cover_kind}})
 for (const cover_kind of NEWS_COVER_KINDS) assert.ok(!codes({...brief(), editorial: {...editorial, cover_kind}}).includes('cover_kind'))
})

test('brand_template keeps an old OG cover honestly: accepted by the format, flagged as a warning', () => {
 const editorial = {...brief().editorial, cover_kind: 'brand_template', cover_credit: 'OG CRE8R'}
 assert.deepEqual(codes({...brief(), editorial}), [])
 assert.deepEqual(newsFormatWarnings({...brief(), editorial}).map(warning => warning.code), ['cover_brand_template'])
 assert.deepEqual(newsFormatWarnings(brief()), [], 'an official frame has no warning')
 assert.equal(normalizeEditorial({kind: 'update', cover_kind: 'brand_template'}, {today: '2026-12-10'}).cover_kind, 'brand_template')
 // The error for an unknown kind still asks for an official frame and does not offer the branded cover to new news.
 const message = newsFormatIssues({...brief(), editorial: {...editorial, cover_kind: 'slide'}}).find(issue => issue.code === 'cover_kind').message
 assert.match(message, /official_hero, official_screenshot, demo_frame, product_photo\./)
 assert.match(message, /brand_template только у старых новостей/)
})

test('source_title_generic: one or two sources named by their publisher', () => {
 const editorial = brief().editorial, source = editorial.sources[0]
 for (const title of ['Официальный анонс', 'Официальная публикация', 'Первоисточник', 'Анонс OpenAI', 'Official announcement', 'Блог']) rule('source_title_generic', {...brief(), editorial: {...editorial, sources: [{...source, title}]}})
 rule('source_title_generic', {...brief(), editorial: {...editorial, sources: []}})
 rule('source_title_generic', {...brief(), editorial: {...editorial, sources: [source, source, source]}})
 assert.ok(!codes({...brief(), editorial: {...editorial, sources: [source, {title: 'Google', url: 'https://blog.google/x'}]}}).includes('source_title_generic'))
})

test('category_unknown: the closed list of five rubrics', () => {
 assert.deepEqual([...NEWS_CATEGORIES], ['Модели', 'Контент и визуалы', 'Код и агенты', 'Работа и команды', 'Исследования'])
 for (const category of ['Инструменты', 'Новости ИИ', 'Блог', '']) rule('category_unknown', {...brief(), category})
 for (const category of NEWS_CATEGORIES) assert.ok(!codes({...brief(), category}).includes('category_unknown'))
})

test('batch_template: more than half of a batch of three shares extra headings; the NEWS v2 skeleton does not count', () => {
 const templated = '## Что нового\n\n- факт\n\n## Как устроено\n\nТекст.\n\n## Кому подойдёт\n\nТекст.'
 const own = index => `## Что нового\n\n- факт\n\n## Свой раздел ${index}\n\nТекст.\n\n## Ещё раздел ${index}\n\nТекст.`
 assert.equal(newsBatchFormatIssues([{body: templated}, {body: templated}, {body: own(3)}])[0].code, 'batch_template')
 assert.match(newsBatchFormatIssues([{body: templated}, {body: templated}, {body: own(3)}])[0].message, /2 из 3 новостей \(№ 1, 2\)/)
 assert.deepEqual(newsBatchFormatIssues([{body: templated}, {body: own(2)}, {body: own(3)}]), [])
 assert.deepEqual(newsBatchFormatIssues([{body: templated}, {body: templated}]), [], 'two articles are not a pattern')
 assert.deepEqual(newsBatchFormatIssues(examples.filter(item => item.editorial.format === 'brief').concat(brief())), [], 'the skeleton itself is the standard')
})

test('our media hosts are recognised after URL normalization', () => {
 for (const url of ['https://elaz-ed.vercel.app/news/a.webp', 'https://dcdepwdxvadhludnubis.supabase.co/storage/v1/object/public/news-media/2026-11-12/a.webp']) assert.equal(isSelfHostedNewsMedia(url), true, url)
 for (const url of ['https://elaz-ed.vercel.app/news/../secret.png', 'https://storage.googleapis.com/a.png', 'https://elaz-ed.vercel.app.evil.example/news/a.png', 'not a url']) assert.equal(isSelfHostedNewsMedia(url), false, url)
})

test('normalizer keeps NEWS v2 fields, rejects broken ones and leaves older metadata unchanged', () => {
 const today = '2026-11-16'
 const legacy = published[4].editorial
 assert.deepEqual(normalizeEditorial(legacy, {requireUpdateReview: true, today}), legacy)
 const full = {...brief().editorial, event_on: '2026-11-12', publisher: 'Anthropic', cover_source_url: 'https://claude.com/hero.png', offer: true}
 assert.deepEqual(normalizeEditorial(full, {requireUpdateReview: true, today}), full)
 assert.deepEqual(normalizeEditorial({kind: 'update', format: '', cover_kind: '', practice: {course_key: '', lesson_key: ''}, offer: false}, {today}), {kind: 'update'})
 for (const broken of [{format: 'long'}, {cover_kind: 'slide'}, {cover_source_url: 'javascript:alert(1)'}, {practice: {course_key: 'media'}}, {practice: {course_key: 'Media', lesson_key: 'block-6'}}, {practice: 'media'}, {offer: 'yes'}, {event_on: '2026-02-30'}]) {
  assert.throws(() => normalizeEditorial({kind: 'update', ...broken}, {today}), undefined, JSON.stringify(broken))
 }
 assert.equal(newsFieldsMatch(full, {...full}), true)
 assert.equal(newsFieldsMatch(full, legacy), false, 'an older API dropping the fields is not a successful save')
 assert.equal(newsFieldsMatch(legacy, legacy), true)
 // jsonb returns object keys in its own order: {cta, course_key, lesson_key}. That is the same saved value.
 const fromDatabase = {...full, practice: {cta: full.practice.cta, course_key: full.practice.course_key, lesson_key: full.practice.lesson_key}}
 assert.notEqual(JSON.stringify(fromDatabase.practice), JSON.stringify(full.practice))
 assert.equal(newsFieldsMatch(full, fromDatabase), true)
 assert.equal(newsFieldsMatch(full, {...full, practice: {...full.practice, cta: 'Другое'}}), false)
})

test('NEWS-FORMAT.md carries the examples verbatim, every rule code and no long dash or stock phrase', async () => {
 const doc = await read('docs/editorial/NEWS-FORMAT.md')
 const blocks = [...doc.matchAll(/```json\r?\n([\s\S]*?)\r?\n```/g)].map(match => JSON.parse(match[1]))
 for (const [index, example] of examples.entries()) assert.ok(blocks.some(block => JSON.stringify(block) === JSON.stringify(example)), `${exampleNames[index]} is shown in full`)
 for (const code of ['format_title', 'format_iso_date', 'format_dash', 'format_banned_phrase', 'format_source_in_body', 'format_length', 'format_template_heading', 'batch_template', 'format_hedges', 'format_lead', 'format_bullets', 'format_structure', 'format_inline_image', 'cover_credit_required', 'cover_kind', 'source_title_generic', 'category_unknown', 'cover_too_small', 'cover_not_self_hosted', 'practice_unknown', 'telegram_preview']) assert.ok(doc.includes(code), code)
 for (const file of ['docs/editorial/NEWS-FORMAT.md', 'docs/NEWS-AUTOMATION.md', 'docs/NEWS-PUBLISHING.md', 'content/news/_examples/README.md']) {
  const text = await read(file)
  assert.deepEqual(scanText(text.replace(/```json\n[\s\S]*?\n```/g, '')).hits.map(hit => `${file}:${hit.line} ${hit.kind} ${hit.phrase}`), [], file)
 }
 const automation = await read('docs/NEWS-AUTOMATION.md')
 assert.doesNotMatch(automation, /fixed sequence of headings|ISO event date and at least one complete primary source URL/)
 assert.match(automation, /NEWS-FORMAT\.md/)
 const readme = await read('content/news/_examples/README.md')
 for (const example of examples) for (const url of [example.cover_url, ...[...example.body.matchAll(/\]\((https:[^ )]+)/g)].map(match => match[1])]) {
  if (url.includes('/placeholder/')) assert.ok(readme.includes(url.split('/').pop()), `${url} is listed as a placeholder`)
 }
})

test('an illustrated walkthrough can use descriptive access and application headings', () => {
 const source = explainer()
 const body = source.body.replace('Доступ:', 'Кому доступно:').replace('Зачем тебе:', 'Как применить:')
 assert.deepEqual(codes({...source, body}),[])
 assert.ok(codes({...source, body:body.replace('Как применить:','')}).includes('format_structure'))
})

test('editorial advice checks the rendered lesson structure and avoids treating code as prose', async () => {
 const {draftAdvice,writingPrompt} = await import('../src/lib/writing.ts')
 const draft = 'Пример работы\n\n## Самостоятельная работа\n\nПодготовь ответ.\n\n## Критерии готовности\n\n- Сумма совпадает с чеком.\n\n## Проверь себя\n\nСумма не совпала. Что дальше?\n\n## Разбор ответа\n\nСравни строки.'
 assert.deepEqual(draftAdvice('lesson','','',draft),[])
 assert.ok(draftAdvice('lesson','','',draft.replace('## Разбор ответа','## Ответ')).some(s=>s.includes('Разбор ответа')))
 assert.ok(draftAdvice('guide','Как собрать макет','Как собрать макет','Пример').some(s=>s.includes('повторяет')))
 assert.deepEqual(draftAdvice('brief','','','~~~\nменяет правила игры\n~~~'),[])
 assert.match(writingPrompt('lesson','Проверка сметы'),/Проверка сметы/)
})
