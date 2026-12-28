---
name: be-job
description: >
  ThirdNet 后台任务规则：基于 BackgroundRunner 写循环任务（SleepTime 毫秒间隔，不是 Cron）、Scoped 服务模式、
  注册方式与常见场景，以及什么工作必须移出请求路径、非关键写入的异步批量落库，附代码审查清单。
  在 ThirdNet 模板项目里做定时 / 循环任务、Worker、心跳检测、批量写入、批量落库时用。
  只管后台任务这一类写法：批量接口在 be-data，缓存刷新在 be-cache，请求路径内该做什么在 be-api，框架类清单在 framework-guide。
license: MIT
metadata:
  version: "1.3.0"
  author: thirdnet
---

# ThirdNet 后台任务开发

## 适用范围

- 仅适用于 ThirdNet 模板生成的项目（Admin 解决方案根有 .template-version.json）或使用 ThirdNet.Vibe 框架的后端。
- 只管两类事：一是循环执行的后台任务本身——`BackgroundRunner` / `SessionRunner` 的选用、核心属性、创建与注册、Scoped 服务模式、`SleepTime` 取值；二是「什么工作必须移出请求路径」的判定，以及日志 / 埋点 / 心跳等非关键写入的异步批量落库（生产者-消费者范式）。
- 不在这里：任务里用到的批量接口（`IDbAsyncBulk`）与统计聚合下推在 `be-data`；任务刷新的缓存域在 `be-cache`；请求路径内该做什么在 `be-api`；后台任务相关类在框架库的文件位置在 `framework-guide` 手册。

## 核心类

**命名空间**: `ThirdNet.Vibe.Common`（NuGet 包，`async/` 目录）

框架提供一组后台任务相关类，**按需求选用，不要自造**：

| 类 | 用途 |
|----|------|
| `BackgroundRunner` | 循环执行的后台任务基类（本技能主用）。设 `SleepTime`/`Check`，实现 `WorkAsync`。 |
| `SessionRunner<Key,Value>` | **字典缓存型**后台任务（继承 `BackgroundRunner`）。实现 `ISessionReader<Key,Value>` + `ISessionRefresh`，周期性刷新一个内存字典供高频读取（`TryGet`/`GetAll`/`RefreshAsync`）。适合「热数据定期预热、请求时零延迟读取」场景，而非每次查库/查 Redis。 |
| `AsyncMemo<T>` | 轻量异步记忆化：`GetOrFetchAsync(fetchFunc)`，请求级懒加载缓存。`OperatorContext` 即基于它。 |
| `IBackgroundLogger` / `BackgroundLog` | 后台任务**运行**日志的接口与日志条目 POCO（任务名 / 状态 / 备注）。`DatabaseBackgroundLogger`（框架 `ThirdNet.Vibe.WebAPI`）为写库实现，每次调用写一行。 |

> 完整类清单见 framework-guide 手册的 [backend-framework.md](../framework-guide/references/backend-framework.md)「后台任务与异步缓存」小节。

## 核心属性

| 属性 | 类型 | 默认值 | 说明 |
|-----|------|-------|------|
| `SleepTime` | int | 3600000 (1小时) | 每次任务执行后的休眠时间（毫秒） |
| `Name` | string | null | 任务名称，用于日志标识 |
| `Check` | bool | - | 抽象属性，判断是否执行任务 |
| `Logger` | ILogger | - | 标准日志记录器 |
| `BackgroundLogger` | IBackgroundLogger | - | 后台任务自身的运行日志：`BackgroundRunner` 只在执行抛异常时由基类经它记一行（任务名 / 状态 / 备注）；正常成功的记录需子类自行调用 `BackgroundLogger.Log`（如清理 Runner）。它记录任务跑得怎么样，**不是**业务日志的批量写入通道（批量落库见下文「非关键写入：异步批量落库」） |

## 核心方法

| 方法 | 类型 | 说明 |
|-----|------|------|
| `WorkAsync` | 抽象方法 | 子类实现，定义具体任务逻辑 |
| `ExecuteAsync` | 重写方法 | 后台服务主执行逻辑 |
| `StartAsync` | 重写方法 | 服务启动时的日志记录 |
| `StopAsync` | 重写方法 | 服务停止时的日志记录 |

## 请求路径之外：什么工作必须交给后台任务

HTTP 请求内只做「当次请求必须立刻返回」的事。下列工作**不得**在 Controller / Service 的请求调用链里同步完成：

| 工作 | 判定 | 做法 | 模板先例 |
|------|------|------|----------|
| 日志 / 埋点 / 心跳等非关键写入 | 每个请求都可能产生一条，允许延迟落库 | 请求内只入内存缓冲，后台任务整批落库（见下节） | `DatabaseOperLogLogger`、`AppTrackWriter`、`OnlineUserHeartbeatLogger` |
| 统计指标 | 请求时要跨多行 / 多表聚合才能得出 | 后台任务定时汇总到统计表，请求只读汇总结果 | `AppTrackAggregateJob`（每小时：日统计 → 月统计 → 90 天归档） |
| 大批量写入 / 导入 / 同步 | 超过 1000 行，或数据来自 Excel / 外部系统 | 后台任务 + `IDbAsyncBulk`（见 be-data「批量数据操作」）；前端轮询进度或等完成通知 | — |
| 批量外部调用（通知 / 推送 / 第三方接口） | 循环调用，单次可能超时 | 后台任务逐批调用；请求内只登记待办 | — |
| 清理 / 归档 | 定期删除或搬迁过期数据 | 后台任务分批执行 | `VisitLogCleanupRunner`（框架）、`AppTrackAggregateJob.ArchiveExpiredAsync`（每批 5000） |

判定口诀：请求线程里出现「循环 + 写库 / 外部调用」，或一条 SQL 要扫全表来现算，就该移出去。

模板没有现成的「导出任务」基建（只有文件下载接口 `GET /api/manager/common/download`）。需要异步导出时，在 `spec.md`「性能优化 → 请求路径之外」写明方案（任务登记、进度查询、文件落点），经用户确认后再实现。

## 非关键写入：异步批量落库

**适用**：日志、操作记录、埋点、心跳、审计、行为轨迹——允许延迟约 30 秒落库、进程崩溃时丢掉缓冲区里的数据也不影响业务。这类数据**不得在请求路径内逐条 `INSERT`**（每条一次数据库往返，是把数据库拖慢的最常见写法）。

**不适用**：业务主数据（订单、单据、账户），以及必须写后立即可见或要参与事务的数据——照常同步写入（见 be-api「变更模式」）。

照模板的生产者-消费者范式写。范本：`DatabaseOperLogLogger`（`Tools/{ProjectName}.Common/OperLog/`，`lock` 保护的 `List` 缓冲）与 `AppTrackWriter`（`Jobs/`，`ConcurrentQueue` + 计数上限）：

1. **生产者**：请求内只调用批量写入器（Singleton）上的入队方法（如 `Log(entry)` / `Write(...)`），不碰数据库。
2. **缓冲**：进程内缓冲，设上限（范本 1 万条），溢出静默丢弃、不计数（范本 `AppTrackWriter` 即如此）——非关键数据宁丢不反压。
3. **消费者**：继承 `BackgroundRunner`，`SleepTime = 30000`，`Check` 为「缓冲非空」，`WorkAsync` 一次性取出整批 → `_bulk.CopyToServer<T>(连接串, "admin.t_xxx", list)`。类名以 `Task` / `Job` / `Worker` 结尾（命名约定见「创建任务类」）。
4. **停机清空**：重写 `StopAsync`，应用停止时把缓冲区剩余数据写完。
5. **注册**：三行注册（`AddSingleton` + 接口转发 + `AddHostedService`），同一个实例承担三种角色（见「注册服务」）。

写入用的 POCO 注意两点（照 `AppTrackWriter` 的注释）：不含自增 `id` 和带数据库默认值的列（如 `created_time`），否则 COPY 会绕过自增写入 0、后续批次主键冲突；枚举列用 `int`（`InitDefaultMappings` 对枚举回落为 Text，写入 integer 列会失败）。在构造函数里调用 `InitDefaultMappings<T>()` 注册映射。

缓冲是进程内的：多实例部署时各批各的，互不影响。不要用未等待的 `Task.Run` / fire-and-forget 写库来代替批量写入器（无法批量、异常无人处理）。

## 开发步骤

### 1. 创建任务类

继承 `BackgroundRunner` 并实现抽象成员：

```csharp
public class DataSyncTask : BackgroundRunner
{
    private readonly IDataSyncService _syncService;

    public DataSyncTask(
        ILogger<DataSyncTask> logger,
        IDataSyncService syncService)
        : base(logger)
    {
        _syncService = syncService;
        Name = "数据同步任务";
        SleepTime = 60000; // 1分钟
    }

    // 根据业务逻辑判断是否执行
    public override bool Check => DateTime.Now.Hour >= 9 && DateTime.Now.Hour <= 18;

    public override async Task WorkAsync(CancellationToken cancellationToken)
    {
        Logger.LogInformation("开始执行 {Name}", Name);
        await _syncService.SyncDataAsync(cancellationToken);
        Logger.LogInformation("{Name} 执行完成", Name);
    }
}
```

> **命名约定**：自定义后台任务类与文件统一以 `Task` / `Job` / `Worker` 结尾（如 `DataSyncTask.cs`）——与 Claude Code 上插件 PreToolUse 钩子的技能强制匹配模式对齐（内置的 Logger/Runner 后缀任务为框架模板存量，不算范例）。

### 2. 注册服务

在 `Startup.cs` 的 DI 管道中注册后台任务。根据是否需要暴露接口，分为两种模式：

#### 两行注册（基础模式）

大多数后台任务使用此模式——仅需要具体类型注入和托管服务生命周期：

```csharp
services.AddSingleton<DataSyncTask>();                                              // 1. 具体类注册（Singleton）
services.AddHostedService(sp => sp.GetRequiredService<DataSyncTask>());             // 2. 托管服务（IHostedService）
```

#### 三行注册（接口暴露模式）

如果后台任务需要暴露接口供其他服务注入（如操作日志、心跳检测），则需增加接口转发：

```csharp
services.AddSingleton<DataSyncTask>();                                              // 1. 具体类注册（Singleton）
services.AddSingleton<IDataSyncService>(sp => sp.GetRequiredService<DataSyncTask>()); // 2. 接口转发（允许其他服务通过接口注入）
services.AddHostedService(sp => sp.GetRequiredService<DataSyncTask>());             // 3. 托管服务（IHostedService）
```

**为何共享同一个实例**：两种模式都确保 `AddSingleton`、接口转发、`AddHostedService` 三者共享同一个 Singleton 实例，分别满足三种角色——具体类型注入、接口类型注入、`IHostedService` 生命周期管理。如果只写 `AddHostedService`，其他服务将无法通过接口注入该后台任务实例。

**DI 管道位置**：通常在 DI 管道的最后阶段注册（Admin 项目中，操作日志在第 7 步、心跳在第 8 步，自定义任务在第 9 步业务服务之前或之后均可）。

## Scoped 服务模式

`BackgroundRunner` 注册为 Singleton，无法直接注入 Scoped 服务（如 DbContext）；缓存域虽为 Singleton，但示例统一经 scope 解析，以与 DbContext 作用域一致。必须通过 `IServiceScopeFactory` 创建作用域：

```csharp
public class DataSyncTask : BackgroundRunner
{
    private readonly IServiceScopeFactory _scopeFactory;

    public DataSyncTask(
        ILogger<DataSyncTask> logger,
        IServiceScopeFactory scopeFactory)
        : base(logger)
    {
        _scopeFactory = scopeFactory;
        Name = "数据同步任务";
        SleepTime = 60000;
    }

    public override bool Check => true;

    public override async Task WorkAsync(CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        // DbContext 必须经 IDbContextFactory 取出（DI 容器里没有裸 DbContext）→ 详见 be-data
        var dbFactory = scope.ServiceProvider.GetRequiredService<IDbContextFactory<AdminDbContext>>();
        await using var dbContext = await dbFactory.CreateDbContextAsync();
        var userCache = scope.ServiceProvider.GetRequiredService<UserCache>();

        // 使用 dbContext 和 userCache 进行业务操作
        var pendingItems = await dbContext.TaskQueue
            .Where(t => t.status == (int)TaskStatusEnum.Pending)   // 字典字段判断用枚举成员，禁裸数字（be-dict）
            .ToListAsync(cancellationToken);

        foreach (var item in pendingItems)
        {
            if (cancellationToken.IsCancellationRequested) break;
            // 处理逻辑...
        }

        await dbContext.SaveChangesAsync(cancellationToken);
    }
}
```

**关键**：每次 `WorkAsync` 执行时创建新的 scope，确保 DbContext 和 Scoped 服务正确释放。

## Admin 内置后台任务

Admin 项目的 `Startup.cs` 里已注册下列后台任务，**都不要重复注册**；新业务任务照它们的范式另写（源码位置不同：`DatabaseOperLogLogger` 在 `Tools/{ProjectName}.Common/OperLog/`，其余在 `Admin/{ProjectName}.Admin.APIService/Jobs/`——不要到 `OperLog/` 里找心跳任务）：

### 操作日志后台写入（DatabaseOperLogLogger）

```csharp
// DI 管道第 7 步 — 三行注册模式
services.AddSingleton<DatabaseOperLogLogger>(sp =>
    new DatabaseOperLogLogger(
        sp.GetRequiredService<IDbAsyncBulk>(),
        sp.GetRequiredService<IConfiguration>(),
        sp.GetRequiredService<ILogger<DatabaseOperLogLogger>>(),
        tableName: "admin.t_sys_oper_log"));
services.AddSingleton<IOperLogLogger>(sp => sp.GetRequiredService<DatabaseOperLogLogger>());
services.AddHostedService(sp => sp.GetRequiredService<DatabaseOperLogLogger>());
```

负责将 `[OperLog]` 标注的接口操作日志批量写入数据库。

### 在线用户心跳（OnlineUserHeartbeatLogger）

```csharp
// DI 管道第 8 步 — 三行注册模式
services.AddSingleton<OnlineUserHeartbeatLogger>();
services.AddSingleton<IOnlineUserHeartbeatLogger>(sp => sp.GetRequiredService<OnlineUserHeartbeatLogger>());
services.AddHostedService(sp => sp.GetRequiredService<OnlineUserHeartbeatLogger>());
```

负责维护在线用户状态（在线阈值 = 3 × 心跳间隔；默认心跳 `HeartbeatIntervalSeconds = 180`，故离线判定阈值约 **540 秒 / 9 分钟**；该任务自身 `SleepTime = 30000`，即每 30 秒扫描一次心跳）。

### 埋点批量写入（AppTrackWriter）

```csharp
// DI 管道 —— 三行注册模式（Jobs/AppTrackWriter.cs）
services.AddSingleton<AppTrackWriter>();
services.AddSingleton<IAppTrackWriter>(sp => sp.GetRequiredService<AppTrackWriter>());
services.AddHostedService(sp => sp.GetRequiredService<AppTrackWriter>());
```

`POST /api/app/track/batch` 的生产者只调用 `IAppTrackWriter.Write()` 入队；`ConcurrentQueue` 缓冲（上限 1 万条，溢出静默丢弃），每 30 秒 `CopyToServer` 整批写入 `admin.t_app_track_event`。业务上新增日志类写入时照它写（见「非关键写入：异步批量落库」）。

### App 用户活跃心跳（AppUserHeartbeatLogger）

与 `OnlineUserHeartbeatLogger` 同构（三行注册）：`[AppUserActive]` 生产者入队，每 30 秒经 BulkCopy 临时表批量更新 `t_app_user.last_active_time`。

### 统计预聚合（AppTrackAggregateJob）

每小时（`SleepTime = 3600000`）把埋点明细汇总到日 / 月统计表，并按批（5000 行）归档 90 天前的数据。统计页只读汇总表，不在请求时现算——统计类需求照它做。

### 访问日志清理（VisitLogCleanupRunner）

框架内置的访问日志定期清理任务（命名空间 `ThirdNet.Vibe.WebAPI`，源码在包内 `Logging/`），由 `AddThirdNetMvcWithPostgresql` 自动注册为 `IHostedService`，**不需要手动注册**。框架另有 `NpgsqlVisitLogRunner`（同样是 `BackgroundRunner`）负责批量写访问日志，同样自动注册。

**执行条件**：
- `CleanupEnabled` 为 `true`（默认）
- `CleanupStrategy` 不为 `"None"`
- 当前小时为 1 点（即每日凌晨 1 点执行一次）
- SleepTime = 3600000（1 小时检查周期）

**清理策略**：

| 策略 | 说明 |
|------|------|
| `"Delete"` | 直接删除过期记录（`DELETE FROM t_visitlog WHERE time < @cutoff`） |
| `"Archive"` | 先归档到 `t_visitloghistory` 再删除（CTE: `DELETE ... RETURNING *` → `INSERT INTO t_visitloghistory`） |
| `"None"` | 不执行清理（等同于禁用） |

**配置**（`appsettings.json` → 根级 `"VisitLog"` 节；`DefaultOptions` 从根级绑定，`VisitLog` 属性映射该节）：

```json
{
  "VisitLog": {
    "CleanupEnabled": true, // 是否启用自动清理（生产环境建议开启）
    "CleanupStrategy": "Archive", // 清理策略：Archive（归档后删除）或 Delete（直接删除）
    "CleanupRetentionDays": 30 // 日志保留天数，超过此天数的记录将被清理
  }
}
```

| 配置项 | 类型 | 默认值 | 说明 |
|--------|------|--------|------|
| `CleanupEnabled` | bool | true | 是否启用清理（设 false 完全跳过 Check） |
| `CleanupStrategy` | string | "Archive" | 清理策略：Delete / Archive / None |
| `CleanupRetentionDays` | int | 30 | 保留天数（删除早于此天数的记录） |

> 日志清理使用框架数据库连接（`DefaultConnectionString`，即 `ThirdNetDbContext` 所在库），而非业务数据库。

## 常见场景

### 缓存刷新任务

```csharp
public class CacheRefreshTask : BackgroundRunner
{
    private readonly IServiceScopeFactory _scopeFactory;

    public CacheRefreshTask(ILogger<CacheRefreshTask> logger,
        IServiceScopeFactory scopeFactory) : base(logger)
    {
        _scopeFactory = scopeFactory;
        Name = "缓存刷新任务";
        SleepTime = 3600000; // 1小时
    }

    public override bool Check => true;

    public override async Task WorkAsync(CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        var configCache = scope.ServiceProvider.GetRequiredService<ConfigCache>();
        await configCache.RemoveAllConfigs(); // 删除缓存，下次读取时自动重新加载
    }
}
```

### 日志清理任务

```csharp
public class LogCleanupTask : BackgroundRunner
{
    private readonly IServiceScopeFactory _scopeFactory;

    public LogCleanupTask(ILogger<LogCleanupTask> logger,
        IServiceScopeFactory scopeFactory) : base(logger)
    {
        _scopeFactory = scopeFactory;
        Name = "日志清理任务";
        SleepTime = 86400000; // 24小时
    }

    public override bool Check => true;

    public override async Task WorkAsync(CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        // 同上：AdminDbContext 必须经 IDbContextFactory 取出
        var dbFactory = scope.ServiceProvider.GetRequiredService<IDbContextFactory<AdminDbContext>>();
        await using var db = await dbFactory.CreateDbContextAsync();
        // 清理 30 天前的操作日志
    }
}
```

## SleepTime 参考表

| 场景 | 建议值 | 毫秒数 |
|-----|-------|-------|
| 高频检查（队列处理） | 10秒 | 10000 |
| 常规同步（数据同步） | 1分钟 | 60000 |
| 中频任务（状态更新） | 5分钟 | 300000 |
| 低频任务（报表生成） | 1小时 | 3600000 |
| 每日任务（日志清理） | 24小时 | 86400000 |

## 注意事项

- **自动启动**：应用启动后自动开始执行
- **优雅停止**：应用关闭时优雅停止
- **异常恢复**：即使发生异常，任务也会继续循环执行——所以任务跑失败是静默的，新任务上线前手动触发一次、核对日志与数据
- **资源释放**：长时间运行的任务注意释放资源，避免内存泄漏

## 代码审查清单

- [ ] 请求路径里没有「循环 + 写库 / 外部调用」，也没有扫全表现算的统计 SQL——日志 / 埋点 / 心跳 / 统计 / 大批量写入 / 批量外部调用 / 清理归档交给了后台任务
- [ ] 非关键写入（日志、操作记录、埋点、心跳、审计）不在请求路径里逐条 `INSERT`：请求内只入队，`BackgroundRunner` 整批经 `IDbAsyncBulk` 落库；业务主数据与要参与事务的数据仍同步写
- [ ] 批量写入器：进程内缓冲设上限（溢出丢弃）、重写 `StopAsync` 在停机时写完缓冲、注册三行且共享同一个实例；没有用 fire-and-forget 的 `Task.Run` 写库
- [ ] 写入用的 POCO 不含自增 `id` 和带数据库默认值的列，枚举列用 `int`，构造函数里调用了 `InitDefaultMappings<T>()`
- [ ] 任务类继承 `BackgroundRunner`（或 `SessionRunner`），没有自造调度；`SleepTime` 是毫秒间隔（不是 Cron），`WorkAsync` 里检查了 `cancellationToken`
- [ ] 要用 DbContext / Scoped 服务时，每次 `WorkAsync` 经 `IServiceScopeFactory` 新建 scope，DbContext 经 `IDbContextFactory` 取
- [ ] 注册方式正确：`AddSingleton` + `AddHostedService` 指向同一个实例，需要暴露接口时加接口转发那一行
- [ ] 类名与文件名以 `Task` / `Job` / `Worker` 结尾
- [ ] 模板没有现成基建的需求（如异步导出）先在 `spec.md` 写明方案并经用户确认
- [ ] 新任务上线前手动触发过一次，日志与数据都对（任务失败不影响任何接口响应，不跑一次发现不了）

## 相关规则

- `flow-backend`：后端开发环节的流程与端通用约定（代码注释规范）；DI 管道里各步注册什么在其「步骤」。
- `framework-guide`：后台任务相关类的清单与文件位置（[backend-framework.md](../framework-guide/references/backend-framework.md)「后台任务与异步缓存」）；内置任务在 DI 管道的第几步见 [startup-pipeline.md](../framework-guide/references/startup-pipeline.md)。
- `be-data`：后台任务里的统计聚合用原生 SQL 下推（带 DML 的走 `ExecuteSql*` 或只枚举）；大批量写入用 `IDbAsyncBulk`。
- `be-cache`：后台任务常刷新缓存（缓存决策与聚合结果缓存）。
- `be-api`：请求路径内不做的事交到这里。
