import {ogTextInteractions} from './og-text-interactions.ts'
import {ogMediaInteractions} from './og-media-interactions.ts'
import {ogAutomationInteractions} from './og-automation-interactions.ts'
import {ogFoundationsCodingInteractions} from './og-foundations-coding-interactions.ts'
import {ogCodingInteraction} from './og-coding-interactions.ts'
import type {GuideChallenge,GuideStep} from './guide-interactions'

/** Original, public formative examples. Never imports or embeds the paid lesson payload. */
export type OGLessonInteraction = {
 id:string
 steps:GuideStep[]
 challenges:GuideChallenge[]
}
const choose=(prompt:string,correct:number,options:[string,string][]):GuideChallenge=>({
 type:'choice',prompt,correct,options:options.map(([text,why])=>({text,why}))
})
export const ogLessonInteractions:Record<string,OGLessonInteraction>={
 ...ogTextInteractions,
 ...ogMediaInteractions,
 ...ogAutomationInteractions,
 ...ogFoundationsCodingInteractions,

 'coding/block-7':ogCodingInteraction,
 'foundations/block-1':{
  id:'og-foundations-block-1-v1',
  steps:[
   {title:'Сначала критерий, потом генерация',text:'Учебный пример: онлайн-встреча клуба «Фокус», 7 ноября, 19:00 по Алматы, 45 минут, 20 мест, бесплатно. Это вымышленные данные, не анонс события. Задача: написать короткий анонс без дополнительных обещаний.'},
   {title:'Найди добавленное обещание',text:'Черновик: «7 ноября в 19:00 по Алматы научим автоматизации за 45 минут. Бесплатно, всего 20 мест. Каждый гарантированно удвоит доход». Сверяем каждое утверждение с брифом, а не с уверенностью автора.'},
   {title:'Сделай проверку повторяемой',text:'Качественный результат можно проверить ещё раз. Сохрани исходные факты, задание, итог и список проверок. Название модели само по себе не объясняет, почему результат подходит.'}
  ],
  challenges:[
   choose('Какой критерий можно проверить по исходнику?',1,[
    ['Анонс должен быть гениальным','Это субъективная оценка без способа проверки.'],
    ['Дата, время, часовой пояс, длительность и условия совпадают с брифом','Все эти поля заданы. Их можно сверить по одному.'],
    ['Участники точно придут','Посещаемость нельзя гарантировать качеством текста.']
   ]),
   choose('Что нужно убрать из черновика?',2,[
    ['Часовой пояс','Он задан и помогает понять время встречи.'],
    ['Число мест','20 мест явно указаны в учебных данных.'],
    ['Гарантию удвоения дохода','В брифе нет такой гарантии. Красивый текст не разрешает придумывать обещания.']
   ]),
   {type:'order',prompt:'Собери порядок проверки нового анонса.',items:['Сверить итог с обязательными полями','Зафиксировать исходные факты и ограничения','Получить черновик по заданию'],answer:[1,2,0],explanation:'Сначала фиксируем вход и ограничения, затем создаём черновик, после сверяем результат. Исправленный вариант тоже проверяем.'}
  ]
 },
 'foundations/foundations-context':{
  id:'og-foundations-context-v1',
  steps:[
   {title:'Раздели факты и процедуру',text:'brief.md содержит дату и условия встречи. procedure.md задаёт порядок обработки. decision-log.md хранит принятые решения. Один файл не заменяет остальные: процедура не подтверждает дату.'},
   {title:'Не склеивай конфликтующие версии',text:'Учебная папка содержит brief.md с датой 7 ноября и brief-v2.md с датой 14 ноября. Пользователь пока не назначил главный источник. Суффикс v2 полезен, но не заменяет явного правила приоритета.'},
   {title:'Проверь перенос в новый разговор',text:'После уточнения brief-v2.md назначен главным. Новый разговор должен получить нужные файлы и правило приоритета. Попроси выписать дату и неизвестные поля до создания анонса, затем сам сверь с исходником.'}
  ],
  challenges:[
   choose('Помощнику передали только procedure.md. Можно подтвердить дату встречи?',0,[
    ['Нет, нужен источник фактов','Процедура описывает действия, а не подтверждает дату.'],
    ['Да, по памяти вчерашнего чата','Память не заменяет доступный проверяемый вход.'],
    ['Да, если ответ уверенный','Уверенный тон не подтверждает источник.']
   ]),
   choose('Что делать до выбора главного брифа?',1,[
    ['Молча выбрать 14 ноября','Новое имя файла не доказывает согласование даты.'],
    ['Показать конфликт и запросить правило приоритета','Это предотвращает скрытое смешивание версий.'],
    ['Написать две даты в одном анонсе','Так результат становится неоднозначным, а конфликт остаётся.']
   ]),
   choose('Какой результат соответствует уточнению?',2,[
    ['7 ноября из старого чата','После уточнения действует brief-v2.md.'],
    ['14 ноября и придуманная ссылка регистрации','Правильная дата не оправдывает выдуманную ссылку.'],
    ['14 ноября, остальные поля сверены, отсутствующая ссылка отмечена','Так результат опирается на назначенный вход, а неизвестное не выдумано.']
   ])
  ]
 }
}

// Exact UTF-8 SHA-256 of reviewed source bodies. Deliberately no whitespace normalization.
// This guard checks compatibility, NOT authorization: Reader still receives gated bodies.
export const reviewedLessonHashes:Record<string,string>={
 "foundations/block-1": "0965c2d1384dfcc4dafb90ea84f6bc905117b336f16aa134877241480dedae6c",
 "foundations/foundations-context": "5205537649faa4506070c374e710a60c763bd8ff03c0125ccedbe89d80fcd326",
 "foundations/block-connections": "eb64935416513cf21ac56e613d6200326ecbef608e109e872585a900fb05d303",
 "foundations/foundations-skill": "734a473b1ea1b9f2e15e62ce9a92d885e274f47c3a4bee20dffbfcfd763cf17b",
 "foundations/block-openbot": "dbfd03147513ed375702ec99f3793d3d8bbaa37ffad6425ab99aa7f21396ff8d",
 "foundations/foundations-compare": "983ed5353c14b4913e179b0a3fc16c642466336ad014e924fd0daa0fa6e75bca",
 "text/block-2": "be476d641c7bf65615f9794d7cc43ea756b12823239ad91fb3fbce4a62747bf7",
 "text/text-notebook": "ae107c672eccdeb4fb5600c54323229c7e7f48ef959452c64d9b43dd631d9f4d",
 "text/block-3": "a7dfcd33689e5e1ac89fbbbb0af538f4d485edbf155ada706af0e614a9d63b7c",
 "text/text-report": "bbccf621f6e1195de35ff6d39155e2698b8215d7c1b6ba9b108d259e3f1264c4",
 "text/text-deck": "9a933878910d4ec970723b41d3d158c0cb1f29e3c3fda65168202bcebae19874",
 "text/text-project": "3271c06613e63b0c1d37fffaa07d444684c213579a7ad7ced087da0755802e00",
 "text/presentation-brief": "cb34d3cbde13ff2396dfc2aff5f496075b1c3b31a86714f7e9c83dc3d1b5cf6b",
 "text/carousel-brief": "9240566fed0f2001210b73fd64210cd813ed5019101b5a3825ab83b9b8a8550e",
 "media/block-4": "134a5b3e4c7fec4e4798e71dbd3f32c170bffeda090605cda509ffa01145b1a8",
 "media/block-5": "24bf7d39adf62f8ed198c01d5fff3dfdc58f0049310e10f1fdd2b4c79c1552cb",
 "media/block-6": "c8ad70895b2922ed7939bb8e8140c96af982ad515a9ac49a9b32cef04c8c229b",
 "media/block-music": "df93a0a3142f23a5ba9eedb274cddfa38b999fe0a00602d6a0460afdf5b51879",
 "media/media-repurpose": "1bd8da0604fb37b25faff2084ea0f7f4c5ea1ebaa83126a267fe8be6331d91b7",
 "media/media-project": "05ce5f92c7bacae4a4cab3a0983b74396fd5ee5dca858e1a6e71c9b4b31fa572",
 "coding/block-7": "b69c9a876a4cfbb2279fc0f76237b635ec06006031f16e409950710100eadb58",
 "coding/coding-spec": "efca5e8b5108e40c71b105ac04b401eb5dcb9d4e5b7dc5c622e69a6b0a38eb08",
 "coding/block-opencode": "8843c6af3d69a2d9b2e1a8b2fb4b4c5e8eab704723ed9409455d58e20e68947b",
 "coding/coding-mcp": "952d64c19a4d9125dde95f5ee4f50e520db56906a83dcee0477a2c4ac615f6dc",
 "coding/coding-version": "7414e20d200f0323c72413d799f02701cf60b79b513829ff0bbf604abd9cc843",
 "coding/block-agent-reach": "8cb38ecbba444b57d461ebd7aa39493724d7eafc2f556bd96fa8e8218c95d18f",
 "automation/block-native-automation": "1a9a4fb221c47e98402e9123753ca6e6d2368f956f77f247a13d74c6c18e67d2",
 "automation/automation-files": "0dba3155cee1ca41198d2d2d16eb805ded9fba3d957b47daa7d362327d50ce60",
 "automation/automation-connectors": "428f6b443342f452aa2c10ec2cde5ae1cbe0a70d9b20f82a77d351ec58153da1",
 "automation/block-8": "09a3c8abc5474a3138efd9bdbf9e3412ba45973dc8875e18748307e404c79613",
 "automation/automation-canvas": "ff7b82bb5f8de00a5374f09cf67d5a29c80a8618a7e7af1e8be8404c5a2ad08f",
 "automation/automation-project": "1872afddfda2d9968c5c9877f6c666ca7bebe08944667453e8759aaf768fed4e",
 "automation/deal-radar": "90aae0a44f5366f805698da44b581fbacd516438fbead10ae7535b7d61fee199"
}
export async function ogLessonInteraction(course:string,lesson:string,body?:string):Promise<OGLessonInteraction|undefined>{
 const key=course+'/'+lesson, expected=reviewedLessonHashes[key]
 if(!expected||!body||!globalThis.crypto?.subtle)return undefined
 try{
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))
  const actual=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
  return actual===expected ? ogLessonInteractions[key] : undefined
 }catch{return undefined}
}
