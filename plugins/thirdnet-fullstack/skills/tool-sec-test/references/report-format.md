# 安全报告格式与级别映射（report-format）

第 6–7 步用：级别映射表、结论口径、七节结构、覆盖矩阵、三份数据文件的形状，以及交给交付说明的安全结论。四级的定义在入口「级别与结论」，这里不重复；**类型 → 级别的映射只在本文第 1 节**，别处都指向它。

## 1. 级别映射表

这张表是级别的**唯一出处**：基线探针的默认级别、依赖漏洞、扫描器的候选级别都查它（[baseline](baseline.md) 各探针只给类型键）。级别都是**候选级别**——复现验证后按入口的四条定义定性（`Finding.severity`），并与 `flow-review` 的级别定义对照一次，避免同一问题两边不同级。取候选的顺序：类型键对得上 → 查下表；对不上 → 按原始级别映射；都没有 → `Info`。

**问题类型 → 级别**（`TYPE_SEVERITY`）

| 类型键 | 典型来源 | 级别 |
|---|---|---|
| `idor-write` | 改删他人的对象（乙 × 甲的 `SEC_` 对象成功；需已登录普通用户） | Major |
| `idor-read` | 读 / 导出他人的数据 | Major |
| `sqli` | SQL 注入（AI 探测、ZAP） | Critical |
| `stored-xss` | 存储型 XSS（接口 + DOM 都证实） | Critical |
| `reflected-xss` | 反射型 XSS | Major |
| `ssrf` | 接受 URL 的端点替客户端请求内网 | Critical |
| `open-redirect` | 重定向参数指向外部域名 | Minor |
| `auth-bypass` | B06；受保护端点无令牌可用 | Critical |
| `info-leak` | B05 报错细节、AI 探测的敏感信息 | Minor |
| `missing-header` | B01 缺安全响应头 | Minor |
| `version-disclosure` | B01 `Server` / `X-Powered-By` 带版本 | Minor |
| `cors-reflection` | B03 回显任意源 | Major |
| `trace-enabled` | B02 TRACE 可用 | Minor |
| `exposure` | B04 暴露面 | Minor |
| `dep-high` | D01 prod 依赖 high（分诊前的候选） | Major |
| `dep-critical` | D01 prod 依赖 critical（分诊前的候选，不因原始级别升级） | Major |
| `secret-field` | B07 响应里带口令哈希 / 盐 | Critical |
| `https-redirect` | B08 HTTP 不跳 HTTPS | Minor |

依赖漏洞另有可达性分诊（`baseline.md` D01）：表里是分诊前的候选，确认可达后按表定级，不可达降为线索。加固建议（B01 JSON 缺其余头、B03 `*` 无凭据这类）不进发现。

**扫描器原始级别 → 候选级别**

| 来源 | 原始级别 | 候选级别 |
|---|---|---|
| ZAP | High | Major |
| ZAP | Medium | Minor |
| ZAP | Low / Informational | Info |
| nuclei | Critical | Critical |
| nuclei | High | Major |
| nuclei | Medium | Minor |
| nuclei | Low / Info | Info |

扫描器候选的 `type` 先放适配器的类别名：恰好是本表类型键的（`sqli`、`open-redirect`）按类型键取，其余（`xss`、`rfi` 这类没有同名键的）按原始级别取，复现验证时由 AI 归到类型键定稿；置信度低的直接进「未确认线索」（细节在 `scanners.md`）。

## 2. 结论 P0–P3

`report` 子命令按下面的顺序算，先命中先定：

| 顺序 | 条件 | 结论 |
|---|---|---|
| 1 | 有**未修的**发现——`status: 'finding'`、`verified: true`、级别 Critical 或 Major（`fixed` / `deferred` 的不算） | **P0 阻断** |
| 2 | 没有阻断项，但有未执行（覆盖矩阵 `not_done`、扫描器未完成）或有未确认线索 | **P1 未完成** |
| 3 | 只有 Minor，或剩下的都是 `deferred`（用户同意延后） | **P2 有条件通过** |
| 4 | 以上都没有 | **P3 通过** |

- **P1 = 未完成**：有未执行 / 未确认就不出「通过」也不出「有条件通过」，把缺的补齐后重跑 `report` 再出结论。未确认线索要么复现成发现、要么排除并写原因，不能留在报告里当结论。
- Info 与「已排除」不影响结论；`fixed` 不算阻断、也不进 P2；有 `deferred` 就至少是 P2。
- 只测不修时结论注明「未修复」。
- **已修 / 延后怎么记**：修复闭环里重验通过的发现标 `fixed`（带 `fixedNote`：修复后同一请求的结果），用户同意延后的标 `deferred`（带 `deferredNote`：同意延后的原话与日期）——都由 AI 写进 `--conclusion-file`，`report` 读它覆盖 `findings.json` 里对应条目的 `status` 与 note：

  ```json
  {
    "statuses": { "<findingId>": "fixed", "<另一个 id>": "deferred", "<第三个 id>": "excluded" },
    "notes": { "<findingId>": "<重验证据>", "<另一个 id>": "<同意延后的原话与日期>", "<第三个 id>": "<排除的原因>" }
  }
  ```

  `statuses` 的值只有 `fixed` / `deferred` / `excluded`（note 分别落 `fixedNote` / `deferredNote` / `exclusionReason`；`excluded` 用于验证时排除候选）；id 在 `findings.json` 里找不到 → 退出 2 并列出。已修 / 延后的条目在报告「发现清单」里单列一组、带 note；之后重跑 `report`，结论按上表重新算。
- P0 写成「谁、做什么之后可以解除」（同 E2E 报告的写法），P1 写缺什么，不写「有发现」了事。
- 「未完成」不等于「没有发现」：P1 的报告同样列出已有发现；扫描器超时、未认证、没扫到端点的轮次标「未完成」，不写成「扫描完成、0 发现」。

## 3. 报告七节

`report` 渲染骨架与数据，AI 补结论、建议与归因。数字只从 `findings.json` / `coverage.json` 取，不凭记忆、不估。

1. **结论**：P0–P3 与结论词、执行模式（自动修复 / 只测不修（未修复））、发现数按级别、未执行数与未确认线索数、已修 / 延后数；P0 写解除条件，P1 写缺什么。
2. **范围与环境**：目标来源与环境模式（地址只留在本机报告里，不进交付文档）、授权记录（两问的回答、生产声明**原样**、开发库写类是否放开）、是否测试库（库名未确认也写）、账号类型（甲乙跨部门 / 低权限有无——只写别名）、扫描器与版本、未纳入项（逐项原因：缺跨部门账号、扫描器不可用、Playwright 缺失、初始账号未自动探测、A08 未覆盖……）。
3. **攻击面摘要**：从 `attack-surface.md` 摘——端点数与分类、认证方案、配置事实、依赖清单规模。
4. **发现清单（按级别）**：Critical → Major → Minor → Info。每条：编号、类型键、端点、脱敏的请求 / 响应证据、复现步骤、环境标注（「生产须关闭，核对配置」「需部署后复核」）、修复方向（交回 `flow-backend` / `flow-frontend`）。可附 CVSS 3.1 向量。**已修 / 延后的单列一组**，各带 note（重验证据 / 延后原话与日期），不算进未修的发现。
5. **已排除的告警（附原因）**：扫描器、基线、AI 候选里被排除的——告警名、端点、原因（对照 spec「设计如此」、环境原因、复现不成立）。
6. **覆盖矩阵**：OWASP Top 10 × {基线, 扫描器, AI 探测}，每格做了 / 没做及原因 / 不适用（第 4 节）；矩阵后列**未执行**与**未确认线索**（每条：是什么、卡在哪、需要什么才能确认），另有**依赖线索**（`deps.json` 的线索，分诊前、不计入结论）与**观察备注**（`baseline.json` 的备注）两个子段。
7. **修复建议 / 修复过程 / 失败归因**：按执行模式二选一，写法同 E2E 报告第 7 节（三类归因见 `flow-test` 的 [fix-loop](../../flow-test/references/fix-loop.md)）；修过的逐条写重验结果，并经 `--conclusion-file` 标 `fixed`；加固建议单列；末尾摘 `cleanup.md` 的残留清单。

报告里不得有凭据、令牌、内网地址（`audit.jsonl` 与证据都经脱敏）。

## 4. 覆盖矩阵

`coverage.json` 是数组，每项一行：

```js
{ id?, area, by, status: 'done' | 'not_done' | 'n/a', note }
```

- `id`：可省；脚本写的行带它（基线行是探针号 `B01`–`B08`、`D01`），AI 追加的行可以没有。
- `area`：OWASP 编号 `A01`–`A10`；`'all'` 留给扫描器整体（接入后的 `scan` 写「本轮扫描器跑完没有」）。
- `by`：`baseline` / `scanner` / `ai`。
- `status` 与 `note`：

| `status` | 含义 | note 写什么 | 对结论 |
|---|---|---|---|
| `done` | 做了 | 做了什么、范围到哪（如「只查 HTTP→HTTPS 与敏感字段」） | — |
| `not_done` | 清单内该做、这轮没做成 | 原因：缺跨部门账号、扫描器不可用、超时、端点不可达、Playwright 缺失 | 进「未执行」→ P1 |
| `n/a` | 不适用或不在本技能范围 | 哪一种：端点形态不涉及 / 非目标 / 归别的技能 | 不进「未执行」；但必须出现在第 2 节「未纳入项」与交付说明 |

**没写的格不是 `n/a`**。十类 × 三种手段没登记的格由 `report` 补齐：AI 行补 `not_done`（note「未登记」）——漏做的检查必须触发 P1，不许被「不适用」盖过去；只有基线 / 扫描器行按「该手段不涉及此类」补 `n/a`。AI 行要记 `n/a`（如 A08 本技能未覆盖、没有接受 URL 的端点）就显式登记并写明原因。`report` 读 `coverage.json` 时把 `status === 'not_done'` 的条目换算成结论的「未执行」（`{ area, by, reason: note }`）。基线各探针的落点与已知弱覆盖的记法见 [baseline](baseline.md) 与 [pentest-checklist](pentest-checklist.md)。渲染成表：

| 类别 | 基线 | 扫描器 | AI 探测 |
|---|---|---|---|
| A01 失效的访问控制 | 做了（B06） | 没做：扫描器不可用 | 做了（越权、批量赋值）；垂直越权未执行：缺低权限账号 |
| A07 身份识别和认证失败 | —（基线不涉及） | — | 没做：未登记 |
| A08 软件和数据完整性失效 | —（基线不涉及） | — | 不在本技能范围（归 `flow-review`） |

## 5. 数据文件形状

`findings.json`、`coverage.json`、`security-report.json` 同在运行目录。字段名与脚本一致，报告与 `flow-review` 都按它读。

```js
// findings.json：Finding[]，各组靠 status 区分（发现 / 已排除 / 未确认线索 / 已修 / 延后）；baseline / deps / 扫描器各按 source 整组替换（幂等），AI 的由 AI 在验证时改写
Finding = {
  id,                       // 编号
  source: 'baseline'|'deps'|'zap'|'nuclei'|'ai',
  type,                     // 级别映射表的类型键；扫描器候选先放适配器的类别名
  category,                 // OWASP 编号 A01–A10
  title, endpoint,          // endpoint 形如 'POST /api/manager/…'（扫描器候选只有路径、无方法），路由参数保持 {id}
  evidence: { request, response },   // 已脱敏
  proposedSeverity,         // 候选级别：'Critical'|'Major'|'Minor'|'Info'
  verified: boolean,        // 发现必须为 true（基线为 true：请求 / 响应即复现）
  status: 'finding'|'excluded'|'unconfirmed'|'fixed'|'deferred',
  severity,                 // 定稿级别：复现验证后填，取值同 proposedSeverity
  steps,                    // 复现步骤（finding 才有）
  exclusionReason,          // excluded 才有
  fixedNote,                // fixed 才有：重验证据（修复后同一请求的结果）
  deferredNote,             // deferred 才有：用户同意延后的原话与日期
  needsDeployRecheck,       // 环境标注：「需部署后复核」
  environmentNote           // 环境标注：「生产须关闭，核对配置」等
}
```

`report` 渲染前校验：`status: 'finding'` 的必须 `verified: true`、级别在四级之内、证据非空——不过就退出 2 并列出错误。

```js
// security-report.json：tool-sec-test 的唯一交接产物，flow-review 读它把未修的 Critical / Major 并入审查报告（级别沿用、注明来源）
SecurityReport = {
  meta,                     // runId、生成时间、技能版本
  scope,                    // scope.json 去掉 projectRoot 与 credentialsFile（报告不带本机路径；目标 URL 保留）
  conclusion: { level: 'P0'|'P1'|'P2'|'P3', verdict, reasons: string[] },
  findings: Finding[],      // 与 findings.json 相同（含已修 / 延后的条目与 note）
  coverage: Coverage[],     // 与 coverage.json 相同（已补齐十类 × 三种手段）
  deliverySummary           // 交给交付说明的安全结论（第 6 节的文本）
}
```

`review-report.md` 只有 `flow-review` 一个写者，本技能不碰。

## 6. 交给交付说明的安全结论

`flow-deliver`「交付说明」的安全结论一项，从报告第 1、2、6 节摘，七项列齐（没有的写「无」，没做的写明原因）：

```
安全结论：阻断（P0：未修的 Critical N / Major N）| 未完成（P1：未执行 N 项、未确认线索 N 条）| 有条件通过（P2：Minor N；延后 N）| 通过（P3）
执行模式：自动修复 | 只测不修（未修复）
目标与环境：<本机回环直连 | 非回环·测试 | …>；<Development | Production | 未知>；<测试库 | 非测试库（只读 / 已放开写类）>；授权记录见报告第 2 节；轮次 <runId>
扫描器与版本：<ZAP <版本>：完成 | 未完成（原因）| 未安装；nuclei <版本>：…>；都没跑写「无（AI 探测与基线照跑）」
发现数：Critical N / Major N / Minor N / Info N；已排除 N；未确认线索 N；已修 N；延后 N
未纳入项：<缺跨部门账号 → 水平越权未执行；扫描器不可用；页面渲染未验证（Playwright 缺失）；初始账号未自动探测；A08 本技能未覆盖>
需部署后复核：<安全响应头（反向代理）；帮助页 / 详细报错页生产是否关闭；HTTP→HTTPS；TLS 配置>
```

交付说明里不写目标地址、账号、令牌；环境相关的结论（「需部署后复核」「生产须关闭」）原样带上，由部署后的人核对。
