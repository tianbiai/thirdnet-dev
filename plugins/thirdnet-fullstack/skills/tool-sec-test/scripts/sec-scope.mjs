// ============================================================================
// sec-scope.mjs — tool-sec-test 的授权门：运行目录、scope.json 的构建 / 落盘 / 硬校验（含 SecError）
// ============================================================================
// 会发包的子命令（baseline / probe / 接入后的 scan）先过 requireScope：scope.json 是本轮授权与模式的唯一凭据。
// 规则（两问式授权、模式矩阵、错误码表）在 SKILL.md 铁律 1 / 4 与 references/target-and-authorization.md，本文件只是执行：
//   运行目录   runRoot / runDir / scopePath——Admin 解决方案根带 e2e/ 或项目有 testing/ 时落在项目里，否则落在 home
//   该问哪些   defaultAuthorization——非回环问两问，库不是测试库（含读不到）再问「开发库写类」
//   构建       buildScope——两问的回答（Decision）加上目标与库的判定 → scope；modeOf——模式矩阵压成一个函数
//   落盘读写   writeScope / readScope——scope.json 无凭据，只有目标、库、授权回答、账号别名与模式
//   硬校验     requireScope——先用同样的输入重算授权与模式，和文件对不上就当被手改过，再按授权与 need 放行
// SecError 的九个 code：USAGE / SCOPE_MISSING / SCOPE_INVALID / NOT_AUTHORIZED / MODE_INSUFFICIENT /
// PRODUCTION_REFUSED / TARGET_NOT_ALLOWED（最后一个由 probe 的目标白名单用，本模块不抛）/
// ZAP_API / ZAP_POLICY（扫描步骤失败——USAGE 是用法错误，这两个码由 scan 在内部转成该工具的 failed，
// 不冒泡到 CLI）。
// 本模块不碰网络、不起子进程；唯一读文件系统的判定是 runRoot 经 detectProject 看一眼项目形态。
// ============================================================================

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { detectProject } from './sec-target.mjs'

/** scope.json 的版本号：形状变了就升，requireScope 只认它认识的 */
const SCOPE_VERSION = 1
/** 授权回答里 environmentType 的取值（第一二问记 test / staging / production；回环直连接记 local） */
const ENVIRONMENT_TYPES = new Set(['local', 'test', 'staging', 'production'])
/** scope.mode 的三种取值 */
const MODES = new Set(['write', 'readonly', 'production-readonly'])
/** 授权门只认的 need */
const NEEDS = new Set(['read', 'write'])
/** home 运行目录的默认层（SEC_ORCHESTRATOR_STATE_DIR 可改） */
const DEFAULT_STATE_DIR = '.thirdnet-sec'
/** home 落点里由项目根目录名清洗出的那一段最长多少字符：路径太长在 Windows 上会撞 260 的上限 */
const NAME_MAX_CHARS = 60
/** 底座与 testing 的运行目录名、scope.json 的文件名 */
const RUNTIME_DIR = '.e2e-runtime'
const SCOPE_FILE = 'scope.json'
/** authorization 块的字段（也是 requireScope 逐字段重算对比的清单） */
const AUTHORIZATION_FIELDS = ['required', 'granted', 'authorized', 'environmentType', 'allowDevDbWrite', 'statement', 'productionAcknowledged']

// ----------------------------------------------------------------------------
// SecError
// ----------------------------------------------------------------------------

/** SecError 的 code 全集：门拦下的码含义见 target-and-authorization.md 第 4 节的表；USAGE 是用法错误，
 * ZAP_API / ZAP_POLICY 是扫描步骤失败——由 scan 在内部转成该工具的 failed，不冒泡到 CLI */
const SEC_ERROR_CODES = new Set(['USAGE', 'SCOPE_MISSING', 'SCOPE_INVALID', 'NOT_AUTHORIZED', 'MODE_INSUFFICIENT', 'PRODUCTION_REFUSED', 'TARGET_NOT_ALLOWED', 'ZAP_API', 'ZAP_POLICY'])

/**
 * 编排器的统一错误：子命令被门拦下或用法不对时抛它，编排器接住后按退出码 2 在 stdout 输出 { code, message, … }。
 * 字符串形式带上方括号里的 code（SecError [NOT_AUTHORIZED]: …），日志里单独看 message 也认得出是哪道门。
 * 给了名单外的 code 是调用方的笔误，当场抛 TypeError 免得错码流出去。
 */
export class SecError extends Error {
  constructor(code, message) {
    if (!SEC_ERROR_CODES.has(code)) throw new TypeError(`未知的 SecError code：${String(code)}`)
    super(message)
    this.name = 'SecError'
    this.code = code
  }

  toString() {
    return `${this.name} [${this.code}]: ${this.message}`
  }
}

// ----------------------------------------------------------------------------
// 运行目录
// ----------------------------------------------------------------------------

/**
 * 项目根的目录名 → home 落点里能用的那一段：字母数字点连字符下划线以外的字符压成一个连字符，
 * 截到 NAME_MAX_CHARS，掐头去尾的点与连字符（Windows 的目录名不以点收尾）；洗完空了用 project。
 */
function cleanDirName(name) {
  const cleaned = String(name)
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .slice(0, NAME_MAX_CHARS)
    .replace(/^[-.]+/, '')
    .replace(/[-.]+$/, '')
  return cleaned || 'project'
}

/**
 * 本轮运行目录的落点（只算路径、不建目录）：
 *   e2e     Admin 解决方案根带 e2e/（底座）→ <解决方案根>/e2e/.e2e-runtime
 *   testing <项目根>/testing/ 存在 → <项目根>/testing/.e2e-runtime
 *   home    都没有 → <home>/<stateDir ?? SEC_ORCHESTRATOR_STATE_DIR ?? '.thirdnet-sec'>/<清洗后的目录名>_<路径 sha1 前 6 位>
 * home 段里的目录名带路径哈希：不同项目的同名目录不互相踩。哈希只取 6 位十六进制，两个同名项目撞上哈希时运行目录会合并、
 * scope.json 与审计互相覆盖——现状可接受。项目形态经 detectProject 只读地看一眼文件系统（不发请求、不起进程）。
 * @returns {{ root: string, kind: 'e2e'|'testing'|'home' }}
 */
export function runRoot(projectRoot, { home = os.homedir(), stateDir = process.env.SEC_ORCHESTRATOR_STATE_DIR } = {}) {
  const root = path.resolve(String(projectRoot ?? ''))
  const project = detectProject(root)
  if (project.shape === 'e2e') return { root: path.join(project.adminSolutionRoot, 'e2e', RUNTIME_DIR), kind: 'e2e' }
  if (project.shape === 'testing') return { root: path.join(root, 'testing', RUNTIME_DIR), kind: 'testing' }
  const name = cleanDirName(path.basename(root))
  const hash = crypto.createHash('sha1').update(root).digest('hex').slice(0, 6)
  return { root: path.join(home, stateDir || DEFAULT_STATE_DIR, `${name}_${hash}`), kind: 'home' }
}

/** 本轮的运行目录：<root>/sec/<runId>——scope.json、审计日志与各步骤产物都在它下面 */
export function runDir(root, runId) {
  return path.join(root, 'sec', String(runId))
}

/** scope.json 在运行目录里的位置 */
export function scopePath(dir) {
  return path.join(dir, SCOPE_FILE)
}

// ----------------------------------------------------------------------------
// 该问哪些
// ----------------------------------------------------------------------------

/**
 * 该问哪些（跑 target 之前调，决定 AskUserQuestion 的清单；规则见 target-and-authorization.md 第 4–5 节）：
 *   askAuthorization    第一问「这是你有权测试的环境吗」——非回环才问；tier 不是 'local' 就按非回环，确认不了直连就当要问
 *   askEnvironmentType  第二问「环境类型（测试 / 预发 / 生产）」——跟第一问一起问，同样只在非回环
 *   askDevDbWrite       「是否允许在本机开发库做写类」——库不是测试库才问（含读不到库名的未知库；测试库本来就是 write）
 */
export function defaultAuthorization(target, database) {
  const ask = target?.tier !== 'local'
  return { askAuthorization: ask, askEnvironmentType: ask, askDevDbWrite: database?.isTest !== true }
}

// ----------------------------------------------------------------------------
// 模式与构建
// ----------------------------------------------------------------------------

/**
 * 模式矩阵（target-and-authorization.md 第 5 节）压成一个函数，buildScope 与 requireScope 都用它算 mode：
 *   生产（非回环且 environmentType 是 production）→ production-readonly——声明过了才有 scope，进来就是只读；
 *   其余一律 database.isTest ? write : (authorization.allowDevDbWrite ? write : readonly)——对回环与非回环一个口径：
 *   测试库放开写，非测试库 / 未知库默认只读、答「允许」后 write。
 * 只读这四项：target.tier、database.isTest、authorization.environmentType / allowDevDbWrite。
 */
export function modeOf(scope = {}) {
  if (scope?.target?.tier !== 'local' && scope?.authorization?.environmentType === 'production') return 'production-readonly'
  return scope?.database?.isTest === true || scope?.authorization?.allowDevDbWrite === true ? 'write' : 'readonly'
}

/** environmentType 只认 test / staging / production，别的值（没答、写错、误填 local）都当没答记 'test' */
function normalizeEnvironmentType(value) {
  return value === 'staging' || value === 'production' ? value : 'test'
}

/**
 * accounts 只投影别名与来源：scope.json 无任何凭据，userName / password 之类就算被传进来也不落盘；
 * alias 不是非空字符串的条目（没别名、空别名、不是对象）整个丢掉。
 */
function projectAccounts(accounts) {
  return (Array.isArray(accounts) ? accounts : [])
    .filter(entry => isPlainObject(entry) && isStr(entry.alias) && entry.alias !== '')
    .map(entry => ({ alias: entry.alias, source: entry.source }))
}

/**
 * 两问的回答（--authorization-file 的 Decision）+ 目标与库的判定 → 本轮 scope（scope.json 的全部内容，无凭据）。
 * 规则（target-and-authorization.md 第 4–5 节）：
 *   tier 'local'（回环直连）  不问授权：required=false、granted=true、environmentType 记 'local'
 *   tier 'remote'（非回环）  要授权：required=true、granted 按 decision.authorized、environmentType 按
 *                            normalizeEnvironmentType（不是 test / staging / production 都当没答记 'test'）；
 *                            生产而没带明确声明（productionAcknowledged 不真）→ 抛 PRODUCTION_REFUSED，不产生 scope
 *   mode 按 modeOf            ——对所有 tier 一个口径（与参考文件第 5 节的模式矩阵一致）
 * target / database 原样入 scope（浅拷贝）；decision 的回答逐字回显进 authorization：authorized 是第一问的原话回答，
 * granted 是脚本由此算出的「本轮已授权」——requireScope 重算时靠回显的 authorized 对出 granted 有没有被手改。
 * accounts 只投影别名与来源（凭据在 credentialsFile 指的文件里，只有路径进 scope；userName / password 之类带进来也落不进 scope.json）。
 * @returns {{ version: number, runId: string, projectRoot: string, createdAt: string, target: object, database: object, authorization: object, accounts: Array, credentialsFile: string|null, mode: string }}
 */
export function buildScope({ runId, projectRoot, target, database, decision = {}, accounts = [], credentialsFile = null } = {}) {
  const required = target?.tier !== 'local'
  const authorized = decision?.authorized === true
  const granted = required ? authorized : true
  const environmentType = required ? normalizeEnvironmentType(decision?.environmentType) : 'local'
  if (required && environmentType === 'production' && decision?.productionAcknowledged !== true) {
    throw new SecError('PRODUCTION_REFUSED', '生产环境没有明确声明：拿到「我知道这是生产环境、已获授权」的声明，或换目标')
  }
  const authorization = {
    required,
    granted,
    authorized,
    environmentType,
    allowDevDbWrite: decision?.allowDevDbWrite === true,
    statement: typeof decision?.statement === 'string' ? decision.statement : null,
    productionAcknowledged: decision?.productionAcknowledged === true,
  }
  return {
    version: SCOPE_VERSION,
    runId: String(runId ?? ''),
    projectRoot: String(projectRoot ?? ''),
    createdAt: new Date().toISOString(),
    target: { ...target },
    database: { ...database },
    authorization,
    accounts: projectAccounts(accounts),
    credentialsFile: credentialsFile ?? null,
    mode: modeOf({ target, database, authorization }),
  }
}

// ----------------------------------------------------------------------------
// 落盘读写
// ----------------------------------------------------------------------------

/**
 * scope.json 落盘（目录不存在就建）：两个空格缩进的 JSON + 换行，人能直接读。返回文件路径。
 * required 且 granted 不真的 scope 编排器不该调它落盘——这里不拦：requireScope 会把它挡下来（NOT_AUTHORIZED），
 * 留着写的能力是给测试与排查用的。
 */
export function writeScope(dir, scope) {
  fs.mkdirSync(dir, { recursive: true })
  const file = scopePath(dir)
  fs.writeFileSync(file, `${JSON.stringify(scope, null, 2)}\n`, 'utf8')
  return file
}

/**
 * 读 scope.json：读不到、不是合法 JSON、不是对象 → null；内容原样返回——
 * 形状与一致性（有没有被手改）由 requireScope 校验，这里不当裁判。
 * @returns {object|null}
 */
export function readScope(dir) {
  let data
  try {
    data = JSON.parse(fs.readFileSync(scopePath(dir), 'utf8'))
  } catch {
    return null
  }
  return data !== null && typeof data === 'object' && !Array.isArray(data) ? data : null
}

// ----------------------------------------------------------------------------
// 硬校验
// ----------------------------------------------------------------------------

const isBool = value => typeof value === 'boolean'
const isStr = value => typeof value === 'string'

/** 一段是不是普通对象（不是数组、不是 null） */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * scope.json 的形状校验：字段齐、类型对，且 tier / required / environmentType 互相咬合（buildScope 的两条不变量：
 * 回环直连 required=false 且 environmentType='local'；非回环 required=true 且环境类型是 test / staging / production）。
 * buildScope 的产出永远过得了这一关——形状不对的文件只会是手改或损坏出来的。
 */
function isScopeShape(scope) {
  if (!isPlainObject(scope)) return false
  if (scope.version !== SCOPE_VERSION || !isStr(scope.runId) || !isStr(scope.projectRoot) || !isStr(scope.createdAt)) return false
  const target = scope.target
  if (!isPlainObject(target) || !isStr(target.url) || (target.tier !== 'local' && target.tier !== 'remote')) return false
  if (!isPlainObject(scope.database) || !isBool(scope.database.isTest)) return false
  const auth = scope.authorization
  if (!isPlainObject(auth)) return false
  if (!isBool(auth.required) || !isBool(auth.granted) || !isBool(auth.authorized) || !isBool(auth.allowDevDbWrite) || !isBool(auth.productionAcknowledged)) return false
  if (!isStr(auth.environmentType) || !ENVIRONMENT_TYPES.has(auth.environmentType)) return false
  if (auth.statement !== null && !isStr(auth.statement)) return false
  if (target.tier === 'local' ? auth.required || auth.environmentType !== 'local' : !auth.required || auth.environmentType === 'local') return false
  if (!Array.isArray(scope.accounts)) return false
  if (scope.credentialsFile !== null && !isStr(scope.credentialsFile)) return false
  return isStr(scope.mode) && MODES.has(scope.mode)
}

/**
 * 从文件里的授权块还原 decision（buildScope 的输入）：authorized 取回显的第一问原话回答，
 * 不取 granted——那是脚本算出来的，单改它靠重算对出来。
 */
function decisionFromAuthorization(auth) {
  return {
    authorized: auth.authorized === true,
    environmentType: auth.environmentType,
    allowDevDbWrite: auth.allowDevDbWrite === true,
    statement: auth.statement,
    productionAcknowledged: auth.productionAcknowledged === true,
  }
}

/** 两份授权块是不是一字不差：字段都是原始类型，逐个全等就够 */
function sameAuthorization(a, b) {
  return AUTHORIZATION_FIELDS.every(key => a[key] === b[key])
}

/**
 * 授权门：会发包的子命令先过它，拿到的 scope 就是本轮唯一的凭据。need 是这个子命令要的模式：
 * 'read'（默认）只要 scope 在、形状对、重算对得上、授权齐；'write'（写类探测）还要 mode 是 'write'。
 * 顺序是先文件、再重算、再授权、最后模式，各步的码见 target-and-authorization.md 第 4 节的表：
 *   SCOPE_MISSING      读不到 scope.json（本轮没跑过 target；损坏的文件一样算没有——重跑 target 就好）
 *   SCOPE_INVALID      形状不对，或用同样的输入重算 authorization 与 mode 和文件对不上——被手改过。单字段改动
 *                      （granted 改真、mode 改 write、isTest 改真、tier 改回环）都拦得住；多项联动改写能拼出一致的文件
 *                      （isTest+mode 只读升写、authorized+granted 未授权升授权、environmentType+mode 必要时带 isTest——
 *                      生产只读降成 test 写类），重算的输入全部来自文件本身，防它要签名，v1 有意不做；重跑 target 重新生成
 *   PRODUCTION_REFUSED 重算撞上「生产而没声明」也照抛——文件里出现这种组合只可能是伪造的，门照样关死
 *   NOT_AUTHORIZED     非回环目标但 granted 不真——回两问、写授权文件、重跑 target
 *   MODE_INSUFFICIENT  need='write' 而 mode 不是 'write'——只读模式做不了写类，生产只读无解
 * 过了门返回读到的 scope。dir 应是 runDir 的产物（调用方从 runRoot / --run-id 拼）。
 */
export function requireScope(dir, { need = 'read' } = {}) {
  if (!NEEDS.has(need)) throw new SecError('USAGE', `need 只能是 read 或 write：${String(need)}`)
  const scope = readScope(dir)
  if (scope === null) throw new SecError('SCOPE_MISSING', `本轮没有 scope.json（${dir}）：先跑 target`)
  if (!isScopeShape(scope)) throw new SecError('SCOPE_INVALID', `scope.json 的形状不对（${dir}）：被手改或损坏过，重跑 target 重新生成`)
  const rebuilt = buildScope({
    runId: scope.runId,
    projectRoot: scope.projectRoot,
    target: scope.target,
    database: scope.database,
    decision: decisionFromAuthorization(scope.authorization),
    accounts: scope.accounts,
    credentialsFile: scope.credentialsFile,
  })
  if (!sameAuthorization(rebuilt.authorization, scope.authorization) || rebuilt.mode !== scope.mode) {
    throw new SecError('SCOPE_INVALID', `scope.json 与重算结果不一致（${dir}）——可能被手改过：不手改，重跑 target 重新生成`)
  }
  if (scope.authorization.required && !scope.authorization.granted) {
    throw new SecError('NOT_AUTHORIZED', '非回环目标没有本轮授权：问两问、写授权文件、重跑 target')
  }
  if (need === 'write' && scope.mode !== 'write') {
    throw new SecError('MODE_INSUFFICIENT', `模式不够（当前 ${scope.mode}）：只读语义的请求加 --read-only 重发；真是写请求就回 target 补「开发库写类」一问，生产只读无解`)
  }
  return scope
}
