// Клуб мастера (кит) на домене OG: ?platform или /space. Чужой продукт открывается только
// с флагом сборки VITE_PLATFORM_ENABLED или как витрина «Для бизнеса» (?demo и известная industry), SEPARATION-7.

type Place = Pick<Location, 'pathname' | 'search' | 'hash'>

// Витрины «Для бизнеса»: тот же список, что в src/PlatformSpace.tsx и в ServicesScreen (src/screens/Experience.tsx).
// С другой industry кит открыл бы не витрину, а настоящий клуб мастера со входом в управление.
const showcases = new Set(['coffee', 'fashion', 'construction', 'company', 'expert'])

/** open: показать кит; redirect: адрес главной без ?platform и /space, если кит закрыт. */
export function platformRoute(place: Place, enabled: boolean): { open: boolean; redirect: string | null } {
  const params = new URLSearchParams(place.search)
  const space = place.pathname.startsWith('/space')
  if (!params.has('platform') && !space) return { open: false, redirect: null }
  if (enabled || (params.has('demo') && showcases.has(params.get('industry') ?? ''))) return { open: true, redirect: null }
  params.delete('platform')
  const search = params.toString()
  // Хэш сохраняется: в Telegram в нём приходят данные запуска.
  return { open: false, redirect: `${space ? '/' : place.pathname}${search ? `?${search}` : ''}${place.hash}` }
}
