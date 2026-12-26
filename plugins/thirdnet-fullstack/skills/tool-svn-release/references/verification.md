# 验证状态

- 脚本单测：`node --test plugins/thirdnet-fullstack/skills/tool-svn-release/scripts/svn-release.test.mjs`（纯函数 + 假 svn 桩，不连真实仓库；20 个用例）。
- 本地试验台（`deploy-framework/tests/manual/lab/pilot.sh`，真实 svnserve 1.14 + TortoiseSVN 命令行 1.14.4，Windows / Git Bash）：

| 场景 | 状态 | 说明 |
|---|---|---|
| 纯函数解析 / 规划 | 已覆盖 | `detectLayout`、`parseSvnInfoXml`（含 `commit revision`）、`parseSvnStatusXml`（含 `repos-status`）、`outdatedFromStatus`、`buildCommitPlan`、拒绝名单与密钥扫描、新目录展开、`committedRevision`、`svnAuthArgs` |
| CLI 与假 svn 桩 | 已覆盖 | `status`（含落后与远端不可达）、`commit plan\|apply`（update → add → commit 顺序、新目录展开显示）、`ignores ensure` 只补缺与「目录未入库时部分写入」、磁盘上没有的目录不算待办、`branch create`、`tag create` / `merge apply` 计划模式返回 2、`merge plan` 冲突返回 2、凭据只走标准输入 |
| `status` | 已实测 | 自动识别 trunk / 同级目录两种布局；路径显示相对工作副本；「落后」按 `svn status -u` 的远端更新条目判断（混合修订号不算落后，技能冒烟里复现并修正） |
| `ignores check → ensure --yes` | 已实测 | 补 `svn:global-ignores`（工作副本根）与 `deploy/.env`、`config/env` 两处 `svn:ignore`；属性改动随下一次 `commit apply` 一起入库；提交后 `check` 通过 |
| `commit plan → apply --yes` | 已实测 | 修订号从「Committed revision N」取；提交说明以 UTF-8 写入并带 `--encoding UTF-8`，`svn log --xml` 中文码点正确；`config/env/` 填写件被忽略不进计划 |
| 按需建发布分支 | 已实测 | trunk 布局 `branches/release-<日期>`（`svn copy` 服务端复制）；同级目录布局 `Demo.Release-<日期>` |
| 密钥文件阻断 | 已实测 | 新目录 `deploy/ssl/server.key`：`status` 提示、`commit plan` 与 `commit apply --yes` 都返回 2，版本库修订号不变，输出不含密钥值；`deploy/appsettings.Production.json` 被全局忽略规则挡住 |
| `merge plan\|apply`、`tag create` | 待验证 | 只有假 svn 桩覆盖，未在真实仓库上跑 |
| 凭据 `SVN_USERNAME` + `--password-from-stdin` | 待验证 | 假 svn 桩已覆盖（参数里没有密码、密码经标准输入、不写认证缓存）；真实 svnserve 上未跑（试验台用缓存认证） |

实跑中发现并修掉的问题（都先在试验台复现，再补单测）：

- 混合修订号工作副本：`svn update` 后只改子文件时根目录修订号不前进，曾把修订号报错；现从提交输出取，认不出（本地化输出）再查路径最后变更修订号。
- 只有属性改动的条目（`item="normal" props="modified"`）曾既不进计划也不计入「待提交」，但 `svn commit` 会提交它们；现单列为「属性改动」。
- 未纳管的新目录在 `svn status` 里只有一条目录项（`--no-ignore` 也不展开），`svn add` 却会整目录加入；曾把目录里的私钥提交进试验台版本库。现遍历目录逐文件过拒绝名单与内容扫描。
- 提交说明文件在中文 Windows 上被 svn 按 GBK 解读；现显式 `--encoding UTF-8`。
- 「落后」曾拿整个版本库的 HEAD 比（别的分支提交也算）；后改成比这条路径的最后变更修订号——技能冒烟（2026-12-22，子代理只读 SKILL.md 在临时 SVN 仓库上走「接入 → 提交 → 导出配置」）发现提交后的混合修订号工作副本仍会被误判成落后；现按 `svn status -u` 的远端更新条目判断，远端连不上时写明「未检查是否落后」，不算阻断。
- 同一次冒烟发现：新接入项目的 `config/` 还没入库时 `ignores ensure --yes` 什么都不写、不带 `--yes` 时又没有计划可看（循环依赖）；现能写的先写、待办打印出来，顺序写进 svn-conventions。「改了代码」曾漏掉 `.html` 等源文件；现扩展清单。`commit plan` 曾只显示新目录名；现列出里面的文件。
- 不是所有调用都带 `--non-interactive`，没有缓存认证时会卡在提示上；现统一带上，并补上计划里的凭据方式。
