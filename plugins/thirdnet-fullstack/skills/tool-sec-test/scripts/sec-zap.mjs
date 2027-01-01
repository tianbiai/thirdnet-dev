// ============================================================================
// sec-zap.mjs — tool-sec-test 的 ZAP 守护进程驱动：起容器、十步 REST、取证、停容器
// ============================================================================
// 判定与解析口径的单一出处是 references/scanners.md 与 sec-scanner-adapters.mjs，本文件只做副作用编排
// （设计 §6.5 的守护进程配方，原型出处是计划 01 Task 6A-3 的两轮实测）：
//   容器     containerName / mountDir / mountArg / containerCommand——不发布端口（无 -p）、命令行不带令牌；
//            Docker Desktop（win32 / darwin）下容器内 0.0.0.0 到不了外面所以不绑回环，Linux 走 --network host
//            时 ZAP 只绑 127.0.0.1（否则无鉴权的 API 落在宿主每张网卡上）
//   令牌载体 writeReplacerFile（zap-mount/repl.txt，Replacer 的替换值，容器内读）/ writeNucleiHeader
//            （hdr-nuclei.txt，宿主侧 nuclei 的 -header 文件）——磁盘上没有第三个带令牌的文件
//   REST     zapApi / zapCall——一律容器内 docker exec curl 打 127.0.0.1:8090（API 端口不发布）；表单参数经
//            --data-urlencode，带 @ 前缀的值由容器从挂载文件读（令牌不进命令行）；有表单时全部参数都放体
//            （原型实测查询串与体混用会丢体）；zapCall 有错就抛 SecError('ZAP_API')，message 不带正文
//   步骤     waitForZap（每 2 s 版本）→ Replacer → importContext → importOpenApi（异步，轮询 URL 计数稳定）→
//            applyPolicy（裸建策略 → 全禁 → 开指定 → 逐条设阈值 → 验证，验证不过抛 ZAP_POLICY）→
//            runActiveScan（每 5 s status 到 100）→ 取证（alerts / messages 分页取全）
//   一轮     runZapScan——把上面串起来；无论哪一步抛错，finally 里都先存容器日志再 rm -f；
//            SecError('ZAP_API'|'ZAP_POLICY') 在这里转成 outcome.status 'failed'，不冒泡
//   落盘     每个产物文件（除两个令牌载体）写前过 tokenHits 自查：不为 0 就把令牌替换成 <REDACTED> 再过一遍
//            sanitizeScannerText，次数记进 stats.redacted
// 只 import 既有模块（capture / SecError / ZAP_IMAGE / 适配器纯函数）与 Node 内置模块；判定都在适配器里。
// ============================================================================

import fs from 'node:fs'
import path from 'node:path'
import { capture } from './sec-process.mjs'
import { SecError } from './sec-scope.mjs'
import { ZAP_IMAGE } from './sec-target.mjs'
import {
  assessZapRun,
  compareScannerIds,
  contextXml,
  DEFAULT_ZAP_RULES,
  enabledScannerIds,
  endpointCoverage,
  EXPECTED_401,
  parseZapAlerts,
  planZapPolicy,
  rewriteTargetForDocker,
  sanitizeScannerText,
  tokenHits,
  zapMessagesToHistory,
} from './sec-scanner-adapters.mjs'

/** ZAP 的容器镜像（唯一出处是 sec-target.mjs，这里转出口给编排器用） */
export { ZAP_IMAGE }

/** 框架的 swagger 分组地址（原型验收 ② 用它导入 239 个 URL、按端点表计覆盖 172 / 175） */
export const DEFAULT_SWAGGER_PATHS = Object.freeze(['/help/1.0/swagger.json'])

/** ZAP API 只在容器内用（docker exec curl 的目标），绝不发布到宿主 */
const ZAP_API_PORT = 8090
const ZAP_API_BASE = `http://127.0.0.1:${ZAP_API_PORT}/JSON/`

/** 轮询间隔：等绪每 2 s，导入与主动扫描每 5 s（原型实测的节奏） */
const POLL_READY_MS = 2000
const POLL_IMPORT_MS = 5000
const POLL_ACTIVE_MS = 5000

/** curl 的 -w 格式：输出末行追加 HTTP 状态码（\n 由 curl 自己解释成换行） */
const CURL_WRITE_OUT = '\\n%{http_code}'

/** core/view/alerts 每条只留的十一个键（取证要用的全部；nodeName / wascId 这类冗余不落盘） */
const ALERT_KEYS = Object.freeze(['pluginId', 'name', 'risk', 'confidence', 'url', 'method', 'param', 'attack', 'evidence', 'inputVector', 'sourceid'])
/** alerts / messages 分页的每页条数（原型实测的口径；循环取到空批为止，服务端给多少收多少） */
const ALERTS_PAGE = 1000
const MESSAGES_PAGE = 500
/** 分页取全的硬上限（累计条数 / 调用页数任一**超过**顶就抛 ZAP_API）：恰好到顶不算——还能再取一次终止空批
 * 正常收尾；服务端不尊重 start 恒回同一非空批时，「取到空批为止」会无限循环——过了上限按扫描步骤失败处理，
 * 不静默截断（截断会让完成判定拿不全历史） */
const PAGE_TOTAL_LIMIT = 100000
const PAGE_CALLS_LIMIT = 1000

/** 起容器 / 存日志 / 删容器的 capture 超时（镜像已在时 docker run 是秒级；留足余量） */
const CONTAINER_START_TIMEOUT_MS = 120000
const DOCKER_LOGS_TIMEOUT_MS = 60000
const DOCKER_RM_TIMEOUT_MS = 30000

/** Replacer 规则的 description（验证步按它核对规则加上了没有） */
const REPLACER_DESCRIPTION = 'sec-scan'

/** docker 子进程比 curl 的 --max-time 多给 5 秒余量，让 curl 自己的超时先到、错误形状更完整 */
const CAPTURE_MARGIN_MS = 5000

/** 缺省的等待实现：真睡；测试注入 async () => {} + 假时钟 */
const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// ----------------------------------------------------------------------------
// 容器命令与挂载
// ----------------------------------------------------------------------------

/** 容器名（与计划 02 Task 13 的 `docker ps --filter name=sec-<runId>` 清点对上） */
export function containerName(runId) {
  return `sec-${String(runId ?? '')}`
}

/** 挂载目录：<runDir>/zap-mount——只放 context.xml 与 repl.txt（scope / 凭据 / 审计不进容器） */
export function mountDir(runDir) {
  return path.join(String(runDir ?? ''), 'zap-mount')
}

/** docker 的 -v 值：<正斜杠路径>:/zap/wrk:rw（反斜杠一律换成 /，Windows 路径也这么写） */
export function mountArg(dir) {
  return `${String(dir ?? '').replace(/\\/g, '/')}:` + '/zap/wrk:rw'
}

/**
 * docker run 的完整参数：-d --name sec-<runId> [--network host] -v <mountArg> <镜像> zap.sh -daemon …
 * 没有 -p / --publish（API 端口不发布）、没有令牌；Linux 走宿主网络时 ZAP 只绑回环，Docker Desktop 下绑
 * 0.0.0.0（容器内的 0.0.0.0 没有 -p 就到不了外面——原型实测的形态，设计 §6.5）。host.docker.internal 在
 * Docker Desktop 自带解析，不需要 --add-host（原型两轮都没带）。不经 shell 起进程，参数里的绝对路径不会
 * 被 Git Bash 转写。
 * @param {{ runId: string, mountDir: string, networkHost?: boolean }} options
 * @returns {string[]}
 */
export function containerCommand({ runId, mountDir: mount, networkHost = false }) {
  const args = ['run', '-d', '--name', containerName(runId)]
  if (networkHost) args.push('--network', 'host')
  args.push('-v', mountArg(mount), ZAP_IMAGE, 'zap.sh', '-daemon', '-host', networkHost ? '127.0.0.1' : '0.0.0.0', '-port', String(ZAP_API_PORT),
    '-config', 'api.disablekey=true', '-config', 'api.addrs.addr.name=.*', '-config', 'api.addrs.addr.regex=true',
    '-config', 'api.file.check=false', '-silent')
  return ['docker', ...args]
}

// ----------------------------------------------------------------------------
// 令牌载体
// ----------------------------------------------------------------------------

/**
 * 令牌的硬校验：为空或含空白抛 SecError('USAGE')。令牌只经文件进容器 / nuclei，命令行上不出现——
 * 空白或空串会让文件内容歧义，直接拒绝。
 * @param {string} token
 */
export function assertToken(token) {
  if (typeof token !== 'string' || token.length === 0 || /\s/.test(token)) {
    throw new SecError('USAGE', '令牌必须是非空且不含空白的字符串（它只经挂载文件进容器，不进命令行）')
  }
}

/**
 * Replacer 的替换值文件：<runDir>/zap-mount/repl.txt = `Bearer <token>`，不带尾换行——经
 * `--data-urlencode replacement@/zap/wrk/repl.txt` 由容器自己读，值不进命令行。POSIX 上 0o600。
 * @param {string} runDir
 * @param {{ token: string }} options
 * @returns {{ replacerFile: string }}
 */
export function writeReplacerFile(runDir, { token }) {
  assertToken(token)
  const replacerFile = path.join(mountDir(runDir), 'repl.txt')
  fs.mkdirSync(path.dirname(replacerFile), { recursive: true })
  fs.writeFileSync(replacerFile, `Bearer ${token}`, { encoding: 'utf8', mode: 0o600 })
  return { replacerFile }
}

/**
 * nuclei 的头文件：<runDir>/hdr-nuclei.txt = `Authorization: Bearer <token>\n`（带尾换行）——宿主侧，
 * nuclei 的 `-header <文件>` 读它（原型 6A-2 实测一行即生效）。POSIX 上 0o600。磁盘上没有裸令牌文件。
 * @param {string} runDir
 * @param {{ token: string }} options
 * @returns {{ headerFile: string }}
 */
export function writeNucleiHeader(runDir, { token }) {
  assertToken(token)
  const headerFile = path.join(String(runDir ?? ''), 'hdr-nuclei.txt')
  fs.writeFileSync(headerFile, `Authorization: Bearer ${token}\n`, { encoding: 'utf8', mode: 0o600 })
  return { headerFile }
}

// ----------------------------------------------------------------------------
// REST 调用
// ----------------------------------------------------------------------------

/**
 * 一次 ZAP REST 调用：docker exec <容器> curl -s -S --max-time <秒> -w '\n%{http_code}' -X <METHOD>
 * <表单参数> http://127.0.0.1:8090/JSON<path>[?<查询串>]。params 进查询串；form 每项 k: v →
 * `--data-urlencode k=v`，k: '@repl.txt' → `--data-urlencode k@/zap/wrk/repl.txt`（值由容器从文件读，
 * 不进命令行）；有表单时全部参数（含 params）都放体里——原型实测查询串与体混用会丢体。
 * 输出末行是 HTTP 状态码、其余是正文。error 的优先级：curl 非零退出 → `exit:<码>`；正文是 ZAP 错误形状
 * （带 code）→ `api:<code>`；HTTP 非 200 → `http:<状态>`；正文不是 JSON → `json`。
 * onCall(line) 收一行安全记录（时刻、METHOD、路径、非文件参数、<FROM-FILE:…>、状态码、耗时、正文前 400 字，
 * 整行过 sanitizeScannerText——正文可能回显参数）。
 * @param {{ container: string, captureImpl?: Function, path: string, params?: Record<string, string|number>, form?: Record<string, string>, timeoutMs?: number, onCall?: Function|null }} options
 * @returns {Promise<{ httpStatus: number|null, json: object|null, raw: string, error: string|null, elapsedMs: number, requestLine: string }>}
 */
async function zapRequest({ container, captureImpl = capture, path: apiPath, params = {}, form = {}, timeoutMs = 130000, onCall = null }) {
  const normalizedPath = String(apiPath ?? '').replace(/^\/+/, '')
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) query.set(key, String(value))
  const formEntries = Object.entries(form ?? {})
  const hasForm = formEntries.length > 0
  const method = hasForm ? 'POST' : 'GET'
  const url = `${ZAP_API_BASE}${normalizedPath}${!hasForm && query.size > 0 ? `?${query}` : ''}`
  const args = ['exec', container, 'curl', '-s', '-S', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-w', CURL_WRITE_OUT, '-X', method]
  const shown = []
  if (hasForm) {
    // 有表单时查询参数也全部进体（混用会丢体，原型实测）
    for (const [key, value] of Object.entries(params ?? {})) args.push('--data-urlencode', `${key}=${value}`)
  }
  for (const [key, value] of Object.entries(params ?? {})) shown.push(`${key}=${value}`)
  for (const [key, value] of formEntries) {
    if (typeof value === 'string' && value.startsWith('@')) {
      args.push('--data-urlencode', `${key}@/zap/wrk/${value.slice(1)}`)
      shown.push(`${key}=<FROM-FILE:${value.slice(1)}>`)
    } else {
      args.push('--data-urlencode', `${key}=${value}`)
      shown.push(`${key}=${value}`)
    }
  }
  args.push(url)
  const beganAt = Date.now()
  const result = await captureImpl('docker', args, { timeoutMs: timeoutMs + CAPTURE_MARGIN_MS })
  const elapsedMs = Date.now() - beganAt
  const lines = String(result.stdout ?? '').trim().split('\n')
  const lastLine = (lines.pop() ?? '').trim()
  const httpStatus = /^\d+$/.test(lastLine) ? Number(lastLine) : null
  const raw = lines.join('\n')
  let json = null
  if (raw !== '') {
    try {
      json = JSON.parse(raw)
    } catch {
      json = null
    }
  }
  let error = null
  if (result.code !== 0) error = `exit:${result.code ?? 'null'}`
  else if (json !== null && typeof json === 'object' && !Array.isArray(json) && json.code !== undefined) error = `api:${json.code}`
  else if (httpStatus !== 200) error = `http:${httpStatus ?? 'none'}`
  else if (json === null) error = 'json'
  const requestLine = sanitizeScannerText(`${method} /JSON/${normalizedPath}${shown.length > 0 ? ` ${shown.join(' ')}` : ''}`)
  if (onCall !== null) {
    const stamp = new Date().toTimeString().slice(0, 8)
    onCall(sanitizeScannerText(`[${stamp}] ${httpStatus ?? '-'} ${elapsedMs}ms ${requestLine} -> ${raw.slice(0, 400)}`))
  }
  return { httpStatus, json, raw, error, elapsedMs, requestLine }
}

/** 同 zapApi 的参数；不抛错，调用方按 error 字段自行处置（等绪轮询期间的连接拒绝属预期） */
export function zapApi(options) {
  return zapRequest(options)
}

/**
 * 同 zapApi 的参数；error 非空就抛 SecError('ZAP_API')，message 只带安全请求行与 error——不带正文
 * （正文可能回显参数）。
 */
export async function zapCall(options) {
  const result = await zapRequest(options)
  if (result.error !== null) {
    throw new SecError('ZAP_API', `ZAP API 调用失败：${result.requestLine} -> ${result.error}`)
  }
  return result
}

// ----------------------------------------------------------------------------
// 配方步骤（等绪 / 导入 / 策略 / 扫描）
// ----------------------------------------------------------------------------

/**
 * 等 ZAP 就绪：每 2 s 轮询 core/view/version/，拿到 version 即绪（启动期的连接拒绝是预期，继续轮）。
 * 到 deadline 仍没就绪返回 ok:false。now 可注入（默认 Date.now），与 runZapScan 的假时钟同一支。
 * @param {{ container: string, captureImpl?: Function, deadline: number, sleep?: Function, onCall?: Function|null, now?: Function }} options
 * @returns {Promise<{ ok: boolean, version: string|null, elapsedMs: number }>}
 */
export async function waitForZap({ container, captureImpl = capture, deadline, sleep = defaultSleep, onCall = null, now = Date.now }) {
  const beganAt = now()
  while (true) {
    const result = await zapApi({ container, captureImpl, path: 'core/view/version/', onCall })
    const version = typeof result.json?.version === 'string' && result.json.version ? result.json.version : null
    if (version !== null) return { ok: true, version, elapsedMs: now() - beganAt }
    if (!(now() < deadline)) return { ok: false, version: null, elapsedMs: now() - beganAt }
    await sleep(POLL_READY_MS)
  }
}

/**
 * 导入接口定义：逐个 GET openapi/action/importUrl/?url=<容器内 swagger 地址>，然后每 5 s 轮询
 * core/view/urls/——导入是异步的，计数连续两次相同且 > 0 视为稳定；到 deadline 按当时计数返回
 * （由完成判定把关，不算错误）。
 * @param {{ container: string, captureImpl?: Function, swaggerUrls: string[], deadline: number, sleep?: Function, onCall?: Function|null, now?: Function }} options
 * @returns {Promise<{ urls: number }>}
 */
export async function importOpenApi({ container, captureImpl = capture, swaggerUrls, deadline, sleep = defaultSleep, onCall = null, now = Date.now }) {
  for (const swaggerUrl of Array.isArray(swaggerUrls) ? swaggerUrls : []) {
    await zapCall({ container, captureImpl, path: 'openapi/action/importUrl/', params: { url: String(swaggerUrl) }, onCall })
  }
  let last = -1
  while (true) {
    const result = await zapCall({ container, captureImpl, path: 'core/view/urls/', onCall })
    const count = Array.isArray(result.json?.urls) ? result.json.urls.length : 0
    if (count > 0 && count === last) return { urls: count }
    last = count
    if (!(now() < deadline)) return { urls: Math.max(last, 0) }
    await sleep(POLL_IMPORT_MS)
  }
}

/**
 * 自建扫描策略：按 planZapPolicy 的步骤逐步 zapCall（裸建 → disableAllScanners → enableScanners → 逐条设
 * 阈值与强度 → 验证步 ascan/view/scanners）。验证步 enabledScannerIds 升序后与 rules 不等 →
 * 抛 SecError('ZAP_POLICY')（ZAP 2.17.1 没有 setScannerEnabled，隔离规则集只能这么建——原型实测）。
 * @param {{ container: string, captureImpl?: Function, policyName: string, rules?: string[], onCall?: Function|null }} options
 * @returns {Promise<{ enabled: string[] }>}
 */
export async function applyPolicy({ container, captureImpl = capture, policyName, rules = DEFAULT_ZAP_RULES, onCall = null }) {
  const steps = planZapPolicy({ policyName, rules })
  let verificationRaw = null
  for (const step of steps) {
    const segment = step.action === 'scanners' ? 'view' : 'action'
    const result = await zapCall({ container, captureImpl, path: `ascan/${segment}/${step.action}/`, params: step.params, onCall })
    if (step.action === 'scanners') verificationRaw = result.raw
  }
  const enabled = enabledScannerIds(verificationRaw)
  const expected = [...(Array.isArray(rules) ? rules : [])].map(String).sort(compareScannerIds).join(',')
  if (enabled.join(',') !== expected) {
    throw new SecError('ZAP_POLICY', `策略验证不过：启用的扫描器 [${enabled.join(',')}] 与规则集 [${expected}] 不一致（策略 ${policyName}）`)
  }
  return { enabled }
}

/**
 * 主动扫描：GET ascan/action/scan/?url=<容器内 origin>&recurse=true&inScopeOnly=true&scanPolicyName=<p>
 * → { scan: '<id>' }；每 5 s 轮询 ascan/view/status/?scanId=<id>，status === '100' 为完成；到 deadline 停
 * 轮询、finished: false（由 runZapScan 按「未完成」归类）。
 * @param {{ container: string, captureImpl?: Function, containerUrl: string, policyName: string, deadline: number, sleep?: Function, onCall?: Function|null, now?: Function }} options
 * @returns {Promise<{ scanId: string, finished: boolean, progress: number }>}
 */
export async function runActiveScan({ container, captureImpl = capture, containerUrl, policyName, deadline, sleep = defaultSleep, onCall = null, now = Date.now }) {
  const origin = new URL(String(containerUrl)).origin
  const started = await zapCall({ container, captureImpl, path: 'ascan/action/scan/',
    params: { url: origin, recurse: 'true', inScopeOnly: 'true', scanPolicyName: policyName }, onCall })
  const scanId = started.json?.scan === undefined || started.json?.scan === null ? '' : String(started.json.scan)
  let progress = 0
  let finished = false
  while (true) {
    const result = await zapCall({ container, captureImpl, path: 'ascan/view/status/', params: { scanId }, onCall })
    const status = Number(result.json?.status)
    if (status === 100) {
      progress = 100
      finished = true
      break
    }
    progress = Number.isFinite(status) ? status : progress
    if (!(now() < deadline)) break
    await sleep(POLL_ACTIVE_MS)
  }
  return { scanId, finished, progress }
}

// ----------------------------------------------------------------------------
// 取证与容器收尾
// ----------------------------------------------------------------------------

/**
 * 告警全量导出：core/view/alerts/?baseurl=<origin>&start=&count=1000 分页取全（取到空批为止）；
 * 每条只留十一个键（pluginId / name / risk / confidence / url / method / param / attack / evidence /
 * inputVector / sourceid）。原始告警只留在进程内存，落盘前的脱敏与令牌自查在 runZapScan 里做。
 * @param {{ container: string, captureImpl?: Function, baseUrl: string, onCall?: Function|null }} options
 * @returns {Promise<{ alerts: object[] }>}
 */
export async function exportAlerts({ container, captureImpl = capture, baseUrl, onCall = null }) {
  const origin = new URL(String(baseUrl)).origin
  const alerts = []
  let start = 0
  let calls = 0
  while (true) {
    calls += 1
    if (alerts.length > PAGE_TOTAL_LIMIT || calls > PAGE_CALLS_LIMIT) {
      throw new SecError('ZAP_API', `分页取全超过上限（alerts）：累计 ${alerts.length} 条 / ${calls} 次调用——服务端可能不尊重 start 参数`)
    }
    const result = await zapCall({ container, captureImpl, path: 'core/view/alerts/',
      params: { baseurl: origin, start, count: ALERTS_PAGE }, onCall })
    const batch = Array.isArray(result.json?.alerts) ? result.json.alerts : []
    if (batch.length === 0) break
    for (const alert of batch) {
      if (alert === null || typeof alert !== 'object' || Array.isArray(alert)) continue
      const picked = {}
      for (const key of ALERT_KEYS) {
        if (alert[key] !== undefined) picked[key] = alert[key]
      }
      alerts.push(picked)
    }
    start += batch.length
  }
  return { alerts }
}

/**
 * 历史导出：core/view/messages/?start=&count=500 分页取全 → zapMessagesToHistory 压成
 * 「请求行 + 状态码 + rtt」文本。原始消息正文（带头与体，可能含令牌）只留在进程内存，不落盘。
 * @param {{ container: string, captureImpl?: Function, onCall?: Function|null }} options
 * @returns {Promise<string>}
 */
export async function exportHistory({ container, captureImpl = capture, onCall = null }) {
  const messages = []
  let start = 0
  let calls = 0
  while (true) {
    calls += 1
    if (messages.length > PAGE_TOTAL_LIMIT || calls > PAGE_CALLS_LIMIT) {
      throw new SecError('ZAP_API', `分页取全超过上限（messages）：累计 ${messages.length} 条 / ${calls} 次调用——服务端可能不尊重 start 参数`)
    }
    const result = await zapCall({ container, captureImpl, path: 'core/view/messages/', params: { start, count: MESSAGES_PAGE }, onCall })
    const batch = Array.isArray(result.json?.messages) ? result.json.messages : []
    if (batch.length === 0) break
    messages.push(...batch)
    start += batch.length
  }
  return zapMessagesToHistory(messages)
}

/** URL 树导出：core/view/urls/ 一次取全，回 URL 字符串数组（覆盖率按它算） */
export async function exportUrls({ container, captureImpl = capture, onCall = null }) {
  const result = await zapCall({ container, captureImpl, path: 'core/view/urls/', onCall })
  const urls = Array.isArray(result.json?.urls) ? result.json.urls : []
  return urls.filter(url => typeof url === 'string')
}

/**
 * 容器日志存档：docker logs <容器> 的 stdout + stderr 过 sanitizeScannerText（Bearer / JWT 形态与
 * Authorization / Cookie 头行在这里抹掉；裸令牌由 runZapScan 的落盘自查替换）。取不到返回 ''。
 * @param {{ container: string, captureImpl?: Function }} options
 * @returns {Promise<string>}
 */
export async function saveContainerLogs({ container, captureImpl = capture }) {
  const result = await captureImpl('docker', ['logs', container], { timeoutMs: DOCKER_LOGS_TIMEOUT_MS })
  if (!result.ok) return ''
  return sanitizeScannerText([result.stdout, result.stderr].filter(part => part).join('\n'))
}

/**
 * 停容器并删除：docker rm -f <容器>；容器已不存在（No such container）也算成功。
 * @param {{ container: string, captureImpl?: Function }} options
 * @returns {Promise<boolean>}
 */
export async function stopContainer({ container, captureImpl = capture }) {
  const result = await captureImpl('docker', ['rm', '-f', container], { timeoutMs: DOCKER_RM_TIMEOUT_MS })
  if (result.ok) return true
  return /no such container/i.test(`${result.stdout}\n${result.stderr}`)
}

// ----------------------------------------------------------------------------
// 一轮扫描
// ----------------------------------------------------------------------------

/** 历史行文本里状态非 0 的行数（结构节点不计） */
function countHistoryRequests(historyText) {
  return String(historyText ?? '').split('\n').filter(line => /^\S+\s+[1-9]\d*\s+/.test(line)).length
}

/** 文本的首行（去空白；空回 ''） */
function firstLine(text) {
  return String(text ?? '').split(/\r?\n/)[0]?.trim() ?? ''
}

/**
 * 一轮 ZAP 扫描的完整编排（步骤见计划 03 Task 2 Step 3）：
 *   1. 令牌载体（zap-mount/repl.txt）与 context（zap-mount/context.xml）在挂载目录里先就位
 *   2. 起容器（rewriteTargetForDocker 决定 --network host 与容器内地址）；失败 → incomplete
 *   3. waitForZap；不就绪 → incomplete
 *   4. Replacer 规则（令牌经挂载文件，全部参数放 POST 体）+ 查规则列表核对
 *   5. importContext
 *   6. importOpenApi；urls === 0 → incomplete，跳过策略与扫描但照常取证
 *   7. applyPolicy（策略名 sec-<runId>）
 *   8. runActiveScan
 *   9. 取证：URL 树 → 覆盖率；alerts → zap-alerts.json + 候选；history → zap-history.txt；assessZapRun
 *  10. finally：zap-api.log → docker logs → zap.log → rm -f（无论上面怎么走，顺序固定）
 * 任何一步抛 SecError('ZAP_API'|'ZAP_POLICY') → status 'failed'、reason `<code>: <message>`；其它错误
 * 原样冒泡（finally 仍会收尾）。第一个失败点的 reason 保留（后到的判定不再覆盖——根因优先）。
 * 落盘自查：除两个令牌载体外，每个文件写前过 tokenHits(text, token) === 0；不为 0 就把令牌替换成
 * <REDACTED> 再过一遍 sanitizeScannerText，次数记进 stats.redacted。
 * @param {{ runDir: string, runId: string, targetUrl: string, token: string, endpointRows?: Array<object>,
 *          excludePaths?: string[], protectedPaths?: string[], expected401?: RegExp[],
 *          swaggerPaths?: string[], rules?: string[], timeoutMs?: number, captureImpl?: Function,
 *          sleep?: Function, now?: Function, platform?: string }} options
 * @returns {Promise<{ outcome: object, candidates: object[], assessment: object|null }>}
 */
export async function runZapScan({
  runDir, runId, targetUrl, token, endpointRows, excludePaths, protectedPaths,
  expected401 = EXPECTED_401, swaggerPaths = DEFAULT_SWAGGER_PATHS, rules = DEFAULT_ZAP_RULES,
  timeoutMs = 900000, captureImpl = capture, sleep = defaultSleep, now = Date.now, platform = process.platform,
}) {
  assertToken(token)
  const dir = String(runDir ?? '')
  const id = String(runId ?? '')
  const stats = { version: null, urls: 0, requests: 0, alerts: 0, rows: 0, covered: 0, scanSeconds: 0, redacted: 0, logsSaved: 0 }
  const startedAt = now()
  const deadline = startedAt + timeoutMs
  const outcome = { tool: 'zap', status: 'incomplete', reason: null, startedAt: new Date(startedAt).toISOString(), finishedAt: null, stats }
  let candidates = []
  let assessment = null
  const apiLogLines = []
  const onCall = line => apiLogLines.push(line)
  const mount = mountDir(dir)
  const container = containerName(id)
  const { containerUrl, mode } = rewriteTargetForDocker(targetUrl, { platform })
  const policyName = `sec-${id}`

  /**
   * 产物落盘（统一走脱敏 + 令牌自查；repl.txt / hdr-nuclei.txt 两个令牌载体不经这里）。
   * 返回**实际写出的最终文本**——调用方要拿它当数据源（如 zap-alerts.json → 候选解析）时，
   * 与磁盘上的内容保证同源，不会再碰到未脱敏的原始值。
   */
  const writeArtifact = (name, text) => {
    const file = path.join(dir, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    let output = sanitizeScannerText(String(text ?? ''))
    const hits = tokenHits(output, token)
    if (hits > 0) {
      output = output.split(token).join('<REDACTED>')
      stats.redacted += hits
      output = sanitizeScannerText(output)
    }
    fs.writeFileSync(file, output, 'utf8')
    return output
  }

  try {
    // 1. 令牌载体与 context 在挂载目录里先就位（容器起来之前）
    writeReplacerFile(dir, { token })
    writeArtifact(path.join('zap-mount', 'context.xml'), contextXml({
      name: policyName, containerUrl, excludePaths: excludePaths ?? [], userName: policyName,
    }))

    // 2. 起容器（失败直接进 finally 存日志删容器）；containerCommand 是含 docker 的完整命令行，capture 收分开的两段
    const [docker, ...runArgs] = containerCommand({ runId: id, mountDir: mount, networkHost: mode === 'network-host' })
    const started = await captureImpl(docker, runArgs, { timeoutMs: CONTAINER_START_TIMEOUT_MS })
    if (!started.ok || !String(started.stdout ?? '').trim()) {
      outcome.reason = `容器起不来：${firstLine(started.stderr) || firstLine(started.stdout) || 'docker run 没有返回容器'}`
      return { outcome, candidates, assessment }
    }

    // 3. 等绪
    const ready = await waitForZap({ container, captureImpl, deadline, sleep, onCall, now })
    if (!ready.ok) {
      outcome.reason = `ZAP 未在 ${Math.round(timeoutMs / 1000)} 秒内就绪`
      return { outcome, candidates, assessment }
    }
    stats.version = ready.version

    // 4. Replacer：令牌的替换值由容器从挂载文件读，全部参数放 POST 体（原型实测查询串与体混用会丢体）
    await zapCall({ container, captureImpl, path: 'replacer/action/addRule/', form: {
      description: REPLACER_DESCRIPTION, enabled: 'true', matchType: 'REQ_HEADER', matchString: 'Authorization',
      matchRegex: 'false', replacement: '@repl.txt',
    }, onCall })
    const rulesView = await zapCall({ container, captureImpl, path: 'replacer/view/rules/', onCall })
    const descriptions = Array.isArray(rulesView.json?.rules) ? rulesView.json.rules.map(rule => rule?.description) : []
    if (!descriptions.includes(REPLACER_DESCRIPTION)) {
      throw new SecError('ZAP_API', `Replacer 规则 ${REPLACER_DESCRIPTION} 不在规则列表里（现有 ${descriptions.length} 条）`)
    }

    // 5. context（include / exclude 在导入前写进 context——排除集合不先写，扫描会把自己登出）
    await zapCall({ container, captureImpl, path: 'context/action/importContext/', params: { contextFile: '/zap/wrk/context.xml' }, onCall })

    // 6. 导入接口定义（异步：轮询 URL 计数稳定）；导入 0 个 → 跳过策略与扫描，但照常取证
    const swaggerUrls = (Array.isArray(swaggerPaths) ? swaggerPaths : []).map(p => new URL(String(p), containerUrl).toString())
    const imported = await importOpenApi({ container, captureImpl, swaggerUrls, deadline, sleep, onCall, now })
    stats.urls = imported.urls
    let failure = null
    if (imported.urls === 0) {
      failure = `导入 0 个 URL（${swaggerUrls.join('、')}）`
    } else {
      // 7. 策略
      await applyPolicy({ container, captureImpl, policyName, rules, onCall })
      // 8. 主动扫描
      const scanBeganAt = now()
      const scan = await runActiveScan({ container, captureImpl, containerUrl, policyName, deadline, sleep, onCall, now })
      stats.scanSeconds = Math.round(Math.max(now() - scanBeganAt, 0) / 1000)
      if (!scan.finished) failure = `超时（${Math.round(timeoutMs / 60000)} 分钟，扫描进度 ${scan.progress}%）`
    }

    // 9. 取证（URL 树 → 覆盖率；alerts → 落盘 + 候选；history → 落盘；完成判定）
    const urls = await exportUrls({ container, captureImpl, onCall })
    const coverage = endpointCoverage(Array.isArray(endpointRows) ? endpointRows : [], urls)
    stats.rows = coverage.rows
    stats.covered = coverage.covered
    const { alerts } = await exportAlerts({ container, captureImpl, baseUrl: containerUrl, onCall })
    stats.alerts = alerts.length
    // 候选从落盘文本解析——与 zap-alerts.json 同源：attack / evidence / url 里若回显令牌，返回给调用方的
    // 候选（会并进 findings.json）带着的就是脱敏后的值，与磁盘内容一字不差
    const alertsWritten = writeArtifact('zap-alerts.json', `${JSON.stringify(alerts, null, 2)}\n`)
    let alertsFromDisk = alerts
    try {
      alertsFromDisk = JSON.parse(alertsWritten)
    } catch {
      // 脱敏不应破坏 JSON 结构；真发生了就按扫描步骤失败处理，不把未脱敏候选放出去
      throw new SecError('ZAP_API', '落盘的告警文本解析不出 JSON（脱敏不应破坏结构）')
    }
    candidates = parseZapAlerts(alertsFromDisk)
    const historyText = await exportHistory({ container, captureImpl, onCall })
    writeArtifact('zap-history.txt', historyText)
    stats.requests = countHistoryRequests(historyText)
    assessment = assessZapRun({
      historyText, excludePaths: excludePaths ?? [], protectedPaths: protectedPaths ?? [], expected401, coverage,
    })
    if (failure === null && !assessment.complete) failure = assessment.reason
    outcome.status = failure === null ? 'completed' : 'incomplete'
    outcome.reason = failure
    return { outcome, candidates, assessment }
  } catch (error) {
    // ZAP_API / ZAP_POLICY 在这里转成 failed，不冒泡（CLI 的退出码契约由编排器把关）；其它错误原样抛
    if (error instanceof SecError && (error.code === 'ZAP_API' || error.code === 'ZAP_POLICY')) {
      outcome.status = 'failed'
      outcome.reason = `${error.code}: ${error.message}`
      return { outcome, candidates, assessment }
    }
    throw error
  } finally {
    // 10. 先存容器日志再删容器——无论哪一步抛错（zap-api.log 的全部记录行也在这里落盘）
    writeArtifact('zap-api.log', `${apiLogLines.join('\n')}\n`)
    const logs = await saveContainerLogs({ container, captureImpl })
    writeArtifact('zap.log', logs)
    stats.logsSaved = logs ? 1 : 0
    await stopContainer({ container, captureImpl })
    outcome.finishedAt = new Date(now()).toISOString()
  }
}
