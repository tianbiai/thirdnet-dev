---
name: be-data
description: >
  ThirdNet 数据库规则：EF Core 实体、Fluent API 约定、DbContext、IDbContextFactory、迁移、timestamptz 字段、唯一冲突兜底、原生 SQL 统计、CTE、COPY 批量写入，附代码审查清单。
  在 ThirdNet 模板项目里建实体、加字段、做迁移、写统计/聚合/原生 SQL/批量导入，或遇到时区、UtcNow、Upsert、BulkCopy 时用。
  只管后端数据访问：接口层在 be-api，缓存域在 be-cache，批量落库任务在 be-job，框架类清单在 framework-guide。
license: MIT
metadata:
  version: "1.5.0"
  author: thirdnet
---

# ThirdNet 数据库实体开发

> **统计类查询与已在库的复杂操作优先用原生 SQL 在数据库内一次算完**（见「统计与复杂查询」）：禁止把明细拉进内存再聚合、也禁止先拉全表再在内存过滤。维度 / 筛选条件要在运行时动态组合的多维分组，用框架的「分组查询构建器」（见文末）生成片段与参数，同样落到原生 SQL 执行。任何写法都不得用字符串拼接值来拼 SQL。完整的可复用类清单见 framework-guide 手册的 [backend-framework.md](../framework-guide/references/backend-framework.md)。

## 适用范围

- 仅适用于 ThirdNet 模板生成的项目（Admin 解决方案根有 .template-version.json）或使用 ThirdNet.Vibe 框架的后端。
- 只管数据访问这一层：`Model` 实体与 `EntityConfiguration`（Fluent API）、`AdminDbContext` / `ServiceDbContext` 的注册与用法、迁移、保存与唯一冲突兜底、查询与统计下推（原生 SQL / CTE / 分组查询构建器）、批量读写（COPY 协议）、Model 与 View 的分工。
- 不在这里：调用这些实体与查询的 Service / Controller 写法在 `be-api`；缓存域的 View 与 Query 在 `be-cache`；归档 / 同步 / 清理这类后台跑的批量在 `be-job`；枚举字典字段的定义在 `be-dict`；微服务工程的结构与配置、框架批量与查询类的清单在 `framework-guide` 手册。

## 核心规则

### 禁止数据注解

实体类必须是纯净 POCO，所有数据库映射通过 Fluent API 实现。唯一例外：`[DbBulk]` 特性（批量操作框架要求，详见下文「批量数据操作」与 [bulk-operations.md](references/bulk-operations.md)）。

```csharp
// ❌ 禁止
public class User
{
    [Key] [Required] [MaxLength(100)]
    public string Name { get; set; }
}

// ✅ 正确：纯净 POCO
public class UserModel
{
    public long id { get; set; }
    public string user_name { get; set; }
}
```

### 命名规范

| 类型 | 规范 | 示例 |
|-----|------|------|
| 实体类 | `Model` 后缀 | `SysUserModel`、`SysRoleModel` |
| 属性/字段 | snake_case | `user_name` |
| 表名 | `t_` 前缀 + snake_case | `t_sys_user`、`t_sys_role` |
| 主键 | `long` 类型 | `public long id` |

### 字符串映射

字符串属性**不设置 HasMaxLength**，让 EF Core 默认映射为 PostgreSQL `text` 类型。`text` 与 `varchar(n)` 性能相同且无长度限制，避免未来迁移成本。

### 时间字段类型（timestamptz）

所有 `DateTime` / `DateTime?` 属性**统一映射为 `timestamp with time zone`（`timestamptz`）**。模板使用 Npgsql 10（补丁版本以生成的 `.csproj` 为准）且未开启 `Npgsql.EnableLegacyTimestampBehavior`，`DateTime` / `DateTime?` **默认即映射为 `timestamptz`**，新实体无需任何列类型配置（不要显式写 `HasColumnType` / `SetColumnType`，更不能配置成 `timestamp without time zone`）；`timestamptz` 在数据库内统一存 UTC，可避免服务器时区不一致或跨时区查询时数据错位。

与列类型绑定的硬规则——**应用层对任何时间字段赋值时必须用 `DateTime.UtcNow`，不用 `DateTime.Now`**（只按本地时间做判断、不落库的场景除外，如后台任务按本地时段决定是否执行）：`timestamptz` 列要求写入的 `DateTime` 为 `Kind == Utc`，写 `DateTime.Now`（`Kind == Local`）Npgsql 会直接抛 `InvalidCastException`。

```csharp
// ✅ 正确：业务时间字段用 UTC
user.last_active_time = DateTime.UtcNow;

// ❌ 禁止：Local Kind 写入 timestamptz 会抛异常
user.last_active_time = DateTime.Now;
```

落地方式：**零配置**——Npgsql 10 默认映射已保证 `timestamptz`，模板的 `AdminDbContext.OnModelCreating`（见下文「DbContext 核心约定」）**没有** timestamptz 全局循环，各 EntityConfiguration 也不逐列标注时间类型：

```csharp
// 可选模式（模板未使用）：仅当接手的时间列仍是 timestamp without time zone 的遗留库、
// 需要让模型统一按 timestamptz 处理时才需要——DbContext 全局约定
foreach (var prop in modelBuilder.Model.GetEntityTypes()
    .SelectMany(e => e.GetProperties())
    .Where(p => p.ClrType == typeof(DateTime) || p.ClrType == typeof(DateTime?)))
{
    prop.SetColumnType("timestamptz");
}

// 可选模式（模板未使用）：逐列显式（更可控）
builder.Property(x => x.last_active_time).HasColumnType("timestamptz");
```

- **审计字段**：仅 `created_time` 走 `now()` 默认值（`HasDefaultValueSql("now()")`，本身就是 `timestamptz`），Service 层新增时无需赋值；`updated_time` **没有默认值**，更新时必须由 Service 层手动赋值（`role.updated_time = DateTime.UtcNow;`，模板没有拦截器代填）。本规则针对**业务时间字段**（`login_date`、`last_active_time`、各类计划/截止时间）及批量入库时应用层提供的时间值。
- **既有库改 `timestamptz`** 属破坏性变更，须 expand/contract（新列 → 回填 → 切换 → 删旧列）；**新项目/新实体直接建为 `timestamptz`**。背景与迁移细节见 [postgres-best-practices.md](references/postgres-best-practices.md)「七、迁移安全性 / 八、时区类型」。

### 索引策略

除 `HasIndex(x => x.field).IsUnique()` 唯一索引与 `HasIndex(x => new { x.a, x.b }).IsUnique()` 复合唯一索引外：

- **jsonb / 数组列必须配 GIN 索引**（否则 `@>`、数组运算符退化为全表扫描）。
- 常量谓词过滤场景用部分索引 `HasFilter(...)`。
- 复合索引遵循左前缀原则（等值列在前、范围列在后）。
- 覆盖索引（INCLUDE）、表达式索引等高级模式 EF Core 不直接支持，在迁移中手写。
- **唯一索引的保存兜底**：声明了 `IsUnique()` 的列，写入时必须用模板扩展 `SaveChangesWithUniqueGuardAsync` 兜底唯一冲突（Admin 模板 `Services/DbConcurrencyExtensions.cs`，不在框架 NuGet 包里；见下文「保存变更 / 唯一冲突兜底」）。

完整指引见 [postgres-best-practices.md](references/postgres-best-practices.md)「一、索引策略」。

### 其他

- **不创建外键**，通过对应 id 关联（理由与边界见文末「设计取舍说明」）
- 新模块新增实体时按 flow-backend 功能开发流程默认创建迁移文件（migrations add）；未经用户确认不擅自生成破坏性迁移（expand/contract 场景，如删列/改类型需两阶段）；生产迁移须遵循 expand/contract，见 [postgres-best-practices.md](references/postgres-best-practices.md)「七、迁移安全性」
- **每个 .cs 文件只定义一个顶级类型**（class / enum / interface / record；EF 生成的 Designer / ModelSnapshot 除外；Model、Configuration、View 各自独立成文件）

### Schema 隔离

每个微服务使用独立 schema：Admin 项目 → `admin`，自定义微服务 → 自定义 schema。

## DbContext 核心约定

### AdminDbContext

参考文件：生成项目 `Admin/{ProjectName}.Admin.Database/DbContext/AdminDbContext.cs`。

```csharp
protected override void OnModelCreating(ModelBuilder modelBuilder)
{
    // 所有表放在 admin schema 下
    modelBuilder.HasDefaultSchema("admin");

    // 自动扫描当前程序集中所有 IEntityTypeConfiguration<T> 实现
    modelBuilder.ApplyConfigurationsFromAssembly(typeof(AdminDbContext).Assembly);

    // 乐观并发：PostgreSQL xmin 列（对所有实体自动注册）
    foreach (var entityType in modelBuilder.Model.GetEntityTypes())
    {
        modelBuilder.Entity(entityType.ClrType, b =>
            b.Property<uint>("xmin").IsRowVersion().ValueGeneratedOnAddOrUpdate());
    }
}
```

关键点：
- `HasDefaultSchema("admin")` — 所有表在 admin schema 下，无需在每个配置中重复声明
- `ApplyConfigurationsFromAssembly` — 新增实体只需创建 Configuration 类，无需手动注册
- xmin 并发令牌 — 自动对所有实体注册，新增实体无需手动添加

### 注册方式

使用 Pooled DbContextFactory（非直接注入 DbContext）：

```csharp
// 在 Startup.cs 中注册
services.AddPooledDbContextFactory<AdminDbContext>(options =>
{
    options.UseNpgsql(connectionString,
        b => b.MigrationsAssembly("{ProjectName}.Admin.Database"));
});

// 在 Service 中使用
await using var db = await _dbFactory.CreateDbContextAsync();
```

为什么不直接注入 DbContext？因为 Pooled Factory 性能更好，且避免长生命周期的 DbContext 导致的问题。

### ServiceDbContext

微服务模板自带 `ServiceDbContext`（`{ServiceName}.Database/DbContext/ServiceDbContext.cs`）：和 AdminDbContext 一样靠 `ApplyConfigurationsFromAssembly` 收配置、靠 `HasDefaultSchema` 定 schema（模板值 `service`），但**没有** AdminDbContext 那段给全部实体自动注册 `xmin` 并发令牌的循环——微服务里需要乐观并发的实体，在自己的配置里写 `builder.Property<uint>("xmin").IsRowVersion().ValueGeneratedOnAddOrUpdate();`。示例见 [dbcontext-and-queries.md](references/dbcontext-and-queries.md)「ServiceDbContext 模板」，工程结构与配置见 `framework-guide` 手册的 [service-template.md](../framework-guide/references/service-template.md)。

## 保存变更 / 唯一冲突兜底

写入受唯一索引保护（见上文「索引策略」、下文 `HasIndex(...).IsUnique()`）或前置了 `AnyAsync` 查重的实体时，**必须用 `SaveChangesWithUniqueGuardAsync` 替代裸 `SaveChangesAsync`**：`AnyAsync` 查重与 `SaveChanges` 落库之间存在 **TOCTOU 竞态**——查重放行后、落库前，另一个并发请求可能写入相同键值使落库撞唯一约束，裸 `SaveChangesAsync` 抛 `DbUpdateException` 冒泡成 500。扩展在内部捕获该冲突并转译为 `WebApiException`，使错误响应与查重命中时完全一致。

```csharp
// Admin 模板层扩展（不在框架 NuGet 包里）：
//   Admin/{ProjectName}.Admin.APIService/Services/DbConcurrencyExtensions.cs
//   命名空间 {ProjectName}.Admin.APIService.Services；配套 IsUniqueViolation(this Exception) 判定 SQLSTATE 23505
// code/message 应与该接口查重命中时一致
public static async Task SaveChangesWithUniqueGuardAsync(
    this DbContext db, HttpStatusCode code, string message);

// 1. AnyAsync 预检 → 2. 创建/更新实体 → 3. 保存兜底（code/message 与预检一致）
var exists = await db.XxxModels.AnyAsync(x => x.field == dto.field);
if (exists) throw new WebApiException(HttpStatusCode.BadRequest, "xxx 已存在");
// …
await db.SaveChangesWithUniqueGuardAsync(HttpStatusCode.BadRequest, "xxx 已存在");
```

> **归属与微服务**：这个扩展随 `dotnet new thirdnet-admin` 生成在 Admin 项目里，不是框架库 `ThirdNet.Vibe.WebAPI` 的 API。**Service 微服务模板不带它**——微服务里有受唯一索引保护的写入时，把 Admin 的 `DbConcurrencyExtensions.cs` 原样拷到 `{ServiceName}.API/Services/` 并改命名空间（文件只依赖 EF Core、Npgsql 与框架的 `WebApiException`），不要手写 `catch (DbUpdateException)`。

**适用边界**：① 用于受唯一索引保护或前置 `AnyAsync` 查重的写入；② 无唯一约束的普通写入直接 `SaveChangesAsync`；③ 事务内只包裹 `SaveChangesAsync`，`tx.CommitAsync()` 仍由调用方负责；④ 批量写入走 `IDbAsyncBulk`（COPY 协议），不走此扩展（见下文）。

Service 层完整示例（含预检 + 兜底 + 缓存失效）见 be-api 的 [controller-service-examples](../be-api/references/controller-service-examples.md)。

## 实体建模规范

### 完整实体模板

```csharp
using {ProjectName}.Common.Enums;
using {ProjectName}.Common.Interfaces;

namespace {ProjectName}.Admin.Database.Models
{
    /// <summary>
    /// 实体描述。
    /// <para>对应数据库表：t_xxx_xxx。</para>
    /// </summary>
    public class XxxModel : IAuditableEntity
    {
        /// <summary>主键（bigint 自增）</summary>
        public long id { get; set; }

        // 业务字段...（业务时间字段由应用层赋值时用 DateTime.UtcNow，详见「核心规则 · 时间字段类型」）

        /// <summary>创建人</summary>
        public string? created_by { get; set; }
        /// <summary>创建时间</summary>
        public DateTime created_time { get; set; }
        /// <summary>更新人</summary>
        public string? updated_by { get; set; }
        /// <summary>更新时间</summary>
        public DateTime? updated_time { get; set; }
        /// <summary>备注</summary>
        public string? remark { get; set; }
    }
}
```

### IAuditableEntity 审计字段

大部分实体实现 `IAuditableEntity` 接口，提供 5 个标准审计字段：`created_by`（`string?`）、`created_time`（`DateTime`）、`updated_by`（`string?`）、`updated_time`（`DateTime?`）、`remark`（`string?`）。

> **可空性**：`created_by`/`updated_by`/`remark` 均为 `string?`（可空）。模板层 `Tools/{ProjectName}.Common/Interfaces/IAuditableEntity.cs`（不在框架 NuGet 包里）的这几个字段就是可空的，实体模板里这几个字段务必写 `string?`，否则会触发 CS8618「非空属性未初始化」警告——这与真实模板（`SysUserModel` 等）保持一致。

**不适用 IAuditableEntity 的实体**：日志表（本身就是审计记录）、中间关联表。

> 审计字段中仅 `created_time` 有 `now()` 数据库默认值（新增时无需赋值）；`updated_time` 无默认值，更新时由 Service 层手动赋值（`updated_time = DateTime.UtcNow`）。两者列类型均为 `timestamptz`（Npgsql 10 默认映射，无需配置）；**业务时间字段**的列类型与赋值规则见上文「核心规则 · 时间字段类型（timestamptz）」。

## EntityConfiguration 规范

### 配置模板

```csharp
public class XxxConfiguration : IEntityTypeConfiguration<XxxModel>
{
    public void Configure(EntityTypeBuilder<XxxModel> builder)
    {
        // 表名（t_ 前缀 + snake_case）
        builder.ToTable("t_xxx_xxx");

        // 主键
        builder.HasKey(x => x.id);

        // 唯一索引
        builder.HasIndex(x => x.field).IsUnique();

        // 字段配置
        builder.Property(x => x.id).HasComment("主键");
        builder.Property(x => x.field).IsRequired().HasComment("字段描述");

        // 审计字段（一行搞定 5 个字段——Admin 模板层扩展 AuditPropertyExtensions.cs，见「关键约定」）
        builder.ConfigureAuditFields();
    }
}
```

### 关键约定

| 约定 | 说明 |
|------|------|
| 表名前缀 | `t_` 开头（如 `t_sys_user`） |
| 主键 | `long id`（bigint 自增） |
| 审计字段 | `ConfigureAuditFields()` 一行配置。这是 Admin 模板层扩展（`Admin/{ProjectName}.Admin.Database/EntityConfigurations/AuditPropertyExtensions.cs`，不在框架 NuGet 包里）；Service 微服务模板只带 `IAuditableEntity` 接口、不带这个扩展，需要时拷贝该文件并改命名空间，或在 `OnModelCreating` 里手写同样的 5 个 `Property` 配置 |
| 默认时间 | 仅 `created_time` 在 ConfigureAuditFields 中包含 `HasDefaultValueSql("now()")`；`updated_time` 无默认值，更新时由 Service 层手动赋值 |
| 时间列类型 | 全局映射为 `timestamptz`（详见「核心规则 · 时间字段类型」） |
| 索引命名 | 新索引一律显式 `HasDatabaseName("idx_{短表名}_{列}")`（如 `idx_app_user_login_name`）；唯一与普通索引同用 `idx_` 前缀，唯一性靠 `IsUnique()` 表达。存量 `IX_*` 默认名保留不动（以模板实际为准） |
| 唯一索引 | `HasIndex(x => x.field).IsUnique().HasDatabaseName("idx_{短表名}_{列}")` |
| 复合唯一索引 | `HasIndex(x => new { x.a, x.b }).IsUnique().HasDatabaseName("idx_{短表名}_{列}_{列}")` |

> 声明唯一/复合唯一索引后，写入该实体的保存须用 `SaveChangesWithUniqueGuardAsync` 兜底冲突，见上文「保存变更 / 唯一冲突兜底」。

## 中间关联表

多对多关系使用独立的关联实体（不使用 EF Core 导航属性）：

```csharp
public class SysUserRoleModel
{
    public long id { get; set; }      // 自增主键
    public long user_id { get; set; } // 用户 ID
    public long role_id { get; set; } // 角色 ID
}

// 配置
builder.ToTable("t_sys_user_role");
builder.HasKey(x => x.id);
builder.HasIndex(x => new { x.user_id, x.role_id }).IsUnique(); // 复合唯一
```

## 树形结构实体

菜单和部门使用 `parent_id` 实现树形结构：

```csharp
public long parent_id { get; set; }  // 顶级节点 parent_id = 0
```

树形数据在缓存层通过 `TreeBuilder.BuildForest()` 构建树形结构。

## Model 与 View 的区别

| 特性 | 实体模型（Model） | 视图模型（View） |
|-----|------------------|-----------------|
| 用途 | 表完整映射 | 查询结果轻量投影 |
| 后缀 | `Model` | `View` |
| 配置 | 需要 Fluent API | 无需配置 |
| 操作 | 增删改查 | 仅查询 |

## 迁移命令

> `dotnet ef migrations add` 需手动执行以生成迁移文件；`dotnet ef database update` 无需手动执行——框架在应用启动时通过 InitializeDatabasesAsync() 自动应用（本地调试显式回滚除外）。见 [dbcontext-and-queries](references/dbcontext-and-queries.md)『迁移自动应用』。

在生成项目根目录下执行（路径相对生成项目根）：

```bash
# 路径相对生成项目根；三条命令共用相同的 --project / --startup-project（下同）
dotnet ef migrations add AddXxxEntity \
  --project Admin/{ProjectName}.Admin.Database \
  --startup-project Admin/{ProjectName}.Admin.APIService

dotnet ef database update                 # 仅本地调试 / 显式回滚用：正常启动会由 InitializeDatabasesAsync 自动应用
dotnet ef database update <MigrationName> # 回滚到指定迁移（Down 迁移可能丢数据或缺 Down 实现：先备份、向用户确认后再执行）
```

## 双数据库上下文区别

| 特性 | ThirdNetDbContext | AdminDbContext |
|------|-------------------|----------------|
| 来源 | Vibe.WebAPI 框架 | 业务项目 |
| Schema | public | admin |
| 用途 | Token、权限目录、API 配置 | 用户、角色、菜单、部门等 |
| 连接字符串 | DefaultConnectionString | ConnectionString |
| 迁移程序集 | APIService | Database |
| 注册方式 | 框架内部注册 | 手动 AddPooledDbContextFactory |

## 统计与复杂查询：优先原生 SQL

聚合与复杂计算必须在数据库内完成，能一条 SQL 算完的不拆成多条。**禁止对未限制行数的数据集 `ToListAsync()` 后在内存里 `GroupBy` / `Sum` / `Count` / `Distinct`，或先拉全表再在内存过滤**（已由分页 / 当页 id / 小表字典限定的集合不在此列，那是列表补充字段的批量取法，见 be-cache「缓存决策」）。

| 场景 | 写法 |
|------|------|
| 单表 CRUD、固定的少量条件、分页 | EF LINQ：`AsNoTracking` + `Select` 投影 + `ToPageListAsync` |
| 单表简单聚合（LINQ 的 `GroupBy` 能完整翻译成 SQL） | LINQ `GroupBy`（范本 `AppAnalyticsManagerService.GetOverviewAsync`）或原生 SQL |
| **统计类查询**：日期分桶、时区换算（`AT TIME ZONE`）、`COUNT(DISTINCT …)`、窗口函数、`FILTER (WHERE …)`、多表 JOIN 聚合、递归 | **原生 SQL** `db.Database.SqlQueryRaw<Row>(sql, 参数…)`（范本 `AppTrackSqlDialect` 与 `GetTrendAsync` / `GetHourlyActiveAsync`：窗口函数 + 递归 CTE 全部下推） |
| 维度 / 筛选条件在运行时动态组合的多维报表 | 分组查询构建器（`ISqlGroupHandler`）生成 WHERE / JOIN / GROUP BY / ORDER BY 片段与参数，再包成原生 SQL 执行 |
| 数据已在库的多步写入（归档 / 同步 / 清理 / 迁移） | 单语句 CTE（见下节） |
| 缓存域里的统计回源 | `CacheDbContext` + `SqlQueryRaw`（Cache 工程不引用业务 DbContext，见 be-cache） |

写法约束（参数化、schema 前缀、行类型、SQL 文本集中管理）与完整范例见 [dbcontext-and-queries](references/dbcontext-and-queries.md)「统计与复杂查询：选型与范例」。上线的统计 SQL 经 `EXPLAIN (ANALYZE, BUFFERS)` 验证。

## CTE 批量数据处理

数据已在数据库中的多步组合操作（归档、同步、清理、迁移），优先用 CTE（`WITH` 子句）在单条 SQL 内完成，实现单次往返 + 天然原子性（数据在应用内存里的走下节的批量数据操作，单步 CRUD 走 EF LINQ）。

### 核心模式

```sql
WITH
  matched AS ( SELECT … FROM admin.t_target WHERE … ),                 -- 1. 选出待处理行
  archived AS ( INSERT … SELECT … FROM matched RETURNING id ),        -- 2. 写入历史/目标表
  removed  AS ( DELETE … WHERE id IN (SELECT id FROM archived) RETURNING id )  -- 3. 清理源表
SELECT COUNT(*) FROM removed;   -- 4. 返回结果（配合 SqlQueryRaw<View>，只枚举）
```

4 种完整场景（归档 / 同步 / 清理 / 迁移，含 View 模型与参数化版本）见 [cte-batch-patterns.md](references/cte-batch-patterns.md)。

### EF Core 执行方式

```csharp
// 要结果：SqlQueryRaw + View 模型，只枚举，在 C# 里取第一行
var rows = await db.Database.SqlQueryRaw<BatchResultView>(sql, param).AsNoTracking().ToListAsync();
var result = rows.FirstOrDefault();

// 不要结果：ExecuteSqlInterpolated
await db.Database.ExecuteSqlInterpolatedAsync($@"WITH ... DELETE ...");
```

### 约束

- **带写操作（含 DML CTE）的 SQL 取结果只做枚举**：`SqlQueryRaw` / `SqlQuery` 后只接 `ToListAsync()`，不接 `FirstOrDefaultAsync` / `Take` / `Where` / `Count`——EF 会把原句包成子查询，带 DML 的 CTE 就不是顶层语句，PG 报 `0A000`，且编译期、启动期都不报错。不要结果的 DML 一律 `ExecuteSql*`；纯只读查询不受此限
- 禁止将 CTE 逻辑拆解为多次 `SaveChanges()` 调用
- 参数使用 `$""` 内插语法或 `NpgsqlParameter`，严禁字符串拼接 SQL
- SQL 中表名必须带 schema 前缀

## 批量数据操作（BulkCopy / COPY 协议）

数据在**应用内存中**（`List<T>`，来自 Excel/API/外部系统）需要写入数据库时，用框架的 `PostgresqlAsyncBulk`（基于 `NpgsqlBinaryImport` 的 COPY 二进制协议），比 EF Core `SaveChanges` 逐条往返快一到两个数量级。

**命名空间**：`ThirdNet.Vibe.Common`（NuGet 包，`database/` 目录）。完整 API 参数与更多示例见 [bulk-operations.md](references/bulk-operations.md)。

| 类/接口 | 用途 |
|---------|------|
| `IDbAsyncBulk` | 批量操作核心接口，注入它即可 |
| `PostgresqlAsyncBulk` | 实现（COPY 二进制协议），框架自动注册为 Transient |
| `[DbBulk]` | 字段映射特性——**实体唯一允许的 Data Annotation** |
| `PostgresqlToCsvExporter` | 反向导出：`TableToCsv`/`SelectToCsv` |

方法速查：

| 方法 | 用途 | 是否删除数据 |
|-----|------|-------------|
| `CopyToServer` | 批量插入 | ❌ |
| `CopyToServerWithoutUniqueKey` | 条件插入（跳过已存在记录） | ❌ |
| `MergeToServer` | 存在则更新，不存在则插入（Upsert） | ❌ |
| `UpdateToServer` | 批量更新 | ❌ |
| `MergeAndDeleteToServer` | 完整同步（删除目标中多余的记录） | ✅ |

**方法选择决策树**：

```
需要删除目标中多余的记录？
├── 是 → MergeAndDeleteToServer
└── 否 → 需要更新已存在的记录？
    ├── 是 → MergeToServer（或 UpdateToServer 仅更新）
    └── 否 → 需要跳过已存在的记录？
        ├── 是 → CopyToServerWithoutUniqueKey
        └── 否 → CopyToServer（纯插入）
```

注入方式与连接串（业务库 `ConnectionString` / 框架库 `DefaultConnectionString`）见 [bulk-operations.md](references/bulk-operations.md)「依赖注入」。

```csharp
// 批量插入（实体带 Model 后缀、表名 t_ 前缀 + snake_case，与实体命名规范一致；表名必须带 schema 前缀）
await _bulkCopy.InitDefaultMappings<UserModel>();
await _bulkCopy.CopyToServer(_connectionString, "admin.t_sys_user", users);
```

`[DbBulk]` 字段映射特性的完整配置（`Ignore` / `ColumnName` / `Type` / `UnknownType`）与 `MergeToServer` / `MergeAndDeleteToServer` 等方法示例见 [bulk-operations.md](references/bulk-operations.md)。

> **批量操作后必须手动删缓存**：BulkCopy 直接改库、绕过 Service 层的缓存失效逻辑，操作完成后必须手动调用对应缓存域的 `Remove` 方法（如 `await _xxxCache.RemoveXxxDic();`），详见 be-cache。
>
> **注意**：`MergeToServer`/`MergeAndDeleteToServer` 的 `keys` 参数必须是主键或唯一约束字段；只有 `MergeAndDeleteToServer` 的连接字符串重载自带事务（把临时表导入与合并删除包在一个事务里），其余方法都是「建临时表 + COPY + 单条 DML」各自自动提交，需要原子性时用连接重载自己包事务；大批量（>10 万条）建议分批处理。

## 分组查询构建器（query 框架）

需要**分组/聚合/动态多条件**查询（如按时间/地区/类目多维分组统计、运行时拼装筛选条件）时，框架提供分组查询构建器：它按分组类型与查询数据生成 WHERE / JOIN / GROUP BY / ORDER BY 片段和参数，避免手拼这些片段或写大量条件分支；生成的片段最终仍包进一条原生 SQL 执行（选型见「统计与复杂查询」）。命名空间 `ThirdNet.Vibe.Common`（NuGet 包内 `query/` 目录）。

| 类/接口 | 用途 |
|---------|------|
| `ISqlGroupHandler` / `DefaultSqlGroupHandler` | 从分组类型 + 查询数据构建 WHERE/JOIN/GROUP BY/ORDER BY |
| `NpgsqlGroupHandler` | PostgreSQL 方言特化（分组键保留为独立列） |
| `WhereQueryType` | 条件类型枚举：`Equals/Between/In/NotIn/Greater/GreaterEquals/Less/LessEquals/Like/NotLike/StartsWith/EndsWith/Contains/NotContains` |
| `GroupQueryData` / `SqlGroup` | 输入（GroupType/QueryType/Values）/ 输出（GroupKey/Where/Join/OrderBy/参数列表） |
| `DefaultQueryHandlerFactory` + 各 `IQueryHandler` | 按 `WhereQueryType` 生成条件片段（Between/In/Like/SingleSymbol） |

**何时用**：维度或筛选条件需运行时动态组合的多维分组统计（前端传任意筛选组合）。**何时不用**：简单单表 CRUD、固定的 1-2 个条件查询（直接 LINQ `Where` 更清晰）；维度与条件固定的统计查询（直接写原生 SQL，见「统计与复杂查询」）。配合 CTE 批量模式可处理"分组统计 → 写回"场景。完整方法签名见 framework-guide 手册的 [backend-framework.md](../framework-guide/references/backend-framework.md)「分组查询构建器」。

## 参考文件索引

| 文件 | 内容 | 何时读取 |
|-----|------|---------|
| [entity-examples.md](references/entity-examples.md) | SysUserModel、SysRoleModel、SysMenuModel 完整示例 | 创建新实体时参考 |
| [cte-batch-patterns.md](references/cte-batch-patterns.md) | CTE 批量处理的 4 种完整场景示例 | 实现数据归档、同步、清理时 |
| [bulk-operations.md](references/bulk-operations.md) | BulkCopy 完整 API 参数与示例（CopyToServer/MergeToServer 等） | 内存数据批量导入、同步、Excel 导入时 |
| [complex-types.md](references/complex-types.md) | JSONB、数组类型的配置模式 | 遇到嵌套对象或数组字段时 |
| [dbcontext-and-queries.md](references/dbcontext-and-queries.md) | DbContext 模板、注册、原生 SQL 查询、统计与复杂查询的选型表与范例 | 配置 DbContext、编写 SQL 查询或写统计 / 聚合时 |
| [postgres-best-practices.md](references/postgres-best-practices.md) | 索引/N+1/分页/连接/监控/并发/迁移最佳实践补齐 | 涉及性能优化、生产部署、慢查询、迁移上线时 |

## 设计取舍说明

下列选择属**有意为之**，与通用 Postgres 最佳实践不同——明确理由与边界，避免被误判为缺陷：

### 不建外键

- **理由**：微服务跨库无法跨库建 FK，且利于表结构演进、避免级联锁。
- **边界**：关联完整性由应用层 Service 保证；同库内强一致关系（如字典主从表）可选加 FK（需评估级联锁）。
- **替代**：用复合唯一索引（如 `t_sys_user_role(user_id, role_id)`）保证业务唯一性。

### 不做 RLS（行级安全）

- **理由**：数据权限基于部门树（`DeptFilterHelper.GetVisibleDeptIds` 注入 `Where`），复杂度（`include_sub_depts`、通配符、自定义范围）高于 RLS 策略表达力。
- **边界**：若未来出现严格多租户隔离需求（租户间数据绝对不可串），再评估 RLS。

### 数据权限走应用层

- `DeptFilterHelper` 把可见 `dept_id` 注入 `Where(x => visibleDeptIds.Contains(x.dept_id))`。
- **关键约束**：`dept_id` 等被过滤的列**必须建索引**（见 `entity-examples.md` 的 `HasIndex(x => x.dept_id)`），否则每次权限过滤触发 Seq Scan，应用层权限反而拖垮查询。
- 高频过滤列、JOIN 关联列同理须建索引——这正是 Postgres「外键列须建索引」在无 FK 架构下的对应体现。

## 代码审查清单

- [ ] 实体是纯净 POCO，映射全部走 Fluent API；没有数据注解（唯一例外 `[DbBulk]`）
- [ ] 命名：实体类 `Model` 后缀、属性 snake_case、表名 `t_` 前缀 + snake_case、主键 `long id`
- [ ] 字符串属性没有 `HasMaxLength`；时间字段没有显式 `HasColumnType`（Npgsql 10 默认即 `timestamptz`）
- [ ] 给时间字段赋值用 `DateTime.UtcNow`，没有 `DateTime.Now`；更新时 `updated_time` 已由 Service 手动赋值
- [ ] 新索引显式 `HasDatabaseName("idx_{短表名}_{列}")`；jsonb / 数组列配 GIN 索引；被数据权限过滤的列（`dept_id`）与 JOIN 关联列建了索引
- [ ] 声明了唯一 / 复合唯一索引、或前置 `AnyAsync` 查重的写入，用 `SaveChangesWithUniqueGuardAsync` 保存；微服务里已移植 `DbConcurrencyExtensions.cs`，没有手写 `catch (DbUpdateException)`
- [ ] 不建外键；多对多用独立关联实体，不用 EF 导航属性；每个微服务用自己的 schema
- [ ] DbContext 经 `IDbContextFactory` 取（`await using var db = await _dbFactory.CreateDbContextAsync()`），没有直接注入 DbContext
- [ ] 新增实体已生成迁移文件；破坏性迁移（删列 / 改类型）按 expand/contract 并经用户确认
- [ ] 统计 / 聚合在数据库内一次算完（原生 SQL / CTE / 分组查询构建器），没有拉明细到内存聚合、没有先拉全表再过滤
- [ ] SQL 参数化（`$""` 内插或 `NpgsqlParameter`），表名带 schema 前缀；CTE 多步操作不拆成多次 `SaveChanges()`；带 DML 的原生 SQL 没有在 `SqlQueryRaw` 上接 `FirstOrDefaultAsync` 等操作符（走 `ExecuteSql*` 或只枚举）
- [ ] 内存里的大批量数据走 `IDbAsyncBulk`（COPY 协议），没有在请求路径里循环 `SaveChanges`
- [ ] 每个 .cs 文件只定义一个顶级类型（Model、Configuration、View 各自独立成文件）

## 相关规则

- `flow-backend`：后端开发环节的流程与端通用约定（代码注释规范里的「Fluent API 配置有字段约束说明注释」在这里核）。
- `framework-guide`：框架库的批量与查询类清单（[backend-framework.md](../framework-guide/references/backend-framework.md)「数据库批量与工具」「分组查询构建器」）；`ServiceDbContext`、微服务的 schema 与连接串配置在 [service-template.md](../framework-guide/references/service-template.md)。
- `be-api`：调用这些实体与查询的 Service / Controller 写法；`SaveChangesWithUniqueGuardAsync` 在端点里的使用。
- `be-cache`：缓存域的 View 模型与 Query（`CacheDbContext` + `SqlQueryRaw`）；批量导入后要删对应缓存。
- `be-dict`：实体里的状态 / 类型枚举字段、自定义字典字段用 string 列。
- `be-job`：数据已在库的归档 / 同步 / 清理交给后台任务（配合本技能的 CTE 批量模式）。
