---
name: net-api-developer
description: >
  ThirdNet API 接口开发规范：Controller/Service/DTO 按端分层（Manager/App/Cockpit/Third/Shared）、
  AdminControllerBase（自动 OperatorContext）、OperLog 操作日志。当用户提到"controller"、
  "AdminControllerBase"、"service"、"DTO"、"OperLog"、"接口开发"、"写接口"、"CRUD"、"HttpGet"、
  "HttpPost"、"App 端"、"AppUserPolicy"时，必须使用此技能。
  只管后端 C# 的 Controller / Service / DTO；前端 `api/`、`mock/` 的 TypeScript 契约层（IXxxApi / Real / Mock / 工厂）归 `api-typescript-spec`。
  仅适用于 ThirdNet 模板生成的项目（Admin 解决方案根有 .template-version.json）或使用 ThirdNet.Vibe 框架的后端。
license: MIT
metadata:
  version: "1.6.4"
  author: thirdnet
---

# ThirdNet API 接口开发

## Controller 规范

### AdminControllerBase

所有管理端 Controller **必须继承 AdminControllerBase**（而非 ControllerBase）：

```csharp
[Route("api/manager/notice")]
public class NoticeManagerController : AdminControllerBase
{
    private readonly NoticeManagerService _noticeManagerService;

    public NoticeManagerController(NoticeManagerService noticeManagerService)
    {
        _noticeManagerService = noticeManagerService;
    }
}
```

AdminControllerBase 提供：
- `CurrentUserId` — 当前登录用户 ID（从 JWT 提取）
- `CurrentUserName` — 当前登录用户名
- `CurrentDeptId` — 当前用户部门 ID
- 自动初始化 `IOperatorContext`（在 OnActionExecuting 中调用）
- 内置 `[ApiController]` 和 `[Authorize]`

> **例外**：当 Controller 包含不经过 JWT 认证的端点（如登录、刷新 Token 使用 Basic Auth）时，应直接继承 `ControllerBase`，而非 `AdminControllerBase`。原因是 `AdminControllerBase.OnActionExecuting` 会从 JWT Claims 提取 `user_id` 来初始化 `OperatorContext`，在 Basic Auth 请求中会导致 401 错误。典型示例：`AuthManagerController`。

### 端类型分层组织（Manager / App / Cockpit / Third / Shared）

一个业务模块通常会同时面向多个调用端：管理端（Manager）、用户端（App）、驾驶舱（Cockpit，按需）、第三方（Third）。不同端的**权限范围、返回字段、入参校验都不一样**——管理端的 `AppUserItemManagerMap` 字段最全（含登录名、状态、标签），而用户端（App）的 `ProfileItemAppMap` 只暴露昵称、头像等公开字段，驾驶舱（Cockpit）则只聚合大屏所需的统计/指标字段。如果 Controller / Service / DTO 混在同一目录、共用类名，同一模块的多端代码会纠缠在一起，难以隔离、难以定位、容易越权泄露字段。

因此**随端点变化的代码**里，Controller 与 DTO(Map) 统一按端类型分目录、类名带端段；**真正跨端共用**的逻辑放 `Shared/`、类名不带端后缀。Service 是例外：出入参（DTO）已经按端隔离，Service 本身按**业务域**归档——同一业务域的管理端 / 用户端 Service 并排，不按端分目录（模板里没有 `Services/Manager` 这样的端目录）。命名、文件夹、URL 路由三者一一对齐，看任意一处即能定位另两处。

> 以下结构以 **Admin 模板的实际落点**为例（根 `{ProjectName}.Admin.APIService/`）；Service 微服务项目（根 `{ServiceName}.API/`）的 Controllers / DTOs 端分层规则相同，Service 同样按业务域归档。详见 backend-workflow。

```
{ProjectName}.Admin.APIService/   （Service 微服务项目同理，根为 {ServiceName}.API/）
├── Controllers/
│   ├── Manager/              # 管理端（管理后台）：UserManagerController.cs
│   ├── App/                  # 用户端（C 端 / 移动端用户：小程序、H5）：AppAnnouncementController.cs
│   ├── Cockpit/              # 驾驶舱（按需新建：数据可视化 / 大屏）：ParkCockpitController.cs
│   ├── Third/                # 第三方端（按需新建：开放 API）：CallbackThirdController.cs
│   └── Shared/               # 跨端共用 Controller（少见，按需新建，如多端复用的健康检查）
├── Services/                 # 按业务域归档（不按端分目录，没有 Services/Manager 这类端目录）
│   ├── XxxService.cs         # 系统模块存量：扁平（SysUserService.cs、SysRoleService.cs …）
│   └── {Domain}/             # 业务域子目录（模板现有 AppAuth/、AppPortal/、AppTrack/）
│       ├── XxxManagerService.cs   # 管理端用（AppAnnouncementManagerService.cs）
│       └── AppXxxService.cs       # 用户端用（AppAnnouncementService.cs）
└── DTOs/                     # 端类型优先（Manager / App），再按业务模块；存量 Map 按来源分目录
    ├── Manager/{Module}/     # 管理端（模板现有 AppAuth/、AppPortal/、AppTrack/）：AppAnnouncementRowManagerMap.cs
    ├── App/{Module}/         # 用户端（模板现有 Auth/、Portal/、Track/、User/）：AnnouncementItemAppMap.cs
    ├── Auth/                 # 存量：登录 / 验证码 / 令牌（LoginMap.cs、TokenMap.cs）
    ├── Framework/            # 存量：API 管理域（VisitLogQueryMap.cs、WhitelistItemMap.cs）
    ├── System/               # 存量：系统模块 Map（UserItemMap.cs、DeptCreateMap.cs），文件名不带端段
    ├── ApiKey*Map.cs、ApiService*Map.cs   # 存量：API Key / API 服务的 Map 留在 DTOs 根（与 Framework/ 同属 API 管理域，分放两处）
    ├── Cockpit/System/       # 驾驶舱出入参（按需新建）：ParkItemCockpitMap.cs
    ├── Third/System/         # 第三方出入参（按需新建）：UserItemThirdMap.cs
    └── Shared/               # 跨端通用 Map，类名无端后缀——模板当前没有此目录，出现共用需求时按需新建
```

> **端无关的层不参与此划分**：Models / EntityConfigurations / Cache 域 / Jobs / Auth 基础设施等是数据层或全局设施，不随端点变化，保持原有目录（如 `Models/`、`...Cache/Domain/`）。只有 Controller / DTO 两层按端分；Service 按业务域归档。

#### 类名后缀规则

| 层 | 端特定（带后缀，放对应端目录） | 跨端共用（无后缀，放 Shared/） |
|----|------------------------------|------------------------------|
| Controller | Manager：`{Module}ManagerController`（`UserManagerController`、`AppAnnouncementManagerController`）；App：`App{Module}Controller`（`AppAnnouncementController`、`AppUserController`）；其他端把端段放在与目录、路由一致的位置 | `{Module}Controller`（少见） |
| Service | 不按端分目录；类名带端段：管理端 `XxxManagerService`、用户端 `AppXxxService`，按业务域归档到 `Services/{Domain}/`（系统模块存量扁平 `Services/XxxService.cs`，如 `SysUserService`） | `{Module}SharedService` 或 `{Module}Service`（少见；与各端 Service 同域并排） |
| DTO(Map) | `{Entity}{Action}{Endpoint}Map`：`AppUserItemManagerMap` / `AnnouncementItemAppMap` / `ParkItemCockpitMap` | `{Entity}{Action}Map`（如 `UserItemMap`） |

`{Endpoint}` 取自**官方命名端**：`Manager`（管理端）/ `App`（用户端）/ `Cockpit`（驾驶舱，按需）/ `Third`（第三方），与 URL 路由前缀、目录名、命名空间完全一致。其中 Manager/App/Third 是常见默认端，Cockpit 同为官方命名端但**按需创建**（项目有数据可视化/大屏需求时才建 `Controllers/Cockpit/`）。**该集合非封闭枚举——项目可按实际新增其他端**（如 `OpenAPI` 开放接口、`Iot` 设备端）：新增端沿用同一套目录/类名后缀/命名空间/路由规则即可——建对应子目录、URL 前缀、DTO 端段。后端新增端时，前端按需新建对应工程（如 `frontend/cockpit/`，URL 用 `/api/cockpit/...`），工程内契约层照 web / 小程序的既有布局择一（见下「前后端对照」）。

#### 命名 ↔ 文件夹 ↔ 路由 统一对照

以模板里两端都有的「公告」模块为例（管理端维护、用户端只读），端类型在三个维度上一一对齐——只需知道其中一处，即可推出另两处：

| 端 | URL 路由前缀 | Controller | Service（按业务域归档） | 列表 DTO |
|----|------------|-----------|---------|---------|
| Manager（管理端） | `api/manager/appannouncement/...` | `Controllers/Manager/AppAnnouncementManagerController.cs` | `Services/AppPortal/AppAnnouncementManagerService.cs` | `DTOs/Manager/AppPortal/AppAnnouncementRowManagerMap.cs` |
| App（用户端） | `api/app/announcement/...` | `Controllers/App/AppAnnouncementController.cs` | `Services/AppPortal/AppAnnouncementService.cs` | `DTOs/App/Portal/AnnouncementItemAppMap.cs` |
| Cockpit / Third（按需） | `api/cockpit/...`、`api/third/...` | 按需新建 `Controllers/Cockpit/`、`Controllers/Third/` | 归入对应业务域，类名带端段 | 按需新建 `DTOs/Cockpit/`、`DTOs/Third/` |
| 共用 | — | `Controllers/Shared/`（如有） | 同域并排的 `{Module}SharedService`（少见） | `DTOs/Shared/`（如有） |

系统模块的存量落点（用户、角色、菜单等）：Controller 在 `Controllers/Manager/XxxManagerController.cs`，Service 扁平在 `Services/XxxService.cs`（如 `SysUserService.cs`），DTO 在 `DTOs/System/`（文件名不带端段，如 `UserItemMap.cs`）。

命名空间随之分层：`{ProjectName}.Admin.APIService.Controllers.Manager` / `.Controllers.App`、`...Services.AppPortal`（Service 跟随业务域目录）、`...DTOs.Manager.AppPortal`、`...DTOs.App.Portal` 等。

#### 前后端对照（与 api-typescript-spec 对齐）

后端是**单代码库服务所有端**，Controller/DTO 按端分目录（按官方命名端 Manager/App/Cockpit/Third 分桶 + 共用 Shared）隔离字段与权限，Service 按业务域归档。前端则**按工程分端**——`frontend/web/`（管理后台）独立于 `frontend/minigram/`（用户端小程序），每个工程的契约层照自己的既有布局落点：web 在 `manager/` 子目录、文件名 `{module}.ts`；小程序扁平、文件名 `{entity}Api.ts`。因此前后端的对照关系是「**工程 ↔ 端**」，而非逐层目录镜像：管理后台工程 ↔ 后端 Manager 端，用户端小程序工程 ↔ 后端 App 端。

| 层 | 后端（本文档） | 前端 api-typescript-spec（web `frontend/web/` ｜ 小程序 `frontend/minigram/`） |
|----|--------------|--------------------------|
| Controller / 契约 | `Controllers/Manager/UserManagerController.cs` ｜ `Controllers/App/AppAnnouncementController.cs` | web：`api/interfaces/user.ts`（`IUserApi`）｜ 小程序：`api/interfaces/announcementApi.ts`（`IAnnouncementApi`） |
| Service / Real+工厂 | `Services/SysUserService.cs` ｜ `Services/AppPortal/AppAnnouncementService.cs` | web：`api/modules/manager/user.ts`（`RealUserApi` + `createUserApi`）｜ 小程序：`api/modules/announcementApi.ts` |
| Mock 实现 / Mock 数据 | — | web：`mock/api/manager/user.ts`、`mock/data/manager/user.ts` ｜ 小程序：`mock/api/announcementApi.ts`、`mock/data/announcement.ts` |
| DTO / types | `DTOs/.../*Map.cs` ｜ `DTOs/App/Portal/AnnouncementItemAppMap.cs` | web：`api/types/user.ts` ｜ 小程序：`api/types/announcement.ts` |
| 跨端共用 | `DTOs/Shared/`（如有） | （前端单端工程内无跨端去重；多端工程例外时可按端分子目录） |

后端按需启用官方命名端 `Cockpit`（驾驶舱）时，前端按需新建对应工程（`frontend/cockpit/`），URL 用 `/api/cockpit/...`，契约层布局照 web 或小程序的既有约定择一。命名对照：后端 Controller（`{Module}ManagerController` / `App{Module}Controller`）↔ 前端 `I{Entity}Api`、后端 `{Entity}{Action}{Endpoint}Map` ↔ 前端 TS interface。

#### 拆分原则：何时放 Shared/，何时各端一份

- **各端字段/权限不同** → 各端独立的 Service + DTO（如用户管理：Manager 端可改角色/状态，App 端只能改自己昵称）。这是**常态**，默认按端拆。
- **多端调用的同一段纯业务逻辑**（如发短信、算价格、生成订单号） → 抽到 `Shared/` 的共用 Service，各端 Service 注入并复用；不要为复用就把端特定的字段混进去。
- **DTO 共用判断**：若某 Map 被两个以上端原样使用、字段完全一致 → 放 `Shared/`；只要任一端字段不同，就拆成带端后缀的两份。宁可各端一份清晰，不要一份 Map 靠端类型 if 分支填字段。

### HTTP 方法限制

| 方法 | 用途 | 示例路由 |
|------|------|---------|
| **GET** | 查询、获取资源 | `GET /api/manager/notice/list` |
| **POST** | 创建、更新、删除 | `POST /api/manager/notice/create` |
| DELETE/PUT/PATCH | **禁止** | 网关会屏蔽这些方法 |

### 路由模式

```
格式：api/{端标识}/{模块名}/{操作}
端标识：官方命名端 manager / app / cockpit / third（cockpit 按需）；其他端按项目扩展（如 openapi / iot），与目录/类名端段一致
禁止在路由中包含版本号（v1、v2）
```

## 端点模板

以下为**管理端（Manager）** Controller 模板（路由 `api/manager/xxx/...`，类 `XxxManagerController`，注入 `XxxManagerService`）。Cockpit / Third 等按需端把 `Manager` 段换成对应端、路由前缀同步即可；**App 端不是换端段**——它是另一套约定，见下文「App 端（用户端）端点模板」。

```csharp
// ====== 列表查询 ======
[ProducesResponseType(typeof(PageListInfo<List<XxxItemManagerMap>>), 200)]
[PermissionAuthorize("module:xxx:list")]
[HttpGet("list")]
public async Task<IActionResult> GetList([FromQuery] XxxQueryManagerMap query)
{
    var result = await _xxxManagerService.GetList(query, CurrentUserId);
    return Ok(result);
}

// ====== 详情查询 ======
[ProducesResponseType(typeof(XxxDetailManagerMap), 200)]
[PermissionAuthorize("module:xxx:query")]
[HttpGet("{id}")]
public async Task<IActionResult> GetById(long id)
{
    var result = await _xxxManagerService.GetById(id, CurrentUserId);
    return Ok(result);
}

// ====== 新增 ======
[ProducesResponseType(200)]
[PermissionAuthorize("module:xxx:add")]
[OperLog(Title = "Xxx管理", BusinessType = BusinessTypeEnum.Create)]
[HttpPost("create")]
public async Task<IActionResult> Add([FromBody] XxxCreateManagerMap dto)
{
    await _xxxManagerService.Add(dto, CurrentUserId, CurrentUserName);
    return Ok();
}

// ====== 更新 ======
[ProducesResponseType(typeof(IdResult), 200)]
[PermissionAuthorize("module:xxx:edit")]
[OperLog(Title = "Xxx管理", BusinessType = BusinessTypeEnum.Update)]
[HttpPost("update")]
public async Task<IActionResult> Update([FromBody] XxxUpdateManagerMap dto)
{
    var result = await _xxxManagerService.Update(dto, CurrentUserId, CurrentUserName);
    return Ok(result);
}

// ====== 删除单个 ======
[ProducesResponseType(200)]
[PermissionAuthorize("module:xxx:remove")]
[OperLog(Title = "Xxx管理", BusinessType = BusinessTypeEnum.Delete)]
[HttpPost("delete/{id}")]
public async Task<IActionResult> Delete(long id)
{
    await _xxxManagerService.Delete(id, CurrentUserId);
    return Ok();
}

// ====== 批量删除 ======
[ProducesResponseType(200)]
[PermissionAuthorize("module:xxx:remove")]
[OperLog(Title = "Xxx管理", BusinessType = BusinessTypeEnum.Delete)]
[HttpPost("delete-batch")]
public async Task<IActionResult> DeleteBatch([FromBody] List<long> ids)
{
    await _xxxManagerService.DeleteBatch(ids, CurrentUserId);
    return Ok();
}
```

### App 端（用户端）端点模板

App 端（`/api/app/*`，小程序 / H5 用户）**不是把 Manager 模板换个端段**，而是另一套约定：小程序用户不是管理员，没有角色 / 权限码，也不能使用管理员域的 `OperatorContext`（角色 / 部门 / 权限缓存——miniapp 用户 id 与管理员 id 空间重叠时会查错域）。

| 约定 | App 端 | 与 Manager 端的区别 |
|------|------|------|
| 基类 | 直接继承 `ControllerBase` | 不继承 `AdminControllerBase`（它的 `OnActionExecuting` 会按管理员 Claims 初始化 `OperatorContext`） |
| 类级标注 | `[ApiController]` + `[Route("api/app/{module}")]` + `[Authorize(Policy = AppAuthSchemes.AppUserPolicy)]` + `[AppAuthGate]` + `[AppUserActive]` | 认证靠 `AppUserPolicy`（令牌 `user_type=miniapp`）；`[AppAuthGate]` 落实模块总开关（关闭时 503 `app_auth_disabled`）；`[AppUserActive]` 记录用户活跃 |
| 登录前的端点 | `auth/login`、`auth/refresh`、`auth/methods`、`config/info` 标 `[Authorize(AuthenticationSchemes = AppAuthSchemes.AppBasic)]`；`auth/captcha` 标 `[AllowAnonymous]` | 这类控制器类上只挂 `[AppAuthGate]`，不挂类级 `[Authorize]` |
| HTTP 方法 | 业务端点**仅 POST**，入参走 `[FromBody]`——列表与详情也是 | Manager 端查询用 GET + `[FromQuery]` / 路由参数 |
| 授权 | **不用 `[PermissionAuthorize]`**；当前用户取自 Claims（`User.FindFirst(UserClaimTypes.UserId)`），端点只处理该用户自己的数据 | Manager 端逐端点标权限字符串 |
| DTO | `{Entity}{Action}AppMap`，放 `DTOs/App/{Module}/` | Manager 端 `{Entity}{Action}ManagerMap` 放 `DTOs/Manager/{Module}/` |
| Service | `Services/{Domain}/AppXxxService.cs`（Scoped） | 同域的管理端 Service 为 `XxxManagerService.cs` |

模板参考实现 `Controllers/App/AppAnnouncementController.cs`（节选）：

```csharp
[ApiController]
[Route("api/app/announcement")]
[Authorize(Policy = AppAuthSchemes.AppUserPolicy)]
[AppAuthGate]
[AppUserActive]
public class AppAnnouncementController : ControllerBase
{
    private readonly AppAnnouncementService _appAnnouncementService;

    public AppAnnouncementController(AppAnnouncementService appAnnouncementService)
    {
        _appAnnouncementService = appAnnouncementService;
    }

    /// <summary>
    /// 公告分页列表
    /// </summary>
    [ProducesResponseType(typeof(PageListInfo<List<AnnouncementItemAppMap>>), 200)]
    [HttpPost("list")]
    public async Task<IActionResult> GetList([FromBody] AnnouncementQueryAppMap query)
    {
        var result = await _appAnnouncementService.GetListAsync(query);
        return Ok(result);
    }
}
```

新增 App 端点前先读 net-auth 的「App 用户认证体系」（AppBasic / AppUserPolicy / 两套用户域隔离 / 模块开关）。

### 权限 + 操作日志组合

**管理端**：所有变更端点（create/update/delete）必须同时标注 `[PermissionAuthorize]` + `[OperLog]`；仅需登录的自服务端点（如 profile）不挂 `[PermissionAuthorize]`，但 `[OperLog]` 同样不能省（见 controller-service-examples）。仅查询端点只需 `[PermissionAuthorize]`。

**敏感响应**：签发令牌、密钥或返回敏感信息（明文 api_key、完整手机号等）的端点，`[OperLog]` 必须标 `RecordResponse = false`——载荷不落日志表，审计只保留「谁在何时做了什么」（模板先例：`auth/login`、`auth/public-login`、`api-key/create`）；返回敏感信息的查询端点（如查看完整手机号）要挂 `[OperLog]` 记录查看行为。需要失败审计的登录类端点再加 `RecordFailure = true`。

**App 端**：不用 `[PermissionAuthorize]`（见上「App 端（用户端）端点模板」），访问控制靠类级 `[Authorize(Policy = AppAuthSchemes.AppUserPolicy)]` 与 Service 内的数据归属校验；写操作按审计需要挂 `[OperLog]`，敏感响应规则同上。

## 返回类型规范

### 禁止匿名对象返回

所有 API 返回值必须使用**类型化的 Map DTO**，禁止返回匿名对象（`new { ... }`）。

**原因**：匿名对象缺少类型定义，前端无法生成 TypeScript 类型，Swagger 无法生成准确文档。

### 禁止直接返回 EF Core 实体

Controller 层**禁止直接返回 EF Core 实体**。Entity → DTO 转换必须在 Service 层完成。

**原因**：实体含敏感字段（password_hash）、导航属性（循环引用）、字段命名与 API 契约不匹配。

| 返回方式 | 是否允许 |
|---------|---------|
| `return Ok(typedMap)` | ✅ |
| `return Ok(entity)` | ❌ 禁止 |
| `return Ok(new { ... })` | ❌ 禁止 |
| `return Ok()` | ✅ 无返回内容 |

### 映射策略

- 所有映射均手写：Service 层使用 `new XxxMap { ... }` 构造 DTO
- 复杂映射：将映射逻辑封装为私有方法或扩展方法，保持手写风格
- 分页结果：使用 `PageListInfo<List<T>>`（经 `ToPageListAsync` 得到）
- **禁止引入 AutoMapper、Mapster 等映射框架**

### ProducesResponseType 声明

每个端点方法必须添加 `[ProducesResponseType]`，有返回值时指定 `typeof`，无返回值时不带 `typeof`。

## DTO 规范

### 命名约定

所有 DTO **必须以 `Map` 结尾**，**禁止使用 Request/Response/Dto 后缀**。端特定的 DTO 在 `{Action}` 与 `Map` 之间插入端段 `{Endpoint}`（官方命名端 `Manager`/`App`/`Cockpit`/`Third`，Cockpit 按需），与所在目录、命名空间一致；只有放在 `DTOs/Shared/` 的跨端共用 DTO 不带端段：

| 类型 | 命名格式（端特定） | 示例（Manager 端） | 共用（Shared/） |
|-----|------------------|-------------------|----------------|
| 创建请求 | `{Entity}Create{Endpoint}Map` | `NoticeCreateManagerMap` | `NoticeCreateMap` |
| 更新请求 | `{Entity}Update{Endpoint}Map` | `NoticeUpdateManagerMap` | `NoticeUpdateMap` |
| 查询请求 | `{Entity}Query{Endpoint}Map` | `NoticeQueryManagerMap` | `NoticeQueryMap` |
| 列表项响应 | `{Entity}Item{Endpoint}Map` | `NoticeItemManagerMap` | `NoticeItemMap` |
| 详情响应 | `{Entity}Detail{Endpoint}Map` | `NoticeDetailManagerMap` | `NoticeDetailMap` |
| 通用响应 | `{Entity}{Endpoint}Map` | `UserManagerMap`、`TokenManagerMap` | `UserMap`、`TokenMap` |

> **注**：少量简单场景的响应 DTO 也使用 `Item` 或 `Detail` 后缀（如 `CacheKeyItem`、`OnlineUserItem`），但同样禁止 `Request/Response/Dto` 后缀。这些全局工具型 DTO（无明确端归属）不带端段，随所属模块放存量目录（模板里在 `DTOs/System/`，如 `CacheKeyItem.cs`）；新写的跨端共用 DTO 才放 `DTOs/Shared/`（按需新建）。

所有字段使用 snake_case，与前端 JSON 格式一致。每个 Map DTO 类独立一个 .cs 文件。文件按「端类型优先、模块次之」存放：`DTOs/Manager/{Module}/NoticeItemManagerMap.cs`。

### QueryMap

```csharp
public class XxxQueryMap : PageQueryDto
{
    public string? field_name { get; set; }
    public int? status { get; set; }
}
```

`PageQueryDto` 基类提供 `page_index`（默认 1）和 `page_size`（默认 20，范围 1-1000）。

### CreateMap / UpdateMap

验证使用 DataAnnotations：`[Required]`、`[StringLength]`、`[Range]`、`[OptionalEmail]`、`[OptionalPhone]`。

## 错误处理

使用 `WebApiException`，不使用 NotFound/BadRequest：

```csharp
throw new WebApiException(HttpStatusCode.NotFound, "记录不存在");
throw new WebApiException(HttpStatusCode.BadRequest, "参数无效");
throw new WebApiException(HttpStatusCode.Forbidden, "无权操作");
```

## Service 层规范

### Service 模板

Service 按业务域归档、类名带端段：管理端 `Services/{Domain}/XxxManagerService.cs`，用户端 `Services/{Domain}/AppXxxService.cs`——同一业务域两端的 Service 并排（模板 `Services/AppPortal/` 下是 `AppAnnouncementManagerService.cs` 与 `AppAnnouncementService.cs`；其余业务域为 `AppAuth/`、`AppTrack/`）。系统模块存量是扁平的 `Services/XxxService.cs`（如 `SysUserService.cs`、`SysRoleService.cs`）。**模板里没有 `Services/Manager`、`Services/App` 这类按端分的目录**；跨端共用逻辑抽成同域的 `{Module}SharedService`，由各端 Service 注入复用。

```csharp
// 文件：Services/{Domain}/XxxManagerService.cs   命名空间：...Services.{Domain}（跟随业务域目录）
public class XxxManagerService
{
    private readonly IDbContextFactory<AdminDbContext> _dbFactory;
    private readonly XxxCache _xxxCache;
    private readonly OperatorContext _operatorContext;

    public XxxManagerService(
        IDbContextFactory<AdminDbContext> dbFactory,
        XxxCache xxxCache,
        OperatorContext operatorContext)
    {
        _dbFactory = dbFactory;
        _xxxCache = xxxCache;
        _operatorContext = operatorContext;
    }
}
```

### 核心模式

**1. 获取 DbContext**：每次方法调用 `await _dbFactory.CreateDbContextAsync()`。→ DbContext 必须用 `IDbContextFactory<T>` 获取，详见 net-efcore-developer。

**2. 初始化 OperatorContext**：`_operatorContext.Initialize(operatorId)`（幂等）。需要权限校验的增删改方法必须调用。

**3. 查询模式**：`AsNoTracking()` + 条件筛选 + 部门数据过滤 + `Select` 投影 + `ToPageListAsync` 分页（`ThirdNet.Vibe.WebAPI.ThirdNetWebApiExtensions` 扩展，框架提供，勿自写分页）。先投影再分页；存在性判断用 `AnyAsync`，不用 `FirstOrDefaultAsync` / `CountAsync`；列表的补充字段按当页 id 批量取。绝不返回实体。统计 / 聚合 / 复杂多表查询下推为原生 SQL（`SqlQueryRaw`），禁止拉明细后在内存聚合——选型见 net-efcore-developer「统计与复杂查询」。

**4. 变更模式**：验证（`AnyAsync` 预检唯一性）→ 创建实体 → 保存 → 缓存失效。**写入唯一键字段的保存必须用模板扩展 `SaveChangesWithUniqueGuardAsync(db, code, message)`，而非裸 `SaveChangesAsync`**——它捕获唯一约束冲突并转译为与预检一致的 `WebApiException`，兜底 `AnyAsync` 与落库之间的 TOCTOU 竞态（否则裸 `DbUpdateException` 冒泡成 500）。`code`/`message` 与预检命中时保持一致。完整示例见 [controller-service-examples](references/controller-service-examples.md) 的 Add 方法，方法语义见 net-efcore-developer「保存变更 / 唯一冲突兜底」。日志、埋点、审计等非关键数据的写入不走这里的同步保存：请求内只向后台批量写入器入队，由它定时整批落库（见 net-background-job「非关键写入：异步批量落库」）。

**5. 事务（安全关键操作）**：使用 `Serializable` 隔离级别。

**6. 汇聚接口（首页 / 仪表盘 / 概览）**：Manager 端 `GET /api/manager/{module}/init`（或 `overview`）+ `[PermissionAuthorize]`，返回一个 `{Module}{Action}ManagerMap`。Service 内互不依赖的数据用 `Task.WhenAll` 并行取，各任务自建 DbContext（**同一 DbContext 实例不得并行使用**）；能走缓存的先走缓存；返回结果按 net-cache-use「缓存决策」做短 TTL 缓存，key 按数据范围隔离。完整示例见 [controller-service-examples](references/controller-service-examples.md)「汇聚接口」。

### 部门数据过滤

```csharp
var visibleDeptIds = await DeptFilterHelper.GetVisibleDeptIds(
    user.dept_id, user.include_sub_depts,
    id => _deptCache.GetDeptChildren(id));
queryable = queryable.Where(x => visibleDeptIds.Contains(x.dept_id));
```

### 缓存失效

变更操作完成后，删除所有相关缓存键：单条 + 字典 + 关联缓存。

→ 涉及用户/角色权限变更时，统一调用 `UserCacheInvalidation.InvalidateUserAuthAsync`，详见 net-cache-use。

## DI 注册

在 Startup.cs 第 9 步添加各端 Service 的注册：`services.AddScoped<XxxManagerService>();`（App/Cockpit/Third 端同理，各自一个 `AddScoped`，Cockpit 按需；跨端共用 Service 注册 `XxxSharedService`）。

## 代码审查清单

### 路由与 HTTP 方法
- [ ] 仅使用 GET 和 POST 方法
- [ ] 路由以 `api/` 开头，端标识（官方命名端 manager/app/cockpit/third，cockpit 按需；或项目扩展端）与目标端一致，无版本号

### 端类型分层
- [ ] Controller / DTO 按端类型分目录（官方命名端 Manager/App/Cockpit/Third，Cockpit 按需），跨端共用类放 Shared/；Service 按业务域归档到 `Services/{Domain}/`（不建 `Services/Manager` 这类端目录）
- [ ] 类名带端段：Controller `{Module}ManagerController` / `App{Module}Controller`，Service `XxxManagerService` / `AppXxxService`，DTO `{Entity}{Action}{Endpoint}Map`
- [ ] 同一模块的 URL 路由前缀、目录、命名空间、类名端段四处一致

### 命名
- [ ] DTO 类名以 `Map` 结尾，属性使用 snake_case
- [ ] 禁止使用 Request/Response/Dto 后缀

### 响应与错误处理
- [ ] 返回 Map DTO，禁止匿名对象和 EF Core 实体
- [ ] Entity → DTO 转换在 Service 层完成
- [ ] 使用 WebApiException 抛出错误
- [ ] 写入唯一键字段的端点用 `SaveChangesWithUniqueGuardAsync` 兜底（而非裸 `SaveChangesAsync` + 手写唯一 catch，或裸 `DbUpdateException` 冒泡成 500）
- [ ] 每个端点有 `[ProducesResponseType]`

### 授权
- [ ] 变更端点标注 `[PermissionAuthorize]` + `[OperLog]`
- [ ] 查询端点标注 `[PermissionAuthorize]`
- [ ] App 端控制器直接继承 `ControllerBase`，类级 `[Authorize(Policy = AppAuthSchemes.AppUserPolicy)]` + `[AppAuthGate]` + `[AppUserActive]`；业务端点仅 POST + `[FromBody]`，不用 `[PermissionAuthorize]`（见「App 端（用户端）端点模板」）
- [ ] 签发令牌 / 密钥或返回敏感信息的端点 `[OperLog]` 标 `RecordResponse = false`；需失败审计的登录类端点标 `RecordFailure = true`
- [ ] 新增的登录后自服务端点若必须在强制改密期间可用，已标 `[AllowDuringPasswordChange]`（未标注的端点对需改密令牌一律 403 `password_change_required`；不要改用 `[AllowAnonymous]` 规避守卫）

### 查询性能

- [ ] 只读查询 `AsNoTracking()`，先 `Select` 投影再分页；存在性判断用 `AnyAsync`
- [ ] 列表的补充字段按当页 id 批量取，没有循环内查询
- [ ] 统计 / 聚合在数据库内一次算完（原生 SQL / 分组查询构建器 / CTE），没有拉明细后在内存聚合
- [ ] 汇聚接口（如有）：互不依赖的数据并行取且未共用 DbContext；结果短 TTL 缓存、key 按数据范围隔离
- [ ] 引用数据走缓存域、请求内重复读取走 `OperatorContext`，没有在请求路径上直接查库
- [ ] 请求路径内没有大批量写入 / 循环外部调用 / 全表统计；日志 / 埋点 / 审计类数据经后台批量写入器入队

### 文件组织
- [ ] 每个 .cs 文件只定义一个顶级类型（class / enum / interface / record；EF 生成的 Designer / ModelSnapshot 除外）

## 框架类型速查

下列类型在本技能涉及的 Controller/Service 开发中频繁使用。**更完整的可复用类清单（命名空间 + 文件 + 用途）见 [framework-and-template-catalog](../backend-workflow/references/framework-and-template-catalog.md)**。

| 类型 | 命名空间 | 说明 |
|------|----------|------|
| `AdminControllerBase` | `{ProjectName}.Common.Controllers` | Admin 控制器基类，提供 `CurrentUserId`/`CurrentUserName`/`CurrentDeptId`，自动初始化 `IOperatorContext` |
| `WebApiException` | `ThirdNet.Vibe.WebAPI` | 业务异常类，构造参数 `(HttpStatusCode, string message)` |
| `SaveChangesWithUniqueGuardAsync` / `IsUniqueViolation` | `{ProjectName}.Admin.APIService.Services`（**模板层**扩展，`Services/DbConcurrencyExtensions.cs`；不在框架库 `ThirdNet.Vibe.WebAPI`） | **保存兜底扩展**：`db.SaveChangesWithUniqueGuardAsync(HttpStatusCode, string)` —— 保存变更并在唯一约束冲突时转译为 `WebApiException`，兜底 `AnyAsync` 查重与落库之间的 TOCTOU 竞态；Admin 模板自带，微服务模板生成的项目未带此扩展（需要时照 Admin 的 `DbConcurrencyExtensions.cs` 移植一份） |
| `PageQueryDto` | `{ProjectName}.Common.DTOs` | 分页查询基类，含 `page_index`、`page_size` |
| `PageListInfo<T>` | `ThirdNet.Vibe.WebAPI` | 分页返回类型，含 `List`、`Total`、`Index`、`Pages` |
| `ToPageListAsync` | `ThirdNet.Vibe.WebAPI.ThirdNetWebApiExtensions` | **分页扩展**：`IQueryable<T>.ToPageListAsync(page_index, page_size) → Task<PageListInfo<List<T>>>`，勿自写分页 |
| `IdResult` | `{ProjectName}.Common.DTOs` | 新增/更新操作的返回类型，含 `id` |
| `UploadResult` | `{ProjectName}.Common.DTOs` | 文件上传响应，含 `file_name`（GUID 文件名 + 扩展名）、`storage_path`（相对存储路径如 `2026/06/xxx.jpg`，与存储引擎/域名解耦——**业务字段应持久化此值**，写入前经 `IFileUrlResolver.Normalize` 归一化）和 `url`（后端按当前存储配置拼接的**完整绝对地址**：Local 存储补请求 origin，FTP/CDN 用 BaseUrl——仅供即时展示，不要持久化，读时由 `IFileUrlResolver.Resolve` 从 `storage_path` 还原） |
| `IPasswordHasher` | `ThirdNet.Vibe.Common.Algorithm.Abstractions` | 密码哈希接口，`Hash(plainPassword)` / `Verify(...)`；经 `AddCrypto` 注册 |
| `PermissionAuthorizeAttribute` | `ThirdNet.Vibe.WebAPI` | 权限授权特性，参数为权限字符串（如 `"sys:user:list"`）；App 端控制器不用 |
| `AppAuthSchemes` | `{ProjectName}.Admin.APIService.Services.AppAuth` | App 认证常量：`AppBasic`（应用认证 scheme）、`AppUserPolicy`（App 用户授权策略名）；控制器与 Startup 一律引用常量，不写字面量 |
| `AppAuthGateAttribute` / `AppUserActiveAttribute` | `{ProjectName}.Admin.APIService.Filters` | App 认证配套过滤器（自包含 Attribute 过滤器，无需 ServiceFilter 注册）：模块总开关（关闭 503）/ 用户活跃标记 |
| `ManagerUserTypeGuardAttribute` / `PasswordChangeRequiredAttribute` / `AllowDuringPasswordChangeAttribute` / `AllowMiniAppUserAttribute` / `ThirdNetGuardOptions` | `ThirdNet.Vibe.WebAPI`（`Filters/`） | 框架全局守卫，由 `AddThirdNetDefaultMvc` 随 `AddMvc` **默认注册**，Admin / Service 等全部宿主自动获得——**不要在 Startup 重复注册**：Manager 端拒收 miniapp 令牌（403 `invalid_user_type`，豁免标 `[AllowMiniAppUser]`）/ 需改密令牌只放行白名单端点（403 `password_change_required`，白名单标 `[AllowDuringPasswordChange]`，匿名端点自动豁免）；开关与错误码经配置节 `ThirdNetGuard` 调整。白名单清单见 net-auth「需改密令牌服务端强制」 |
| `OperLogAttribute` | `{ProjectName}.Common.OperLog` | 操作日志特性，参数 `Title`、`BusinessType`、`RecordResponse`（默认 `true`；签发令牌 / 密钥或返回敏感信息的端点设 `false`）、`RecordFailure`（默认 `false`；需失败审计的登录类端点设 `true`） |
| `IOperatorContext` / `OperatorContext` | `{ProjectName}.Common.Interfaces` / `{ProjectName}.Cache.Context` | 操作者上下文（Scoped）。`Initialize(operatorId)`（幂等）、`HasWildcardPermission()`、`GetUserInfo()`、`GetUserRoleIds()`、`GetVisibleDeptIds()`——同一请求内懒加载缓存，避免重复读 Redis |
| `DeptFilterHelper` | `{ProjectName}.Common.Extensions` | 部门数据范围过滤，`GetVisibleDeptIds()` |
| `TreeBuilder` | `ThirdNet.Vibe.Common` | 扁平列表 → 树，`BuildForest()`（**仅此方法**） |
| `TreeHelper` | `ThirdNet.Vibe.Common` | 树操作：`FlattenTree()` / `BuildNameMap()` / `ValidateNoCircularReference()`（与 `TreeBuilder` 是两个类，勿混淆） |
| `UserCacheInvalidation` | `{ProjectName}.Admin.APIService.Services` | `InvalidateUserAuthAsync(userCache, tokenCache, userId)`，权限/角色变更后统一失效 |

> `{ProjectName}` = 创建项目时指定的名称前缀（模板默认 `ThirdNetVibe`）；`ThirdNet.Vibe.*` 来自框架 NuGet 库。模板生成层命名空间**并非统一带 `.Admin.`**：主机/数据库层 `{ProjectName}.Admin.APIService`/`.Admin.Database`，但公共工具层 `Tools/{ProjectName}.Common`、`Tools/{ProjectName}.Cache` 的命名空间是 `{ProjectName}.Common.*`/`{ProjectName}.Cache.*`（**无 `.Admin.` 中缀**），注意区分。

## 完整示例

参考 [controller-service-examples.md](references/controller-service-examples.md) 查看 UserManagerController + SysUserService 的完整代码（Controller 在 `Controllers/Manager/`；系统模块的 Service 扁平归档在 `Services/`，DTO 在 `DTOs/System/`）。

## 相关技能

- **backend-workflow**：后端开发入口与文档驱动流程（→ 见该技能）
- **net-efcore-developer**: 数据库实体开发
- **net-cache-use**: 缓存集成
- **net-auth**: 认证与授权（`[PermissionAuthorize]` 使用位置、权限字符串）
