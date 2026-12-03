import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { buildClientErrorProps, createErrorReporter } from '../src/lib/error-report.ts'

test('buildClientErrorProps redacts secrets and fits server 300-byte limit', () => {
  const longMsg = 'Boom tgWebAppData=secret123&initData=abc ' + 'x'.repeat(300)
  const props = buildClientErrorProps('error', new Error(longMsg), 'assets/App-12345.js:42', '#/courses/1')
  assert.equal(props.kind, 'error')
  assert.ok(!props.message.includes('secret123'))
  assert.ok(props.message.includes('tgWebAppData=[redacted]'))
  assert.ok(JSON.stringify(props).length <= 280)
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
