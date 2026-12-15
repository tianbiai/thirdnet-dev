---
name: net-microservice-generator
description: >
  ThirdNet Service 微服务模板开发指南：在 Admin 解决方案根内用 dotnet new thirdnet-service 创建微服务
  （自带 Common/Cache 副本，共 4 个工程）、ServiceDbContext、共享认证、Startup.cs 与中间件顺序、
  appsettings 管理、健康检查、按 Admin 模式添加业务模块。
  当用户提到"new service"、"微服务"、"thirdnet-service"、"ServiceDbContext"、
  "创建微服务"、"新建服务"、"AddThirdNetMvc"、"appsettings"、"中间件"时，必须使用此技能。
  "appsettings / 中间件"仅指 Service 工程自己的；Admin 主工程的创建走 `backend-workflow`，前后端一起建项走 `thirdnet-fullstack`。
  仅适用于 ThirdNet 模板生成的 Admin 解决方案（解决方案根有 .template-version.json）。
license: MIT
metadata:
  version: "1.3.2"
  author: thirdnet
---

# ThirdNet Service 微服务模板开发

## 概述

Service 模板用于创建独立微服务：它与 Admin 项目共享认证、权限体系与本地环境，但拥有独立的业务数据库。微服务生成在 **Admin 解决方案根内**（与 `Admin/` 同级），并自带一份 Common / Cache 副本——目录名带服务名（`Tools/{ServiceName}.Common`、`Tools/{ServiceName}.Cache`），命名空间仍是 `{ProjectName}.Common.*`、`{ProjectName}.Cache.*`。API 工程引用的是这份副本，不是 Admin 工程的 Common / Cache。

> 创建/维护微服务时，可复用的框架与模板类清单见 [能力目录](../backend-workflow/references/framework-and-template-catalog.md)。

```
Admin 解决方案根（backend/{ProjectName}.Admin/）
├── Admin/
│   ├── {ProjectName}.Admin.APIService
│   └── {ProjectName}.Admin.Database
├── Tools/
│   ├── {ProjectName}.Common/              ← Admin 的
│   ├── {ProjectName}.Cache/               ← Admin 的
│   ├── {ServiceName}.Common/              ← Service 自带的副本（API 工程引用它）
│   └── {ServiceName}.Cache/               ← Service 自带的副本
└── {ServiceName}/
    ├── {ServiceName}.API                  ← 独立的 Controllers / Services
    └── {ServiceName}.Database             ← ServiceDbContext（独立 schema）
```

## 创建微服务

### 前提条件

- 已按强制流程装好最新的 `ThirdNet.Service.Template`（清 http-cache → 卸载 → `--force` 安装 → `list` 核对）。
- Admin 项目已创建，并且**启动过一次**：框架库（`admin` schema）由 Admin 迁移，微服务只迁移自己的 schema。
- 微服务生成在 **Admin 解决方案根内**（`backend/{ProjectName}.Admin/`，`{ProjectName}.slnx` 所在目录，与 `Admin/` 同级）。模板按「与 Admin 同根」设计——不要在 `backend/` 或别的目录下生成，也不要另建独立的解决方案。

### 创建命令

```bash
# 安装最新模板（强制流程与四步作用见 ../backend-workflow/references/template-install.md）
dotnet nuget locals http-cache clear
dotnet new uninstall ThirdNet.Service.Template 2>/dev/null || true
dotnet new install ThirdNet.Service.Template --force
dotnet new list thirdnet-service

# 创建微服务（cwd = Admin 解决方案根）
cd backend/{ProjectName}.Admin
dotnet new thirdnet-service -n {ServiceName}

# --AdminName 可选：指定所引用 Admin 项目的公司前缀（裸 {ProjectName}）。
# 缺省时自动从 -n 推导（取第一个 "." 之前的部分，如 -n MyCompany.OrderService → MyCompany）。
# 仅当 -n 无法正确推导出 Admin 前缀时才需显式传入：
dotnet new thirdnet-service -n {ServiceName} --AdminName {ProjectName}

# 框架库版本以模板 `Directory.Build.props` 为准，通常无需指定
```

### 解决方案文件管理

创建微服务后，把它带出来的 4 个工程加进 Admin 的解决方案。解决方案文件是 `{ProjectName}.slnx`（模板自带），命令在 Admin 解决方案根执行：

```bash
dotnet sln {ProjectName}.slnx add \
  {ServiceName}/{ServiceName}.API/{ServiceName}.API.csproj \
  {ServiceName}/{ServiceName}.Database/{ServiceName}.Database.csproj \
  Tools/{ServiceName}.Common/{ServiceName}.Common.csproj \
  Tools/{ServiceName}.Cache/{ServiceName}.Cache.csproj
```

不用传 `-s`：`dotnet sln add` 会把 API 与 Database 归进解决方案文件夹 `/{ServiceName}/`，两个 Tools 副本归进 `/Tools/`。加完 `dotnet sln {ProjectName}.slnx list` 应看到 8 个工程（Admin 的 4 个加微服务的 4 个）。

### 生成的项目结构

Service 模板 0.0.62 实际生成的结果（`dotnet new thirdnet-service -n {ServiceName}`，cwd 为 Admin 解决方案根）：

```
backend/{ProjectName}.Admin/                    # Admin 解决方案根（共享根）
├── {ProjectName}.slnx                          # 加入微服务后共 8 个工程
├── .template-version.json                      # Admin 的版本标记
├── docker-compose.yml                          # 两个服务共用的本地环境（微服务不自带 compose）
├── plan.md / changelog.md / spec.md            # 非模板产物，由「文档先行」生成
├── Admin/
│   ├── {ProjectName}.Admin.APIService/
│   └── {ProjectName}.Admin.Database/
├── Tools/
│   ├── {ProjectName}.Common/                   # Admin 的
│   ├── {ProjectName}.Cache/                    # Admin 的
│   ├── {ServiceName}.Common/                   # 微服务自带的副本，命名空间仍是 {ProjectName}.Common.*
│   └── {ServiceName}.Cache/                    # 微服务自带的副本，命名空间仍是 {ProjectName}.Cache.*
└── {ServiceName}/                              # 微服务实例根（dotnet new 生成）
    ├── .template-version.json                  # 微服务自己的版本标记
    ├── .vscode/
    ├── README.md                               # 模板自带的启动说明
    ├── {ServiceName}.API/                      # API 宿主
    │   ├── Controllers/Manager/HealthManagerController.cs
    │   ├── DTOs/Shared/HealthStatusMap.cs
    │   ├── Data/ServiceMenuSync.cs
    │   ├── MigrateHelper.cs
    │   ├── Program.cs / Startup.cs
    │   ├── appsettings.json                    # 入库；说明性占位串
    │   └── appsettings.Development.json        # 随包的开发配置；不入库
    └── {ServiceName}.Database/                 # 数据层
        ├── DbContext/ServiceDbContext.cs
        └── EntityConfigurations/               # 生成时没有，首次构建由模板补建；实体放 Models/，按需创建
```

> 上树仅 seed 了 `Controllers/Manager/`（健康检查占位）。`Controllers/`、`DTOs/` 的**官方命名端子目录**（`Manager/`、`App/`、`Cockpit/`、`Third/`、`Shared/`；脚手架仅 seed Manager 占位，其余按需创建，其他端可扩展）由 net-api-developer「端类型分层组织」规定，**按需创建**；Service 不按端分目录、按业务域归档（同见该节）——不要把此处仅含 Manager 的脚手架误读为完整布局。

## 生成后校验

```bash
# 在 Admin 解决方案根执行，编译整个解决方案
dotnet build
```

编译通过、`dotnet sln {ProjectName}.slnx list` 有 8 个工程，创建就完成了。

> 旧模板的两处缺陷已不存在，不要再做手工修补。2026-11-28 复核时，Service 模板的 API 工程把 Tools 引用写死成 `..\..\Tools\{ProjectName}.*`，并残留 bare `ThirdNetVibe.` 命名空间字面量，需要改 ProjectReference 路径、替换残留字面量。2026-12-14 用已发布的 Service 模板 0.0.62 实际生成核对：API 工程引用的是 `..\..\Tools\{ServiceName}.Cache` 与 `..\..\Tools\{ServiceName}.Common`，在标准布局下路径正确；生成文件里没有 bare `ThirdNetVibe.`。`dotnet new list thirdnet-service` 显示的版本更低时，先按强制流程升级模板再判断。

## 模板升级

模板升级（`thirdnet-migrate`）的完整流程见 `thirdnet-template-upgrade` 技能（单一事实来源）。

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
    // 第二参数为主程序集名字符串（与 di-pipeline 的 "{ProjectName}.Admin.APIService" 形式一致，Service 传 "{ServiceName}.API"）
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
- Service 不注册 `IApiKeyValidator`（沿用框架默认的 `DefaultApiKeyValidator`，恒返回 null）——接受 `X-API-Key` 的 Service 必须像 Admin 一样自行注册，否则带 `X-API-Key` 的请求一律认证失败（见 net-auth）
- Service 不注册 `OperLogFilter`、其端点也不加 `[OperLog]` 特性（操作日志统一由 Admin 处理）
- Service 使用 `ServiceDbContext` 而非 `AdminDbContext`
- CacheDbContext 连接 Admin 业务库（`ConnectionString`，与 ServiceDbContext 共用），勿用框架库 `DefaultConnectionString`——缓存域回退查询 admin.* schema 表，须与 AdminDbContext 同库

> **全局守卫不需要在 Service 里添加**：框架已随 `AddMvc` 默认注册 `ManagerUserTypeGuardAttribute` 与 `PasswordChangeRequiredAttribute`（`AddThirdNetDefaultMvc` 内；Service 经第 1 步 `AddAdminCommonInfrastructure` → `AddThirdNetMvcWithPostgresql` 间接调用），Service 的 Startup 保持上面的 `services.AddAdminCommonControllers();` 即可。行为影响：需改密的管理员令牌调 Service 端点返回 403 `password_change_required`；`*.Controllers.Manager` 下的控制器拒收 miniapp 令牌（403 `invalid_user_type`）。若有端点有意接受 miniapp 令牌，标 `[AllowMiniAppUser]`；登录后自服务端点须在强制改密期间可用的，标 `[AllowDuringPasswordChange]`；或在该 Service 的 appsettings 配 `ThirdNetGuard:EnableUserTypeGuard=false`（优先用特性豁免）。规则与白名单清单见 net-auth「需改密令牌服务端强制」。

## 框架管道与中间件

`AddThirdNetMvcWithPostgresql` 自动注册的组件清单、`UseThirdNetMvc` 中间件执行顺序见 [framework-pipeline.md](references/framework-pipeline.md)——Service 与 Admin 共用同一套框架管道，了解执行顺序有助于排查认证/授权问题。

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

详细规范见 [appsettings-management.md](references/appsettings-management.md)。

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

1. **实体** — `net-efcore-developer`（使用 ServiceDbContext 和自定义 schema）
2. **缓存** — `net-cache-use`（在 CacheServiceExtensions 中注册）
3. **API** — `net-api-developer`（Controller、Service、DTO）
4. **权限** — `net-auth`（使用 `module:entity:action` 格式的权限字符串）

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

## 相关技能

- **backend-workflow**：后端开发入口与文档驱动流程（→ 见该技能）
- **net-efcore-developer**: 数据库实体开发
- **net-api-developer**: API 接口开发
- **net-cache-use**: 缓存集成
- **net-auth**: 认证与授权系统（共享 Admin 认证体系、`[PermissionAuthorize]` 权限字符串）
