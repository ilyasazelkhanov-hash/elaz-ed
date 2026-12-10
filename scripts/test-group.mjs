// Запускает группы test:* одной зоны по таблице TEST_GROUPS из scripts/zones.mjs.
// Без оболочки: каждая группа идёт отдельным процессом node, как в scripts/test-all.mjs.
//   node scripts/test-group.mjs og            все группы OG (npm run test:og)
//   node scripts/test-group.mjs academy       группы Academy
//   node scripts/test-group.mjs platform-kit  группы копии мастера (npm run test:platform-kit)
//   node scripts/test-group.mjs og --list     только показать состав
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { TEST_GROUPS, testGroupsOf, testGroupZone } from './zones.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2), zone = { master: 'platform-kit' }[args[0]] || args[0]
const scripts = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).scripts

if (!TEST_GROUPS[zone]) {
  console.error(`Укажи зону: ${Object.keys(TEST_GROUPS).join(', ')}. Пример: node scripts/test-group.mjs og`)
  process.exit(2)
}
const unassigned = testGroupsOf(scripts).filter(group => !testGroupZone(group))
if (unassigned.length) console.error(`Внимание: группы без зоны не входят ни в test:og, ни в test:academy, ни в test:platform-kit: ${unassigned.join(', ')}. Добавь их в TEST_GROUPS (scripts/zones.mjs).`)
const missing = TEST_GROUPS[zone].filter(group => !scripts[group])
if (missing.length) {
  console.error(`В package.json нет групп: ${missing.join(', ')}. Обнови TEST_GROUPS в scripts/zones.mjs.`)
  process.exit(2)
}
if (args.includes('--list')) {
  console.log(TEST_GROUPS[zone].join('\n'))
  process.exit(0)
}

// Окружение и порядок как в scripts/test-all.mjs: группа ведёт себя так же, как в полном прогоне.
const env = { ...process.env }
delete env.API_FILE
delete env.NODE_TEST_CONTEXT
const results = []
for (const group of TEST_GROUPS[zone]) {
  const command = scripts[group]
  if (!command.startsWith('node ')) throw Error(`Группа ${group} запускается не через node: ${command}`)
  const argv = command.slice(5).trim().split(/\s+/)
  if (argv.includes('--test')) argv.splice(argv.indexOf('--test') + 1, 0, '--test-concurrency=1')
  const start = Date.now()
  console.log(`\n=== ${group}`)
  const status = await new Promise(resolve => {
    const child = spawn(process.execPath, argv, { cwd: root, env, windowsHide: true, stdio: 'inherit' })
    child.on('error', error => { console.error(error.message); resolve(1) })
    child.on('close', code => resolve(code ?? 1))
  })
  results.push({ group, status, seconds: Math.round((Date.now() - start) / 100) / 10 })
}
console.log(`\nИтог зоны ${zone}:`)
for (const result of results) console.log(`${result.status === 0 ? 'прошла' : 'упала '}  ${result.group}  ${result.seconds} с`)
const failed = results.filter(result => result.status !== 0)
console.log(failed.length ? `Упало групп: ${failed.length} из ${results.length}.` : `Все группы прошли: ${results.length}.`)
process.exitCode = failed.length ? 1 : 0
