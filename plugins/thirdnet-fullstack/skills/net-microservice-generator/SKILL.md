---
name: net-microservice-generator
description: >
  ThirdNet Service 微服务模板开发指南：dotnet new thirdnet-service 创建微服务、跨项目引用
  （Admin.Common/Admin.Cache）、ServiceDbContext、共享认证、Startup.cs 与中间件顺序、
  appsettings 管理、健康检查、按 Admin 模式添加业务模块。
  当用户提到"new service"、"微服务"、"thirdnet-service"、"ServiceDbContext"、
  "创建微服务"、"新建服务"、"AddThirdNetMvc"、"appsettings"、"中间件"时，必须使用此技能。
license: MIT
metadata:
  version: "1.2.3"
  author: thirdnet
---

# ThirdNet Service 微服务模板开发

## 概述

Service 模板用于创建独立微服务，它与 Admin 项目共享认证和权限体系，但拥有独立的业务数据库。

> 创建/维护微服务时，可复用的框架与模板类清单见 [能力目录](../backend-workflow/references/framework-and-template-catalog.md)。

```
Admin 项目                    Service 项目
├── Admin.Common ──────────→ 引用（ProjectReference）
├── Admin.Cache ───────────→ 引用（ProjectReference）
├── Admin.Database              ├── Service.Database（独立 schema）
└── Admin.APIService            └── Service.API（独立 Controllers/Services）
```

## 创建微服务

### 前提条件

- 已安装 ThirdNet.Service.Template 模板
- 已创建 Admin 项目（Service 需要引用 Admin.Common 和 Admin.Cache）

### 创建命令

```bash
# 安装最新模板（强制流程与四步作用见 ../backend-workflow/references/template-install.md）
dotnet nuget locals http-cache clear
dotnet new uninstall ThirdNet.Service.Template 2>/dev/null || true
dotnet new install ThirdNet.Service.Template --force
dotnet new list thirdnet-service

# 创建微服务（在 backend/ 目录内）
mkdir -p backend
cd backend
dotnet new thirdnet-service -n {ServiceName}

# --AdminName 可选：指定所引用 Admin 项目的公司前缀（裸 {ProjectName}）。
# 缺省时自动从 -n 推导（取第一个 "." 之前的部分，如 -n MyCompany.OrderService → MyCompany）。
# 仅当 -n 无法正确推导出 Admin 前缀时才需显式传入：
dotnet new thirdnet-service -n {ServiceName} --AdminName {ProjectName}

# 框架库版本以模板 `Directory.Build.props` 为准，通常无需指定
```

### 解决方案文件管理

创建微服务后，**必须**将生成的项目添加到解决方案文件中。

#### 场景 A：添加到已有 Admin 解决方案（推荐）

当 `backend/` 目录下已存在 Admin 的 `.slnx` 文件时，将 Service 项目添加进去：

```bash
cd backend

# Admin 解决方案根在 backend/{ProjectName}.Admin/，slnx 在其内部；
# Service 创建在 backend/{ServiceName}/（模板包内容位于 content/ThirdNetVibe.Service/…，
# sourceName 为 "ThirdNetVibe.Service"：dotnet new 生成 {ServiceName}/ 实例根，其下再套一层
# {ServiceName}/，内含 {ServiceName}.API 与 {ServiceName}.Database，无字面 Service/ 子层）
dotnet new thirdnet-service -n {ServiceName}
# 加入 Admin 解决方案的 "Service" 文件夹：
#   -s 用裸名字；--include-references:false 防止把 Service 引用的 Admin.Common/Admin.Cache 拖进 Service 文件夹
dotnet sln {ProjectName}.Admin/{ProjectName}.Admin.slnx add \
  {ServiceName}/{ServiceName}/{ServiceName}.API/{ServiceName}.API.csproj \
  {ServiceName}/{ServiceName}/{ServiceName}.Database/{ServiceName}.Database.csproj \
  -s Service --include-references:false
```

#### 场景 B：创建独立解决方案

当没有已有的 `.slnx` 文件时（独立 Service 项目），创建新的解决方案：

```bash
cd backend

# 创建解决方案文件
dotnet new sln -n {ServiceName} -o .

# 添加 Service 项目
dotnet sln {ServiceName}.slnx add \
  {ServiceName}/{ServiceName}/{ServiceName}.API/{ServiceName}.API.csproj \
  {ServiceName}/{ServiceName}/{ServiceName}.Database/{ServiceName}.Database.csproj \
  -s Service --include-references:false
```

### 生成的项目结构

```
backend/
├── {ProjectName}.Admin/                  ← 已有 Admin 解决方案根
│   ├── {ProjectName}.Admin.slnx
│   ├── plan.md
│   ├── changelog.md
│   ├── spec.md                           # 项目级规格说明书（全局唯一）
│   ├── Admin/
│   │   ├── {ProjectName}.Admin.APIService/
│   │   └── {ProjectName}.Admin.Database/
│   └── Tools/
│       ├── {ProjectName}.Common/
│       └── {ProjectName}.Cache/
└── {ServiceName}/                  ← 新创建的 Service 实例根（dotnet new 输出目录）
    └── {ServiceName}/              ← 模板包内容层（content/ThirdNetVibe.Service/，sourceName 替换后）
        ├── {ServiceName}.API/       # API 宿主
        │   ├── Controllers/Manager/
        │   │   └── HealthManagerController.cs
        │   ├── Program.cs
        │   ├── Startup.cs
        │   └── appsettings.json
        └── {ServiceName}.Database/  # 数据层
            ├── DbContext/
            │   └── ServiceDbContext.cs
            └── Models/                     # 空，待开发
```

> 上树仅 seed 了 `Controllers/Manager/`（健康检查占位）。`Controllers/`、`DTOs/` 的**官方命名端子目录**（`Manager/`、`App/`、`Cockpit/`、`Third/`、`Shared/`；脚手架仅 seed Manager 占位，其余按需创建，其他端可扩展）由 net-api-developer「端类型分层组织」规定，**按需创建**；Service 不按端分目录、按业务域归档（同见该节）——不要把此处仅含 Manager 的脚手架误读为完整布局。

## 生成后校验与修复（已知模板缺陷）

> 以下两处源自 `ThirdNet.Service.Template` 的已知缺陷（当前模板版本仍存在，2026-11-28 复核）。执行 `dotnet new thirdnet-service` 后**必须立即修补**，否则 Service 项目无法编译。待模板包发布修复版后本节可移除。

### 修复 A —— Tools 的 ProjectReference 路径

模板在 `{ServiceName}.API.csproj` 写死 `..\..\Tools\{ProjectName}.*` 引用路径（`{ProjectName}` 替换正确，`..\..\Tools\` 前缀固定），按 API 项目目录直接位于 Admin 解决方案根下的布局推算。但本技能把 Service 放在与 `{ProjectName}.Admin/` **平级**的 `backend/{ServiceName}/`，且 API 项目实际位于其下两层（`backend/{ServiceName}/{ServiceName}/{ServiceName}.API/`），于是 `..\..\Tools\` 解析到不存在的 `backend/{ServiceName}/Tools/`（真实路径 `backend/{ProjectName}.Admin/Tools/`）。

文件：`{ServiceName}/{ServiceName}/{ServiceName}.API/{ServiceName}.API.csproj`

把两条 ProjectReference 的 `..\..\` 改为 `..\..\..\{ProjectName}.Admin\`（API 项目在 `backend/{ServiceName}/{ServiceName}/{ServiceName}.API/`，上三级才到 `backend/`）：

```xml
<!-- 生成出的（错误） -->
<ProjectReference Include="..\..\Tools\{ProjectName}.Cache\{ProjectName}.Cache.csproj" />
<ProjectReference Include="..\..\Tools\{ProjectName}.Common\{ProjectName}.Common.csproj" />

<!-- 改为 -->
<ProjectReference Include="..\..\..\{ProjectName}.Admin\Tools\{ProjectName}.Cache\{ProjectName}.Cache.csproj" />
<ProjectReference Include="..\..\..\{ProjectName}.Admin\Tools\{ProjectName}.Common\{ProjectName}.Common.csproj" />
```

### 修复 B —— 残留的 `ThirdNetVibe.` 命名空间字面量

模板 `sourceName` 为 `ThirdNetVibe.Service`，`dotnet new` 只替换字面量 `ThirdNetVibe.Service`。模板里凡 bare `ThirdNetVibe.`（其后**不**紧跟 `Service`）的字面量都不在替换范围内，会原样残留。已知命中点：`{ServiceName}/{ServiceName}/{ServiceName}.API/MigrateHelper.cs` 的 `using ThirdNetVibe.Cache.Domain;`（引用 Admin 层的 Cache.Domain，本应为 `{ProjectName}.Cache.Domain`）。

扫描 `{ServiceName}/` 下所有 `.cs`，把 bare `ThirdNetVibe.`（其后不紧跟 `Service`）替换为 `{ProjectName}.`：

```csharp
// 生成出的（错误）
using ThirdNetVibe.Cache.Domain;
// 改为
using {ProjectName}.Cache.Domain;
```

**红线**：`ThirdNet.Vibe.*`（带点，框架 NuGet 命名空间，如 `ThirdNet.Vibe.WebAPI` / `ThirdNet.Vibe.Common`）**不可**替换，必须原样保留。只有 bare `ThirdNetVibe.`（不带点，模板 sourceName 前缀）才是缺陷。

### 验证

```bash
cd {ServiceName}/{ServiceName}/{ServiceName}.API
dotnet build
```

通过即修复完成。同时确认 csproj 两条 ProjectReference 指向真实存在的 `backend/{ProjectName}.Admin/Tools/...` 文件、`MigrateHelper.cs` 无残留 bare `ThirdNetVibe.`（且 `ThirdNet.Vibe.*` 仍在）。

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
    services.AddRedisExtensionService(Configuration);  // Redis 注册（须先于 AddThirdNetMvcWithPostgresql 调用——AddAdminCommonInfrastructure 内部会调它）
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
- Service 不注册 `OperLogFilter`、其端点也不加 `[OperLog]` 特性（操作日志统一由 Admin 处理）
- Service 使用 `ServiceDbContext` 而非 `AdminDbContext`
- CacheDbContext 连接 Admin 业务库（`ConnectionString`，与 ServiceDbContext 共用），勿用框架库 `DefaultConnectionString`——缓存域回退查询 admin.* schema 表，须与 AdminDbContext 同库

> **全局守卫不需要在 Service 里添加**：框架已随 `AddMvc` 默认注册 `ManagerUserTypeGuardAttribute` 与 `PasswordChangeRequiredAttribute`（`AddThirdNetDefaultMvc` 内；Service 经第 1 步 `AddAdminCommonInfrastructure` → `AddThirdNetMvcWithPostgresql` 间接调用），Service 的 Startup 保持上面的 `services.AddAdminCommonControllers();` 即可。行为影响：需改密的管理员令牌调 Service 端点返回 403 `password_change_required`；`*.Controllers.Manager` 下的控制器拒收 miniapp 令牌（403 `invalid_user_type`）。若有端点有意接受 miniapp 令牌，标 `[AllowMiniAppUser]`；登录后自服务端点须在强制改密期间可用的，标 `[AllowDuringPasswordChange]`；或在该 Service 的 appsettings 配 `ThirdNetGuard:EnableUserTypeGuard=false`（优先用特性豁免）。规则与白名单清单见 net-auth「需改密令牌服务端强制」。

## 框架管道与中间件

`AddThirdNetMvcWithPostgresql` 自动注册的组件清单、`UseThirdNetMvc` 中间件执行顺序见 [framework-pipeline.md](references/framework-pipeline.md)——Service 与 Admin 共用同一套框架管道，了解执行顺序有助于排查认证/授权问题。

## Redis 配置

在 `Startup.ConfigureServices` 中配置：

```csharp
services.AddRedisExtensionService(Configuration);
```

`appsettings.json` 配置节：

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
| `appsettings.Development.json` | ❌ | 本地开发真实值，覆盖模板中的对应项 |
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

在 `backend/` 目录下执行（路径相对 `backend/`）：

```bash
dotnet ef migrations add AddOrderEntity \
  --project {ServiceName}/{ServiceName}/{ServiceName}.Database \
  --startup-project {ServiceName}/{ServiceName}/{ServiceName}.API

dotnet ef database update \
  --project {ServiceName}/{ServiceName}/{ServiceName}.Database \
  --startup-project {ServiceName}/{ServiceName}/{ServiceName}.API
```

## 连接字符串配置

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
