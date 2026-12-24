// e2e-machine-hygiene.mjs 的单测：node --test skills/flow-test/scripts/e2e-machine-hygiene.test.mjs
// 进程清单、取样时钟、CPU 读数全部注入假实现：不跑 PowerShell / ps，也不真等 2 秒的取样窗口；
// 只有「子进程契约」一条起真实的 node 子进程，底座模块是临时目录里的假实现。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  LOAD_WARN_RATIO,
  SAMPLE_WINDOW_MS,
  TOP_N,
  assessMachine,
  cpuBusyRatio,
  cpuCoresDelta,
  hygieneLines,
  hygieneWarnings,
  isSuitePlaywright,
  parsePsProcesses,
  parseWindowsProcesses,
  probeBase,
  probeBuiltin,
  probeMachineHygiene,
  runBaseProbe,
  snapshotGapMs,
} from './e2e-machine-hygiene.mjs'

const SUITE = 'C:\\proj\\backend\\Demo.Admin\\e2e'
const WORKER = `${SUITE}\\node_modules\\playwright\\lib\\worker\\workerProcessEntry.js`
const CLI = `node ${SUITE}\\node_modules\\@playwright\\test\\cli.js test --workers=4`

/** Windows 两次快照：PID 10 在窗口里用掉 50 秒 CPU 时间，PID 11 几乎没用 */
const winSnapshot = (cpu10, cpu11) => JSON.stringify([
  { ProcessId: 10, Name: 'node.exe', CommandLine: CLI, Cpu100ns: cpu10 },
  { ProcessId: 11, Name: 'System', CommandLine: '', Cpu100ns: cpu11 },
])
const WIN_BEFORE = winSnapshot(50_000_000, 1_000_000)
const WIN_AFTER = winSnapshot(550_000_000, 1_100_000)
const CORE = extra => ({ model: 'x', speed: 0, times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0, ...extra } })
/** 两个逻辑核，窗口里合计 40% 忙 */
const CPUS_BEFORE = [CORE({ user: 50, sys: 50, idle: 400 }), CORE({ user: 50, sys: 50, idle: 400 })]
const CPUS_AFTER_40 = [CORE({ user: 90, sys: 90, idle: 520 }), CORE({ user: 90, sys: 90, idle: 520 })]
const CPUS_AFTER_100 = [CORE({ user: 150, sys: 150, idle: 400 }), CORE({ user: 150, sys: 150, idle: 400 })]

test('常量与底座同值：阈值 50%、前 5 个、2 秒窗口', () => {
  assert.equal(LOAD_WARN_RATIO, 0.5)
  assert.equal(TOP_N, 5)
  assert.equal(SAMPLE_WINDOW_MS, 2_000)
})

test('isSuitePlaywright：只认本套件目录下的 cli.js test 与 worker；show-report、别的套件、空命令行都不算', () => {
  assert.equal(isSuitePlaywright(CLI, SUITE), true)
  assert.equal(isSuitePlaywright(WORKER, SUITE), true)
  assert.equal(isSuitePlaywright(WORKER.replaceAll('e2e', 'E2E'), SUITE, { windows: true }), true)
  assert.equal(isSuitePlaywright(WORKER.replaceAll('e2e', 'E2E'), SUITE, { windows: false }), false)
  assert.equal(isSuitePlaywright(`node ${SUITE}\\node_modules\\@playwright\\test\\cli.js show-report`, SUITE), false)
  assert.equal(isSuitePlaywright(`node ${SUITE}\\node_modules\\@playwright\\test\\cli.js codegen`, SUITE), false)
  assert.equal(isSuitePlaywright(WORKER.replace('Demo.Admin', 'Other.Admin'), SUITE), false)
  assert.equal(isSuitePlaywright(WORKER, `${SUITE}-other`), false)
  assert.equal(isSuitePlaywright('', SUITE), false)
  assert.equal(isSuitePlaywright(null, SUITE), false)
  assert.equal(isSuitePlaywright(CLI, ''), false)
  assert.equal(isSuitePlaywright(`"${SUITE}\\node_modules\\@playwright\\test\\cli.js" test`, SUITE), true)
})

test('cpuBusyRatio：idle 的增量没占到总增量的那部分是忙；核数对不上、缺字段、总增量为 0 都返回 null', () => {
  assert.ok(Math.abs(cpuBusyRatio(CPUS_BEFORE, CPUS_AFTER_40) - 0.4) < 1e-9)
  assert.equal(cpuBusyRatio(CPUS_BEFORE, CPUS_AFTER_100), 1)
  assert.equal(cpuBusyRatio(CPUS_BEFORE, [CPUS_BEFORE[0]]), null)
  assert.equal(cpuBusyRatio([], []), null)
  assert.equal(cpuBusyRatio(CPUS_BEFORE, [CORE({ user: 90, sys: 90, idle: 520 }), { times: { user: 1 } }]), null)
  assert.equal(cpuBusyRatio(CPUS_BEFORE, CPUS_BEFORE), null)
})

test('snapshotGapMs：两次读数都落在各自枚举的中段——间隔 = 空档 + 两次枚举时长的一半', () => {
  assert.equal(snapshotGapMs({ firstStart: 0, firstEnd: 1400, secondStart: 3400, secondEnd: 5000 }), 3400 - 1400 + 700 + 800)
})

test('cpuCoresDelta：只算两次快照里都有的进程，占用超过 0.05 核才列；窗口不是正数返回空', () => {
  const before = [{ pid: 10, cpuMs: 5000 }, { pid: 11, cpuMs: 100 }, { pid: 12, cpuMs: 0 }]
  const after = [{ pid: 10, cpuMs: 55000 }, { pid: 11, cpuMs: 110 }, { pid: 13, cpuMs: 9000 }]
  assert.deepEqual([...cpuCoresDelta(before, after, 4000)], [[10, 12.5]])
  assert.equal(cpuCoresDelta(before, after, 0).size, 0)
  assert.equal(cpuCoresDelta(before, after, NaN).size, 0)
})

test('assessMachine：残留的 Playwright、基线是否到阈值；top 无论基线高低都算，按占用排序、最多 topN 个', () => {
  const procs = [
    { pid: 10, name: 'node.exe', commandLine: WORKER, cpuMs: 0 },
    { pid: 20, name: 'chrome.exe', commandLine: 'C:\\chrome.exe --type=renderer', cpuMs: 0 },
    { pid: 30, name: 'ide.exe', commandLine: 'C:\\ide.exe', cpuMs: 0 },
    { pid: 40, name: 'tiny.exe', commandLine: 'C:\\tiny.exe', cpuMs: 0 },
    { pid: 50, name: 'other.exe', commandLine: 'D:\\other\\e2e\\node_modules\\playwright\\lib\\worker\\workerProcessEntry.js', cpuMs: 0 },
  ]
  const rates = new Map([[10, 1.2], [20, 4.5], [30, 2], [40, 0.01]])
  const idle = assessMachine({ busyRatio: 0.1, procs, rates, suiteDir: SUITE })
  assert.deepEqual(idle.stray, [{ pid: 10, name: 'node.exe', commandLine: WORKER }])
  assert.equal(idle.loadHigh, false)
  assert.deepEqual(idle.top.map(proc => [proc.pid, proc.cores]), [[20, 4.5], [30, 2], [10, 1.2]])
  const high = assessMachine({ busyRatio: 0.5, procs, rates, suiteDir: SUITE })
  assert.equal(high.loadHigh, true)
  assert.deepEqual(assessMachine({ busyRatio: 0.49, procs, rates, suiteDir: SUITE, topN: 1 }).top.map(proc => proc.pid), [20])
  // 非 Windows：ps 的输出自带生存期平均占用，不靠 rates
  const ps = parsePsProcesses('  77 150.0 /usr/bin/loadgen\n  78   0.0 bash\n')
  assert.deepEqual(assessMachine({ busyRatio: null, procs: ps, suiteDir: SUITE, windows: false }).top.map(proc => [proc.pid, proc.cores]), [[77, 1.5]])
  assert.equal(assessMachine({ busyRatio: null, procs: ps, suiteDir: SUITE }).loadHigh, false)
  assert.deepEqual(assessMachine({ busyRatio: 1, procs: undefined, suiteDir: SUITE }), { stray: [], loadHigh: true, top: [] })
})

test('parseWindowsProcesses：数组与单个对象都认；坏 JSON、非正 PID 跳过；取不到的进程名 / 命令行写明，CPU 时间按 100 纳秒折成毫秒', () => {
  const procs = parseWindowsProcesses(WIN_BEFORE)
  assert.deepEqual(procs, [
    { pid: 10, name: 'node.exe', commandLine: CLI, cpuMs: 5000 },
    { pid: 11, name: 'System', commandLine: '', cpuMs: 100 },
  ])
  // 系统进程常常读不到命令行：只要 PID 有效就留着（它仍可能是最吃 CPU 的那个）
  assert.deepEqual(parseWindowsProcesses(JSON.stringify({ ProcessId: 7 })), [{ pid: 7, name: '（取不到进程名）', commandLine: '', cpuMs: 0 }])
  assert.equal(parseWindowsProcesses(JSON.stringify({ ProcessId: 7, Name: 'a.exe' }))[0].cpuMs, 0)
  assert.equal(parseWindowsProcesses(JSON.stringify({ ProcessId: 0, Name: 'a.exe' })).length, 0)
  assert.equal(parseWindowsProcesses(JSON.stringify({ ProcessId: -1, Name: 'a.exe' })).length, 0)
  assert.equal(parseWindowsProcesses(JSON.stringify({ ProcessId: 7, Name: 'a.exe', Cpu100ns: '12', CommandLine: 5 }))[0].commandLine, '')
  assert.deepEqual(parseWindowsProcesses('not json'), [])
  assert.deepEqual(parseWindowsProcesses(JSON.stringify([null, 3])), [])
  assert.deepEqual(parseWindowsProcesses(''), [])
})

test('parsePsProcesses：PID、平均占用（单核百分比折成核数）、命令行；表头之类的行跳过', () => {
  assert.deepEqual(parsePsProcesses('  PID %CPU COMMAND\n  100 12.5 node /srv/x/e2e/cli.js test\n\n 101 0.0 /usr/sbin/sshd -D\n'), [
    { pid: 100, name: 'node', commandLine: 'node /srv/x/e2e/cli.js test', cores: 0.125 },
    { pid: 101, name: 'sshd', commandLine: '/usr/sbin/sshd -D', cores: 0 },
  ])
  assert.deepEqual(parsePsProcesses(''), [])
})

/** 注入假时钟：按调用顺序出数 */
const ticker = values => {
  let i = 0
  return () => values[Math.min(i++, values.length - 1)]
}

/** 注入假的进程清单命令：按调用次序返回，用完以后一直返回最后一个 */
const scripted = outputs => {
  let i = 0
  return async () => outputs[Math.min(i++, outputs.length - 1)]
}

test('probeBuiltin（Windows）：两次进程快照 + CPU 取样；基线没到阈值也算出 top，残留的 Playwright 认得出', async () => {
  const calls = []
  const slept = []
  let cpuReads = 0
  const result = await probeBuiltin({ suiteDir: SUITE, platform: 'win32' }, {
    capture: async (command, args) => { calls.push([command, ...args]); return calls.length === 1 ? WIN_BEFORE : WIN_AFTER },
    sleep: async ms => { slept.push(ms) },
    cpus: () => (cpuReads++ === 0 ? CPUS_BEFORE : CPUS_AFTER_40),
    // 首次枚举 0 → 1000，等 2 秒，第二次枚举 4000 → 5000：读数间隔 = 3000 + 500 + 500 = 4000 毫秒
    now: ticker([0, 1000, 4000, 5000]),
  })
  assert.ok(Math.abs(result.busyRatio - 0.4) < 1e-9)
  assert.equal(result.loadHigh, false)
  assert.equal(result.windowMs, SAMPLE_WINDOW_MS)
  assert.deepEqual(slept, [SAMPLE_WINDOW_MS])
  assert.deepEqual(result.top, [{ pid: 10, name: 'node.exe', commandLine: CLI, cores: 12.5 }])
  assert.deepEqual(result.stray, [{ pid: 10, name: 'node.exe', commandLine: CLI }])
  assert.equal(calls.length, 2)
  for (const call of calls) {
    assert.equal(call[0], 'powershell')
    assert.deepEqual(call.slice(1, 4), ['-NoProfile', '-NonInteractive', '-Command'])
    assert.match(call[4], /Get-CimInstance Win32_Process/)
    assert.match(call[4], /ConvertTo-Json -Compress/)
  }
})

test('probeBuiltin（Windows）：基线到阈值时 loadHigh 为 true；两次快照同一份列不出进程；任一次读不到进程清单返回 null', async () => {
  let cpuReads = 0
  const cpus = () => (cpuReads++ === 0 ? CPUS_BEFORE : CPUS_AFTER_100)
  const high = await probeBuiltin({ suiteDir: SUITE, platform: 'win32' }, {
    capture: scripted([WIN_BEFORE, WIN_AFTER]), sleep: async () => {}, cpus, now: ticker([0, 1000, 4000, 5000]),
  })
  assert.equal(high.busyRatio, 1)
  assert.equal(high.loadHigh, true)
  assert.deepEqual(high.top.map(proc => [proc.pid, proc.cores]), [[10, 12.5]])

  cpuReads = 0
  const same = await probeBuiltin({ suiteDir: SUITE, platform: 'win32' }, {
    capture: scripted([WIN_BEFORE]), sleep: async () => {}, cpus, now: ticker([0, 1000, 4000, 5000]),
  })
  assert.equal(same.loadHigh, true)
  assert.equal(same.top.length, 0, '两次快照同一份：没有 CPU 时间增量，列不出进程')

  const noWait = { sleep: async () => {}, cpus: () => CPUS_BEFORE, now: ticker([0, 0, 0, 0]) }
  assert.equal(await probeBuiltin({ suiteDir: SUITE, platform: 'win32' }, { ...noWait, capture: scripted(['']) }), null)
  // 第二次读不到同样作废（调用方记 skipped，不拿半份数据下结论）
  assert.equal(await probeBuiltin({ suiteDir: SUITE, platform: 'win32' }, { ...noWait, capture: scripted([WIN_BEFORE, '']) }), null)
})

test('probeBuiltin（非 Windows）：ps 一次就够，占用用生存期平均值', async () => {
  const calls = []
  const result = await probeBuiltin({ suiteDir: '/srv/proj/e2e', platform: 'linux', windowMs: 500 }, {
    capture: async (command, args) => { calls.push([command, ...args]); return '  100 150.0 node /srv/proj/e2e/node_modules/@playwright/test/cli.js test\n  101 0.0 bash\n' },
    sleep: async () => {},
    cpus: () => CPUS_BEFORE,
  })
  assert.deepEqual(calls, [['ps', '-eo', 'pid=,pcpu=,args=']])
  assert.equal(result.busyRatio, null)
  assert.equal(result.windowMs, 500)
  assert.equal(result.stray.length, 1)
  assert.deepEqual(result.top.map(proc => [proc.pid, proc.cores]), [[100, 1.5]])
})

/** 假的底座模块：probeMachine 按调用次序出结果；listTop 为 false 时照 0.0.82 底座的做法——只在基线到阈值时列 top */
function fakeBase({ results, probeMachine, listTop = true } = {}) {
  const calls = { probe: 0, assess: [] }
  const mod = {
    SAMPLE_WINDOW_MS: 2_000,
    LOAD_WARN_RATIO: 0.5,
    TOP_N: 5,
    cpuCoresDelta,
    async probeMachine(windowMs) {
      calls.probe++
      calls.windowMs = windowMs
      return probeMachine ? probeMachine(calls.probe) : results[calls.probe - 1]
    },
    assessMachine(args) {
      calls.assess.push(args)
      const top = listTop || args.busyRatio >= 0.5 ? [...args.rates].map(([pid, cores]) => ({ pid, name: 'node.exe', commandLine: CLI, cores })) : []
      return { stray: [], loadHigh: args.busyRatio >= 0.5, top }
    },
  }
  return { mod, calls }
}
const procs10 = cpuMs => [{ pid: 10, name: 'node.exe', commandLine: CLI, cpuMs }]

test('runBaseProbe：底座只拍了一次快照时（基线没到阈值）再探一次补出 top；基线高时底座自己算好了，不再探', async () => {
  const idle = fakeBase({ results: [
    { busyRatio: 0.1, procs: procs10(5000), rates: new Map(), windowMs: 2_000 },
    { busyRatio: 0.1, procs: procs10(55000), rates: new Map(), windowMs: 2_000 },
  ] })
  // 调用一 0 → 4000，调用二 10000 → 14000：两次读数间隔 10000 毫秒，PID 10 用掉 50 秒 → 5 核
  const result = await runBaseProbe('file:///base.mjs', SUITE, { load: async () => idle.mod, now: ticker([0, 4000, 10000, 14000]) })
  assert.equal(result.busyRatio, 0.1)
  assert.equal(result.loadHigh, false)
  assert.equal(result.windowMs, 2_000)
  assert.equal(idle.calls.windowMs, 2_000)
  if (process.platform === 'win32') {
    assert.equal(idle.calls.probe, 2)
    assert.deepEqual(result.top.map(proc => [proc.pid, proc.cores]), [[10, 5]])
    assert.deepEqual([...idle.calls.assess[0].rates], [[10, 5]])
  } else {
    assert.equal(idle.calls.probe, 1)
    assert.equal(result.top.length, 0)
  }

  const high = fakeBase({ results: [{ busyRatio: 0.9, procs: procs10(55000), rates: new Map([[10, 3]]), windowMs: 2_000 }] })
  const highResult = await runBaseProbe('file:///base.mjs', SUITE, { load: async () => high.mod, now: ticker([0, 0, 0, 0]) })
  assert.equal(high.calls.probe, 1)
  assert.equal(highResult.loadHigh, true)
  assert.deepEqual(highResult.top.map(proc => [proc.pid, proc.cores]), [[10, 3]])
  assert.equal(high.calls.assess[0].suiteDir, SUITE)
})

test('runBaseProbe：0.0.82 的底座在机器空闲时不列 top（只在基线到阈值时列）——编排器用同一份快照与占用率把 top 补出来', { skip: process.platform !== 'win32' && '补拍第二次快照只在 Windows 上做' }, async () => {
  const idle = fakeBase({ listTop: false, results: [
    { busyRatio: 0.1, procs: [...procs10(5000), { pid: 11, name: 'chrome.exe', commandLine: 'C:\\chrome.exe', cpuMs: 1000 }], rates: new Map(), windowMs: 2_000 },
    { busyRatio: 0.1, procs: [...procs10(25000), { pid: 11, name: 'chrome.exe', commandLine: 'C:\\chrome.exe', cpuMs: 21000 }], rates: new Map(), windowMs: 2_000 },
  ] })
  // 调用一 0 → 4000，调用二 8000 → 12000：两次读数间隔 = 8000 + 0 = 8000 毫秒，两个进程各用掉 20 秒 → 各 2.5 核
  const result = await runBaseProbe('file:///base.mjs', SUITE, { load: async () => idle.mod, now: ticker([0, 4000, 8000, 12000]) })
  assert.equal(idle.calls.probe, 2)
  assert.equal(result.loadHigh, false)
  assert.deepEqual(result.top.map(proc => [proc.pid, proc.cores]), [[10, 2.5], [11, 2.5]])
  assert.deepEqual(result, { busyRatio: 0.1, windowMs: 2_000, stray: [], loadHigh: false, top: result.top })
})

test('runBaseProbe：底座模块不是约定的形态、或它没读到机器状态，抛错交给调用方回退', async () => {
  await assert.rejects(runBaseProbe('file:///x.mjs', SUITE, { load: async () => ({ probeMachine() {} }) }), /没有导出 probeMachine \/ assessMachine/)
  await assert.rejects(runBaseProbe('file:///x.mjs', SUITE, { load: async () => fakeBase({ results: [null] }).mod }), /没有返回探测结果/)
})

test('probeBase：没有底座模块返回 null、不起子进程；有就起子进程并解析它的 JSON，失败与坏输出抛错', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hygiene-base-'))
  const e2e = path.join(root, 'e2e')
  try {
    let spawned = 0
    assert.equal(await probeBase(e2e, SUITE, { runNode: async () => { spawned++; return { ok: true, stdout: '{}', stderr: '' } } }), null)
    assert.equal(spawned, 0)
    assert.equal(await probeBase(null, SUITE, { runNode: async () => { spawned++; return { ok: true, stdout: '{}', stderr: '' } } }), null)

    fs.mkdirSync(path.join(e2e, 'env', 'lib'), { recursive: true })
    const modulePath = path.join(e2e, 'env', 'lib', 'machine-hygiene.mjs')
    fs.writeFileSync(modulePath, 'export const probeMachine = () => null\n')
    const args = []
    const raw = { busyRatio: 0.3, windowMs: 2000, stray: [], loadHigh: false, top: [] }
    const result = await probeBase(e2e, SUITE, { runNode: async a => { args.push(a); return { ok: true, stdout: JSON.stringify(raw), stderr: '' } } })
    assert.deepEqual(result, raw)
    assert.equal(args.length, 1)
    assert.match(args[0][0], /^file:\/\/.*e2e-machine-hygiene\.mjs$/)
    assert.equal(decodeURIComponent(args[0][1]), `${pathToFileUrl(modulePath)}`)
    assert.equal(args[0][2], SUITE)

    await assert.rejects(probeBase(e2e, SUITE, { runNode: async () => ({ ok: false, stdout: '', stderr: 'Error: x', error: '' }) }), /子进程失败：Error: x/)
    await assert.rejects(probeBase(e2e, SUITE, { runNode: async () => ({ ok: true, stdout: 'not json', stderr: '' }) }), SyntaxError)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

function pathToFileUrl(file) {
  return new URL(`file://${file.replaceAll('\\', '/')}`).href
}

test('子进程契约：底座模块是临时目录里的假实现，真的起一个 node 子进程跑完 round-trip', { skip: process.platform !== 'win32' && '只在 Windows 上验证过' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hygiene-child-'))
  const e2e = path.join(root, 'e2e')
  const lib = path.join(e2e, 'env', 'lib')
  fs.mkdirSync(lib, { recursive: true })
  try {
    fs.writeFileSync(path.join(lib, 'machine-hygiene.mjs'), [
      "import path from 'node:path'",
      'export const SAMPLE_WINDOW_MS = 10',
      'export const LOAD_WARN_RATIO = 0.5',
      'export const TOP_N = 5',
      'export async function probeMachine() {',
      "  const suiteDir = process.argv.at(-1)",
      '  return { busyRatio: 0.25, windowMs: 10, rates: new Map(), procs: [{ pid: process.ppid, name: \'node.exe\', commandLine: path.join(suiteDir, \'node_modules\', \'playwright\', \'lib\', \'worker\', \'workerProcessEntry.js\'), cpuMs: 1000 }] }',
      '}',
      'export function cpuCoresDelta() { return new Map() }',
      'export function assessMachine({ busyRatio, procs, suiteDir }) {',
      '  return { busyRatio, loadHigh: busyRatio >= 0.5, stray: procs.filter(proc => proc.commandLine.startsWith(suiteDir)), top: [] }',
      '}',
    ].join('\n'))
    const result = await probeBase(e2e, e2e)
    assert.equal(result.busyRatio, 0.25)
    assert.equal(result.loadHigh, false)
    assert.equal(result.windowMs, 10)
    assert.equal(result.stray.length, 1)
    assert.equal(result.stray[0].name, 'node.exe')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

const OK_BASE = { busyRatio: 0.9, windowMs: 2000, stray: [{ pid: 10, name: 'node.exe', commandLine: WORKER }], loadHigh: true, top: [{ pid: 20, name: 'chrome.exe', commandLine: 'C:\\chrome.exe', cores: 3.456 }] }
const OK_BUILTIN = { busyRatio: 0.1, windowMs: 2000, stray: [], loadHigh: false, top: [] }

test('probeMachineHygiene：底座带模块就用底座的结论；底座失败回退到自带探测并写明；都读不到记 skipped，不抛错', async () => {
  const used = []
  const base = await probeMachineHygiene({ e2eDir: 'C:\\proj\\e2e', suiteDir: SUITE }, {
    probeBase: async (e2eDir, suiteDir) => { used.push(['base', e2eDir, suiteDir]); return OK_BASE },
    probeBuiltin: async () => { used.push(['builtin']); return OK_BUILTIN },
  })
  assert.deepEqual(used, [['base', 'C:\\proj\\e2e', SUITE]])
  assert.deepEqual(base, {
    source: 'base',
    state: 'ok',
    cpu: { busyRatio: 0.9, percent: 90, windowMs: 2000, threshold: 0.5, high: true },
    top: [{ pid: 20, name: 'chrome.exe', commandLine: 'C:\\chrome.exe', cores: 3.46 }],
    strayPlaywright: [{ pid: 10, name: 'node.exe', commandLine: WORKER }],
  })

  used.length = 0
  const fallback = await probeMachineHygiene({ e2eDir: 'C:\\proj\\e2e', suiteDir: SUITE }, {
    probeBase: async () => { throw new Error('子进程失败') },
    probeBuiltin: async () => { used.push(['builtin']); return { ...OK_BUILTIN, busyRatio: null } },
  })
  assert.deepEqual(used, [['builtin']])
  assert.equal(fallback.source, 'builtin')
  assert.equal(fallback.cpu.percent, null)
  assert.equal(fallback.cpu.high, false)
  assert.match(fallback.note, /子进程失败.*改用编排器自带探测/)

  const both = await probeMachineHygiene({ e2eDir: 'C:\\proj\\e2e', suiteDir: SUITE }, {
    probeBase: async () => { throw new Error('子进程失败') },
    probeBuiltin: async () => null,
  })
  assert.equal(both.state, 'skipped')
  assert.match(both.reason, /子进程失败.*读不到进程清单/)

  const crashed = await probeMachineHygiene({ e2eDir: null, suiteDir: SUITE }, { probeBuiltin: async () => { throw new Error('powershell 不存在') } })
  assert.equal(crashed.source, null)
  assert.match(crashed.reason, /自带探测出错（powershell 不存在）/)

  used.length = 0
  assert.equal((await probeMachineHygiene({ e2eDir: null, suiteDir: SUITE }, {
    probeBase: async () => { used.push(['base']); return OK_BASE },
    probeBuiltin: async () => OK_BUILTIN,
  })).source, 'builtin')
  assert.deepEqual(used, [])
  assert.equal((await probeMachineHygiene({ suiteDir: null }, { probeBuiltin: async () => { throw new Error('不该探测') } })).state, 'skipped')
})

test('hygieneLines / hygieneWarnings：基线、最吃 CPU 的进程、残留的 Playwright 各有成行的输出；警告只在这两种情况发', async () => {
  const result = await probeMachineHygiene({ e2eDir: 'C:\\proj\\e2e', suiteDir: SUITE }, { probeBase: async () => OK_BASE, probeBuiltin: async () => null })
  const lines = hygieneLines(result)
  assert.equal(lines[0], '机器卫生：CPU 基线 90%（2 秒窗口，底座 machine-hygiene）——机器不空闲，界面用例容易因等待超时假失败')
  assert.deepEqual(lines.slice(1), [
    '  最吃 CPU 的进程：',
    '  - PID 20 chrome.exe 占 3.5 核  C:\\chrome.exe',
    `  本套件上一轮的 Playwright 还在跑：PID 10 node.exe  ${WORKER}`,
  ])
  const warnings = hygieneWarnings(result)
  assert.equal(warnings.length, 2)
  assert.match(warnings[0], /PID 10.*抢同一个测试库.*taskkill \/PID <PID> \/T \/F.*taskkill \/\/PID <PID> \/\/T \/\/F.*只警告不阻断.*0\.0\.82.*拦下 env:up/)
  assert.match(warnings[1], /CPU 基线 90%（阈值 50%）.*machineHygiene\.top/)

  const quiet = await probeMachineHygiene({ e2eDir: null, suiteDir: SUITE }, { probeBuiltin: async () => ({ ...OK_BUILTIN, top: [{ pid: 30, name: 'a.exe', commandLine: 'x'.repeat(200), cores: 0.5 }] }) })
  assert.deepEqual(hygieneLines(quiet), [
    '机器卫生：CPU 基线 10%（2 秒窗口，编排器自带探测）',
    '  最吃 CPU 的进程：',
    `  - PID 30 a.exe 占 0.5 核  ${'x'.repeat(160)}…`,
  ])
  assert.deepEqual(hygieneWarnings(quiet), [])

  const skipped = await probeMachineHygiene({ suiteDir: SUITE }, { probeBuiltin: async () => null })
  assert.deepEqual(hygieneLines(skipped), ['机器卫生：没有取到（读不到进程清单），不影响开跑'])
  assert.deepEqual(hygieneWarnings(skipped), [])
  assert.deepEqual(hygieneWarnings(null), [])
})
