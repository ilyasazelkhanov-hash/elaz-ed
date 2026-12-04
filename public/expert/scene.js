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
  scene.addEventListener('change', event => {
    try {
      localStorage.setItem(storageKey, event.target.value)
    } catch {
      // Saving is optional.
    }
  })
}
