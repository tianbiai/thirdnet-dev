// ============================================================================
// sec-severity.mjs — 级别映射的唯一代码出处：类型键 → 候选级别、扫描器原始级别 → 候选级别
// ============================================================================
// references/report-format.md 第 1 节的两张表在这里落成常量：基线判定（sec-baseline-probes）、报告
// （Task 12 的 sec-report）与扫描器接入都从这里取级别，别处不再写级别字面量。级别都是候选级别——
// 复现验证后按入口的四条定义定性成 Finding.severity，与 flow-review 的级别定义对照一次。
// ============================================================================

/** 问题类型 → 候选级别（report-format.md 第 1 节第一张表，逐项照抄） */
export const TYPE_SEVERITY = Object.freeze({
  'idor-write': 'Major',
  'idor-read': 'Major',
  sqli: 'Critical',
  'stored-xss': 'Critical',
  'reflected-xss': 'Major',
  ssrf: 'Critical',
  'open-redirect': 'Minor',
  'auth-bypass': 'Critical',
  'info-leak': 'Minor',
  'missing-header': 'Minor',
  'version-disclosure': 'Minor',
  'cors-reflection': 'Major',
  'trace-enabled': 'Minor',
  exposure: 'Minor',
  'dep-high': 'Major',
  'dep-critical': 'Major',
  'secret-field': 'Critical',
  'https-redirect': 'Minor',
})

/** 扫描器原始级别 → 候选级别（report-format.md 第 1 节第二张表；ZAP 与 nuclei 共用一张） */
export const SCANNER_SEVERITY = Object.freeze({
  Critical: 'Critical',
  High: 'Major',
  Medium: 'Minor',
  Low: 'Info',
  Informational: 'Info',
  Unknown: 'Info',
})

/**
 * 候选级别（report-format.md 第 1 节定的取候选顺序）：类型键对得上 → 查 TYPE_SEVERITY；对不上 →
 * 按原始级别查 SCANNER_SEVERITY（原始级别不分大小写）；都没有 → 'Info'。
 * 类型不是字符串、键认不出都当「对不上」。
 * @returns {'Critical'|'Major'|'Minor'|'Info'}
 */
export function proposeSeverity({ type, rawSeverity } = {}) {
  if (typeof type === 'string' && Object.prototype.hasOwnProperty.call(TYPE_SEVERITY, type)) return TYPE_SEVERITY[type]
  if (typeof rawSeverity === 'string') {
    const wanted = rawSeverity.toLowerCase()
    const key = Object.keys(SCANNER_SEVERITY).find(candidate => candidate.toLowerCase() === wanted)
    if (key) return SCANNER_SEVERITY[key]
  }
  return 'Info'
}
