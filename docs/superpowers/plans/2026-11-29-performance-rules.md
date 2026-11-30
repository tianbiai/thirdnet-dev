# 实施计划：thirdnet-fullstack 性能规范补齐

- 日期：2026-11-29 批准，2026-11-30 实施
- 对应设计：[2026-11-29-performance-rules-design.md](../specs/2026-11-29-performance-rules-design.md)
- 状态：已实施（结果见插件 CHANGELOG 3.1.0）

以下为批准时的计划原文。

---

# 性能规范补齐：接口调用、缓存决策、统计原生 SQL、异步批量写、请求路径

## Context（为什么做）

插件技能目前：(a) 没有任何「页面请求数 / 汇聚接口」规则；(b) 缓存只写了「怎么缓存」，没写「什么数据必须缓存」；(c) 前端性能规则只有防抖、防重复点击、错误去重；(d) `net-efcore-developer:17` 写「复杂分组用分组查询构建器，不要手拼 SQL」，与「统计优先原生 SQL」方向不一致；(e) 非关键写入的批量范式存在但没写成规则，且 `IBackgroundLogger` 被误写成批量记录器。

要覆盖的实际情况：首页仪表盘调用多、基础数据重复拉、后端反复查库、统计导出接口慢。**已确认方案：分散进现有技能**（不新增技能、不改钩子，技能数仍为 24）。

## 规则内容

**A. 前端加载**（权威源 `frontend-workflow`「接口调用与加载」）
1. 首页（`src/views/welcome/index.vue`）、仪表盘 / 工作台 / 概览类页面：进入所需业务数据由**一个汇聚接口**返回（Manager 端 `GET /api/manager/{module}/init` 或 `overview`；小程序 `POST /api/app/{module}/init`）。例外须写进该页 spec：数据已在 store、需独立刷新的区块、依赖交互产生的参数。`thirdnet-digital-twin` 生成的 3D 场景页豁免。
2. 互不依赖的请求并行（`Promise.all` / `allSettled`），各自 `.catch` 兜底；仅参数依赖时才串行。
3. store 已有的数据不再请求（`useAuthStore`、`useDict`）；同页同数据共享 Promise。
4. 列表靠服务端分页（`useCrudTable` 默认 20，`page_size` 上限 1000）；模板无虚拟滚动。
5. 定时 / 轮询默认不做；做了写进 spec，并在页面隐藏、`onDeactivated`、`onUnmounted` 时停止。
6. keep-alive 感知：`AdminLayout` 套了 `<keep-alive :max="10">`，切回刷新的数据放 `onActivated`。
7. 重型库按需加载（`useECharts`、`defineAsyncComponent`），不在 `main.ts` / `App.vue` / `layouts/` / `router/` 静态引入。

**B. 缓存决策**（权威源 `net-cache-use`「缓存决策：什么数据必须缓存」）

| 数据 | 结论 | 做法 |
|---|---|---|
| 引用数据（字典、配置、菜单、部门、权限、应用项…） | 必须缓存 | 复用内置缓存域；业务引用数据新建 `{Entity}Cache`，TTL 24h 档 |
| 同一请求内多次读取 | 必须请求级缓存 | `OperatorContext`（`AsyncMemo`） |
| 列表补充字段 | 必须批量 | 当页 id 一次 `GetMultiple` / `= ANY({0})` |
| 首页 / 仪表盘汇聚结果 | 必须缓存（短 TTL） | 整体一个 key，30 秒–5 分钟，key 按用户 / 部门范围隔离 |
| 读多写少的热点实体 | 应当缓存 | `{Entity}Cache` + 单 View 单 key |
| 统计 / 报表指标 | 应当预聚合 | 后台任务定时汇总（范本 `AppTrackAggregateJob`），请求读汇总表 |
| 强实时、写后须立即可见 | 不缓存或极短 TTL | `OnlineCache`、验证码 |
| 低频页面一次性查询 | 不要求 | `AsNoTracking` + 投影 + `ToPageListAsync` |

另写明：缓存穿透（`GetSingle` 回源得 null 不缓存，可能不存在且高频查询的键照 `ConfigCache` 用非 null 哨兵值；Reader 在 `GetSingle` 返回 null 时回源）；并行注意（各任务不得共用同一 `DbContext`；`DeptCache` 祖先链解析不支持并发触发，保持串行）。

**C. 汇聚接口写法**（权威源 `net-api-developer`）：`GET …/init` + `[PermissionAuthorize]`，返回 `{Module}{Action}ManagerMap`；互不依赖的数据 `Task.WhenAll` 并行；缓存类在 Cache 工程（不引用业务 Database），聚合查询只能用 `CacheDbContext` + `SqlQueryRaw`。

**D. 统计与复杂查询：优先原生 SQL**（权威源 `net-efcore-developer` 同名短节 + `dbcontext-and-queries.md` 选型表）
- 聚合与复杂计算在数据库内一次算完。禁止对未限制行数的数据集 `ToListAsync()` 后在内存 `GroupBy` / `Sum` / `Count` / `Distinct`，或先拉全表再内存过滤（已由分页 / 当页 id / 小表字典限定的集合不在此列）。
- 选型：简单 CRUD / 分页 → LINQ；能完整翻译的单表聚合 → LINQ 或原生 SQL；统计类（日期分桶、时区换算、`COUNT(DISTINCT)`、窗口函数、`FILTER`、多表 JOIN 聚合、递归）→ 原生 SQL `db.Database.SqlQueryRaw<Row>(sql, 参数…)`（范本 `AppTrackSqlDialect` + `GetTrendAsync` / `GetHourlyActiveAsync`）；运行时动态多维分组 → 分组查询构建器生成片段与参数，再包成原生 SQL；在库多步写 → 单语句 CTE。
- 写法约束：参数化（`{0}` 占位或内插 `SqlQuery` / `ExecuteSql`；`SqlQueryRaw($@"…{id}")` 禁止）、`admin.` 前缀、枚举 `{(int)枚举}` 内插、`FROM (SELECT …)` 必须带别名、行 POCO 属性与列别名 snake_case 对齐、SQL 文本集中到方言 / 常量类、过滤与连接列有索引、上线前 `EXPLAIN (ANALYZE, BUFFERS)`。

**E. 非关键写入：异步批量落库**（权威源 `net-background-job` 同名小节）
- 适用：日志、操作记录、埋点、心跳、审计、行为轨迹——允许延迟落库、丢失不影响业务。不得在请求路径内逐条 `INSERT`。
- 范式（照模板的生产者-消费者）：请求内只调用 Singleton 上的入队方法 → 进程内缓冲（设上限，溢出丢弃）→ `BackgroundRunner` 每 30 秒整批 `IDbAsyncBulk.CopyToServer` → 重写 `StopAsync` 停机时写完剩余 → 三行注册（Singleton + 接口转发 + HostedService）。插入 POCO 不含自增 `id` 与数据库默认值列，枚举列用 `int`。范本 `DatabaseOperLogLogger`、`AppTrackWriter`。
- 不适用：业务主数据、须写后立即可见或参与事务的数据。
- 更正：框架 `IBackgroundLogger` / `DatabaseBackgroundLogger` 是后台任务自身运行日志（每次调用写一行 `BackgroundLog`），不是批量通道。

**F. 请求路径之外**（权威源 `net-background-job`）：超 1000 行的写入 / 导入 / 同步、循环调用外部接口、请求时全表现算统计，必须移交后台任务 / 预聚合。模板无「导出任务」基建（只有 `common/download`），需要时在 spec 写明方案并经用户确认。

## 实施步骤

0. 设计文档与计划存档。
1. `frontend-workflow`（2.9.1 → 2.10.0）：SKILL.md 规则 A + 校验清单 + 页面规格填写项；`page-spec-template.md`「加载与性能」；新建 `page-loading-examples.md`；`tech-stack-and-templates.md` 登记。
2. `admin-template-setup`（1.5.1 → 1.6.0）：关键原则指针；`frontend-template-structure.md:182` 欢迎页描述更正。
3. `backend-workflow`（1.5.2 → 1.6.0）：功能开发流程第 3 步；路由表与检查清单；速查表加 5 行；校验清单加 6 项；`project-spec-template.md`「性能优化」重写。
4. `net-cache-use`（1.1.2 → 1.2.0）：description 与关键词；新增「缓存决策」；审查清单加 4 项；`admin-cache-domains.md` TTL 表加档位。
5. `net-efcore-developer`（1.2.5 → 1.3.0，须 < 500 行）：改写第 17 行；新增短节「统计与复杂查询：优先原生 SQL」；分组查询构建器首句对齐；参考文件索引；`dbcontext-and-queries.md` 选型表与范例。
6. `net-api-developer`（1.5.1 → 1.6.0）：核心模式第 6 条汇聚接口；第 3、4 条补充；审查清单「查询性能」；`controller-service-examples.md`「汇聚接口」示例。
7. `net-background-job`（1.0.2 → 1.1.0）：「请求路径之外」；「非关键写入：异步批量落库」；更正 `IBackgroundLogger` 描述；「Admin 内置后台任务」补全。
8. `uniapp-template-setup`（1.0.2 → 1.1.0）：小程序页面指南加聚合接口一条。
9. `fullstack-review`（1.5.2 → 1.6.0）：SKILL.md 维度表、Major 例子、已知例外第 6 条；`review-rules.md` A5 / A7 / B5 / E 重组（E1–E3）/ 速查钉 5 条 Major；`report-format.md` 两个审查者 prompt。
10. 同步与版本：协调技能、`plugin.json` 3.1.0、`marketplace.json` 3.1.0 / 0.92.0、插件 README、根 `CLAUDE.md`、根 `README.md`、CHANGELOG `## 3.1.0`。
11. 验证：`node scripts/check-layout.mjs`；两套 `node --test`；SKILL.md < 500 行、LF、无「自包含」；审查行来源核对；模板事实核对；人工推演四个样本。

## 我的取舍（批准时已列出，详见设计文档 §9）

「负责操作」按「复杂操作」理解；原「不要手拼 SQL」改写为选型表；「非关键」的判定标准；版本 3.1.0；首页 1 个业务接口为硬规则；钉 5 条 Major；聚合结果 TTL 为新增档位；数字孪生场景页豁免；存量不阻断；不改合规门路由；ZCode 下 Stop 收尾门不自动生效。
