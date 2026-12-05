const kinds = ['boundary', 'error', 'rejection'] as const
const codes = ['type', 'reference', 'syntax', 'range', 'network', 'unknown'] as const
const routes = ['home', 'blog', 'courses', 'profile', 'academy', 'space', 'advent', 'top', 'other'] as const

export type ClientErrorKind = typeof kinds[number]
export type ClientErrorProps = Record<string, string> & {
  kind: ClientErrorKind
  code: typeof codes[number]
  route: typeof routes[number]
}

function allowed<const T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === 'string' && values.some(item => item === value)
}

export function cleanClientError(value: unknown): ClientErrorProps | null {
  if (!value || typeof value !== 'object') return null
  const { kind, code, route } = value as Record<string, unknown>
  if (!allowed(kinds, kind)) return null
  return {
    kind,
    code: allowed(codes, code) ? code : 'unknown',
    route: allowed(routes, route) ? route : 'other',
  }
}
