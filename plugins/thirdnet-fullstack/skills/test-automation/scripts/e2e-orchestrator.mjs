#!/usr/bin/env node
// ============================================================================
// e2e-orchestrator.mjs — ThirdNet 测试底座的项目内编排器（只编排，不重写底座）
// ============================================================================
// 用法（<项目根> 指向 dotnet new thirdnet-admin 生成的项目根；直接给套件目录 e2e/ 也行，
//       框架仓里给 e2e-tests/ 同样可用——那时测的是参考实现）：
//   node e2e-orchestrator.mjs detect  <项目根>
//       只读探测：走哪条通道、底座与项目布局是否完整、依赖是否就绪、有没有上一轮的残留。
//       输出 JSON，零副作用。
//   node e2e-orchestrator.mjs start   <项目根> [--grep 文本]... [--project 名]... [--workers N]
//                                            [--with-service] [--force] [-- <playwright 参数>]
//       先做 detect 的全部检查，再后台起一轮并立即返回 runId。
//       输出落到套件目录下 .e2e-runtime/orchestrator/<runId>/output.log。
//   node e2e-orchestrator.mjs status  <项目根> [--run-id ID]
//       查一轮的状态，不等待。
//   node e2e-orchestrator.mjs wait    <项目根> [--run-id ID] [--timeout 秒] [--interval 秒]
//       阻塞到这一轮结束。放进执行环境的后台任务里跑，用它的退出作完成通知。
//   node e2e-orchestrator.mjs report  <项目根> [--run-id ID]
//       由 Playwright 的 JSON 报告生成结果附录（Markdown），写进这一轮的运行目录。
//   node e2e-orchestrator.mjs cleanup <项目根>
//       关环境，并确认没有残留的进程、端口与容器。
//
// 退出码：0 目标达成（探测正常 / 这一轮全绿 / 清理干净）；1 这一轮有失败或跳过、或仍有残留；
//        2 用法或环境错误；3（status / wait）这一轮还在跑——wait 是等满了 --timeout 仍没结束，
//        再执行一次继续等。
//
// 与底座的接口只有契约层的几样（e2e/README.md），不做代码级共享：
//   e2e/package.json 的 test:isolated / env:down 脚本、e2e/env/e2e-env.mjs、
//   e2e/.e2e-runtime/{e2e.local.env, meta/meta.json, processes.json}、e2e/test-results/results.json、
//   用例标题开头的编号（数字后可跟一个小写字母，基号后可跟字母后缀）。
//   任何一样对不上都按「底座版本不匹配」报出来，不猜。
// ============================================================================

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const VERSION = '0.1.0'

/** 底座的固定测试端口（契约默认值；e2e.local.env 里的 E2E_*_PORT 会覆盖） */
const DEFAULT_PORTS = { backend: 5100, web: 3100, minigram: 5273, pg: 55432, redis: 56379 }

/** 底座 compose 项目的默认名 */
const DEFAULT_COMPOSE_PROJECT = 'thirdnet-e2e'

/** e2e/ 下不算用例的目录 */
const IGNORED_DIRS = new Set(['node_modules', '.e2e-runtime', 'test-results', 'playwright-report'])

/** 识别前端目录时不进的目录（契约：跳过 Admin、Tools、e2e、node_modules、bin、obj 与点开头的目录） */
const LAYOUT_SKIP_DIRS = new Set(['admin', 'tools', 'e2e', 'e2e-tests', 'node_modules', 'bin', 'obj'])

/** 前端目录的判据依赖（契约）：管理后台用 element-plus，小程序用 @dcloudio/uni-app */
const WEB_DEPENDENCY = 'element-plus'
const MINIGRAM_DEPENDENCY = '@dcloudio/uni-app'

const COMMANDS = ['detect', 'start', 'status', 'wait', 'report', 'cleanup']

const USAGE = [
  '用法：',
  '  node e2e-orchestrator.mjs detect  <项目根>',
  '  node e2e-orchestrator.mjs start   <项目根> [--grep 文本]... [--project 名]... [--workers N] [--with-service] [--force] [-- <playwright 参数>]',
  '  node e2e-orchestrator.mjs status  <项目根> [--run-id ID]',
  '  node e2e-orchestrator.mjs wait    <项目根> [--run-id ID] [--timeout 秒] [--interval 秒]',
  '  node e2e-orchestrator.mjs report  <项目根> [--run-id ID]',
  '  node e2e-orchestrator.mjs cleanup <项目根>',
].join('\n')

// ----------------------------------------------------------------------------
// 纯函数（单测直接引用）
// ----------------------------------------------------------------------------

/** 去掉终端控制序列（Playwright 重定向到文件时仍会输出颜色码与光标码） */
export function stripAnsi(text) {
  return String(text ?? '').replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
}

/**
 * 从一轮运行的输出里取 Playwright 的汇总行（底座重定向到文件时，Playwright 会自动附带列表报告器）。
 * 底座的环境脚本在 Playwright 退出后会打印「[test:isolated] Playwright 退出码：N」，以它为准。
 */
export function parseRunOutput(text) {
  const plain = stripAnsi(text)
  const summary = { passed: 0, failed: 0, skipped: 0, flaky: 0, didNotRun: 0 }
  const keyOf = { passed: 'passed', failed: 'failed', skipped: 'skipped', flaky: 'flaky', 'did not run': 'didNotRun' }
  for (const line of plain.split(/\r?\n/)) {
    const hit = line.match(/^\s*(\d+)\s+(did not run|passed|failed|skipped|flaky)\b/)
    if (hit) summary[keyOf[hit[2]]] = Number(hit[1])
  }
  const exit = plain.match(/\[test:isolated\] Playwright 退出码：(-?\d+)/)
  return { summary, envExitCode: exit ? Number(exit[1]) : null }
}

/**
 * 用例编号：按底座的编号规范，编号写在标题开头；基号的数字段后可直接跟一个小写字母（FLOW-VLOG-001d），
 * 基号之后还可以跟字母后缀（FLOW-GW-003-CIDR、APP-001-a）。完整编号 = 基号 + 后缀，
 * 与底座的编号守护用的是同一个正则、同一种拼法。
 * 取不到返回 null（业务用例没按规范编号时，报告里退回「文件 + 标题」）。
 */
export function extractTestId(title) {
  const hit = String(title ?? '').match(/^\s*((?:[A-Z][A-Z0-9]*)(?:-[A-Z][A-Z0-9]*)*-\d{2,3}[a-z]?)(?:-([A-Za-z]+(?:-[A-Za-z]+)*))?(?![0-9A-Za-z-])/)
  if (!hit) return null
  return hit[2] ? `${hit[1]}-${hit[2]}` : hit[1]
}

/**
 * 解析 e2e/.e2e-runtime/e2e.local.env（契约：每行 KEY=VALUE 的本地凭据文件，# 开头是注释）。
 */
export function parseLocalEnv(text) {
  const values = {}
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const equals = line.indexOf('=')
    if (equals <= 0) continue
    let value = line.slice(equals + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    values[line.slice(0, equals).trim()] = value
  }
  return values
}

/**
 * 这一轮会占用的本机测试端口。设了 E2E_PG_HOST 或 E2E_REDIS_HOST 是外部模式——库连的是现成的测试服务器，
 * 底座不在本机起容器，PostgreSQL / Redis 两个端口不查；被测项目没有小程序前端时底座也不查 5273。
 */
export function resolvePorts(localEnv = {}, { withMinigram = true } = {}) {
  const pick = (key, fallback) => {
    const value = Number(localEnv[key])
    return Number.isInteger(value) && value > 0 && value < 65536 ? value : fallback
  }
  const ports = [
    { name: '后端', port: pick('E2E_BACKEND_PORT', DEFAULT_PORTS.backend) },
    { name: '管理后台', port: pick('E2E_WEB_PORT', DEFAULT_PORTS.web) },
  ]
  if (withMinigram) ports.push({ name: '小程序 H5', port: pick('E2E_MINIGRAM_PORT', DEFAULT_PORTS.minigram) })
  if (!localEnv.E2E_PG_HOST && !localEnv.E2E_REDIS_HOST) {
    ports.push({ name: 'PostgreSQL', port: pick('E2E_PG_PORT', DEFAULT_PORTS.pg) })
    ports.push({ name: 'Redis', port: pick('E2E_REDIS_PORT', DEFAULT_PORTS.redis) })
  }
  return ports
}

function lastResultOf(testCase) {
  return (testCase.results ?? []).at(-1) ?? null
}

function firstErrorOf(result) {
  if (!result) return '（报告里没有这一条的结果）'
  const error = result.error ?? (result.errors ?? [])[0]
  if (error?.message) return stripAnsi(error.message).split('\n')[0]
  return result.status === 'timedOut' ? '用例超时' : '（报告里没有错误信息）'
}

/** 跳过原因：test.fixme / test.skip 写的说明。没带说明的跳过与没执行的用例都没有 */
function skipReasonOf(testCase) {
  return (testCase.annotations ?? [])
    .filter(note => (note.type === 'fixme' || note.type === 'skip') && note.description)
    .map(note => note.description)
    .join('；')
}

/** 失败现场（截图 / 录像 / 出错时的页面快照）的路径，落在本轮 e2e/ 下的转成相对路径 */
function artifactsOf(result, relative) {
  if (!result) return []
  const keep = new Set(['screenshot', 'video', 'error-context'])
  return [...new Set((result.attachments ?? [])
    .filter(item => item.path && keep.has(item.name))
    .map(item => `${item.name}: ${relative(item.path)}`))]
}

/**
 * 把 Playwright 的 JSON 报告（底座配置的 json reporter）归集成：按项目统计 + 失败 / 跳过清单。
 * 报告缺失或结构不对时返回空结构，不抛错。
 *   - spec.line 是从 1 起的行号，与 Playwright 列表输出里的「文件:行:列」一致；
 *   - 没执行的用例（依赖项目有失败、同文件 serial 组的前序用例失败）在报告里 status 也是 skipped，
 *     但没有运行记录——用 ran 区分，别和真正的跳过混在一起。
 */
export function summarizeResults(report, { rootDir } = {}) {
  const out = { stats: null, total: 0, projects: {}, failures: [], skipped: [] }
  if (!report || typeof report !== 'object' || !Array.isArray(report.suites)) return out
  out.stats = report.stats ?? null
  const toPosix = value => String(value).split(path.sep).join('/')
  const relative = value => {
    if (!rootDir || !path.isAbsolute(value)) return toPosix(value)
    const inside = path.relative(rootDir, value)
    return inside && !inside.startsWith('..') ? toPosix(inside) : toPosix(value)
  }
  const walk = (suite, inheritedFile) => {
    const file = suite.file || inheritedFile || ''
    for (const spec of suite.specs ?? []) {
      for (const testCase of spec.tests ?? []) {
        out.total += 1
        const project = testCase.projectName ?? '（未知项目）'
        const entry = (out.projects[project] ??= { passed: 0, failed: 0, skipped: 0, flaky: 0 })
        const item = {
          id: extractTestId(spec.title),
          title: spec.title,
          project,
          location: `${file}:${spec.line ?? '?'}`,
        }
        const result = lastResultOf(testCase)
        if (testCase.status === 'expected') entry.passed += 1
        else if (testCase.status === 'unexpected') {
          entry.failed += 1
          const at = result?.errorLocation
          out.failures.push({
            ...item,
            error: firstErrorOf(result),
            at: at?.file ? `${toPosix(at.file)}:${at.line ?? '?'}` : '',
            duration: result?.duration ?? null,
            artifacts: artifactsOf(result, relative),
          })
        } else if (testCase.status === 'flaky') entry.flaky += 1
        else {
          entry.skipped += 1
          out.skipped.push({ ...item, reason: skipReasonOf(testCase), ran: (testCase.results ?? []).length > 0 })
        }
      }
    }
    for (const child of suite.suites ?? []) walk(child, file)
  }
  for (const suite of report.suites) walk(suite, '')
  return out
}

/**
 * 自动风险分级——只看客观结果，归因之后由报告人按 report-format.md 调整：
 *   P0 阻断：有失败
 *   P1 高：没有失败，但有未执行或没写原因的跳过
 *   P2 中：只有带说明的跳过（隔离中的产品缺陷）
 *   P3 低：全部按预期通过
 *   未分级：这一轮没跑到测试（notRun），全是 0 不等于通过
 */
export function classifyRisk({ notRun = false, failures = 0, didNotRun = 0, unexplainedSkips = 0, explainedSkips = 0 } = {}) {
  if (notRun) return { level: '—', label: '未分级', reason: '这一轮没有跑到测试，没有可分级的结果；处理环境问题后重新起一轮' }
  if (failures > 0) return { level: 'P0', label: '阻断', reason: `有 ${failures} 条失败，归因并处理之前不能交付` }
  const unclear = didNotRun + unexplainedSkips
  if (unclear > 0) {
    return { level: 'P1', label: '高', reason: `有 ${unclear} 条没有执行或没写原因的跳过，覆盖面不完整` }
  }
  if (explainedSkips > 0) return { level: 'P2', label: '中', reason: `有 ${explainedSkips} 条用例处于隔离，对应的产品缺陷待修` }
  return { level: 'P3', label: '低', reason: '全部按预期通过' }
}

const cell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

/** 结果附录（Markdown）：只陈述结果，归因与结论由报告人写在正式报告里 */
export function renderResultsMarkdown({ run, output, results, risk, meta }) {
  const { summary, envExitCode } = output
  const verdict = judgeVerdict({ envExitCode, summary })
  const verdictText = { green: '全绿', amber: '有跳过或偶发', red: '有失败或有未执行', error: '环境未正常收尾' }[verdict]
  const lines = []
  lines.push(`# E2E 结果附录 — ${run.runId}`)
  lines.push('')
  lines.push('> 由 test-automation 的 e2e-orchestrator.mjs 生成，只陈述结果；归因与结论见正式报告。')
  lines.push('')
  lines.push('## 1 概览')
  lines.push('')
  lines.push('| 项 | 值 |')
  lines.push('| --- | --- |')
  lines.push(`| 结论 | ${verdictText} |`)
  lines.push(`| 运行参数 | \`${cell(run.args.join(' ') || '（全量）')}\` |`)
  lines.push(`| 开始 | ${run.startedAt} |`)
  if (run.finishedAt) lines.push(`| 结束 | ${run.finishedAt} |`)
  // 没有任何测试结果时这组 0 容易被读成「没有失败」
  const counts = `${summary.passed} / ${summary.failed} / ${summary.skipped} / ${summary.flaky} / ${summary.didNotRun}`
  const noResults = Object.keys(results.projects).length === 0 && Object.values(summary).every(count => count === 0)
  lines.push(`| 通过 / 失败 / 跳过 / 偶发 / 未执行 | ${noResults ? `${counts}（这一轮没有测试结果，这组 0 不表示通过）` : counts} |`)
  lines.push(`| 退出码 | ${envExitCode ?? '（输出里没有，环境可能在预检阶段就失败了）'} |`)
  lines.push(`| 自动风险分级 | ${risk.level} ${risk.label} — ${cell(risk.reason)} |`)
  lines.push('')
  lines.push('## 2 环境')
  lines.push('')
  lines.push('| 项 | 值 |')
  lines.push('| --- | --- |')
  if (meta) {
    const templates = Object.entries(meta.templates ?? {})
      .filter(([, version]) => version)
      .map(([name, version]) => `${name} ${version}`)
      .join('，') || '（无）'
    lines.push(`| 被测目标模式 | ${meta.mode === 'project' ? '项目（模板生成的项目）' : meta.mode === 'reference' ? '参考实现（框架仓）' : meta.mode ?? '（未知）'} |`)
    lines.push(`| 模板版本 | ${cell(templates)} |`)
    lines.push(`| 操作系统 / Node | ${cell(meta.os)} / ${cell(meta.node)} |`)
    lines.push(`| 未纳入本次运行 | ${cell((meta.excluded ?? []).join('、') || '（无）')} |`)
  } else {
    lines.push('| 运行元数据 | 这一轮没有写出 meta.json（环境没走到 Playwright，或底座版本不带这一项） |')
  }
  lines.push('')
  lines.push('## 3 按项目')
  lines.push('')
  lines.push('| 项目 | 通过 | 失败 | 跳过 | 偶发 |')
  lines.push('| --- | ---: | ---: | ---: | ---: |')
  const projects = Object.entries(results.projects)
  if (projects.length === 0) lines.push('| （没有可用的 JSON 报告） | - | - | - | - |')
  for (const [name, entry] of projects) lines.push(`| ${cell(name)} | ${entry.passed} | ${entry.failed} | ${entry.skipped} | ${entry.flaky} |`)
  lines.push('')
  lines.push('## 4 失败明细')
  lines.push('')
  lines.push('| 编号 | 用例 | 项目 | 位置 | 出错处 | 首行错误 | 现场 |')
  lines.push('| --- | --- | --- | --- | --- | --- | --- |')
  if (results.failures.length === 0) lines.push('| - | （无） | | | | | |')
  for (const item of results.failures) {
    const field = value => cell(value) || '-'
    lines.push(`| ${field(item.id)} | ${cell(item.title)} | ${cell(item.project)} | ${cell(item.location)} | ${field(item.at)} | ${cell(item.error)} | ${field((item.artifacts ?? []).join('；'))} |`)
  }
  lines.push('')
  lines.push('## 5 跳过与未执行')
  lines.push('')
  lines.push('| 编号 | 用例 | 项目 | 说明 |')
  lines.push('| --- | --- | --- | --- |')
  const notRun = results.skipped.filter(item => !item.ran).length
  if (results.skipped.length === 0 && summary.didNotRun === 0) lines.push('| - | （无） | | |')
  for (const item of results.skipped) {
    const note = item.reason || (item.ran
      ? '没有写原因的跳过：test.skip() 没带说明，按规范应写明原因或改成 test.fixme(原因, 日期, 缺陷编号)'
      : '未执行（没有运行记录）：多半是依赖项目有失败导致整个项目没跑，或同文件 serial 组里前序用例失败')
    lines.push(`| ${cell(item.id ?? '-')} | ${cell(item.title)} | ${cell(item.project)} | ${cell(note)} |`)
  }
  if (summary.didNotRun > notRun) {
    lines.push(`| - | 另有 ${summary.didNotRun - notRun} 条未执行（JSON 报告里没有对应条目） | | Playwright 汇总为 did not run |`)
  }
  lines.push('')
  return lines.join('\n')
}

/** 解析命令行参数；Playwright 自己的参数放在 -- 之后原样透传 */
export function parseArgs(argv) {
  const [command, ...rest] = argv
  const options = {
    command: command ?? '',
    projectRoot: '',
    grep: [],
    project: [],
    workers: null,
    withService: false,
    force: false,
    runId: '',
    timeoutSec: 5400,
    intervalSec: 15,
    passthrough: [],
  }
  if (!COMMANDS.includes(options.command)) {
    throw new Error(`缺少或无法识别的子命令「${options.command}」。\n${USAGE}`)
  }
  let passthrough = false
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]
    if (passthrough) {
      options.passthrough.push(arg)
      continue
    }
    if (arg === '--') {
      passthrough = true
      continue
    }
    if (arg === '--with-service') {
      options.withService = true
      continue
    }
    if (arg === '--force') {
      options.force = true
      continue
    }
    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=')
      const flag = equals === -1 ? arg : arg.slice(0, equals)
      const read = () => {
        if (equals !== -1) return arg.slice(equals + 1)
        const next = rest[i + 1]
        if (next === undefined || next.startsWith('--')) throw new Error(`${flag} 后面要跟一个值。\n${USAGE}`)
        i += 1
        return next
      }
      if (flag === '--grep') options.grep.push(read())
      else if (flag === '--project') options.project.push(read())
      else if (flag === '--run-id') options.runId = read()
      else if (flag === '--workers' || flag === '--timeout' || flag === '--interval') {
        const value = Number(read())
        if (!Number.isFinite(value) || value <= 0) throw new Error(`${flag} 要跟一个正数，收到的是「${rest[i]}」。\n${USAGE}`)
        if (flag === '--workers') options.workers = Math.trunc(value)
        else if (flag === '--timeout') options.timeoutSec = value
        else options.intervalSec = value
      } else throw new Error(`无法识别的参数「${arg}」。Playwright 自己的参数放在 -- 之后。\n${USAGE}`)
      continue
    }
    if (!options.projectRoot) {
      options.projectRoot = arg
      continue
    }
    throw new Error(`多出来一个位置参数「${arg}」：只接受一个 <项目根>。\n${USAGE}`)
  }
  if (!options.projectRoot) throw new Error(`缺少 <项目根>：指向 dotnet new thirdnet-admin 生成的项目根目录。\n${USAGE}`)
  // 轮次在后台跑、没有人盯着：交互式的调试方式挂上就永远不结束
  const interactive = options.passthrough.filter(arg => arg === '--debug' || arg === '--ui')
  if (interactive.length > 0) {
    throw new Error(`后台轮次不能带 ${interactive.join(' / ')}（它们要人盯着调试界面，挂上就不会结束）。要保留现场用 -- --trace on，失败用例自带截图、录像与页面快照。`)
  }
  return options
}

/** 组装交给底座环境脚本的参数（run-isolated 之后的部分） */
export function buildBaseArgs(options) {
  const args = []
  if (options.grep.length > 0) args.push(`--grep=${options.grep.join('|')}`)
  for (const project of options.project) args.push(`--project=${project}`)
  if (options.workers) args.push(`--workers=${options.workers}`)
  if (options.withService) args.push('--with-service')
  return [...args, ...options.passthrough]
}

// ----------------------------------------------------------------------------
// 文件与进程
// ----------------------------------------------------------------------------

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** 文件的修改时间（毫秒）；不存在或读不到返回 null */
function fileMtime(file) {
  try {
    return fs.statSync(file).mtimeMs
  } catch {
    return null
  }
}

export function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/** 日志多久没有新内容了（毫秒）；读不到按「很久」算 */
function logAgeMs(logFile) {
  try {
    return Date.now() - fs.statSync(logFile).mtimeMs
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

/** 进程号比这一轮起得晚多少毫秒以上，就认定是被复用了 */
const PID_REUSE_TOLERANCE_MS = 1000

const bornAtCache = new Map()

/**
 * 进程的创建时间（毫秒时间戳），查不到返回 null。只用来防进程号被复用，所以调用方在查不到时照旧只看进程号。
 * Windows 上问一次 PowerShell 约 0.3 秒，同一个进程号在一次调用里只问一次。
 */
export function processStartedAt(pid) {
  if (bornAtCache.has(pid)) return bornAtCache.get(pid)
  let text = ''
  if (process.platform === 'win32') {
    const out = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `try { (Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o') } catch {}`],
    { encoding: 'utf8', timeout: 10_000, windowsHide: true })
    if (out.status === 0) text = out.stdout.trim()
  } else {
    // ps 的 lstart 是本地时间，形如「Sun Dec 14 08:02:25 2026」
    const out = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 10_000 })
    if (out.status === 0) text = out.stdout.trim()
  }
  const bornAt = text ? Date.parse(text) : NaN
  const value = Number.isFinite(bornAt) ? bornAt : null
  bornAtCache.set(pid, value)
  return value
}

/**
 * 一轮是否还在跑。进程还在就算在跑——环境脚本打印退出码之后还要收尾（关服务、销毁容器），
 * 这段时间不能开下一轮。两道防线防进程号被复用：
 *   - 退出码已经打印、且日志超过 90 秒没有新内容，就按已结束处理；
 *   - 占着这个进程号的进程比这一轮起得晚，它就不是这一轮的。预检就失败的轮次日志里没有退出码那一行，
 *     只靠上一条防不住：进程号被分给别的进程之后，它会被当成「一直在跑」，cleanup 清不掉、start 只能带 --force。
 */
export function isRunAlive(run, { bornAt = processStartedAt } = {}) {
  if (!isAlive(run.pid)) return false
  if (parseRunOutput(readOutput(run)).envExitCode !== null && logAgeMs(run.logFile) > 90_000) return false
  const started = bornAt(run.pid)
  return started === null || started - Date.parse(run.startedAt) <= PID_REUSE_TOLERANCE_MS
}

/**
 * 底座的运行元数据与 JSON 报告都在固定路径上，每一轮覆盖上一轮的。共享的那份得写在这一轮的起止之间才算这一轮的：
 * 早于开始的是上一轮留下的，晚于结束的是之后哪一轮写的，两头都要卡。
 */
function isWithinRun(sharedFile, run, finishedAt) {
  const mtime = fileMtime(sharedFile)
  return mtime !== null
    && mtime >= Date.parse(run.startedAt) - 2000
    && (finishedAt === null || mtime <= Date.parse(finishedAt) + 2000)
}

/**
 * 这一轮的运行元数据或 JSON 报告。共享的那份还属于这一轮时，顺手在轮次目录里留一份副本——之后别的轮次跑过，
 * 再给这一轮补 report，用的就是副本，不会拿到别人的。共享的不属于这一轮、又没有副本（这一轮结束后没人来看过它，
 * 或它根本没跑到 Playwright）返回 null。
 */
function readRunFile(paths, run, sharedFile, name, finishedAt) {
  if (!isWithinRun(sharedFile, run, finishedAt)) return readJson(path.join(paths.runsDir, run.runId, name))
  const archived = path.join(paths.runsDir, run.runId, name)
  if (!fs.existsSync(archived)) {
    try {
      fs.copyFileSync(sharedFile, archived)
    } catch {
      // 副本没留成不影响这一次读
    }
  }
  return readJson(sharedFile)
}

/** 由环境脚本的退出码与 Playwright 汇总得出结论 */
export function judgeVerdict({ envExitCode, summary }) {
  if (envExitCode === null || (envExitCode !== 0 && envExitCode !== 1)) return 'error'
  if (summary.failed > 0 || summary.didNotRun > 0) return 'red'
  if (summary.skipped > 0 || summary.flaky > 0) return 'amber'
  return envExitCode === 0 ? 'green' : 'red'
}

export const VERDICT_NOTE = {
  green: '全绿',
  amber: '没有失败，但有跳过或偶发',
  red: '有失败或有未执行',
  error: '环境没有正常收尾（预检、起环境或清理阶段失败），看日志尾部',
}

function portInUse(port) {
  return new Promise(resolve => {
    const socket = net.connect({ port, host: '127.0.0.1' })
    socket.setTimeout(600)
    socket.on('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.on('timeout', () => {
      socket.destroy()
      resolve(false)
    })
    socket.on('error', () => resolve(false))
  })
}

/** 跑一条探测命令并收集输出；超时或不存在都返回 ok=false，不抛错 */
function capture(command, args, timeoutMs = 8000) {
  return new Promise(resolve => {
    let done = false
    const finish = value => {
      if (done) return
      done = true
      resolve(value)
    }
    let child
    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      return finish({ ok: false, stdout: '', stderr: String(error?.message ?? error) })
    }
    const timer = setTimeout(() => {
      child.kill()
      finish({ ok: false, stdout: '', stderr: `超过 ${timeoutMs} 毫秒没有返回` })
    }, timeoutMs)
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => {
      stdout += chunk
    })
    child.stderr.on('data', chunk => {
      stderr += chunk
    })
    child.on('error', error => {
      clearTimeout(timer)
      finish({ ok: false, stdout, stderr: String(error?.message ?? error) })
    })
    child.on('close', code => {
      clearTimeout(timer)
      finish({ ok: code === 0, code, stdout: stdout.trim(), stderr: stderr.trim() })
    })
  })
}

function listSpecs(dir, base = dir, found = []) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return found
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) listSpecs(path.join(dir, entry.name), base, found)
    } else if (entry.name.endsWith('.spec.ts')) {
      found.push(path.relative(base, path.join(dir, entry.name)).split(path.sep).join('/'))
    }
  }
  return found
}

function countPythonTests(dir, depth = 0, found = 0) {
  if (depth > 4) return found
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return found
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (['.venv', 'venv', 'node_modules', '__pycache__', '.git', '.svn'].includes(entry.name)) continue
      found = countPythonTests(path.join(dir, entry.name), depth + 1, found)
    } else if (/^test_.*\.py$/.test(entry.name)) found += 1
  }
  return found
}

function findFile(dir, predicate, maxDepth) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    if (!entry.isDirectory() && predicate(entry.name)) return path.join(dir, entry.name)
  }
  if (maxDepth <= 1) return null
  for (const entry of entries) {
    if (!entry.isDirectory() || LAYOUT_SKIP_DIRS.has(entry.name.toLowerCase()) || entry.name.startsWith('.')) continue
    const hit = findFile(path.join(dir, entry.name), predicate, maxDepth - 1)
    if (hit) return hit
  }
  return null
}

function dependsOn(dir, dependency) {
  const pkg = readJson(path.join(dir, 'package.json'))
  return Boolean(pkg?.dependencies?.[dependency] || pkg?.devDependencies?.[dependency])
}

/**
 * 嵌套布局的前端回退（契约，底座 Admin 模板 0.0.72 起同款）：解决方案根生成在项目根的
 * backend/{名称}.Admin/、e2e/ 在这一层时，两个前端按惯例在项目根的 frontend/web、frontend/minigram——
 * 相对解决方案根是上两级。目录存在且 package.json 声明了指定依赖才采用，否则返回 null。
 */
export function nestedFrontendDir(root, name, dependency) {
  const dir = path.resolve(root, '..', '..', 'frontend', name)
  try {
    return fs.existsSync(dir) && fs.statSync(dir).isDirectory() && dependsOn(dir, dependency) ? dir : null
  } catch {
    return null
  }
}

/**
 * 被测项目根下两层内依赖了指定包的目录（契约里的自动识别规则）；target.json 指定了目录就只认它。
 * 两层内扫不到时回退到解决方案根上两级的 frontend/<nestedName>（嵌套布局，底座 0.0.72 起同款）。
 */
function findFrontendDirs(root, target, key, dependency, nestedName) {
  if (target?.[key]) return dependsOn(path.resolve(root, target[key]), dependency) ? [path.resolve(root, target[key])] : []
  const found = []
  const scan = (dir, depth) => {
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || LAYOUT_SKIP_DIRS.has(entry.name.toLowerCase()) || entry.name.startsWith('.')) continue
      const full = path.join(dir, entry.name)
      if (dependsOn(full, dependency)) found.push(full)
      else if (depth < 2) scan(full, depth + 1)
    }
  }
  scan(root, 1)
  if (found.length === 0 && nestedName) {
    const nested = nestedFrontendDir(root, nestedName, dependency)
    if (nested !== null) found.push(nested)
  }
  return found
}

function e2ePaths(e2eDir) {
  const runtimeDir = path.join(e2eDir, '.e2e-runtime')
  return {
    e2eDir,
    entry: path.join(e2eDir, 'env', 'e2e-env.mjs'),
    runtimeDir,
    runsDir: path.join(runtimeDir, 'orchestrator'),
    registry: path.join(runtimeDir, 'processes.json'),
    localEnv: path.join(runtimeDir, 'e2e.local.env'),
    results: path.join(e2eDir, 'test-results', 'results.json'),
    htmlReport: path.join(e2eDir, 'playwright-report', 'index.html'),
    meta: path.join(runtimeDir, 'meta', 'meta.json'),
  }
}

/**
 * 把项目看一遍（只读）：底座在不在、完整不完整，被测目标是参考实现还是模板生成的项目，布局认不认得，
 * 这一轮会用哪些端口。给的路径是套件目录（e2e/）本身时，项目根取它的上一级。
 */
function inspectProject(projectRoot) {
  const given = path.resolve(projectRoot)
  if (!fs.existsSync(given) || !fs.statSync(given).isDirectory()) {
    throw new Error(`项目根不存在或不是目录：${given}`)
  }
  const givenIsSuite = fs.existsSync(path.join(given, 'env', 'e2e-env.mjs'))
  const root = givenIsSuite ? path.dirname(given) : given
  const paths = e2ePaths(givenIsSuite ? given : path.join(root, 'e2e'))
  const pkg = readJson(path.join(paths.e2eDir, 'package.json'))
  const scripts = pkg?.scripts ?? {}
  const entryExists = fs.existsSync(paths.entry)
  const target = readJson(path.join(paths.e2eDir, 'target.json'))
  const webDirs = findFrontendDirs(root, target, 'webDir', WEB_DEPENDENCY, 'web')
  const minigramDirs = findFrontendDirs(root, target, 'minigramDir', MINIGRAM_DEPENDENCY, 'minigram')
  const show = dirs => (dirs.length === 1 ? path.relative(root, dirs[0]).split(path.sep).join('/') || '.' : null)
  // 被测目标（契约）：从套件向上最多两层找得到参考仓判据文件，测的就是参考实现；否则按模板生成的项目处理
  const referenceMarker = path.join('backend', 'src', 'Admin', 'ThirdNetVibe.Admin.APIService', 'ThirdNetVibe.Admin.APIService.csproj')
  const reference = [root, path.dirname(root)].some(dir => fs.existsSync(path.join(dir, referenceMarker)))
  return {
    root,
    paths,
    pkg,
    scripts,
    entryExists,
    target,
    mode: reference ? 'reference' : 'project',
    // 完整的底座 = 入口脚本 + 两个脚本名（契约）；少任何一样都按旧测试代码处理，本技能不迁移
    baseComplete: entryExists && typeof scripts['test:isolated'] === 'string' && typeof scripts['env:down'] === 'string',
    marker: readJson(path.join(root, '.template-version.json')),
    localEnv: parseLocalEnv(readText(paths.localEnv)),
    layout: {
      backend: Boolean(target?.backendCsproj
        ? fs.existsSync(path.resolve(root, target.backendCsproj))
        : findFile(path.join(root, 'Admin'), name => name.endsWith('.Admin.APIService.csproj'), 3)),
      web: show(webDirs),
      webCandidates: webDirs.map(dir => path.relative(root, dir).split(path.sep).join('/')),
      minigram: show(minigramDirs),
      minigramCandidates: minigramDirs.map(dir => path.relative(root, dir).split(path.sep).join('/')),
    },
  }
}

/** 开跑前就能看出来的布局问题（契约里的自动识别规则），每条都写清怎么指定 */
function describeLayoutProblem(info) {
  const { root, layout } = info
  const problems = []
  if (info.mode === 'project') {
    if (!info.marker) problems.push(`项目根 ${root} 下没有 .template-version.json：底座只认 dotnet new thirdnet-admin 生成的项目。`)
    if (!layout.backend) {
      problems.push(`项目根的 Admin/ 下没找到 *.Admin.APIService.csproj。布局不是模板的标准布局时，在 e2e/target.json 里用 backendCsproj 指定（相对项目根 ${root}）。`)
    }
  }
  if (!layout.web) {
    problems.push(layout.webCandidates.length > 1
      ? `找到多个管理后台前端目录（${layout.webCandidates.join('、')}）。在 e2e/target.json 里用 webDir 指定一个。`
      : `没找到管理后台前端目录（项目根下两层内、或上两级 frontend/web，package.json 依赖 ${WEB_DEPENDENCY} 的目录）。目录名特殊时在 e2e/target.json 里用 webDir 指定。`)
  }
  if (layout.minigramCandidates.length > 1) {
    problems.push(`找到多个小程序前端目录（${layout.minigramCandidates.join('、')}）。在 e2e/target.json 里用 minigramDir 指定一个，或删掉不用的那个。`)
  }
  for (const [label, dirs] of [['管理后台前端', layout.webCandidates], ['小程序前端', layout.minigramCandidates]]) {
    if (dirs.length === 1 && !fs.existsSync(path.join(root, dirs[0], 'node_modules'))) {
      problems.push(`${label}（${dirs[0]}）还没 npm install：开发服务器起不来。先在该目录下执行 npm install。`)
    }
  }
  return problems
}

function listRuns(runsDir) {
  let entries
  try {
    entries = fs.readdirSync(runsDir, { withFileTypes: true })
  } catch {
    return []
  }
  const runs = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const run = readJson(path.join(runsDir, entry.name, 'run.json'))
    if (run) runs.push(run)
  }
  return runs.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)))
}

function readOutput(run) {
  try {
    return fs.readFileSync(run.logFile, 'utf8')
  } catch {
    return ''
  }
}

/**
 * 残留：底座登记过且仍存活的进程、仍被监听的测试端口、仍在跑的编排轮次、底座 compose 项目下仍在运行的容器。
 * 外部模式（库连现成的测试服务器）不查容器；docker 命令本身不可用时容器情况记为「无法确认」。
 */
export async function findLeftovers(paths, { ports = resolvePorts({}), composeProject = DEFAULT_COMPOSE_PROJECT, external = false } = {}) {
  const registry = readJson(paths.registry)
  const liveProcesses = (Array.isArray(registry) ? registry : [])
    .filter(record => record && isAlive(record.pid))
    .map(record => `${record.name}（PID ${record.pid}）`)
  const inUse = []
  for (const { name, port } of ports) {
    if (await portInUse(port)) inUse.push(`${name} ${port}`)
  }
  const running = listRuns(paths.runsDir).filter(run => isRunAlive(run)).map(run => run.runId)
  const containers = []
  let containersUnknown = false
  if (!external) {
    const listed = await capture('docker', ['ps', '--filter', `label=com.docker.compose.project=${composeProject}`, '--format', '{{.Names}}'], 15000)
    if (listed.ok) containers.push(...listed.stdout.split(/\r?\n/).map(name => name.trim()).filter(Boolean))
    else containersUnknown = true
  }
  return {
    liveProcesses,
    ports: inUse,
    runningRuns: running,
    containers,
    containersUnknown,
    empty: liveProcesses.length === 0 && inUse.length === 0 && running.length === 0 && containers.length === 0,
  }
}

function describeLeftovers(leftovers) {
  const parts = []
  if (leftovers.liveProcesses.length > 0) parts.push(`底座登记的服务进程还活着：${leftovers.liveProcesses.join('、')}`)
  if (leftovers.ports.length > 0) parts.push(`测试端口仍被占用：${leftovers.ports.join('、')}`)
  if (leftovers.runningRuns.length > 0) parts.push(`已有编排轮次在跑：${leftovers.runningRuns.join('、')}`)
  if (leftovers.containers.length > 0) parts.push(`底座的一次性容器还在运行：${leftovers.containers.join('、')}`)
  return parts.join('；')
}

// ----------------------------------------------------------------------------
// detect
// ----------------------------------------------------------------------------

/** 只读探测。返回 JSON 结构；blocking 非空表示不能开跑 */
export async function detectProject(projectRoot) {
  const info = inspectProject(projectRoot)
  const { root, paths, scripts, baseComplete, target, localEnv, layout } = info
  const blocking = []
  const warnings = []
  const notes = []
  const testingDir = path.join(root, 'testing')
  const pythonTests = fs.existsSync(testingDir) ? countPythonTests(testingDir) : 0

  const specs = fs.existsSync(paths.e2eDir) ? listSpecs(paths.e2eDir) : []
  const frameworkSpecs = specs.filter(file => !file.startsWith('business/')).length
  const businessSpecs = specs.length - frameworkSpecs

  let channel = 'none'
  if (baseComplete) channel = 'ts'
  else if (pythonTests > 0) channel = 'python'
  if (fs.existsSync(paths.e2eDir) && !baseComplete && specs.length > 0) {
    blocking.push(
      `e2e/ 目录里有 ${specs.length} 个 spec，但不是完整的测试底座（缺 env/e2e-env.mjs，或 package.json 里没有 test:isolated / env:down 脚本）。` +
        '多半是升级前的旧测试代码：本技能不做迁移，请人工确认后删除或迁移到新底座。',
    )
  }
  if (channel === 'none' && !fs.existsSync(paths.e2eDir) && pythonTests === 0) {
    warnings.push('项目里没有 e2e/（也没有 testing/）：没有可跑的测试底座。ThirdNet 模板 0.0.71 起随 Admin 模板下发 e2e/，升级模板即可获得；不要手工拷入。')
  }

  const external = Boolean(localEnv.E2E_PG_HOST || localEnv.E2E_REDIS_HOST)
  const composeProject = localEnv.E2E_COMPOSE_PROJECT || DEFAULT_COMPOSE_PROJECT
  const ports = resolvePorts(localEnv, { withMinigram: Boolean(layout.minigram) })

  const playwrightPkg = readJson(path.join(paths.e2eDir, 'node_modules', '@playwright', 'test', 'package.json'))
  const browsersDir = process.env.PLAYWRIGHT_BROWSERS_PATH
    || (process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'ms-playwright')
      : path.join(os.homedir(), '.cache', 'ms-playwright'))
  const chromiumReady = fs.existsSync(browsersDir)
    && fs.readdirSync(browsersDir).some(name => name.startsWith('chromium-'))

  const nodeMajor = Number(process.versions.node.split('.')[0])
  const dotnet = await capture('dotnet', ['--version'])
  const docker = external ? { ok: false, skipped: true } : await capture('docker', ['version', '--format', '{{.Server.Version}}'], 15000)
  const composePlugin = docker.ok ? await capture('docker', ['compose', 'version', '--short'], 15000) : { ok: false }
  const composeStandalone = docker.ok && !composePlugin.ok ? await capture('docker-compose', ['version', '--short'], 15000) : { ok: false }
  const vcs = fs.existsSync(path.join(root, '.git')) ? 'git' : fs.existsSync(path.join(root, '.svn')) ? 'svn' : '无'

  if (channel === 'ts') {
    if (nodeMajor < 22) blocking.push(`Node 版本是 ${process.version}，底座要求 22 及以上。请升级 Node 后重试。`)
    if (!dotnet.ok) blocking.push(`没有可用的 .NET SDK（dotnet --version 失败：${dotnet.stderr || '命令不存在'}）。底座要 dotnet publish 被测后端，请安装 .NET 10 SDK 并确认 NuGet 源已配置。`)
    if (!external) {
      if (!docker.ok) blocking.push(`Docker 不可用（${docker.stderr || docker.stdout || '命令不存在'}）。底座用一次性容器起 PostgreSQL 与 Redis，请先启动 Docker。`)
      else if (!composePlugin.ok && !composeStandalone.ok) warnings.push('docker compose 与 docker-compose 两种形态都没探测到：底座内置了两种形态的自适应，若起环境失败，先确认 Compose 已安装。')
    }
    if (!playwrightPkg) warnings.push('e2e/ 里还没装依赖：开跑前先在 e2e/ 下执行 npm install。')
    if (!chromiumReady) warnings.push('还没安装 Playwright 的 Chromium：开跑前先在 e2e/ 下执行 npx playwright install chromium。')
    if (scripts['test:isolated'] !== 'node env/e2e-env.mjs run-isolated') {
      warnings.push(`e2e/package.json 的 test:isolated 脚本不是底座的默认写法（实际是「${scripts['test:isolated']}」）。本脚本直接调 env/e2e-env.mjs run-isolated，与该脚本的行为可能有出入。`)
    }
    blocking.push(...describeLayoutProblem(info))
    if (layout.minigram) notes.push(`找到小程序前端（${layout.minigram}）：四个项目都会跑。`)
    else notes.push('没找到小程序前端：只跑 admin 与 admin-config 两个项目，小程序用例不执行。')
    if (target?.exclude?.length) notes.push(`e2e/target.json 排除了 ${target.exclude.length} 组框架用例（${target.exclude.slice(0, 3).join('、')}${target.exclude.length > 3 ? '…' : ''}），全量结果不包含它们。`)
    if (external) notes.push('外部模式：测试库与 Redis 用的是现成的测试服务器，本机不起容器；每次 env:up 仍会清空测试库 thirdnet_e2e 与键前缀范围内的 Redis 数据。')
  }

  const leftovers = fs.existsSync(paths.runtimeDir)
    ? await findLeftovers(paths, { ports, composeProject, external })
    : { liveProcesses: [], ports: [], runningRuns: [], containers: [], containersUnknown: false, empty: true }
  if (!leftovers.empty) warnings.push(`发现上一轮的残留——${describeLeftovers(leftovers)}。开跑前先执行 cleanup。`)

  const marker = info.marker
  return {
    orchestratorVersion: VERSION,
    projectRoot: root,
    e2eDir: paths.e2eDir,
    mode: info.mode,
    channel,
    channelNote: channel === 'ts'
      ? info.mode === 'reference'
        ? '走 TS 通道：用这份套件测参考实现（框架仓自己）'
        : '走 TS 通道：用项目内的 e2e/ 底座'
      : channel === 'python'
        ? '只有 Python 通道的测试（testing/）：本技能的执行与报告只支持 TS 底座，Python 套件见 e2e-test-generator'
        : '没有可编排的测试',
    template: marker
      ? { found: true, identity: marker.templateIdentity ?? null, version: marker.templateVersion ?? null, sourceName: marker.sourceName ?? null }
      : { found: false },
    e2e: {
      baseComplete,
      entry: info.entryExists ? 'env/e2e-env.mjs' : null,
      baseVersion: info.pkg?.version ?? null,
      playwrightInstalled: Boolean(playwrightPkg),
      playwrightVersion: playwrightPkg?.version ?? null,
      chromiumReady,
      frameworkSpecs,
      businessSpecs,
      excludedByTarget: target?.exclude ?? [],
    },
    layout: { backend: info.mode === 'project' ? layout.backend : null, web: layout.web, minigram: layout.minigram },
    env: { mode: external ? 'external' : 'docker', composeProject, ports },
    testing: { dir: testingDir, exists: fs.existsSync(testingDir), testFiles: pythonTests },
    prerequisites: {
      node: { version: process.version, ok: nodeMajor >= 22 },
      dotnet: { version: dotnet.ok ? dotnet.stdout : null, ok: dotnet.ok, detail: dotnet.ok ? '' : dotnet.stderr || '命令不存在' },
      docker: { version: docker.ok ? docker.stdout : null, ok: docker.ok, detail: docker.skipped ? '外部模式不需要' : docker.ok ? '' : docker.stderr || '命令不存在' },
      compose: composePlugin.ok ? `docker compose ${composePlugin.stdout}` : composeStandalone.ok ? `docker-compose ${composeStandalone.stdout}` : null,
      vcs,
    },
    leftovers,
    blocking,
    warnings,
    notes,
  }
}

// ----------------------------------------------------------------------------
// start / status / wait / report / cleanup
// ----------------------------------------------------------------------------

function stamp() {
  const now = new Date()
  const pad = (value, size = 2) => String(value).padStart(size, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/** 开跑前的检查（detect 的阻断项 + 残留）。返回 start 输出里要带的提示 */
async function checkBeforeStart(projectRoot, options) {
  const detected = await detectProject(projectRoot)
  if (detected.blocking.length > 0) {
    throw new Error(`项目还不具备开跑条件，先处理下面 ${detected.blocking.length} 项：\n- ${detected.blocking.join('\n- ')}`)
  }
  if (!detected.leftovers.empty && !options.force) {
    throw new Error(`开跑前先清理残留——${describeLeftovers(detected.leftovers)}。执行 cleanup 后重试；确认那些进程、端口与本项目的测试无关，可以加 --force。`)
  }
  const hints = [...detected.warnings, ...detected.notes]
  if (options.grep.length > 0 && options.project.length === 0) {
    hints.push('只给了 --grep：命中的用例只要落在 admin-config / minigram-config 里（标题多含「登录」），Playwright 会把它们依赖的 admin / minigram 整体拉进来，等于全量。只想跑子集请加 --project=admin 或 --project=minigram。')
  }
  if (options.project.length === 0 && options.grep.length === 0) {
    hints.push('这一轮是全量：框架用例 500 条上下，机器空闲时 6 ~ 8 分钟。跑的期间同一台机器上不要再跑构建、单测或另一轮 E2E，否则界面用例会因等待超时而假失败。')
  }
  return hints
}

/** 后台起一轮：派生进程、输出重定向到文件、登记 run.json，立即返回 */
export async function startRun(projectRoot, options) {
  if (options.project.some(name => name === 'admin-config' || name === 'minigram-config')) {
    throw new Error('不要点名 admin-config / minigram-config：它们依赖 admin 与 minigram，依赖项目一律全量跑。只跑某几条请用 --grep 并写 --project=admin 或 --project=minigram。')
  }
  const hints = await checkBeforeStart(projectRoot, options)
  const { paths } = inspectProject(projectRoot)
  const args = buildBaseArgs(options)
  const runId = stamp()
  const runDir = path.join(paths.runsDir, runId)
  fs.mkdirSync(runDir, { recursive: true })
  const logFile = path.join(runDir, 'output.log')
  const output = fs.openSync(logFile, 'a')
  const child = spawn(process.execPath, [paths.entry, 'run-isolated', ...args], {
    cwd: paths.e2eDir,
    detached: true,
    stdio: ['ignore', output, output],
    windowsHide: true,
  })
  const run = {
    runId,
    pid: child.pid,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    args,
    logFile,
    cwd: paths.e2eDir,
  }
  fs.writeFileSync(path.join(runDir, 'run.json'), `${JSON.stringify(run, null, 2)}\n`)
  child.unref()
  fs.closeSync(output)
  return { run, hints }
}

function pickRun(paths, runId) {
  const runs = listRuns(paths.runsDir)
  if (runs.length === 0) throw new Error(`「${paths.runsDir}」下没有任何轮次。先用 start 起一轮。`)
  const run = runId ? runs.find(item => item.runId === runId) : runs.at(-1)
  if (!run) throw new Error(`找不到轮次「${runId}」。已有的轮次：${runs.map(item => item.runId).join('、')}。`)
  return run
}

/** 一轮的状态：在跑 / 已结束（含汇总、JSON 报告归集、结论） */
export async function collectStatus(paths, run) {
  if (isRunAlive(run)) {
    const quietSeconds = Math.round(logAgeMs(run.logFile) / 1000)
    return {
      runId: run.runId,
      state: 'running',
      pid: run.pid,
      startedAt: run.startedAt,
      logFile: run.logFile,
      ...(quietSeconds > 300 ? { note: `日志已经 ${Math.round(quietSeconds / 60)} 分钟没有新内容。环境可能卡住了：看日志尾部，必要时 cleanup。` } : {}),
    }
  }
  const output = parseRunOutput(readOutput(run))
  let finishedAt = run.finishedAt
  try {
    finishedAt ??= fs.statSync(run.logFile).mtime.toISOString()
  } catch {
    finishedAt = null
  }
  const sharedFresh = isWithinRun(paths.results, run, finishedAt)
  const report = readRunFile(paths, run, paths.results, 'results.json', finishedAt)
  const results = summarizeResults(report, { rootDir: paths.e2eDir })
  const meta = readRunFile(paths, run, paths.meta, 'meta.json', finishedAt)
  const { summary, envExitCode } = output
  const verdict = judgeVerdict({ envExitCode, summary })
  return {
    runId: run.runId,
    state: 'finished',
    startedAt: run.startedAt,
    finishedAt,
    args: run.args,
    logFile: run.logFile,
    verdict,
    verdictNote: VERDICT_NOTE[verdict],
    summary,
    envExitCode,
    reportAvailable: results.total > 0,
    htmlReport: sharedFresh && fs.existsSync(paths.htmlReport) ? paths.htmlReport : null,
    projects: results.projects,
    failures: results.failures,
    skipped: results.skipped,
    meta,
    logTail: verdict === 'error' ? stripAnsi(readOutput(run)).trim().split(/\r?\n/).slice(-15) : [],
  }
}

export async function writeReport(paths, run, status) {
  const { summary } = status
  const ranSkips = status.skipped.filter(item => item.ran)
  // 环境脚本没走到 Playwright、也没有这一轮的 JSON 报告：预检或起环境就失败了，没有结果可分级
  const risk = status.envExitCode === null && !status.reportAvailable
    ? classifyRisk({ notRun: true })
    : classifyRisk({
      failures: Math.max(summary.failed, status.failures.length),
      didNotRun: Math.max(summary.didNotRun, status.skipped.length - ranSkips.length),
      unexplainedSkips: ranSkips.filter(item => !item.reason).length,
      explainedSkips: ranSkips.filter(item => item.reason).length,
    })
  const markdown = renderResultsMarkdown({
    run: { ...run, finishedAt: status.finishedAt },
    output: { summary, envExitCode: status.envExitCode },
    results: { projects: status.projects, failures: status.failures, skipped: status.skipped },
    risk,
    meta: status.meta,
  })
  const reportFile = path.join(paths.runsDir, run.runId, 'results.md')
  fs.writeFileSync(reportFile, markdown)
  return { reportFile, risk }
}

/** report 之后该做什么：三种结论各说各的，预检就失败的那一种要指出路 */
export function nextStepOf(status) {
  if (status.verdict === 'green') return '全绿。执行 cleanup 收尾，把结论写进报告（格式见 report-format.md）。'
  if (status.verdict === 'error') {
    return status.reportAvailable
      ? '测试跑过了，但环境没有正常收尾：看 logTail 处理收尾阶段的报错，执行 cleanup，确认没有残留后再决定要不要重跑。'
      : '这一轮没有跑到测试，不算一次有效的执行：看 logTail。报「端口被占用…约 1 分钟后释放」是上一轮的端口还在释放期，'
        + '等约 1 分钟重新 start（不要用 --force）；别的报错先修环境再重新 start。';
  }
  return '没有全绿。按 fix-loop.md 归因：产品问题回工作流修，用例问题改用例；改完先重跑受影响的子集，再跑全量。'
}

export async function cleanupProject(projectRoot) {
  const info = inspectProject(projectRoot)
  const { paths } = info
  if (!info.entryExists) {
    throw new Error(`「${paths.e2eDir}」下没有 env/e2e-env.mjs，不是完整的测试底座，无法调用 env:down。请人工确认没有残留的测试进程与容器。`)
  }
  const down = spawnSync(process.execPath, [paths.entry, 'down'], { cwd: paths.e2eDir, stdio: 'inherit', windowsHide: true })
  const external = Boolean(info.localEnv.E2E_PG_HOST || info.localEnv.E2E_REDIS_HOST)
  const leftovers = await findLeftovers(paths, {
    ports: resolvePorts(info.localEnv, { withMinigram: Boolean(info.layout.minigram) }),
    composeProject: info.localEnv.E2E_COMPOSE_PROJECT || DEFAULT_COMPOSE_PROJECT,
    external,
  })
  const notes = []
  if (leftovers.containersUnknown && !external) notes.push('docker 命令不可用，没法确认底座的一次性容器是否已经销毁。')
  if (leftovers.liveProcesses.length > 0) notes.push('env:down 已经执行，但底座登记的进程还活着：多半是别的套件目录起的，确认后手动结束。')
  if (leftovers.ports.length > 0) notes.push('端口仍被占用：用 netstat -ano | findstr :<端口> 找到占用进程，确认与本项目无关后结束它；刚被正常关闭的连接约 1 分钟后自行释放。')
  return { downExitCode: down.status ?? 1, leftovers, notes, empty: leftovers.empty }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function emit(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

function fail(error) {
  process.stderr.write(`${stripAnsi(error?.message ?? String(error))}\n`)
  process.exitCode = 2
}

// ----------------------------------------------------------------------------
// 入口
// ----------------------------------------------------------------------------

export async function main(argv, { stdout = emit } = {}) {
  const options = parseArgs(argv)
  if (options.command === 'detect') {
    const detected = await detectProject(options.projectRoot)
    stdout(detected)
    process.exitCode = detected.blocking.length > 0 ? 2 : 0
    return detected
  }
  const paths = inspectProject(options.projectRoot).paths
  if (options.command === 'start') {
    const { run, hints } = await startRun(options.projectRoot, options)
    const started = {
      ...run,
      state: 'running',
      hints,
      next: `轮次已后台启动。用 wait --run-id ${run.runId} 等它结束（放进后台任务），结束后依次执行 report、cleanup。`,
    }
    stdout(started)
    process.exitCode = 0
    return started
  }
  if (options.command === 'cleanup') {
    const cleaned = await cleanupProject(options.projectRoot)
    stdout(cleaned)
    process.exitCode = cleaned.downExitCode === 0 && cleaned.empty ? 0 : 1
    return cleaned
  }
  const deadline = Date.now() + options.timeoutSec * 1000
  // 轮次在进入循环前定下来：等待期间若有人又起了一轮，不能悄悄换成那一轮
  const run = pickRun(paths, options.runId)
  let status
  for (;;) {
    status = await collectStatus(paths, run)
    if (status.state === 'finished' || options.command !== 'wait') break
    if (Date.now() >= deadline) {
      stdout({ ...status, waitedSeconds: Math.round(options.timeoutSec), next: '等满了 --timeout 这一轮还没结束：再执行一次 wait 继续等，不要重复 start。' })
      process.exitCode = 3
      return status
    }
    await sleep(Math.max(1, options.intervalSec) * 1000)
  }
  if (options.command === 'report') {
    if (status.state === 'running') throw new Error(`轮次 ${run.runId} 还在跑，等它结束后再出报告。`)
    const { reportFile, risk } = await writeReport(paths, run, status)
    const reported = {
      runId: run.runId,
      reportFile,
      verdict: status.verdict,
      verdictNote: status.verdictNote,
      summary: status.summary,
      risk,
      htmlReport: status.htmlReport,
      failures: status.failures,
      skipped: status.skipped,
    logTail: status.logTail,
    next: nextStepOf(status),
  }
    stdout(reported)
    process.exitCode = status.verdict === 'green' ? 0 : 1
    return reported
  }
  stdout(status)
  process.exitCode = status.state === 'running' ? 3 : status.verdict === 'green' ? 0 : 1
  return status
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (invokedDirectly) {
  main(process.argv.slice(2)).catch(fail)
}
