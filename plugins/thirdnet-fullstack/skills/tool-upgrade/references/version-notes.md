# 版本专属事项（`version-notes.md`）

升到特定模板版本时才成立的升级事项，按版本从新到旧排。每条写明触发条件与落在流程的哪一步；入口 SKILL.md 只留一行指向。规则全文（为什么、怎么算）在 `framework-guide` 手册，这里不重复。

## Admin 模板 0.0.88 + create-thirdnet-admin 0.0.56：「API 管理」页面路由迁出接口前缀

「API 管理」目录的路由前缀从 `/api/…` 挪到 `/open/…`（目录 `path` 由空改 `open`），管理后台开发代理的两个键改成限定边界的正则。规则见 `framework-guide` 手册 [web-template.md](../../framework-guide/references/web-template.md)「本地启动」。

| 阶段 | 做什么 |
|---|---|
| **Phase 2 判定** | `MenuSync.cs`：加过业务菜单的项目会报 Conflict，实际只需合 `dir:api` 目录定义的 `path` 实参 `""` → `"open"` 一行与随行注释，业务菜单原样保留。`vite.config.ts` 是品牌文件（`brand`）：没改过的按 `diff` 判 `take-template`；改过的按 brand-merge「结构 / 版本信 THEIRS，品牌字段信 MINE」吸收两个正则代理键、保留项目自己的配置，报告标 🟡 |
| **Phase 3 落地** | 后端 `MenuSync.cs` 按判定写入；前端 `vite.config.ts` 把字符串前缀键换成 `'^/api/manager(/|$)'` 与 `'^/uploads(/|$)'`（项目自己加的键照此改写）。**项目自有的东西跟着迁**：`e2e/business/` 下的用例与页对象、`router.push('/api/…')` 这类写死的「API 管理」页面地址、书签 / 外链 / 文档里的链接——`/api/…` → `/open/…`；项目在 `dir:api` 下自建的相对路径页面一起挪到 `/open/` 下。**别改接口路径** `/api/manager/…` |
| **升级后回归** | 随 Admin 0.0.88 下发的 `e2e/pages/**` 页对象已指向 `/open/…`，在「升级后回归」第 2 步随底座落地（模板文件，不是项目自有的）。第 1 轮里走到「API 管理」页面的用例会失败，属预期，归因写明 |

- 两个文件都**不会被工具自动带下来**——升级由 AI 直接改文件，它们都在 AI 的判定清单里。
- **旧地址不重定向**：`/api/…` 的页面地址整页打开进 404 页，是框架的有意设计——不给项目加 nginx 规避规则，也不加重定向或兼容写法。
- **只升一端**（仅在用户本轮明说时才会出现）：**只升前端**——后端仍下发旧菜单树、页面照常在 `/api/…`，但随包的 e2e 页对象已指向 `/open/…`，第二轮用例会失败；**只升后端**——前端自 0.0.52 基线起按后端下发的目录 `path` 生成路由（更早未核实），项目自有的旧页对象 / 写死地址 / 外链失效。两种都在报告里写明，建议另一端同批升级。
- 管理员在菜单管理界面上改过该目录路由的，升级后首次启动会被对账改回 `open`——报告里提醒。
- **风险项（Phase 4）**：项目此前为规避这个问题加过的 nginx 正则 `location` / 字符串前缀代理键，升级后成为死配置、可删——**只写进报告，不替用户删**；`testing/` 下 Python E2E 写死的旧地址同理列出。

## Service 模板 0.0.69 起：schema 推导、时区校验与操作日志接线

带存量数据的 Service 项目（0.0.68 及更早生成）升到 0.0.69 及以上时成立；新建的项目行为即预期。事实全文在 `framework-guide` 手册 [service-template.md](../../framework-guide/references/service-template.md)，这里只列升级时的动作。

| 阶段 | 做什么 |
|---|---|
| **Phase 2 判定** | `ServiceDbContext.cs` 会被 `diff` 报成「可安全更新」（项目没改过、模板改了）——**这一项不要采纳**，保留 `OnModelCreating` 原来的 `HasDefaultSchema("service")`：业务表仍在 `service` schema 里，换成按程序集名推导的写法后启动不报错、但业务表查询全部 `42P01`。更不要为此 `dotnet ef migrations add`——EF 生成的脚本带 `DropTable(service.*)`，应用即丢全部数据；确实要迁 schema 的，手写迁移逐表 `migrationBuilder.RenameTable(..., schema: "service", newSchema: "<新>")`，再按新模型重建迁移基线 |
| **Phase 3 落地** | `Startup.cs`（`AddDatabaseOperLog()`、`AddAdminCommonControllers` 里挂 `OperLogFilter`）、`Program.cs`（`InitializeDatabasesAsync` 之前多了 `DisplayTimeZoneValidator.Validate(...)`）与 `appsettings.json`（多 `DisplayTimeZone` / `DisplayTimeZoneStrict` 两个键）没改过的照 diff 采纳，改过的按 Conflict 流程合并 |
| **升级后核对** | ① Service 部署在 UTC 容器且没设 `TZ` 的，升级后**拒绝启动**——按提示设 `TZ` 与 `DisplayTimeZone` 一致，或临时 `DisplayTimeZoneStrict=false`；② 操作日志写框架库，要求 Service 的 `ConnectionString` 指向的库里有 `admin.t_sys_oper_log`（与 Admin 同库时天然满足）；③ **工具缺口**：多实例模式把 `Tools/` 归 Admin 实例管，各 Service 实例自带的 `Tools/<前缀>.<服务名>.Common|Cache/` 副本不在任何实例的对比范围内——Tools 层的修复（如 Admin 模板 0.0.85 那批的 `OperLogFilter.cs` / `OperLogRedactor.cs`）`diff` 里只会出现 Admin 那份，要手工同步到每个 Service 副本并在报告里列出 |

## 更早的版本专属事项

- **Admin 模板 0.0.81**（`PERM-LEDGER-002` 项目端点登记要求）：见 SKILL.md「升级后回归」第 2 步。
- **Admin 模板 0.0.72 / 0.0.71**（测试底座自动识别嵌套布局 / `e2e/target.json` 接线）：见 SKILL.md「升级后回归」第 0 步。
