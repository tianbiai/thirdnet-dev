# deploy-framework — 通用前后端发布标准（Jenkins 替代 Octopus）实现

框架版本：`2026.12.3`（见 `VERSION`）。相对 2026.12.2 的变化：构建模板 `templates/project/ci/Jenkinsfile` 改了两处——记录修订号前先 `svn upgrade`（Jenkins 按 Subversion 插件的全局 workspace Format 检出旧格式工作副本时，节点上的 svn 1.9+ 读不了，报 `E155036`）；把分支传给 shell 的 `withEnv` 加 `MSYS_NO_PATHCONV=1`（Windows 构建节点上 Git Bash 会把 `/trunk` 这类分支名改写成 Git 安装目录下的路径）。部署/回滚/上传 Pipeline 与目标侧脚本没有变化。构建模板属于项目层，已接入的项目要按原参数加 `--force` 重新生成 Jenkinsfile（`check-onboarding` 逐行比对模板）。2026-12-24 补入（2026.12.2，不改版本号）：prod 部署审批加可选的自审白名单 `ALLOW_SELF_APPROVE_PROJECTS`（默认关闭，见「Jenkins 侧接线」）；只改了 `pipelines/deploy.Jenkinsfile`，框架 SVN 的主干与 `tags/2026.12.2` 同步更新。相对 2026.12.1 的变化：构建备注留空不再失败；`BUILD_ENV=none` 的环境无关包可以部署；审批人改为按 Jenkins 全局名单 `RELEASE_APPROVERS` / `RELEASE_ENGINEERS` 认人（角色不被 `input` 认可）；prod 回滚与紧急跳过通道可用，审批/确认有等待上限；`frontendConfigMode=build-time` 的组件构建时必须选 `BUILD_ENV`；制品扩展名与 appType 不符时构建失败；构建分支默认值按项目填写；新增小程序 `miniapp-wechat`。

- 设计文档：`docs/superpowers/specs/2026-12-21-通用前后端发布标准-Jenkins替代Octopus-design.md`（已批准）
- 接入与运维手册：`docs/发布标准-接入与运维手册.md`
- Octopus 迁移盘点表：`docs/发布标准-Octopus迁移盘点表.md`

## 目录结构

```
deploy-framework/
├─ VERSION                              框架版本（写入 release.json.frameworkVersion）
├─ README.md
├─ scripts/
│  ├─ common.sh                         Bash 公共库：校验、JSON 取值、锁、状态、历史、健康检查、切换、清理
│  ├─ deploy.sh / rollback.sh / list.sh Linux 调度入口
│  ├─ deploy.ps1 / rollback.ps1 / list.ps1   Windows 调度入口
│  ├─ init-target.sh / init-target.ps1 目标机初始化
│  ├─ write-release-meta.mjs            生成 release.json（两个 sha256；校验制品扩展名与 appType）
│  ├─ validate-project-config.mjs       校验 deploy/project.json
│  ├─ miniapp-upload.mjs                小程序上传（miniprogram-ci 的封装，密钥不进输出）
│  └─ adapters/
│     ├─ linux-static.sh                静态站点
│     ├─ linux-docker.sh                Docker（镜像 tag + compose）
│     ├─ linux-systemd.sh               systemd 服务
│     ├─ windows-common.ps1             PowerShell 公共库
│     ├─ windows-iis.ps1                IIS 站点（AppPool + 目录联接）
│     └─ windows-service.ps1            Windows 服务
├─ tools/rollback-local.sh / .ps1       目标机本地应急回滚（不依赖 Jenkins / Agent）
├─ agent/                               Jenkins inbound agent 安装脚本与 systemd 单元模板
├─ pipelines/                           通用部署 / 回滚 / 上传 Jenkins Pipeline
├─ templates/                           项目构建 Pipeline、deploy/project.json、配置与环境清单示例
└─ tests/                               自动化测试（run.sh 为入口）
```

## 支持的 appType

项目配置在项目 SVN 的 `deploy/project.json`（声明式，随该构建归档并冻结），由 `scripts/validate-project-config.mjs` 在构建时校验，目标侧调度器在部署时再校验一遍。示例见 `templates/project/deploy/project.json`。一个检出根里有多个可发布组件时，每个组件在自己的子目录下各放一份 `deploy/project.json`，由构建 Jenkinsfile 的 `COMPONENT_DIR` 指向（见「Jenkins 侧接线」）。

| appType | 必填字段 | 行为 |
|---|---|---|
| `linux-static` | — | 解包到 `releases/<component>/<build>/`，原子切换 `current` |
| `linux-docker` | `docker.service`、`docker.composeFile`、`docker.imageRepository`、`docker.artifactKind`（`image-tar` / `app-tar`，后者另需 `docker.dockerfile`） | 保证镜像 `<imageRepository>:<build>` 存在（已存在则不重复 load/build），`docker compose up -d --no-deps <service>` |
| `linux-systemd` | `systemd.unit` | 切换 `current` 后 `systemctl restart` |
| `windows-iis` | `windows.appPool` | 解压到版本目录，停 AppPool → 切换目录联接 → 启 AppPool |
| `windows-service` | `windows.serviceName` | 停服务 → 切换目录联接 → 启服务 |
| `miniapp-wechat` | `miniapp.appid` | 没有目标机：上传 Job 在构建节点上解开制品，用官方 `miniprogram-ci` 传成微信小程序的开发版本；`keepReleases`、`healthcheck` 可省略。可选 `miniapp.robots`（test / prod 各用几号 ci 机器人，默认 2 / 1）、`miniapp.credentialId`（上传密钥的 Jenkins 机密文件凭据，默认 `miniapp-upload-<project>-<component>`）、`miniapp.projectPath`（制品根目录不是小程序目录时指出相对目录）、`miniapp.setting`（编译设置，布尔） |

通用字段：`project`、`component`、`frameworkVersion`、`keepReleases`、`healthcheck.{url,command,timeoutSeconds,intervalSeconds}`、`frontendConfigMode`（`null` / `build-time` / `runtime`）。`frontendConfigMode=build-time` 的组件构建时必须选 `BUILD_ENV=test` 或 `prod`。

`project.json` 的硬性规则（构建时校验，不通过不能归档）：

- `project`、`component` 只能是小写字母、数字、`_`、`-`，并以字母或数字开头。它们会成为目标机目录的一部分和 Compose 项目名（`<project>-<env>`）。
- `docker.composeFile`、`docker.dockerfile` 只能是文件名，不能带路径；`imageRepository`、`systemd.unit`、`windows.appPool`、`windows.serviceName` 只接受各自的安全字符集。
- `miniapp.appid` 必须是 `wx` 开头共 18 位；`miniapp.robots.*` 是 1~30 的整数；`miniapp.projectPath` 只能是制品内的相对目录。
- 目标侧 Bash 脚本按**扁平键名**取值（取文件里第一个匹配），所以这些键在 `project.json` 里必须唯一：`project`、`component`、`appType`、`keepReleases`、`url`、`command`、`timeoutSeconds`、`intervalSeconds`、`service`、`composeFile`、`imageRepository`、`artifactKind`、`dockerfile`、`unit`、`appPool`、`serviceName`。其他数据请换键名存放。

## 一次部署做了什么

以 `deploy.sh` / `deploy.ps1` 为准，顺序固定：

1. **校验**：项目/组件/环境名、构建号、`release.json` 的项目/组件/构建号/类型与参数一致、`appType` 在白名单内、部署包里的 `project.json` 与 `release.json` 一致。任何不一致都在动目标机之前拒绝。
2. **完整性**：制品的 sha256 必须与 `release.json.sha256` 一致，否则拒绝；`release.json` 没有 sha256 也拒绝。部署包可以是一个已解包的目录（上游已校验），也可以是归档文件（`.tar.gz` / `.zip`），后者由调度器用 `deployBundleSha256` 校验后解到 `work/<component>/deploy-<build>/`。
3. **加锁**：每个组件一把锁（Linux：`state/.lock-<component>` 目录；Windows：一个以独占方式打开的句柄）。第二个进程会被拒绝并写一条失败历史。
4. **暂存**：新版本先落在 `work/<component>/.stage-<build>.<pid>/`，校验完整后才移入 `releases/`；`releases/` 下不会出现半成品，上一次被打断的暂存目录会在下一次部署开始时清掉。
5. **切换 + 健康检查**：切换后按 `healthcheck` 检查；失败时回到上一版（没有上一版时停掉刚启动的东西、不留 `current`），写一条带原因的失败历史，非 0 退出。
6. **记录与清理**：成功后写 `state/`（当前版本、回退目标）、追加历史、按 `keepReleases` 清理旧版本（当前版本和回退目标永不删除）。

几条值得知道的行为：

- **重复部署当前构建号是安全的**：制品按构建号不可变，所以不会重写正在运行的版本目录或镜像；服务照常重启并做健康检查。**回退目标不会被覆盖成自己**（回滚到当前版本同理）。
- **所有失败都进历史**：只要已经知道目标根目录，任何拒绝或失败都会在 `state/<component>-history.jsonl` 留下一行 `result: failed` 和原因（`"health check failed"`、`"sha256 mismatch for ..."` 等）。
- **首次部署失败不留活的东西**：没有上一版可回退时，Docker 执行 `compose stop`、systemd 执行 `systemctl stop`、IIS / Windows 服务停掉对应池或服务，静态站点移除 `current`。
- **发布目录里带元数据**：`releases/<component>/<build>/release.json` 随版本保留，回滚时据此把 SVN 修订号和框架版本写进历史。
- **一个根目录只服务一个环境**：用 `DEPLOY_ROOT` 指定根目录时，它的最后一段必须等于环境名（如 `/opt/apps/demo/prod`），否则拒绝；确有需要用 `DEPLOY_ALLOW_ANY_ROOT=1` 放行。显式传 `--root` / `-Root` 不受此限。

## 健康检查

- `healthcheck.url`：用 `curl`（Linux）/ `Invoke-WebRequest`（Windows）请求，2xx/3xx 为健康。
- `healthcheck.command`：一段脚本，**退出码 0 为健康**。Linux 经 `bash -c` 执行；Windows 在一个**子 PowerShell** 里执行（EncodedCommand，空格和引号不需要转义）。不要用输出值判断健康与否。
- Windows 之所以用子进程：命令里的 `exit` 若在本进程执行，会直接终止部署脚本并跳过回滚。
- 单次尝试最多 `HEALTH_ATTEMPT_TIMEOUT` 秒（默认 30，环境变量可改），超时按失败处理；`timeoutSeconds` 为 0 表示只试一次，否则重试到总时限。
- 示例：`"command": "curl -fsS http://127.0.0.1:5000/health/ready"`、`"command": "exit 0"`（只做冒烟时）。

## 命令行契约

```text
deploy.sh --project P --component C --env E --build B --artifact FILE --release-json FILE --deploy-bundle DIR_OR_ARCHIVE [--root DIR] [--app-type TYPE]
rollback.sh --project P --component C --env E --build B [--reason TEXT] [--root DIR]
list.sh --project P --component C --env E [--root DIR]
```

```powershell
deploy.ps1 -Project P -Component C -Env E -Build B -Artifact FILE -ReleaseJson FILE -DeployBundle DIR_OR_ARCHIVE [-Root DIR] [-AppType TYPE]
rollback.ps1 -Project P -Component C -Env E -Build B [-Reason TEXT] [-Root DIR]
list.ps1 -Project P -Component C -Env E [-Root DIR]
```

- 目标根目录：Linux `/opt/apps/<project>/<env>`，Windows `C:\Apps\<project>\<env>`。
- 状态文件：`state/<component>-current.json`、`-current.build`、`-prev.build`、`-history.jsonl`。
- 环境配置：`config/app.env`（Docker / systemd 读取），权限 600，不随发布覆盖。
- 应急回滚：`<root>/tools/rollback-local.sh`（或 `.ps1`），默认回到 `prev.build`，可指定 `--build` / `-Build`。

## 框架层、项目层与版本

- **框架层（本目录，运维受控）**：Pipeline、适配器、公共库、Agent 与应急脚本。以 SVN 标签发布：`<框架 SVN>/tags/<YYYY.MM.N>`。
- **项目层（项目 SVN）**：`ci/Jenkinsfile`（构建 Pipeline）、`deploy/project.json`、`deploy/runtime/*`。项目库不放可执行部署逻辑。
- **多组件同库**：一个检出根里有多个可发布组件时，每个组件在自己的子目录下放 `deploy/project.json`（及自己的 `deploy/runtime/*`），各有一份构建 Jenkinsfile；见「Jenkins 侧接线」。
- **接入清单**：项目可放 `ci/release-manifest.json`（项目、组件、SVN 地址、默认分支、Job 名与各 Jenkinsfile 路径），供发布工具创建 Jenkins Job 时读取；不进部署包。
- **版本钉死**：`project.json.frameworkVersion` 决定构建检出哪个框架标签；该版本写进 `release.json.frameworkVersion`。部署 Pipeline 从 `FRAMEWORK_ROOT/<frameworkVersion>` 取框架脚本，随制品下发到目标节点执行——旧构建始终用它自己的框架版本。
- **控制器一侧的目录**（`FRAMEWORK_ROOT`，默认 `/opt/ci/deploy-framework`）：`<version>/`（各版本框架）、`inventory/<project>/<env>.json`（环境目标清单）、`state/test-gate/`（测试门槛证据）。
- **回滚与应急**：走目标机上 `init-target` 安装的运行时（`<root>/tools/framework`）。框架升级后对目标机重新执行一次 `init-target` 即可刷新。

## Jenkins 侧接线

| Job | Pipeline | 说明 |
|---|---|---|
| `<project>-<component>-build` | 项目 SVN `ci/Jenkinsfile`（来自 `templates/project/ci/Jenkinsfile`） | 只构建、测试、打包、生成 `release.json` 并归档；`project`/`component`/`appType`/`frameworkVersion` 取自 `deploy/project.json`，框架从 `FRAMEWORK_SVN_URL/tags/<frameworkVersion>` 检出；构建命令可写一行 `build/version.txt` 作为 `release.json.version`（可选，没有则留空） |
| `<project>-<component>-deploy` | `pipelines/deploy.Jenkinsfile` | 取归档 → 校验 → 测试门槛 → prod 审批（默认四眼） → 逐目标部署 → 为成功的 test 部署留证据 |
| `<project>-<component>-rollback` | `pipelines/rollback.Jenkinsfile` | 用目标机上的运行时回滚到历史构建号 |
| `<project>-<component>-upload`（仅 `miniapp-wechat`，没有 deploy / rollback） | `pipelines/upload.Jenkinsfile` | 核对归档完整性 → 在构建节点解开制品 → 用凭据绑定的上传密钥调用 `miniprogram-ci` 上传；不设审批、不走测试门槛（上传只产生开发版本） |

- **多组件同库**：构建 Jenkinsfile `environment` 里的 `COMPONENT_DIR` 指出本组件在检出根下的子目录（空 = 检出根就是组件，单组件项目不用管）。它是 `environment` 里项目要填的第 5 个值，其余 4 个是 `PROJECT_SVN_URL`、`FRAMEWORK_SVN_URL`、`SVN_CREDENTIALS_ID`、`PROJECT_BUILD_COMMANDS`；此外 `BRANCH` 参数的默认值也按项目布局填写（Pipeline 头部的 `parameters` 声明在 Job 第一次运行后会覆盖 Jenkins 里预填的默认值）。`deploy/project.json` 从 `COMPONENT_DIR` 下读取，部署包里装的是该组件 `deploy/` 的内容；构建命令仍在检出根执行。根组件用 `ci/Jenkinsfile`，其余组件各用一份 `ci/Jenkinsfile.<component>`（Job 的 Script Path 指过去），每个组件仍是三个 Job（小程序是 build 与 upload 两个）。

- **必需插件**：Pipeline、Subversion、Copy Artifact、Lockable Resources、Pipeline Utility Steps（`readJSON`、`findFiles`）、Credentials Binding、Role-based Authorization Strategy。
- **脚本批准**：取触发人用的 `currentBuild.getBuildCauses('hudson.model.Cause$UserIdCause')` 与序列化目标清单用的 `groovy.json.JsonOutput.toJson`，在非管理员保存 Pipeline 时需要管理员批准。部署 Job 首次运行被沙箱拒绝属于预期：签名要先运行一次才会进入待批准列表，先跑一次，看到待批准后执行 `tool-jenkins-admin approvals approve --yes`，再重试。
- **Copy Artifact 授权**：Copy Artifact 1.44 起默认校验权限，构建 Job 需要授权部署 Job（小程序是上传 Job）复制制品。
- **参数**：构建 Job `BRANCH`/`REVISION`/`BUILD_ENV`/`REMARK`；部署 Job `PROJECT`/`COMPONENT`/`ENV`/`BUILD_NUMBER`/`TARGETS`/`REMARK`/`SKIP_TEST_GATE`；回滚 Job `PROJECT`/`COMPONENT`/`ENV`/`BUILD_NUMBER`/`REASON`；上传 Job `PROJECT`/`COMPONENT`/`ENV`/`BUILD_NUMBER`/`REMARK`。
- **审批人**：`input` 的 `submitter` 只认 Jenkins 用户名和安全域里的组，不认角色策略里的角色，所以审批人来自 Jenkins 全局变量 `RELEASE_APPROVERS`（逗号分隔的账号），prod 回滚的确认人是 `RELEASE_ENGINEERS` 与 `RELEASE_APPROVERS` 的并集；名单没配置时 prod 部署 / 回滚直接失败，不放行。身份由 `submitterParameter` 返回，与构建原因里的触发人相同时拒绝（四眼）。审批与确认有等待上限：正式发布 2 小时、紧急跳过与回滚确认 30 分钟。可选的自审白名单（2026.12.2 补入）：Jenkins 全局变量 `ALLOW_SELF_APPROVE_PROJECTS`（逗号分隔的项目名）里列出的项目，允许正式发布的触发人本人审批——仍要在页面点批准，审批人仍须在名单里，构建描述带 `(self-approved)`、日志写一行自审说明；变量没配置或项目不在其中时四眼不变。默认不配置；列入项目属于审批规则的变更，须经运维评审。
- **小程序上传密钥**：Jenkins「机密文件」凭据，只在 `withCredentials` 里以临时文件出现；上传脚本从 `MINIPROGRAM_CI_HOME`（其 `node_modules` 里有 `miniprogram-ci`）、Node 的常规解析路径、全局安装目录依次查找 `miniprogram-ci`。
- **测试门槛**：证据 `GATE_DIR/<project>/<component>/<build>.test-ok`（默认 `FRAMEWORK_ROOT/state/test-gate/...`）。环境无关制品认同一构建号；构建时配置的前端（`release.json.buildEnv=prod`）认分支 + SVN 修订号都相同的证据；环境清单顶层登记 `testGateWaiver`（原因，运维批准）视为通过。都不满足时只能由审批人走 `SKIP_TEST_GATE`。
- **TARGETS**：留空发该环境全部目标；填写的名字必须都在该环境清单里，否则在 Prepare 阶段直接失败。
- **传值方式**：Jenkins 参数和 `release.json` 的值只经环境变量（`REL_*`、`DEPLOY_*`）传给目标脚本，不拼进 shell / PowerShell 文本。
- **网络场景**：部署 Pipeline 按目标机上的 inbound agent 实现（Jenkins 能否主动连到目标机都适用）。只能 SSH/WinRM 推送、或目标机只能拉取的场景，需要在同一套目标侧脚本上补充承载方式；离线拷贝 + 人工校验 + 本地执行 `deploy.sh`/`deploy.ps1` 现在就可用。
- **构建节点**的完整准备清单见接入与运维手册 §2.1：Java 17（Agent）、`svn` 命令行（1.9+）、`node`、`tar`、`sh`；Windows 构建节点另需 Git for Windows；.NET 项目另需 .NET SDK，并把 NuGet 源配到 **Agent 账号**的 `~/.nuget/NuGet/NuGet.Config`（内网 HTTP 源带 `allowInsecureConnections`，地址向发布管理员索取）。`FRAMEWORK_ROOT`、`inventory`、`state/test-gate` 所在的节点由 `CONTROLLER_AGENT_LABEL` 指定（默认 `built-in`）。接入时建的节点设为「只运行标签匹配的 Job」（Exclusive），控制器上不带节点约束的老 Job 才不会被派到新节点上失败。

## 安装与升级

```bash
# 目标机初始化（Linux）
bash scripts/init-target.sh --project <project> --env <test|prod> [--root /opt/apps/<project>/<env>]
# 目标机初始化（Windows）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\init-target.ps1 -Project <project> -Env <env> [-Root C:\Apps\<project>\<env>]

# 安装 Jenkins inbound agent（Linux，systemd，默认以系统账号 jenkins-agent 运行；--dry-run 只打印）
sudo bash agent/install-linux-agent.sh --jenkins-url <url> --node-name <node> --secret-file <file> [--user NAME]
# 安装 Jenkins inbound agent（Windows，WinSW；-WhatIf 只打印，secret 以 *** 显示）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File agent\install-windows-agent.ps1 -JenkinsUrl <url> -NodeName <node> -SecretFile <file> [-ServiceAccount NAME -ServicePassword ...] -WhatIf
```

框架升级：打新的 SVN 标签并修改 `VERSION`，把该版本放到控制器 `FRAMEWORK_ROOT/<新版本>/`（旧版本保留），项目改 `deploy/project.json` 的 `frameworkVersion` 后重新构建。

## 测试

```bash
bash deploy-framework/tests/run.sh
```

依次运行 `tests/test-*.sh`、`tests/*.test.mjs`（`node --test`）和可用的 PowerShell（优先 `pwsh`，不可用时回退 `powershell.exe`）下的 `tests/test-*.ps1`。测试全部使用临时目录和命令桩（`docker`、`systemctl`），不碰真实的 Docker、IIS、服务或系统目录；Windows 的 AppPool / 服务动作在 `DEPLOY_TEST_MODE=1` 下只记录到日志。健康检查在 Windows 上会真实启动子 PowerShell，与生产一致。

需要：Bash 5（Git Bash / Linux）、Node.js、Windows PowerShell 5.1 或 PowerShell 7。在 Git Bash 下单个文件可能需要一分钟（进程启动开销），Linux 上快得多。

### 本地试验台（真实 Jenkins）

`tests/manual/lab/` 是一套只跑在本机 Docker 里的环境（Jenkins 2.541.3 + SVN 服务 + 构建节点 + 两个目标节点 + nginx），`bash tests/manual/lab/pilot.sh` 把构建 → 测试 → 审批 → 正式 → 回滚整条链路在真实 Jenkins 上实际执行一遍（`linux-static` 一种目标机 appType，加小程序上传），并带负向用例（四眼、自审白名单、测试门槛、紧急跳过通道、密钥文件阻断）。审批由名单里的普通账号提交，与真实环境走同一条路径。用法、覆盖范围与不覆盖的内容见 `tests/manual/lab/README.md`。**改过 Pipeline 后必跑一遍**：自动化测试只做静态检查，拦不住运行时问题（2026.12.1 的四处缺陷都是它暴露的）。

### 未在本机验证

以下是这套自动化测试覆盖不到、需要在试点（真实 Linux 服务器、真实 Jenkins）上确认的：

- **Windows 构建节点上的两处修复（2026.12.3）**：Git Bash 的路径改写（分支名 `/trunk` 被改写成 Git 安装目录下的路径）与 Jenkins 检出旧格式工作副本后 `svn upgrade` 的兼容性，都来自共享 Jenkins 上的实际运行，本地试验台是 Linux 节点、按新格式检出，复现不了。前者靠模板里固定的 `MSYS_NO_PATHCONV=1`，后者靠 `svn upgrade` 尽力升级——升级后 Subversion 插件（SVNKit）下次更新工作副本是否正常，取决于插件版本，试点时在 Windows 构建节点上确认一次；若插件拒绝升级后的工作副本，删掉该 Job 的工作区让它重新检出即可，不需要改 Pipeline。
- **符号链接切换路径**：`current` 的“新建临时软链再改名”分支只在真实 Linux 上执行；Git Bash 没有符号链接权限，本机跑的是“先复制到临时目录再换入”的降级分支。
- **真实的 Docker / systemd / IIS / Windows 服务 / WinSW / appcmd** 行为，包括停 AppPool 时文件占用、目录联接改名在真实 IIS 下的表现。
- **Jenkins Pipeline 的运行时行为**：`submitterParameter` 返回审批人、`getBuildCauses('...UserIdCause')` 取触发人及其脚本批准、`agent { label "${...}" }` 表达式、`stash`/`unstash`、`copyArtifacts`（含制品复制授权）、锁与测试门槛证据、按名单审批、自审白名单、prod 回滚确认、紧急跳过、`BUILD_ENV=none` 的包晋升、小程序上传 Pipeline，都已在本地试验台的真实 Jenkins 上按 `linux-static` 跑通（见 `tests/manual/lab/README.md`）。仍待确认的：审批等待上限只验证了机制（试验台 `timeout-check.sh` 用 1 分钟的替身 Job 确认到点中止、不能再批准），Pipeline 里的 2 小时 / 30 分钟时长本身没有等到过；多目标并发抢锁；Windows 节点分支。自动化测试本身仍只做关键约定的静态检查和括号配平，不编译或执行 Groovy。
- **真实的小程序上传**：试验台用的是 `miniprogram-ci` 的替身（不联网），只验证了凭据绑定、解包、参数与留痕。真实上传需要一个小程序的 AppID 与上传密钥，尚未执行过；`privateKeyPath` 之外是否支持直接传密钥内容也没有核实，所以按官方文档的密钥文件方式实现。
- 挂起健康命令的超时分支只在 Linux（GNU `timeout`）上测过；Windows 的子进程超时靠 `WaitForExit` 实现，未在本机触发过。
