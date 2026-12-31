// ============================================================================
// sec-process.mjs — tool-sec-test 的子进程、PID 文件与监听端口（编排器的地基，不做任何安全判定）
// ============================================================================
// 子命令要跑外部工具（docker、nuclei、npm …）、记下自己起的进程、看某个回环端口是谁在监听，都从这里走：
//   capture    起一条命令并收集输出：不经 shell、参数直接给数组、到时结束整棵进程树、任何失败都不抛错
//   PID 文件   <运行目录>/pids/<标签>-<时间戳>-<随机>.pid，内容 { pid, label, bornAt }，cleanup 按它逐个收进程
//   监听端口   Windows 走 netstat + tasklist；其它平台 ss 或 lsof（没在非 Windows 机器上验证过）
//   转发器     ssh / docker-proxy 这类端口转发工具的名单：回环端口是它们在听，就按非回环处理（规则见
//              references/target-and-authorization.md，这里只是执行）
// 是不是回环、算不算授权，判定都不在这里。
// ============================================================================

import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** 端口转发 / 隧道工具的进程名（去扩展名、小写）。名单与 target-and-authorization.md 点名的一致，改一处改两处 */
export const FORWARDER_PROCESSES = new Set(['ssh', 'docker-proxy', 'com.docker.backend', 'cloudflared', 'ngrok'])

/** PID 文件所在的子目录 */
const PID_DIR = 'pids'

/** 类 Unix 上结束进程树：先发 SIGTERM，这么久之内每这么久看一次，还活着就升到 SIGKILL */
const SIGTERM_GRACE_MS = 200
const SIGTERM_POLL_MS = 50

// ----------------------------------------------------------------------------
// 子进程
// ----------------------------------------------------------------------------

/**
 * 起一条命令并收集输出。不经 shell（参数直接给数组——Windows 上不经 Git Bash、不做路径转换），到时就结束整棵进程树。
 * 任何失败都不抛错：ok 只在退出码为 0 时为真；命令不存在、被信号结束时 code 为 null；到时 timedOut 为真，
 * stdout / stderr 是到时前收到的部分（已去掉首尾空白）。
 * cwd、env 同 spawn（env 给了就整个替换，不继承父进程的）；input 是写给子进程标准输入的文本，不给就把标准输入
 * 直接关掉——读标准输入的子进程拿到 EOF 就往下走，不会等到超时。
 * 类 Unix 上子进程是 detached 起的、自成进程组——到时才能按组结束它派生的子孙；代价是它不随终端的 Ctrl-C 退出。
 * 所以自己起的长驻进程要走 PID 文件 + killProcessTree 收，收完以 isAlive 复核。到时结束失败只发一条带进程号的
 * 警告（type SecProcessWarning），返回值照旧——capture 不返回子进程的进程号，残留靠这条警告发现。
 * @returns {Promise<{ ok: boolean, code: number|null, stdout: string, stderr: string, timedOut: boolean }>}
 */
export function capture(command, args, { timeoutMs = 8000, cwd, env, input } = {}) {
  return new Promise(resolve => {
    let done = false
    let stdout = ''
    let stderr = ''
    const finish = value => {
      if (done) return
      done = true
      resolve(value)
    }
    let child
    try {
      child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' })
    } catch (error) {
      return finish({ ok: false, code: null, stdout: '', stderr: String(error?.message ?? error), timedOut: false })
    }
    const timer = setTimeout(() => {
      // 结束失败只警告、不改返回值。子进程已经不在的不报：退出与到时撞在一起的那种不算结束失败
      if (child.pid !== undefined) {
        const killed = killProcessTree(child.pid)
        if (!killed.ok && isAlive(child.pid)) {
          process.emitWarning(`到时结束子进程失败（PID ${child.pid}）：${killed.error ?? '未知原因'}`, { type: 'SecProcessWarning', code: 'SEC_KILL_FAILED' })
        }
      }
      finish({ ok: false, code: null, stdout: stdout.trim(), stderr: stderr.trim(), timedOut: true })
    }, timeoutMs)
    // 按字符解码：多字节字符跨块时不会被切成乱码
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      stdout += chunk
    })
    child.stderr.on('data', chunk => {
      stderr += chunk
    })
    // 子进程不读标准输入就退出时往里写会报 EPIPE；到时结束子进程后管道的读错误也可能以 error 事件出现。
    // 都不影响结果，接住就行——不能让它们成为未捕获异常
    for (const stream of [child.stdin, child.stdout, child.stderr]) stream.on('error', () => {})
    child.stdin.end(input ?? '')
    child.on('error', error => {
      clearTimeout(timer)
      finish({ ok: false, code: null, stdout: stdout.trim(), stderr: stderr.trim() || String(error?.message ?? error), timedOut: false })
    })
    child.on('close', code => {
      clearTimeout(timer)
      finish({ ok: code === 0, code, stdout: stdout.trim(), stderr: stderr.trim(), timedOut: false })
    })
  })
}

/** 进程是否还在。非法进程号一律算不在；查得到但没权限（EPERM）算在 */
export function isAlive(pid) {
  return Number.isInteger(pid) && pid > 0 && signalable(pid)
}

/** 一个进程（负的进程号表示整个进程组）还在不在：发信号 0 只探测不发送。没权限（EPERM）也算在 */
function signalable(target) {
  try {
    process.kill(target, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/** 同步等一会儿：killProcessTree 是同步函数（capture 的到时回调与测试都同步调用），等 SIGTERM 生效只能这样等 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * 结束一个进程连同它的子进程。Windows 用 taskkill /T。
 * 类 Unix：先给整个进程组发 SIGTERM（子进程是 capture 那样 detached 起的才自成一组；不是组长就退回只发给它自己），
 * 等它退出——SIGTERM_GRACE_MS 内每 SIGTERM_POLL_MS 看一次，还活着就升到 SIGKILL：忽略 SIGTERM 的进程不会自己死，
 * 父进程握着的管道句柄会让事件循环不退出。按组发的按组升。
 * 不抛错：ok 只说明结束命令发出去了，调用方之后用 isAlive 确认（进程已经不在时结束命令自己会失败，带 error）。
 * 非法进程号直接报失败——尤其 0：给 -0 发信号等于给自己的整个进程组发。
 * @returns {{ ok: boolean, method: 'taskkill'|'group'|'kill', error?: string }} method：taskkill 整棵树；group 按进程组；kill 只发给它自己
 */
export function killProcessTree(pid) {
  const platformMethod = process.platform === 'win32' ? 'taskkill' : 'kill'
  if (!Number.isInteger(pid) || pid <= 0) return { ok: false, method: platformMethod, error: `进程号无效：${String(pid)}` }
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true })
    if (result.status === 0) return { ok: true, method: 'taskkill' }
    const detail = (result.stderr || result.stdout || '').trim()
    return {
      ok: false,
      method: 'taskkill',
      error: detail || String(result.error?.message ?? `taskkill ${result.signal ? `被 ${result.signal} 结束` : `退出码 ${result.status}`}`),
    }
  }
  let method = null
  let lastError = null
  for (const [target, how] of [[-pid, 'group'], [pid, 'kill']]) {
    try {
      process.kill(target)
      method = how
      break
    } catch (error) {
      lastError = error
    }
  }
  if (method === null) return { ok: false, method: 'kill', error: String(lastError?.message ?? lastError) }
  const target = method === 'group' ? -pid : pid
  const deadline = Date.now() + SIGTERM_GRACE_MS
  while (signalable(target)) {
    const left = deadline - Date.now()
    if (left <= 0) break
    sleepSync(Math.min(SIGTERM_POLL_MS, left))
  }
  if (signalable(target)) {
    try {
      process.kill(target, 'SIGKILL')
    } catch (error) {
      // 恰好在这一会儿里退掉了：已经结束，不算失败
      if (error.code !== 'ESRCH') return { ok: false, method, error: String(error.message ?? error) }
    }
  }
  return { ok: true, method }
}

// ----------------------------------------------------------------------------
// 运行号与 PID 文件
// ----------------------------------------------------------------------------

/** 运行号：本地时间的 YYYYMMDD-HHmmss（同 flow-test 编排器的时间戳格式） */
export function newRunId(now = new Date()) {
  const pad = (value, size = 2) => String(value).padStart(size, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/** PID 文件的路径（只拼、不建目录）：同一秒内同一标签的多次启动靠 4 位十六进制的随机后缀区分 */
export function pidFilePath(runDir, label, now = new Date()) {
  return path.join(runDir, PID_DIR, `${label}-${newRunId(now)}-${crypto.randomBytes(2).toString('hex')}.pid`)
}

/**
 * 写一个 PID 文件并返回路径：内容 { pid, label, bornAt }，bornAt 是启动时刻的 ISO 字符串。
 * 文件以独占方式创建，随机后缀撞上已有文件就换一个重掷——cleanup 靠这些文件逐个收进程，不能互相覆盖。
 */
export function writePidFile(runDir, label, pid, now = new Date()) {
  fs.mkdirSync(path.join(runDir, PID_DIR), { recursive: true })
  const content = `${JSON.stringify({ pid, label, bornAt: now.toISOString() })}\n`
  for (let attempt = 0; ; attempt++) {
    const file = pidFilePath(runDir, label, now)
    try {
      fs.writeFileSync(file, content, { flag: 'wx' })
      return file
    } catch (error) {
      if (error.code !== 'EEXIST' || attempt >= 20) throw error
    }
  }
}

/** 运行目录里的全部 PID 文件路径（按文件名排好）；没有 pids/ 目录返回空数组 */
export function listPidFiles(runDir) {
  let entries
  try {
    entries = fs.readdirSync(path.join(runDir, PID_DIR), { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter(entry => entry.isFile() && entry.name.endsWith('.pid'))
    .map(entry => entry.name)
    .sort()
    .map(name => path.join(runDir, PID_DIR, name))
}

/** 读一个 PID 文件；文件不在、不是 JSON 或没有合法的进程号都返回 null，不抛错 */
export function readPidFile(file) {
  let data
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
  if (!Number.isInteger(data?.pid) || data.pid <= 0 || typeof data.label !== 'string') return null
  return { pid: data.pid, label: data.label, bornAt: typeof data.bornAt === 'string' ? data.bornAt : null }
}

// ----------------------------------------------------------------------------
// 监听端口
// ----------------------------------------------------------------------------

/** 「地址:端口」拆成两段：IPv6 带方括号时取括号里的；端口不是 1–65535 的整数返回 null */
function splitAddressPort(value) {
  const text = String(value)
  const hit = text.startsWith('[') ? text.match(/^\[(.*)\]:(\d+)$/) : text.match(/^(.*):(\d+)$/)
  if (!hit) return null
  const port = Number(hit[2])
  if (!(port >= 1 && port <= 65535)) return null
  return { address: hit[1], port }
}

/** 进程号那一列：正整数才是进程号，缺着、不是数字或 0 都记 null */
function pidOf(value) {
  if (!/^\d+$/.test(String(value ?? ''))) return null
  const pid = Number(value)
  return pid > 0 ? pid : null
}

/** netstat -ano -p tcp 的输出 → 监听行 [{ port, address, pid }]。只取 LISTENING 行；表头、空行、别的协议不看 */
export function parseNetstat(text) {
  const rows = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const hit = line.trim().match(/^TCP\s+(\S+)\s+(\S+)\s+LISTENING(?:\s+(\S+))?\s*$/)
    if (!hit) continue
    const local = splitAddressPort(hit[1])
    if (local) rows.push({ port: local.port, address: local.address, pid: pidOf(hit[3]) })
  }
  return rows
}

/** tasklist /FO CSV /NH 的输出 → { 进程号: 映像名称 }。每行「映像名称, PID, 会话名, 会话号, 内存」，只取前两列 */
export function parseTasklistCsv(text) {
  const names = {}
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const fields = parseCsvLine(line)
    if (fields.length >= 2 && /^\d+$/.test(fields[1])) names[fields[1]] = fields[0]
  }
  return names
}

/** 一行 CSV 拆成字段：带引号的字段里逗号不拆列，成对的双引号是一个双引号 */
function parseCsvLine(line) {
  const fields = []
  let field = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (quoted) {
      if (char !== '"') {
        field += char
      } else if (line[i + 1] === '"') {
        field += '"'
        i++
      } else {
        quoted = false
      }
    } else if (char === '"') {
      quoted = true
    } else if (char === ',') {
      fields.push(field)
      field = ''
    } else {
      field += char
    }
  }
  fields.push(field)
  return fields
}

/** ss -ltnp 的输出 → [{ port, address, pid, process }]：LISTEN 行第 4 列是本地 地址:端口，进程信息在 users:(("名字",pid=…)) 里，没权限时没有 */
function parseSs(text) {
  const rows = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const hit = line.trim().match(/^LISTEN\s+\S+\s+\S+\s+(\S+)\s+\S+\s*(.*)$/)
    if (!hit) continue
    const local = splitAddressPort(hit[1])
    if (!local) continue
    const pid = hit[2].match(/\bpid=(\d+)/)
    const name = hit[2].match(/\(\("([^"]+)"/)
    rows.push({ port: local.port, address: local.address, pid: pid ? Number(pid[1]) : null, process: name ? name[1] : null })
  }
  return rows
}

/** lsof -iTCP -sTCP:LISTEN -P -n 的输出 → [{ port, address, pid, process }]：命令与进程号在前两列，名字列是「TCP 地址:端口 (LISTEN)」 */
function parseLsof(text) {
  const rows = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const tokens = line.trim().split(/\s+/)
    const at = tokens.indexOf('TCP')
    if (at < 0 || tokens[at + 2] !== '(LISTEN)') continue
    const local = splitAddressPort(tokens[at + 1])
    if (!local) continue
    rows.push({ port: local.port, address: local.address, pid: pidOf(tokens[1]), process: tokens[0] })
  }
  return rows
}

/** 按端口排；同一端口具体地址在前、通配（0.0.0.0 / :: / *）在后——连到具体地址的请求由具体监听者接，查某个端口是谁在听该先看它 */
function sortListening(rows) {
  const wildcard = address => address === '0.0.0.0' || address === '::' || address === '*'
  return rows.sort((a, b) => a.port - b.port
    || Number(wildcard(a.address)) - Number(wildcard(b.address))
    || (a.address < b.address ? -1 : a.address > b.address ? 1 : 0))
}

/**
 * 本机全部 TCP 监听：[{ port, address, pid, process }]。process 是监听进程的映像名称（ssh.exe、node.exe …），查不到为 null。
 * Windows：netstat -ano -p tcp 取监听行，tasklist /FO CSV /NH 把进程号换成进程名；netstat 取不到返回空数组，
 *          tasklist 取不到进程名一律 null。
 * 其它平台：ss -ltnp，没有再 lsof -iTCP -sTCP:LISTEN -P -n（两个都没装返回空数组）。
 * 命令都经 captureImpl（默认 capture），参数是数组。
 */
export async function listListeningPorts({ captureImpl = capture } = {}) {
  if (process.platform !== 'win32') {
    const ss = await captureImpl('ss', ['-ltnp'])
    if (ss.ok) return sortListening(parseSs(ss.stdout))
    const lsof = await captureImpl('lsof', ['-iTCP', '-sTCP:LISTEN', '-P', '-n'])
    return sortListening(lsof.ok ? parseLsof(lsof.stdout) : [])
  }
  const net = await captureImpl('netstat', ['-ano', '-p', 'tcp'])
  if (!net.ok) return []
  const rows = parseNetstat(net.stdout)
  let names = {}
  // 一个进程号都没有就没什么可换的
  if (rows.some(row => row.pid !== null)) {
    const list = await captureImpl('tasklist', ['/FO', 'CSV', '/NH'])
    names = list.ok ? parseTasklistCsv(list.stdout) : {}
  }
  return sortListening(rows.map(row => ({ port: row.port, address: row.address, pid: row.pid, process: row.pid === null ? null : names[row.pid] ?? null })))
}

// ----------------------------------------------------------------------------
// 转发器
// ----------------------------------------------------------------------------

/** 进程名是不是端口转发 / 隧道工具：去掉最后一个扩展名、不分大小写（Demo.ApiService.exe 只去 .exe） */
export function isForwarderProcess(name) {
  if (typeof name !== 'string') return false
  const base = name.toLowerCase()
  const dot = base.lastIndexOf('.')
  return FORWARDER_PROCESSES.has(dot > 0 ? base.slice(0, dot) : base)
}
