import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { newsExcerpt, newsShareText, newsTelegramPost, newsPublisher } from '../supabase/functions/_shared/news.ts'

test('summary uses article substance, strips markdown and keeps a strict length',()=>{
  const body='**Статус: П. 25.10.2026.**\n\n## Что изменилось\n\nИнструмент собирает [слайды](https://example.org) по источникам. ![обложка](https://example.org/a.png)\n\n### Применение\n\n'+'Подготовь план выступления. '.repeat(100)
  const excerpt=newsExcerpt({body,subtitle:'Краткая подпись'})
  assert(excerpt.includes('Инструмент собирает слайды по источникам.'))
  assert(!/https:|Статус:|!\[|##/.test(excerpt))
  assert(excerpt.length<=480)
})
test('user share is concise and full article link is included by Telegram separately',()=>{
  const text=newsShareText({title:'Новая модель',body:'Модель готовит черновик ролика по трём референсам.'})
  assert(text.includes('Новая модель'));assert(text.includes('по трём референсам'))
  assert(text.length<700)
})
test('bot post escapes HTML, keeps the article link out of the text and fits a photo caption',()=>{
  const post=newsTelegramPost({id:42,title:'Текст <script> & тест',body:'Описание '.repeat(200),emoji:'🤖'}, {username:'elazart_bot',main_app:true})
  assert(post.text.includes('&lt;script&gt; &amp; тест'))
  // Every caller attaches the link as the inline button; a raw URL in the text duplicated it.
  assert.doesNotMatch(post.text,/https?:|Читать полностью/)
  assert.equal(post.link,'https://t.me/elazart_bot?startapp=l42')
  assert.equal(newsTelegramPost({id:42,title:'Т',body:'Б'},{username:'elazart_bot'},7).link,'https://t.me/elazart_bot?start=l42_r7')
  assert.throws(()=>newsTelegramPost({id:0,title:'Т'},{username:'elazart_bot'}),/invalid_news_link/)
  assert(post.text.length<=1024)
})

const bot={username:'elazart_bot',main_app:true}
const examplesDir=new URL('../content/news/_examples/',import.meta.url)
const examples=async()=>Promise.all((await readdir(examplesDir)).filter(name=>name.endsWith('.json')).sort().map(async name=>JSON.parse(await readFile(new URL(name,examplesDir),'utf8'))))
const published=async()=>(await Promise.all(['2026-11-07','2026-11-16'].map(async day=>JSON.parse(await readFile(new URL(`../content/news/${day}.json`,import.meta.url),'utf8'))))).flat()

test('NEWS v2 post is title, lead, three items of «Что нового» and the publisher',async()=>{
  const [meetings]=await examples()
  const {text}=newsTelegramPost({...meetings,id:5},bot)
  const blocks=text.split('\n\n')
  assert.equal(blocks[0],`🎙 <b>${meetings.title}</b>`)
  assert.equal(blocks[1],meetings.subtitle,'the lead goes in full')
  assert.deepEqual(blocks[2].split('\n'),['• После встречи остаются заметки, расшифровка и созданные материалы. Аудио не сохраняется.','• К подключённым сервисам Claude обращается только с разрешения.','• По ходу разговора Claude отвечает на вопросы участников.'])
  assert.equal(blocks[3],'Источник: Anthropic')
  assert.equal(blocks.length,4)
  assert.equal(newsShareText(meetings),`${meetings.title}\n\n${meetings.subtitle}`)
})

test('every example and every published news makes a clean post: whole sentences, no URL, ISO date, dash or dangling link caption',async()=>{
  for(const [index,article] of [...await examples(),...await published()].entries()){
    const {text}=newsTelegramPost({...article,id:index+1},bot), plain=text.replace(/<[^>]+>/g,'')
    assert.ok(text.length<=1024,article.title)
    assert.doesNotMatch(plain,/https?:|\d{4}-\d{2}-\d{2}|\u2014|Читать полностью/,article.title)
    assert.doesNotMatch(plain,/(?:Анонс|Первоисточник|Официальн\S+ (?:анонс|материал|публикация))[^.\n]*\.?\n\nИсточник/,article.title)
    assert.match(plain,/\n\nИсточник: (?:Anthropic|Google|OpenAI|ElevenLabs)$/,article.title)
    const sentences=plain.split('\n\n').slice(1,-1).join(' ').match(/[.!?…](?=\s|$)/g)??[]
    assert.ok(sentences.length>=2,article.title)
    for(const block of plain.split('\n\n').slice(1,-1))assert.match(block.trim(),/[.!?…»)]$/,`${article.title}: ${block}`)
    const share=newsShareText(article)
    assert.ok(share.startsWith(article.title.replace(/\u2014/g,'-')),article.title)
    assert.doesNotMatch(share,/\u2014|по ссылке|https?:/,article.title)
  }
})

test('older posts without a list keep the lead and whole body sentences, not the text after a heading-only cut',async()=>{
  const wallet=(await published()).find(article=>article.title.startsWith('ChatGPT Wallet'))
  const {text}=newsTelegramPost({...wallet,id:6},bot)
  assert.match(text,/13 ноября OpenAI представила ChatGPT Wallet\./)
  assert.match(text,/Перед оплатой человек видит товары/,'the paragraph right under «## Как устроено» survives')
  assert.doesNotMatch(text,/Анонс OpenAI/)
  assert.match(text,/Источник: OpenAI$/,'a generic source title falls back to the known publisher of the host')
})

test('publisher prefers the explicit field, then a named source, then the host',()=>{
  assert.equal(newsPublisher({publisher:'Google DeepMind',sources:[{title:'Google',url:'https://blog.google/a'}]}),'Google DeepMind')
  assert.equal(newsPublisher({sources:[{title:'Anthropic',url:'https://claude.com/a'},{title:'OpenAI',url:'https://openai.com/b'}]}),'Anthropic, OpenAI')
  assert.equal(newsPublisher({sources:[{title:'Официальный анонс',url:'https://www.elevenlabs.io/blog/x'}]}),'ElevenLabs')
  assert.equal(newsPublisher({sources:[{title:'Официальная публикация',url:'https://news.example.org/x'}]}),'news.example.org')
  assert.equal(newsPublisher(null),'')
})

test('a subtitle cut mid-word by the old 200-character limit never reaches the post or the share text',()=>{
  // Archive articles copied the start of the body into the subtitle and cut it at 200 characters.
  const body='Три сервиса из подборки помогают следить за восстановлением лимитов: codex-reset показывает прогноз для Codex, limitreset собирает уведомления по нескольким инструментам, claude-resets сообщает о сбросе Claude по почте. Такие оценки удобно использовать для планирования работы.\n\n## Открыть ресурс\n\n- [codex-reset.com](https://codex-reset.com/)\n- [limitreset.net](https://limitreset.net/)'
  const copied={id:7,title:'Когда восстановятся лимиты ИИ-сервисов',subtitle:body.slice(0,200),body}
  assert.match(copied.subtitle,/о сбро$/)
  const post=newsTelegramPost(copied,bot).text, share=newsShareText(copied)
  for(const text of [post,share])assert.doesNotMatch(text,/о сбро(?!с)/)
  assert.equal(post.match(/Три сервиса из подборки/g).length,1,'a lead copied from the body is not repeated by the excerpt')
  assert.match(share,/по почте\.$/)
  // A course lesson subtitle cut by the same limit keeps only its complete sentences.
  const lesson={id:8,title:'Анализ таблицы',subtitle:'Таблица расчётов и короткая записка. Если загрузка или анализ файлов не доступны на твоём тарифе, вставь три строки как текст и посчитай контроль вручную. Покупка подписки не нужна для поним',body:'## Шаги\n\n- Посчитай итог по каналам.\n- Проверь единицы на графике.'}
  assert.equal(newsShareText(lesson),'Анализ таблицы\n\nТаблица расчётов и короткая записка. Если загрузка или анализ файлов не доступны на твоём тарифе, вставь три строки как текст и посчитай контроль вручную.')
  const single={id:9,title:'Т',subtitle:'Одно длинное предложение без точки в конце, которое продолжается и продолжается, пока ограничение в двести знаков не обрезает его прямо посреди слова и оставляет читателю непонятный обр',body:''}
  assert.match(newsShareText(single),/непонятный…$/)
  // Short fragments without a period are deliberate subtitles and stay as written.
  assert.equal(newsShareText({title:'Т',subtitle:'Проверяем возможности агента до начала сборки',body:''}),'Т\n\nПроверяем возможности агента до начала сборки')
})

test('a first list of bare links does not turn into link-caption bullets',()=>{
  const article={id:10,title:'blocks.so: готовые блоки для сайта',subtitle:'Формы, навигацию, таблицы и целые экраны можно начать с готового кода из blocks.so.',body:'Формы, навигацию, таблицы и целые экраны можно начать с готового кода из blocks.so. Передай агенту выбранный компонент и объясни, какие данные нужны.\n\n## Открыть ресурс\n\n- [blocks.so](https://blocks.so/)\n- <https://blocks.so/docs>'}
  const {text}=newsTelegramPost(article,bot)
  assert.doesNotMatch(text,/• |blocks\.so\n|blocks\.so$/)
  assert.equal(text.match(/Формы, навигацию/g).length,1,'the lead equal to the first sentence is not repeated')
  assert.match(text,/Передай агенту выбранный компонент/)
  // Items with real text stay, even next to a bare link.
  const mixed=newsTelegramPost({...article,body:'## Что нового\n\n- [blocks.so](https://blocks.so/)\n- 40 готовых блоков форм и таблиц.\n- Код копируется в проект целиком.'},bot).text
  assert.match(mixed,/• 40 готовых блоков форм и таблиц\.\n• Код копируется в проект целиком\./)
  assert.doesNotMatch(mixed,/• blocks\.so/)
})
