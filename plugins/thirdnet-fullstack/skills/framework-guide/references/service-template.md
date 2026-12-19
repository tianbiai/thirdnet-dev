# Service 模板：ServiceDbContext、Startup.cs、框架管道、Redis、appsettings 与 Program.cs

本篇讲 Service 微服务模板（`dotnet new thirdnet-service`）生成工程里**自带的结构与配置**：独立的数据上下文、复用 Admin 基础设施的 Startup.cs、与 Admin 共用的框架管道与中间件、Redis 与 appsettings 配置、Program.cs 的启动流程，以及在微服务里加业务模块与迁移命令。Service 与 Admin 项目共享认证、权限体系与本地环境，但拥有独立的业务数据库，并自带一份 Common / Cache 副本。创建命令、前提与生成的目录结构见 `flow-scaffold`（用 Skill 工具加载）；Admin 主工程的对应内容见 [admin-template.md](admin-template.md) 与 [startup-pipeline.md](startup-pipeline.md)。

> 路径约定：本篇列出的是**生成项目内**的相对路径（相对 Admin 解决方案根），`{ProjectName}` / `{ServiceName}` 为占位符。

## ServiceDbContext

Service 使用独立的 DbContext 和 schema：

```csharp
public class ServiceDbContext : DbContext
{
    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        // 自定义 schema（如 "order"、"inventory" 等）
        modelBuilder.HasDefaultSchema("service");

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

    // 5. 认证授权（与 Admin 共享，无需 IAccountValidator）
    services.AddAdminCacheServices();
    services.AddScoped<OperatorContext>();
    services.AddScoped<IOperatorContext>(sp => sp.GetRequiredService<OperatorContext>());  // IOperatorContext 接口来自 {ProjectName}.Common.Interfaces
    services.AddScoped<IPermissionProvider, CachePermissionProvider>();
    services.AddSingleton<IGetAccountTokenKey, AccountTokenKeyProvider>();  // 必须注册：否则用框架默认 DefaultGetAccountTokenKey（按用户名取 key），与 Admin 写入的 token.time.{userType}.{userId} 对不上，强退/改密对 Service 不生效（类在 {ProjectName}.Common.Auth，接口在 ThirdNet.Vibe.WebAPI）

    // 6. 业务服务（按需添加）
    // services.AddScoped<OrderService>();

    // 7. 帮助页 + 控制器
    services.AddAdminCommonHelpPage(Configuration);
    services.AddAdminCommonControllers();
}
```

**与 Admin 的区别**：
- Service 不注册 `IAccountValidator`（用户认证由 Admin 处理）
- Service 不注册 `IApiKeyValidator`（沿用框架默认的 `DefaultApiKeyValidator`，恒返回 null）——接受 `X-API-Key` 的 Service 必须像 Admin 一样自行注册，否则带 `X-API-Key` 的请求一律认证失败（见 be-auth）
- Service 不注册 `OperLogFilter`、其端点也不加 `[OperLog]` 特性（操作日志统一由 Admin 处理）
- Service 使用 `ServiceDbContext` 而非 `AdminDbContext`
- CacheDbContext 连接 Admin 业务库（`ConnectionString`，与 ServiceDbContext 共用），勿用框架库 `DefaultConnectionString`——缓存域回退查询 admin.* schema 表，须与 AdminDbContext 同库

> **全局守卫不需要在 Service 里添加**：框架已随 `AddMvc` 默认注册 `ManagerUserTypeGuardAttribute` 与 `PasswordChangeRequiredAttribute`（`AddThirdNetDefaultMvc` 内；Service 经第 1 步 `AddAdminCommonInfrastructure` → `AddThirdNetMvcWithPostgresql` 间接调用），Service 的 Startup 保持上面的 `services.AddAdminCommonControllers();` 即可。行为影响：需改密的管理员令牌调 Service 端点返回 403 `password_change_required`；`*.Controllers.Manager` 下的控制器拒收 miniapp 令牌（403 `invalid_user_type`）。若有端点有意接受 miniapp 令牌，标 `[AllowMiniAppUser]`；登录后自服务端点须在强制改密期间可用的，标 `[AllowDuringPasswordChange]`；或在该 Service 的 appsettings 配 `ThirdNetGuard:EnableUserTypeGuard=false`（优先用特性豁免）。规则与白名单清单见 be-auth「需改密令牌服务端强制」。

## 框架管道与中间件

`AddThirdNetMvcWithPostgresql` 自动注册的组件清单、`UseThirdNetMvc` 中间件执行顺序见下面两节——Service 与 Admin 共用同一套框架管道，了解执行顺序有助于排查认证/授权问题。

### AddThirdNetMvcWithPostgresql 内部注册

`AddThirdNetMvcWithPostgresql` 是框架核心注册方法，一次调用自动注册以下组件：

| 分类 | 注册内容 | 说明 |
|------|---------|------|
| MVC | `CustomExceptionFilter` | 全局异常，`WebApiException` 返回对应 HTTP 状态码 |
| MVC | `ValidateModelAttribute` | 自动校验 ModelState |
| MVC | `DefaultResultHeaderFilter` | 自动加 `X-Content-Type-Options: nosniff` / `X-Frame-Options: deny` 安全头 |
| MVC | `ManagerUserTypeGuardAttribute` / `PasswordChangeRequiredAttribute` | **框架全局守卫**（`Filters/`）：`*.Controllers.Manager` 下的控制器拒收 miniapp 令牌（403 `invalid_user_type`，豁免 `[AllowMiniAppUser]`）；需改密令牌（`pwd_change_required` 声明）只放行标 `[AllowDuringPasswordChange]` 的端点（403 `password_change_required`，匿名端点自动豁免）。Admin / Service 等全部宿主自动获得，**Startup 不要重复注册** |
| 选项 | `ThirdNetGuardOptions` | 自配置节 `ThirdNetGuard` 绑定（未配置项取默认）：`EnablePasswordChangeGuard` / `EnableUserTypeGuard`（默认 true）与两组错误码 / 文案 |
| MVC | JSON 序列化 | 小写策略 + DateTime 转换器 |
| 认证 | Basic + Bearer + API Key | 三层认证（ApiKey handler 由应用层注册 IApiKeyValidator 启用，见 be-auth） |
| 授权 | 四个策略 | Default、Logon、Basic、Both |
| 授权 | 通配符授权 | 支持角色通配符 `*` |
| 缓存 | 应用/IP/角色缓存 | 内存缓存 |
| 日志 | 访问日志 + 后台日志 | 批量写入 |
| 批量 | `IDbAsyncBulk` | PostgreSQL 批量操作（Transient） |
| 其他 | `ICheckClient`/`IAccountTokenTimeCache` 等 | 客户端签名、Token 检测 |

> **Redis 不在此方法内注册**。Admin / Service 经 `AddAdminCommonInfrastructure` 间接调用本方法时，`AddAdminCommonInfrastructure` 内部会先调用 `AddRedisExtensionService`，业务 Startup **不要**再重复注册；只有直接单独调用 `AddThirdNetMvcWithPostgresql` 时才需自己先调 `AddRedisExtensionService`，顺序必须先于这里。

### 中间件执行顺序

`UseThirdNetMvc` 内部中间件执行顺序：

| 序号 | 中间件 | 说明 |
|-----|-------|------|
| 1 | `UseForwardedHeaders` | 处理反向代理头 |
| 2 | `UseRateLimiter` | 限流中间件（消费 `AddThirdNetIpAndApplicationPathRateLimiting` 注册的策略；`RateLimiting:Enabled` 默认 `false`，显式开启后全局生效，或端点加 `[EnableRateLimiting]` 消费） |
| 3 | `UseThirdNetUseExceptionHandler` | 全局异常处理 |
| 4 | `UseRouting` | 路由匹配 |
| 5 | `RequestLoggerMiddleware` | 访问日志记录 |
| 6 | `UseAuthentication` | 认证中间件 |
| 7 | `UseAuthorization` | 授权中间件 |
| 8 | `AccountTokenCheckMiddleware` | Token 有效性检查 |
| 9 | `MapControllers` | 映射控制器路由 |

**注意**：不要在 `UseThirdNetMvc` 外部手动添加认证/授权中间件，会导致重复执行。

## Redis 配置

Redis 由第 1 步 `AddAdminCommonInfrastructure` 内部的 `AddRedisExtensionService(Configuration)` 注册（先于 `AddThirdNetMvcWithPostgresql`），Startup **无需**再写这一行；只有脱离 `AddAdminCommonInfrastructure` 单独装配框架时才自己调用，且必须先于 `AddThirdNetMvcWithPostgresql`。本项目只需在 `appsettings.json` 配置：

```json
{
  "RedisExtension": {
    "Connection": "Redis连接地址（host:port,password=xxx）",
    "KeyPrefix": "myapp",
    "DefaultDatabase": 0
  }
}
```

| 属性 | 说明 |
|------|------|
| `Connection` | Redis 连接字符串 |
| `KeyPrefix` | 缓存键前缀，多应用隔离 |
| `DefaultDatabase` | 默认数据库编号 |

## 配置文件管理

采用三层配置文件模型：

| 文件 | 提交 Git | 内容 |
|------|---------|------|
| `appsettings.json` | ✅ | 配置模板，使用说明性字符串标识字段用途 |
| `appsettings.Development.json` | ❌ | 本地开发真实值，覆盖模板中的对应项（Service 模板随包下发一份，指向共享根 compose 的库与 Redis） |
| 生产环境配置 | ❌ | CI/CD 部署时直接替换 JSON 属性值 |

**核心规则**：
- 敏感值在 `appsettings.json` 中使用说明性字符串，不使用占位符
- 两个文件的配置节结构必须保持一致
- **禁止**将包含真实密码/密钥的文件提交至版本库

完整的字段规范——三个文件各自的职责、模板值格式、完整 `appsettings.json`、开发配置示例、版本控制、新成员入职、CI/CD——见下面各节。

### 概述

.NET 微服务项目的配置文件分为三个层级，各司其职、严格隔离。`appsettings.json` 作为配置模板提交到版本库，通过有意义的字符串值或注释说明每个字段的用途，让开发者一目了然。CI/CD 流水线在部署时直接替换对应属性值为生产环境配置。

### 1. 文件职责

| 文件 | 用途 | 是否提交 |
|------|------|---------|
| `appsettings.json` | 配置模板 — 包含所有配置项的结构定义，值使用说明性字符串或注释标识用途，不包含任何真实环境信息 | ✅ 提交至版本库 |
| `appsettings.Development.json` | 开发环境配置 — 包含本地开发用的真实连接字符串、密钥等，会覆盖模板中的对应项（模板随包下发一份，见第 4 节） | ❌ 不提交（Admin 模板 0.0.72 起解决方案根自带 `.gitignore`；更早模板或独立工程见第 6 节自行添加规则） |
| 生产环境配置 | 运行时注入 — 由 CI/CD 流水线在部署时直接替换 JSON 属性值为生产配置 | ❌ 不提交 |

### 2. 模板值格式

`appsettings.json` 作为配置模板，不使用占位符语法，而是通过**有意义的字符串值**或**注释说明**让开发者理解每个字段的用途：

- 敏感值（密码、密钥、连接字符串）使用说明性字符串（如 `"数据库连接字符串"`, `"Redis连接地址"`）
- 非敏感默认值（如 `KeyPrefix`、`DefaultDatabase`）直接写入实际默认值

```json
{
  "DefaultConnectionString": "数据库连接字符串（PostgreSQL）",
  "RedisExtension": {
    "Connection": "Redis连接地址（host:port,password=xxx）",
    "KeyPrefix": "myapp",
    "DefaultDatabase": 0
  },
  "JwtOptions": {
    "public_key": "JWT公钥（SM2/RSA）"
  }
}
```

#### 新增配置项流程

新增配置项时，必须严格按以下顺序操作：

1. **先**在 `appsettings.json` 中添加模板版本（说明性值或默认值）
2. **再**在 `appsettings.Development.json` 中添加对应的开发值

### 3. 完整 appsettings.json 模板

新建微服务项目时，`appsettings.json` 应包含以下标准配置节（根据项目需要增减）：

```json
{
  // 数据库连接字符串
  "DefaultConnectionString": "框架配置库连接字符串（Host=localhost;Port=5432;Username=xxx;Password=xxx;Database=xxx）",
  // 服务库连接串：存储服务自有业务数据；ServiceDbContext 与 CacheDbContext 共用，
  // Startup.cs / MigrateHelper.cs 以 Configuration["ConnectionString"]! 读取，不可缺失
  "ConnectionString": "服务数据库连接字符串（Host=localhost;Port=5432;Username=xxx;Password=xxx;Database=xxx）",

  // Redis 缓存配置
  "RedisExtension": {
    "Connection": "Redis连接地址（host:port,password=xxx）",
    "KeyPrefix": "myapp",
    "DefaultDatabase": 0
  },

  // JWT 认证配置
  "JwtOptions": {
    "public_key": "JWT公钥",
    "private_key": "JWT私钥",
    "type": "SM2"
  },

  // Swagger 帮助页面（Versions：分组名 → 显示名，SwaggerHelper 据此生成各分组的 swagger 端点）
  "HelpPage": {
    "Title": "服务名称 API",
    "Description": "服务描述",
    "Versions": {
      "service": "service"
    }
  },

  // 跨域配置：AllowedOrigins 为字符串数组，支持通配符（*.example.com、192.168.1.*、* 全部允许）；
  // 数组为空不放行任何来源，未配置 Cors 节时 CORS 不生效
  "Cors": {
    "AllowedOrigins": []
  }
}
```

### 4. appsettings.Development.json 示例

模板随包下发这份文件（Admin 模板 0.0.68 起、Service 模板 0.0.59 起；2026-12-14 在 Admin 0.0.70、Service 0.0.62 的已发布包上核过）：两个连接串都指向共享根 `docker-compose.yml` 起的本地库（端口 15432），Redis 是 `127.0.0.1:16379`，JWT 密钥对与 Admin 是同一对，微服务另有 `Urls: http://localhost:5001`。所以生成项目之后**不需要手动创建它**，`docker compose up -d` 之后直接运行。要连自己的库时再改；下面是一份连自有开发环境的示例（结构参考）：

```json
{
  "DefaultConnectionString": "Host=localhost;Port=5432;Username=devuser;Password=devpass;Database=myapp_dev",
  "ConnectionString": "Host=localhost;Port=5432;Username=devuser;Password=devpass;Database=myapp_service_dev",

  "RedisExtension": {
    "Connection": "localhost:6379,password=devpass",
    "KeyPrefix": "myapp"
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

> **注意**：此文件中的值仅为本地开发环境配置，不得提交至版本库。

### 5. 字段一致性要求

`appsettings.json` 与 `appsettings.Development.json` 的配置节结构必须保持一致，具体要求：

| 规则 | 说明 |
|------|------|
| 覆盖机制 | `appsettings.Development.json` 仅需包含需要覆盖的属性，未覆盖的属性自动继承 `appsettings.json` 的值 |
| 属性名匹配 | `appsettings.Development.json` 中出现的属性名必须与 `appsettings.json` 中的同名属性一致，值类型必须匹配 |
| 新增配置项 | 在 `appsettings.json` 中新增配置项后，如需在开发环境使用不同值，再在 `appsettings.Development.json` 中添加覆盖 |

#### 验证方式

在本地开发环境启动项目时，确认所有配置节均能正确读取且无缺失字段警告。

### 6. 版本控制

#### .gitignore 配置

Admin 模板 0.0.72 起，解决方案根自带 `.gitignore`（模式不带前导斜杠，覆盖同在根下生成的微服务子目录里的 `appsettings.Development.json` / `appsettings.Production.json`）。**更早的 Admin 模板（≤ 0.0.71）、独立创建的 Service 工程、或生成的目录里确实没有 `.gitignore` 时**，把下面两条加进版本库根的 `.gitignore`：

```gitignore
# 环境配置（包含敏感信息，不提交）
**/appsettings.Development.json
**/appsettings.Production.json
```

> 创建后先看解决方案根有没有 `.gitignore` 再决定是否补；模板版本与基线说明见 [project-creation](../../flow-scaffold/references/project-creation.md)「事实依据」。

#### 安全规则

- 工程的 `.gitignore` 里有上面两条时，Git / SVN 提交会自动忽略 `appsettings.Development.json`；没有这两条时它会被提交——新项目第一次提交前先确认
- **禁止**将包含真实密码、密钥的配置文件提交至版本库
- 如需共享开发环境配置，应通过内部文档或安全渠道传递，不进入代码仓库

### 7. 新成员入职

新开发人员克隆代码后，按以下步骤配置本地开发环境：

1. **克隆仓库**：`git clone <repo-url>`
2. **阅读模板**：查看 `appsettings.json` 中每个字段的说明，了解各配置项的用途
3. **准备开发配置**：`appsettings.Development.json` 不在版本库里。用模板新生成的项目自带一份；克隆已有项目时向团队成员要一份，或按第 4 节的示例在 API 项目目录下自己建
4. **起本地环境**：在 Admin 解决方案根 `docker compose up -d`（或向团队确认是否用共用的开发库）
5. **验证启动**：运行项目，确认所有配置节均能正确读取且无报错
6. **确认不提交**：工程的 `.gitignore` 里有第 6 节的两条，`appsettings.Development.json` 不会被 `git add` 提交

### 8. CI/CD 集成

生产环境的配置通过 CI/CD 流水线注入，不进入版本库：

| 阶段 | 操作 |
|------|------|
| 构建 | 使用 `appsettings.json` 模板 |
| 部署 | CI/CD 流水线直接替换 JSON 中对应属性的值为生产环境配置（通过配置中心或文件替换） |
| 验证 | 部署后检查应用启动日志，确认所有配置节已正确注入 |

#### 常见配置项说明

| 配置节 | 属性 | 说明 |
|--------|------|------|
| 顶层 | `DefaultConnectionString` | PostgreSQL 框架配置库连接字符串 |
| 顶层 | `ConnectionString` | 服务业务库连接字符串（`ServiceDbContext` 与 `CacheDbContext` 共用；`Startup.cs` / `MigrateHelper.cs` 以索引器读取，不可缺失） |
| `RedisExtension` | `Connection` | Redis 连接地址（host:port,password=xxx） |
| `RedisExtension` | `KeyPrefix` | 缓存键前缀，多应用隔离 |
| `RedisExtension` | `DefaultDatabase` | 默认数据库编号 |
| `JwtOptions` | `public_key` | JWT 公钥 |
| `JwtOptions` | `private_key` | JWT 私钥 |
| `JwtOptions` | `type` | 密钥类型（SM2/RSA） |
| `HelpPage` | `Title` | Swagger 文档标题 |
| `HelpPage` | `Description` | Swagger 文档描述 |
| `HelpPage` | `Versions` | Swagger 分组（分组名 → 显示名，如 `service`），`SwaggerHelper` 据此生成分组端点 |
| `Cors` | `AllowedOrigins` | 允许的跨域来源（字符串数组，支持通配符 `*.example.com`、`192.168.1.*`、`*`）；数组为空不放行任何来源，未配置 `Cors` 节时 CORS 不生效 |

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

            // Service 调 await host.InitializeDatabasesAsync()（MigrateHelper 的 IHost 扩展）：迁移 ServiceDbContext，
            // 再由 ServiceMenuSync.SyncAsync 把本服务菜单直写 admin.t_sys_menu，有变更则 MenuCache.RemoveMenuTree() 清菜单树缓存；
            // 不调 Admin 的 InitializeFunctionTableAsync/InitializePermissionCatalogTableAsync（端点功能表/权限目录扫描，Service 不启用）。
            await host.InitializeDatabasesAsync();

            await host.RunAsync();
        }
    }
}
```

## 添加业务模块

在 Service 中添加业务模块的步骤与 Admin 一致，请参考以下技能：

1. **实体** — `be-data`（使用 ServiceDbContext 和自定义 schema）
2. **缓存** — `be-cache`（在 CacheServiceExtensions 中注册）
3. **API** — `be-api`（Controller、Service、DTO）
4. **权限** — `be-auth`（使用 `module:entity:action` 格式的权限字符串）

### 迁移命令

`dotnet ef migrations add` 需要手动执行以生成迁移文件；`dotnet ef database update` **不需要**——Service 启动时 `InitializeDatabasesAsync()` 自动应用迁移（见上文 Program.cs），只有本地调试要显式回滚到某个迁移时才用。在 Admin 解决方案根执行（路径相对解决方案根）：

```bash
dotnet ef migrations add AddOrderEntity \
  --project {ServiceName}/{ServiceName}.Database \
  --startup-project {ServiceName}/{ServiceName}.API

# 仅显式回滚时使用
dotnet ef database update <MigrationName> \
  --project {ServiceName}/{ServiceName}.Database \
  --startup-project {ServiceName}/{ServiceName}.API
```

## 连接字符串配置

开发配置随模板就绪，不需要手填：`{ServiceName}.API/appsettings.Development.json` 与 Admin 指向同一个库、同一个 Redis db、同一对 JWT 密钥，监听 `http://localhost:5001`。在微服务实例根运行 `dotnet run --project {ServiceName}.API`，`GET http://localhost:5001/health/ready` 返回 200 即就绪。要连自己的库时改这个文件。

容器只在共享根起（`docker-compose.yml` 在 Admin 解决方案根），微服务目录里不要再起一套——会撞端口。端口冲突时要改共享根的 `docker-compose.yml`，并同步根目录下每一份 `appsettings.Development.json`（Admin 一份，每个微服务各一份）。

| 连接字符串 | 用途 |
|-----------|------|
| ConnectionString | Service 业务数据库（ServiceDbContext）+ 缓存回退查询目标（指向 Admin 业务库，CacheDbContext 据此读取 admin.* schema 表） |
| DefaultConnectionString | 框架数据库（ThirdNetDbContext），仅框架库——admin.* 不在此库，勿用于 CacheDbContext |
