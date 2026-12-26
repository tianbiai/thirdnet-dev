---
name: be-cache
description: >
  ThirdNet 缓存域规则：缓存决策（什么数据必须缓存）、缓存键命名、View 投影、CacheDbContext 回退查询、
  三区域结构（Reader / Remove / Query）、TTL、失效策略、缓存穿透、聚合结果缓存、RedisLock 分布式锁，附代码审查清单。
  在 ThirdNet 模板项目里加缓存、建缓存域、处理热点数据、缓存穿透或分布式锁时用。
  只管后端的缓存域写法：实体与查询在 be-data，接口调用在 be-api，定时刷新在 be-job，RedisCacheManager 等框架类清单在 framework-guide。
license: MIT
metadata:
  version: "1.3.3"
  author: thirdnet
---

# ThirdNet Redis 缓存域开发

## 适用范围

- 仅适用于 ThirdNet 模板生成的项目（Admin 解决方案根有 .template-version.json）或使用 ThirdNet.Vibe 框架的后端。
- 只管 `Tools/{ProjectName}.Cache` 里的缓存域：缓存决策（什么数据必须缓存）、缓存键命名、`View/` 投影模型、`CacheDbContext` 回退查询、缓存域类的三区域结构（Reader / Remove / Query）与 TTL、失效策略、缓存穿透、聚合结果缓存、`RedisLock` 分布式锁、DI 注册。
- 不在这里：View 与 Query 所基于的实体和原生 SQL 在 `be-data`；缓存经 Service 层怎么调用、汇聚接口怎么写在 `be-api`；统计预聚合与定时刷新在 `be-job`；`RedisCacheManager`、`RedisLock` 等框架类的清单在 `framework-guide` 手册；Admin 内置缓存域的方法清单在本技能的 `references/admin-cache-domains.md`。

## 架构概览

缓存层采用 Read-Through + DB 回退模式：

```
请求 → Cache.Reader → Redis 命中？
                          ├─ 是 → 返回缓存数据
                          └─ 否 → Cache.Query (原始 SQL → DB)
                                   → 写入 Redis (TTL)
                                   → 返回数据
```

先按下文「缓存决策」判断这类数据要不要缓存，再按本文的写法实现。

### 核心架构

框架提供 `RedisCacheManager` 基类（**非抽象**，命名空间 `ThirdNet.Vibe.Common`，直接继承即可），每个业务领域创建独立的自包含缓存类：

```
RedisCacheManager（框架基类）
  └── {Domain}Cache（继承基类，自包含）
        ├── #region Query（private，DB 回退查询）
        ├── #region Reader（public virtual，缓存读取）
        └── #region Remove（public virtual，缓存失效）
```

### RedisCacheManager 基类内置能力

继承 `RedisCacheManager` 即可获得以下能力，无需重复实现：

| 能力 | 说明 |
|------|------|
| **Polly 熔断** | 连续 3 次 Redis 异常后自动熔断 5 分钟，熔断期间直接返回默认值 |
| **缓存击穿防护** | 进程内 `SemaphoreSlim` 锁 + Double-check，同一 key 只允许一个请求穿透到数据库 |
| **TTL 抖动** | `GetSingle` 写入时自动添加 ±10% 随机抖动，防止缓存雪崩 |
| **异常回退** | Redis 不可用时返回 `default_value`，不抛异常影响业务 |
| **失效标记** | 写失效通过 `cache.stamp.*` 失效标记配合 TTL 防复活（D13 竞态防护）；属内部簿记键、受保护，不对管理员展示业务值 |

## 基类方法签名

### 读取方法

| 方法 | 签名 | 说明 |
|------|------|------|
| `GetSingle` | `Task<TResult> GetSingle<TResult>(string key, Func<Task<TResult>> func, TimeSpan? timespan = null, TResult default_value = default)` | 获取单个缓存。不存在时通过 `func` 加载并写入，带击穿防护和 TTL 抖动 |
| `GetMultiple` | `Task<IDictionary<string, TResult>> GetMultiple<TResult>(string[] keys, Func<string[], Task<IDictionary<string, TResult>>> func, DateTimeOffset? offset = null, TResult default_value = default)` | 批量获取。自动识别缺失 key，只对缺失的调用 `func` 查询并回写 |

### 写入/删除方法

| 方法 | 签名 | 说明 |
|------|------|------|
| `AddOrUpdate` | `Task<bool> AddOrUpdate<TResult>(string key, TResult model, TimeSpan? timespan = null)` | 添加或更新单个缓存 |
| `AddOrUpdateMultiple` | `Task<bool> AddOrUpdateMultiple<TResult>(Tuple<string, TResult>[] list, DateTimeOffset? offset = null)` | 批量添加或更新 |
| `RemoveSingle` | `Task<bool> RemoveSingle(string key)` | 删除单个缓存 |
| `RemoveMultiple` | `Task<bool> RemoveMultiple(string[] keys)` | 批量删除 |

### TTL 参数类型规则

- `GetSingle`、`AddOrUpdate` 使用 **`TimeSpan?`** 表示过期时长
- `GetMultiple`、`AddOrUpdateMultiple` 使用 **`DateTimeOffset?`** 表示过期时间点

## 三区域结构

每个缓存域类包含三个区域：

| 区域 | 可见性 | 职责 | 方法命名 |
|------|--------|------|---------|
| `#region Reader` | public virtual | 对外提供缓存读取 | `GetXxx`、`GetXxxDic` |
| `#region Remove` | public virtual | 缓存失效（变更后调用） | `RemoveXxx` |
| `#region Query` | private | DB 回退查询（原始 SQL） | `QueryXxx` |

## 缓存键命名规范

业务缓存键定义在 `AdminCacheKeys` 静态类中，格式为 `admin.{模块}.{标识}`（**存量例外**：令牌失效时间戳 `token.time.{userType}.{userId}`、旧版 `admin.token.time.*`、微信凭据 `app:wechat_token:{appid}`、缓存失效标记 `cache.stamp.*` 等非 `admin.` 前缀的 key 另在常量/框架中维护，不要按本格式改名或清理）：

```csharp
public static class AdminCacheKeys
{
    // 单条缓存前缀（拼接 ID 使用）
    public const string UserPrefix = "admin.user.";         // admin.user.{id}
    public const string RolePrefix = "admin.role.";         // admin.role.{id}

    // 全量/集合缓存
    public const string UserDic = "admin.user.dic";         // 全量用户字典
    public const string MenuTree = "admin.menu.tree";       // 菜单树
}
```

**新增缓存域时**，必须在 `AdminCacheKeys` 中添加对应的常量。缓存键必须小写、点号分隔。

## View 模型

View 是实体的轻量投影，只包含缓存需要的字段：

```csharp
public class UserView
{
    public long id { get; set; }
    public string user_name { get; set; }
    public string nick_name { get; set; }
    public long dept_id { get; set; }
    public int status { get; set; }
    // 注意：不含 password_hash 等敏感字段
}
```

**原则**：View 只包含非敏感、高频访问的字段。密码哈希、详细联系方式等不应放入缓存。

### 缓存对象复用原则

同一实体的所有消费方应共享**一个 View + 一个 key**，View 包含所有场景需要的字段合集。消费方按需读取自己关心的字段，而不是为不同场景分别创建字段子集的缓存。

**反模式**：同一实体拆成 BriefView + DetailView，各用不同的 key → 删除时容易遗漏，数据不一致。

**何时可以拆分**：不同实体、不同数据来源、多键索引（如 `user.{id}` + `user.phone.{phone}`）。

## CacheDbContext

CacheDbContext 是专门用于缓存回退查询的轻量 DbContext，与业务 DbContext 共享同一连接字符串但独立注册：

- 不定义 DbSet（所有查询使用原始 SQL）
- 不需要迁移
- 注册为 PooledDbContextFactory

## 缓存域类模板

```csharp
public class XxxCache : RedisCacheManager
{
    private readonly IDbContextFactory<CacheDbContext> _dbFactory;
    private static readonly TimeSpan _ttl8 = TimeSpan.FromHours(8);

    public XxxCache(IRedisDatabase redis, ILogger<XxxCache> log,
        IDbContextFactory<CacheDbContext> dbFactory)
        : base(redis, log)
    {
        _dbFactory = dbFactory;
    }

    #region Reader

    /// <summary>
    /// 根据ID获取单条缓存，TTL 8 小时。
    /// </summary>
    public virtual Task<XxxView?> GetXxx(long id)
        => GetSingle<XxxView?>($"{AdminCacheKeys.XxxPrefix}{id}",
            () => QueryXxx(id), _ttl8);

    #endregion

    #region Remove

    public virtual Task RemoveXxx(long id)
        => RemoveSingle($"{AdminCacheKeys.XxxPrefix}{id}");

    #endregion

    #region Query

    private async Task<XxxView?> QueryXxx(long id)
    {
        await using var db = await _dbFactory.CreateDbContextAsync();
        var sql = $@"SELECT id, field1, field2
                    FROM admin.t_xxx_xxx WHERE id = {{0}} AND status = {(int)StatusEnum.Normal}";
        return await db.Database.SqlQueryRaw<XxxView>(sql, id)
            .FirstOrDefaultAsync();
    }

    #endregion
}
```

## TTL 约定

TTL 根据数据特性选取，范围从 30 秒–5 分钟（首页 / 仪表盘的汇聚结果，见「缓存决策」）、540 秒（在线状态，3× 心跳，默认心跳 180s）到 7 天（Token 时间）。完整的 TTL 对照表见 [admin-cache-domains](references/admin-cache-domains.md)。

## 缓存失效策略

采用"变更后删除"策略（Cache-Aside），而非"变更后更新"：

```csharp
// 在 Service 的变更方法中
public async Task<IdResult> Update(XxxUpdateMap dto, long operatorId)
{
    // ... 数据库更新操作 ...
    await db.SaveChangesAsync();

    // 变更后删除相关缓存
    await _xxxCache.RemoveXxx(dto.id);      // 单条缓存
    await _xxxCache.RemoveXxxDic();          // 全量字典
}
```

**原则**：
1. 数据库变更成功后，再删除缓存
2. 删除所有相关的缓存键（单条 + 字典 + 关联缓存）
3. 下次读取时 Read-Through 自动从 DB 加载
4. 多个 key 使用 `RemoveMultiple` 一次完成，减少 Redis 网络往返

> **涉及用户/角色权限变更**：不要手写散落的 `UserCache`/`RoleCache` 失效 + `TokenCache.SetTokenInvalidationTime`。统一调用 `UserCacheInvalidation.InvalidateUserAuthAsync(_userCache, _tokenCache, userId)`（`{ProjectName}.Admin.APIService.Services`），一次清权限+角色缓存并写 Token 失效时间。本节是 `UserCacheInvalidation` 用法的权威定义，其他技能（be-api、be-auth）均指向此处。

## 缓存决策：什么数据必须缓存

缓存是为了让高频读取不落到数据库。判断标准是「读多写少 + 被多个请求重复读取」，而不是「需求里有没有提到缓存」——落在下表「必须」行的数据，即使没人提也要缓存。

| 数据 | 结论 | 做法 |
|------|------|------|
| 引用数据：自定义字典、系统配置、菜单树、部门树、角色权限、应用项等被多数请求读取的数据 | **必须缓存** | 优先复用内置缓存域（`DictCache`、`ConfigCache`、`MenuCache`、`DeptCache`、`RoleCache`、`AppItemCache`…）；枚举标签走 `EnumHelper`（进程内，不查库）；业务侧的引用数据（分类、标签、地区…）新建 `{Entity}Cache`，TTL 取 24h 档 |
| 同一请求内多次读取的数据：当前用户、角色、可见部门、权限 | **必须请求级缓存** | Service 注入具体类 `OperatorContext`（Scoped，内部是 `AsyncMemo`，同一请求只读一次；`IOperatorContext` 接口只有 `Initialize`，数据访问方法在具体类上），用 `GetUserInfo()` / `GetVisibleDeptIds()` / `GetUserRoleIds()` / `GetPermissions()` 取；不要各自再查 |
| 列表的补充字段：创建人姓名、部门名、字典标签 | **必须批量** | 先取当页 id 集合，再一次 `GetMultiple` / `= ANY({0})` 取回、内存回填；字典标签直接用响应里的 `{field}_label`（见 be-dict）；禁止逐行查询。范本 `SysUserService.GetList` |
| 首页 / 仪表盘 / 概览的汇聚结果 | **必须缓存（短 TTL）** | 整体作为一个 key，TTL 30 秒–5 分钟（按可接受的延迟定），靠 TTL 过期；key 按用户 / 部门数据范围隔离，不同范围不共享。写法见下文「聚合结果缓存」 |
| 读多写少的热点实体（被多数页面引用的业务主数据） | 应当缓存 | `{Entity}Cache` + 单 View 单 key，TTL 按数据特性 |
| 统计 / 报表指标 | 应当预聚合 | 后台任务定时汇总到统计表（范本 `AppTrackAggregateJob`，每小时），请求只读汇总表 + 短 TTL 缓存，不在请求时现算（见 be-job） |
| 强实时、写后必须立即读到的数据，或每次结果都不同的数据 | 不缓存或极短 TTL | 在线状态用 `OnlineCache`（TTL = 3 × 心跳）；验证码 5 分钟 |
| 低频页面的一次性查询：详情、后台管理带的条件列表 | 不要求 | `AsNoTracking()` + `Select` 投影 + `ToPageListAsync` 直接查库；缓存收益低于失效成本 |

落在「必须」行却没有缓存的，须在 `spec.md`「性能优化 → 缓存决策」写明原因。

### 缓存穿透

`RedisCacheManager.GetSingle` 回源得到 null 时**不写缓存**——查不到的键每次请求都会再查一次数据库。对「可能不存在且会被高频查询」的键（按键查配置、按编码查业务引用数据），照 `ConfigCache` 的做法：Query 把「不存在」映射成一个非 null 的哨兵值，让 `GetSingle` 一并缓存；Reader 命中哨兵时还原为 null。该数据的写操作要删除对应 key，缺失态才能随之失效。

击穿与雪崩已由基类处理（进程内锁 + Double-check、TTL ±10% 抖动）。击穿锁是**进程内**的：多实例部署时每个实例各放行一个回源请求，重建成本很高的聚合结果可改用 `SessionRunner` 在后台任务里定时刷新成进程内字典（见 be-job）。

### 聚合结果缓存

汇聚接口的返回整体缓存，放在缓存域的 Reader 里。缓存域在 Cache 工程，只能用 `CacheDbContext` 的原生 SQL 回源（Cache 工程不引用业务 Database 工程）：

```csharp
public class DashboardCache : RedisCacheManager
{
    private readonly IDbContextFactory<CacheDbContext> _dbFactory;
    private static readonly TimeSpan _ttl1min = TimeSpan.FromMinutes(1);

    public DashboardCache(IRedisDatabase redis, ILogger<DashboardCache> log,
        IDbContextFactory<CacheDbContext> dbFactory)
        : base(redis, log)
    {
        _dbFactory = dbFactory;
    }

    #region Reader

    /// <summary>
    /// 部门数据范围内的工单统计，TTL 1 分钟；key 按「部门 + 是否含子部门」隔离。
    /// GetSingle 返回 null 也可能是 Redis 熔断回退（不抛异常），按 miss 回源。
    /// </summary>
    public virtual async Task<DashboardStatsView> GetStats(long deptId, bool includeSubDepts)
    {
        var key = $"{AdminCacheKeys.DashboardStatsPrefix}{deptId}.{(includeSubDepts ? 1 : 0)}";
        return await GetSingle(key, () => QueryStats(deptId, includeSubDepts), _ttl1min)
               ?? await QueryStats(deptId, includeSubDepts);
    }

    #endregion

    #region Remove

    // 统计只靠 TTL 过期，不做事件失效；写后必须立即可见的数字不要走缓存，直接查

    #endregion

    #region Query

    // QueryStats：CacheDbContext + SqlQueryRaw 原生 SQL 统计，
    // 完整写法见 be-api 的 controller-service-examples.md「汇聚接口」

    #endregion
}
```

在 `AdminCacheKeys` 加对应常量：`public const string DashboardStatsPrefix = "admin.dashboard.stats.";`（完整 key 形如 `admin.dashboard.stats.5.1`）。

### 并行取数注意

- 互不依赖的缓存读取可以并行（范本 `AuthService.GetUserInfo` 的两批 `Task.WhenAll`）；但 `DeptCache` 的请求级缓存不支持并发触发（`UserCache` 源码注释写明，祖先链须逐部门顺序解析），涉及它的读取保持串行。
- `Task.WhenAll` 里的各任务不得共用同一个 `DbContext` 实例（EF Core 的 DbContext 非线程安全），需要并行的查询各自 `CreateDbContextAsync()`。

## 分布式锁：RedisLock

**命名空间**: `ThirdNet.Vibe.Common`。构造函数 `RedisLock(IDatabase database, ILogger<RedisLock>? log = null)`；`Lock(string key, TimeSpan? timespan = null)` 返回 `Task<bool>`（是否抢到，需 `await`），`UnLock()` 返回 `Task<bool>`，实现 `IAsyncDisposable`——用 `await using` 自动释放。`IDatabase` 由 `AddRedisExtensionService` 注册到 DI。

```csharp
// 抢锁：StringSet When.NotExists；没抢到立即返回 false（不等待、不重试），需自行处理
await using var redisLock = new RedisLock(_database);
if (await redisLock.Lock("order.123", TimeSpan.FromSeconds(30)))
{
    // 临界区：同一 key 同时只有一个请求进入
    await ProcessOrder(orderId);
} // await using 退出时自动 UnLock（Lua 脚本原子释放，校验 lock_id）
```

**注意事项**：
- `RedisLock` 实例**持有所抢的 key 状态**，每次抢锁新建实例（不要跨请求复用同一实例并发抢多个锁）
- `timespan` 是锁的自动过期时间，应大于临界区预期执行时间，避免业务未完锁先失效

## DI 注册

所有缓存域注册为 **Singleton**：

```csharp
// 在 CacheServiceExtensions.AddAdminCacheServices() 中添加
services.AddSingleton<XxxCache>();

// 在 Startup.cs 中调用
services.AddAdminCacheServices();  // 一行注册所有缓存域
```

## 批量查询模式

```csharp
// 并行批量获取
public virtual async Task<List<XxxView>> GetXxxList(List<long> ids)
{
    var tasks = ids.Select(id => GetXxx(id));
    var results = await Task.WhenAll(tasks);
    return results.Where(r => r != null).ToList();
}
```

对于需要一次 SQL 查全量的场景，使用 `GetMultiple` 或全量字典模式。

## 代码审查清单

### 文件结构

- [ ] 在 `View/` 创建了 `{Entity}View.cs`
- [ ] 创建了自包含的 `{Domain}Cache.cs`（含 Query + Reader + Remove）

### 代码质量

- [ ] 缓存键命名符合规范（小写、点号分隔）
- [ ] 使用了正确的 TTL（根据数据特性）
- [ ] Query 方法用 `SqlQueryRaw` 原生 SQL（本身即 no-tracking，无需 `AsNoTracking()`）；若改用 LINQ 查询则必须加 `AsNoTracking()`
- [ ] 多键场景 Remove 时删除了所有关联 key
- [ ] 多个 key 的删除使用 `RemoveMultiple` 而非循环 `RemoveSingle`
- [ ] 多个 key 的读取使用 `GetMultiple` 而非循环 `GetSingle`
- [ ] 同一实体没有为不同字段子集创建多个 View 或多个 key

### 缓存决策

- [ ] 属于「必须缓存」的数据走了缓存域 / `OperatorContext`，没有在请求路径上直接查库
- [ ] 汇聚结果做了短 TTL 缓存，key 按用户 / 部门数据范围隔离
- [ ] 可能不存在且高频查询的键处理了缓存穿透（非 null 哨兵）
- [ ] spec.md「性能优化 → 缓存决策」写明了缓存决策，含不缓存的理由

## Admin 内置缓存域

Admin 项目已内置以下缓存域（以生成项目 `Tools/{ProjectName}.Cache/Domain/` 实际为准）：UserCache、RoleCache、MenuCache、DeptCache、ConfigCache、DictCache、TokenCache、OnlineCache、ApiKeyCache、AppItemCache、AppUserTagCache（`OnlineCache` 是例外，见 [admin-cache-domains](references/admin-cache-domains.md)）。新增业务缓存前先确认能否复用。

完整的缓存域清单、方法列表和用途说明见 [admin-cache-domains](references/admin-cache-domains.md)。

## 完整示例

参考 [cache-examples.md](references/cache-examples.md) 查看 UserCache 和 MenuCache 的完整代码。

## 相关规则

- `flow-backend`：后端开发环节的流程与端通用约定（代码注释规范）。
- `framework-guide`：`RedisCacheManager`、`RedisLock` 等框架类在框架库的位置（[backend-framework.md](../framework-guide/references/backend-framework.md)「Redis 缓存与分布式锁」）；Admin 内置缓存域的清单在 [admin-template.md](../framework-guide/references/admin-template.md)「缓存域」。
- `be-data`：缓存域的 View 与 Query 基于实体和原生 SQL；批量导入后要删对应缓存。
- `be-api`：缓存经 Service 层注入调用；汇聚接口的写法在其「核心模式」。
- `be-job`：统计预聚合、热点数据定时刷新、日志类非关键写入的批量落库。
