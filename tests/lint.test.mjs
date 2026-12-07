import assert from 'node:assert/strict'
import test from 'node:test'
import { lintSrc, lintText } from '../scripts/lint.mjs'

test('lintText catches forbidden patterns and reports line numbers', () => {
  const issues = lintText('src/example.tsx', [
    'const ok = 1',
    'const x = eval("1")',
    'const cls = "transition-all bg-[var(--aurora)]"',
    'console.log("debug")',
  ].join('\n'))
  assert.deepEqual(
    issues.map(i => `${i.line}:${i.rule}`),
    ['2:no-eval', '3:no-transition-all', '3:no-gradient-bg-color', '4:no-console-log'],
  )
})

test('lintSrc passes on current repository src/', () => {
  const { filesCount, issues } = lintSrc()
  assert.ok(filesCount > 50)
  assert.deepEqual(issues, [])
})
