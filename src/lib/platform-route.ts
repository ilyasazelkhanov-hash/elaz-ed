// Клуб мастера (кит) на домене OG: ?platform или /space. Чужой продукт открывается только
// с флагом сборки VITE_PLATFORM_ENABLED или как витрина «Для бизнеса» (?demo и industry), SEPARATION-7.

type Place = Pick<Location, 'pathname' | 'search' | 'hash'>

/** open: показать кит; redirect: адрес главной без ?platform и /space, если кит закрыт. */
export function platformRoute(place: Place, enabled: boolean): { open: boolean; redirect: string | null } {
  const params = new URLSearchParams(place.search)
  const space = place.pathname.startsWith('/space')
  if (!params.has('platform') && !space) return { open: false, redirect: null }
  if (enabled || (params.has('demo') && !!params.get('industry'))) return { open: true, redirect: null }
  params.delete('platform')
  const search = params.toString()
  // Хэш сохраняется: в Telegram в нём приходят данные запуска.
  return { open: false, redirect: `${space ? '/' : place.pathname}${search ? `?${search}` : ''}${place.hash}` }
}
