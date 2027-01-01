// ============================================================================
// sec-orchestrator.mjs — tool-sec-test 的唯一 CLI 入口：参数解析与子命令接线
// ============================================================================
// 判定 / 解析 / 渲染都在纯函数模块里（sec-target / sec-scope / sec-process / sec-probe），本文件只做接线：
//   参数     parseArgs——命令、项目根与选项；用法不对抛 SecError('USAGE')；--run-id 有字符白名单
//            （运行目录是 <运行根>/sec/<runId> 直接拼出来的，runDir 不清洗）
//   候选     targetSources——读 launchSettings / Vite 配置 / .env* / e2e/target.json；orderCandidates——定探活顺序
//   底座     e2eOrchestratorPath / orchestratorPorts——起 flow-test 的 detect 看已起环境的端口；
//            spawn 不传 env（capture 的 env 是整个替换、不继承），没有 Admin 解决方案根就不起
//   门       targetCommand——探活选目标 → classifyTarget → 测试库（every）→ 授权 → buildScope → 过门才写 scope.json
//   预检     detectCommand——候选发现（与 target 共用 discoverTargets）+ sec-target 的 detectTools 工具探测；
//            只读：不写 scope、不建运行目录，blocking 只有「没有可达目标」一项
//   探测     probeCommand——AI 清单探测的发包口：requireScope（need 按请求性质与凭据文件的 loginPath 算）
//            → Session 登录与请求（令牌只进脚本内存）→ 审计脱敏追加 audit.jsonl、写类带 --created 记
//            created.json（条目带从创建响应取的对象 ID）
//   基线     baselineCommand——requireScope → 端点表（框架 + 项目两份权限矩阵 ∪ --endpoints-file）→
//            planBaselineProbes → 有账号就登录一次（令牌只进内存）→ executeBaseline 经 makeSender 发包
//            （白名单先于一切、限速、审计脱敏、不经写闸——裁定 R6）→ baseline.json / baseline.md，
//            发现与覆盖行按裁定 R3 幂等并入 findings.json / coverage.json
//   依赖     depsCommand——不碰实例、不调 requireScope，运行目录自建；npm audit（全量 + --omit=dev）与
//            dotnet package list 的解析 / 分类在 sec-deps，发现与覆盖的 D01 行按裁定 R3 幂等并入
//            findings.json / coverage.json（只替换 id 'D01' 的行，B 探针与其它手段的行不动）
//   报告     reportCommand——requireScope（need read）→ findings.json / coverage.json（缺视为空）→
//            --conclusion-file（可选）覆盖 status 与 note（内存）→ validateFindings 过了才写回（幂等）→
//            coverage 的
//            not_done 换算成未执行 → conclude（sec-report）→ writeReport 出 security-report.md / .json；
//            P3 退 0、非 P3 退 1，报告不写本机绝对路径（目标 URL 例外）；cleanup.json 在就把残留摘要
//            摘进 meta.cleanupLeftovers（第 7 节末尾），不在保持占位文案
//   清理     cleanupCommand——scope.json 在就 requireScope（need read），不在记 null（进程 / 容器 / 产物
//            照清、数据项进残留）→ planCleanup 出四类计划（容器 / 进程 / 数据 / 产物，判定在 sec-cleanup）→
//            docker ps 按「ID 名字」逐行核对、名字与本轮 sec-<runId> 全等的才 rm → 数据项要以 A（没有就第一个可用
//            别名）登录一次、经 Session 发删除（令牌只进内存、审计脱敏追加）→ executeCleanup → 写
//            cleanup.md / cleanup.json；有 failed 退 1，门拦 / 用法错退 2
//   扫描     scanCommand——requireScope（need read）→ 工具门（不需要令牌；文案固定）→ 端点表与排除集合
//            （loadEndpointRows + deriveExcludePaths，ops-secret 只导入不打）→ 有至少一个工具过门才登录
//            （令牌只在内存里交给 runZapScan 写 zap-mount/repl.txt 与 writeNucleiHeader 写 hdr-nuclei.txt，
//            判定与原因文案照 baselineCommand）→ ZAP 经 runZapScan（ZAP_API / ZAP_POLICY 在它内部转成
//            failed，不冒泡）→ nuclei 经 runNuclei（有令牌先写头文件，ZAP 被跳过时也要写）→ findings /
//            coverage / scan.json / scan.md 幂等并入（原因 / 备注统一过 maskLocalPaths——失败原因常带本机
//            绝对路径，交接产物不写）；skipped / incomplete / failed 都不是 CLI 错误——
//            除用法 / 门的问题退 2 外一律退 0，report 据此给 P1；report 读 scan.json 经 scannerLines 填
//            meta.scanners（「扫描器与版本」一行，不在保持占位文案）
//   提醒     ignoreWarning——运行根落在仓库里而 .gitignore 没盖住时提醒一句（不替用户改忽略规则）
// 子命令按计划分阶段实现（IMPLEMENTED_COMMANDS）；未实现的解析照常、执行时退 2 提示尚未实现。
// 退出码：0 完成；1 完成但有发现或未执行；2 用法错误或被门拦（stdout 一行 JSON { code, message, … }）。
// ============================================================================

import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SecError, buildScope, defaultAuthorization, readScope, requireScope, runDir, runRoot, writeScope } from './sec-scope.mjs'
import { candidateTargets, classifyTarget, detectProject, detectTools, isolatedRuntimeOf, isTestDatabaseName, probeHttp, readDatabaseNamesFromSettings } from './sec-target.mjs'
import { capture, isAlive, killProcessTree, listListeningPorts, newRunId } from './sec-process.mjs'
import { DEFAULT_LOGIN_PATH, RateLimiter, Session, assertTargetAllowed, isLoginPath, loadCredentials, maskText, sanitizeEntry } from './sec-probe.mjs'
import { CATEGORY_OF, PROBE_IDS, executeBaseline, loadEndpointRows, mergeEndpointRows, planBaselineProbes, renderBaselineMarkdown } from './sec-baseline-probes.mjs'
import { DEPS_CATEGORY, classifyDependencyFindings, renderDepsMarkdown, runDependencyScans } from './sec-deps.mjs'
import { CONCLUSION_NOTE_FIELD, conclude, countFindings, notDoneFromCoverage, validateFindings, writeReport } from './sec-report.mjs'
import { CONTAINER_ID_PATTERN, RESIDUE_KINDS, executeCleanup, planCleanup, processStartedAt, renderCleanupMarkdown } from './sec-cleanup.mjs'
import { DEFAULT_ZAP_RULES, deriveExcludePaths, expected401For, maskLocalPaths } from './sec-scanner-adapters.mjs'
import { proposeSeverity } from './sec-severity.mjs'
import { runNuclei } from './sec-nuclei.mjs'
import { runZapScan, writeNucleiHeader } from './sec-zap.mjs'

// ----------------------------------------------------------------------------
// 参数解析
// ----------------------------------------------------------------------------

/** CLI 契约（SKILL.md「编排器速查」同款）：命令 → 它认的选项；表外的命令与选项都是用法错误 */
const COMMAND_OPTIONS = {
  detect: [],
  target: ['--url', '--authorization-file', '--credentials-file', '--run-id'],
  baseline: ['--run-id', '--endpoints-file'],
  deps: ['--run-id'],
  probe: ['--run-id', '--as', '--method', '--path', '--body-file', '--created', '--read-only', '--max-body-chars'],
  report: ['--run-id', '--conclusion-file'],
  cleanup: ['--run-id'],
  scan: ['--run-id', '--only', '--zap-rules', '--zap-timeout', '--nuclei-timeout'],
}

/** 布尔开关（后面不跟值）；其余选项都跟一个值 */
const BOOLEAN_FLAGS = new Set(['--created', '--read-only'])

/** 选项旗标 → options 里的键 */
const FLAG_TO_OPTION = {
  '--url': 'url',
  '--authorization-file': 'authorizationFile',
  '--credentials-file': 'credentialsFile',
  '--run-id': 'runId',
  '--endpoints-file': 'endpointsFile',
  '--as': 'as',
  '--method': 'method',
  '--path': 'path',
  '--body-file': 'bodyFile',
  '--created': 'created',
  '--read-only': 'readOnly',
  '--max-body-chars': 'maxBodyChars',
  '--conclusion-file': 'conclusionFile',
  '--only': 'only',
  '--zap-rules': 'zapRules',
  '--zap-timeout': 'zapTimeout',
  '--nuclei-timeout': 'nucleiTimeout',
}

/** CLI 契约里不带方括号的选项是必需的：命令 → 必需的 options 键 */
const REQUIRED_OPTIONS = {
  baseline: ['runId'],
  deps: ['runId'],
  probe: ['runId', 'as', 'method', 'path'],
  report: ['runId'],
  cleanup: ['runId'],
  scan: ['runId'],
}

/** --zap-rules 的取值：逗号分隔的规则号（每位 1–6 位数字）——写错在起容器之前就拦下，别等到策略验证才失败 */
const ZAP_RULES_PATTERN = /^\d{1,6}(,\d{1,6})*$/

/** 报必需选项缺失时点名的旗标 */
const OPTION_FLAG_OF = { runId: '--run-id', as: '--as', method: '--method', path: '--path' }

/** --run-id 的白名单：不拦会把 scope.json 经 runDir 拼到运行根之外 */
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/**
 * 命令行参数 → { command, projectRoot, options }。未知命令 / 未知选项 / 缺值 / 缺项目根 / 缺必需选项 /
 * --run-id 越界都抛 SecError('USAGE')。布尔开关记 true；同一选项给了多次以后面的为准。
 */
export function parseArgs(argv) {
  const args = Array.isArray(argv) ? argv : []
  const [command, projectRoot] = args
  if (typeof command !== 'string' || !(command in COMMAND_OPTIONS)) {
    throw new SecError('USAGE', `未知命令：${String(command ?? '')}（可用：${Object.keys(COMMAND_OPTIONS).join('、')}）`)
  }
  if (typeof projectRoot !== 'string' || !projectRoot.trim()) throw new SecError('USAGE', '缺少项目根')
  const allowed = COMMAND_OPTIONS[command]
  const options = {}
  for (let i = 2; i < args.length; i++) {
    const flag = args[i]
    const key = FLAG_TO_OPTION[flag]
    if (key === undefined || !allowed.includes(flag)) {
      throw new SecError('USAGE', `${command} 不认选项 ${flag}（可用：${allowed.length > 0 ? allowed.join('、') : '无'}）`)
    }
    if (BOOLEAN_FLAGS.has(flag)) {
      options[key] = true
      continue
    }
    const value = args[++i]
    if (typeof value !== 'string' || value === '') throw new SecError('USAGE', `选项缺值：${flag}`)
    options[key] = value
  }
  if (options.runId !== undefined && !RUN_ID_PATTERN.test(options.runId)) {
    throw new SecError('USAGE', `--run-id 只能是字母或数字开头、只含字母数字下划线连字符、最长 64 个字符：${options.runId}`)
  }
  for (const key of REQUIRED_OPTIONS[command] ?? []) {
    if (options[key] === undefined) throw new SecError('USAGE', `${command} 缺少必需选项 ${OPTION_FLAG_OF[key]}`)
  }
  // scan 的取值校验（都抛 USAGE；分钟数转成 number 存进 options，其它选项照旧是字符串）
  if (command === 'scan') {
    if (options.only !== undefined && options.only !== 'zap' && options.only !== 'nuclei') {
      throw new SecError('USAGE', `--only 只能是 zap 或 nuclei：${options.only}`)
    }
    for (const [key, flag] of [['zapTimeout', '--zap-timeout'], ['nucleiTimeout', '--nuclei-timeout']]) {
      if (options[key] === undefined) continue
      const text = String(options[key])
      const minutes = /^\d+$/.test(text) ? Number(text) : NaN
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) {
        throw new SecError('USAGE', `${flag} 必须是 1–180 的整数（分钟）：${options[key]}`)
      }
      options[key] = minutes
    }
    if (options.zapRules !== undefined && !ZAP_RULES_PATTERN.test(options.zapRules)) {
      throw new SecError('USAGE', `--zap-rules 只能是逗号分隔的扫描器规则号（1–6 位数字）：${options.zapRules}`)
    }
  }
  return { command, projectRoot, options }
}

// ----------------------------------------------------------------------------
// 底座编排器（flow-test 的 detect）
// ----------------------------------------------------------------------------

/** flow-test 编排器的位置：skillsDir 是本插件 skills/ 目录（scripts/ 上两级） */
export function e2eOrchestratorPath(skillsDir) {
  return path.join(String(skillsDir ?? ''), 'flow-test', 'scripts', 'e2e-orchestrator.mjs')
}

/** detect 要把项目看一遍（目录树不小），给足到时 */
const BASE_DETECT_TIMEOUT_MS = 30000

/**
 * 起底座 detect 并解析 stdout 的 JSON 对象；起不了 / 不是 JSON 对象都返回 null。capture 的 env 参数不传
 * （它是整个替换、不继承父进程，传了会丢 PATH）。
 */
async function baseDetectOutput(captureImpl, skillsDir, adminSolutionRoot) {
  if (typeof adminSolutionRoot !== 'string' || !adminSolutionRoot.trim()) return null
  const result = await captureImpl(process.execPath, [e2eOrchestratorPath(skillsDir), 'detect', adminSolutionRoot], { timeoutMs: BASE_DETECT_TIMEOUT_MS })
  if (!result?.ok) return null
  try {
    const data = JSON.parse(result.stdout)
    return data !== null && typeof data === 'object' && !Array.isArray(data) ? data : null
  } catch {
    return null
  }
}

/** detect 输出里的 env.ports 原样取（条目只有 name 与 port）；没有 / 不是数组都是 [] */
function portsOfDetect(detectOutput) {
  const ports = detectOutput?.env?.ports
  return Array.isArray(ports) ? ports : []
}

/**
 * 底座已起环境的端口：spawn detect、解析 env.ports 原样返回——条目只有 { name, port }，没有 url、没有前端标记。
 * adminSolutionRoot 为 null（没有 Admin 解决方案根）时不起底座、直接返回 []；起不了 / 解析不了同样 []。
 */
export async function orchestratorPorts(skillsDir, adminSolutionRoot, { captureImpl = capture } = {}) {
  return portsOfDetect(await baseDetectOutput(captureImpl, skillsDir, adminSolutionRoot))
}

// ----------------------------------------------------------------------------
// 目标来源与候选顺序
// ----------------------------------------------------------------------------

/** .env 系文件的读取顺序：后面的覆盖前面的（与 Vite loadEnv 的优先级一致） */
const DOTENV_NAMES = ['.env', '.env.local', '.env.development', '.env.development.local']
/** Vite 配置文件名 */
const VITE_CONFIG_FILE = /^vite\.config\.(m?js|m?ts)$/i
/** 找前端目录时不进的目录（编译产物、测试底座、依赖、产物报告）；隐藏目录另按名字以点开头跳过 */
const SCAN_SKIP = new Set(['bin', 'obj', 'e2e', 'node_modules', 'testing', 'dist', 'Properties', 'test-results', 'playwright-report'])

/** 读一个文本文件；不在 / 读不了都是 null */
function readTextOrNull(file, existsSync, readFileSync) {
  if (typeof file !== 'string' || !existsSync(file)) return null
  try {
    return String(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** 目录里有没有 Vite 配置 */
function hasViteConfig(dir, readdirSync) {
  try {
    return readdirSync(dir).some(name => VITE_CONFIG_FILE.test(String(name)))
  } catch {
    return false
  }
}

/**
 * 自己找管理后台前端目录：惯例位置 <项目根>/frontend/web 优先；其余在项目根两层内按名字序广度优先找一个带
 * vite.config.* 的目录（小程序目录按惯例名跳过——target 应是管理后台，它的 /api 代理才是要判的东西）。
 */
function findWebDir(root, readdirSync) {
  const preferred = path.join(root, 'frontend', 'web')
  if (hasViteConfig(preferred, readdirSync)) return preferred
  let level = [root]
  for (let depth = 0; depth < 2; depth++) {
    const next = []
    for (const dir of level) {
      let entries
      try {
        entries = readdirSync(dir).map(String).sort()
      } catch {
        continue
      }
      for (const name of entries) {
        if (name.startsWith('.') || name === 'minigram' || SCAN_SKIP.has(name)) continue
        const child = path.join(dir, name)
        if (hasViteConfig(child, readdirSync)) return child
        next.push(child)
      }
    }
    level = next
  }
  return null
}

/**
 * target 的输入从项目配置里来（只读，不发请求、不起进程）：
 *   launchSettings <backendDir>/Properties/launchSettings.json 的文本
 *   targetJson     <adminSolutionRoot>/e2e/target.json 的文本
 *   webDir         管理后台前端目录（绝对路径）：底座 detect 输出的 layout.web（相对项目根）优先，没有就自己找
 *   vite / dotenvs webDir 里的 Vite 配置与 .env 系文本（顺序见 DOTENV_NAMES）
 * 文件系统的三个同步函数可注入（默认 fs）；读不到的都是 null / 空数组，不抛错。
 * @returns {{ launchSettings: string|null, vite: string|null, dotenvs: string[], targetJson: string|null, webDir: string|null }}
 */
export function targetSources(projectRoot, { detectOutput = null, existsSync = fs.existsSync, readdirSync = fs.readdirSync, readFileSync = fs.readFileSync } = {}) {
  const project = detectProject(projectRoot, { existsSync, readdirSync, readFileSync })
  const launchSettings = readTextOrNull(project.backendDir === null ? null : path.join(project.backendDir, 'Properties', 'launchSettings.json'), existsSync, readFileSync)
  const targetJson = project.adminSolutionRoot === null ? null : readTextOrNull(path.join(project.adminSolutionRoot, 'e2e', 'target.json'), existsSync, readFileSync)
  const fromDetect = typeof detectOutput?.layout?.web === 'string' && detectOutput.layout.web.trim()
    ? path.resolve(String(detectOutput.projectRoot ?? path.resolve(String(projectRoot ?? ''))), detectOutput.layout.web)
    : null
  const webDir = fromDetect ?? findWebDir(path.resolve(String(projectRoot ?? '')), readdirSync)
  const vite = webDir === null ? null : (() => {
    let names
    try {
      names = readdirSync(webDir).map(String)
    } catch {
      return null
    }
    const hit = names.find(name => VITE_CONFIG_FILE.test(name))
    return hit === undefined ? null : readTextOrNull(path.join(webDir, hit), existsSync, readFileSync)
  })()
  const dotenvs = webDir === null ? [] : DOTENV_NAMES.map(name => readTextOrNull(path.join(webDir, name), existsSync, readFileSync)).filter(text => text !== null)
  return { launchSettings, vite, dotenvs, targetJson, webDir }
}

/** URL 的端口：写了的取它；没写按 scheme 补默认（80 / 443）再比。解析不了返回 null */
function urlPort(url) {
  try {
    const parsed = new URL(url)
    if (parsed.port !== '') return Number(parsed.port)
    return parsed.protocol === 'https:' ? 443 : 80
  } catch {
    return null
  }
}

/** URL 的 origin；解析不了返回 null */
function urlOrigin(url) {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * 探活顺序，返回顺序即探活顺序（规则出处：references/target-and-authorization.md 第 1–2 节）：
 *   --url 给了  只有它一条（source 'user'）；端口与 Vite dev server 的相同（默认端口补齐后比）就是那台 dev
 *              server——frontend true、proxyTarget 取 Vite 候选的（含哨兵 'unknown'），不按直连算
 *   没给        底座条目只取 name 为「后端」的（直连后端、排最前——底座已起的环境最准）；其后 launchSettings /
 *              targetJson 条目；Vite 条目（前端）排最后。端口与 Vite 条目相同的非 Vite 条目是同一台 dev server，
 *              去掉（Vite 条目带着代理目标）。底座其余条目（管理后台 / 小程序 / 桩 / 数据库）不当候选：它们不是
 *              后端、代理又不明，当成直连会绕过授权两问
 * @returns {Array<{ url: string, source: string, frontend: boolean, proxyTarget: string|null }>}
 */
export function orderCandidates({ url = null, orchestratorPorts = [], launchSettings = null, vite = null, dotenvs = [], targetJson = null } = {}) {
  const discovered = candidateTargets({ launchSettings, vite, dotenvs, targetJson, orchestratorPorts: [] })
  const viteEntry = discovered.find(entry => entry.source === 'vite') ?? null
  const given = typeof url === 'string' ? url.trim() : ''
  if (given) {
    const sameDevServer = viteEntry !== null && urlPort(given) !== null && urlPort(given) === urlPort(viteEntry.url)
    return [{ url: given, source: 'user', frontend: sameDevServer, proxyTarget: sameDevServer ? viteEntry.proxyTarget : null }]
  }
  const fromBase = []
  for (const entry of Array.isArray(orchestratorPorts) ? orchestratorPorts : []) {
    if (entry?.name !== '后端') continue
    const candidate = candidateTargets({ orchestratorPorts: [entry] })[0]
    if (candidate !== undefined) fromBase.push(candidate)
  }
  const devServerPort = viteEntry === null ? null : urlPort(viteEntry.url)
  const kept = [...fromBase, ...discovered.filter(entry => entry.source !== 'vite')]
    .filter(entry => devServerPort === null || urlPort(entry.url) !== devServerPort)
  return viteEntry === null ? kept : [...kept, viteEntry]
}

// ----------------------------------------------------------------------------
// 授权文件 / 凭据文件
// ----------------------------------------------------------------------------

/** scope.json 的 accounts 只认这三个别名（共享类型的规定）；凭据文件里别的键不进 scope */
const ACCOUNT_ALIASES = ['A', 'B', 'low']

/** 读一个必须是 JSON 对象的文件；读不了 / 不是合法 JSON / 不是对象都抛 SecError('USAGE') 并点名文件。
 *  报错只点名文件、不带原始错误文本：解析器的报错会回显输入开头的一段字符（凭据文件开头是口令就泄漏了），
 *  fs 的报错里也有路径细节——message 里的文件路径已经是用户自己给的，够定位了。 */
function readJsonObjectFile(file, label) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    throw new SecError('USAGE', `${label}读不了（${file}）`)
  }
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new SecError('USAGE', `${label}不是合法 JSON（${file}）`)
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new SecError('USAGE', `${label}不是 JSON 对象（${file}）`)
  }
  return data
}

/** --authorization-file → Decision；没给是 {}（全 false——非回环目标会由此得到 NOT_AUTHORIZED） */
function readDecision(file) {
  if (file === undefined || file === null || file === '') return {}
  return readJsonObjectFile(file, '授权文件')
}

/**
 * --credentials-file → { accounts, credentialsFile, droppedAliases }：文件里的 userName / password 一概不读出，
 * 只把别名（A / B / low）投影成 [{ alias, source: 'user' }]，路径记进 credentialsFile；名单外的别名不进 scope，
 * 键名（不带值）记进 droppedAliases 供 notes 提醒；没给是 { accounts: [], credentialsFile: null, droppedAliases: [] }。
 * 文件格式支持 { accounts: { A: {…}, … } } 与 { accounts: [{ alias: 'A' }, …] } 两种。
 */
function readAccounts(file) {
  if (file === undefined || file === null || file === '') return { accounts: [], credentialsFile: null, droppedAliases: [] }
  const data = readJsonObjectFile(file, '凭据文件')
  const entries = data.accounts
  let accounts = []
  let droppedAliases = []
  if (Array.isArray(entries)) {
    const objects = entries.filter(entry => entry !== null && typeof entry === 'object' && !Array.isArray(entry))
    accounts = objects
      .filter(entry => ACCOUNT_ALIASES.includes(entry?.alias))
      .map(entry => ({ alias: entry.alias, source: 'user' }))
    droppedAliases = objects
      .filter(entry => !ACCOUNT_ALIASES.includes(entry?.alias) && typeof entry?.alias === 'string' && entry.alias !== '')
      .map(entry => entry.alias)
  } else if (entries !== null && typeof entries === 'object') {
    accounts = ACCOUNT_ALIASES
      .filter(alias => entries[alias] !== null && typeof entries[alias] === 'object')
      .map(alias => ({ alias, source: 'user' }))
    droppedAliases = Object.keys(entries).filter(key => !ACCOUNT_ALIASES.includes(key))
  }
  return { accounts, credentialsFile: String(file), droppedAliases }
}

// ----------------------------------------------------------------------------
// 忽略规则提醒
// ----------------------------------------------------------------------------

/** 目录下 .gitignore 的文本；没有 / 读不了都是空串 */
function gitignoreText(dir, existsSync, readFileSync) {
  return readTextOrNull(path.join(String(dir), '.gitignore'), existsSync, readFileSync) ?? ''
}

/** 一条 .gitignore 规则盖不盖得住相对路径（posix 分隔）：目录规则带尾斜杠也认；单星不跨目录分隔符、双星才跨
 *  （git 的通配语义——单星跨了会把嵌套路径错判成已盖住、漏提醒）；取反规则不认（保守方向：宁可多提醒） */
function coversPath(relPosix, text) {
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith('!')) continue
    const pattern = line.replace(/^\/+/, '').replace(/\/+$/, '')
    if (!pattern) continue
    if (pattern.includes('*')) {
      const source = pattern.split('**').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('.*')
      if (new RegExp(`^${source}(/|$)`).test(relPosix)) return true
    } else if (relPosix === pattern || relPosix.startsWith(`${pattern}/`)) {
      return true
    }
  }
  return false
}

/**
 * 运行根落在仓库里（kind 为 e2e / testing）而 projectRoot 的 .gitignore 与运行根上一级的 .gitignore 都没盖住
 * 它的相对路径时，返回一句提醒；盖住了、kind 是 home（仓库外）、或运行根本不在 projectRoot 下面，都是 null。
 */
export function ignoreWarning({ kind, root, projectRoot, existsSync = fs.existsSync, readFileSync = fs.readFileSync } = {}) {
  if (kind !== 'e2e' && kind !== 'testing') return null
  const base = path.resolve(String(projectRoot ?? ''))
  const runtime = path.resolve(String(root ?? ''))
  const rel = path.relative(base, runtime)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  const covered = coversPath(rel.split(path.sep).join('/'), gitignoreText(base, existsSync, readFileSync))
    || coversPath(path.relative(path.dirname(runtime), runtime).split(path.sep).join('/'), gitignoreText(path.dirname(runtime), existsSync, readFileSync))
  return covered ? null : `运行根 ${runtime} 未被忽略规则盖住，报告可能入库`
}

// ----------------------------------------------------------------------------
// target 子命令
// ----------------------------------------------------------------------------

/** 与 sec-target 候选的哨兵同值：有代理这回事而目标解不出——classifyTarget 据此按 viaRemoteProxy（非回环）处理 */
const UNRESOLVED_PROXY_TARGET = 'unknown'

/** 监听清单里目标端口的进程名；端口不在清单里或取不到名字都返回 null（classifyTarget 会按非回环处理——取不到就是要问） */
function listenerProcessOf(rows, port) {
  if (port === null) return null
  const hit = (Array.isArray(rows) ? rows : []).find(row => Number(row?.port) === port)
  return typeof hit?.process === 'string' && hit.process.trim() !== '' ? hit.process : null
}

/** 监听进程名（去扩展名、小写）是不是以 node 开头——Vite / uni-app 的 dev server 都是 node 在听 */
function isNodeProcess(name) {
  if (typeof name !== 'string' || name.trim() === '') return false
  const base = name.trim().toLowerCase()
  const dot = base.lastIndexOf('.')
  return (dot > 0 ? base.slice(0, dot) : base).startsWith('node')
}

/**
 * 环境标注（'Development' | 'Production' | 'unknown'）：只从选中候选所属的 launchSettings profile 的
 * ASPNETCORE_ENVIRONMENT 读；值不是这两个字面量（Staging 之类）、profile 对不上、候选不是 launchSettings 来源，
 * 都记 'unknown'——不猜。它只决定报告里的环境标注，不决定授权。
 */
function launchSettingsEnvironment(launchSettingsText, chosen) {
  if (chosen.source !== 'launchSettings') return 'unknown'
  let data
  try {
    data = JSON.parse(String(launchSettingsText ?? ''))
  } catch {
    return 'unknown'
  }
  const origin = urlOrigin(chosen.url)
  if (origin === null) return 'unknown'
  for (const profile of Object.values(data?.profiles ?? {})) {
    const urls = typeof profile?.applicationUrl === 'string' ? profile.applicationUrl.split(';').map(part => part.trim()) : []
    if (!urls.some(candidate => urlOrigin(candidate) === origin)) continue
    const value = profile?.environmentVariables?.ASPNETCORE_ENVIRONMENT
    return value === 'Development' || value === 'Production' ? value : 'unknown'
  }
  return 'unknown'
}

/**
 * 候选发现与探活（target 与 detect 共用；本文件内部，不导出）：读项目配置推候选 → 逐个探活（只发一个 GET）→
 * 查监听清单逐个套 node 规则、判回环直连（参考文件第 2 节）。deps 可注入 capture（起底座 detect）、fetch（探活）、
 * listPorts（监听端口清单）。返回 { root, project, sources, probed, database, notes }：
 *   probed   探活顺序的候选，每项 { url, source, frontend, proxyTarget, alive, status, listenerProcess,
 *            nodeDevServer, loopback, viaForwarder, viaRemoteProxy, tier }——proxyTarget 是套用 node 规则后的
 *            代理目标，tier 按 classifyTarget 判（含「node 监听按前端 dev server 看待」的规则）
 *   database appsettings*.json 读出的库名判定（known / names / placeholder / isTest）
 *   notes    候选相关的提醒：Vite 不在候选里（给了 --url 用另一种措辞）、node 监听规则
 * 监听清单只在有候选时查一次（原来 target 只在选中目标后查——没有可达目标时输出不变，只是清单会先查好）。
 */
async function discoverTargets({ projectRoot, url = null, deps = {} } = {}) {
  const captureImpl = deps.capture ?? capture
  const fetchImpl = deps.fetch ?? fetch
  const listPorts = deps.listPorts ?? (() => listListeningPorts({ captureImpl }))
  const root = path.resolve(String(projectRoot ?? ''))
  const project = detectProject(root)
  const skillsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

  // 底座只起一次：env.ports 与 layout.web 来自同一份 detect 输出；没有 Admin 解决方案根不起
  const detectOutput = project.adminSolutionRoot === null ? null : await baseDetectOutput(captureImpl, skillsDir, project.adminSolutionRoot)
  const sources = targetSources(root, { detectOutput })
  const candidates = orderCandidates({
    url,
    orchestratorPorts: portsOfDetect(detectOutput),
    launchSettings: sources.launchSettings,
    vite: sources.vite,
    dotenvs: [...sources.dotenvs, process.env],
    targetJson: sources.targetJson,
  })

  // 逐个探活（只发一个 GET）
  const probed = []
  for (const candidate of candidates) {
    const result = await probeHttp(candidate.url, { fetchImpl })
    probed.push({ ...candidate, alive: result.ok, status: result.status })
  }

  // 监听清单一次拿全，逐个候选查监听进程、套 node 规则、判回环直连。orderCandidates 已按端口认领了 Vite 目标的
  // （proxyTarget 非 null）保持原样；没认领到（proxyTarget 为 null）而端口又是 node 在听——配置在但 server.port
  // 读不出、或 --url 指向的 dev server 找不到配置——代理目标解不出，传哨兵让 classifyTarget 按 viaRemoteProxy
  // （非回环）处理（参考文件第 2 节第 3 条）。
  const listenerRows = candidates.length > 0 ? await listPorts() : []
  const probedWithTier = probed.map(entry => {
    const listenerProcess = listenerProcessOf(listenerRows, urlPort(entry.url))
    let proxyTarget = entry.proxyTarget
    const nodeDevServer = isNodeProcess(listenerProcess) && proxyTarget === null
    if (nodeDevServer) proxyTarget = UNRESOLVED_PROXY_TARGET
    return { ...entry, listenerProcess, nodeDevServer, proxyTarget, ...classifyTarget({ url: entry.url, proxyTarget, listenerProcess }) }
  })

  const notes = []
  if (sources.vite === null) {
    if (url === null) notes.push('未找到管理后台前端的 Vite 配置或读不出 dev server 端口，Vite 不在候选里')
  } else if (!candidates.some(entry => entry.source === 'vite')) {
    notes.push(url === null
      ? '未找到管理后台前端的 Vite 配置或读不出 dev server 端口，Vite 不在候选里'
      : '指定了 --url，候选只用它——配置里找到的 Vite dev server 不在候选里')
  }
  // 提醒只看活候选：死候选的端口恰好被 node 占着，与会被选中的目标无关
  if (probedWithTier.some(entry => entry.alive && entry.nodeDevServer)) {
    notes.push('监听进程是 node，按前端 dev server 看待；代理目标解不出，按非回环')
  }

  const names = readDatabaseNamesFromSettings(project.settingsTexts)
  // 任一库名不是测试库就不算测试库（保守方向：只读）
  const database = {
    known: names.known,
    names: names.names,
    placeholder: names.placeholder,
    isTest: names.known && names.names.every(isTestDatabaseName),
  }
  return { root, project, sources, probed: probedWithTier, database, notes }
}

/**
 * target 子命令：discoverTargets 找候选并探活，取第一个活的、过授权门、写 scope.json。
 * deps 可注入 capture（起底座 detect）、fetch（探活）、listPorts（监听端口清单）、readFile（读 e2e 运行时
 * 配置——选中的目标是隔离槽位后端时库名取它，见下）、home（运行根的 home 落点）。
 * 被门拦 / 用法不对返回 { code: 2, output: { code, message } }（不写 scope.json；NOT_AUTHORIZED 与
 * PRODUCTION_REFUSED 另带 notes）；成功返回 { code: 0, output }，output 是
 * { runId, candidates, chosen, database, authorization, mode, scopePath, notes }。
 * 非 SecError 的意外错误原样抛出（main 兜底）。
 */
export async function targetCommand({ projectRoot, options, deps = {} } = {}) {
  try {
    const home = deps.home ?? os.homedir()
    const found = await discoverTargets({ projectRoot, url: options.url ?? null, deps })
    const root = found.root
    const probed = found.probed

    // 取第一个活的（候选顺序即探活顺序，规则见 references/target-and-authorization.md 第 1 节）
    const chosenEntry = probed.find(entry => entry.alive) ?? null
    if (chosenEntry === null) {
      const tried = probed.length > 0 ? probed.map(entry => entry.url).join('、') : '（配置里没有给出任何候选地址）'
      throw new SecError('USAGE', `没有可达的目标——先把项目跑起来再重跑 target。探过的地址：${tried}`)
    }

    const target = {
      url: chosenEntry.url,
      source: chosenEntry.source,
      frontend: chosenEntry.frontend,
      environment: launchSettingsEnvironment(found.sources.launchSettings, chosenEntry),
      loopback: chosenEntry.loopback,
      viaForwarder: chosenEntry.viaForwarder,
      viaRemoteProxy: chosenEntry.viaRemoteProxy,
      tier: chosenEntry.tier,
    }

    // e2e 隔离环境的库名覆盖：flow-test 底座起的隔离环境经环境变量把连接信息注入后端，静态 appsettings 里的
    // 库名不是它实际连的库。运行时配置存在哪个读哪个（e2e.isolated.env 在前、e2e.local.env 覆盖它），只认
    // E2E_BACKEND_PORT 与 E2E_PG_DB 两个键——文件里其余的键（含数据库口令）不读、不进输出；文件在且选中的
    // 目标就是隔离槽位后端（端口等于 E2E_BACKEND_PORT）时才覆盖，未命中时 database 照旧。
    const readFile = deps.readFile ?? fs.readFileSync
    const runtimeTexts = []
    if (found.project.adminSolutionRoot !== null) {
      const runtimeDir = path.join(found.project.adminSolutionRoot, 'e2e', '.e2e-runtime')
      for (const name of ['e2e.isolated.env', 'e2e.local.env']) {
        try {
          runtimeTexts.push(String(readFile(path.join(runtimeDir, name), 'utf8')))
        } catch {}
      }
    }
    const runtime = isolatedRuntimeOf(runtimeTexts)
    const runtimeHit = runtime !== null && runtime.database !== null && runtime.backendPort !== null
      && urlPort(chosenEntry.url) === runtime.backendPort
    let database = found.database
    if (runtimeHit) {
      database = { known: true, names: [runtime.database], placeholder: false, isTest: isTestDatabaseName(runtime.database), source: 'e2e-runtime' }
    }
    const decision = readDecision(options.authorizationFile)
    const { accounts, credentialsFile, droppedAliases } = readAccounts(options.credentialsFile)
    const runId = options.runId ?? newRunId()

    // notes 在门之前备好：过门随 scope 一起输出，被门拦（NOT_AUTHORIZED / PRODUCTION_REFUSED）也随输出一起带
    const runRootInfo = runRoot(root, { home })
    const notes = []
    const warning = ignoreWarning({ kind: runRootInfo.kind, root: runRootInfo.root, projectRoot: root })
    if (warning !== null) notes.push(`${warning}；不替用户改忽略规则`)
    if (droppedAliases.length > 0) notes.push(`凭据文件里这些别名不在 A / B / low 之内，没有收进本轮：${droppedAliases.join('、')}`)
    notes.push(...found.notes)
    if (runtimeHit) {
      notes.push(`库名取自 e2e 隔离环境的运行时配置（e2e/.e2e-runtime/e2e.isolated.env）：${runtime.database}——静态 appsettings 里的库名不是它实际连的库`)
    } else if (runtime !== null && runtime.database !== null && runtime.backendPort !== null) {
      notes.push(`e2e 隔离环境配置在（后端端口 ${runtime.backendPort}），但选中的目标不是它——库名仍按 appsettings 判`)
    }

    let scope
    try {
      scope = buildScope({ runId, projectRoot: root, target, database, decision, accounts, credentialsFile })
    } catch (error) {
      if (error instanceof SecError && error.code === 'PRODUCTION_REFUSED') {
        return { code: 2, output: { code: error.code, message: error.message, notes } }
      }
      throw error
    }
    if (scope.authorization.required && !scope.authorization.granted) {
      return {
        code: 2,
        output: { code: 'NOT_AUTHORIZED', message: `非回环目标没有本轮授权（${chosenEntry.url}）：问两问、把回答写成授权文件，重跑 target`, notes },
      }
    }
    const file = writeScope(runDir(runRootInfo.root, runId), scope)
    return {
      code: 0,
      output: {
        runId,
        candidates: probed.map(({ url, source, frontend, alive, status }) => ({ url, source, frontend, alive, status })),
        chosen: {
          url: chosenEntry.url,
          source: chosenEntry.source,
          frontend: chosenEntry.frontend,
          proxyTarget: chosenEntry.proxyTarget,
          listenerProcess: chosenEntry.listenerProcess,
          loopback: chosenEntry.loopback,
          viaForwarder: chosenEntry.viaForwarder,
          viaRemoteProxy: chosenEntry.viaRemoteProxy,
          tier: chosenEntry.tier,
        },
        database,
        authorization: defaultAuthorization(target, database),
        mode: scope.mode,
        scopePath: file,
        notes,
      },
    }
  } catch (error) {
    if (error instanceof SecError) return { code: 2, output: { code: error.code, message: error.message } }
    throw error
  }
}

// ----------------------------------------------------------------------------
// detect 子命令
// ----------------------------------------------------------------------------

/**
 * detect 输出的工具提醒：每个不可用的工具各一句（安装指引在计划 03 接入 scanners.md 时补）。
 */
function toolNotes(tools) {
  const notes = []
  if (tools.docker === 'missing') notes.push('Docker 未安装：本轮不跑该扫描器，AI 探测与基线照跑')
  if (tools.docker === 'daemon-down') notes.push('Docker 装了但守护进程没起来：本轮不跑该扫描器，AI 探测与基线照跑')
  if (tools.zap === 'missing') notes.push('ZAP 未安装：本轮不跑该扫描器，AI 探测与基线照跑')
  if (tools.nuclei === 'missing') notes.push('nuclei 未安装：本轮不跑该扫描器，AI 探测与基线照跑')
  if (tools.nuclei === 'no-templates') notes.push('nuclei 没有模板：本轮不跑该扫描器，AI 探测与基线照跑')
  if (tools.npm === 'missing') notes.push('npm 未安装：依赖漏洞扫描跑不了，AI 探测与基线照跑')
  if (tools.dotnet === 'missing') notes.push('dotnet 未安装：依赖漏洞扫描跑不了，AI 探测与基线照跑')
  if (tools.playwright === 'missing') notes.push('Playwright 未安装：页面渲染未验证，AI 探测与基线照跑')
  return notes
}

/**
 * detect 子命令：候选发现（discoverTargets，与 target 共用）+ 工具探测（sec-target 的 detectTools），
 * 产出「能不能开始、缺什么」。只读：不写 scope、不建运行目录、不选目标。blocking 只有「没有可达目标」一项
 * （列出探过的地址与来源），有它退 2、stdout 附 `code: 'NO_TARGET'`（与 { code, message, … } 契约一致）、否则退 0。
 * notes：候选提醒（Vite / node 规则）、跑 target 会问什么
 * （按 defaultAuthorization 的标记，以第一个活候选为 target 会取的那个）、每个不可用工具各一句。
 */
export async function detectCommand({ projectRoot, deps = {} } = {}) {
  const captureImpl = deps.capture ?? capture
  const tools = await detectTools({ captureImpl, projectRoot: path.resolve(String(projectRoot ?? '')), home: deps.home ?? os.homedir() })
  const found = await discoverTargets({ projectRoot, url: null, deps })
  const candidates = found.probed.map(({ url, source, frontend, alive, status, tier }) => ({ url, source, frontend, alive, status, tier }))
  const blocking = found.probed.some(entry => entry.alive) ? [] : [
    `没有可达的目标——先把项目跑起来再重跑 detect。探过的地址：${
      found.probed.length > 0 ? found.probed.map(entry => `${entry.url}（${entry.source}）`).join('、') : '（配置里没有给出任何候选地址）'
    }`,
  ]
  const notes = [...found.notes]
  const focus = found.probed.find(entry => entry.alive) ?? null
  if (focus !== null) {
    const asks = defaultAuthorization({ tier: focus.tier }, found.database)
    if (asks.askAuthorization) notes.push(`目标 ${focus.url} 不是回环直连：跑 target 前要问两问（这是你有权测试的环境吗、环境类型是什么）`)
    notes.push(asks.askDevDbWrite
      ? '库名读不到或不是测试库：默认只读；跑 target 前会问「是否允许在本机开发库做写类」（写进授权文件 allowDevDbWrite）'
      : '数据库是已知的测试库：不问「开发库写类」，模式默认 write')
  }
  notes.push(...toolNotes(tools))
  return {
    code: blocking.length > 0 ? 2 : 0,
    output: {
      ...(blocking.length > 0 ? { code: 'NO_TARGET' } : {}),
      projectRoot: found.root,
      shape: found.project.shape,
      candidates,
      database: found.database,
      tools,
      blocking,
      notes,
    },
  }
}

// ----------------------------------------------------------------------------
// probe 子命令
// ----------------------------------------------------------------------------

/** probe 输出里保留的响应头（白名单之外的不进输出——响应交给模型前只留判定用得上的几项） */
const PROBE_OUTPUT_HEADERS = ['content-type', 'content-length', 'server', 'location']

/** 字符串或数字才算对象 ID（布尔 / null / 数组 / 对象都不算） */
const usableId = value => typeof value === 'string' || typeof value === 'number'

/** 对象里取键名不分大小写的某个键 */
function findKeyIgnoreCase(object, name) {
  return Object.keys(object).find(key => String(key).toLowerCase() === name)
}

/**
 * 从创建响应的 JSON 里取对象 ID（created.json 用，cleanup 按它推删除接口）：按顺序试顶层 id、data.id、
 * data（data 不是对象时原样作为候选），键名不分大小写；值是字符串或数字就记（保留原类型），取不到
 * （缺键、值类型不符、顶层不是对象、正文解析不了）记 null。响应正文本身不落盘，只取这一个值。
 */
export function extractCreatedId(text) {
  let data
  try {
    data = JSON.parse(String(text ?? ''))
  } catch {
    return null
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null
  const candidates = []
  const idKey = findKeyIgnoreCase(data, 'id')
  if (idKey !== undefined) candidates.push(data[idKey])
  const dataKey = findKeyIgnoreCase(data, 'data')
  if (dataKey !== undefined) {
    const inner = data[dataKey]
    if (inner !== null && typeof inner === 'object' && !Array.isArray(inner)) {
      const innerIdKey = findKeyIgnoreCase(inner, 'id')
      if (innerIdKey !== undefined) candidates.push(inner[innerIdKey])
    } else {
      candidates.push(inner)
    }
  }
  return candidates.find(usableId) ?? null
}

/**
 * created.json 追加一条 { method, path, at, id }（JSON 数组、两格缩进——cleanup 按对象 id 推删除接口）。
 * 文件不存在就新建；存在但不是 JSON 数组时拒绝覆盖（悄悄冲掉旧记录会让残留清不掉），抛 USAGE 让调用方手工处理。
 */
function appendCreated(dirPath, entry, readFile = fs.readFileSync, writeFile = fs.writeFileSync) {
  const file = path.join(dirPath, 'created.json')
  let text = null
  try {
    text = readFile(file, 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') throw new SecError('USAGE', `created.json 读不了（${file}）`)
  }
  let entries = []
  if (text !== null) {
    try {
      const parsed = JSON.parse(text)
      if (!Array.isArray(parsed)) throw new TypeError('不是 JSON 数组')
      entries = parsed
    } catch {
      throw new SecError('USAGE', `created.json 不是合法的 JSON 数组（${file}）：cleanup 以它为删除依据，手工修复或删除后重跑`)
    }
  }
  entries.push(entry)
  writeFile(file, `${JSON.stringify(entries, null, 2)}\n`, 'utf8')
  return file
}

/**
 * probe 子命令：AI 清单探测的唯一发包口——先过授权门（requireScope），再由 Session 登录（令牌只进脚本内存）
 * 并发一条请求；审计逐条脱敏追加进 audit.jsonl，写类请求带 --created 只在创建成功（2xx 且取到非空对象 ID）
 * 时记 created.json，没记成时输出带 createdNote 提示行。响应体出 stdout 前过 maskText（登录路径的响应带
 * 令牌——令牌不进任何输出）。
 * 模式闸分两层：need 按请求性质算——非 GET 且非登录且没声明 --read-only 的请求要 write 模式，其余 read；
 * isLogin 按凭据文件的 loginPath 算（--as 给了才读凭据；没给或没有凭据文件用默认登录路径），与 Session 的
 * 登录路径一个口径。requireScope 过了之后，Session 的 guardWrite 再拦一道（production-readonly 下
 * --read-only 不生效、登录 POST 也拦）。拿到了响应就退 0（不管状态码）；门拦 / 用法错退 2（stdout 是
 * { code, message, … }）。
 * deps 可注入：home（运行根落点）、fetch（外发请求）、now（created.json 的时间）、readFile / writeFile /
 * appendFile（文件系统）、perSecond / timeoutMs（Session 的限速与超时）。
 */
export async function probeCommand({ projectRoot, options, deps = {} } = {}) {
  try {
    const readFile = deps.readFile ?? fs.readFileSync
    const writeFile = deps.writeFile ?? fs.writeFileSync
    const appendFile = deps.appendFile ?? fs.appendFileSync
    const now = deps.now ?? (() => new Date())
    const home = deps.home ?? os.homedir()

    const method = String(options.method ?? '').trim().toUpperCase()
    if (method !== 'GET' && method !== 'POST') throw new SecError('USAGE', `--method 只能是 GET 或 POST：${String(options.method ?? '')}`)
    const requestPath = String(options.path ?? '')
    // Git Bash 的 MSYS 路径转换会把 /api/... 改写成 Git 安装路径——形如盘符路径或含 Git/ 的值照实点破并给解法
    const msysRewrote = /^[A-Za-z]:[\\/]/.test(requestPath) || /git\//i.test(requestPath)
    if (!requestPath.startsWith('/')) {
      throw new SecError('USAGE', `--path 必须是以 / 开头的相对路径——origin 由本轮 scope 决定，不带在路径里${msysRewrote ? '；参数被 Git Bash 的 MSYS 路径转换改写了：命令前加 MSYS_NO_PATHCONV=1 再跑' : ''}`)
    }
    const maxBodyChars = options.maxBodyChars === undefined ? 4000 : Number(options.maxBodyChars)
    if (!Number.isInteger(maxBodyChars) || maxBodyChars < 0) throw new SecError('USAGE', `--max-body-chars 必须是非负整数：${String(options.maxBodyChars)}`)

    const root = path.resolve(String(projectRoot ?? ''))
    const dir = runDir(runRoot(root, { home }).root, options.runId)
    // need 里的 isLogin 要按凭据文件的 loginPath 算（与 Session 的登录路径一个口径），而 credentialsFile 在
    // scope.json 里——先用 readScope 看一眼（不做门的校验：文件缺失 / 损坏当没有，SCOPE_MISSING 等门错误
    // 仍由 requireScope 报），据此读凭据、算 need，再按顺序过门。loadCredentials 只碰本地文件、不发任何包，
    // 不削弱门；读凭据失败照常 USAGE 退 2。
    const peeked = readScope(dir)
    const peekedCredentialsFile = typeof peeked?.credentialsFile === 'string' && peeked.credentialsFile !== '' ? peeked.credentialsFile : null
    const aliasOk = options.as !== undefined && ACCOUNT_ALIASES.includes(options.as)
    const credentials = aliasOk && peekedCredentialsFile !== null ? loadCredentials(peekedCredentialsFile) : null
    const need = method !== 'GET' && !isLoginPath(requestPath, credentials?.loginPath ?? DEFAULT_LOGIN_PATH) && options.readOnly !== true ? 'write' : 'read'
    const scope = requireScope(dir, { need })
    if (options.created === true && need !== 'write') {
      throw new SecError('USAGE', '--created 只配合写类请求（非 GET 且未声明只读语义）：去掉 --created 重发')
    }

    let body
    if (options.bodyFile !== undefined) {
      if (method === 'GET') throw new SecError('USAGE', '--body-file 不能与 --method GET 同时使用（GET 不带请求体）')
      try {
        body = readFile(options.bodyFile, 'utf8')
      } catch {
        throw new SecError('USAGE', `请求体文件读不了（${options.bodyFile}）`)
      }
    }

    let account = null
    let loginPath = null
    if (options.as !== undefined) {
      if (!aliasOk) throw new SecError('USAGE', `--as 只能是 A、B 或 low：${String(options.as)}`)
      if (peekedCredentialsFile === null) throw new SecError('USAGE', '没有凭据文件：跑 target 时带 --credentials-file，或去掉 --as 匿名探测')
      account = credentials.accounts[options.as] ?? null
      if (account === null) throw new SecError('USAGE', `凭据文件里没有账号 ${options.as}（${peekedCredentialsFile}）`)
      loginPath = credentials.loginPath
    }

    // 审计：Session 每发一条请求（含登录、含失败的）push 一条脱敏记录，这里逐行追加进 audit.jsonl
    const auditFile = path.join(dir, 'audit.jsonl')
    const audit = { push: entry => appendFile(auditFile, `${JSON.stringify(entry)}\n`, 'utf8') }
    const session = new Session({
      baseUrl: scope.target.url,
      scope,
      fetchImpl: deps.fetch,
      perSecond: deps.perSecond,
      timeoutMs: deps.timeoutMs,
      audit,
      ...(loginPath === null ? {} : { loginPath }),
    })
    if (account !== null) await session.login(options.as, account)
    const response = await session.request({
      method,
      path: requestPath,
      headers: body !== undefined && method === 'POST' ? { 'content-type': 'application/json' } : {},
      body,
      as: options.as ?? null,
      maxBodyChars,
      readOnly: options.readOnly === true,
    })

    let createdNote = null
    if (options.created === true) {
      // 响应正文不落盘，只从中取一个对象 ID（cleanup 按它推删除接口）。只有创建成功（2xx）且取到了非空 ID
      // 才记 created.json——失败响应记 id: null 只会让 cleanup 报一条「无法确定对象 ID」的假残留；没记时
      // 在输出里写一行原因（createdNote）
      const id = extractCreatedId(response.fullBody)
      const usable = id !== null && `${id}`.trim() !== ''
      if (response.status >= 200 && response.status < 300 && usable) {
        appendCreated(dir, { method, path: requestPath, at: now().toISOString(), id }, readFile, writeFile)
      } else {
        createdNote = response.status >= 200 && response.status < 300
          ? `创建响应里取不到对象 ID（HTTP ${response.status}），未记入 created.json`
          : `创建未成功（HTTP ${response.status}），未记入 created.json`
      }
    }
    const headers = {}
    for (const key of PROBE_OUTPUT_HEADERS) {
      if (response.headers[key] !== undefined) headers[key] = response.headers[key]
    }
    return {
      code: 0,
      // body 出 stdout 前过一次掩码（登录路径的响应会带令牌——铁律 8「令牌不进上下文」的纵深，与审计同一套规则）
      output: {
        status: response.status,
        headers,
        body: maskText(response.body),
        truncated: response.truncated,
        durationMs: response.durationMs,
        ...(createdNote !== null ? { createdNote } : {}),
      },
    }
  } catch (error) {
    if (error instanceof SecError) return { code: 2, output: { code: error.code, message: error.message } }
    throw error
  }
}

// ----------------------------------------------------------------------------
// baseline 子命令
// ----------------------------------------------------------------------------

/** 基线响应体保留的上限：判定（B05 正文特征、B07 JSON、B02 标记回显）够用，又不把超大响应整段搬进结果 */
const BASELINE_MAX_BODY_CHARS = 20000

/** base64url 字符集：篡改载荷段只在里面换字符，保持段可解析（值只在进程内，Math.random 即可） */
const BASE64URL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** 响应头 → 小写键的普通对象（set-cookie 不带；fetch 的 Headers 与普通对象都认） */
function collectBaselineHeaders(headers) {
  const out = {}
  const pairs = typeof headers?.entries === 'function' ? Array.from(headers.entries()) : headers !== null && typeof headers === 'object' ? Object.entries(headers) : []
  for (const [key, value] of pairs) {
    if (String(key).toLowerCase() === 'set-cookie') continue
    out[String(key).toLowerCase()] = value
  }
  return out
}

/**
 * 基线的原始传输：node:http / node:https 的 request——fetch（undici）按规范禁发 TRACE，B02 的 TRACE
 * 改走这里（方法名不受限），OPTIONS 与其余请求仍走 fetch。返回 { status, headers, bodyText }：headers
 * 是小写键的普通对象（数组值按 fetch 的口径 join 成逗号串，set-cookie 由 collectBaselineHeaders 去掉）；
 * 失败 reject 原生 Error（ECONNREFUSED 等直接在 code 上，与 fetch 的 cause.code 同一段归类）；signal
 * 是外层发送方的到点 destroy（超时语义与 fetch 路径同一个 timer）。
 */
export function rawHttpRequest(url, { method, headers, body } = {}, { signal } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const transport = target.protocol === 'https:' ? https : http
    const request = transport.request(target, { method, headers, signal }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('error', reject)
      response.on('end', () => {
        const collected = {}
        for (const [key, value] of Object.entries(response.headers)) collected[key] = Array.isArray(value) ? value.join(', ') : value
        resolve({ status: typeof response.statusCode === 'number' ? response.statusCode : null, headers: collected, bodyText: Buffer.concat(chunks).toString('utf8') })
      })
    })
    request.on('error', reject)
    if (typeof body === 'string' && body !== '') request.write(body)
    request.end()
  })
}

/** URL 的 host（含端口）；解不出返回 null——absoluteUrl 的同主机检查用 */
function baselineHostOf(url) {
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

/** 一段里把前 1–2 个字符换成其它的 base64url 字符（长度不变、仍可解析） */
function tamperSegment(segment) {
  const chars = Array.from(String(segment))
  const touched = Math.min(2, Math.max(1, chars.length))
  for (let i = 0; i < touched; i++) {
    const original = chars[i]
    let replacement = original
    while (replacement === original) replacement = BASE64URL_CHARS[Math.floor(Math.random() * BASE64URL_CHARS.length)]
    chars[i] = replacement
  }
  return chars.join('')
}

/** 真令牌 → 篡改载荷的令牌：按 . 分三段（且都非空）时改载荷段、签名不动；不是三段式就改开头 1–2 个字符 */
function tamperedToken(token) {
  const parts = String(token).split('.')
  if (parts.length === 3 && parts.every(part => part !== '')) return `${parts[0]}.${tamperSegment(parts[1])}.${parts[2]}`
  return tamperSegment(String(token))
}

/**
 * SEC_NO_TOKEN 的普通 Error（SecError 的 code 是封闭集合，不扩）。reason 是未执行的人话归因
 * （「没有账号」/「登录失败（HTTP 401）」/「登录响应里没有令牌」/「登录响应正文捕获失败」——只带类别与
 * 状态码，不带凭据与响应正文），executeBaseline 的 runB06 / runB07 记子项时用它，报告读者才能分清
 * 「补账号」还是「查登录为何失败」。
 */
const noTokenError = (alias, reason = '没有账号') =>
  Object.assign(new Error(`${reason}（${alias}）：带凭据的请求发不了${reason === '没有账号' ? '，先在 target 带 --credentials-file' : '，先解决登录再重跑'}`), { code: 'SEC_NO_TOKEN', reason })

/** 登录抛错 → 未执行原因：Session.login 的 message 只带状态码，写闸拦下是 SecError 的 code——都不带响应正文与凭据。
 * MODE_INSUFFICIENT（生产只读写闸拦登录）映射成与本地跳过同义的句子（防御：正常路径走不到这里）。 */
function loginFailureReason(error) {
  if (error?.code === 'MODE_INSUFFICIENT') return '生产只读模式下不发登录请求（防锁号）'
  const match = /登录失败（HTTP (\d+)）/.exec(String(error?.message ?? ''))
  if (match !== null) return `登录失败（HTTP ${match[1]}）`
  if (typeof error?.code === 'string' && error.code !== '') return `登录失败（${error.code}）`
  return '登录失败（未知错误）'
}

/**
 * 基线发送方：八条探针的全部外发请求都经它。契约（baseline.md「共同口径」与裁定 R3 / R6）：
 *   闸     非绝对地址的请求一律按 baseUrl + path 拼（B04 的跟随条目 label 'follow' 也是裸 GET、不带凭据）并先过
 *          assertTargetAllowed——跟随与拼址都到不了别的域；absoluteUrl（B08 的换 scheme 入口）按它发，但 host
 *          （含端口）必须与本轮目标相同（scheme 可以不同），别的主机 TARGET_NOT_ALLOWED。**不经 guardWrite**
 *          （裁定 R6）：基线请求是规划器按规则计划好的（只读模式只选只读语义端点、B06 不带真令牌或只带篡改
 *          令牌、请求体为空），生产只读下写闸会拦掉全部非 GET——而 B05 的畸形 JSON 在生产只读下是要发的。
 *   凭据   auth 'A' → 甲的真令牌；'tampered:A' → 真令牌按 . 分三段、载荷段改 1–2 个字符（保持 base64url）、
 *          签名不动；tokenOf 回 null 时对任何带 auth 的请求抛 code 'SEC_NO_TOKEN' 的普通 Error，reason 取
 *          noTokenReason（baselineCommand 按登录结局给：没有账号 / 登录失败（HTTP <状态码>）/ 登录响应里
 *          没有令牌；不传退回「没有账号」）；auth 'login' 不照计划里的占位 path 发——baselineCommand 已用
 *          Session.login 登录一次，登录响应经 loginResponse 交进来，没有就 SEC_NO_TOKEN：令牌在手而
 *          loginResponse 没有 → reason「登录响应正文捕获失败」，否则同 noTokenReason。
 *   顺序   凭据换头 → 目标检查 → 限速（limiter.wait）→ 发送（redirect 一律 'manual'，超时 timeoutMs）——
 *          method TRACE 的请求走 rawRequestImpl（node:http / node:https 原始请求，fetch 禁发 TRACE），
 *          其余走 fetchImpl。
 *   审计   每条请求（含发失败的，status null）经 sanitizeEntry 记进 audit；不记响应体。
 *   错误   发送失败把 cause.code / code 带出来再抛（连接被拒 → code 'ECONNREFUSED'，executeBaseline 只对 B08 记不适用）。
 * 返回 { status, headers, bodyText, truncated }——headers 小写键、set-cookie 不带；bodyText 截到
 * BASELINE_MAX_BODY_CHARS。
 */
export function makeSender({ baseUrl, scope, fetchImpl = fetch, timeoutMs = 5000, limiter = null, audit = null, tokenOf = () => null, loginResponse = null, noTokenReason = null, rawRequestImpl = rawHttpRequest } = {}) {
  const base = String(baseUrl ?? '').replace(/\/+$/, '')
  if (base === '') throw new TypeError('baseUrl 不能为空')
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : fetch
  return async request => {
    // 登录条目不照计划里的占位 path 发：baselineCommand 已登录一次，把响应正文交回来
    if (request?.auth === 'login') {
      if (loginResponse !== null && loginResponse !== undefined) {
        return { status: loginResponse.status, headers: {}, bodyText: String(loginResponse.bodyText ?? ''), truncated: false }
      }
      // 没有正文可交：令牌在手说明登录成了、是正文捕获环节失败；令牌不在就按 baselineCommand 给的登录结局归因
      const tokenReady = (() => { try { const token = tokenOf('A'); return typeof token === 'string' && token !== '' } catch { return false } })()
      throw noTokenError('login', tokenReady ? '登录响应正文捕获失败' : (noTokenReason ?? '没有账号'))
    }
    // 凭据：auth 换 Authorization 头，令牌只在进程内拼进请求，不进输出 / 审计（审计的头整个去掉）
    const headers = { ...(request?.headers ?? {}) }
    if (typeof request?.auth === 'string' && request.auth !== '') {
      const tampered = request.auth.startsWith('tampered:')
      const alias = tampered ? request.auth.slice('tampered:'.length) : request.auth
      const token = tokenOf(alias)
      if (typeof token !== 'string' || token === '') throw noTokenError(alias, noTokenReason ?? '没有账号')
      headers.authorization = tampered ? `Bearer ${tamperedToken(token)}` : `Bearer ${token}`
    }
    const absolute = request?.absoluteUrl !== undefined && request.absoluteUrl !== null
    const suffix = request?.query !== undefined && request.query !== null
      ? `${String(request?.path ?? '').includes('?') ? '&' : '?'}${encodeURIComponent(String(request.query))}`
      : ''
    const url = absolute ? String(request.absoluteUrl) : `${base}${String(request?.path ?? '')}${suffix}`
    if (absolute) {
      const targetHost = baselineHostOf(scope?.target?.url)
      if (targetHost === null || baselineHostOf(url) !== targetHost) {
        throw Object.assign(new Error(`请求的 host 不是本轮目标的 host（${scope?.target?.url ?? '未知'}）：只打本轮目标，别的地址另起一轮`), { code: 'TARGET_NOT_ALLOWED' })
      }
    } else {
      assertTargetAllowed(url, scope)
    }
    if (limiter !== null) await limiter.wait()
    const init = { method: String(request?.method ?? 'GET'), headers, redirect: 'manual' }
    if (request?.body !== undefined && request.body !== null) init.body = typeof request.body === 'string' ? request.body : JSON.stringify(request.body)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const startedAt = Date.now()
    let status = null
    let responseHeaders = {}
    let text = ''
    try {
      if (init.method.toUpperCase() === 'TRACE') {
        // fetch（undici）禁发 TRACE——只有这一条走原始请求，目标检查 / 限速 / 超时（signal 到点 destroy）/
        // 截断 / 审计 / 错误归类都与 fetch 路径共用同一段
        const raw = await rawRequestImpl(url, { method: init.method, headers, body: init.body }, { signal: controller.signal })
        status = raw.status
        responseHeaders = collectBaselineHeaders(raw.headers)
        text = String(raw.bodyText ?? '')
      } else {
        const response = await doFetch(url, init)
        status = typeof response?.status === 'number' ? response.status : null
        responseHeaders = collectBaselineHeaders(response?.headers)
        text = String(await response?.text?.() ?? '')
      }
    } catch (error) {
      // fetch 的失败原因在 cause（undici 的连接被拒是 TypeError: fetch failed，cause.code 才是 ECONNREFUSED）；
      // node:http 的失败原因直接在 code 上——两者都归到同一个出口
      const code = error?.cause?.code ?? error?.code
      const wrapped = new Error(code !== undefined && code !== null ? `${code}：${error?.message ?? String(error)}` : String(error?.message ?? error))
      if (code !== undefined && code !== null) wrapped.code = code
      throw wrapped
    } finally {
      clearTimeout(timer)
      if (audit !== null) {
        audit.push(sanitizeEntry({
          at: new Date().toISOString(),
          method: init.method,
          path: absolute ? url : `${String(request?.path ?? '')}${suffix}`,
          auth: request?.auth ?? null,
          status,
          durationMs: Date.now() - startedAt,
          headers,
          body: init.body,
        }))
      }
    }
    return { status, headers: responseHeaders, bodyText: text.slice(0, BASELINE_MAX_BODY_CHARS), truncated: text.length > BASELINE_MAX_BODY_CHARS }
  }
}

/** 读一个必须是 JSON 数组的文件（--endpoints-file）；读不了 / 不是合法数组 → USAGE 点名文件 */
function readJsonArrayFile(file, readFile = fs.readFileSync) {
  let text
  try {
    text = readFile(file, 'utf8')
  } catch {
    throw new SecError('USAGE', `端点表文件读不了（${file}）`)
  }
  try {
    const parsed = JSON.parse(text)
    if (!Array.isArray(parsed)) throw new TypeError('不是 JSON 数组')
    return parsed.filter(entry => entry !== null && typeof entry === 'object' && !Array.isArray(entry))
  } catch {
    throw new SecError('USAGE', `端点表文件不是合法的 JSON 数组（${file}）`)
  }
}

/**
 * 读运行目录里的 JSON 数组文件（findings.json / coverage.json）：不存在 → null（当作空）；存在但不是合法
 * 数组 → USAGE——拒绝悄悄覆盖（findings 有别的来源、coverage 有别的手段的行，冲掉就找不回来了）。
 */
function readRunArrayFile(file, readFile, label) {
  let text
  try {
    text = readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw new SecError('USAGE', `${label}读不了（${file}）`)
  }
  try {
    const parsed = JSON.parse(text)
    if (!Array.isArray(parsed)) throw new TypeError('不是 JSON 数组')
    return parsed
  } catch {
    throw new SecError('USAGE', `${label}不是合法的 JSON 数组（${file}）：手工修复或删除后重跑`)
  }
}

/**
 * 一条探针的 coverage 行（裁定 R3，形状见 report-format 第 4 节）：notDone → not_done（note 取 reason）；
 * notApplicable 与没进计划的（B08 对回环目标）→ n/a（note 写明「回环目标不发」「没有明文入口」）；其余 →
 * done（note 写做了什么：计划几个请求、几条发现——未确认候选以「（含未确认 K 条）」单独点出——几条建议）。
 */
function baselineCoverageRow({ id, plan, result, runId }) {
  const area = CATEGORY_OF[id] ?? 'A05'
  const reasons = result.notDone.filter(entry => entry.id === id).map(entry => entry.reason)
  if (reasons.length > 0) return { id, area, by: 'baseline', status: 'not_done', note: reasons.join('；') }
  const probe = Array.isArray(plan) ? plan.find(entry => entry?.id === id) : null
  if (probe === undefined || probe === null) {
    return { id, area, by: 'baseline', status: 'n/a', note: id === 'B08' ? '回环目标不发（B08 只对非回环目标查明文入口）' : '不在本轮计划' }
  }
  const notApplicable = result.notApplicable.find(entry => entry.id === id)
  if (notApplicable !== undefined) return { id, area, by: 'baseline', status: 'n/a', note: notApplicable.reason }
  const requests = Array.isArray(probe.requests) ? probe.requests.length : 0
  const probeFindings = result.findings.filter(finding => finding.id === `SEC-${runId}-${id}` || finding.id.startsWith(`SEC-${runId}-${id}-`))
  const hits = probeFindings.length
  const unconfirmed = probeFindings.filter(finding => finding.status === 'unconfirmed').length
  const hints = result.advice.filter(entry => entry.id === id).length
  // 未确认候选单独点出（M 含 K），不混进「发现」里高估——与 stdout 的分开计数一个口径
  const countText = unconfirmed > 0 ? `发现 ${hits} 条（含未确认 ${unconfirmed} 条）` : `发现 ${hits} 条`
  return { id, area, by: 'baseline', status: 'done', note: `计划 ${requests} 个请求，${countText}、加固建议 ${hints} 条` }
}

/**
 * baseline 子命令：把规划与判定（sec-baseline-probes）接到真实的发送方上——requireScope → 端点表（框架 +
 * 项目两份权限矩阵 ∪ --endpoints-file）→ planBaselineProbes → 有凭据文件且有 A 就用 Session 登录一次
 * （登录请求本身记一条审计；登录响应的正文只在进程内交给 B07 的登录条目）→ executeBaseline（send 用
 * makeSender）→ baseline.json / baseline.md；按裁定 R3 把发现整组并入 findings.json（其它来源原样保留）、
 * coverage.json 每条探针一行按 by 幂等替换（B 探针的行整组换掉、放过 deps 的 D01 行；不写 A06——那是
 * deps 的 D01 行）。退出码：有命中（含未确认线索）或有未执行 1；无命中且无未执行 0；门拦 / 用法错 2。
 * 生产只读不调登录（防锁号）：带凭据的子项按未执行、原因写明模式。
 * 没有凭据文件 / 没有 A / 登录失败都不抛错——tokenOf 回 null，带 auth 的请求由发送方抛 SEC_NO_TOKEN，
 * executeBaseline 把子项记未执行。
 * deps 可注入：home、fetch、rawRequest（TRACE 的 node:http 原始传输，缺省用真实现）、readFile / writeFile /
 * appendFile、perSecond / timeoutMs。
 */
export async function baselineCommand({ projectRoot, options, deps = {} } = {}) {
  try {
    const readFile = deps.readFile ?? fs.readFileSync
    const writeFile = deps.writeFile ?? fs.writeFileSync
    const appendFile = deps.appendFile ?? fs.appendFileSync
    const home = deps.home ?? os.homedir()
    const root = path.resolve(String(projectRoot ?? ''))
    const dir = runDir(runRoot(root, { home }).root, options.runId)
    const scope = requireScope(dir, { need: 'read' })

    // 端点表：矩阵行（框架 + 项目）与 --endpoints-file 的行按「方法 + 路径」归并（文件行覆盖矩阵行，
    // 与 loadEndpointRows 内部项目表覆盖框架表同一套规则）——不归并的话同径行重复，B06 会对同一路径把
    // 变体发两遍、B07 的兜底可能选中重复行。行缺 readOnly / destructive 由规划器现算 / 按 false 处理。
    const endpoints = mergeEndpointRows(
      loadEndpointRows({ adminSolutionRoot: detectProject(root).adminSolutionRoot }),
      options.endpointsFile !== undefined ? readJsonArrayFile(options.endpointsFile, readFile) : [],
    )
    const plan = planBaselineProbes({ scope, endpoints })

    const auditFile = path.join(dir, 'audit.jsonl')
    const audit = { push: entry => appendFile(auditFile, `${JSON.stringify(entry)}\n`, 'utf8') }
    let tokenOf = () => null
    let loginResponse = null
    let noTokenReason = null   // 发送方抛 SEC_NO_TOKEN 时的人话归因（runB06 / runB07 记子项用）
    let loginNote = null       // 登录抛错时往 baseline.json 的 notes 加一条归因（id 用 'B07'——登录是它自己的请求）
    const credentialsFile = typeof scope.credentialsFile === 'string' && scope.credentialsFile !== '' ? scope.credentialsFile : null
    if (credentialsFile !== null && scope.mode === 'production-readonly') {
      // 生产只读不调登录（防锁号）：登录尝试本身就是锁号风险，带凭据的子项按未执行、原因写明模式——
      // 登录路径一个包都不发（fetch 收不到登录路径）
      noTokenReason = '生产只读模式下不发登录请求（防锁号）'
      loginNote = `账号 A ${noTokenReason}，带凭据的子项按未执行`
    } else if (credentialsFile !== null) {
      const credentials = loadCredentials(credentialsFile)
      const account = credentials.accounts.A ?? null
      if (account !== null) {
        // Session.login 不回响应正文，包一层 fetch 把登录路径的响应记下来：正文只在进程内交给 B07 的登录
        // 条目（判定只看键名、证据只写键路径），令牌与正文不进任何输出 / 审计 / 落盘文件
        let captured = null
        const underlying = deps.fetch ?? fetch
        const capturingFetch = async (url, init) => {
          const response = await underlying(url, init)
          try {
            if (captured === null && isLoginPath(new URL(String(url)).pathname, credentials.loginPath)) {
              const text = String(await response.text())
              captured = { status: response.status, bodyText: text }
              return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers })
            }
          } catch { /* 捕获失败不影响原请求 */ }
          return response
        }
        const session = new Session({
          baseUrl: scope.target.url,
          scope,
          fetchImpl: capturingFetch,
          loginPath: credentials.loginPath,
          perSecond: deps.perSecond,
          timeoutMs: deps.timeoutMs,
          audit,
        })
        try {
          await session.login('A', account)
          if (captured !== null && captured.status >= 200 && captured.status < 300) loginResponse = captured
          if (session.tokenOf('A') === null) noTokenReason = '登录响应里没有令牌'
        } catch (error) {
          // 登录失败（含生产只读下被写闸拦在本地）不阻断基线：其余探针照跑，带凭据的子项按登录结局归因
          noTokenReason = loginFailureReason(error)
          loginNote = `账号 A ${noTokenReason}，带凭据的子项按未执行`
        }
        tokenOf = alias => session.tokenOf(alias)
      }
    }

    const limiter = new RateLimiter({ perSecond: deps.perSecond ?? 5 })
    const send = makeSender({ baseUrl: scope.target.url, scope, fetchImpl: deps.fetch, timeoutMs: deps.timeoutMs, limiter, audit, tokenOf, loginResponse, noTokenReason, rawRequestImpl: deps.rawRequest })
    const result = await executeBaseline(plan, { send, scope, environment: scope.target.environment })

    // 登录抛错时给 notes 加一条归因（id 用 'B07'：登录是 B07 自己的请求、受影响子项最多；B06 只有变体 2
    // 受影响，其未执行原因已带同样的「登录失败」字样）——让报告读者去查登录为何失败，而不是补账号
    const notes = loginNote !== null ? [...result.notes, { id: 'B07', note: loginNote }] : result.notes
    const data = { findings: result.findings, notDone: result.notDone, notApplicable: result.notApplicable, advice: result.advice, notes }
    writeFile(path.join(dir, 'baseline.json'), `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    writeFile(path.join(dir, 'baseline.md'), renderBaselineMarkdown({ ...data, scope }), 'utf8')

    const findingsFile = path.join(dir, 'findings.json')
    const existingFindings = readRunArrayFile(findingsFile, readFile, 'findings.json') ?? []
    const mergedFindings = [...existingFindings.filter(entry => entry?.source !== 'baseline'), ...result.findings]
    writeFile(findingsFile, `${JSON.stringify(mergedFindings, null, 2)}\n`, 'utf8')

    // coverage.json：基线探针的行整组替换（防陈旧行——B 探针集合变化时旧的 B 行仍被替换掉，不是逐 id 替换），
    // 但放过 deps 的 D01 行：它同是 by: 'baseline'（area A06、id 'D01'），整组替换会把它冲掉，report 会把
    // A06 补成 n/a，依赖漏洞「没测」被记成「不适用」；其它手段（scanner / ai）的行原样保留
    const coverageFile = path.join(dir, 'coverage.json')
    const existingCoverage = readRunArrayFile(coverageFile, readFile, 'coverage.json') ?? []
    const coverageRows = PROBE_IDS.map(id => baselineCoverageRow({ id, plan, result, runId: scope.runId }))
    const mergedCoverage = [...existingCoverage.filter(entry => entry?.by !== 'baseline' || entry?.id === 'D01'), ...coverageRows]
    writeFile(coverageFile, `${JSON.stringify(mergedCoverage, null, 2)}\n`, 'utf8')

    return {
      code: result.findings.length > 0 || result.notDone.length > 0 ? 1 : 0,
      output: {
        runId: scope.runId,
        counts: {
          finding: result.findings.filter(finding => finding.status === 'finding').length,
          unconfirmed: result.findings.filter(finding => finding.status === 'unconfirmed').length,
        },
        notDone: result.notDone.length,
        notApplicable: result.notApplicable.length,
        advice: result.advice.length,
        notes: notes.length,
        reportPath: path.join(dir, 'baseline.md'),
      },
    }
  } catch (error) {
    if (error instanceof SecError) return { code: 2, output: { code: error.code, message: error.message } }
    throw error
  }
}

// ----------------------------------------------------------------------------
// deps 子命令
// ----------------------------------------------------------------------------

/**
 * deps 子命令：依赖漏洞扫描（baseline.md「D01 依赖漏洞」）——不碰实例、不向目标发包，只读本仓库的锁文件与
 * 工程文件，所以不调 requireScope（flow-review 的运行校验会直接调它）；运行目录由它自建（目录不在就建），
 * 与 baseline 同一个 --run-id 的产物并进同一运行目录。npm 每个锁跑两次（全量 + --omit=dev），dotnet 每个
 * 工程跑一次（不代跑 dotnet restore：没还原记未执行）；命令的原始 stdout / stderr 不进任何产物。
 * 产物：deps.json / deps.md；按裁定 R3 幂等并入 findings.json（去掉 source 'deps' 的旧条目再追加，其它来源
 * 原样）与 coverage.json（只替换 id 'D01' 的行——by 仍是 'baseline'，area A06；B01–B08 与 scanner / ai 的行
 * 一条不动）。退出码：有发现（prod 的 high / critical）或有 notRun → 1；只有线索（dev-only、moderate / low，
 * 不进 findings.json）或干净 → 0；用法错 → 2。
 * deps 可注入：home、capture、readFile / writeFile、readdirSync / existsSync、timeoutMs。
 */
export async function depsCommand({ projectRoot, options, deps = {} } = {}) {
  try {
    const readFile = deps.readFile ?? fs.readFileSync
    const writeFile = deps.writeFile ?? fs.writeFileSync
    const home = deps.home ?? os.homedir()
    const root = path.resolve(String(projectRoot ?? ''))
    const dir = runDir(runRoot(root, { home }).root, options.runId)
    fs.mkdirSync(dir, { recursive: true })

    const scans = await runDependencyScans({
      projectRoot: root,
      captureImpl: deps.capture,
      readdirSync: deps.readdirSync,
      existsSync: deps.existsSync,
      timeoutMs: deps.timeoutMs,
    })
    const { findings, leads } = classifyDependencyFindings({ npmAll: scans.npmAll, npmProd: scans.npmProd, dotnet: scans.dotnet, runId: options.runId })
    const data = { runId: options.runId, findings, leads, notRun: scans.notRun }
    writeFile(path.join(dir, 'deps.json'), `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    writeFile(path.join(dir, 'deps.md'), renderDepsMarkdown(data), 'utf8')

    const findingsFile = path.join(dir, 'findings.json')
    const existingFindings = readRunArrayFile(findingsFile, readFile, 'findings.json') ?? []
    const mergedFindings = [...existingFindings.filter(entry => entry?.source !== 'deps'), ...findings]
    writeFile(findingsFile, `${JSON.stringify(mergedFindings, null, 2)}\n`, 'utf8')

    // coverage.json：deps 只有自己的 D01 行（by 仍是 'baseline'、area A06），替换它的旧行——B 探针的行与
    // 其它手段（scanner / ai）的行原样保留；跑成 → done（备注写做了什么），任一项未执行 → not_done（备注
    // 带全部原因，让报告读者看到「未执行不是无漏洞」）
    const coverageFile = path.join(dir, 'coverage.json')
    const existingCoverage = readRunArrayFile(coverageFile, readFile, 'coverage.json') ?? []
    const note = scans.notRun.length > 0
      ? `D01：依赖漏洞未完成——${scans.notRun.map(entry => `${entry.tool}：${entry.reason}`).join('；')}`
      : `D01：依赖漏洞——npm audit ${scans.scanned.npmLocks} 个锁（全量 + --omit=dev）、dotnet package list ${scans.scanned.dotnetProjects} 个工程；发现 ${findings.length} 条、线索 ${leads.length} 条`
    const d01Row = { id: 'D01', area: DEPS_CATEGORY, by: 'baseline', status: scans.notRun.length > 0 ? 'not_done' : 'done', note }
    const mergedCoverage = [...existingCoverage.filter(entry => entry?.id !== 'D01'), d01Row]
    writeFile(coverageFile, `${JSON.stringify(mergedCoverage, null, 2)}\n`, 'utf8')

    return {
      code: findings.length > 0 || scans.notRun.length > 0 ? 1 : 0,
      output: {
        runId: options.runId,
        counts: { finding: findings.length, lead: leads.length, notRun: scans.notRun.length },
        reportPath: path.join(dir, 'deps.md'),
      },
    }
  } catch (error) {
    if (error instanceof SecError) return { code: 2, output: { code: error.code, message: error.message } }
    throw error
  }
}

// ----------------------------------------------------------------------------
// report 子命令
// ----------------------------------------------------------------------------

/** 结论文件 statuses 允许的状态值（note 落进哪个字段由 sec-report 的 CONCLUSION_NOTE_FIELD 定） */
const CONCLUSION_STATUSES = new Set(Object.keys(CONCLUSION_NOTE_FIELD))

/**
 * SKILL.md 的版本号（security-report.json 的 meta.skillVersion 用）：从技能入口的 frontmatter 读，
 * 版本只有一个出处；读不了（直接单测等）记 null，渲染成 '-'。
 */
function readSkillVersion(skillsDir) {
  try {
    const text = fs.readFileSync(path.join(String(skillsDir), 'tool-sec-test', 'SKILL.md'), 'utf8')
    const match = /^\s*version:\s*"([^"]+)"/m.exec(text)
    return match !== null ? match[1] : null
  } catch {
    return null
  }
}

/**
 * 读运行目录里的 JSON 对象文件（baseline.json / deps.json）：不存在或损坏都当空对象——报告缺哪个输入
 * 就按空处理、不报错（只跑了 target 的轮次也要能出报告）。它本身是脚本写的产物，损坏时不回写、不覆盖。
 */
function readRunObjectFile(file, readFile) {
  let text = null
  try {
    text = readFile(file, 'utf8')
  } catch {
    return {}
  }
  try {
    const parsed = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * cleanup.json → 第 7 节「残留清单」的摘要（一行小结 + 残留逐条；没有残留就写「无残留」）。
 * cleanup.json 不在 → null（调用方保持原占位文案）；删不成的（failed）也是残留，一并逐条列出。
 * 产物只写文件名、其余目标都是请求路径 / 容器 ID / 进程号——摘要会进安全报告，报告不写本机绝对路径。
 * 读不了或不是合法 JSON 不让摘要悄悄消失，写一句说明让读者去看运行目录的 cleanup.md。
 */
function cleanupLeftoversSummary(file, readFile) {
  let text = null
  try {
    text = readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    return 'cleanup.json 读不了，残留摘要取不了（详见运行目录的 cleanup.md）'
  }
  let data = null
  try {
    data = JSON.parse(text)
  } catch {
    data = null
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return 'cleanup.json 不是合法 JSON，残留摘要取不了（详见运行目录的 cleanup.md）'
  }
  const residue = Array.isArray(data.residue) ? data.residue.filter(entry => entry !== null && typeof entry === 'object' && entry.note !== '无') : []
  const failed = Array.isArray(data.failed) ? data.failed.filter(entry => entry !== null && typeof entry === 'object') : []
  const done = Array.isArray(data.done) ? data.done.length : 0
  if (residue.length + failed.length === 0) return '无残留'
  const lines = [`清理：完成 ${done} 项、失败 ${failed.length} 项、残留 ${residue.length + failed.length} 条（详见 cleanup.md）`]
  for (const entry of residue) lines.push(`- [${String(entry.kind ?? '?')}] ${String(entry.note ?? '')}`)
  for (const entry of failed) {
    const target = String(entry.target ?? '')
    const shown = entry.kind === 'artifact' ? path.basename(target) : target
    lines.push(`- [${String(entry.kind ?? '?')}] ${String(entry.action ?? '?')} ${shown} 失败：${String(entry.error ?? '未知原因')}`)
  }
  return lines.join('\n')
}

/**
 * report 子命令：读运行目录的产物渲染七节安全报告与交付摘要（判定 / 渲染在 sec-report）——
 * requireScope（need read）→ findings.json（缺视为空；不是合法数组退 2）→ --conclusion-file（可选：
 * { statuses: { <findingId>: 'fixed'|'deferred'|'excluded' }, notes: { <findingId>: string } }，按它覆盖
 * 对应条目的 status 与 fixedNote / deferredNote / exclusionReason——只在内存里改，过了 validateFindings
 * 才写回 findings.json（幂等，下次不带这个参数重跑也沿用；校验不过不落盘）；文件不是合法 JSON / 形状
 * 不对 / 有 findings.json 没有的 id / notes 里有而 statuses 里没有的 id 都退 2、报错不回显文件内容）→
 * validateFindings 不过退 2 并列出错误 → coverage.json 换算成结论的未执行：显式 not_done 行原样换算，
 * AI 行整格没有登记行的十格各补一条「未登记」（report-format 第 4 节：漏做的检查必须触发 P1——coverage
 * 缺失或 AI 漏登记都不许出 P3）→ conclude → writeReport（security-report.md / .json）。deps.json 的
 * leads 单列「依赖线索」（分诊前、不计入结论）；baseline.json 的 advice / notes 分别进第 7 节与第 6 节；
 * meta.scanners 按 scan.json 的 outcomes 经 scannerLines 填（文件不在 / 形状不对 → 空 →
 * 「无（AI 探测与基线照跑）」——计划 03 之前的轮次没有 scan.json）。退出码：P3 退 0、非 P3 退 1；门拦 /
 * 用法错 / 校验不过退 2。
 * stdout：{ command: 'report', level, verdict, counts, reportPath }。同输入两次渲染结果一致（幂等）——
 * 生成时间经 deps.now 注入，报告与交接产物不写本机绝对路径（scope.projectRoot / credentialsFile 不进）。
 * deps 可注入：home、readFile / writeFile、now。
 */
export async function reportCommand({ projectRoot, options, deps = {} } = {}) {
  try {
    const readFile = deps.readFile ?? fs.readFileSync
    const writeFile = deps.writeFile ?? fs.writeFileSync
    const now = deps.now ?? (() => new Date())
    const home = deps.home ?? os.homedir()
    const root = path.resolve(String(projectRoot ?? ''))
    const dir = runDir(runRoot(root, { home }).root, options.runId)
    const scope = requireScope(dir, { need: 'read' })

    const findingsFile = path.join(dir, 'findings.json')
    const findings = readRunArrayFile(findingsFile, readFile, 'findings.json') ?? []

    // --conclusion-file：AI 在修复闭环重验后 / 用户同意延后后 / 排除候选后写；覆盖只先改在内存里，
    // 与 findings.json 合并的结果过了 validateFindings 才写回（校验不过就退 2、findings.json 原样不动——
    // 不让本命令自己拒绝的状态先落盘）
    let conclusionFileGiven = false
    if (options.conclusionFile !== undefined) {
      const data = readJsonObjectFile(options.conclusionFile, '结论文件')
      const statuses = data.statuses ?? {}
      const conclusionNotes = data.notes ?? {}
      const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
      if (!isPlainObject(statuses) || !isPlainObject(conclusionNotes)) {
        throw new SecError('USAGE', `结论文件的形状不对（${options.conclusionFile}）：应为 { statuses: { <findingId>: 'fixed'|'deferred'|'excluded' }, notes: { <findingId>: string } }`)
      }
      for (const [id, status] of Object.entries(statuses)) {
        if (!CONCLUSION_STATUSES.has(status)) {
          throw new SecError('USAGE', `结论文件 statuses.${id} 的值只能是 fixed / deferred / excluded：${String(status)}`)
        }
      }
      for (const [id, note] of Object.entries(conclusionNotes)) {
        if (typeof note !== 'string') throw new SecError('USAGE', `结论文件 notes.${id} 的值必须是字符串`)
      }
      const knownIds = new Set(findings.filter(entry => entry !== null && typeof entry === 'object' && !Array.isArray(entry)).map(entry => String(entry.id ?? '')))
      const unknown = [...new Set([...Object.keys(statuses), ...Object.keys(conclusionNotes)])].filter(id => !knownIds.has(id))
      if (unknown.length > 0) {
        throw new SecError('USAGE', `结论文件里的 id 在 findings.json 里找不到：${unknown.join('、')}`)
      }
      // notes 里有而 statuses 里没有的 id 会让输入静默失效（note 哪儿也不落）——退 2 并列出
      const notesOnly = Object.keys(conclusionNotes).filter(id => !Object.prototype.hasOwnProperty.call(statuses, id))
      if (notesOnly.length > 0) {
        throw new SecError('USAGE', `结论文件 notes 里的这些 id 不在 statuses 里（notes 只随 statuses 一起生效）：${notesOnly.join('、')}`)
      }
      for (const [id, status] of Object.entries(statuses)) {
        const finding = findings.find(entry => entry !== null && typeof entry === 'object' && String(entry.id ?? '') === id)
        finding.status = status
        delete finding.exclusionReason
        delete finding.fixedNote
        delete finding.deferredNote
        if (conclusionNotes[id] !== undefined) finding[CONCLUSION_NOTE_FIELD[status]] = conclusionNotes[id]
      }
      conclusionFileGiven = true
    }

    const validation = validateFindings(findings)
    if (!validation.ok) {
      throw new SecError('USAGE', `findings.json 没过校验（${validation.errors.length} 处）：${validation.errors.join('；')}`)
    }
    if (conclusionFileGiven) writeFile(findingsFile, `${JSON.stringify(findings, null, 2)}\n`, 'utf8')

    const coverageRows = readRunArrayFile(path.join(dir, 'coverage.json'), readFile, 'coverage.json') ?? []
    const notDone = notDoneFromCoverage({ checks: coverageRows })
    const baselineData = readRunObjectFile(path.join(dir, 'baseline.json'), readFile)
    const depsData = readRunObjectFile(path.join(dir, 'deps.json'), readFile)
    // scan.json 在 → meta.scanners 经 scannerLines 填「扫描器与版本」；不在 / 形状不对 → []（渲染端保持
    // 占位文案「无（AI 探测与基线照跑）」——计划 03 之前的轮次没有 scan.json）
    const scanData = readRunObjectFile(path.join(dir, 'scan.json'), readFile)
    const conclusion = conclude({ findings, notDone })
    const meta = {
      runId: scope.runId,
      generatedAt: now().toISOString(),
      skillVersion: readSkillVersion(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')),
      scanners: scannerLines(Array.isArray(scanData.outcomes) ? scanData.outcomes : []),
    }
    // cleanup.json 在 → 第 7 节「残留清单」换成 cleanup 的摘要；不在保持占位文案（渲染端的兜底）
    const cleanupLeftovers = cleanupLeftoversSummary(path.join(dir, 'cleanup.json'), readFile)
    if (cleanupLeftovers !== null) meta.cleanupLeftovers = cleanupLeftovers
    const report = {
      scope,
      conclusion,
      findings,
      coverage: coverageRows,
      notDone,
      advice: Array.isArray(baselineData.advice) ? baselineData.advice : [],
      notes: Array.isArray(baselineData.notes) ? baselineData.notes : [],
      depsLeads: Array.isArray(depsData.leads) ? depsData.leads : [],
      meta,
    }
    const written = writeReport(dir, report, { writeFile })
    return {
      code: conclusion.level === 'P3' ? 0 : 1,
      output: { command: 'report', level: conclusion.level, verdict: conclusion.verdict, counts: countFindings(findings), reportPath: written.md },
    }
  } catch (error) {
    if (error instanceof SecError) return { code: 2, output: { code: error.code, message: error.message } }
    throw error
  }
}

// ----------------------------------------------------------------------------
// cleanup 子命令
// ----------------------------------------------------------------------------

/**
 * cleanup 子命令：停容器、收进程、删本轮新建的数据、删原始扫描产物与含令牌的文件、列残留（判定在 sec-cleanup）——
 * scope.json 在就先过门（requireScope need read；门拦 / 被手改退 2、什么都不清），不在记 null：进程 / 容器 /
 * 产物照清，数据项全部进残留「没有 scope，未删」。
 * 容器先核对再删：docker 的 name 过滤是子串匹配（name=sec-cl1 也命中 sec-cl10），所以 ps 带
 * --format '{{.ID}} {{.Names}}' 逐行核对——名字剥掉前导斜杠后与本轮 sec-<runId> 全等、ID 过 CONTAINER_ID_PATTERN
 * 才交给 docker rm -f；名字不全等的是别的轮次的容器，不碰、也不算残留；「ID 名字」形状解不出的行
 * （可能混入警告）计残留但不碰；docker 不可用 / ps 失败 → 不碰任何容器、记残留「容器无法核对
 * （docker 不可用）」；rm 失败的容器也进残留「容器删除失败」。
 * 数据项要删就以 A（没有就第一个可用别名）登录一次（scope.credentialsFile → loadCredentials →
 * Session.login，令牌只进内存、审计脱敏追加 audit.jsonl），经 session.request 发删除；没凭据 / 登录失败 →
 * 数据项全部进残留「无法登录，未删」（原因只写状态码 / 错误类别，不带凭据与文件内容）。
 * 端点表用 loadEndpointRows（框架 + 项目两份权限矩阵）；cleanup 不接受 --endpoints-file（CLI 契约不变）。
 * 产物：cleanup.md（renderCleanupMarkdown，非隔离测试库顶部注明「残留如实列出」）与 cleanup.json
 * （{ runId, isTestDatabase, done, failed, residue }，LF、两格缩进、尾换行）。report 的第 7 节在
 * cleanup.json 存在时把残留摘进 meta.cleanupLeftovers。
 * 退出码：有 failed 退 1，否则 0；门拦 / 用法错退 2。stdout：
 * { command: 'cleanup', runId, done, failed, residue, reportPath }——residue 只数有内容的条目
 * （固定种类的「无」不算）。全程任何输出与落盘文件不含令牌、口令、令牌文件内容。
 * 运行目录不在 → USAGE（本轮没跑过任何子命令的 runId 没什么可清，也不留一个空目录）。
 * deps 可注入：home、capture（docker / 进程启动时刻）、fetch（登录与删除请求）、writeFile / appendFile、
 * perSecond / timeoutMs（Session）、isAlive / startedAt / kill（进程核对与结束——测试注入假实现，
 * 不杀真实进程）。
 */
export async function cleanupCommand({ projectRoot, options, deps = {} } = {}) {
  try {
    const writeFile = deps.writeFile ?? fs.writeFileSync
    const appendFile = deps.appendFile ?? fs.appendFileSync
    const home = deps.home ?? os.homedir()
    const captureImpl = deps.capture ?? capture
    const isAliveImpl = deps.isAlive ?? isAlive
    const startedAtImpl = deps.startedAt ?? (pid => processStartedAt(pid, { captureImpl }))
    const killImpl = deps.kill ?? killProcessTree
    const root = path.resolve(String(projectRoot ?? ''))
    const dir = runDir(runRoot(root, { home }).root, options.runId)
    if (!fs.existsSync(dir)) throw new SecError('USAGE', `运行目录不存在（${dir}）：本轮还没跑过任何子命令，没有可清的`)
    // scope.json 在就过门；不在 / 损坏按没有处理（与 requireScope 的 SCOPE_MISSING 同一口径）
    const scope = readScope(dir) !== null ? requireScope(dir, { need: 'read' }) : null
    const endpointRows = loadEndpointRows({ adminSolutionRoot: detectProject(root).adminSolutionRoot })
    const planned = planCleanup({ runDir: dir, scope, endpointRows, runId: options.runId, isAliveImpl })
    let plan = planned.plan
    const planResidue = planned.residue

    // 容器先核对再删：docker 的 name 过滤是子串匹配（name=sec-cl1 也命中 sec-cl10），所以 ps 带 --format
    // 回「ID 名字」逐行核对——名字剥前导斜杠后与本轮的 sec-<runId> 全等才交给 rm -f；名字不全等的是别的轮次的
    // 容器，不碰、也不算本轮残留；「ID 名字」形状解不出的行（可能混入警告）与形状不对的 ID 同样不碰、计残留
    if (plan.some(item => item.kind === 'container')) {
      const ps = await captureImpl('docker', ['ps', '--filter', `name=sec-${options.runId}`, '--format', '{{.ID}} {{.Names}}'])
      plan = plan.filter(item => item.kind !== 'container')
      if (!ps?.ok) {
        planResidue.push({ kind: 'container', note: '容器无法核对（docker 不可用）' })
      } else {
        const containerTarget = `sec-${options.runId}`
        const lines = String(ps.stdout ?? '').split(/\r?\n/).map(line => line.trim()).filter(line => line !== '')
        const ids = []
        let unrecognized = 0
        for (const line of lines) {
          const parts = line.split(/\s+/)
          if (parts.length !== 2) { unrecognized++; continue }
          const [id, name] = parts
          // docker 的部分实现 Names 带前导斜杠（/sec-<runId>）——剥掉再比对，别让本轮容器收不进
          if (String(name).replace(/^\//, '') !== containerTarget) continue
          if (!CONTAINER_ID_PATTERN.test(id)) { unrecognized++; continue }
          ids.push(id)
        }
        if (unrecognized > 0) planResidue.push({ kind: 'container', note: `docker ps 返回了 ${unrecognized} 行输出不是『ID 名字』形状（可能混入警告），未核对` })
        plan = [...plan, ...ids.map(id => ({ kind: 'container', action: 'rm', target: id }))]
      }
    }

    // 数据项要删就登录一次：A（没有就第一个可用别名）；没凭据 / 登录失败 → 数据项全部进残留、不发包
    const dataItems = plan.filter(item => item.kind === 'data')
    let session = null
    if (dataItems.length > 0 && scope !== null) {
      let reason = null
      let credentials = null
      const credentialsFile = typeof scope.credentialsFile === 'string' && scope.credentialsFile !== '' ? scope.credentialsFile : null
      if (credentialsFile === null) reason = '没有凭据文件'
      if (reason === null) {
        try {
          credentials = loadCredentials(credentialsFile)
        } catch {
          reason = '凭据文件读不了或形状不对'
        }
      }
      const alias = credentials === null ? null : ACCOUNT_ALIASES.find(name => credentials.accounts[name] !== undefined) ?? null
      if (reason === null && alias === null) reason = '凭据文件里没有可用账号'
      if (reason === null) {
        try {
          const auditFile = path.join(dir, 'audit.jsonl')
          const audit = { push: entry => appendFile(auditFile, `${JSON.stringify(entry)}\n`, 'utf8') }
          session = new Session({ baseUrl: scope.target.url, scope, fetchImpl: deps.fetch, perSecond: deps.perSecond, timeoutMs: deps.timeoutMs, audit })
          await session.login(alias, credentials.accounts[alias])
          // 计划项里的别名是按 scope.accounts 推的，登录以凭据文件现读的为准——统一改成实际登录的别名
          plan = plan.map(item => item.kind === 'data' ? { ...item, alias } : item)
        } catch (error) {
          session = null
          reason = loginFailureReason(error)
        }
      }
      if (reason !== null) {
        session = null
        plan = plan.filter(item => item.kind !== 'data')
        planResidue.push({ kind: 'data', note: `无法登录，未删（${reason}；${dataItems.length} 项）` })
      }
    }

    const result = await executeCleanup(plan, { captureImpl, session, isAliveImpl, startedAtImpl, killImpl, pidFiles: planned.pidFiles, runDir: dir })

    // 汇总：固定种类在前，其次计划期残留，最后执行期动态条目
    const residue = [
      ...result.residue.filter(entry => RESIDUE_KINDS.includes(entry.kind)),
      ...planResidue,
      ...result.residue.filter(entry => !RESIDUE_KINDS.includes(entry.kind)),
    ]
    for (const item of result.failed.filter(entry => entry?.kind === 'container')) {
      residue.push({ kind: 'container', note: `容器删除失败（${item.target}）` })
    }
    const isTestDatabase = scope === null ? null : scope?.database?.isTest === true
    const data = { runId: options.runId, isTestDatabase, done: result.done, failed: result.failed, residue }
    writeFile(path.join(dir, 'cleanup.json'), `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    writeFile(path.join(dir, 'cleanup.md'), renderCleanupMarkdown({ runId: options.runId, isTestDatabase, done: result.done, failed: result.failed, residue }), 'utf8')
    return {
      code: result.failed.length > 0 ? 1 : 0,
      output: {
        command: 'cleanup',
        runId: options.runId,
        done: result.done.length,
        failed: result.failed.length,
        residue: residue.filter(entry => entry?.note !== '无').length,
        reportPath: path.join(dir, 'cleanup.md'),
      },
    }
  } catch (error) {
    if (error instanceof SecError) return { code: 2, output: { code: error.code, message: error.message } }
    throw error
  }
}

// ----------------------------------------------------------------------------
// scan 子命令
// ----------------------------------------------------------------------------

/** 扫描器的显示名（scannerLines 与 coverage 的 note 用）：名字只用 report-format 第 6 节的词汇 */
const SCANNER_DISPLAY_NAMES = Object.freeze({ zap: 'ZAP', nuclei: 'nuclei' })

/** 候选的 category → OWASP 类（report-format 第 1 节；没点名的记 null，类别列留空） */
const SCANNER_OWASP_CATEGORY = Object.freeze({
  xss: 'A03',
  sqli: 'A03',
  rfi: 'A03',
  'command-injection': 'A03',
  'code-injection': 'A03',
  'path-traversal': 'A03',
  'open-redirect': 'A01',
  'server-error': 'A05',
})

/** skipped 原因里的安装类词表（scannerLines 判「未安装」用）：Docker 不可用 / 未安装 / 只支持 Docker 镜像 / 没有模板 */
const INSTALL_REASON_PATTERN = /Docker 不可用|未安装|只支持 Docker 镜像|没有模板/

/**
 * 受保护端点清单（assessZapRun 的第 (b) 项：每个都要在历史里有 200）：端点表里 kind ∈ {login, permission,
 * bare}、GET、expect === 200、非 destructive、路径不含 { 占位 的行路径，最多 20 条；一条都没有 →
 * ['/api/manager/auth/info']（原型实测的受保护身份接口——没有端点表时也要能判「令牌在不在被带」）。
 * @param {Array<object>|null|undefined} rows 端点行
 * @returns {string[]}
 */
export function protectedPathsOf(rows) {
  const paths = (Array.isArray(rows) ? rows : [])
    .filter(row => row !== null && typeof row === 'object' && !Array.isArray(row)
      && (row.kind === 'login' || row.kind === 'permission' || row.kind === 'bare')
      && row.method === 'GET'
      && row.expect === 200
      && row.destructive !== true
      && typeof row.path === 'string' && row.path !== '' && !row.path.includes('{'))
    .map(row => row.path)
    .slice(0, 20)
  return paths.length > 0 ? paths : ['/api/manager/auth/info']
}

/**
 * 不让扫描器打的运维端点（设计 §6.5「只导入、不打」）：没给运维密钥时 ops-secret 行的路径（只进排除集合，
 * 扫描器不会碰它们）；给了运维密钥就空（v1 不收运维密钥，调用处固定传 null，留参数是为了不改接口）。
 * @param {Array<object>|null|undefined} rows 端点行
 * @param {{ opsSecret?: string|null }} [options]
 * @returns {string[]}
 */
export function opsSecretPaths(rows, { opsSecret = null } = {}) {
  if (opsSecret !== null) return []
  return (Array.isArray(rows) ? rows : [])
    .filter(row => row !== null && typeof row === 'object' && !Array.isArray(row)
      && row.kind === 'ops-secret' && typeof row.path === 'string' && row.path !== '')
    .map(row => row.path)
}

/**
 * 扫描器候选 → findings.json 的 Finding（计划 02 的形状）：
 *   id 'SEC-<runId>-S<三位序号>'；candidateId 是适配器的 id（去重与回溯用）；type 取候选的 category；
 *   category 是 OWASP 类（SCANNER_OWASP_CATEGORY，认不出 null）；evidence 的 request 取候选证据原文，
 *   空则 '<扫描器未给出证据文本>'（report 的校验要求 request / response 至少一个非空——扫描器没给证据的
 *   候选也要能进报告）；proposedSeverity 按 report-format 第 1 节的取候选顺序交给 proposeSeverity（类型键
 *   对得上查类型表、对不上按原始级别），不在这里自己查 SCANNER_SEVERITY；verified false、status
 *   'unconfirmed'（扫描器输出只是线索，复现与定性交给 AI 清单探测——入口铁律 6）；scan 记来源工具与轮次。
 * @param {object} candidate ScannerCandidate
 * @param {string} runId
 * @param {number} n 序号（从 1 起）
 */
export function toFinding(candidate, runId, n) {
  const category = typeof candidate?.category === 'string' ? SCANNER_OWASP_CATEGORY[candidate.category] ?? null : null
  const evidence = typeof candidate?.evidence === 'string' && candidate.evidence.trim() !== '' ? candidate.evidence : '<扫描器未给出证据文本>'
  return {
    id: `SEC-${String(runId ?? '')}-S${String(n).padStart(3, '0')}`,
    candidateId: candidate?.id,
    source: candidate?.source,
    type: candidate?.category,
    category,
    title: candidate?.title,
    endpoint: candidate?.endpoint,
    evidence: { request: evidence, response: '' },
    confidence: candidate?.confidence,
    rawSeverity: candidate?.rawSeverity,
    proposedSeverity: proposeSeverity({ type: candidate?.category, rawSeverity: candidate?.rawSeverity }),
    verified: false,
    status: 'unconfirmed',
    scan: { tool: candidate?.source, runId },
  }
}

/**
 * findings.json 的幂等并入（裁定 R3 同款）：byTool 是 { tool, candidates } 列表，只列本轮跑过的工具——
 * 先去掉 existing 里 source 等于这些工具的条目（本轮没跑的工具的旧条目保留），再把候选经 toFinding 追加
 * （序号连续编）。同一输入跑两次结果一致；本轮跑过但 0 候选的工具同样整组替换（旧的陈条目清出去）。
 * @param {Array<object>|null|undefined} existing findings.json 的现有条目
 * @param {Array<{ tool: string, candidates: object[] }>} byTool 本轮跑过的工具与其候选
 * @param {string} runId
 * @returns {Array<object>}
 */
export function mergeScannerFindings(existing, byTool, runId) {
  const ranTools = new Set((Array.isArray(byTool) ? byTool : []).map(entry => entry?.tool))
  const kept = (Array.isArray(existing) ? existing : [])
    .filter(entry => entry === null || typeof entry !== 'object' || !ranTools.has(entry.source))
  const appended = []
  for (const { candidates } of Array.isArray(byTool) ? byTool : []) {
    for (const candidate of Array.isArray(candidates) ? candidates : []) {
      appended.push(toFinding(candidate, runId, appended.length + 1))
    }
  }
  return [...kept, ...appended]
}

/**
 * coverage.json 的一条扫描器行：area 'all'（扫描器整体行——不进 30 格矩阵，report 的未执行换算按它给 P1）、
 * by 'scanner'；completed → done，其余（skipped / incomplete / failed）→ not_done。
 * @param {string} tool 工具名（身份只在 note 里体现——area 'all' 是整轮一行）
 * @param {string} status ScanOutcome 的 status
 * @param {string} note
 * @returns {{ area: string, by: string, status: string, note: string }}
 */
export function coverageEntryFor(tool, status, note) {
  return { area: 'all', by: 'scanner', status: status === 'completed' ? 'done' : 'not_done', note }
}

/**
 * coverage.json 的幂等并入：先去掉 by 'scanner' 且 area 'all' 的旧条目再追加（基线那头整组替换时放过
 * by !== 'baseline' 的行，扫描器行不会被冲掉；deps 的 D01 行同样不动）。
 * @param {Array<object>|null|undefined} existing coverage.json 的现有行
 * @param {Array<object>} entries 本轮的扫描器行
 * @returns {Array<object>}
 */
export function mergeCoverage(existing, entries) {
  const kept = (Array.isArray(existing) ? existing : [])
    .filter(entry => !(entry !== null && typeof entry === 'object' && entry.by === 'scanner' && entry.area === 'all'))
  return [...kept, ...(Array.isArray(entries) ? entries : [])]
}

/**
 * 「扫描器与版本」一行（report 第 2 节与交付说明用，只用 report-format 第 6 节的词汇）：名字 ZAP / nuclei；
 * stats.version 是非空字符串就带成 `ZAP 2.17.1`；completed → `：完成`；skipped 且原因属安装类
 * （Docker 不可用 / 未安装 / 只支持 Docker 镜像 / 没有模板）→ `：未安装`；其余 skipped / incomplete / failed
 * → `：未完成（<reason>）`。outcomes 来自 scan.json，文件不在保持 []（渲染端回落占位文案）。
 * @param {Array<object>|null|undefined} outcomes
 * @returns {string[]}
 */
export function scannerLines(outcomes) {
  const lines = []
  for (const outcome of Array.isArray(outcomes) ? outcomes : []) {
    if (outcome === null || typeof outcome !== 'object' || Array.isArray(outcome)) continue
    const name = SCANNER_DISPLAY_NAMES[outcome.tool] ?? String(outcome.tool ?? '?')
    const version = typeof outcome.stats?.version === 'string' && outcome.stats.version.trim() !== '' ? ` ${outcome.stats.version.trim()}` : ''
    const state = outcome.status === 'completed'
      ? '：完成'
      : outcome.status === 'skipped' && INSTALL_REASON_PATTERN.test(String(outcome.reason ?? ''))
        ? '：未安装'
        : `：未完成（${String(outcome.reason ?? '')}）`
    lines.push(`${name}${version}${state}`)
  }
  return lines
}

/** ScanOutcome 里的关键数字（scan.md 的本轮结果表用）：ZAP 看 urls / requests / alerts / rows / covered，
 *  nuclei 看 requests / findings / templates——其它的（redacted / logsSaved 等内部计数）不上报告 */
const SCANNER_KEY_STATS = Object.freeze({
  zap: ['urls', 'requests', 'alerts', 'rows', 'covered'],
  nuclei: ['requests', 'findings', 'templates'],
})

/**
 * scan.md（人读的一页）：一节「本轮结果」表（工具 / 状态 / 原因 / 关键数字）、一节「候选」按工具计数、
 * 一节「下一步」。候选都是未确认线索，交给 AI 清单探测复现、定级（设计铁律 6）；未完成的工具在安全报告里
 * 按 P1（重跑 report 看「未执行」）。
 * @param {{ runId: string, startedAt: string, finishedAt: string, outcomes: object[], candidates: { zap: number, nuclei: number } }} data
 * @returns {string}
 */
export function renderScanMarkdown({ runId, startedAt, finishedAt, outcomes, candidates }) {
  const counts = candidates !== null && typeof candidates === 'object' ? candidates : {}
  const lines = [`# 扫描报告（${runId ?? ''}）`, '']
  lines.push(`- 开始：${startedAt ?? '-'}；结束：${finishedAt ?? '-'}`, '')
  lines.push('## 本轮结果', '')
  lines.push('| 工具 | 状态 | 原因 | 关键数字 |', '|---|---|---|---|')
  for (const outcome of Array.isArray(outcomes) ? outcomes : []) {
    const name = SCANNER_DISPLAY_NAMES[outcome?.tool] ?? String(outcome?.tool ?? '?')
    const stats = outcome?.stats ?? {}
    const keys = SCANNER_KEY_STATS[outcome?.tool] ?? []
    const figures = keys
      .filter(key => stats[key] !== undefined && stats[key] !== null)
      .map(key => `${key} ${stats[key]}`)
      .join('、')
    lines.push(`| ${name} | ${String(outcome?.status ?? '?')} | ${String(outcome?.reason ?? '-')} | ${figures !== '' ? figures : '-'} |`)
  }
  lines.push('')
  lines.push('## 候选', '')
  lines.push(`- ZAP：${counts.zap ?? 0} 条`)
  lines.push(`- nuclei：${counts.nuclei ?? 0} 条`, '')
  lines.push('## 下一步', '')
  lines.push('候选都是未确认线索：交给 AI 清单探测复现、定级（入口铁律 6），不要直接当成发现；未完成的工具在安全报告里按 P1 处理（重跑 report 看「未执行」）。', '')
  return lines.join('\n')
}

/**
 * scan 子命令（计划 03）：扫描器的编排入口——ZAP（守护进程 + REST、自建策略）与 nuclei（一次性子进程）。
 * 顺序：requireScope（need read；缺 → SCOPE_MISSING 退 2）→ 工具可用性（deps.tools 直接注入避免真探测）
 * → 端点表与排除集合 → 前置门（不需要令牌；每个工具按序第一条命中即 skipped，文案固定）→ 有至少一个工具
 * 过了前置门才登录（都没过就不取令牌，一个登录包都不发；判定与原因文案照 baselineCommand 的现成写法；
 * 令牌只在内存里交给 runZapScan 与 writeNucleiHeader，不进任何输出、日志、scan.json / scan.md）→ ZAP 过了
 * 前置门而没有令牌记 skipped（固定文案），有令牌经 runZapScan（ZAP_API / ZAP_POLICY 在它内部转成该工具的
 * failed，不冒泡）→ nuclei 过了前置门就跑（有令牌先写 hdr-nuclei.txt，ZAP 被跳过时也要写；没令牌照跑，
 * coverage 的 note 写明未认证）→ findings.json / coverage.json / scan.json / scan.md 幂等落盘 → 退出 0。
 * 退出码：用法 / 门的问题退 2（SecError 照 baselineCommand 的接法），其余一律 0——skipped / incomplete /
 * failed 都不是 CLI 错误，report 据此给 P1；ran 列跑过的工具（completed / incomplete / failed 都算）。
 * stdout：{ runId, ran, skipped, incomplete, failed, candidates: { zap, nuclei } }。
 * 落盘边界：写进 scan.json / coverage.json / scan.md 与 stdout 的每个 reason / 备注统一过 maskLocalPaths
 * （本机绝对路径 → <路径>——失败原因是自由文本，常带挂载源路径），coverage 未完成 / 没跑成的备注以工具名
 * 开头（与 completed 的备注、scannerLines 同一写法）。
 * deps 可注入 capture / fetch / home / tools / sleep / now / platform（tools / sleep / now / platform 直达
 * detectTools / runZapScan / runNuclei）。
 */
export async function scanCommand({ projectRoot, options, deps = {} } = {}) {
  try {
    const readFile = deps.readFile ?? fs.readFileSync
    const writeFile = deps.writeFile ?? fs.writeFileSync
    const now = deps.now ?? (() => new Date())
    const home = deps.home ?? os.homedir()
    const root = path.resolve(String(projectRoot ?? ''))
    const dir = runDir(runRoot(root, { home }).root, options.runId)
    const scope = requireScope(dir, { need: 'read' })
    const startedAt = now().toISOString()

    const tools = deps.tools ?? await detectTools({ captureImpl: deps.capture, home })
    const want = options.only !== undefined ? [options.only] : ['zap', 'nuclei']

    // 端点表与排除集合（没有 Admin 解决方案根 → 空表；适配器自会带上默认排除——auth 的注销 / 刷新 / 重发）
    const endpointRows = loadEndpointRows({ adminSolutionRoot: detectProject(root).adminSolutionRoot })
    const excludePaths = deriveExcludePaths({ endpointRows, extra: opsSecretPaths(endpointRows) })
    const protectedPaths = protectedPathsOf(endpointRows)
    const expected401 = expected401For(endpointRows)

    const outcomesByTool = new Map()
    const skippedOutcome = (tool, reason) => ({
      tool, status: 'skipped', reason, startedAt: now().toISOString(), finishedAt: now().toISOString(), stats: {},
    })

    // 前置门（不需要令牌；每个工具按序第一条命中即 skipped，文案固定——单测与 SKILL.md 都按这个写）
    if (want.includes('zap')) {
      let reason = null
      if (tools.docker !== 'ok') reason = `Docker 不可用（${tools.docker}）：本轮不跑 ZAP`
      else if (tools.zap === 'missing') reason = 'ZAP 未安装（Docker 里没有镜像）：本轮不跑 ZAP'
      else if (tools.zap === 'local') reason = '本机 ZAP 不在当前驱动的支持范围（只支持 Docker 镜像）：本轮不跑 ZAP'
      else if (scope.target.environment === 'Production' || scope.database.isTest !== true) {
        reason = 'ZAP 接口扫描只在隔离测试库环境跑（含 -S：导入会对每个写端点各发一次带令牌的请求）'
      }
      if (reason !== null) outcomesByTool.set('zap', skippedOutcome('zap', reason))
    }
    if (want.includes('nuclei')) {
      let reason = null
      if (tools.nuclei === 'missing') reason = 'nuclei 未安装：本轮不跑 nuclei'
      else if (tools.nuclei === 'no-templates') reason = 'nuclei 没有模板：本轮不跑 nuclei'
      if (reason !== null) outcomesByTool.set('nuclei', skippedOutcome('nuclei', reason))
    }
    const zapRunnable = want.includes('zap') && !outcomesByTool.has('zap')
    const nucleiRunnable = want.includes('nuclei') && !outcomesByTool.has('nuclei')

    // 令牌：有至少一个工具过了前置门才取。判定与原因文案照 baselineCommand 的现成写法（同一句话，别改写）。
    // 审计数组不落盘（登录请求体带口令，这里根本不需要留）。
    let token = null
    let tokenReason = null
    if (zapRunnable || nucleiRunnable) {
      const credentialsFile = typeof scope.credentialsFile === 'string' && scope.credentialsFile !== '' ? scope.credentialsFile : null
      if (credentialsFile === null) {
        tokenReason = '没有凭据文件'
      } else if (scope.mode === 'production-readonly') {
        // 生产只读不调登录（防锁号）：登录尝试本身就是锁号风险，一个登录包都不发
        tokenReason = '生产只读模式下不发登录请求（防锁号）'
      } else {
        const credentials = loadCredentials(credentialsFile)
        const account = credentials.accounts.A ?? null
        if (account === null) {
          tokenReason = '没有账号'
        } else {
          const session = new Session({
            baseUrl: scope.target.url,
            scope,
            fetchImpl: deps.fetch,
            loginPath: credentials.loginPath,
            audit: [],
          })
          try {
            await session.login('A', account)
            token = session.tokenOf('A')
            if (token === null) tokenReason = '登录响应里没有令牌'
          } catch (error) {
            // 登录失败不阻断 scan：ZAP 记 skipped，nuclei 不带头文件照跑
            tokenReason = loginFailureReason(error)
          }
        }
      }
    }

    const ranCandidates = []
    // ZAP：过了前置门 → 没有令牌记 skipped（固定文案）；有令牌交给 runZapScan（它内部写 zap-mount/repl.txt）
    if (zapRunnable) {
      if (token === null) {
        const reason = tokenReason === '没有凭据文件'
          ? '没有凭据文件：未认证的接口扫描没有意义，本轮不跑 ZAP'
          : `${tokenReason}：拿不到令牌，本轮不跑 ZAP`
        outcomesByTool.set('zap', skippedOutcome('zap', reason))
      } else {
        const result = await runZapScan({
          runDir: dir,
          runId: options.runId,
          targetUrl: scope.target.url,
          token,
          endpointRows,
          excludePaths,
          protectedPaths,
          expected401,
          rules: options.zapRules !== undefined ? options.zapRules.split(',') : DEFAULT_ZAP_RULES,
          timeoutMs: (options.zapTimeout ?? 15) * 60000,
          captureImpl: deps.capture,
          sleep: deps.sleep,
          now: deps.now,
          platform: deps.platform,
        })
        outcomesByTool.set('zap', result.outcome)
        ranCandidates.push({ tool: 'zap', candidates: result.candidates })
      }
    }

    // nuclei：过了前置门 → 有令牌先写头文件（ZAP 被跳过时也要写——头文件不存在会让 nuclei 直接失败）；
    // 没令牌照跑（runNuclei 不带 -header）。runNuclei 永不 reject，任何异常都转成该工具的 failed。
    if (nucleiRunnable) {
      const headerFile = token === null ? null : writeNucleiHeader(dir, { token }).headerFile
      const result = await runNuclei({
        runDir: dir,
        targetUrl: scope.target.url,
        headerFile,
        maxMinutes: options.nucleiTimeout ?? 10,
        captureImpl: deps.capture,
        now: deps.now,
      })
      outcomesByTool.set('nuclei', result.outcome)
      ranCandidates.push({ tool: 'nuclei', candidates: result.candidates })
    }

    // 落盘边界的收口：每个 reason / 备注统一过 maskLocalPaths——扫描器失败 / 未完成的原因是自由文本
    // （容器起不来时 docker 的 stderr 首行常带挂载源路径），不冲进 scan.json / coverage.json / scan.md 与
    // stdout（交接产物不写本机绝对路径）；<令牌原因> 是固定短语，一并过一道是防御。findings 的候选不在这里
    // 打码——候选的脱敏由扫描器驱动负责（落盘自查 + 候选与落盘同源）
    const outcomes = want.map(tool => outcomesByTool.get(tool)).filter(entry => entry !== undefined)
      .map(entry => ({ ...entry, reason: entry.reason === null ? null : maskLocalPaths(entry.reason) }))
    const safeTokenReason = tokenReason === null ? null : maskLocalPaths(tokenReason)
    const candidates = { zap: 0, nuclei: 0 }
    for (const { tool, candidates: list } of ranCandidates) candidates[tool] = list.length

    // 落盘（幂等并入：findings 只替换跑过的工具的旧条目，coverage 只替换扫描器整体行）
    const findingsFile = path.join(dir, 'findings.json')
    const existingFindings = readRunArrayFile(findingsFile, readFile, 'findings.json') ?? []
    writeFile(findingsFile, `${JSON.stringify(mergeScannerFindings(existingFindings, ranCandidates, options.runId), null, 2)}\n`, 'utf8')

    const coverageFile = path.join(dir, 'coverage.json')
    const existingCoverage = readRunArrayFile(coverageFile, readFile, 'coverage.json') ?? []
    const coverageEntries = want.map(tool => {
      const outcome = outcomes.find(entry => entry.tool === tool)
      if (outcome.status === 'completed') {
        const stats = outcome.stats ?? {}
        const note = tool === 'zap'
          ? `ZAP：${stats.urls ?? 0} 个 URL、${stats.requests ?? 0} 次请求、${stats.alerts ?? 0} 条告警`
          : `nuclei：${stats.requests ?? 0} 次请求、${stats.findings ?? 0} 条${token === null ? `；未认证（${safeTokenReason}）` : ''}`
        return coverageEntryFor(tool, 'completed', note)
      }
      // 未完成 / 没跑成的备注以工具名开头（与 completed 的备注、scannerLines 的「ZAP：…」同一写法）
      return coverageEntryFor(tool, outcome.status, `${SCANNER_DISPLAY_NAMES[tool] ?? tool}：${outcome.reason ?? ''}`)
    })
    writeFile(coverageFile, `${JSON.stringify(mergeCoverage(existingCoverage, coverageEntries), null, 2)}\n`, 'utf8')

    const finishedAt = now().toISOString()
    const scanData = { runId: scope.runId, startedAt, finishedAt, tokenReason: safeTokenReason, outcomes, candidates }
    writeFile(path.join(dir, 'scan.json'), `${JSON.stringify(scanData, null, 2)}\n`, 'utf8')
    writeFile(path.join(dir, 'scan.md'), renderScanMarkdown({ runId: scope.runId, startedAt, finishedAt, outcomes, candidates }), 'utf8')

    return {
      code: 0,
      output: {
        runId: scope.runId,
        ran: outcomes.filter(entry => entry.status !== 'skipped').map(entry => entry.tool),
        skipped: outcomes.filter(entry => entry.status === 'skipped').map(entry => ({ tool: entry.tool, reason: entry.reason })),
        incomplete: outcomes.filter(entry => entry.status === 'incomplete').map(entry => ({ tool: entry.tool, reason: entry.reason })),
        failed: outcomes.filter(entry => entry.status === 'failed').map(entry => ({ tool: entry.tool, reason: entry.reason })),
        candidates,
      },
    }
  } catch (error) {
    if (error instanceof SecError) return { code: 2, output: { code: error.code, message: error.message } }
    throw error
  }
}

// ----------------------------------------------------------------------------
// main 与命令行入口
// ----------------------------------------------------------------------------

/** 子命令 → 它的实现（都接 { projectRoot, options, deps }，返回 { code, output }）；加子命令只记这一处 */
const COMMAND_IMPLEMENTATIONS = { target: targetCommand, detect: detectCommand, probe: probeCommand, baseline: baselineCommand, deps: depsCommand, report: reportCommand, cleanup: cleanupCommand, scan: scanCommand }

/** 已实现的子命令名单由上一行派生；其余命令解析照常、执行时退 2（速查里的命令是否都实现，收尾任务反向核对） */
export const IMPLEMENTED_COMMANDS = Object.keys(COMMAND_IMPLEMENTATIONS)

/**
 * CLI 的返回约定：{ code, stdout }——stdout 是它要打印的那一行 JSON。SecError（门拦 / 用法）退 2；
 * 意外错误也退 2 并在 message 里说明，不把堆栈打进输出。
 */
export async function main(argv, deps = {}) {
  try {
    const { command, projectRoot, options } = parseArgs(argv)
    const implementation = COMMAND_IMPLEMENTATIONS[command]
    if (implementation === undefined) {
      return { code: 2, stdout: JSON.stringify({ code: 'USAGE', message: `子命令尚未实现：${command}（已实现：${IMPLEMENTED_COMMANDS.join('、')}）` }) }
    }
    const { code, output } = await implementation({ projectRoot, options, deps })
    return { code, stdout: JSON.stringify(output) }
  } catch (error) {
    if (error instanceof SecError) return { code: 2, stdout: JSON.stringify({ code: error.code, message: error.message }) }
    return { code: 2, stdout: JSON.stringify({ code: 'USAGE', message: `意外失败：${String(error?.message ?? error)}` }) }
  }
}

/** 直接 node 本文件（含经符号链接）才接管标准输出与退出码；被 import 时不做任何事 */
const isDirectInvocation = (() => {
  try {
    const self = fs.realpathSync(fileURLToPath(import.meta.url))
    const given = process.argv[1] !== undefined ? fs.realpathSync(path.resolve(process.argv[1])) : null
    return given !== null && given === self
  } catch {
    return false
  }
})()

if (isDirectInvocation) {
  main(process.argv.slice(2)).then(({ code, stdout }) => {
    if (stdout) process.stdout.write(`${stdout}\n`)
    process.exitCode = code
  }).catch(() => {
    process.exitCode = 2
  })
}
