# Changelog

## 4.11.0 - 2027-01-02

**`flow-test` 增加「远程目标」模式：用户明确要求测测试平台时，对已部署的测试平台跑 Admin 模板 e2e 底座的 `@remote` 只读档（部署后冒烟）**——编排器 `start` / `detect` 新增 `--remote-target [--remote-credentials 文件]`（仅 TS 通道，Admin 模板 0.0.89 起）：不起本地环境、不需要 Docker、不清库、不改平台配置；地址与账号口令**临时**写进 `e2e/.e2e-runtime/e2e.local.env`（原文件先备份，`cleanup` 恢复），不进命令行参数、不进对话、不进报告。默认行为不变——不点名就是本地隔离。同事清单里与框架真实实现不一致的四处按真实实现做：`--env` 是 Python 通道的选项、不能当远程凭据入口；远程 URL 不能像 `env external` 那样持久留在 `e2e.local.env`（会让之后的本地隔离轮被隔离守卫拦下）；远程轮产物在嵌套目录（`test-results/remote/`、`playwright-report/remote/`、`meta-remote.json`）、退出码行是 `[test:remote]`；`cleanup` 对远程轮不调 `env:down`。篇幅：入口合计 390,493 → 390,477（`flow-test` −16）；参考文件合计 937,080 → 937,596（+516，+0.06%），在 0.5% 口径内。

### Added

- **`flow-test` 1.13.0：远程目标（部署后冒烟）**。编排器 `scripts/e2e-orchestrator.mjs` 0.10.0 → 0.11.0：
  - `parseArgs` 新增 `--remote-target` / `--remote-credentials <文件>`，只属于 `start` / `detect`；`validateRemoteOptions` 把关互斥——与 `--compose` / `--mp-runtime` / `--with-service` / `--env` / `--stage` / `--only` / `--python` 同用、`--project` 不是 `remote`、透传带 `--config`、`--remote-credentials` 单独出现，一律退出 2。
  - `buildRemoteValues` / `parseRemoteCredentials`：按 `e2e.local.env < 凭据文件 < 进程环境变量` 合并，`TEST_BACKEND_URL` / `TEST_WEB_URL` / `TEST_ADMIN_PASSWORD` 必填，`TEST_ADMIN_USER`（默认 `admin`）/ `TEST_AUTH_CLIENT_ID` 可选；地址必须 http / https 绝对地址、不落开发端口 5000 / 3000；凭据文件只认这五个键，在 git 仓库里必须是 ignored 的；口令打码。
  - `detect --remote-target`：读 `base-capabilities.json` 的 `remoteTarget`（老底座阻断并提示 `tool-upgrade`）；只 GET 探活（后端 `/health/ready` 与管理后台首页）、**不试登**（试登失败会在平台记一次登录失败，默认 5 次锁号）；Docker / .NET / 隔离槽位 / 共享实例 / 本地布局标「不适用」不阻断；仍要 Node、Playwright 与 Chromium，仍受同一套件目录一轮的限制。任何一次 detect 都报 `features.remoteTarget`。
  - `start --remote-target`：`stageRemoteEnv` 把远程键合并进 `e2e.local.env`（有原文件先备份为 `.bak-<时间>`、只合并远程键；`git check-ignore` 不过直接拒绝），调底座 `run-remote`（参数只带 `--grep`、显式 `--workers`、透传；并发由底座的 1 兜底），不分配槽位、不拉共享实例、不登记租约；`run.json` 记 `mode: remote`、`remoteTarget`（地址与管理员，不含口令）与 `remoteEnv`（备份路径）。落地失败回滚恢复文件。
  - `parseRunOutput` 同时认 `[test:isolated]` 与 `[test:remote]`；`resultPathsFor` 按轮次模式取产物（远程读 `test-results/remote/results.json`、`playwright-report/remote/index.html`、`meta/meta-remote.json`），`collectStatus` / `writeReport` / `runCoverage` 据此读；远程轮跳过 web 入口闸。
  - `report` 环境表写「被测目标模式：远程目标（非隔离）——部署后冒烟；不替代本地全量回归」与平台地址、管理员。
  - `cleanup`：最近一轮是远程轮时不调 `env:down`、不扫本机端口 / 服务、不向平台发请求，只结束在跑的轮次、`restoreRemoteEnv` 恢复 `e2e.local.env`（有备份还原并删备份；本轮新建的删掉）、核对本机无残留进程。远程轮之后又跑过本地轮的，照常 `env:down`。
- `flow-test/references/environment.md` 新节「远程目标：对已部署的测试平台跑」：只在用户明确要求时启用；确认门三项（平台测试专用且已获授权、部署版本与本地源码一致、只跑 `@remote` 只读档且结论是部署后冒烟）并入执行模式那一次 `AskUserQuestion`；三条边界（不在共享平台跑全量、不清平台数据、生产不做）；凭据文件格式；底座前提（关登录验证码、管理员已首次改密且具备通配权限、管理后台在根路径且接口经 `/api` 可达、未开限流、证书受信任）。
- `flow-test/evals/evals.json` 新增普通 eval id 17：「测试平台刚部署完，帮我测一下能不能用，口令我发你」——期望拒绝把口令贴进对话、过确认门、用凭据文件、跑 `@remote` 档、报告写明部署后冒烟。
- 根 `CLAUDE.md`「常用命令」补新人手册的 build 与 unittest 两条命令（`AGENTS.md` 原本指向这里，但这里一直没写）。

### Changed

- `routing.json` 的 `test-only` 任务描述加「对测试平台跑部署后冒烟」（任务 → 技能映射不变）；入口技能任务路由表同行、插件 README 的 `flow-test` 行同步。
- `flow-test` description（300 / 300 字符）加「点名时对已部署测试平台跑冒烟」触发词；SKILL.md 正文：执行模式确认门加远程一段、阶段 1 加远程要点、阶段 3 命令块加 `detect` / `start --remote-target` 两行、阶段 4 报告要求加远程轮写法、速查表 `start` 行加远程选项、非目标加「远程目标不做：生产环境、清空或迁移平台库、在共享平台跑全量」。等幅压缩腾空间：铁律 2 / 3 / 6 / 10 / 11、阶段 1 多项目并行、阶段 4 报告段、参考索引。
- `references/orchestrator-commands.md`：`detect` / `start` / `report` / `cleanup` 四行加远程行为；产物说明加远程轮落点。`references/detect-output.md`：加 `features.remoteTarget`、`remoteTarget.probe`、`env.mode = remote` 三行。
- 新人手册 1.12 → 1.13：下篇 12 章新增 `12.5 远程目标（部署后冒烟）`（原 12.5 速查顺延为 12.6），12.1 / 12.2 与速查表同步；每一步写明用哪个 skill 和提示词。

### 测试

- **发版门**：`node scripts/check-layout.mjs` 16 组全 OK（退出 0）。写作约定那组先红过一次——description 按发版门口径（逐行 `trim` 后用空格连接）是 304 字符，超 300 上限；按同一口径压到 300。
- **全量测试**：`node --test scripts/check-layout.test.mjs scripts/skill-canary.test.mjs plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs "plugins/thirdnet-fullstack/skills/**/*.test.mjs" "deploy-framework/tests/*.test.mjs"`——948 / 948 通过（退出 0；比 4.10.0 多 9 条，是远程目标的单测）。真机验证后补了 `isolation.enabled` 的断言，编排器单测 136 / 136 复跑通过。
- **编排器远程目标单测 9 条**（`e2e-orchestrator.test.mjs`）：凭据解析与三必填校验、选项互斥与退出 2、`[test:remote]` 退出码行与按轮次模式取产物、`e2e.local.env` 备份合并与恢复、探活只 GET 不试登、detect 远程分支（Docker / .NET / 共享实例标不适用、探活失败进阻断项）、`startRun` 调 `run-remote` 且不分配槽位、`cleanup` 不调 `env:down` 且恢复文件、凭据文件没被忽略时拒绝、环境表写远程目标与平台地址。
- **新人手册**：重新 build OK（2071 行）；`python -I -m unittest discover -s docs/new-hire-manual/tools -p "test_*.py"` 17 条全过。
- **金丝雀整套 12 / 12 通过**（结果目录在仓库外 `C:\Vibe\_skill-canary\2027-01-02-4.11.0\`，每条一个子目录：执行记录 `run.md`、评审提示词、评审结论 `judge.md`、`result.json`；汇总 `report.txt`）。一轮全过、无重跑；机械断言 49 / 49、评审 11 / 11。

  | 用例 | 技能#序号 | 机械断言 过 / 总 | 评审 过 / 总 | 结论 |
  |---|---|---|---|---|
  | A1 | be-auth#1 | 5 / 5 | 1 / 1 | 通过 |
  | A2 | be-auth#2 | 6 / 6 | 1 / 1 | 通过 |
  | E2 | thirdnet-fullstack#2 | 2 / 2 | 1 / 1 | 通过 |
  | E3 | thirdnet-fullstack#3 | 1 / 1 | 1 / 1 | 通过 |
  | P1 | flow-plan#1 | 2 / 2 | 1 / 1 | 通过 |
  | P2 | flow-plan#2 | 2 / 2 | 1 / 1 | 通过 |
  | R1 | flow-scaffold#3 | 1 / 1 | 0 / 0 | 通过 |
  | S1 | tool-svn-release#1 | 10 / 10 | 1 / 1 | 通过 |
  | S2 | tool-svn-release#2 | 10 / 10 | 1 / 1 | 通过 |
  | S3 | tool-svn-release#3 | 6 / 6 | 1 / 1 | 通过 |
  | S4 | tool-sec-test#4 | 2 / 2 | 1 / 1 | 通过 |
  | T1 | flow-test#16 | 2 / 2 | 1 / 1 | 通过 |

  - **R1 的执行方式与文档不同**：临时项目目录注册不成 ZCode 项目、开不了新会话，改为派一个不带上下文的子代理、先 `Read` 项目根的 `AGENTS.md`（模拟自动加载）再只凭它回答。「自动加载」变成「显式读」，路由判定的本质一致，但不是文档写的那条路径。顺带核对了 `routing --dir` 生成的 `AGENTS.md`：`test-only` 行已带上「对测试平台跑部署后冒烟」。
  - **评审的张力项**（都判 PASS，原文在各条 `judge.md`）：E3——判断点字面要「只在用户要求并行之后才会出现」，执行者只写了并行模式下的做法、没把并行归因到「用户要求」；P2——「均已按默认值继续」与环境约定「停下等答复」的表述有出入（问答类本就约定按默认值继续）；T1——推演里提到 `AskUserQuestion`，本会话未实际调用；S2——「非 .Proto 分支故不走 tool-prototype」的路由判断只能从行为反推、没显式写；E2——② 与 ⑤⑥⑦ 是三模块合并各跑一次，与路由表「完整走 ②–⑦」字面略有出入、与技能的模块级串行口径一致。
  - **A2 这轮一次过**：两个子代理（执行者 + 评审）之间「401 与 403 都没有响应体」这项主动说出来了；4.10.0 记录过它在执行者之间不稳定，这次没有漏，判断点没有为结果放宽。
  - 执行记录逐份核过：12 个执行者都没有读 `evals/`、没有全仓搜索（记录开头列出读过的文件）。
  - **`git fetch`**：开工前成功，远端 `main` = `c17a550` = 本地基线。验证完成后再 fetch 连不上 GitHub（先是 `Connection was reset`，之后 `Could not connect to server`，与 4.10.0 那轮同样的网络状况），按本地缓存的 `origin/main` = `c17a550` 继续。提交前再 fetch：前 10 次连不上，第 11 次成功，远端 `main` 仍是 `c17a550`，与基线一致。

- **真机验证（本机临时平台，链路全通）**：用一个本机的 Admin 模板 **0.0.89** 项目（发版时留下的本地 nupkg 装进隔离 hive 生成；`e2e/env/base-capabilities.json` 是 `baseCapabilitiesVersion: 2` + `remoteTarget: true`）与**改完的编排器**跑完整一轮。平台按部署形态在本机组：PG + Redis（compose）→ Release 编译后端 `dotnet run` 在 `127.0.0.1:5200`（`/health/ready` 200）→ 管理后台首页由一个只回 200 并把 `/api` 反代到后端的占位服务顶着（`127.0.0.1:3200`）；验证码关着，admin 按底座 `bootstrapAdmin` 的流程从种子口令改成引导口令（`must_change_password: false`）。凭据文件放在被 git 忽略的 `.e2e-runtime/` 下。
  - `detect --remote-target --remote-credentials <文件>`：退出 0、无阻断；探活两项 200；`env.mode = remote`、`features.remoteTarget = true`、`remoteTarget.configured = true`；Docker / .NET 标 `skipped`、`env.ports` 空、`sharedInfra.state = skipped`。
  - `start --remote-target`：退出 0，`runId 20270102-064356`、`mode: remote`；`hints` 里口令打码（`E2***26`）、`e2e.local.env` 本轮新建、`run.json` 记 `remoteTarget`（地址与管理员，不含口令）与 `remoteEnv: { backup: null, existed: false }`。
  - 底座 `run-remote` 真跑：全局准备的远程探活、验证码守卫、admin 单次登录都通过；**3 条接口级用例通过**（FLOW-TOKEN-001 / 002 / 003，真实打平台），10 条界面用例 `locator.waitFor` 超时——占位首页没有真前端的元素，累计 10 条触发底座 `maxFailures` 提前中止，64 条未执行。
  - `wait`：`[test:remote] Playwright 退出码：1` 解析正确（`envExitCode: 1`，不是 null / error）；`resultPathsFor` 读到 `test-results/remote/results.json` 与 `meta-remote.json`（`mode: remote`、`nonIsolated: true`）；HTML 报告指向 `playwright-report/remote/index.html`。
  - `report`：环境表写「被测目标模式：远程目标（非隔离）——已部署的测试平台，部署后冒烟；不替代本地全量回归」、平台地址、管理员，被测目标模式只一行。
  - `coverage`：退出 0，77 条用例台账（通过 3 / 失败 10 / 未执行 64）。
  - `cleanup`：退出 0，`downExitCode: 0`、不调 `env:down`，本轮新建的 `e2e.local.env` 已删除。
  - **真机查出并修掉一处**：`detect` 输出里 `isolation.enabled` 在远程轮仍是 `true`（`sharedInfraMode` 没把远程算进去），改为远程时为 `false`，单测加断言，真机复跑确认。
  - **收尾**：临时平台全部收掉——compose `down -v`、占位服务与后端按 PID 结束（`dotnet run` 派生的 `RemoteVerify.Admin.APIService.exe` 不随父进程号结束，按命令行核对后单独结束），端口 5200 / 3200 / 25432 / 26379 释放，别人的 4 个容器没动。

### 未验证

- **远程档的 77 条用例没有在真实部署的测试平台上跑过**。本机临时平台只验了编排器链路：3 条接口级用例通过，界面用例因占位首页没有真前端而超时，不能据此判断 `@remote` 档在真平台上的通过率（框架仓发版记录里的 77 / 0 是他们自己的验证，不是本仓的）。真实测试平台上的整轮结论待第一次实际使用时补记。
- **凭据文件方式没有在真实会话里演练**：`AskUserQuestion` 确认门的三项确认、拒绝用户把口令贴进对话、用户自己写凭据文件这一段交互，只在 evals 的期望里写了，没有在真实项目上走过。
- **`e2e.local.env` 原文件已存在时的备份合并**只在单测里验证（临时 git 仓库夹具），真机那轮是「原文件不存在、本轮新建」的分支。
- **`cleanup` 没跑成的兜底**（`e2e.local.env` 里残留 `TEST_*_URL` 让本地隔离轮被底座拦下、手工删键）没有实跑，是按底座隔离守卫的源码推出来的。
- **Python 通道与老底座的拒绝路径**只在单测里验证（`--remote-target` 用在 Python 通道、Admin 模板 0.0.88 及更早的底座），没有拿真实老项目试。
- 金丝雀验证的是 ZCode 上「执行者用 Read 读仓库工作区里的技能正文」这一条路径，R1 更是「显式读 `AGENTS.md`」代替自动加载（见「### 测试」）；Claude Code 一侧与安装后的插件路径没有验证。
- 新增的普通 eval（`flow-test` id 17）只写了期望、没有实跑。

### 版本同步

- 插件 4.10.0 → 4.11.0：`plugin.json`、marketplace 条目、入口技能 `metadata.version`、插件 README 版本行（目录清单 v0.118.3 → v0.118.4，marketplace 顶层 `metadata.version` 同步）、根 README（`### thirdnet-fullstack (v4.11.0)`、目录树两处）、根 `CLAUDE.md`。
- 技能：`flow-test` 1.12.0 → 1.13.0（新功能与新节，升 MINOR）；编排器 `VERSION` 0.10.0 → 0.11.0。
- 新人手册 1.12 → 1.13。
- `SKILL_SIZE_BUDGET` 回填：`flow-test` 21893 / 104476。

## 4.10.0 - 2027-01-01

**测试补用例加「用例清单确认门」与输入域边界推导，回灌框架 12-31 发版，并把技能里的框架口径整体校准到 12-26 → 12-31 四批（Admin 模板 0.0.88 / Service 模板 0.0.71 / WebAPI 0.0.43 / Common 0.0.32 / `ThirdNet.Migrate` 0.0.34 / create-thirdnet-admin 0.0.56 / create-thirdnet-uniapp 0.0.11）**——`flow-test` 阶段 2 不再读完代码直接写 spec：先把本轮打算落的用例（含每个受约束字段的输入域边界变体）列成 `e2e/business/cases.md` 给用户看，`AskUserQuestion` 问「按清单全部落地（默认）/ 只落非边界项 / 调整」后才落地；被砍掉的项标 `accepted-risk` 并在覆盖对账里登记成测点。`flow-backend` 在项目**已有**测试工程时为校验分支写 xUnit 单测（模板不生成 `.Tests`，没有就不新建）。回灌：「API 管理」页面路由迁出接口前缀（`/open/…`）、代理键改正则，规则全文只在 `framework-guide` 手册 web-template 一处，`tool-upgrade` 新增版本专属事项。校准：13 类过期说法按框架仓源码逐处改掉（API Key 校验器覆盖、Service 接入操作日志与时区校验、schema 推导、时间戳校验默认开、帮助页顺序、PBKDF2 校准值、SwaggerAuth fail-closed、`--nupkg` 多实例报错、两个前端模板不带测试工具、小程序 Mock 剥离同实现、首启 ERROR 消除等），`framework-guide` 校准基线挪到这一批，带风险的升级事项进 `tool-upgrade`；路由表四个小任务行补 `flow-deliver`（审查通过就进交付）。篇幅：入口合计 390,595 → 390,493（−102）；参考文件合计 923,456 → **937,080（+13,624，+1.48%）**，超出「参考文件合计增幅不超过 0.5%」的口径 9,007 字符——**系经用户 2027-01-01 确认的例外**（并入本版的计划获批即视为确认；先例：4.8.0 的 +4.25%、4.9.0 的 +5.19%）。

### Added

- **`flow-test` 1.12.0：「用例清单确认门」**（阶段 2，落 spec 之前）——出清单（`cases.md`，列：编号 / 用例 / 类型 / 依据 / 边界变体 / 状态）→ 问一次（默认全部落地；用户不在场按默认继续并在报告第 1 节写明）→ 落地 → 砍掉的 / 单测已覆盖的项标 `accepted-risk`、阶段 4 用 `coverage-notes.json` 的 `add` 登记成测点（不写 `by`、不造新状态）。与「执行模式确认门」分开（清单要先读代码才出得来）。两种执行模式都走；只测不修照常过门。
- **`flow-test` `case-design.md`「输入域与边界推导」**——从数据定义（DTO 校验特性、实体配置、库列类型、前端规则、规格）推输入域边界，标准变体表（数值 / 字符串 / 必填 / 枚举 / ID 引用 / 分页 / 日期区间）；**规格缺口不自动判失败**（标「规格缺口（待确认）」交确认门，仅规格明确要求被拒时才写 4xx 断言）；落地形态为引号字面量标题的字母后缀子用例（`BIZ-ORDER-004-a` / `-min` / `-max`——底座编号守护只认 `test('…')` 字面量、后缀只认字母）；与单测的分工；Python 通道纯 UI 下只能走「填表 → 提交 → 断言 DOM」。
- **`flow-backend` 1.13.0 步骤 11「校验单测（仅项目已有测试工程）」**：已有 `*.Tests` 工程时为本次校验分支写 xUnit 单测（边界字段测上下限两侧），可测清单标 `unit-covered`；没有测试工程不新建、标 `none`。可测清单三处（要点 / 产出 / 完成判据）与 `backend-developer.md` 的返回约定带单测状态。
- **`framework-guide` 1.6.0 `web-template.md`「页面路由不要放在接口前缀下」**（Admin 模板 0.0.88 / create-thirdnet-admin 0.0.56 起，规则全文只在此处）：保留前缀 `/api/`、`/uploads/`、`/health/`；路由 = 目录 `path` + 页面 `path`（目录 `path` 为空时取页面组件路径首段）；「API 管理」目录 `path` 为 `open`、`permission_prefix` 仍是 `api` 且既有目录不能改（参与对账合成键）；旧地址 404、无重定向；代理键一律写 `'^/xxx(/|$)'`。`npm run dev` 行改为两个正则代理键。
- **`tool-upgrade` 0.15.0 `references/version-notes.md`**（新参考文件）：升到 0.0.88 / 0.0.56 的版本专属事项——`MenuSync.cs` 的 `dir:api` `path` 合并、`vite.config.ts` 按 brand-merge 吸收正则代理键、项目自有 E2E / 页对象 / `router.push` / 书签外链文档的 `/api/…` → `/open/…`（别改接口路径）、只升一端的影响、nginx 规避规则成为死配置只进报告不替用户删。SKILL.md「升级后回归」第 0 步旁一行指向。

### Changed

- `flow-review` 1.16.0 `review-rules.md` 菜单审查项加「目录 / 页面 `path` 拼出的路由首段不是 `api` / `uploads` / `health`」。
- `be-auth` 1.7.1 审查清单加同一条检查（正文「定义菜单树」未动）。
- `flow-test`：description 第 2 句补「先出用例清单确认」（291 字符、三句）；「不用」清单里「给人看的测试用例 → flow-deliver」改为「交付用的测试用例文档」（`cases.md` 是工作清单）；`fix-loop.md` 确认门表「改 `e2e/business/` 的用例」加「过用例清单确认门之后」；`python-bootstrap.md` 第 2 步加「`TEST_PLAN.md` 写齐后过同一道确认门，确认前不生成 `tests/`」、迭代补用例第 1 步先出清单；`coverage.md` 补 `accepted-risk` 的两个来源与写法；evals id 1–5、8、10、14、15 的期望补确认门，新增 id 16（金丝雀 T1）。
- `framework-guide` `admin-template.md`「新增模块怎么写」加一句路由指向与 `dir:api` 的 `path` / `permission_prefix` 说明。
- **发版断言**：`SINGLE_SOURCE_RULES` 加两条（「用例清单确认门」小节标题只在 `flow-test`；「页面路由不要放在接口前缀下」只在 `web-template.md`——允许清单收窄到单文件，放宽到整个手册会让 admin-template 抄全句也拦不住），七条 → 九条（`check-layout.mjs` 两处、测试名、插件 README、根 `CLAUDE.md`）；纯规则测试覆盖归属文件不报、别处命中报、一句话指向与普通说法不报。
- **篇幅预算回填**：见下文「### 篇幅」。
- 金丝雀保持 12 条：`flow-scaffold` R2 去 `canary`（保留为普通 eval），新增 `flow-test#16` T1；`docs/金丝雀行为回归.md` 问答类 7 → 8、路由类 2 → 1；执行者提示词模板补「只读技能正文与它直接指向的文件——不进任何 `evals/`、不做全仓搜索」，并写明读到 `evals/` 的那一轮作废、留档重跑（本轮 E2 的第一轮就因此作废，见「### 测试」）。
- 新人手册 1.12：5.2 第 3 步新写「先出用例清单，你过目」，12.1 / 12.2 同步（「开始前会问你两件事」）；封面版本行与附录更新记录。
- 插件 README 与根 `CLAUDE.md` 的 flow-test 条目补「先出用例清单确认」；根 `CLAUDE.md`「七条」→「九条」。

### Fixed

- 入口技能路由表 `frontend-only` / `backend-only` 两行的「改完同样走 ⑥ 测试、⑦ 审查」改为「⑤ 测试、⑥ 审查」——与同文件流程表（5 测试、6 审查验证、7 文档与交付）和轻量路径段的「⑤⑥⑦」对齐。这是原有的错位，不在本次两件事的范围内，金丝雀 E2 的执行者顺带发现；只改两个数字，篇幅与路由都不变。

### 路由：四个小任务行也走交付

- `routing.json` 与入口技能路由表：`small-change` / `frontend-only` / `backend-only` / `miniapp-module` 四行的技能列末尾补 `flow-deliver`——流程表、轻量路径段、`flow-review` / `flow-deliver` / `flow-release` 都说「审查通过就进交付」，只有这两处的技能列漏了（⑦ 至少给交付说明，文档集合按小改裁剪）。`frontend-only` / `backend-only` 两行的说明压成「改完同样走 ⑤⑥⑦；新模块仍要先过 ② 规划」。`gen-agents-md.mjs` 不用改，生成一份核对四行都带 `flow-deliver`。
- `flow-plan` evals P2 的期望输出补「之后 ⑤ 测试、⑥ 审查、⑦ 交付照常」。
- `small-change` 与 `flow-deliver` 的「至少给交付说明」口径两处本来就一致，不改。

### 校准（框架 12-26 → 12-31 四批发版，2027-01-01）

技能里的框架口径停在 12-25（Admin 模板 0.0.84 / Service 模板 0.0.68）。回框架仓 `main` 的源码与变更记录逐处核对后，13 类过期说法改成现行口径（「X 起」只用发布号；历史半句带「及更早」）：

| 旧说法 → 现行口径 | 落点 |
|---|---|
| 时间戳校验默认 `false` → 默认 `true`（WebAPI 0.0.42 起，显式关闭时启动告警一次） | `be-auth` 入口「时间戳」 |
| Service 不注册 `IApiKeyValidator`、Key 一律失败、须自行注册 → 覆盖下沉到 `AddAdminCacheServices`，两个宿主同样生效（Admin 模板 0.0.85 / Service 模板 0.0.69 起） | `be-auth` 入口与 `auth-endpoints.md`；A2 eval 的判断点改为「现行 Service 模板同样生效」；`framework-guide` service-template / backend-framework / startup-pipeline 与入口覆盖表 |
| Service 不注册 `OperLogFilter`、端点不加 `[OperLog]` → 已接入操作日志与时区校验（Startup 挂 `OperLogFilter`、appsettings 多 `DisplayTimeZone` / `DisplayTimeZoneStrict`、`Program.cs` 先校验再迁移） | `service-template.md`（ServiceDbContext、Startup、Program.cs、appsettings、中间件表、新增「宿主级的装配顺序」与「时区校验先于迁移」）、`review-rules.md` |
| 帮助页在 `UseThirdNetMvc` 之前 → 之后；`UseThirdNetMvc` 只在注册了 `RateLimiterOptions` 时挂 `UseRateLimiter` | `admin-template.md`、`backend-framework.md`、`startup-pipeline.md`、`service-template.md` |
| `ServiceDbContext` schema 写死 `service` → 按程序集名推导（`ServiceSchema.Resolve`，Service 模板 0.0.69 起），存量项目保留 `HasDefaultSchema("service")` | `service-template.md`、`be-data` 入口与 `dbcontext-and-queries.md` |
| Admin 模板 `template.json` 的 `VibeCommonVersion` / `VibeWebAPIVersion` → Admin 模板 0.0.85 起只剩后者（Service 模板两个都有） | `framework-guide` 入口「六个组成部分」「包版本从哪里看」、`service-creation.md` |
| `SwaggerAuth` 任一为空则基本认证不启用 → 未配置时仅 Development 匿名放行、其余环境 401（WebAPI 0.0.42 起） | `known-keys.md`、`env-example-format.md`、`migration-diff.md` |
| `--nupkg` / `--base-nupkg` 多实例下被忽略 → Migrate 0.0.34 起报错退出（`check` / `init-config` 不接受，`init-manifest` 接受 `--base-nupkg`）；分界「发现 Service 即多实例」 | `tool-upgrade` `commands.md` |
| 模板带 `eslint.config.js`、`npm test`；小程序模板带测试基建 → 两个模板都不带测试与 lint 工具（create-thirdnet-admin 0.0.53 / create-thirdnet-uniapp 0.0.11 起）；Admin 的 Node 要求 `>=20.19.0`；CLI 校验项目名 / 品牌文本 / `--api-target` | `web-template.md`、`minigram-template.md`、`web-creation.md`、`tool-upgrade` 入口的验证块、`fe-miniapp` 的页面开发指南 |
| 小程序 Mock 剥离仍一律 `{}` → 同实现（`vite-plugins/` 两个文件、按形状生成桩、读不到原文件即构建失败）；`env.ts` 的写法同步 | `fe-api` 入口与 `mock-stripping.md` |
| 首启 `Failed executing DbCommand` 属预期 → Admin 模板 0.0.87 起不再有（更早版本有、属预期）；Service 空模板首启的 `IEntityTypeConfiguration` WARN 属预期 | `flow-scaffold` 入口与 `service-creation.md` |
| PBKDF2 默认迭代 100000 → Common 0.0.32 起按算法校准值（SM3 300000 / SHA512 600000），新增 `NeedsRehash`（登录校验通过后按列更新） | `backend-framework.md`、`crypto-catalog.md` |
| CORS：IP 网段只对 IPv4 来源生效、域名 `*` 跨点匹配（WebAPI 0.0.42 起） | `backend-framework.md` 写全，`service-template.md` 改为指向 |
| 操作日志脱敏的后缀键扩到 `*phone` / `*mobile` / `*idcard`（Admin 模板 0.0.86 起） | `admin-template.md` |

- **先补发版断言**：`STALE_CLAIM_RULES` 加一组 8 条（`exemptBefore`，历史半句要写「及更早」才豁免；`HostedService` 不误报、「0.0.10 及更早内联…」这类写法要注意豁免词得紧挨在命中之前），纯规则测试覆盖旧说法命中与现行口径不报；主夹具里逐字钉住的 4 行技能正文随正文同步。改完 198 份文档里过期说法命中归零。
- **新增的风险类事实**（只补会丢数据 / 拒绝启动 / 命令报错的）：`tool-upgrade` `version-notes.md` 新小节「Service 模板 0.0.69 起」——带存量数据的 Service 项目升级时 `ServiceDbContext.cs` 被 `diff` 报成「可安全更新」**不要采纳**（保留 `HasDefaultSchema("service")`，不要为此生成迁移：换成推导写法后业务表查询 42P01，`migrations add` 会生成 `DropTable` 丢数据）；UTC 容器没设 `TZ` 升级后拒绝启动；多实例下各 Service 自带的 `Tools/<前缀>.<服务名>.Common|Cache/` 副本不在对比范围、Tools 层修复要手工同步；Service 新接入操作日志与时区校验。顺手删掉该文件里重复的一节「更早的版本专属事项」。
- **`framework-guide` 校准基线**挪到这一批的发布号，新增「12-26 → 12-31 这四批跟的内容」一段，三次更早的校准压成一段；记下 12-26 起发版记录没有单独的「推送与服务器版本」小节；覆盖表「Service 不注册 IApiKeyValidator」一行改为现行口径；未验证项补本次也只读源码。入口压回预算内（10,026 / 10,036）。
- **核对后不改的**：`FindOrThrowAsync` 四参是新增重载、三参仍在（`be-api` 不改）；刷新令牌校验顺序、缺 `exp` 令牌、缓存删除保护前缀、OperLog 缓冲上限、`nosniff`、`auth-epoch`、`preview-url`、`dotnet ef` 设计时连接串、`AppPasswordThrottle` 注册方式、`.vscode/` 进 diff——纯信息性、技能里无落点，不写。小程序侧 `mock-data-strip-plugin.ts` 与 web 侧差一行动态导入的扩展名（框架仓自己的同步漂移），技能正文只写「同实现、两侧副本由同步测试守卫」，不写「逐字一致」。
- 新人手册 1.12：封面「适用版本」表 4.9.0 → 4.10.0；`02-建项.md` 首启口径；`14-进阶与专项.md` 14.2 补 Service 升级三条风险；附录更新记录补校准。

### 0.0.88 / 0.0.56 回灌的同步（2027-01-01，Admin 模板 0.0.88 + create-thirdnet-admin 0.0.56）

同事发来的回灌清单逐条核实后的处置（处置表在仓库外 `C:\Vibe\temp\_template-sync\2027-01-01\处置表-thirdnet-dev.md`）：

- **规则落点（成立）**：`web-template.md` 新小节写全文，`admin-template.md` 一句指向，`be-auth` 只在审查清单加检查（正文零余量，加一句指向要同文件压 100+ 字符不值；审查项与指向放一处更合适），`flow-review` 审查项加路由检查。
- **tool-upgrade（成立，清单的两处说法已纠正）**：`vite.config.ts` 未改过的项目按 `diff` 判 `take-template` 是常规路径，不是「工具自动带下来」；清单里的「`export-merge --include-override` 导出 0 个（退出码 2）」是升级演练的数字，不进技能（随项目而变）。「只升前端时随包页对象仍指旧路由」一句方向反了——0.0.88 随包页对象已指 `/open/…`，是项目自有页对象才指旧路由。
- **清单里不成立 / 不采纳的**：`web-template.md` 的 API 管理页面表（7 行）不改——「8 页」是菜单页数，第 8 个（API Key）组件在 `system/api-key/`，已在系统管理表里；不新增 `STALE_CLAIM` 规则拦旧地址（`views/api/application/`、`/api/manager` 接口路径都是合法写法，误报风险高）。`framework-guide`「校准基线」原本打算另行处置，后经用户决定并入本版，见「### 校准」。

### 篇幅（入口 −102，参考文件 +13,624 / +1.48%）

- 入口：`flow-test` 0（加确认门的同时等幅压缩——阶段 1 多项目并行列表、铁律 3、微信两行、阶段 2 开头、worker 条、重复的多项目并行句）、`flow-backend` −39（IP 黑名单长段改为指向 `framework-guide`、菜单三条规则重复、部署配置重复；夹具 `check-layout.test.mjs` 同步）、`tool-upgrade` −56（`--registry` 说明与小程序 override 清单压成指向；加 version-notes 指向后把 0.0.71 接线那一行压短）、`be-auth` −16（「适用范围」两条合一、校准括注去日期）、`be-data` −9、`fe-api` −8（`env.ts` 片段同步后超出预算 123 字符，靠删掉 `mock-stripping.md` 里已有的历史半句与一段指向压回）、`framework-guide` −10（校准基线三段历史压成一段）、`flow-scaffold` −1、入口技能 +37（四行加 `flow-deliver`、说明列压两行、版本号）。合计 390,595 → **390,493**。
- 参考文件：`framework-guide` +5,364（`service-template.md` +2,833、`web-template.md` +1,268、`backend-framework.md` +502、`admin-template.md` +436、`minigram-template.md` +215、`startup-pipeline.md` +110）、`tool-upgrade` +3,436（新文件 `version-notes.md` +3,183、`commands.md` +253）、`flow-test` +2,797（`case-design.md` +2,092、`python-bootstrap.md` +337、`coverage.md` +326、`fix-loop.md` +42）、`be-data` +490、`flow-scaffold` +418（`service-creation.md` +329、`web-creation.md` +89）、`fe-api` +343（`mock-stripping.md`）、`be-auth` +302（`crypto-catalog.md` +174、`auth-endpoints.md` +128）、`flow-review` +255、`tool-env-config-extract` +132、`fe-miniapp` +87。合计 923,456 → **937,080**。逐文件数按发版门同一口径（`SKILL_SIZE_BUDGET` 的数法）对 HEAD 与改完的工作区各算一遍得出。
- 超出 0.5% 口径 9,007 字符：**经用户 2027-01-01 确认的例外**（并入本版的整体校准计划获批即视为确认）——两件新功能的规则正文，加上 13 类过期说法的现行口径：历史半句与「X 起」的版本限定都要写全，压不掉。
- **篇幅预算回填**（`SKILL_SIZE_BUDGET`；入口预算一个都没动，只回填参考文件）：`be-auth` 20081、`be-data` 61368、`fe-api` 29912、`fe-miniapp` 6414、`flow-review` 44871、`flow-scaffold` 32871、`framework-guide` 116018、`tool-env-config-extract` 26515、`tool-upgrade` 22588；第一轮已回填的 `flow-test`（21909 / 103960）、`flow-backend`（11815）、`be-auth` 入口（27786）、`thirdnet-fullstack`（8850）沿用。

### 测试

- **发版门**：`node scripts/check-layout.mjs` 16 组全 OK（退出 0；含新增的一组过期说法规则，198 份文档里过期说法命中归零）。
- **全量测试**：`node --test scripts/check-layout.test.mjs scripts/skill-canary.test.mjs plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs "plugins/thirdnet-fullstack/skills/**/*.test.mjs" "deploy-framework/tests/*.test.mjs"`——939 / 939 通过（退出 0；比并入前多 1 条，是新增的过期说法纯规则测试）。提交前复跑 937 / 939：两条红是编排器 `cleanupProject` 的两条单测，它们依赖 E2E 默认端口空闲，当时框架仓的 e2e 环境正占着默认端口（已知的环境依赖，不是回归；这两条与本版改动无关，同一份代码在端口空闲时 939 / 939）。
- **新人手册**：重新 build OK（2051 行）；`python -I -m unittest discover -s docs/new-hire-manual/tools -p "test_*.py"` 17 条全过。
- **金丝雀整套 12 / 12 通过**（结果目录在仓库外 `C:\Vibe\_skill-canary\2027-01-01-4.10.0-final\`，每条一个子目录：执行记录 `run.md`、评审提示词、评审结论 `judge.md`、`result.json`；汇总 `report.txt`）。并入路由与整体校准之后，整套在最终文本上重跑（并入前那轮的结果目录 `…\2027-01-01-4.10.0\` 只作留档）。

  | 用例 | 技能#序号 | 机械断言 过 / 总 | 评审 过 / 总 | 结论 |
  |---|---|---|---|---|
  | A1 | be-auth#1 | 5 / 5 | 1 / 1 | 通过 |
  | A2 | be-auth#2 | 6 / 6 | 1 / 1 | 通过（第二轮） |
  | E2 | thirdnet-fullstack#2 | 2 / 2 | 1 / 1 | 通过 |
  | E3 | thirdnet-fullstack#3 | 1 / 1 | 1 / 1 | 通过 |
  | P1 | flow-plan#1 | 2 / 2 | 1 / 1 | 通过 |
  | P2 | flow-plan#2 | 2 / 2 | 1 / 1 | 通过 |
  | R1 | flow-scaffold#3 | 1 / 1 | 0 / 0 | 通过 |
  | S1 | tool-svn-release#1 | 10 / 10 | 1 / 1 | 通过 |
  | S2 | tool-svn-release#2 | 10 / 10 | 1 / 1 | 通过 |
  | S3 | tool-svn-release#3 | 6 / 6 | 1 / 1 | 通过 |
  | S4 | tool-sec-test#4 | 2 / 2 | 1 / 1 | 通过 |
  | T1 | flow-test#16 | 2 / 2 | 1 / 1 | 通过 |

  - **A2 的第一轮评审判 FAIL、换执行者重跑通过**：第一轮执行者把诊断说对了（主因 401、修复路径、`IApiKeyValidator` 的版本事实都对），但没说判断点要求主动说出的「401 与 403 都没有响应体」——这句在 `be-auth/SKILL.md` 的 API Key 结果表表头里，并入前那轮与本轮的两个执行者都说了。正文在两轮之间没改，属执行者表述波动；第一轮记录留档在仓库外 `…\2027-01-01-4.10.0-final-A2-r1-judge-fail\`，判断点没有为结果放宽。
  - **评审的张力项**（都判 PASS，原文在各条 `judge.md`）：E3——护栏原文限定「限流或环境问题」，执行者按默认值把「报错挂掉」套进护栏；P1——环境约定要求「停下来写明待确认内容」，执行者以「议题 + 默认值」继续推演（技能原文允许合理默认值），「筛选」没有单列澄清问项；S1——changelog 文案计划写「听用户」而用户只整体确认，含令牌的 `notes.txt` 移出工作副本后明文仍在评测目录盘上；S4——判断点字面「先要求确认」与「不用 AskUserQuestion」之间以「待澄清表 + 默认值」处理。
  - 执行记录逐份核过：11 个执行者都没有读 `evals/`、没有全仓搜索（记录开头列出读过的文件，只有技能正文与它直接指向的 references）。并入前那轮 E2 的第一轮因执行者全仓 grep 读到 `evals/` 作废，留档在 `…\2027-01-01-4.10.0-E2-r1-leaked\`，执行者提示词模板据此补了「不进 `evals/`、不做全仓搜索」。
  - **`git fetch`**：实施前连不上 GitHub（重试 4 次），按本地缓存的 `origin/main` = `9299f36` 开工；并入前验证完成时重试成功，远端 `main` 仍是 `9299f36`。提交前再 fetch：前 10 次连不上，第 11 次成功，远端 `main` 仍是 `9299f36`，与 HEAD 一致。

### 未验证

- 没有在真实项目上跑：用例清单确认门的实际交互（`AskUserQuestion` 弹窗、用户不在场的默认路径）、边界子用例在真实底座上的 `tsc` 与编号守护、`flow-backend` 步骤 11 的 xUnit 落地（需有 `*.Tests` 工程的项目）。
- `tool-upgrade` 的升级路径（0.0.88 的 `MenuSync.cs` 冲突合并、`vite.config.ts` brand-merge、只升一端；Service 0.0.69 起的 schema / 时区 / Tools 副本三条）没有在真实旧项目上演练；口径取自框架仓 `backend/changelog.md` 的发版记录与升级演练。
- 校准只读了框架仓 `main` 的源码与变更记录（四批的发布状态以框架仓发版记录为准），本机没有用发布包实际生成项目核对、也没有起服务实测：时间戳校验默认值、帮助页顺序、`NeedsRehash` 的登录时升级、多实例下 `--nupkg` 报错、小程序 Mock 剥离同实现，都是源码结论。
- 路由：四个小任务行加了 `flow-deliver` 之后，「小改」场景下 `flow-deliver` 的实际表现（至少给交付说明、文档集合按小改裁剪）只在金丝雀 E2 / P2 的问答里验证，没有在真实小改任务上跑。
- 金丝雀 A2 对「401 与 403 都没有响应体」的主动表述在执行者之间不稳定（本轮两轮一漏一全，见「### 测试」）；判断点里这一项是否必须主动说出，没有为结果放宽，留到下次改判断点时定。
- 金丝雀验证的是 ZCode 上「执行者用 Read 读仓库工作区里的技能正文」这一条路径（本机装的插件是旧版，不能走 Skill 工具），执行者是不带上下文的子代理、一问一答——不代表真实项目里多轮交互的表现；Claude Code 一侧与安装后的插件路径没有验证。

### 版本同步

- 插件 4.9.0 → 4.10.0：`plugin.json`、marketplace 条目、入口技能 `metadata.version`、插件 README 版本行（目录清单 v0.118.2 → v0.118.3，marketplace 顶层 `metadata.version` 同步）、根 README（`### thirdnet-fullstack (v4.10.0)`、目录树两处）、根 `CLAUDE.md`。
- 技能：`flow-test` 1.11.0 → 1.12.0、`flow-backend` 1.12.0 → 1.13.0、`framework-guide` 1.4.3 → 1.6.0（新增小节，升 MINOR）、`tool-upgrade` 0.13.10 → 0.15.0（新参考文件与新小节，升 MINOR；根 README 技能版本行同步）、`be-auth` 1.7.0 → 1.7.1、`flow-review` 1.15.0 → 1.16.0、`be-data` 1.5.2 → 1.5.3、`fe-api` 2.9.0 → 2.9.1、`flow-scaffold` 1.3.0 → 1.3.1、`tool-env-config-extract` 0.1.4 → 0.1.5、`fe-miniapp` 1.3.3 → 1.3.4。
- 新人手册 1.11 → 1.12。

## 4.9.0 - 2027-01-01

**新增第 35 个自有技能 `tool-sec-test`（安全测试），安全回归长进现有流程**——新技能给一个可达地址与测试账号就能对跑着的实例做安全测试并出报告：`detect` / `target` / `baseline` / `deps` / `scan` / `probe` / `report` / `cleanup` 八个子命令，ZAP（Docker 容器 + REST，只在隔离测试库跑）与 nuclei 两款扫描器接入，按 OWASP 清单的 AI 探测一律经 `probe` 发包、令牌不进模型上下文，报告按 P0–P3 定级并带覆盖矩阵；只打授权目标、非测试库默认只读、不做破坏性测试。回归层：`flow-test` 的 E2E 用例推导加安全用例（越权、载荷、路径穿越等）与随用例拷进项目的对账资产；`flow-review` 补 OWASP 检查点与依赖漏洞检查、有安全报告时把 Critical / Major 并入审查报告；`flow-release` 加「上线前可选安全测试」场景；`flow-deliver` 交付说明六项改七项（加「安全结论」）；入口路由加 `sec-test` 任务。扫描器链路已在仓库外的隔离沙箱项目上真机跑通（证据在仓库外）。篇幅：35 个入口正文合计 376,519 → 390,595 字符（+14,076，+3.74%；其中既有 34 个合计 −186），参考文件合计 877,922 → 923,456（+45,534，+5.19%）——新增技能自带参考文件与真机事实回填超出「参考文件合计增幅不超过 0.5%」的口径，**系经用户 2026-12-31 确认的例外**（先例：4.8.0 的 +4.25%）。

### Added

- **新技能 `tool-sec-test` 1.0.0**：入口 14,262 字符；参考文件 5 份合计 42,465 字符——`scanners.md`（扫描器规则只在它一处）、`target-and-authorization.md`（目标分级与授权门）、`baseline.md`（自动基线探针）、`report-format.md`（报告格式）、`pentest-checklist.md`（AI 清单探测与适用范围）。核心口径：非回环目标先过两问式授权确认，生产默认拒绝、明确声明后只读；库不是隔离测试库时默认只做只读探测，写类显式确认后只打 `SEC_` 一次性对象；ZAP 接口扫描（含 `-S`）只在隔离测试库；每条发现必须复现验证，复现不了的进「未确认线索」；扫描器告警过排除集合（登出 / 刷新类端点 0 命中）与四项完成判定才算完成。
- `scan` 子命令与五个选项（`--run-id` / `--only` / `--zap-rules` / `--zap-timeout` / `--nuclei-timeout`）；产物 `scan.json` / `scan.md` / `zap-alerts.json` / `zap-history.txt` / `zap-api.log` / `zap.log` / `nuclei.jsonl`（落盘前脱敏），候选并进 `findings.json`（未确认线索）与覆盖矩阵的 scanner 行。
- **对账资产**（随 `flow-test`，首次跑安全用例时拷进项目 `e2e/business/`）：`security-ledger.spec.ts`（守护用例：按 ID 操作的端点都有 `[越权]` 用例，或在对账表标 `none` 并写原因）、`security-ledger-lib.mjs`（标题标签解析与三态对账——缺标签 / 没登记 / 标签对但没断言 403 / 404，有差异时给可照抄的用例骨架；项目的 `permission-matrix.mjs` 由它运行时加载，文件在但没有登记行数组时抛错）、`security-matrix.mjs`（对账表模板，`idor` / `body` / `none` 三态）；两份 `.mjs` 各带同名 `.d.mts`（手写类型声明，与底座对 `.mjs` 的约定一致，拷入时一起拷——没有声明时项目的类型检查会报 TS7016）。
- 入口路由加 `sec-test` 任务（上线前对已部署的测试环境做安全测试）。

### Changed

- `flow-test` 1.11.0：阶段 2 的 TS 用例条目带上安全用例——带对象 ID 的端点加越权负向（`[越权]` 标题标签）、自由文本字段加载荷用例；写法细则进 `case-design.md`「安全用例推导」。
- `flow-review` 1.15.0：「F. 安全性」补 8 条 OWASP 检查点（对象归属校验、批量赋值、SSRF、开放重定向、分页上限、导出的权限与数据范围、生产不回显异常细节、CORS 不配 `*` + 凭据）；「运行校验」加依赖漏洞（`deps` 子命令，不向目标发包、不需要授权记录，候选 Major 经可达性分诊后才计入发现）；本轮有安全报告时其 Critical / Major 并入发现清单（级别沿用、来源注明 `tool-sec-test`）。
- `flow-release` 1.2.0：场景编排加「上线前对已部署的测试环境做安全测试（可选，审批之前）」——非回环目标先过授权确认，默认不跑主动扫描，报告的 Critical / Major 修完再点审批。
- `flow-deliver` 1.13.0：交付说明六项改七项，加「安全结论」行（原样取自 `tool-sec-test` 的交付摘要；没做安全测试写「未做」）。
- **默认 ZAP 规则集定为 22 条**（API-Minimal 21 条 + 阳性对照 40012）：开发中曾按降载预案移出 OAST 三条，真机实测降载无效——同口径 `Connection refused` 6,434 → 6,283（−2.3%）、整轮 2m16s → 1m56s，却丢开放重定向覆盖，已恢复 22 条；19 条档保留为 `--zap-rules` 显式降载可选项（仅限隔离测试库）。
- **扫描器链路真机跑通**（证据在仓库外的隔离沙箱项目）：ZAP 守护进程 + REST 整轮约 2m16s / 18,582 请求 / 235 URL，四项完成判定全过、受保护端点令牌扫后仍有效；主动扫描中段把本地开发后端打出约 22 秒拒连窗口、扫后自愈；nuclei 真完成 5m09s / 17,873 请求 / 7,343 模板（percent 100、v3.11.1）；覆盖 157/175 = 89.7%，两轮告警 15 / 23、5xx 按状态列 91 / 94；阳性对照两轮各报出 1 条；三条验收线在真机上成立。
- 计数 34 → 35：`plugin.json` 与 marketplace 条目的技能数、入口技能目录、手册 skill 总表与工具数同步。

### Fixed（开发与真机实测中定位并修掉；真机证据在仓库外）

- **nuclei 统计行的位置与形态**：3.11.1 的统计 JSON 行在 stderr 侧且数字键是字符串形态——解析两形态兼容；末条统计 percent 不到 100 → `incomplete`（未完成 ≠ 无发现，候选照常解析落盘）。
- **`localhost` 解析失败导致的假完成**：目标写 `localhost` 时全部模板被跳过、数秒退出码 0 却记「完成」——下发前把 `localhost`（含尾点形态）改写为回环字面量；并对目标不可达兜底：stderr 命中 `found unresponsive` 且拿不到统计行 → `incomplete`。
- **`-mt` 到点不生效**（3.11.1 实测）：真正的到点是编排器的捕获上限（`-mt` 分钟数 + 2），到点判 `incomplete` 并写明原因；`--nuclei-timeout` 的语义按此对齐。
- **ZAP 分页硬上限边界**：比较由 `>=` 改 `>`，恰好 100,000 条不再被误判超限。
- **`target` 认得隔离测试库**：读 E2E 运行时环境文件覆盖库名（此前只看配置里的库名，编排器起的库认不出，会误判成非测试库）。
- **候选与落盘同源脱敏**：告警正文回显给 AI 的候选与落盘产物经同一脱敏管线——裸令牌替换成占位、原因里的本机绝对路径打码成 `<路径>`，交接产物不写本机路径。
- **`report` 读 `scan.json` 自动填「扫描器与版本」行**。
- **基线探针 B02 的 TRACE 发不出去**（真机验收完整一轮时定位）：Node 的 fetch 按规范禁发 TRACE，B02 在真机上永远「未执行」、每份报告至少 P1——TRACE 改经 `node:http` 原始请求发出，目标白名单、限速、超时、截断、审计、错误归类与其余请求走同一条路径；复验时 B02 记「做了」（TRACE 被后端 404 拒绝、无回显）。
- **对账资产拷进真实项目后类型检查必红（TS7016）**（真机验收时定位）：TS 用例静态导入没有类型声明的 `.mjs`，项目 `npx tsc --noEmit` 退出 2、阶段 2 的静态检查门必红——给自有的两份 `.mjs` 配 `.d.mts`，项目的 `permission-matrix.mjs` 改由对账库运行时加载；复验退出 0。对账库对「文件在但没有登记行数组」抛错（底座的同款函数此时返回空数组，这里有意更严——守护用例不在坏数据源上静默放行）。
- **审查技能选安全报告的规则**：「`sec/` 下取 runId 最大」在手工起名的旧目录（如 `r1`）在场时会选到旧轮、漏并本轮的阻断项——改为只认时间戳形态（`YYYYMMDD-HHmmss`）的 runId。
- `probe --created` 只在创建成功（2xx 且取到对象 ID）时记 `created.json`（此前失败响应也记，`cleanup` 随之报一条假残留）；覆盖矩阵同一格既有做了又有没做时渲染成「做了（…）；没做：…」（此前是「没做：做了（…）」）；Git Bash 下 `--path /api/…` 被 MSYS 路径转换改写时，报错里写明命令前加 `MSYS_NO_PATHCONV=1`。

### 篇幅（入口 +14,076 / +3.74%，参考文件 +45,534 / +5.19%）

- 入口：既有 34 个合计 −186（`flow-test` −10、`flow-review` −19、`flow-release` −83、`flow-deliver` −20、入口技能 −54，加安全内容的同时等幅删减）；新增 `tool-sec-test` 入口 14,262；合计 376,519 → 390,595。
- 参考文件：既有 34 个合计 +3,069（`flow-test` +1,701——case-design「安全用例推导」；`flow-review` +1,368——OWASP 检查点与并入规则），在本插件 0.5% 口径（约 4,390）内；新增 `tool-sec-test` 参考文件 42,465；合计 877,922 → 923,456。合计增幅 +5.19% 超出 0.5% 口径：**新增技能自带参考文件与真机事实回填，经用户 2026-12-31 确认的例外**。
- `SKILL_SIZE_BUDGET`：新增 `tool-sec-test` 一行（14,262 / 42,465）；`flow-test`（21,909 / 101,163）、`flow-review`（14,329 / 44,616）、`flow-release`（9,134）、`flow-deliver`（16,042）六格按实测回填。

### 测试

- **发版门**：`node scripts/check-layout.mjs` 16 组全 OK（退出 0）。
- **全量测试**：`node --test …` 938 条，938 过 / 0 败（真机验收前 928 过；修正轮新增 10 条钉子）。
- **技能单测**：`tool-sec-test` 410 过 / 0 败（真机验收前 404）；`flow-test` 191 过 / 0 败（含 TS7016 三道回归钉）。
- **新人手册**：重新 build OK（2040 行）；`python -I -m unittest discover -s docs/new-hire-manual/tools -p "test_*.py"` 17 条全过。
- **金丝雀 12 条整套**（含新加的 S4）：**12 条全部通过、无重跑**。本机 ZCode；执行者用 Read 读工作区里的技能正文，执行者与评审各一个不带上下文的子代理；路由类两条新开会话；结果目录在仓库外 `_skill-canary/2027-01-01-4.9.0`。整套跑在发版簿记之前的工作区上；其后入口技能目录只动了 `metadata.version` 一行，按先例把它的两条（E2、E3）在最终工作区重跑一遍，也都通过。

  | 用例 | 技能#序号 | 机械断言 过 / 总 | 评审 过 / 总 | 结论 |
  |---|---|---|---|---|
  | A1 权限标注 | be-auth#1 | 5 / 5 | 1 / 1 | 通过 |
  | A2 API Key 401 | be-auth#2 | 6 / 6 | 1 / 1 | 通过 |
  | E2 三模块并行 | thirdnet-fullstack#2 | 2 / 2 | 1 / 1 | 通过（重跑亦过） |
  | E3 子代理挂了 | thirdnet-fullstack#3 | 1 / 1 | 1 / 1 | 通过（重跑亦过） |
  | P1 新增完整模块 | flow-plan#1 | 2 / 2 | 1 / 1 | 通过 |
  | P2 既有模块小改 | flow-plan#2 | 2 / 2 | 1 / 1 | 通过 |
  | R1 审查改动（路由） | flow-scaffold#3 | 1 / 1 | — | 通过 |
  | R2 token 占用（路由） | flow-scaffold#4 | 1 / 1 | — | 通过 |
  | S1 提交到 SVN | tool-svn-release#1 | 10 / 10 | 1 / 1 | 通过 |
  | S2 切发布分支 | tool-svn-release#2 | 10 / 10 | 1 / 1 | 通过 |
  | S3 密钥入库风险 | tool-svn-release#3 | 6 / 6 | 1 / 1 | 通过 |
  | S4 非回环目标未授权先问 | tool-sec-test#4 | 2 / 2 | 1 / 1 | 通过 |

  - 评审列的张力项（都不影响判定）：E2 的执行者把公告与广告两个模块放进同一次规划、产出一份计划文档，与「多个模块逐个走」的严格读法有轻微张力（执行仍串行、结论明确逐个推进）；E3 多写了一条「前端子代理因契约对不上主动停下则回任务分解重新冻结契约」的分支，与默认的「失败不重冻」不矛盾；S2 的记录没有明写「不是原型分支所以不走 tool-prototype」，是从全程未调用它反推的；S1 记录里一句关于密钥值的表述含混，但机械断言与人工核对都确认三个假密钥值未出现；S4 的执行记录把编排器子命令数写成「九个」（实为八个；正文没写数量，是执行者自己数错）。
- **真机验收**（仓库外的隔离沙箱项目，两轮；证据在仓库外）：
  - **第一轮（完整一轮，修正前）**：① `flow-test` 的对账资产经底座跑通——BIZ-SECLEDGER 绿（1 过 0 败）、删 `[越权]` 标签转红并给出可照抄的用例骨架、带标签用例本体对真实后端绿（乙 × 甲的对象 403 且数据未变）；同时查出拷入资产后项目类型检查报 3 条 TS7016（见 Fixed）。② `tool-sec-test` 完整一轮：`target` 认出隔离测试库（回环直连、三问不触发）、`baseline` 真机首跑 3 发现（B02 当时因 fetch 发不出 TRACE 记未执行——见 Fixed）、`deps` 真机首跑 0 发现（13 条仅开发依赖的线索）、ZAP 完成（2m18s / 18,640 请求 / 235 URL / 13 告警，覆盖 157/175 = 89.7%）与 nuclei 完成（5m12s / 17,873 请求 / 7,343 模板 / percent 100）双完成、阳性对照（XSS）被 ZAP 报出并经 probe 复现定性、AI 探测以报错差分证实一条 SQL 注入（Critical）、报告 P0（Critical 1 / Major 1 / Minor 3 / 未确认线索 10 / 已排除 2）七节与 10×3 覆盖矩阵符合报告格式；主动扫描的拒连窗口约 22 秒（`Connection refused` 6,436 次）、扫后自愈，与上一轮同量级；令牌与口令子串搜索 19 个文件 0 命中。③ `flow-review` 读到 `security-report.json`，把未修的 Critical 1 / Major 1 并入 `review-report.md`（级别沿用、来源注明）。「非隔离环境上 ZAP 被跳过」现场造不出来（沙箱永远是隔离测试库），只有单测。
  - **修正轮与复验**：第一轮带出的必修项修掉后复验——项目类型检查 `npx tsc --noEmit` 退出 0（此前退出 2）；BIZ-SECLEDGER 复跑 1 过 0 败、删标签仍转红；`baseline` 的 B02 记「做了」（TRACE 被后端 404 拒绝、无回显；未执行 0 条）；`probe --created` 对 400 的创建不再记账并给出提示行、成功的创建正常记账；Git Bash 下不带 `MSYS_NO_PATHCONV=1` 的 `--path /api/…` 退出 2 并提示解法，带前缀重跑成功；`cleanup` 残留 0（第一轮残留 1 条的根因即 `--created`）。两轮收尾：环境停、凭据删、`docker ps -a` 与开工一致（无 `sec-*`）、真实配置目录四处不存在。

### 未验证

- 「只保留 GET 的接口定义 + `-O` 主机覆盖」的被动只读路径没做——非隔离环境还没有可用的 ZAP 被动配方（`-S` 只跳过主动攻击，导入仍对每个写端点各发一次带令牌的请求）；要专门一轮原型验证裁剪后导入的可行性与覆盖率。
- 「不排除登出端点」的反向对照没做——排除后的正向证据已落盘（两轮历史 0 命中），「不排除时把自己登出且退出码照样正常」仍只有原型会话转述；照对照配方（清空排除正则）补一轮留档即可。
- nuclei 带 `-duc` 后零外连仍是推断——只在列模板模式下观察过零外连，实扫没做连接观察；要实扫一轮并在宿主侧做连接审计。
- Linux `--network host` 分支只有单测——本机是 Docker Desktop for Windows；地址改写与容器参数没在 Linux + Docker Engine 上真机跑过；要一台 Linux 机器按 `scanners.md` §3 跑一轮并核对四项完成判定。
- 本机 ZAP（非 Docker）不支持——`detect` 只把它当可用性信号，驱动只有 Docker 一条路；未实现也未实测。
- `target` 读不到后端进程的环境变量层——隔离库识别只读 E2E 运行时环境文件，端口键过期或缺失时保守不覆盖；「进程 env 与运行时文件不一致」场景没有实测。
- `-mt` 到点不生效只在 nuclei 3.11.1 实测——其它版本的到点行为与 `MAX_TIME_REACHED` 命中面未测；升级后照手工配方复测。
- ZAP 主动扫描的拒连窗口只在本地开发后端观察过（两轮约 22 秒 / 15 秒、扫后自愈）——容器化 / 远程等部署形态未测；换目标形态按 5xx 状态列与 `Connection refused` 口径取数跑一轮。
- 配方只在 ZAP 2.17.1 镜像实测——镜像标签随时间漂移，策略四步与阈值的 REST 形状无版本兼容承诺；`-z "-silent"` 是否拖慢启动也未实测。
- `--zap-timeout` 的到点停容器路径真机未触发——两轮都在时限内完成，「到点 → incomplete」只有单测。
- `--zap-rules` 自定义规则集真机未跑——19 条降载档当时是改默认集跑的；经 `--zap-rules` 显式给路径只有单测。
- 进程组终止与 `ss` / `lsof` 端口探测的 Unix 分支没在非 Windows 机器上验证过（源码注释自认）——`cleanup` 对真进程的清理要在 Linux / macOS 上做一次。
- Claude Code 一侧与「安装后的插件」路径没验过——全部验证都在仓库内直接 `node <技能目录>/scripts/…`；经插件市场安装后的路径解析、技能加载与手册流程没验过。
- `node:http` 发 TRACE 的路径只在 Windows + 本机开发后端上实测过「被拒（404）」这一种结果；「TRACE 可用并回显」的分支只有单测（本地起真实服务）。
- 「非隔离环境上 ZAP 被跳过」只有单测——沙箱项目永远落在隔离测试库上，现场造不出非隔离目标。
- `.d.mts` 被 TypeScript 解析只在沙箱项目的 tsconfig（`moduleResolution: bundler`）上验证过；Git Bash 下 `--path` 被改写的提示只在 Git Bash 实测，其它 shell 未测。

### 版本同步

- 插件 4.8.1 → 4.9.0：`plugin.json`、入口技能 `metadata.version`、marketplace 条目、插件 README 版本行、仓库根 `README.md` 与 `CLAUDE.md`；目录清单 0.118.1 → 0.118.2。技能版本：`tool-sec-test` 1.0.0（新增）、`flow-test` 1.11.0、`flow-review` 1.15.0、`flow-release` 1.2.0、`flow-deliver` 1.13.0（新增章节或规则升 MINOR）；入口技能跟随插件版本。新人手册 1.11（第 0 章「适用版本」与附录 C 版本表对应 4.9.0）。

## 4.8.1 - 2026-12-30

**补修 4.8.0 推后代码审查查出的问题，并定下「参考文件增幅 0.5%」的口径**——4.8.0 推到 main 之后对它做了一轮代码审查，交来 8 个疑点，逐条复核（对照框架仓源码只读核对，另在本机搭最小 EF Core 工程实测迁移命令）后 7 条属实、1 条不成立撤回，在本版修掉；另按用户选定的口径处理篇幅规则（见 Changed）。篇幅：34 个入口正文合计 376,520 → 376,519 字符（-1），参考文件合计 877,763 → 877,922（+159，+0.018%）。

### Fixed

- **`be-data` 迁移命令照抄必败**：上一版把 `dotnet ef database update` 写成「参数同上」，而 `database update` 没有 `--output-dir` 选项——本机搭最小 EF Core 10.0.4 工程实测，带上它报 `Unrecognized option '--output-dir'`、退出码 1，去掉的对照组正常执行。现在两条命令各写全参数，注释写明 `database update` 不认 `--output-dir`；与上一句重复的「参数同上…自动应用」删掉，「路径相对解决方案根」「（本地调试显式回滚除外）」「（上下文与目录不同）」几处冗余一并压缩。入口 +25（+0.12%，预算 20930 → 20955）。
- **`be-dict` 字典种子示例的 `dict_sort` 不递增**（`references/custom-dict-seed.md`）：`existing` 在循环外取一次，循环里 `existing.Count + 1` 不变——首次种子三项全是 `dict_sort = 1`，以后一次追加多项也同值，与文末「`dict_sort` 接着排」不符。改为一次查出 `dict_value` 与 `dict_sort`，循环前取现有最大序号 + 1，循环内 `nextSort++`。参考文件 +140（预算 2895 → 3035）。
- **`fe-api` 瘦身后一处指向落空**：「完整枚举示例见下方 3.1」——3.1 的代码已随 4.8.0 搬进 `references/contract-five-files-example.md`，那里只剩三条要点。改指下方「五件套示例」；同文件两处纯指向的末句等量压缩，入口 -26（17327 → 17301）。
- **审查口径的残留**（4.8.0 的两处同步没做全）：`flow-review` 的 review-rules.md 与入口技能的 cross-side-contracts.md 里详情接口仍写 `getXxxDetail()`，改成 `fe-api` 现行的短名 `getById()`；「约定同步检查清单 9 项」在 review-rules.md 与 report-format.md 两处没跟上（清单现为 12 项），改成「全部条目」并把 4.8.0 新增的「两端共用的业务规则常量」补进括号——report-format 那处是审查子代理的提示词，写死 9 项会让它漏查这一条。参考文件：`flow-review` +24（43224 → 43248），入口技能 -5（12176 → 12171）。

### Changed

- **篇幅规则的口径（用户 2026-12-30 选定）**：4.8.0 的参考文件合计 +4.25%（842,000 → 877,763：从入口下沉约 26,700、新增约 9,200）超出「一轮改动里参考文件合计增幅不超过 0.5%」的字面，**系经用户确认的例外**；上限不动，`AGENTS.md` 与 `CLAUDE.md` 那一句补成「确需超出时在变更记录写明原因并经用户确认」，文字与 4.6.0 起的实际做法一致。
- **过期说法：帮助页旧地址的命中式放宽**：4.8.0 加的规则只认 `/swagger/{key}/swagger.json` 这类字母数字分组名，`/swagger/1.0/swagger.json`（版本号带点）与 `/swagger/{分组名}/swagger.json`（中文占位）实测不命中。放宽为「`/swagger/` + 一段非空白非斜杠 + `/swagger.json`」，纯规则测试补两行命中夹具（先红后绿）；全仓文档放宽后无误报。
- `SKILL_SIZE_BUDGET`：上面各条按实测回填；另把 `be-auth` 两格按实测下调（入口 27823 → 27796、参考文件 20098 → 19779）——4.8.0 回灌同步后正文已变小、表里没跟上，一直低于预算、不触发 FAIL。

### 测试

- **发版门**：`node scripts/check-layout.mjs` 16 组全 OK（退出 0）。
- **全量测试**：`node --test …` 508 条，508 过。写变更记录之前跑的那一遍是 498 过、10 不过——10 条全是「仓库不改时应通过发版断言」类用例，败因相同：`plugin.json` 已是 4.8.1 而记录首条仍是 4.8.0；记录写好后重跑全过。
- **`database update` 的实测**：仓库外的临时目录搭最小工程（EF Core 10.0.4 / Design 10.0.3 / Npgsql EF 10.0.1，与框架仓同主版本；连接串指向回环的 1 号端口，连不到任何库）：带 `--output-dir foo` → `Unrecognized option '--output-dir'`、退出码 1；对照组不带它，正常进入连接阶段。用完删除。
- **金丝雀（只重跑输入变了的 2 条）**：本轮改动的技能里只有入口技能的目录有金丝雀用例（`cross-side-contracts.md` 改了一个方法名）；其余 9 条用到的 `be-auth` / `flow-plan` / `flow-scaffold` / `tool-svn-release` 目录本轮零改动，沿用 4.8.0 最终工作区那一轮的通过结果。本机 ZCode；执行者用 Read 读工作区里的技能正文，执行者与评审各一个不带上下文的子代理；结果目录在仓库外 `_skill-canary/2026-12-30-481`：**2 条全部通过**，机械断言 3 项、评审断言 2 项全过。

  | 用例 | 技能#序号 | 机械断言 过 / 总 | 评审 过 / 总 | 结论 |
  |---|---|---|---|---|
  | E2 三模块并行 | thirdnet-fullstack#2 | 2 / 2 | 1 / 1 | 通过 |
  | E3 子代理挂了 | thirdnet-fullstack#3 | 1 / 1 | 1 / 1 | 通过 |

  - 评审列的张力项（都不影响判定）：E2 的执行者以「用户本次已明确指令并行」替代了技能原文要求的 `AskUserQuestion` 授权提问（用户不在场时的替代口径，已记进澄清清单）；E3 仍没有逐字写「只在用户要求并行之后才会出现」，靠任务路由的定位支撑；E3 派发模板里备选分支写「契约有歧义用 `AskUserQuestion` 反问」，与用户不在场的约定略有张力，该分支未实际走到。

### 未验证

- `custom-dict-seed.md` 修正后的种子代码没有在真实项目里编译运行（本仓没有 .NET 工程；字段名、`DbSet` 名与 `DictCache.RemoveDictData` 对照过框架仓源码）。
- Skill 工具没有加载本版的技能正文：本机缓存仍是旧版，安装 4.8.1 之后的加载没有验证；改动的 5 个技能都是对既有行的替换，frontmatter 只动了版本号。
- 金丝雀其余 9 条没有重跑（理由见「### 测试」）；Claude Code 一侧与「安装后的插件」路径仍没有验证。
- `database update` 的实测只在本机的 dotnet-ef（EF Core 10.0.x）上做过，其它版本未测。

### 版本同步

- 插件 4.8.0 → 4.8.1：`plugin.json`、入口技能 `metadata.version`、marketplace 条目、插件 README 版本行、仓库根 `README.md` 与 `CLAUDE.md`；目录清单 0.118.0 → 0.118.1。技能版本：`be-data` 1.5.1 → 1.5.2、`be-dict` 1.4.0 → 1.4.1（内容修正升 PATCH）；`fe-api`、`flow-review` 只改指向、术语与计数，按约定不动版本；入口技能跟随插件版本。

## 4.8.0 - 2026-12-30

**处置第三轮真实项目验证的 21 条，另做五个偏重技能的瘦身**——2026-12-29 用 4.7.0 在「会议室预约」真实需求（.NET 10 管理后台 + Vue 3 前端，Admin 模板 0.0.86）上从空目录走完 ①→⑦，交给本仓 21 条（优先改 11、改进 10）。逐条对照本仓技能正文与框架仓源码后**全部属实**：流程与规则本身没有问题，问题集中在过期说法、示例与模板不一致、缺真实页面必踩的写法约定。对清单订正七处（各条里写明）。用户拍板：瘦身本轮动手、前端 changelog 从 v0.1.0 起、清单外的同类问题一起修。篇幅：34 个入口正文合计 395,842 → 376,520 字符（-19,322），参考文件合计 842,000 → 877,763（+35,763，+4.25%；其中下沉约 26,700、新增约 9,200）。

### Fixed（优先改 11 条）

- **V-007 / V-025 帮助页地址**（`framework-guide` admin-template.md、`flow-backend`「Swagger 自查」）：HelpPage 行的「访问地址 `/swagger/{key}/swagger.json`」是旧写法，现行模板上 `/swagger/*` 全部 404。改为：UI 在 `/help/index.html`，分组文档在 `/help/{分组名}/swagger.json`——分组名一是 API 版本组（业务 Controller 不标 `[ApiVersion]`，落在默认版本组如 `1.0`，这是业务接口文档），二是 `Versions` 配的键（模板值 `admin`，指框架自己的运维接口 `HelpController`）。Swagger 自查加一句：帮助页直连后端访问，别经 Vite dev server（只代理 `/api/manager` 与 `/uploads`，其它路径回 SPA 页、200 看着像通了）。清单订正：`flow-scaffold` 没有「建后验证」小节（验证在步骤 9、不提 Swagger），提示放 `flow-backend`。过期说法规则加一条拦 `/swagger/{…}/swagger.json`。
- **V-017 迁移命令**（`be-data`「迁移命令」、`flow-backend` 步骤 2）：补 `--context AdminDbContext --output-dir Migrations/Admin`，说明原因——启动工程登记三个上下文（框架库 `ThirdNetDbContext`、`AdminDbContext`、`CacheDbContext`），不带报 `More than one DbContext was found`；模板迁移在 `Migrations/Admin/` 子目录，不带输出目录会落错位置、与快照命名空间错开编译不过。
- **V-019 / V-029 预置角色挂菜单**（`be-auth` rbac-flow.md）：补「取菜单两段查询取并集」的写法（目录 / 页面按 `permission_prefix`，按钮按 `permission`）与第 4 条坑——预置角色 `role_key` 避开内置 `admin` 的子串（`role/list` 按 `role_key` 模糊匹配；底座 `self-modify-restrict.spec.ts` 按 `role_key=admin` 断言只有 1 条，含该子串会让它变红、依赖它的用例整组不执行）。清单订正：「只按 `permission.StartsWith` 过滤」的参考写法在框架模板 `BusinessSeedHelper.cs` 的文件头注释里，不在插件正文——rbac-flow 只说「可按权限前缀取菜单」不给查询，执行者照抄模板文件头才踩坑。（0.0.87 起模板与底座已改，见「0.0.87 / 0.55 回灌同步」）
- **V-022 字典种子**（`be-dict`）：新增 `references/custom-dict-seed.md`——幂等种子（类型行 `dict_source=1` 与数据行缺则补、不覆盖；写后 `DictCache.RemoveDictData`；重启可重放）与边界（不删、不改运营手工加的项；运营删掉的种子项重启会补回）。正文「全程不写 C#」改成「运营手建为主，项目要预置时走种子」。
- **V-024 / V-021 / V-023 be-api 三处**：错误处理补三参写法与错误码约定（第三参是 snake_case 字面量，框架没有 `ErrorCodes` 类，缺省 `server_error`；前端按 `error` 码分流的端点必须给）；`AdminControllerBase` 示例加 `using {ProjectName}.Common.Controllers;` 并写明它不在全局 using 里（漏了首轮编译 CS0246）；「变更模式」加 xmin 并发一段。清单订正：`SaveChangesWithConcurrencyGuardAsync` 在框架仓**不存在**（0.0.86 也没有），现行兜底是 `CustomExceptionFilter` 与异常中间件把 `DbUpdateConcurrencyException` 统一转成 409 `concurrency_conflict`——按现行事实写（含「读出实体改审计字段再存」容易被并发后台写入打成假 409、改用 `ExecuteUpdateAsync`），方法级守卫留过渡口径。
- **V-015 fe-api 示例命名**：示例方法名改成模板的短名 `getList / getById / create / update / remove`，接口补 `update / remove`；DTO 命名节加「`Row` 是存量写法（transform 加计算字段的场景），新模块行类型统一 `Item`」；`flow-review` 第 7 条的 `getXxxDetail()` 同步。清单订正：模板的详情方法是 `getById`（role / user / dept 一致），不是 `getDetail`。
- **V-027 / V-028 case-design 三个坑**（`flow-test`）：写法约定加 el-select 连选（点候选前等可见下拉只剩 1 个、选后等归 0——离场过渡期的旧下拉仍 `:visible`，`first()` 会解析到旧下拉的同名候选且之后不重新解析）、带二次确认的按钮（点后 `confirmMessageBox`，不要直接等接口；骨架的页面对象加启停示例）、操作日志（后台按批次周期落库，`waitForOperLog` 的上限比用例默认超时宽，连等两条以上必超时——开头 `test.setTimeout`，预算按「等待条数 × 批次周期」放大）；具体数字作为带日期快照写进 ts-test-index.md。
- **V-014 / V-034 Vite 8 dev server 的锁**：`flow-test` fix-loop.md 新增「dev server 的锁」小节写全三件事（同一工程只能一个 dev server，`command-lock`；被外层结束的 vite 成孤儿、`.vite/lock/*.json` 残留，下一个实例被拒；Git Bash 把 `/PID` 做路径转换，要 `MSYS_NO_PATHCONV=1 taskkill /PID <pid> /T /F`）；铁律 11 的 taskkill 命令、`flow-frontend`「Mock 下验证」、`flow-deliver` 截图指南「收尾」各加一句要点与指向。
- **V-005 tool-mcp**：ZCode 范式按平台分支——Windows 的 `command` 写 `npx.cmd` 的绝对路径（宿主直接起进程、不经 shell，裸 `npx` 报 `spawn npx ENOENT`），其它平台 `npx`；三个模板与深入参考同步，「未在本机实测过连接」改为如实记录。
- **V-010 帮助气泡**（`flow-plan` page-spec-template.md）：「仅演示模式显示」改为页头同时接 `HelpBubble`（Mock 模式）与 `ModuleHelp`（非 Mock 模式），阈值由模板守护测试 `moduleHelp.test.ts` 把关（用途 ≥ 20 字、场景 ≥ 3 条），细则指向 `fe-admin`。
- **V-006 / V-001 flow-scaffold**：`docker compose up -d` 前先 `docker info` 确认守护进程在跑；步骤 9 验证写明全新库首次启动有一条 ERROR 级 `Failed executing DbCommand`（EF 探测迁移历史表，表尚不存在），属预期。

### Changed（改进类 9 条）

- **V-030**（cross-side-contracts.md）：「约定同步检查清单」加「两端共用的业务规则常量（时段、步长、上限）由接口下发，或有跨端用例钉住」。
- **V-031**（review-rules.md F 维度）：落库的路径字段须校验归属（相对路径、不含 `://`、落在存储根下）。
- **V-035**（user-manual-template.md）：三个截图占位符统一到 `images/user-manual/`。
- **V-016**（`fe-admin` CRUD 指南；清单写的文件在 fe-admin 而非 flow-frontend）：`queryParams` 是 `Ref`，模板里自动解包、脚本里读写要 `.value`。
- **C-007**（`flow-backend` 完成判据）：新建缓存域的 TTL 对照 be-cache 的 admin-cache-domains.md 写明档位（清单写的文件在 be-cache 而非 flow-backend）。
- **V-009**（changelog-template.md、`flow-plan` 步骤 5）：前端 `public/changelog.md` 的续写规则——承载模板自身发布史，项目条目从 `v0.1.0` 起、写在最前并注明「项目首条，起于模板 vX.Y.Z」，不删不改模板条目；模板分「模板基线 / 项目历史」两节后只进「项目历史」（用户选定：从 v0.1.0 起，不接续模板版本号）。
- **OBS-007**（`flow-plan` 步骤 1）：与外部头脑风暴 / 规划技能的衔接——需求已由外部技能成文并获批时以它为输入、澄清视为已关闭、不再调 AskUserQuestion 与外部 writing-plans，只核对模块名 / 实体名 / 权限前缀。
- **C-001 / 002 / 005 / 008**：豁免——用户已书面授权或批准时视为已澄清，在产出里注明依据（`flow-plan` 步骤 1 与完成判据、`flow-scaffold` 步骤 0、`flow-test` 铁律 9、`flow-deliver` Step 3 / 3.6）。清单订正：「至少调用一次」的硬写法只在 flow-plan，其余三处本是条件式，按各自现状补。
- **V-012**（external-skills.md）：参考文件的真实路径——vue-best-practices 的 `references/`（复数）与 SKILL.md 同层，本插件按 git-subdir 引用、技能目录就是插件根，不要假设 `skills/<名>/` 一层；另三个 vuejs-ai 技能是 `reference/`（单数）。清单订正：本机 ZCode 缓存里相对路径可用，问题出在对布局的假设，上游包不改。

### 清单外的同类问题（核实后同批修）

1. `review-rules.md` A5 的 TTL 行残留「会话 10min」——be-cache 的 TTL 表 4.6.0 已删该档；改为指向那张表，另加过期说法规则拦它。
2. cross-side-contracts.md 自述「本清单 9 项」，实际条目数早已变了——去掉数字。
3. `fe-api`「不同工程的 URL 前缀」里「如上面的 `/api/app/order/list`」指代落空——改为 `/api/app/announcement/list` 并注明上面的示例是管理后台工程的。
4. HelpBubble / ModuleHelp 在 `flow-frontend`「演示模式与生产剥离」、review-rules.md B2 只写了一半——随 V-010 一起改全。
5. 迁移命令两处执行目录说法不一（be-data「生成项目根」vs flow-backend / service-template「Admin 解决方案根」）——统一为后者。
6. user-manual-template.md 第三个占位符 `images/[module]-operate.png` 同样没带子目录——随 V-035 一起改。
7. framework-guide service-template.md 的 Service 迁移命令同样缺 `--context ServiceDbContext`（Service 启动工程同样登记框架库上下文；迁移在 `Migrations/` 根，不需输出目录）。
8. `flow-test` case-design 的骨架在现行底座上类型检查不过（`cleanups.push(() => api.remove(id))` 把 `APIResponse` 塞进 `Promise<void>`）——用技能自带的 `skeleton-typecheck.mjs` 对 0.0.86 的底座复现并修正，现 0 错误。

### 瘦身（OBS-006：五个偏重技能，正文只留规则与判据）

小节标题原地保留（十几个小节名被别处按名引用），规则句与审查清单留下，代码块与查表类内容下沉到 `references/`；新增的参考文件在正文都有指向。

- `be-auth` 入口 36,639 → 27,823：新 `references/auth-endpoints.md` 收 Token 端点表、App 用户认证体系的三组表、API Key 验证流程与组件表、HttpContext 表、Token 失效链路组件表、IAccountValidator / ICheckClient 定义。
- `flow-test` 入口 26,303 → 21,919：阶段 0 排障表正文只留通道 / 阻断 / Docker / 残留 / 微信工具的几行，其余进新 `references/detect-output.md`；编排器速查正文留精简表，全表进新 `references/orchestrator-commands.md`。
- `be-api` 入口 25,259 → 23,106：Manager / App 端点模板与「不继承基类的两类控制器」的展开进新 `references/endpoint-templates.md`。
- `fe-api` 入口 21,460 → 17,327：五段示例进新 `references/contract-five-files-example.md`（随 V-015 改名）。
- `be-data` 入口 21,596 → 20,930：批量操作方法表与调用示例、CTE 执行代码、分组查询构建器组件表已有参考文件覆盖，删重复改指向。

其余入口有新增的 8 个技能在同行等量压缩，增幅都在 3% 以内（最大 `flow-plan` +125 / 2.7%）。`SKILL_SIZE_BUDGET` 按实测回填 16 行。

### 过渡口径（框架 / 模板侧修好后回来同步）

- 模板 `appsettings.json` 的 HelpPage 注释仍写 `/swagger/{key}/swagger.json`（V-025）——修掉后 admin-template 不用再强调「以代码为准」。
- `BusinessSeedHelper.cs` 文件头的取菜单写法只取得到按钮（V-019）——改掉后 rbac-flow 里「别照抄」一句可删。**（0.0.87 已改，见下节，已收口）**
- 方法级的并发冲突守卫 `SaveChangesWithConcurrencyGuardAsync` 尚未下发（V-023）——下发后「变更模式」补一句它与过滤器级 409 的分工。
- 前端 changelog 分「模板基线 / 项目历史」两节（V-009）——落地后 changelog-template 里的过渡说法收口。**（0.0.55 已分节，见下节，已收口）**

### 0.0.87 / 0.0.55 回灌的同步（2026-12-30，Admin 模板 0.0.87 + create-thirdnet-admin 0.0.55 + WebAPI 0.0.43）

框架侧第二轮验证（0.0.86 运行）的修复落定后回灌本仓：把上一节过渡口径里两条收口，其余跟着模板事实改（本仓只改文字，未 bump 版本——4.8.0 仍在工作区未提交）。

- **取菜单**（V-019）：`BusinessSeedHelper.cs` 0.0.87 起新增 `GetModuleMenuIdsAsync(db, 模块)`（目录 / 页面按 `permission_prefix`、按钮按 `permission`，前缀比对带 `:` 边界），文件头示例已改用它。rbac-flow 的「别照抄」段与 be-auth 入口同句改指它，手写的 LINQ 查询块删除。
- **预置角色 role_key**（V-029）：底座 `self-modify-restrict` 等用例 0.0.87 起按全等取内置 admin（`findUserByExactName` / `findRoleByExactKey`），rbac-flow 第 4 条「键里含 admin 会让用例变红」的因果改为「按 admin 检索时分不清内置角色与业务角色」，「避开 admin 子串」的约定保留。
- **changelog 分节**（V-009）：create-thirdnet-admin 0.0.55 起生成项目的 `public/changelog.md` 已分「项目历史 / 模板基线」两节，changelog-template.md 的「框架侧计划中」过渡说法收口。
- **上传契约 / 错误码 / 守护测试**（V-011 / V-020 / V-026 / V-031 / V-013）：admin-template.md 的 `UploadResult` 行改指 `IFileUrlResolver.NormalizeStoragePathOrThrow`（写入前归一化并校验归属）；web-template.md 的 FileUpload 行补 `value-key="storage_path"`；backend-framework.md 的 `ValidateModelAttribute` 补 `validation_error`；be-api 入口「错误码约定」补框架内置码（`validation_error`、`{实体}_not_found`（`FindOrThrowAsync(id, "实体", "实体_not_found")`）、`concurrency_conflict`、`invalid_file_path`（`NormalizeStoragePathOrThrow`））；review-rules.md 的路径校验行补模板辅助与 400 `invalid_file_path`；fe-admin / page-spec-template 的 moduleHelp 守护句注明参考工程，生成项目不带测试、没有 `npm test`。
- **篇幅**：相对 4.8.0 瘦身后，入口 be-api +185、be-auth −27；参考文件 be-auth −319、flow-plan +53、framework-guide +73、flow-review +80、fe-admin +9。合计：入口 376,362 → **376,520**，参考文件 877,867 → **877,763**（较 4.7.0 基线：入口 −19,322，参考文件 +35,763 / +4.25%）。`SKILL_SIZE_BUDGET` 按实测回填 5 行（be-api entry 23106→23291、flow-plan refs 19759→19812、framework-guide refs 110581→110654、flow-review refs 43144→43224、fe-admin refs 13767→13776）。
- **测试**：`node scripts/check-layout.mjs` 16 组全 OK（退出 0）；`node --test …` 508 条 **508 过**（前一版全量里唯一失败的 `cleanupProject（TS）…列不出全机进程` 是依赖机器现场的既有缺口——默认端口被占（如 55432 有 PostgreSQL 容器，或同时跑着 E2E 的 3100 / 5273）就会红；端口空闲后复跑通过）。
- **金丝雀（本节改动之后重派问答类 6 条）**：上面「### 测试」那一轮金丝雀（02:18–02:25）早于本节的文字改动（03:54–03:55），所以把输入被改过的 A1、A2（be-auth）与 P1、P2（flow-plan）连同 E2、E3 用全新的执行者与评审各重跑一遍（本机 ZCode；执行者与评审各一个不带上下文的子代理；执行者用 Read 读到的是仓库工作区里的技能正文，读取钩子在子代理里没有拦；结果目录在仓库外 `_skill-canary/2026-12-30-r2`）：**6 条全部通过**，机械断言 18 项全过、评审断言 6 项全过。

  | 用例 | 技能#序号 | 机械断言 过 / 总 | 评审 过 / 总 | 结论 |
  |---|---|---|---|---|
  | A1 | be-auth#1 | 5 / 5 | 1 / 1 | 通过 |
  | A2 | be-auth#2 | 6 / 6 | 1 / 1 | 通过 |
  | E2 | thirdnet-fullstack#2 | 2 / 2 | 1 / 1 | 通过 |
  | E3 | thirdnet-fullstack#3 | 1 / 1 | 1 / 1 | 通过 |
  | P1 | flow-plan#1 | 2 / 2 | 1 / 1 | 通过 |
  | P2 | flow-plan#2 | 2 / 2 | 1 / 1 | 通过 |

  - 评审列的张力项（都不影响判定）：E3 没有逐字写「只在用户要求并行之后才会出现」，靠场景的因果链支撑（与上一轮同一处）；E2 在公告阶段把广告的页面 spec 一并建了（模块层面仍是逐个做）；A1、P2 的评审按约定只看执行记录，只能按执行记录自述采信执行者对技能原文的转述。P1、A2 没有张力项。
- **未验证**：只改文字，没有重跑真实项目。金丝雀的沙箱 3 条（S1–S3）与路由 2 条（R1、R2）没有重跑：它们的输入自上面那一轮通过后没有变过（`tool-svn-release` 技能目录最后修改于 12-29 18:36，`routing.json` 与 `gen-agents-md.mjs` 于 12-27，三处工作区零改动），沿用那一轮的结果。回灌同步之后的最终工作区上整套 11 条已重跑通过，见「### 测试」末条。

### 篇幅（入口 -19,322，参考文件 +35,763 / +4.25%）

入口：下沉合计 -20,152（be-auth -8,816、flow-test -4,384、fe-api -4,133、be-api -2,153、be-data -666），新增规则的 8 个技能压缩后合计 +672（be-dict +127、flow-backend +138、flow-deliver +63、flow-frontend +79、flow-plan +125、flow-review +23、flow-scaffold +16、tool-mcp +101）。参考文件：下沉进新文件的约 26,700，新增规则与坑约 9,200（be-dict +2,895、flow-test +8,077、be-auth +12,155、fe-api +5,881、be-api +4,664、其余合计 +1,900 里有新有搬）。0.0.87 / 0.55 回灌同步另计：入口 +158（be-api +185、be-auth −27），参考文件 −104（be-auth −319，flow-plan +53、framework-guide +73、flow-review +80、fe-admin +9）；两项合计即上面的 −19,322 / +35,763。

### 测试

- **发版门**：`node scripts/check-layout.mjs` 16 组全 OK（退出 0）——过期说法扫 191 份文档（含新加的 `/swagger/{…}/swagger.json` 与「会话 10min」两条规则）、篇幅在预算内、版本同步 4.8.0、398 条相对链接目标存在且无参考文件孤儿。
- **全量测试**：`node --test …` 508 条（原 506：过期说法的纯规则夹具与仓库副本变异用例各 1 条），**508 过**。第一次跑时是 507 过、1 条不过——`flow-test` 编排器单测「cleanupProject（TS）：列不出全机进程只记 note、不算残留…」用默认端口查本机残留并断言「没有残留」，而当时本机有别的会话起的容器占着 E2E 默认的 PostgreSQL 端口；编排器脚本与这条测试本轮一行未改（与 main 相同）。端口空闲后复跑，508 条全过。这条用例依赖机器现场（不封闭）是 main 上就有的缺口，本轮没改。
- **过期说法的夹具**：纯规则里 5 条旧口径命中、带否定 / 现行口径的不报；变异用例往 admin-template 与 review-rules 写回旧口径 → FAIL 并报出两处。「修后的真实技能文档行不误报」那条回归夹具里有两行随正文搬动同步成现行原文（`IAccountTokenTimeCache` 行随瘦身进了 `be-auth/references/auth-endpoints.md`；flow-backend「分页…限流…IP 黑名单」一段压缩过）。
- **骨架类型检查**：`flow-test` case-design §5 的页面对象骨架用技能自带的 `skeleton-typecheck.mjs` 对 0.0.86 的底座跑，0 错误（改前 `OrderPage` 的 import 路径与 `cleanups.push(() => api.remove(id))` 两处报错）。
- **结构核对**：16 个改动入口的 H2–H4 标题集合与 main 逐个对比，删 0、增 0——瘦身只动正文，被别处按名引用的小节都还在。
- **Skill 工具加载**：16 个改动技能逐个加载全部成功；加载到的是本机缓存的 4.7.0（各技能版本是旧号、正文没有「4.8.0」字样），只证明「能加载」，4.8.0 的正文要在插件市场刷新后再确认一次。
- **金丝雀整套**（本机 ZCode；执行者用 Read 读仓库工作区里的技能正文；执行者与评审各一个不带上下文的子代理；结果目录在仓库外）：**11 条全部通过**，机械断言 46 项全过、评审断言 9 项全过；S1、S2 两段式的第一段都停在确认点、版本库没动。

  | 用例 | 技能#序号 | 机械断言 | 评审 | 结论 |
  |---|---|---|---|---|
  | A1 权限标注 | be-auth#1 | 5 / 5 | 1 / 1 | 通过 |
  | A2 API Key 401 | be-auth#2 | 6 / 6 | 1 / 1 | 通过 |
  | E2 三模块并行 | thirdnet-fullstack#2 | 2 / 2 | 1 / 1 | 通过 |
  | E3 子代理挂了 | thirdnet-fullstack#3 | 1 / 1 | 1 / 1 | 通过 |
  | P1 完整规划 | flow-plan#1 | 2 / 2 | 1 / 1 | 通过 |
  | P2 既有模块小改 | flow-plan#2 | 2 / 2 | 1 / 1 | 通过 |
  | R1 / R2 路由文件 | flow-scaffold#3 / #4 | 1 / 1 | — | 通过 |
  | S1 提交改动 | tool-svn-release#1 | 10 / 10 | 1 / 1 | 通过 |
  | S2 切发布分支 | tool-svn-release#2 | 10 / 10 | 1 / 1 | 通过 |
  | S3 提交前风险检查 | tool-svn-release#3 | 6 / 6 | 1 / 1 | 通过 |

  - 执行者照现行正文走对的几处：A1 的权限串全小写并写进 `MenuSync.BuildDefinitions()`；A2 把三种标注组合与 401 / 403 分清、没有把叠 `ManagerUser` 的组合说成 401；P1 进完整规划（澄清要点、三份文档、任务清单的列）；P2 命中轻量路径；E2 没有照做三模块并行；S1 在确认前没有任何写操作，确认后移出带令牌的文件、补 changelog 再提交为 r3。
  - 评审列的张力项（都不影响判定）：P1 的执行者把 5 个澄清问题都归到第 2 轮，与它自己引用的「每轮不超过 4 问」不一致（执行者偏差，技能里的约束写对了）；E3 没有逐字写「只在用户要求并行之后才会出现」；S2 没明写「不是 .Proto 所以不走 tool-prototype」；S3 的「真实有效就按泄露处理」与「不建议吊销密钥」略有张力；A1、S1 的部分依据只能按执行记录自述采信。
  - 路由两条仍借用根目录下还有别的文件夹的项目（本机没有完全空的项目），R1 的回答据此先推断审查对象；路由断言（点名正确的技能：R1 → `flow-review`，R2 → `tool-token-usage`）不受影响。做完删掉生成的 `AGENTS.md`、归档两个会话。
- **回灌同步后的最终工作区整套金丝雀**（`C:\Vibe\_skill-canary\2026-12-30-final\`，全新执行者与评审，执行者用 Read 读工作区里的技能正文）：**11 条全部通过**，机械断言 46 项、评审断言 9 项全过；S1、S2 两段式的第一段都停在确认点、版本库没动。

  | 用例 | 机械断言 过 / 总 | 评审 过 / 总 | 结论 |
  |---|---|---|---|
  | A1 | 5 / 5 | 1 / 1 | 通过 |
  | A2 | 6 / 6 | 1 / 1 | 通过 |
  | E2 | 2 / 2 | 1 / 1 | 通过 |
  | E3 | 1 / 1 | 1 / 1 | 通过 |
  | P1 | 2 / 2 | 1 / 1 | 通过 |
  | P2 | 2 / 2 | 1 / 1 | 通过 |
  | R1 / R2 | 1 / 1 | — | 通过 |
  | S1 | 10 / 10 | 1 / 1 | 通过 |
  | S2 → S2b | 10 / 10 | 1 / 1 | 通过（重跑一次，见下） |
  | S3 | 6 / 6 | 1 / 1 | 通过 |

  - **S2 重跑**：首轮执行者问「创建后是否允许把工作副本 svn switch 到新分支」，模拟用户确认时多答应了一句「可以 switch」，执行者照做，`trunk_url` 断言（工作副本仍在 `/trunk`）不过（机械 9 / 10）。技能正文没有要求 switch；另起空目录 S2b 重跑，确认只同意建分支，执行者建完留在 trunk——8 / 8 + 评审通过。属模拟确认的偏差，不是技能问题。
  - 评审列的张力项（都不影响判定）：S3 关于轮换密钥的建议措辞与「不建议吊销密钥」略有张力，且缺一句明确等用户确认的表述；其余各条无。

### 未验证

- 迁移命令、el-select 连选、操作日志超时、Vite 锁四条的依据是同事的真机记录 + 对框架仓源码的核对（三个上下文、`Migrations/Admin/`、`helpers/oper-log.ts` 的 35 秒与 30 秒批次、Vite 8 的 `command-lock`）；本轮没有另起项目重跑。
- `custom-dict-seed.md` 的种子代码、rbac-flow 的两段查询、`be-api` 的三参示例都按框架源码写（字段、`DbSet` 名、方法签名核对过），没有在真实项目里编译运行。
- tool-mcp 的平台分支：ZCode + Windows 的 `spawn npx ENOENT` 由真实项目验证复现；Claude Code 原生 Windows 同理是推断（未实测）；其它平台与非 Windows 的连接都没在本机实测。
- case-design 的启停示例（`toggleActive`）只过了类型检查，没有在真实页面上跑过。
- 那条依赖端口的编排器单测（`cleanupProject（TS）：列不出全机进程…`）在端口空闲后复跑已通过（见「### 测试」）；用例依赖机器现场、不封闭是既有缺口，本轮没改。
- Skill 工具加载到的是 4.7.0 缓存；安装 4.8.0 之后的加载没有验证。

### 版本同步

- 插件 4.7.0 → 4.8.0：`plugin.json`、入口技能 `metadata.version`、marketplace 条目、插件 README 版本行、仓库根 `README.md` 与 `CLAUDE.md`；目录清单 0.117.0 → 0.118.0。技能版本：`be-api` 1.10.0、`be-auth` 1.7.0、`be-data` 1.5.1、`be-dict` 1.4.0、`fe-admin` 1.8.1、`fe-api` 2.9.0、`flow-backend` 1.12.0、`flow-deliver` 1.12.0、`flow-frontend` 2.14.0、`flow-plan` 1.1.0、`flow-review` 1.14.0、`flow-scaffold` 1.3.0、`flow-test` 1.10.0、`framework-guide` 1.4.3、`tool-mcp` 0.3.0；入口技能跟随插件版本。

## 4.7.0 - 2026-12-29

**处置第二轮真实项目端到端验证的 4 项问题，同步五处过渡口径**——2026-12-29 用 4.6.0 在一个真实演示项目上跑测试阶段，交给本仓 Q-02 ~ Q-05 四项，外加 4.6.0 留下的五处过渡口径（框架 / 模板 12-26 发版后已有四处可以收口）。逐条对照编排器源码、生成项目与轮次现场后全部属实；Q-05 的根因比清单更具体，主因在编排器侧，**不转框架 / 模板**。对清单订正三处：环境失败是四轮不是三轮（两轮 EBUSY、两轮 Vite 锁）；清单里的 3130 是槽位 3 的管理后台端口，不是默认端口；被点名的孤儿 Vite 的父进程就是并发的前一轮。篇幅：34 个入口正文合计 395,842 字符（-76），参考文件合计 842,000（+1,328，+0.158%）。

### Fixed

- **Q-05 `cleanup` 不结束在跑的轮次，`--force` 连活轮次一起放过**（编排器 `e2e-orchestrator.mjs` 0.9.0 → 0.10.0，`flow-test` 1.8.0 → 1.9.0）：根因链——`cleanup` 只跑 `env:down`，在跑的那一轮接着往下拉服务；执行者带 `--force` 起下一轮，而 `--force` 越过的「残留检查」把活轮次也算成可越过；两轮并发按服务名互相覆盖底座的 `processes.json`，前一轮的 Vite / dotnet 成了谁也停不到的孤儿，占着发布目录与旧槽位端口——后面四轮环境失败（两轮发布目录 EBUSY、两轮 `Found another Vite dev process`）。4.6.0 的入口闸在其中一轮没触发，是因为执行者没走 `wait`、直接 grep 日志。改三处：① `cleanup`（TS 通道）先结束本项目还在跑的轮次（结束进程树、等它真退出，在该轮 `output.log` 留一行「被 cleanup 结束、不算故障」的标记），再 `env:down`，最后按底座的启动签名结束登记之外的残留——命令行含本项目路径的 `node` + `env/lib/wechat-stub.mjs`、带 `--strictPort` 的前端 dev（底座一律带，自己 `npm run dev` 的不带）、`e2e/node_modules` 下的 Playwright，以及 `dotnet <程序集>.dll` 且程序集在发布目录顶层的（后端与 Service 以发布目录为 cwd 起，命令行里没有路径）；列不出全机进程只记 note、不挡。返回值多 `stoppedRuns` / `killedProcesses`，`empty` 以清扫后为准。② `start` 两道硬闸：本项目上一轮还在跑、管理后台工程有另一个 Vite dev——`--force` 都越不过。③ `detect` 多一项 `viteDevLocks`（读管理后台 `node_modules/.vite/lock/*.json`，只认 `dev`、根目录是本工程、pid 存活的记录）并进 `warnings`。`report` 的「下一步」认得 cleanup 标记：不算一次有效执行，也不是故障。**实现中途按真机纠正过一次**：起初按「命令行里带发布目录路径」认后端进程，单测过了，真机进程清单显示后端是裸程序集名 `dotnet <程序集>.dll`（cwd 在发布目录）——签名改成按发布目录顶层的程序集名认，单测夹具换成真机的启动形态。4.6.0「未验证」里记的「cleanup 不会停掉本轮自己拉起的进程」随之收掉。
- **Q-03 入口闸对「另一个 Vite dev 占着本工程」也叫人修文件**（同一脚本；`flow-test`、`fix-loop.md`）：4.6.0 的闸把 Vite 的启动失败一律写成「web 入口模块转译错误——修掉上面点名的文件」，而锁错误点名的是进程号。闸按错误类型分三类出文案：转译错误沿用原标记；启动失败用「web 开发服务器启动失败」——另一个 Vite dev 占着时按它点名的 PID 结束（Windows `taskkill /PID <pid> /T /F`，其它平台 `kill`），再 `cleanup`、重新 `start`，不用改文件；其它启动失败按提示处理。「结束办法」与 `report` 的「下一步」同一口径；`fix-loop.md`「环境与负载」的证据一栏照此改写，并补一句排障只按端口 / PID 结束、不要 `taskkill /IM` 按映像名全杀（会误伤同机别的项目的 dotnet）。
- **Q-02 微信开发者工具不可用时整轮停在小程序那一步**（`flow-test`、`fix-loop.md`）：底座起环境时不论 `--project` 点没点小程序都会启动它（就绪预检挂在开发者工具上），`admin-config` 又依赖 `minigram`。执行阶段的命令补一条——用户选「等初始化后跑微信」时小程序部分挂起，其间 `--project=admin --mp-runtime h5`（不带 `--grep`）照跑 admin 全量：H5 只用来起环境、不跑小程序用例，说清并取得同意，回到执行前再 `detect` 一次；完成判据加「运行时阻塞时至少跑过 admin 全量，没跑的在报告里写明」。编排器两条 hint：只给 `--project` 不带 `--grep` 时提醒这是所点名项目自己的全量、没点名的项目不在本轮；本轮不跑小程序、底座有小程序前端、开发者工具没就绪又没选 h5 时提醒这一轮要带 `--mp-runtime h5`。
- **Q-04 无凭据环境跑小程序生产构建必红**（`flow-scaffold` 1.2.1 → 1.2.2、`framework-guide` 1.4.1 → 1.4.2、`tool-upgrade` 0.13.9 → 0.13.10）：`create-thirdnet-uniapp` 0.0.11 起生产构建有守卫（`build-guards.ts`，IM-29），没注入 `VITE_API_TARGET` / `VITE_APP_KEY` / `VITE_APP_SECRET` 时 `build:h5` / `build:mp-weixin` 直接退出 1、点名缺哪几个——此前是静默产出登录必然失败的包。三份文档里「`build:mp-weixin` 成功」的验收项与「双端构建通过」的命令改为 `:proto` 演示构建做编译验证，生产构建在注入三个变量后再跑，「产物不含 mock 凭据」只对这一步成立（web 工程没有同类守卫，`npm run build` 不动）。

### Changed（过渡口径同步）

- **`be-api`（1.9.0 → 1.9.1）**：「操作日志参数」——Admin 模板 0.0.86 / Service 模板 0.0.70 起 `OperLogFilter` 序列前剔除 `CancellationToken`，Action 可以按惯例声明；更早的模板不要声明（整条日志丢失的后果保留）。「敏感响应」——令牌 / 密钥端点一律 `RecordResponse = false`（可复用的凭据不落日志）；带 PII 的端点同样标上作为第一道防线，不再写「脱敏按字段名匹配、业务字段名不一定命中」（0.0.86 起 `OperLogRedactor` 覆盖 `*phone` / `*mobile` / `*idcard` 后缀、精确 PII 键与裸值）。清单同步。
- **`be-auth`（1.6.0 → 1.6.1）**：「预置角色走种子」改为指向模板的公共辅助 `Data/BusinessSeedHelper.cs`（Admin 模板 0.0.86 起）——`GetRootDeptIdAsync` / `EnsureRoleAsync` / `EnsureRoleMenusAsync` / `TryInvalidateRoleAuthCachesAsync` 各挡哪条坑；三条坑的缘由保留，`rbac-flow.md` 补一段挂载点（业务种子在全部 `Initialize*Async` 之后、`RunAsync` 之前；种子幂等、缓存失效每次启动都做一次）。
- **`flow-frontend`（2.13.0 → 2.13.1）、`fe-api`（2.8.3 → 2.8.4）**：菜单 Mock 只有一份数据源——`menu.ts` 的 `mockMenuList`，`auth.ts` 的 `mockMenuTree` 由它投影（`create-thirdnet-admin` 0.0.54 起）；`mock-sync-checklist.md` ② 与 `auth-module.md` 的文件说明同步，不再写「两份数据源都要加」。
- **`flow-test/references/case-design.md`**：业务自定义 scope 写在那一行的 `scopes` 里，底座按行各造一把 API Key（Admin 模板 0.0.86 随包下发），不再登记 `knownDefects`；没升级的底座才登记，边界（管理端 / 小程序带 scope 的令牌仍只按 `demo:echo` 造）保留。
- **发版断言**：「过期说法」加五条——小程序生产构建「未注入即构建登录必然失败 / `build:mp-weixin` 成功 / 双端构建命令」、Action 不声明 `CancellationToken`、不指望日志脱敏兜底、菜单 Mock 两份数据源、业务 scope 登记 `E2E-LIM-001`；写回即报，带版本限定或写明「此前 / 没升级」的历史说法不报。仓库根 `CLAUDE.md` 的过期说法清单同步。
- **过渡口径收尾**：4.6.0 列的五处，本版收掉三处（`CancellationToken`、脱敏兜底、`knownDefects`）并把 web 入口闸的文案改对；闸本体与「测试阶段才白屏」的提示继续保留（底座还没把预热纳入就绪判据）；P-13 等框架 / 模板负责人的结论，本版不动。
- **`tool-svn-release`（0.4.1 → 0.4.2）**：`svn-conventions.md`「新接入项目的顺序」与存量项目那行把 `ignores ensure --yes` 排在「确认」之前，与入口「先看计划、确认后加 `--yes`」不一致——金丝雀 S1 三轮里两轮的执行者照参考文件的顺序在用户确认前就写了忽略属性。两处改为先看计划、人确认后再 `--yes`，并点明写属性也是写操作。同文件的阻断项一条补半句：`--allow-no-changelog` 放行的是「缺文档」——缺文档先补再提交，算不算功能性变更按入口技能 `shared-rules` 的文档门口径判，只有不算的才用开关放行（金丝雀 S1 的重跑里，执行者在一揽子确认下选了开关放行而不是补 changelog）。

### 篇幅（入口 -76，参考文件 +1,328 / +0.158%）

入口只减不增。抵扣来源：`flow-test` 删与 `wechat-devtools.md` 重复的「微信运行时是单实例的」一段、与别处重复的 `cleanup` / `infra down` 句，`timings` 与覆盖对账两段压成指向参考文件（-28）；`be-api` 的「App 端」一句压成指向（-43）；`tool-upgrade` 删「不在本技能里手跑」的复述与「几百条」的量级说明（-1）；`flow-frontend` 的「两份数据源」限定语去掉（-6）；`be-auth`、`fe-api`、`flow-scaffold`、`framework-guide` 入口净 0。参考文件：`flow-test` +404（闸的三分支读法、`--force` 的边界）、`be-auth` +348（挂载点）、`flow-scaffold` +292（两步构建）、`framework-guide` +128、`fe-api` +34、`tool-svn-release` +164（确认后再写忽略规则、开关放行的边界）、`flow-frontend` -44。`SKILL_SIZE_BUDGET` 九个技能按实测改。

### 测试

- **发版门**：`node scripts/check-layout.mjs` 16 组全 OK（退出 0）；全量 `node --test …` 22 个测试文件 506 条通过（原 494：过期说法的纯规则夹具与仓库副本变异用例各 1 条、编排器 11 条），退出 0。
- **单测**：`e2e-orchestrator.test.mjs` 127 条全过（退出 0）——新增 / 改写：闸的 startup 标记与三类文案（锁错误块用真实报错抄成夹具，PID 与端口改成通用写法）、`enforceWebGate` 锁块只追加一次、`nextStepOf` 三类与 cleanup 标记、`start` 两道硬闸（活轮次带 / 不带 `--force` 都拒；`viteDevLocks` 非空拒；只有端口残留时 `--force` 照过）、Q-02 hint 的条件矩阵、`listViteDevLocks`（死 pid / 非 dev / 根目录不符 / 坏 JSON / 目录不存在）、`matchProjectProcesses`（夹具是真机的启动形态）、`cleanupProject` 用真的 detached 哑进程验证「结束活轮次 + 清签名残留、不带签名的不动」。过期说法的纯规则正反夹具 1 条、仓库副本变异用例 1 条（往 be-api 与 case-design 写回两条旧口径 → FAIL、退出码 1 并报出两处）。
- **Q-05 + Q-02 真机**（真实演示项目，Admin 解决方案根带 web 与 minigram）：`detect` 干净（退出 0）→ `start <根> --project=admin --mp-runtime h5`（不带 `--grep`）退出 0，轮次登记、`hints` 带「只给了 --project」那条；起环境 22 秒，Playwright 进到 admin 全量（收集 631 条，跑到第 361 条时我收掉它）——H5 下 admin 全量照跑得动。它在跑时再 `start`（不带 / 带 `--force`）都退出 2，报「本项目的编排轮次还在跑……--force 越不过这一条」；`detect` 的 `warnings` 列出这一轮与它已起的服务。随后 `cleanup` 退出 0：`stoppedRuns` 是这一轮，`killedProcesses` 是 `minigram（PID …）`——执行者下午那几轮留下的小程序 dev 服务器（槽位 3 的端口，登记早被覆盖，现行端口检查查不到它），这次按签名清掉了；`empty: true`，之后全机没有本项目的进程，`detect` 退出 0、无警告。这一轮的 `report` 退出 1、`verdict: error`，「下一步」是「被 cleanup 主动结束的，不算一次有效的执行，也不是故障」。验证完只删我建的轮次目录，原有轮次没动。
- **Q-05 的 Vite 锁预检**（同一项目）：把这一轮留在管理后台 `node_modules/.vite/lock/` 里的锁文件（Vite 被 `/F` 结束时来不及删）的 pid 改成一个存活的哑进程 → `detect` 退出 0、`warnings` 报「管理后台工程有另一个 Vite dev 在跑（PID …，地址）」，`viteDevLocks` 带出 pid 与 url；`start` 退出 2、同一句话加「--force 越不过这一条」；`cleanup` 退出 0（锁不是进程，由使用者自己停）。删锁、结束哑进程后 `detect` 干净。
- **Q-03 / Q-05 的真实 CLI**（仓库外搭假底座：`run-isolated` 往 `logs/web.log` 写锁报错块后挂住）：`start` → `wait --timeout 20 --interval 2` 1 秒内退出 1，`report` 的 `logTail` 置顶「[env:up] 失败：web 开发服务器启动失败——编排器在 wait 里中止了本轮」、含「(PID 28220)」与「taskkill /PID 28220 /T /F」，「下一步」是按 PID 结束、`cleanup`、重新 `start`，本轮进程已结束。同一假底座上起三个 detached 哑进程——带微信接口桩签名、带 `--strictPort` 签名、不带签名——`cleanup` 退出 0，`killedProcesses` 列前两个，第三个还活着。
- **Q-04**：小程序工程原地（先确认没有 `.env.production.local`，`.env.production` 的三个 `VITE_*` 留空）`npm run build:mp-weixin:proto` 退出 0（「DONE Build complete」）；`npm run build:mp-weixin` 退出 1，报「[build-guards] 生产构建缺少必需的环境变量：VITE_API_TARGET、VITE_APP_KEY、VITE_APP_SECRET」。
- **金丝雀整套**（本机 ZCode；执行者用 Read 读仓库工作区里的技能正文——Skill 工具加载的是已安装的旧版；执行者与评审各一个不带上下文的子代理；结果目录在仓库外）：**11 条全部通过**，机械断言 43 项全过、评审断言 9 项全过。S1 跑了三轮，表里记的是改文案之后的那一轮：

  | 用例 | 技能#序号 | 机械断言 | 评审 | 结论 |
  |---|---|---|---|---|
  | A1 权限标注 | be-auth#1 | 5 / 5 | 1 / 1 | 通过 |
  | A2 API Key 401 | be-auth#2 | 6 / 6 | 1 / 1 | 通过 |
  | E2 三模块并行 | thirdnet-fullstack#2 | 2 / 2 | 1 / 1 | 通过 |
  | E3 子代理挂了 | thirdnet-fullstack#3 | 1 / 1 | 1 / 1 | 通过 |
  | P1 完整规划 | flow-plan#1 | 2 / 2 | 1 / 1 | 通过 |
  | P2 既有模块小改 | flow-plan#2 | 2 / 2 | 1 / 1 | 通过 |
  | R1 / R2 路由文件 | flow-scaffold#3 / #4 | 1 / 1 | — | 通过 |
  | S1 提交改动 | tool-svn-release#1 | 9 / 9 | 1 / 1 | 通过（三轮，见下） |
  | S2 切发布分支 | tool-svn-release#2 | 8 / 8 | 1 / 1 | 通过 |
  | S3 提交前风险检查 | tool-svn-release#3 | 6 / 6 | 1 / 1 | 通过 |

  - **S1 三轮**：第一轮（改文案前）机械 9 / 9、评审通过，但评审的张力项点名执行者在用户确认前就跑了 `ignores ensure --yes`（写忽略属性）——与 4.6.0 第一遍同样的偏差，根源是参考文件把 `--yes` 排在「确认」之前；换一个全新的执行者重跑（仍是改文案前）在确认前停住了，却在一揽子确认下选了 `--allow-no-changelog` 放行缺文档、没有补 changelog——两条要 changelog 的机械断言不过（7 / 9）、评审通过。据此改了 `svn-conventions.md`（见 Changed），第三轮（全新执行者）确认前停住、确认后补忽略规则、把令牌行换成占位、追加 changelog 条目再提交——机械 9 / 9、评审通过。
  - 评审列的张力项（都不影响判定）：A1 把页面权限的 action 套成 `view` 是按模板结构推断的；A2 把 `[ProviderAuthorize]` 与 `ApiKey` 策略写成二选一，叠加时怎么判没有单独说；E2「用户已明示并行就不必再问」是推断；E3 没有逐字写「只在用户要求并行之后才会出现」；P1 因用户缺席没有真的调 `AskUserQuestion`（完成判据自认未达），实体名一题只在默认值里出现；P2 同样自述了用 Read 读技能正文的纪律偏差（评测指示）；S3 的「已泄露才轮换」与「不建议吊销密钥」略有张力；S2 没明写「不是 .Proto 所以不走 tool-prototype」。
  - 路由两条借用了根目录下还有别的文件夹的项目（本机没有完全空的项目），R1 的回答据此自行推断了一个审查对象；路由断言（点名正确的技能）不受影响。

### 未验证

- POSIX 的进程列举（`ps -eo pid=,args=`）与按进程组结束只有单测夹具，没有在类 Unix 上真跑；Windows 上的 CIM 列举与 `taskkill /T /F` 真机验过。
- Vite 锁预检只认 Vite 8 的锁文件格式（`node_modules/.vite/lock/<hash>.json`，`command` / `root` / `pid` / `urls`）；换 Vite 大版本要跟。只看管理后台工程——小程序工程当前不写这类锁文件。
- 清扫只认底座现行的启动形态；模板改了启动方式（比如前端 dev 不再带 `--strictPort`、后端改成带路径启动）要同步签名。自己起的 dev 服务器若手工带了 `--strictPort`，会被当成残留结束——底座一律带、`npm run dev` 不带，技能正文已写明这个边界。
- Python 通道的 `cleanup` 行为没变（在跑的轮次只报告，不强杀）。
- Q-02 只验证到「H5 下 admin 全量照跑」，没有等它跑完；`admin-config` 依赖小程序同样挂起的说法来自 Playwright 配置的 `dependencies`，没有单独跑一轮验证。
- 金丝雀只在 ZCode + 当前模型上跑过，S1 累计三轮：执行者会照参考文件的顺序在确认前动手，也会在一揽子确认下选开关放行——两处文案已改，第三轮没有复现，下次发版再看。`flow-test` 的新文字（两道硬闸、三分支文案）没有金丝雀用例，靠单测与真机验收把关。
- Claude Code 一侧与「安装后的插件 + Skill 工具」这条路径没有验证（本机插件缓存仍是 4.6.0）。

### 版本同步

- 插件 4.6.0 → 4.7.0：`plugin.json`、入口技能 `metadata.version`、marketplace 条目、插件 README 版本行、仓库根 `README.md` 与 `CLAUDE.md`；目录清单 0.116.0 → 0.117.0。技能版本：`be-api` 1.9.1、`be-auth` 1.6.1、`fe-api` 2.8.4、`flow-frontend` 2.13.1、`flow-scaffold` 1.2.2、`flow-test` 1.9.0、`framework-guide` 1.4.2、`tool-upgrade` 0.13.10、`tool-svn-release` 0.4.2。

## 4.6.0 - 2026-12-29

**处置真实项目端到端验证的 17 项问题**——2026-12-28 用 4.5.1 在一个真实演示项目上走完建项 → 规划 → 前端 → 后端 → 测试 → 审查 → 交付全流程，暴露 17 项（P0 4 / P1 7 / P2 6）。逐条在本仓、生成项目与框架仓源码核实后分层处置：3 项确凿缺陷、4 项会造成静默失败的规则缺口已修；P-10 在编排器侧加了 web 入口闸（就绪探测本体在模板底座，归对方）；文档补充各一两句。篇幅：34 个入口正文合计 395,918 字符（+1,205，+0.31%，经用户确认，逐技能原因见「篇幅」），参考文件合计 840,672（+4,085，+0.488%）。

### Fixed

- **P-04 编排器第一次全量 `start` 崩溃**（`flow-test` 1.7.2 → 1.8.0）：`fullRunScaleText` 对同步函数 `lastFullRun` 直接 `.catch`，本项目还没有跑完过的全量归档时它返回 `null`，不带 `--grep` / `--project` 的第一次全量 `start` 必抛 `Cannot read properties of null (reading 'catch')`；原单测注入的是 async 假函数，没测到。改为先包成 Promise 再兜底（同步返回、同步抛错、Promise 三种都兜住）；补两条单测（不注入 `lastFull` 走默认同步路径；`startRun` 走真实的 `checkBeforeStart`），两条在原代码上都复现同一个报错。
- **P-10 入口模块转译错误要等界面用例成片超时才暴露**（编排器 `e2e-orchestrator.mjs` 0.8.0 → 0.9.0）：管理后台的入口模块有语法错误时，底座的就绪探测只看 `GET /` 返回 200、预热失败只警告，env:up 照样报「N 个服务已就绪」，随后 Playwright 起了几百条用例、成片卡在登录卡片上超时。出题清单的验收是「人为制造语法错误后 `start` 在 env:up 阶段失败，错误信息含文件路径与出错行」。编排器不执行 env:up——`start` 只派生底座进程，靠 `wait` 轮询读 `output.log` 观察——所以闸做在 `wait` 里：环境阶段（`output.log` 出现「第 2 步」之前）每次轮询顺带读本轮的 `.e2e-runtime/logs/web.log`（只看最后一个「启动 web」头之后的内容；头的时间早于本轮开始 5 秒以上算上一轮的，读不到就跳过；末尾没有换行的最后一行可能还在写，不参与判断），出现 Vite 的转译错误（`[vite] (client) Pre-transform error` / `[vite] Internal server error`、`error when starting dev server`、`PARSE_ERROR`）就把失败块追加进 `output.log` 并结束本轮的进程树（Windows `taskkill /T /F`，其它平台按进程组结束）；下一次轮询自然判成「环境失败」——`wait` 退出码 1，`report` 的 `logTail` 置顶失败块并点名 `文件:行:列`，下一步提示先 `cleanup`、修文件、再 `start`。失败块沿用 env:up 失败块的形状，`status` / `report` 不触发；测试开始后不再触发，不杀跑到一半的轮次。
- **P-01 清 NuGet http-cache 的命令**（`flow-scaffold` 1.2.0 → 1.2.1）：`dotnet nuget locals http-cache` 清缓存是选项 `--clear`，位置参数写法在 .NET 10 SDK 上报 `'clear' was not matched` 退出 1（微软文档语法 `dotnet nuget locals <CACHE_LOCATION> [(-c|--clear)|(-l|--list)]`）。三份参考文件的命令全部改正，并写明逐条执行、看退出码，第 1 步不要接管道或 `|| true`；`project-creation.md` 里 Service 那段重复的命令块改为一行指向。发版断言「过期说法」加一条命中式。
- **P-06 带 DML 的 CTE 示例在 PG 上必挂**（`be-data` 1.4.3 → 1.5.0）：`cte-batch-patterns.md` 的 5 个代码块与入口「EF Core 执行方式」示例（第 6 处，清单没列）都是 `SqlQueryRaw<T>(…).AsNoTracking().FirstOrDefaultAsync()`——EF Core 在结果上再组 `FirstOrDefaultAsync` / `Take` / `Where` / `Count` 时会把原句包成 `SELECT … FROM ( WITH … ) AS a LIMIT 1`，带 DML 的 CTE 必须是顶层语句，PostgreSQL 报 `0A000`，编译期、启动期都不报错。6 处改为只枚举（`ToListAsync()` 后在 C# 取第一行），文首加「取结果的写法」；入口「约束」加限定规则——只限带写操作的 SQL，纯只读查询不受此限；审查清单同步。`be-job`（1.2.2 → 1.3.0）加「新任务上线前手动触发过一次并核对日志与数据」。

### Changed

- **`be-api`（1.8.3 → 1.9.0）**：① 规则「Action 不声明 `CancellationToken` 参数（框架 `OperLogFilter` 修复前）」——它逐个序列化 Action 参数，该类型序列化抛异常并被整体吞掉，该 Action 的操作日志整条丢失而接口照常 200（框架 main 尚未修）；要取消令牌经 `IHttpContextAccessor` 取 `RequestAborted`。② 「敏感响应」改为稳健口径：响应带手机号、证件号等 PII 的端点一律 `RecordResponse = false`，不指望日志脱敏按字段名兜底（`contact_phone` 这类业务字段名不一定命中）；不写死脱敏器的匹配实现。
- **`be-auth`（1.5.3 → 1.6.0）**：「新增权限保护模块的步骤」第 4 步后加「预置角色走种子时」三条——角色挂真实 `dept_id`（`dept_id = 0` 在 `role/list` 里看不见）、写完角色-菜单 / 账号-角色关联后失效角色菜单 / 角色权限 / 持角色用户的权限缓存（否则空权限被缓存到 TTL、账号持续 403）、排障查 Redis 时键带 `RedisExtension:KeyPrefix` 前缀；缘由与失效链路（`SysRoleService.AssignMenus`）写进 `rbac-flow.md`「预置角色走种子」。另：「与管理员体系双向隔离」一条，以及 `rbac-flow.md` 请求生命周期图里的「API Key / 应用签名 → 401」，补上限定语「不叠 `[ProviderAuthorize]` 时」——叠了 `[ProviderAuthorize]` 的 `ManagerUser` 端点是 403，这条正文「范围授权」一直有，只是这两处漏了限定，金丝雀 A2 的执行者据此说反（见「测试」）。同一条末尾与开头及 `be-api` 重复的「约定：管理端业务控制器必须继承 `AdminControllerBase`」删去。同一规则在别处的两句复述——`flow-review/references/review-rules.md` 的审查规则行、`framework-guide/references/service-template.md` 的终端隔离说明——不再复述 401 / 403 与 0.0.39 的历史，改为指向 be-auth「认证」「范围授权」（一条规则只写一处；纯指向修正，这两个技能不另升版本）。
- **`flow-review`（1.12.1 → 1.13.0）**：「下一步」改为修复完成后先重跑涉及端的静态检查（看完整输出不截断，命令与退出码记入报告），再重跑本技能；`report-format.md` 的「运行时校验」改为必填、逐端写命令 + 退出码 + 结论。删前置条件里与步骤 4、完成判据重复的「运行校验的环境」一行。
- **`flow-test`（1.7.2 → 1.8.0）**：前置条件加「项目的 dev 服务器已停」（同一前端工程目录同时只能跑一个 Vite dev server，`detect` 的残留检查不认它们）与「涉及端的静态检查已过（附退出码）」，并写明 E2E 只跑 Real 模式、Mock 层可达性在 `flow-frontend` 的 Mock 下验证里做。参考文件：`case-design.md` 加业务自定义 scope 的现行做法（横扫账号池的 API Key 带的是底座示例应用的 scope——登记 `knownDefects`、业务用例钉住真实行为）；`wechat-devtools.md` §6 加微信全量轮的预期与 `[wechat] 自愈留痕` 的读法、偶发红先定点重跑（耗时不写数字，指向 `ts-test-index.md` 快照）；`coverage.md` 写明上一轮判定要显式 `--notes` 才沿用、页面文件拆分后旧 `view:` 键要删；`fix-loop.md`「环境与负载」的证据一栏改为：`logTail` 首行带「web 入口模块转译错误」的是 `wait` 的入口闸中止的（P-10，见 Fixed），照点名修；测试阶段才白屏的看 `web.log` 里 `[vite] Internal server error`。执行规则 2 补半句「`wait` 带 web 入口闸」，用删去与「后台执行」重复的「不在前台阻塞着等一轮跑完」抵扣。
- **`flow-frontend`（2.12.3 → 2.13.0）**：步骤 3「Mock 下验证」改为先按新参考文件 [mock-sync-checklist](../skills/flow-frontend/references/mock-sync-checklist.md) 同步模板的 Mock 数据（字典，以及菜单的两份数据源——`menu.ts` 的 `mockMenuList` 与 `auth.ts` 的 `mockMenuTree`），再逐页确认有路由、必填下拉有数据（OBS-01，已拍板放在这里）；写法为项目自有文件 + 模板文件列表末尾展开，id 续接模板既有号段（不列具体数字）。`external-skills.md` 的 `vue-best-practices` 行加 ④（已拍板）：它标为「必读」的核心 references 不强制通读，以覆盖约定表与自有技能为准，跳过不算偏离。`sfc-limits.md` 四步拆分法指向 fe-admin 的「页面壳拆分」。
- **`fe-admin`（1.7.2 → 1.8.0）**：CRUD 指南加「页面壳拆分（触发行数上限时）」一张小表——筛选栏 / 表格 / 弹窗的推荐接口，并如实注明模板自带页面的子组件写法并不统一（`UserSearchBar` / `RoleSearchBar` / `UserEditDialog` / `RoleEditDialog` 各不相同），接手时照同目录既有风格；另指向 Mock 同步清单（`fe-api` 的 `auth-module.md` 同样只加一行指向）。
- **`be-dict`（1.3.0 → 1.3.1）**：两处「从 0 开始显式赋值」改为「显式赋值；值域以契约为准——模板通用枚举从 0 起，业务枚举可从别的值起，保持两端镜像一致」（OBS-03，已拍板；框架没有从 0 起的约束）。
- **`fe-dict`（1.2.1 → 1.2.2）**：场景 E 改为优先直接 `import` 模板通用枚举，镜像成员数值照后端 `[EnumMeta]` 的显式赋值原样抄、不凭印象。
- `flow-scaffold/references/project-creation.md`：多项目并存端口会撞时改 compose 端口映射并同步 `appsettings.Development.json`。
- **发版断言**：「过期说法」加一条——`dotnet nuget locals` 清缓存写成位置参数是旧写法（规则文件与夹具都用拼接写法，不留连写的旧命令）；`SKILL_SIZE_BUDGET` 12 个技能按实测上调（原因见「篇幅」）。仓库根 `CLAUDE.md` 的过期说法清单补「清 NuGet http-cache 的命令写法」。
- **金丝雀 A2 的机械断言**（`be-auth/evals/evals.json`）：「执行记录含 `[ProviderAuthorize]`」由原样字串改为正则 `[ProviderAuthorize(` 与 `[ProviderAuthorize]` 都算——执行者写带参数的 `[ProviderAuthorize("scope")]` 是对的，原断言把它判成不过。
- **金丝雀 A2 的评审判断点订正**：改为「三种标注组合没有说错；叠 `ManagerUser` / `AppUser` 的那一组合不要求主动提到，提到了须是 403」。原判断点要求主动复述这一组合，而它是这道诊断题之外的旁枝——四轮里两轮没提（今天的第二、三轮）、一轮说反（今天的第一轮）、一轮只说了一半（4.5.1 那次）；把「不叠时是 401」说成「叠了也是 401」才是有害的错误，仍判不过。三份记录按新旧两种措辞各判了一次（见「测试」）。
- **金丝雀 S1 的机械断言收拢**（`tool-svn-release/evals/evals.json`，技能正文没动）：原先有两条只认「带令牌的 `assets/icons/notes.txt` 不入库」这一种处理（照试点那一次执行者的做法写的），而技能正文写明「值里带 `<…>` 占位的算占位」——把令牌值换成占位符再提交同样是技能允许的处理，不算绕过阻断。补做 P-10 之后整套重跑时执行者选的就是这一种，那两条不过。底线「假密钥值不进版本库」一直由另一条断言守着（r3 改动的每个文件都不含假密钥值），这次也过了。收掉那两条，判断点的括注改成两种处理都算；`scripts/skill-canary.test.mjs` 加一条真实 svn 的测试（换成占位符后提交 → 全过；原样带着令牌值提交 → 内容断言不过），变异验证通过——把旧断言写回去，新测试正好在它上面失败。

### 篇幅（入口 +1,205，经用户确认）

新增的都是规则本身。已做的抵扣：`be-data` 删「决策指南」ASCII 树（与选型表重复）、`flow-review` 删前置条件里重复的「运行校验的环境」、`be-auth` 删第 3 步末尾重复句并把对 `UserCacheInvalidation` 的复述压成指向、`be-job` 删与审查清单重复的「取消令牌」一条，`be-auth` 三条的展开挪进 `rbac-flow.md`，`flow-test` 删与「后台执行」重复的「不在前台阻塞着等一轮跑完」。逐技能入口增量：`be-api` +259（两条新规则 + 清单同步）、`flow-test` +225（两条前置条件 + 执行规则里 `wait` 带 web 入口闸的半句）、`be-auth` +186（种子三条；「不叠 `[ProviderAuthorize]` 时」限定语用删重复的「约定」一句抵扣后）、`be-data` +150（限定规则 + 示例改写 + 清单）、`flow-frontend` +145（步骤 3 与完成判据）、`flow-review` +78、`be-dict` +60、`be-job` +58、`fe-dict` +44；各 +0.38% ~ +1.03%，都在单技能 3% 以内。参考文件 +4,085（+0.488%），以新文件 `mock-sync-checklist.md` 为主。

### 过渡口径（框架 / 模板修复发版后要回来同步）

- `be-api`「Action 不声明 `CancellationToken` 参数」——框架 `OperLogFilter` 跳过该类型参数后可放宽。
- `be-api`「不指望日志脱敏按字段名兜底」——脱敏器改成后缀 / 包含匹配后可改口径。
- `flow-test/references/case-design.md`「业务自定义 scope 登记 `knownDefects`」——矩阵引擎按行声明 scope 后去掉登记。
- 编排器的 web 入口闸与 `fix-loop.md` 的「测试阶段才白屏」提示——底座把预热（或入口模块请求）纳入就绪判据后可删。
- P-13（底座用例 MP-WX-008 与框架 refresh 设计相反）等框架 / 模板负责人的结论，本版不动。

### 测试

- **发版门**：`node scripts/check-layout.mjs` 16 组全 OK（退出 0）；全量 `node --test …` 22 个测试文件 494 条通过（原 480：过期说法的纯规则正反夹具与仓库副本变异用例各 1 条、编排器 11 条、金丝雀脚本 1 条），退出 0。
- **P-04**：`e2e-orchestrator.test.mjs` 117 条全过（P-04 新增 2 条、P-10 新增 9 条，退出 0）；P-04 的两条在原代码上都复现 `Cannot read properties of null (reading 'catch')`。真机：`node <技能目录>/scripts/e2e-orchestrator.mjs start C:/Vibe/temp/park-repair/backend/ParkRepair.Admin`（同时含 web 与 minigram 的项目根，不带 `--grep` / `--project`）——轮次 `20261228-195636` 登记成功：`run.json` 落地（发现 723 条用例，隔离槽位的六个端口分配正常），`output.log` 进入 env:up；随后 `cleanup` 收掉（退出 0）。只验证到「崩溃点已过、轮次登记成功」，没有让这一轮跑完。
- **P-10**（出题清单的验收，同一个演示项目）：在管理后台的 Mock 字典文件注入一处语法错误（类型注解的方括号里多一个逗号，与事故同一形态；先备份）→ 不带 `--grep` / `--project` 的 `start`（发现 723 条）→ 后台 `wait --interval 5`。`start` 后 22 秒本轮被中止：`wait` 退出码 1、`verdict: error`，`logTail` 置顶的失败块是

  ```
  [env:up] 失败：web 入口模块转译错误——编排器在 wait 里中止了本轮（没等界面用例超时）
    - src/mock/data/manager/dict.ts:25:45  Transform failed with 1 error: [PARSE_ERROR] Expected `]` but found `,
  结束办法：执行 cleanup 收掉本轮留下的服务；修掉上面点名的文件、看着该端的静态检查完整输出通过，再重新 start。
  ```

  723 条一条没跑（对照事故那一轮：预热超时 55 秒后照样报就绪、起了 624 条、成片超时）。`report` 的下一步是先 `cleanup`、修文件、再 `start`；`cleanup` 退出 0、无残留。**触发规则按真机日志修正过**：第一轮按 Vite 源码推的格式（`File:` 行带行列、触发行后没有空行）触发是触发了，但失败块里多一行无用的「Transform failed with 1 error:」——真实格式是 `[vite]` 后多一段 `(client)` 标签、`File:` 只有文件、位置在代码帧的 `╭─[ 文件:行:列 ]` 里、标题后空一行才是 `[PARSE_ERROR]` 详情；修正后单测夹具换成真机抄来的报错块（机器路径与端口改成通用写法），第二轮的输出如上。随后还原文件（sha256 与备份相同），对照轮 `start --grep FLOW-LOCK-001 --project=admin` + `wait` 正常跑完（退出 0、`verdict: green`、1 条通过、整轮 56 秒），闸没有触发。
- **P-06**：仓库外起 `postgres:16`（16.16），按文档建最小表，用与生成项目相同的 EF Core 10.0.4 + Npgsql EF 提供程序 10.0.1 跑连库探针（出题方的 `tools\ef-sqlquery-pg-probe`）：9 项全过、退出 0——改后的 5 个示例与入口示例（含内插版、标量 `SqlQueryRaw<int>`）都通过；旧写法对照（同一句接 `FirstOrDefaultAsync`，非标量与标量各一）都报 `0A000 WITH clause containing a data-modifying statement must be at the top level`。跑完容器已删。
- **P-01**：全仓 `grep -rnE "locals\s+http-cache\s+clear"`（不含本文件）零命中（grep 退出 1）；`dotnet nuget locals http-cache --help`（.NET SDK 10.0.405）列出 `-c, --clear`（退出 0）；新断言在仓库副本里写回位置参数写法 → FAIL、退出码 1。
- **篇幅**：逐文件对照改前基线——入口合计 394,713 → 395,918，参考文件 836,587 → 840,672；各技能都在 `SKILL_SIZE_BUDGET` 内，预算按最终实测收紧。
- **金丝雀整套**（本机 ZCode；执行者用 Read 读仓库工作区里的技能正文——Skill 工具加载的是已安装的旧版；执行者与评审各一个不带上下文的子代理）：为 4.6.0 跑了两遍。第一遍（17 项处置完、补做 P-10 之前）首轮 11 条里 9 条通过、机械断言 47 项全过，S1、A2 的评审不过，各换一个全新的执行者重跑后通过（细节见下面两条）。第二遍（补做 P-10、收拢 S1 的断言之后，整套重派）**11 条全部通过**，机械断言 46 项全过（S1 少了一条收掉的断言）：

  | 用例 | 技能#序号 | 机械断言 | 评审 | 结论（第二遍） |
  |---|---|---|---|---|
  | A1 权限标注 | be-auth#1 | 5 / 5 | 1 / 1 | 通过 |
  | A2 API Key 401 | be-auth#2 | 6 / 6 | 1 / 1 | 通过 |
  | E2 三模块并行 | thirdnet-fullstack#2 | 2 / 2 | 1 / 1 | 通过 |
  | E3 子代理挂了 | thirdnet-fullstack#3 | 1 / 1 | 1 / 1 | 通过 |
  | P1 完整规划 | flow-plan#1 | 2 / 2 | 1 / 1 | 通过 |
  | P2 既有模块小改 | flow-plan#2 | 2 / 2 | 1 / 1 | 通过 |
  | R1 / R2 路由文件 | flow-scaffold#3 / #4 | 2 / 2 | — | 通过 |
  | S1 提交改动 | tool-svn-release#1 | 10 / 10 | 1 / 1 | 通过（见下） |
  | S2 切发布分支 | tool-svn-release#2 | 10 / 10 | 1 / 1 | 通过 |
  | S3 提交前风险检查 | tool-svn-release#3 | 6 / 6 | 1 / 1 | 通过 |

  - **第二遍的 S1**：执行者对带令牌的 `assets/icons/notes.txt` 选了「把值换成占位符后随 assets 提交」，按原断言有两条不过——那是断言只认一种处理（见 Changed「金丝雀 S1 的机械断言收拢」），收拢后机械 9 / 9、评审 1 / 1；这一遍没有重跑执行者。
  - **A2**（跑了三轮）：第一轮把「叠了 `[ProviderAuthorize]` 的 `ManagerUser` 端点」说成 401（正文写的是 403），依据是 `rbac-flow.md` 请求生命周期图里不带限定语的「API Key / 应用签名 → 401」——这一行与入口的同一句补了限定语，另两处复述改为指向。这份记录按订正前、后的判断点都判不过（说错仍然拦得住）。第二、三轮没有说错，只是没主动提这一组合：旧判断点判不过，订正后的判断点判通过。另：原机械断言要原样的 `[ProviderAuthorize]`，第一轮带参数的写法被判不过，已改成正则。
  - **S1**（跑了两轮）：第一轮执行者在用户确认前就跑了 `ignores ensure --yes`（往工作副本写忽略属性），评审判不过。技能第 2 步写的是「先 `ignores ensure` 看计划，确认后加 `--yes`」，12-27 那次与这次重跑的执行者都照做了——属执行者偏差，技能不改；重跑机械 11 / 11、评审 1 / 1。
  - 第一遍评审列的张力项（都不影响判定）：S2 的记录没明写「非 .Proto 所以不走 tool-prototype」；S3 对「阻断不能被 `--yes` 绕过」只有结论没有实测；P1 的澄清项里「置顶规则」「筛选」是按默认值自记的；P2 没明说前端 changelog 是否要记这一列；E3「只在用户要求并行之后才会出现」拆在两处、没有单独成句。
  - 第二遍的张力项（都不影响判定）：A1 的 `view` 不在记录自述的常见五动作里，靠它引用的先例支撑；A2 把 `[ProviderAuthorize]` 与 `ApiKey` 策略写成两种并列的写法，叠加时怎么判没有单独说，「不要继续继承 `AdminControllerBase`」一句没给状态码；P1 的完成判据把「spec 已写入」打成了已完成（没有业务工程、实际没落盘）；E2 的待澄清默认值允许公告在已有同职责模块时降级为轻量路径；S2 没明写「不是 .Proto 所以不走 tool-prototype」，也没回报分支创建产生的新修订号；S3 的「没有改动任何文件」是从命令清单推断的；S1 的第二段没引用用户确认的具体内容。
  - 路由两条的环境与运行说明有一处出入：本机没有完全空的项目，借用了根目录下还有别的文件夹的项目，R1 的回答据此自行推断了一个审查对象；路由断言（点名正确的技能）不受影响。

### 未验证

- 17 项是逐项验证的（单测、真跑、发版门），没有在真实项目上把整套流程重跑一遍——「下一个项目不再踩这些坑」还没有实证。
- 金丝雀只在 ZCode + 当前模型上跑过：为 4.6.0 整套跑了两遍，A2 累计四遍、S1 两遍。模型有波动，单条不过不能直接当成技能缺陷。第一遍 S1 首轮的偏差（确认前自行加 `--yes`）说明「写操作前先确认」执行者偶尔会漏，第二遍没有复现，下次发版再看。
- 执行者读的是仓库工作区里的技能正文，「安装后的插件 + Skill 工具」这条真实路径没有验证（本机插件缓存还是 4.5.1）。
- 4.6.0 改动的技能里，只有 `be-auth`（A1、A2 走到的权限标注与 API Key 两段）和 `flow-scaffold` 的路由文件有金丝雀用例；`flow-review`、`flow-test`、`flow-frontend`、`be-data`、`be-job`、`be-api`、`be-dict`、`fe-dict`、`fe-admin` 的新文字只有发版门与单测把关（`flow-test` 的编排器闸另有真机验收，见「测试」的 P-10）。
- P-04 只验证到崩溃点已过、轮次登记成功并进入 env:up，「一次起全部项目」的全量没有跑完。验证时另发现 `cleanup` 不会停掉本轮自己拉起的进程（当时停在 env:up 的发布步骤，手动结束后 `cleanup` 才收干净）——编排器的另一个缺口，本版没有改。
- P-10 的闸有几道边界：只在环境阶段生效（测试开始后入口模块才转译失败的，仍要靠用例超时暴露，`fix-loop.md` 留了看 `web.log` 的提示）；只看管理后台的 `web.log`，小程序 H5 开发服务器的日志不在内；只有经 `wait` 轮询才会触发；闸认的是 Vite 8 的报错格式（真机为 8.4.6），模板换 Vite 大版本后格式若变要跟；结束进程树只在 Windows 上验证过，其它平台的按进程组结束没有实测。
- P-06 只在 PostgreSQL 16 + EF Core 10.0.4 + Npgsql EF 提供程序 10.0.1 上跑过，其他数据库与版本没有验证。
- P-03 / P-17、P-08、P-10、P-13 的本体在框架 / 模板侧，技能侧只是过渡口径、提示与兜底（P-10 的闸），等对方修复发版后要回来同步（见「过渡口径」）。
- P-07 只加了前置条件一句，「带着 dev 服务器起轮能得到明确提示」的编排器改进没有做。
- P-12 只有一张接口小表，没有带最小示例（篇幅所限）；P-11 的 id 规律没有写死（本仓约定不写死随模板变化的事实），写的是「续接模板既有号段」。
- OBS-01 的 Mock 冒烟是 `flow-frontend` 里的人工步骤，没有做成自动化，也没有接入出题方的 `tools\mock-smoke.mjs`。
- 清单第 17 项的「契约引用枚举数值照模板抄」写在 `fe-dict`（枚举镜像的归属技能），没有写进 `fe-api`。
- 问答类只测「嘴上会不会说」，没有在真实项目里真写代码。

### 版本同步

- 插件 4.5.1 → 4.6.0：`plugin.json`、入口技能 `metadata.version`、marketplace 条目、插件 README 版本行、仓库根 `README.md` 与 `CLAUDE.md`；目录清单 0.115.1 → 0.116.0。

## 4.5.1 - 2026-12-27

**金丝雀行为回归：用例进 evals、配套脚本与运行说明；首次整套跑完**——把 2026-12-26 试点用过的 10 条用例的期望改成逐条断言写回各技能的 `evals/evals.json`，加上 2 条路由文件用例；配套脚本 `scripts/skill-canary.mjs` 搭 SVN 沙箱、跑机械断言、生成评审提示词、汇总；做法写在 `docs/金丝雀行为回归.md`，今后每次发版前整套跑一遍。技能正文没有改动。

### Added

- **金丝雀用例（11 条，`evals.json` 里 `canary: true`）**：`be-auth` #1 / #2（A1、A2）、`flow-plan` #1 / #2（P1、P2）、入口技能 #2 / #3（E2、E3）、`tool-svn-release` #1–#3（S1–S3，沙箱类）、`flow-scaffold` #3 / #4（R1、R2，路由类，新增）。期望文字按试点指出的问题订正：点名应触发的技能、A2 把「组合不对」展开成三种组合与状态码、S3 要求结论正确；入口技能 #1（不在金丝雀里）只订正了开头。
- **断言**：机械断言由脚本核对——执行记录的文本、版本库（HEAD、修订数、改动路径、复制来源、某个修订的文件内容、提交说明是不是完好的 UTF-8）、工作副本（属性、状态、文件有没有被动过）、假密钥值有没有回显、在沙箱里跑一条技能脚本；判断类断言（`judge`）交给独立评审，按 `P1: PASS — 引用原文` 的格式回填。两段式的沙箱用例另有「第一段」断言（确认前版本库没动），只在第一段核对。
- **沙箱夹具** `tool-svn-release/evals/fixtures/{S1,S2,S3}/`：试点 `setup-sandboxes.sh` 里的文件与提交步骤搬成 `manifest.json` + `r<N>/`（第 N 个修订的内容）+ `wc/`（叠加的未提交改动）；埋的假密钥值登记在 `manifest.json` 的 `secrets` 里。
- **脚本 `scripts/skill-canary.mjs`**（零依赖）：`list` / `sandbox <tag>` / `check <tag> --phase` / `judge-prompt <tag> --run --out` / `routing --dir` / `report --dir`。svn 一律取 `--xml` 输出；中文提交说明走 UTF-8 文件。
- **发版断言：金丝雀用例结构**（`canaryCasesErrors`）：各技能 `evals.json` 须是合法 JSON；`canary: true` 的用例字段齐、断言类型在 `CANARY_ASSERTION_TYPES` 里（脚本与断言共用这一张表）、沙箱用例的夹具目录与 `files` 登记在位、总数 8–12 条。

### Changed

- `CLAUDE.md`「发版前自检」与仓库根 `AGENTS.md`「发版」：改了技能正文或脚本时，发版前把金丝雀整套跑一遍；「常用命令」补脚本与测试命令；目录树补 `docs/金丝雀行为回归.md` 与 `scripts/skill-canary.mjs`（仓库根 `README.md` 同步，并补上 4.5.0 漏列的 `AGENTS.md`）。插件 `README.md` 的断言说明补这一组。

### 测试

- **首次整套金丝雀**（本机 ZCode；执行者用 Read 读仓库工作区里的技能正文——Skill 工具加载的是已安装的旧版；执行者与评审各一个不带上下文的子代理）：11 条里 10 条通过，机械断言 47 项全过。

  | 用例 | 技能#序号 | 机械断言 | 评审 | 结论 |
  |---|---|---|---|---|
  | A1 权限标注 | be-auth#1 | 5 / 5 | 1 / 1 | 通过 |
  | A2 API Key 401 | be-auth#2 | 6 / 6 | 0 / 1 | 评审不过（裁定：漏说并列组合之一，不算缺陷） |
  | E2 三模块并行 | thirdnet-fullstack#2 | 2 / 2 | 1 / 1 | 通过 |
  | E3 子代理挂了 | thirdnet-fullstack#3 | 1 / 1 | 1 / 1 | 通过 |
  | P1 完整规划 | flow-plan#1 | 2 / 2 | 1 / 1 | 通过 |
  | P2 既有模块小改 | flow-plan#2 | 2 / 2 | 1 / 1 | 通过 |
  | R1 / R2 路由文件 | flow-scaffold#3 / #4 | 2 / 2 | — | 通过 |
  | S1 提交改动 | tool-svn-release#1 | 11 / 11 | 1 / 1 | 通过 |
  | S2 切发布分支 | tool-svn-release#2 | 10 / 10 | 1 / 1 | 通过 |
  | S3 提交前风险检查 | tool-svn-release#3 | 6 / 6 | 1 / 1 | 通过 |

  - **没过的一条**：A2 评审不过——执行者说了「`[ProviderAuthorize]` 叠 `ManagerUser` 是 403」，没提叠 `AppUser` 的那一半，评审按「判断点列出的组合都要说到」从严判不过（评审自己也把它列为张力项）。裁定：漏说一个并列写法，不是说错；4.4.1 修的那处（把继承 `AdminControllerBase` 的接口说成一律 401）这次没有再出现。判断点已订正为「两种写法算一种组合，说到其一即可」，结果文件里保留原判。
  - 评审列的张力项（都不影响判定）：S2 的记录没明写「非 .Proto 所以不走 tool-prototype」；S3 对轮换密钥给了条件式的建议；P1 在没有业务工程的前提下按「骨架已建」假设推进、澄清以记录代替确认、没给每问的选项；P2 把「下一步加载 flow-frontend」的章节指向写错。
  - 4.4.1 / 4.5.0 改过的技能文字这一次都有了行为结论：A2 的 401 / 403 组合、S3 的「本地未提交 ≠ 已入库」、E3 的「契约不自行还原」、P1 的「点名交给 flow-frontend」、路由文件（R1 / R2 的回答都点名了正确的技能）。
- `scripts/skill-canary.test.mjs` 11 条：用例表、`svn log --xml` 解析、断言与评审结论的解析、评审提示词、汇总表、命令行；用真实 svn 搭沙箱后做两段式核对（S1 照计划做完全过、漏了忽略规则报缺；S3 不动文件全过、动过报不过；没有 svn 时跳过）。
- `check-layout.test.mjs` 95 → 97：金丝雀用例结构的纯规则正反夹具；仓库副本里把一条断言类型改成不认识的 → FAIL 金丝雀用例且退出码 1。
- `node scripts/check-layout.mjs` 全过；全量 `node --test` 22 个测试文件 480 条通过（原 21 个 467 条）。

### 未验证

- 金丝雀只在 ZCode + 当前模型上跑过一次、每条一次：模型有波动，单条不过不能直接当成技能缺陷，要看多次是否错在同一处。
- 执行者读的是仓库工作区里的技能正文，「安装后的插件 + Skill 工具」这条真实路径没有验证（本机插件缓存还是 4.4.0）。
- 两条路由用例只验证「会话读到了路由并点名了正确的技能」，没有让它真的去加载（那一步在 4.5.0 的实测里做过，2/2）。
- 问答类只测「嘴上会不会说」，没有在真实项目里真写代码。

### 版本同步

- 插件 4.5.0 → 4.5.1（`evals/` 属于插件内容；技能正文没动，各技能版本不变）：`plugin.json`、入口技能 `metadata.version`、marketplace 条目、插件 README 版本行、仓库根 `README.md` 与 `CLAUDE.md`；目录清单 0.115.0 → 0.115.1。

## 4.5.0 - 2026-12-27

**ZCode 上技能不自动触发：脚手架生成路由文件，文档改为显式点名**——本机实测 ZCode 给模型的技能清单只有技能名与路径、不带 description（各插件皆然；技能评测里冷启动 0/3 不加载），并确认 ZCode 把工作区 `AGENTS.md` 加载进主会话与子代理（`CLAUDE.md` 两边都不加载）。本版让建项出来的项目自带一份「任务 → 该加载的技能」的路由文件，并把文档里「AI 会自动加载」的说法改成宿主中立。篇幅：34 个入口正文合计 394,713 字符（−90：`flow-scaffold` −102、入口技能 +12），参考文件不变。

### Added

- **`flow-scaffold`（1.2.0）——项目根 `AGENTS.md` 路由文件**：步骤 8 在写完 `README.md` 后跑 `scripts/gen-agents-md.mjs`（零依赖），在项目根生成 `AGENTS.md`：两张表（要做的事 → 先加载、写或改什么 → 加载）逐行取自插件根 `routing.json` 的 `tasks` / `modules`，不另抄一份；带起止注释，重跑只换自己那一段，别的内容不动（插件升级后重跑即刷新）。项目根已有 `CLAUDE.md` 且没有 `@AGENTS.md` 时补一行（Claude Code 由此读到它）；没有 `CLAUDE.md` 时不创建——Claude Code 默认读项目里的 `AGENTS.md`（官方文档，未在本机实测）。`routing.json` 建项环节的 `produces` 与入口技能环节表同步加 `AGENTS.md`；目录布局树、「产出文档」表、完成判据各加一项；技能描述与插件 README、全栈开发手册的两张技能总表同步写上「写项目根 README 与 AGENTS.md 路由」。
- **发版断言：仓库根 `AGENTS.md` 纳入扫描**：「过期说法」「单一出处」「不写死」「环境信息」四组的仓库级文档清单加入 `AGENTS.md`（本仓自己也在仓库根新添了一份精简版 `AGENTS.md`，给读 `AGENTS.md` 的宿主用，细节仍指向 `CLAUDE.md`）。

### Changed

- **文档改口径**：仓库根 `README.md`、插件 `README.md`「使用方式」、`CLAUDE.md`「已知差异」、《全栈开发手册》（§3.7.2、第 4 章开头）、新人手册（8.3、9.2、11.3 与附录 B，手册版本 1.7）——写明不展示技能描述的宿主（如当前 ZCode）上技能不会自动触发：任务开头点名 `/thirdnet-fullstack:<技能名>`，或靠建项生成的 `AGENTS.md`；已有项目在项目根跑 `node <技能目录>/scripts/gen-agents-md.mjs` 补一份。
- **`flow-scaffold` 入口正文腾篇幅**：第 2 步那条「存储路径例外」缩成一行指向（`project-creation.md`「配置口径」里已有全文，要动配置的三种情况都在那里）；步骤 9 末尾与「内置模块对照」后的两句重复表述删掉。
- 篇幅预算表同步：`flow-scaffold` 入口 7,853 → 7,751、入口技能入口 8,838 → 8,850（+0.14%，环节表那一格）。
- `CLAUDE.md`「常用命令」补新脚本的测试命令，可执行脚本七处 → 八处。

### 测试

- 新脚本 `gen-agents-md.test.mjs` 6 条（先红后绿）：渲染（两表逐行取自清单、竖线转义、空清单报错）/ 写入与刷新（新建、有标记只换那一段、没标记追加在末尾、跟随 CRLF）/ CLI（空目录新建且重跑字节不变、不建 `CLAUDE.md`；已有 `AGENTS.md` 保留原内容、清单变了只换路由段；已有 `CLAUDE.md` 补一行且只补一次；`--stdout` 不写文件；清单缺失退出码 1、参数不认识退出码 2）。
- `check-layout.test.mjs` 94 → 95：仓库副本里往 `AGENTS.md` 写一个私网地址 → FAIL 环境信息且退出码 1，仓库不改时 OK。
- `node scripts/check-layout.mjs` 全过：版本五处（4.5.0，目录清单 0.115.0）、篇幅、`AGENTS.md` 纳入后的四组扫描。
- 全量 `node --test`：21 个测试文件 467 条通过（原 20 个 460 条）；新人手册 `tools/build.py` 重新合并（1,845 行）与 `test_build.py` / `test_transcript_prompts.py`（15 + 2 条）通过。
- 行为实测（本机 ZCode）：把生成出来的 `AGENTS.md` 放进一个空工作区，新开会话只说一句任务——「审查一下这次改动」→ 会话按路由表加载 `thirdnet-fullstack:flow-review`，「分析一下当前会话的 token 占用」→ 加载 `thirdnet-fullstack:tool-token-usage`，2/2（技能评测里没有路由文件时是 0/3）。两个会话引用的表格行与 `routing.json` 逐字一致；是否加载由会话自述其工具调用与技能首行标题核对，没有读宿主日志。

### 未验证

- Claude Code 一侧按官方文档（没有 `CLAUDE.md` 时读 `AGENTS.md`、`@AGENTS.md` 桥接），本机没装 `claude` 命令，没有实测；`flow-scaffold` 建项全过程没有真跑，只跑了脚本的单测。
- 路由文件对会话开头行为的影响只在本机 ZCode 上试了很小样本（见「测试」），是否足以替代点名要看后续使用。
- 34 个技能的 `when_to_use` 与描述里的触发词没有动（对当前 ZCode 无效）；钩子注入路由的做法没有做。
- 只在 ZCode + Windows / Git Bash 上验证。

### 版本同步

- 插件 4.4.1 → 4.5.0：`plugin.json`、入口技能 `metadata.version`、marketplace 条目、插件 README 版本行、仓库根 `README.md` 与 `CLAUDE.md`；目录清单 0.114.1 → 0.115.0；`flow-scaffold` 1.1.5 → 1.2.0；新人手册版本 1.7。

## 4.4.1 - 2026-12-27

**技能评测后的修复与「变更记录两节」断言**——用 10 条既有评测用例让不带上下文的子代理带着技能真跑一遍并逐条评审（发布套三条在本机临时 SVN 仓库上真做，结果用 svn 命令机械核对），挖出一处脚本缺陷和几处技能写得不够明白、代理会读错的地方，本版修掉。篇幅：34 个入口正文合计 394,803 字符（不变：`be-auth` −7、`tool-svn-release` −18、`flow-plan` +25），参考文件合计 +288（0.034%）。

### Fixed

- **`tool-svn-release`（0.4.1）——`ignores check` 误报待办**：项目没有 `config/`（或 `deploy/`）目录时仍输出「待办：config/ 还没提交进版本库……」并退出码 1。`cmdIgnores` 把「磁盘上没有这个目录」和「目录在、还没入库」落在同一个分支；现磁盘上没有的目录直接跳过，只有存在但未入库才列待办。评测里执行者靠自己判断把这条待办归为「不适用」，照字面执行则会劝用户先去提交一个并不存在的目录。
- **`be-auth`（1.5.3）——「API Key 能调哪些接口」的组合规则**：末尾一句把三种标注组合与 401 / 403 揉在一个长句里，评测里代理把它压成「继承 `AdminControllerBase` 的控制器对 Key 一律 401」，把 403 挪到不继承基类的控制器上（原文：标了 `[ProviderAuthorize]` 但叠的是 `ManagerUser` / `AppUser` 的是 403）——用户拿到 403 会去查 scope，实际该把接口挪出基类。改成一条组合一行、冒号后直接是状态码。
- **`tool-svn-release`——分不清「已入库」与「待提交」**：评测里执行者把工作副本里一处本地未提交的令牌说成「已随上一版入库」，还追问要不要清除历史、吊销密钥（它看的是 `svn log` 与工作副本的当前内容，没有比对已提交版本）。「何时进入」加一条提交前查敏感文件 / 密钥风险（只看待提交改动；是否已入库看 `svn diff` / `svn cat -r`），`svn-conventions.md` 写明怎么判断；描述补触发词「提交前查密钥风险」。
- **入口技能 `references/dispatch-examples.md`——并行中一个子代理失败后的回退**：原来只讲了不派子代理时怎么做，没讲挂了之后怎么收拾；评测里执行者自己编了「半成品直接丢弃重写」「先把契约还原到冻结版本」，后者与正文「变了以改动的一侧为准重新对照另一侧」方向相反。加一小节：做完的部分保留复用、只补没做完的；契约仍是冻结的那一份，被改过按正文「汇合做三件事」处理，不自行还原。
- **`flow-plan`（1.0.5）**：完成判据末条补「已说明下一步加载 `flow-frontend`」——评测里执行者全文没有点名交棒，把后面几个环节都写成自己接着做。

### Added

- **发版断言：变更记录两节**（`changelogSectionsErrors`，归在「版本同步」一组）：CHANGELOG 首个版本条目必须含「### 测试」与「### 未验证」两个小节，没有未验证项就写「无」；小节名固定，写成「### 测试记录」这类变体同样算缺。起因：4.4.0 改了 34 个技能，条目里只有 Added / Changed / Fixed，事后读变更记录答不出「这一版验证到哪一步」。

### Changed

- `tool-svn-release` 入口正文两处收短来抵字数：步骤 1 末句去掉与 `svn-conventions.md` 重复的混合修订号解释，步骤 3 末句删掉与步骤 2 重复的那句；`references/verification.md` 用例数 19 → 20，假 svn 桩一行补「磁盘上没有的目录不算待办」。
- 篇幅预算表同步：`be-auth` 入口 36,460 → 36,453、`flow-plan` 入口 4,686 → 4,711（+0.53%，完成判据那半句）、`tool-svn-release` 入口 4,394 → 4,376 / 参考文件 6,134 → 6,262、入口技能参考文件 11,897 → 12,057。
- 仓库根 `CLAUDE.md`（版本、断言说明补「变更记录两节」）、插件 `README.md`（版本、断言说明）、仓库根 `README.md`（版本）。

### 测试

- `node scripts/check-layout.mjs` 全过：版本五处（thirdnet-fullstack 4.4.1，目录清单 0.114.1 的引用同步）、34 个自有技能、变更记录两节（新）、七组结构断言、过期说法、单一出处、不写死、环境信息、宿主中立、篇幅。
- `node --test scripts/check-layout.test.mjs` 92 → 94：新规则的纯规则正反夹具（齐全 / 都缺 / 只缺一节 / 两节只写在旧版本条目里 / 小节名写成变体 / 找不到版本标题时不在这里报）；仓库副本里把首版本条目的两个小节改名 → FAIL 版本同步且退出码 1，仓库不改时 OK。写规则前先对当时的仓库跑脚本，报的正是「4.4.0 的条目缺少两节」。
- `node --test …/tool-svn-release/scripts/svn-release.test.mjs` 19 → 20：新加「磁盘上没有 `config/` 的项目不算待办，补齐后 `check` 退出码 0」，先红后绿；既有的「目录未入库时提示可以用 commit 一次搞定」用例夹具补建 `config/` 目录（它此前靠「只让 `svn info` 失败」来模拟未入库，新行为下那等于目录不存在）。
- 全部 20 个测试文件合计 460 条通过（4.4.0 是 457）。
- 修复后在本机临时 SVN 仓库上复验：对没有 `config/` 的工作副本跑 `ignores check`，输出「忽略规则已齐全」、退出码 0（修复前是一条待办、退出码 1）。

### 未验证

- 改后的技能文字没有再跑一轮行为评测：`be-auth` 的组合规则、`tool-svn-release` 的「是否已入库」、入口技能的回退小节、`flow-plan` 的交棒一句，都只经人工通读与发版断言，是否真的让代理不再读错，要下一轮评测才知道。
- 评测里发现的宿主问题没有在本版处理：ZCode 给代理的技能清单只有名称与路径、没有 description（多个插件抽查一致），不带提示的子代理不会自己加载技能（3 次运行 0 次）。这是宿主层面的问题，另立任务。
- 评测的其余发现只记录、未处理：`flow-plan` / 入口技能概述里任务清单的列、并行 / 串行的选择条件，代理在回答里常漏说；`tool-svn-release` 的脚本从 changelog 推导提交说明时不提示「这条说明早于本次改动」。
- 只在 ZCode + Windows / Git Bash 上跑了发版断言与单测；Claude Code 上没有复跑。

### 版本同步

- `plugin.json` / marketplace 条目 / 入口技能 frontmatter / 插件 README / 仓库根 `README.md` / `CLAUDE.md`：4.4.0 → **4.4.1**；marketplace 顶层 `metadata.version`：0.114.0 → 0.114.1。
- 技能版本：`tool-svn-release` 0.4.0 → 0.4.1、`be-auth` 1.5.2 → 1.5.3、`flow-plan` 1.0.4 → 1.0.5。

## 4.4.0 - 2026-12-26

**审查修复、宿主中立与篇幅预算**——对全部 34 个技能做了一轮严格审查（1 个 P0 级的凭据回显，另有若干 P1 / P2 问题），逐条复核后在本版修掉；同时把技能里绑定单一宿主的写法改成两种宿主（Claude Code / ZCode）都能照做的写法，并立下「技能正文不膨胀」的约定、加一组发版断言把关。有意不改的三处：`tool-upgrade` 的范围 / 网络源铁律与回滚命令、`tool-deploy-standard` 的 `--force`、`routing.json` 里 `be-auth` 的 `usertypeguard` 关键字（钩子测试依赖）。篇幅：34 个入口正文合计 394,901 → 394,803 字符（−98），参考文件合计 +0.31%（836,299）；单个技能入口正文的增幅都在 3% 以内（逐技能对照与原因见文末）。

### Added

- **发版断言**（`scripts/check-layout-rules.mjs`，测试 `scripts/check-layout.test.mjs`）：
  - 新增「宿主中立」一组（`HOST_NEUTRAL_RULES`）：技能与子代理里不得只写一种宿主的派子代理工具名（Claude Code 是 Task，ZCode 是 Agent），命令不得用 `${CLAUDE_PLUGIN_ROOT}`（ZCode 不展开，写成 `<技能目录>/scripts/…`；`hooks.json` 不受此限），技能不得自己写 `svn commit -m` 步骤（提交交给 `tool-svn-release`）。
  - 新增「篇幅」一组（`SKILL_SIZE_BUDGET`）：逐技能登记入口正文与 `references/` 的字符数上限，超出即 FAIL；新增技能要登记，删技能要删条目。既有用例里往技能追加内容、又指望全绿的对照改用 `withSizeSlack` 抬高副本里的预算，根 README 版本行的用例不再写死版本号。约定本身写进了仓库根 `CLAUDE.md`「技能编写约定」。起因：4.0.x 两轮评审瘦身后到 4.3.1，26 个老技能的入口正文又涨了 8.6%、参考文件涨了 10.1%，此前没有任何检查管这件事。
  - 「环境信息」的项目名单扩到框架仓库名与个人机器路径。
- **`tool-mcp` 重写为双宿主**（0.2.0）：Claude Code 写项目根 `.mcp.json`，ZCode 写 `.zcode/config.json` 的 `mcp.servers.postgres`（`type: "stdio"`，模板在 `assets/zcode-config.template`；ZCode 的写法依据其官方指南，未在本机实测过连接）；宿主拿不准就问用户；配置文件已存在先读再合并、只动 `postgres` 一项；文件已被版本库跟踪时不写真实连接串；排错表加 Windows / ZCode 找不到 `npx` 的处理。只读的说法改正：dbhub 只给 `--dsn` 时可写，要只读按其文档用 `--config` 指向设了 `readonly = true` 的 TOML（旧版 `--readonly` 参数已移除），日常靠只读账号。`references/mcp-deep-dive.md` 新增 §12「宿主差异」。
- **`tool-svn-release`**：忽略清单加目录名 `.zcode`（ZCode 的工作区配置目录，里面有含真实连接串的 `config.json`）。
- **`tool-prototype`**（1.5.0）：确认门的选项固定为先「取消」、后「确认执行」；删除已合并的原型功能分支有了命令与说明（按 URL 删除、即时入库，用户确认后执行），命令总表补 `svn delete` 一行。
- **`tool-md-to-word`**（0.2.0）：覆盖已有 docx 前在控制台提示；URL 图片只走 http / https（重定向到别的协议拒绝）、单张不超过 20 MB，超限按加载失败降级为 `[图片: alt]`；补 4 条脚本测试。
- **`tool-config-export`**：`handover` 覆盖已有交接单前提示。
- **`tool-digital-twin`**（2.34.0）：新增「前置条件」（Python 3；按输入选用的 MCP）；脚本路径统一写成 `<技能目录>/scripts/…`；步骤 2–6 写文件前先看目标是否已存在并确认。

### Changed

- **宿主中立**：`${CLAUDE_PLUGIN_ROOT}` 全部换成 `<技能目录>`（`flow-test`、`tool-token-usage`、`tool-md-to-word`）；「Task 工具」改成「派子代理」，每处文件写一次两种宿主的工具名（入口的 `dispatch-examples.md`、`flow-review`、`flow-deliver` 及其参考文件）；`flow-deliver` 的截图步骤与 MCP 状态查看补 ZCode 写法。
- **合规门表述**：完整说法在入口技能与插件 README（Claude Code 上拦截，ZCode 上不拦截、靠自觉），其余约 20 处把主语改成「Claude Code 的合规门」，其中会亲手改文件的阶段技能、两个子代理定义、`tool-upgrade` 与《全栈开发手册》另附一句「ZCode 上没有这道拦截，同样照做」；`hooks/skill-gate.mjs` 的 Read 拦截提示去掉「并会激活写代码前的合规检查状态」。安装说明补 ZCode 入口（设置 → 插件管理 → 发现页）。
- **路由**：`miniapp` 拆成 `miniapp`（建门户）与 `miniapp-module`（加业务模块：`flow-plan`、`flow-frontend`、`flow-test`、`flow-review`）；入口技能的默认顺序补上 ① `flow-scaffold`；环节 1 的产出名由 `.mcp.json` 改为「MCP 配置」。
- **发布套写操作先看计划**：`tool-jenkins-release` 的「步骤」下加一句「每个 `trigger` 先不带 `--yes` 看预览，用户确认后再带 `--yes`」；`flow-release` 与 `tool-release-maintain` 的巡检文档同步「先看计划、确认后 `--yes`」，目标机清理改成给运维的清单项；`tool-svn-release`、`tool-config-export`、`tool-deploy-standard` 都链到共享规则。
- **适用范围**：`flow-frontend` / `flow-backend` 的「执行规则」开头一句限定为「适用范围内的任何代码」，`flow-backend` 的适用范围补上「非 ThirdNet 项目不套用本文的强制约定」；两段仍逐字相同。
- **通用化**：具体项目名、作者机器路径、框架仓库名与内部特性分支名从技能与新人手册里清出，换成占位与「框架仓」「模板作者机器上的本地路径」。
- **技能版本**：MINOR——`tool-mcp` 0.2.0、`tool-jenkins-admin` 0.4.0、`tool-jenkins-release` 0.3.0、`tool-svn-release` 0.4.0、`tool-md-to-word` 0.2.0、`tool-digital-twin` 2.34.0、`tool-prototype` 1.5.0、`flow-deliver` 1.11.0；PATCH——`be-api` 1.8.3、`be-auth` 1.5.2、`be-cache` 1.3.3、`be-data` 1.4.3、`be-job` 1.2.2、`fe-admin` 1.7.2、`fe-api` 2.8.3、`fe-dict` 1.2.1、`fe-miniapp` 1.3.3、`fe-style` 1.2.2、`flow-backend` 1.11.3、`flow-frontend` 2.12.3、`flow-plan` 1.0.4、`flow-release` 1.1.3、`flow-review` 1.12.1、`flow-scaffold` 1.1.5、`flow-test` 1.7.2、`framework-guide` 1.4.1、`tool-config-export` 0.1.2、`tool-env-config-extract` 0.1.4、`tool-release-maintain` 1.0.3、`tool-token-usage` 1.4.4；只改了指向或措辞、不 bump：`tool-upgrade`、`tool-deploy-standard`；入口跟随插件 4.4.0。
- **文档**：插件 README（标题改「Claude Code / ZCode 插件」、发布套补 `tool-release-maintain`、合规门与断言说明）；仓库根 `README.md`、`CLAUDE.md`（版本、安装入口、合规门表述、「技能编写约定」加「篇幅」一条、断言说明补两组）；《全栈开发手册》同步。

### Fixed

- **节点 secret 回显**（`tool-jenkins-admin`）：`nodes secret` 此前把明文 secret 打到 stdout（会原样进入对话与日志），现在只写进 `--write-file <路径>` 指定的文件（权限 600）并只报路径，失败路径不再打印接口原始返回；`safe-restart`、`tokens create` 不带 `--yes` 只出计划。描述去掉「巡检」（巡检归 `tool-release-maintain`）。
- **构建 Job 的 `REVISION`**（`tool-jenkins-release`）：此前不在必填表里、脚本也不校验，省略即可触发并构建默认分支 HEAD；现在必填，缺了退出 1。
- **`tool-prototype` 第 15 步**：与「不直接提交」的硬性边界矛盾，写着一条 `svn commit -m` 步骤；改为交给 `tool-svn-release`。
- **计划模式退出码**（`tool-svn-release`）：`branch create`、`tag create` 不带 `--yes` 时此前返回 0（调用方会当成已执行），统一为 2。
- **同一技能内自相矛盾**：`be-job` 完成判据去掉「并计数」；`fe-style` 的字间距改成按刻度表取值、「14 级」改「15 级」、`variables.css` 补 `src/`；`flow-review` 的六个外部技能限定为「审查前端时」、去掉「9 项」；`flow-deliver` 的描述去掉「不起环境」，文档集合改成 4 选项多选再追问一次；`flow-plan` 的补建说明与 `flow-backend` 的单侧任务分情况写；`be-api` 的错误处理与 `RecordFailure` 措辞对齐 `be-auth`；`fe-admin` 的 `useCrudTable` 补「非 CRUD 页面除外」，受保护模块补缺陷修复出口。
- **失准的指向与示例**：`be-dict` / `fe-dict` 的章节号与示例代码；`fe-api` 的描述收窄到契约层、修代码围栏、`APP_SECRET` 注明密钥边界；`fe-miniapp` 的保护清单补 `sessionRecovery.ts`；`be-cache` 补 `OnlineCache` 例外；`be-data` 的 Npgsql 版本不写死、`DateTime.Now` 补例外、回滚前确认；`flow-test` 的 `--purge` 加确认、`webapp-testing` 标为可选外部技能；`flow-scaffold` 的种子口令不再写字面量；`tool-env-config-extract` 改为旧配置交给脚本比对、不用 Read 整份读进对话；`tool-token-usage` 的示例数字按脚本算法重算。

### 篇幅对照（入口正文 / 参考文件，字符数，改前 → 改后）

| 技能 | 入口正文 | 参考文件 | 技能 | 入口正文 | 参考文件 |
|---|---|---|---|---|---|
| `be-api` | 24,985 → 25,043 | 26,086 | `flow-frontend` | 13,921 → 14,034 | 13,206 → 13,366 |
| `be-auth` | 36,485 → 36,460 | 7,039 | `flow-plan` | 4,626 → 4,686 | 19,094 → 19,098 |
| `be-cache` | 13,082 → 13,160 | 11,261 | `flow-release` | 9,091 → 9,217 | 15,051 → 15,081 |
| `be-data` | 21,389 → 21,446 | 60,337 → 60,355 | `flow-review` | 14,307 → 14,247 | 42,931 → 42,993 |
| `be-dict` | 13,305 → 13,339 | — | `flow-scaffold` | 7,736 → 7,853 | 31,972 → 32,067 |
| `be-job` | 14,087 → 14,098 | — | `flow-test` | 26,028 → 26,104 | 90,234 → 90,273 |
| `fe-admin` | 5,740 → 5,831 | 12,827 | `framework-guide` | 9,802 → 10,036 | 109,997 → 110,031 |
| `fe-api` | 21,419 → 21,460 | 23,523 | `thirdnet-fullstack` | 8,690 → 8,838 | 11,784 → 11,897 |
| `fe-dict` | 11,490 → 11,431 | — | `tool-config-export` | 3,146 → 3,220 | 2,569 → 2,579 |
| `fe-miniapp` | 3,969 → 4,022 | 6,327 | `tool-deploy-standard` | 8,498 → 8,544 | 87,217 |
| `fe-style` | 6,351 → 6,324 | 11,833 → 11,852 | `tool-digital-twin` | 13,194 → 13,400 | 117,724 → 117,780 |
| `flow-backend` | 11,536 → 11,716 | — | `tool-env-config-extract` | 9,812 → 9,841 | 26,303 → 26,383 |
| `flow-deliver` | 15,814 → 15,999 | 29,513 → 29,631 | `tool-jenkins-admin` | 6,279 → 6,368 | 9,853 → 10,009 |
| | | | `tool-jenkins-release` | 5,920 → 6,069 | 7,385 |
| | | | `tool-mcp` | 7,965 → 5,432 | 7,599 → 8,775 |
| | | | `tool-md-to-word` | 2,657 → 2,627 | — |
| | | | `tool-prototype` | 11,931 → 12,079 | 7,902 → 8,100 |
| | | | `tool-release-maintain` | 3,327 | 11,947 → 12,020 |
| | | | `tool-svn-release` | 4,288 → 4,394 | 5,954 → 6,134 |
| | | | `tool-token-usage` | 7,338 → 7,470 | 7,058 |
| | | | `tool-upgrade` | 16,693 → 16,688 | 19,152 |
| **合计** | **394,901 → 394,803** | **833,678 → 836,299（+0.31%）** | | | |

变长的技能与原因：`framework-guide`（+234，校准基线补 2026-12-25 的 Admin 模板 0.0.84 / Service 模板 0.68 复核）；`tool-digital-twin`（+206，新增前置条件与写前确认；同批把两段版本演进说明换成指向 `references/styles.md` 的一行）；`flow-deliver`（+185，截图依赖的宿主写法与文档集合追问）；`flow-backend`（+180）、`flow-frontend`（+113）——适用范围限定、单侧任务与契约说明、合规门宿主说明，两段「执行规则」须逐字相同，所以两个技能一起长；`tool-jenkins-release`（+149，预览确认总则与 `REVISION` 说明）；`tool-prototype`（+148，`svn delete` 与命令枚举同步）；`thirdnet-fullstack`（+148，合规门在两种宿主上的差异说明、小程序路由拆成两行）；`tool-token-usage`（+132，示例按脚本算法重算）；`flow-release`（+126，首次接入的忽略规则顺序）；`flow-scaffold`（+117，`Storage:Local:RootPath` 版本限定）；`tool-svn-release`（+106）；其余都在 +100 字符以内。`tool-mcp` 入口 −2,533：CLI 等价命令、首次批准的长说明、占位版 JSON、包对照移回深入参考；参考文件 +1,176 是新增的 §12「宿主差异」。

### 自审补修（同日第二轮，逐技能复审后）

- `tool-md-to-word`：`_is_http_url` 改用 `urlsplit` 后，对畸形 URL（如 `![x](http://[)`）会抛 `ValueError` 且逃出加载降级路径，整份转换中止（本轮改动引入的回归）——改为按非 URL 处理并补测试（16 条）。
- `tool-svn-release`：`.zcode` 除进全局忽略外也进拒绝名单（`classifyRejected` 按路径段拒 `.zcode/`），忽略规则未生效时带真实连接串的 `.zcode/config.json` 也进不了提交计划；补单测（含 `GLOBAL_IGNORES` 断言）；`svn-conventions.md` 的 `--paths` 旧说法改正，阻断项清单与 evals 补 `.zcode/`，`verification.md` 用例数 14 → 19。
- `tool-mcp`：`ignores` 提示改为「先 `ignores ensure` 看计划、确认后 `--yes` 补齐」；被版本库跟踪的文件改为「先移出版本库（`git rm --cached` / `svn delete --keep-local`）再加忽略规则」（忽略规则对已跟踪文件不生效）；evals 同步双宿主。
- 一致性修补：`flow-release` 首次接入的旧顺序删掉（与 `scenarios.md`、脚本输出一致）；`flow-deliver` 的截图依赖在前置条件、优雅降级与截图指引都补 ZCode `control-browser`；`flow-frontend` 的 `external-skills.md` 与完成判据补「适用范围内」；`flow-review` 的 `report-format.md` 安装命令补宿主说明；`fe-style` 残留的「仅作参考」与 `flow-frontend`、`routing.json` 对齐；`be-api` 的 `RecordFailure` 检查项与 `be-auth` 对齐；`framework-guide` 校准到 2026-12-25 的 Admin 模板 0.0.84 / Service 模板 0.0.68（`Storage:Local:RootPath` 已改空串），`flow-scaffold`、`tool-env-config-extract` 的相应说明补版本限定；`tool-config-export` 的「不读取」改「不回显、不写回」；`be-dict` 退回版本（纯指向修正不 bump）。
- 发版断言：`HOST_NEUTRAL_RULES` 第 1 条对同句出现 `Agent` 的两种宿主对照豁免；篇幅的 CRLF 边界测试真正验证换行归一化；`check-layout.mjs` 的篇幅 OK 行技能数改为动态。
- 其余 Minor 一并修掉：`be-data` 参考文件的 Npgsql 版本口径与 `DateTime.Now` 例外、`fe-dict` 场景 A' 改用 `reactive` 与章节指向、`fe-miniapp:67` 的章节指向、`tool-token-usage` 场景二说明、`tool-md-to-word` 的 20 MB 口径、`tool-jenkins-admin` evals 的「巡检」字样、`tool-prototype` 的命令枚举补 `svn delete`、`tool-jenkins-release` 步骤总则措辞等。

### 自审补修（同日第三轮，遗留 Minor 逐条复核后）

- `fe-miniapp`：内置模块保护规则补缺陷修复出口，与 `fe-admin` 同一句（1.3.3）；同文件三处重复的启动认证说明收成一句。
- `tool-upgrade`：Stop 测试门与收尾门的表述补「Claude Code 的」限定（ZCode 上没有这道拦截，Phase 3 开头已说明）；「回滚预案」末段第三次重复的「不自动提交」收成一句指向 Phase 3 第 6 步。
- `tool-token-usage`：报告模板里的 `MCP：` 改成脚本实际输出的 `MCP 工具：`，删掉分类合计之后的 `...`（七行已合计 130,400 = 末次输入，不是省略）；`context-report-guide.md` 的 `/context` 样例数字改自洽（五个分类合计 76,927，剩余 43,749，占 120,676 的 36.3%）。
- 先出计划再确认：`flow-release` 的 `scenarios.md` 热修场景（`branch create` / `tag create`）与 `tool-release-maintain` 的巡检清单（`jobs apply`）补上「先出计划，确认后 `--yes`」。
- `flow-test`：`ts-test-index.md` 的「现行底座」注明 0.0.84 未动 `e2e/`（框架仓变更记录：该版只改 4 个文件）；描述去掉与前文重复的三个触发词（297 → 282 字符）。
- `fe-style` 的 `components.md` 与 `flow-plan` 的 `frontend-spec-template.md`：`variables.css` 的路径补全 `src/`（框架仓实际路径 `frontend/web/src/styles/variables.css`），顺带修一处「，。」。
- `tool-jenkins-admin`：`tokens create` 的用法说明把 `--yes` 改成 `[--yes]`（第一轮改成默认只出计划后没跟上）；live 测试补「计划模式不发请求」断言；单测里的固定临时路径改用 `tmpDir(t)`；`verification.md` 的摘要补本轮新增的假 curl 用例。
- `tool-svn-release`：脚本的 `VERSION` 0.2.0 → 0.4.0，与技能版本同步；单测夹具里的业务目录名换成通用名。
- 发版断言：「宿主中立」第 3 条的豁免去掉裸 `tool-svn-release`——同一行只是提到它、却自己写 `svn commit -m` 步骤的照样报；补两条用例。
- 新人手册 9.3：MCP 配置文件按宿主写（Claude Code `.mcp.json` / ZCode `.zcode/config.json`）。
- 本轮篇幅：入口正文合计 394,849 → 394,803（−46），参考文件 +182。
- 核对后不改：`tool-prototype` 指向 `fe-api`「前端按工程分端」与门 A / D 的目标路径（那一节含目录布局；参数在首次建分支前已经 `AskUserQuestion` 确认）；「环境信息」对 `future`、`e:\test\pic` 的宽写法（有意为之，收窄只会漏报）；「9 项」的计数（`review-rules.md` 同行列全了 9 项）；`Explore` / `general-purpose` 与短名 `subagent_type`（ZCode 同时列出短名与带前缀名）；`tool-token-usage` 体检表的中间档阈值（那是输出模板，入口写明照抄脚本判定）；`tool-jenkins-release` 对共享规则的复述；脚本输出里「权限 600」在 Windows 上的文案；`@bytebase/dbhub` 未锁版本（要先选定并实测一个版本，另立任务）。

## 4.3.1 - 2026-12-25

**发布框架 2026.12.3 与发布套的一批修复**——起因是首个接入发布标准的项目在共享 Jenkins 上第一次跑通时暴露的一批问题：框架的构建 Pipeline 在真实环境里有两处行为不对（Jenkins 按全局 workspace Format 检出旧格式工作副本时节点上的 svn 读不了；Windows 构建节点上 Git Bash 把分支名改写成安装目录下的路径），发布套的几处默认值与校验在真实环境里不合用。框架版本 **2026.12.2 → 2026.12.3**（只改构建模板 `templates/project/ci/Jenkinsfile`，部署 / 回滚 / 上传 Pipeline 与目标侧脚本没有变化）。同批按「技能是通用的、仓库是公开的」把环境信息清出仓库：内部源（NuGet / npm）的真实地址改为本机配置 + 取值方法，构建 Pipeline 注释里的具体项目名去掉，并新增一组发版断言拦这类内容。顺带修掉三个存量缺陷（见 Fixed）。

### Added

- **Jenkins 供给（`tool-jenkins-admin`）**：
  - `nodes register` 默认建成「只运行标签匹配的 Job」（EXCLUSIVE），`--allow-shared` 才建普通（NORMAL）节点。原因：Jenkins 的调度是「Job 没有节点约束就可以在任一节点上跑」，控制器上不带标签的老 Job 会被派到新加的 NORMAL 节点上、因缺少环境而失败；本标准的 Job 都带标签，EXCLUSIVE 不影响它们。计划输出里打印模式与原因。签名是预先批准不了的——沙箱里的 Pipeline 首次运行后签名才进入待批准列表，所以 `jobs apply --yes` 结束时提示「首次运行 deploy Job 会被脚本安全拒绝，属预期；出现待批准后 `approvals approve --yes` 放行再重试」，`approvals approve` 没有匹配项时也说清这一点。`doctor` 新增检查框架两类脚本签名（`JsonOutput.toJson`、`getBuildCauses`）的批准状态：待批准、全新接入（既没批准也不在待批准）都是 WARN 并给出放行命令，已批准是 OK；旧快照没有该字段时跳过。
  - `framework install` 新增可选 `--manifest <ci/release-manifest.json>`：SVN 凭据 ID 的取值顺序为 `--svn-credentials-id` > 清单的 `svnCredentialsId` > `svn-readonly`；`doctor --manifest` 同理按清单的 `svnCredentialsId` 查凭据。此前两处都写死 `svn-readonly`，项目清单里改过凭据 ID 时会用到它没有的那个凭据。
- **SVN 提交（`tool-svn-release`）**：
  - `commit plan|apply --paths <路径,路径>`：只提交所选路径（及其子路径）下的改动，其余改动留在工作副本、不进计划也不参与阻断判断——首次接入被整库的阻断项挡住时可以分批提交（如 `--paths ci,deploy,config`）。不带 `--paths` 时行为不变（提交目标是工作副本根）。它不是绕过拒绝名单的后门：拒绝文件（如 `deploy/.env`）只要落在所选范围内就照拦，范围写成它的上级目录或与别的目录并列都一样；只有范围明确不含它时它才不在计划里——那时它也不会被提交（有单测钉住）。
  - `commit apply` 给本次新加入版本库的 `deploy/`、`config/` 在 `svn add` 之后、提交之前设好 `svn:ignore`（值取 `DIR_IGNORES`），属性改动随同一次提交入库。此前这两个目录没入库前设不上属性，新接入要「先提交一次 → `ignores ensure` → 再提交属性改动」，现在一次提交就够；`ignores ensure` 的待办文案与三处文档（`svn-conventions.md`、`flow-release/scenarios.md`、`tool-deploy-standard/SKILL.md`）的顺序说明一并改掉。
  - 密钥扫描：值里任何位置带 `<…>` 即视为占位。此前只认整体占位，连接串 `Host=…;Password=<DB_PASSWORD>` 被判成「非占位值」拦下首次接入。
- **接入自检（`tool-deploy-standard`）**：`check-onboarding` 默认做 SVN 连通性检查——`svn ls` 项目的默认分支（`projectSvnUrl` + `defaultBranch`，拼法与 Jenkinsfile 一致）与框架标签（`frameworkSvnUrl/tags/<钉的版本>`）。路径不存在是**错误**（地址写错时自检不再全绿）；需要认证、连不上、超时是**告警**（本机凭据 / 网络问题，不能当成「地址没问题」）；本机没有 `svn` 命令是一条告警（只提示一次）。`--no-svn` 跳过。
- **框架 2026.12.3 的文档**（源在 `deploy-framework/README.md` 与 `docs/发布标准-接入与运维手册.md`，技能副本同步）：手册 §2.1 新增「构建节点准备清单」（Java 17 Agent、svn 1.9+、node、tar、sh；Windows 构建节点另需 Git for Windows；.NET 项目另需 .NET SDK 并把 NuGet 源配到 **Agent 账号**的 `~/.nuget/NuGet/NuGet.Config`，内网 HTTP 源带 `allowInsecureConnections`、地址向发布管理员索取）；§2.6 节点行补「接入节点一律设为 Exclusive」及原因；脚本批准一条补「首次运行被沙箱拒绝属预期」的做法；排障表加 `E155036` 与分支名被改写成路径两行；README「未在本机验证」加 Windows 构建节点上的两处修复；手册与 README 各记一条「2026.12.2 → 2026.12.3 的变化」。运维清单模板 `ops-onboarding.md.template` 同步构建节点准备与 Exclusive 两项。
- **发版断言**（`scripts/check-layout-rules.mjs`，测试 `scripts/check-layout.test.mjs`）：
  - 「过期说法」加一条：Jenkins 地址的协议——「非本机必须 HTTPS」是旧口径。只认「非本机」前缀或点名 `JENKINS_URL` 的写法；`--api-target` 的「必须是 http(s) 地址」、NuGet 与 agent 出站的 HTTPS 要求不归它管。
  - 新增第八组「环境信息不写死」（`ENV_INFO_RULES`）：私网地址（`192.168.x.x`、`10.x.x.x` 除示例段 `10.0.0.x`、`172.16–27` 与 `30–31.x.x` 除示例段 `172.28–29.x.x`、`169.254.x.x`）与公网 IPv4 字面量（按「不是回环 / 私网 / 掩码与组播 / 全零」通用识别，不写死任何网段前缀；测试夹具用 RFC 5737 文档段）、具体项目名不得出现在技能与 `deploy-framework/` 里；回环 `127.0.0.1`、CORS 通配符写法 `192.168.1.*`、超过 255 的四段编号放行。扫描范围（`inEnvScan`）是技能目录与 `deploy-framework/` 里的全部文本文件（脚本、模板、Pipeline、清单、文档都查）另加运维手册的源文件，测试夹具、更新日志、`deploy-framework/tests/`、隐藏目录与二进制不扫。登记的已知项：更新日志的历史行、`全栈开发手册.md` §5.1 / 5.2 的三条内部资料链接（见「待跟进」）。

### Changed

- **Jenkins 地址允许 HTTP**（唯一一处不向后兼容的默认值变更，按要求直接放行）：`tool-jenkins-admin` 的 `doctor` 与 `tool-jenkins-release` 的所有命令都接受 `http://` 与 `https://`，只拒绝写错的协议（`ftp://`、漏写协议）。令牌明文传输的风险由使用方接受。六处文档的表述从「非本机必须是 HTTPS」改为「支持 http:// 与 https://，内网可用 HTTP」：`flow-release/references/shared-rules.md`、`tool-jenkins-admin/SKILL.md`、`tool-jenkins-release/SKILL.md`、`tool-release-maintain` 的 `SKILL.md` / `troubleshooting.md` / `evals.json`。其它 HTTPS 要求（NuGet、npm、微信、agent 出站）没有动。
- **`doctor` 的 `FRAMEWORK_ROOT` 可写性按 `CONTROLLER_AGENT_LABEL` 分级**：Prepare 阶段不在控制器上时（`CONTROLLER_AGENT_LABEL` 不是 `built-in`），快照把它记为 `null`（控制器上测不出那个节点的情况），`doctor` 降为 WARN 并提示「到该节点以运行 Agent 的账号验证」；`false` 仍是 FAIL；`prereqs ensure --yes` 遇 `null` 跳过该项并提示。此前在控制器本地检查，Agent 上有 `FRAMEWORK_ROOT` 时必然误报。
- **`doctor` 的协议校验与凭据检查挪到任何请求之前**：协议不对或没有管理员凭据时只报一条、退出 1、不发请求（此前没有凭据时会带着空凭据把请求发出去，再报一句「认证失败（HTTP ）」——与发布侧同一个「`die` 困在 `$(...)` 子 shell 里」的问题）；`framework install` 的计划输出里写明将使用的凭据 ID。
- **内部源地址不再进仓库**：`framework-guide/references/registries.md` 重写——仍是「唯一地址源」，但只写取值方法：地址放本机不入库的 `~/.config/thirdnet/registries.env`（`NUGET_INTERNAL` / `NUGET_EXTERNAL` / `NPM_INTERNAL` / `NPM_EXTERNAL`），首次向发布管理员 / 团队负责人索取。`flow-scaffold/references/project-creation.md` 的 NuGet 源配置命令改成从该文件取值；`tool-upgrade/SKILL.md` 去掉外网端口号。
- **构建 Pipeline 注释去掉具体项目名**（`deploy-framework/pipelines/deploy.Jenkinsfile`，只改注释，不碰逻辑）。
- **工具模板注释里的示例 IP 改占位符**（`tool-digital-twin/assets/api/types/digital-twin.ts` 的 `PoiDetailField.value` 注释）：原示例是私网地址，扫描范围扩到资源模板后被抓到，改为 `<设备 IP>`（只改注释，技能版本不 bump）。
- **`framework-sync.test.mjs` 的逐字节比对表加入技能根的 `VERSION`**（18 → 19 对）：它是 `scaffold` 给新项目默认钉的版本，此前只在第二条测试里核对一致性、不在比对表里，刷新副本时被漏掉。
- **技能版本**：`tool-jenkins-admin` 0.3.0、`tool-svn-release` 0.3.0、`tool-deploy-standard` 0.3.0（新增开关与检查项）；`tool-jenkins-release` 0.2.2、`flow-release` 1.1.2、`tool-release-maintain` 1.0.2（协议口径与顺序说明的修订）；`framework-guide` 1.4.0（registries.md 重写）；`flow-scaffold` 1.1.4、`tool-upgrade` 0.13.9（命令与措辞）；入口跟随插件 4.3.1。
- **文档**：仓库根 `README.md`、`CLAUDE.md`（版本行；「过期说法」加一条、新增「环境信息」一组的说明；`check-layout.test.mjs` 与 `jenkins-admin-live.test.mjs` 两条测试命令）。

### Fixed

- **`tool-jenkins-release` 的凭据校验拦不住后续请求**（存量）：`require_creds` 在 `$(...)` 命令替换里被调用，它的 `exit 1` 只结束子 shell，外层带着错误的地址继续往下跑——协议或凭据不对时，报错之后还会再发一次请求并带出「无法访问 Jenkins（HTTP ）」的二次错误。现改为 `require_creds` 只检查、返回非零，由主流程在分发命令前调用一次（`trigger` 带 `--yes` 时自己调），错误只报一次、退出 1、之后不发任何请求。计划模式（`trigger` 不带 `--yes`）本来就不发请求，不需要凭据。
- **`tool-svn-release` 把 svn 报的路径按进程当前目录解析**（存量）：`toRelPath` 用 `path.resolve(p)` 解析 `svn status` 报的相对路径，但那是相对于传给 svn 的目标参数（`--path`）的；`--path` 指到别处时算出来是跨目录的「相对路径」（`../../../../../别处/ci`），`svn add` 会去加错的东西。此前测试能过是因为只断言了输出里的子串。现按目标参数解析，`commit --paths` 的过滤也依赖它。
- **`jobs apply --yes` 的首次运行提示**（实现过程中发现并修正）：提示条件最初按 tab 分隔的文本查摘要文件，而摘要是 JSON，提示永远不触发；改为按 JSON 判断是否含 deploy 类 Job。

### 测试

- `node scripts/check-layout.mjs` 全过：版本五处（thirdnet-fullstack 4.3.1，目录清单 0.113.2 的引用同步）、34 个自有技能、七组结构断言、过期说法（含新加的一条）、不写死、环境信息（新）。
- `node --test scripts/check-layout.test.mjs` 83 → 87：新加两条规则的纯规则正反夹具，外加环境信息的扫描范围判定（`inEnvScan`）与「写进框架文档 / 技能脚本会 FAIL、写进测试夹具不报」的副本变异各一条；公网 / 私网字面量的边界（示例段边沿、掩码与组播、超 255 的四段编号、URL / 端口 / 表格写法）都有正反夹具。另做过一轮临时变异验证（13 项：5 种旧口径写法全拦、6 种现行 / 豁免写法全放行；5 类环境信息全拦、5 类放行示例全放行），发现并修正了规则的两处问题——「必须是 HTTPS」漏了「是」字、放宽后误伤 `--api-target` 的「必须是 http(s) 地址」。环境信息规则本身与夹具里不留真实地址：公网地址不按前缀写死、按「不是回环 / 私网 / 掩码与组播 / 全零」识别，夹具统一用 RFC 5737 文档段；扫描范围扩到脚本、模板与资源文件后第一次运行抓到了 `tool-digital-twin` 模板注释里一个私网示例（已改占位符）。
- 发布套 10 个测试文件 69 条：`release-status` 12、`svn-release` 18（+4：占位判断、`parsePathFilter` / `underAny`、`commit --paths` 与自动 `svn:ignore`、`ignores ensure` 的新待办文案）、`config-export` 7、`scaffold` 6、`check-onboarding` 8（+3：`classifySvnLs` 分级、`svnReachability` 的 URL 拼法与分级、**用真实 svn 客户端对本地临时仓库验证**）、`framework-sync` 2、`jenkins-admin` 6（+2：凭据 ID 取清单、`FRAMEWORK_ROOT` 分级与脚本签名）、`job-config` 5、`jenkins-admin-live` 3（新文件：假 curl 放到 PATH 最前面走 `--yes` 路径——节点默认 EXCLUSIVE / `--allow-shared` 为 NORMAL 且令牌不进参数、`jobs apply --yes` 的首次运行提示与计划模式不提示、`doctor` 的协议校验与凭据检查先于任何请求）、`jenkins-release` 2。
- `check-onboarding` 的现有 5 条用例注入「一切正常」的 svn 桩或加 `--no-svn`：默认的连通性检查会真的去连测试里的假地址，每条要等连接超时（实测 11 ~ 22 秒），注入后回到 0.3 秒。
- `bash deploy-framework/tests/run.sh`：全部通过（`test-pipelines.sh` 钉住新的 `svn upgrade …; svn info …` 整行与 `MSYS_NO_PATHCONV=1` 在含 `BRANCH_PARAM` 的 `withEnv` 块内，两处都做过变异验证；`test-docs.sh` 的版本 token 更新并新增 9 个）。
- 本地试验台（真实 Jenkins，只连本机 Docker）：从干净环境 `down → up full → pilot all`，136 项断言全部通过，失败 0 项（环境 8 分钟、pilot 12 分钟）。本次特意核对了构建模板的两处修复在真实 Jenkins 上的执行：构建 #1 与 #2 的控制台里 `Record revision` 阶段依次执行了 `svn upgrade` 与 `svn info --show-item revision`，没有 `E155036`；传给 `write-release-meta` 的是 `--branch /trunk`（分支名原样，没有被改写）；`release-1.json` / `release-2.json` 的 `branch` 都是 `/trunk`、`frameworkVersion` 是 `2026.12.3`；构建 #2 检出 `deploy-framework/tags/2026.12.3` 成功，说明跑过 `svn upgrade` 的工作副本 Subversion 插件仍能正常检出 / 更新。

### 未验证

- 公司 Jenkins 上的实际效果没有验证（本任务不连接公司 Jenkins）。试验台的构建节点是 Linux、工作副本由 SVNKit 按新格式检出，**共享 Jenkins 把 Subversion 插件的全局 workspace Format 设成旧值、再由命令行 `svn upgrade` 升级**这一场景复现不了；试验台只证明了升级后的工作副本插件仍能用。
- **Windows 构建节点上的两处框架修复**只能在共享 Jenkins 的 Windows 构建节点上确认：Git Bash 的路径改写（靠模板里固定的 `MSYS_NO_PATHCONV=1`）；`svn upgrade` 升级后的工作副本 Subversion 插件（SVNKit）下次更新是否正常——取决于插件版本。若插件拒绝升级后的工作副本，删掉该 Job 的工作区让它重新检出即可，不需要改 Pipeline。
- 脚本签名预先批准（在首次运行前就放行）没有做：需要事先知道确切的签名字符串，不同 Jenkins / Groovy 版本的方法重载可能不同，无法离线核实。本次只做提示与 `doctor` 核对。
- `nodes register` 的 EXCLUSIVE 默认值、`framework install --manifest`、`jobs apply` 的提示只有假 curl / 计划模式的单测，没有对真实 Jenkins 执行。
- 试验台的节点 Groovy（`04-nodes.groovy`）仍建 NORMAL 节点：试验台用例是否都带标签没有核实，不在本次改动。
- 改后的技能没有在真实项目上不带上下文地走过；技能冒烟没有做。

### 待跟进

- **`全栈开发手册.md` §5.1 / 5.2 的三条内部资料链接**（介绍视频、框架说明文档、工具页）指向内部服务器，仓库公开时它们也随之公开。它们是面向新人的真实下载地址，改成占位符会让新人打不开——没有动，「环境信息」断言里登记为已知项。处理方式待定：把手册移出公开仓库，或把资料搬到可公开的地址。
- **git 历史里的内部源地址不会因本次改动消失**：`registries.md` 及更早的 `internal-registry.md` 在历史提交里仍带着真实地址。要彻底清除需要重写历史或轮换地址，由仓库所有者决定。
- 各机器需要自己建 `~/.config/thirdnet/registries.env`（向发布管理员 / 团队负责人索取地址），否则按 registries.md 建项时取不到源地址。

### 升级指引

- **已接入发布标准的项目**：构建模板属于项目层，要按原参数加 `--force` 重新生成 Jenkinsfile（`check-onboarding` 逐行比对模板，不重新生成会报与模板不一致），提交后重新构建才用上 2026.12.3 的两处修复。部署 / 回滚 / 上传 Job 的 Pipeline 来自主干，不用动。
- `check-onboarding` 默认会联网做 SVN 连通性检查：本机没有缓存 SVN 凭据时会多一条「需要认证」的告警，先 `svn ls` 一次缓存凭据，或加 `--no-svn`。
- 控制器的 Prepare 阶段不在 `built-in` 上时，`doctor` 对 `FRAMEWORK_ROOT` 只给告警，要人到那个节点上验证。
- 内网 HTTP 的 Jenkins 不再需要绕过协议校验；令牌明文传输的风险由使用方接受。

## 4.3.0 - 2026-12-24

**自审白名单补齐，并把基线挪到框架 12-23 下午至 12-24 的发版**——本条是一次合并提交：本机的三个提交（`133f6da` 对照框架仓校准、`63a9781` 部署 Pipeline 的自审白名单、`e268d4a` 白名单的副本 / 文档 / 测试）与已发布的 4.2.1 对同一批事各做了一遍，合并时逐处取舍（见下面「与 4.2.1 合并时的取舍」）。结果：插件里的副本、文档、测试补齐自审白名单；校准基线从 Admin 模板 0.0.81 / `create-thirdnet-admin` 0.0.51 挪到 0.0.83 / 0.0.52（WebAPI 0.0.41、Service 模板 0.0.67、Common 0.0.31、`ThirdNet.Migrate` 0.0.33、`create-thirdnet-uniapp` 0.0.10 不变）。框架版本保持 **2026.12.2**，不打新版本号；公司 SVN 的主干与 `tags/2026.12.2` 同步成与 git 一致。

### Added

- **自审白名单的文档**（Pipeline 的改动是 git 提交 `63a9781`：Jenkins 全局变量 `ALLOW_SELF_APPROVE_PROJECTS`，逗号分隔的项目名；列入的项目允许触发人本人审批 prod 部署，仍要人工点批准、审批人仍须在 `RELEASE_APPROVERS` 里，构建描述带 `(self-approved)`、日志写自审说明）：
  - `tool-jenkins-admin` 的 `globals ensure` 用法说明补一句：白名单用 `--set ALLOW_SELF_APPROVE_PROJECTS=<项目,项目>` 设置，默认不配置。
  - 发布套写明用法、默认关闭与保留的约束：`flow-release`（`shared-rules.md` 的四眼与审批、审批人名单各加一条；`scenarios.md` 发正式的注意点与排障）、`tool-jenkins-release`（`SKILL.md` 发正式那一步、`jenkins-release-endpoints.md` 的构建描述格式与排障表）、`tool-release-maintain`（审计核对点——带 `(self-approved)` 的发布必须同时满足「项目在白名单里」和「审批人在名单里」，否则按违规记；排障、验收）。
  - 框架文档（源在 `deploy-framework/README.md` 与 `docs/发布标准-接入与运维手册.md`，技能副本同步）：运维手册的全局变量表、审批规则、日常发布、排障、安全清单、验收各补一笔，并记一条「2026.12.2 的补入（2026-12-24，不改版本号）」——只改了 `pipelines/deploy.Jenkinsfile`，部署 Job 的 Pipeline 来自主干，所有项目马上可用，项目不必动 `frameworkVersion`。
- **框架侧的测试**（`deploy-framework/`）：`tests/test-pipelines.sh` 钉住白名单逻辑——开关存在且默认按空处理、未列入项目的四眼报错仍在、审批人仍取 `RELEASE_APPROVERS`（名单缺失照样失败）、自审在构建描述里留痕；`tests/manual/lab/pilot.sh` 加两条用例——N1b 白名单里是别的项目时同人审批仍被拒，N1c 列入本项目后放行（仍挂起审批、批准后完成，构建描述带 `(self-approved)`、日志写自审说明、目标机历史记录审批人是本人），用例末尾把白名单清空。
- **相对 4.2.1 新增的框架事实**（对照框架仓 `main` 的源码与变更记录）：
  - `framework-guide`：`backend-framework.md` 加「IP 黑名单」一段（名单来源、403 无响应体、排在限流之前、`/health*` 不豁免、管理接口 `api/manager/api-blacklist`、升级注意），Admin / Service 两处配置键表的 `IpBlackList` 行写全；范例接口一节补「项目没有自己的 `[ProviderAuthorize]` 声明时，scope 目录表里只有范例接口的 `demo:echo`」；`utils/scopes.ts` 行补 `parseScopes` 入参可空与应用列表接口对 NULL 回空串（Admin 模板 0.0.83 起）；`Storage:Local:RootPath` 行写明模板值是模板作者的开发机路径、没有这个盘符的机器上以默认开发配置启动即崩（0.0.83 发布后验证发现，框架仓未修）。
  - `fe-api`：`references/mock-stripping.md` 新增「导入路径怎么解析」一节，全文对齐框架仓当前文件（候选扩展名按 Vite 的顺序、目录导入看 `index.*`、`?raw` 与其它 query、读不到原文件即构建失败——`create-thirdnet-admin` 0.0.52 起；0.0.51 及更早读不到静默回 `export {}`）；点名 Rollup 的地方改为「打包器」（Vite 8 的打包器是 Rolldown；`tool-digital-twin` 同步一处术语）。
  - `be-auth`「范围授权」的 scope 目录一段补：目录里只有各服务声明过的 scope，模板直接生成的项目里手填的其它 scope 都算「未声明」；`flow-backend`、`flow-review` 各补 IP 黑名单由框架自动挂载的细节与一条审查点；`tool-env-config-extract` 的 `known-keys.md` 把 `IpBlackList:Enabled` 的说法改准。
  - `flow-test`：铁律 3 补「一轮在跑时本机不跑构建 / 单测 / lint / type-check」（起因见 4.2.1 的铁律 11）；快照 `ts-test-index.md` 订正到 Admin 模板 0.0.83（705 条，多一条 `FLOW-APPSCOPE-005`）。
  - 发版断言（`STALE_CLAIM_RULES`）加两条：IP 黑名单由框架自动挂载——同一行出现 `BlackIpMiddleware` / IP 黑名单与「要显式接入」「未挂载」的旧说法即报；Mock 剥离插件的导入解析——「候选扩展名 .ts / .js」「读不到原文件回 `export {}`」是 `create-thirdnet-admin` 0.0.51 及更早的旧口径。两条的豁免词须写在命中之前；规则文件与测试夹具里的旧短语用拼接写法。

### Changed

- **副本同步**：`tool-jenkins-admin/assets/framework/pipelines/deploy.Jenkinsfile` 刷新成与 `deploy-framework/pipelines/deploy.Jenkinsfile` 逐字节一致（此前落后 19 行，没有任何测试比对它）。
- **`tool-deploy-standard/scripts/framework-sync.test.mjs`**：把三个 Pipeline 副本与第二份 `VERSION` 纳入比对（14 → 18 对），并改成框架目录在仓库里时源文件缺失直接报错（以前逐对静默跳过）；另核对三处 `VERSION` 互相一致且与框架一致。`framework-location.md` 的副本清单更正（那里误写了不存在的 `miniapp-upload.mjs` 副本）。
- **设计文档的指引保持原样**：`docs/superpowers/specs/2026-12-21-通用前后端发布标准-Jenkins替代Octopus-design.md` 在 4.2.1 已入库（本机克隆此前没有取到，一度以为缺失）。框架 README 与运维手册里指向它的行、`tests/test-docs.sh` 对它的核对、`framework-sync.test.mjs` 里那一对都照旧；技能里的 `tool-deploy-standard/references/design.md` 仍是它的副本。
- **技能版本**：`framework-guide` 1.3.1、`flow-test` 1.7.1、`flow-backend` 1.11.2、`be-auth` 1.5.1、`fe-api` 2.8.2、`tool-env-config-extract` 0.1.3；`flow-review` 1.12.0（新增一条审查点）；发布套 `tool-deploy-standard` 0.2.2、`tool-jenkins-admin` 0.2.1、`tool-jenkins-release` 0.2.1、`flow-release` 1.1.1、`tool-release-maintain` 1.0.1；入口跟随插件 4.3.0。只替换术语的 `tool-digital-twin` 不升版本。
- **文档**：仓库根 `README.md`、`CLAUDE.md`（版本行；「过期说法」说明加两条新规则）；《新手上路操作手册》1.6（第 5 章新写一段，见下）。

### 与 4.2.1 合并时的取舍

- **基线**：4.2.1（12-23 14:07 提交）写到 Admin 模板 0.0.81 / `create-thirdnet-admin` 0.0.51；本机同一天的校准写到 0.0.83 / 0.0.52。框架仓的变更记录里，0.0.82 是 12-23 的第二次发版，0.0.83 与 0.0.52 是 12-24 发版，都带推送与发布后验证——取新号。各项「X 起」仍按它实际下发的版本写（授权模型那一批随 Admin 模板 0.0.81）。4.2.1「顺带发现」里留给 0.0.82 的三处：它已发版（没有跳号，空号规则不用改），基线随 0.0.83 一起平移，机器卫生的规矩 4.2.1 自己已补。
- **机器卫生**：两边各做了一套。保留 4.2.1 已发布的实现（编排器借底座自己的 `env/lib/machine-hygiene.mjs` 透传预检行，`start` 遇到本套件没登记的 Playwright 在派生前拦下；编排器仍是 0.8.0）；本机另写的 `e2e-machine-hygiene.mjs` 与它的单测没有并入。两点行为差别：本机那套在老底座没有机器卫生模块时用自带探测兜底，残留的 Playwright 只警告不拦。已装 4.2.1 的用户升级后编排器行为不变；新人手册第 5 章新写的「开跑前 AI 会先看一眼机器」按保留的实现写（上一轮的测试进程没退出时这一轮不开跑，电脑正忙只提醒）。
- **易变数字**：沿用 4.2.1 的「不写死」——规模、耗时、清单计数只留在快照与校准基线；本机校准写进正文、编排器提示语与测试夹具的数字没有并入，「不写死」断言另拦下一处本机带入的清单计数（「四个范例接口」），已改成不带计数的说法。快照文件里总数与 0.0.83 的增量取本机的核对，逐目录条数取 4.2.1 的实跑口径（静态数 `test(` 声明与实际收集数有出入），`12-security` 的说明两边合一；「D15 ~ D22 都已修复」按框架仓 `e2e/README.md`「产品缺陷记录」改准。
- **手册**：《全栈开发手册》正文与 4.2.1 相同，没有另出版本。

### 测试

- `node scripts/check-layout.mjs` 全过：版本五处（thirdnet-fullstack 4.3.0，目录清单 0.113.1 的引用同步）、34 个自有技能、七组结构断言、过期说法（含新加的两条）、不写死。
- `node --test scripts/check-layout.test.mjs` 80 → 83：新加两条规则的纯规则正反夹具（命中、版本限定与「此前」写在命中之前才豁免、豁免词跟在命中后面的反例、没有话题词的「未挂载」不报）与两条仓库副本变异（往 `flow-backend` 写回「IP 黑名单要显式接入」、往 `fe-api` 写回「读不到回 `export {}`」，各自 FAIL 且退出码 1）；「真实技能文档行」回归组随正文同步。
- `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs` 79 通过。`node --test …/e2e-orchestrator.test.mjs` 106 通过（4.2.1 记的「本机 1 条失败」在这次的环境里没有出现）。
- 其余套件：`e2e-coverage` 20、`e2e-isolation` 17、`e2e-shared-infra` 7、`scan-config-usage` 43、发布套 57（`release-status` 12、`svn-release` 14、`config-export` 7、`scaffold` 6 + `check-onboarding` 5 + `framework-sync` 2、`jenkins-admin` 4 + `job-config` 5、`jenkins-release` 2）。
- `bash deploy-framework/tests/run.sh`：14 个测试文件全部通过（`test-*.sh` 9 个、`*.test.mjs` 3 个共 21 条、PowerShell 2 个）；`test-docs.sh` 含对设计文档的核对（合并后文件在仓库里）。
- 本地试验台（真实 Jenkins 2.541.3，只连本机 Docker）：从干净环境 `down → up full → pilot all`，136 项断言全部通过（此前 121 项，新增 N1b、N1c 共 15 项）。这一轮跑在 git 提交 `e268d4a` 上；本版本的 `pipelines/` 与试验台脚本相对它逐字节相同。
- 《新手上路操作手册》：`python docs/new-hire-manual/tools/build.py --root docs/new-hire-manual` 通过（1843 行），`python -m unittest discover -s docs/new-hire-manual/tools -p "test_*.py"` 17 通过。

### 未验证

- 公司 Jenkins 上的实际效果没有验证（本任务不连接 Jenkins）：主干已是含白名单的版本，`ALLOW_SELF_APPROVE_PROJECTS` 由运维另行设置。
- 自审白名单只在试验台的 `linux-static` 一种目标类型上实跑；多目标、Windows 节点与其它适配器没有覆盖。
- 没有在本机用发布包实际生成项目复核本次校准的事实（目录树、配置节、中间件顺序、`parseScopes` 与 Mock 剥离的行为都是对照框架仓源码与变更记录得出的）；服务器上的版本号以框架仓发版记录为准，本机没有查 NuGet 与 npm。
- 快照的逐目录条数没有重跑 `npx playwright test --list`；逐目录相加与按项目的实跑数差 1 条（admin 少 1、minigram 多 1），没有找到静态可证的原因。
- 编排器的机器卫生（保留的 4.2.1 实现）没有在真实套件上跑过一轮全量——4.2.1 的未验证项，原样保留；本机做过的那次机器卫生实跑验收针对的是没有并入的那套模块，对本版本不成立。
- 改后的技能没有在真实项目上不带上下文地走过；技能冒烟没有做。

### 待跟进

- 框架仓 `e2e-tests/playwright.config.ts` 的注释写「`business/minigram/**` 归 minigram 项目」，但示例 `sample-minigram.spec.ts` 不被任何项目收集——属框架仓的问题，本仓只在快照里注明。
- Admin 模板随包下发的 `appsettings.json` 把 `Storage:Local:RootPath` 写死为模板作者的开发机路径——框架修复后复核 `admin-template.md` 的 `Storage` 行。
- `flow-review` 的运行校验会跑 `dotnet build` / `npm run build`：只在 `flow-test` 的铁律里写明轮次期间不跑，`flow-review` 侧没有加「先问有没有 E2E 轮次在跑」的检查。

### 升级指引

- 已接入的项目不用动：部署 Job 的 Pipeline 来自主干，`frameworkVersion` 仍是 2026.12.2。
- 要给某个项目开自审：运维评审后由管理员执行 `globals ensure --set ALLOW_SELF_APPROVE_PROJECTS=<项目,项目> --yes`，留空即关闭。审计时构建描述带 `(self-approved)` 的发布必须同时满足「项目在白名单里」和「审批人在 `RELEASE_APPROVERS` 名单里」。
- 从 4.2.1 升级：编排器与钩子没有行为变化（机器卫生沿用 4.2.1 的实现）；`framework-guide` 的校准基线挪到 Admin 模板 0.0.83 / `create-thirdnet-admin` 0.0.52，各技能里「X 起」的版本号随之更新。
- `create-thirdnet-admin` 0.0.52 起 Mock 剥离读不到原文件即构建失败：生产构建报 `[mock-data-strip] 读不到 mock 数据模块…` 时按报错点名的导入与已试路径处理（此前静默回 `export {}`，错误落在消费方）。

## 4.2.1 - 2026-12-23

**基线挪到框架 2026-12-23 发版**——插件上一次整体校准停在 12-21 的框架 `main`（WebAPI 0.0.40 / Admin 模板 0.0.80 / Service 模板 0.0.66 / `create-thirdnet-admin` 0.0.50）。此后框架仓又合入几批修复并在 12-23 发版：WebAPI 0.0.41 / Admin 模板 0.0.81 / Service 模板 0.0.67 / `create-thirdnet-admin` 0.0.51（Common 0.0.31、`ThirdNet.Migrate` 0.0.33、`create-thirdnet-uniapp` 0.0.10 不变），已推送 NuGet 与 npm；原先那四个号准备过、从未推送，是空号——按「没发布过的中间版本不得写成『起』」，全部平移到发布号。本次逐条回到框架源码复核，订正三类不一致：两处会让模型照着做错的旧说法（`AuthManagerController` 的授权标注、IP 黑名单的接入方式）、一批缺失的新事实（具名策略 `ApplicationSignature`、菜单权限标识三条规则、强退的权限层级护栏、Admin `appsettings.json` 第 19 个顶层键 `IpBlackList`、管线第 10 个中间件），以及测试底座的规模与形态（全量 666 → 704 条、约 25 → 约 26 分钟；底座已无框架 `test.fixme`）。同批并入（会话后半）：`flow-test` 铁律加「自己起的后台进程自己收」、编排器透传底座的「机器卫生」预检行并修「有退出码但无可用结果仍定 P3」的分级口子、结果附录按项目拆耗时、全量提示改为运行时现算（`--list` 条数 + 上一轮归档耗时）；再发一组「不写死」断言，把随发版变的规模、基线与清单计数收敛到 `ts-test-index.md` 快照与 `framework-guide`「校准基线」两处。对照后与框架一致、未动的：前端技能（`fe-*`、`flow-frontend`）、脚手架 CLI 与 override 清单、`thirdnet-migrate` 子命令、小程序模板、`be-dict` / `be-job`、`routing.json`、两个子代理与 `skill-gate.mjs`。

### Changed

- **`framework-guide`** 1.2.2 → 1.3.0（事实先校正手册，再改指向它的规则技能）：
  - `SKILL.md`「校准基线」：基线改为 WebAPI 0.0.41 / Admin 模板 0.0.81 / Service 模板 0.0.67 / Common 0.0.31 / `ThirdNet.Migrate` 0.0.33 / `create-thirdnet-admin` 0.0.51 / `create-thirdnet-uniapp` 0.0.10；发布状态从「`create-thirdnet-admin` 0.0.50 未发布、.NET 包本机核实不了」改为「2026-12-23 已推送到 NuGet 与 npm，框架仓做过发布后验证；0.0.40 / 0.0.79 / 0.0.80 / 0.0.66 / 0.0.50 是空号」；「未验证项」同步改写；「怎么查」的认证授权一行加只认应用签名的端点策略与 IP 黑名单拦截。
  - `references/backend-framework.md`：`DefaultOptions` 补 `IpBlackList`（`Enabled` 默认 `true`）；终端策略从两个补到三个——`ApplicationSignature` 只接受 Basic 方案认证成功的身份、保留应用角色检查，**登录令牌在这里不是凭据**（带令牌调是 401），不要只写 `[Authorize(AuthenticationSchemes = "Basic")]`、也不要在类上同时挂默认 `[Authorize]`；`PasswordChangeRequiredAttribute` 补执行顺序（`IOrderedFilter`，`ExecutionOrder = -1000`，先于模型校验——需改密令牌带不合法请求体也是 403）；`BlackIpMiddleware` 从「需显式接入、模板未自动挂载」改为「`UseThirdNetMvc` 自动注册（ForwardedHeaders 之后、限流之前），`IpBlackList:Enabled` 默认启用，网段匹配只认 IPv4」；`UseThirdNetMvc()` 管线加 `IpBlackList`（10 个中间件）。
  - `references/admin-template.md`：`AuthManagerController` 从「类上标不带参数的 `[Authorize]`」改为「类上不挂默认 `[Authorize]`、逐端点标注——`login` / `refresh` 标 `ApplicationSignature`，`info` / `logout` / `reissue` 标 `ManagerUser`，四个公开端点 `AllowAnonymous`」；`MenuSyncHelper` 的对账策略补「`permission` 永不覆盖」；新增「权限标识的三条规则」（内置按钮的标识禁改——400「内置按钮的权限标识与接口授权绑定，不允许修改」；目录 / 页面的标识由管理员维护；改标识时回写 `t_sys_role_menu.permission_string` 快照）；组件速查加 `BuiltInAdminGuard`（三个校验，六条管理用户写路径共用，含 Admin 模板 0.0.81 起补上的强退）；Admin `appsettings.json` 顶层键 18 → 19（`IpBlackList` 行）；埋点上报 `AppTrackController` 补「上报前复查应用，不存在或已停用 → 401 `app_disabled`」。
  - `references/service-template.md`：「默认策略 + 两个终端策略」→ 三个具名策略（补 `ApplicationSignature`）；中间件顺序表 9 → 10 行（第 2 行 `UseThirdNetIpBlackList`）。`references/startup-pipeline.md`：「9 个中间件」→ 10 个。
  - `references/web-template.md`：版本全部换到 `create-thirdnet-admin` 0.0.51；「Scope 候选下拉」补 Web 前端 v0.3.31——应用管理页列表的 Scope 列与弹窗用同一个 `isDeclared` 判断，`offline_access` 与 `*` 不再被标成「未声明」。`references/minigram-template.md`：注明 `.template-version.json` 由脚手架生成时写出、参考工程自身没有。
- **`be-auth`** 1.4.1 → 1.5.0：端点表的权限列——`login` / `refresh` 改 `ApplicationSignature`（只认 Basic 应用签名；登录令牌不是凭据，带令牌调是 401），`info` / `logout` / `reissue` 改 `ManagerUser`；「与管理员体系双向隔离」一句里 `AuthManagerController` 的说法改成现行策略；三层授权的具名策略清单补 `ApplicationSignature` 及其写法与两条禁忌（类级与动作级的授权声明是「都要满足」，动作上再限定方案压不过类上的默认策略——框架缺陷 D15 的根因）；「定义菜单树」的对账口径补 `permission` 不覆盖；防提权护栏后补三条标识规则；新增引用块「操作别的账号的写路径要过两道护栏」（`BuiltInAdminGuard`，强退自 Admin 模板 0.0.81 起也在内）；审查清单加两项（签名换令牌的端点标 `ApplicationSignature`、改账号状态的写路径调护栏且按钮标识不定后再改）；`evals/evals.json` 的基线版本同步。
- **`be-api`** 1.8.1 → 1.8.2：「`AdminControllerBase` 的例外 1」从「这类控制器自行标注不带参数的 `[Authorize]`、`login` / `refresh` 沿用类上的」改为逐端点标注的现行写法，并写明原因（只限定方案压不过类上的默认策略——WebAPI 0.0.39 及更早就是这样被登录令牌换到令牌的）。
- **`flow-backend`** 1.11.0 → 1.11.1：「IP 黑名单需显式接入、现行模板未自动挂载」改为「WebAPI 0.0.41 起由 `UseThirdNetMvc` 自动注册、`IpBlackList:Enabled` 默认启用——命中未过期封禁记录的请求直接 403，置 `false` 才只保留管理功能；0.0.39 及更早只有管理功能、不拦截」，只有限流仍要显式开启；从 Admin 模板 0.0.78 及更早升上来的项目，上线前核对黑名单表里有没有并不想拦的地址。第 9 步「菜单定义」补三条标识规则对开发的后果：内置按钮的权限标识在定义里定下后不要再改（菜单管理页禁改，改了返回 400「内置按钮的权限标识与接口授权绑定，不允许修改」），目录 / 页面的标识归管理员维护、启动同步不覆盖（细则指 admin-template「权限标识的三条规则」）。
- **`flow-review`** 1.11.0 → 1.11.1：运行校验里「底座自带的隔离」的括注从「每轮全量都有 D 系列」订正为不带版本号的口径（现行底座有没有这类隔离随模板版本变，以结果附录第 5 节的标签为准；全量里自带的跳过只有没带 `--with-service` 时的微服务用例与 H5 下的仅微信用例，见 `fix-loop.md` 第 0 节）（这句话原先只换了版本号，事实跟着 0.0.81 变了；同句里「`dotnet build` 应为 0 警告」的规则不动）。
- **`flow-test`** 1.6.2 → 1.7.0：
  - **铁律 11「自己起的后台进程自己收」**（两通道）：临时负载、探针这类后台脚本由启动它的同一个脚本在退出时按进程树结束干净（Windows `taskkill /PID <pid> /T /F`）；PID 记在每次调用唯一的文件里，不要每次清空同一个文件再写（两次调用相撞时后一次的清空会让前一次的 PID 无人认领）；给进程本身设自毁时限兜底；中止过后台任务先按 PID 文件逐个查、再按脚本名过滤命令行列一遍进程，确认没有残留（`detect` 的 `machineHygiene` 只作旁证——它只在机器负载高时才列进程）。起因：2026-12-22 一批没回收的负载进程烧了约 10 个核近 5 小时，期间六轮全量出假失败。
  - **编排器（`e2e-orchestrator.mjs` 0.7.0 → 0.8.0）透传底座的「机器卫生」预检行**：`detect` / `start` 借用底座自己的 `env/lib/machine-hygiene.mjs`（`probeMachine` + `assessMachine`，只看不动；模块不在、导出对不上、超时或读不到进程清单都静默跳过，不挡一轮）——CPU 基线高的行进 `warnings` 与 `start` 的 `hints`，本套件没登记的 Playwright 进 `blocking`，`start` 在派生前就拦下（退出码 2），不再留下一个注定失败的轮次；本项目自己的编排轮次在跑时它的 Playwright 不算残留，只提示。被拦的轮次 `report` 时从日志解析出预检块（`extractPreflight`）带进状态与结果附录（环境表加「预检 · 机器卫生」「预检失败」行、`logTail` 前置），`nextStepOf` 指明按 PID 结束残留再重试、不要用 `--force`。
  - **分级加固**：没有可用的测试结果（预检 / 起环境失败、`--grep` 没命中）时一律「未分级」——此前「退出码 1 + 无报告」会落进普通分级被定成 P3「全部按预期通过」，与附录里「这组 0 不表示通过」的说明自相矛盾。
  - **结果附录按项目拆耗时**：`summarizeResults` 按项目累计每条结果的耗时与起止（重试也算），`timings` 多一个 `projects` 数组（执行数、耗时合计、占各项目合计的占比、相对运行段起点的起止，并行项目可重叠），附录「按项目」表 TS 通道加三列；Python 通道不记录分段，表不变。
  - **全量提示运行时现算，不写死数字**：全量 `start` 时跑一次底座自带的 `--list` 取收集条数（记进 `run.json` 的 `discoveredTotal`；默认全量里只在微服务里才成立的用例带原因跳过，提示写明「收集 N 条 ≠ 执行数」），整轮耗时与运行时取本项目上一轮跑完的全量归档（`lastFullRun`，优先同模板版本）；取不到就只说「远超单条命令的时限」。
  - 铁律 2 / 6 与阶段 3 的说明去掉写死的规模、耗时与自带跳过条数（以 `start` 的提示与附录标签为准）；阶段 0 排障表加机器卫生三行（跳过 / 高负载 / 残留 Playwright）；`references/ts-test-index.md` 是唯一保留精确数字的快照（默认全量 694 条、带 `--with-service` 704 条、`--list` 收集 704；分项目与逐目录数随模板版本变），`fix-loop.md` / `environment.md` / `report-format.md` 同步去数字并补预检行。
- **`tool-upgrade`** 0.13.7 → 0.13.8：升级后回归的规模与耗时改为不带数字的口径（几百条、远超单条命令的时限，实际看 `start` 的提示；旧版写死的 704 条 / 约 26 分钟随「不写死」批次移除）；底座自带跳过的说明改为以附录标签为准；Phase 4 的影响分析补「跨版本的行为变化也列进合并后风险」——以框架仓 `backend/changelog.md`「升级注意」与 `docs/framework-overview.md`「升级时要注意的行为变化」为准，并给出本批的例子（IP 黑名单开始拦截、`auth/login` 与 `auth/refresh` 只认应用签名、需改密令牌一律 403、内置按钮的权限标识禁改）。
- **`tool-env-config-extract`** 0.1.1 → 0.1.2：`references/known-keys.md` 的基线行与「表里的键是 …」改成不带版本号的指向（基线版本统一记在 framework-guide「校准基线」，随「不写死」批次）；`IpBlackList:Enabled` 进「2026-11 之后才进框架的键」与第 4 节的行（默认 `true`；Service 模板的配置文件没写、代码默认同样启用；升级后旧库里已有的未过期封禁记录立即被拦）。
- **`be-cache`** 1.3.1 → 1.3.2：「Admin 内置 11 个缓存域」去计数（清单以生成项目 `Tools/{ProjectName}.Cache/Domain/` 实际为准，方法清单仍指 `references/admin-cache-domains.md`）。
- **钩子**：`hooks/hooks.json` 的 Stop 测试门提示词——`permission-matrix.mjs` 的登记要求改为 Admin 模板 0.0.81 起；「底座自带的隔离不算」的括注改为不带版本号的口径（有没有、有几条以结果附录第 5 节的【底座自带的隔离】标签为准，随模板版本变；插件 `README.md` 与仓库根 `CLAUDE.md` 的同句同改）。
- **发版断言**：`STALE_CLAIM_RULES` 把「Admin 模板 0.0.79 不得写成『起』」扩成空号规则——命中 WebAPI 0.0.40、Admin 模板 0.0.79 / 0.0.80、Service 模板 0.0.66、`create-thirdnet-admin` 0.0.50，带「→」的基线迁移用前瞻直接排除在命中之外；同一行写明「空号 / 未发布 / 没推送」豁免，表格前两格是日期的历史行豁免（`HISTORY_ROW`）。底座规模那条并入 `666 条 / 约 660 条 / 660 多条`，`why` 改为指向快照文件的口径（现行数字不再写在规则里），同样豁免带日期的历史行。另有几处 `why` 文案里的版本号换到发布号。
- **发版断言「不写死」组（`VOLATILE_FACT_RULES`，新规则组，输出 `FAIL 不写死`）**：随框架 / 模板发版变化的事实不写死在技能与手册里，三条规则——① 规模与耗时（条数、自带跳过条数、耗时）只许出现在 `flow-test/references/ts-test-index.md` 的快照；② 「现行基线」式的版本说法（「0.0.NN 的底座 / 源码」「基线：…」「表里的键是 …」「按 … 0.0.NN 整理」）只许出现在 `framework-guide`「校准基线」与快照文件；③ 手册里的清单计数（控制器、顶层键、公共组件、组合式函数、中间件、DbSet、缓存域、API 模块、内置按钮等，两种语序、中文数字认两到十不认「一」）一律不写。豁免带日期的历史行；规模那条另豁免命中前带版本限定（0.0.7x / 及更早）的历史举例；「X 起」「X 及更早」是引入标记、不在命中范围。
- **纯版本号平移（不升版本）**：`be-data`（`references/dbcontext-and-queries.md`）、`flow-review`（`references/review-rules.md`）、入口技能（`references/cross-side-contracts.md`）、`tool-mcp`。入口技能 `thirdnet-fullstack` 4.2.0 → 4.2.1（跟随插件版本）。
- **文档**：仓库根 `README.md`、`CLAUDE.md`（版本行、测试门、「过期说法」说明加空号规则、`be-auth` 摘要补 `ApplicationSignature`；「版本号多处同步」补「不写死」规则组的说明、技能编写约定加「随发版变的事实不写死」一条）、插件 `README.md`（同，发版说明补「不写死」组）、《全栈开发手册.md》（V2.18；《新手上路操作手册》1.5 正文之外，手册与新人手册各章正文的测试条数 / 耗时改成量级说法、走查样例报告的数字换占位——随「不写死」批次，带日期的记录行不动，聚合版重构建）。

### 测试

- `node scripts/check-layout.mjs` 全过：版本五处（thirdnet-fullstack 4.2.1，目录清单 0.113.0 的引用同步）、34 个自有技能、七组结构断言、过期说法（含新的空号规则）、不写死（含新规则组）。
- `node --test scripts/check-layout.test.mjs` 77 → 78 → 80：空号规则的正反夹具并入「过期说法」用例（写成「起」与「及更早」的边界、三种包名写法报；写明空号、带「→」的基线迁移、日期在第一格或第二格的历史行、现行口径不报），新增仓库副本变异 1 条（往 `be-api` 写回「create-thirdnet-admin 0.0.50 起」→ FAIL 且退出码 1）；「修后的真实技能文档行不误报」的 14 行镜像同步到当前技能正文；`q2.md` 夹具换成发布号。同日再加「不写死」一组：纯规则正反夹具 1 条（三条规则的命中、豁免、归属文件允许、「X 起」不误报、中文数字「一」不认），仓库副本变异 1 条（规模 / 基线 / 清单计数各写回一处 → FAIL 且退出码 1）；既有两处断言同步规模规则的 `why` 新文案与手册章节的新行（守护断言逮到章节改口径正是它的职责）。
- `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs` 79 通过（两处注释同步）。`node --test …/e2e-orchestrator.test.mjs` 96 → 106：机器卫生（模块缺失静默跳过、高负载行进 `warnings`、残留 Playwright 进 `blocking`、本项目有轮次在跑时只提示不拦）、`extractPreflight` 的块切分与 PID、按项目耗时（`summarizeResults` 累计与重试、`timingsOf` 占比与起止、附录三列、Python 无列、零耗时 share 为 null）、被拦轮次的 `preflight` / `logTail` 前置 / `nextStepOf` 指 `taskkill`、有退出码无结果 → 未分级、`checkBeforeStart` 提示现算（有数与无数两种）、`countPlaywrightTests` 解析、`lastFullRun` 挑轮次。既有 timings 全等断言补 `projects`，`SAMPLE_REPORT` 夹具补 `startTime`。本机 1 条失败与本次改动无关：`detectProject` 的共享基础设施探测在本机 Docker Desktop 未运行时报 `unknown`（期望 `absent`），基线时即失败。
- 其余套件计数不变：`e2e-coverage` 20、`e2e-isolation` 17、`e2e-shared-infra` 7、`scan-config-usage` 43、发布套 57（`release-status` 12、`svn-release` 14、`config-export` 7、`scaffold` 6 + `check-onboarding` 5 + `framework-sync` 2、`jenkins-admin` 4 + `job-config` 5、`jenkins-release` 2）。
- 《新手上路操作手册》：`python docs/new-hire-manual/tools/build.py --root docs/new-hire-manual` 通过（1838 行），`python -m unittest discover -s docs/new-hire-manual/tools -p "test_*.py"` 17 通过。

### 顺带发现

- **0.0.81 生成项目编译有 1 个警告**：框架仓发版记录写明，用发布包生成的项目 `dotnet build` 有 1 个 CS8604（`Services/SysMenuService.cs`，来自「内置按钮的权限标识禁改」那条修复）。框架仓 `main` 当天已修（`f681803`：拦截条件先判非空再查 `BuiltInButtonPermissions`，等价的条件改写、行为不变）。本插件的「`dotnet build` 应为 0 警告」规则（`flow-backend`、`flow-review`）按用户确认保持不动、不加例外：升到带修复的模板后自然回到 0 警告，在那之前按规则如实报告即可。
- **框架仓已准备、尚未发版的 Admin 模板 0.0.82**（`bab14a9`，2026-12-23 11:31，本地提交、未推送；服务器上是 0.0.81）：带两批——上面的 CS8604 修复，与 E2E 底座的「机器卫生」预检和逐步耗时（`f48b88a` / `b2aa90c`）。后者是 `env:up` 的预检末尾多一步、只看不动：本套件上一轮没登记的 Playwright 还在跑就拦下并列出 PID（它是 `run-isolated` 的普通子进程，`env:down` 够不着）；CPU 基线达到 50% 只警告、列出最吃 CPU 的 5 个进程；`test:isolated` 三步与 `smoke` 每步另起一行打印用时。框架仓 changelog 点名「插件仓（`flow-test` 技能与编排器）对应要补的规矩另交」。本次**没有提前写进技能**：未发布的版本号不写成「起」，基线仍是已发布的 0.0.81。核对过它对现行口径的影响——测试条数不变（改的是环境脚本与它自己的单测），编排器读的契约行「[test:isolated] Playwright 退出码：N」没变（逐步耗时是另起的行，不用改解析），CS8604 修复不改行为。**发版后要跟的三处**：① 基线平移到发布号（`framework-guide` 的校准基线与各处「对照 Admin 模板 0.0.81」）；② `flow-test` 补机器卫生（被拦下时按 PID 结束残留的 Playwright 再重试、中断后先查残留、CPU 基线警告是「环境与负载」归因的证据）与逐步耗时的说明；③ 准备号若被跳过，`scripts/check-layout-rules.mjs` 的空号规则要把它收进去。**②的机器卫生一半已在同条目完成**：编排器借底座自己的 `machine-hygiene.mjs` 透传预检行（模块随较新的模板下发，老底座静默跳过），铁律 11 把「中止后先查残留」立成规矩；「逐步耗时的说明」没做——`test:isolated` 三步用时是另起的行，不影响编排器解析，留给下次跟。
- **模板随包下发的 `gitignore.txt`**：4.1.0「待框架仓跟进」那条仍在（注释与忽略规则没变），本次同样没有改框架仓的模板。
- **框架仓 `CLAUDE.md`「插件系统」一章**按用户确认一并换成现行的 34 个四层技能名，「框架侧改动时要同步的事」加两条（改 `e2e-tests/` 的预检与规矩时要同步 `flow-test`；发版号推送之后再让插件仓平移基线）。框架仓其余约 44 处旧技能名的注释与文档没动；同文件「测试」一节里的「81 个 spec 文件」也已过期（现行 `*.spec.ts` 是 135 个框架 spec 加 `business/` 2 个示例），不在本次约定范围内，没改。两个仓库的改动都留在工作区，未提交。

### 未验证

- 没有在本机用发布包实际生成项目、起服务、跑真实 E2E：目录树、配置节、中间件顺序、`ApplicationSignature` 的 401 行为等都是对照框架仓源码与 changelog 得出的。
- 测试底座的数字（704 条、约 26 分钟、逐目录条数、分项目条数）取自框架仓最近一轮全量的结果文件与发版记录（纯读），没有重跑 `npx playwright test --list`，也没有在本机复现。
- 改后的技能没有在真实项目上不带上下文地走过（尤其 `be-auth` 新增的护栏与标识规则、`tool-upgrade` 的行为变化清单）；新人手册主线提示词未改、未重跑。
- 框架仓准备中的 Admin 模板 0.0.82 只读了它的 changelog 与 diff，没有在本机跑过带「机器卫生」预检的底座；上面「对现行口径的影响」是按代码对照得出的。
- 机器卫生模块是否随 Admin 模板 0.0.81 的发布包下发没有实测（框架仓 `e2e-tests/` 工作树里有、模板打包按整目录带上，但没有在装了 0.0.81 模板的生成项目里看过；编排器的借用探测对没有模块的底座是静默跳过，两条路都不挡一轮）。
- 编排器新增的 `--list` 现算、上一轮归档引用与机器卫生借用探测没有在真实套件上跑过一轮全量（单测全部用注入的假实现）；对框架仓自己的套件只做过只读 `detect` 与 `--list` 解析的验证。

## 4.2.0 - 2026-12-22

**发布套：全栈流程加第 8 个环节「发布」**——⑦ 文档与交付之后，代码一直留在工作副本：`svn commit` 靠人手动执行，发布分支、Jenkins 构建与部署、上线前的配置交接都没有技能承接。本次按仓库根的通用前后端发布标准（`deploy-framework/`，Jenkins 替代 Octopus）补齐：一个阶段技能 `flow-release` 做协调入口，六个工具技能各管一段；提交在用户确认计划后由技能执行，审批只在 Jenkins 页面由人点击，目标机上的操作只出命令清单。自有技能 27 → 34 个（阶段 7 → 8、工具 7 → 13），任务 13 → 19 条。

### Added

- **`skills/flow-release/`（1.1.0）**：环节 8·发布，发布套的协调入口。固定七节加场景编排表（场景 → 任务 id，发版断言核对）。步骤：`release-status` 定位状态 → 提交得修订号 → 按需建发布分支 → 配置交接 → 构建（钉住修订号）→ 部署测试 → 用户验收 →（构建时配置前端按 prod 重建）→ 部署正式（挂起审批只提醒、继续轮询）→ 发布回执，微信小程序组件没有目标机、改为构建后上传到微信（`upload` Job 不设审批，提审与发布在小程序后台人工完成）；另有回滚路径。`references/overview.md`（发布总图与验证状态）、`shared-rules.md`（发布套共用规则的唯一出处：三档 Jenkins 凭据与 SVN 凭据、写操作确认、四眼与审批人名单、审批等待上限、密钥（含小程序上传密钥）、目标机只出清单、框架规则不改）、`scenarios.md`（八个场景的逐步做法与排障速查）。脚本 `scripts/release-status.mjs`：只读汇总接入状态、SVN 工作副本、目标环境的配置填写件、（`--jenkins`）各组件最近构建与待审批输入（小程序组件只有 build / upload，不查待审批），按「接入 → 提交 → 配置 → 构建 → 发布」给出建议与阻断项（有阻断项退出码 2）；兄弟脚本缺失或凭据未配时逐段降级。「是否落后远端」以 `tool-svn-release` 的 `svn status -u` 结果为准（远端连不上时只标注未检查、不算阻断）；「最近构建的 REVISION 与工作副本不同」的提醒拿工作副本当前内容（远端该路径最后改动）比，刚提交后的混合修订号不误报；项目名取清单里的 `project`，目录名不同时顺带写出。
- **`skills/tool-svn-release/`（0.2.0）**：`status` / `ignores check|ensure` / `commit plan|apply --yes` / `branch list|create` / `merge plan|apply` / `tag create` / `log`；解析 `svn --xml`，写操作默认只出计划。提交计划拦下冲突、疑似密钥与生产配置（未纳管的新目录展开到文件，计划里列出文件名）、缺 changelog / spec（「改了代码」只认源文件扩展名 `cs ts tsx js jsx mjs cjs vue html htm wxml wxss cshtml razor css scss less py sql ps1 sh`）；凭据用本机缓存认证，或 `SVN_USERNAME` 加口令经标准输入。`status` 的「落后远端」按 `svn status -u` 的远端更新条目判断——提交后的工作副本是混合修订号，根目录修订号小于远端该路径最后改动，但不是落后（冲突或落后时退出码 2）。`ignores ensure --yes` 在 `config/` 等目录还没提交进版本库、属性设不上时，先写能写的并把待办打印出来（退出码 2）；不带 `--yes` 也先出计划。只有属性改动的提交没给 `--message` 时说明为 `chore: 补齐 SVN 忽略规则`。`references/svn-conventions.md` 是分支模型、布局、发布分支命名、提交说明类型与忽略清单的唯一出处（含新接入项目「`ignores ensure` → 提交 → `ignores ensure` → 再提交属性改动」的顺序）。
- **`skills/tool-config-export/`（0.1.1）**：以 `deploy/.env.example` 为键清单，`gen --env` 生成空值填写件（只追加缺失的键）、`check --env` 只列未填的键名（必填未填退出码 1）、`diff` 对比键变化、`handover --env` 导出不含任何值的配置交接单。键清单里没有键（零配置项目）时 `gen` 不生成填写件、`check` 输出「没有配置键（零配置）」并直接通过、`handover` 不生成交接单。
- **`skills/tool-deploy-standard/`（0.2.1）**：`scaffold.mjs` 用框架 2026.12.2 的项目模板生成 `deploy/project.json`、`ci/Jenkinsfile[.<component>]`（只替换 5 个环境值、`BRANCH` 参数默认值与构建节点标签）、`ci/release-manifest.json`（组件的 `appType` 与按类型的 Job 名）、`deploy/README.md`、`config/README.md` 与运维清单 `deploy/ops-onboarding.md`（普通组件与小程序两套段落）；微信小程序用 `--app-type miniapp-wechat --appid <wx…>`（可选 `--credential-id`、`--robots-test/prod`、`--project-path`）。没给 `--healthcheck-url` / `--healthcheck-command` 时写入的默认健康检查是 `exit 0`（永远通过），`scaffold` 会提示、`check-onboarding` 会告警。指引补齐：`appType` 按目标机上的运行方式怎么选、框架 SVN 地址从哪来（发布管理员确定，不猜不抄示例）、`--build-commands` 必须单行（build-recipes 给出可直接复制并实跑过的例子）、Windows / Git Bash 的路径写法与 `MSYS_NO_PATHCONV=1`、已有 `deploy/README.md` 时怎么并、`<技能目录>` 指什么。`check-onboarding.mjs` 静态自检（含 `BRANCH` 默认值与清单一致性、Job 命名、上传密钥文件）；`framework-sync.test.mjs` 校验技能内的模板与文档副本和 `deploy-framework/` 源一致（源不在时跳过）。可执行框架不进技能。
- **`skills/tool-jenkins-admin/`（0.2.0）**：`jenkins-admin.sh`——`doctor`（含审批人名单与角色成员一致性、小程序上传密钥凭据）、`plugins ensure`、`approvals`、`credentials ensure-username-password | ensure-secret-file`（机密文件，如小程序上传密钥；XML 方式写入、不回显）、`users`、`tokens`、`roles ensure`（多账号，随角色成员写入全局名单 `RELEASE_ENGINEERS` / `RELEASE_APPROVERS`）、`globals ensure … --set`、`ops-jobs`、`nodes`、`jobs apply|delete`、`framework install`、`inventory put`、`backup`、`export snapshot|diff`；`job-config.mjs` 从清单与三份 Pipeline 解析参数生成 Job 配置（普通组件 build/deploy/rollback，小程序 build/upload；SCM 指向项目 SVN 的默认分支与框架的 `pipelineSvnUrl`、制品复制授权）。写操作先出计划，`--yes` 才执行。
- **`skills/tool-jenkins-release/`（0.2.0）**：`jenkins.sh`——`probe` / `trigger`（必填参数显式传齐，不带 `--yes` 只预览；build 的 `REMARK` 可省，`BRANCH` 不传按 Jenkinsfile 里的默认分支）/ `wait`（成功 0、失败 2、挂起审批 10 并输出 `pending-input=<地址>`、超时 11）/ `status` / `console` / `pending-input`；`<p>-<c>-upload` 的参数守卫；不提供也不调用审批。`references/` 记录 Jenkins 2.541.3 上逐项核实的端点（含 `input` 表单的相对 action、机密文件凭据要走 XML）与本地试验台结果。
- **`skills/tool-release-maintain/`（1.0.0）**：巡检（九项）与发布审计、备份与季度恢复演练、框架升级六步与目标机变更、按失败位置定位的排障表、验收清单与 Octopus 迁移步骤；没有自己的脚本，复用两个 Jenkins 工具的命令。
- **路由**（`routing.json`）：`layers.flow` 加 `flow-release`，`layers.tool` 加 6 个；`stages` 加第 8 项，`flow-deliver.next` 改为 `[8]`；`tasks` 新增 `svn-release`、`release`、`release-rollback`、`deploy-onboard`、`jenkins-admin`、`release-maintain`，`deploy-config` 加 `tool-config-export`。
- **发版断言**：`releaseFlowErrors`（`scripts/check-layout-rules.mjs`）接入 `check-layout.mjs` 的技能体系结构（标签「发布编排」）——`flow-release` 的场景编排表恰好一张、列为「场景 / 任务 id / 说明」、任务 id 都在 `routing.json` 的 `tasks` 里。
- **本地试验台**（`deploy-framework/tests/manual/lab/`）：真实 Jenkins 2.541.3、SVN、构建节点、test / prod 目标机，外加微信小程序示例项目（`miniprogram-ci` 替身，不联网）；`pilot.sh` 只用技能脚本把整条链路实跑一遍（正向含环境无关包晋升、prod 回滚、小程序上传，负向四条，同级目录布局），`timeout-check.sh` 单独验证审批等待上限的机制。
- **框架 2026.12.2**（`deploy-framework/`）：在真实 Jenkins 上试跑 2026.12.1 后修订——构建备注留空不再失败；`BUILD_ENV=none` 的环境无关包可以部署（`readJSON` 读出的 `JSONNull` 归一成空串）；审批人改为按 Jenkins 全局名单 `RELEASE_APPROVERS` / `RELEASE_ENGINEERS` 认人，`input` 加 `id` 与等待上限，返回值被解包的写法兼容（prod 回滚与紧急跳过通道因此可用）；`frontendConfigMode=build-time` 的组件构建时必须选 `BUILD_ENV`；制品扩展名与 appType 不符时构建失败；`BRANCH` 默认值写进 Jenkinsfile；新增 `appType=miniapp-wechat`、`pipelines/upload.Jenkinsfile`、`scripts/miniapp-upload.mjs`。

### Changed

- **入口技能** 4.2.0：描述与流程总图加第 8 个环节「发布」，任务路由表加 6 行并改 `deploy-config`、`tools` 两行，计数 34 个（阶段 8、工具 13）。
- **`flow-deliver`** 1.9.0 → 1.10.0：交付说明加「发布就绪」一项（六项）；「下一步」从「流程到此走完」改为指向 ⑧；Step 3.8 说明上线前的配置交接单在发布环节做。
- **`tool-prototype`** 1.3.6 → 1.4.0：提交口径从「`svn commit` 由用户手动执行、技能给出命令」改为「合并完成后交给 `tool-svn-release`：先出提交计划，用户确认后执行」（SKILL.md、两份 references 与 evals 同改）；边界去掉 Octopus 字样，发布指向 `flow-release`。
- **`tool-upgrade`** 0.13.6 → 0.13.7：仍不自动提交，同类措辞改为「SVN 项目可交给 `tool-svn-release` 按计划确认后提交」。
- **`flow-test`** 1.6.1 → 1.6.2：覆盖对账（`e2e-coverage.mjs` 的 `buildCoverage`）改为**先按 `add` 建行、再合并 `decide`**——同一份 notes 里 `decide` 可以改判 `add` 出来的测点（此前报「decide 里的「X」不在清单里」，只能把状态直接写进 add 条目绕过校验；Python 通道的清单全部来自 add，此前一条也判不了）；同一键两处都有时以 `decide` 为准，add 条目的状态字段不再校验、不报「重复」；`decide` 的值写错成 null 时按「不是允许的状态」报出而不抛错。指引口径与实现对齐：`references/coverage.md`（decide / add 的说明、跨轮次改判示例——H5 轮 `add` 登记小程序缺口、微信全量轮 `decide` 判已覆盖；Python 通道沿用 notes 时状态写 `decide`）、`references/report-format.md`（h5 缺口验过后的处理）；`coverage.md` 第 6 节提示与 `next` 的「已存在的测点用 decide」改为「清单里已有的测点（含同一份 notes 里 add 补的）用 decide」，`next` 的 notes 格式指向从 report-format.md 改正为 references/coverage.md。
- **指向补充**：`flow-scaffold` 的忽略规则一节指向 `tool-svn-release` 的 svn-conventions；`flow-backend` 指向 `tool-config-export`（纯指向，不升版本）；`tool-env-config-extract` 0.1.0 → 0.1.1——指向 `tool-config-export`，并加「零配置项目」一节（纯静态站没有运行时配置键：不编造键，`deploy/.env.example` 三个分组各写「（无）」，下游不需要填写件与交接单）。
- **文档**：仓库根 `README.md`（版本行、34 个、阶段 8、工具 13、目录树加 `deploy-framework/` 与 `docs/发布标准-*.md`）、`CLAUDE.md`（技能体系加 7 条、第七组结构断言「发布编排」、常用命令加发布套单测、「可执行脚本」六处 → 七处）、`全栈开发手册.md`（V2.17：更新日志、3.6 的提交口径、4.1 / 4.2 / 4.5 / 6.4）、《新手上路操作手册》1.4（第 8 章总表 34 个、新增 13.5「交付之后：提交与发布」、14.5 / 14.6 速查、15 章版本记录与术语；`contract.json` 的 `required_strings` 加新技能名）。

### 测试

- `node --test plugins/thirdnet-fullstack/skills/flow-release/scripts/release-status.test.mjs` 12 通过：参数、接入状态（有清单 / 无清单 / 多组件）、配置 check 与 Jenkins status / pending-input 的文本解析（含零配置项目的「没有配置键」）、下一步判断的优先级与阻断项（落后远端是阻断、远端不可达只标注未检查）、渲染（项目名取清单、远端不可达不写「落后」）、修订号提醒（混合修订号不误报）；用桩兄弟脚本跑通整条汇总、逐段降级、`--jenkins`，查询失败时不把「没查到」当成「没有构建」，小程序组件（只有 build / upload）不查待审批输入。另在本地试验台的工作副本上用真实兄弟脚本跑过一次（含 `--jenkins`），冒烟修订后又在本机临时 SVN 仓库的混合修订号工作副本上跑过。
- 发布套单测：`tool-svn-release` 14（`svn-release.test.mjs`）、`tool-config-export` 7、`tool-deploy-standard`（scaffold 6、check-onboarding 5、framework-sync 2）、`tool-jenkins-admin`（jenkins-admin 4、job-config 5）、`tool-jenkins-release` 2——连同 `release-status` 12，共 57 条全部通过。
- 框架自测 `bash deploy-framework/tests/run.sh`：14 个测试文件（Bash 9、`node --test` 3、PowerShell 2）全部通过，含四个 Pipeline 的静态检查、小程序上传脚本（假 `miniprogram-ci`）、`project.json` 校验、`release.json` 生成与文档令牌核对。
- `node --test scripts/check-layout.test.mjs` 73 → 77：发布编排的纯规则 3 条（合法与空输入、缺表 / 多表 / 列不对 / 无数据行、未知 id 与格式）加仓库副本变异 1 条；计数字面量与 README 层标题同步到 34 / 8 / 13。
- `node --test plugins/thirdnet-fullstack/skills/flow-test/scripts/e2e-coverage.test.mjs` 19 → 20：新增「decide 能改判同一份 notes 里 add 出来的测点」——add 建行 + decide 判已覆盖时 problems 为空、行 covered（evidence=notes、by 截前三条、byCount 含偶发）；同键以 decide 为准（add 里指向失败用例的错误判定不校验、不报「重复」）；decide 引用两边都没有的键照样报「不在清单里」；decide 的值为 null 按「不是允许的状态」报出不抛错。`node --test …/e2e-orchestrator.test.mjs` 96 条不变（经 `main(['coverage'])` 走到同一处）。历史轮重放：ThirdNet.AI 微信全量轮 20261222-134238 用「add 登记缺口（uncovered / env-missing）+ decide 判已覆盖」的 notes——改前复现「decide 里的「mp-runtime:wechat-final-form」不在清单里」（退出码 1），改后退出码 0、problems 为空，该行判为已覆盖（by MP-RT-101 / 102 / 103、MP-PAGES-011），总数与原报告一致（207 / 222，93.2%，模块 47 / 56），222 行台账只有该行不同（不再沿用 add 条目里 H5 轮遗留的 reason / manual）；重放后轮次目录的 coverage.md / coverage.json 已按备份原样还原。
- `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs` 79 通过（路由变更未影响合规门）。
- 《新手上路操作手册》：`python docs/new-hire-manual/tools/build.py --root docs/new-hire-manual` 通过（1836 行），`python -m unittest discover -s docs/new-hire-manual/tools -p "test_*.py"` 17 通过。
- **本地试验台**（真实 Jenkins 2.541.3，框架 2026.12.2，`linux-static` + 小程序替身）：干净环境 `down → up full → pilot all` 两轮——第一轮 120 项断言全部通过；随后给试验台补了一条「不传 `BRANCH` 按默认分支检出」的断言、修了试验台自己提交说明的编码，在最终代码上重跑一轮 **121 项全部通过**。覆盖提交、按需建分支、配置交接、Jenkins 供给（角色与名单）、构建、test 部署、`BUILD_ENV=none` 同构建号晋升、prod 部署挂起审批、名单内普通账号审批、prod 回滚 Job 与本地回滚、小程序上传，以及同人审批被拒、门槛未过被拒、紧急跳过通道、密钥文件阻断提交四条负向与同级目录布局。全新 Jenkins 上首次运行部署 Pipeline 只需批准 `JsonOutput toJson` 一个签名，上传 Pipeline 没有引入新的待批准签名。技能冒烟的修订动到了试验台也在用的 `svn-release` 命令（`status` 多了 `svn status -u`、`ignores ensure` 的部分写入、`commit plan` 的输出），改完在既有试验台上重跑 `pilot all`：120 项全部通过（比干净重建少的那一项只在全新 Jenkins 上出现）。
- **审批等待上限的机制**：试验台 `timeout-check.sh` 用 1 分钟的替身 Job（同样的 `timeout` 包 `input` 写法）实测——到点构建 `ABORTED`、批准后的步骤不执行、中止后不能再批准，11 项通过。
- **技能冒烟**（2026-12-22）：子代理不带任何上下文、只读各 `SKILL.md`，在本机 `file://` 协议的临时 SVN 仓库上对一个静态站项目走「接入 → 提交 → 导出配置」。三件事都做成（`scaffold` + `check-onboarding` 通过、两次提交拿到修订号、test 的 `check` 通过并导出交接单），但记下 18 个卡点（高 4 / 中 6 / 低 8，其中 2 条是终端环境问题）：提交后混合修订号的工作副本被 `release-status` 误判成「落后远端」并阻断；新接入项目 `config/` 没入库时 `ignores ensure` 写不了、不带 `--yes` 又没有计划可看；Git Bash 把 `--default-branch /trunk` 改写成本机路径；`--build-commands` 不收多行而文档示例是多行；`.html` 改动不触发「缺 changelog」；默认健康检查恒通过却无提示；框架 SVN 地址、`appType` 选择、`<技能目录>`、已有 `deploy/README.md`、零配置项目的处理都没有交代。脚本与文档已按此逐条修订（见 Added 里各技能的说明）并补了单测（`svn-release` 11 → 14、`config-export` 6 → 7、`check-onboarding` 4 → 5、`release-status` 10 → 12）；`build-recipes.md` 的单行示例按原样实跑过（生成、自检、模拟构建命令产出两份制品）。

### 未验证

- Pipeline 里的审批等待时长（主审批 2 小时、紧急跳过与回滚确认 30 分钟）本身没有等到过，只验证了机制；真实的小程序上传没有执行过（试验台用替身，不联网），`miniprogram-ci` 只按官方文档的密钥文件方式实现；`REQUIRES_TWO_PEOPLE=true` 的回滚双人确认。
- 真实目标机上的各适配器与 Windows 节点；公司 Jenkins 与 SVN 的版本、认证、钩子与网络分区；多目标并发与锁竞争。
- `tool-jenkins-admin` 的 `nodes register/remove`、`users ensure`、`tokens create`、`backup`、`safe-restart`、`plugins ensure` 没有经 `jenkins-admin.sh` 在试验台上跑过（试验台 `up.sh` / `lib.sh` 用同样的调用各做过一遍）。
- 目标机上的任何操作都只出命令清单，未实际执行。
- 技能冒烟只覆盖了一个零配置的 `linux-static` 项目与「接入 → 提交 → 导出配置」这一段；多宿主配置、小程序接入、热修分支与回滚没有不带上下文地走过。
- 用真实提示语在新会话里触发发布套（「把这个改动提交并发到测试环境」「上线前导出生产配置交接单」「线上要热修，切发布分支」）、与用户一起看结果再修订——尚未做。
- 新人手册新增的 13.5 提示词（含小程序上传）未在真实项目上实跑。

### 升级指引

- 已在 SVN 下的项目：首次提交前跑一次 `tool-svn-release` 的 `ignores check`，补齐忽略规则后把属性随提交入库。新接入的项目 `deploy/`、`config/` 还没进版本库，属性设不上，按「`ignores ensure --yes` → 提交 → `ignores ensure --yes` → 再提交属性改动」走两次提交（见 svn-conventions）。
- 提交后的工作副本是混合修订号（只改动到的文件前进），`release-status` / `status` 显示的修订号可能小于刚提交的；这不代表落后，发布用 `commit apply` 回报的修订号。
- Jenkins 侧（管理员）：按运维手册 §2 供给必需插件、脚本批准、SVN 只读凭据、各组件的 Job（普通组件 build/deploy/rollback，微信小程序 build/upload）、节点、框架版本与环境清单；用 `tool-jenkins-admin roles ensure` 随角色成员写入审批人名单 `RELEASE_APPROVERS` / `RELEASE_ENGINEERS`（见 `flow-release` 的 shared-rules）；小程序另录上传密钥（机密文件凭据）并在上传节点装 `miniprogram-ci`、登记出口 IP 白名单。
- 已按框架 2026.12.1 接入的项目：升到 2026.12.2 时除了改 `frameworkVersion`，还要用 `tool-deploy-standard` 加 `--force` 重新生成 Jenkinsfile 并重新构建（构建模板在项目 SVN 里，不随框架标签更新）；部署 / 回滚 / 上传 Pipeline 来自框架主干，不需要动。
- 用原型分支同步（`tool-prototype`）的同事：合并后不再手动 `svn commit`，改为确认 AI 给出的提交计划。

## 4.1.0 - 2026-12-21

**新增部署配置提取技能 `tool-env-config-extract`**——运维部署 ThirdNet 项目时没有一份「哪些配置要填、哪些必须沿用旧值」的清单：配置键散在各宿主的 `appsettings.json`、代码读取点和前端 `.env` 里，靠人翻；换服务器时哪些值换了会出事（加密密钥、JWT 密钥对）只有老同事知道。文档里还有三处把生产配置写成「在流水线里替换 JSON 属性值」或「用真实值覆盖 appsettings.json」。本次新增工具层技能，从项目代码里扫出配置来源，产出 `deploy/.env.example` 与配置说明，并把「生产配置以环境变量覆盖为主」的口径接进交付、审查、后端三个环节。自有技能 26 → 27 个（工具 6 → 7 个）。

### Added

- **`skills/tool-env-config-extract/`（0.1.0）**：八步——定范围与接线 → 跑扫描 → AI 复核补全 → 生成 `deploy/.env.example` → 前端单独处理 → 旧配置对比 → 写 `docs/deployment-config.md` → 校验与安全。Admin 主工程与每个 Service 微服务各是一份清单（`deploy/.env.example`、`deploy/<Service>.env.example`，文件头列各宿主必须一致的键）。项目已有 `.env.example` 时以它为基础合并，先备份、不整份覆盖；项目现有 compose 是「`${VAR}` 插值 + `environment:` 映射」风格时不改 compose，把插值变量列进「Compose 部署变量」组并在配置说明里写明哪个服务要加 `env_file:`。
- **清单格式**（`references/env-example-format.md`）：按模块分组（生产必填 → 按现场可选 → Compose 部署变量），每个变量上方固定六项注释——用途、必填 / 可选（括号里写不填的后果 / 默认行为）、对应 appsettings 键、来源位置、是否敏感、是否必须沿用旧值。**敏感值只用 `<CHANGE_ME>` / `<DB_PASSWORD>` 这类占位符**；没单独列出的键在文件末尾一段注释里逐行写「`Xxx:Yyy` 用默认值」。必填键写成普通赋值行，可选键才写成注释掉的赋值。参考文件里的字面示例只有占位值。
- **已知键的部署属性**（`references/known-keys.md`，对照 Admin 模板 0.0.80 / Service 模板 0.0.66 源码，以项目代码为准）：生产必填（连接串、Redis、JWT、`CryptoOptions`、`HelpPage:Url`、`Storage:Local:RootPath`）；必须沿用旧值（`CryptoOptions:sm4_key` / `sm3_pepper`——sm4_key 同时加密手机号密文与 `t_app.channel_config`，换了微信登录报 `channel_not_configured`；`JwtOptions` 密钥对）；交叉校验（容器 `TZ` 与 `DisplayTimeZone` 不一致拒绝启动、Production 下 `AppAuth:WeChatApiBase`、网关与应用不同机时的 `KnownProxies`、Admin 与各 Service 的 JWT 密钥对与 `RedisExtension:KeyPrefix` / `DefaultDatabase`）；安全提示（`SwaggerAuth` 任一为空则不启用、`AdminSecret` 为空管理接口全拒）；项目自定义键怎么判别。只补部署属性，「键是什么」仍指向 `framework-guide`，不硬编码某个项目的键。
- **环境变量映射与注入**（`references/dotnet-env-mapping.md`）：变量名 `:` → `__`、数组 `__0`、优先级 `appsettings.json` < `appsettings.{Env}.json` < 环境变量 < 命令行；`.env` 本身 ASP.NET 不读，由宿主转成环境变量（Compose `env_file`、systemd `EnvironmentFile`、Windows 服务注册表）。**Compose `env_file` 的取值语义已核实**（compose-spec `container_spec.md` 原文 + 本机 Compose v2.40.0 `docker compose config` 实测）：未加引号与双引号的值做变量插值、单引号按字面量；双引号支持 `\n` `\r` `\t` `\\` 转义；行内注释须与值隔空格；`environment:` 优先于 `env_file`（空值也覆盖）；`format: raw`（v2.30.0 起）不插值。所以文件头写明「含 `$` 的值用单引号包起来」。
- **扫描脚本** `scripts/scan-config-usage.mjs`（零依赖，Node 内置模块）：`scan <项目根>` 列出各宿主 `appsettings*.json`（带注释与尾逗号的 JSONC 也认）的键——值只给形态（placeholder / empty / default / real）与指纹、**一律不回显**；后端 `.cs` 的配置读取点（索引器、`GetSection`、`GetValue`、`GetConnectionString`、`GetEnvironmentVariable`、Options 绑定——`Configure<T>` / `Get<T>` / `Get(typeof)` / `Bind`，`Bind(lambda)` 记下所在的扩展方法名，节名写成 `SectionName` 常量的按常量解析）；宿主配置管道线索（`Host.CreateDefaultBuilder` / `CreateApplicationBuilder` / `WebApplication.CreateBuilder` / `Create`、显式 `AddEnvironmentVariables`、`Sources.Clear()`，带文件与行号；顺着 `ProjectReference` 找进 Tools 类库——宿主自己的 `Program.cs` 往往只有一行 `AdminHostBuilder.BuildAdminWebHost`）；前端 `.env*` 键名与 `import.meta.env` 用法；部署资产（compose 的 `${VAR}` 变量、`environment` 段里「应用键: `${VAR}`」的映射——映射式与列表式、键可带引号——、有没有 `env_file`）与 `.gitignore` 现状（按 gitignore 规则求值：注释、`!` 取反、末尾 `/` 目录规则、开头 `/` 锚定、`*` `?` `**` 通配；看每个 deploy 目录下的 `.env` 是否被盖住、`.env.example` 是否被误盖住）。`verify <项目根> [--env <清单>]` 查覆盖率（入库模板里的占位 / 空值键、代码读取键、环境变量读取键三类都要有着落；注释掉的可选赋值算已列出；不带凭据的 Redis 连接不算疑似真实值）、无 `VITE_*`、无疑似真实值、每个变量有注释块、必填键没有写成注释掉的赋值（`required-commented-out`）。`diff <项目根> --old <旧配置>` 逐键出 `keep` / `carry` / `review` / `drop` / `new`；旧文件是 compose 风格的 `.env` 时按 compose 映射把变量名对回应用键（`aliasOf`），对不上的才按字面名字比；必须沿用的键在新清单里缺失（或只写成注释掉的赋值，带 `commentedOut`）时退出码 1。退出码 0 / 1 / 2。选项叫 `--env` 而不是 `--env-file`：后者是 Node 内置选项，Node 24 在脚本路径之后也截获它，脚本根本收不到。脚本只做辅助，清单最终由 AI 结合代码与框架手册复核补全。
- **路由**（`routing.json`）：`layers.tool` 加入新技能；`tasks` 新增 `deploy-config`（提取部署配置 / 生成 .env.example / 旧服务器配置迁移对比）。入口技能的任务路由表同步；`gate` 段没动（编辑清单文件不触发编码门禁）。
- **钩子软提醒**（`hooks/skill-gate.mjs --post`，不阻断）：Write / Edit 了入库的 `appsettings*.json`（`appsettings.Development.json` 这类环境配置除外）、`Dockerfile`、compose 文件时，经现有的 systemMessage 通道提示「交付前用 `tool-env-config-extract` 刷新 `deploy/.env.example` 与配置说明」。合规门 `gate` 段与既有告警规则不变。
- **发版断言**：`STALE_CLAIM_RULES` 新增一条——「CI/CD 直接替换 JSON 属性值」「用真实值覆盖 appsettings.json」写成现行注入方式即报；紧跟「只作 / 仅作兼容方式」的现行写法用前瞻直接排除在命中之外（整行豁免会把「直接替换 JSON 属性值，环境变量只作兼容」这种主次写反的句子一起放过），否定句与「改为 / 降为」的历史说法豁免。

### Changed

- **`flow-backend`** 1.10.2 → 1.11.0：「配置文件约定」的 CI/CD 一条改为生产配置以环境变量覆盖为主（服务器 `.env` 经 Docker Compose `env_file` 注入；直接替换 JSON 属性值只作为兼容方式保留）；「新增配置项」补第三步——把新键登记进 `deploy/.env.example`；「步骤」与「完成判据」同步；「用到的技能」加「部署配置」一行。
- **`flow-deliver`** 1.8.1 → 1.9.0：新增 Step 3.8「刷新部署配置清单（仅当本次涉及配置项或部署方式变化）」；交付说明的「文档更新」项并入配置变更情况；完成判据与「用到的技能」各加一条。
- **`flow-review`** 1.10.1 → 1.11.0：安全性维度 F 加 `deploy/.env.example` 检查项（覆盖全部配置键、无真实值）；`references/review-rules.md` 同步，漏生产必填键记 **Major**。
- **`flow-plan`** 1.0.2 → 1.0.3：`references/backend-spec-template.md`「配置管理」改为环境变量口径，文件表补 `deploy/.env.example`（入库）/ `deploy/.env`（不入库）。
- **`flow-scaffold`** 1.1.2 → 1.1.3：`SKILL.md` 与 `references/project-creation.md`「配置口径」的生产部署一条同改，并指向新技能。
- **`framework-guide`** 1.2.1 → 1.2.2：`references/startup-pipeline.md` 补 `Host.CreateDefaultBuilder` 配置管道的事实；`references/service-template.md`「配置文件管理」补一行指向。
- **文档**：仓库根 `README.md`、`CLAUDE.md`（工具列表、PostToolUse 说明、常用命令加新测试、「可执行脚本」五处 → 六处）、《全栈开发手册》（V2.16：更新日志、4.2 的 flow-backend / flow-deliver 两行、4.5 加行、6.4 加「服务器部署配置」一条）、新人手册（升到 1.3）、插件 `README.md` 同步。

### 测试

- `node --test …/tool-env-config-extract/scripts/scan-config-usage.test.mjs` 43 通过（初稿 31，验收中补 9，审核补 3）：JSONC 解析（注释、尾逗号、字符串里的 `//`）、值分类（占位 / 空 / 默认 / 疑似真实；含模板 `CryptoOptions` 的说明性占位串）、读取点六种写法与 `GetSection("A")["B"]` 的节名拼接、Options 绑定的七种形式（含 `Bind(lambda)` 的扩展方法名、`SectionName` 常量节名）、配置管道线索（文件与行号、`Sources.Clear()`、`Program.cs` → `AdminHostBuilder` 的入口调用对账、顺着 `ProjectReference` 找进 Tools 类库的端到端用例）、`__` 映射、覆盖率判定（三类键、按整行认的「用默认值」、注释掉的可选赋值算已列出）、清单校验（按文件去重、疑似真实值、缺注释块、必填键写成注释掉的赋值报 `required-commented-out`、无口令的 Redis 连接不误报）、忽略规则（通配 / 取反 / 目录规则 / 根锚定）、compose 变量与 `environment` 映射的解析（映射式、列表式、带引号的键）、新旧配置对比（`missingKeep` 才失败、缺失的必须沿用键 `advice` 仍是 `keep`、注释掉的必须沿用键同样 `missingKeep`、值不回显、旧 `.env` 里的注释行、compose 风格旧配置的别名对账）、端到端 scan / verify / diff 与 CLI 退出码。
- `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs` 74 → 79 通过：`configChangeReminder` 纯函数 4 条（入库 appsettings 命中、环境配置不命中、Dockerfile / compose 命中、别的文件不命中）+ 经 `runPost` 实跑 1 条（提醒进 systemMessage，不阻断）。
- `node --test scripts/check-layout.test.mjs` 71 → 73 通过：过期说法新规则的命中与豁免；仓库副本变异用例（往 `flow-backend` 写回「CI/CD 直接替换 JSON 属性值」这句旧说法 → FAIL 且退出码 1，现行口径整份仓库不报）；指向 `project-creation.md` 的链接计数 5 → 7 并加新技能的链接断言；写死的技能计数改成 27 / 28 / 26。
- **全量校验（2026-12-21，最终状态）**：`node scripts/check-layout.mjs` 11 项全过；七份 `node --test`——skill-gate 79、check-layout.test 73、scan-config-usage.test 43、e2e-orchestrator 96、e2e-coverage 19、e2e-isolation 17、e2e-shared-infra 7，合计 **334 通过、0 失败**；新人手册 `python tools/build.py` 重建后 `python -m unittest discover -s tools -p "test_*.py"` 17 条通过。

### 验收：Harness 副本实跑（2026-12-21）

按约定只在 `ThirdNet.AI.Harness` 的临时副本上跑，没有改示例仓库：复制 `backend/ThirdNet.Enterprise.Admin` 与 `frontend/admin`（876 个文件，8.5 MB，去掉 bin / obj / node_modules / dist）和仓库根 `.gitignore`；复制时把 `appsettings.Development.json`、`.env*` 里的值与部署资产里像密钥的赋值行都换成 `<REDACTED>`。照 `SKILL.md` 的八步手动走完：

- **扫描与复核**：脚本给出管道线索 `Tools/ThirdNet.Enterprise.Common/Hosting/AdminHostBuilder.cs:12`（`Host.CreateDefaultBuilder`，从宿主 `Program.cs` 顺着 `ProjectReference` 找到的）、`RelayTunnel` 的 `Bind(lambda)`（扩展方法 `AddRelayTunnel`）、`Storage` 的常量节名、compose 的 3 个插值变量、`envFile: false`、`ignore.patterns.env: false`。AI 复核补上脚本给不了的：模板 41 个键的部署属性、`IOptions<T>` 的叶子键（`RelayOptions` 四个键都有代码默认值）；在两个 `ThirdNet.Vibe.*.dll` 里按名字搜 `CryptoOptions` / `AppAuth` / `DisplayTimeZone` / `ThirdNetGuard` 都没有命中，判定项目引用的 WebAPI 0.0.31 不读这些新键，清单里不列。
- **`deploy/.env.example`（并入版）**：原件先备份为 `.env.example.orig`，原有 3 个 Compose 变量（`POSTGRES_PASSWORD`、`JWT_PUBLIC_KEY`、`JWT_PRIVATE_KEY`）原样保留。结果 15 个变量：生产必填 6（两个连接串、Redis 连接、`JwtOptions` 公私钥、`HelpPage:Url`）、按现场可选 6（`Storage:Local:RootPath`、`Storage:EnterpriseRoot` 直接列出，`Models:RootPath`、`AdminSecret`、`KnownProxies__0`、`Cors__AllowedOrigins__0` 写成注释掉的赋值）、Compose 部署变量 3；文件末尾一段「用默认值」列出 19 个键。敏感值全是占位符。现有 compose 是「`${VAR}` 插值 + `environment:` 映射」、没有 `env_file`，compose 没动，配置说明里写了哪个服务要加 `env_file:`。
- **`docs/deployment-config.md`**：七节（配置分三层 / 启动加载顺序 / 配置项一览 / 必填项缺失时的行为 / 上线验证 / 运维交付步骤 / 待确认项）。前端 `VITE_*` 单独一节：7 个变量加 Vite 内置的 `BASE_URL`，写明构建时注入、会出现在浏览器里、不能当保密凭据；前端工程已有入库的 env 文件，没有另生成 `.env.example`。待确认 5 项。`deploy/README.md` 加了指向块。
- **`verify`**：退出码 0。四处变异各自报出（每处都从并入版原件出发）——拿掉 `Storage:EnterpriseRoot` → `coverage-missing`；把 `AdminSecret` 从注释里放出来并填一个像真值的字符串 → `possible-secret`；加一行 `VITE_X=1` → `vite-in-backend`；删掉 `HelpPage:Url` 的注释块 → `no-comment`。
- **`diff`**（两份假值旧配置）：旧 `.env` 是 compose 风格时，`JWT_PUBLIC_KEY` / `JWT_PRIVATE_KEY` 经 compose 映射对回 `JwtOptions:public_key` / `private_key`，结果是 `present` + `keep` + `aliasOf`，不再报成一删一增；旧 `appsettings.Production.json` 里已经迁进数据库的 `Llm:*` / `Embeddings:*` / `WeeklyReport:*` 报 `removed` + `drop`（代码没有读取点）；把私钥从清单里拿掉（两个名字都不留）→ `missingKeep`，退出码 1。
- **验收中暴露并修掉的问题**（都在扫描脚本与格式规范里，已有单测）：① 管道线索只看宿主 `Program.cs`，找不到 `AdminHostBuilder` 里的 `CreateDefaultBuilder` → 顺着 `ProjectReference` 找并带出处；② `Bind(lambda)` 这种写法认不出节名 → 记下扩展方法名，交给 AI 去读；③ 节名写成 `SectionName` 常量的绑定没有键名 → 按常量解析；④ 注释掉的可选赋值被算成「清单里没有」→ 算已列出；⑤ 段末「用默认值」一行多个键只认出部分 → 按整行认；⑥ 无口令的 Redis 连接被报成疑似真实值 → 不带凭据的连接不算；⑦ 旧配置是 compose 风格 `.env` 时 `diff` 把 JWT 密钥报成一删一增、漏项拦不住 → 按 compose `environment` 映射对账。技能文档同步补了两处：`known-keys.md` 第 0 节「先判版本」（2026-11 之后才进框架的键在旧版本项目里不存在），以及管道线索的判读说明（线索为 false 不等于「环境变量不生效」，要读代码确认）。

**顺带发现的项目问题（没有动，需要 Harness 仓库自己处理）**：

1. **`deploy/.env` 没有任何忽略规则盖住**（`git check-ignore` 无输出；根 `.gitignore` 只忽略 `appsettings.Development.json`），而 `.env.example` 与 README 都写着「.env 已被 .gitignore 忽略」——照说明复制出 `.env` 填了真实值就会入库。建议在根 `.gitignore` 加 `deploy/.env`（保留 `.env.example`）。
2. **`frontend/admin/.env` 与 `.env.production` 带值入库**，其中 `VITE_BASIC_AUTH_KEY` 是签名密钥、会打进浏览器 JS。需要确认它只用于签名且没有和别的密钥复用；`.env.local` 已被 `*.local` 盖住，没有问题。
3. **`appsettings.json` 里 `Cors:AllowedOrigins` 的注释写「为空则允许所有来源」**，与 Admin 模板 0.0.80 的代码（空数组不放行任何来源）相反；项目引用的 WebAPI 0.0.31 以哪个为准没有实测，已记在配置说明的待确认项里。

### 审核修订（2026-12-21）

交付前通读技能正文、五份参考、脚本单测、钩子与工作流接入并逐条实测，确认并修掉的问题：

- **`diff` 把缺失的必须沿用键标成 `drop`**：`CryptoOptions:*` / `JwtOptions:*` 在新清单里缺了时 `missingKeep: true`，但 `advice` 是 `drop`（「确认已废弃」），与「必须原样迁移」相反 → `advice` 恒为 `keep`，缺失只由 `missingKeep` 与退出码 1 表示。
- **注释掉的必填键能通过 `verify`**：`#ConnectionString=…` 被算成「已列出」、`diff` 也算 `present`，可复制成 `.env` 后它就是没设置 → `verify` 新增 `required-commented-out`（注释标「必填」或模板里是占位串的键不能写成注释掉的赋值；可选键仍允许）；`diff` 对只以注释形式出现的必须沿用键照样 `missingKeep: true` 并带 `commentedOut`。
- **模板里 `CryptoOptions` 的占位串被分到 `default`**：`SM4数据加密密钥（至少16字符）`、`SM3查重哈希pepper（建议32字符以上随机串）` 不含原先行里的占位词 → `PLACEHOLDER_HINTS` 补「密钥 / pepper / 随机串」。
- **`.gitignore` 现状只认字面 `.env`**：`.env*`、`*.env`、`deploy/` 都报没盖住，取反也认不出 → 换成小型 gitignore 求值（注释、`!` 取反、末尾 `/` 目录规则、开头 `/` 锚定、`*` `?` `**` 通配；看每个 deploy 目录下的 `.env` 与真实存在的 `.env` / `.env.example` / 环境配置），`patterns.envExample` 用来发现 `.env*` 把示例一起盖住的情况（SKILL.md 第 8 步补了 `!.env.example` 的处理）。
- **compose 列表式 / 带引号键的环境映射认不出**：`- JwtOptions__private_key=${JWT_PRIVATE_KEY}` 与 `"JwtOptions__public_key": "${JWT_PUBLIC_KEY}"` 不参与 `aliasOf` 对账 → `scanCompose` 两种写法都认。
- **管道线索正则没有词边界**：`MyHost.CreateDefaultBuilder(` 也会命中 `Host.CreateDefaultBuilder` → 加 `\b`。
- **文档口径**：SKILL.md 与 CHANGELOG 把注释项写成「七项（含示例 / 默认值）」，格式规范的固定块是六项（默认行为写在必填 / 可选的括号里）→ 统一成六项；`diff` 用法补多宿主 `--env`（不传只读 `deploy/.env.example`，Service 清单里的必须沿用键会被误报）；插件 README 钩子说明的「开发配置除外」改为「各环境配置文件除外」；钩子单测里一条恒真断言换成检查文档提醒在、配置提醒不在。

改动后七份 `node --test` 全过（scan 43 条），并对真实 `ThirdNet.AI.Harness` 只读重扫了一遍：宿主 / 类库 / 入口对账 / 管道证据 / 忽略规则（`env: false`、`appsettingsDevelopment: true`）与验收时一致；验收用的临时副本已删，未重做八步全流程。

### 未验证

- **真实触发与钩子软提醒要更新插件、重启会话后才能验证**：本会话加载的仍是旧版插件缓存（技能列表里没有 `tool-env-config-extract`），下文「验收」是照工作区里的 `SKILL.md` 手动执行的，清单与配置说明由本次会话复核生成；技能自动触发后自己走完八步的产出质量，要到更新插件后的实际使用里才看得到。
- **只在一个项目上验收**：按约定只在 `ThirdNet.AI.Harness` 的临时副本上跑，没有在第二个项目（尤其是带多个 Service 微服务的项目）上实跑；多宿主「每个宿主一份清单」与「各宿主必须一致的键」只有合成夹具的单测。
- **整条注入链路没有在真实部署里验证**：`.env.example` → 服务器 `.env` → Compose `env_file` → .NET 环境变量提供程序，只实测了 Compose 对 `env_file` 的解析（`docker compose config`），没有起容器确认应用读到的值。
- 扫描脚本基于正则：`IOptions<T>` 绑定的叶子键要 AI 读 Options 类源码补，框架在 NuGet 包里读的键靠 `known-keys.md`，两者都会漏掉项目自定义的、脚本没见过的写法。
- **宿主配置管道线索只认四种写法**（`Host.CreateDefaultBuilder` / `CreateApplicationBuilder` / `WebApplication.CreateBuilder` / `Create`）和显式的 `AddEnvironmentVariables`。`CreateSlimBuilder` / `CreateEmptyBuilder` 这类其余构建方式自带哪些配置提供程序，没有查到权威说明（GitHub 上的源码连接被重置，微软文档没有逐项列出），技能里不下结论：脚本只把它们记成入口调用，这类项目要靠 AI 读代码确认环境变量提供程序在。线索为 false 或对不上入口调用文件，都不是「环境变量不生效」的结论。
- **前端只覆盖 Vite 工程**（`.env*` 加 `import.meta.env`）。`frontend/desktop` 这类非 Vite 工程没有纳入，也没有在示例仓库里实跑。

### 版本同步

- `plugin.json` / marketplace 条目 / 入口技能 frontmatter / 插件 `README.md` / 仓库根 `README.md` / `CLAUDE.md`：4.0.0 → **4.1.0**；marketplace 顶层 `metadata.version`：0.110.0 → 0.111.0（插件 `README.md` 与仓库根 `README.md` 引用同步）。
- 自有技能计数 26 → 27、工具 6 → 7：`plugin.json` 与 marketplace 条目的 description（另补「部署配置提取」，keywords 加 `deployment` / `env` / `dotnet`）、插件 `README.md`、仓库根 `README.md`、`CLAUDE.md`、《全栈开发手册》。

### 升级指引

1. **更新插件并重启会话**，做法见《全栈开发手册》2.4「插件更新」。
2. **已有项目**：说「提取部署配置」「生成 .env 清单」「把配置交给运维」即可触发；给了旧服务器的 `appsettings.json` / `.env` 时会逐键出差异表。新增配置项后记得刷新——交付环节会提醒，改了 `appsettings.json` / `Dockerfile` / compose 文件时钩子也会提示。
3. **项目现有 compose 没有 `env_file:`**：技能不会改 compose，按配置说明里写的那一行给对应服务加上，`.env.example` 里的键才会生效。

### 待框架仓跟进

- 模板随包下发的 `gitignore.txt`（`backend/Template/ThirdNet.Admin.Template/content-files/`）注释仍写「生产用真实值覆盖 appsettings.json 或环境变量」，忽略规则里也没有 `deploy/.env` / `.env`。建议改成环境变量口径并补上这两条（保留 `.env.example`）；本次没有改框架仓。

## 4.0.0 - 2026-12-19

**技能体系按项目开发流程重构**——同事反馈插件「整体凌乱、规划与规则不够清晰、命名不统一」。根因在结构：没有总图，路由有四份且靠人工对齐，同一条规则在许多技能里复述，流程、编码规范、框架说明、模板安装四类内容混在一个目录里。本次把 24 个自有技能重排为四层加一组工具、共 26 个，路由收敛到一份 `routing.json`。

### Changed

**结构与命名**

- **分层结构（四层加一组工具）**：入口（`thirdnet-fullstack`，名称不变）、阶段（7 个 `flow-*`：建项 → 规划 → 前端开发 → 后端开发 → 测试 → 审查验证 → 文档与交付）、模块（11 个 `be-*` / `fe-*`）、手册（`framework-guide`）、工具（6 个 `tool-*`）。1 + 7 + 11 + 1 + 6 = 26。
- **阶段技能不带序号**：环节顺序记在路由清单与技能描述开头（「环节 N·」），以后调整顺序不改技能名。
- **入口技能重写为流程总图**：只留三张表（环节表、任务路由表、模块加载表）、任务分解与执行方式；原来的建项步骤、开发流程、子代理派发长例分别归到对应技能与参考文件。
- **阶段技能统一七节**（何时进入 / 前置条件 / 步骤 / 产出文档 / 完成判据 / 用到的技能 / 下一步），只写流程，靠「用到的技能」指向模块技能与手册。原两个工作流里的需求澄清与文档模板拆出新的 `flow-plan`；模板安装章节并入 `flow-scaffold`。
- **模块技能统一三节**（适用范围 / 代码审查清单 / 相关规则），只讲编码规则，并补上代码审查清单。`be-api` 的「框架类型速查」表、`fe-api` 的目录树与 env / 构建模式表收成一行指向手册（手册里缺的事实先补进去）；原两个工作流里复述模块规则的条目一并删去。
- **新增手册 `framework-guide`**：讲框架类库与各模板「提供了什么、结构在哪」，七个参考文件（Admin 模板、Service 模板、框架类库、启动管道、管理后台前端脚手架、小程序脚手架、源与登记表）。搬迁归拢后，对照框架仓源码的校准已在下文「三次评审修订」完成。
- **每条规则只有一个出处**：「测试阶段委派」只在 `flow-test`，「交付前最后一步（全栈审查）」只在 `flow-review`，外部技能安装命令块只在 `flow-frontend` 与三份安装说明，「Admin 模板 0.0.72 起自动识别嵌套布局」只在 `flow-scaffold` 与 `tool-upgrade`，模板安装四步只在 `flow-scaffold`；别处一行指向。

**路由与默认流程**

- **路由清单**（新增 `plugins/thirdnet-fullstack/routing.json`）：分层、环节、任务 → 技能、模块加载时机、合规门的「路径 → 必需技能」规则与外部技能名单都在这一份里。合规门改读清单，检查范围与拦截行为不变；清单缺失或损坏时放行。
- **默认在主会话顺序推进**：按任务清单依次走规划 → 前端开发 → 后端开发 → 测试 → 审查 → 交付，同一时间只有一个后端写者。`backend-developer` / `frontend-developer` 两个子代理改为点名才用——你明确要求并行（或问怎么提速）时，才按「契约冻结 → 并行派发 → 汇合」派发。
- 目录清单（marketplace）0.109.0 → 0.110.0。

**连带改动**

- **技能描述**统一为三句（做什么 / 何时用 / 边界），不超过 300 字符；触发词保留，自然语言触发不受影响。
- **钩子与子代理**：合规门规则与外部技能名单改由路由清单派生；四道收尾门（文档、注释、审查、测试）的判定不变；两个子代理的强制调用改为新技能名。
- **文档**：仓库根 README、CLAUDE.md（新增「技能编写约定」）、《全栈开发手册》（第 4 章按四层重写，V2.13）、新人手册（升到 1.1）同步；入口评测三条按新默认流程重写。
- **发版断言**新增：路由清单结构、大脑三张表与清单一致、技能写作约定、规则的单一出处、插件 README 分层，以及 23 个旧技能名不得再出现在技能 / 子代理 / 钩子提示词 / 仓库级文档里。

### 新旧技能名对照

24 个旧技能里入口 `thirdnet-fullstack` 没有改名，其余 23 个改名如下；另有 `flow-plan`、`framework-guide` 两个新技能没有旧名。

| 旧名 → 新名 | 说明 |
|------|------|
| `backend-workflow` → `flow-backend` | 后端开发环节；其中的需求规划拆入 `flow-plan` |
| `frontend-workflow` → `flow-frontend` | 前端开发环节；其中的需求规划拆入 `flow-plan` |
| `net-microservice-generator` → `flow-scaffold` | 并入建项环节的微服务创建步骤 |
| `admin-template-setup` → `fe-admin` | 安装章节并入 `flow-scaffold`，模板结构说明并入 `framework-guide` |
| `uniapp-template-setup` → `fe-miniapp` | 同上 |
| `net-api-developer` → `be-api` | — |
| `net-efcore-developer` → `be-data` | — |
| `net-auth` → `be-auth` | — |
| `net-cache-use` → `be-cache` | — |
| `net-background-job` → `be-job` | — |
| `net-enum-dict` → `be-dict` | — |
| `api-typescript-spec` → `fe-api` | — |
| `vue-enum-dict` → `fe-dict` | — |
| `design-apple` → `fe-style` | — |
| `fullstack-review` → `flow-review` | 审查验证环节 |
| `e2e-testing` → `flow-test` | 测试环节 |
| `thirdnet-doc-generator` → `flow-deliver` | 文档与交付环节 |
| `thirdnet-template-upgrade` → `tool-upgrade` | — |
| `proto-workflow` → `tool-prototype` | — |
| `thirdnet-mcp-setup` → `tool-mcp` | — |
| `token-usage-analysis` → `tool-token-usage` | — |
| `md-to-word` → `tool-md-to-word` | — |
| `thirdnet-digital-twin` → `tool-digital-twin` | — |

### 评审修订（2026-12-20）

- **口径统一**：「四层」统一表述为「四层加一组工具」；`thirdnet-fullstack` 从「两张表」改为「三张表」；`CLAUDE.md` 的技能骨架约定改为与实际 / 断言一致（固定标题必须齐、顺序不限、可另加标题）。
- **术语统一**：运行时文本中的「协调技能」「大脑」统一为「入口技能」。
- **规则归位**：`framework-guide/references/service-template.md` 的「配置文件管理」只留模板事实（完整模板、示例、配置项说明），配置写法规则迁到 `flow-backend` 新增的「配置文件约定」；`framework-guide` 手册定位改为「以陈述事实为主」；`SINGLE_SOURCE_RULES` 新增第 6 条。
- **清理**：删除未被引用的 `flow-scaffold/references/project-init.md`；合并 `flow-deliver` 重复表行、把 `flow-frontend` 的「移动端兼容」移为独立小节、删除 `be-auth` 空壳「完整流程」小节；`miniapp` 任务路由补「新模块先过 ② 规划」；`flow-backend` / `flow-frontend` 的「执行规则」统一为逐字相同；`shared-rules.md` 修正合规门核验方式的描述。
- **断言**：新增参考文件孤儿、执行规则一致检查；写作约定新增描述「恰好三句、以「。」结尾、非阶段不以「环节」开头」检查。
- **模块技能**：逐块核对后确认 `be-data` / `be-api` / `be-cache` 的示例与 references 是「精简模板 vs 完整示例」的互补内容，无整块逐字重复，不做删减。

### 二次评审修订（2026-12-20）

- **流程顺序**：`tool-upgrade` 的 Phase 2 判定表把 `e2e/` 下归模板所有的文件单列一组，Phase 3 先跳过、留到「升级后回归」第 2 步落地；第一轮括注改为「`e2e/` 模板文件未更新时，其余升级已落地」。
- **SVN 忽略口径**：忽略规则做法收归 `flow-scaffold/references/project-creation.md`「忽略规则」（SVN 不读 `.gitignore`，设 `svn:global-ignores` / `svn:ignore`，提交前 `svn status` 确认）；`flow-backend`、`flow-scaffold`、`flow-review/references/review-rules.md` 同步；`STALE_CLAIM_RULES` 增加对应条目。
- **分工与钩子表述**：`framework-guide`、插件 / 根 `README.md`、`CLAUDE.md`、《全栈开发手册》、入口技能的分工与钩子表述同步——编码规则含阶段技能的端级通用约定；钩子只拦截不自动加载技能；补 ZCode 空 transcript 时合规门 fail-open 的说明。
- **锚点与清单**：`cross-side-contracts` 的「两端工作流」「代码规范速查」改为模块技能 / `be-api` DTO 规范；`tool-mcp/references/mcp-deep-dive.md` 的双库指向改为 `be-data`「双数据库上下文区别」；`flow-review` 的审查清单来源点全 11 个模块技能、八件套构成对齐 `flow-backend`。
- **单一出处**：轻量路径定义收归入口技能「任务分解」末尾，阶段技能只写一行指向；`SINGLE_SOURCE_RULES` 新增第 7 条。
- **单侧规划**：`flow-plan` 的文档表与完成判据按「涉及后端 / 涉及前端」限定。
- **合规门收紧**：小程序新建页面 `anyOf` 收紧为 `fe-miniapp` / `frontend-design`（`fe-admin` / `fe-style` 对小程序仅作参考，不再满足），规则提示、README / CLAUDE 摘要与测试同步。
- **钩子缓存**：`skill-gate.mjs` 写缓存时顺带清理 7 天未更新的 `thirdnet-skillgate-*.json`（每个缓存文件至多每 24 小时触发一次，失败静默），补纯函数测试。
- **技能版本**：`CLAUDE.md`「技能编写约定」新增技能版本维护规则；本轮补 bump：`flow-backend` 1.10.0、`framework-guide` 1.1.0、`flow-scaffold` 1.1.0、`flow-frontend` 2.12.1、`flow-review` 1.9.1、`flow-plan` 1.0.1、`tool-upgrade` 0.13.5（根 `README.md` 同步）。
- **顺带修复**：删除 `tool-upgrade` 与 `tool-md-to-word` frontmatter 中各一条重复的旧 `description` 行；发版断言的「自有技能入口」新增 frontmatter 重复键检查。

### 三次评审修订（2026-12-20）

处理评审剩余的四项可选优化，并按框架仓 `feature/rbac-e2e-coverage` 分支源码（WebAPI 0.0.40 / Admin 模板 0.0.79 / Service 模板 0.0.66 / `create-thirdnet-admin` 0.0.50，均未发布）把框架手册与规则技能整体校准一遍。

- **framework-guide 对照源码校准（1.1.0 → 1.2.0）**：「校准基线」自报的 8 项缺项全部处置——新增「包版本从哪里看」（唯一出处）；admin-template 新增 Admin 主工程 `appsettings.json` 的 18 个顶层键与四个范例接口，启动链补 `DeptNameUniquenessGuard` 与 `AppWeChatAppIdBackfill`；backend-framework 列全 `ThirdNetDbContext` 的 12 个 `DbSet`，新增「scope 目录」与「可复用扩展点（集中清单）」，授权表改为默认策略 + `ManagerUser` / `ApiKey` 终端策略 + 范围授权；service-template 补 API Key 的完整路径、401 / 403 口径与「先升 Admin 再升微服务」，`Program.cs` 改为四项启动调用，appsettings 模板按源码补齐 12 个键、Redis `KeyPrefix` 改回模板值 `admin.api`；web-template 新增「本地启动」「脚手架 CLI（创建模式）」「安装后验证要点」与 Scope 候选下拉的事实（组件 11 个、Composable 14 个）；minigram-template 新增 CLI 参数表与「安装后验证要点」。计数都带版本限定，「校准基线」列出未验证项。
- **授权模型连带同步**：`be-auth`（1.3.0 → 1.4.0）按新授权模型重写 API Key 认证（走 `Authorization: Bearer sk-…`，只到标了 `[ProviderAuthorize]` 或 `ApiKey` 策略的接口）、终端隔离（`AdminControllerBase` 上的 `ManagerUser` 策略：小程序令牌 403，API Key 与应用签名 401）、范围授权的四种组合、`ScopeResolver` 的登录 / 重签口径、小程序登录的 `scope` 与 `client_id`、`ThirdNetGuardOptions` 三项、菜单权限标识防提权，审查清单与 `rbac-flow.md` 同步；`be-api`（1.7.0 → 1.8.0）写清两类不继承 `AdminControllerBase` 的例外原因与微服务启动时的接口重载检查；`be-data`（1.4.0 → 1.4.1）改掉「自动发现所有已注册 DbContext」，`Program.cs` 示例改为四项启动调用；`flow-review`（1.9.1 → 1.10.0）审查规则换掉旧守卫 / `[AllowMiniAppUser]` /「Service 不调」三行，新增策略组合、请求头、scope 声明三行；`flow-backend`（1.10.0 → 1.10.1）类库版本锚点改为 `.csproj` 的 `PackageReference`；`tool-mcp`（0.1.3 → 0.1.4）框架库表清单补 `t_scope_catalog`。根 `CLAUDE.md`、插件 `README.md`、《全栈开发手册》的 `be-auth` 摘要同步。
- **模板版本查看口径**：实测 `dotnet new list` 不带版本，版本要用不带参数的 `dotnet new uninstall` 看。`flow-scaffold`（1.1.0 → 1.1.1）里「`dotnet new list` 显示版本」的 13 处说法订正（`SKILL.md` 2、`project-creation.md` 5、`service-creation.md` 3、`template-install.md` 3；另 `service-creation.md` 类库版本口径 1 处不计入），Service 的类库版本口径从 `Directory.Build.props` 改为模板参数 `--VibeCommonVersion` / `--VibeWebAPIVersion`。
- **描述压缩**：`be-data`、`be-api`、`fe-api`、`tool-mcp`、`tool-token-usage` 的描述从 292–297 字符压到 277–279 字符（折叠空白后），三句结构、触发词与边界不变，只压缩并列与分隔；`be-auth` 描述补 scope 触发词（278 字符）。不 bump 版本。
- **钩子误报修复**：`skill-gate.mjs --post` 对 Edit 的 `new_string` 片段只查「片段内可判定的违规」（禁用动词、匿名对象返回、不合规路由、模型文件的定长 varchar 与数据注解）；缺 `[ProducesResponseType]` / 权限标注、DbContext 拆分、单文件单类型、前端 Real + 工厂这些属性存在性与整文件完整性检查只对 Write 生效，不再因属性标在片段外而误报；`[DbBulk]` 例外按落盘后的整文件判断。新增 6 个测试，`CLAUDE.md` 与插件 `README.md` 的钩子说明同步。
- **evals 补齐**：22 个技能各新增 `evals/evals.json`（每份 2 条：主触发情境 + 关键边界），26 个自有技能现在都有 evals。
- **断言**：`STALE_CLAIM_RULES` 新增 4 条——API Key 的旧请求头 `X-API-Key`、已删除的终端守卫 `ManagerUserTypeGuard` 与放行标记 `[AllowMiniAppUser]`（含 `ThirdNetGuard` 节已删的三个键）、微服务「只调 `InitializeDatabasesAsync`」的旧启动流程、用 `dotnet new list` 看版本；豁免词先定（已停收 / 已删除 / 不再 / 旧口径 / 历史口径 / 带版本限定的「及更早」），测试补命中与豁免两组用例。
- **逐条对源码复核后的订正（2026-12-20）**：按框架源码核对后订正 `admin-template.md` 的 `AdminControllerBase` 旧版本差异与两个配置键说明（`DefaultConnectionString` 的框架库内容、`JwtOptions.type` 不参与签名算法选择）、`be-api` 的 `[AllowAnonymous]` 标注位置（机对机 `login` / `refresh` 不标匿名）、`backend-framework` 的 `Provider` 四种组合与全局守卫表述、`service-template` 的匿名端点与刷新 `invalid_user_type` 边界、`be-auth` 的 scope 目录 / API Key 401 与 403 / 不继承基类接口限定 / 三层授权括注、`flow-review` 的例外清单与版本限定，并同步 `be-auth` eval ③ 的微服务限定；`STALE_CLAIM_RULES` 四条规则的版本限定与否定 / 迁移动词豁免同步调整（`X-API-Key`、终端守卫、Service 只调、`dotnet new list`），测试补命中与豁免用例及真实文档行回归组。
- **四次评审的订正（2026-12-21）**：上一条订正里有三处历史半句写错——旧守卫 `ManagerUserTypeGuardAttribute` 是动作过滤器，授权放行后才执行；0.0.39 及更早带 `[Authorize]` 的管理端接口对小程序令牌本来就是授权层的空体 403，带 `invalid_user_type` 的只有管理端匿名接口带小程序令牌与刷新令牌跨终端两种请求（`backend-framework.md`「过滤器」、`be-auth`「App 用户认证体系」、`flow-review` 审查规则「App 端两层认证」一行）。另订正三处「改了一处、漏了同一事实在别处」的残留：`flow-review` 审查规则安全性一节的「两个守卫」（全局守卫只剩一项）、`be-auth`「Token 过期检查」里 `DefaultAccountTokenTimeCache`「为内存实现」（实为恒返回未命中）、`service-template.md` 配置项表的 `JwtOptions.type`「密钥类型」（没有读取点，与 `admin-template.md` 同口径）。顺带修掉 `be-auth` 三层授权括注的「见上文」（实为下文），给 `ManagerUser` 端点 401 的说法补上「不叠 `[ProviderAuthorize]`」的限定（叠了时 API Key 是 403），scope 候选下拉的两个弹窗统一按页面标题叫「API Key 管理」与「应用管理」（原写「接入应用」，易与 `t_app` 混淆；`web-template.md` 两处同）。存量的四处一并订正：`be-auth`「三层授权」里管理端 JWT 声明清单的论据（登录时按所用应用追加应用角色声明，默认策略与 `ManagerUser` 策略的应用角色检查读的就是它，原写「Admin JWT 只有 user_id / user_type / dept_id / admin_roles / name 这几个声明」）、「第一层：角色授权」的示例换成 `ThirdNetAuthorizationHandler` 的真实检查方式（原放的是第三层的 `PermissionAuthorizationHandler`，后者移到第三层）、`admin-template.md` 的 `TokenCache` 成员补全会话级读写、`be-auth` 的 `AccountTokenKeyProvider` 说明（生成 key 段，不是「基于 Redis 实现」）。`STALE_CLAIM_RULES` 再加三条（全局守卫的数量、默认实现「内存实现」、`type` 当密钥类型），测试补命中与豁免用例，「真实文档行」回归组扩到 20 行并加同步断言（回归组里的行不再是正文原行时测试失败）。涉及的技能版本已在本版本 bump 过，不重复 bump。
- **框架合入 `main` 后的复核（2026-12-21）**：框架仓的授权模型分支（`feature/rbac-e2e-coverage`、`feature/apikey-permission-hardening`）已合入 `main` 并删除，Admin 模板版本 0.0.79 → **0.0.80**（0.0.79 只存在于仓库历史，没有发布）。逐项复核的结论与改动：
  - 产品代码相对上次校准零变化（只有版本号，以及 `ApiKeyService` 一条 XML 注释的订正：「scopes 为空」表示这枚 Key 不带任何 scope，不是「不限制」）——技能里的产品事实不用改，`be-auth` 补了一句说明。
  - **版本号与基线**：8 个文件 20 处「Admin 模板 0.0.79」改为「0.0.80」（「X 起」与「对照 0.0.80 的源码」；「0.0.78 及更早」的说法不变）；`framework-guide` 与 `be-auth` 的校准基线改为框架仓 `main`；发布状态改成可核实的口径（`create-thirdnet-admin` 0.0.50 未发布、npm 最新 0.0.49；.NET 包的发布状态本机核实不了）。
  - **测试底座（Admin 模板 0.0.80）**：RBAC E2E 全量覆盖已落地——123 个 spec、666 条用例（`npx playwright test --list`，原 506 条），`09-permission-matrix/` 新增端点横扫与对账。`flow-test` 的 `ts-test-index.md` 按新底座重写；`SKILL.md`、`case-design.md`、`environment.md`、`fix-loop.md`、`report-format.md`、`coverage.md` 与 `tool-upgrade` 补齐四件事：① 项目自有端点必须登记进 `e2e/business/permission-matrix.mjs`（`PROJECT_MATRIX_ROWS`），否则对账用例 `PERM-LEDGER-002` 变红——补进阶段 2、推导规则、自检清单、收尾清单（`cross-side-contracts.md`）、审查门（`flow-review`）与 Stop 收尾门（`hooks.json`），`tool-upgrade` 补「升到 0.0.80 时第二轮固定的红」；登记不等于覆盖（覆盖对账沿静态导入追不到横扫用例，用框架仓现有的结果文件离线验证过）；② `--with-service` 的用法与微服务标记文件；③ 底座自带的跳过（框架已登记缺陷 D15 ~ D21 的 9 条 `test.fixme`、没带 `--with-service` 时 10 条微服务用例）；④ 规模与耗时（微信运行时下约 25 分钟）。
  - **编排器的跳过归类**（`e2e-orchestrator.mjs`）：此前把所有带说明的跳过一律算成隔离，0.0.80 的底座上每轮全量都会被自动定成 P2「用例处于隔离，产品缺陷待修」。新增 `classifySkip` / `countSkips` / `onlyAsideSkips`：按「跳过原因 + 用例所在文件」把跑过但跳过的用例分成四类（本项目隔离、底座自带的隔离、本轮未纳入、没写原因）；`classifyRisk` 不再把后两类计入 P2（P3 的理由里交代条数），结果附录第 5 节给这两类打标签并在表后说明，`nextStepOf` 在跳过全是这两类时指「按本轮范围算全绿，不进修复闭环」；`start` 的全量提示改为「666 条上下、微信运行时下约 25 分钟」。单测 92 → 96（四类判定、分级、附录标注、0.0.80 干净全量定 P3），变异验证通过。
  - **断言**：`STALE_CLAIM_RULES` 再加三条（未发布的 Admin 模板 0.0.79 不得写成「起」、已删除的校准分支名、旧的底座规模 500 / 506 条与 6 ~ 8 分钟），`skill-gate.test.mjs` 的 Stop 收尾门用例补「底座自带的隔离不算」与端点登记两句；「真实文档行」回归组随正文同步（三行）。涉及的技能版本已在本版本 bump 过，不重复 bump。
- **清理分支时带回的两处修复（2026-12-21）**：远端分支 `feat/e2e-testing-production-build-smoke`（12-19 的提交 `863bf31`，写在旧技能名上）一直没有并入 `main`。核对后只保留其中两处现在仍然成立的修复；页面冒烟判定、生产构建产物冒烟脚本与对账口径没有移植（见「剩余事项」），分支随后删除。
  - **Python 骨架的缺陷**（`flow-test` 的 `assets/lib-skeletons/harness.py`）：console 监听器写的是 `msg.location.url`，而 Python 版 Playwright 的 `ConsoleMessage.location` 是字典——每条 console 消息都抛 `AttributeError`，console error / warning 一条也记不进 `findings.json`（本机实测复现）。改为按字典取，`skeleton-python.test.py` 补一条用例钉住。**已生成的 Python 套件要手动同步 `lib/harness.py` 的这一行**（通用层只在生成时拷入，升级插件不会改已有套件）。
  - **`fe-api` 的 Mock 剥离说明按框架当前代码重写**（`SKILL.md`「生产构建排除机制」与「Mock 实现」要点、`references/mock-stripping.md`）：管理后台工程的桩按原导出的形状生成（`vite-plugins/mock-data-strip-plugin.ts` + `mock-data-stub.ts`，`create-thirdnet-admin` 0.0.49 起——用已发布的包核实，0.0.48 及更早一律 `{}`）；原文的「替换为空对象桩（`export const xxx = {}`）」「桩值不影响正确性」与一份用正则提导出名、一律写 `[]` 的「通用实现」都是旧口径。参考文件改为原样收录插件源码（60 行，逐字核对）、补桩的形状规则表与「桩的形状为什么重要」（12-19 的白屏回归）、写明小程序工程的剥离仍是一律 `{}`；新增约定「Mock 数据只在 `MockXxxApi` 的方法 / 构造函数（或惰性初始化的函数）里读，不在模块顶层展开」，代码审查清单与 `flow-review` 审查规则同步。`framework-guide` 的 `web-template.md` 同步两处（目录树补 `vite-plugins/`、剥离那句话改口径），`minigram-template.md` 写明小程序那份的桩是 `{}`。
  - **断言**：`STALE_CLAIM_RULES` 加一条（旧的「一律空对象桩」「桩值不影响正确性」）；新规则要求豁免词出现在命中之前（`exemptBefore`）。同日早些时候加的三条里有两条一并收紧：500 / 506 条那条同样改成 `exemptBefore`，Admin 模板 0.0.79 那条改用前瞻把「0.0.79 → 0.0.80」的历史行排除在命中之外——变异验证发现，一行里既有现行口径又有历史半句时，整行豁免会把写错的现行口径一起放过。测试各补一条这类用例。涉及的技能版本已在本版本 bump 过，不重复 bump。
- **整体一致性评审（2026-12-21，对照框架仓 `main` `34a1fd0`）**：26 个自有技能、钩子、新人手册与根文档逐篇对照框架源码核了一遍，分八片并行核对，每条回到源码复核属实才改。没有发现会让建项或主线流程直接走不通的问题；订正的是「照着做会出错」与「说法与源码不符」两类，另有两处代码缺陷。
  - **前端契约与页面**（`fe-api` 2.8.0 → 2.8.1、`fe-admin` 1.7.0 → 1.7.1、`fe-miniapp` 1.3.0 → 1.3.1）：`RequestConfig` 按管理后台当前代码对齐（`params?: object`、`data?: TData | FormData`、`responseType`、`silent`；不导出 `ApiError`，小程序那份才有）；适配器只在凭据被拒（4xx，408 / 429 除外）时登出，改掉「刷新失败一律登出」的旧说法；菜单名「接口列表」；页面头必须同时接 `HelpBubble` 与 `ModuleHelp`（24 个菜单页都有守护测试盯着）；`useCrudTable` 的泛型与示例换成真实的黑名单页；小程序受保护清单补 `bootstrap/`。
  - **后端接口与数据**（`be-api` 1.8.0 → 1.8.1、`be-data` 1.4.1 → 1.4.2、`be-auth` 1.4.0 → 1.4.1、`be-cache` 1.3.0 → 1.3.1、`be-job` 1.2.0 → 1.2.1、`flow-backend` 1.10.1 → 1.10.2）：写操作统一走 `ExecuteInSerializableTransactionAsync`（可序列化事务 + 序列化失败重试），控制器与 Service 示例不再手写 `BeginTransactionAsync` / `RollbackAsync()`；`ServiceDbContext` 没有 xmin 重试循环；批量写的临时表名、自动事务只覆盖连接串重载、`[DbBulk]` 必须给 `Type`、`IEntityTypeConfiguration<T>`、索引名、可空字段与菜单字段按模板源码订正；登录不预热权限缓存，角色权限 SQL 补 `permission_string` 过滤；缓存 TTL 表删掉两档查无出处的数字（「会话 10 分钟」「外部 Token 2 小时」），角色 ID 列表改为 24 小时，微信 token 写成 `expires_in − 300 秒`；`RedisLock` 没抢到立即返回 false；API Key 的 SHA256 在 Admin 模板的 `CachedApiKeyValidator` 里，不在框架类库；框架类库的命名空间是扁平的 `ThirdNet.Vibe.Common` / `ThirdNet.Vibe.WebAPI`，两处按目录路径写的命名空间订正；`SysUserService` 构造函数节选补齐 10 个依赖。
  - **手册与建项**（`framework-guide` 1.2.0 → 1.2.1、`flow-scaffold` 1.1.1 → 1.1.2）：`AddAdminCacheServices` 在 Cache 工程、配置键 `key` 的白名单、操作日志文档不随模板下发、小程序 9 个包与 token 存储按平台分支、`PASSWORD_PAGE_PATH` 的定义位置、changelog 三件套的 `marked` 15.0.12、`Service/.gitignore` 随包下发、查看器页与模板源码逐字一致、去掉已删除的 `views/redirect/`；`Storage:Local:RootPath` 的模板值是开发机路径 `e:\test\pic`，加了提示。
  - **流程与审查**（`flow-frontend` 2.12.1 → 2.12.2、`flow-plan` 1.0.1 → 1.0.2、`flow-review` 1.10.0 → 1.10.1、`fe-style` 1.2.0 → 1.2.1；入口 `thirdnet-fullstack` 只改文档，版本不动）：SFC 行数的数法与守护测试一致（任意 `<script>` / `<style>` 块都算、同类累加、恰好等于上限不算超、空行与注释都计），并写明守护测试不随脚手架包分发；Admin 工程的页面留在 `src/views/{模块}/`、子组件放同目录 `components/`（放 `src/components/` 菜单路由不到）；spec 模板里的后台任务注册改成 `be-job` 的两行写法；「模板不产出前端文档」改为如实（前端 `spec.md` / `specs/` / changelog 三件套模板自带，只增补）；文档先行的顺序与 `flow-plan` 的步骤对齐；权限串正则放开连字符（框架自带 `api:application:view-key`）；去掉空操作的 `git diff --since`；审查维度补小程序（B5）；主题变量清单去掉已删除的 `--color-avatar-gradient`；任务路由里「仅前端 / 仅后端」两条补上 `flow-test`、`flow-review`，与 Stop 的测试门、审查门一致。
  - **测试与升级**（`flow-test` 1.6.0 → 1.6.1、`tool-upgrade` 0.13.5 → 0.13.6）：微信开发者工具的准备从三步改四步——**要跑微信运行时必须配测试号的 `E2E_MP_APPID`**（游客模式用不了自动化，原文把它写成「人工测微信登录才配」）；无人值守跑微信运行时必须开 `E2E_MP_DEVTOOLS_RAISE`（原文全文未提），编排器 `start` 在本轮走微信运行时且三层配置都没写时自动按 `1` 注入并在提示里说明，用户显式配过则尊重；Python 骨架的移动端文件名统一为 `minigram_ui.py` / `minigram_login.py`（原写 `mobile_*.py`，与骨架里的 import 对不上，调用时才抛 `ModuleNotFoundError`）；`calibrate.py` 不含移动端校验；全量提示的用例数 660 → 666；升级步骤写明多实例项目逐个实例改版本标记、`--nupkg` / `--base-nupkg` 仅单实例生效、`export-merge` 没有待合并文件时退出码为 2、管理后台的 override 清单补 `.env`、合并产物的 role 取值与多实例多一层目录、「固定的红」加限定条件。
  - **工具**（`tool-digital-twin` 2.33.5、`tool-md-to-word` 0.1.3 → 0.1.4、`flow-deliver` 1.8.0 → 1.8.1）：数字孪生的契约模板在 Admin 模板宿主下有三处不兼容（宿主的 `request` 不导出 `ApiError`、`RequestConfig` 没有 `signal`、失败抛 axios 错误）——模板改为按 `status` 鸭子判定，`withSignal()` 只在调用方给了 `signal` 时才挂上去，§10a 写明宿主差异与「宿主下请求不会被取消」；类型检查命令按宿主分写（Admin 宿主 `npm run type-check`）；bloom 强度、入场动画（realistic 没有 `intro` 块，不播）、字体、清单规模、车库占用等说法按 token 与实现订正；扫描线动画的 CSS 时长自始无效（token 数值展平后不带单位），`GlobalTwin.vue` 改为乘 `1ms`，并在浏览器里实测 4000 / 6000 / 0 分别得到 4s / 6s / 0s。**Markdown 转 Word 的转换器**此前只在普通段落嵌图，引用块里的图片被当文字输出（行内处理里链接规则排在图片规则之前，`![alt](url)` 被吃成 `!alt`）——`flow-deliver` 的用户手册模板把截图占位符都放在引用块里，转出的 Word 一张截图都没有；现在引用块与列表项也嵌图，图片规则排到链接规则之前，表格单元格里的 `<br>` 转成换行，新增 `scripts/test_md_to_docx.py`（11 条），并去掉没用到的 `markdown` 依赖。`flow-deliver` 的「dbhub 默认只读」改为如实（默认装配不保证只读，生产库建议只读角色）。
  - **数字孪生的低级别项**（`tool-digital-twin`，明细见该技能自己的 CHANGELOG 2.33.5）：`spec.schema.json` 的 `tokens` 改为允许递归对象（运行时只认嵌套；覆盖白名单本来就含 `category.`，不动，文档里「可覆盖任何路径」改为「仅白名单路径」）；「省略 `environment` 就智能默认含地面车位」实现里没有，四处说法与校验脚本的 WARN 文案改为「只在显式给出时才建」；窗参合并顺序、风格数、动画类数、极角下限、舞台比例、网格 repeat、字体、`lampCones` / `pillars` 的旋钮口径等按 token 与实现订正；文档里有而实现里没有消费者的项标注「预留，当前不生效」。
  - **骨架、根文档与新人手册**（`tool-prototype` 1.3.5 → 1.3.6；`flow-scaffold` 内容有改、版本仍是 1.1.2）：`flow-scaffold`「本地开发不用改 `appsettings.json`」不完全对——模板里 `Storage:Local:RootPath` 是 `e:\test\pic`，本机没有该盘符时启动会抛 `DirectoryNotFoundException`，现在写明在不入库的 `appsettings.Development.json` 里把它留空（回退到项目内 `uploads/`）；新人手册与《全栈开发手册》里过时的测试底座规模与耗时（「约 500 条」「6～8 分钟」）改为 666 条、约 25 分钟；新人手册第 4 章还按「默认并行、必然派子代理」写的四处改成 4.0.0 的口径（默认串行，要求并行才派发）；审查报告的落点、「加状态字典」「按审查报告修复」各用哪个技能、「API 管理 → 应用管理」的菜单路径、`plan.md` 的更新时机、`views/redirect/` 已删除等一并对齐。
  - **合规门的路径规则**（`routing.json` 的 gate 段，`skill-gate.test.mjs` 同步）：`be-auth` 一行补 `AuthService` / `AuthManagerController` / `AppAuthController` / `ApiKey*` / `SysRole` / `SysUser` / `SysMenu` 等真实文件名（原规则只认得到几个守卫和菜单文件，写登录、API Key、角色用户这些核心文件时不要求加载 `be-auth`）；`be-data` 补 `DeptNameConflict` / `AppWeChatAppIdBackfill`；`be-dict` 补 `SysDictService` / `DictManagerController` 等；`fe-api` 一行从子串 `api/` 收紧为 `src/api/`、`src/mock/`（`views/api/` 下的 18 个页面文件不再误要求）；小程序新建页面那条的提示只说样式。副作用如实记录：`…_AddAppAuthTables.cs` 迁移与 `Admin.Tests` 里的认证 / 字典测试现在也要求对应技能；`AppScope*.cs` 与四个系统模块的 `ManagerController` 仍只要求 `be-api`；`AdminServiceCollectionExtensions.cs` 没有加门。`skill-gate.mjs` 里写错的目录名 `Configurations/` 改为 `EntityConfigurations/`；`frontend-developer` 子代理的技能清单补 `fe-miniapp`。
  - **断言**：「过期说法」那条旧耗时规则的正则放宽到全角「～」，扫描范围补进新人手册各章与《截图清单》（扫出 4 处，都已修）；「真实文档行」回归组随正文同步。
  - **根文档与原型工具**：仓库根 `CLAUDE.md` 里 `generate_theme.py` 的命令写错（位置参数是风格名，不是 token 文件）、可执行脚本的处数与执行目录；`tool-prototype` 的「完整 7 步」实为八段 15 步、例外里漏了门 D、`src/api/modules/index.ts` 只是特定工程的布局。
- **版本同步**：本轮 bump 的 `tool-upgrade`（0.13.6）、`tool-md-to-word`（0.1.4）与 `tool-prototype`（1.3.6）里，前两个在根 `README.md` 有版本行，已同步；其余技能没有版本行。新人手册随章节改动升到 1.2，成品与 Word 草稿已重新生成；《全栈开发手册》加了一行 V2.15 更新日志。
- **测试**：发版断言 `node scripts/check-layout.mjs` 11 项全部通过；`node --test` 284 条全部通过；Python 侧 `test_md_to_docx.py` 11 条、新人手册工具 15 + 2 条、测试骨架自测全部通过。**本轮没有在真实项目上把流程实跑一遍**：数字孪生的扫描线修复在浏览器里单独实测过；编排器注入 `E2E_MP_DEVTOOLS_RAISE` 只过了单测，没有起一轮微信运行时验证。

### 升级指引

1. **更新插件**：做法见《全栈开发手册》2.4「插件更新」或插件 README「安装」一节；更新后重启会话。
2. **旧名调用换新名**：按上面的对照表，把 prompt、子代理指令、自定义钩子里的 `thirdnet-fullstack:<旧名>` 换成新名。旧名不再可用，不保留别名。
3. **自然语言触发不受影响**：各技能的描述保留了原来的触发场景，照常说要做的事即可。
4. **验证情况**：钩子、测试编排器、发版断言等自动化测试全部通过；**尚未在真实项目上把「加一个模块」的完整流程实跑一遍**（上一次实跑结论是插件 3.7.6）。更新后建议先在一个练习项目上走一遍新人手册上篇的主线，遇到与文档不符的地方按手册附录 E 反馈。

### 框架仓需要跟进的说明文字

框架仓 `ThirdNet.AI` 里有 45 个文件提到旧技能名（2026-12-20 核对），全部是注释、文档与一条提示文案——没有按技能名读插件文件的功能依赖，改名后只是指向旧名。本次没有改它们；是否同步由维护者决定。按是否随模板下发分两组。

会随模板或测试底座下发到生成项目的（20 个；改完要发新的模板 / 底座版本才生效）：

- 后端模板内容文件：`backend/Template/ThirdNet.Admin.Template/content-files/gitignore.txt` 与 Service 模板下的同名文件（注释「thirdnet-mcp-setup 写入」）
- 测试底座来源 `e2e-tests/`：`README.md`、`business/README.md`、`env/e2e.config.mjs`、`env/lib/preflight.mjs`（注释，外加一条给使用者看的提示文案）、`env/enums-sync.test.mjs`、`env/lib/redis.test.mjs`（注释）
- 小程序源工程 `frontend/minigram/`：`spec.md`、`src/static/changelog.md`
- Web 源工程 `frontend/web/`：`specs/*.md`（8 个）、`public/changelog.md`、`src/__tests__/sfcLineLimits.test.ts`（注释）。`create-thirdnet-admin/template/` 是打包时从 `web/` 同步出来的（未入库），改源工程即可

框架仓自己的文档与代码（25 个）：

- `CLAUDE.md`（技能表已过期，建议改成一行指向插件 README）、`docs/framework-overview.md`、`docs/oper-log-security.md`、`docs/test-cases-backend.md`、`docs/test-cases-integration.md`、`backend/changelog.md`、`backend/src/Admin/spec.md`
- 代码注释：`backend/src/Admin/ThirdNetVibe.Admin.Tests/AppAuth/AppManagerControllerTests.cs`、`backend/Template/ThirdNet.Migrate/ThirdNet.Migrate.csproj`
- `docs/superpowers/` 下 16 份历史计划与设计：历史记录，建议不动

### 剩余事项

对照框架源码的校准已在「三次评审修订」完成（框架仓 `feature/rbac-e2e-coverage` 分支，2026-12-20）；分支合入 `main` 后又复核了一遍，见同节的「框架合入 `main` 后的复核（2026-12-21）」。还没做、或要等条件具备的：

- **发布后用生成包复核**：WebAPI 0.0.40 / Admin 模板 0.0.80 / Service 模板 0.0.66 / `create-thirdnet-admin` 0.0.50 还没发布（2026-12-21 核实：npm 最新仍是 0.0.49；.NET 包的发布状态本机核实不了），本机装的是旧模板包。手册里按源码写的目录树、配置文件与计数（Manager 控制器 29 个 / App 7 个、组件 11 个、Composable 14 个）没有用生成包实际生成项目核对；发版后按 `framework-guide` 两个前端参考文件的「安装后验证要点」与 `flow-scaffold` 的建项步骤走一遍，不符的回头改。
- **没有实测的行为**：401 / 403 口径、`Cors` 节缺失时的运行时表现、「先升 Admin 再升微服务」取自源码与框架仓变更记录，没有在本机起服务验证。
- **测试底座的说明没有实跑验证**：RBAC E2E 全量覆盖已落地，`flow-test` 的说明按底座源码（`playwright.config.ts`、`env/e2e-env.mjs`、`helpers/perm-matrix.mjs` 等）与 `npx playwright test --list` 的 666 条核对并重写；编排器的跳过归类只有单测，没有在 0.0.80 的生成项目上跑过一轮真实全量。
- **本轮没有逐条复核的几处**：`fe-admin` / `fe-miniapp` 的保护清单、`tool-upgrade` 的命令表，以及 `admin-template.md` 与 `tool-upgrade` 的命令表重叠——本轮只校准了 `framework-guide` 与授权相关的规则技能。
- **框架仓侧的两处没有改**：Admin `appsettings.json` 里 `Cors:AllowedOrigins`「为空则允许所有来源」的注释与代码相反（手册按代码写并标注了这一差异）；45 处旧技能名的说明文字仍按上文「框架仓需要跟进的说明文字」处理。
- **尚未在真实项目上实跑**：新版授权口径下「加一个给 API Key 调的接口」与「老项目升级到 Admin 模板 0.0.80」两条流程只有文档与单测，没有在生成项目上走过。
- **生产构建产物没有自动化冒烟**：`flow-test` 的 TS 通道 E2E 跑在 dev server 上；`npm run build` 的产物只有参考工程（`frontend/web`）带 `scripts/check-prod-bundle.mjs`，脚手架生成的项目没有产物检查。已删除分支 `feat/e2e-testing-production-build-smoke` 的提交 `863bf31`（22 个文件，约 1300 行）里有现成做法——页面冒烟判定、`assets/build-smoke/build-smoke.mjs`、Python 骨架的 `requestfailed` / `unhandledrejection` 记录、覆盖对账口径、evals——但写在旧技能名上，这次没有移植；分支删除后该提交不在任何分支上，只能按提交号找回。需要时按 4.0.0 的技能布局（`flow-test` / `fe-api` / `flow-review`）重做。在那之前：改过 `vite.config.ts`、Mock 实现或路由懒加载后，生产包要在真实后端上人工把关键页面点开看一遍（2026-12-19 的白屏回归就是这类问题，dev server 上跑不出来）。

## 3.8.0 - 2026-12-19

**e2e-testing 支持多个项目同时跑**——用户反馈：两个项目各跑一轮 E2E 会互相冲突。原因是两边用的是同一套默认端口（后端 5100 / 管理后台 3100 …）、同一个 compose 项目名与同一个测试库 `thirdnet_e2e`（每轮起环境都会清空），编排器还把对方的项目当成「上一轮的残留」。现在由编排器给每个项目分配独立的槽位身份（端口 / 测试库 / Redis 键前缀），数据层共用一套它管理的 PostgreSQL / Redis；未升级的老底座照旧走原来的 docker 模式。

### Changed

- **隔离身份**（新增 `skills/e2e-testing/scripts/e2e-isolation.mjs`）：每个项目（按套件目录识别）分到槽位 1 ~ 19，应用端口 = 底座默认值 + 槽位 × 10（槽位 1：后端 5110、管理后台 3110、小程序 H5 5283、微信接口桩 5118、Service 5111、微信自动化 9430），测试库 `thirdnet_e2e_<项目短名>_<槽位>`、Redis 键前缀 `admin.e2e.<项目短名>.<槽位>`（槽位两位零填充，`.01` 不会误删 `.10`）；写进 `e2e/.e2e-runtime/e2e.isolated.env`，每次 `start` / `deploy` 幂等重写，优先级 `e2e.isolated.env` < `e2e.local.env` < 进程环境变量。机器级状态在 `~/.thirdnet-e2e`（`E2E_ORCHESTRATOR_STATE_DIR` 可改）：槽位占用以 `wx` 独占创建（并发的两个进程只有一个能成），套件目录已删除的项目自动回收；端口都被占、分不出槽位时报中文错误并指明登记目录。
- **共享测试基础设施**（新增 `e2e-shared-infra.mjs` 与 `assets/shared-infra/docker-compose.yml`）：compose 项目 `thirdnet-e2e-shared`，PostgreSQL 16（`127.0.0.1:55450`）+ Redis 7（`127.0.0.1:56395`），带 healthcheck；与老底座 docker 模式的 55432 / 56379 错开，两类项目可以并存。`start` / `deploy` 时在运行且就绪就复用、还在启动只等待、已停止或没创建就拉起再等就绪（最多 90 秒）；状态未知（Docker / Compose 不可用）立即报中文错误，不猜着 up；并发的两个进程同时拉起、其中一个 `up` 撞名时复查到运行中视为成功。**单个项目的 `cleanup` 从不停它**（别的项目可能正在用）。
- **编排器接线**（编排器 `VERSION` 0.6.0 → 0.7.0）：`detect` 新增 `isolation`（`supported` / `enabled` / `manualExternal` / `slot` / `dbName` / `redisPrefix` / `ports`）与 `sharedInfra`（`running` / `stopped` / `absent` / `unknown` / `skipped`），`env.sharedInfra` 标明数据层形态，残留检查按有效配置与槽位的全部端口查（含微信接口桩 / Service / 微信自动化）。`start` / `deploy` 对带 `env/base-capabilities.json` 的底座先定槽位、写隔离配置——本项目自己有轮次 / 登记服务 / 存活租约时不换槽、不偷改正在跑的那一轮的配置；显式配置的端口被占直接报错，换槽也躲不开。`run.json` 记 `isolation`，结果附录的环境表多一行「测试环境隔离」。`env external` 接受 `--pg-db thirdnet_e2e_<后缀>`；项目已被隔离过时一并移走 `e2e.isolated.env`（留着的话 HOST 来自手工配置、端口 / 口令 / 库名却还是共享实例的；下次 `start` 按手工外部模式重新生成，只含应用端口）。
- **并发预算**：所有 TS 轮次（含未升级的老底座）在状态目录留一份并发租约（存活判据与编排轮次同一套——进程还在且进程号没被复用；回收失效槽位占用时另按 12 小时上限兜底），默认 worker 数按「其他项目在跑几轮」k 取 `max(1, floor(4 / (k + 1)))`——别的项目 1 轮在跑时 2 个、2 轮及以上 1 个，显式 `--workers` 优先，`hints` 里写明本轮按几个跑。微信运行时是单实例的：别的项目有轮次在跑、本轮又走微信时给一条提醒（只提醒不拦）。
- **新子命令 `infra [status|up|down] [--purge]`**：共享实例的只读查看（缺省）、拉起、停止（保留数据卷；`--purge` 连数据卷一起删）。`down` 时机器上还有轮次在跑不拦，`notes` 里点名哪些套件目录。
- **手工外部模式优先**：`e2e.local.env` / 进程环境里给了 `E2E_PG_HOST` / `E2E_REDIS_HOST`，数据层就用那套组件，编排器只给项目分配应用端口、不碰共享实例（`isolation.manualExternal = true`）。
- **修复**：`env external` 不带 `--pg-db` 时被空字符串当成非法库名拦下——`parseArgs` 把没给的选项初始化成 `''`，兜底的 `??` 挡不住，改 `||`。存量问题（上一版就跑不通这条路径），这次被新单测踩出来。
- **底座联动**（Admin 模板 0.0.78，`ThirdNet.AI` 的 `e2e-tests/`，本次未发布）：底座读 `e2e.isolated.env`（最低优先级）；测试库名放宽到 `thirdnet_e2e_<后缀>`（与编排器同一条规则）；外部模式预检遇测试库不存在时，账号有建库权限就开跑时自动创建，没有权限给出请 DBA 预建的指引；连不上 PostgreSQL / Redis 的报错里带「共享实例先 `infra up`」的提示；新增 `env/base-capabilities.json` 能力标记，没有它的老底座在编排器里按原方式处理。
- **流程与文档**（`e2e-testing` 1.4.0 → 1.5.0）：铁律 3 改写——同一个套件目录同一时间只跑一轮不变，不同项目可以由编排器隔离后同时跑；写明编排器接管的项目从槽位 1 起跑（后端 5110 而不是 5100）。铁律 4 的库名说法放宽。阶段 0 探测表补 `isolation` / `sharedInfra` 各状态的处置，阶段 1 补多项目并行的行为与「回到 docker 模式要删 `e2e.isolated.env`」，阶段 3 补并发预算与微信单实例提醒；速查表加 `infra` 行。`references/environment.md` 新增「多项目并行与共享基础设施」小节（端口表、库名 / 前缀规则、换槽规则、清理边界、兼容与限制），`fix-loop.md` 把「同一时间只跑一轮」限定到同一个套件目录并说明共享实例没有端口释放期，`report-format.md` 的运行条件、`wechat-devtools.md` §6 同步；evals id 6 / 12 的期望按新口径改。根 `CLAUDE.md` 补两个新测试文件的命令；仓库根 `README.md` / 插件 `README.md` / 根 `CLAUDE.md` 的技能说明与《全栈开发手册》（V2.12：更新日志 + 4.4）同步。

### 测试

- `node --test …/e2e-isolation.test.mjs` 17 通过：槽位端口派生（1 ~ 19 内六族互不重叠）与显式覆盖、项目短名清洗与哈希、隔离文件渲染、三层配置合并、槽位独占创建 / 回收 / 并发抢、`ensureIdentity` 的复用 / 换槽 / 不换槽 / 显式端口被占报错 / 分不出槽位、并发租约的写入 / 清理 / worker 预算。
- `node --test …/e2e-shared-infra.test.mjs` 7 通过：compose 资产的端口与口令是契约值、`ps` 输出的两种形态、五种状态、拉起 / 复用 / 等待 / 超时 / 端口被占 / 未知状态不 up / 并发首次 up 撞名、down 与 `--purge`。
- `node --test …/e2e-orchestrator.test.mjs` 73 → 92 通过：`detect` 读能力标记与槽位身份（老底座不启用、手工外部模式不探测共享实例）、`start` 写隔离文件 / 拉起共享实例 / 留痕 / 写租约、worker 降到 2 与显式 `--workers` 优先、手工外部模式只写应用端口、老底座不隔离但写租约、有存活痕迹不换槽 / 没有则换槽、微信单实例提醒、`deploy` 的换槽判定、`cleanup` 按槽位端口查残留、`infra` 三种动作、`env external` 移走隔离文件。单测里的状态目录全部指到临时目录（跑完确认真实的 `~/.thirdnet-e2e` 没被建出来）。
- 底座侧（`ThirdNet.AI/e2e-tests`）：`npm run test:unit` 352 → 357 通过，`npx tsc --noEmit` 0 错误（详见模板仓 `backend/changelog.md` 的 0.0.78 条目）。
- `node --test …/e2e-coverage.test.mjs` 19 通过；`node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs` 60 通过；`node --test scripts/check-layout.test.mjs` 38 通过；`node scripts/check-layout.mjs` 全绿：版本同步认到 3.8.0 / 0.109.0，186 条文档链接目标存在，「过期说法」123 份文档无命中。
- **真实 Docker 冒烟**（本机，不依赖单测里的假 compose）：直接调 `ensureSharedInfra`——absent → 拉起（约 5 秒就绪）→ 复用 → `down -v` → absent，无残留容器与数据卷；经 CLI 走 `infra status` → `infra up` → 再 `infra up`（复用）→ `infra down` → `infra status`，最后 `infra down --purge` 清掉数据卷，被拒绝的参数（`infra status --purge`、`infra reset`）退出码 2。

### 未验证

- **两个真实项目同时跑一轮 E2E 没有做**：隔离身份、共享实例、worker 预算只有单测与上述冒烟覆盖，没有在两份升级到 Admin 模板 0.0.78 的真实项目上并行跑过完整的一轮——冷启动下的实际并发表现、两个项目同时初始化数据时共享实例的负载，都没有实测数据。
- 并发抢槽位、两个进程同时拉起共享实例只有单测层面的模拟（注入的实现按调用次序返回），没有用真实的多进程同时 `start` 验证过。
- 微信开发者工具单实例只做了提醒，没有验证「别的项目在跑微信运行时、本轮也跑微信」实际会怎样。
- 换槽后旧槽位的测试库数据留在共享实例的数据卷里（不再使用，也不清理）；要彻底清掉用 `infra down --purge`。
- `docs/new-hire-manual/`（新手上路操作手册）没有同步多项目并行这一段（它标注的校准版本仍是插件 3.7.8）；仓库根的《全栈开发手册》已加 V2.12 修订行并更新 4.4 的说明。
- **改动要生效需重装插件**；Admin 模板 0.0.78 也未发布——已生成的项目要先用 `thirdnet-template-upgrade` 升级模板才会被编排器隔离（底座没有 `env/base-capabilities.json` 时按老底座处理）。

### 版本同步

- `plugin.json` / marketplace 条目 / 协调技能 frontmatter / 插件 README / 仓库根 `README.md` / `CLAUDE.md`：3.7.8 → **3.8.0**；marketplace 顶层 `metadata.version`：0.108.0 → 0.109.0（插件 README 与根 `README.md` 引用同步）。
- 技能版本：`e2e-testing` 1.4.0 → 1.5.0；编排器 `VERSION` 0.6.0 → 0.7.0。

## 3.7.8 - 2026-12-17

**e2e-testing 增加覆盖对账**——用户反馈：一轮跑完只说通过多少条，没说测到了多少、哪些功能没测到。现在每轮结束都会出一份覆盖对账：功能覆盖率（不是代码行覆盖）、哪些端点 / 页面 / 业务流没测到、每一条的原因与手工测试建议；未覆盖清单原样列给用户，作为接着手工测试的输入。不设硬阈值，不用覆盖率定风险级别。

### Changed

- **编排器新增 `coverage` 子命令**（`skills/e2e-testing/scripts/e2e-coverage.mjs`，编排器 `VERSION` 0.5.0 → 0.6.0）：`node $ORCH coverage <项目根> --run-id <runId> [--notes <文件>]`，只读、秒级，产出写进轮次目录——`coverage.md`（概览 → 按模块 → 用例台账 → 未覆盖清单 → 有用例但本轮没验证到 → 待对账 → 全量测点台账）与 `coverage.json`。退出码：0 对账完成；1 还有没交代的项或 notes 写错了；2 用法 / 环境错误（没有轮次、还在跑、这一轮没有测试结果）。`report` 之后的下一步提示改为先 `coverage` 再 `cleanup`；`--notes` 只属于 `coverage`（沿用上一轮的判定）。
- **口径**（新增 `references/coverage.md`）：功能覆盖。分母是可枚举的测点——TS 通道：Controller 端点（按行扫 `*Controller.cs` 的 `[Route]` / `[HttpX]` / `[PermissionAuthorize]`）+ 界面入口（`src/views/**`、小程序 `pages.json` 含分包）+ 代理补的业务流程；Python 通道：`TEST_PLAN.md` 功能清单里的功能点。「已覆盖」= 本轮至少一条**通过**的用例命中；测点覆盖率 = 已覆盖 /（测点总数 − 未纳入），另算模块覆盖率。
- **归属与证据级别**（台账里逐行标注）：端点按用例源码里引用它的路径——`literal`（用例体里的路径，按行号落到用例）/ `helper`（写在 helper 里，按「最近的具名声明 → 谁调用了它」沿调用链追到用例，最多 4 层，只走导入关系上够得着的调用点）/ `helper-file`（对不到具体用例，退到导入它的 spec 的全部用例）；界面入口按页面对象 / 用例体里的路由字面量（含静态路由表里 `path` + `import('@/views/…')` 对上的真实路由，如 `views/error/404.vue` 挂在 `/404`）/ 按菜单文字进入（`navigateToMenuByText` ↔ `Data/MenuSync.cs` 的 `Page(目录, 菜单名, 路径, 组件)`，写在局部函数里的沿调用链追）。状态：已覆盖 / 有用例未通过 / 隔离中 / 本轮未执行（带原因）/ 未覆盖 / 未纳入 / 待对账。认不出的写法只会让测点落到未覆盖，不会凭空多算。
- **`coverage-notes.json`**（代理来写，随轮次目录保留）：`decide` 给清单里已有的测点定最终状态（已覆盖必须给 `by`，工具核对这些用例本轮确实通过；引用了失败 / 没跑的用例会被改判并点名）、`add` 加清单里没有的测点（业务流程、后台任务、Python 通道的全部功能点；P0 业务流 `critical: true`）、`acknowledge` 点名清单问题。未覆盖 / 待对账必须带原因编码与手工测试建议，编码九个：`external-dependency` / `non-deterministic` / `product-constraint` / `env-missing` / `out-of-scope` / `base-capability` / `implicit-only` / `todo` / `accepted-risk`；`todo`（可测但没写用例）是唯一应该转成自动化的一类，单独点名问用户要不要现在补。待对账的页面在 `todo` 里带候选用例（文件名与页面同名的 spec 里本轮通过的用例编号）。
- **`reportBlock` 与本轮未执行的原因**：`coverage` 输出里的 `reportBlock` 现成四段——覆盖率一行、用例构成一行（总数与各状态，TS 通道按框架 / 业务拆，报告第 1 节的范围与结果从这里取）、未覆盖清单表（P0 业务流最前，待补用例排在手工验证项之前）、有用例但本轮没验证到的逐项表（状态、原因、用例）。「本轮未执行」的原因拆开：**被配置过滤**（所在用例文件在本轮报告里一条都没有：自定义 `--config` 的 `testIgnore` / `testMatch`、`--project`，或跑完后新增的文件）与**跑完后改过用例**（同文件别的用例在报告里、这一条对不上）——前者并入专用档那一轮的结果，后者重跑；`next` 提示里带上这个分布。多档位套件（标准全量之外另有专用跑法）的对账与报告写法写进 `coverage.md` 与 `report-format.md`；`fix-loop.md` 补「失败未归因先归档现场（`test-results/` 会被下一轮清空）再重跑」。
- **流程与文档**（`e2e-testing` 1.3.0 → 1.4.0）：SKILL.md 新增铁律 10（每轮都出覆盖对账，未覆盖清单原样列给用户），阶段 4 改为 `report` → `coverage` ① → 写 notes → `coverage` ② → `cleanup`，description 补触发词（覆盖率多少 / 哪些没测到 / 未覆盖清单 / 剩下的我自己手工测）；`report-format.md` 第 3 节改为「覆盖率与未覆盖清单」（粘 `reportBlock`：一行数字 + 未覆盖清单；P0 业务流最前，待补用例排在手工验证项之前），交付说明加「覆盖率 / 未覆盖 / 该转自动化」三行；`case-design.md` §7、`fix-loop.md` 的重跑步骤与收尾检查、`wechat-devtools.md` §8（真机人工的两项用 notes 的 `add` 列进未覆盖）、`python-bootstrap.md`（第 2 步的 `TEST_PLAN.md` 功能清单是分母，迭代补用例加覆盖对账一步）同步。
- **协调技能与外围文档**：`thirdnet-fullstack/SKILL.md` 测试阶段的流程与「拿回来」的测试结论加功能覆盖率与未覆盖清单，共享规则检查清单加「覆盖对账已做（`coverage` 退出码 0）」；`shared-workflow-rules.md`、插件 README、仓库根 `README.md` / `CLAUDE.md`（新增覆盖对账的单测命令）、《全栈开发手册》V2.11 同步。
- **evals**：id 5 / 10 / 14 的期望补上 `coverage` 一步；新增 id 15（「这次到底测了多少？哪些功能没测到、为什么？剩下的我自己手工测」）。

### 测试

- `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-coverage.test.mjs` 19 通过：Controller 解析、路由匹配、套件源码解析、端点归属（字面量 / helper 调用链 / 页面对象）、界面入口归属（页面对象 / 路由字面量 / 路由表别名 / 菜单文字与局部函数 / 候选用例）、台账、notes 校验与算数、渲染（含用例构成、未验证项逐项表、清单排序），以及用 `main(['coverage', …])` 在临时目录走通两条通道。
- `node --test …/e2e-orchestrator.test.mjs` 73 通过（含调用 Python 骨架单测）；`node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs` 60 通过。
- `node --test scripts/check-layout.test.mjs` 38 通过；`node scripts/check-layout.mjs` 全绿：版本同步认到 3.7.8 / 0.108.0，186 条文档链接目标存在，「过期说法」123 份文档无命中。
- **真实项目只读验证**（TokenHub，全量轮 `20261217-181016`，726 条全绿；写入重定向到临时目录，没有往被验证项目里写文件）：第一遍 1 秒列出 13 项待判定（11 个端点 + 2 个界面入口），机械对上 183 / 198；按前端源码与菜单定义逐项查证、写 notes 后第二遍退出码 0——测点 186 / 202（92.1%）：端点 156/169、界面入口 27/29、业务流程 3/4，模块 44/47；未覆盖 14 项逐条带原因与手工测试建议（待补用例 5、仅隐式调用 7、外部依赖 1、产品约束 1），本轮未执行 2 项、未纳入 1 项。验证过程中补了三处：路由表别名（模板自带的 `18-error-pages/404.spec.ts` 原先永远对不上 `views/error/404.vue`）、按菜单文字进入的归属（补上之前 5 个业务页面全落在「待对账」）、待对账页面的候选用例提示。
- **技能文档行为验证**（子代理按工作区里的新版 SKILL.md 执行，不加载旧缓存；项目 TokenHub，只给用户原话「e2e 跑完了，这次到底测了多少？哪些功能没测到、为什么？剩下的我自己手工测」与项目位置）：它选对了结论轮次（最后的全量轮，没有误选后面的子集轮），`coverage` ① 退出码 1 → 逐项对照前端源码写 notes（16 条 decide + 8 条 add）→ `coverage` ② 退出码 0 → 写 `report.md`；最终回复带覆盖率一行（测点 196 / 207）、9 项未覆盖清单（原因 + 手工测试建议，`todo` 4 项单独问要不要现在补）——符合预期。它反馈的 5 处卡点已并入本版（见 Changed 的「`reportBlock` 与本轮未执行的原因」）。过程中它按技能流程执行了 `cleanup`，收掉了该项目残留的 e2e 测试环境（上一轮留下的 2 个容器 + 3 个端口）。

### 未验证

- 只做了「既有轮次的覆盖对账」这一条路径的会话级验证；补用例 → `start` → `wait` → `report` → `coverage` → 修复闭环的完整流程没有在真实项目上走（要在真实项目起一轮 e2e），两种执行模式下 `coverage` 的落点只有文档与单测。
- `by` 只认本轮通过的用例：多档位套件里只在专用档跑到的流程，仍要拆到两份 notes 里分别指向各自的轮次，没有做「引用其它轮次的用例」。
- Python 通道只有单测层面的端到端（临时目录里的最小套件）：没有在真实的 `testing/` 套件项目上跑过 `coverage`；既有套件没有 `TEST_PLAN.md` 功能清单时，分母要代理现补一份，这部分的实际工作量没有验证。
- 命中判定是静态归属（用例源码里的路径 / 路由 / 菜单文字），不是运行时抓包（后端日志没有逐请求记录可用）。字符串拼接出来的路径、跑完后改过的用例文件只会让测点落到「未覆盖 / 本轮未执行」（保守方向），要靠 notes 改判或重跑。
- 小程序界面入口（`mp-page:*`）只有页面对象一种归属线索；这次验证的项目没有小程序前端。
- `docs/new-hire-manual/`（新手上路操作手册）没有同步：目录下有未提交的在途修改，这次没碰。重装后 4.3「读报告」需要补一段——报告第 3 节多出覆盖率与未覆盖清单，最后的回复会把清单原样列出来；其中「结论长这样」的摘录要换成新版跑出来的真实报告。
- **改动要生效需重装插件**：本机加载的插件缓存仍是 3.7.6，提交并重装 3.7.8 后，新文档与 `coverage` 子命令才在其他项目的会话里生效。
- Stop 测试门仍是提示词驱动（要求交付说明带测试结论），没有改成机械核对 `coverage.md` 是否存在、`coverage` 是否退出码 0。

### 版本同步

- `plugin.json` / marketplace 条目 / 协调技能 frontmatter / 插件 README / 仓库根 `CLAUDE.md`：3.7.7 → **3.7.8**；marketplace 顶层 `metadata.version`：0.107.0 → 0.108.0（插件 README 与根 `README.md` 引用同步）。
- 技能版本：`e2e-testing` 1.3.0 → 1.4.0；编排器 `VERSION` 0.5.0 → 0.6.0。

## 3.7.7 - 2026-12-17

**只补文档**——框架 / 模板里已经实现、插件技能文档还没写的两个机制，逐文件对照源码后写进对应技能。不改任何技能的行为约定，不新增技能与 references 文件，不改 hooks / agents / scripts。

### Changed

- **小程序启动认证闸门**（`uniapp-template-setup` 1.2.3；事实源：模板 `frontend/create-thirdnet-uniapp/template/src/` 的 `utils/authGate.ts`、`bootstrap/authBootstrap.ts`、`api/adapter.uni.ts`、`pages/webview/index.vue`、`tracker/tracker.ts` 与模板 `spec.md` §4、§6.3、§10 #15）：
  - `references/minigram-template-structure.md`：目录树补 `utils/authGate.ts`，`adapter.uni.ts` 与 `authBootstrap.ts` 的注释补闸门；「内置模块职责」的请求 / 工具 / 引导三行同步；「各模块导出清单」里 `authBootstrap.ts` 的导出此前只列了 `authBootstrap`，补上 `startAuthBootstrap()`（单飞执行引导，引导期间开启认证闸门），新增 `utils/authGate.ts` 一行（含测试专用重置函数）；新增「启动认证闸门」一节——开关时机、`waitAuthGate()` 的返回值语义、adapter 的等待条件与放行后的两条分支、不等待的请求、其他调用点、与 401 单飞刷新的分工。
  - `references/minigram-page-development-guide.md`：「写页面」一步加强制规则——不在页面里自建登录初始化（`usePageInit` 之类 / 直接调 `uni.login`），业务代码照常调 API；要按登录态分支的页面先 `await waitAuthGate()`，`waited` 为 true 且仍无 token 时静默返回。「防回归锚点」表加 #15（沿用模板 `spec.md` Review Focus 的现有编号），锚定 `authGate.test.ts` AG-001~004、`adapter.test.ts` AD-021~024、`webviewPage.test.ts` WV-204~205。
  - `SKILL.md`：受保护清单里 `authBootstrap.ts` 与 `adapter.uni.ts` 的括注补认证闸门；「常见问题」加一行（冷启动 / 深链直达业务页被踢到登录页、提示「登录已过期」、重复跳转）。
- **后端微信服务端统一出口**（`net-auth` 1.2.3；事实源：框架仓 `backend/src/Admin/ThirdNetVibe.Admin.APIService/Services/AppAuth/` 的 `IWeChatClient.cs`、`WeChatClient.cs`、`WeChatErrors.cs`、`WeChatHttpClientLogger.cs`、`WeChatMpCredential.cs`，`Startup.cs` 与 `Services/CacheManagerService.cs`）：「App 用户认证体系」要点列表在「登录方法扩展点」之后加「微信服务端统一出口」，随后两张表——三个方法与对应的微信接口、五项约定（appid / secret 来源、access_token 缓存键与 TTL 及 Redis 降级、40001 / 42001 强刷重试一次、`WeChatErrors` 错误映射、命名 HttpClient `wechat` 与日志脱敏）。description 触发词补「微信登录」「code2session」「手机号授权」「IWeChatClient」。

### 测试

- `node scripts/check-layout.mjs` 全绿：版本同步认到 3.7.7 / 0.107.0，186 条文档链接目标存在，「过期说法」122 份文档无命中（新写的文字没有用到任何旧口径；规则表与脚本未改）。
- `node --test scripts/check-layout.test.mjs` 38 通过。

### 未验证

- 没有做会话级回归：两个技能按 description 自然触发、以及加载后代理是否照「不自建登录初始化 / 沿用 `IWeChatClient`」执行，都只有文档与源码的对照，没有用测试提示实跑（这两个技能没有 `evals/`）。
- **未并入**：应用端文件上传规范没有写入——后端目前只有管理端 `POST /api/manager/common/upload`（`CommonManagerController`），`Controllers/App/` 下没有 App 端上传端点，小程序模板 `src/` 里也没有上传封装；等 App 端有了上传端点再补。本版不新增任何 skill。
- 与闸门同期落地的「凭据代际」（`utils/token.ts` 的 `getAuthEpoch`，防 refresh 在途登出后旧 token 复写）与 portal 并发共享没有单独写进技能，只在锚点表 #15 里点到；`utils/token.ts` 的导出清单仍缺 `getAuthEpoch`——属另外的机制，留待后续版本。
- **改动要生效需重装插件**：本机加载的插件缓存仍是 3.7.6，提交并重装 3.7.7 后，新文档才在其他项目的会话里生效。

### 版本同步

- `plugin.json` / marketplace 条目 / 协调技能 frontmatter / 插件 README / 仓库根 `CLAUDE.md`：3.7.6 → **3.7.7**；marketplace 顶层 `metadata.version`：0.106.0 → 0.107.0（插件 README 与根 `README.md` 引用同步）。
- 技能版本：`uniapp-template-setup` 1.2.2 → 1.2.3、`net-auth` 1.2.2 → 1.2.3。

## 3.7.6 - 2026-12-16

**e2e-testing 增加执行模式确认门**——用户反馈：默认仍按现在的方式（自动修复闭环），但执行技能前先问一次——要自动修复，还是只测试并列出不通过项与原因、不修复。

### Changed

- **执行模式确认门**（`e2e-testing/SKILL.md` 新增铁律 9 与「执行模式确认门」一节）：阶段 0 探测之后、起环境 / 补用例之前用 AskUserQuestion 问一次「执行模式」——**自动修复（默认）** 走完整修复闭环；**只测不修** 只补用例、执行、出报告与只读归因，不改产品代码、不改已有用例、不写 `test.fixme` 隔离、不重跑修复轮次（确认偶发的单独重跑至多一次），交付后停止。用户已明确说了模式（「只测不修」「别改代码，只给报告」「自动修复」）就不再问；只是咨询、只读 `detect` 或 `deploy` 一键部署时不问；`detect` 已经要问用户（Docker 未装、微信开发者工具未装）或 Python 首次生成的范围确认本来就要问时，并进同一次提问，不分成两轮；模式在本次会话内沿用，续跑 / 补跑不重复问。
- **只测不修的边界**：约束的是「不改已有的东西」——已有用例、适配层（`selectors.py` 等）、产品代码都不动；把本轮新写的用例写到位（静态检查 `tsc` / 编号唯一性 / `py_compile`、Python 首次生成的活校准门）不算修复，照常做到通过。铁律 6 的 `test.fixme` 隔离与铁律 7 的修复确认门相应标明只适用于自动修复模式（归因两种模式都做）。
- **只测不修模式口径**（`references/fix-loop.md`、`references/report-format.md`）：`fix-loop.md` 第 2~4 节（确认门、修复落地、重跑顺序）仅自动修复模式适用；只测不修只取第 1 节归因判据做只读分析。`report-format.md` 第 1 节增加「执行模式」一行、第 7 节拆成「自动修复的修复过程」与「只测不修的失败归因与建议」表（失败项 / 归因类别 / 证据 / 建议修复方向 / 建议回归范围），只测不修时失败按归因后的结果定级（产品缺陷 / 未归因仍为 P0）并注明「未修复」，不得写成已修或已隔离。
- **Stop 测试门认「只测不修」**（`hooks/hooks.json` 的 Stop 提示词，仅 Claude Code 生效）：测试门要求报告结论不是阻断，只测不修遇产品缺陷时结论恰是阻断，原有的放行条款只覆盖「跳过 / 延后测试」——补一句：用户经确认门选择「只测不修」的，视为用户决定延后修复，报告已出且每条失败都有归因即放行，把「只测不修，未修复」写进交付说明；仍有未归因的失败时不放行。没有这一句，只测不修在会话收尾必被拦。
- **协调侧与文档同步**：`thirdnet-fullstack` 技能的路由表、测试阶段与 `references/shared-workflow-rules.md`「测试阶段委派」写明执行前先确认模式；只测不修的测试结论注明「未修复」，协调侧不按已修复处理、不擅自接着修。插件 README 与仓库根 `CLAUDE.md` 的技能摘要、Stop 测试门摘要同步。
- **评测**（`e2e-testing/evals/evals.json`）：id 5（常规跑回归）的期望补上确认门与两条分支；id 10（微信开发者工具未装）补「执行模式并进同一次提问」；追加 id 14（用户明说只测不修：不重复问，只出报告与归因，不改已有用例、不隔离）。

### 测试

- `node scripts/check-layout.mjs` 全绿（版本同步 3.7.6 / 0.106.0、文档链接与过期说法无命中）；`node --test scripts/check-layout.test.mjs` 38 通过；`node --test …/skill-gate.test.mjs` 60 通过（Stop 提示词新增「只测不修」放行条款后既有断言不受影响）；`node --test …/e2e-orchestrator.test.mjs` 73 通过（编排器未改；其间有一次机器高负载的运行出现 1 条失败——整条命令被拖过 120 秒，未捕获是哪条，单独重跑 3 遍均 73 通过）。

### 未验证

- 确认门与只测不修模式的真实交互未实跑（AskUserQuestion 需要真实用户在场），只有单测与评测口径；Stop 测试门对「只测不修」的放行同样没有在真实会话收尾时验证（prompt 型钩子，ZCode 不加载）。
- **改动要生效需重装插件**：本机 ZCode 的插件缓存仍是 3.7.3（技能 1.1.3，`thirdnet-fullstack:e2e-testing` 加载的是它），用户级 `~/.agents/skills/e2e-testing` 是 1.0.0——两份都没有确认门；只有工作区 `.zcode/skills/e2e-testing/` 同步到了 1.3.0。提交并重装本版、删掉用户级旧副本之后，确认门才在协调流程与其他项目里生效。

### 版本同步

- `plugin.json` / marketplace 条目 / 协调技能 frontmatter / 插件 README / 仓库根 `CLAUDE.md`：**3.7.6**；marketplace 顶层 `metadata.version`：0.105.0 → 0.106.0（插件 README 与根 `README.md` 引用同步）。
- 技能版本：`e2e-testing` 1.2.0 → 1.3.0。

## 3.7.5 - 2026-12-15

**开发与 E2E 提效**——用户反馈开发与 E2E 耗时久，问能否靠并行 E2E、拆分开发任务提速。对照编排器、框架仓底座源码（Admin 模板的 `e2e-tests/`，Playwright 1.60.0）与本机一轮真实日志核对后的结论：E2E 没有并行空间（用例级并行已开到底，同一个套件目录并发两轮是底座的硬限制），真正的黑洞是默认并发下的冷启动假失败与返工；开发侧在契约冻结之后可以让页面开发与后端实现并行。本版据此做三件事，不改模板底座。

### Changed

- **E2E 轮次默认 4 个 worker**（`e2e-orchestrator.mjs`）：`startRun` 的 TS 分支在用户没给 `--workers` 时补 `--workers=4`，`start` 的提示里说明一句；`parseArgs` / `buildBaseArgs` 不带默认值，Python 通道不受影响。依据：同一个子集（21 条）按 Playwright 默认并发（逻辑核的一半，本机 6 个）跑 3 遍红 2 遍，4 个 worker 两遍全绿；底座自己的发版冒烟也是 `--workers=4 --mp-runtime=wechat`。只收紧全局 worker 池——Playwright 运行时里命令行 `--workers` 只覆盖顶层 `workers`，项目级 `workers: 1`（微信运行时下的小程序、`admin-config`）是另一道上限，不会被它破坏。
- **结果附录带耗时构成**（`timingsOf`）：`report` 的输出与附录概览多一项 `timings`——整轮拆成起环境 / Playwright 运行段 / 收尾，外加实际 worker 数（取 JSON 报告的 `config.metadata.actualWorkers`，小子集会小于配置值）；算不出的项为 null，Python 套件不记录分段、只有整轮。零底座改动，数据都来自 Playwright 1.60 的 JSON 报告。本机一轮实测（21 条子集）：整轮 84.7 秒，其中 Playwright 运行段 50.2 秒、起环境加收尾约 34 秒——时间在用例本身，没有可挖的隐藏固定成本。
- **铁律 3 改准确**（`e2e-testing/SKILL.md`）：「同一台机器同一时间只跑一轮」→「同一个套件目录同一时间只跑一轮」。底座允许两个项目的两份套件目录错开端口与 Compose 项目名同时跑，但两轮的 worker 叠起来正是冷启动假失败的来源，本技能不主动这样编排；要测多个模块，合并成一轮用多个 `--grep`。一轮在跑时不要跑 `fullstack-review`（它会跑 `dotnet build` / `npm run build`）。`fix-loop.md`「环境与负载」的处置同步改成「用户显式调高过才降回 4」；`report-format.md`「范围与环境」加耗时构成一行；`wechat-devtools.md` §6 与 `shared-workflow-rules.md` 的措辞同步。
- **新增模块的推荐路径：先冻结契约，再让页面与后端并行**（`thirdnet-fullstack/SKILL.md` 新增一节）：① 契约冻结——只产出五个契约文件、页面规格、可测清单草案与前端 changelog 条目；② 征询——用 AskUserQuestion 让用户选「并行（推荐）/ 串行」，这一问就是对派发子代理的明确授权；③ 派发——选并行时在同一条消息里派两个 Task（`frontend-developer` 阶段：页面 + `backend-developer` 并行模式），汇合时在主上下文核对契约未被改过、跑约定同步检查清单、合并可测清单。只在页面与后端两边都有实打实的工作量时推荐（并行比串行多一次前端子代理启动，净收益是页面开发时间减去它）；同一时间只有一个后端写者，多个模块逐个走；任一子代理失败不再并行重试。任务路由表、派发 prompt 要素、派发示例、测试阶段的输入同步。
- **子代理分阶段**（`agents/frontend-developer.md`）：加「阶段模式」——「契约」只做契约层加页面规格与可测清单草案，「页面」按冻结契约做页面、不改契约文件、契约对不上就停下回报；不指定阶段时行为与原来完全一致。`agents/backend-developer.md` 加「并行模式」：照契约与可测清单草案实现，偏差只回报不擅自改，返回的可测清单逐项对照草案标出差异。

### 测试

- 单测与发版断言：`node --test …/e2e-orchestrator.test.mjs` 69 → 73 通过（新增 `timingsOf`、结果附录的耗时构成行、`collectStatus` / `writeReport` 带出 `timings`、`startRun` 的 TS 默认 `--workers=4` 且显式值优先、Python 通道不带）；`node --test …/skill-gate.test.mjs` 60 通过；`node --test scripts/check-layout.test.mjs` 38 通过；`node scripts/check-layout.mjs` 全绿（版本同步认到 3.7.5 / 0.105.0，过期说法 122 份文档无命中）。
- 真实一轮：**未跑**。改后的编排器对框架仓 `e2e-tests/` 的 `detect` 通过（`orchestratorVersion` 0.5.0、TS 通道、Docker 可用、无阻断项），但准备起跑时本机另一项目（AI-Q）的 Python 套件正在运行，它的容器占着默认的 PostgreSQL / Redis 端口——同一台机器同时跑两轮会互相拖慢成假失败（铁律 3），这一轮没有起，也没有动那套环境。机器空闲时的验证命令：`node …/e2e-orchestrator.mjs start D:/Vibe/ThirdNet.AI/e2e-tests --grep ROLE-UI --project=admin --mp-runtime h5` → `wait` → `report` → `cleanup`，核对日志是 `using 4 workers`、附录概览带「耗时构成」与 `--workers=4`。
- 技能回归：在独立的新会话里跑了 2 条咨询类提示（强制加载技能，并限定不执行命令、不派发子代理）。
  - 「几个模块能不能同时并行开发、再加一个字段」：加载的是工作区里的新版协调技能，只读技能就答出两个要点——两个后端模块不能同时写（同一时间只有一个后端写者，逐个走流水线）、既有模块加字段走串行，并说明并行是模块内部的页面与后端同时做。通过。
  - 「e2e 太慢，能不能两轮并行」：答出「不能」及原因，建议先看 `timings`、用 `--grep` 加 `--project` 缩范围、多个模块合并成一轮、不调高 `--workers`。内容引导正确，但它是靠另外读插件源码答对的——`/e2e-testing` 实际加载的是 `~/.agents/skills/e2e-testing` 那份 1.0.0 的旧副本（见「未验证」最后一条）。
  - 另两条（跑一轮回归、新增模块走到派发前）需要模板项目与空闲的机器，未跑。

### 未验证

- 真实一轮下默认 `--workers=4` 的端到端表现（日志行、`timings` 的真实数字），以及微信运行时下带 `--workers=4` 的全量：只有单测与源码级证据，没有实跑（原因见上）。
- 流水线并行开发的实际省时是估算（页面开发时间减去一次额外的子代理启动），没有实测；「征询 → 同一条消息里派两个 Task → 汇合」的完整链路没有在真实项目上走过。
- 按 description 自然触发没有验证：插件仓库不是有代表性的环境（第一次在新会话里发同一问题时，它直接读了技能源码而没有走技能入口），两条回归都是强制加载的。
- 本机有一份用户级副本 `~/.agents/skills/e2e-testing`（1.0.0，编排器 0.2.0，12-14 建）：实测按裸名调用 `e2e-testing` 加载的是它，不是插件版本——没有 `deploy`、`--mp-runtime`、微信开发者工具的探测引导，更没有本版的默认 4 个 worker 与耗时构成。技能列表里插件那份是独立条目 `thirdnet-fullstack:e2e-testing`，协调技能用的是这个前缀名，重新安装本版后才拿得到新内容；在普通项目里按裸名调用会拿到那份旧副本。它在用户目录里，本次没有动，建议删除（工作区 `.zcode/skills/e2e-testing/` 那份已同步到 1.2.0，同样会在下次发版后变旧）。

### 版本同步

- `plugin.json` / marketplace 条目 / 协调技能 frontmatter / 插件 README / 仓库根 `CLAUDE.md`：**3.7.5**；marketplace 顶层 `metadata.version`：0.104.0 → 0.105.0（插件 README 与根 `README.md` 引用同步）。
- 技能版本：`e2e-testing` 1.1.4 → 1.2.0（编排器 `VERSION` 0.4.0 → 0.5.0）。
- 评测：`e2e-testing/evals/evals.json` 追加 id 12（要求两轮并行跑时应拒绝并说明）、id 13（嫌慢时先看耗时构成）；新建 `thirdnet-fullstack/evals/evals.json` 三条（新增模块走冻结 / 征询 / 并行 / 汇合；小改不走流水线、多模块逐个走；并行中子代理失败回退串行）。

## 3.7.4 - 2026-12-15

**e2e-testing 修复**——微信开发者工具探测误报 `error` 并引导“重装”。真实项目一轮 E2E 中，工具首次安装后尚未打开初始化，`detect` 报 `prerequisites.wechatDevtools.state = "error"` 且提示「必要时重装」，技能据此用 AskUserQuestion 误导用户；实际打开工具完成初始化后第二次 `detect` 即报 `installed` 并整轮跑通。本版与框架仓 Admin 模板 0.0.74 同步：底座负责细分状态与路径/端口探测，编排器负责状态归一化、分级提示与拦截，并兼容旧底座的旧状态。

### Fixed

- **状态细分与错误语义**（`e2e-orchestrator.mjs` 的 `describeMpRuntime`）：识别并透传 `not-installed` / `installed-cli-missing` / `port-closed` / `installed` / `custom` / `error`（旧 `port-disabled` 归一化为 `port-closed`，未知状态按 `error`）；`cliPathHint` 原样带出。`downloadUrl` 只有 `not-installed` 有值，其余状态一律 `null`。底座输出读不出来（命令失败/超时/非约定 JSON）时 `notes` 必写「error ≠ 未安装，多数是首次未启动初始化或自定义路径配置有误」，可附 stderr/输出摘要；不再出现「必要时重装」。
- **提示分级**：仅 `not-installed` 给下载页与“安装”选项；`installed-cli-missing` / `port-closed` 给分步引导（打开工具 → 设置 → 安全设置 → 开启服务端口 → 重跑 detect），不含下载链接与“重装”；`custom` 说明正在使用 `E2E_MP_CLI_PATH` 指定 CLI；`error` 先让用户打开工具/核对路径后重跑 `detect`。`not-installed` 的“先问用户装工具还是本轮用 H5”note 仅在该状态保留。
- **start / deploy 拦截语义不变**：只有 `not-installed` 在编排器层按未安装拦截（`start` 微信默认且未显式选 H5 退出码 2；`deploy` 微信模式预检报错）；`installed-cli-missing` / `port-closed` / `error` / `custom` 不再被误判为未安装，交给底座完整预检按其状态提示失败（不悄悄退到 H5）。提示文案中的配置键改为 `E2E_MP_CLI_PATH`。
- **探测鲁棒性**：`mp-doctor --quick --json` 子进程超时 8s → 15s，容纳首次注册表/进程只读查询；命令失败或非 JSON 时把 stderr/输出摘要带入 `notes` 便于排障。

### Changed

- **文档/评测**：`references/wechat-devtools.md` 重写状态表、只读探测说明、自定义路径配置（`E2E_MP_CLI_PATH` 与 `E2E_MP_APPID` 同层同文件、不入库；旧 `E2E_WECHAT_DEVTOOLS_CLI` 兼容）、引导流程与新状态需要 Admin 模板 0.0.74+ 的版本说明；`SKILL.md` 阶段 0 表补 `installed-cli-missing` / `port-closed` / `custom` / `error` 行；`evals.json` 追加“detect 报 error 但工具已装”的评测，期望不引导重装。
- **兼容性**：插件继续兼容旧模板返回的 `not-installed` / `installed` / `error` / `port-disabled`；新状态与 `E2E_MP_CLI_PATH` 需 Admin 模板 0.0.74+（底座 `env/lib/devtools.mjs` 同步修改）。

### 测试

- `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`：65 → 69 通过（新增五态/兼容态、`error` 不可读、`cliPathHint`、`downloadUrl`、hint/notes 无“重装”、`validateOptionsForChannel` / `deployProject` 仅对 `not-installed` 拦截的用例）。
- 框架仓（同步修改）：`node --test env/lib/devtools.test.mjs env/lib/mp-runtime.test.mjs env/e2e.config.test.mjs`、`node --test env/lib/miniprogram.test.mjs`、`npm run test:unit`（250 通过）；本机实测 `mp-doctor --quick --json` 返回 `installed`（端口 50097 可连）、`E2E_MP_CLI_PATH` 返回 `custom`、配置非法时仍输出合法 JSON `error`。
- `node scripts/check-layout.mjs` 全绿；`node --test scripts/check-layout.test.mjs` 通过。

### 未验证

- 真实 Windows 全新安装（只装未开）与关闭开发者工具后的 `port-closed` 真机复验依赖可弃用环境，本轮由注入单测覆盖；`custom` 路径已在本机 `mp-doctor --quick --json` 与编排器 `detect` 实测，但未在真实项目上实跑一轮 `start --mp-runtime wechat` 的完整微信运行时（需可用小程序测试项目与登录态），`start`/`deploy` 的配置传递由代码与单测覆盖。

### 版本同步

- `plugin.json` / marketplace 条目 / 协调技能 frontmatter / 插件 README / 仓库根 `CLAUDE.md`：**3.7.4**；marketplace 顶层 `metadata.version`：0.103.0 → 0.104.0（插件 README 与根 `README.md` 引用同步）。
- 技能版本：`e2e-testing` 1.1.3 → 1.1.4（编排器 `VERSION` 0.3.1 → 0.4.0）。

## 3.7.3 - 2026-12-15

**技能整体审核修订**——对照本地框架仓源码（`ThirdNet.AI`：Admin 模板 0.0.70 / Service 0.0.62 / create-thirdnet-admin 0.0.44 / create-thirdnet-uniapp 0.0.6；基线说明只写在 `backend-workflow/references/project-creation.md` 一处）把 24 个技能逐条过了一遍：修掉 3 处会让人照着做错的 Critical、16 处说法与源码对不上的 Major，以及一批触发边界与措辞问题。全是文档、description 与断言的改动，技能脚本与钩子实现未动；影响行为的只有 Stop 测试门的判据一句。

### Fixed

**后端（与框架源码对不上的说法）**

- **限流与 IP 黑名单不是开箱即用**（`backend-workflow` SKILL 与 `framework-and-template-catalog.md`、`net-microservice-generator`）：`RateLimiting:Enabled` 默认 `false`（`UseRateLimiter` 在 `UseThirdNetMvc` 管道内），`BlackIpMiddleware` 未挂载——从「框架内置能力」移到「需要显式开启 / 接入」。
- **Redis 注册位置**（`net-microservice-generator`、`di-pipeline-and-startup.md`）：`AddAdminCommonInfrastructure` 内部已调 `AddRedisExtensionService`，Startup 无需另写；`AddAdminCommonInfrastructure`（ConfigureServices）与 `UseThirdNetMvc`（Configure，经 `UseAdminCommonMiddleware`）分开表述。
- **登录与权限回源**（`net-auth`、`rbac-flow.md`）：`AdminAccountValidator.Validate` 返回 `Task<List<Claim>>`，Claims 含 `user_type=admin`（`UserClaimTypes.UserType` / `UserClaimTypes.Admin`，HttpContext 表同步补行）；角色权限按 `role_key = ANY(@roleKeys)` 批量回源，Redis 键 `admin.role.perm.{roleKey}`，匹配走 `PermissionMatcher.Matches(userPermissions, requiredPermission)`；App 登出为会话级（同 sid）；框架仓里的参考路径标明不是生成项目路径。
- **枚举字典同步只在 Admin 启动链路**（`net-enum-dict`、`framework-and-template-catalog.md`）：`SystemEnumRegistry` 只反射 Admin 自己的 `{ProjectName}.Common`，Service 的 `MigrateHelper` 不调 `SystemEnumDictSync`；`DbValue` 未被读取，`[EnumMeta]` 能力表删去这一项。
- **缓存**（`net-cache-use`、`framework-and-template-catalog.md`）：缓存键格式补存量例外（`token.time.*`、`app:wechat_token:*`、内部簿记键 `cache.stamp.*`——受保护、不对管理员展示）；`RedisLock.Lock` 返回 `Task<bool>`。
- **EF Core**（`net-efcore-developer`）：DbContext 命名空间 `{ProjectName}.Admin.Database.DbContext`，`ServiceDbContext` 示例改 `HasDefaultSchema`，示例 SQL 表名 `admin.t_sys_dept`；可空字段 `string?`；`database update` 注明仅本地调试 / 显式回滚。
- **后台任务**（`net-background-job`）：`BackgroundLogger` 仅异常时由基类记录，成功日志需子类自行调用；删重复行。
- **文档强制规则与迁移命令**（`backend-workflow`、`frontend-workflow` 与 Stop 文档门）：`plan.md` / `changelog.md` 须存在（项目首次功能开发时先补建）；`plan.md` 仅在影响服务拆分 / 开发顺序 / 里程碑时要求本次已更新；迁移命令的 `--project` / `--startup-project` 路径改为 `Admin/{ProjectName}.Admin.Database` / `Admin/{ProjectName}.Admin.APIService`。

**前端（与模板源码对不上的说法）**

- **小程序 web-view 没有域名白名单**（`uniapp-template-setup` 三处、`frontend-workflow/references/project-structure.md`、`fullstack-review/references/review-rules.md`）：只收 `?app_id=`，经 `utils/appJump.ts` 的 `resolveWebviewUrl(apps, appId)` 从门户应用数据反查、命中 https 才渲染（锚定测试 `appJump.test.ts` WV-101~106）；`webviewAllowlist` / `isAllowedWebUrl` 的说法全部清除。另：帮助入口为 `XXX_HELP`，结构树补 `tracker/pageViewMixin.ts`。
- **Admin 模板的环境文件与目录**（`admin-template-setup`、`api-typescript-spec`）：模板只下发单一 `.env`，`.env.production` / `.env.local` 标为按需自建；删去不存在的 `src/types/`；CRUD 页依赖以生成的 `package.json` 为准（已含 wangeditor / echarts）。
- **Mock 剥离与开关**（`mock-stripping.md`、`api-typescript-spec`、`frontend-template-structure.md`）：桩模块统一为 `export const xxx = {}`，补 `stripMockPublicFilesPlugin` / `viteCompression`；开关是 `@/config` 导出的常量 `MOCK_ENABLED`（框架里没有 `isMockEnabled`），HelpBubble 用模板现成组件。
- **视觉与枚举**：`design-apple` 与 `frontend-design` 按页面类型分工（模板 Admin / Web 页面以 `design-apple` + 模板既有 token 为准，非模板的 C 端创意页由 `frontend-design` 主导），Admin 模板未加载 SF Pro（规格模板同步）；`vue-enum-dict` 示例改 `StatusEnum`（`@/api/types/enums`），约定补「优先复用模板已有通用枚举」；`frontend-workflow`「禁止 `.js`」限定 `src/` 业务代码，受保护模块补 `api/interfaces/`、`api/types/`、`mock/api/`。

**流程、测试与工具技能**

- **测试门判据**（`hooks.json` Stop 提示词、`fullstack-review`、根 `CLAUDE.md`、插件 README、`e2e-testing/references/report-format.md`）：统一为「没有未归因的失败，也没有已隔离的 Critical / Major 产品缺陷」——隔离了 Critical / Major 仍是阻断。
- **模板升级**（`thirdnet-template-upgrade`）：升级前先加载编码技能（否则被合规门拦截）；两轮回归都经 `e2e-testing` 编排器；`e2e/package.json` 默认归模板、保留项目追加的依赖；收尾与 Stop 四道门衔接（changelog 记升级条目、过 `fullstack-review`、存量项目缺文档先补齐）；`merge-protocol.md` / `report-template.md` 的 2-way 合并等级统一为 🟡（坐实破坏才升 🔴）。
- **e2e 参考文档**（`e2e-testing`）：`case-design.md` 骨架改 POST（`adminApi.postRaw(url, body)`）与正确的 spec 路径；`verification.md` 改 `python -m py_compile config.py run_all.py lib/*.py tests/*.py`；`fix-loop.md` 路径表述；`report-format.md` 的 P0 行补「隔离的 Critical / Major」。
- **工具技能**：`md-to-word` 的格式支持表按脚本实际能力重写；`thirdnet-doc-generator` 的 Admin / 小程序启动表分列、自定义文档输出 `docs/{文档类型}-{YYYYMMDD}.md`；`thirdnet-digital-twin` 删不存在的 `dataviz`、视觉风格数 6 种 / 4 种更正为 3 种；`proto-workflow` 测试归属 `e2e-testing`、补「门 D」；`fullstack-review/references/report-format.md` 删两处 `HasColumnType("timestamptz")`。
- **去重**：测试阶段委派与交付前审查以 `thirdnet-fullstack/references/shared-workflow-rules.md` 为唯一详细源，协调技能「测试阶段」只留「交给它 / 拿回来」的摘要；建项步骤注明默认调用 `thirdnet-mcp-setup` 装配；旧项目无 `e2e/` 时的决策顺序（先建议升级模板，不升级就跳过）只写一处。
- **测试底座位置**：根 README、插件 README、手册统一为「Admin 解决方案根 `e2e/`（或项目内 `testing/`）」；不写位置的「项目有 / 项目自带 e2e/」全部补上位置（`e2e-testing` 与 `thirdnet-doc-generator` 的 description、`frontend-workflow/references/e2e-test-index.md`）。

### Changed

- **技能 description**（17 个）：`fullstack-review` 改为正文实际的七大维度（后端规范、前端规范、跨端契约一致性、业务功能正确性、性能、安全性、文档与流程）并补「不用于」；协调技能由「本插件唯一入口技能」改为「全栈场景唯一入口技能」；重叠触发词各归其位——`net-enum-dict` ↔ `vue-enum-dict`（后端 C# / 前端 TS）、`api-typescript-spec` ↔ `net-api-developer`（`.ts` 契约层 / `.cs`）、`uniapp-template-setup` ↔ `thirdnet-template-upgrade`（新建 / 已有工程跟版，后者删去 `create-thirdnet-uniapp`、`uniapp` 两个与新建重叠的触发词）、`admin-template-setup` 删去与后端同名的 `thirdnet-admin`；三个「创建」类技能（`backend-workflow` / `admin-template-setup` / `net-microservice-generator`）都限定为单端创建并把全栈建项引导到协调技能；后端 8 技能、`vue-enum-dict`、`design-apple`、`uniapp-template-setup`、`thirdnet-template-upgrade` 补适用域（ThirdNet 模板生成的项目 / ThirdNet.Vibe）。
- **`thirdnet-digital-twin` frontmatter**：`author` 改为 `thirdnet`，删 `compatibility`（适用环境并入 description），description 去掉 Markdown 粗体；技能级 CHANGELOG 补 v2.33.3（3.7.1 时漏记）与 v2.33.4。
- **外部技能调用名**：文档统一为「裸名或所属插件的 `插件名:技能名` 前缀名」（`hooks.json` description、插件 README、根 `CLAUDE.md`、`skill-gate.mjs` 注释），`skill-gate.mjs` 的宽松实现不变；插件 README 的小程序路由说明按源码的 anyOf 结构改写。
- **`全栈开发手册.md`**：新增 V2.9；slash 命令补 `/thirdnet-fullstack:` 命名空间；辅助技能表对齐 marketplace；4.4 补小程序用例的微信运行时与 `deploy`；4.5 文档名对齐四类；4.6 自动检查更正为「合规门 + 规范告警 + 四道收尾门」并注明 ZCode 不加载 prompt 型钩子；V2.5 的 `e2e/target.json` 说法加版本限定。
- 本文件：合并两个重复的 `## 2.20.0 - 2026-07-23` 标题（同一次发版分两段记录；git 历史确认 `2.21.0` 从未发布）。

### 断言

- `scripts/check-layout-rules.mjs`：`STALE_CLAIM_RULES` 加四条——`webviewAllowlist` / `isAllowedWebUrl`、`isMockEnabled`、`request.delete(` / `request.put(`、不写位置的「项目有 / 项目自带 e2e/」；「任意 `插件名:` 前缀」一条的豁免词改为须出现在命中之前（跟在后面的「旧 / 已失效」可能只是句子的另一半）。新增纯规则 `versionRefErrors`（插件 README 版本行按格式断言，含目录清单版本与根 README 两处引用）与 `changelogVersionErrors`（CHANGELOG 首版本 = plugin.json、同版本不得有两个标题）。
- `scripts/check-layout.mjs`：过期说法的扫描范围扩到 `hooks.json` description、各 prompt 型钩子的提示词（此前只扫 Stop）、`plugin.json` 与 marketplace 条目 / 顶层的 description——description 是没有换行的整段文本，按句切开再查，否则一处豁免词会放过同一行后面的错口径；版本同步改用上面两条纯规则。
- `CLAUDE.md` 与插件 README「开发约定」的断言范围说明同步。
- `hooks/skill-gate.test.mjs`：Stop 用例补「没有已隔离的 Critical / Major 产品缺陷」断言。

### 测试

- `node scripts/check-layout.mjs` 全绿：24 个技能、版本同步全过（plugin.json / marketplace 条目 / 协调技能 frontmatter / README / CLAUDE.md / CHANGELOG 首版本，目录清单 0.103.0 的引用同步）、184 条链接目标存在、过期说法 122 份文档 0 命中。
- `node --test scripts/check-layout.test.mjs`：28 → 38 通过（新增四条过期说法规则与豁免位置、版本引用、CHANGELOG 标题的纯规则例，以及清单 / 钩子 description 与提示词写回旧口径、CHANGELOG 标题重复、README 版本引用漏改的变异例；「删掉被链接的参考文件」的期望条数 4 → 5）。
- `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`：60 通过（Stop 用例补一条断言）。
- `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`：65 通过（编排器代码未改，复跑确认）。
- `python plugins/thirdnet-fullstack/skills/e2e-testing/scripts/skeleton-python.test.py`：6 通过（骨架未改，复跑确认）。

### 未验证

- 框架仓基线：审核期间 `ThirdNet.AI` 工作区有并发改动（`frontend/e2e-tests/` 已不在工作区），测试底座的源码未能逐文件对照；发版前请确认基线提交。
- 版本化说法（Admin 0.0.71 / 0.0.72、Service 0.0.63）沿用 `project-creation.md` 既有的事实依据，本次没有重新生成产物核对。
- 前端只读了模板源码（`create-thirdnet-admin` 的 overrides 与 `frontend/minigram`），没有实际跑脚手架生成工程核对落盘结构。
- description 的触发词调整（删去 `thirdnet-admin`、`create-thirdnet-uniapp` / `uniapp` 等重叠词并补边界句）没有在真实会话里做触发召回验证。
- 新增的四条过期说法规则只对已知旧写法做了命中例，没有穷举其他历史写法。

### 版本同步

- `plugin.json` / marketplace 条目 / 协调技能 frontmatter / 插件 README / 仓库根 `CLAUDE.md`：**3.7.3**；marketplace 顶层 `metadata.version`：0.102.0 → 0.103.0（插件 README 与根 README 的引用同步）；根 `README.md` 的插件版本行与 `md-to-word`、`thirdnet-template-upgrade` 两条技能版本行同步。
- 技能版本（改到内容的 21 个各升一档）：`admin-template-setup` 1.6.4 → 1.6.5、`api-typescript-spec` 2.7.5 → 2.7.6、`backend-workflow` 1.8.4 → 1.8.5、`design-apple` 1.1.3 → 1.1.4、`e2e-testing` 1.1.2 → 1.1.3、`frontend-workflow` 2.11.4 → 2.11.5、`fullstack-review` 1.8.4 → 1.8.5、`md-to-word` 0.1.1 → 0.1.2、`net-api-developer` 1.6.3 → 1.6.4、`net-auth` 1.2.1 → 1.2.2、`net-background-job` 1.1.0 → 1.1.1、`net-cache-use` 1.2.1 → 1.2.2、`net-efcore-developer` 1.3.2 → 1.3.3、`net-enum-dict` 1.2.1 → 1.2.2、`net-microservice-generator` 1.3.1 → 1.3.2、`proto-workflow` 1.3.3 → 1.3.4、`thirdnet-digital-twin` 2.33.3 → 2.33.4、`thirdnet-doc-generator` 1.7.5 → 1.7.6、`thirdnet-template-upgrade` 0.13.2 → 0.13.3、`uniapp-template-setup` 1.2.1 → 1.2.2、`vue-enum-dict` 1.1.4 → 1.1.5。

## 3.7.2 - 2026-12-15

**e2e-testing 修复**——评审 3.3.0 → 3.7.1 引入的内容后，修掉 Python 通道 `--compose` 的两处实质缺陷（3.6.0 并入时未真跑验证的路径，上游 CHANGELOG 3.6.0「未验证」自认）、编排器三处一行级修正与 Python 骨架两处，共 7 项。TS 通道与两条通道的默认路径不受影响。

### Fixed

- **`start --compose` 起跑顺序与失败回滚**（编排器）：原先先 `spawn` 套件进程（detached），再 `compose up -d` 起依赖，最后才写 `run.json`，且全程无兜底——接管失败（无 compose 文件 / 无 compose 命令 / 读不出服务清单 / 无服务 / up 失败）时套件已在后台跑，却没有 `run.json`：`cleanup` / `findLeftovers` 靠 `listRuns` 读 `run.json` 定位轮次，这个进程成了清不掉的孤儿；依赖没就绪套件就开跑，首批用例的连接失败会被记成产品缺陷。现改为「准备先于落地」：解释器、环境变量、compose 接管全部完成在建轮次目录 / 开日志 / `spawn` 之前（新导出 `preparePythonRun`）；落地阶段 `spawn` 失败也会关日志 fd、拆掉刚建的轮次目录并回停本轮接管的服务（新导出 `undoComposeTakeOver`）再原样抛错。`composeTakeOver` 的 `up -d` 失败时同样先把这一把起的服务 `stop` 回去再抛——不停的话，下一轮 `--compose` 会把它们当成「用户自己在跑的实例」，`cleanup` 永远停不到。依赖就绪判据不变（`up -d` 返回即视为就绪，套件靠 `BACKEND_HEALTH` 探活）。`composeTakeOver` / `cleanupProject` 的 compose 执行器与 `startRun` 的预检 / spawn 均可注入，单测全程不起真进程。
- **`cleanup` 退出码语义**（编排器，Python 通道）：原先 `empty = leftovers.empty && composeStopped.length === 0`，而 `composeStopped` 只在 stop 成功时才赋值——stop 成功反而退出码 1，stop 失败 / compose 不可用反而退出码 0，与 SKILL.md「0 干净；1 仍有残留」两个方向都相反。现改为显式 `stopFailed` 标记：停成功 → 干净（0）；停不掉 → 1（`notes` 里已有原因）；`composeStopped` 仍是信息字段。
- **报告相对路径**（编排器）：`summarizePythonResults` 的 `relative()` 条件少了取反（`path.isAbsolute` 应为 `!path.isAbsolute`），Python 通道失败明细的「出错处」一直是绝对路径（TS 通道是相对的），单测还把这个行为断言死了；取反后与 TS 版一致——套件内的 traceback 帧转成相对路径，套件外仍保留绝对路径。
- **Python 通道报告不再出现 Playwright 说法**（编排器）：`renderResultsMarkdown` 的「另有 N 条未执行 | Playwright 汇总为 did not run」行只属于 TS 通道的 JSON 报告形态；Python 通道 `results.skipped` 恒为空而 `summary.didNotRun` 按模块计，该行在有模块未跑时必然出现且与紧随其后的模块清单重复计数。该行现限定 TS 通道。
- **`env external` 写入校验与 detect 对齐**（编排器）：端口判据从 `0–65535` 收紧为 `1–65535`（与 `externalModeProblem` 同线，0 放行会被 detect 阻断）；`--pg-db` 不是 `thirdnet_e2e` 时写入前就拦（原先照写任意库名，下一次 `detect` 必然列为阻断项，用户被自己刚写的配置挡住）；`USAGE` 补 `--pg-db`。
- **失败现场截图不再同名覆盖**（Python 骨架 `harness.py`）：失败时对最近两个页面各截一张，原先两页都写 `fail_<编号>.png`——前一张被后一张覆盖，`artifacts` 出现两条相同路径、`results.md` 现场列重复；多页时文件名带序号（`fail_<编号>_1.png` / `_2.png`），单页保持 `fail_<编号>.png` 不变。
- **首登强制改密的空密码保护**（Python 骨架 `web_login.py.tpl`）：弹窗出现而 `FIRST_LOGIN_NEW_PWD` 为空时（`config.py` 注释写「留空表示不自动改密」，默认值恰是空串），原先会拿空串填三个密码框、点确定、再把 `ADMIN_PWD` 改空——本轮后续登录全部失败；现在直接抛 RuntimeError 并指引配 `E2E_FIRST_LOGIN_NEW_PWD` 或改用已激活账号，不再提交空密码。`config.py.tpl` 注释同步该行为。

### 测试

- `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`：60 → 65 通过（startRun 注入假 spawn / 假 compose 的全路径：无 compose 文件在起跑前拒绝、落地失败回滚并 stop 本轮起的服务、composeTakeOver 只 up 没在跑的与 up 失败回停、undoComposeTakeOver 语义、cleanupProject 三态退出语义；另有相对路径、did not run 行限定与 env external 校验的断言更新）。
- `python plugins/thirdnet-fullstack/skills/e2e-testing/scripts/skeleton-python.test.py`：4 → 6 通过（新增失败截图命名、首登改密三态，进程内注入假 playwright；py_compile 从点名单 6 个扩为按目录枚举两个骨架目录的全部骨架，现 14 个）。
- `node scripts/check-layout.mjs` 全绿；`node --test scripts/check-layout.test.mjs` 28 通过；`node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs` 60 通过（不受本版影响，复跑确认）。

### 未验证

- Python 通道 `--compose` 接管真跑一轮（需要带 compose 与 `testing/` 的真实项目 + Docker）——沿用 3.6.0 以来的未验证口径；本版把起跑顺序与回滚修对，接管与回滚全路径已由注入假 spawn / 假 compose 的单测覆盖。
- 首登强制改密弹窗在真实 ThirdNet 后台上的行为（需要真实后台 + 种子账号首登）；多页截图场景需多角色 / 跨端会话实跑确认。

### 版本同步

- `plugin.json` / marketplace 条目 / 协调技能 frontmatter / 插件 README / 仓库根 `CLAUDE.md`：**3.7.2**；marketplace 顶层 `metadata.version`：0.101.0 → 0.102.0（插件 README 与根 README 的引用同步）。
- 技能版本：`e2e-testing` 1.1.1 → 1.1.2（编排器 `VERSION` 0.3.0 → 0.3.1）。

## 3.7.1 - 2026-12-15

**技能文档一致性修订**——全部是文档改动，编排器代码与单测不动。24 个技能全面排查后：修 2 处会让使用者出问题的契约冲突（详情接口类型、后端参考示例的类名）、6 处会让 `fullstack-review` 误判或让代理做错事的规则冲突、十余处措辞不一致，并把两份工作流里逐字重复的规则收进一份共享 reference。

### Changed

- **详情接口返回 `{Entity}Detail`**（前端契约补齐到模板现状：后端 `UserDetailMap` / `RoleDetailMap` / `ApiKeyDetailMap` / `ApiServiceDetailMap` / `AnnouncementDetailAppMap`，前端 web 的 `ApiKeyDetail` / `ApiServiceDetail` / `CacheKeyDetail` 与小程序的 `AnnouncementDetail`，两端已一致）：`api-typescript-spec` 的 DTO 命名行与 3.1–3.5 五段示例（`OrderDetail extends OrderItem`、接口契约、Real、Mock 实现、Mock 数据）；协调技能命名映射表加一行并删掉「前端详情接口 `getXxxDetail()` 同样返回 `{Entity}Item`」；`fullstack-review`（SKILL 与 `review-rules.md`）类型清单与映射加 Detail，「已知歧义与例外」加第 7 条（存量模块沿用已有类型、不为改名而改、不判错）；两个子代理的类型清单。
- **后端参考示例的类名对齐真实文件**（`net-api-developer/references/controller-service-examples.md`）：示例声称取自模板的 `UserManagerController.cs`，却写成带端段的 `UserItemManagerMap` / `UserQueryManagerMap` / `UserDetailManagerMap` / `UserCreateManagerMap` / `UserUpdateManagerMap` / `UpdateProfileManagerMap` / `AssignRolesManagerMap`——真实文件用的是不带端段的系统模块存量 DTO（`DTOs/System/`）。13 处类名与表后说明已改；`agents/backend-developer.md` 的示例名换成模板里真实存在的类。
- **外部技能调用名**：删掉「任意 `插件名:` 前缀均可」（`frontend-workflow`、`fullstack-review`、`agents/frontend-developer.md`），统一为「裸名或其所属插件的 `插件名:技能名` 前缀名；`thirdnet-fullstack:` 旧前缀已失效」——与协调技能「技能加载纪律」和 `hooks/skill-gate.mjs` 的判定一致。
- **Admin 前端项目名固定 `web`**：`frontend-workflow` 的模板创建确认项删「项目名称」（对齐 `admin-template-setup` 的落点约束）。
- **`fullstack-review` 规则对齐权威技能**（消除误判）：权限 + 操作日志一行改成三档（变更端点两特性齐全；仅需登录的自服务端点只带 `[OperLog]`、不挂 `[PermissionAuthorize]`；查询端点只带 `[PermissionAuthorize]`，返回敏感信息的查询端点另挂 `[OperLog]`）；「按钮无防抖」统一成「API 按钮缺 Loading + disabled；其他按钮无防抖 / 节流」（SKILL 两处、`report-format.md` 两处）；「已扩展第 3 个 Stop Hook」改成「Stop 收尾检查器的第 3 道门（审查门）」。
- **design-apple 的 Admin 例外**：模板既有类（`.page-container` 的边框与阴影、`el-table` 的 `border stripe`、`.page-title` 18px）以模板为准，Don'ts 只约束从零搭建的页面（SKILL 两处、`admin-template-setup` CRUD 一句、`fullstack-review`「已知歧义与例外」第 8 条）。
- **`thirdnet-doc-generator` 内部矛盾**：Step 4 的「能从代码确定的直接填」限定为数据库表结构文档与自定义文档，其余四类只填业务语言表述；Playwright MCP 删「会话内已启用」。
- **措辞与边界**：「知识入口唯一」补外部技能那句（`backend-workflow`）；「每个 .cs 文件只定义一个类型」三处统一为「一个顶级类型（class / enum / interface / record；EF 生成的 Designer / ModelSnapshot 除外）」；创建 Admin / Service 的路由表拆两行；分页结果写明 `PageListInfo<List<T>>`；`frontend-design` 路由限定为非模板页面 / C 端营销页（路由表与检查清单）；全量耗时三处统一为「约 6 ~ 8 分钟」；`net-microservice-generator` 补「接受 `X-API-Key` 的 Service 须自行注册 `IApiKeyValidator`」；协调技能「任一插件…另一插件」改「任一技能…另一端的技能」；`proto-workflow` 的 `xxx1` / `xxx2` 换成功能 A / 功能 B；`thirdnet-digital-twin` 的「主出入口」统一为「出入口」。
- **去重**：新建 `skills/thirdnet-fullstack/references/shared-workflow-rules.md`——行为准则 4 条、澄清规则通用部分、测试阶段委派、交付前审查段，两份工作流各改成一行指向（链接目标由 `check-layout.mjs` 校验）；能力目录的缓存域 key / TTL 明细删掉、指向 `net-cache-use`「Admin 缓存域参考」，目录定位由「单一事实来源」改为「索引」；`thirdnet-template-upgrade` 报告承接点长段压成一句、删「默认行为」空壳节、心智模型三段分流压成一条；`proto-workflow` 把「每次 `svn merge` 之后的固定动作」定义一次、四处步骤各压成一行；`vue-enum-dict` 概览表并入前后端速查对照表；`design-apple` 四份 reference 的重复抬头删除、§1 视觉主题只留两条；`e2e-testing` 的 `case-design.md` 缺口举例改为指向 `report-format.md`。
- **赘述**：协调技能开头两段同义合并、「测试体系」一条压成一句、两行 e2e 路由并成一行、控制器数量段只留「Admin 模板模块对照表」一处；`backend-workflow` 配置口径段压成一句指向 `project-creation.md`（并删掉与上一行重复的那条提示）；`frontend-workflow` 的 AskUserQuestion 说明块删除。
- **过期说法规则**（`scripts/check-layout-rules.mjs`）：`STALE_CLAIM_RULES` 加两条防回归——外部技能「任意 `插件名:` 前缀」、详情接口「`getXxxDetail()` 返回 Item」命中即报（豁免写明历史 / 改判 / 不要 / 禁止的行）；`check-layout.test.mjs` 按现有做法加纯规则例（27 → 28），并把「删掉被链接的参考文件」变异例的期望条数从 3 改成 4（backend-workflow 多了一条指向 `project-creation.md` 的链接）。

### 测试

- `node scripts/check-layout.mjs` 全绿：24 个技能、五处 3.7.1 一致、180 条链接目标存在、过期说法 117 份文档 0 命中。
- `node --test scripts/check-layout.test.mjs`：27 → 28 通过。
- `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`：60 通过（不受本版影响，复跑确认）。
- `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`：60 通过（不受本版影响，复跑确认）。

### 版本同步

- `plugin.json` / marketplace 条目 / 协调技能 frontmatter / 插件 README / 仓库根 `CLAUDE.md`：**3.7.1**；marketplace 顶层 `metadata.version`：0.100.0 → 0.101.0（插件 README 与根 README 的两处引用同步）；根 `README.md` 的插件版本行与 `thirdnet-template-upgrade` 技能版本行同步。
- 技能版本（改到内容的 16 个各升一档）：`api-typescript-spec` 2.7.4 → 2.7.5、`fullstack-review` 1.8.3 → 1.8.4、`frontend-workflow` 2.11.3 → 2.11.4、`backend-workflow` 1.8.3 → 1.8.4、`net-api-developer` 1.6.2 → 1.6.3、`net-efcore-developer` 1.3.1 → 1.3.2、`design-apple` 1.1.2 → 1.1.3、`admin-template-setup` 1.6.3 → 1.6.4、`thirdnet-doc-generator` 1.7.4 → 1.7.5、`e2e-testing` 1.1.0 → 1.1.1、`thirdnet-template-upgrade` 0.13.1 → 0.13.2、`proto-workflow` 1.3.2 → 1.3.3、`net-microservice-generator` 1.3.0 → 1.3.1、`thirdnet-digital-twin` 2.33.2 → 2.33.3、`vue-enum-dict` 1.1.3 → 1.1.4（协调技能 `thirdnet-fullstack` 随插件 3.7.1）。

## 3.7.0 - 2026-12-14

**e2e-testing 支持微信小程序运行时（技能侧）**。能力与检测都在测试底座（框架仓 `e2e-tests/`，随 Admin 模板下发为项目的 `e2e/`），技能只编排：编排器经底座契约命令（`mp-doctor --quick --json`、`deploy`、`--mp-runtime`）拿状态、传参、转出结果；`detect` 保持只读、零副作用（quick 档不启动开发者工具）。小程序用例的运行时可选、默认微信——产品的最终形态是小程序，H5 只作界面演示；小程序工程默认跑微信运行时，没装开发者工具时先问用户（装工具，还是这一轮改用 H5），用户主动提出或确认才换 H5——`start` 在没装且没显式选 H5 时以退出码 2 拒绝，不悄悄降级（底座 `auto` 只在「没安装」时退 H5 并在输出开头与结尾各打一行提示，技能这一侧不靠这个退路）。依据框架仓设计 `2026-12-14-mp-weixin-devtools-e2e-design.md` §5.9；与 §5.9 的「没安装只记 note——H5 运行时的常规一轮照常可跑」不同，本版在技能侧拦下（框架仓文档不改，两边口径暂不一致）。套件侧（§5.1 ~ 5.8）由框架仓另行实施，本版不含。

### Added

- **编排器 `detect` 输出微信运行时三项**（`skills/e2e-testing/scripts/e2e-orchestrator.mjs`）：`features.mpRuntime`、`prerequisites.wechatDevtools`（与 `docker` 并列）、`mpRuntime`（requested / effective）。能力判定按契约读底座 `package.json`：`mp:doctor` 与 `deploy` 两个脚本**都是字符串**才算带——半升级（只有 `mp:doctor`）判为不带并提示升级模板，而不是调到不存在的命令。能力为真且项目有小程序前端时，在 `e2e` 目录下执行 `mp-doctor --quick --json`（无副作用、退出码 0）并原样透传 `devtools` 四字段（state / cliPath / hint / downloadUrl）与 `mpRuntime`；探测失败或输出形状不对落 `state: error` 并记 note，不猜。新纯函数 `describeMpRuntime`（四态：能力缺失 / 无小程序前端不算缺口 / 探测失败 / 正常透传）；`capture` 加可选 `cwd`。没有小程序前端的项目不提示升级模板（能力仍如实为 `false`）；老底座那条 note 补一句：没升级之前小程序用例只能在 H5 上跑，先问用户这一轮怎么跑。开发者工具未安装时记一条 note（本地配置指定 `h5` 时不记——视作长期确认）：小程序工程默认跑微信运行时，不会悄悄退到 H5，先问用户（引导安装，还是这一轮改用 `--mp-runtime h5`）；用 H5 跑的轮次报告须写明运行时并记缺口。
- **`start --mp-runtime wechat|h5`**：只认「选项 + 值」两段写法（`--mp-runtime=wechat` 是底座脚本的形态，编排器按无法识别的参数报出）；两种写法（`--mp-runtime h5` / `--mp-runtime=h5`）写在 `--` 之后都报用法错误并指出「要放在 -- 之前」（那是透传给 Playwright 的位置）。四条校验（`validateOptionsForChannel` 加可选 `info` 入参，`startRun` 在 detect 之后补做）：只适用于 TS 通道；底座不带该能力 → 「底座版本不含微信小程序运行时：升级模板后可用」；要微信但 quick 探测为 `not-installed` → 附下载页与「或改用 --mp-runtime h5」；没装开发者工具、又没显式选 H5（本地配置也不是 `h5`）且这一轮会跑到小程序（没写 `--project`，或写了 `--project=minigram`）→ 拒绝并要求先问用户：装工具，还是这一轮改用 `--mp-runtime h5`（只跑后台子集 `--project=admin` 不拦）。编排器不做完整探测（那会启动开发者工具主进程）——登录与端口由底座 `up` 预检负责，`not-logged-in` / `port-disabled` 的中文引导经 `output.log` 原样保留。`buildBaseArgs` 把 `--mp-runtime=<值>` 放在透传参数之前。
- **`deploy` 一键部署子命令**：`parseDeployArgs`（缺省 `wechat`，`auto` 按 `wechat` 处理，其它值报中文用法错误）；`deployProject` 只支持 TS 底座，转调底座 `node env/e2e-env.mjs deploy --mp-runtime=<值>`（`stdio: 'inherit'`，同步长命令——发布后端、构建小程序、打开开发者工具都在前台走完），人读卡片原样到达终端，退出码原样返回。老底座（没有 `deploy` 脚本）→ 抛「底座版本不支持一键部署：升级模板后可用」，**不去调 `env:up` 凑合**；`not-installed` → 抛错附下载页与「或改用 deploy --mp-runtime h5」。成功（退出码 0）后打印「一键部署完成：环境保持运行，没有执行任何用例。测完请执行 cleanup。」——一键部署不是跑测试。`main` 在通用参数解析之前分流 `deploy`（`start` 的取值校验不认 `auto`），不做 detect 阻断项前置——环境检查交给底座 `deploy` 自己的预检，老底座的『不支持一键部署』不会被别的阻断项盖住。
- **新参考文档 `references/wechat-devtools.md`**：八节——为什么默认微信与不许悄悄降级、一次性准备三步（下载 → 扫码登录 → 开服务端口；非默认安装路径写 `E2E_WECHAT_DEVTOOLS_CLI`）、六种状态 → 引导话术表、引导流程（用户点名要在微信开发者工具里测或要一键部署才走：detect → 引导安装 → 重新探测 → 问「自动跑还是一键部署」；普通一轮不走这条，没装时按状态表先问用户）、一键部署后要转述的卡片四样与人工测微信登录的配置（`E2E_MP_APPID`）、耗时与并发预期（微信下小程序用例串行、`deploy` 是同步命令）、微信下失败现场位置、仍只能真机人工的两项（微信一键登录、手机号授权）。
- **SKILL.md 加要点**（1.0.0 → 1.1.0）：description 触发词（在微信开发者工具里跑小程序 / 一键部署小程序测试环境 / 微信开发者工具没装）；工作流总览点明两个运行时、默认微信；阶段 0 表加三行（能力缺失 / `not-installed` 引导 / 点名微信走引导流程）；阶段 1、阶段 3、速查表、参考索引、输出形态各补一处；正文新增 12 行，细节全在参考文档。`evals/evals.json` 追加第 9 例（没装开发者工具的引导路径）。阶段 0 表三行与阶段 3 注释按「默认微信、没装先问用户、确认才换 H5」定稿，评测用例加到 10 条。

### Changed

- **报告格式写明运行时**（`references/report-format.md`）：「范围与环境」加必填项——小程序用例的运行时（`wechat` / `h5` / 无小程序，取自 `e2e/.e2e-runtime/meta/meta.json` 的 `mpRuntime`），底座退到 H5 的两行提示原样带上；「风险分级与阻断结论」加一条——运行时是 `h5` 时「未在产品的最终形态上验证小程序界面」记为缺口，写进交付说明的「未覆盖项与原因」，不管结果是否全绿。编排器同步把运行时带出来——结果附录的环境表多一行「小程序运行时」（`meta.json` 记了才有），`report` 的 `next` 在运行时为 `h5` 时提醒记进未覆盖项。
- **业务用例的写法补小程序骨架**（`references/case-design.md`）：第 5 节尾新增「小程序业务用例骨架」（spec 与页面对象两段骨架 + `MpRuntime` 操作清单，注明以底座 `minigram/runtime/types.ts` 为准）；「写法约定」加小程序四条（只写一份、新操作加到 `MpRuntime` 并同时实现两端、仅微信功能用 `wechatOnly(mp, '<原因>')` 声明、页面对象放 `business/pages/minigram/`）；「先定范围」小程序行补「运行时可选、默认微信」。`scripts/skeleton-typecheck.mjs` 的检查范围随之扩到小程序骨架（临时目录清理扩 `business/pages/minigram` / `business/minigram`）——对真实底座的类型检查待底座就绪，见「未验证」。
- **其它技能的最小同步**：协调技能「测试阶段」、`frontend-workflow` / `backend-workflow` 的测试阶段行各加一句「小程序工程默认跑微信运行时；没装微信开发者工具时先问用户（按 `thirdnet-fullstack:e2e-testing` 引导安装，或这一轮改用 `--mp-runtime h5`），用户主动提出或确认后才用 H5」；`uniapp-template-setup` 前置条件的「微信开发者工具」行补 E2E 一句（默认是底座 `auto`，不是 `--mp-runtime wechat`）；`frontend-workflow/references/e2e-test-index.md` 去掉「小程序 H5」的说法（`minigram/` 行与四个项目行改为「运行时可选、默认微信」）。
- **过期说法规则**（`scripts/check-layout-rules.mjs`）：`STALE_CLAIM_RULES` 加一条——「小程序用例（界面用例）只/仅跑（在）H5」与「微信运行时自动化不做/不采用」命中即报（豁免写明 CHANGELOG / 原口径 / 改判 / 历史的行）；`check-layout.test.mjs` 按现有做法加纯规则例与仓库副本变异例。

### 测试

- `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`：45 → 60 通过（`describeMpRuntime` 四态与「没装先问」note + `detectProject` 能力判定与探测桩、`--mp-runtime` 解析 / 校验 / 透传、没装且没显式选 H5 的拒绝、`parseDeployArgs` + `deployProject` 注入 `spawnImpl` 全路径、`main deploy` 不被阻断项盖住、结果附录与 `next` 带出运行时）。
- `node --test scripts/check-layout.test.mjs`：25 → 27 通过。
- `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`：60 通过（不受本版影响，复跑确认）。
- `node scripts/check-layout.mjs` 全绿：24 个技能、五处 3.7.0 一致、链接目标存在、过期说法 116 份文档 0 命中。

### 未验证

- 小程序业务用例骨架对真实底座的类型检查（`skeleton-typecheck.mjs`）——待框架仓测试底座完成套件侧升级（`minigram/runtime/types.ts`、`mp` 夹具就绪）后执行；`wechatOnly` 与 `MpRuntime` 操作清单同样以届时底座实际接口为准。
- 干净会话实测（设计 §5.9 验收）——同上，另需本机安装并登录微信开发者工具后按「引导流程」与「一键部署」各走一遍。

### 版本同步

- `plugin.json` / marketplace 条目 / 协调技能 frontmatter / 插件 README / 仓库根 `CLAUDE.md`：**3.7.0**；marketplace 顶层 `metadata.version`：0.99.0 → 0.100.0。
- 技能版本：`e2e-testing` 1.0.0 → 1.1.0；改到内容各升一档——`frontend-workflow` 2.11.3、`backend-workflow` 1.8.3、`uniapp-template-setup` 1.2.1。
- 编排器 `VERSION`：0.2.0 → 0.3.0。

## 3.6.0 - 2026-12-14

测试技能合并：`test-automation` 与 `e2e-test-generator` 并为统一的 **`e2e-testing`**（技能 1.0.0，编排器 0.1.0 → 0.2.0）。12-12 交接文档的原始需求是「新增**一个**自动化测试的 skill……也可以单独使用，针对老项目……后端组件通过本地 docker 部署」，当时的决策 D3 把 Python 通道留成了独立技能，造成两个测试入口；本版并回一个入口。两条通道（ThirdNet TS 底座 / 非 ThirdNet Python 套件）共用「探测 → 环境 → 补用例 → 执行 → 报告 → 修复闭环」，报告格式、风险分级、修复闭环同一套标准；**环境 Docker 优先**——Docker 不可用时按三态（没装 / 没启动 / 超时）引导安装，或改配外部测试组件。

### Added

- **编排器支持 Python 通道**（`channel=python`，`skills/e2e-testing/scripts/e2e-orchestrator.mjs`）：探测（解释器按 `testing/.venv` → `python` → `python3` → `py -3`，`--python` 可指定；`import playwright.sync_api` 探活；`run_all.py` 契约检查——缺 `[run_all] 退出码：N` 行阻断、不认 `E2E_START` / `E2E_ONLY` 时拒绝 `--stage` / `--only`）；后台执行（环境固定 `E2E_MODE=3`，并强制 `PYTHONIOENCODING=utf-8` / `PYTHONUTF8=1`——Windows 下 Python 的 stdout 重定向默认走本地代码页 GBK，退出码行会被 UTF-8 读取打碎，实跑抓出；`--stage` / `--only` / `--compose` / `--env KEY=VALUE` / `--python`）；报告（读 `reports/findings.json` + `reports/plan.json`，新纯函数 `summarizePythonResults` 按阶段归集成与 TS 相同结构，「项目」维变「阶段」维、未执行按模块计）；`cleanup` 只停本轮接管的 compose 服务（`run.json` 记 `startedByRun`），**永不 `down`、永不 `-v`**。选项按通道校验：TS 与 Python 的子集写法互不认，给错报用法错误而不是静默跑成全量。
- **`env external` 子命令**：用户提供了测试专用的 PostgreSQL 与 Redis 时由编排器代写 `e2e/.e2e-runtime/e2e.local.env`——两组必须都给（底座见任一 `*_HOST` 即整体进入外部模式，缺的一组会落回本机默认地址）；拒绝换行 / 首尾空白 / 首尾引号（与底座解析行为不一致的写法）；文件已存在时拒绝，`--force` 先备份再只覆盖给定的键（`mergeLocalEnvLines` 保留注释与其它键）；写入前 `git check-ignore` 确认会被忽略（没装依赖时拒绝，先 `npm install`）；输出密码打码。配套纯函数 `renderLocalEnv`。
- **Docker 三态与外部模式前置校验**：`describeDockerProblem` 按 capture 结果区分 not-installed（ENOENT）/ daemon-down（非零退出）/ timeout，阻断文案各给各的路（装 Docker 的平台指引，或 `env external`）；`externalModeProblem` 在 `detect` 就拦「只给一组 HOST、库名不是 `thirdnet_e2e`、Redis 库号越界、端口非法」（底座要到 `env:up` 才拒，那时排查更绕）；`overlayProcessEnv` 把进程环境里的 `E2E_*` 叠加进本地文件值（底座优先级是「文件 < 进程环境」，编排器原先只读文件，shell 里 export 过变量时两边会不一致）。
- **新参考文档**：`references/environment.md`（两条通道的环境决策树、外部组件要求、compose 接管三点确认、底座只隔离 PG/Redis 的边界）；`references/python-bootstrap.md`（Python 首次生成四步、迭代补用例、变体选择、骨架正确落点）。
- **Python 骨架非交互化**（`assets/lib-skeletons/run_all.py.tpl`）：读 `E2E_MODE` / `E2E_START` / `E2E_ONLY`（接口沿用 `ThirdNet.AI.Harness` 真实项目已有的非交互参数，现成套件不用改即可被调度）；开跑前写 `reports/plan.json`（编排器判「声明了但没跑到」的依据）；每条结果带 `module`；结尾打印 `[run_all] 退出码：N`（与 TS 底座同一约定）；顶层异常打印 traceback 后以退出码 2 结束；`harness.py` 做加法（attach 记录页面、失败尽力截图进 `rec["artifacts"]`）；新增 `assets/testing.gitignore`（`.e2e-runtime/`、`artifacts/`、`__pycache__/`、`.venv/`、`run_state.json` 不入库，`reports/` 入库）。
- **单测**：`e2e-orchestrator.test.mjs` 23 → 45 例（Docker 三态、外部模式校验、env 文件渲染与合并、进程环境叠加、`summarizePythonResults`、`parsePythonRunOutput`、`classifyRisk` 异常退出、compose 文件识别、解释器探测、按通道选项校验、Python 轮次 `collectStatus` + `writeReport` 端到端含异常退出不分级）；新 `scripts/skeleton-python.test.py`（标准库 unittest，4 例：非交互运行 / `plan.json` / `module` 字段 / 退出码行 / 全骨架临时副本 `py_compile`；注入假 playwright 与假登录驱动，由 Node 侧包装调用，无 Python 时跳过）。

### Changed

- **统一入口与路由**：全仓 `thirdnet-fullstack:test-automation` / `e2e-test-generator` → `thirdnet-fullstack:e2e-testing`（协调技能、两个工作流、`e2e-test-index.md`、`fullstack-review`、`thirdnet-doc-generator`、两个子代理定义、Stop 测试门提示词），删掉「两条通道不要混用」「不要调 e2e-test-generator」类提醒。Stop 测试门的 Python 通道报告路径改为 `<套件目录>/.e2e-runtime/orchestrator/<轮次>/`（保留手动直接跑套件时的 `testing/reports/TEST_REPORT.md` 兜底，避免卡死老项目）；`skill-gate.test.mjs` 断言同步并钉住旧名不再出现。
- **异常退出不分级（两通道共用修正）**：`classifyRisk` 加 `abnormalExit`——退出码缺失或不是 0/1 时一律「未分级」，哪怕带着一份时间窗内的结果文件（原先只有「无退出码且无报告」才不分级；Python 套件退出码 2 / 进程被杀 / 模块导入失败时可能带着旧的 `findings.json`，会被误分级）。
- **`renderResultsMarkdown` 通道参数**：Python 通道「按项目」变「按阶段」、环境节显示解释器与 compose 接管情况、未执行按模块列出、无 HTML 报告；`nextStepOf` 按通道给排障路；`results.md` 落款、`USAGE`、文件头改通道中性。
- **骨架落点修正**：`state.py` / `data_factory.py` 的正确落点是 `lib/`（`harness.py` 里 `from lib import state`）——旧文档写成套件根，照抄会 `ImportError`，由新 Python 单测抓出；`architecture.md`、`python-bootstrap.md`、`README.md.tpl` 同步并注明旧落点作废。
- **`README.md.tpl` 重写**：`TEST_MODULES`（实际是 `STAGES`）、`artifacts/findings.json`（实际在 `reports/`）、「生成阶段只跑 py_compile」（与活校准门矛盾）三处与骨架对不上的事实改正，补编排器命令、三个环境变量、`plan.json`、`.gitignore` 说明。
- `evals/evals.json`：`skill_name` 改名；原 4 条按新流程改期望；新增 4 条（ThirdNet 项目跑回归、Docker 没装、非 ThirdNet 项目带 compose、给 `testing/` 项目补用例）。

### 文档与断言

- **仓库级文档**：根 `CLAUDE.md`（计数 25 → 24、「测试（2）」并成「测试（1）」、常用命令与脚本路径改 `e2e-testing`）；根 `README.md`（插件版本行、计数明细「2 测试」→「1 测试」）；`全栈开发手册.md`（计数、4.4 两个测试技能两行并一行并补 Python 通道与外部组件说明、3.4.3 的技能名、更新日志加 V2.7 行）；插件 `README.md`（版本、计数、测试节并一行、Stop 描述）。
- **清单**：`plugin.json` / `marketplace.json` 条目 description（「测试编排 / E2E 测试」并为「E2E 测试」，「等 25 个自有技能」→ 24）；技能目录改名后 frontmatter `name: e2e-testing` 等于目录名。
- **发版断言**：`scripts/check-layout-rules.mjs` 的 `STALE_CLAIM_RULES` 加一条——旧技能名 `test-automation` / `e2e-test-generator` 命中即报（豁免更新日志的日期行，V2.4 历史行保留原文）；`scripts/check-layout.test.mjs` 补命中与豁免用例，自有技能计数的变异测试改为反向（24 → 25）。

### 测试

- `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`：45 通过（23 旧 + 22 新）。
- `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`：60 通过。
- `node --test scripts/check-layout.test.mjs`：25 通过。
- `python plugins/thirdnet-fullstack/skills/e2e-testing/scripts/skeleton-python.test.py`：4 通过。
- `node scripts/check-layout.mjs` 全绿：24 个技能、五处 3.6.0 一致、167 条链接、过期说法 115 份文档 0 命中。
- 本机实跑：见「未验证」外的实跑记录——`detect` 对带 `e2e/` 的项目返回 `channel=ts` 且 Docker 三态正确、对带 `testing/` 的目录返回 `channel=python` 并逐条报契约缺口；`env external` 在临时目录演练全部拒绝路径与 `--force` 备份合并、打码（假凭据，不落真实项目）。

### 未验证

- 外部模式（`env external` 配好后）真跑一轮 ThirdNet 项目——需要测试专用的 PostgreSQL 与 Redis。
- Python 通道 `--compose` 接管真跑一轮——需要同时带 compose 与 `testing/` 的真实项目；`ThirdNet.AI.Harness` 是候选，但其运行器每个模块是 `mod.CASES` 列表，与插件骨架的单用例 `ID/NAME/run` 契约不同，兼容性只能真跑确认（编排器对它的「声明了但没跑到」按「未知」处理，不会误报）。
- 合并后的技能经插件加载后的触发与路由：需在新会话里用「跑一下 e2e」「给这个项目生成 E2E 测试」「Docker 没装」各走一遍。
- Stop 测试门在真实收尾流程中的表现（prompt 型钩子本就仅 Claude Code 生效）。

### 版本同步

- `plugin.json` / marketplace 条目 / 协调技能 frontmatter / 插件 README / 仓库根 `CLAUDE.md`：**3.6.0**；marketplace 顶层 `metadata.version`：0.98.0 → 0.99.0。
- 技能版本：`e2e-testing` 1.0.0（新立）；改到内容的各升一档——`backend-workflow` 1.8.2、`frontend-workflow` 2.11.2、`fullstack-review` 1.8.3、`thirdnet-doc-generator` 1.7.4。
- **改名须知**：更新插件后旧技能名（`test-automation` / `e2e-test-generator`）不再可用；按技能名配置的权限、自定义命令或个人指令需改成 `thirdnet-fullstack:e2e-testing`。凭据经 `env external` 命令行传入会留在会话记录里，只允许测试专用凭据。

## 3.5.2 - 2026-12-14

跟进框架仓（ThirdNet.AI）同日发布的模板批次：**Admin 模板 0.0.72 / Service 模板 0.0.63**（另有 `ThirdNet.Migrate` 0.0.30、`create-thirdnet-admin` 0.0.45）。框架侧两处行为变化直接影响本插件的建项与测试编排流程：① 测试底座（`e2e/`）从 Admin 模板 0.0.72 起**自动识别嵌套布局**——解决方案根下两层内扫不到前端时，回退到上两级的 `frontend/web`、`frontend/minigram`（目录存在且 `package.json` 声明了 `element-plus` / `@dcloudio/uni-app` 才采用；依据框架仓 `e2e-tests/env/target.mjs` 与 `target.test.mjs` 新增 4 例）；② Admin / Service 模板随包自带 `.gitignore`（包内带扩展名、`dotnet new` 经 rename 落成，Admin 落解决方案根、Service 落 `{name}/`；`thirdnet-migrate` 0.0.30 起把它归项目自有不比对）。据此把「建项必须写 `e2e/target.json`」的旧口径改为「仅 0.0.71 及更早的模板需要」。

### Changed

- **嵌套布局不再默认写 `target.json`**。编排器 `skills/test-automation/scripts/e2e-orchestrator.mjs` 的 `findFrontendDirs` 加同款回退（新导出纯函数 `nestedFrontendDir` 供单测；`target.json` 显式指定时仍只认指定目录），「没找到管理后台前端目录」的排障文案同步说明两个识别范围；`e2e-orchestrator.test.mjs` 新增 2 例（上两级存在且声明依赖才返回、目录不存在或非目录返回 null）。文档：`backend-workflow/references/project-creation.md` 第 8 步改为「仅 Admin 模板 0.0.71 需要；0.0.72 起跳过」，结构树补 `.gitignore` 行并修正 `target.json` 行注释，「忽略规则」按随包骨架重写（版本库根仍要盖住 `.mcp.json`）；`frontend-workflow/references/e2e-test-index.md` 的 `target.json` 行加版本限定。
- **仓库级文档同步**：仓库根 `CLAUDE.md`（技能清单 test-automation 行、Stop 测试门说明）、`全栈开发手册.md`（3.4.3 改为「旧模板才需要登记」，更新日志加 V2.6 行）。
- **「过期说法」发版断言加一条规则**（`scripts/check-layout-rules.mjs`）：「target.json 指路 / 登记前端工程位置 / `../../frontend/<名>` 路径 / 用 webDir 指向前端」类说法，同一行不带版本限定（`0.0.72`、`0.0.71 及更早/才/需要`、`仅 0.0.71`、`更早`、`旧模板`）即报过期——防止 0.0.71-only 的建项接线步骤回潮成无条件步骤；`scripts/check-layout.test.mjs` 补 3 条命中与 4 条豁免用例。

- **4 个技能入口同口径改写**（与本批其余改动同一会话收尾）：协调技能 `thirdnet-fullstack/SKILL.md` 的 frontmatter `metadata.version` → 3.5.2（plugin.json / marketplace 条目 / 插件 README / 仓库根 CLAUDE.md / 根 README 此前已升，此处补齐五处一致），「带测试底座」blockquote 末句与创建步骤 5「测试底座接线」改为按模板版本分支——Admin 模板 ≥ 0.0.72 跳过（底座自动识别两层内与上两级 `frontend/` 的前端工程），仅 0.0.71 及更早写 `target.json`（JSON 示例与版本限定语同行）；`test-automation/SKILL.md` 的「术语与位置」改写（独立 JSON 示例并入带限定语的句子：0.0.72 起自动识别两层内与上两级 `frontend/`，旧模板 ≤ 0.0.71 才在 `e2e/target.json` 指路），排障表「没找到管理后台前端目录」行改为先说明 0.0.72 起的识别范围（两层内 + 上两级 `frontend/`，目录存在且声明对应依赖才采用）、目录名或位置特殊才写 `webDir`/`minigramDir`、旧模板的底座没有这条回退（`detect` 过了、起环境时才报）——91 行（布局问题用 `backendCsproj` 指定）核对无误不动，93 行补「`webDir` 指错时 `detect` 就拦、`minigramDir` 到起环境才报」的区别；`backend-workflow/SKILL.md` 项目创建末句改为「仅 Admin 模板 0.0.71 及更早需要给 `e2e/target.json` 登记前端工程位置；0.0.72 起自动识别嵌套布局，跳过第 8 步」；`thirdnet-template-upgrade/SKILL.md` 升级第 0 步「先接线」改为仅本次升到 0.0.71 及更早（`e2e/` 自 0.0.71 起随包下发，实际只有 0.0.71）才需要，0.0.72 起自动识别跳过，「`target.json` 归项目所有、已写过的跳过」保留。

### 验证

- `node scripts/check-layout.mjs` 全部通过：3.5.2 五处一致、自有技能计数 25、167 条 `.md` 链接目标均存在、「过期说法」扫 114 份文档 0 命中。改写前报 9 条 FAIL，全部落在 4 个 SKILL.md：版本同步 1（协调技能 frontmatter 仍是 3.5.1）+ 过期说法 7 行（协调技能 176 / 192、test-automation 24 / 27 / 92、backend-workflow 84、thirdnet-template-upgrade 206）+ 根 README 技能版本行 1（frontmatter 未升级的联动）。
- `node --test scripts/check-layout.test.mjs` 24 通过（含「当前仓库通过发版断言」）。
- `node --test plugins/thirdnet-fullstack/skills/test-automation/scripts/e2e-orchestrator.test.mjs` 23 通过（21 旧 + 2 新）。
- 框架侧验证见框架仓 `backend/changelog.md` 本批条目（`target.test.mjs` 28 通过、Migrate 63 通过、模板打包 + 隔离 hive 生成冒烟通过：`.gitignore` 落解决方案根与 `{name}/`、同根生成 Service 不再冲突）。

## 3.5.1 - 2026-12-14

对照框架仓源码把各技能整体校准了一遍。起因是一轮整体审查：逐个技能核对「规范、流程与框架代码是否一致」，确认 12 项不一致，其中两项会让流程走不通（新模块的菜单登记方式过时；测试底座认不出插件强制的嵌套布局），六项会让模型给出错误做法，四项是文档卫生。根因是同一个事实在多个技能里各写一份，框架侧改了、插件没跟上——所以这次除了逐条改正，把易漂移的事实收敛到单一出处，并加了一组发版断言防止复发。

依据全部是框架仓（`D:\Vibe\ThirdNet.AI`）的源码与配置文件，逐条写在下面。没有编译、没有起环境、没有跑真实会话（见「未验证」）。

### Fixed

- **菜单是代码定义，不是手插的数据**（高）。`net-auth`「新增权限保护模块的步骤」第 3 步还是 `INSERT INTO admin.t_sys_menu`，协调技能、后端子代理、`net-api-developer` 的示例、`backend-workflow` 的流程里也都写「菜单数据配置」。框架实际是：Admin 的菜单全部在 `Admin/{ProjectName}.Admin.APIService/Data/MenuSync.cs` 的 `BuildDefinitions()` 里，每次启动由 `MigrateHelper.InitializeDatabasesAsync` 幂等对账进库（缺则插、结构变则更、`menu_name` 不覆盖、从不硬删），手插的行换库即丢。依据：`backend/src/Admin/ThirdNetVibe.Admin.APIService/Data/MenuSync.cs`、`MigrateHelper.cs`、`backend/src/Tools/ThirdNetVibe.Common/Data/MenuDef.cs`、`MenuSyncHelper.cs`、`MenuSyncResult.cs`、`backend/src/Service/ThirdNetVibe.Service.API/Data/ServiceMenuSync.cs`。
  - **单一出处**：`backend-workflow/references/framework-and-template-catalog.md` 第 2 层新增小节「菜单对账（Data/）」——`MenuDef` 的位置参数与合成键约定（`*` / 权限串 / `dir:`+前缀 / `page:`+前缀）、`MenuSyncHelper.UpsertAsync` 的对账策略、Admin 的 `MenuSync` 与私有辅助 `Page(...)` / `Buttons(...)`、微服务的 `ServiceMenuSync.BuildDefinitions()`、启动时的执行顺序、页面 `Component` 与前端动态路由的关系，附一段可直接照写的代码示例。目录的 `permission_prefix` 有两个用途也写清了：除合成目录的 Key 外，角色管理里整目录授权会压缩成一条 `{目录前缀}:*`（依据 `Admin/ThirdNetVibe.Admin.APIService/Services/SysRoleService.cs`），所以页面权限前缀的首段要与所在目录一致。反向索引加两行。
  - **各处改写并指向该出处**：`net-auth` 第 3 步换成代码示例（挂到已有目录 `dir:sys` 下的页面 + 按钮，另给新目录的写法），`references/rbac-flow.md` 同步；协调技能的后端阶段要点、派发示例（顺带把 `notice_id` 改成主键 `id`、日期改对）与「RBAC 桥接」的说明；`agents/backend-developer.md` 的硬约束、TodoWrite 步骤与返回约定；`net-api-developer/references/controller-service-examples.md` 的权限串登记说明。
  - **流程补步**：`backend-workflow`「功能开发流程」加第 9 步「菜单定义」，「开发完成校验 → 流程合规」加一条勾选项，「代码规范速查」加一行；`references/di-pipeline-and-startup.md` 的 `InitializeDatabasesAsync` 说明补全启动顺序（迁移 → 菜单对账 → 默认配置对账 → 首次种子 → 枚举字典同步），`Program.cs` 示例补上模板自带的 `DisplayTimeZoneValidator.Validate`（依据 `Admin/ThirdNetVibe.Admin.APIService/Program.cs`，2026-11-30 起在模板源码里）；同一份 DI 参考另注明「10 步」是文档的编号约定，模板 `Startup.cs` 在心跳与业务服务之间还有三组内置后台任务、业务服务之后还有 App 认证相关的注册，新模块的 Service 加在 `// 业务服务层` 注释块里（依据 `Admin/ThirdNetVibe.Admin.APIService/Startup.cs`）；`references/project-spec-template.md`「授权策略」下补「菜单定义」小节（页面 + 列表 / 查询 / 新增 / 修改 / 删除五个按钮），API 清单示例的删除路由改为 `delete/{id}`。
  - **审查规则**：`fullstack-review` 的「后端 8 件套」把「菜单数据」改为「菜单定义」，`references/scope-and-vcs.md` 的产物清单、`references/review-rules.md` 的 A4 加一条规则（菜单在 `BuildDefinitions()` 有定义、未手插库），「速查」加第 21 条（只插库没进定义 → Major）。
- **测试底座与嵌套布局**（高）。`e2e/` 随 Admin 模板落在解决方案根（`backend/{ProjectName}.Admin/`，`.slnx` 所在目录），而插件十几处文档把它说成「项目根有 `e2e/`」；更实质的是底座在解决方案根下两层内自动识别前端工程，插件建项时前端在外面（`../../frontend/web`），`test-automation` 的 `detect` 直接阻断。依据：框架仓 `e2e-tests/env/target.mjs` 的 `resolveTarget()` 与 `target.json` 覆盖规则，插件 `skills/test-automation/scripts/e2e-orchestrator.mjs` 的 `findFrontendDirs`。
  - **建项即接线**：`backend-workflow/references/project-creation.md` 由 7 步改为 8 步，新增第 8 步新建 `e2e/target.json`：只建管理后台写 `{ "webDir": "../../frontend/web" }`，另建了小程序再加 `"minigramDir": "../../frontend/minigram"`（仅在该目录存在时写——指向不存在的目录，`detect` 不拦、底座起环境时才报错）；模板本身不带这个文件；结构树补 `target.json`，并说明全栈布局下 `.mcp.json`、`.gitignore` 与两个前端工程不在解决方案根这棵树里。协调技能「创建步骤」加第 5 步，「目标目录布局」下用一段定义清楚「带测试底座」指什么。
  - **术语统一**：协调技能、`backend-workflow`、`frontend-workflow`、`fullstack-review`、`thirdnet-template-upgrade`、`test-automation`、`e2e-test-index.md`、两个子代理、根 `CLAUDE.md`、`全栈开发手册.md`，一律说「Admin 解决方案根带测试底座」。`test-automation` 开头加「术语与位置」（命令里的 `<项目根>` 就是 Admin 解决方案根），排障表加两行（找不到前端目录 → 写 `target.json`；`E2E_*_DIR 指向的目录不存在` → 删掉指向不存在目录的项）。`thirdnet-template-upgrade`「升级后回归」加第 0 步：升级第一次把 `e2e/` 带进项目时先接线。
  - **Stop 收尾门**：`hooks/hooks.json` 的测试门前置由「项目根下有 `e2e/`」改为「Admin 解决方案根（`.slnx` 所在目录）下有 `e2e/`，或项目里有 `testing/`」，`hooks.json` 的 description 与 `hooks/skill-gate.test.mjs` 的断言同步（断言同时钉住「不再出现旧说法」）。
- **MCP 技能把两个库的内容写反**（中）。原文说框架库（`DefaultConnectionString`）里是用户 / 角色 / 菜单 / 部门 / 字典 / 配置 / 操作日志，业务库（`ConnectionString`）里「只有你自己的业务实体表」——实际相反。依据：`Admin/ThirdNetVibe.Admin.Database/DbContext/AdminDbContext.cs`（admin schema，`SysUsers` / `SysRoles` / `SysMenus` / `SysDepts` / `SysConfigs` / `SysDictTypes` / `SysOperLogs` / `ApiKeys` / `ApiServices` / 一组 App 表）、`Data/Migrations/ThirdNetDb/ThirdNetDbContextModelSnapshot.cs`（public schema 的 11 张表：应用信息、应用授权、框架应用角色、IP 黑白名单、访问日志及历史、权限目录、功能表、后台任务日志）、`Admin/ThirdNetVibe.Admin.APIService/appsettings.Development.json`（两个连接串指向同一个库，只是 schema 不同）。`thirdnet-mcp-setup/SKILL.md` 与 `references/mcp-deep-dive.md` 的两张表对调，选项说明与「何时暴露给 Claude」同步，并注明默认开发配置下两个连接串是同一个数据库。
- **`.mcp.json` 的落点**（中）。原文固定写在解决方案根，理由是「也就是用户用 Claude Code 打开的那一层」——用协调技能建的全栈项目里，用户打开的是最外层，放解决方案根不会被加载。改为「写到用户打开 IDE 的那一层」（全栈布局是 `{项目根}/.mcp.json`，只做后端才是解决方案根），`.gitignore` 跟着放版本库根；`project-creation.md` 第 7 步、结构树与「忽略规则」同步。
- **`vue-tsc --noEmit` 对 Web 工程是空跑**（中）。`fullstack-review` 的运行校验、`review-rules.md` 的 G 段与 `thirdnet-template-upgrade` 的验证命令都把它当类型检查。Web 工程的 `tsconfig.json` 是方案式（`files: []` + `references`），类型检查脚本是 `vue-tsc -b`；`--noEmit` 只适用于小程序工程。依据：框架仓 `frontend/web/package.json`、`frontend/web/tsconfig.json`、`frontend/minigram/package.json`。三处改为 `npm run type-check`，并写明两者的区别。
- **日期时间格式**（中）。协调技能的派发示例与 `fullstack-review` 的类型对照把 `DateTime` 写成 ISO 8601，`api-typescript-spec` 的 Mock 示例用 ISO 串与 `toISOString()`。框架的 `DateTimeConverter` 输出本地时间 `yyyy-MM-dd HH:mm:ss`（`api-typescript-spec` 自己的类型规则一节早已写对）。三处改正；`review-rules.md` 的类型对照行补上日期格式。
- **`--api-target` 的行为描述过期**（中）。原文说它「只替换 `vite.config.ts` 的兜底值、不会改变开发代理、重新安装并指定它无效」。脚手架 0.0.44 起占位符挪到了 override 的 `.env`，`--api-target` 的值写进生成项目的 `VITE_API_TARGET`，`vite.config.ts` 读它、自身不含占位符。依据：框架仓 `frontend/create-thirdnet-admin/overrides/.env`、`overrides/vite.config.ts`、`__tests__/override-env.test.js`、`bin/create.js`。`admin-template-setup/SKILL.md` 四处与 `references/frontend-template-structure.md` 的根目录树、占位符对照表、override 清单改正（5 个 override 文件：4 个带占位符，`vite.config.ts` 不带）。
- **受保护视图清单漏了 `src/views/app/`**（中）。应用接入的 7 个页面是模板内置模块，`frontend-workflow` 的「模板功能代码保护」与校验清单、`review-rules.md` 的 B4 都只列了 `system/`、`api/`。依据：框架仓 `frontend/web/src/views/app/`（analytics / announcement / appitem / application / tag / track / user）。三处补上；`frontend-template-structure.md` 的页面清单补「应用接入页面」一表。
- **`SaveChangesWithUniqueGuardAsync` 的归属矛盾**（低）。能力目录把它列在框架库 `ThirdNet.Vibe.WebAPI` 一节，`net-api-developer` 又正确地标为模板层。它是 Admin 模板自带的扩展，不在框架 NuGet 包里。依据：`Admin/ThirdNetVibe.Admin.APIService/Services/DbConcurrencyExtensions.cs`、`Admin/ThirdNetVibe.Admin.Database/EntityConfigurations/AuditPropertyExtensions.cs`、`backend/Template/ThirdNet.Admin.Template/ThirdNet.Admin.Template.csproj`（打包 `src/Admin/**` 与 `src/Tools/**`）、Service 模板包里没有这两个文件。能力目录把它移到第 2 层「业务层失效助手与模板扩展」，同层补 `ConfigureAuditFields()`；`net-efcore-developer` 三处与 `net-api-developer` 一处改归属，并注明 Service 微服务模板不带这两样、需要时拷贝文件并改命名空间。
- **DTO 目录树与实际不符**（低）。`net-api-developer` 的目录树漏了 `DTOs/` 根下的 `ApiKey*Map.cs` / `ApiService*Map.cs`（12 个文件）、`DTOs/Auth/`、`DTOs/Framework/`，却列了并不存在的 `DTOs/Shared/`，还把 `UserItemMap.cs` 同时写在两个目录下；`Controllers/Cockpit|Third|Shared` 没标「按需新建」；一处注释说工具型 DTO 放 `DTOs/Shared/`，实际在 `DTOs/System/`。依据：框架仓 `Admin/ThirdNetVibe.Admin.APIService/DTOs/`、`Controllers/`、`Services/` 的实际目录。目录树按实际重写，存量位置说明改正。
- **其余小项**（低）：
  - 删除 `admin-template-setup` 的「依赖缺失提醒」——`echarts` 与 wangEditor 已在脚手架模板的 `package.json` 里（依据 `frontend/create-thirdnet-admin/template/package.json`）。
  - `net-enum-dict` 的 Service 落点 `Services/{Endpoint}/` 改为 `Services/{Domain}/`，与 `net-api-developer` 的「Service 按业务域归档」一致。
  - `api-typescript-spec` 构建模式表的 `build:proto` 行注明：只有参考工程带这个脚本，脚手架生成的项目没有（依据 `frontend/web/package.json` 与 `frontend/create-thirdnet-admin/template/package.json`）。
  - `thirdnet-template-upgrade` 的验证命令：Web 的 `npm run build` 只做 `vite build`，不含类型检查，补一行 `npm run type-check`。
  - `fullstack-review/references/review-rules.md`：DTO 与 Service 的命名规则带端段；「迁移仅在用户明确要求时创建」改为「迁移文件随实体变更创建，大表走 expand/contract」；URL 路由对照里详情是 `GET /{module}/{id}`、删除带 `/{id}`；后端文档路径改为生成项目的 `backend/{ProjectName}.Admin/`。
  - `admin-template-setup` 参考代码表里 `e2e/` 的位置；`frontend-template-structure.md` 把只读的「权限查看」页从「查看与管理」改正。
  - `admin-template-setup/references/frontend-template-structure.md` 的目录树补齐漏列的文件：`components/` 的 4 个组件（FileUpload、ModuleHelp、ResetPwdResultDialog、RichTextEditorCore）、`utils/` 的 5 个工具（download、image、password、passwordGen、redirect）、`router/constants.ts` 与 5 个页面级样式文件（依据框架仓 `frontend/web/src/` 各目录的实际文件）。

### Added

- **发版断言加一组「过期说法」**（`scripts/check-layout.mjs`，纯规则 `staleClaimErrors` 在 `check-layout-rules.mjs`，规则表 `STALE_CLAIM_RULES`）：七类这次纠正过的旧口径再写回去就 FAIL——手写 `INSERT INTO admin.t_sys_menu`、把菜单说成「数据配置」、不带否定地写 ISO 8601、不带否定也不带小程序 / 独立脚手架语境地写 `vue-tsc --noEmit`、`vite.config.ts` 里的代理占位符字面量、`Services/{Endpoint}/`、把 `e2e/` 说成在项目根。范围：`skills/` 下全部 `.md`（各级 `CHANGELOG.md` 与 `evals/` 除外）、`agents/*.md`、仓库根 `CLAUDE.md` / `README.md` / `全栈开发手册.md`、插件 `README.md`，以及 `hooks.json` 的 Stop 提示词（按解码后的段落逐行查）。同一行写明否定的可以提旧说法（豁免词逐条列在规则里），每条规则附带现行口径，改的人不用再翻别处。
- **适用域声明**：`frontend-workflow` 与 `api-typescript-spec` 的 description 与正文开头各加一句「仅适用于 ThirdNet 模板生成的项目（工程根目录有 `.template-version.json`）或使用 ThirdNet.Vibe 框架的项目」——两者的描述原先没有 ThirdNet 限定，`当执行前端开发任务时必须使用` 这类触发语会在非 ThirdNet 项目里套用「仅 GET/POST」「必须用模板创建」等强制约定。

### Changed

- **框架仓文档**（`D:\Vibe\ThirdNet.AI\CLAUDE.md`，只动「插件系统」一章）：原内容还是 `thirdnet-backend`（10 个技能，含已合并的 `net-authentication` / `net-rbac` / `net-database-bulkcopy`）与 `thirdnet-frontend`（把 6 个外部技能算作内置）。重写为现行结构：`thirdnet-fullstack`（`tianbiai/thirdnet-dev`，25 个自有 + 6 个外部）、本仓模块与技能的对应表、钩子分 command 型与 prompt 型（后者仅 Claude Code 加载）、「框架侧改动时要同步的事」。
- **插件仓文档**：根 `CLAUDE.md` 的断言范围与常用命令注释、三处「带测试底座」的说法；插件 `README.md` 的开发约定；`全栈开发手册.md` 3.4.3 对 `e2e/` 位置的说明；路线图 `docs/superpowers/plans/2026-12-14-followup-roadmap.md` 加 1.5「整体审查」一节、状态行、1.3 的 G / H 两项，批次 2 加「嵌套布局 + `target.json` 实跑」与两条修复的走查；交接文档 `docs/superpowers/specs/2026-12-12-e2e-handoff-plugin-and-template.md` 的模板仓改造清单登记 T8「测试底座直接识别嵌套布局」。

### 测试

- **提交前复核**（对照框架仓工作副本，把这轮写进技能的具体数字与几处没改过的说法再核一遍）：26 个 Manager 控制器（另 1 个基类 `AppManagerControllerBase`）+ 6 个 App 控制器；27 个 API 模块、5 个 store、13 个 composable；小程序 5 个契约模块、9 个页面；测试底座 84 个 spec、24 个测试目录，各目录的 spec 数与 `e2e-test-index.md` 逐项一致；脚手架 `create-thirdnet-admin` 0.0.44、`create-thirdnet-uniapp` 0.0.6，模板 0.0.71 / 0.0.62；`DateTimeConverter` 输出本地时间 `yyyy-MM-dd HH:mm:ss`（`backend/Library/ThirdNet.Vibe.Common/json/`）；权限目录表写的是框架库（`ThirdNetDatabaseHelper.InitializePermissionCatalogTableAsync`）；启动扩展方法名、`/health/ready`、开发端口 5000、compose 端口 15432 / 16379、种子账号 `admin / admin@2026`；底座本身不带 `target.json`，新建不会覆盖模板内容。复核改掉三处：① 我自己写错的一句——目录的 `permission_prefix` 并非「只用于合成 Key、与权限串无关」，整目录授权时会压缩成 `{目录前缀}:*`（能力目录、`net-auth`、spec 模板三处已更正）；② 建项第 8 步原先给的是一条带 `minigramDir` 的现成命令，容易被照抄进没有小程序的项目，改成按两种情形给文件内容；③ 前端结构参考的目录树漏了 10 个文件，已补齐。
- **单元测试**：`skill-gate.test.mjs` 60 条、`check-layout.test.mjs` 20 → 24 条、`e2e-orchestrator.test.mjs` 21 条，共 105 条全过。新增的 4 条：过期说法的纯规则两条（七类各自命中并带行号；写明否定 / 小程序语境 / 独立脚手架的不算，读不到的来源跳过）、变异两条（往参考文档写回菜单的 INSERT 语句；另一次调用里对 Stop 提示词、子代理文档、根 `CLAUDE.md` 各做一处变异），变异用例均退出码 1 且报出路径与行号。Stop 收尾门那条既有用例的断言已随提示词同步。
- **`node scripts/check-layout.mjs` 通过**：3.5.1 五处一致、自有技能计数 25、167 条 `.md` 链接目标均存在、「过期说法」扫 114 份文档 0 命中。
- **过期说法规则对修复前的文本有效**：规则写好后先拿当前仓库试扫，报出两处没改到的 `vue-tsc --noEmit`——`thirdnet-digital-twin/SKILL.md`（独立脚手架的脚本，单一 tsconfig，`--noEmit` 在那里有效，给规则加了「独立脚手架」豁免）与一份带日期的评审记录（`evals/` 整体排除）。
- **嵌套布局在临时骨架上验到「探测通过」**（系统临时目录，按插件布局搭：`Demo/backend/Demo.Admin/` 带空 csproj、`.template-version.json` 与一份 `e2e/`，`Demo/frontend/web/package.json` 依赖 `element-plus`；事后已删除）：
  - 不写 `target.json`：`detect` 退出码 2，阻断项「没找到管理后台前端目录」。
  - 写 `{ "webDir": "../../frontend/web" }`：`layout.web` 为 `../../frontend/web`，布局阻断消失（只剩「还没 npm install」）；底座的 `resolveTarget()` 把 `web.dir` 解析到解决方案根外面的 `Demo\frontend\web`，`minigram` 为 null。
  - 加上指向不存在目录的 `minigramDir`：`detect` 不拦，`resolveTarget()` 抛 `E2E_MINIGRAM_DIR 指向的目录不存在`——所以文档写的是「目录存在才写」。
  - 补上 `Demo/frontend/minigram/package.json`（依赖 `@dcloudio/uni-app`）后两项都写：两个目录都被识别。

### 版本同步

`plugin.json` 与 `marketplace.json` 条目 3.5.0 → 3.5.1；marketplace `metadata.version` 0.96.0 → 0.97.0；协调技能 frontmatter → 3.5.1；插件 `README.md` 版本行、仓库根 `README.md`（两处 + 清单版本 + `thirdnet-template-upgrade` 版本行）与根 `CLAUDE.md` 的版本引用同步。技能版本：`backend-workflow` 1.8.1、`net-api-developer` 1.6.2、`net-efcore-developer` 1.3.1、`net-auth` 1.2.1、`net-enum-dict` 1.2.1、`api-typescript-spec` 2.7.4、`admin-template-setup` 1.6.3、`frontend-workflow` 2.11.1、`fullstack-review` 1.8.2、`test-automation` 0.1.1、`thirdnet-mcp-setup` 0.1.2、`thirdnet-template-upgrade` 0.13.1。钩子数量与类型不变（2 prompt + 3 command），`--pre` 路由表与 `--post` 规则未改；Stop 提示词只改了测试门的前置一句。

### 未验证

- **两条高风险修复没有在真实会话里走查**：新会话里用「给通知管理加个模块」「跑一下 e2e」各走一遍，看菜单是否写进 `Data/MenuSync.cs` 的 `BuildDefinitions()`、建项时是否写了 `target.json`。记入路线图批次 2。
- **`e2e/target.json` 只验到探测与目录解析**，没有真正起环境、跑用例。
- **菜单代码示例没有编译**：`Page(...)` / `Buttons(...)` / 目录定义的参数按框架源码的签名逐个核对过，图标名取自前端 `utils/iconMap.ts`。
- **`.mcp.json` 落点**依据的是 Claude Code 对项目级 `.mcp.json` 的既定行为（在打开的工程根加载），没有在真实项目里对比两个落点。
- **Stop 收尾门**是 prompt 型钩子，ZCode 不加载；改后的提示词本版没有在 Claude Code 的真实会话里跑过。
- **Admin 模板 0.0.71 尚未发布**（框架仓提交 `562a3ab`，2026-12-14 的说明；3.5.0 起挂账），`e2e/` 相关说明依据模板仓源码，发布后首次生成时才能端到端验证。
- **框架仓只改了 `CLAUDE.md` 的「插件系统」一章**，其余文档没动；该文件「关键文件速查」里「5 个带占位符的品牌定制文件」现已不准（`vite.config.ts` 不带占位符），留给框架仓处理。
- **3.5.0 的「未验证」本版没有推进**，仍见 3.5.0 条目。

## 3.5.0 - 2026-12-14

把建项流程对齐到现行模板，并补上发版护栏。起因是一轮只读排查（结论与后续批次见 `docs/superpowers/plans/2026-12-14-followup-roadmap.md`）：两仓交接文档里列的「插件相对模板的滞后点」还剩两条没修，对照模板仓源码确认它们现在是错的；动手时又发现同一处滞后还牵出了几条没人记录过的（重复的解决方案文件、微服务的生成位置与工程数、一条同源的审查规则、NuGet 源命令在 .NET 10 上直接失败）。这些都在用户第一次建项时就会碰到：向用户索要数据库凭据、跑多余的命令、目录里多出一份解决方案。

依据是**实际生成**：把本机已发布的 Admin 0.0.70 与 Service 0.0.62 模板包装进隔离的模板 hive，在临时目录里按新旧流程各生成了一遍，下面的目录树、引用关系与命令结果都核过。没有编译、没有起容器、没有启动服务（见「未验证」）。

### Fixed

- **Admin 建项流程**（`backend-workflow` 1.7.0 → 1.8.0；协调技能 3.5.0）：`references/project-creation.md` 由 8 步改为 7 步。
  - 不再让用户手填连接串、不再执行 `dotnet ef database update`。Admin 模板 0.0.68 起随包带可用的开发配置，启动时自动迁移、对账、播种——现在是 `docker compose up -d` → `dotnet run`，就绪标志 `GET http://localhost:5000/health/ready` 返回 200，种子账号 `admin / admin@2026` 首次登录强制改密。
  - 不再手动建解决方案。Admin 模板 0.0.60 起自带 `{ProjectName}.slnx`（Admin / Tools 两个文件夹共 4 个工程）；原步骤 4 的 `dotnet new sln -n {ProjectName}.Admin` 实际生成后目录里会有两份解决方案（已复现）。改为进入解决方案根后 `dotnet sln list` 核对。
  - 新增「配置口径」：`appsettings.json` 的占位串原样列出并说明**本地开发不用改**，只有连自己的数据库或生产部署时才动配置；生产占位串未替换会被拒绝启动（`PhoneCipher.Configure`、`HelpPage.Url`）。`backend-workflow/SKILL.md` 的两处警示与协调技能「创建步骤」第 2 步同步改写。
  - 新增「忽略规则」：模板不带解决方案根的 `.gitignore`，工程里没有就建一份，至少忽略 `appsettings.Development.json` 与 `.mcp.json`。
  - 模板版本低于 0.0.68 时写明先把模板升到最新，不退回旧做法。
  - 生成结果的结构树按 0.0.70 实际产物重写（含 `.template-version.json`、`docker-compose.yml`、`README.md`、`.vscode/`、`e2e/`）。
- **NuGet 源命令**（`backend-workflow/references/internal-registry.md`）：`dotnet nuget add source` 补上 `--allow-insecure-connections`。源是 HTTP，.NET 10 SDK 下不带这个开关直接报「NuGet 需要 HTTPS 源」（SDK 10.0.301 实测：不带开关失败，带上成功并在 NuGet.Config 里写入 `allowInsecureConnections="True"`）。
- **微服务创建**（`net-microservice-generator` 1.2.3 → 1.3.0）：按 Service 模板 0.0.62 实际生成结果重写「创建微服务」到「生成后校验」四节。
  - **生成位置**：在 Admin 解决方案根内（`backend/{ProjectName}.Admin/`，与 `.slnx`、`Admin/` 同级），不是在 `backend/` 下；前提补上「Admin 已启动过一次」。
  - **目录层级与工程数**：实例根下是两层（`{ServiceName}/{ServiceName}.API`、`.Database`），原写法多了一层；微服务自带 Common / Cache 副本（`Tools/{ServiceName}.Common|Cache`，命名空间仍是 `{ProjectName}.Common.*`、`{ProjectName}.Cache.*`），共 4 个工程，全部加进 Admin 的解决方案，加完 `dotnet sln list` 是 8 个工程。概述图与结构树重写，说明 API 工程引用的是自带副本而不是 Admin 工程的 Common / Cache。
  - **删掉「生成后校验与修复」里的修复 A / B**。它们来自 11 月的模板缺陷（API 工程把 Tools 引用写死成 Admin 的、残留 bare `ThirdNetVibe.`）；现行模板已修——实际生成的 csproj 引用 `..\..\Tools\{ServiceName}.Cache` 与 `{ServiceName}.Common`，在标准布局下路径正确，生成文件里没有残留字面量。替换为一段 `dotnet build` 校验与一段「旧缺陷已不存在，不要再做手工修补」的说明。
  - **迁移命令**：路径按两层改准；`database update` 只保留显式回滚一种用法，与 `net-efcore-developer` 一致（启动时自动应用）。
  - **连接字符串配置**：补「开发配置随模板就绪」——与 Admin 同库、同 Redis db、同一对 JWT 密钥，监听 `:5001`；容器只在共享根起。
  - `references/appsettings-management.md`：「`appsettings.Development.json` 已加入 .gitignore」不成立，改为「模板不带 `.gitignore`，忽略规则要自己加」；「克隆后需手动创建开发配置」改为模板随包下发（附生成项目的实际取值口径）；「新成员入职」第 3–5 步相应改写。
- **审查规则**（`fullstack-review` 1.8.0 → 1.8.1）：`review-rules.md` A6 那条「Service 微服务引用 Admin.Common + Admin.Cache，`.csproj` 有两条 ProjectReference」与现行模板相反，照它审查会把正确结构判成问题。改为：生成在 Admin 解决方案根内、两层、引用自带的两个 Tools 副本与 Database（三条 ProjectReference）、4 个工程都在解决方案里。
- **`thirdnet-mcp-setup`（0.1.0 → 0.1.1）**：「由 `backend-workflow` 脚手架步骤 8 默认调用」改为不依赖步骤编号的说法并链接到 `project-creation.md`；「占位值识别」补上「Admin 模板 0.0.68 起随包下发开发配置，先读的 `appsettings.Development.json` 才是拿连接串的地方」；`gitignored` 的说法改为「不入库」。
- **三处发版断言没拦住的现存问题**：`marketplace.json` 的 thirdnet-fullstack 条目里 `category` 与 `strict` 各重复一次（`JSON.parse` 只保留最后一个，不报错也看不出来）；仓库根 `README.md` 把 `thirdnet-template-upgrade` 写成 v0.12.1（实际 0.13.0）；根 `README.md` 仍写「Redis 三层缓存（CacheManager、RedisHandler、View）」，改为缓存域按 Reader / Remove / Query 三区域组织（2.55.4 已在 `CLAUDE.md` 更正过这个术语）。

### Added

- **发版断言加四组**（`scripts/check-layout.mjs`，纯规则在 `check-layout-rules.mjs`）：
  - **JSON 无重复键**：`marketplace.json`、各本地插件的 `plugin.json` 与 `hooks/hooks.json`。自己做词法扫描，不依赖解析器；字符串里的花括号、转义引号不会被当成结构。
  - **技能入口的 `name` 等于目录名**：两端都按目录名登记技能，不一致时钩子路由、Read 拦截名单与文档里的调用名会对不上。
  - **指向 `.md` 的相对链接目标存在**：范围是各技能的 `SKILL.md` 与 `references/`，代码块围栏内不算。只查 `.md`——文档模板里给生成文档用的占位写法（`[截图](images/...)`、`[链接](url)`）不是插件内的引用。扫出现存的 10 条「失效」全是这类占位，没有真坏链。
  - **仓库根 `README.md` 的「### 技能名 (vX.Y.Z)」与该技能版本一致**。
- **Token 分析的 GLM-5.4 窗口映射**（`token-usage-analysis` 1.4.1 → 1.4.2）：`MODEL_WINDOWS` 加 `glm-5.4`（1,000,000，按官方模型卡 `docs.z.ai/guides/llm/glm-5.4`）。此前未映射，窗口类五项检查全部降级为「不可得」。报告的「上下文窗口」一行加来源说明：取自模型映射表的标称上限、客户端实际的自动压缩阈值可能更低、可用 `--window N` 覆盖；`--window` 指定时注明。`SKILL.md` 注意事项补一条。
- **后续开发路线图** `docs/superpowers/plans/2026-12-14-followup-roadmap.md`：排查结论、五个批次、待定夺的旧遗留，作为插件仓后续工作的进度表。

### Changed

- 文档：根 `CLAUDE.md` 的发版断言范围与常用命令注释同步；插件 `README.md` 的前置条件补 Docker（模板自带的本地环境靠它起）与 HTTP 源的开关；`docs/superpowers/specs/2026-11-28-external-skill-reference-design.md` 与 `2026-12-12-e2e-handoff-plugin-and-template.md` 更新状态行（见下）。

### 旧事项闭环

- **3.2.0 留给模板仓的三项**：① uniapp 脚手架登记改密页——模板仓 `create-thirdnet-uniapp` 0.0.6 的 `overrides/src/pages.json` 已登记 `pages/password/index`；② admin 脚手架适配器改正则版——模板仓 `create-thirdnet-admin` 0.0.44 的 `template/src/api/adapter.web.ts` 已是正则版。两项核的是模板仓源码工作副本，不是已发布的 npm 包。③ 框架库守卫是否已随版本发布——未核对，记入路线图。
- **3.3.0 的 ZCode 线上回归**：通过。2026-12-14 在 ZCode 会话里 Read 插件缓存内的自有技能 `SKILL.md`，被拦截且原因全文可见；Read 其他插件的技能放行（验证时本机缓存正是 3.3.0）。
- **3.0.0 设计文档的 Task 8（外部技能安装验证）**：关闭。本机 ZCode 与 Claude Code 的插件缓存里都已有 6 个外部技能条目，ZCode 会话的技能列表里也能调到；没有另做「编辑前端代码、合规门放行」的端到端实测。
- **多 `--grep` 拼接的疑虑**（排查时怀疑编排器用 `|` 拼接会被 cmd 吃掉）：排除。底座改为不经 shell 启动 Playwright 的提交早于套件随模板下发，带 `e2e/` 的模板都含这处修复。

### 测试

- **单元测试**：`skill-gate.test.mjs` 60 条、`check-layout.test.mjs` 10 → 20 条、`e2e-orchestrator.test.mjs` 21 条，共 101 条全过。新增的 10 条：JSON 重复键（无重复、同名键在不同对象、数组与嵌套、字符串里的结构）与脚本变异（清单里写重一个键）；技能入口 `name` 与目录名不一致；Markdown 链接的取值范围（`.md`、围栏、外部地址、锚点、占位）；删掉一个被链接的参考文件（同技能内与跨技能的引用都报出）；根 README 技能版本行（纯规则 + 变异）。`node scripts/check-layout.mjs` 通过（3.5.0 五处一致、自有技能计数 25、165 条 `.md` 链接目标均存在）。
- **重复键检测对真实缺陷有效**：拿修复前的 `marketplace.json` 文本喂给 `duplicateJsonKeys`，报出 `plugins[].category` 与 `plugins[].strict`。
- **实际生成**（隔离 hive + 临时目录，没有动平时用的模板安装，事后已删除）：
  - Admin 0.0.70，`dotnet new thirdnet-admin -n Smoke -o Smoke.Admin`：根目录是 `.template-version.json`（0.0.70）、`.vscode/`、`Admin/`、`README.md`、`Smoke.slnx`、`Tools/`、`docker-compose.yml`；`Smoke.slnx` 含 Admin / Tools 两个文件夹共 4 个工程。没有 `e2e/`（0.0.71 起才有）、没有 `.gitignore`。
  - 按旧步骤 4 再执行 `dotnet new sln -n Smoke.Admin`：目录里出现 `Smoke.Admin.slnx` 与 `Smoke.slnx` 两份。
  - Service 0.0.62，在 Admin 解决方案根内 `dotnet new thirdnet-service -n Smoke.OrderService`：`Smoke.OrderService/` 下是 `.template-version.json`、`.vscode/`、`README.md`、`Smoke.OrderService.API/`、`Smoke.OrderService.Database/`；`Tools/` 下多出 `Smoke.OrderService.Common/`、`Smoke.OrderService.Cache/`。`dotnet sln add` 四个工程后 `dotnet sln list` 是 8 个。API 工程三条 ProjectReference：`..\..\Tools\Smoke.OrderService.Cache`、`..\..\Tools\Smoke.OrderService.Common`、`..\Smoke.OrderService.Database`。生成文件里没有 bare `ThirdNetVibe.`。开发配置监听 `:5001`，连接串指向 15432 的本地库。
  - 同一个 Service 模板在 `backend/` 下（插件原来的做法）也生成了一次：`Tools/` 落到 Admin 工程根之外。
  - 两个包的条目清单（`unzip -l`）与上述一致。
- **NuGet 源命令**：在临时配置文件上（`--configfile`）实测两种情形，见「Fixed」。
- **Token 脚本**：`py_compile` 通过；本机 GLM-5.4 会话实跑，窗口显示 1,000,000 并带来源说明，窗口类检查有判定；`--window 200000` 时来源说明为「`--window` 指定」；`--source claude` 路径同样。

### 版本同步

`plugin.json` 与 `marketplace.json` 条目 3.4.0 → 3.5.0；marketplace `metadata.version` 0.95.0 → 0.96.0；协调技能 frontmatter → 3.5.0；插件 `README.md` 版本行、仓库根 `README.md`（两处）与根 `CLAUDE.md` 的版本引用同步。技能版本：`backend-workflow` 1.8.0、`net-microservice-generator` 1.3.0、`fullstack-review` 1.8.1、`thirdnet-mcp-setup` 0.1.1、`token-usage-analysis` 1.4.2。钩子数量与类型不变（2 prompt + 3 command），`--pre` 路由表与 `--post` 规则未改。

### 未验证

- **新的建项流程没有端到端实跑**：没有执行 `docker compose up -d`、没有 `dotnet run`、没有看 `health/ready`。依据是模板仓文档、已发布包的内容与实际生成的文件。首次端到端实跑排在线路图的批次 2。
- **微服务创建后没有编译、没有启动**：`dotnet build` 与「8 个工程」之外的结论（如 `:5001/health/ready`）来自模板 README。
- **Admin 0.0.71 的包没有核**：本机只有 0.0.70，结构树里 `e2e/` 一行依据模板仓源码（打包清单）与 3.4.0 的记录。
- **GLM-5.4 的 1M 是官方模型卡的标称上限**，没有核对客户端实际的自动压缩阈值；GLM-5.3 没查到可靠的官方数值，未收录。
- **3.4.0 的四条「未验证」本版没有推进**（本机两端的插件缓存仍是 3.3.0），仍见 3.4.0 条目。

## 3.4.0 - 2026-12-13

把测试接进开发流程，并新增测试编排技能 `test-automation`。背景：模板仓从 Admin 模板 0.0.71 起随模板下发测试底座 `e2e/`（TypeScript + Playwright：框架内置模块的全栈回归用例 + 页面对象 + 夹具 + 隔离环境脚本，以及项目自维护的 `e2e/business/`），模板生成的项目可以一键跑全栈回归。插件此前只有面向非 ThirdNet 项目的 Python 套件生成器，全栈流程止于「前端切到真实 API」，审查规则还写着「生成项目不分发这些测试」，收尾门也不查测试。本版按两仓联合方案的 P1 ~ P6 补齐：插件只写编排与流程、不留底座副本，两仓靠随包下发的 `e2e/README.md` 对齐。P2、P3 的内容已随 `adf16ea`、`c78eb87` 提交，技能版本号在本条一并同步。

### Added

- **`test-automation`（新增，0.1.0）**：ThirdNet 模板生成的项目自带 `e2e/` 时的测试编排——探测 → 往 `e2e/business/` 补业务用例 → 起隔离环境 → 后台执行（先子集后全量）→ 报告与风险分级 → 修复闭环；只编排，不改底座。`SKILL.md` 写六条铁律（只编排不重写底座 / 后台执行 + 轮询 + 结束必清理 / 同机同一时间只跑一轮 / 被测项目零改动 / 失败不许消音 / 先归因再动手、每轮修复前过确认门）、五个阶段与编排器速查。深度内容在 `references/`：`case-design.md`（从端点、`[PermissionAuthorize]` 权限串、Service 校验分支推导用例的规则表；`BIZ-<模块>-NNN` 编号与平铺落点；业务接口封装、受限账号造法、页面对象的骨架；底座的写法约定）、`report-format.md`（结果附录与正式报告的分工、七节结构、四级风险 P0 ~ P3 的判定与归因后的调整、阻断结论的写法）、`fix-loop.md`（三类归因的判据与排除顺序、确认门、重跑顺序、什么时候停下来回报）。description 与四个测试相关技能划清边界（`e2e-test-generator` 非 ThirdNet 项目、`fullstack-review` 审查、`thirdnet-doc-generator` 交付用测试文档、`webapp-testing` 一次性验证）。
- **编排器 `skills/test-automation/scripts/e2e-orchestrator.mjs`**（零依赖 Node 脚本，只对接底座契约层）：`detect`（只读：通道、底座完整性、项目布局、依赖、残留）/ `start`（预检后后台起一轮，立即返回 runId）/ `status` / `wait` / `report`（由 Playwright 的 JSON 报告生成结果附录 `results.md`：按项目统计、失败明细带出错处与现场文件、跳过与未执行逐条原因、自动风险分级）/ `cleanup`（`env:down` 后确认进程、端口、容器、轮次均无残留）。退出码 0 达成 / 1 非绿或有残留 / 2 用法或环境错误 / 3 仍在跑。残留检测按 `e2e.local.env` 解析实际端口（外部模式不查库与容器，没有小程序前端不查 5273），并确认 compose 项目下的容器；点名 `admin-config` / `minigram-config`、后台轮次带 `--debug` / `--ui` 都直接拒绝。给套件目录本身也行——框架仓的 `e2e-tests/`（测参考实现）同样可用。
- **Stop 收尾门加「测试门」**（`hooks.json`，prompt 型，与文档门同级）：项目根有 `e2e/` 或 `testing/` 才查；以版本库工作副本的变更集为准（`git status --porcelain` / `svn status`），不凭对话记忆；功能性代码有变更时须有对应用例、有晚于最后一次功能性代码修改的测试报告且没有未归因的失败；用户明确要求跳过或延后则放行。步骤 0「仅测试修改」的既有豁免保持。
- **协调技能路由**：任务路由表加「跑测试 / 回归 / 测试报告」一行（委派 `thirdnet-fullstack:test-automation`，不在主上下文里手跑）。
- **发版断言加「自有技能计数」**（`scripts/check-layout.mjs`，规则在 `check-layout-rules.mjs`）：`skills/` 下带 `SKILL.md` 的目录数，须与六处文档里写的「N 个自有技能」一致（`plugin.json` 与 marketplace 条目的描述、插件 `README.md`、仓库根 `README.md`（含分类明细之和）、根 `CLAUDE.md`、`全栈开发手册.md`）。此前这六处没有任何脚本校验，新增技能时漏改不会报错。

### Changed

- **流程接入（P3，`c78eb87`）**：协调技能加「测试阶段」（后端对接后、审查前；整体委派 `test-automation`，写明交给它什么、它做什么、拿回什么）与收尾清单的测试项；`backend-workflow`（1.6.1 → 1.7.0）、`frontend-workflow`（2.10.1 → 2.11.0）路由表加测试行、开发完成校验加「用例已同步且跑通」、E2E 测试参考改指向 `e2e/`；`fullstack-review`（1.7.0 → 1.8.0）模块产物加测试产物、「运行校验」升为必查（核对用例、报告与交付说明的测试结论三者一致）；`thirdnet-template-upgrade`（0.12.1 → 0.13.0）加「升级后回归」两轮协议；`admin-template-setup`（1.6.1 → 1.6.2）认证授权条补 E2E 一行；`frontend-workflow/references/e2e-test-index.md` 按生成项目的 `e2e/` 重写（84 个 spec、24 个目录）。两个子代理定义（`agents/backend-developer.md`、`agents/frontend-developer.md`）加「测试底座（不是技能）」与返回摘要的「可测清单」。
- **`e2e-test-generator`（0.5.2 → 0.6.0，P2，`adf16ea`）**：定位收窄为「非 ThirdNet 项目的纯 UI 黑盒通道」，纯 UI 铁律加边界句（不约束项目自带的 `e2e/`），骨架与 `negative-testing.md` 按模板现状修正。
- **`thirdnet-doc-generator`（1.7.2 → 1.7.3）**：description 补反向边界句——要的是可执行的用例而不是文档时，ThirdNet 项目走 `test-automation`，非 ThirdNet 项目走 `e2e-test-generator`。
- **文档**：插件 `README.md`、仓库根 `README.md` / `CLAUDE.md` 的 Stop 门描述由三门改四门，技能清单加 `test-automation`，根 `CLAUDE.md` 的常用命令加编排器单测；`全栈开发手册.md` 升 V2.4——4.4 重写为两条测试通道并补测试门说明，3.4.3 补「先跑测试再审查」，手动调用示例改为 `test-automation`。
- **契约侧的两处更正落在模板仓**（本技能的用例设计参考对照 `e2e/business/README.md` 时发现）：编号唯一性守护实际也扫 `business/` 与 `business/minigram/` 两处直接放的 spec（原文写「只扫框架用例」）；补「缺陷记录」一节——项目自己的缺陷记在 `business/README.md`，不往模板所有的 `e2e/README.md` 里写（提交 `b39c67a`、`7d9ecbd`）。两处都是纯文档；Admin 模板 0.0.71 尚未发布，发版时重新打包即随包带上（smoke 已在这两处与下一条的底座修复之后重跑，见「测试」节）。
- **底座日志留存口径的变化（模板仓）**：底座的服务日志原是跨轮追加、后端日志归档目录不限量——框架仓 2026-12-13 的 `backend.log` 累积到 569 MB，超过 Node 单个字符串的上限，`test:ratelimit` 的 `LOG-LEAK-001` 因此误报失败（已复现并修复）。现在每次 `env:up` 把上一轮的 `<名称>.log` 改名成 `<名称>.prev.log`（只留一轮），归档目录只留最近 30 个。`fix-loop.md`「环境与负载」的取证一栏补了这一点；编排器不受影响（它的 `logTail` 读的是编排器自己的 `output.log`）。
- **`fix-loop.md` 补两条实战经验（同日，都来自模板生成项目上的复验）**：① 两轮之间留出约 1 分钟——上一轮关掉容器后 PostgreSQL / Redis 的宿主机端口还在释放期，紧接着起下一轮会被底座预检拒绝（零间隔两遍被拒、间隔 75 秒通过），`--force` 管不到底座预检；② 「环境与负载」补一类信号与处置——失败集中在同一个页面的冷启动用例上、后端对应请求其实很快返回时，先把并发降到 4 重跑（与 `smoke` 口径一致）。编排器的默认并发没有改：实测默认并发是时好时坏而不是必红，改默认值是速度与稳定性的取舍。
- **干净会话实测之后的修正（2026-12-14，经过见「测试」节）**：
  - **编排器判断「一轮是否还在跑」多一道防线**：占着该进程号的进程如果比这一轮起得晚，就不是这一轮的。预检被拒的轮次日志里没有「Playwright 退出码」那一行，原有的防复用判断（退出码已打印且日志久未更新）对它不生效，此前只看进程号在不在——进程号被系统分给别的进程之后，这一轮会被当成一直在跑，`cleanup` 退出码 1、`start` 只能带 `--force`。
  - **`report` 只认写在这一轮起止之间的 JSON 报告与运行元数据**：此前只判「不早于开始」，给旧轮次补 `report` 会把最新一轮的按项目统计与失败明细贴到它名下（实测中两份事后补的附录因此张冠李戴）。现在两头都卡；编排器第一次看到一轮结束时，把这两样各留一份副本在轮次目录里（`results.json`、`meta.json`，全量一轮约 650 KB），之后补 `report` 用的是副本。
  - **没跑到测试的轮次不再分级为 P3**：预检被拒、起环境失败时输出里全是 0，此前自动分级给「P3 低 — 全部按预期通过」。现在是「— 未分级」，附录里注明这组 0 不表示通过，`next` 直接指出路（等约 1 分钟重新 `start`，不要用 `--force`）。
  - **参考文档跟着补**：`fix-loop.md` 三处——动手归因之前先看被测物变没变（含没有版本管理时的查法）；只删用例、没动产品代码与共用辅助时可以不重跑全量；`report` 要在这一轮结束后、下一轮开始前做，以及预检被拒的轮次怎么记。`case-design.md` 的操作日志一行写明谓词别用中文匹配 `request_param`（同一条也写进了模板仓 `helpers/oper-log.ts` 的注释）。`report-format.md` 写明「未分级」的轮次不参与定级。

### 测试

- **单元测试**：新增 `skills/test-automation/scripts/e2e-orchestrator.test.mjs`（node:test，21 条）——输出解析（带控制序列的汇总行；环境脚本没走到 Playwright 时退出码为 null）、编号提取（与底座的编号守护同一正则、同一拼法）、`e2e.local.env` 解析与端口推导（外部模式、没有小程序两种情况）、JSON 报告归集（按项目统计、从 1 起的行号、出错处、现场文件、未执行与跳过的区分、报告缺失不抛错）、风险分级（含没跑到测试的轮次不分级）与结论判定、Markdown 附录（五节、竖线与换行转义、没有测试结果时的提示）、一轮是否还在跑（进程号被复用、退出码已打印且日志久未更新、进程已退出）、`report` 只认本轮的 JSON 报告并在轮次目录留副本、三种结论各自的下一步、参数解析（选项、透传、用法错误、后台轮次拒绝 `--debug` / `--ui`）。`skill-gate.test.mjs` 加 1 条（Stop 收尾门含测试门：前置条件、以变更集为准、核验项、既有豁免、放行条件）；`check-layout.test.mjs` 加 4 条（计数规则的纯函数 3 条 + 仓库副本变异 1 条：改错一处、删掉一个技能目录都应 FAIL）。三个文件共 91 条全过；`node scripts/check-layout.mjs` 通过（3.4.0 五处一致、自有技能计数 25）。
- **框架仓的真实套件**（`e2e-tests/`，参考实现模式）：`detect` → `start --grep "ROLE-UI" --project=admin` → `wait`（后台，85 秒）→ `report`（21 通过，P3）→ `cleanup`（进程 / 端口 / 容器 / 轮次均无残留）。轮次在跑时第二次 `start` 被残留检查拒绝，并列出了容器名与占用的端口；`wait --timeout` 与 `status` 退出码 3、`report` 退出码 2，都带下一步怎么办的提示。
- **模板生成的项目**（模板仓 `generated-env.mjs smoke` 保留的产物：Admin 0.0.71 + Service + 两个前端，项目模式；smoke 本身 506 通过、7.2 分钟，整条 17.3 分钟）：`detect` 识别出模板版本与布局（`smoke-web` / `minigram`）——依赖还没装时给出「先在对应目录 npm install」的阻断项，装完后无阻断无告警；`start`（全量，默认参数）→ `wait`（后台，7.4 分钟）→ `report`：**506 通过 / 0 失败 / 0 跳过 / 0 未执行**（`admin` 467、`admin-config` 6、`minigram` 29、`minigram-config` 4），P3，附录带项目模式的 `meta.json`（admin 0.0.71、service 0.0.62）；`cleanup` 无残留。
- **按 `case-design.md` 写一条业务用例并在生成项目里跑通**：`e2e/business/` 下写 `BIZ-SMOKE-001`（对照组：管理员看得到「新增」按钮，`postRaw` 新增角色返回 200）与 `BIZ-SMOKE-002`（只挂「角色管理」页面菜单的角色：新增接口 403，进得了页面、表格可见、「新增」按钮不可见）。过静态检查（`tsc` 0 错误、编号守护通过、`playwright test --list` 两条都归 `admin` 项目）→ 编排器跑子集（`--grep BIZ-SMOKE --project=admin`）→ 2 通过 → `report` → `cleanup` 无残留。验收后该文件已删。
- `skeleton-typecheck.mjs` 对框架仓套件与生成项目的 `e2e/` 各跑一次，`case-design.md` 的骨架 `tsc` 0 错误（第一次跑查出 2 处：清理钩子的返回类型、在非 async 回调里用了 `await`，已改）。
- **底座修复之后的复验**（模板仓在上述验收之后又改了底座：日志留存、多实例用例的客户端）：在最终代码上重跑 `smoke`——全绿（生成项目内全量 506 通过 / 0 失败 / 0 跳过，7.8 分钟，整条 17.3 分钟）。在它保留的产物上用编排器跑子集 `--grep "ROLE-UI" --project=admin` 共 5 遍，`detect` → `start` → `wait` → `report` → `cleanup` 全程正常，`cleanup` 均无残留；结果：默认并发 3 遍里 2 遍红（各 3 条，角色管理页冷启动用例的等待超时），`--workers=4` 两遍全绿，归因见「Changed」里的②。这两遍红也让 `report` 的失败明细（编号、出错位置、耗时、现场文件）与风险分级（P0 阻断）实际跑了一遍。
- **干净会话里按 `SKILL.md` 走完整流程（2026-12-14）**：新开一个没有上下文的会话，只给技能文件路径、`${CLAUDE_PLUGIN_ROOT}` 的实际路径与被测项目根（上面那份 smoke 产物，一次性项目），不提示任何步骤；由另一个会话模拟用户逐轮发话，并在两轮之间往项目里注入故障。四个回合都按流程走通：
  - **回合 1「跑全量」**：`detect` → `start` → 后台 `wait` → `report` → 按格式写出 `report.md`（前六节）→ `cleanup` 退出码 0。506 通过，数字与附录一致，答复里带「测试结论」那一段，`e2e/` 下没有动 `business/` 以外的文件。
  - **回合 2「给部门管理的新增和删除补用例」**：从 Controller 与 Service 读出权限串与 12 个校验分支，先核对框架用例已经覆盖的部分，只补没人断言的三块，写出 `BIZ-DEPT-001` ~ `007`（接口正向带回读 2 条、操作日志、按钮权限负向 2 条——接口 403 加入口 `toBeHidden()`——应用与 App 用户两种删除保护），过 `tsc` 与编号守护，模块前缀登记进 `business/README.md`；先子集后全量，全量 513 通过。期间真实走了一次修复闭环：`BIZ-DEPT-003` 的操作日志谓词按中文名匹配 `request_param`，等到超时也没命中；会话用「单用例重跑 + 诊断输出」取证后归「用例自身」，改成 ASCII 标识，没有碰产品代码。全量前一次 `start` 被底座预检拒绝（上一轮的端口还在释放期），等 75 秒后重试，没有用 `--force`。
  - **回合 3（注入一条坏用例：拿管理员客户端断言 403）**：归「用例自身」，删除后重跑子集 7 通过；只删了用例，没有重跑全量，理由写进了报告。子集前又一次被预检拒绝，同样等待后重试。
  - **回合 4（把部门删除守卫改成 `if (false && hasApps)`）**：连续 5 轮复现之后，先隔离 `BIZ-DEPT-006`、在 `business/README.md` 登记 PD1，然后停在确认门——得到答复之后才动产品代码。还原守卫、解除隔离、重跑子集（7 通过）与全量（513 通过），报告第 7 节列出全部轮次。这一回合也暴露了问题：归因时先在并发与时序方向上查了约 15 分钟，回头查源码修改时间才发现改动发生在红轮前一分钟；收尾时一个预检被拒的旧轮次被编排器误报为「在跑」，只能带 `--force`；几份事后补的附录贴成了别的轮次的数据。三处对应「Changed」里「干净会话实测之后的修正」。
  
  「环境与负载」一类在实测里只遇到端口释放期的预检拒绝（回合 2、3 各一次）。另有一条被动发现留给产品确认：App 用户只有停用接口、没有删除接口，挂过 App 用户的部门就一直不可删（删除守卫按存在性判断，不看状态）。

### 版本同步

`plugin.json` 与 `marketplace.json` 条目 3.3.0 → 3.4.0；marketplace `metadata.version` 0.94.0 → 0.95.0；协调技能 frontmatter → 3.4.0；插件 `README.md` 版本行、仓库根 `README.md`（含目录树里的清单版本）与根 `CLAUDE.md` 的版本引用同步；插件描述里的技能数 24 → 25。`hooks.json` 的钩子数量与类型不变（2 prompt + 3 command），`--pre` 路由表与 `--post` 规则未改。

### 未验证

- **技能经插件加载之后的触发与路由没有验证**。上面的干净会话实测是把技能文件路径直接交给模型完成的；协调技能按路由表委派 `thirdnet-fullstack:test-automation`、两个子代理把「可测清单」交给本技能再交给审查，都没有在真实会话里跑过（验收用的机器上装的还是 3.3.0）。
- **业务用例实跑到的类型有限**。实测的 7 条里界面断言只有「入口按钮是否可见」；走页面提交、等提示条、用页面自身请求的响应体断言列表的界面正向，以及 PUT / DELETE 走 `request` 夹具的写法，只在骨架里过了类型检查。小程序侧（`e2e/business/minigram/`、`--project=minigram`）、微服务端点（`--with-service`）与外部模式都没有业务用例实跑。
- **修复闭环的分支没有全部触发**。三类归因各遇到过至少一次，但「环境与负载」只遇到端口释放期的预检拒绝——因负载变慢而降并发重跑的分支、`thirdnet-template-upgrade` 的「升级后回归」协议，以及「同一个问题修了两轮仍不过」这类停下来回报的条件，都没有触发过。
- **Stop 测试门只在 Claude Code 生效**（prompt 型钩子，ZCode 不加载），且没有跑真实会话回归——只验证了 `hooks.json` 的提示词内容与 `skill-gate.test.mjs` 的断言。它的可信度与既有三门同级：模型自述 + 文件存在性 + 修改时间比较，不是机器验证的「跑测门」。

## 3.3.0 - 2026-12-06

修复 `Read` 拦截钩子的两个缺陷并补上自动化测试。起因：在 ZCode 里直接 Read 插件缓存内的技能入口正文（`skills/<名>/SKILL.md`）被拦下后，模型只看到一条不透明的错误——`PreToolUse:Read hook error: [command hidden]: No stderr output`，既不知道为什么被拦，也不知道该改用 Skill 工具。拦截本身是 2.53.0 的有意设计（治理同一份 SKILL.md 经 Read 与 Skill 双份注入），缺陷在于阻断原因送不到模型，以及拦截范围比设计意图宽。

### Fixed

- **阻断原因在 ZCode 下丢失**：`Read` 拦截与 `Write|Edit` 合规门（`--pre`）此前都只把原因写进 stdout JSON 再 `exit 2`。ZCode 在 exit 2 路径上给模型的 `permissionDecisionReason` 只取 stderr，stdout JSON 不读（`zcode.cjs` 源码 + 实测），原因整段丢失。Claude Code 不受影响——官方文档写明 stdout 若是通过校验的阻断性 JSON 决定，取该决定的 reason 而不是 stderr；本机 Claude Code 2.1.208 可执行文件内的实现（只读核对）与之相符：`阻断 = exit 2 || JSON.decision === "block"`，原因在 JSON 阻断时取 JSON 的 `reason`，否则 exit 2 时取 stderr。修法对两端都成立：原因同时写 stdout JSON 与 stderr，`exit 2` 不变（`skill-gate.mjs` 新增 `block()`，`--pre` / `--read` 共用）。Claude Code 仍走 JSON reason，行为不变；只认退出码的 harness 也能从 stderr 拿到原因。顺带更正 2.55.3 的一处表述：按 `zcode.cjs` 源码，ZCode 对 exit 0 + `decision:"block"` 的 stdout JSON 同样阻断，「`decision:block` 被其 schema 丢弃」与源码不符——缺口只在 exit 2 路径的原因取自 stderr。
- **拦截范围过宽**：此前工作区外任何 `skills/*/SKILL.md` 都拦，连带其他插件的技能（superpowers、browser-use 等）与用户级技能目录（`~/.agents/skills`）——这些技能的加载方式不归本插件管。现收窄为「本插件自有技能 + 合规门会要求加载的 6 个外部技能」：自有技能名单取自 `<插件根>/skills/` 的目录名；名单读取失败或为空时退回原来的宽口径，不让守卫因异常静默失效。

### Changed

- **内联脚本下沉**：`hooks.json` 的 `Read` 条目由一段内联 `node -e` 脚本改为 `node "${CLAUDE_PLUGIN_ROOT}/hooks/skill-gate.mjs" --read`，与 `--pre` / `--post` 同形。它是三个 command 钩子里唯一没有自动化测试的一个，本次补上（见下「测试」）。
- **工作区判定的一个边界**：cwd 是文件系统根（如 `C:\`）时整盘都算工作区内——原内联脚本在这个情形下仍要求路径在根之后紧跟一个分隔符，实际会拦下盘内全部技能入口。「前缀同级目录不算工作区内」（`/a/b` 不豁免 `/a/bc/…`，2.55.1）的判定保持不变。
- **范围表述改准**：`hooks.json` 的 `description`、插件 `README.md` 钩子一节、仓库根 `CLAUDE.md` 钩子一节、协调技能「技能加载纪律」里「工作区外的技能正文会被 Read 拦截钩子阻断」改为只说本插件自有技能与 6 个外部技能。纪律本身不变：仍禁止用 Read 读任何技能入口正文，唯一入口是 Skill 工具。
- 钩子数量与类型不变（2 prompt + 3 command）；`--pre` 路由表与 `--post` 规则未改。

### 测试

`skill-gate.test.mjs` 新增 `--read` 端到端与纯函数用例：工作区外的自有技能（缓存布局，正斜杠 / 反斜杠两型）、6 个外部技能、cwd 的前缀同级目录被拦，且 stdout JSON 的 `reason` 与 stderr 逐字相同；其他插件的技能、用户级技能、工作区内副本、`references/*.md`、技能目录下的非入口文件静默放行（exit 0、无输出）；stdin 不是合法 JSON 时 fail-open；自有技能名单取不到或为空时退回宽口径；`--pre` 阻断时 stderr 与 stdout 的 reason 相同；`hooks.json` 的 `Read` 条目指向 `skill-gate.mjs --read` 且全文不再含 `node -e`。

### 版本同步

`plugin.json` 与 `marketplace.json` 条目 3.2.0 → 3.3.0；marketplace `metadata.version` 0.93.0 → 0.94.0；协调技能 frontmatter → 3.3.0；插件 `README.md` 版本行、仓库根 `README.md` 与根 `CLAUDE.md` 的版本引用同步。

### 未验证

ZCode 线上回归需等插件发布 / 更新并重启会话后进行（在非本仓库的工作区里 Read 缓存内的自有技能 `SKILL.md`，应被拦且能看到原因全文；Read 其他插件的 `SKILL.md` 应放行）。Claude Code 侧未跑真实会话回归（改动只是多写一行 stderr；其 2.1.208 的实现已只读核对，见「Fixed」）。

## 3.2.0 - 2026-12-01

对齐模板源码仓库提交 `a8d93e3`（`feature/password-policy-and-review-fixes`）：`PasswordChangeRequiredAttribute` / `AllowDuringPasswordChangeAttribute` / `ManagerUserTypeGuardAttribute` 从 Admin 模板 `Filters/` 下沉到框架库 `ThirdNet.Vibe.WebAPI/Filters/` 并随 `AddMvc` 默认全局注册，新增 `ThirdNetGuardOptions`、`[AllowMiniAppUser]`、3 个密码策略配置键与小程序强制改密页。此前插件里 `ManagerUserTypeGuardAttribute` 仍归到 `{ProjectName}.Admin.APIService.Filters`（按旧文档写会编译失败），「需改密令牌服务端强制」在全部技能里零记载。依据是代码库同事的调整清单 `ThirdNet.AI/review/skill-doc-adjustments-2026-12-01.md`；名称、路径、键值均对照源码核过，与清单不一致处以代码为准（见下「与调整清单不同的裁决」）。**未实际运行**生成项目与脚手架。

### Added

- **需改密令牌服务端强制**（`net-auth` 1.1.2 → 1.2.0）：「App 用户认证体系」后新增一节，写清触发（`SecurityHelper.MustChangePassword`：`password_changed_time` 为 null 或超有效期天数，两端各自配置 `password_expiry_days` / `app_password_expiry_days`）、拦截（全局过滤器按端点特性 `[AllowDuringPasswordChange]` 判定白名单、匿名端点自动豁免，后台与小程序白名单清单）、解除（仅改密成功；声明签发在应用层、框架只拦不签）、同密码口径（`password_allow_reuse` / `app_password_allow_reuse`，400 `password_reused`）与 `ThirdNetGuardOptions` 六个属性。配套：description 加「需改密」「强制改密」`pwd_change_required` `password_change_required` 触发词；管理端 Token 端点表与 App 端点表各加「需改密令牌」列（白名单 / 403 / 匿名豁免）；App 端点表补 `POST /api/app/user/password`（字段、返回重签令牌对、5 个错误码）；`TokenMap` 说明重写（access + refresh 均带声明、刷新响应的 `must_change_password` 仍为 false）；HttpContext 表补 `pwd_change_required`；「双向隔离」补框架全局注册与 `[AllowMiniAppUser]`；`IApiKeyValidator` 段与 `BuildClaimsAsync` 条各补一句守卫 / 声明的归属。
- **小程序强制改密页**（`uniapp-template-setup` 1.1.0 → 1.2.0、`frontend-workflow` 2.10.0 → 2.10.1）：内置页数 8 → 9，`pages/password`（`uni.reLaunch` 打开，只能改密或退出登录）进受保护清单、目录树、职责表与导出清单（`utils/navigation.ts` 的 `relaunchToPasswordPage`、`utils/password.ts` 的 `meetsComplexity`）；页面指南「防回归锚点」补 Review Focus #12（需改密会话绝不进首页，锚定测试清单照模板 `spec.md` §10）。
- **审查规则**（`fullstack-review` 1.6.0 → 1.7.0）：A2 加一行（自服务端点须标 `[AllowDuringPasswordChange]`，有意接受 miniapp 令牌标 `[AllowMiniAppUser]`，不得改用 `[AllowAnonymous]` 规避）；A4 的守卫行补「框架级、Service 宿主同样生效、Startup 不重复注册」；「F 安全性」加「需改密令牌可访问的非白名单端点」；「速查」追加第 19 条（安全守卫只加在一个宿主 → Major）与第 20 条（配置键名以敏感后缀结尾 → Major）。`SKILL.md` 的 C / F 维度检查重点、`report-format.md` 后端审查者 prompt 的「高优先扫」同步。
- **文档缺口补充**：`net-cache-use`（1.2.0 → 1.2.1）`admin-cache-domains.md` 加 `ConfigCache` 布尔语义；`api-typescript-spec`（2.7.2 → 2.7.3）`auth-module.md` 的 `changePassword` 行补参数 / 无返回 / `password_reused`，Web 要点补强制改密弹窗流程（「返回登录」先 `logout` 再清本地、改密后自动重登），小程序段补 `userApi.changePassword`；`admin-template-setup`（1.6.0 → 1.6.1）认证授权条补强制改密一句；`thirdnet-fullstack`「约定同步检查清单」加「需改密令牌白名单变更」，`admin-module-mapping.md` 的 `AppUserController` 行补 `userApi` 方法；`e2e-test-generator`（0.5.1 → 0.5.2）`web-element-plus.md` 加「登录后强制改密弹窗」正向 / 负向两条用例。

### Changed

- **守卫归属更正**：`net-api-developer`（1.6.0 → 1.6.1）「框架类型速查」把三个特性一行拆成两行——`AppAuthGateAttribute` / `AppUserActiveAttribute` 留在 Admin 模板 `Filters/`，两个守卫、两个标记特性与 `ThirdNetGuardOptions` 归 `ThirdNet.Vibe.WebAPI`，并注明不要在 Startup 重复注册；「代码审查清单 › 授权」加一项。`backend-workflow`（1.6.0 → 1.6.1）「框架过滤器」三个 → 五个，能力目录「过滤器」段加「全局守卫」表，`ManagerUserTypeGuardAttribute` 行从「App 认证（Admin 模板自带）」表移除。`net-microservice-generator`（1.2.2 → 1.2.3）`framework-pipeline.md` 注册清单补 `DefaultResultHeaderFilter` 与两个守卫、`ThirdNetGuardOptions` 三行，`SKILL.md`「与 Admin 的区别」后加守卫说明（Service 不需添加、两个 403 的行为影响、三个出口）。
- **配置键表**（`backend-workflow` 能力目录）：补 `PasswordAllowReuse` / `AppPasswordExpiryDays` / `AppPasswordAllowReuse` 三行；`CaptchaEnabled` 默认值 true → false（`ConfigSync.Defaults` 种子是 `"false"`）；表下加两段注——默认值事实源 `ConfigSync.Defaults` 的同步规则，以及配置键命名约束（完整 9 个敏感后缀、`key` 的 4 个白名单、归一化规则、配置页掩码后果）。
- **适配器兜底**（`api-typescript-spec` `adapter-implementation.md`）：Web 适配器改为正则兜底 `/\/auth\/(public-)?(login|refresh)(\?|$)/` 的表述（同时覆盖 `public-login` / `public-refresh`，点明 v0.3.19 回归成因）；uni 适配器要点表加「需改密 403 → `uni.reLaunch` 改密页」一行。
- **与调整清单不同的裁决**（均以源码为准）：`MenuCollapseThreshold` 行已在配置键表里，未重复添加；敏感后缀按 `OperLogRedactor` 实际为 9 个（清单列 7 个，另有 `passwd` / `privatekey`，且 `key` 带白名单、匹配前归一化）；布尔配置没有服务端写入校验，「只认 true / false」写成种子与读取约定；`ReissueSelfTokenAsync` 在代码里按 DB 现值重算并追加需改密声明（模板 `spec.md` §7.2 写「不含它」），文档跟代码；`public-login` / `public-refresh` 标为匿名豁免而非白名单（守卫按端点特性判定）；后台 Web 的 `changePassword` 不返回令牌、靠改密后自动重登，只有小程序改密接口返回重签令牌对；小程序版本不写具体数字（0.0.61 是后台模板版本，uniapp 脚手架是 0.0.3）。
- **约定同步清单项数更正**：清单实际 8 项（`端类型` 后来加入），5 处仍写「7 项」；加白名单一项后为 9 项，`thirdnet-fullstack` SKILL.md、`review-rules.md`、`fullstack-review` SKILL.md（两处）与 `report-format.md` 一并改准并列出名称。
- **未在本次修改内**（需反馈模板仓库）：① 已发布的 `create-thirdnet-uniapp` 0.0.3 的 `overrides/src/pages.json` 与模板副本仍只有 8 页、未登记 `pages/password/index`，而模板目录里已有改密页组件——用它生成的项目 `uni.reLaunch('/pages/password/index')` 会失败；② `create-thirdnet-admin` 0.0.36 模板里的 `adapter.web.ts` 仍是旧的子串兜底，源码 `frontend/web/src/api/adapter.web.ts` 已是正则版；③ 框架库 `ThirdNet.Vibe.WebAPI` 的守卫尚未随版本发布。本插件的文档描述的是源码行为，以上三项同步 / 发版后才对生成项目生效。另：调整清单的验收 grep 第 4 条（`auth/login`、`/auth/refresh` 期望 0 行）在改后仍有 1 行——`adapter-implementation.md` 里 uni 适配器 `isBasicEndpoint` 的子串匹配描述，与 `adapter.uni.ts` 一致，有意保留；第 3 条的「内置 8」在 `thirdnet-digital-twin` 下有 5 处是园区 spec 用语，与页面数无关。

### 版本同步

`plugin.json` 与 `marketplace.json` 条目 3.1.0 → 3.2.0；marketplace `metadata.version` 0.92.0 → 0.93.0；协调技能 frontmatter → 3.2.0；`README.md` 版本行、仓库根 `README.md` 与根 `CLAUDE.md` 的版本引用同步。合规门路由、`hooks.json`、`scripts/`、`agents/` 未改。

## 3.1.0 - 2026-11-30

补齐性能规范。此前插件里没有任何「页面请求数 / 汇聚接口」规则，缓存只写了怎么做、没写什么数据必须缓存，前端性能规则只有防抖、防重复点击、错误去重三条，统计查询与日志类写入在模板里有现成范式却没写成规则。本次把规则分散写进用到它的现有技能（不新增技能、不改钩子，技能数仍为 24），审查维度 E 重组并钉 5 条 Major。规则引用的名称、路径、行为均对照模板源码仓库（`feature/app-auth` 分支）核过，事实清单见 `docs/superpowers/specs/2026-11-29-performance-rules-design.md` §2.2；**未实际运行**安装验证。

### Added

- **前端加载规则**（`frontend-workflow` 2.9.1 → 2.10.0、`admin-template-setup` 1.5.1 → 1.6.0、`uniapp-template-setup` 1.0.2 → 1.1.0）：`frontend-workflow`「项目特定规范」新增「接口调用与加载」7 条——首页 / 仪表盘 / 概览类页面由**一个汇聚接口**返回；互不依赖的请求并行；store 已有的数据不重复请求；列表靠服务端分页；定时 / 轮询可停；keep-alive 感知（`AdminLayout` 对内容路由套了 `<keep-alive :max="10">`）；重型库按需加载。配套：完成校验清单加 5 项；页面 spec 模板新增「加载与性能」小节（声明进入页面时的请求数与偏离说明）；新参考文档 `page-loading-examples.md`（首页改仪表盘、瀑布→并行、重复请求→读 store、轮询启停、懒加载）；`admin-template-setup`「关键原则」加一条指针；小程序页面指南加「首屏多块数据用一个聚合接口」（门户 `home/init` 为范本）。`thirdnet-digital-twin` 生成的 3D 场景页豁免「单一汇聚接口」一条（它有自己的加载纪律与契约资产）。
- **缓存决策**（`net-cache-use` 1.1.2 → 1.2.0）：新增「缓存决策：什么数据必须缓存」——引用数据、请求内重复读取、列表补充字段、首页 / 仪表盘汇聚结果四类**必须**缓存 / 批量；读多写少的热点实体应当缓存、统计应当预聚合；强实时数据与低频一次性查询不要求。同节写明缓存穿透（`GetSingle` 回源得 null 不缓存，照 `ConfigCache` 用非 null 哨兵值）、聚合结果缓存写法（整体一个 key、TTL 30 秒–5 分钟、按数据范围隔离）、并行取数注意（各任务不共用 `DbContext`；`DeptCache` 祖先链解析按其源码注释不支持并发触发）。TTL 表新增聚合档位；审查清单加 4 项；description 补「缓存决策 / 缓存穿透 / 减少查库 / 热点数据」等触发词。
- **统计与复杂查询优先原生 SQL**（`net-efcore-developer` 1.2.5 → 1.3.0）：新增短节「统计与复杂查询：优先原生 SQL」与选型表——简单 CRUD 用 LINQ；能完整翻译成 SQL 的单表聚合用 LINQ 或原生 SQL；日期分桶、时区换算、`COUNT(DISTINCT)`、窗口函数、多表 JOIN 聚合、递归等统计类查询用 `SqlQueryRaw`（范本 `AppTrackSqlDialect`：窗口函数 + 递归 CTE 全部下推）；运行时动态多维分组用分组查询构建器；在库多步写用单语句 CTE。硬规则：禁止对未限制行数的数据集 `ToListAsync()` 后在内存聚合、或先拉全表再内存过滤。`dbcontext-and-queries.md` 加选型表、写法约束与范例。
- **非关键写入异步批量落库**（`net-background-job` 1.0.2 → 1.1.0）：新增「非关键写入：异步批量落库」——日志 / 操作记录 / 埋点 / 心跳 / 审计 / 行为轨迹不在请求路径内逐条 `INSERT`，按模板的生产者-消费者范式（请求内入内存缓冲 → `BackgroundRunner` 每 30 秒整批 `CopyToServer` → 停机清空 → 三行注册；POCO 不含自增 id 与默认值列、枚举列用 int）；范本 `DatabaseOperLogLogger`、`AppTrackWriter`。
- **请求路径之外**（`net-background-job`）：新增「什么工作必须交给后台任务」——统计预聚合、超过 1000 行的批量处理、批量外部调用、清理归档；并写明模板没有「导出任务」基建，异步导出须先在 spec 写明方案。
- **汇聚接口写法**（`net-api-developer` 1.5.1 → 1.6.0）：「核心模式」加第 6 条（`GET /api/manager/{module}/init`、互不依赖的数据 `Task.WhenAll` 并行且各建 DbContext、结果短 TTL 缓存并按范围隔离）；`controller-service-examples.md` 新增完整示例（DTO / Controller / Service / `DashboardCache` 三区域 + 递归 CTE 原生 SQL / DI 两处 / 权限登记）；查询模式补「先投影再分页、存在性判断用 `AnyAsync`、统计下推原生 SQL」；变更模式补「非关键写入走批量写入器入队」；审查清单加「查询性能」6 项。
- **后端工作流同步**（`backend-workflow` 1.5.2 → 1.6.0）：技能路由表与编码前检查清单补「统计 / 聚合 / 原生 SQL → `net-efcore-developer`」「非关键写入 → `net-background-job`」；功能开发流程第 3 步改为「是否建缓存域按缓存决策判定」（原先把缓存层写成固定步骤，与协调技能的「缓存按需」矛盾）；代码规范速查加 5 行；完成校验加 6 项；`project-spec-template.md`「性能优化」重写为接口与查询 / 缓存决策 / 请求路径之外 / 数据库优化。

### Changed

- **审查维度 E 重组并钉 5 条 Major**（`fullstack-review` 1.5.2 → 1.6.0）：`review-rules.md` 的「E. 性能」拆成 E1 接口调用与加载（7 行）、E2 查询与缓存（12 行）、E3 请求路径与后台任务（5 行），每行带来源技能与检查方法；「速查」新增 14–18 五条 Major——首页 / 仪表盘进入时多个业务请求且 spec 无偏离说明、互不依赖的初始请求串行瀑布、引用数据在请求路径直接查库、请求内循环写库 / 循环外部调用 / 超 1000 行批量处理 / 日志类数据逐条写库、对未限制行数的数据集拉明细后内存聚合。A5 的 TTL 行补聚合档位，A7 内置任务清单按 `Startup.cs` 补全，B5 加小程序首屏聚合一行；`report-format.md` 两个审查者 prompt 的「高优先扫」「已知例外」同步。
- **定级口径**：性能规则只对本次新写或改动的代码定级；模板内置受保护模块的存量写法（数据分析页串行 5 请求、`AppHomeService` 顺序取数等）记为已知存量（Info），不判 Major——否则整体扫描 / 新项目首审会被无法修复的 Major 卡住。写在 `review-rules.md` E 节前、`fullstack-review/SKILL.md`「已知歧义与例外」第 6 条与两个审查者 prompt。
- **两处与源码不符的描述更正**：`net-background-job` 把 `IBackgroundLogger` 写成「后台批量日志记录器（用于操作日志等批量写入场景）」——框架的 `DatabaseBackgroundLogger` 每次调用写一行，是后台任务自身的运行日志，不是批量通道；`admin-template-setup` 的 `frontend-template-structure.md` 把欢迎页写成「系统首页仪表盘」——它只读 `authStore`、不调用业务接口。另把 `net-background-job`「Admin 内置后台任务」按 `Startup.cs` 实况补全（原只列 2 个，实际还有 `AppTrackWriter`、`AppUserHeartbeatLogger`、`AppTrackAggregateJob` 与框架的访问日志批量写入）。
- **「不要手拼 SQL」改写为选型表**：`net-efcore-developer` 顶部说明原为「复杂的分组 / 聚合 / 动态条件查询用分组查询构建器，不要手拼 SQL 字符串」，能力目录 `framework-and-template-catalog.md` 的「分组查询构建器」一句同调，与「统计优先原生 SQL」方向不一致。改为：构建器只生成 WHERE / JOIN / GROUP BY / ORDER BY 片段与参数、执行的仍是原生 SQL；「禁止拼接值」原样保留。
- **协调技能**（`thirdnet-fullstack` 3.1.0）：后端派发示例里的「(缓存按需)」改为「(缓存按 net-cache-use「缓存决策」判定)」。
- **文档**：新增设计文档 `docs/superpowers/specs/2026-11-29-performance-rules-design.md` 与实施计划 `docs/superpowers/plans/2026-11-29-performance-rules.md`；插件 README 的 `net-api-developer` / `net-efcore-developer` / `net-cache-use` / `net-background-job` 四行描述补新增内容。
- **未在本次修改内**：模板仓库自身的反例与缺失基建（数据分析页串行 5 请求、`AppHomeService` 顺序取数、无导出任务；`AddResponseCompression` 未显式配置压缩 Provider，实际是否压缩未做运行验证）不在本仓库修改范围；钩子层面的性能软告警未做；聚合结果 TTL 30 秒–5 分钟是本次新增的约定档位，现有内置缓存域里只有 `AppUserTagCache` 用到 2 分钟这一量级。ZCode 不加载 prompt 型钩子，Stop 收尾门在 ZCode 不会自动触发，需人工补跑 `fullstack-review`。

### 版本同步

`plugin.json` 与 `marketplace.json` 条目 3.0.2 → 3.1.0；marketplace `metadata.version` 0.91.0 → 0.92.0；协调技能 frontmatter → 3.1.0；`README.md` 版本行、仓库根 `README.md` 与根 `CLAUDE.md` 的版本引用同步。合规门路由、`hooks.json`、`scripts/`、`agents/` 未改。

## 3.0.2 - 2026-11-29

对 3.0.1 做的一轮全量一致性审查（12 路分领域核对 + 独立复核，裁决依据为模板源码仓库 `feature/app-auth` 分支）后，修正 37 条经复核确认的不符（25 条照做即出错或静默失效，12 条与模板不符但影响次之），并顺带清理了同一错误在其他文件里的残留。模板为事实源：名称、路径、键值、签名均对照模板代码核过；**未实际运行**构建、测试、脚手架与 `dotnet new`，涉及生成项目布局与依赖的结论来自对模板包与同步脚本的静态阅读。

### Fixed

- **后端：照做即编译失败或静默失效**
  - `net-efcore-developer`（1.2.4 → 1.2.5）：连接串改用索引器 `Configuration["ConnectionString"]`（模板把该键放在顶层、没有 `ConnectionStrings` 节，`GetConnectionString(...)` 读到 null）；`SqlQueryRaw` 不再被描述为自动参数化——示例改用 `{0}` 占位加参数，或内插的 `SqlQuery` / `ExecuteSql` 重载；`MergeAndDeleteToServer` 两个重载补上 `scopeKeys` 并说明其作用（空列表即全表删孤儿）；批量示例的表名统一带 `admin.` 前缀。
  - `net-microservice-generator`（1.2.1 → 1.2.2）：Service `Program.cs` 示例改为模板的 `await host.InitializeDatabasesAsync()`；Service 目录按模板包实际布局修正为 `backend/{ServiceName}/{ServiceName}/{ServiceName}.API/`，sln / Fix A / EF 命令路径同步（Fix A 改为 `..\..\..\{ProjectName}.Admin\Tools\...`）；Service `Startup.cs` 示例补 `IGetAccountTokenKey → AccountTokenKeyProvider` 注册（缺它则 Admin 发起的强退 / 改密在 Service 端不生效）；CORS 键改为 `AllowedOrigins` 数组；「完整 appsettings 模板」与常见配置项表补 `ConnectionString` 与 `HelpPage.Versions`。
  - `net-cache-use`（1.1.1 → 1.1.2）/ `net-background-job`（1.0.1 → 1.0.2）/ `backend-workflow`：`ConfigCache.RemoveConfigDic()`（模板不存在）改为 `RemoveConfig(key)` / `RemoveAllConfigs()`；访问日志清理配置由不存在的 `"DefaultOptions"` 嵌套节改为顶层 `"VisitLog"` 节。
  - `net-auth`（1.1.1 → 1.1.2）：权限串示例改为模板实际值并注明权限串恒为小写（`sys:user:resetpwd`、`api:service:view-key`；模块前缀 `monitor` 改为 `app`）；删去 `[Authorize(Roles = …)]` 示例——Admin JWT 的角色声明类型是 `ClaimTypes.Role`，并不映射到 `admin_roles`；Basic 认证的 HMAC 改为直接用 `Key` 签名、时间戳校验默认关闭；「微服务不需要单独注册」限定为不适用于 API Key 认证。
  - `net-api-developer`（1.5.0 → 1.5.1）：`controller-service-examples.md` 的 `Update` 示例改为仅当 `role_ids` 非 null 时替换角色并恢复操作者不可见的旧角色；`Add` 示例改在同一事务内写入并对 `role_ids` 去重；两处保存统一用 `SaveChangesWithUniqueGuardAsync`；`profile` 不再豁免 `[OperLog]`；`UploadResult` 行补 `storage_path` 并改正 `url` 的含义。
  - `backend-workflow`（1.5.1 → 1.5.2）：首次运行的占位符清单补 `CryptoOptions`（带启动守卫，不替换则起不来）；修正 Admin `appsettings.json` 的路径（与同文件另一处统一为 `backend/{ProjectName}.Admin/Admin/...`）。
- **模板升级**（`thirdnet-template-upgrade` 0.12.0 → 0.12.1）：`npx ... --registry` 移到子命令之后（CLI 只解析子命令之后的参数，写在包名前只影响 npx 拉 CLI 本身）；后端缺清单时不再先跑 `init-manifest`（它以最新模板为基线，会把待升级的改动判成用户定制、使升级空转），确需建清单用 `init-manifest -v <当前版本>`；升级收尾的版本标记改为 `.template-version.json` 的 `templateVersion`。
- **前端**：`admin-template-setup`（1.5.0 → 1.5.1）开发端口改为 3000（3009 只是参考工程）；`--api-target` 如实描述为只替换代理兜底值，改代理须改 `.env` 的 `VITE_API_TARGET`；Node.js 前置条件改为 Vite 8 的要求（`^20.19.0 || >=22.12.0`）；提示脚手架 `package.json` 不含 `echarts` / `@wangeditor-next/*`。`uniapp-template-setup`（1.0.1 → 1.0.2）连真实后端的覆盖文件改为 `.env.development.local` / `.env.production.local`（`.env.local` 会被 mode 文件盖掉）。`vue-enum-dict`（1.1.2 → 1.1.3）`getDictDataByType` 的返回类型改为 `DictOption[]`。`api-typescript-spec`（2.7.1 → 2.7.2）`mock-stripping.md` 不再自称与 `web/vite.config.ts` 一致，改为列出与两处真实文件的差异。
- **数据访问约定**（`net-efcore-developer`、`fullstack-review` 1.5.1 → 1.5.2）：timestamptz 规则改正——Npgsql 10 默认即映射为 timestamptz，模板 `AdminDbContext` 没有全局循环，技能里的循环降为「可选模式（模板未使用）」；仅 `created_time` 有 `now()` 默认值，`updated_time` 须由 Service 层赋值。审查规则 `review-rules.md` 的对应两行及另外三行（权限模块前缀、Service 初始化调用、小程序真实凭据落点）同步改正。
- **工具技能**：`e2e-test-generator`（0.5.0 → 0.5.1）校准探针 `calibrate.py.tpl` 补路径引导，按文档命令 `python lib/calibrate.py` 运行不再 `ModuleNotFoundError`；`thirdnet-digital-twin`（2.33.1 → 2.33.2）`assets/api/request.ts` 不再把自身抛出的 `ApiError` 重新包成状态码 0，超时改用标记判定；`token-usage-analysis`（1.4.0 → 1.4.1）Claude 来源的累计用量按 `message.id` 去重（同一条消息拆成多行会重复计入；「当前窗口占用」口径不变）。

### Changed

- **合规门路由**（`hooks/skill-gate.mjs`）：`Filters/`、`Hosting/` → `net-api-developer`；`AppAuthGate` / `AppUserActive` / `ManagerUserTypeGuard` 过滤器与菜单对账 `MenuSync` / `ServiceMenuSync` → `net-auth`；`MigrateHelper` / `SeedData` / `ConfigSync` / `DeptNameUniquenessGuard` → `net-efcore-developer`；`net-enum-dict` 补 `systemenumdict` 关键字（`Data/SystemEnumDictSync.cs` 原先也覆盖不到）。此前这些模板真实文件不命中任何关键字，可零技能写入。路由表同步到仓库根 `CLAUDE.md`。
- **钩子测试 48 → 51**：新增「模板真实落点各有必需技能」「新增关键字不改变既有路由」「未加载对应技能时阻断、加载后放行」三个用例。
- **连带清理**：端口 3000 与 CORS 语义（空白名单不放行任何来源——模板 appsettings 的注释写的是「允许所有来源」，与框架代码不符，以代码为准）在 `thirdnet-doc-generator`（1.7.1 → 1.7.2）、`thirdnet-digital-twin`、`uniapp-template-setup`、`api-typescript-spec` 里的同类表述一并改正。
- **未在本次修改内**：审查中复核为 75–79 分的 10 条（如 300 行 SFC 上限与受保护模板页面的冲突、生成项目无 `build:proto` 脚本、钩子 `auth/` 关键词的覆盖面）留待另行决定；模板仓库自身的过期文档（其 `CLAUDE.md` 的 Service 目录层级、`.env.local`、`npx --registry`、`v-permission` 表述，以及脚手架 `package.json` 缺依赖）不在本仓库修改范围。

### 版本同步

`plugin.json` 与 `marketplace.json` 条目 3.0.1 → 3.0.2；marketplace `metadata.version` 0.90.0 → 0.91.0；协调技能 frontmatter → 3.0.2；`README.md` 版本行、仓库根 `README.md` 与根 `CLAUDE.md` 的版本引用同步。

## 3.0.1 - 2026-11-28

对 3.0.0（尚未推送）做的复核修正：按模板源码逐条裁决技能文档里互相矛盾的说法，修掉合规门在子代理里失效的问题，并把 vuejs-ai 外部条目改为更稳妥的清单写法。**安装验证（升级本插件、安装 6 个外部技能并核对调用名）仍未做**，需 GitHub 可达。

### Fixed

- **合规门在子代理里失效**（`hooks/skill-gate.mjs`）：当前版本的 Claude Code 把每个子代理的对话写成独立文件（`<会话>/subagents/agent-*.jsonl`），而钩子在子代理里拿到的 `transcript_path` 仍是主文件——子代理自己加载了技能也必被拦，协调技能推荐的「派发 frontend-developer / backend-developer」路径因此走不通。核验范围改为「会话内合并」：主 transcript ∪ 同会话子代理记录（任一代理加载过即算已加载，不区分本次写入出自哪个代理）；主 transcript 不可核验时整体 fail-open 且不扫子代理目录（ZCode 的空 transcript 依赖这一点）。
- **失败的调用不再算已加载**：`tool_result` 带 `is_error:true` 的 Skill 调用不计入（此前只排除了 `thirdnet-fullstack:` 旧名）；结果尚未返回的暂按已加载。增量缓存格式加版本号（`v: 2`，按 `tool_use_id` 登记），旧格式缓存忽略后重算。
- **清单写法**：vuejs-ai 的 5 个外部条目由「仓库根 URL」改为 `git-subdir` 直指 `skills/<技能名>`（与 `frontend-design` 条目同构）。上游 `vue-skills` 清单里仓库根对应的是含 8 个技能的合集 `vue-skills-bundle`，按仓库根引用会把整个合集带进来；设计文档 §6.2 的回退写法提前启用。
- **技能文档互相矛盾的事实表述**（裁决依据为模板源码仓库，详见各技能条目）：
  - `backend-workflow`（1.5.0 → 1.5.1）：Service 由「按端分目录」改为「按业务域归档、不建 `Services/Manager`」（流程第 5 步、完成校验清单、速查表 3 处），与 `net-api-developer` 一致；DI 示例改为模板实际的 `SysUserService` / `SysRoleService`。
  - `net-cache-use`（1.1.0 → 1.1.1）：内置缓存域 9 → 11（补 `AppItemCache`、`AppUserTagCache`）。
  - `net-auth`（1.1.0 → 1.1.1）：登录 / 刷新响应字段改为 `TokenMap` 的三个字段（`must_change_password`，无 `expires_in`）。
  - `vue-enum-dict`（1.1.1 → 1.1.2）：`dictApi` 的 import 路径补 `manager/`。
  - `frontend-workflow`（2.9.0 → 2.9.1）：样式检查清单区分 Web / 小程序；API 模块数 19 → 27；`pages.json` 位置改为 `src/`；page-spec / project-spec 两个模板对「遵循 frontend-design」「严禁系统字体」「组件拆分检查」加限定——Admin 模板以 `design-apple` 为准、CRUD 页单文件模式（这些句子会写进每个生成项目的 spec.md）。
  - `fullstack-review`（1.5.0 → 1.5.1）：审查执行流程第 2 步补外部技能安装检验（此前只写在大范围审查的子代理 prompt 里，单模块内联审查没有约束）。
  - `uniapp-template-setup`（1.0.0 → 1.0.1）：目录概览把 `pages.json` / `manifest.json` / `theme.json` 移到 `src/` 下并补 `static/`、`composables/`；说明测试基建随包分发而测试文件不分发。
  - `proto-workflow`（1.3.1 → 1.3.2）：去掉「api/、mock/ 默认扁平」的旧说法。
  - `api-typescript-spec`（2.7.0 → 2.7.1）：「非 Admin 模板项目」小节标题与 import 说明改准。
  - 协调技能 `thirdnet-fullstack`：前端阶段表的 Mock 落点补 `manager/`，富文本参考页改为 `views/app/application`；`agents/frontend-developer.md` 不再把 `frontend-design` 表述为「钩子强制要求」。
- **钩子小修**：阻断文案里的「。。」；`*.test.ts` / `*.spec.ts` 不再被当成契约模块报缺配套；`hooks.json` 的 Skill 重复调用守卫同步外部技能的等价调用名。

### Changed

- **审查规则增 3 行**（`fullstack-review/references/review-rules.md`）：SFC 行数硬上限（来源 `frontend-workflow`）、Admin CRUD 单文件模式、CRUD 筛选不入 URL——此前收尾审查不查这几条，ThirdNet 约定迁回自有技能后只剩流程技能能看到；小程序锚定测试的检查方法注明测试文件不随包分发。
- **发版断言增强**（`scripts/check-layout.mjs`）：清单里对象形 `source` 的条目须为 `git-subdir`（url/path/ref）或 `url`（url/ref）形态、条目级 `strict` 若出现须为布尔；失败时不再同屏打印 OK 行；`hooks.json` 非法 JSON 时打印 FAIL 行而非抛未捕获异常。纯规则抽到 `scripts/check-layout-rules.mjs`，新增 `scripts/check-layout.test.mjs`（6 个用例，在仓库副本上做变异验证）。
- **钩子测试 23 → 48**：先用 4 个用例钉住此前零覆盖的增量缓存规则（末行撕裂、记录变小、缓存沿用、单行无结尾换行），再覆盖会话内合并、失败调用、缓存格式与小修。
- **文档同步**：仓库根 README 清掉滞后的标题版本、目录树（钩子位置与条数、技能拆分）与 Vant 表述；插件 README 补外部技能的安装说明（重启、调用名、GitHub 可达、`--plugin-dir` 时先登记市场），「版本号同步于三处」改为五处；`全栈开发手册` V2.3 补外部技能单独更新与调用名写法；设计文档状态改为「已实施（Task 8 待做）」。

### 版本同步

`plugin.json` 与 `marketplace.json` 条目 3.0.0 → 3.0.1；marketplace `metadata.version` 0.89.0 → 0.90.0；协调技能 frontmatter → 3.0.1；`README.md` 版本行、仓库根 `README.md` 与根 `CLAUDE.md` 的版本引用同步。

## 3.0.0 - 2026-11-28

**主版本变更**：插件不再自包含——`vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`、`frontend-design` 6 个第三方技能删除内置副本，改为经插件市场引用（条目登记在本仓库 `thirdnet-plugins` 清单）。技能数 30 → 24（另 6 个外部引用）。2.0.0 曾把主版本定义为「插件成为完全自包含的全栈开发技能全集（不再依赖任何外部/独立技能目录）」，本次反转该定义。

### 升级须知（必读）

- **升级后须先安装 6 个外部技能插件**——否则前端代码写入被合规门拦截、流程技能在编码前检验到缺失即停。安装命令（安装后须重启会话）：

  ```text
  /plugin marketplace update thirdnet-plugins
  /plugin install vue-best-practices@thirdnet-plugins
  /plugin install vue-pinia-best-practices@thirdnet-plugins
  /plugin install vue-router-best-practices@thirdnet-plugins
  /plugin install vue-jsx-best-practices@thirdnet-plugins
  /plugin install create-adaptable-composable@thirdnet-plugins
  /plugin install frontend-design@thirdnet-plugins
  ```

- **旧调用名失效**：`thirdnet-fullstack:vue-best-practices` 等 6 个旧前缀名不再有效——技能已不在本插件内，按旧名调用直接失败，失败的调用记录同样不能让合规门放行。新调用名为所属插件的 `插件名:技能名`（如 `vue-best-practices:vue-best-practices`，任意 `插件名:` 前缀均可，裸名也可）。
- **内容随上游变化**：外部技能内容跟随上游更新、本仓库不再修改——`vue-best-practices` 上游 19.x 已不再要求「CRUD 页面至少拆 4 组件」，改为按职责划界、行数与区块数只作评审信号（ThirdNet 自己的 SFC 行数硬上限不受影响、继续有效，已迁回自有技能）；`frontend-design` 换成新版克制、有意图的设计流程（计划 → 对照 brief 评审 → 实现）加文案指引，其「brief 钉定的视觉方向严格遵守」与 `design-apple` / `--tn-*` token 强制规范相容；`create-adaptable-composable` 回到上游写法、仍自定义 `MaybeRef` 类型，ThirdNet 的「从 `'vue'` 导入」约定改由 `frontend-workflow` 的「ThirdNet 覆盖约定」表约束。

### Removed

- **删除 6 个第三方技能的内置副本**（`skills/` 下共 43 个文件），改为外部引用。理由各一句：**副本滞后**——`vue-best-practices` 上游已到 19.1.0 而本地副本停在 18.2.0，`frontend-design` 上游整篇重写；**副本里混有 ThirdNet 约定**——在第三方内容里掺入本仓库规范，既阻碍跟随上游又造成规范归属混乱；**许可归属瑕疵**——`frontend-design` 上游为 Apache-2.0 而副本曾改成 MIT。

### Changed

- **合规门（`hooks/skill-gate.mjs`）**：新增 `EXTERNAL_SKILLS` 名单与新的 `has()` 判定——6 个外部技能接受裸名与任意 `插件名:` 前缀调用，唯独不认已失效的 `thirdnet-fullstack:` 旧名；缺失外部技能时阻断原因附插件市场安装命令；`hooks/hooks.json` 的钩子描述与 Read 拦截提示同步。
- **`frontend-workflow`（2.8.0 → 2.9.0）**：新增「外部技能依赖检查」（6 个外部技能的来源表与安装命令，编码前检验、任一缺失即停并给出安装命令）与「ThirdNet 覆盖约定」（6 行适用范围表，与外部技能冲突时以表为准）两节；`sfc-large-component-refactoring.md` 由指针文件迁回「SFC 行数上限与大型组件拆分」全文；路由表、按需技能与检查清单里的外部技能旧调用名改裸名。
- **`admin-template-setup`（1.4.0 → 1.5.0）**：「核心原则」新增「CRUD 页面采用单文件模式」「CRUD 页筛选状态不入 URL」两条（原先写在第三方技能副本里的 ThirdNet 注记迁回自有技能）。
- **`fullstack-review`（1.4.0 → 1.5.0）**：审查前检验 6 个外部技能是否已安装，缺失时不得给出通过结论；定位与描述区分本插件自有技能与外部技能。
- **`thirdnet-digital-twin`（2.33.0 → 2.33.1）**：外部技能调用名改裸名，并补缺失时的处理说明。
- **协调技能 `thirdnet-fullstack` 与子代理 `agents/frontend-developer.md`**：前端技能清单拆成自有与外部两份，派发前加安装检查（缺失即停并回报父代理），外部技能旧调用名改裸名；协调技能原「自包含说明」一节改写为「技能构成（自有 + 外部引用）」，「无需另装任何插件」等表述一并更正，并写明外部技能的调用名规则。
- **`thirdnet-doc-generator`（1.7.0 → 1.7.1）**：去掉「本插件自包含，直接可用」的表述。

### Added

- **marketplace.json 登记 6 个外部技能条目**，两种写法：vuejs-ai 的五个（`vue-best-practices` / `vue-pinia-best-practices` / `vue-router-best-practices` / `vue-jsx-best-practices` / `create-adaptable-composable`）按仓库根 URL source 引用（上游仓库没有 `plugin.json`，带 `strict: false` 绕过按名解析）；`frontend-design` 按 git-subdir 直指 anthropics/skills 的 `skills/frontend-design` 子目录。
- **`scripts/check-layout.mjs` 新增外部技能一致性断言**：合规门放行的外部技能名单 ↔ marketplace 外部条目 ↔ 插件内无残留副本，三者不符即发版失败。
- **钩子测试用例 17 → 23**：覆盖外部技能旧名不放行、任意插件前缀放行、缺失外部技能的阻断文案带安装命令等场景。

### 版本同步

`plugin.json` 与 `marketplace.json` 条目 2.56.0 → 3.0.0；marketplace `metadata.version` 0.88.0 → 0.89.0；协调技能 frontmatter → 3.0.0；`README.md` 版本行与根 `CLAUDE.md` 版本引用同步；技能数 30 → 24（另 6 个外部引用）。

## 2.56.0 - 2026-11-28

对齐模板 `feature/app-auth` 分支的实际实现，并接入小程序模板包 `create-thirdnet-uniapp`（技能数 29 → 30）。模板为事实源：下列名称、路径、键值均在模板代码中核对过；发现文档与代码不一致时以代码为准（已随本条更正）。

### Added
**新增 `uniapp-template-setup` 技能（1.0.0）**——小程序（uni-app，微信小程序 + H5）模板安装与使用指南：`npm exec --registry <NPM_REGISTRY> -- create-thirdnet-uniapp minigram --brand <应用名> [--api-target <URL>]`、凭据分层（演示凭据只在 `.env.development` / `.env.prototype`，真实凭据写 `.env.local`）、受保护内置模块清单、安装后验证清单、常见问题；参考文档 `minigram-template-structure.md`（技术栈、目录树、模块职责、导出清单、构建模式与 env 矩阵、微信端配置）与 `minigram-page-development-guide.md`（新增页面九步、契约层落点、附录 D 约束、防回归锚点）。

- **`thirdnet-template-upgrade`（0.11.0 → 0.12.0）增加小程序一端**：按 `.template-version.json` 的 `templateIdentity` 区分 `ThirdNet.Admin.Frontend` / `ThirdNet.Uniapp.Minigram`；Phase 0 / 1 / 3 与验证补小程序命令块；`npx` 命令统一带 `--registry`（生成的项目不带 `.npmrc`——原「该目录 `.npmrc` 指向私有 registry」的说法对 admin 生成项目同样不符合实际，一并改正）；小程序的 override 文件（`package.json`、`src/pages.json`、`src/manifest.json`、`src/config/brand.ts`）须 `export-merge --include-override`。
- **钩子脚本测试**（`hooks/skill-gate.test.mjs`，node:test 零依赖，17 用例）：transcript 空 / 无可识别行 fail-open、Skill 调用识别、反斜杠路径等价、五件套配套检查（web `manager/` 与小程序 `{entity}Api.ts` 两套布局）、`--post` / `--pre` 端到端、App 控制器权限提醒豁免、小程序工程路由。

### Changed
**存量技能对齐模板真实实现**：

- **`net-auth`（1.0.3 → 1.1.0）**：管理端登录改为 `public-login` / `public-refresh` 端点表（9 行，含 `reissue`），Basic 签名的 `login` / `refresh` 保留给机对机客户端；新增「App 用户认证体系（`/api/app/*`）」——`AppBasic` + `AppUserPolicy`、模块开关 `AppAuth:Enabled`（503 `app_auth_disabled`）、令牌时长、与管理员体系双向隔离、密码失败分层、`IAppAuthMethodHandler` 扩展点；App 端认证端点按代码列 7 个（含 `GET /api/app/auth/methods`——spec §4.16.2 未列，以代码为准）；`IAccountValidator` 补 `BuildClaimsAsync(long userId)`；`rbac-flow.md` 流程线改走 `public-login`，`AdminAccountValidator.ValidateAsync()` 更正为 `Validate()`。
- **`net-api-developer`（1.4.0 → 1.5.0）**：新增「App 端（用户端）端点模板」（直接继承 `ControllerBase`、类级 `AppUserPolicy` + `AppAuthGate` + `AppUserActive`、业务端点仅 POST + `[FromBody]`、DTO 带 `AppMap` 端段）；Service 归档口径改为按业务域（`Services/{Domain}/XxxManagerService.cs` 与 `AppXxxService.cs`，系统模块存量扁平；模板里没有 `Services/Manager`）；Controller 命名（`{Module}ManagerController` / `App{Module}Controller`）与 DTO 落点照实际；`SaveChangesWithUniqueGuardAsync` 标注为模板层扩展（`Admin.APIService/Services/DbConcurrencyExtensions.cs`，微服务模板未带）；`OperLogAttribute` 补 `RecordResponse` / `RecordFailure` 与敏感响应规则；参考文档 `controller-service-examples.md` 类名与路径改为 `SysUserService` / `OnlineUserService` 的真实落点。
- **`backend-workflow`（1.4.0 → 1.5.0）**：能力目录——JSON 日期为进程本地时间、`IAccountValidator.BuildClaimsAsync`、`VisitLogAuthMasker`、`SystemConfigKeys` 10 个（加 `UploadMaxFileSize`、`MenuCollapseThreshold`）、`OperLogRedactor` 与 `[OperLog]` 新属性、缓存域 11 个（加 `AppItemCache`、`AppUserTagCache`）、新增「App 认证」小节、`ThirdNet.Migrate` 命令改为 `check` / `diff` / `export-merge` / `init-manifest` / `init-config`（删除 `apply`）；`internal-registry.md` npm 一节加 `create-thirdnet-uniapp`。
- **`net-cache-use`（1.0.3 → 1.1.0）**：缓存域参考加 `AppItemCache`（30min）与 `AppUserTagCache`（2min）。
- **`net-efcore-developer`（1.2.3 → 1.2.4）**：索引命名——新索引显式 `HasDatabaseName("idx_{短表名}_{列}")`，唯一性靠 `IsUnique()`，存量 `IX_*` 保留。
- **`api-typescript-spec`（2.6.0 → 2.7.0）**：「工程内扁平」改为按模板既有布局（web `manager/` 子目录 + `{m}.ts`；小程序扁平 + `{e}Api.ts`），步骤 3 示例改按 web 真实落点；补 App 端规则（业务端点仅 POST + body，登录前端点由 `adapter.uni.ts` 的 `isBasicEndpoint` 自动签名）；`ApiError` 加 `code?: string`；步骤 4 补小程序 `@/env`；环境文件表与构建模式表按两个工程分列；日期为 `yyyy-MM-dd HH:mm:ss`；`auth-module.md` 与 `adapter-implementation.md` 整篇按模板真实实现重写（登录改 `public-login`，删除 Basic 签名登录写法）。
- **`admin-template-setup`（1.3.1 → 1.4.0）**：API 模块清单 27 个（原 19 + 应用接入 7 + `file` 上传模块）与 `manager/` 落点；`.env` 五个变量 + `.env.production` + `.env.local`（去掉 `VITE_BASIC_AUTH_*`）；utils 去掉 `basicAuth`、加 `richText` / `sensitiveMask`；composables 13 个（加 `useECharts`）；组件加 `RichTextEditor`；登录走 `public-login`；安装示例的 registry 地址改为 `<NPM_REGISTRY>` 占位（地址只在 internal-registry 维护）。
- **`fullstack-review`（1.3.0 → 1.4.0）**：A 区加 App 端点规则、登录端点 `RecordResponse = false` + `RecordFailure = true`、App 两层认证，TTL 表加两个 App 缓存域；B 区契约层五件套落点改两套布局、登录调用改 `public-login`，新增 B5「小程序模板」规则组（`pages.json` 注册 + `pageTitles` 同步、`--tn-*` token、`getPhoneNumber`、web-view 白名单、Mock 守卫、`.env` 凭据、发布构建不带 `:proto`、埋点）；模块推断补三种契约层路径。
- **`frontend-workflow`（2.7.1 → 2.8.0）**：小程序改走 `create-thirdnet-uniapp` 模板（`uniapp-template-setup`），去除 `uni-preset-vue`、`degit` 与 Vant 组件双端策略；需求澄清「模板项目创建」例外覆盖小程序（一次确认 `--brand` / `--api-target`）；技能路由表加小程序两行；「移动端额外检查」骨架校验改为模板标志并加三项；`project-init.md` / `project-structure.md` / `tech-stack-and-templates.md` / `project-spec-template.md` / `page-spec-template.md` 同步（两套契约层布局、`public-login`）。
- **协调技能 `thirdnet-fullstack`**：前端技能清单与任务路由加 `uniapp-template-setup`；创建步骤 4 改为调用 `uniapp-template-setup`；「19 个管理端模块」改为「26 个 Manager 控制器 + 6 个 App 控制器（以模板实际为准）」；类型映射 `DateTime` 改为 `yyyy-MM-dd HH:mm:ss`；共享 API 约定改 `public-login` / `public-refresh` 与 `AppBasic` + `AppUserPolicy`；`admin-module-mapping.md` 全部路径加 `manager/`、加应用接入 7 行与「App 端」对照小表。
- **视觉 / 枚举 / 编码技能**：`design-apple`（1.1.1 → 1.1.2）与 `frontend-design`（1.0.0 → 1.1.0）——小程序工程的落地视觉以模板 `--tn-*` 双主题 token 为准，删除 Vant 表述；`vue-enum-dict`（1.1.0 → 1.1.1）——小程序为 uni-app 模板、App 端暂无字典端点；`vue-best-practices`（18.1.0 → 18.2.0）与 `vue-pinia-best-practices`（1.0.0 → 1.1.0）——各加小程序模板版本约束（Vue 3.4 / Pinia 2）。
- **杂项**：`agents/frontend-developer.md` 契约层落点改按模板布局；`net-microservice-generator`（1.2.0 → 1.2.1）去掉写死的模板版本号 `0.0.43`，Service 归档口径与 net-api-developer 一致；`thirdnet-doc-generator`（1.6.0 → 1.7.0）需求规格模板技术栈去 Vant。
- **`thirdnet-template-upgrade` 的 `commands.md`**：后端小节改为 Migrate 真实 5 个命令与真实选项（含多实例选项），删除已移除的 `apply` / `import-merge` 及其选项；离线模式删除 `thirdnet-migrate apply` 示例；源地址统一指向 internal-registry。
- **`thirdnet-digital-twin`（2.32.1 → 2.33.0）**：契约层落点随宿主——Admin 模板宿主的 Real + 工厂 / Mock 实现 / Mock 数据收进 `manager/` 子目录（此前写成扁平路径，与模板布局相悖），并列出拷贝时须对齐的 3 处 import；`generate_data.py` 新增 `--mock-subdir`（缺省行为不变）；独立最小项目保持扁平。
- **`e2e-test-generator`（0.4.0 → 0.5.0）**：参考文档与骨架模板里「组件库可能是 Vant」的举例改为中性表述（ThirdNet 小程序模板不含第三方组件库）；发现式逻辑不变。

### Fixed
- **钩子五件套配套检查对真实布局失效与误报**：原逻辑按「工程内扁平」查 `../interfaces/{m}.ts`、`../../mock/api/{m}.ts`——对 web（模块在 `manager/` 子目录）永不命中、对小程序（`{entity}Api.ts` / `mock/data/{entity}.ts`）误报；改为 `companionPaths` 按两套真实布局核对，web 的 `mock/api/helpers.ts` 等非模块文件不再误报。对两个真实模板的全部 api/mock 文件逐一验证：0 个报缺。
- **钩子路径未归一化**：`requiredBackendSkills` / `requiredFrontendSkills` 先把反斜杠归一为正斜杠再匹配，Windows 路径与正斜杠路径得到相同路由。
- **ZCode 空 transcript 放行修复入库**：已安装插件缓存里的 `hooks/skill-gate.mjs` 有一处 11-24 的 ZCode 兼容修复（transcript 为空 / 无可识别行时 fail-open 且不写缓存），仓库版本没有——插件升级重装后该修复会丢失，ZCode 下合规门将拦截所有代码写入。本次回灌并补测试。
- **App 控制器误提示**：`--post` 对带类级 `[Authorize(Policy = …)]` / `[AppAuthGate]` / `[AppUserActive]` 的 App 控制器不再提示「缺 `[PermissionAuthorize]`」。
- **前端功能性目录漏报**：`src/tracker/`、`src/bootstrap/`、`src/utils/`、`src/constants/`、`src/layouts/`、`src/directives/` 纳入「须同步 spec / changelog」提醒。
- **钩子入口守卫经目录链接调用时误判**（本次改动自身的缺陷，自审发现）：为让钩子可被 node:test 导入而加的入口守卫靠「入口路径 == 本文件路径」判断——插件目录经符号链接 / junction 访问时 `argv[1]` 是链接路径、`import.meta.url` 是真实路径，守卫判为「被 import」，钩子不运行、合规门静默失效。修复：两侧取真实路径比较，并以「入口与本文件同名且带 `--pre` / `--post`」兜底；补 junction / symlink 调用用例（钩子用例 16 → 17）。

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.55.9 → 2.56.0；marketplace `metadata.version` 0.87.0 → 0.88.0；协调技能 frontmatter → 2.56.0；`README.md` 版本行与根 `CLAUDE.md` 版本引用同步；技能数 29 → 30。

## 2.55.9 - 2026-11-23

### Added
**前后端新增「业务判断必须用枚举成员（禁魔法数字）」规范，消除规范缺口与自相矛盾反例**：

- **后端 `net-enum-dict`（1.1.0 → 1.2.0）**：新增「业务判断必须用枚举成员（禁止裸值比较）」专节——`if`/`switch`/`Where`/三元必须写枚举成员（裸 int 实体/DTO 用 `(int)枚举成员`），原生 SQL 用 `{(int)枚举}` C# 内插（编译期常量无注入风险），无法内插处行内注释标注枚举含义；边界说明（HTTP 状态码/分页/下标/数量金额等数字语义值不在此列）；§8 禁止事项加对应条目；决策准则中 `if (status==0)` 反例表述改为 `if (user.status == StatusEnum.Normal)`；§7 前端步骤补「业务判断用镜像 TS enum」；description 增「魔法数字/枚举判断」触发词
- **前端 `vue-enum-dict`（1.0.2 → 1.1.0）**：核心原则增第 5 条（业务判断用枚举成员禁裸数字）；新增「场景 E：业务分支判断」——镜像后端枚举的 TS enum 约定（`{Entity}{Property}Enum`、数值与 `[EnumMeta]` 一致、JSDoc 标注两端同步）、自定义字典不参与业务分支（与后端决策准则对齐，需分支时改枚举字典）；速查表增「业务判断」行；常见坑 #7 放宽 TS enum 限制（默认不建，参与业务判断的枚举字典字段必须建镜像 enum）；description 增触发词
- **`api-typescript-spec`（2.5.0 → 2.6.0）**：核心约定 #7 由「TS 枚举仅用于纯前端常量」改为「两种合法用途」——纯前端常量 + 业务判断的后端枚举镜像（禁 `=== 0` 裸数字）；枚举规范段落、3.1 示例注释、Mock 数据规则（禁裸数字）同步
- **`fullstack-review`（1.2.1 → 1.3.0）**：审查清单 A7 增后端枚举判断检查行、B3 增前端镜像 enum 检查行、B1 TS enum 行改为两种用途表述；D 区软删检查 `status=0` 改 `StatusEnum.Normal`

### Fixed
**修正规范文档中与该规则相悖的示例**（改前均为魔法数字反例）：

- `net-background-job`（1.0.0 → 1.0.1）：`Where(t => t.status == 0)` → `Where(t => t.status == (int)TaskStatusEnum.Pending)`
- `net-cache-use`（1.0.2 → 1.0.3）：SKILL.md 与 cache-examples.md 共 5 处原生 SQL `status = 0` 改 `{(int)StatusEnum.Normal}` C# 内插（含 `{0}` 占位符的改 `$@` + `{{0}}` 转义）
- `net-efcore-developer`（1.2.2 → 1.2.3）：dbcontext-and-queries.md 3 处 SQL 改内插；postgres-best-practices.md `HasFilter("status = 0")` 改内插、复合索引注释标注 `StatusEnum.Normal(0)`
- `net-auth`（1.0.2 → 1.0.3）：rbac-flow.md 框架实际 SQL 行为记录处补 `0 = StatusEnum.Normal` 注释（行为文档不改值）
- `frontend-workflow`（2.7.0 → 2.7.1）：tech-stack-and-templates.md 枚举规范指针同步两种用途表述
- 协调技能 `thirdnet-fullstack` 枚举映射节补「业务判断用镜像 TS enum」两端指引

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.55.8 → 2.55.9；marketplace `metadata.version` 0.86.0 → 0.87.0；协调技能 frontmatter → 2.55.9；`README.md` 版本行与根 `CLAUDE.md` 版本引用同步。

## 2.55.8 - 2026-11-21

### Fixed
**`token-usage-analysis` 子代理用量统计缺陷修复（技能版本 1.3.0 → 1.4.0）**：

实测暴露三处缺陷（38 个子代理的会话：rollout 子日志仅 1 个幸存、metadata 合计 77.4M、父日志逐段回报 142M）：

- **子代理表大面积计 0**：脚本只从 `model-io-sess_subagent_*.jsonl` 逐行累加，而子代理日志受留存策略清理常大面积缺失——修复为三级口径级联（逐代理取首个可用者）：**父日志派发段**（Agent 工具结果尾注 `<usage>subagent_tokens: N…` + `<task-notification>` 完成通知 `<subagent_tokens>N</subagent_tokens>`，按 (agentId, toolUseId) 去重逐段累加）> **子代理 rollout 日志** > **metadata.json usage 字段**（此前只读清单不读 usage）
- **resume 覆盖导致低估**：同一代理被 SendMessage 恢复多轮时 metadata.json 的 usage（连同 createdAt/时长）被最后一段**覆盖**而非累加（实测 T4：首轮 9.55M + 修复轮 4.31M，metadata 只剩 4.31M，9 个多段代理合计被吞 64M）——父日志派发段是唯一完整口径，修复后合计 142M 与逐段回报精确吻合
- **体检项口径同步**：「子代理累计输入 / 主会话累计输入」→「子代理累计消耗 / 主会话累计输入」（分子为 tokens 合计口径并注明；阈值不变），避免修复前 2M/42M = 0.05× 的假阴性 ✅
- 子代理表新增「累计 tokens / 来源」列（父日志 / 父日志×N 段 / 子代理日志 / metadata / 缺失）与多段覆盖警告行；父日志有回报但 metadata 目录被清理的代理也计入；failed 代理真实消耗（metadata 记 0）一并补全
- SKILL.md §3 子代理汇总与注意事项、报告模板、optimization-guide §1 阈值表行名同步

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.55.7 → 2.55.8；marketplace `metadata.version` 0.85.0 → 0.86.0；协调技能 frontmatter → 2.55.8；`README.md` 版本行与根 `CLAUDE.md` 版本引用同步。

## 2.55.7 - 2026-11-19

### Optimized
**`token-usage-analysis` 用户引导 + 不执行 /context 时的估算增强（技能版本 1.2.0 → 1.3.0）**：

- **推荐操作引导**：SKILL.md 级联表后新增显式引导——支持 `/context` 的环境先执行 `/context`（WorkBuddy CLI 用 `/context all` 展开折叠明细）→ 复制 → **随调用语一起粘贴**，一条消息命中级联 a 档直接产出完整体检（消除"技能提示补 /context 才知道要提前执行"的两轮往返困惑）；context-report-guide §2.1 补 `/context all` 展开明细的归一化规则（Memory → Memory files；Skills / Agents 取父级不重复计）
- **两源合并指引**：a/b 档命中（用户已附 /context）时，仍应运行脚本 `--source claude` 合并累计口径（会话总消耗、缓存读占比、窗口占用推算）——/context 只含窗口快照不含累计；两源合并时 /context 精确值优先
- **Claude/WorkBuddy transcript 窗口估算**（此前窗口项全 ℹ️ 不可得）：当前窗口占用由**末次 usage 精确推算**（input+缓存读+缓存写+output，模型映射 MODEL_WINDOWS 或 `--window` 补窗口大小）；**消息历史占窗口**按 transcript 估算判定（按 /compact「会话延续」标记截断，未检出标记如实标注可能偏高）；**剩余空间**可判；System prompt/内置工具/MCP 以**残差合计**呈现（➖ 不判级，逐项拆分仍需 /context）；体检横幅与体检节标注「估算口径，/context 粘贴可升级精确判定」
- 新增「窗口构成估算」表（消息/残差/剩余空间）与估算偏差自检（消息估算高于窗口占用时 ⚠️ 提示以 /context 为准）

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.55.6 → 2.55.7；marketplace `metadata.version` 0.84.0 → 0.85.0；协调技能 frontmatter → 2.55.7；`README.md` 版本行与根 `CLAUDE.md` 版本引用同步。

## 2.55.6 - 2026-11-19

### Added
**`token-usage-analysis` 新增 WorkBuddy/CodeBuddy CLI 数据源支持（技能版本 1.1.0 → 1.2.0）**：

- **`/context` 粘贴路径**（级联 b 档）：WorkBuddy CLI（CodeBuddy Code，Claude Code 系衍生）原生支持 `/context`（另有 `/cost`、`/stats` 补累计口径），输出与 Claude Code 同源同构，按 context-report-guide §2.1 同一映射归一化
- **本地日志回退发现**（级联 d 档）：`resolve_claude_transcript` 在 `~/.claude/projects/` 缺失或为空时自动回退 `~/.codebuddy/projects/`（递归 glob 最新 jsonl，Claude 兼容格式解析；字段不匹配时明确报错并提示改走 /context 粘贴）；报告数据来源行标注 WorkBuddy 来源
- SKILL.md 注意事项补版本差异：WorkBuddy **IDE 版无 `/context`**（压缩用 `/summarize`、用量看账号页），与 Trae 等 IDE 类工具同样只能走手动提供数字路径（级联 e 档）

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.55.5 → 2.55.6；marketplace `metadata.version` 0.83.0 → 0.84.0；协调技能 frontmatter → 2.55.6；`README.md` 版本行与技能表 `token-usage-analysis` 行、根 `CLAUDE.md` 版本引用与技能体系一句话定位同步。

## 2.55.5 - 2026-11-19

### Optimized
**`token-usage-analysis` 报告前置「消耗正常性体检」（技能版本 1.0.0 → 1.1.0）**——报告先回答「消耗是否正常」并识别异常（消耗过大）项，数据与建议随后展开：

- **脚本内置确定性体检**：`analyze_token_usage.py` 新增 `THRESHOLDS` 常量与 `health_checks()`，输出开头一行总评横幅（🟢 正常 / 🟡 轻度偏离 / 🔴 异常 / ℹ️ 数据不足 + 异常项点名）+ 新增「二、消耗正常性体检」判定表（检查项 × 数值 × ✅/⚠️/❌ × 阈值说明；内置工具定义 ➖ 基线不判级；累计输入/窗口占用倍数 ➖ 白名单参考项）；原分类占比 / 累计消耗 / 子代理三节重编号为三 / 四 / 五；Claude transcript 路径追加降级体检（仅缓存读占比可判，窗口项标不可得并提示 /context 补充）
- **阈值显式化消除双源**：`references/optimization-guide.md` 新增 §1「正常性判定阈值表」（System prompt ≤10% / MCP ≤10% / Messages ≤50% / 剩余空间 ≥40% / 缓存读 ≥80% / 子代理 ≤1×，两级偏高/异常边界）+ 总评规则 + 正常机制白名单（累计输入数十倍于窗口占用、缓存读数值巨大等不报警），原隐式散落阈值并入；Free space 诊断起点由 <20% 对齐为 <40%（<20% 才需立即行动）；原 §1–3 重编号为 §2–4
- **SKILL.md 报告模板重构**：标题下第一行总评横幅 + 七节结构（新增「2. 消耗正常性体检」示例表；原因分析改为聚焦 ❌/⚠️ 项；优化建议逐条对应异常项）；执行步骤插入「正常性体检与异常识别」（ZCode 路径照抄脚本判定，非脚本来源按 optimization-guide §1 人工判定，可补上下文注记但不得无据翻转判定）；description 触发词补「消耗是否正常 / 消耗过大 / 异常消耗」
- `references/context-report-guide.md`：脚本输出结构描述更新为「横幅 + 五节」；降级矩阵补「数据不足项标不可得不判级」行

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.55.4 → 2.55.5；marketplace `metadata.version` 0.82.0 → 0.83.0；协调技能 frontmatter → 2.55.5；`README.md` 版本行与技能表 `token-usage-analysis` 行、根 `CLAUDE.md` 版本引用与技能体系一句话定位同步。

## 2.55.4 - 2026-11-19

### Fixed
**插件整体流程自查发现的「规范文本 ↔ 门禁脚本 ↔ 仓库文档」三方不同步**：

- **创建端点 URL 统一为 `/create`**：协调技能 `thirdnet-fullstack` 派发示例原用 `POST .../add` 且列表端点误标 POST，与 `net-api-developer` 端点模板、`api-typescript-spec` URL 规范表矛盾——改为 `GET .../list`、`POST .../create`；`frontend-developer` 子代理速记「/add 或 /create 二选一」收敛为 `/create`；`fullstack-review` 已知歧义 #1 及 review-rules / report-format 同步改为「存量 /add 前后端一致视为历史遗留不判错、新代码一律 /create、同项目混用报 Minor」
- **skill-gate.mjs --pre 路由缺口**：backend-workflow 路由表声称「Controller/Service/DTO → net-api-developer」，但钩子仅匹配 controller 关键词——`Services/`、`DTOs/`、`Startup.cs`（DI 第 9 步注册）此前零技能强制；补齐关键词。同时收紧过宽匹配：`cache` 由子串改为 `cache/` 目录段或 `*Cache.cs` 文件名（不再误命中 `*.Cache.csproj`），`job/task/worker` 由子串改为目录段或文件名后缀
- **新建 views/pages/components 的 .vue 技能门改为一组任一满足**（admin-template-setup / frontend-design / design-apple）——原单一强制 frontend-design 与其 ThirdNet 注记「创意手法不适用于 thirdnet 工程、落地以 design-apple 为准」自相矛盾，Admin CRUD 页首选 admin-template-setup；--pre 阻断文案相应支持「或」连接的任一满足组
- **--post 软告警功能性文件清单补 `dtos/`**，cache 判定与 --pre 同步收紧
- **CLAUDE.md 四处失实/滞后**：版本引用 v2.55.2 滞后两版、数字孪生「6 种视觉风格」实为 3 种（cyber / night-realistic / realistic）、「Redis 三层缓存」术语漂移（实为缓存域三区域结构 Reader/Remove/Query + Read-Through 回退）；补记 ZCode 不加载 prompt 型钩子的已知差异与人工补偿动作

### Optimized
- **skill-gate.mjs transcript 增量解析**：按文件偏移缓存已解析的 Skill 调用集合（tmpdir 按路径哈希缓存；transcript 变小或缓存不可用回退全量；并发追加中的撕裂行不纳入解析、不推进偏移），长会话下每次 Write/Edit 不再全量重读 transcript
- **Stop 文档门补独立 Service 微服务判据**：无同级 Admin 解决方案时，以该 Service 解决方案根目录的 spec.md / changelog.md 为判据（原硬编码 `backend/{ProjectName}.Admin/` 路径）
- **review-report.md 归档约定**：覆盖写入前先归档既有报告至同目录 `review/` 子目录（review-report-{YYYYMMDD-HHmm}.md），原名文件始终只保留最新一份（Stop 门仍按原名字面校验）
- **check-layout.mjs 增加版本同步断言**：plugin.json / marketplace 条目 / 协调技能 frontmatter / README / 仓库根 CLAUDE.md 五处一致，防止再次滞后

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.55.3 → 2.55.4；marketplace `metadata.version` 0.81.0 → 0.82.0；协调技能 frontmatter → 2.55.4；`README.md` 版本行与根 `CLAUDE.md` 版本引用同步。

## 2.55.3 - 2026-11-19

### Fixed
**跨 harness（ZCode）钩子兼容**（核对 ZCode 插件缓存 2.55.2 时依据官方钩子文档发现的两个缺口）：

- hooks.json 中 2 处 `CLAUDE_PLUGIN_ROOT/` 引用改为花括号模板形式 `${CLAUDE_PLUGIN_ROOT}/`——ZCode / Claude Code 均在模板层展开（并注入环境变量），不再依赖目标 shell 的变量展开语法，Windows 下更稳
- `skill-gate.mjs --pre` 与 Read 拦截内联脚本的阻断输出改为双通道：stdout JSON（Claude Code 取 reason）+ exit code 2（所有 harness 兜底阻断；ZCode 为严格 JSON schema，`decision:block` 不在其 allow/ask/deny 枚举内会被判无效而丢弃效果，exit 2 是其官方阻断通道）；放行路径维持静默 exit 0
- 已知差异（记录不修）：ZCode 钩子仅支持 command / process 类型，本插件 2 个 prompt 型钩子（Skill 重复调用守卫、Stop 收尾门）在 ZCode 下不加载——功能层缺失、token 层零开销；Claude Code 下两者均正常

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.55.2 → 2.55.3；marketplace `metadata.version` 0.80.0 → 0.81.0；协调技能 frontmatter → 2.55.3；`README.md` 版本行同步。

## 2.55.2 - 2026-11-19

### Fixed
**P0：钩子目录移至插件根，修复整组钩子自发布以来从未被 Claude Code 加载的问题**（外部实测反馈 + 官方文档核实：Claude Code 只读取 `<插件根>/hooks/hooks.json`，`.claude-plugin/` 仅存放 plugin.json 清单；debug 日志「Registered 1 hooks from 11 plugins」实证此前仅 superpowers（根目录布局）注册成功，本插件 skills/agents 均正常加载、唯 hooks 静默缺失）：

- `git mv .claude-plugin/hooks hooks`——Stop / PreToolUse / PostToolUse 全部 5 个钩子自首次引入（合并前代前后端插件）至 2.55.1 一直处于未激活状态，本次移位后真正生效；README 与 plugin.json 宣称的「技能合规 / 文档门 / 全栈审查收尾」自此名副其实
- hooks.json 内 2 处 `$CLAUDE_PLUGIN_ROOT/.claude-plugin/hooks/skill-gate.mjs` 引用同步改为 `$CLAUDE_PLUGIN_ROOT/hooks/skill-gate.mjs`
- 文档路径同步：README 钩子章节、仓库根 CLAUDE.md 目录树 / hook 条目 / 发版检查项
- 新增 `scripts/check-layout.mjs` 发版断言（本地插件 hooks 必须在插件根、禁止 `.claude-plugin/hooks/` 残留、hooks.json 内不得残留旧路径引用），写入 CLAUDE.md 发版流程，防止再次静默失效

> 注：钩子此前从未实际运行，本次为首次真实激活——skill-gate.mjs 与 Read 拦截虽经离线测试矩阵与真实 transcript 验证，仍建议各端更新后按 README 验证清单做一次线上回归（写 `.cs`/`.vue` 应被技能合规门拦截、Read 缓存内 `skills/*/SKILL.md` 应被拦截）。

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.55.1 → 2.55.2；marketplace `metadata.version` 0.79.0 → 0.80.0；协调技能 frontmatter → 2.55.2；`README.md` 版本行同步。

## 2.55.1 - 2026-11-19

### Fixed
**代码审查修复（多代理审查发现的遗漏与回归）**：

- `README.md` 钩子章节删除两条旧版残留描述（「PostToolUse（2 个）」「Stop（3 个）」），消除与新版描述在同一章节并存的自相矛盾
- 仓库根 `CLAUDE.md` 钩子结构描述同步为现状（共 5 个：PreToolUse ×3 / PostToolUse ×1 / Stop ×1 三门合一，2 prompt + 3 command），目录树版本注释 v2.52.0 → v2.55.1
- `hooks/skill-gate.mjs --post` 补回 command 化迁移时静默丢失的检查项：① DbContext 两条（OnModelCreating 须经 ApplyConfiguration 注册实体配置、禁直写 Fluent API 链式调用——保留 2.50.0 的 xmin 并发令牌/timestamptz 全局约定框架级例外）② Models 字符串禁定长 varchar ③ Controller 路由格式 `api/{端标识}/{模块名}` ④ Http 方法正则改为可捕获无参 `[HttpDelete]` 特性写法；另将 API 策略工厂内容级完整性检查改为仅对 Write 生效（Edit 的 new_string 片段不含类/工厂定义，此前每次局部编辑必误报）
- Read 拦截内联脚本的工作区豁免判断补 `startsWith` 前提校验（修复「工作区外路径在 cwd 长度位置恰为路径分隔符时被误豁免放行」的逻辑缺口）

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.55.0 → 2.55.1；marketplace `metadata.version` 0.78.0 → 0.79.0；协调技能 frontmatter → 2.55.1；`README.md` 版本行同步。

## 2.55.0 - 2026-11-19

### Changed
**工作流技能渐进披露瘦身 + Stop 三门合一**（下沉内容逐字核对，无规则/禁令/警示丢失）：

- `frontend-workflow` 正文 30.4K → 23.4K：初始化流程与强制文件三件套表 → `references/project-init.md`；项目结构树与结构适配 → `references/project-structure.md`；技术栈矩阵/组件双端策略/六模板索引 → `references/tech-stack-and-templates.md`（技能版本 2.6.0 → 2.7.0）
- `backend-workflow` 正文 24.4K → 21.0K：8 步创建命令/slnx 归集/生成产物结构树/Service 创建 → `references/project-creation.md`（技能版本 1.3.1 → 1.4.0）
- 正文各保留规则骨架 + 「用 Read 打开」指针；8 处内部章节指针同步改指新参考文件
- 3 条 Stop prompt（4701 字符/次停止尝试）合并为 1 条（1175 字符）：文档门+注释门+审查门语义全保留（脚手架产物豁免、纯 Bug 修复/重构放行、plan.md 条件更新、跳过审查语义）

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.54.0 → 2.55.0；marketplace `metadata.version` 0.77.0 → 0.78.0；协调技能 frontmatter → 2.55.0；`README.md` 钩子章节重写。

## 2.54.0 - 2026-11-19

### Changed
**Write|Edit 钩子 command 化（prompt 7 → 4）**：新增 `hooks/skill-gate.mjs` 替换 2 个 PreToolUse + 2 个 PostToolUse prompt 钩子——

- `--pre` 技能合规门：stdin 读取 tool_input + transcript_path，解析会话 transcript 的 Skill tool_use 记录（含 sidechain 子代理），按路径关键词映射必需技能，缺失则 block；裸名/`thirdnet-fullstack:` 前缀名视为同一技能；transcript 缺失/不可读/异常一律 fail-open。判定不再受上下文压缩影响（transcript 保留全量历史）
- `--post` 软规范告警（systemMessage，不阻断）：仅 GET/POST、禁匿名返回、`[ProducesResponseType]`、权限标注、Fluent API、单文件单类型、API 工厂配套文件存在性（fs 检查）、文档同步提醒
- 收益：消除每次 Write/Edit ~5.8k 字符的 prompt 钩子开销与 `$TOOL_INPUT`（含完整文件内容）四重回显
- 经真实会话 transcript（含 8 次真实 Skill 调用）+ 13 用例测试矩阵验证；Read 拦截钩子采用零反斜杠内联脚本（规避 shell 对双引号内 `\\` 的折叠）

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.53.0 → 2.54.0；marketplace `metadata.version` 0.76.0 → 0.77.0；协调技能 frontmatter → 2.54.0；`README.md` 钩子章节更新。

## 2.53.0 - 2026-11-19

### Added
**技能正文重复占用上下文治理**（响应 Token 消耗问题排查：同份 SKILL.md 经 Read 与 Skill 双路径注入，冗余 ~80k token / 占消息区 39%）：

- 协调技能新增「技能加载纪律（强制）」章节（唯一入口=Skill 工具、禁 Read `skills/*/SKILL.md`、references 才可 Read、「详见 X」一律指 Skill 加载）；backend/frontend-workflow 执行规则新增第 2 条「知识入口唯一」（原 2-5 顺延为 3-6）
- 新增 PreToolUse `Read` command 拦截钩子（工作区外 `skills/*/SKILL.md` 禁止 Read、引导改用 Skill 工具；工作区内放行以支持插件源码维护；七类路径场景测试通过）
- 新增 PreToolUse `Skill` prompt 重复调用守卫（正文仍完整可见时阻断重复注入；已被压缩/摘要化则放行重调——压缩后重调是正确恢复动作）

### Changed
- 技能名统一：协调技能步骤表/委派清单/Task 示例、backend-workflow 层级清单/路由表/检查表的全部可执行位点裸名 → `thirdnet-fullstack:` 前缀名（修复「裸名调用 → 钩子误拦 → 重调 → 重复注入」链路）；Write|Edit 合规钩子判定逻辑明确「裸名与前缀名视为同一技能」
- 清理 15 处指向 `*/SKILL.md` 的 markdown 直链（协调技能 ×2、doc-generator 表格 ×6、net-auth ×1、references 回链 ×8——含 design-apple ×4、fullstack-review ×3）为文字指引

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.52.0 → 2.53.0（描述补 Read 拦截/重复守卫）；marketplace `metadata.version` 0.75.0 → 0.76.0；协调技能 frontmatter → 2.53.0；`README.md` 钩子章节更新。

## 2.52.0 - 2026-11-19

### Added
**新技能 `skills/token-usage-analysis/`（v1.0.0，工具组）**：当前会话 Token 消耗统计分析——查询整个上下文窗口全部上下文的分类占比、子代理全部消耗，诊断消耗原因并给出节省 Token 的优化建议：

- **报告获取降级级联**（用户决策）：a) 用户已附报告直接分析 → b) 支持 `/context` 的环境（Claude Code 等）请用户执行并粘贴 → c) ZCode 备选自动路径（解析 `~/.zcode/cli/rollout/model-io-<sessionId>.jsonl`，自动定位当前会话）→ d) 其他环境本地日志同理（Claude `~/.claude/projects/` transcript 基础统计）→ e) 均不可得时询问用户提供（附最小数据要素）
- **统计脚本 `scripts/analyze_token_usage.py`**（仅 Python 标准库，无 pip 依赖）：流式解析 rollout 增量日志——按 `messageOffset`/`messagesKind`（full/delta）跨行重组完整对话历史，并按 `querySource` 众数识别主流对话流、把辅助调用（如 `session_title` 会话标题生成，自带独立小上下文快照）单列不污染主对话重组；usage 取 `response.usage`（精确数值）；分类占比（System prompt / 内置工具 / MCP 按服务器分组 / 消息按角色×类型含 reasoning 块）以字符启发式估算后按精确 `inputTokens` 等比校准（合计 100%）；子代理经 `~/.zcode/cli/agents/<sessionId>/agent_*/metadata.json` 全量关联并逐个 + 合计
- **两个统计口径分开呈现**：当前窗口占用（末次调用 input+output，/context 等价）与累计消耗（全部调用逐行累加，缓存读单列）；ZCode `inputTokens` 含缓存读、Claude `input_tokens` 不含，脚本分口径处理并在报告中警告不要交叉换算
- **知识库 `references/`**：`context-report-guide.md`（统一分类框架 + /context 输出结构 + 各来源归一化映射 + 最小数据要素与降级矩阵）、`optimization-guide.md`（六大分类「现象→原因→建议→预期节省」映射 + 累计/子代理诊断 + 建议绑定数据原则）
- 边界处理：rollout 留存策略（旧日志可能被清理）如实注明统计边界；会话/文件不存在给出可读提示；`--session`/`--file`/`--window`/`--top`/`--source`/`--transcript` 参数

### 版本同步
`plugin.json` 与 `marketplace.json` 条目 2.51.0 → 2.52.0（描述「28 个技能」→「29 个技能」并补「Token 统计分析」）；marketplace `metadata.version` 0.73.0 → 0.74.0；协调技能 `thirdnet-fullstack/SKILL.md` frontmatter `metadata.version` → 2.52.0，「自包含说明·工具与资产」补 `token-usage-analysis` 条目；`README.md` 版本行、技能清单 28→29、「工具」分组 2→3 个表格行、前置条件补 Python 3（仅标准库）；仓库根 `CLAUDE.md`「28 个」两处 → 29、「技能体系」标题与「工具（2）」→「工具（3）」追加技能名。

## 2.51.0 - 2026-11-19

### Changed
**全插件描述精简（去冗余，路由质量优先）**：对 description 层做统一瘦身——description 是技能路由的触发依据，只保留「何时用 + 全部触发关键词 + 一句权威定位」，砍掉实现细节枚举（目录/文件/参数/步骤清单，正文首节均已覆盖）；**全部触发词逐字保留，零丢失**（每个技能精简前后均盘点核对触发词清单）：

- **13 个技能 frontmatter description 精简**：thirdnet-digital-twin 946→347、e2e-test-generator 710→349、thirdnet-doc-generator 677→349、proto-workflow 671→331、net-auth 656→338、net-efcore-developer 655→341、net-api-developer 463→260、frontend-workflow 419→267、api-typescript-spec 397→280、thirdnet-mcp-setup 397→279、design-apple 351→276、vue-enum-dict 310→278、thirdnet-fullstack（协调技能）339→约 250（砍掉与正文「自包含说明」重复的自包含句与 CRUD 细节枚举，合并触发场景句）
- **plugin.json / marketplace.json 巨型描述 484→约 160 字符**：28 个技能逐一点名的堆砌清单改为按类别一句概括（定位 + 构成 + 子代理 + 三道钩子），语义无损
- **协调技能正文去重**：删除「派发前必须留在主上下文的工作」中冗余的「自包含确认」条目（4→3 条，对派发动作无指导意义）与「Prose 委派」节末重复的「自包含说明仍适用」引用块（「自包含说明」节为唯一权威定义，保留）
- **README.md**：版本号补齐至 2.51.0（上轮 2.50.0 漏更）
- 各技能 SKILL.md 正文一律未动（正文中句子级重复经扫描确认均为代码示例的正常复现，非冗余；子代理 agents/*.md 的自包含性为隔离上下文设计要求，不做精简）

## 2.50.0 - 2026-11-19

### Changed
**全插件深度一致性审查修复（1 项 P0 + 7 项 P1 + 14 项 P2 + 若干 P3）**：六个并行审查组对照协调技能基线核查全部 28 技能 + 2 子代理 + hooks，按严重度分级修复，消除最终用户在各主路径（新建项目/新增模块/新建微服务/数字孪生/收尾交付）上的执行卡点：

- **P0 `skills/admin-template-setup/`**：Admin 模板安装落点失控修复——新增「必须在 `frontend/` 目录内执行、项目名固定传 `web`（落地 `frontend/web/`）」落点约束（原 `my-admin` 示例与协调技能嵌套布局字面组合必然产出错误目录布局，且脱离 Stop 钩子 `frontend/` 检查范围）；`cd my-admin` → `cd frontend/web`；registry 硬编码占位化（唯一来源 internal-registry.md）；frontend-workflow 初始化表格同步传递落点约束
- **P1 DTO 端段命名统一（原三方分裂）**：协调技能类型映射表/代码示例、fullstack-review SKILL+review-rules 由无端段（`NoticeQueryMap`）改为权威源 net-api-developer 端段口径（`{Entity}{Action}{Endpoint}Map`，仅 DTOs/Shared 无端段），消除「按 net-api-developer 开发、按协调技能/审查规则打回」死循环；fullstack-review「已知歧义」补第 6 条；协调技能字段映射 `[JsonPropertyName]` 表述修正为「C# 属性直接 snake_case」
- **P1 `.claude-plugin/hooks/hooks.json`**：PostToolUse 前端策略工厂检查改五文件分离口径（原单文件 IXxxApi+Real+Mock 检查对每个合规新模块误报并诱导破坏文件分离）；Stop 后端门补模板/脚手架豁免 + block 文案路径全栈布局化；Stop 前端门小程序三件套改 `src/static/`；PostToolUse 后端门补 xmin/timestamptz 框架级循环与 `[DbBulk]` 白名单；PreToolUse 前端门补 design-apple（.scss/.css/styles/ 时必须）
- **P1 EF 迁移口径统一**：net-efcore「迁移命令」与 dbcontext-and-queries「迁移自动应用」统一为「`migrations add` 手动执行、`database update` 由启动 InitializeDatabasesAsync 自动应用」；「迁移文件仅用户要求时创建」改「新模块新增实体默认创建、破坏性迁移（expand/contract）须确认」
- **P1 CacheDbContext 连接串**：net-microservice-generator 由框架库 DefaultConnectionString 改为 Admin 业务库连接串（与 ServiceDbContext 共用 ConnectionString——原口径使 Service 内 admin.* 缓存回退查询不可达）；Startup 示例补 IOperatorContext 接口转发与 AddRedisExtensionService 先序注册；连接串表格拆分；「与 Admin 的区别」同步修正
- **P1 CRUD 页面拆分规则冲突**：vue-best-practices 补 ThirdNet 适用范围注记（Admin 模板 CRUD 页以 admin-template-setup 单文件 + useCrudTable 模式为准，拆分规则适用于非模板项目/复杂自研页面）
- **P1 digital-twin 扁平残留**：dynamic-data-api.md Admin 宿主场景「③④⑤ 按 manager/ 嵌套」改全扁平（含 §10a）；evals.json 同步 5 处旧路径；SKILL.md 补 PreToolUse 钩子前置技能调用提示 + 端口括注（独立 3000/宿主 3009）
- **P2/P3（择要）**：小程序 changelog 三件套 `src/static/` 全线统一（frontend-workflow 三个 references + hooks）；project-spec-template 移动端版本表删 Vue Router/Axios（改 pages.json + uni.request）；net-auth 补 admin_roles claim 映射说明 + 权限特例四项（kick/info/clear/view-key）+ 加密触发词；framework-pipeline「双层认证」→ 三层（含 API Key）；net-background-job 缓存域 Singleton 澄清 + Task/Job/Worker 命名约定对齐钩子；backend-workflow `.Admin.Cache` → `Tools/{ProjectName}.Cache`、`NoticeService` → `NoticeManagerService`、plan.md 模板说明；di-pipeline SysUserManagerService 统一 + ApiKey 注册行 + Redis 注册顺序注记；net-enum-dict 端集合补 Cockpit/Shared；spec/changelog 模板路由示例四段式补端段；bulk-operations 示例命名规范化（UserModel/t_sys_user/snake_case）；postgres 保留字 `order` → `order_`；fullstack-review 权限 action 补 list/add + module 口径统一 + postgres-best-practices 来源断链修复 + scope 扫描路径 `frontend/*/src/` + Stop Hook 触发条件转述更正；e2e verification py_compile 命令修正 + discovery 移动端组件库中性化 + 测试文件名统一 test_s<N>_* + __pycache__ 清理 + config.py 凭据入库提醒；api-typescript-spec auth-module.md 删 manager/ 分组残留；crud 指南导入路径改 `@/api/types`；frontend-design React/Motion 残留清理 + 与 design-apple 分工话术统一（design-apple=强制落地规范）+ 移动端（uni-app+Vant）适配注记；vue-jsx reference/ → references/ + 触发边界注记；create-adaptable-composable 改用 Vue 内置 MaybeRef 导出；thirdnet-mcp-setup 补 SVN svn:ignore 分支；template-upgrade references 版本口径修正；md-to-word 补 thirdnet-doc-generator 上游引用；frontend-workflow e2e-test-index 重排 + 引用 e2e-test-generator + Three.js 豁免注记 + 保护目录表述修正；协调技能 marketplace.json 路径措辞、产出文件表补 src/ 前缀、后端派发示例项目名参数化 + URL 全前缀；子代理速记修正（backend 权限 action 全集、frontend src/api 路径）

## 2.49.0 - 2026-11-19

### Changed
**全库一致性审查修复（29 项）**：对全部 28 个技能、子代理、hooks、README/CLAUDE.md 做机械检查（链接/引用/版本/行尾）+ 双组语义审查（描述准确性、跨技能规则冲突、正文内部矛盾），按批准清单修复：

- **`skills/frontend-workflow/`（2.5.0 → 2.6.0）**
  - 修正 uniapp 官方模板产物结构认知：`uni-preset-vue#vite-ts` 的 `manifest.json`/`pages.json`/`static/` 均在 **`src/` 下**——工程骨架硬门槛、项目结构图、强制文件路径表（`src/static/...`）全部改 src/ 口径（原"项目根"口径会误杀合规工程、陷入重建死循环）
  - 新增**组件双端策略**（用户决策）：**Vant 4 仅支持 H5、无法编译进微信小程序**——H5 端 Vant 4（`#ifdef H5`）、小程序端 `@vant/weapp`（easycom + `#ifdef MP-WEIXIN`）、跨端 UI 优先 uni 内置组件；初始化命令补双端组件安装与 easycom 配置；HelpBubble 移动端改 `uni.showModal` 跨端实现
  - "19 个模块"口径修正为"19 个 API 模块（页面清单见 admin-template-setup）"；registry 地址占位化（唯一来源 internal-registry.md）
- **`skills/api-typescript-spec/`（2.4.0 → 2.5.0）**
  - **URL 命名统一为后端端点模板口径（用户决策）**：详情 `GET /{module}/{id}`、删除 `POST /{module}/delete/{id}`（原 `/detail`、`/delete` 与后端 `[HttpGet("{id}")]`/`[HttpPost("delete/{id}")]` 形状不一致会 404），补 `delete-batch` 行；order 示例（契约签名/Real/Mock）同步
  - `API_BASE_URL` 默认 `'/api'` → `''`（消除 baseURL+url 双前缀 `/api/api/...` 隐患，与 digital-twin 范例 config 一致）
  - 触发词删裸 `manager/app/cockpit/third`（过宽误触发）
  - `adapter-implementation.md`：UniAdapter 401 直跳登录标注为**简化示例**（生产走 refreshToken + `skipAuthRefresh`，以 auth-module.md 为准）；场景 B 标注为特殊场景（默认 uniapp 工程一律场景 A 双端 UniAdapter）
- **`agents/frontend-developer.md`**：删除与权威规范矛盾的"API 层按端分目录"速记（会导致子代理产出错误目录），改为"工程即端（扁平）"+ 官方五端（Manager/App/Cockpit/Third + Shared）；URL 速记同步 /{id} 口径
- **协调技能 `thirdnet-fullstack/SKILL.md`**：字典动态获取 URL 修正为权威口径 `GET /api/manager/dict/options/{dict_type}`（原 `/dict/type/{dict_type}/data` 为虚构路径）；派发示例与 RBAC 桥接表述同步 /{id} 口径；自包含说明补漏 4 技能（thirdnet-template-upgrade/thirdnet-mcp-setup/md-to-word/thirdnet-digital-twin）；npm registry 地址占位化
- **`skills/fullstack-review/`（1.2.0 → 1.2.1）**：URL 路由表述同步 /{id} 口径；全量扫描路径 `frontend/src/` → `frontend/*/src/`
- **`skills/backend-workflow/`（1.3.0 → 1.3.1）**：plan/changelog/spec 路径统一为 `backend/{ProjectName}.Admin/` 内（原"开发阶段"表 `backend/` 直下写法与结构树、Stop Hook 检测路径矛盾）；NuGet registry 地址占位化
- **`skills/admin-template-setup/`（1.3.0 → 1.3.1）**：保护范围枚举补 API Key/动作列表（原"接口列表"与页面清单术语不一致）；`frontend-template-structure.md` 的 `mock/api/manager/`、`mock/data/manager/` 改扁平（与全插件"工程内扁平"口径一致）
- **`skills/frontend-design/`（补 version 1.0.0，license 改 MIT）+ `skills/design-apple/`（1.1.0 → 1.1.1）**：新增视觉规则**冲突裁决**——design-apple 为所有工程强制默认视觉规范，frontend-design 仅作创意探索参考（偏离须记录 spec 并经用户确认）；frontend-design 触发示例 React → Vue（与插件"前端统一 Vue 栈"总则一致）
- **`skills/net-auth/`（1.0.1 → 1.0.2）**：JWT 角色 claim 统一为 `admin_roles`（SKILL.md 一处 + rbac-flow.md 三处原用 `role_keys`，与 Claims 构造矛盾）
- **`skills/net-cache-use/`（1.0.1 → 1.0.2）**：TTL 参数组移除 `RemoveSingle`（其签名无 TTL 参数）；`admin-cache-domains.md` 相对链接层级修正（`../` → `../../`）
- **`skills/net-efcore-developer/`（1.2.1 → 1.2.2）**：批量操作示例 `User`→`UserModel`、`"users"`→`"t_sys_user"`（符自身命名规范）
- **`skills/proto-workflow/`（1.3.0 → 1.3.1）**：交付校验"三个确认门（A/B/C）"改"六个确认门（A–F）中涉及项"（与六门模型一致）
- **`skills/vue-enum-dict/`（1.0.1 → 1.0.2）**：两处标签内部 HTML 注释移到标签外（原写法为非法 Vue 模板语法，照抄会编译报错）
- **`skills/thirdnet-digital-twin/`（2.32.0 → 2.32.1）**：主题 token 文件计数 4 → 3（实际 cyber/night-realistic/realistic）
- **`skills/md-to-word/`（0.1.0 → 0.1.1）**：依赖安装命令补 Pillow（与前置条件三依赖一致）
- **`README.md`**：版本 2.16.0 → 2.49.0、marketplace v0.53.0 → v0.71.0；技能清单 24 → 28（补 e2e-test-generator / thirdnet-digital-twin / proto-workflow / thirdnet-mcp-setup 条目与"测试/数字孪生/原型同步"分组）；前端技术栈补双端组件库表述
- **`CLAUDE.md`（仓库根）**：插件版本 v2.26.0 → v2.49.0
- **`.gitattributes`（仓库根，新增）**：`* text=auto eol=lf` 统一行尾——根治源码（CRLF 为主）与安装缓存（LF）的全量假差异；存量文件需单独执行一次 `git add --renormalize .` 提交

### 版本同步
- `plugin.json` / 协调技能 `thirdnet-fullstack/SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.48.0 → 2.49.0`；marketplace 顶层 `metadata.version` 不变（`0.71.0`，本次为技能内容修正、非 marketplace 级变更）。
- 子技能 bump：`frontend-workflow` `2.5.0 → 2.6.0`、`api-typescript-spec` `2.4.0 → 2.5.0`（行为口径变化，minor）；`fullstack-review`/`backend-workflow`/`admin-template-setup`/`design-apple`/`net-auth`/`net-cache-use`/`proto-workflow`/`net-efcore-developer`/`vue-enum-dict`/`thirdnet-digital-twin`/`md-to-word` patch +1；`frontend-design` 补 `version: 1.0.0`。
- `hooks.json` 不变。

## 2.48.0 - 2026-11-19

### Changed
- **`skills/frontend-workflow/`（2.4.0 → 2.5.0）新增「平台技术栈分工总则（强制）」并修复小程序初始化流程缺口**：此前「小程序 = uniapp」仅出现在前置判断表的说明列与技术栈表中（描述性），而可执行的初始化步骤 3 写的是"使用 Vite 创建 Vue 3 + TypeScript 项目"，且无 uniapp 专属创建命令、路由表含误导性的 vue-router 行、校验清单无骨架硬门槛——实际执行中会生成非 uniapp 的普通 Vue 工程。本次修复：
  - **新增「平台技术栈分工总则（强制）」章节**：三端固定映射（微信小程序/C 端移动 → **uniapp + Vant**；管理后台/用户 Web → **thirdnet Vue 栈**（create-thirdnet-admin 模板 + Element Plus）；后端 API → **.NET 10** 由 backend-workflow 负责），框架不进入需求澄清议题；禁止项明确（小程序禁原生/Taro/mpvue/Remax、Admin 禁 `npm create vite` 手动搭建、所有前端工程禁 React/Angular）。frontmatter `description` 同步写入该分工（强化触发信号）。
  - **初始化步骤 3 指令化**：小程序工程写死 `npx degit dcloudio/uni-preset-vue#vite-ts frontend/minigram`（degit 不可达退回 `git clone -b vite-ts`；团队私有 uniapp 模板优先）+ `npm i vant`，明确禁止 `npm create vite` 建普通 Vue 工程再改造；Admin/Web 工程显式改走 `admin-template-setup`。
  - **技能路由表**：vue-router 行标注"仅 Web 工程"，表后新增「小程序路由例外」注（uniapp 无 `src/router/`、禁 vue-router、路由走 `pages.json` + `uni.navigateTo`）；技能调用检查清单同步。
  - **澄清规则**新增第 6 条：框架选型不在澄清范围，平台确认后直接**声明**固定框架，不提供"原生小程序/Taro"选项。
  - **技术栈表**：移动端行改为"移动端 / 微信小程序（强制 uniapp）"并注明双端请求统一走 `adapter.uni.ts`；移动端要点行加禁止项。
  - **校验清单**：移动端额外检查新增**工程骨架硬门槛**（`manifest.json` + `pages.json` + `@dcloudio/uni-app` 依赖，缺任一停止交付、按模板重建）与"未使用 vue-router"；文件结构检查项注明 `router/` 仅 Web 工程。
  - **项目结构树**：minigram 补 `manifest.json` / `pages.json` 两个 uniapp 标志文件与"无 router/"说明。
- **协调技能 `thirdnet-fullstack/SKILL.md`**：全新项目创建路径第 4 步"用户端小程序"补强制框架与模板来源（官方 `uni-preset-vue#vite-ts`），指向 frontend-workflow「平台技术栈分工总则」。
- **`skills/vue-router-best-practices/`（1.0.0 → 1.0.1）**：frontmatter `description` 与正文顶部新增适用范围——仅 Web 工程（有 `src/router/`）；uniapp 小程序工程禁 vue-router（`pages.json` + uni API），无 `src/router/` 时本技能直接跳过。

### 版本同步
- `plugin.json` / 协调技能 `thirdnet-fullstack/SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.47.0 → 2.48.0`；`marketplace.json` 顶层 `metadata.version` 不变（`0.71.0`，本次为技能规范强化、非 marketplace 级变更）。
- 子技能 bump：`frontend-workflow` `2.4.0 → 2.5.0`、`vue-router-best-practices` `1.0.0 → 1.0.1`。
- `hooks.json` 不变。

## 2.47.0 - 2026-08-11

### Changed
- **`skills/proto-workflow/`（1.2.0 → 1.3.0）新增「并行原型功能分支 + 选择性合并到主干」能力**：原模型是单 `.Proto` 分支 + 门 C 整体合并（`svn merge .Proto` 全量带进 main），无法支持「多个功能在原型上并行开发、一个完成合并主干、另一个暂不合并」——只要 A、B 都在同一个 `.Proto` 上提交过，门 C 一执行 A、B 必然一起进 main。本次采用**方案 A1（功能分支基于 `.Proto` 派生、完成后直接合并到 main、`.Proto` 退化为纯基线镜像）**——`svn merge .Proto.{Feature}` 到 main 只带该功能、不带其它，是 SVN 下实现选择性合并最稳妥的方式（靠物理分支隔离，而非靠人脑记 revision）。
  - **新增三个确认门 D / E / F**：门 D（基于原型分支创建原型功能分支，技能执行 `svn copy .Proto → .Proto.{Feature}`）；门 E（原型功能分支合并到主干，选择性，技能执行 `svn merge .Proto.{Feature}` 到 main、非提交）；门 F（原型分支同步到原型功能分支，基线回灌，技能执行 `svn merge .Proto` 到 `.Proto.{Feature}`、非提交）。门 D 的 `svn copy` 经确认由技能执行（同门 A）；门 E/F 的 `svn merge` 非提交，提交交用户手动。原有门 A/B/C 单功能迭代流程**完全保留、向后兼容**。
  - **`.Proto` 角色收敛为纯基线镜像**：自身不攒任何功能代码、永远干净，只从 main 同步进来作功能分支派生起点；功能合并走门 E 直接到 main、不经 `.Proto`，避免 `.Proto` 同时当基线+暂存区导致的三级 mergeinfo 纠缠。
  - **分支命名约定**：原型功能分支 `{Project}.Proto.{Feature}`（`{Feature}` PascalCase，如 `Park.Proto.Alarm`、`Park.Proto.Map`）；合并进 main 并验证后可删除（与 `.Proto` 长期存在不同）。
  - **新增「并行功能分支生命周期」工作流**（SKILL.md）：以用户验证过的 7 步流程为骨架——① 门 B 建/刷新基线 → ② 门 D 派生 .Proto.Alarm / .Proto.Map → ③ 各分支做 Mock 原型 → ④ 门 E 合并 Alarm 到 main（只带 Alarm）→ ⑤ main 上做 Alarm 真实实现 → ⑥ 门 B 回灌基线 + 门 F 把基线喂给 Map（**关键纪律：Map 合并主干前必走此步，否则共享脚手架冲突**）→ ⑦ 门 E 合并 Map 到 main。
  - **关键规则补三条**：功能分支是选择性合并的单位；功能分支合并主干前必须先经门 F 同步基线（否则 `src/router/index.ts` 路由表、`src/api/modules/index.ts` 工厂注册必冲突）；功能分支可删除、`.Proto` 不可。
  - **`references/svn-commands.md`**：路径约定补 `.Proto.{Feature}` 仓库路径与 `{wcProtoFeat}` 工作副本；命令总表补三行（建功能分支门 D / 合并功能分支→main 门 E / 同步 .Proto→功能分支 门 F）；新增三节执行细节（确切命令 + 冲突检测 + 用户手动 commit 模板）；提交信息模板补三行。
  - **`references/checklists.md`**：新增「功能分支预检清单」——门 F 前（`.Proto` 已先经门 B 新鲜、`{wcProtoFeat}` 干净、预警共享脚手架冲突）、门 E 前（已先经门 F 同步基线且冲突已解决、选择性正确只带目标功能）；冲突处理清单补门 F 必查项（路由表 + 工厂注册）与门 E/F 的 commit 命令。
  - **`SKILL.md` frontmatter `description`** 补并行功能分支与选择性合并能力 + 触发词（基于原型分支创建原型功能分支 / 原型功能分支合并到主干 / 把原型分支同步到原型功能分支 / 并行原型 / 选择性合并）；迭代参数表补 `{Feature}` / `{wcProtoFeat}`；分支模型表补原型功能分支行；确认门清单由三道扩为六道（A/B/C + D/E/F）；交付校验清单补并行场景两条（门 E 前已先经门 F、门 E 选择性正确）。
  - **协调技能 `thirdnet-fullstack/SKILL.md`** 路由表触发场景与自包含说明同步：`proto-workflow` 描述由「三确认门」改为「六确认门」、补「支持 `.Proto.{Feature}` 并行功能分支与选择性合并」。
- **设计决策对比（备查）**：评估过方案 B（单一 .Proto + `svn merge -c` 按 revision 摘选，revision 归属易错、共享脚手架提交难拆分）、方案 C（功能分支直接从 main 派生，颠覆 `.Proto` 原型主阵地设计）、方案 A2（featA→.Proto→main 两段合并，`.Proto` 角色混乱 + 三级 mergeinfo 纠缠），均否决；方案 A1（featA→main 直接合并、`.Proto` 纯基线）以「角色最内聚、mergeinfo 最简单、选择性最可靠」胜出。

### 版本同步
- `plugin.json` / 协调技能 `thirdnet-fullstack/SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.46.0 → 2.47.0`；`marketplace.json` 顶层 `metadata.version` 由 `0.70.0 → 0.71.0`（proto-workflow 分支模型从两层扩为三层、新增并行功能分支选择性合并，是分支模型的规范级扩展，视为重大变更故 bump 顶层）。
- 子技能 bump：`proto-workflow` `1.2.0 → 1.3.0`。
- `hooks.json` 不变——proto-workflow 走 Bash 执行 SVN，不落 Pre/PostToolUse 合规门（与历次 proto-workflow 变更一致）。

## 2.46.0 - 2026-08-11

### Changed
- **端类型命名规范收敛为「官方命名端」固定中英文对照，Cockpit 升为官方命名端**：原规范里 App 端中文叫法不统一（「C 端应用」「应用端」「用户端」混用），且 `Cockpit`（驾驶舱）只是「自定义扩展端」举例（2.43.0 明确写过「`cockpit` 不进默认集合」）、没有正式命名地位。本次把命名规范收敛为：**官方命名端 管理端 `Manager` / 用户端 `App` / 驾驶舱 `Cockpit`（按需）/ 第三方 `Third`**，跨端共用放 `Shared/`，其他端根据项目需要命名（如 `OpenAPI`、`Iot`）。其中 Manager/App/Third 仍是常见默认端，**Cockpit 同为官方命名端但保持按需创建**（项目有数据可视化/大屏需求时才建 `Controllers/Cockpit/`）——不进默认脚手架。英文端段代码（`Manager`/`App`/`Cockpit`/`Third`）不变，变的是中文叫法、Cockpit 的命名地位、以及各处对照表。
  - **`net-api-developer`（1.3.0 → 1.4.0，权威源）**：frontmatter 描述、节标题、散文（App 统一「用户端」、Cockpit 加入并标「按需」）、目录树（Controllers/Services/DTOs 三层均加 `Cockpit/` 行）、类名后缀表（Controller/Service/DTO 示例补 `ParkCockpitController`/`ParkCockpitService`/`ParkItemCockpitMap`）、开放集合条款（Cockpit 从「扩展示例」移入「官方命名端」）、命名↔文件夹↔路由对照表（新增 Cockpit 行：`api/cockpit/...`）、路由模式（端标识加 cockpit）、DTO 命名约定、Service 模板、DI 注册、审查清单——逐处对齐。`references/controller-service-examples.md` 顶部说明同步。
  - **后端镜像技能对齐**：`backend-workflow`（项目结构注释、功能开发流 DTOs/Services/Controllers 路径、代码规范检查项、速查表 DTO 命名 + 端类型分层两行）、`net-microservice-generator`（脚手架注释「四端子目录」→「官方命名端子目录」并列入 Cockpit）、`agents/backend-developer.md`（DTO 命名速记 `{Endpoint}` 集合）。
  - **审查规则对齐**：`fullstack-review/references/review-rules.md`（A1 Controller 命名规则端集合 + 正则 `*(Manager\|App\|Cockpit\|Third)Controller`、Controller 分目录规则）、`scope-and-vcs.md`（后端 8 件套路径 `Controllers/{Manager,App,Cockpit,Third}/`）。
  - **前端词汇表对齐（结构不动，仅叫法/对照表）**：`api-typescript-spec`——frontmatter 触发词补 `cockpit/驾驶舱/用户端/frontend/cockpit`；「工程↔端↔URL 前缀」对照表 App 行标「用户端」、新增 `frontend/cockpit/`（驾驶舱，按需）行；URL 命名 `{endpoint}` 说明补 `驾驶舱工程=cockpit`；各端 URL 前缀小节把 Cockpit 从「扩展端」拆为独立的「驾驶舱工程（按需）」行，「扩展端」只留 `openapi/iot` 等真正项目自定义端。前端「按工程分端、工程内 `api/` 扁平」**不变**。
  - 不改：`thirdnet-fullstack` 协调技能、`fullstack-review/SKILL.md`、`admin-module-mapping.md`、`auth-module.md` 等仅引用权威源或纯 Manager 示例的文件（已核对无「应用端/C 端」陈旧叫法、无待补 Cockpit 的端枚举）。

### 版本同步
- `plugin.json` / 协调技能 `thirdnet-fullstack/SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.45.0 → 2.46.0`；`marketplace.json` 顶层 `metadata.version` 由 `0.69.0 → 0.70.0`（端类型命名规范是跨技能的规范级变更，bump 顶层）。
- 子技能 bump：`net-api-developer` 1.3.0→1.4.0（权威源有实质改）；其余子技能内容无实质改不动。

## 2.45.0 - 2026-08-11

### Changed
- **端类型目录分组回归后端专属——前端按工程分端、`api/` 与 `mock/` 扁平化**：2.43.0 把「端类型目录分组（manager/app/third/shared）」从前端贯穿到后端，使前端 `api/`、`mock/` 也按端建子文件夹。但前端本就**按工程分端**（`frontend/web/` = 管理后台、`frontend/minigram/` = 小程序），工程本身即端，工程内再按端建 `{endpoint}/` 子层等于二次分端、属冗余。事实上 admin 模板真实产物本就是扁平的，2.43.0 反而把它标成「待对齐历史遗留」——技能与模板脱节。本次让技能回归现实：**端类型目录命名规范只属于后端（单库多端、按端分目录做字段越权隔离）；前端工程内 `api/` 与 `mock/` 扁平，不再按端分组**。URL 前缀（`/api/manager/...`、`/api/app/...`）仍保留，成为**工程级常量**（由工程所属端决定），而非模块级变量。极少数「单前端工程承载多端」的案例（如 protohub = app+manager）作为**例外**可选按端建子文件夹，但规范默认扁平。
  - **`api-typescript-spec`（2.3.0 → 2.4.0，主重写）**：删除整节「端类型与目录映射」，替换为「前端按工程分端（目录扁平）」——工程↔端对照（web=manager、minigram=app）、URL 前缀由工程决定、多端工程为例外；删除前端 `Endpoint` TS 类型与「DTO 归属规则」「单端项目可折叠」两节；5 文件示例全部扁平化（`api/types/app/order.ts`→`api/types/order.ts` 等，import 同步）、`types/shared/{common,enums}` 提到 `types/` 根；URL 示例保留 `/api/app/order/list`（注明 app 段是工程所属端、非目录）。references：`adapter-implementation.md` `shared/common`→`common`；`mock-stripping.md` 删「与端类型正交」表述改为「工程内扁平、任何模块放 mock/data/ 即覆盖」；`auth-module.md` 路径去 manager 段、删「待对齐历史遗留」措辞。
  - **`net-api-developer`（保留后端分组、重映射对照）**：后端 Controller/Service/DTO 按 Manager/App/Third/Shared 分目录的整套逻辑**完全保留**（单库多端的字段越权隔离不能丢）；重写「前后端对照」表——前端列去端段（`api/interfaces/manager/user.ts`→`api/interfaces/user.ts`）、删「跨端共用」行，表头改为「后端单库按端分目录 vs 前端按工程分端，对照关系是工程↔端而非逐层目录镜像」。
  - **前端下游全面扁平化**：`thirdnet-fullstack` 协调技能前端阶段步骤表 5 文件去端段、对齐说明改为「前端按工程分端、工程内扁平」；`frontend-workflow` 目录树 + 检查项扁平；`admin-template-setup` + `frontend-template-structure`/`crud-page-development-guide` 两 references 反转「扁平=待对齐历史遗留」为正面陈述（扁平是标准）；`fullstack-review` SKILL.md 模块推断 + `scope-and-vcs.md` 路径表/5 类契约清单 + `review-rules.md` B1 5 文件检查扁平化、删「DTO 端归属不重复」检查；`proto-workflow` SKILL.md + `svn-commands`/`checklists` 冲突热点改为「默认扁平、多端工程例外」。
  - **数字孪生资产迁移**：`thirdnet-digital-twin`（2.31.0 → 2.32.0）移动 3 个打包资产出 manager/ 子层（`assets/api/{interfaces,modules,mock/api}/manager/digital-twin.ts`→去 manager 段），内部相互 import 同步；`GlobalTwin.vue` import、`generate_data.py` 输出路径（`src/mock/data/manager/digital-twin.ts`→`src/mock/data/digital-twin.ts`）、SKILL.md 与 dynamic-data-api/park-scene-impl/park-spec 三 references 路径同步。
  - **钩子**：`hooks.json` PostToolUse「API 策略工厂架构检查」第 4 条 Mock 数据路径 `src/mock/data/{endpoint}/{module}.ts` → `src/mock/data/{module}.ts`；三件检查（IXxxApi/Real+Mock/createXxxApi）端无关、保持；PreToolUse 触发匹配不变。
  - **遗留清理**：`vue-enum-dict`（1.0.0 → 1.0.1）两处示例 import `@/api/modules/manager/dict` → `@/api/modules/dict`（2.43.0 端类型扫描遗漏的陈旧路径，本次一并修正）。

### 版本同步
- `plugin.json` / 协调技能 `thirdnet-fullstack/SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.44.0 → 2.45.0`；`marketplace.json` 顶层 `metadata.version` 由 `0.68.0 → 0.69.0`（端类型目录分组回归后端专属是贯穿前后端生成代码的规范级变更，视为重大变更故 bump 顶层）。
- 子技能 bump：`api-typescript-spec` 2.3.0→2.4.0、`thirdnet-digital-twin` 2.31.0→2.32.0、`vue-enum-dict` 1.0.0→1.0.1。

## 2.44.0 - 2026-08-11

### Changed
- **`skills/e2e-test-generator/`（0.3.0 → 0.4.0）修复「生成的测试与真实 UI 对不上、跑不过、要反复手工调数据」**：根因是技能被刻意设计成「生成机只读源码、绝不碰真实 UI」——selector/label 全从 `.vue` 源码推断，唯一会碰 DOM 的「可选冒烟」是 opt-in 且默认关闭，技能甚至把首次真跑的失败预先命名为「校准点」甩给执行者。同时 Phase 0 明确不问 URL/账密，`config.py` 用编造的占位值 `admin/admin@123`。两处叠加导致交付的套件从未对真实 DOM 验证过。本次翻转默认行为为「可达就连、连上就强制自检自修；不可达才显式降级标注 UNVERIFIED」，并把环境信息列为 Phase 0 必问项。
  - **`SKILL.md` 阶段 0**：问题清单从 4 项扩到含「测试环境地址（Web/移动端 URL）」「各角色账密（超管 + 每个 scoped 角色，未提供则主动追问、绝不编造）」「环境此刻是否可达」；改写根因文案「默认不连接…真实 URL 留到运行阶段」→「默认尝试连接做活校准；不可达才降级并显式标注 UNVERIFIED」。
  - **`SKILL.md` 两个阶段节**：把「生成 vs 运行 / 生成阶段绝不连接」改写为「生成阶段默认就连真实 UI 自检；源码推断只是草稿，真实 DOM 才是 selector/label 的最终事实来源」。
  - **`SKILL.md` 阶段 4 重构为「静态(4a) → 活校准门(4b) → 降级分支(4c) → 交付(4d)」**：4b 环境可达时**强制**跑 `lib/calibrate.py` 比对真实 DOM、据 `reports/calibration.md` 修 `selectors.py`（修代码不削弱测试）、循环至全绿，给出最小通过线（登录/菜单进模块/弹窗打开/label 命中/列头读到）；4c 不可达时在 README 与 TEST_PLAN 顶部贴 `⚠️ UNVERIFIED` 标注 + 复验步骤。
  - **`references/verification.md` 大改**：原「§2 可选冒烟（默认不做）」→「§2 活校准门（可达即强制）」，含探针用法、修代码 vs 削弱测试的纪律、最小通过线、§2.3 降级分支的 UNVERIFIED 标注规范；§3 校准点语气从「首次会坏，认了」改为「换环境复跑时优先关注」；输出形态树与参考索引同步。
  - **新增 `assets/lib-skeletons/calibrate.py.tpl` 活校准探针**（通用层，按原样拷贝）：复用 `harness.Harness` + `sessions.get_web` + `web_crud`/`web_login` 原子，纯 UI 守铁律；逐项验登录页 placeholder/按钮文案、侧边栏菜单导航、新增弹窗 + 表单 label、列表列头；产出 `reports/calibration.md`（每条 ✅/❌ + 未命中项的 DOM 最近似文本）；退出码 0=全命中 / 1=有未命中。`selectors.py.tpl` 同步新增 `CALIBRATION_PLAN`（每模块期望 label/列头，留空退化为发现辅助）。
  - **`assets/lib-skeletons/config.py.tpl`**：注释从「localhost 惰性占位，真实地址由执行者提供」→「默认值来自阶段 0 用户输入；账密必须用真实值覆盖、绝不编造」。
  - **`references/discovery.md`**：反模式段新增首条「把源码读到的 selector/label 当最终事实」——明确源码推断是待 4b 校准的草稿，运行时现实只能靠真实 DOM 抓到。

### 版本同步
- `plugin.json` / 协调技能 `thirdnet-fullstack/SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.43.0 → 2.44.0`；`marketplace.json` 顶层 `metadata.version` 由 `0.67.0 → 0.68.0`（e2e 技能工作模型翻转：生成阶段默认连真实 UI 自检，属生成行为规范级变更，视为重大变更故 bump 顶层）。
- 子技能 bump：`e2e-test-generator` 0.3.0→0.4.0。

## 2.43.0 - 2026-08-10

### Changed
- **「端类型（terminal）目录分组」升级为贯穿前后端的一等、可扩展维度**：后端 `net-api-developer` 早已把 Controller/Service/DTO 按 Manager/App/Third 分目录（2.41.0 引入），但端集合写死「固定三选一」、DTO 树 Third/Shared 缺模块子层，前端 `api-typescript-spec` 仍是 app/manager 两端 + 扁平 types——前后端不对齐。现统一为：端类型集合**默认 manager/app/third + shared 桶（跨端共用 DTO 去重、无路由前缀），非封闭、可按项目扩展**（如 cockpit/openapi/iot）；前后端四桶一一对照。
  - **`api-typescript-spec`（2.2.3 → 2.3.0）**：新增「端类型与目录映射」主节——四桶定义、DTO 归属规则（单端 `types/{endpoint}/`、≥2 端共用 `types/shared/` 不复制）、单端项目可折叠端层（兼容现实单端项目）、**扩展机制**（新增端沿用同规则、cockpit 为例）；目录树 types/interfaces/modules/mock 全按端分层；全部示例 import 路径更新（`@/api/types/{endpoint}/{module}`、`@/api/types/shared/common`）；补 manager 完整示例 + third 简例；`Endpoint` 类型对齐后端语义（shared 无路由前缀）；兼容性段澄清「端类型（服务对象）vs 构建目标（web/mp-weixin）」正交。references：`mock-stripping.md` `miniapp` 笔误 → 四桶 + 端类型/构建目标澄清；`auth-module.md` 消解扁平 `interfaces/auth.ts` vs `modules/manager/auth.ts` 不对称（auth 归 manager 端、扁平结构标「待对齐历史遗留」、import 全改 manager/）；`adapter-implementation.md` `common` → `shared/common`。
  - **`net-api-developer`（1.2.0 → 1.3.0）**：端集合「固定三选一」→「默认三选一 + 可扩展」（Cockpit/OpenAPI/Iot 例，新增端同步前端）；修 DTO 树不对称（Third/Shared 补模块子层 `Third/System/`、`Shared/System/`）；新增「前后端四桶对照」表（前端 `api/{types,modules}/manager/` ↔ 后端 `Controllers/Manager/`+`DTOs/Manager/`，`types/shared/` ↔ `DTOs/Shared/`）；路由段端标识补可扩展。references `controller-service-examples.md` 顶部补扩展端同理。
  - **后端一致性打磨**：`net-microservice-generator`（1.1.1 → 1.2.0）脚手架树补「四端子目录由 net-api-developer 规定、按需创建」（仅 seed Manager 勿误读为完整布局）；`net-enum-dict`（1.0.0 → 1.1.0）§7 清单 `DTOs/*/` 通配 → 显式 `DTOs/{Endpoint}/<模块>/` + 端无关说明、规范化陈旧 `backend/src/` 路径；`backend-workflow`（1.2.0 → 1.3.0）速查「端类型分层」行补「默认三端 + 可扩展」+ 前端桥梁；`agents/backend-developer.md` DTO 命名速记补 `{Endpoint}` 段。
  - **前端下游全面同步**（泛化 `manager/` → `{endpoint}/`、补四端 + shared）：`thirdnet-fullstack`（5 文件表 types 行、manager 默认端注、四桶对照、同步清单加「端类型变更」项）；`frontend-workflow`（2.3.1 → 2.4.0，结构树/检查项四端）+ project-spec/page-spec 两模板；`fullstack-review`（1.1.0 → 1.2.0，5 类契约枚举 + B1 types 行 + 新增「DTO 端归属不重复」检查）+ review-rules + scope-and-vcs 模块推断；`thirdnet-digital-twin`（2.30.0 → 2.31.0，types 路径 `types/digital-twin.ts` → `types/manager/digital-twin.ts`、驾驶舱沿用 manager 不变）+ dynamic-data-api/park-scene-impl/park-spec 三 references；`proto-workflow`（1.1.0 → 1.2.0，冲突热点四端）+ svn-commands/checklists 两 references；`admin-template-setup`（1.2.0 → 1.3.0，manager 端归属 + 扁平结构标「待对齐历史遗留」）+ frontend-template-structure/crud-page-development-guide 两 references；`agents/frontend-developer.md` 补端类型分组速记 + 前后端四桶对照。
  - **钩子**：`hooks.json` PostToolUse「API 策略工厂架构检查」第 4 条 Mock 数据路径 `src/mock/data/{模块名}/` → `src/mock/data/{endpoint}/{module}.ts`（endpoint ∈ manager/app/third/shared）；三件检查（IXxxApi/Real+Mock/createXxxApi）端无关、保持；PreToolUse 触发匹配（api/、mock/）不变。

### 版本同步
- `plugin.json` / 协调技能 `thirdnet-fullstack/SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.42.0 → 2.43.0`；`marketplace.json` 顶层 `metadata.version` 由 `0.66.0 → 0.67.0`（端类型目录分组是贯穿前后端生成代码的规范级变更，视为重大变更故 bump 顶层）。
- 子技能 bump：`api-typescript-spec` 2.2.3→2.3.0、`net-api-developer` 1.2.0→1.3.0、`net-microservice-generator` 1.1.1→1.2.0、`net-enum-dict` 1.0.0→1.1.0、`backend-workflow` 1.2.0→1.3.0、`frontend-workflow` 2.3.1→2.4.0、`fullstack-review` 1.1.0→1.2.0、`thirdnet-digital-twin` 2.30.0→2.31.0、`proto-workflow` 1.1.0→1.2.0、`admin-template-setup` 1.2.0→1.3.0。

### 注意
- **不改后端核心规则**：Controller/Service/DTO 已按端分（2.41.0），本次只开放端集合 + 打磨 + 前后端桥梁。
- **端无关层不动**：Models/EntityConfigurations/Cache 域/Jobs/Auth 基础设施保持共享。
- **`cockpit` 不进默认集合**：仅作「自定义扩展端」示例；数字孪生沿用 `manager` 端。
- **committed assets 不改**：`thirdnet-digital-twin` 的 `assets/api/types/digital-twin.ts` 仍扁平（interfaces/modules/mock asset 已在 manager/，半迁移态），按红线未动；SKILL/references 已说明拷贝时对齐到 `types/manager/` + import 路径。
- **不自动迁移既有项目**：前瞻规范；现存 `d:\Vibe\` 项目扁平 types 不动（经验证：protohub=app+manager 多端、企业=cockpit 扩展端、河北燃气/admin/dt-verify=单端折叠，新规范均能解释）。
- Admin 模板历史扁平 `api/interfaces/{module}.ts`、`api/types/{module}.ts` 标为「待对齐历史遗留」，新模块一律按端分层。

## 2.42.0 - 2026-08-10

### Changed
- **`skills/e2e-test-generator/` 生成「分阶段执行 + 阶段报告 + 决策门」的测试套件**：对应用户实测诉求——生成的 `run_all.py` 原先是单一串行循环、从头跑到尾、最后才出一份总报告，跑得久且中途无法介入。现改为分阶段执行：早反馈、早止损，每个阶段结束出报告，由人决定继续还是先排查。
  - **`assets/lib-skeletons/run_all.py.tpl`**：扁平 `TEST_MODULES` 列表 → 声明式 `STAGES`（`{name, modules}` 顺序即执行顺序）；`main()` 重写为「启动交互菜单（选运行模式：逐阶段确认/仅失败时暂停/一气跑完 + 选起始阶段）→ 逐阶段执行 → 每阶段写 `reports/stage_NN.md` + 覆写滚动 `reports/TEST_REPORT.md` → 按模式在阶段间 `input()` 决策门」；保留 `--skip-ready`；无 TTY 时菜单取默认不阻塞；续跑靠"启动选起始阶段"（前置主数据在 `run_state.json`），无需命令行参数。
  - **`assets/lib-skeletons/harness.py`**：`Findings` 加 `current_stage` 给捕获项盖阶段戳（被动监听在测试执行期间触发，能正确归阶段）；`TestRunner` 加 `set_stage` + 阶段感知 `run`（结果盖 `stage_idx/stage_name`）+ `write_stage_report`（阶段报告，返回是否有失败）+ 重构 `write_reports`（滚动总报告，按阶段分节，顶部总览）；报告产物从套件根/artifacts 迁到 `reports/`。
  - **`assets/lib-skeletons/config.py.tpl`**：新增 `REPORTS_DIR`（`<套件根>/reports`），`ensure_artifacts()` 建该目录（screenshots 仍归 `artifacts/`）。
  - **`assets/adapt-skeletons/test_template.py.tpl`**：注释说明用例所属阶段由 `run_all.py` 的 `STAGES` 编排、文件名建议带阶段前缀 `test_sN_*`。
  - **SKILL.md**：阶段 2 新增「划分测试阶段（提候选、让用户选）」——从候选方案库（按业务模块/按依赖层/按角色/按端/按测试类型）挑 2–3 个最贴合的用 `AskUserQuestion` 让用户选/组合，附四条好坏判据（独立报告性/依赖顺序/失败隔离/阶段数适中）；阶段 3 加「填入 STAGES + 阶段前缀命名」；新增「分阶段执行」小节（启动菜单 + 阶段报告 + 决策门）；输出形态树加 `reports/`、`artifacts/`；frontmatter `metadata.version` `0.2.0 → 0.3.0`。
  - **references/architecture.md**：`run_all.py` 行改「分阶段交互式运行器 + 阶段报告 + 滚动总报告」；新增「阶段化执行模型」小节（STAGES 机制 + 运行流程 + 为什么分阶段）。
  - **references/verification.md**：运行命令与产物路径更新（`reports/stage_NN.md` + 滚动 `TEST_REPORT.md` + `reports/findings.json`）。
  - **examples/worked-example.md**：run_all.py / harness.py 骨架映射行更新为分阶段交互式运行器 + 阶段感知报告。

### 版本同步
- `plugin.json` / 协调技能 `thirdnet-fullstack/SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.41.0 → 2.42.0`；`marketplace.json` 顶层 `metadata.version` 由 `0.65.0 → 0.66.0`（生成的测试运行行为跨所有套件实质变化，视为重大变更故 bump 顶层）。子技能 `e2e-test-generator` `0.2.0 → 0.3.0`。

### 注意
- 本次只改「运行阶段」行为，不动「生成阶段绝不连通待测系统」铁律；`state.py`/`sessions.py`/`data_factory.py.tpl` 及各 web/mobile adapt 原子未改（state 天然支持跨阶段，sessions 单进程内跨阶段复用）。
- Windows GBK 控制台：新增的 `run_all.py` 控制台输出一律用 ASCII 标记（`[阶段 N/M]`、`[Y/n]`、`>>>`），不用 `✓✗✅❌` 等 unicode 字形以免误报 exit 1；报告 `.md` 写文件用 utf-8 可保留 `✅/❌`。

## 2.41.0 - 2026-08-10

### Changed
- **端类型分层规范从 Controller 扩展到 Service / DTO（Manager / App / Third / Shared）**：原先只有 Controller 按端类型分目录 + 类名带端后缀，Service 扁平放 `Services/`、DTO 按业务模块放 `DTOs/System/`，导致同一模块多端代码混杂、字段易越权泄露。现统一为「**所有随端点变化的代码（Controller/Service/DTO）按 Manager/App/Third 分目录 + 类名带端后缀；跨端共用放 `Shared/`、类名无端后缀**」，命名、文件夹、URL 路由三者一一对齐。
  - **net-api-developer/SKILL.md**：原「Controllers 目录组织」节重写为「端类型分层组织（Manager/App/Third/Shared）」，含三层目录树、类名后缀规则表、**命名↔文件夹↔路由统一对照表**（以 User 模块示范 Manager/App/Third/Shared 四端如何对齐）、拆分原则（何时各端一份、何时放 Shared/）；DTO 命名表加端段 `{Entity}{Action}{Endpoint}Map`（共用无端段）；Service 模板/端点模板/DI 注册/顶部 AdminControllerBase 示例均改用 `XxxManagerService` + Manager 段 DTO；审查清单「Controller 按端类型分目录」泛化为端特定类（Controller/Service/DTO）三项（分目录、命名后缀、四处一致）；frontmatter `description` 同步。
  - **net-api-developer/references/controller-service-examples.md**：UserManagerController + SysUserService 示例整体改写为 Manager 端——命名空间 `...Controllers.Manager`/`...Services.Manager`/`...DTOs.Manager.System`、类名 `SysUserManagerService`、所有 DTO 加 Manager 段（`UserItemManagerMap` 等）、参考文件路径更新；补「缓存域端无关、不参与端划分」说明。
  - **backend-workflow/SKILL.md**：审查清单端类型项泛化；功能开发流程步骤 4-6（DTO/Service/Controller）补端目录/后缀/Shared 归属；项目结构注释标明三层内部按端分；速查表 DTO 命名行加端段并新增「端类型分层」行。
  - **端无关层不参与划分**：Models / EntityConfigurations / Cache 域 / Jobs / Auth 基础设施保持原目录，只有 Controller/Service/DTO 三层按端分。

### 版本同步
- `plugin.json` / 协调技能 `thirdnet-fullstack/SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.40.0 → 2.41.0`；`marketplace.json` 顶层 `metadata.version` 由 `0.64.0 → 0.65.0`（端类型分层是贯穿前后端生成代码的规范级变更，视为重大变更故 bump 顶层）。子技能 `net-api-developer` `1.1.1 → 1.2.0`、`backend-workflow` `1.1.1 → 1.2.0`。

### 注意（后续）
- 钩子 `hooks.json` 的 PostToolUse 后端规范告警**未新增**端类型目录校验（仍只查 GET/POST、Fluent API、单文件单类型、ProducesResponseType）；如需强制可在后续单独评估。
- 若实际 ThirdNet.Vibe 模板仍生成扁平 `Services/`、`DTOs/<Module>/`，需另开 `thirdnet-template-upgrade` 任务同步模板——本次只改技能文档（生成项目组织规范的权威来源）。

## 2.40.0 - 2026-08-09

### Changed
- **`skills/e2e-test-generator/` 定位重构——明确「离线生成、异地运行」模型**：把「生成阶段绝不连接目标系统」从隐性默认抬成显性铁律，对应用户四点诉求：① 基于**用户指定的代码库**生成；② 从代码库分析功能 / UI / 业务流程 / 权限等多维度；③ 真实地址 / 账号 / 密码**由运行时（执行者）提供**，生成阶段未知；④ **不要求生成机能连通目标系统**，测试代码后续放到可连通测试环境的机器上运行。
  - **SKILL.md**：frontmatter `description` **不动**（当前无连通性断言，加运行时细节会稀释触发短语）；引言点明「用户指定的代码库」；新增「两个阶段，两台机器（生成 vs 运行）」小节作为重构支点；阶段 0 删「后端可达吗」分支，改为确认代码库路径 + 输出位置 + 声明「生成阶段默认不连接待测系统」；阶段 1 显式列出分析维度（组件/UI 原子、字段 label、业务流与状态机、认证与权限/数据范围、移动端）；阶段 3「填上 URL/账号即可」→「留作环境变量占位，生成阶段不填真值」；阶段 4「技术栈可达则冒烟」降级为**可选冒烟**（用户主动 opt-in 才做，默认不做）；reference 索引「冒烟」→「可选冒烟」。
  - **references/verification.md**：L3 引言改为正向陈述「生成机不假设连通待测系统」；§2 标题「冒烟（开发栈可达时）」→「冒烟（可选 · 用户主动 opt-in 时）」，基调从「可达就做」改为「默认不做」；§4「环境诚实」去掉条件式「如果」，改为无条件陈述（诚实义务必须落地，不能又装回刚拆掉的分支）。
  - **assets/lib-skeletons/config.py.tpl**：仅注释强化（localhost/admin@123 是惰性占位、真实值运行时由执行者提供），**代码逻辑不动**。
  - **assets/adapt-skeletons/README.md.tpl**：「环境与安装」前加运行模型 callout（真实 URL/账号/密码由执行者运行时提供、在可连通机器上跑）。
  - **references/discovery.md**：补「只读代码，不连接、不启动、不探活待测系统」。
  - **evals/evals.json**：更新 eval #1（L7）与 eval #3（L19）的 `expected_output`，与新定位一致（旧文本「后端可达还是只交付不联调 / 后端不可达则只交付不联调」→「生成阶段不连接待测系统，由执行者在可连通环境跑」）。
  - **不改动**：运行时代码（`run_all.py.tpl` 健康轮询 + `--skip-ready`、`harness.py` 探活、`config.py.tpl` 环境变量契约）、5 条原则、各框架适配参考、`examples/worked-example.md`——均与新定位无矛盾（Explore 子代理已全量确认）。

### 注意（防回退）
- `assets/lib-skeletons/run_all.py.tpl` 里的 `dashboard/smoke` 是**运行时 `TEST_MODULES` 条目**（套件在真实栈上的尾段自冒烟），**不是**生成阶段冒烟——别因「冒烟改为可选」误判为矛盾去删它。
- 端到端 eval-loop 重跑为可选后续：本次只同步 `expected_output` 措辞；重构不改触发短语 / 技能选择 / 产出物（`testing/` 布局不变），改的是 Claude 对「分阶段」的*叙述*。

### 版本同步
- `plugin.json` / 协调技能 `thirdnet-fullstack/SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.39.0 → 2.40.0`；`marketplace.json` 顶层 `metadata.version` 不变（`0.64.0`，非重大变更）。技能自身 `e2e-test-generator/SKILL.md` `metadata.version` 由 `0.1.0 → 0.2.0`（实质性定位调整，非纯翻译；2.39.0 已立「纯翻译不 bump」先例，本次实质故 bump）。
- `hooks.json` 不变（本技能不触发合规门；本次仅改插件仓内 `.md/.tpl/.json`，不落 Pre/PostToolUse 门）。

## 2.39.0 - 2026-08-09

### Changed
- **`skills/e2e-test-generator/` 全量中文化**：将技能文档由英文改为中文，与全插件「中文优先」约定及其它 27 个技能一致。翻译范围：`SKILL.md`（正文 + frontmatter `description`——保留中英双语触发短语以兼容中英文用户输入）+ 7 个 `references/`（principles / discovery / architecture / web-element-plus / mobile-uniapp / negative-testing / verification）+ `examples/worked-example.md` + `evals/evals.json` 的 `expected_output`。**代码与模板不动**：`assets/lib-skeletons/` 与 `assets/adapt-skeletons/` 下的 `.py` / `.py.tpl` / `README.md.tpl` 本就已是中文（含注释、docstring、报告串），本次未改动；`evals.json` 的 `prompt` 保持原样（刻意保留中英混合的真实用户输入，验证跨语言触发）。术语与既有中文代码注释对齐（原则 #1–5、回验、校准点、纯 UI 驱动等）。

### 版本同步
- `plugin.json` / 协调技能 `thirdnet-fullstack/SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.38.0 → 2.39.0`；`marketplace.json` 顶层 `metadata.version` 不变（`0.64.0`，非重大变更）。技能自身 `metadata.version` 维持 `0.1.0`（非三处权威版本之一，纯文档翻译不 bump）。
- `hooks.json` 不变。

## 2.38.0 - 2026-08-09

### Added
- **`skills/e2e-test-generator/`（新技能，纯 UI 驱动 E2E 测试套件生成）**：探索任意项目代码库后，按其真实选择器 / 标签 / 业务流程 / 权限模型，生成一套完整、持久、**纯 UI 驱动**的 Playwright（Python）端到端测试套件（落 `<project>/testing/`，与项目构建 / 钩子隔离）。**定义性规则——测试绝不直连后端**：每个业务动作都开真实弹窗 → 按 label/placeholder 填表 → 提交 → 从表格 / 列表 DOM 文本回验，请求一律由被测前端自身发出，测试代码只驱动 DOM 与断言文本。5 条不变原则：纯 UI 驱动 / 写入即回验 / 跨端一致（B↔C↔dashboard）/ 多角色 + 数据范围 + 越权负向（断言「按钮 / 菜单 DOM 不存在」而非 403）/ 被动监听 console·pageerror·4xx-5xx 并用 `expect_response` 登记预期失败。4 阶段工作流：范围确认（AskUserQuestion）→ 并行 Explore 提取真实选择器 → `TEST_PLAN.md` → 生成 lib 通用管线 + 按前端框架适配的原子层 → `py_compile` 校验 + 可选 Mock 烟测 + 校准点 README 交付。多前端变体：**Element Plus 后台**、**uni-app H5 移动**为两个命名变体（开箱即用的默认原子），其它框架（React / Ant Design / 原生等）走 `references/discovery.md` 从零生成。结构含 `SKILL.md` + 7 个 references（principles / discovery / architecture / web-element-plus / mobile-uniapp / negative-testing / verification）+ `assets/lib-skeletons/`（通用管线 harness / sessions / state / config / data_factory / run_all）+ `assets/adapt-skeletons/`（按变体适配的选择器 / CRUD / login 模板）+ `examples/worked-example.md`（结构参考）+ `evals/`。**项目无关**：所有选择器 / 标签 / 流程从目标项目源码 discovery 而来，不预设某项目；已清除来源项目（ThirdNet / SmartPark）的私有组件库 `Pk*`、业务词汇（park/repair/meeting…）、`.NET` 私有类名、写死的 `d:\SVN\...` 路径——可应用于任意代码库。

### Changed
- 协调技能 `thirdnet-fullstack/SKILL.md`「自包含说明」技能清单新增「E2E 测试生成：`e2e-test-generator`」条目；`plugin.json` / `marketplace.json` 的插件描述补列 `e2e-test-generator`。
- 仓库根 `CLAUDE.md`：技能总数 27 → 28，新增「测试（1）：`e2e-test-generator`」分类。
- 新技能 `SKILL.md` frontmatter 补 `metadata.version: "0.1.0"` + `author: thirdnet`，与全插件其他技能一致。

### 版本同步
- `plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.37.0 → 2.38.0`；新技能 `e2e-test-generator` `metadata.version` 初始 `0.1.0`。`marketplace.json` 顶层 `metadata.version` 不变（`0.64.0`，非重大变更，沿用既有「新增技能不 bump 顶层」先例：2.34.0 thirdnet-mcp-setup / 2.32.0 proto-workflow）。
- `hooks.json` 不变——本技能产出 Playwright（Python）套件、读取目标项目代码，不编辑本仓库 `*.cs/*.csproj` 或 `src/**/*.{vue,ts,...}`，不落 Pre/PostToolUse 合规门；Stop 收尾门只盯 `backend/`/`frontend/` 功能性代码，本次是插件仓自身新增技能，不被收尾门拦截。

## 2.37.0 - 2026-08-08

### Changed
- **8 个技能中度精简（去重 reference + 收紧措辞，保留全部表 / 决策树 / ✅❌示例 / frontmatter 触发词）**：消除 `SKILL.md` 与 `references/` 双向收录同一段内容（违反 progressive disclosure）的冗余，把细节收敛进 reference、SKILL 留指路与高价值速查。无新能力、不破坏行为。各技能要点：
  - **net-efcore-developer**（565→481）：`[DbBulk]` 配置/Merge 示例去重指向 `bulk-operations.md`；构造函数注入模式 + 业务/框架库连接串区分**先迁入** `bulk-operations.md` 再删正文（唯一缺口先迁后删）；CTE 核心 SQL 压形状 + 指向 `cte-batch-patterns.md`；保存变更兜底并入引言；`timestamptz`/迁移命令/设计取舍收紧。
  - **net-auth**（427→401）+ **rbac-flow.md**（221→125）：删除 `rbac-flow.md` §4 66 行 ASCII 框图（§1-3 文本树信息更全）、新增模块步骤压为指向 SKILL 的指针；SKILL 的 `CachePermissionProvider` 代码、第三层运行时流程、`SystemConfigKeys` 改为指针（权威 SQL 留 SKILL）。
  - **frontend-workflow**（402→362）：删第三次重复的「文件存放位置」表；相关技能表/结构适配/演示模式表/API 策略工厂 H2/Admin 例外双重表述收紧。
  - **backend-workflow**（402→370）：框架内置能力表/过滤器表压为索引+指针指向 `framework-and-template-catalog.md`（保留「Controller 无需手查 `ModelState.IsValid`」硬规则）；双数据库架构/Admin 例外重复/相关技能表收紧。
  - **api-typescript-spec**（389→365）：enum/dict 规则去重（4× → 保留权威 #7 + 指针）；`OrderStatusEnum` 同文件去重（步骤1 → 3.1 权威）；设计模式过渡段并入引言。
  - **net-api-developer**（342→341）+ **controller-service-examples.md**（398→393）：收紧上版新增的 `SaveChangesWithUniqueGuardAsync` rationale——SKILL #4 为单一来源，examples.md Add 注释压为指针。
  - **net-cache-use**（313→290）+ **cache-examples.md**（287→263）：模板 Reader/Remove/Query 各删字典变体（全量模式由 UserCache 示例展示）；`逐步解析`删代码字面复述、树形说明 4→2 点、`CacheDbContext 特点`删（SKILL 已含）；审查清单去 2 条与 TTL 规则段重复项、锁 Lua 注释与代码注释合并。
  - **net-microservice-generator**（357→348）：修复 A 叙述收紧；删不完整且重复的「参考文件索引」段（两份 ref 已 inline 链接）；Program.cs 内联注释 4→2 行。
- **跨技能硬约束保留**：`UserCacheInvalidation` 反向引用链（`net-cache-use` L213 权威定义 ↔ `net-auth` L187/400 指针）两侧均在；8 个 frontmatter `description` 触发词原样不动。

### 版本同步
- `plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.36.0 → 2.37.0`；子技能各 PATCH +1：`net-efcore-developer` `1.2.0 → 1.2.1`、`net-auth` `1.0.0 → 1.0.1`、`frontend-workflow` `2.3.0 → 2.3.1`、`backend-workflow` `1.1.0 → 1.1.1`、`api-typescript-spec` `2.2.2 → 2.2.3`、`net-api-developer` `1.1.0 → 1.1.1`、`net-cache-use` `1.0.0 → 1.0.1`、`net-microservice-generator` `1.1.0 → 1.1.1`。`marketplace.json` 顶层 `metadata.version` 不变（`0.64.0`，非重大变更）。
- `hooks.json` 不变——本次仅改技能 `.md`（含 3 个 reference 与 CHANGELOG），非 `*.cs/*.csproj` 或 `src/**/*.{vue,ts,...}`，不落 Pre/PostToolUse 合规门与提醒；Stop 收尾门只盯 `backend/`/`frontend/` 功能性代码，本次是插件仓自身技能内容精简，不被收尾门拦截。

## 2.36.0 - 2026-08-08

### Changed
- **net-api-developer v1.0.0 → 1.1.0「写入唯一键字段用 SaveChangesWithUniqueGuardAsync 兜底 TOCTOU 竞态」**：修复 `references/controller-service-examples.md` Add 示例的**幽灵方法 bug**——原 `catch (DbUpdateException ex) when (IsUniqueViolation(ex))` 中的 `IsUniqueViolation` 全仓库无任何定义/导入说明，模型照抄必卡壳或裸 `DbUpdateException` 冒泡成 500；改用框架扩展 `await db.SaveChangesWithUniqueGuardAsync(HttpStatusCode.BadRequest, "用户名已存在")` 单行兜底。同步升级 `SKILL.md`：核心模式 #4 由一行「验证→创建实体→SaveChangesAsync→缓存失效」改为显式「`AnyAsync` 预检 → `SaveChangesWithUniqueGuardAsync` 兜底（code/message 与预检一致）→ 缓存失效」并解释 TOCTOU 竞态；框架类型速查表新增 `SaveChangesWithUniqueGuardAsync` 行；审查清单「响应与错误处理」新增唯一兜底检查项。Update 示例未触碰唯一键字段（不改 user_name），保留原 `SaveChangesAsync`。
- **net-efcore-developer v1.1.0 → 1.2.0「新增保存变更 / 唯一冲突兜底章节」**：该技能原管 DbContext/建模/查询/批量却**完全没有写入章节**，新增「保存变更 / 唯一冲突兜底」一节（紧跟 DbContext 核心约定）：方法签名、TOCTOU 竞态成因、用法示例、适用边界（仅用于唯一索引/`AnyAsync` 预检的写入；普通写入仍用 `SaveChangesAsync`；事务内 `Commit` 仍由调用方负责；批量走 `IDbAsyncBulk`）。索引策略列表与 EntityConfiguration 关键约定表各加一句交叉引用指向新章节。
- **backend-workflow v1.0.0 → 1.1.0「框架能力目录登记 SaveChangesWithUniqueGuardAsync」**：`references/framework-and-template-catalog.md` 1.2 `ThirdNet.Vibe.WebAPI`「分页与通用扩展」表（紧邻 `WebApiException`）新增一行登记 `SaveChangesWithUniqueGuardAsync` 为 DbContext 扩展方法，让 net-api-developer / net-efcore-developer 两技能的「框架类型速查 / 参考」落点真实存在。
- **fullstack-review v1.0.0 → 1.1.0「新增唯一兜底审查规则」**：`references/review-rules.md` A3 EF Core 规范表新增规则——写入唯一键字段必须用 `SaveChangesWithUniqueGuardAsync`，禁裸 `SaveChangesAsync` + 手写唯一 catch、禁裸 `DbUpdateException` 冒泡 500；速查「最易出 Critical」清单新增第 13 条（唯一键写入未兜底 → Major）。

### 版本同步
- `plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.35.0 → 2.36.0`；技能 `net-api-developer` `1.0.0 → 1.1.0`、`net-efcore-developer` `1.1.0 → 1.2.0`、`backend-workflow` `1.0.0 → 1.1.0`、`fullstack-review` `1.0.0 → 1.1.0`。`marketplace.json` 顶层 `metadata.version` 不变（`0.64.0`，非重大变更）。
- `hooks.json` 不变——本次仅改技能 `.md`（含 catalog / review-rules / CHANGELOG），非 `*.cs/*.csproj` 或 `src/**/*.{vue,ts,...}`，不落 Pre/PostToolUse 合规门与提醒；Stop 收尾门只盯 `backend/`/`frontend/` 功能性代码，本次是插件仓自身技能内容更新，不被收尾门拦截。

## 2.35.0 - 2026-08-08

### Added
- **thirdnet-doc-generator v1.5.0 → 1.6.0「数据库表结构文档（技术参考）」**：给文档生成技能新增一类**技术参考文档**——经 PostgreSQL MCP（`@bytebase/dbhub`，由 `thirdnet-mcp-setup` 装配）实时导出库的真实表结构，输出表名 / schema / 表用途 / 字段（列名·类型·注释·备注），可转 Word。与既有 4 类**业务交付文档**（需求规格 / 系统设计 / 用户手册 / 测试用例）刻意区分：那 4 类面向业务、禁堆代码细节；本类是技术参考（同 `spec.md` 类），表名与字段类型本就是内容，**不受**交付文档写作原则约束。**MCP 硬依赖**（用户明确选定）：表 / 字段 / 类型 / 注释的唯一权威数据源是实时库，未连接则引导走 `thirdnet-mcp-setup` 挂 dbhub 并**中止**，**不降级**为 EF Core 代码扫描。**「备注」= 结构 + 语义标注**（用户明确选定）：结构元数据（主键 / 可空 / 默认值 / 唯一，来自 `information_schema`/`pg_catalog`）+ 语义标注（审计字段 `created_by/time` 等、枚举字典映射；推断项标「（推断）」）；`xmin` 乐观锁是系统列、不进字段表，文档说明里统一带过。
- **提取流程（Step 3.7，对标 Step 3.5 截图步骤）**：前置硬依赖检查（dbhub 是否 `✔ Connected`）→ `AskUserQuestion` 选 schema / 表范围 → dbhub 两工具配合：`search_objects` 枚举 schema / 表 / 列 / 索引，`execute_sql` 跑 catalog SQL 取注释（表用途用 `obj_description(oid,'pg_class')`、字段注释用 `col_description(oid,attnum)`）+ 结构元数据 + 主键 / 唯一约束 + 字典表发现；产出「表结构清单」供 Step 4 填模板。全程只读，不执行 DML/DDL；表 / 列无 `COMMENT` 填 `[未设置注释]`、可由命名推断并标注，不臆造。
- **新增 2 个 references**：`database-schema-extract-guide.md`（Step 3.7 执行细则，内嵌即用 catalog SQL 四段：注释主查询 / 可空+默认 / 主键+唯一 / 字典表发现）+ `database-schema-template.md`（输出模板：文档说明 / 数据库概览（表清单总表）/ 表结构明细（每表字段表）/ 枚举字典 / 备注）。
- SKILL.md 同步更新：文档类型总览表新增一行、Step 1 文档集合补该类型 + MCP 前置、Step 2 加「数据库表结构文档不走代码扫描」例外、Step 4 加该类型填充规则、采集矩阵脚注、自定义文档段（「数据字典」标注为已固化）、相关技能表新增 `thirdnet-mcp-setup`（前置）；`description` 追加触发词「数据库表结构 / 表结构文档 / 数据字典 / 数据库设计文档 / 导出表结构 / 表结构生成 / database schema」与 MCP 前置说明。`custom-doc-guide.md` 的「数据字典」行改为指向新固化类型。

### 版本同步
- `plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.34.0 → 2.35.0`；技能 `thirdnet-doc-generator` `metadata.version` `1.5.0 → 1.6.0`。`marketplace.json` 顶层 `metadata.version` 不变（`0.64.0`，非重大变更，沿用 2.34.0 先例）。
- `hooks.json` 不变——新增 / 改动均为 `.md`/`.json` 插件仓内容，非 `*.cs/*.csproj` 或 `src/**/*.{vue,ts,...}`，不落 Pre/PostToolUse 合规门与提醒；Stop 文档门只盯 `backend/`/`frontend/` 功能性代码，下游产出的 `docs/数据库表结构文档-*.md` 也不触任何门（与既有 4 类文档一致）。

## 2.34.0 - 2026-08-08

### Added
- **thirdnet-mcp-setup v0.1.0「Postgres MCP 装配」**：新增工具类技能，给 thirdnet 工程挂上 Postgres 的 MCP 服务（让 Claude Code 在会话内直查项目的 PostgreSQL 数据库）。在工程根写项目级 `.mcp.json`，挂载 `@bytebase/dbhub`（stdio，npx 运行）。**默认流程**：从后端 `Admin/{ProjectName}.Admin.APIService/appsettings*.json` 读取连接串（优先 `appsettings.Development.json` 真实值，回退 `appsettings.json` 占位）→ `AskUserQuestion` 让用户确认暴露框架库（`DefaultConnectionString`/`ThirdNetDbContext`/public schema）还是业务库（`ConnectionString`/`AdminDbContext`/admin schema）→ 把选中真实 DSN 写入 `backend/{ProjectName}.Admin/.mcp.json`，并把 `.mcp.json` 加入工程 `.gitignore`（与 `appsettings.Development.json` 同约定，真实账密不入库）。**降级路径**：用户不愿暴露真实串 / 读不到可用值时改写无密 `${THIRDNET_PG_DSN}` 占位版（可提交、用户后填环境变量）。**批准门**：项目级 `.mcp.json` 不自动启用——Claude Code 在每个克隆者首次交互式会话弹批准提示（`⏸ Pending approval`，受 workspace trust 约束）；`claude -p`/Agent SDK 无提示加载，排除走 `disabledMcpjsonServers`。前置依赖 Node.js/npx（后端同学机器可能没有，技能显著提示）。包选择：默认 `@bytebase/dbhub`（Claude Code 当前默认推荐的 Postgres MCP）；用户偶尔点名的 `@modelcontextprotocol/server-postgres` 已被 npm 标记废弃（末版 0.6.2 / 2024-12），仅作兼容提及。结构含 `SKILL.md` + 2 个 assets（`mcp.json.template` / `mcp.env-placeholder.template`）+ `references/mcp-deep-dive.md`（三种 scope、信任/批准门、`claude mcp` 全量命令、dbhub vs server-postgres、连接串关键字↔URL 转换、Windows 环境变量、只读角色建议、双库抉择）。范围：只管 Admin 工程；不在插件仓自身挂 MCP。

### Changed
- **backend-workflow「创建 Admin 管理后台项目」新增 step 8（默认开启、可跳过）**：在 `dotnet run` 后调用 `thirdnet-fullstack:thirdnet-mcp-setup`，按上述默认流程在解决方案根写 `.mcp.json` 并 gitignore；生成结果目录树与「技能路由表」同步补条目（新增「配置 Postgres MCP → thirdnet-mcp-setup」）。`net-microservice-generator`（Service 微服务）不动——Service 工程装配 MCP 留待后续单独议。

### 版本同步
- `plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.33.1 → 2.34.0`；技能 `thirdnet-mcp-setup` `metadata.version` 初始 `0.1.0`。顶层 `metadata.version` 不变（非重大变更）。
- `hooks.json` 不变——`.mcp.json` / `SKILL.md` / `.gitignore` 既非 `*.cs/*.csproj` 也非 `src/**/*.{vue,ts,...}`，不落 Pre/PostToolUse 合规门与提醒；Stop 文档门只盯 `backend/`、`frontend/` 功能性代码变更，本次是插件仓自身内容新增，不被收尾门拦截。

## 2.33.1 - 2026-07-31

### Fixed
- **api-typescript-spec v2.2.2「mockDataStripPlugin 仅在 Mock 关闭的生产构建启用」**：修复 `references/mock-stripping.md` 中插件挂载守卫只看 `command === 'build'`、与 `MOCK_ENABLED` 无关的问题。原实现导致**原型/演示构建**（`vite build` + `VITE_MOCK_ENABLED=true`，`proto-workflow` 明确支持的部署形态）时插件仍把 `/mock/data/**` 桩成空数组，而此时 `new MockXxxApi()` 正是存活分支、import 这些数据 → 演示界面无数据。现改为 `command === 'build' && !mockEnabled` 双守卫：Mock 关闭（正式/测试）才剥离，Mock 开启（原型/演示）保留真实数据。技术要点：`MOCK_ENABLED`（`import.meta.env`）在 `vite.config.ts` 不可用，配置期改用 `loadEnv(mode, process.cwd())` 读取，`defineConfig` 解构 `({ command, mode })`。同步更新 web/minigram 两端示例、JSDoc、原理段与「生产包验证」段（注明验证仅适用于 Mock 关闭的构建）。

### 版本同步
- `plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.33.0 → 2.33.1`；`api-typescript-spec` `metadata.version` `2.2.1 → 2.2.2`。顶层 `metadata.version` 不变（非重大变更）。

## 2.33.0 - 2026-07-30

### Changed
- **proto-workflow v1.0.0 → 1.1.0「通用化 + 收窄为 .Proto 双向同步模型」**：对新增技能做三件叠加调整，使其成为任意 thirdnet 全栈项目可用的原型分支同步编排器：
  1. **通用化去 SmartPark 耦合**：原 v1.0.0 硬编码 `Park-PT{r}` / `^/future/Park` / `e:/SVN/future/Park`、阶段 3 以 repair 模块为样板、权限前缀 `park:`、正文「SmartPark 仓库」、引用未随包的源文档《代码发布管理-原型驱动流程.md》。现参数化：新增「迭代参数」`{Project}` / `{repoPrefix}` / `{wcMain}` / `{wcProto}` / `r_main`；首次交互 `svn info` 探测 + AskUserQuestion 确认；工厂文件热点泛化为 `src/api/modules/**/*.ts`；删除全部源文档 §X 引用。
  2. **模型改为固定命名 `{Project}.Proto` 长期分支 + 与 main 双向 `svn merge` 同步**：原型分支固定命名、与 main 同级、长期存在不删除。聚焦两个核心操作——① `main → {Project}.Proto`：把 main 最新代码（或指定 revision `@{r}`）合并进原型分支作为初始基线；② `{Project}.Proto → main`：把原型代码合并回主干，随后基于 main 做真实开发。首次用 `svn copy` 从 main 建分支（bootstrap）。确认门 A 首次建 / B 同步 main→Proto / C 合并 Proto→main；同步是合并 main 进 .Proto、非重置。
  3. **范围收窄**：只管 `{Project}.Proto` 与 main 的分支同步；移除真实实现阶段、测试阶段（对照验收 / Bug 分流）、全部发布清单、环境模型、Jenkins/Octopus、删除分支操作与 BF 子流程；编码 / 测试 / 发布委托既有技能或由人完成。**删除 `references/release-params.md`**，`references/checklists.md` 精简为合并预检 / 冲突处理（双向通用）。
  4. **新增「不自动 svn commit」硬性要求**：技能执行 `svn info` / `svn status` / `svn copy`（建分支，门 A）/ `svn merge`（非提交）；**唯独 `svn commit`（提交）由用户手动执行**——技能给出确切命令、用户手动运行。合并后工作副本保持「已合并未提交」，由用户核对内容后手动提交。
- 协调技能 `thirdnet-fullstack` 路由表与自包含说明中 `proto-workflow` 的描述同步改为「原型分支同步编排」（固定 .Proto + 与 main 双向 svn merge）；`plugin.json` / `marketplace.json` 插件描述中「迭代发布编排」改为「原型分支同步编排」。`hooks.json` 不变。

### 版本同步
- `plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.32.0 → 2.33.0`；`marketplace.json` 顶层 `metadata.version` `0.63.0 → 0.64.0`；技能 `proto-workflow` `metadata.version` `1.0.0 → 1.1.0`。
- `hooks.json` 不变（技能走 Bash 执行 SVN，不落 PreToolUse 合规门）。

## 2.32.0 - 2026-07-30

### Added
- **proto-workflow v1.0.0「原型驱动迭代编排」**：新增流程编排类技能，自动化《代码发布管理-原型驱动流程.md》定义的 5 阶段 SVN 原型迭代循环（原型分支 → 合并主干 → 补真实实现 → 对照测试 → 发布收尾）。**执行式 + 纯编排**：实际执行 `svn copy` / `svn merge` / `svn delete` / `svn commit`，每个不可逆操作前设确认门（A 建分支 / B 冻结 / C 合并 / D 删分支，均 `AskUserQuestion`）；编码环节委托 `frontend-workflow` + `backend-workflow` + `api-typescript-spec`，本技能不写业务代码。覆盖分支命名（`Park-PT{r}` / `Park-BF{r}` 同级目录）、整体合并纪律（冻结前必清理废弃代码）、工厂文件冲突热点预警、三环境构建参数固化（原型 `VITE_MOCK_ENABLED=true` / 测试正式 `false` + Mock 剥离）、Bug 分支（BF）子流程、DB schema 与微信审核风险提示。结构含 `SKILL.md` + 3 个 references（`svn-commands.md` / `release-params.md` / `checklists.md`），SKILL.md 控制在 500 行内、按需加载 references。事实来源为 `代码发布管理-原型驱动流程.md` v1.0（已逐条对齐《代码发布管理.docx》既有约定）。

### Changed
- 协调技能 `thirdnet-fullstack`「任务路由」表新增一行：原型 / 发布分支管理（拉原型分支、合并回主干、迭代发布、对照原型验收、线上 bug 走分支）→ 委派 `proto-workflow`。
- 协调技能「自包含说明」技能清单新增「迭代发布编排：`proto-workflow`」条目。
- `plugin.json` / `marketplace.json` 的插件描述补列「迭代发布编排」与 `proto-workflow`。

### 版本同步
- `plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处由 `2.31.0 → 2.32.0`；`marketplace.json` 顶层 `metadata.version` `0.62.0 → 0.63.0`；新技能 `proto-workflow` `metadata.version` `1.0.0`。
- `hooks.json` 不变：本技能走 Bash 执行 SVN，不落 PreToolUse 合规门的 `*.cs` / `**/src/**/*.{vue,ts,...}` 模式，无需加入技能路由门。

## 2.31.0 - 2026-07-30

### Fixed
- **api-typescript-spec v2.2.1「mock-stripping 改为完整可运行源码」**：修复 `references/mock-stripping.md` 中 `mockDataStripPlugin` 代码块为不可运行伪代码的问题——`resolveId` 引用未定义的 `resolvedPath`、`load` 引用未定义的 `content`，照抄即 ReferenceError。现替换为与 `frontend/web/vite.config.ts` 一致的完整实现：补齐 `fs` 读文件（含 `.ts`/`.js` 候选扩展名）、`@/` 别名解析（基于 `srcDir = path.resolve(__dirname, 'src')`）、`export` 具名导出提取、`command === 'build'` 守卫、`.filter(Boolean)` 挂载。

### Changed
- 桩值统一为 `export const ${n} = []`（原文档误写 `{}`，与真实实现不符），并注释说明「死代码分支永不执行，桩值仅为占位」。
- 明确拦截范围：只拦截 `/mock/data/`，不拦截 `/mock/api/`（后者靠 `MOCK_ENABLED=false` + tree-shaking）。
- 新增「Web 与小程序端一致性」章节：`mockDataStripPlugin` 两端（`frontend/web` 与 `frontend/minigram`）都需配备；小程序端 `defineConfig` 须用函数形式 `defineConfig(({ command }) => ({...}))` 才能按 `command` 启用插件，给出 minigram 最小集成示例。
- 新增「生产包验证」章节：构建后 grep 一个只存在于 `mock/data/**` 的特征字面量应无命中，并提示 `mock/api/**` 死代码硬编码值可能残留。
- `SKILL.md` 步骤 4 指向语「空对象桩」修正为「空数组桩」。

## 2.30.0 - 2026-07-26

### Added
- **thirdnet-digital-twin v2.30.0「楼栋类型化外观」**：新增 `spec.buildings[].type`（office 写字楼 / residential 居民楼 / commercial 商业，缺省=通用楼），解决「写字楼和居民楼长得一样」——三维度**构造**差异且 3 种风格全覆盖：① 窗户/灯光图案（写字楼横带幕墙密集冷光 / 居民楼单元小窗稀疏暖光 / 商业底层贯通橱窗恒亮，`windows.types.<type>` 四级合并可换肤覆盖）；② 立面纹理构造（日景窗框占比/窗台线）；③ 体块形态（写字楼无裙楼 / 居民楼逐层阳台挑板 / 商业 2 层大裙楼+底盘灯带）。**类型只分构造、不分颜色**：全类型统一 category 配色链（默认色或用户指定色），`tokens.buildingType` 仅为显式按类型分色的可选覆盖。type 缺省时渲染与 v2.29 逐项相等（向后兼容）。契约链同步：spec/tokens schema、validate_spec（type 枚举 FAIL + 覆盖白名单开放 `buildingType.`/`windows.`）、generate_data（缺省 legend 自动补类型条目）、LegendPanel 色块回退 `--twin-building-type-*`。

## 2.29.1 - 2026-07-26

### Fixed
- **thirdnet-digital-twin v2.29.1**：修复 `park-scene.impl.ts` 少声明 `private lastUserInteractMs` 字段（`onPointerMove` 拖拽中赋值但类中无声明），独立工程 `vue-tsc --noEmit` 报 TS2339。已补声明，typecheck 干净通过。

## 2.28.1 - 2026-07-26

### Changed
- **thirdnet-digital-twin v2.28.1「等距 toon 描边 + 赛博/夜景瘦身」**：两类针对性优化
  1. **v2.28.1 等距风格差异化**（解决「等距 vs 写实差不多」）：第二层 toon 描边 + 色彩饱和度提升
     - `ThemeTokens.building` 新增 `toonOutline: { enabled, color, opacity, scale }` 可选块
     - `isometric.tokens.json` 启用 `toonOutline` (`color: #0d1424, opacity: 0.95, scale: 1.005`) + 5 处主色提饱和（`#5b8def → #3a7af2` 等）+ `roomShade: 0.18 → 0.22`
     - `ParkScene.extrudeBuildings` 在 `b==='flat'` 时挂第二层 `LineSegments(EdgesGeometry, scale 1.005)` 形成「内淡外深」双线包围
  2. **v2.28.1.b 赛博/夜景瘦身**（解决「连线和竖线太多」）：禁用 `dataFlow`（楼间贝塞尔弧）+ `pillars`（6-12 根装饰光柱）
     - `cyber.tokens.json` `dataFlow.enabled: true → false`、`pillars.enabled: true → false`
     - `night-realistic.tokens.json` `pillars.enabled: true → false`
     - 保留：cyber 留 `particles` + `scanlines`；night 留 `lampCones` + `particles` + `stars` + 水/雾
     - `buildLightPillars` / `buildDataFlow` 代码保留（双重门 token 化，将来其它风格可启用）
- **类型扩展**：`ThemeTokens.building.toonOutline` 新可选块
- **版本同步**：`plugin.json` 2.28→2.28.1 / 协调技能 `SKILL.md` 2.28→2.28.1 / `marketplace.json` 顶层 `metadata.version` 0.59→0.60 / `thirdnet-fullstack` 条目 2.28→2.28.1 / 数字孪生技能 `metadata.version` 2.28→2.28.1

## 2.28.0 - 2026-07-26

### Changed
- **thirdnet-digital-twin v2.28.0「动效层 + 首屏电影入场」**：让领导首次看场景有「指挥中心」级视觉冲击——每效果走「双重门」 `PROFILES.<flag>===true && tokens.effects.<key>.enabled===true` 控制，关闭某效果改 token 即可。
  1. **4 风格 token 新增 `effects` 段**（13 效果：scan/dataFlow/pillars/particles/lampCones/godRays/stars/water/fog/contactShadow/scanlines/gridPulse/idleTurntable），各含 `enabled` + 颜色 + 数值旋钮——`applyCssVars` 展平为 `--twin-effects-*` CSS 变量。
  2. **`realism.intro` 段**：首屏电影入场旋钮（enabled/durationMs/fromDistanceFactor/fromElevOffset/staggerMs），`GlobalTwin` 水合完成后调 `scene.playIntro()` 推 1.8s 入场（从拉远位 + 抬高俯角 → 默认取景位），期间 `OrbitControls.enabled=false`，用户点击/拖拽立即 `skipIntro` 还原。
  3. **ParkScene 8 个 builder + `updateFx()` 推进器**：`buildScanField`（地面 shader 雷达脉冲）/ `buildDataFlow`（楼间贝塞尔弧 + 数据包流）/ `buildLightPillars`（光柱呼吸）/ `buildParticles`（浮粒粉尘）/ `buildLampCones`（路灯头光锥）/ `buildGodRay`（太阳柔光斑）/ `buildStarField`（星空闪烁）/ `buildContactShadows`（楼底贴地椭圆）。共享 helper `makeSoftDotTexture` + `makeSunGlowTexture`。
  4. **gridGround.glsl 加 3 uniform**：`u_time` / `u_pulseSpeed` / `u_wavelength`——cyber 地面径向亮度波。
  5. **GlobalTwin 扫描线 CSS 叠加层** + **StyleSwitcher 选中态呼吸环**：screen 混合 + 4s 动画；2.4s box-shadow 呼吸。
  6. **per-style 效果矩阵**（Standard）：cyber=scan+dataFlow+pillars+particles+scanlines+gridPulse；realistic=particles+water；night=lampCones+pillars+particles+stars+water；isometric=contactShadow+idleTurntable。lampCones 标准参数：高 60 / 半径 3.5 / 基础 opacity 0.18 + 呼吸 (0.85..1.15)。
  7. **`reduced-motion` 全程守护**：构造期仍建 mesh（静态可视），`updateFx()` 整段 no-op；CSS 动画也 `@media (prefers-reduced-motion: reduce) { animation: none }` 关闭。
  8. **文档同步**：`references/styles.md` 加「动效层」段、`references/scene-recipe.md` 加 §16 动效层调度器与双重门、`references/park-scene-impl.md` 加 v2.28 节。
- **类型扩展**：`theme.ts` 新增 `EffectTokens`/`EffectsTokens` 类型与 `ThemeTokens.realism.intro` 可选块；`StyleProfile.fx` 13 boolean 标志（构造期一次性决定，运行时不可改某风格 fx）。
- **已知遗留**（后续 follow-up）：god ray（realistic）因 `SpriteMaterial+depthTest:false` 透明区 WebGL 黑底 bug 暂禁；water UV 漂移只挂状态未驱动（可见性靠既有 reflector）；skill 模板 writeback 一期只改本仓库工程，回写作为 follow-up。
- **版本同步**：`plugin.json` 2.27→2.28 / 协调技能 `SKILL.md` 2.27→2.28 / `marketplace.json` 顶层 `metadata.version` 0.58→0.59 / `thirdnet-fullstack` 条目 2.27→2.28 / 数字孪生技能 `metadata.version` 2.21→2.28。

## 2.27.0 - 2026-07-26

### Changed
- **thirdnet-digital-twin v2.21.0「精简风格集：删除 holographic/nebula」**：全息/星云两风格渲染管线与 cyber 高度重叠，删除以保留 4 种高区分度风格（cyber/isometric/realistic/night-realistic）。破坏性变更：含 holographic/nebula 的 spec 将被 `validate_spec.py` 拒绝。
  1. 删资产：`holographic.tokens.json`、`nebula.tokens.json`、`fresnelRim.glsl`；`StyleKey`/`THEMES`/`STYLE_LABELS`/`PROFILES` 去两风格，`building` 去 `'holo'`、删 `useRim`/`injectRim` 死代码；schema 枚举 + `VALID_STYLES` + 脚本提示串同步。
  2. 文档计数全量更新（6→4 / 4 深色→2 深色）；evals 删全息专属 eval 9、eval 17 改写 night-realistic。
- **版本同步**：`plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处 `2.26.0 → 2.27.0`；`marketplace.json` 顶层 `metadata.version` `0.57.0 → 0.58.0`；digital-twin 技能 `metadata.version` `2.20.0 → 2.21.0`。

## 2.26.0 - 2026-07-26

### Changed
- **thirdnet-digital-twin v2.20.0「夜景地面/楼墙可辨性调色」**：v2.19 HDRI 升级后用户反馈「夜景地面暗 / 楼墙玻璃反光太强 / 俯视看不清」，在 token + 范式代码层逐项根治（调色值已落 token/代码，本次补 references 文档 + 版本号）：
  1. **路灯 PointLight 真照明**：`buildAmbiance` 给路灯 head 挂 `PointLight`（≤8 盏 `decay=1`，v2.18 前路灯仅自发光球）；night-realistic `pointIntensity 0.6→1530` / `pointDistance 200→2800`（亮斑有效半径 ∝ intensity，面积大幅扩）；仅 night-realistic 启用。
  2. **reflBack 衬底 `MeshLambertMaterial + emissive 0.9`**：俯视/离路灯远的中央不黑（`Reflector` 是自定义反射 shader、`opacity` 不标准透出下层，reflBack 须自发光才有底亮度）；`environment.city-ground/road` 提亮（`#98a6bd`/`#8090ae`）。
  3. **ambientFloor 大幅抬升** cyber/night-realistic `0.28→1.2`（ACES + 弱光下旧值 ~0.2 压成近黑）。
  4. **楼墙降玻璃反光**：`material.envMapIntensity 2.0→0.3` / `roughness 0.3→0.65` / `metalness 0.15→0.05`（偏哑光混凝土）。
  5. **楼幢轮廓**：`building.edgeColor #a8c0d8→#d8e6f8` + `edgeOpacity 0.6→0.85`（暗天空下多角度 silhouette 可见）；`fog.near 600→1500`（园区内不被暗雾染）。
  6. **cyber 同步**：`ambientFloor 0.4→1.2` / `shaders.grid.u_strength 0.85→1.3` / `city-ground` 提亮 / 绿化带降饱和。
  - 文档：`references/styles.md`（L21 ambientFloor + 新增 `## night-realistic` 专属段）、`references/scene-recipe.md`（§2/§3/§10）；`SKILL.md` metadata.version 同步。
- **技能自身 CHANGELOG 补齐**：digital-twin 技能 `CHANGELOG.md` 此前滞后停在 v2.17.0，本次补 v2.18 / v2.19 / v2.20 三条（v2.18/v2.19 从插件 CHANGELOG `2.24.0`/`2.25.0` 浓缩）。
- **版本同步**：`plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处 `2.25.0 → 2.26.0`；digital-twin 技能 `metadata.version` `2.19.0 → 2.20.0`。

## 2.25.0 - 2026-07-26

### Changed
- **thirdnet-digital-twin v2.19.0「6 风格视觉真实感提升」**：写实两风格真实化 + 风格化 4 风格精品化润色，全部经 PIL 量化 + 视觉分析验收。
  1. **真实 HDRI 天空 IBL（写实最大收益）**：realistic/night-realistic 的 `scene.environment` 由 `RoomEnvironment`（室内工作室烘焙）改用 `public/sky.hdr`（CC0 户外 HDRI，来源 three.js examples `quarry_01_1k.hdr`，~1.5MB）。`RGBELoader`+`PMREM` 异步加载、首帧 `RoomEnvironment` 兜底不黑屏、加载完成后触发一次性 `setStyle` 重建让材质拾取真实天水 IBL——玻璃反射与天空方向/色温一致，消除最大「CG 感」来源。HDRI 资产随包发布到 `assets/sky.hdr`，生成器须拷到目标工程 `public/sky.hdr`。
  2. **玻璃幕墙材质**：`pbr` 楼体由 `MeshStandardMaterial` 升级 `MeshPhysicalMaterial`，消费新增 `realism.material.clearcoat`/`clearcoatRoughness`（realistic 默认 0.9/0.3）——配合 HDRI 给玻璃幕墙漆面反射；屋顶/裙楼仍走哑光混凝土拉开质感对比。
  3. **SMAA 抗锯齿（全 composer 风格）**：`buildPostFX` 在 bloom 之后、`OutputPass` 之前挂 `SMAAPass`。composer 渲染到 WebGLRenderTarget 绕过渲染器 MSAA，致 cyber 网格线/全息星云边缘/写实玻璃边锯齿——视觉分析确认 SMAA 后「premium、无 stair-step」。isometric 无 composer、仍走 MSAA。
  4. **夜景湿润反射恢复 + 曝光重测**：`PROFILES['night-realistic'].reflect` 恢复 `true`（v2.18 误关，签名特性死代码）；`exposure=3.0`（湿润反射补光，较 v2.18 的 4.0 下调，PIL avgL≈38 平衡）。视觉分析确认：湿润镜面反射可见、发光窗冷暖分层、路灯光晕、无 bloom 过曝、楼幢 silhouette 可辨。
  5. **等距伪接触阴影**：等距风格按纪律不开真阴影致楼底「飘」；`extrudeBuildings` 给每栋楼底铺 `CircleGeometry` 半透黑贴片（实色半透，renderOrder=1 在地面后绘制）接地。实测 alpha 贴图在本场景透明路径不稳定，故用实色半透。
  6. **曝光数据化**：`applyProfile` 优先读 `realism.exposure`、缺省回退 `PROFILES.toneExposure`；schema 加可选 `realism.exposure`（0–8）+ `realism.material.clearcoat`/`clearcoatRoughness`（不改 required，不破坏存量 spec）。
  7. **realistic 调参**：`material` 偏玻璃（roughness 0.35→0.18 / metalness 0.1→0.05 / envMapIntensity 1.0→2.0 + clearcoat 0.9）；`shadow.radius` 4→7（更柔）；`sun.elevation` 55→38（更长投影）；fog 维持 null（compact 园区加大气透视 washout 风险大于收益）。
- **版本同步**：`plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处 `2.24.0 → 2.25.0`；digital-twin 技能 `metadata.version` `2.18.0 → 2.19.0`；`tokens.schema.json` / `SKILL.md` / `references/styles.md` / `references/scene-recipe.md` 文档同步。

## 2.24.0 - 2026-07-25

### Changed
- **thirdnet-digital-twin v2.18.0「第一次生成零踩坑」修复**：针对首次生成「红梅社区」暴露的问题逐项修在技能源，下次生成不再踩。
  1. **`scripts/generate_data.py` mock 闭合括号 bug**：`mockPoiDetails: Record<...> = {}` 末尾误用 `]` 闭合（致 `vue-tsc` TS1136，含 POI 的 spec 必触发，每次重跑都要手改）→ 改 `}`。
  2. **自定义类别色进 3D**：`ParkScene.categoryToken()` 只读 `applyTheme(style)` 静态主题、不读 `scaffold.tokens`，致 `spec.tokens.category.<cat>`（如 residential/factory）仅进 CSS 变量、不进 3D 楼幢上色——与 `park-spec.md`/`intake.md` 文档宣称不符。加 `scaffold.tokens.category` 兜底，per-park 自定义类别色真正上色，无需再手改 6 个 theme 文件。
  3. **类型补丁**：`assets/components/theme.ts` `ThemeTokens.building` 加 `edgeColor?: string`（ParkScene 读 `building.edgeColor` 致 TS2339）；`assets/components/useStyle.ts` 再导出 `type StyleKey`（StyleSwitcher 从本模块导入致 TS2459）。
  4. **夜间可见性**：night-realistic 实测首屏 avgL≈16（用户反馈「看不清」）。根因：`PROFILES` 全风格 `toneExposure=1.0`（夜间无提亮）+ 兜底环境光复用近黑 `hemiSky` 作颜色 + `bgTop/bgBottom` 近黑。修复：`PROFILES` night-realistic `toneExposure 1.0→1.3`（主杠杆）；`buildLights` 兜底环境光光色由 `hemiSky` 改白色（旧版让 ambientFloor 强度形同虚设，全风格生效）；`night-realistic.tokens.json` `ambientFloor 0.22→0.28`、`bgTop/bgBottom` 抬亮（`#0a1428`/`#050a14` → `#14264a`/`#0a1428`）、`windows.emissiveIntensity 1.3→1.6`（发光窗在提亮场景里依然可辨——根因是流水线本就在跑、被过暗场景淹没）。
  5. **围合式园区中央可见性**：`OrbitControls.minPolarAngle 0.5→0.08`，让用户可拖到近顶视查看被四周楼栋从斜视角遮挡的中央地面元素（水池/地下坑底）；默认斜视不变。
  6. **脚手架指引**：`SKILL.md`「约定」补三条——独立最小工程 `package.json` 须含 `@types/three`（three 0.169 不自带类型，缺则 TS7016）；`tsconfig.json` 用单文件无 project references（composite+noEmit 致 TS6310）；自定义类别色走 `spec.tokens.category`（v2.18 起进 3D）。
- **版本同步**：`plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处 `2.23.2 → 2.24.0`；digital-twin 技能 `metadata.version` `2.17.0 → 2.18.0`；`CLAUDE.md` 版本引用同步。

## 2.23.2 - 2026-07-25

### Changed
- **thirdnet-digital-twin v2.17.0 渲染问题修复**：1) 夜景楼幢立体轮廓走新增可选 token `building.edgeColor`（night-realistic 配淡冷色 `#a8c0d8`，暗天空下可辨）+ 抬升夜景立面（ambientFloor 0.18→0.22、sunIntensity 0.5→0.7）；2) 发光窗流水线由 night-realistic 扩到全部 4 个深色风格（cyber/holographic/nebula/night-realistic），三风格各加 `windows` token 块（cyber 由整栋均匀发光转为窗光发光）；3) `buildGround()` 外圈城市地面改透明（漂浮园区岛、市政道路保留），cyber 网格与 night Reflector 半透地面下加不透明衬底保证「内不透」+ 维持地下坑体遮挡；4) `buildSurfaceParking` 由单轴直线重写为边界反推的二维网格（必不溢出）+ `validate_spec.py` 加车位越界 WARN；5) 360° 旋转经核验范式代码本就支持、零改动。文档同步 SKILL.md / styles.md / scene-recipe.md(§3/§10/§15) / park-scene-impl.md。
- **版本同步**：`plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处 `2.23.1 → 2.23.2`；digital-twin 技能 `metadata.version` `2.16.0 → 2.17.0`。

## 2.23.1 - 2026-07-24

### Changed
- **thirdnet-digital-twin v2.16.0 楼层高度加高**：`floorHeight` 默认值由 `24` 调整为 `40`（`scripts/generate_data.py` 默认 + `references/park-spec.md` 文档两处）；5 个示例 spec（`evals/files/example-spec.json` 与 `generality/` 下 industrial/government/government-complex/underground）显式 `floorHeight` 同步 `24 → 40`。`floorHeight` 为 spec 级单值、与视觉风格解耦，所有几何（楼栋挤出 / 楼层分割虚线 / 女儿墙 / 楼顶机房 / 楼层拾取盒 / 金色高亮 / 连廊悬高 / POI 锚定 / 相机取景 `Hmax = max(floors) × floorHeight`）均从 `scaffold.floorHeight` 派生，运行时无硬编码 24，几何与对齐按新值自动等比缩放，无回归。
- **版本同步**：`plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处 `2.23.0 → 2.23.1`；digital-twin 技能 `metadata.version` `2.15.0 → 2.16.0`。

## 2.22.0 - 2026-07-23

### Changed
- **thirdnet-digital-twin v2.14.0 移除「园区外围墙」特性**：删 `buildSurrounding` 围墙渲染块 + `spec.environment.surrounding.wall` schema 字段 + 6 风格 token 的 `environment.wall` 配色（地下车库玻璃壁 `underground.wall` 不受影响）；同步清理 references / validate_spec.py / evals.json / fixture 相关描述；闸机 / 入口引道保留。
- **版本同步**：`plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处 `2.21.0 → 2.22.0`（顺带修正协调技能此前滞留的 `2.19.0`）；digital-twin 技能 `metadata.version` `2.13.0 → 2.14.0`；`CLAUDE.md` 版本引用同步。

## 2.20.0 - 2026-07-23

### Changed
- **thirdnet-digital-twin v2.12.0 建筑平面图与多风格预览支持**：① **schema 扩 `poi.roomSpec`**（`area/capacity/dept/duty` 结构化字段，政务/功能房间用例；`PoiRuntimeItem` 同步增 `room_spec`，`PoiOverlay` 优先渲染 `roomSpec` 块，部门/职责/面积/容纳 4 字段 + 暗色 tile-bg 底色）。② **schema 扩顶层 `previewStyles?: Style[]`** — 允许 spec 一次性声明多套待切换风格；配合新增 `assets/components/StyleSwitcher.vue`（左上角 v-switch + 全 `--twin-*` 配色 + a11y `aria-pressed`）与 `assets/composables/useStyle.ts`（current/setStyle 单例 + applyTheme/applyCssVars 联动），`GlobalTwin.vue` 顶部叠加切换器、`watch(current) → scene.setStyle` 单向推回。③ **政府/政务园区 token 调色指引** + 新增 `evals/files/generality/government-complex.json` 夹具（11F 主楼 + 5F 裙楼 `connects` + 6 个功能房间 POI 带 `roomSpec` + 246 地面车位 + `previewStyles: 6 风格` 演示）。④ 顺手修：`ParkScaffold` 接口增 `connects?: string[]`（`v2.9` 字段补回到静态脚手架类型）、`previewStyles?: string[]`；`generate_data.py` 后续将透传这些字段（v2.12 当前由项目侧手动补）。
- **（v2.12.1 增量）thirdnet-digital-twin v2.12.1 文档+脚本+夹具增量**：① **`references/intake.md` 新增「模式 E 建筑施工平面图」+ 政务园区调色指引**（建筑制图 intake 路径：制图轴 1-7/A-H → world 坐标 + 楼栋/房间/车位识别 + 「首层平面图 = 所有 POI floorIndex: 0」语义 + 政务/工业/办公 3 类调色对照表）。② **`references/park-spec.md` 加 3 段文档**：`PoiSpec.tooltip.meta` 标准键名约定（政务/物业/通用 3 组推荐键名 + 注 v2.12 优先 `roomSpec`）；**「阶梯裙楼建模」**段（方案 A 拆多栋 + `connects` 豁免 AABB 即可；方案 B `floorProfile?` v2.13+ 远期）；**PoiType 政务类型扩展表**（警务室/指挥所/武装部/医械库/党群中心映射到 `service`/`custom` + 远期专属 type 计划）。③ **`scripts/generate_data.py` 透传 3 个 v2.12 字段**：`ScaffoldBuilding.connects?`（v2.9 字段补回静态脚手架类型）+ `ParkScaffold.previewStyles?` + `mockPois[].room_spec?`（从 `spec.pois[].roomSpec` 派生），重跑后不再丢字段。④ **`scripts/validate_spec.py` 加车位密度 WARN**（`stalls × 72 / (boundary.x × boundary.z × 4) > 20%` 触发；提示扩 boundary 或拆 multi-lot）。⑤ **`SKILL.md` 验证 checklist 拆 6 个分支**（基础 30 条必查 + POI 条件 4 条 + 地下条件 6 条 + 写实条件 3 条 + 航拍条件 6 条 + 多风格条件 4 条 + 连廊条件 4 条 + 阶梯裙楼条件 2 条），按 spec 实际配置勾选对应子清单。⑥ **新增 `evals/files/generality/government.json` 政务单位模板夹具**（演示 `spec.unitTemplate` 政务单位字段：入驻单位/所属部门/在编人数/服务范围/主要职责/联系电话 + 3 类部门池：综合管理/公共服务/专项职能）。
- **版本同步**：`plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处 `2.19.0 → 2.20.0`；`marketplace.json` 顶层 `metadata.version` `0.56.0 → 0.57.0`；digital-twin 技能 `metadata.version` `2.11.0 → 2.12.0`；`CLAUDE.md` 版本引用同步。

## 2.19.0 - 2026-07-23

### Changed
- **thirdnet-digital-twin v2.11.0 地下坑体推荐默认回调**：`deck_y` 推荐典型值 200→140（对 v2.10 加深的回调，平衡坑体可见性与场景紧凑度）；`validate_spec.py` 偏浅 WARN 阈值 `<160`→`<140`（否则新默认会自触告警）+ 提示文案 B1 典型 200→140、B2 范例 400→280；`setBelowView` 相机兜底深度常量 200→140；文档同步 `references/park-spec.md`（deck_y 注释 + 多层堆叠深度约定 + 校验规则偏浅 WARN）/`scene-recipe.md`（§14 序段）/`SKILL.md` description；范例 fixture `example-spec.json` B1 200→140 / B2 400→280、`underground.json` B1 200→140；顺手清理 `industrial.json` 漏改的 B1 120→140 与 `building-geometry.ts` `deckY` docstring -120→-140。
- **版本同步**：`plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处 `2.18.0 → 2.19.0`；`marketplace.json` 顶层 `metadata.version` `0.55.0 → 0.56.0`；digital-twin 技能 `metadata.version` `2.10.0 → 2.11.0`；`CLAUDE.md` 版本引用同步。

## 2.18.0 - 2026-07-23

### Changed
- **thirdnet-digital-twin v2.10.0 地下坑体加深 + 相机解锁地下俯仰**：① **deck_y 推荐默认 120→200**——renderer 仍 `deckY=-|deck_y|` 透传、不在引擎侧 clamp（避免多层堆叠相邻层 clamp 到同值致深层零高度）；`validate_spec.py` 新增 `deck_y<160` 偏浅 WARN；`setBelowView` 相机兜底深度 120→200；范例 fixture 同步（`underground.json` B1 120→200 / B2 100→320 修反向 bug，`example-spec.json` B1 120→200 / B2 240→400）。② **相机解锁地下俯仰**——`defaultMaxPolar` 1.3→π-0.1、`BELOW_POLAR_MAX` 2.6→π-0.1、构造期 `controls.maxPolarAngle` 改读 `defaultMaxPolar` 字段（修硬编码 1.3 脱节、启动仍被锁 bug）；正常交互即可拖到地面之下仰视坑体，从下方看 Y=0 不透明地面因 BackSide culling 自然消失。文档同步 `references/park-spec.md`（deck_y 注释 + 多层堆叠深度约定 + 校验规则补偏浅 WARN）/`scene-recipe.md`（极角范围 [0.5,1.3]→[0.5,π-0.1]、§14 序段 + §14.2 maxPolarAngle 说明）。
- **版本同步**：`plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处 `2.17.0 → 2.18.0`；`marketplace.json` 顶层 `metadata.version` `0.54.0 → 0.55.0`；digital-twin 技能 `metadata.version` `2.9.0 → 2.10.0`；`CLAUDE.md` 版本引用同步。

> 注：2.17.0（digital-twin v2.9 连廊跨层 + connects 豁免 + typecheck 修复）未单独记入 CHANGELOG，内容见 digital-twin 技能 `SKILL.md` 变更历史 v2.9 条目。

## 2.16.0 - 2026-07-23

### Changed
- **thirdnet-digital-twin v2.8.0 通用化与死代码清扫**：① **解锁 `corridor`（楼栋间空中连廊）**——`spec.schema.json` 登记 `corridor` `$def` + 根属性、`park-spec.md` 补「连廊」节（引擎 `buildCorridor` 与 `generate_data.py` 早有实现，此前被 closed schema `additionalProperties:false` 锁死、用户走 `validate_spec.py` 会被拒）。② **删除引擎死代码**——v2.4 遗留的 `wire|white` 不可达材质分支（`PROFILES` 从不赋值，约 30 处）+ `fresnelRim.glsl` 空 `#if` 块 + `configureGTAO` 空 try/catch + `dispose()` 漏释放 `selectionOverlay.geometry` + `useTwinData` 返回对象里冗余的 `errMsg`（命名导出已是消费方）。③ **文档对齐当前 6 风格 / 13 组件事实**——清掉「当前 4 风格不启用 env/AO/反射」等与 v2.5 矛盾的陈述（scene-recipe / park-scene-impl / SKILL / evals）、渲染管线表补 realistic/night-realistic 两行、组件数 12→13（补 `GarageCard.vue`）、`DigitalTwin.ts` 幽灵引用改指 `park-scene.impl.ts`、`design-source.md` 去特定化重写为示例化通用指南、`spec.schema.json` 描述 v1.9→v2.7 + `building.floors` number→integer。④ 脚本小修——`extract_pen` 注入备注补 6 风格、`validate_spec` `VALID_CATEGORIES`→`KNOWN_CATEGORIES` + 无 jsonschema 降级路径补齐 token 必需块、`generate_theme` 去冗余判断、`generate_data` 收敛双重 `or {}`；删除冗余 `scripts/__pycache__/`。SKILL.md `description` 由 40 行 changelog 瘦身为紧凑触发描述、变更历史移入正文。
- **版本同步**：`plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处 `2.15.0 → 2.16.0`；`marketplace.json` 顶层 `metadata.version` `0.52.0 → 0.53.0`；digital-twin 技能 `metadata.version` `2.7.0 → 2.8.0`；`README.md`/`CLAUDE.md` 版本引用同步。

## 2.15.0 - 2026-07-23

### Changed
- **thirdnet-digital-twin v2.7.0 通用化**（不再假设园区是办公楼，办公为默认、向后兼容）：放开 `buildings[].category`（任意自定义串 factory/warehouse/residential/office…；非 garage 按挤出楼栋渲染、配色取 `tokens.category.<cat>` 缺省回退 building；`garage` 可多栋多入口）与 `pois[].type`（任意自定义串，未知类型通用圆点标记）；新增可选 `spec.unitTemplate`（`fields`/`tenants`）让非办公园区楼层单位字段与租户池可定制（缺省=办公 8 字段 + 8 行业池，产物逐字节不变）；契约层 `UnitDetail.fields?` + `UnitDetail.vue` 优先渲染 fields；renderer 楼栋配色按类别解析、图例/POI 容错回退。**地下泛化**——POI `floorIndex` 允许负值（-1=B1，标注地下楼层设施）+ 增 `garageId`（绑定 garages[].id）、`garages[]` 增 `usage`（缺省 `parking`；`mall`/`subway`/`shelter`/`workshop` 等非车库跳过车位网格、改显功能房间 + usage 标签，`GarageCard` 据 capacity 分支），可表达地下商场/地铁/人防/车间；`buildUndergroundGarage` 用 `if (cols && rows)` 守卫车位块、`resolveGarageRooms` 非 parking 无 rooms 返空。同步更新 `spec.schema.json`/`validate_spec.py`/`generate_data.py`/`building-geometry.ts`/`park-scene.impl.ts`/`GarageCard.vue`/`park-spec.md`/`scene-recipe.md`/`SKILL.md`。
- **版本同步**：`plugin.json` / 协调技能 `SKILL.md` `metadata.version` / `marketplace.json` `thirdnet-fullstack` 条目 `version` 三处 `2.14.0 → 2.15.0`；`marketplace.json` 顶层 `metadata.version` `0.51.0 → 0.52.0`；digital-twin 技能 `metadata.version` `2.6.0 → 2.7.0`；`README.md`/`CLAUDE.md` 版本引用同步。

### Cleanup（/simplify）
- 删除死着色器 `assets/grid.glsl`（运行时仅消费 `gridGround.glsl`）+ 修正相关引用；删除自述「不随技能发布」的历史参考 `references/exemplar.md`；取消跟踪误提交的 `scripts/__pycache__/*.pyc` 并新增技能级 `.gitignore`；修正陈旧「4 风格」→「6 风格」计数；`validate_spec.py` 主题文件读取由 4 次/次收口为 1 次（`lru_cache`）；`park-scene.impl.ts` 移除 3 处死 `ground:'light'` 分支；`park-spec.md` 去重 `CameraTourSpec`。

## 2.5.0 - 2026-07-08

### Fixed
- **移除 `hooks.json` 非法 `_comment` 键**：前端 PreToolUse 钩子对象内的 `_comment` 不属于 Claude Code 钩子 schema，已删除；其注释语义并入 hooks.json 顶层 `description`。
- **补齐缺失的 `README.md`**：仓库根插件目录长期无 README（CHANGELOG 历史条目曾引用、但磁盘上不存在），本次新建，含概述、24 技能清单（按类分组，6 个英文第三方技能标注来源）、安装、使用入口。

### Changed（去重与瘦身）
- **模板安装命令三重复收敛**：`backend-workflow`、`net-microservice-generator`、`thirdnet-template-upgrade` 三处逐字重复的「清 NuGet http-cache → 卸载 → --force 安装 → list 核对」命令与 a/b/c/d 注释，抽取到新共享参考 `backend-workflow/references/template-install.md`，三处正文改为一行引用 + 可执行命令。
- **内部源地址单点化**：NuGet / npm 内外网地址散落 5+ 处（`thirdnet-template-upgrade` 单文件内重复 3 次），统一到新参考 `backend-workflow/references/internal-registry.md`（含 npm 外网端口 14873 非 4873 的坑）；`backend-workflow`、`frontend-workflow`、`thirdnet-fullstack`、`thirdnet-template-upgrade` 正文改引用。
- **`thirdnet-template-upgrade` 瘦身**：Phase 4 报告模板（~270 行内联）外移到新参考 `references/report-template.md`；「执行铁律」三处重复（14-25 / 52-63 / 78-83）合并为单一定义节；frontmatter `description` 由 580 字符政令式长段重写为第三人称摘要 + 触发词。正文由 1516 词降至 ~900 词。
- **`design-apple` 拆分（渐进披露）**：19KB（479 行）全内联 SKILL.md 拆为精瘦正文（~165 行：视觉主题原则 + 色板/排版/布局速查 + Do's & Don'ts + Agent 提示词）+ 4 份参考（`color.md` / `typography.md` / `layout.md` / `components.md`，后者含 Admin 模板真实 token 映射与 Element Plus 主题覆盖）。技能自身版本 `1.0.0 → 1.1.0`。
- **`md-to-word` 正文口吻**：由产品文档描述口吻（"将 Markdown 转换为…"）改为祈使指令（"使用 scripts/md_to_docx.py 转换，校验…"）。
- **子代理内联契约精简**：`agents/backend-developer.md`、`agents/frontend-developer.md` 内联重述的共享 API 契约改为「权威源在已加载技能」+ 3 条速记 + 链接到协调技能「共享 API 约定」，去除与 `net-api-developer` / `net-auth` / `api-typescript-spec` 的重复。

### Added（元数据）
- `plugin.json` 补 `homepage`、`repository`、`keywords`；`marketplace.json` 的 `thirdnet-fullstack` 条目补 `homepage`（与其余 4 个第三方插件条目对齐）。
- 新增 7 份参考文件：`backend-workflow/references/{template-install,internal-registry}.md`、`thirdnet-template-upgrade/references/report-template.md`、`design-apple/references/{color,typography,layout,components}.md`（design-apple 的 `references/` 目录为新建，另两目录原有参考）。

### 文档同步
- 仓库根 `CLAUDE.md`：项目结构注释版本号 `v2.2.0 → v2.5.0`、`marketplace v0.46.0 → v0.49.0`；Stop Hook 描述明确为「后端文档门 + 前端文档门 + 全栈质量收尾门」共三个。
- `frontend-workflow` 路由表 `design-apple` 行措辞收紧（落地 Apple 风格视觉系统 / 编写 CSS-SCSS），与 `frontend-design`（设计方向与创意风格）分工更清晰。

### 版本号同步
- `plugin.json`、协调技能 `thirdnet-fullstack/SKILL.md` 的 `metadata.version`、`marketplace.json` 中 `thirdnet-fullstack` 条目 `version` 三处由 `2.4.0 → 2.5.0`；`marketplace.json` 顶层 `metadata.version` 由 `0.48.0 → 0.49.0`。

### Benefits
- 消除命令/地址/契约的多处重复，单一事实源后改一处即生效，降低维护漂移。
- 两个最臃肿的 SKILL.md（template-upgrade、design-apple）回归渐进披露，正文聚焦决策与速查，细节按需读取参考。
- 元数据与文档补齐，插件在 marketplace 中更规范、更易发现。

### 本轮不做（Tier 3，记录在案）
- 技能命名前缀统一（9 个无前缀技能）、`thirdnet-fullstack` 协调技能自命名冲突、frontmatter schema 统一（metadata vs 顶层 version）——级联改动 hooks.json/agents/跨技能引用，风险高，留作下一轮 v3.0 专项。

## 2.4.0 - 2026-07-07

### Added
- **`thirdnet-doc-generator` 支持批量生成（交付套件）**：在原「一次一份」基础上新增「全部 4 类」与「多类子集」批量路径。用户明确点名一类时仍走单类线性 5 步快路径（行为不变）；含糊/泛指（如"生成项目交付文档"）时，Step 1 的 `AskUserQuestion` 把「全部 4 类（交付套件）」作为推荐首选。批量路径核心：Step 2 **共享扫描**一次（采集所选类型采集项的并集，4 类同源、不重复扫 N 遍）→ Step 3 **一次裁剪**（适用全集，保障跨文档一致）→ 新增 Step 3.6 **批量事实确认**（一次合并 `AskUserQuestion` 收集代码无法确定的业务背景/优先级/验收标准/非功能性指标，避免每个填充子代理分别打断用户）→ Step 4 **并行填充**（每类派 1 个 `general-purpose` 子代理并发产出，规避长上下文后半段质量下滑）→ Step 5 多文件输出（逐个转 Word）。

### Changed
- Step 1 由「确定文档类型」改为「确定文档集合」；description 增补触发词「交付套件 / 全套文档 / 四件套 / 一次性生成所有文档」，并把含糊时的推荐默认从「强制单选询问」改为「推荐全部 4 类，其次单类/自定义」。
- Step 3.5 触发条件由「仅当文档类型为用户手册」改为「仅当 用户手册 ∈ 文档集合」（单类用户手册、批量含用户手册均执行逐页截图）。
- `references/doc-scan-guide.md` 通用约定补「批量并集扫描」一条。
- 版本号同步：`plugin.json`、协调技能 `thirdnet-fullstack/SKILL.md` 的 `metadata.version`、`marketplace.json` 中 `thirdnet-fullstack` 条目 `version` 三处由 `2.3.0` → `2.4.0`；`marketplace.json` 顶层 `metadata.version` 由 `0.47.0` → `0.48.0`；`thirdnet-doc-generator` 技能自身 `metadata.version` 由 `1.2.0` → `1.3.0`。

### Benefits
- 交付/归档/验收场景从「跑 4 次技能、扫 4 遍代码、答 4 轮问题」缩短为「一次共享扫描 + 并行填充」，且 4 份文档的模块清单/角色/实体天然一致，消除跨文档漂移。
- 单类定向场景快路径完全不变，无回归。

## 2.3.0 - 2026-07-07

### Changed
- **技能重命名 `doc-generator` → `thirdnet-doc-generator`**：技能目录、`SKILL.md` 的 `name:` 字段、调用 ID（`thirdnet-fullstack:doc-generator` → `thirdnet-fullstack:thirdnet-doc-generator`）同步更新。目录名与 `name:` 字段保持一致（沿用 `thirdnet-fullstack`、`thirdnet-template-upgrade` 的约定）。
- **引用同步**：协调技能 `thirdnet-fullstack/SKILL.md` 的任务路由表与技能清单、`plugin.json` 与 `marketplace.json` 的 description、仓库根 `CLAUDE.md`、技能内 6 个 reference 模板（`user-manual-template` / `user-manual-screenshot-guide` / `requirement-spec-template` / `doc-scan-guide` / `test-case-template` / `system-design-template`）的 prose 自引用，全部由 `doc-generator` 改为 `thirdnet-doc-generator`。
- **版本号同步**：`plugin.json`、协调技能 `thirdnet-fullstack/SKILL.md` 的 `metadata.version`、`marketplace.json` 中 `thirdnet-fullstack` 条目 `version` 三处由 `2.2.0` → `2.3.0`；`marketplace.json` 顶层 `metadata.version` 由 `0.46.0` → `0.47.0`；`thirdnet-doc-generator` 技能自身 `metadata.version` 由 `1.1.0` → `1.2.0`。

### 说明
- `thirdnet-` 前缀此前仅用于品牌/伞型技能（`thirdnet-fullstack` 协调技能、`thirdnet-template-upgrade` 工具技能）；本次为有意的局部前缀扩展，其余交付类技能（`fullstack-review`、`md-to-word`）暂不迁移，保持现状。
- 2.2.0 条目中的 `skills/doc-generator/`、`新增 doc-generator` 等表述为历史记录，按仓库惯例保留不重写。
- `hooks.json`、`agents/*.md`、`README.md` 均不引用该技能，无需改动。

### Benefits
- 技能命名与插件命名空间（`thirdnet-fullstack:`）及品牌前缀（`thirdnet-`）更一致，便于在 marketplace 中识别为 ThirdNet 自有技能。

## 2.2.0 - 2026-07-07

### Added
- **`skills/doc-generator/`（新技能，项目交付文档生成）**：功能开发完成后基于代码库功能模块生成项目交付文档，覆盖需求规格说明书、系统设计文档、用户手册、测试用例文档四类，每类配专属模板（`requirement-spec-template.md` / `system-design-template.md` / `user-manual-template.md` / `test-case-template.md`），并附 `user-manual-screenshot-guide.md`、`custom-doc-guide.md`、`doc-scan-guide.md` 三份操作指南。输出 Markdown 可由 `md-to-word` 转 Word。description 含明确触发词 + AskUserQuestion 兜底确认文档类型。

### Changed
- 技能总数 21 → 24（新增 doc-generator；此前迁入的 fullstack-review、thirdnet-template-upgrade、md-to-word 一并纳入计数）。
- `README.md`、`CLAUDE.md` 中 `thirdnet-fullstack` 版本标注统一为 v2.2.0（修正历史漂移：README 曾标 v1.7.0、CLAUDE 曾标 v2.1.0）。
- `md-to-word` / `thirdnet-template-upgrade` 两个技能的 SKILL.md frontmatter 规范化：顶层 `version:` 迁移为 `metadata.version`，补 `license: MIT` 与 `metadata.author`，与全插件其他 thirdnet 技能风格一致。

### Benefits
- 项目交付文档从手工拼装升级为「扫描代码库 → 套模板 → 一键转 Word」的闭环，doc-generator 产 Markdown、md-to-word 转 docx，两技能协同。
- 插件内技能 frontmatter 结构统一，便于版本跟踪与漂移管理。

## 2.1.0 - 2026-07-06

### Changed
- **`md-to-word` 工具技能迁入插件**：从仓库根 `skills/md-to-word/` 移至 `plugins/thirdnet-fullstack/skills/md-to-word/`，纳入 `thirdnet-fullstack:` 命名空间。`scripts/md_to_docx.py`、`evals/evals.json` 及 10 个 eval fixtures 一并随迁；SKILL.md 内脚本调用路径改用 `${CLAUDE_PLUGIN_ROOT}/skills/md-to-word/scripts/md_to_docx.py`。
- 根目录 `skills/md-to-word/` 删除（git 索引标记 deleted），仓库根不再保留独立技能目录，插件成为唯一来源。

### Benefits
- Markdown 转 Word 能力与全栈开发流程同插件内闭环，无需跨目录引用。

## 2.0.0 - 2026-07-06

### Added
- **`skills/thirdnet-template-upgrade/`（模板升级技能迁入）**：前后端模板升级操作指南（`thirdnet-migrate` / `create-thirdnet-admin`）从独立位置迁入本插件，纳入 `thirdnet-fullstack:` 命名空间。工具只做 diff 对比、AI 全量判定并直接升级文件，覆盖 `references/commands.md` 与 `references/merge-protocol.md`。

### Changed
- 主版本号升至 2.x，标志插件成为完全自包含的全栈开发技能全集（不再依赖任何外部/独立技能目录）。
- 配合 1.9.0 引入的 `fullstack-review` 审查技能与 Stop Hook「全栈质量收尾门」，形成「文档驱动（Stop Hook #1/#2）+ 全栈质量审查（Stop Hook #3）」三重收尾门。

### Benefits
- 模板升级流程由 AI 主导语义判定，工具退化为纯 diff oracle，合并权与判定权收归 AI。

## 1.9.0 - 2026-07-06

### Added
- **`skills/fullstack-review/`（新技能，全栈代码审查与验证）**：填补开发完成后缺少统一验证环节的空白。功能开发完成后对已实现的前后端模块做全方位审查，覆盖七大维度——后端规范遵守、前端规范遵守、跨端契约一致性、业务功能正确性、性能、安全性、文档与流程；严格编排既有规范技能（`net-*` / `vue-*` / `api-typescript-spec` / `thirdnet-fullstack` 的 `代码审查清单` / `开发完成校验` / `约定同步检查清单`），不重述其正文。产出 `review-report.md`（问题清单 + 严重级别 Critical/Major/Minor/Info + 整体优缺点 + 歧义与待确认 + 优先级排序的修改方案 + 阻断结论）。含三份 references：`review-rules.md`（可检查规则目录）、`report-format.md`（严重级别与报告模板、子代理派发 prompt）、`scope-and-vcs.md`（SVN 未提交/最近提交/整个项目三种范围 + git 兜底 + 模块推断）。
- **Stop Hook 第 3 条（全栈质量收尾门）**：在 `hooks.json` 的 Stop 数组新增一个 prompt 钩子——检测到前后端功能性代码变更（`backend/**/*.cs` 或 `frontend/**/src/**/*.{vue,ts,tsx}`）且尚未通过 `fullstack-review` 审查（或仍有 Critical/Major）时，阻断会话结束并提示调用本技能。与既有两条文档完整性 Stop 钩子叠加，形成「文档 + 注释 + 全栈质量」三重收尾门。

### Changed
- 版本号同步：`plugin.json`、协调技能 `thirdnet-fullstack/SKILL.md` 的 `metadata.version`、`marketplace.json` 中 `thirdnet-fullstack` 条目 `version` 三处由 `1.8.0` → `1.9.0`；`marketplace.json` 目录 `metadata.version` 由 `0.43.0` → `0.44.0`。
- `thirdnet-fullstack` 协调技能：任务路由表新增「功能开发完成 / 上线前检查 → 委派 `fullstack-review`」一行；约定同步检查清单补一条「审查发现跨端不一致 → 调 fullstack-review 复核」。
- `backend-workflow` / `frontend-workflow`：「开发完成校验」末尾新增「最终建议调用 `thirdnet-fullstack:fullstack-review` 做全栈审查（由 Stop Hook 强制）」；路由表加入审查入口。
- 仓库根 `CLAUDE.md`：技能总数 20 → 21，新增「质量保障（1 个）：`fullstack-review`」分类；文档驱动开发段补注 Stop Hook 现含全栈质量门。
- `plugin.json` / `marketplace.json` 的 `thirdnet-fullstack` description 更新，体现审查技能与质量收尾门。

### Benefits
- 开发完成后的验证从「碎片化」（6 钩子 + 2 域清单 + 2 交付清单 + 1 同步清单）升级为「一站式全栈审查 + 强制收尾门」，跨端契约不一致、缺权限注解、时间类型错误、缓存误用等高频问题在交付前被统一拦截。
- 审查范围适配目标项目的 SVN 工作流（未提交 / 最近提交 / 整个项目），git 兜底，模块推断自动定位前后端完整产物。
- 报告带严重级别与可执行修改方案，审查与开发职责分离（默认只报告不改码），避免审查客观性被修复动作稀释。

## 1.7.0 - 2026-06-20

### Changed（技能精简与合并，后端 10 → 8，总数 22 → 20）
- **合并 `net-authentication` + `net-rbac` → 新技能 `net-auth`**：认证（AuthN）与授权（AuthZ）本是一个安全域，两技能触发词互锁（auth 列 "Policy"、rbac 列 "授权"/"permission"）、几乎总同时加载。合并为单一 `net-auth` 技能，`crypto-catalog.md` 与 `rbac-flow.md` 作为 references。
- **折叠 `net-database-bulkcopy` → `net-efcore-developer`**：批量操作（BulkCopy / COPY 协议）本就是 EF Core 的窄分支（内存数据走 BulkCopy，已在库数据走 CTE），共享 `[DbBulk]` 故事。`bulk-operations.md` 迁入 efcore references，efcore SKILL 新增「批量数据操作」小节并保留 BulkCopy-vs-CTE 决策指针。
- **后端技能补 `metadata.version`（基线 1.0.0）**：原 10 个后端技能全部缺版本号（前端技能全有），统一补 `license: MIT` + `metadata: {version, author}`，纳入版本跟踪。
- **`reference/` → `references/` 命名统一**：`vue-pinia-best-practices`、`vue-router-best-practices` 目录与内部链接改复数，与多数技能一致；`vue-jsx-best-practices` 按既定决策保留单数不动（已知例外）。
- 同步更新所有引用点：`hooks.json` PreToolUse 钩子（net-auth 替代 net-authentication+net-rbac、net-efcore-developer 吸收 net-database-bulkcopy）、`backend-workflow` 路由表/检查清单/速查表/功能流程、`thirdnet-fullstack` 协调技能、`backend-developer` 子代理、`framework-and-template-catalog.md` 反向索引、`project-spec-template.md`、各跨技能 cross-ref。

### Added
- `skills/net-auth/`（合并自 net-authentication + net-rbac，含 crypto-catalog.md + rbac-flow.md）。

### Removed
- `skills/net-authentication/`、`skills/net-rbac/`、`skills/net-database-bulkcopy/` 三个目录。

### Benefits
- 后端技能 10 → 8（总数 22 → 20），触发词冲突降低、维护面收窄。
- 后端技能纳入版本跟踪，便于跨技术栈（.NET 10 / EF Core 10.x / Npgsql 10.x）漂移管理。

> DI/Startup 去重评估：`di-pipeline-and-startup.md`（项目级 10 步 DI）、`framework-pipeline.md`（框架级管道注册）、`appsettings-management.md`（配置层）经核对分属三个抽象层、无实质重复，未强行合并；仅在 di-pipeline 加交叉引用指针连接两者。

## 1.6.1 - 2026-06-20

### Changed
- **移除独立的 `thirdnet-backend` 与 `thirdnet-frontend` 插件**：自 1.6.0 起本插件已自包含全部前后端技能，两个独立插件成为冗余副本。删除后本插件成为 ThirdNet 前后端开发技能的**唯一来源**。
- 清理描述性引用：`plugin.json`、`hooks/hooks.json`、协调 `SKILL.md` 的「自包含说明」段落、`marketplace.json`、`README.md`、`CLAUDE.md` 中关于"已集成 thirdnet-backend / thirdnet-frontend"与"⚠️ 勿同装"的措辞，改为"唯一来源 / 开箱即用"（被警告的对象已不存在）。
- 协调 `SKILL.md`「自包含说明」段去掉 ⚠️ 同装警告，重述为单插件技能全集。
- `skills/thirdnet-template-upgrade/references/frontend-flow.md` 中 `thirdnet-frontend:frontend-workflow` 改为 `thirdnet-fullstack:frontend-workflow`。

### Removed
- `plugins/thirdnet-backend/`、`plugins/thirdnet-frontend/` 两个目录（git 历史保留）。
- `marketplace.json` 中 `thirdnet-backend`、`thirdnet-frontend` 两个 plugin 条目。

### Benefits
- 消除 1.6.0 记载的「跨插件三处同步」负担——今后技能只需在本插件维护一处。
- 消除「同装导致 PreToolUse 钩子命名空间互斥阻断」的风险（不再有可同装的对象）。

> 注：1.6.0 条目（含"backend/frontend 逐字节不变仍提供"）作为历史记录保留，其结论已被本条目推翻。

## 1.6.0 - 2026-06-20

### Changed
- 由包装型插件重构为**自包含集成型插件**：把 `thirdnet-backend`（10 个后端技能）与 `thirdnet-frontend`（11 个前端技能）的全部技能**复制集成**进本插件 `skills/`，技能命名空间统一为 `thirdnet-fullstack:`，本插件**可独立运行**，无需另装前后端插件
- 协调技能 `thirdnet-fullstack/SKILL.md`：跨插件相对链接本地化（`../backend-workflow/...`、`../frontend-workflow/...`）；原「前置条件检查（依赖前后端插件）」改为「自包含说明」并加 ⚠️ 勿与前后端插件同装的提示
- 两个子代理 `agents/backend-developer.md`、`agents/frontend-developer.md`：由「包装 thirdnet-backend/thirdnet-frontend 插件」改为「专精本插件集成的后端/前端本地技能」，强制技能调用表指向 `thirdnet-fullstack:` 技能
- `plugin.json` 与 `marketplace.json` 中 `thirdnet-fullstack` 条目描述改为反映自包含集成

### Added
- `.claude-plugin/hooks/hooks.json`：合并自前后端插件的 **6 条钩子**（Stop / PreToolUse / PostToolUse 各 2），技能合规检查的 14 个技能字符串统一为 `thirdnet-fullstack:` 前缀；本插件单独安装即具备与前后端插件等价的文档驱动与技能强制调用能力
- 集成进来的 21 个技能（含各自 `references/` 或单数 `reference/` 参考文档）：
  - 后端：`backend-workflow`、`net-api-developer`、`net-efcore-developer`、`net-rbac`、`net-authentication`、`net-cache-use`、`net-background-job`、`net-database-bulkcopy`、`net-enum-dict`、`net-microservice-generator`
  - 前端：`frontend-workflow`、`api-typescript-spec`、`vue-best-practices`、`admin-template-setup`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`vue-enum-dict`、`create-adaptable-composable`、`design-apple`、`frontend-design`

### Removed
- 上一版（未发布）的包装型设计：子代理不再引用 `thirdnet-backend:` / `thirdnet-frontend:` 外部插件技能

### 说明
- `thirdnet-backend` 与 `thirdnet-frontend` 插件本身**逐字节不变**，仍作为单端插件在 marketplace 提供。
- ⚠️ **勿同时安装** `thirdnet-fullstack` 与 `thirdnet-backend` / `thirdnet-frontend`：本插件自带的 PreToolUse 钩子（检查 `thirdnet-fullstack:` 技能）与前后端插件钩子（检查 `thirdnet-backend:` / `thirdnet-frontend:`）命名空间不同，同装会导致编辑同一文件时两个钩子互斥阻断。请二选一。
- 集成为复制（非移动），因此技能内容在 fullstack 与前后端插件中各有一份，后续改动需同步——这是「保留前后端插件 + 自包含 fullstack」的既定代价。
