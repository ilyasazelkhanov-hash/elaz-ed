// Shows the phone dock with the one action only while neither in-page button is on screen.
(function () {
  var dock = document.querySelector('[data-xp-dock]')
  var targets = document.querySelectorAll('[data-xp-cta]')
  if (!dock || !targets.length || !('IntersectionObserver' in window)) return
  var seen = new Set()
  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) { if (entry.isIntersecting) seen.add(entry.target); else seen.delete(entry.target) })
    dock.hidden = seen.size > 0
  })
  targets.forEach(function (target) { observer.observe(target) })
})()
