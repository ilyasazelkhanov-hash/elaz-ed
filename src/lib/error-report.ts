import { cleanClientError, type ClientErrorKind, type ClientErrorProps } from '../../supabase/functions/api/client-error-event.ts'

export type { ClientErrorKind } from '../../supabase/functions/api/client-error-event.ts'

export function buildClientErrorProps(kind: ClientErrorKind, error: unknown, location: string): ClientErrorProps {
  const code = error instanceof TypeError ? 'type' :
    error instanceof ReferenceError ? 'reference' :
    error instanceof SyntaxError ? 'syntax' :
    error instanceof RangeError ? 'range' :
    typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'NetworkError' ? 'network' : 'unknown'
  const segment = location.replace(/^#?\//, '').split(/[/?#]/, 1)[0]
  const route = segment === '' ? 'home' : segment === 'ai-practice-season' ? 'advent' : segment
  return cleanClientError({ kind, code, route })!
}

/** Keeps only bounded error categories and stops repetitive reporting in a session. */
export function createErrorReporter(
  send: (props: ClientErrorProps) => void,
  opts: { maxPerSession?: number; dedupeMs?: number; now?: () => number } = {},
) {
  const maxPerSession = opts.maxPerSession ?? 10
  const dedupeMs = opts.dedupeMs ?? 60_000
  const now = opts.now ?? (() => Date.now())
  let count = 0
  const seen = new Map<string, number>()

  return function report(kind: ClientErrorKind, error: unknown, location = '/'): boolean {
    if (count >= maxPerSession) return false
    const props = buildClientErrorProps(kind, error, location)
    const key = `${props.kind}:${props.code}:${props.route}`
    const ts = now()
    const prev = seen.get(key)
    if (prev !== undefined && ts - prev < dedupeMs) return false
    seen.set(key, ts)
    count += 1
    send(props)
    return true
  }
}
