// ============================================================================
// sec-deps.mjs — 依赖漏洞扫描（D01）：解析 npm audit / dotnet package list 的输出，分类成候选发现与线索
// ============================================================================
// 判定口径的单一出处是 references/baseline.md 的 D01 一节，本文件只是执行它；级别一律查 sec-severity 的映射
// 表（dep-critical / dep-high → Major），解析与分类里不写级别字面量：
//   解析     parseNpmAudit——npm audit --json 的 v2 输出（退出码 1 是「有发现」，由调用方当成功解析）；
//            形状门槛（顶层与条目级同理）：vulnerabilities 不是普通对象（缺键、v1 老输出、{"error": …}）、
//            任一条目不是普通对象 → ok false；
//            parseDotnetVulnerable——dotnet package list --format json --vulnerable --include-transitive 的输出
//            （字段名按 .NET 10 的真实输出核对：topLevelPackages / transitivePackages / advisoryurl 全小写键），
//            projects 不是数组、条目「在但形状不对」（frameworks / 包 / 漏洞条目非对象、列表非数组）→ ok false；
//            唯 frameworks 缺键不算（那是真实无漏洞形状）——「合法 JSON 没读懂」绝不落成「干净、0 发现」
//   分类     classifyDependencyFindings——prod（--omit=dev）的 high / critical 与 dotnet 的 High / Critical →
//            Finding（source 'deps'、status 'unconfirmed'、verified false——分诊前的候选）；dev-only、
//            moderate / low → 线索（不进 findings.json，明细在 deps.md）；prod 侧没跑成 → 线索不冒充
//            dev-only，reason 写「prod 侧未执行，dev / prod 归属未知」。dotnet 按「包 + 公告」去重：
//            同一公告经多条传递依赖重复出现只记一条
//   找文件   findDependencyFiles——package-lock.json 与 *.csproj，跳过 node_modules / bin / obj 与隐藏目录；
//            限深遍历、不跟随目录符号链接（成环的链接不能把遍历带进死循环）
//   计划     planDependencyCommands——npm 每个锁两条（全量 + --omit=dev；Windows 上 npm 是 .cmd，spawn 不带
//            shell 起不了，经 cmd.exe 转一手）；dotnet 每个工程一条 --project（只读工程文件，不还原、不构建）
//   执行     runDependencyScans——逐条计划经注入的 capture 跑并解析，不抛错：命令不可用 / 超时 / 输出不是
//            预期的 JSON（含「形状」不对）/ 没锁文件 / 工程未还原都进 notRun（「未执行」不是「无漏洞」）。
//            命令的原始 stdout / stderr 不进任何产物：只进解析结果与分类后的原因
//   渲染     renderDepsMarkdown——发现 / 线索 / 未执行三段，工程只写相对项目根的路径（根外只留文件名）
// 写运行目录、并 findings / coverage 是接线（sec-orchestrator.mjs 的 depsCommand）的事，本模块不做。
// ============================================================================

import fs from 'node:fs'
import path from 'node:path'
import { capture } from './sec-process.mjs'
import { proposeSeverity } from './sec-severity.mjs'

/** deps 发现的覆盖矩阵落点（baseline.md「覆盖矩阵落点」：D01 → A06；coverage 的行也用它，不另写一份） */
export const DEPS_CATEGORY = 'A06'

/** npm 的原始级别 → 类型键（dep-high / dep-critical，级别由映射表定）；名单外的级别都不成发现 */
const NPM_TYPE_OF = Object.freeze({ critical: 'dep-critical', high: 'dep-high' })
/** dotnet 的原始级别 → 类型键（输出里级别首字母大写） */
const DOTNET_TYPE_OF = Object.freeze({ Critical: 'dep-critical', High: 'dep-high' })

/** 命令超时的默认值：npm / dotnet 都可能很慢，给到分钟级 */
export const DEPS_TIMEOUT_MS = 120000

// ----------------------------------------------------------------------------
// 解析
// ----------------------------------------------------------------------------

/** 不是合法输出的返回值：ok false，交给调用方记 notRun「输出不是预期的 JSON」 */
const npmBadResult = () => ({ ok: false, total: 0, bySeverity: { critical: 0, high: 0, moderate: 0, low: 0 }, items: [] })

/**
 * npm audit --json 的输出 → 统计与逐条。ok 只表示「输出解析成功」——npm 退出码 1 是「有发现」，由调用方
 * 按成功解析，这里不看退出码。条目形状 { name, severity, isDirect, via, range, url, project? }：via 的对象
 * 条目归一成字符串（标题优先、名字兜底），公告地址单独带在 url（第一条公告的）；severity 统一小写；
 * project 由 runDependencyScans 标注（锁文件相对项目根的目录），本函数不填。metadata 缺了按条目计数。
 */
export function parseNpmAudit(text) {
  let data
  try {
    data = JSON.parse(String(text ?? ''))
  } catch {
    return npmBadResult()
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return npmBadResult()
  // audit 端点取不到（离线 / 镜像不支持）时 npm 输出的是 {"error": …} 这种 JSON 错误对象——它不是审计报告，
  // 当成「干净」会把没跑成记成无漏洞；解析失败让调用方记 notRun「公告库取不到」
  if (data.error !== undefined) return npmBadResult()
  // 形状门槛：vulnerabilities 缺了 / 不是对象（v1 老输出 `{"advisories":…}`、形状漂移、`{"foo":1}` 这类）绝不能
  // 落成「干净、0 发现」——解析失败让调用方记 notRun「输出不是预期的 JSON 形状」
  if (data.vulnerabilities === null || typeof data.vulnerabilities !== 'object' || Array.isArray(data.vulnerabilities)) return npmBadResult()
  const vulnerabilities = data.vulnerabilities
  const items = []
  for (const [key, entry] of Object.entries(vulnerabilities)) {
    // 条目级形状门槛：键在但条目不是普通对象 = 报告的这一部分没读懂（比如 `{"a":"text"}`）——静默丢掉会少报
    // 发现，与顶层缺键同口径，整体不算干净
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return npmBadResult()
    const viaList = Array.isArray(entry.via) ? entry.via : []
    const via = viaList.map(via => {
      if (typeof via === 'string') return via
      if (via !== null && typeof via === 'object') {
        return typeof via.title === 'string' && via.title !== '' ? via.title : String(via.name ?? via.source ?? '公告')
      }
      return String(via)
    })
    const url = viaList.find(via => via !== null && typeof via === 'object' && typeof via.url === 'string' && via.url !== '')
    items.push({
      name: typeof entry.name === 'string' && entry.name !== '' ? entry.name : key,
      severity: String(entry.severity ?? '').toLowerCase(),
      isDirect: entry.isDirect === true,
      via,
      range: typeof entry.range === 'string' && entry.range !== '' ? entry.range : null,
      url: typeof url?.url === 'string' ? url.url : null,
    })
  }
  const metadata = data.metadata !== null && typeof data.metadata === 'object' ? data.metadata.vulnerabilities : null
  const countOf = key => (typeof metadata?.[key] === 'number' ? metadata[key] : items.filter(item => item.severity === key).length)
  return {
    ok: true,
    total: typeof metadata?.total === 'number' ? metadata.total : items.length,
    bySeverity: { critical: countOf('critical'), high: countOf('high'), moderate: countOf('moderate'), low: countOf('low') },
    items,
  }
}

/**
 * dotnet package list --vulnerable --include-transitive --format json 的输出 → 逐条（「包 + 公告」各一条）。
 * 每个工程条目按 frameworks 展开：topLevelPackages 是直接依赖（transitive false）、transitivePackages 是传递
 * 依赖（transitive true）；真实输出里传递条目没有 requestedVersion，版本取 resolvedVersion 兜底 requestedVersion。
 * 公告地址的键按真实输出是全小写的 advisoryurl（advisoryUrl / url 的变体也认）。没有 vulnerabilities 的工程
 * 不出条目；不是 JSON / 不是对象 → ok false。ok 只表示「输出解析成功」，0 条是真干净。
 */
export function parseDotnetVulnerable(text) {
  let data
  try {
    data = JSON.parse(String(text ?? ''))
  } catch {
    return { ok: false, items: [] }
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return { ok: false, items: [] }
  // 形状门槛：projects 缺了 / 不是数组（形状漂移、problems 非空的错误输出）不当「干净、0 条」——解析失败
  // 让调用方记 notRun「输出不是预期的 JSON 形状」
  if (!Array.isArray(data.projects)) return { ok: false, items: [] }
  const items = []
  /** 条目级形状门槛（「在但不是预期形状」整体不算干净；返回值形状与顶层失败一致） */
  const badShape = () => ({ ok: false, items: [] })
  for (const project of data.projects) {
    if (project === null || typeof project !== 'object' || Array.isArray(project)) return badShape()
    const projectPath = typeof project.path === 'string' ? project.path : ''
    // frameworks 缺键是真实无漏洞形状（ok、0 条）；在但不是数组是形状漂移 → 整体不算干净
    if (project.frameworks !== undefined && !Array.isArray(project.frameworks)) return badShape()
    for (const framework of project.frameworks ?? []) {
      if (framework === null || typeof framework !== 'object' || Array.isArray(framework)) return badShape()
      const frameworkName = typeof framework.framework === 'string' ? framework.framework : ''
      const groups = [[framework.topLevelPackages, false], [framework.transitivePackages, true]]
      for (const [packages, transitive] of groups) {
        if (packages !== undefined && !Array.isArray(packages)) return badShape()
        for (const pkg of packages ?? []) {
          if (pkg === null || typeof pkg !== 'object' || Array.isArray(pkg)) return badShape()
          const name = typeof pkg.id === 'string' ? pkg.id : ''
          const version = typeof pkg.resolvedVersion === 'string' && pkg.resolvedVersion !== ''
            ? pkg.resolvedVersion
            : (typeof pkg.requestedVersion === 'string' ? pkg.requestedVersion : '')
          if (pkg.vulnerabilities !== undefined && !Array.isArray(pkg.vulnerabilities)) return badShape()
          for (const vuln of pkg.vulnerabilities ?? []) {
            if (vuln === null || typeof vuln !== 'object' || Array.isArray(vuln)) return badShape()
            const advisoryUrl = [vuln.advisoryurl, vuln.advisoryUrl, vuln.url].find(value => typeof value === 'string' && value !== '') ?? null
            items.push({
              project: projectPath,
              framework: frameworkName,
              name,
              version,
              severity: typeof vuln.severity === 'string' ? vuln.severity : '',
              advisoryUrl,
              transitive,
            })
          }
        }
      }
    }
  }
  return { ok: true, items }
}

// ----------------------------------------------------------------------------
// 分类
// ----------------------------------------------------------------------------

/**
 * 一条（包 + 公告）→ Finding（共享类型；分诊前的候选）：source 'deps'、status 'unconfirmed'、verified false、
 * needsDeployRecheck false，级别一律查映射表。工程与生态写进 endpoint 与证据；endpoint / 证据里的工程路径由
 * 调用方保证不含绝对路径（根下是相对项目根的，根外只有工程文件名）。
 */
function findingOf({ runId, serial, type, title, endpoint, request, response }) {
  return {
    id: serial === 1 ? `SEC-${runId}-D01` : `SEC-${runId}-D01-${serial}`,
    source: 'deps',
    type,
    category: DEPS_CATEGORY,
    title,
    endpoint,
    evidence: { request, response },
    proposedSeverity: proposeSeverity({ type }),
    verified: false,
    status: 'unconfirmed',
    needsDeployRecheck: false,
  }
}

/** 名字序的比较（版本、公告地址、工程做次序兜底）——同样的输入两次跑出同样的 id 靠它 */
const byName = (a, b) => `${a.name}\u0000${a.version ?? ''}\u0000${a.advisoryUrl ?? ''}\u0000${a.project ?? ''}`
  .localeCompare(`${b.name}\u0000${b.version ?? ''}\u0000${b.advisoryUrl ?? ''}\u0000${b.project ?? ''}`)

/**
 * 扫描结果 → 候选发现与线索（baseline.md D01 的分诊）：prod（--omit=dev）的 high / critical 与 dotnet 的
 * Critical / High → findings（分诊前的候选，级别查映射表）；dev-only、moderate / low → leads（不进
 * findings.json）。dotnet 按「包 + 公告」去重，被并掉的工程写进首条的详情。findings 的 id 用
 * SEC-<runId>-D01[-序号]（runId 由调用方传；顺序 npm 在前、dotnet 在后，各自按名字排——序列稳定）。
 * @returns {{ findings: Array, leads: Array<{ ecosystem: 'npm'|'dotnet', name: string, severity: string, reason: string }> }}
 */
export function classifyDependencyFindings({ npmAll, npmProd, dotnet, runId = '' } = {}) {
  const findings = []
  const leads = []
  const seenLead = new Set()
  const pushLead = (ecosystem, name, severity, reason) => {
    const key = `${ecosystem}\u0000${name}\u0000${severity}\u0000${reason}`
    if (seenLead.has(key)) return
    seenLead.add(key)
    leads.push({ ecosystem, name, severity, reason })
  }

  // npm：prod（--omit=dev）结果里的每条都是生产依赖——high / critical 成候选发现，moderate / low 记线索
  const npmProdFindings = []
  for (const item of npmProd?.items ?? []) {
    const type = NPM_TYPE_OF[String(item.severity ?? '').toLowerCase()]
    if (type === undefined) {
      pushLead('npm', item.name, item.severity, `级别 ${item.severity}`)
      continue
    }
    const project = typeof item.project === 'string' && item.project !== '' ? item.project : '.'
    const direction = item.isDirect === true ? '直接依赖' : '传递依赖'
    npmProdFindings.push({
      name: item.name,
      type,
      title: `依赖漏洞：${item.name}（${item.severity}）`,
      endpoint: `${project}/package-lock.json`,
      request: `npm audit --json --omit=dev（${project}）`,
      response: `npm；${direction}；漏洞范围 ${item.range ?? '未知'}；工程 ${project}`
        + `${Array.isArray(item.via) && item.via.length > 0 ? `；公告经 ${item.via.join('、')}` : ''}`
        + `${typeof item.url === 'string' && item.url !== '' ? `；公告：${item.url}` : ''}`,
    })
  }
  npmProdFindings.sort(byName)

  // npm：只出现在全量结果里的是 dev-only（prod 结果没有它）；moderate / low 在全量侧也只记线索。prod 侧
  // 没跑成时「是否 dev-only」无从判断——单独一类线索，不冒充 dev-only：prod 整体没跑成（ok 不真），或
  // 该锁的 prod 没跑成（runDependencyScans 在条目上标了 prodRan: false）
  const prodNames = new Set((npmProd?.items ?? []).map(item => item.name))
  const prodAttributionUnknown = item => item.prodRan === false || npmProd?.ok !== true
  for (const item of npmAll?.items ?? []) {
    if (prodNames.has(item.name)) continue
    const severe = NPM_TYPE_OF[String(item.severity ?? '').toLowerCase()] !== undefined
    pushLead('npm', item.name, item.severity, prodAttributionUnknown(item)
      ? 'prod 侧未执行，dev / prod 归属未知'
      : (severe ? 'dev-only' : `级别 ${item.severity}（dev-only）`))
  }

  // dotnet：Critical / High 成候选发现，Moderate / Low 记线索；按「包 + 公告」去重（同一公告经多条传递
  // 依赖重复出现只记一条），被并掉的工程写进首条详情
  const dotnetCandidates = []
  for (const item of dotnet?.items ?? []) {
    const type = DOTNET_TYPE_OF[item.severity]
    if (type === undefined) {
      pushLead('dotnet', item.name, item.severity, `级别 ${item.severity}`)
      continue
    }
    const project = typeof item.project === 'string' && item.project !== '' ? item.project : '.'
    dotnetCandidates.push({
      name: item.name,
      version: item.version,
      project,
      type,
      title: `依赖漏洞：${item.name} ${item.version}（${item.severity}）`,
      endpoint: project,
      request: `dotnet package list --format json --vulnerable --include-transitive（${project}）`,
      response: `.NET（${item.framework ?? '未知框架'}）；${item.transitive === true ? '传递依赖' : '直接依赖'}`
        + `；公告：${item.advisoryUrl ?? '未知'}；工程 ${project}`,
      dedupeKey: `${item.name}\u0000${item.advisoryUrl ?? ''}`,
    })
  }
  const dotnetFindings = []
  const seenDotnet = new Map()
  for (const candidate of dotnetCandidates.sort(byName)) {
    const first = seenDotnet.get(candidate.dedupeKey)
    if (first === undefined) {
      seenDotnet.set(candidate.dedupeKey, candidate)
      dotnetFindings.push(candidate)
    } else {
      first.response += `；另有工程：${candidate.project}`
    }
  }

  const ordered = [...npmProdFindings, ...dotnetFindings]
  ordered.forEach((candidate, index) => {
    findings.push(findingOf({ runId, serial: index + 1, ...candidate }))
  })
  return { findings, leads }
}

// ----------------------------------------------------------------------------
// 找依赖文件与命令计划
// ----------------------------------------------------------------------------

/** 找依赖文件时不进的目录（依赖、编译产物）；隐藏目录（名字以点开头）也跳过 */
const DEPS_SKIP_DIRS = new Set(['node_modules', 'bin', 'obj'])

/**
 * 遍历的目录层级上限。真实项目树不过几层（锁文件与工程文件都在浅层），封顶只为双保险：
 * 即便某层目录绕过了符号链接检查（比如注入的 readdirSync 给不出链接信息），也不会无限走下去。
 */
const DEPS_MAX_DEPTH = 12

/**
 * 项目根整棵树（限 DEPS_MAX_DEPTH 层深、不跟随目录符号链接——指回祖先的链接会成环）里找 package-lock.json
 * （npm）与 *.csproj（dotnet）：跳过 node_modules / bin / obj 与隐藏目录。文件系统经 readdirSync 注入，两种
 * 返回都认：带 withFileTypes 的 Dirent（真实 fs 的默认调用，用 isSymbolicLink 跳过目录链接）、普通文件名数组
 * （旧式注入，给不出链接信息，按文件名与「列不开即文件」处理）；列不了的条目当文件处理（按名字收，读不了的
 * 目录会漏掉，可接受）。
 * @returns {{ npmLocks: string[], dotnetProjects: string[] }} 绝对路径，按名字序（id 与命令序列稳定）
 */
export function findDependencyFiles(projectRoot, { readdirSync = fs.readdirSync } = {}) {
  const root = path.resolve(String(projectRoot ?? ''))
  const npmLocks = []
  const dotnetProjects = []
  const walk = (dir, depth) => {
    if (depth >= DEPS_MAX_DEPTH) return
    let entries
    try {
      // 码元序排序（不用 localeCompare：它会随环境变，破坏 id 与命令序列的跨机稳定性）
      entries = readdirSync(dir, { withFileTypes: true })
        .sort((a, b) => { const x = String(a?.name ?? a); const y = String(b?.name ?? b); return x < y ? -1 : x > y ? 1 : 0 })
    } catch {
      return
    }
    for (const entry of entries) {
      const name = typeof entry === 'string' ? entry : String(entry?.name ?? '')
      if (name === '' || name.startsWith('.') || DEPS_SKIP_DIRS.has(name)) continue
      const child = path.join(dir, name)
      const isDir = typeof entry?.isDirectory === 'function'
        ? entry.isDirectory()
        : (() => { try { readdirSync(child); return true } catch { return false } })()
      const isSymlink = typeof entry?.isSymbolicLink === 'function' ? entry.isSymbolicLink() : false
      if (isSymlink && isDir) continue
      if (isDir) {
        walk(child, depth + 1)
        continue
      }
      if (name === 'package-lock.json') npmLocks.push(child)
      else if (name.toLowerCase().endsWith('.csproj')) dotnetProjects.push(child)
    }
  }
  walk(root, 0)
  return { npmLocks, dotnetProjects }
}

/**
 * 依赖文件 → 命令计划：npm 每个锁两条（全量、--omit=dev；Windows 上 npm 是 .cmd，经 cmd.exe /d /s /c 转一手——
 * 与 sec-target 的 detectTools 同一做法），cwd 是锁文件所在目录；dotnet 每个工程一条 --project（只读工程文件，
 * 不还原、不构建），cwd 是工程所在目录。kind 标用途：npm-all / npm-prod / dotnet（执行方按它归并）。
 */
export function planDependencyCommands(files, { platform = process.platform } = {}) {
  const plans = []
  for (const lock of Array.isArray(files?.npmLocks) ? files.npmLocks : []) {
    const cwd = path.dirname(lock)
    const npmPlan = (args, kind) => (platform === 'win32'
      ? { tool: 'npm', command: 'cmd.exe', args: ['/d', '/s', '/c', 'npm', ...args], cwd, kind }
      : { tool: 'npm', command: 'npm', args, cwd, kind })
    plans.push(npmPlan(['audit', '--json'], 'npm-all'))
    plans.push(npmPlan(['audit', '--json', '--omit=dev'], 'npm-prod'))
  }
  for (const csproj of Array.isArray(files?.dotnetProjects) ? files.dotnetProjects : []) {
    plans.push({
      tool: 'dotnet',
      command: 'dotnet',
      args: ['package', 'list', '--project', csproj, '--format', 'json', '--vulnerable', '--include-transitive'],
      cwd: path.dirname(csproj),
      kind: 'dotnet',
    })
  }
  return plans
}

// ----------------------------------------------------------------------------
// 执行
// ----------------------------------------------------------------------------

/** 一条 capture 结果 → 未执行原因；null 表示输出可以交给解析（npm 退出码 1 是「有发现」，不算错误） */
function notRunReason(result, plan) {
  if (result.timedOut) return '超时'
  if (result.code === null) return '命令不可用'
  // Windows 上 npm 经 cmd.exe 转手，找不到命令时 cmd.exe 自己退 9009（spawn 不报 ENOENT）
  if (plan.command === 'cmd.exe' && result.code === 9009) return '命令不可用'
  return null
}

/**
 * 识别 npm audit 的输出是不是错误对象（{"error": …}——audit 端点取不到时 npm 输出它）：是 JSON 对象且带 error
 * 键就算。只用来选 notRun 的原因措辞，不让错误对象的内容进任何产物。
 */
function isAuditErrorOutput(text) {
  try {
    const data = JSON.parse(String(text ?? ''))
    return data !== null && typeof data === 'object' && !Array.isArray(data) && data.error !== undefined
  } catch {
    return false
  }
}

/** 文本是不是能解析成 JSON 对象——只用来选 notRun 的原因措辞（「形状」不对还是「根本不是 JSON」） */
function parsesToJsonObject(text) {
  try {
    const data = JSON.parse(String(text ?? ''))
    return data !== null && typeof data === 'object' && !Array.isArray(data)
  } catch {
    return false
  }
}

/**
 * 跑全部依赖扫描：找依赖文件 → 逐条计划经注入的 capture 跑（env 整体传入 { ...process.env }，超时分钟级）→
 * 解析归并。不抛错、命令缺什么记什么：没锁文件 / 没工程文件、命令不可用、超时、输出不是预期的 JSON（含
 * 「JSON 合法但缺预期键 / 条目形状不对」的形状档）、工程没有还原产物（不代跑 dotnet restore）都进 notRun。
 * npm 条目标注 project（锁文件相对项目根的目录）与 prodRan（该锁 prod 侧跑成没有）；dotnet 条目的工程路径
 * 改写成相对项目根，项目根之外只留工程文件名——任何情况下不写绝对路径。原始 stdout / stderr 不进返回值。
 * @returns {Promise<{ npmAll: object, npmProd: object, dotnet: object, notRun: Array<{ tool: string, reason: string }>, scanned: { npmLocks: number, dotnetProjects: number } }>}
 */
export async function runDependencyScans({
  projectRoot,
  captureImpl = capture,
  files = null,
  readdirSync = fs.readdirSync,
  existsSync = fs.existsSync,
  timeoutMs = DEPS_TIMEOUT_MS,
  env = { ...process.env },
  platform = process.platform,
} = {}) {
  const root = path.resolve(String(projectRoot ?? ''))
  const found = files ?? findDependencyFiles(root, { readdirSync })
  const npmLocks = Array.isArray(found?.npmLocks) ? found.npmLocks : []
  const dotnetProjects = Array.isArray(found?.dotnetProjects) ? found.dotnetProjects : []
  const notRun = []
  const relPosix = target => {
    const rel = path.relative(root, path.resolve(String(target)))
    return rel === '' ? '.' : rel.split(path.sep).join('/')
  }
  /** dotnet 输出里的工程路径 → 相对项目根的 posix 路径；项目根之外只留工程文件名——任何情况下不写绝对路径 */
  const projectRel = raw => {
    const text = String(raw ?? '')
    if (text === '') return ''
    if (path.isAbsolute(text)) {
      const rel = path.relative(root, text)
      if (rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/')
      return path.basename(text)
    }
    return text.split(path.sep).join('/')
  }
  const npmAll = { ok: false, total: 0, bySeverity: { critical: 0, high: 0, moderate: 0, low: 0 }, items: [] }
  const npmProd = { ok: false, total: 0, bySeverity: { critical: 0, high: 0, moderate: 0, low: 0 }, items: [] }
  const mergeNpm = (target, parsed, project, prodRan) => {
    target.ok = target.ok || parsed.ok
    target.total += parsed.total
    for (const key of ['critical', 'high', 'moderate', 'low']) target.bySeverity[key] += parsed.bySeverity[key] ?? 0
    // npmAll 的条目带 prodRan（该锁的 prod 侧跑成没有）——prod 没跑成的锁，「是否 dev-only」未知（classify 用）
    target.items.push(...parsed.items.map(item => (prodRan === undefined ? { ...item, project } : { ...item, project, prodRan })))
  }
  /** 跑一条计划并解析：成功给 { parsed }，失败给 { reason }（工程名由外层拼） */
  const runAndParse = async (plan, tool) => {
    const result = await captureImpl(plan.command, plan.args, { timeoutMs, cwd: plan.cwd, env })
    const reason = notRunReason(result, plan)
    if (reason !== null) return { reason }
    const parsed = tool === 'npm' ? parseNpmAudit(result.stdout) : parseDotnetVulnerable(result.stdout)
    if (!parsed.ok) {
      // 三种失败分开写，读者才知道往哪边查：{"error": …} 是公告库（审计端点）取不到；JSON 合法但缺预期键
      // （含条目「在但形状不对」）是形状不对（v1 老输出、漂移）；其余（含非 JSON 文本）是输出不是预期的 JSON
      if (tool === 'npm' && isAuditErrorOutput(result.stdout)) return { reason: '公告库取不到：离线或审计端点不可用' }
      return { reason: parsesToJsonObject(result.stdout) ? '输出不是预期的 JSON 形状' : '输出不是预期的 JSON' }
    }
    return { parsed }
  }

  if (npmLocks.length === 0) {
    notRun.push({ tool: 'npm', reason: '没找到 package-lock.json，npm audit 未执行' })
  } else {
    // 计划按「全量、prod」成对生成（planDependencyCommands 的顺序）；先跑完成对再归并，全量条目才能带上
    // 该锁 prod 侧跑成与否的标注
    const npmPlans = planDependencyCommands({ npmLocks }, { platform })
    for (let i = 0; i < npmPlans.length; i += 2) {
      const allPlan = npmPlans[i]
      const prodPlan = npmPlans[i + 1] ?? null
      const project = relPosix(allPlan.cwd)
      const allOutcome = await runAndParse(allPlan, 'npm')
      // 计划器恒成对生成（全量、prod），这个兜底不该触发；真触发说明是内部错误，原因照实说
      const prodOutcome = prodPlan !== null ? await runAndParse(prodPlan, 'npm') : { reason: 'prod 侧计划缺失：内部错误' }
      if (allOutcome.reason !== undefined) notRun.push({ tool: 'npm', reason: `${allOutcome.reason}（${project}）` })
      if (prodOutcome.reason !== undefined) notRun.push({ tool: 'npm', reason: `${prodOutcome.reason}（${project}）` })
      if (allOutcome.parsed !== undefined) mergeNpm(npmAll, allOutcome.parsed, project, prodOutcome.parsed !== undefined)
      if (prodOutcome.parsed !== undefined) mergeNpm(npmProd, prodOutcome.parsed, project)
    }
  }

  const dotnet = { ok: false, items: [] }
  if (dotnetProjects.length === 0) {
    notRun.push({ tool: 'dotnet', reason: '没找到工程文件（*.csproj），dotnet package list 未执行' })
  } else {
    for (const csproj of dotnetProjects) {
      // 不代跑 dotnet restore（要联网且写 obj/）：还原产物不在就记未执行，让调用方先还原
      if (!existsSync(path.join(path.dirname(csproj), 'obj', 'project.assets.json'))) {
        notRun.push({ tool: 'dotnet', reason: `工程未还原（先 dotnet restore）：${relPosix(csproj)}` })
        continue
      }
      const [plan] = planDependencyCommands({ dotnetProjects: [csproj] }, { platform })
      const outcome = await runAndParse(plan, 'dotnet')
      if (outcome.reason !== undefined) {
        notRun.push({ tool: 'dotnet', reason: `${outcome.reason}：${relPosix(csproj)}` })
        continue
      }
      dotnet.ok = true
      dotnet.items.push(...outcome.parsed.items.map(item => ({ ...item, project: projectRel(item.project) })))
    }
  }
  return { npmAll, npmProd, dotnet, notRun, scanned: { npmLocks: npmLocks.length, dotnetProjects: dotnetProjects.length } }
}

// ----------------------------------------------------------------------------
// 渲染（deps.md；发现 / 线索 / 未执行三段，数字与原因照实）
// ----------------------------------------------------------------------------

/**
 * deps 结果 → Markdown 报告。三段：发现（编号、类型 / 候选级别 / 未确认标注、工程、依据与详情）、线索
 * （生态 / 名字 / 级别 / 原因）、未执行（工具 / 原因 + 「未执行不是无漏洞」的提醒）。原始命令输出不进报告。
 */
export function renderDepsMarkdown({ runId = '', findings = [], leads = [], notRun = [] } = {}) {
  const lines = []
  lines.push(`# 依赖漏洞报告（${runId}）`, '')
  lines.push(`## 发现（${findings.length} 条）`, '')
  if (findings.length === 0) lines.push('本轮依赖扫描没有 prod 侧 high / critical 的候选发现。', '')
  for (const finding of findings) {
    lines.push(`### ${finding.id} ${finding.title}`)
    lines.push(`- 类型 ${finding.type}；候选级别 ${finding.proposedSeverity ?? '-'}；状态 ${finding.status}（未确认线索：可达性分诊后定性）`)
    lines.push(`- 工程：${finding.endpoint}`)
    lines.push(`- 依据：${finding.evidence?.request ?? ''}`)
    lines.push(`- 详情：${finding.evidence?.response ?? ''}`)
    lines.push('')
  }
  lines.push(`## 线索（${leads.length} 条）`, '')
  if (leads.length === 0) lines.push('无。')
  for (const lead of leads) lines.push(`- [${lead.ecosystem}] ${lead.name}（${lead.severity}）：${lead.reason}`)
  lines.push('')
  lines.push(`## 未执行（${notRun.length} 条）`, '')
  if (notRun.length === 0) lines.push('无。', '')
  for (const entry of notRun) lines.push(`- **${entry.tool}**：${entry.reason}`)
  if (notRun.length > 0) {
    lines.push('', '有未执行项不代表依赖没有漏洞：对应工具这一轮没有结论，补齐后重跑 `deps`。', '')
  }
  return lines.join('\n')
}
