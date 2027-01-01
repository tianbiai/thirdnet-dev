// ============================================================================
// 安全用例对账库类型声明 — 供 TypeScript 侧引用 security-ledger-lib.mjs
// ============================================================================
// 与 security-ledger-lib.mjs 保持一致：改签名时同步更新本文件。
// ============================================================================

/** 项目的登记行（permission-matrix.mjs 的 PROJECT_MATRIX_ROWS 一项）：对账只读 method 与 path，其余字段原样带过 */
export interface PermissionMatrixRow {
  domain?: string
  method?: string
  path?: string
  kind?: string
  /** 项目自行扩展的字段（codes、probe 等）原样保留 */
  [field: string]: unknown
}

/** [越权] 标签：spec 用例标题里抽出的每一行 */
export interface IdorTag {
  /** 用例的 BIZ 编号 */
  id: string
  method: string
  path: string
  /** 所在 spec 文件名（相对 business/；minigram/ 下的带子目录前缀） */
  file: string
}

/** 对账表一行（security-matrix.mjs 的 SECURITY_MATRIX 一项） */
export interface SecurityMatrixRow {
  method: string
  path: string
  /** 三态：idor = 要有 [越权] 用例；body = 请求体 ID 端点，同样要有用例；none = {id} 不属任何人。缺省按 idor */
  verdict?: 'idor' | 'body' | 'none'
  /** verdict: 'none' 必写：说明 {id} 为什么不属任何人 */
  reason?: string
}

/** parseSecurityMatrix 的产出：verdict 已按缺省补全 */
export type ParsedSecurityMatrixRow = SecurityMatrixRow & { verdict: 'idor' | 'body' | 'none' }

/** 对账四桶（桶内都去重、按出现顺序） */
export interface LedgerDiff {
  /** 对账表标了 idor / body、却没有对应 [越权] 标签用例的行 */
  missing: Array<{ method: string; path: string }>
  /** 登记行 path 带 {id}、没在对账表登记的候选端点 */
  unlabeled: Array<{ method: string; path: string }>
  /** 标签在、但用例体（标题之后）没有断言 403 / 404 的用例 */
  noExpect: Array<{ id: string; file: string }>
  /** 标了 none 却没写 reason 的行 */
  noReason: Array<{ method: string; path: string }>
}

/** [越权] 标签的形态：BIZ 编号 + 可选的一个冒号 + [越权] + GET / POST + 路径 */
export declare const IDOR_TAG: RegExp

/** 从 spec 文本集合（key 是文件名，可带 minigram/ 这样的子目录前缀）里抽出全部 [越权] 标签，按出现顺序；同一标签出现两次就两条 */
export declare function extractIdorTags(specTexts: Record<string, string>): IdorTag[]

/** 候选端点：登记行里 path 带 {id} 的（请求体 ID 端点登记行里看不出来，由对账表以 verdict: 'body' 手工登记） */
export declare function idorCandidates(permissionRows: ReadonlyArray<PermissionMatrixRow>): Array<{ method: string; path: string }>

/** 权限矩阵文件源码 → 登记行数组：逐处取 domain / method / path / kind 四个字面量（其余字段不取） */
export declare function parsePermissionRows(text: string): Array<{ domain: string; method: string; path: string; kind: string }>

/** security-matrix.mjs 源码 → 对账表行：定位 SECURITY_MATRIX = [ 的数组字面量逐段解析；verdict 缺省按 idor */
export declare function parseSecurityMatrix(text: string): ParsedSecurityMatrixRow[]

/**
 * 对账：登记行 path 带 {id} 的候选与对账表、spec 标签三方比对，差异分四桶。
 * @param input.permissionRows 项目登记行（loadPermissionRows 或 parsePermissionRows 的产出）
 * @param input.matrix 对账表（security-matrix.mjs 的 SECURITY_MATRIX）
 * @param input.specTexts spec 文本集合（key 是文件名，可带子目录前缀）
 */
export declare function ledgerDiff(input: {
  permissionRows: ReadonlyArray<PermissionMatrixRow>
  matrix: ReadonlyArray<SecurityMatrixRow>
  specTexts: Record<string, string>
}): LedgerDiff

/** 用例骨架标题：对账差异里给的可照抄形态（<模块> / NNN 由项目替换成实际值） */
export declare function sampleTitle(row: { method: string; path: string }): string

/** 把对账四桶渲染成给人看的差异清单；无差异为空串，有差异给可照抄的骨架与修法提示 */
export declare function describeLedgerDiff(diff?: LedgerDiff): string

/**
 * 运行时加载项目的 permission-matrix.mjs（dir 下的 PROJECT_MATRIX_ROWS）：这份文件归项目 / 模板、没有
 * 同名 .d.mts，TS 用例不静态 import 它（strict tsconfig 无 allowJs 时静态导 .mjs 记 TS7016），改在这里
 * 动态加载。文件缺失返回空数组；文件在但没有导出 PROJECT_MATRIX_ROWS 数组则抛 Error——对账不放行
 */
export declare function loadPermissionRows(dir: string): Promise<PermissionMatrixRow[]>
