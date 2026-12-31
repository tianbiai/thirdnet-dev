// ============================================================================
// sec-deps.mjs — 依赖漏洞扫描（D01）：解析 npm audit / dotnet package list 的输出，分类成候选发现与线索
// ============================================================================
// 判定口径的单一出处是 references/baseline.md 的 D01 一节，本文件只是执行它；级别一律查 sec-severity 的映射
// 表（dep-critical / dep-high → Major），解析与分类里不写级别字面量：
//   解析     parseNpmAudit——npm audit --json 的 v2 输出（退出码 1 是「有发现」，由调用方当成功解析）；
//            parseDotnetVulnerable——dotnet package list --format json --vulnerable --include-transitive 的输出
//            （字段名按 .NET 10 的真实输出核对：topLevelPackages / transitivePackages / advisoryurl 全小写键）
//   分类     classifyDependencyFindings——prod（--omit=dev）的 high / critical 与 dotnet 的 High / Critical →
//            Finding（source 'deps'、status 'unconfirmed'、verified false——分诊前的候选）；dev-only、
//            moderate / low → 线索（不进 findings.json，明细在 deps.md）。dotnet 按「包 + 公告」去重：
//            同一公告经多条传递依赖重复出现只记一条
//   找文件   findDependencyFiles——package-lock.json 与 *.csproj，跳过 node_modules / bin / obj 与隐藏目录
//   计划     planDependencyCommands——npm 每个锁两条（全量 + --omit=dev；Windows 上 npm 是 .cmd，spawn 不带
//            shell 起不了，经 cmd.exe 转一手）；dotnet 每个工程一条 --project（只读工程文件，不还原、不构建）
//   执行     runDependencyScans——逐条计划经注入的 capture 跑并解析，不抛错：命令不可用 / 超时 / 输出不是
//            预期的 JSON / 没锁文件 / 工程未还原都进 notRun（「未执行」不是「无漏洞」）。命令的原始 stdout /
//            stderr 不进任何产物：只进解析结果与分类后的原因
//   渲染     renderDepsMarkdown——发现 / 线索 / 未执行三段，工程只写相对项目根的路径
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
  const vulnerabilities = data.vulnerabilities !== null && typeof data.vulnerabilities === 'object' && !Array.isArray(data.vulnerabilities)
    ? data.vulnerabilities
    : {}
  const items = []
  for (const [key, entry] of Object.entries(vulnerabilities)) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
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
  const items = []
  for (const project of Array.isArray(data.projects) ? data.projects : []) {
    if (project === null || typeof project !== 'object' || Array.isArray(project)) continue
    const projectPath = typeof project.path === 'string' ? project.path : ''
    for (const framework of Array.isArray(project.frameworks) ? project.frameworks : []) {
      if (framework === null || typeof framework !== 'object' || Array.isArray(framework)) continue
      const frameworkName = typeof framework.framework === 'string' ? framework.framework : ''
      const groups = [[framework.topLevelPackages, false], [framework.transitivePackages, true]]
      for (const [packages, transitive] of groups) {
        for (const pkg of Array.isArray(packages) ? packages : []) {
          if (pkg === null || typeof pkg !== 'object' || Array.isArray(pkg)) continue
          const name = typeof pkg.id === 'string' ? pkg.id : ''
          const version = typeof pkg.resolvedVersion === 'string' && pkg.resolvedVersion !== ''
            ? pkg.resolvedVersion
            : (typeof pkg.requestedVersion === 'string' ? pkg.requestedVersion : '')
          for (const vuln of Array.isArray(pkg.vulnerabilities) ? pkg.vulnerabilities : []) {
            if (vuln === null || typeof vuln !== 'object' || Array.isArray(vuln)) continue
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
 * needsDeployRecheck false，级别一律查映射表。工程与生态写进 endpoint 与证据，路径由调用方保证已是相对项目根的。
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

  // npm：只出现在全量结果里的是 dev-only（prod 结果没有它）；moderate / low 在全量侧也只记线索
  const prodNames = new Set((npmProd?.items ?? []).map(item => item.name))
  for (const item of npmAll?.items ?? []) {
    if (prodNames.has(item.name)) continue
    const severe = NPM_TYPE_OF[String(item.severity ?? '').toLowerCase()] !== undefined
    pushLead('npm', item.name, item.severity, severe ? 'dev-only' : `级别 ${item.severity}（dev-only）`)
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
 * 项目根两层树里找 package-lock.json（npm）与 *.csproj（dotnet）：跳过 node_modules / bin / obj 与隐藏目录。
 * 文件系统经 readdirSync 注入；列不了的条目当文件处理（按名字收，读不了的目录会漏掉，可接受）。
 * @returns {{ npmLocks: string[], dotnetProjects: string[] }} 绝对路径，按名字序（id 与命令序列稳定）
 */
export function findDependencyFiles(projectRoot, { readdirSync = fs.readdirSync } = {}) {
  const root = path.resolve(String(projectRoot ?? ''))
  const npmLocks = []
  const dotnetProjects = []
  const walk = dir => {
    let names
    try {
      names = readdirSync(dir).map(String).sort()
    } catch {
      return
    }
    for (const name of names) {
      if (name.startsWith('.') || DEPS_SKIP_DIRS.has(name)) continue
      const child = path.join(dir, name)
      let childNames = null
      try {
        childNames = readdirSync(child)
      } catch {
        // 文件（或读不了的目录）——按名字收；下面 walk 前已确认它列得开
      }
      if (childNames !== null) {
        walk(child)
        continue
      }
      if (name === 'package-lock.json') npmLocks.push(child)
      else if (name.toLowerCase().endsWith('.csproj')) dotnetProjects.push(child)
    }
  }
  walk(root)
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
 * npm audit 的输出是不是错误对象（{"error": …}——audit 端点取不到时 npm 输出它）：是 JSON 对象且带 error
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

/**
 * 跑全部依赖扫描：找依赖文件 → 逐条计划经注入的 capture 跑（env 整体传入 { ...process.env }，超时分钟级）→
 * 解析归并。不抛错、命令缺什么记什么：没锁文件 / 没工程文件、命令不可用、超时、输出不是预期的 JSON、工程
 * 没有还原产物（不代跑 dotnet restore）都进 notRun。npm 条目标注 project（锁文件相对项目根的目录）；dotnet
 * 条目的工程路径改写成相对项目根（根下之外的路径原样保留）。原始 stdout / stderr 不进返回值。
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
  /** dotnet 输出里的工程路径 → 相对项目根的 posix 路径；不在根下的（别的盘符这类）原样保留 */
  const projectRel = raw => {
    const text = String(raw ?? '')
    if (text === '') return ''
    if (path.isAbsolute(text)) {
      const rel = path.relative(root, text)
      if (rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/')
    }
    return text.split(path.sep).join('/')
  }
  const npmAll = { ok: false, total: 0, bySeverity: { critical: 0, high: 0, moderate: 0, low: 0 }, items: [] }
  const npmProd = { ok: false, total: 0, bySeverity: { critical: 0, high: 0, moderate: 0, low: 0 }, items: [] }
  const mergeNpm = (target, parsed, project) => {
    target.ok = target.ok || parsed.ok
    target.total += parsed.total
    for (const key of ['critical', 'high', 'moderate', 'low']) target.bySeverity[key] += parsed.bySeverity[key] ?? 0
    target.items.push(...parsed.items.map(item => ({ ...item, project })))
  }

  if (npmLocks.length === 0) {
    notRun.push({ tool: 'npm', reason: '没找到 package-lock.json，npm audit 未执行' })
  } else {
    for (const plan of planDependencyCommands({ npmLocks }, { platform })) {
      const result = await captureImpl(plan.command, plan.args, { timeoutMs, cwd: plan.cwd, env })
      const reason = notRunReason(result, plan)
      const project = relPosix(plan.cwd)
      if (reason !== null) {
        notRun.push({ tool: 'npm', reason: `${reason}（${project}）` })
        continue
      }
      const parsed = parseNpmAudit(result.stdout)
      if (!parsed.ok) {
        // {"error": …} 是审计端点（公告库）取不到，其余是输出形状不对——原因分开写，读者才知道往哪边查
        notRun.push({ tool: 'npm', reason: isAuditErrorOutput(result.stdout) ? `公告库取不到（离线或审计端点不可用，${project}）` : `输出不是预期的 JSON（${project}）` })
        continue
      }
      mergeNpm(plan.kind === 'npm-prod' ? npmProd : npmAll, parsed, project)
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
      const result = await captureImpl(plan.command, plan.args, { timeoutMs, cwd: plan.cwd, env })
      const reason = notRunReason(result, plan)
      if (reason !== null) {
        notRun.push({ tool: 'dotnet', reason: `${reason}：${relPosix(csproj)}` })
        continue
      }
      const parsed = parseDotnetVulnerable(result.stdout)
      if (!parsed.ok) {
        notRun.push({ tool: 'dotnet', reason: `输出不是预期的 JSON：${relPosix(csproj)}` })
        continue
      }
      dotnet.ok = true
      dotnet.items.push(...parsed.items.map(item => ({ ...item, project: projectRel(item.project) })))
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
  if (notRun.length === 0) lines.push('无。')
  for (const entry of notRun) lines.push(`- **${entry.tool}**：${entry.reason}`)
  if (notRun.length > 0) {
    lines.push('', '有未执行项不代表依赖没有漏洞：对应工具这一轮没有结论，补齐后重跑 `deps`。', '')
  }
  return lines.join('\n')
}
