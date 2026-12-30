# 端点模板（Manager / App）与不继承基类的两类控制器

> 本文件是 `be-api`「端点模板」「AdminControllerBase」两节的配套代码：写 Controller 时照它拷贝改名；路由、HTTP 方法、返回类型、权限标注的规则在正文，这里只有代码与展开的版本差异。

## 管理端（Manager）端点模板

路由 `api/manager/xxx/...`，类 `XxxManagerController`（继承 `AdminControllerBase`，文件头带 `using {ProjectName}.Common.Controllers;`），注入 `XxxManagerService`。Cockpit / Third 等按需端把 `Manager` 段换成对应端、路由前缀同步即可。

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

完整的 Controller（含类壳、构造注入、`using` 清单）见 [controller-service-examples](controller-service-examples.md)「UserManagerController」。

## App 端（用户端）模板参考实现

App 端是另一套约定（直接继承 `ControllerBase`、业务端点仅 POST + JSON body、类级 `[AppAuthGate]` + `[AppUserActive]`），约定表见 SKILL「App 端（用户端）端点模板」。模板参考实现 `Controllers/App/AppAnnouncementController.cs`（节选）：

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

## 不继承 AdminControllerBase 的两类控制器

两类的共同点：基类上的 `ManagerUser` 只认 Bearer 方案的身份，`OnActionExecuting` 会按 JWT Claims 初始化 `OperatorContext`——没有管理端令牌时两者都无从谈起，所以直接继承 `ControllerBase`。

**1. 不经过管理端登录令牌的端点**——典型是 `AuthManagerController`：登录、刷新要用管理端应用签名（Basic）。这类控制器**类上不挂默认 `[Authorize]`**，逐端点标注（WebAPI 0.0.41 起）：

- 「应用签名换令牌」的端点（机对机的 `login` / `refresh`）标 `[Authorize(Policy = ThirdNetPolicies.ApplicationSignature)]`——只认 Basic 方案，登录令牌在这里不是凭据（带管理端或小程序令牌调是 401）；不要只写 `[Authorize(AuthenticationSchemes = "Basic")]`，也不要沿用类上的默认 `[Authorize]`（类级与动作级的授权声明是「都要满足」，默认策略收 Bearer，登录令牌就能代替签名换到令牌——WebAPI 0.0.39 及更早就是这样）。
- 要用管理端令牌的端点（`info` / `logout` / `reissue`）标 `[Authorize(Policy = ThirdNetPolicies.ManagerUser)]`。
- 浏览器用的 `public-login` / `public-refresh` 与验证码接口（`captcha`、`captcha-status`）标 `[AllowAnonymous]`。

**2. 给 API Key 调、或按 scope 开放的接口**（WebAPI 0.0.41 起）：动作标 `[ProviderAuthorize("scope")]`，或再叠加 `ApiKey` 策略。基类的 `ManagerUser` 会拒收 API Key；范围授权不读当前用户，也不需要 `OperatorContext`。模板随包带的范例控制器——`ProviderScopeDemoController`、`ApiKeyScopeDemoController` 属于这一类；`ManagerScopeDemoController` 只给带 scope 的管理端登录令牌用，仍继承基类。范例清单见 framework-guide 手册的「范例接口」，组合规则与 401 / 403 见 be-auth「范围授权」。
