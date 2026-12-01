# Admin 模板模块对照表

ThirdNet Admin 模板内置 26 个 Manager 控制器 + 6 个 App 控制器（以模板实际为准）。管理后台工程 `frontend/web/` 的 `src/api/modules/manager/` 与后端 `Controllers/Manager/` 基本一一对应（URL 走 `/api/manager/...`）；小程序工程 `frontend/minigram/` 的 `{entity}Api.ts` 契约模块对应后端 `Controllers/App/`（URL 走 `/api/app/...`）。下表用于新增业务模块时的命名参考。

## 管理端（`Controllers/Manager/` ↔ `frontend/web/src/`）

| 模块 | 后端 Controller | 前端 API 模块 |
|------|----------------|--------------|
| 认证 | `AuthManagerController`（浏览器登录 / 刷新走 `/api/manager/auth/public-login`、`public-refresh`；机对机客户端走 `login` / `refresh`（HMAC-SM3 Basic）。JWT 国密 SM2 + Basic + API-Key 三 scheme 由 `ThirdNet.Vibe.WebAPI` 框架内置，**非 IdentityServer**） | `api/modules/manager/auth.ts` |
| 用户管理 | `UserManagerController` | `api/modules/manager/user.ts` |
| 角色管理 | `RoleManagerController` | `api/modules/manager/role.ts` |
| 菜单管理 | `MenuManagerController` | `api/modules/manager/menu.ts` |
| 部门管理 | `DeptManagerController` | `api/modules/manager/dept.ts` |
| 字典管理 | `DictManagerController` | `api/modules/manager/dict.ts` |
| 配置管理 | `SysConfigManagerController` | `api/modules/manager/config.ts` |
| 权限管理 | `PermissionManagerController` | `api/modules/manager/permission.ts` |
| 操作日志 | `OperLogManagerController` | `api/modules/manager/oper-log.ts` |
| 缓存管理 | `CacheAdminManagerController` | `api/modules/manager/cache.ts` |
| API Key | `ApiKeyManagerController` | `api/modules/manager/api-key.ts` |
| API 应用 | `ApiApplicationManagerController` | `api/modules/manager/api-application.ts` |
| API 服务 | `ApiServiceManagerController` | `api/modules/manager/api-service.ts` |
| API 操作 | `ApiActionListManagerController` | `api/modules/manager/api-action.ts` |
| IP 黑名单 | `ApiBlacklistManagerController` | `api/modules/manager/api-blacklist.ts` |
| IP 白名单 | `ApiWhitelistManagerController` | `api/modules/manager/api-whitelist.ts` |
| API 角色 | `ApiRoleManagerController` | `api/modules/manager/api-role.ts` |
| 访问日志 | `ApiVisitLogManagerController` | `api/modules/manager/api-visitlog.ts` |
| 客户端应用 | `AppManagerController`（`/api/manager/app`） | `api/modules/manager/app.ts` |
| App 用户 | `AppUserManagerController`（`/api/manager/appuser`） | `api/modules/manager/appuser.ts` |
| 应用标签 | `AppTagManagerController`（`/api/manager/apptag`） | `api/modules/manager/apptag.ts` |
| 门户应用 | `AppItemManagerController`（`/api/manager/appitem`） | `api/modules/manager/appitem.ts` |
| 运营公告 / 文案 | `AppAnnouncementManagerController`（`/api/manager/appannouncement`） | `api/modules/manager/announcement.ts` |
| 数据分析 | `AppAnalyticsManagerController`（`/api/manager/appanalytics`） | `api/modules/manager/analytics.ts` |
| 埋点明细 | `AppTrackManagerController`（`/api/manager/apptrack`） | `api/modules/manager/track.ts` |
| 在线用户 | （无独立控制器，已并入 `UserManagerController`） | `api/modules/manager/online-user.ts` |
| 文件上传 / 下载 | `CommonManagerController`（`/api/manager/common`） | `api/modules/manager/file.ts` |

> **关于「在线用户」**：前端保留 `api/modules/manager/online-user.ts`，但其列表 / 强退功能在后端**没有独立控制器**——已合并进 `UserManagerController`（`/api/manager/user/heartbeat`、`/api/manager/user/kick`）+ `OnlineUserService` + `OnlineUserHeartbeatLogger` 后台任务；前端 `online-user.ts` 现仅保留心跳上报，列表 / 强退调用走 `user.ts`。新增业务模块时不要照搬一个「在线用户控制器」。

## App 端（`Controllers/App/` ↔ `frontend/minigram/src/`）

| App 控制器 | 路由 | 小程序契约模块 |
|-----------|------|---------------|
| `AppAuthController` | `/api/app/auth` | `api/modules/authApi.ts`（`authApi`：login / refresh / bindPhone / captcha / loginMethods） |
| `AppUserController` | `/api/app/user` | `api/modules/userApi.ts`（`userApi`：profile / logout / changePassword——三者均为需改密令牌白名单） |
| `AppHomeController` | `/api/app/home` | `api/modules/homeApi.ts` |
| `AppAnnouncementController` | `/api/app/announcement` | `api/modules/announcementApi.ts` |
| `AppConfigController` | `/api/app/config` | `api/modules/appConfigApi.ts` |
| `AppTrackController` | `/api/app/track` | 不走契约模块：`tracker/tracker.ts` 直发 `track/batch` |

App 端业务端点只有 POST + JSON body（列表、详情也是）；两端的认证、模块开关与用户域隔离见 `net-auth`「App 用户认证体系」，控制器写法见 `net-api-developer`「App 端（用户端）端点模板」。

## 命名模式

新增业务模块时，参考上表的命名模式：

- 上述 Manager 控制器命名遵循 `{Entity}ManagerController` 模式（多数系统 / 业务实体**不带** `Sys` 前缀，仅 `SysConfigManagerController` 等个别带前缀——以生成代码实际类名为准），权限字符串遵循 `{module}:{entity}:{action}` 格式。
- 管理端新增模块的前端文件落在 `manager/` 子目录（契约与类型仍在 `api/interfaces/`、`api/types/`）；小程序新增模块用 `{entity}Api.ts` 命名（见 `api-typescript-spec`「前端按工程分端」）。
