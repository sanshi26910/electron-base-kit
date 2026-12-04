#!/usr/bin/env node
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const BUMP_TYPES = ['patch', 'minor', 'major']

const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' })
const capture = (cmd) => execSync(cmd, { cwd: root, timeout: 20000 }).toString().trim()
const captureQuiet = (cmd) =>
  execSync(cmd, { cwd: root, timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] })
    .toString()
    .trim()

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const positional = args.filter((a) => !a.startsWith('-'))
const bump = positional[0]

if (!bump) {
  console.error('未指定版本类型。用法：pnpm release <patch|minor|major>')
  console.error('')
  console.error('  patch  修 bug，接口不变')
  console.error('  minor  加能力，接口只增不改')
  console.error('  major  改接口、删能力、改 FeatureFlags')
  process.exit(1)
}

if (!BUMP_TYPES.includes(bump)) {
  console.error(`版本类型必须是 patch / minor / major，收到：${bump}`)
  process.exit(1)
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const current = pkg.version

let published = '未发布'
try {
  published = captureQuiet(`npm view ${pkg.name} version`)
} catch {
  // 包还没发布过
}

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
console.log(`  下一版本  ${next}  (${bump})`)
console.log('')

if (dryRun) {
  console.log('  --dry-run，不执行')
  process.exit(0)
}

if (capture('git status --porcelain')) {
  console.error('工作区有未提交的改动，先提交再发版。')
  process.exit(1)
}

console.log('[1/6] 类型检查')
run('pnpm typecheck')

console.log('[2/6] 构建')
run('pnpm build')

console.log('[3/6] 测试')
run('node --test test/*.test.cjs')

console.log('[4/6] 校验产物')
for (const file of ['dist/index.js', 'dist/index.d.ts']) {
  if (!existsSync(join(root, file))) {
    console.error(`缺少产物：${file}`)
    process.exit(1)
  }
}

console.log(`[5/6] 改版本号 ${current} → ${next}`)
run(`npm version ${bump}`)

console.log('[6/6] 推送 tag')
run('git push --follow-tags')

console.log('')
console.log(`已推送 v${next}，GitHub Actions 正在发布`)
console.log('https://github.com/sanshi26910/electron-base-kit/actions')
