// Author page /ilyas: the phone dock, reveal on scroll, counting figures and pointer effects.
// Techniques follow open demos (smr0x/simple-website-animations, Aceternity UI card spotlight and 3D card),
// rewritten in plain JS: the site's CSP allows scripts only from its own domain.
// Without this file the page is complete and static.
(function () {
  var root = document.documentElement
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  var fine = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches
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

  // The headline appears word by word. Screen readers keep the whole sentence.
  var title = document.querySelector('.xp-hero h1')
  if (title && !title.querySelector('.xp-w')) {
    var words = (title.textContent || '').split(/\s+/).filter(Boolean)
    title.setAttribute('aria-label', words.join(' '))
    title.innerHTML = ''
    words.forEach(function (word, index) {
      var outer = document.createElement('span'), inner = document.createElement('span')
      outer.className = 'xp-w'; outer.setAttribute('aria-hidden', 'true')
      inner.textContent = word; inner.style.setProperty('--i', String(index))
      outer.appendChild(inner); title.appendChild(outer); title.appendChild(document.createTextNode(' '))
    })
  }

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
  }, {threshold: 0.15})
  document.querySelectorAll('[data-xp-reveal]').forEach(function (node) { revealing.observe(node) })

  // Parallax: the three phones drift apart at different speeds while the hero scrolls away.
  var stage = document.querySelector('.xp-stage')
  if (stage) {
    var ticking = false
    var drift = function () {
      ticking = false
      var top = stage.getBoundingClientRect().top
      stage.style.setProperty('--sy', String(Math.max(-1, Math.min(1, -top / window.innerHeight))))
    }
    window.addEventListener('scroll', function () { if (!ticking) { ticking = true; window.requestAnimationFrame(drift) } }, {passive: true})
    drift()
  }

  if (!fine) return

  // Cards follow the pointer: a soft spotlight everywhere, a 3D tilt with glare on the larger ones.
  var tilted = '.xp-stage, .xp-plan, .xp-offers li, .xp-demos a, .xp-screens .xp-phone'
  document.querySelectorAll('.xp-pains li, .xp-offers li, .xp-facts li, .xp-faq details, .xp-demos a, .xp-plan').forEach(function (card) {
    card.classList.add('xp-glow')
    var tilt = card.matches(tilted)
    card.addEventListener('pointermove', function (event) {
      var box = card.getBoundingClientRect()
      var x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height
      card.style.setProperty('--mx', (x * 100).toFixed(1) + '%')
      card.style.setProperty('--my', (y * 100).toFixed(1) + '%')
      if (tilt) {
        card.style.setProperty('--rx', ((0.5 - y) * 10).toFixed(2) + 'deg')
        card.style.setProperty('--ry', ((x - 0.5) * 12).toFixed(2) + 'deg')
      }
    })
    card.addEventListener('pointerleave', function () {
      card.style.removeProperty('--rx'); card.style.removeProperty('--ry')
    })
    if (tilt) card.classList.add('xp-tilt')
  })
  var stageTilt = document.querySelector('.xp-hero')
  if (stage && stageTilt) {
    stageTilt.addEventListener('pointermove', function (event) {
      var box = stageTilt.getBoundingClientRect()
      stage.style.setProperty('--rx', (((event.clientY - box.top) / box.height - 0.5) * -8).toFixed(2) + 'deg')
      stage.style.setProperty('--ry', (((event.clientX - box.left) / box.width - 0.5) * 14).toFixed(2) + 'deg')
    })
    stageTilt.addEventListener('pointerleave', function () { stage.style.removeProperty('--rx'); stage.style.removeProperty('--ry') })
  }

  // The main buttons lean a little toward the pointer.
  document.querySelectorAll('.btn.main').forEach(function (button) {
    button.addEventListener('pointermove', function (event) {
      var box = button.getBoundingClientRect()
      button.style.setProperty('--bx', ((event.clientX - box.left - box.width / 2) * 0.12).toFixed(1) + 'px')
      button.style.setProperty('--by', ((event.clientY - box.top - box.height / 2) * 0.25).toFixed(1) + 'px')
    })
    button.addEventListener('pointerleave', function () { button.style.removeProperty('--bx'); button.style.removeProperty('--by') })
  })
})()
