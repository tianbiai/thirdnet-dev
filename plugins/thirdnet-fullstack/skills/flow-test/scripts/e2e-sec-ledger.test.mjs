// ============================================================================
// e2e-sec-ledger.test.mjs — security-ledger-lib.mjs（安全用例对账库，资产 assets/ts/）的单测
// node --test skills/flow-test/scripts/e2e-sec-ledger.test.mjs
// 对账库是纯函数、只做字符串解析（不 import 任何文件），这里对着 case-design.md「安全用例推导」的
// 真实形态逐个钉：标题标签的认与不认（冒号可有可无、夹字不算、minigram/ 的 key 一视同仁、\r\n）、
// 三态对账的归桶（缺标签 / 没登记 / 标 none 缺原因 / 标签在但没断言 403/404）、登记行与对账表
// 源码的解析（多行数组、尾逗号、注释行、单双引号）、骨架与修法提示的可照抄性，最后拿对账表模板
// security-matrix.mjs 做一次解析冒烟：空表解析成 []，两行示例取消注释后得到两行。
// 另有一组 TS7016 回归钉（task-9 真机验收移交的缺陷）：assets/ts/ 里每份自有 .mjs 都要有同名 .d.mts、
// 对账 spec 的静态 import 只许指向带声明的自有模块（项目的 permission-matrix.mjs 没有声明，静态导入
// 会被 strict tsconfig 记 TS7016）、loadPermissionRows 能对临时目录里的示例登记文件读出登记行。
// ============================================================================

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  describeLedgerDiff,
  extractIdorTags,
  idorCandidates,
  ledgerDiff,
  loadPermissionRows,
  parsePermissionRows,
  parseSecurityMatrix,
  sampleTitle,
} from '../assets/ts/security-ledger-lib.mjs'

const SPEC = {
  'order.spec.ts': "test('BIZ-ORDER-001: 新增订单后详情回读一致', async () => {})\ntest('BIZ-ORDER-004: [越权] GET /api/manager/order/{id} 乙的令牌读甲的单据 403/404 且数据未变', async () => { expect(res.status()).toBe(404) })\n",
  'minigram/notice.spec.ts': "test('BIZ-MP-NOTICE-002: [越权] POST /api/app/notice/detail 乙读甲 403', async () => { expect(r).toBe(403) })\n",
  'bad.spec.ts': "test('BIZ-BAD-001: [越权] GET /api/manager/bad/{id} 应 403', async () => { expect(r).toBe(200) })\n",
}
const ROWS = [
  { method: 'GET', path: '/api/manager/order/{id}' }, { method: 'POST', path: '/api/app/notice/detail' },
  { method: 'GET', path: '/api/manager/dict/options/{id}' }, { method: 'GET', path: '/api/manager/untouched/{id}' },
]
const MATRIX = [
  { method: 'GET', path: '/api/manager/order/{id}', verdict: 'idor' }, { method: 'POST', path: '/api/app/notice/detail', verdict: 'body' },
  { method: 'GET', path: '/api/manager/dict/options/{id}', verdict: 'none', reason: '{id} 是字典编码，不属任何人' },
  { method: 'GET', path: '/api/manager/bad/{id}', verdict: 'idor' }, { method: 'POST', path: '/api/manager/accept', verdict: 'body' },
]
test('extractIdorTags：只认 BIZ 基号后的 [越权] 标签，扫到 minigram/', () => {
  const tags = extractIdorTags(SPEC)
  assert.deepEqual(tags.map(t => [t.id, t.method, t.path]), [['BIZ-ORDER-004', 'GET', '/api/manager/order/{id}'], ['BIZ-MP-NOTICE-002', 'POST', '/api/app/notice/detail'], ['BIZ-BAD-001', 'GET', '/api/manager/bad/{id}']])
})
test('ledgerDiff：缺标签、没登记、标签对但没断言 403/404 各归各的', () => {
  const d = ledgerDiff({ permissionRows: ROWS, matrix: MATRIX, specTexts: SPEC })
  assert.deepEqual(d.missing, [{ method: 'POST', path: '/api/manager/accept' }])
  assert.deepEqual(d.unlabeled, [{ method: 'GET', path: '/api/manager/untouched/{id}' }])
  assert.deepEqual(d.noExpect, [{ id: 'BIZ-BAD-001', file: 'bad.spec.ts' }])
  // 简报原文的最后一行没把 untouched/{id} 从候选里去掉——没登记的候选本来就该进 unlabeled、describe 就不为空，
  // 与同一测试上一条「unlabeled 非空」的断言矛盾；这里补上候选过滤让「都登记到位 → 空串」成立（详见 task-2-3-report.md 的偏离记录）。
  assert.equal(describeLedgerDiff(ledgerDiff({ permissionRows: ROWS.filter(r => r.path !== '/api/manager/untouched/{id}'), matrix: MATRIX.filter(m => m.path !== '/api/manager/accept'), specTexts: { ...SPEC, 'bad.spec.ts': SPEC['bad.spec.ts'].replace('toBe(200)', 'toBe(403)') } })), '')
})
test('parseSecurityMatrix：读源码里的数组字面量，verdict 缺省按 idor', () => {
  const m = parseSecurityMatrix("export const SECURITY_MATRIX = [\n  { method: 'GET', path: '/a/{id}' },\n  { method: 'GET', path: '/b/{id}', verdict: 'none', reason: '字典编码' },\n]")
  assert.deepEqual(m, [{ method: 'GET', path: '/a/{id}', verdict: 'idor' }, { method: 'GET', path: '/b/{id}', verdict: 'none', reason: '字典编码' }])
})

// ---------------------------------------------------------------------------
// 以下的钉子按计划「Review Focus」与控制器补充逐条落：豁免、请求体登记、断言抽检、minigram、
// 换行与标题形态的边角、登记行 / 对账表解析的形态、骨架与提示的可照抄性。
// ---------------------------------------------------------------------------

test('extractIdorTags：编号后的冒号可有可无，[越权] 前夹了别的字不算标签', () => {
  const tags = extractIdorTags({
    'no-colon.spec.ts': "test('BIZ-X-001 [越权] GET /api/manager/a/{id} 乙读甲 404', async () => { expect(r).toBe(404) })\n",
    'wordy.spec.ts': "test('BIZ-X-002: 登记行说明 [越权] GET /api/manager/b/{id} 乙读甲 404', async () => { expect(r).toBe(404) })\n",
    'delete.spec.ts': "test('BIZ-X-003: [越权] DELETE /api/manager/c/{id} 乙删甲', async () => { expect(r).toBe(404) })\n",
  })
  assert.deepEqual(tags, [{ id: 'BIZ-X-001', method: 'GET', path: '/api/manager/a/{id}', file: 'no-colon.spec.ts' }])
})

test('extractIdorTags：\\r\\n 换行的 spec 文本一样被扫', () => {
  const crlf = Object.fromEntries(Object.entries(SPEC).map(([file, text]) => [file, text.replaceAll('\n', '\r\n')]))
  assert.deepEqual(extractIdorTags(crlf).map(t => [t.id, t.file]), [['BIZ-ORDER-004', 'order.spec.ts'], ['BIZ-MP-NOTICE-002', 'minigram/notice.spec.ts'], ['BIZ-BAD-001', 'bad.spec.ts']])
})

test('ledgerDiff：同一个标签出现两次，各自看用例体，断言到位的那条不进 noExpect', () => {
  const spec = {
    'dup.spec.ts': "test('BIZ-DUP-001: [越权] GET /api/manager/dup/{id} 乙读甲 404', async () => { expect(r).toBe(404) })\ntest('BIZ-DUP-001: [越权] GET /api/manager/dup/{id} 又一条乙读甲', async () => { expect(r).toBe(200) })\n",
  }
  const diff = ledgerDiff({
    permissionRows: [{ method: 'GET', path: '/api/manager/dup/{id}' }],
    matrix: [{ method: 'GET', path: '/api/manager/dup/{id}', verdict: 'idor' }],
    specTexts: spec,
  })
  assert.deepEqual(extractIdorTags(spec), [
    { id: 'BIZ-DUP-001', method: 'GET', path: '/api/manager/dup/{id}', file: 'dup.spec.ts' },
    { id: 'BIZ-DUP-001', method: 'GET', path: '/api/manager/dup/{id}', file: 'dup.spec.ts' },
  ])
  assert.deepEqual(diff.missing, [])
  assert.deepEqual(diff.unlabeled, [])
  assert.deepEqual(diff.noExpect, [{ id: 'BIZ-DUP-001', file: 'dup.spec.ts' }])
})

test('ledgerDiff：同一 id + 文件里两条都没断言 → noExpect 只报一次；不同文件的同号各报各的', () => {
  const sameFile = ledgerDiff({
    permissionRows: [],
    matrix: [{ method: 'GET', path: '/api/manager/dup/{id}', verdict: 'idor' }],
    specTexts: { 'dup.spec.ts': "test('BIZ-DUP-002: [越权] GET /api/manager/dup/{id} 乙读甲', async () => { expect(r).toBe(200) })\ntest('BIZ-DUP-002: [越权] GET /api/manager/dup/{id} 又一条乙读甲', async () => { expect(r).toBe(200) })\n" },
  })
  assert.deepEqual(sameFile.noExpect, [{ id: 'BIZ-DUP-002', file: 'dup.spec.ts' }])
  const twoFiles = ledgerDiff({
    permissionRows: [],
    matrix: [{ method: 'GET', path: '/api/manager/dup/{id}', verdict: 'idor' }],
    specTexts: {
      'a.spec.ts': "test('BIZ-DUP-003: [越权] GET /api/manager/dup/{id} 乙读甲', async () => { expect(r).toBe(200) })\n",
      'b.spec.ts': "test('BIZ-DUP-003: [越权] GET /api/manager/dup/{id} 又乙读甲', async () => { expect(r).toBe(200) })\n",
    },
  })
  assert.deepEqual(twoFiles.noExpect, [{ id: 'BIZ-DUP-003', file: 'a.spec.ts' }, { id: 'BIZ-DUP-003', file: 'b.spec.ts' }])
})

test('ledgerDiff：none + 原因豁免——不进 missing 也不进 unlabeled；标 none 却不写原因 → noReason', () => {
  const rows = [{ method: 'GET', path: '/api/manager/dict/options/{id}' }]
  const withReason = ledgerDiff({ permissionRows: rows, matrix: [{ method: 'GET', path: '/api/manager/dict/options/{id}', verdict: 'none', reason: '{id} 是字典编码，不属任何人' }], specTexts: {} })
  assert.deepEqual(withReason, { missing: [], unlabeled: [], noExpect: [], noReason: [] })
  const noReason = ledgerDiff({ permissionRows: rows, matrix: [{ method: 'GET', path: '/api/manager/dict/options/{id}', verdict: 'none' }], specTexts: {} })
  assert.deepEqual(noReason.noReason, [{ method: 'GET', path: '/api/manager/dict/options/{id}' }])
  assert.deepEqual(noReason.missing, [])
  assert.match(describeLedgerDiff(noReason), /none/)
})

test('ledgerDiff：请求体 ID 端点（path 无 {id}）只能靠 matrix 的 body 进对账——标签没写就缺', () => {
  const matrix = [{ method: 'POST', path: '/api/manager/accept', verdict: 'body' }]
  const noTag = ledgerDiff({ permissionRows: [{ method: 'POST', path: '/api/manager/accept' }], matrix, specTexts: {} })
  assert.deepEqual(noTag.missing, [{ method: 'POST', path: '/api/manager/accept' }])
  const tagged = ledgerDiff({
    permissionRows: [{ method: 'POST', path: '/api/manager/accept' }],
    matrix,
    specTexts: { 'accept.spec.ts': "test('BIZ-ACC-001: [越权] POST /api/manager/accept 乙的令牌受理甲的单据 403/404 且状态未变', async () => { expect(res.status()).toBe(403) })\n" },
  })
  assert.deepEqual(tagged, { missing: [], unlabeled: [], noExpect: [], noReason: [] })
  assert.deepEqual(idorCandidates([{ method: 'POST', path: '/api/manager/accept' }, { method: 'GET', path: '/api/manager/accept/{id}' }]), [{ method: 'GET', path: '/api/manager/accept/{id}' }])
})

test('idorCandidates：只取 path 带 {id} 的登记行', () => {
  assert.deepEqual(
    idorCandidates([
      { domain: 'api', method: 'GET', path: '/api/manager/order/list', kind: 'permission' },
      { domain: 'api', method: 'GET', path: '/api/manager/order/{id}', kind: 'permission' },
      { domain: 'api', method: 'POST', path: '/api/manager/order/create', kind: 'permission' },
    ]),
    [{ method: 'GET', path: '/api/manager/order/{id}' }],
  )
  assert.deepEqual(idorCandidates(undefined), [])
})

test('parsePermissionRows：与权限矩阵同一形态的行解析（单双引号、跨行的对象都认）', () => {
  const rows = parsePermissionRows([
    'export const PROJECT_MATRIX_ROWS = [',
    "  { domain: 'api', method: 'GET', path: '/api/manager/order/list', kind: 'permission' },",
    '  { domain: "api", method: "POST", path: "/api/manager/order/create", kind: "permission" },',
    '  {',
    "    domain: 'api',",
    "    method: 'GET',",
    "    path: '/api/manager/order/{id}',",
    "    kind: 'permission',",
    '  },',
    ']',
  ].join('\n'))
  assert.deepEqual(rows, [
    { domain: 'api', method: 'GET', path: '/api/manager/order/list', kind: 'permission' },
    { domain: 'api', method: 'POST', path: '/api/manager/order/create', kind: 'permission' },
    { domain: 'api', method: 'GET', path: '/api/manager/order/{id}', kind: 'permission' },
  ])
})

test('parseSecurityMatrix：尾逗号、双引号、数组里的 // 注释行都认', () => {
  const rows = parseSecurityMatrix([
    'export const SECURITY_MATRIX = [',
    '  // 待办的端点先注释着，等用例写了再放开',
    '  { method: "GET", path: "/api/manager/report/detail/{id}", verdict: "body" },',
    "  { method: 'GET', path: '/api/manager/report/list/{id}' },",
    ']',
  ].join('\n'))
  assert.deepEqual(rows, [
    { method: 'GET', path: '/api/manager/report/detail/{id}', verdict: 'body' },
    { method: 'GET', path: '/api/manager/report/list/{id}', verdict: 'idor' },
  ])
})

test('parseSecurityMatrix：一行写了两个对象时逐段解析，不静默丢', () => {
  const rows = parseSecurityMatrix([
    'export const SECURITY_MATRIX = [',
    "  { method: 'GET', path: '/api/manager/report/detail/{id}' }, { method: 'POST', path: '/api/manager/report/submit', verdict: 'body' },",
    ']',
  ].join('\n'))
  assert.deepEqual(rows, [
    { method: 'GET', path: '/api/manager/report/detail/{id}', verdict: 'idor' },
    { method: 'POST', path: '/api/manager/report/submit', verdict: 'body' },
  ])
})

test('describeLedgerDiff：无差异是空串；有差异给可照抄的骨架与修法提示', () => {
  const diff = ledgerDiff({
    permissionRows: [{ method: 'GET', path: '/api/manager/untouched/{id}' }],
    matrix: [{ method: 'POST', path: '/api/manager/accept', verdict: 'body' }, { method: 'GET', path: '/api/manager/dict/options/{id}', verdict: 'none' }],
    specTexts: { 'bad.spec.ts': "test('BIZ-BAD-001: [越权] GET /api/manager/bad/{id} 应 403', async () => { expect(r).toBe(200) })\n" },
  })
  const report = describeLedgerDiff(diff)
  assert.notEqual(report, '')
  assert.ok(report.includes(sampleTitle({ method: 'POST', path: '/api/manager/accept' })))
  assert.ok(report.includes('在 security-matrix.mjs 标 idor / body，或 none + 原因'))
  assert.ok(report.includes('/api/manager/untouched/{id}'))
  assert.ok(report.includes('reason'))
  assert.ok(report.includes('BIZ-BAD-001') && report.includes('bad.spec.ts'))
  assert.equal(describeLedgerDiff({ missing: [], unlabeled: [], noExpect: [], noReason: [] }), '')
})

test('sampleTitle：骨架标题的形态与规则文档的示例一致', () => {
  assert.equal(sampleTitle({ method: 'GET', path: '/api/manager/order/{id}' }), 'BIZ-<模块>-NNN: [越权] GET /api/manager/order/{id} 乙的令牌 × 甲的对象 403/404 且数据未变')
})

test('parseSecurityMatrix：对账表模板的冒烟——空表解析成 []，两行示例取消注释后得到两行', async () => {
  const template = await readFile(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'ts', 'security-matrix.mjs'), 'utf8')
  assert.deepEqual(parseSecurityMatrix(template), [])
  const activated = template.split('\n').map(line => (line.trimStart().startsWith('// { method:') ? line.replace('//', '') : line)).join('\n')
  assert.deepEqual(parseSecurityMatrix(activated), [
    { method: 'GET', path: '/api/manager/report/detail/{id}', verdict: 'idor' },
    { method: 'GET', path: '/api/manager/dict/options/{id}', verdict: 'none', reason: '{id} 是字典编码，不属任何人' },
  ])
})

// ---------------------------------------------------------------------------
// TS7016 回归钉（task-9 真机验收）：对账资产拷进项目的 e2e/business/ 后，strict tsconfig（无 allowJs）
// 的 npx tsc --noEmit 不得再因我们自带的 .mjs 报 TS7016。三道防线：自有 .mjs 必配同名 .d.mts；
// spec 的静态 import 只许指向带声明的自有模块；permission-matrix.mjs 走 loadPermissionRows 运行时加载。
// ---------------------------------------------------------------------------

const ASSETS_TS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'ts')

test('TS7016 钉①：assets/ts/ 里每份自有 .mjs 都有同名 .d.mts（缺声明即项目静态检查门红）', () => {
  const ownModules = readdirSync(ASSETS_TS_DIR).filter(name => name.endsWith('.mjs') && !name.endsWith('.d.mts'))
  assert.ok(ownModules.length > 0, `assets/ts/ 里应至少有一份自有 .mjs，实际没有：${ASSETS_TS_DIR}`)
  for (const name of ownModules) {
    assert.ok(existsSync(path.join(ASSETS_TS_DIR, name.replace(/\.mjs$/, '.d.mts'))), `${name} 缺同名 .d.mts——项目 strict tsconfig 对静态 import 它会报 TS7016`)
  }
})

test('TS7016 钉②：对账 spec 的静态 import 只指向带 .d.mts 的自有模块——不许静态导入 permission-matrix.mjs', async () => {
  const source = await readFile(path.join(ASSETS_TS_DIR, 'security-ledger.spec.ts'), 'utf8')
  const imported = [...source.matchAll(/^import\s[^;]*?from\s+'\.\/([^']+)'/gm)].map(m => m[1])
  assert.ok(imported.length > 0, '对账 spec 里应至少有一条 ./ 相对静态 import')
  for (const specifier of imported) {
    assert.ok(specifier.endsWith('.mjs'), `spec 静态 import 的是 ${specifier}——自有模块应是 .mjs`)
    assert.ok(existsSync(path.join(ASSETS_TS_DIR, specifier.replace(/\.mjs$/, '.d.mts'))),
      `spec 静态 import ${specifier}：它没有同名 .d.mts，拷进项目会被 strict tsconfig 记 TS7016——要么补声明，要么改运行时加载`)
  }
})

test('TS7016 钉③：loadPermissionRows 对临时目录里的示例 permission-matrix.mjs 读出登记行；没文件返回 []', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sec-ledger-pm-'))
  try {
    writeFileSync(path.join(dir, 'permission-matrix.mjs'), [
      'export const PROJECT_MATRIX_ROWS = [',
      "  { domain: 'api', method: 'GET', path: '/api/manager/order/list', kind: 'permission', codes: ['order:list'], probe: { expect: 200 } },",
      "  { domain: 'api', method: 'POST', path: '/api/manager/order/{id}', kind: 'permission', codes: ['order:remove'], probe: { expect: 404 } },",
      ']',
    ].join('\n'), 'utf8')
    const rows = await loadPermissionRows(dir)
    assert.deepEqual(rows.map(row => [row.method, row.path]), [['GET', '/api/manager/order/list'], ['POST', '/api/manager/order/{id}']])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  assert.deepEqual(await loadPermissionRows(path.join(dir, 'nope')), [])
})

test('loadPermissionRows：登记文件在但没有 PROJECT_MATRIX_ROWS 导出 → 抛错（防漏守护不在坏数据源上静默放行）', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sec-ledger-pm-'))
  try {
    writeFileSync(path.join(dir, 'permission-matrix.mjs'), 'export const SOMETHING_ELSE = []\n', 'utf8')
    await assert.rejects(loadPermissionRows(dir), /没有 PROJECT_MATRIX_ROWS 数组——对账无法进行/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
