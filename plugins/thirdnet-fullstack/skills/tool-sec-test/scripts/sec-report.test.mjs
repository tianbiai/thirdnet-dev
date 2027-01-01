// sec-report.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-report.test.mjs
// 级别映射与 P0–P3 结论、findings 校验、覆盖矩阵补格与聚合、报告渲染与落盘——全是纯函数（writeReport 落盘的
// 文件系统经参数注入到临时目录）。数据形状照 references/report-format.md；级别映射不在这里写第二份，
// re-export 的对象与 sec-severity 是同一个引用。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { TYPE_SEVERITY, SCANNER_SEVERITY, conclude, countFindings, coverageMatrix, notDoneFromCoverage, proposeSeverity, renderDeliverySummary, renderReportMarkdown, validateFindings, writeReport } from './sec-report.mjs'
import { TYPE_SEVERITY as TYPE_SEVERITY_SOURCE, SCANNER_SEVERITY as SCANNER_SEVERITY_SOURCE } from './sec-severity.mjs'
import { classifyDependencyFindings, parseDotnetVulnerable, parseNpmAudit } from './sec-deps.mjs'
import { executeBaseline } from './sec-baseline-probes.mjs'

/** 简报里的标准条目：默认 status 'finding' + verified true（F({ verified: false }) 的用例依赖这个默认） */
const F = (over) => ({ id: 'SEC-r1-001', source: 'ai', type: 'idor-write', category: 'A01', title: 't', endpoint: 'POST /api/manager/order/update', evidence: { request: 'r', response: 's' }, proposedSeverity: 'Major', verified: true, status: 'finding', ...over })

// ---- 简报 Step 1 的用例（逐字保留）----

test('conclude：验证过的 Critical/Major → P0；有未执行 → P1；只有 Minor → P2；干净 → P3', () => {
  assert.equal(conclude({ findings: [F({ type: 'idor-write', proposedSeverity: 'Major' })], notDone: [] }).level, 'P0')
  assert.equal(conclude({ findings: [F({ status: 'excluded' })], notDone: [{ area: 'A10', reason: '没有接受 URL 的端点' }] }).level, 'P1')
  assert.equal(conclude({ findings: [F({ type: 'missing-header', proposedSeverity: 'Minor' })], notDone: [] }).level, 'P2')
  assert.equal(conclude({ findings: [], notDone: [] }).level, 'P3')
  assert.equal(conclude({ findings: [], notDone: [] }).verdict, '通过')
  assert.equal(conclude({ findings: [F({ status: 'fixed', fixedNote: '重验 403' })], notDone: [] }).level, 'P3', '已修的不算阻断')
  assert.equal(conclude({ findings: [F({ status: 'deferred', deferredNote: '用户 2026-12-31 同意延后' })], notDone: [] }).level, 'P2', '同意延后的算有条件通过')
})

test('validateFindings：finding 必须 verified 且级别合法，证据不能为空', () => {
  assert.equal(validateFindings([F({})]).ok, true)
  assert.equal(validateFindings([F({ verified: false })]).ok, false)
  assert.equal(validateFindings([F({ proposedSeverity: 'High' })]).ok, false)
  assert.equal(validateFindings([F({ evidence: { request: '', response: '' } })]).ok, false)
})

test('proposeSeverity：按类型表，其次按原始级别映射', () => {
  assert.equal(proposeSeverity({ type: 'stored-xss' }), 'Critical'); assert.equal(proposeSeverity({ type: 'other', rawSeverity: 'High' }), 'Major')
  assert.equal(proposeSeverity({ type: 'other', rawSeverity: 'Medium' }), 'Minor')
})

test('coverageMatrix：补齐十类 × 三种手段的空格——AI 行没写的补 not_done，基线 / 扫描器行补 n/a', () => {
  const m = coverageMatrix({ checks: [{ area: 'A01', by: 'ai', status: 'done', note: '' }] })
  assert.equal(m.length, 30)
  assert.equal(m.filter(r => r.by === 'ai' && r.status === 'not_done').length, 9, 'AI 行没登记的 9 格补 not_done「未登记」')
  assert.equal(m.filter(r => r.by !== 'ai' && r.status === 'n/a').length, 20, '基线 / 扫描器行 20 格补 n/a「该手段不涉及此类」')
})

test('coverageMatrix：同一格多行先聚合——有未执行就是未执行，全做了才是做了', () => {
  const m = coverageMatrix({ checks: [
    { id: 'B06', area: 'A01', by: 'baseline', status: 'done', note: 'B06' },
    { id: 'B01', area: 'A05', by: 'baseline', status: 'done', note: 'B01' },
    { id: 'B04', area: 'A05', by: 'baseline', status: 'not_done', note: 'B04：超时' },
  ] })
  assert.equal(m.length, 30)
  assert.equal(m.find(r => r.area === 'A01' && r.by === 'baseline').status, 'done')
  const a05 = m.find(r => r.area === 'A05' && r.by === 'baseline')
  assert.equal(a05.status, 'not_done'); assert.match(a05.note, /B04/)
})

test('矩阵格渲染：同格既有 done 又有 not_done → 「做了（…）；没做：…」不自相矛盾；只有没做的仍「没做：…」；coverage 行的 note 不变', () => {
  const coverage = [
    { id: 'B06', area: 'A01', by: 'baseline', status: 'done', note: 'B06 变体全 403' },
    { id: 'B01', area: 'A01', by: 'baseline', status: 'not_done', note: 'B01 端点不可达' },
    { area: 'A02', by: 'scanner', status: 'not_done', note: '扫描器不可用' },
  ]
  const matrix = coverageMatrix({ checks: coverage })
  const a01 = matrix.find(cell => cell.area === 'A01' && cell.by === 'baseline')
  assert.equal(a01.status, 'not_done')
  assert.equal(a01.note, '做了（B06 变体全 403）；未执行：B01 端点不可达', '聚合格的 note 信息完整、写法不变（coverage.json 与 security-report.json 里原样）')
  const md = renderReportMarkdown({
    scope: SAMPLE_SCOPE,
    findings: [],
    conclusion: { level: 'P1', verdict: '未完成', reasons: ['未执行 1 项'] },
    coverage,
    notDone: notDoneFromCoverage({ checks: coverage }),
    meta: { runId: 'r1', generatedAt: '2027-01-01T08:00:00.000Z', skillVersion: '1.0.0', scanners: [] },
  })
  const row = md.split('\n').find(line => line.startsWith('| A01 '))
  assert.match(row, /做了（B06 变体全 403）；没做：B01 端点不可达/, '有做了的部分 → 先「做了」再「没做」，不自相矛盾')
  assert.ok(!md.includes('没做：做了'), '全文不再出现「没做：做了」')
  assert.match(md.split('\n').find(line => line.startsWith('| A02 ')), /没做：扫描器不可用/, '只有没做的部分 → 仍「没做：…」')
})

// ---- 控制器裁定补的用例 ----

test('re-export：TYPE_SEVERITY / SCANNER_SEVERITY 与 sec-severity 是同一个对象——不写第二份级别表', () => {
  assert.equal(TYPE_SEVERITY, TYPE_SEVERITY_SOURCE)
  assert.equal(SCANNER_SEVERITY, SCANNER_SEVERITY_SOURCE)
})

test('validateFindings：真实的基线与依赖产出（executeBaseline 假 send + classifyDependencyFindings 夹具）必须整体合法', async () => {
  // 基线：B01 缺安全头（确认的发现）+ B06 变体全 403（未确认线索）——两种状态各出一条
  const plan = [
    { id: 'B01', requests: [{ method: 'GET', path: '/help/index.html', label: 'html' }] },
    { id: 'B06', requests: [
      { method: 'GET', path: '/api/manager/order/list', label: 'none' },
      { method: 'GET', path: '/api/manager/order/list', auth: 'tampered:A', label: 'tampered' },
    ] },
  ]
  const send = async request => String(request.path).includes('/api/manager/order/list')
    ? { status: 403, headers: {}, bodyText: 'forbidden' }
    : { status: 200, headers: { 'content-type': 'text/html' }, bodyText: '<html></html>' }
  const baseline = await executeBaseline(plan, { send, scope: { runId: 'r1', target: { tier: 'local' } } })
  assert.ok(baseline.findings.some(f => f.status === 'finding' && f.verified === true), 'B01 出确认的发现')
  assert.ok(baseline.findings.some(f => f.status === 'unconfirmed' && f.verified === false), 'B06 出未确认线索')
  // 依赖：fixtures 的 npm audit（prod 侧 critical）与 dotnet（High）各一条未确认候选
  const npmAll = parseNpmAudit(fs.readFileSync(new URL('./fixtures/npm-audit.json', import.meta.url), 'utf8'))
  const npmProd = parseNpmAudit('{"vulnerabilities":{"left-pad":{"name":"left-pad","severity":"critical","isDirect":true,"via":[{"title":"示例公告"}],"range":"<1.3.0"}},"metadata":{"vulnerabilities":{"total":1,"critical":1,"high":0,"moderate":0,"low":0}}}')
  const dotnet = parseDotnetVulnerable(fs.readFileSync(new URL('./fixtures/dotnet-package-list-vuln.json', import.meta.url), 'utf8'))
  const deps = classifyDependencyFindings({ npmAll, npmProd, dotnet, runId: 'r1' })
  assert.equal(deps.findings.length, 2, 'npm 的 critical + dotnet 的 High 各一条候选')
  const result = validateFindings([...baseline.findings, ...deps.findings])
  assert.deepEqual(result, { ok: true, errors: [] }, `基线与依赖的真实产出必须过校验：${result.errors.join('；')}`)
})

test('validateFindings：unconfirmed 必须 verified false；excluded / fixed / deferred 各要自己的 note；severity 也要四级之内', () => {
  assert.equal(validateFindings([F({ status: 'unconfirmed', verified: false })]).ok, true, '基线线索与依赖候选的形状（verified false）合法')
  assert.equal(validateFindings([F({ status: 'unconfirmed', verified: true })]).ok, false, 'unconfirmed 不能 verified true')
  assert.equal(validateFindings([F({ status: 'excluded', exclusionReason: '对照 spec 设计如此' })]).ok, true)
  assert.equal(validateFindings([F({ status: 'excluded' })]).ok, false, 'excluded 缺排除原因不合法')
  assert.equal(validateFindings([F({ status: 'fixed', fixedNote: '重验 403' })]).ok, true)
  assert.equal(validateFindings([F({ status: 'fixed', fixedNote: '  ' })]).ok, false, 'note 只有空白不算非空')
  assert.equal(validateFindings([F({ status: 'deferred', deferredNote: '用户 2026-12-31 同意延后' })]).ok, true)
  assert.equal(validateFindings([F({ status: 'deferred' })]).ok, false)
  assert.equal(validateFindings([F({ severity: 'Major' })]).ok, true, '定稿级别四级之内合法')
  assert.equal(validateFindings([F({ severity: 'High' })]).ok, false, 'severity 也要四级之内')
  assert.equal(validateFindings([F({ source: 'scanner' })]).ok, false, 'source 不在枚举内')
  assert.equal(validateFindings([F({ status: 'gone' })]).ok, false, 'status 不在枚举内')
  assert.equal(validateFindings([F({ id: '' })]).ok, false, 'id 非空字符串')
})

test('conclude：severity 优先于 proposedSeverity；unconfirmed → P1；P0 的原因写谁、做什么后解除', () => {
  assert.equal(conclude({ findings: [F({ proposedSeverity: 'Minor', severity: 'Critical' })], notDone: [] }).level, 'P0', '有效级别取 severity')
  assert.equal(conclude({ findings: [F({ type: 'auth-bypass', status: 'unconfirmed', verified: false })], notDone: [] }).level, 'P1', '未确认线索 → P1')
  const p0 = conclude({ findings: [F({ type: 'idor-write', proposedSeverity: 'Major' })], notDone: [] })
  assert.equal(p0.verdict, '阻断'); assert.ok(p0.reasons.some(reason => reason.includes('SEC-r1-001')), 'P0 的原因点到条目')
})

test('conclude：P0 优先于 P1——blocking 与未确认线索 / 未执行并存 → P0（对调分支会红）', () => {
  const r = conclude({
    findings: [F({}), F({ id: 'SEC-r1-002', type: 'auth-bypass', status: 'unconfirmed', verified: false })],
    notDone: [{ area: 'A10', reason: '没有接受 URL 的端点' }],
  })
  assert.equal(r.level, 'P0'); assert.equal(r.verdict, '阻断')
})

test('notDoneFromCoverage：显式 not_done 行原样换算、按 (area, by, reason) 去重；AI 没登记的格补「未登记」进结论', () => {
  // 空 coverage：AI 十格全部未登记（漏做的检查必须触发 P1，不许被「不适用」盖过去）
  const empty = notDoneFromCoverage({ checks: [] })
  assert.equal(empty.length, 10)
  assert.ok(empty.every(entry => entry.by === 'ai' && entry.reason === '未登记'))
  assert.deepEqual(empty.map(entry => entry.area).sort(), ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10'])
  // 显式登记过（含 n/a）的 AI 格不补——A01 done、A02 显式 n/a 都算登记
  const partial = notDoneFromCoverage({ checks: [
    { area: 'A01', by: 'ai', status: 'done', note: '越权已做' },
    { area: 'A02', by: 'ai', status: 'n/a', note: '本技能未覆盖' },
  ] })
  assert.equal(partial.filter(entry => entry.by === 'ai' && entry.reason === '未登记').length, 8, '只剩 8 格未登记')
  assert.equal(partial.some(entry => entry.area === 'A01'), false, '显式 done 的格不补')
  assert.equal(partial.some(entry => entry.area === 'A02'), false, '显式 n/a 也算登记过、不补')
  // 显式 not_done 行原样换算（含 area 'all' 的扫描器整体行）；同一 (area, by, reason) 合并、不同 reason 各算一条
  const explicit = notDoneFromCoverage({ checks: [
    { area: 'all', by: 'scanner', status: 'not_done', note: '扫描器超时' },
    { area: 'A02', by: 'baseline', status: 'not_done', note: 'B07 登录响应：没有账号' },
    { area: 'A02', by: 'baseline', status: 'not_done', note: 'B07 登录响应：没有账号' },
    { area: 'A02', by: 'baseline', status: 'not_done', note: 'B07 当前用户信息：没有账号' },
  ] })
  assert.equal(explicit.filter(entry => entry.area === 'all' && entry.by === 'scanner').length, 1, "area 'all' 的行原样换算")
  const a02 = explicit.filter(entry => entry.area === 'A02' && entry.by === 'baseline')
  assert.equal(a02.length, 2, '同 (area, by, reason) 合并成一条、不同 reason 各算一条')
  // 基线 / 扫描器行没登记补 n/a、不进结论
  assert.equal(explicit.some(entry => entry.by === 'scanner' && entry.area !== 'all'), false)
})

test('countFindings：按状态与有效级别计数——Critical/Major/Minor/Info 只数 status finding', () => {
  assert.deepEqual(countFindings([
    F({ type: 'sqli', proposedSeverity: 'Critical' }),
    F({ id: 'SEC-r1-002', type: 'idor-write', proposedSeverity: 'Major' }),
    F({ id: 'SEC-r1-003', type: 'missing-header', proposedSeverity: 'Minor' }),
    F({ id: 'SEC-r1-004', status: 'unconfirmed', verified: false }),
    F({ id: 'SEC-r1-005', status: 'excluded', exclusionReason: '对照 spec 设计如此' }),
    F({ id: 'SEC-r1-006', status: 'fixed', fixedNote: '重验 403' }),
    F({ id: 'SEC-r1-007', status: 'deferred', deferredNote: '用户同意延后' }),
    F({ id: 'SEC-r1-008', status: 'unconfirmed', verified: false }),
  ]), { Critical: 1, Major: 1, Minor: 1, Info: 0, unconfirmed: 2, excluded: 1, fixed: 1, deferred: 1 })
})

test('coverageMatrix：area all 的扫描器整体行不进 30 格', () => {
  const m = coverageMatrix({ checks: [
    { area: 'all', by: 'scanner', status: 'not_done', note: '扫描器超时' },
    { area: 'A01', by: 'baseline', status: 'done', note: 'B06' },
  ] })
  assert.equal(m.length, 30)
  assert.equal(m.some(r => r.area === 'all'), false)
  assert.equal(m.find(r => r.area === 'A01' && r.by === 'baseline').status, 'done')
})

// ---- 渲染与落盘 ----

/** 渲染用的一组发现：确认的 Minor、未确认线索（基线 + deps 候选）、已排除各一——fixed / deferred 另列（它们会把执行模式翻成「自动修复」） */
function sampleFindings() {
  return [
    F({ id: 'SEC-r1-B01', source: 'baseline', type: 'missing-header', category: 'A05', title: '缺少安全响应头', endpoint: 'GET /help/index.html', proposedSeverity: 'Minor', needsDeployRecheck: true, environmentNote: '生产须关闭，核对配置' }),
    F({ id: 'SEC-r1-B06', source: 'baseline', type: 'auth-bypass', category: 'A01', title: '拒绝但状态码不是 401（候选）', endpoint: 'GET /api/manager/order/list', proposedSeverity: 'Critical', verified: false, status: 'unconfirmed', note: '复现时定性' }),
    F({ id: 'SEC-r1-B07', source: 'baseline', type: 'secret-field', category: 'A02', title: '误报的告警', endpoint: 'GET /api/manager/user/detail', proposedSeverity: 'Critical', status: 'excluded', exclusionReason: '对照 spec 设计如此' }),
    F({ id: 'SEC-r1-D01', source: 'deps', type: 'dep-critical', category: 'A06', title: '依赖漏洞：left-pad（critical）', endpoint: 'frontend/web/package-lock.json', proposedSeverity: 'Major', verified: false, status: 'unconfirmed' }),
  ]
}
const FIXED_ITEM = F({ id: 'SEC-r1-B02', source: 'baseline', type: 'trace-enabled', category: 'A05', title: 'TRACE 可用', endpoint: 'TRACE /', proposedSeverity: 'Minor', status: 'fixed', fixedNote: '重验：同一请求已 405' })
const DEFERRED_ITEM = F({ id: 'SEC-r1-B03', source: 'baseline', type: 'cors-reflection', category: 'A05', title: 'CORS 回显任意源', endpoint: 'GET /api/manager/order/list', proposedSeverity: 'Major', status: 'deferred', deferredNote: '用户 2026-12-31 同意延后' })

const SAMPLE_SCOPE = {
  version: 1, runId: 'r1', projectRoot: 'C:\\绝对路径\\项目', createdAt: '2026-12-31T08:00:00.000Z',
  target: { url: 'http://127.0.0.1:5000', source: 'launchSettings', frontend: false, environment: 'Development', loopback: true, viaForwarder: false, viaRemoteProxy: false, tier: 'local' },
  database: { known: false, names: [], isTest: false, placeholder: true },
  authorization: { required: false, granted: false, environmentType: 'local', allowDevDbWrite: false, statement: null, productionAcknowledged: false },
  accounts: [{ alias: 'A', source: 'user' }, { alias: 'B', source: 'user' }],
  credentialsFile: 'C:\\绝对路径\\项目\\creds.json',
  mode: 'readonly',
}

test('renderReportMarkdown：七节齐、fixed / deferred 单列带 note、排除的原因、deps 线索、观察备注；不写本机绝对路径', () => {
  const md = renderReportMarkdown({
    scope: SAMPLE_SCOPE,
    findings: [...sampleFindings(), FIXED_ITEM, DEFERRED_ITEM],
    conclusion: { level: 'P1', verdict: '未完成', reasons: ['未确认线索 2 条'] },
    coverage: [
      { id: 'B01', area: 'A05', by: 'baseline', status: 'done', note: '计划 2 个请求，发现 1 条' },
      { area: 'A08', by: 'ai', status: 'n/a', note: '本技能未覆盖；归 flow-review 静态检查' },
    ],
    notDone: [{ area: 'all', by: 'scanner', reason: '扫描器超时' }],
    advice: [{ id: 'B01', advice: '缺 CSP——建议网关统一加头' }],
    notes: [{ id: 'B07', note: '[current] 响应不是 JSON，未查' }],
    depsLeads: [{ ecosystem: 'npm', name: 'eslint-plugin-x', severity: 'high', reason: 'dev-only' }],
    meta: { runId: 'r1', generatedAt: '2026-12-31T08:00:00.000Z', skillVersion: '1.0.0', scanners: [] },
  })
  for (const heading of ['## 1. 结论', '## 2. 范围与环境', '## 3. 攻击面摘要', '## 4. 发现清单', '## 5. 已排除的告警', '## 6. 覆盖矩阵', '## 7. 修复建议']) {
    assert.ok(md.includes(heading), `缺节：${heading}`)
  }
  assert.match(md, /# 安全报告（r1）/)
  assert.match(md, /执行模式：自动修复/, '有 fixed 条目 → 自动修复')
  assert.match(md, /已修（1 条）/); assert.match(md, /重验：同一请求已 405/, 'fixed 单列一组带重验 note')
  assert.match(md, /延后（1 条）/); assert.match(md, /用户 2026-12-31 同意延后/, 'deferred 单列一组带原话')
  assert.match(md, /对照 spec 设计如此/, '已排除的进第 5 节带原因')
  assert.match(md, /frontend\/web\/package-lock\.json/, 'deps 条目的 endpoint（文件路径）原样渲染')
  assert.match(md, /依赖线索（分诊前、不计入结论）/); assert.match(md, /\[npm\] eslint-plugin-x（high）：dev-only/)
  assert.match(md, /未执行（1 项）/); assert.match(md, /扫描器超时/, 'area all 的行进未执行清单')
  assert.match(md, /\[current\] 响应不是 JSON，未查/, '观察备注在矩阵后')
  assert.match(md, /初始账号未自动探测/, '未纳入项固定带初始账号')
  assert.match(md, /本技能未覆盖/, 'coverage.json 里显式登记的 n/a 进未纳入项')
  assert.match(md, /生产须关闭，核对配置/, '环境标注原样')
  assert.match(md, /需部署后复核/, 'needsDeployRecheck 标注')
  assert.ok(!md.includes('C:\\绝对路径'), '报告不写本机绝对路径')
  assert.ok(!md.includes('creds.json'), '凭据文件的路径不进报告')
  assert.match(md, /127\.0\.0\.1:5000/, '目标 URL 例外（它是测试对象）')
  // 矩阵表十行、A08 的 AI 格是显式登记的 n/a、没登记的 AI 格是「未登记」
  const rows = md.split('\n').filter(line => /^\| A\d\d /.test(line))
  assert.equal(rows.length, 10)
  assert.match(rows.find(row => row.startsWith('| A08 ')), /本技能未覆盖/)
  assert.match(rows.find(row => row.startsWith('| A07 ')), /没做：未登记/)
})

test('renderDeliverySummary：七行、行内不换行、各档的措辞照 report-format 第 6 节', () => {
  const base = { scope: SAMPLE_SCOPE, findings: sampleFindings(), coverage: [], notDone: [], meta: { runId: 'r1', scanners: [] } }
  const p1 = renderDeliverySummary({ ...base, conclusion: { level: 'P1', verdict: '未完成', reasons: [] } })
  assert.equal(p1.split('\n').length, 7, `七行，实际 ${p1.split('\n').length} 行`)
  assert.match(p1.split('\n')[0], /安全结论：未完成（P1：未执行 0 项、未确认线索 2 条）/)
  assert.match(p1.split('\n')[1], /执行模式：只测不修（未修复）/)
  assert.match(p1.split('\n')[2], /目标与环境：本机回环直连；Development；非测试库（只读）；授权记录见报告第 2 节；轮次 r1/)
  assert.match(p1.split('\n')[3], /扫描器与版本：无（AI 探测与基线照跑）/)
  assert.match(p1.split('\n')[4], /发现数：Critical 0 \/ Major 0 \/ Minor 1 \/ Info 0；已排除 1；未确认线索 2；已修 0；延后 0/)
  assert.match(p1.split('\n')[5], /未纳入项：初始账号未自动探测/)
  assert.match(p1.split('\n')[6], /需部署后复核：缺少安全响应头/)
  assert.ok(!p1.includes('127.0.0.1') && !p1.includes('C:\\绝对路径'), '交付摘要不写目标地址与绝对路径')
  const p0 = renderDeliverySummary({ ...base, conclusion: { level: 'P0', verdict: '阻断', reasons: [] }, findings: [F({ type: 'idor-write' })] })
  assert.match(p0.split('\n')[0], /安全结论：阻断（P0：未修的 Critical 0 \/ Major 1）/)
  const p2 = renderDeliverySummary({ ...base, conclusion: { level: 'P2', verdict: '有条件通过', reasons: [] }, findings: [...sampleFindings(), DEFERRED_ITEM] })
  assert.match(p2.split('\n')[0], /安全结论：有条件通过（P2：Minor 1；延后 1）/)
  const p3 = renderDeliverySummary({ ...base, conclusion: { level: 'P3', verdict: '通过', reasons: [] }, findings: [] })
  assert.match(p3.split('\n')[0], /安全结论：通过（P3）/)
  const autoFix = renderDeliverySummary({ ...base, conclusion: { level: 'P3', verdict: '通过', reasons: [] }, findings: [FIXED_ITEM] })
  assert.match(autoFix.split('\n')[1], /执行模式：自动修复/, '有 fixed 条目 → 自动修复')
})

test('writeReport：security-report.md 与 .json 落盘；json 的 coverage 是补齐的 30 格、scope 不带绝对路径', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-report-write-'))
  try {
    const report = {
      scope: SAMPLE_SCOPE,
      conclusion: { level: 'P1', verdict: '未完成', reasons: ['未确认线索 2 条'] },
      findings: sampleFindings(),
      coverage: [{ id: 'B01', area: 'A05', by: 'baseline', status: 'done', note: '做了' }],
      notDone: [],
      advice: [], notes: [], depsLeads: [],
      meta: { runId: 'r1', generatedAt: '2026-12-31T08:00:00.000Z', skillVersion: '1.0.0', scanners: [] },
    }
    const written = writeReport(dir, report, { writeFile: (file, text) => fs.writeFileSync(file, text, 'utf8') })
    assert.ok(fs.existsSync(written.md) && written.md.endsWith('security-report.md'))
    assert.ok(fs.existsSync(written.json) && written.json.endsWith('security-report.json'))
    const json = JSON.parse(fs.readFileSync(written.json, 'utf8'))
    assert.equal(json.conclusion.level, 'P1')
    assert.equal(json.coverage.length, 30, 'json 里的 coverage 是补齐十类 × 三种手段的矩阵')
    assert.ok(!JSON.stringify(json).includes('C:\\绝对路径'), 'security-report.json 不写本机绝对路径')
    assert.ok(!('projectRoot' in json.scope) && !('credentialsFile' in json.scope), 'scope 的本机路径字段不进 json')
    assert.equal(json.deliverySummary.split('\n').length, 7)
    const md = fs.readFileSync(written.md, 'utf8')
    assert.ok(md.includes('## 1. 结论'))
    assert.match(json.meta.runId, /r1/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
