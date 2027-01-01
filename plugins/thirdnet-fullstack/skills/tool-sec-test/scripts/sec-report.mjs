// ============================================================================
// sec-report.mjs — 报告渲染：级别映射的再出口、P0–P3 结论、findings 校验、覆盖矩阵与七节报告
// ============================================================================
// 口径的单一出处是 references/report-format.md，本文件只是执行它；级别映射不在这里写第二份——
// TYPE_SEVERITY / SCANNER_SEVERITY / proposeSeverity 从 sec-severity 再导出（唯一出处）：
//   校验     validateFindings——渲染前的 findings.json 口径：status 与 verified 配对、四级之内、
//            excluded / fixed / deferred 各要自己的 note、finding 与 unconfirmed 的证据非空。
//            基线线索与依赖候选（unconfirmed + verified false）是这个口径的合法形状
//   结论     conclude——P0 有未修的 Critical / Major（有效级别 = severity 否则 proposedSeverity）；
//            P1 有未执行或未确认线索；P2 只剩 Minor 或经用户同意延后的；P3 通过。fixed / deferred
//            不算阻断；P0 的原因写「谁、做什么之后可以解除」，P1 写缺什么
//   矩阵     coverageMatrix——十类 × 三种手段补齐 30 格：同一格先聚合（任一 not_done → not_done）；
//            没登记的格不是 n/a——AI 行补 not_done「未登记」（漏做的检查必须触发 P1），基线 /
//            扫描器行补 n/a「该手段不涉及此类」；area 'all' 是扫描器整体行，不进 30 格
//   未执行   notDoneFromCoverage——coverage.json 里 status not_done 的行换算成结论的未执行
//            （{ area, by, reason: note }，按 area + by + reason 去重）
//   渲染     renderReportMarkdown 七节（结论 / 范围与环境 / 攻击面摘要 / 发现清单 / 已排除 / 覆盖矩阵 /
//            修复建议）；renderDeliverySummary 交给交付说明的七行；writeReport 落盘 .md 与 .json
//            （.json 的 coverage 是补齐的 30 格，scope 不带本机绝对路径——报告与交接产物都不写）
// 本模块不碰网络、不起子进程；落盘的文件系统经参数注入。deps 条目的 endpoint 是工程文件相对路径、
// 基线 / AI 条目是「METHOD /path」——两处都按原样渲染，不为形状写解析器。
// ============================================================================

import fs from 'node:fs'
import path from 'node:path'
import { TYPE_SEVERITY, SCANNER_SEVERITY, proposeSeverity } from './sec-severity.mjs'

/** 级别映射的唯一出处仍是 sec-severity（report-format 第 1 节）；这里再导出供 report 与扫描器接入取用 */
export { TYPE_SEVERITY, SCANNER_SEVERITY, proposeSeverity }

/** OWASP Top 10（2021）的十类编号与名称（与 pentest-checklist.md 的分节同名，矩阵行与未纳入项用） */
const AREAS = ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10']
const AREA_NAMES = Object.freeze({
  A01: '失效的访问控制',
  A02: '加密机制失效',
  A03: '注入',
  A04: '不安全设计',
  A05: '安全配置错误',
  A06: '易受攻击和过时的组件',
  A07: '身份识别和认证失败',
  A08: '软件和数据完整性失效',
  A09: '安全日志和监控失效',
  A10: '服务端请求伪造（SSRF）',
})
/** 三种手段（矩阵列；by 的枚举）与渲染用名 */
const BYS = ['baseline', 'scanner', 'ai']
const BY_LABELS = Object.freeze({ baseline: '基线', scanner: '扫描器', ai: 'AI 探测' })
/** 级别四级（renderReportMarkdown 的清单顺序与校验口径） */
const SEVERITY_ORDER = ['Critical', 'Major', 'Minor', 'Info']
/** source 与 status 的枚举（共享类型；校验用） */
const SOURCES = new Set(['baseline', 'deps', 'zap', 'nuclei', 'ai'])
const STATUSES = new Set(['finding', 'excluded', 'unconfirmed', 'fixed', 'deferred'])
/** 结论文件 statuses 允许的值（fixed / deferred 是修复闭环；excluded 是验证时排除候选）→ note 落进哪个字段 */
const CONCLUSION_NOTE_KEY = Object.freeze({ fixed: 'fixedNote', deferred: 'deferredNote', excluded: 'exclusionReason' })
const CONCLUSION_STATUSES = new Set(Object.keys(CONCLUSION_NOTE_KEY))

/** 非空字符串（只有空白不算） */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== ''
}

/** 有效级别（控制器裁定）：定性后的 severity 否则 proposedSeverity */
function effectiveLevel(finding) {
  return finding?.severity ?? finding?.proposedSeverity
}

/**
 * findings.json 按状态的计数（stdout 的 counts 与报告第 1 节、交付摘要共用）：Critical / Major / Minor /
 * Info 只数 status 'finding' 的（有效级别），其余状态各数各的。
 */
export function countFindings(findings) {
  const rows = Array.isArray(findings) ? findings : []
  const counts = { Critical: 0, Major: 0, Minor: 0, Info: 0, unconfirmed: 0, excluded: 0, fixed: 0, deferred: 0 }
  for (const finding of rows) {
    if (finding === null || typeof finding !== 'object') continue
    if (finding.status === 'finding' && SEVERITY_ORDER.includes(effectiveLevel(finding))) counts[effectiveLevel(finding)] += 1
    else if (finding.status === 'unconfirmed') counts.unconfirmed += 1
    else if (finding.status === 'excluded') counts.excluded += 1
    else if (finding.status === 'fixed') counts.fixed += 1
    else if (finding.status === 'deferred') counts.deferred += 1
  }
  return counts
}

/**
 * 结论 P0–P3（report-format 第 2 节的顺序，先命中先定）：
 *   P0 有 status 'finding' 且 verified 且有效级别 Critical / Major 的（fixed / deferred 不算——未修的才阻断）；
 *   P1 没有阻断项但有未执行（notDone）或未确认线索；
 *   P2 只剩 Minor 的发现或经用户同意延后的（deferred）；
 *   P3 以上都没有。
 * reasons：P0 写「谁、做什么之后可以解除」，P1 写缺什么，P2 写剩余的条件；P3 一句交代口径。
 * @returns {{ level: 'P0'|'P1'|'P2'|'P3', verdict: '阻断'|'未完成'|'有条件通过'|'通过', reasons: string[] }}
 */
export function conclude({ findings = [], notDone = [] } = {}) {
  const rows = Array.isArray(findings) ? findings : []
  const notDoneList = Array.isArray(notDone) ? notDone : []
  const blocking = rows.filter(finding => finding?.status === 'finding'
    && finding.verified === true
    && ['Critical', 'Major'].includes(effectiveLevel(finding)))
  if (blocking.length > 0) {
    return {
      level: 'P0',
      verdict: '阻断',
      reasons: blocking.map(finding =>
        `${finding.id}（${effectiveLevel(finding)}，端点 ${finding.endpoint ?? '未知'}）：修复并重验后重跑 report 解除`),
    }
  }
  const unconfirmed = rows.filter(finding => finding?.status === 'unconfirmed')
  if (notDoneList.length > 0 || unconfirmed.length > 0) {
    const reasons = notDoneList.map(entry =>
      `未执行：${entry?.area === 'all' ? '扫描器整体' : String(entry?.area ?? '?')}（${String(entry?.by ?? '?')}）：${String(entry?.reason ?? '')}`)
    if (unconfirmed.length > 0) {
      reasons.push(`未确认线索 ${unconfirmed.length} 条（${unconfirmed.map(finding => finding.id).join('、')}）——复现成发现或排除并写原因后重跑 report`)
    }
    return { level: 'P1', verdict: '未完成', reasons }
  }
  const minor = rows.filter(finding => finding?.status === 'finding' && effectiveLevel(finding) === 'Minor')
  const deferred = rows.filter(finding => finding?.status === 'deferred')
  if (minor.length > 0 || deferred.length > 0) {
    const reasons = []
    if (minor.length > 0) reasons.push(`Minor ${minor.length} 条（${minor.map(finding => finding.id).join('、')}）`)
    if (deferred.length > 0) reasons.push(`经用户同意延后 ${deferred.length} 条（${deferred.map(finding => finding.id).join('、')}）——到期复核`)
    return { level: 'P2', verdict: '有条件通过', reasons }
  }
  return { level: 'P3', verdict: '通过', reasons: ['无未修的发现、无未执行、无未确认线索'] }
}

/**
 * findings.json 渲染前的校验（report-format 第 5 节的口径，控制器裁定细化）：
 *   id 非空字符串；source / status 在枚举内；status 'finding' 必须 verified true、'unconfirmed' 必须
 *   verified false（基线线索与依赖候选都是这个形状——不是非法）；'excluded' / 'fixed' / 'deferred'
 *   各要非空的 exclusionReason / fixedNote / deferredNote；proposedSeverity（有 severity 时它也要）在
 *   四级之内；finding 与 unconfirmed 的 evidence 的 request / response 至少一个非空。
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateFindings(list) {
  const errors = []
  const rows = Array.isArray(list) ? list : []
  rows.forEach((finding, index) => {
    if (finding === null || typeof finding !== 'object' || Array.isArray(finding)) {
      errors.push(`第 ${index + 1} 条：不是对象`)
      return
    }
    const label = isNonEmptyString(finding.id) ? finding.id : `第 ${index + 1} 条`
    if (!isNonEmptyString(finding.id)) errors.push(`${label}：id 必须是非空字符串`)
    if (!SOURCES.has(finding.source)) errors.push(`${label}：source 不在枚举内（baseline / deps / zap / nuclei / ai）：${String(finding.source)}`)
    if (!STATUSES.has(finding.status)) {
      errors.push(`${label}：status 不在枚举内（finding / excluded / unconfirmed / fixed / deferred）：${String(finding.status)}`)
      return
    }
    if (finding.status === 'finding' && finding.verified !== true) errors.push(`${label}：status finding 必须 verified: true`)
    if (finding.status === 'unconfirmed' && finding.verified !== false) errors.push(`${label}：status unconfirmed 必须 verified: false`)
    if (finding.status === 'excluded' && !isNonEmptyString(finding.exclusionReason)) errors.push(`${label}：status excluded 缺 exclusionReason（非空字符串）`)
    if (finding.status === 'fixed' && !isNonEmptyString(finding.fixedNote)) errors.push(`${label}：status fixed 缺 fixedNote（重验证据，非空字符串）`)
    if (finding.status === 'deferred' && !isNonEmptyString(finding.deferredNote)) errors.push(`${label}：status deferred 缺 deferredNote（同意延后的原话与日期，非空字符串）`)
    if (!SEVERITY_ORDER.includes(finding.proposedSeverity)) {
      errors.push(`${label}：proposedSeverity 不是四级之一（Critical / Major / Minor / Info）：${String(finding.proposedSeverity)}`)
    }
    if (finding.severity !== undefined && !SEVERITY_ORDER.includes(finding.severity)) {
      errors.push(`${label}：severity 不是四级之一（Critical / Major / Minor / Info）：${String(finding.severity)}`)
    }
    if (finding.status === 'finding' || finding.status === 'unconfirmed') {
      const request = typeof finding.evidence?.request === 'string' ? finding.evidence.request.trim() : ''
      const response = typeof finding.evidence?.response === 'string' ? finding.evidence.response.trim() : ''
      if (request === '' && response === '') errors.push(`${label}：evidence 的 request / response 至少一个非空`)
    }
  })
  return { ok: errors.length === 0, errors }
}

/**
 * 按 (area, by) 把登记行分格：area 'all'（扫描器整体行）与 area / by 形状不对的行不入格。
 * 「有没有登记」只有这一份判定——矩阵聚合（coverageMatrix）与未执行换算（notDoneFromCoverage）共用，
 * 别处不再写第二套（没写的格不是 n/a：AI 行整格没登记要同时补进矩阵的 not_done 与结论的未执行）。
 */
function cellRowsOf(checks) {
  const rows = (Array.isArray(checks) ? checks : []).filter(row => row !== null && typeof row === 'object' && !Array.isArray(row))
  const cells = new Map()
  for (const row of rows) {
    const area = typeof row.area === 'string' ? row.area : ''
    const by = typeof row.by === 'string' ? row.by : ''
    if (area === 'all' || area === '' || !BYS.includes(by)) continue
    const key = `${area}\u0000${by}`
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(row)
  }
  return cells
}

/**
 * 覆盖矩阵：十类 × 三种手段补齐 30 格。同一格有多行先聚合（任一 not_done → not_done，note 列出未执行的
 * 那些并保留做过的；否则任一 done → done，note 合并；否则 n/a）。没登记的格不是 n/a：AI 行补 not_done
 * 「未登记」——漏做的检查必须触发 P1，不许被「不适用」盖过去；只有基线 / 扫描器行补 n/a「该手段不涉及
 * 此类」。area 'all' 的扫描器整体行不进 30 格（notDoneFromCoverage 把它的 not_done 换算进「未执行」清单）。
 * @returns {Array<{ area: string, by: string, status: 'done'|'not_done'|'n/a', note: string }>}
 */
export function coverageMatrix({ checks = [] } = {}) {
  const cells = cellRowsOf(checks)
  const matrix = []
  for (const area of AREAS) {
    for (const by of BYS) {
      const grouped = cells.get(`${area}\u0000${by}`) ?? []
      const notDone = grouped.filter(row => row.status === 'not_done')
      const done = grouped.filter(row => row.status === 'done')
      const joined = list => list.map(row => String(row.note ?? '')).filter(text => text !== '').join('；')
      if (notDone.length > 0) {
        const doneNotes = joined(done)
        matrix.push({ area, by, status: 'not_done', note: `${doneNotes !== '' ? `做了（${doneNotes}）；` : ''}未执行：${joined(notDone)}` })
      } else if (done.length > 0) {
        matrix.push({ area, by, status: 'done', note: joined(done) })
      } else if (grouped.length > 0) {
        matrix.push({ area, by, status: 'n/a', note: joined(grouped) })
      } else {
        matrix.push(by === 'ai'
          ? { area, by, status: 'not_done', note: '未登记' }
          : { area, by, status: 'n/a', note: '该手段不涉及此类' })
      }
    }
  }
  return matrix
}

/**
 * coverage.json → 结论的「未执行」：
 *   显式    status 'not_done' 的行换成 { area, by, reason: note }，按 (area, by, reason) 去重——同一条
 *           reason 重复的合并成一条，基线同一探针的多个未执行子项各算一项；area 'all' 的行（扫描器整体）
 *           也在这里原样换算
 *   补格    十类里 AI 行**整格没有登记行**（done / not_done / n/a 都没有）→ 各补一条 { area, by: 'ai',
 *           reason: '未登记' }——「未登记」不只在渲染矩阵时补（那只会出现在表格里），必须回流结论触发
 *           P1（report-format 第 4 节：漏做的检查必须触发 P1，不许被「不适用」盖过去）；显式登记过的格
 *           （含显式 n/a）不补。补格与矩阵用 cellRowsOf 同一份「有没有登记」的判定
 */
export function notDoneFromCoverage({ checks = [] } = {}) {
  const notDone = []
  const seen = new Set()
  const push = (area, by, reason) => {
    const key = `${area}\u0000${by}\u0000${reason}`
    if (!seen.has(key)) {
      seen.add(key)
      notDone.push({ area, by, reason })
    }
  }
  for (const row of (Array.isArray(checks) ? checks : [])) {
    if (row === null || typeof row !== 'object' || row.status !== 'not_done') continue
    push(String(row.area ?? ''), String(row.by ?? ''), String(row.note ?? ''))
  }
  const cells = cellRowsOf(checks)
  for (const area of AREAS) {
    if (!cells.has(`${area}\u0000ai`)) push(area, 'ai', '未登记')
  }
  return notDone
}

// ----------------------------------------------------------------------------
// 渲染
// ----------------------------------------------------------------------------

/** area 的显示名：'all' 是扫描器整体行（计划 03 的 scan 写），其余用 OWASP 编号 */
const areaLabel = area => (area === 'all' ? '扫描器整体' : area)

/** 授权记录里目标层级的措辞：回环且不经转发器 / 代理才是「本机回环直连」 */
function tierTextOf(target) {
  if (target?.loopback === true && target?.viaForwarder !== true && target?.viaRemoteProxy !== true) return '本机回环直连'
  if (target?.viaForwarder === true) return '经转发器（按非回环处理）'
  return '非回环'
}

/** 扫描器与版本的措辞：meta.scanners 空（计划 03 之前）→「无（AI 探测与基线照跑）」 */
function scannersTextOf(meta) {
  const scanners = Array.isArray(meta?.scanners) ? meta.scanners : []
  return scanners.length > 0 ? scanners.join('；') : '无（AI 探测与基线照跑）'
}

/** 未纳入项：coverage.json 里显式登记的 n/a 行（类别 + 原因），固定带「初始账号未自动探测」 */
function notInScopeText(coverageRows) {
  const items = (Array.isArray(coverageRows) ? coverageRows : [])
    .filter(row => row?.status === 'n/a')
    .map(row => `${areaLabel(String(row.area ?? ''))}${typeof row.id === 'string' && row.id !== '' ? `（${row.id}）` : ''}：${String(row.note ?? '')}`)
  items.push('初始账号未自动探测')
  return items.join('；')
}

/** 一条发现（发现清单用）：编号、类型 / 来源 / 级别 / 端点、脱敏证据、复现步骤与环境标注 */
function findingLines(finding) {
  const lines = [
    `- **${finding.id}** ${finding.title ?? ''}`,
    `  - 类型 ${finding.type ?? '-'}；来源 ${finding.source ?? '-'}；级别 ${effectiveLevel(finding)}；端点 ${finding.endpoint ?? '-'}`,
    `  - 请求：${finding.evidence?.request ?? ''}`,
    `  - 响应：${finding.evidence?.response ?? ''}`,
  ]
  if (isNonEmptyString(finding.steps)) lines.push(`  - 复现步骤：${finding.steps}`)
  if (isNonEmptyString(finding.environmentNote)) lines.push(`  - 环境标注：${finding.environmentNote}`)
  if (finding.needsDeployRecheck === true) lines.push('  - 需部署后复核（生产由网关 / 部署形态决定，直连测得的要复核）')
  return lines
}

/** 矩阵列的格文本：做了 / 没做及原因 / 不适用（report-format 第 4 节的表）。聚合格的 note 既有做了又有
 * 没做的部分时（coverageMatrix 写成「做了（…）；未执行：…」），渲染成「做了（…）；没做：…」——前缀
 * 「没做：」会跟开头的「做了」自相矛盾；只有没做的部分时渲染「没做：<原因>」（聚合格模板里的
 * 「未执行：」前缀渲染时去掉，不出现「没做：未执行：…」的叠话）；note 本身（coverage.json 与
 * security-report.json 里）不动。 */
function matrixCell(cell) {
  if (cell.status === 'done') return cell.note !== '' ? `做了（${cell.note}）` : '做了'
  if (cell.status === 'not_done') {
    const note = String(cell.note ?? '')
    const mixed = /^做了（(.*)）；未执行：([\s\S]*)$/.exec(note)
    if (mixed !== null) return `做了（${mixed[1]}）；没做：${mixed[2]}`
    const plain = /^未执行：([\s\S]*)$/.exec(note)
    if (plain !== null) return `没做：${plain[1] !== '' ? plain[1] : '未执行'}`
    return `没做：${note !== '' ? note : '未执行'}`
  }
  return `—（${cell.note !== '' ? cell.note : '不适用'}）`
}

/**
 * 七节报告（report-format 第 3 节）：脚本渲染骨架与数据，AI 补结论、建议与归因（占位段已标注）。
 * coverage 传 coverage.json 的原始行——矩阵表内部补齐 30 格，「未纳入项」只取显式登记的 n/a 行；
 * depsLeads（deps.json 的 leads，缺省空）在第 6 节未确认线索之后单列，不计入结论。
 * 报告里不写本机绝对路径与内部主机名：scope.projectRoot / credentialsFile 不渲染，目标 URL 例外。
 */
export function renderReportMarkdown({ scope, findings = [], conclusion, coverage = [], notDone = [], advice = [], notes = [], depsLeads = [], meta = {} } = {}) {
  const rows = Array.isArray(findings) ? findings : []
  const target = scope?.target ?? {}
  const auth = scope?.authorization ?? {}
  const database = scope?.database ?? {}
  const counts = countFindings(rows)
  const executionMode = rows.some(finding => finding?.status === 'fixed') ? '自动修复' : '只测不修（未修复）'
  const matrix = coverageMatrix({ checks: coverage })
  const unconfirmed = rows.filter(finding => finding?.status === 'unconfirmed')
  const excluded = rows.filter(finding => finding?.status === 'excluded')
  const fixed = rows.filter(finding => finding?.status === 'fixed')
  const deferred = rows.filter(finding => finding?.status === 'deferred')
  const findingsList = rows.filter(finding => finding?.status === 'finding')
  const notDoneList = Array.isArray(notDone) ? notDone : []
  const adviceList = Array.isArray(advice) ? advice : []
  const notesList = Array.isArray(notes) ? notes : []
  const leads = Array.isArray(depsLeads) ? depsLeads : []
  const reasons = Array.isArray(conclusion?.reasons) ? conclusion.reasons : []
  const lines = []

  lines.push(`# 安全报告（${meta?.runId ?? scope?.runId ?? ''}）`, '')
  lines.push(`- 生成时间：${meta?.generatedAt ?? '-'}；技能版本：${meta?.skillVersion ?? '-'}；轮次：${scope?.runId ?? meta?.runId ?? '-'}`, '')

  // 第 1 节：结论
  lines.push('## 1. 结论', '')
  lines.push(`- 结论：${conclusion?.level ?? '-'} ${conclusion?.verdict ?? '-'}`)
  lines.push(`- 执行模式：${executionMode}`)
  lines.push(`- 发现数（按级别）：Critical ${counts.Critical} / Major ${counts.Major} / Minor ${counts.Minor} / Info ${counts.Info}`)
  lines.push(`- 未执行 ${notDoneList.length} 项；未确认线索 ${unconfirmed.length} 条；已排除 ${excluded.length} 条；已修 ${fixed.length} 条；延后 ${deferred.length} 条`)
  lines.push(`- 原因：${reasons.length > 0 ? '' : '无'}`)
  for (const reason of reasons) lines.push(`  - ${reason}`)
  lines.push('')

  // 第 2 节：范围与环境（地址只留在本机报告里；scope.projectRoot / credentialsFile 不渲染）
  lines.push('## 2. 范围与环境', '')
  lines.push(`- 目标：来源 ${target.source ?? 'unknown'}；层级 ${target.tier ?? 'unknown'}；${tierTextOf(target)}；地址 ${target.url ?? '未知'}（目标地址只留在本机报告里，不进交付文档）`)
  lines.push(`- 环境模式：${target.environment ?? 'unknown'}；前端目标：${target.frontend === true ? '是' : '否'}`)
  const dbName = database.known === true ? `已知（${(Array.isArray(database.names) ? database.names : []).join('、') || '无名'}）` : '库名未确认'
  lines.push(`- 数据库：${dbName}；${database.isTest === true ? '测试库' : '非测试库'}`)
  lines.push(`- 模式：${scope?.mode ?? 'unknown'}`)
  const grant = auth.required === true ? (auth.granted === true ? '已授权' : '未授权') : '回环直连，未走两问'
  lines.push(`- 授权：${grant}；环境类型 ${auth.environmentType ?? 'unknown'}；开发库写类 ${auth.allowDevDbWrite === true ? '已放开' : '未放开'}${auth.productionAcknowledged === true ? '；生产已确认' : ''}`)
  if (isNonEmptyString(auth.statement)) lines.push(`- 生产声明（原样）：${auth.statement}`)
  const aliases = (Array.isArray(scope?.accounts) ? scope.accounts : []).map(account => account?.alias).filter(alias => typeof alias === 'string' && alias !== '')
  lines.push(`- 账号（只写别名）：${aliases.length > 0 ? aliases.join('、') : '无'}`)
  lines.push(`- 扫描器与版本：${scannersTextOf(meta)}`)
  lines.push(`- 未纳入项：${notInScopeText(coverage)}`)
  lines.push('')

  // 第 3 节：攻击面摘要（attack-surface.md 由 AI 写，脚本摘不了 → 占位或 meta 给的文本）
  lines.push('## 3. 攻击面摘要', '')
  lines.push(isNonEmptyString(meta?.attackSurface) ? meta.attackSurface : '（AI 补：端点数与分类、认证方案、配置事实、依赖清单规模——从 attack-surface.md 摘）', '')

  // 第 4 节：发现清单（按级别）；已修 / 延后单列一组、带 note，不算进未修的发现
  lines.push('## 4. 发现清单（按级别）', '')
  lines.push('以下未修的发现交回 flow-backend / flow-frontend 修复；修完重验受影响的发现，经 --conclusion-file 标 fixed。级别定义与修复方向按入口「级别与结论」与 report-format 第 1 节对照。', '')
  for (const level of SEVERITY_ORDER) {
    const group = findingsList.filter(finding => effectiveLevel(finding) === level)
    lines.push(`### ${level}（${group.length} 条）`, '')
    if (group.length === 0) lines.push('无。', '')
    for (const finding of group) lines.push(...findingLines(finding), '')
  }
  lines.push(`### 已修（${fixed.length} 条）`, '')
  if (fixed.length === 0) lines.push('无。', '')
  for (const finding of fixed) lines.push(`- **${finding.id}** ${finding.title ?? ''}——重验：${finding.fixedNote ?? ''}`, '')
  lines.push(`### 延后（${deferred.length} 条）`, '')
  if (deferred.length === 0) lines.push('无。', '')
  for (const finding of deferred) lines.push(`- **${finding.id}** ${finding.title ?? ''}——延后：${finding.deferredNote ?? ''}`, '')

  // 第 5 节：已排除的告警（附原因）
  lines.push('## 5. 已排除的告警（附原因）', '')
  if (excluded.length === 0) lines.push('无。', '')
  for (const finding of excluded) {
    lines.push(`- **${finding.id}** ${finding.title ?? ''}；端点 ${finding.endpoint ?? '-'}；原因：${finding.exclusionReason ?? ''}`)
  }
  lines.push('')

  // 第 6 节：覆盖矩阵 + 未执行 + 未确认线索 + 依赖线索（分诊前、不计入结论）+ 观察备注
  lines.push('## 6. 覆盖矩阵（OWASP Top 10 × 基线 / 扫描器 / AI 探测）', '')
  lines.push('| 类别 | 基线 | 扫描器 | AI 探测 |', '|---|---|---|---|')
  for (const area of AREAS) {
    const cells = BYS.map(by => matrixCell(matrix.find(cell => cell.area === area && cell.by === by) ?? { status: 'n/a', note: '' }))
    lines.push(`| ${area} ${AREA_NAMES[area]} | ${cells.join(' | ')} |`)
  }
  lines.push('')
  lines.push(`### 未执行（${notDoneList.length} 项）`, '')
  if (notDoneList.length === 0) lines.push('无。', '')
  for (const entry of notDoneList) lines.push(`- ${areaLabel(String(entry?.area ?? ''))}（${String(entry?.by ?? '')}）：${String(entry?.reason ?? '')}`)
  lines.push('')
  lines.push(`### 未确认线索（${unconfirmed.length} 条）`, '')
  if (unconfirmed.length === 0) lines.push('无。', '')
  for (const finding of unconfirmed) {
    const next = isNonEmptyString(finding.note) ? `；下一步：${finding.note}` : ''
    lines.push(`- **${finding.id}** ${finding.title ?? ''}；端点 ${finding.endpoint ?? '-'}；证据：${finding.evidence?.response ?? ''}${next}`)
  }
  lines.push('')
  if (leads.length > 0) {
    lines.push('### 依赖线索（分诊前、不计入结论）', '')
    for (const lead of leads) lines.push(`- [${lead?.ecosystem ?? '?'}] ${lead?.name ?? '?'}（${lead?.severity ?? '?'}）：${lead?.reason ?? ''}`)
    lines.push('')
  }
  lines.push(`### 观察备注（${notesList.length} 条）`, '')
  if (notesList.length === 0) lines.push('无。', '')
  for (const entry of notesList) lines.push(`- **${entry?.id ?? '-'}** ${entry?.note ?? ''}`)
  lines.push('')

  // 第 7 节：修复建议 / 修复过程 / 失败归因（按执行模式二选一，写法同 E2E 报告第 7 节）
  lines.push('## 7. 修复建议 / 修复过程 / 失败归因', '')
  lines.push(executionMode === '自动修复'
    ? '修复过程：修过的发现逐条写重验结果，并经 --conclusion-file 标 fixed；失败归因按三类写法（见 flow-test 的 fix-loop）。'
    : '修复建议如下（只测不修，未修复）；失败归因按三类写法（见 flow-test 的 fix-loop）。', '')
  lines.push(`### 加固建议（${adviceList.length} 条）`, '')
  if (adviceList.length === 0) lines.push('无。', '')
  for (const entry of adviceList) lines.push(`- **${entry?.id ?? '-'}** ${entry?.advice ?? ''}`)
  lines.push('')
  lines.push('### 残留清单', '')
  lines.push(isNonEmptyString(meta?.cleanupLeftovers) ? meta.cleanupLeftovers : '（cleanup 执行后摘 cleanup.md 的残留清单）', '')
  return lines.join('\n')
}

/**
 * 交给交付说明的安全结论（report-format 第 6 节的七行模板；没有的写「无」，没做的写明原因）。
 * coverage 传原始行（未纳入项只取显式登记的 n/a）；交付说明里不写目标地址、账号、令牌。
 */
export function renderDeliverySummary({ scope, conclusion, findings = [], coverage = [], notDone = [], meta = {} } = {}) {
  const rows = Array.isArray(findings) ? findings : []
  const counts = countFindings(rows)
  const target = scope?.target ?? {}
  const auth = scope?.authorization ?? {}
  const executionMode = rows.some(finding => finding?.status === 'fixed') ? '自动修复' : '只测不修（未修复）'
  const level = conclusion?.level ?? 'P3'
  let line1
  if (level === 'P0') line1 = `安全结论：阻断（P0：未修的 Critical ${counts.Critical} / Major ${counts.Major}）`
  else if (level === 'P1') line1 = `安全结论：未完成（P1：未执行 ${(Array.isArray(notDone) ? notDone : []).length} 项、未确认线索 ${counts.unconfirmed} 条）`
  else if (level === 'P2') line1 = `安全结论：有条件通过（P2：Minor ${counts.Minor}；延后 ${counts.deferred}）`
  else line1 = '安全结论：通过（P3）'
  const environment = target.environment === 'unknown' || target.environment === undefined || target.environment === null ? '未知' : String(target.environment)
  const database = scope?.database?.known === true && scope?.database?.isTest === true
    ? '测试库'
    : `非测试库（${auth.allowDevDbWrite === true ? '已放开写类' : '只读'}）`
  const recheck = [...new Set(rows.filter(finding => finding?.needsDeployRecheck === true).map(finding => String(finding.title ?? '')).filter(title => title !== ''))]
  return [
    line1,
    `执行模式：${executionMode}`,
    `目标与环境：${tierTextOf(target)}；${environment}；${database}；授权记录见报告第 2 节；轮次 ${scope?.runId ?? meta?.runId ?? '-'}`,
    `扫描器与版本：${scannersTextOf(meta)}`,
    `发现数：Critical ${counts.Critical} / Major ${counts.Major} / Minor ${counts.Minor} / Info ${counts.Info}；已排除 ${counts.excluded}；未确认线索 ${counts.unconfirmed}；已修 ${counts.fixed}；延后 ${counts.deferred}`,
    `未纳入项：${notInScopeText(coverage)}`,
    `需部署后复核：${recheck.length > 0 ? recheck.join('；') : '无'}`,
  ].join('\n')
}

/** scope 里本机绝对路径的字段（projectRoot、credentialsFile）不进交接产物 */
function scopeWithoutLocalPaths(scope) {
  if (scope === null || typeof scope !== 'object') return scope
  const { projectRoot, credentialsFile, ...rest } = scope
  return rest
}

/**
 * 落盘安全报告：security-report.md（七节渲染）与 security-report.json（report-format 第 5 节的形状：
 * meta / scope / conclusion / findings / coverage / deliverySummary——coverage 是补齐的 30 格矩阵，
 * scope 不带本机绝对路径）。deliverySummary 没给就按报告的输入现算。
 * @returns {{ md: string, json: string }} 两个文件的路径
 */
export function writeReport(dir, report, { writeFile = fs.writeFileSync } = {}) {
  const matrix = coverageMatrix({ checks: report?.coverage })
  const md = renderReportMarkdown(report ?? {})
  const deliverySummary = report?.deliverySummary ?? renderDeliverySummary({
    scope: report?.scope,
    conclusion: report?.conclusion,
    findings: report?.findings,
    coverage: report?.coverage,
    notDone: report?.notDone,
    meta: report?.meta,
  })
  const payload = {
    meta: report?.meta ?? {},
    scope: scopeWithoutLocalPaths(report?.scope),
    conclusion: report?.conclusion ?? { level: 'P3', verdict: '通过', reasons: [] },
    findings: Array.isArray(report?.findings) ? report.findings : [],
    coverage: matrix,
    deliverySummary,
  }
  const mdPath = path.join(String(dir ?? ''), 'security-report.md')
  const jsonPath = path.join(String(dir ?? ''), 'security-report.json')
  writeFile(mdPath, `${md}\n`, 'utf8')
  writeFile(jsonPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  return { md: mdPath, json: jsonPath }
}

/** 结论文件 statuses 值 → note 落进哪个字段（reportCommand 覆盖条目时用，别处不重复这份映射） */
export const CONCLUSION_NOTE_FIELD = CONCLUSION_NOTE_KEY
