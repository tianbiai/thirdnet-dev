// ============================================================================
// sec-target.mjs — tool-sec-test 的目标发现与回环判定、工具探测（判定是纯函数：副作用一律注入）
// ============================================================================
// 编排器的 detect / target 从项目配置里推候选地址、判目标是回环直连还是经转发器 / 代理 / 远端、读库名判是不是测试库，
// 判定都在这里；规则见 references/target-and-authorization.md，本文件只是执行：
//   回环判定   isLoopbackHost / isLoopbackUrl / classifyTarget——确认不了直连就按非回环
//   配置解析   parseLaunchSettingsUrls / parseViteConfig / parseDotEnv / resolveViteProxyTarget /
//              isolatedRuntimeOf——e2e 隔离环境运行时配置里只认后端端口与库名两个键
//   候选       candidateTargets——按 orchestrator → launchSettings → vite → targetJson 排
//   探活       probeHttp——只发一个 GET、到时放弃、不跟随重定向
//   测试库     isTestDatabaseName / extractDatabaseNames / readDatabaseNamesFromSettings——只取 Database= 后面的库名
//   项目形态   detectProject——Admin 解决方案根、后端工程目录、appsettings*.json 的文本
//   工具探测   detectTools / nucleiTemplatesDir / ZAP_IMAGE——扫描器要用的工具装没装（capture 与 fs 都可注入）
// 监听进程名由调用方用 sec-process 的 listListeningPorts 查好经 listenerProcess 传进来；除工具探测（经注入的
// capture 起版本命令、经注入的 fs 读 nuclei 配置）外，本模块不碰文件、网络、子进程。
// ============================================================================

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { capture, isForwarderProcess } from './sec-process.mjs'

/** URL 规范化之后的 127. 段地址：一定是四段十进制（WHATWG 把 127.1 这类缩写都展开成 a.b.c.d） */
const LOOPBACK_IPV4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/
/** 候选的 proxyTarget 用它表示「有代理规则（或写了 proxy）而目标解不出」：不是 null（classifyTarget 才会去看它），又不是回环地址 */
const UNKNOWN_PROXY_TARGET = 'unknown'
/** 算测试库的库名：thirdnet_e2e 或 thirdnet_e2e_ 开头；或 test / tests / e2e 是独立一段（前后是下划线、连字符、数字或串的首尾） */
const TEST_DATABASE_NAME = [/^thirdnet_e2e(_|$)/i, /(^|[_-])(e2e|tests?)([_-]|\d|$)/i]
/** appsettings*.json 里记连接串的两个键的值 */
const CONNECTION_STRING_KEY = /"(DefaultConnectionString|ConnectionString)"\s*:\s*"([^"]*)"/g
/** 连接串里的 Database=（不分大小写，等号两边可有空白） */
const DATABASE_PART = /(?:^|;)\s*Database\s*=\s*([^;]*)/i
/** 连接串的值是模板里的占位描述：带全角括号的说明文字，或库名写着 xxx */
const PLACEHOLDER = /（|xxx/i
/** 库名里出现这些就不是库名而是环境变量引用（${X}、%X%、{X}） */
const ENV_REFERENCE = /[$%{}]/
/** Admin 解决方案根：<项目根>/backend/<名>.Admin */
const SOLUTION_SUFFIX = /\.admin$/i
/** 找后端工程目录时不进的目录（编译产物、测试底座、依赖）；隐藏目录另按名字以点开头跳过 */
const SKIP_DIRS = new Set(['bin', 'obj', 'e2e', 'node_modules', 'testing'])
/** 从解决方案根往下找后端工程目录的层数 */
const SEARCH_DEPTH = 3

// ----------------------------------------------------------------------------
// 回环判定
// ----------------------------------------------------------------------------

/** 主机名去尾点、去方括号、转小写 */
function bareHost(host) {
  return String(host).trim().toLowerCase().replace(/\.$/, '').replace(/^\[(.*)\]$/, '$1')
}

/**
 * 主机名是不是回环：localhost（带尾点也算）、0.0.0.0、::1，或 127. 段的地址——127.1、0x7f.1 这类缩写先按 URL 规则
 * 规范化再判（与 fetch 解析主机名的规则一致，规范化后合法 IPv4 一定是四段）。
 * 以 127. 开头的域名（127.example.com）、localhost 的子域、IPv6 的 :: 都不算：确认不了是本机就按非回环。
 * 不是字符串、解析不了的都返回 false。
 */
export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false
  const name = bareHost(host)
  // 裸写的 IPv6 字面量要括起来才能当 URL 的主机
  const literal = name.indexOf(':') !== name.lastIndexOf(':') ? `[${name}]` : name
  let normalized
  try {
    normalized = bareHost(new URL(`http://${literal}`).hostname)
  } catch {
    return false
  }
  return normalized === 'localhost' || normalized === '0.0.0.0' || normalized === '::1' || LOOPBACK_IPV4.test(normalized)
}

/** 地址的主机名是不是回环（同 isLoopbackHost）；地址解析不了返回 false */
export function isLoopbackUrl(url) {
  if (typeof url !== 'string') return false
  let hostname
  try {
    hostname = new URL(url).hostname
  } catch {
    return false
  }
  return isLoopbackHost(hostname)
}

// ----------------------------------------------------------------------------
// 目标分类
// ----------------------------------------------------------------------------

/**
 * 目标是回环直连（tier: 'local'）还是按非回环走（tier: 'remote'）。三个条件全部成立才算 local：
 *   1. 地址是回环（loopback）；
 *   2. 监听该端口的进程已知、且不是转发器（listenerProcess 是监听进程的映像名称，如 Demo.ApiService.exe）——
 *      listenerProcess 为 null（没查、端口不在监听清单里、取不到进程名）或空串时确认不了不是转发器，按 remote；
 *      此时 viaForwarder 仍是 false，它只陈述「确认是转发器」这一事实；
 *   3. 没有代理（proxyTarget 为 null），或代理目标也是回环——代理目标不是回环地址、或根本不是地址
 *      （candidateTargets 给的 'unknown'）都算 viaRemoteProxy。
 * 非回环地址不管后面几项怎么配都是 remote。
 * @param {{ url: string, proxyTarget?: string|null, listenerProcess?: string|null }} target
 * @returns {{ loopback: boolean, viaForwarder: boolean, viaRemoteProxy: boolean, tier: 'local'|'remote' }}
 */
export function classifyTarget({ url, proxyTarget = null, listenerProcess = null } = {}) {
  const loopback = isLoopbackUrl(url)
  const listenerKnown = typeof listenerProcess === 'string' && listenerProcess.trim() !== ''
  const viaForwarder = listenerKnown && isForwarderProcess(listenerProcess)
  const viaRemoteProxy = proxyTarget != null && !isLoopbackUrl(proxyTarget)
  const tier = loopback && listenerKnown && !viaForwarder && !viaRemoteProxy ? 'local' : 'remote'
  return { loopback, viaForwarder, viaRemoteProxy, tier }
}

// ----------------------------------------------------------------------------
// 配置解析
// ----------------------------------------------------------------------------

/**
 * launchSettings.json 的文本 → 各 profile 的 applicationUrl（分号分隔的拆开、去空白）。
 * 按 JSON 读：带注释、不是 JSON、没有 profiles 都是空数组，不抛错。
 */
export function parseLaunchSettingsUrls(text) {
  let data
  try {
    data = JSON.parse(String(text ?? ''))
  } catch {
    return []
  }
  const urls = []
  for (const profile of Object.values(data?.profiles ?? {})) {
    const value = profile?.applicationUrl
    if (typeof value !== 'string') continue
    for (const part of value.split(';')) {
      const url = part.trim()
      if (url) urls.push(url)
    }
  }
  return urls
}

/** 去掉 JS / TS 的行注释与块注释；引号（' " `）里的内容原样保留 */
function stripComments(text) {
  let out = ''
  let quote = null
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quote) {
      out += char
      if (char === '\\') out += text[++i] ?? ''
      else if (char === quote) quote = null
    } else if (char === '\'' || char === '"' || char === '`') {
      quote = char
      out += char
    } else if (char === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 1
      out += ' '
    } else {
      out += char
    }
  }
  return out
}

/** start 刚过了一个 {：返回与它配对的 } 的下标。引号里的花括号不算；不配对返回文本长度 */
function matchBrace(text, start) {
  let depth = 1
  let quote = null
  for (let i = start; i < text.length; i++) {
    const char = text[i]
    if (quote) {
      if (char === '\\') i++
      else if (char === quote) quote = null
    } else if (char === '\'' || char === '"' || char === '`') {
      quote = char
    } else if (char === '{') {
      depth++
    } else if (char === '}' && --depth === 0) {
      return i
    }
  }
  return text.length
}

/** `key: {`（operators 也可给 '='）开头的对象块：块内容在 text 里的 [起, 止) 下标（不含首尾花括号）；没有返回 null */
function objectBlock(text, key, operators = ':') {
  const open = new RegExp(`\\b${key}\\s*[${operators}]\\s*\\{`).exec(text)
  if (!open) return null
  const start = open.index + open[0].length
  return [start, matchBrace(text, start)]
}

/** 一条代理规则：context 是键；target 是 target: 后面的字面默认值（只认 http(s) 地址——http-proxy 的 target 只能是它），targetFromEnv 是环境变量名（['X'] 括号写的取括号里的；env.X、process.env.X、import.meta.env.X 点号链取最后一段） */
function parseProxyEntry(context, body) {
  const hit = /\btarget\s*:\s*([^\n,}]*)/.exec(body)
  if (!hit) return { context, target: null, targetFromEnv: null }
  const literal = /(['"])(https?:\/\/[^'"]+)\1/i.exec(hit[1])
  // 环境变量名：先认 ['X'] / ["X"] 括号成员访问，没有再去掉字符串字面量后取点号路径的最后一段——
  // 去掉字面量，免得把 'http://api.example.com' 里的域名当成变量名
  const bracket = /\[\s*(['"])([A-Za-z_][\w$]*)\1\s*\]/.exec(hit[1])
  const dotted = bracket ? null : /(?:[\w$]+\.)+([A-Za-z_][\w$]*)/.exec(hit[1].replace(/(['"]).*?\1/g, ''))
  return { context, target: literal ? literal[2] : null, targetFromEnv: bracket ? bracket[2] : dotted ? dotted[1] : null }
}

/**
 * Vite 配置的文本 → server.port 与代理规则。按文本读（配置是 TS，没法当 JSON 解析）：
 *   port    只认 server: { … } 块里字面量的数字；端口不是字面量、超出 1–65535、没有 server 块都是 null
 *   proxies proxy: { … } 块里每条「'键': { … }」一条；target 读不出（不是字面量也不是 env.X 这类写法）时
 *           target 与 targetFromEnv 都是 null，但条目照列——有规则而目标解不出，候选要按「未知」处理。
 *           proxy 键写了却一条规则都解不出（proxy 是函数、{ ...展开 }）时 proxies 为空数组，
 *           candidateTargets 把它也当「未知」的代理目标
 * 注释先去掉再读；条目体里有函数、嵌套对象都不影响。读不出就是 { port: null, proxies: [] }，不抛错。
 * @returns {{ port: number|null, proxies: Array<{ context: string, target: string|null, targetFromEnv: string|null }> }}
 */
export function parseViteConfig(text) {
  return parseViteSource(stripComments(String(text ?? '')))
}

/** parseViteConfig 的主体（入参是已去注释的源码）；candidateTargets 也要在去注释的文本上找 proxy 键，拆开免得去两次注释 */
function parseViteSource(source) {
  const server = objectBlock(source, 'server')
  if (!server) return { port: null, proxies: [] }
  const block = source.slice(server[0], server[1])
  const port = /\bport\s*:\s*(\d+)\b/.exec(block)
  const number = port ? Number(port[1]) : NaN
  const proxyOpen = /\bproxy\s*[:=]\s*\{/.exec(block)
  const proxies = []
  if (proxyOpen) {
    const bodyStart = server[0] + proxyOpen.index + proxyOpen[0].length
    const bodyEnd = matchBrace(source, bodyStart)
    const entry = /(['"])([^'"\n]+)\1\s*:\s*\{/g
    entry.lastIndex = bodyStart
    for (let hit; (hit = entry.exec(source)) && hit.index < bodyEnd;) {
      const valueStart = hit.index + hit[0].length
      const valueEnd = matchBrace(source, valueStart)
      proxies.push(parseProxyEntry(hit[2], source.slice(valueStart, valueEnd)))
      // 跳过整条规则，条目体里的带引号的键不当成规则
      entry.lastIndex = valueEnd + 1
    }
  }
  return { port: number >= 1 && number <= 65535 ? number : null, proxies }
}

/**
 * .env 文本 → { 键: 值 }：忽略注释与空行，第一个等号分开键值，去掉成对的单双引号；空值保留为空串。
 */
export function parseDotEnv(text) {
  const values = {}
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const equals = line.indexOf('=')
    if (equals <= 0) continue
    const key = line.slice(0, equals).trim()
    if (!key) continue
    let value = line.slice(equals + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith('\'') && value.endsWith('\''))) value = value.slice(1, -1)
    values[key] = value
  }
  return values
}

/**
 * 一条代理规则实际打到哪：targetFromEnv 在 env 里有非空白值就用它（env.X || '默认值' 的语义——环境变量优先），
 * 否则用字面默认值 target；两者都没有返回 null。
 * @param {{ target: string|null, targetFromEnv: string|null }} proxy
 * @param {Record<string, string>} env
 */
export function resolveViteProxyTarget(proxy, env = {}) {
  const fromEnv = typeof proxy?.targetFromEnv === 'string' ? env?.[proxy.targetFromEnv] : undefined
  if (typeof fromEnv === 'string' && fromEnv.trim()) return fromEnv.trim()
  return typeof proxy?.target === 'string' && proxy.target ? proxy.target : null
}

// ----------------------------------------------------------------------------
// 候选目标
// ----------------------------------------------------------------------------

/** 端口 → 本机 dev server 的地址（写 localhost：与 Vite、Kestrel 自己监听的名字一致，IPv4 / IPv6 都能连上）；端口不合法返回 null */
function portUrl(port) {
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? `http://localhost:${port}` : null
}

/** 多份 .env（文本或已解析的对象）按先后合并，后面的覆盖前面的——调用方把进程环境变量放最后（Vite 的 loadEnv 也是它优先） */
function mergeEnv(dotenvs) {
  const env = {}
  for (const item of Array.isArray(dotenvs) ? dotenvs : []) {
    Object.assign(env, typeof item === 'string' ? parseDotEnv(item) : item ?? {})
  }
  return env
}

/** e2e 隔离环境运行时配置里只认的两个键：文件里其余的键（含 E2E_PG_PASSWORD 这类口令）一概不读 */
const E2E_RUNTIME_PORT_KEY = 'E2E_BACKEND_PORT'
const E2E_RUNTIME_DB_KEY = 'E2E_PG_DB'

/**
 * e2e 隔离环境的运行时配置（.env 文本的数组，后面的覆盖前面的——编排器的 e2e.isolated.env 在前、
 * e2e.local.env 覆盖它）→ { backendPort, database }：
 *   backendPort  E2E_BACKEND_PORT 的值，1–65535 的整数，否则 null
 *   database     E2E_PG_DB 的值，非空字符串，否则 null
 * 只取这两个键——文件里其余的键（含数据库口令）一概不读、不进返回值、也不进任何报错；两个键都取不到 → null。
 * @param {string[]} envTexts
 * @returns {{ backendPort: number|null, database: string|null }|null}
 */
export function isolatedRuntimeOf(envTexts) {
  const env = mergeEnv(envTexts)
  const portText = String(env[E2E_RUNTIME_PORT_KEY] ?? '').trim()
  const port = /^\d+$/.test(portText) ? Number(portText) : NaN
  const dbText = String(env[E2E_RUNTIME_DB_KEY] ?? '').trim()
  const backendPort = port >= 1 && port <= 65535 ? port : null
  const database = dbText !== '' ? dbText : null
  return backendPort === null && database === null ? null : { backendPort, database }
}

/**
 * Vite 候选的 proxyTarget（proxies 非空）：解出的目标里有一条非回环就取它；解出的全是回环、且每条规则都解出来了，
 * 才取第一条（确认回环）。只要有一条规则解不出（全部或部分），解不出的那些就可能打到远端——与监听进程取不到名
 * 同一原则：确认不了就按非回环，返回 UNKNOWN_PROXY_TARGET。
 */
function viteProxyTarget(proxies, env) {
  if (proxies.length === 0) return null
  const resolved = proxies.map(proxy => resolveViteProxyTarget(proxy, env)).filter(target => target !== null)
  const remote = resolved.find(target => !isLoopbackUrl(target))
  if (remote !== undefined) return remote
  return resolved.length === proxies.length ? resolved[0] : UNKNOWN_PROXY_TARGET
}

/** e2e/target.json（文本或已解析的对象）里所有 http(s) 地址，深度优先、按键的顺序 */
function targetJsonUrls(targetJson) {
  let data = targetJson
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data)
    } catch {
      return []
    }
  }
  const urls = []
  const walk = value => {
    if (typeof value === 'string') {
      if (/^https?:\/\/\S+$/i.test(value.trim())) urls.push(value.trim())
    } else if (value !== null && typeof value === 'object') {
      for (const item of Array.isArray(value) ? value : Object.values(value)) walk(item)
    }
  }
  walk(data)
  return urls
}

/**
 * 目标候选，按来源排：orchestrator → launchSettings → vite → targetJson（--url 由调用方自己处理，不在这里）。
 * 输入都是文件的文本（没有就给 null）；每个候选 { url, source, frontend, proxyTarget }。
 *   orchestratorPorts  底座编排器 detect 输出的 env.ports：Array<{ name, port, url?, frontend? }>——有 url 用 url，
 *                      没有 url 用 port 拼本机地址；frontend 只有条目自己标了 true 才是 true；不带代理信息
 *   launchSettings     launchSettings.json 的文本 → 后端地址
 *   vite               vite.config 的文本 → dev server 的地址（frontend: true）；proxyTarget 按规则与 dotenvs 解出
 *   dotenvs            .env 文件的文本（或对象），后面的优先；调用方把进程环境变量放最后
 *   targetJson         e2e/target.json 的文本或对象 → 里面所有 http(s) 地址（不带代理信息，frontend 为 false）
 * 「候选里有后端地址就优先选后端」由调用方按 frontend 决定探活顺序。
 * @returns {Array<{ url: string, source: 'orchestrator'|'launchSettings'|'vite'|'targetJson', frontend: boolean, proxyTarget: string|null }>}
 */
export function candidateTargets({ launchSettings = null, vite = null, dotenvs = [], targetJson = null, orchestratorPorts = [] } = {}) {
  const candidates = []
  for (const entry of Array.isArray(orchestratorPorts) ? orchestratorPorts : []) {
    const url = typeof entry?.url === 'string' && entry.url.trim() ? entry.url.trim() : portUrl(entry?.port)
    if (url) candidates.push({ url, source: 'orchestrator', frontend: entry.frontend === true, proxyTarget: null })
  }
  for (const url of parseLaunchSettingsUrls(launchSettings)) candidates.push({ url, source: 'launchSettings', frontend: false, proxyTarget: null })
  const viteSource = stripComments(String(vite ?? ''))
  const config = parseViteSource(viteSource)
  if (config.port !== null) {
    // 有规则按规则解（有一条解不出就按未知）；没解出规则但写了 proxy（函数、展开）同样是未知；没有 proxy 键才当没有代理
    const proxyTarget = config.proxies.length > 0
      ? viteProxyTarget(config.proxies, mergeEnv(dotenvs))
      : /\bproxy\s*[:=]/.test(viteSource) ? UNKNOWN_PROXY_TARGET : null
    candidates.push({ url: portUrl(config.port), source: 'vite', frontend: true, proxyTarget })
  }
  for (const url of targetJsonUrls(targetJson)) candidates.push({ url, source: 'targetJson', frontend: false, proxyTarget: null })
  return candidates
}

// ----------------------------------------------------------------------------
// 探活
// ----------------------------------------------------------------------------

/** 响应头 → { 小写键: 值 }；Headers / Map 走 entries()，普通对象直接取。set-cookie 不带：会话 / 防伪令牌不进任何输出 */
function responseHeaders(raw) {
  const entries = typeof raw?.entries === 'function' ? [...raw.entries()] : Object.entries(raw ?? {})
  const headers = {}
  for (const [name, value] of entries) {
    if (name.toLowerCase() !== 'set-cookie') headers[name.toLowerCase()] = String(value)
  }
  return headers
}

/** 探活不读响应体：把它取消掉，连接马上还给连接池；取消失败不影响结果 */
async function discardBody(response) {
  try {
    await response?.body?.cancel?.()
  } catch {}
}

/**
 * 探活：只发一个 GET（不带任何载荷）、到时放弃、不跟随重定向（重定向可能是去远端）。拿到了响应就算活着
 * （ok 为 true，status 是状态码——3xx / 4xx / 5xx 也说明端口上有服务）；请求失败、超时都是
 * { ok: false, status: null, server: null, contentType: null, headers: {} }，不抛错。
 * server、contentType 取自响应头（没有为 null）；headers 是全部响应头的小写键值（不含 set-cookie）。
 * fetchImpl 默认是全局 fetch；timeoutMs 到了就中止请求并返回失败——fetchImpl 不认中止信号时也会按时返回。
 * @returns {Promise<{ ok: boolean, status: number|null, server: string|null, contentType: string|null, headers: Record<string, string> }>}
 */
export async function probeHttp(url, { fetchImpl = fetch, timeoutMs = 3000 } = {}) {
  const controller = new AbortController()
  let timer
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error(`探活超时（${timeoutMs}ms）`))
    }, timeoutMs)
  })
  const failed = { ok: false, status: null, server: null, contentType: null, headers: {} }
  try {
    const response = await Promise.race([fetchImpl(url, { method: 'GET', redirect: 'manual', signal: controller.signal }), expired])
    // 没拿到带状态码的响应（fetchImpl 返回了别的东西）按失败算，ok 不乱报
    if (!Number.isInteger(response?.status)) return failed
    const headers = responseHeaders(response.headers)
    await discardBody(response)
    return { ok: true, status: response.status, server: headers.server ?? null, contentType: headers['content-type'] ?? null, headers }
  } catch {
    return failed
  } finally {
    clearTimeout(timer)
  }
}

// ----------------------------------------------------------------------------
// 测试库判定
// ----------------------------------------------------------------------------

/** 库名是不是测试库：thirdnet_e2e 或 thirdnet_e2e_ 开头；或库名里有独立的 test / tests / e2e 段。contest、latest 这类只含子串的不算 */
export function isTestDatabaseName(name) {
  return typeof name === 'string' && TEST_DATABASE_NAME.some(pattern => pattern.test(name))
}

/** 一条连接串里的库名：占位描述、来自环境变量引用的都算读不到（names 为空、placeholder 为真） */
function databaseNamesOf(connectionString) {
  if (typeof connectionString !== 'string') return { names: [], placeholder: false }
  if (PLACEHOLDER.test(connectionString)) return { names: [], placeholder: true }
  const hit = DATABASE_PART.exec(connectionString)
  const name = hit ? hit[1].trim() : ''
  if (!name) return { names: [], placeholder: false }
  return ENV_REFERENCE.test(name) ? { names: [], placeholder: true } : { names: [name], placeholder: false }
}

/**
 * 连接串 → 库名（只取 Database= 后面的那一段；不分大小写、只认第一个）。
 * 没有的、值是模板里的占位描述（带全角括号的说明文字、库名写着 xxx）、库名是环境变量引用的都返回空数组。
 * 连接串里的主机、账号、密码不进返回值。
 * @returns {string[]}
 */
export function extractDatabaseNames(connectionString) {
  return databaseNamesOf(connectionString).names
}

/**
 * appsettings*.json 的文本们 → 库名是否读得到。按文本用正则取 "ConnectionString" / "DefaultConnectionString" 的值
 * （这些文件常带注释，不当 JSON 解析），只取每个值里的 Database=；多个文件、多个键的库名按出现顺序去重收在一起。
 *   known       读到至少一个库名
 *   placeholder 没读到库名，且配置里的连接串是占位描述或环境变量引用；值是空的（连接串来自环境变量）时为 false
 * @param {string[]} texts
 * @returns {{ known: boolean, names: string[], placeholder: boolean }}
 */
export function readDatabaseNamesFromSettings(texts) {
  const names = []
  let placeholder = false
  for (const text of Array.isArray(texts) ? texts : []) {
    for (const match of String(text ?? '').matchAll(CONNECTION_STRING_KEY)) {
      const found = databaseNamesOf(match[2])
      placeholder = placeholder || found.placeholder
      for (const name of found.names) {
        if (!names.includes(name)) names.push(name)
      }
    }
  }
  return { known: names.length > 0, names, placeholder: names.length === 0 && placeholder }
}

// ----------------------------------------------------------------------------
// 项目形态
// ----------------------------------------------------------------------------

/** 目录下的名字（排好序）；目录不存在、不是目录、读不了都是空数组 */
function listDir(dir, readdirSync) {
  try {
    return readdirSync(dir).map(String).sort()
  } catch {
    return []
  }
}

/** Admin 解决方案根：<项目根>/backend/ 下名字以 .Admin 结尾的目录（多个取排序后的第一个）；没有返回 null */
function findAdminSolutionRoot(root, readdirSync) {
  const backend = path.join(root, 'backend')
  const hit = listDir(backend, readdirSync).find(name => SOLUTION_SUFFIX.test(name))
  return hit === undefined ? null : path.join(backend, hit)
}

/**
 * 解决方案根下的后端工程目录：名字以 .APIService 结尾的目录、或里面有 *.APIService.csproj / appsettings.json 的目录，
 * 按层找（同层按名字排），最多 SEARCH_DEPTH 层；bin、obj、e2e、node_modules、testing 与隐藏目录不进。找不到返回 null。
 */
function findBackendDir(solutionRoot, readdirSync) {
  let level = [solutionRoot]
  for (let depth = 0; depth < SEARCH_DEPTH && level.length > 0; depth++) {
    const next = []
    for (const dir of level) {
      const entries = listDir(dir, readdirSync)
      if (entries.includes('appsettings.json') || entries.some(name => /\.apiservice\.csproj$/i.test(name))) return dir
      for (const name of entries) {
        if (SKIP_DIRS.has(name) || name.startsWith('.')) continue
        const child = path.join(dir, name)
        if (/\.apiservice$/i.test(name)) return child
        next.push(child)
      }
    }
    level = next
  }
  return null
}

/** 后端工程目录下的 appsettings*.json 文本（按文件名排序）；读不了的文件跳过 */
function readSettings(dir, readdirSync, readFileSync) {
  const texts = []
  for (const name of listDir(dir, readdirSync)) {
    if (!/^appsettings.*\.json$/i.test(name)) continue
    try {
      texts.push(String(readFileSync(path.join(dir, name), 'utf8')))
    } catch {}
  }
  return texts
}

/**
 * 项目形态与后端位置（只读）：
 *   adminSolutionRoot  <项目根>/backend/<名>.Admin/——有 e2e/ 时 shape 为 'e2e'
 *   shape              'e2e' | 'testing'（<项目根>/testing/ 存在）| 'none'
 *   backendDir         解决方案根下的后端工程目录（Properties/launchSettings.json、appsettings*.json、*.csproj 所在）；找不到为 null
 *   settingsTexts      backendDir 下 appsettings*.json 的文本
 * 文件系统的三个同步函数都可注入（默认 fs）；目录不存在、读不了都当没有，不抛错。projectRoot 不是字符串时全空。
 * @returns {{ backendDir: string|null, adminSolutionRoot: string|null, shape: 'e2e'|'testing'|'none', settingsTexts: string[] }}
 */
export function detectProject(projectRoot, { existsSync = fs.existsSync, readdirSync = fs.readdirSync, readFileSync = fs.readFileSync } = {}) {
  const empty = { backendDir: null, adminSolutionRoot: null, shape: 'none', settingsTexts: [] }
  if (typeof projectRoot !== 'string' || !projectRoot.trim()) return empty
  const root = path.resolve(projectRoot)
  const adminSolutionRoot = findAdminSolutionRoot(root, readdirSync)
  const shape = adminSolutionRoot !== null && existsSync(path.join(adminSolutionRoot, 'e2e')) ? 'e2e'
    : existsSync(path.join(root, 'testing')) ? 'testing' : 'none'
  const backendDir = adminSolutionRoot === null ? null : findBackendDir(adminSolutionRoot, readdirSync)
  return { backendDir, adminSolutionRoot, shape, settingsTexts: backendDir === null ? [] : readSettings(backendDir, readdirSync, readFileSync) }
}

// ----------------------------------------------------------------------------
// 工具探测（detect 子命令用）
// ----------------------------------------------------------------------------

/** ZAP 的容器镜像，唯一出处（计划 03 的 sec-zap.mjs 从这里 import） */
export const ZAP_IMAGE = 'ghcr.io/zaproxy/zaproxy:stable'

/** 每条探测命令的超时：docker version 在 Docker Desktop 关着时会挂住，到时按「装了但守护进程没起来」判 */
const PROBE_TIMEOUT_MS = 10000

/** PATH 上找 ZAP 本地命令时认的文件名（只查文件在不在，不执行它） */
const ZAP_PATH_NAMES = ['zap', 'zap.bat', 'zap.cmd', 'zap.sh', 'zap.exe']

/** PATH 的一项去掉首尾成对的双引号（Windows 的 PATH 合法含 "C:\Program Files\…"），其余原样 */
function unquotePathEntry(entry) {
  return entry.startsWith('"') && entry.endsWith('"') && entry.length >= 2 ? entry.slice(1, -1) : entry
}

/** 模板目录里数 yaml 的递归层数上限（nuclei 模板树到不了这么深；防的是拿别的大目录当模板目录） */
const TEMPLATE_SCAN_DEPTH = 5

/** nuclei 配置文件的位置：Windows 在 %APPDATA%\nuclei\、其它平台在 <home>/.config/nuclei/ */
function nucleiConfigFile({ home, platform, appData }) {
  return platform === 'win32'
    ? path.join(String(appData ?? ''), 'nuclei', '.templates-config.json')
    : path.join(home, '.config', 'nuclei', '.templates-config.json')
}

/**
 * nucleiTemplatesDir 的本体，多带回退原因（source）：配置文件 nuclei/.templates-config.json 里
 * nuclei-templates-directory 的值算 'config'；读不到 / 解析不了 / 没配 / 值不是非空字符串，一律回退默认目录
 * <home>/nuclei-templates，算 'default'。home 不是可用的字符串时 dir 为 null。
 * @returns {{ dir: string|null, source: 'config'|'default' }}
 */
function nucleiTemplatesDirWithSource({ home = os.homedir(), platform = process.platform, readFileSync = fs.readFileSync, appData = process.env.APPDATA ?? '' } = {}) {
  const homeDir = typeof home === 'string' && home.trim() ? home : null
  if (homeDir === null) return { dir: null, source: 'default' }
  let fromConfig = null
  try {
    const data = JSON.parse(String(readFileSync(nucleiConfigFile({ home: homeDir, platform, appData }), 'utf8')))
    const value = data?.['nuclei-templates-directory']
    if (typeof value === 'string' && value.trim()) fromConfig = value
  } catch {}
  return fromConfig !== null
    ? { dir: fromConfig, source: 'config' }
    : { dir: path.join(homeDir, 'nuclei-templates'), source: 'default' }
}

/**
 * nuclei 实际加载模板的目录：配置文件 nuclei/.templates-config.json 里 nuclei-templates-directory 的值
 * （Windows 在 %APPDATA%\nuclei\、其它平台在 <home>/.config/nuclei/）；没配 / 读不了 / 解析不了，一律回退
 * 默认目录 <home>/nuclei-templates；home 不是可用的字符串返回 null。判模板目录都用它——目录判错了，
 * 「模板为空时 nuclei 会自己联网装模板」的门就形同虚设。
 * @returns {string|null}
 */
export function nucleiTemplatesDir(options = {}) {
  return nucleiTemplatesDirWithSource(options).dir
}

/**
 * 模板目录的现状：{ dir, source: 'config'|'default', exists, templateCount }——templateCount 是目录里
 * *.yaml / *.yml 的个数（递归、最多 TEMPLATE_SCAN_DEPTH 层）；目录不存在为 0。
 * @returns {{ dir: string|null, source: 'config'|'default', exists: boolean, templateCount: number }}
 */
export function nucleiTemplatesInfo({ home = os.homedir(), platform = process.platform, readFileSync = fs.readFileSync, existsSync = fs.existsSync, readdirSync = fs.readdirSync, appData = process.env.APPDATA ?? '' } = {}) {
  const { dir, source } = nucleiTemplatesDirWithSource({ home, platform, readFileSync, appData })
  if (dir === null || !existsSync(dir)) return { dir, source, exists: false, templateCount: 0 }
  let templateCount = 0
  const walk = (current, depth) => {
    if (depth > TEMPLATE_SCAN_DEPTH) return
    let names
    try {
      names = readdirSync(current).map(String)
    } catch {
      return // readdir 失败的不是目录，到头了
    }
    for (const name of names) {
      if (/\.ya?ml$/i.test(name)) templateCount += 1
      else walk(path.join(current, name), depth + 1)
    }
  }
  walk(dir, 1)
  return { dir, source, exists: true, templateCount }
}

/** PATH 上有没有 ZAP 的本地命令：逐目录看文件在不在（不执行它）；项先去成对引号，分隔符按平台取 */
function zapCommandOnPath({ pathEnv, existsSync, platform }) {
  const delimiter = platform === 'win32' ? ';' : ':'
  for (const entry of String(pathEnv ?? '').split(delimiter)) {
    const dir = unquotePathEntry(entry)
    for (const name of ZAP_PATH_NAMES) {
      try {
        if (existsSync(path.join(dir, name))) return true
      } catch {}
    }
  }
  return false
}

/** Playwright 探测的工作目录：Admin 解决方案根的 e2e/（底座的 package.json 在那里，node_modules/.bin 才找得到）优先——
 *  有 e2e/ 且里面带 package.json 才用；没有就退回项目根。没有项目根就继承当前目录 */
function playwrightWorkingDir(projectRoot, { existsSync, readdirSync }) {
  if (typeof projectRoot !== 'string' || !projectRoot.trim()) return undefined
  const root = path.resolve(projectRoot)
  const project = detectProject(root, { existsSync, readdirSync, readFileSync: () => { throw new Error('定位工作目录不需要读 appsettings') } })
  const e2eDir = project.adminSolutionRoot !== null ? path.join(project.adminSolutionRoot, 'e2e') : null
  return e2eDir !== null && existsSync(e2eDir) && existsSync(path.join(e2eDir, 'package.json')) ? e2eDir : root
}

/**
 * 探测扫描器要用的工具装没装（detect 子命令用；结果只决定扫描器跑不跑，缺了不阻断，AI 探测与基线照跑）。
 * 六条探测经 Promise.all 并发、每条都给超时；capture 的 env 参数是整个替换、不继承，一律不传。Windows 上
 * npm / npx 是 .cmd，spawn 不带 shell 起不了，经 cmd.exe 转一手。判定：
 *   docker    docker version 退出 0 → 'ok'；找不到命令（code null 且没超时）→ 'missing'；其余（非 0 / 超时）→ 'daemon-down'
 *   zap       docker image inspect <ZAP_IMAGE> 退出 0 → 'image'（inspect 能退 0 就说明镜像在、docker 也能用）；
 *             否则 PATH 上有 ZAP_PATH_NAMES 里的文件 → 'local'（Docker 不可用但本机装了也判它）；都没有 → 'missing'
 *   nuclei    nuclei -version 退出 0 且模板目录（nucleiTemplatesDir 给的）里有至少一个 yaml → 'ok'；命令退出了
 *             但没有模板 → 'no-templates'（这道门是「模板目录为空时 nuclei 会自己联网装模板」的唯一防线）；
 *             找不到命令或非 0 / 超时 → 'missing'
 *   npm / dotnet / playwright   退出 0 → 'ok'，其余 → 'missing'。Playwright 用 npx --no-install（没装时立刻
 *             退出、不联网也不询问），工作目录见 playwrightWorkingDir
 * @param {object} deps
 * @param {(command: string, args: string[], options?: object) => Promise<{ ok: boolean, code: number|null, stdout: string, stderr: string, timedOut: boolean }>} [deps.captureImpl]
 * @param {string} [deps.home]       nuclei 模板目录的 home 落点
 * @param {string} [deps.platform]
 * @param {string|null} [deps.projectRoot] 项目根（只用来定位 Playwright 的工作目录）
 * @param {string} [deps.appData]    Windows 的 %APPDATA%
 * @param {string} [deps.pathEnv]    PATH 环境变量的值（找 ZAP 本地命令用）
 * @param {Function} [deps.existsSync] [deps.readdirSync] [deps.readFileSync]  fs 注入
 * @returns {Promise<{ docker: 'ok'|'missing'|'daemon-down', zap: 'image'|'local'|'missing', nuclei: 'ok'|'missing'|'no-templates', npm: 'ok'|'missing', dotnet: 'ok'|'missing', playwright: 'ok'|'missing' }>}
 */
export async function detectTools({ captureImpl = capture, home = os.homedir(), platform = process.platform, projectRoot = null, appData = process.env.APPDATA ?? '', pathEnv = process.env.PATH ?? '', existsSync = fs.existsSync, readdirSync = fs.readdirSync, readFileSync = fs.readFileSync } = {}) {
  const run = (command, args, options = {}) => captureImpl(command, args, { timeoutMs: PROBE_TIMEOUT_MS, ...options })
  const viaCmd = (command, args, options = {}) => platform === 'win32'
    ? run('cmd.exe', ['/d', '/s', '/c', command, ...args], options)
    : run(command, args, options)
  const playwrightCwd = playwrightWorkingDir(projectRoot, { existsSync, readdirSync })
  const [dockerVersion, zapImageInspect, nucleiVersion, npmVersion, dotnetVersion, playwrightVersion] = await Promise.all([
    run('docker', ['version']),
    run('docker', ['image', 'inspect', ZAP_IMAGE]),
    run('nuclei', ['-version']),
    viaCmd('npm', ['--version']),
    run('dotnet', ['--version']),
    viaCmd('npx', ['--no-install', 'playwright', '--version'], playwrightCwd === undefined ? {} : { cwd: playwrightCwd }),
  ])
  const commandNotFound = result => result.code === null && !result.timedOut
  const templates = nucleiVersion.ok ? nucleiTemplatesInfo({ home, platform, readFileSync, existsSync, readdirSync, appData }) : null
  return {
    docker: dockerVersion.ok ? 'ok' : commandNotFound(dockerVersion) ? 'missing' : 'daemon-down',
    zap: zapImageInspect.code === 0 ? 'image' : zapCommandOnPath({ pathEnv, existsSync, platform }) ? 'local' : 'missing',
    nuclei: !nucleiVersion.ok ? 'missing' : templates.templateCount > 0 ? 'ok' : 'no-templates',
    npm: npmVersion.ok ? 'ok' : 'missing',
    dotnet: dotnetVersion.ok ? 'ok' : 'missing',
    playwright: playwrightVersion.ok ? 'ok' : 'missing',
  }
}
