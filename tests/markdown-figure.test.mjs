import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const moduleUrl = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
async function compile(path, imports) {
 const file = new URL(path, import.meta.url)
 let { code } = await transformWithOxc(await readFile(file, 'utf8'), file.pathname, { lang: path.endsWith('.tsx') ? 'tsx' : 'ts', jsx: { runtime: 'automatic' } })
 return moduleUrl(code.replace(/from (["'])([^"']+)\1/g, (_, quote, name) => `from ${JSON.stringify(imports[name] ?? import.meta.resolve(name))}`))
}
const image = await compile('../src/MarkdownImage.tsx', {})
const { default: MarkdownImpl } = await import(await compile('../src/MarkdownImpl.tsx', {
 './lib/plain-dashes': new URL('../src/lib/plain-dashes.ts', import.meta.url).href,
 './lib/tg': moduleUrl('export const copyText=async()=>true;export const haptic={};export const openLink=()=>{}'),
 './ui': moduleUrl('export const Tap=()=>null'),
 './MarkdownTable': moduleUrl('export const MarkdownTable=({children})=>children'),
 './MarkdownImage': image,
 './LessonAnimation': moduleUrl('export const LessonAnimation=()=>null'),
 './lib/lesson-animations': moduleUrl('export const lessonAnimations={}'),
}))
const render = text => renderToStaticMarkup(createElement(MarkdownImpl, { text }))

test('a titled image is a figure with its caption, outside any paragraph', () => {
 const html = render('Абзац.\n\n![Окно Claude в Google Meet со списком задач](https://elaz-ed.vercel.app/news/a.webp "Кадр: Anthropic")\n\nДальше.')
 assert.match(html, /<figure class="learning-figure"><button[^>]+aria-label="Увеличить изображение: Окно Claude в Google Meet со списком задач"[^>]*><img src="https:\/\/elaz-ed\.vercel\.app\/news\/a\.webp" alt="Окно Claude в Google Meet со списком задач"/)
 assert.match(html, /<figcaption>Кадр: Anthropic<\/figcaption><\/figure>/)
 assert.doesNotMatch(html, /<p>\s*<figure|Нажми, чтобы увеличить/)
 assert.match(html, /<p>Абзац\.<\/p>/)
})

test('an image without a title and an image inside text keep the former layout', () => {
 const plain = render('![Схема](https://example.org/s.png)')
 assert.match(plain, /<p><button[^>]+class="learning-image"[\s\S]*Нажми, чтобы увеличить[\s\S]*<\/button><\/p>/)
 assert.doesNotMatch(plain, /<figure/)
 const inline = render('Смотри ![кадр](https://example.org/k.png "Кадр: Google") здесь.')
 assert.match(inline, /^<div[^>]*><div>Смотри <figure/)
 assert.doesNotMatch(inline, /<p>[^]*<figure/)
})
