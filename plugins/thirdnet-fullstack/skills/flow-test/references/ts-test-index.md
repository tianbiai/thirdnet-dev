# E2E 测试目录索引

> 何时需要读：Admin 解决方案根（`backend/{ProjectName}.Admin/`，`.slnx` 所在目录）带测试底座 `e2e/`（ThirdNet Admin 模板下发），要给新增业务模块补用例、或要弄清某条框架行为由哪条用例守护时再读。

ThirdNet Admin 模板生成的项目自带测试底座 `e2e/`（位于 Admin 解决方案根 `backend/{ProjectName}.Admin/`）：TypeScript + Playwright，接口与界面混合口径——框架内置模块的全栈回归用例、权限矩阵的端点横扫与对账、页面对象、夹具、环境编排脚本，加上项目自维护的 `e2e/business/`。下表的数字按 **Admin 模板 0.0.83** 的底座统计（2026-12-24 对照框架仓 `main` 核对：137 个 spec——框架 135 个加 `business/` 2 个占位示例——24 个目录；`npx playwright test --list` 收集 705 条用例，默认全量跑 695 条、另 10 条微服务用例带原因跳过，带 `--with-service` 时 705 条全跑；0.0.81 / 0.0.82 的底座是 704 条——框架仓三次发版前门的实测数——0.0.83 多一条 `FLOW-APPSCOPE-005`。逐目录的条数取框架仓实跑记录，静态数 `test(` 声明与实际收集数有出入：`09-permission-matrix` 的端点横扫按「凭据 × 端点」循环生成，声明数少于实际收集数），随模板版本变，以项目内 `npx playwright test --list` 的数为准。写法与跑法以项目内 `e2e/README.md` 为准，它是底座与技能之间的契约。

## 框架用例（归模板所有，项目不要改）

| 目录 | spec | 用例 | 覆盖 |
|------|-----:|-----:|------|
| `01-auth/` | 10 | 40 | 登录 / 登出（会话级）、账号锁定（含锁定到期自动恢复）、密码过期、Token 生命周期（刷新、重放、吊销）、带签名的登录（机对机 `login` / `refresh` 的 HMAC-SM3 Basic，只认应用签名）。其中 `config-login-captcha`、`config-login-error-detail`、`config-password-policy`、`config-session-timeout` 四个 spec 属 `admin-config` 项目（要改全局配置——验证码、登录错误详情、密码策略、空闲超时，等 admin / minigram 跑完才跑） |
| `02-user-lifecycle/` | 11 | 41 | 用户 CRUD 与批量删除、密码修改 / 重置、密码策略流程、强退（含权限层级护栏）、解锁、个人资料与心跳、用户管理页界面、分配与权限层级护栏的多步越权回归。`config-heartbeat` 属 `admin-config` 项目（会把心跳间隔改小） |
| `03-role-lifecycle/` | 6 | 21 | 角色 CRUD、角色候选、角色分配菜单、并发写入、角色的部门范围多步回归、角色管理页界面 |
| `04-menu-management/` | 7 | 28 | 菜单树、外链菜单与层级校验、菜单详情回显、权限标识护栏（防提权；改标识后角色快照回写）的多步回归、菜单状态流程、菜单管理页界面 |
| `05-dept-management/` | 5 | 24 | 部门树、部门详情、树与状态流程、部门管理页界面 |
| `06-config-management/` | 2 | 35 | 系统配置 CRUD、配置生效 |
| `07-dict-management/` | 2 | 48 | 数据字典 CRUD、枚举字典选项接口 |
| `08-gateway/` | 6 | 15 | 框架应用（含应用角色粗粒度授权）、IP 黑白名单的增删改查与**实际拦截**（白名单内的来源免签名换到令牌、黑名单命中直接 403）、CORS |
| `09-permission-matrix/` | 17 | 118 | **权限矩阵**：端点横扫 `endpoint-matrix-{auth,sys,app,api,service}`（十二种凭据 × 每个端点逐格断言 401 / 403 / 放行，微服务域只在 `--with-service` 时真跑）、对账 `endpoint-ledger`（`PERM-LEDGER-001 ~ 003`，项目端点没登记就红）、多步越权回归与策略变更（`policy-changes`、`self-modify-restrict`、`data-scope-flows`、`app-data-scope`、`password-length-flows`）；以及按钮权限与权限指令、接口 403、权限查看、侧边栏显隐、动态权限变更 |
| `10-frontend-integration/` | 3 | 7 | 登录到首页的全栈主流程（鉴权请求头、错误处理、响应格式）、前端直达路由守卫、列表分页界面 |
| `11-operation-log/` | 3 | 11 | 操作日志落库（接口）、按部门过滤、操作日志页界面 |
| `12-security/` | 4 | 35 | 认证安全、注入防护、上传安全（类型与内容；`upload-security` 的 10 项拦截是参数化写法，按展开计）、上传策略（大小 / 次数 / 流量配额调小后的拦截）；`config-upload-policy` 属 `admin-config` 项目 |
| `13-api-management/` | 12 | 87 | API 端点列表（接口与界面）、API 角色、应用（分配角色、Scope）、黑白名单、访问日志、服务管理与微服务三项上报（`service-report`，仅 `--with-service`）。87 条里含 `TC16-028`（`service-ui`，Admin 模板 0.0.81 新增）与 `FLOW-APPSCOPE-005`（应用列表对库里为 NULL 的 scopes 回空串，0.0.83 新增） |
| `14-i18n/` | 1 | 4 | 中文字符编码（用户名 / 角色 / 菜单 / 部门名称往返不乱码） |
| `15-cache-management/` | 1 | 25 | 缓存管理 CRUD 与页面 |
| `16-theme/` | 1 | 5 | 主题设置（品牌色预设、亮 / 暗模式） |
| `17-tags-view/` | 1 | 8 | 标签栏（打开 / 切换 / 关闭 / 批量关闭） |
| `18-error-pages/` | 2 | 7 | 404、加载失败页（落到页面、重试恢复、退出登录） |
| `19-app-access/` | 14 | 51 | App 管理（含配置一致性）、App 用户（录入校验、重置密码、禁用、标签、部门）、门户应用、身份标签、权限码访问、改密并发、公告、沉睡用户名单、只读页；另有用户端接口的登录参数校验（`MP-AUTH`）与密码登录失败退避（`MP-THROTTLE`） |
| `20-frontend-regression/` | 4 | 5 | 前端修复批的真实页面回归：刷新重放上限、列表乱序返回、主题与字典加载失败、App 鉴权操作日志（`app-auth-operlog`：H5 下归 `admin` 项目，微信运行时下归 `minigram` 项目） |
| `21-api-key/` | 2 | 19 | API Key 管理（接口与页面）、API Key 的 scope（保存规范化、未声明标记、保存前确认、候选接口与它的权限）、拿 Key 真调范例接口 |
| `minigram/` | 17 | 73 | 小程序（运行时可选、默认微信，`minigram` 项目）：冒烟、账号状态（首登改密 / 禁用 / 重置密码 / 绑定手机号）、令牌链路、会话隔离与失效、门户可见性、门户页面（含公告滚到底加载下一页）与主题切换、公告与埋点、微信登录链路（接口级，走底座的微信接口桩）、终端隔离与 scope 流程、运行时适配层（H5 与微信各一套，`MP-RT-101 ~ 103` 只在微信运行时下跑）。`login-config`、`config-app-password`、`exclusive-announcement-paging` 三个 spec 属 `minigram-config` 项目（改登录方式 / 密码配置，或造的数据会干扰并行用例；单 worker） |
| `90-env-specific/` | 4 | 11 | 需要特殊环境，**常规全量不含**：只在 `npm run test:ratelimit` 的独立配置里跑（限流、双实例令牌、签名日志泄露、带运维密钥的接口）。这 11 条不在上面 704 条里 |

四个项目与依赖关系（条数取框架仓 704 条那版底座的实跑记录）：`admin`（H5 下 611 条、微信运行时下 610 条）与 `minigram`（H5 下 67 条、微信运行时下 68 条——`OPELOG-APP-001` 在微信运行时下归它；运行时可选、默认微信，项目没有小程序前端时不启用）并行跑；`admin-config`（19 条：`01-auth/config-*.spec.ts` 四个、`config-heartbeat`、`config-upload-policy`）等 admin / minigram 全部跑完才启动；`minigram-config`（7 条）再等它。0.0.83 起 `FLOW-APPSCOPE-005` 归 `admin`，它的两个数各多 1。逐目录相加与按项目的实跑数差 1 条（admin 少 1、minigram 多 1），拿不准时以项目内 `npx playwright test --list` 为准。依赖项目一律全量跑、不受 `--grep` 与文件过滤影响——只跑某几条时显式写 `--project=admin` / `--project=minigram` 再加 `--grep`；点名配置项目、或过滤条件碰到它们，都会把依赖的 `admin` 与 `minigram` 整体拉进来，等于全量（默认全量跑 695 条，另 10 条微服务用例带原因跳过；带 `--with-service` 时 705 条全跑——0.0.81 / 0.0.82 的底座分别是 694 / 704 条；微信运行时下 Playwright 约 26 ~ 33 分钟、整轮 30 分钟上下）。

**底座自带的跳过**：现行底座（Admin 模板 0.0.83 的底座，0.0.84 未动 `e2e/`）没有框架 `test.fixme`——此前按 `test.fixme` 钉住的 D15 ~ D21 回归用例已全部修复转正（`e2e/README.md`「产品缺陷记录」记 D1 ~ D22 全部已修复），框架日后登记新缺陷时才会再出现（记在 `e2e/README.md`「产品缺陷记录」）。没带 `--with-service` 时 10 条微服务用例带原因跳过（微服务域横扫 6 条 + `FLOW-SVC-001 ~ 004`），H5 下另有 3 条仅微信用例（`MP-RT-101 ~ 103`）。它们不是本轮查出的，`thirdnet-fullstack:flow-test` 的编排器在结果附录里给它们打标签、不计入分级；条数随模板版本变，以附录为准。

## 项目自维护（升级永不触碰）

| 位置 | 内容 |
|------|------|
| `e2e/business/` | 项目自己的业务用例。模板带两个占位示例：`sample-business.spec.ts` 与小程序的 `minigram/sample-minigram.spec.ts`（页面对象在 `pages/minigram/SampleLoginPage.ts`），写法见 `e2e/business/README.md`。`business/` 下的 spec 归 `admin` 项目；`business/minigram/**` 按 `playwright.config.ts` 里的注释归 `minigram` 项目，但 `minigram` 项目的 `testMatch` 只认 `minigram/**`、`admin` 又排除了它——示例 `sample-minigram.spec.ts` 目前不被任何项目收集（Admin 模板 0.0.83 的底座如此，配置注释与实际不一致，本次校准已记录）。项目自己往 `business/minigram/` 加小程序用例时同样不会被常规全量跑到，写完用 `npx playwright test --list business/minigram` 核对条数 |
| `e2e/business/permission-matrix.mjs` | **项目的端点登记**（`PROJECT_MATRIX_ROWS`，Admin 模板 0.0.81 起）：权限矩阵的横扫与对账扫的是「框架表 + 这份登记」。新增 / 变更的端点在这里加一行（字段说明在该文件头注释与 `helpers/perm-matrix.d.mts`），不登记则对账用例 `PERM-LEDGER-002` 变红、这个端点也没有任何 401 / 403 断言 |
| `e2e/business/README.md` | 归项目所有：模块前缀表与项目自己的缺陷记录（`PD1`、`PD2`…）写在这里；模板只带写法说明 |
| `e2e/target.json` | 可选：项目自有的覆盖配置。目录覆盖仅 **Admin 模板 0.0.71 及更早**的嵌套布局需要（0.0.72 起底座自动识别上两级的 `frontend/web`、`frontend/minigram`）：写 `{ "webDir": "../../frontend/web", "minigramDir": "../../frontend/minigram" }`（路径相对 Admin 解决方案根；`minigramDir` 仅在该目录存在时写）；以及 `exclude`——项目要跳过的框架用例 glob 列表。归项目所有，升级不覆盖 |

除这几处外，`e2e/` 下全部归模板所有：升级时没改的按模板整体覆盖，改了的按 Conflict 流程合并。`package.json` / `package-lock.json` 可以为业务用例追加 devDependency，升级时按 Conflict 合并。

## 给新模块补用例

1. 读项目内 `e2e/README.md`「写用例的约定」与 `e2e/business/README.md`。
2. 在 `e2e/business/` 新建 `{module}.spec.ts`：每个新增 / 变更的端点至少一条正向用例；带权限串的端点加一条「不授该权限 → 入口不可见」（接口 403 由横扫逐格断言）；有校验规则的字段加负向用例。从端点、权限标注、校验规则推导用例清单的方法、编号规则（`BIZ-<模块>-NNN`）与文件骨架见 `thirdnet-fullstack:flow-test` 的 `references/case-design.md`。
3. 把新增 / 变更的端点登记进 `e2e/business/permission-matrix.mjs`（`PROJECT_MATRIX_ROWS`）；新权限码要定义在菜单 / 按钮上。漏了这两步，全量里的 `PERM-LEDGER-001 / 002` 会红。
4. 跑：由 `thirdnet-fullstack:flow-test` 的编排器执行——先跑子集（`--grep <编号或关键字>`，并点名 `--project=admin` / `--project=minigram`），绿了再跑全量；后台执行、结束后出报告并清理，不在主上下文里手跑 `npm run test:isolated`。只有反复排查单条用例时才直接用 `npm run test:isolated -- <文件> -g <编号>`（见 `e2e/README.md`「跑测试与反复调试单个用例」）。

> 非 ThirdNet 项目没有这套底座，同样走 `thirdnet-fullstack:flow-test`（Python 通道：纯 UI 驱动的 Python 套件）。两条通道由 `detect` 自动识别，不要混用，也不要拿 Python 通道的「测试不直连后端」铁律去评判 `e2e/`。

## 操作日志的时序（快照，2026-12-30 对照 Admin 模板 0.0.86 随包下发的底座）

- 落库：后台任务批量写，`DatabaseOperLogLogger.SleepTime = 30000`——30 秒一批。
- 等待：`helpers/oper-log.ts` 的 `waitForOperLog` 默认上限 35 秒、间隔 2 秒。
- 用例默认超时 30 秒（`playwright.config.ts` 没有顶层 `timeout`，取 Playwright 默认；微信运行时的项目是 120 秒）。

三者叠在一起：等一条操作日志就可能吃掉大半个用例时限，一条用例连等两条以上必超时。这类用例开头 `test.setTimeout`，预算按「等待条数 × 批次周期」放大；写法约定见 [case-design](case-design.md) 第 6 节。数字随模板版本变，升级后以项目内源码为准。
