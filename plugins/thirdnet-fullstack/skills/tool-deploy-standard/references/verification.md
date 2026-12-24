# 验证状态

- 脚本单测：
  - `node --test plugins/thirdnet-fullstack/skills/tool-deploy-standard/scripts/framework-sync.test.mjs`（副本与 `deploy-framework/` 源一致；框架目录不在时跳过，在的话源文件缺失直接报错；2 个用例）
  - `node --test plugins/thirdnet-fullstack/skills/tool-deploy-standard/scripts/scaffold.test.mjs`（6 个用例）
  - `node --test plugins/thirdnet-fullstack/skills/tool-deploy-standard/scripts/check-onboarding.test.mjs`（5 个用例）

| 场景 | 状态 | 说明 |
|---|---|---|
| 副本同步 | 已实测 | Jenkinsfile 模板、project.json、deploy README、compose、config 示例、inventory 示例、两个框架脚本与 `deploy-framework/` 逐字节一致（框架 2026.12.2）；四份文档副本（框架 README、运维手册、迁移盘点表、设计文档）同样逐字节一致；`tool-jenkins-admin` 里的部署 / 回滚 / 上传三个 Pipeline 副本与第二份 `VERSION` 也在比对范围内（2026-12-24 补入） |
| scaffold 生成 | 已实测 | Jenkinsfile 5 个环境值 + `BRANCH` 默认值 + 构建节点标签替换、`deploy/project.json`、`ci/release-manifest.json`（含 `pipelineSvnUrl`、组件 `appType` 与按类型的 Job 名）、`config/README.md`、`deploy/ops-onboarding.md`（普通组件与小程序两套段落）；`up-full.sh` 用它生成 demo 静态站与 demo-miniapp 小程序并导入 lab SVN |
| 单行 `--build-commands` 示例 | 已实测 | [build-recipes.md](build-recipes.md) 里可直接复制的例子按原样跑：生成 6 个文件、`check-onboarding` 通过、从生成的 Jenkinsfile 取出 `PROJECT_BUILD_COMMANDS` 模拟执行后产出 `site-<构建号>.tar.gz` 与 `deploy-<构建号>.tar.gz` |
| 默认健康检查的提示 | 已覆盖 | 没给 `--healthcheck-url` / `--healthcheck-command` 时 `scaffold` 打印提示、`check-onboarding` 告警；手改 `deploy/project.json` 换成 url 型或命令型检查后不再提（单测） |
| 技能冒烟 | 已做 | 2026-12-22 子代理不带上下文、只读 SKILL.md，在本机临时 SVN 仓库的静态站项目上完成接入与自检；暴露的卡点（Git Bash 路径改写、多行构建命令、默认健康检查、框架 SVN 地址、节点标签、`appType` 选择等）已修订指引，见 [overview](../../flow-release/references/overview.md) 的验证状态 |
| check-onboarding | 已实测 | 对生成的 demo 项目与小程序项目返回 0（校验脚本副本、Jenkinsfile 逐行比对含 `BRANCH` 默认值、占位符、Job 命名、manifest 字段）；破坏 Jenkinsfile / 占位符 / Job 名时失败 |
| 生成的项目在真实 Jenkins 上构建 | 已实测 | `ci/Jenkinsfile` 由 `demo-site-build` 与 `demo-miniapp-shop-build` 从 SVN 加载执行：检出项目与框架标签、记录修订号、构建、`validate-project-config.mjs`、`write-release-meta.mjs`、归档三个文件全部通过；小程序 `build/version.txt` 进入 `release.json.version`；`frontendConfigMode=build-time` 且 `BUILD_ENV=none` 时构建失败 |
| 项目升框架版本 | 已实测 | 试验台从 2026.12.1 的标签升级到 2026.12.2：主干打新标签、项目重新钉版本并重新生成 Jenkinsfile、提交后构建与部署都通过 |
| 不传 `BRANCH` 的构建 | 已实测 | 小程序构建 Job 不传 `BRANCH` 时按 Jenkinsfile 里的默认分支 `/trunk` 检出 |
| manifest 被 `tool-jenkins-admin` 读取 | 已实测 | `jobs apply` 按 manifest 建普通组件的 build/deploy/rollback 与小程序的 build/upload；`pipelineSvnUrl` 决定这些 Job 的 SCM 路径 |
| 运维清单 | 已实测 | 普通组件的清单含目标机、Agent、环境清单与回滚演练；小程序的清单换成上传密钥、`miniprogram-ci` 与上传验收，不含 `init-target` |
| `COMPONENT_DIR` 多组件同库 | 待验证 | 只有单测覆盖；试验台只有一个根组件 |
| 其它 appType 的脚手架（docker / systemd / IIS / Windows 服务） | 待验证 | 只有单测覆盖 |

整条链路的本地试验台记录见 `tool-jenkins-release/references/verification.md` 与 `deploy-framework/tests/manual/lab/README.md`。
