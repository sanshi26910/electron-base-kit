#!/usr/bin/env node
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const bump = process.argv[2] ?? 'patch'

if (!['patch', 'minor', 'major'].includes(bump)) {
  console.error(`版本类型必须是 patch / minor / major，收到：${bump}`)
  process.exit(1)
}

const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' })
const capture = (cmd) =>
  execSync(cmd, { cwd: root, timeout: 20000 }).toString().trim()

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const current = pkg.version

let published = '未发布'
try {
  published = capture(`npm view ${pkg.name} version`)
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

if (capture('git status --porcelain')) {
  console.error('工作区有未提交的改动，先提交再发版。')
  process.exit(1)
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
