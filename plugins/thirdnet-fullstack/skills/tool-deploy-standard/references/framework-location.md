# 框架位置与技能副本

- 可执行框架的唯一位于仓库根目录 `deploy-framework/`（版本见 `deploy-framework/VERSION`，当前副本对应 `2026.12.3`），运维把它放到受控 SVN 标签 `tags/<version>` 与控制器 `FRAMEWORK_ROOT/<version>/`；**不要把它复制进项目库或只放技能里**。
- **框架 SVN 地址从哪来**：`scaffold --framework-svn-url` 没有默认值，脚本也不替你猜。它指 `deploy-framework/` 在公司 SVN 上所在的那个仓库地址（运维受控，`trunk + tags/<版本>` 布局，`trunk` 上是当前版本的部署 / 回滚 / 上传 Pipeline），由发布管理员在首次供给框架时确定；`ci/release-manifest.json` 的 `frameworkSvnUrl` / `pipelineSvnUrl`、Jenkins 侧 `tool-jenkins-admin framework install`、各项目 Job 都用它。不知道就问发布管理员，不要拿文档示例地址或本机路径填。
- 本技能 `assets/` 里的模板与 `assets/framework/scripts/` 里的两个校验脚本，是框架 2026.12.3 的**逐字节副本**，只用于离线脚手架与接入检查：
  - `assets/templates/project/ci/Jenkinsfile`
  - `assets/templates/project/deploy/project.json`、`deploy/README.md`、`deploy/runtime/docker-compose.yml.example`
  - `assets/templates/project/config/app.env.example`、`config.json.example`
  - `assets/templates/inventory/env.json.example`
  - `assets/framework/scripts/validate-project-config.mjs`、`write-release-meta.mjs`
- 技能根的 `VERSION` 是新项目默认钉的 `frameworkVersion`，必须与 `assets/framework/VERSION` 一致。
- `scripts/framework-sync.test.mjs` 校验这些副本与 `deploy-framework/` 源文件一致、版本一致；改框架时先改源，再刷新副本（框架目录在仓库里时逐对比较，源文件缺失直接报错；技能被单独拷出、框架目录不在时跳过）。它还比对 `tool-jenkins-admin` 里的三个 Pipeline 副本与第二份 `VERSION`。
- 部署 / 回滚 / 上传三个 Pipeline 与第二份 `VERSION` 的副本在 `tool-jenkins-admin/assets/framework/`（Job 指向框架 SVN 的 `trunk`，Pipeline 每次运行读主干当前版本；目标侧脚本按构建钉的 `frameworkVersion` 从 `FRAMEWORK_ROOT/<版本>` 取）。
- `references/` 下的 `deploy-framework-README.md`、`ops-manual.md`、`octopus-migration-checklist.md`、`design.md` 也是副本，供技能脱离仓库时查阅；源在仓库根 `deploy-framework/README.md` 与 `docs/`。
