// Carries a traffic source tag and a campaign code from a public page into the Telegram link:
// /start/warmup?s=ig&k=3fa1 -> ...?start=<param>_srcig_k3fa1. Without ?s the tag comes from utm_source.
// The pages work without this file; then the entry is simply counted as untagged.
// Tags, the code and the limit are the same as in supabase/functions/_shared/entry-sources.ts (checked by a test).
// data-launch="startapp" on the script tag opens the Mini App directly (?startapp=) instead of the bot chat (?start=).
(function () {
  var TAGS = ['ig', 'fb', 'tg', 'ta', 'me', 'yt', 'tt']
  var UTM = { instagram: 'ig', ig: 'ig', facebook: 'fb', fb: 'fb', telegram: 'tg', tg: 'tg' }
  var LIMIT = 64
  var CODE = /^[a-z0-9]{4,6}$/
  var MARKED = /(?:^|_)(?:src[a-z0-9]{1,6}|k[a-z0-9]{4,6})$/
  var BOT = 'https://t.me/elazart_bot'
  var script = document.currentScript
  var attribute = function (name) { return (script && script.getAttribute(name)) || '' }
  var query = new URLSearchParams(location.search)
  // Typed by hand in an ad cabinet: IG and 3FA1 mean the same as ig and 3fa1.
  var fromUrl = (query.get('s') || '').toLowerCase()
  var fromUtm = (query.get('utm_source') || '').toLowerCase()
  var tag = TAGS.indexOf(fromUrl) >= 0 ? fromUrl : Object.prototype.hasOwnProperty.call(UTM, fromUtm) ? UTM[fromUtm] : attribute('data-default')
  if (TAGS.indexOf(tag) < 0) tag = ''
  var code = (query.get('k') || '').toLowerCase()
  if (!CODE.test(code)) code = ''
  var launch = attribute('data-launch') === 'startapp' ? 'startapp' : 'start'
  if (!tag && !code && launch === 'start') return
  var mark = function (param) {
    if (MARKED.test(param)) return param
    var parts = [param, tag ? 'src' + tag : '', code ? 'k' + code : '']
    var full = parts.filter(Boolean).join('_')
    if (full.length <= LIMIT) return full
    // The route is never cut: the code goes first, then the tag.
    var withTag = [param, tag ? 'src' + tag : ''].filter(Boolean).join('_')
    return withTag.length <= LIMIT ? withTag : param
  }
  var pageQuery = [tag ? 's=' + tag : '', code ? 'k=' + code : ''].filter(Boolean).join('&')
  var links = document.querySelectorAll('a[href]')
  for (var index = 0; index < links.length; index += 1) {
    var link = links[index]
    var href = link.getAttribute('href') || ''
    if (href === BOT || href.indexOf(BOT + '?start=') === 0) {
      var param = href === BOT ? '' : href.slice((BOT + '?start=').length)
      if (!/^[\w-]*$/.test(param)) continue
      var next = mark(param)
      if (next.length > LIMIT) continue
      link.setAttribute('href', next ? BOT + '?' + launch + '=' + next : launch === 'startapp' ? BOT + '?startapp' : BOT)
    } else if (pageQuery && /^\/[a-z0-9-]+(?:\/[A-Za-z0-9-]+)*$/.test(href)) {
      // Another static public page: keep the tag and the code so that they reach the Telegram button there.
      link.setAttribute('href', href + '?' + pageQuery)
    }
  }
})()
