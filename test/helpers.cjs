const Module = require('node:module')
const path = require('node:path')
const stub = require('./electron-stub.cjs')
const updaterStub = require('./updater-stub.cjs')

const originalLoad = Module._load

Module._load = function load(request, ...rest) {
  if (request === 'electron') return stub
  if (request === 'electron-updater') return updaterStub
  return originalLoad.call(this, request, ...rest)
}

/** 清掉 dist 的模块缓存，模拟应用重启 */
function freshKit() {
  const prefix = `${path.sep}dist${path.sep}`
  for (const key of Object.keys(require.cache)) {
    if (key.includes(prefix)) delete require.cache[key]
  }
  return require('../dist/index.js')
}

module.exports = { stub, updaterStub, freshKit }
