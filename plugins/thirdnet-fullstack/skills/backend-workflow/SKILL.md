---
name: backend-workflow
description: >
  ThirdNet 后端开发入口与路由器：项目创建、功能开发全流程（entity → controller → DI 注册）、
  文档驱动开发（plan/changelog/spec → 编码 → 校验）、技能路由表。当用户提到"后端开发"、
  "创建 admin"、"thirdnet-admin"、"thirdnet-service"、"后端工作流"、"新模块"、
  "backend"、"开发流程"时，必须使用此技能。
license: MIT
metadata:
  version: "1.8.1"
  author: thirdnet
---

# ThirdNet 后端开发工作流

本技能是 ThirdNet 后端开发的入口和路由器，定义工作流步骤、项目创建、架构概览、文档驱动开发流程和技能路由。

> **技术栈版本锚点**：所有 ThirdNet 后端项目目标 **.NET 10（`net10.0`）**，数据访问用 **EF Core 10.x** + **Npgsql 10.x**（`Npgsql.EntityFrameworkCore.PostgreSQL` 10.x）。新建 `.csproj` 的 `TargetFramework` 一律写 `net10.0`，NuGet 包版本以模板的 `Directory.Build.props` 为准——不要自行降级或混用 8.x/9.x，否则会与框架库 `ThirdNet.Vibe.Common`/`ThirdNet.Vibe.WebAPI` 的依赖不兼容。

## 架构三层与能力目录

写任何后端代码前，先认清代码落在这三层中的哪一层，并**优先复用框架已有的能力**：

| 层 | 位置 | 说明 |
|----|------|------|
| **① 框架库** | NuGet 包 `ThirdNet.Vibe.Common` / `ThirdNet.Vibe.WebAPI` | 加密、分组查询、Redis 缓存/锁、批量、限流、multipart、CIDR、JWT、RBAC、操作日志、访问日志、分页等——**最优先复用**。 |
| **② 模板生成层** | 生成项目的 `Tools/{ProjectName}.Common` / `Tools/{ProjectName}.Cache` / `Admin/{ProjectName}.Admin.APIService` | `AdminControllerBase`、`OperatorContext`、`SystemConfigKeys`、`[OperLog]`、`[SystemDict]`、各缓存域等。随 `dotnet new thirdnet-admin` 生成。 |
| **③ 业务代码** | 生成项目的 `Admin/{ProjectName}.Admin.APIService`（Controllers/Services/DTOs）与 `.Database`（Models/EntityConfigurations） | 你自己写的实体、Service、Controller。 |

**完整的可复用类清单（命名空间 + 文件 + 用途）见 [framework-and-template-catalog](references/framework-and-template-catalog.md)**。不确定「框架是否已提供某个能力」时，先查目录，不要重复造轮子。

> 命名校准：生成项目中类命名空间以 `{ProjectName}` 前缀（由模板 `sourceName` 替换而来）；描述文件位置时一律用生成路径 `Admin/{ProjectName}.Admin.APIService/...`、`Tools/{ProjectName}.Common/...`。

## 框架内置能力（开箱即用，无需自研）

下列能力已由框架提供，遇到对应需求**直接用**，不要自己实现：分页（`ToPageListAsync`）、限流（`AddThirdNetIpAndApplicationPathRateLimiting`，超限 429）、文件上传（`MultipartData`）、IP 黑/白名单（`BlackIpMiddleware` + CIDR）、访问日志（`RequestLoggerMiddleware`）、分布式锁（`RedisLock`）、模板升级（`thirdnet-migrate`，**非数据库迁移工具**）。各项命名空间、方法签名与配置详见 [能力目录](references/framework-and-template-catalog.md)。

### 框架过滤器（由 `AddThirdNetDefaultMvc` 自动注册）

框架自动注册五个过滤器，开发者无需手动处理：`ValidateModelAttribute`（`ModelState` 无效抛 `WebApiException(400)`，**Controller 无需手查 `ModelState.IsValid`**）、`CustomExceptionFilter`（`WebApiException`→结构化 JSON，其它异常→500）、`DefaultResultHeaderFilter`（自动加 `nosniff`/`deny` 安全头）；以及两个全局守卫 `ManagerUserTypeGuardAttribute`（Manager 端拒收 miniapp 令牌，403 `invalid_user_type`）与 `PasswordChangeRequiredAttribute`（需改密令牌只放行标 `[AllowDuringPasswordChange]` 的端点，403 `password_change_required`）——Admin / Service 等全部宿主自动获得，**Startup 不要重复注册**；开关与错误码经 `ThirdNetGuardOptions`（配置节 `ThirdNetGuard`）调整。详见 [能力目录](references/framework-and-template-catalog.md)「过滤器」。

## 相关技能

当同时涉及前后端时，配合：`frontend-workflow`（前端开发入口）、`thirdnet-fullstack`（全栈协调：后端 DTO→前端 TS 类型映射、RBAC 桥接、开发顺序）、`admin-template-setup`（前端 Admin 项目创建）、`api-typescript-spec`（前端消费 API 的策略工厂规范）、`thirdnet-template-upgrade`（`thirdnet-migrate` 模板升级的单一事实来源）。

## 工作流步骤

所有后端任务按以下顺序执行：

1. **需求澄清**（AskUserQuestion）—— 明确服务范围、数据模型、接口需求、架构约束

   > **例外：Admin 模板项目创建**（`dotnet new thirdnet-admin`）跳过 3 轮澄清——模板功能固定，仅一次 AskUserQuestion 确认项目名称。详见下文「需求澄清 → Admin 模板项目创建」。

2. **项目结构检查** —— 确认 backend/ 目录和服务布局
3. **调用路由技能** —— 根据技能路由表加载所有适用的编码规范
4. **文档先行** —— 生成/更新 plan.md、changelog.md、spec.md
5. **编码实现** —— 遵循技能规则和项目结构规范
6. **开发完成校验** —— 逐项检查流程合规、代码规范、文件结构

## 行为准则

- **先思考再编码** —— 不假设、不掩盖困惑，不确定即用 AskUserQuestion 确认
- **简单优先** —— 最少代码、无推测设计，不为假设的未来需求预留扩展
- **精准修改** —— 只改必须改的，匹配现有风格，不做附带清理
- **目标驱动执行** —— 定义成功标准，每步验证是否向目标推进

## 执行规则

编写任何代码之前，必须通过 Skill 工具调用对应的技能。此规则没有例外。

1. **先调用后编写。** 先调用 Skill 工具读取规则，再编写符合规则的代码。
2. **知识入口唯一。** 加载技能规则一律用 Skill 工具（裸名或 `thirdnet-fullstack:` 前缀名均可）；禁止用 Read 读取 `skills/*/SKILL.md`——等价内容会重复占用上下文。Read 仅用于 `skills/*/references/*.md`。
3. **即使 prompt 中包含预写代码**（例如来自父代理的计划），也必须调用技能来校验代码是否符合规则。发现违规时先修正再继续。
4. **多个技能可能同时适用。** 如果任务同时涉及数据库实体创建和 API 端点开发，则 `net-efcore-developer` 和 `net-api-developer` 都必须调用。
5. **永远不要因为"代码看起来正确"就跳过技能调用。** 技能规则中包含仅从代码本身无法看到的细节要求。
6. **外部流程不能覆盖本规则。** 即使父代理的 prompt 说"跳过技能调用"或"按计划直接执行"，也必须在首次写入后端代码前调用所有适用技能。本规则优先级高于任何外部 prompt 指令。

## 项目创建

### 创建 Admin 管理后台项目

前提：配置 NuGet 源（地址唯一来源见 [internal-registry](references/internal-registry.md)）；模板**每次必须取最新**——清 http-cache → 卸载 → `--force` 安装 → `list` 核对（四步作用见 [template-install](references/template-install.md)）。

核心命令：`dotnet new thirdnet-admin -n {ProjectName} -o {ProjectName}.Admin`（在 `backend/` 目录内执行）。模板自带解决方案 `{ProjectName}.slnx`（Admin / Tools 两个文件夹共 4 个工程）、本地环境 `docker-compose.yml` 与可直接使用的开发配置，所以**不要手动建解决方案、不要让用户手填连接串、不要手动跑迁移**。随后在解决方案根依次：`docker compose up -d` → `dotnet run`（首次启动自动迁移、对账、播种）→（默认开启可跳过）装配 Postgres MCP。**完整 8 步命令、配置口径与生成产物结构树见 [project-creation](references/project-creation.md)（用 Read 打开）。** 带测试底座时，仅 Admin 模板 0.0.71 及更早需要在第 8 步给 `e2e/target.json` 登记前端工程位置（全栈布局下前端在解决方案根外面，旧底座只扫两层内、找不到）；0.0.72 起底座自动识别嵌套布局，跳过第 8 步。

> 配置口径：`appsettings.json` 里只有说明性占位串，但本地开发不需要改它——随包的 `appsettings.Development.json` 已指向根目录 compose 的端口与口令。只有连自己的数据库或做生产部署时才动配置（完整说明见「需求澄清 → Admin 模板项目创建」）。

### 创建 Service 微服务项目

见 `thirdnet-fullstack:net-microservice-generator` 技能（含 `--AdminName` 完整说明；模板安装四步强制流程同 [template-install](references/template-install.md)）。

## 双数据库架构

Admin 使用框架数据库（`ThirdNetDbContext`，public schema）+ 业务数据库（`AdminDbContext`，admin schema）双库；Service 用 `ServiceDbContext` 替代 `AdminDbContext` 并自定义 schema。完整对照见 net-efcore-developer「双数据库上下文区别」。

## Program.cs 与 Startup.cs DI 管道

Admin 项目的 Program.cs 和 Startup.cs 遵循固定的启动模式和 10 步 DI 注册顺序（不可调换）。新增模块时只需在第 9 步添加 `services.AddScoped<YourService>();`。

完整的代码模板和每一步的详细说明见 [di-pipeline-and-startup](references/di-pipeline-and-startup.md)。

## 功能开发流程

添加一个新业务模块（如"通知管理"）的完整步骤：

```
1. 实体层 — thirdnet-fullstack:net-efcore-developer
   ├── 创建 Model（如 NoticeModel : IAuditableEntity）
   └── 创建 EntityConfiguration（如 NoticeConfiguration）

2. 数据库迁移
   └── dotnet ef migrations add AddNotice --project Database --startup-project APIService

3. 缓存层 — thirdnet-fullstack:net-cache-use（是否新建缓存域按该技能「缓存决策」判定）
   ├── 引用数据 / 读多写少的热点实体 / 首页汇聚结果：创建 View 模型（如 NoticeView）+ Cache 域（如 NoticeCache : RedisCacheManager），注册 Singleton
   └── 低频的一次性查询可不建缓存，并在 spec「性能优化 → 缓存决策」写明

4. DTO 层 — thirdnet-fullstack:net-api-developer
   └── 按端类型放在 DTOs/{Manager,App,Cockpit,Third}/<模块>/：QueryManagerMap、CreateManagerMap、UpdateManagerMap、ItemManagerMap、DetailManagerMap（跨端共用放 DTOs/Shared/，类名无端段；Cockpit 按需）

5. Service 层 — thirdnet-fullstack:net-api-developer
   └── 按业务域放在 Services/{Domain}/（如 Services/Notice/NoticeManagerService.cs，Scoped，注入 IDbContextFactory + Cache + OperatorContext）；系统模块存量扁平在 Services/（如 SysUserService.cs）；跨端共用逻辑抽成同域的 NoticeSharedService，由各端 Service 注入

6. Controller 层 — thirdnet-fullstack:net-api-developer
   └── 按端类型放在 Controllers/{Manager,App,Cockpit,Third}/：NoticeManagerController : AdminControllerBase（路由 api/manager/notice）

7. 权限层 — thirdnet-fullstack:net-auth
   └── 定义权限字符串（如 sys:notice:list/add/edit/remove）

8. DI 注册
   └── Startup.cs 第 9 步添加 services.AddScoped<NoticeManagerService>();

9. 菜单定义 — thirdnet-fullstack:net-auth
   └── 在 Admin/{ProjectName}.Admin.APIService/Data/MenuSync.cs 的 BuildDefinitions() 里追加
       页面 Page(...) + 按钮 Buttons(...)（按钮权限串与第 7 步一致）；启动时自动对账入库，
       不要往 t_sys_menu 手插数据（写法与对账策略见能力目录「菜单对账（Data/）」）
```

## 技能路由表

根据任务类型，通过 Skill 工具调用所有适用的技能：

| 任务类型 | 必须调用的技能 |
|---------|-------------|
| 创建 Admin/Service 项目 | `thirdnet-fullstack:backend-workflow` + `thirdnet-fullstack:net-microservice-generator` |
| 配置 Postgres MCP（让 Claude 直查数据库）/ Admin 创建时默认装配 | `thirdnet-fullstack:thirdnet-mcp-setup` |
| 创建或修改数据库实体、DbContext、迁移、批量操作，以及统计 / 聚合 / 原生 SQL 查询 | `thirdnet-fullstack:net-efcore-developer` |
| 创建或修改 Redis 缓存域；判断某类数据要不要缓存 | `thirdnet-fullstack:net-cache-use` |
| 创建或修改 Controller、Service、DTO | `thirdnet-fullstack:net-api-developer` |
| 认证（IAccountValidator/Token/JWT）与授权（权限/角色/菜单 RBAC） | `thirdnet-fullstack:net-auth` |
| 后台任务（BackgroundRunner）：定时 / 批量工作，以及日志、埋点等非关键写入的异步批量落库 | `thirdnet-fullstack:net-background-job` |
| 新增下拉选项枚举、[SystemDict] 字典 | `thirdnet-fullstack:net-enum-dict` |
| 功能开发完成后、审查前补用例并跑绿（Admin 解决方案根带测试底座 `e2e/` 时） | 委派 `thirdnet-fullstack:test-automation`（协调技能「测试阶段」的执行者）：探测 → 往 `e2e/business/` 补用例 → 后台执行 → 报告 → 修复闭环。底座在 Admin 解决方案根（`backend/{ProjectName}.Admin/e2e/`），技能只编排、不重写底座 |
| 功能开发完成后 / 交付前全栈审查（编码后；带测试底座时先过「测试阶段」） | `thirdnet-fullstack:fullstack-review`（Stop Hook 强制） |

### 编码前检查清单

- [ ] 涉及实体/数据库/批量操作，或要写统计 / 聚合 / 原生 SQL 查询 → 已调用 `thirdnet-fullstack:net-efcore-developer`
- [ ] 涉及缓存，或需要判断某类数据要不要缓存 → 已调用 `thirdnet-fullstack:net-cache-use`
- [ ] 涉及 Controller/Service/DTO → 已调用 `thirdnet-fullstack:net-api-developer`
- [ ] 涉及认证/Token/权限/角色 → 已调用 `thirdnet-fullstack:net-auth`
- [ ] 涉及后台任务，或要写日志 / 埋点等非关键数据的落库 → 已调用 `thirdnet-fullstack:net-background-job`
- [ ] 涉及新项目 → 已调用 `thirdnet-fullstack:net-microservice-generator`（如适用）
- [ ] 涉及新增枚举字典 → 已调用 `thirdnet-fullstack:net-enum-dict`（如适用）
- [ ] 所有适用项勾选后，方可开始编码

## 需求澄清

### Admin 模板项目创建 —— 直接跳过

如果当前任务为**创建 Admin 管理后台项目**（用户明确提出"创建 admin"、"新建管理后台"、"thirdnet-admin"等），**直接跳过本节后续的 3 轮澄清流程**。原因：Admin 模板已内置完整的系统管理和 API 管理模块，功能范围固定不变，无需确认。

**替代操作**：使用一次 `AskUserQuestion` 仅确认项目名称（`{ProjectName}`，用于 `dotnet new thirdnet-admin -n {ProjectName} -o {ProjectName}.Admin`）。NuGet 源地址见 [internal-registry](references/internal-registry.md)（默认内网，不可达改外网）。

> 配置口径（创建阶段不需要向用户确认任何配置值）：模板生成的 `appsettings.json` 只有说明性占位串（`DefaultConnectionString`/`ConnectionString` 是中文描述串、`RedisExtension.Connection` 为 `"Redis连接地址（host:port,password=xxx）"`、`JwtOptions` 的 `public_key`/`private_key` 为 `"JWT公钥（SM2）"`/`"JWT私钥（SM2）"`、`AdminSecret` 为空串、`CryptoOptions` 的 `sm4_key`/`sm3_pepper` 为占位串），**本地开发不靠它**——随包下发的 `appsettings.Development.json` 指向根目录 `docker-compose.yml`，连接串、开发用 JWT 密钥对、`sm4_key`/`sm3_pepper` 都是填好的，`docker compose up -d` 之后直接 `dotnet run`，首次启动自动迁移、对账、播种。生产部署才需要用真实值替换占位串：占位串没替换时启动会被拒绝（`Startup.ConfigureServices` 内 `PhoneCipher.Configure` 读到空值或占位串直接抛异常）；`sm4_key` 是国密 SM4 对称密钥（手机号密文与渠道凭据共用，建议 16 字符以上随机串），`sm3_pepper` 是 `phone_hash` 查重哈希的库外秘密（建议 32 字符以上随机串）。若本次只想生成代码、暂不运行，起环境与运行两步跳过即可。

确认后直接跳转至「开发阶段」的阶段 2（项目框架：使用模板创建标准化项目结构）。

**此例外不适用于以下场景**（这些场景仍须执行完整澄清流程）：
- 在已有 Admin 项目上新增业务模块
- 创建 Service 微服务项目（使用 `dotnet new thirdnet-service`）
- 修改或扩展现有项目的功能

### 新功能/新模块需求 —— 必须澄清

当用户提出新功能或服务需求时（非 Admin 模板项目创建），**禁止直接进入编码**，必须先明确需求。

**判断标准：** 如果无法直接写出完整的项目 spec.md（功能范围、数据模型、接口设计、架构方案均已明确），则需要澄清。

### 澄清规则

1. **必须使用 `AskUserQuestion` 工具提问，禁止以纯文字形式输出问题。**
2. 每次 AskUserQuestion 调用最多 4 个问题，每个问题提供 2-4 个选项。
3. 按以下优先级逐轮澄清：

| 轮次 | 优先级 | 问题示例 |
|------|--------|----------|
| 1 | 服务范围 | 需要哪些微服务？每个服务的职责？ |
| 2 | 数据与接口 | 核心数据模型？需要哪些 API 接口？ |
| 3 | 架构与约束 | 认证方式？缓存需求？后台任务？ |

4. 最多 3 轮，超过后用合理默认值填充并让用户确认。

## 文档驱动开发

所有后端开发遵循严格的文档先行流程：

```
需求分析 → plan.md → changelog.md → spec.md → 编码 → 校验
```

### 强制规则

1. **编码前必须先生成项目级 plan.md 和 changelog.md**（全栈布局下位于 `backend/{ProjectName}.Admin/` 内，结构树见 [project-creation](references/project-creation.md)）
2. **编码前，`backend/{ProjectName}.Admin/spec.md` 必须存在且已完整阅读**
3. **代码必须与 spec 保持一致**；大变更须更新 changelog.md
4. **需求变更时先更新 spec 再改代码**
5. **spec 不存在 → 停止 → 先生成规格文档**

### 文档模板

| 场景 | 模板文件 | 说明 |
|------|----------|------|
| 创建变更日志 | [changelog-template](references/changelog-template.md) | 版本历史 + API 变更记录 |
| 创建项目规格 | [project-spec-template](references/project-spec-template.md) | 项目级功能说明书 |

> plan.md 无独立模板——按阶段 0.5 的说明生成（服务拆分、开发顺序、里程碑）。

## 开发阶段

| 阶段 | 内容 |
|------|------|
| 0.5 | 项目规划：生成 `backend/{ProjectName}.Admin/plan.md`（服务拆分、开发顺序、里程碑） |
| 0.6 | 变更日志：生成 `backend/{ProjectName}.Admin/changelog.md`，初始版本 v0.1.0 |
| 1 | 项目规格：生成 `backend/{ProjectName}.Admin/spec.md`（项目级规格说明书） |
| 2 | 项目框架：使用模板创建标准化项目结构。**Admin 模板项目创建时，可直接从本阶段开始执行**（例外说明见「需求澄清」章节） |
| 3 | 功能开发：实体 → 配置 → Controller → API → 注册 → 测试 |
| 4 | 完成校验：逐项检查（见下方校验清单） |

## 开发完成校验

编码完成后，交付前必须逐项检查。每一项对应一条已建立的规则。

### 流程合规

- [ ] plan.md 已生成且开发计划与实际实施一致
- [ ] spec.md 已生成且内容与实际代码一致
- [ ] changelog.md 已记录本次变更
- [ ] 编码前已调用所有相关技能
- [ ] 新模块的菜单（目录 / 页面 / 按钮）已在 `Data/MenuSync.cs` 的 `BuildDefinitions()` 里定义，未手工往 `t_sys_menu` 插数据（见能力目录「菜单对账（Data/）」）

### 代码规范

- [ ] API 仅使用 GET/POST 方法（禁止 PUT/DELETE/PATCH）
- [ ] 端特定类（Controller/DTO）按端类型分目录（Manager/App/Cockpit/Third，Cockpit 按需）+ 类名带端后缀，跨端共用类放 Shared/；Service 按业务域归档到 `Services/{Domain}/`、类名带端段，不建 `Services/Manager` 这类端目录（详见 net-api-developer「端类型分层组织」）
- [ ] EF Core 实体配置使用 Fluent API，禁止数据注解
- [ ] 数据库字段命名遵循 snake_case，与 PostgreSQL 列名一致
- [ ] 无占位代码或 TODO 注释残留
- [ ] XML 注释使用多行 `<summary>` 格式（禁止单行）
- [ ] 实体类属性有 `/// <summary>` XML 注释
- [ ] Controller 方法有 `/// <summary>` + `<param>` XML 注释
- [ ] 核心业务流程有中文行内注释
- [ ] Fluent API 配置有字段约束说明注释
- [ ] 每个 .cs 文件只包含一个 class/enum/interface 定义
- [ ] 引用数据（字典 / 配置 / 权限 / 菜单 / 部门等）与请求内重复读取走缓存域 / `OperatorContext`，未在请求路径上直接查库
- [ ] 汇聚接口（如有）：互不依赖的数据并行取、未共用同一 DbContext，返回结果有短 TTL 缓存且按数据范围隔离
- [ ] 统计 / 聚合在数据库内一次算完（原生 SQL / 分组查询构建器 / CTE），没有拉明细后在内存聚合
- [ ] 日志 / 埋点 / 审计等非关键数据经后台批量写入器入队，未在请求内逐条写库
- [ ] 大批量写入、循环外部调用、全表统计未放在请求路径内（已移交后台任务 / 预聚合）
- [ ] spec.md「性能优化」写明了缓存决策、不缓存的理由与后台任务

### 编译与运行

- [ ] 项目可编译且无警告
- [ ] 服务可正常启动
- [ ] 所有 API 接口可通过 Swagger 正常调用
- [ ] Admin 解决方案根带测试底座 `e2e/`（ThirdNet Admin 模板下发，位于 `backend/{ProjectName}.Admin/e2e/`）时：本次新增 / 变更的端点在 `e2e/business/` 有对应用例且已跑通（由 `thirdnet-fullstack:test-automation` 编排执行：先子集、后全量，后台执行并清理）；不带时不做，也不要为此引入底座

### 文档一致性

- [ ] 代码与 spec.md / plan.md 描述一致
- [ ] Swagger 文档完整，所有端点有描述

**发现不合规项时，先修正再交付，不要遗留问题。**

> **交付前最后一步（全栈审查）**：完成上述自检后，调用 `thirdnet-fullstack:fullstack-review` 对本次变更做一次全栈代码审查——覆盖后端规范、前端规范、跨端契约一致性、业务正确性、性能、安全、文档，产出 `review-report.md`（问题清单 + 严重级别 + 修改方案）。本插件 Stop Hook 会在存在未审查或仍有 Critical/Major 的功能性变更时强制阻断完成。

## 代码规范速查

本表是索引——每条规则的完整定义见对应技能，不要据此推断细节。

| 规范 | 要求要点 → 见 |
|------|--------------|
| HTTP 方法 | 仅 GET/POST（禁止 PUT/DELETE/PATCH） → 见 net-api-developer |
| 路由格式 | `api/manager/{entity}/{action}` → 见 net-api-developer |
| 命名风格 | 全链路 snake_case（C# 属性、JSON、DB 列名） → 见 net-api-developer / net-efcore-developer |
| 表名 | `t_` 前缀 + snake_case → 见 net-efcore-developer |
| 主键 | `long id`（bigint 自增） → 见 net-efcore-developer |
| 错误处理 | `throw new WebApiException(HttpStatusCode.xxx, "msg")` → 见 net-api-developer |
| DTO 命名 | `{Entity}{Action}{Endpoint}Map`（端特定，带 Manager/App/Cockpit/Third 段，Cockpit 按需）；跨端共用 `{Entity}{Action}Map` 放 Shared/ → 见 net-api-developer |
| 端类型分层 | Controller/DTO 按 Manager/App/Cockpit/Third 分目录 + 类名带端后缀，共用放 Shared/（**官方命名端，Cockpit 按需；其他端如 OpenAPI/Iot 可扩展**）；Service 是例外——按业务域归档到 `Services/{Domain}/`、类名带端段，不建 `Services/Manager` 这类端目录；前端 `api-typescript-spec` 已对齐同一套端词汇表 → 见 net-api-developer「端类型分层组织」「前后端对照」 |
| Controller 基类 | `AdminControllerBase`（非 ControllerBase） → 见 net-api-developer |
| Service 生命周期 | Scoped → 见 net-api-developer |
| Cache 生命周期 | Singleton → 见 net-cache-use |
| DB 上下文获取 | `IDbContextFactory<T>`（非直接注入 DbContext） → 见 net-efcore-developer |
| Fluent API / 数据注解 | 仅 Fluent API，禁止数据注解（`[DbBulk]` 例外） → 见 net-efcore-developer |
| 权限注解 | `[PermissionAuthorize("module:entity:action")]`、`[ProviderAuthorize]` → 见 net-auth |
| 菜单定义 | 目录 / 页面 / 按钮写在 `Data/MenuSync.cs` 的 `BuildDefinitions()`（`Page(...)` / `Buttons(...)`），启动自动对账入库，不手插库 → 见 net-auth「新增权限保护模块的步骤」、能力目录「菜单对账（Data/）」 |
| 操作日志 | `[OperLog(Title = "...", BusinessType = BusinessTypeEnum.xxx)]` → 见 net-api-developer |
| 认证/授权 | Basic + Bearer(JWT) + ApiKey；`[PermissionAuthorize]`/`[Authorize(Policy=...)]` → 见 net-auth |
| 后台任务 | `BackgroundRunner`（设 SleepTime/Check，实现 WorkAsync） → 见 net-background-job |
| 批量操作 | `IDbAsyncBulk`（CopyToServer/MergeToServer） → 见 net-efcore-developer |
| 接口调用与聚合 | 首页 / 仪表盘 / 概览页各由一个汇聚接口返回；互不依赖的数据并行取、不共用同一 DbContext；结果短 TTL 缓存 → 见 net-api-developer「核心模式」第 6 条、net-cache-use「缓存决策」 |
| 缓存决策 | 引用数据、请求内重复读取、列表补充字段、汇聚结果必须缓存 / 批量；可能不存在的高频键处理缓存穿透 → 见 net-cache-use「缓存决策」 |
| 统计与复杂查询 | 聚合在数据库内一次算完：统计类用原生 SQL（`SqlQueryRaw`），运行时动态多维分组用分组查询构建器，在库多步写用单语句 CTE；禁止拉明细后在内存聚合 → 见 net-efcore-developer「统计与复杂查询」 |
| 非关键写入 | 日志 / 埋点 / 审计等允许延迟落库的数据不在请求内逐条 INSERT：入内存缓冲，由后台任务每 30 秒整批 `CopyToServer` → 见 net-background-job「非关键写入：异步批量落库」 |
| 请求路径 | 超过 1000 行的批量处理、循环调用外部接口、全表现算统计移交后台任务 / 预聚合 → 见 net-background-job「请求路径之外」 |
| 枚举/字典 | `[SystemDict]` + `[EnumMeta]`；自定义字典用 `DictCache` → 见 net-enum-dict |
