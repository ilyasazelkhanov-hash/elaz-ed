const brief = document.querySelector('[data-og-brief]')

if (brief) {
  const task = brief.elements.task
  const copy = brief.querySelector('[data-og-brief-copy]')
  const manual = brief.querySelector('[data-og-brief-manual]')
  const manualText = manual.querySelector('textarea')
  const status = brief.querySelector('[data-og-brief-status]')
  let copyVersion = 0

  const message = () => {
    if (!task.value.trim()) task.value = ''
    if (!brief.reportValidity()) return null
    return [
      'Привет, Ильяс! Посмотрел кейс OG CRE8R и хочу обсудить приложение.',
      `Проект: ${brief.elements.type.value}`,
      `Задача: ${task.value.trim()}`,
    ].join('\n')
  }

  const resetCopy = () => {
    copyVersion += 1
    manual.hidden = true
    manualText.value = ''
    status.textContent = ''
  }

  brief.hidden = false
  brief.addEventListener('input', event => {
    if (event.target === task || event.target === brief.elements.type) resetCopy()
  })
  brief.addEventListener('submit', event => {
    event.preventDefault()
    const text = message()
    if (!text) return
    const contact = new URL(brief.dataset.contact)
    contact.searchParams.set('text', text)
    location.assign(contact)
  })
  copy.addEventListener('click', async () => {
    resetCopy()
    const text = message()
    if (!text) return
    const version = copyVersion
    try {
      await navigator.clipboard.writeText(text)
      if (version !== copyVersion) return
      status.textContent = 'Бриф скопирован.'
    } catch {
      if (version !== copyVersion) return
      manualText.value = text
      manual.hidden = false
      manualText.focus()
      manualText.select()
      status.textContent = 'Автоматически скопировать не удалось. Скопируй выделенный текст вручную.'
    }
  })
}
