// ============================================================================
// BIZ-SECLEDGER-001 — 安全用例对账：按 ID 操作的项目端点都有越权负向用例（或在 security-matrix 标了 none）
// ============================================================================
// 权限横扫只断言「有没有权限码」的 401 / 403，断不出「有权限的人拿别人的 ID」——这条对账把越权负向
// 钉进登记流程。候选 = permission-matrix.mjs 登记行里 path 带 {id} 的端点 + 在 security-matrix.mjs
// 手工登记的请求体 ID 端点（verdict: 'body'）；每个候选要么有用例标题带「[越权] <方法> <路径>」的用例，
// 要么在 security-matrix.mjs 标了三态之一：idor = 要有 [越权] 用例；body = 请求体 ID 端点，同样要有
// 用例；none = {id} 不属任何人（字典编码这类），必须写 reason。没标的候选对账必红（防漏）。
// 自有资产（security-ledger-lib.mjs / security-matrix.mjs）连同同名 .d.mts 首次从 flow-test 技能的
// assets/ts/ 拷入 e2e/business/，之后随端点登记维护。permission-matrix.mjs 归项目 / 模板、没有声明，
// 不静态 import（strict tsconfig 无 allowJs 时静态导 .mjs 记 TS7016）——由对账库的 loadPermissionRows
// 运行时加载。本用例不起浏览器、不连后端，只读文件与两张表；带 [越权] 标签的用例体必须真的断言
// 403 或 404（对账逐条抽检）。
// ============================================================================

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect } from '../fixtures'
import { SECURITY_MATRIX } from './security-matrix.mjs'
import { describeLedgerDiff, ledgerDiff, loadPermissionRows } from './security-ledger-lib.mjs'

// 本文件与两张表同在 e2e/business/ 下；对账扫同目录与 minigram/ 子目录的 spec 文本（引用 .mjs、
// 定位套件目录的写法照底座 09-permission-matrix/endpoint-ledger.spec.ts 与 helpers 的惯例）
const BUSINESS_DIR = path.dirname(fileURLToPath(import.meta.url))

/** 目录下全部 spec 的文本，key 相对 business/（minigram/ 的带子目录前缀）；目录不存在按空表处理 */
function specTextsOf(dir: string, prefix = ''): Record<string, string> {
  if (!existsSync(dir)) return {}
  const texts: Record<string, string> = {}
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.spec.ts')) continue
    texts[prefix + entry.name] = readFileSync(path.join(dir, entry.name), 'utf8')
  }
  return texts
}

test('BIZ-SECLEDGER-001: 按 ID 操作的项目端点都有越权负向用例（或在 security-matrix 标了 none）', async () => {
  const specTexts = { ...specTextsOf(BUSINESS_DIR), ...specTextsOf(path.join(BUSINESS_DIR, 'minigram'), 'minigram/') }
  const diff = ledgerDiff({ permissionRows: await loadPermissionRows(BUSINESS_DIR), matrix: SECURITY_MATRIX, specTexts })
  expect(describeLedgerDiff(diff), '按 ID 操作的候选端点要有 [越权] 用例（用例体断言 403/404），或在 security-matrix.mjs 标了三态——差异见下方实际值').toBe('')
})
