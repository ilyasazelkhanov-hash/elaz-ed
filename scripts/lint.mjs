import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'test-results', 'platform-kit'])

const RULES = [
  {
    id: 'no-eval',
    message: 'Avoid eval() or new Function()',
    pattern: /\b(?:eval\s*\(|new\s+Function\s*\()/,
  },
  {
    id: 'no-transition-all',
    message: 'Use explicit transition properties instead of transition-all',
    pattern: /\btransition-all\b/,
  },
  {
    id: 'no-gradient-bg-color',
    message: 'Use [background:var(--aurora)] instead of bg-[var(--aurora)]',
    pattern: /\bbg-\[var\(--aurora\)\]/,
  },
  {
    id: 'no-console-log',
    message: 'Remove console.log from production src/',
    pattern: /\bconsole\.log\s*\(/,
  },
]

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue
    const full = path.join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      walk(full, files)
    } else if (CODE_EXTS.has(path.extname(entry))) {
      files.push(full)
    }
  }
  return files
}

export function lintText(relPath, content, rules = RULES) {
  const issues = []
  const lines = content.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    for (const rule of rules) {
      if (rule.pattern.test(line)) {
        issues.push({ file: relPath, line: i + 1, rule: rule.id, message: rule.message })
      }
    }
  }
  return issues
}

export function lintSrc(rootDir = ROOT) {
  const srcDir = path.join(rootDir, 'src')
  const files = walk(srcDir)
  const issues = []
  for (const file of files) {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/')
    const content = readFileSync(file, 'utf8')
    issues.push(...lintText(rel, content))
  }
  return { filesCount: files.length, issues }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('lint.mjs')) {
  const { filesCount, issues } = lintSrc(ROOT)
  if (issues.length > 0) {
    for (const issue of issues) {
      console.error(`${issue.file}:${issue.line} [${issue.rule}] ${issue.message}`)
    }
    process.exit(1)
  }
  console.log(`lint: ${filesCount} files checked, 0 issues`)
}
