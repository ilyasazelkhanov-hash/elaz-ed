import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { buildClientErrorProps, createErrorReporter } from '../src/lib/error-report.ts'

test('buildClientErrorProps keeps only coarse categories and routes', () => {
  const props = buildClientErrorProps('error', new TypeError('synthetic draft'), '#/courses/1?key=synthetic')
  assert.deepEqual(props, { kind: 'error', code: 'type', route: 'courses' })
  assert.deepEqual(buildClientErrorProps('rejection', 'synthetic text', '/unknown/42'), { kind: 'rejection', code: 'unknown', route: 'other' })
})

test('createErrorReporter deduplicates within window and caps per session', () => {
  const sent = []
  let now = 1_000
  const report = createErrorReporter(p => sent.push(p), { maxPerSession: 3, dedupeMs: 60_000, now: () => now })

  assert.equal(report('error', 'same error'), true)
  assert.equal(report('error', 'same error'), false)
  now += 61_000
  assert.equal(report('error', 'same error'), true)
  assert.equal(report('rejection', 'another error'), true)
  assert.equal(report('boundary', 'fourth error'), false)
  assert.equal(sent.length, 3)
})

test('client_error is allowed in server CLIENT_EVENTS and wired in main.tsx', () => {
  const api = readFileSync('supabase/functions/api/index.ts', 'utf8')
  assert.match(api, /CLIENT_EVENTS\s*=\s*\[[^\]]*'client_error'/)
  const main = readFileSync('src/main.tsx', 'utf8')
  assert.match(main, /unhandledrejection/)
  assert.match(main, /reportError\('boundary'/)
})
