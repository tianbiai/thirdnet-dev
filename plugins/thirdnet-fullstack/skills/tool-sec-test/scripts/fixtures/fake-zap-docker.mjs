// ============================================================================
// fake-zap-docker.mjs — 测试夹具：有状态的假 Docker（sec-zap 与编排器的单测用，不是可执行脚本）
// ============================================================================
// 模拟 sec-zap.mjs（以及计划 03 后续编排器测试）经 capture 发出的全部 docker 命令面：
// run / exec … curl（ZAP REST）/ logs / rm -f。ZAP REST 按 URL 里的 <组件>/<action|view>/<名字> 查表回答，
// 形状与参数名对照原型 api-log（计划 01 Task 6A-3 的 api-log-r1.txt）与设计 §4「扫描器事实」：
//   core/view/version   前两次回 curl 连接拒绝（exit 7——ZAP 还没绪时的真实形态），之后 {"version":"2.17.1"}
//   replacer/*          addRule 记下 description；view/rules 回刚记下的规则（原型真身：replacement 值不回显）
//   context/action/importContext → {"contextId":"1"}；openapi/action/importUrl → {"Result":"OK"}
//   core/view/urls      依次回固定 7 条 URL 的前 3 / 7 / 7 条——importOpenApi 靠「计数连续两次相同」判定稳定
//   ascan/action/*      enableScanners 记下 ids；view/scanners 按 enabledIds 动态生成（恰好这些 enabled=true，
//                       另加三条恒 false；policyMismatch 时多启用一条 6）；scan → {"scan":"0"}
//   ascan/view/status   依次 50 → 100（neverFinishes 恒 50）
//   core/view/alerts    夹具 zap-alerts-sample.json（每条加 nodeName / wascId / other 冗余键，钉「只留十一个键」）
//   core/view/messages  夹具 zap-messages-sample.json 的 4 条 + 一条合成的 GET /api/manager/auth/info → 200
//                       （受保护端点要能在历史里对上）；tokenInMessages 时在其中一条 requestHeader 里塞
//                       Authorization: Bearer T0K——历史只读请求行，令牌不能因此进 zap-history.txt
//   docker logs         tokenInLogs 时含裸 T0K（sanitizeScannerText 只抹 Bearer 形态与头行，落盘自查才有活干）
// 每次 docker 调用按序记进 order（REST 记 <组件>/<action|view>/<名字>，run / logs / rm 记命令本身），
// 供「先存日志再删容器」「十步 REST 的先后」这类顺序断言用。smallPages 时 alerts / messages 按 start/count
// 小页返回（每页 3 / 2 条），钉住「分页取全」。令牌一律用假值 T0K；URL 树与夹具主机名是
// host.docker.internal:5000（Docker Desktop 形态的占位，不是真实环境）。
// ============================================================================

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const fixture = name => path.join(scriptDir, name)

/** 假 ZAP 的 REST 基址（容器内 curl 的目标，与 sec-zap.mjs 拼的命令一致） */
const ZAP_BASE = 'http://127.0.0.1:8090/JSON/'
/** docker run -d 回的假容器 ID */
const CONTAINER_ID = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'

/** core/view/urls 的固定 7 条：第一条对得上测试端点表的覆盖行，其余是占位路径 */
const FAKE_URLS = Object.freeze([
  'http://host.docker.internal:5000/api/manager/demo/list',
  'http://host.docker.internal:5000/api/manager/demo/detail/12',
  'http://host.docker.internal:5000/api/manager/demo/echo',
  'http://host.docker.internal:5000/api/manager/demo/submit',
  'http://host.docker.internal:5000/api/manager/demo/delete/12',
  'http://host.docker.internal:5000/api/manager/demo/export',
  'http://host.docker.internal:5000/api/manager/demo/schema',
])

/** view/scanners 里恒为 enabled=false 的三条（真身形状：id / enabled 都是字符串） */
const ALWAYS_DISABLED = Object.freeze([
  { id: '40014', enabled: 'false', name: 'Cross Site Scripting (Persistent)', alertThreshold: 'DEFAULT', attackStrength: 'DEFAULT' },
  { id: '40016', enabled: 'false', name: 'Cross Site Scripting (Persistent) - Prime', alertThreshold: 'DEFAULT', attackStrength: 'DEFAULT' },
  { id: '50000', enabled: 'false', name: 'Example Vulnerable App', alertThreshold: 'DEFAULT', attackStrength: 'DEFAULT' },
])

/** capture 的返回形状（与 sec-process.mjs 的 capture 一致） */
function res(ok, code, stdout, stderr = '') {
  return { ok, code, stdout, stderr, timedOut: false }
}

/** 夹具告警 + 三个冗余键（原型真身每条告警还有 nodeName / wascId / other 等键，导出时只该留十一个键）；
 * tokenInAlertAttack 时往第一条告警的 attack 里塞裸假令牌 T0K（钉「候选与落盘同源脱敏」） */
function allAlerts({ tokenInAlertAttack }) {
  const { alerts } = JSON.parse(fs.readFileSync(fixture('zap-alerts-sample.json'), 'utf8'))
  const result = alerts.map(alert => ({ ...alert, nodeName: alert.url, wascId: '33', other: '' }))
  if (tokenInAlertAttack && result.length > 0) result[0] = { ...result[0], attack: `${result[0].attack ?? ''}T0K` }
  return result
}

/** 夹具 4 条消息 + 一条合成消息（受保护端点在历史里要有 200）；tokenInMessages 时塞假令牌头 */
function allMessages({ tokenInMessages }) {
  const { messages } = JSON.parse(fs.readFileSync(fixture('zap-messages-sample.json'), 'utf8'))
  const synthetic = {
    cookieParams: [],
    id: '905',
    note: '',
    requestBody: '',
    requestHeader: 'GET /api/manager/auth/info HTTP/1.1\r\nHost: host.docker.internal:5000\r\n',
    responseBody: '{"ok":true}',
    responseHeader: 'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n',
    rtt: 9,
    tags: {},
    timestamp: 1767225604000,
    type: 1,
  }
  if (tokenInMessages) {
    synthetic.requestHeader = synthetic.requestHeader.replace('\r\nHost:', '\r\nAuthorization: Bearer T0K\r\nHost:')
  }
  return [...messages, synthetic]
}

/** 恰好 hard-limit 条的最小告警 / 消息（paginationExactLimit 用；懒生成一次后缓存）。
 * 钉「恰好 100000 条不算超上限——还能再取一次终止空批正常收尾」的边界（与 sec-zap.mjs 的
 * PAGE_TOTAL_LIMIT 同值；数字硬编码在断言里，夹具只管供给） */
let exactLimitAlertsCache = null
function exactLimitAlerts(total) {
  if (exactLimitAlertsCache === null) {
    exactLimitAlertsCache = []
    for (let i = 0; i < total; i += 1) {
      exactLimitAlertsCache.push({
        pluginId: '0', name: `alert ${i}`, risk: 'Low', confidence: 'Low', url: 'http://host.docker.internal:5000/x',
        method: 'GET', param: '', attack: '', evidence: '', inputVector: 'Query', sourceid: String(i),
      })
    }
  }
  return exactLimitAlertsCache
}
let exactLimitMessagesCache = null
function exactLimitMessages(total) {
  if (exactLimitMessagesCache === null) {
    exactLimitMessagesCache = []
    for (let i = 0; i < total; i += 1) {
      exactLimitMessagesCache.push({
        cookieParams: [], id: String(i), note: '', requestBody: '',
        requestHeader: `GET /x/${i} HTTP/1.1\r\nHost: host.docker.internal:5000\r\n`,
        responseBody: '{}', responseHeader: 'HTTP/1.1 200 OK\r\n', rtt: 1, tags: {}, timestamp: 1767225604000, type: 1,
      })
    }
  }
  return exactLimitMessagesCache
}

/** docker logs 的假输出：tokenInLogs 时一行 Bearer 形态（sanitize 抹得掉）+ 一行裸令牌（抹不掉，留给落盘自查） */
function logsText({ tokenInLogs }) {
  const lines = [
    '[main] ZAP 2.17.1 started.',
    tokenInLogs
      ? '[main] Loaded replacer rule: description=sec-scan matchString=Authorization replacement=Bearer T0K'
      : '[main] Loaded replacer rule: description=sec-scan',
    tokenInLogs
      ? '[main] Replacer rule replacement cached: T0K'
      : '[main] Context imported.',
    '[main] Active scan finished.',
  ]
  return `${lines.join('\n')}\n`
}

/**
 * 有状态的假 Docker。options：
 *   tokenInLogs     docker logs 里含假令牌 T0K（一行 Bearer 形态、一行裸值）
 *   tokenInMessages 在合成消息的 requestHeader 里塞 Authorization: Bearer T0K
 *   tokenInAlertAttack 第一条告警的 attack 里塞裸假令牌 T0K（钉「候选与 zap-alerts.json 同源脱敏」）
 *   paginationStuck alerts / messages 分页不前进（恒回同一非空批）——分页取全的硬上限应抛 ZAP_API
 *   paginationExactLimit alerts / messages 恰好返回这么多条（然后空批终止）——钉「恰好到硬上限不算超」的边界
 *   policyMismatch  ascan/view/scanners 在规则集之外多启用一条 6（策略验证应抛 ZAP_POLICY）
 *   neverFinishes   ascan/view/status 恒 50（扫描到 deadline 也到不了 100）
 *   neverReady      core/view/version 恒连接拒绝（ZAP 到 deadline 也不就绪）
 *   startFails      docker run 失败（容器起不来）
 *   importsNothing  core/view/urls 恒空（导入 0 个 URL）
 *   urlsKeepChanging core/view/urls 每次多一条且永不稳定（importOpenApi 的 deadline 路径）
 *   smallPages      alerts / messages 按 start/count 小页返回（每页 3 / 2 条，钉「分页取全」）
 *   containerGone   docker rm -f 回「No such container」（stopContainer 应仍算成功）
 * 返回 { capture, order, enabledIds, state }：capture 就是 captureImpl 的替身；order 是调用序；
 * enabledIds 是 enableScanners 记下的 id（就地更新，引用始终有效）。
 */
export function fakeDocker(options = {}) {
  const {
    tokenInLogs = false,
    tokenInMessages = false,
    tokenInAlertAttack = false,
    paginationStuck = false,
    paginationExactLimit = 0,
    policyMismatch = false,
    neverFinishes = false,
    neverReady = false,
    startFails = false,
    importsNothing = false,
    urlsKeepChanging = false,
    smallPages = false,
    containerGone = false,
  } = options
  const state = {
    started: false,
    containerName: null,
    versionCalls: 0,
    urlsCalls: 0,
    statusCalls: 0,
    enabledIds: [],
    replacerDescriptions: [],
    order: [],
  }

  /** 一条 ZAP REST 的查表回答；key 是 <组件>/<action|view>/<名字>（去尾斜杠） */
  function handleZapApi(key, query, form) {
    switch (key) {
      case 'core/view/version': {
        state.versionCalls += 1
        if (neverReady || state.versionCalls <= 2) {
          return res(false, 7, '', 'curl: (7) Failed to connect to 127.0.0.1 port 8090: Connection refused')
        }
        return res(true, 0, '{"version":"2.17.1"}\n200')
      }
      case 'replacer/action/addRule': {
        if (typeof form.description === 'string') state.replacerDescriptions.push(form.description)
        return res(true, 0, '{"Result":"OK"}\n200')
      }
      case 'replacer/view/rules': {
        const rules = state.replacerDescriptions.map(description => ({
          description, matchType: 'REQ_HEADER', matchString: 'Authorization', enabled: 'true',
        }))
        return res(true, 0, `${JSON.stringify({ rules })}\n200`)
      }
      case 'context/action/importContext':
        return res(true, 0, '{"contextId":"1"}\n200')
      case 'openapi/action/importUrl':
        return res(true, 0, '{"Result":"OK"}\n200')
      case 'core/view/urls': {
        state.urlsCalls += 1
        if (importsNothing) return res(true, 0, '{"urls":[]}\n200')
        if (urlsKeepChanging) {
          const take = 3 + state.urlsCalls - 1 // 第一次 3 条，之后每次多一条——计数永不稳定（超出固定列表的用占位路径补）
          const urls = []
          for (let i = 0; i < take; i += 1) urls.push(FAKE_URLS[i] ?? `http://host.docker.internal:5000/api/manager/demo/extra/${i}`)
          return res(true, 0, `${JSON.stringify({ urls })}\n200`)
        }
        const take = state.urlsCalls === 1 ? 3 : FAKE_URLS.length
        return res(true, 0, `${JSON.stringify({ urls: FAKE_URLS.slice(0, take) })}\n200`)
      }
      case 'ascan/action/addScanPolicy':
      case 'ascan/action/disableAllScanners':
      case 'ascan/action/setScannerAlertThreshold':
      case 'ascan/action/setScannerAttackStrength':
        return res(true, 0, '{"Result":"OK"}\n200')
      case 'ascan/action/enableScanners': {
        // enableScanners 在真实配方里是 GET——ids 在查询串里；表单形态（有体时）也兼容着读
        const rawIds = typeof form.ids === 'string' ? form.ids : (query.get('ids') ?? '')
        const ids = rawIds.split(',').filter(Boolean)
        state.enabledIds.splice(0, state.enabledIds.length, ...ids)
        return res(true, 0, '{"Result":"OK"}\n200')
      }
      case 'ascan/view/scanners': {
        const scanners = state.enabledIds.map(id => ({
          id, enabled: 'true', name: `Scanner ${id}`, alertThreshold: 'MEDIUM', attackStrength: 'MEDIUM',
        }))
        if (policyMismatch) {
          scanners.push({ id: '6', enabled: 'true', name: 'Path Traversal', alertThreshold: 'DEFAULT', attackStrength: 'DEFAULT' })
        }
        scanners.push(...ALWAYS_DISABLED.map(item => ({ ...item })))
        return res(true, 0, `${JSON.stringify({ scanners })}\n200`)
      }
      case 'ascan/action/scan':
        return res(true, 0, '{"scan":"0"}\n200')
      case 'ascan/view/status': {
        state.statusCalls += 1
        const status = neverFinishes || state.statusCalls < 2 ? '50' : '100'
        return res(true, 0, `{"status":"${status}"}\n200`)
      }
      case 'core/view/alerts': {
        const start = paginationStuck ? 0 : Number(query.get('start') ?? 0) || 0
        const count = Number(query.get('count') ?? 1000) || 1000
        if (paginationExactLimit > 0) {
          const alerts = exactLimitAlerts(paginationExactLimit).slice(start, start + count)
          return res(true, 0, `${JSON.stringify({ alerts })}\n200`)
        }
        const size = smallPages ? Math.min(count, 3) : count
        return res(true, 0, `${JSON.stringify({ alerts: allAlerts({ tokenInAlertAttack }).slice(start, start + size) })}\n200`)
      }
      case 'core/view/messages': {
        const start = paginationStuck ? 0 : Number(query.get('start') ?? 0) || 0
        const count = Number(query.get('count') ?? 500) || 500
        if (paginationExactLimit > 0) {
          const messages = exactLimitMessages(paginationExactLimit).slice(start, start + count)
          return res(true, 0, `${JSON.stringify({ messages })}\n200`)
        }
        const size = smallPages ? Math.min(count, 2) : count
        return res(true, 0, `${JSON.stringify({ messages: allMessages({ tokenInMessages }).slice(start, start + size) })}\n200`)
      }
      default:
        return res(false, 0, `{"code":"bad_action","message":"fake: ${key}"}\n400`)
    }
  }

  const capture = async (command, args) => {
    if (command !== 'docker') return res(false, 1, '', `fake: 未知命令 ${command}`)
    const head = args[0]
    if (head === 'run') {
      state.order.push('run')
      if (startFails) {
        return res(false, 125, '', 'docker: Error response from daemon: Conflict. The container name is already in use')
      }
      const nameAt = args.indexOf('--name')
      state.containerName = nameAt >= 0 ? args[nameAt + 1] : 'fake-container'
      state.started = true
      return res(true, 0, CONTAINER_ID)
    }
    if (head === 'exec') {
      const urlArg = args.find(arg => typeof arg === 'string' && arg.startsWith(ZAP_BASE))
      if (urlArg === undefined) return res(false, 1, '', 'fake: exec 里没有 ZAP API 的 URL')
      const cut = urlArg.indexOf('?')
      const key = urlArg.slice(ZAP_BASE.length, cut >= 0 ? cut : undefined).replace(/\/+$/, '')
      const query = new URLSearchParams(cut >= 0 ? urlArg.slice(cut + 1) : '')
      const form = {}
      for (let i = 0; i < args.length; i += 1) {
        if (args[i] !== '--data-urlencode' || typeof args[i + 1] !== 'string') continue
        const item = args[i + 1]
        const eq = item.indexOf('=')
        if (eq > 0) {
          form[item.slice(0, eq)] = item.slice(eq + 1)
        } else {
          const at = item.indexOf('@')
          if (at > 0) form[item.slice(0, at)] = `<FROM-FILE:${item.slice(at + 1).split('/').pop()}>`
        }
      }
      state.order.push(key)
      return handleZapApi(key, query, form)
    }
    if (head === 'logs') {
      state.order.push('logs')
      if (!state.started) return res(false, 1, '', `Error response from daemon: No such container: ${args[1] ?? ''}`)
      return res(true, 0, logsText({ tokenInLogs }))
    }
    if (head === 'rm') {
      state.order.push('rm')
      if (containerGone || !state.started) {
        return res(false, 1, '', `Error response from daemon: No such container: ${args.at(-1) ?? ''}`)
      }
      return res(true, 0, state.containerName ?? '')
    }
    return res(false, 1, '', `fake: 未知 docker 子命令 ${head}`)
  }

  return { capture, order: state.order, enabledIds: state.enabledIds, state }
}

/** 假时钟：now() 每次调用前进 10 秒（不真等），配 sleep: async () => {} 用——deadline 循环在假时间里有界 */
export function makeClock() {
  let current = 0
  return () => {
    current += 10_000
    return current
  }
}
