# Service 模板：ServiceDbContext、Startup.cs、框架管道、Redis、appsettings 与 Program.cs

本篇讲 Service 微服务模板（`dotnet new thirdnet-service`）生成工程里**自带的结构与配置**：独立的数据上下文、复用 Admin 基础设施的 Startup.cs、与 Admin 共用的框架管道与中间件、Redis 与 appsettings 配置、Program.cs 的启动流程，以及在微服务里加业务模块与迁移命令。Service 与 Admin 项目共享认证、权限体系与本地环境，但拥有独立的业务数据库，并自带一份 Common / Cache 副本。创建命令、前提与生成的目录结构见 `flow-scaffold`（用 Skill 工具加载）；Admin 主工程的对应内容见 [admin-template.md](admin-template.md) 与 [startup-pipeline.md](startup-pipeline.md)。

> 路径约定：本篇列出的是**生成项目内**的相对路径（相对 Admin 解决方案根），`{ProjectName}` / `{ServiceName}` 为占位符。

## ServiceDbContext

Service 使用独立的 DbContext 和 schema（Service 模板 0.0.69 起默认 schema 按程序集名推导，规则在 `ServiceSchema.Resolve`：去掉 `.Database` / `.API` 后缀、转小写、非 `[a-z0-9_]` 换成 `_`、撞 `public` / `admin` / `service` 等保留名加 `svc_` 前缀；更早的模板默认 schema 是 `service`）：

```csharp
public class ServiceDbContext : DbContext
{
    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        // 同库、按服务名分 schema：由程序集名推导（MyCompany.OrderService.Database → mycompany_orderservice）
        // ⚠ 已有存量数据的项目（0.0.68 及之前生成，表在 schema "service" 里）：升级时【不要】采用这一行，
        //   保留原来的 modelBuilder.HasDefaultSchema("service")——采用了而数据仍在 service schema，启动不报错但业务表查询全部 42P01；
        //   此时也不要用 `dotnet ef migrations add` 生成迁移（EF 会生成 DropTable(service.*)，应用即丢全部数据）。
        //   升级时的处置见 tool-upgrade 的「版本专属事项」
        modelBuilder.HasDefaultSchema(ServiceSchema.Resolve(typeof(ServiceDbContext).Assembly.GetName().Name));

        // 自动扫描配置类（实体配置统一放 EntityConfigurations/，约定优于配置）
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(ServiceDbContext).Assembly);

        // 注意：Service 模板的 ServiceDbContext 不注册 xmin 乐观并发字段
        // （与 Admin 的 AdminDbContext 不同；如个别实体需要并发控制，请在对应 EntityConfiguration 中单独配置）。
    }
}
```

## Startup.cs 配置

Service 的 Startup.cs 复用 Admin 的基础设施层：

```csharp
public void ConfigureServices(IServiceCollection services)
{
    // 1. 基础设施（与 Admin 完全一致）
    services.AddResponseCompression(options => { options.EnableForHttps = true; });
    services.AddThirdNetCors(Configuration);
    // AddAdminCommonInfrastructure 内部会调用 AddRedisExtensionService（先于 AddThirdNetMvcWithPostgresql），此处不要重复注册 Redis
    // 第二参数为主程序集名字符串（与 [startup-pipeline.md](startup-pipeline.md) 的 "{ProjectName}.Admin.APIService" 形式一致，Service 传 "{ServiceName}.API"）
    services.AddAdminCommonInfrastructure(Configuration, "{ServiceName}.API");

    // 2. Service 数据库
    services.AddPooledDbContextFactory<ServiceDbContext>(options =>
    {
        options.UseNpgsql(connectionString,
            b => b.MigrationsAssembly("{ServiceName}.Database"));
    });

    // 3. 缓存上下文（连接 Admin 业务库——缓存域回退 SQL 查询 admin.* schema 表，须与 AdminDbContext 同库；勿用框架库 DefaultConnectionString，否则 admin.* 不可达）
    services.AddPooledDbContextFactory<CacheDbContext>(options =>
    {
        options.UseNpgsql(connectionString);  // 业务库连接串（ConnectionString，与第 2 步 ServiceDbContext 共用同一变量）
    });

    // 4. 健康检查
    services.AddHealthChecks()
        .AddNpgSql(...).AddRedisHealthCheck();

    // 5. 认证授权（与 Admin 共享，无需 IAccountValidator；IApiKeyValidator → CachedApiKeyValidator 的覆盖在 AddAdminCacheServices 里，Service 宿主同样生效）
    services.AddAdminCacheServices();
    services.AddScoped<OperatorContext>();
    services.AddScoped<IOperatorContext>(sp => sp.GetRequiredService<OperatorContext>());  // IOperatorContext 接口来自 {ProjectName}.Common.Interfaces
    services.AddScoped<IPermissionProvider, CachePermissionProvider>();
    services.AddSingleton<IGetAccountTokenKey, AccountTokenKeyProvider>();  // 必须注册：否则用框架默认 DefaultGetAccountTokenKey（按用户名取 key），与 Admin 写入的 token.time.{userType}.{userId} 对不上，强退/改密对 Service 不生效（类在 {ProjectName}.Common.Auth，接口在 ThirdNet.Vibe.WebAPI）

    // 操作日志：带 [OperLog] 的业务接口写入框架库 admin.t_sys_oper_log（与 Admin 同一套批量写入；Service 模板 0.0.69 起）
    services.AddDatabaseOperLog();

    // 6. 业务服务（按需添加）
    // services.AddScoped<OrderService>();

    // 7. 帮助页 + 版本控制 + 控制器（宿主级操作日志过滤器）
    services.AddAdminCommonHelpPage(Configuration);
    services.AddAdminCommonControllers(options =>
    {
        options.Filters.Add<OperLogFilter>();
    });
}
```

**与 Admin 的区别**：
- Service 不注册 `IAccountValidator`（用户认证由 Admin 处理）
- `IApiKeyValidator` → `CachedApiKeyValidator` 的覆盖在 `AddAdminCacheServices` 里（Admin 模板 0.0.85 / Service 模板 0.0.69 起），两个宿主同样生效，不必自行注册；目标端点仍标 `[ProviderAuthorize]` 或 `ApiKey` 策略（WebAPI 0.0.41 起默认策略不再收 API Key）；请求头是 `Authorization: Bearer sk-…`，`X-API-Key` 已停收（见 be-auth）。更早的 Service 模板不覆盖 `IApiKeyValidator`、Key 认证一律失败
- Service 宿主也接入操作日志与时区校验（Service 模板 0.0.69 起）：`AddDatabaseOperLog()` + `AddAdminCommonControllers` 里挂 `OperLogFilter`，带 `[OperLog]` 的业务接口写框架库 `admin.t_sys_oper_log`；`Program.cs` 调 `DisplayTimeZoneValidator.Validate`、`appsettings.json` 显式写 `DisplayTimeZone` / `DisplayTimeZoneStrict`（与 Admin 同口径，见 [admin-template.md](admin-template.md) 对应行）。更早的 Service 模板不注册 `OperLogFilter`、操作日志统一由 Admin 处理
- Service 使用 `ServiceDbContext` 而非 `AdminDbContext`
- CacheDbContext 连接 Admin 业务库（`ConnectionString`，与 ServiceDbContext 共用），勿用框架库 `DefaultConnectionString`——缓存域回退查询 admin.* schema 表，须与 AdminDbContext 同库

> **全局守卫不需要在 Service 里添加**：框架已随 `AddMvc` 默认注册 `PasswordChangeRequiredAttribute`（`AddThirdNetDefaultMvc` 内；Service 经第 1 步 `AddAdminCommonInfrastructure` → `AddThirdNetMvcWithPostgresql` 间接调用），Service 的 Startup 保持上面第 7 步的 `AddAdminCommonControllers(...)`（只挂 `OperLogFilter`）即可。行为影响：需改密的管理员令牌调 Service 端点返回 403 `password_change_required`；登录后自服务端点须在强制改密期间可用的，标 `[AllowDuringPasswordChange]`，或在该 Service 的 appsettings 配 `ThirdNetGuard:EnablePasswordChangeGuard=false`（优先用特性豁免）。终端隔离不走过滤器：微服务自己的管理端业务控制器继承自带 Common 副本里的 `AdminControllerBase`（类上 `ManagerUser` 策略，随模板下发的 `HealthManagerController` 就是这么写的），就拒收小程序令牌、API Key 与管理端应用签名（状态码见 be-auth「认证」）；匿名端点带小程序令牌访问照常放行；刷新接口在「请求体里的刷新令牌属于另一个终端」时仍返回 401 `invalid_user_type`（管理端 `refresh` / `public-refresh` 与小程序 `/api/app/auth/refresh`，均在 Admin）。规则与白名单清单见 be-auth「需改密令牌服务端强制」「认证」。

## 框架管道与中间件

`AddThirdNetMvcWithPostgresql` 自动注册的组件清单、`UseThirdNetMvc` 中间件执行顺序见下面两节——Service 与 Admin 共用同一套框架管道，了解执行顺序有助于排查认证/授权问题。

### AddThirdNetMvcWithPostgresql 内部注册

`AddThirdNetMvcWithPostgresql` 是框架核心注册方法，一次调用自动注册以下组件：

| 分类 | 注册内容 | 说明 |
|------|---------|------|
| MVC | `CustomExceptionFilter` | 全局异常，`WebApiException` 返回对应 HTTP 状态码 |
| MVC | `ValidateModelAttribute` | 自动校验 ModelState |
| MVC | `DefaultResultHeaderFilter` | 自动加 `X-Content-Type-Options: nosniff` / `X-Frame-Options: deny` 安全头 |
| MVC | `PasswordChangeRequiredAttribute` | **框架全局守卫**（`Filters/`）：需改密令牌（`pwd_change_required` 声明）只放行标 `[AllowDuringPasswordChange]` 的端点（403 `password_change_required`，匿名端点自动豁免）。Admin / Service 等全部宿主自动获得，**Startup 不要重复注册**。WebAPI 0.0.41 起只有这一项；0.0.39 及更早另有一项拒收小程序令牌的 `ManagerUserTypeGuardAttribute`，已删除 |
| 选项 | `ThirdNetGuardOptions` | 自配置节 `ThirdNetGuard` 绑定（未配置项取默认）：`EnablePasswordChangeGuard`（默认 true）与 `PasswordChangeRequiredErrorCode` / `PasswordChangeRequiredMessage` |
| MVC | JSON 序列化 | 小写策略 + DateTime 转换器 |
| 认证 | Basic + Bearer + ApiKey | 三个认证 scheme。API Key 从 WebAPI 0.0.41 起走 `Authorization: Bearer sk-…`（`X-API-Key` 已停收）；ApiKey 方案能否认证成功取决于宿主有没有覆盖 `IApiKeyValidator`（Admin 与 Service 模板都经 `AddAdminCacheServices` 覆盖为 `CachedApiKeyValidator`，见 be-auth） |
| 授权 | 默认策略 + 三个具名策略 | 默认策略（不带参数的 `[Authorize]`）只收 Basic 与 Bearer；`ManagerUser` 只收管理端登录令牌、`ApiKey` 只收 API Key、`ApplicationSignature` 只认应用签名（登录令牌不是凭据，带令牌调是 401；给「应用签名换令牌」的端点用，WebAPI 0.0.41 起）（策略名在 `ThirdNetPolicies`）。WebAPI 0.0.41 起没有 `Logon` / `Basic` / `Both` 三个旧策略（0.0.39 及更早有，已删除） |
| 授权 | 通配符授权 | 支持角色通配符 `*` |
| 缓存 | 应用/IP/角色缓存 | 内存缓存 |
| 日志 | 访问日志 + 后台日志 | 批量写入 |
| 批量 | `IDbAsyncBulk` | PostgreSQL 批量操作（Transient） |
| 其他 | `ICheckClient`/`IAccountTokenTimeCache` 等 | 客户端签名、Token 检测；`ICheckClient` / `IRolesProvider` / `IApiKeyValidator` 各有默认实现，`IApiKeyValidator` 的默认实现是 no-op |

> **Redis 不在此方法内注册**。Admin / Service 经 `AddAdminCommonInfrastructure` 间接调用本方法时，`AddAdminCommonInfrastructure` 内部会先调用 `AddRedisExtensionService`，业务 Startup **不要**再重复注册；只有直接单独调用 `AddThirdNetMvcWithPostgresql` 时才需自己先调 `AddRedisExtensionService`，顺序必须先于这里。

### 中间件执行顺序

`UseThirdNetMvc` 内部中间件执行顺序：

| 序号 | 中间件 | 说明 |
|-----|-------|------|
| 1 | `UseForwardedHeaders` | 处理反向代理头 |
| 2 | `UseThirdNetIpBlackList`（`BlackIpMiddleware`） | IP 黑名单拦截（WebAPI 0.0.41 起）：来源 IP 命中未过期的精确地址或 CIDR 网段时回 403、不写响应体，`/health*` 不豁免；`IpBlackList:Enabled` 默认 `true`，设为 `false` 时不注册（黑名单只保留管理功能）。排在 ForwardedHeaders 之后（代理后面拦的是还原出来的客户端 IP）、限流之前——被封禁的来源不占限流配额 |
| 3 | `UseRateLimiter` | 限流中间件（消费 `AddThirdNetIpAndApplicationPathRateLimiting` 注册的策略；`RateLimiting:Enabled` 默认 `false`，显式开启后全局生效，或端点加 `[EnableRateLimiting]` 消费）。只在宿主注册了 `RateLimiterOptions` 时才挂（WebAPI 0.0.42 起：只引框架库、没注册限流的宿主不再在 `UseThirdNetMvc` 处抛异常） |
| 4 | `UseThirdNetUseExceptionHandler` | 全局异常处理 |
| 5 | `UseRouting` | 路由匹配 |
| 6 | `RequestLoggerMiddleware` | 访问日志记录 |
| 7 | `UseAuthentication` | 认证中间件 |
| 8 | `UseAuthorization` | 授权中间件 |
| 9 | `AccountTokenCheckMiddleware` | Token 有效性检查 |
| 10 | `MapControllers` | 映射控制器路由 |

**注意**：不要在 `UseThirdNetMvc` 外部手动添加认证/授权中间件，会导致重复执行；IP 黑名单同理（WebAPI 0.0.41 起框架已自动挂载 `BlackIpMiddleware`，不要再手动 `UseMiddleware`）。

**宿主级的装配顺序**（Admin 模板 0.0.85 / Service 模板 0.0.69 起，两个宿主共用扩展 `UseAdminCommonMiddleware`）：`UseResponseCompression` → `UseThirdNetMvc`（上表）→ `UseThirdNetVersioningHelpPage`。帮助页排在 `UseThirdNetMvc` 之后——`/help` 没有匹配端点时会穿过整条安全管道（IP 黑名单 / 限流 / 异常处理 / 访问日志 / 认证），不再绕过；更早的模板把帮助页排在 `UseThirdNetMvc` 之前。

## Redis 配置

Redis 由第 1 步 `AddAdminCommonInfrastructure` 内部的 `AddRedisExtensionService(Configuration)` 注册（先于 `AddThirdNetMvcWithPostgresql`），Startup **无需**再写这一行；只有脱离 `AddAdminCommonInfrastructure` 单独装配框架时才自己调用，且必须先于 `AddThirdNetMvcWithPostgresql`。本项目只需在 `appsettings.json` 配置：

```json
{
  "RedisExtension": {
    "Connection": "Redis连接地址（host:port,password=xxx）",
    "KeyPrefix": "admin.api",
    "DefaultDatabase": 0
  }
}
```

| 属性 | 说明 |
|------|------|
| `Connection` | Redis 连接字符串 |
| `KeyPrefix` | 缓存键前缀。模板值是 `admin.api`：与 Admin 共用同一 Redis 时必须同 db 编号 + 同 KeyPrefix——本服务启动要清 Admin 写的 `admin.menu.tree`，前缀对不上就清不到，菜单最长 24h 不同步 |
| `DefaultDatabase` | 默认数据库编号（模板值 0，与 Admin 同库） |

## 配置文件管理

本手册只列 Service 模板自带的配置文件事实（随包下发哪些文件、完整模板、示例与常见配置项说明）；模板值格式、新增配置项顺序、字段一致性、版本控制与安全、新成员入职、CI/CD 注入等写法约定见 `flow-backend` 技能「配置文件约定」，生产环境的配置清单（`deploy/.env.example`）由 `tool-env-config-extract` 生成——每个键必填还是可选、是否必须沿用旧值，以它扫项目代码的结果为准。

- **模板随包下发**：`appsettings.json` 是提交到版本库的配置模板，敏感值为说明性字符串；`appsettings.Development.json` 含本地开发真实值、覆盖模板对应项，Service 模板 0.0.59 起（Admin 模板 0.0.68 起）随包下发一份（指向共享根 `docker-compose.yml` 的库与 Redis），不入库；生产环境配置由部署阶段注入，不入库。
- **三个文件**：`appsettings.json`（配置模板，全量配置节结构）、`appsettings.Development.json`（本地开发覆盖值）、生产环境配置（部署时注入）。

### 完整 appsettings.json 模板

新建微服务项目时，`appsettings.json` 应包含以下标准配置节（根据项目需要增减；键清单对照模板源码核过）：

```json
{
  // 服务监听地址（模板值 http://localhost:5001，与 Admin 的 5000 错开）
  "Urls": "http://localhost:5001",

  // 反向代理 / 网关的可信代理：两个列表都为空时框架只信任本机回环地址
  "KnownProxies": [], // 例：["10.0.0.1"]
  "KnownIPNetworks": [], // 例：["10.0.0.0/8"]

  // 数据库连接字符串
  "DefaultConnectionString": "框架配置库连接字符串（Host=localhost;Port=5432;Username=xxx;Password=xxx;Database=xxx）",
  // 服务库连接串：存储服务自有业务数据；ServiceDbContext 与 CacheDbContext 共用，
  // Startup.cs / MigrateHelper.cs 以 Configuration["ConnectionString"]! 读取，不可缺失
  "ConnectionString": "服务数据库连接字符串（Host=localhost;Port=5432;Username=xxx;Password=xxx;Database=xxx）",

  // Redis 缓存配置（KeyPrefix / DefaultDatabase 须与 Admin 一致，原因见上「Redis 配置」）
  "RedisExtension": {
    "Connection": "Redis连接地址（host:port,password=xxx）",
    "KeyPrefix": "admin.api",
    "DefaultDatabase": 0
  },

  // JWT 认证配置（与 Admin 共享同一密钥对）
  "JwtOptions": {
    "public_key": "JWT公钥",
    "private_key": "JWT私钥",
    "type": "SM2"
  },

  // Swagger 帮助页面（Versions：分组名 → 显示名，SwaggerHelper 据此生成各分组的 swagger 端点）
  "HelpPage": {
    "CompanyName": "ThirdNet",
    "ConfigFiles": [],
    "Description": "服务描述",
    "Title": "服务名称 API",
    "Url": "API服务地址（如 http://localhost:5001）",
    "Versions": {
      "service": "service"
    }
  },

  // 全局限流：Enabled=false 不生效；置 true 后按客户端 IP 分桶、每分钟 Times 次，/health* 探活路径豁免
  "RateLimiting": {
    "Enabled": false,
    "Times": 1000
  },

  // 跨域配置：AllowedOrigins 为字符串数组，通配符的匹配语义见 [backend-framework.md](backend-framework.md) 的 CorsOptions 行；
  // 数组为空不放行任何来源，未配置 Cors 节时不注册 CORS 策略
  "Cors": {
    "AllowedOrigins": []
  },

  // 时间显示时区（Service 模板 0.0.69 起显式写入；须与 Admin 取同一值）：进程时区与 DisplayTimeZone 不一致时默认拒绝启动，
  // DisplayTimeZoneStrict=false 降级为告警；容器部署在 Dockerfile / compose 设 TZ 与它一致
  "DisplayTimeZone": "Asia/Shanghai",
  "DisplayTimeZoneStrict": true,

  // 访问日志自动清理
  "VisitLog": {
    "CleanupStrategy": "Archive",
    "CleanupEnabled": true,
    "CleanupRetentionDays": 30
  },

  // 系统级管理密钥（X-Admin-Secret）；未配置时管理密钥接口拒绝所有请求
  "AdminSecret": ""
}
```

### appsettings.Development.json 示例

模板随包下发这份文件（Admin 模板 0.0.68 起、Service 模板 0.0.59 起；2026-12-14 在 Admin 0.0.70、Service 0.0.62 的已发布包上核过）：两个连接串都指向共享根 `docker-compose.yml` 起的本地库（端口 15432），Redis 是 `127.0.0.1:16379`，JWT 密钥对与 Admin 是同一对，微服务另有 `Urls: http://localhost:5001`。所以生成项目之后**不需要手动创建它**，`docker compose up -d` 之后直接运行。要连自己的库时再改；下面是一份连自有开发环境的示例（结构参考）：

```json
{
  "DefaultConnectionString": "Host=localhost;Port=5432;Username=devuser;Password=devpass;Database=myapp_dev",
  "ConnectionString": "Host=localhost;Port=5432;Username=devuser;Password=devpass;Database=myapp_service_dev",

  "RedisExtension": {
    "Connection": "localhost:6379,password=devpass",
    "KeyPrefix": "admin.api"
  },

  "JwtOptions": {
    "public_key": "MIIBIjANBgkq...开发环境公钥...",
    "private_key": "MIIEvgIBADAN...开发环境私钥...",
    "type": "SM2"
  },

  "HelpPage": {
    "Title": "MyApp API",
    "Description": "MyApp 开发环境 API 文档",
    "Versions": {
      "service": "service"
    }
  },

  "Cors": {
    "AllowedOrigins": ["http://localhost:5173", "http://localhost:3000"]
  }
}
```

> 示例中的值仅为本地开发环境配置；开发配置不入库的约定见 `flow-backend`「配置文件约定」。

### 版本控制事实

Admin 模板 0.0.72 起，解决方案根自带 `.gitignore`（模式不带前导斜杠，覆盖同在根下生成的微服务子目录里的 `appsettings.Development.json` / `appsettings.Production.json`）。忽略规则与安全约定见 `flow-backend`「配置文件约定」；模板版本与基线说明见 [project-creation](../../flow-scaffold/references/project-creation.md)「事实依据」。

### 常见配置项说明

| 配置节 | 属性 | 说明 |
|--------|------|------|
| 顶层 | `Urls` | 服务监听地址（模板值 `http://localhost:5001`） |
| 顶层 | `KnownProxies` / `KnownIPNetworks` | 反向代理 / 网关的可信代理 IP 与 CIDR 网段；两者都为空时框架只信任本机回环地址 |
| 顶层 | `DefaultConnectionString` | PostgreSQL 框架配置库连接字符串 |
| 顶层 | `ConnectionString` | 服务业务库连接字符串（`ServiceDbContext` 与 `CacheDbContext` 共用；`Startup.cs` / `MigrateHelper.cs` 以索引器读取，不可缺失） |
| `RedisExtension` | `Connection` | Redis 连接地址（host:port,password=xxx） |
| `RedisExtension` | `KeyPrefix` | 缓存键前缀（模板值 `admin.api`，与 Admin 同库同前缀，见上「Redis 配置」） |
| `RedisExtension` | `DefaultDatabase` | 默认数据库编号（模板值 0） |
| `JwtOptions` | `public_key` | JWT 公钥 |
| `JwtOptions` | `private_key` | JWT 私钥 |
| `JwtOptions` | `type` | 模板值 `SM2`；代码没有读取点，签名算法由 `AddAdminCommonInfrastructure` 固定按国密注册（与 Admin 相同，见 [admin-template.md](admin-template.md) 的 `JwtOptions` 行） |
| `HelpPage` | `Title` / `Description` / `CompanyName` / `Url` / `ConfigFiles` | Swagger 文档标题、描述、公司名、服务基地址、额外的 XML 注释文件 |
| `HelpPage` | `Versions` | Swagger 分组（分组名 → 显示名，如 `service`），`SwaggerHelper` 据此生成分组端点 |
| `RateLimiting` | `Enabled` / `Times` | 全局限流开关与每客户端每分钟上限（模板值 `false` / 1000）；`/health*` 豁免 |
| `IpBlackList` | `Enabled` | IP 黑名单拦截开关：框架默认 `true`，WebAPI 0.0.41 起 `UseThirdNetMvc` 自动挂 `BlackIpMiddleware`（Admin / Service 宿主一样）。Service 模板的 `appsettings.json` 没有写这一节，取默认即启用；要关掉才加 `"IpBlackList": { "Enabled": false }`（关掉后不拦截，只保留 Admin 的管理功能 `api/manager/api-blacklist`）。`/health*` **不**豁免。从 Admin 模板 0.0.78 及更早升级：框架库里有未过期封禁记录的来源升级后立即被拦，上线前核对黑名单表 |
| `Cors` | `AllowedOrigins` | 允许的跨域来源（字符串数组，`*` 通配符的匹配语义见 [backend-framework.md](backend-framework.md) 的 CorsOptions 行）；数组为空不放行任何来源，未配置 `Cors` 节时不注册 CORS 策略 |
| 顶层 | `DisplayTimeZone` / `DisplayTimeZoneStrict` | 时间显示时区与严格开关（Service 模板 0.0.69 起显式写入，模板值与 Admin 相同、须与 Admin 一致；语义见 [admin-template.md](admin-template.md) 对应行） |
| `VisitLog` | `CleanupStrategy` / `CleanupEnabled` / `CleanupRetentionDays` | 访问日志自动清理：归档或删除、是否启用、保留天数（模板值 30） |
| 顶层 | `AdminSecret` | 系统级管理密钥（`X-Admin-Secret`）；未配置时管理密钥接口拒绝所有请求 |

## Program.cs

> **关于 `BuildAdminWebHost` 命名**：虽然方法名包含"Admin"，但它是框架提供的通用构建方法，Admin 和 Service 项目均使用此方法。名称中的"Admin"是框架历史命名，不影响 Service 项目的功能。

```csharp
using ThirdNet.Vibe.WebAPI;
using {ProjectName}.Common.Hosting;

namespace {ServiceName}.API
{
    public class Program
    {
        public static async Task Main(string[] args)
        {
            var host = AdminHostBuilder.BuildAdminWebHost<Startup>(args);

            // 时间显示口径校验（与 Admin 同口径；Service 模板 0.0.69 起）：进程时区与 DisplayTimeZone 不一致时默认拒绝启动
            //（DisplayTimeZoneStrict=false 降级为告警）。另需 using Microsoft.Extensions.Configuration / Microsoft.Extensions.Logging
            DisplayTimeZoneValidator.Validate(
                host.Services.GetRequiredService<IConfiguration>(),
                host.Services.GetRequiredService<ILoggerFactory>().CreateLogger("Program"));

            // MigrateHelper 的 IHost 扩展：迁移 ServiceDbContext，
            // 再由 ServiceMenuSync.SyncAsync 把本服务菜单直写 admin.t_sys_menu，有变更则 MenuCache.RemoveMenuTree() 清菜单树缓存
            await host.InitializeDatabasesAsync();

            // 上报本服务的接口清单、权限目录与 scope 目录（Service 模板 0.0.67 起多这三行；都按服务域分区，只增删本域的行）。
            // 框架库的表由 Admin 迁移建出：Admin 尚未升级时 scope 目录表还不存在，那一步会记错误日志并跳过，升级 Admin 后重启本服务即可
            await host.InitializeFunctionTableAsync();
            await host.InitializePermissionCatalogTableAsync();
            await host.InitializeScopeCatalogTableAsync();

            await host.RunAsync();
        }
    }
}
```

> - **时区校验先于迁移**（Service 模板 0.0.69 起）：`DisplayTimeZoneValidator.Validate` 在 `InitializeDatabasesAsync` 之前执行。UTC 容器没设 `TZ` 时进程时区与 `DisplayTimeZone` 对不上，升级后的 Service 会拒绝启动——升级时的处置见 tool-upgrade 的「版本专属事项」。
> - **升级顺序先 Admin 后微服务**（WebAPI 0.0.41 / Service 模板 0.0.67 起）：`t_scope_catalog` 的建表迁移在 Admin 的框架库迁移里；微服务先重启时表还不存在，那一次 scope 同步会跳过并记一条错误日志，Admin 升级后要把微服务再重启一次。0.0.65 及更早的 `Program.cs` 在 `InitializeDatabasesAsync` 之后直接 `RunAsync`——只把 NuGet 版本调上去不会带来这三行，用 `thirdnet-migrate` 升级时没改过的 `Program.cs` 会自动带上，改过的要手工合并。
> - **微服务启动时的接口重载检查**（Service 模板 0.0.67 起，与 Admin 一直有的检查相同）：上报接口清单时，`domain + controller + action` 相同但路径或方法不同的重载会让启动失败——有这种写法的微服务先把动作拆成不同的名字。各服务的 domain 取进程名小写，必须唯一。
> - `InitializeFunctionTableAsync` / `InitializePermissionCatalogTableAsync` / `InitializeScopeCatalogTableAsync` 是框架库 `ThirdNetDatabaseHelper` 的 `IHost` 扩展（见 [backend-framework.md](backend-framework.md)「DI 与管线扩展」）。

## 添加业务模块

在 Service 中添加业务模块的步骤与 Admin 一致，请参考以下技能：

1. **实体** — `be-data`（使用 ServiceDbContext 和自定义 schema）
2. **缓存** — `be-cache`（在 CacheServiceExtensions 中注册）
3. **API** — `be-api`（Controller、Service、DTO）
4. **权限** — `be-auth`（使用 `module:entity:action` 格式的权限字符串）

### 迁移命令

`dotnet ef migrations add` 需要手动执行以生成迁移文件；`dotnet ef database update` **不需要**——Service 启动时 `InitializeDatabasesAsync()` 自动应用迁移（见上文 Program.cs），只有本地调试要显式回滚到某个迁移时才用。在 Admin 解决方案根执行（路径相对解决方案根）。`--context` 必须带：Service 的启动工程同样登记了框架库 `ThirdNetDbContext`，不带会报 `More than one DbContext was found`；微服务的迁移直接在 `Migrations/` 根下，不需要 `--output-dir`（Admin 的业务迁移在子目录，命令见 be-data「迁移命令」）：

```bash
dotnet ef migrations add AddOrderEntity \
  --project {ServiceName}/{ServiceName}.Database \
  --startup-project {ServiceName}/{ServiceName}.API \
  --context ServiceDbContext

# 仅显式回滚时使用（参数同上）
dotnet ef database update <MigrationName> \
  --project {ServiceName}/{ServiceName}.Database \
  --startup-project {ServiceName}/{ServiceName}.API \
  --context ServiceDbContext
```

## 连接字符串配置

开发配置随模板就绪，不需要手填：`{ServiceName}.API/appsettings.Development.json` 与 Admin 指向同一个库、同一个 Redis db、同一对 JWT 密钥，监听 `http://localhost:5001`。在微服务实例根运行 `dotnet run --project {ServiceName}.API`，`GET http://localhost:5001/health/ready` 返回 200 即就绪。要连自己的库时改这个文件。

容器只在共享根起（`docker-compose.yml` 在 Admin 解决方案根），微服务目录里不要再起一套——会撞端口。端口冲突时要改共享根的 `docker-compose.yml`，并同步根目录下每一份 `appsettings.Development.json`（Admin 一份，每个微服务各一份）。

| 连接字符串 | 用途 |
|-----------|------|
| ConnectionString | Service 业务数据库（ServiceDbContext）+ 缓存回退查询目标（指向 Admin 业务库，CacheDbContext 据此读取 admin.* schema 表） |
| DefaultConnectionString | 框架数据库（ThirdNetDbContext），仅框架库——admin.* 不在此库，勿用于 CacheDbContext |
