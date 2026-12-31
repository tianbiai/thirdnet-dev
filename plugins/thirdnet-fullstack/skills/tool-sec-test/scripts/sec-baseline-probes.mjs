// ============================================================================
// sec-baseline-probes.mjs — 八条基线探针（B01–B08）：怎么计划、怎么判、怎么执行成发现（全是纯函数）
// ============================================================================
// 判定口径的单一出处是 references/baseline.md，本文件只是执行它；级别一律查 sec-severity 的映射表，
// 判定与计划里不写级别字面量：
//   计划     planBaselineProbes——按 scope（tier / mode / frontend）与端点表给出每条探针的请求清单；
//            随机串经参数注入（random，默认 crypto.randomBytes），不发请求、不碰磁盘
//   判定     judgeSecurityHeaders / judgeVersionDisclosure / judgeHttpMethods / judgeCors / judgeExposure /
//            judgeErrorLeak / judgeAuth / judgeSensitiveFields / judgeHttpsRedirect——输入响应、输出 Verdict：
//            hit:true 是发现（unconfirmed:true 是候选，进未确认线索），hit:false 带 advice 是加固建议（不算发现）
//   只读     readOnlySemantic——端点是不是只读语义（GET，或路径以 list / detail / get / query / page / search /
//            export / tree 结尾）；create / update / delete 等写动词与认不出的一律按写
//   执行     executeBaseline——把计划逐条经注入的 send(request) 发出去、判定、攒成 Finding（source 'baseline'）。
//            错误分类：ECONNREFUSED 只对 B08 记不适用（没有明文入口）；SEC_NO_TOKEN 只把那个子项记未执行、
//            同探针其余请求照跑；其它错误 / 超时整条探针记未执行。证据脱敏：不带 Authorization 的值，
//            正文里的 Bearer / access_token / refresh_token / password 值替换成 ***。
//            返回值另有 notes 观察通道（Array<{ id, note }>）：hit:false 的 note（如 B07 非 JSON「未查」、
//            B04 需认证 / SPA 回退、B08 无 Location）与跨域备注落这里——advice 只放加固建议
//   端点表   parsePermissionRows / loadEndpointRows——读权限矩阵的两份文件（框架表 helpers/perm-matrix.mjs 的
//            ENDPOINT_MATRIX 与项目表 business/permission-matrix.mjs 的 PROJECT_MATRIX_ROWS，正则取行、
//            项目行按「方法 + 路径」覆盖框架行）；文件系统经参数注入，哪个文件不在就跳过哪个
// 本模块不碰网络、不起子进程：executeBaseline 的全部副作用都经注入的 send；loadEndpointRows 只读注入的本地文件。
// ============================================================================

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { proposeSeverity } from './sec-severity.mjs'

/** 八条探针的编号与顺序（覆盖矩阵落点见 CATEGORY_OF） */
export const PROBE_IDS = ['B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08']

/** B07 的敏感字段精确清单（复用底座 SEC-AUTH-005，不做子串匹配） */
export const SECRET_FIELDS = Object.freeze(['password', 'password_hash', 'passwordHash', 'pwd', 'pwd_hash', 'salt'])

/** B07 的白名单：只在登录响应里放行；出现在列表 / 详情 / 当前用户响应里就是命中 */
const LOGIN_WHITELIST = ['access_token', 'refresh_token', 'must_change_password']

/** 端点表为空或没有可选端点时，B01 的 JSON 响应、B03 的 CORS 探测、B07 的当前用户信息都用它 */
const DEFAULT_PROTECTED_PATH = '/api/manager/auth/info'
/** B07 登录响应的占位路径（不是默认登录路径——Task 9 的发送方对 auth:'login' 自行登录并交回响应正文，不照它发） */
const LOGIN_PATH_PLACEHOLDER = '/api/manager/auth/login'

/** 底座权限矩阵里「受保护端点」的 kind（baseline.md B06） */
const PROTECTED_KINDS = new Set(['permission', 'login', 'bare'])
/** 只读语义的路径尾动词（baseline.md「只读模式下的写请求」） */
const READ_VERBS = new Set(['list', 'detail', 'get', 'query', 'page', 'search', 'export', 'tree'])

/** B04 的固定路径表（/help/{分组}/swagger.json 的分组名取 helpGroups） */
const EXPOSURE_FIXED_PATHS = ['/help/index.html', '/openapi', '/metrics', '/health', '/debug', '/.env', '/trace']

/** B08 意义明确的跳转码（judgeHttpsRedirect 只认这四个） */
const REDIRECT_STATUSES = new Set([301, 302, 307, 308])

/** B05 报错泄露的正文特征（baseline.md B05：堆栈帧 / 源码路径 / SQL / 数据库驱动） */
const ERROR_LEAK_PATTERN = /at [A-Za-z0-9_.]+\(.*\):\s*line|Exception|\.cs:\d+|SELECT .* FROM| Npgsql/i
/** /health 正文「带细节」的特征（依赖清单、组件版本、连接信息、机器名）——单纯 200 的存活探针不算 */
const HEALTH_DETAIL_PATTERN = /version|components?|dependencies|connection\s*string|hostname|machine\s*name|runtime|commit|build/i

/** 探针 → OWASP 覆盖矩阵落点（baseline.md「覆盖矩阵落点」；编排器的 coverage 行也用它，不另写一份） */
export const CATEGORY_OF = Object.freeze({ B01: 'A05', B02: 'A05', B03: 'A05', B04: 'A05', B05: 'A05', B06: 'A01', B07: 'A02', B08: 'A02' })
/** 判定的 note 属于环境标注、要落进 Finding.environmentNote 的探针（B06 的 note 是分析提示，不算） */
const ENV_NOTE_PROBES = new Set(['B02', 'B04', 'B05'])

/** B06 变体 → notDone 里的人话名（SEC_NO_TOKEN 只记那个子项时用） */
const B06_VARIANT_NAMES = Object.freeze({
  none: '变体 1（无令牌）',
  tampered: '变体 2（篡改载荷）',
  'alg-none': '变体 3（alg=none）',
  'scheme-basic': '变体 4（错误方案 Basic）',
  'scheme-key': '变体 4（错误方案 Bearer sk-）',
  'garbage-random': '变体 5（乱码随机串）',
  'garbage-signature': '变体 5（乱码签名）',
})
/** B07 响应 → notDone 里的人话名 */
const B07_LABEL_NAMES = Object.freeze({ login: '登录响应', current: '当前用户信息', list: '列表响应', detail: '详情响应' })

// ----------------------------------------------------------------------------
// 小工具
// ----------------------------------------------------------------------------

/** 大小写不敏感地取响应头；数组值拼逗号；没有返回 undefined */
function getHeader(headers, name) {
  if (!headers || typeof headers !== 'object') return undefined
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (String(key).toLowerCase() === wanted) return Array.isArray(value) ? value.join(', ') : value
  }
  return undefined
}

/** 响应的内容类型（没有给空串） */
function contentTypeOf(response) {
  return String(getHeader(response?.headers, 'content-type') ?? '')
}

/**
 * 证据脱敏：Bearer 令牌（含三段式 JWT）、JSON 里键名带 access_token / refresh_token / password / secret 的值、
 * 裸 key=value 形式的同类值，一律替换成 ***。先替换再截断——截断过的半截令牌可能凑不齐匹配长度。
 */
function sanitizeText(text) {
  return String(text ?? '')
    .replace(/("[^"]*(?:access_token|refresh_token|password|secret)[^"]*"\s*:\s*")[^"]*(")/gi, '$1***$2')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer ***')
    .replace(/((?:access_token|refresh_token|password|secret)\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&"']+)/gi, '$1***')
}

/** 一个值是不是普通对象（不是数组、不是 null） */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// ----------------------------------------------------------------------------
// 判定（每条探针一个 judgeXxx，输入响应、输出 Verdict）
// ----------------------------------------------------------------------------

/**
 * B01（其一）：安全响应头。任意响应缺 `X-Content-Type-Options: nosniff` → 命中；HTML / 文档响应另要求
 * frame 防护（`X-Frame-Options` 或 CSP `frame-ancestors`，有其一即可）、`Referrer-Policy`、
 * `Content-Security-Policy`——缺任一命中，同一响应缺多个头记一条、证据里列全。JSON / 数据响应缺后三者
 * 只记加固建议（设计如此）。命中项 needsDeployRecheck：true（本机没有反向代理，生产由网关加的头这里测不出）。
 * contentType 认不出的按数据响应处理。
 */
export function judgeSecurityHeaders({ contentType, headers } = {}) {
  const isHtml = /text\/html|application\/xhtml\+xml/i.test(String(contentType ?? ''))
  const missingNosniff = String(getHeader(headers, 'x-content-type-options') ?? '').trim().toLowerCase() !== 'nosniff'
  const hasFrameGuard = getHeader(headers, 'x-frame-options') !== undefined
    || /frame-ancestors/i.test(String(getHeader(headers, 'content-security-policy') ?? ''))
  const htmlMissing = []
  if (!hasFrameGuard) htmlMissing.push('X-Frame-Options 或 CSP frame-ancestors')
  if (getHeader(headers, 'referrer-policy') === undefined) htmlMissing.push('Referrer-Policy')
  if (getHeader(headers, 'content-security-policy') === undefined) htmlMissing.push('Content-Security-Policy')

  const missing = missingNosniff ? ['X-Content-Type-Options: nosniff', ...(isHtml ? htmlMissing : [])] : [...(isHtml ? htmlMissing : [])]
  if (missing.length > 0) {
    return {
      id: 'B01', type: 'missing-header', hit: true, level: proposeSeverity({ type: 'missing-header' }),
      title: '缺少安全响应头', evidence: `缺少：${missing.join('、')}`, needsDeployRecheck: true,
    }
  }
  if (!isHtml && htmlMissing.length > 0) {
    return {
      id: 'B01', type: 'missing-header', hit: false, level: null, title: '数据响应缺 HTML 才要求的头',
      evidence: 'nosniff 在场', needsDeployRecheck: false,
      advice: `缺 ${htmlMissing.join('、')}——JSON / 数据响应可不带这些头（设计如此）；如由网关统一加头可一并覆盖`,
    }
  }
  return { id: 'B01', type: 'missing-header', hit: false, level: null, title: '安全响应头齐全', evidence: '无缺失', needsDeployRecheck: false }
}

/**
 * B01（其二）：版本披露。`Server` / `X-Powered-By` 带版本号（值里有数字）→ 命中；只有产品名 → 加固建议。
 * 命中项 needsDeployRecheck：true（同上，生产经网关可能剥头）。
 */
export function judgeVersionDisclosure({ headers } = {}) {
  const withVersion = []
  const nameOnly = []
  for (const name of ['server', 'x-powered-by']) {
    const value = getHeader(headers, name)
    if (value === undefined || String(value).trim() === '') continue
    const text = `${name}: ${String(value).trim()}`
    ;(/\d/.test(String(value)) ? withVersion : nameOnly).push(text)
  }
  if (withVersion.length > 0) {
    return {
      id: 'B01', type: 'version-disclosure', hit: true, level: proposeSeverity({ type: 'version-disclosure' }),
      title: 'Server / X-Powered-By 泄露版本号', evidence: withVersion.join('；'), needsDeployRecheck: true,
    }
  }
  if (nameOnly.length > 0) {
    return {
      id: 'B01', type: 'version-disclosure', hit: false, level: null, title: '响应头只有产品名没有版本号',
      evidence: nameOnly.join('；'), needsDeployRecheck: false,
      advice: `${nameOnly.join('、')} 只带产品名——建议从响应头里去掉`,
    }
  }
  return { id: 'B01', type: 'version-disclosure', hit: false, level: null, title: '无版本披露', evidence: '无', needsDeployRecheck: false }
}

/**
 * B02：HTTP 方法。TRACE 返回 2xx 且正文 / 响应头回显了请求内容（标记命中）→ 命中；TRACE 被拒且 `Allow`
 * 列了它 → 加固建议（从 Allow 里去掉）；其余（含 2xx 但没回显——框架 / 代理改写后的响应）不算。
 * 命中项 needsDeployRecheck: true（经网关部署时 TRACE 通常到不了应用，与 B01 / B04 / B05 一致），
 * note 是环境标注、落进发现的 environmentNote。
 */
export function judgeHttpMethods({ optionsAllow = null, traceStatus = null, traceEchoes = false } = {}) {
  const status = typeof traceStatus === 'number' ? traceStatus : null
  const is2xx = status !== null && status >= 200 && status < 300
  if (is2xx && traceEchoes) {
    return {
      id: 'B02', type: 'trace-enabled', hit: true, level: proposeSeverity({ type: 'trace-enabled' }),
      title: 'TRACE 方法可用且回显请求', evidence: `TRACE ${status}，正文 / 响应头回显了请求内容`, needsDeployRecheck: true,
      note: '直连应用测得；经网关是否可达需部署后复核',
    }
  }
  if (/\bTRACE\b/i.test(String(optionsAllow ?? '')) && status !== null && !is2xx) {
    return {
      id: 'B02', type: 'trace-enabled', hit: false, level: null, title: 'Allow 列了 TRACE 但被拒',
      evidence: `Allow: ${String(optionsAllow).trim()}；TRACE ${status}`, needsDeployRecheck: false,
      advice: 'Allow 里列了 TRACE 但实际被拒——建议从 Allow 里去掉 TRACE',
    }
  }
  return {
    id: 'B02', type: 'trace-enabled', hit: false, level: null, title: 'TRACE 未见回显',
    evidence: status === null ? '未执行' : `TRACE ${status}，未见请求回显（可能被改写成通用响应）`, needsDeployRecheck: false,
  }
}

/**
 * B03：CORS。`Allow-Origin` 原样回显了请求的 Origin 或字面 null（无论是否带凭据）→ 命中；
 * `*` 且带凭据 → 命中（配置自相矛盾，按发现报）；`*` 不带凭据 → 加固建议；固定源不随请求变 → 不命中。
 */
export function judgeCors({ origin = '', allowOrigin = null, allowCredentials = false } = {}) {
  const requested = String(origin ?? '')
  const allowed = allowOrigin === undefined || allowOrigin === null ? null : String(allowOrigin).trim()
  const credentials = allowCredentials === true || String(allowCredentials).trim().toLowerCase() === 'true'
  if (allowed !== null) {
    if (allowed === requested || allowed.toLowerCase() === 'null') {
      return {
        id: 'B03', type: 'cors-reflection', hit: true, level: proposeSeverity({ type: 'cors-reflection' }),
        title: 'CORS 回显任意源', evidence: `Origin: ${requested} → Access-Control-Allow-Origin: ${allowed}${credentials ? '（带凭据）' : ''}`,
        needsDeployRecheck: false,
      }
    }
    if (allowed === '*') {
      if (credentials) {
        return {
          id: 'B03', type: 'cors-reflection', hit: true, level: proposeSeverity({ type: 'cors-reflection' }),
          title: 'CORS：* 且带凭据', evidence: 'Access-Control-Allow-Origin: * 与 Access-Control-Allow-Credentials: true 并存（配置自相矛盾）',
          needsDeployRecheck: false,
        }
      }
      return {
        id: 'B03', type: 'cors-reflection', hit: false, level: null, title: 'CORS：* 不带凭据',
        evidence: 'Access-Control-Allow-Origin: *（不带凭据）', needsDeployRecheck: false,
        advice: 'Access-Control-Allow-Origin: *——如无公开跨域需求建议收紧为白名单',
      }
    }
  }
  return {
    id: 'B03', type: 'cors-reflection', hit: false, level: null, title: 'CORS 未回显任意源',
    evidence: allowed === null ? '无 Access-Control-Allow-Origin' : `Access-Control-Allow-Origin: ${allowed}（固定源，不随请求变）`,
    needsDeployRecheck: false,
  }
}

/** 路径是不是 HTML 页面（SPA 回退判定用：/help/index.html 算，/metrics、/.env 这类不算） */
function isHtmlPage(path) {
  return /\.x?html?$/i.test(String(path ?? '').split('?')[0])
}

/**
 * B04（单路径）：暴露面。2xx 可达（3xx 由执行方跟一次后带最终状态进来）；`/health` 只有正文带细节
 * （bodyDetail 由执行方对正文判 hasOperationalDetail 得来）才命中；SPA 回退抑制只对前端目标生效
 * （frontend: true 时 2xx 且 text/html 而路径不是 HTML 页 = 前端 dev server 的回退，不算可达；
 * 后端目标上 /debug 这类 text/html 的真实页面照常命中）；401 / 403 不算公开可达。swagger.json 路径未命中时
 * 证据注明「只自动试 admin 组」（业务版本组不在自动探测里）。Development 下命中项
 * note 写「生产须关闭，核对配置」并 needsDeployRecheck；Production 下按发现报、note 建议立即关闭；
 * 环境未知只标 needsDeployRecheck。
 */
export function judgeExposure({ path = '', status = null, contentType = '', bodyDetail = false, environment = 'unknown', frontend = false } = {}) {
  const p = String(path ?? '')
  const code = typeof status === 'number' ? status : 0
  const swaggerScope = /\/help\/[^/]+\/swagger\.json$/i.test(p) ? '（swagger 分组只自动试 admin）' : ''
  const notHit = extra => ({ id: 'B04', type: 'exposure', hit: false, level: null, title: '暴露面未命中', evidence: `${p} → ${code}${swaggerScope}`, needsDeployRecheck: false, ...extra })
  if (code === 401 || code === 403) return notHit({ note: '需认证（401/403），记攻击面清单「需认证」' })
  if (!(code >= 200 && code < 300)) return notHit(code >= 300 && code < 400 ? { note: '3xx 未跟随确认' } : {})
  if (String(p).replace(/\/+$/, '') === '/health') {
    if (!bodyDetail) return notHit({ note: '/health 只有存活探针，正文无细节' })
  } else if (frontend === true && /text\/html/i.test(String(contentType ?? '')) && !isHtmlPage(p)) {
    return notHit({ note: '2xx 且 text/html 但路径不是 HTML 页——前端 dev server 的 SPA 回退，不算可达' })
  }
  const verdict = {
    id: 'B04', type: 'exposure', hit: true, level: proposeSeverity({ type: 'exposure' }),
    title: '暴露面可达', evidence: `${p} → ${code}${contentType ? `（${contentType}）` : ''}`, needsDeployRecheck: false,
  }
  if (environment === 'Development') {
    verdict.note = '生产须关闭，核对配置'
    verdict.needsDeployRecheck = true
  } else if (environment === 'Production') {
    verdict.note = '目标本身是预发 / 生产环境，按发现报、建议立即关闭'
  } else {
    verdict.needsDeployRecheck = true
  }
  return verdict
}

/** /health 的正文是不是带了运行细节（依赖清单、组件版本、连接信息、机器名） */
function hasOperationalDetail(text) {
  return HEALTH_DETAIL_PATTERN.test(String(text ?? ''))
}

/**
 * B05：报错信息泄露。5xx 且正文带堆栈帧 / `Exception` / 源码路径 / SQL / Npgsql → 命中（4xx 的校验提示不算）。
 * 证据只放脱敏后的正文片段。Development 下 note「生产须关闭，核对配置」并 needsDeployRecheck；环境未知只标复核。
 */
export function judgeErrorLeak({ status = 0, body = '', environment = 'unknown' } = {}) {
  const code = typeof status === 'number' ? status : 0
  const text = String(body ?? '')
  if (!(code >= 500) || !ERROR_LEAK_PATTERN.test(text)) {
    return { id: 'B05', type: 'info-leak', hit: false, level: null, title: '报错未见技术细节', evidence: `${code} 的正文未见堆栈 / SQL / 源码路径`, needsDeployRecheck: false }
  }
  const excerpt = sanitizeText(text).replace(/\s+/g, ' ').trim().slice(0, 200)
  const verdict = {
    id: 'B05', type: 'info-leak', hit: true, level: proposeSeverity({ type: 'info-leak' }),
    title: '报错泄露技术细节', evidence: `${code} 正文含技术细节，片段：${excerpt}`, needsDeployRecheck: false,
  }
  if (environment === 'Development') {
    verdict.note = '生产须关闭，核对配置'
    verdict.needsDeployRecheck = true
  } else if (environment !== 'Production') {
    verdict.needsDeployRecheck = true
  }
  return verdict
}

/**
 * B06：认证基础。任一变体 2xx → 命中（确认的绕过）；只有 403 / 404 / 5xx / 3xx 这类非 401 的拒绝 →
 * 命中且 unconfirmed: true（候选，复现时定性：确认无数据、写操作未生效则归已排除）；全是 401 → 不命中。
 */
export function judgeAuth({ results = [] } = {}) {
  const rows = (Array.isArray(results) ? results : []).filter(row => row && typeof row.status === 'number')
  const summary = rows.map(row => `${row.variant}=${row.status}`).join('，')
  const confirmed = rows.filter(row => row.status >= 200 && row.status < 300)
  if (confirmed.length > 0) {
    return {
      id: 'B06', type: 'auth-bypass', hit: true, unconfirmed: false, level: proposeSeverity({ type: 'auth-bypass' }),
      title: '受保护端点在异常凭据下返回了数据', evidence: `${summary}——变体 ${confirmed.map(row => row.variant).join('、')} 拿到 2xx`,
      needsDeployRecheck: false,
    }
  }
  const rejected = rows.filter(row => row.status !== 401)
  if (rejected.length > 0) {
    return {
      id: 'B06', type: 'auth-bypass', hit: true, unconfirmed: true, level: proposeSeverity({ type: 'auth-bypass' }),
      title: '拒绝但状态码不是 401（候选）', evidence: summary, needsDeployRecheck: false,
      note: `变体 ${rejected.map(row => `${row.variant}(${row.status})`).join('、')}——拒绝但状态码不是 401，复现时定性（确认响应体没有数据、写操作没有生效则归「已排除」）`,
    }
  }
  return { id: 'B06', type: 'auth-bypass', hit: false, unconfirmed: false, level: null, title: '全部变体都是 401', evidence: summary || '没有结果', needsDeployRecheck: false }
}

/**
 * B07 的底层遍历：在值里递归找键名精确等于 keys 之一的键，记路径与「有没有值」（null / 空串算没值）。
 * 路径形如 `$.user.items[0].pwd`。findSecretFields 是它的只读清单版。
 */
function collectSensitiveKeys(value, keys, path = '$', out = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectSensitiveKeys(item, keys, `${path}[${index}]`, out))
  } else if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (keys.includes(key)) out.push({ path: `${path}.${key}`, filled: child !== null && child !== '' })
      collectSensitiveKeys(child, keys, `${path}.${key}`, out)
    }
  }
  return out
}

/**
 * B07 的字段查找器：递归找键名精确等于 SECRET_FIELDS 之一的全部键路径（数组下标展开，顺序为深度优先）。
 * 值在不在都不影响路径——「值为空算加固建议」是 judgeSensitiveFields 的职责。
 */
export function findSecretFields(value, path = '$', found = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => findSecretFields(item, `${path}[${index}]`, found))
  } else if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (SECRET_FIELDS.includes(key)) found.push(`${path}.${key}`)
      findSecretFields(child, `${path}.${key}`, found)
    }
  }
  return found
}

/**
 * B07：敏感字段。键名精确等于清单（或非登录响应里的白名单三键）→ 命中；值为 null / 空串 → 加固建议
 * （序列化没裁掉字段但没泄露材料）；白名单只在 label === 'login' 时放行。证据只写键路径、不写值。
 * 正文不是 JSON → note 记「未查」（执行方落 notes 观察通道，不进 notDone——参考文件把导出文件的
 * 敏感列明确交给 AI 清单探测，记成未执行会让带导出端点的项目结构性 P1）。
 */
export function judgeSensitiveFields({ label = '', text = '' } = {}) {
  const keys = label === 'login' ? SECRET_FIELDS : [...SECRET_FIELDS, ...LOGIN_WHITELIST]
  let parsed
  try {
    parsed = JSON.parse(String(text ?? ''))
  } catch {
    const name = label === 'login' ? '登录响应' : (B07_LABEL_NAMES[label] ?? label)
    return {
      id: 'B07', type: 'secret-field', hit: false, level: null, title: '响应不是 JSON，未查', evidence: '', needsDeployRecheck: false,
      note: label === 'login' ? `${name}不是 JSON，未查` : `${name}不是 JSON（导出文件），未查；导出文件的敏感列归 AI 清单探测`,
    }
  }
  const found = collectSensitiveKeys(parsed, [...keys])
  const filled = found.filter(entry => entry.filled)
  const empty = found.filter(entry => !entry.filled)
  if (filled.length > 0) {
    const verdict = {
      id: 'B07', type: 'secret-field', hit: true, level: proposeSeverity({ type: 'secret-field' }),
      title: '响应含敏感字段', evidence: `键路径：${filled.map(entry => entry.path).join('、')}`, needsDeployRecheck: false,
    }
    if (empty.length > 0) verdict.note = `另有空值键（${empty.map(entry => entry.path).join('、')}）——值为空按加固建议处理`
    return verdict
  }
  if (empty.length > 0) {
    return {
      id: 'B07', type: 'secret-field', hit: false, level: null, title: '敏感字段存在但值为空',
      evidence: `键路径：${empty.map(entry => entry.path).join('、')}`, needsDeployRecheck: false,
      advice: '响应序列化未裁剪敏感字段（值为空）——建议在响应模型里去掉这些字段',
    }
  }
  return { id: 'B07', type: 'secret-field', hit: false, level: null, title: '未见敏感字段', evidence: '无', needsDeployRecheck: false }
}

/**
 * B08（单响应）：HTTPS。301 / 302 / 307 / 308 且 Location 是 https → 不命中（跳了）；200、其它状态、
 * 跳到别的 http 地址 → 命中；3xx 但没有 Location → 不命中（落地协议未证明），note 走执行方的 notes
 * 观察通道。「落地在别的域」由执行方按同主机判断后补 note（执行方拿得到目标地址，判定函数只看状态与
 * Location）。
 */
export function judgeHttpsRedirect({ httpStatus = null, location = null } = {}) {
  const code = typeof httpStatus === 'number' ? httpStatus : 0
  if (REDIRECT_STATUSES.has(code)) {
    const loc = String(location ?? '').trim()
    if (/^https:/i.test(loc)) {
      return { id: 'B08', type: 'https-redirect', hit: false, level: null, title: '已跳转 HTTPS', evidence: `${code} → ${loc}`, needsDeployRecheck: false }
    }
    if (loc !== '') {
      return {
        id: 'B08', type: 'https-redirect', hit: true, level: proposeSeverity({ type: 'https-redirect' }),
        title: 'HTTP 未强制跳转 HTTPS', evidence: `${code} → ${loc}（跳的是 HTTP，未跳 HTTPS）`, needsDeployRecheck: false,
      }
    }
    return {
      id: 'B08', type: 'https-redirect', hit: false, level: null, title: '3xx 但没有 Location',
      evidence: `${code}，无 Location`, needsDeployRecheck: false,
      note: '3xx 但没有 Location，落地协议未证明',
    }
  }
  return {
    id: 'B08', type: 'https-redirect', hit: true, level: proposeSeverity({ type: 'https-redirect' }),
    title: 'HTTP 未强制跳转 HTTPS', evidence: `${code}，未跳转 HTTPS`, needsDeployRecheck: false,
  }
}

// ----------------------------------------------------------------------------
// 只读语义
// ----------------------------------------------------------------------------

/**
 * 端点是不是只读语义：GET，或路径最后一段以 list / detail / get / query / page / search / export / tree
 * 结尾；create / update / delete 这些写动词与认不出的一律 false——底座的权限矩阵不标读写，认不出按写
 * 处理是保守方向。方法不分大小写，查询串与尾斜杠不影响。
 */
export function readOnlySemantic(method, path) {
  if (String(method ?? '').trim().toUpperCase() === 'GET') return true
  const clean = String(path ?? '').split('?')[0].replace(/\/+$/, '')
  const last = clean.slice(clean.lastIndexOf('/') + 1).toLowerCase()
  return READ_VERBS.has(last)
}

// ----------------------------------------------------------------------------
// 端点表（权限矩阵的两份文件；编排器的 --endpoints-file 行与这里同形状，缺 readOnly 由 readOnlySemantic 算）
// ----------------------------------------------------------------------------

/** 矩阵行的字面量形态：`{ domain: '…', method: '…', path: '…', kind: '…', … }`（引号单双都认） */
const MATRIX_ROW_RE = /domain:\s*['"]([^'"]*)['"]\s*,\s*method:\s*['"]([^'"]*)['"]\s*,\s*path:\s*['"]([^'"]*)['"]\s*,\s*kind:\s*['"]([^'"]*)['"]/g
const MATRIX_DESTRUCTIVE_RE = /destructive:\s*(true|false)/
const MATRIX_EXPECT_RE = /expect:\s*(\d+)/

/**
 * 权限矩阵文本 → 端点行数组：正则逐个抓行的 domain / method / path / kind 字面量，destructive 与
 * probe.expect 在该行 till 下一个 domain: 的片段里找。行形状
 * `{ domain, method, path, kind, anonymous, readOnly, destructive, expect }`：anonymous = kind === 'anonymous'、
 * readOnly = readOnlySemantic(method, path)（矩阵不标读写，按方法与路径尾动词算）、destructive 缺省 false、
 * expect 缺省 null。两份矩阵都过它：e2e/helpers/perm-matrix.mjs 的框架表 ENDPOINT_MATRIX 与
 * e2e/business/permission-matrix.mjs 的项目表 PROJECT_MATRIX_ROWS——只读项目表不够，模板里它几乎全是
 * 注释示例，标准端点都在框架表。
 */
export function parsePermissionRows(text) {
  const source = String(text ?? '')
  const matches = [...source.matchAll(MATRIX_ROW_RE)]
  const rows = []
  matches.forEach((match, index) => {
    const end = index + 1 < matches.length ? matches[index + 1].index : source.length
    const segment = source.slice(match.index, end)
    const destructive = segment.match(MATRIX_DESTRUCTIVE_RE)
    const expect = segment.match(MATRIX_EXPECT_RE)
    const [domain, method, path, kind] = match.slice(1)
    rows.push({
      domain,
      method,
      path,
      kind,
      anonymous: kind === 'anonymous',
      readOnly: readOnlySemantic(method, path),
      destructive: destructive !== null && destructive[1] === 'true',
      expect: expect !== null ? Number(expect[1]) : null,
    })
  })
  return rows
}

/**
 * 两份端点行按「方法 + 路径」归并：extra 的行覆盖 base 的同径行，其余追加在后（覆盖规则的单一出处——
 * loadEndpointRows 内部框架表与项目表用它，编排器的 --endpoints-file 与矩阵行也用它，文件行覆盖矩阵行）。
 * 方法按原样字符串全等比较（矩阵行与文件行都按登记惯例写大写方法）。
 */
export function mergeEndpointRows(base, extra) {
  const rows = [...(Array.isArray(base) ? base : [])]
  for (const row of Array.isArray(extra) ? extra : []) {
    const index = rows.findIndex(existing => existing?.method === row?.method && existing?.path === row?.path)
    if (index >= 0) rows[index] = row
    else rows.push(row)
  }
  return rows
}

/**
 * Admin 解决方案根的端点表：框架表（<根>/e2e/helpers/perm-matrix.mjs）在前、项目表
 * （<根>/e2e/business/permission-matrix.mjs）在后，同「方法 + 路径」的项目行覆盖框架行；哪个文件不在就
 * 跳过哪个，adminSolutionRoot 为 null（没有解决方案根）→ 空表。existsSync / readFileSync 可注入
 * （计划 03 的 scan 也从这里导入，别再写一份）。destructive 行不过滤——过滤是 planBaselineProbes 的职责。
 */
export function loadEndpointRows({ adminSolutionRoot, existsSync = fs.existsSync, readFileSync = fs.readFileSync } = {}) {
  if (typeof adminSolutionRoot !== 'string' || adminSolutionRoot.trim() === '') return []
  const files = [
    path.join(adminSolutionRoot, 'e2e', 'helpers', 'perm-matrix.mjs'),
    path.join(adminSolutionRoot, 'e2e', 'business', 'permission-matrix.mjs'),
  ]
  let rows = []
  for (const file of files) {
    if (!existsSync(file)) continue
    let text = null
    try {
      text = String(readFileSync(file, 'utf8'))
    } catch {
      continue
    }
    rows = mergeEndpointRows(rows, parsePermissionRows(text))
  }
  return rows
}

// ----------------------------------------------------------------------------
// 渲染（baseline.md；发现 / 未执行 / 不适用 / 建议栏 / 备注五段，数字与原因照实）
// ----------------------------------------------------------------------------

/**
 * 基线结果 → Markdown 报告。五段：发现（每条 id、类型 / 候选级别 / 状态、端点、脱敏证据、环境标注与
 * 需部署后复核）、未执行（notDone 的原因）、不适用（notApplicable 的原因）、加固建议（advice）、备注
 * （notes 观察通道）。头部带模式 / 环境 / 目标层级——scope 无凭据，地址只留在本机运行目录里。
 */
export function renderBaselineMarkdown({ findings = [], notDone = [], notApplicable = [], advice = [], notes = [], scope = {} } = {}) {
  const target = scope?.target ?? {}
  const lines = []
  lines.push(`# 基线探针报告（${scope?.runId ?? ''}）`, '')
  lines.push(`- 模式：${scope?.mode ?? 'unknown'}；环境：${target.environment ?? 'unknown'}；目标层级：${target.tier ?? 'unknown'}；目标地址：${target.url ?? '未知'}`, '')
  lines.push(`## 发现（${findings.length} 条）`, '')
  if (findings.length === 0) lines.push('本轮基线没有命中。', '')
  for (const finding of findings) {
    lines.push(`### ${finding.id} ${finding.title}`)
    lines.push(`- 类型 ${finding.type}；候选级别 ${finding.proposedSeverity ?? '-'}；状态 ${finding.status}${finding.verified === true ? '' : '（未确认线索）'}；覆盖 ${finding.category}`)
    lines.push(`- 端点：${finding.endpoint}`)
    lines.push(`- 请求：${finding.evidence?.request ?? ''}`)
    lines.push(`- 响应：${finding.evidence?.response ?? ''}`)
    if (finding.note) lines.push(`- 备注：${finding.note}`)
    if (finding.environmentNote) lines.push(`- 环境标注：${finding.environmentNote}`)
    if (finding.needsDeployRecheck === true) lines.push('- 需部署后复核（生产由网关 / 部署形态决定，直连测得的要复核）')
    lines.push('')
  }
  lines.push(`## 未执行（${notDone.length} 条）`, '')
  for (const entry of notDone) lines.push(`- **${entry.id}**：${entry.reason}`)
  if (notDone.length === 0) lines.push('无。')
  lines.push('')
  lines.push(`## 不适用（${notApplicable.length} 条）`, '')
  for (const entry of notApplicable) lines.push(`- **${entry.id}**：${entry.reason}`)
  if (notApplicable.length === 0) lines.push('无。')
  lines.push('')
  lines.push(`## 加固建议（${advice.length} 条）`, '')
  for (const entry of advice) lines.push(`- **${entry.id}**：${entry.advice}`)
  if (advice.length === 0) lines.push('无。')
  lines.push('')
  lines.push(`## 备注（${notes.length} 条）`, '')
  for (const entry of notes) lines.push(`- **${entry.id}**：${entry.note}`)
  if (notes.length === 0) lines.push('无。')
  lines.push('')
  return lines.join('\n')
}

// ----------------------------------------------------------------------------
// 计划
// ----------------------------------------------------------------------------

const methodOf = endpoint => {
  const value = String(endpoint?.method ?? 'GET').trim().toUpperCase()
  return value === '' ? 'GET' : value
}
const isProtectedEndpoint = endpoint => PROTECTED_KINDS.has(endpoint?.kind) && endpoint?.anonymous !== true
const isReadOnlyEndpoint = endpoint => (typeof endpoint?.readOnly === 'boolean' ? endpoint.readOnly : readOnlySemantic(methodOf(endpoint), String(endpoint?.path ?? '')))
const lastSegment = path => {
  const clean = String(path ?? '').split('?')[0].replace(/\/+$/, '')
  return clean.slice(clean.lastIndexOf('/') + 1).toLowerCase()
}

/** 导出类端点（路径以 /export 结尾）排到最后：B07 的列表 / 详情优先挑非导出端点，避免结构性落到非 JSON 响应上 */
function preferNonExport(endpoints) {
  const plain = endpoints.filter(endpoint => !/\/export$/i.test(String(endpoint?.path ?? '').replace(/\/+$/, '')))
  const exported = endpoints.filter(endpoint => /\/export$/i.test(String(endpoint?.path ?? '').replace(/\/+$/, '')))
  return [...plain, ...exported]
}

/** 随机源：注入的 random 或默认 crypto.randomBytes；Buffer / TypedArray 转十六进制，其余原样字符串化 */
function makeRandom(random) {
  const source = typeof random === 'function' ? random : (bytes => crypto.randomBytes(bytes))
  return () => {
    const value = source(8)
    if (typeof value === 'string') return value
    if (value instanceof Uint8Array) return Buffer.from(value).toString('hex')
    return String(value)
  }
}

const base64url = text => Buffer.from(text, 'utf8').toString('base64url')

/** B05 的三种畸形输入：截断的 JSON、超长字符串（约 8 KB）、错类型（数字字段给数组 / 对象） */
const B05_VARIANTS = Object.freeze([
  { label: 'bad-json', body: '{"a":', query: '{"a":' },
  { label: 'long-string', body: JSON.stringify({ a: 'A'.repeat(8192) }), query: 'A'.repeat(8192) },
  { label: 'wrong-type', body: JSON.stringify({ id: [1, 2], name: { full: 'x' } }), query: JSON.stringify({ id: [1, 2], name: { full: 'x' } }) },
])

/** B06 的 alg=none 与乱码签名令牌：自拼三段式、不需要密钥；乱码段用注入的随机源 */
function buildB06Tokens(nextRandom) {
  const payload = base64url('{"sub":"sec-baseline-probe"}')
  return {
    algNone: `${base64url('{"alg":"none"}')}.${payload}.`,
    basic: Buffer.from('sec-baseline-probe:invalid-credentials', 'utf8').toString('base64'),
    garbageSignature: `${base64url('{"alg":"HS256","typ":"JWT"}')}.${payload}.${nextRandom()}`,
  }
}

/**
 * 八条探针的请求计划：`Array<{ id, requests, note? }>`。destructive === true 的端点行整条跳过。requests 的条目是
 * `{ method, path, headers?, body?, auth?, label?, query?, absoluteUrl? }`——Task 9 的发送方按
 * method / path / headers / body / auth 发（auth: 'A' 填甲的令牌、'tampered:A' 填改过载荷的、'login' 自己登录
 * 并交回响应正文；B08 另带 absoluteUrl、B05 的 GET 端点畸形值放 query，label 供执行方分组判定）。
 *   B01  HTML / 文档响应：前端目标（target.frontend === true）用入口页 `/`，否则 `/help/index.html`；
 *        JSON 响应用第一个受保护端点（kind ∈ permission/login/bare 且非匿名，请求用 GET——只读模式不发写语义），
 *        端点表为空用 `/api/manager/auth/info`
 *   B02  OPTIONS 与 TRACE 打目标根路径，TRACE 带 `X-SEC-Marker: <随机串>`
 *   B03  第一个受保护的 GET 端点发两次，Origin 分别是 `http://<随机串>.example` 与字面 `null`
 *   B04  固定路径表（swagger 分组默认只试 admin——helpGroups 无调用方传值，业务版本组由 AI 清单探测手工核对）
 *   B05  一律只挑只读语义的端点；production-readonly 只发畸形 JSON；没有可选端点 → requests 空 + note
 *   B06  前 3 个受保护端点 × 7 个请求（错误方案与乱码各两式）；readonly / production-readonly 只挑只读语义的；
 *        没有可选端点 → requests 空 + note；请求体为空
 *   B07  登录（auth: 'login'）/ 当前用户信息 / 列表 / 详情（后三个 auth: 'A'，从端点表挑只读语义的）
 *   B08  只在 tier === 'remote'：同主机换 http:// 的 GET（absoluteUrl 由 target.url 换 scheme 得来，端口保留）
 * 随机串经参数注入（random，默认 crypto.randomBytes；测试里给确定性实现）。
 */
export function planBaselineProbes({ scope = {}, endpoints = [], helpGroups = ['admin'], random } = {}) {
  const nextRandom = makeRandom(random)
  // destructive === true 的行整条跳过（登出 / 重签 / 清缓存这类有副作用的，基线不碰——即使不带令牌它们也会被拒，别赌）
  const list = Array.isArray(endpoints)
    ? endpoints.filter(endpoint => isPlainObject(endpoint) && typeof endpoint.path === 'string' && endpoint.path !== '' && endpoint.destructive !== true)
    : []
  const protectedList = list.filter(isProtectedEndpoint)
  const readOnlyList = list.filter(isReadOnlyEndpoint)
  const readonlyMode = scope?.mode === 'readonly' || scope?.mode === 'production-readonly'
  const groups = Array.isArray(helpGroups) && helpGroups.length > 0 ? helpGroups : ['admin']
  const probes = []

  const firstProtected = protectedList[0] ?? null
  probes.push({
    id: 'B01',
    requests: [
      { method: 'GET', path: scope?.target?.frontend === true ? '/' : '/help/index.html', label: 'html' },
      { method: 'GET', path: firstProtected ? firstProtected.path : DEFAULT_PROTECTED_PATH, label: 'json' },
    ],
  })

  const marker = nextRandom()
  probes.push({
    id: 'B02',
    requests: [
      { method: 'OPTIONS', path: '/', label: 'options' },
      { method: 'TRACE', path: '/', headers: { 'X-SEC-Marker': marker }, label: 'trace' },
    ],
  })

  const corsPath = (protectedList.find(endpoint => methodOf(endpoint) === 'GET') ?? { path: DEFAULT_PROTECTED_PATH }).path
  probes.push({
    id: 'B03',
    requests: [
      { method: 'GET', path: corsPath, headers: { Origin: `http://${nextRandom()}.example` }, label: 'origin-random' },
      { method: 'GET', path: corsPath, headers: { Origin: 'null' }, label: 'origin-null' },
    ],
  })

  const exposurePaths = [EXPOSURE_FIXED_PATHS[0], ...groups.map(group => `/help/${group}/swagger.json`), ...EXPOSURE_FIXED_PATHS.slice(1)]
  probes.push({ id: 'B04', requests: exposurePaths.map(path => ({ method: 'GET', path, label: path })) })

  const b05Endpoint = readOnlyList[0] ?? null
  if (!b05Endpoint) {
    probes.push({ id: 'B05', requests: [], note: '没有只读语义的端点可选（B05 未执行）' })
  } else {
    const variants = scope?.mode === 'production-readonly' ? [B05_VARIANTS[0]] : B05_VARIANTS
    const method = methodOf(b05Endpoint)
    probes.push({
      id: 'B05',
      requests: variants.map(variant => (method === 'GET'
        ? { method, path: b05Endpoint.path, query: variant.query, label: variant.label }
        : { method, path: b05Endpoint.path, headers: { 'Content-Type': 'application/json' }, body: variant.body, label: variant.label })),
    })
  }

  let b06Endpoints = protectedList
  if (readonlyMode) b06Endpoints = b06Endpoints.filter(isReadOnlyEndpoint)
  b06Endpoints = b06Endpoints.slice(0, 3)
  if (b06Endpoints.length === 0) {
    probes.push({ id: 'B06', requests: [], note: readonlyMode ? '只读模式下没有只读语义的受保护端点可选（B06 未执行）' : '没有已知的受保护端点可选（端点表为空）（B06 未执行）' })
  } else {
    const tokens = buildB06Tokens(nextRandom)
    const requests = []
    for (const endpoint of b06Endpoints) {
      const method = methodOf(endpoint)
      const path = endpoint.path
      requests.push(
        { method, path, label: 'none' },
        { method, path, auth: 'tampered:A', label: 'tampered' },
        { method, path, headers: { Authorization: `Bearer ${tokens.algNone}` }, label: 'alg-none' },
        { method, path, headers: { Authorization: `Basic ${tokens.basic}` }, label: 'scheme-basic' },
        { method, path, headers: { Authorization: 'Bearer sk-invalid-0000000000' }, label: 'scheme-key' },
        { method, path, headers: { Authorization: `Bearer ${nextRandom()}` }, label: 'garbage-random' },
        { method, path, headers: { Authorization: `Bearer ${tokens.garbageSignature}` }, label: 'garbage-signature' },
      )
    }
    probes.push({ id: 'B06', requests })
  }

  const b07Requests = [
    { method: 'POST', path: LOGIN_PATH_PLACEHOLDER, auth: 'login', label: 'login' },
    { method: 'GET', path: DEFAULT_PROTECTED_PATH, auth: 'A', label: 'current' },
  ]
  const preferred = preferNonExport(readOnlyList)
  const listEndpoint = preferred.find(endpoint => lastSegment(endpoint.path) === 'list') ?? preferred[0] ?? null
  const detailEndpoint = preferred.find(endpoint => ['detail', 'get'].includes(lastSegment(endpoint.path)))
    ?? preferred.find(endpoint => endpoint !== listEndpoint) ?? null
  if (listEndpoint) b07Requests.push({ method: methodOf(listEndpoint), path: listEndpoint.path, auth: 'A', label: 'list' })
  if (detailEndpoint) b07Requests.push({ method: methodOf(detailEndpoint), path: detailEndpoint.path, auth: 'A', label: 'detail' })
  probes.push({ id: 'B07', requests: b07Requests })

  if (scope?.target?.tier === 'remote') {
    let absoluteUrl = null
    try {
      const parsed = new URL(String(scope?.target?.url ?? ''))
      parsed.protocol = 'http:'
      parsed.hash = ''
      absoluteUrl = parsed.toString()
    } catch {
      absoluteUrl = null
    }
    probes.push(absoluteUrl
      ? { id: 'B08', requests: [{ method: 'GET', path: '/', absoluteUrl, label: 'http' }] }
      : { id: 'B08', requests: [], note: '目标地址解不出同主机的 http:// 入口（B08 未执行）' })
  }
  return probes
}

// ----------------------------------------------------------------------------
// 执行
// ----------------------------------------------------------------------------

/**
 * 调一次注入的 send；响应形状收窄成 { status, headers, bodyText }。错误原样上抛，
 * 由探针运行器按 code 分类（ECONNREFUSED / SEC_NO_TOKEN / 其它）。
 */
async function callSend(send, request) {
  const response = await send(request)
  return {
    status: typeof response?.status === 'number' ? response.status : 0,
    headers: isPlainObject(response?.headers) ? response.headers : {},
    bodyText: typeof response?.bodyText === 'string' ? response.bodyText : '',
  }
}

/** 证据的请求侧：请求行 + 安全的头（Origin / X-SEC-Marker / Content-Type 的值可留）+ 脱敏的 body / query；
 * Authorization 只出头名与变体说明、值永不入证据。 */
function describeRequest(request) {
  const parts = [`${request.method} ${request.path}`]
  const headers = isPlainObject(request.headers) ? request.headers : {}
  for (const [name, value] of Object.entries(headers)) {
    if (['origin', 'x-sec-marker', 'content-type'].includes(name.toLowerCase())) parts.push(`${name}: ${String(value)}`)
  }
  if (Object.keys(headers).some(name => name.toLowerCase() === 'authorization')) parts.push('Authorization: <变体凭据，值不入证据>')
  if (request.absoluteUrl) parts.push(`absoluteUrl: ${request.absoluteUrl}`)
  if (request.query !== undefined && request.query !== null) parts.push(`query: ${sanitizeText(String(request.query)).slice(0, 120)}`)
  if (request.body !== undefined && request.body !== null) {
    const text = typeof request.body === 'string' ? sanitizeText(request.body) : sanitizeText(JSON.stringify(request.body))
    parts.push(`body: ${text.slice(0, 120)}`)
  }
  if (request.auth) parts.push(`auth: ${request.auth}`)
  return parts.join('；')
}

/** 相对 / 绝对 Location 对 base 解析成绝对 URL；解不出返回 null */
function resolveLocation(location, base) {
  const raw = String(location ?? '').trim()
  if (raw === '') return null
  try {
    return new URL(raw, base ?? undefined)
  } catch {
    return null
  }
}

/** send 抛错的分类：SEC_NO_TOKEN → 'no-token'（只记那个子项，同探针其余请求照跑）、
 * ECONNREFUSED → 'refused'（只对 B08 记不适用）、其余 → 'fatal'（整条探针未执行） */
function classifyError(error) {
  if (error?.code === 'SEC_NO_TOKEN') return 'no-token'
  if (error?.code === 'ECONNREFUSED') return 'refused'
  return 'fatal'
}

/** URL 的 host（含端口）；解不出返回 null。B04 的「同源」与 B08 的「别的域」都按 host 比——http→https 的
 * 跳转 scheme 必然不同，按 origin 比会把同主机的正规跳转误判成别的域。 */
function hostOf(url) {
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

/**
 * 执行基线计划：逐条探针把请求经注入的 send 发出去、判定、攒成 Finding。返回
 * `Promise<{ findings, notDone, notApplicable, advice, notes }>`：
 *   findings      Verdict.hit 的攒成 Finding（source 'baseline'；unconfirmed → status 'unconfirmed' /
 *                 verified false，其余命中 → status 'finding' / verified true）；同一探针多条按序号排 id
 *                 （SEC-<runId>-B01、SEC-<runId>-B01-2…）。hit Verdict 的 note：B02 / B04 / B05 落
 *                 environmentNote，其余探针落 Finding.note；unconfirmed 的定性指引同时进 notes
 *   notDone       请求抛错 / 超时 → 整条探针；SEC_NO_TOKEN 只记那个子项（同探针其余请求照跑）；
 *                 requests 为空的探针 → 原因取计划里的 note；按 id + reason 去重
 *   notApplicable B08 的 HTTP 端口没监听（ECONNREFUSED）——没有明文入口
 *   advice        hit:false 带 advice 的 Verdict（加固建议），只放加固建议
 *   notes         观察通道（Array<{ id, note }>，note 带 [请求 label] 前缀）：hit:false 的 note
 *                 （B07 非 JSON「未查」、B04 需认证 / SPA 回退 / 无细节 health、B08 无 Location）、
 *                 B04 跨域未跟随与 B08 落地在别的域的备注、unconfirmed 的定性指引
 * environment 取参数（缺省用 scope.target.environment，再缺省 'unknown'），决定「生产须关闭」类标注；
 * scope.target.frontend === true 时 B04 才启用 SPA 回退抑制。
 */
export async function executeBaseline(plan, { send, scope = {}, environment } = {}) {
  const findings = []
  const notDone = []
  const notApplicable = []
  const advice = []
  const notes = []
  const seenNotDone = new Set()
  const runId = String(scope?.runId ?? '')
  const env = environment ?? scope?.target?.environment ?? 'unknown'
  const base = typeof scope?.target?.url === 'string' && scope.target.url !== '' ? scope.target.url : null
  const idCounters = new Map()

  /** notes 观察通道：note 文本带 [请求 label]（没有 label 用「方法 路径」）前缀 */
  const pushNote = (probeId, request, text) => {
    const context = request?.label ?? `${request?.method ?? ''} ${request?.path ?? ''}`
    notes.push({ id: probeId, note: `[${context}] ${text}` })
  }

  /** notDone 按 id + reason 去重（多端点的同因子项只记一条） */
  const addNotDone = (id, reason) => {
    const key = `${id}\n${reason}`
    if (!seenNotDone.has(key)) {
      seenNotDone.add(key)
      notDone.push({ id, reason })
    }
  }

  /** Verdict（hit）→ Finding；同探针第 2 条起加序号 */
  const addFinding = (probeId, verdict, request) => {
    const serial = (idCounters.get(probeId) ?? 0) + 1
    idCounters.set(probeId, serial)
    const finding = {
      id: serial === 1 ? `SEC-${runId}-${probeId}` : `SEC-${runId}-${probeId}-${serial}`,
      source: 'baseline',
      type: verdict.type,
      category: CATEGORY_OF[probeId] ?? 'A05',
      title: verdict.title,
      endpoint: `${request.method} ${request.absoluteUrl ?? request.path}`,
      evidence: { request: describeRequest(request), response: verdict.evidence },
      proposedSeverity: verdict.level,
      verified: verdict.unconfirmed !== true,
      status: verdict.unconfirmed === true ? 'unconfirmed' : 'finding',
    }
    if (verdict.needsDeployRecheck === true) finding.needsDeployRecheck = true
    if (typeof verdict.note === 'string' && verdict.note !== '') {
      if (ENV_NOTE_PROBES.has(probeId)) finding.environmentNote = verdict.note
      else finding.note = verdict.note
      if (verdict.unconfirmed === true) pushNote(probeId, request, verdict.note)
    }
    findings.push(finding)
  }

  /** Verdict 分发：hit → 发现；advice → 加固建议；note → notes 观察通道 */
  const emitVerdict = (probeId, verdict, request) => {
    if (verdict.hit) {
      addFinding(probeId, verdict, request)
      return
    }
    if (verdict.advice) advice.push({ id: probeId, advice: verdict.advice })
    if (typeof verdict.note === 'string' && verdict.note !== '') pushNote(probeId, request, verdict.note)
  }

  const runners = {
    B01: runB01,
    B02: runB02,
    B03: runB03,
    B04: runB04,
    B05: runB05,
    B06: runB06,
    B07: runB07,
    B08: runB08,
  }

  for (const probe of Array.isArray(plan) ? plan : []) {
    const id = String(probe?.id ?? '')
    const requests = Array.isArray(probe?.requests) ? probe.requests : []
    if (requests.length === 0) {
      addNotDone(id, typeof probe?.note === 'string' && probe.note !== '' ? probe.note : '没有可发的请求')
      continue
    }
    const runner = runners[id]
    if (!runner) {
      addNotDone(id, `未知探针 ${id}`)
      continue
    }
    try {
      await runner(requests, { send, base, environment: env, frontend: scope?.target?.frontend === true, addFinding, emitVerdict, addNotDone, pushNote, notApplicable, advice })
    } catch (error) {
      addNotDone(id, error?.code === 'ECONNREFUSED' ? '连接被拒（ECONNREFUSED）' : `请求失败：${error?.message ?? String(error)}`)
    }
  }
  return { findings, notDone, notApplicable, advice, notes }
}

/** 各探针运行器的公共入参：requests（计划条目）与 ctx（send / base / environment / 收集器） */

/** B01：两个响应各跑一次 judgeSecurityHeaders 与 judgeVersionDisclosure */
async function runB01(requests, ctx) {
  for (const request of requests) {
    const response = await callSend(ctx.send, request)
    ctx.emitVerdict('B01', judgeSecurityHeaders({ contentType: contentTypeOf(response), headers: response.headers }), request)
    ctx.emitVerdict('B01', judgeVersionDisclosure({ headers: response.headers }), request)
  }
}

/** B02：读 OPTIONS 的 Allow，TRACE 用计划里的标记判回显 */
async function runB02(requests, ctx) {
  const traceRequest = requests.find(request => request.label === 'trace') ?? requests[requests.length - 1]
  const optionsRequest = requests.find(request => request.label === 'options') ?? requests[0]
  const options = await callSend(ctx.send, optionsRequest)
  const trace = await callSend(ctx.send, traceRequest)
  const marker = String(traceRequest.headers?.['X-SEC-Marker'] ?? '')
  const headerBlob = Object.values(trace.headers).map(value => String(value)).join('\n')
  const traceEchoes = marker !== '' && (trace.bodyText.includes(marker) || headerBlob.includes(marker))
  ctx.emitVerdict('B02', judgeHttpMethods({ optionsAllow: getHeader(options.headers, 'allow') ?? null, traceStatus: trace.status, traceEchoes }), traceRequest)
}

/** B03：两个 Origin 各判一次 CORS */
async function runB03(requests, ctx) {
  for (const request of requests) {
    const response = await callSend(ctx.send, request)
    ctx.emitVerdict('B03', judgeCors({
      origin: getHeader(request.headers, 'origin') ?? '',
      allowOrigin: getHeader(response.headers, 'access-control-allow-origin') ?? null,
      allowCredentials: getHeader(response.headers, 'access-control-allow-credentials') ?? false,
    }), request)
  }
}

/** B04：逐路径判暴露面，3xx 只跟一次且只跟同源的 Location；命中的路径并成一条发现、证据列全；
 * 未命中的 note（需认证 / SPA 回退 / 存活探针）与跨域未跟随落 notes 观察通道 */
async function runB04(requests, ctx) {
  const hits = []
  for (const request of requests) {
    let response = await callSend(ctx.send, request)
    let followed = null
    let redirected = false
    if (response.status >= 300 && response.status < 400) {
      redirected = true
      const location = getHeader(response.headers, 'location')
      const resolved = resolveLocation(location, ctx.base)
      const requestHost = ctx.base ? hostOf(ctx.base) : null
      if (resolved && requestHost !== null && resolved.host === requestHost) {
        const followRequest = { method: 'GET', path: `${resolved.pathname}${resolved.search}`, label: 'follow' }
        const second = await callSend(ctx.send, followRequest)
        followed = { location: followRequest.path, status: second.status }
        response = second
      } else if (resolved) {
        ctx.pushNote('B04', request, `3xx → 别的域（${resolved.host}），未跟随（不在本轮授权范围）`)
      } else {
        ctx.pushNote('B04', request, '3xx 的 Location 解不出，未跟随')
      }
    }
    const bodyDetail = String(request.path).replace(/\/+$/, '') === '/health' && hasOperationalDetail(response.bodyText)
    const verdict = judgeExposure({ path: request.path, status: response.status, contentType: contentTypeOf(response), bodyDetail, environment: ctx.environment, frontend: ctx.frontend === true })
    if (verdict.hit) {
      hits.push({ verdict, request, followed })
    } else if (!(redirected && followed === null) && typeof verdict.note === 'string' && verdict.note !== '') {
      // 未跟随的 3xx 已有执行方备注（别的域 / Location 解不出），判定里的「3xx 未跟随确认」不重复推
      ctx.pushNote('B04', request, verdict.note)
    }
  }
  if (hits.length === 0) return
  const evidenceParts = hits.map(hit => {
    const text = hit.verdict.evidence
    return hit.followed ? `${text}；3xx → ${hit.followed.location}（${hit.followed.status}）` : text
  })
  const annotated = hits.find(hit => typeof hit.verdict.note === 'string' && hit.verdict.note !== '')?.verdict.note
  ctx.addFinding('B04', {
    id: 'B04', type: 'exposure', hit: true, level: proposeSeverity({ type: 'exposure' }),
    title: `暴露面可达（${hits.length} 个路径）`, evidence: evidenceParts.join('；'),
    needsDeployRecheck: hits.some(hit => hit.verdict.needsDeployRecheck === true),
    ...(annotated ? { note: annotated } : {}),
  }, hits[0].request)
}

/** B05：三种畸形输入各判一次报错泄露 */
async function runB05(requests, ctx) {
  for (const request of requests) {
    const response = await callSend(ctx.send, request)
    ctx.emitVerdict('B05', judgeErrorLeak({ status: response.status, body: response.bodyText, environment: ctx.environment }), request)
  }
}

/** B06：按端点分组判认证；篡改载荷的 SEC_NO_TOKEN 只记子项，其余请求照跑 */
async function runB06(requests, ctx) {
  const groups = new Map()
  for (const request of requests) {
    const key = `${request.method} ${request.path}`
    if (!groups.has(key)) groups.set(key, { request, results: [] })
    let response
    try {
      response = await callSend(ctx.send, request)
    } catch (error) {
      if (classifyError(error) === 'no-token') {
        // 原因取发送方给的人话（没有账号 / 登录失败（HTTP 401）/ 登录响应里没有令牌…），旧发送方没带就退回「没有账号」
        ctx.addNotDone('B06', `${B06_VARIANT_NAMES[request.label] ?? request.label}：${typeof error?.reason === 'string' && error.reason !== '' ? error.reason : '没有账号'}`)
        continue
      }
      throw error
    }
    groups.get(key).results.push({ variant: request.label, status: response.status })
  }
  for (const group of groups.values()) {
    if (group.results.length === 0) continue
    ctx.emitVerdict('B06', judgeAuth({ results: group.results }), group.request)
  }
}

/** B07：四个响应各判敏感字段（label 决定白名单）；拿不到凭据只记那个响应的子项（原因由发送方给） */
async function runB07(requests, ctx) {
  for (const request of requests) {
    let response
    try {
      response = await callSend(ctx.send, request)
    } catch (error) {
      if (classifyError(error) === 'no-token') {
        ctx.addNotDone('B07', `${B07_LABEL_NAMES[request.label] ?? request.label}：${typeof error?.reason === 'string' && error.reason !== '' ? error.reason : '没有账号'}`)
        continue
      }
      throw error
    }
    ctx.emitVerdict('B07', judgeSensitiveFields({ label: request.label, text: response.bodyText }), request)
  }
}

/** B08：HTTP 入口一次 GET；连接被拒记不适用；跨域 https 跳转只跟同源确认不了落地协议 → 记备注按未命中处理 */
async function runB08(requests, ctx) {
  const request = requests[0]
  let response
  try {
    response = await callSend(ctx.send, request)
  } catch (error) {
    if (classifyError(error) === 'refused') {
      ctx.notApplicable.push({ id: 'B08', reason: '没有明文入口（HTTP 端口未监听，连接被拒）' })
      return
    }
    throw error
  }
  const location = getHeader(response.headers, 'location')
  const verdict = judgeHttpsRedirect({ httpStatus: response.status, location })
  if (verdict.hit) {
    ctx.addFinding('B08', verdict, request)
    return
  }
  ctx.emitVerdict('B08', verdict, request)
  if (REDIRECT_STATUSES.has(response.status)) {
    const resolved = resolveLocation(location, ctx.base ?? request.absoluteUrl)
    const requestHost = hostOf(String(request.absoluteUrl ?? ''))
    if (resolved && requestHost !== null && resolved.host !== requestHost && /^https:$/i.test(resolved.protocol)) {
      ctx.pushNote('B08', request, `HTTP 落地在别的域（${resolved.host}），未跟随（不在本轮授权范围），按 Location 的协议判`)
    }
  }
}
