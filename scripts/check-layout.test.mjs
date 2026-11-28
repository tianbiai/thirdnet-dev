// 发版断言脚本 check-layout.mjs 的测试（node:test，零依赖）
// 运行：node --test scripts/check-layout.test.mjs
// 纯规则直接 import；脚本本身顶层直接执行、不可 import，所以把仓库拷到临时目录、做变异后以子进程方式运行。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { externalSourceError } from './check-layout-rules.mjs'

const SCRIPT = fileURLToPath(new URL('./check-layout.mjs', import.meta.url))
const repoRoot = path.resolve(path.dirname(SCRIPT), '..')

// 把仓库（不含版本库与本地缓存目录）拷到临时目录，供变异后运行脚本；脚本的仓库根由自身位置推导，拷过去即可工作
function copyRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const skip = new Set(['.git', 'node_modules', '__pycache__', '.playwright-mcp', '.superpowers', '.zcode'])
  fs.cpSync(repoRoot, dir, {
    recursive: true,
    filter: s => !path.relative(repoRoot, s).split(path.sep).some(part => skip.has(part)),
  })
  return dir
}

// 在副本上运行脚本，返回 { status, out, err }
function run(dir) {
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts', 'check-layout.mjs')], { encoding: 'utf8' })
  return { status: r.status, out: r.stdout, err: r.stderr }
}

// 读写副本里的清单
function editMarketplace(dir, fn) {
  const file = path.join(dir, '.claude-plugin', 'marketplace.json')
  const j = JSON.parse(fs.readFileSync(file, 'utf8'))
  fn(j)
  fs.writeFileSync(file, JSON.stringify(j, null, 2) + '\n')
}

// ---- 纯规则：对象形 source 的条目结构 ----

const gitSubdir = { name: 'x', source: { source: 'git-subdir', url: 'https://example.com/a.git', path: 'skills/x', ref: 'main' }, strict: false }
const urlSource = { name: 'y', source: { source: 'url', url: 'https://example.com/b.git', ref: 'main' } }

test('source 结构：git-subdir（含 url / path / ref）与 url（含 url / ref）两种形态合法', () => {
  assert.equal(externalSourceError(gitSubdir), null)
  assert.equal(externalSourceError(urlSource), null)
})

test('source 结构：缺字段、形态未知或类型不对时返回原因', () => {
  const without = (entry, key) => { const c = structuredClone(entry); delete c.source[key]; return c }
  assert.match(externalSourceError(without(gitSubdir, 'path')), /git-subdir.*缺 path/)
  assert.match(externalSourceError(without(gitSubdir, 'url')), /缺 url/)
  assert.match(externalSourceError(without(gitSubdir, 'ref')), /缺 ref/)
  assert.match(externalSourceError(without(urlSource, 'url')), /缺 url/)
  assert.match(externalSourceError({ name: 'z', source: { source: 'github', url: 'https://example.com/c.git', ref: 'main' } }), /git-subdir 或 url/)
  assert.match(externalSourceError({ ...urlSource, strict: 'false' }), /strict 须为布尔/)
  assert.match(externalSourceError({ name: 'a', source: [] }), /source 须为非空对象/)
  assert.match(externalSourceError({ name: 'b', source: null }), /source 须为非空对象/)
})

// ---- 脚本行为：对仓库副本做变异后运行 ----

test('当前仓库通过发版断言', (t) => {
  const r = run(copyRepo(t))
  assert.equal(r.status, 0, r.out + r.err)
  assert.ok(r.out.includes('插件布局检查全部通过'))
})

test('外部条目缺 path 或 strict 不是布尔 → FAIL 且退出码 1', (t) => {
  for (const mutate of [
    j => { delete j.plugins.find(p => p.name === 'frontend-design').source.path },
    j => { j.plugins.find(p => p.name === 'vue-best-practices').strict = 'false' },
  ]) {
    const dir = copyRepo(t)
    editMarketplace(dir, mutate)
    const r = run(dir)
    assert.equal(r.status, 1, r.out + r.err)
    assert.match(r.err + r.out, /FAIL \S+: source 结构不合法/)
    assert.equal(r.out.includes('OK   外部技能名单'), false)
  }
})

test('外部技能名单缺条目 → FAIL，且不再同屏打印 OK 行', (t) => {
  const dir = copyRepo(t)
  editMarketplace(dir, j => { j.plugins = j.plugins.filter(p => p.name !== 'frontend-design') })
  const r = run(dir)
  assert.equal(r.status, 1)
  assert.match(r.err, /FAIL 外部技能 frontend-design/)
  assert.equal(r.out.includes('OK   外部技能名单'), false)
})

test('hooks.json 不是合法 JSON → 打印 FAIL 行，不抛未捕获异常', (t) => {
  const dir = copyRepo(t)
  fs.writeFileSync(path.join(dir, 'plugins/thirdnet-fullstack/hooks/hooks.json'), '{ 不是 JSON')
  const r = run(dir)
  assert.equal(r.status, 1)
  assert.match(r.err + r.out, /FAIL thirdnet-fullstack.*hooks\.json/)
  assert.equal((r.err + r.out).includes('    at '), false)
})
