import { mkdirSync, writeFileSync, createWriteStream, readFileSync, readdirSync } from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'
import { resolve, relative } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
const mode = process.argv[2]
if (!['unit', 'e2e'].includes(mode)) throw new Error('Use unit or e2e')
const directory = resolve('.test-runtime/recognition-v3', `${mode}-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`)
mkdirSync(directory, { recursive: true })
const hash = createHash('sha256')
function walk(path) {
  for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = resolve(path, entry.name)
    if (entry.isDirectory()) walk(file)
    else { hash.update(relative(process.cwd(), file)); hash.update(readFileSync(file)) }
  }
}
walk('src'); walk('tests')
for (const file of ['package.json', 'package-lock.json', 'quasar.config.ts', 'vitest.config.ts', 'playwright.config.ts']) { hash.update(file); hash.update(readFileSync(file)) }
writeFileSync(resolve(directory, 'environment.json'), JSON.stringify({ mode, run_dir: directory,
  frontend_commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  source_sha256: hash.digest('hex'), node: process.version }, null, 2))
console.log(`Test reports: ${directory}`)
const tool = mode === 'unit' ? 'node_modules/vitest/vitest.mjs' : 'node_modules/@playwright/test/cli.js'
const child = spawn(process.execPath, [tool, mode === 'unit' ? 'run' : 'test', ...process.argv.slice(3)], {
  env: { ...process.env, RECOGNITION_TEST_RUN_DIR: directory }, stdio: ['inherit', 'pipe', 'pipe']
})
const log = createWriteStream(resolve(directory, 'run.log'))
child.stdout.on('data', chunk => { process.stdout.write(chunk); log.write(chunk) })
child.stderr.on('data', chunk => { process.stderr.write(chunk); log.write(chunk) })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('close', (code, signal) => {
  writeFileSync(resolve(directory, 'result.json'), JSON.stringify({ exit_code: code, signal, finished_at: new Date().toISOString() }, null, 2))
  log.end(); process.exitCode = code ?? 1
})
