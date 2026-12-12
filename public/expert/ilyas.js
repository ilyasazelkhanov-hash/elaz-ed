// Optional phone dock. With JavaScript off, the two regular contact links still work.
(function () {
  var dock = document.querySelector('[data-xp-dock]')
  var targets = document.querySelectorAll('[data-xp-cta]')
  if (!dock || !targets.length || !window.IntersectionObserver) return
  var visible = new Set()
  var shouldHide = true
  var sync = function () {
    // Keep a focused link available until the visitor moves focus away.
    dock.hidden = shouldHide && !dock.contains(document.activeElement)
  }
  dock.addEventListener('focusout', function () { window.setTimeout(sync, 0) })
  var observer = new window.IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) visible.add(entry.target)
      else visible.delete(entry.target)
    })
    shouldHide = visible.size > 0
    sync()
  })
  targets.forEach(function (target) { observer.observe(target) })
})()
