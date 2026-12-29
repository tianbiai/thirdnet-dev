# SVN 提交与发布分支约定（唯一出处）

> 何时读：提交改动、补忽略规则、建发布分支、合并、打标签前。`tool-prototype` 只管原型分支（`.Proto` / `.Proto.{Feature}`），普通提交与发布分支归本技能。

## 两种仓库布局

项目按版本库现有布局走，不强行搬家；`status` 和 `branch create` 会从工作副本 URL 自动识别，也可用 `--layout trunk|sibling` 指定：

| 布局 | 主干 | 发布分支 | 标签 |
|---|---|---|---|
| trunk 布局 | `<项目根>/trunk` | `<项目根>/branches/release-<YYYYMMDD>` | `<项目根>/tags/<名字>` |
| 同级目录布局 | `<父目录>/<Project>` | `<父目录>/<Project>.Release-<YYYYMMDD>` | 不在本技能处理（用 `branch create` 或按项目约定） |

- 构建 Jenkinsfile 的 `PROJECT_SVN_URL` + `BRANCH` 拼出要检出的 URL：trunk 布局 `PROJECT_SVN_URL` 填 `<项目根>`、`BRANCH=/trunk`；同级布局 `PROJECT_SVN_URL` 填 `<父目录>`、`BRANCH=/<Project>`。这套默认值记在项目 `ci/release-manifest.json` 的 `projectSvnUrl` / `defaultBranch` 里。
- 发布分支**按需创建**：平时直接从主干固定修订号构建；只有多版本并行或线上热修才切分支，修复在分支上做完并验证后合回主干。原型分支仍按 `tool-prototype` 的固定命名长期存在，不删除。

## 忽略规则（`ignores check|ensure`）

- 版本库根 `svn:global-ignores`（SVN 1.8+ 子目录继承）：`bin`、`obj`、`.vs`、`*.user`、`*.lscache`、`uploads`、`node_modules`、`dist`、`test-results`、`playwright-report`、`.env.local`、`appsettings.Development.json`、`appsettings.Production.json`、`.mcp.json`、`.zcode`（ZCode 的工作区配置目录，里面的 MCP 配置可能带数据库连接串）。工作副本只检出 `trunk` 时属性落在 `trunk` 上，`svn copy` 出来的发布分支会带上；`ignores ensure` 设的是工作副本根。
- `deploy/` 目录 `svn:ignore`：`.env`。
- `config/` 目录 `svn:ignore`：`env`（各环境填写件 `config/env/<env>/...` 不入库；`config/` 需先在版本库中，项目用 `config/README.md` 占位）。
- 只增不删：`ensure` 保留已有条目，只补缺的；`check` 发现缺失退出码 1。不带 `--yes` 的 `ensure` 只出计划（列出要补什么、哪些目录还没入库），退出码 2。磁盘上没有的目录（如纯前端静态站没有 `config/`）不算待办。
- **新接入项目的顺序**（`deploy/`、`config/` 是刚生成的，还没进版本库，属性设不上；`commit apply` 会在把它们加入版本库的同一次提交里顺带设好 `svn:ignore`，所以一次提交就够）。写属性也是写操作：先看计划，确认后再加 `--yes`——
  1. `ignores ensure`（不带 `--yes`）看计划：能写的只有版本库根的 `svn:global-ignores`，`config/`、`deploy/` 列为待办，退出码 2 是预期的；
  2. `commit plan` → 人确认（忽略规则的计划一并确认）→ `ignores ensure --yes` → `commit apply --yes`：把 `ci/`、`deploy/`、`config/README.md` 与根上的属性改动一起入库，同时给新加入的 `deploy/`、`config/` 设好 `svn:ignore`（属性改动随这次提交入库）；
  3. `ignores check`：确认显示「忽略规则已齐全」。

  已经按老顺序提交过、只差属性改动的存量项目：`ignores ensure` 看计划 → `commit plan` → 人确认 → `ignores ensure --yes` → `commit apply --yes`（只有属性改动且没给 `--message` 时，提交说明默认 `chore: 补齐 SVN 忽略规则`）。
  两个目录早已入库的既有项目只有第 3、4 步。

## 提交

- 流程固定：`commit plan`（列文件、扫描、提交说明）→ 人确认 → `commit apply --yes`（`svn update` → `svn add` → `svn commit` → 回报修订号）。合并（`merge apply`）后的提交也走同一流程。
- 提交说明格式：`<类型>: <概要>`，类型限 `feat`、`fix`、`config`、`docs`、`release`、`chore`。不给 `--message` 时从 `changelog.md` 最新条目推导，取不到用 `chore: 提交改动`；只有属性改动（忽略规则）时用 `chore: 补齐 SVN 忽略规则`。
- 阻断项（不能靠 `--yes` 绕过）：冲突；待提交文件命中拒绝名单（`deploy/.env`、`config/env/**`、`appsettings.Development.json`、`appsettings.Production.json`、`.mcp.json`、`.zcode/`、证书/私钥文件）或内容扫描命中私钥块/访问令牌/`.env` 里带明文敏感值的键；改了代码却没动 `changelog.md` / `spec`（显式 `--allow-no-changelog` 可放行——缺文档先补再提交；算不算功能性变更按入口技能 `shared-rules`「Stop 收尾门口径」的文档门判，只有不算的才用开关放行）。「改了代码」只认源文件扩展名：`cs ts tsx js jsx mjs cjs vue html htm wxml wxss cshtml razor css scss less py sql ps1 sh`；`json`、`xml`、`md`、配置示例不算。
- 未纳管的新目录在 `svn status` 里只有一条目录项，而 `svn add` 会整目录加入：计划会把新目录里的文件逐个过拒绝名单与内容扫描（本身在忽略名单里的目录如 `node_modules` 跳过），命中就阻断；计划与 `status` 里新目录后面标出文件数，`commit plan` 列出文件名（超过 20 个只列前 20 个）。
- 只有属性改动的条目（忽略规则等）在计划里单列为「属性改动」，随提交一起入库。
- 提交后的工作副本是混合修订号：只改动到的文件前进到新修订号，其余节点停在旧修订号。所以**是否落后远端不能拿 `svn info` 的修订号去比**，`status` 用 `svn status -u` 判断（远端有、本地没有的改动才叫落后）；`svn update` 一次可把整个工作副本对齐。发布要用的修订号以 `commit apply` 回报的为准。
- 绝不打印密钥值；只输出命中的文件名/键名。`deploy/.env.example` 与 `config/env.example` 这类占位示例可以提交。
- 检查只针对待提交改动。判断某段内容是否已经入库，看 `svn diff` 或 `svn cat -r <修订号>`，不要把工作副本的当前内容当成已提交内容。
- 也可只提交指定范围：`--paths <路径,路径>`（如 `--paths ci,deploy,config`）只提交所选路径及其子路径；范围外的改动留在工作副本、不进计划也不参与阻断判断，拒绝名单对范围内的文件照常拦；不要把无关改动混进同一次提交。

## 标签与发布日志

- `tag create --name <标签名> [--rev N]` 先看计划、确认后加 `--yes`（与 `branch create`、`merge apply` 一样，不带 `--yes` 退出码 2）；只在 trunk 布局可用，可选、不阻塞发布。
- `log --from rA --to rB` 输出区间提交摘要，作为发布说明/回执素材。
- 凭据：默认用本机 svn 客户端缓存的认证（所有 svn 调用都带 `--non-interactive`，没有缓存时直接报错而不是卡在提示上）；需要显式用户时用环境变量 `SVN_USERNAME` 指定用户，密码经标准输入给脚本（任何命令加 `--password-from-stdin`，脚本再经 svn 的标准输入传入，并带 `--no-auth-cache`）。密码不进命令行参数、不写文件、不进日志。
