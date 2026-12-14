// e2e-orchestrator.mjs 纯函数的单测：node --test skills/test-automation/scripts/e2e-orchestrator.test.mjs
// 起环境、派生进程这类有副作用的入口不在单测里跑，由技能的验收在真实项目上走通。
// 报告样例的形状对着 Playwright 1.60 的 JSON 报告器写：spec.line 从 1 起；没执行的用例 status 是 skipped 且没有运行记录。
// 读文件的几个（isRunAlive / collectStatus / writeReport）用临时目录搭最小的轮次目录。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  buildBaseArgs,
  classifyRisk,
  collectStatus,
  extractTestId,
  isRunAlive,
  judgeVerdict,
  nestedFrontendDir,
  nextStepOf,
  parseArgs,
  parseLocalEnv,
  parseRunOutput,
  processStartedAt,
  renderResultsMarkdown,
  resolvePorts,
  stripAnsi,
  summarizeResults,
  writeReport,
} from './e2e-orchestrator.mjs'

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
              tests: [{ projectName: 'admin', status: 'expected', results: [{ status: 'passed', duration: 5, attachments: [] }] }],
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
                    { status: 'passed', duration: 9, attachments: [] },
                    { status: 'passed', duration: 4, attachments: [] },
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
                  results: [{ status: 'skipped', duration: 1, attachments: [] }],
                },
              ],
            },
            {
              title: 'FLOW-X-004: 跑了但没写原因的跳过',
              ok: true,
              line: 49,
              column: 3,
              tests: [{ projectName: 'admin', status: 'skipped', annotations: [], results: [{ status: 'skipped', duration: 0 }] }],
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
    results.skipped.map(item => [item.id, item.reason, item.ran, item.location]),
    [
      ['FLOW-X-003', '产品缺陷 D14', true, '02/a.spec.ts:39'],
      ['FLOW-X-004', '', true, '02/a.spec.ts:49'],
      ['FLOW-C-001', '', false, '01/config.spec.ts:3'],
    ],
  )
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
  assert.ok(markdown.includes('| 产品缺陷 D14 |'))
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

test('nextStepOf：三种结论各指各的路', () => {
  assert.ok(nextStepOf({ verdict: 'green' }).includes('cleanup'))
  assert.ok(nextStepOf({ verdict: 'error', reportAvailable: false }).includes('不要用 --force'))
  assert.ok(nextStepOf({ verdict: 'error', reportAvailable: true }).includes('收尾阶段'))
  assert.ok(nextStepOf({ verdict: 'red' }).includes('fix-loop.md'))
  assert.ok(nextStepOf({ verdict: 'amber' }).includes('fix-loop.md'))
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
