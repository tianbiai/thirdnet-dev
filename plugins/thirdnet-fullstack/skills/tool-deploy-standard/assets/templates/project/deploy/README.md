# 项目部署配置模板（deploy/）

本目录是「通用前后端发布标准（Jenkins 替代 Octopus）」为单个项目准备的声明式模板。项目接入时复制需要的文件到项目 SVN 的 `deploy/` 和 `ci/`，只填声明式配置，不写可执行部署逻辑（可执行框架由运维在受控目录维护，按 `frameworkVersion` 版本化）。

## 文件

| 文件 | 用途 |
|---|---|
| `project.json` | 声明式部署配置：项目、组件、`appType`、`frameworkVersion`、`keepReleases`、健康检查、各类型必填字段 |
| `README.md` | 本说明（可按项目补充发布顺序、数据库迁移备注） |
| `runtime/docker-compose.yml.example` | Linux Docker 目标机使用的 compose 参考（使用 `${DEPLOY_IMAGE}`、`${DEPLOY_CONFIG_DIR}/app.env`） |
| `../ci/Jenkinsfile`（见模板目录） | 项目构建 Pipeline，复制到项目 `ci/Jenkinsfile` 后替换 `environment` 里的 5 个值（`PROJECT_SVN_URL`、`FRAMEWORK_SVN_URL`、`SVN_CREDENTIALS_ID`、`PROJECT_BUILD_COMMANDS`、`COMPONENT_DIR`）和构建节点标签；多组件同库时其余组件用 `ci/Jenkinsfile.<component>`，`COMPONENT_DIR` 指向本组件子目录 |
| `../config/app.env.example` | 目标机 `config/app.env` 结构示例（密钥留空，`chmod 600`，不进 SVN） |
| `../config/config.json.example` | 前端运行时配置示例（`frontendConfigMode=runtime` 或静态站点增强时使用） |

## `project.json` 字段

- 通用：`project`、`component`、`appType`（`linux-docker`/`linux-static`/`linux-systemd`/`windows-iis`/`windows-service`）、`frameworkVersion`（`YYYY.MM.N`，必须是已发布的框架标签）、`keepReleases`（正整数）、`healthcheck.{url,command,timeoutSeconds,intervalSeconds}`（`url` 与 `command` 至少一个非空）。
- `frontendConfigMode`：`null`（非前端）、`build-time`（默认，按 `BUILD_ENV` 分别构建、不做跨环境晋升）、`runtime`（可选增强，读取目标机 `config/config.json`）。
- `linux-docker`：`docker.{service,composeFile,imageRepository,artifactKind}`；`artifactKind=app-tar` 时还需 `docker.dockerfile`。
- `linux-systemd`：`systemd.unit`（以 `.service` 结尾）。
- `windows-iis`：`windows.appPool`。
- `windows-service`：`windows.serviceName`。

## 硬性规则（构建时校验，不通过不能归档）

- `project`、`component` 只能是**小写**字母、数字、`_`、`-`，并以字母或数字开头。它们会成为目标机目录的一部分和 Compose 项目名，大写或空格会被拒绝。
- `docker.composeFile`、`docker.dockerfile` 只能是文件名（相对部署包 `deploy/` 目录），不能带路径；`imageRepository`、`systemd.unit`、`windows.appPool`、`windows.serviceName` 只接受各自的安全字符集。
- 目标侧 Bash 脚本按扁平键名取值，所以这些键在整个文件里必须唯一：`project`、`component`、`appType`、`keepReleases`、`url`、`command`、`timeoutSeconds`、`intervalSeconds`、`service`、`composeFile`、`imageRepository`、`artifactKind`、`dockerfile`、`unit`、`appPool`、`serviceName`。需要存放其他数据时换一个键名。
- `healthcheck.command` 是一段脚本，**退出码 0 表示健康**：Linux 经 `bash -c` 执行，Windows 在子 PowerShell 里执行。不要靠输出值判断。

## 制品与部署包命名

- 应用制品：`<component>-<build>.tar.gz`（Linux）或 `.zip`（Windows）。
- 部署包：`deploy-<build>.tar.gz`／`.zip`，内容是组件 `deploy/` 目录（含 `project.json` 与 `runtime/` 等声明式文件；`COMPONENT_DIR` 为空时即检出根的 `deploy/`，否则是组件子目录下的 `deploy/`）。
- 元数据：`release-<build>.json`（含两个 sha256、分支、实际 SVN 修订号、`frameworkVersion`、`buildEnv`）。

## 环境目标清单（运维维护，不在项目库里）

每个环境一份 `inventory/<project>/<env>.json`，放在运维受控的 `FRAMEWORK_ROOT` 下：

```json
{
  "targets": [
    { "name": "prod-1", "agentLabel": "agent=deploy && target=prod-1", "os": "linux" },
    { "name": "prod-win-1", "agentLabel": "agent=deploy && target=prod-win-1", "os": "windows", "root": "D:\\Apps\\myproject\\prod" }
  ]
}
```

`root` 可选，仅当目标根目录不是默认值（Linux `/opt/apps/<project>/<env>`，Windows `C:\Apps\<project>\<env>`）时填写。

## 接入步骤

详见仓库 `docs/发布标准-接入与运维手册.md`：复制模板 → 目标机 `init-target` → 安装 Jenkins Agent → 创建 build/deploy/rollback 三个 Pipeline Job（插件、脚本批准、Copy Artifact 授权；可由 `tool-jenkins-admin` 按 `ci/release-manifest.json` 自动化）→ 测试环境发布 → 同构建号（构建时配置前端：同分支 + 修订号的 prod 构建）晋升正式 → 回滚演练。
