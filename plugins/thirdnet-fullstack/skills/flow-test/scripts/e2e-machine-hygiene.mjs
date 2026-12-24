// ============================================================================
// e2e-machine-hygiene.mjs — flow-test 编排器的「机器卫生」探测（detect / start 起跑前看一眼机器）
// ============================================================================
// 背景：2026-12-22 框架仓一批没登记的负载进程（9 个 node、约 10 个核）烧了近 5 个小时，期间六轮
// 全量整体慢 2 ~ 3 倍并出假失败——它们不在 processes.json 里、命令行不带项目路径，编排器按登记、
// 按端口的残留检查都看不到。Admin 模板 0.0.82 起底座预检多了「机器卫生」一步
// （e2e/env/lib/machine-hygiene.mjs），编排器在 detect / start 起跑前看同样的两样：
//   - 本套件上一轮的 Playwright 还在跑（命令行带本套件目录的 @playwright/test cli.js test，
//     或 worker 的 workerProcessEntry.js）→ 它是 run-isolated 的普通子进程、不经登记，
//     父进程被杀后会留下来，和新一轮抢同一个测试库
//   - CPU 基线（os.cpus() 两次取样）达到 50% → 机器不空闲，界面用例容易因等待超时假失败，
//     列出最吃 CPU 的进程与各自「占几个核」
// 与底座的接口只有契约层，不做代码级共享：
//   项目 e2e/env/lib/machine-hygiene.mjs 存在（Admin 模板 0.0.82 及以上）→ 起子进程动态 import 它，
//   用它导出的 probeMachine / assessMachine 取结论（source = base：底座的判定规则以后变了，编排器跟着变）；
//   没有这个模块、子进程失败或抛错 → 用本文件自带的探测（source = builtin），口径与 0.0.82 的底座一致。
// 与底座预检的两点不同：① detect / start 只警告、不阻断（底座预检遇到残留 Playwright 会拦下 env:up）；
// ② 最吃 CPU 的进程无论基线高低都算出来带在结果里（给 detect 的输出看），警告仍只在基线达到阈值时发。
// 本模块只做探测，绝不结束任何进程；探测自身读不到东西时 state = skipped，不能因为它挡住一轮。
// Windows 的进程清单走 PowerShell 的 Get-CimInstance Win32_Process（PID、进程名、命令行、累计 CPU 时间；
// Windows 上 os.loadavg() 恒为 0，不能用）；其它平台走 ps -eo pid=,pcpu=,args=。
// ============================================================================

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** CPU 基线达到这个占用率（占全部逻辑核的比例）就警告。与底座的 LOAD_WARN_RATIO 同值 */
export const LOAD_WARN_RATIO = 0.5

/** 列出最吃 CPU 的几个进程。与底座的 TOP_N 同值 */
export const TOP_N = 5

/** CPU 基线的取样窗口（毫秒）。与底座的 SAMPLE_WINDOW_MS 同值 */
export const SAMPLE_WINDOW_MS = 2_000

const CLIP = 160
const SELF_URL = pathToFileURL(fileURLToPath(import.meta.url)).href

/** 子进程的引导代码：参数末三个是 本模块的 URL、底座模块的 URL、套件目录，转到 runBaseProbe */
const CHILD_BOOT = [
  'const args = process.argv.slice(-3)',
  "import(args[0]).then(m => m.runBaseProbe(args[1], args[2]))",
  '.then(result => { process.stdout.write(JSON.stringify(result)) })',
  '.catch(error => { process.stderr.write(String(error?.stack ?? error)); process.exit(3) })',
].join('\n')

/**
 * 这条命令行是不是「本套件的 Playwright 测试进程」。纯函数。
 * 两种入口：@playwright/test 的 cli.js 以 test 子命令启动（playwright test / npx playwright test），
 * 以及 worker 进程的 workerProcessEntry.js。cli.js 的其它子命令（show-report、codegen 等）不算——
 * 它们不碰测试库。必须带本套件目录：别的项目、别的检出的套件各有各的测试库，互不相干。
 * @param {string} commandLine 进程的命令行；取不到（空或 null）返回 false
 * @param {string} suiteDir 套件根目录（本套件的 e2e 目录绝对路径）
 * @param {{ windows?: boolean }} [opts] windows 为 true 时路径不区分大小写（缺省按当前平台）
 */
export function isSuitePlaywright(commandLine, suiteDir, { windows = process.platform === 'win32' } = {}) {
  if (typeof commandLine !== 'string' || commandLine === '' || typeof suiteDir !== 'string' || suiteDir === '') {
    return false
  }
  const slash = text => text.replaceAll('\\', '/')
  const suite = slash(suiteDir).replace(/\/+$/, '') + '/'
  const command = slash(commandLine)
  const inSuite = windows ? command.toLowerCase().includes(suite.toLowerCase()) : command.includes(suite)
  if (!inSuite) return false
  return /@playwright\/test\/cli\.js"?\s+test(?:\s|$)/.test(command) || /\/playwright\/lib\/worker\/workerProcessEntry\.js/.test(command)
}

/**
 * 两次 os.cpus() 取样之间的 CPU 占用率（全部逻辑核合计）。纯函数。
 * Windows 上 os.loadavg() 恒为 0，占用率只能这样算：idle 的增量没占到总增量的那部分就是忙。
 * @param {NodeJS.CpuInfo[]} before 先取的一次（os.cpus() 的形态，时间在每项的 times 下）
 * @param {NodeJS.CpuInfo[]} after 后取的一次
 * @returns {number | null} 0 ~ 1；两次核数对不上或总增量为 0 时返回 null
 */
export function cpuBusyRatio(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after) || before.length === 0 || before.length !== after.length) {
    return null
  }
  const fields = ['user', 'nice', 'sys', 'idle', 'irq']
  let idle = 0
  let total = 0
  for (let i = 0; i < before.length; i++) {
    // 哪个核缺了 times 或数值不合法，整份取样作废
    for (const field of fields) {
      const delta = after[i].times?.[field] - before[i].times?.[field]
      if (!Number.isFinite(delta)) return null
      total += delta
      if (field === 'idle') idle += delta
    }
  }
  return total > 0 ? 1 - idle / total : null
}

/**
 * 两次进程快照的读数之间实际隔了多久。纯函数。
 * Get-CimInstance 的各进程读数是查询进行中依次取到的，落在这份快照那次枚举的中段；所以间隔不是
 * 「枚举结束到下一次枚举开始」，还要加上两次枚举时长的一半——直接用首尾时间差会把两次枚举整个算进去，
 * 负载下每次枚举 2 秒多，窗口被高估、占用被折半。
 * @param {{ firstStart: number, firstEnd: number, secondStart: number, secondEnd: number }} t 四个时间戳（毫秒）
 * @returns {number} 两次快照读数之间的毫秒数
 */
export function snapshotGapMs({ firstStart, firstEnd, secondStart, secondEnd }) {
  const firstMs = firstEnd - firstStart
  const secondMs = secondEnd - secondStart
  return secondStart - firstEnd + (firstMs + secondMs) / 2
}

/**
 * 两次进程快照之间各进程占了几个核（CPU 时间增量 ÷ 墙钟时间；一个满核的进程是 1）。纯函数。
 * 只留第一次快照里就有、且确实在耗 CPU 的进程；没有 PID 复用防护——窗口只有几秒，且结果只用于提示。
 * @param {{ pid: number, cpuMs: number }[]} before 先拍的一次（累计 CPU 毫秒）
 * @param {{ pid: number, cpuMs: number }[]} after 后拍的一次
 * @param {number} wallMs 两次快照之间经过的毫秒数
 * @returns {Map<number, number>} PID → 占用的核数（只含大于 0.05 的）
 */
export function cpuCoresDelta(before, after, wallMs) {
  const first = new Map(before.map(proc => [proc.pid, proc.cpuMs]))
  const cores = new Map()
  if (!(wallMs > 0)) return cores
  for (const proc of after) {
    if (!first.has(proc.pid)) continue
    const used = (proc.cpuMs - first.get(proc.pid)) / wallMs
    if (Number.isFinite(used) && used > 0.05) cores.set(proc.pid, used)
  }
  return cores
}

/**
 * 把一次探测的结果变成结论。纯函数。
 * 与底座的 assessMachine 的差别：top 无论基线高低都算（底座只在基线达到阈值时算）；要打印的行由 hygieneLines 另拼。
 * @param {{ busyRatio: number | null, procs: object[], rates?: Map<number, number>, suiteDir: string,
 *           threshold?: number, topN?: number, windows?: boolean }} args
 *   procs 是进程快照；rates 是 cpuCoresDelta 的结果（没有瞬时值的平台用 procs 自带的 cores）
 * @returns {{ stray: { pid: number, name: string, commandLine: string }[], loadHigh: boolean,
 *            top: { pid: number, name: string, commandLine: string, cores: number }[] }}
 */
export function assessMachine({ busyRatio, procs, rates = new Map(), suiteDir, threshold = LOAD_WARN_RATIO, topN = TOP_N, windows }) {
  const list = Array.isArray(procs) ? procs : []
  const opts = windows === undefined ? {} : { windows }
  const stray = list
    .filter(proc => isSuitePlaywright(proc.commandLine, suiteDir, opts))
    .map(proc => ({ pid: proc.pid, name: proc.name, commandLine: proc.commandLine }))
  const loadHigh = typeof busyRatio === 'number' && busyRatio >= threshold
  const top = list
    .map(proc => ({ pid: proc.pid, name: proc.name, commandLine: proc.commandLine ?? '', cores: proc.cores ?? rates.get(proc.pid) ?? 0 }))
    .filter(proc => proc.cores > 0.05)
    .sort((a, b) => b.cores - a.cores)
    .slice(0, topN)
  return { stray, loadHigh, top }
}

/**
 * 解析 PowerShell `Get-CimInstance Win32_Process … | ConvertTo-Json -Compress` 的输出。纯函数。
 * 只有一个进程时 ConvertTo-Json 输出的是单个对象而不是数组，两种都认。
 * @param {string} jsonText
 * @returns {{ pid: number, name: string, commandLine: string, cpuMs: number }[]}
 */
export function parseWindowsProcesses(jsonText) {
  let parsed
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    return []
  }
  const list = Array.isArray(parsed) ? parsed : [parsed]
  const procs = []
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue
    const pid = Number(item.ProcessId)
    const cpu100ns = Number(item.Cpu100ns)
    if (!Number.isInteger(pid) || pid <= 0) continue
    procs.push({
      pid,
      name: typeof item.Name === 'string' ? item.Name : '（取不到进程名）',
      commandLine: typeof item.CommandLine === 'string' ? item.CommandLine : '',
      cpuMs: Number.isFinite(cpu100ns) ? cpu100ns / 10_000 : 0,
    })
  }
  return procs
}

/**
 * 解析 `ps -eo pid=,pcpu=,args=` 的输出。纯函数。
 * pcpu 是进程生存期内的平均占用（单核百分比），不是瞬时值——非 Windows 平台的提示用它，够看出谁是元凶。
 * @param {string} psText
 * @returns {{ pid: number, name: string, commandLine: string, cores: number }[]}
 */
export function parsePsProcesses(psText) {
  const procs = []
  for (const line of psText.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+([\d.]+)\s+(.+)$/.exec(line)
    if (!match) continue
    const commandLine = match[3].trim()
    procs.push({
      pid: Number(match[1]),
      name: path.basename(commandLine.split(/\s+/)[0]) || '（取不到进程名）',
      commandLine,
      cores: Number(match[2]) / 100,
    })
  }
  return procs
}

/** 跑一条命令只取 stdout；命令不存在、启动失败或超时都返回空串（探测只是辅助，不能盖掉真正的原因） */
export function captureOutput(command, args, { timeoutMs = 20_000 } = {}) {
  return new Promise(resolve => {
    let child
    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    } catch {
      return resolve('')
    }
    let text = ''
    let settled = false
    const finish = value => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish('')
    }, timeoutMs)
    child.stdout.on('data', chunk => { text += chunk })
    child.on('error', () => finish(''))
    child.on('close', () => finish(text))
  })
}

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** 全部进程的 PID、进程名、命令行、累计 CPU 时间（Windows）；读不到返回 null */
async function listWindowsProcesses({ capture: captureImpl = captureOutput } = {}) {
  const script =
    "Get-CimInstance Win32_Process | Select-Object ProcessId,Name,CommandLine," +
    "@{n='Cpu100ns';e={[double]$_.UserModeTime + [double]$_.KernelModeTime}} | ConvertTo-Json -Compress"
  const text = await captureImpl('powershell', ['-NoProfile', '-NonInteractive', '-Command', script])
  return text.trim() === '' ? null : parseWindowsProcesses(text)
}

/** 全部进程的 PID、平均占用、命令行（非 Windows）；读不到返回 null */
async function listPsProcesses({ capture: captureImpl = captureOutput } = {}) {
  const text = await captureImpl('ps', ['-eo', 'pid=,pcpu=,args='])
  return text.trim() === '' ? null : parsePsProcesses(text)
}

/**
 * 编排器自带的探测：进程快照 + CPU 基线；Windows 上再拍一次进程快照，算各进程的瞬时占用。
 * 任何一步读不到都返回 null（调用方记 skipped）。
 * @param {{ suiteDir: string, platform?: string, windowMs?: number }} args
 * @param {{ capture?: Function, sleep?: Function, cpus?: () => NodeJS.CpuInfo[], now?: () => number }} [deps]
 *   capture / sleep / cpus / now 仅供单测替换
 * @returns {Promise<object | null>} assessMachine 的结论加 busyRatio / windowMs
 */
export async function probeBuiltin({ suiteDir, platform = process.platform, windowMs = SAMPLE_WINDOW_MS } = {}, {
  capture: captureImpl = captureOutput,
  sleep: sleepImpl = defaultSleep,
  cpus: cpusImpl = () => os.cpus(),
  now = Date.now,
} = {}) {
  const list = platform === 'win32' ? listWindowsProcesses : listPsProcesses
  const firstStart = now()
  const before = await list({ capture: captureImpl })
  const firstEnd = now()
  if (before === null) return null

  const cpuBefore = cpusImpl()
  await sleepImpl(windowMs)
  const busyRatio = cpuBusyRatio(cpuBefore, cpusImpl())

  const rates = new Map()
  let procs = before
  if (platform === 'win32') {
    // Windows 的进程清单没有瞬时占用：两次快照的 CPU 时间之差就是这段时间的占用（空闲时多花约 1.4 秒）
    const secondStart = now()
    const after = await list({ capture: captureImpl })
    const secondEnd = now()
    if (after === null) return null
    for (const [pid, cores] of cpuCoresDelta(before, after, snapshotGapMs({ firstStart, firstEnd, secondStart, secondEnd }))) {
      rates.set(pid, cores)
    }
    // 命令行用后一次的：新起的元凶在后一次里
    procs = after
  }
  return { busyRatio, windowMs, ...assessMachine({ busyRatio, procs, rates, suiteDir, windowMs, windows: platform === 'win32' }) }
}

/**
 * 子进程入口：复用底座的 machine-hygiene.mjs（Admin 模板 0.0.82 及以上）。
 * 基线没到阈值时底座只拍一次进程快照、算不出各进程的占用——Windows 上再探一次，用两次的快照补上 top。 * @param {string} baseModuleUrl 底座模块的 file:// URL
 * @param {string} suiteDir 套件根目录
 * @param {{ load?: (url: string) => Promise<object>, now?: () => number }} [deps] 仅供单测替换
 * @returns {Promise<object>} 结论：busyRatio / windowMs / stray / loadHigh / top（给父进程 JSON 序列化，不含 Map）
 */
export async function runBaseProbe(baseModuleUrl, suiteDir, { load = url => import(url), now = Date.now } = {}) {
  const mod = await load(baseModuleUrl)
  if (typeof mod.probeMachine !== 'function' || typeof mod.assessMachine !== 'function') {
    throw new Error('底座的 machine-hygiene.mjs 没有导出 probeMachine / assessMachine，不是约定的模块')
  }
  const windowMs = Number.isFinite(mod.SAMPLE_WINDOW_MS) ? mod.SAMPLE_WINDOW_MS : SAMPLE_WINDOW_MS
  const threshold = Number.isFinite(mod.LOAD_WARN_RATIO) ? mod.LOAD_WARN_RATIO : LOAD_WARN_RATIO
  const topN = Number.isInteger(mod.TOP_N) ? mod.TOP_N : TOP_N
  const t1 = now()
  const first = await mod.probeMachine(windowMs)
  const d1 = now() - t1
  if (!first || typeof first !== 'object' || !Array.isArray(first.procs)) {
    throw new Error('底座的 probeMachine 没有返回探测结果')
  }
  let { procs, rates } = first
  if (process.platform === 'win32' && !(rates instanceof Map && rates.size > 0)) {
    const t2 = now()
    const second = await mod.probeMachine(windowMs)
    const d2 = now() - t2
    if (second && Array.isArray(second.procs)) {
      // 两次读数都落在各自枚举的中段：间隔 = 两次调用的起点差 + 两次耗时差的一半
      const gapMs = t2 - t1 + (d2 - d1) / 2
      rates = mod.cpuCoresDelta(first.procs, second.procs, gapMs)
      procs = second.procs
    }
  }
  const assessed = await mod.assessMachine({ busyRatio: first.busyRatio, procs, rates, suiteDir, threshold, topN, windowMs })
  // 底座的 assessMachine 只在基线到阈值时列「最吃 CPU 的进程」：机器空闲时它给空数组，
  // 这里用同一份快照与占用率按同样的口径补出来（编排器的 detect 无论基线高低都带这一项）
  const top = assessed.top?.length > 0
    ? assessed.top
    : assessMachine({ busyRatio: first.busyRatio, procs, rates, suiteDir, topN, windows: process.platform === 'win32' }).top
  return { busyRatio: first.busyRatio, windowMs, stray: assessed.stray ?? [], loadHigh: assessed.loadHigh === true, top }
}

/** 起一个 node 子进程跑 CHILD_BOOT，参数接在后面。返回 { ok, stdout, stderr, error }，启动失败与超时都算不 ok */
function runNode(args) {
  return new Promise(resolve => {
    let child
    try {
      child = spawn(process.execPath, ['--input-type=module', '-e', CHILD_BOOT, '--', ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      return resolve({ ok: false, stdout: '', stderr: '', error: String(error?.message ?? error) })
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = value => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish({ ok: false, stdout: '', stderr: '', error: '底座的 machine-hygiene 子进程 40 秒没有返回' })
    }, 40_000)
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', error => finish({ ok: false, stdout, stderr, error: String(error?.message ?? error) }))
    child.on('close', code => finish({ ok: code === 0, stdout: stdout.trim(), stderr: stderr.trim(), error: '' }))
  })
}

/**
 * 用底座的 machine-hygiene.mjs 探测。项目里没有这个模块（Admin 模板 0.0.82 以下）返回 null；
 * 子进程失败、输出不是 JSON 都抛错，由 probeMachineHygiene 回退到自带探测。
 * @param {string} e2eDir 底座目录（项目的 e2e/）
 * @param {string} suiteDir 套件根目录
 * @param {{ runNode?: (args: string[]) => Promise<{ ok: boolean, stdout: string, stderr: string, error?: string }>, selfUrl?: string }} [deps]
 *   仅供单测替换
 */
export async function probeBase(e2eDir, suiteDir, { runNode: runNodeImpl = runNode, selfUrl = SELF_URL } = {}) {
  if (typeof e2eDir !== 'string' || e2eDir === '' || typeof suiteDir !== 'string' || suiteDir === '') return null
  const modulePath = path.join(e2eDir, 'env', 'lib', 'machine-hygiene.mjs')
  if (!fs.existsSync(modulePath)) return null
  const run = await runNodeImpl([selfUrl, pathToFileURL(modulePath).href, suiteDir])
  if (!run.ok) throw new Error(`底座的 machine-hygiene 子进程失败：${run.error || run.stderr || '没有输出'}`)
  return JSON.parse(run.stdout)
}

/** 统一成编排器输出的形态：源、CPU 基线、最吃 CPU 的进程、残留的 Playwright */
function normalize(raw, source) {
  const busyRatio = typeof raw.busyRatio === 'number' ? raw.busyRatio : null
  const windowMs = Number.isFinite(raw.windowMs) ? raw.windowMs : SAMPLE_WINDOW_MS
  const threshold = Number.isFinite(raw.threshold) ? raw.threshold : LOAD_WARN_RATIO
  return {
    source,
    state: 'ok',
    cpu: { busyRatio, percent: busyRatio === null ? null : Math.round(busyRatio * 100), windowMs, threshold, high: busyRatio !== null && busyRatio >= threshold },
    top: (Array.isArray(raw.top) ? raw.top : [])
      .map(proc => ({ pid: proc.pid, name: proc.name ?? '', commandLine: proc.commandLine ?? '', cores: Number((proc.cores ?? 0).toFixed(2)) })),
    strayPlaywright: (Array.isArray(raw.stray) ? raw.stray : [])
      .map(proc => ({ pid: proc.pid, name: proc.name ?? '', commandLine: proc.commandLine ?? '' })),
  }
}

const skippedResult = reason => ({ source: null, state: 'skipped', reason, cpu: null, top: [], strayPlaywright: [] })

/**
 * 探测一次机器卫生：底座带 machine-hygiene.mjs 就复用它，否则（或它失败时）用编排器自带的探测。
 * 绝不抛异常、绝不结束进程——读不到就是 state = skipped。
 * @param {{ e2eDir?: string | null, suiteDir?: string | null }} target e2eDir 是底座目录（Python 通道没有），suiteDir 是套件根目录
 * @param {{ probeBase?: Function, probeBuiltin?: Function }} [deps] 仅供单测替换
 * @returns {Promise<{ source: 'base' | 'builtin' | null, state: 'ok' | 'skipped', reason?: string, note?: string,
 *            cpu: { busyRatio: number | null, percent: number | null, windowMs: number, threshold: number, high: boolean } | null,
 *            top: object[], strayPlaywright: object[] }>}
 */
export async function probeMachineHygiene({ e2eDir = null, suiteDir = null } = {}, { probeBase: probeBaseImpl = probeBase, probeBuiltin: probeBuiltinImpl = probeBuiltin } = {}) {
  if (typeof suiteDir !== 'string' || suiteDir === '') return skippedResult('没有套件目录')
  let note = ''
  if (typeof e2eDir === 'string' && e2eDir !== '') {
    try {
      const raw = await probeBaseImpl(e2eDir, suiteDir)
      if (raw) return normalize(raw, 'base')
    } catch (error) {
      note = `底座的 machine-hygiene 探测失败（${error?.message ?? String(error)}），改用编排器自带探测`
    }
  }
  try {
    const raw = await probeBuiltinImpl({ suiteDir })
    if (raw) return { ...normalize(raw, 'builtin'), ...(note ? { note } : {}) }
    return skippedResult(note ? `${note}；自带探测也读不到进程清单` : '读不到进程清单')
  } catch (error) {
    return skippedResult(`${note ? `${note}；` : ''}自带探测出错（${error?.message ?? String(error)}）`)
  }
}

/** 命令行截断：太长的只留前 CLIP 个字符，取不到的写明取不到 */
function clip(commandLine) {
  const text = commandLine === '' ? '（取不到命令行）' : commandLine
  return text.length > CLIP ? `${text.slice(0, CLIP)}…` : text
}

/**
 * 给人看的几行：CPU 基线、最吃 CPU 的进程、本套件残留的 Playwright。纯函数。
 * detect 的输出原样带出；start 的 hints 也用这几行。
 * @returns {string[]}
 */
export function hygieneLines(result) {
  if (!result || result.state !== 'ok') return [`机器卫生：没有取到（${result?.reason ?? '没有探测'}），不影响开跑`]
  const where = result.source === 'base' ? '底座 machine-hygiene' : '编排器自带探测'
  const lines = [
    `机器卫生：CPU 基线 ${result.cpu.percent === null ? '取不到' : `${result.cpu.percent}%`}（${Math.round(result.cpu.windowMs / 1000)} 秒窗口，${where}）` +
      (result.cpu.high ? '——机器不空闲，界面用例容易因等待超时假失败' : ''),
  ]
  if (result.top.length > 0) {
    lines.push('  最吃 CPU 的进程：')
    for (const proc of result.top) {
      lines.push(`  - PID ${proc.pid} ${proc.name} 占 ${proc.cores.toFixed(1)} 核  ${clip(proc.commandLine)}`)
    }
  }
  for (const proc of result.strayPlaywright) {
    lines.push(`  本套件上一轮的 Playwright 还在跑：PID ${proc.pid} ${proc.name}  ${clip(proc.commandLine)}`)
  }
  return lines
}

/**
 * 要进 detect 的 warnings 的几条（只警告、不阻断）。纯函数。
 * @returns {string[]}
 */
export function hygieneWarnings(result) {
  if (!result || result.state !== 'ok') return []
  const warnings = []
  if (result.strayPlaywright.length > 0) {
    const pids = result.strayPlaywright.map(proc => proc.pid).join('、')
    warnings.push(
      `本套件上一轮的 Playwright 还在跑（PID ${pids}），新一轮会和它抢同一个测试库：先结束它再起跑` +
      '（Windows：taskkill /PID <PID> /T /F，Git Bash 里斜杠要写成两个：taskkill //PID <PID> //T //F；其它平台：kill <PID>）。' +
      'detect 只警告不阻断；Admin 模板 0.0.82 及以上的底座预检遇到它会直接拦下 env:up。',
    )
  }
  if (result.cpu.high) {
    warnings.push(
      `机器不空闲：CPU 基线 ${result.cpu.percent}%（阈值 ${Math.round(result.cpu.threshold * 100)}%），最吃 CPU 的进程见 machineHygiene.top——` +
        '界面用例容易因等待超时假失败。先结束不该在跑的进程再开一轮；确实要带着负载跑，归因失败时把这一条记下来。',
    )
  }
  return warnings
}
