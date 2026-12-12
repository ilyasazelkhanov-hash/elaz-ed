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
})();

// Decorative effects never replace text. The unenhanced ribbon is an ordinary list.
(function () {
  if (!window.matchMedia || !window.IntersectionObserver) return
  var preference = window.matchMedia('(prefers-reduced-motion: reduce)')
  var ribbon = document.querySelector('[data-xp-ribbon]')
  var toggle = ribbon && ribbon.querySelector('button')
  var playing = true
  var visible = false

  if (toggle) {
    var sync = function () {
      var enabled = !preference.matches
      ribbon.classList.toggle('xp-ribbon-ready', enabled)
      ribbon.classList.toggle('xp-ribbon-running', enabled && playing && visible && !document.hidden)
      toggle.hidden = !enabled
      toggle.setAttribute('aria-pressed', String(playing))
    }
    toggle.addEventListener('click', function () {
      playing = !playing
      sync()
    })
    var monitor = new window.IntersectionObserver(function (entries) {
      visible = entries[0].isIntersecting
      sync()
    })
    monitor.observe(ribbon)
    document.addEventListener('visibilitychange', sync)
    preference.addEventListener('change', sync)
    sync()
  }

  var reveal = new window.IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting || preference.matches) return
      entry.target.classList.add('xp-arrive')
      reveal.unobserve(entry.target)
    })
  }, {rootMargin: '0px 0px -8% 0px'})
  document.querySelectorAll('.xp-sec h2, .xp-final h2').forEach(function (heading) { reveal.observe(heading) })

  var pointer = window.matchMedia('(hover: hover) and (pointer: fine)')
  var reset = function (element) {
    element.classList.remove('xp-tracking')
    var properties = ['--xp-mx','--xp-my','--xp-rx','--xp-ry']
    properties.forEach(function (key) { element.style.removeProperty(key) })
  }
  var surfaces = document.querySelectorAll('.xp-stage, .xp-offers li, .xp-demos a')
  surfaces.forEach(function (element) {
    element.addEventListener('pointermove', function (event) {
      if (preference.matches || !pointer.matches || event.pointerType !== 'mouse') return
      var box = element.getBoundingClientRect()
      if (!box.width || !box.height) return
      var x = Math.max(0,Math.min(1,(event.clientX-box.left)/box.width))
      var y = Math.max(0,Math.min(1,(event.clientY-box.top)/box.height))
      element.style.setProperty('--xp-mx', (x*100).toFixed(1)+'%')
      element.style.setProperty('--xp-my', (y*100).toFixed(1)+'%')
      element.style.setProperty('--xp-rx', ((.5-y)*4).toFixed(1)+'deg')
      element.style.setProperty('--xp-ry', ((x-.5)*4).toFixed(1)+'deg')
      element.classList.add('xp-tracking')
    })
    element.addEventListener('pointerleave', function () { reset(element) })
    element.addEventListener('pointercancel', function () { reset(element) })
  })
  var resetSurfaces = function () { surfaces.forEach(reset) }
  preference.addEventListener('change', resetSurfaces)
  pointer.addEventListener('change', resetSurfaces)
})()
