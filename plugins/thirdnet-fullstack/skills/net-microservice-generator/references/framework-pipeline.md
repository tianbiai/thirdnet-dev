# 框架管道与中间件

本文件归档 Service / Admin 共用的框架管道细节：`AddThirdNetMvcWithPostgresql` 一次调用注册的组件清单，以及 `UseThirdNetMvc` 内部的中间件执行顺序。了解执行顺序有助于排查认证/授权问题。

## AddThirdNetMvcWithPostgresql 内部注册

`AddThirdNetMvcWithPostgresql` 是框架核心注册方法，一次调用自动注册以下组件：

| 分类 | 注册内容 | 说明 |
|------|---------|------|
| MVC | `CustomExceptionFilter` | 全局异常，`WebApiException` 返回对应 HTTP 状态码 |
| MVC | `ValidateModelAttribute` | 自动校验 ModelState |
| MVC | `DefaultResultHeaderFilter` | 自动加 `X-Content-Type-Options: nosniff` / `X-Frame-Options: deny` 安全头 |
| MVC | `ManagerUserTypeGuardAttribute` / `PasswordChangeRequiredAttribute` | **框架全局守卫**（`Filters/`）：`*.Controllers.Manager` 下的控制器拒收 miniapp 令牌（403 `invalid_user_type`，豁免 `[AllowMiniAppUser]`）；需改密令牌（`pwd_change_required` 声明）只放行标 `[AllowDuringPasswordChange]` 的端点（403 `password_change_required`，匿名端点自动豁免）。Admin / Service 等全部宿主自动获得，**Startup 不要重复注册** |
| 选项 | `ThirdNetGuardOptions` | 自配置节 `ThirdNetGuard` 绑定（未配置项取默认）：`EnablePasswordChangeGuard` / `EnableUserTypeGuard`（默认 true）与两组错误码 / 文案 |
| MVC | JSON 序列化 | 小写策略 + DateTime 转换器 |
| 认证 | Basic + Bearer + API Key | 三层认证（ApiKey handler 由应用层注册 IApiKeyValidator 启用，见 net-auth） |
| 授权 | 四个策略 | Default、Logon、Basic、Both |
| 授权 | 通配符授权 | 支持角色通配符 `*` |
| 缓存 | 应用/IP/角色缓存 | 内存缓存 |
| 日志 | 访问日志 + 后台日志 | 批量写入 |
| 批量 | `IDbAsyncBulk` | PostgreSQL 批量操作（Transient） |
| 其他 | `ICheckClient`/`IAccountTokenTimeCache` 等 | 客户端签名、Token 检测 |

> **Redis 不在此方法内注册**。Admin / Service 经 `AddAdminCommonInfrastructure` 间接调用本方法时，`AddAdminCommonInfrastructure` 内部会先调用 `AddRedisExtensionService`，业务 Startup **不要**再重复注册；只有直接单独调用 `AddThirdNetMvcWithPostgresql` 时才需自己先调 `AddRedisExtensionService`，顺序必须先于这里。

## 中间件执行顺序

`UseThirdNetMvc` 内部中间件执行顺序：

| 序号 | 中间件 | 说明 |
|-----|-------|------|
| 1 | `UseForwardedHeaders` | 处理反向代理头 |
| 2 | `UseRateLimiter` | 限流中间件（消费 `AddThirdNetIpAndApplicationPathRateLimiting` 注册的策略；`RateLimiting:Enabled` 默认 `false`，显式开启后全局生效，或端点加 `[EnableRateLimiting]` 消费） |
| 3 | `UseThirdNetUseExceptionHandler` | 全局异常处理 |
| 4 | `UseRouting` | 路由匹配 |
| 5 | `RequestLoggerMiddleware` | 访问日志记录 |
| 6 | `UseAuthentication` | 认证中间件 |
| 7 | `UseAuthorization` | 授权中间件 |
| 8 | `AccountTokenCheckMiddleware` | Token 有效性检查 |
| 9 | `MapControllers` | 映射控制器路由 |

**注意**：不要在 `UseThirdNetMvc` 外部手动添加认证/授权中间件，会导致重复执行。
