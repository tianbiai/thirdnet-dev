# E2E 测试目录索引

> 何时需要读：Admin 解决方案根（`backend/{ProjectName}.Admin/`，`.slnx` 所在目录）带测试底座 `e2e/`（ThirdNet Admin 模板下发），要给新增业务模块补用例、或要弄清某条框架行为由哪条用例守护时再读。

ThirdNet Admin 模板生成的项目自带测试底座 `e2e/`（位于 Admin 解决方案根 `backend/{ProjectName}.Admin/`）：TypeScript + Playwright，接口与界面混合口径——框架内置模块的全栈回归用例、页面对象、夹具、环境编排脚本，加上项目自维护的 `e2e/business/`。下表的数字按 2026-12-13 的模板快照统计（84 个 spec、506 条用例、24 个目录），以项目内实际文件为准。写法与跑法以项目内 `e2e/README.md` 为准，它是底座与技能之间的契约。

## 框架用例（归模板所有，项目不要改）

| 目录 | spec | 用例 | 覆盖 |
|------|-----:|-----:|------|
| `01-auth/` | 6 | 23 | 登录 / 登出、账号锁定、密码过期、Token 生命周期（刷新、重放、吊销、带签名的刷新端点）。其中 `config-login-captcha`、`config-login-error-detail` 两个 spec 属 `admin-config` 项目（要改全局配置，等 admin / minigram 跑完才跑） |
| `02-user-lifecycle/` | 7 | 25 | 用户 CRUD 与批量删除、密码修改 / 重置、强退、解锁、用户管理页界面 |
| `03-role-lifecycle/` | 4 | 15 | 角色 CRUD、角色分配菜单、并发写入、角色管理页界面 |
| `04-menu-management/` | 3 | 17 | 菜单树、外链菜单与层级校验、菜单管理页界面 |
| `05-dept-management/` | 4 | 23 | 部门树、树与状态流程、部门管理页界面 |
| `06-config-management/` | 2 | 35 | 系统配置 CRUD、配置生效、配置页界面 |
| `07-dict-management/` | 1 | 47 | 数据字典 CRUD 与页面 |
| `08-gateway/` | 2 | 9 | 框架应用（含应用角色）、IP 黑白名单 |
| `09-permission-matrix/` | 10 | 68 | 按钮权限与权限指令、接口 403、权限查看、侧边栏显隐、数据范围（系统域与 App 域）、动态权限变更、自改限制、密码长度 |
| `10-frontend-integration/` | 1 | 3 | 登录到首页的全栈主流程（鉴权请求头、错误处理、响应格式） |
| `11-operation-log/` | 2 | 10 | 操作日志落库（接口）与操作日志页界面 |
| `12-security/` | 3 | 32 | 认证安全、注入防护、上传安全 |
| `13-api-management/` | 7 | 71 | API 端点列表、API 角色、应用、黑白名单、访问日志、服务管理（均为页面用例） |
| `14-i18n/` | 1 | 4 | 中文字符编码（用户名 / 角色 / 菜单 / 部门名称往返不乱码） |
| `15-cache-management/` | 1 | 25 | 缓存管理 CRUD 与页面 |
| `16-theme/` | 1 | 5 | 主题设置（品牌色预设、亮 / 暗模式） |
| `17-tags-view/` | 1 | 8 | 标签栏（打开 / 切换 / 关闭 / 批量关闭） |
| `18-error-pages/` | 1 | 4 | 404 与错误页跳转 |
| `19-app-access/` | 10 | 33 | App 管理、App 用户（录入校验、重置密码、禁用、标签、部门）、门户应用、身份标签、权限码访问矩阵、改密并发、公告、只读页 |
| `20-frontend-regression/` | 4 | 5 | 前端修复批的真实页面回归：刷新重放上限、列表乱序返回、主题脏数据与字典加载失败、App 鉴权操作日志 |
| `21-api-key/` | 1 | 10 | API Key 管理（接口与页面） |
| `minigram/` | 8 | 33 | 小程序（运行时可选、默认微信，`minigram` 项目）：冒烟、账号状态（首登改密 / 禁用 / 重置密码 / 绑定手机号）、令牌链路、会话隔离、门户可见性、门户四页与主题切换、公告与埋点。`login-config` 属 `minigram-config` 项目（会改登录方式配置） |
| `90-env-specific/` | 3 | — | 需要特殊环境，常规全量不含：限流走 `npm run test:ratelimit`，第二实例与 Service 冒烟走 `npm run test:isolated -- --with-service` |

四个项目与依赖关系：`admin`（管理后台）与 `minigram`（小程序；运行时可选、默认微信；项目没有小程序前端时不启用）并行跑；`admin-config` 等 admin / minigram 全部跑完才启动；`minigram-config` 再等它。依赖项目一律全量跑、不受 `--grep` 与文件过滤影响——只跑某几条时显式写 `--project=admin` / `--project=minigram` 再加 `--grep`；点名配置项目、或过滤条件碰到它们，都会变成 506 条全量（约 6 ~ 8 分钟）。

## 项目自维护（升级永不触碰）

| 位置 | 内容 |
|------|------|
| `e2e/business/` | 项目自己的业务用例。模板只放一个占位示例 `sample-business.spec.ts`，写法见 `e2e/business/README.md`。`business/` 下的 spec 归 `admin` 项目，`business/minigram/**` 归 `minigram` 项目 |
| `e2e/target.json` | 可选：项目自有的覆盖配置。目录覆盖仅 **Admin 模板 0.0.71 及更早**的嵌套布局需要（0.0.72 起底座自动识别上两级的 `frontend/web`、`frontend/minigram`）：写 `{ "webDir": "../../frontend/web", "minigramDir": "../../frontend/minigram" }`（路径相对 Admin 解决方案根；`minigramDir` 仅在该目录存在时写）；以及 `exclude`——项目要跳过的框架用例 glob 列表。归项目所有，升级不覆盖 |

除这两处外，`e2e/` 下全部归模板所有：升级时没改的按模板整体覆盖，改了的按 Conflict 流程合并。`package.json` / `package-lock.json` 可以为业务用例追加 devDependency，升级时按 Conflict 合并。

## 给新模块补用例

1. 读项目内 `e2e/README.md`「写用例的约定」与 `e2e/business/README.md`。
2. 在 `e2e/business/` 新建 `{module}.spec.ts`：每个新增 / 变更的端点至少一条正向用例；带权限串的端点加一条「不授该权限 → 403 且入口不可见」；有校验规则的字段加负向用例。从端点、权限标注、校验规则推导用例清单的方法、编号规则（`BIZ-<模块>-NNN`）与文件骨架见 `thirdnet-fullstack:e2e-testing` 的 `references/case-design.md`。
3. 跑：由 `thirdnet-fullstack:e2e-testing` 的编排器执行——先跑子集（`--grep <编号或关键字>`，并点名 `--project=admin` / `--project=minigram`），绿了再跑全量；后台执行、结束后出报告并清理，不在主上下文里手跑 `npm run test:isolated`。只有反复排查单条用例时才直接用 `npm run test:isolated -- <文件> -g <编号>`（见 `e2e/README.md`「跑测试与反复调试单个用例」）。

> 非 ThirdNet 项目没有这套底座，同样走 `thirdnet-fullstack:e2e-testing`（Python 通道：纯 UI 驱动的 Python 套件）。两条通道由 `detect` 自动识别，不要混用，也不要拿 Python 通道的「测试不直连后端」铁律去评判 `e2e/`。
