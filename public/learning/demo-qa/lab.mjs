import {cases, assess} from './cases.mjs'
const form = document.querySelector('#exercise')
const list = document.querySelector('#cases')
const score = document.querySelector('#score')
const report = document.querySelector('#debrief')
const views = new Map()
const element = (tag,text) => {
  const node=document.createElement(tag)
  if (text !== undefined) node.textContent=text
  return node
}
for (const item of cases) {
  const box=element('fieldset')
  const context=element('p','Ввод: '+item.inputs+'. Одно нажатие «Записаться».')
  context.id=item.id+'-input'
  const observed=element('p','Факт: '+item.result)
  observed.className='observed'
  observed.id=item.id+'-fact'
  const choices=element('div')
  choices.className='choices'
  for (const [value,title] of [['ok','Работает по правилам'],['bug','Есть баг']]) {
    const label=element('label')
    const input=element('input')
    Object.assign(input,{type:'radio',name:item.id,value})
    label.append(input,document.createTextNode(title))
    choices.append(label)
  }
  const feedback=element('p')
  feedback.className='feedback'
  feedback.id=item.id+'-feedback'
  feedback.hidden=true
  box.setAttribute('aria-describedby',[context.id,observed.id,feedback.id].join(' '))
  box.append(element('legend',item.title),context,observed,choices,feedback)
  list.append(box)
  views.set(item.id,feedback)
}
document.querySelector('#actions').hidden=false

form.addEventListener('submit', event=>{
  event.preventDefault()
  const data=new FormData(form)
  const answers=new Map(cases.flatMap(({id})=>data.has(id)?[[id,data.get(id)==='bug']]:[]))
  const result=assess(cases,answers)
  for(const [index,item] of cases.entries()) {
    const state=result.results[index]
    const feedback=views.get(item.id)
    feedback.hidden=!state.answered
    feedback.dataset.kind=state.correct?'good':'retry'
    feedback.textContent=state.correct?'Верно. '+item.explanation:'Сверь результат с правилами и попробуй ещё раз.'
  }
  score.textContent=result.complete?`${result.count} из ${cases.length} верно.`:'Выбери вариант в каждой записи.'
  report.hidden=!result.complete || result.count!==cases.length
  if(!result.complete) form.elements[result.results.find(item=>!item.answered).id][0]?.focus()
})
form.addEventListener('change', event=>{
  const feedback=views.get(event.target.name)
  if(feedback) {feedback.hidden=true;feedback.textContent=''}
  score.textContent=''
  report.hidden=true
})
form.addEventListener('reset', ()=>{
  for(const feedback of views.values()){feedback.hidden=true;feedback.textContent=''}
  score.textContent=''
  report.hidden=true
})
