# 发布标准本地试验台

一套只跑在本机的 Docker 环境，把发布标准整条链路在**真实 Jenkins**（2.541.3）上走一遍：Jenkins 控制器 + SVN 服务 + 构建节点 + 两个目标节点（test-1 / prod-1）+ 两个静态站点 nginx，外加一个微信小程序示例项目（上传到 `miniprogram-ci` 的替身）。所有端口只绑 `127.0.0.1`，Agent 走出站 WebSocket 连 Jenkins，凭据都是本机临时值。

> 边界：目标机只覆盖 `linux-static` 一种 appType，小程序用替身不联网；不碰公司的 Jenkins / SVN / 目标机；Docker / systemd / IIS / Windows 适配器与 Windows 节点不在这里跑。当前框架版本 `2026.12.2`。

## 目录

| 文件 | 作用 |
|---|---|
| `docker-compose.yml`、`agent.Dockerfile`、`svn/`、`nginx/` | 环境定义。test 侧（`test-1` + `nginx-test`）与 prod 侧（`prod-1` + `nginx-prod`）各在一个私有网络里，两个 nginx 都叫 `site`，于是同一份 `healthcheck.url: http://site/` 在两个环境各指各的 nginx；构建节点挂载 `fake-miniprogram-ci/`（替身）到 `/opt/ci-modules` |
| `fake-miniprogram-ci/` | `miniprogram-ci` 的替身包：把收到的参数记到 `/tmp/miniapp-ci-last.json`（密钥只记「存在、大小、sha256」，不记内容），不上传 |
| `lib.sh` | 公共函数：Jenkins 调用封装、Groovy 执行、装插件（从更新站解析依赖闭包 → `POST /pluginManager/install` → 重启 → 核对）、示例项目与小程序项目的生成与导入 |
| `up.sh` | 骨架：起 Jenkins/SVN/nginx → 装插件 → 建用户与令牌 → 切 RBAC → 控制器配置 → 建三个节点 → 起 Agent |
| `up-full.sh` | 完整层：导入框架 SVN（`trunk` + `tags/<版本>`，已存在旧标签时走升级路径）、用 `tool-deploy-standard` 生成 `demo` 静态站与 `demo-miniapp` 小程序并导入、在目标容器执行 `init-target` |
| `pilot.sh` | 整条链路实跑：发布动作只走技能脚本，逐项断言 |
| `timeout-check.sh` | 单独验证「审批等待上限」的机制：1 分钟的替身 Job 挂在 `input` 上没人批准，到点构建被中止、不能再批准；临时 Job 跑完即删 |
| `down.sh` | 收掉试验台（默认连卷一起删；`--keep-volumes` 只停容器） |
| `groovy/` | `up.sh` 用的控制器脚本：建用户与 API Token、角色、控制器配置、建节点 |
| `plugins-ensure.mjs` | 解析插件列表 / 依赖闭包 / 安装状态 |

## 用法

```bash
cd deploy-framework/tests/manual/lab
bash up.sh            # 骨架，到三个节点上线为止（约 5 分钟，第一次要从更新站装插件）
bash up.sh full       # 骨架 + 导入框架标签与示例项目 + 目标机 init-target

# 整条链路（含 Jenkins 侧供给：凭据、运维 Job、审批人名单、框架版本、环境清单、项目 Job、脚本批准），可重复跑
bash pilot.sh            # 全部
bash pilot.sh positive   # 只跑正向
bash pilot.sh negative   # 只跑负向与同级布局（要先跑过 positive）
bash down.sh             # 收掉
```

Jenkins 在 [http://127.0.0.1:18080](http://127.0.0.1:18080)，SVN 在 `svn://127.0.0.1:13690/<仓库>`（宿主）/ `svn://svn:3690/<仓库>`（容器内，账号在 `svn/passwd`）。第一次拉起需要能访问 `updates.jenkins.io`（镜像站偶发失败时 `lib.sh` 会同步再拉一次）。

从干净环境留证：`bash down.sh && bash up.sh full && bash pilot.sh all`，末尾一行是 `==> 结果：通过 N 项，失败 M 项`。2026-12-22 在框架 2026.12.2 上：121 项全部通过；2026-12-24 补入自审白名单后从干净环境重建：136 项全部通过（新增 N1b、N1c 共 15 项）。审批超时的机制另跑 `bash timeout-check.sh`（约 2 分钟，11 项）。停掉正在跑的 `pilot.sh` 时要确认子进程也结束了（Windows 上 Git Bash 的进程树不会跟着停），否则两个 pilot 会同时操作 Jenkins。

账号（令牌在 `.secrets/*.env`，已被 `.gitignore` 排除）：

| 账号 | 角色 / 名单 | 用途 |
|---|---|---|
| `admin` | 管理员 | `tool-jenkins-admin`；负向用例里兼任「同人触发并审批」的触发人（四眼用例与自审白名单用例） |
| `rel-eng` | `release-engineers`；`RELEASE_ENGINEERS` | `tool-jenkins-release` 触发构建 / 部署 / 回滚；prod 回滚的确认人 |
| `rel-approver` | `release-approvers`；`RELEASE_APPROVERS` | 审批人：prod 部署审批、紧急跳过确认（见下面「审批怎么提交」） |
| `lab` | SVN 可写账号 | 导入与提交 |

## pilot.sh 覆盖什么

正向（每一步都是技能脚本 + 断言）：

1. 发布账号探测、工作副本、项目钉的框架版本对齐（重新生成 Jenkinsfile 并提交）
2. 忽略规则 `ignores check → ensure --yes`（属性改动随提交入库）
3. 改动 + `commit plan → commit apply --yes`，拿到修订号（核对 `svn log` 中文不乱码）
4. 按需建发布分支 `branch create --yes`
5. 配置导出 `gen → 填写 → check → handover`（交接单不含值、填写件被忽略）
6. Jenkins 供给：凭据 → 运维 Job → `roles ensure`（角色成员与名单 `RELEASE_ENGINEERS` / `RELEASE_APPROVERS`）→ `globals ensure --set MINIPROGRAM_CI_HOME` → `framework install` → `inventory put` → `doctor`（名单与角色成员一致）→ `jobs apply`
7. 构建（钉修订号、`BUILD_ENV=test`）→ 部署 test → `ops-inspect` 看门槛证据 → 目标机页面
8. 环境无关包：`BUILD_ENV=none`、备注留空也能构建，同一个构建号先发 test 再晋升 prod（同样挂起审批）
9. 同修订号 `BUILD_ENV=prod` 重建 → 部署 prod → `wait` 返回 10 与 `pending-input`
10. 审批：发布账号（不在名单）提交批准被拒；名单里的普通账号提交 → 部署完成 → 构建描述 `approvedBy`、目标机历史记录审批人
11. 再发一版；prod 回滚 Job（发布工程师本人确认，描述记 `confirmedBy`）→ 目标机 `rollback-local.sh` 应急回滚 → test 回滚 Job
12. 小程序：上传密钥录成机密文件凭据（输出不含密钥）→ `jobs apply` 只建 build / upload → `doctor` 查到凭据 → `BUILD_ENV=none` 的构建被拒 → 不传 `BRANCH` 按 Jenkinsfile 默认分支构建 → 上传 test（2 号机器人）→ test 包传 prod 被拒 → `BUILD_ENV=prod` 构建后上传 prod（1 号机器人）；替身收到的 appid / robot、密钥文件 sha256、临时密钥已删、工作区没有残留
13. `log --from r1 --to rN` 发布日志素材

负向与另一种布局：

- N1 同人触发并审批：管理员触发 prod 部署再自己批准 → `四眼原则` 拒绝
- N1b 自审白名单（别的项目）：`globals ensure --set ALLOW_SELF_APPROVE_PROJECTS=not-demo` 后同人触发并审批 → 仍被拒，日志说明该项目不在白名单里
- N1c 自审白名单（本项目）：`ALLOW_SELF_APPROVE_PROJECTS=demo` 后管理员触发并自己批准 → 仍挂起审批、批准后发布完成，构建描述带 `(self-approved)`、日志写自审说明、目标机历史记录审批人是本人；用例末尾把白名单清空
- N2 门槛未过：新修订号只做 prod 构建、没有 test 证据 → `testGate 未通过` 拒绝
- N2b 紧急跳过：`SKIP_TEST_GATE=true` 时发布工程师不能替审批人确认；审批人填原因后再主审批，发布完成，构建描述记 `testGateSkipped by <账号>: <原因>`
- N3 提交被密钥阻断：新目录里放私钥（含小程序上传密钥 `private.<appid>.key`）、`deploy/` 下放生产配置 → `status` 提示、`commit plan` / `commit apply --yes` 都拒绝，修订号不变，输出不含密钥值
- N4 同级目录布局：`status` 自动识别 → 提交 → `Demo.Release-<日期>` 发布分支

## 审批怎么提交（试验台专用辅助）

框架 2026.12.2 起审批人取 Jenkins 全局名单 `RELEASE_APPROVERS`（`input` 的 `submitter` 只认用户名与安全域里的组，不认 role-strategy 的角色），所以试验台用名单里的普通账号 `rel-approver` 提交批准，和管理员无关。`pilot.sh` 里的 `lab_approve` / `lab_proceed_as` 就是干这个的：读 `/job/<job>/<build>/input/` 页面，按表单名（`PROD_APPROVAL`、`SKIP_TEST_GATE`、`ROLLBACK_CONFIRM`）取相对路径的 action，用对应账号的令牌 POST 提交。页面对所有能看构建的账号都渲染表单，账号在不在名单里由服务端在提交时判断。**技能里没有这个动作**：`tool-jenkins-release` 只查询是否挂起、输出地址，真实环境由审批人在页面点击。

## 2026.12.1 在这里发现、已随 2026.12.2 修掉的问题

| # | 现象 | 2026.12.2 的处理 | 现在 |
|---|---|---|---|
| 1 | `REMARK` 留空的构建在 Validate and describe 阶段失败（`RELEASE_REMARK: parameter not set`） | 模板改用 `${RELEASE_REMARK:-}` | 7b 用空备注构建通过 |
| 2 | `BUILD_ENV=none` 的构建包不能部署（`"buildEnv": null` 被 `readJSON` 读成真值） | Pipeline 用 `textOrEmpty()` 归一 `JSONNull` | 7b 同一构建号晋升 prod 通过 |
| 3 | `submitter: 'release-approvers'` 只认用户名或组，角色不算，内置用户库下无人能批准 | 审批人取全局名单 `RELEASE_APPROVERS`，`roles ensure` 随角色成员写入 | 9 名单内普通账号审批通过 |
| 4 | prod 回滚确认的 `input` 没有参数，返回值被解包成用户名，`approval.APPROVED_BY` 抛异常 | `inputField()` 兼容解包后的返回值 | 10b prod 回滚 Job 通过 |
| 5 | 紧急跳过的 `SKIP_TEST_GATE` 表单同样会被解包（按代码推断） | 同上；并给 `input` 加 `id` 与等待上限 | N2b 通过 |
| 6 | `build-time` 前端选 `BUILD_ENV=none` 能产出带开发配置的包，却能部署到任何环境 | 构建时直接失败 | 10c 小程序构建被拒 |
| 7 | Pipeline 的 `parameters` 声明覆盖 Job 上预填的默认值，`BRANCH` 默认分支因此丢失 | 默认分支写进 Jenkinsfile | 10c 不传 `BRANCH` 构建按 Jenkinsfile 默认分支检出；接入自检核对它与清单一致 |
| 8 | 文档缺口：脚本批准只列了 `getBuildCauses`、框架仓库是 `trunk + tags` 布局 | 手册与 Pipeline 注释补齐 | — |

试验台自己也在真实 Jenkins 上修过三处：`globals ensure` 与配置快照要读 `getEnvVars()`（`getEnv()` 在 2.541 返回的是 `List<EnvironmentContributor>`）；机密文件凭据用 REST multipart 返回 200/302 但不会创建，要 POST XML；`getSidsForRole` 返回纯用户名。

## 不覆盖

审批等待上限的时长（主审批 2 小时、跳过确认与回滚确认 30 分钟）没有真的等到过——`timeout-check.sh` 只用 1 分钟的替身 Job 验证了「到点中止、不能再批准」这个机制，没有验证框架 Pipeline 里那两个数值；真实的小程序上传（替身不联网，真实上传需要 AppID、上传密钥与 IP 白名单）；真实目标机上的各适配器与 Windows 节点；公司 Jenkins 与 SVN 的版本、认证、钩子与网络分区；多目标并发与锁竞争；`REQUIRES_TWO_PEOPLE=true` 的回滚双人确认；`nodes register/remove`、`users ensure`、`tokens create`、`backup`、`safe-restart`、`plugins ensure` 这几个命令没有经 `tool-jenkins-admin` 在这里跑过（试验台 `up.sh` / `lib.sh` 用同样的调用各做过一遍）。
