const scene = document.querySelector('[data-og-scene]')
const storageKey = 'og:expert:scene:v1'

if (scene) {
  try {
    const saved = localStorage.getItem(storageKey)
    if (saved === 'wide' || saved === 'detail') {
      scene.querySelector(`input[value="${saved}"]`).checked = true
    }
  } catch {
    // The scene still works when local storage is unavailable.
  }
  const status = scene.querySelector('[data-og-shot-status]')
  scene.addEventListener('change', event => {
    const choice = event.target.value
    if (choice !== 'wide' && choice !== 'detail') return
    status.textContent = scene.querySelector(`[data-og-shot-feedback="${choice}"]`).textContent
    try {
      localStorage.setItem(storageKey, choice)
    } catch {
      // Saving is optional.
    }
  })
}
