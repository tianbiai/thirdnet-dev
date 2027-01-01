# 审查规则目录（review-rules）

> 本文件是 flow-review 技能的**可检查规则索引**，按七大维度组织。每条规则给：**规则陈述**、**来源技能/文件**、**检查方法**。规则原文以来源技能为权威源——本目录是审查时的速查与执行指引，不替代原技能。
>
> 判定原则：按**项目内一致性**判定，遇技能间分歧按本技能正文（Skill 已注入的 SKILL.md）「已知歧义与例外」处理，不臆断。

---

## A. 后端规范遵守

### A1. 命名规范

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| 实体类用 `Model` 后缀（`SysUserModel`），纯 POCO | `be-data` | `Database/Models/*.cs` 类名以 `Model` 结尾 |
| DTO **必须** `Map` 后缀，**禁止** `Request`/`Response`/`Dto`；端特定带端段 `{Entity}{Action}{Endpoint}Map`（如 `NoticeCreateManagerMap`：`Create` / `Update` / `Query`(继承 `PageQueryDto`) / `Item` / `Detail`），跨端共用无端段放 `Shared/` | `be-api` | grep DTO 目录类名 `Request\|Response\|Dto$` → 命中即违例 |
| 全链路 snake_case（C# 属性 ↔ JSON ↔ DB 列） | `flow-backend` / `be-data` | 实体/DTO 公共属性为小写 snake_case，无 PascalCase |
| Controller 类名带端类型后缀：`{Module}ManagerController` / `AppController` / `CockpitController` / `ThirdController`（官方命名端 Manager/App/Cockpit/Third + Shared，Cockpit 按需；其他端按项目扩展如 OpenApi/IoT） | `be-api` | `*Controller.cs` 文件名与类名匹配 `*(Manager\|App\|Cockpit\|Third)Controller`（扩展端按项目内一致判定） |
| Service 类名带端段、按业务域归档（管理端 `XxxManagerService`、用户端 `AppXxxService`，放 `Services/{Domain}/`；系统模块存量扁平，如 `SysUserService`），**无** `I` 前缀，DI 注入具体类型 | `be-api` | `services.AddScoped<XxxService>()`，非 `IXxxService`；没有 `Services/Manager` 这类端目录 |
| Cache 类 `{Domain}Cache : RedisCacheManager`，置于 `{Project}.Cache/Domain/` | `be-cache` | 类名 `Cache` 结尾、继承 `RedisCacheManager`、命名空间无 `.Admin.` |
| View 模型 `View` 后缀（`UserView`），无 Fluent 配置 | `be-data` | `View/*.cs` 以 `View` 结尾，无对应 `IEntityTypeConfiguration<>` |
| 缓存键 `const string` 于 `AdminCacheKeys`，格式 `admin.{module}.{id}` 全小写点分 | `be-cache` | 键常量匹配 `^admin\.[a-z_]+(\.[a-z_0-9]+)*$` |
| 表名 `t_` + snake_case；索引名 `idx_xxx` | `be-data` | `ToTable("...")` 参数匹配 `^t_[a-z_]+$` |
| 权限串格式 `module:entity:action`（module 常见 `sys`/`api`/`app`（框架域）+ 业务模块自定义前缀（如 `biz`），以项目实际 `[PermissionAuthorize]` / `MenuSync.Definitions` 为准） | `be-auth` | `[PermissionAuthorize("...")]` 参数匹配 `^[a-z_]+:[a-z_]+:[a-z_-]+$`（第三段可含连字符，如框架自带的 `api:application:view-key`） |
| 枚举单文件，`[SystemDict("snake_type","中文名")]` + 成员 `[EnumMeta("中文")]` 显式值从 0 | `be-dict` | `Common/Enums/` 一文件一枚举；`[SystemDict]` 首参匹配 `^[a-z_]+$` |
| 一文件一类型（class/enum/interface） | `flow-backend` | 单 `.cs` 顶级类型声明数 ≤ 1（排除 Designer/ModelSnapshot） |

### A2. API 规范

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| **仅 GET/POST**（网关屏蔽 PUT/DELETE/PATCH） | `flow-backend` / `be-api` | grep `[HttpPut]`/`[HttpDelete]`/`[HttpPatch]` → 命中即违例 |
| 路由 `api/{端标识}/{模块}/{操作}`，**禁止**版本号（v1/v2） | `be-api` | `[Route]`/`[Http*]` 路径无 `v1`/`v2` |
| 管理端 Controller 继承 `AdminControllerBase`（非 `ControllerBase`）；例外：含 Basic Auth / 匿名端点的 `AuthManagerController`、给 API Key 调或按 scope 开放的控制器（动作标 `[ProviderAuthorize]` 或叠加 `ApiKey` 策略），以及全部 App 端控制器直接继承 `ControllerBase` | `be-api` | `Controllers/Manager/` 下不继承 `AdminControllerBase` 的控制器逐个核对属于上述例外（Admin 模板 0.0.81 起随包带 `ProviderScopeDemoController`、`ApiKeyScopeDemoController`）；`Controllers/App/` 全部 derive `ControllerBase` |
| 端点模板合规：list=`[HttpGet("list")]+[FromQuery]QueryMap`→`PageListInfo`；detail=`[HttpGet("{id}")]`→`DetailMap`；create/update=`[HttpPost]+[FromBody]`；delete=`[HttpPost("delete/{id}")]`/`delete-batch` | `be-api` | 动词/路由/DTO 类型与模板表对照 |
| 管理端变更端点（create/update/delete）**同时**带 `[PermissionAuthorize]` + `[OperLog]`；仅需登录的自服务端点（如 profile）只带 `[OperLog]`、不挂 `[PermissionAuthorize]`；查询端点只带 `[PermissionAuthorize]`，返回敏感信息（如完整手机号）的查询端点另挂 `[OperLog]` | `be-api` | 逐个端点对照三档：变更端点两特性齐全；自服务端点有 `[OperLog]` 且无 `[PermissionAuthorize]`；查询端点有 `[PermissionAuthorize]`、无 `[OperLog]`（敏感查询除外） |
| **禁**返回匿名对象（`return Ok(new {...})`） | `be-api` | grep `return Ok(new {` / `return NotFound(new {` |
| **禁** Controller 直接返回 EF 实体（`*Model`） | `be-api` | 返回类型须为 `Map`/`PageListInfo<>`/`IdResult`/void |
| **禁**引入 AutoMapper/Mapster，手写 `new XxxMap{...}` | `be-api` | `.csproj` 无 AutoMapper/Mapster |
| 每个端点方法带 `[ProducesResponseType]`（有返回带 typeof，无返回不带） | `be-api` | 公共 action 方法均有该特性 |
| 错误用 `throw new WebApiException(HttpStatusCode.xxx,"msg")`，**禁** `NotFound()`/`BadRequest()` | `be-api` | grep `return NotFound` / `return BadRequest` |
| 分页用 `.ToPageListAsync(page_index,page_size)`，QueryMap 继承 `PageQueryDto` | `be-api` | 无手写 `Skip/Take` 分页 |
| 不手动 `ModelState.IsValid`、不重复 `[ApiController]`/`[Authorize]`（基类已含） | `flow-backend` / `be-api` | grep `ModelState.IsValid` → 命中即多余 |
| **App 端控制器**（`Controllers/App/`）类级 `[ApiController]` + `[Route("api/app/{module}")]` + `[Authorize(Policy = AppAuthSchemes.AppUserPolicy)]` + `[AppAuthGate]` + `[AppUserActive]`；不用 `[PermissionAuthorize]`；业务端点**仅 POST** + `[FromBody]`（列表、详情也是）；DTO 带 App 端段 `{Entity}{Action}AppMap` | `be-api` / `be-auth` | App 控制器类级特性齐全；无 `[HttpGet]` 业务端点；无 `[PermissionAuthorize]` |
| 登录后自服务端点须在强制改密期间可用的，标 `[AllowDuringPasswordChange]`（后台与小程序各自维护白名单，现清单见 `be-auth`） | `be-api` / `be-auth` | 对照 `be-auth` 白名单清单核端点特性；没有端点改用 `[AllowAnonymous]` 规避守卫 |

### A3. EF Core / 数据库规范

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| 实体纯 POCO，**仅** Fluent API 配置（唯一例外 `[DbBulk]`） | `be-data` | `*Model.cs` 无 `[Table]`/`[Key]`/`[Required]` 等数据注解 |
| 主键 `public long id`，`builder.HasKey(x=>x.id)` | `be-data` | 每实体一个 `long id` |
| **不创建外键**，用 `long xxx_id` 列 + 复合唯一索引关联 | `be-data` | 无 `HasOne`/`HasMany`/`HasForeignKey` |
| 字符串不设 `HasMaxLength`，默认映射 `text` | `be-data` | grep `.HasMaxLength(` → 命中即违例（除非有明确业务约束） |
| `IAuditableEntity` 5 审计字段（`created_by`/`created_time`/`updated_by`/`updated_time`/`remark`），`ConfigureAuditFields()`；仅 `created_time` 用 `HasDefaultValueSql("now()")`，`updated_time` 无默认值、更新时由 Service 层赋值；中间表/日志表例外 | `be-data` | 审计实体 5 字段齐全且可空性正确；更新路径有 `updated_time = DateTime.UtcNow` |
| **时间类型**：Npgsql 10 默认把 `DateTime`/`DateTime?` 映射为 `timestamptz`，无需列类型配置；**禁**显式配置成 `timestamp without time zone`（模板无全局循环、也不逐列标注） | `be-data` | 无 `timestamp without time zone` 列类型声明；不要求全局循环或逐列标注 |
| **时间赋值**：应用层用 `DateTime.UtcNow`，**禁** `DateTime.Now`（`timestamptz` 要求 `Kind==Utc`，否则 Npgsql 抛 `InvalidCastException`） | `be-data` | grep 写入时间字段赋值处的 `DateTime.Now` → 命中即 Critical（只按本地时间判断、不落库的除外） |
| 数据范围过滤列（`dept_id` 等）**必建索引**；jsonb/array 用 GIN | `be-auth` / `be-data` | 含 `dept_id` 属性的实体有 `HasIndex(x=>x.dept_id)` |
| DbContext 用 `AddPooledDbContextFactory`，经 `IDbContextFactory<>` + `await using`，**禁**直接注入 `DbContext` | `be-data` | 构造参数为 `IDbContextFactory<>`，无裸 `AdminDbContext` |
| Admin `OnModelCreating` 自动注册 `xmin` 乐观并发；Service `ServiceDbContext` **不**注册 | `be-data` / `framework-guide` | Admin 有 xmin 循环，Service 无 |
| 中间关联表为独立实体（`long id` + 两 FK 列 + 复合唯一索引），**不**实现 `IAuditableEntity`，**不**用导航属性 | `be-data` | 无 `HasMany`/`WithMany`；`SysUserRoleModel` 等为纯 POCO |
| 批量操作用 `IDbAsyncBulk`（COPY 协议），**禁** `SaveChanges` 循环；**批量后必须手动删缓存** | `be-data` | `_bulkCopy.*` 调用后紧跟 `_xxxCache.Remove*` |
| 已在库的多步操作用**单语句 CTE**，**禁**拆成多次 `SaveChanges()`；SQL 必参数化、表名带 schema 前缀 | `be-data` | 无字符串拼接 SQL；多步未拆 SaveChanges |
| 写入唯一键字段（受唯一索引保护 / 前置 `AnyAsync` 查重）**必须**用 `SaveChangesWithUniqueGuardAsync(db, code, message)` 兜底，**禁**裸 `SaveChangesAsync` + 手写唯一 catch，**禁**裸 `DbUpdateException` 冒泡成 500；`code`/`message` 与查重命中一致 | `be-api` / `be-data` | grep 裸 `SaveChangesAsync` 紧跟唯一索引实体 / grep `IsUniqueViolation` 手写 catch → 命中即违例 |
| 软删用 `StatusEnum`（0=正常,1=停用），**非** `deleted_at` 列 | `be-data`（references/postgres-best-practices.md） | 新实体无 `deleted_at`/`is_deleted` |
| 迁移文件随实体变更创建（`dotnet ef migrations add`，启动时只应用已有迁移）；对已有数据的大表，生产迁移走 expand/contract（先加可空列回填，再收紧约束） | `be-data` | 实体变更有对应迁移；无对大表 `AddColumn ... NOT NULL` 无默认 |

### A4. 认证授权规范

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| 三层认证（Basic + Bearer/JWT(SM2) + APIKey），加密走 `AddCrypto`，**禁**自实现 | `be-auth` | 无自研加密代码 |
| Web 前端登录 `POST /api/manager/auth/public-login`、刷新 `public-refresh`（`AllowAnonymous`，不做 Basic 签名；`client_id` 是公开标识）；`login` / `refresh`（Basic+HMAC-SM3）保留给机对机客户端；refresh_token 单次失效 | `be-auth` | 端点路径/方法匹配；`public-login` 标 `[AllowAnonymous]`；刷新逻辑作废旧 token |
| JWT claim 名固定：`user_id`(long)/`dept_id`/`admin_roles`/`name` | `be-auth` | `User.FindFirst("user_id")` 等 |
| Admin **必须**注册 `IAccountValidator`；Service **不**注册 | `be-auth` / `framework-guide` | Admin Startup 有注册，Service 无 |
| `[PermissionAuthorize("m:e:a")]` 走角色权限；`[ProviderAuthorize("scope")]` 读 scope claim | `be-auth` | 特性参数格式正确，未混用 |
| Admin 与 Service 的 `Program.cs` 都有三项启动同步：`InitializeFunctionTableAsync()` / `InitializePermissionCatalogTableAsync()` / `InitializeScopeCatalogTableAsync()`（按服务域分区，只增删本域的行；Admin 模板 0.0.81 / Service 模板 0.0.67 起——Admin 模板 0.0.78 及更早没有 scope 目录同步那一行，Service 模板 0.0.65 及更早只有迁移那一项） | `be-auth` / `framework-guide` | 两边 `Program.cs` 都有三行；用 `thirdnet-migrate` 升级时改过的 `Program.cs` 要手工合并 |
| 管理端业务控制器继承 `AdminControllerBase`（类上 `ManagerUser` 策略，WebAPI 0.0.41 起）；不继承它的只有两类——登录 / 刷新这类不经过管理端登录令牌的控制器，和给 API Key 调、按 scope 开放的控制器（动作标 `[ProviderAuthorize]` 或叠加 `ApiKey` 策略）；四种组合见 `be-auth`「范围授权」 | `be-auth` / `be-api` | `Controllers/Manager/` 下不继承 `AdminControllerBase` 的控制器逐个核对属于哪一类；没有已删除的 `[AllowMiniAppUser]` 与 `ManagerUserTypeGuardAttribute` 残留 |
| API Key 走 `Authorization: Bearer sk-…`（WebAPI 0.0.41 起），`X-API-Key` 请求头已停收 | `be-auth` | grep `X-API-Key` → 命中即违例（调用方文档、HttpClient 默认头、测试代码都要改） |
| `[ProviderAuthorize("scope")]` 声明的 scope 名合法：ASCII 字母、数字与 `: _ - .`，不是 `offline_access`；scope 的取法走 `ScopeResolver`，没有自己写白名单比对 | `be-auth` | grep `[ProviderAuthorize(` 逐个核对 scope 名；除 `ScopeResolver` 外没有手写的 scope 交集逻辑 |
| 新模块的菜单（目录 / 页面 / 按钮）在 `Data/MenuSync.cs` 的 `BuildDefinitions()` 里有定义（页面 `Page(...)` + 按钮 `Buttons(...)`），按钮权限串与 `[PermissionAuthorize]` 一致；**禁**往 `admin.t_sys_menu` 手插数据（菜单是代码定义、启动对账入库，手插的行换库即丢）；目录 `path` 与页面 `path` 拼出的路由首段不是 `api` / `uploads` / `health`（整页加载会被当接口转给后端 404；规则见 framework-guide 手册 web-template.md「本地启动」） | `be-auth` / `flow-backend`（framework-guide 手册 admin-template.md「菜单对账（Data/）」） | `BuildDefinitions()` 含该模块的页面与按钮；按钮权限串覆盖 Controller 上的权限串；变更集里没有手写菜单 INSERT；新增目录 / 页面的路由首段不撞接口前缀 |
| Token 失效用 `UserCacheInvalidation.InvalidateUserAuthAsync(...)`，**禁**直接 `_tokenCache.SetTokenInvalidationTime` | `be-auth` / `be-cache` | grep `_tokenCache.SetTokenInvalidationTime` → 命中即违例 |
| Service 宿主的操作日志接线齐全（Service 模板 0.0.69 起：`AddDatabaseOperLog()`、`AddAdminCommonControllers` 里挂 `OperLogFilter`，带 `[OperLog]` 的业务接口写框架库）；更早的 Service 模板不注册 `OperLogFilter`、端点不加 `[OperLog]` | `framework-guide` | Startup 的注册与控制器特性齐全 |
| 数据权限走应用层（`DeptFilterHelper` + `OperatorContext`），**禁** Postgres RLS | `be-auth` / `be-data` | 用 `OperatorContext`，无 RLS |
| 登录端点 `[OperLog]` 必须 `RecordResponse = false` + `RecordFailure = true`；签发令牌 / 密钥或返回敏感信息的端点必须 `RecordResponse = false` | `be-api` / `be-auth` | `auth/login`、`public-login` 的 `[OperLog(...)]` 两标志齐全；`api-key/create`、`regenerate`、查看完整手机号等敏感端点 `RecordResponse = false` |
| App 端两层认证：登录前端点 `[Authorize(AuthenticationSchemes = AppAuthSchemes.AppBasic)]`，用户态端点 `[Authorize(Policy = AppAuthSchemes.AppUserPolicy)]`；miniapp 令牌、API Key 与应用签名打管理端业务端点，由 `AdminControllerBase` 类上的 `ManagerUser` 策略拒绝（WebAPI 0.0.41 起；401 / 403 的区分、叠加 `[ProviderAuthorize]` 时的情况与 0.0.39 及更早的旧守卫见 be-auth「认证」「范围授权」）。`PasswordChangeRequiredAttribute` 是框架级全局守卫（`AddThirdNetDefaultMvc` 随 `AddMvc` 默认注册），Service 宿主同样生效 | `be-auth` | App 控制器只用 `AppAuthSchemes` 常量；Startup 注册 `AppBasic` scheme 与 `AppUserPolicy`；Service 的 Startup 不应重复注册守卫，微服务的管理端业务控制器同样继承 `AdminControllerBase` |

### A5. 缓存规范

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| 缓存域三区域：`Reader`(public virtual)/`Remove`(public virtual)/`Query`(private, `SqlQueryRaw`)，继承 `RedisCacheManager` | `be-cache` | 类含三区域、可见性正确 |
| TTL 参数类型：`GetSingle`/`AddOrUpdate`/`RemoveSingle` 用 `TimeSpan?`；`GetMultiple`/`AddOrUpdateMultiple` 用 `DateTimeOffset?` | `be-cache` | 方法签名匹配 |
| TTL 取值符合数据类型（用户/权限 8h、引用数据 24h、token 7d、验证码 5min、在线 540s；各档与内置缓存域的 TTL 全表见 `be-cache` 的 admin-cache-domains.md，不复述） | `be-cache` | TTL 常量与表一致 |
| 全部 Singleton，注册于 `AddAdminCacheServices()` | `be-cache` | `AddSingleton<XxxCache>()`，非 Scoped/Transient |
| Cache-Aside「变更后删除」：`SaveChangesAsync` → `RemoveXxx`；多键用 `RemoveMultiple`/`GetMultiple`，**禁**循环 `RemoveSingle` | `be-cache` | 变更方法在 SaveChanges 后 Remove；无循环单键 |
| 单实体单 View + 单 key，**禁** `BriefView`+`DetailView` 拆 key | `be-cache` | 每实体一个 `{Entity}View` |
| View **不含**敏感字段（`password_hash` 等） | `be-cache` | `{Entity}View` 无 password/secret/PII |
| `CacheDbContext` 无 DbSet、无迁移 | `be-cache` | 无 `DbSet<>` 属性 |
| `RedisLock` 必须 `await using`，每锁新实例 | `be-cache` | `new RedisLock(...)` 在 `await using` 内 |

### A6. 结构 / DI / 配置

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| `.csproj` 的 `TargetFramework` 一律 `net10.0`，EF Core/Npgsql 10.x | `flow-backend` | 所有后端 `.csproj` 有 `<TargetFramework>net10.0</TargetFramework>` |
| Admin 目录布局（`Admin/{Project}.Admin.APIService` + `Database`、`Tools/{Project}.Common` + `Cache`），解决方案文件夹分离 | `flow-backend` | 目录树匹配 |
| Controller 按端分目录 `Controllers/{Manager,App,Cockpit,Third}/`（Cockpit 按需） | `be-api` | `*Controller.cs` 在匹配后缀的子目录 |
| Service 微服务生成在 Admin 解决方案根内（`{ServiceName}/{ServiceName}.API` + `.Database` 两层，无字面 `Service/` 子层）；API 工程引用微服务**自带**的 `Tools/{ServiceName}.Common` + `{ServiceName}.Cache` 副本与 `.Database`（三条 ProjectReference），不引用 Admin 工程的 Common / Cache；4 个工程都加进了 Admin 的解决方案 | `flow-scaffold` / `framework-guide` | 目录层级；`{ServiceName}.API.csproj` 的 ProjectReference；`dotnet sln list` |
| 双数据库：Admin 用 `ThirdNetDbContext`+`AdminDbContext`；Service 用 `ServiceDbContext`；appsettings 有 `DefaultConnectionString`+`ConnectionString` | `flow-backend` / `framework-guide` | 配置键齐全 |
| 10 步 DI 注册顺序（不可调换），业务 Service 在第 9 步 | `flow-backend` | 新 Service 注册在步骤 9 |
| 中间件顺序固定（`UseThirdNetMvc` 内），不在外部重复加认证/授权/路由中间件 | `framework-guide` | `Startup.Configure` 无重复中间件 |
| IP 黑名单由框架自动挂载（`UseThirdNetMvc` 内，WebAPI 0.0.41 起，`IpBlackList:Enabled` 默认 `true`），项目里不手动再接 `BlackIpMiddleware`；要显式开启的只有限流 | `framework-guide` | `Startup.cs` / `Program.cs` 里 grep `BlackIpMiddleware`，应没有手动注册 |
| 新模块 8 件套齐全（Model→Configuration→migration→View+Cache→DTO→Service→Controller→权限→DI→菜单定义） | `flow-backend` | 各产物文件均存在 |
| Tools 层命名空间**无** `.Admin.` 中缀（`{Project}.Common.*` / `{Project}.Cache.*`） | `be-api` / `be-cache` | `Tools/**/*.cs` 命名空间正确 |
| `appsettings.json` 提交且用占位描述串（非真实密钥）；`Development.json`/`Production.json` 不提交（忽略规则）；`JwtOptions.type=SM2` | `flow-backend`「配置文件约定」 | 忽略规则齐全（git：`.gitignore`；SVN：`svn:global-ignores` / `svn:ignore`，做法见 `flow-scaffold`「忽略规则」）；无真实密钥入库 |

### A7. 枚举 / 字典 / 后台任务

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| 枚举字典（`dict_source=0`，int）与自定义字典（`dict_source=1`，string）**不混**用 API | `be-dict` | 前端调用与 `dict_source` 类型匹配 |
| 响应 DTO 的字典字段**必须** `{field}`+`{field}_label` 配对 | `be-dict` | `*ItemMap`/`*DetailMap` 字典字段有成对 `_label` |
| DTO 字段类型：枚举字典 `int`/`int?`；自定义字典 `string`/`string?`（DB 列 `text`） | `be-dict` | 字段类型匹配 |
| 自定义字典**全程不写 C# 代码**（无对应枚举） | `be-dict` | 自定义字典类型在 `Common/Enums` 无对应枚举 |
| 业务分支判断（`if`/`switch`/`Where`/三元）用枚举成员或 `(int)枚举成员`，**禁**裸数字比较字典字段；原生 SQL 用 `{(int)枚举}` 内插或行内注释标注 | `be-dict` | 无 `status == 0` 式魔法数字判断（SQL 值有枚举出处） |
| 后台任务继承 `BackgroundRunner`（设 `SleepTime`/`Name`，实现 `Check`+`WorkAsync`） | `be-job` | 任务类 derive `BackgroundRunner` |
| `BackgroundRunner` 为 Singleton，通过 `IServiceScopeFactory` 取 Scoped 服务，**禁**直接注入 `DbContext` | `be-job` | 构造参数含 `IServiceScopeFactory` |
| 内置任务（`DatabaseOperLogLogger`/`OnlineUserHeartbeatLogger`/`AppTrackWriter`/`AppUserHeartbeatLogger`/`AppTrackAggregateJob`，及框架的 `VisitLogCleanupRunner`/`NpgsqlVisitLogRunner`）**不重复注册** | `be-job` | 业务代码无重复 `AddHostedService<...>` |

---

## B. 前端规范遵守

### B1. TypeScript 契约层（策略工厂）

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| 每模块 5 文件齐全，落点照所在工程的既有布局——web：`api/types/{m}.ts`、`api/interfaces/{m}.ts`、`api/modules/manager/{m}.ts`、`mock/api/manager/{m}.ts`、`mock/data/manager/{m}.ts`；小程序：`api/types/{e}.ts`、`api/interfaces/{e}Api.ts`、`api/modules/{e}Api.ts`、`mock/api/{e}Api.ts`、`mock/data/{e}.ts` | `fe-api` | 对每个模块文件，其余 4 个按对应布局存在 |
| 接口名 `I{Entity}Api`，仅接口定义无实现 | `fe-api` | 文件含 `export interface I{Entity}Api` |
| Real 模块文件（web `api/modules/manager/{m}.ts` / 小程序 `api/modules/{e}Api.ts`）含三件：`class Real{Entity}Api implements I{Entity}Api` + `export function create{Entity}Api(): I{Entity}Api` + `export const {entity}Api` 单例 | `fe-api` | 三件齐全，工厂返回类型为接口 |
| Mock 类数据取自 `@/mock/data/`，非硬编码；方法签名与接口一致；Mock 数据只在方法 / 构造函数（或惰性初始化的函数）里读，不在模块顶层展开（生产构建把数据换成空桩后，模块顶层语句不随 Mock 类被 tree-shaking，桩的形状对不上时页面 chunk 一加载就白屏） | `fe-api` | Mock 类无内联数据字面量；模块顶层没有 `[...mockXxxList]` 这类展开语句 |
| DTO 命名 `{Entity}QueryParams`/`CreateParams`/`UpdateParams`/`Item`，QueryParams 继承 `PaginationParams` | `fe-api` | 类型名匹配 |
| **仅** GET/POST，`request.ts` **禁**导出 PUT/DELETE/PATCH 便捷方法 | `fe-api` | grep `export.*put\|delete\|patch` → 命中即违例 |
| 字段全 snake_case，**禁** camelCase | `fe-api` | 接口/mock 字段为 snake_case |
| 成功响应直接返回实体或 `PaginatedResponse<T>`，**禁** `{code,message,data}` 信封 | `fe-api` | 无信封包装 |
| URL 模式 `/api/{endpoint}/{module}/{action}`（创建端点统一 `/create`，存量 `/add` 见已知歧义） | `fe-api` | URL 与项目既有约定一致 |
| TS `enum` **仅**两种用途：纯前端常量、业务判断的后端枚举镜像（数值与后端一致）；纯展示字典字段用 `number`/`string`，**禁** union/const object 替代 | `fe-api` | 字典驱动字段未用 enum；无非 enum 替代 |

### B2. CRUD 页面（Admin 模板）

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| 布局类结构：`page-container`→`page-header`(`page-title`+`HelpBubble`+`ModuleHelp`)→`search-bar`→`toolbar`→`el-table`(v-loading/border/stripe/`#empty`)→`PaginationBar`→`el-dialog` | `fe-admin` | 页面结构匹配；`HelpBubble` 与 `ModuleHelp` 都接入、按模式互斥 |
| 列表页**必须**用 `useCrudTable`，**禁**手写 `usePagination+useActionLoading` 样板 | `fe-admin` / `thirdnet-fullstack` | 用 `useCrudTable` |
| **禁**直接用 `el-pagination`，必须 `PaginationBar` | `fe-admin` | grep `<el-pagination` → 命中即违例 |
| 编辑弹窗**必须**用 `useDialogFocus` | `fe-admin` | 弹窗用 `useDialogFocus` |
| 表单校验**必须**用 `@/utils/validators` 工厂（`requiredRule`/`requiredSelectRule` 等） | `fe-admin` | 用 validators 工厂 |
| 弹窗/表单宽度用 CSS 变量（`var(--dialog-md)` 等），非硬编码 | `fe-admin` | 无硬编码 px 宽度 |
| 删除用 `confirmAction`（`useCrudTable.remove` 内置，勿重复调） | `fe-admin` | 无重复 confirmAction |
| Admin 模板 CRUD 页采用单文件模式（`index.vue` + `useCrudTable`），**不因未拆分组件报问题**（外部技能 `vue-best-practices` 的拆分建议不适用于模板 CRUD 页）；SFC 行数硬上限仍然适用 | `fe-admin` | 未把「CRUD 页未拆组件」列为缺陷 |
| CRUD 页筛选状态不入 URL（由 `useCrudTable` 的 `defaultQuery` 内存管理） | `fe-admin` | 筛选条件未写进路由 query |

### B3. 权限 / 按钮 / 字典 / 防抖

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| `v-permission` 接**数组**（支持 OR），格式 `['sys:notice:add']`；权限 action 用 `list`/`query`/`add`/`edit`/`remove`（+模块特例，以 `[PermissionAuthorize]` 实际标注为准），**非** URL action `detail`/`update`/`delete`/`{id}` | `thirdnet-fullstack` / `fe-dict` | 数组形式；action 未与 URL 混用 |
| `usePermission()` 返回 `hasPermi`/`hasPermiOr`（非 `hasPermission`） | `fe-admin` | 调用名正确 |
| HelpBubble content 用 `MOCK_ENABLED ? '...' : ''` 守卫（生产构建不含）；用 `v-if` 非 `v-show` | `flow-frontend` / mock-stripping | content 被 MOCK_ENABLED 守卫 |
| API 调用按钮**必须** Loading+disabled（同变量）+ `try/finally`；**禁**仅靠防抖/节流或裸 async | `flow-frontend` | 提交/删除按钮有 :loading+:disabled+try/finally |
| 字典字段：枚举字典用 `useDict`(int，`/options`)；自定义字典用 `getDictDataByType`(string，`/data/type`)；**不混** | `fe-dict` | 调用与字典类型匹配 |
| **禁**硬编码下拉选项数组；**禁**提交 label 串；表列**直接用**后端 `*_label`（**禁** `useDict.formatLabel` 在表列） | `fe-dict` | 无硬编码 options；表列用 `*_label` |
| 业务判断（`if`/`switch`/`v-if`/`:disabled`/`computed`）用镜像 TS enum 成员比较，**禁** `=== 0`/`=== 1` 裸数字或硬编码字符串；自定义字典值**不参与**业务分支 | `fe-dict`（场景 E） | 无裸数字字典判断 |

### B4. 状态 / 路由 / 移动端 / 注释

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| 全 `.ts` + `<script setup lang="ts">`，**禁** `.js` | `flow-frontend` | 无 `.js` 业务文件 |
| SFC 顺序 `<script>`→`<template>`→`<style>` | `vue-best-practices` | 节顺序正确 |
| SFC 行数硬上限：`.vue` ≤ 300 行、`<script setup>` ≤ 200 行、`<template>` ≤ 150 行、`<style scoped>` ≤ 100 行，任一超限即须先重构 | `flow-frontend`（sfc-limits） | 逐文件数行；超限即 Major |
| Pinia state/getter **禁**直接解构，用 `storeToRefs()`；setup store **必须**返回全部 state | `vue-pinia-best-practices` | 用 storeToRefs；无隐藏私有 state |
| Vue Router 4 守卫**返回式**，**禁** `next()`；异步守卫**必须** await | `vue-router-best-practices` | 无 `next(`；async 守卫有 await |
| 登录/刷新调用为 `public-login` / `public-refresh`（不做 Basic 签名，`client_id` 是公开标识）+ `skipAuthRefresh:true`，body 为 JSON（非 form/`grant_type`） | `fe-api`(auth-module) | 调用路径为 public-*；含 skipAuthRefresh；模块内无手写 Basic 头 |
| 移动端用 `uni.xxx` 替代 `window`/`document`；H5 专有用 `#ifdef H5` | `flow-frontend` | 无直接 DOM 操作 |
| 中文注释：类型 JSDoc、函数 `@param`/`@returns`、核心逻辑行内、API 方法、Store State/Action | `flow-frontend` | 关键位置有注释 |
| 未修改模板内置模块业务逻辑（`system/`、`api/`、`app/` 视图 script 及对应 API/Mock/router/auth.ts/token.ts/adapter.web.ts） | `fe-admin` | 内置模块 script 逻辑未改 |
| web 的 API 模块落点在 `api/modules/manager/`（Mock 在 `mock/api/manager/`、`mock/data/manager/`），不在 `api/modules/` 下直接放文件 | `fe-api` / `fe-admin` | 模块文件路径命中 `manager/` |

### B5. 小程序模板（`frontend/minigram/`，uni-app）

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| 新页面已注册到 `src/pages.json`，且 `src/tracker/pageTitles.ts` 的路由→名称映射同步 | `fe-miniapp` | `pages.json` 的每个 `path` 在 `pageTitles` 映射里都有 |
| 埋点：PV 由全局 mixin 自动采集（`page_view` 经 `tracker/pageTitles.ts` 带 `page_title`）；业务点击用 `trackEvent('app_click', {...})`；业务代码**不**直接请求 `track/batch` | `fe-miniapp` | grep 业务代码无 `track/batch` 请求；新页面有对应 `trackEvent` |
| 颜色只用 `--tn-*` 设计 token（`styles/tokens.ts` / `themes.scss`），**禁**硬编码色值——双主题与适老化靠 token 生效 | `fe-miniapp` | `<style>` 与行内样式无 `#hex` / `rgb(` 色值字面量 |
| `phone_bound=true` 绝不渲染 `getPhoneNumber`（收费组件至多一次）；绑定入口仅在应用启用 `wechat_phone` 且仅微信小程序端渲染 | `fe-miniapp` | 登录页 / 我的页模板分支（模板源码仓库内有单元 / 组件锚定测试 loginPage LP-001/002、minePage MINE-004~008，这一层不随模板下发；生成项目可用的是随 Admin 模板下发的全栈 E2E 底座 `e2e/`，小程序登录与「我的」页的流程级用例在 `e2e/minigram/`。这两条本身是组件渲染分支，仍按行为描述核对） |
| web-view 页不接收 url 参数：只收 `?app_id=`，经 `utils/appJump.resolveWebviewUrl` 从门户应用数据（`home/init` 下发）反查，命中 https 地址才渲染，查无 id / 非 Web 类型 / 非 https 拒绝；工程内无域名白名单 | `fe-miniapp` | webview 包装页渲染前反查（模板源码仓库内有锚定测试 appJump WV-101~106，原 webviewAllowlist 套件已随白名单删除；生成项目按行为描述核对） |
| Mock 专属文案（帮助入口、演示面板）有 `MOCK_ENABLED` 守卫，生产构建剥离 | `fe-miniapp` / mock-stripping | 帮助入口 / demo-panel 带 `v-if="MOCK_ENABLED"` |
| `.env` 与 `.env.production` 不含演示凭据（演示凭据只在 `.env.development` / `.env.prototype`）；真实凭据写 `.env.development.local` / `.env.production.local`（`.env.local` 会被 mode 文件盖掉，不生效） | `fe-miniapp` | 两个文件的 `VITE_APP_KEY=` / `VITE_APP_SECRET=` 为空 |
| 发布构建命令不带 `:proto`（`--mode prototype` 产出全 Mock 演示包） | `fe-miniapp` | 发布流水线用 `build:h5` / `build:mp-weixin` |
| 新增页面首屏要多块数据时用一个聚合接口（门户 `home/init` 为范本），互不依赖的请求并行，不重复请求 store 已有数据 | `fe-miniapp` / `flow-frontend` | 数 `onShow` / `onLoad` 里的业务请求（内置 9 页受保护，不查） |

---

## C. 跨端契约一致性

> 这是最易漏、代价最大的一维。必须同时读前后端产物逐项比对。

| 规则 | 来源 | 检查方法 |
|------|------|----------|
| 命名映射逐项对应：`{Entity}QueryParams`↔`{Entity}Query{Endpoint}Map`（端特定，如 `QueryManagerMap`；Shared 共用时无端段）；`CreateParams`↔`CreateMap`、`UpdateParams`↔`UpdateMap`、`Item`↔`ItemMap`、`Detail`↔`DetailMap`（详情接口 `getById()` 返回 `{Entity}Detail`）同理——端特定带端段，Shared 共用无端段；系统模块存量 DTO 不带端段（`UserItemMap`、`UserDetailMap`），按项目实际类名对照 | `thirdnet-fullstack` | 前后端 DTO 类名一一对应 |
| 字段逐个对照：名称（snake_case）、类型（`number`↔`long`、`string`↔`string`/`DateTime`（序列化为 `yyyy-MM-dd HH:mm:ss` 本地时间，非 ISO 8601）、`boolean`↔`bool`、`enum`↔`enum` 值同）、可空（`?`↔`?`） | `thirdnet-fullstack` | 字段三要素全匹配 |
| 分页结构：前端 `PaginatedResponse<T>` ↔ 后端 `PageListInfo<List<T>>`（`list`/`total`/`index`/`pages` 一致；页大小只在请求 `QueryMap.page_size`） | `thirdnet-fullstack` | 字段名一致 |
| 权限串逐字比对：前端 `v-permission`/`usePermission` 串 ↔ 后端 `[PermissionAuthorize]` 串 | `thirdnet-fullstack` | 两侧串逐字一致，无遗漏 |
| URL 路由（详情 `GET /{module}/{id}`、`/update`、删除 `POST /{module}/delete/{id}`）≠ 权限 action（`query`/`edit`/`remove`），不混用 | `thirdnet-fullstack` | 详情权限非 `*:detail`；删除路由带 `/{id}` |
| `约定同步检查清单`全部条目：HTTP 方法、字段命名、响应格式、DTO 后缀、认证流程、权限串格式、API 路由格式、端类型、需改密令牌白名单、两端共用的业务规则常量等 | `thirdnet-fullstack` | 逐项核验 |
| 创建端点 URL 统一 `/create`：存量模块**自身前后端一致**即可不判错，同项目混用报 Minor（见已知歧义） | `fe-api` | 新代码 `/create`；存量模块内一致 |

---

## D. 业务功能正确性

> 依据 `spec.md` / `specs/{page}.md` 与通用工程准则，判断「实现是否真的对了」。

| 检查点 | 检查方法 |
|--------|----------|
| 业务逻辑与 spec 一致（字段语义、流程顺序、状态流转） | 对照 spec 逐条核验代码实现 |
| 边界与异常：空值/零值/负数/超长字符串/并发写入的兜底 | 审查关键分支与异常路径 |
| 每个变更端点都有对应权限覆盖（无越权裸奔接口） | 端点 ↔ `[PermissionAuthorize]` 全覆盖 |
| 数据完整性：唯一约束/外键关联（应用层）/事务边界/乐观并发 | 检查写入路径与并发控制 |
| 软删语义正确（`StatusEnum` 生效，查询过滤 `StatusEnum.Normal`） | 查询是否带状态过滤 |
| 列表查询的过滤条件与 spec 的查询字段一致（模糊、范围、字典） | QueryMap 字段 ↔ spec 查询项 |
| 前端交互闭环：表单校验规则覆盖必填/格式/长度；提交后刷新列表/关弹窗 | 检查 `handleSubmit` 流程 |

---

## E. 性能

> **定级口径**：本节只对**本次新写或改动的代码**定级。模板内置受保护模块的存量写法（如数据分析页串行请求、`AppHomeService` 顺序取数）不按本节定级，在报告里记为已知存量（Info）。页面 spec 写于本节规则生效之前、没有「加载与性能」小节时，缺声明记 Minor；代码实际违规才按下列检查方法定级。

### E1. 接口调用与加载

| 检查点 | 来源 | 检查方法 |
|--------|------|----------|
| 首页 / 仪表盘 / 概览页未用汇聚接口：进入页面发出多个业务请求，或后端为同一页面提供了多个独立取数端点 | `flow-frontend` / `be-api` | 数页面初始加载（`onMounted` / `onActivated`）里的业务请求（store 已缓存的不计）；对照页面 spec「加载与性能」声明的数量与偏离说明。`tool-digital-twin` 生成的场景页豁免 |
| 请求瀑布：互不依赖的初始请求串行 `await` | `flow-frontend` | 初始加载函数内连续 `await`，后一请求的参数不依赖前一响应 |
| 重复请求：页面另发请求取 store 已有的用户 / 菜单 / 权限 / 字典；同页同一数据多次请求未共享 Promise | `flow-frontend` / `fe-dict` | 页面对 `authApi.getCurrentUser`、字典接口的直接调用；同一数据的多个调用点 |
| 定时 / 轮询请求未在页面隐藏、失活、卸载时停止 | `flow-frontend` | `setInterval` / 递归 `setTimeout` 的清理位置；spec 未记录的轮询 |
| 一次性拉取并渲染大量行（模板无虚拟滚动） | `flow-frontend` / `fe-admin` | 列表是否经 `useCrudTable` / 服务端分页；是否把 `page_size` 顶格取 1000 当全量用 |
| 重型库静态进入口 / 布局；绕过 `useECharts` 整包引入 `echarts` | `flow-frontend` | `main.ts` / `App.vue` / `layouts/` / `router/` 的静态 import；`from 'echarts'` |
| 小程序新增页面首屏多块数据未用聚合接口、互不依赖的请求串行 | `fe-miniapp` | 同上两行，范围为 `src/pages/` 新增页面（内置 9 页受保护，不查） |

### E2. 查询与缓存

| 检查点 | 来源 | 检查方法 |
|--------|------|----------|
| N+1 查询：循环内查询；列表补充字段未按当页 id 批量取（应用层批量：`GetMultiple` / `= ANY`） | 通用准则 / `be-cache` | 循环内 `await` 查询；逐行取姓名 / 标签 |
| 只读查询未加 `AsNoTracking()` | `be-data` | 查询路径用 AsNoTracking |
| 未先投影再分页；存在性判断用 `FirstOrDefaultAsync` / `CountAsync` 而非 `AnyAsync` | `be-api` | `Skip` / `ToPageListAsync` 之前无 `Select`；grep `FirstOrDefaultAsync(...) != null`、`CountAsync() > 0` |
| **应用层现算**：对未限制行数的数据集 `ToListAsync()` 后内存 `GroupBy` / `Sum` / `Distinct`，或先拉全表再内存过滤 | `be-data` | 看被聚合的集合是否已被分页 / 当页 id / 小表字典限定；未限定的应改为原生 SQL（`SqlQueryRaw`）/ 分组查询构建器 / CTE |
| 统计查询拆成多条 SQL 后在内存拼接（能一条语句完成） | `be-data` | Minor：建议合并 |
| 缺索引：`dept_id` 等过滤列、jsonb/array 未建 GIN | `be-auth` / `be-data` | 实体配置有对应 `HasIndex` |
| 缓存误用：`BriefView`+`DetailView` 拆 key、循环 `RemoveSingle`/`GetSingle` 多键 | `be-cache` | 单 View 单 key；多键用 Multiple |
| **引用数据在请求路径上直接查库**：字典 / 配置 / 权限 / 菜单 / 部门等未走内置缓存域（管理该数据本身的 CRUD 端点除外） | `be-cache` | Service 读取路径中出现对这些表的直接查询；应改为注入对应 `*Cache` |
| 同一请求内重复读取（多次查同一用户 / 部门 / 权限，未经 `OperatorContext`） | `be-cache` / `be-api` | 同一请求调用链里对同一数据的多次查询；Minor |
| 汇聚结果未缓存或缓存越界：未做短 TTL 缓存；按用户 / 部门范围不同的结果共用一个 key；并行取数共用同一 `DbContext` | `be-cache` / `be-api` | 聚合 Service 是否经 `*Cache.GetXxx` + TTL；key 是否含范围标识；`Task.WhenAll` 内各任务是否各建 DbContext |
| 缓存穿透：可能不存在且高频查询的键，`GetSingle` 回源得 null 不缓存 | `be-cache` | Query 可能返回 null 的键是否有哨兵处理（参照 `ConfigCache`） |
| 分页缺失或页大小无上限（`page_size` 应 1-1000） | `be-api` | 用 `ToPageListAsync`，PageQueryDto 限制生效 |

### E3. 请求路径与后台任务

| 检查点 | 来源 | 检查方法 |
|--------|------|----------|
| 批量写用 `SaveChanges` 循环而非 `IDbAsyncBulk`/CTE | `be-data` | 大批量用 BulkCopy 或 CTE |
| 大表全表扫描 / `SELECT *` / 缺 `WHERE` | 通用准则 | 审查 SQL 与查询 |
| **请求路径内大批量处理**：超过 1000 行的写入 / 导入 / 同步、循环调用外部接口 | `be-job` | Controller / Service 请求调用链里的循环写库、循环外部调用；应移交后台任务 |
| **非关键数据在请求内逐条写库**：日志 / 埋点 / 审计 / 行为轨迹每请求一次 `INSERT` | `be-job` | 这类数据是否只调用批量写入器入队（Singleton + `BackgroundRunner` 批量 `CopyToServer`） |
| **统计接口现算**：请求时跨多行多表聚合而非读预聚合表 | `be-job` / `be-cache` | 统计类端点的 SQL；应改为后台任务定时汇总 + 读汇总表 |

---

## F. 安全性

| 检查点 | 来源 | 检查方法 |
|--------|------|----------|
| **禁**自实现加密/哈希/随机，必须走框架 `AddCrypto` | `be-auth` | 无自研 crypto 代码 |
| `appsettings.json` 无真实密钥/密码（用占位描述串）；`Development.json`/`Production.json` 被忽略规则盖住 | `flow-backend`「配置文件约定」 | 配置文件无真实秘密；忽略规则齐全（git / SVN 各自机制） |
| 部署配置清单与代码同步：本次新增 / 改动的配置键都在 `deploy/.env.example` 里有对应项或注明用默认值；清单里无真实密钥、无 `VITE_*`；服务器 `.env` 被忽略规则盖住而 `.env.example` 可入库 | `tool-env-config-extract` | 跑它的 `verify`（coverage 无 missing、无 possible-secret）；`scan.ignore.patterns.env` 为 true；没动配置时跳过。漏生产必填键记 **Major**（上线即启动失败） |
| `View`/缓存对象**不含**敏感字段（`password_hash`/token/PII） | `be-cache` | View/缓存类无敏感字段 |
| SQL **必参数化**，**禁**字符串拼接（`$"{var}"` 拼进 SQL） | `be-data` | 用 `NpgsqlParameter` 或安全插值 |
| 权限全覆盖：所有变更端点带 `[PermissionAuthorize]`；公开端点（登录/刷新）例外且有理由 | `be-auth` | 端点权限覆盖核查 |
| refresh_token 单次失效（刷新即作废旧 token） | `be-auth` | 刷新逻辑作废旧 token |
| 需改密令牌可访问的非白名单端点（守卫未在该宿主生效 / 端点误标 `[AllowDuringPasswordChange]` / 改用 `[AllowAnonymous]` 规避） | `be-auth` | 对照 `be-auth` 白名单清单核端点特性；守卫是框架级的，Service 宿主同样生效、Startup 未重复注册 |
| 文件上传/下载的路径校验、类型白名单、大小限制 | 通用准则 | 检查上传/下载处理；落库的路径字段须校验归属——相对路径、不含 `://`、解析后落在存储根下，不接受客户端传来的任意路径原样入库（模板辅助 `IFileUrlResolver.NormalizeStoragePathOrThrow`，不过 400 `invalid_file_path`） |
| 敏感操作有审计日志（`[OperLog]`） | `be-api` | 变更端点有 OperLog |
| 前端不硬编码权限列表、不存敏感信息到 localStorage（Admin Web 用 sessionStorage） | `thirdnet-fullstack` / `fe-api` | 权限动态获取；存储介质正确 |
| 越权风险：前端隐藏按钮 ≠ 后端无校验，后端必须独立鉴权 | 通用准则 | 后端端点独立鉴权 |
| 对象归属校验在 Service 层：按 ID 的读 / 写 / 导出 / 批量都要过 `OperatorContext` 的数据范围或属主校验，不信任前端传来的 id | 通用准则 / OWASP | 按 ID 的读 / 写 / 导出 / 批量 Service 方法查数据范围过滤或属主条件，没有即违例 |
| 更新 DTO 不含权限 / 归属字段（批量赋值）：`UpdateMap` 无 `dept_id` / `created_by` 等权限、归属语义字段 | 通用准则 / OWASP | grep `UpdateMap` 字段与更新赋值，权限 / 归属字段来自请求体即违例 |
| 接受 URL 的参数过白名单（SSRF）：服务器按用户给的 URL 发请求前，协议与目标主机过白名单 | 通用准则 / OWASP | grep 服务器端外发调用（HttpClient 等），URL 来自请求参数即查白名单校验 |
| 重定向参数白名单（开放重定向）：跳转目标只取相对路径或白名单域 | 通用准则 / OWASP | grep 重定向目标来自 query 的写法，无白名单校验即违例 |
| 分页上限：页大小有上限并生效，防无界拉取（资源耗尽 / 批量导出风险；口径同 E2） | 通用准则 / OWASP | 查询 DTO 继承 `PageQueryDto` 或另有上限校验，无上限即违例 |
| 导出接口有权限与数据范围：导出端点挂 `[PermissionAuthorize]`，数据范围过滤与列表同口径 | 通用准则 / OWASP | 导出端点核对权限特性与查询条件 |
| 生产不回显异常细节：异常响应与错误页不带堆栈、SQL、内部路径 | 通用准则 / OWASP | grep 异常处理与错误页配置，生产回显细节即违例 |
| CORS 允许源不配 `*` 且不与凭据同开：允许源用显式清单 | 通用准则 / OWASP | grep `AllowAnyOrigin` 与 `AllowCredentials`，两者同用即违例 |
| 本轮有安全报告（运行目录 `sec/<runId>/security-report.json`；`sec/` 下多个运行目录时，只看**有 `security-report.json` 的**、取时间戳形态（`YYYYMMDD-HHmmss`）的 runId 中最大者（字典序即时间序；非此形态的目录、deps 的 `review-<日期>` 都不参与））时，只有 `status: 'finding'` 且级别 Critical / Major 的并入本报告发现清单：级别沿用、来源注明 `tool-sec-test`；`fixed` / `deferred` / `excluded` 的不并入；`unconfirmed`（未确认线索）不并入发现清单，在报告「歧义与待确认」记一句：安全报告结论 <P 级>、未确认线索 N 条，见 security-report.md | `tool-sec-test`「report-format」 | 读最新一轮 `security-report.json`，`findings` 按 `status` 与级别逐条对照并入情况 |

---

## G. 文档与流程

| 检查点 | 来源 | 检查方法 |
|--------|------|----------|
| 后端 `plan.md` / `changelog.md` / `spec.md` 存在且与代码一致（插件建项的全栈布局下三者在 Admin 解决方案根 `backend/{ProjectName}.Admin/`，与 `.slnx` 同级） | `flow-backend` | 三份文档存在且 changelog 有本次条目 |
| 前端 `frontend/{子系统}/spec.md` + `specs/{页面}.md` 存在且与代码一致 | `flow-frontend` | 文档存在且反映变更 |
| changelog 渲染文件齐全（Web: `public/changelog.md`+`viewer.html`+`marked.min.js`；小程序: `static/` 同款） | `flow-frontend` | 三件齐全 |
| 中文注释完整（后端 XML `///`/前端 JSDoc + 行内） | `flow-backend` / `flow-frontend` | 关键位置有注释（Stop Hook 也会查） |
| `dotnet build` 0 警告；前端 `npm run type-check`（Web 工程为 `vue-tsc -b`；直接跑 `vue-tsc --noEmit` 对方案式 tsconfig 是空跑，只适用于小程序工程）/ `npm run build` 通过 | `flow-backend` / `flow-frontend` | 运行构建 |
| 文档驱动流程合规：非模板新功能有需求澄清痕迹；spec 先于编码 | `flow-backend` | 流程顺序合规 |
| 无 `TODO`/`FIXME`/占位代码残留 | `flow-backend` | grep `TODO`/`FIXME` |

---

## 速查：最易出 Critical 的高信号规则

审查时优先扫这些（命中即 Critical 或 Major）：

1. `DateTime.Now` 写入 `timestamptz` 列 → **Critical**（运行时必抛 `InvalidCastException`）
2. `[HttpPut]`/`[HttpDelete]`/`[HttpPatch]` → **Major**（网关屏蔽）
3. Controller 返回匿名对象或 EF 实体 → **Major**
4. 变更端点缺 `[PermissionAuthorize]` 或 `[OperLog]` → **Major**
5. 直接 `_tokenCache.SetTokenInvalidationTime` → **Major**
6. `appsettings.json` 含真实密钥 → **Critical**（安全）
7. SQL 字符串拼接 → **Critical**（注入）
8. `View`/缓存含 `password_hash` → **Critical**（敏感泄露）
9. 前后端权限串不一致 → **Major**（按钮不显示或 403）
10. 缺 `dept_id` 索引 → **Major**（权限过滤 Seq Scan）
11. 手写分页 / 直接 `el-pagination` → **Major**
12. 批量操作后未删缓存 → **Major**（脏数据）
13. 唯一键写入未用 `SaveChangesWithUniqueGuardAsync`（裸 `DbUpdateException` 冒泡成 500 / 手写 `IsUniqueViolation` catch）→ **Major**
14. 首页 / 仪表盘 / 概览页进入时发多个业务请求，且页面 spec 无偏离说明 → **Major**（`tool-digital-twin` 生成的场景页豁免）
15. 互不依赖的初始请求串行瀑布 → **Major**
16. 引用数据（字典 / 配置 / 权限 / 菜单 / 部门等）在请求路径上直接查库，未走缓存域 → **Major**
17. 请求路径内循环写库 / 循环调用外部接口 / 超过 1000 行的批量处理 / 日志·埋点·审计类数据在请求内逐条写库 → **Major**
18. 对未限制行数的数据集 `ToListAsync()` 后在应用层聚合（`GroupBy` / `Sum` / `Distinct`）→ **Major**
19. 安全守卫只加在一个宿主——JWT 信任域横跨 Admin / Service，守卫必须放框架层或每个宿主都注册（M-001 的教训：需改密令牌可直连 Service 绕过强制）→ **Major**
20. 配置键名以 `password` / `key` / `token` / `secret` / `salt` / `credential` / `pepper` 等敏感后缀结尾 → **Major**（配置页掩码成 `******`，布尔开关失效；完整后缀清单见 framework-guide 手册 admin-template.md 的 `SystemConfigKeys` 表下注）
21. 新模块的菜单只插了库、没进 `Data/MenuSync.cs` 的 `BuildDefinitions()`（或按钮权限串与 `[PermissionAuthorize]` 不一致）→ **Major**（手插的行换库即丢；没有页面定义模块在后台里进不去）

> 14–18 只对本次新写或改动的代码定级；模板内置模块的存量写法记为已知存量（Info），见「E. 性能」前的定级口径。
