// ============================================================================
// sec-scanner-adapters.mjs — 扫描器（ZAP / nuclei）的纯函数：地址改写、排除集合、context、策略、解析、脱敏、完成判定
// ============================================================================
// 判定与解析口径的单一出处是 references/scanners.md（设计 §6.5 与 §4「扫描器事实」），本文件只是执行：
//   地址改写   rewriteTargetForDocker——Docker Desktop（win32 / darwin）把回环目标改写成 host.docker.internal，
//              linux 用 --network host 不改写；非回环不改写（授权门由调用方把关）
//   排除集合   DEFAULT_EXCLUDE / deriveExcludePaths / contextRegexes / contextXml——排除在导入接口定义前写进
//              context（原型 6A-2：否则主动扫描会把自己登出且照样退出码正常）；contextXml 不含令牌
//   策略       DEFAULT_ZAP_RULES（21 + 1）/ OAST_ZAP_RULES（降级预案的三条）/ enabledScannerIds /
//              planZapPolicy——ZAP 2.17.1 没有 setScannerEnabled，隔离规则集只能裸建策略 → 全禁 → 开指定 →
//              逐条设阈值 → 验证
//   解析       ZAP_PLUGIN_CATEGORY / parseZapAlerts / parseNucleiJsonl——两种输出统一成 ScannerCandidate
//              （级别与置信度按字符串规范化）；endpointCoverage——URL 树对端点表的覆盖率；zapMessagesToHistory——
//              历史压成「请求行 + 状态 + rtt」，头与体一律不输出
//   脱敏       sanitizeScannerText / tokenHits——先复用 sec-probe 的 maskText 再抹 Authorization / Cookie /
//              Set-Cookie 头行；tokenHits 只计数，给落盘前自查用；maskLocalPaths 把原因文本里的本机绝对路径
//              （Windows 盘符 / UNC / Git Bash / 常见 Unix 根）整体打码成 <路径>，URL 与接口路径不误伤
//   完成判定   EXPECTED_401 / expected401For / assessZapRun——扫描 status 到 100 且四项全过才算完成：
//              排除端点 0 次、受保护端点都有 200、401 只落在预期端点、覆盖率 ≥ 80%
// 只 import sec-target（isLoopbackHost）、sec-probe（maskText）与 Node 内置模块；不发请求、不起进程、不碰磁盘。
// ============================================================================

import { Buffer } from 'node:buffer'
import { maskText } from './sec-probe.mjs'
import { isLoopbackHost } from './sec-target.mjs'

// ----------------------------------------------------------------------------
// 地址改写
// ----------------------------------------------------------------------------

/** Docker Desktop 里容器访问宿主用的主机名（linux 走 --network host，不用它） */
const DOCKER_HOST_NAME = 'host.docker.internal'

/**
 * 扫描容器里访问目标的地址：回环主机（isLoopbackHost 判定）在 win32 / darwin 上改写成 host.docker.internal
 * （容器跑 --add-host host-gateway），linux 不改写（容器跑 --network host，回环就是宿主回环）；非回环一律原样。
 * 改写从解析结果重组 URL（协议 + 主机 + 端口 + 路径 + 查询串 + 锚点）——不拿原文做字符串替换：输入主机大写、
 * 带 userinfo 这类原文与 WHATWG 规范形不一致时替换会落空，mode 说改写了、URL 里还是原主机。WHATWG 的规范化
 * （主机小写化、丢默认端口与 userinfo）是接受的副作用；裸主机根不补尾斜杠。地址解析不了按「没改写」返回 mode 'none'。
 * @param {string} url
 * @param {{ platform?: string }} [options] platform 默认 process.platform，测试显式传
 * @returns {{ containerUrl: string, mode: 'host-gateway'|'network-host'|'none' }}
 */
export function rewriteTargetForDocker(url, { platform = process.platform } = {}) {
  const text = String(url ?? '')
  let parsed
  try {
    parsed = new URL(text)
  } catch {
    return { containerUrl: text, mode: 'none' }
  }
  if (!isLoopbackHost(parsed.hostname)) return { containerUrl: text, mode: 'none' }
  if (platform !== 'win32' && platform !== 'darwin') return { containerUrl: text, mode: 'network-host' }
  // host 含端口（IPv6 带方括号）；裸主机根的 pathname 是 '/'，重组时不补尾斜杠
  const host = parsed.host.replace(parsed.hostname, DOCKER_HOST_NAME)
  const path = parsed.pathname === '/' ? '' : parsed.pathname
  return { containerUrl: `${parsed.protocol}//${host}${path}${parsed.search}${parsed.hash}`, mode: 'host-gateway' }
}

// ----------------------------------------------------------------------------
// 排除集合与 context
// ----------------------------------------------------------------------------

/**
 * 默认排除端点（没有端点表时也有）：会注销 / 刷新会话的三个框架端点——不排除时主动扫描会用有效令牌把它们打一遍，
 * 把自己登出后整轮 401 而扫描照样「正常完成」（设计 §4 最危险的静默失败；原型 6A-2：排除正则在导入前写进
 * context，导入阶段也不会碰这些端点）。
 */
export const DEFAULT_EXCLUDE = Object.freeze(['/api/manager/auth/logout', '/api/manager/auth/refresh', '/api/manager/auth/reissue'])

/** 路径里的 {id} 占位在正则里放宽成一段非斜杠 */
const ID_PLACEHOLDER = /\{id\}/g

/**
 * 排除路径集合：DEFAULT_EXCLUDE + 端点表里 destructive: true 的行（按表序）+ extra，按出现顺序去重。
 * endpointRows 为 null / 缺省时只有默认三条；extra 里的非空字符串才收。
 * @param {{ endpointRows?: Array<{ path: string, destructive?: boolean }>|null, extra?: string[] }} [options]
 * @returns {string[]}
 */
export function deriveExcludePaths({ endpointRows = null, extra = [] } = {}) {
  const paths = [...DEFAULT_EXCLUDE]
  for (const row of Array.isArray(endpointRows) ? endpointRows : []) {
    if (row !== null && typeof row === 'object' && row.destructive === true && typeof row.path === 'string' && row.path) paths.push(row.path)
  }
  for (const item of Array.isArray(extra) ? extra : []) {
    if (typeof item === 'string' && item) paths.push(item)
  }
  return [...new Set(paths)]
}

/** 正则元字符（host 段与路径段共用）：点号、IPv6 主机的方括号——[::1] 不转义会成字符类、include 匹配不到任何 URL */
const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/g

/** 文本里的正则元字符全部转义 */
function escapeRegexSpecials(text) {
  return String(text).replace(REGEX_SPECIALS, '\\$&')
}

/** containerUrl 的「主机:端口」正则段（元字符转义；没有端口只出主机）；解析不了返回空串 */
function authorityPattern(containerUrl) {
  let parsed
  try {
    parsed = new URL(String(containerUrl))
  } catch {
    return ''
  }
  const host = escapeRegexSpecials(parsed.hostname)
  return parsed.port ? `${host}:${parsed.port}` : host
}

/**
 * context 的 include / exclude 正则（原型实测：include 必须是 https?://<主机>:<端口>.*，带尾斜杠的写法会让裸主机根
 * 不在 context 里，主动扫描直接 url_not_in_context）；exclude 每条路径一个正则，路径里的 {id} → [^/]+。
 * @param {string} containerUrl rewriteTargetForDocker 给的容器侧地址
 * @param {string[]} excludePaths deriveExcludePaths 给的集合
 * @returns {{ include: string, exclude: string[] }}
 */
export function contextRegexes(containerUrl, excludePaths = []) {
  const authority = authorityPattern(containerUrl)
  const paths = Array.isArray(excludePaths) ? excludePaths : []
  return {
    include: `https?://${authority}.*`,
    exclude: paths.filter(path => typeof path === 'string' && path).map(path => `https?://${authority}${String(path).replace(ID_PLACEHOLDER, '[^/]+')}.*`),
  }
}

/** context <tech> 的清单（照原型从 ZAP 2.17.1 导出的 context.xml 原样，技术识别的默认全开） */
const CONTEXT_TECH = Object.freeze([
  'Db', 'Db.CouchDB', 'Db.Firebird', 'Db.HypersonicSQL', 'Db.IBM DB2', 'Db.MariaDB', 'Db.Microsoft Access',
  'Db.Microsoft SQL Server', 'Db.MongoDB', 'Db.MySQL', 'Db.Oracle', 'Db.PostgreSQL', 'Db.SAP MaxDB', 'Db.SQLite',
  'Db.Sybase', 'Framework', 'Framework.Next.js', 'Framework.React', 'Language', 'Language.ASP', 'Language.C',
  'Language.JSP/Servlet', 'Language.Java', 'Language.Java.Spring', 'Language.JavaScript', 'Language.PHP',
  'Language.Python', 'Language.Ruby', 'Language.XML', 'OS', 'OS.Linux', 'OS.MacOS', 'OS.Windows', 'SCM', 'SCM.Git',
  'SCM.SVN', 'WS', 'WS.Apache', 'WS.IIS', 'WS.Nginx', 'WS.Tomcat',
])

/** XML 文本里的 & < >（name 这类用户给的值先过它） */
function xmlEscape(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * ZAP 2.17.1 的 context XML（结构照原型导出的 context.xml）：include / exclude 正则、tech 清单、URL 与 POST
 * 解析器、手动认证（authentication/type 0）+ 一个启用的用户（认证由 Replacer 注入令牌，context 不含令牌）、
 * forceduser -1。 userName 编码成 base64 进 <users>（ZAP 的 user 行格式 0;true;<名 base64>;0;）。
 * name 与正则行都过 xmlEscape——ZAP 按实体解码（原型 <config> 里的 &amp; 同款），路径带 & 时才不生成非法 XML。
 * @param {{ name: string, containerUrl: string, excludePaths?: string[], userName: string }} options
 * @returns {string}
 */
export function contextXml({ name, containerUrl, excludePaths = [], userName } = {}) {
  const { include, exclude } = contextRegexes(containerUrl, excludePaths)
  const lines = [
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
    '<configuration>',
    '    <context>',
    `        <name>${xmlEscape(name)}</name>`,
    '        <desc/>',
    '        <inscope>true</inscope>',
    `        <incregexes>${xmlEscape(include)}</incregexes>`,
  ]
  for (const regex of exclude) lines.push(`        <excregexes>${xmlEscape(regex)}</excregexes>`)
  lines.push('        <tech>')
  for (const tech of CONTEXT_TECH) lines.push(`            <include>${xmlEscape(tech)}</include>`)
  const userLine = `0;true;${Buffer.from(String(userName ?? ''), 'utf8').toString('base64')};0;`
  lines.push(
    '        </tech>',
    '        <urlparser>',
    '            <class>org.zaproxy.zap.model.StandardParameterParser</class>',
    '            <config>{"kvps":"&amp;","kvs":"=","struct":[]}</config>',
    '        </urlparser>',
    '        <postparser>',
    '            <class>org.zaproxy.zap.model.StandardParameterParser</class>',
    '            <config>{"kvps":"&amp;","kvs":"=","struct":[]}</config>',
    '        </postparser>',
    '        <authentication>',
    '            <type>0</type>',
    '            <strategy>EACH_RESP</strategy>',
    '            <pollfreq>60</pollfreq>',
    '            <pollunits>REQUESTS</pollunits>',
    '        </authentication>',
    '        <users>',
    `            <user>${userLine}</user>`,
    '        </users>',
    '        <forceduser>-1</forceduser>',
    '        <session>',
    '            <type>0</type>',
    '        </session>',
    '        <authorization>',
    '            <type>0</type>',
    '            <basic>',
    '                <header/>',
    '                <body/>',
    '                <logic>AND</logic>',
    '                <code>-1</code>',
    '            </basic>',
    '        </authorization>',
    '    </context>',
    '</configuration>',
  )
  return `${lines.join('\n')}\n`
}

// ----------------------------------------------------------------------------
// 策略
// ----------------------------------------------------------------------------

/**
 * 默认规则集（22 条 = API-Minimal 启用的 21 条 + 40012 反射型 XSS——打包脚本的默认策略报不出它，设计 §4）。
 * Task 7 真机（守护进程 + REST、隔离测试库）实测：22 条档 ZAP 起容器到 rm 2m16s（扫描本体 78 s）、
 * 19 条档（经 `--zap-rules` 去掉 OAST 三条的降负载档）1m56s（70 s）；两档四项完成判定都过、XSS 对照都报出。
 * 降级预案实测无效：同口径下两轮拒连量几乎相同（`Connection refused` 6,434 → 6,283 次，窗口约 22 s → 15 s，
 * 归档 zap.log），去掉 OAST 三条换不回拒连窗口，却会丢 20019（开放重定向）等覆盖——默认集保持 22 条
 * （OAST 载荷仅打隔离测试库，可接受，设计 §6.5）。全规则（Default Policy 52 条）14 分钟且把后端打出拒连，
 * 不能当默认（原型实测）。
 */
export const DEFAULT_ZAP_RULES = Object.freeze([
  '7', '20019', '40009', '40018', '90019', '90020', '90021', '90023', '90034', '90035', '90036', '0', '30001',
  '30002', '40003', '40008', '40042', '40044', '90017', '90026', '90029', '40012',
])

/**
 * 会向公网 OAST 服务发探测载荷的三条规则（RFI / External Redirect / SSTI-Blind）：设计 §6.5 的降级预案就是
 * 从默认集去掉这三条——Task 7 真机实测该预案对拒连几乎无效（见 DEFAULT_ZAP_RULES 注释），故默认集仍含它们；
 * 要降负载时经 `--zap-rules` 显式去掉（仅限隔离测试库，OAST 载荷会出公网）。
 */
export const OAST_ZAP_RULES = Object.freeze(['7', '20019', '90036'])

/**
 * 扫描器 id 的升序比较器（单一出处）：两侧都是数值按数值升序，否则按字符串序——enabledScannerIds 的排序与
 * sec-zap 策略验证的规则集比对共用这一支，口径只写在这里。
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareScannerIds(a, b) {
  const left = Number(a)
  const right = Number(b)
  if (Number.isFinite(left) && Number.isFinite(right)) return left - right
  return a < b ? -1 : a > b ? 1 : 0
}

/** id 按数值升序（都不是数值时按字符串序） */
function sortScannerIds(ids) {
  return [...ids].sort(compareScannerIds)
}

/**
 * ascan/view/scanners 响应里 enabled 为 'true'（API 给的是字符串）的扫描器 id，按数值升序。
 * 入参是响应文本或已解析的对象；解析不了、scanners 不是数组都返回 []。
 * @param {string|unknown} scannersJson
 * @returns {string[]}
 */
export function enabledScannerIds(scannersJson) {
  let data
  try {
    data = typeof scannersJson === 'string' ? JSON.parse(scannersJson) : scannersJson
  } catch {
    return []
  }
  const scanners = Array.isArray(data?.scanners) ? data.scanners : []
  const ids = []
  for (const scanner of scanners) {
    if (scanner === null || typeof scanner !== 'object') continue
    if (scanner.enabled !== 'true') continue
    const id = scanner.id === undefined || scanner.id === null ? '' : String(scanner.id)
    if (id) ids.push(id)
  }
  return sortScannerIds(ids)
}

/**
 * 自建扫描策略的 REST 步骤序列（原型实测：ZAP 2.17.1 没有 setScannerEnabled 这个 action，对任何策略都回
 * bad_action；addScanPolicy 只能裸建）。顺序：裸建 → disableAllScanners → enableScanners（ids 逗号分隔）→
 * 每条规则设阈值与强度（MEDIUM）→ 最后一条 scanners 是验证步（跑完用 enabledScannerIds 核对恰好等于 rules）。
 * 阈值与强度都不经 -config 传，令牌更不经它们传（-config 的值会回显进容器 stdout，设计 §4）。
 * @param {{ policyName: string, rules?: string[] }} options
 * @returns {Array<{ action: string, params: Record<string, string> }>}
 */
export function planZapPolicy({ policyName, rules = DEFAULT_ZAP_RULES } = {}) {
  const name = String(policyName ?? '')
  const ids = (Array.isArray(rules) ? rules : []).map(String)
  const steps = [
    { action: 'addScanPolicy', params: { scanPolicyName: name } },
    { action: 'disableAllScanners', params: { scanPolicyName: name } },
    { action: 'enableScanners', params: { ids: ids.join(','), scanPolicyName: name } },
  ]
  for (const id of ids) {
    steps.push({ action: 'setScannerAlertThreshold', params: { id, alertThreshold: 'MEDIUM', scanPolicyName: name } })
    steps.push({ action: 'setScannerAttackStrength', params: { id, attackStrength: 'MEDIUM', scanPolicyName: name } })
  }
  steps.push({ action: 'scanners', params: { scanPolicyName: name } })
  return steps
}

// ----------------------------------------------------------------------------
// 解析
// ----------------------------------------------------------------------------

/** ZAP 插件 id → 候选类别（设计 §6.5 的统一候选清单；没点名的落 other） */
export const ZAP_PLUGIN_CATEGORY = Object.freeze({
  40012: 'xss',
  40014: 'xss',
  40016: 'xss',
  40026: 'xss',
  40018: 'sqli',
  40019: 'sqli',
  40020: 'sqli',
  40021: 'sqli',
  40022: 'sqli',
  40027: 'sqli',
  20019: 'open-redirect',
  7: 'rfi',
  90020: 'command-injection',
  90019: 'code-injection',
  6: 'path-traversal',
  100000: 'server-error',
})

/** ZAP risk 字符串的规范化目标（其余一律 Unknown） */
const ZAP_RISKS = Object.freeze(['High', 'Medium', 'Low', 'Informational'])
/** ZAP confidence 字符串的规范化目标（False Positive 等其余一律 Unknown——设计 §6.5：置信度不作要求，Low 进未确认线索） */
const ZAP_CONFIDENCES = Object.freeze(['Confirmed', 'High', 'Medium', 'Low'])
/** nuclei info.severity 的规范化目标（nuclei 给小写） */
const NUCLEI_SEVERITIES = Object.freeze({ critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', info: 'Info' })

/** 枚举字符串规范化：不分大小写对上 allowed 里的一项，对不上（或不是字符串）返回 fallback */
function normalizeEnum(value, allowed, fallback) {
  if (typeof value !== 'string') return fallback
  const wanted = value.trim().toLowerCase()
  return allowed.find(item => item.toLowerCase() === wanted) ?? fallback
}

/** URL 字符串 → pathname；解析不了返回空串 */
function pathOfUrl(url) {
  try {
    return new URL(String(url)).pathname
  } catch {
    return ''
  }
}

/** 告警的证据行：方法 + 输入向量 + 参数 + 命中载荷 / 命中证据（空段跳过），截断 400 字符 */
function zapEvidence(alert) {
  const parts = []
  for (const key of ['method', 'inputVector', 'param']) {
    const value = alert[key]
    if (typeof value === 'string' && value.trim()) parts.push(value.trim())
  }
  for (const key of ['attack', 'evidence']) {
    const value = alert[key]
    if (typeof value === 'string' && value.trim()) parts.push(`${key}=${value.trim()}`)
  }
  return parts.join(' ').slice(0, 400)
}

/**
 * core/view/alerts 响应 → ScannerCandidate[]。入参是响应文本或已解析的对象（{ alerts: [...] } 或裸数组）；
 * 每条告警就是一个实例（没有 instances 数组），risk / confidence 是字符串，按字符串规范化（大小写不敏感，
 * 认不出落 Unknown）。endpoint 是告警 url 的 pathname；id = zap:<pluginId>:<pathname>:<param>。
 * 解析不了、alerts 不是数组都返回 []。
 * @param {string|unknown} alertsJson
 * @returns {Array<{ source: 'zap', id: string, category: string, title: string, endpoint: string, evidence: string, confidence: string, rawSeverity: string }>}
 */
export function parseZapAlerts(alertsJson) {
  let data
  try {
    data = typeof alertsJson === 'string' ? JSON.parse(alertsJson) : alertsJson
  } catch {
    return []
  }
  const alerts = Array.isArray(data) ? data : Array.isArray(data?.alerts) ? data.alerts : []
  const candidates = []
  for (const alert of alerts) {
    if (alert === null || typeof alert !== 'object' || Array.isArray(alert)) continue
    const pluginId = alert.pluginId === undefined || alert.pluginId === null ? '' : String(alert.pluginId)
    const endpoint = pathOfUrl(alert.url)
    candidates.push({
      source: 'zap',
      id: `zap:${pluginId}:${endpoint}:${typeof alert.param === 'string' ? alert.param : ''}`,
      category: ZAP_PLUGIN_CATEGORY[pluginId] ?? 'other',
      title: typeof alert.name === 'string' ? alert.name : '',
      endpoint,
      evidence: zapEvidence(alert),
      confidence: normalizeEnum(alert.confidence, ZAP_CONFIDENCES, 'Unknown'),
      rawSeverity: normalizeEnum(alert.risk, ZAP_RISKS, 'Unknown'),
    })
  }
  return candidates
}

/**
 * nuclei 的 -jsonl 输出（每行一个 JSON；无发现时输出为空）→ ScannerCandidate[]。取 template-id / info.name /
 * info.severity / matched-at / matcher-name；坏行（不是 JSON、缺 template-id 或 matched-at）跳过。
 * rewriteHost 是 { from, to }：nuclei 打的是容器侧地址，把 matched-at 里的主机名换回目标主机再取 pathname。
 * id = nuclei:<template-id>:<pathname>；category 固定 other、confidence 固定 Unknown（nuclei 的模板置信度
 * 不作要求，设计 §6.5）；rawSeverity 按小写规范化成 Critical/High/Medium/Low/Info，认不出落 Unknown。
 * @param {string} text
 * @param {{ rewriteHost?: { from: string, to: string }|null }} [options]
 */
export function parseNucleiJsonl(text, { rewriteHost = null } = {}) {
  const candidates = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let item
    try {
      item = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    if (typeof item['template-id'] !== 'string' || typeof item['matched-at'] !== 'string') continue
    const matchedAt = item['matched-at']
    // from 必须是非空字符串：split('') 会把 matched-at 拆成字符逐个插 to；to 不是字符串（undefined）会插字面量
    const rewriteFrom = typeof rewriteHost?.from === 'string' && rewriteHost.from !== '' ? rewriteHost.from : null
    const rewriteTo = typeof rewriteHost?.to === 'string' ? rewriteHost.to : null
    const target = rewriteFrom !== null && rewriteTo !== null ? matchedAt.split(rewriteFrom).join(rewriteTo) : matchedAt
    const endpoint = pathOfUrl(target)
    const lower = typeof item.info?.severity === 'string' ? item.info.severity.trim().toLowerCase() : ''
    candidates.push({
      source: 'nuclei',
      id: `nuclei:${item['template-id']}:${endpoint}`,
      category: 'other',
      title: typeof item.info?.name === 'string' ? item.info.name : '',
      endpoint,
      evidence: typeof item['matcher-name'] === 'string' ? item['matcher-name'] : '',
      confidence: 'Unknown',
      rawSeverity: NUCLEI_SEVERITIES[lower] ?? 'Unknown',
    })
  }
  return candidates
}

// ----------------------------------------------------------------------------
// 覆盖率与历史
// ----------------------------------------------------------------------------

/** 路径 → 正则片段：{id} → [^/]+，其余正则元字符转义（先放哨兵再转义，免得把放宽后的片段转了） */
const PLACEHOLDER_SENTINEL = '\u0000'
function pathPatternSource(path) {
  return String(path)
    .replace(ID_PLACEHOLDER, PLACEHOLDER_SENTINEL)
    .replace(REGEX_SPECIALS, '\\$&')
    .split(PLACEHOLDER_SENTINEL)
    .join('[^/]+')
}

/**
 * 端点表覆盖率：每一行的路径在 core/view/urls 的 URL 树里找得到就算覆盖——去掉查询串、{id} → [^/]+、
 * 整行锚定（父路径不算）；不看方法（URL 树不记方法）。urls 是 URL 字符串数组（或 { urls: [...] }）。
 * @param {Array<{ path: string }>} rows
 * @param {string[]|{ urls?: string[] }} urls
 * @returns {{ rows: number, covered: number }}
 */
export function endpointCoverage(rows, urls) {
  const list = Array.isArray(rows) ? rows : []
  const urlList = Array.isArray(urls) ? urls : Array.isArray(urls?.urls) ? urls.urls : []
  const paths = []
  for (const url of urlList) {
    if (typeof url !== 'string') continue
    const path = pathOfUrl(url)
    if (path) paths.push(path)
  }
  let covered = 0
  for (const row of list) {
    if (row === null || typeof row !== 'object' || typeof row.path !== 'string' || !row.path) continue
    let pattern
    try {
      pattern = new RegExp(`^${pathPatternSource(row.path)}$`)
    } catch {
      continue
    }
    if (paths.some(path => pattern.test(path))) covered += 1
  }
  return { rows: list.length, covered }
}

/** 文本（可能 undefined / null）的首行 */
function firstLine(value) {
  return String(value ?? '').split(/\r?\n/)[0] ?? ''
}

/**
 * core/view/messages 响应 → 历史行文本，每条一行「METHOD STATUS RTT URL」：方法与 URL 取 requestHeader 首行的
 * 请求行（URL 就是请求目标——路径 + 查询串），状态取 responseHeader 首行的状态码，没有 responseHeader 记 0
 * （站点树结构节点，assessZapRun 会忽略它们），rtt 原样（缺失记 -）。requestBody / responseBody / cookieParams
 * 一律不读——头与体里可能有令牌，历史行只要请求行与状态。没有请求行的消息跳过；解析不了整个入参返回 ''。
 * 原型实测消息对象的键只有 cookieParams / id / note / requestBody / requestHeader / responseBody /
 * responseHeader / rtt / tags / timestamp / type——没有 method / url / 状态码字段。
 * @param {string|unknown} messagesJson
 * @returns {string}
 */
export function zapMessagesToHistory(messagesJson) {
  let data
  try {
    data = typeof messagesJson === 'string' ? JSON.parse(messagesJson) : messagesJson
  } catch {
    return ''
  }
  const messages = Array.isArray(data) ? data : Array.isArray(data?.messages) ? data.messages : []
  const lines = []
  for (const message of messages) {
    if (message === null || typeof message !== 'object') continue
    const requestLine = /^(\S+)\s+(\S+)/.exec(firstLine(message.requestHeader))
    if (!requestLine) continue
    const statusHit = /^HTTP\/\S+\s+(\d{3})/i.exec(firstLine(message.responseHeader))
    const status = statusHit ? Number(statusHit[1]) : 0
    const rtt = message.rtt === undefined || message.rtt === null ? '-' : String(message.rtt)
    lines.push(`${requestLine[1]} ${status} ${rtt} ${requestLine[2]}`)
  }
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`
}

// ----------------------------------------------------------------------------
// 脱敏
// ----------------------------------------------------------------------------

/** Authorization / Cookie / Set-Cookie 头行：值整个抹掉（这三个头的值都有凭据；名字保留，行还认得出是哪个头） */
const SECRET_HEADER_LINE = /^((?:set-)?cookie|authorization)[ \t]*:.*/gim

/**
 * 扫描产物落盘前的文本脱敏：先复用 sec-probe 的 maskText（口令 / 令牌形态的串 → ***），再把
 * Authorization / Cookie / Set-Cookie 头行的值抹成 ***。给 zap.log、历史导出、告警导出这类「可能整段含原始头」
 * 的文本用；请求行与告警正文原样保留。
 * @param {string} text
 * @returns {string}
 */
export function sanitizeScannerText(text) {
  return maskText(String(text ?? '')).replace(SECRET_HEADER_LINE, '$1: ***')
}

/**
 * 文本里令牌出现的次数（只计数）：给落盘前自查与单测钉「落盘文件 0 命中」用，token 不外传。
 * token 为空串返回 0。
 * @param {string} text
 * @param {string} token
 * @returns {number}
 */
export function tokenHits(text, token) {
  const needle = String(token ?? '')
  if (!needle) return 0
  return String(text ?? '').split(needle).length - 1
}

/**
 * 本机路径形态的正则（maskLocalPaths 的唯一出处）：四类整体匹配——
 *   Windows 盘符  C:\… / C:/…（盘符前不是词字符、点或冒号，免得咬住 http:// 的 scheme；内容把挂载参数的
 *                 「盘符后那截 :/zap/wrk」一并吞掉——整段都是挂载形态，打码成 <路径> 正合适）
 *   UNC           \\host\share\…
 *   Git Bash      /c/…（小写盘符 + 第二段斜杠：/help / /e2e / /health 这类多字符段打不着）
 *   常见 Unix 根  /home /Users /root /tmp /private/var /var/folders（带不带尾段都算）
 * 匹配起点的前一个字符不能是词字符、点或冒号：URL 路径段（http://host/tmp/x 的 /tmp 前是主机字符）与
 * 127.0.0.1:8090/JSON/…（冒号前是数字、JSON 大写不在小写盘符内）因此不误伤；接口路径（/api/manager/…、
 * /help/1.0/swagger.json）不落在名单与盘符形态里。内容在空白 / 引号 / 尖括号等处停。<路径> 本身不再被
 * 匹配——替换幂等，同一输入过两遍结果一致。
 */
const LOCAL_PATH_PATTERN = /(?<![\w.:])[A-Za-z]:[/\\][^\s"';<>|]*|\\\\[^\s"';<>|]+|(?<![\w.:])\/[c-z]\/[^\s"';<>|]*|(?<![\w.:])(?:\/home|\/Users|\/root|\/tmp|\/private\/var|\/var\/folders)(?:\/[^\s"';<>|]*)?/g

/**
 * 文本里的本机绝对路径整体替换成 <路径>：扫描器失败 / 未完成的原因是自由文本（容器起不来时 docker 的
 * stderr 首行常带 -v 的挂载源路径），它会经 outcome.reason 流进 scan.json / scan.md / coverage 与 stdout，
 * 再经 report 的「扫描器与版本」行与未执行清单一路带进交付说明——交接产物不写本机绝对路径。编排器在落盘
 * 边界对每个 reason / note 统一过它（一处收口）；非字符串输入按空串处理（与 sanitizeScannerText 同一口径）。
 * @param {string} text
 * @returns {string}
 */
export function maskLocalPaths(text) {
  return String(text ?? '').replace(LOCAL_PATH_PATTERN, '<路径>')
}

// ----------------------------------------------------------------------------
// 完成判定
// ----------------------------------------------------------------------------

/**
 * 默认的「401 算预期」正则表（原型 6A-1 的 401 归属表去掉原型专有的对照端点）：这些端点组在没有本轮凭据时
 * 401 是预期行为——小程序态（/api/app/）、登录与公开刷新（/auth/login、/auth/public-refresh）、运维密钥端点组
 * （/api/admin/，没给运维密钥时只导入不打）。401 落到别的端点上说明令牌被扫描打掉了。
 */
export const EXPECTED_401 = Object.freeze([/\/api\/app\//, /\/auth\/login/, /\/auth\/public-refresh/, /\/api\/admin\//])

/** 端点表里这些 kind 的行没有本轮凭据（它们认别的凭据），401 属预期（设计 §6.5） */
const EXPECTED_401_KINDS = Object.freeze(new Set(['miniapp-user', 'miniapp-signature', 'provider', 'provider-manager', 'provider-miniapp', 'provider-apikey', 'ops-secret']))

/**
 * 本轮的「401 算预期」正则表：EXPECTED_401 + 端点表里 kind 在名单内的行（路径的 {id} → [^/]+、整行锚定）+
 * extra（正则原样收，字符串包成 RegExp）。
 * @param {Array<{ path: string, kind?: string }>|null|undefined} rows 端点表
 * @param {Array<RegExp|string>} [extra]
 * @returns {RegExp[]}
 */
export function expected401For(rows, extra = []) {
  const patterns = [...EXPECTED_401]
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row === null || typeof row !== 'object' || !EXPECTED_401_KINDS.has(row.kind)) continue
    if (typeof row.path !== 'string' || !row.path) continue
    patterns.push(new RegExp(`^${pathPatternSource(row.path)}$`))
  }
  for (const item of Array.isArray(extra) ? extra : []) {
    patterns.push(item instanceof RegExp ? item : new RegExp(String(item)))
  }
  return patterns
}

/** 历史行的「完成判定」门槛：端点表覆盖率下限（设计 §6.5） */
const MIN_ENDPOINT_COVERAGE = 0.8
/** 401 判定不过时 reason 里最多列的路径条数（多了截断，全量在历史里） */
const MAX_LISTED_401 = 5

/** 历史行文本 → [{ method, status, path }]；状态 0 的站点树结构节点与解析不了的行跳过 */
function historyEntries(historyText) {
  const entries = []
  for (const line of String(historyText ?? '').split(/\r?\n/)) {
    const hit = /^(\S+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line.trim())
    if (!hit) continue
    const status = Number(hit[2])
    if (!Number.isInteger(status) || status <= 0) continue
    entries.push({ method: hit[1], status, path: pathOfHistoryUrl(hit[4].trim()) })
  }
  return entries
}

/** 历史行里的 URL（可为绝对或路径）→ 路径：绝对地址取 pathname，解析不了按路径处理；查询串与锚点去掉 */
function pathOfHistoryUrl(url) {
  const text = String(url ?? '')
  if (/^https?:\/\//i.test(text)) {
    try {
      return new URL(text).pathname
    } catch {
      // 解析不了按路径处理，走下面的截断
    }
  }
  const cut = text.search(/[?#]/)
  return cut >= 0 ? text.slice(0, cut) : text
}

/** 一个 401 路径是否落在预期表里（表项是 RegExp；构造不了的项跳过，宁可多报一条不可预期的 401） */
function matchesAnyPattern(path, patterns) {
  return patterns.some(pattern => {
    try {
      return (pattern instanceof RegExp ? pattern : new RegExp(String(pattern))).test(path)
    } catch {
      return false
    }
  })
}

/**
 * ZAP 一轮的完成判定（扫描 status 到 100 由调用方核对，这里只判四项）：
 *   (a) excluded     排除端点在历史里 0 次请求——出现 1 次就说明扫描把自己登出了，不过
 *   (b) protected    受保护端点每个都有 200——缺了说明令牌没带上或会话被扫掉，不过
 *   (c) unauthorized 所有 401 的路径都与 expected401 逐一匹配，有不匹配的不过（reason 列前 5 条路径）
 *   (d) coverage     coverage 为 null 或 rows 为 0 视为通过，否则 covered / rows ≥ 0.8
 * 历史行格式「METHOD STATUS RTT URL」，URL 可为绝对或路径；状态 0 的结构节点忽略。任一项不过 complete 为
 * false，reason 把没过的项各写一句。
 * @param {{ historyText: string, excludePaths?: string[], protectedPaths?: string[], expected401?: RegExp[], coverage?: { rows: number, covered: number }|null }} options
 * @returns {{ complete: boolean, checks: { excluded: boolean, protected: boolean, unauthorized: boolean, coverage: boolean }, reason: string|null }}
 */
export function assessZapRun({ historyText, excludePaths = [], protectedPaths = [], expected401 = EXPECTED_401, coverage = null } = {}) {
  const entries = historyEntries(historyText)
  const problems = []
  const excludeHits = []
  for (const path of Array.isArray(excludePaths) ? excludePaths : []) {
    if (typeof path !== 'string' || !path) continue
    const count = entries.filter(entry => new RegExp(`^${pathPatternSource(path)}`).test(entry.path)).length
    if (count > 0) excludeHits.push(`${path} 出现 ${count} 次`)
  }
  const excluded = excludeHits.length === 0
  if (!excluded) problems.push(`排除端点在历史里出现了请求（扫描可能把自己登出）：${excludeHits.join('；')}`)
  const missingProtected = []
  for (const path of Array.isArray(protectedPaths) ? protectedPaths : []) {
    if (typeof path !== 'string' || !path) continue
    const hasOK = entries.some(entry => entry.status === 200 && new RegExp(`^${pathPatternSource(path)}$`).test(entry.path))
    if (!hasOK) missingProtected.push(path)
  }
  const protectedOk = missingProtected.length === 0
  if (!protectedOk) problems.push(`受保护端点没有 200（令牌没带上或会话被扫掉了）：${missingProtected.join('；')}`)
  const unexpected401 = []
  for (const entry of entries) {
    if (entry.status !== 401) continue
    if (!matchesAnyPattern(entry.path, Array.isArray(expected401) ? expected401 : []) && !unexpected401.includes(entry.path)) unexpected401.push(entry.path)
  }
  const unauthorized = unexpected401.length === 0
  if (!unauthorized) {
    const listed = unexpected401.slice(0, MAX_LISTED_401).join('；')
    problems.push(`401 落在了预期之外的端点（凭据可能被扫描打掉了）：${listed}${unexpected401.length > MAX_LISTED_401 ? `（等 ${unexpected401.length} 条）` : ''}`)
  }
  const rows = Number(coverage?.rows)
  const covered = Number(coverage?.covered)
  const coverageOk = coverage === null || coverage === undefined || !Number.isFinite(rows) || rows <= 0
    ? true
    : Number.isFinite(covered) && covered / rows >= MIN_ENDPOINT_COVERAGE
  if (!coverageOk) problems.push(`端点表覆盖率不足（${Number.isFinite(covered) ? covered : '?'}/${coverage.rows}，低于 ${MIN_ENDPOINT_COVERAGE * 100}%）`)
  return {
    complete: problems.length === 0,
    checks: { excluded, protected: protectedOk, unauthorized, coverage: coverageOk },
    reason: problems.length === 0 ? null : problems.join('；'),
  }
}
