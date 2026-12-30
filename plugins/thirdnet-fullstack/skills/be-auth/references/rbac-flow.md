# RBAC 权限解析流程

## 完整请求生命周期

带权限校验的 API 请求从登录到授权的完整流程。

### 1. 用户登录

```
客户端 → POST /api/manager/auth/public-login（Web 前端唯一登录路径，请求体带 client_id，可选 scope）
         │  （能保密应用密钥的机对机客户端改走 /login：Basic Auth + HMAC-SM3 签名；
         │    两条路径共用同一认证服务，签发的令牌结构一致）
         │
         ├── 校验顺序：验证码 → scope → 账号密码
         │     ├── 验证码：captcha_enabled 时须带有效的 captcha_id / captcha_code
         │     └── scope：ScopeResolver.ResolveStrict——请求为空得默认 offline_access；
         │           任一项不在 client_id 对应应用配置的 scopes 白名单 → 400 invalid_scope，
         │           不进入密码校验、不计入登录失败次数
         │
         ├── AdminAccountValidator.Validate(account, password) → Task<List<Claim>>
         │     ├── 从 AdminDbContext 查询用户
         │     ├── PBKDF2 验证密码
         │     ├── 检查账户锁定状态
         │     └── 返回 Claims：user_id、user_type=admin、dept_id、admin_roles、name
         │
         ├── 生成 JWT（包含上述 Claims 与 scope；需改密时应用层再追加 pwd_change_required）
         └── 返回 { access_token, refresh_token, must_change_password }
             （登录不预热权限缓存；取权限在 /auth/info，经 UserCache 读穿透回源，见下）
```

### 2. 带 Token 的请求到达 Controller

```
客户端 → GET /api/manager/user/list
         Header: Authorization: Bearer <JWT>
         │
         ├── JWT 中间件验证 Token 有效性
         │     ├── 检查签名（SM2）
         │     ├── 检查过期时间
         │     ├── 检查 Token 失效时间（TokenCache）
         │     └── 解析 Claims（user_id, admin_roles）
         │
         ├── 授权：控制器类上的 ManagerUser 策略（AdminControllerBase）
         │     └── 只认 Bearer 方案认证成功的身份，且 user_type 缺省或为 admin；
         │           不叠 `[ProviderAuthorize]` 时：小程序令牌 → 403，API Key / 应用签名 → 401；叠了见正文「范围授权」
         │
         ├── AdminControllerBase.OnActionExecuting()
         │     └── OperatorContext.Initialize(userId, userType)
         │         └── 设置 _operatorId，后续调用 GetPermissions/GetUserInfo 等懒加载
         │
         └── 进入 Controller Action 方法
```

### 3. PermissionAuthorize 权限校验流程

```
[PermissionAuthorize("sys:user:list")]
         │
         ├── PermissionAuthorizationHandler.HandleAsync()
         │     │
         │     ├── 获取用户的 admin_roles（从 JWT Claims）
         │     │
         │     ├── IPermissionProvider.GetPermissionsAsync(roleKeys)
         │     │     │
         │     │     └── CachePermissionProvider
         │     │           └── RoleCache.GetRolePermissions(roleKeys)
         │     │                 │
         │     │                 ├── Redis 命中 → 直接返回
         │     │                 └── Redis 未命中 → DB 回退查询（按 role_key 查角色权限，不按 user_id）
         │     │                       └── SQL: SELECT r.role_key, rm.permission_string
         │     │                             FROM admin.t_sys_role_menu rm
         │     │                             JOIN admin.t_sys_role r ON r.id = rm.role_id AND r.status = 0
         │     │                             JOIN admin.t_sys_menu m ON m.id = rm.menu_id AND m.status = 0
         │     │                             WHERE r.role_key = ANY(@roleKeys)
                               AND rm.permission_string IS NOT NULL AND rm.permission_string != ''
         │     │                             → 写回 Redis（key: admin.role.perm.{roleKey}）→ 返回
         │     │
         │     └── PermissionMatcher.Matches(userPermissions, requiredPermission)
         │           │
         │           ├── 精确匹配: "sys:user:list" == "sys:user:list" → ✅
         │           ├── 模块通配: "sys:*" 包含 "sys:user:list" → ✅
         │           ├── 实体通配: "sys:user:*" 包含 "sys:user:list" → ✅
         │           ├── 全局通配: "*" 匹配一切 → ✅
         │           └── 无匹配 → ❌ → HTTP 403 Forbidden
         │
         └── 权限校验通过 → 继续执行 Controller Action
```

## CachePermissionProvider 代码追踪

```csharp
// 1. 框架调用 IPermissionProvider
public interface IPermissionProvider
{
    Task<List<string>> GetPermissionsAsync(string[] roleKeys);
}

// 2. Admin 实现类
public class CachePermissionProvider(RoleCache roleCache) : IPermissionProvider
{
    public async Task<List<string>> GetPermissionsAsync(string[] roleKeys)
    {
        return await roleCache.GetRolePermissions(roleKeys);
    }
}

// 3. RoleCache 内部（QueryRolePermissionsBatch）
// Redis key: admin.role.perm.{roleKey}
// SQL fallback:
//   SELECT r.role_key, rm.permission_string
//   FROM admin.t_sys_role_menu rm
//   INNER JOIN admin.t_sys_role r ON r.id = rm.role_id AND r.status = 0
//   INNER JOIN admin.t_sys_menu m ON m.id = rm.menu_id AND m.status = 0
//   WHERE r.role_key = ANY(@roleKeys)
//     AND rm.permission_string IS NOT NULL AND rm.permission_string != ''
//   （0 = StatusEnum.Normal；按角色 key 批量查，不按 user_id 查询）
```

## PermissionMatcher 通配符匹配

```csharp
// PermissionMatcher.Matches(List<string> userPermissions, string requiredPermission)
// 匹配规则（简化版）：
// 1. 全局通配: "*" → 匹配一切
// 2. 模块通配: "sys:*" → 匹配 "sys:" 开头的所有权限
// 3. 实体通配: "sys:user:*" → 匹配 "sys:user:" 开头的所有权限
// 4. 精确匹配: "sys:user:list" → 只匹配 "sys:user:list"

// 匹配示例：
//   用户权限 ["*"]                    → 匹配任何请求
//   用户权限 ["sys:*"]                → 匹配 sys 模块的所有操作
//   用户权限 ["sys:user:*"]           → 匹配 sys:user 的所有操作
//   用户权限 ["sys:user:list"]        → 只匹配 sys:user:list
//   用户权限 ["sys:user:list","sys:user:add"] → 匹配这两个操作
```

## 新增权限保护模块的完整步骤

新增权限保护模块的 5 步流程（定义权限字符串 → Controller 标注 `[PermissionAuthorize]` → 在 `MenuSync.BuildDefinitions()` 里定义菜单树 → 分配权限给角色 → Service 层用 `OperatorContext`）见本技能正文「新增权限保护模块的步骤」（含代码示例）。菜单是代码定义、启动自动对账入库，**不要往 `admin.t_sys_menu` 手插 SQL**。另外 `PermissionCatalog` 会在启动时自动扫描所有 `[PermissionAuthorize]` 写入权限目录表（只读的「权限查看」页），无需手动注册权限字符串；它不管菜单，菜单仍要走第 3 步的代码定义。

## 预置角色走种子

种子（`SeedData` / 业务种子）里建预置角色、挂菜单、绑账号，用模板的公共辅助 `Data/BusinessSeedHelper.cs`（Admin 模板 ≥ 0.0.86 起随包下发）：`GetRootDeptIdAsync`（种子期直查根部门，不走部门树缓存）、`EnsureRoleAsync`（幂等建角色并挂真实部门，存量 `dept_id = 0` 的挂回根部门）、`EnsureRoleMenusAsync`（幂等挂菜单）、`TryInvalidateRoleAuthCachesAsync`（关联写完后的收尾失效，失败只记 Warning）。它挡住的三条都是真实项目里排查很久的坑：

1. **角色挂真实 `dept_id`**（如根部门，模板 `SeedData` 的 `admin` 角色即是）。`role/list` 只返回「自己拥有的角色 ∪ 可见部门下的角色」（`SysRoleService.GetList`），`dept_id = 0` 的角色谁也看不见。
2. **写完角色-菜单 / 账号-角色关联后，收尾失效缓存**：角色菜单缓存、角色权限缓存、「角色下的用户」缓存，再是持角色用户的权限缓存——链路同 `SysRoleService.AssignMenus` / `SysUserService.AssignRoles`。关联落库前只要有过一次登录或授权解析，空权限列表就被缓存到 TTL，账号持续 403，而库里数据全是对的。令牌失效是可选项，启动期不要开（每次重启都会把持有该角色的用户全部踢下线）。
3. **排障查 Redis 时按带前缀的键名找**：物理键带部署前缀 `RedisExtension:KeyPrefix`，只按业务键名去 `SCAN` 会找不到。
4. **预置角色的 `role_key` 避开内置 `admin` 的子串**（`meeting_admin`、`admin_ops` 这类都不行）：`role/list` 按 `role_key` 做 `Contains` 模糊匹配，按 `admin` 检索时分不清内置角色与业务角色（底座用例 2026-12-30 起已按全等匹配，不再因此变红）。用业务名做键（`repair_worker`、`meeting_viewer`）。

**取菜单要两段查询取并集**。菜单行的数据形态：目录 / 页面行的 `permission` 是空串、键在 `permission_prefix`；按钮行的 `permission_prefix` 是空串、键在 `permission`。只按 `permission.StartsWith(...)` 过滤只取得到按钮——角色挂不上页面，登录后左侧栏看不到菜单；反过来只按 `permission_prefix` 过滤，一条按钮权限都挂不上。Admin 模板 ≥ 0.0.87 的 `BusinessSeedHelper.GetModuleMenuIdsAsync` 已按两列并查（前缀比对带 `:` 边界），直接用它：

```csharp
// 模块自带目录时写目录的 permission_prefix（如 "repair"）；页面挂在已有目录下时写页面的（如 "sys:notice"）
var menuIds = await BusinessSeedHelper.GetModuleMenuIdsAsync(db, "repair");
await BusinessSeedHelper.EnsureRoleMenusAsync(db, role.id, menuIds);
```

挂载点：业务种子在全部 `Initialize*Async` 之后、`RunAsync` 之前调用（此时菜单已对账入库，可按上面的查询取菜单）；种子自己保持幂等（存在即跳过），缓存失效每次启动都做一次（只删几个键，下次登录即重建）。
