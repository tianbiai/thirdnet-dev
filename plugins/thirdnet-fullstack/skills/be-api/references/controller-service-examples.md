# Controller + Service 完整示例

本文档包含从代码库提取的完整 Controller 和 Service 代码示例，展示所有端点模式和 Service 层核心模式。

> 以下为**管理端（Manager）**示例，类名与路径取自模板的真实落点：Controller 在 `Controllers/Manager/`；用户属系统模块，Service 扁平归档在 `Services/`（`SysUserService.cs`、`OnlineUserService.cs`），DTO 在 `DTOs/System/`（文件名不带端段）。应用接入类模块（公告、门户应用等）的 Service 按业务域归档在 `Services/{Domain}/`、DTO 在 `DTOs/Manager/{Module}/`。Cockpit / Third 等按需端把 `Manager` 换成对应端、目录与路由前缀同步即可；**App 端不是换端段**，见 SKILL「App 端（用户端）端点模板」。代码为节选，以模板实际为准。

## 目录

1. [UserManagerController — 完整 Controller 示例](#usermanagercontroller)
2. [SysUserService — 核心 Service 方法](#sysuserservice)
3. [汇聚接口 — 首页 / 仪表盘的 Controller + Service + Cache](#汇聚接口)

---

## UserManagerController

**参考文件**（生成项目）：`Admin/{ProjectName}.Admin.APIService/Controllers/Manager/UserManagerController.cs`

展示所有常见端点模式：列表、详情、新增、更新、删除、批量删除、特殊操作。

```csharp
using Microsoft.AspNetCore.Mvc;
using {ProjectName}.Common.Controllers;
using {ProjectName}.Admin.APIService.DTOs.System;          // 系统模块存量 DTO：DTOs/System/
using {ProjectName}.Common.OperLog;
using {ProjectName}.Admin.APIService.Services;             // 系统模块 Service 扁平归档：Services/
using {ProjectName}.Common.DTOs;
using ThirdNet.Vibe.WebAPI;

namespace {ProjectName}.Admin.APIService.Controllers.Manager
{
    [Route("api/manager/user")]
    public class UserManagerController : AdminControllerBase
    {
        private readonly SysUserService _sysUserService;
        private readonly OnlineUserService _onlineUserService;

        public UserManagerController(
            SysUserService sysUserService,
            OnlineUserService onlineUserService)
        {
            _sysUserService = sysUserService;
            _onlineUserService = onlineUserService;
        }

        // ====== GET: 列表查询（分页 + 条件筛选） ======
        [ProducesResponseType(typeof(PageListInfo<List<UserItemMap>>), 200)]
        [PermissionAuthorize("sys:user:list")]
        [HttpGet("list")]
        public async Task<IActionResult> GetList([FromQuery] UserQueryMap query)
        {
            var result = await _sysUserService.GetList(query, CurrentUserId);
            return Ok(result);
        }

        // ====== GET: 详情查询 ======
        [ProducesResponseType(typeof(UserDetailMap), 200)]
        [PermissionAuthorize("sys:user:query")]
        [HttpGet("{id}")]
        public async Task<IActionResult> GetById(long id)
        {
            var result = await _sysUserService.GetById(id, CurrentUserId);
            return Ok(result);
        }

        // ====== POST: 新增 ======
        [ProducesResponseType(200)]
        [PermissionAuthorize("sys:user:add")]
        [OperLog(Title = "用户管理", BusinessType = BusinessTypeEnum.Create)]
        [HttpPost("create")]
        public async Task<IActionResult> Add([FromBody] UserCreateMap dto)
        {
            await _sysUserService.Add(dto, CurrentUserId, CurrentUserName);
            return Ok();
        }

        // ====== POST: 更新 ======
        [ProducesResponseType(typeof(IdResult), 200)]
        [PermissionAuthorize("sys:user:edit")]
        [OperLog(Title = "用户管理", BusinessType = BusinessTypeEnum.Update)]
        [HttpPost("update")]
        public async Task<IActionResult> Update([FromBody] UserUpdateMap dto)
        {
            var result = await _sysUserService.Update(dto, CurrentUserId, CurrentUserName);
            return Ok(result);
        }

        // ====== POST: 删除单个 ======
        [ProducesResponseType(200)]
        [PermissionAuthorize("sys:user:remove")]
        [OperLog(Title = "用户管理", BusinessType = BusinessTypeEnum.Delete)]
        [HttpPost("delete/{id}")]
        public async Task<IActionResult> Delete(long id)
        {
            await _sysUserService.Delete(id, CurrentUserId);
            return Ok();
        }

        // ====== POST: 批量删除 ======
        [ProducesResponseType(200)]
        [PermissionAuthorize("sys:user:remove")]
        [OperLog(Title = "用户管理", BusinessType = BusinessTypeEnum.Delete)]
        [HttpPost("delete-batch")]
        public async Task<IActionResult> DeleteBatch([FromBody] List<long> ids)
        {
            await _sysUserService.DeleteBatch(ids, CurrentUserId);
            return Ok();
        }

        // ====== POST: 仅登录即可访问（无特定权限；变更操作仍需 [OperLog] 审计） ======
        [ProducesResponseType(200)]
        [OperLog(Title = "用户管理", BusinessType = BusinessTypeEnum.Update)]
        [HttpPost("profile")]
        public async Task<IActionResult> UpdateProfile([FromBody] UpdateProfileMap dto)
        {
            await _sysUserService.UpdateProfile(CurrentUserId, dto);
            return Ok();
        }

        // ====== POST: 带子资源的路由 ======
        [ProducesResponseType(200)]
        [PermissionAuthorize("sys:user:edit")]
        [OperLog(Title = "用户管理", BusinessType = BusinessTypeEnum.Update)]
        [HttpPost("{id}/roles")]
        public async Task<IActionResult> AssignRoles(long id, [FromBody] AssignRolesMap dto)
        {
            await _sysUserService.AssignRoles(id, dto, CurrentUserId);
            return Ok();
        }
    }
}
```

### 端点模式总结

| 模式 | 路由 | 方法 | DTO | 权限 | 日志 |
|------|------|------|-----|------|------|
| 列表 | `list` | GET | QueryMap (FromQuery) | ✅ | ❌ |
| 详情 | `{id}` | GET | 无 (route param) | ✅ | ❌ |
| 新增 | `create` | POST | CreateMap (FromBody) | ✅ | ✅ |
| 更新 | `update` | POST | UpdateMap (FromBody) | ✅ | ✅ |
| 删除 | `delete/{id}` | POST | 无 (route param) | ✅ | ✅ |
| 批量删除 | `delete-batch` | POST | List\<long\> (FromBody) | ✅ | ✅ |
| 个人操作 | `profile` | POST | DTO (FromBody) | ❌ (仅需登录) | ✅ |

> 表中 DTO 是系统模块的存量类，不带端段（`DTOs/System/`，如 `UserQueryMap`）；新模块的 DTO 带端段（`{Entity}{Action}{Endpoint}Map`），见 SKILL「命名约定」。

---

## SysUserService

**参考文件**（生成项目）：`Admin/{ProjectName}.Admin.APIService/Services/SysUserService.cs`

展示 Service 层的核心模式：IDbContextFactory、缓存注入、OperatorContext、部门过滤、缓存失效、事务。

### 构造函数 — 依赖注入

```csharp
// 文件：Services/SysUserService.cs   命名空间：...Services（系统模块存量，扁平归档）
public class SysUserService
{
    private readonly IDbContextFactory<AdminDbContext> _dbFactory;
    private readonly UserCache _userCache;
    private readonly DeptCache _deptCache;
    private readonly RoleCache _roleCache;
    private readonly TokenCache _tokenCache;
    private readonly IPasswordHasher _passwordHasher;
    private readonly OnlineCache _onlineCache;
    private readonly OperatorContext _operatorContext;
    private readonly IFileUrlResolver _fileUrlResolver;
    private readonly ConfigCache _configCache;

    public SysUserService(
        IDbContextFactory<AdminDbContext> dbFactory,
        UserCache userCache,
        DeptCache deptCache,
        RoleCache roleCache,
        TokenCache tokenCache,
        IPasswordHasher passwordHasher,
        OnlineCache onlineCache,
        OperatorContext operatorContext,
        IFileUrlResolver fileUrlResolver,
        ConfigCache configCache)
    {
        _dbFactory = dbFactory;
        _userCache = userCache;
        _deptCache = deptCache;
        _roleCache = roleCache;
        _tokenCache = tokenCache;
        _passwordHasher = passwordHasher;
        _onlineCache = onlineCache;
        _operatorContext = operatorContext;
        _fileUrlResolver = fileUrlResolver;
        _configCache = configCache;
    }
}
```

> 缓存域（`UserCache` / `DeptCache` 等）属于端无关的数据层，位于 `{ProjectName}.Cache/Domain/`，**不**按端类型划分——它们被各端 Service 共用注入。

### 查询方法 — GetList

```csharp
public async Task<PageListInfo<List<UserItemMap>>> GetList(UserQueryMap query, long currentUserId)
{
    await using var db = await _dbFactory.CreateDbContextAsync();

    var queryable = db.SysUsers.AsNoTracking().AsQueryable();

    // 条件筛选
    if (!string.IsNullOrWhiteSpace(query.user_name))
        queryable = queryable.Where(u => u.user_name.Contains(query.user_name));
    if (query.status.HasValue)
        queryable = queryable.Where(u => u.status == (StatusEnum)query.status.Value);

    // 部门筛选（含子部门）
    // 注意：dept_id 须 > 0——真实 SysUserService.GetList 会拒绝 dept_id == 0 与 -1（返 400 BadRequest），
    // 因此前端/调用方传入前必须保证 dept_id 为正整数（前端下拉默认/未选时不要传 0 或 -1）。
    if (query.dept_id.HasValue && query.dept_id.Value > 0)
    {
        var deptIds = await DeptFilterHelper.GetVisibleDeptIds(
            query.dept_id.Value, true, id => _deptCache.GetDeptChildren(id));
        queryable = queryable.Where(u => deptIds.Contains(u.dept_id));
    }

    // 数据范围过滤（基于当前用户的部门归属）
    var currentUser = await _userCache.GetUserInfo(currentUserId);
    if (currentUser == null)
        return new PageListInfo<List<UserItemMap>> { List = [], Total = 0, Index = query.page_index, Pages = 0 };

    var visibleDeptIds = await DeptFilterHelper.GetVisibleDeptIds(
        currentUser.dept_id, currentUser.include_sub_depts,
        id => _deptCache.GetDeptChildren(id));
    queryable = queryable.Where(u => visibleDeptIds.Contains(u.dept_id));

    // 分页 + 投影（绝不返回实体）
    var page = await queryable
        .OrderByDescending(u => u.created_time)
        .Select(u => new UserItemMap
        {
            id = u.id,
            user_name = u.user_name,
            nick_name = u.nick_name,
            // ... 其他字段
        })
        .ToPageListAsync(query.page_index, query.page_size);

    // 缓存补充数据（部门名称、在线状态）
    var deptTree = await _deptCache.GetDeptTree();
    var deptMap = TreeHelper.BuildNameMap(deptTree, d => d.id, d => d.dept_name, d => d.children);
    var onlineStatusMap = await _onlineCache.BatchCheckOnlineStatus(
        page.List.Select(u => u.id).ToList());

    for (var i = 0; i < page.List.Count; i++)
    {
        page.List[i].dept_name = deptMap.GetValueOrDefault(page.List[i].dept_id);
        page.List[i].is_online = onlineStatusMap.GetValueOrDefault(page.List[i].id);
    }

    return page;
}
```

### 新增方法 — Add

```csharp
public async Task<IdResult> Add(UserCreateMap dto, long operatorId, string operatorName)
{
    _operatorContext.Initialize(operatorId);
    await using var db = await _dbFactory.CreateDbContextAsync();

    // 0. 角色列表去重：t_sys_user_role 有 (user_id, role_id) 复合唯一索引，重复项会在落库时触发唯一冲突
    var roleIds = (dto.role_ids ?? new List<long>()).Distinct().ToList();

    // 1. 安全校验
    await ValidateRoleAssignmentScope(db, roleIds);
    await ValidateDeptScope(db, dto.dept_id);

    // 2. 唯一性检查
    var exists = await db.SysUsers.AnyAsync(u => u.user_name == dto.user_name);
    if (exists)
        throw new WebApiException(HttpStatusCode.BadRequest, "用户名已存在");

    // 3. 密码哈希在事务外算好：哈希只是字符串，重跑直接复用，也不占事务时间
    var passwordHash = _passwordHasher.Hash(dto.password);

    // 4. 用户行与角色关联在同一可重跑的 SERIALIZABLE 事务内写入：任一步失败整体回滚，不残留
    // 「有账号无角色」的半成品（半成品占用用户名，无法通过同名重建自愈）；
    // 事务被并发写入中止（40001 / 40P01）时框架自动重跑——所以实体在委托内构造，重跑时是一个干净的新实体
    var user = await db.Database.ExecuteInSerializableTransactionAsync(async () =>
    {
        var user = new SysUserModel
        {
            user_name = dto.user_name,
            password_hash = passwordHash,
            nick_name = dto.nick_name,
            dept_id = dto.dept_id,
            status = (StatusEnum)dto.status,
            created_by = operatorName,
            // created_time 由 DB 默认值 now() 自动填充
        };
        db.SysUsers.Add(user);

        // TOCTOU 兜底：捕获唯一冲突转译为 WebApiException（code/message 须与第 2 步一致；语义见 SKILL #4）。
        await db.SaveChangesWithUniqueGuardAsync(HttpStatusCode.BadRequest, "用户名已存在");

        // 创建关联记录（同样兜底复合唯一索引 (user_id, role_id) 的冲突，转译为 400 而非裸 DbUpdateException）
        foreach (var roleId in roleIds)
        {
            db.SysUserRoles.Add(new SysUserRoleModel
            {
                user_id = user.id,
                role_id = roleId
            });
        }
        await db.SaveChangesWithUniqueGuardAsync(HttpStatusCode.BadRequest, "角色关联重复");

        return user;
    });

    // 5. 缓存失效（事务提交后）
    await _userCache.RemoveUserDic();
    await _userCache.RemoveUser(user.id);
    if (roleIds.Count > 0)
    {
        await _userCache.RemovePermissionCache(user.id);
        await _userCache.RemoveUserRoleIds(user.id);
    }

    return new IdResult { id = user.id };
}
```

### 更新方法 — Update（含事务）

```csharp
public async Task<IdResult> Update(UserUpdateMap dto, long operatorId, string operatorName)
{
    _operatorContext.Initialize(operatorId);

    // 安全护栏
    if (dto.id == operatorId)
    {
        if (dto.role_ids != null)
            throw new WebApiException(HttpStatusCode.Forbidden, "不能修改自己的角色");
        if (dto.status != (int)StatusEnum.Normal)
            throw new WebApiException(HttpStatusCode.Forbidden, "不能禁用自己");
    }

    await using var db = await _dbFactory.CreateDbContextAsync();

    // 范围校验（事务外）
    await ValidateDeptScope(db, dto.dept_id);

    // 可重跑的 SERIALIZABLE 事务：查询、校验、写入都在委托内（事务被并发写入中止时，框架清空变更跟踪器后重跑整个委托），
    // 结果用返回值带出；缓存失效放在事务提交之后（不可重放的副作用不进委托）
    var result = await db.Database.ExecuteInSerializableTransactionAsync(async () =>
    {
        var user = await db.SysUsers.FirstOrDefaultAsync(u => u.id == dto.id);
        if (user == null)
            throw new WebApiException(HttpStatusCode.NotFound, "用户不存在");

        // 事务内重新校验
        await ValidateRoleAssignmentScope(db, dto.role_ids);

        // 更新字段
        user.nick_name = dto.nick_name ?? string.Empty;
        user.dept_id = dto.dept_id;
        user.status = (StatusEnum)dto.status;
        user.updated_by = operatorName;
        user.updated_time = DateTime.UtcNow;

        // 角色关联：role_ids 为 null（未传）时保留原有关联，不动角色（防误操作）；
        // 非 null（含空列表）时执行全量替换。
        if (dto.role_ids != null)
        {
            // 删除旧的角色关联（全量替换策略）
            var oldRoles = await db.SysUserRoles.Where(ur => ur.user_id == dto.id).ToListAsync();

            // 保留操作者不可见的旧角色（防止跨部门角色被误删）
            var allowedRoleIds = await GetOperatorAllowedRoleIds(db);
            var invisibleOldRoleIds = oldRoles
                .Select(ur => ur.role_id)
                .Where(rid => !allowedRoleIds.Contains(rid))
                .ToList();

            db.SysUserRoles.RemoveRange(oldRoles);

            // 创建新的角色关联（去重：复合唯一索引 (user_id, role_id) 不允许重复行）
            foreach (var roleId in dto.role_ids.Distinct())
                db.SysUserRoles.Add(new SysUserRoleModel { user_id = dto.id, role_id = roleId });

            // 恢复操作者不可见的旧角色
            foreach (var roleId in invisibleOldRoleIds)
                db.SysUserRoles.Add(new SysUserRoleModel { user_id = dto.id, role_id = roleId });
        }

        // 兜底角色关联复合唯一索引 (user_id, role_id) 的冲突：转译为 400，而非裸 DbUpdateException 冒泡成 500
        await db.SaveChangesWithUniqueGuardAsync(HttpStatusCode.BadRequest, "角色关联重复");

        return new IdResult { id = user.id };
    });

    // 缓存失效（事务提交后）
    await _userCache.RemoveUserDic();
        await _userCache.RemoveUser(dto.id);
        if (dto.status != (int)StatusEnum.Normal)
            await UserCacheInvalidation.InvalidateUserAuthAsync(_userCache, _tokenCache, dto.id);
        else
        {
            await _userCache.RemovePermissionCache(dto.id);
            await _userCache.RemoveUserRoleIds(dto.id);
        }

    return result;
}
```

### 核心模式总结

| 模式 | 代码 |
|------|------|
| DbContext 获取 | `await using var db = await _dbFactory.CreateDbContextAsync();` |
| OperatorContext | `_operatorContext.Initialize(operatorId);` |
| 只读查询 | `AsNoTracking()` + `.Select()` 投影 |
| 分页 | `.ToPageListAsync(pageIndex, pageSize)` |
| 错误 | `throw new WebApiException(HttpStatusCode.xxx, "msg");` |
| 缓存失效 | `await _cache.RemoveXxx();` (在 SaveChanges 后) |
| 事务 | `db.Database.ExecuteInSerializableTransactionAsync(async () => { … })`——SERIALIZABLE，40001 / 40P01 自动重跑；委托自包含（实体在委托内构造、结果用返回值带出、不做缓存 / Redis / HTTP），缓存失效放在事务之后 |
| 部门过滤 | `DeptFilterHelper.GetVisibleDeptIds(deptId, includeSubs, childrenFunc)` |
| 汇聚接口 | `Task.WhenAll` 并行取互不依赖的数据源（各任务自建 DbContext）；结果经 `*Cache` 短 TTL 缓存、key 按数据范围隔离 |
| 非关键写入 | 请求内只调用批量写入器的入队方法；落库由 `BackgroundRunner` 定时整批 `CopyToServer`（见 be-job） |

---

## 汇聚接口

首页 / 仪表盘 / 概览类页面的后端写法（SKILL「核心模式」第 6 条）：**一个端点返回页面所需的全部区块**。前端一侧（页面只调一次 `dashboardApi.getInit()`）见 `flow-frontend` 的 `page-loading-examples.md`。

下面用一个示意模块「首页仪表盘」串起四个产物：两个统计数字（部门数据范围内，缓存 1 分钟）+ 最近 5 条通知（当次查询）。业务表 `t_work_order`、枚举 `WorkOrderStatusEnum`、`NoticeItemManagerMap` 均为示意，换成项目实际。

**1. DTO**：`DTOs/Manager/Dashboard/DashboardInitManagerMap.cs`

```csharp
namespace {ProjectName}.Admin.APIService.DTOs.Manager.Dashboard
{
    /// <summary>
    /// 首页汇聚接口出参：仪表盘全部区块，一次返回；字段只放页面要用的
    /// </summary>
    public class DashboardInitManagerMap
    {
        /// <summary>
        /// 工单总数（操作者可见的数据范围内）
        /// </summary>
        public long todo_count { get; set; }

        /// <summary>
        /// 超期工单数（操作者可见的数据范围内）
        /// </summary>
        public long overdue_count { get; set; }

        /// <summary>
        /// 最近通知
        /// </summary>
        public List<NoticeItemManagerMap> recent_notices { get; set; } = new();
    }
}
```

**2. Controller**：`Controllers/Manager/DashboardManagerController.cs`

```csharp
using Microsoft.AspNetCore.Mvc;
using {ProjectName}.Common.Controllers;
using {ProjectName}.Admin.APIService.DTOs.Manager.Dashboard;
using {ProjectName}.Admin.APIService.Services.Dashboard;
using ThirdNet.Vibe.WebAPI;

namespace {ProjectName}.Admin.APIService.Controllers.Manager
{
    /// <summary>
    /// 首页仪表盘：一个汇聚接口返回全部区块
    /// </summary>
    [Route("api/manager/dashboard")]
    public class DashboardManagerController : AdminControllerBase
    {
        private readonly DashboardManagerService _dashboardManagerService;

        public DashboardManagerController(DashboardManagerService dashboardManagerService)
        {
            _dashboardManagerService = dashboardManagerService;
        }

        // ====== GET: 首页汇聚（一次返回仪表盘所需的全部数据） ======
        [ProducesResponseType(typeof(DashboardInitManagerMap), 200)]
        [PermissionAuthorize("biz:dashboard:list")]
        [HttpGet("init")]
        public async Task<IActionResult> GetInit()
        {
            var result = await _dashboardManagerService.GetInitAsync(CurrentUserId);
            return Ok(result);
        }
    }
}
```

权限串 `biz:dashboard:list` 要在 `Data/MenuSync.cs` 的 `BuildDefinitions()` 里登记为页面下的按钮定义（`Buttons(...)`），启动时自动对账入库、再由角色管理分配给角色，否则 `[PermissionAuthorize]` 会拒绝。**不要往 `admin.t_sys_menu` 手插数据**——写法见 `be-auth`「新增权限保护模块的步骤」，对账机制见 framework-guide 手册 [admin-template.md](../../framework-guide/references/admin-template.md)「菜单对账（Data/）」。

**3. Service**：`Services/Dashboard/DashboardManagerService.cs`（Scoped）

```csharp
using Microsoft.EntityFrameworkCore;
using System.Net;
using {ProjectName}.Admin.APIService.DTOs.Manager.Dashboard;
using {ProjectName}.Admin.APIService.DTOs.Manager.Notice;
using {ProjectName}.Admin.Database.DbContext;
using {ProjectName}.Cache.Context;
using {ProjectName}.Cache.Domain;
using {ProjectName}.Common.Enums;
using ThirdNet.Vibe.WebAPI;

namespace {ProjectName}.Admin.APIService.Services.Dashboard
{
    /// <summary>
    /// 首页仪表盘：一个汇聚接口返回全部区块
    /// </summary>
    public class DashboardManagerService
    {
        private readonly IDbContextFactory<AdminDbContext> _dbFactory;
        private readonly DashboardCache _dashboardCache;
        private readonly OperatorContext _operatorContext;

        public DashboardManagerService(IDbContextFactory<AdminDbContext> dbFactory,
            DashboardCache dashboardCache, OperatorContext operatorContext)
        {
            _dbFactory = dbFactory;
            _dashboardCache = dashboardCache;
            _operatorContext = operatorContext;
        }

        /// <summary>
        /// 首页汇聚数据：统计走短 TTL 缓存，最近通知当次查询；两者互不依赖，并行取。
        /// <para>强实时、写后必须立即可见的区块不要缓存，直接查库。</para>
        /// </summary>
        /// <param name="operatorId">当前操作者用户 ID</param>
        /// <returns>仪表盘全部区块</returns>
        public async Task<DashboardInitManagerMap> GetInitAsync(long operatorId)
        {
            _operatorContext.Initialize(operatorId);
            var user = await _operatorContext.GetUserInfo()
                ?? throw new WebApiException(HttpStatusCode.NotFound, "用户不存在");

            // 并行取数：各任务不共用 DbContext（统计走缓存域，通知自建 DbContext）
            var statsTask = _dashboardCache.GetStats(user.dept_id, user.include_sub_depts);
            var noticesTask = QueryRecentNoticesAsync();
            await Task.WhenAll(statsTask, noticesTask);

            return new DashboardInitManagerMap
            {
                todo_count = statsTask.Result.total,
                overdue_count = statsTask.Result.overdue,
                recent_notices = noticesTask.Result
            };
        }

        /// <summary>
        /// 最近 5 条正常状态的通知（只取列表要展示的列）
        /// </summary>
        /// <returns>通知列表</returns>
        private async Task<List<NoticeItemManagerMap>> QueryRecentNoticesAsync()
        {
            await using var db = await _dbFactory.CreateDbContextAsync();
            return await db.Notices.AsNoTracking()
                .Where(n => n.status == StatusEnum.Normal)
                .OrderByDescending(n => n.created_time)
                .Take(5)
                .Select(n => new NoticeItemManagerMap
                {
                    id = n.id,
                    title = n.title,
                    created_time = n.created_time
                })
                .ToListAsync();
        }
    }
}
```

**4. 缓存域**（Cache 工程；只能用 `CacheDbContext` 的原生 SQL 回源）

View：`Tools/{ProjectName}.Cache/View/DashboardStatsView.cs`

```csharp
namespace {ProjectName}.Cache.View
{
    /// <summary>
    /// 首页工单统计（部门数据范围内）；属性名与 SQL 列别名一致
    /// </summary>
    public class DashboardStatsView
    {
        /// <summary>
        /// 工单总数
        /// </summary>
        public long total { get; set; }

        /// <summary>
        /// 超期工单数
        /// </summary>
        public long overdue { get; set; }
    }
}
```

缓存类：`Tools/{ProjectName}.Cache/Domain/DashboardCache.cs`

```csharp
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using StackExchange.Redis.Extensions.Core.Abstractions;
using {ProjectName}.Cache.DbContext;
using {ProjectName}.Cache.View;
using {ProjectName}.Common.Constants;
using {ProjectName}.Common.Enums;

namespace {ProjectName}.Cache.Domain
{
    /// <summary>
    /// 首页仪表盘聚合结果缓存：统计整体一个 key，短 TTL、按部门数据范围隔离
    /// </summary>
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
        /// 部门数据范围内的工单统计，TTL 1 分钟。
        /// <para>key 按「部门 + 是否含子部门」隔离（同 admin.user.bydept 的键形）；GetSingle 返回 null
        /// 也可能是 Redis 熔断回退（不抛异常），按 miss 回源。</para>
        /// </summary>
        /// <param name="deptId">操作者所在部门</param>
        /// <param name="includeSubDepts">是否包含子部门</param>
        /// <returns>统计结果；无数据时各计数为 0</returns>
        public virtual async Task<DashboardStatsView> GetStats(long deptId, bool includeSubDepts)
        {
            var key = $"{AdminCacheKeys.DashboardStatsPrefix}{deptId}.{(includeSubDepts ? 1 : 0)}";
            return await GetSingle(key, () => QueryStats(deptId, includeSubDepts), _ttl1min)
                   ?? await QueryStats(deptId, includeSubDepts);
        }

        #endregion

        #region Remove

        // 统计只靠 TTL 过期，不做事件失效；写后必须立即可见的数字不走缓存，直接查库

        #endregion

        #region Query

        /// <summary>
        /// 工单统计回源：一条原生 SQL 在数据库内算完，含子部门时用递归 CTE 展开部门树
        /// </summary>
        /// <param name="deptId">操作者所在部门</param>
        /// <param name="includeSubDepts">是否包含子部门</param>
        /// <returns>统计结果；无数据时各计数为 0</returns>
        private async Task<DashboardStatsView> QueryStats(long deptId, bool includeSubDepts)
        {
            await using var db = await _dbFactory.CreateDbContextAsync();
            // 表名带 admin. 前缀；{{0}} 是参数占位（内插字符串里 {0} 的转义）；枚举用 {(int)枚举} 内插
            var deptStatus = (int)StatusEnum.Normal;
            var scopeCte = includeSubDepts
                ? $@"WITH RECURSIVE dept_tree AS (
                        SELECT id FROM admin.t_sys_dept WHERE id = {{0}} AND status = {deptStatus}
                        UNION ALL
                        SELECT d.id FROM admin.t_sys_dept d
                        INNER JOIN dept_tree dt ON d.parent_id = dt.id
                        WHERE d.status = {deptStatus}
                   ),
                   scope AS (SELECT id FROM dept_tree)"
                : $@"WITH scope AS (
                        SELECT id FROM admin.t_sys_dept WHERE id = {{0}} AND status = {deptStatus})";
            var sql = $@"{scopeCte}
                    SELECT COUNT(*) AS total,
                           COUNT(*) FILTER (WHERE o.due_time < now()) AS overdue
                    FROM admin.t_work_order o
                    WHERE o.status = {(int)WorkOrderStatusEnum.Normal}
                      AND o.dept_id IN (SELECT id FROM scope)";
            return await db.Database.SqlQueryRaw<DashboardStatsView>(sql, deptId)
                       .FirstOrDefaultAsync() ?? new DashboardStatsView();
        }

        #endregion
    }
}
```

在 `Tools/{ProjectName}.Common/Constants/AdminPermissionConstants.cs` 的 `AdminCacheKeys` 加常量：

```csharp
/// <summary>
/// 首页仪表盘统计缓存前缀（完整 key：<c>admin.dashboard.stats.{deptId}.{includeSubDepts:0|1}</c>）。TTL 30 秒–5 分钟
/// </summary>
public const string DashboardStatsPrefix = "admin.dashboard.stats.";
```

**5. DI**（两处）

```csharp
// Tools/{ProjectName}.Cache/Extensions/CacheServiceExtensions.cs —— AddAdminCacheServices()
services.AddSingleton<DashboardCache>();

// Admin/{ProjectName}.Admin.APIService/Startup.cs —— 「业务服务层」注释块（手册 10 步编号的第 9 步）
services.AddScoped<DashboardManagerService>();
```

**要点回顾**

- 页面只发一个请求；后端把互不依赖的数据源用 `Task.WhenAll` 并行取，耗时约等于最慢的一个。
- 并行的任务各走各的数据通道：缓存域内部自建 `CacheDbContext`，当次查询自建 `AdminDbContext`——**同一个 DbContext 实例不能并行使用**。
- 统计是「读多写少、可接受短暂延迟」的数据：整体缓存、短 TTL 过期、key 带数据范围（与 `admin.user.bydept.{deptId}.{includeSubDepts}` 同一种键形）。
- 统计 SQL 在数据库内算完（递归 CTE + `COUNT(*) FILTER`），应用层只拿到一行结果。
