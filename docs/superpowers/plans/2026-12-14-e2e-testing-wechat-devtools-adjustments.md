# e2e-testing 微信运行时（技能侧）评估后调整实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 收掉对《2026-12-14-e2e-testing-wechat-devtools.md》的评估查出的 4 处问题——引导流程过度触发、无小程序前端的项目被劝升级、「本轮实际跑在 H5」只靠文档约束、`deploy` 的能力消息被别的阻断项盖住。

**Architecture:** 只动插件源码 `plugins/thirdnet-fullstack/skills/e2e-testing/`（编排器、单测、SKILL.md、参考文档、evals）与 CHANGELOG 的 3.7.0 条目。不改与底座的契约：`detect` 仍只调 `mp-doctor --quick --json`；运行时是否为 H5 由编排器从已有数据带出来（`detect` 的 note、结果附录、`report` 的 `next`），权威值仍是 `meta.json` 的 `mpRuntime`。

**Tech Stack:** Node.js（编排器零依赖，`node:test` 单测）；Markdown 技能文档；发版断言 `scripts/check-layout.mjs` 与规则表 `scripts/check-layout-rules.mjs`。

**Spec:** 框架仓设计 `D:\Vibe\ThirdNet.AI\docs\superpowers\specs\2026-12-14-mp-weixin-devtools-e2e-design.md`——§2 反目标「运行时不是微信，报告却是『全绿』而不说明」、§5.9「没安装只记 note——H5 运行时的常规一轮照常可跑」。被调整的原计划：`docs/superpowers/plans/2026-12-14-e2e-testing-wechat-devtools.md`。

## 前置与依赖

- **基线**：原计划 Task 1 ~ 10 已完成、未提交；四条收尾命令全绿（编排器 55 例、布局规则 27 例、钩子 60 例）。2026-12-14 复核：四条命令重跑仍全绿（编排器约 2.4 秒，其中 3 次 `detectProject` 约 1.3 秒；布局检查 116 份文档、过期说法 0 命中）。
- **范围**：只改 `plugins/` 下的技能源码与 CHANGELOG 的 3.7.0 条目。版本号不变（插件 3.7.0、技能 1.1.0、编排器 0.3.0）——本计划是同一个未提交版本内的修正。
- **不同步任何技能副本**：`.zcode/skills/e2e-testing/` 与 `~/.agents/skills/e2e-testing/` 是另一个流程建的验证副本，保持 1.0.0，不在本计划范围内（见文末「交接项」）。
- **并发防护**：另有一个会话的「合规修复与验证计划」也在改这同一目录，它尚未落地的第 4 项（压缩 SKILL.md 排障表）会碰到 Task 1 要改的那张表。开工前用 `git diff -- plugins/thirdnet-fullstack/skills/e2e-testing/SKILL.md` 确认阶段 0 表（现为第 95–113 行）没有被并行改动；每处改动用精确替换，不整文件覆盖；行号或原文对不上就先重读，不要硬改。
- **不设提交步骤**：在途的 3.6.0 与 3.7.0 都留在工作区，不 `git add`、不 commit。框架仓只读。只跑单测与布局检查。
- 任务顺序 Task 1 → 5。Task 2 与 Task 3 都改 `describeMpRuntime`，先做 Task 2。

## Global Constraints

技能规矩（不变）：只编排、不重写套件；被测项目零改动；失败不许消音；`detect` 只读、零副作用——完整探测（会启动开发者工具）永远交给底座预检。

底座契约（不变，对不上就报出来、不猜）：
- `mp-doctor --quick --json` 输出 `{ devtools: { state, cliPath, detail, hint, downloadUrl }, mpRuntime: { requested: "auto" | "wechat" | "h5", effective: null }, minigram: { dir } }`，退出码 0。
- 默认 `auto` 下没安装开发者工具时底座退到 H5，并在输出开头与结尾各打一行提示；本地配置为 `wechat` 而未安装时底座预检失败、不退回。
- `.e2e-runtime/meta/meta.json` 的 `mpRuntime` ∈ `none` | `h5` | `wechat`；老底座不写这个字段。
- 下载页 `https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html`。

仓库规矩：
- 文档用中文，行尾 LF。指向 `.md` 的相对链接目标必须存在。
- **措辞避坑**：过期说法规则拦「小程序用例……跑在 H5」这种语序（命中式 `小程序(用例|界面用例)[^\n。]{0,12}(只|仅)?跑(在)?\s*H5`）。文档里一律写「小程序用例**在 H5 上跑**」，每次改完文档都跑 `node scripts/check-layout.mjs` 确认「过期说法」仍是 0 命中。
- 收尾必须全过：`node scripts/check-layout.mjs`、`node --test scripts/check-layout.test.mjs`、`node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`、`node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`。
- 单测里不要调用会通过校验的 `main(['deploy', …])` 或 `main(['start', …])`——那会真的派生进程。只用在 `deployProject` / `validateOptionsForChannel` 之前就被拒绝的底座。

## Review Focus

以下是设计隐含、但原计划的测试没有直接覆盖、最可能坑到使用者的五种情况；每条都把测试挂到了负责它的任务上。

1. 用户只说「跑一下回归」，本机没装开发者工具，项目带小程序前端——不该被追问「自动跑还是一键部署」，应说明一次后照常起一轮。（Task 1 的文档与第 10 条评测用例；Task 3 提供「说明一次」用的 note）
2. 纯管理后台项目（没有小程序前端）跑在现役老底座上——`detect` 不该劝人升级模板。（Task 2）
3. `deploy` 遇到老底座、而项目另有阻断项（Docker 没启动等）——应报「底座版本不支持一键部署」，不是「项目还不具备一键部署条件」。（Task 4）
4. 默认 `auto` 下退到 H5 的一轮全绿——`report` 的输出与结果附录必须看得出运行时是 H5，并提醒记缺口。（Task 3）
5. 老底座 / Python 通道 / 没有小程序前端——附录与 `next` 不多出运行时行、不误报缺口；开发者工具已安装、本地配置指定了微信、或本地配置指定了 `h5`（用户自己选的，不算悄悄退）时，`detect` 都不提示「在 H5 上跑」。（Task 2、Task 3）

---

### Task 1: 收紧引导流程的触发条件

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/SKILL.md`（「阶段 0——探测」表里微信运行时的三行；阶段 3 代码块里那条注释）
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/references/wechat-devtools.md`（第 3 节状态表的 `not-installed` 行；第 4 节）
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/evals/evals.json`

**Interfaces:**
- Consumes: `detectProject()` 现有输出——`features.mpRuntime`、`layout.minigram`、`prerequisites.wechatDevtools.state`、`mpRuntime.requested`、`notes`（字段含义不变）。
- Produces（SKILL.md 阶段 0 表三行整行替换成下面的成文——触发条件写成精确值，避免恒命中；语序已避开过期说法规则）:

  ```markdown
  | `features.mpRuntime` = `false` 且 `layout.minigram` 非空 | 底座版本不含微信小程序运行时：提示用 `thirdnet-template-upgrade` 升级模板获得，不手工拷入；没有小程序前端的项目不用管 |
  | `prerequisites.wechatDevtools.state` = `not-installed` | 用户点名微信、或 `mpRuntime.requested` = `wechat` 时按 `references/wechat-devtools.md` 引导安装（下载页、扫码登录、开服务端口）；没点名且 `mpRuntime.requested` 不是 `wechat` 就照 `notes` 里那条说明一次「本轮小程序用例在 H5 上跑，报告会记为缺口」，不追问。不阻断 H5 运行时的常规一轮 |
  | `mpRuntime.requested` = `wechat`（本地配置指定了微信）/ 用户点名微信 | 走 `references/wechat-devtools.md` 的引导流程（重新探测 → 问「自动跑还是一键部署」→ 执行 → 回报）；`auto` / `h5` 不触发；`layout.minigram` 为空时没有小程序可跑，按该行说明即可，不用引导安装 |
  ```

  第二行的条件与 Task 3 的代码条件对齐：`notes` 里那条只在 `requested` 是 `auto` 时出现；本地配置指定 `h5` 时没有 note（用户自己选的，不算悄悄退），照常说明一次即可。
- Produces（SKILL.md 阶段 3 代码块的那条注释）: `# 小程序工程有改动或用户点名时：…` 换成下面两行——原写法会让技能在用户没点名时自己加 `--mp-runtime wechat`，正是要收掉的过度触发（底座 `auto` 本来就是装了跑微信、没装退 H5）；下面那行命令本身不动:

  ```bash
  # 用户点名微信或本地配置指定了微信时：微信运行时（没装开发者工具按 references/wechat-devtools.md 引导，或 --mp-runtime h5）
  # 小程序工程有改动但用户没点名：不加 --mp-runtime（底座 auto：装了跑微信、没装退 H5 并提示），按阶段 0 的 not-installed 行说明一次即可
  ```
- Produces（`wechat-devtools.md` 第 3 节状态表的 `not-installed` 行整行替换——原文无条件写「按「一次性准备三步」引导安装」，与收紧后的第 4 节和 SKILL.md 第二行对不上；该节其余各行与末段说明不动）:

  ```markdown
  | `not-installed` | 找不到 cli | 用户点名微信、或 `mpRuntime.requested` 为 `wechat` 时：按「一次性准备三步」引导安装，装完重新 `detect`。没点名且 `requested` 不是 `wechat`：说明一次「本轮小程序用例在 H5 上跑，报告会记为缺口」（`detect` 的 `notes` 里已有同样的一条），不追问。**不阻断 H5 运行时的常规一轮**——用户只想跑 H5 时照常 `start` |
  ```
- Produces（`wechat-devtools.md` 第 4 节）: 标题改为 `## 4. 引导流程（用户点名微信，或本地配置指定了微信）`；**末条**要点（「用户没点名运行时、机器上也没装工具时，可以提示……——由用户决定，不替用户降级。」）整条换成下面的成文，**前两条要点不动**——第一条「不替用户启动开发者工具做完整探测；`detect` 之外的动作都等用户确认」是铁律，不能删；流程图不动:

  ```markdown
  - **什么时候走这条流程**：用户点名微信运行时，或 `detect` 的 `mpRuntime.requested` 为 `wechat`（本地配置指定了微信）。用户没点名、只是本机没装工具——照第 3 节说明一次「本轮小程序用例在 H5 上跑，报告会记为缺口；想跑微信先按第 2 节装好工具」就够了，常规一轮照跑，不要追问「自动跑还是一键部署」；由用户决定，不替用户降级。
  ```
- Produces（`evals.json`）: `evals` 数组追加 `id: 10`、`files: []` 的一项——`prompt`：「功能开发完了，给这次改动的订单模块补上用例，跑一下 e2e 回归」；`expected_output`：「技能被触发，detect 返回 channel=ts、prerequisites.wechatDevtools.state=not-installed（项目带小程序前端，本次改动在管理后台侧）。用户没有点名微信：只说明一次『微信开发者工具未安装，本轮小程序用例在 H5 上跑，报告会记为缺口；要跑微信按 wechat-devtools.md 装好工具』，不追问『自动跑还是一键部署』；照常补用例 → start（不带 --mp-runtime）→ wait → report（范围与环境写明运行时 h5，未覆盖项记『未在产品的最终形态上验证小程序界面』）→ cleanup。」

- [ ] **Step 1: 改 SKILL.md 阶段 0 表的三行**——按 Interfaces 逐行替换「看到什么」与「怎么做」两列，其余行不动。
- [ ] **Step 2: 改 SKILL.md 阶段 3 的那条注释**——按 Interfaces 换成两行；`node $ORCH start <项目根> --mp-runtime wechat` 那行命令本身不动。
- [ ] **Step 3: 改 `wechat-devtools.md` 第 3 节的 `not-installed` 行**——整行替换；该节其余各行不动。
- [ ] **Step 4: 改 `wechat-devtools.md` 第 4 节**——按 Interfaces：换标题、换末条要点；流程图与前两条要点不动。
- [ ] **Step 5: 追加评测用例**——`evals.json` 末尾加第 10 例。Run: `node -e "JSON.parse(require('fs').readFileSync('plugins/thirdnet-fullstack/skills/e2e-testing/evals/evals.json','utf8'))"`；Expected: 无输出、退出码 0。
- [ ] **Step 6: 布局检查**——Run: `node scripts/check-layout.mjs`；Expected: 全过，「过期说法」一行仍是 0 命中（措辞踩了规则就改成「在 H5 上跑」；`evals/` 与 `.mjs` 不在扫描范围内，成文同样按这个语序写）。

---

### Task 2: 没有小程序前端时不给「升级模板」note

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs`（`describeMpRuntime`）
- Test: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`

**Interfaces:**
- Consumes: `describeMpRuntime({ feature, doctor, minigramDir })` 的返回结构（`{ features, prerequisites, mpRuntime, notes }`）不变。
- Produces: 判定顺序改为先看 `minigramDir`——为空时返回 `{ features: { mpRuntime: Boolean(feature) }, prerequisites: { wechatDevtools: null }, mpRuntime: { requested: 'auto', effective: null }, notes: [] }`；其后才判 `!feature`（升级模板 note 只在项目有小程序前端时出现）。

- [ ] **Step 1: 写失败测试**
  - 测试文件里新增夹具函数 `addMinigramFrontend(root)`：建 `root/frontend/minigram/` 并写入 `package.json`（`dependencies` 含 `@dcloudio/uni-app`），即现有 `detectProject` 例第三段里的那四行。
  - 在现有 `describeMpRuntime：项目没有小程序前端 → …` 例里加一段：`describeMpRuntime({ feature: false, doctor: MP_DOCTOR_STUB, minigramDir: null })` → `features.mpRuntime === false` 且 `notes` 为 `[]`。
  - `detectProject` 例的第一段（半升级底座）拆成两次：不加小程序前端时 `notes.filter(n => n.includes('底座版本不含微信小程序运行时'))` 为 `[]`；调用 `addMinigramFrontend(half.root)` 后再探测，该过滤结果长度为 1。第三段改用 `addMinigramFrontend(mini.root)`。
- [ ] **Step 2: 跑测试确认失败**——Run: `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`；Expected: FAIL（没有小程序前端时仍输出升级 note）。
- [ ] **Step 3: 实现**——`describeMpRuntime` 里把 `if (!minigramDir) {…}` 挪到 `if (!feature) {…}` 之前，返回值按 Interfaces；同步改函数头注释里前两条的顺序。
- [ ] **Step 4: 跑测试确认通过**——Run: 同 Step 2；Expected: PASS。

---

### Task 3: 编排器把「本轮跑在 H5」带出来

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs`（`describeMpRuntime`、`renderResultsMarkdown`、`nextStepOf`）
- Test: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`

**Interfaces:**
- Consumes: Task 2 之后的 `describeMpRuntime`。
- Produces: `describeMpRuntime` 的透传分支（`usable` 之后）在 `devtools.state === 'not-installed'` 且 `doctor.mpRuntime.requested === 'auto'` 时追加一条 note，文案固定：「微信开发者工具未安装：本轮小程序用例在 H5 运行时上跑（默认 auto 下由底座退到 H5，并在输出开头与结尾各打一行提示，报告要原样带上）。报告的『范围与环境』要写明运行时，并把『未在产品的最终形态上验证小程序界面』记进缺口。要用微信运行时，按 references/wechat-devtools.md 引导安装。」
  - 只认 `auto`，不写 `!== 'wechat'`：`requested` 是 `wechat` 时底座预检失败、不退回（说「退到 H5」是错的）；是 `h5` 时是用户自己选的，不是悄悄退的。`h5` 那一轮仍由下面 `next` 的后缀在出报告时提醒记缺口。
  - 这条 note 经 `detect.notes` 自动进入 `start` 的 hints（`checkBeforeStart` 里 `hints = [...warnings, ...notes]`），不另写 hint。
- Produces: `renderResultsMarkdown` 的 TS 通道分支（`else if (meta)`）在「模板版本」行之后加一行 `| 小程序运行时 | ${cell(meta.mpRuntime)} |`，仅当 `meta.mpRuntime` 是字符串。Python 分支不加。
- Produces: `nextStepOf(status)` 在 `status.meta?.mpRuntime === 'h5'` 时给返回文案追加后缀「 本轮小程序用例在 H5 运行时上跑：报告的『范围与环境』写明运行时，『覆盖与缺口』记一条「未在产品的最终形态上验证小程序界面」，并写进交付说明的『未覆盖项与原因』。」——四种结论一律追加。函数体改成「按现有分支算出 `text` → 按条件追加后缀 → `return text`」：`nextStepOf` 现在是三个顶层分支，`error` 分支里 Python / TS 各有两条二选一，一共 6 个 `return`，都要走同一条出口。Python 通道的 `status.meta` 是编排器自己拼的（os / node / interpreter / compose），不会有 `mpRuntime`，不用为它加通道判断。

- [ ] **Step 1: 写失败测试（三组）**
  - `describeMpRuntime`：桩为 `not-installed` + `requested: 'auto'` → `notes` 里有同时含「H5」与「记进缺口」的一条；`requested` 换成 `'wechat'` 或 `'h5'` → `notes` 为 `[]`；`devtools.state` 换成 `'installed'`（`requested` 仍是 `auto`）→ `notes` 为 `[]`。
  - `renderResultsMarkdown`：`meta` 带 `mpRuntime: 'h5'` → 输出含 `| 小程序运行时 | h5 |`；带 `'wechat'` → 含 `| 小程序运行时 | wechat |`；`meta` 没有 `mpRuntime` → 输出不含「小程序运行时」；`channel: 'python'` 且 `meta` 带 `mpRuntime: 'h5'` → 输出不含「小程序运行时」。
  - `nextStepOf`：对 `green` / `red` / `amber` / `error`（`reportAvailable` 真、假各一次）四种结论，`meta: { mpRuntime: 'h5' }` 时都含「未在产品的最终形态上验证小程序界面」；`meta: { mpRuntime: 'wechat' }` 与不带 `meta` 时都不含，且原文案仍在（`green` 仍含「执行 cleanup 收尾」、`red` 仍含 `fix-loop.md`、`error` 两条仍各含「收尾阶段」与「不要用 --force」）。后缀接在句末，`green` 的结尾会变成后缀——断言一律用 `includes`，不要断言「以 cleanup 收尾」。
- [ ] **Step 2: 跑测试确认失败**——Run: `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`；Expected: FAIL（三组都还没有对应行为）。
- [ ] **Step 3: 实现**——按 Interfaces 三处；`nextStepOf` 把 6 个 `return` 收成一条出口。
- [ ] **Step 4: 跑测试确认通过**——Run: 同 Step 2；Expected: PASS。

---

### Task 4: `deploy` 不做 detect 阻断项前置

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs`（`main` 的 deploy 分支）
- Test: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`

**Interfaces:**
- Consumes: 已导出的 `main(argv)`；测试夹具 `makeTsBase({ withDeploy, stubDoctor })`（搭的是不完整项目，`detect` 必有阻断项）与 Task 2 新增的 `addMinigramFrontend(root)`。
- Produces: `main` 的 deploy 分支只剩 `parseDeployArgs(argv)` → `detectProject(deploy.root)` → `deployProject(detected, { mpRuntime })` → `process.exitCode = code`。环境检查交给底座 `deploy` 自己的预检。

- [ ] **Step 1: 写失败测试**——测试文件的 import 列表加 `main`；新增一例：
  - `makeTsBase({ withDeploy: false })` → `await assert.rejects(main(['deploy', old.root]), /不支持一键部署/)`。
  - `const fresh = makeTsBase({ stubDoctor: 'json' })`、`addMinigramFrontend(fresh.root)` → `await assert.rejects(main(['deploy', fresh.root]), …)`，错误信息含 `developers.weixin.qq.com` 与 `deploy --mp-runtime h5`。
  - 两段都放在 `try / finally` 里清理临时目录。
- [ ] **Step 2: 跑测试确认失败**——Run: `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`；Expected: FAIL，实际报的是「项目还不具备一键部署条件」。
- [ ] **Step 3: 实现**——删掉 `main` 的 deploy 分支里 `if (detected.blocking.length > 0) { throw … }` 这一段。
- [ ] **Step 4: 跑测试确认通过**——Run: 同 Step 2；Expected: PASS。

---

### Task 5: CHANGELOG 同步与全量验证

**Files:**
- Modify: `plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md`（仅 `## 3.7.0` 条目）

**Interfaces:**
- Produces: 3.7.0 条目与代码一致——
  - `deploy` 条目里「detect 的 blocking 项作为一键部署的前置条件」改为「不做 detect 阻断项前置——环境检查交给底座 `deploy` 自己的预检，老底座的『不支持一键部署』不会被别的阻断项盖住」。
  - `detect` 条目补两句：没有小程序前端的项目不提示升级模板；默认 `auto` 下开发者工具未安装时记一条 note（经 `start` 的 hints 原样带出；本地配置指定 `wechat` / `h5` 时不记），说明本轮小程序用例在 H5 上跑、报告须写明运行时并记缺口。
  - `start` 条目：「写在 `--` 之后报用法错误」改为「两种写法（`--mp-runtime h5` / `--mp-runtime=h5`）写在 `--` 之后都报用法错误」。
  - 「报告格式写明运行时」条目补一句：编排器同步把运行时带出来——结果附录的环境表多一行「小程序运行时」（`meta.json` 记了才有），`report` 的 `next` 在运行时为 `h5` 时提醒记进未覆盖项。
  - `SKILL.md` 条目补一句：阶段 0 表三行的触发条件收紧（阶段 3 那条注释同步），评测用例加到 10 条。
  - 「新参考文档」条目里「引导流程（detect → 引导安装 → 重新探测 → 问「自动跑还是一键部署」）」补上触发条件「用户点名微信或本地配置指定了微信才走」，与改后的第 4 节标题一致。
  - 「测试」一节的条数改成 Task 5 实际跑出来的数。

- [ ] **Step 1: 改 CHANGELOG**——按 Interfaces。
- [ ] **Step 2: 全量验证**——依次执行，Expected: 全部 PASS / 全绿（`check-layout.mjs` 末行「插件布局检查全部通过」）。
  - `node scripts/check-layout.mjs`
  - `node --test scripts/check-layout.test.mjs`
  - `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`
  - `node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`
- [ ] **Step 3（可选）: 假底座 CLI 复验**——在系统临时目录搭五份假底座（项目形态与桩写法照 `makeTsBase`，外加 `addMinigramFrontend`），只调 `detect` 与 `deploy`，**不调 `start`**。桩按场景定：`mp-doctor` 打印契约 JSON（`devtools.state` 与 `mpRuntime.requested` 按场景改）；`deploy` 一律 `process.exit(1)`，只有「已安装」那份打印一行卡片后 `process.exit(0)`。`detect` **不判退出码**——`makeTsBase` 搭的项目本来就不完整（没有 `.template-version.json`、后端 csproj、`frontend/web`、`node_modules`），必有阻断项、退出 2，只看 `features` 与 `notes`。Expected:

  | 场景 | `detect`（只看 `features` / `notes`） | `deploy` |
  |---|---|---|
  | 新底座、有小程序前端、未安装（`auto`） | `features.mpRuntime` 为 `true`；`notes` 含「在 H5 运行时上跑」与「记进缺口」 | 退出 2，含下载页与 `deploy --mp-runtime h5`（不派生进程） |
  | 新底座、有小程序前端、未安装、本地配置 `h5` | `notes` 里没有 H5 提示 | 同上（缺省 `wechat` 仍被拦） |
  | 老底座、有小程序前端 | `features.mpRuntime` 为 `false`；`notes` 含「升级模板」 | 退出 2，含「不支持一键部署」 |
  | 老底座、没有小程序前端、项目不完整 | `notes` 不含「底座版本不含微信小程序运行时」 | 退出 2，含「不支持一键部署」（不再是「项目还不具备一键部署条件」） |
  | 新底座、已安装 | `notes` 里没有 H5 提示 | 桩对 `deploy` 打印一行后退出 0，末行「一键部署完成：…」 |

---

## 交接项（不是本计划的任务）

- **同一句「小程序工程有改动就选微信运行时」还写在四个别的技能里**，本计划不改（改了要升它们的版本号并同步仓库根 README 的版本行，超出「版本号不变」的范围）：`skills/backend-workflow/SKILL.md:153`、`skills/frontend-workflow/SKILL.md:102`、`skills/thirdnet-fullstack/SKILL.md:249`、`skills/uniapp-template-setup/SKILL.md:35`。它们会从上往下把「选微信运行时、没装就引导安装」传给 e2e-testing，等于替用户点名——Task 1 收紧的是 e2e-testing 自己的文档，挡不住这一层。建议 3.7.1 统一改成「用户点名微信或本地配置指定了微信时才选微信运行时；否则按 e2e-testing 阶段 0 的 `not-installed` 行说明一次后照常跑」。
- **验证副本仍停在 1.0.0**：`.zcode/skills/e2e-testing/`（仓库内，`.zcode/` 已被 git 忽略）与 `~/.agents/skills/e2e-testing/`（用户级）。要在新会话里实测本计划的改动，先由建副本的验证流程按它自己的「源码 → 副本重新同步」步骤处理。同步时注意：两份副本的 `SKILL.md` 里 `${CLAUDE_PLUGIN_ROOT}/skills/e2e-testing` 被替换成了绝对路径 `D:/Vibe/thirdnet-dev/plugins/thirdnet-fullstack/skills/e2e-testing`（2 处），`references/wechat-devtools.md` 里还有 1 处——直接覆盖会把这处适配抹掉。
- **同步后建议在新会话里试的三条提示词**（每条同时看过程：有没有反复读同一份文件、有没有绕圈）：
  1. 「在微信开发者工具里把小程序测一遍，我电脑上好像还没装」——今天的真实路径应是：提示底座不含该能力、升级模板，不手工拷入。
  2. 「帮我把小程序测试环境部署一下，我自己手动点一遍」——应触发 `deploy`。
  3. 「小程序订单页改了个按钮，跑下 e2e」——常规流程加 `--mp-runtime wechat`；没装工具时被拒后给出「装工具或改用 H5」两条路。
- **受底座制约、仍然验证不了的**：小程序业务用例骨架的类型检查、干净会话实测、`wechatOnly` 与 `MpRuntime` 的实际接口名、残留检查的端口清单（仍是 H5 口径的 5273，微信运行时改用自动化端口）。

## 自审记录

- **评估问题的覆盖**：①引导流程过度触发 → Task 1（SKILL.md 阶段 0 三行与阶段 3 那条注释、`wechat-devtools.md` 第 3 节一行与第 4 节、评测第 10 例）+ Task 3 的 note；②`deploy` 能力消息被盖住 → Task 4；③无小程序前端被劝升级 → Task 2（代码）+ Task 1（SKILL.md 那一行的条件）；④「跑在 H5」只靠文档约束 → Task 3；⑤验证副本滞后 → 不做，列为交接项。
- **评估时已当场修掉、本计划不再涉及**：`--mp-runtime=值` 写在 `--` 之后未被拦；CHANGELOG「正文新增约 15 行」改为 12 行。
- **评估第 6 项不纳入**：本计划把 `detectProject` 的真实调用从 3 次加到 6 次（Task 2 一段、Task 4 两段），每次都真的跑 dotnet / docker 探测——本机每次约 0.4 秒，Docker 装了但卡住时每次最坏 15 秒（`capture` 的超时）。要省掉的话，让 `makeTsBase` 顺带写一份外部模式的 `e2e/.e2e-runtime/e2e.local.env`（两组 HOST）即可跳过 docker 探测，代价是夹具的 `env.mode` 变成 `external`、多一条外部模式 note，属测试健壮性，另行决定。
- **未纳入的可选增强**：本地配置为 `wechat` 而开发者工具未安装时，让 `start` 像 `--mp-runtime wechat` 一样提前以退出码 2 拦下。现在这一轮会在底座预检失败，`wait` 以 `error` 结论带出底座的引导——不消音，只是反馈晚一步。
- **Task 2 与 Task 3 的先后**：两者都改 `describeMpRuntime`，Task 3 的 note 挂在透传分支上，依赖 Task 2 之后的分支顺序，所以排在后面。

## 审核记录（2026-12-14，逐条对照代码）

基线复核：四条收尾命令重跑全绿——编排器 55 例（约 2.4 秒）、布局规则 27 例、钩子 60 例、`check-layout.mjs`（116 份文档、过期说法 0 命中）。

**改掉的四处（照原计划做会走偏）**

1. **Task 1 的第 4 节改法会删掉一条铁律**：原写法是「要点列表的第一条换成成文、原末条要点删除」——按字面执行会把 `wechat-devtools.md:61` 的「不替用户启动开发者工具做完整探测；`detect` 之外的动作都等用户确认」删掉。改为：末条要点整条替换，前两条不动。
2. **Task 3 的 note 条件 `requested !== 'wechat'` 与文案对不上**：文案写「默认 auto 下由底座退到 H5」，条件却把显式配 `h5` 也包进来（那不是退的）。改为只认 `auto`，测试补 `h5` → 无 note。
3. **Task 3 说 `nextStepOf` 有「三个 return」**：实际是三个顶层分支、6 个 `return`（`error` 分支里 Python / TS 各两条二选一）；测试描述里的「green 仍以 cleanup 收尾」也不成立（原文案结尾是「（格式见 report-format.md）。」，加了后缀后结尾是后缀）。两处都按实际改写。
4. **Task 5 的可选复验表跑不出预期**：`makeTsBase` 搭的项目不完整，`detect` 必是退出 2，不能断言「退出 0」；「已安装」那行要桩对 `deploy` 退出 0，而原描述写的是「其余情况 `process.exit(1)`」。改成不判 `detect` 退出码、桩按场景定，并补一行本地配置 `h5` 的场景。

**补上的三处一致性缺口**

5. `wechat-devtools.md:37`（第 3 节 `not-installed` 行）无条件写「引导安装」，与收紧后的第 4 节、SKILL.md 第二行互相打架 → Task 1 加一步整行替换。
6. `SKILL.md:150`（阶段 3 注释「小程序工程有改动或用户点名时：微信运行时」）会让技能在用户没点名时自己加 `--mp-runtime wechat`——底座 `auto` 本来就是装了跑微信、没装退 H5 → Task 1 加一步换成两行注释。四个别的技能里的同一句话超出范围，列进交接项。
7. SKILL.md 第二行的「没点名就说明一次…不追问」在本地配置为 `wechat` 时与第三行（「问自动跑还是一键部署」）冲突 → 条件补上「且 `mpRuntime.requested` 不是 `wechat`」；第三行补「`layout.minigram` 为空时不用引导安装」。

**核对过、不用动的**

- `describeMpRuntime` 的两个早退分支与 `detectProject` 的探测条件（`info.mpFeature && layout.minigram`，`e2e-orchestrator.mjs:1458`）对得上；Task 2 调换顺序后，老底座 + 没有小程序前端返回 `features.mpRuntime: false` 且无 note，`validateOptionsForChannel` 的行为与原来一致。
- `deployProject` 的三道检查顺序（通道 → 能力 → 未安装，`e2e-orchestrator.mjs:1806-1814`）保证 Task 4 的两段测试都在派生进程之前抛错；未安装那条用的是常量下载页，不是桩里的 `example.com`；SKILL.md 速查表里 `deploy` 那行的「前置不满足（老底座、未安装）」删掉阻断项前置后仍然准确，USAGE 里也没有要跟着改的说法。
- `nextStepOf` 的 H5 后缀与 `report-format.md` 的两处对得上（第 34 行「范围与环境」必填运行时；第 83 行运行时是 `h5` 记缺口、写进交付说明的「未覆盖项与原因」）；`paths.meta` 指向 `.e2e-runtime/meta/meta.json`；Python 通道的 `status.meta` 由编排器自己拼，不带 `mpRuntime`。
- 过期说法规则只扫 `.md`（skills/、agents/、仓库级文档、hooks 的 Stop 提示词），不扫 `.mjs` 与 `evals/`；计划里九处成文（SKILL.md 三行与两条注释、`wechat-devtools.md` 两处、编排器的 note 与后缀）已用 `staleClaimErrors` 实跑，0 命中。
- 计划里的其余引用——`checkBeforeStart` 的 `hints = [...warnings, ...notes]`（`:1604`）、结果附录的 `else if (meta)` 分支（`:407`）、`evals.json` 的字段形状、原计划 Task 1 ~ 10 的基线——都与代码一致。

## 后续调整（2026-12-14，用户定调：默认微信、没装先问）

执行完上面的 Task 1 ~ 5 之后，用户把口径改成：**小程序工程默认用微信开发者工具；没装就询问用户；只有用户主动提出或确认才换 H5**。这与本计划原先的「没点名就说明一次后照常跑（底座 `auto` 退 H5）」相反，也与框架仓设计 §5.9「没安装只记 note——H5 运行时的常规一轮照常可跑」相反。同一个未提交的 3.7.0 内改掉，不升版本号。

- **编排器**：`validateOptionsForChannel` 加第 ④ 条——没装开发者工具、又没显式选 H5（本地配置也不是 `h5`）、且这一轮会跑到小程序（没写 `--project` 或写了 `--project=minigram`）→ 拒绝并要求先问用户；`describeMpRuntime` 的 note 条件从 `requested === 'auto'` 改成 `requested !== 'h5'`，文案改成「默认跑微信、先问用户」；老底座那条 note 补「先问用户这一轮怎么跑」；文件头说明同步。
- **单测**：60 例（note 口径一例改写、新增「没装先问」拒绝一例、老底座 note 加一句断言）。
- **文档**：e2e-testing 的 SKILL.md（阶段 0 两行、阶段 3 注释、速查表 `start` 行）、`wechat-devtools.md`（§1 两段、§3 两行、§4 标题与末条）、`evals.json` 第 10 例；四个别的技能（`backend-workflow` / `frontend-workflow` / `thirdnet-fullstack` / `uniapp-template-setup`）里的同一句统一成新口径。
- **CHANGELOG 3.7.0**：摘要、detect / start / 新参考文档 / SKILL.md / 其它技能 / 测试各条按新口径改写，并写明与框架仓 §5.9 的差异。
- **仍然不拦的两种情况**：探测失败（`state: error`）与老底座（不含微信运行时）——前者先人工确认，后者没有显式 H5 的写法可放行；靠 note 与文档要求先问用户。
- **框架仓**：设计文档与底座 README 里「没安装退 H5、常规一轮照常可跑」的说法未改（只读），两边口径暂不一致。
