// ============================================================================
// sec-cleanup.mjs — tool-sec-test 的清理与残留清单（规则出处：references/target-and-authorization.md 第 7 节）
// ============================================================================
// cleanup 子命令按运行目录里的痕迹收尾：停本轮名字的容器、按 PID 文件收自己起的进程、
// 按 created.json 的对象 ID 调删除接口（不重放创建请求——那是再建一个对象）、删原始扫描产物与含令牌的文件。
// 清不掉的按固定种类（RESIDUE_KINDS）如实列出，只在隔离测试库上才宣称「干净」。
//   deleteRequestFor       created.json 条目 → 删除请求（同模块前缀 + /delete/{id} 行，代入对象 ID）
//   planCleanup            计划四类动作（容器 / 进程 / 数据 / 产物，产物扫顶层与 zap-mount/ 子目录一层、
//                          target 用相对运行目录的路径），推不出的、不让删的进 residue
//   executeCleanup         执行计划：进程先核对 PID 文件的 bornAt 与进程启动时刻对得上（容差 2 秒）才杀——
//                          PID 可能被复用，核对不了宁可留残留；数据项经注入的 Session 发；产物只删运行目录内的
//   renderCleanupMarkdown  cleanup.md：固定种类逐类写「无」或说明，再列 done / failed / 残留
//   processStartedAt       用平台命令取进程启动时刻（Windows 走 PowerShell 的 Get-CimInstance；类 Unix 走 ps
//                          -o etimes=——lstart 的文本格式随实现 / locale 变化，etimes 是纯整数秒，误差在一条
//                          命令的耗时内，远小于 2 秒容差；类 Unix 分支未在非 Windows 机器上实测）
// 本模块不做任何授权判定：删哪些数据、要不要杀，都是编排器按 scope 决定后交给这里的。
// ============================================================================

import fs from 'node:fs'
import path from 'node:path'
import { capture, isAlive, killProcessTree, listPidFiles, readPidFile } from './sec-process.mjs'

/** 残留的固定种类（cleanup.md 逐类写「无」或说明；报告第 7 节的残留清单按它逐条摘）：与参考文件第 7 节点名的一致 */
export const RESIDUE_KINDS = Object.freeze(['操作日志（OperLog）', '审计日志', '软删除行', '上传文件', '缓存键'])

/** PID 文件里的 bornAt 与进程启动时刻的容差（毫秒）：进程按脚本约定写文件，秒级的误差都算同一时刻 */
const BORN_AT_TOLERANCE_MS = 2000

/** 容器 ID 的形状：docker 的 64 位十六进制（短 ID 从 12 位起）。校验过了才交给 docker rm——绝不把别的字符串传下去 */
export const CONTAINER_ID_PATTERN = /^[0-9a-f]{12,64}$/i

/** 原始扫描产物与令牌载体的文件名通配（对运行目录顶层与 zap-mount/ 子目录的文件名匹配）：头文件与
 *  Replacer 参数文件含令牌，原型实测令牌经挂载目录里这两类文件进容器——漏删会把令牌留在运行目录 */
const ARTIFACT_PATTERNS = [
  /^context.*\.(?:xml|json)$/i,
  /^zap-alerts.*\.json$/i,
  /^zap-history.*\.txt$/i,
  /^nuclei.*\.jsonl$/i,
  /^token.*\.txt$/i,
  /^hdr.*\.txt$/i,
  /^repl.*\.txt$/i,
]

// ----------------------------------------------------------------------------
// 数据项：从 created.json 条目推删除请求
// ----------------------------------------------------------------------------

/**
 * created.json 条目（{ method, path, at, id }）→ 删除请求 { method, path }，推不出返回 null。
 * 规则（参考文件第 7 节「按 created.json 记录的对象 ID 调删除接口」）：从创建路径取模块前缀
 * （/api/manager/<模块>/create → /api/manager/<模块>），在端点表里找路径以该前缀 + /delete/ 开头、含 {id}
 * 占位的行，把条目的 id 代进占位——代入经 encodeURIComponent：id 来自被测服务端的创建响应，含 ../ 、
 * ?、#、空白等字符时会在同 origin 内改写删除路径或拼坏 URL（assertTargetAllowed 只校验 origin）。
 * 条目没有 id（probe 没从创建响应取到）、创建路径不是 /create 结尾、端点表里没有对应的删除行，都推不出
 * → null，调用方记残留「无法确定删除接口 / 对象 ID」。
 * **不重放创建请求**——那是再建一个对象，不是清理。
 */
export function deleteRequestFor(entry, endpointRows) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return null
  const id = entry.id
  const usable = (typeof id === 'string' && id !== '') || (typeof id === 'number' && Number.isFinite(id))
  if (!usable) return null
  const cleanPath = String(entry.path ?? '').split('?')[0].replace(/\/+$/, '')
  if (!cleanPath.toLowerCase().endsWith('/create')) return null
  const prefix = cleanPath.slice(0, -'/create'.length)
  if (prefix === '') return null
  const rows = Array.isArray(endpointRows) ? endpointRows : []
  const row = rows.find(candidate => candidate !== null && typeof candidate === 'object'
    && typeof candidate.path === 'string'
    && candidate.path.startsWith(`${prefix}/delete/`)
    && candidate.path.includes('{id}'))
  if (row === undefined) return null
  const method = typeof row.method === 'string' && row.method !== '' ? row.method : 'DELETE'
  return { method, path: String(row.path).replace(/\{id\}/g, encodeURIComponent(String(id))) }
}

// ----------------------------------------------------------------------------
// 计划：四类动作与计划期的残留
// ----------------------------------------------------------------------------

/** 目标路径是否在运行目录之内（resolve 后比较相对路径，兄弟目录的前缀名不会误判）：产物只删运行目录内的 */
function insideRunDir(target, runDir) {
  const rel = path.relative(path.resolve(String(runDir)), path.resolve(String(target)))
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/** created.json 的一个条目是不是可核对的普通对象 */
const isCreatedEntry = entry => entry !== null && typeof entry === 'object' && !Array.isArray(entry)

/**
 * 命中产物通配的目录项（原始扫描产物 + 三类令牌载体）：运行目录顶层 + `zap-mount/` 子目录多看一层
 * （挂载目录里的 repl.txt / context.xml 也是令牌载体 / 原始产物，Task 6 起 planCleanup 覆盖它）。
 * 返回 { rel, entry }：rel 是相对运行目录的路径（顶层就是文件名，子目录形如 `zap-mount/repl.txt`），
 * 按名字排序。不筛文件类型——符号链接也带回来，由 planCleanup 区分：文件进删除计划，符号链接不跟
 * （不知道指向哪）。zap-mount 本身是符号链接或读不了时不跟。readdirSyncImpl 可注入（测试用它给假目录项
 * ——建符号链接要特权，不是每台机器都行得通）。
 */
function listArtifactEntries(runDir, readdirSyncImpl) {
  const dir = path.resolve(String(runDir ?? ''))
  const collected = []
  const scan = (current, prefix) => {
    let entries
    try {
      entries = readdirSyncImpl(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (entry === null || typeof entry !== 'object') continue
      const name = String(entry.name)
      if (ARTIFACT_PATTERNS.some(pattern => pattern.test(name))) {
        collected.push({ rel: `${prefix}${name}`, entry })
        continue
      }
      // 只对顶层的 zap-mount 目录多看一层（挂载子目录）；符号链接形态的 zap-mount 不跟
      if (prefix === '' && name === 'zap-mount' && typeof entry.isDirectory === 'function' && entry.isDirectory()) {
        scan(path.join(current, name), `${name}/`)
      }
    }
  }
  scan(dir, '')
  return collected.sort((a, b) => a.rel.localeCompare(b.rel))
}

/**
 * 清理计划：容器（sec-<runId>，ZAP 容器）、进程（pids/*.pid 里仍存活的）、数据（created.json 每条经
 * deleteRequestFor 推删除请求）、产物（原始扫描产物与令牌载体——运行目录顶层与 zap-mount/ 子目录一层，
 * target 是相对运行目录的路径，如 `zap-mount/repl.txt`）四类。推不出、不让删的进 residue：
 *   scope 为 null            数据项全部进残留「没有 scope，未删」（进程 / 容器 / 产物照计划）
 *   scope.mode !== 'write'   数据项全部进残留「只读模式不删」（参考文件第 7 节）
 *   推不出删除请求           逐条进残留「无法确定删除接口 / 对象 ID」
 *   created.json 损坏        进残留「created.json 读不了或不是 JSON 数组」（不悄悄当空——那是删除依据）
 *   created.json 有非对象    差多少条进残留「形状不对的条目，未处理」（对删除依据要如实）
 *   PID 文件读不了           进残留（只点文件名，不写绝对路径——残留说明会摘进报告）
 *   产物是符号链接           不跟链接（不知道指向哪），进残留「符号链接，未删（请手工核对指向）」
 * 同步函数（不发请求、不起进程）；存活性用注入的 isAliveImpl 探（signal 0，不碰进程本身）。
 * 返回 { plan, residue, pidFiles }：pidFiles 是读出的 PID 文件记录（{ pid, label, bornAt, file }），
 * executeCleanup 按 pid 取 bornAt 核对、杀掉后按 file 删文件。
 * @returns {{ plan: Array<{ kind: 'container'|'process'|'data'|'artifact', action: string, target: string|number, method?: string, alias?: string|null, pidFile?: string }>, residue: Array<{ kind: string, note: string }>, pidFiles: Array<{ pid: number, label: string, bornAt: string|null, file: string }> }}
 */
export function planCleanup({ runDir, scope = null, endpointRows = [], runId = null, listPidFilesImpl = listPidFiles, isAliveImpl = isAlive, readdirSyncImpl = fs.readdirSync } = {}) {
  const dir = path.resolve(String(runDir ?? ''))
  const plan = []
  const residue = []
  const pidFiles = []

  // 容器：名字按运行号算（scope 里没有就用调用方给的——没有 scope.json 时容器照样要停）
  const effectiveRunId = typeof scope?.runId === 'string' && scope.runId !== ''
    ? scope.runId
    : (typeof runId === 'string' && runId !== '' ? runId : null)
  if (effectiveRunId !== null) plan.push({ kind: 'container', action: 'rm', target: `sec-${effectiveRunId}` })

  // 进程：pids/*.pid 逐个读，仍存活的进计划（带 pidFile 供杀掉后删除）；读不了的记残留——
  // 不核实就不杀，文件本身留在原地（没杀的不删）
  for (const file of listPidFilesImpl(dir)) {
    const record = readPidFile(file)
    if (record === null) {
      residue.push({ kind: 'process', note: `PID 文件读不了（${path.basename(file)}），未核对未杀` })
      continue
    }
    const withFile = { ...record, file }
    pidFiles.push(withFile)
    let alive = false
    try {
      alive = isAliveImpl(record.pid) === true
    } catch {
      alive = false
    }
    if (alive) plan.push({ kind: 'process', action: 'kill', target: record.pid, pidFile: file })
  }

  // 数据项：created.json 每条推删除请求（没有 scope、只读模式、推不出的各自进残留）
  let createdText = null
  try {
    createdText = fs.readFileSync(path.join(dir, 'created.json'), 'utf8')
  } catch {
    createdText = null   // 本轮没有新建对象（文件不在）——不是残留
  }
  if (createdText !== null) {
    let entries = null
    try {
      const parsed = JSON.parse(createdText)
      if (Array.isArray(parsed)) entries = parsed
    } catch {
      entries = null
    }
    if (entries === null) {
      residue.push({ kind: 'data', note: 'created.json 读不了或不是 JSON 数组，数据项未核对' })
    } else {
      const objects = entries.filter(isCreatedEntry)
      const malformed = entries.length - objects.length
      if (malformed > 0) residue.push({ kind: 'data', note: `created.json 有 ${malformed} 条形状不对的条目，未处理` })
      if (scope === null) {
        if (objects.length > 0) residue.push({ kind: 'data', note: `没有 scope，未删（${objects.length} 项）` })
      } else if (scope.mode !== 'write') {
        if (objects.length > 0) residue.push({ kind: 'data', note: `只读模式不删（${objects.length} 项）` })
      } else {
        const accounts = Array.isArray(scope.accounts) ? scope.accounts : []
        const alias = accounts.find(account => account?.alias === 'A')?.alias
          ?? accounts.find(account => typeof account?.alias === 'string' && account.alias !== '')?.alias
          ?? null
        for (const entry of objects) {
          const request = deleteRequestFor(entry, endpointRows)
          if (request === null) residue.push({ kind: 'data', note: `无法确定删除接口 / 对象 ID（${String(entry?.method ?? '?')} ${String(entry?.path ?? '?')}）` })
          else plan.push({ kind: 'data', action: 'delete', method: request.method, target: request.path, alias })
        }
      }
    }
  }

  // 产物：原始扫描产物与令牌载体（运行目录顶层 + zap-mount/ 子目录一层、通配匹配；target 是相对运行目录
  // 的路径——cleanup.md 里一眼看得出在子目录；executeCleanup 再按运行目录落位并核对一遍）。
  // 符号链接不跟——链接指向哪里核对不了，留下并记残留让用户手工核对
  for (const { rel, entry } of listArtifactEntries(dir, readdirSyncImpl)) {
    if (typeof entry.isFile === 'function' && entry.isFile()) plan.push({ kind: 'artifact', action: 'delete', target: rel })
    else if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) residue.push({ kind: 'artifact', note: `符号链接，未删（请手工核对指向）：${rel}` })
  }

  return { plan, residue, pidFiles }
}

// ----------------------------------------------------------------------------
// 执行：容器按 ID 删、进程核对 bornAt 再杀、数据经 session 发、产物只删运行目录内的
// ----------------------------------------------------------------------------

/**
 * 执行清理计划。四类动作的口径：
 *   容器    目标是 docker ps --filter name=sec-<runId> 查到、编排器校验过形状的 ID——形状不对的字符串不发命令
 *           （绝不碰名字不匹配的容器）；rm -f 失败带 docker 的 stderr 进 failed
 *   进程    isAliveImpl 为真且 PID 文件里的 bornAt 与 startedAtImpl(pid) 对得上（容差 2 秒）才 killImpl——
 *           PID 可能被复用，类 Unix 上按进程组发信号会波及一整组，对不上或核对不了都不杀、记残留；
 *           杀掉的删对应 .pid 文件（路径在运行目录内才删），没杀的不删；killImpl 明确报失败才进 failed
 *           （返回值不带 ok 字段时按成功算——杀没杀成调用方可用 isAlive 复核）
 *   数据    经注入的 session.request 发删除请求（as 用计划里的别名）：2xx 进 done；404 / 410 说明对象
 *           已经不在了（上轮删过或服务端自己清了）——进 done 带 note「已不存在（HTTP 4xx）」，不算 failed
 *           （重跑 cleanup 对已删对象重发删除是常态，不是出错）；其它非 2xx 进 failed（带状态码）；发包
 *           失败按错误类别进 failed；session 为 null 全部进残留「无法登录，未删」
 *   产物    只删运行目录内的：planCleanup 的相对 target（`zap-mount/repl.txt` 这类）按 runDir 落位，绝对
 *           target 原样核对——runDir 是这道闸的必需输入，缺了就无法核对目录归属，一律不删、记残留
 *           （不做「调用方大概传了」的假设；编排器路径恒传）；运行目录外的目标是别处的文件，不碰、记残留；
 *           文件已不在算删成
 * 返回 { done, failed, residue }：residue 以固定种类（RESIDUE_KINDS，每类 note「无」）开头，动态条目按
 * 发现顺序追加——cleanup.md / cleanup.json 按固定种类逐类渲染，动态条目列在残留清单里。
 * @returns {Promise<{ done: Array<{ kind: string, action: string, target: string|number }>, failed: Array<{ kind: string, action: string, target: string|number, error: string }>, residue: Array<{ kind: string, note: string }> }>}
 */
export async function executeCleanup(plan, { captureImpl = capture, session = null, isAliveImpl = isAlive, startedAtImpl = processStartedAt, killImpl = killProcessTree, pidFiles = [], runDir = null } = {}) {
  const items = Array.isArray(plan) ? plan : []
  const records = Array.isArray(pidFiles) ? pidFiles : []
  const done = []
  const failed = []
  const residue = []
  for (const kind of RESIDUE_KINDS) residue.push({ kind, note: '无' })
  let dataSkippedNoSession = 0

  for (const item of items) {
    if (item === null || typeof item !== 'object') continue

    if (item.kind === 'container') {
      const target = String(item.target ?? '')
      if (!CONTAINER_ID_PATTERN.test(target)) {
        failed.push({ kind: 'container', action: 'rm', target, error: '容器 ID 形状不对，未执行' })
        continue
      }
      const result = await captureImpl('docker', ['rm', '-f', target])
      if (result?.ok === true) {
        done.push({ kind: 'container', action: 'rm', target })
      } else {
        const detail = String(result?.stderr ?? '').trim()
        failed.push({ kind: 'container', action: 'rm', target, error: detail || (result?.timedOut ? '命令到时' : `退出码 ${result?.code ?? '未知'}`) })
      }
      continue
    }

    if (item.kind === 'process') {
      const pid = item.target
      let alive = false
      try {
        alive = isAliveImpl(pid) === true
      } catch {
        alive = false
      }
      if (!alive) {
        residue.push({ kind: 'process', note: `PID ${pid} 已不在，未杀（PID 文件保留）` })
        continue
      }
      const record = records.find(candidate => candidate !== null && typeof candidate === 'object' && candidate.pid === pid) ?? null
      const bornAtMs = record !== null && typeof record.bornAt === 'string' && record.bornAt !== '' ? Date.parse(record.bornAt) : NaN
      let startedAtMs = NaN
      try {
        const startedAt = await startedAtImpl(pid)
        startedAtMs = startedAt instanceof Date ? startedAt.getTime()
          : (typeof startedAt === 'number' && Number.isFinite(startedAt) ? startedAt : NaN)
      } catch {
        startedAtMs = NaN
      }
      if (!Number.isFinite(bornAtMs) || !Number.isFinite(startedAtMs) || Math.abs(bornAtMs - startedAtMs) > BORN_AT_TOLERANCE_MS) {
        residue.push({ kind: 'process', note: `PID ${pid} 可能被复用 / 无法核对启动时刻，未杀` })
        continue
      }
      let killResult = null
      try {
        killResult = await killImpl(pid)
      } catch (error) {
        killResult = { ok: false, error: String(error?.message ?? error) }
      }
      const killed = killResult === undefined || killResult === null
        || killResult === true
        || (typeof killResult === 'object' && killResult.ok === true)
        || (typeof killResult !== 'object' && Boolean(killResult))
      if (!killed) {
        failed.push({ kind: 'process', action: 'kill', target: pid, error: typeof killResult?.error === 'string' && killResult.error !== '' ? killResult.error : '结束进程失败' })
        continue
      }
      done.push({ kind: 'process', action: 'kill', target: pid })
      const file = typeof item.pidFile === 'string' && item.pidFile !== '' ? item.pidFile : (typeof record?.file === 'string' ? record.file : null)
      if (file !== null && runDir !== null && insideRunDir(file, runDir)) {
        try {
          fs.unlinkSync(file)
        } catch {
          residue.push({ kind: 'process', note: `PID 文件删不掉（${path.basename(file)}）` })
        }
      }
      continue
    }

    if (item.kind === 'data') {
      if (session === null) {
        dataSkippedNoSession++
        continue
      }
      const target = String(item.target ?? '')
      let status = null
      try {
        const response = await session.request({ method: String(item.method ?? 'DELETE'), path: target, as: item.alias ?? null, maxBodyChars: 256 })
        status = typeof response?.status === 'number' ? response.status : null
      } catch (error) {
        const code = typeof error?.code === 'string' && error.code !== '' ? error.code : null
        failed.push({ kind: 'data', action: 'delete', target, error: code ?? '请求失败' })
        continue
      }
      if (status !== null && status >= 200 && status < 300) done.push({ kind: 'data', action: 'delete', target })
      else if (status === 404 || status === 410) done.push({ kind: 'data', action: 'delete', target, note: `已不存在（HTTP ${status}）` })
      else failed.push({ kind: 'data', action: 'delete', target, error: `HTTP ${status ?? '无状态'}` })
      continue
    }

    if (item.kind === 'artifact') {
      const raw = String(item.target ?? '')
      // planCleanup 的 target 是相对运行目录的路径（zap-mount/repl.txt 这类）；绝对路径（旧调用方 / 测试）按
      // 原样核对。产物删除的安全闸：runDir 是必需输入——缺了就无法核对目录归属，一律不删（宁可残留，不靠调用纪律）
      const target = path.isAbsolute(raw) ? raw : (runDir === null ? null : path.join(String(runDir), raw))
      const display = path.isAbsolute(raw) ? path.basename(raw) : raw
      if (target === null || !insideRunDir(target, runDir)) {
        residue.push({ kind: 'artifact', note: runDir === null
          ? `无法核对目录归属，未删（${display}）`
          : `产物不在运行目录内，未删（${display}）` })
        continue
      }
      try {
        fs.unlinkSync(target)
        done.push({ kind: 'artifact', action: 'delete', target: raw })
      } catch (error) {
        if (error?.code === 'ENOENT') done.push({ kind: 'artifact', action: 'delete', target: raw })
        else failed.push({ kind: 'artifact', action: 'delete', target: raw, error: String(error?.code ?? error?.message ?? '删除失败') })
      }
      continue
    }
  }

  if (dataSkippedNoSession > 0) residue.push({ kind: 'data', note: `无法登录，未删（${dataSkippedNoSession} 项）` })
  return { done, failed, residue }
}

// ----------------------------------------------------------------------------
// 渲染：cleanup.md
// ----------------------------------------------------------------------------

/** done / failed 条目的一行人话描述：容器 / 进程 / 数据 / 产物各有写法；产物绝对路径只写文件名、
 *  相对路径原样（zap-mount/repl.txt 这类，子目录看得见） */
function describeItem(item) {
  const target = String(item?.target ?? '')
  switch (item?.kind) {
    case 'container': return `[容器] docker rm -f ${target}`
    case 'process': return `[进程] 结束 PID ${target}`
    case 'data': return `[数据] ${String(item?.method ?? 'DELETE')} ${target}${item?.alias ? `（以 ${item.alias} 身份）` : ''}${typeof item?.note === 'string' && item.note !== '' ? `：${item.note}` : ''}`
    case 'artifact': return `[产物] 删除 ${path.isAbsolute(target) ? path.basename(target) : target}`
    default: return `[${String(item?.kind ?? '?')}] ${target}`
  }
}

/**
 * 清理结果 → cleanup.md。结构：标题（带运行号）→ 非隔离测试库提示（scope?.database?.isTest !== true 时，
 * 参考文件第 7 节：只在隔离测试库上才宣称「干净」，其余如实列出由用户决定）→ 固定种类逐类（residue 里
 * 同种类的说明优先，其次按本轮动作推——删过数据则服务端的软删除行与操作日志有残留；都没有写「无」）→
 * 已清理 / 失败 → 残留清单（动态条目）。产物只写文件名、残留说明不写绝对路径——cleanup.md 的残留清单
 * 会被摘进安全报告，报告不写本机绝对路径。
 * @returns {string}
 */
export function renderCleanupMarkdown({ runId = '-', isTestDatabase = null, done = [], failed = [], residue = [] } = {}) {
  const doneItems = Array.isArray(done) ? done.filter(item => item !== null && typeof item === 'object') : []
  const failedItems = Array.isArray(failed) ? failed.filter(item => item !== null && typeof item === 'object') : []
  const residueItems = Array.isArray(residue) ? residue.filter(item => item !== null && typeof item === 'object') : []
  const lines = []
  lines.push(`# cleanup 清理记录（runId ${String(runId ?? '-')}）`, '')
  if (isTestDatabase !== true) lines.push('非隔离测试库，残留如实列出，由用户决定是否手工清。', '')

  // 固定种类：residue 里的同种类条目（说明性的）优先；否则按本轮动作推；都没有写「无」。
  // 「已不存在」的条目（note）没真正删过东西，不计入软删除 / 操作日志的推定
  const dataDone = doneItems.filter(item => item.kind === 'data' && typeof item.note !== 'string').length
  const derived = dataDone > 0
    ? {
      '操作日志（OperLog）': `本轮调用删除接口 ${dataDone} 次，服务端操作日志未清（无对应清理接口）`,
      '软删除行': `已删 ${dataDone} 项；服务端为软删除时行仍在库`,
    }
    : {}
  lines.push('## 固定种类残留', '')
  for (const kind of RESIDUE_KINDS) {
    const explicit = residueItems.filter(item => item.kind === kind && typeof item.note === 'string' && item.note !== '无' && item.note !== '').map(item => item.note)
    lines.push(`- ${kind}：${explicit.length > 0 ? explicit.join('；') : (derived[kind] ?? '无')}`)
  }
  lines.push('')

  lines.push(`## 已清理（${doneItems.length} 项）`, '')
  if (doneItems.length === 0) lines.push('无。', '')
  for (const item of doneItems) lines.push(`- ${describeItem(item)}`)
  lines.push('')

  lines.push(`## 失败（${failedItems.length} 项）`, '')
  if (failedItems.length === 0) lines.push('无。', '')
  for (const item of failedItems) lines.push(`- ${describeItem(item)}：${String(item?.error ?? '未知原因')}`)
  lines.push('')

  const dynamics = residueItems.filter(item => !RESIDUE_KINDS.includes(item.kind))
  lines.push(`## 残留清单（${dynamics.length} 条）`, '')
  if (dynamics.length === 0) lines.push('无。', '')
  for (const item of dynamics) lines.push(`- [${String(item.kind ?? '?')}] ${String(item.note ?? '')}`)
  lines.push('')
  return lines.join('\n')
}

// ----------------------------------------------------------------------------
// 进程启动时刻：核对 PID 文件的 bornAt 用（PID 被复用的防线）
// ----------------------------------------------------------------------------

/** PowerShell 输出的毫秒数（可能带小数）→ 数字；不是纯数字返回 null */
export function parsePowerShellCreationMs(text) {
  const trimmed = String(text ?? '').trim()
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null
  const ms = Number(trimmed)
  return Number.isFinite(ms) ? ms : null
}

/** ps -o etimes= 的输出（进程已运行的整数秒）→ 数字；不是非负整数返回 null */
export function parseProcessEtimesSeconds(text) {
  const trimmed = String(text ?? '').trim()
  if (!/^\d+$/.test(trimmed)) return null
  const seconds = Number(trimmed)
  return Number.isFinite(seconds) ? seconds : null
}

/**
 * 一个进程的启动时刻（Date），取不到回 null——调用方按「核对不了，不杀」处理。
 * Windows 走 PowerShell 的 Get-CimInstance Win32_Process -Filter "ProcessId = <pid>" 取 CreationDate，
 * 让它直接输出「UTC 时刻 − 1970-01-01」的毫秒数（纯数字，避免解析 DMTF / 本地化时间文本）。
 * 类 Unix 走 ps -o etimes= -p <pid>（进程已运行的整数秒），启动时刻 ≈ 当前时刻 − etimes 秒——
 * 不用 lstart= 是因为它的文本格式随实现 / locale 变化、解析脆；etimes 的误差只有一条命令的耗时，远小于
 * 2 秒容差。pid 先校验是正整数，不会把别的字符串拼进命令。
 * 注意：本机只验证得了 Windows 分支；类 Unix 分支未在非 Windows 机器上实测。
 */
export async function processStartedAt(pid, { captureImpl = capture } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return null
  if (process.platform === 'win32') {
    const result = await captureImpl('powershell', ['-NoProfile', '-NonInteractive', '-Command',
      `(Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}").CreationDate.ToUniversalTime().Subtract([datetime]'1970-01-01').TotalMilliseconds`])
    const ms = parsePowerShellCreationMs(result?.stdout)
    return ms === null ? null : new Date(ms)
  }
  const result = await captureImpl('ps', ['-o', 'etimes=', '-p', String(pid)])
  const seconds = parseProcessEtimesSeconds(result?.stdout)
  return seconds === null ? null : new Date(Date.now() - seconds * 1000)
}
