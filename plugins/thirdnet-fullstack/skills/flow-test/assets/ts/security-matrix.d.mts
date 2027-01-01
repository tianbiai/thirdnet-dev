// ============================================================================
// 安全用例对账表类型声明 — 供 TypeScript 侧引用 security-matrix.mjs
// ============================================================================
// 与 security-matrix.mjs 保持一致：只加行不用改本文件，改行结构（字段）时同步更新。
// ============================================================================

/** 对账表一行：verdict 缺省按 idor（对账库解析时补全），none 必须带 reason 说明 {id} 为什么不属任何人 */
export interface SecurityMatrixRow {
  method: string
  path: string
  verdict?: 'idor' | 'body' | 'none'
  reason?: string
}

/** 安全用例对账表（归项目所有，随端点登记维护） */
export declare const SECURITY_MATRIX: readonly SecurityMatrixRow[]
