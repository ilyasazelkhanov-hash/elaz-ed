import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { filterNewsPosts, groupNewsByDay, isDatedNews, newsCardSource, newsDay, newsDayLabel, newsSectionOf, nextNewsPost, sectionReadingOrder, updateSummary } from '../src/lib/discovery.ts'

const now = new Date(2026, 10, 16, 15, 0).getTime()
const post = (id, extra = {}) => ({ id, kind: 'lesson', course_id: null, published: true, published_at: new Date(now - id * 3600e3).toISOString(), title: `Материал ${id}`, subtitle: '', category: 'Инструменты', minutes: 2, ...extra })
const update = (id, event_on, extra = {}) => post(id, { editorial: { kind: 'update', event_on, sources: [{ title: 'Официальный анонс', url: 'https://openai.com/index/x' }] }, ...extra })
const defaults = { query: '', category: 'Все', topic: 'all', filter: 'new' }
const read = async file => JSON.parse(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'))

test('only editorial updates are news; guides, prompts and tool cards without them are «Разборы»', async () => {
 assert.equal(isDatedNews(update(1, '2026-11-12')), true)
 for (const editorial of [undefined, null, { kind: 'evergreen' }, { audience: 'без типа' }, 'update', { kind: 'UPDATE' }]) assert.equal(isDatedNews(post(1, { editorial })), false, JSON.stringify(editorial))
 // The committed packages: both November batches are news, the October archive is the library.
 const batches = [...await read('content/news/2026-11-07.json'), ...await read('content/news/2026-11-16.json')]
 assert.equal(batches.length, 10)
 assert.ok(batches.every(item => newsSectionOf(item) === 'news'))
 const archive = (await read('content/elaz-ed-2026-10/payload.json')).lessons
 assert.ok(archive.length > 60)
 assert.ok(archive.every(item => newsSectionOf(item) === 'library'))
 const mixed = [update(1, '2026-11-16'), post(2), update(3, '2026-11-15'), post(4, { editorial: { kind: 'evergreen' } })]
 assert.deepEqual(filterNewsPosts(mixed, { ...defaults, section: 'news' }, [], [], now).map(item => item.id), [1, 3])
 assert.deepEqual(filterNewsPosts(mixed, { ...defaults, section: 'library' }, [], [], now).map(item => item.id), [2, 4])
 assert.deepEqual(filterNewsPosts(mixed, { ...defaults, section: 'saved' }, [], [4, 1], now).map(item => item.id), [1, 4])
 assert.deepEqual(filterNewsPosts(mixed, { ...defaults, section: 'news', filter: 'unread' }, [1], [], now).map(item => item.id), [3])
 assert.deepEqual(filterNewsPosts(mixed, defaults, [], [], now).map(item => item.id), [1, 2, 3, 4], 'without a section the former mixed list')
 assert.equal(updateSummary(mixed, [1], now, 'news').unread, 1)
 assert.equal(updateSummary(mixed, [1], now).unread, 3)
})

test('day groups follow the event date: «Сегодня», «Вчера», then dates in words', () => {
 assert.equal(newsDayLabel('2026-11-16', now), 'Сегодня')
 assert.equal(newsDayLabel('2026-11-15', now), 'Вчера')
 assert.equal(newsDayLabel('2026-11-12', now), '12 ноября')
 assert.equal(newsDayLabel('2025-12-31', now), '31 декабря 2025')
 assert.equal(newsDayLabel(null, now), 'Без даты')
 // Publication order inside a batch interleaves event days; the groups do not repeat a day.
 const batch = [update(1, '2026-11-12'), update(2, '2026-11-13'), update(3, '2026-11-12'), update(4, '2026-11-16'), post(5, { published_at: 'not a date' }), update(6, '2026-02-31'), update(7, '2026-11-15')]
 const groups = groupNewsByDay(batch, now)
 const expectedFallbackDay = new Date(Date.parse(batch[5].published_at)).toLocaleDateString('sv')
 assert.deepEqual(groups.map(group => [group.label, group.posts.map(item => item.id)]), [['Сегодня', [4, 6]], ['Вчера', [7]], ['13 ноября', [2]], ['12 ноября', [1, 3]], ['Без даты', [5]]])
 assert.equal(newsDay(batch[5]), expectedFallbackDay, 'an impossible event date falls back to the publication day')
 assert.deepEqual(sectionReadingOrder(batch, 'news', now).map(item => item.id), [4, 6, 7, 2, 1, 3])
})

test('the card names the publisher, never «Официальный анонс»; a guide shows its rubric', () => {
 assert.equal(newsCardSource(update(1, '2026-11-12')), 'OpenAI')
 assert.equal(newsCardSource(post(2, { editorial: { kind: 'update', publisher: 'Google DeepMind', sources: [{ title: 'Google', url: 'https://blog.google/x' }] } })), 'Google DeepMind')
 assert.equal(newsCardSource(post(3, { category: 'Промпты' })), 'Промпты')
})

test('«Следующая новость» continues the opened list and falls back for a direct link', () => {
 const list = [{ id: 1 }, { id: 2 }, { id: 3 }]
 assert.deepEqual(nextNewsPost(2, list), { id: 3 })
 assert.equal(nextNewsPost(3, list), null)
 assert.deepEqual(nextNewsPost(9, [], list), { id: 1 })
 assert.deepEqual(nextNewsPost(1, [{ id: 7 }], list), { id: 2 }, 'a stale queue without the article is ignored')
 assert.equal(nextNewsPost(1, [], [{ id: 1 }]), null)
})
