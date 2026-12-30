---
name: flow-backend
description: >
  环节 4·后端开发。按「实体 → 数据 → 接口 → 权限 → DI → 菜单 → 编译与 Swagger 自查」完成一个模块的后端实现，
  并给出后端工程的通用约定：架构三层、技术栈版本锚点、配置文件约定、代码注释。
  契约冻结后的模块开发、单侧后端任务、轻量路径的小改时用；
  接口 / 实体 / 权限 / 缓存 / 任务 / 字典的写法规则在 be-* 模块技能里，建项在 flow-scaffold，类清单与启动管道在 framework-guide。
license: MIT
metadata:
  version: "1.12.0"
  author: thirdnet
---

# 后端开发（环节 4）

本技能管后端开发环节的流程，以及后端工程的通用约定；单一领域的规则（实体、接口、权限、缓存、任务、字典怎么写）在 `be-*` 模块技能里，用 Skill 工具加载。全栈流程里本环节在 ③ 前端开发的契约冻结之后；接到的事该不该进本环节，先看 `thirdnet-fullstack`「任务路由」。

> **适用范围**：仅适用于 ThirdNet 模板生成的项目（Admin 解决方案根有 `.template-version.json`）或使用 ThirdNet.Vibe 框架的后端。非 ThirdNet 项目不套用本文的强制约定，按项目自身既定约定执行。前后端一起建项走 `thirdnet-fullstack`；建项本身在 `flow-scaffold`，本技能不接建项任务。

## 何时进入

- **契约冻结后**：③ 前端开发已定下五个契约文件（齐、类型检查过、`I{Entity}Api` 的每个方法都有 URL 与出入参类型），按契约实现。
- **单侧后端任务**（仅实体 / 接口 / 权限 / 缓存 / 任务）：直接进本环节，没有前端契约时先把接口设计写进 `spec.md` 再动手；单侧任务里的新模块仍要先过 ② 规划。
- **轻量路径**：定义见入口技能 `thirdnet-fullstack`「任务分解」末尾的轻量路径；不进 ②，照前端改过的契约改实体 / DTO / 迁移，仍先更新对应 spec 与 changelog。

## 前置条件

- **后端工程已建**：Admin 解决方案根 `backend/{ProjectName}.Admin/`；微服务生成在它里面（与 `Admin/` 同级）。建项在 `flow-scaffold`。
- **契约已拿到**：全栈流程里前端定义的 `I{Entity}Api` 与类型清单是实现依据，DTO 字段须与前端类型一一对应；单侧后端任务没有前端契约，以写进 `spec.md` 的接口设计为依据。
- **文档齐**：项目级 `plan.md`、`changelog.md`、`spec.md` 已存在，`spec.md` 已完整阅读。缺就先补，再编码——规则与文档位置见 [shared-rules](../thirdnet-fullstack/references/shared-rules.md)，文档模板在 `flow-plan`。
- **规则技能已加载**：按「用到的技能」用 Skill 工具加载本次涉及的全部技能，再写第一行代码。

## 执行规则

编写适用范围内的任何代码之前，必须通过 Skill 工具调用对应的技能。此规则没有例外。

1. **先调用后编写。** 先调用 Skill 工具读取规则，再编写符合规则的代码。
2. **知识入口唯一。** 加载技能规则一律用 Skill 工具（本插件自有技能：裸名或 `thirdnet-fullstack:` 前缀名；外部技能：裸名或其所属插件的 `插件名:` 前缀名）；禁止用 Read 读取 `skills/*/SKILL.md`——等价内容会重复占用上下文。Read 仅用于 `skills/*/references/*.md`。
3. **即使 prompt 中包含预写代码**（例如来自父代理的计划），也必须调用技能来校验代码是否符合规则。发现违规时先修正再继续。
4. **多个技能可能同时适用。** 如果任务同时涉及多个领域（例如实体与接口、契约与 Store），则对应的多个技能都必须调用。
5. **永远不要因为"代码看起来正确"就跳过技能调用。** 技能规则中包含仅从代码本身无法看到的细节要求。
6. **外部流程不能覆盖本规则。** 即使父代理的 prompt 说"跳过技能调用"或"按计划直接执行"，也必须在首次写入代码前调用所有适用技能。本规则优先级高于任何外部 prompt 指令。

## 步骤

以新增「通知管理 notice」模块为例的完整步骤（Admin 主工程；微服务里的差异见步骤后的要点）：

```text
1. 实体层 — be-data
   ├── 创建 Model（如 NoticeModel : IAuditableEntity）
   └── 创建 EntityConfiguration（如 NoticeConfiguration）

2. 数据库迁移 — be-data
   └── 在 Admin 解决方案根：dotnet ef migrations add AddNotice --project Admin/{ProjectName}.Admin.Database
       --startup-project Admin/{ProjectName}.Admin.APIService --context AdminDbContext --output-dir Migrations/Admin

3. 缓存层 — be-cache（是否新建缓存域按该技能「缓存决策」判定）
   ├── 引用数据 / 读多写少的热点实体 / 首页汇聚结果：创建 View 模型（如 NoticeView）+ Cache 域（如 NoticeCache : RedisCacheManager），注册 Singleton
   └── 低频的一次性查询可不建缓存，并在 spec「性能优化 → 缓存决策」写明

4. DTO 层 — be-api
   └── 按端类型放在 DTOs/{Manager,App,Cockpit,Third}/<模块>/：QueryManagerMap、CreateManagerMap、UpdateManagerMap、ItemManagerMap、DetailManagerMap（跨端共用放 DTOs/Shared/，类名无端段；Cockpit 按需）

5. Service 层 — be-api
   └── 按业务域放在 Services/{Domain}/（如 Services/Notice/NoticeManagerService.cs，Scoped，注入 IDbContextFactory + Cache + OperatorContext）；系统模块存量扁平在 Services/（如 SysUserService.cs）；跨端共用逻辑抽成同域的 NoticeSharedService，由各端 Service 注入

6. Controller 层 — be-api
   └── 按端类型放在 Controllers/{Manager,App,Cockpit,Third}/：NoticeManagerController : AdminControllerBase（路由 api/manager/notice）

7. 权限层 — be-auth
   └── 定义权限字符串（如 sys:notice:list/add/edit/remove）

8. DI 注册
   └── Startup.cs 第 9 步添加 services.AddScoped<NoticeManagerService>();

9. 菜单定义 — be-auth
   └── 在 Admin/{ProjectName}.Admin.APIService/Data/MenuSync.cs 的 BuildDefinitions() 里追加
       页面 Page(...) + 按钮 Buttons(...)（按钮权限串与第 7 步一致）；启动时自动对账入库，
       不要往 t_sys_menu 手插数据（写法与对账策略见 framework-guide 手册 admin-template.md「菜单对账（Data/）」）。
       内置按钮的权限标识在定义里定下后不要再改：菜单管理页对内置按钮的标识禁改，改了返回
       400「内置按钮的权限标识与接口授权绑定，不允许修改」；目录 / 页面的标识归管理员在界面上维护、启动同步不覆盖
       （三条规则的全文见同节「权限标识的三条规则」）
```

**10. 编译与 Swagger 自查**：`dotnet build` 零警告；启动后**直连后端**的帮助页（`/help`，分组地址见 framework-guide 手册 admin-template.md 的 `HelpPage` 配置节）逐个调用本次端点（列表 / 详情 / 新增 / 修改 / 删除），状态码与错误文案和可测清单一致，无权限的请求返回 403。别经 Vite dev server 访问帮助页——它只代理 `/api/manager` 与 `/uploads`，其它路径回 SPA 页、200 看着像通了；`/swagger` 开头的旧地址 404 属正常。

要点：

- **契约是依据**：全栈流程里前端先定义的接口契约（`I{Entity}Api`）和数据类型是后端实现依据，DTO 字段须与前端类型一一对应——前端定义了"需要什么"，后端负责"如何提供"；单侧后端任务以 `spec.md` 的接口设计为依据。类型映射对照 [cross-side-contracts](../thirdnet-fullstack/references/cross-side-contracts.md)。
- **权限字符串**格式 `{module}:{entity}:{action}`（如 `sys:notice:list/add/edit/remove`）。`PermissionCatalog` 同步的是权限目录（只读的「权限查看」页），与菜单对账是两件事。
- **菜单是代码定义**，不是手插的数据：目录 / 页面 / 按钮三级写在 `Data/MenuSync.cs` 的 `BuildDefinitions()` 里，启动时自动对账入库，管理后台路由由菜单树生成。
- **带回可测清单**：每个端点的「方法 + 路径 + 权限串」与有校验的字段（失败的状态码与文案），标出与前端草案的差异，交给 ⑤ 测试。
- **DI 注册的位置**：新模块的 Service 加在 `Startup.cs`「业务服务层」注释块里；10 步注册顺序与框架级注册见 `framework-guide` 手册的 [startup-pipeline.md](../framework-guide/references/startup-pipeline.md)。
- **Service 微服务里的模块开发**同样走本环节，区别只有三处：数据上下文换成 `ServiceDbContext`（独立 schema）；菜单写进 `{ServiceName}.API/Data/ServiceMenuSync.cs` 的 `BuildDefinitions()`，用服务专属权限前缀；`dotnet ef` 迁移命令的工程路径不同。迁移命令、Startup 差异、连接字符串见 `framework-guide` 手册的 [service-template.md](../framework-guide/references/service-template.md)「添加业务模块」「迁移命令」。
- **动了配置就刷新部署清单**：本模块新增了配置项、改了默认值，或新增了一个宿主工程时，环节完成前用 `tool-env-config-extract` 生成 / 刷新 `deploy/.env.example` 与 `docs/deployment-config.md`——运维只看这两个文件，漏了新键上线就会少配。上线前按环境出配置填写件与配置交接单是 ⑧ `flow-release` 里的事（`tool-config-export`），以这份清单为键清单。

## 产出文档

| 产出 | 说明 |
|---|---|
| 后端八件套 | 实体 Model、实体配置 EntityConfiguration、迁移文件、DTO、Service、Controller，加上对既有文件的两处修改：`Startup.cs` 的 DI 注册、`MenuSync.cs` 的菜单定义。缓存域按 `be-cache`「缓存决策」可有可无，不计入 |
| `changelog.md` | Admin 解决方案根：版本条目 + API 变更记录表 + 数据库变更记录表 |
| `spec.md` | 同步项目级规格：API 端点、数据模型 |
| 可测清单 | 不落文档，交给 ⑤ 测试 |

## 完成判据

流程项。代码规范（HTTP 方法、端类型分层、Fluent API、命名等）在各 `be-*` 模块技能的审查清单里，这里不复述。

**流程合规**

- [ ] plan.md 已生成且与实际实施一致（仅当本次变更影响服务拆分 / 开发顺序 / 里程碑时才要求同步）
- [ ] spec.md 已生成且内容与实际代码一致
- [ ] changelog.md 已记录本次变更
- [ ] 涉及配置文件时按「配置文件约定」维护（开发配置不入库、配置节与模板一致、新增配置项在两侧同步，并把新键登记进 `deploy/.env.example`）
- [ ] 编码前已调用所有相关技能
- [ ] 新模块的菜单（目录 / 页面 / 按钮）已在 `Data/MenuSync.cs` 的 `BuildDefinitions()` 里定义，未手工往 `t_sys_menu` 插数据（见 framework-guide 手册 admin-template.md「菜单对账（Data/）」）
- [ ] 带回可测清单（端点 + 权限串 + 有校验的字段，标出与前端的差异）
- [ ] 新建了缓存域的，TTL 对照 be-cache 的 admin-cache-domains.md 写明档位（引用数据是 24 小时档，别凭感觉写几分钟），并在 spec「性能优化 → 缓存决策」留一句

**编译与运行**

- [ ] 项目可编译且无警告
- [ ] 服务可正常启动
- [ ] 所有 API 接口可通过 Swagger 正常调用

**文档一致性**

- [ ] 代码与 spec.md / plan.md 描述一致
- [ ] Swagger 文档完整，所有端点有描述

**发现不合规项时，先修正再交付，不要遗留问题。**

之后：项目带测试底座（Admin 解决方案根的 `e2e/`）或 Python 套件时先交 `flow-test`，再由 `flow-review` 审查并产出 `review-report.md`——两环节的做法在对应技能里，本技能不复述。

## 用到的技能

规则技能——Claude Code 的合规门按文件路径核对（ZCode 上靠自觉），编码前用 Skill 工具加载：

| 动什么 | 必须先加载 |
|---|---|
| 数据库实体、DbContext、迁移、批量操作，以及统计 / 聚合 / 原生 SQL 查询 | `be-data` |
| Redis 缓存域；判断某类数据要不要缓存 | `be-cache` |
| Controller、Service、DTO、`Startup.cs` 的 DI 注册 | `be-api` |
| 认证（IAccountValidator / Token / JWT）与授权（权限 / 角色 / 菜单 RBAC） | `be-auth` |
| 后台任务（`BackgroundRunner`）：定时 / 批量工作，以及日志、埋点等非关键写入的异步批量落库 | `be-job` |
| 新增下拉选项枚举、`[SystemDict]` 字典 | `be-dict` |
| 查类清单、命名空间、启动管道、微服务模板差异 | `framework-guide` |

**部署配置**：本次新增 / 改动了配置项，或部署方式有变化（新增宿主、换 compose、加网关）时，环节完成前用 `tool-env-config-extract` 刷新 `deploy/.env.example` 与配置说明；没动配置就跳过。上线前的配置交接单由 `tool-config-export` 在 ⑧ `flow-release` 里生成。

**环节技能**：上游 `flow-plan`（规划、文档模板）、`flow-frontend`（契约）、`flow-scaffold`（建项）；下游 `flow-test`、`flow-review`、`flow-deliver`。前端消费 API 的契约写法在 `fe-api`。

## 下一步

- 本环节完成后 → `flow-test`（带测试底座或 Python 套件时，把可测清单交过去）→ `flow-review`。
- 实现中发现契约对不上、有歧义：回 ③ 重新冻结契约，不在中途改；单侧后端任务没有 ③，改 `spec.md` 里的接口设计并向用户确认后再继续。

## 技术栈版本锚点

> **技术栈版本锚点**：所有 ThirdNet 后端项目目标 **.NET 10（`net10.0`）**，数据访问用 **EF Core 10.x** + **Npgsql 10.x**（`Npgsql.EntityFrameworkCore.PostgreSQL` 10.x）。新建 `.csproj` 的 `TargetFramework` 一律写 `net10.0`，NuGet 包版本以生成项目各 `.csproj` 的 `PackageReference` 为准（框架类库的默认版本随模板包；从哪里看版本见 framework-guide 手册「包版本从哪里看」）——不要自行降级或混用 8.x/9.x，否则会与框架库 `ThirdNet.Vibe.Common`/`ThirdNet.Vibe.WebAPI` 的依赖不兼容。

## 架构三层

写任何后端代码前，先认清代码落在这三层中的哪一层，并**优先复用框架已有的能力**：

| 层 | 位置 | 说明 |
|----|------|------|
| **① 框架库** | NuGet 包 `ThirdNet.Vibe.Common` / `ThirdNet.Vibe.WebAPI` | 加密、分组查询、Redis 缓存/锁、批量、限流、multipart、CIDR、JWT、RBAC、访问日志、分页等——**最优先复用**。 |
| **② 模板生成层** | 生成项目的 `Tools/{ProjectName}.Common` / `Tools/{ProjectName}.Cache` / `Admin/{ProjectName}.Admin.APIService` | `AdminControllerBase`、`OperatorContext`、`SystemConfigKeys`、`[OperLog]`、`[SystemDict]`、各缓存域等。随 `dotnet new thirdnet-admin` 生成。 |
| **③ 业务代码** | 生成项目的 `Admin/{ProjectName}.Admin.APIService`（Controllers/Services/DTOs）与 `.Database`（Models/EntityConfigurations） | 你自己写的实体、Service、Controller。 |

**完整的可复用类清单（命名空间 + 文件 + 用途）见 framework-guide 手册的 [backend-framework.md](../framework-guide/references/backend-framework.md)（框架库）与 [admin-template.md](../framework-guide/references/admin-template.md)（模板生成层）**。不确定「框架是否已提供某个能力」时，先查目录，不要重复造轮子。

> 命名校准：生成项目中类命名空间以 `{ProjectName}` 前缀（由模板 `sourceName` 替换而来）；描述文件位置时一律用生成路径 `Admin/{ProjectName}.Admin.APIService/...`、`Tools/{ProjectName}.Common/...`。

分页（`ToPageListAsync`）、文件上传（`MultipartData`）、访问日志（`RequestLoggerMiddleware`）、分布式锁（`RedisLock`）等框架已内置，遇到对应需求直接用，不要自己实现；模板升级用 `thirdnet-migrate`（**非数据库迁移工具**，流程在 `tool-upgrade`）。限流（`RateLimiting:Enabled` 默认 `false`）要显式开启；IP 黑名单相反——WebAPI 0.0.41 起由 `UseThirdNetMvc` 自动注册、`IpBlackList:Enabled` 默认启用：来源 IP 命中未过期封禁记录的请求直接 403、无响应体，`/health*` 不豁免，置 `false` 才只保留管理功能；项目里不要再手动 `UseMiddleware<BlackIpMiddleware>`（框架已挂，再挂是重复注册）；WebAPI 0.0.39 及更早黑名单只有管理功能、不拦截任何请求。**不要把限流当成默认已生效的防护**；从 Admin 模板 0.0.78 及更早升上来的项目，上线前核对黑名单表里有没有并不想拦的地址（管理端「IP 黑名单」，`api/manager/api-blacklist`）。各项的命名空间、签名与开关见 `framework-guide` 手册的 [backend-framework.md](../framework-guide/references/backend-framework.md)。

Admin 使用框架数据库（`ThirdNetDbContext`，public schema）+ 业务数据库（`AdminDbContext`，admin schema）双库；Service 用 `ServiceDbContext` 替代 `AdminDbContext` 并自定义 schema。完整对照见 be-data「双数据库上下文区别」。

## 配置文件约定

Admin 与 Service 微服务通用。配置文件分三层：`appsettings.json`（配置模板，提交版本库）、`appsettings.Development.json`（本地开发真实值，覆盖模板对应项，不入库）、生产环境配置（部署时注入，不入库）。模板随包下发哪些文件、完整 `appsettings.json` 模板、开发配置示例与常见配置项说明见 `framework-guide` 手册的 [service-template.md](../framework-guide/references/service-template.md)「配置文件管理」。

- **模板值格式**：`appsettings.json` 的敏感值（密码、密钥、连接字符串）用说明性字符串（如 `"数据库连接字符串"`、`"Redis连接地址"`），不用占位符语法；非敏感默认值（如 `KeyPrefix`、`DefaultDatabase`）直接写入实际默认值。
- **配置结构一致**：`appsettings.Development.json` 只写需要覆盖的属性，未覆盖的属性自动继承 `appsettings.json`；两边属性名与值类型必须一致。启动项目时确认所有配置节均能正确读取、无缺失字段警告。
- **新增配置项**：必须严格按以下顺序操作——先在 `appsettings.json` 添加模板版本（说明性值或默认值），再在 `appsettings.Development.json` 添加对应的开发值，最后把新键登记进 `deploy/.env.example`（运维靠它知道生产要配什么；做法在 `tool-env-config-extract`，没有这个文件时顺便生成）。
- **不入库与忽略规则**：Admin 模板 0.0.72 起解决方案根自带 `.gitignore`；更早模板（≤ 0.0.71）、独立创建的 Service 工程或目录里确实没有 `.gitignore` 时，把 `**/appsettings.Development.json` 与 `**/appsettings.Production.json` 加进版本库根的 `.gitignore`。git 工程靠 `.gitignore` 自动忽略，SVN 工程不读 `.gitignore`，要在版本库根设 `svn:global-ignores`（旧版 SVN 用 `svn:ignore` 逐目录设）——两种版本库的具体做法见 [project-creation](../flow-scaffold/references/project-creation.md)「忽略规则」。没有忽略规则时该文件会被提交——新项目第一次提交前确认已盖住开发配置。
- **安全**：禁止将包含真实密码、密钥的配置文件提交至版本库；如需共享开发环境配置，通过内部文档或安全渠道传递，不进入代码仓库。
- **新成员入职**：按开发示例自备 `appsettings.Development.json`（不入库），在 Admin 解决方案根 `docker compose up -d` 起本地环境后启动。
- **CI/CD**：构建使用 `appsettings.json` 模板；生产配置以环境变量（服务器 `.env` 经 Docker Compose `env_file` 注入）覆盖为主，变量名把配置键的 `:` 换成 `__`，优先级 `appsettings.json` < `appsettings.{Environment}.json` < 环境变量。由 CI/CD 直接替换 JSON 属性值只作为兼容方式保留（改了文件要与镜像一起发布，容易把真实值带进构建产物），部署后检查启动日志确认配置已注入。清单与配置说明由 `tool-env-config-extract` 生成。

## 代码注释规范

所有代码使用中文注释：

- XML 注释使用多行 `<summary>` 格式（禁止单行）
- 实体类属性有 `/// <summary>` XML 注释
- Controller 方法有 `/// <summary>` + `<param>` XML 注释
- 核心业务流程有中文行内注释
- Fluent API 配置有字段约束说明注释

注释是代码的一部分，不是可选内容；各模块技能的审查清单按以上各项核对。

## 行为准则与文档驱动

行为准则（先思考再编码、简单优先、精准修改、目标驱动执行）与文档驱动的通用规则（编码前 `plan.md` / `changelog.md` / `spec.md` 必须存在、代码与 spec 一致、需求变更先改 spec）见 [shared-rules](../thirdnet-fullstack/references/shared-rules.md)，各阶段技能共用，这里不复述。
