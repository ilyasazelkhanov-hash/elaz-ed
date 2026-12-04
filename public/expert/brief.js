const brief = document.querySelector('[data-og-brief]')

if (brief) {
  brief.hidden = false
  brief.addEventListener('submit', event => {
    event.preventDefault()
    const task = brief.elements.task
    if (!task.value.trim()) {
      task.value = ''
      task.reportValidity()
      return
    }
    const contact = new URL(brief.dataset.contact)
    contact.searchParams.set('text', [
      'Привет, Ильяс! Посмотрел кейс OG CRE8R и хочу обсудить приложение.',
      `Проект: ${brief.elements.type.value}`,
      `Задача: ${task.value.trim()}`,
    ].join('\n'))
    location.assign(contact)
  })
}
