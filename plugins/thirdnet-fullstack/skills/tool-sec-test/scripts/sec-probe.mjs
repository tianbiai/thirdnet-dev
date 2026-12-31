// ============================================================================
// sec-probe.mjs — tool-sec-test 的探测会话：令牌由脚本持有、目标白名单、写闸、限速、审计脱敏
// ============================================================================
// AI 清单探测的一切外发请求经 probe 子命令（sec-orchestrator.mjs）走这里的 Session。规则的单一出处是
// references/target-and-authorization.md 第 6–7 节（账号与凭据文件、写类探测的三道闸），本文件只是执行：
//   凭据   loadCredentials——凭据文件只在读进内存时打开，报错只点名文件与原因类别（解析器的报错会回显
//          文件开头，凭据文件开头是口令就泄漏了）；令牌只存 Session 实例的内存字段，不进输出与审计
//   登录   parseLoginResponse——令牌取自 access_token；Session.login 每个身份只发一次 POST（连续失败会
//          锁号），失败不重试、报错只带状态码不带响应正文
//   三道闸 assertTargetAllowed（origin 白名单）→ guardWrite（模式：非 GET 且非登录的请求要声明只读语义
//          或处于 write 模式；production-readonly 下声明不生效，非 GET 一律拦）→ RateLimiter（限速）→ 才 fetch
//   会话   Session——request 不跟随重定向（manual，3xx 原样返回状态与 location），响应按 maxBodyChars 截断
//          （大响应不整段交给模型）
//   审计   sanitizeEntry——authorization / cookie / set-cookie 头去掉，password 与令牌形态的串替换为 ***；
//          响应体不进审计（响应里可能有业务数据与令牌），外发失败的请求也留一条 status=null 的记录
// 只 import sec-scope.mjs（SecError）与 Node 内置模块；不发真实请求，没有顶层副作用。
// ============================================================================

import fs from 'node:fs'
import { SecError } from './sec-scope.mjs'

/** 管理端登录路径（框架默认）：凭据文件可用 loginPath 覆盖（非框架目标按它的登录端点填） */
export const DEFAULT_LOGIN_PATH = '/api/manager/auth/public-login'

/** 凭据文件只认的账号别名（与 scope.json 的 accounts 同款） */
const ACCOUNT_ALIASES = ['A', 'B', 'low']

// ----------------------------------------------------------------------------
// 审计脱敏
// ----------------------------------------------------------------------------

/** 这三个头整个去掉（值里有凭据） */
const SECRET_HEADER_KEYS = new Set(['authorization', 'cookie', 'set-cookie'])

/** "password":"…" → "password":"***"（键不分大小写） */
const PASSWORD_JSON_RE = /"password"\s*:\s*"(?:[^"\\]|\\.)*"/gi
/** "access_token" / "refresh_token" / 裸 "token":"…" → 键保留、值 "***" */
const TOKEN_JSON_RE = /"((?:(?:access|refresh)_)?token)"\s*:\s*"(?:[^"\\]|\\.)*"/gi
/** access_token=… / refresh_token=…（URL 或表单形态）→ key=*** */
const TOKEN_QUERY_RE = /\b(?:access|refresh)_token=[^&\s"'<>]+/gi
/** Bearer <token> → ***（token 只认 token 形态的字符——\S+ 会把后面的引号逗号一起吞掉） */
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi
/** 三段式 JWT 形态的串（三段各至少 8 个 base64url 字符）→ *** */
const JWT_RE = /\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g

/** 一段文本里的口令与令牌形态的串全部掩码（顺序：JSON 键值在前，免得 JWT 规则先咬掉半个）。probe 子命令的响应体出 stdout 前也过它 */
export function maskText(text) {
  let out = String(text)
  out = out.replace(PASSWORD_JSON_RE, '"password":"***"')
  out = out.replace(TOKEN_JSON_RE, (match, key) => `"${key}":"***"`)
  out = out.replace(TOKEN_QUERY_RE, match => `${match.slice(0, match.indexOf('=') + 1)}***`)
  out = out.replace(BEARER_RE, '***')
  out = out.replace(JWT_RE, '***')
  return out
}

/**
 * 审计条目脱敏（不改输入）：authorization / cookie / set-cookie 三个头整个去掉，其余头的值、path 与 body
 * 里的口令与令牌形态的串替换为 ***。body 不是字符串（对象）先 JSON.stringify 再掩码；undefined / null 原样保留。
 */
export function sanitizeEntry(entry) {
  const source = entry !== null && typeof entry === 'object' ? entry : {}
  const out = { ...source }
  const headers = source.headers !== null && typeof source.headers === 'object' ? source.headers : {}
  const cleanHeaders = {}
  for (const [key, value] of Object.entries(headers)) {
    if (SECRET_HEADER_KEYS.has(String(key).toLowerCase())) continue
    cleanHeaders[key] = typeof value === 'string' ? maskText(value) : value
  }
  out.headers = cleanHeaders
  if (typeof out.path === 'string') out.path = maskText(out.path)
  if (typeof out.body === 'string') out.body = maskText(out.body)
  else if (out.body !== undefined && out.body !== null) out.body = maskText(JSON.stringify(out.body))
  return out
}

// ----------------------------------------------------------------------------
// 三道闸：白名单与模式
// ----------------------------------------------------------------------------

/** URL 的 origin；解析不了或是不透明 origin（data: 等）都是 null——白名单宁可错杀 */
function safeOrigin(value) {
  try {
    const origin = new URL(String(value)).origin
    return origin === 'null' ? null : origin
  } catch {
    return null
  }
}

/**
 * 目标白名单：url 的 origin 必须等于本轮目标（scope.target.url）的 origin，否则 TARGET_NOT_ALLOWED。
 * 解析不了、不透明 origin、没有 scope 都算不匹配（fail closed）——拼接出来的非法 URL 也到不了别的 origin。
 */
export function assertTargetAllowed(url, scope) {
  const targetUrl = scope?.target?.url
  const origin = safeOrigin(url)
  const targetOrigin = safeOrigin(targetUrl)
  if (origin === null || targetOrigin === null || origin !== targetOrigin) {
    throw new SecError('TARGET_NOT_ALLOWED', `请求的 origin 不是本轮目标（${targetUrl ?? '未知'}）的 origin：只打本轮目标，别的地址另起一轮`)
  }
}

/**
 * 路径是不是登录路径（去尾斜杠、忽略查询串与锚点后整段相等）。loginPath 缺省是管理端 public-login；
 * 非框架目标经凭据文件的 loginPath 传入。
 */
export function isLoginPath(path, loginPath = DEFAULT_LOGIN_PATH) {
  const clean = value => {
    let text = String(value ?? '')
    const cuts = [text.indexOf('?'), text.indexOf('#')].filter(at => at >= 0)
    if (cuts.length > 0) text = text.slice(0, Math.min(...cuts))
    while (text.length > 1 && text.endsWith('/')) text = text.slice(0, -1)
    return text
  }
  return clean(path) === clean(loginPath)
}

/**
 * 写闸（三道闸之一，probe 的模式闸）：write 模式与 GET 一律放行；登录路径放行（readonly 会话也要拿令牌）；
 * readonly 模式下带 readOnly 声明（调用方对该请求「只读语义」的承诺——详情 / 导出 / 列表很多是 POST）放行；
 * production-readonly 下声明不生效，非 GET 一律 MODE_INSUFFICIENT（铁律 1「生产 > 回环」：别让脚本闸比规则宽，
 * 登录 POST 也拦——生产探测是匿名的，登录尝试本身就是锁号风险）。
 */
export function guardWrite(scope, method, path, { isLogin = false, readOnly = false } = {}) {
  const mode = scope?.mode
  const upperMethod = String(method ?? '').trim().toUpperCase()
  if (mode === 'write' || upperMethod === 'GET') return
  if (mode === 'production-readonly') {
    throw new SecError('MODE_INSUFFICIENT', `模式不够（production-readonly）：生产只允许只读基线与静态核对，非 GET 一律拦（--read-only 也不放行）：${upperMethod} ${path}`)
  }
  if (isLogin === true || isLoginPath(path)) return
  if (readOnly === true) return
  throw new SecError('MODE_INSUFFICIENT', `模式不够（readonly）：非 GET 且非登录的请求要声明只读语义（--read-only）才放行，或回 target 补「开发库写类」一问升 write：${upperMethod} ${path}`)
}

// ----------------------------------------------------------------------------
// 登录
// ----------------------------------------------------------------------------

/**
 * 登录响应解析：令牌取自 access_token（非空字符串才算），must_change_password 只认布尔，其余都是 null。
 * 非 JSON 的正文解析成全 null——失败与否由调用方按状态码与 accessToken 判断。
 */
export function parseLoginResponse(text) {
  let data = null
  try {
    data = JSON.parse(String(text ?? ''))
  } catch {
    data = null
  }
  const object = data !== null && typeof data === 'object' && !Array.isArray(data) ? data : null
  const accessToken = typeof object?.access_token === 'string' && object.access_token !== '' ? object.access_token : null
  const mustChangePassword = typeof object?.must_change_password === 'boolean' ? object.must_change_password : null
  return { accessToken, mustChangePassword }
}

/**
 * 凭据文件 → { loginPath, accounts: { A|B|low: { userName, password } } }。读不了 / 不是合法 JSON / 不是 JSON
 * 对象 / 缺 accounts 对象 / loginPath 不是以 / 开头的路径 / 某账号缺 userName 或 password（非空字符串）都抛
 * SecError('USAGE')——message 只点名文件路径与原因类别，不带文件内容、不带原始 error.message（Task 6 的教训：
 * 解析器的报错会回显文件开头一段字符）。名单外的别名忽略（target 已在 notes 里提醒过）。
 */
export function loadCredentials(file) {
  let text
  try {
    text = fs.readFileSync(String(file), 'utf8')
  } catch {
    throw new SecError('USAGE', `凭据文件读不了（${file}）`)
  }
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new SecError('USAGE', `凭据文件不是合法 JSON（${file}）`)
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new SecError('USAGE', `凭据文件不是 JSON 对象（${file}）`)
  }
  if (data.accounts === null || typeof data.accounts !== 'object' || Array.isArray(data.accounts)) {
    throw new SecError('USAGE', `凭据文件缺 accounts 对象（${file}）`)
  }
  if (data.loginPath !== undefined && (typeof data.loginPath !== 'string' || !data.loginPath.startsWith('/'))) {
    throw new SecError('USAGE', `凭据文件的 loginPath 必须是以 / 开头的路径（${file}）`)
  }
  const accounts = {}
  for (const alias of ACCOUNT_ALIASES) {
    const entry = data.accounts[alias]
    if (entry === undefined) continue
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)
      || typeof entry.userName !== 'string' || entry.userName === ''
      || typeof entry.password !== 'string' || entry.password === '') {
      throw new SecError('USAGE', `凭据文件里账号 ${alias} 缺 userName 或 password（非空字符串）（${file}）`)
    }
    accounts[alias] = { userName: entry.userName, password: entry.password }
  }
  return { loginPath: data.loginPath ?? DEFAULT_LOGIN_PATH, accounts }
}

// ----------------------------------------------------------------------------
// 限速
// ----------------------------------------------------------------------------

/**
 * 固定间隔放行：perSecond 换算成间隔，wait() 把「下一次可发时刻」单调前推——并发的调用各自等到自己的
 * 时刻，不排队存请求（不爆内存）。perSecond 非正数当场 TypeError（调用方笔误别留到运行时才炸）。
 */
export class RateLimiter {
  #intervalMs
  #nextAt = 0

  constructor({ perSecond = 5 } = {}) {
    const per = Number(perSecond)
    if (!Number.isFinite(per) || per <= 0) throw new TypeError(`perSecond 必须是正数：${String(perSecond)}`)
    this.#intervalMs = 1000 / per
  }

  async wait() {
    const now = Date.now()
    const at = this.#nextAt > now ? this.#nextAt : now
    this.#nextAt = at + this.#intervalMs
    if (at > now) await new Promise(resolve => setTimeout(resolve, at - now))
  }
}

// ----------------------------------------------------------------------------
// 会话
// ----------------------------------------------------------------------------

/** 响应头 → 小写键的对象（set-cookie 不带）；fetch 的 Headers 与普通对象都认 */
function collectResponseHeaders(headers) {
  const out = {}
  const pairs = typeof headers?.entries === 'function'
    ? Array.from(headers.entries())
    : headers !== null && typeof headers === 'object' ? Object.entries(headers) : []
  for (const [key, value] of pairs) {
    const lower = String(key).toLowerCase()
    if (lower === 'set-cookie') continue
    out[lower] = value
  }
  return out
}

/**
 * 探测会话：令牌只存实例内存字段（#tokens），AI 经 --as 指定身份、永远摸不到令牌本身。
 * 每条外发请求的顺序是 assertTargetAllowed → guardWrite → limiter.wait → fetch；审计经 #record 走
 * sanitizeEntry（login 与 request 共用，外发失败的请求也留一条 status=null 的记录）——audit 只收数组或带
 * push 的落盘对象，形状不对在构造期就 TypeError（审计是硬要求，不许静默跳过）。
 * fetchImpl 可注入（测试与编排器都注入，不发真实请求）；redirect 缺省 'manual'——不跟随重定向
 * （可能带去远端），3xx 原样返回状态、location 头留给调用方。
 */
export class Session {
  #baseUrl
  #scope
  #fetchImpl
  #timeoutMs
  #limiter
  #audit
  #loginPath
  #tokens = new Map()

  constructor({ baseUrl, scope, fetchImpl = fetch, timeoutMs = 8000, perSecond = 5, audit = null, loginPath = DEFAULT_LOGIN_PATH } = {}) {
    const base = String(baseUrl ?? '')
    if (base === '') throw new TypeError('baseUrl 不能为空')
    this.#baseUrl = base.endsWith('/') ? base.slice(0, -1) : base
    this.#scope = scope ?? {}
    if (fetchImpl !== undefined && typeof fetchImpl !== 'function') throw new TypeError('fetchImpl 必须是函数')
    this.#fetchImpl = fetchImpl === undefined ? fetch : fetchImpl
    const ms = Number(timeoutMs)
    if (!Number.isFinite(ms) || ms <= 0) throw new TypeError(`timeoutMs 必须是正数：${String(timeoutMs)}`)
    this.#timeoutMs = ms
    this.#limiter = new RateLimiter({ perSecond })
    if (audit !== null && audit !== undefined && (typeof audit !== 'object' || typeof audit.push !== 'function')) {
      throw new TypeError('audit 必须是数组或带 push 方法的对象（审计条目经它落盘）')
    }
    this.#audit = audit ?? null
    this.#loginPath = typeof loginPath === 'string' && loginPath !== '' ? loginPath : DEFAULT_LOGIN_PATH
  }

  /** 该身份是否已登录（令牌在不在内存里） */
  has(alias) {
    return this.#tokens.has(String(alias))
  }

  /**
   * 已登录身份的令牌字符串（没登录 / 别的身份回 null）。只在进程内交给基线发送方拼 Authorization / 篡改载荷、
   * 计划 03 的 writeReplacerFile / writeNucleiHeader 写头文件用——不进任何输出、审计、落盘文件
   * （头文件本身由 cleanup 收走）；别把它打进 stdout、findings、coverage 或审计日志。
   */
  tokenOf(alias) {
    const token = this.#tokens.get(String(alias))
    return typeof token === 'string' && token !== '' ? token : null
  }

  /**
   * 登录一个身份：POST 登录路径 + JSON { user_name, password }，令牌取自 access_token。
   * 只发一次（连续失败会锁号）：非 2xx 或没有 access_token 就抛 SecError('USAGE')，message 只带状态码、
   * 不带响应正文。成功把令牌记进内存，返回 { mustChangePassword }——令牌本身不出去。
   * per-call 的 loginPath 只在与会话 loginPath 一致时按登录放行；不一致（标了别的路径）按普通请求处理——
   * readonly 下照常要只读语义声明，别让任意 loginPath 变成免声明 POST 的口子。
   */
  async login(alias, { userName, password, loginPath } = {}) {
    const sent = await this.#send({
      method: 'POST',
      path: typeof loginPath === 'string' && loginPath !== '' ? loginPath : this.#loginPath,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user_name: userName, password }),
      as: String(alias),
    })
    const parsed = parseLoginResponse(sent.text)
    if (!(sent.status >= 200 && sent.status < 300) || parsed.accessToken === null) {
      throw new SecError('USAGE', `登录失败（HTTP ${sent.status}）：不重试，连续失败会锁号`)
    }
    this.#tokens.set(String(alias), parsed.accessToken)
    return { mustChangePassword: parsed.mustChangePassword }
  }

  /**
   * 发一条探测请求，返回 { status, headers, body, truncated, durationMs, fullBody }：headers 是小写键的对象
   * （set-cookie 不带），body 按 maxBodyChars 截断并标 truncated；fullBody 是截断前的完整正文，供编排器取
   * created.json 的对象 ID 用——调用方不得把它带进输出。as 给了而该身份没登录先抛 USAGE（编排器在 --as 时
   * 会先 login）；readOnly 原样透传给 guardWrite（只读语义的声明）。
   */
  async request({ method, path, headers = {}, body, as = null, maxBodyChars = 4000, readOnly = false, redirect = 'manual' } = {}) {
    const chars = Number(maxBodyChars)
    if (!Number.isInteger(chars) || chars < 0) throw new SecError('USAGE', `maxBodyChars 必须是非负整数：${String(maxBodyChars)}`)
    const sent = await this.#send({
      method: String(method ?? 'GET'),
      path: String(path ?? ''),
      headers,
      body,
      as: as === null || as === undefined ? null : String(as),
      readOnly: readOnly === true,
      redirect,
    })
    return {
      status: sent.status,
      headers: sent.responseHeaders,
      body: sent.text.slice(0, chars),
      truncated: sent.text.length > chars,
      durationMs: sent.durationMs,
      fullBody: sent.text,
    }
  }

  /**
   * login 与 request 共用的发送管线。登录豁免（readonly 下 POST 拿令牌）只认本会话的登录路径——按路径算，
   * 不按调用方的声明算：per-call loginPath 覆盖或把非登录路径标成登录，都按普通请求处理（readonly 照常要
   * 声明、未登录检查照常过），「函数层传任意 loginPath = readonly 下免声明 POST 任意路径」的面彻底关掉；
   * production-readonly 的分支顺序本就拦住非 GET。
   */
  async #send({ method, path, headers = {}, body, as = null, readOnly = false, redirect = 'manual' }) {
    const url = `${this.#baseUrl}${path}`
    assertTargetAllowed(url, this.#scope)
    const isLogin = isLoginPath(path, this.#loginPath)
    guardWrite(this.#scope, method, path, { isLogin, readOnly })
    if (as !== null && !isLogin && !this.has(as)) {
      throw new SecError('USAGE', `身份 ${as} 还没有登录：先 login（编排器在 --as 时会先登录再发请求）`)
    }
    const requestHeaders = as !== null && this.has(as)
      ? { ...headers, authorization: `Bearer ${this.#tokens.get(as)}` }
      : { ...headers }
    await this.#limiter.wait()
    const startedAt = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs)
    let status = null
    let responseHeaders = {}
    let text = ''
    let durationMs = 0
    try {
      const response = await this.#fetchImpl(url, { method, headers: requestHeaders, body, redirect, signal: controller.signal })
      status = response.status
      responseHeaders = collectResponseHeaders(response.headers)
      text = String(await response.text())
    } finally {
      durationMs = Date.now() - startedAt
      clearTimeout(timer)
      // 每条外发请求（含登录、含失败的）都留一条脱敏记录；审计写失败会覆盖请求结果——审计是硬要求，宁可退 2
      this.#record({ method, path, as, readOnly, status, durationMs, headers: requestHeaders, body })
    }
    return { status, responseHeaders, text, durationMs }
  }

  /** 审计经 sanitizeEntry 交给 audit（构造期已校验形状；外发失败的请求也在这里留痕） */
  #record(entry) {
    if (this.#audit === null) return
    this.#audit.push(sanitizeEntry({ at: new Date().toISOString(), ...entry }))
  }
}
