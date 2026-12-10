// Author page /ilyas: the phone dock, reveal on scroll and counting figures. Without this file the page is complete and static.
(function () {
  var root = document.documentElement
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  var Observer = window.IntersectionObserver

  // The dock with the one action shows only while neither in-page button is on screen.
  var dock = document.querySelector('[data-xp-dock]')
  var targets = document.querySelectorAll('[data-xp-cta]')
  if (dock && targets.length && Observer) {
    var seen = new Set()
    var docking = new Observer(function (entries) {
      entries.forEach(function (entry) { if (entry.isIntersecting) seen.add(entry.target); else seen.delete(entry.target) })
      dock.hidden = seen.size > 0
    })
    targets.forEach(function (target) { docking.observe(target) })
  }

  if (still || !Observer) return
  root.classList.add('xp-motion')

  // Figures count up from zero once; the text in the HTML stays the final value.
  var count = function (node) {
    var match = /^(\d+)(.*)$/.exec(node.textContent || '')
    if (!match) return
    var end = Number(match[1]), tail = match[2], start = null
    var step = function (time) {
      if (start === null) start = time
      var share = Math.min(1, (time - start) / 900)
      node.textContent = Math.round(end * (1 - Math.pow(1 - share, 3))) + tail
      if (share < 1) window.requestAnimationFrame(step)
    }
    window.requestAnimationFrame(step)
  }

  var revealing = new Observer(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return
      entry.target.classList.add('xp-in')
      entry.target.querySelectorAll('[data-xp-count]').forEach(count)
      revealing.unobserve(entry.target)
    })
  }, {threshold: 0.2})
  document.querySelectorAll('[data-xp-reveal]').forEach(function (node) { revealing.observe(node) })
})()
