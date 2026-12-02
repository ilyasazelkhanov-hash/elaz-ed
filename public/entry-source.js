// Carries a traffic source tag from a public page into the Telegram link: /ilyas?s=ig -> ...?start=<param>_srcig.
// The pages work without this file; then the entry is simply counted as untagged.
// Tags and the suffix are the same as in src/lib/entry-source.ts: change both together.
(function () {
  var TAGS = ['ig', 'tg', 'me', 'yt', 'tt']
  var LIMIT = 64
  var BOT = 'https://t.me/elazart_bot'
  var script = document.currentScript
  var fromUrl = new URLSearchParams(location.search).get('s') || ''
  var tag = TAGS.indexOf(fromUrl) >= 0 ? fromUrl : (script && script.getAttribute('data-default')) || ''
  if (TAGS.indexOf(tag) < 0) return
  var tagged = /(?:^|_)src(?:ig|tg|me|yt|tt)$/
  var links = document.querySelectorAll('a[href]')
  for (var index = 0; index < links.length; index += 1) {
    var link = links[index]
    var href = link.getAttribute('href') || ''
    if (href === BOT || href.indexOf(BOT + '?start=') === 0) {
      var param = href === BOT ? '' : href.slice((BOT + '?start=').length)
      if (!/^[\w-]*$/.test(param) || tagged.test(param)) continue
      var next = param ? param + '_src' + tag : 'src' + tag
      if (next.length <= LIMIT) link.setAttribute('href', BOT + '?start=' + next)
    } else if (/^\/[a-z0-9-]+(?:\/[A-Za-z0-9-]+)*$/.test(href)) {
      // Another static public page: keep the tag so that it reaches the Telegram button there.
      link.setAttribute('href', href + '?s=' + tag)
    }
  }
})()
