# Jenkins 发布端点与核实结果（2026-12-22，Jenkins 2.541.3 试验台）

> 何时读：改 `jenkins.sh` 或排障前核对端点。只记录已实测的行为，没测的标「待验证」。

## 发布用端点

| 操作 | 端点 / 方式 | 核实结果与注意 |
|---|---|---|
| 探测 | `GET /api/json`（看响应头 `X-Jenkins`）、`GET /whoAmI/api/json` | API Token 走 HTTP Basic，免 CSRF crumb；`whoAmI` 返回 `name` 与 `anonymous` |
| 触发带参构建 | `POST /job/<job>/buildWithParameters`，表单 `K=V` | 返回 201，响应头 `Location: …/queue/item/<id>/`；**Job 没有参数时返回 400 `… is not parameterized`**，要改用 `POST /job/<job>/build` |
| 中文参数值 | 表单先按 UTF-8 百分号编码再 `--data` 发出 | Git Bash 把命令行参数交给 `curl.exe` 时转成本地代码页（GBK），`--data-urlencode "REMARK=中文"` 发出去的是 GBK 字节，Jenkins 解码后全是 U+FFFD（实测） |
| 队列 | `GET /queue/item/<id>/api/json?tree=executable[number],cancelled` | 带 `[]` 的 tree 查询 curl 要加 `-g`；`executable` 出现即已开始构建 |
| 构建状态 | `GET /job/<job>/<n>/api/json?tree=building,result,url,displayName`、`…/lastBuild/api/json` | `result` 在结束后才有值；从没构建过的 Job `lastBuild` 返回 404 |
| 构建参数 | 同上，`actions[parameters[name,value]]` | 用于核对这次实际用的参数 |
| 构建描述 | 同上，`description` | 部署 Job 记 `approvedBy=<账号>`（自审时带 `(self-approved)`）、`testGateSkipped by <账号>: <原因>`，回滚 Job 记 `confirmedBy=<账号>`，上传 Job 记 `uploaded appid=… robot=… version=…` |
| 控制台日志 | `GET /job/<job>/<n>/consoleText` | 纯文本；失败原因在末尾的 `ERROR:` 行 |
| 归档的 release.json | `GET /job/<job>/<n>/artifact/build/release-<n>.json/*view*/` | 核对 `svnRevision`、`buildEnv`、`version`、两个 sha256 |
| 删除/停止构建 | 未实现 | 本技能不提供 |

## 审批（input）相关——只读，用于判断是否挂起

| 操作 | 端点 / 方式 | 核实结果与注意 |
|---|---|---|
| 是否挂起 | `GET /job/<job>/<n>/input/` | 有待处理的 input 时返回 200，页面有批准表单（字段 `name="proceed"`）；否则 404。`api/json` 里的 `InputAction` 不暴露任何字段，不能靠它判断 |
| 表单结构 | `<form method="post" name="<表单id>" action="<表单id>/submit">`，**action 是相对路径**；有参数时字段 `name=<参数名>`、`value=<值>`，按钮 `proceed`/`abort` | 表单 id 固定为 `SKIP_TEST_GATE`（带 `SKIP_REASON`）、`PROD_APPROVAL`（带 `APPROVAL_REASON`）、`ROLLBACK_CONFIRM`（无参数）；按 `name="<表单id>"` 找表单 |
| 谁能看到表单 | — | 页面对所有能看该构建的账号都渲染表单（不在名单里的账号也看得到）；账号在不在名单里由服务端在提交时判断，所以不能靠「有没有表单」判断某人能否审批 |
| 服务端判定 | `InputStepExecution.canSettle` | 管理员（`Jenkins.ADMINISTER`）直接放行；否则 `submitter` 列表只和**当前用户名**、`Authentication.getAuthorities()` 里的**组**比对。role-strategy 的角色不是组（`AuthorizationStrategy.getGroups()` 只有 `authenticated`），所以框架把 Jenkins 全局变量 `RELEASE_APPROVERS` 里的账号名单传给 `submitter` |
| 非提交人提交 | — | 400 `You need to be <名单> to submit this.`（实测发布账号 `rel-eng` 提交 `PROD_APPROVAL` / `SKIP_TEST_GATE` 被拒） |
| 超时 | — | Pipeline 里 `input` 外包了 `timeout`（主审批 2 小时，跳过确认与回滚确认 30 分钟）；超时后构建以中止结束（`wait` 返回 2）。试验台用 1 分钟的替身 Job 实测过这个机制：中止后 `/input/` 可能仍返回 200 但没有 `name="proceed"` 表单，`pending-input` 报「没有待审批输入」。框架里的两个时长本身没有等到过 |

本技能**不提交**批准：试验台为了跑通链路用过的提交方式（`POST /job/<job>/<build>/input/<表单id>/submit`，结构化表单 `json={"parameter":{"name":…,"value":…}}` 加 `proceed=Proceed`；不带参数也要带 `json={}`，缺 `proceed` 会被当成拒绝并记为 `Rejected by <用户>`）只记录在试验台 `pilot.sh` 里，真实环境由审批人在页面点击。

## 首次运行 deploy Pipeline 会遇到的事

| 现象 | 原因 | 处理 |
|---|---|---|
| `RejectedAccessException: Scripts not permitted to use staticMethod groovy.json.JsonOutput toJson` | Pipeline 从 SVN 加载后在沙箱里运行，需要管理员批准脚本签名 | `tool-jenkins-admin approvals approve --yes`（默认只放行 `JsonOutput toJson` 与 `getBuildCauses`/`getCause`） |
| `E160013: File not found … '/pipelines/deploy.Jenkinsfile'` | deploy/rollback/upload Job 的 SCM 指向了框架仓库根，而框架仓库是 `trunk + tags` 布局 | manifest 的 `pipelineSvnUrl` 指向 `<frameworkSvnUrl>/trunk`，重新 `jobs apply` |
| `PROJECT 只能是小写字母、数字、'_'、'-'` | Job 运行后 Pipeline 的 `parameters` 声明覆盖了预填的默认值，`PROJECT` 变成空串 | `trigger` 强制显式传参 |
| `未配置审批人名单：请在 Jenkins 全局属性里设置 RELEASE_APPROVERS…` | Jenkins 没配 `RELEASE_APPROVERS`（框架 2026.12.2 起名单缺失直接失败，不会变成谁都能批） | 管理员跑 `tool-jenkins-admin roles ensure --approver-user <账号> --yes` |
| `四眼原则：正式发布的触发人（<账号>）不能同时是审批人（该项目不在 ALLOW_SELF_APPROVE_PROJECTS 白名单中）` | 触发人与审批人是同一人，且项目不在自审白名单里 | 换一位名单里的账号审批；项目确需同人触发并审批的，经运维评审后由管理员 `globals ensure --set ALLOW_SELF_APPROVE_PROJECTS=<项目,项目> --yes` 列入白名单 |
| `框架版本 2026.12.x 不在 /opt/ci/deploy-framework 下` | 项目钉的框架版本没装到控制器 | `tool-jenkins-admin framework install --version <v> …` |
| `upload Pipeline 只用于 appType=miniapp-wechat 的制品` | 对普通组件触发了 upload Job | 普通组件走 deploy Job |
| `构建时配置的前端 buildEnv=test 不能上传到 ENV=prod` | 拿 test 构建上传正式环境 | 用同修订号 `BUILD_ENV=prod` 的构建 |

2026.12.1 时期的两个问题在 2026.12.2 已修，升级后的项目不会再遇到：`REMARK` 留空报 `RELEASE_REMARK: parameter not set`（模板改用 `${RELEASE_REMARK:-}`）；`BUILD_ENV=none` 的包报 `buildEnv=null 不能部署到 ENV=…`（Pipeline 把 `readJSON` 读出的 `JSONNull` 归一成空串）。
