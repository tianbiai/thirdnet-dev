# DbContext 配置与原生 SQL 查询参考

## 目录

1. [AdminDbContext 模板](#admin-dbcontext-模板)
2. [ServiceDbContext 模板](#service-dbcontext-模板)
3. [DbContext 注册](#dbcontext-注册)
4. [连接字符串配置](#连接字符串配置)
5. [迁移自动应用](#迁移自动应用--database-update-无需手动执行)
6. [原生 SQL 查询模式](#原生-sql-查询模式)

---

## AdminDbContext 模板

AdminDbContext 使用 `HasDefaultSchema("admin")`，所有表自动归属 admin schema。`OnModelCreating` 与模板一致，**没有** timestamptz 全局循环——`DateTime` / `DateTime?` 由 Npgsql 10 默认映射为 `timestamptz`，新实体同样零配置即合规：

```csharp
using Microsoft.EntityFrameworkCore;
using {ProjectName}.Admin.Database.Models;

namespace {ProjectName}.Admin.Database.DbContext
{
    /// <summary>
    /// Admin 主数据库上下文。
    /// <para>默认 schema: admin。所有 EntityConfiguration 中无需再指定 schema。</para>
    /// </summary>
    public class AdminDbContext : DbContext
    {
        public AdminDbContext(DbContextOptions<AdminDbContext> options) : base(options) { }

        // DbSet 属性
        public DbSet<SysUserModel> SysUsers { get; set; }

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.HasDefaultSchema("admin");
            // 自动扫描程序集中所有 IEntityTypeConfiguration<T> 实现类
            modelBuilder.ApplyConfigurationsFromAssembly(typeof(AdminDbContext).Assembly);

            // xmin 并发令牌 — 自动对所有实体注册
            foreach (var entityType in modelBuilder.Model.GetEntityTypes())
                modelBuilder.Entity(entityType.ClrType, b =>
                    b.Property<uint>("xmin").IsRowVersion().ValueGeneratedOnAddOrUpdate());
        }
    }
}
```

## ServiceDbContext 模板

微服务模板自带的 `ServiceDbContext` 与 Admin 的差别有两点：默认 schema 按程序集名推导（Service 模板 0.0.69 起 `ServiceSchema.Resolve`；更早的模板默认 schema 是 `service`。推导规则、存量项目保留 `HasDefaultSchema("service")` 的警示见 `framework-guide` 手册的 [service-template.md](../../framework-guide/references/service-template.md)「ServiceDbContext」。`HasDefaultSchema` 自动作用于所有 `ToTable("t_xxx")`，各 EntityConfiguration 无需逐个重复写 schema），且**没有** AdminDbContext 那段对全部实体自动注册 `xmin` 并发令牌的循环：

```csharp
using Microsoft.EntityFrameworkCore;
using System.Reflection;

namespace {ServiceName}.Database.Context
{
    public class ServiceDbContext : DbContext
    {
        public ServiceDbContext(DbContextOptions<ServiceDbContext> options) : base(options) { }

        // DbSet 属性：业务实体在这里声明

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            // 由程序集名推导 schema；已有存量数据的项目（表在 service 里）升级时保留原来的 HasDefaultSchema("service")，见 framework-guide service-template
            modelBuilder.HasDefaultSchema(ServiceSchema.Resolve(typeof(ServiceDbContext).Assembly.GetName().Name));
            modelBuilder.ApplyConfigurationsFromAssembly(Assembly.GetExecutingAssembly());
            base.OnModelCreating(modelBuilder);
        }
    }
}
```

> 需要乐观并发的实体，在自己的 `EntityConfiguration` 里写 `builder.Property<uint>("xmin").IsRowVersion().ValueGeneratedOnAddOrUpdate();`（或把 Admin 的那段循环原样抄进 `OnModelCreating`）。

> **Admin vs Service 的 schema 区别**：Admin 项目使用 `HasDefaultSchema("admin")` 后，EntityConfiguration 的 `ToTable("t_xxx")` 无需再写 schema 名称；Service 项目同理（默认 schema 由 `ServiceDbContext.OnModelCreating` 的 `HasDefaultSchema` 决定，0.0.69 起按程序集名推导）。仅在需要跨 schema 访问时才在 `ToTable` 中显式指定第二个参数。

## DbContext 注册

**必须**使用 `AddPooledDbContextFactory`（非 `AddDbContextPool` 或直接注入 `DbContext`）：

```csharp
// 在 Startup.cs 的 ConfigureServices 方法中

// 注册主数据库
services.AddPooledDbContextFactory<AdminDbContext>(options =>
{
    // ConnectionString 是 appsettings 的顶级键，用索引器读取；GetConnectionString("...") 读的是 ConnectionStrings 节，模板没有
    var connectionString = Configuration["ConnectionString"]!.GetConnectionStringWithAppName();
    options.UseNpgsql(connectionString,
        b => b.MigrationsAssembly("{ProjectName}.Admin.Database"));
});

// 注册缓存查询用 DbContext（共享连接字符串，无需迁移）
services.AddPooledDbContextFactory<CacheDbContext>(options =>
{
    var connectionString = Configuration["ConnectionString"]!.GetConnectionStringWithAppName();
    options.UseNpgsql(connectionString);
});

// 微服务项目注册（指定独立迁移程序集）
services.AddPooledDbContextFactory<ContractDbContext>(options =>
{
    var connectionString = Configuration["ConnectionString"]!.GetConnectionStringWithAppName();
    options.UseNpgsql(connectionString,
        b => b.MigrationsAssembly("ContractService.Database"));
});
```

在 Service 中通过 `IDbContextFactory<T>` 获取 DbContext 实例：

```csharp
public class SomeService
{
    private readonly IDbContextFactory<AdminDbContext> _dbFactory;

    public SomeService(IDbContextFactory<AdminDbContext> dbFactory)
    {
        _dbFactory = dbFactory;
    }

    public async Task DoSomethingAsync()
    {
        await using var db = await _dbFactory.CreateDbContextAsync();
        // ... 使用 db 操作数据库
    }
}
```

**为什么用 Pooled DbContextFactory？**
- 性能更好：DbContext 实例被池化复用，避免频繁创建/销毁
- 生命周期安全：每次操作获取独立实例，避免长生命周期 DbContext 导致的并发问题
- 与 ThirdNet.Vibe 框架的 `InitializeDatabasesAsync` 兼容

## 连接字符串配置

在 `appsettings.json` 中：

```json
{
  "DefaultConnectionString": "框架配置库连接字符串",
  "ConnectionString": "主业务数据库连接字符串"
}
```

| Key 名称 | 用途 |
|---------|------|
| `DefaultConnectionString` | 框架内置配置库（由框架自动使用） |
| `ConnectionString` | 服务主业务数据库（Admin 和 Service 均使用此 Key） |

> **注意**：ThirdNet 框架约定使用 `ConnectionString`（非 `DefaultConnectionString`）作为主业务数据库的连接字符串。`DefaultConnectionString` 由框架内部管理，开发者通常无需直接操作。

## 迁移自动应用 —— `database update` 无需手动执行

迁移不是框架「自动发现所有 DbContext」应用的：每个宿主的 `MigrateHelper.InitializeDatabasesAsync()`（`IHost` 扩展，模板自带的类，不在框架库里）写明了迁哪些 DbContext，应用启动时按它执行迁移。迁移文件的创建（`dotnet ef migrations add`）仍按主技能『迁移命令』手动执行；显式回滚到指定迁移仅本地调试使用。

```csharp
// Admin 项目 Program.cs（Admin 模板 0.0.81 起）：四项启动调用
var host = AdminHostBuilder.BuildAdminWebHost<Startup>(args);
await host.InitializeDatabasesAsync();           // MigrateHelper：框架库 ThirdNetDbContext（+ seed）→ 部门同级同名预检 → AdminDbContext → 菜单 / 配置对账 → 种子 → 枚举字典同步
await host.InitializeFunctionTableAsync();        // 功能表同步（按服务域）
await host.InitializePermissionCatalogTableAsync(); // 权限目录同步（按服务域）
await host.InitializeScopeCatalogTableAsync();      // scope 目录同步（Admin 模板 0.0.81 起多这一行）

// Service 项目 Program.cs（Service 模板 0.0.67 起）：同样四项，第一项换成微服务自己的 MigrateHelper
// （只迁移 ServiceDbContext，再由 ServiceMenuSync 对账本服务菜单）；0.0.65 及更早只有第一项
```

完整的启动链、两个宿主各自迁什么见 framework-guide 手册的 [startup-pipeline.md](../../framework-guide/references/startup-pipeline.md) 与 [service-template.md](../../framework-guide/references/service-template.md)「Program.cs」。

## 原生 SQL 查询模式

SQL 查询中表名必须带 schema 前缀。视图模型命名：`{Entity}View`。

> **schema 前缀**：Admin 项目使用 `admin.t_xxx`，Service 项目使用各自的自定义 schema（如 `contract.t_xxx`）。以下示例均使用 Admin 的 `admin.` 前缀，Service 项目请替换为对应 schema。

```csharp
// 单条查询
var sql = @"SELECT * FROM admin.t_sys_user WHERE id = {0}";
return await _db.Database.SqlQueryRaw<UserView>(sql, id)
    .AsNoTracking().FirstOrDefaultAsync();

// 列表查询
var sql = $@"SELECT * FROM admin.t_sys_user WHERE status = {(int)StatusEnum.Normal}";
return await _db.Database.SqlQueryRaw<UserView>(sql)
    .AsNoTracking().ToListAsync();

// 批量查询（PostgreSQL ANY）
var sql = @"SELECT * FROM admin.t_sys_user WHERE id = ANY(@ids)";
return await _db.Database.SqlQueryRaw<UserView>(
    sql, new NpgsqlParameter("ids", ids)).AsNoTracking().ToListAsync();

// 多表 JOIN
var sql = $@"SELECT u.id, u.user_name, d.dept_name as department_name
            FROM admin.t_sys_user u
            LEFT JOIN admin.t_sys_dept d ON u.dept_id = d.id
            WHERE u.status = {(int)StatusEnum.Normal}";
return await _db.Database.SqlQueryRaw<UserWithDeptView>(sql)
    .AsNoTracking().ToListAsync();

// 字典查询
var list = await _db.Database.SqlQueryRaw<UserView>(
    $@"SELECT * FROM admin.t_sys_user WHERE status = {(int)StatusEnum.Normal}").AsNoTracking().ToListAsync();
return list.ToDictionary(f => f.id, f => f);
```

### 参数绑定方式

| 方式 | 示例 | 适用场景 |
|------|------|----------|
| 位置参数 `{0}` | `SqlQueryRaw<UserView>(sql, id)` | 单参数、简单查询 |
| NpgsqlParameter | `SqlQueryRaw<UserView>(sql, new NpgsqlParameter("ids", ids))` | 数组参数（ANY）、需指定类型 |
| 位置参数 `{0}`（模板写法） | `var sql = $@"... WHERE id = {{0}}";` 然后 `SqlQueryRaw<UserView>(sql, id)` | `SqlQueryRaw` 只接收已拼好的字符串，值必须用 `{0}` 占位并作为参数传入（内插字符串里 `{{0}}` 是 `{0}` 的转义写法） |
| 内插重载 `SqlQuery` / `ExecuteSql` | `SqlQuery<UserView>($"... WHERE id = {id}")`、`ExecuteSql($"...")` | 入参为 `FormattableString`，EF Core 自动参数化，与位置参数等效；`SqlQueryRaw<UserView>($@"... WHERE id = {id}")` 不会参数化，禁止这样写 |

### 统计与复杂查询：选型与范例

规则以 SKILL.md「统计与复杂查询：优先原生 SQL」为准。

| 场景 | 写法 | 范本（模板源码） |
|------|------|------------------|
| 单表 CRUD、固定的少量条件、分页 | EF LINQ：`AsNoTracking` + `Select` 投影 + `ToPageListAsync` | `SysUserService.GetList` |
| 单表简单聚合（`GroupBy` + `Count` / `Sum`，LINQ 能完整翻译成 SQL） | LINQ `GroupBy` 或原生 SQL | `AppAnalyticsManagerService.GetOverviewAsync` 的条件聚合 |
| **统计类**：日期分桶、时区换算、`COUNT(DISTINCT)`、窗口函数、`FILTER`、多表 JOIN 聚合、递归 | **原生 SQL** `SqlQueryRaw<Row>` | `AppTrackSqlDialect`；`GetTrendAsync` / `GetHourlyActiveAsync`；`UserCache.QueryUsersByDept`（递归 CTE） |
| 维度 / 筛选条件在运行时动态组合的多维报表 | 分组查询构建器（`ISqlGroupHandler`）生成片段与参数，再包成原生 SQL | SKILL.md「分组查询构建器」 |
| 数据已在库的多步写入 | 单语句 CTE | [cte-batch-patterns](cte-batch-patterns.md) |
| 缓存域里的统计回源 | `CacheDbContext` + `SqlQueryRaw` | `ConfigCache` / `UserCache` 的 Query 区 |

**怎样算「应用层现算」**：被聚合的集合如果没有被分页 / 当页 id / 小表字典限定行数（例如整张表、整段时间窗），就不能先 `ToListAsync()` 再在 C# 里 `GroupBy` / `Sum` / `Count` / `Distinct`，也不能先拉全表再 `Where`。把这段逻辑写成一条 SQL。

**写法约束**

- 参数化：`{0}` 占位 + 参数，或内插的 `SqlQuery` / `ExecuteSql`；`SqlQueryRaw($@"… WHERE id = {id}")` 不会参数化，禁止（见上「参数绑定方式」）。
- 表名带 schema 前缀（Admin 为 `admin.`）；枚举字面量用 `{(int)枚举}` 内插（见 be-dict）。
- PostgreSQL 要求 `FROM ( SELECT … )` 派生表必须带别名，缺失报 `42601`。
- 结果行类型只含所需列，属性名与列别名 snake_case 逐一对齐；模板的写法是把行类型嵌在 SQL 类里（如 `AppTrackSqlDialect.HourlyUvRow`）。
- 较长的 SQL 文本集中到一个方言 / SQL 常量类，调用方只取 SQL 文本并传参，不在 Service 里散落字符串。
- 被统计的过滤列、连接列、时间列要有索引（见「索引策略」与 [postgres-best-practices](postgres-best-practices.md)）；上线的统计 SQL 经 `EXPLAIN (ANALYZE, BUFFERS)` 验证。
- 统计结果按 be-cache「缓存决策」处理：预聚合表 + 短 TTL 缓存。

**范例**（结构取自模板 `GetHourlyActiveAsync` 与 `AppTrackSqlDialect`，按北京小时统计今日活跃用户；此处从简）：

```csharp
// SQL 文本集中在一处；{0} 是参数化占位，绝不拼接值
internal sealed class TrackSql
{
    /// <summary>
    /// 分时活跃行：列别名与属性名 snake_case 精确一致
    /// </summary>
    public class HourlyUvRow
    {
        /// <summary>小时（0..23，北京时间）</summary>
        public int hour { get; set; }

        /// <summary>该小时的去重用户数</summary>
        public long uv { get; set; }
    }

    /// <summary>
    /// 今日分时活跃：按北京小时对 user_id 去重计数，时区换算显式写在 SQL 里
    /// </summary>
    /// <returns>SQL 文本，窗口起点经 {0} 占位传入</returns>
    public string HourlyActiveSql() => $@"
        SELECT CAST(EXTRACT(HOUR FROM created_time AT TIME ZONE 'Asia/Shanghai') AS int) AS hour,
               COUNT(DISTINCT user_id) AS uv
        FROM admin.t_app_track_event
        WHERE created_time >= {{0}}
        GROUP BY 1
        ORDER BY hour";
}

// 调用方：只取 SQL 文本并传参。聚合在数据库内完成，应用层只收到至多 24 行
await using var db = await _dbFactory.CreateDbContextAsync();
var rows = await db.Database
    .SqlQueryRaw<TrackSql.HourlyUvRow>(new TrackSql().HourlyActiveSql(), todayStart)
    .ToListAsync();
```
