// e2e-orchestrator.mjs 纯函数的单测：node --test skills/flow-test/scripts/e2e-orchestrator.test.mjs
// 起环境、派生进程这类有副作用的入口不在单测里跑，由技能的验收在真实项目上走通；
// 例外是 startRun / cleanupProject——spawn 与 compose 命令可注入，单测里用假的，全程不起真的套件进程。
// 报告样例的形状对着 Playwright 1.60 的 JSON 报告器写：spec.line 从 1 起；没执行的用例 status 是 skipped 且没有运行记录。
// 读文件的几个（isRunAlive / collectStatus / writeReport）用临时目录搭最小的轮次目录。
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  assertCredentialsIgnored,
  buildBaseArgs,
  buildExternalValues,
  buildRemoteValues,
  checkBeforeStart,
  classifyRisk,
  classifySkip,
  cleanupProject,
  collectStatus,
  composeTakeOver,
  countPlaywrightTests,
  countSkips,
  deployProject,
  describeDockerProblem,
  describeMpRuntime,
  detectProject,
  e2ePaths,
  enforceWebGate,
  externalModeProblem,
  extractPreflight,
  extractTestId,
  findComposeFile,
  isAlive,
  isRunAlive,
  judgeVerdict,
  killRunTree,
  lastFullRun,
  listViteDevLocks,
  main,
  matchProjectProcesses,
  mergeLocalEnvLines,
  nestedFrontendDir,
  nextStepOf,
  onlyAsideSkips,
  overlayProcessEnv,
  parseArgs,
  parseDeployArgs,
  parseInfraArgs,
  parseLocalEnv,
  parsePythonRunOutput,
  parseRemoteCredentials,
  parseRunOutput,
  probeMachineHygiene,
  probeRemoteTarget,
  processStartedAt,
  renderLocalEnv,
  renderRemoteLocalEnv,
  renderResultsMarkdown,
  resolvePythonInterpreter,
  resolvePorts,
  resultPathsFor,
  restoreRemoteEnv,
  runInfraAction,
  startRun,
  stripAnsi,
  summarizePythonResults,
  summarizeResults,
  timingsOf,
  undoComposeTakeOver,
  validateOptionsForChannel,
  validateRemoteOptions,
  webGateFailureLines,
  webGateKind,
  webGateNextStep,
  webTransformErrors,
  writeReport,
} from './e2e-orchestrator.mjs'
import {
  canonicalPath,
  ensureIdentity,
  listSlotClaims,
  pruneRunLeases,
  renderIsolatedEnv,
  writeRunLease,
} from './e2e-isolation.mjs'

const E2E = path.resolve('D:/proj/e2e')
const artifact = name => path.join(E2E, 'test-results', 'a', name)

const SAMPLE_LOG = [
  '\u001b[1A\u001b[2K[505/506] [admin] › 09-permission-matrix\\x.spec.ts:88:3 › 组 › FLOW-X-001: 用例',
  '\u001b[2m  1 failed\u001b[22m',
  '    [admin] › 02\\a.spec.ts:10:3 › 组 › FLOW-X-002: 失败用例',
  '  \u001b[2m1 skipped\u001b[22m',
  '  \u001b[2m10 did not run\u001b[22m',
  '  \u001b[2m494 passed\u001b[22m (8.5m)',
  '[test:isolated] Playwright 退出码：1',
].join('\r\n')

const SAMPLE_REPORT = {
  stats: { startTime: '2026-12-13T12:00:00.000Z', duration: 360000, expected: 2, skipped: 3, unexpected: 1, flaky: 1 },
  suites: [
    {
      title: '02/a.spec.ts',
      file: '02/a.spec.ts',
      column: 0,
      line: 0,
      suites: [
        {
          title: '组',
          file: '02/a.spec.ts',
          column: 1,
          line: 1,
          specs: [
            {
              title: 'FLOW-X-001: 通过的用例',
              ok: true,
              line: 9,
              column: 3,
              tests: [{ projectName: 'admin', status: 'expected', results: [{ status: 'passed', duration: 5, startTime: '2026-12-13T12:00:00.000Z', attachments: [] }] }],
            },
            {
              title: 'FLOW-X-002: 失败的用例',
              ok: false,
              line: 19,
              column: 3,
              tests: [
                {
                  projectName: 'admin',
                  status: 'unexpected',
                  results: [
                    {
                      status: 'failed',
                      duration: 9000,
                      startTime: '2026-12-13T12:00:01.000Z',
                      errors: [{ message: 'Error: expect 失败\n第二行' }],
                      errorLocation: { file: 'pages/system/RoleManagementPage.ts', line: '372', column: '16' },
                      attachments: [
                        { name: 'screenshot', path: artifact('test-failed-1.png'), contentType: 'image/png' },
                        { name: 'error-context', path: artifact('error-context.md'), contentType: 'text/markdown' },
                        { name: 'trace', path: artifact('trace.zip'), contentType: 'application/zip' },
                      ],
                    },
                  ],
                },
              ],
            },
            {
              title: '没有编号的业务用例',
              ok: true,
              line: 29,
              column: 3,
              tests: [
                {
                  projectName: 'admin',
                  status: 'flaky',
                  results: [
                    { status: 'passed', duration: 9, startTime: '2026-12-13T12:00:02.000Z', attachments: [] },
                    { status: 'passed', duration: 4, startTime: '2026-12-13T12:00:03.000Z', attachments: [] },
                  ],
                },
              ],
            },
            {
              title: 'FLOW-X-003: 隔离的用例',
              ok: true,
              line: 39,
              column: 3,
              tests: [
                {
                  projectName: 'admin',
                  status: 'skipped',
                  annotations: [{ type: 'fixme', description: '产品缺陷 D14' }],
                  results: [{ status: 'skipped', duration: 1, startTime: '2026-12-13T12:00:04.000Z', attachments: [] }],
                },
              ],
            },
            {
              title: 'FLOW-X-004: 跑了但没写原因的跳过',
              ok: true,
              line: 49,
              column: 3,
              tests: [{ projectName: 'admin', status: 'skipped', annotations: [], results: [{ status: 'skipped', duration: 0, startTime: '2026-12-13T12:00:05.000Z' }] }],
            },
          ],
        },
      ],
    },
    {
      title: '01/config.spec.ts',
      file: '01/config.spec.ts',
      column: 0,
      line: 0,
      specs: [
        {
          title: 'FLOW-C-001: 没跑的用例',
          ok: true,
          line: 3,
          column: 3,
          tests: [{ projectName: 'admin-config', status: 'skipped', annotations: [], results: [] }],
        },
      ],
    },
  ],
}

test('stripAnsi：去掉颜色码与光标码', () => {
  assert.equal(stripAnsi('\u001b[2m  1 failed\u001b[22m'), '  1 failed')
  assert.equal(stripAnsi('\u001b[1A\u001b[2K[1/2]'), '[1/2]')
  assert.equal(stripAnsi(null), '')
})

test('parseRunOutput：从带控制序列的日志里取汇总与退出码', () => {
  const { summary, envExitCode } = parseRunOutput(SAMPLE_LOG)
  assert.deepEqual(summary, { passed: 494, failed: 1, skipped: 1, flaky: 0, didNotRun: 10 })
  assert.equal(envExitCode, 1)
})

test('parseRunOutput：环境脚本没走到 Playwright 时退出码为 null', () => {
  const { summary, envExitCode } = parseRunOutput('[预检] 服务端口被占用：5100\n[env:up] 失败')
  assert.deepEqual(summary, { passed: 0, failed: 0, skipped: 0, flaky: 0, didNotRun: 0 })
  assert.equal(envExitCode, null)
})

test('extractTestId：按底座的编号规范取标题开头的完整编号', () => {
  assert.equal(extractTestId('FLOW-GW-003-CIDR: 外链菜单'), 'FLOW-GW-003-CIDR')
  assert.equal(extractTestId('APP-001-a: 子用例'), 'APP-001-a')
  assert.equal(extractTestId('FLOW-VLOG-001d: 字母后缀'), 'FLOW-VLOG-001d')
  assert.equal(extractTestId('  MP-SESS-001: 前面有空格'), 'MP-SESS-001')
  assert.equal(extractTestId('BIZ-SAMPLE-001: 夹具可用'), 'BIZ-SAMPLE-001')
  assert.equal(extractTestId('没有编号的用例'), null)
  assert.equal(extractTestId('x FLOW-X-001 不在开头'), null)
})

test('parseLocalEnv：每行 KEY=VALUE，忽略注释与空行，去掉成对引号', () => {
  const env = parseLocalEnv([
    '# 测试服务器的库',
    'E2E_PG_HOST=10.0.0.9',
    '  E2E_PG_PORT = 15432 ',
    `E2E_REDIS_PASSWORD="p@ss=word"`,
    "E2E_REDIS_KEY_PREFIX='proj.e2e'",
    '',
    '没有等号的行',
  ].join('\r\n'))
  assert.deepEqual(env, {
    E2E_PG_HOST: '10.0.0.9',
    E2E_PG_PORT: '15432',
    E2E_REDIS_PASSWORD: 'p@ss=word',
    E2E_REDIS_KEY_PREFIX: 'proj.e2e',
  })
  assert.deepEqual(parseLocalEnv(''), {})
  assert.deepEqual(parseLocalEnv(null), {})
})

test('resolvePorts：默认端口；e2e.local.env 覆盖；没有小程序不查 5273；外部模式不查库与 Redis', () => {
  const names = ports => ports.map(item => `${item.name}:${item.port}`)
  assert.deepEqual(names(resolvePorts({})), ['后端:5100', '管理后台:3100', '小程序 H5:5273', 'PostgreSQL:55432', 'Redis:56379'])
  assert.deepEqual(names(resolvePorts({ E2E_WEB_PORT: '13100', E2E_REDIS_PORT: 'abc' })), ['后端:5100', '管理后台:13100', '小程序 H5:5273', 'PostgreSQL:55432', 'Redis:56379'])
  assert.deepEqual(names(resolvePorts({}, { withMinigram: false })), ['后端:5100', '管理后台:3100', 'PostgreSQL:55432', 'Redis:56379'])
  assert.deepEqual(names(resolvePorts({ E2E_REDIS_HOST: '10.0.0.9' })), ['后端:5100', '管理后台:3100', '小程序 H5:5273'])
})

test('summarizeResults：按项目统计，失败带 1 起的行号 / 出错处 / 现场文件，跳过区分原因与是否执行过', () => {
  const results = summarizeResults(SAMPLE_REPORT, { rootDir: E2E })
  assert.equal(results.total, 6)
  assert.deepEqual(results.projects, {
    admin: { passed: 1, failed: 1, skipped: 2, flaky: 1 },
    'admin-config': { passed: 0, failed: 0, skipped: 1, flaky: 0 },
  })
  assert.equal(results.failures.length, 1)
  assert.deepEqual(results.failures[0], {
    id: 'FLOW-X-002',
    title: 'FLOW-X-002: 失败的用例',
    project: 'admin',
    location: '02/a.spec.ts:19',
    error: 'Error: expect 失败',
    at: 'pages/system/RoleManagementPage.ts:372',
    duration: 9000,
    // trace 不算现场文件；e2e/ 下的绝对路径转成相对路径
    artifacts: ['screenshot: test-results/a/test-failed-1.png', 'error-context: test-results/a/error-context.md'],
  })
  assert.deepEqual(
    results.skipped.map(item => [item.id, item.reason, item.kind, item.ran, item.location]),
    [
      ['FLOW-X-003', '产品缺陷 D14', 'fixme', true, '02/a.spec.ts:39'],
      ['FLOW-X-004', '', '', true, '02/a.spec.ts:49'],
      ['FLOW-C-001', '', '', false, '01/config.spec.ts:3'],
    ],
  )
})

test('classifySkip / countSkips：跑过但跳过的按「说明 + 用例所在文件」分四类，底座自带的隔离与本轮未纳入的不算本项目隔离', () => {
  // 本项目的隔离：business/ 里带说明的 test.fixme（绝对路径的落点也认）
  assert.equal(classifySkip({ ran: true, kind: 'fixme', reason: '产品缺陷 PD1', location: 'business/order.spec.ts:12' }), 'isolated')
  assert.equal(classifySkip({ ran: true, kind: 'fixme', reason: '产品缺陷 PD1', location: 'D:\\proj\\e2e\\business\\order.spec.ts:12' }), 'isolated')
  // 底座自带的隔离：框架用例里的 test.fixme（框架登记缺陷时才有；Admin 模板 0.0.81 的底座没有——下面的 D 系列是合成的夹具）
  assert.equal(classifySkip({ ran: true, kind: 'fixme', reason: '产品缺陷 D15（2026-12-20 实测）：…', location: '09-permission-matrix/endpoint-matrix-auth.spec.ts:77' }), 'base')
  // 本轮未纳入：没带 --with-service 的微服务用例、H5 下的仅微信用例（底座契约的原因前缀）
  assert.equal(classifySkip({ ran: true, kind: 'skip', reason: '未带 --with-service：本轮环境没有连入 Service 微服务', location: '13-api-management/service-report.spec.ts:20' }), 'scoped')
  assert.equal(classifySkip({ ran: true, kind: 'skip', reason: '仅微信运行时：uni.login 在 H5 构建期被改写', location: 'minigram/wechat-login.spec.ts:30' }), 'scoped')
  // 原因里只是提到这两个词、不在开头：不算未纳入
  assert.equal(classifySkip({ ran: true, kind: 'skip', reason: '环境异常：未带 --with-service 时本用例不该跑到这里', location: 'business/a.spec.ts:1' }), 'isolated')
  // 其它带说明的跳过口径不变（按隔离计）；没写原因、没有运行记录各归各的
  assert.equal(classifySkip({ ran: true, kind: 'skip', reason: '环境缺组件', location: 'business/a.spec.ts:1' }), 'isolated')
  assert.equal(classifySkip({ ran: true, kind: '', reason: '', location: '02/a.spec.ts:49' }), 'unexplained')
  assert.equal(classifySkip({ ran: false, kind: '', reason: '', location: '01/config.spec.ts:3' }), 'notRun')
  // 框架用例里的 test.skip（不是 fixme）带说明：不算底座自带的隔离，仍按隔离计
  assert.equal(classifySkip({ ran: true, kind: 'skip', reason: '环境缺组件', location: '02/a.spec.ts:60' }), 'isolated')

  assert.deepEqual(countSkips([
    { ran: true, kind: 'fixme', reason: '产品缺陷 PD1', location: 'business/order.spec.ts:12' },
    { ran: true, kind: 'fixme', reason: '产品缺陷 D15', location: '09-permission-matrix/a.spec.ts:77' },
    { ran: true, kind: 'fixme', reason: '产品缺陷 D16', location: '09-permission-matrix/b.spec.ts:77' },
    { ran: true, kind: 'skip', reason: '未带 --with-service：本轮环境没有连入 Service 微服务', location: '13-api-management/service-report.spec.ts:20' },
    { ran: true, kind: '', reason: '', location: '02/a.spec.ts:49' },
    { ran: false, kind: '', reason: '', location: '01/config.spec.ts:3' },
  ]), { notRun: 1, unexplained: 1, scoped: 1, base: 2, isolated: 1 })
  assert.deepEqual(countSkips(undefined), { notRun: 0, unexplained: 0, scoped: 0, base: 0, isolated: 0 })
})

test('summarizeResults：报告缺失或结构不对时给空结构，不抛错', () => {
  for (const report of [null, undefined, 'x', {}, { suites: 'nope' }]) {
    const results = summarizeResults(report)
    assert.equal(results.total, 0)
    assert.deepEqual(results.projects, {})
  }
})

test('classifyRisk：四级只看客观结果', () => {
  assert.equal(classifyRisk({ failures: 2 }).level, 'P0')
  assert.equal(classifyRisk({ didNotRun: 10 }).level, 'P1')
  assert.equal(classifyRisk({ unexplainedSkips: 1 }).level, 'P1')
  // 没写原因的跳过优先于带说明的跳过：只要有一条说不清就是 P1
  assert.equal(classifyRisk({ unexplainedSkips: 1, explainedSkips: 2 }).level, 'P1')
  assert.equal(classifyRisk({ explainedSkips: 2 }).level, 'P2')
  assert.equal(classifyRisk({}).level, 'P3')
  // 有失败时别的数字不改变级别
  assert.equal(classifyRisk({ failures: 1, didNotRun: 10 }).level, 'P0')
})

test('classifyRisk：底座自带的隔离与本轮未纳入的用例不参与定级（没带 --with-service 或用 H5 的全量里都有），只在理由里交代条数', () => {
  // 底座自带的隔离 + 没带 --with-service 的 10 条：Admin 模板 0.0.80 时代（9 条框架 fixme）一轮干净的全量就是这个形态 → P3；条数是合成数据
  const clean = classifyRisk({ baseIsolated: 9, scopedSkips: 10 })
  assert.equal(clean.level, 'P3')
  assert.equal(clean.reason, '全部按预期通过；另有9 条底座自带的隔离（框架已登记的缺陷，见附录第 5 节）、10 条本轮未纳入的用例（专用档 / 运行时分支），不计入分级')
  assert.equal(classifyRisk({ baseIsolated: 9 }).reason, '全部按预期通过；另有9 条底座自带的隔离（框架已登记的缺陷，见附录第 5 节），不计入分级')
  assert.equal(classifyRisk({ scopedSkips: 4 }).reason, '全部按预期通过；另有4 条本轮未纳入的用例（专用档 / 运行时分支），不计入分级')
  assert.equal(classifyRisk({}).reason, '全部按预期通过')
  // 本项目自己隔离了一条：仍是 P2，条数只数本项目的
  assert.deepEqual(classifyRisk({ explainedSkips: 1, baseIsolated: 9, scopedSkips: 10 }), { level: 'P2', label: '中', reason: '有 1 条用例处于隔离，对应的产品缺陷待修' })
  // 没写原因的跳过、未执行、失败照旧压过一切
  assert.equal(classifyRisk({ unexplainedSkips: 1, baseIsolated: 9 }).level, 'P1')
  assert.equal(classifyRisk({ didNotRun: 2, baseIsolated: 9 }).level, 'P1')
  assert.equal(classifyRisk({ failures: 1, baseIsolated: 9 }).level, 'P0')
})

test('classifyRisk：没跑到测试的轮次不分级，全是 0 不等于通过', () => {
  const risk = classifyRisk({ notRun: true })
  assert.equal(risk.level, '—')
  assert.equal(risk.label, '未分级')
  // 分不分级优先于别的数字
  assert.equal(classifyRisk({ notRun: true, failures: 3 }).level, '—')
})

test('judgeVerdict：退出码与汇总得出结论', () => {
  const zero = { passed: 0, failed: 0, skipped: 0, flaky: 0, didNotRun: 0 }
  assert.equal(judgeVerdict({ envExitCode: 0, summary: { ...zero, passed: 506 } }), 'green')
  assert.equal(judgeVerdict({ envExitCode: 0, summary: { ...zero, skipped: 1 } }), 'amber')
  assert.equal(judgeVerdict({ envExitCode: 0, summary: { ...zero, flaky: 1 } }), 'amber')
  assert.equal(judgeVerdict({ envExitCode: 1, summary: { ...zero, failed: 2, didNotRun: 10 } }), 'red')
  // 退出码是 1 却没有任何失败：不当作全绿
  assert.equal(judgeVerdict({ envExitCode: 1, summary: zero }), 'red')
  // 环境脚本自己失败（非 0 / 1）或没打印退出码
  assert.equal(judgeVerdict({ envExitCode: 2, summary: zero }), 'error')
  assert.equal(judgeVerdict({ envExitCode: null, summary: zero }), 'error')
})

test('renderResultsMarkdown：五节齐全，表格里的竖线与换行被转义', () => {
  const { summary, envExitCode } = parseRunOutput(SAMPLE_LOG)
  const results = summarizeResults(SAMPLE_REPORT, { rootDir: E2E })
  const risk = classifyRisk({ failures: summary.failed })
  const markdown = renderResultsMarkdown({
    run: { runId: '20261213-200000', startedAt: '2026-12-13T12:00:00.000Z', finishedAt: '2026-12-13T12:06:00.000Z', args: ['--grep=FLOW-X'] },
    output: { summary, envExitCode },
    results,
    risk,
    meta: {
      mode: 'project',
      templates: { admin: '0.0.71', service: null, web: null, minigram: null },
      os: 'win32 x64',
      node: 'v24.13.0',
      excluded: ['90-env-specific'],
    },
  })
  for (const heading of ['## 1 概览', '## 2 环境', '## 3 按项目', '## 4 失败明细', '## 5 跳过与未执行']) {
    assert.ok(markdown.includes(heading), `缺 ${heading}`)
  }
  assert.ok(markdown.includes('| 结论 | 有失败或有未执行 |'))
  assert.ok(markdown.includes('| 结束 | 2026-12-13T12:06:00.000Z |'))
  assert.ok(markdown.includes('`--grep=FLOW-X`'))
  assert.ok(markdown.includes('admin 0.0.71'))
  assert.ok(markdown.includes('| admin | 1 | 1 | 2 | 1 |'))
  assert.ok(markdown.includes(
    '| FLOW-X-002 | FLOW-X-002: 失败的用例 | admin | 02/a.spec.ts:19 | pages/system/RoleManagementPage.ts:372 | Error: expect 失败 |'
    + ' screenshot: test-results/a/test-failed-1.png；error-context: test-results/a/error-context.md |',
  ))
  // 框架用例里的 fixme 是底座自带的隔离：行里带标签，表后交代它不算本轮查出的
  assert.ok(markdown.includes('| 【底座自带的隔离】产品缺陷 D14 |'))
  assert.ok(markdown.includes('底座自带的隔离 1 条：框架已登记的已知缺陷'))
  assert.ok(!markdown.includes('本轮未纳入 '))
  assert.ok(markdown.includes('没有写原因的跳过'))
  assert.ok(markdown.includes('未执行（没有运行记录）'))
  // 汇总说 10 条未执行，报告里只有 FLOW-C-001 一条没有运行记录、对得上
  assert.ok(markdown.includes('另有 9 条未执行'))

  const allGreen = renderResultsMarkdown({
    run: { runId: 'g', startedAt: 's', args: [] },
    output: { summary: { passed: 506, failed: 0, skipped: 0, flaky: 0, didNotRun: 0 }, envExitCode: 0 },
    results: { projects: { admin: { passed: 506, failed: 0, skipped: 0, flaky: 0 } }, failures: [], skipped: [] },
    risk: classifyRisk({}),
    meta: null,
  })
  assert.ok(allGreen.includes('| 结论 | 全绿 |'))
  assert.ok(allGreen.includes('| 运行参数 | `（全量）` |'))
  assert.ok(allGreen.includes('| - | （无） | | |'))

  const escaped = renderResultsMarkdown({
    run: { runId: 'r', startedAt: 's', args: [] },
    output: { summary: { ...summary, failed: 1 }, envExitCode: 1 },
    results: {
      projects: {},
      failures: [{ id: null, title: '标题带|竖线\n换行', project: 'p', location: 'f:1', error: 'a|b' }],
      skipped: [],
    },
    risk: classifyRisk({ failures: 1 }),
    meta: null,
  })
  assert.ok(escaped.includes('| 标题带\\|竖线 换行 |'))
  assert.ok(escaped.includes('| a\\|b |'))
  assert.ok(escaped.includes('这一轮没有写出 meta.json'))

  // 没跑到测试的一轮：全是 0，不能读成「没有失败」
  const notRun = renderResultsMarkdown({
    run: { runId: 'n', startedAt: 's', finishedAt: 'e', args: ['--grep=BIZ-DEPT', '--project=admin'] },
    output: { summary: { passed: 0, failed: 0, skipped: 0, flaky: 0, didNotRun: 0 }, envExitCode: null },
    results: { projects: {}, failures: [], skipped: [] },
    risk: classifyRisk({ notRun: true }),
    meta: null,
  })
  assert.ok(notRun.includes('| 通过 / 失败 / 跳过 / 偶发 / 未执行 | 0 / 0 / 0 / 0 / 0（这一轮没有测试结果，这组 0 不表示通过） |'))
  assert.ok(notRun.includes('| 自动风险分级 | — 未分级 — '))
  assert.ok(notRun.includes('| （没有可用的 JSON 报告） | - | - | - | - |'))
  assert.ok(!markdown.includes('这组 0 不表示通过'))
})

test('renderResultsMarkdown：环境表带出小程序运行时（meta.json 记了才有；Python 通道不带）', () => {
  const base = {
    run: { runId: 'r', startedAt: 's', args: [] },
    output: { summary: { passed: 1, failed: 0, skipped: 0, flaky: 0, didNotRun: 0 }, envExitCode: 0 },
    results: { projects: { admin: { passed: 1, failed: 0, skipped: 0, flaky: 0 } }, failures: [], skipped: [] },
    risk: classifyRisk({}),
  }
  const meta = { mode: 'project', templates: { admin: '0.0.71' }, os: 'win32 x64', node: 'v24.13.0', excluded: [] }
  assert.ok(renderResultsMarkdown({ ...base, meta: { ...meta, mpRuntime: 'h5' } }).includes('| 小程序运行时 | h5 |'))
  assert.ok(renderResultsMarkdown({ ...base, meta: { ...meta, mpRuntime: 'wechat' } }).includes('| 小程序运行时 | wechat |'))
  assert.ok(!renderResultsMarkdown({ ...base, meta }).includes('小程序运行时'))
  assert.ok(!renderResultsMarkdown({ ...base, meta: { ...meta, mpRuntime: 'h5' }, channel: 'python' }).includes('小程序运行时'))
})

test('timingsOf：按 JSON 报告的起止拆出整轮 / 起环境 / Playwright 运行段 / 收尾；缺值、负值、非数都记 null', () => {
  const t0 = Date.parse('2026-12-13T13:08:27.752Z')
  const run = { startedAt: new Date(t0).toISOString(), finishedAt: new Date(t0 + 84_700).toISOString() }
  // 本机 12-13 那一轮的形状：起了 20 秒环境，Playwright 跑了 50 秒，收尾 14.7 秒
  const stats = { startTime: new Date(t0 + 20_000).toISOString(), duration: 50_000 }
  const nothing = { envSetupMs: null, playwrightMs: null, teardownMs: null, actualWorkers: null, projects: [] }
  assert.deepEqual(timingsOf({ run, stats, actualWorkers: 4 }), { totalMs: 84_700, envSetupMs: 20_000, playwrightMs: 50_000, teardownMs: 14_700, actualWorkers: 4, projects: [] })
  // 没走到 Playwright 的一轮：只剩整轮
  assert.deepEqual(timingsOf({ run }), { totalMs: 84_700, ...nothing })
  // 还没结束、什么都没有：全空，不抛错
  assert.deepEqual(timingsOf({ run: { startedAt: run.startedAt } }), { totalMs: null, ...nothing })
  assert.deepEqual(timingsOf(), { totalMs: null, ...nothing })
  // 报告早于这一轮开始、时长为负、worker 数不是正整数：算不出就是 null，不硬凑
  assert.equal(timingsOf({ run, stats: { startTime: new Date(t0 - 1000).toISOString(), duration: 50_000 } }).envSetupMs, null)
  assert.equal(timingsOf({ run, stats: { startTime: stats.startTime, duration: -1 } }).playwrightMs, null)
  assert.equal(timingsOf({ run, stats, actualWorkers: 0 }).actualWorkers, null)
  assert.equal(timingsOf({ run, stats, actualWorkers: '4' }).actualWorkers, null)
  // 按项目拆：share 是占各项目合计的比例（各项目相加是 100%），起止相对运行段起点（并行项目可重叠）；
  // 缺 stats.startTime（origin 算不出）时占比照算、起止记 null
  const projectTiming = {
    admin: { executed: 5, durationMs: 9_000, firstStart: t0 + 20_000, lastEnd: t0 + 29_000 },
    minigram: { executed: 2, durationMs: 1_000, firstStart: t0 + 22_000, lastEnd: t0 + 26_000 },
  }
  assert.deepEqual(timingsOf({ run, stats, actualWorkers: 4, projectTiming }).projects, [
    { project: 'admin', executed: 5, durationMs: 9_000, share: 0.9, startOffsetMs: 0, endOffsetMs: 9_000 },
    { project: 'minigram', executed: 2, durationMs: 1_000, share: 0.1, startOffsetMs: 2_000, endOffsetMs: 6_000 },
  ])
  assert.deepEqual(timingsOf({ run, projectTiming }).projects.map(p => [p.project, p.share, p.startOffsetMs]), [
    ['admin', 0.9, null],
    ['minigram', 0.1, null],
  ])
  // 全是零耗时：share 记 null，不出现 NaN
  assert.deepEqual(timingsOf({ run, stats, projectTiming: { admin: { executed: 0, durationMs: 0, firstStart: null, lastEnd: null } } }).projects, [
    { project: 'admin', executed: 0, durationMs: 0, share: null, startOffsetMs: null, endOffsetMs: null },
  ])
})

test('结果附录带耗时构成：TS 按报告拆四段并写实际 worker 数；没有报告 / Python 通道只有整轮', () => {
  const base = {
    output: { summary: { passed: 21, failed: 0, skipped: 0, flaky: 0, didNotRun: 0 }, envExitCode: 0 },
    results: { projects: { admin: { passed: 21, failed: 0, skipped: 0, flaky: 0 } }, failures: [], skipped: [] },
    risk: classifyRisk({}),
  }
  const t0 = Date.parse('2026-12-13T13:08:27.752Z')
  const run = { runId: 'r', startedAt: new Date(t0).toISOString(), finishedAt: new Date(t0 + 84_700).toISOString(), args: ['--grep=ROLE-UI', '--project=admin', '--workers=4'] }
  const stats = { startTime: new Date(t0 + 20_000).toISOString(), duration: 50_161.276 }
  const withReport = { ...base.results, stats, actualWorkers: 4 }
  const ts = renderResultsMarkdown({ ...base, run, results: withReport })
  assert.ok(ts.includes('| 耗时构成 | 整轮 1 分 24.7 秒：起环境 20.0 秒 / Playwright 运行段 50.2 秒 / 收尾 14.5 秒 |'), ts.split('\n').find(line => line.includes('耗时构成')))
  assert.ok(ts.includes('| 实际 worker 数 | 4 |'))
  // 报告没有 config.metadata（旧报告器）：worker 数如实写没有，分段照拆
  const noWorkers = renderResultsMarkdown({ ...base, run, results: { ...base.results, stats } })
  assert.ok(noWorkers.includes('| 实际 worker 数 | （报告里没有） |'))
  // 没有可用的 JSON 报告：只有整轮
  const noReport = renderResultsMarkdown({ ...base, run, results: base.results })
  assert.ok(noReport.includes('| 耗时构成 | 整轮 1 分 24.7 秒（没有可用的 JSON 报告，分不出耗时） |'))
  assert.ok(!noReport.includes('实际 worker 数'))
  // 起止时间也不是合法日期：整轮写 —，不抛错
  assert.ok(renderResultsMarkdown({ ...base, run: { runId: 'x', startedAt: 's', args: [] }, results: base.results }).includes('| 耗时构成 | 整轮 —（没有可用的 JSON 报告，分不出耗时） |'))
  // Python 套件不记录分段耗时：带了 stats 也只写整轮
  const py = renderResultsMarkdown({ ...base, run, results: withReport, channel: 'python' })
  assert.ok(py.includes('| 耗时构成 | 整轮 1 分 24.7 秒（Python 套件不记录分段耗时） |'))
  assert.ok(!py.includes('实际 worker 数'))
})

const HOUR = 3_600_000

/** 一个已经退出的子进程的进程号：拿来当「已经不在」的进程 */
const deadPid = () => spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid

/** 在临时目录里搭一轮：日志内容、日志的修改时间、进程号、开始时间都能指定 */
function makeRun({ log = '', pid = process.pid, startedAgoMs = HOUR, logAgeMs = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-orchestrator-test-'))
  const logFile = path.join(dir, 'output.log')
  fs.writeFileSync(logFile, log)
  const at = new Date(Date.now() - logAgeMs)
  fs.utimesSync(logFile, at, at)
  const run = { runId: '20261214-010944', pid, startedAt: new Date(Date.now() - startedAgoMs).toISOString(), logFile }
  return { run, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

test('isRunAlive：进程号被别的进程复用后，不再当成这一轮还在跑', () => {
  // 预检就失败的轮次：日志里没有退出码那一行，只看进程号在不在就会一直「在跑」
  const { run, cleanup } = makeRun({ log: '[env:up] 失败：端口被占用' })
  try {
    const own = () => Date.parse(run.startedAt) - 50
    assert.equal(isRunAlive(run, { bornAt: own }), true)
    // 起始时间有误差：晚 0.5 秒之内仍算这一轮的进程
    assert.equal(isRunAlive(run, { bornAt: () => Date.parse(run.startedAt) + 500 }), true)
    assert.equal(isRunAlive(run, { bornAt: () => Date.parse(run.startedAt) + 60_000 }), false)
    // 查不到创建时间：照旧只看进程号
    assert.equal(isRunAlive(run, { bornAt: () => null }), true)
  } finally {
    cleanup()
  }
})

test('isRunAlive：退出码已打印且日志 2 分钟没动，按已结束处理，不再去问进程的创建时间', () => {
  const { run, cleanup } = makeRun({ log: SAMPLE_LOG, logAgeMs: 120_000 })
  try {
    assert.equal(isRunAlive(run, { bornAt: () => { throw new Error('不应该走到这里') } }), false)
  } finally {
    cleanup()
  }
})

test('isRunAlive：进程已经不在就是结束', () => {
  const { run, cleanup } = makeRun({ pid: deadPid() })
  try {
    assert.equal(isRunAlive(run, { bornAt: () => { throw new Error('不应该走到这里') } }), false)
  } finally {
    cleanup()
  }
})

test('processStartedAt：查得到本进程的创建时间', { skip: process.platform !== 'win32' && '只在 Windows 上验证过' }, () => {
  const bornAt = processStartedAt(process.pid)
  assert.equal(Number.isFinite(bornAt), true)
  assert.ok(bornAt <= Date.now(), '创建时间不该晚于现在')
  assert.ok(Date.now() - bornAt < 60_000, '本进程是这次测试才开始跑的')
})

test('collectStatus / writeReport：JSON 报告落在本轮起止之间才算这一轮的，结束后在轮次目录留副本', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-orchestrator-test-'))
  const paths = {
    e2eDir: dir,
    results: path.join(dir, 'test-results', 'results.json'),
    htmlReport: path.join(dir, 'playwright-report', 'index.html'),
    meta: path.join(dir, '.e2e-runtime', 'meta', 'meta.json'),
    runsDir: path.join(dir, '.e2e-runtime', 'orchestrator'),
  }
  fs.mkdirSync(path.dirname(paths.results), { recursive: true })
  fs.mkdirSync(path.dirname(paths.meta), { recursive: true })
  fs.writeFileSync(paths.results, JSON.stringify(SAMPLE_REPORT))
  fs.writeFileSync(paths.meta, JSON.stringify({ mode: 'project', templates: { admin: '0.0.71' } }))
  // 各文件的时间都相对这一轮的开始算
  const t0 = Date.now() - HOUR
  const setMtime = (file, offsetMs) => {
    const at = new Date(t0 + offsetMs)
    fs.utimesSync(file, at, at)
  }
  const logFile = path.join(dir, 'output.log')
  fs.writeFileSync(logFile, '[env:up] 失败：端口被占用')
  setMtime(logFile, 1000)
  const run = { runId: 'r1', pid: deadPid(), startedAt: new Date(t0).toISOString(), finishedAt: null, args: [], logFile }
  fs.mkdirSync(path.join(paths.runsDir, run.runId), { recursive: true })
  try {
    // 预检就失败的一轮（1 秒退出），test-results/results.json 是之后哪一轮写的
    setMtime(paths.results, 30 * 60_000)
    setMtime(paths.meta, 30 * 60_000)
    const later = await collectStatus(paths, run)
    assert.equal(later.reportAvailable, false)
    assert.deepEqual(later.projects, {})
    const notRun = await writeReport(paths, run, later)
    assert.equal(notRun.risk.level, '—')
    const markdown = fs.readFileSync(notRun.reportFile, 'utf8')
    assert.ok(markdown.includes('这组 0 不表示通过'))
    assert.ok(markdown.includes('| 自动风险分级 | — 未分级 — '))
    assert.ok(!markdown.includes('| admin | 1 | 1 | 2 | 1 |'))
    assert.ok(nextStepOf(later).includes('不要用 --force'))

    // 上一轮留下的旧报告同样不算
    setMtime(paths.results, -10 * 60_000)
    setMtime(paths.meta, -10 * 60_000)
    assert.equal((await collectStatus(paths, run)).reportAvailable, false)

    // 正常跑完的一轮：报告写在起止之间
    fs.writeFileSync(logFile, SAMPLE_LOG)
    setMtime(logFile, 6 * 60_000)
    setMtime(paths.results, 5 * 60_000)
    setMtime(paths.meta, 5 * 60_000)
    const fresh = await collectStatus(paths, run)
    assert.equal(fresh.reportAvailable, true)
    assert.deepEqual(Object.keys(fresh.projects), ['admin', 'admin-config'])
    assert.equal(fresh.meta?.templates?.admin, '0.0.71')
    const ran = await writeReport(paths, run, fresh)
    assert.equal(ran.risk.level, 'P0')
    assert.ok(fs.readFileSync(ran.reportFile, 'utf8').includes('| admin | 1 | 1 | 2 | 1 |'))

    // 这一轮被看到结束时，共享的那份在轮次目录里留了副本
    const runDir = path.join(paths.runsDir, run.runId)
    assert.ok(fs.existsSync(path.join(runDir, 'results.json')) && fs.existsSync(path.join(runDir, 'meta.json')))

    // 之后别的轮次跑过：共享的那份被覆盖，再给这一轮补 report，拿的是副本
    fs.writeFileSync(paths.results, JSON.stringify({ ...SAMPLE_REPORT, suites: [SAMPLE_REPORT.suites[1]] }))
    setMtime(paths.results, 30 * 60_000)
    setMtime(paths.meta, 30 * 60_000)
    fs.mkdirSync(path.dirname(paths.htmlReport), { recursive: true })
    fs.writeFileSync(paths.htmlReport, '<html></html>')
    const archived = await collectStatus(paths, run)
    assert.equal(archived.reportAvailable, true)
    assert.deepEqual(Object.keys(archived.projects), ['admin', 'admin-config'])
    assert.equal(archived.meta?.templates?.admin, '0.0.71')
    // HTML 报告没有副本；共享的那份已经不属于这一轮
    assert.equal(archived.htmlReport, null)
    const again = await writeReport(paths, run, archived)
    assert.ok(fs.readFileSync(again.reportFile, 'utf8').includes('| admin | 1 | 1 | 2 | 1 |'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('collectStatus / writeReport：耗时构成随状态带出——报告落在本轮起止之间才拆得开，附录与 report 的输出是同一份', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-orchestrator-test-'))
  const paths = {
    e2eDir: dir,
    results: path.join(dir, 'test-results', 'results.json'),
    htmlReport: path.join(dir, 'playwright-report', 'index.html'),
    meta: path.join(dir, '.e2e-runtime', 'meta', 'meta.json'),
    runsDir: path.join(dir, '.e2e-runtime', 'orchestrator'),
  }
  fs.mkdirSync(path.dirname(paths.results), { recursive: true })
  fs.mkdirSync(path.dirname(paths.meta), { recursive: true })
  const t0 = Date.now() - HOUR
  const setMtime = (file, offsetMs) => {
    const at = new Date(t0 + offsetMs)
    fs.utimesSync(file, at, at)
  }
  // 本机 12-13 那一轮的形状：起环境 20 秒、Playwright 50 秒、收尾 14.7 秒
  const stats = { startTime: new Date(t0 + 20_000).toISOString(), duration: 50_000 }
  const logFile = path.join(dir, 'output.log')
  const run = { runId: 'r1', pid: deadPid(), startedAt: new Date(t0).toISOString(), finishedAt: null, args: ['--grep=ROLE-UI', '--project=admin', '--workers=4'], logFile }
  fs.mkdirSync(path.join(paths.runsDir, run.runId), { recursive: true })
  try {
    fs.writeFileSync(logFile, SAMPLE_LOG)
    setMtime(logFile, 84_700)
    fs.writeFileSync(paths.results, JSON.stringify({ ...SAMPLE_REPORT, stats, config: { metadata: { actualWorkers: 4 } } }))
    setMtime(paths.results, 80_000)
    fs.writeFileSync(paths.meta, JSON.stringify({ mode: 'project' }))
    setMtime(paths.meta, 80_000)
    const status = await collectStatus(paths, run)
    assert.equal(status.stats.duration, 50_000)
    assert.equal(status.actualWorkers, 4)
    // 按项目的耗时随状态带出（SAMPLE_REPORT 夹具里各结果的 startTime 以 stats.startTime 为原点）
    assert.deepEqual(status.projectTiming, {
      admin: { executed: 5, durationMs: 9_019, firstStart: Date.parse('2026-12-13T12:00:00.000Z'), lastEnd: Date.parse('2026-12-13T12:00:10.000Z') },
      'admin-config': { executed: 0, durationMs: 0, firstStart: null, lastEnd: null },
    })
    const { timings, reportFile } = await writeReport(paths, run, status)
    // 夹具里各结果的 startTime 是固定时刻（2026-12-13T12:00:00Z 起），本测试的运行段起点是 now-HOUR + 20s——
    // 偏移按两者的差如实为负（合成的夹具数据），只对差值断言
    const fixtureOffset = Date.parse('2026-12-13T12:00:00.000Z') - (t0 + 20_000)
    assert.deepEqual(timings, {
      totalMs: 84_700, envSetupMs: 20_000, playwrightMs: 50_000, teardownMs: 14_700, actualWorkers: 4,
      projects: [
        { project: 'admin', executed: 5, durationMs: 9_019, share: 1, startOffsetMs: fixtureOffset, endOffsetMs: fixtureOffset + 10_000 },
        { project: 'admin-config', executed: 0, durationMs: 0, share: 0, startOffsetMs: null, endOffsetMs: null },
      ],
    })
    assert.ok(fs.readFileSync(reportFile, 'utf8').includes('| 耗时构成 | 整轮 1 分 24.7 秒：起环境 20.0 秒 / Playwright 运行段 50.0 秒 / 收尾 14.7 秒 |'))

    // 预检就失败的一轮（1 秒退出；results.json 是之后哪一轮留下的，本轮也没有副本）：拆不出分段，也不抛错
    const earlyRun = { ...run, runId: 'r2', args: [], logFile: path.join(dir, 'output-early.log') }
    fs.mkdirSync(path.join(paths.runsDir, earlyRun.runId), { recursive: true })
    fs.writeFileSync(earlyRun.logFile, '[env:up] 失败：端口被占用')
    setMtime(earlyRun.logFile, 1_000)
    setMtime(paths.results, 30 * 60_000)
    const earlyStatus = await collectStatus(paths, earlyRun)
    assert.equal(earlyStatus.stats, null)
    assert.equal(earlyStatus.actualWorkers, null)
    const early = await writeReport(paths, earlyRun, earlyStatus)
    assert.deepEqual(early.timings, { totalMs: 1_000, envSetupMs: null, playwrightMs: null, teardownMs: null, actualWorkers: null, projects: [] })
    assert.ok(fs.readFileSync(early.reportFile, 'utf8').includes('| 耗时构成 | 整轮 1.0 秒（没有可用的 JSON 报告，分不出耗时） |'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('nextStepOf：三种结论各指各的路', () => {
  assert.ok(nextStepOf({ verdict: 'green' }).includes('cleanup'))
  assert.ok(nextStepOf({ verdict: 'error', reportAvailable: false }).includes('不要用 --force'))
  assert.ok(nextStepOf({ verdict: 'error', reportAvailable: true }).includes('收尾阶段'))
  assert.ok(nextStepOf({ verdict: 'red' }).includes('fix-loop.md'))
  assert.ok(nextStepOf({ verdict: 'amber' }).includes('fix-loop.md'))
})

/** 一条跑过但跳过的用例（status skipped、有一条运行记录），annotations 原样带；file 是落点 */
const skippedCase = (title, file, line, annotations) => ({
  title,
  file,
  ok: true,
  line,
  column: 3,
  tests: [{ projectName: 'admin', status: 'skipped', annotations, results: [{ status: 'skipped', duration: 1, attachments: [] }] }],
})
const BASE_FIXME = '产品缺陷 D15（2026-12-20 实测）：auth/login、auth/refresh 的授权用的是默认策略'
const SERVICE_SKIP = '未带 --with-service：本轮环境没有连入 Service 微服务'
const WECHAT_ONLY_SKIP = '仅微信运行时：uni.login 在 H5 构建期被改写成「不支持」'

test('nextStepOf / onlyAsideSkips：有跳过只因为底座自带的隔离或本轮未纳入的用例时按全绿走，不进修复闭环', () => {
  const base = { ran: true, kind: 'fixme', reason: BASE_FIXME, location: '09-permission-matrix/endpoint-matrix-auth.spec.ts:77' }
  const scoped = { ran: true, kind: 'skip', reason: SERVICE_SKIP, location: '13-api-management/service-report.spec.ts:20' }
  const isolated = { ran: true, kind: 'fixme', reason: '产品缺陷 PD1', location: 'business/order.spec.ts:12' }
  const unexplained = { ran: true, kind: '', reason: '', location: '02/a.spec.ts:49' }
  const notRun = { ran: false, kind: '', reason: '', location: '01/config.spec.ts:3' }
  const summary = { passed: 647, failed: 0, skipped: 19, flaky: 0, didNotRun: 0 }
  const clean = { verdict: 'amber', summary, skipped: [base, scoped] }
  assert.equal(onlyAsideSkips(clean), true)
  const text = nextStepOf(clean)
  assert.ok(text.includes('跳过的 2 条全是1 条底座自带的隔离、1 条本轮未纳入的用例——按本轮范围算全绿，不进修复闭环'), text)
  assert.ok(text.includes('执行 cleanup 收尾') && !text.includes('fix-loop.md'))
  assert.ok(nextStepOf({ verdict: 'amber', summary, skipped: [base, base] }).includes('跳过的 2 条全是2 条底座自带的隔离'))
  assert.ok(nextStepOf({ verdict: 'amber', summary, skipped: [scoped] }).includes('1 条本轮未纳入的用例'))

  // 本项目隔离、没写原因、未执行、偶发，任一个在就不能按全绿走；跳过清单缺失（没有可用的 JSON 报告）也不
  for (const status of [
    { ...clean, skipped: [base, isolated] },
    { ...clean, skipped: [base, unexplained] },
    { ...clean, skipped: [base, notRun] },
    { ...clean, summary: { ...summary, flaky: 1 } },
    { verdict: 'amber', summary, skipped: [] },
    { verdict: 'amber', summary },
    { verdict: 'amber' },
    { ...clean, verdict: 'red' },
    { ...clean, verdict: 'green' },
  ]) {
    assert.equal(onlyAsideSkips(status), false, JSON.stringify(status))
    if (status.verdict === 'amber') assert.ok(nextStepOf(status).includes('fix-loop.md'))
  }
  // H5 下仅微信的用例带原因跳过也是「本轮未纳入」：按全绿走，缺口照记
  const h5 = { verdict: 'amber', summary: { ...summary, skipped: 1 }, skipped: [{ ran: true, kind: 'skip', reason: WECHAT_ONLY_SKIP, location: 'minigram/wechat-login.spec.ts:30' }], meta: { mpRuntime: 'h5' } }
  const h5Text = nextStepOf(h5)
  assert.ok(h5Text.includes('按本轮范围算全绿') && h5Text.includes('未在产品的最终形态上验证小程序界面'))
})

test('writeReport：带框架 fixme 的底座上干净的全量（以 Admin 模板 0.0.80 时代的 9 条底座隔离 + 10 条微服务用例未纳入为例）定 P3，附录第 5 节分三类标注', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-orchestrator-test-'))
  const paths = {
    e2eDir: dir,
    results: path.join(dir, 'test-results', 'results.json'),
    htmlReport: path.join(dir, 'playwright-report', 'index.html'),
    meta: path.join(dir, '.e2e-runtime', 'meta', 'meta.json'),
    runsDir: path.join(dir, '.e2e-runtime', 'orchestrator'),
  }
  fs.mkdirSync(path.dirname(paths.results), { recursive: true })
  fs.mkdirSync(path.dirname(paths.meta), { recursive: true })
  const cases = [
    // 底座自带的隔离（Admin 模板 0.0.80 时代 D15 ~ D21 的回归用例，节选三条；现行 0.0.81 底座没有，这里只拿它测机制）
    skippedCase('PERMMAT-711: [D15] 签名换令牌的接口应只认应用签名', '09-permission-matrix/endpoint-matrix-auth.spec.ts', 77, [{ type: 'fixme', description: BASE_FIXME }]),
    skippedCase('FLOW-MENU-013: 持 sys:* 的操作者把自有按钮的标识改成自己前缀下的新码', '04-menu-management/menu-permission-guard-flows.spec.ts', 115, [{ type: 'fixme', description: '产品缺陷 D18（2026-12-20 实测）' }]),
    skippedCase('MP-TERM-002b: app_id 指向不存在应用的令牌调埋点上报', 'minigram/mp-terminal-isolation.spec.ts', 204, [{ type: 'fixme', description: '产品缺陷 D20（2026-12-20 实测）' }]),
    // 本轮未纳入：没带 --with-service
    skippedCase('FLOW-SVC-001: 微服务三项上报', '13-api-management/service-report.spec.ts', 20, [{ type: 'skip', description: SERVICE_SKIP }]),
    // 本项目自己隔离的一条
    skippedCase('BIZ-ORDER-003: 无权限账号看不到入口、接口 403', 'business/order.spec.ts', 12, [{ type: 'fixme', description: '产品缺陷 PD1（2026-12-21）' }]),
    // 没写原因的跳过
    skippedCase('BIZ-ORDER-005: 跑了但没写原因的跳过', 'business/order.spec.ts', 40, []),
  ]
  // 每个 spec 放在自己的文件套里（suite.file 就是落点，classifySkip 靠它分本项目 / 框架用例）
  const suiteOf = spec => ({ title: spec.file, file: spec.file, column: 0, line: 0, specs: [spec] })
  const report = {
    stats: { startTime: '2026-12-21T12:00:00.000Z', duration: 1_500_000, expected: 647, skipped: 6, unexpected: 0, flaky: 0 },
    suites: cases.map(suiteOf),
  }
  const logFile = path.join(dir, 'output.log')
  const t0 = Date.now() - HOUR
  const setMtime = (file, offsetMs) => {
    const at = new Date(t0 + offsetMs)
    fs.utimesSync(file, at, at)
  }
  try {
    const run = { runId: 'r2', pid: deadPid(), startedAt: new Date(t0).toISOString(), finishedAt: null, args: [], logFile }
    fs.mkdirSync(path.join(paths.runsDir, run.runId), { recursive: true })

    // ① 有本项目的隔离：P2，条数只数它（底座 3 条、未纳入 1 条不计）
    fs.writeFileSync(paths.results, JSON.stringify(report))
    fs.writeFileSync(paths.meta, JSON.stringify({ mode: 'project', templates: { admin: '0.0.80' }, excluded: ['90-env-specific'] }))
    fs.writeFileSync(logFile, ['  6 skipped', '  494 passed', '[test:isolated] Playwright 退出码：0'].join('\r\n'))
    setMtime(logFile, 26 * 60_000)
    setMtime(paths.results, 25 * 60_000)
    setMtime(paths.meta, 25 * 60_000)
    const withOwn = await collectStatus(paths, run)
    const own = await writeReport(paths, run, withOwn)
    assert.equal(own.risk.level, 'P1', '没写原因的跳过压过一切')
    let markdown = fs.readFileSync(own.reportFile, 'utf8')
    assert.ok(markdown.includes('| 【底座自带的隔离】产品缺陷 D15（2026-12-20 实测）：auth/login、auth/refresh 的授权用的是默认策略 |'))
    assert.ok(markdown.includes('| 【本轮未纳入】未带 --with-service：本轮环境没有连入 Service 微服务 |'))
    assert.ok(markdown.includes('| 产品缺陷 PD1（2026-12-21） |'), '本项目隔离不带标签')
    assert.ok(markdown.includes('底座自带的隔离 3 条：框架已登记的已知缺陷'))
    assert.ok(markdown.includes('本轮未纳入 1 条：没带 `--with-service` 时只在微服务里才成立的用例'))

    // ①b 去掉没写原因的那条：P2，条数只数本项目隔离的 1 条（底座 3 条、未纳入 1 条不计）；nextStep 仍指修复闭环的口径
    report.suites = cases.slice(0, 5).map(suiteOf)
    fs.writeFileSync(paths.results, JSON.stringify(report))
    fs.writeFileSync(logFile, ['  5 skipped', '  495 passed', '[test:isolated] Playwright 退出码：0'].join('\r\n'))
    setMtime(logFile, 27 * 60_000)
    setMtime(paths.results, 26 * 60_000)
    setMtime(paths.meta, 26 * 60_000)
    const isolatedStatus = await collectStatus(paths, run)
    const isolated = await writeReport(paths, run, isolatedStatus)
    assert.equal(isolated.risk.level, 'P2')
    assert.equal(isolated.risk.reason, '有 1 条用例处于隔离，对应的产品缺陷待修')
    assert.ok(nextStepOf(isolatedStatus).includes('fix-loop.md'))

    // ② 没有本项目的隔离、没有没写原因的跳过：P3（底座自带的与未纳入的只在理由里交代）
    report.suites = cases.slice(0, 4).map(suiteOf)
    fs.writeFileSync(paths.results, JSON.stringify(report))
    fs.writeFileSync(logFile, ['  4 skipped', '[test:isolated] Playwright 退出码：0'].join('\r\n'))
    setMtime(logFile, 26 * 60_000)
    setMtime(paths.results, 25 * 60_000)
    const cleanStatus = await collectStatus(paths, run)
    assert.equal(cleanStatus.verdict, 'amber')
    const clean = await writeReport(paths, run, cleanStatus)
    assert.equal(clean.risk.level, 'P3')
    assert.equal(clean.risk.reason, '全部按预期通过；另有3 条底座自带的隔离（框架已登记的缺陷，见附录第 5 节）、1 条本轮未纳入的用例（专用档 / 运行时分支），不计入分级')
    markdown = fs.readFileSync(clean.reportFile, 'utf8')
    assert.ok(markdown.includes('| 自动风险分级 | P3 低 — 全部按预期通过；另有3 条底座自带的隔离（框架已登记的缺陷，见附录第 5 节）、1 条本轮未纳入的用例（专用档 / 运行时分支），不计入分级 |'))
    assert.ok(!markdown.includes('| 产品缺陷 PD1'))
    assert.ok(nextStepOf(cleanStatus).includes('按本轮范围算全绿，不进修复闭环'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('nextStepOf：运行时是 h5 时四种结论都提醒写明运行时并记缺口；wechat 与老底座不加', () => {
  const gap = '未在产品的最终形态上验证小程序界面'
  for (const status of [
    { verdict: 'green' },
    { verdict: 'red' },
    { verdict: 'amber' },
    { verdict: 'error', reportAvailable: true },
    { verdict: 'error', reportAvailable: false },
  ]) {
    assert.ok(nextStepOf({ ...status, meta: { mpRuntime: 'h5' } }).includes(gap), status.verdict)
    assert.ok(!nextStepOf({ ...status, meta: { mpRuntime: 'wechat' } }).includes(gap))
    assert.ok(!nextStepOf(status).includes(gap))
  }
  // 后缀接在句末，原文案仍在
  assert.ok(nextStepOf({ verdict: 'green', meta: { mpRuntime: 'h5' } }).includes('执行 cleanup 收尾'))
  assert.ok(nextStepOf({ verdict: 'red', meta: { mpRuntime: 'h5' } }).includes('fix-loop.md'))
  assert.ok(nextStepOf({ verdict: 'error', reportAvailable: true, meta: { mpRuntime: 'h5' } }).includes('收尾阶段'))
  assert.ok(nextStepOf({ verdict: 'error', reportAvailable: false, meta: { mpRuntime: 'h5' } }).includes('不要用 --force'))
})

test('parseArgs：子命令、选项与透传', () => {
  const options = parseArgs(['start', 'D:/proj', '--grep', 'PERM-DYN', '--grep=FLOW-X', '--project', 'admin', '--workers=4', '--with-service', '--', '--trace', 'on'])
  assert.equal(options.command, 'start')
  assert.equal(options.projectRoot, 'D:/proj')
  assert.deepEqual(options.grep, ['PERM-DYN', 'FLOW-X'])
  assert.deepEqual(options.project, ['admin'])
  assert.equal(options.workers, 4)
  assert.equal(options.withService, true)
  assert.deepEqual(options.passthrough, ['--trace', 'on'])
  assert.deepEqual(buildBaseArgs(options), ['--grep=PERM-DYN|FLOW-X', '--project=admin', '--workers=4', '--with-service', '--trace', 'on'])
  assert.deepEqual(buildBaseArgs(parseArgs(['start', 'D:/proj'])), [])
  assert.equal(parseArgs(['wait', 'D:/proj', '--timeout', '540']).timeoutSec, 540)
})

test('parseArgs：用法错误都说清楚怎么办', () => {
  const bad = args => assert.throws(() => parseArgs(args), error => error.code !== 'ERR_ASSERTION' && typeof error.message === 'string')
  bad([])
  bad(['run', 'D:/proj'])
  bad(['start'])
  bad(['start', 'D:/proj', '--grep'])
  bad(['start', 'D:/proj', '--workers', 'abc'])
  bad(['start', 'D:/proj', 'D:/other'])
  bad(['start', 'D:/proj', '--unknown'])
  // -- 之后的任何参数都透传，不报错
  assert.deepEqual(parseArgs(['start', 'D:/proj', '--', '--unknown']).passthrough, ['--unknown'])
})

test('parseArgs：后台轮次拒绝要人盯着的调试参数', () => {
  for (const flag of ['--debug', '--ui']) {
    assert.throws(
      () => parseArgs(['start', 'D:/proj', '--', flag]),
      error => error.message.includes('后台轮次不能带') && error.message.includes('--trace on'),
      flag,
    )
  }
})

// ---- nestedFrontendDir：嵌套布局的前端回退（底座 0.0.72 起契约同款）----
// 项目根指 Admin 解决方案根（backend/{名称}.Admin/），前端在它上两级的 frontend/{web,minigram}

test('nestedFrontendDir：上两级 frontend/<名> 存在且声明依赖时返回该目录', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-nested-'))
  try {
    const root = path.join(tmp, 'backend', 'Demo.Admin')
    fs.mkdirSync(path.join(tmp, 'frontend', 'web'), { recursive: true })
    fs.writeFileSync(
      path.join(tmp, 'frontend', 'web', 'package.json'),
      JSON.stringify({ dependencies: { 'element-plus': '^2.13.0' } }),
    )
    assert.equal(nestedFrontendDir(root, 'web', 'element-plus'), path.join(tmp, 'frontend', 'web'))
    // 没声明的依赖不采用
    assert.equal(nestedFrontendDir(root, 'minigram', '@dcloudio/uni-app'), null)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('nestedFrontendDir：目录不存在或换成了普通文件时返回 null', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-nested-'))
  try {
    const root = path.join(tmp, 'backend', 'Demo.Admin')
    // frontend/ 整个不存在
    assert.equal(nestedFrontendDir(root, 'web', 'element-plus'), null)
    // frontend/web 是个普通文件不是目录
    fs.mkdirSync(path.join(tmp, 'frontend'), { recursive: true })
    fs.writeFileSync(path.join(tmp, 'frontend', 'web'), 'not a dir')
    assert.equal(nestedFrontendDir(root, 'web', 'element-plus'), null)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

// ---- describeDockerProblem：Docker 不可用时的三态文案 ----

test('describeDockerProblem：spawn ENOENT 报「没有安装」并给出两条路', () => {
  const problem = describeDockerProblem({ ok: false, stdout: '', stderr: 'spawn docker ENOENT' })
  assert.equal(problem.state, 'not-installed')
  assert.ok(problem.message.includes('没有安装 Docker'))
  assert.ok(problem.message.includes('Docker Desktop'))
  assert.ok(problem.message.includes('env external'))
})

test('describeDockerProblem：命令在但非零退出报「守护进程没有响应」', () => {
  const problem = describeDockerProblem({ ok: false, code: 1, stdout: '', stderr: 'error during connect: docker daemon is not running' })
  assert.equal(problem.state, 'daemon-down')
  assert.ok(problem.message.includes('已安装但守护进程没有响应'))
  assert.ok(problem.message.includes('启动 Docker Desktop'))
})

test('describeDockerProblem：探测超时单独成态', () => {
  const problem = describeDockerProblem({ ok: false, stdout: '', stderr: '超过 15000 毫秒没有返回' })
  assert.equal(problem.state, 'timeout')
  assert.ok(problem.message.includes('超时'))
  assert.ok(problem.message.includes('重跑 detect'))
})

test('describeDockerProblem：正常、外部模式跳过、空输入都返回 null', () => {
  assert.equal(describeDockerProblem({ ok: true, stdout: '27.x' }), null)
  assert.equal(describeDockerProblem({ ok: false, skipped: true }), null)
  assert.equal(describeDockerProblem(null), null)
})

// ---- externalModeProblem：外部模式配置的完整性（detect 提前拦）----

test('externalModeProblem：只给一组 HOST 时报缺的那组会落回默认地址', () => {
  const onlyRedis = externalModeProblem({ E2E_REDIS_HOST: '10.0.0.8' })
  assert.equal(onlyRedis.length, 1)
  assert.ok(onlyRedis[0].includes('E2E_PG_HOST'))
  assert.ok(onlyRedis[0].includes('127.0.0.1:55432'))
  const onlyPg = externalModeProblem({ E2E_PG_HOST: '10.0.0.8' })
  assert.equal(onlyPg.length, 1)
  assert.ok(onlyPg[0].includes('E2E_REDIS_HOST'))
  assert.ok(onlyPg[0].includes('127.0.0.1:56379'))
})

test('externalModeProblem：库名防呆、Redis 库号范围、端口范围', () => {
  const problems = externalModeProblem({
    E2E_PG_HOST: '10.0.0.8',
    E2E_REDIS_HOST: '10.0.0.8',
    E2E_PG_DB: 'prod',
    E2E_REDIS_DB: '16',
    E2E_PG_PORT: 'abc',
    E2E_WEB_PORT: '70000',
  })
  assert.equal(problems.length, 4)
  assert.ok(problems.some(text => text.includes('thirdnet_e2e')))
  assert.ok(problems.some(text => text.includes('E2E_REDIS_DB') && text.includes('0–15')))
  assert.ok(problems.some(text => text.includes('E2E_PG_PORT') && text.includes('1–65535')))
  assert.ok(problems.some(text => text.includes('E2E_WEB_PORT') && text.includes('1–65535')))
})

test('externalModeProblem：没配外部模式或配置完整时返回空数组', () => {
  assert.deepEqual(externalModeProblem({}), [])
  assert.deepEqual(externalModeProblem({ E2E_PG_HOST: '10.0.0.8', E2E_REDIS_HOST: '10.0.0.8', E2E_PG_DB: 'thirdnet_e2e' }), [])
})

test('externalModeProblem：接受受控的项目测试库名，拒绝其它库名', () => {
  assert.deepEqual(externalModeProblem({ E2E_PG_HOST: 'h', E2E_REDIS_HOST: 'h', E2E_PG_DB: 'thirdnet_e2e_tokenhub_ab12cd_01' }), [])
  assert.deepEqual(externalModeProblem({ E2E_PG_HOST: 'h', E2E_REDIS_HOST: 'h', E2E_PG_DB: 'thirdnet_e2e' }), [])
  assert.equal(externalModeProblem({ E2E_PG_HOST: 'h', E2E_REDIS_HOST: 'h', E2E_PG_DB: 'web_test' }).length, 1)
  assert.equal(externalModeProblem({ E2E_PG_HOST: 'h', E2E_REDIS_HOST: 'h', E2E_PG_DB: 'thirdnet_e2e__x' }).length, 1)
})

test('buildExternalValues：--pg-db 接受受控后缀，拒绝非法库名', () => {
  const ok = buildExternalValues({ pgHost: 'h', redisHost: 'h', pgDb: 'thirdnet_e2e_tokenhub_ab12cd_01' })
  assert.equal(ok.values.E2E_PG_DB, 'thirdnet_e2e_tokenhub_ab12cd_01')
  assert.throws(() => buildExternalValues({ pgHost: 'h', redisHost: 'h', pgDb: 'web_test' }), /thirdnet_e2e/)
})

test('resolvePorts：隔离槽位含全部槽位端口（桩/Service/自动化），无槽位行为不变', () => {
  const names = ports => ports.map(item => `${item.name}:${item.port}`)
  assert.deepEqual(names(resolvePorts({}, { slot: 1 })), [
    '后端:5110', '管理后台:3110', '小程序 H5:5283', '微信接口桩:5118', 'Service:5111', '微信自动化:9430',
  ])
  assert.deepEqual(names(resolvePorts({}, { slot: 1, withMinigram: false })), [
    '后端:5110', '管理后台:3110', '微信接口桩:5118', 'Service:5111',
  ])
  // 用户显式覆盖的端口以覆盖值为准（与底座实际绑定的端口一致）
  assert.deepEqual(names(resolvePorts({ E2E_BACKEND_PORT: '6100' }, { slot: 2 })), [
    '后端:6100', '管理后台:3120', '小程序 H5:5293', '微信接口桩:5128', 'Service:5121', '微信自动化:9440',
  ])
  assert.deepEqual(names(resolvePorts({})), ['后端:5100', '管理后台:3100', '小程序 H5:5273', 'PostgreSQL:55432', 'Redis:56379'])
})

// ---- detect：底座能力标记与隔离身份（多项目并行） ----

/** 临时目录里搭一份「支持隔离」的最小 TS 底座：入口脚本 + 能力清单 */
function makeIsolationCapableBase() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-detect-iso-'))
  const e2e = path.join(root, 'e2e')
  fs.mkdirSync(path.join(e2e, 'env'), { recursive: true })
  fs.writeFileSync(path.join(e2e, 'env', 'e2e-env.mjs'), 'process.exit(1)\n')
  fs.writeFileSync(path.join(e2e, 'env', 'base-capabilities.json'),
    JSON.stringify({ baseCapabilitiesVersion: 1, isolatedEnv: true, scopedTestDatabase: true }))
  fs.writeFileSync(path.join(e2e, 'package.json'), JSON.stringify({
    name: 'e2e',
    version: '0.0.0',
    scripts: {
      'test:isolated': 'node env/e2e-env.mjs run-isolated',
      'env:down': 'node env/e2e-env.mjs down',
      'mp:doctor': 'node env/e2e-env.mjs mp-doctor',
      deploy: 'node env/e2e-env.mjs deploy',
    },
  }))
  return { root, e2e, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) }
}

test('detectProject：读取能力标记与隔离槽位身份，有效配置走外部模式并按槽位端口查残留', async () => {
  const base = makeIsolationCapableBase()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-detect-state-'))
  try {
    const identity = (await ensureIdentity({ suiteDir: base.e2e, dir: state, isPortBusy: async () => false })).identity
    fs.mkdirSync(path.join(base.e2e, '.e2e-runtime'), { recursive: true })
    fs.writeFileSync(path.join(base.e2e, '.e2e-runtime', 'e2e.isolated.env'), renderIsolatedEnv(identity))
    const detected = await detectProject(base.root, {
      stateDir: state,
      sharedInfraStatus: async () => ({ state: 'absent', ready: false, detail: '' }),
    })
    assert.equal(detected.channel, 'ts')
    assert.equal(detected.isolation.supported, true)
    assert.equal(detected.isolation.enabled, true)
    assert.equal(detected.isolation.slot, 1)
    assert.equal(detected.isolation.dbName, identity.dbName)
    assert.equal(detected.isolation.redisPrefix, identity.redisPrefix)
    assert.equal(detected.env.mode, 'external')
    assert.equal(detected.env.sharedInfra, true)
    // 隔离文件给出的数据层配置是完整的一组：不触发外部模式的缺项 / 防呆拦截
    // （夹具没有后端与前端，布局类 blocking 是另一回事，这里不看）
    assert.deepEqual(detected.blocking.filter(text => /E2E_(PG|REDIS)|thirdnet_e2e|外部模式/.test(text)), [])
    assert.deepEqual(detected.env.ports.map(item => item.port), [5110, 3110, 5118, 5111])
    assert.deepEqual(detected.sharedInfra, { state: 'absent', ready: false, detail: '' })
    assert.ok(detected.notes.some(note => note.includes('共享测试基础设施') && note.includes(identity.dbName)), JSON.stringify(detected.notes))
    // 隔离文件里只定应用端口与数据层连接；e2e.local.env 的同名键优先
    fs.writeFileSync(path.join(base.e2e, '.e2e-runtime', 'e2e.local.env'), 'E2E_WEB_PORT=3200\n')
    const overridden = await detectProject(base.root, { stateDir: state, sharedInfraStatus: async () => ({ state: 'running', ready: true, detail: '' }) })
    assert.equal(overridden.env.ports.find(item => item.name === '管理后台').port, 3200)
    assert.equal(overridden.env.sharedInfra, true)
  } finally {
    base.cleanup()
    fs.rmSync(state, { recursive: true, force: true })
  }
})

test('detectProject：老底座（没有能力标记）不启用隔离；手工外部模式不探测共享基础设施', async () => {
  const old = makeTsBase({ stubDoctor: null })
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-detect-old-'))
  try {
    // 带小程序前端的老底座：端口仍是底座默认值（含小程序 H5），不进隔离
    addMinigramFrontend(old.root)
    const detected = await detectProject(old.root, { stateDir: state, sharedInfraStatus: async () => { throw new Error('老底座不该探测共享基础设施') } })
    assert.equal(detected.isolation.supported, false)
    assert.equal(detected.isolation.enabled, false)
    assert.equal(detected.isolation.slot, null)
    assert.equal(detected.env.sharedInfra, false)
    assert.equal(detected.env.mode, 'docker')
    assert.deepEqual(detected.env.ports.map(item => item.port), [5100, 3100, 5273, 55432, 56379])
    assert.equal(detected.sharedInfra, null)
    assert.ok(detected.notes.some(note => note.includes('多项目') && note.includes('tool-upgrade')), JSON.stringify(detected.notes))
  } finally {
    old.cleanup()
    fs.rmSync(state, { recursive: true, force: true })
  }
  const manual = makeIsolationCapableBase()
  const manualState = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-detect-manual-'))
  try {
    fs.mkdirSync(path.join(manual.e2e, '.e2e-runtime'), { recursive: true })
    fs.writeFileSync(path.join(manual.e2e, '.e2e-runtime', 'e2e.local.env'), 'E2E_PG_HOST=10.0.0.9\nE2E_REDIS_HOST=10.0.0.8\n')
    const detected = await detectProject(manual.root, { stateDir: manualState, sharedInfraStatus: async () => ({ state: 'running', ready: true, detail: '' }) })
    assert.equal(detected.isolation.supported, true)
    assert.equal(detected.isolation.manualExternal, true)
    assert.equal(detected.isolation.enabled, false)
    assert.equal(detected.env.sharedInfra, false)
    assert.equal(detected.sharedInfra.state, 'skipped')
  } finally {
    manual.cleanup()
    fs.rmSync(manualState, { recursive: true, force: true })
  }
})

// ---- overlayProcessEnv：进程环境里的 E2E_* 覆盖本地文件 ----

test('overlayProcessEnv：进程环境覆盖文件值，空字符串不算设置', () => {
  const merged = overlayProcessEnv(
    { E2E_PG_HOST: 'from-file', E2E_PG_PORT: '55432' },
    { E2E_PG_HOST: 'from-env', E2E_REDIS_HOST: '', OTHER_KEY: 'x' },
  )
  assert.equal(merged.E2E_PG_HOST, 'from-env')
  assert.equal(merged.E2E_REDIS_HOST, undefined)
  assert.equal(merged.E2E_PG_PORT, '55432')
  assert.equal(merged.OTHER_KEY, undefined)
})

// ---- renderLocalEnv / mergeLocalEnvLines：e2e.local.env 的生成与合并 ----

test('renderLocalEnv：注释头 + 固定顺序的键，没给的键不写', () => {
  const content = renderLocalEnv(
    { E2E_REDIS_HOST: '10.0.0.8', E2E_PG_HOST: '10.0.0.9', E2E_PG_PASSWORD: 'p@ss' },
    { now: new Date('2026-12-14T10:30:00') },
  )
  const lines = content.split('\n')
  assert.ok(lines[0].includes('flow-test 的编排器'))
  assert.ok(content.includes('写入时间：2026-12-14 10:30:00'))
  assert.ok(content.includes('thirdnet_e2e'))
  const keys = lines.filter(line => /^[A-Z0-9_]+=/.test(line)).map(line => line.split('=')[0])
  assert.deepEqual(keys, ['E2E_PG_HOST', 'E2E_PG_PASSWORD', 'E2E_REDIS_HOST'])
  assert.ok(content.includes('E2E_PG_PASSWORD=p@ss'))
})

test('mergeLocalEnvLines：替换给定键、保留注释与其它键、新键追加', () => {
  const merged = mergeLocalEnvLines(
    ['# 注释', 'E2E_PG_HOST=old', 'E2E_BACKEND_PORT=5100', '', 'E2E_PG_USER=olduser'],
    { E2E_PG_HOST: 'new', E2E_REDIS_HOST: '10.0.0.8' },
  )
  assert.deepEqual(merged, ['# 注释', 'E2E_PG_HOST=new', 'E2E_BACKEND_PORT=5100', '', 'E2E_PG_USER=olduser', 'E2E_REDIS_HOST=10.0.0.8'])
})

// ---- buildExternalValues：env external 的值校验 ----

test('buildExternalValues：缺任一 HOST 直接报错并点名两个必填项', () => {
  assert.throws(() => buildExternalValues({ pgHost: '10.0.0.9' }), error => {
    assert.ok(error.message.includes('--redis-host'))
    return true
  })
  assert.throws(() => buildExternalValues({}), error => {
    assert.ok(error.message.includes('--pg-host'))
    assert.ok(error.message.includes('--redis-host'))
    return true
  })
})

test('buildExternalValues：换行、首尾空白、首尾引号都拒绝', () => {
  const base = { pgHost: '10.0.0.9', redisHost: '10.0.0.8' }
  assert.throws(() => buildExternalValues({ ...base, pgPassword: 'a\nb' }), /换行/)
  assert.throws(() => buildExternalValues({ ...base, pgPassword: ' abc ' }), /空白/)
  assert.throws(() => buildExternalValues({ ...base, pgPassword: '"abc"' }), /引号/)
  assert.throws(() => buildExternalValues({ ...base, redisPassword: "'abc'" }), /引号/)
})

test('buildExternalValues：端口与库号范围、默认值、密码打码', () => {
  const base = { pgHost: '10.0.0.9', redisHost: '10.0.0.8' }
  assert.throws(() => buildExternalValues({ ...base, pgPort: '70000' }), /1–65535|0–65535|整数/)
  assert.throws(() => buildExternalValues({ ...base, redisDb: '16' }), /0–15/)
  // 端口下界与 detect 的 externalModeProblem 同线（1 起，0 放行会被 detect 阻断）；库名红线写入前就拦
  assert.throws(() => buildExternalValues({ ...base, pgPort: '0' }), /1–65535/)
  assert.throws(() => buildExternalValues({ ...base, pgDb: 'other_db' }), /thirdnet_e2e/)
  const good = buildExternalValues({ ...base, pgPassword: 'ab', redisPassword: 'secret-password' })
  assert.equal(good.values.E2E_PG_DB, 'thirdnet_e2e')
  assert.equal(good.values.E2E_REDIS_DB, '0')
  assert.equal(good.masked.E2E_PG_PASSWORD, '***')
  assert.equal(good.masked.E2E_REDIS_PASSWORD, 'se***rd')
})

// ---- Python 通道：输出解析、结果归集、compose / 解释器探测、选项校验 ----

test('parsePythonRunOutput：取 [run_all] 退出码行；没有就 null', () => {
  assert.equal(parsePythonRunOutput('输出里有一堆东西\n[run_all] 退出码：0\n').exitCode, 0)
  assert.equal(parsePythonRunOutput('\u001b[2m[run_all] 退出码：1\u001b[22m').exitCode, 1)
  assert.equal(parsePythonRunOutput('Traceback，没有任何标记行').exitCode, null)
})

test('summarizePythonResults：按阶段归集，at 取 traceback 末帧，没跑到按模块计', () => {
  const findings = {
    results: [
      { id: 'TC-01', name: '引导通过', status: 'pass', error: '', duration: 1, stage_idx: 1, stage_name: '基础', module: 'tests.test_00_bootstrap' },
      { id: 'TC-02', name: '用例失败', status: 'fail', duration: 2, stage_idx: 2, stage_name: '业务', module: 'tests.test_s2_a',
        error: 'AssertionError: 不通过\nTraceback (most recent call last):\n  File "D:/proj/testing/lib/harness.py", line 10, in run\n  File "D:/proj/testing/tests/test_s2_a.py", line 42, in run\n',
        artifacts: ['screenshot: artifacts/screenshots/fail_TC-02.png'] },
    ],
  }
  const plan = { stages: [
    { stage_idx: 1, stage_name: '基础', modules: ['tests.test_00_bootstrap'] },
    { stage_idx: 2, stage_name: '业务', modules: ['tests.test_s2_a', 'tests.test_s2_b_never'] },
  ] }
  const out = summarizePythonResults(findings, plan, { rootDir: 'D:/proj/testing' })
  assert.equal(out.total, 2)
  assert.deepEqual(out.projects['基础'], { passed: 1, failed: 0, skipped: 0, flaky: 0 })
  assert.deepEqual(out.projects['业务'], { passed: 0, failed: 1, skipped: 0, flaky: 0 })
  assert.equal(out.failures.length, 1)
  // rootDir（套件目录）内的 traceback 帧转成相对路径——与 TS 通道的报告口径一致
  assert.equal(out.failures[0].at, 'tests/test_s2_a.py:42')
  assert.equal(out.failures[0].error, 'AssertionError: 不通过')
  assert.ok(out.failures[0].artifacts[0].includes('fail_TC-02.png'))
  assert.deepEqual(out.notRunModules, ['业务 tests.test_s2_b_never'])
})

test('summarizePythonResults：缺 module 字段算不出未执行；输入不对返回空结构不抛错', () => {
  const oldSkeleton = summarizePythonResults({ results: [{ id: 'TC-01', name: 'x', status: 'pass', stage_name: 's' }] }, { stages: [{ stage_name: 's', modules: ['m1'] }] })
  assert.equal(oldSkeleton.moduleKnown, false)
  assert.deepEqual(oldSkeleton.notRunModules, [])
  const empty = summarizePythonResults(null, null)
  assert.equal(empty.total, 0)
  assert.deepEqual(empty.projects, {})
  assert.deepEqual(empty.failures, [])
  assert.deepEqual(empty.notRunModules, [])
})

test('classifyRisk：退出码不是 0/1 → 未分级（两通道同判），正常分级不受影响', () => {
  const risk = classifyRisk({ abnormalExit: true })
  assert.equal(risk.level, '—')
  assert.ok(risk.reason.includes('退出码'))
  assert.equal(classifyRisk({ failures: 2 }).level, 'P0')
  assert.equal(classifyRisk({}).level, 'P3')
})

test('findComposeFile：compose.yaml 优先于 docker-compose.yml；没有返回 null', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-compose-'))
  try {
    assert.equal(findComposeFile(tmp), null)
    fs.writeFileSync(path.join(tmp, 'docker-compose.yml'), 'services: {}')
    assert.equal(findComposeFile(tmp), path.join(tmp, 'docker-compose.yml'))
    fs.writeFileSync(path.join(tmp, 'compose.yaml'), 'services: {}')
    assert.equal(findComposeFile(tmp), path.join(tmp, 'compose.yaml'))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('resolvePythonInterpreter：--python 指定优先，否则按 .venv → python → python3 → py -3，全失败 null', async () => {
  const suite = path.join(os.tmpdir(), 'orch-interp-not-exist')
  const fakeRun = async (command, args) => (command === 'python' && args[0] === '--version' ? { ok: true, stdout: 'Python 3.13.14' } : { ok: false, stdout: '', stderr: 'nope' })
  const interp = await resolvePythonInterpreter(suite, '', fakeRun)
  assert.equal(interp.command, 'python')
  assert.ok(interp.version.includes('3.13'))
  const custom = await resolvePythonInterpreter(suite, 'D:/py/python.exe', async command => (command === 'D:/py/python.exe' ? { ok: true, stdout: 'Python 3.12.0' } : { ok: false, stdout: '' }))
  assert.equal(custom.command, 'D:/py/python.exe')
  assert.equal(await resolvePythonInterpreter(suite, '', async () => ({ ok: false, stdout: '' })), null)
})

test('validateOptionsForChannel：两边的子集选项互不认，契约缺失时拒绝 --stage / --only', () => {
  assert.throws(() => validateOptionsForChannel('ts', { stage: 2 }), /Python 通道/)
  assert.throws(() => validateOptionsForChannel('ts', { compose: true }), /Python 通道/)
  assert.throws(() => validateOptionsForChannel('python', { grep: ['x'] }), /TS 底座/)
  assert.throws(() => validateOptionsForChannel('python', { withService: true }), /TS 底座/)
  assert.throws(() => validateOptionsForChannel('none', {}), /通道/)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-contract-'))
  try {
    const testing = path.join(tmp, 'testing')
    fs.mkdirSync(testing, { recursive: true })
    const badRunAll = path.join(testing, 'run_all.py')
    fs.writeFileSync(badRunAll, 'print("旧骨架的运行器")\n')
    assert.throws(() => validateOptionsForChannel('python', { stage: 2, projectRoot: tmp }), /E2E_START/)
    assert.throws(() => validateOptionsForChannel('python', { only: 'tests.x', projectRoot: tmp }), /E2E_ONLY/)
    fs.writeFileSync(badRunAll, 'os.getenv("E2E_START")\nos.getenv("E2E_ONLY")\n')
    validateOptionsForChannel('python', { stage: 2, only: 'tests.x', projectRoot: tmp })
    validateOptionsForChannel('python', { projectRoot: tmp })
    validateOptionsForChannel('ts', {})
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('Python 通道 collectStatus / writeReport：findings/plan 落在本轮起止之间才算这一轮的，异常退出不分级', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-python-run-'))
  try {
    const suiteDir = path.join(dir, 'testing')
    const reportsDir = path.join(suiteDir, 'reports')
    const runDir = path.join(suiteDir, '.e2e-runtime', 'orchestrator', '20261214-030000')
    fs.mkdirSync(reportsDir, { recursive: true })
    fs.mkdirSync(runDir, { recursive: true })
    const startedAt = new Date(Date.now() - 60_000).toISOString()
    const findings = {
      results: [
        { id: 'TC-01', name: '引导通过', status: 'pass', error: '', duration: 1, stage_idx: 1, stage_name: '基础', module: 'tests.test_00_bootstrap' },
        { id: 'TC-02', name: '用例失败', status: 'fail', duration: 2, stage_idx: 2, stage_name: '业务', module: 'tests.test_s2_a',
          error: 'AssertionError: 不通过\n  File "D:/proj/testing/tests/test_s2_a.py", line 42, in run\n', artifacts: ['screenshot: artifacts/screenshots/fail_TC-02.png'] },
      ],
      findings: [],
      state: {},
    }
    const plan = { stages: [
      { stage_idx: 1, stage_name: '基础', modules: ['tests.test_00_bootstrap'] },
      { stage_idx: 2, stage_name: '业务', modules: ['tests.test_s2_a', 'tests.test_s2_b_never'] },
    ] }
    fs.writeFileSync(path.join(reportsDir, 'findings.json'), JSON.stringify(findings))
    fs.writeFileSync(path.join(reportsDir, 'plan.json'), JSON.stringify(plan))
    const logFile = path.join(runDir, 'output.log')
    fs.writeFileSync(logFile, '===== [TC-01] 引导通过 =====\n[run_all] 退出码：0\n')
    const at = new Date()
    fs.utimesSync(logFile, at, at)
    const run = {
      runId: '20261214-030000',
      pid: 999_999_999,   // 不存在的进程号 → 已结束
      startedAt,
      finishedAt: null,
      channel: 'python',
      interpreter: 'python',
      compose: { file: 'D:/proj/compose.yaml', startedByRun: true, startedServices: ['db', 'redis'] },
      args: ['--stage 2'],
      logFile,
    }
    const paths = e2ePaths(suiteDir)
    const status = await collectStatus(paths, run)
    assert.equal(status.channel, 'python')
    assert.equal(status.state, 'finished')
    assert.equal(status.verdict, 'red')
    assert.equal(status.envExitCode, 0)
    assert.equal(status.summary.passed, 1)
    assert.equal(status.summary.failed, 1)
    assert.equal(status.summary.didNotRun, 1)
    assert.deepEqual(status.notRunModules, ['业务 tests.test_s2_b_never'])
    assert.equal(status.failures[0].at, 'D:/proj/testing/tests/test_s2_a.py:42')
    // findings / plan 落在本轮起止之间 → 轮次目录留了副本
    assert.ok(fs.existsSync(path.join(runDir, 'findings.json')))
    assert.ok(fs.existsSync(path.join(runDir, 'plan.json')))
    const { reportFile, risk } = await writeReport(paths, run, status)
    assert.equal(risk.level, 'P0')
    const md = fs.readFileSync(reportFile, 'utf8')
    assert.ok(md.includes('## 3 按阶段'))
    assert.ok(md.includes('| 解释器 | python |'))
    assert.ok(md.includes('本轮起了 db、redis'))
    assert.ok(md.includes('声明了但没有任何结果（按模块计）'))
    // Python 通道不该出现 TS 的 Playwright JSON 说法（未执行已按模块逐条列出）
    assert.ok(!md.includes('Playwright 汇总为 did not run'))
    // 异常退出：退出码 2 + 带着一份结果 → 结论 error 且不分级（不能读成通过）
    fs.writeFileSync(logFile, 'Traceback...\n[run_all] 退出码：2\n')
    fs.utimesSync(logFile, at, at)
    const statusBad = await collectStatus(paths, run)
    assert.equal(statusBad.envExitCode, 2)
    assert.equal(statusBad.verdict, 'error')
    const { risk: riskBad } = await writeReport(paths, run, statusBad)
    assert.equal(riskBad.level, '—')
    assert.ok(riskBad.reason.includes('退出码'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// ---- 微信运行时：describeMpRuntime 与 detect 的底座能力判定 ----

const MP_DOCTOR_STUB = {
  devtools: { state: 'not-installed', cliPath: null, detail: '测试桩：没装', hint: '测试桩：去下载页安装', downloadUrl: 'https://example.com/devtools' },
  mpRuntime: { requested: 'auto', effective: null },
  minigram: { dir: null },
}

test('describeMpRuntime：底座不带能力 → mpRuntime false，note 提示升级模板', () => {
  const out = describeMpRuntime({ feature: false, doctor: MP_DOCTOR_STUB, minigramDir: 'frontend/minigram' })
  assert.equal(out.features.mpRuntime, false)
  assert.equal(out.prerequisites.wechatDevtools, null)
  assert.deepEqual(out.mpRuntime, { requested: 'auto', effective: null })
  assert.ok(out.notes.some(n => n.includes('底座版本不含微信小程序运行时')))
  assert.ok(out.notes.some(n => n.includes('升级模板')))
  assert.ok(out.notes.some(n => n.includes('先问用户这一轮怎么跑')))
})

test('describeMpRuntime：项目没有小程序前端 → 不算缺口，wechatDevtools 为 null 且无 note', () => {
  const out = describeMpRuntime({ feature: true, doctor: null, minigramDir: null })
  assert.equal(out.features.mpRuntime, true)
  assert.equal(out.prerequisites.wechatDevtools, null)
  assert.deepEqual(out.notes, [])
  // 老底座 + 没有小程序前端：能力如实为 false，但不劝升级——项目里没有小程序可跑
  const legacy = describeMpRuntime({ feature: false, doctor: MP_DOCTOR_STUB, minigramDir: null })
  assert.equal(legacy.features.mpRuntime, false)
  assert.equal(legacy.prerequisites.wechatDevtools, null)
  assert.deepEqual(legacy.notes, [])
})

test('describeMpRuntime：quick 探测失败或输出不是底座约定的形状 → state error，不猜；notes 写明 error ≠ 未安装', () => {
  for (const doctor of [null, { oops: true }, { devtools: { state: 'ok' } }]) {
    const out = describeMpRuntime({ feature: true, doctor, minigramDir: 'frontend/minigram' })
    assert.equal(out.features.mpRuntime, true)
    assert.equal(out.prerequisites.wechatDevtools.state, 'error')
    assert.equal(out.prerequisites.wechatDevtools.downloadUrl, null)
    assert.equal(out.prerequisites.wechatDevtools.cliPathHint, null)
    assert.equal(out.prerequisites.wechatDevtools.hint.includes('重装'), false)
    assert.ok(out.notes.some(n => n.includes('无法读取底座的 mp-doctor 输出')))
    assert.ok(out.notes.some(n => n.includes('error ≠ 未安装')))
    assert.deepEqual(out.mpRuntime, { requested: 'auto', effective: null })
  }
  const withStderr = describeMpRuntime({
    feature: true,
    doctor: null,
    minigramDir: 'frontend/minigram',
    probeError: 'mp-doctor 读取配置失败：E2E_COMPOSE_PROJECT 不合法',
  })
  assert.ok(withStderr.notes.some(n => n.includes('E2E_COMPOSE_PROJECT')))
  assert.ok(withStderr.notes.some(n => n.includes('error ≠ 未安装')))
})

test('describeMpRuntime：not-installed 透传状态/路径，按状态生成 hint 与 downloadUrl', () => {
  const out = describeMpRuntime({ feature: true, doctor: MP_DOCTOR_STUB, minigramDir: 'frontend/minigram' })
  assert.equal(out.features.mpRuntime, true)
  assert.deepEqual(out.prerequisites.wechatDevtools, {
    state: 'not-installed',
    cliPath: null,
    cliPathHint: null,
    hint: out.prerequisites.wechatDevtools.hint,
    downloadUrl: 'https://example.com/devtools',
  })
  assert.ok(out.prerequisites.wechatDevtools.hint.includes('developers.weixin.qq.com'))
  assert.deepEqual(out.mpRuntime, { requested: 'auto', effective: null })
})

test('describeMpRuntime：installed-cli-missing / port-closed → 分步引导、无下载链接、无“重装”、不按未安装问用户', () => {
  const variants = [
    { state: 'installed-cli-missing', cliPath: null, cliPathHint: 'C:/Program Files (x86)/Tencent/微信web开发者工具', downloadUrl: 'https://example.com/devtools' },
    { state: 'port-closed', cliPath: 'C:/Program Files (x86)/Tencent/微信web开发者工具/cli.bat', cliPathHint: null, downloadUrl: 'https://example.com/devtools' },
  ]
  for (const devtools of variants) {
    const doctor = { ...MP_DOCTOR_STUB, devtools }
    const out = describeMpRuntime({ feature: true, doctor, minigramDir: 'frontend/minigram' })
    assert.equal(out.prerequisites.wechatDevtools.state, devtools.state)
    assert.equal(out.prerequisites.wechatDevtools.cliPath, devtools.cliPath)
    assert.equal(out.prerequisites.wechatDevtools.cliPathHint, devtools.cliPathHint)
    // 旧底座即使回了 downloadUrl，非 not-installed 也一律置 null
    assert.equal(out.prerequisites.wechatDevtools.downloadUrl, null)
    assert.equal(out.prerequisites.wechatDevtools.hint.includes('重装'), false)
    assert.equal(out.prerequisites.wechatDevtools.hint.includes('developers.weixin.qq.com'), false)
    assert.ok(out.prerequisites.wechatDevtools.hint.includes('服务端口'))
    assert.ok(out.prerequisites.wechatDevtools.hint.includes('重跑 detect'))
    assert.ok(out.notes.some(n => n.includes('不是未安装')))
    assert.equal(out.notes.some(n => n.includes('先问用户')), false)
    assert.equal(out.notes.some(n => n.includes('重装')), false)
  }
})

test('describeMpRuntime：custom 使用自定义 CLI，无下载链接；error 带清楚的状态与 detail', () => {
  const custom = describeMpRuntime({
    feature: true,
    doctor: { ...MP_DOCTOR_STUB, devtools: { state: 'custom', cliPath: 'D:/tools/cli.bat', cliPathHint: null, downloadUrl: 'https://example.com/devtools' } },
    minigramDir: 'frontend/minigram',
  })
  assert.equal(custom.prerequisites.wechatDevtools.state, 'custom')
  assert.equal(custom.prerequisites.wechatDevtools.downloadUrl, null)
  assert.ok(custom.prerequisites.wechatDevtools.hint.includes('E2E_MP_CLI_PATH'))
  assert.ok(custom.notes.some(n => n.includes('E2E_MP_CLI_PATH')))

  const errored = describeMpRuntime({
    feature: true,
    doctor: { ...MP_DOCTOR_STUB, devtools: { state: 'error', cliPath: 'D:/x/cli.bat', cliPathHint: null, detail: '探测超时' } },
    minigramDir: 'frontend/minigram',
  })
  assert.equal(errored.prerequisites.wechatDevtools.state, 'error')
  assert.equal(errored.prerequisites.wechatDevtools.downloadUrl, null)
  assert.equal(errored.prerequisites.wechatDevtools.hint.includes('重装'), false)
  assert.ok(errored.notes.some(n => n.includes('error ≠ 未安装') && n.includes('探测超时')))
})

test('describeMpRuntime：旧底座 port-disabled 归一化为 port-closed，未知状态按 error', () => {
  const legacy = describeMpRuntime({
    feature: true,
    doctor: { ...MP_DOCTOR_STUB, devtools: { state: 'port-disabled', cliPath: 'D:/x/cli.bat' } },
    minigramDir: 'frontend/minigram',
  })
  assert.equal(legacy.prerequisites.wechatDevtools.state, 'port-closed')
  assert.equal(legacy.prerequisites.wechatDevtools.downloadUrl, null)
  assert.equal(legacy.notes.some(n => n.includes('先问用户')), false)

  const unknown = describeMpRuntime({
    feature: true,
    doctor: { ...MP_DOCTOR_STUB, devtools: { state: 'weird-state', cliPath: null } },
    minigramDir: 'frontend/minigram',
  })
  assert.equal(unknown.prerequisites.wechatDevtools.state, 'error')
  assert.equal(unknown.prerequisites.wechatDevtools.downloadUrl, null)
  assert.ok(unknown.notes.some(n => n.includes('未识别') && n.includes('error ≠ 未安装')))
})

test('describeMpRuntime：没装开发者工具（auto / wechat）→ 记一条「默认跑微信、先问用户」的 note；h5 与已安装不记', () => {
  for (const requested of ['auto', 'wechat']) {
    const out = describeMpRuntime({ feature: true, doctor: { ...MP_DOCTOR_STUB, mpRuntime: { requested, effective: null } }, minigramDir: 'frontend/minigram' })
    assert.ok(out.notes.some(n => n.includes('先问用户') && n.includes('--mp-runtime h5')), requested)
    assert.ok(out.notes.some(n => n.includes('记进缺口')), requested)
  }
  const variants = [
    { ...MP_DOCTOR_STUB, mpRuntime: { requested: 'h5', effective: null } },
    { ...MP_DOCTOR_STUB, devtools: { ...MP_DOCTOR_STUB.devtools, state: 'installed' } },
  ]
  for (const doctor of variants) {
    assert.deepEqual(describeMpRuntime({ feature: true, doctor, minigramDir: 'frontend/minigram' }).notes, [])
  }
})

/** 给夹具项目补一个最小的小程序前端（frontend/minigram，package.json 声明 @dcloudio/uni-app） */
function addMinigramFrontend(root) {
  fs.mkdirSync(path.join(root, 'frontend', 'minigram'), { recursive: true })
  fs.writeFileSync(path.join(root, 'frontend', 'minigram', 'package.json'),
    JSON.stringify({ name: 'minigram', dependencies: { '@dcloudio/uni-app': '^3.0.0' } }))
}

/** 临时目录里搭一份最小 TS 底座：env/e2e-env.mjs 可指定桩行为 */
function makeTsBase({ withDeploy = true, stubDoctor = null } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-mpbase-'))
  const e2e = path.join(tmp, 'e2e')
  fs.mkdirSync(path.join(e2e, 'env'), { recursive: true })
  const scripts = {
    'test:isolated': 'node env/e2e-env.mjs run-isolated',
    'env:down': 'node env/e2e-env.mjs down',
    'mp:doctor': 'node env/e2e-env.mjs mp-doctor',
  }
  if (withDeploy) scripts.deploy = 'node env/e2e-env.mjs deploy'
  fs.writeFileSync(path.join(e2e, 'package.json'), JSON.stringify({ name: 'e2e', version: '0.98.0', scripts }))
  if (stubDoctor === 'json') {
    fs.writeFileSync(path.join(e2e, 'env', 'e2e-env.mjs'),
      `if (process.argv[2] === 'mp-doctor') { console.log(JSON.stringify(${JSON.stringify(MP_DOCTOR_STUB)})); process.exit(0) }\nprocess.exit(1)\n`)
  } else if (stubDoctor && typeof stubDoctor === 'object') {
    fs.writeFileSync(path.join(e2e, 'env', 'e2e-env.mjs'),
      `if (process.argv[2] === 'mp-doctor') { console.log(JSON.stringify(${JSON.stringify(stubDoctor)})); process.exit(0) }\nprocess.exit(1)\n`)
  } else {
    fs.writeFileSync(path.join(e2e, 'env', 'e2e-env.mjs'), 'process.exit(1)\n')
  }
  return { root: tmp, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) }
}

test('detectProject：两个脚本都在才算带微信运行时能力；quick 探测在有小程序前端时才做且结果透传', async () => {
  // 半升级：只有 mp:doctor 没有 deploy → 不带该能力
  const half = makeTsBase({ withDeploy: false })
  try {
    // 没有小程序前端：不劝升级（项目里没有小程序可跑），能力如实为 false
    const bare = await detectProject(half.root)
    assert.equal(bare.channel, 'ts')
    assert.equal(bare.features.mpRuntime, false)
    assert.equal(bare.prerequisites.wechatDevtools, null)
    assert.deepEqual(bare.notes.filter(n => n.includes('底座版本不含微信小程序运行时')), [])
    // 补上小程序前端再探测：这时才提示升级模板
    addMinigramFrontend(half.root)
    const detected = await detectProject(half.root)
    assert.equal(detected.features.mpRuntime, false)
    assert.equal(detected.prerequisites.wechatDevtools, null)
    assert.equal(detected.notes.filter(n => n.includes('底座版本不含微信小程序运行时')).length, 1)
  } finally { half.cleanup() }

  // 全有但没有小程序前端：能力为真，不做 quick 探测（wechatDevtools 为 null，无缺口 note）
  const noMini = makeTsBase({})
  try {
    const detected = await detectProject(noMini.root)
    assert.equal(detected.features.mpRuntime, true)
    assert.equal(detected.prerequisites.wechatDevtools, null)
    assert.deepEqual(detected.mpRuntime, { requested: 'auto', effective: null })
    assert.deepEqual(detected.notes.filter(n => n.includes('mp-doctor')), [])
  } finally { noMini.cleanup() }

  // 全有 + 有小程序前端 + 桩返回契约 JSON：quick 探测执行且透传（未安装不算 H5 的阻断）
  const mini = makeTsBase({ stubDoctor: 'json' })
  try {
    addMinigramFrontend(mini.root)
    const detected = await detectProject(mini.root)
    assert.equal(detected.features.mpRuntime, true)
    assert.equal(detected.prerequisites.wechatDevtools.state, 'not-installed')
    assert.equal(detected.prerequisites.wechatDevtools.downloadUrl, 'https://example.com/devtools')
    assert.deepEqual(detected.mpRuntime, { requested: 'auto', effective: null })
  } finally { mini.cleanup() }

  // 新底座返回 installed-cli-missing / port-closed：detect 透传状态与 cliPathHint，不按未安装处理
  const detailedStub = {
    ...MP_DOCTOR_STUB,
    devtools: {
      state: 'installed-cli-missing',
      cliPath: null,
      cliPathHint: 'C:/Program Files (x86)/Tencent/微信web开发者工具',
      detail: '目录存在但缺少 cli.bat',
      hint: '旧底座文案（不该原样透传）',
      downloadUrl: 'https://example.com/devtools',
    },
  }
  const detailed = makeTsBase({ stubDoctor: detailedStub })
  try {
    addMinigramFrontend(detailed.root)
    const detected = await detectProject(detailed.root)
    assert.equal(detected.prerequisites.wechatDevtools.state, 'installed-cli-missing')
    assert.equal(detected.prerequisites.wechatDevtools.cliPathHint, 'C:/Program Files (x86)/Tencent/微信web开发者工具')
    assert.equal(detected.prerequisites.wechatDevtools.downloadUrl, null)
    assert.ok(detected.notes.some(n => n.includes('不是未安装')))
    assert.equal(detected.notes.some(n => n.includes('先问用户')), false)
  } finally { detailed.cleanup() }
})

test('parseArgs：--mp-runtime 两段写法取值，非法值报错列出两个合法值，写在 -- 之后报用法错误', () => {
  const options = parseArgs(['start', 'X', '--mp-runtime', 'wechat', '--grep', 'A'])
  assert.equal(options.mpRuntime, 'wechat')
  assert.deepEqual(options.grep, ['A'])
  assert.equal(parseArgs(['start', 'X', '--mp-runtime', 'h5']).mpRuntime, 'h5')
  assert.equal(parseArgs(['start', 'X']).mpRuntime, undefined)
  assert.throws(() => parseArgs(['start', 'X', '--mp-runtime', 'wx']), error =>
    error.message.includes('wechat') && error.message.includes('h5'))
  // 等号写法是底座脚本的形态，编排器选项只认两段：按无法识别的参数报出
  assert.throws(() => parseArgs(['start', 'X', '--mp-runtime=wechat']), /无法识别的参数/)
  // -- 之后是透传给 Playwright 的位置：报用法错误并指出要放在 -- 之前
  assert.throws(() => parseArgs(['start', 'X', '--', '--mp-runtime', 'h5']), error => error.message.includes('要放在 -- 之前'))
  // 等号写法写在 -- 之后同样要拦：透传之后它会原样到达底座（底座的 run-isolated 认这个旗标），绕过编排器的三条校验
  assert.throws(() => parseArgs(['start', 'X', '--', '--mp-runtime=wechat', '--trace', 'on']), error => error.message.includes('要放在 -- 之前'))
})

test('validateOptionsForChannel：--mp-runtime 三条校验——通道、底座能力、开发者工具未安装', () => {
  // ① 只适用于 ts 通道
  assert.throws(() => validateOptionsForChannel('python', { mpRuntime: 'wechat' }), /只适用于 TS/)
  assert.throws(() => validateOptionsForChannel('none', { mpRuntime: 'h5' }), /只适用于 TS/)
  // ② 底座不带该能力 → 指向升级模板
  const noFeature = { features: { mpRuntime: false }, prerequisites: { wechatDevtools: null } }
  assert.throws(() => validateOptionsForChannel('ts', { mpRuntime: 'wechat' }, noFeature), error => {
    assert.ok(error.message.includes('底座版本不含微信小程序运行时'))
    assert.ok(error.message.includes('tool-upgrade'))
    return true
  })
  // ③ 要微信但 quick 探测为 not-installed → 附下载页与「或改用 --mp-runtime h5」
  const notInstalled = { features: { mpRuntime: true }, prerequisites: { wechatDevtools: { state: 'not-installed' } } }
  assert.throws(() => validateOptionsForChannel('ts', { mpRuntime: 'wechat' }, notInstalled), error => {
    assert.ok(error.message.includes('developers.weixin.qq.com'))
    assert.ok(error.message.includes('或改用 --mp-runtime h5'))
    return true
  })
  // 放行的组合：已安装、选 h5、没给 --mp-runtime、未带探测结果的老调用形态
  validateOptionsForChannel('ts', { mpRuntime: 'wechat' }, { features: { mpRuntime: true }, prerequisites: { wechatDevtools: { state: 'installed' } } })
  validateOptionsForChannel('ts', { mpRuntime: 'h5' }, notInstalled)
  validateOptionsForChannel('ts', {}, noFeature)
  validateOptionsForChannel('ts', { mpRuntime: 'wechat' })
})

test('validateOptionsForChannel：没装开发者工具且没显式选 H5 → 拒绝并要求先问用户（不悄悄退到 H5）', () => {
  const notInstalled = requested => ({
    features: { mpRuntime: true },
    prerequisites: { wechatDevtools: { state: 'not-installed' } },
    mpRuntime: { requested, effective: null },
  })
  // 默认一轮与本地配置指定微信：都会跑到小程序，没装就该先问用户（装工具，还是这一轮改用 H5）
  for (const requested of ['auto', 'wechat']) {
    for (const options of [{}, { project: [] }, { project: ['minigram'] }]) {
      assert.throws(() => validateOptionsForChannel('ts', options, notInstalled(requested)), error => {
        assert.ok(error.message.includes('先问用户'), requested)
        assert.ok(error.message.includes('--mp-runtime h5'), requested)
        assert.ok(error.message.includes('developers.weixin.qq.com'), requested)
        return true
      })
    }
  }
  // 放行：用户显式选 H5、本地配置指定 h5（长期确认）、只跑后台子集、已安装、探测结果里没有开发者工具这一项
  validateOptionsForChannel('ts', { mpRuntime: 'h5' }, notInstalled('auto'))
  validateOptionsForChannel('ts', {}, notInstalled('h5'))
  validateOptionsForChannel('ts', { project: ['admin'] }, notInstalled('auto'))
  validateOptionsForChannel('ts', {}, { features: { mpRuntime: true }, prerequisites: { wechatDevtools: { state: 'installed' } }, mpRuntime: { requested: 'auto', effective: null } })
  validateOptionsForChannel('ts', {}, { features: { mpRuntime: true }, prerequisites: { wechatDevtools: null } })
})

test('validateOptionsForChannel：installed-cli-missing / port-closed / custom / error 不被误判为未安装，交给底座完整预检', () => {
  for (const state of ['installed-cli-missing', 'port-closed', 'custom', 'error']) {
    const info = {
      features: { mpRuntime: true },
      prerequisites: { wechatDevtools: { state } },
      mpRuntime: { requested: 'auto', effective: null },
    }
    validateOptionsForChannel('ts', {}, info)
    validateOptionsForChannel('ts', { mpRuntime: 'wechat' }, info)
    validateOptionsForChannel('ts', { project: ['minigram'] }, info)
  }
})

test('buildBaseArgs：--mp-runtime=wechat 排在透传参数之前', () => {
  const args = buildBaseArgs(parseArgs(['start', 'X', '--mp-runtime', 'wechat', '--', '--trace', 'on']))
  assert.deepEqual(args, ['--mp-runtime=wechat', '--trace', 'on'])
  assert.deepEqual(buildBaseArgs(parseArgs(['start', 'X'])), [])
})

test('parseDeployArgs：缺省 wechat，auto 按 wechat，非法值报错列出两个合法值', () => {
  assert.deepEqual(parseDeployArgs(['deploy', 'X']), { root: 'X', mpRuntime: 'wechat' })
  assert.deepEqual(parseDeployArgs(['deploy', 'X', '--mp-runtime', 'h5']), { root: 'X', mpRuntime: 'h5' })
  assert.deepEqual(parseDeployArgs(['deploy', 'X', '--mp-runtime', 'auto']), { root: 'X', mpRuntime: 'wechat' })
  assert.throws(() => parseDeployArgs(['deploy', 'X', '--mp-runtime', 'wx']), error =>
    error.message.includes('wechat') && error.message.includes('h5'))
})

test('deployProject：转调底座 deploy 原样转出退出码；能力缺失与未安装各自抛错；成功后提示环境保持运行', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-deploy-'))
  try {
    const info = { channel: 'ts', e2eDir: tmp, features: { mpRuntime: true }, prerequisites: { wechatDevtools: { state: 'installed' } } }
    const spawn7 = (command, args, opts) => {
      assert.equal(command, process.execPath)
      assert.deepEqual(args, ['env/e2e-env.mjs', 'deploy', '--mp-runtime=wechat'])
      assert.equal(opts.cwd, tmp)
      assert.equal(opts.stdio, 'inherit')
      return { on: (event, cb) => { if (event === 'close') queueMicrotask(() => cb(7)) } }
    }
    assert.equal(await deployProject(info, { mpRuntime: 'wechat', spawnImpl: spawn7 }), 7)

    // 老底座（没有 deploy 脚本）→ 指向升级模板，不去调 env:up 凑合
    await assert.rejects(
      deployProject({ ...info, features: { mpRuntime: false } }, { spawnImpl: spawn7 }),
      error => error.message.includes('不支持一键部署') && error.message.includes('tool-upgrade'),
    )
    // 要微信但没装 → 附下载页与「或改用 deploy --mp-runtime h5」
    const noTools = { ...info, prerequisites: { wechatDevtools: { state: 'not-installed' } } }
    await assert.rejects(
      deployProject(noTools, { mpRuntime: 'wechat', spawnImpl: spawn7 }),
      error => error.message.includes('developers.weixin.qq.com') && error.message.includes('或改用 deploy --mp-runtime h5') && error.message.includes('E2E_MP_CLI_PATH'),
    )
    // h5 不看开发者工具状态
    const spawn0 = () => ({ on: (event, cb) => { if (event === 'close') queueMicrotask(() => cb(0)) } })
    assert.equal(await deployProject(noTools, { mpRuntime: 'h5', spawnImpl: spawn0 }), 0)
    // 非未安装状态不在编排器层拦 deploy，交给底座完整预检按状态引导
    for (const state of ['installed-cli-missing', 'port-closed', 'custom', 'error']) {
      const detailed = { ...info, prerequisites: { wechatDevtools: { state } } }
      assert.equal(await deployProject(detailed, { mpRuntime: 'wechat', spawnImpl: spawn0 }), 0, state)
    }
    // 非 ts 通道不支持
    await assert.rejects(deployProject({ ...info, channel: 'python' }, { spawnImpl: spawn0 }), /只支持 TS/)

    // 退出码 0 时标准输出声明「没有执行任何用例」；非 0 不打
    const original = process.stdout.write
    let captured = ''
    process.stdout.write = chunk => { captured += String(chunk); return true }
    try {
      await deployProject(info, { mpRuntime: 'wechat', spawnImpl: spawn0 })
      assert.ok(captured.includes('没有执行任何用例'))
      assert.ok(captured.includes('cleanup'))
      captured = ''
      await deployProject(info, { mpRuntime: 'wechat', spawnImpl: spawn7 })
      assert.ok(!captured.includes('没有执行任何用例'))
    } finally {
      process.stdout.write = original
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
})

test('main deploy：不做 detect 阻断项前置——老底座报「不支持一键部署」、未安装报下载页，都不被阻断项盖住', async () => {
  const old = makeTsBase({ withDeploy: false })
  const fresh = makeTsBase({ stubDoctor: 'json' })
  try {
    // 老底座 + 项目不完整（detect 必有阻断项）：该报能力缺失，不是「项目还不具备一键部署条件」
    await assert.rejects(main(['deploy', old.root]), /不支持一键部署/)
    // 新底座 + 有小程序前端 + 未安装：附下载页与「或改用 deploy --mp-runtime h5」（都在派生进程之前抛错）
    addMinigramFrontend(fresh.root)
    await assert.rejects(main(['deploy', fresh.root]), error =>
      error.message.includes('developers.weixin.qq.com') && error.message.includes('deploy --mp-runtime h5'))
  } finally {
    old.cleanup()
    fresh.cleanup()
  }
})

// ---- Python 通道 start --compose：接管先于落地，失败不留轮次与孤儿进程 ----

/** 绕过 detectProject（那要探测 Docker / 解释器）：给 startRun 注入一个假的预检 */
const fakeCheck = () => async () => ({
  hints: [],
  detected: { channel: 'python', blocking: [], warnings: [], notes: [], leftovers: { empty: true } },
})

/** 最小 Python 套件夹具：testing/run_all.py + config.py，inspectProject 即判 python 通道 */
const makePythonSuite = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-py-start-'))
  fs.mkdirSync(path.join(root, 'testing'))
  fs.writeFileSync(path.join(root, 'testing', 'run_all.py'), 'print("[run_all] 退出码：0")\n')
  fs.writeFileSync(path.join(root, 'testing', 'config.py'), 'BACKEND_HEALTH = {}\n')
  return root
}

test('startRun --compose：项目根没有 compose 文件时在起跑前拒绝——不起进程、不留轮次目录', async () => {
  const root = makePythonSuite()
  try {
    let spawnCalls = 0
    const options = { command: 'start', projectRoot: root, compose: true, python: process.execPath, env: [], passthrough: [] }
    await assert.rejects(
      startRun(root, options, { check: fakeCheck(), spawnImpl: () => { spawnCalls += 1 } }),
      /--compose 需要项目根下有 compose 文件/,
    )
    assert.equal(spawnCalls, 0)
    assert.equal(fs.existsSync(path.join(root, 'testing', '.e2e-runtime')), false)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('startRun --compose：接管成功但落地失败时回滚——stop 本轮起的服务、原始错误抛出、不留轮次', async () => {
  const root = makePythonSuite()
  fs.writeFileSync(path.join(root, 'compose.yaml'), 'services:\n  db: {}\n  redis: {}\n')
  try {
    const composeFile = path.join(root, 'compose.yaml')
    const composeCalls = []
    const runCompose = async args => {
      composeCalls.push(args)
      const verb = args[2]
      if (verb === 'config') return { ok: true, code: 0, stdout: 'db\nredis\n', stderr: '' }
      if (verb === 'ps') return { ok: true, code: 0, stdout: '', stderr: '' }
      if (verb === 'up') return { ok: true, code: 0, stdout: '', stderr: '' }
      if (verb === 'stop') return { ok: true, code: 0, stdout: '', stderr: '' }
      return { ok: false, code: 1, stdout: '', stderr: `unexpected: ${verb}` }
    }
    let spawnCalls = 0
    const options = { command: 'start', projectRoot: root, compose: true, python: process.execPath, env: [], passthrough: [] }
    await assert.rejects(
      startRun(root, options, {
        check: fakeCheck(),
        spawnImpl: () => { spawnCalls += 1; throw new Error('落地失败') },
        runCompose,
      }),
      /落地失败/,
    )
    assert.equal(spawnCalls, 1)
    assert.ok(composeCalls.some(args => args[2] === 'up' && args.slice(3).join(',') === '-d,db,redis'), JSON.stringify(composeCalls))
    assert.deepEqual(composeCalls.at(-1), ['-f', composeFile, 'stop', 'db', 'redis'])
    const orchDir = path.join(root, 'testing', '.e2e-runtime', 'orchestrator')
    assert.ok(!fs.existsSync(orchDir) || fs.readdirSync(orchDir).length === 0, '不留轮次目录')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('startRun（TS）：默认带 --workers=4，显式 --workers 优先；Python 通道不带', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-ts-start-'))
  // 最小 TS 底座夹具：e2e/env/e2e-env.mjs 在就算 TS 通道（inspectProject 的判据）
  fs.mkdirSync(path.join(root, 'e2e', 'env'), { recursive: true })
  fs.writeFileSync(path.join(root, 'e2e', 'env', 'e2e-env.mjs'), '')
  const fakeTsCheck = async () => ({ hints: [], detected: { channel: 'ts', blocking: [], warnings: [], notes: [], leftovers: { empty: true } } })
  const spawnArgs = []
  const spawnImpl = () => ({ pid: 424242, unref() {} })
  const tsOptions = { command: 'start', projectRoot: root, grep: [], project: [], passthrough: [] }
  // 所有 TS 轮次都会写并发租约：状态目录必须指到临时目录，不能落到真实的 ~/.thirdnet-e2e
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-ts-start-state-'))
  try {
    const dflt = await startRun(root, tsOptions, { check: fakeTsCheck, spawnImpl: (command, args) => { spawnArgs.push(args); return spawnImpl() }, stateDir: state })
    assert.deepEqual(spawnArgs.at(-1).slice(1), ['run-isolated', '--workers=4'])
    assert.deepEqual(dflt.run.args, ['--workers=4'])
    assert.ok(dflt.hints.some(hint => hint.includes('默认 4 个 worker')), JSON.stringify(dflt.hints))
    const explicit = await startRun(root, { ...tsOptions, workers: 8 }, { check: fakeTsCheck, spawnImpl, stateDir: state })
    assert.deepEqual(explicit.run.args, ['--workers=8'])
    assert.ok(!explicit.hints.some(hint => hint.includes('默认 4 个 worker')))
    // Python 通道：这个选项根本不往下传（传了会被 validateOptionsForChannel 拒绝）
    const pyRoot = makePythonSuite()
    try {
      const py = await startRun(pyRoot, { command: 'start', projectRoot: pyRoot, python: process.execPath, env: [], passthrough: [] }, { check: fakeCheck(), spawnImpl })
      assert.deepEqual(py.run.args, [])
    } finally { fs.rmSync(pyRoot, { recursive: true, force: true }) }
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(state, { recursive: true, force: true }) }
})

test('composeTakeOver：只 up 没在跑的服务；up 失败时停掉这一把起的；全在跑时不 up 不 stop', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-takeover-'))
  const composeFile = path.join(root, 'compose.yaml')
  fs.writeFileSync(composeFile, 'services:\n  db: {}\n  redis: {}\n  cache: {}\n')
  try {
    const calls = []
    const runCompose = async args => {
      calls.push(args)
      const verb = args[2]
      if (verb === 'config') return { ok: true, code: 0, stdout: 'db\nredis\ncache\n', stderr: '' }
      if (verb === 'ps') return { ok: true, code: 0, stdout: 'cache\n', stderr: '' }
      if (verb === 'up') return { ok: false, code: 1, stdout: '', stderr: '拉镜像失败' }
      return { ok: true, code: 0, stdout: '', stderr: '' }
    }
    await assert.rejects(
      composeTakeOver(root, { compose: true }, runCompose),
      error => error.message.includes('compose 起依赖失败') && error.message.includes('拉镜像失败'),
    )
    const upCall = calls.find(args => args[2] === 'up')
    assert.deepEqual(upCall, ['-f', composeFile, 'up', '-d', 'db', 'redis'])
    assert.deepEqual(calls.at(-1), ['-f', composeFile, 'stop', 'db', 'redis'])

    calls.length = 0
    const runComposeAllRunning = async args => {
      calls.push(args)
      const verb = args[2]
      if (verb === 'config') return { ok: true, code: 0, stdout: 'db\nredis\ncache\n', stderr: '' }
      if (verb === 'ps') return { ok: true, code: 0, stdout: 'db\nredis\ncache\n', stderr: '' }
      return { ok: true, code: 0, stdout: '', stderr: '' }
    }
    const taken = await composeTakeOver(root, { compose: true }, runComposeAllRunning)
    assert.equal(taken.startedByRun, false)
    assert.deepEqual(taken.startedServices, [])
    assert.equal(calls.some(args => args[2] === 'up'), false)
    assert.equal(calls.some(args => args[2] === 'stop'), false)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('undoComposeTakeOver：不是本轮起的不动；stop 失败也不抛', async () => {
  let calls = 0
  const runCompose = async () => { calls += 1; return { ok: false, code: 1, stdout: '', stderr: '炸' } }
  await undoComposeTakeOver({ file: 'D:/x/compose.yaml', startedByRun: false, startedServices: ['db'] }, runCompose)
  await undoComposeTakeOver(null, runCompose)
  assert.equal(calls, 0)
  await undoComposeTakeOver({ file: 'D:/x/compose.yaml', startedByRun: true, startedServices: ['db'] }, runCompose)
  assert.equal(calls, 1)
})

test('cleanupProject（Python 通道）：stop 成功算干净；停不掉与 compose 不可用都是残留', async () => {
  const dir = makePythonSuite()
  try {
    const suiteDir = path.join(dir, 'testing')
    const runDir = path.join(suiteDir, '.e2e-runtime', 'orchestrator', '20261215-030000')
    fs.mkdirSync(runDir, { recursive: true })
    const composeFile = path.join(dir, 'compose.yaml')
    fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({
      runId: '20261215-030000',
      pid: 999_999_999,   // 不存在的进程号 → 已结束
      startedAt: new Date(Date.now() - 60_000).toISOString(),
      finishedAt: null,
      channel: 'python',
      compose: { file: composeFile, startedByRun: true, startedServices: ['db', 'redis'] },
      logFile: path.join(runDir, 'output.log'),
      cwd: suiteDir,
    }))
    fs.writeFileSync(path.join(runDir, 'output.log'), '[run_all] 退出码：0\n')
    const cleaned = await cleanupProject(dir, { runCompose: async () => ({ ok: true, code: 0, stdout: '', stderr: '' }) })
    assert.equal(cleaned.downExitCode, 0)
    assert.equal(cleaned.empty, true)
    assert.deepEqual(cleaned.composeStopped, ['db', 'redis'])
    assert.deepEqual(cleaned.notes, [])
    const cleanedBad = await cleanupProject(dir, { runCompose: async () => ({ ok: false, code: 1, stdout: '', stderr: 'stop 失败' }) })
    assert.equal(cleanedBad.empty, false)
    assert.deepEqual(cleanedBad.composeStopped, [])
    assert.ok(cleanedBad.notes.some(note => note.includes('compose stop 失败')))
    const noCompose = await cleanupProject(dir, { runCompose: null })
    assert.equal(noCompose.empty, false)
    assert.ok(noCompose.notes.some(note => note.includes('compose 命令不可用')))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

// ---- 多项目并行：start / deploy / cleanup / infra 的执行接线 ----

/** 绕过 detectProject 的 TS 预检桩（隔离接线由 startRun 自己完成，预检在这里只负责放行） */
const passTsCheck = (extra = {}) => async () => ({
  hints: [],
  detected: { channel: 'ts', blocking: [], warnings: [], notes: [], leftovers: { empty: true }, ...extra },
})

test('parseInfraArgs：status 默认；up；down --purge；拒绝未知动作 / 多余参数 / 非 down 的 --purge', () => {
  assert.deepEqual(parseInfraArgs(['infra']), { command: 'infra', action: 'status', purge: false })
  assert.deepEqual(parseInfraArgs(['infra', 'up']), { command: 'infra', action: 'up', purge: false })
  assert.deepEqual(parseInfraArgs(['infra', 'down']), { command: 'infra', action: 'down', purge: false })
  assert.deepEqual(parseInfraArgs(['infra', 'down', '--purge']), { command: 'infra', action: 'down', purge: true })
  assert.throws(() => parseInfraArgs(['infra', 'reset']), /status.*up.*down/)
  assert.throws(() => parseInfraArgs(['infra', 'status', '--purge']), /--purge/)
  assert.throws(() => parseInfraArgs(['infra', 'up', 'down']), /多出来一个位置参数/)
  assert.throws(() => parseInfraArgs(['infra', '--force']), /--force/)
  assert.throws(() => parseInfraArgs(['detect', 'X']), /infra/)
})

test('startRun（隔离底座）：写 e2e.isolated.env、拉起共享基础设施、按槽位端口启动并留痕', async () => {
  const base = makeIsolationCapableBase()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-iso-state-'))
  try {
    let infraCalls = 0
    const spawnArgs = []
    const run = await startRun(base.root, { command: 'start', projectRoot: base.root, grep: [], project: [], passthrough: [] }, {
      check: passTsCheck(),
      // 用当前进程号作假子进程号：租约存活判据按 pid + startedAt，假 pid 会被当成死租约清掉
      spawnImpl: (command, args) => { spawnArgs.push(args); return { pid: process.pid, unref() {} } },
      isPortBusy: async () => false,
      ensureInfra: async () => { infraCalls += 1; return { reused: true, started: false, state: 'running' } },
      stateDir: state,
    })
    const isolated = fs.readFileSync(path.join(base.e2e, '.e2e-runtime', 'e2e.isolated.env'), 'utf8')
    assert.match(isolated, /E2E_BACKEND_PORT=5110/)
    assert.match(isolated, /E2E_PG_PORT=55450/)
    assert.match(isolated, /E2E_PG_DB=thirdnet_e2e_[a-z0-9_]+_01/)
    assert.match(isolated, /E2E_REDIS_KEY_PREFIX=admin\.e2e\.[a-z0-9_]+\.01/)
    assert.match(isolated, /E2E_REDIS_PORT=56395/)
    assert.equal(infraCalls, 1)
    assert.deepEqual(spawnArgs.at(-1).slice(1), ['run-isolated', '--workers=4'])
    assert.equal(run.run.args.includes('--workers=4'), true)
    assert.ok(run.hints.some(h => h.includes('共享测试基础设施已就绪') && h.includes('复用正在运行的实例')), JSON.stringify(run.hints))
    assert.ok(run.hints.some(h => h.includes('本轮隔离身份') && h.includes('槽位 1') && h.includes('5110')), JSON.stringify(run.hints))
    assert.equal(run.run.isolation.slot, 1)
    assert.equal(run.run.isolation.moved, false)
    // 夹具没有小程序前端：只留后端 / 管理后台 / 微信接口桩 / Service 四个端口
    assert.deepEqual(run.run.isolation.ports.map(item => item.port), [5110, 3110, 5118, 5111])
    assert.match(run.run.isolation.dbName, /^thirdnet_e2e_[a-z0-9][a-z0-9_]*_01$/)
    assert.match(run.run.isolation.redisPrefix, /^admin\.e2e\.[a-z0-9][a-z0-9_]*\.01$/)
    assert.equal(listSlotClaims(state).length, 1)
    const leases = pruneRunLeases(state)
    assert.equal(leases.length, 1)
    assert.equal(leases[0].workers, 4)
    // 结果附录的环境节带隔离身份（report 阶段不重新探测项目，直接读 run.json 的记录）
    const appendix = renderResultsMarkdown({
      run: { ...run.run, isolation: run.run.isolation },
      output: { summary: { passed: 1, failed: 0, skipped: 0, flaky: 0, didNotRun: 0 }, envExitCode: 0 },
      results: { projects: { admin: { passed: 1, failed: 0, skipped: 0, flaky: 0 } }, failures: [], skipped: [] },
      risk: { level: '—', label: '', reason: '' },
      meta: null,
    })
    assert.ok(appendix.includes('| 测试环境隔离 | 槽位 1；'), appendix)
    assert.ok(appendix.includes(run.run.isolation.dbName))
  } finally { base.cleanup(); fs.rmSync(state, { recursive: true, force: true }) }
})

test('startRun（隔离底座）：有其他活轮次时默认 worker 降到 2；显式 --workers 优先', async () => {
  const base = makeIsolationCapableBase()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-iso-worker-'))
  try {
    writeRunLease(state, { projectKey: 'D:/other/e2e', pid: process.pid, runId: 'other', workers: 4, startedAt: new Date().toISOString() })
    const spawnArgs = []
    const deps = {
      check: passTsCheck(),
      spawnImpl: (command, args) => { spawnArgs.push(args); return { pid: 424241, unref() {} } },
      isPortBusy: async () => false,
      ensureInfra: async () => ({ reused: true, started: false, state: 'running' }),
      stateDir: state,
    }
    const dflt = await startRun(base.root, { command: 'start', projectRoot: base.root, grep: [], project: [], passthrough: [] }, deps)
    assert.deepEqual(spawnArgs.at(-1).slice(1), ['run-isolated', '--workers=2'])
    assert.ok(dflt.hints.some(h => h.includes('其他项目') && h.includes('2 个 worker')), JSON.stringify(dflt.hints))
    const explicit = await startRun(base.root, { command: 'start', projectRoot: base.root, workers: 8, grep: [], project: [], passthrough: [] }, deps)
    assert.deepEqual(spawnArgs.at(-1).slice(1), ['run-isolated', '--workers=8'])
    assert.ok(!explicit.hints.some(h => h.includes('2 个 worker')))
  } finally { base.cleanup(); fs.rmSync(state, { recursive: true, force: true }) }
})

/** 隔离文件里真正赋了值的行（去掉注释）：断言「写了哪些键 / 没写哪些键」时用，注释里提到的键名不算 */
const assignedLines = content => content.split(/\r?\n/).filter(line => line && !line.startsWith('#')).join('\n')

test('startRun（隔离底座 + 手工外部模式）：只写应用端口、不拉起共享基础设施', async () => {
  const base = makeIsolationCapableBase()
  const runtimeDir = path.join(base.e2e, '.e2e-runtime')
  fs.mkdirSync(runtimeDir, { recursive: true })
  fs.writeFileSync(path.join(runtimeDir, 'e2e.local.env'),
    'E2E_PG_HOST=10.0.0.9\nE2E_PG_USER=e2e\nE2E_PG_PASSWORD=p\nE2E_REDIS_HOST=10.0.0.8\n')
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-iso-manual-'))
  try {
    let infraCalls = 0
    const run = await startRun(base.root, { command: 'start', projectRoot: base.root, grep: [], project: [], passthrough: [] }, {
      check: passTsCheck(),
      spawnImpl: () => ({ pid: 424243, unref() {} }),
      isPortBusy: async () => false,
      ensureInfra: async () => { infraCalls += 1; return { reused: true, started: false, state: 'running' } },
      stateDir: state,
    })
    const isolated = fs.readFileSync(path.join(runtimeDir, 'e2e.isolated.env'), 'utf8')
    assert.match(isolated, /E2E_BACKEND_PORT=5110/)
    assert.doesNotMatch(assignedLines(isolated), /E2E_PG_|E2E_REDIS_/)
    assert.equal(infraCalls, 0)
    // 数据层不是编排器定的：留痕里不写虚构的库名 / 前缀，标明是手工外部模式
    assert.equal(run.run.isolation.manualExternal, true)
    assert.equal(run.run.isolation.slot, 1)
    assert.equal('dbName' in run.run.isolation, false)
    assert.ok(run.hints.some(h => h.includes('本轮隔离身份') && h.includes('手工外部')), JSON.stringify(run.hints))
  } finally { base.cleanup(); fs.rmSync(state, { recursive: true, force: true }) }
})

test('老底座（无能力标记）：start 不写 e2e.isolated.env、不调 ensureInfra、不占槽位，但仍写并发租约', async () => {
  const base = makeTsBase({ stubDoctor: null })
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-old-state-'))
  try {
    let infraCalls = 0
    const run = await startRun(base.root, { command: 'start', projectRoot: base.root, grep: [], project: [], passthrough: [] }, {
      check: passTsCheck(),
      spawnImpl: () => ({ pid: process.pid, unref() {} }),
      ensureInfra: async () => { infraCalls += 1; return { reused: true, started: false, state: 'running' } },
      stateDir: state,
    })
    assert.equal(fs.existsSync(path.join(base.root, 'e2e', '.e2e-runtime', 'e2e.isolated.env')), false)
    assert.equal(infraCalls, 0)
    assert.equal('isolation' in run.run, false)
    assert.equal(pruneRunLeases(state).length, 1)
    assert.equal(listSlotClaims(state).length, 0)
    // 老底座的全量提示仍然是「同一台机器上不要再跑另一轮 E2E」那套口径
    assert.ok(!run.hints.some(h => h.includes('本轮隔离身份')))
  } finally { base.cleanup(); fs.rmSync(state, { recursive: true, force: true }) }
})

test('startRun（隔离底座）：本套件还有登记的存活服务时不换槽（不偷改 e2e.isolated.env）', async () => {
  const base = makeIsolationCapableBase()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-own-busy-'))
  try {
    const first = await ensureIdentity({ suiteDir: base.e2e, dir: state, isPortBusy: async () => false })
    const runtimeDir = path.join(base.e2e, '.e2e-runtime')
    fs.mkdirSync(runtimeDir, { recursive: true })
    fs.writeFileSync(path.join(runtimeDir, 'processes.json'), JSON.stringify([{ name: 'backend', pid: process.pid }]))
    const run = await startRun(base.root, { command: 'start', projectRoot: base.root, grep: [], project: [], passthrough: [] }, {
      check: passTsCheck(),
      spawnImpl: () => ({ pid: process.pid, unref() {} }),
      // 槽位 1 的后端端口被占：没有存活痕迹时会换槽，有则原样沿用
      isPortBusy: async port => port === first.identity.formulaPorts.backend,
      ensureInfra: async () => ({ reused: true, started: false, state: 'running' }),
      stateDir: state,
    })
    assert.deepEqual(listSlotClaims(state).map(claim => claim.slot), [1])
    const isolated = fs.readFileSync(path.join(runtimeDir, 'e2e.isolated.env'), 'utf8')
    assert.match(isolated, /E2E_BACKEND_PORT=5110/)
    assert.equal(run.run.isolation.moved, false)
    assert.ok(run.hints.some(h => h.includes('不换槽')), JSON.stringify(run.hints))
  } finally { base.cleanup(); fs.rmSync(state, { recursive: true, force: true }) }
})

test('startRun（隔离底座）：没有存活痕迹、原槽位端口被占时换到下一个槽位并提示', async () => {
  const base = makeIsolationCapableBase()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-move-'))
  try {
    const first = await ensureIdentity({ suiteDir: base.e2e, dir: state, isPortBusy: async () => false })
    assert.equal(first.identity.slot, 1)
    const run = await startRun(base.root, { command: 'start', projectRoot: base.root, grep: [], project: [], passthrough: [] }, {
      check: passTsCheck(),
      spawnImpl: () => ({ pid: process.pid, unref() {} }),
      isPortBusy: async port => port === first.identity.formulaPorts.backend,
      ensureInfra: async () => ({ reused: true, started: false, state: 'running' }),
      stateDir: state,
    })
    assert.deepEqual(listSlotClaims(state).map(claim => claim.slot), [2])
    assert.equal(run.run.isolation.slot, 2)
    assert.equal(run.run.isolation.moved, true)
    assert.equal(run.run.isolation.dbName, first.identity.dbName.replace(/_01$/, '_02'))
    const isolated = fs.readFileSync(path.join(base.e2e, '.e2e-runtime', 'e2e.isolated.env'), 'utf8')
    assert.match(isolated, /E2E_BACKEND_PORT=5120/)
  } finally { base.cleanup(); fs.rmSync(state, { recursive: true, force: true }) }
})

test('startRun（隔离底座）：其他项目在跑且本轮走微信运行时给出单实例提示', async () => {
  const base = makeIsolationCapableBase()
  addMinigramFrontend(base.root) // 没有小程序前端的项目不跑微信，不该给这条提示
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-iso-wechat-'))
  try {
    writeRunLease(state, { projectKey: 'D:/other/e2e', pid: process.pid, runId: 'other', workers: 4, startedAt: new Date().toISOString() })
    const run = await startRun(base.root, { command: 'start', projectRoot: base.root, mpRuntime: 'wechat', grep: [], project: [], passthrough: [] }, {
      check: passTsCheck({ features: { mpRuntime: true }, prerequisites: { wechatDevtools: { state: 'installed' } } }),
      spawnImpl: () => ({ pid: process.pid, unref() {} }),
      isPortBusy: async () => false,
      ensureInfra: async () => ({ reused: true, started: false, state: 'running' }),
      stateDir: state,
    })
    assert.ok(run.hints.some(h => h.includes('微信开发者工具') && h.includes('同一台机器')), JSON.stringify(run.hints))
    // 有小程序前端的隔离身份多出小程序 H5 与微信自动化两个端口
    assert.deepEqual(run.run.isolation.ports.map(item => item.port), [5110, 3110, 5283, 5118, 5111, 9430])
    // 显式选 H5 时不走微信运行时，不给这条提示（预检桩同样要带微信运行时能力，--mp-runtime 才过得了校验）
    const h5 = await startRun(base.root, { command: 'start', projectRoot: base.root, mpRuntime: 'h5', grep: [], project: [], passthrough: [] }, {
      check: passTsCheck({ features: { mpRuntime: true }, prerequisites: { wechatDevtools: { state: 'installed' } } }),
      spawnImpl: () => ({ pid: 424245, unref() {} }), isPortBusy: async () => false,
      ensureInfra: async () => ({ reused: true, started: false, state: 'running' }), stateDir: state,
    })
    assert.ok(!h5.hints.some(h => h.includes('同一台机器')))
    // 只跑后台子集（--project=admin）不跑小程序，也不给
    const adminOnly = await startRun(base.root, { command: 'start', projectRoot: base.root, project: ['admin'], grep: [], passthrough: [] }, {
      check: passTsCheck({ features: { mpRuntime: true }, prerequisites: { wechatDevtools: { state: 'installed' } } }),
      spawnImpl: () => ({ pid: 424246, unref() {} }), isPortBusy: async () => false,
      ensureInfra: async () => ({ reused: true, started: false, state: 'running' }), stateDir: state,
    })
    assert.ok(!adminOnly.hints.some(h => h.includes('同一台机器')))
  } finally { base.cleanup(); fs.rmSync(state, { recursive: true, force: true }) }
})

test('deployProject（隔离底座）：本项目有活轮次时端口被占也不换槽、不改 e2e.isolated.env', async () => {
  const base = makeIsolationCapableBase()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-deploy-own-'))
  try {
    const first = await ensureIdentity({ suiteDir: base.e2e, dir: state, isPortBusy: async () => false })
    writeRunLease(state, { projectKey: canonicalPath(base.e2e), pid: process.pid, runId: 'active', workers: 4, startedAt: new Date().toISOString() })
    const info = { channel: 'ts', projectRoot: base.root, e2eDir: base.e2e, features: { mpRuntime: true }, prerequisites: { wechatDevtools: { state: 'installed' } } }
    let infraCalls = 0
    const code = await deployProject(info, {
      mpRuntime: 'h5',
      spawnImpl: () => ({ on: (event, cb) => { if (event === 'close') queueMicrotask(() => cb(0)) } }),
      isPortBusy: async port => port === first.identity.formulaPorts.backend,
      ensureInfra: async () => { infraCalls += 1; return { reused: true, started: false, state: 'running' } },
      stateDir: state,
    })
    assert.equal(code, 0)
    assert.equal(infraCalls, 1)
    const isolated = fs.readFileSync(path.join(base.e2e, '.e2e-runtime', 'e2e.isolated.env'), 'utf8')
    assert.match(isolated, /E2E_BACKEND_PORT=5110/)
    assert.deepEqual(listSlotClaims(state).map(claim => claim.slot), [1])
  } finally { base.cleanup(); fs.rmSync(state, { recursive: true, force: true }) }
})

test('deployProject（隔离底座 + 手工外部模式）：不拉起共享基础设施；隔离配置只含应用端口', async () => {
  const base = makeIsolationCapableBase()
  const runtimeDir = path.join(base.e2e, '.e2e-runtime')
  fs.mkdirSync(runtimeDir, { recursive: true })
  fs.writeFileSync(path.join(runtimeDir, 'e2e.local.env'), 'E2E_PG_HOST=10.0.0.9\nE2E_REDIS_HOST=10.0.0.8\n')
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-deploy-manual-'))
  try {
    let infraCalls = 0
    const info = { channel: 'ts', projectRoot: base.root, e2eDir: base.e2e, features: { mpRuntime: true }, prerequisites: { wechatDevtools: { state: 'installed' } } }
    const code = await deployProject(info, {
      mpRuntime: 'h5',
      spawnImpl: () => ({ on: (event, cb) => { if (event === 'close') queueMicrotask(() => cb(0)) } }),
      isPortBusy: async () => false,
      ensureInfra: async () => { infraCalls += 1; return { reused: true, started: false, state: 'running' } },
      stateDir: state,
    })
    assert.equal(code, 0)
    assert.equal(infraCalls, 0)
    const isolated = fs.readFileSync(path.join(runtimeDir, 'e2e.isolated.env'), 'utf8')
    assert.match(isolated, /E2E_BACKEND_PORT=5110/)
    assert.doesNotMatch(assignedLines(isolated), /E2E_PG_|E2E_REDIS_/)
  } finally { base.cleanup(); fs.rmSync(state, { recursive: true, force: true }) }
})

test('cleanupProject（TS 共享模式）：残留检查覆盖槽位全部端口，说明共享基础设施不会被停', async () => {
  const base = makeIsolationCapableBase()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-cleanup-iso-'))
  // 真占住槽位 1 的后端端口：证明 cleanup 查的是槽位端口而不是底座默认的 5100
  const server = net.createServer()
  await new Promise(resolve => { server.on('error', () => resolve()); server.listen(5110, '127.0.0.1', resolve) })
  try {
    const identity = (await ensureIdentity({ suiteDir: base.e2e, dir: state, isPortBusy: async () => false })).identity
    const runtimeDir = path.join(base.e2e, '.e2e-runtime')
    fs.mkdirSync(runtimeDir, { recursive: true })
    fs.writeFileSync(path.join(runtimeDir, 'e2e.isolated.env'), renderIsolatedEnv(identity))
    const cleaned = await cleanupProject(base.root, { stateDir: state, listProcesses: async () => [] })
    // 夹具的 env/e2e-env.mjs 直接以 1 退出：这里只验证编排器自己的那一半
    assert.equal(cleaned.downExitCode, 1)
    assert.ok(cleaned.leftovers.ports.includes('后端 5110'), JSON.stringify(cleaned.leftovers))
    assert.ok(cleaned.notes.some(note => note.includes('共享测试基础设施') && note.includes('infra down')), JSON.stringify(cleaned.notes))
  } finally {
    server.close()
    base.cleanup()
    fs.rmSync(state, { recursive: true, force: true })
  }
})

test('cleanupProject（老底座）：不给共享基础设施的说明', async () => {
  const base = makeTsBase({ stubDoctor: null })
  try {
    const cleaned = await cleanupProject(base.root, { listProcesses: async () => [] })
    assert.ok(!cleaned.notes.some(note => note.includes('共享测试基础设施')), JSON.stringify(cleaned.notes))
  } finally { base.cleanup() }
})

/** 起一个 detached 的哑进程（真的在跑，由用例负责收）；extraArgs 会原样出现在它的命令行里 */
function spawnDummy(...extraArgs) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', ...extraArgs], { detached: true, stdio: 'ignore' })
  child.unref()
  return child.pid
}

test('cleanupProject（TS）：先结束本项目还在跑的轮次（日志里留标记），再 env:down，最后按启动签名清登记之外的服务进程；不带签名的不动', async () => {
  // 2026-12-29 真实项目：cleanup 只跑 env:down、不停在跑的那一轮，带 --force 起的下一轮与它并发改同一份进程登记，
  // 留下的 Vite / dotnet 占着发布目录与端口，后面四轮环境失败
  const base = makeIsolationCapableBase()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-cleanup-live-'))
  // 残留的后端：底座以发布目录为 cwd 起的 `dotnet <程序集>.dll`，命令行里没有项目路径——按发布目录里的程序集名认
  const backendDll = path.join(base.e2e, '.e2e-runtime', 'backend', 'Proj.Admin.APIService.dll')
  fs.mkdirSync(path.dirname(backendDll), { recursive: true })
  fs.writeFileSync(backendDll, '')
  const runPid = spawnDummy()
  const backendPid = spawnDummy('Proj.Admin.APIService.dll')
  const plainPid = spawnDummy()
  try {
    await ensureIdentity({ suiteDir: base.e2e, dir: state, isPortBusy: async () => false })
    const runDir = path.join(base.e2e, '.e2e-runtime', 'orchestrator', '20261229-151712')
    fs.mkdirSync(runDir, { recursive: true })
    const logFile = path.join(runDir, 'output.log')
    fs.writeFileSync(logFile, '[test:isolated] 第 1 步：拉起环境\n')
    fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({
      runId: '20261229-151712', pid: runPid, startedAt: new Date().toISOString(), finishedAt: null, channel: 'ts', args: [], logFile,
    }))
    const killed = []
    const cleaned = await cleanupProject(base.root, {
      stateDir: state,
      listProcesses: async () => [
        { pid: backendPid, command: `dotnet Proj.Admin.APIService.dll` },
        { pid: plainPid, command: 'node -e setInterval(() => {}, 1000)' },
      ],
      kill: pid => { killed.push(pid); return killRunTree(pid) },
    })
    assert.deepEqual(cleaned.stoppedRuns, ['20261229-151712'])
    assert.ok(fs.readFileSync(logFile, 'utf8').includes('[orchestrator] 本轮在 cleanup 里被结束（PID ' + runPid + '）'), '被结束的轮次日志里有标记')
    assert.equal(isAlive(runPid), false)
    // 登记之外、带底座启动签名的残留被结束；不带签名的不动
    assert.deepEqual(cleaned.killedProcesses, [`backend（PID ${backendPid}）`])
    assert.deepEqual(killed, [runPid, backendPid])
    assert.equal(isAlive(backendPid), false)
    assert.equal(isAlive(plainPid), true)
    assert.equal(cleaned.empty, true)
    assert.ok(cleaned.notes.some(note => note.includes('已先结束本项目还在跑的编排轮次') && note.includes('20261229-151712')), JSON.stringify(cleaned.notes))
    assert.ok(cleaned.notes.some(note => note.includes('已结束进程登记之外的本项目服务进程')), JSON.stringify(cleaned.notes))
    // 再 cleanup 一次：没有在跑的轮次、没有残留
    const again = await cleanupProject(base.root, { stateDir: state, listProcesses: async () => [] })
    assert.deepEqual(again.stoppedRuns, [])
    assert.equal(again.empty, true)
  } finally {
    for (const pid of [runPid, backendPid, plainPid]) if (isAlive(pid)) killRunTree(pid)
    fs.rmSync(state, { recursive: true, force: true })
    base.cleanup()
  }
})

test('cleanupProject（TS）：列不出全机进程只记 note、不算残留；有签名的进程结束不了算没清干净', async () => {
  const base = makeIsolationCapableBase()
  try {
    const blind = await cleanupProject(base.root, { listProcesses: async () => { throw new Error('PowerShell 不在') } })
    assert.deepEqual(blind.killedProcesses, [])
    assert.equal(blind.empty, true)
    assert.ok(blind.notes.some(note => note.includes('列不出全机进程')), JSON.stringify(blind.notes))
    const stubborn = await cleanupProject(base.root, {
      listProcesses: async () => [{ pid: 4321, command: 'dotnet x.dll' }],
      kill: () => false,
    })
    assert.deepEqual(stubborn.killedProcesses, [])
    // 程序集不在发布目录里的 dotnet 不算本项目的：结束不了也不算残留
    assert.equal(stubborn.empty, true)
    fs.mkdirSync(path.join(base.e2e, '.e2e-runtime', 'backend'), { recursive: true })
    fs.writeFileSync(path.join(base.e2e, '.e2e-runtime', 'backend', 'x.dll'), '')
    const stubbornOurs = await cleanupProject(base.root, {
      listProcesses: async () => [{ pid: 4321, command: 'dotnet x.dll' }],
      kill: () => false,
    })
    assert.deepEqual(stubbornOurs.killedProcesses, [])
    assert.equal(stubbornOurs.empty, false)
    assert.ok(stubbornOurs.notes.some(note => note.includes('没能结束')), JSON.stringify(stubbornOurs.notes))
  } finally { base.cleanup() }
})

test('runInfraAction：status 只读；up 拉起；down 在有活轮次时提示但照样停，失败退出码 2', async () => {
  const HEALTHY = JSON.stringify([
    { Service: 'postgres', State: 'running', Health: 'healthy' },
    { Service: 'redis', State: 'running', Health: 'healthy' },
  ])
  const calls = []
  let psCalls = 0
  const runCompose = async args => {
    calls.push(args)
    // 第 1 次 ps（status）与第 2 次 ps（up 之前的检查）都还没有容器；up 之后的 ps 健康
    if (args[0] === 'ps') { psCalls += 1; return { ok: true, stdout: psCalls <= 2 ? '' : HEALTHY, stderr: '' } }
    return { ok: true, stdout: '', stderr: '' }
  }
  const status = await runInfraAction(parseInfraArgs(['infra']), { runCompose })
  assert.equal(status.exitCode, 0)
  assert.equal(status.output.state, 'absent')
  assert.deepEqual(calls.map(args => args[0]), ['ps'])

  const up = await runInfraAction(parseInfraArgs(['infra', 'up']), { runCompose, isPortBusy: async () => false, sleep: async () => {} })
  assert.equal(up.exitCode, 0)
  assert.equal(up.output.state, 'running')
  assert.equal(up.output.started, true)
  assert.equal(up.output.reused, false)
  assert.ok(calls.some(args => args[0] === 'up'))

  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-infra-down-'))
  try {
    writeRunLease(state, { projectKey: 'D:/other/e2e', pid: process.pid, runId: 'x', workers: 4, startedAt: new Date().toISOString() })
    const down = await runInfraAction(parseInfraArgs(['infra', 'down']), { runCompose, stateDir: state })
    assert.equal(down.exitCode, 0)
    assert.equal(down.output.stopped, true)
    assert.equal(down.output.purge, false)
    assert.deepEqual(calls.at(-1), ['down'])
    assert.ok(down.output.notes.some(note => note.includes('1 轮')), JSON.stringify(down.output.notes))
    await runInfraAction(parseInfraArgs(['infra', 'down', '--purge']), { runCompose, stateDir: state })
    assert.deepEqual(calls.at(-1), ['down', '-v'])
  } finally { fs.rmSync(state, { recursive: true, force: true }) }

  const failed = await runInfraAction(parseInfraArgs(['infra', 'down']), { runCompose: async () => ({ ok: false, stdout: '', stderr: 'daemon 下线了' }) })
  assert.equal(failed.exitCode, 2)
  assert.equal(failed.output.stopped, false)
  assert.match(failed.output.error, /daemon 下线了/)
})

test('env external：项目已被编排器隔离时移走 e2e.isolated.env（数据层改由手工配置决定）', async t => {
  const base = makeIsolationCapableBase()
  try {
    // 凭据文件只在 .e2e-runtime/ 被 git 忽略时才落盘：夹具里补一个最小的 git 仓库
    if (spawnSync('git', ['-C', base.e2e, 'init', '-q'], { windowsHide: true }).status !== 0) { t.skip('本机没有可用的 git，跳过'); return }
    fs.writeFileSync(path.join(base.e2e, '.gitignore'), '.e2e-runtime/\n')
    const runtimeDir = path.join(base.e2e, '.e2e-runtime')
    fs.mkdirSync(runtimeDir, { recursive: true })
    fs.writeFileSync(path.join(runtimeDir, 'e2e.isolated.env'), 'E2E_PG_HOST=127.0.0.1\nE2E_BACKEND_PORT=5110\n')
    const done = await main(['env', base.root, 'external', '--pg-host', '10.0.0.9', '--redis-host', '10.0.0.8'], { stdout: () => {} })
    assert.equal(fs.existsSync(path.join(runtimeDir, 'e2e.local.env')), true)
    // 留着它的话，HOST 来自手工配置、端口 / 口令 / 库名却还是共享实例的——半套配置；下次 start 会按手工外部模式重新生成
    assert.equal(fs.existsSync(path.join(runtimeDir, 'e2e.isolated.env')), false)
    assert.ok(done.warnings.some(warning => warning.includes('e2e.isolated.env')), JSON.stringify(done.warnings))
  } finally { base.cleanup() }
})

// ---- 4.2.1：机器卫生行透传、按项目耗时拆分、预检分级加固、全量提示现算 ----

test('probeMachineHygiene：底座没有机器卫生模块时静默跳过；有模块时借用它并把 JSON 原样带回；输出怪异不抛错', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-hygiene-'))
  try {
    const missing = await probeMachineHygiene(dir)
    assert.equal(missing.skipped, true)
    assert.ok(missing.reason.includes('机器卫生预检'))
    fs.mkdirSync(path.join(dir, 'env', 'lib'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'env', 'lib', 'machine-hygiene.mjs'), 'export const stub = true\n')
    const verdict = { skipped: false, loadHigh: true, busyRatio: 0.9, stray: [], lines: ['[预检] 机器卫生：CPU 基线 90%（2 秒窗口）'], message: '' }
    const ok = await probeMachineHygiene(dir, { capture: async () => ({ ok: true, stdout: JSON.stringify(verdict), stderr: '' }) })
    assert.deepEqual(ok, verdict)
    const bad = await probeMachineHygiene(dir, { capture: async () => ({ ok: true, stdout: 'not json', stderr: '' }) })
    assert.equal(bad.skipped, true)
    assert.ok(bad.reason.includes('JSON'))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('detectProject：机器卫生透传——高负载行进 warnings，没登记的 Playwright 进 blocking；本项目有轮次在跑时只提示', async () => {
  const base = makeIsolationCapableBase()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-hygiene-state-'))
  try {
    // 夹具没有机器卫生模块（默认探测）：跳过并留一条说明，不挡开跑
    const quiet = await detectProject(base.root, { stateDir: state, sharedInfraStatus: async () => ({ state: 'absent', ready: false, detail: '' }) })
    assert.equal(quiet.machineHygiene.skipped, true)
    assert.ok(quiet.notes.some(note => note.includes('机器卫生预检跳过')), JSON.stringify(quiet.notes))

    const hot = await detectProject(base.root, {
      stateDir: state,
      sharedInfraStatus: async () => ({ state: 'absent', ready: false, detail: '' }),
      machineHygiene: async () => ({
        skipped: false, loadHigh: true, busyRatio: 0.91, stray: [],
        lines: ['[预检] 机器卫生：CPU 基线 91%（2 秒窗口）——机器不空闲，界面用例容易因等待超时假失败', '  - PID 111 load.exe 占 9.9 核  C:\\tools\\load.exe --spin'],
        message: '',
      }),
    })
    assert.equal(hot.machineHygiene.loadHigh, true)
    assert.ok(hot.warnings.some(warning => warning.includes('[预检] 机器卫生')), JSON.stringify(hot.warnings))
    assert.equal(hot.blocking.filter(text => text.includes('机器卫生')).length, 0)

    const stray = {
      skipped: false, loadHigh: false, busyRatio: 0.08, lines: ['[预检] 机器卫生：CPU 基线 8%（2 秒窗口）'],
      stray: [{ pid: 4242, name: 'node.exe', commandLine: 'node cli.js test' }],
      message: '本套件上一轮的 Playwright 还在跑，新一轮会和它抢同一个测试库。它不经过 processes.json 的登记，需要先结束它再重试：\n  - PID 4242 node.exe  node cli.js test\n结束办法：Windows `taskkill /PID 4242 /T /F`。',
    }
    const blocked = await detectProject(base.root, { stateDir: state, sharedInfraStatus: async () => ({ state: 'absent', ready: false, detail: '' }), machineHygiene: async () => stray })
    assert.ok(blocked.blocking.some(text => text.includes('[预检] 机器卫生') && text.includes('taskkill /PID 4242')), JSON.stringify(blocked.blocking))

    // 本项目有存活的编排轮次在跑：它的 Playwright 是那一轮的子进程，只提示、不进阻断项
    const runsDir = path.join(base.e2e, '.e2e-runtime', 'orchestrator')
    fs.mkdirSync(path.join(runsDir, 'r1'), { recursive: true })
    const liveLog = path.join(runsDir, 'r1', 'output.log')
    fs.writeFileSync(liveLog, '')
    fs.writeFileSync(path.join(runsDir, 'r1', 'run.json'), JSON.stringify({ runId: 'r1', pid: process.pid, startedAt: new Date().toISOString(), finishedAt: null, channel: 'ts', args: [], logFile: liveLog }))
    const running = await detectProject(base.root, { stateDir: state, sharedInfraStatus: async () => ({ state: 'absent', ready: false, detail: '' }), machineHygiene: async () => stray })
    assert.equal(running.blocking.filter(text => text.includes('机器卫生')).length, 0)
    assert.ok(running.warnings.some(warning => warning.includes('不算残留')), JSON.stringify(running.warnings))
  } finally {
    base.cleanup()
    fs.rmSync(state, { recursive: true, force: true })
  }
})

test('extractPreflight：取机器卫生块与 env:up 失败块（含缩进行与「结束办法」）；PID 只取自失败块', () => {
  const log = [
    '[env:up] 第 1/6 步：预检',
    '[预检] Docker 正在运行',
    '[预检] 机器卫生：CPU 基线 91%（2 秒窗口）——机器不空闲，界面用例容易因等待超时假失败',
    '  最吃 CPU 的进程：',
    '  - PID 111 load.exe 占 9.9 核  C:\\tools\\load.exe --spin',
    '[预检] 服务端口空闲：5100、3100',
    '',
    '[env:up] 失败：本套件上一轮的 Playwright 还在跑，新一轮会和它抢同一个测试库。它不经过 processes.json 的登记，需要先结束它再重试：',
    '  - PID 2222 node.exe  node cli.js test',
    '结束办法：Windows `taskkill /PID 2222 /T /F`，其它平台 `kill 2222`。',
    '[env:up] 正在停掉已启动的服务……',
  ].join('\n')
  const preflight = extractPreflight(log)
  assert.deepEqual(preflight.hygieneLines, [
    '[预检] 机器卫生：CPU 基线 91%（2 秒窗口）——机器不空闲，界面用例容易因等待超时假失败',
    '  最吃 CPU 的进程：',
    '  - PID 111 load.exe 占 9.9 核  C:\\tools\\load.exe --spin',
  ])
  assert.equal(preflight.failureLines.length, 3)
  assert.deepEqual(preflight.pids, [2222])
  assert.deepEqual(extractPreflight('没有任何预检行'), { hygieneLines: [], failureLines: [], pids: [] })
})

// ---- web 入口闸：wait 的环境阶段发现管理后台入口模块转译错误就中止本轮 ----

/** 健康轮次的 web 日志（真机轮次抄来的，机器相关的端口换成通用写法）：configLoader 警告、Vite 横幅、Sass 弃用警告——写进文件时都带色码 */
const WEB_LOG_HEALTHY = [
  '\u001b[33m(!) Your Vite config uses features that are unsupported by `configLoader: \'native\'`, which is planned to become the default in a future major version of Vite:\u001b[39m',
  '  - `__dirname` (vite.config.ts:29:38). Use `import.meta.dirname` instead',
  'Set `VITE_CONFIG_NATIVE_IGNORE_WARNING=true` to suppress this warning.\u001b[33m(!)\u001b[39m',
  '',
  '  \u001b[32m1mVITE\u001b[22m v8.4.6  \u001b[2mready in \u001b[1m841\u001b[22m ms\u001b[39m',
  '',
  '  \u001b[36m➜\u001b[39m  \u001b[1mLocal\u001b[22m:   \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m',
  'DEPRECATION WARNING [import]: Sass @import rules are deprecated and will be removed in Dart Sass 3.0.0.',
  'More info and automated migrator: https://sass-lang.com/d/import',
  '',
  '  ╷',
  '2 │ @import \'./mixins\';',
  '  │         ^^^^^^^^^^',
  '  ╵',
  '    src\\styles\\index.scss 2:9  root stylesheet',
  '',
].join('\n')

/** Vite 8.4.6 转译失败的真实报错块（真机轮次抄来的，机器路径换成通用写法）：同一个错误打两遍——预热阶段的 (client) Pre-transform error 与浏览器请求到的 Internal server error */
const WEB_LOG_BROKEN_BODY = [
  "\u001b[2m22:24:49\u001b[22m \u001b[31m\u001b[1m[vite]\u001b[22m\u001b[39m \u001b[31m\u001b[2m(client)\u001b[22m\u001b[39m Pre-transform error: Transform failed with 1 error:",
  "",
  "[PARSE_ERROR] Expected `]` but found `,`",
  "    ╭─[ src/mock/data/manager/dict.ts:25:45 ]",
  "    │",
  " 25 │ export const mockDictTypeList: DictTypeItem[, = [",
  "    │                                             ┬  ",
  "    │                                             ╰── `]` expected",
  "────╯",
  "",
  "  Plugin: \u001b[35mvite:oxc\u001b[39m",
  "  File: \u001b[36mC:/proj/frontend/web/src/mock/data/manager/dict.ts\u001b[39m",
  "\u001b[2m22:24:50\u001b[22m \u001b[31m\u001b[1m[vite]\u001b[22m\u001b[39m \u001b[31mInternal server error: Transform failed with 1 error:",
  "",
  "[PARSE_ERROR] Expected `]` but found `,`",
  "    ╭─[ src/mock/data/manager/dict.ts:25:45 ]",
  "    │",
  " 25 │ export const mockDictTypeList: DictTypeItem[, = [",
  "    │                                             ┬  ",
  "    │                                             ╰── `]` expected",
  "────╯",
  "\u001b[39m",
  "  Plugin: \u001b[35mvite:oxc\u001b[39m",
  "  File: \u001b[36mC:/proj/frontend/web/src/mock/data/manager/dict.ts\u001b[39m",
  "      at transformWithOxc (file:///C:/proj/frontend/web/node_modules/vite/dist/node/chunks/node.js:18371:19)",
  "      at TransformPluginContext.transform (file:///C:/proj/frontend/web/node_modules/vite/dist/node/chunks/node.js:18451:26)",
  "      at TransformPluginContext.<anonymous> (file:///C:/proj/frontend/web/node_modules/vite/dist/node/chunks/node.js:35582:27)",
  "      at EnvironmentPluginContainer.transform (file:///C:/proj/frontend/web/node_modules/vite/dist/node/chunks/node.js:19894:51)",
  "      at async loadAndTransform (file:///C:/proj/frontend/web/node_modules/vite/dist/node/chunks/node.js:25033:26)",
  "      at async viteTransformMiddleware (file:///C:/proj/frontend/web/node_modules/vite/dist/node/chunks/node.js:25256:20)",
  '',
].join('\n')

/** 给一段 web 日志配上底座 startService 写的头行（时间可指定，默认比现在早 30 秒） */
const webLogWithHeader = (body, atMs = Date.now() - 30_000) =>
  `\n===== ${new Date(atMs).toISOString()} 启动 web：node vite.js --port 5173 --strictPort（cwd: C:\\proj\\frontend\\web）=====\n${body}`

/** web 入口闸的临时现场：本轮的 output.log、logs/web.log 与轮次记录；kill 换成只记下进程号的假实现 */
function makeGate({ output = '', webLog = null, startedAgoMs = 60_000, channel = 'ts' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-web-gate-'))
  const paths = e2ePaths(path.join(dir, 'e2e'))
  const logFile = path.join(dir, 'output.log')
  fs.writeFileSync(logFile, output)
  if (webLog !== null) {
    fs.mkdirSync(path.join(paths.runtimeDir, 'logs'), { recursive: true })
    fs.writeFileSync(path.join(paths.runtimeDir, 'logs', 'web.log'), webLog)
  }
  const run = { runId: 'r-gate', pid: deadPid(), startedAt: new Date(Date.now() - startedAgoMs).toISOString(), finishedAt: null, channel, args: [], logFile }
  const kills = []
  return { paths, run, kills, deps: { kill: pid => { kills.push(pid); return true } }, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

test('webTransformErrors：健康轮次的 web 日志（configLoader 警告、Vite 横幅、Sass 弃用帧）里没有转译错误', () => {
  assert.deepEqual(webTransformErrors(webLogWithHeader(WEB_LOG_HEALTHY)), [])
})

test('webTransformErrors：Vite 8 真实的报错块——位置取代码帧的 ╭─[…]（File: 行只有文件），消息是标题加 [PARSE_ERROR] 详情；同一个错误打两遍只算一条', () => {
  const expected = [
    { file: 'src/mock/data/manager/dict.ts', line: 25, column: 45, message: 'Transform failed with 1 error: [PARSE_ERROR] Expected `]` but found `,`' },
  ]
  assert.deepEqual(webTransformErrors(webLogWithHeader(WEB_LOG_BROKEN_BODY)), expected)
  // 真机轮次的 web.log 就是健康前缀接报错块
  assert.deepEqual(webTransformErrors(webLogWithHeader(`${WEB_LOG_HEALTHY}\n${WEB_LOG_BROKEN_BODY}`)), expected)
})

test('webTransformErrors：没有时刻前缀、AM/PM 时刻、(client) 标签、File: 带行列 / 只有路径、消息里自带位置（At file: / ╭─[…]）都认；同一位置只留一条', () => {
  const noStamp = [
    '[vite] Internal server error: Failed to resolve import "@/x" from "src/a.ts". Does the file exist?',
    '  Plugin: vite:import-analysis',
    '  File: C:/proj/frontend/web/src/a.ts',
    '',
  ].join('\n')
  assert.deepEqual(webTransformErrors(noStamp), [
    { file: 'C:/proj/frontend/web/src/a.ts', line: null, column: null, message: 'Failed to resolve import "@/x" from "src/a.ts". Does the file exist?' },
  ])
  assert.deepEqual(webTransformErrors('5:10:05 PM [vite] Internal server error: boom'), [{ file: '', line: null, column: null, message: 'boom' }])
  assert.deepEqual(webTransformErrors('10:05:00 [vite] (server) Pre-transform error: boom'), [{ file: '', line: null, column: null, message: 'boom' }])
  assert.deepEqual(webTransformErrors('error when starting dev server: listen EADDRINUSE'), [{ file: '', line: null, column: null, message: 'listen EADDRINUSE', startup: true }])
  const positioned = ['[vite] Internal server error: boom', '  Plugin: vite:oxc', '  File: C:/proj/frontend/web/src/a.ts:12:5', ''].join('\n')
  assert.deepEqual(webTransformErrors(positioned), [{ file: 'C:/proj/frontend/web/src/a.ts', line: 12, column: 5, message: 'boom' }])
  const atFile = ['[vite] Internal server error: Parse failure: boom', 'At file: /src/x.ts:3:7', ''].join('\n')
  assert.deepEqual(webTransformErrors(atFile), [{ file: '/src/x.ts', line: 3, column: 7, message: 'Parse failure: boom' }])
  // 原生解析器的诊断：触发行自己带 PARSE_ERROR，位置在下一行的 ╭─[…] 里
  const native = webTransformErrors(['× Expected ] but found ,', ',[PARSE_ERROR]', ' ╭─[src/mock/data/manager/dict.ts:12:5]', ''].join('\n'))
  assert.equal(native.length, 1)
  assert.deepEqual({ file: native[0].file, line: native[0].line, column: native[0].column }, { file: 'src/mock/data/manager/dict.ts', line: 12, column: 5 })
  assert.ok(native[0].message.includes('PARSE_ERROR'))
  // 浏览器重试会把同一个错误再打一遍：同一位置只算一条，位置不同各算各的
  const errors = webTransformErrors([WEB_LOG_BROKEN_BODY, WEB_LOG_BROKEN_BODY, WEB_LOG_BROKEN_BODY.replaceAll('dict.ts:25:45', 'dict.ts:40:9')].join('\n'))
  assert.deepEqual(errors.map(e => `${e.line}:${e.column}`), ['25:45', '40:9'])
})

test('webGateFailureLines：沿用 env:up 失败块的形状——extractPreflight 整块取出；进程没结束时带 PID 与手动结束的办法', () => {
  const errors = webTransformErrors(webLogWithHeader(WEB_LOG_BROKEN_BODY))
  const killed = webGateFailureLines(errors, { pid: 4520 })
  assert.ok(killed[0].startsWith('[env:up] 失败：web 入口模块转译错误'))
  assert.equal(killed[1], '  - src/mock/data/manager/dict.ts:25:45  Transform failed with 1 error: [PARSE_ERROR] Expected `]` but found `,`')
  assert.equal(killed.length, 3)
  assert.deepEqual(extractPreflight(killed.join('\n')), { hygieneLines: [], failureLines: killed, pids: [] })
  const stuck = webGateFailureLines(errors, { pid: 4520, killed: false })
  assert.deepEqual(extractPreflight(stuck.join('\n')).pids, [4520])
  assert.ok(stuck.at(-1).includes('taskkill /PID 4520 /T /F'))
})

/** Vite 8 的 command-lock 报错块（真机轮次 20261229-152230 抄来的，机器路径换成通用写法）：另一个 Vite dev 占着同一工程，底座起的管理后台没起来——不是转译错误 */
const WEB_LOG_LOCK_BODY = [
  '\u001b[31merror when starting dev server:',
  '  Plugin: \u001b[35mvite:command-lock\u001b[31m',
  '  Error: Found another Vite dev process for this project at http://localhost:3130/ (PID 28220).',
  '  Pass --bypass-lock to bypass this check.',
  '    plugin: \'vite:command-lock\',',
  '',
].join('\n')

test('webGateFailureLines：另一个 Vite dev 占着本工程（command-lock）——首行是「开发服务器启动失败」，结束办法点名那个进程、不说修文件', () => {
  // 2026-12-29 真实项目：闸两次命中上一轮残留的 Vite，文案却叫人「修掉上面点名的文件」——点名的其实是个进程号
  const errors = webTransformErrors(webLogWithHeader(WEB_LOG_LOCK_BODY))
  assert.equal(errors.length, 1)
  assert.equal(errors[0].startup, true)
  assert.deepEqual(webGateKind(errors), { kind: 'lock', lockPid: 28220 })
  const lines = webGateFailureLines(errors, { pid: 999 })
  assert.ok(lines[0].startsWith('[env:up] 失败：web 开发服务器启动失败'), lines[0])
  assert.ok(lines[1].includes('(PID 28220)'), lines[1])
  assert.ok(lines.at(-1).includes('taskkill /PID 28220 /T /F') && lines.at(-1).includes('kill 28220'), lines.at(-1))
  assert.ok(!lines.join('\n').includes('修掉上面点名的文件'), lines.join('\n'))
  // 形状还是 env:up 的失败块：report 整块取出
  const { failureLines, pids } = extractPreflight(lines.join('\n'))
  assert.deepEqual(failureLines, lines)
  assert.deepEqual(pids, [28220])
  // 本轮进程没能结束时：先结束本轮，再结束那个残留的 dev
  const stuck = webGateFailureLines(errors, { pid: 999, killed: false })
  assert.ok(stuck.some(line => line.includes('本轮进程 PID 999 没能结束')))
  assert.ok(stuck.at(-1).includes('taskkill /PID 999 /T /F') && stuck.at(-1).includes('PID 28220') && !stuck.at(-1).includes('修掉'), stuck.at(-1))
})

test('webGateFailureLines：开发服务器起不来的其它原因（端口被占）——也叫「开发服务器启动失败」、按提示处理；转译错误的标记与文案不变', () => {
  const errors = webTransformErrors(webLogWithHeader('error when starting dev server: listen EADDRINUSE\n'))
  assert.deepEqual(webGateKind(errors), { kind: 'generic', lockPid: null })
  const lines = webGateFailureLines(errors, { pid: 999 })
  assert.ok(lines[0].startsWith('[env:up] 失败：web 开发服务器启动失败'), lines[0])
  assert.ok(lines.at(-1).includes('按上面提示处理好管理后台的启动问题'), lines.at(-1))
  assert.ok(!lines.at(-1).includes('修掉上面点名的文件'))
  const broken = webTransformErrors(webLogWithHeader(WEB_LOG_BROKEN_BODY))
  assert.deepEqual(webGateKind(broken), { kind: 'file', lockPid: null })
  const file = webGateFailureLines(broken, { pid: 1 })
  assert.ok(file[0].startsWith('[env:up] 失败：web 入口模块转译错误'))
  assert.ok(file.at(-1).includes('修掉上面点名的文件'))
})

test('enforceWebGate：环境阶段本轮 web 日志出现转译错误 → 追加失败块并结束本轮进程；重复轮询只再试结束、不重复追加', async () => {
  const site = makeGate({
    output: '[test:isolated] 第 1 步：拉起环境\n[env:up] 第 5/6 步：启动管理后台（web）\n[web] 预热未完成（locator.waitFor: Timeout 55000ms exceeded.',
    webLog: webLogWithHeader(WEB_LOG_BROKEN_BODY),
  })
  try {
    assert.equal(await enforceWebGate(site.paths, site.run, site.deps), true)
    assert.deepEqual(site.kills, [site.run.pid])
    const mark = '[env:up] 失败：web 入口模块转译错误'
    const output = fs.readFileSync(site.run.logFile, 'utf8')
    assert.equal(output.split(mark).length - 1, 1)
    const { failureLines } = extractPreflight(output)
    assert.ok(failureLines[0].startsWith(mark))
    assert.ok(failureLines.some(line => line.includes('src/mock/data/manager/dict.ts:25:45')))
    // 上次没结束掉进程：再轮询到时只再试一次结束
    assert.equal(await enforceWebGate(site.paths, site.run, site.deps), true)
    assert.deepEqual(site.kills, [site.run.pid, site.run.pid])
    assert.equal(fs.readFileSync(site.run.logFile, 'utf8').split(mark).length - 1, 1)
  } finally { site.cleanup() }
})

test('enforceWebGate：测试已开始、已有退出码、上一轮的 web.log、接在旧日志后面的旧报错、没有日志、健康日志、Python 通道——都不动', async () => {
  const started = '[test:isolated] 第 1 步：拉起环境\n[env:up] 第 5/6 步：启动管理后台（web）\n'
  const broken = webLogWithHeader(WEB_LOG_BROKEN_BODY)
  const cases = [
    { output: `${started}[test:isolated] 第 1 步用时：2 分\n[test:isolated] 第 2 步：playwright test --project=admin`, webLog: broken },
    { output: `${started}[test:isolated] Playwright 退出码：1`, webLog: broken },
    // 头行早于这一轮开始：是上一轮留下的
    { output: started, webLog: webLogWithHeader(WEB_LOG_BROKEN_BODY, Date.now() - 10 * 60_000) },
    // 改名失败时底座接着往旧文件里追加：旧头之后是上一轮的报错，新头之后才是本轮的
    { output: started, webLog: `${webLogWithHeader(WEB_LOG_BROKEN_BODY, Date.now() - 10 * 60_000)}${webLogWithHeader('  VITE v8.4.6  ready in 841 ms\n')}` },
    { output: started, webLog: null },
    { output: started, webLog: webLogWithHeader(WEB_LOG_HEALTHY) },
    // 最后一行还没写完（没有换行）：这次轮询不动，等它写完
    { output: started, webLog: webLogWithHeader('22:24:49 [vite] Internal server error: Transform failed wi') },
    { output: started, webLog: broken, channel: 'python' },
  ]
  for (const [index, info] of cases.entries()) {
    const site = makeGate(info)
    try {
      assert.equal(await enforceWebGate(site.paths, site.run, site.deps), false, `第 ${index + 1} 种`)
      assert.deepEqual(site.kills, [])
      assert.equal(fs.readFileSync(site.run.logFile, 'utf8'), info.output)
    } finally { site.cleanup() }
  }
})

test('nextStepOf：被 web 入口闸中止的轮次——先 cleanup，修点名的文件、过静态检查，再重新 start', () => {
  const lines = webGateFailureLines(webTransformErrors(webLogWithHeader(WEB_LOG_BROKEN_BODY)), { pid: 1 })
  const next = nextStepOf({ verdict: 'error', preflight: extractPreflight(lines.join('\n')), reportAvailable: false })
  assert.ok(next.includes('web 入口闸'))
  assert.ok(next.includes('cleanup'))
  assert.ok(next.includes('重新 start'))
})

test('enforceWebGate：另一个 Vite dev 占着本工程的报错块同样中止本轮；标记是「开发服务器启动失败」，重复轮询不重复追加', async () => {
  const site = makeGate({
    output: '[test:isolated] 第 1 步：拉起环境\n[env:up] 第 5/6 步：启动管理后台（web）\n',
    webLog: webLogWithHeader(WEB_LOG_LOCK_BODY),
  })
  try {
    assert.equal(await enforceWebGate(site.paths, site.run, site.deps), true)
    assert.deepEqual(site.kills, [site.run.pid])
    const mark = '[env:up] 失败：web 开发服务器启动失败'
    assert.equal(fs.readFileSync(site.run.logFile, 'utf8').split(mark).length - 1, 1)
    // 上次没结束掉进程：再轮询到时只再试一次结束
    assert.equal(await enforceWebGate(site.paths, site.run, site.deps), true)
    assert.deepEqual(site.kills, [site.run.pid, site.run.pid])
    assert.equal(fs.readFileSync(site.run.logFile, 'utf8').split(mark).length - 1, 1)
  } finally { site.cleanup() }
})

test('nextStepOf：web 入口闸的三类——锁按 PID 结束、启动失败按提示、转译错误修文件；被 cleanup 结束的轮次不当故障', () => {
  const ofLines = lines => nextStepOf({ verdict: 'error', preflight: extractPreflight(lines.join('\n')), reportAvailable: false })
  const lock = ofLines(webGateFailureLines(webTransformErrors(webLogWithHeader(WEB_LOG_LOCK_BODY)), { pid: 1 }))
  assert.ok(lock.includes('web 入口闸') && lock.includes('PID 28220') && lock.includes('taskkill /PID 28220 /T /F') && lock.includes('重新 start'), lock)
  assert.ok(!lock.includes('修掉'), lock)
  const generic = ofLines(webGateFailureLines(webTransformErrors(webLogWithHeader('error when starting dev server: listen EADDRINUSE\n')), { pid: 1 }))
  assert.ok(generic.includes('开发服务器起不来') && generic.includes('cleanup') && !generic.includes('修掉'), generic)
  // 不是闸的失败块：交给别的分支
  assert.equal(webGateNextStep(''), null)
  assert.equal(webGateNextStep('[env:up] 失败：清空后端发布目录失败'), null)
  // cleanup 先结束了这一轮：日志里有标记，下一步不说「看 logTail 排障」，也不补 H5 的缺口
  const killed = nextStepOf({ verdict: 'error', reportAvailable: false, meta: { mpRuntime: 'h5' }, logTail: ['[env:up] 第 4/6 步：发布并启动后端', '[orchestrator] 本轮在 cleanup 里被结束（PID 4321）——不是故障；要结果就重新 start。'] })
  assert.ok(killed.includes('被 cleanup 主动结束') && killed.includes('重新 start'), killed)
  assert.ok(!killed.includes('不要用 --force') && !killed.includes('H5'), killed)
})

test('killRunTree：结束一轮的进程树（拿一个 detached 的哑进程当这一轮）', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' })
  child.unref()
  try {
    assert.equal(isAlive(child.pid), true)
    assert.equal(killRunTree(child.pid), true)
    for (let i = 0; i < 50 && isAlive(child.pid); i++) await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(isAlive(child.pid), false)
  } finally {
    try { child.kill('SIGKILL') } catch { /* 已经结束 */ }
  }
})

test('main wait：环境阶段入口模块转译错误 → 闸中止本轮，wait 以「环境失败」结束并点名文件与行', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-wait-gate-'))
  // 最小 TS 底座夹具 + 一个真实的哑进程当这一轮的进程：闸的 kill 负责真的结束它
  fs.mkdirSync(path.join(root, 'e2e', 'env'), { recursive: true })
  fs.writeFileSync(path.join(root, 'e2e', 'env', 'e2e-env.mjs'), '')
  const paths = e2ePaths(path.join(root, 'e2e'))
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' })
  child.unref()
  const runId = '20261228-211500'
  const logFile = path.join(paths.runsDir, runId, 'output.log')
  fs.mkdirSync(path.join(paths.runsDir, runId), { recursive: true })
  fs.writeFileSync(path.join(paths.runsDir, runId, 'run.json'), JSON.stringify({
    runId, pid: child.pid, startedAt: new Date().toISOString(), finishedAt: null, channel: 'ts', args: [], logFile, cwd: paths.e2eDir,
  }))
  fs.writeFileSync(logFile, '[test:isolated] 第 1 步：拉起环境\n[env:up] 第 5/6 步：启动管理后台（web）\n')
  fs.mkdirSync(path.join(paths.runtimeDir, 'logs'), { recursive: true })
  // 真实顺序是先起轮次、再在环境阶段启动 web：日志头行的时间要在轮次开始之后（早于开始 5 秒以上算上一轮的）
  fs.writeFileSync(path.join(paths.runtimeDir, 'logs', 'web.log'), webLogWithHeader(WEB_LOG_BROKEN_BODY, Date.now()))
  const exitCodeBefore = process.exitCode
  try {
    const status = await main(['wait', root, '--run-id', runId, '--interval', '1', '--timeout', '30'], {
      stdout: () => {},
      webGate: (waitPaths, waitRun) => enforceWebGate(waitPaths, waitRun, { kill: () => { child.kill(); return true } }),
    })
    assert.equal(status.state, 'finished')
    assert.equal(status.verdict, 'error')
    assert.ok(status.logTail[0].startsWith('[env:up] 失败：web 入口模块转译错误'), JSON.stringify(status.logTail))
    assert.ok(status.logTail.some(line => line.includes('src/mock/data/manager/dict.ts:25:45')))
    assert.ok(nextStepOf(status).includes('web 入口闸'))
    assert.equal(process.exitCode, 1)
  } finally {
    process.exitCode = exitCodeBefore
    try { child.kill('SIGKILL') } catch { /* 已经结束 */ }
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('summarizeResults：按项目累计用例耗时与起止——重试也算、duration>0 才计、缺 startTime 不参与起止', () => {
  const report = {
    stats: { startTime: '2026-12-13T12:00:00.000Z', duration: 1000, expected: 2, skipped: 1, unexpected: 0, flaky: 0 },
    suites: [{
      file: 'a.spec.ts',
      specs: [
        { title: 'X-001: a', tests: [{ projectName: 'admin', status: 'expected', results: [
          { duration: 100, startTime: '2026-12-13T12:00:01.000Z' },
          { duration: 50, startTime: '2026-12-13T12:00:05.000Z' },
        ] }] },
        { title: 'X-002: b', tests: [{ projectName: 'admin', status: 'skipped', annotations: [], results: [{ duration: 0, startTime: '2026-12-13T12:00:02.000Z' }] }] },
        { title: 'X-003: c', tests: [{ projectName: 'minigram', status: 'expected', results: [{ duration: 10 }] }] },
      ],
    }],
  }
  const { projectTiming } = summarizeResults(report, { rootDir: 'D:/e2e' })
  assert.deepEqual(projectTiming.admin, { executed: 2, durationMs: 150, firstStart: Date.parse('2026-12-13T12:00:01.000Z'), lastEnd: Date.parse('2026-12-13T12:00:05.050Z') })
  assert.deepEqual(projectTiming.minigram, { executed: 1, durationMs: 10, firstStart: null, lastEnd: null })
})

test('结果附录按项目表：TS 通道带用例耗时 / 占比 / 起止三列，Python 通道保持原表', () => {
  const base = {
    output: { summary: { passed: 3, failed: 0, skipped: 0, flaky: 0, didNotRun: 0 }, envExitCode: 0 },
    risk: classifyRisk({}),
    run: { runId: 'r', startedAt: '2026-12-13T12:00:00.000Z', args: [] },
    results: {
      projects: { admin: { passed: 2, failed: 0, skipped: 0, flaky: 0 }, minigram: { passed: 1, failed: 0, skipped: 0, flaky: 0 } },
      failures: [],
      skipped: [],
    },
  }
  const timings = {
    totalMs: 100_000, envSetupMs: 10_000, playwrightMs: 80_000, teardownMs: 10_000, actualWorkers: 4,
    projects: [
      { project: 'admin', executed: 2, durationMs: 60_000, share: 0.75, startOffsetMs: 0, endOffsetMs: 60_000 },
      { project: 'minigram', executed: 1, durationMs: 20_000, share: 0.25, startOffsetMs: 20_000, endOffsetMs: 40_000 },
    ],
  }
  const ts = renderResultsMarkdown({ ...base, timings })
  assert.ok(ts.includes('| admin | 2 | 0 | 0 | 0 | 1 分 0.0 秒 | 75% | 0.0 秒 ~ 1 分 0.0 秒 |'), ts.split('\n').find(line => line.startsWith('| admin')))
  assert.ok(ts.includes('| minigram | 1 | 0 | 0 | 0 | 20.0 秒 | 25% | 20.0 秒 ~ 40.0 秒 |'))
  const py = renderResultsMarkdown({ ...base, timings, channel: 'python', meta: {} })
  assert.ok(py.includes('| 阶段 | 通过 | 失败 | 跳过 | 偶发 |'))
  assert.ok(!py.includes('| 用例耗时 |'))
})

test('countPlaywrightTests：解析 --list 的 Total 行；cli 不在或输出怪异时 null', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-list-'))
  try {
    assert.equal(await countPlaywrightTests(dir), null)
    fs.mkdirSync(path.join(dir, 'node_modules', '@playwright', 'test'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'node_modules', '@playwright', 'test', 'cli.js'), '// stub')
    const total = await countPlaywrightTests(dir, { capture: async () => ({ ok: true, stdout: 'Listing 6 tests...\nTotal: 704 tests in 135 files', stderr: '' }) })
    assert.equal(total, 704)
    const bad = await countPlaywrightTests(dir, { capture: async () => ({ ok: false, stdout: '', stderr: 'boom' }) })
    assert.equal(bad, null)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('lastFullRun：只认跑完的全量轮次，优先同模板版本，兜底取最近开始的全量', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-lastfull-'))
  try {
    const runsDir = path.join(dir, '.e2e-runtime', 'orchestrator')
    const makeRun = (id, args, startedAt, logAgeMs, meta) => {
      fs.mkdirSync(path.join(runsDir, id), { recursive: true })
      const logFile = path.join(runsDir, id, 'output.log')
      fs.writeFileSync(logFile, 'x')
      const at = new Date(Date.parse(startedAt) + logAgeMs)
      fs.utimesSync(logFile, at, at)
      fs.writeFileSync(path.join(runsDir, id, 'run.json'), JSON.stringify({ runId: id, pid: 1, startedAt, finishedAt: null, channel: 'ts', args, logFile }))
      if (meta) fs.writeFileSync(path.join(runsDir, id, 'meta.json'), JSON.stringify(meta))
    }
    makeRun('r-full-old', ['--workers=4'], '2026-12-23T10:00:00.000Z', 600_000, { mpRuntime: 'wechat', templates: { admin: '0.0.81' } })
    makeRun('r-full-new', ['--workers=2'], '2026-12-23T11:00:00.000Z', 300_000, { mpRuntime: 'h5', templates: { admin: '0.0.90' } })
    makeRun('r-subset', ['--grep=BIZ', '--project=admin'], '2026-12-23T12:00:00.000Z', 60_000, { templates: { admin: '0.0.90' } })
    // 优先同模板版本（0.0.81 → r-full-old）
    const picked = lastFullRun(dir, '0.0.81')
    assert.equal(picked.runId, 'r-full-old')
    assert.equal(picked.totalMs, 600_000)
    assert.equal(picked.mpRuntime, 'wechat')
    // 没有同模板版本的：取最近开始的全量（子集轮不算）
    assert.equal(lastFullRun(dir, '0.0.99').runId, 'r-full-new')
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-lastfull-empty-'))
    try { assert.equal(lastFullRun(empty, null), null) } finally { fs.rmSync(empty, { recursive: true, force: true }) }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('checkBeforeStart：全量提示现算——条数来自 --list 收集数、耗时取上一轮全量归档；取不到就不写数字', async () => {
  const detected = {
    channel: 'ts', e2eDir: 'D:/proj/e2e', blocking: [], warnings: [], notes: [],
    leftovers: { empty: true }, isolation: { enabled: true }, template: { version: '0.0.81' },
  }
  const options = { command: 'start', projectRoot: 'D:/proj', grep: [], project: [], passthrough: [] }
  const deps = {
    detect: async () => detected,
    countTests: async () => 704,
    lastFull: async () => ({ runId: '20261223-100000', totalMs: 1_900_000, mpRuntime: 'wechat', templateVersion: '0.0.81' }),
  }
  const { hints, discoveredTotal } = await checkBeforeStart('D:/proj', options, deps)
  const hint = hints.find(item => item.includes('这一轮是全量'))
  assert.ok(hint.includes('底座收集 704 条用例'), hint)
  assert.ok(hint.includes('只在微服务里才成立的用例带原因跳过'), hint)
  assert.ok(hint.includes('上一轮全量（20261223-100000，模板 0.0.81）整轮 31 分 40.0 秒、微信运行时'), hint)
  assert.equal(discoveredTotal, 704)
  // --list 与归档都取不到：不写数字，也不假装知道规模
  const sparse = await checkBeforeStart('D:/proj', options, { detect: async () => detected, countTests: async () => null, lastFull: async () => null })
  const sparseHint = sparse.hints.find(item => item.includes('这一轮是全量'))
  assert.ok(sparseHint.includes('规模与耗时随模板版本变'), sparseHint)
  assert.ok(!/\d{2,}\s*条/.test(sparseHint), sparseHint)
  assert.equal(sparse.discoveredTotal, null)
  // 上一轮的运行时照归档如实带出（H5 轮就写 H5）
  const h5 = await checkBeforeStart('D:/proj', options, {
    detect: async () => ({ ...detected, template: { version: '0.0.90' } }),
    countTests: async () => 700,
    lastFull: async () => ({ runId: 'r-h5', totalMs: 600_000, mpRuntime: 'h5', templateVersion: '0.0.81' }),
  })
  assert.ok(h5.hints.find(item => item.includes('上一轮全量（r-h5')).includes('H5'))
})

test('checkBeforeStart：lastFull 不注入时走默认的同步 lastFullRun——没有上一轮全量归档（返回 null）不崩；同步抛错、同步返回对象都兜住', async () => {
  // 2026-12-28 真实项目暴露：第一次不带 --grep / --project 的全量 start 必崩——lastFullRun 是同步函数，
  // 没有归档时返回 null，原实现直接对它 .catch（Cannot read properties of null）；上面的用例注入的都是 async 假函数，没测到
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-first-full-'))
  try {
    const detected = { channel: 'ts', e2eDir: empty, blocking: [], warnings: [], notes: [], leftovers: { empty: true }, isolation: { enabled: true } }
    const options = { command: 'start', projectRoot: 'D:/proj', grep: [], project: [], passthrough: [] }
    const { hints, discoveredTotal } = await checkBeforeStart('D:/proj', options, { detect: async () => detected, countTests: async () => null })
    const hint = hints.find(item => item.includes('这一轮是全量'))
    assert.ok(hint.includes('规模与耗时随模板版本变'), hint)
    assert.ok(!hint.includes('上一轮全量'), hint)
    assert.equal(discoveredTotal, null)
    // 同步抛错：提示里照样不写耗时，不往上抛
    const thrown = await checkBeforeStart('D:/proj', options, { detect: async () => detected, countTests: async () => null, lastFull: () => { throw new Error('meta.json 坏了') } })
    assert.ok(!thrown.hints.some(item => item.includes('上一轮全量')))
    // 同步返回对象：耗时照常带出
    const syncHit = await checkBeforeStart('D:/proj', options, { detect: async () => detected, countTests: async () => null, lastFull: () => ({ runId: 'r-sync', totalMs: 60_000, mpRuntime: 'h5' }) })
    assert.ok(syncHit.hints.some(item => item.includes('上一轮全量（r-sync') && item.includes('H5')))
  } finally { fs.rmSync(empty, { recursive: true, force: true }) }
})

test('checkBeforeStart：本项目还有轮次在跑时带不带 --force 都拒绝；管理后台工程有另一个 Vite dev 也拒绝；别的残留 --force 照旧能越', async () => {
  const leftovers = { empty: false, runningRuns: ['20261229-151712'], liveProcesses: [], ports: [], containers: [] }
  const base = { channel: 'ts', e2eDir: 'D:/proj/e2e', blocking: [], warnings: [], notes: [], leftovers }
  const options = { command: 'start', projectRoot: 'D:/proj', grep: ['BIZ-X'], project: ['admin'], passthrough: [] }
  // 2026-12-29 真实项目暴露：执行者在上一轮还活着时带 --force 又起了一轮，两轮并发改同一份进程登记，留下谁也停不到的孤儿进程
  await assert.rejects(checkBeforeStart('D:/proj', options, { detect: async () => base }), /还在跑（20261229-151712）[\s\S]*--force 越不过/)
  await assert.rejects(checkBeforeStart('D:/proj', { ...options, force: true }, { detect: async () => base }), /还在跑（20261229-151712）/)
  const lock = { ...base, leftovers: { empty: true }, viteDevLocks: [{ pid: 28220, url: 'http://localhost:3130/' }] }
  await assert.rejects(checkBeforeStart('D:/proj', { ...options, force: true }, { detect: async () => lock }), /另一个 Vite dev 在跑（PID 28220，http:\/\/localhost:3130\/）[\s\S]*--force 越不过/)
  // 端口 / 登记进程这类别的残留：--force 照旧越过
  const portsOnly = { ...base, leftovers: { ...leftovers, runningRuns: [], ports: ['后端 5100'] } }
  const forced = await checkBeforeStart('D:/proj', { ...options, force: true }, { detect: async () => portsOnly })
  assert.ok(Array.isArray(forced.hints))
  await assert.rejects(checkBeforeStart('D:/proj', options, { detect: async () => portsOnly }), /开跑前先清理残留/)
})

test('checkBeforeStart：只跑后台、开发者工具没就绪、又没选 H5——提示底座起环境仍会启动小程序；只给 --project 的是该项目的全量', async () => {
  const detected = {
    channel: 'ts', e2eDir: 'D:/proj/e2e', blocking: [], warnings: [], notes: [], leftovers: { empty: true },
    layout: { minigram: 'frontend/minigram' }, mpRuntime: { requested: 'auto' },
    prerequisites: { wechatDevtools: { state: 'error' } },
  }
  const options = { command: 'start', projectRoot: 'D:/proj', grep: [], project: ['admin'], passthrough: [] }
  const hintsOf = async (det, opt) => (await checkBeforeStart('D:/proj', opt, { detect: async () => det, countTests: async () => null })).hints
  // 2026-12-29 真实项目：--project=admin 不带 h5 时编排器放行，底座起环境仍探测开发者工具并停在那一步
  const hints = await hintsOf(detected, options)
  const hint = hints.find(item => item.includes('仍会启动小程序'))
  assert.ok(hint.includes('--mp-runtime h5'), hint)
  const scope = hints.find(item => item.includes('只给了 --project'))
  assert.ok(scope.includes('没点名的项目') && scope.includes('范围与环境'), scope)
  assert.equal((await hintsOf(detected, { ...options, mpRuntime: 'h5' })).some(item => item.includes('仍会启动小程序')), false)
  assert.equal((await hintsOf({ ...detected, mpRuntime: { requested: 'h5' } }, options)).some(item => item.includes('仍会启动小程序')), false)
  assert.equal((await hintsOf({ ...detected, prerequisites: { wechatDevtools: { state: 'ok' } } }, options)).some(item => item.includes('仍会启动小程序')), false)
  assert.equal((await hintsOf({ ...detected, prerequisites: { wechatDevtools: null } }, options)).some(item => item.includes('仍会启动小程序')), false)
  assert.equal((await hintsOf({ ...detected, layout: {} }, options)).some(item => item.includes('仍会启动小程序')), false)
  assert.equal((await hintsOf(detected, { ...options, project: ['admin', 'minigram'] })).some(item => item.includes('仍会启动小程序')), false)
  // 带 --grep 的是子集，不给「自己的全量」那条；全量（都不带）也不给
  assert.equal((await hintsOf(detected, { ...options, grep: ['BIZ'] })).some(item => item.includes('只给了 --project')), false)
  assert.equal((await hintsOf(detected, { ...options, project: [] })).some(item => item.includes('只给了 --project')), false)
})

test('listViteDevLocks：只认 command=dev、root 是这个 web 目录、进程还活着的记录；目录不存在或文件坏了都当没有', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-vite-lock-'))
  try {
    const web = path.join(tmp, 'frontend', 'web')
    assert.deepEqual(listViteDevLocks(web), [])
    const lockDir = path.join(web, 'node_modules', '.vite', 'lock')
    fs.mkdirSync(lockDir, { recursive: true })
    const write = (name, record) => fs.writeFileSync(path.join(lockDir, name), JSON.stringify(record))
    write('a.json', { command: 'dev', root: web, configFile: path.join(web, 'vite.config.ts'), mode: 'development', pid: 111, urls: { local: ['http://localhost:3000/'], network: [] } })
    write('b.json', { command: 'dev', root: web, pid: 222, urls: null })
    write('c.json', { command: 'build', root: web, pid: 111 })
    write('d.json', { command: 'dev', root: path.join(tmp, 'other-web'), pid: 111 })
    write('e.json', { command: 'dev', pid: 111 })
    fs.writeFileSync(path.join(lockDir, 'f.json'), '{not json')
    assert.deepEqual(listViteDevLocks(web, { isAlive: pid => pid === 111 }), [{ pid: 111, url: 'http://localhost:3000/' }])
    // 记录的进程已退出（Vite 还没来得及清）：不算
    assert.deepEqual(listViteDevLocks(web, { isAlive: pid => pid === 222 }), [{ pid: 222, url: null }])
    assert.deepEqual(listViteDevLocks(web, { isAlive: () => false }), [])
    // Vite 记录里的 root 是正斜杠；Windows 下路径不分大小写
    write('g.json', { command: 'dev', root: web.replace(/\\/g, '/').toUpperCase(), pid: 111 })
    assert.equal(listViteDevLocks(web, { isAlive: pid => pid === 111 }).length, process.platform === 'win32' ? 2 : 1)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
})

test('matchProjectProcesses：只挑底座为这个项目起的服务进程——发布目录里的程序集名的 dotnet、node + 微信接口桩、带 --strictPort 的前端 dev、e2e 下的 Playwright；使用者自己的 dev、排障的 shell、别的项目、自己都不挑', () => {
  const root = path.resolve('D:/proj')
  const e2e = path.join(root, 'e2e')
  const web = path.join(root, 'frontend', 'web')
  const mini = path.resolve('D:/other/frontend/minigram')
  const options = { dllNames: ['Proj.Admin.APIService.dll', 'Proj.Credential.API.dll', 'Newtonsoft.Json.dll'], e2eDir: e2e, minigramDir: mini }
  // 启动形态抄自真实项目的进程清单（底座 lib/services.mjs）：后端 / Service 以发布目录为 cwd、参数只有裸的程序集名
  const list = [
    { pid: 101, command: 'dotnet Proj.Admin.APIService.dll' },
    { pid: 102, command: '"C:\\Program Files\\dotnet\\dotnet.exe" Proj.Credential.API.dll' },
    { pid: 103, command: `node ${root}\\e2e\\env\\lib\\wechat-stub.mjs` },
    { pid: 104, command: `"C:\\Program Files\\nodejs\\node.exe" ${web}\\node_modules\\vite\\bin\\vite.js --port 3100 --strictPort` },
    { pid: 105, command: `node ${mini}\\node_modules\\.bin\\..\\@dcloudio\\vite-plugin-uni\\bin\\uni.js --port 5323 --strictPort` },
    { pid: 113, command: `node ${root}\\e2e\\node_modules\\playwright\\lib\\worker\\workerProcessEntry.js` },
    { pid: 114, command: `node ${root}\\e2e\\node_modules\\@playwright\\test\\cli.js test --project=admin --workers=4` },
    { pid: 116, command: `dotnet ${root}\\e2e\\.e2e-runtime\\backend\\Proj.Admin.APIService.dll` },
    // 使用者自己的 npm run dev（不带 --strictPort）、IDE 的构建、MSBuild 节点、排障的 shell、别的项目的服务、在跑那一轮自己的进程
    { pid: 106, command: `node ${web}\\node_modules\\vite\\bin\\vite.js` },
    { pid: 107, command: `dotnet build ${root}\\Admin\\Proj.Admin.APIService.csproj` },
    { pid: 108, command: `"C:\\Program Files\\Git\\bin\\bash.exe" -c tail -3 ${root}\\e2e\\.e2e-runtime\\logs\\web.log` },
    { pid: 109, command: 'dotnet x.dll' },
    { pid: 115, command: '"C:\\Program Files\\dotnet\\dotnet.exe" "C:\\Program Files\\dotnet\\sdk\\10.0.405\\MSBuild.dll" /nodemode:1' },
    { pid: 110, command: `node ${root}\\e2e\\env\\e2e-env.mjs run-isolated --grep=BIZ-VISIT` },
    { pid: process.pid, command: 'dotnet Proj.Admin.APIService.dll' },
  ]
  assert.deepEqual(matchProjectProcesses(list, [root, web, mini], options), [
    { pid: 101, kind: 'backend' }, { pid: 102, kind: 'backend' }, { pid: 103, kind: 'wechat-stub' },
    { pid: 104, kind: 'web' }, { pid: 105, kind: 'minigram' }, { pid: 113, kind: 'playwright' }, { pid: 114, kind: 'playwright' },
    { pid: 116, kind: 'backend' },
  ])
  // 不给程序集名（发布目录不存在）：命令行里没有路径的 dotnet 一个都不认
  assert.deepEqual(matchProjectProcesses(list, [root, web, mini], { e2eDir: e2e }).map(item => item.pid), [103, 104, 105, 113, 114])
  // 只给项目根：根下面的（含这里的管理后台前端）都挑得到，前端在别处的挑不到
  assert.deepEqual(matchProjectProcesses(list, [root], options).map(item => item.pid), [101, 102, 103, 104, 113, 114, 116])
  // 嵌套布局（入口技能建的：前端在 Admin 解决方案根外面两层）：只给项目根挑不到前端的 dev，调用方要把前端目录一起传进来
  const nested = path.resolve('D:/elsewhere/frontend/web')
  const nestedVite = { pid: 112, command: `node ${nested}\\node_modules\\vite\\bin\\vite.js --port 3100 --strictPort` }
  assert.deepEqual(matchProjectProcesses([nestedVite], [root]), [])
  assert.deepEqual(matchProjectProcesses([nestedVite], [root, nested]), [{ pid: 112, kind: 'web' }])
  // Windows 下路径与程序集名都不分大小写
  const upper = { pid: 111, command: `DOTNET PROJ.ADMIN.APISERVICE.DLL` }
  assert.equal(matchProjectProcesses([upper], [root], options).length, process.platform === 'win32' ? 1 : 0)
  assert.deepEqual(matchProjectProcesses(null, [root]), [])
  assert.deepEqual(matchProjectProcesses(list, []), [])
  assert.deepEqual(matchProjectProcesses([{ pid: 0, command: 'dotnet Proj.Admin.APIService.dll' }, { pid: 5 }], [root], options), [])
})

test('startRun：不带 --grep / --project 的第一次全量走真实的 checkBeforeStart（没有上一轮归档），轮次照常登记', async () => {
  const base = makeIsolationCapableBase()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-first-full-state-'))
  try {
    const detected = { channel: 'ts', e2eDir: base.e2e, blocking: [], warnings: [], notes: [], leftovers: { empty: true }, isolation: { enabled: true } }
    const { run, hints } = await startRun(base.root, { command: 'start', projectRoot: base.root, grep: [], project: [], passthrough: [] }, {
      // 只换掉探测与 --list 计数；lastFull 用默认的同步 lastFullRun，夹具的 e2e 下没有归档
      check: (root, options) => checkBeforeStart(root, options, { detect: async () => detected, countTests: async () => null }),
      spawnImpl: () => ({ pid: process.pid, unref() {} }),
      isPortBusy: async () => false,
      ensureInfra: async () => ({ reused: true, started: false, state: 'running' }),
      stateDir: state,
    })
    assert.ok(run.runId, '轮次已登记')
    assert.equal(fs.existsSync(path.join(base.e2e, '.e2e-runtime', 'orchestrator', run.runId, 'run.json')), true)
    assert.ok(hints.some(h => h.includes('这一轮是全量') && h.includes('规模与耗时随模板版本变')), JSON.stringify(hints))
    assert.ok(!hints.some(h => h.includes('上一轮全量')))
  } finally { base.cleanup(); fs.rmSync(state, { recursive: true, force: true }) }
})

test('collectStatus / writeReport：被机器卫生拦下的一轮带出 preflight 与附录的预检行，下一步指结束残留而不是 --force', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-orchestrator-test-'))
  const paths = {
    e2eDir: dir,
    results: path.join(dir, 'test-results', 'results.json'),
    htmlReport: path.join(dir, 'playwright-report', 'index.html'),
    meta: path.join(dir, '.e2e-runtime', 'meta', 'meta.json'),
    runsDir: path.join(dir, '.e2e-runtime', 'orchestrator'),
  }
  const t0 = Date.now() - HOUR
  const logFile = path.join(dir, 'output.log')
  const run = { runId: 'r9', pid: deadPid(), startedAt: new Date(t0).toISOString(), finishedAt: null, args: [], logFile }
  fs.mkdirSync(path.join(paths.runsDir, run.runId), { recursive: true })
  try {
    fs.writeFileSync(logFile, [
      '[env:up] 第 1/6 步：预检',
      '[预检] 机器卫生：CPU 基线 8%（2 秒窗口）',
      '[env:up] 失败：本套件上一轮的 Playwright 还在跑，新一轮会和它抢同一个测试库。它不经过 processes.json 的登记，需要先结束它再重试：',
      '  - PID 2222 node.exe  node cli.js test',
      '结束办法：Windows `taskkill /PID 2222 /T /F`，其它平台 `kill 2222`。',
    ].join('\n'))
    const at = new Date(t0 + 1000)
    fs.utimesSync(logFile, at, at)
    const status = await collectStatus(paths, run)
    assert.deepEqual(status.preflight.pids, [2222])
    assert.ok(status.logTail.some(line => line.includes('Playwright 还在跑')), JSON.stringify(status.logTail))
    const { reportFile, risk } = await writeReport(paths, run, status)
    assert.equal(risk.level, '—')
    const markdown = fs.readFileSync(reportFile, 'utf8')
    assert.ok(markdown.includes('| 预检 · 机器卫生 | '), markdown.split('\n').find(line => line.includes('机器卫生')))
    assert.ok(markdown.includes('| 预检失败 | '))
    assert.ok(markdown.includes('taskkill /PID 2222'))
    const next = nextStepOf(status)
    assert.ok(next.includes('机器卫生'))
    assert.ok(next.includes('taskkill /PID 2222'))
    assert.ok(next.includes('不要用 --force'))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('writeReport：有退出码（1）但没有可用结果 → 未分级，不再落进 P3「全部按预期通过」', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-orchestrator-test-'))
  const paths = {
    e2eDir: dir,
    results: path.join(dir, 'test-results', 'results.json'),
    htmlReport: path.join(dir, 'playwright-report', 'index.html'),
    meta: path.join(dir, '.e2e-runtime', 'meta', 'meta.json'),
    runsDir: path.join(dir, '.e2e-runtime', 'orchestrator'),
  }
  fs.mkdirSync(path.dirname(paths.results), { recursive: true })
  fs.mkdirSync(path.dirname(paths.meta), { recursive: true })
  const t0 = Date.now() - HOUR
  const setMtime = (file, offsetMs) => {
    const at = new Date(t0 + offsetMs)
    fs.utimesSync(file, at, at)
  }
  const logFile = path.join(dir, 'output.log')
  const run = { runId: 'r10', pid: deadPid(), startedAt: new Date(t0).toISOString(), finishedAt: null, args: ['--grep=NOPE'], logFile }
  fs.mkdirSync(path.join(paths.runsDir, run.runId), { recursive: true })
  try {
    // --grep 没命中：Playwright 正常退出（退出码 1），日志带退出码行，但 JSON 报告是别的轮次留下的
    fs.writeFileSync(logFile, SAMPLE_LOG)
    setMtime(logFile, 60_000)
    fs.writeFileSync(paths.results, JSON.stringify(SAMPLE_REPORT))
    setMtime(paths.results, 30 * 60_000)
    fs.writeFileSync(paths.meta, JSON.stringify({ mode: 'project' }))
    setMtime(paths.meta, 30 * 60_000)
    const status = await collectStatus(paths, run)
    assert.equal(status.envExitCode, 1)
    assert.equal(status.reportAvailable, false)
    const { risk } = await writeReport(paths, run, status)
    assert.equal(risk.level, '—')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

// ---- 远程目标（Admin 模板 0.0.89 起）：对已部署的测试平台跑只读的 @remote 档 ----

/** 带 remoteTarget 能力标记的底座（baseCapabilitiesVersion 2 + test:remote 脚本） */
function makeRemoteCapableBase() {
  const base = makeIsolationCapableBase()
  fs.writeFileSync(path.join(base.e2e, 'env', 'base-capabilities.json'),
    JSON.stringify({ baseCapabilitiesVersion: 2, isolatedEnv: true, scopedTestDatabase: true, remoteTarget: true }))
  const pkg = JSON.parse(fs.readFileSync(path.join(base.e2e, 'package.json'), 'utf8'))
  pkg.scripts['test:remote'] = 'node env/e2e-env.mjs run-remote'
  fs.writeFileSync(path.join(base.e2e, 'package.json'), JSON.stringify(pkg))
  return base
}

/** 在临时目录里建一个 git 仓库，把 e2e/ 放进去并忽略 .e2e-runtime/（凭据落盘前的 check-ignore 要它） */
function initGitIgnoringRuntime(e2e) {
  fs.writeFileSync(path.join(e2e, '.gitignore'), '.e2e-runtime/\n')
  const git = (args, cwd) => spawnSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' })
  let out = git(['init', '-q'], e2e)
  if (out.status !== 0) return false
  git(['add', '.gitignore'], e2e)
  git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init'], e2e)
  return true
}

const REMOTE_ENV = {
  TEST_BACKEND_URL: 'https://api-test.example.com',
  TEST_WEB_URL: 'https://admin-test.example.com',
  TEST_ADMIN_PASSWORD: 'Platform#Pass1',
}

/** 远程键在进程环境里的存取：Node 的 process.env 是特殊对象，整体赋值不生效，只能逐键设 / 逐键还原 */
const REMOTE_KEYS = ['TEST_BACKEND_URL', 'TEST_WEB_URL', 'TEST_ADMIN_USER', 'TEST_ADMIN_PASSWORD', 'TEST_AUTH_CLIENT_ID']
function withRemoteEnv(values, fn) {
  const saved = Object.fromEntries(REMOTE_KEYS.map(key => [key, process.env[key]]))
  for (const key of REMOTE_KEYS) {
    if (values[key] === undefined) delete process.env[key]
    else process.env[key] = values[key]
  }
  return Promise.resolve().then(fn).finally(() => {
    for (const key of REMOTE_KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })
}

/** 远程轮单测用的假子进程号：远超 Windows / Linux 的 pid 上限，isAlive 必为 false——
 * 远程轮不登记租约（不需要「活的」租约），而 cleanup 的 stopLiveRuns 按 pid 判活，拿当前进程号会把测试进程自己杀掉 */
const DEAD_PID = 2_000_000_000

test('parseRemoteCredentials / buildRemoteValues：只认远程键，三必填齐全，地址要 http(s) 绝对地址、不落开发端口，口令打码', () => {
  assert.deepEqual(parseRemoteCredentials('# 备注\nTEST_BACKEND_URL=https://api-test.example.com\nTEST_ADMIN_PASSWORD="secret"\n'), {
    TEST_BACKEND_URL: 'https://api-test.example.com',
    TEST_ADMIN_PASSWORD: '"secret"',
  })
  assert.throws(() => parseRemoteCredentials('E2E_PG_HOST=10.0.0.1\n'), /不认的键「E2E_PG_HOST」/)
  assert.throws(() => parseRemoteCredentials('not-a-pair\n'), /不是 KEY=VALUE/)
  const built = buildRemoteValues({ credentials: REMOTE_ENV })
  assert.deepEqual(built.values, { ...REMOTE_ENV, TEST_ADMIN_USER: 'admin' })
  assert.equal(built.masked.TEST_ADMIN_PASSWORD, 'Pl***s1')
  assert.equal(built.remoteTarget.adminUser, 'admin')
  assert.equal('TEST_ADMIN_PASSWORD' in built.remoteTarget, false, '公开信息里不能带口令')
  // 合并顺序：e2e.local.env < 凭据文件 < 进程环境变量
  const merged = buildRemoteValues({
    localEnv: { ...REMOTE_ENV, TEST_WEB_URL: 'https://from-local.example.com' },
    credentials: { TEST_WEB_URL: 'https://from-file.example.com' },
    processEnv: { TEST_WEB_URL: 'https://from-env.example.com', TEST_ADMIN_USER: 'ops' },
  })
  assert.equal(merged.values.TEST_WEB_URL, 'https://from-env.example.com')
  assert.equal(merged.values.TEST_ADMIN_USER, 'ops')
  assert.throws(() => buildRemoteValues({ credentials: { TEST_BACKEND_URL: 'https://api-test.example.com' } }), /缺必填项：TEST_WEB_URL、TEST_ADMIN_PASSWORD/)
  assert.throws(() => buildRemoteValues({ credentials: { ...REMOTE_ENV, TEST_BACKEND_URL: 'api-test.example.com' } }), /不是合法的地址/)
  assert.throws(() => buildRemoteValues({ credentials: { ...REMOTE_ENV, TEST_BACKEND_URL: 'ftp://api-test.example.com' } }), /只认 http \/ https/)
  assert.throws(() => buildRemoteValues({ credentials: { ...REMOTE_ENV, TEST_WEB_URL: 'http://admin-test.example.com:3000' } }), /指向开发端口（3000）/)
  assert.throws(() => buildRemoteValues({ credentials: { ...REMOTE_ENV, TEST_ADMIN_PASSWORD: 'secret\n' } }), /不能包含换行/)
})

test('validateRemoteOptions：--remote-target 只属于 start / detect，与本地轮的选项互斥，工程只认 remote，透传不能带 --config', () => {
  const base = { command: 'start', projectRoot: 'X', grep: [], project: [], passthrough: [], env: [], remoteTarget: true, remoteCredentials: '' }
  assert.doesNotThrow(() => validateRemoteOptions(base))
  assert.doesNotThrow(() => validateRemoteOptions({ ...base, command: 'detect', remoteCredentials: 'cred.env' }))
  assert.throws(() => validateRemoteOptions({ ...base, command: 'cleanup' }), /只属于 start \/ detect/)
  assert.throws(() => validateRemoteOptions({ ...base, remoteTarget: false, remoteCredentials: 'cred.env' }), /要和 --remote-target 一起用/)
  assert.throws(() => validateRemoteOptions({ ...base, mpRuntime: 'h5' }), /--mp-runtime/)
  assert.throws(() => validateRemoteOptions({ ...base, withService: true }), /--with-service/)
  assert.throws(() => validateRemoteOptions({ ...base, compose: true }), /--compose/)
  assert.throws(() => validateRemoteOptions({ ...base, env: ['TEST_ADMIN_PASSWORD=x'] }), /--env/)
  assert.throws(() => validateRemoteOptions({ ...base, project: ['admin'] }), /只有一个工程「remote」/)
  assert.doesNotThrow(() => validateRemoteOptions({ ...base, project: ['remote'] }))
  assert.throws(() => validateRemoteOptions({ ...base, passthrough: ['--config=x.ts'] }), /不能带 --config/)
  assert.throws(() => validateRemoteOptions({ ...base, passthrough: ['--config', 'x.ts'] }), /不能带 --config/)
  // parseArgs 把两个选项接进来；不远程时 buildBaseArgs 不受影响
  const parsed = parseArgs(['start', 'X', '--remote-target', '--remote-credentials', 'cred.env', '--grep', 'INTEG-001', '--project=remote'])
  assert.equal(parsed.remoteTarget, true)
  assert.equal(parsed.remoteCredentials, 'cred.env')
  assert.deepEqual(buildBaseArgs(parsed), ['--grep=INTEG-001'], '远程轮不把 --project 传给底座')
  assert.deepEqual(buildBaseArgs({ ...parsed, workers: 2 }), ['--grep=INTEG-001', '--workers=2'])
  assert.throws(() => parseArgs(['start', 'X', '--remote-credentials', 'cred.env']), /要和 --remote-target 一起用/)
  assert.throws(() => validateOptionsForChannel('python', { ...base, grep: [], project: [] }), /只适用于 TS 底座/)
  assert.throws(() => validateOptionsForChannel('ts', { ...base, grep: [], project: [] }, { features: { remoteTarget: false } }), /不支持远程目标.*tool-upgrade/)
  assert.doesNotThrow(() => validateOptionsForChannel('ts', { ...base, grep: [], project: [] }, { features: { remoteTarget: true } }))
})

test('parseRunOutput / resultPathsFor：远程轮的退出码行是 [test:remote]，产物按轮次模式取', () => {
  const remoteLog = '[test:remote] 模式：远程目标\n  77 passed (1.7m)\n[test:remote] Playwright 退出码：0\n'
  const parsed = parseRunOutput(remoteLog)
  assert.equal(parsed.envExitCode, 0)
  assert.equal(parsed.summary.passed, 77)
  assert.equal(parseRunOutput('[test:isolated] Playwright 退出码：1\n').envExitCode, 1)
  assert.equal(parseRunOutput('没有退出码行\n').envExitCode, null)
  const paths = e2ePaths(path.join('X', 'e2e'))
  assert.deepEqual(resultPathsFor(paths, { mode: 'remote' }), { results: paths.remoteResults, htmlReport: paths.remoteHtmlReport, meta: paths.remoteMeta })
  assert.deepEqual(resultPathsFor(paths, { channel: 'ts' }), { results: paths.results, htmlReport: paths.htmlReport, meta: paths.meta })
  assert.deepEqual(resultPathsFor(paths, null), { results: paths.results, htmlReport: paths.htmlReport, meta: paths.meta })
  assert.match(paths.remoteResults.replace(/\\/g, '/'), /e2e\/test-results\/remote\/results\.json$/)
  assert.match(paths.remoteMeta.replace(/\\/g, '/'), /\.e2e-runtime\/meta\/meta-remote\.json$/)
})

test('renderRemoteLocalEnv / restoreRemoteEnv：原文件备份合并、本轮新建的删掉；恢复只认 run.json 的记录', () => {
  const fresh = renderRemoteLocalEnv(null, { ...REMOTE_ENV, TEST_ADMIN_USER: 'admin' })
  assert.equal(fresh.existed, false)
  assert.match(fresh.content, /TEST_BACKEND_URL=https:\/\/api-test\.example\.com/)
  assert.match(fresh.content, /cleanup 会把本文件恢复/)
  const existing = '# 我自己的注释\nE2E_MP_CLI_PATH=D:\\\\tools\\\\cli.bat\nTEST_WEB_URL=https://old.example.com\n'
  const merged = renderRemoteLocalEnv(existing, { ...REMOTE_ENV, TEST_ADMIN_USER: 'admin' })
  assert.equal(merged.existed, true)
  assert.match(merged.content, /# 我自己的注释/)
  assert.match(merged.content, /E2E_MP_CLI_PATH=D:\\\\tools\\\\cli\.bat/)
  assert.match(merged.content, /TEST_WEB_URL=https:\/\/admin-test\.example\.com/)
  assert.doesNotMatch(merged.content, /old\.example\.com/)
  // 恢复：有备份就还原并删备份；本轮新建的就删掉
  const base = makeRemoteCapableBase()
  try {
    const info = { paths: e2ePaths(base.e2e) }
    fs.mkdirSync(path.dirname(info.paths.localEnv), { recursive: true })
    fs.writeFileSync(info.paths.localEnv, 'A=1\n')
    const backup = `${info.paths.localEnv}.bak-20270101-000000`
    fs.writeFileSync(backup, 'ORIGINAL=1\n')
    const restored = restoreRemoteEnv(info, { backup, existed: true })
    assert.equal(restored.restored, true)
    assert.equal(fs.readFileSync(info.paths.localEnv, 'utf8'), 'ORIGINAL=1\n')
    assert.equal(fs.existsSync(backup), false)
    fs.writeFileSync(info.paths.localEnv, 'TEMP=1\n')
    assert.equal(restoreRemoteEnv(info, { backup: null, existed: false }).restored, true)
    assert.equal(fs.existsSync(info.paths.localEnv), false)
    // 没有记录 / 原文件本来就在且没留备份：什么都不动
    assert.equal(restoreRemoteEnv(info, null).restored, false)
    fs.writeFileSync(info.paths.localEnv, 'KEEP=1\n')
    assert.equal(restoreRemoteEnv(info, { backup: null, existed: true }).restored, false)
    assert.equal(fs.readFileSync(info.paths.localEnv, 'utf8'), 'KEEP=1\n')
  } finally { base.cleanup() }
})

test('probeRemoteTarget：只 GET 后端 /health/ready 与管理后台首页，各 200 才就绪；不试登', async () => {
  const calls = []
  const ok = async (url, init) => { calls.push([url, init.method]); return { status: 200 } }
  const ready = await probeRemoteTarget({ backendUrl: 'https://api-test.example.com/', webUrl: 'https://admin-test.example.com' }, { fetchImpl: ok })
  assert.equal(ready.ready, true)
  assert.deepEqual(calls, [
    ['https://api-test.example.com/health/ready', 'GET'],
    ['https://admin-test.example.com', 'GET'],
  ])
  assert.equal(calls.some(([url]) => /auth\/(public-)?login/.test(url)), false, '探活不试登')
  const down = await probeRemoteTarget({ backendUrl: 'https://api-test.example.com', webUrl: 'https://admin-test.example.com' }, {
    fetchImpl: async url => (url.endsWith('/health/ready') ? { status: 503 } : Promise.reject(Object.assign(new Error('x'), { cause: { code: 'ECONNREFUSED' } }))),
  })
  assert.equal(down.ready, false)
  assert.match(down.backend.detail, /HTTP 503/)
  assert.match(down.web.detail, /ECONNREFUSED/)
})

test('detectProject（远程目标）：能力标记随时报；请求远程时 Docker / 隔离 / .NET 标不适用，探活失败进阻断项，不试登', async () => {
  const old = makeIsolationCapableBase()
  const base = makeRemoteCapableBase()
  try {
    const plain = await detectProject(base.root, { sharedInfraStatus: async () => ({ state: 'stopped', ready: false }) })
    assert.equal(plain.features.remoteTarget, true)
    assert.equal(plain.remoteTarget.supported, true)
    assert.equal(plain.remoteTarget.requested, false)
    assert.equal(plain.env.mode, 'docker', '没请求远程时照旧是本地模式')
    const oldPlain = await detectProject(old.root, { sharedInfraStatus: async () => ({ state: 'stopped', ready: false }) })
    assert.equal(oldPlain.features.remoteTarget, false, '老底座（版本 1 能力标记）不支持远程')
    const oldRemote = await detectProject(old.root, { remoteTarget: true })
    assert.ok(oldRemote.blocking.some(item => /不支持远程目标.*tool-upgrade.*0\.0\.89/.test(item)), JSON.stringify(oldRemote.blocking))
    // 请求远程 + 配置齐 + 探活就绪：本地前提全部不适用、不阻断
    await withRemoteEnv(REMOTE_ENV, async () => {
      const remote = await detectProject(base.root, {
        remoteTarget: true,
        remoteProbe: async target => { callsProbe(target); return { ready: true, backend: { ok: true }, web: { ok: true } } },
      })
      function callsProbe(target) { assert.equal(target.backendUrl, REMOTE_ENV.TEST_BACKEND_URL) }
      assert.deepEqual(remote.blocking, [])
      assert.equal(remote.env.mode, 'remote')
      assert.equal(remote.remoteTarget.requested, true)
      assert.equal(remote.remoteTarget.configured, true)
      assert.equal(remote.prerequisites.docker.state, 'skipped')
      assert.equal(remote.prerequisites.docker.detail, '远程目标不需要')
      assert.equal(remote.prerequisites.dotnet.skipped, true)
      assert.equal(remote.sharedInfra.state, 'skipped')
      assert.deepEqual(remote.env.ports, [])
      assert.equal(remote.env.sharedInfra, false)
      assert.equal(remote.isolation.enabled, false, '远程轮不启用隔离（真机验证时查出：曾误报 true）')
      assert.ok(remote.notes.some(note => note.includes('远程目标：不起本地环境')), JSON.stringify(remote.notes))
      // 探活失败：两条失败各自进阻断项
      const unreachable = await detectProject(base.root, {
        remoteTarget: true,
        remoteProbe: async () => ({ ready: false, backend: { ok: false, detail: '后端连不上' }, web: { ok: false, detail: '管理后台回 502' } }),
      })
      assert.deepEqual(unreachable.blocking, ['后端连不上', '管理后台回 502'])
    })
    // 配置不齐：detect 阶段就拦
    const missing = await withRemoteEnv({}, () => detectProject(base.root, { remoteTarget: true }))
    assert.ok(missing.blocking.some(item => /缺必填项/.test(item)), JSON.stringify(missing.blocking))
    assert.equal(missing.remoteTarget.configured, undefined)
  } finally { old.cleanup(); base.cleanup() }
})

test('startRun（远程目标）：调 run-remote、不分配槽位不拉共享实例、e2e.local.env 先备份后写入、run.json 记公开信息不含口令；cleanup 恢复且不调 env:down', async () => {
  const base = makeRemoteCapableBase()
  if (!initGitIgnoringRuntime(base.e2e)) { base.cleanup(); return }
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-remote-state-'))
  try {
    await withRemoteEnv({}, async () => {
    const info0 = { paths: e2ePaths(base.e2e) }
    fs.mkdirSync(path.dirname(info0.paths.localEnv), { recursive: true })
    fs.writeFileSync(info0.paths.localEnv, '# 原有配置\nE2E_MP_CLI_PATH=C:/x/cli.bat\n')
    // 凭据文件放在被忽略的 .e2e-runtime/ 下（真实用法：用户自己写、不进版本库）
    const cred = path.join(base.e2e, '.e2e-runtime', 'remote-cred.env')
    fs.writeFileSync(cred, `# 测试平台\n${Object.entries(REMOTE_ENV).map(([k, v]) => `${k}=${v}`).join('\n')}\n`)
    const spawnArgs = []
    let infraCalls = 0
    const run = await startRun(base.root, {
      command: 'start', projectRoot: base.root, grep: ['INTEG-001'], project: [], passthrough: ['-g', 'FLOW-TOKEN-001'],
      remoteTarget: true, remoteCredentials: cred,
    }, {
      check: passTsCheck({ features: { remoteTarget: true }, remoteTarget: { probe: { ready: true } } }),
      // 远程轮不登记租约，假子进程号用一个确定不存活的：cleanup 的 stopLiveRuns 按 pid 判活，拿当前进程号会把自己杀掉
      spawnImpl: (command, args) => { spawnArgs.push(args); return { pid: DEAD_PID, unref() {} } },
      isPortBusy: async () => false,
      ensureInfra: async () => { infraCalls += 1; return { reused: true, started: false, state: 'running' } },
      stateDir: state,
    })
    assert.deepEqual(spawnArgs.at(-1).slice(1), ['run-remote', '--grep=INTEG-001', '-g', 'FLOW-TOKEN-001'], '调 run-remote，不带 --workers（并发由底座的 1 兜底）、不带 --project')
    const remoteRun = run.run
    assert.equal(remoteRun.mode, 'remote')
    assert.equal(infraCalls, 0)
    assert.equal(fs.existsSync(path.join(base.e2e, '.e2e-runtime', 'e2e.isolated.env')), false, '远程轮不写隔离配置')
    assert.equal(remoteRun.remoteTarget.adminUser, 'admin')
    assert.equal(remoteRun.remoteTarget.webUrl, REMOTE_ENV.TEST_WEB_URL)
    assert.equal(JSON.stringify(remoteRun).includes(REMOTE_ENV.TEST_ADMIN_PASSWORD), false, 'run.json 不含口令')
    const staged = fs.readFileSync(info0.paths.localEnv, 'utf8')
    assert.match(staged, /# 原有配置/)
    assert.match(staged, /E2E_MP_CLI_PATH=C:\/x\/cli\.bat/)
    assert.match(staged, /TEST_ADMIN_PASSWORD=Platform#Pass1/)
    assert.ok(remoteRun.remoteEnv.backup && fs.existsSync(remoteRun.remoteEnv.backup), '原文件已备份')
    assert.equal(fs.readFileSync(remoteRun.remoteEnv.backup, 'utf8'), '# 原有配置\nE2E_MP_CLI_PATH=C:/x/cli.bat\n')
    // 本地隔离轮起不来：e2e.local.env 里的 TEST_*_URL 会让底座的隔离守卫拦下——这正是 cleanup 必须恢复的原因
    const runJson = JSON.parse(fs.readFileSync(path.join(base.e2e, '.e2e-runtime', 'orchestrator', remoteRun.runId, 'run.json'), 'utf8'))
    assert.equal(runJson.mode, 'remote')
    // cleanup：最近一轮是远程 → 不调 env:down（桩脚本 process.exit(1) 不会被调到）、恢复 e2e.local.env、删备份
    const cleaned = await cleanupProject(base.root, { stateDir: state })
    assert.equal(cleaned.downExitCode, 0)
    assert.equal(fs.readFileSync(info0.paths.localEnv, 'utf8'), '# 原有配置\nE2E_MP_CLI_PATH=C:/x/cli.bat\n')
    assert.equal(fs.existsSync(remoteRun.remoteEnv.backup), false)
    assert.ok(cleaned.notes.some(note => note.includes('不调 env:down')), JSON.stringify(cleaned.notes))
    // 再 cleanup：没有远程轮需要恢复，文件原样
    const again = await cleanupProject(base.root, { stateDir: state })
    assert.equal(fs.readFileSync(info0.paths.localEnv, 'utf8'), '# 原有配置\nE2E_MP_CLI_PATH=C:/x/cli.bat\n')
    assert.equal(again.empty, true)
    })
  } finally {
    fs.rmSync(state, { recursive: true, force: true })
    base.cleanup()
  }
})

test('startRun（远程目标）：没有原文件时新建；落地失败回滚删掉新建的文件；凭据文件没被 git 忽略时拒绝', async () => {
  const base = makeRemoteCapableBase()
  if (!initGitIgnoringRuntime(base.e2e)) { base.cleanup(); return }
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-remote-state-'))
  try {
    await withRemoteEnv(REMOTE_ENV, async () => {
    const paths = e2ePaths(base.e2e)
    // 落地失败（spawn 抛错）：新建的 e2e.local.env 回滚删掉，不留凭据
    await assert.rejects(startRun(base.root, {
      command: 'start', projectRoot: base.root, grep: [], project: [], passthrough: [], remoteTarget: true, remoteCredentials: '',
    }, {
      check: passTsCheck({ features: { remoteTarget: true } }),
      spawnImpl: () => { throw new Error('spawn 失败') },
      stateDir: state,
    }), /spawn 失败/)
    assert.equal(fs.existsSync(paths.localEnv), false)
    // 成功：新建文件、run.json 的 remoteEnv.existed=false、backup=null
    const run = await startRun(base.root, {
      command: 'start', projectRoot: base.root, grep: [], project: [], passthrough: [], remoteTarget: true, remoteCredentials: '',
    }, {
      check: passTsCheck({ features: { remoteTarget: true } }),
      spawnImpl: () => ({ pid: DEAD_PID, unref() {} }),
      stateDir: state,
    })
    assert.deepEqual(run.run.remoteEnv, { backup: null, existed: false })
    assert.match(fs.readFileSync(paths.localEnv, 'utf8'), /TEST_BACKEND_URL=https:\/\/api-test\.example\.com/)
    const cleaned = await cleanupProject(base.root, { stateDir: state })
    assert.equal(fs.existsSync(paths.localEnv), false, '本轮新建的文件 cleanup 时删除')
    assert.equal(cleaned.empty, true)
    // 凭据文件在仓库里但没被忽略：拒绝（口令不能进版本库）
    const cred = path.join(base.e2e, 'remote-cred.env')
    fs.writeFileSync(cred, 'TEST_BACKEND_URL=https://api-test.example.com\n')
    const ignored = assertCredentialsIgnored(path.join(base.e2e, '.e2e-runtime', 'x.env'))
    assert.deepEqual(ignored.warnings, [], '.e2e-runtime/ 已被忽略')
    assert.throws(() => assertCredentialsIgnored(cred), /会被 git 跟踪/)
    })
  } finally {
    fs.rmSync(state, { recursive: true, force: true })
    base.cleanup()
  }
})

test('renderResultsMarkdown（远程目标）：环境表写明远程目标（非隔离）、平台地址与管理员，不含口令', () => {
  const run = {
    runId: '20270101-000000', startedAt: '2027-01-01T00:00:00.000Z', finishedAt: '2027-01-01T00:02:00.000Z', args: [],
    mode: 'remote', remoteTarget: { backendUrl: 'https://api-test.example.com', webUrl: 'https://admin-test.example.com', adminUser: 'admin' },
  }
  const results = { projects: { remote: { passed: 77, failed: 0, skipped: 0, flaky: 0 } }, failures: [], skipped: [], stats: null, actualWorkers: 1, projectTiming: {} }
  const markdown = renderResultsMarkdown({
    run,
    output: { summary: { passed: 77, failed: 0, skipped: 0, flaky: 0, didNotRun: 0 }, envExitCode: 0 },
    results,
    risk: classifyRisk({ failures: 0, didNotRun: 0, unexplainedSkips: 0, explainedSkips: 0, baseIsolated: 0, scopedSkips: 0 }),
    meta: { mode: 'remote', nonIsolated: true, os: 'x', node: 'y' },
    preflight: { hygieneLines: [], failureLines: [] },
  })
  assert.match(markdown, /被测目标模式 \| 远程目标（非隔离）——已部署的测试平台，部署后冒烟；不替代本地全量回归/)
  assert.match(markdown, /平台地址 \| 后端 https:\/\/api-test\.example\.com；管理后台 https:\/\/admin-test\.example\.com/)
  assert.equal((markdown.match(/被测目标模式/g) ?? []).length, 1, '被测目标模式只写一行')
})

// ---- Python 骨架单测（skeleton-python.test.py）的包装：python 不可用时跳过 ----

test('Python 骨架单测：非交互运行 / plan.json / module 字段 / 退出码行 / 全骨架 py_compile', t => {
  const python = process.platform === 'win32' ? 'python' : 'python3'
  let probe = spawnSync(python, ['--version'], { windowsHide: true })
  if (probe.status !== 0) {
    probe = spawnSync('py', ['-3', '--version'], { windowsHide: true })
    if (probe.status !== 0) { t.skip('本机没有可用的 Python，跳过骨架单测'); return }
  }
  const script = new URL('./skeleton-python.test.py', import.meta.url)
  const result = spawnSync(probe.status === 0 ? python : 'py', probe.status === 0 ? [fileURLToPath(script)] : ['-3', fileURLToPath(script)], {
    encoding: 'utf8', windowsHide: true, timeout: 300_000,
  })
  assert.equal(result.status, 0, `Python 骨架单测失败：\n${result.stdout}\n${result.stderr}`)
})

