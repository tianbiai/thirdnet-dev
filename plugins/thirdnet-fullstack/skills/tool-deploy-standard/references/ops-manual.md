# 通用前后端发布标准 — 接入与运维手册

配套设计：`docs/superpowers/specs/2026-12-21-通用前后端发布标准-Jenkins替代Octopus-design.md`（已批准）
实现与命令参考：`deploy-framework/README.md`
Octopus 迁移盘点表：`docs/发布标准-Octopus迁移盘点表.md`

## 1. 范围与角色

- 适用：使用 SVN + Jenkins 的项目，目标以 Linux + Docker 为主、少量 Windows 服务器；包含 Jenkins 可直连与只能目标机出站访问 Jenkins 的混合网络。微信小程序（`miniapp-wechat`）不走目标机，由上传 Job 传成开发版本（§2.7）。
- 角色：开发（提交源码、维护 `deploy/project.json` 与构建 Pipeline）、运维/Jenkins 管理员（受控框架目录、inventory、目标机初始化、Agent、权限、凭据、备份）、发布工程师（角色与名单 `release-engineers`）、发布审批人（角色与名单 `release-approvers`）。

## 2. 新项目接入（一次性）

### 2.1 复制项目模板

从 `deploy-framework/templates/` 复制到项目 SVN：

1. `templates/project/ci/Jenkinsfile` → `<project>/ci/Jenkinsfile`。改 `environment` 里的 5 个值——`PROJECT_SVN_URL`（项目 SVN 地址）、`FRAMEWORK_SVN_URL`（框架 SVN 地址）、`SVN_CREDENTIALS_ID`（只读凭据 ID，需同时能读项目 SVN 与框架 SVN）、`PROJECT_BUILD_COMMANDS`（编译、测试、打包命令；默认值 `REPLACE_ME` 不替换会直接失败）、`COMPONENT_DIR`（多组件同库时本组件在检出根下的相对子目录，空 = 检出根就是组件；单组件项目保持空）——以及 `BRANCH` 参数的默认值（项目的默认分支，trunk 布局是 `/trunk`，同级目录布局是 `/<Project>`）和 `agent { label 'build' }` 的构建节点标签。`project` / `component` / `appType` / `frameworkVersion` 不在 Jenkinsfile 里手抄，全部取自 `deploy/project.json`。以上由 `tool-deploy-standard` 的脚手架一次替换并自检，不要手工改其他行。
   - **Pipeline 头部的 `parameters` 声明会在 Job 第一次运行后覆盖 Jenkins 里预填的参数默认值**，所以在 Job 配置页改默认值没有用；要改默认分支就改 Jenkinsfile 里的 `BRANCH` 默认值，发布工具一律显式传参。
   - 多组件同库：每个组件在自己的子目录下放一份 `deploy/project.json`（及自己的 `deploy/runtime/*`），`deploy/` 随部署包下发的是该组件目录下的 `deploy/`；`PROJECT_BUILD_COMMANDS` 仍在检出根执行，产出 `build/<component>-<build>.*` 与 `build/deploy-<build>.*`。根组件用 `ci/Jenkinsfile`，其余组件各用一份 `ci/Jenkinsfile.<component>`（Job 的 Script Path 指过去）。项目可放 `ci/release-manifest.json`（项目、组件、SVN 地址、默认分支、Job 名与 Jenkinsfile 路径），供发布工具创建 Job 时读取，不进部署包。
   - 构建输出约定：应用制品 `build/<component>-<build>.tar.gz`（`linux-static`、`linux-systemd`、`linux-docker` 的 `app-tar` 与小程序 `miniapp-wechat`）、`build/<component>-<build>.tar`（`linux-docker` 的 `image-tar`，即 `docker save` 的输出）或 `build/<component>-<build>.zip`（Windows 两类）；部署包 `build/deploy-<build>.tar.gz`（Linux 目标与小程序）或 `.zip`（Windows 目标），内容是仓库 `deploy/` 目录的**内容**：压缩包根目录直接是 `project.json`，不要再套一层 `deploy/`。扩展名与 appType 不符（比如 Linux 目标给了 `.zip`）时构建直接失败，不会等到目标机解包才报。
   - 可选：构建命令写出 `build/version.txt`（一行版本号），它会进 `release.json` 的 `version`；小程序上传时用它当版本号。
   - 制品内容约定：`linux-static` 根目录含 `index.html`；`linux-systemd` 解包后顶层不能为空；`windows-iis` 根目录含 `index.html` 或 `web.config`；`windows-service` 顶层至少有一个文件；`linux-docker` 的 `image-tar` 是镜像 tag 为 `<docker.imageRepository>:<构建号>` 的 `docker save` 输出（`docker load` 后按这个 tag 找镜像），`app-tar` 是应用构建上下文的 `.tar.gz`，目标机用 `deploy/<docker.dockerfile>` 构建并打同一 tag。
   - `PROJECT_BUILD_COMMANDS` 必须在打包前完成测试；测试或校验失败以非 0 退出。
   - `frontendConfigMode=build-time` 的组件构建时必须选 `BUILD_ENV=test` 或 `prod`：选 `none` 的构建直接失败，避免带着开发/测试配置的包被发到任何环境。
   - 构建节点准备清单（每种构建节点装一次，以运行 Jenkins Agent 的账号验证）：
     | 项 | 用途 | 说明 |
     |---|---|---|
     | Java 17 | Jenkins Agent 进程 | 与控制器版本匹配的 JDK（Agent 自带 JRE 也可） |
     | `svn` 命令行 | 记录实际检出的修订号 | 1.9+，要支持 `svn info --show-item` |
     | `node` | 框架脚本（校验 `project.json`、生成 `release.json`） | 建议 20 以上 |
     | `tar` | 打包应用制品与部署包 | Linux 节点通常自带 |
     | `sh` | Pipeline 的 `sh` 步骤 | POSIX shell |
     | Git for Windows | **仅 Windows 构建节点** | 提供 `sh`、`tar`；Pipeline 已关闭 Git Bash 的路径改写，分支名不会被改成盘符路径 |
     | .NET SDK | **仅 .NET 项目** | 版本按项目要求；NuGet 源要配到 **Agent 账号**的 `~/.nuget/NuGet/NuGet.Config`（Jenkins 以 Agent 账号还原，配在管理员账号下不生效）。内网 HTTP 源需带 `allowInsecureConnections`，地址向发布管理员索取 |
     | 项目的构建工具 | 编译、测试、打包 | 如 `docker`、`npm`，由 `PROJECT_BUILD_COMMANDS` 决定 |
   - 构建所需的框架脚本按 `deploy/project.json` 的 `frameworkVersion` 从 `FRAMEWORK_SVN_URL/tags/<frameworkVersion>` 检出；框架发布 = 打对应标签，旧标签不要删除。
2. `templates/project/deploy/project.json` → `<project>/deploy/project.json`，按类型填写（字段与硬性规则见 `deploy-framework/README.md`）；提交前本地校验：
   ```bash
   node deploy-framework/scripts/validate-project-config.mjs <project>/deploy/project.json
   ```
3. `templates/project/deploy/runtime/docker-compose.yml.example` → 项目 `deploy/docker-compose.yml`（Docker 项目），按需修改端口/卷/健康检查。
4. `templates/project/deploy/README.md` → 项目 `deploy/README.md`，补充发布顺序、数据库迁移说明。
5. `templates/project/config/app.env.example`、`config.json.example` 作为目标机配置参考（不复制真实值到仓库）。

### 2.2 选择网络场景并准备目标机

对照设计 §10.2：

| 场景 | Jenkins→目标 | 目标→Jenkins | 做法 |
|---|---|---|---|
| 1（首选） | 可达或不可达 | 443 可达 | 目标机安装 inbound agent（WebSocket），Pipeline 在 agent 上本地执行 `deploy.sh`/`deploy.ps1` |
| 2 | 可达 | 不可达 | Jenkins 网络内部署节点经 SSH/WinRM 推送并执行目标侧脚本；目标机不装 agent |
| 3 | 不可达 | 网络区可达 Jenkins | 目标网络区一台中转机装 inbound agent，内网 SSH/WinRM 到区内目标 |
| 4 | 可达或不可达 | 可达 | `pull-deploy` 降级：目标机定时/手动拉取 Jenkins 归档制品并校验 sha256 后执行本地脚本 |
| 5 | 不可达 | 不可达 | 离线介质拷贝制品 + `release.json`，人工校验后本地执行部署脚本 |

本次交付的 Pipeline 按场景 1（目标机上的 inbound agent）实现；场景 2–5 的承载方式见设计 §10，需要时在同一套目标侧脚本上补充。

目标机初始化（Linux/Windows，幂等）：

```bash
bash deploy-framework/scripts/init-target.sh --project <project> --env <test|prod> [--root /opt/apps/<project>/<env>]
powershell.exe -NoProfile -ExecutionPolicy Bypass -File deploy-framework\scripts\init-target.ps1 -Project <project> -Env <env> [-Root C:\Apps\<project>\<env>]
```

初始化创建 `config/ incoming/ work/ releases/ data/ logs/ state/` 与 `tools/`（框架运行时 + `rollback-local`），不覆盖已有 `config/app.env`。

目标机前置条件（部署脚本在目标机上以 Agent 账号执行）：

| 项 | Linux | Windows |
|---|---|---|
| 基础工具 | Bash 4+、coreutils（含 `sha256sum`）、`tar`、`curl`；部署包是 `.zip` 时还要 `unzip`；有 GNU `timeout` 时健康命令超时会被强制截断（没有也能跑，只告警） | PowerShell 5.1+（系统自带）、`Expand-Archive`（制品是 `.zip`）、`tar.exe`（仅部署包为 `.tar.gz` 时需要，Windows 10 1803+/Server 2019+ 自带）、`cmd.exe` 的 `mklink /J`（系统自带，切换 `current` 目录联接用） |
| 按 appType | `linux-docker`：Docker Engine + Compose v2（`docker compose` 子命令）<br>`linux-systemd`：systemd 及运维预先建好的 unit（见 §2.4） | `windows-iis`：IIS 与 `appcmd.exe`<br>`windows-service`：目标 Windows 服务已注册 |
| 目录权限 | Agent 账号能读写目标根目录（`init-target` 通常以 root 执行，之后把根目录交给 Agent 账号，如 `chown -R jenkins-agent:jenkins-agent /opt/apps/<project>/<env>`） | Agent 服务账号能读写目标根目录（授予修改权限） |
| 额外权限 | `linux-docker`：Agent 账号能执行 `docker`（加入 `docker` 组，或配置受限的 sudo）<br>`linux-systemd`：Agent 账号能 `systemctl restart <unit>`（该 unit 的受限 polkit 规则或 sudo 规则） | 服务账号能停止/启动对应 AppPool（`appcmd`）或 Windows 服务，通常需要管理员权限 |

### 2.3 安装 Jenkins inbound agent

- Linux（systemd，`--dry-run` 只打印生成的 unit，不输出 secret）：
  ```bash
  sudo bash deploy-framework/agent/install-linux-agent.sh \
    --jenkins-url https://jenkins.example/ --node-name deploy-prod-1 \
    --secret-file /root/jenkins-agent-secret
  ```
  目标机需预装 Java（`--java` 可指定路径），脚本还用到 `curl`（下载 `agent.jar`）、`systemctl` 与 `useradd`（账号不存在时创建）。脚本会下载 `agent.jar`、创建系统账号并写 unit；默认以系统账号 `jenkins-agent` 运行（`--user` / `--group` 可改），不以 root 运行。该账号必须能读写目标根目录 `/opt/apps/<project>/<env>`，按 appType 还需要 docker / systemctl 权限（见 §2.2 表）。
- Windows（WinSW，`-WhatIf` 只打印，secret 以 `***` 显示）：
  ```powershell
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File deploy-framework\agent\install-windows-agent.ps1 `
    -JenkinsUrl https://jenkins.example/ -NodeName deploy-win-1 -SecretFile C:\temp\secret.txt `
    -ServiceAccount <专用服务账号> -ServicePassword <密码> -WhatIf
  ```
  目标机需预装 Java，并事先准备好 `WinSW.exe`（用 `-WinSwPath` 指定，或放到默认的 `C:\jenkins-agent\WinSW.exe`）；脚本会下载 `agent.jar`。不传 `-ServiceAccount` 时以 LocalSystem 运行，能跑但不满足最小权限；生产请给专用账号。生成的 WinSW 配置文件含 secret，脚本会把它限制为仅 Administrators 与 SYSTEM 可读。
- Agent 节点标签：Pipeline 按 inventory 的 `agentLabel` 选节点（惯例 `agent=deploy && target=<目标名>`）；inventory 的 `os` 字段（`linux`/`windows`）决定在目标上执行 `deploy.sh` 还是 `deploy.ps1`，Pipeline 不读取 `os=` 之类的标签。Agent 仅需出站访问 Jenkins 的 HTTPS（通常 443），不需要 Jenkins 入站访问目标机，也不需要打开 50000 端口。
- 框架升级后，对每台目标机重新执行一次 `init-target`：Jenkins 部署用的是随制品下发的框架版本，而**回滚**用的是目标机上 `init-target` 安装的运行时。

### 2.4 目标机配置

在目标机创建 `config/app.env`（Linux）或等价配置（Windows 服务环境变量/IIS 配置/IIS 独立 JSON）：

- 从当前运行环境抄录正式配置值，补齐 `templates/project/config/app.env.example` 列出的键；文件权限 Linux `600`；**密钥不进 SVN/Jenkins/制品**。
- 发布流程里的各环境填写件与配置交接单由 `tool-config-export` 从 `deploy/.env.example` 生成在 `config/env/<env>/`（已被忽略，不进 SVN），由人在编辑器里填写、运维拷到目标机 `config/app.env`；交接单只列键名、必填/敏感/沿用标注与填写状态，不含任何值（见 `flow-release`）。
- 沿用存量加密密钥（如各宿主的加密密钥、JWT 签名密钥、手机号加密密钥等配置项），避免存量密文无法解密。
- Docker 项目把 compose 文件放在仓库 `deploy/docker-compose.yml`（随部署包下发，`project.json` 的 `docker.composeFile` 写文件名）；compose 里用模板给定的 `${DEPLOY_IMAGE}`、`${DEPLOY_CONFIG_DIR}/app.env`、`${DEPLOY_ROOT}`；目标机覆盖配置放 `config/` 并在 compose 中引用 `${DEPLOY_CONFIG_DIR}`。
- `linux-systemd` 目标：运维预先创建并 enable 该服务的 unit，让它指向版本目录和配置，例如 `WorkingDirectory=<root>/releases/<component>/current`、`EnvironmentFile=<root>/config/app.env`（或 `EnvironmentFile=-...` 允许缺省）。框架只切换 `current` 并 `systemctl restart <unit>`，不会修改 unit 文件。
- 运行时配置前端（`frontendConfigMode=runtime`）：前端配置放目标机 `config/config.json`（示例见 `templates/project/config/config.json.example`），由项目自己的静态服务器/应用读取；不要打进制品，也不要塞进 `config/app.env`。
- **一个目标根目录只有一份 `config/app.env`**：同一个项目的多个组件（`COMPONENT_DIR`）部署到同一个 `<root>` 时共用这一份配置。需要各自独立配置的组件，目前的做法是拆成不同的 `project`（各自的 `deploy/project.json` 用不同的 `project` 名，目标根目录随之分开）。

### 2.5 运维受控目录

在 Prepare 阶段所在的节点（`CONTROLLER_AGENT_LABEL`，默认 `built-in` 即控制器）维护一个根目录 `FRAMEWORK_ROOT`（默认 `/opt/ci/deploy-framework`）。下面这些名字都是 Jenkins 全局环境变量（Manage Jenkins → System → Global properties → Environment variables），不设则用默认值：`FRAMEWORK_ROOT`、`CONTROLLER_AGENT_LABEL`、`INVENTORY_ROOT`、`GATE_DIR`、`REQUIRES_TWO_PEOPLE`。`FRAMEWORK_ROOT` 必须对 Jenkins 进程可写（测试门槛证据写在这里）。

另有两份**必须配置**的全局变量（§2.6）：`RELEASE_APPROVERS`（审批人名单）、`RELEASE_ENGINEERS`（发布工程师名单），都是逗号分隔的 Jenkins 账号；小程序项目另见 §2.7 的 `MINIPROGRAM_CI_HOME`；可选的自审白名单 `ALLOW_SELF_APPROVE_PROJECTS` 见 §2.6。

```text
FRAMEWORK_ROOT/
├─ <frameworkVersion>/                     每个版本的框架层（内容 = SVN tags/<frameworkVersion>），旧版本必须保留
├─ inventory/<project>/<env>.json          环境目标清单（实时读取，不随构建冻结）
└─ state/test-gate/<project>/<component>/  测试门槛证据 <build>.test-ok（成功的 test 部署自动写入）
```

- 环境目标清单结构见 `templates/inventory/env.json.example`：`targets[]` 每项有 `name`、`agentLabel`、`os`（`linux`/`windows`），可选 `root`（目标根目录不是默认的 `/opt/apps/<project>/<env>` 或 `C:\Apps\<project>\<env>` 时才填，且要与目标机 `init-target` 的 `--root` 一致）。
- 没有测试环境的项目：在 prod 环境清单**顶层**加 `testGateWaiver`（值为原因，需运维批准，例如 `"testGateWaiver": "该组件无测试环境，经运维批准"`）。部署 Job 会放行测试门槛并在审批消息里显示 `passed (testGateWaiver: <原因>)`；审批人仍需审批。
- `inventory` 与 `state/test-gate` 可用 `INVENTORY_ROOT`、`GATE_DIR` 单独指到别处。
- 部署 Job 在 `FRAMEWORK_ROOT/<release.json 的 frameworkVersion>` 下取框架脚本；构建钉死了哪个版本，就必须有哪个版本的目录，否则拒绝部署。
- **发布/升级框架版本**：给框架 SVN 主干打标签 `tags/<YYYY.MM.N>`（该目录的 `VERSION` 文件内容必须与标签一致），把标签内容放到控制器 `FRAMEWORK_ROOT/<YYYY.MM.N>/`，保留旧版本目录；项目改 `deploy/project.json` 的 `frameworkVersion` 后**重新构建**再部署。构建 Pipeline 模板（`ci/Jenkinsfile`）属于项目层、存在项目 SVN 里，不随框架标签更新：升级版本时用 `tool-deploy-standard` 按原参数加 `--force` 重新生成（它会覆盖写过的 `deploy/README.md` 与手改过的 `deploy/project.json`，先备份），否则 `check-onboarding` 的模板比对会报错，构建侧的修复也不生效。已部署的旧构建重新部署时仍按自己 `release.json` 的 `frameworkVersion` 取框架脚本；回滚用的是目标机上 `init-target` 安装的运行时（不按构建的版本），所以框架升级后要对目标机重跑一次 `init-target` 刷新本地回滚运行时（见 §2.3）。
- **2026.12.2 → 2026.12.3 的变化**（升级后留意）：构建模板 `ci/Jenkinsfile` 改了两处——记录修订号前先 `svn upgrade`（Jenkins 按 Subversion 插件的全局 workspace Format 检出旧格式工作副本时，节点上的 svn 1.9+ 读不了，报 `E155036`）；把分支传给 shell 的 `withEnv` 加 `MSYS_NO_PATHCONV=1`（Windows 构建节点上 Git Bash 会把 `/trunk` 这类分支名改写成 Git 安装目录下的路径，写进 `release.json` 与测试门槛证据）。部署/回滚/上传 Pipeline 与目标侧脚本没有变化。**构建模板属于项目层**：已接入的项目要按原参数加 `--force` 重新生成 Jenkinsfile（`check-onboarding` 逐行比对模板，不重新生成会报与模板不一致），提交后重新构建才用上。
- **2026.12.2 的补入（2026-12-24，不改版本号）**：prod 部署审批加可选的自审白名单 `ALLOW_SELF_APPROVE_PROJECTS`（§2.6），默认关闭，不配置时规则不变。只改了 `pipelines/deploy.Jenkinsfile`：部署 Job 的 Pipeline 来自主干，所有项目马上可用，不需要重新构建；目标侧脚本与构建模板没有变化，项目不必动 `frameworkVersion`。框架 SVN 的主干与 `tags/2026.12.2` 已同步更新。
- **2026.12.1 → 2026.12.2 的变化**（升级后留意）：构建备注留空不再失败；`BUILD_ENV=none` 的环境无关包可以部署；审批人改为按全局名单 `RELEASE_APPROVERS` 认人（§2.6）；prod 回滚 Job 与紧急跳过通道可用，审批与确认有等待上限；`frontendConfigMode=build-time` 的组件构建时必须选 `BUILD_ENV`；制品扩展名与 appType 不符时构建失败；构建分支的默认值写进 Jenkinsfile；新增小程序 `miniapp-wechat`（§2.7）。部署/回滚/上传 Job 的 Pipeline 来自框架 SVN **主干**，所有项目马上生效；构建模板的修复与 `miniapp-upload.mjs` 这类新脚本，要项目把钉的版本升到 2026.12.2、重新生成 Jenkinsfile 并重新构建才用上。

### 2.6 Jenkins 作业与权限

必需插件：Pipeline、Subversion（各 Job 的 Jenkinsfile 都在 SVN 里）、Copy Artifact、Lockable Resources、Pipeline Utility Steps（`readJSON`、`findFiles`）、Credentials Binding（`withCredentials`，小程序上传密钥）、Role-based Authorization Strategy（RBAC）。

创建 Pipeline Job（Job 名必须按下表的命名，部署/上传 Job 按 `<project>-<component>-build` 这个 Job 名去复制制品；Pipeline 定义用 “Pipeline script from SCM”，指向对应的 SVN 路径和 Jenkinsfile）：

| Job | Pipeline 来源 | 参数 | 作用 |
|---|---|---|---|
| `<project>-<component>-build` | 项目 SVN `ci/Jenkinsfile` | `BRANCH`、`REVISION`、`BUILD_ENV`（`none`/`test`/`prod`）、`REMARK` | 检出、测试、打包、生成 `release.json` + 两个 sha256、归档 |
| `<project>-<component>-deploy` | 框架 SVN 主干 `pipelines/deploy.Jenkinsfile` | `PROJECT`、`COMPONENT`、`ENV`（test/prod）、`BUILD_NUMBER`、`TARGETS`、`REMARK`、`SKIP_TEST_GATE` | 取归档、校验、测试门槛、prod 审批（默认四眼）、逐目标执行 `deploy.sh`/`deploy.ps1` |
| `<project>-<component>-rollback` | 框架 SVN 主干 `pipelines/rollback.Jenkinsfile` | `PROJECT`、`COMPONENT`、`ENV`、`BUILD_NUMBER`（历史构建）、`REASON`（必填） | 回滚到历史构建号并健康检查 |
| `<project>-<component>-upload`（仅 `miniapp-wechat`，没有 deploy / rollback） | 框架 SVN 主干 `pipelines/upload.Jenkinsfile` | `PROJECT`、`COMPONENT`、`ENV`、`BUILD_NUMBER`、`REMARK` | 核对归档、在构建节点解开制品、用上传密钥上传为小程序开发版本 |

一次性配置：

- **哪些东西按版本钉死**：构建 Job 的 Jenkinsfile 来自项目 SVN（`ci/Jenkinsfile`）；部署/回滚/上传 Job 的 Jenkinsfile 来自框架 SVN 的 `pipelines/`，每次运行读 SVN 上当前版本，不按 `frameworkVersion` 钉死（改它会影响所有项目，需运维评审）。框架仓库是 `trunk + tags` 布局：这些 Job 的 SCM 地址指向 `trunk`（Script Path 是 `pipelines/<名字>.Jenkinsfile`）；指向仓库根会报 `E160013: '/pipelines/...' path not found`。按 `frameworkVersion` 钉死的是目标侧脚本：部署时从 `FRAMEWORK_ROOT/<version>/` 取，随制品下发到目标节点执行。
- **脚本批准**：Pipeline 用 `currentBuild.getBuildCauses('hudson.model.Cause$UserIdCause')` 取触发人、用 `groovy.json.JsonOutput.toJson` 把目标清单序列化成 JSON。若启用了脚本安全且这些方法尚未批准，首次运行会在构建日志里提示待批准（In-process Script Approval），由管理员放行；批准前相关 Job 直接失败，不会静默放行四眼校验。**部署 Job 首次运行被沙箱拒绝属于预期**：签名要先运行一次才会进入待批准列表，所以做法是先跑一次、看到待批准后执行 `tool-jenkins-admin approvals approve --yes`（默认只放行框架用到的这两类签名），再重试。
- **Copy Artifact 权限**：自 Copy Artifact 1.44 起默认按「生产模式」校验权限，部署/上传 Job 复制构建 Job 的归档时会检查。任选一种方式授权：在构建 Job 的配置页里指定允许复制制品的 Job（填 `<project>-<component>-deploy` 或 `-upload`）；或在构建 Job 的 Jenkinsfile 里加 `options { copyArtifactPermission('<project>-<component>-deploy') }`；或让构建以对构建 Job 有读权限的用户身份运行（「Authenticated」组有 job/read 权限时不受限）。未配置时部署 Job 的 Prepare 阶段会报 `Unable to find project for artifact copy: <project>-<component>-build`。
- **节点**：构建节点标签 `build`；目标节点标签 `agent=deploy && target=<目标名>`；部署/回滚 Job 的 Prepare 阶段（以及部署 Job 的记录证据阶段）跑在 `CONTROLLER_AGENT_LABEL` 指定的节点上（默认 `built-in` 控制器）；上传 Job 在 `MINIAPP_UPLOAD_AGENT_LABEL` 指定的节点上解包与上传（默认 `build`）。**接入时建的节点一律设为「只运行标签匹配的 Job」（Exclusive）**：Jenkins 的调度是「Job 没有节点约束就可以在任一节点上跑」，控制器上若有不带标签的老 Job，它们会被派到任何新加的普通（Normal）节点上，因为缺少老 Job 需要的环境而失败；设为 Exclusive 后节点只接带匹配标签的 Job，本标准的 Job 都带标签，不受影响。`tool-jenkins-admin nodes register` 默认就建 Exclusive 节点，确有共享需要时加 `--allow-shared`。

权限（RBAC + 名单）：以下角色需在 Jenkins 里自行建立并分配（框架不创建角色）：`developers` 只能构建；`test-deployers` 可发 test；`release-engineers` 可触发 test/prod 与回滚；`release-approvers` 可审批 prod 部署；运维/管理员管理节点、凭据、受控框架目录与备份。

**审批人按名单认人，不按角色。** Jenkins `input` 的 `submitter` 只和**用户名**或安全域里的**组**比对，Role-based Authorization Strategy 的角色不是组（用 Jenkins 自带用户库时也没有组），所以写成 `release-approvers` 不会有人匹配得上。发布 Pipeline 因此从 Jenkins 全局变量读名单：

| 全局变量 | 用途 | 谁维护 |
|---|---|---|
| `RELEASE_APPROVERS` | 正式发布审批人、紧急跳过门槛的确认人；prod 部署没配这份名单会直接失败，不会挂起审批 | 运维（`tool-jenkins-admin` 的 `roles ensure --approver-user …` 同时更新角色与名单） |
| `RELEASE_ENGINEERS` | 与审批人名单一起构成 prod 回滚的确认人 | 运维（`roles ensure --release-user …`） |
| `ALLOW_SELF_APPROVE_PROJECTS`（可选） | 自审白名单：列出的项目（逗号分隔的项目名）允许正式发布的触发人本人审批；没配置时所有项目都是四眼 | 运维（`globals ensure --set ALLOW_SELF_APPROVE_PROJECTS=<项目,…> --yes`；列入项目须经评审） |

名单里的账号还必须是角色 `release-approvers`（或 `release-engineers`）的成员，否则没有 Job 权限、打不开审批页；`doctor` 会比对两处是否一致。接了 LDAP/AD 后名单里可以直接填组名，Pipeline 不用改。prod 部署审批要求四眼（触发人 ≠ 审批人）。唯一的例外是自审白名单：项目列在 Jenkins 全局变量 `ALLOW_SELF_APPROVE_PROJECTS`（逗号分隔的项目名）里时，允许触发人本人审批——仍要在页面点批准，审批人仍须在 `RELEASE_APPROVERS` 里，构建描述带 `(self-approved)`、日志写一行自审说明；变量没配置或项目不在其中时规则不变。白名单默认不配置，要给某个项目开属于审批规则的变更，须经运维评审，名单尽量短并定期复核；prod 回滚需要确认但允许触发人本人确认（设置 `REQUIRES_TWO_PEOPLE=true` 可收紧为双人）。审批与确认都有等待上限：正式发布 2 小时、紧急跳过与回滚确认 30 分钟，超时按未批准中止构建（「到点中止、不能再批准」在本地试验台用 1 分钟的替身 Job 验证过；这两个时长本身没有实际等到过，试点时验证一次）。以上插件、凭据、角色、名单、节点、各 Job、框架版本与环境清单的创建/核对可由 `tool-jenkins-admin` 自动化（写操作先展示计划与差异、确认后执行，审批仍只在 Jenkins 页面由人点击）。

### 2.7 微信小程序（`appType=miniapp-wechat`）

小程序没有目标机：“发布”是用微信官方的 `miniprogram-ci` 把构建产物上传为**开发版本**；之后的「选为体验版」「提交审核」「发布」由项目管理员在微信公众平台完成（官方 CI 没有提审和发布接口）。

1. **项目侧**：`deploy/project.json` 的 `appType` 为 `miniapp-wechat`，`miniapp.appid` 填小程序 AppID（不是密钥，可以入库）；可选 `miniapp.robots`（`test` / `prod` 各用几号 ci 机器人，默认 test 用 2、prod 用 1）、`miniapp.credentialId`（上传密钥的 Jenkins 凭据 ID，默认 `miniapp-upload-<project>-<component>`）、`miniapp.projectPath`（制品根目录不是小程序目录时指出 `project.config.json` 所在的相对目录）。构建命令产出 `.tar.gz`，根目录有 `project.config.json`、`app.json`。小程序通常声明 `frontendConfigMode=build-time`，按环境分别构建。
2. **项目负责人**：在微信公众平台「管理 › 开发管理 › 开发设置 › 小程序代码上传」生成并下载**代码上传密钥**（`private.<appid>.key`），并把 Jenkins 构建节点的出口 IP 加进 **IP 白名单**（官方建议开启白名单）。密钥交给运维录入 Jenkins 凭据，**不进 SVN、不进聊天记录、不进日志**。
3. **运维**（`tool-jenkins-admin`，写操作先出计划、`--yes` 才执行）：
   - `credentials ensure-secret-file --id miniapp-upload-<project>-<component> --file <密钥文件路径> --yes`：把上传密钥存成 Jenkins「机密文件」凭据（内容由文件读入，不经过命令行参数，不回显）。
   - `globals ensure --set MINIPROGRAM_CI_HOME=<装有 miniprogram-ci 的目录> --yes`：上传脚本从这里找 `miniprogram-ci`（其 `node_modules` 里有它）。
   - `jobs apply --manifest <project>/ci/release-manifest.json --yes`：按 manifest 生成 build 与 upload 两个 Job。

   构建节点需要有 `node`、`tar`，并安装官方 `miniprogram-ci`（在该节点 `npm install -g miniprogram-ci`，或装到单独目录后用 `MINIPROGRAM_CI_HOME` 指过去），并且能访问微信的服务器（走代理时按 `miniprogram-ci` 的代理配置设置）。
4. **上传**：Jenkins → `<project>-<component>-upload` → `ENV`、`BUILD_NUMBER` → Build。上传 Job 核对归档完整性、解开制品与部署包，读取 `project.json` 里的 AppID，用凭据绑定的临时密钥文件调用 `miniprogram-ci`；构建描述记录 AppID、机器人编号与版本号。**上传不设审批、不走测试门槛**——它只产生一个开发版本，不影响线上用户；真正决定上线的是公众平台里的提审与发布。`ENV` 必须与构建时的 `BUILD_ENV` 一致（test 的包不能上传到 prod）。Jenkins 侧没有回滚：线上版本出问题用公众平台的版本回退，或重新上传旧版本。

## 3. 日常发布流程

发布在本标准之外由全栈流程的第 8 环节 `flow-release` 编排：SVN 提交与按需建发布分支见 `tool-svn-release`，按环境配置交接见 `tool-config-export`，Jenkins 触发/轮询/状态见 `tool-jenkins-release`；下文是这些工具实际执行的步骤与人工判断点。

1. **构建**：Jenkins → `<project>-<component>-build` → 填 `BRANCH`、`REVISION`（默认 HEAD）、`REMARK`（可空）；仅构建时配置前端按目标环境选择 `BUILD_ENV=test` 或 `prod`，其他组件保持 `none` → Build。确认 `release.json` 中 `svnRevision` 为实际修订号、`frameworkVersion` 为预期版本、`sha256` 与 `deployBundleSha256` 都存在。
2. **部署测试**：Jenkins → `<project>-<component>-deploy` → `ENV=test`、`BUILD_NUMBER=<构建号>`、`REMARK` → Build。验证健康检查、业务功能与日志。所选目标全部成功后，Job 在 `FRAMEWORK_ROOT/state/test-gate/<project>/<component>/` 留下 `<构建号>.test-ok`（记录构建地址、操作人、分支、修订号）——这就是测试门槛的证据。（`TARGETS` 只发部分目标时，只要这次部署成功同样会写证据：门槛按构建号或源码判定，不区分目标。）
3. **审批并部署正式**：
   - 环境无关后端/静态站点/运行时配置前端：`ENV=prod`，`BUILD_NUMBER` 填**同一个构建号**（不重新打包）。
   - 构建时配置前端（`frontendConfigMode=build-time`）：先用 `BUILD_ENV=prod` 重新构建，再 `ENV=prod` 填该 prod 构建号。门槛按**分支 + SVN 修订号**认定：同一分支同一修订号的 test 构建已部署成功即视为已测试。构建时选了 `BUILD_ENV` 的构建（`release.json.buildEnv` 非空）只能部署到同名环境，否则部署 Job 拒绝。
   - 点击 Build 后，Job 先核对**测试门槛**，再提示审批；审批人必须是名单 `RELEASE_APPROVERS` 里的账号，身份由 `input` 的 `submitterParameter` 返回，与触发人相同则拒绝（项目列在自审白名单 `ALLOW_SELF_APPROVE_PROJECTS` 里时允许本人审批，构建描述带 `(self-approved)`，见 §2.6）。审批消息里显示门槛依据（`passed (build N)`、`passed (test build M (branch@rev))` 或 `passed (testGateWaiver: 原因)`）。定时等自动触发的构建没有触发人，此时只要求审批人在名单里。
   - 紧急跳过：`SKIP_TEST_GATE=true` 时多一步由审批人（同样要在名单里）填写原因的确认，谁跳过的、为什么都写入构建描述和目标机历史（`testGateSkipped by <账号>: <原因>`），随后的审批消息显示 `testGate: skipped`，事后必须补测。
4. **多目标**：`TARGETS` 留空发该环境全部目标；填写逗号分隔目标名可只发部分机器（灰度/修复）。填的名字必须都在该环境清单里，否则在动任何目标机之前直接报错（`TARGETS 中的目标不在 ... 环境清单`）。逐台顺序发布，任一目标失败停止后续目标，失败机器自动回滚上一版，Job 标红。
5. **发布后验收**：健康检查、关键页面/接口、日志、目标机 `state/<component>-history.jsonl`（含 `operator`、`approver`、`reason`、`result`）。
6. **只改配置**：目标机 `config/app.env` 修改后重新执行一次部署（同构建号或新构建号）使配置生效；配置不随发布覆盖。
7. **小程序**：构建（`BUILD_ENV=test` 或 `prod`）→ `<project>-<component>-upload`（`ENV` 与构建时一致）→ 构建描述出现 `uploaded appid=… robot=… version=…` → 项目管理员在微信公众平台把该开发版本选为体验版、提交审核并发布。

## 4. 回滚

### 4.1 Jenkins 回滚 Job（首选）

1. 在目标机上执行 `<root>/tools/framework/scripts/list.sh --project <p> --component <c> --env <e>`（Windows 用 `tools\framework\scripts\list.ps1`）查看当前/上一版与历史记录；要回滚的构建号也可以在 Jenkins 构建历史里找（`list.sh` 读的是目标机的 `state/` 目录，在别的机器上跑看不到数据）。
2. Jenkins → `<project>-<component>-rollback` → `ENV`、`BUILD_NUMBER=<历史构建号>`、`REASON`（必填）→ Build。
3. prod 需确认（确认人是名单 `RELEASE_ENGINEERS` 与 `RELEASE_APPROVERS` 里的账号，默认允许触发人本人，30 分钟内未确认按未确认中止），随后在目标机上执行 `init-target` 安装的运行时 `<root>/tools/framework/scripts/rollback.sh`（或 `rollback.ps1`）：校验目标构建存在且完整 → 切换 → 健康检查 → 失败时切回原版本 → 写历史。完成后检查日志并按验收项抽检。
4. 回滚 Job 回滚的是**全部**目标（没有 `TARGETS` 参数），与应急回滚一样不依赖 Jenkins 归档，只要求目标机上还保留着那个版本的目录（`linux-docker` 还需要本机仍保留镜像 `<imageRepository>:<build>`、该构建的 compose 文件与 `config/app.env`）。

回滚只回滚制品/镜像/静态目录，**不回滚数据库 schema**；含数据库迁移的版本回滚前确认数据库备份与兼容性。

### 4.2 本地应急回滚（不经过 Jenkins/Agent）

Jenkins 控制器或 Agent 不可用时，在目标机上执行（脚本只操作本机上的目录与 Docker/systemd 服务；目标根目录不是默认值时加 `--root` / `-Root`）：

```bash
/opt/apps/<project>/<env>/tools/rollback-local.sh --project <p> --env <env> --component <c>
# 可选：--build <目标构建号> --reason <原因> [--root <目标根目录>]
```

```powershell
C:\Apps\<project>\<env>\tools\rollback-local.ps1 -Project <p> -Component <c> -Env <env>
# 可选：-Build <目标构建号> -Reason <原因> [-Root <目标根目录>]
```

不带构建号时回滚到 `state/<component>-prev.build`；无上一版时报错且不改动当前版本。恢复后补记发布记录并核对状态。

## 5. 应急与 Jenkins 备份

- Jenkins 是构建历史、审批记录与归档制品的权威来源，必须纳入备份：定期备份 `JENKINS_HOME`（Job 配置、节点/凭据、构建记录、主密钥）与构建归档制品。`FRAMEWORK_ROOT`（各版本框架、inventory、测试门槛证据）一并备份；证据丢失只影响门槛（重新部署 test 即可重建）。

```bash
# 示例：备份 JENKINS_HOME 与归档制品（路径按现场替换）
STAMP=$(date +%Y%m%d-%H%M%S)
sudo tar -czf /opt/backup/jenkins-home-$STAMP.tar.gz -C <JENKINS_HOME> .
# 归档制品按其保留策略单独备份（至少一份离线副本）
```

- 每季度做一次恢复演练与无 Jenkins 场景演练：
  1. 在一个演练目录恢复 Jenkins 备份（或使用测试 Jenkins），确认 Job 配置/凭据/归档可读。
  2. 在演练目标机模拟 Jenkins/Agent 不可用，执行 `rollback-local` 验证可切回上一版并写历史。
  3. 记录演练结果与耗时。
- Agent 离线不影响运行中的服务；控制器故障时不要盲目重新发布，先按备份恢复 Jenkins，或用本地应急脚本先恢复业务后补记发布记录并核对状态。
- 发布前确认目标机保留当前与上一可用版本；禁止清理到没有回滚目标。

## 6. 常见故障排查

| 现象 | 排查/处理 |
|---|---|
| Agent 离线 | 目标机服务是否运行、Java 版本、出站 443/HTTPS 到 Jenkins、代理/证书、节点 secret 是否失效、节点标签是否匹配 inventory 的 `agentLabel` |
| 部署 Job 取不到归档 | 构建归档是否被清理（保留份数）、Copy Artifact Job 名/构建号、制品复制授权（§2.6）；检查 `release.json` 与 `artifact`/`deployBundle` 文件名 |
| 部署 Job 提示待脚本批准 | 管理员在「In-process Script Approval」放行 `getBuildCauses` 与 `JsonOutput.toJson` 调用（§2.6）；`tool-jenkins-admin approvals approve` 默认只放行这两类框架签名 |
| 部署 Job 报“框架版本 X 不在 FRAMEWORK_ROOT 下” | 把该版本的框架目录（SVN `tags/X` 的内容）放到 `FRAMEWORK_ROOT/X/`；旧版本的目录不要删 |
| testGate 未通过（prod） | 确认同一构建号（构建时配置前端：同一分支 + 修订号）的 test 部署 Job 已成功；在 `FRAMEWORK_ROOT/state/test-gate/<project>/<component>/` 查看证据文件；没有测试环境的项目看 prod 环境清单顶层是否登记了 `testGateWaiver`。确属紧急时由审批人走 `SKIP_TEST_GATE=true` 并填写原因 |
| 部署 Job 报 `TARGETS 中的目标不在 ... 环境清单` | `TARGETS` 里的名字必须与 `inventory/<project>/<env>.json` 的 `targets[].name` 完全一致；留空则部署全部目标 |
| 构建报 `请把 environment.PROJECT_BUILD_COMMANDS 替换为...` | 没改模板占位符（§2.1） |
| 构建报 `框架标签 ... 的 VERSION 是 ...` 或找不到框架标签 | 检查框架 SVN 的 `tags/<frameworkVersion>` 目录存在，且其中的 `VERSION` 文件等于标签名 |
| 构建报 `svn: E155036: ... please upgrade the working copy`（记录修订号阶段） | 构建节点上的 svn 1.9+ 读不了 Jenkins 检出的旧格式工作副本。2026.12.3 起模板会在取修订号前先 `svn upgrade`；仍报这个错说明项目的 `ci/Jenkinsfile` 还是旧模板，按 §2.5 重新生成 |
| `release.json` 或构建描述里的分支是 Git 安装目录下的路径（如 `C:/Program Files/Git/trunk`） | Windows 构建节点上 Git Bash 把以 `/` 开头的分支名改写成了本机路径。2026.12.3 起模板在传分支的 `withEnv` 里设了 `MSYS_NO_PATHCONV=1`；仍出现说明 `ci/Jenkinsfile` 还是旧模板，按 §2.5 重新生成 |
| 四眼原则拒绝 | 触发人与审批人是同一人；换一位名单 `RELEASE_APPROVERS` 里的账号审批。项目确需同一个人触发并审批的，经评审后由管理员 `globals ensure --set ALLOW_SELF_APPROVE_PROJECTS=<项目,…> --yes` 列入白名单（§2.6） |
| prod 部署报「未配置审批人名单」或审批页提示 `You need to be <账号> to submit this` | 前者是 Jenkins 全局变量 `RELEASE_APPROVERS` 没设；后者是提交人不在名单里。名单由运维用 `roles ensure --approver-user …` 维护（§2.6）；名单里的账号还要是角色 `release-approvers` 的成员才打得开审批页 |
| 审批一直没人处理 | 正式发布 2 小时、紧急跳过与回滚确认 30 分钟后构建自动中止（按未批准处理），重新触发即可 |
| 构建报 `frontendConfigMode=build-time` 必须选 `BUILD_ENV` | 构建时注入环境差异的前端不能选 `none`；按目标环境选 `test` 或 `prod` 重新构建 |
| 构建报制品或部署包的扩展名不符 | Linux 目标与小程序要 `.tar.gz`（`image-tar` 是 `.tar`），Windows 目标要 `.zip`；改 `PROJECT_BUILD_COMMANDS` 的打包命令（§2.1） |
| 小程序上传失败 | 构建描述与日志里有 `miniprogram-ci` 的错误：`invalid ip` 是构建节点出口 IP 不在小程序后台白名单；密钥无效或已重置时由项目负责人重新下载、运维用 `credentials ensure-secret-file --update` 替换；找不到 `miniprogram-ci` 时安装它或设置 `MINIPROGRAM_CI_HOME`（§2.7） |
| 无法获取审批人身份 / 无法确定触发人 | `input` 未返回 `APPROVED_BY`，或构建原因里取不到用户。属于需要在试点上确认的 Jenkins 版本行为（见 README「未在本机验证」），在此之前不要放宽 |
| 部署 Job 提示 `buildEnv=… 不能部署到 ENV=…` | 构建时选的 `BUILD_ENV` 与目标环境不一致；按目标环境重新构建。`buildEnv=null` 的环境无关包可以发到任何环境（2026.12.2 起） |
| sha256 校验失败 | 重新下载/重新构建；检查传输是否二进制完整；检查是否使用了正确构建的归档 |
| `deployment already in progress` | 同一组件有另一个部署/回滚在进行，或上一次进程被杀后锁未释放。Linux 删除 `state/.lock-<component>` 目录前先确认没有 deploy 进程在跑；Windows 的锁随进程结束自动释放 |
| `DEPLOY_ROOT` 与环境不一致 | 用环境变量指定根目录时，最后一段必须是环境名；确实需要例外时设 `DEPLOY_ALLOW_ANY_ROOT=1`（明确知道自己在做什么） |
| 健康检查失败 | 看服务/容器日志，确认 `config/app.env` 必需键齐全与权限、端口/网络、数据库可达、时区；脚本应已自动回滚上一版并标红 Job。健康命令以退出码为准（0 = 健康），单次尝试超过 `HEALTH_ATTEMPT_TIMEOUT` 秒按失败处理 |
| 部署报 `missing config file: .../config/app.env` | 目标机尚未创建 `config/app.env`（§2.4）；Docker 项目必须存在该文件（可先建空文件，权限 600） |
| systemd 目标报 `systemctl restart failed` | Agent 账号没有重启该 unit 的权限（§2.2），或 unit 名不对/未 enable |
| 部署报 `artifact is not a static site` / `not an IIS site` | 制品内容不符合约定（§2.1）：静态站与 IIS 制品根目录需有 `index.html`（IIS 可用 `web.config` 代替） |
| 回滚失败 | 目标构建是否仍在保留期；本地无制品时从 Jenkins 归档按原构建号重新下载/重新部署；检查健康检查命令本身是否可用 |
| Docker 镜像加载/构建失败 | Registry 地址与凭据、架构（arm64/amd64）、基础镜像是否预置、磁盘空间；`docker load` 失败时检查 tar 是否完整 |
| 静态站旧页面/404 | 检查 `releases/<component>/current` 软链或 IIS 物理路径指向、nginx root、浏览器缓存；确认入口文件存在 |
| Windows 文件被占用/权限不足 | 停 AppPool/服务释放锁；确认服务账号对 `releases`、`data` 目录权限；使用目录联接切换而非覆盖运行中目录 |
| 配置被覆盖/丢失 | 发布脚本不写 `config/`；从备份恢复；确认 `.env` 权限 600 |
| 目标机磁盘满 | 清理旧构建归档、Jenkins 归档保留策略、`incoming/`、`work/` 临时目录、旧镜像；确认当前/上一版未被清理 |

## 7. 安全与权限清单

- [ ] 密钥/连接串/证书不进 SVN、构建产物、`release.json`、Jenkins Job 配置、命令日志或工单明文。
- [ ] 目标机 `config/app.env` 权限 600；Windows 配置仅部署服务账号与管理员可读。
- [ ] Jenkins 账号强认证；RBAC 区分 `developers`、`test-deployers`、`release-engineers`、`release-approvers`；审批人名单 `RELEASE_APPROVERS` 与角色成员一致；prod 部署四眼（自审白名单 `ALLOW_SELF_APPROVE_PROJECTS` 只列经评审的项目，或保持不配置）。
- [ ] 小程序上传密钥只存 Jenkins「机密文件」凭据，不进 SVN；小程序后台开启 IP 白名单并只登记 Jenkins 构建节点的出口 IP。
- [ ] Agent 以专用低权限账号运行（Linux 默认 `jenkins-agent`；Windows 传 `-ServiceAccount`），对目标根目录有必要权限即可；节点 secret 仅存目标机受限文件；离线下线及时删除节点并轮换。
- [ ] Jenkins 归档制品保留策略与磁盘配额；备份加密保存并保留离线副本。
- [ ] 框架层变更走运维评审（框架层/项目层分离）；项目库无可执行部署脚本；`FRAMEWORK_ROOT` 仅运维与 Jenkins 可写（测试门槛证据在里面）。
- [ ] 曾入 SVN 的密钥按计划轮换；涉及存量密文的加密密钥另行评估。

## 8. 验收与演练（新项目/迁移必做）

自动化测试覆盖不到、必须在真实 Jenkins 与真实服务器上确认的项目：

- [ ] 构建成功，`release.json` 含实际 `svnRevision`、`frameworkVersion`、`artifact`/`deployBundle` 两个 sha256。
- [ ] 测试环境部署成功，健康检查通过，`state` 与历史记录正确；`FRAMEWORK_ROOT/state/test-gate/` 出现 `<构建号>.test-ok` 且含分支与修订号。
- [ ] 正式环境：审批人身份被正确捕获并写入构建描述与目标机历史；同一人触发并审批被拒绝（四眼）；项目列入自审白名单时同一人可以完成，构建描述带 `(self-approved)`。
- [ ] 测试门槛：同一构建号通过；构建时配置前端用同一分支 + 修订号的 prod 构建通过；换一个修订号被拒绝；`SKIP_TEST_GATE` 路径留痕。无测试环境的项目在 prod 环境清单顶层登记 `testGateWaiver` 后，审批消息显示 `passed (testGateWaiver: …)`。
- [ ] 同构建号（或 build-time 前端的同源码修订 prod 构建）发布正式成功。
- [ ] Jenkins 回滚到上一构建成功并健康检查通过；prod 回滚的确认人是名单里的账号，构建描述记录 `confirmedBy`。
- [ ] 环境无关包（`BUILD_ENV=none`）用同一构建号先后发到 test 与 prod；`SKIP_TEST_GATE` 路径只对审批人开放，构建描述记录跳过人与原因。
- [ ] 小程序（如有）：上传密钥凭据可用，构建节点出口 IP 已进白名单，test 与 prod 各上传成功、构建描述记录机器人编号与版本号；公众平台里能看到对应的开发版本。
- [ ] 演练不经过 Jenkins 的本地回滚（`rollback-local`）成功。
- [ ] 模拟 Agent 离线不触发服务中断；定义好本地应急通道。
- [ ] Jenkins 备份恢复演练通过。
