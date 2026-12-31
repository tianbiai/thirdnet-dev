// sec-process.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-process.test.mjs
// 子进程那几个（capture / isAlive / killProcessTree）真起 node 子进程验证，用完确认进程已收、不留孤儿；
// PID 文件在临时目录里写读；端口与进程清单的解析用夹具文本，listListeningPorts 注入假 capture 验证命令与拼接，
// 另在 Windows 上真跑一次 netstat / tasklist 看形状（非 Windows 分支没在本机验证过）。
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  FORWARDER_PROCESSES,
  capture,
  isAlive,
  isForwarderProcess,
  killProcessTree,
  listListeningPorts,
  listPidFiles,
  newRunId,
  parseNetstat,
  parseTasklistCsv,
  pidFilePath,
  readPidFile,
  writePidFile,
} from './sec-process.mjs'

const onlyOnWindows = process.platform !== 'win32' && '只在 Windows 上验证过'

/** 一个已经退出的子进程的进程号：拿来当「已经不在」的进程（spawnSync 退出后句柄已关） */
const deadPid = () => spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid

/** 临时目录：用完删掉 */
function makeDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

/** 两个路径是不是同一处：Windows 不分大小写 */
function samePath(a, b) {
  const norm = value => (process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value))
  return norm(a) === norm(b)
}

/** 按命令名给输出的假 capture：记下每次调用的命令与参数，命令不在表里就当失败 */
function fakeCapture(table) {
  const calls = []
  const impl = async (command, args) => {
    calls.push([command, args])
    const stdout = table[command]
    return stdout === undefined
      ? { ok: false, code: 1, stdout: '', stderr: `no ${command}`, timedOut: false }
      : { ok: true, code: 0, stdout, stderr: '', timedOut: false }
  }
  return { impl, calls }
}

// ---- capture：起子进程、收集输出、到时结束 ----

test('capture：正常结束带回退出码与输出', async () => {
  const r = await capture(process.execPath, ['-e', "console.log('hi')"])
  assert.equal(r.ok, true); assert.equal(r.code, 0); assert.equal(r.stdout.trim(), 'hi'); assert.equal(r.timedOut, false)
})

test('capture：超时标 timedOut 且 ok=false', async () => {
  const r = await capture(process.execPath, ['-e', 'setTimeout(()=>{}, 5000)'], { timeoutMs: 200 })
  assert.equal(r.ok, false); assert.equal(r.timedOut, true)
})

test('capture：非零退出带回退出码与 stderr；命令不存在时 code 为 null、stderr 带原因、不抛错', async () => {
  const failed = await capture(process.execPath, ['-e', "console.error('boom'); process.exit(3)"])
  assert.deepEqual(failed, { ok: false, code: 3, stdout: '', stderr: 'boom', timedOut: false })
  const missing = await capture('sec-no-such-command-7f3a', ['--version'])
  assert.equal(missing.ok, false); assert.equal(missing.code, null); assert.equal(missing.timedOut, false)
  assert.match(missing.stderr, /ENOENT/)
})

test('capture：超时前已经输出的内容照常带回', async () => {
  const r = await capture(process.execPath, ['-e', "process.stdout.write('started'); setTimeout(()=>{}, 5000)"], { timeoutMs: 1000 })
  assert.deepEqual(r, { ok: false, code: null, stdout: 'started', stderr: '', timedOut: true })
})

test('capture：cwd、env、input 各自生效；不给 input 时子进程的标准输入直接是 EOF', async () => {
  const { dir, cleanup } = makeDir('sec-cwd-')
  process.env.SEC_CAPTURE_PARENT_ONLY = '1'
  try {
    const inDir = await capture(process.execPath, ['-e', 'process.stdout.write(process.cwd())'], { cwd: dir })
    assert.equal(samePath(inDir.stdout, dir), true, `${inDir.stdout} vs ${dir}`)
    // env 给了就整个替换（同 spawn）：父进程的环境变量不带到子进程
    const inEnv = await capture(process.execPath, ['-e',
      "process.stdout.write(JSON.stringify({ child: process.env.SEC_CAPTURE_CHILD ?? null, parent: process.env.SEC_CAPTURE_PARENT_ONLY ?? null }))"],
    { env: { SEC_CAPTURE_CHILD: 'v' } })
    assert.deepEqual(JSON.parse(inEnv.stdout), { child: 'v', parent: null })
    const echoed = await capture(process.execPath, ['-e',
      "process.stdin.on('data', c => process.stdout.write(String(c).toUpperCase())); process.stdin.on('end', () => process.stdout.write('!'))"],
    { input: 'hi' })
    assert.equal(echoed.stdout, 'HI!')
    const noInput = await capture(process.execPath, ['-e',
      "import('node:fs').then(fs => process.stdout.write(JSON.stringify(fs.readFileSync(0, 'utf8'))))"])
    assert.equal(noInput.stdout, '""')
  } finally {
    delete process.env.SEC_CAPTURE_PARENT_ONLY
    cleanup()
  }
})

// ---- 运行号与 PID 文件 ----

test('newRunId：本地时间的 YYYYMMDD-HHmmss', () => {
  assert.equal(newRunId(new Date(2026, 0, 2, 3, 4, 5)), '20260102-030405')
  assert.equal(newRunId(new Date(2026, 11, 31, 23, 59, 59)), '20261231-235959')
  assert.match(newRunId(), /^\d{8}-\d{6}$/)
})

test('PID 文件：名字带时间戳与随机后缀，读回一致', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-pid-'))
  try {
    const p1 = writePidFile(dir, 'zap', process.pid), p2 = writePidFile(dir, 'zap', process.pid)
    assert.notEqual(p1, p2); assert.equal(readPidFile(p1).pid, process.pid); assert.equal(listPidFiles(dir).length, 2)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('pidFilePath：只拼路径不建目录；时间戳在前、4 位十六进制随机后缀在后', () => {
  const { dir, cleanup } = makeDir('sec-pidpath-')
  try {
    const file = pidFilePath(dir, 'zap', new Date(2026, 0, 2, 3, 4, 5))
    assert.equal(path.dirname(file), path.join(dir, 'pids'))
    assert.match(path.basename(file), /^zap-20260102-030405-[0-9a-f]{4}\.pid$/)
    assert.equal(fs.existsSync(path.join(dir, 'pids')), false)
  } finally {
    cleanup()
  }
})

test('PID 文件：内容记进程号、标签与创建时间；listPidFiles 只认 pids/ 下的 .pid 文件；读不到或内容不对返回 null', () => {
  const { dir, cleanup } = makeDir('sec-pid-')
  try {
    const at = new Date(2026, 0, 2, 3, 4, 5)
    const file = writePidFile(dir, 'nuclei', 4321, at)
    assert.deepEqual(readPidFile(file), { pid: 4321, label: 'nuclei', bornAt: at.toISOString() })
    // 别的扩展名、同名的目录都不算
    fs.writeFileSync(path.join(dir, 'pids', 'notes.txt'), 'x')
    fs.mkdirSync(path.join(dir, 'pids', 'trap.pid'))
    assert.deepEqual(listPidFiles(dir), [file])
    assert.equal(readPidFile(path.join(dir, 'pids', 'missing.pid')), null)
    fs.writeFileSync(path.join(dir, 'pids', 'garbage-20260102-030405-0000.pid'), '{not json')
    assert.equal(readPidFile(path.join(dir, 'pids', 'garbage-20260102-030405-0000.pid')), null)
    fs.writeFileSync(path.join(dir, 'pids', 'nopid-20260102-030405-0001.pid'), JSON.stringify({ label: 'x', bornAt: at.toISOString() }))
    assert.equal(readPidFile(path.join(dir, 'pids', 'nopid-20260102-030405-0001.pid')), null)
  } finally {
    cleanup()
  }
})

test('PID 文件：没有 pids 目录时 listPidFiles 为空；同一秒同一标签连写多次不会互相覆盖', () => {
  const { dir, cleanup } = makeDir('sec-pid-')
  try {
    assert.deepEqual(listPidFiles(dir), [])
    const at = new Date(2026, 0, 2, 3, 4, 5)
    const files = Array.from({ length: 50 }, () => writePidFile(dir, 'zap', process.pid, at))
    assert.equal(new Set(files).size, 50)
    assert.equal(listPidFiles(dir).length, 50)
  } finally {
    cleanup()
  }
})

// ---- 进程是否还在、结束进程树 ----

test('killProcessTree：结束后进程不存活', async () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 60000)'], { stdio: 'ignore' })
  assert.equal(isAlive(child.pid), true)
  const r = killProcessTree(child.pid)
  assert.equal(r.ok, true); assert.equal(isAlive(child.pid), false)
})

test('isAlive：非法进程号与已经退出的进程都不算存活', () => {
  for (const bad of [0, -1, 1.5, '1234', null, undefined, NaN]) assert.equal(isAlive(bad), false, String(bad))
  assert.equal(isAlive(process.pid), true)
  assert.equal(isAlive(deadPid()), false)
})

test('killProcessTree：非法进程号直接报失败、带上原因，不去调结束命令', () => {
  for (const bad of [0, -1, null, 'abc']) {
    const r = killProcessTree(bad)
    assert.equal(r.ok, false, String(bad))
    assert.equal(r.method, process.platform === 'win32' ? 'taskkill' : 'kill')
    assert.ok(typeof r.error === 'string' && r.error.length > 0, String(bad))
  }
})

// ---- 监听端口：netstat / tasklist 输出的解析与拼接 ----

test('parseNetstat：只取 LISTENING 行', () => {
  const rows = parseNetstat('  TCP    127.0.0.1:5000    0.0.0.0:0    LISTENING    1234\n  TCP    [::]:3009    [::]:0    LISTENING    5678\n  TCP    127.0.0.1:1    127.0.0.1:2    ESTABLISHED    9\n')
  assert.deepEqual(rows, [{ port: 5000, address: '127.0.0.1', pid: 1234 }, { port: 3009, address: '::', pid: 5678 }])
})

test('parseNetstat：表头、空行、CRLF 不碍事；IPv6 带方括号；进程号缺着或不是数字记 null；空输入给空数组', () => {
  const text = [
    '',
    '活动连接',
    '',
    '  协议  本地地址          外部地址          状态           PID',
    '  TCP    0.0.0.0:135               0.0.0.0:0              LISTENING       1088',
    '  TCP    [::ffff:127.0.0.1]:5001  [::]:0                 LISTENING       777',
    '  TCP    127.0.0.1:5003           0.0.0.0:0              LISTENING       -',
    '  TCP    127.0.0.1:5004           0.0.0.0:0              LISTENING',
    '  UDP    127.0.0.1:5005           *:*                                    1088',
    '',
  ].join('\r\n')
  assert.deepEqual(parseNetstat(text), [
    { port: 135, address: '0.0.0.0', pid: 1088 },
    { port: 5001, address: '::ffff:127.0.0.1', pid: 777 },
    { port: 5003, address: '127.0.0.1', pid: null },
    { port: 5004, address: '127.0.0.1', pid: null },
  ])
  assert.deepEqual(parseNetstat(''), [])
  assert.deepEqual(parseNetstat(null), [])
})

test('parseTasklistCsv：每行「映像名称, PID, …」字段带引号；字段里的逗号与成对双引号不拆列；空输入给空对象', () => {
  const text = [
    '"System Idle Process","0","Services","0","8 K"',
    '"node.exe","1234","Console","1","45,678 K"',
    '"My App, Inc.exe","9","Services","0","10 K"',
    '"weird""name.exe","77","Console","1","1 K"',
    '',
  ].join('\r\n')
  assert.deepEqual(parseTasklistCsv(text), {
    0: 'System Idle Process', 1234: 'node.exe', 9: 'My App, Inc.exe', 77: 'weird"name.exe',
  })
  assert.deepEqual(parseTasklistCsv(''), {})
  assert.deepEqual(parseTasklistCsv(null), {})
})

const NETSTAT = [
  '',
  'Active Connections',
  '',
  '  Proto  Local Address          Foreign Address        State           PID',
  '  TCP    0.0.0.0:5000          0.0.0.0:0              LISTENING       1234',
  '  TCP    127.0.0.1:5000        0.0.0.0:0              LISTENING       4321',
  '  TCP    [::]:3009             [::]:0                 LISTENING       5678',
  '  TCP    127.0.0.1:5002        0.0.0.0:0              LISTENING       9999',
  '  TCP    127.0.0.1:1           127.0.0.1:2             ESTABLISHED     1234',
  '',
].join('\r\n')

const TASKLIST = [
  '"node.exe","1234","Console","1","45,678 K"',
  '"ssh.exe","5678","Console","1","1,234 K"',
  '"Demo.ApiService.exe","4321","Console","1","88,000 K"',
].join('\r\n')

test('listListeningPorts：Windows 走 netstat + tasklist，按进程号拼进程名；命令以参数数组下发', { skip: onlyOnWindows }, async () => {
  const { impl, calls } = fakeCapture({ netstat: NETSTAT, tasklist: TASKLIST })
  const rows = await listListeningPorts({ captureImpl: impl })
  assert.deepEqual(calls, [['netstat', ['-ano', '-p', 'tcp']], ['tasklist', ['/FO', 'CSV', '/NH']]])
  // 按端口排；同一端口具体地址在前、通配在后（连到具体地址的请求由具体监听者接）；进程号对不上的进程名为 null
  assert.deepEqual(rows, [
    { port: 3009, address: '::', pid: 5678, process: 'ssh.exe' },
    { port: 5000, address: '127.0.0.1', pid: 4321, process: 'Demo.ApiService.exe' },
    { port: 5000, address: '0.0.0.0', pid: 1234, process: 'node.exe' },
    { port: 5002, address: '127.0.0.1', pid: 9999, process: null },
  ])
})

test('listListeningPorts：netstat 取不到就返回空、不再问 tasklist；tasklist 取不到时进程名为 null', { skip: onlyOnWindows }, async () => {
  const noNetstat = fakeCapture({ tasklist: TASKLIST })
  assert.deepEqual(await listListeningPorts({ captureImpl: noNetstat.impl }), [])
  assert.deepEqual(noNetstat.calls.map(call => call[0]), ['netstat'])
  // 监听行里一个进程号都没有：也不必问 tasklist
  const noPids = fakeCapture({ netstat: '  TCP    127.0.0.1:5000    0.0.0.0:0    LISTENING\n', tasklist: TASKLIST })
  assert.deepEqual(await listListeningPorts({ captureImpl: noPids.impl }), [{ port: 5000, address: '127.0.0.1', pid: null, process: null }])
  assert.deepEqual(noPids.calls.map(call => call[0]), ['netstat'])
  const noTasklist = fakeCapture({ netstat: NETSTAT })
  const rows = await listListeningPorts({ captureImpl: noTasklist.impl })
  assert.deepEqual(rows.map(row => [row.port, row.process]), [[3009, null], [5000, null], [5000, null], [5002, null]])
})

test('listListeningPorts：本机真跑一次 netstat / tasklist，形状对得上、按端口排好', { skip: onlyOnWindows }, async () => {
  const rows = await listListeningPorts()
  for (const row of rows) {
    assert.ok(Number.isInteger(row.port) && row.port > 0 && row.port <= 65535, JSON.stringify(row))
    assert.equal(typeof row.address, 'string')
    assert.ok(row.pid === null || Number.isInteger(row.pid), JSON.stringify(row))
    assert.ok(row.process === null || typeof row.process === 'string', JSON.stringify(row))
  }
  const ports = rows.map(row => row.port)
  assert.deepEqual(ports, [...ports].sort((a, b) => a - b))
})

// ---- 转发器：监听进程是端口转发 / 隧道工具时，回环地址按非回环处理 ----

test('isForwarderProcess：转发器算、普通进程不算', () => {
  assert.equal(isForwarderProcess('ssh.exe'), true); assert.equal(isForwarderProcess('docker-proxy'), true)
  assert.equal(isForwarderProcess('node.exe'), false); assert.equal(isForwarderProcess('Demo.ApiService.exe'), false)
})

test('isForwarderProcess：不分大小写；清单与 target-and-authorization.md 点名的五个一致；非字符串给 false', () => {
  assert.deepEqual([...FORWARDER_PROCESSES], ['ssh', 'docker-proxy', 'com.docker.backend', 'cloudflared', 'ngrok'])
  // Docker Desktop 发布的端口：监听进程是 com.docker.backend.exe 而不是 docker-proxy（本机实测）
  assert.equal(isForwarderProcess('com.docker.backend.exe'), true)
  for (const name of FORWARDER_PROCESSES) assert.equal(isForwarderProcess(`${name}.EXE`), true, name)
  assert.equal(isForwarderProcess('Ngrok'), true)
  assert.equal(isForwarderProcess('vite.exe'), false)
  for (const bad of [null, undefined, '', 42]) assert.equal(isForwarderProcess(bad), false, String(bad))
})
