#!/usr/bin/env node
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const BUMP_TYPES = ['patch', 'minor', 'major']

const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' })
const capture = (cmd) => execSync(cmd, { cwd: root, timeout: 20000 }).toString().trim()
const captureQuiet = (cmd) =>
  execSync(cmd, { cwd: root, timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] })
    .toString()
    .trim()

const args = process.argv.slice(2)
const invalid = args.find((a) => !a.startsWith('-') && !BUMP_TYPES.includes(a))
if (invalid) {
  console.error(`版本类型必须是 patch / minor / major，收到：${invalid}`)
  process.exit(1)
}

const forced = args.find((a) => BUMP_TYPES.includes(a))
const skipConfirm = args.includes('-y') || args.includes('--yes')
const dryRun = args.includes('--dry-run')

/** 最近一个 tag，没有则 null */
function lastTag() {
  try {
    return capture('git describe --tags --abbrev=0')
  } catch {
    return null
  }
}

/** tag 之后的完整提交信息，一次一条 */
function commitsSince(tag) {
  const range = tag ? `${tag}..HEAD` : ''
  return capture(`git log ${range} --format=%B%x00`)
    .split('\0')
    .map((s) => s.trim())
    .filter(Boolean)
}

/** 按 conventional commits 推断版本类型 */
function inferBump(commits) {
  let bump = 'patch'

  for (const message of commits) {
    const subject = message.split('\n')[0]
    if (/^[a-z]+(\(.+\))?!:/.test(subject) || /BREAKING[ -]CHANGE/.test(message)) {
      return 'major'
    }
    if (/^feat(\(.+\))?:/.test(subject)) bump = 'minor'
  }

  return bump
}

async function confirm(question) {
  if (skipConfirm || !process.stdin.isTTY) return true

  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await new Promise((resolve) => rl.question(question, resolve))
  rl.close()

  return !/^n/i.test(answer.trim())
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const current = pkg.version

let published = '未发布'
try {
  published = captureQuiet(`npm view ${pkg.name} version`)
} catch {
  // 包还没发布过
}

const tag = lastTag()
const commits = commitsSince(tag)

if (commits.length === 0) {
  console.error(`没有新提交（${tag ?? '仓库起点'} 之后），不用发版。`)
  process.exit(1)
}

const bump = forced ?? inferBump(commits)
const [major, minor, patch] = current.split('.').map(Number)
const next =
  bump === 'major'
    ? `${major + 1}.0.0`
    : bump === 'minor'
      ? `${major}.${minor + 1}.0`
      : `${major}.${minor}.${patch + 1}`

console.log('')
console.log(`  包名      ${pkg.name}`)
console.log(`  本地版本  ${current}`)
console.log(`  npm 版本  ${published}`)
console.log(`  上个 tag  ${tag ?? '无'}`)
console.log('')
console.log(`  ${tag ?? '仓库起点'} 之后的提交：`)
for (const message of commits) console.log(`    ${message.split('\n')[0]}`)
console.log('')
console.log(`  下一版本  ${next}  (${bump}${forced ? '，手动指定' : '，按提交推断'})`)
console.log('')

if (dryRun) {
  console.log('  --dry-run，不执行')
  process.exit(0)
}

if (capture('git status --porcelain')) {
  console.error('工作区有未提交的改动，先提交再发版。')
  process.exit(1)
}

if (!(await confirm('  确认发版？回车继续，输入 n 取消：'))) {
  console.log('已取消')
  process.exit(0)
}

console.log('[1/5] 类型检查')
run('pnpm typecheck')

console.log('[2/5] 构建')
run('pnpm build')

console.log('[3/5] 校验产物')
for (const file of ['dist/index.js', 'dist/index.d.ts']) {
  if (!existsSync(join(root, file))) {
    console.error(`缺少产物：${file}`)
    process.exit(1)
  }
}

console.log(`[4/5] 改版本号 ${current} → ${next}`)
run(`npm version ${bump}`)

console.log('[5/5] 推送 tag')
run('git push --follow-tags')

console.log('')
console.log(`已推送 v${next}，GitHub Actions 正在发布`)
console.log('https://github.com/sanshi26910/electron-base-kit/actions')
