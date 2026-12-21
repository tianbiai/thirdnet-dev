#!/usr/bin/env node
// ============================================================================
// scan-config-usage.mjs — tool-env-config-extract 技能的辅助扫描（只做辅助，最终由 AI 复核补全）
// ============================================================================
// 扫描一个 ThirdNet 项目的配置来源，产出一份「配置键清单」给 AI 复核用，并校验生成结果。
// 正则扫描看不到框架内部读了什么键（那些键在 NuGet 包里），也读不出业务含义——
// 所以本脚本的输出只是起点：AI 必须结合代码、框架手册（framework-guide）与 known-keys.md 复核补全，
// 再生成 deploy/.env.example 与配置说明。
//
// 三条子命令：
//   scan   <项目根>
//          只读扫描：appsettings*.json 的键（带值的形态分类）、后端 .cs 里的配置读取点、
//          前端 .env* 与 import.meta.env / VITE_* 用法、部署资产与忽略规则现状。输出 JSON，零副作用。
//          宿主（带 appsettings.json 的工程）与前端工程（带 vite.config 的目录）自动识别，不用手工指。
//   verify <项目根> [--env <相对路径>]…
//          校验 .env.example：覆盖率（代码读到的键、值为占位或空的模板键是否都有对应项或「用默认值」说明）、
//          没混入 VITE_*、没有疑似真实密钥、每个变量上方有注释块、必填键没有写成注释掉的赋值。
//   diff   <项目根> --old <旧配置文件> [--env <相对路径>]…
//          旧服务器配置（appsettings*.json 或 .env）与当前清单逐键对比，列出差异与迁移建议。
//
// 用法：
//   node scan-config-usage.mjs scan   <项目根>
//   node scan-config-usage.mjs verify <项目根> [--env deploy/.env.example]…
//   node scan-config-usage.mjs diff   <项目根> --old <旧文件> [--env deploy/.env.example]…
//
// 选项名用 --env 而不是 --env-file：--env-file 是 Node 自己的内置选项（node --env-file=…），
// Node 24 在脚本路径之后也会截获它、把值当成环境文件去读，脚本根本收不到（实测退出码 9）。
//
// 输出里的值一律不回显：键的值只给出形态（placeholder / empty / default / real）与指纹（sha256 前 8 位），
// 前端 .env* 只报键名。旧配置对比同样只比形态与指纹。
//
// 退出码：0 成功；1 verify / diff 发现问题（问题清单在输出里）；2 用法错误或目录不存在。
// ============================================================================

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const VERSION = '0.1.0'

// 扫描时跳过的目录：依赖、构建产物、版本库、测试底座运行目录
const SKIP_DIRS = new Set([
  'node_modules', 'bin', 'obj', '.git', '.svn', '.vs', 'dist', '.idea', '.e2e-runtime',
  'playwright-report', 'test-results', '__pycache__', '.venv', 'coverage',
])

// 文件大小上限：超过它的 .cs / .ts 不当作源码扫（生成的文件、打包进仓库的第三方脚本）
const MAX_SOURCE_BYTES = 2 * 1024 * 1024

const toPosix = p => String(p).split(path.sep).join('/')

// 目录遍历：返回相对 dir 的 POSIX 风格路径；跳过 SKIP_DIRS
export function walk(dir, visit, rel = '') {
  let names
  try { names = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of names) {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue
      walk(path.join(dir, e.name), visit, r)
    } else if (e.isFile()) {
      visit(r)
    }
  }
}

function listFiles(dir) {
  const out = []
  walk(dir, f => out.push(f))
  return out
}

// ---- JSONC：带注释的 JSON ----
// appsettings.json 里常有 // 行注释与值后面的行内注释；字符串里的 //（如 "http://localhost:5000"）
// 不是注释，所以剥离时必须逐字符跟踪「是否在字符串里」。也接受 /* */ 块注释与尾随逗号。
export function stripJsonComments(text) {
  let out = ''
  let i = 0
  const n = text.length
  let inString = false
  while (i < n) {
    const c = text[i]
    if (inString) {
      out += c
      if (c === '\\') { out += text[i + 1] ?? ''; i += 2; continue }
      if (c === '"') inString = false
      i += 1
      continue
    }
    if (c === '"') { inString = true; out += c; i += 1; continue }
    if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i += 1
      continue
    }
    if (c === '/' && text[i + 1] === '*') {
      i += 2
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    out += c
    i += 1
  }
  return out
}

// 去掉尾随逗号（{"a":1,} → {"a":1}），只动逗号后面只剩空白直到 ] 或 } 的位置
export function stripTrailingCommas(text) {
  return text.replace(/,(\s*[}\]])/g, '$1')
}

// 解析带注释的 JSON；解析失败抛带原始错误信息的异常
export function parseJsonc(text, label = 'JSON') {
  const cleaned = stripTrailingCommas(stripJsonComments(text))
  try {
    return JSON.parse(cleaned)
  } catch (e) {
    throw new Error(`${label} 不是合法的 JSON（去掉注释后仍解析失败）：${e.message}`)
  }
}

// ---- 值的形态分类 ----
// placeholder：模板里的说明性占位串（如「框架配置库连接字符串」「JWT公钥（SM2）」）
// empty：空串、null 或空容器
// real：看起来是真实凭据 / 密钥 / 连接串——入库的 appsettings.json 里出现即是安全问题
// default：其余（非敏感默认值，如 KeyPrefix、Times）
// placeholder 的线索：说明性文字（「…连接字符串」「…公钥」）、占位词、xxx、尖括号占位、「如 http://…」这类示例引导。
// 整个值就是一个尖括号占位（<CHANGE_ME>、<DB_PASSWORD>）或 change_me 时同样算占位——清单格式推荐的写法，模板里也会有人用
const PLACEHOLDER_HINTS = /^<[^<>]*>$|\bchange_?me\b|连接字符串|连接地址|公钥|私钥|密钥|pepper|随机串|占位|请(填写|替换|配置)|示例|（\s*如|\bxxx\b|\[.*?(填写|替换).*?\]|<[^>]*(key|password|secret|token)[^>]*>/i
// 连接串里的真实凭据形态：Password= / pwd= 后面是 xxx、<…>、中文占位之外的内容
const REAL_CONN = /(password|pwd)\s*=\s*(?!xxx\b|<|占位|your|change_?me)[^;\s"']{3,}/i
const REAL_URL_CRED = /\/\/[^\s/:@]+:[^\s/:@]+@/
// 密钥材料：足够长的连续 Base64 段（DER 编码的 SM2 / RSA 密钥都符合）
const REAL_KEY_MATERIAL = /[A-Za-z0-9+\/]{40,}={0,2}/

export function classifyValue(value, keyPath = '') {
  if (value === null || value === undefined) return 'empty'
  if (Array.isArray(value)) return value.length === 0 ? 'empty' : 'default'
  if (typeof value === 'object') return Object.keys(value).length === 0 ? 'empty' : 'default'
  if (typeof value !== 'string') return 'default'
  const v = value.trim()
  if (v === '') return 'empty'
  // 占位说明优先于「真实凭据」判定：占位串里也可能带 Password=字样（后面跟的是说明文字）
  if (PLACEHOLDER_HINTS.test(v)) return 'placeholder'
  if (REAL_CONN.test(v) || REAL_URL_CRED.test(v)) return 'real'
  if (isSecretKey(keyPath) && REAL_KEY_MATERIAL.test(v)) return 'real'
  return 'default'
}

// 键名看起来是敏感项：与 flow-review 审查规则的敏感后缀口径一致（password / key / token / secret / pepper / credential）
// public_key 是公钥（可公开），不算敏感；configkey / rolekey / dictkey / appkey 这类是业务字段名，不在此列
const SECRET_LEAF_RE = /(password|passwd|pwd|private_?key|secret|token|credential|pepper|^key$|_key$|api_?key|^sm[34]_)/i
const PUBLIC_LEAF_RE = /public_?key$/i
const CONNECTION_KEY_RE = /ConnectionString$|Connection$/i

export function isSecretKey(keyPath) {
  const leaf = (keyPath.split(/[.:]/).pop() || keyPath)
  if (PUBLIC_LEAF_RE.test(leaf)) return false
  return SECRET_LEAF_RE.test(leaf) || CONNECTION_KEY_RE.test(keyPath)
}

// 值的指纹：sha256 前 8 位。用于对比两份配置的同一个键是否同值，不暴露值本身
export function fingerprint(value) {
  const text = value === null || value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value)
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 8)
}

// 把嵌套对象摊平成 "A:B:C" → 值 的列表（数组元素带下标 A:0、A:1；容器本身也保留一行，便于看出空数组 / 空对象）
export function flattenKeys(obj, prefix = '', out = []) {
  if (obj === null || typeof obj !== 'object') return out
  for (const [k, v] of Object.entries(obj)) {
    const p = prefix ? `${prefix}:${k}` : k
    if (v !== null && typeof v === 'object') {
      out.push({ key: p, value: v, isContainer: true })
      flattenKeys(v, p, out)
    } else {
      out.push({ key: p, value: v, isContainer: false })
    }
  }
  return out
}

// 环境变量名 → 配置键：双下划线还原成冒号
export const envNameToKey = name => String(name).replace(/__/g, ':')
// 配置键 → 环境变量名：冒号换成双下划线（大小写保持原样，便于对照 appsettings）
export const keyToEnvName = key => String(key).replace(/:/g, '__')

// ---- .env 文件解析 ----
// 逐行解析：KEY=VALUE；# 开头是注释；空行忽略；值两侧的成对引号去掉；行内注释（前面有空格的 #）去掉。
// 单引号值按字面量、双引号值里的常见转义展开——与 Compose env_file 的解析规则一致（见 references/dotnet-env-mapping.md）。
// 每一项带 commentLines：它上方连续的注释行（verify 用它判断「有没有注释块」）；空行会清掉已积累的注释。
// 注释掉的赋值（#AdminSecret=<CHANGE_ME>，格式规范里可选键就这么写）也解析成条目，带 disabled: true——
// 它在清单里是有名有注释的一行，覆盖率按「已列出」算；但前端 env 文件、旧服务器配置里的注释行不算「有这个键」。
// 每一项还带 allCommentLines：整份文件的注释行（各条目共享同一个数组）——段末「用默认值」那几行下面隔着空行，
// 不挨着任何变量，只能从整份文件的注释里认。
export function parseEnvFile(text) {
  const lines = String(text).split(/\r?\n/)
  const entries = []
  const allCommentLines = []
  let pending = []
  const parseValue = raw => {
    let value = raw.trim()
    if (value.startsWith("'")) {
      const end = findClosingQuote(value, "'")
      value = end === -1 ? value.slice(1) : value.slice(1, end).replace(/\\'/g, "'")
    } else if (value.startsWith('"')) {
      const end = findClosingQuote(value, '"')
      value = end === -1 ? value.slice(1) : value.slice(1, end)
        .replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    } else {
      const hash = value.search(/\s#/)
      if (hash !== -1) value = value.slice(0, hash).trim()
    }
    return value
  }
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]
    const line = raw.trim()
    if (line === '') { pending = []; continue }
    const disabled = /^#\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line)
    if (disabled) {
      allCommentLines.push(line)
      entries.push({ name: disabled[1], value: parseValue(disabled[2]), line: i + 1, commentLines: pending, disabled: true, allCommentLines })
      pending = []
      continue
    }
    if (line.startsWith('#')) { pending.push(line); allCommentLines.push(line); continue }
    const eq = line.indexOf('=')
    if (eq <= 0) { pending = []; continue }
    const name = line.slice(0, eq).trim()
    const value = parseValue(line.slice(eq + 1))
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) { pending = []; continue }
    entries.push({ name, value, line: i + 1, commentLines: pending, allCommentLines })
    pending = []
  }
  return entries
}

// 找引号值的闭合引号（跳过 \" 与 \' 转义）
function findClosingQuote(value, q) {
  for (let i = 1; i < value.length; i += 1) {
    if (value[i] === '\\') { i += 1; continue }
    if (value[i] === q) return i
  }
  return -1
}

// ---- 后端配置读取点 ----
// 只认字面量键：configuration["A:B"]、GetSection("A")、GetValue<T>("A")、GetConnectionString("Name")、
// Environment.GetEnvironmentVariable("X")。传变量、拼接字符串的键读不出来——这是正则扫描的固有盲区，
// AI 复核时要顺着 Options 类与框架手册补。
const READ_PATTERNS = [
  // 节 + 索引器：Configuration.GetSection("A")["B"] → A:B（先于单条索引器匹配，这条能把键拼完整）
  { re: /\.GetSection\s*\(\s*"([^"]+)"\s*\)\s*\[\s*"([^"]+)"\s*\]/g, kind: 'section-indexer', join: true },
  // 索引器：接收方是以 Configuration / config / cfg 结尾的标识符（Configuration["A:B"]、_config["A"]、this.Configuration["A"]、
  // builder.Configuration["A"]），大小写不敏感；接收方前面不能紧挨着别的标识符字符（避免把 myconfigX 之类的拼接误认）。
  // 拼接的键（Configuration["A:" + name]）读不出来，是正则扫描的盲区。
  { re: /(?<!\w)(?:[A-Za-z_]\w*\.)*(?:[A-Za-z_]\w*)?(?:configuration|config|cfg)\s*\[\s*"([^"]+)"\s*\]/gi, kind: 'indexer' },
  { re: /\.GetSection\s*\(\s*"([^"]+)"\s*\)/g, kind: 'section' },
  { re: /\.GetValue(?:<[^>]*>)?\s*\(\s*"([^"]+)"/g, kind: 'value' },
  { re: /\.GetConnectionString\s*\(\s*"([^"]+)"\s*\)/g, kind: 'connectionstring' },
  { re: /\bGetEnvironmentVariable\s*\(\s*"([^"]+)"\s*\)/g, kind: 'env' },
]

// 从一段 C# 源码里抽出配置读取点：{ key, kind, line }；同一行同一键只记一次
export function extractReads(csText) {
  const seen = new Set()
  const reads = []
  // 已被「节 + 索引器」完整匹配的 GetSection(…) 段：后面的单条 GetSection 规则跳过这些区间，避免同一表达式报两条
  const covered = []
  for (const { re, kind, join } of READ_PATTERNS) {
    re.lastIndex = 0
    let m
    while ((m = re.exec(csText)) !== null) {
      if (kind === 'section') {
        const start = m.index
        const g = /\.GetSection\s*\(/.exec(m[0])
        const secStart = start + g.index
        if (covered.some(([a, b]) => secStart >= a && secStart < b)) continue
      }
      const line = csText.slice(0, m.index).split('\n').length
      let key
      if (kind === 'connectionstring') key = `ConnectionStrings:${m[1]}`
      else if (join) key = `${m[1]}:${m[2]}`
      else key = m[1]
      if (join) covered.push([m.index, m.index + m[0].length])
      const id = `${line}|${key}|${kind}`
      if (seen.has(id)) continue
      seen.add(id)
      reads.push({ key, kind, line })
    }
  }
  return reads.sort((a, b) => a.line - b.line || a.key.localeCompare(b.key))
}

// 配置管道线索：宿主怎么建配置、有没有显式加环境变量提供程序、有没有清空默认提供程序。
// evidence 记下每一处线索的文件与行号——宿主常常把构建器封装在 Tools/ 的类库里（AdminHostBuilder.BuildAdminWebHost），
// 线索不在 Program.cs；AI 复核时要顺着「入口调了谁 → 谁里面有默认管道」看过去。
// 只认这几种写法：别的构建方式（CreateSlimBuilder / CreateEmptyBuilder / 手工 HostBuilder）线索会是 false，
// 那不是「环境变量不生效」的结论，要去读入口与它调用的构建器
const PIPELINE_SIGNALS = [
  // 三种都自带默认配置管道（appsettings*.json → 环境变量 → 命令行）
  { signal: 'createDefaultBuilder', re: /\b(?:Host\.CreateDefaultBuilder|Host\.CreateApplicationBuilder|WebApplication\.CreateBuilder|WebApplication\.Create)\s*(?:<[^<>()]*>)?\s*\(/g },
  { signal: 'addEnvironmentVariables', re: /\.AddEnvironmentVariables\s*(?:<[^<>()]*>)?\s*\(/g },
  { signal: 'sourcesCleared', re: /\.Sources\.Clear\s*\(\s*\)/g },
]
const PIPELINE_FLAGS = ['createDefaultBuilder', 'addEnvironmentVariables', 'sourcesCleared']
export function detectConfigPipeline(csText) {
  const out = { createDefaultBuilder: false, addEnvironmentVariables: false, sourcesCleared: false, evidence: [] }
  for (const { signal, re } of PIPELINE_SIGNALS) {
    re.lastIndex = 0
    let m
    while ((m = re.exec(csText)) !== null) {
      out[signal] = true
      out.evidence.push({ index: m.index, signal, line: csText.slice(0, m.index).split('\n').length })
    }
  }
  // 按出现位置排（同一行里也是先出现的在前）
  return { ...out, evidence: out.evidence.sort((a, b) => a.index - b.index).map(({ index, ...e }) => e) }
}

// 入口文件（Program.cs 或带 Main 的文件）里调用的宿主构建器：AdminHostBuilder.BuildAdminWebHost<Startup>(args)、
// WebApplication.CreateBuilder(args)。小写开头的接收者（builder.Build()、app.Run()）是上一步的结果，不算
const ENTRY_CALL_RE = /([A-Z][\w.]*)\s*\.\s*(CreateDefaultBuilder|CreateApplicationBuilder|CreateBuilder|CreateSlimBuilder|CreateEmptyBuilder|Create|Build\w*)\s*(?:<[^<>()]*>)?\s*\(/g
export function extractEntryCalls(csText) {
  const out = []
  ENTRY_CALL_RE.lastIndex = 0
  let m
  while ((m = ENTRY_CALL_RE.exec(csText)) !== null) {
    out.push({ call: `${m[1]}.${m[2]}`, line: csText.slice(0, m.index).split('\n').length })
  }
  return out
}

// 绑定到 Options 类的节：Configure<XxxOptions>(Configuration.GetSection("A"))、GetSection("A").Get<T>() 与 .Bind(x)。
// 返回 { key, optionsType, form, callee, line }：form 是写法；能看出类型时 optionsType 给类型；
// Bind 到 lambda（AddXxx(o => Configuration.GetSection("A").Bind(o))）看不出类型，callee 记下被调用的方法名，
// AI 复核时顺着它的定义（Action<XxxOptions>）找 Options 类补叶子键。
// 节名不是字面量而是常量（GetSection(StorageOptions.SectionName)）时 key 为空、sectionExpr 记下那个表达式，
// scanProject 再用 extractSectionConsts 收到的「类名 → 节名」把 key 补上
export function extractOptionBindings(csText) {
  const out = []
  const seen = new Set()
  // 每条模式：[正则, 取 (节, 类型, 形式, 被调用方法, 节名表达式) 的函数]。节与类型哪个在 m[1] 哪个在 m[2] 因写法而异，所以各写各的取法
  const literal = form => (sec, type) => [sec, type, form, '', '']
  const byConst = form => (expr, type) => ['', type, form, '', expr]
  const patterns = [
    // services.Configure<XxxOptions>(…GetSection("A"))：类型在前
    [/\.Configure\s*<\s*([A-Za-z_][\w.]*)\s*>\s*\(\s*[^,()]*?\.GetSection\s*\(\s*"([^"]+)"\s*\)/g, m => literal('Configure<T>')(m[2], m[1])],
    // GetSection("A").Get<XxxOptions>()：节在前
    [/\.GetSection\s*\(\s*"([^"]+)"\s*\)\s*\.\s*Get\s*<\s*([A-Za-z_][\w.]*)\s*>/g, m => literal('Get<T>')(m[1], m[2])],
    // GetSection("A").Get(typeof(XxxOptions))
    [/\.GetSection\s*\(\s*"([^"]+)"\s*\)\s*\.\s*Get\s*\(\s*typeof\s*\(\s*([A-Za-z_][\w.]*)\s*\)/g, m => literal('Get(typeof)')(m[1], m[2])],
    // 节名是常量：Configure<StorageOptions>(config.GetSection(StorageOptions.SectionName)) 与 GetSection(X.SectionName).Get<T>()
    [/\.Configure\s*<\s*([A-Za-z_][\w.]*)\s*>\s*\(\s*[^,()]*?\.GetSection\s*\(\s*([A-Za-z_][\w.]*)\s*\)/g, m => byConst('Configure<T>(常量节名)')(m[2], m[1])],
    [/\.GetSection\s*\(\s*([A-Za-z_][\w.]*)\s*\)\s*\.\s*Get\s*<\s*([A-Za-z_][\w.]*)\s*>/g, m => byConst('Get<T>(常量节名)')(m[1], m[2])],
    // AddXxx(o => Configuration.GetSection("A").Bind(o))：须排在裸 Bind 之前，同一个调用只留信息多的这一条
    [/([A-Za-z_]\w*)\s*(?:<[^<>()]*>)?\s*\(\s*\w+\s*=>\s*[^,()]*?\.GetSection\s*\(\s*"([^"]+)"\s*\)\s*\.\s*Bind\s*\(\s*\w+\s*\)/g, m => [m[2], '', 'Bind(lambda)', m[1], '']],
    // GetSection("A").Bind(x)：只知道节，不知道类型
    [/\.GetSection\s*\(\s*"([^"]+)"\s*\)\s*\.\s*Bind\s*\(\s*\w+\s*\)/g, m => [m[1], '', 'Bind', '', '']],
  ]
  for (const [re, pick] of patterns) {
    re.lastIndex = 0
    let m
    while ((m = re.exec(csText)) !== null) {
      const [sec, optionsType, form, callee, sectionExpr] = pick(m)
      const id = `${sec}|${optionsType}|${form}`
      if (seen.has(id)) continue
      seen.add(id)
      const b = { key: sec, optionsType, form, callee, line: csText.slice(0, m.index).split('\n').length }
      if (sectionExpr) b.sectionExpr = sectionExpr
      out.push(b)
    }
  }
  // 同一处调用同时被「Bind(lambda)」与裸「Bind」两条模式命中时，只留信息多的那一条
  return out
    .filter(b => (b.optionsType || b.key) && !(b.form === 'Bind' && out.some(x => x.form === 'Bind(lambda)' && x.key === b.key && x.line === b.line)))
    .sort((a, b) => a.line - b.line)
}

// Options 类里写着节名常量（public const string SectionName = "Storage";）：返回 [{ type（所属类）, key, line }]
export function extractSectionConsts(csText) {
  const classes = [...csText.matchAll(/\bclass\s+([A-Za-z_]\w*)/g)].map(m => ({ name: m[1], index: m.index }))
  const out = []
  for (const m of csText.matchAll(/\bconst\s+string\s+SectionName\s*=\s*"([^"]+)"/g)) {
    let type = null
    for (const c of classes) if (c.index < m.index) type = c.name
    out.push({ type, key: m[1], line: csText.slice(0, m.index).split('\n').length })
  }
  return out
}

// 带入口的文件：Program.cs，或声明了 Main 的文件
const isEntryFile = (file, text) => path.basename(file) === 'Program.cs' || /\bstatic\s+(?:async\s+)?(?:Task|void|int)\s+Main\s*\(/.test(text)

// 扫一个目录下的 .cs，返回全部读取点、Options 绑定、管道线索（带文件与行号）与入口调用
function scanCs(dir, hostLabel) {
  const reads = []
  const bindings = []
  const pipeline = { createDefaultBuilder: false, addEnvironmentVariables: false, sourcesCleared: false, evidence: [] }
  const entryCalls = []
  const sectionConsts = []
  let fileCount = 0
  walk(dir, file => {
    if (!file.endsWith('.cs')) return
    const abs = path.join(dir, file)
    let text
    try {
      if (fs.statSync(abs).size > MAX_SOURCE_BYTES) return
      text = fs.readFileSync(abs, 'utf8')
    } catch { return }
    fileCount += 1
    for (const r of extractReads(text)) reads.push({ ...r, file, host: hostLabel })
    for (const b of extractOptionBindings(text)) bindings.push({ ...b, file, host: hostLabel })
    for (const c of extractSectionConsts(text)) sectionConsts.push({ ...c, file })
    for (const e of detectConfigPipeline(text).evidence) {
      pipeline[e.signal] = true
      pipeline.evidence.push({ file, line: e.line, signal: e.signal })
    }
    if (isEntryFile(file, text)) for (const c of extractEntryCalls(text)) entryCalls.push({ ...c, file })
  })
  return { reads, bindings, pipeline, entryCalls, sectionConsts, fileCount }
}

// 一个工程目录的 csproj 里引用了哪些工程（ProjectReference 的绝对目录）；不是工程目录或读不到时返回空
export function readProjectReferences(absDir) {
  const refs = []
  let names
  try { names = fs.readdirSync(absDir) } catch { return refs }
  for (const name of names) {
    if (!name.endsWith('.csproj')) continue
    let text
    try { text = fs.readFileSync(path.join(absDir, name), 'utf8') } catch { continue }
    for (const m of text.matchAll(/<ProjectReference\s+[^>]*\bInclude\s*=\s*"([^"]+)"/g)) refs.push(path.dirname(path.resolve(absDir, m[1].replace(/\\/g, '/'))))
  }
  return refs
}

// 把宿主自身与它引用的类库的管道线索并在一起：布尔值取或，evidence 带出处（from）与相对项目根的路径。
// parts：[{ from, base（证据文件的相对前缀）, pipeline }]
export function mergePipeline(parts) {
  const out = { createDefaultBuilder: false, addEnvironmentVariables: false, sourcesCleared: false, evidence: [] }
  for (const { from, base = '', pipeline } of parts) {
    for (const e of pipeline.evidence || []) {
      out[e.signal] = true
      out.evidence.push({ from, file: base ? `${base}/${e.file}` : e.file, line: e.line, signal: e.signal })
    }
  }
  return out
}

// 入口调用与管道证据对账：入口调的 AdminHostBuilder.BuildAdminWebHost，线索在 Tools/…/AdminHostBuilder.cs 里——
// 按类名 = 证据文件的文件名对上；对不上时 builderFile 为 null，交给 AI 去读那个类
function resolveEntryCalls(entryCalls, pipeline) {
  return entryCalls.map(c => {
    const type = c.call.slice(0, c.call.lastIndexOf('.')).split('.').pop()
    const direct = pipeline.evidence.find(e => e.file === c.file && e.line === c.line)
    const viaType = pipeline.evidence.find(e => path.basename(e.file, '.cs') === type)
    const hit = direct || viaType || null
    return { ...c, builderFile: hit ? hit.file : null, signal: hit ? hit.signal : null }
  })
}

// ---- 宿主识别 ----
// 宿主 = 带 appsettings.json 的工程目录（Admin 主工程与每个 Service 微服务的 API 宿主各算一个）。
// .Tests / .Database 工程即使带 appsettings.json 也不托管进程，默认不算宿主（includeTests=false 时跳过）。
export function findHosts(files) {
  const hosts = []
  for (const f of files) {
    if (path.posix.basename(f) !== 'appsettings.json') continue
    const dir = path.posix.dirname(f)
    const stem = path.posix.basename(dir)
    if (/\.(Tests?|Database)$/i.test(stem)) continue
    hosts.push({ dir, project: stem })
  }
  return hosts.sort((a, b) => a.dir.localeCompare(b.dir))
}

// 读一个宿主的全部 appsettings*.json：每个文件摊平成键列表，值只留形态与指纹
export function readHostSettings(hostAbsDir) {
  const settingsFiles = []
  let names
  try { names = fs.readdirSync(hostAbsDir) } catch { return settingsFiles }
  for (const name of names.sort()) {
    if (!/^appsettings(\..+)?\.json$/.test(name)) continue
    let text
    try { text = fs.readFileSync(path.join(hostAbsDir, name), 'utf8') } catch { continue }
    let parsed
    try { parsed = parseJsonc(text, name) } catch (e) {
      settingsFiles.push({ file: name, error: e.message, keys: [] })
      continue
    }
    const isDev = name === 'appsettings.Development.json'
    const keys = flattenKeys(parsed).map(({ key, value, isContainer }) => ({
      key,
      isContainer,
      kind: classifyValue(value, key),
      // 指纹只对非容器给（容器没有稳定的字符串形态）；开发配置的值不入输出
      fp: isContainer || isDev ? undefined : fingerprint(value),
    }))
    settingsFiles.push({ file: name, keys })
  }
  return settingsFiles
}

// ---- 前端扫描 ----
// .env* 只报键名与「是否有值」，绝不报值；import.meta.env.X、vite.config 里经 loadEnv 读出的 env.X、
// process.env.X 记出处。三 种写法各认一种 via，方便 AI 复核时判断「构建时读」还是「配置文件里读」。
// 只认 import.meta.env.X / env.VITE_X / process.env.VITE_X 这类字面量访问；解构（const { VITE_X } = import.meta.env）读不出来。
export function extractEnvUsages(text, fileLabel) {
  const out = []
  const lineOf = idx => text.slice(0, idx).split('\n').length
  const push = (name, idx, via) => out.push({ name, file: fileLabel, line: lineOf(idx), via })
  let m
  const re = /import\.meta\.env\s*(?:\.\s*([A-Z][A-Z0-9_]*)|\[\s*['"]([A-Z][A-Z0-9_]*)['"]\s*\])/g
  while ((m = re.exec(text)) !== null) push(m[1] || m[2], m.index, 'import.meta.env')
  // loadEnv 的结果对象：env.VITE_X —— 排除 import.meta.env.VITE_X（上面已按 import.meta.env 记过）
  const re2 = /(?<![.\w])env\s*(?:\.\s*(VITE_[A-Z0-9_]+)|\[\s*['"](VITE_[A-Z0-9_]+)['"]\s*\])/g
  while ((m = re2.exec(text)) !== null) push(m[1] || m[2], m.index, 'loadEnv')
  const re3 = /process\.env\s*(?:\.\s*(VITE_[A-Z0-9_]+)|\[\s*['"](VITE_[A-Z0-9_]+)['"]\s*\])/g
  while ((m = re3.exec(text)) !== null) push(m[1] || m[2], m.index, 'process.env')
  return out
}

export function scanFrontend(frontendAbsDir, relPrefix) {
  const envFiles = []
  let names
  try { names = fs.readdirSync(frontendAbsDir, { withFileTypes: true }) } catch { return { envFiles, usages: [] } }
  for (const e of names) {
    if (!e.isFile()) continue
    // .env、.env.production、.env.local、.env.production.local、.env.example 都认；.envrc 之类不认
    if (!/^\.env(\.[A-Za-z0-9.-]+)?$/.test(e.name)) continue
    let text
    try { text = fs.readFileSync(path.join(frontendAbsDir, e.name), 'utf8') } catch { continue }
    const parsed = parseEnvFile(text)
    envFiles.push({
      file: e.name,
      isExample: /\.example$/.test(e.name),
      // 只报键名与「有没有值」；非 VITE_ 前缀的键也列（它们不进前端包，列出来是为了让 AI 判断是不是放错了地方）；
      // 注释掉的赋值不算有这个键
      keys: parsed.filter(entry => !entry.disabled).map(entry => ({ name: entry.name, hasValue: entry.value !== '', isVite: /^VITE_/.test(entry.name) })),
    })
  }
  const usages = []
  walk(frontendAbsDir, file => {
    // 只扫源码与 vite.config：脚本、测试、生成文件里的用法不进前端包
    if (!(/\.(ts|tsx|js|mjs|vue)$/.test(file))) return
    if (!/^(vite\.config\.|src\/)/.test(file)) return
    const abs = path.join(frontendAbsDir, file)
    let text
    try {
      if (fs.statSync(abs).size > MAX_SOURCE_BYTES) return
      text = fs.readFileSync(abs, 'utf8')
    } catch { return }
    usages.push(...extractEnvUsages(text, `${relPrefix}/${file}`))
  })
  return { envFiles, usages: dedupeUsages(usages) }
}

function dedupeUsages(usages) {
  const seen = new Set()
  return usages.filter(u => {
    const id = `${u.name}|${u.file}|${u.line}|${u.via}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

// 前端工程 = 带 vite.config.{ts,js,mjs} 的目录（frontend/web、frontend/admin、frontend/minigram 这类）
export function findFrontends(files) {
  const dirs = new Set()
  for (const f of files) {
    const base = path.posix.basename(f)
    if (!/^vite\.config\.(ts|js|mjs|mts)$/.test(base)) continue
    if (f.includes('node_modules/')) continue
    dirs.add(path.posix.dirname(f))
  }
  return [...dirs].sort()
}

// ---- 部署资产与忽略规则 ----
export function scanDeployAssets(files) {
  const compose = files.filter(f => /(^|\/)(docker-)?compose[^/]*\.ya?ml$/.test(f) || /(^|\/)compose\.ya?ml$/.test(f))
  const dockerfiles = files.filter(f => /(^|\/)Dockerfile[^/]*$/.test(f) || /\.Dockerfile$/.test(f))
  const envExamples = files.filter(f => /(^|\/)\.env\.example$/.test(f) || /(^|\/)\.env\.sample$/.test(f))
  const envFiles = files.filter(f => /(^|\/)\.env$/.test(f) || /(^|\/)[\w.-]+\.env$/.test(f))
  const ci = files.filter(f => /(^|\/)(Jenkinsfile[^/]*|\.gitlab-ci\.yml|azure-pipelines\.yml)$/.test(f) || /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(f))
  const deployDirs = [...new Set(files.filter(f => /(^|\/)deploy\//.test(f)).map(f => {
    const i = f.lastIndexOf('deploy/')
    return f.slice(0, i + 'deploy'.length)
  }))].sort()
  // 各类都排序输出，结果与遍历顺序无关
  const sorted = list => [...list].sort()
  return { compose: sorted(compose), dockerfiles: sorted(dockerfiles), envExamples: sorted(envExamples), envFiles: sorted(envFiles), ci: sorted(ci), deployDirs }
}

// 读 compose 文件里的线索：有没有 env_file、各服务用了哪些 ${VAR}、ASPNETCORE_ENVIRONMENT / TZ 写在哪，
// 以及 environment 段里「应用键: ${VAR}」这种整值映射（JwtOptions__public_key: ${JWT_PUBLIC_KEY}）——
// 旧服务器的 .env 是 compose 风格时，变量名与应用键名不是同一个名字，diff 靠这张映射把它们对上。
// environment 段的两种写法都认：映射式（KEY: ${VAR}，键可带引号）与列表式（- KEY=${VAR}）
export function scanCompose(text) {
  const variables = new Set()
  const re = /\$\{?([A-Za-z_][A-Za-z0-9_]*)(?::?[-?])?[^}]*\}?/g
  let m
  while ((m = re.exec(text)) !== null) variables.add(m[1])
  const envFile = /^\s*env_file\s*:/m.test(text)
  const services = []
  const svcRe = /^  ([A-Za-z0-9_.-]+):\s*$/gm
  while ((m = svcRe.exec(text)) !== null) services.push(m[1])
  const envMappings = []
  const seenMap = new Set()
  const addMap = (envName, variable) => { const id = `${envName}|${variable}`; if (!seenMap.has(id)) { seenMap.add(id); envMappings.push({ envName, variable }) } }
  const mapRe = /^\s+["']?([A-Za-z_][A-Za-z0-9_]*)["']?\s*:\s*["']?\$\{([A-Za-z_][A-Za-z0-9_]*)(?::?[-?][^}]*)?\}["']?\s*(?:#.*)?$/gm
  while ((m = mapRe.exec(text)) !== null) addMap(m[1], m[2])
  const listRe = /^\s*-\s*["']?([A-Za-z_][A-Za-z0-9_]*)["']?\s*=\s*["']?\$\{([A-Za-z_][A-Za-z0-9_]*)(?::?[-?][^}]*)?\}["']?\s*(?:#.*)?$/gm
  while ((m = listRe.exec(text)) !== null) addMap(m[1], m[2])
  return { envFile, variables: [...variables].sort(), services, envMappings, aspNetCoreEnvironment: /ASPNETCORE_ENVIRONMENT/.test(text), tz: /^\s*TZ\s*:/m.test(text) || /\bTZ=/.test(text) }
}

// 各 compose 文件里「compose 变量 → 应用键」的并集：{ jwt_public_key: 'JwtOptions:public_key' }（键为小写变量名）。
// postgres 容器自己的 POSTGRES_PASSWORD: ${POSTGRES_PASSWORD} 变量名与键名相同，不算别名
export function composeAliasMap(scan) {
  const map = {}
  for (const c of (scan.deploy && scan.deploy.compose) || []) {
    for (const m of c.envMappings || []) {
      const key = envNameToKey(m.envName)
      if (key.toLowerCase() !== m.variable.toLowerCase()) map[m.variable.toLowerCase()] = key
    }
  }
  return map
}

// ---- 忽略规则（.gitignore 匹配的简化实现）----
// 只用来回答「某个路径会不会被忽略」。支持：注释、! 取反（后出现的规则覆盖先出现的）、末尾 / 的目录规则、
// 开头 / 的锚定、* ? ** 通配（* 不跨 /）；字符组、转义等少见写法不认——判不准时宁可报「没盖住」，让人去补规则。
function gitignoreRule(rawLine) {
  let p = rawLine.replace(/\s+$/, '')
  if (!p || p.startsWith('#')) return null
  let negated = false
  if (p.startsWith('!')) { negated = true; p = p.slice(1) }
  if (!p) return null
  let dirOnly = false
  if (p.endsWith('/')) { dirOnly = true; p = p.slice(0, -1) }
  let anchored = false
  if (p.startsWith('/')) { anchored = true; p = p.slice(1) }
  if (p.includes('/')) anchored = true
  let re = ''
  for (let i = 0; i < p.length; i += 1) {
    const c = p[i]
    if (c === '*') {
      if (p[i + 1] === '*') {
        if (p[i + 2] === '/') { re += '(?:.*/)?'; i += 2 } else { re += '.*'; i += 1 }
      } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else re += /[.+^${}()|[\]\\]/.test(c) ? `\\${c}` : c
  }
  const prefix = anchored ? '^' : '(?:^|/)'
  const suffix = dirOnly ? '(?:/.*)?$' : '$'
  return { negated, regex: new RegExp(prefix + re + suffix) }
}

function readGitignoreRules(files, projectRootAbs) {
  const owners = files.filter(f => path.posix.basename(f) === '.gitignore')
    .map(f => ({ base: path.posix.dirname(f) === '.' ? '' : path.posix.dirname(f), file: f }))
    .sort((a, b) => a.base.split('/').length - b.base.split('/').length || a.base.localeCompare(b.base))
  const rules = []
  for (const { base, file } of owners) {
    let text = ''
    try { text = fs.readFileSync(path.join(projectRootAbs, file), 'utf8') } catch { continue }
    for (const line of text.split(/\r?\n/)) {
      const rule = gitignoreRule(line)
      if (rule) rules.push({ base, ...rule })
    }
  }
  return rules
}

// 相对项目根的路径是否被忽略：完整路径与各级父目录都拿去匹配（规则命中目录时整棵目录被忽略），
// 按规则顺序求值，最后一条命中的规则是取反的就不算忽略
function ignoredByRules(rules, relPath) {
  let ignored = false
  for (const r of rules) {
    if (r.base && !relPath.startsWith(`${r.base}/`)) continue
    const p = r.base ? relPath.slice(r.base.length + 1) : relPath
    const parts = p.split('/')
    let hit = false
    for (let i = 1; i <= parts.length && !hit; i += 1) hit = r.regex.test(parts.slice(0, i).join('/'))
    if (hit) ignored = !r.negated
  }
  return ignored
}

// 忽略规则现状：.env 在部署位置是否被盖住、.env.example 是否被误盖住、入库的环境配置是否被盖住。
// 目标路径：有部署目录（deploy/）时看每个 deploy 目录下的 .env，没有时看项目根的 .env；
// 实际存在的 .env / .env.example / appsettings.*.json 也一并算在内。全部被盖住才算 true。
export function scanIgnoreRules(files, projectRootAbs) {
  const gitignores = files.filter(f => path.posix.basename(f) === '.gitignore')
  const rules = readGitignoreRules(files, projectRootAbs)
  const assets = scanDeployAssets(files)
  const targets = (base, existing) => [...new Set([...assets.deployDirs.map(d => `${d}/${base}`), ...existing])]
  const envTargets = targets('.env', assets.envFiles)
  if (!envTargets.length) envTargets.push('.env')
  const exampleTargets = targets('.env.example', assets.envExamples)
  if (!exampleTargets.length) exampleTargets.push('.env.example')
  const devTargets = files.filter(f => path.posix.basename(f) === 'appsettings.Development.json')
  const prodTargets = files.filter(f => path.posix.basename(f) === 'appsettings.Production.json')
  const ignoredAll = list => list.every(t => ignoredByRules(rules, t))
  const patterns = {
    env: ignoredAll(envTargets),
    envExample: ignoredAll(exampleTargets),
    appsettingsDevelopment: ignoredAll(devTargets.length ? devTargets : ['appsettings.Development.json']),
    appsettingsProduction: ignoredAll(prodTargets.length ? prodTargets : ['appsettings.Production.json']),
  }
  return { hasGit: fs.existsSync(path.join(projectRootAbs, '.git')), hasSvn: fs.existsSync(path.join(projectRootAbs, '.svn')), gitignoreCount: gitignores.length, patterns }
}

// ---- scan：只读扫描 ----
export function scanProject(projectRoot) {
  const root = path.resolve(projectRoot)
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`项目根不存在或不是目录：${root}`)
  const files = listFiles(root)
  const hosts = findHosts(files).map(h => ({
    ...h,
    settings: readHostSettings(path.join(root, h.dir)),
    backend: scanCs(path.join(root, h.dir), h.project),
  }))
  // 宿主目录之外的后端代码（Tools/ 下的 Common、Cache 工程）也扫：宿主工程引用它们，读取点同样生效
  const hostDirs = new Set(hosts.map(h => h.dir))
  const extraProjects = [...new Set(files
    .filter(f => f.endsWith('.csproj') && !/\/(bin|obj)\//.test(f))
    .map(f => path.posix.dirname(f))
    .filter(d => !hostDirs.has(d) && !/\.(Tests?|Database)$/i.test(path.posix.basename(d))))].sort()
  const libraries = extraProjects.map(d => {
    const project = path.posix.basename(d)
    return { dir: d, project, backend: scanCs(path.join(root, d), project) }
  })
  // 宿主的配置管道可能封装在它引用的类库里（Admin 模板与不少项目都是 Tools/<X>.Common 里的 AdminHostBuilder）：
  // 顺着 csproj 的 ProjectReference（含多级）把这些类库的线索并进来，再把入口调用与线索对账。
  // 这时类库的 pipeline 还是相对类库目录的原始线索，并入时由 base 补上目录前缀
  const libByAbs = new Map(libraries.map(l => [path.resolve(root, l.dir), l]))
  for (const h of hosts) {
    const start = path.resolve(root, h.dir)
    const visited = new Set([start])
    const queue = [start]
    const parts = [{ from: 'host', base: h.dir, pipeline: h.backend.pipeline }]
    h.backend.referencedProjects = []
    while (queue.length) {
      for (const ref of readProjectReferences(queue.shift())) {
        const lib = libByAbs.get(ref)
        if (!lib || visited.has(ref)) continue
        visited.add(ref)
        queue.push(ref)
        h.backend.referencedProjects.push(lib.dir)
        parts.push({ from: `library:${lib.project}`, base: lib.dir, pipeline: lib.backend.pipeline })
      }
    }
    const pipeline = mergePipeline(parts)
    h.backend.pipeline = pipeline
    h.backend.entry = resolveEntryCalls(h.backend.entryCalls.map(c => ({ ...c, file: `${h.dir}/${c.file}` })), pipeline)
    delete h.backend.entryCalls
  }
  // 输出里管道证据的 file 一律相对项目根（类库自己的线索也加上类库目录前缀）
  for (const l of libraries) l.backend.pipeline = mergePipeline([{ from: 'library', base: l.dir, pipeline: l.backend.pipeline }])
  // 节名写成常量的绑定（GetSection(StorageOptions.SectionName)）：用各工程里收集到的「Options 类 → 节名」把 key 补上；
  // 补不上的留着 key 为空、带 sectionExpr，交给 AI 去找那个常量
  const constSections = new Map()
  for (const backend of [...hosts.map(h => h.backend), ...libraries.map(l => l.backend)]) {
    for (const c of backend.sectionConsts) if (c.type && c.key && !constSections.has(c.type)) constSections.set(c.type, c.key)
    delete backend.sectionConsts
    for (const b of backend.bindings) {
      if (b.key || !b.sectionExpr) continue
      const key = constSections.get(b.sectionExpr.split('.')[0])
      if (!key) continue
      b.key = key
      b.keySource = 'SectionName 常量'
    }
  }
  const frontendDirs = findFrontends(files)
  const frontends = frontendDirs.map(d => ({ dir: d, ...scanFrontend(path.join(root, d), d) }))
  const deploy = scanDeployAssets(files)
  const compose = deploy.compose.map(f => {
    let text = ''
    try { text = fs.readFileSync(path.join(root, f), 'utf8') } catch { text = '' }
    return { file: f, ...scanCompose(text) }
  })
  const ignore = scanIgnoreRules(files, root)
  return { version: VERSION, projectRoot: toPosix(root), hosts, libraries, frontends, deploy: { ...deploy, compose }, ignore }
}

// ---- verify：校验 .env.example ----
// 需要覆盖的键有三类：
//   ① 模板（入库的 appsettings*.json，不含 Development）里值为占位 / 空的叶子键——不覆盖就用不了；
//   ② 代码用索引器 / GetValue 读到的叶子键——读出来是 null 多半直接崩；
//   ③ 代码用 GetEnvironmentVariable 读的进程环境变量——模板里没有它，运维只能从 .env.example 得知要配。
// 节级读取（GetSection("A") / Configure<T>(GetSection("A"))）不单独算：它下面的叶子要么在 ① 里，
// 要么有默认值；只是把它列进 scan 输出给 AI 顺着 Options 类补叶子键。
// GetConnectionString("X") 读的是 ConnectionStrings:X 节，模板没有这个节，按「代码有、模板没有」记进 scan 输出，
// 不算漏项（多半是从别的项目抄来的死代码，由 AI 复核时判断）。
// 「已覆盖」= .env.example 里有同名变量；「已说明」= 某个变量的注释里用「默认值」字样提到了这个键
//（形如「Cors__AllowedOrigins__0：未设置时用 appsettings.json 的默认值」），表示明确选择不覆盖。两者都没有才算漏。
export function coverageErrors(scan, envEntries) {
  const byKey = new Set(envEntries.map(e => envNameToKey(e.name).toLowerCase()))
  const required = new Map()
  const add = (key, why) => { if (!required.has(key.toLowerCase())) required.set(key.toLowerCase(), { key, why }) }
  for (const h of scan.hosts) {
    for (const s of h.settings) {
      // 开发配置不入库，也不进部署 .env：它的键不要求覆盖（缺的键由入库的 appsettings.json 行负责）
      if (s.file === 'appsettings.Development.json') continue
      for (const k of s.keys) {
        if (k.isContainer) continue
        if (k.kind === 'placeholder' || k.kind === 'empty') add(k.key, `appsettings 里是${k.kind === 'placeholder' ? '占位串' : '空值'}`)
      }
    }
    for (const r of h.backend.reads) {
      // indexer / section-indexer / value 读到的都是叶子键
      if (r.kind === 'indexer' || r.kind === 'section-indexer' || r.kind === 'value') add(r.key, `代码直接读取（${r.file}:${r.line}）`)
      if (r.kind === 'env') add(r.key, `代码读取进程环境变量（${r.file}:${r.line}）`)
    }
  }
  for (const lib of scan.libraries) {
    for (const r of lib.backend.reads) {
      if (r.kind === 'indexer' || r.kind === 'section-indexer' || r.kind === 'value') add(r.key, `代码直接读取（${r.file}:${r.line}）`)
      if (r.kind === 'env') add(r.key, `代码读取进程环境变量（${r.file}:${r.line}）`)
    }
  }
  const noted = notedDefaultKeys(envEntries)
  const errors = []
  for (const { key, why } of [...required.values()].sort((a, b) => a.key.localeCompare(b.key))) {
    if (byKey.has(key.toLowerCase()) || noted.has(key.toLowerCase())) continue
    errors.push({ key, reason: 'missing', why })
  }
  return errors
}

// 注释块里「用默认值」的键：一行注释里出现「默认值」三个字，行内所有「像配置键」的词都算已说明。
// 按整行认、不区分键在「默认值」之前还是之后——「X、Y 用默认值」与「用默认值的有：X、Y」两种写法都常见，
// 漏认的代价（verify 误报漏项、diff 把键报成废弃）比误认大。所以写这类注释时一行只列键、不要夹否定句。
// 只认「像配置键」的词：带 : / __ 分隔符的，或首字母大写的单个词（.NET 配置键习惯首字母大写）——
// 这样「用 appsettings.json 的默认值」里的 appsettings、json 不会被当成键。
export function notedDefaultKeys(envEntries) {
  const noted = new Set()
  const keyRe = /[A-Z]\w*(?::\w+|__\w+)*|[a-z_]\w*(?::\w+|__\w+)+/g
  // 同一份文件的各条目共享 allCommentLines：按文件去重后扫整份文件的注释（没有时退回只扫条目自己的注释块）
  const perFile = new Map()
  for (const e of envEntries) {
    const lines = e.allCommentLines || e.commentLines
    perFile.set(lines, lines)
  }
  for (const lines of perFile.values()) {
    for (const line of lines) {
      if (!line.includes('默认值')) continue
      keyRe.lastIndex = 0
      let m
      while ((m = keyRe.exec(line)) !== null) noted.add(envNameToKey(m[0]).toLowerCase())
    }
  }
  return noted
}

// 注释块里是否标注了必填 / 可选：出现「必填」或「可选」任一
const hasRequiredMark = e => /必填|可选/.test(e.commentLines.join('\n'))

// 注释块标的是必填还是可选：优先认格式规范的「必填 / 可选：必填 | 可选」，否则按块里出现的是哪一个词判。
// 返回 'required' | 'optional' | 'unknown'（verify 用它判断注释掉的赋值是不是必填键）
export function requiredMark(commentLines) {
  const text = (commentLines || []).join('\n')
  const explicit = /必填\s*\/\s*可选\s*[:：]\s*(必填|可选)/.exec(text)
  if (explicit) return explicit[1] === '必填' ? 'required' : 'optional'
  const req = /必填/.test(text)
  const opt = /可选/.test(text)
  if (req && !opt) return 'required'
  if (opt && !req) return 'optional'
  return 'unknown'
}

// 占位符形态：<CHANGE_ME> / <DB_PASSWORD> / <JWT_PRIVATE_KEY> / changeme / CHANGE_ME
const PLACEHOLDER_VALUE_RE = /^<[^<>]+>$|^(change_?me|changeme)$/i

// 校验 .env.example：返回问题清单（空数组 = 通过）
export function verifyEnvExample(scan, envEntries, envFileLabel = '.env.example') {
  const errors = []
  const seen = new Set()
  // 模板里是占位串的键：部署时必须给真实值，不能写成注释掉的赋值
  const placeholderKeys = new Set()
  for (const h of scan.hosts) {
    for (const s of h.settings) {
      if (s.file === 'appsettings.Development.json') continue
      for (const k of s.keys) if (!k.isContainer && k.kind === 'placeholder') placeholderKeys.add(k.key.toLowerCase())
    }
  }
  for (const e of envEntries) {
    // 1. 没混入前端构建变量
    if (/^VITE_/.test(e.name)) errors.push({ file: labelOf(e, envFileLabel), line: e.line, name: e.name, rule: 'vite-in-backend' })
    // 2. 没有疑似真实密钥：敏感键的值既不是占位符、也不是明确的非敏感示例
    if (isSecretKey(envNameToKey(e.name)) && e.value !== '' && !PLACEHOLDER_VALUE_RE.test(e.value)) {
      // 连接串允许写形如 Host=<DB_HOST>;Port=5432;... 的结构占位：只要 Password= 后面是 <...> 就不算真实
      const pw = /(?:password|pwd)\s*=\s*([^;\s]*)/i.exec(e.value)
      // Redis 这类连接串不带凭据时（redis:6379）不是密钥；带口令的写法（password=… 或 redis://:口令@主机）照样查
      const bareConnection = /connection$/i.test(envNameToKey(e.name)) && !/@/.test(e.value) && !/password|pwd/i.test(e.value)
      if (!(pw && /^<[^>]*>$/.test(pw[1])) && !/^Host=</.test(e.value) && !bareConnection) {
        errors.push({ file: labelOf(e, envFileLabel), line: e.line, name: e.name, rule: 'possible-secret' })
      }
    }
    // 3. 每个变量上方有注释块，且注明必填 / 可选
    if (e.commentLines.length === 0) errors.push({ file: labelOf(e, envFileLabel), line: e.line, name: e.name, rule: 'no-comment' })
    else if (!hasRequiredMark(e)) errors.push({ file: labelOf(e, envFileLabel), line: e.line, name: e.name, rule: 'no-required-mark' })
    // 3.1 必填键（模板里是占位串，或注释标了「必填」）不能写成注释掉的赋值——复制成 .env 后它就是没设置；
    //     可选键写成注释掉的赋值是格式规范允许的（如 #AdminSecret=<CHANGE_ME>），不报
    if (e.disabled && (requiredMark(e.commentLines) === 'required' || placeholderKeys.has(envNameToKey(e.name).toLowerCase()))) {
      errors.push({ file: labelOf(e, envFileLabel), line: e.line, name: e.name, rule: 'required-commented-out' })
    }
    // 4. 同一份文件里变量名不重复（多宿主各一份清单时，不同文件里的同名变量是正常的，不算重复）
    const fid = `${labelOf(e, envFileLabel)}|${e.name}`
    if (seen.has(fid)) errors.push({ file: labelOf(e, envFileLabel), line: e.line, name: e.name, rule: 'duplicate' })
    seen.add(fid)
  }
  // 5. 覆盖率：代码读到的键、模板里值为占位 / 空的叶子键，要么有对应变量，要么注释里注明用默认值（对全部清单的并集判）
  for (const c of coverageErrors(scan, envEntries)) errors.push({ file: envFileLabel, name: c.key, rule: `coverage-${c.reason}`, why: c.why })
  // 6. 入库的 appsettings*.json 里不能有真实密钥（Development 文件不入库，不查）
  for (const h of scan.hosts) {
    for (const s of h.settings) {
      if (s.file === 'appsettings.Development.json') continue
      for (const k of s.keys) if (k.kind === 'real') errors.push({ file: `${h.dir}/${s.file}`, name: k.key, rule: 'real-secret-in-repo' })
    }
  }
  return dedupeErrors(errors)
}

// 条目所属的文件：多文件时每条带自己的 file；单文件（纯函数直接调用，条目不带 file）用传入的标签
function labelOf(e, fallback) { return e.file || fallback || '' }

function dedupeErrors(errors) {
  const seen = new Set()
  return errors.filter(e => {
    const id = `${e.file}|${e.line ?? ''}|${e.name}|${e.rule}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

// ---- diff：旧配置对比 ----
// 旧配置可以是 appsettings*.json（JSONC）或 .env。归一成「配置键 → { kind, fp, value }」再比。
// 迁移建议的判定：
//   keep     旧服务器有值、属于「换了值存量数据就解不开 / 令牌全失效」的键 → 必须原样迁移
//   carry    旧服务器有值、非敏感或可重新生成 → 建议沿用，避免行为变化
//   new      旧配置里没有的新键 → 首次填写
//   removed  旧配置有、新清单没有 → 确认是否已废弃，不要盲目迁移
export const KEEP_KEYS_RE = /CryptoOptions:(sm4_key|sm3_pepper)$|JwtOptions:(public_key|private_key)$/i
export const CARRY_SENSITIVE_RE = /ConnectionString$|RedisExtension:Connection$|AdminSecret$|Storage:(Local:RootPath|Ftp:Password|EnterpriseRoot)$|Signing:PrivateKey$/i

// 读旧配置文件：返回 { format: 'json' | 'env', entries: [{ key, kind, fp, hasValue }] }
export function readOldConfig(filePath) {
  const abs = path.resolve(filePath)
  const text = fs.readFileSync(abs, 'utf8')
  const base = path.basename(abs).toLowerCase()
  if (/\.json$/.test(base)) {
    const parsed = parseJsonc(text, path.basename(abs))
    const entries = flattenKeys(parsed).filter(k => !k.isContainer).map(({ key, value }) => ({
      key, kind: classifyValue(value, key), fp: fingerprint(value), hasValue: !(value === null || value === undefined || value === ''),
    }))
    return { format: 'json', entries }
  }
  // 旧配置里注释掉的赋值不算有这个键
  const entries = parseEnvFile(text).filter(e => !e.disabled).map(e => ({ key: envNameToKey(e.name), envName: e.name, kind: classifyValue(e.value, envNameToKey(e.name)), fp: fingerprint(e.value), hasValue: e.value !== '' }))
  return { format: 'env', entries }
}

// 逐键对比：返回差异行（值不回显，只比形态与指纹）。
// status：present（新清单里有对应项或已注明用默认值）/ new（新清单有、旧配置没有）/ removed（旧配置有、新清单没有）
// advice：keep（必须原样迁移）/ carry（建议沿用）/ review（按需填写）/ drop（确认已废弃，不要盲目迁移）
// 「新清单里有」包含两种：.env.example 里有同名变量（注释掉的赋值也算列出，行上带 commentedOut），
// 或注释里写明了用 appsettings.json 的默认值——后者对运维来说是「不用填」，不能报成 removed 让人以为键废弃了。
// 必须沿用的键只以注释形式存在时不算真配上：missingKeep 照样为 true。
// aliases：compose 的「应用键: ${VAR}」映射（见 composeAliasMap）。旧配置是 compose 风格的 .env 时，
// 同一项在旧配置里叫 JWT_PRIVATE_KEY、在新清单里叫 JwtOptions__private_key——不对上就会报成「一删一增」，
// 必须沿用的漏项也从拦下来。对上的行带 aliasOf，按应用键判 inNew 与 advice
export function diffConfig(old, envEntries, aliases = {}) {
  const rows = []
  // 新清单里的条目：同名重复时活动行优先；注释掉的条目单记下来，必填键只写在注释里不算「有」
  const currentEntries = new Map()
  for (const e of envEntries) {
    const k = envNameToKey(e.name).toLowerCase()
    const prev = currentEntries.get(k)
    if (!prev || (prev.disabled && !e.disabled)) currentEntries.set(k, e)
  }
  const current = new Set(currentEntries.keys())
  for (const k of notedDefaultKeys(envEntries)) current.add(k)
  const oldByKey = new Map(old.entries.map(e => [e.key.toLowerCase(), e]))
  const has = key => current.has(key.toLowerCase())
  for (const e of oldByKey.values()) {
    const aliasOf = aliases[e.key.toLowerCase()] || ''
    const effective = aliasOf || e.key
    const matched = currentEntries.get(effective.toLowerCase()) || currentEntries.get(e.key.toLowerCase()) || null
    const inNew = has(effective) || has(e.key)
    const commentedOut = matched && matched.disabled ? true : undefined
    const mustKeep = KEEP_KEYS_RE.test(effective)
    const sensitive = CARRY_SENSITIVE_RE.test(effective)
    // 必须沿用的键即使在新清单里缺了，建议仍是 keep（不是「确认废弃」），由 missingKeep 标出漏项
    const advice = mustKeep ? 'keep' : !inNew ? 'drop' : sensitive ? 'carry' : 'review'
    const row = {
      key: e.key,
      status: inNew ? 'present' : 'removed',
      advice,
      oldKind: e.kind,
      oldHasValue: e.hasValue,
      oldFp: e.hasValue ? e.fp : undefined,
      // 必须沿用的键在新清单里没有对应项（或只写成注释掉的赋值）：这是会出事故的漏项，单独标出来
      missingKeep: mustKeep && (!inNew || !!commentedOut),
    }
    if (aliasOf) row.aliasOf = aliasOf
    if (commentedOut) row.commentedOut = true
    rows.push(row)
  }
  // 旧配置里以 compose 变量名出现过的应用键，新清单里按应用键名再列一次也不算「新键」
  const aliasedTargets = new Set(rows.filter(r => r.aliasOf).map(r => r.aliasOf.toLowerCase()))
  for (const e of envEntries) {
    const key = envNameToKey(e.name)
    const lower = key.toLowerCase()
    if (oldByKey.has(lower) || aliasedTargets.has(lower)) continue
    const commentedOut = e.disabled || undefined
    // 反过来也一样：旧配置是 appsettings、新清单改成 compose 风格时，清单里的 compose 变量（JWT_PUBLIC_KEY）
    // 对应的应用键在旧配置里有（JwtOptions:public_key）——按应用键判，不算新键
    const target = aliases[lower]
    if (target && oldByKey.has(target.toLowerCase())) {
      const mustKeep = KEEP_KEYS_RE.test(target)
      const sensitive = CARRY_SENSITIVE_RE.test(target)
      rows.push({ key, envName: e.name, status: 'present', advice: mustKeep ? 'keep' : sensitive ? 'carry' : 'review', aliasOf: target, oldHasValue: false, commentedOut })
      continue
    }
    // 清单里注释掉的可选项也在「新清单有」之列，标出来免得被当成必填的新键
    rows.push({ key, envName: e.name, status: 'new', advice: 'review', oldHasValue: false, commentedOut })
  }
  return rows.sort((a, b) => a.key.localeCompare(b.key))
}

// ---- CLI ----
function usage(exitCode = 2) {
  console.error(`用法：
  node scan-config-usage.mjs scan   <项目根>
  node scan-config-usage.mjs verify <项目根> [--env <相对路径>]…
  node scan-config-usage.mjs diff   <项目根> --old <旧配置文件> [--env <相对路径>]…

scan   只读扫描配置来源，输出 JSON（值不回显，只给形态与指纹）。
verify 校验 .env.example：覆盖率、未混入 VITE_*、无疑似真实密钥、每个变量有注释块、必填键未写成注释掉的赋值、入库配置无真实密钥。
diff   旧配置与当前清单逐键对比（只比形态与指纹）。

退出码：0 成功；1 verify 发现问题 / diff 发现必须沿用的键在新清单里缺失；2 用法错误或目录不存在。`)
  process.exit(exitCode)
}

function parseArgs(argv) {
  const [command, ...rest] = argv
  if (!['scan', 'verify', 'diff'].includes(command)) usage()
  const opts = { command, projectRoot: '', envFiles: [], oldFile: '' }
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]
    const readValue = flag => {
      const v = rest[i + 1]
      if (v === undefined || v.startsWith('--')) throw new Error(`${flag} 后面要跟一个值`)
      i += 1
      return v
    }
    if (arg === '--env') opts.envFiles.push(readValue(arg))
    else if (arg === '--old') opts.oldFile = readValue(arg)
    else if (arg.startsWith('--')) throw new Error(`无法识别的选项「${arg}」`)
    else if (!opts.projectRoot) opts.projectRoot = arg
    else throw new Error(`无法识别的参数「${arg}」`)
  }
  if (!opts.projectRoot) throw new Error('缺少项目根')
  if (command === 'diff' && !opts.oldFile) throw new Error('diff 需要 --old <旧配置文件>')
  // verify / diff 不带 --env 时默认读 deploy/.env.example（diff 漏补这个默认值时清单为空、所有旧键都会报成 removed）
  if ((command === 'verify' || command === 'diff') && opts.envFiles.length === 0) opts.envFiles.push('deploy/.env.example')
  return opts
}

// 读 .env.example 文件们：相对路径按项目根解析；找不到的记为 missing
function loadEnvFiles(root, envFiles) {
  return envFiles.map(rel => {
    const abs = path.resolve(root, rel)
    if (!fs.existsSync(abs)) return { file: rel, missing: true, entries: [] }
    return { file: rel, missing: false, entries: parseEnvFile(fs.readFileSync(abs, 'utf8')) }
  })
}

function main() {
  let opts
  try {
    opts = parseArgs(process.argv.slice(2))
  } catch (e) {
    console.error(e.message)
    usage()
  }
  let scan
  try {
    scan = scanProject(opts.projectRoot)
  } catch (e) {
    console.error(e.message)
    process.exit(2)
  }
  if (opts.command === 'scan') {
    console.log(JSON.stringify(scan, null, 2))
    return
  }
  const envs = loadEnvFiles(opts.projectRoot, opts.envFiles)
  if (envs.some(e => e.missing)) {
    for (const e of envs.filter(x => x.missing)) console.error(`找不到文件：${e.file}（相对项目根）`)
    process.exit(2)
  }
  const label = envs.length === 1 ? envs[0].file : envs.map(e => e.file).join(' + ')
  if (opts.command === 'verify') {
    const all = envs.flatMap(e => e.entries.map(x => ({ ...x, file: e.file })))
    const errors = verifyEnvExample(scan, all, label)
    const out = { version: VERSION, ok: errors.length === 0, envFiles: envs.map(e => e.file), errors }
    console.log(JSON.stringify(out, null, 2))
    if (errors.length) process.exit(1)
    return
  }
  if (opts.command === 'diff') {
    let old
    try { old = readOldConfig(opts.oldFile) }
    catch (e) { console.error(`读取旧配置失败：${e.message}`); process.exit(2) }
    const all = envs.flatMap(e => e.entries)
    const aliases = composeAliasMap(scan)
    const rows = diffConfig(old, all, aliases)
    // 只有「必须沿用的键在新清单里没有对应项」才判失败（换值会让存量密文解不开、令牌全部失效）；
    // 旧配置里有而新清单没有的其它键只是提示（多半是已废弃的键），列出来让人确认，不算失败
    const problems = rows.filter(r => r.missingKeep)
    const out = { version: VERSION, ok: problems.length === 0, oldFile: opts.oldFile, oldFormat: old.format, composeAliases: Object.keys(aliases).length, rows }
    console.log(JSON.stringify(out, null, 2))
    if (problems.length) process.exit(1)
    return
  }
}

const isDirectRun = (() => {
  try {
    const entry = process.argv[1]
    if (!entry) return false
    const same = a => (process.platform === 'win32' ? a.toLowerCase() : a)
    const self = fileURLToPath(import.meta.url)
    const canonical = p => { try { return fs.realpathSync.native(p) } catch { return path.resolve(p) } }
    return same(canonical(entry)) === same(canonical(self))
  } catch { return false }
})()

if (isDirectRun) main()

export {
  main, loadEnvFiles,
}
