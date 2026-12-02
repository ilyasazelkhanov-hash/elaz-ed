export const cases = [
  {id:'normal', title:'Обычная заявка', inputs:'«Мира», mira@example.kz', result:'«Вы записаны». Появилась одна заявка.', bug:false, explanation:'Имя и почта подходят. Одна заявка и подтверждение соответствуют правилам.'},
  {id:'email', title:'Почта без @', inputs:'«Аян», ayan.example.kz', result:'«Вы записаны». Появилась одна заявка.', bug:true, explanation:'По правилам форма должна была показать ошибку почты и не сохранить заявку.'},
  {id:'duplicate', title:'Две заявки после одного нажатия', inputs:'«Дана», dana@example.kz', result:'«Вы записаны». Появились две заявки.', bug:true, explanation:'Один клик с корректными данными должен создавать ровно одну заявку.'}
]
export function assess(cases, answers) {
  const results=cases.map(({id,bug})=>{
    const answer=answers.get(id)
    return {id, answered: typeof answer === 'boolean', correct: answer === bug}
  })
  return {results, count:results.filter(item=>item.correct).length, complete:results.every(item=>item.answered)}
}
