# 框架升级与目标机变更

框架层（`deploy-framework/`）与项目层分离：框架层的改动走运维评审，技能不改框架规则。本页是升级与变更的编排顺序，命令由 `tool-jenkins-admin`、`tool-deploy-standard`、`flow-release` 提供。

## 哪些东西按版本钉死

这决定了升级要先做什么、后做什么。

| 东西 | 从哪来 | 按版本钉死吗 |
|---|---|---|
| 构建 Job 的 Pipeline | 项目 SVN 的 `ci/Jenkinsfile`（来自框架的 `templates/project/ci/Jenkinsfile`） | 跟项目走：不随框架标签更新，改了要重新生成并提交 |
| 部署、回滚与上传 Job 的 Pipeline | 框架 SVN 的 `pipelines/`（manifest 的 `pipelineSvnUrl`，指向主干） | 不钉：每次运行读 SVN 上当前版本，改它影响所有项目，需评审 |
| 目标侧部署脚本与小程序上传脚本 | `FRAMEWORK_ROOT/<release.json 的 frameworkVersion>/`，随制品下发到目标节点（或上传节点） | 钉：构建钉了哪个版本，控制器上就必须有哪个版本的目录 |
| 目标侧回滚运行时 | 目标机上 `init-target` 安装的 `tools/framework` | 不按构建钉：升级后要对每台目标机重跑 `init-target` |

## 框架升级

1. **评审与打标签**：框架改动经运维评审后，给框架 SVN 打标签 `tags/<YYYY.MM.N>`；该目录里 `VERSION` 文件的内容必须与标签一致；旧标签不要删。
2. **装到控制器**：管理员用 `tool-jenkins-admin` 的 `framework install --version <版本> --framework-svn-url <url>`（计划 → 确认 → `--yes`），内容落到 `FRAMEWORK_ROOT/<版本>/`，旧版本目录保留。
3. **目标机刷新运行时**：给运维命令清单，对每台目标机重跑 `init-target`（幂等，不覆盖已有的 `config/app.env`）：

   ```bash
   bash <框架检出目录>/scripts/init-target.sh --project <p> --env <env> [--root /opt/apps/<p>/<env>]
   ```

4. **项目切版本**：项目 `deploy/project.json` 的 `frameworkVersion` 改为新版本，提交后**重新构建**再部署——走 `flow-release` 的「发到测试环境」「发正式环境」。构建模板也属于项目层：新版本改过 `templates/project/ci/Jenkinsfile` 时（2026.12.2 就改了：备注留空、强制 `BUILD_ENV`、`version.txt`、`BRANCH` 默认值），用 `tool-deploy-standard` 按原参数加 `--force` 重新生成（会覆盖写过的 `deploy/README.md` 与手改过的 `deploy/project.json`，先备份），再跑 `check-onboarding`；只手改版本号的话，模板比对会报与新版 Jenkinsfile 不一致。新增的类型（如 2026.12.2 的小程序）还要补对应的供给：上传密钥凭据、`MINIPROGRAM_CI_HOME`、`jobs apply`。
5. **验收**：按 [acceptance-and-migration](acceptance-and-migration.md) 的关键项走一遍（构建 → test → prod 审批 → 回滚）。
6. **记录**：升级记录写明版本、时间、涉及的 Job、目标机刷新情况、验收结果。

回退：已部署的旧构建重新部署时，仍按它自己 `release.json` 的 `frameworkVersion` 取框架脚本；项目把 `frameworkVersion` 改回旧版本、重新构建即可回退。旧版本目录不要删。

## 目标机变更

| 变更 | 做法 |
|---|---|
| 加目标机 | 运维执行 `init-target` 并安装 Agent（命令在 `tool-deploy-standard` 生成的运维清单里）；管理员 `nodes register`，secret 交给运维放到目标机的受限文件；`inventory put` 更新环境清单（`targets[]` 的 `name`、`agentLabel`、`os`，根目录不是默认值时加 `root`）；`doctor` 复查 |
| 换目标根目录 | `init-target --root` 与清单里的 `root` 必须一致；`inventory put` 之后先在 test 环境验证一次 |
| 下线目标机 | 从环境清单里移除该目标（`inventory put`）；`nodes remove --name <n> --confirm-name <n> --yes`；节点离线后轮换它的 secret |
| 只发部分目标 | 不改清单；发布时传 `TARGETS=<目标名,…>`（`flow-release`） |
| 改部署或回滚 Pipeline | 属于框架层改动，走评审；Job 的 SCM 指向不变，不需要 `jobs apply`；改完先用一个项目的 test 环境验证 |
| 项目没有 test 环境 | 在 prod 环境清单的**顶层**加 `testGateWaiver`（值为原因，需运维批准）；审批人仍需审批 |
