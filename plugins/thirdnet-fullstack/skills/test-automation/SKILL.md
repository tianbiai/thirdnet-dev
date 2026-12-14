---
name: test-automation
description: >
  ThirdNet Admin 模板生成的项目（根目录有 .template-version.json）的自动化测试编排：项目自带随模板下发的 TS 测试底座
  e2e/（Playwright，接口与界面混合口径）时，负责探测 → 起隔离环境 → 后台执行并轮询 → 报告与风险分级 → 修复闭环，
  并指导往项目自维护的 e2e/business/ 补业务用例（从端点、权限串、校验规则推导）。当用户说"跑一下 e2e / 跑全量 /
  回归一遍 / 起测试环境 / 出测试报告 / 给这次改动补用例"，或功能开发完成（编码后、审查前）要走测试阶段时使用。
  不用于：非 ThirdNet 项目的纯 UI 黑盒套件生成（e2e-test-generator）、代码审查（fullstack-review）、
  交付用的测试用例文档（thirdnet-doc-generator——"测试用例 / 测试文档"这类触发词要的是给人看的文档，归它）、
  一次性的页面可用性检查（webapp-testing）。
license: MIT
metadata:
  version: "0.1.1"
  author: thirdnet
---

# ThirdNet 测试编排（只编排，不重写底座）

被测的是用 ThirdNet Admin 模板生成的项目。它自带一套随模板下发的测试底座 `e2e/`：框架内置模块的全栈回归用例、页面对象、
夹具、隔离环境脚本（一次性 PostgreSQL / Redis 容器、每轮空库），以及项目自维护的业务用例目录 `e2e/business/`。
本技能**只做编排**：探测项目形态、按需补业务用例、起环境、后台执行、出报告、带着结论走修复闭环；底座本身一行不改。
底座与技能之间只靠 `e2e/README.md` 这份契约对齐——夹具 API、编号规范、所有权、运行入口都以它为准，技能里不保存底座副本。

> **术语与位置**：下文命令里的 `<项目根>` 一律指 **Admin 解决方案根**——`dotnet new thirdnet-admin` 生成的 `{ProjectName}.Admin/`，即 `.slnx`、`.template-version.json` 与 `e2e/` 所在目录。用协调技能建项的全栈布局里，它在 `backend/{ProjectName}.Admin/`，**不是**全栈项目的最外层目录；两个前端工程在它外面（`frontend/web/`、`frontend/minigram/`）。底座从 Admin 模板 0.0.72 起自动识别两层内、以及上两级 `frontend/` 的前端工程，协调技能建的这种布局不用登记；旧模板（≤ 0.0.71）才要在 `e2e/target.json` 里指路（没写就补写，再重跑 `detect`）——写 `{ "webDir": "../../frontend/web" }`，有小程序且 `frontend/minigram/` 存在时再加 `"minigramDir": "../../frontend/minigram"`。
>
> `minigramDir` 只在该目录存在时写（指向不存在的目录会直接报错）。后文的「带测试底座」都指 Admin 解决方案根下有 `e2e/`。

编排器 `scripts/e2e-orchestrator.mjs` 是唯一的执行入口：不手写 `npm run test:isolated` 的轮询、不自己解析 Playwright 输出。

## 铁律

1. **只编排，不重写底座**。`e2e/` 下除 `business/` 与 `target.json` 外全部归模板所有（升级时整体覆盖）——要改框架用例、
   页面对象、`env/` 时停手：把问题记进报告的「被动发现」回报用户。往项目里手工拷入或升级底座也不做（那是
   `thirdnet-template-upgrade` 的事）。框架用例断言的是框架行为，项目合理改了框架行为（删菜单、改编排）时，把对应用例
   写进 `e2e/target.json` 的 `exclude`，不删不改用例文件。
2. **后台执行 + 轮询 + 结束必清理**。一轮全量 6 ~ 8 分钟（500 条框架用例上下，另加项目业务用例），超过执行环境单条命令
   的时限。`start` 立即返回，`wait` 放进后台任务，结束后 `report` + `cleanup`——任何一步失败或会话被中断，恢复后第一件事是
   `detect` 看残留。不在前台阻塞着等一轮跑完。
3. **同一台机器、同一时间只跑一轮**。同一个套件目录的运行产物落在固定位置，并发两轮会互相停服务、删发布目录，成片假失败；
   一轮在跑的时候也不要跑构建、单测或另一套 E2E——环境整体变慢的那几秒里，界面用例会因等待超时而失败
   （2026-12-13 模板仓实测：变慢的 10 秒里 2 条既有用例超时，同一份代码空载重跑 506 条全绿）。
4. **被测项目零改动**。不改项目的源码、配置、依赖；底座会在 `Admin/**/` 下写 `bin/`、`obj/`（正常构建产物），发布物、日志、
   报告都落 `e2e/` 下的运行产物目录。测试库只能是 `thirdnet_e2e`，任何模式下都不碰开发库。
5. **失败不许消音**。不放宽断言、不写 `test.skip()`、不删用例。查出产品缺陷时按套件惯例在用例体第一行写
   `test.fixme(true, '<原因，日期，缺陷编号>')` 隔离，缺陷记进 `e2e/business/README.md` 的「缺陷记录」（项目自己的，没有这一节就新建；
   `e2e/README.md` 里那份记的是框架的缺陷，归模板所有，不往里写），回报用户。没写原因的跳过与未执行在
   风险分级里一律按 P1 起算。
6. **先归因，再动手，每轮修复前过确认门**。失败分三类（用例自身 / 产品缺陷 / 环境与负载），处置各不相同；产品代码的修复
   回 `backend-workflow` / `frontend-workflow`（Write / Edit 要过合规门），不在本技能里顺手改。细则见 `references/fix-loop.md`。

## 何时用 / 何时不用

**用**：Admin 解决方案根带测试底座 `e2e/`，需要跑一轮、补一批业务用例、出一份测试报告，或走完「功能开发完成 → 测试 → 审查」里的测试阶段。
框架仓自己（`e2e-tests/`，测参考实现）同样可用，把套件目录当项目根传进去即可。

**不用**于：
- 非 ThirdNet 项目的测试 → `e2e-test-generator`（纯 UI 驱动的 Python 套件）。
- 代码审查 → `fullstack-review`（本技能的结论是它的输入之一）。
- 要一份给人看的测试用例 / 测试文档 → `thirdnet-doc-generator`（本技能产出的是可执行的用例与运行结果，不是交付文档）。
- 「这个页面现在能不能用」的一次性检查 → `webapp-testing`。
- 项目里只有 `testing/`（Python 套件）→ 本技能的执行与报告不支持，如实说明。
- Admin 解决方案根没有 `e2e/`、项目里也没有 `testing/` → 没有可跑的东西：如实写进交付说明，**不要**为了跑测试去引入底座（升级模板会带下来）。

## 工作流（五个阶段，按顺序）

```
阶段 0 探测 → 阶段 1 环境 → 阶段 2 补用例 → 阶段 3 执行（先子集、后全量）→ 阶段 4 报告 → 阶段 5 修复闭环
  detect 只读    首次装依赖      有功能改动才做                                 没全绿才做
```

阶段 5 的出口：用例自身的问题 → 回阶段 2 改用例；产品缺陷 → 确认后回工作流修。两种都接着
「重跑子集 → 重跑全量 → 重过 `fullstack-review`」，全绿后回阶段 4 出最终报告。

### 阶段 0——探测（只读，零副作用）

```bash
node ${CLAUDE_PLUGIN_ROOT}/skills/test-automation/scripts/e2e-orchestrator.mjs detect <项目根>
```

退出码 2 表示有阻断项。按输出逐项判断，不猜：

| 看到什么 | 怎么做 |
|---|---|
| `channel` = `none` | 没有可跑的测试。停，写进交付说明；不引入底座 |
| `channel` = `python` | 只有 `testing/`。本技能不支持其执行与报告，如实说明 |
| `blocking`：`e2e/` 里有 spec 但不是完整的底座 | 升级前的旧测试代码。本技能不迁移——请用户确认后人工删除或迁移 |
| `blocking`：Node / .NET / Docker / 布局 / 没装依赖 | 逐条照提示处理（布局问题用 `e2e/target.json` 的 `backendCsproj` / `webDir` / `minigramDir` 指定） |
| `blocking`：没找到管理后台前端目录 | 先看识别范围：底座从 Admin 模板 0.0.72 起认 Admin 解决方案根下两层内、以及上两级的 `frontend/web` / `frontend/minigram`（目录存在且 `package.json` 声明了 `element-plus` / `@dcloudio/uni-app` 才采用），协调技能的标准嵌套布局不用登记。核对管理后台前端已建、落在范围内、声明了 `element-plus`；目录名或位置不在范围内时才在 `e2e/target.json` 写 `{ "webDir": "../../frontend/web" }`（有小程序且 `frontend/minigram/` 存在时加 `"minigramDir": "../../frontend/minigram"`），重跑 `detect`。旧模板（≤ 0.0.71）的底座自己没有这条回退——`detect` 过了，起环境时底座仍会报「未找到管理后台前端目录」，同样写这两个键后重新 `start` |
| 起环境 / 起开发服务器时报 `E2E_WEB_DIR` / `E2E_MINIGRAM_DIR 指向的目录不存在` | `e2e/target.json` 里的目录写错了，或小程序还没建就写了 `minigramDir`：核对路径（相对 Admin 解决方案根），目录不存在的项删掉——`minigramDir` 这一项 `detect` 不拦，到起环境才报；`webDir` 指错时 `detect` 就会以「没找到管理后台前端目录」拦下 |
| `warnings`：有上一轮的残留 | 先 `cleanup`；清不掉的按输出里的进程号、端口名确认与本项目无关，再考虑 `start --force` |
| `layout.minigram` 为 `null` | 没有小程序前端，只跑 `admin` 与 `admin-config` 两个项目——如实写进报告，不算缺口 |
| `env.mode` = `external` | 库连的是现成的测试服务器（`e2e/.e2e-runtime/e2e.local.env`）。提醒用户：每次起环境都会清空测试库 `thirdnet_e2e` 与键前缀范围内的 Redis 数据 |

### 阶段 1——环境

底座的环境由 `start` 一条命令拉起（起环境 → 跑用例 → 不论成败关环境），不需要单独 `env:up`。本阶段只做两件事：

- **首次装依赖**（`detect` 的 `warnings` 会提示）：`cd e2e && npm install && npx playwright install chromium`。
  前置条件是 Node 22+、Docker（docker 模式）、.NET 10 SDK，且 **NuGet 源已配置**——生成的项目不带 `nuget.config`，
  底座 `dotnet publish` 被测后端时要还原 `ThirdNet.Vibe.*`。
- **确认这一轮的范围**：跑子集（本次改动涉及的编号前缀，`--grep` + `--project=admin`）还是全量（不带参数）。微服务要一起测时
  加 `--with-service`。

不替用户创建 `e2e.local.env`（里面有凭据）；用户要求连外部测试服务器时，字段含义见 `e2e/README.md`「凭据配置」。

### 阶段 2——补业务用例（本次有功能改动才做）

输入是两个子代理返回的「可测清单」（端点 + 权限串 + 有校验的字段）、项目的 `spec.md` / `specs/{页面}.md`，以及 Controller 上的
权限标注与 Service 里的分支。把新增 / 变更的功能写进 `e2e/business/`：每个端点至少一条正向用例，带权限串的加「不授该权限」，
有校验规则的字段加负向用例。推导方法、编号、骨架、必须遵守的写法约定见 `references/case-design.md`。

写完先过静态检查：`cd e2e && npx tsc --noEmit -p tsconfig.json`（0 错误）与
`node --test env/test-id-uniqueness.test.mjs`（编号唯一性守护——它扫 `business/` 与 `business/minigram/` 两处直接放的 spec，
所以业务用例平铺在这两处，不要再往下分子目录）。

### 阶段 3——执行

```bash
ORCH=${CLAUDE_PLUGIN_ROOT}/skills/test-automation/scripts/e2e-orchestrator.mjs

# ① 子集：本次改动涉及的用例（--grep 可给多次；别点名 admin-config / minigram-config，编排器会拒绝）
node $ORCH start <项目根> --grep BIZ-ORDER --project=admin
node $ORCH wait  <项目根> --run-id <runId>          # 放进后台任务，用它的退出作完成通知

# ② 子集绿后跑全量（不带参数就是全量）
node $ORCH start <项目根>
node $ORCH wait  <项目根> --run-id <runId>
```

- `start` 返回 `runId` 与日志路径；输出落在 `e2e/.e2e-runtime/orchestrator/<runId>/output.log`。
- `wait` 的退出码：0 全绿；1 没全绿（接着 `report`）；3 还在跑（执行环境没有后台任务时，用前台 `wait --timeout 540` 反复轮询，
  见到 3 就再执行一次，**不要重复 `start`**）；2 用法或环境错误（读 stderr，中文提示里写了怎么办）。
- 跑的期间不做任何占资源的事；要看进度用 `status`，不要反复读整份日志。
- `--grep` 不一定把范围筛小：只要命中的用例落在 `admin-config` / `minigram-config` 里（标题多含「登录」），Playwright 会把
  它们依赖的 `admin` / `minigram` 整体拉进来，等于全量。`start` 的输出里有这条提示时，按提示加 `--project`。
- 后台轮次不能带 `--debug` / `--ui`；要保留现场用 `-- --trace on`。

### 阶段 4——报告

```bash
node $ORCH report <项目根> --run-id <runId>     # 写 e2e/.e2e-runtime/orchestrator/<runId>/results.md
node $ORCH cleanup <项目根>                     # 关环境，确认进程 / 端口 / 容器 / 轮次都没有残留
```

`report` 产出的是**结果附录**（只陈述结果 + 自动风险分级）。在这份附录的基础上写正式报告 `report.md`，与附录放在同一目录。
结构固定：结论（风险级别放第一屏）、范围与环境、覆盖与缺口、执行结果（含跳过项及原因）、被动发现、风险分级与阻断结论，
有过修复轮次时再加修复过程——每节的写法与四级风险的判定见 `references/report-format.md`。`cleanup` 在 `report` 之后做；
清理不干净时退出码为 1，按 `notes` 处理并写进报告。

### 阶段 5——修复闭环

没有全绿时：归因（三类）→ 需要改产品代码的先过用户确认 → 修复回工作流 → 重跑受影响的子集 → 重跑全量 → 重新过
`fullstack-review`。每一轮怎么判、确认门怎么问、什么情况停下来回报，见 `references/fix-loop.md`。

## 编排器速查

| 子命令 | 作用 | 退出码 |
|---|---|---|
| `detect <项目根>` | 只读探测：通道、底座完整性、布局、依赖、残留 | 0 正常；2 有阻断项 |
| `start <项目根> [选项]` | 预检后后台起一轮，立即返回 `runId` | 0；2 不具备条件（阻断项或残留） |
| `status <项目根> [--run-id]` | 查一轮的状态，不等待 | 3 在跑；0 / 1 已结束（绿 / 非绿） |
| `wait <项目根> [--run-id] [--timeout 秒]` | 阻塞到结束 | 0 / 1 已结束；3 等满了仍在跑；2 出错 |
| `report <项目根> [--run-id]` | 由 JSON 报告生成结果附录 `results.md` | 0 全绿；1 非绿 |
| `cleanup <项目根>` | 关环境并确认无残留 | 0 干净；1 仍有残留或 `env:down` 失败 |

`start` 的选项：`--grep 文本`（可多次，取并集）、`--project 名`（可多次）、`--workers N`（机器吃紧时用 4）、`--with-service`、
`--force`（越过残留检查，仅在确认残留与本项目无关后使用）、`-- <playwright 参数>`（原样透传）。

产物都在 `e2e/.e2e-runtime/orchestrator/<runId>/` 下（已被底座的 `.gitignore` 忽略）：`run.json`、`output.log`、`results.md`，
以及你写的 `report.md`。HTML 报告在 `e2e/playwright-report/index.html`，失败现场（截图、录像、页面快照）在 `e2e/test-results/<用例>/`。

## 与其它技能的边界

| 技能 | 分工 |
|---|---|
| `thirdnet-fullstack` | 流程路由：功能开发完成后把「可测清单」交给本技能，收尾清单核对测试结论 |
| `backend-workflow` / `frontend-workflow` | 实际修复（产品代码）；本技能只带结论回去，不动手 |
| `fullstack-review` | 代码审查；修复闭环结束后重新过一遍 |
| `thirdnet-template-upgrade` | 升级后回归由它自己按「两轮协议」跑（要保留两轮结果做跨轮比对），本技能不介入 |
| `e2e-test-generator` | 非 ThirdNet 项目的纯 UI 黑盒套件（Python，`testing/`） |
| `thirdnet-doc-generator` | 交付用文档（含测试用例文档）；本技能的结论可以作为它的素材 |
| `webapp-testing` | 一次性浏览器验证，不入库 |

## 参考索引（到了对应阶段再读，别一次全读）

- `references/case-design.md`——阶段 2：从端点 / 权限标注 / 校验规则推导用例清单，编号规则、骨架、写法约定。
- `references/report-format.md`——阶段 4：正式报告的七节结构、四级风险的判定、阻断结论怎么下。
- `references/fix-loop.md`——阶段 5：三类归因的判据、确认门、重跑顺序、什么时候停下来回报。
- `scripts/e2e-orchestrator.mjs`——编排器；`scripts/e2e-orchestrator.test.mjs` 是它的单测（`node --test`）。
- `scripts/skeleton-typecheck.mjs`——维护用：底座的夹具 / 辅助 API 变了之后，拿一份真实的 `e2e/` 给 `case-design.md` 的骨架做类型检查
  （`node scripts/skeleton-typecheck.mjs <e2e 套件目录>`）。日常使用不需要跑它。
- 被测项目里的 `e2e/README.md` 与 `e2e/business/README.md`——底座契约（随模板下发，永远以项目里那一份为准）。

## 输出形态

- **用例**（有功能改动时）：`e2e/business/<模块>.spec.ts`，小程序侧在 `e2e/business/minigram/<模块>.spec.ts`；要跳过框架用例时
  改 `e2e/target.json`。只动这两处。
- **结果附录**：`e2e/.e2e-runtime/orchestrator/<runId>/results.md`（编排器生成）。
- **正式报告**：同目录 `report.md`（按 `report-format.md` 写）。
- **交付说明里的测试结论**（交给协调技能与 `fullstack-review`）：本轮范围、通过 / 失败 / 隔离数、风险级别、未覆盖项与原因、
  隔离中的产品缺陷清单。

## 非目标

- 不写框架用例、不改页面对象与夹具、不维护底座副本。
- 不跑单元 / 组件测试（Vitest、xUnit），不做性能压测。
- 不支持 Python 套件（`testing/`）的执行与报告。
- 不做 CI 接入；不做老项目旧测试代码的迁移。
