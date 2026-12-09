import { execFileSync } from 'node:child_process'
import { cp, lstat, mkdtemp, readFile, realpath, rm, symlink, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Vercel prepares its own root config before build. Compile the declared Git commit in a clean checkout. */
export async function buildVercelCommit(directory, env = process.env) {
  const root = await realpath(directory)
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const head = git('rev-parse', 'HEAD')
  const commit = (env.VERCEL_GIT_COMMIT_SHA || head).toLowerCase()
  if (!/^[a-f0-9]{40}$/.test(commit) || commit !== head) throw Error('Vercel source commit does not match the checkout')
  if (!env.npm_execpath) throw Error('Run the Vercel build through npm')

  const scratch = await mkdtemp(path.join(tmpdir(), 'og-vercel-'))
  const checkout = path.join(scratch, 'source')
  const dependencyLink = path.join(checkout, 'node_modules')
  let attached = false
  let linked = false
  try {
    git('worktree', 'add', '--detach', '--quiet', checkout, commit)
    attached = true
    for (const name of ['package.json', 'package-lock.json']) {
      const [installed, tracked] = await Promise.all([readFile(path.join(root, name)), readFile(path.join(checkout, name))])
      if (!installed.equals(tracked)) throw Error(`Installed dependency inputs differ from Git: ${name}`)
    }
    await symlink(await realpath(path.join(root, 'node_modules')), dependencyLink, process.platform === 'win32' ? 'junction' : 'dir')
    linked = true
    execFileSync(process.execPath, [env.npm_execpath, 'run', 'build'], {
      cwd: checkout,
      env: { ...env, VERCEL_GIT_COMMIT_SHA: commit },
      stdio: 'inherit',
    })

    const built = path.join(checkout, 'dist')
    const receipt = JSON.parse(await readFile(path.join(built, 'release.json'), 'utf8'))
    if (receipt.commit !== commit || receipt.dirty !== false) throw Error('Vercel build did not produce a clean source receipt')
    const output = path.join(root, 'dist')
    const existing = await lstat(output).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return undefined
    })
    if (existing?.isSymbolicLink()) throw Error('Vercel output must be a local directory')
    await rm(output, { recursive: true, force: true })
    await cp(built, output, { recursive: true })
  } finally {
    if (linked) await unlink(dependencyLink)
    if (attached) git('worktree', 'remove', '--force', checkout)
    await rm(scratch, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildVercelCommit(fileURLToPath(new URL('../', import.meta.url)))
}
