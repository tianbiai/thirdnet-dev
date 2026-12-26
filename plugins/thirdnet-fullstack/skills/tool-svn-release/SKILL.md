---
name: tool-svn-release
description: >
  SVN 提交、发布分支与忽略规则工具：先出计划列出待提交文件、变更类型、密钥扫描与提交说明，确认后执行 svn commit 并回报修订号；
  按需建发布分支、合并回主干、打标签。要提交改动、补忽略规则、线上热修切发布分支或合并发布分支时使用。
  不触发 Jenkins、不审批、不管理 Job；发布编排走 flow-release，原型分支（.Proto）走 tool-prototype。
license: MIT
metadata:
  version: "0.4.0"
  author: thirdnet
---

# SVN 提交与发布分支（tool-svn-release）

> **定位**：把「确认后提交」的 SVN 操作做成可计划、可审计的脚本。写操作默认只出计划，带 `--yes` 才执行；任何输出都不包含密钥值。

## 何时进入

- 要提交当前改动（普通改动、配置变更、文档交付后、合并完成后）。
- 新项目或既有项目忽略规则缺失（`ignores check` 报缺）。
- 线上热修/多版本并行需要建发布分支、把发布分支合回主干、打源码标签。
- 不负责：原型分支 `.Proto` / `.Proto.{Feature}`（走 `tool-prototype`）、Jenkins 触发与审批（走 `flow-release`）、目标机操作。

## 步骤

`<技能目录>` 指本技能目录（`plugins/thirdnet-fullstack/skills/tool-svn-release`）。Windows / Git Bash 下 `--path` 用 `C:/...` 形式的路径；以 `/` 开头的参数值（如 `--from` 后面的 `/trunk`）会被 Git Bash 改写成本机路径，命令前加 `MSYS_NO_PATHCONV=1`。直接运行 `svn log` 时中文可能显示成 `?`（终端代码页问题，只影响显示），要发布说明素材用 `log --json`。

1. **看状态**：`node <技能目录>/scripts/svn-release.mjs status --path <工作副本> [--json]`。确认 URL、修订号、布局（trunk / 同级目录）、待提交（未纳管的新目录会标出里面的文件数）、冲突、拒绝文件名、是否落后于远端。是否落后按 `svn status -u` 判断：有冲突或落后时退出码 `2`；远端连不上时写明「未检查是否落后」。刚提交过的工作副本是混合修订号，这里会显示「本地是混合修订号，不是落后」——`svn update` 一次即可对齐，要发布的修订号以 `commit apply` 回报的为准。
2. **核对忽略规则**（新项目或首次提交前）：`ignores check`；有缺先 `ignores ensure` 看计划，确认后加 `--yes` 补齐，再把属性改动随提交一起入库。新接入的项目 `config/`、`deploy/` 还没提交进版本库时，`ensure --yes` 只写能写的（版本库根的 `svn:global-ignores`），把这两个目录列为待办并退出码 `2`，这是正常现象：不必先提交一次再回来补——第 3 步的 `commit apply` 会在把它们加入版本库的同一次提交里顺带设好 `svn:ignore`，之后 `ignores check` 应显示齐全。
3. **提交**：
   - `commit plan --path <wc> [--paths <路径,路径>] [--message "<类型>: <概要>"] [--allow-no-changelog]`：看清单、阻断项与提交说明；有阻断先处理（冲突、拒绝文件、密钥命中、缺 changelog/spec）。`--paths` 只提交所选路径（及其子路径）下的改动，其余改动留在工作副本、不进计划也不参与阻断——首次接入被整库的阻断项挡住时，用它分批提交（如 `--paths ci,deploy,config`）。
   - 把计划（文件清单 + 提交说明）给用户确认。
   - `commit apply --yes ...`：执行 `svn update` → `svn add`（不加 `--force`）→ 给本次新加入版本库的 `deploy/`、`config/` 设 `svn:ignore` → `svn commit -F`，回报新修订号。新加入的这两个目录的忽略规则随同一次提交入库，不必再跑一遍 `ignores ensure`。
4. **发布分支**（按需）：
   - `branch create [--name release-YYYYMMDD] [--from main|<分支名>] [--rev N]` 先看计划，确认后加 `--yes`。
   - `branch list` 看现有分支。
   - `merge plan --from <分支名或 URL> --path <目标工作副本>` 预演并报冲突；无冲突后 `merge apply ...` 先看计划、确认后加 `--yes`（只改工作副本、不提交），解决冲突并用第 3 步提交。
5. **标签与发布日志**（可选）：`tag create --name <标签名> [--rev N]` 先看计划、确认后加 `--yes`（仅 trunk 布局）；`log --from rA --to rB` 取发布说明素材。

## 子命令速查

| 子命令 | 作用 | 写仓库默认 |
|---|---|---|
| `status` | 工作副本状态、布局、待提交、冲突、拒绝文件、落后远端（按 `svn status -u`） | 只读（冲突或落后时退出码 2） |
| `ignores check\|ensure [--yes]` | 核对/补齐 `svn:global-ignores`、`deploy/.env`、`config/env` | 计划；`--yes` 写属性 |
| `commit plan` / `commit apply --yes` | 提交计划（新目录展开到文件；`--paths` 限定范围）/ 执行提交并回报修订号 | 计划；`--yes` 提交 |
| `branch list` / `branch create ... [--yes]` | 列出 / 创建发布分支（`svn copy --parents`） | 计划；`--yes` 建分支 |
| `merge plan\|apply [--yes]` | 合并预演 / 应用到工作副本（不提交） | 计划；`--yes` 改工作副本 |
| `tag create --name ... [--yes]` | 仅 trunk 布局打标签 | 计划；`--yes` 打标签 |
| `log --from rA --to rB` | 区间提交摘要 | 只读 |

退出码：`0` 成功；`1` 用法或 svn 失败（`ignores check` 发现缺失也返回 1）；`2` 计划有阻断项（冲突、密钥、禁止提交文件、缺文档更新、落后远端）、还差 `--yes`，或 `ignores ensure --yes` 有目录还没入库（能写的已写，待办已打印）。

## 安全与确认

- 提交前必须展示计划并经用户确认（对话里确认，脚本用 `--yes` 执行）；合并后的提交同样先确认。
- 阻断项不能绕过：冲突、`deploy/.env`、`config/env/**`、开发配置、证书/私钥、私钥块/访问令牌/明文敏感键都拒绝提交（新目录里的文件逐个扫描；值里带 `<…>` 占位的算占位，连接串 `Password=<DB_PASSWORD>` 不算明文）；`--allow-no-changelog` 只放行「改了代码没动 changelog/spec」这一条。「改了代码」只认源文件扩展名（`cs ts tsx js jsx mjs cjs vue html htm wxml wxss cshtml razor css scss less py sql ps1 sh`），清单、锁文件、文档不算。
- 密钥值绝不输出、绝不写日志；SVN 认证默认用客户端缓存，需要显式用户时从环境变量读 `SVN_USERNAME`，密码只经标准输入传给脚本（`--password-from-stdin`），不进参数、不落盘。
- 不做：不自动触发 Jenkins、不审批、不删除分支（原型功能分支的删除约定见 `tool-prototype`）。

## 用到的技能

| 技能 | 关系 |
|---|---|
| [flow-release](../flow-release/SKILL.md) | 环节 8 发布编排：本技能是提交/分支步骤的执行者；权限与确认规则见[共享规则](../flow-release/references/shared-rules.md) |
| [tool-prototype](../tool-prototype/SKILL.md) | 原型分支（`.Proto` / `.Proto.{Feature}`）的建分支与合并仍归它；合并后的提交交回本技能 |
| [tool-deploy-standard](../tool-deploy-standard/SKILL.md) | 新项目接入时生成 `ci/release-manifest.json`、忽略相关文件与首次提交清单 |

## 参考文件

- [svn-conventions.md](references/svn-conventions.md)：两种布局、发布分支命名、忽略清单、提交说明类型与阻断项（唯一出处）。
- [verification.md](references/verification.md)：试验台与本地测试的验证状态。

## 完成判据

- [ ] 提交前 `commit plan` 清单已展示给用户并得到确认；`commit apply --yes` 回报了修订号。
- [ ] 没有绕阻断项；输出与日志里没有密钥值。
- [ ] 发布分支/合并/标签后，目标工作副本状态清楚（合并后工作副本处于未提交状态并提示下一步提交）。
