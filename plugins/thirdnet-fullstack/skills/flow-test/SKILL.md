---
name: flow-test
description: >
  环节 5·测试。跑一轮 E2E 并出报告——补用例 → 起隔离环境 → 后台执行 → 报告与风险分级 → 覆盖对账 → 修复闭环；
  ThirdNet 项目编排自带底座，其他项目生成 Playwright（Python）套件。
  功能开发完成后的测试阶段、跑回归、出测试报告、在微信开发者工具里跑小程序，或问覆盖率 / 未覆盖清单时用，
  用户没明说执行模式时，执行前先问自动修复还是只测不修；
  只编排不改产品代码（修复回 flow-backend / flow-frontend），不做代码审查与交付用测试文档（flow-review / flow-deliver）。
license: MIT
metadata:
  version: "1.8.0"
  author: thirdnet
---

# 测试（环节 5）

被测项目形态决定走哪条通道，`detect` 自动识别，不需要人选：

| | ThirdNet 通道（`channel=ts`） | Python 通道（`channel=python`） |
|---|---|---|
| 适用 | Admin 模板生成的项目（自带底座 `e2e/`） | 非 ThirdNet 项目（任意技术栈） |
| 用例 | 框架用例随模板预生成；迭代往 `e2e/business/` 补 | 首次生成 `testing/`；迭代往 `testing/tests/` 补 |
| 归属 | `e2e/` 除 `business/` 与 `target.json` 外归模板所有（升级整体覆盖），本技能不改 | `testing/` 归项目所有，本技能只在生成与补用例时改 |
| 环境 | Docker 起一次性 PostgreSQL / Redis（默认），或 `env external` 配外部测试组件；多个项目同时跑时由编排器改用共享的 PostgreSQL / Redis，并给每个项目独立的应用端口 / 测试库 / Redis 键前缀（Admin 模板 0.0.78 起） | 项目带 compose 且用户确认后接管起停；否则用户提供可达地址与账密 |
| 执行 | 编排器 `start / wait / report / cleanup` | 同一组命令 |

> **术语与位置（TS 通道）**：命令里的 `<项目根>` 指 **Admin 解决方案根**——`dotnet new thirdnet-admin` 生成的
> `{ProjectName}.Admin/`，即 `.slnx`、`.template-version.json` 与 `e2e/` 所在目录；入口技能建的嵌套布局里它在
> `backend/{ProjectName}.Admin/`，**不是**全栈项目最外层。底座怎么找前端工程、哪些模板版本要写 `e2e/target.json`，
> 只在 `flow-scaffold` 写全（「步骤 → 测试底座接线」），这里不重复。

编排器 `scripts/e2e-orchestrator.mjs` 是唯一的执行入口：不手写轮询、不自己解析测试输出。两条通道的
报告格式、风险分级、覆盖对账、修复闭环同一套标准。

## 铁律

1. **只编排，不重写套件**。TS 通道：`e2e/` 下除 `business/` 与 `target.json` 外全部归模板所有——要改框架用例、
   页面对象、`env/` 时停手，把问题记进报告「被动发现」；项目合理改了框架行为时，把对应用例写进 `target.json`
   的 `exclude`，不删不改用例文件。项目端点登记在 `business/permission-matrix.mjs`，不去改框架的端点表
   `helpers/perm-matrix.mjs`（Admin 模板 0.0.81 起）。Python 通道：`lib/` 通用骨架只在生成时拷入，迭代改适配层（`selectors.py`、
   `web_crud.py`、用例文件），不改通用层的运行语义。
2. **后台执行 + 轮询 + 结束必清理**（两通道）。全量是几百条的量级、远超执行环境单条命令的时限；底座随模板下发，规模与耗时随模板版本变
   （现行数字只在 `references/ts-test-index.md` 的快照里，实际条数看 `start` 的提示、实际耗时看上一轮归档与结果附录，不要沿用记忆里的数）。
   `start` 立即返回，`wait` 放进后台任务（带 web 入口闸：环境阶段管理后台日志有转译错误就中止本轮、点名文件与行），结束后依次 `report` → `coverage`（覆盖对账，只读、秒级）→ `cleanup`——
   任何一步失败或会话被中断，恢复后第一件事是 `detect` 看残留（输出里的 `machineHygiene` 会带底座「机器卫生」预检的同一套行：
   本套件没登记的 Playwright、过高的 CPU 基线）。嫌一轮慢，看 `report` 输出里的
   `timings`（整轮拆成起环境 / Playwright 运行段 / 收尾，TS 通道再按项目拆各类用例的耗时合计与占比）：实测一轮里时间多半花在用例本身，想少等就缩范围
   （子集、`--grep`），不是加并发；整轮远大于运行段才是底座的环境阶段慢，归 `tool-upgrade`，不在本技能里改底座。
3. **同一个套件目录、同一时间只跑一轮**（两通道），本技能也只编排一轮。一轮的发布目录、日志、进程登记都落在
   套件目录下的固定位置，同一套件并发两轮会互相停服务、删发布目录，成片假失败。**不同项目可以同时跑**（TS 通道，
   Admin 模板 0.0.78 起）：编排器给每个项目分一个槽位——独立的应用端口、测试库名、Redis 键前缀——数据层共用一套
   由编排器管理的 PostgreSQL / Redis（在跑就复用，没有就创建），默认 worker 数按「其他项目在跑几轮」自动分摊
   （总预算 4），不需要人协调。未升级的老底座仍是默认端口 + `thirdnet_e2e`，同一台机器上一次只能有它这一轮。
   要测多个模块，同一项目仍合并成一轮、用多个 `--grep`；同机并行的项目多、机器吃紧时酌情缩范围（子集、`--grep`）或
   错开跑。一轮在跑时，本机也不要跑 `dotnet build` / 单测 / `npm run build` / lint / type-check（含 `flow-review` 的运行校验），
   也不要起别的重负载——环境整体变慢的几秒里，界面用例会因等待超时而假失败；临时负载与探针的收尾见铁律 11。
   `cleanup` 只关本项目自己的环境，不停共享的 PostgreSQL / Redis（别的项目可能正在用）；确认所有项目都跑完了，再用 `infra down` 停它。
   注意端口变了：编排器接管的项目从槽位 1 起跑，应用端口 = 底座默认值 + 槽位 × 10（后端 5110、管理后台 3110 …），
   与升级前手跑 `npm run env:up` 的 5100 / 3100 不同——`detect` 输出的 `env.ports` 与 `start` 的 `hints` 里有本轮实际端口。
4. **被测项目零改动**（两通道）。不改项目源码、配置、依赖；TS 底座会在 `Admin/**/` 下写 `bin/`、`obj/`（正常
   构建产物），发布物、日志、报告都落 `e2e/` 下的运行产物目录。TS 测试库只能是 `thirdnet_e2e` 或受控后缀的
   项目测试库 `thirdnet_e2e_<后缀>`（多项目并行时每个项目一个），任何模式下不碰开发库；Python 套件只写带
   `E2E_` 前缀的数据。
5. **环境 Docker 优先，装不了就给外部测试组件**。ThirdNet 通道 Docker 不可用时按阶段 0 排障表引导
   （装 Docker，或 `env external` 配外部组件）；Python 通道带 compose 且用户确认后才接管，`cleanup`
   永不 `down` / `-v`。任何组件都必须是测试专用——决策树与各组件的具体要求见 `references/environment.md`。
6. **失败不许消音**（两通道）。不放宽断言、不写 `test.skip()`、不删用例。自动修复模式下，TS 查出产品缺陷按套件惯例
   `test.fixme(true, '<原因，日期，缺陷编号>')` 隔离并记进 `e2e/business/README.md`（只测不修不隔离，见铁律 9）；
   没写原因的跳过与未执行在风险分级里一律按 P1 起算。**底座自带的跳过不是本轮查出的**：没带 `--with-service` 时只在微服务里
   才成立的用例、H5 运行时下的仅微信用例，会带原因跳过（原因分别以「未带 --with-service」「仅微信运行时」开头）；
   框架用例里的 `test.fixme`（有没有、有几条随模板版本变）同样算底座自带的隔离，记在
   `e2e/README.md`「产品缺陷记录」。这些不修、不解除、不登记、不计入分级，报告里按附录第 5 节的
   【底座自带的隔离】【本轮未纳入】标签单列交代（见 `references/fix-loop.md` 第 0 节）。
7. **先归因，再动手，每轮修复前过确认门**。两种模式都先归因，失败分三类（用例自身 / 产品缺陷 / 环境与负载）；
   自动修复模式下产品代码的修复回 `flow-backend` / `flow-frontend`（Write / Edit 要过 Claude Code 的合规门），不在本技能里
   顺手改；只测不修只归因、不修复（铁律 9）。细则见 `references/fix-loop.md`。
8. **Python 套件纯 UI 不直连后端**（只约束本技能生成的 Python 套件）。业务动作全走真实 UI、只断言 DOM
   文本；TS 底座的接口与界面混合口径不受此约束，也不要拿它去评判那个底座。
9. **先确认执行模式，再执行**（两通道）。进入执行前用 AskUserQuestion 问一次：**自动修复（默认）**——没全绿时
   走完整修复闭环；**只测不修**——只补用例、执行、报告与只读归因，不改产品代码、不改已有用例、不写
   `test.fixme` 隔离、不重跑修复轮次。用户已明说模式就不问；只咨询 / 只探测 / `deploy` 不进执行时不问。
   见「执行模式确认门」。
10. **每轮都出覆盖对账，未覆盖项逐条有原因与手工测试建议**（两通道）。`report` 之后跑 `coverage`：分母是可枚举的测点
    （Controller 端点、界面入口、业务流程 / `TEST_PLAN.md` 功能点），分子是本轮**通过**的用例；数字只从 `coverage.md` 取，
    「已覆盖」必须指得到本轮通过的用例。还有未覆盖项没写原因编码与手工测试建议的，对账不算完成（退出码 1）。口径是
    功能覆盖、不是代码行覆盖，不设硬阈值、不用它定风险级别——它回答的是「哪些还没测到、为什么、怎么手工补」。细则见
    `references/coverage.md`。
11. **自己起的后台进程自己收**（两通道；`cleanup` 只管底座登记在 `processes.json` 的进程，管不到这里说的临时负载与探针）。
    临时负载、探针这类后台脚本，由启动它的同一个脚本在退出时按进程树结束干净（Windows `taskkill /PID <pid> /T /F`，
    其它平台结束它所在的进程组）。PID 记在每次调用唯一的文件里（文件名带时间戳或随机后缀），不要每次清空同一个文件再写：
    两次调用相撞时，后一次的清空会让前一次的 PID 无人认领。给进程本身设自毁时限兜底，启动它的会话被中断、收尾没跑到时也活不过时限。
    中止过后台任务，先列一遍进程确认没有残留：按 PID 文件逐个查，再按脚本名过滤命令行列一遍（Windows 用
    `Get-CimInstance Win32_Process`，其它平台用 `ps`）；`detect` 的 `machineHygiene` 可作旁证，但它只在机器负载高时才列进程。
    起因：2026-12-22 一批没回收的负载进程烧了约 10 个核近 5 小时，期间六轮全量出假失败。

## 何时进入

- **流程内**：③ 前端开发、④ 后端开发完成后进本环节。带测试底座（Admin 解决方案根有 `e2e/`）或项目里有 `testing/`（Python 通道）才做；没有就跳过，直接进 ⑥ 审查，并在交付说明写明「项目无测试底座，未补用例」——不要为了跑测试去引入底座。底座怎么找前端工程（模板版本差异）只在 `flow-scaffold` 写全。
- **单独使用**：跑一轮、补业务用例、出报告、起测试环境、在微信开发者工具里跑小程序、给非 ThirdNet 代码库生成 E2E 套件，都直接用本技能。

### 何时用 / 何时不用

**用**：TS——Admin 解决方案根带 `e2e/`，要跑一轮、补业务用例、出报告，或走「功能开发完成 → 测试 → 审查」
里的测试阶段（框架仓自己的 `e2e-tests/` 同样可用，把套件目录当项目根传进去）；Python——给非 ThirdNet
代码库生成可入库的 E2E 套件，或给既有 `testing/` 套件补用例、跑回归。两条通道都可以只要结果不要修复
（只测不修：出报告 + 失败归因与建议，不改代码）。

**不用**于：
- 代码审查 → `flow-review`（本技能的结论是它的输入之一）。
- 一份给人看的测试用例 / 测试文档 → `flow-deliver`（本技能产出的是可执行的用例与运行结果）。
- 「这个页面现在能不能用」的一次性检查 → `webapp-testing`（外部技能，按需安装，不是本插件的必需依赖）。
- 单元 / 组件测试（Vitest / xUnit / pytest 单测）→ 超出范围。
- ThirdNet 项目没有 `e2e/` → 升级模板获得（`tool-upgrade`）；**不要**手工拷入底座，也**不要**
  为 ThirdNet 项目另建 `testing/` 走 Python 通道。

### 测试阶段委派（带测试底座时）

上游（`thirdnet-fullstack` 或各开发环节）把本环节整体交给本技能，自己不手跑编排器命令：

- **交给它**：项目根、本次改动的范围、可测清单（端点 + 权限串 + 有校验的字段；页面按钮 + 权限串 + 表单校验）。要连 Service 微服务一起测时说明（本技能用 `start --with-service`）。
- **执行模式由本技能问用户**（用户没明说时）：进入执行前用 `AskUserQuestion` 问「自动修复（默认）/ 只测不修」；上游不替用户默认，也不要在用户选了只测不修后擅自接着修。
- **要改产品代码的**，本技能带着证据回来过确认门，再交回 `flow-backend` / `flow-frontend` 修（Write / Edit 要过 Claude Code 的合规门）；技能只编排、不重写底座。
- **拿回来**：一段测试结论，原样写进交付说明——内容见「产出文档」最后一条，交付说明的格式见 `flow-deliver`。
- **旧版模板的项目没有 `e2e/`**：先建议用 `tool-upgrade` 升级模板获得底座；用户不升级就跳过本环节，并在交付说明写明——不要手工拷入底座，也不要为 ThirdNet 项目另建 `testing/` 走 Python 通道。

## 前置条件

- **探测已过**：`detect` 已跑且没有阻断项；有就按「步骤 → 阶段 0」的表逐项处理。
- **工具前提**（状态以 `detect` 输出为准）：TS 通道要 Node 与 .NET，Python 通道要 Python 解释器与 playwright；环境用 Docker（装不了就给外部测试组件）；小程序用例默认跑微信运行时，需要微信开发者工具——没装先问用户。
- **输入齐**：项目根、本次改动范围、可测清单；没有可测清单时从 Controller 的权限标注与 Service 分支自己推导（阶段 2）。
- **执行模式已确认**（见「步骤 → 执行模式确认门」）。
- **项目的 dev 服务器已停**（`dotnet run` / `npm run dev`）：同一前端工程目录同时只能跑一个 Vite dev server，`detect` 的残留检查不认它们。
- **涉及端的静态检查已过**（附退出码，命令同 `flow-review` 的运行校验）。E2E 只跑 Real 模式，Mock 层的可达性在 `flow-frontend` 的 Mock 下验证里做。

## 步骤

### 六阶段工作流（按顺序；执行前先确认模式）

```
阶段 0 探测 → 确认执行模式 → 阶段 1 环境 → 阶段 2 补用例 → 阶段 3 执行（先子集、后全量）→ 阶段 4 报告 → 阶段 5 修复闭环
               ↑ 进入执行前问一次：自动修复（默认）/ 只测不修
  detect 只读                  Docker 优先    有功能改动才做                                                  没全绿才做
```

小程序用例有两个运行时：微信开发者工具（默认，产品的最终形态）与 H5（界面演示）；跑哪端由底座决定，用例只写一份。

### 执行模式确认门（进入执行前问一次）

阶段 0 探测之后、起环境 / 补用例之前，用 AskUserQuestion 问一次「执行模式」——趁用户还在场时问，不要等一轮跑完才问：

| 选项 | 说明 |
|---|---|
| **自动修复（默认）** | 现在的行为：走完整修复闭环——用例自身问题改用例，产品代码缺陷先过确认门再回工作流修，重跑子集与全量直到全绿或触发停止条件 |
| **只测不修** | 只补用例、执行、出报告：不通过项逐条列出并做只读归因（类别、证据、建议修法、建议回归范围）；不改产品代码、不改已有用例、不写 `test.fixme` 隔离、不重跑修复轮次，交付后停止，等用户决定是否转自动修复模式 |

- 问法示例：问题「本轮 E2E 测试怎么处理不通过项？」，选项「自动修复（默认）」/「只测不修（列失败与归因，不修复）」。
- **能并就并**：`detect` 已经要问用户（Docker 未装、微信开发者工具未装），或 Python 首次生成的范围确认
  （`references/python-bootstrap.md` 第 0 步）本来就要问时，把执行模式并进**同一次** AskUserQuestion，不分成两轮。
- **不问的情形**：用户已经明确给出模式（如「只测不修」「别改代码，只给报告」「自动修复」），直接照做；只是咨询、
  读文档、`detect` 只读探测或 `deploy` 一键部署（不跑用例）。其余阻断项（Node / .NET 缺失、外部模式配置不全等）
  先照提示处理，处理完、进执行前再问。
- 模式确认一次后在本次会话内沿用，续跑 / 补跑不再重复问；用户中途改口（如只测不修后要求修复）按新要求走。

### 阶段 0——探测（只读，零副作用）

```bash
node <技能目录>/scripts/e2e-orchestrator.mjs detect <项目根>    # <技能目录>：本技能 SKILL.md 所在目录，下同
```

退出码 2 表示有阻断项。按输出逐项判断，不猜：

| 看到什么 | 怎么做 |
|---|---|
| `channel` = `ts` | ThirdNet 通道，按本表其余 TS 行处理 |
| `channel` = `python` | Python 通道；`pythonSuite` 节看解释器 / playwright / 退出码行契约 |
| `channel` = `none` 且 `template.found` | ThirdNet 项目没有底座：升级模板（`tool-upgrade`），不手工拷入 |
| `channel` = `none` 且 `notes` 提示可生成 | 没有现成套件：走 Python 通道首次生成（`references/python-bootstrap.md`） |
| `blocking`：`e2e/` 有 spec 但不是完整底座 | 升级前的旧测试代码，本技能不迁移——请用户确认后人工删除或迁移 |
| `blocking`：Node / .NET（TS 通道） | 照提示升级 / 安装 |
| `blocking`：Docker（`prerequisites.docker.state`） | `not-installed` → 问用户：装 Docker（Windows: Docker Desktop + WSL2）还是 `env external` 给外部组件；`daemon-down` → 先启动 Docker Desktop / 服务再重跑；`timeout` → 确认 Docker 正常后重跑 |
| `blocking`：外部模式配置不完整 | 两组 HOST 必须都给（缺的会落回本机默认地址）；库名 / 库号 / 端口范围照提示改 |
| `blocking`：Python 解释器 / playwright / 退出码行 | 照提示装解释器或补依赖；`run_all.py` 缺退出码行按提示补骨架收尾 |
| `blocking`：没找到管理后台前端目录（TS） | 先核对前端已建、且在底座的识别范围内（识别范围随模板版本不同，见 `flow-scaffold`「步骤 → 测试底座接线」）；位置特殊才在 `e2e/target.json` 写 `webDir`（小程序同 `minigramDir`）后重跑 `detect`。旧底座没有这条回退——`detect` 过了、起环境时仍会报，同样写键后重新 `start` |
| 起环境报 `E2E_WEB_DIR` / `E2E_MINIGRAM_DIR 指向的目录不存在` | `target.json` 目录写错或小程序没建就写了：核对路径（相对 Admin 解决方案根），不存在的项删掉——`minigramDir` 这项 `detect` 不拦、起环境才报 |
| `warnings`：有上一轮的残留 | 先 `cleanup`；清不掉的按输出里的进程号、端口名确认与本项目无关，再考虑 `start --force` |
| `machineHygiene.skipped` = `true` | 底座没带机器卫生预检（`env/lib/machine-hygiene.mjs` 不存在，老底座常见）或读不到进程清单：这项检查跳过，不挡开跑；要这套检查用 `tool-upgrade` 升级模板 |
| `machineHygiene.loadHigh` = `true` | 机器 CPU 基线过高（`warnings` 里有「[预检] 机器卫生」的行，列出最吃 CPU 的进程）：先结束不该在跑的进程再开一轮，否则界面用例容易假失败；确实要带着负载跑，归因失败时把这一条记下来 |
| 阻断项：「本套件上一轮的 Playwright 还在跑」 | 底座机器卫生预检发现没登记的 Playwright（`machineHygiene.stray`，`start` 同样会被拦）：按输出里的 PID 结束它（Windows `taskkill /PID <PID> /T /F`）后重跑 `detect`，不要用 `--force` 硬闯——它不和新一轮抢同一个测试库的前提是它已经不在。本项目自己的编排轮次在跑时编排器不会误报 |
| `features.mpRuntime` = `false` 且 `layout.minigram` 非空 | 底座版本不含微信小程序运行时：提示用 `tool-upgrade` 升级模板获得，不手工拷入；没有小程序前端的项目不用管 |
| `prerequisites.wechatDevtools.state` = `not-installed` | 真未安装。小程序工程默认跑微信运行时，不会悄悄退到 H5：`start` 会以退出码 2 拒绝（除非显式 `--mp-runtime h5`，或本地配置指定了 `h5`）。用 AskUserQuestion 先问用户：① 按 `references/wechat-devtools.md` 引导安装（下载页、扫码登录、开服务端口），装好重新 `detect` 再跑；② 这一轮改用 `--mp-runtime h5`（用户主动提出或确认后）。**只有这个状态给下载页/安装选项**，`notes` 里已有同样的一条 |
| `prerequisites.wechatDevtools.state` = `installed-cli-missing` / `port-closed` | **不是未安装，不要按未安装处理或建议重装**（无下载链接、不用 AskUserQuestion 问装不装）。按 `references/wechat-devtools.md` 分步引导：打开工具完成初始化/扫码登录 → 设置 → 安全设置 → 开启服务端口 → 重跑 `detect`；`installed-cli-missing` 还可在非默认路径时配 `E2E_MP_CLI_PATH`。`start` 不在编排器层拦，交给底座完整预检按状态提示 |
| `prerequisites.wechatDevtools.state` = `custom` / `error` | `custom`：正在用 `E2E_MP_CLI_PATH` 指定 CLI，按 `notes` 说明；启动失败再查工具/服务端口。`error`：**error ≠ 未安装**，多数是首次未启动初始化或自定义路径有误——先打开工具完成初始化、核对 `E2E_MP_CLI_PATH` 后重跑 `detect`，不要转述成未安装或建议重装 |
| 用户点名要在微信开发者工具里测 / 要一键部署小程序测试环境 | 走 `references/wechat-devtools.md` 的引导流程（重新探测 → 问「自动跑还是一键部署」→ 执行 → 回报）。`mpRuntime.requested` = `wechat`（本地配置指定了微信）不用走这条：默认一轮已经跑微信，没装按上一行问用户；`layout.minigram` 为空时没有小程序可跑，说明一句即可 |
| `layout.minigram` 为 `null`（TS） | 没有小程序前端，只跑 `admin` 与 `admin-config`——如实写进报告，不算缺口 |
| `isolation.supported` = `false`（TS 底座完整） | 老底座（没有 `env/base-capabilities.json`）不支持多项目并行：仍是默认端口 + `thirdnet_e2e`，同一台机器上一次只能跑它这一轮。要用并行能力，用 `tool-upgrade` 升级模板；`notes` 里有同一条 |
| `isolation.enabled` = `true` | 多项目并行已启用。`isolation.slot` 是本项目的槽位（还没 `start` / `deploy` 过时为 `null`，届时自动分配），`isolation.dbName` / `isolation.redisPrefix` 是它每次起环境**清空的范围**，`env.ports` 是槽位端口（后端 = 5100 + 槽位 × 10）。不用手工分配，也不用记——`start` 的 `hints` 与 `run.json` 的 `isolation` 里有本轮身份 |
| `isolation.manualExternal` = `true` | 手工外部模式：`e2e.local.env` / 进程环境里自己给了数据层地址，优先于编排器的共享实例。编排器只给本项目分配应用端口；与其他项目并行时要自己保证库名（`thirdnet_e2e_<后缀>`）与 `E2E_REDIS_KEY_PREFIX` 互不相同 |
| `sharedInfra.state` = `running` 且 `ready` = `true` | 共享的 PostgreSQL / Redis（`thirdnet-e2e-shared`，`127.0.0.1:55450` / `56395`）在运行：`start` 直接复用 |
| `sharedInfra.state` = `running` 未就绪 / `stopped` / `absent` | 共享实例还在启动、已停止或还没创建：`start` / `deploy` 时自动等就绪或拉起（首次要拉镜像，稍慢），不用手工处理；想先看一眼用 `infra status` |
| `sharedInfra.state` = `unknown` | Docker 或 Docker Compose 不可用：按上面 Docker 那一行排障后重跑 `detect`（`detail` 里有原因） |
| `env.mode` = `external` | 数据层不在本机起容器。`env.sharedInfra` = `true` 时是编排器管理的共享实例，清空的只是本项目槽位自己的测试库与键前缀范围（`isolation.dbName` / `isolation.redisPrefix`），不碰别的项目；否则是手工外部模式（`e2e/.e2e-runtime/e2e.local.env`），提醒用户：每次起环境都会清空那里配置的测试库（缺省 `thirdnet_e2e`）与键前缀范围内的 Redis 数据 |

### 阶段 1——环境（Docker 优先）

决策树、外部组件要什么、Python compose 的三点确认，全部见 `references/environment.md`。要点：

- **TS 通道**：`detect` 没有阻断即可直接开跑（docker 模式零配置）。外部模式由编排器代写凭据：
  `node $ORCH env <项目根> external --pg-host … --redis-host … [端口 / 账号 / 密码]`——输出里密码打码；
  文件已存在时拒绝，`--force` 先备份再只覆盖给定的键。**不替用户编凭据**，凭据来自用户、只能测试专用——
  命令行传入的密码会留在会话记录里，向用户要凭据时说明这一点。
- **多个项目同时跑（Admin 模板 0.0.78 起，`isolation.enabled` = `true`）**：不用为并行做任何配置，全部由编排器在做：
  - 每个项目一个槽位（1 ~ 19），由槽位派生互不冲突的应用端口、测试库 `thirdnet_e2e_<项目短名>_<槽位>`、Redis 键前缀
    `admin.e2e.<项目短名>.<槽位>`，写进 `e2e/.e2e-runtime/e2e.isolated.env`（每次 `start` / `deploy` 幂等重写，勿手改；
    优先级低于 `e2e.local.env`，手工配置的同名键仍然优先）。槽位与端口登记在 `~/.thirdnet-e2e`（`E2E_ORCHESTRATOR_STATE_DIR`
    可改），套件目录已删除的项目会在下次分配时自动回收。
  - 数据层是共享的 PostgreSQL / Redis（compose 项目 `thirdnet-e2e-shared`，`127.0.0.1:55450` / `56395`，与老底座
    docker 模式的 55432 / 56379 错开，两类项目可以并存）：`start` / `deploy` 自动创建或复用，等两个 healthcheck 就绪才往下走；
    每个项目起环境只清自己的库与自己的键。**手工外部模式优先**：`e2e.local.env` 里给了 `E2E_PG_HOST` / `E2E_REDIS_HOST`
    就用那套组件，编排器不管数据层。
  - `cleanup` 不停共享实例（别的项目可能在用），只有 `infra down [--purge]` 停（不带 `--purge` 保留数据卷；`--purge` 连数据卷一起删、不可恢复，执行前向用户确认）。
    要回到升级前的 docker 模式：删掉 `e2e.isolated.env`（以及 `e2e.local.env` 里的两个 HOST）后重跑 `detect`。
  - 绕过编排器直接在 `e2e/` 下手跑（`npm run env:up` / `npm run deploy`）时底座不会自动拉起共享实例：先 `infra up`；
    被编排器接管过的项目（有 `e2e.isolated.env`）手跑用的也是槽位端口，不是默认的 5100 / 3100。
  - 细则（端口表、库名 / 前缀规则、清理边界、兼容与限制）见 `references/environment.md`。
- **Python 通道**：被测系统要可达——用户自己起、compose 接管（`start --compose`）或现成环境都行；
  账密在阶段 2 生成时填进 `config.py` 或 `--env KEY=VALUE` 传给本轮。带 `--compose` 时接管在套件
  起跑之前完成：起依赖失败直接报错，不留轮次目录、不留已在跑的套件进程，按提示处理后重跑即可。
- **微信运行时的一次性准备**（下载安装 → 扫码登录 → 开服务端口）与各状态的引导话术见 `references/wechat-devtools.md`。

### 阶段 2——补用例（本次有功能改动才做；Python 首次生成也在这层）

两种执行模式都做阶段 2——补用例属于测试准备，不是修复。只测不修的边界是**不改已有的东西**：已有用例、
适配层（`selectors.py` 等）、产品代码都不动；把**本轮新写的用例**写到位不算修复——静态检查（`tsc`、编号唯一性、
`py_compile`）与 Python 首次生成的活校准门（`calibrate.py`）照常做到通过。两种模式都不许为了让它绿而放宽断言。

- **TS**：输入是前端、后端两个环节带回的「可测清单」（端点 + 权限串 + 有校验的字段）、项目的 `spec.md` /
  `specs/{页面}.md`、Controller 权限标注与 Service 分支。新增 / 变更功能写进 `e2e/business/`：每端点至少
  一条正向，带权限串的加「不授该权限」，有校验的字段加负向；**新增 / 变更的端点同时登记进 `e2e/business/permission-matrix.mjs`**
  （`PROJECT_MATRIX_ROWS`，Admin 模板 0.0.81 起的对账用例 `PERM-LEDGER-002` 对没登记的项目端点会红）。推导方法、编号、登记行的写法、骨架、
  写法约定见 `references/case-design.md`。写完先过静态检查：`cd e2e && npx tsc --noEmit -p tsconfig.json`（0 错误）与
  `node --test env/test-id-uniqueness.test.mjs`（编号唯一性；用例平铺在 `business/` 与 `business/minigram/`，
  不要再分子目录）。
- **Python 既有套件**：范围从本次改动与 `TEST_PLAN.md` 出发 → 新模块写 `tests/test_s<N>_*.py` →
  `py_compile` 全过 → 加进 `run_all.py` 的 `STAGES` → `--only` 子集验证。
- **Python 首次生成**：完整四步（范围确认 → 探索 → 设计计划 → 生成 → 验证交付）见
  `references/python-bootstrap.md`；纯 UI 铁律与 5 条原则见 `references/principles.md`。

### 阶段 3——执行

```bash
ORCH=<技能目录>/scripts/e2e-orchestrator.mjs

# TS：① 子集（--grep 可多次；别点名 admin-config / minigram-config） ② 子集绿后全量
node $ORCH start <项目根> --grep BIZ-ORDER --project=admin
node $ORCH wait  <项目根> --run-id <runId>      # 放进后台任务，用它的退出作完成通知
node $ORCH start <项目根>                        # 全量（不带 --grep / --project 就是全量）
node $ORCH start <项目根> --with-service         # 本次改动涉及 Service 微服务：把它连进隔离环境（只在微服务里才成立的用例只在这时真跑）

# 小程序工程默认跑微信运行时：不带 --mp-runtime（装了开发者工具就跑微信；没装时 start 会拒绝，按阶段 0 的 not-installed 行先问用户）
# 用户主动提出或确认用 H5 时：
node $ORCH start <项目根> --mp-runtime h5

# Python：全量 / 从第 N 阶段 / 只跑某些模块 / compose 起依赖
node $ORCH start <项目根>
node $ORCH start <项目根> --stage 2
node $ORCH start <项目根> --only tests.test_s2_10_module_a_admin
node $ORCH start <项目根> --compose [--compose-service db,redis]
```

- `start` 的输出里有 `runId` 与日志路径，把它填进后续 `wait` / `report` 的 `--run-id`（`wait` 不带
  `--run-id` 时取最近一轮）。
- `wait` 退出码：0 全绿；1 没全绿（接着 `report`）；3 还在跑（执行环境没有后台任务时用前台
  `wait --timeout 540` 反复轮询，见到 3 就再执行一次，**不要重复 `start`**）；2 用法或环境错误。
- **底座自带的跳过会让整轮显示为「有跳过」**（没带 `--with-service` 或用 H5 的全量就是这样，`wait` / `report` 退出码 1）：只要跳过的全是底座自带的
  （本轮未纳入的用例，或框架登记的缺陷隔离），`report` 输出的「下一步」会写明「按本轮范围算全绿，不进修复闭环」——照它走，附录第 5 节已给这两类打了标签；
  怎么辨认、报告里怎么交代见 `references/fix-loop.md` 第 0 节。
- **整轮累计失败 10 条就提前中止**（底座的 `E2E_MAX_FAILURES`，默认 10）：附录里有一批未执行，环境脚本的输出会补一行说明（怎么调大
  或关掉上限）——没跑的不算失败，也不代表通过；要看全就在 `--` 之后带 `--max-failures=0` 再跑一轮。
- **并发数不用自己定**：TS 轮次由编排器补 `--workers`，用户显式给了 `--workers` 才用它。默认值是 4，有其他项目的
  E2E 在跑时自动下调——按「其他项目在跑几轮」k 算 `max(1, floor(4 / (k + 1)))`：别的项目有 1 轮在跑时 2 个，
  2 轮及以上 1 个（机器总预算固定 4，未升级的老底座轮次同样计入）；`hints` 里会写本轮按几个 worker 跑。
  Playwright 的默认并发是逻辑核的一半，机器吃紧时开发服务器现场编译页面模块会成为瓶颈，界面用例成片超时——
  实测同一个子集默认并发 3 遍红 2 遍、4 个 worker 两遍全绿，红了再降等于白赔一轮。这一刀只落在全局 worker 池上：
  微信运行时下的小程序、`admin-config` 与 `minigram-config` 按底座配置仍是单 worker，不受影响。不要为了提速把它调高。
- **微信运行时是单实例的**：同一台机器同一时刻只能跑一个小程序项目。别的项目有轮次在跑、本轮又要走微信运行时时，
  `start` 的 `hints` 里会提醒（只提醒不拦）——错开运行，或这一轮改用 `--mp-runtime h5` / 只跑 `--project=admin`。
- 多项目并行的一轮，`start` 的 `hints` 里有「本轮隔离身份」（槽位、端口、测试库、Redis 前缀）与共享实例的拉起 /
  复用情况；出报告时把它们写进「范围与环境」（结果附录的环境表里已有「测试环境隔离」一行，直接引用）。
- 跑的期间不做占资源的事；看进度用 `status`，不反复读整份日志。
- 后台轮次不能带 `--debug` / `--ui`；TS 要保留现场用 `-- --trace on`。
- Python `--stage > 1` / `--only` 依赖 `run_state.json` 的前置主数据：换了环境先清掉或从头跑。

### 阶段 4——报告（结果附录 → 覆盖对账 → 正式报告 → 清理）

```bash
node $ORCH report <项目根> --run-id <runId>     # 写 <套件目录>/.e2e-runtime/orchestrator/<runId>/results.md
node $ORCH coverage <项目根> --run-id <runId>   # ① 覆盖对账草稿：测点清单 × 本轮用例台账；todo 列出还没交代的测点
#    → 把 todo 写进同目录的 coverage-notes.json（未覆盖项的原因编码 + 手工测试建议、待对账页面的归属、业务流程）
node $ORCH coverage <项目根> --run-id <runId>   # ② 合并 notes 再算，写 coverage.md；退出码 0 才算对账完成
node $ORCH cleanup <项目根>                     # TS：关本项目环境确认无残留（不停共享的 PostgreSQL / Redis）；Python：只 stop 本轮接管的 compose
```

`report` 产出**结果附录**（只陈述结果 + 自动风险分级；Python 通道「按项目」变「按阶段」，未执行按模块计）。
附录概览与 `report` 的输出里都有**耗时构成** `timings`（整轮 / 起环境 / Playwright 运行段 / 收尾 + 实际 worker 数；
TS 通道另带 `projects`：各项目的用例耗时合计与占比、起止——哪类用例慢一眼可见；Python 套件不记录分段，只有整轮）。
环境表里多两行：「预检 · 机器卫生」（底座机器卫生预检的行；底座没带这一步时写「底座没带」）与被拦时的「预检失败」。
多项目并行的一轮，环境表还有一行「测试环境隔离」（槽位、端口、测试库、Redis 前缀，取自 `run.json` 的 `isolation`）。

`coverage` 产出**覆盖对账**（功能覆盖，不是代码行覆盖）：测点覆盖率与模块覆盖率、按模块、用例台账、**未覆盖清单**。
编排器机械做的：从 Controller 枚举端点、从 views / pages.json 枚举界面入口、取本轮全量用例台账，把测点对到用例并标证据
级别——端点按「用例源码里引用了它的路径」，界面入口按页面对象 / 用例体里的路由字面量 / 按菜单文字进入
（`navigateToMenuByText` ↔ `MenuSync.cs` 的菜单名）。你做的只有三件——给每个未覆盖端点写原因编码与手工测试建议、给
机械对不上的界面入口定归属（先核对 `todo` 里列出的候选用例）、把跨模块的业务流程加进清单（Python 通道的清单全部由你
按 `TEST_PLAN.md` 给）。已覆盖必须指到本轮通过的
用例，工具会核对。每轮都跑（只读、秒级）；正式报告引用结论所依据的那一轮。口径、`coverage-notes.json` 的格式、原因编码表、
两条通道各补什么，见 `references/coverage.md`。

在其基础上写正式报告 `report.md`（同目录）：结论（风险级别与执行模式放第一屏）、范围与环境、覆盖率与未覆盖清单、执行结果
（含跳过项及原因）、被动发现、风险分级与阻断结论；自动修复模式有修复轮次再加修复过程，只测不修模式第 7 节写
失败归因与建议——写法与四级风险判定见 `references/report-format.md`。多项目并行的一轮，「范围与环境」里写上本轮的
隔离身份（槽位、端口、测试库、Redis 前缀）与是否和其他项目同时跑（影响默认 worker 数）。`cleanup` 在 `report` / `coverage`
之后做，它只关本项目自己的环境——共享的 PostgreSQL / Redis 由编排器统一管理，`cleanup` 不停（`notes` 里会说明）；
清理不干净退出码 1，按 `notes` 处理并写进报告（Python 通道本轮起的 compose 服务没停成——stop 失败或 compose 不可用——也是 1，
原因在 `notes` 里）。

### 阶段 5——修复闭环（自动修复模式）/ 失败归因建议（只测不修模式）

**自动修复（默认）**：没有全绿时：归因（三类）→ 需要改产品代码的先过用户确认 → 修复回工作流 → 重跑受影响的子集 →
重跑全量 → 重新过 `flow-review`。每一轮怎么判、确认门怎么问、什么情况停下来回报，见 `references/fix-loop.md`。

**只测不修**：没有全绿时只做只读归因——按 `references/fix-loop.md` 的判据分类、收集证据（日志、截图、规格），
必要时可单独重跑一次确认是否偶发（仍不改产品代码与已有用例）；不修改产品代码、不改已有用例、不写 `test.fixme`、不重跑修复轮次。
把每个失败项的类别、证据、建议修法与建议回归范围写进报告第 7 节「失败归因与建议」，交付后停止。用户随后要求修复时，
从该归因结论转入自动修复模式（产品代码修复照旧过确认门）。

### 编排器速查

| 子命令 | 作用 | 退出码 |
|---|---|---|
| `detect <项目根>` | 只读探测：通道、套件完整性、依赖、Docker 三态、外部模式配置、残留、多项目并行的隔离身份（`isolation`）、共享基础设施状态（`sharedInfra`）与机器卫生（`machineHygiene`：底座「机器卫生」预检的行、CPU 基线、本套件没登记的 Playwright） | 0 正常；2 有阻断项 |
| `start <项目根> [选项]` | 预检后后台起一轮，立即返回 `runId`；TS 子集 `--grep/--project`，连 Service 微服务 `--with-service`（默认不连，微服务用例带原因跳过）；全量时现算规模提示（`--list` 条数 + 上一轮全量的耗时与运行时，取不到就不写数字）；默认 4 个 worker，其他项目有 E2E 在跑时自动下调（`--workers` 覆盖）；支持隔离的底座先定槽位、写 `e2e.isolated.env`、拉起 / 复用共享的 PostgreSQL / Redis；底座带机器卫生预检且有没登记的 Playwright 时派生前拦下；小程序工程默认跑微信运行时，用户主动提出或确认用 H5 时加 `--mp-runtime h5`；Python `--stage/--only/--compose/--env` | 0；2 不具备条件（阻断项、残留、机器卫生拦下、选项与通道不匹配，没装微信开发者工具且没显式选 h5，或共享基础设施拉不起来） |
| `deploy <项目根> [--mp-runtime]` | 一键部署：同步转调底座（起环境 + 测试数据 + 在开发者工具打开小程序），不跑用例，环境保持运行，卡片原样转出；支持隔离的底座同样先定槽位、备好共享实例 | 0 成功；2 用法或前置不满足（老底座、未安装）；其余为底座退出码 |
| `status / wait` | 查一轮状态 / 阻塞到结束 | 3 在跑；0 / 1 已结束；2 出错 |
| `report <项目根> [--run-id]` | 由结果生成结果附录 `results.md`，输出带耗时构成 `timings`（TS 通道含按项目的耗时合计 / 占比 / 起止）与预检的机器卫生行 | 0 全绿；1 非绿 |
| `coverage <项目根> [--run-id] [--notes 文件]` | 覆盖对账：测点清单（Controller 端点 / 界面入口 / notes 补的流程）× 本轮全量用例台账，写 `coverage.md` / `coverage.json`；输出里的 `reportBlock` 是给正式报告第 3 节的现成一段 | 0 对账完成；1 还有没交代的项（`todo`）或 notes 写错了（`problems`） |
| `cleanup <项目根>` | TS 关本项目环境并确认无残留（不停共享的 PostgreSQL / Redis）；Python 停本轮接管的 compose 服务 | 0 干净；1 仍有残留（含本轮起的 compose 服务没停成，notes 说明原因） |
| `env external <项目根> …` | 写入外部模式凭据（密码打码、`--force` 备份合并）；项目已被编排器隔离过时一并移走 `e2e.isolated.env` 的数据层配置 | 0；2 校验或前置不满足 |
| `infra [status\|up\|down] [--purge]` | 多项目并行的共享测试基础设施（`thirdnet-e2e-shared`，`127.0.0.1:55450` / `56395`）：`status` 只读查看（缺省）；`up` 拉起并等就绪；`down` 停掉（保留数据卷），`down --purge` 连数据卷一起删（不可恢复，先向用户确认）。日常不用碰——`start` / `deploy` 自动拉起，`cleanup` 从不停它 | 0 成功；2 状态未知 / 停止失败 / 用法错误 |

产物都在 `<套件目录>/.e2e-runtime/orchestrator/<runId>/` 下（已被忽略）：`run.json`（多项目并行的一轮带 `isolation`：
槽位、端口、测试库、Redis 前缀）、`output.log`、
`results.md`、`coverage.md` / `coverage.json` 与你写的 `coverage-notes.json`，以及你写的 `report.md`。TS 的 HTML 报告在
`e2e/playwright-report/index.html`，失败现场在 `e2e/test-results/<用例>/`；Python 的失败截图在
`testing/artifacts/screenshots/`。

## 产出文档

- **用例**：TS——`e2e/business/<模块>.spec.ts`（小程序 `e2e/business/minigram/<模块>.spec.ts`）与端点登记 `e2e/business/permission-matrix.mjs`
  （都在 `business/` 里，归项目所有），要跳过框架用例改 `e2e/target.json`，只动这两处；Python——`testing/tests/test_s<N>_<模块>.py` + `STAGES` 登记 +
  `TEST_PLAN.md` 同步。
- **结果附录**：`<套件目录>/.e2e-runtime/orchestrator/<runId>/results.md`（编排器生成，含耗时构成）。
- **覆盖对账**：同目录 `coverage.md` / `coverage.json`（编排器 `coverage` 生成：测点与模块覆盖率、按模块、用例台账、
  未覆盖清单、全量测点台账）与 `coverage-notes.json`（你写的判定：原因编码、手工测试建议、补的流程）。
- **正式报告**：同目录 `report.md`（按 `report-format.md` 写）；第 1 节写明执行模式（自动修复 / 只测不修），
  小程序用例本轮用的运行时（`wechat` / `h5` / 无小程序）写进「范围与环境」，第 3 节是「覆盖率与未覆盖清单」
  （数字与清单取自 `coverage.md`，不自己数）；多项目并行的一轮，「范围与环境」带本轮的隔离身份（槽位、端口、
  测试库、Redis 前缀）。只测不修模式第 7 节是「失败归因与建议」。
- **交付说明里的测试结论**（交给入口技能与 `flow-review`）：执行模式、本轮范围、通过 / 失败 / 隔离数、风险级别、
  覆盖率（测点与模块，注明是功能覆盖）、未覆盖项与原因、需要用户手工验证的清单（测点 + 原因 + 手工测试建议；`todo`
  类单独点名问要不要现在补）、隔离中的产品缺陷清单（只测不修为「无（未隔离）」；底座自带的隔离另列一句「框架已知缺陷 D 系列，不计入」）、
  本轮未纳入的用例（条数与原因）、本轮用到的外部组件（环境未隔离的部分）。
  只测不修时注明「未修复」，不把失败写成已修或已隔离。**最后的回复里把未覆盖清单原样列给用户**，不要只报一个百分比。

## 完成判据

- [ ] 正式报告 `report.md` 已写（按 `references/report-format.md`），结论在第一屏
- [ ] 结论写全：执行模式、本轮范围、通过 / 失败 / 隔离数、风险级别、功能覆盖率（测点与模块，注明是功能覆盖）、未覆盖项与原因、需要用户手工验证的清单、隔离中的产品缺陷清单、底座自带的隔离与本轮未纳入的用例（单列，不计入隔离数）、本轮用到的外部组件
- [ ] `coverage` 退出码 0——未覆盖项逐条有原因编码与手工测试建议
- [ ] `cleanup` 无残留；清不掉的已按 `notes` 处理并写进报告
- [ ] 没全绿时：自动修复模式已走修复闭环（产品代码的修复回了 `flow-backend` / `flow-frontend` 并过了确认门，全量重跑过）；只测不修模式报告第 7 节有失败归因与建议，结论注明「未修复」
- [ ] 最后的回复里把未覆盖清单原样列给用户，不只报一个百分比

## 用到的技能

| 技能 | 分工 |
|---|---|
| `thirdnet-fullstack` | 流程路由：功能开发完成后把「可测清单」交给本技能，收尾清单核对测试结论 |
| `flow-backend` / `flow-frontend` | 实际修复（产品代码）；本技能只带结论回去，不动手 |
| `flow-review` | 代码审查；修复闭环结束后重新过一遍 |
| `tool-upgrade` | ThirdNet 项目没有 `e2e/` 时升级模板；升级后回归由它自己按「两轮协议」跑，本技能不介入 |
| `flow-scaffold` | 测试底座接线（底座怎么找前端工程、旧模板怎么写 `e2e/target.json`）只在它那里写全 |
| `flow-deliver` | 交付用文档（含测试用例文档）；本技能的结论可以作为它的素材 |
| `webapp-testing`（外部技能，可选） | 一次性浏览器验证，不入库；没装就跳过这一项 |

## 下一步

- 全绿，或结论已交付 → `flow-review`（带上测试结论与报告路径）。
- 没有测试底座 → 跳过本环节直接审查，并在交付说明写明「项目无测试底座，未补用例」。
- 只测不修且没全绿 → 交付后停止，等用户决定是否转自动修复模式；用户要求修复时从报告第 7 节的归因结论转入。

## 参考索引（到了对应阶段再读，别一次全读）

**共用**：
- `references/environment.md`——阶段 1：Docker 优先的决策树、外部组件要求、compose 接管三点确认、组件边界。
- `references/report-format.md`——阶段 4：正式报告七节结构、四级风险判定、阻断结论怎么下（含只测不修模式的写法）。
- `references/coverage.md`——阶段 4：覆盖对账的口径（功能覆盖，不是代码行覆盖）、证据级别、`coverage-notes.json` 的格式、
  原因编码表、两条通道各补什么、未覆盖清单怎么交给用户手工测。
- `references/fix-loop.md`——阶段 5：两类执行模式的边界、三类归因判据、确认门、重跑顺序、何时停下回报。
- `scripts/e2e-orchestrator.mjs`——编排器；`e2e-isolation.mjs`（槽位 / 端口 / 库名 / 键前缀的派生与机器级状态）与
  `e2e-shared-infra.mjs`（共享 PostgreSQL / Redis 的起停）是多项目并行的实现，`e2e-coverage.mjs` 是覆盖对账的实现；
  同目录的 `*.test.mjs` 是它们的单测（`node --test`）。

**ThirdNet 通道**：
- `references/wechat-devtools.md`——微信运行时：开发者工具的安装三步、各状态引导、运行时选择与一键部署。
- `references/case-design.md`——阶段 2：从端点 / 权限标注 / 校验规则推导用例，编号规则、骨架、写法约定。
- `references/ts-test-index.md`——底座的目录索引：框架用例按目录的分布（spec / 用例数 / 覆盖的范围）、项目自维护的部分、给新模块补用例落在哪。
- `scripts/skeleton-typecheck.mjs`——维护用：底座夹具 / 辅助 API 变了之后，拿一份真实 `e2e/` 给 case-design
  的骨架做类型检查（`node scripts/skeleton-typecheck.mjs <e2e 套件目录>`）。日常不需要跑。
- 被测项目里的 `e2e/README.md` 与 `e2e/business/README.md`——底座契约（随模板下发，永远以项目里那份为准）。

**Python 通道**：
- `references/python-bootstrap.md`——首次生成四步、迭代补用例、变体选择、正确落点。
- `references/principles.md`——5 条原则深入讲解 + 为什么负向用例是「按钮不存在」而非「403」。
- `references/discovery.md`——探索操作手册（「按项目自动生成」的引擎）。
- `references/architecture.md`——`lib/` 分层、每文件职责、命名约定。
- `references/web-element-plus.md` / `mobile-uniapp.md`——两个快速通道变体。
- `references/negative-testing.md`——权限按钮 / 菜单不存在；冲突 toast + `expect_response` 兜底。
- `references/verification.md`——py_compile、活校准门（可达即强制）、降级标注 UNVERIFIED、交付。
- `examples/worked-example.md`——一套完整建好的参考套件。
- `assets/`——lib-skeletons（通用层）+ adapt-skeletons（适配层）+ testing.gitignore。

## 非目标

- 不写框架用例、不改页面对象与夹具、不维护底座副本。
- 不跑单元 / 组件测试，不做性能压测；不做 CI 接入；不做老项目旧测试代码的迁移。
- 不做代码行 / 分支覆盖：那要给被测项目插桩，违反「被测项目零改动」，Python 通道纯 UI 也拿不到。覆盖率一律是功能覆盖
  （测点 × 本轮用例对账），不设硬阈值。
- 不替用户编造凭据；不为任意技术栈生成 compose（Python 通道只用项目已有的 compose 文件）。
