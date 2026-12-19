# Admin 模板：Program.cs 与 Startup.cs DI 管道

本文档包含 Admin 项目的 Program.cs 启动模式和 Startup.cs 完整的 10 步 DI 注册顺序。Service 微服务用自己的 Startup.cs 与 Program.cs，见 [service-template.md](service-template.md)。

## Program.cs

```csharp
using {ProjectName}.Admin.APIService.Hosting;
using {ProjectName}.Common.Hosting;
using ThirdNet.Vibe.WebAPI;

var host = AdminHostBuilder.BuildAdminWebHost<Startup>(args);

// 时间显示口径校验：页面时间 = 服务进程时区（框架 DateTimeConverter 按 ToLocalTime() 输出）。
// 进程时区与 DisplayTimeZone 不一致时默认拒绝启动（fail-fast）；DisplayTimeZoneStrict=false 降级为告警。
// 放在任何数据库初始化之前。
DisplayTimeZoneValidator.Validate(
    host.Services.GetRequiredService<IConfiguration>(),
    host.Services.GetRequiredService<ILoggerFactory>().CreateLogger("Program"));

await host.InitializeDatabasesAsync();              // 框架库迁移 → 业务库迁移 → 菜单对账 → 默认配置对账 → 首次种子 → 枚举字典同步
await host.InitializeFunctionTableAsync();        // 功能表初始化
await host.InitializePermissionCatalogTableAsync(); // 权限目录自动同步

await host.RunAsync();
```

> 说明：
> - `AdminHostBuilder.BuildAdminWebHost<Startup>(args)` 虽然名字带"Admin"，但它是**通用宿主构建方法**（`{ProjectName}.Common.Hosting` 命名空间），返回标准 `IHost`，Service 微服务也用它。
> - `host.InitializeDatabasesAsync()` 是 `MigrateHelper`（`Admin/{ProjectName}.Admin.APIService/MigrateHelper.cs`）提供的扩展：先迁移框架库 `ThirdNetDbContext`（+ seed），再迁移 `AdminDbContext`，随后依次执行——`MenuSync.SyncAsync`（**菜单对账**：把代码里的菜单定义幂等写入 `admin.t_sys_menu`，有变更则清 `MenuCache` 菜单树缓存）→ `ConfigSync.SyncAsync`（默认配置对账：缺则补、不覆盖、不删）→ `SeedData.EnsureAdminSeedData`（首次种子）→ `SystemEnumDictSync.SyncAsync`（**枚举字典自动同步**）。菜单是代码定义：新增模块在 `Data/MenuSync.cs` 的 `BuildDefinitions()` 里加，不手插库（见 [admin-template.md](admin-template.md)「菜单对账（Data/）」）。
> - `DisplayTimeZoneValidator.Validate(...)`（`{ProjectName}.Admin.APIService.Hosting`）是模板自带的启动校验，新写宿主时别漏。
> - `InitializeFunctionTableAsync()` 扫描端点生成功能表；`InitializePermissionCatalogTableAsync()` 扫描 `[PermissionAuthorize]` 同步权限目录（只读的「权限查看」页，与菜单对账无关）。

## Startup.cs DI 管道（10 步注册顺序）

以下顺序不可调换，每一步依赖前一步的注册结果：

```csharp
public void ConfigureServices(IServiceCollection services)
{
    // 第 1 步：响应压缩 + CORS
    services.AddResponseCompression(options => { options.EnableForHttps = true; });
    services.AddThirdNetCors(Configuration);

    // 第 2 步：基础设施（框架DB、JWT、Redis、限流、加密、MVC）
    //（Redis 由本步内 AddRedisExtensionService 注册，须先于 AddThirdNetMvcWithPostgresql 调用——Service 微服务单独装配时注意此顺序，见 [service-template.md](service-template.md)「框架管道与中间件」）
    services.AddAdminCommonInfrastructure(Configuration, "{ProjectName}.Admin.APIService");

    // 第 3 步：业务数据库（AdminDbContext）
    services.AddPooledDbContextFactory<AdminDbContext>(...);

    // 第 4 步：缓存专用数据库上下文（CacheDbContext，共享连接字符串）
    services.AddPooledDbContextFactory<CacheDbContext>(...);

    // 第 5 步：健康检查
    services.AddHealthChecks().AddNpgSql(...).AddRedisHealthCheck();

    // 第 6 步：认证授权层
    services.AddScoped<IAccountValidator, AdminAccountValidator>();
    services.AddAdminCacheServices();                              // 所有缓存域（Singleton）
    services.AddSingleton<IApiKeyValidator>(sp => sp.GetRequiredService<CachedApiKeyValidator>());
    services.AddScoped<IPermissionProvider, CachePermissionProvider>();
    services.AddSingleton<IGetAccountTokenKey, AccountTokenKeyProvider>();
    services.AddScoped<OperatorContext>();
    services.AddScoped<IOperatorContext>(sp => sp.GetRequiredService<OperatorContext>());

    // 第 7 步：操作日志
    services.AddSingleton<DatabaseOperLogLogger>(...);
    services.AddSingleton<IOperLogLogger>(sp => sp.GetRequiredService<DatabaseOperLogLogger>());
    services.AddHostedService(sp => sp.GetRequiredService<DatabaseOperLogLogger>());
    services.AddScoped<OperLogFilter>();

    // 第 8 步：在线用户心跳
    services.AddSingleton<OnlineUserHeartbeatLogger>();
    services.AddSingleton<IOnlineUserHeartbeatLogger>(sp => sp.GetRequiredService<OnlineUserHeartbeatLogger>());
    services.AddHostedService(sp => sp.GetRequiredService<OnlineUserHeartbeatLogger>());

    // 第 9 步：业务服务（Scoped）（新模块 Service 类名带端段、按业务域归档到 Services/{Domain}/，见 be-api）
    services.AddScoped<SysUserService>();
    services.AddScoped<SysRoleService>();

    // 第 10 步：帮助页 + 控制器
    services.AddAdminCommonHelpPage(Configuration);
    services.AddAdminCommonControllers(options => { options.Filters.Add<OperLogFilter>(); });
}
```

**新增模块时**：只需在第 9 步添加 `services.AddScoped<YourService>();`。

> 上面的 10 步是本文档的编号约定，模板的 `Startup.cs` 里没有步骤号。现行模板在「在线用户心跳」与业务服务之间还有三组内置后台任务的注册（`AppTrackWriter`、`AppUserHeartbeatLogger`、`AppTrackAggregateJob`），业务服务之后还有 App 认证相关的一批注册（微信出口、登录方法处理器、刷新与手机号绑定服务等）——都是模板内置功能，照原样保留、不要重复注册。新模块的 Service 加在 `// 业务服务层` 注释块里。

> 第 2 步的 `AddAdminCommonInfrastructure`（`ConfigureServices` 阶段）内部会调用框架的 `AddThirdNetMvcWithPostgresql`（一次注册 MVC/认证/授权/缓存/日志/批量等组件）；`UseThirdNetMvc`（9 个中间件的执行顺序）是 `Configure` 阶段经 `UseAdminCommonMiddleware` 装配的，不是 DI 注册方法内部调用。这些**框架级**注册清单与中间件顺序见 [service-template.md](service-template.md)「框架管道与中间件」（Service 与 Admin 共用同一套框架管道）——本文档只管「你在 Startup.cs 里要写的项目级 10 步」，框架内部细节不在本文重复。
