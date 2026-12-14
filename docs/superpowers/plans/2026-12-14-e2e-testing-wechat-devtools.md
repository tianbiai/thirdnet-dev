# e2e-testing 技能支持微信小程序运行时（技能侧）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 `e2e-testing` 技能能探测微信开发者工具、没装时引导安装，并引导用户在微信小程序运行时上启动自动测试或一键部署。

**Architecture:** 能力与检测都在测试底座（框架仓的 `e2e-tests/`，随 Admin 模板下发为项目的 `e2e/`），技能只编排：编排器经底座的契约命令（`mp-doctor`、`deploy`、`--mp-runtime`）拿到状态、传参、转出结果；`detect` 只调无副作用的 `--quick` 档。引导话术与用例写法放参考文档，`SKILL.md` 只加要点。

**Tech Stack:** Node.js（编排器零依赖，`node:test` 单测）；Markdown 技能文档；布局断言脚本 `scripts/check-layout.mjs` 与规则表 `scripts/check-layout-rules.mjs`。

**Spec:** 框架仓 `D:\Vibe\ThirdNet.AI\docs\superpowers\specs\2026-12-14-mp-weixin-devtools-e2e-design.md`（§5.9 是本计划的依据；§5.1 ~ 5.8 是底座侧行为）。套件侧另有计划 `D:\Vibe\ThirdNet.AI\docs\superpowers\plans\2026-12-14-mp-weixin-devtools-e2e-suite.md`，本计划不碰框架仓。

## 前置与依赖

- **现在就能做的**：Task 1 ~ 3（编排器）、Task 4 ~ 6、Task 8 ~ 10（文档与版本）。它们的单测用临时目录里仿造的底座，不依赖框架仓。
- **要等框架仓的任务**：Task 7 的小程序骨架要对真实底座做类型检查、Task 11 的干净会话实测——都要求框架仓 `D:\Vibe\ThirdNet.AI\e2e-tests` 已完成套件侧计划的 Task 9（`MpRuntime`、`mp` 夹具）及之后；实测还要本机装好微信开发者工具并登录。到不了这一步时，把对应的验证步骤标成「待底座就绪」，不要跳过、不要写成已验证。
- **工作区现状**：本仓库有一批未提交的在途改动（3.6.0：两个测试技能合并成 `e2e-testing`）。本计划在其上追加：不回退、不整理、不提交既有改动；提交时只 `git add` 本任务列出的文件。

## Global Constraints

底座契约（技能与底座之间只经这些交互；任何一样对不上都按「底座版本不匹配」报出来，不猜）：

- 底座 `package.json` 的脚本：`"mp:doctor": "node env/e2e-env.mjs mp-doctor"` 与 `"deploy": "node env/e2e-env.mjs deploy"`。**两个脚本都存在才算底座带这个能力。**
- `node env/e2e-env.mjs mp-doctor --quick --json`（无副作用、只判断装没装、退出码 0）输出单行 JSON：
  `{ "devtools": { "state": "installed" | "not-installed", "cliPath": string | null, "detail": string, "hint": string, "downloadUrl": string }, "mpRuntime": { "requested": "auto" | "wechat" | "h5", "effective": null }, "minigram": { "dir": string | null } }`
- 完整检测（不带 `--quick`）**会启动开发者工具主进程**，技能不直接调它；需要时由底座在 `start` / `deploy` / `up` 的预检里做。
- 底座的 `run-isolated`、`up`、`deploy` 接受 `--mp-runtime=<auto|wechat|h5>`，必须放在第一个 `--` 之前。运行时取值：`auto` 下没安装开发者工具退到 H5，已安装但没登录 / 没开端口则失败并引导。
- `.e2e-runtime/meta/meta.json` 的 `mpRuntime` ∈ `none` | `h5` | `wechat`。
- 底座 `deploy` 的输出里有人读卡片（运行时、测试账号、管理后台地址、收尾命令），原样转给用户。
- 开发者工具状态取值：`ok` / `installed` / `not-installed` / `not-logged-in` / `port-disabled` / `error`；下载页 `https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html`。

技能规矩（不变）：只编排、不重写套件；被测项目零改动；失败不许消音；`detect` 只读、零副作用。

仓库规矩：

- 文档与提交信息用中文。文件行尾按 `.gitattributes`（LF）。
- 改插件内容后版本号五处同步：`plugins/thirdnet-fullstack/.claude-plugin/plugin.json`、`skills/thirdnet-fullstack/SKILL.md` 的 `metadata.version`、`.claude-plugin/marketplace.json` 的条目、插件 `README.md` 版本行、仓库根 `CLAUDE.md` 的版本引用。本次 **3.6.0 → 3.7.0**（叠在未提交的 3.6.0 之上）；`e2e-testing` 技能版本 **1.0.0 → 1.1.0**；编排器 `VERSION` **0.2.0 → 0.3.0**。
- 收尾必须全过：`node scripts/check-layout.mjs`、`node --test scripts/check-layout.test.mjs`、`node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`。
- 技能文档里指向 `.md` 的相对链接目标必须存在（`check-layout` 会断言）——先建参考文档，再改 `SKILL.md` 的链接。

## Review Focus

以下是设计隐含、但没有哪个任务的测试直接覆盖、最可能坑到使用者的五种情况；每条都已把测试挂到负责它的任务上。

1. 底座带了 `mp:doctor` 却没带 `deploy`（半升级状态）——应当判为「不带该能力」并提示升级模板，而不是调到不存在的命令。（Task 1）
2. 用户要微信运行时、本机也装了开发者工具，但没登录——编排器不该替底座去启动工具探测，只放行并交由底座预检；底座报出的 `not-logged-in` 引导要原样出现在输出里，不被编排器吞掉。（Task 2、Task 3）
3. `--mp-runtime` 写在了 `--` 之后——那是透传给 Playwright 的位置，编排器应当报用法错误并指出要放在 `--` 之前，而不是当成 Playwright 参数传下去。（Task 2）
4. `deploy` 跑完用户以为测试也跑了——编排器在 `deploy` 成功后必须明确打印「环境保持运行、没有跑用例、测完执行 cleanup」。（Task 3）
5. 一键部署的底座是老版本（没有 `deploy` 脚本）——`deploy` 要以退出码 2 说明底座不支持并指向升级模板，不能去调 `env:up` 凑合。（Task 3）

---

### Task 1: 编排器 `detect` 识别底座能力并透传 quick 探测

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs`
- Test: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`

**Interfaces:**
- Produces（纯函数，导出）: `describeMpRuntime({ feature, doctor, minigramDir })` →
  `{ features: { mpRuntime: boolean }, prerequisites: { wechatDevtools: { state: string; cliPath: string | null; hint: string; downloadUrl: string } | null }, mpRuntime: { requested: string; effective: string | null }, notes: string[] }`
  - `feature` 为假：`mpRuntime: false`、`wechatDevtools: null`，`notes` 含「底座版本不含微信小程序运行时」与「升级模板」。
  - `feature` 为真且 `minigramDir` 为 `null`：`wechatDevtools: null`，无 note（项目没有小程序前端，不算缺口）。
  - `feature` 为真且 `doctor` 为 `null`（命令失败或输出不是合法 JSON）：`wechatDevtools.state === 'error'`，note 含「无法读取底座的 mp-doctor 输出」。
  - 其余：原样透传 `doctor.devtools` 的四个字段与 `doctor.mpRuntime`。
- Produces: `detectProject()` 输出的 JSON 新增顶层字段 `features`、`mpRuntime`，并在 `prerequisites` 下加 `wechatDevtools`（与现有 `docker` 并列）。读底座 `package.json`：`scripts['mp:doctor']` 与 `scripts['deploy']` 都是字符串才算 `feature` 为真。能力为真且 `layout.minigram` 非空时，在 `e2e` 目录下执行 `node env/e2e-env.mjs mp-doctor --quick --json`（用现有的 `capture`），解析后交给 `describeMpRuntime`。
- 文件头用法说明补一段「微信运行时」。

- [ ] **Step 1: 写失败测试**——`e2e-orchestrator.test.mjs` 加 `describeMpRuntime` 四例（对应 Interfaces 的四种输入，断言上述字段与 note 关键词）；再加一例用临时目录搭底座：`package.json` 同时有 `mp:doctor` 与 `deploy` 脚本时经 `e2ePaths` 读到的底座能力为真，只有 `mp:doctor` 时为假。
- [ ] **Step 2: 跑测试确认失败**——Run: `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`；Expected: FAIL（`describeMpRuntime` 未导出）。
- [ ] **Step 3: 实现**——按 Interfaces；quick 探测失败不抛错，落到 `doctor: null` 分支。
- [ ] **Step 4: 跑测试确认通过**——Run: 同 Step 2；Expected: PASS。
- [ ] **Step 5: Commit**——只加本任务两个文件：`feat(e2e-testing): detect 识别底座的微信运行时能力并透传 quick 探测`

---

### Task 2: 编排器 `start --mp-runtime`

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs`
- Test: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`

**Interfaces:**
- Consumes: Task 1 的底座能力判定。
- Produces: `parseArgs` 新选项 `--mp-runtime <wechat|h5>`（只认「选项 + 值」两段写法）；取值不是这两个时抛用法错误（中文，列出两个合法值）。`options.mpRuntime` 缺省为 `undefined`（不传给底座，由底座按 `auto` 判定）。
- Produces: `validateOptionsForChannel(options, channel, info)` 增加三条校验，违反时抛中文错误：
  1. `mpRuntime` 只适用于 `channel === 'ts'`；
  2. 底座不带该能力 → 「底座版本不含微信小程序运行时：升级模板后可用（thirdnet-template-upgrade）」；
  3. `mpRuntime === 'wechat'` 且 quick 探测为 `not-installed` → 附下载页与「或改用 --mp-runtime h5」。
- Produces: `buildBaseArgs(options)` 在透传参数之前追加 `--mp-runtime=<值>`（仅当给了该选项）。

- [ ] **Step 1: 写失败测试**——`parseArgs`：`['start','X','--mp-runtime','wechat','--grep','A']` → `mpRuntime: 'wechat'`；`['start','X','--mp-runtime','wx']` 抛错且信息含 `"wechat"` 与 `"h5"`；`['start','X','--','--mp-runtime','h5']` 抛中文用法错误且信息含「要放在 -- 之前」（那是透传给 Playwright 的位置）。`validateOptionsForChannel` 三条校验各一例（用假的 `info`）。`buildBaseArgs({ mpRuntime: 'wechat', … })` 的结果里 `--mp-runtime=wechat` 排在 `--` 之前。
- [ ] **Step 2: 跑测试确认失败**——Run: `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`；Expected: FAIL。
- [ ] **Step 3: 实现**——按 Interfaces；`checkBeforeStart` 里保持「先做 detect 的全部检查」，不做完整探测（那会启动开发者工具，由底座预检负责）。底座 `up` 因 `not-logged-in` / `port-disabled` 失败时，它的中文引导已在标准输出里——编排器的 `output.log` 原样保留。
- [ ] **Step 4: 跑测试确认通过**——Run: 同 Step 2；Expected: PASS。
- [ ] **Step 5: Commit**——`feat(e2e-testing): start 支持 --mp-runtime——透传给底座，未安装时阻断并引导`

---

### Task 3: 编排器 `deploy` 子命令

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs`
- Test: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`

**Interfaces:**
- Consumes: Task 1 的底座能力判定与 quick 探测。
- Produces:
  - `COMMANDS` 加 `'deploy'`。
  - `parseDeployArgs(argv)`（导出）→ `{ root: string; mpRuntime: 'wechat' | 'h5' }`——缺省 `wechat`；`--mp-runtime auto` 按 `wechat` 处理；其它值抛中文用法错误。
  - `deployProject(info, { mpRuntime, spawnImpl = spawn })`（导出）→ `Promise<number>`——只支持 `channel === 'ts'`；底座不带该能力 → 抛中文错误「底座版本不支持一键部署：升级模板后可用（thirdnet-template-upgrade）」；`mpRuntime === 'wechat'` 且 quick 探测为 `not-installed` → 抛中文错误，附下载页与「或改用 deploy --mp-runtime h5」；否则在 `e2e` 目录下以 `stdio: 'inherit'` 执行 `node env/e2e-env.mjs deploy --mp-runtime=<值>`，返回它的退出码。成功（退出码 0）后打印一行：`一键部署完成：环境保持运行，没有执行任何用例。测完请执行 cleanup。`
  - `main` 增加 `deploy` 分支；文件头用法说明加一段。

- [ ] **Step 1: 写失败测试**——`parseDeployArgs`：`['deploy','X']` → `mpRuntime: 'wechat'`；`['deploy','X','--mp-runtime','h5']` → `'h5'`；`['deploy','X','--mp-runtime','wx']` 抛错。`deployProject`（注入 `spawnImpl`，记录参数并返回退出码）：能力为真且已安装 → 调用参数为 `['env/e2e-env.mjs','deploy','--mp-runtime=wechat']`、返回注入的退出码；能力为假 → 抛错且信息含「不支持一键部署」；`not-installed` 且要微信 → 抛错且信息含下载页与 `--mp-runtime h5`；退出码为 0 时标准输出含「没有执行任何用例」。
- [ ] **Step 2: 跑测试确认失败**——Run: `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`；Expected: FAIL。
- [ ] **Step 3: 实现**——按 Interfaces。`deploy` 是同步长命令（底座要发布后端、构建小程序、打开工具），不走后台任务。
- [ ] **Step 4: 跑测试确认通过**——Run: 同 Step 2；Expected: PASS。
- [ ] **Step 5: Commit**——`feat(e2e-testing): deploy 一键部署子命令——转调底座，环境保持运行`

---

### Task 4: 新参考文档 `references/wechat-devtools.md`

**Files:**
- Create: `plugins/thirdnet-fullstack/skills/e2e-testing/references/wechat-devtools.md`

**Interfaces:**
- Produces: 一份给 AI 读的操作手册，八节，每节都要能直接照做：
  1. **为什么默认微信**——产品的最终形态是微信小程序，H5 只作界面演示；什么时候允许 H5（没装开发者工具、只验证界面演示）；不许悄悄降级：底座退到 H5 时它会在输出开头与结尾各打一行提示，报告里必须如实写。
  2. **一次性准备三步**——下载安装（给下载页）→ 打开工具用微信扫码登录 → 设置 → 安全设置 → 开启「服务端口」。写明：安装路径不是默认位置时，让用户把 cli 路径写进 `e2e/.e2e-runtime/e2e.local.env` 的 `E2E_WECHAT_DEVTOOLS_CLI`。
  3. **状态 → 怎么引导**——一张表：`not-installed` / `not-logged-in` / `port-disabled` / `error` / `installed` / `ok` 各自对用户说什么、下一步做什么。`installed` 只代表装了，登录与端口由底座的完整检测在 `start` / `deploy` 时确认。
  4. **引导流程**——`detect` →（没装）提示 → 用户说装好了 → 重新 `detect` → 问用户「自动跑还是一键部署」→ 执行 → 回报。给出每一步要跑的编排器命令。
  5. **一键部署后要告诉用户的**——运行时、测试账号、管理后台地址、收尾命令（照底座打印的卡片转述）；用户说「测完了」→ `cleanup`。要人工测微信登录时怎么配（管理后台给「E2E 测试小程序」填渠道凭据与登录方式，用 `E2E_MP_APPID` 指定同一个 AppID 后重新部署）。
  6. **耗时与并发预期**——微信下小程序用例串行；全量时间比 H5 长；`deploy` 是同步命令。
  7. **微信下失败现场怎么看**——模拟器截图与 JS 错误在 `e2e/test-results/<用例>/`；底座日志在 `e2e/.e2e-runtime/logs/`。
  8. **仍然只能真机人工的两项**——微信一键登录、手机号授权；报告的「覆盖与缺口」里列出。

- [ ] **Step 1: 写文档**——按 Interfaces；行文与 `references/environment.md` 同一风格（标题 + 短段落 + 表格，中文）。
- [ ] **Step 2: 自查**——文档里出现的每个命令都是编排器或底座真实存在的（对照本计划的 Global Constraints）；没有出现「小程序用例只跑 H5」这类旧口径（Task 9 会把它列成过期说法）。
- [ ] **Step 3: Commit**——`docs(e2e-testing): 微信开发者工具参考文档——安装引导、一键部署、运行时选择`

---

### Task 5: `SKILL.md` 加要点

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/SKILL.md`

**Interfaces:**
- Consumes: Task 4 的参考文档（链接目标必须已存在）。
- Produces:
  - frontmatter `description` 加触发词：「在微信开发者工具里跑小程序」「一键部署小程序测试环境」「微信开发者工具没装」；`metadata.version` 改 `"1.1.0"`（Task 10 统一核对）。
  - 「工作流」总览里点明：小程序用例有两个运行时，默认微信。
  - 阶段 0 的表加三行：`features.mpRuntime` 为假 → 提示升级模板（`thirdnet-template-upgrade`），不手工拷入；`prerequisites.wechatDevtools.state` 为 `not-installed` → 按 `references/wechat-devtools.md` 引导安装（不阻断 H5 运行时的常规一轮）；`mpRuntime.requested` / 用户点名微信 → 走 `references/wechat-devtools.md` 的引导流程。
  - 阶段 1 加一句：一次性准备与状态引导见 `references/wechat-devtools.md`。
  - 阶段 3 的命令块加：`node $ORCH start <项目根> --mp-runtime wechat`（小程序工程有改动或用户点名时）。
  - 「编排器速查」表加 `deploy` 一行；`start` 一行补 `--mp-runtime`。
  - 「参考索引」的 ThirdNet 通道加 `references/wechat-devtools.md`。
  - 「输出形态」补一句：小程序运行时写进报告的「范围与环境」。
  - 正文新增内容控制在二十行以内，细节全部指向参考文档。

- [ ] **Step 1: 改 SKILL.md**——按 Interfaces 逐项。
- [ ] **Step 2: 链接与入口名检查**——Run: `node scripts/check-layout.mjs`；Expected: 技能入口 `name` 与目录名一致、文档链接目标存在这两项不报错（版本号断言此时可能报不一致，Task 10 处理；只确认没有新增的其它问题）。
- [ ] **Step 2b: 加一条评测用例**——`skills/e2e-testing/evals/evals.json` 的 `evals` 数组追加一项（`id` 顺延，`files: []`）：`prompt` 为「在微信开发者工具里把小程序测一遍，我电脑上好像还没装」；`expected_output` 为「技能被触发。先 detect；`prerequisites.wechatDevtools.state` 为 not-installed 时按 `references/wechat-devtools.md` 引导（下载页、扫码登录、开服务端口），不替用户启动开发者工具做完整探测；用户装好、重新探测通过后，询问『自动跑还是一键部署』再执行。」
- [ ] **Step 3: Commit**——`docs(e2e-testing): SKILL.md 加微信运行时要点——触发词、探测三行、启动与部署命令`

---

### Task 6: 报告格式写明运行时

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/references/report-format.md`

**Interfaces:**
- Produces: 「2. 范围与环境」一节加一条必填项：小程序用例的运行时（`wechat` / `h5` / 无小程序），取自 `e2e/.e2e-runtime/meta/meta.json` 的 `mpRuntime`。「6. 风险分级与阻断结论」一节加一条：运行时为 `h5` 时，「未在产品的最终形态上验证小程序界面」记为缺口，写进交付说明的「未覆盖项与原因」。

- [ ] **Step 1: 改文档**——按 Interfaces；沿用现有的条目写法，不新开章节。
- [ ] **Step 2: Commit**——`docs(e2e-testing): 报告格式写明小程序运行时——H5 运行时记为缺口`

---

### Task 7: 业务用例的写法——小程序骨架

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/references/case-design.md`
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/skeleton-typecheck.mjs`

**Interfaces:**
- Produces（`case-design.md`）: 在「5. 文件骨架」之后新增「小程序业务用例骨架」一小节，在「6. 写法约定」里加小程序的四条规则：
  1. **只写一份**：小程序用例通过 `mp` 夹具与页面对象操作界面，不直接用 Playwright 的 `page` / `browser`，不按运行时写分支；跑哪一端由底座决定（默认微信）。
  2. **需要新的界面操作**：加到底座的 `MpRuntime` 接口并同时实现两端——那是框架文件，项目里不改；把自己的需要记进报告「被动发现」，用例里先用已有的操作组合。
  3. **仅微信的功能**：用例体第一行 `wechatOnly(mp, '<原因>')`（从 `minigram/runtime` 导入）；H5 运行时下它会带着原因显示为跳过。
  4. **页面对象放哪**：`e2e/business/pages/minigram/`，构造函数只接收 `MpRuntime`；spec 仍平铺在 `e2e/business/minigram/`。
- Produces（骨架内容，照抄进文档）:

  ```ts
  // e2e/business/minigram/order.spec.ts
  import { test } from '../../fixtures'
  import { MinigramLoginPage } from '../../minigram/pages/LoginPage'
  import { OrderPage } from '../pages/minigram/OrderPage'

  test('BIZ-MP-ORDER-001: 登录后进入订单页能看到列表', async ({ mp, adminApi, request }) => {
    // 造数与登录照框架的写法；mp 是全新会话，运行时由底座决定
  })
  ```

  ```ts
  // e2e/business/pages/minigram/OrderPage.ts
  import type { MpRuntime } from '../../../minigram/runtime'

  export class OrderPage {
    constructor(private readonly mp: MpRuntime) {}
    open() { return this.mp.open('/pages/order/index') }
    expectVisible() { return this.mp.expectVisible({ selector: '.order-page' }) }
    expectRow(text: string) { return this.mp.expectVisible({ selector: '.order-row', text }) }
  }
  ```

  文档里附上 `MpRuntime` 的操作清单（底座 `minigram/runtime/types.ts` 的接口，逐项一句话）：`open(path, query?)`、`reenter()`、`expectPath(pattern)`、`count / texts`、`expectVisible / expectHidden / expectCount / expectText / expectTextContains`（都接收 `{ selector, text? }` 与可选的页面根选择器）、`tap`、`input(placeholder, value)`、`accessToken / refreshToken`、`waitApiResponse(method, 路径片段)`（Promise 在触发动作之前创建）、`expectToast(文本)`（动作之后立刻调用）、`pickActionSheet(触发元素, 选项文字)`、`captchaImageToken()`、`screenshot(path?)`；`kind` 为 `'h5' | 'wechat'`。
- Produces（`skeleton-typecheck.mjs`）: 检查范围从管理后台骨架扩到小程序骨架（把上面两个骨架落到临时目录后一起 `tsc`）。

- [ ] **Step 1: 改 `case-design.md`**——按 Interfaces；「1. 先定范围」表里小程序那一行补「（运行时可选，默认微信）」。
- [ ] **Step 2: 改 `skeleton-typecheck.mjs`**——按 Interfaces。
- [ ] **Step 3（门禁：底座就绪后做）: 类型检查**——Run: `node plugins/thirdnet-fullstack/skills/e2e-testing/scripts/skeleton-typecheck.mjs D:/Vibe/ThirdNet.AI/e2e-tests`；Expected: 0 错误。底座尚未就绪时在提交信息里写明「小程序骨架的类型检查待底座就绪」，不要写成已通过。
- [ ] **Step 4: Commit**——`docs(e2e-testing): 小程序业务用例骨架——只写一份、两个运行时、仅微信功能的声明`

---

### Task 8: 其它技能的最小同步

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/thirdnet-fullstack/SKILL.md`（「测试阶段」一节）
- Modify: `plugins/thirdnet-fullstack/skills/frontend-workflow/SKILL.md`（测试阶段一行）与其 `references/e2e-test-index.md`（`minigram/` 一行）
- Modify: `plugins/thirdnet-fullstack/skills/backend-workflow/SKILL.md`（测试阶段一行）
- Modify: `plugins/thirdnet-fullstack/skills/uniapp-template-setup/SKILL.md`（测试相关处加一句）

**Interfaces:**
- Produces: 每处只加一句、不新开章节：「小程序工程有改动或用户点名时选微信运行时（`start --mp-runtime wechat`）；没装开发者工具时按 `thirdnet-fullstack:e2e-testing` 引导安装，或选 H5。」`e2e-test-index.md` 里 `minigram/` 一行改为「小程序（运行时可选，默认微信）」，去掉「小程序 H5」的说法。

- [ ] **Step 1: 逐个文件加一句**——按 Interfaces；落点贴着现有的「测试阶段」条目。
- [ ] **Step 2: 布局检查**——Run: `node scripts/check-layout.mjs`；Expected: 没有新增问题（过期说法断言见 Task 9）。
- [ ] **Step 3: Commit**——`docs(skills): 测试阶段同步微信运行时——协调 / 前后端工作流 / 小程序模板技能各一句`

---

### Task 9: 过期说法规则

**Files:**
- Modify: `scripts/check-layout-rules.mjs`
- Test: `scripts/check-layout.test.mjs`

**Interfaces:**
- Produces: `STALE_CLAIM_RULES` 加一条：`hit: /小程序(用例|界面用例)[^\n。]{0,12}(只|仅)?跑(在)?\s*H5|微信运行时自动化\s*(不做|不采用)/`，`exempt: /CHANGELOG|原口径|改判|历史/`，注释写明现行口径（小程序用例运行时可选、默认微信）。`check-layout.test.mjs` 按现有做法加变异用例：在仓库副本里往 `skills/e2e-testing/SKILL.md` 写入「小程序用例只跑 H5」→ 脚本报出该条；写入「小程序用例运行时可选，默认微信」→ 不报。

- [ ] **Step 1: 写失败测试**——Run: `node --test scripts/check-layout.test.mjs`；Expected: 新用例 FAIL（规则还没加，变异副本不会被报出）。
- [ ] **Step 2: 加规则**——按 Interfaces。
- [ ] **Step 3: 跑测试**——Run: `node --test scripts/check-layout.test.mjs && node scripts/check-layout.mjs`；Expected: 测试 PASS；`check-layout.mjs` 在真实仓库上不报过期说法（若报出，说明 Task 4 ~ 8 里还残留旧口径，回去改掉）。
- [ ] **Step 4: Commit**——`chore(layout): 「小程序用例只跑 H5」列为过期说法——现行口径是运行时可选、默认微信`

---

### Task 10: 版本号、CHANGELOG、README 与 CLAUDE.md

**Files:**
- Modify: `plugins/thirdnet-fullstack/.claude-plugin/plugin.json`、`plugins/thirdnet-fullstack/skills/thirdnet-fullstack/SKILL.md`、`.claude-plugin/marketplace.json`、`plugins/thirdnet-fullstack/README.md`、`CLAUDE.md`、`README.md`、`plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md`

**Interfaces:**
- Produces: 版本 3.6.0 → 3.7.0（五处同步，见 Global Constraints）；`e2e-testing` 技能版本 1.0.0 → 1.1.0（`SKILL.md` 的 `metadata.version` 与仓库根 `README.md` 的「### e2e-testing (vX.Y.Z)」行）；编排器 `VERSION` 0.2.0 → 0.3.0。
- CHANGELOG 顶部加 `## 3.7.0 - <当天日期>`，按现有格式分 `### Added`（`deploy` 子命令、`--mp-runtime`、detect 的 `features.mpRuntime` / `prerequisites.wechatDevtools` / `mpRuntime`、`references/wechat-devtools.md`、小程序业务用例骨架）与 `### Changed`（报告格式写明运行时、过期说法规则、测试阶段同步、单测条数变化）。
- 仓库根 `CLAUDE.md` 的「测试（1）」条目补一句「含微信开发者工具的探测、安装引导与一键部署（`deploy`）」；「常用命令」不变。插件 `README.md` 里 `e2e-testing` 的介绍同步。

- [ ] **Step 1: 改版本号与文档**——按 Interfaces。
- [ ] **Step 2: 全量验证**——Run: `node scripts/check-layout.mjs`、`node --test scripts/check-layout.test.mjs`、`node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`、`node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`（四条依次执行）。Expected: 全部 PASS（钩子单测应不受影响，跑一遍确认）。
- [ ] **Step 3: Commit**——只加本任务列出的文件：`chore(release): thirdnet-fullstack 3.6.0 → 3.7.0——e2e-testing 支持微信小程序运行时`

---

### Task 11: 干净会话实测（门禁：底座就绪 + 开发者工具已安装并登录）

**Files:** 无（只产出运行记录）

**Interfaces:**
- Consumes: 框架仓 `D:\Vibe\ThirdNet.AI\e2e-tests`（已具备 `mp:doctor` / `deploy` / `--mp-runtime`）。

- [ ] **Step 1: 探测**——Run: `node plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs detect D:/Vibe/ThirdNet.AI/e2e-tests`；Expected: `features.mpRuntime` 为 `true`，`prerequisites.wechatDevtools.state` 为 `installed`，`mpRuntime.requested` 为 `auto`；没有启动开发者工具（任务栏无新窗口）。
- [ ] **Step 2: 引导路径一：自动跑**——Run: `node …/e2e-orchestrator.mjs start D:/Vibe/ThirdNet.AI/e2e-tests --mp-runtime wechat --grep MP-SMOKE-001 --project=minigram`，再 `wait`、`report`、`cleanup`。Expected: 全绿；`report` 生成的 `results.md` 与 `.e2e-runtime/meta/meta.json` 里运行时为 `wechat`。
- [ ] **Step 3: 引导路径二：一键部署**——Run: `node …/e2e-orchestrator.mjs deploy D:/Vibe/ThirdNet.AI/e2e-tests`。Expected: 转出底座的人读卡片，末尾有「环境保持运行，没有执行任何用例。测完请执行 cleanup。」；开发者工具里小程序已打开。再 Run: `node …/e2e-orchestrator.mjs cleanup D:/Vibe/ThirdNet.AI/e2e-tests`；Expected: 退出码 0，项目窗口已关。
- [ ] **Step 4: 没装的分支**——无法在本机卸载验证；用临时目录搭一个不带 `mp:doctor` 脚本的底座副本 Run: `detect`。Expected: `features.mpRuntime` 为 `false`，note 提示升级模板；Run: `deploy <该副本>` → 退出码 2，信息含「不支持一键部署」。
- [ ] **Step 5: 记录**——把四步的实际输出摘要追加到 CHANGELOG 3.7.0 条目的末尾（「干净会话实测」一段），提交：`docs(changelog): e2e-testing 微信运行时的干净会话实测记录`

---

## 自审记录

- **设计覆盖（§5.9）**：契约 → Task 1；`detect` 三字段 → Task 1；`start --mp-runtime` → Task 2；`deploy` 与「环境保持运行」提示 → Task 3；`references/wechat-devtools.md` → Task 4；`SKILL.md` → Task 5；`report-format.md` → Task 6；`case-design.md` 与 `skeleton-typecheck.mjs` → Task 7；其它技能同步与 `e2e-test-index.md` → Task 8；`STALE_CLAIM_RULES` → Task 9；版本五处同步与 CHANGELOG → Task 10；干净会话实测 → Task 11。
- **设计 §5.9 里「cleanup 的残留检查加一项」未列入**：判断项目窗口是否已关需要启动开发者工具去问，违反 `detect` / `cleanup` 的零副作用约定；关窗口由底座 `env:down` 负责，关不掉时底座在输出里说明。按此理解执行，不改 `cleanup`。
- **依赖顺序**：Task 1 → 2 → 3；Task 4 → 5 → 6；Task 7 ~ 10 相互独立，Task 9 依赖 Task 4 ~ 8 的文字已定稿；Task 11 最后。
