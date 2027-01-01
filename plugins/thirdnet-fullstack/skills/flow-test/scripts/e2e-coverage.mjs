// e2e-coverage.mjs — flow-test 的覆盖对账（功能覆盖：模块 / 测点；不是代码行覆盖）
// ============================================================================
// 由 e2e-orchestrator.mjs 的 coverage 子命令调用，本身不是入口。全程只读被测项目，
// 只往轮次目录写 coverage.json / coverage.md / coverage-notes.json。
//
// 口径（写进报告时要原样交代）：
//   测点   可从代码与规格枚举出来的功能单元。TS 通道：Controller 的每个端点、界面入口
//          （views 下的页面、小程序 pages.json 的页）、业务流程（模型按 spec 补）；
//          Python 通道：TEST_PLAN 里的功能点（任意技术栈枚举不了，全部由 notes 的 add 给）。
//   已覆盖 本轮至少有一条**通过**的用例命中它。失败 / 隔离 / 本轮没跑的用例不算覆盖。
//   覆盖率 已覆盖 /（测点总数 − 未纳入）。另给模块覆盖率：有测点被覆盖的模块 / 全部模块。
//          不设硬阈值，不用它定风险级别——它回答的是「哪些还没测到、为什么、怎么手工补」。
//
// 做三件事：
//   1. 清单（分母）：按行扫 Controller 源码（认模板写法：类上 [Route]，动作上 [HttpGet("x")] /
//      [HttpPost]，同一属性块里的 [PermissionAuthorize]），从 views / pages.json 列界面入口。
//   2. 用例台账：本轮 Playwright JSON 报告 / reports/findings.json 里的每一条用例与状态
//      （report 子命令只带失败与跳过，通过的不带，这里要全量）。
//   3. 归属与判定：端点按「用例源码里引用了它的路径」对到用例——路径写在 spec 的用例体里是
//      精确归属（按行号落到用例）；写在 helper / 页面对象里，按「最近的具名声明 + 导入它的
//      spec 里调用了这个名字的用例」推断，对不到具体用例时退到导入文件的全部用例并标低置信。
//      界面入口按页面对象归属（名称能唯一对上的自动配对，其余留待对账）。
//      然后合并 notes（判定 / 补充清单 / 原因编码 / 手工测试建议）、校验、算数、出 coverage.md。
//
// 保守方向：认不出的写法（字符串拼接的路径、没有类路由的动作）只会让测点落到「未覆盖 / 待对账」，
// 不会凭空多算覆盖。模型可以用 notes 覆盖任何一条机械判定，但「已覆盖」必须指到本轮通过的用例。
// ============================================================================

import fs from 'node:fs'
import path from 'node:path'

/** 覆盖对账的口径版本（写进 coverage.json，日后口径变了好区分） */
export const COVERAGE_VERSION = 1

/** notes 文件在轮次目录里的名字；也可以用 --notes 指到别处（沿用上一轮的判定） */
export const NOTES_FILE = 'coverage-notes.json'

/** 未覆盖 / 未纳入的原因编码。notes 里只写编码，渲染时换成文字 */
export const REASONS = {
  'external-dependency': '外部依赖（短信、支付、第三方回调等，隔离环境里不可达或不可控）',
  'non-deterministic': '触发方式不确定（时序、并发、定时任务，没有确定性的触发方式）',
  'product-constraint': '产品约束（没有入口或不允许的操作，如无删除接口、只读字段）',
  'env-missing': '环境缺组件（本轮环境缺的组件：开发者工具、外部服务、专用栈）',
  'out-of-scope': '范围外（有意不纳入：target.json 排除、90-env-specific 独立跑法、非本项目功能）',
  'base-capability': '底座能力不足（需要底座没有的界面操作，或要改框架文件——本技能不改）',
  'implicit-only': '仅隐式调用（由前端 / 框架自动调用，没有可独立断言的入口）',
  'todo': '待补用例（可测但还没写用例，没有客观障碍）',
  'accepted-risk': '风险接受（用户 / 团队决定不测）',
}

export const STATUS_LABEL = {
  covered: '已覆盖',
  failed: '有用例未通过',
  isolated: '隔离中',
  notRun: '本轮未执行',
  uncovered: '未覆盖',
  excluded: '未纳入',
  pending: '待对账',
}

export const KIND_LABEL = { endpoint: '端点', page: '界面入口', flow: '业务流程', api: '接口', job: '后台任务', other: '其它' }
const KINDS = Object.keys(KIND_LABEL)

/** notes 里允许写的最终状态（待对账不能作为最终状态） */
const FINAL_STATUS = ['covered', 'failed', 'isolated', 'notRun', 'uncovered', 'excluded']

export const EVIDENCE_LABEL = {
  literal: '用例体内的路径字面量',
  helper: 'helper 里的路径（按导入与调用推断）',
  'helper-file': 'helper 里的路径（只对到导入它的文件，未定位到具体用例）',
  'page-object': '页面对象',
  menu: '用例体里按菜单文字进入',
  'menu-helper': '按菜单文字进入（写在 helper 里，按调用链推断）',
  notes: 'notes 判定',
}

const SPEC_FILE_RE = /\.(?:spec|test)\.[cm]?[jt]sx?$/
const SOURCE_FILE_RE = /\.(?:[cm]?[jt]sx?|vue)$/
const TEST_DECL_RE = /^\s*(?:test|it)(?:\.(?:only|skip|fixme|slow|fail|concurrent))?\s*\(/
const PATH_HINT_RE = /['"`][^'"`\n]*\/[A-Za-z0-9_$]/
const KEYWORD_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'constructor', 'test', 'it', 'describe', 'await', 'new', 'typeof', 'export', 'import'])
const NOISE_DIRS = new Set(['node_modules', '.e2e-runtime', 'test-results', 'playwright-report', 'bin', 'obj', '.git', '.svn', '.tw', 'dist', '__pycache__', '.venv', 'venv', 'e2e', 'e2e-tests', 'Tests'])
const PASSED = new Set(['passed', 'flaky'])

const toPosix = value => String(value).split(path.sep).join('/')
const escapeRe = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const isParam = segment => segment.includes('{')
const indentOf = line => (line.match(/^[ \t]*/) ?? [''])[0].length
const stripStrings = text => text.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""')

function skipString(text, start) {
  const quote = text[start]
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === '\\') { i += 1; continue }
    if (text[i] === quote) return i
  }
  return text.length
}

/** text 以 [ 开头时返回配对的 ] 的下标（字符串里的不算）；没配平返回 -1 */
function closeBracket(text) {
  let depth = 0
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '"') { i = skipString(text, i); continue }
    if (ch === '[') depth += 1
    else if (ch === ']') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** 一段属性文本（不含外层方括号）拆成一个个属性：名字 + 字符串实参 */
function parseAttributes(text) {
  const inner = text.trim().replace(/^\[|\]$/g, '')
  const parts = []
  let depth = 0
  let current = ''
  for (const ch of inner) {
    if ('([{<'.includes(ch)) depth += 1
    else if (')]}>' .includes(ch)) depth = Math.max(0, depth - 1)
    if (ch === ',' && depth === 0) {
      parts.push(current)
      current = ''
    } else current += ch
  }
  parts.push(current)
  const out = []
  for (const part of parts) {
    const match = stripStrings(part).trim().match(/^([\w.]+)\s*(?:\(|$)/)
    if (!match) continue
    out.push({ name: match[1].split('.').pop(), args: [...part.matchAll(/"([^"]*)"/g)].map(item => item[1]) })
  }
  return out
}

const braceDelta = bare => (bare.match(/\{/g) ?? []).length - (bare.match(/\}/g) ?? []).length

const normalizeRoute = route => route.replace(/\/{2,}/g, '/')

function joinRoute(base, template) {
  const tpl = String(template ?? '').trim()
  if (tpl.startsWith('/')) return normalizeRoute(tpl)
  if (tpl.startsWith('~/')) return normalizeRoute(tpl.slice(1))
  const head = String(base ?? '').replace(/^\/+|\/+$/g, '')
  return normalizeRoute(`/${[head, tpl.replace(/^\/+|\/+$/g, '')].filter(Boolean).join('/')}`)
}

function takeAction(cls, pending, bare, file) {
  const http = pending.find(attr => /^Http(?:Get|Post|Put|Delete|Patch)$/.test(attr.name))
  const routeAttr = pending.find(attr => attr.name === 'Route')
  if (!http && !(routeAttr && !cls.abstract)) return
  if (cls.abstract) return
  const template = http ? (http.args[0] ?? '') : routeAttr.args[0]
  if (!cls.route && !String(template).startsWith('/')) {
    cls.problems.push(`类上没有 [Route]，动作模板「${template}」不是绝对路径，拼不出完整路由`)
    return
  }
  const method = (bare.match(/([A-Za-z_]\w*)\s*\(/) ?? [])[1] ?? '（未知方法）'
  cls.endpoints.push({
    controller: cls.controller,
    file,
    action: method,
    method: http ? http.name.slice(4).toUpperCase() : 'ANY',
    route: joinRoute(cls.route, template),
    permissions: pending.filter(attr => attr.name === 'PermissionAuthorize').flatMap(attr => attr.args),
    allowAnonymous: pending.some(attr => attr.name === 'AllowAnonymous'),
  })
}

/**
 * Controller 源码 → 端点清单。sources：[{ file, text }]。按行扫，不追求完整的 C# 语法，
 * 认的是模板的写法。抽象类（ControllerBase）不产出端点；没有类路由、动作模板也不是绝对路径的
 * 类在 problems 里记一条（这类端点清单里没有，要人工补）。
 */
export function parseControllers(sources) {
  const controllers = []
  for (const { file, text } of sources) {
    const found = []
    let cls = null
    let classDepth = null
    let depth = 0
    let pending = []
    let attrBuf = null
    let inBlockComment = false
    for (const raw of String(text).split(/\r?\n/)) {
      let line = raw
      if (inBlockComment) {
        const end = line.indexOf('*/')
        if (end === -1) continue
        line = line.slice(end + 2)
        inBlockComment = false
      }
      const open = line.indexOf('/*')
      if (open !== -1) {
        const close = line.indexOf('*/', open + 2)
        if (close === -1) {
          inBlockComment = true
          line = line.slice(0, open)
        } else line = `${line.slice(0, open)} ${line.slice(close + 2)}`
      }
      const code = line.replace(/\/\/.*$/, '').trim()
      if (attrBuf) {
        attrBuf.push(code)
        const joined = attrBuf.join(' ')
        if (closeBracket(joined) !== -1) {
          pending.push(...parseAttributes(joined))
          attrBuf = null
        }
        continue
      }
      if (!code) continue
      let rest = code
      while (rest.startsWith('[')) {
        const end = closeBracket(rest)
        if (end === -1) {
          attrBuf = [rest]
          rest = ''
          break
        }
        pending.push(...parseAttributes(rest.slice(0, end + 1)))
        rest = rest.slice(end + 1).trim()
      }
      if (attrBuf || !rest) continue
      const bare = stripStrings(rest)
      const classDecl = bare.match(/\b(?:class|struct|record)\s+([A-Za-z_]\w*)/)
      if (classDecl) {
        // 嵌套类型（方法里、类里的私有 record）不换当前类
        if (classDepth === null || depth === classDepth) {
          classDepth = depth
          cls = {
            controller: classDecl[1],
            file,
            abstract: /\babstract\b/.test(bare),
            route: null,
            endpoints: [],
            problems: [],
          }
          const route = pending.find(attr => attr.name === 'Route')
          if (route?.args[0]) cls.route = route.args[0].replace(/\[controller\]/gi, cls.controller.replace(/Controller$/, ''))
          found.push(cls)
        }
        pending = []
        depth += braceDelta(bare)
        continue
      }
      if (cls && depth === classDepth + 1 && /^(?:public|private|protected|internal)\b/.test(rest)) {
        takeAction(cls, pending, bare, file)
        pending = []
      } else if (cls === null || depth >= classDepth + 2 || depth <= classDepth) {
        // 属性只对紧随其后的类型 / 成员有效，别的语句出现就作废
        pending = []
      }
      depth += braceDelta(bare)
    }
    controllers.push(...found.filter(item => item.route || item.endpoints.length > 0 || item.problems.length > 0))
  }
  return controllers
}

/**
 * 端点的引用匹配：静态段逐字匹配，参数段（{id}）吃掉一段，但不能吃出任何兄弟端点在同一位置的静态段名字
 * （/user/{id} 不认 /user/list，也不认 /user/list/x——list 是另一个端点的开头，长短都算）；
 * 前面不能紧贴单词或路径字符，后面不能接单词字符，也不能再往下一层。
 */
export function endpointMatcher(route, siblings = []) {
  const segments = route.split('/').filter(Boolean)
  const staticAt = new Map()
  for (const other of siblings) {
    if (other === route) continue
    String(other).split('/').filter(Boolean).forEach((part, index) => {
      if (isParam(part) || part === segments[index]) return
      if (!staticAt.has(index)) staticAt.set(index, new Set())
      staticAt.get(index).add(part)
    })
  }
  const pattern = segments.map((segment, index) => {
    if (!isParam(segment)) return escapeRe(segment)
    const names = [...(staticAt.get(index) ?? [])].map(escapeRe)
    const notSibling = names.length > 0 ? `(?!${names.join('|')}(?![\\w-]))` : ''
    return `${notSibling}(?!(?:undefined|null|NaN)(?![\\w-]))[^/'"\`\\s?]+`
  })
  // 开头的 / 属于路由本身：它前面才是边界（${BASE}/api/… 的 }、引号、行首），/x/api/… 这种嵌在更长路径里的不算
  return new RegExp(`(?<![\\w.-])/${pattern.join('/')}(?![\\w-/])`)
}

function leadingTitle(line) {
  const open = line.indexOf('(')
  const rest = line.slice(open + 1).replace(/^\s+/, '')
  const quote = rest[0]
  if (quote !== "'" && quote !== '"' && quote !== '`') return ''
  return rest.slice(1, skipString(rest, 0))
}

const IMPORT_RESOLVERS = [
  /^(?:import|export)\s+(?:type\s+)?[^;]*?\bfrom\s*['"]([^'"]+)['"]/,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/,
]

function resolveImport(fromFile, specifier, existing) {
  if (!specifier.startsWith('.')) return null
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier))
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.mts`, `${base}.js`, `${base}.mjs`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (existing.has(candidate)) return candidate
  }
  return null
}

/**
 * 套件源码扫描。files：[{ file（相对套件目录的 posix 路径）, text }]。
 *   specs        每个 spec 文件的用例声明（行号从 1 起，与 Playwright JSON 报告的 spec.line 同口径）
 *   literals     看起来像路径的字符串 / 模板字面量
 *   imports      文件 → 它导入的套件内文件
 *   pageObjects  pages/ 下导出的页面对象类
 */
export function parseSuiteSources(files, { idOf = () => null } = {}) {
  const existing = new Set(files.map(item => item.file))
  const specs = []
  const literals = []
  const imports = {}
  const pageObjects = []
  const linesOf = {}
  for (const { file, text } of files) {
    const lines = String(text).split(/\r?\n/)
    const isSpec = SPEC_FILE_RE.test(file)
    linesOf[file] = lines
    const record = { file, isSpec, tests: [], lines }
    if (isSpec) specs.push(record)
    const pageArea = /(?:^|\/)pages\//.test(file) ? (/(?:^|\/)minigram\//.test(file) ? 'minigram' : 'admin') : null
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]
      const lineNumber = index + 1
      if (isSpec && TEST_DECL_RE.test(line)) {
        const title = leadingTitle(line)
        record.tests.push({ line: lineNumber, id: idOf(title), title })
      }
      if (PATH_HINT_RE.test(line)) {
        for (const match of line.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\\n]|\\.)*)`/g)) {
          const content = match[1] ?? match[2] ?? match[3]
          if (content.includes('/')) literals.push({ file, line: lineNumber, text: content })
        }
      }
      for (const resolver of IMPORT_RESOLVERS) {
        const match = resolver.exec(line)
        if (!match) continue
        const target = resolveImport(file, match[1], existing)
        if (target) (imports[file] ??= []).push(target)
        break
      }
      if (pageArea) {
        const cls = line.match(/^export\s+class\s+([A-Z]\w*)/)
        if (cls) pageObjects.push({ file, name: cls[1], area: pageArea })
      }
    }
  }
  return { specs, literals, imports, pageObjects, linesOf }
}

/**
 * 每个文件经非 spec 文件（helper / 页面对象 / 夹具）能到到的非 spec 文件：spec 的这份用来判断「哪个 spec
 * 用到了某个 helper」，helper 自己的这份用来判断「某个调用点所在的文件够不够得着名字所在的文件」。
 */
export function importClosure(suite) {
  const specFiles = new Set(suite.specs.map(spec => spec.file))
  const helperFiles = new Set(Object.values(suite.imports).flat().filter(file => !specFiles.has(file)))
  const memo = new Map()
  const reach = file => {
    if (memo.has(file)) return memo.get(file)
    const result = new Set()
    memo.set(file, result)
    for (const next of suite.imports[file] ?? []) {
      if (specFiles.has(next)) continue
      if (result.has(next)) continue
      result.add(next)
      for (const far of reach(next)) result.add(far)
    }
    return result
  }
  return Object.fromEntries([...specFiles, ...helperFiles].map(file => [file, reach(file)]))
}

const NAME_PATTERNS = [
  { kind: 'call', re: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/ },
  { kind: 'call', re: /^\s*(?:(?:public|private|protected|internal|static|async|override|virtual|get|set|readonly)\s+)+([A-Za-z_$][\w$]*)\s*(?:<[^<>]*>)?\s*\(/ },
  { kind: 'call', re: /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?\([^)]*\)\s*(?::[^=]*)?=>/ },
  { kind: 'call', re: /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/ },
  { kind: 'value', re: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/ },
]

/** 一行若是具名声明（函数 / 方法 / 对象成员 / 常量），返回 { name, kind }；常量写成箭头函数的按可调用算 */
function nameOnLine(line) {
  for (const { kind, re } of NAME_PATTERNS) {
    const match = line.match(re)
    if (!match || KEYWORD_NAMES.has(match[1])) continue
    return { name: match[1], kind: kind === 'value' && /=>/.test(line) ? 'call' : kind }
  }
  return null
}

/**
 * 非 spec 文件里某个字面量属于哪个具名声明：同一行有可调用的声明就用它，否则往上找第一行
 * 缩进更浅的代码——它有名字就是它，没名字（return {、if (…) { 之类）就当文件级（返回 null）。
 */
export function enclosingName(lines, index) {
  const target = lines[index] ?? ''
  const self = nameOnLine(target)
  if (self && self.kind === 'call') return self
  const indent = indentOf(target)
  for (let i = index - 1; i >= 0; i -= 1) {
    const line = lines[i]
    if (!line.trim() || line.trim().startsWith('//')) continue
    if (indentOf(line) >= indent) continue
    return nameOnLine(line)
  }
  return self
}

/**
 * Playwright 的 JSON 报告 → 全量用例台账（通过的也带）。键 file:line 与源码扫描的用例声明对齐；
 * status：passed / failed / flaky / skipped / didNotRun。skipped 里带 fixme / skip 说明的（隔离、
 * 有原因的跳过）与跑过才跳的算 skipped；既没有运行记录也没有说明的算未执行。
 */
export function ledgerFromReport(report, { idOf = () => null } = {}) {
  const out = []
  if (!report || !Array.isArray(report.suites)) return out
  const walk = (suite, inheritedFile) => {
    const file = toPosix(suite.file || inheritedFile || '')
    for (const spec of suite.specs ?? []) {
      for (const testCase of spec.tests ?? []) {
        const results = testCase.results ?? []
        const ran = results.length > 0
        const reason = (testCase.annotations ?? [])
          .filter(note => (note.type === 'fixme' || note.type === 'skip') && note.description)
          .map(note => note.description)
          .join('；')
        let status = 'didNotRun'
        if (testCase.status === 'expected') status = 'passed'
        else if (testCase.status === 'unexpected') status = 'failed'
        else if (testCase.status === 'flaky') status = 'flaky'
        else if (ran || reason) status = 'skipped'
        out.push({
          id: idOf(spec.title),
          title: spec.title,
          file,
          line: spec.line ?? null,
          project: testCase.projectName ?? '（未知项目）',
          status,
          reason,
        })
      }
    }
    for (const child of suite.suites ?? []) walk(child, file)
  }
  for (const suite of report.suites) walk(suite, '')
  return out
}

/** Python 通道（reports/findings.json + plan.json）→ 台账；没有结果的模块逐条列为未执行 */
export function ledgerFromPython(findings, plan) {
  const out = []
  for (const rec of Array.isArray(findings?.results) ? findings.results : []) {
    out.push({
      id: rec?.id ?? null,
      title: rec?.name ?? '（没有用例名）',
      module: typeof rec?.module === 'string' ? rec.module : '',
      stage: rec?.stage_name ?? '',
      status: rec?.status === 'pass' ? 'passed' : 'failed',
    })
  }
  for (const stage of Array.isArray(plan?.stages) ? plan.stages : []) {
    for (const module of stage.modules ?? []) {
      if (!out.some(entry => entry.module === module)) {
        out.push({ id: null, title: module, module, stage: stage.stage_name ?? '', status: 'didNotRun' })
      }
    }
  }
  return out
}

/** 本轮范围：带 --grep / --project / --stage / --only 的是子集；带了自定义 --config 时提醒以报告为准 */
export function scopeOf(args = []) {
  const subset = args.filter(arg => /^--(?:grep|project|stage|only)(=|\s)/.test(String(arg)))
  const customConfig = args.some(arg => /^--config[=\s]/.test(String(arg)))
  return {
    scope: subset.length > 0 ? 'subset' : 'full',
    args: subset,
    note: customConfig ? '带了自定义 --config：实际范围以本轮结果为准' : '',
  }
}

const globToRegExp = glob => new RegExp(`^${String(glob).split('**').map(part => part.split('*').map(escapeRe).join('[^/]*')).join('.*')}$`)

function testBodies(spec) {
  return spec.tests.map((test, index) => {
    const end = spec.tests[index + 1]?.line ?? spec.lines.length + 1
    return { line: test.line, text: spec.lines.slice(test.line - 1, end - 1).join('\n') }
  })
}

function ownerTestLine(spec, line) {
  let owner = null
  for (const test of spec.tests) {
    if (test.line <= line) owner = test.line
    else break
  }
  return owner
}

/** 缺席的用例为什么不在本轮报告里 */
function missingCauseFor(file, { excludedFiles, subset, hasProject, ledgerFiles }) {
  if (excludedFiles.has(file)) return 'excluded'
  if (subset) return 'subset'
  // 小程序的 spec 在、本轮报告里却没有 minigram 项目：没有小程序前端，或没带 --project=minigram
  if (MINIGRAM_SPEC_RE.test(file) && hasProject && !hasProject('minigram')) return 'minigram'
  // 这个用例文件在本轮报告里一条都没有：被项目 / 配置过滤，或是跑完后才新增的文件；同文件别的用例在报告里、这条不在才是改过用例
  if (ledgerFiles && !ledgerFiles.has(file)) return 'config'
  return 'drift'
}

/**
 * 判定器：把一组引用（文件 + 用例声明行）落到台账状态上。
 * line 为 null 表示文件级归属（该 spec 的全部用例）。
 */
function createJudge({ ledger, specs, excludedFiles, subset, hasProject }) {
  const ledgerByKey = new Map()
  const ledgerById = new Map()
  for (const entry of ledger) {
    if (entry.file && entry.line) {
      const key = `${entry.file}:${entry.line}`
      if (!ledgerByKey.has(key)) ledgerByKey.set(key, [])
      ledgerByKey.get(key).push(entry)
    }
    if (entry.id) {
      if (!ledgerById.has(entry.id)) ledgerById.set(entry.id, [])
      ledgerById.get(entry.id).push(entry)
    }
  }
  const ledgerFiles = new Set(ledger.map(entry => entry.file).filter(Boolean))
  const causeOf = file => missingCauseFor(file, { excludedFiles, subset, hasProject, ledgerFiles })
  const resolve = (file, line) => {
    const spec = specs.get(file)
    if (!spec) return { entries: [], missing: [{ file, cause: 'unknown' }] }
    const lines = line === null ? spec.tests.map(test => test.line) : (spec.tests.some(test => test.line === line) ? [line] : [])
    const entries = []
    const missing = []
    if (lines.length === 0) missing.push({ file, line, cause: line === null ? causeOf(file) : 'drift' })
    for (const item of lines) {
      const found = ledgerByKey.get(`${file}:${item}`)
      if (found?.length) entries.push(...found)
      else missing.push({ file, line: item, cause: causeOf(file) })
    }
    return { entries, missing }
  }
  return {
    resolve,
    byId: id => ledgerById.get(id) ?? [],
  }
}

function decideStatus({ entries, missing, hasRefs }) {
  const has = status => entries.some(entry => entry.status === status)
  if (entries.some(entry => PASSED.has(entry.status))) return 'covered'
  if (has('failed')) return 'failed'
  if (has('skipped')) return 'isolated'
  if (entries.length > 0) return 'notRun'
  if (missing.length === 0) return hasRefs ? 'pending' : 'uncovered'
  const causes = new Set(missing.map(item => item.cause))
  if (causes.size === 1 && causes.has('excluded')) return 'excluded'
  return 'notRun'
}

function sampleOf(entries, statuses) {
  const ids = []
  let count = 0
  for (const entry of entries) {
    if (statuses && !statuses.includes(entry.status)) continue
    count += 1
    const label = entry.id ?? `${entry.file}:${entry.line}`
    if (ids.length < 3 && !ids.includes(label)) ids.push(label)
  }
  return { ids, count }
}

const CAUSE_LABEL = {
  excluded: '所在用例被排除出本轮（target.json 的 exclude 或底座默认排除）',
  subset: '所在用例不在本轮子集里',
  minigram: '小程序用例本轮没有运行（没有小程序前端，或本轮没带 --project=minigram）',
  config: '所在用例文件在本轮报告里一条都没有：被项目 / 配置过滤（自定义 --config 的 testIgnore / testMatch、--project），或跑完后才新增的文件——另有专用跑法的，并入那一轮的结果',
  drift: '同一文件里别的用例在本轮报告里、这一条对不上：跑完后改过用例文件（行号变了或新增了用例），或被按标题过滤——重跑后再对账',
  unknown: '源码里的用例声明与本轮报告对不上（跑完后改过用例文件，或被项目 / 配置过滤）',
}
const CAUSE_SHORT = { excluded: '被排除', subset: '不在本轮子集', minigram: '小程序未跑', config: '被配置过滤', drift: '跑完后改过用例', unknown: '对不上' }
const MINIGRAM_SPEC_RE = /^(?:business\/)?minigram\//

/**
 * 调用链解析：spec 用例体之外的一处引用（文件 + 行）沿「所在的具名声明 → 谁调用了它」追到用例，最多 4 层，
 * 只走导入关系上够得着名字所在文件的调用点；端点（helper 里的路径）与界面入口（helper 里按菜单文字进入）共用。
 * line 为 null 的结果表示文件级归属（所在 spec、或导入了它的 spec 的全部用例）。
 */
function createChainResolver({ suite, specs, closure }) {
  // 至少被一个 spec 经导入链用到 的非 spec 文件；别的非 spec 文件（脚本、没被导入的死文件）里的调用点不算
  const helperFiles = new Set()
  for (const spec of suite.specs) for (const file of closure[spec.file] ?? []) helperFiles.add(file)

  const callsCache = new Map()
  const callsOf = (name, kind) => {
    const cacheKey = `${kind}:${name}`
    if (callsCache.has(cacheKey)) return callsCache.get(cacheKey)
    const pattern = new RegExp(kind === 'value' ? `\\b${escapeRe(name)}\\b` : `\\b${escapeRe(name)}\\s*\\(`)
    const hits = []
    for (const [file, lines] of Object.entries(suite.linesOf)) {
      lines.forEach((line, index) => {
        if (!pattern.test(line) || /^\s*(?:import|export)\b/.test(line)) return
        if (nameOnLine(line)?.name === name) return // 声明行本身不算调用
        hits.push({ file, line: index + 1 })
      })
    }
    callsCache.set(cacheKey, hits)
    return hits
  }
  const chainCache = new Map()
  const resolveChain = (file, line) => {
    const cacheKey = `${file}:${line}`
    if (chainCache.has(cacheKey)) return chainCache.get(cacheKey)
    const found = new Map()
    const walk = (atFile, atLine, depth, seen) => {
      const spec = specs.get(atFile)
      const owner = spec ? ownerTestLine(spec, atLine) : null
      if (spec && owner !== null) {
        found.set(`${atFile}:${owner}`, { file: atFile, line: owner, exact: true })
        return
      }
      const name = enclosingName(suite.linesOf[atFile] ?? [], atLine - 1)
      if (!name) {
        // 文件级：所在 spec 的全部用例；helper 则是导入了它的 spec 的全部用例
        const targets = spec
          ? (spec.tests.length > 0 ? [spec] : [])
          : suite.specs.filter(item => item.tests.length > 0 && closure[item.file]?.has(atFile))
        for (const item of targets) found.set(`${item.file}:*`, { file: item.file, line: null, exact: false })
        return
      }
      const key = `${atFile}|${name.name}`
      if (depth >= 4 || seen.has(key)) return
      seen.add(key)
      for (const call of callsOf(name.name, name.kind)) {
        // 调用点所在文件得够得着名字所在的文件（自己、或经导入链导入了它），同名的外人不算
        if (call.file !== atFile && !(closure[call.file]?.has(atFile))) continue
        if (!specs.has(call.file) && !helperFiles.has(call.file)) continue
        walk(call.file, call.line, depth + 1, seen)
      }
    }
    walk(file, line, 0, new Set())
    const tests = [...found.values()]
    chainCache.set(cacheKey, tests)
    return tests
  }
  return { resolveChain, helperFiles }
}

/**
 * 端点归属与机械判定。endpoints：parseControllers 的产出；suite：parseSuiteSources 的产出；
 * ledger：ledgerFromReport 的产出。返回每个端点一行（key、状态、证据、用例）。
 *
 * 引用怎么对到用例：
 *   - 路径写在 spec 的用例体里：按行号落到那条用例（证据 literal）。
 *   - 写在别处（spec 的用例体之外、helper、页面对象）：取它所在的具名声明（函数 / 方法 / 对象成员 / 常量），
 *     再找「谁调用了这个名字」——用例体里的调用就是归属；调用点若还在别的 helper / 用例体之外，
 *     就接着往上追（最多 4 层，只走导入关系上够得着名字所在文件的调用点），证据 helper。
 *     所在行没有名字（return { 之类）：退到「导入了这个文件的 spec 的全部用例」，证据 helper-file。
 *   - 沿调用链一个用例都追不到（helper 里定义了、全仓没人调）：等价于没有用例引用 → 未覆盖，note 里写明。
 */
export function attributeEndpoints({ endpoints, suite, ledger, excludedFiles = new Set(), subset = false, hasProject = () => true }) {
  const specs = new Map(suite.specs.map(spec => [spec.file, spec]))
  const closure = importClosure(suite)
  const judge = createJudge({ ledger, specs, excludedFiles, subset, hasProject })
  const siblingsOf = new Map()
  for (const endpoint of endpoints) {
    if (!siblingsOf.has(endpoint.controller)) siblingsOf.set(endpoint.controller, [])
    siblingsOf.get(endpoint.controller).push(endpoint.route)
  }
  const { resolveChain } = createChainResolver({ suite, specs, closure })

  const rows = []
  for (const endpoint of endpoints) {
    const matcher = endpointMatcher(endpoint.route, siblingsOf.get(endpoint.controller))
    const prefix = endpoint.route.split('/').slice(0, 3).join('/')
    const refs = []
    for (const literal of suite.literals) {
      if (!literal.text.includes(prefix) || !matcher.test(literal.text)) continue
      const spec = specs.get(literal.file)
      const inTest = spec && ownerTestLine(spec, literal.line) !== null
      const name = inTest ? null : enclosingName(suite.linesOf[literal.file] ?? [], literal.line - 1)
      refs.push({
        evidence: inTest ? 'literal' : (name ? 'helper' : 'helper-file'),
        where: `${literal.file}:${literal.line}`,
        helper: name?.name ?? null,
        tests: resolveChain(literal.file, literal.line),
      })
    }
    const entries = []
    const missing = []
    const seen = new Set()
    for (const ref of refs) {
      for (const test of ref.tests) {
        const key = `${test.file}:${test.line}`
        if (seen.has(key)) continue
        seen.add(key)
        const resolved = judge.resolve(test.file, test.line)
        entries.push(...resolved.entries)
        missing.push(...resolved.missing)
      }
    }
    const reached = refs.some(ref => ref.tests.length > 0)
    const status = decideStatus({ entries, missing, hasRefs: reached })
    const passing = refs.filter(ref => ref.tests.some(test => judge.resolve(test.file, test.line).entries.some(entry => PASSED.has(entry.status))))
    const evidence = passing.length > 0
      ? (passing.some(ref => ref.evidence === 'literal') ? 'literal' : (passing.some(ref => ref.evidence === 'helper') ? 'helper' : 'helper-file'))
      : (refs.find(ref => ref.tests.length > 0)?.evidence ?? refs[0]?.evidence ?? null)
    const sample = sampleOf(entries, status === 'covered' ? ['passed', 'flaky'] : null)
    const cause = [...new Set(missing.map(item => item.cause))]
    const unreachable = status === 'uncovered' && refs.length > 0
    rows.push({
      key: `${endpoint.method} ${endpoint.route}`,
      kind: 'endpoint',
      module: endpoint.controller,
      name: `${endpoint.method} ${endpoint.route}`,
      status,
      auto: true,
      evidence,
      by: sample.ids,
      byCount: sample.count,
      permissions: endpoint.permissions,
      allowAnonymous: endpoint.allowAnonymous,
      action: endpoint.action,
      refs: refs.length,
      where: refs.slice(0, 3).map(ref => ref.where),
      cause: cause.length > 0 ? cause.join('+') : '',
      note: unreachable
        ? `只在 helper / 用例体之外出现，沿调用链找不到调用它的用例（${refs[0].where}${refs[0].helper ? `：${refs[0].helper}` : ''}）`
        : (status === 'excluded' || (status === 'notRun' && entries.length === 0) ? cause.map(item => CAUSE_LABEL[item] ?? item).join('；') : ''),
      reason: entries.length > 0 && status === 'isolated' ? entries.map(entry => entry.reason).filter(Boolean).join('；') : '',
    })
  }
  return rows
}

/** 界面入口清单：views 下的页面 + 小程序 pages.json 的页 */
export function listPages({ webDir = null, minigramDir = null, menuSources = [] } = {}) {
  const pages = []
  const problems = []
  const viewsRoot = [webDir && path.join(webDir, 'src', 'views'), webDir && path.join(webDir, 'views')].find(dir => dir && fs.existsSync(dir))
  if (webDir && !viewsRoot) problems.push(`管理后台前端（${toPosix(webDir)}）下没找到 src/views，界面入口没有枚举`)
  if (viewsRoot) {
    const found = []
    const walk = dir => {
      let entries
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name === 'components' || entry.name.startsWith('.')) continue
          walk(full)
        } else if (/\.(?:vue|tsx|jsx)$/.test(entry.name) && !/\.(?:spec|test)\./.test(entry.name)) found.push(full)
      }
    }
    walk(viewsRoot)
    for (const file of found) {
      const rel = toPosix(path.relative(viewsRoot, file)).replace(/\.(?:vue|tsx|jsx)$/, '')
      const name = /(^|\/)index$/.test(rel) ? rel.replace(/(^|\/)index$/, '') : rel
      if (!name) continue
      pages.push({ key: `view:${name}`, kind: 'page', area: 'admin', name, module: name.includes('/') ? name.slice(0, name.lastIndexOf('/')) || name : name, file: toPosix(file) })
    }
    // 视图目录不等于路由的页面（views/error/404.vue 挂在 /404）：静态路由表里「path: … + import('@/views/…')」的对子补上真实路由
    const routerDir = [path.join(webDir, 'src', 'router'), path.join(webDir, 'router')].find(dir => fs.existsSync(dir))
    const aliases = new Map()
    if (routerDir) {
      for (const file of walkFiles(routerDir, name => /\.[cm]?[jt]sx?$/.test(name))) {
        const text = fs.readFileSync(file, 'utf8')
        const paths = [...text.matchAll(/\bpath:\s*['"`]([^'"`\n]+)['"`]/g)].map(match => ({ index: match.index, value: match[1] }))
        for (const view of text.matchAll(/import\(\s*['"]@\/views\/([^'"]+)\.vue['"]\s*\)/g)) {
          const name = view[1].replace(/(^|\/)index$/, '')
          const nearest = paths.filter(item => item.index < view.index && view.index - item.index <= 300).pop()
          if (!name || !nearest || !nearest.value || nearest.value === '/') continue
          const route = `/${nearest.value.replace(/^\/+/, '').replace(/\/:[^/]*$/, '').replace(/\/+$/, '')}`
          if (!aliases.has(name)) aliases.set(name, new Set())
          aliases.get(name).add(route)
        }
      }
    }
    for (const page of pages) {
      if (page.area === 'admin') page.routes = [...new Set([`/${page.name}`, ...(aliases.get(page.name) ?? [])])]
    }
    // 菜单是代码定义（Data/MenuSync.cs 的 Page(目录, 菜单名, 路径, 组件)）：菜单名 → 页面，用例里「按菜单文字进入」按它归属；
    // 同名菜单指向不同页面时有歧义，不用
    const menuOf = new Map()
    for (const { text } of menuSources) {
      for (const call of text.matchAll(/\bPage\(\s*"([^"]*)"\s*,\s*"([^"]*)"\s*,\s*"([^"]*)"\s*,\s*"([^"]*)"/g)) {
        const key = `view:${call[4].replace(/^\/+/, '').replace(/(^|\/)index$/, '')}`
        if (!pages.some(page => page.key === key)) continue
        if (menuOf.has(call[2]) && menuOf.get(call[2]) !== key) menuOf.set(call[2], null)
        else if (!menuOf.has(call[2])) menuOf.set(call[2], key)
      }
    }
    for (const page of pages) {
      if (page.area === 'admin') page.menus = [...menuOf.entries()].filter(([, key]) => key === page.key).map(([name]) => name)
    }
  }
  const pagesJson = [minigramDir && path.join(minigramDir, 'src', 'pages.json'), minigramDir && path.join(minigramDir, 'pages.json')].find(file => file && fs.existsSync(file))
  if (minigramDir && !pagesJson) problems.push(`小程序前端（${toPosix(minigramDir)}）下没找到 pages.json，小程序页没有枚举`)
  if (pagesJson) {
    let json = null
    const raw = fs.readFileSync(pagesJson, 'utf8')
    try {
      json = JSON.parse(raw)
    } catch {
      try {
        json = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'))
      } catch {
        problems.push(`小程序 pages.json 解析不了（${toPosix(pagesJson)}），小程序页没有枚举`)
      }
    }
    for (const page of json?.pages ?? []) {
      if (page?.path) pages.push({ key: `mp-page:${page.path}`, kind: 'page', area: 'minigram', name: page.path, module: '小程序', file: toPosix(pagesJson) })
    }
    for (const pack of json?.subPackages ?? json?.subpackages ?? []) {
      for (const page of pack.pages ?? []) {
        if (page?.path) pages.push({ key: `mp-page:${String(pack.root ?? '').replace(/\/$/, '')}/${page.path}`, kind: 'page', area: 'minigram', name: `${String(pack.root ?? '').replace(/\/$/, '')}/${page.path}`, module: '小程序', file: toPosix(pagesJson) })
      }
    }
  }
  return { pages, problems }
}

/**
 * 界面入口的归属：页面对象按名称配对（名称能唯一对上的自动配，对不上或有歧义的留待对账），
 * 用到页面对象的用例就是命中该页面的用例；没有页面对象时，用例体里直接写的路由字面量也算命中。
 * 还是待对账的页面带候选：文件名与页面同名的 spec 里本轮通过的用例（只是提示，不自动算覆盖）。
 */
export function attributePages({ pages, suite, ledger, excludedFiles = new Set(), subset = false, hasProject = () => true }) {
  const specs = new Map(suite.specs.map(spec => [spec.file, spec]))
  const closure = importClosure(suite)
  const judge = createJudge({ ledger, specs, excludedFiles, subset, hasProject })
  const usage = new Map()
  for (const spec of suite.specs) {
    for (const po of suite.pageObjects) {
      if (po.file !== spec.file && !closure[spec.file]?.has(po.file)) continue
      const pattern = new RegExp(`\\b${escapeRe(po.name)}\\b`)
      for (const body of testBodies(spec)) {
        if (!pattern.test(body.text)) continue
        if (!usage.has(po.name)) usage.set(po.name, [])
        usage.get(po.name).push({ file: spec.file, line: body.line })
      }
    }
  }
  const norm = text => text.toLowerCase().replace(/[^a-z0-9]/g, '')
  // 没有页面对象的页面：用例体里直接写的路由字面量（'/system/user'、正则 /\/welcome$/）也算命中
  const bodies = suite.specs.flatMap(spec => testBodies(spec).map(body => ({ file: spec.file, ...body })))
  const routeUses = new Map()
  const slash = '(?:\\\\/|/)'
  // 起始斜杠前面只能是字符串 / 模板字面量的开头，或正则字面量里的「非单词字符 + /\」——「\/ai\/call-log」的第二个斜杠不是路由开头
  const start = String.raw`(?:(?<=['"\x60{}#])|(?<=[^\\.\w/$]/\\))`
  for (const page of pages) {
    if (page.area !== 'admin') continue
    // 路由：视图目录路径 + 静态路由表里对上的真实路由（没有路由表信息时只有前者）
    const patterns = (page.routes?.length ? page.routes : [`/${page.name}`])
      .map(route => new RegExp(`${start}${slash}${route.replace(/^\//, '').split('/').map(escapeRe).join(slash)}(?![\\w-/])`))
    for (const body of bodies) {
      if (!patterns.some(pattern => pattern.test(body.text))) continue
      if (!routeUses.has(page.key)) routeUses.set(page.key, [])
      routeUses.get(page.key).push({ file: body.file, line: body.line })
    }
  }
  // 按菜单文字进入（底座 AdminLayout.navigateToMenuByText('告警管理')）：调用点在用例体里直接算，在 helper 里就沿调用链追到用例
  const { resolveChain } = createChainResolver({ suite, specs, closure })
  const menuUses = new Map()
  const menuOf = new Map(pages.flatMap(page => (page.menus ?? []).map(name => [name, page.key])))
  if (menuOf.size > 0) {
    for (const [file, lines] of Object.entries(suite.linesOf)) {
      lines.forEach((line, index) => {
        if (/^\s*\/\//.test(line)) return
        const call = line.match(/\bnavigateToMenuByText\s*\(\s*(['"`])([^'"`]+)\1/)
        const key = call ? menuOf.get(call[2]) : undefined
        if (!key) return
        if (!menuUses.has(key)) menuUses.set(key, [])
        menuUses.get(key).push({ file, line: index + 1 })
      })
    }
  }
  // 待对账的页面给候选：文件名与页面同名的 spec（alert-ui.spec.ts ↔ alert）里本轮通过的用例
  const passedIdsByFile = new Map()
  for (const entry of ledger) {
    if (!entry.file || !entry.id || !PASSED.has(entry.status)) continue
    if (!passedIdsByFile.has(entry.file)) passedIdsByFile.set(entry.file, [])
    const ids = passedIdsByFile.get(entry.file)
    if (!ids.includes(entry.id)) ids.push(entry.id)
  }
  const specBase = file => file.split('/').pop().replace(SPEC_FILE_RE, '').replace(/[-_.](?:ui|page)$/, '')
  const rows = []
  for (const page of pages) {
    const segments = page.name.split('/')
    const isIndex = segments.at(-1) === 'index' && segments.length > 1
    const leaf = isIndex ? segments.at(-2) : segments.at(-1)
    const parent = segments.length > 1 ? (isIndex ? segments.at(-3) : segments.at(-2)) : null
    let candidates = suite.pageObjects.filter(po => po.area === page.area && norm(po.name).replace(/page$/, '').includes(norm(leaf ?? '')))
    if (candidates.length > 1 && parent) {
      const narrowed = candidates.filter(po => norm(toPosix(po.file)).includes(norm(parent)))
      if (narrowed.length > 0) candidates = narrowed
    }
    const paired = candidates.length === 1 ? candidates[0] : null
    const poTests = paired ? (usage.get(paired.name) ?? []) : []
    const literalTests = (routeUses.get(page.key) ?? []).filter(test => !poTests.some(item => item.file === test.file && item.line === test.line))
    const menuTests = []
    const menuWhere = []
    let menuEvidence = null
    for (const use of menuUses.get(page.key) ?? []) {
      const spec = specs.get(use.file)
      const direct = spec ? ownerTestLine(spec, use.line) : null
      const reached = direct !== null ? [{ file: use.file, line: direct, exact: true }] : resolveChain(use.file, use.line)
      if (reached.length === 0) continue
      menuEvidence = direct !== null || menuEvidence === 'menu' ? 'menu' : 'menu-helper'
      menuWhere.push(`${use.file}:${use.line}`)
      menuTests.push(...reached)
    }
    const seenTests = new Set(poTests.map(test => `${test.file}:${test.line}`))
    const tests = [...poTests]
    for (const test of [...literalTests, ...menuTests]) {
      const key = `${test.file}:${test.line}`
      if (seenTests.has(key)) continue
      seenTests.add(key)
      tests.push(test)
    }
    let status = 'pending'
    let evidence = null
    let by = []
    let byCount = 0
    let entries = []
    let missing = []
    if (tests.length > 0) {
      for (const test of tests) {
        const resolved = judge.resolve(test.file, test.line)
        entries.push(...resolved.entries)
        missing.push(...resolved.missing)
      }
      status = decideStatus({ entries, missing, hasRefs: true })
      evidence = poTests.length > 0 ? 'page-object' : (literalTests.length > 0 ? 'literal' : menuEvidence)
      ;({ ids: by, count: byCount } = sampleOf(entries, status === 'covered' ? ['passed', 'flaky'] : null))
    }
    const specCandidates = status === 'pending'
      ? suite.specs
        .filter(spec => {
          const base = specBase(spec.file)
          return base === leaf || base === page.name.replace('/', '-') || (spec.file.split('/').at(-2) ?? '') === leaf
        })
        .map(spec => {
          const ids = passedIdsByFile.get(spec.file) ?? []
          return { file: spec.file, ids: ids.slice(0, 3), passed: ids.length }
        })
      : []
    rows.push({
      key: page.key,
      kind: 'page',
      module: page.module,
      name: page.name,
      status,
      auto: status !== 'pending',
      evidence,
      by,
      byCount,
      pageObject: paired?.name ?? null,
      suggest: paired ? [] : candidates.map(candidate => candidate.name),
      candidates: specCandidates,
      hint: [
        paired && poTests.length === 0 ? `页面对象 ${paired.name} 没有任何用例使用` : '',
        specCandidates.length > 0 ? `文件名相近的用例：${specCandidates.map(item => `${item.file}${item.ids.length > 0 ? `（本轮通过 ${item.ids.join('、')}${item.passed > item.ids.length ? ` 等 ${item.passed} 条` : ''}）` : ''}`).join('；')}` : '',
        specCandidates.length === 0 && page.menus?.length && menuWhere.length === 0 ? `套件里没有按菜单文字（${page.menus.join('、')}）进入这个页面的调用` : '',
        specCandidates.length === 0 && page.file ? `页面文件 views/${toPosix(page.file).split('views/').pop()}${page.routes?.length > 1 ? `，路由 ${page.routes.join('、')}` : ''}` : '',
      ].filter(Boolean).join('；'),
      permissions: [],
      where: [
        ...(paired && poTests.length > 0 ? [toPosix(paired.file)] : []),
        ...(literalTests.length > 0 ? [...new Set(literalTests.map(test => test.file))].slice(0, 2) : []),
        ...menuWhere.slice(0, 2),
      ],
      cause: [...new Set(missing.map(item => item.cause))].join('+'),
    })
  }
  return rows
}

/**
 * 合并 notes、校验、算数。autoRows：机械判定出的行；ledger：本轮台账；notes：coverage-notes.json 的内容。
 * 合并顺序：先按 add 建行并入清单，再合并 decide——同一键两处都有时以 decide 为准，不报「重复」。
 * 返回 { rows, summary, problems, todo }：problems 是写错了的（键不存在、编码不认识、引用了没通过的用例），
 * todo 是还没交代的（未覆盖项缺原因 / 缺手工测试建议、待对账的行）。
 */
export function buildCoverage({ autoRows, ledger, notes = {} }) {
  const problems = []
  const rows = autoRows.map(row => ({ ...row, auto: true }))
  const byKey = new Map(rows.map(row => [row.key, row]))
  const byId = new Map()
  for (const entry of ledger) {
    if (!entry.id) continue
    if (!byId.has(entry.id)) byId.set(entry.id, [])
    byId.get(entry.id).push(entry)
  }
  const applyDecision = (row, decision, where) => {
    decision = decision ?? {}
    const status = decision?.status
    const valid = FINAL_STATUS.includes(status)
    if (!valid) problems.push(`${where}「${row.key}」的 status「${status ?? ''}」不是允许的状态（${FINAL_STATUS.join(' / ')}）`)
    if (valid) {
      row.status = status
      row.auto = false
      row.evidence = 'notes'
      if (Array.isArray(decision.by) && decision.by.length > 0) {
        const cited = decision.by.flatMap(id => byId.get(id) ?? [])
        const unknown = decision.by.filter(id => !byId.has(id))
        if (unknown.length > 0) problems.push(`${where}「${row.key}」引用的用例不在本轮报告里：${unknown.join('、')}`)
        row.by = decision.by.slice(0, 3)
        row.byCount = cited.length
        if (status === 'covered' && (cited.length === 0 || cited.some(entry => !PASSED.has(entry.status)))) {
          const actual = cited.length === 0 ? 'pending' : decideStatus({ entries: cited, missing: [], hasRefs: true })
          row.status = actual
          problems.push(`${where}「${row.key}」写的是已覆盖，但引用的用例本轮没有全部通过（${cited.map(entry => `${entry.id ?? entry.title}:${entry.status}`).join('，') || '没有可核对的用例'}）——已改判为「${STATUS_LABEL[row.status]}」`)
        }
      } else if (status === 'covered') {
        row.status = 'pending'
        problems.push(`${where}「${row.key}」写的是已覆盖，但没有给 by（命中的用例编号）：已覆盖必须能指到本轮通过的用例`)
      }
    }
    row.reason = typeof decision.reason === 'string' ? decision.reason : ''
    row.note = typeof decision.note === 'string' ? decision.note : ''
    row.manual = typeof decision.manual === 'string' ? decision.manual.trim() : ''
    row.critical = Boolean(decision.critical)
    if (row.reason && !REASONS[row.reason]) problems.push(`${where}「${row.key}」的原因编码「${row.reason}」不认识（可用：${Object.keys(REASONS).join(' / ')}）`)
  }
  // 先按 add 建行并入清单，再合并 decide——这样 decide 能引用同一份 notes 里 add 出来的测点
  // （Python 通道的清单全部来自 add，没有这个顺序它就一条也判不了）。同一键两处都有时以 decide 为准，
  // add 条目里的状态字段不再校验（判定以 decide 那份为准）。
  const decisions = notes.decide ?? {}
  const decidedInAdd = new Set()
  for (const item of Array.isArray(notes.add) ? notes.add : []) {
    if (!item || typeof item.key !== 'string' || typeof item.name !== 'string') {
      problems.push('add 里有一条缺 key 或 name')
      continue
    }
    if (byKey.has(item.key)) {
      problems.push(`add 里的「${item.key}」与已有测点重复`)
      continue
    }
    const row = {
      key: item.key,
      kind: KINDS.includes(item.kind) ? item.kind : 'other',
      module: typeof item.module === 'string' && item.module ? item.module : '（未分组）',
      name: item.name,
      status: 'pending',
      auto: false,
      evidence: null,
      by: [],
      byCount: 0,
      permissions: [],
      where: [],
      cause: '',
      suggest: [],
    }
    if (!KINDS.includes(item.kind)) problems.push(`add 里的「${item.key}」的 kind「${item.kind ?? ''}」不认识，已按「其它」计（可用：${KINDS.join(' / ')}）`)
    const overridden = Object.hasOwn(decisions, item.key)
    applyDecision(row, overridden ? decisions[item.key] : item, overridden ? 'decide' : 'add')
    if (overridden) decidedInAdd.add(item.key)
    rows.push(row)
    byKey.set(item.key, row)
  }
  for (const [key, decision] of Object.entries(decisions)) {
    const row = byKey.get(key)
    if (!row) {
      problems.push(`decide 里的「${key}」不在清单里（核对拼写、大小写、方法与路径；清单里没有的测点先写进 add）`)
      continue
    }
    if (decidedInAdd.has(key)) continue
    applyDecision(row, decision, 'decide')
  }
  const todo = []
  for (const row of rows) {
    if (row.status !== 'uncovered' && row.status !== 'pending' && row.status !== 'excluded') continue
    const need = []
    if (row.status === 'pending') need.push('status')
    if (row.status !== 'excluded' && !row.reason) need.push('reason')
    if (row.status !== 'excluded' && !row.manual) need.push('manual')
    if (row.status === 'excluded' && !row.reason && !row.note) need.push('reason|note')
    if (need.length === 0) continue
    todo.push({ key: row.key, module: row.module, kind: row.kind, status: row.status, need, suggest: row.suggest ?? [], candidates: row.candidates ?? [], hint: row.hint ?? '', note: row.note ?? '' })
  }
  return { rows, summary: summarizeCoverage(rows), problems, todo }
}

function tally(rows) {
  const count = predicate => rows.filter(predicate).length
  const excluded = count(row => row.status === 'excluded')
  const covered = count(row => row.status === 'covered')
  return {
    total: rows.length,
    excluded,
    counted: rows.length - excluded,
    covered,
    failed: count(row => row.status === 'failed'),
    isolated: count(row => row.status === 'isolated'),
    notRun: count(row => row.status === 'notRun'),
    uncovered: count(row => row.status === 'uncovered'),
    pending: count(row => row.status === 'pending'),
    rate: rows.length - excluded > 0 ? covered / (rows.length - excluded) : null,
  }
}

/** 覆盖率：测点与模块两个粒度，按测点类型分别计 */
export function summarizeCoverage(rows) {
  const byKind = {}
  for (const kind of KINDS) {
    const sub = rows.filter(row => row.kind === kind)
    if (sub.length > 0) byKind[kind] = tally(sub)
  }
  const groups = new Map()
  for (const row of rows) {
    if (!groups.has(row.module)) groups.set(row.module, [])
    groups.get(row.module).push(row)
  }
  const modules = [...groups.entries()].map(([module, sub]) => ({ module, ...tally(sub) }))
  const countedModules = modules.filter(item => item.counted > 0)
  return {
    ...tally(rows),
    byKind,
    modules,
    modulesTotal: countedModules.length,
    modulesCovered: countedModules.filter(item => item.covered > 0).length,
    moduleRate: countedModules.length > 0 ? countedModules.filter(item => item.covered > 0).length / countedModules.length : null,
  }
}

const percent = rate => (rate === null ? '—' : `${(rate * 100).toFixed(1)}%`)
const cell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

/** 用例台账按套件模块（TS：业务用例按 BIZ 前缀、框架用例按顶层目录）/ 阶段 + 模块（Python）归并 */
export function caseLedgerOf(ledger, channel = 'ts') {
  const moduleOf = entry => {
    if (channel === 'python') {
      return [entry.stage, String(entry.module ?? '').split('.').at(-1) || '（没有模块名）'].filter(Boolean).join(' / ')
    }
    const file = entry.file ?? ''
    if (file.startsWith('business/')) {
      const hit = String(entry.id ?? '').match(/^(BIZ-(?:[A-Z0-9]+-)*[A-Z0-9]+)(?=-\d)/)
      return hit ? hit[1] : (file.split('/').pop() ?? file).replace(SPEC_FILE_RE, '')
    }
    const parts = file.split('/')
    return parts.length > 1 ? parts[0] : (parts[0] ?? '（未知文件）').replace(SPEC_FILE_RE, '')
  }
  const groups = new Map()
  for (const entry of ledger) {
    const name = moduleOf(entry)
    if (!groups.has(name)) groups.set(name, { name, passed: 0, failed: 0, skipped: 0, didNotRun: 0 })
    const item = groups.get(name)
    if (entry.status === 'passed' || entry.status === 'flaky') item.passed += 1
    else if (entry.status === 'failed') item.failed += 1
    else if (entry.status === 'skipped') item.skipped += 1
    else item.didNotRun += 1
  }
  return [...groups.values()]
}

const NEED_LABEL = { status: '给出最终状态', reason: '原因编码（reason）', manual: '手工测试建议（manual）', 'reason|note': '原因编码或说明（reason / note）' }
const statusText = row => {
  if (row.status !== 'notRun' && row.status !== 'excluded') return STATUS_LABEL[row.status] ?? row.status
  const causes = [...new Set(String(row.cause ?? '').split('+').filter(Boolean))].map(cause => CAUSE_LABEL[cause] ?? cause)
  return causes.length > 0 ? `${STATUS_LABEL[row.status]}：${causes.join('；')}` : STATUS_LABEL[row.status]
}
const byOf = row => {
  if (row.byCount > 0) return `${(row.by ?? []).join('、')}${row.byCount > (row.by ?? []).length ? ` 等 ${row.byCount} 条` : ''}`
  return row.by?.length ? row.by.join('、') : ''
}
const evidenceText = row => {
  if (row.auto === false) return EVIDENCE_LABEL.notes
  if (row.status === 'uncovered') return row.evidence ? `${EVIDENCE_LABEL[row.evidence] ?? row.evidence}：沿调用链找不到调用它的用例` : '套件源码里没有任何地方引用它'
  if (row.status === 'pending' && row.kind === 'page') return row.hint || (row.pageObject ? `页面对象 ${row.pageObject}` : '没有对上页面对象')
  if (row.evidence) return `${EVIDENCE_LABEL[row.evidence] ?? row.evidence}${row.where?.length ? `（${row.where.slice(0, 2).join('，')}）` : ''}`
  return ''
}

/** 未覆盖清单的排序：P0 业务流最前；待补用例（该转自动化、要问用户）排在手工验证项之前；没归类的紧跟其后；再按原因编码、模块、测点 */
const REASON_ORDER = ['todo', 'accepted-risk', 'env-missing', 'external-dependency', 'non-deterministic', 'base-capability', 'product-constraint', 'out-of-scope', 'implicit-only']
const reasonRank = reason => (reason ? REASON_ORDER.indexOf(reason) : -1)
const uncoveredFirst = (a, b) =>
  Number(Boolean(b.critical)) - Number(Boolean(a.critical))
  || reasonRank(a.reason) - reasonRank(b.reason)
  || String(a.module).localeCompare(String(b.module), 'zh-Hans-CN')
  || String(a.key).localeCompare(String(b.key))

/** 报告第 3 节直接粘贴的一段：一行数字 + 未覆盖清单表 */
export function renderReportBlock({ summary, rows, todo = [], problems = [], scope, cases = null }) {
  const kindParts = Object.entries(summary.byKind).map(([kind, item]) => `${KIND_LABEL[kind]} ${item.covered}/${item.counted}`)
  const lines = []
  const warn = todo.length > 0 || problems.length > 0 ? `（对账未完成：还有 ${todo.length} 项待补判定，数字还会变）` : ''
  lines.push(`覆盖率（功能覆盖，${scope?.scope === 'subset' ? '子集轮，' : ''}取自 coverage.md）：测点 ${summary.covered} / ${summary.counted}（${percent(summary.rate)}）${kindParts.length > 0 ? `——${kindParts.join('，')}` : ''}；模块 ${summary.modulesCovered} / ${summary.modulesTotal}（${percent(summary.moduleRate)}）${warn}`)
  // 用例构成：报告第 1 节「范围」「结果」两行的数字从这里取（TS 通道按框架 / 业务拆）
  if (cases) lines.push(`用例 ${cases.total} 条${cases.framework === undefined ? '' : `（框架 ${cases.framework} / 业务 ${cases.business}）`}：通过 ${cases.passed} / 失败 ${cases.failed} / 偶发 ${cases.flaky} / 跳过 ${cases.skipped} / 未执行 ${cases.didNotRun}`)
  const uncovered = rows.filter(row => row.status === 'uncovered').sort(uncoveredFirst)
  const notVerifiedRows = rows
    .filter(row => ['failed', 'isolated', 'notRun', 'excluded'].includes(row.status))
    .sort((a, b) => ['failed', 'isolated', 'notRun', 'excluded'].indexOf(a.status) - ['failed', 'isolated', 'notRun', 'excluded'].indexOf(b.status)
      || String(a.module).localeCompare(String(b.module), 'zh-Hans-CN') || String(a.key).localeCompare(String(b.key)))
  if (uncovered.length === 0 && summary.pending === 0 && notVerifiedRows.length === 0) {
    lines.push('未覆盖：无')
    return lines.join('\n')
  }
  const reasonCount = {}
  for (const row of uncovered) {
    const code = row.reason || '未归类'
    reasonCount[code] = (reasonCount[code] ?? 0) + 1
  }
  const parts = Object.entries(reasonCount).map(([code, count]) => `${REASONS[code]?.replace(/（.*$/, '') ?? code} ${count}`)
  lines.push(`未覆盖 ${uncovered.length === 0 ? '无' : `${uncovered.length} 项${parts.length > 0 ? `（${parts.join('、')}）` : ''}`}${summary.pending > 0 ? `，待对账 ${summary.pending} 项` : ''}`)
  if (notVerifiedRows.length > 0) {
    lines.push(`有用例但本轮没验证到 ${notVerifiedRows.length} 项（未通过 ${summary.failed} / 隔离 ${summary.isolated} / 本轮未执行 ${summary.notRun} / 未纳入 ${summary.excluded}）`)
  }
  if (uncovered.length > 0) {
    lines.push('')
    lines.push('| 测点 | 模块 | 原因 | 手工测试建议 |')
    lines.push('| --- | --- | --- | --- |')
    for (const row of uncovered) {
      const reason = `${REASONS[row.reason] ?? row.reason ?? ''}${row.note ? `；${row.note}` : ''}`
      lines.push(`| ${cell(row.key)}${row.critical ? ' ⚠ P0 业务流' : ''} | ${cell(row.module)} | ${cell(reason)} | ${cell(row.manual)} |`)
    }
  }
  // 有用例但本轮没验证到的也要点名：被配置过滤的走专用档那一轮，跑完后改过用例的重跑——都不能当成「已覆盖」带过
  if (notVerifiedRows.length > 0) {
    lines.push('')
    lines.push('| 有用例但本轮没验证到 | 状态、原因与用例 |')
    lines.push('| --- | --- |')
    for (const row of notVerifiedRows.slice(0, 12)) {
      const reason = row.status === 'isolated' ? row.reason : (REASONS[row.reason] ?? '')
      const detail = [byOf(row) ? `用例：${byOf(row)}` : '', reason, row.note ?? ''].filter(Boolean).join('；')
      lines.push(`| ${cell(row.key)} | ${cell([statusText(row), detail].filter(Boolean).join('；'))} |`)
    }
    if (notVerifiedRows.length > 12) lines.push(`| 其余 ${notVerifiedRows.length - 12} 项 | 见 coverage.md 第 5 节 |`)
  }
  return lines.join('\n')
}

/** 用例构成：总数与各状态；TS 通道再按框架用例（底座目录）/ 业务用例（business/）拆 */
export function caseTotals(ledger, channel = 'ts') {
  const count = statuses => ledger.filter(entry => statuses.includes(entry.status)).length
  const totals = {
    total: ledger.length,
    passed: count(['passed']),
    flaky: count(['flaky']),
    failed: count(['failed']),
    skipped: count(['skipped']),
    didNotRun: count(['didNotRun']),
  }
  if (channel !== 'ts') return totals
  const business = ledger.filter(entry => String(entry.file ?? '').startsWith('business/')).length
  return { ...totals, framework: totals.total - business, business }
}

/**
 * 覆盖对账（Markdown）：概览 → 按模块 → 用例台账 → 未覆盖清单（手工验证用）→ 有用例但本轮未验证的 →
 * 待对账 → 全量台账。
 */
export function renderCoverageMarkdown({ runId, channel, scope, rows, summary, problems = [], todo = [], caseLedger = [], inventoryProblems = [], warnings = [], notesPath = '', cases = null }) {
  const pick = statuses => rows.filter(row => statuses.includes(row.status)).sort(uncoveredFirst)
  const lines = []
  lines.push(`# E2E 覆盖对账 — ${runId}`)
  lines.push('')
  lines.push('> 由 flow-test 的 coverage 子命令生成。口径：功能覆盖（不是代码行覆盖）——测点是可枚举的功能单元（端点 / 界面入口 / 业务流程），')
  lines.push('> 「已覆盖」= 本轮至少一条**通过**的用例命中；失败 / 隔离 / 没跑的用例不算。覆盖率不设硬阈值，不用它定风险级别。')
  lines.push('')
  lines.push('## 1 概览')
  lines.push('')
  lines.push('| 项 | 值 |')
  lines.push('| --- | --- |')
  lines.push(`| 范围 | ${scope.scope === 'subset' ? `子集（\`${cell(scope.args.join(' '))}\`）：数字只反映本轮跑到的范围，正式报告引用全量轮的` : '全量'}${scope.note ? `；${cell(scope.note)}` : ''} |`)
  const kindParts = Object.entries(summary.byKind).map(([kind, item]) => `${KIND_LABEL[kind]} ${item.covered}/${item.counted}`)
  lines.push(`| 测点覆盖 | ${summary.covered} / ${summary.counted}（${percent(summary.rate)}）${kindParts.length > 0 ? `：${cell(kindParts.join('，'))}` : ''} |`)
  if (cases) lines.push(`| 用例构成 | ${cases.total} 条${cases.framework === undefined ? '' : `（框架 ${cases.framework} / 业务 ${cases.business}）`}：通过 ${cases.passed} / 失败 ${cases.failed} / 偶发 ${cases.flaky} / 跳过 ${cases.skipped} / 未执行 ${cases.didNotRun} |`)
  lines.push(`| 模块覆盖 | ${summary.modulesCovered} / ${summary.modulesTotal}（${percent(summary.moduleRate)}） |`)
  lines.push(`| 其它状态 | 有用例未通过 ${summary.failed} / 隔离中 ${summary.isolated} / 本轮未执行 ${summary.notRun} / 未覆盖 ${summary.uncovered} / 未纳入 ${summary.excluded} / 待对账 ${summary.pending} |`)
  lines.push(`| 判定方式 | 机械判定 ${rows.filter(row => row.auto).length} 项，notes 判定 ${rows.filter(row => !row.auto).length} 项${notesPath ? `（notes：\`${cell(notesPath)}\`）` : '（本轮没有 notes）'} |`)
  for (const warning of warnings) lines.push(`| 提醒 | ${cell(warning)} |`)
  lines.push('')
  lines.push('## 2 按模块')
  lines.push('')
  lines.push('| 模块 | 测点 | 已覆盖 | 未通过 | 隔离 | 未执行 | 未覆盖 | 未纳入 | 待对账 |')
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const item of [...summary.modules].sort((a, b) => String(a.module).localeCompare(String(b.module)))) {
    lines.push(`| ${cell(item.module)} | ${item.counted} | ${item.covered} | ${item.failed} | ${item.isolated} | ${item.notRun} | ${item.uncovered} | ${item.excluded} | ${item.pending} |`)
  }
  lines.push('')
  const ledgerTitle = channel === 'python' ? '阶段 / 模块' : '套件模块'
  lines.push(`## 3 用例台账（按${ledgerTitle}）`)
  lines.push('')
  lines.push(`| ${ledgerTitle} | 通过 | 失败 | 跳过 / 隔离 | 未执行 |`)
  lines.push('| --- | ---: | ---: | ---: | ---: |')
  if (caseLedger.length === 0) lines.push('| （没有可用的用例） | - | - | - | - |')
  for (const item of caseLedger) lines.push(`| ${cell(item.name)} | ${item.passed} | ${item.failed} | ${item.skipped} | ${item.didNotRun} |`)
  lines.push('')
  lines.push('## 4 未覆盖清单（手工验证用）')
  lines.push('')
  const uncovered = pick(['uncovered'])
  if (uncovered.length === 0) lines.push('（无）')
  else {
    lines.push('| 测点 | 模块 | 原因 | 说明 | 手工测试建议 |')
    lines.push('| --- | --- | --- | --- | --- |')
    for (const row of uncovered) lines.push(`| ${cell(row.key)}${row.critical ? ' ⚠ P0 业务流' : ''} | ${cell(row.module)} | ${cell(REASONS[row.reason] ?? row.reason ?? '（未归类）')} | ${cell(row.note)} | ${cell(row.manual)} |`)
  }
  lines.push('')
  lines.push('## 5 有用例但本轮没有验证到（未通过 / 隔离中 / 本轮未执行 / 未纳入）')
  lines.push('')
  const notGreen = pick(['failed', 'isolated', 'notRun', 'excluded'])
  if (notGreen.length === 0) lines.push('（无）')
  else {
    lines.push('| 测点 | 模块 | 状态 | 用例 |')
    lines.push('| --- | --- | --- | --- |')
    for (const row of notGreen) lines.push(`| ${cell(row.key)} | ${cell(row.module)} | ${cell(statusText(row))} | ${cell(byOf(row) || (row.where?.length ? `引用位置：${row.where.slice(0, 2).join('，')}` : ''))} |`)
  }
  lines.push('')
  lines.push('## 6 待对账')
  lines.push('')
  if (todo.length === 0 && problems.length === 0 && inventoryProblems.length === 0) {
    lines.push('（无）')
    lines.push('')
  }
  if (todo.length > 0) {
    lines.push('写进 notes 后再跑一次 coverage：清单里已有的测点（含同一份 notes 里 `add` 补的）用 `decide`，清单里没有的先用 `add` 建行。')
    lines.push('')
    lines.push('| 测点 | 模块 | 当前状态 | 还缺什么 | 候选页面对象 | 说明 |')
    lines.push('| --- | --- | --- | --- | --- | --- |')
    for (const item of todo) {
      const row = rows.find(candidate => candidate.key === item.key)
      lines.push(`| ${cell(item.key)} | ${cell(item.module)} | ${cell(STATUS_LABEL[item.status])} | ${cell(item.need.map(need => NEED_LABEL[need] ?? need).join(' + '))} | ${cell((item.suggest ?? []).join('、'))} | ${cell([item.note, row?.hint].filter(Boolean).join('；'))} |`)
    }
    lines.push('')
  }
  if (inventoryProblems.length > 0) {
    lines.push('清单没枚举全（这些测点不在台账里，需要人工补进 notes 的 add）：')
    lines.push('')
    for (const problem of inventoryProblems) lines.push(`- ${cell(problem)}`)
    lines.push('')
  }
  if (problems.length > 0) {
    lines.push('notes 写错了（改了再跑一次 coverage）：')
    lines.push('')
    for (const problem of problems) lines.push(`- ${cell(problem)}`)
    lines.push('')
  }
  lines.push('## 7 全量测点台账')
  lines.push('')
  lines.push('| 测点 | 模块 | 类型 | 权限 | 状态 | 依据 | 用例 |')
  lines.push('| --- | --- | --- | --- | --- | --- | --- |')
  if (rows.length === 0) lines.push('| （清单为空） | | | | | | |')
  for (const row of [...rows].sort((a, b) => String(a.module).localeCompare(String(b.module)) || String(a.key).localeCompare(String(b.key)))) {
    const permission = row.allowAnonymous ? '匿名' : (row.permissions ?? []).join(' / ')
    lines.push(`| ${cell(row.key)} | ${cell(row.module)} | ${KIND_LABEL[row.kind] ?? row.kind} | ${cell(permission)} | ${cell(statusText(row))} | ${cell(evidenceText(row))} | ${cell(byOf(row))} |`)
  }
  lines.push('')
  return lines.join('\n')
}

// ----------------------------------------------------------------------------
// 读项目：清单与台账的原料
// ----------------------------------------------------------------------------

function walkFiles(dir, predicate, found = [], depth = 0) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return found
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!NOISE_DIRS.has(entry.name) && depth < 14) walkFiles(full, predicate, found, depth + 1)
    } else if (predicate(entry.name)) found.push(full)
  }
  return found
}

const readSources = (files, baseDir) => files.map(file => ({ file: toPosix(path.relative(baseDir, file)), text: fs.readFileSync(file, 'utf8') }))

/** TS 通道：端点清单 × 套件源码 × 本轮 JSON 报告 */
function collectTs({ info, run, status, report, idOf }) {
  const root = info.root
  const problems = []
  const warnings = []
  const controllers = parseControllers(readSources(walkFiles(root, name => name.endsWith('Controller.cs')), root))
  for (const item of controllers) problems.push(...item.problems.map(text => `${item.controller}：${text}`))
  if (controllers.length === 0) problems.push(`「${root}」下没有找到 *Controller.cs：端点没有枚举，清单里只有界面入口与 notes 补充的测点`)
  const endpoints = controllers.flatMap(item => item.endpoints)
  const suiteDir = info.suiteDir ?? info.paths.e2eDir
  const suiteFiles = walkFiles(suiteDir, name => SOURCE_FILE_RE.test(name) && !name.endsWith('.d.ts'))
    .filter(file => !/[/\\]env[/\\]/.test(file) && !/^env\./.test(path.basename(file)))
  const suite = parseSuiteSources(readSources(suiteFiles, suiteDir), { idOf })
  const ledger = ledgerFromReport(report, { idOf })
  const scope = scopeOf(run.args ?? [])
  const excludedFiles = new Set()
  const excludeGlobs = (info.target?.exclude ?? []).map(globToRegExp)
  const baseExcluded = new Set((status.meta?.excluded ?? []).map(name => String(name).replace(/\/.*$/, '')))
  for (const spec of suite.specs) {
    if (excludeGlobs.some(re => re.test(spec.file))) excludedFiles.add(spec.file)
    if (baseExcluded.has(spec.file.split('/')[0])) excludedFiles.add(spec.file)
  }
  const subset = scope.scope === 'subset'
  const hasProject = name => ledger.some(entry => entry.project === name)
  const endpointRows = attributeEndpoints({ endpoints, suite, ledger, excludedFiles, subset, hasProject })
  const webCandidates = info.layout?.webCandidates ?? []
  const minigramCandidates = info.layout?.minigramCandidates ?? []
  const webDir = webCandidates.length === 1 ? path.resolve(root, webCandidates[0]) : null
  const minigramDir = minigramCandidates.length === 1 ? path.resolve(root, minigramCandidates[0]) : null
  // 菜单定义（Data/MenuSync.cs）：菜单名 → 页面，按菜单文字进入的用例靠它归属
  const { pages, problems: pageProblems } = listPages({ webDir, minigramDir, menuSources: readSources(walkFiles(root, name => name === 'MenuSync.cs'), root) })
  problems.push(...pageProblems)
  const pageRows = attributePages({ pages, suite, ledger, excludedFiles, subset, hasProject })
  const declared = suite.specs.reduce((sum, spec) => sum + spec.tests.length, 0)
  const inReport = new Set(ledger.map(entry => `${entry.file}:${entry.line}`)).size
  if (!subset && declared > 0 && inReport < declared * 0.7) {
    warnings.push(`本轮报告里的用例（${inReport} 条声明）远少于套件源码里的用例声明（${declared} 条）：本轮可能其实是子集（自定义 --config 等），或跑完后改过用例文件——数字按本轮报告算`)
  }
  return { rows: [...endpointRows, ...pageRows], ledger, scope, problems, warnings, caseLedger: caseLedgerOf(ledger, 'ts') }
}

/** Python 通道：任意技术栈枚举不了清单，只出台账；清单由 notes 的 add 给 */
function collectPython({ run, findings, plan }) {
  const ledger = ledgerFromPython(findings, plan)
  return { rows: [], ledger, scope: scopeOf(run.args ?? []), problems: [], warnings: [], caseLedger: caseLedgerOf(ledger, 'python') }
}

/**
 * 覆盖对账的入口（由编排器的 main 调用）。读项目源码、本轮结果与 notes，算好写进轮次目录：
 *   coverage.json / coverage.md；notes 默认读 <轮次目录>/coverage-notes.json，--notes 可指到别处（沿用上一轮）。
 * 返回给 stdout 的摘要；exitCode：0 对账完成；1 还有没交代的项或 notes 写错了（看 todo / problems）；用法与环境错误抛错（2）。
 * deps 由编排器注入：inspectProject / pickRun / collectStatus / readRunFile / extractTestId。
 */
export async function runCoverage(projectRoot, { runId = '', notes: notesOption = '' } = {}, deps) {
  const { inspectProject, pickRun, collectStatus, readRunFile, extractTestId } = deps
  const info = inspectProject(projectRoot)
  if (info.channel === 'none') throw new Error(`「${info.root}」下没有可编排的测试套件（Admin 解决方案根的 e2e/ 或 testing/），出不了覆盖对账。`)
  const run = pickRun(info.paths, runId)
  const status = await collectStatus(info.paths, run)
  if (status.state === 'running') throw new Error(`轮次 ${run.runId} 还在跑：等它结束后再做覆盖对账。`)
  if (!status.reportAvailable) throw new Error(`轮次 ${run.runId} 没有测试结果（预检或起环境就失败了，或结果不可信）：没有可对账的用例。`)
  const finishedAt = status.finishedAt ?? null
  const channel = status.channel ?? info.channel
  const collected = channel === 'python'
    ? collectPython({
      run,
      findings: readRunFile(info.paths, run, info.python.findings, 'findings.json', finishedAt),
      plan: readRunFile(info.paths, run, info.python.plan, 'plan.json', finishedAt),
    })
    : collectTs({ info, run, status, report: readRunFile(info.paths, run, (info.resultPathsFor ?? (() => info.paths.results))(run), 'results.json', finishedAt), idOf: extractTestId })
  const runDir = path.join(info.paths.runsDir, run.runId)
  const notesFile = notesOption ? path.resolve(notesOption) : path.join(runDir, NOTES_FILE)
  let notes = {}
  const notesLoaded = fs.existsSync(notesFile)
  if (notesLoaded) {
    try {
      notes = JSON.parse(fs.readFileSync(notesFile, 'utf8'))
    } catch (error) {
      collected.problems.push(`notes（${notesFile}）不是合法 JSON：${error.message}`)
      notes = {}
    }
    if (typeof notes !== 'object' || notes === null || Array.isArray(notes)) {
      collected.problems.push(`notes（${notesFile}）须是一个对象（decide / add），现在不是`)
      notes = {}
    }
  }
  const coverage = buildCoverage({ autoRows: collected.rows, ledger: collected.ledger, notes })
  // 清单问题（拼不出路由、没找到 Controller / views）：notes 的 acknowledge 点名了的算已交代——缺的测点由 notes 的 add 人工补
  const acknowledge = Array.isArray(notes.acknowledge) ? notes.acknowledge.map(String) : []
  const inventoryProblems = collected.problems.filter(text => !acknowledge.some(key => key && text.includes(key)))
  for (const key of acknowledge) {
    if (key && !collected.problems.some(text => text.includes(key))) coverage.problems.push(`acknowledge 里的「${key}」没有对应的清单问题（清单已经完整，或拼写不对）`)
  }
  const problems = [...inventoryProblems, ...coverage.problems]
  if (coverage.rows.length === 0) {
    problems.push(channel === 'python'
      ? '清单为空：Python 通道的清单由你按 TEST_PLAN.md 的功能清单写进 notes 的 add（每个功能点一行，by 指向本轮通过的用例编号）'
      : '清单为空：既没有枚举到端点，也没有枚举到界面入口——按 notes 的 add 人工补测点')
  }
  const { rows, summary, todo } = coverage
  const base = { runId: run.runId, channel, scope: collected.scope, rows, summary, problems, todo }
  const markdown = renderCoverageMarkdown({ ...base, caseLedger: collected.caseLedger, inventoryProblems, warnings: collected.warnings, notesPath: notesLoaded ? notesFile : '', cases: caseTotals(collected.ledger, channel) })
  fs.mkdirSync(runDir, { recursive: true })
  const markdownFile = path.join(runDir, 'coverage.md')
  const ledgerFile = path.join(runDir, 'coverage.json')
  fs.writeFileSync(markdownFile, markdown)
  fs.writeFileSync(ledgerFile, JSON.stringify({
    coverageVersion: COVERAGE_VERSION,
    runId: run.runId,
    channel,
    scope: collected.scope,
    summary,
    rows,
    todo,
    problems,
    warnings: collected.warnings,
  }, null, 2))
  const exitCode = todo.length > 0 || problems.length > 0 ? 1 : 0
  const cases = caseTotals(collected.ledger, channel)
  const notGreen = rows.filter(row => ['failed', 'isolated', 'notRun', 'excluded'].includes(row.status)).map(row => ({ key: row.key, module: row.module, status: row.status, by: row.by ?? [], cause: row.cause ?? '', reason: row.reason ?? '' }))
  // 本轮未执行的原因分布：被配置过滤的走专用档那一轮，跑完后改过用例的重跑——都要在报告里交代
  const notRunCauses = {}
  for (const item of notGreen.filter(item => item.status === 'notRun')) {
    for (const cause of item.cause.split('+').filter(Boolean)) notRunCauses[cause] = (notRunCauses[cause] ?? 0) + 1
  }
  const notRunNote = Object.keys(notRunCauses).length > 0
    ? ` 本轮未执行 ${summary.notRun} 项（${Object.entries(notRunCauses).map(([cause, count]) => `${CAUSE_SHORT[cause] ?? cause} ${count}`).join('，')}）：被配置过滤的并入专用档那一轮的结果，跑完后改过用例的重跑后再对账。`
    : ''
  let next
  if (todo.length > 0 || problems.length > 0) {
    next = `把「todo」里的项与「problems」指出的错误写进 ${notesFile}（清单里已有的测点——含同一份 notes 里 add 补的——用 decide，清单里没有的先用 add 建行；格式见 references/coverage.md），再执行一次 coverage。`
      + (notesLoaded ? '' : ' 上一轮的 notes 可以沿用：--notes <上一轮轮次目录>/coverage-notes.json。')
  } else {
    next = '对账完成：把 reportBlock 粘进 report.md 第 3 节「覆盖率与未覆盖清单」，交付说明带一行覆盖率与未覆盖项，最后的回复里把未覆盖清单（原因 + 手工测试建议）原样告诉用户。' + notRunNote
  }
  return {
    exitCode,
    runId: run.runId,
    channel,
    scope: collected.scope,
    coverageFile: markdownFile,
    ledgerFile,
    notesFile,
    notesLoaded,
    summary,
    cases,
    caseLedger: collected.caseLedger,
    uncovered: rows.filter(row => row.status === 'uncovered').map(row => ({ key: row.key, module: row.module, kind: row.kind, reason: row.reason ?? '', note: row.note ?? '', manual: row.manual ?? '', critical: Boolean(row.critical) })),
    notGreen,
    notRunCauses,
    todo,
    problems,
    warnings: collected.warnings,
    reportBlock: renderReportBlock({ summary, rows, todo, problems, scope: collected.scope, cases }),
    next,
  }
}
