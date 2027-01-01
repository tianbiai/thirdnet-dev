// ============================================================================
// sec-nuclei.mjs — tool-sec-test 的 nuclei 半边：一次性子进程的命令构造、到点判定、解析与结果脱敏
// ============================================================================
// nuclei 与 ZAP 不同：不起容器、不经 REST，就在宿主机上 capture('nuclei', …) 跑一轮。判定与解析口径的
// 单一出处是 references/scanners.md（设计 §6.5 与 §4「扫描器事实」），本文件只是执行：
//   命令构造   NUCLEI_EXCLUDE_TAGS / nucleiArgs——参数名按 nuclei 3.11.1 的 help（限速 -rl 不是 -r、关原文
//              的长名是 -omit-raw；没有 -ir / -headers-file / -sf / -json 这些不存在的参数）；-etags 排除
//              侵入性标签（铁律 3）；令牌只以 -header <头文件路径> 进命令行，值不进 argv；只打 -u 这一个
//              地址，不做子域发现；不加 -ud（模板目录由 detect 把关，判 no-templates 就不跑——目录为空时
//              nuclei 会自己联网装模板，约 280 秒）
//   到点判定   parseNucleiStats / MAX_TIME_REACHED——3.11.1 真机（Task 7）：-stats -si 60 的统计 JSON 行在
//              **stderr 侧**、数字键是字符串形态（"requests":"8"），扫描结束再出一行终值；统计行不足 60 秒
//              就没有周期行、只有终值行。取最后一条带数字 requests 的行；percent 不到 100 → 未完成。
//              `-mt` 到点**不会**自动终止（两轮实测跑满全程、无到点提示原文）——真正的到点是 capture 上限
//              （分钟 + 2，reason「超时：N 分钟仍未退出」）；MAX_TIME_REACHED 只在未来版本恢复到点提示时兜底
//   版本号     parseNucleiVersion——只从这一轮进程输出里取 nuclei 的版本号（report 的「扫描器与版本」行用），
//              不另起一次 `nuclei -version`：启动横幅原文实测是 [INF] Nuclei Engine Version: v3.11.1（stderr 侧）；
//              正则大小写不敏感、v 可有可无、只要 X.Y.Z；stderr 先找、stdout 兜底，统计 JSON 行
//              不参与，找不到记 null。真机两轮（r1b / r1）都取到 3.11.1。
//   编排       runNuclei——capture 的超时上限比 -mt 多 2 分钟（给 nuclei 收尾留时间；-mt 用清洗后的分钟数）；
//              status 按序判定，完成证据优先（控制器修订 2027-01-01）：末条统计 percent 100 就算跑满、
//              不再看 stderr——MAX_TIME_REACHED 很宽，会命中 Go 常见的 Client.Timeout exceeded 之类的单请求
//              报错文案，把真跑满的轮次误判成未完成；到点正则只在拿不到统计行（percent null）时当「被 -mt
//              截断」的证据。统计解析与判定无关、任何分支都做（超时 / 非零退出也留「跑到哪」）；任何分支都
//              读 -o 文件做令牌自查（自查令牌从 headerFile 读进内存，只在内存比对）后解析成候选（未完成
//              ≠ 无发现）；stdout 不落盘（-o 已把发现写进文件，stdout 只有进度统计）；脱敏写回失败就尽力
//              删掉该文件（含令牌的未脱敏结果不能留在盘上），删不掉在 reason 里点名手工删除；nuclei 的任何
//              异常都转成 outcome，不抛到 CLI
// 头文件（hdr-nuclei.txt）由编排器在跑之前经 sec-zap.mjs 的 writeNucleiHeader 写好，本模块只读它做自查。
// 只 import sec-process（capture）、sec-scanner-adapters（脱敏 / 计数 / 解析）与 Node 内置模块；零依赖。
// ============================================================================

import fs from 'node:fs'
import path from 'node:path'
import { capture } from './sec-process.mjs'
import { parseNucleiJsonl, sanitizeScannerText, tokenHits } from './sec-scanner-adapters.mjs'

// ----------------------------------------------------------------------------
// 命令构造
// ----------------------------------------------------------------------------

/**
 * 排除的模板标签（铁律 3：dos / local / fuzz / bruteforce / txt-service 这些侵入性类别不跑），经 -etags 传给 nuclei。
 */
export const NUCLEI_EXCLUDE_TAGS = Object.freeze(['dos', 'local', 'fuzz', 'bruteforce', 'txt-service'])

/**
 * nuclei 的目标地址（宿主侧直跑，不经容器）：`localhost` 改写成 `127.0.0.1`——Task 7 真机实测（3.11.1）：
 * Windows 默认 hosts 文件里 localhost 是注释掉的（「localhost name resolution is handled within DNS itself」），
 * Go 的解析器不走 Winsock、DNS 也解不出 localhost，目标被打上「unresponsive permanently」后**全部模板跳过、
 * 3 秒「正常完成」0 发现**（stderr：`Skipped localhost:<端口> from target list as found unresponsive
 * permanently: … no address found for host`）；curl / 浏览器不受影响（它们走系统解析）。只动主机段、保留
 * 端口 / 路径 / 查询串；主机名尾部带点的 `localhost.` 同样改写（WHATWG 保留尾点、Go 解析器对它一样解不出）。
 * 别的回环写法（127.0.0.1、[::1]）与非回环地址原样。解析不了的输入原样返回。
 * 注意：带 userinfo 的输入（`http://user@localhost:…`）会丢 userinfo——编排器给的回环 origin 不带，可接受。
 * @param {string} url
 * @returns {string}
 */
export function nucleiTargetUrl(url) {
  const text = String(url ?? '')
  let parsed
  try {
    parsed = new URL(text)
  } catch {
    return text
  }
  if (parsed.hostname.toLowerCase().replace(/\.+$/, '') !== 'localhost') return text
  const host = parsed.host.replace(parsed.hostname, '127.0.0.1')
  // WHATWG 会给裸主机根补 '/'——裸主机不补尾斜杠（与 rewriteTargetForDocker 同一口径）
  const path = parsed.pathname === '/' ? '' : parsed.pathname
  return `${parsed.protocol}//${host}${path}${parsed.search}${parsed.hash}`
}

/**
 * -mt 到点时 stderr 的提示正则（未完成判定的依据之一，只在拿不到统计行时兜底）。**3.11.1 真机实测（Task 7）：
 * `-mt` 到点根本不会自动终止、stderr 也没有任何到点提示原文**——`-mt 1m` 两轮独立实测（技能编排的一轮与
 * 分离进程手工跑的一轮）都跑满全程（5m06s、percent 100），stderr 无「maximum time reached」类文案；真正的
 * 到点是本模块 capture 的上限（分钟 + 2），reason 走「超时：N 分钟仍未退出」或统计 percent < 100。这条正则
 * 只是对未来版本恢复到点提示的防御：按文档措辞（maximum … time）收紧，不再放行任意的「max…duration」与
 * 「timeout」（后者会命中 Go 常见的单请求 Client.Timeout exceeded 报错文案）。
 */
export const MAX_TIME_REACHED = /max(imum)?\s+(execution\s+|scan\s+|run\s+)?time|scan timed out/i

/**
 * nuclei 一轮的命令行参数（名字以 3.11.1 的 help 为准）：
 *   -severity critical,high,medium  只报中危及以上（低危进 AI 清单探测的未确认线索，不在扫描器报）
 *   -etags <五个标签>               排除侵入性模板（铁律 3）
 *   -ni                             关 OAST 交互（不向公网 OAST 服务发探测载荷）
 *   -duc                            关更新检查（离线跑）
 *   -rl / -c                        限速与并发（默认 50 / 5——原型档位，真机验证再调）
 *   -mt <maxMinutes>m               最长跑 maxMinutes 分钟（3.11.1 真机实测：到点**不会**自动终止、也没有到点
 *                                    提示文案；真正的上限是下面的 capture 上限 = 分钟 + 2，到点按「超时」记）
 *   -jsonl -omit-raw                发现逐行 JSON 写进 -o 文件；不留请求 / 响应原文（原文里有令牌）
 *   -redact Authorization           nuclei 自己在输出里再抹一层 Authorization
 *   -nc                             不出彩色控制台字符
 *   -header <头文件路径>            令牌只以头文件路径出现（headerFile 为 null 时没有这个参数）；路径不泄漏令牌值
 *   -o <输出文件> -stats -si 60     发现写文件；每 60 秒出一行统计 JSON（3.11.1 实测在 stderr 侧；stdout 先看只是兜底）
 * @param {{ targetUrl: string, headerFile?: string|null, outputFile: string, maxMinutes?: number,
 *          rateLimit?: number, concurrency?: number }} options
 * @returns {string[]}
 */
export function nucleiArgs({ targetUrl, headerFile = null, outputFile, maxMinutes = 10, rateLimit = 50, concurrency = 5 } = {}) {
  const args = [
    '-u', nucleiTargetUrl(targetUrl),
    '-severity', 'critical,high,medium',
    '-etags', NUCLEI_EXCLUDE_TAGS.join(','),
    '-ni',
    '-duc',
    '-rl', String(rateLimit),
    '-c', String(concurrency),
    '-mt', `${maxMinutes}m`,
    '-jsonl',
    '-omit-raw',
    '-redact', 'Authorization',
    '-nc',
    '-o', String(outputFile ?? ''),
    '-stats', '-si', '60',
  ]
  if (headerFile) args.push('-header', String(headerFile))
  return args
}

// ----------------------------------------------------------------------------
// 到点判定：统计行解析
// ----------------------------------------------------------------------------

/**
 * 一段进程输出里的最后一条统计行。-stats -si 60 每分钟出一行 JSON（键 duration / errors /
 * hosts / matched / percent / requests / rps / startedAt / templates / total），取「能解析成 JSON 且带数字
 * requests」的最后一行；坏行与 [INF] 提示行跳过。行里缺的键记 null；没有统计行时六个键全 null。
 * 数字键实测（3.11.1，Task 7 真机）是**字符串形态**（如 "requests":"8"、"percent":"0"），数字形态也认
 * ——两种都能解析；解析不出数字的键记 null。
 * @param {string} outputText
 * @returns {{ requests: number|null, templates: number|null, percent: number|null, duration: string|null, rps: number|null, errors: number|null }}
 */
export function parseNucleiStats(outputText) {
  let last = null
  for (const line of String(outputText ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let item
    try {
      item = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    if (numOf(item.requests) === null) continue
    last = item
  }
  return {
    requests: last === null ? null : numOf(last.requests),
    templates: last === null ? null : numOf(last.templates),
    percent: last === null ? null : numOf(last.percent),
    duration: last !== null && typeof last.duration === 'string' ? last.duration : null,
    rps: last === null ? null : numOf(last.rps),
    errors: last === null ? null : numOf(last.errors),
  }
}

/** 数字或纯数字字符串 → number；其余（含空串与非有限数）→ null */
function numOf(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) return Number(value)
  return null
}

// ----------------------------------------------------------------------------
// 版本号
// ----------------------------------------------------------------------------

/**
 * 启动横幅里的版本号正则。Task 7 实测原文：`[INF] Nuclei Engine Version: v3.11.1`（stderr 侧），真机
 * `stats.version` 两轮都取到 3.11.1——正则保持「version 之后最近一段 X.Y.Z、大小写不敏感、v 可有可无」的
 * 宽松形，作为未来版本横幅措辞漂移的兜底（不必随上游改动收紧）。
 */
const NUCLEI_VERSION_LINE = /version[^\n]{0,64}?v?(\d+\.\d+\.\d+)/i

/**
 * 一段进程输出里的 nuclei 版本号（启动横幅），找不到返回 null。统计 JSON 行（能整个解析成 JSON 的行）不
 * 参与——横幅是 [INF] 提示行，统计行里没有版本；也不做任何子进程调用来问版本。
 * @param {string} outputText
 * @returns {string|null}
 */
export function parseNucleiVersion(outputText) {
  for (const line of String(outputText ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      JSON.parse(trimmed)
      continue
    } catch {
      // 不是 JSON 的行才参与（统计行跳过）
    }
    const hit = NUCLEI_VERSION_LINE.exec(trimmed)
    if (hit) return hit[1]
  }
  return null
}

// ----------------------------------------------------------------------------
// 编排
// ----------------------------------------------------------------------------

/**
 * 从头文件读出自查用的令牌（`Bearer ` 之后那段、去尾空白），只在内存里比对、不外传。
 * headerFile 为空 / 文件读不到 / 没有 `Bearer ` 形态（含整个文件没有 Authorization 行、或是 Basic 等别的
 * 形态）一律按「没有令牌」处理、不报错——没有令牌就没有可自查的串，落盘自查自然 0 命中（本任务红线定的
 * 处理；编排器负责在跑之前把头文件写好，这里不替它校验文件存在）。
 * @param {string|null} headerFile
 * @returns {string|null}
 */
function readHeaderToken(headerFile) {
  if (!headerFile) return null
  let text = ''
  try {
    text = fs.readFileSync(String(headerFile), 'utf8')
  } catch {
    return null
  }
  const at = text.indexOf('Bearer ')
  if (at < 0) return null
  const token = text.slice(at + 'Bearer '.length).trim()
  return token || null
}

/** 输出文本的首行（去空白；空回 ''） */
function firstLine(text) {
  return String(text ?? '').split(/\r?\n/)[0]?.trim() ?? ''
}

/**
 * 跑一轮 nuclei（一次性子进程）：capture 到点上限 (minutes + 2) 分钟、cwd 是运行目录、-mt 用清洗后的分钟数；
 * status 按序判定（第一条命中即定）：
 *   1. capture 到时（timedOut）        → incomplete「超时：<minutes + 2> 分钟仍未退出」
 *   2. 退出码 0（完成证据优先——控制器修订 2027-01-01，统计先看 stdout，没有统计行再看 stderr）：
 *      percent === 100                 → completed（这时不再看 stderr——MAX_TIME_REACHED 很宽，会命中 Go
 *                                        常见的 Client.Timeout exceeded 之类单请求报错文案）
 *      percent 非 null 且 < 100        → incomplete「没跑完：末条统计 percent <p>（-mt 上限 <n> 分钟）」
 *      percent 为 null 且 stderr 命中 found unresponsive（不分大小写）→ incomplete「nuclei 判定目标不可达
 *                                       （全部模板被跳过）：<命中 found unresponsive 的那一行>」——目标被标
 *                                       unresponsive 的轮次即使拿不到统计行也不许按退出码 0 放行
 *                                       （审阅修正轮 2027-01-01；命中行经脱敏，无命中行不带后缀）
 *      percent 为 null 且 stderr 命中 MAX_TIME_REACHED → incomplete「到 -mt 上限（<n> 分钟）没跑完」
 *      （3.11.1 实测 -mt 到点不生效、无到点提示原文——这条兜底在实测里不会命中，见 MAX_TIME_REACHED 注释）
 *      其余（percent null 且不中正则）  → completed（退出码是完成的权威信号）
 *   3. 退出码 2 → failed「退出码 2（参数或配置被拒）：<stderr 首行>」；其它非零（含命令没起来 code null）
 *      → failed「退出码 <code|null>：<stderr 首行>」；首行先过 sanitizeScannerText
 * 统计解析与判定无关、任何分支都做——超时 / 非零退出也把 requests / templates / percent / errors 记进
 * stats（保留「跑到哪」的排查信息）。
 * 判定之后（任何分支）读 -o 文件（没有当空、读不到不回写）：令牌自查——tokenHits > 0 就替换成 <REDACTED>、
 * 过 sanitizeScannerText、覆盖写回同一路径，次数记 stats.redacted——写回成功才解析成候选（未完成 ≠ 无发现）。
 * 写回失败时盘上还是 nuclei 写的未脱敏原文（可能含令牌）：尽力删掉该文件（reason「结果文件脱敏失败，已删除」）；
 * 删不掉就在 reason 点名手工删除（只写文件名，不写绝对路径）；两种失败下候选都为空。
 * stdout 不落盘（-o 已把发现写进文件，stdout 只有进度统计）。stats 键：findings / seconds / requests /
 * templates / percent / errors / redacted / version——version 是启动横幅里的版本号（parseNucleiVersion），
 * 统计里没有的记 null。nuclei 的任何异常（captureImpl 抛错、文件读写失败）都转成 outcome，不抛到 CLI。
 * fsImpl 只替换 -o 文件的读 / 写 / 删三个方法（默认 node:fs；测试注入假替身用，不靠平台权限差异）。
 * @param {{ runDir: string, targetUrl: string, headerFile?: string|null, maxMinutes?: number,
 *          captureImpl?: Function, now?: Function, fsImpl?: { readFileSync: Function, writeFileSync: Function, unlinkSync: Function } }} options
 * @returns {Promise<{ outcome: { tool: string, status: string, reason: string|null, startedAt: string, finishedAt: string|null, stats: Record<string, number|string|null> }, candidates: object[] }>}
 */
export async function runNuclei({ runDir, targetUrl, headerFile = null, maxMinutes = 10, captureImpl = capture, now = Date.now, fsImpl = fs } = {}) {
  const dir = String(runDir ?? '')
  const outputFile = path.join(dir, 'nuclei.jsonl')
  // maxMinutes 非正 / 非数时退回默认 10：capture 上限、reason 文案与 -mt 的值都用清洗后的数，
  // 不能让 timeoutMs 变成 NaN（setTimeout(NaN) 立即到时），也不能让 argv 里出现 -mt 0m / -mt 2.5m
  const parsed = Number(maxMinutes)
  const minutes = Number.isFinite(parsed) && parsed > 0 ? parsed : 10
  const stats = { findings: 0, seconds: 0, requests: null, templates: null, percent: null, errors: null, redacted: 0, version: null }
  const startedAt = now()
  const outcome = { tool: 'nuclei', status: 'incomplete', reason: null, startedAt: new Date(startedAt).toISOString(), finishedAt: null, stats }
  let candidates = []
  try {
    const res = await captureImpl('nuclei', nucleiArgs({ targetUrl, headerFile, outputFile, maxMinutes: minutes }), {
      timeoutMs: (minutes + 2) * 60000,
      cwd: dir,
    })
    const stderrText = String(res?.stderr ?? '')
    // 版本号只从这一轮的输出取（启动横幅在 stderr 侧、stdout 兜底）；找不到（如到时前没打出横幅）记 null
    stats.version = parseNucleiVersion(stderrText) ?? parseNucleiVersion(res?.stdout)
    // 统计解析与 status 判定无关，任何分支都做——超时 / 非零退出也留「跑到哪」的排查信息
    // （统计行 3.11.1 实测在 stderr 侧——周期行与终值行都在；stdout 没有统计行时再看 stderr，两处都没有就全 null）
    const fromStdout = parseNucleiStats(res?.stdout)
    const s = fromStdout.requests === null ? parseNucleiStats(stderrText) : fromStdout
    stats.requests = s.requests
    stats.templates = s.templates
    stats.percent = s.percent
    stats.errors = s.errors
    let status = 'completed'
    let reason = null
    if (res?.timedOut) {
      status = 'incomplete'
      reason = `超时：${minutes + 2} 分钟仍未退出`
    } else if (res?.code === 0) {
      // 完成证据优先：percent 100 就是跑满，不再看 stderr；到点正则只在拿不到统计行时当「被 -mt 截断」的证据
      if (s.percent !== null && s.percent < 100) {
        status = 'incomplete'
        reason = `没跑完：末条统计 percent ${s.percent}（-mt 上限 ${minutes} 分钟）`
      } else if (s.percent === null && /found unresponsive/i.test(stderrText)) {
        // 目标被 nuclei 标「unresponsive permanently」（3.11.1 真机形态：stderr 有 Skipped … found unresponsive）
        // ——即使拿不到统计行（percent null）也不许按「退出码 0 = 完成」放行：全部模板都被跳过了。
        // 后缀取命中 found unresponsive 的那一行（首行与首个非空行都是空行 / ASCII 横幅，不可用——真机原文如此）
        const hitLine = stderrText.split(/\r?\n/).find(line => /found unresponsive/i.test(line))
        const suffix = hitLine === undefined ? '' : sanitizeScannerText(hitLine.trim())
        status = 'incomplete'
        reason = `nuclei 判定目标不可达（全部模板被跳过）${suffix ? `：${suffix}` : ''}`
      } else if (s.percent === null && MAX_TIME_REACHED.test(stderrText)) {
        status = 'incomplete'
        reason = `到 -mt 上限（${minutes} 分钟）没跑完`
      }
    } else {
      const head = sanitizeScannerText(firstLine(stderrText))
      status = 'failed'
      reason = res?.code === 2 ? `退出码 2（参数或配置被拒）：${head}` : `退出码 ${res?.code ?? 'null'}：${head}`
    }
    // 令牌自查与解析（任何分支都做）：自查令牌从 headerFile 读进内存；-o 文件读不到（nuclei 没写出来）当空、不回写
    const token = readHeaderToken(headerFile)
    let text = null
    try {
      text = fsImpl.readFileSync(outputFile, 'utf8')
    } catch {
      text = null
    }
    if (text !== null) {
      let output = sanitizeScannerText(text)
      const hits = tokenHits(output, token ?? '')
      if (hits > 0) {
        output = output.split(token).join('<REDACTED>')
        stats.redacted = hits
        output = sanitizeScannerText(output)
      }
      // 写回失败时盘上还是 nuclei 写的未脱敏原文（matched-at 查询串里可能带令牌）——尽力删掉该文件；
      // 删不掉就在 reason 点名手工删除（只写文件名，不写绝对路径）。候选只在写回成功后解析：
      // 两种失败下都为空——含令牌的原文不能变成候选（控制器修订 2027-01-01）
      let writeFailure = null
      try {
        fsImpl.writeFileSync(outputFile, output, 'utf8')
      } catch {
        try {
          fsImpl.unlinkSync(outputFile)
          writeFailure = '结果文件脱敏失败，已删除'
        } catch {
          writeFailure = `结果文件脱敏失败且删不掉：${path.basename(outputFile)}——手工删除，它含令牌`
        }
      }
      if (writeFailure === null) {
        candidates = parseNucleiJsonl(output)
      } else {
        status = 'failed'
        reason = writeFailure
        candidates = []
      }
    }
    stats.findings = candidates.length
    outcome.status = status
    outcome.reason = reason
    return { outcome, candidates }
  } catch (error) {
    // nuclei 的任何异常都转成 outcome，不抛到 CLI（candidates 保持已解析的部分，通常为空）
    outcome.status = 'failed'
    outcome.reason = `nuclei 跑不了：${String(error?.message ?? error)}`
    return { outcome, candidates }
  } finally {
    stats.seconds = Math.round(Math.max(now() - startedAt, 0) / 1000)
    outcome.finishedAt = new Date(now()).toISOString()
  }
}
