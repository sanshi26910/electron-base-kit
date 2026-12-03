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
  console.error('工作区有未提交的改动，先提交再发布。')
  process.exit(1)
}

// 2. 构建
run('pnpm build')

// 3. 校验产物
for (const file of ['dist/index.js', 'dist/index.d.ts']) {
  if (!existsSync(join(root, file))) {
    console.error(`缺少产物：${file}`)
    process.exit(1)
  }
}

// 4-6. 版本、发布、推送
run(`npm version ${bump}`)
run('npm publish --access public')
run('git push --follow-tags')

console.log('发布完成')
