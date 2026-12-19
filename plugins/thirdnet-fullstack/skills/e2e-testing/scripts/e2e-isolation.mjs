// ============================================================================
// e2e-isolation.mjs — 多项目并行 E2E 的项目隔离身份（纯函数 + 机器级状态目录读写）
// ============================================================================
// 同一台机器上让多个项目的 E2E 套件同时跑：每个项目分到一个槽位（1..19），由槽位派生一整套
// 互不冲突的本机端口、测试库名与 Redis 键前缀，写进项目自己的 e2e/.e2e-runtime/e2e.isolated.env；
// 数据层共用编排器管理的一套 PostgreSQL / Redis（见 e2e-shared-infra.mjs）。
//
// 槽位 0 保留不分配：它对应测试底座的默认端口（5100 / 3100 / 5273 …）与旧底座 docker 模式的
// 容器端口，留给未升级模板的项目，让它们能和已升级项目的槽位并存。
//
// 状态目录（默认 ~/.thirdnet-e2e，E2E_ORCHESTRATOR_STATE_DIR 可覆盖）：
//   slots/slot-<n>.json   槽位占用：谁的、哪一套件目录、派生出的库名 / 前缀 / 公式端口
//   runs/<hash>-<pid>.json 并发租约：哪一轮、哪个进程、用了几个 worker（worker 预算按它分摊）
//
// 端口约定：应用端口 = 底座默认值 + 槽位 × 10。六族端口在 1..19 内互不重叠（单测钉住）。
// 用户在 e2e.local.env / 进程环境里显式给的端口优先于公式值；显式端口被占直接报错，不换槽。
// ============================================================================

import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

/** 隔离方案的固定参数（契约值；底座那边的同名默认值见 e2e-tests/env/e2e.config.mjs） */
export const ISOLATION = Object.freeze({
  slotMin: 1,
  slotMax: 19,
  stride: 10,
  /** 底座的本机监听端口默认值（槽位 0） */
  appPorts: Object.freeze({ backend: 5100, service: 5101, wechatStub: 5108, web: 3100, minigram: 5273, mpAutoPort: 9420 }),
  /** 编排器管理的共享 PostgreSQL / Redis（与旧底座 docker 模式的 55432 / 56379 刻意错开） */
  sharedInfra: Object.freeze({
    composeProject: 'thirdnet-e2e-shared',
    pgHost: '127.0.0.1',
    pgPort: 55450,
    pgUser: 'postgres',
    pgPassword: 'e2e_pg_secret',
    pgDatabase: 'postgres',
    redisHost: '127.0.0.1',
    redisPort: 56395,
    redisPassword: 'e2e_redis_secret',
    pgImage: 'postgres:16-alpine',
    redisImage: 'redis:7-alpine',
  }),
})

/** 六个应用端口对应的配置键（底座 e2e.config.mjs 读的就是这些名字） */
export const APP_PORT_ENV = Object.freeze({
  backend: 'E2E_BACKEND_PORT',
  service: 'E2E_SERVICE_PORT',
  wechatStub: 'E2E_WECHAT_STUB_PORT',
  web: 'E2E_WEB_PORT',
  minigram: 'E2E_MINIGRAM_PORT',
  mpAutoPort: 'E2E_MP_AUTOPORT',
})

/** 端口的中文名（提示、报告、残留检查里用），按「启动顺序」排列 */
const PORT_LABELS = Object.freeze({
  backend: '后端',
  web: '管理后台',
  minigram: '小程序 H5',
  wechatStub: '微信接口桩',
  service: 'Service',
  mpAutoPort: '微信自动化',
})

/** portEntries 的输出顺序：后端 / 管理后台 / 小程序 H5 / 微信接口桩 / Service / 微信自动化 */
const PORT_ORDER = Object.freeze(['backend', 'web', 'minigram', 'wechatStub', 'service', 'mpAutoPort'])

/** 只在有小程序前端时才用到的端口 */
const MINIGRAM_ONLY = new Set(['minigram', 'mpAutoPort'])

// ----------------------------------------------------------------------------
// 端口
// ----------------------------------------------------------------------------

/** 某个槽位的公式端口：底座默认值 + 槽位 × 步长 */
export function slotAppPorts(slot) {
  const offset = slot * ISOLATION.stride
  const ports = {}
  for (const [name, base] of Object.entries(ISOLATION.appPorts)) ports[name] = base + offset
  return ports
}

/** 配置值里的合法端口（1–65535 的整数）；不合法返回 null */
function overridePort(value) {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null
}

/**
 * 某个槽位的有效端口：公式值被 env 里的 E2E_*_PORT 覆盖后的结果（与底座的取值口径一致）。
 * @param {number} slot 槽位号
 * @param {Record<string, string>} [env] e2e.local.env + 进程环境变量这类覆盖层
 */
export function effectiveAppPorts(slot, env = {}) {
  const ports = slotAppPorts(slot)
  for (const [name, key] of Object.entries(APP_PORT_ENV)) {
    const override = overridePort(env[key])
    if (override !== null) ports[name] = override
  }
  return ports
}

/**
 * 有效端口清单（残留检查、提示、报告共用），每项带配置键与「是否用户显式覆盖」。
 * @param {number} slot 槽位号
 * @param {Record<string, string>} [env] 覆盖层
 * @param {{ withMinigram?: boolean }} [options] withMinigram=false 时去掉小程序 H5 与微信自动化端口
 * @returns {{ name: string, key: string, port: number, overridden: boolean }[]}
 */
export function portEntries(slot, env = {}, { withMinigram = true } = {}) {
  const effective = effectiveAppPorts(slot, env)
  const entries = []
  for (const name of PORT_ORDER) {
    if (!withMinigram && MINIGRAM_ONLY.has(name)) continue
    const key = APP_PORT_ENV[name]
    entries.push({ name: PORT_LABELS[name], key, port: effective[name], overridden: overridePort(env[key]) !== null })
  }
  return entries
}

// ----------------------------------------------------------------------------
// 身份
// ----------------------------------------------------------------------------

/** 与测试底座 env/lib/test-db-name.mjs 同一条规则：thirdnet_e2e 或受控派生名 thirdnet_e2e_<后缀> */
const TEST_DATABASE_NAME_PATTERN = /^thirdnet_e2e(_[a-z0-9][a-z0-9_]{0,40})?$/

/** 库名是否在底座认可的测试库名范围内（两边规则必须一致，否则编排器写出的配置会被底座拒绝） */
export function isTestDatabaseName(name) {
  return typeof name === 'string' && name.length <= 63 && TEST_DATABASE_NAME_PATTERN.test(name)
}

/**
 * 套件目录的规范绝对路径：优先 realpath（Windows 下统一真实大小写，项目键才稳定）；
 * 目录不存在时回退 path.resolve（给单测与「目录刚被删」的情形）。
 */
export function canonicalPath(dir) {
  try {
    return fs.realpathSync.native(dir)
  } catch {
    return path.resolve(dir)
  }
}

/**
 * 项目的短名：套件上一级目录名清洗 + 规范路径的 6 位短哈希。
 * 清洗后保证首字符是字母或数字（底座的库名规则要求 `thirdnet_e2e_` 后面不能直接是下划线），
 * 中文 / 符号 / 下划线开头的目录名也不会生成被底座拒绝的库名；同名目录的不同项目靠哈希区分。
 * @param {string} suiteDir 套件目录（e2e/ 或 e2e-tests/）
 * @returns {string} 形如 smoke_admin_1a2b3c，总长不超过 31
 */
export function projectSlug(suiteDir) {
  const canonical = canonicalPath(suiteDir)
  const hash = crypto.createHash('sha1').update(canonical).digest('hex').slice(0, 6)
  const base = path.basename(path.dirname(canonical))
  let cleaned = base.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24).replace(/_+$/g, '')
  if (!cleaned) cleaned = 'proj'
  return `${cleaned}_${hash}`
}

/**
 * 一个项目的完整隔离身份。
 * @param {{ slot: number, suiteDir: string }} args
 * @returns {{ slot: number, projectKey: string, suiteDir: string, slug: string, dbName: string, redisPrefix: string, formulaPorts: Record<string, number> }}
 */
export function buildIdentity({ slot, suiteDir }) {
  const canonical = canonicalPath(suiteDir)
  const slug = projectSlug(suiteDir)
  const slotTag = String(slot).padStart(2, '0')
  return {
    slot,
    projectKey: canonical,
    suiteDir: canonical,
    slug,
    // 槽位号两位零填充：Redis 前缀按 `<prefix>*` 匹配删除，固定宽度才不会让 .01 匹配到 .10
    dbName: `thirdnet_e2e_${slug}_${slotTag}`,
    redisPrefix: `admin.e2e.${slug}.${slotTag}`,
    formulaPorts: slotAppPorts(slot),
  }
}

/**
 * 写进 e2e.isolated.env 的键值（顺序即文件里的顺序）。
 * @param {ReturnType<typeof buildIdentity>} identity
 * @param {{ manualExternal?: boolean }} [options] 手工外部模式（e2e.local.env 里已有 HOST）时只写应用端口
 * @returns {Record<string, string>}
 */
export function isolatedEnvValues(identity, { manualExternal = false } = {}) {
  const values = {}
  for (const name of PORT_ORDER) values[APP_PORT_ENV[name]] = String(identity.formulaPorts[name])
  if (manualExternal) return values
  const infra = ISOLATION.sharedInfra
  values.E2E_PG_HOST = infra.pgHost
  values.E2E_PG_PORT = String(infra.pgPort)
  values.E2E_PG_USER = infra.pgUser
  values.E2E_PG_PASSWORD = infra.pgPassword
  values.E2E_PG_DB = identity.dbName
  values.E2E_REDIS_HOST = infra.redisHost
  values.E2E_REDIS_PORT = String(infra.redisPort)
  values.E2E_REDIS_PASSWORD = infra.redisPassword
  values.E2E_REDIS_DB = '0'
  values.E2E_REDIS_KEY_PREFIX = identity.redisPrefix
  return values
}

/** e2e.isolated.env 的文件内容：注释头 + 键值（每行 KEY=VALUE，底座按它自己的解析器读） */
export function renderIsolatedEnv(identity, { manualExternal = false, now = new Date() } = {}) {
  const pad = value => String(value).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  const lines = [
    '# e2e/.e2e-runtime/e2e.isolated.env —— 多项目并行的隔离配置（由 e2e-testing 的编排器生成，勿手改）',
    `# 写入时间：${stamp}`,
    '# 优先级最低：e2e.isolated.env < e2e.local.env < 进程环境变量。每次 start / deploy 幂等重写。',
    `# 槽位 ${String(identity.slot).padStart(2, '0')}；测试库 ${identity.dbName}；Redis 键前缀 ${identity.redisPrefix}`,
    '# 每次起环境只清空上面这一个测试库与前缀范围内的 Redis 键，不碰别的项目。',
  ]
  if (manualExternal) {
    lines.push('# 手工外部模式：e2e.local.env 里已有 E2E_PG_HOST / E2E_REDIS_HOST，数据层沿用那份配置，本文件只定应用端口。')
  } else {
    lines.push('# 数据层是编排器管理的共享测试基础设施（thirdnet-e2e-shared）；底座不会自动拉起它。')
  }
  lines.push('# 回到 docker 模式：删除本文件（以及 e2e.local.env 里的两个 HOST）后重跑 detect。')
  for (const [key, value] of Object.entries(isolatedEnvValues(identity, { manualExternal }))) lines.push(`${key}=${value}`)
  return `${lines.join('\n')}\n`
}

/** 三层配置按 isolated < local < processEnv 合并；只认 E2E_ 开头且非空的值 */
export function mergeEffectiveEnv({ isolated = {}, local = {}, processEnv = {} } = {}) {
  const out = {}
  for (const layer of [isolated, local, processEnv]) {
    for (const [key, value] of Object.entries(layer ?? {})) {
      if (key.startsWith('E2E_') && value) out[key] = value
    }
  }
  return out
}

/** 机器级状态目录：默认 ~/.thirdnet-e2e，E2E_ORCHESTRATOR_STATE_DIR 可覆盖（单测与多用户隔离） */
export function stateDir(env = process.env) {
  return env.E2E_ORCHESTRATOR_STATE_DIR || path.join(os.homedir(), '.thirdnet-e2e')
}
