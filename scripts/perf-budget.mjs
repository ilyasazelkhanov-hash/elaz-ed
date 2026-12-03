import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Compares a perf-assets.mjs report with the committed budget and fails on growth.
// It checks build inventory only: it says nothing about network time or responsiveness.
// Usage: node scripts/perf-budget.mjs --report test-results/perf-assets.json [--budget docs/performance/budget.json]

const MAX_TOLERANCE = 0.5
const at = (object, path) => path.split('.').reduce((value, key) => value?.[key], object)
const wholeBytes = value => Number.isInteger(value) && value > 0

/** Pure check: returns every row and every problem instead of stopping at the first one. */
export function checkBudget(report, budget) {
  const problems = []
  const rows = []
  const tolerance = budget?.tolerance
  if (typeof tolerance !== 'number' || !(tolerance >= 0 && tolerance <= MAX_TOLERANCE)) {
    problems.push(`Budget tolerance must be a number from 0 to ${MAX_TOLERANCE}`)
  }
  const metrics = Object.entries(budget?.metrics ?? {})
  if (!metrics.length) problems.push('Budget lists no metrics')
  const expected = JSON.stringify(budget?.selectors ?? null)
  const measured = JSON.stringify(report?.selectedScenario?.selectors ?? null)
  if (expected !== measured) {
    problems.push(`Report was built for selectors ${measured}, budget expects ${expected}`)
  }
  if (problems.length) return { ok: false, rows, problems }

  for (const [metric, baseline] of metrics) {
    if (!wholeBytes(baseline)) {
      problems.push(`${metric}: budget baseline must be a positive whole number of bytes`)
      continue
    }
    const actual = at(report, metric)
    if (!wholeBytes(actual)) {
      problems.push(`${metric}: missing in the report`)
      continue
    }
    const limit = Math.floor(baseline * (1 + tolerance))
    const ok = actual <= limit
    rows.push({ metric, baseline, limit, actual, changePercent: Number((((actual - baseline) / baseline) * 100).toFixed(2)), ok })
    if (!ok) problems.push(`${metric}: ${actual} bytes is above the limit of ${limit} (baseline ${baseline}, tolerance ${tolerance * 100}%)`)
  }
  return { ok: problems.length === 0, rows, problems }
}

function parseArgs(argv) {
  const options = { report: null, budget: 'docs/performance/budget.json' }
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index]
    const value = argv[index + 1]
    if (!value || !['--report', '--budget'].includes(flag)) {
      throw new Error('Usage: node scripts/perf-budget.mjs --report report.json [--budget docs/performance/budget.json]')
    }
    options[flag.slice(2)] = value
  }
  if (!options.report) throw new Error('--report is required')
  return options
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const options = parseArgs(process.argv.slice(2))
  const read = file => JSON.parse(readFileSync(resolve(file), 'utf8'))
  const result = checkBudget(read(options.report), read(options.budget))
  for (const row of result.rows) {
    const sign = row.changePercent > 0 ? '+' : ''
    console.log(`${row.ok ? 'ok  ' : 'FAIL'} ${row.metric}: ${row.actual} bytes, baseline ${row.baseline} (${sign}${row.changePercent}%), limit ${row.limit}`)
  }
  for (const problem of result.problems) console.error(`Asset budget: ${problem}`)
  if (!result.ok) {
    console.error('Asset budget failed. Reduce the bundle, or raise docs/performance/budget.json on purpose as described in docs/performance/assets.md.')
    process.exit(1)
  }
  console.log('Asset budget passed.')
}
