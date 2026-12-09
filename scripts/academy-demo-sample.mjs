/** Public sample: one module with self-checks and no grading configuration. */
export function academyDemoSample(catalog) {
  const copy = structuredClone(catalog)
  const entities = copy.entities.filter(node =>
    ['CORE-000', 'CORE-000-M1'].includes(node.code) || (node.kind === 'lesson' && node.parent_code === 'CORE-000-M1'))
  const codes = new Set(entities.map(node => node.code))
  const links = copy.links.filter(link => codes.has(link.target_code))
  const sources = new Set(links.map(link => link.source_code))
  entities.push(...copy.entities.filter(node => node.kind === 'source' && sources.has(node.code)))

  const course = entities.find(node => node.code === 'CORE-000')
  course.title = 'Знакомство с обучением · демо'
  course.data = { level: 'Core', hours: 1, outcome: 'Попробуй вводный модуль: чтение, практика и самостоятельная проверка.' }

  const lab = entities.find(node => node.code === 'CORE-000-M1-L3')
  lab.data.format = 'guided_demo'

  const selfCheck = entities.find(node => node.code === 'CORE-000-M1-L4')
  selfCheck.title = 'Проверка критического мышления'
  selfCheck.data.format = 'microlecture'
  selfCheck.data.artifact = selfCheck.data.deliverable = 'Разбор трёх утверждений с подтверждениями'
  for (const block of selfCheck.data.content_blocks) {
    block.text = block.text
      .replace('Практика перед квизом.', 'Практика.')
      .replace('После квиза перепишите', 'После самопроверки перепиши')
      .replace('Объясните свой выбор словами, даже если угадали правильный ответ.', 'Объясни свой выбор своими словами.')
      .replace('Этот разбор тренирует способ чтения, не подсказывая варианты квиза.', 'Этот разбор тренирует способ чтения.')
      .replace('и затем самостоятельно пройди квиз.', 'и сверяйся с вопросами для самопроверки.')
    if (block.study && block.learning_role === 'beginner') {
      block.study.situation = block.study.situation.replace('Этот разбор тренирует способ чтения, не подсказывая варианты квиза.', 'Этот разбор тренирует способ чтения.')
      block.study.steps = block.study.steps.map(step => step.replace('и затем самостоятельно пройди квиз.', 'и сверяйся с вопросами для самопроверки.'))
    }
  }
  selfCheck.data.content_blocks.push({
    type: 'markdown',
    text: [
      '### Самопроверка по двум вопросам',
      '',
      'Ответь своими словами. Используй разбор ниже, чтобы проверить ход мысли.',
      '',
      '1. Помощник утверждает, что клиенту обязаны вернуть деньги за три дня. Как проверить, что этот срок применим к конкретному договору?',
      '2. Два чата повторили один и тот же срок возврата. Что могло бы стать независимым подтверждением?',
      '',
      'К первому вопросу. Найди актуальную норму и проверь, распространяется ли она на эту страну, покупку и условия договора. Если данных не хватает, обозначь, что требуется уточнить.',
      '',
      'Ко второму вопросу. Открой официальный источник, который прямо подтверждает срок и условия его применения.',
    ].join('\n'),
  })

  return { entities, links, prerequisites: [], sample_revision: 2 }
}
