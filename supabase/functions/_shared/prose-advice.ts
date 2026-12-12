import { fold, proseLines } from './news-text.ts'

// Suggestions only. A long quote or a deliberate repetition can be legitimate.
export function proseAdvice({title, subtitle, body}: {title: string; subtitle: string; body: string}) {
 const advice: {code:string; message:string}[] = []
 const normalize = (text: string) => fold(text).replace(/[^\p{L}\p{N}]+/gu,' ').trim()
 const lead = normalize(subtitle), headline = normalize(title)
 const paragraphs = proseLines(body).join('\n').split(/\n\s*\n/).map(s => s.trim()).filter(s => s && !/^(?:#|!\[|>)/.test(s))
 const opener = normalize(paragraphs[0] ?? '')
 if ((headline && (lead === headline || opener === headline)) || (lead && (opener === lead || opener.startsWith(lead + ' ')))) {
  advice.push({code:'repeated_lead',message:'Вступление повторяет заголовок или лид. Начни с последствия для читателя.'})
 }
 const text = fold([title,subtitle,...paragraphs].join(' '))
 const filler = text.match(/в современном мире|в эпоху (?:ии|искусственного интеллекта)|открывает новые горизонты|меняет правила игры|выходит на новый уровень|погрузимся в мир/u)
 if (filler) advice.push({code:'generic_phrase',message:`Замени «${filler[0]}» наблюдаемым изменением или примером.`})
 if (paragraphs.some(p => !/^[-*+]|^\d+[.)]/.test(p) && p.replace(/https?:\/\/\S+/g,'').split(/\s+/).length > 90)) {
  advice.push({code:'dense_paragraph',message:'Есть абзац длиннее 90 слов. Проверь на телефоне, где меняется мысль и можно сделать паузу.'})
 }
 return advice
}
