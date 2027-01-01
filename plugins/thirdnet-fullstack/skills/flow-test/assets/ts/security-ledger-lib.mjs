// ============================================================================
// security-ledger-lib.mjs — 安全用例对账库（字符串解析为主 + 一个登记文件加载器；项目自维护，
// 连同同名 .d.mts 拷进 e2e/business/ 供 security-ledger.spec.ts 调用；flow-test 技能的
// assets/ts/ 是它的发源模板）
// ============================================================================
// 只做字符串解析、零第三方依赖：对账表行与 spec 文本由调用方给进来（node --test 与 Playwright 的
// TS 用例都能直接 import）。唯一的文件访问是 loadPermissionRows——项目的 permission-matrix.mjs 没有
// 同名 .d.mts，TS 用例不静态 import 它（strict tsconfig 无 allowJs 时静态导 .mjs 记 TS7016）。
// 四个环节：
//   标题标签  IDOR_TAG / extractIdorTags——从 test('标题') 里认「BIZ 编号: [越权] <方法> <路径>」
//            （编号后的冒号可有可无；方法只认 GET / POST；[越权] 前夹了别的字的不算）。
//            标签形态即 flow-test 技能 case-design.md「安全用例推导」的约定，标题来源与底座
//            编号守护的 test('…') 提取同一形态
//   登记行    parsePermissionRows——权限矩阵文件源码里逐行取 { domain, method, path, kind }
//            字面量（与 tool-sec-test 的 sec-baseline-probes 同一形态的正则，单双引号都认）；
//            loadPermissionRows 运行时加载项目的 permission-matrix.mjs（PROJECT_MATRIX_ROWS，
//            文件缺失返回空数组，与底座 loadProjectMatrix 同约定；文件在但没导出登记行数组
//            则抛错——对账是防漏守护，不在坏数据源上静默放行）
//   对账表    parseSecurityMatrix——读 security-matrix.mjs 源码里的 SECURITY_MATRIX 数组字面量：
//            多行数组、尾逗号、行首 // 注释行、单双引号都认；对象一行一个是模板约定，一行写了
//            多个也按段界逐段解析（不静默丢）；verdict 缺省按 idor，reason 里可以带 {id}
//            （按段取字段，不做花括号配对）
//   对账      idorCandidates / ledgerDiff / describeLedgerDiff / sampleTitle——
//            missing   对账表里标了 idor / body、却没有对应标签用例的行（方法 + 路径相等才算有）
//            unlabeled 登记行 path 带 {id} 的候选没进对账表（idor / body / none 都要显式标，防漏）
//            noReason  标了 none 却没写原因（none 必须带 reason，豁免才能复核）
//            noExpect  带 [越权] 标签、用例体（标题之后到下一个 test( 为止）没有 403 / 404 的
// describeLedgerDiff 无差异返回空串；有差异给可直接照抄的用例骨架（sampleTitle）与修法提示。
// ============================================================================

import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** 权限矩阵一行的形态：与 tool-sec-test sec-baseline-probes 的 MATRIX_ROW_RE 同一形态（单双引号都认） */
const MATRIX_ROW_RE = /domain:\s*['"]([^'"]*)['"]\s*,\s*method:\s*['"]([^'"]*)['"]\s*,\s*path:\s*['"]([^'"]*)['"]\s*,\s*kind:\s*['"]([^'"]*)['"]/g

/** test('标题', …) 的标题提取：与底座编号守护（env/test-id-uniqueness.test.mjs 的 extractTestIds）同一形态 */
const TEST_TITLE_RE = /\btest\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g

/** [越权] 标签：BIZ 编号 + 可选的一个冒号 + [越权] + 方法 + 路径；编号 / 方法 / 路径是第 1、2、3 组 */
export const IDOR_TAG = /^(BIZ-[A-Z0-9]+(?:-[A-Z0-9]+)*-\d{3}):?\s*\[越权\]\s+(GET|POST)\s+(\S+)/

/**
 * 逐个 test( 抽出标题与其后的用例体（到下一个 test( 或文末）：\r\n 先归一成 \n。
 * 403 / 404 的检查只看标题之后的部分——标题里写了 403/404 不算数。
 */
function listTests(text) {
  const source = String(text ?? '').replaceAll('\r\n', '\n')
  const matches = [...source.matchAll(TEST_TITLE_RE)]
  return matches.map((match, index) => {
    const end = index + 1 < matches.length ? matches[index + 1].index : source.length
    return { title: match[1] ?? match[2], body: source.slice(match.index + match[0].length, end) }
  })
}

/**
 * 从 spec 文本集合（key 是文件名，可带 minigram/ 这样的子目录前缀）里抽出全部 [越权] 标签。
 * 返回 Array<{ id, method, path, file }>，按文件与用例的出现顺序；同一个标签出现两次就两条。
 * @param {Record<string, string>} specTexts
 */
export function extractIdorTags(specTexts) {
  const tags = []
  for (const [file, text] of Object.entries(specTexts ?? {})) {
    for (const { title } of listTests(text)) {
      const match = IDOR_TAG.exec(title)
      if (match !== null) tags.push({ id: match[1], method: match[2], path: match[3], file })
    }
  }
  return tags
}

/**
 * 候选端点：登记行里 path 带 {id} 的（按 ID 操作的端点）。请求体 ID 端点登记行里看不出来，
 * 不在这里——由 security-matrix.mjs 以 verdict: 'body' 手工登记。
 */
export function idorCandidates(permissionRows) {
  const rows = Array.isArray(permissionRows) ? permissionRows : []
  const candidates = []
  for (const row of rows) {
    if (typeof row?.path === 'string' && row.path.includes('{id}')) candidates.push({ method: row.method, path: row.path })
  }
  return candidates
}

/**
 * 权限矩阵文件源码 → 行数组：逐处取 domain / method / path / kind 四个字面量
 * （形态与 tool-sec-test 的 sec-baseline-probes.parsePermissionRows 一致；其余字段这里不需要）。
 */
export function parsePermissionRows(text) {
  const rows = []
  for (const match of String(text ?? '').matchAll(MATRIX_ROW_RE)) {
    const [domain, method, path, kind] = match.slice(1)
    rows.push({ domain, method, path, kind })
  }
  return rows
}

/**
 * 运行时加载项目的 permission-matrix.mjs（dir 下的 PROJECT_MATRIX_ROWS）：TS 用例不静态 import 这份
 * 没有同名 .d.mts 的文件（strict tsconfig 无 allowJs 时静态导 .mjs 记 TS7016）。文件缺失返回空数组
 * （与底座 loadProjectMatrix 同约定）；文件在但没有导出 PROJECT_MATRIX_ROWS 数组 → 抛错——对账是
 * 防漏守护，不在坏掉的数据源上静默放行；文件在但源码坏了同样让 import 报错冒出来。
 * @param {string} dir permission-matrix.mjs 所在目录（对账场景是 e2e/business/）
 * @returns {Promise<Array<{ domain?: string, method?: string, path?: string, kind?: string }>>}
 * @throws {Error} 文件存在但没导出 PROJECT_MATRIX_ROWS 数组
 */
export async function loadPermissionRows(dir) {
  const file = path.resolve(String(dir ?? '.'), 'permission-matrix.mjs')
  if (!existsSync(file)) return []
  const mod = await import(pathToFileURL(file).href)
  if (!Array.isArray(mod.PROJECT_MATRIX_ROWS)) {
    throw new Error(`permission-matrix.mjs 没有 PROJECT_MATRIX_ROWS 数组——对账无法进行（${file}）`)
  }
  return mod.PROJECT_MATRIX_ROWS
}

/** 对账表一行里的字段：值带引号（单双都认）；reason 里可以带 {id}，按行内子串取值、不做花括号配对 */
const FIELD_RES = {
  method: /method:\s*(['"])([^'"]*)\1/,
  path: /path:\s*(['"])([^'"]*)\1/,
  verdict: /verdict:\s*(['"])([^'"]*)\1/,
  reason: /reason:\s*(['"])([^'"]*)\1/,
}

/** 从 start（指向 '['）起取到与之配对的 ']'（字符串字面量里的括号不参与配对）；取不到就到文末 */
function sliceArrayLiteral(source, start) {
  let depth = 0
  let quote = null
  for (let index = start; index < source.length; index += 1) {
    const char = source[index]
    if (quote !== null) {
      if (char === '\\') index += 1
      else if (char === quote) quote = null
    } else if (char === '\'' || char === '"') {
      quote = char
    } else if (char === '[') {
      depth += 1
    } else if (char === ']') {
      depth -= 1
      if (depth === 0) return source.slice(start, index + 1)
    }
  }
  return source.slice(start)
}

/**
 * security-matrix.mjs 源码 → 对账表行：定位 SECURITY_MATRIX = [ 的数组字面量，去掉行首 // 注释行后
 * 逐行切段取字段——对象一行一个是模板约定，一行写了多个对象时按「}, {」段界逐段解析、不静默丢
 * （丢掉 body 端点是对账唯一的静默漏报路径，宁多解析不可漏）。verdict 缺省按 idor；
 * method / path 缺一个的段丢弃（登记没写全 → 候选落进 unlabeled，对账红——宁可误报不漏报）。
 */
export function parseSecurityMatrix(text) {
  const source = String(text ?? '').replaceAll('\r\n', '\n')
  const decl = source.match(/SECURITY_MATRIX\s*=\s*\[/)
  if (decl === null) return []
  const literal = sliceArrayLiteral(source, decl.index + decl[0].length - 1)
  const lines = literal.split('\n').filter(line => !/^\s*\/\//.test(line))
  const rows = []
  for (const line of lines) {
    for (const segment of line.split(/\}\s*,\s*\{/)) {
      const field = {}
      for (const [name, re] of Object.entries(FIELD_RES)) {
        const match = re.exec(segment)
        field[name] = match === null ? undefined : match[2]
      }
      if (typeof field.method !== 'string' || typeof field.path !== 'string') continue
      const row = { method: field.method, path: field.path, verdict: field.verdict ?? 'idor' }
      if (field.reason !== undefined) row.reason = field.reason
      rows.push(row)
    }
  }
  return rows
}

const rowKey = row => `${row.method} ${row.path}`

/**
 * 对账四桶（桶内都去重、按出现顺序）：
 *   missing   对账表标了 idor / body 却没有对应标签用例（verdict 不是 none 的行都要求有用例）
 *   unlabeled 登记行 path 带 {id} 的候选没在对账表里登记
 *   noExpect  带 [越权] 标签的用例，标题之后的用例体里没有 403 / 404
 *   noReason  对账表标了 none 却没写原因
 * @param {{ permissionRows: Array<{ method: string, path: string }>, matrix: Array<{ method: string, path: string, verdict?: string, reason?: string }>, specTexts: Record<string, string> }} input
 */
export function ledgerDiff({ permissionRows, matrix, specTexts }) {
  const tagged = new Set(extractIdorTags(specTexts).map(rowKey))

  const missing = []
  const noReason = []
  const registered = new Set()
  const missingSeen = new Set()
  const noReasonSeen = new Set()
  for (const row of Array.isArray(matrix) ? matrix : []) {
    if (typeof row?.method !== 'string' || typeof row?.path !== 'string') continue
    const key = rowKey(row)
    registered.add(key)
    if (row.verdict === 'none') {
      if (typeof row.reason !== 'string' || row.reason.trim() === '') {
        if (!noReasonSeen.has(key)) {
          noReasonSeen.add(key)
          noReason.push({ method: row.method, path: row.path })
        }
      }
    } else if (!tagged.has(key) && !missingSeen.has(key)) {
      missingSeen.add(key)
      missing.push({ method: row.method, path: row.path })
    }
  }

  const unlabeled = []
  const unlabeledSeen = new Set()
  for (const candidate of idorCandidates(permissionRows)) {
    const key = rowKey(candidate)
    if (!registered.has(key) && !unlabeledSeen.has(key)) {
      unlabeledSeen.add(key)
      unlabeled.push(candidate)
    }
  }

  const noExpect = []
  const noExpectSeen = new Set()
  for (const [file, text] of Object.entries(specTexts ?? {})) {
    for (const { title, body } of listTests(text)) {
      const match = IDOR_TAG.exec(title)
      if (match === null) continue
      if (!/\b403\b/.test(body) && !/\b404\b/.test(body)) {
        const key = `${match[1]} ${file}`
        if (!noExpectSeen.has(key)) {
          noExpectSeen.add(key)
          noExpect.push({ id: match[1], file })
        }
      }
    }
  }
  return { missing, unlabeled, noExpect, noReason }
}

/** 用例骨架标题：对账差异里给的可照抄形态（<模块> / NNN 由项目替换成实际值） */
export function sampleTitle({ method, path }) {
  return `BIZ-<模块>-NNN: [越权] ${method} ${path} 乙的令牌 × 甲的对象 403/404 且数据未变`
}

/** 把对账四桶渲染成给人看的差异清单；无差异为空串，有差异给可照抄的骨架与修法提示 */
export function describeLedgerDiff(diff) {
  const parts = []
  const missing = diff?.missing ?? []
  const unlabeled = diff?.unlabeled ?? []
  const noReason = diff?.noReason ?? []
  const noExpect = diff?.noExpect ?? []
  if (missing.length > 0) {
    parts.push([
      '缺 [越权] 用例（对账表标了 idor / body，用例标题里没有对应的方法 + 路径标签）——可照抄：',
      ...missing.map(row => `  test('${sampleTitle(row)}', async () => { /* 乙的令牌打甲的对象，断言 403 或 404，且甲的数据未被改动 */ })`),
    ].join('\n'))
  }
  if (unlabeled.length > 0) {
    parts.push([
      '候选端点（登记行 path 带 {id}）没进对账表——在 security-matrix.mjs 标 idor / body，或 none + 原因：',
      ...unlabeled.map(row => `  { method: '${row.method}', path: '${row.path}', verdict: 'idor' }`),
    ].join('\n'))
  }
  if (noReason.length > 0) {
    parts.push([
      '标了 none 但没写原因——补 reason（none 必须能复核 {id} 为什么不属任何人）：',
      ...noReason.map(row => `  { method: '${row.method}', path: '${row.path}', verdict: 'none', reason: '…' }`),
    ].join('\n'))
  }
  if (noExpect.length > 0) {
    parts.push([
      '带 [越权] 标签但用例体没断言 403 / 404——把断言补上，只贴标签不算：',
      ...noExpect.map(item => `  ${item.id}（${item.file}）`),
    ].join('\n'))
  }
  return parts.join('\n\n')
}
