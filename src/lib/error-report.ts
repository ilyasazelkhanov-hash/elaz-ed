export type ClientErrorKind = 'boundary' | 'error' | 'rejection'

export interface ClientErrorProps {
  [key: string]: string
  kind: ClientErrorKind
  message: string
}

const MAX_PROPS_JSON = 280
const SECRET_PARAM_RE = /(tgWebAppData|initData|token|key|secret)=[^&\s]+/gi

function extractMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name || 'Error'
  if (typeof error === 'string') return error
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string') {
    return (error as { message: string }).message
  }
  return 'Unknown error'
}

function sanitize(value: string, maxLen: number): string {
  const cleaned = value.replace(SECRET_PARAM_RE, '$1=[redacted]').replace(/\s+/g, ' ').trim()
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned
}

/**
 * Formats a frontend error into compact props that fit the server's 300-byte limit.
 */
export function buildClientErrorProps(
  kind: ClientErrorKind,
  error: unknown,
  source?: string,
  route?: string,
): ClientErrorProps {
  let msgLimit = 120
  const cleanSource = source ? sanitize(source, 60) : ''
  const cleanRoute = route ? sanitize(route, 40) : ''
  for (let i = 0; i < 4; i++) {
    const props: ClientErrorProps = {
      kind,
      message: sanitize(extractMessage(error), msgLimit) || 'Error',
    }
    if (cleanSource) props.source = cleanSource
    if (cleanRoute) props.route = cleanRoute
    if (JSON.stringify(props).length <= MAX_PROPS_JSON) return props
    msgLimit = Math.max(20, Math.floor(msgLimit / 2))
  }
  return { kind, message: sanitize(extractMessage(error), 20) || 'Error' }
}

/**
 * Creates a deduplicated, session-capped reporter so error loops never flood the events table.
 */
export function createErrorReporter(
  send: (props: ClientErrorProps) => void,
  opts: { maxPerSession?: number; dedupeMs?: number; now?: () => number } = {},
) {
  const maxPerSession = opts.maxPerSession ?? 10
  const dedupeMs = opts.dedupeMs ?? 60_000
  const now = opts.now ?? (() => Date.now())
  let count = 0
  const seen = new Map<string, number>()

  return function report(kind: ClientErrorKind, error: unknown, source?: string, route?: string): boolean {
    if (count >= maxPerSession) return false
    const props = buildClientErrorProps(kind, error, source, route)
    const key = `${props.kind}:${props.message}`
    const ts = now()
    const prev = seen.get(key)
    if (prev !== undefined && ts - prev < dedupeMs) return false
    seen.set(key, ts)
    count += 1
    send(props)
    return true
  }
}
