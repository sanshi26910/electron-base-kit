#!/usr/bin/env node
import { execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const bump = process.argv[2] ?? 'patch'

if (!['patch', 'minor', 'major'].includes(bump)) {
  console.error(`版本类型必须是 patch / minor / major，收到：${bump}`)
  process.exit(1)
}

const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' })

// 1. 工作区必须干净
const status = execSync('git status --porcelain', { cwd: root }).toString().trim()
if (status) {
  console.error('工作区有未提交的改动，先提交再发版。')
  process.exit(1)
}

// 2. 类型检查与构建
run('pnpm typecheck')
run('pnpm build')

// 3. 校验产物
for (const file of ['dist/index.js', 'dist/index.d.ts']) {
  if (!existsSync(join(root, file))) {
    console.error(`缺少产物：${file}`)
    process.exit(1)
  }
}

// 4. 改版本号并打 tag
run(`npm version ${bump}`)

// 5. 推送，触发 GitHub Actions 发布
run('git push --follow-tags')

console.log('\n已推送 tag，GitHub Actions 会完成发布。进度：')
console.log('https://github.com/sanshi26910/electron-base-kit/actions')
