#!/usr/bin/env node
// ============================================================================
// skeleton-typecheck.mjs — 用一份真实的测试底座，给 case-design.md 里的骨架代码做类型检查
// ============================================================================
// 维护用。case-design.md 的骨架会被照抄进真实项目，它调用的夹具与辅助 API 必须和底座对得上；
// 底座（e2e/README.md 契约里的夹具、helpers/）改了之后跑一次：
//
//   node scripts/skeleton-typecheck.mjs <e2e 套件目录>
//
// 做法：把文档里每个带「// e2e/...」路径注释的 ts 代码块临时落到套件目录下，跑套件自带的
// tsc --noEmit，查完不论成败都删掉临时文件。不跑用例，不起环境。
// 退出码：0 类型检查通过；1 有类型错误；2 用法或环境错误（套件目录不对、目标文件已存在）。
// ============================================================================

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DOC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'references', 'case-design.md')

const suiteDir = process.argv[2] ? path.resolve(process.argv[2]) : ''
if (!suiteDir || !fs.existsSync(path.join(suiteDir, 'tsconfig.json')) || !fs.existsSync(path.join(suiteDir, 'node_modules', 'typescript', 'bin', 'tsc'))) {
  console.error('用法：node scripts/skeleton-typecheck.mjs <e2e 套件目录>\n'
    + '找不到原因：没给套件目录，或该目录下没有 tsconfig.json / node_modules/typescript（先在套件目录下 npm install）。')
  process.exit(2)
}

const blocks = [...fs.readFileSync(DOC, 'utf8').replace(/\r\n/g, '\n').matchAll(/```ts\n([\s\S]*?)```/g)]
  .map(match => match[1])
  .filter(block => /^\/\/ e2e\//.test(block))

const written = []
let exitCode = 0
try {
  for (const block of blocks) {
    const target = /^\/\/ (e2e\/\S+)/.exec(block)[1]
    const full = path.join(suiteDir, target.replace(/^e2e\//, ''))
    if (fs.existsSync(full)) throw new Error(`目标文件已存在，不覆盖：${full}`)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, block)
    written.push(full)
  }
  console.log(`已临时落位 ${written.length} 个骨架文件：\n  ${written.map(file => path.relative(suiteDir, file)).join('\n  ')}`)
  try {
    execFileSync(process.execPath, [path.join(suiteDir, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', 'tsconfig.json'], { cwd: suiteDir, stdio: 'inherit' })
    console.log('tsc 0 错误：骨架与这份底座对得上。')
  } catch {
    console.error('tsc 报了错（见上方输出）。只看骨架文件上的错误——套件里别的存量错误不在这次检查的范围。')
    exitCode = 1
  }
} catch (error) {
  console.error(String(error?.message ?? error))
  exitCode = 2
} finally {
  for (const file of written) fs.rmSync(file, { force: true })
  // 管理后台与小程序骨架的临时落点都可能产生空目录；先删最深的，父目录才可能空
  for (const dir of [
    path.join(suiteDir, 'business', 'pages', 'minigram'),
    path.join(suiteDir, 'business', 'minigram'),
    path.join(suiteDir, 'business', 'pages'),
  ]) {
    try {
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir)
    } catch {
      /* 目录非空就留着 */
    }
  }
  if (written.length > 0) console.log('临时文件已清理。')
}
process.exitCode = exitCode
