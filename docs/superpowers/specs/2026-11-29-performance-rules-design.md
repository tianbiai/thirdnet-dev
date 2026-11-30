# 设计：thirdnet-fullstack 性能规范补齐（接口调用、缓存决策、统计原生 SQL、异步批量写、请求路径）

- 日期：2026-11-29
- 状态：**已确认（2026-11-29），已实施（2026-11-30）**——经 brainstorming 对话确认出发点与方案、独立复核（实施者视角）后定稿，计划已批准。未做安装验证（与前几个版本一致）。
- 基线：分支 `main`（工作区含尚未提交的 3.0.2），插件 3.0.2 → 3.1.0，清单 0.91.0 → 0.92.0
- 规模：修改 9 个规则所在技能 + 协调技能，共 21 个技能内文件；另改 6 个仓库级文件（`plugin.json`、`marketplace.json`、插件 README、CHANGELOG、根 `CLAUDE.md`、根 `README.md`）。新建 1 个技能参考文档（`frontend-workflow/references/page-loading-examples.md`）；不改 `hooks/`、`scripts/`、`agents/`

## 1. 意图

插件技能指导 AI 在「Vue 3 + Element Plus 管理后台模板 + .NET 10 微服务模板」上写代码。需求方提出插件应有性能要求，并点名三条：页面尽量少调接口（尤其首页，尽量用一个汇聚接口一次取回）；尽量通过缓存减少数据库访问；其他提升性能的规则。对话中又补两条：统计类查询与复杂操作尽量用原生 SQL；日志等非关键数据的插入尽量经异步任务批量执行。

调研结论（§2.1）：第 ① 条完全没有；第 ② 条只写了「怎么缓存」没写「什么必须缓存」；第 ③ 条数据库侧较全、前端很薄；两条新增规则在模板里有现成范式但没写成规则，其中「原生 SQL」一条还与技能里一句旧话方向不一致。

已由需求方明确的决定：

1. 规则**分散进现有技能**，不新增独立技能。
2. 要覆盖四类实际问题：首页 / 仪表盘调用多、基础数据重复拉、后端反复查库、统计 / 导出接口慢。
3. 三种出发点同时成立：规范补齐、收尾审查能拦住问题、贴近实际项目先例。

其余取舍由我做出，列在 §9，请过目。

## 2. 现状（2026-11-29 调研）

### 2.1 插件侧

| 要求 | 现状 |
|------|------|
| 页面请求数 / 汇聚接口 | 没有任何规则。「汇聚」「聚合接口」「合并请求」零命中；唯一相关的是小程序模板 `home/init` 的事实描述。审查「E. 性能」8 行里没有对应检查项 |
| 用缓存减少查库 | `net-cache-use` 对键、TTL、失效、11 个内置缓存域写得细，但通篇把缓存定性为「按需」；没有「什么数据必须缓存」的判断标准，也没把减少查库写成目的 |
| 其他性能规则 | 数据库侧（索引、N+1、`AsNoTracking`、分页、批量写、CTE）较全且进了审查，3 条钉 Major；前端只有防抖、防重复点击、错误提示去重 |
| 统计优先原生 SQL | `net-efcore-developer/SKILL.md:17` 写「复杂的分组/聚合/动态条件查询，框架提供分组查询构建器，不要手拼 SQL 字符串」；同一技能的 CTE 一节又要求在库多步操作用原生 SQL |
| 非关键写入异步批量 | 范式（`DatabaseOperLogLogger`、`AppTrackWriter`）只在 DI 片段里出现过，没有「何时必须这样做」的规则；`IBackgroundLogger` 被描述成「后台批量日志记录器（用于操作日志等批量写入场景）」，与源码不符（§2.2） |

### 2.2 模板侧事实（规则引用的事实及其出处）

模板源码仓库：`E:/VibeCoding/thirdnet/ThirdNet.AI/`（分支 `feature/app-auth`）。下表每一条都对照源码核过，规则正文不得超出这张表。

**前端**（`frontend/create-thirdnet-admin/template/src/`）

| 事实 | 出处 |
|------|------|
| 首页是 `views/welcome/index.vue`（路由 `/welcome`），不调用任何业务接口：只 import store 与工具函数，统计卡 computed 自 `authStore` | `views/welcome/index.vue:7-13`；`router/dynamic.ts:165-172` |
| 登录后一次 `GET /api/manager/auth/info` 取回 user + roles + permissions + menus + 3 个配置值；`loadUserInfo` 用共享的 `loadingPromise` 防并发重复请求，已加载则跳过 | `stores/auth.ts:77-78`、`:112-114` |
| 枚举字典按 dict_type 幂等缓存 + inflight 并发去重，登出清空；`useDict` 基于它 | `stores/dict.ts:24-52`；`composables/useDict.ts:35` |
| `<keep-alive :max="10">` 包住所有内容路由，key 为 `route.path`；模板内无任何 `onActivated` / `onDeactivated` 用法 | `layouts/AdminLayout.vue:127-129` |
| `useCrudTable`：默认 pageSize 20、搜索防抖 300ms、`onMounted` 自动加载 | `composables/useCrudTable.ts:86`、`:116-119`、`:153` |
| `useHeartbeat`：`visibilitychange` 时可见即发；`setInterval` 定时 | `composables/useHeartbeat.ts:42-56` |
| `useECharts`：从 `echarts/core` 按需注册、惰性 init、卸载 dispose | `composables/useECharts.ts:10-17` |
| `RichTextEditor.vue` 用 `defineAsyncComponent(() => import(...))`，编辑器库落独立 chunk | `components/RichTextEditor.vue:13-16` |
| 视图经 `import.meta.glob('@/views/**/*.vue')` 按菜单懒加载 | `utils/componentModules.ts:20` |
| 请求层无取消、无去重、无重试（仅 401 单飞刷新）；失败由 adapter 统一 toast（`grouping: true`） | `api/adapter.web.ts:150`、`:161` |
| 没有虚拟滚动组件；`vite.config.ts` 无 `manualChunks` | 全目录检索为空 |
| 反例：数据分析页 `onMounted` 串行 await 5 个请求（受保护的内置模块，不改） | `views/app/analytics/index.vue:331-340` |

**后端**（`backend/src/Admin/ThirdNetVibe.Admin.APIService/`、`backend/src/Tools/`、`backend/Library/`）

| 事实 | 出处 |
|------|------|
| `POST /api/app/home/init` 首页单请求聚合接口，注释「App 冷启动仅此一个业务请求」；三个顺序 await | `Controllers/App/AppHomeController.cs:47-63`；`Services/AppPortal/AppHomeService.cs:31-37` |
| `GetUserInfo` 两批 `Task.WhenAll` 并行读缓存域 | `Services/AuthService.cs:308-321` |
| `GetOverviewAsync` 同一 DbContext 上串行 4 条查询、未缓存；`GetTrendAsync` / `GetHourlyActiveAsync` 用 `SqlQueryRaw` 下推统计 | `Services/AppTrack/AppAnalyticsManagerService.cs:45-85`、`:94-123`、`:186-200` |
| `GetList`：部门范围走缓存 → `Select` 投影 → `ToPageListAsync` → 部门名内存映射 → 当页批量查在线状态 → 内存回填 | `Services/SysUserService.cs:191-286` |
| `RedisCacheManager.GetSingle`：进程内 `SemaphoreSlim` + Double-check 防击穿；**回源得 null 不写缓存**；Redis 异常 / 熔断经 Polly 回退返回 default；TTL ±10% 抖动 | `Library/ThirdNet.Vibe.Common/redis/RedisCacheManager.cs:83-148`、`:153-160` |
| `ConfigCache` 用非 null 哨兵 `AbsentSentinel` 让「缺失」也可缓存 | `src/Tools/ThirdNetVibe.Cache/Domain/ConfigCache.cs:20-27` |
| `AppItemCache` Reader 写法 `await GetSingle(key, Query, ttl) ?? await Query()` | `src/Tools/ThirdNetVibe.Cache/Domain/AppItemCache.cs:36` |
| 原生 SQL 数组参数 `WHERE id = ANY({{0}})` + `SqlQueryRaw<UserView>(sql, ids)`；按部门键 `admin.user.bydept.{deptId}.{includeSubDepts}` | `src/Tools/ThirdNetVibe.Cache/Domain/UserCache.cs:271-296` |
| 注释「祖先链逐部门顺序解析（`DeptCache` 的请求级缓存不支持并发触发）」 | `src/Tools/ThirdNetVibe.Cache/Domain/UserCache.cs:162` |
| `OperatorContext`：Scoped，4 个 `AsyncMemo` | `src/Tools/ThirdNetVibe.Cache/Context/OperatorContext.cs:44-47` |
| `ThirdNetVibe.Cache.csproj` 只引用 `ThirdNetVibe.Common`，不引用业务 Database 工程 | `src/Tools/ThirdNetVibe.Cache/ThirdNetVibe.Cache.csproj:11` |
| `ToPageListAsync` 总是 Count + Skip/Take 两次往返；`PageQueryDto.page_size` 有 `[Range(1, 1000)]` | `Library/ThirdNet.Vibe.WebAPI/ThirdNetWebApiExtensions.cs:17-44`；`src/Tools/ThirdNetVibe.Common/DTOs/PageQueryDto.cs:32-33` |
| `AppTrackSqlDialect`：「全部下推数据库原生 SQL（窗口函数 + 递归 CTE），聚合窗口内的事件明细不再载入内存」；`{n}` 参数化占位、绝不拼接值；列名与属性名 snake_case 精确一致 | `Jobs/AppTrackSqlDialect.cs:1-40` |
| `DatabaseOperLogLogger`：`BackgroundRunner` + `IOperLogLogger`；`lock` 保护的静态 `List` 缓冲；`SleepTime = 30000`；`CopyToServer` 整批写入；`StopAsync` 停机清空 | `src/Tools/ThirdNetVibe.Common/OperLog/DatabaseOperLogLogger.cs:31-109` |
| `AppTrackWriter`：`ConcurrentQueue` + `Interlocked` 计数，上限 1 万条溢出静默丢弃；`SleepTime = 30000`；插入 POCO 不含自增 id、枚举列用 int | `Jobs/AppTrackWriter.cs:1-118` |
| `IBackgroundLogger.Log(BackgroundLog)`；框架实现 `DatabaseBackgroundLogger` 每次调用新建 context 写一行（任务运行日志，不是批量通道） | `Library/ThirdNet.Vibe.Common/async/IBackgroundLogger.cs:9-12`；`Library/ThirdNet.Vibe.WebAPI/controller/DatabaseBackgroundLogger.cs:24-36` |
| `Startup.cs` 注册的后台任务：操作日志、心跳、埋点、App 用户活跃四个批量写入器 + 每小时预聚合 `AppTrackAggregateJob`（归档每批 5000） | `Startup.cs:88-115`；`Jobs/AppTrackAggregateJob.cs:50-69` |
| 框架访问日志由 `NpgsqlVisitLogRunner` 批量写、`VisitLogCleanupRunner` 定期清理 | `backend-workflow/references/framework-and-template-catalog.md:161`；`Library/ThirdNet.Vibe.WebAPI/Logging/VisitLogCleanupRunner.cs` |
| 模板无「导出任务」基建，只有 `GET /api/manager/common/download` 文件下载 | `Controllers/Manager/CommonManagerController.cs:84-94` |
| 无 OutputCache / HybridCache / IMemoryCache 业务用法 / HTTP 服务间调用 | 全目录检索为空 |

### 2.3 影响落点的两处机制

- **合规门按被写文件的路径决定必须已加载哪些技能**（`hooks/skill-gate.mjs:206-247`）。性能规则适用于几乎所有文件，无法靠路径强制加载某个「性能技能」；只有两个工作流入口技能（`frontend-workflow` / `backend-workflow`）是每次任务必然整篇加载的。
- **审查规则索引要求每行有「来源技能」，且以来源技能为权威源**（`fullstack-review/references/review-rules.md:3`）。所以规则必须先写进来源技能，审查索引只做引用与定级。

## 3. 目标 / 非目标 / 反目标

**目标**

1. 前端加载规则：首页 / 聚合页单一汇聚接口、并行加载、不重复请求 store 数据、服务端分页、轮询可停、keep-alive 感知、重型库按需加载。
2. 后端缓存决策：写明什么数据必须缓存、必须批量、必须预聚合，什么不要求；缓存穿透的处理。
3. 汇聚接口写法：并行取数、缓存类落点、结果短 TTL 缓存并按范围隔离。
4. 统计与复杂查询优先原生 SQL，并与框架分组查询构建器、CTE 规则排成一张选型表。
5. 非关键写入经后台任务批量落库。
6. 审查 E 维度有可判定的检查项，高信号的钉 Major。
7. 速查表、完成校验清单、两个 spec 模板、版本号、CHANGELOG 同步。

**非目标**

- 不新增技能；不改 `hooks/`、`scripts/`、`agents/`。
- 不改模板仓库 `ThirdNet.AI`（包括其中的反例）。
- 不引入模板没有的基建（虚拟滚动、请求取消、HTTP 服务间调用、导出任务框架、OutputCache / HybridCache、二级内存缓存）。
- 不设 P95 / 包体积等无法核验的量化指标。

**反目标（即使技术上完成也算失败）**

- 规则只在审查规则里有、写代码时看不到，导致返工。
- 规则用到模板不存在的 API，照做即错。
- 把标准 CRUD 页（`useCrudTable` 的 1 个 list 请求 + 字典）判为违规。
- 把「必须缓存」扩大到所有查询。
- 留下两句互相矛盾的话（「不要手拼 SQL」与「统计优先原生 SQL」）。

## 4. 约束

- 模板为事实源：规则引用的名称、路径、签名、行为以 §2.2 为准。
- 惯例 SKILL.md 不超过 500 行；`net-efcore-developer`（479 行）与 `net-api-developer`（468 行）余量很小，细则与示例必须放 `references/`。
- 审查索引每行须有来源技能（§2.3）。
- 版本号五处同步 + CHANGELOG 条目；`node scripts/check-layout.mjs` 断言一致。工作区含尚未提交的 3.0.2。
- 所有文档中文、LF 行尾；不得把插件称为「自包含」。
- ZCode 不加载 prompt 型钩子：Stop 收尾门在 ZCode 不自动生效，需人工补跑 `fullstack-review`。

## 5. 方案比较

| 方案 | 做法 | 代价 | 结论 |
|------|------|------|------|
| **A（采用）** | 规则分散进现有技能：每条规则写进「用到它的那个技能」，两个工作流入口技能放精简规则与清单，审查索引逐条引用来源 | 想一处看全要靠速查表与审查索引 | 与插件现有「权威源 + 指针」写法一致；写代码时规则已在上下文里；不新增技能、不动钩子 |
| B | 新增独立技能（如 `performance-rules`），工作流路由表列为必调 | 合规门无法对它做路径强制，实际靠自觉；每次任务多加载一份正文；技能数 24 → 25 要同步 9 处；规则与所属技能分家 | 不采用 |
| C | 新建一份 `performance-rules.md` 作为唯一事实源，各技能只留一行指针 | 写代码时要多读一步；来源不是技能，与审查规则现有约定不合 | 不采用 |

方案 A 由需求方在对话中选定。

## 6. 设计

### 6.1 规则与权威源

| 规则 | 权威源（技能 → 小节） | 摘要出现在 |
|------|----------------------|-----------|
| A 接口调用与加载（7 条） | `frontend-workflow` →「接口调用与加载」 | `admin-template-setup`「关键原则」、`page-spec-template`「加载与性能」、小程序页面指南 |
| B 缓存决策 | `net-cache-use` →「缓存决策：什么数据必须缓存」 | `backend-workflow` 速查与校验、`project-spec-template`「缓存决策」 |
| C 汇聚接口写法 | `net-api-developer` →「核心模式 6」+ `controller-service-examples.md`「汇聚接口」 | `backend-workflow` 速查 |
| D 统计与复杂查询优先原生 SQL | `net-efcore-developer` →「统计与复杂查询：优先原生 SQL」+ `dbcontext-and-queries.md` 选型表 | `net-api-developer` 查询模式、`backend-workflow` 速查、`project-spec-template` |
| E 非关键写入异步批量落库 | `net-background-job` →「非关键写入：异步批量落库」 | `net-api-developer` 变更模式、`backend-workflow` 速查、`project-spec-template` |
| F 请求路径之外 | `net-background-job` →「请求路径之外：什么工作必须交给后台任务」 | `backend-workflow` 速查、`project-spec-template` |

各规则的正文要点见实施计划（`docs/superpowers/plans/2026-11-29-performance-rules.md`「规则内容」）。

### 6.2 审查口径

- `review-rules.md`「E. 性能」重组为三张小表：E1 接口调用与加载、E2 查询与缓存、E3 请求路径与后台任务。
- 钉 Major 的 5 条：首页 / 仪表盘 / 概览页进入时发多个业务请求且 spec 无偏离说明；互不依赖的初始请求串行瀑布；引用数据在请求路径直接查库；请求路径内循环写库 / 循环外部调用 / 超 1000 行批量处理 / 日志·埋点·审计类数据在请求内逐条写库；对未限制行数的数据集拉明细后在应用层聚合。
- 只按 Minor 的：同一请求内重复读取；统计拆成多条 SQL 再内存拼接；页面 spec 缺「加载与性能」声明。
- **存量不阻断**：模板内置受保护模块的存量写法不按新规则定级，报告里记为已知存量（Info）；只对本次新写或改动的代码定级。写在 `review-rules.md` E 节前说明、`fullstack-review/SKILL.md`「已知歧义与例外」第 6 条、`report-format.md` 两个审查者 prompt 的「已知例外」行。
- **数字孪生场景页豁免**：`thirdnet-digital-twin` 生成的 3D 场景页首屏是 2 个并行请求且有自己的契约资产与加载纪律，不适用「单一汇聚接口」；按普通方式开发的驾驶舱大屏页仍适用。

### 6.3 版本

| 位置 | 变更 |
|------|------|
| `plugin.json` / `marketplace.json` 条目 / 协调技能 frontmatter / 插件 README / 根 `CLAUDE.md` / 根 `README.md` | 3.0.2 → 3.1.0 |
| `marketplace.json` 顶层 `metadata.version` | 0.91.0 → 0.92.0 |
| `frontend-workflow` 2.9.1 → 2.10.0；`admin-template-setup` 1.5.1 → 1.6.0；`backend-workflow` 1.5.2 → 1.6.0；`net-cache-use` 1.1.2 → 1.2.0；`net-efcore-developer` 1.2.5 → 1.3.0；`net-api-developer` 1.5.1 → 1.6.0；`net-background-job` 1.0.2 → 1.1.0；`uniapp-template-setup` 1.0.2 → 1.1.0；`fullstack-review` 1.5.2 → 1.6.0 | 新增规范内容的技能按 minor |

## 7. 升级影响

- 新增 5 条 Major：升级后，此前能通过收尾审查的同类写法（如首页多请求、请求瀑布、拉明细后内存聚合、请求内逐条写日志）会被阻断，需按规则修改或（仅首页多请求）在页面 spec 写明偏离原因。
- 技能数、钩子、子代理、清单条目均不变；无配置迁移。
- 3.0.2 尚未提交时，本变更作为独立的 3.1.0 条目叠在其上。

## 8. 验证

1. `node scripts/check-layout.mjs`：五处版本一致。
2. `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`（51 例，代码未改，回归）；`node --test scripts/check-layout.test.mjs`。
3. 各 SKILL.md < 500 行；改动文件 LF 行尾；无「自包含」表述；技能数仍为 24。
4. 审查索引新增每行的来源技能里确有对应规则原文。
5. 规则引用的模板事实与 §2.2 逐条一致。
6. 人工推演四个样本：模板数据分析页（存量 → Info）、标准 CRUD 页（不命中）、小表内存拼接（不命中 Major）、新代码里全表 `ToListAsync()` 后 `GroupBy`（Major）。
7. 未做：安装验证、模板仓库反例的修正、钩子的性能软告警。

## 9. 我的取舍（请核对）

以下是我的判断，不是需求方确认过的：

1. 「负责操作」按「复杂操作」理解（含已在库的多步写，走既有 CTE 规则）。
2. 原 `net-efcore-developer:17`「不要手拼 SQL」改写为选型表：分组查询构建器只生成片段与参数、执行的仍是原生 SQL，与「统计优先原生 SQL」不矛盾；「禁止拼接值」原样保留。
3. 「非关键」的判定：延迟约 30 秒落库可接受、进程崩溃时缓冲区数据可丢。缓冲是进程内的，多实例各批各的；不统一的 fire-and-forget 写库不当作替代方案。
4. 插件版本按 minor 升到 3.1.0。
5. 首页 = 1 个业务接口是硬规则，例外只认页面 spec 的偏离说明；改动既有页面时须补写「加载与性能」小节。
6. 钉 5 条 Major；「同一请求内重复读取」「统计拆成多条 SQL 再内存拼接」只按 Minor（模板 `GetTrendAsync` 自身就是两查拼接）。
7. 聚合结果 TTL 30 秒–5 分钟是新增档位（现有内置域里只有 `AppUserTagCache` 用到 2 分钟这一量级）。
8. 数字孪生场景页豁免（§6.2）。
9. 存量不阻断（§6.2）。
10. 不改合规门路由；不另行调用 writing-plans，批准后的计划原样存档。
11. 顺带更正两处与源码不符的描述：`net-background-job` 对 `IBackgroundLogger` 的描述；`frontend-template-structure.md` 把欢迎页写成「系统首页仪表盘」。并把 `net-background-job`「Admin 内置后台任务」按 `Startup.cs` 实况补全。

## 10. 留给实施者 / 未做事项

- 各段最终措辞与插入位置、示例代码写法：已在实施中确定。
- 模板仓库自身的反例（数据分析页串行 5 请求、`AppHomeService` 串行）与缺失基建（导出任务、响应压缩 Provider）：不在本仓库修改范围，留待模板仓库处理。
- 钩子层面的性能软告警（如对 `onMounted` 内串行请求的提示）：未做。
