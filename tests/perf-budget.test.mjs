import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkBudget } from '../scripts/perf-budget.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const budget = { selectors: ['App'], tolerance: 0.05, metrics: { 'htmlInitial.js.gzipBytes': 1000, 'selectedScenario.js.gzipBytes': 4000 } }
const report = (initial, scenario, selectors = ['App']) => ({
  htmlInitial: { js: { gzipBytes: initial } },
  selectedScenario: { selectors, js: { gzipBytes: scenario } },
})

test('a build inside the tolerance passes and reports the change', () => {
  const result = checkBudget(report(1020, 3900), budget)
  assert.equal(result.ok, true)
  assert.deepEqual(result.problems, [])
  assert.deepEqual(result.rows.map(row => [row.metric, row.limit, row.changePercent, row.ok]), [
    ['htmlInitial.js.gzipBytes', 1050, 2, true],
    ['selectedScenario.js.gzipBytes', 4200, -2.5, true],
  ])
})

test('the limit itself passes and one byte above it fails with the metric named', () => {
  assert.equal(checkBudget(report(1050, 4200), budget).ok, true)
  const result = checkBudget(report(1051, 4200), budget)
  assert.equal(result.ok, false)
  assert.equal(result.problems.length, 1)
  assert.match(result.problems[0], /^htmlInitial\.js\.gzipBytes: 1051 bytes is above the limit of 1050/)
  assert.equal(result.rows.find(row => row.metric === 'selectedScenario.js.gzipBytes').ok, true)
})

test('every exceeded metric is reported, not only the first', () => {
  const result = checkBudget(report(2000, 9000), budget)
  assert.equal(result.problems.length, 2)
})

test('a metric missing from the report fails instead of passing silently', () => {
  const broken = report(1000, 4000)
  delete broken.htmlInitial
  const result = checkBudget(broken, budget)
  assert.equal(result.ok, false)
  assert.match(result.problems[0], /htmlInitial\.js\.gzipBytes: missing in the report/)
  for (const value of [0, -5, 12.5, '1000', null]) {
    assert.equal(checkBudget(report(value, 4000), budget).ok, false, String(value))
  }
})

test('a report measured for other chunks is not compared with this budget', () => {
  const result = checkBudget(report(1000, 4000, ['App', 'Academy']), budget)
  assert.equal(result.ok, false)
  assert.match(result.problems[0], /selectors \["App","Academy"\], budget expects \["App"\]/)
  assert.deepEqual(result.rows, [])
})

test('a broken budget file is rejected', () => {
  const good = report(1000, 4000)
  assert.equal(checkBudget(good, { ...budget, tolerance: undefined }).ok, false)
  assert.equal(checkBudget(good, { ...budget, tolerance: -0.1 }).ok, false)
  assert.equal(checkBudget(good, { ...budget, tolerance: 0.9 }).ok, false)
  assert.equal(checkBudget(good, { ...budget, metrics: {} }).ok, false)
  assert.equal(checkBudget(good, { ...budget, metrics: { 'htmlInitial.js.gzipBytes': 0 } }).ok, false)
  assert.equal(checkBudget(good, { ...budget, metrics: { 'htmlInitial.js.gzipBytes': 10.5 } }).ok, false)
  assert.equal(checkBudget(good, null).ok, false)
})

test('the command exits with an error only when the budget is exceeded', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'og-perf-budget-'))
  const budgetFile = path.join(directory, 'budget.json')
  writeFileSync(budgetFile, JSON.stringify(budget))
  const run = (initial) => {
    const reportFile = path.join(directory, `report-${initial}.json`)
    writeFileSync(reportFile, JSON.stringify(report(initial, 4000)))
    return spawnSync(process.execPath, ['scripts/perf-budget.mjs', '--report', reportFile, '--budget', budgetFile], { cwd: root, encoding: 'utf8', windowsHide: true })
  }
  const passed = run(1000)
  assert.equal(passed.status, 0, passed.stderr)
  assert.match(passed.stdout, /Asset budget passed\./)
  const failed = run(5000)
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, /htmlInitial\.js\.gzipBytes: 5000 bytes is above the limit/)
  assert.equal(spawnSync(process.execPath, ['scripts/perf-budget.mjs'], { cwd: root, encoding: 'utf8', windowsHide: true }).status, 1)
})

test('the committed budget is well formed and accepts a build equal to its baseline', () => {
  const committed = JSON.parse(readFileSync(path.join(root, 'docs/performance/budget.json'), 'utf8'))
  assert.deepEqual(committed.selectors, ['App'])
  assert.ok(committed.tolerance > 0 && committed.tolerance <= 0.1)
  assert.deepEqual(Object.keys(committed.metrics), ['htmlInitial.js.gzipBytes', 'htmlInitial.css.gzipBytes', 'selectedScenario.js.gzipBytes'])
  for (const value of Object.values(committed.metrics)) assert.ok(Number.isInteger(value) && value > 0)
  // A report that equals the baseline must pass against the committed file.
  const same = { htmlInitial: { js: {}, css: {} }, selectedScenario: { selectors: committed.selectors, js: {} } }
  for (const [metric, value] of Object.entries(committed.metrics)) {
    const keys = metric.split('.')
    keys.slice(0, -1).reduce((node, key) => node[key], same)[keys.at(-1)] = value
  }
  assert.equal(checkBudget(same, committed).ok, true)
})
