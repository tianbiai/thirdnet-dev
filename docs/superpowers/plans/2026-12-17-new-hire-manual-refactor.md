# 新手上路操作手册 · 重构实施计划（双篇版）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把《新手上路操作手册》重构成双篇——上篇「跟着做一遍」（1–7 章，通俗化 + 编号顺延）、下篇「按阶段查 skill 与提示词」（8–14 章，新写）、附录 15（重写 + 术语表）；构建与单测全绿，飞书同链接更新，Word 草稿重导。

**Architecture:** `docs/new-hire-manual/chapters/` 的分章是唯一源文件，`python tools/build.py` 按 `tools/contract.json` 合并成 `新手上路操作手册.md` 并做八项自检（章节、图片、截图编号、提示词逐行、必含串、FAQ 标题、敏感词）。先改契约与骨架（Task 1），再逐章改写 / 新写（Task 2–13，每章一次提交），最后做全书检查、飞书同步与 Word 重导（Task 14）。

**Tech Stack:** Markdown；Python 3 标准库（build.py、unittest）；Node（飞书同步脚本，本地临时目录）；md-to-word（python-docx）；git。

**Spec:** `docs/superpowers/specs/2026-12-17-new-hire-manual-refactor-design.md`

## Global Constraints

- 手册目录 `docs/new-hire-manual/`：分章 `chapters/` 是源文件；`新手上路操作手册.md` 是 build 产物，不手改（每次改完章重新 build 并一起提交）。
- 构建（必须在手册目录下运行）：`cd docs/new-hire-manual && python tools/build.py`；通过时输出以 `[OK] 新手上路操作手册.md（… 行，图片 6 张，待截图 23 处）` 开头。单测：`python -m unittest discover -s tools -p "test_*.py"`，15 个全过。
- 主线提示词原文（`tools/contract.json` 的 `prompts`：P1、P2a、P2b、P3–P11）一字不改，且逐行出现在 `chapter_prompts` 对应章节。
- 23 处截图占位（`> 📷 待截图 Txx/Sxx：…`）与 6 张已有图片引用原样保留；不新增、不改名、不改编号。
- 24 个自有 skill 名（拼写以 `plugins/thirdnet-fullstack/skills/` 目录名为准）：admin-template-setup、api-typescript-spec、backend-workflow、design-apple、e2e-testing、frontend-workflow、fullstack-review、md-to-word、net-api-developer、net-auth、net-background-job、net-cache-use、net-efcore-developer、net-enum-dict、net-microservice-generator、proto-workflow、thirdnet-digital-twin、thirdnet-doc-generator、thirdnet-fullstack、thirdnet-mcp-setup、thirdnet-template-upgrade、token-usage-analysis、uniapp-template-setup、vue-enum-dict。
- 写作规范（spec §5.5）：短句短段；先人话后名字，术语第一次出现括号白话解释；按替换表换词（收尾门→收尾检查、隔离环境→另起的一套测试环境、运行时→在哪儿跑、覆盖对账→核对哪些没测到、测试底座→项目自带的测试工具、Mock→假数据、子代理→AI 分出来的子任务、契约冻结→先把接口约定定下来、归因→找原因、阻断→挡住/不放行）；读者叫「你」、AI 助手叫「AI」，不用「用户」；提示词示例一律用 ` ```text ` 代码块，`<尖括号>` 表示换成自己的内容；正文互引写「见 x.y」，不写「第 N 篇」。
- 章节 H1 固定：「上篇 1 准备」…「上篇 7 交付（可选）」、「下篇 8 先认识 skill 和提示词」…「下篇 14 进阶与专项：按需再学」、「附录」；小节标题为 `## x.y 标题`。
- 敏感信息不得出现：密钥、令牌、`wx` 开头 18 位 AppID、`[A-Za-z]:\Users\…` 个人路径（build 会扫）。
- 下篇提示词示例必须能触发对应 skill（对照 `plugins/thirdnet-fullstack/skills/<skill>/SKILL.md` 的 description 触发词与能力核对），不写 skill 没有的功能；「未走查」说明只在第 8 章开头写一次，第 14 章保留旧提醒。
- 提交：中文提交信息；`git add -- <路径>` 显式列路径（不要 `git add -A`）；不提交 `tempcode/`；**不推送远端**（本次用户未要求）。
- 飞书：文档 `Takpdrs1WoXGGhxZ9D5cxB3HnId`；用本地临时目录 `C:/Users/pig_l/AppData/Local/Temp/feishu-upload/` 的脚本与 `FEISHU_APP_ID`/`FEISHU_APP_SECRET` 环境变量（不打印、不写进文件）；同链接更新；先快照、先在冒烟文档试通清空接口、跳过占位；退路（新建文档换链接）先问用户。
- Word 导出（手册目录下）：`python ../../plugins/thirdnet-fullstack/skills/md-to-word/scripts/md_to_docx.py 新手上路操作手册.md dist/新手上路操作手册-草稿.docx`（`dist/` 不入库）。
- 仓库检查（仓库根）：`node scripts/check-layout.mjs`、`node --test scripts/check-layout.test.mjs`、`node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`、`node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`、`node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-coverage.test.mjs`。

## Review Focus

1. **旧章节号残留**：正文 / FAQ / 截图清单里「见 4.4」「0.4 节」这类引用翻不到（新号是 5.4、1.4）。→ Task 1 按映射表改截图清单；Task 2–5 与 Task 13 改每章互引并 grep 自查；Task 14 全书复查。
2. **下篇示例提示词超出 skill 能力**（编造功能）：读者照说不灵。→ Task 6–12 每个下篇任务逐条对照对应 `SKILL.md` 的 description 触发词与能力，核对后再提交。
3. **通俗化时丢掉关键提醒**（「别把密钥发给别人」「Esc 打断」「先不要跑测试」「内存 8GB 以上」）：→ Task 2–5 逐段对照原章保留所有注意 / 警告 / 示例回答；build 的 `required_strings` 兜底（按自己的情况回答、Esc、内存、Docker、继续、覆盖率、未覆盖清单、coverage.md）。
4. **契约 / 测试漏改**（章节列表、required_strings、`test_build.py` 两处硬编码 `09-附录.md`）：→ Task 1 跑 build + 15 个单测。
5. **飞书全量重写把 23 处占位写进去或漏图**：→ Task 14 用去掉占位行的临时稿上传，写入后校验「待截图」出现 0 次、图片 6 张、章标题顺序；Word 导出 zip 里 `word/media/` 6 个文件。

## 文件结构

```
docs/new-hire-manual/
├── chapters/
│   ├── 00-封面与导读.md           # 导读：两条读法、全书地图、提示词怎么用、几个词、版本表
│   ├── 01-准备.md                 # 上篇 1：1.1–1.5
│   ├── 02-建项.md                 # 上篇 2：2.1–2.5（P1 P2a P2b）
│   ├── 03-需求.md                 # 上篇 3：3.1–3.3（P3 P4）
│   ├── 04-开发.md                 # 上篇 4：4.1–4.2（P5 P6）
│   ├── 05-测试.md                 # 上篇 5：5.1–5.4（P7）
│   ├── 06-审查与收尾.md            # 上篇 6：6.1–6.3（P8 P9）
│   ├── 07-交付.md                 # 上篇 7：7.1–7.2（P10 P11）
│   ├── 08-下篇导读与skill总表.md   # 下篇 8：8.1–8.5
│   ├── 09-建项阶段.md              # 下篇 9：9.1–9.4
│   ├── 10-需求阶段.md              # 下篇 10：10.1–10.4
│   ├── 11-开发阶段.md              # 下篇 11：11.1–11.6
│   ├── 12-测试阶段.md              # 下篇 12：12.1–12.5
│   ├── 13-审查与交付阶段.md        # 下篇 13：13.1–13.5
│   ├── 14-进阶与专项.md            # 下篇 14：14.1–14.6（由旧 08-进阶.md 改写）
│   └── 15-附录.md                 # 附录 A–E（含 D 术语表；旧 09-附录.md 改名）
├── tools/contract.json            # 章节表、提示词原文、必含串、FAQ 标题
├── tools/test_build.py            # 两处 09-附录.md → 15-附录.md
├── 截图清单.md                     # 「步骤」列编号 +1
├── 新手上路操作手册.md             # build 产物
└── dist/新手上路操作手册-草稿.docx  # Word 草稿（不入库）
```

计划文件本身在开工前单独提交一次：

```bash
git add -- docs/superpowers/plans/2026-12-17-new-hire-manual-refactor.md
git commit -m "docs：新增《新手上路操作手册》重构实施计划（14 个任务）" -- docs/superpowers/plans/2026-12-17-new-hire-manual-refactor.md
```

---

### Task 1: 契约、分章改名、骨架与截图清单

**Files:**
- Modify: `docs/new-hire-manual/tools/contract.json`
- Modify: `docs/new-hire-manual/tools/test_build.py`
- Rename: `docs/new-hire-manual/chapters/09-附录.md` → `15-附录.md`；`08-进阶.md` → `14-进阶与专项.md`
- Create: `chapters/08-下篇导读与skill总表.md`、`09-建项阶段.md`、`10-需求阶段.md`、`11-开发阶段.md`、`12-测试阶段.md`、`13-审查与交付阶段.md`
- Modify: `docs/new-hire-manual/截图清单.md`
- Modify: `docs/new-hire-manual/新手上路操作手册.md`（build 产物）

**Interfaces:**
- Consumes: 无。
- Produces: `contract.json` 的 `chapters` 为 16 个新文件名（见 Step 1）；六个骨架文件的 H1 固定（见 Step 2）；后续任务按这些文件名读写章节并向 `contract.required_strings` 追加条目。

- [ ] **Step 1: 改 `tools/contract.json` 的 `chapters`**

把数组换成（逐行照抄）：

```json
[
  "00-封面与导读.md",
  "01-准备.md",
  "02-建项.md",
  "03-需求.md",
  "04-开发.md",
  "05-测试.md",
  "06-审查与收尾.md",
  "07-交付.md",
  "08-下篇导读与skill总表.md",
  "09-建项阶段.md",
  "10-需求阶段.md",
  "11-开发阶段.md",
  "12-测试阶段.md",
  "13-审查与交付阶段.md",
  "14-进阶与专项.md",
  "15-附录.md"
]
```

`prompts`、`chapter_prompts`、`faq_titles`、`required_strings` 本步不动。

- [ ] **Step 2: 改名并建六个骨架**

在 `docs/new-hire-manual` 下执行：

```bash
git mv chapters/09-附录.md chapters/15-附录.md
git mv chapters/08-进阶.md chapters/14-进阶与专项.md
```

新建六个文件，每个只写对应 H1 一行（标题照抄，不写其它字）：

| 文件 | 唯一一行 |
|---|---|
| `chapters/08-下篇导读与skill总表.md` | `# 下篇 8 先认识 skill 和提示词` |
| `chapters/09-建项阶段.md` | `# 下篇 9 建项阶段：从空目录到能跑的项目` |
| `chapters/10-需求阶段.md` | `# 下篇 10 需求阶段：把想法说成 AI 听得懂的需求` |
| `chapters/11-开发阶段.md` | `# 下篇 11 开发阶段：按规格写代码、改功能` |
| `chapters/12-测试阶段.md` | `# 下篇 12 测试阶段：补用例、跑全量、看覆盖率` |
| `chapters/13-审查与交付阶段.md` | `# 下篇 13 审查与交付阶段：最后把关、顺手出文档` |

- [ ] **Step 3: 改 `tools/test_build.py` 两处硬编码**

把 `"09-附录.md"` 全部换成 `"15-附录.md"`——`make_tree` 里的 `if chapter == "09-附录.md":` 与 `test_faq_title_missing_fails` 里的 `self.chapter_path("09-附录.md")`。

- [ ] **Step 4: 改 `截图清单.md` 的「步骤」列**

按映射改「步骤」列（只改这一列）：0.3→1.3（T01、T02）；0.4→1.4（T03）；1.1→2.1（T04）；1.2→2.2（T05、T06）；1.3→2.3（S01、S02、S03）；1.4→2.4（S07）；2.2→3.2（T07）；2.3→3.3（T08）；3.1→4.1（T09、T10、T11、T12）；3.2→4.2（S04、S05、S06、S08、S09、S10）；4.2→5.2（T13、T14、T15）；4.3→5.3（T16、S11）；5.1→6.1（T17）；5.3→6.3（T18）。

- [ ] **Step 5: 构建与单测**

Run: `cd docs/new-hire-manual && python tools/build.py`
Expected: 以 `[OK] 新手上路操作手册.md（… 行，图片 6 张，待截图 23 处）` 开头。
Run: `cd docs/new-hire-manual && python -m unittest discover -s tools -p "test_*.py"`
Expected: `Ran 15 tests … OK`。

- [ ] **Step 6: 提交**

```bash
git add -- docs/new-hire-manual/tools/contract.json docs/new-hire-manual/tools/test_build.py docs/new-hire-manual/chapters docs/new-hire-manual/截图清单.md docs/new-hire-manual/新手上路操作手册.md
git commit -m "docs：手册重构契约与骨架——章节表换成双篇 16 章、08-进阶/09-附录 改名、截图清单步骤号顺延" -- docs/new-hire-manual/tools/contract.json docs/new-hire-manual/tools/test_build.py docs/new-hire-manual/chapters docs/new-hire-manual/截图清单.md docs/new-hire-manual/新手上路操作手册.md
```

---

### Task 2: 导读重写 + 上篇第 1 章准备

**Files:**
- Modify: `docs/new-hire-manual/chapters/00-封面与导读.md`、`01-准备.md`、`tools/contract.json`、`新手上路操作手册.md`

**Interfaces:**
- Consumes: build 命令、`contract.required_strings`。
- Produces: `00` 的 H1 `# 新手上路操作手册`（版本 1.0）；`01` 的 H1 `# 上篇 1 准备`，小节 1.1–1.5；`contract.required_strings["00-封面与导读.md"] = ["上篇", "下篇"]`。

- [ ] **Step 1: 先加必含串（应失败）**

`contract.json` 的 `required_strings` 加 `"00-封面与导读.md": ["上篇", "下篇"]`。跑 `python tools/build.py`，Expected: 出现 `[FAIL] 必含字符串「上篇」未出现在 00-封面与导读.md`（旧封面还没有「上篇」）。

- [ ] **Step 2: 重写 `00-封面与导读.md`**

结构（逐条写到）：

1. `# 新手上路操作手册`，下一行 `手册版本：1.0（2026-12-17 重构版）`。
2. `## 这本手册教你什么`：2–3 段大白话——教新同事用 `thirdnet-fullstack` 插件做开发：从建项目到交付；上篇跟着做一遍，下篇按阶段查。
3. `## 怎么用这本书`：两条读法（第一次用从上篇第 1 章往下；做过一遍 / 忘了怎么说翻下篇第 8～14 章；卡住翻附录常见问题）；「提示词怎么复制」三条（整段复制 ` ```text ` 代码块；`<尖括号>` 换成自己的；AI 反问时按自己的情况回答）。
4. `## 全书地图`：表 `| 篇 | 章节 | 教你什么 | 什么时候看 |`，三行——上篇（第 1～7 章：准备、建项、需求、开发、测试、审查与收尾、交付）/ 下篇（第 8～14 章：先认识 skill 和提示词、建项、需求、开发、测试、审查与交付、进阶与专项）/ 附录（常见问题、其它工具、版本记录、术语表、反馈）。
5. `## 先认识几个词`：表 `| 词 | 大白话 |`，至少 4 行：skill、提示词、规格文档、子代理（各一句白话，详见附录 D 术语表）。
6. `## 适用版本`：表 `| 项目 | 版本 |`——走查日期 `2026-12-16（上篇主线提示词已全部实跑验证）`；手册重构 `2026-12-17（内容按插件 3.7.8 校准）`；thirdnet-fullstack 插件 `3.7.8`；Claude Code `2.1.177`；Admin 后端模板 `0.0.73`；管理后台模板（web）`0.0.45`；小程序模板（minigram）`0.0.7`。
7. `## 这本手册不管什么`：查技能细节 →《全栈开发手册》第 4 章；Vue / .NET 语言本身；部署发布、日常 SVN 操作。

- [ ] **Step 3: 改写 `01-准备.md`**

H1 改为 `# 上篇 1 准备`；章首加 1 行「这一章是装环境，用不到 skill；装好后进入第 2 章建项。」；小节改为 `## 1.1 装软件`、`## 1.2 配置 Claude Code`、`## 1.3 装插件`、`## 1.4 微信开发者工具一次性准备`、`## 1.5 环境自检`。内容按 spec §5.5 通俗化改写，**所有事实与提醒保留**：装软件表（含选装 Python 3、`dotnet new list thirdnet` 验证、Docker Desktop 要启动一次的引用块）；Claude Code 两步配置（`.claude.json` 加 `hasCompletedOnboarding`、`settings.json` 的 `env` 四行，**不要把密钥发给任何人**；ccswitch 提示）；装插件界面步骤 + ` ```text ` 安装提示词块 + 6 个外部技能名 + 重启 + 确认点 + `/config` 免确认提示；微信开发者工具三件事 + 「不要发到群里，不要写进任何文档或代码」。保留占位 T01、T02、T03（原文，不改一字）与它们的行内缩进风格。

- [ ] **Step 4: 构建与单测**

Run: `cd docs/new-hire-manual && python tools/build.py`
Expected: `[OK] …（… 行，图片 6 张，待截图 23 处）`。
Run: `cd docs/new-hire-manual && python -m unittest discover -s tools -p "test_*.py"`
Expected: `Ran 15 tests … OK`。

- [ ] **Step 5: 提交**

```bash
git add -- docs/new-hire-manual/chapters/00-封面与导读.md docs/new-hire-manual/chapters/01-准备.md docs/new-hire-manual/tools/contract.json docs/new-hire-manual/新手上路操作手册.md
git commit -m "docs：手册上篇改写——导读重写、第 1 章准备通俗化并顺延为 1.x" -- docs/new-hire-manual/chapters/00-封面与导读.md docs/new-hire-manual/chapters/01-准备.md docs/new-hire-manual/tools/contract.json docs/new-hire-manual/新手上路操作手册.md
```

---

### Task 3: 上篇第 2 章建项 + 第 3 章需求

**Files:**
- Modify: `docs/new-hire-manual/chapters/02-建项.md`、`03-需求.md`、`新手上路操作手册.md`

**Interfaces:**
- Consumes: `contract.chapter_prompts`（02→P1/P2a/P2b；03→P3/P4）、`required_strings["02-建项.md"]`。
- Produces: `02` H1 `# 上篇 2 建项`（2.1–2.5）；`03` H1 `# 上篇 3 需求`（3.1–3.3）。

- [ ] **Step 1: 改写 `02-建项.md`**

H1 `# 上篇 2 建项`；小节：`## 2.1 新建空目录`、`## 2.2 创建项目（提示词 P1）`、`## 2.3 启动管理后台并登录（提示词 P2a）`、`## 2.4 启动小程序预览（提示词 P2b）`、`## 2.5 通过微信开发者工具启动小程序（可选）`。
保留：P1 / P2a / P2b 三个 ` ```text ` 代码块**原文一字不改**；AI 反问参数表（含「按自己的情况回答」）、连真实后端 / Mock 的示例回答表、目录结构代码块、确认点；全部占位 T04、T05、T06、S02 与图片 S01、S03、S07（原样）；互引改新号——「第 5 篇…（见 4.1、4.2）」→「第 5 章…（见 5.1、5.2）」；「1.4 的 H5…1.4 就够了」→「2.4 的 H5…2.4 就够了」；「（0.4 节记下的那个）」→「（1.4 节记下的那个）」；「（和 1.4 一样）」→「（和 2.4 一样）」；「第 5 篇跑 E2E…见 4.2」→「第 5 章跑 E2E…见 5.2」；「测试底座（第 5 篇用）」→「测试底座（第 5 章用）」；「第 4 篇还要用」→「第 4 章还要用」。
章首加 1 行：「这一章你会用到：`thirdnet-fullstack`（直接说要做的事，AI 就会用上；更多说法见下篇 9.1）」。

- [ ] **Step 2: 改写 `03-需求.md`**

H1 `# 上篇 3 需求`；小节：`## 3.1 需求怎么写`、`## 3.2 把需求说给 AI（提示词 P3）`、`## 3.3 审规格文档（提示词 P4，可选）`。
保留：P3 / P4 原文；需求四要素表；AI 反问三轮表；文档位置表；T07、T08 占位；两条改规格示例（P4 与「报名名单和导出…」）；计划模式小提示；确认点里的「见 3.3」（由 2.3 改）；「第 4 篇的提示词 P5」→「第 4 章的提示词 P5」。章首加 1 行 skill 提示（`thirdnet-fullstack`，更多说法见下篇 10.2）。

- [ ] **Step 3: 自查互引**

Run: `grep -nE "见 ?[0-9]+\.[0-9]+|第 [0-9]+ 篇|[0-9]+\.[0-9]+ ?(节|的)" docs/new-hire-manual/chapters/02-建项.md docs/new-hire-manual/chapters/03-需求.md`
Expected: 不再有旧号（0.x–6.x）；每条引用都能在现有章节找到对应小节。

- [ ] **Step 4: 构建与单测**

Run: `cd docs/new-hire-manual && python tools/build.py` → `[OK] …`；`python -m unittest discover -s tools -p "test_*.py"` → `15 tests OK`。

- [ ] **Step 5: 提交**

```bash
git add -- docs/new-hire-manual/chapters/02-建项.md docs/new-hire-manual/chapters/03-需求.md docs/new-hire-manual/新手上路操作手册.md
git commit -m "docs：手册上篇改写——第 2 章建项、第 3 章需求通俗化并顺延为 2.x/3.x" -- docs/new-hire-manual/chapters/02-建项.md docs/new-hire-manual/chapters/03-需求.md docs/new-hire-manual/新手上路操作手册.md
```

---

### Task 4: 上篇第 4 章开发 + 第 5 章测试

**Files:**
- Modify: `docs/new-hire-manual/chapters/04-开发.md`、`05-测试.md`、`新手上路操作手册.md`

**Interfaces:**
- Consumes: `chapter_prompts`（04→P5/P6；05→P7）、`required_strings`（04 含 `Esc`；05 含 内存、Docker、继续、覆盖率、未覆盖清单、coverage.md）。
- Produces: `04` H1 `# 上篇 4 开发`（4.1–4.2）；`05` H1 `# 上篇 5 测试`（5.1–5.4）。

- [ ] **Step 1: 改写 `04-开发.md`**

H1 `# 上篇 4 开发`；小节：`## 4.1 让 AI 按规格开发（提示词 P5）`、`## 4.2 自己点一遍（提示词 P6）`。
保留：P5 / P6 原文；并行 / 串行选择框、权限确认、子代理、可测清单的 5 条「你会看到」；「AI 停不下来怎么办」段（含 `Esc` 与提示词）；串行说明（并行更吃额度，见 11.1）；管理后台与小程序的点检清单；占位 T09–T12、S04–S06、S10 与图片 S08、S09（原样）；互引把「第 8 篇」→「下篇 14」、「第 5 篇」→「第 5 章」。按 §5.5 把「代理」「子代理」等说法调顺（首次出现加白话解释）。章首加 1 行 skill 提示（`thirdnet-fullstack`，更多说法见下篇 11.1）。

- [ ] **Step 2: 改写 `05-测试.md`**

H1 `# 上篇 5 测试`；小节：`## 5.1 测试前检查清单`、`## 5.2 补用例并跑 E2E（提示词 P7）`、`## 5.3 读报告`、`## 5.4 看覆盖率：哪些没测到`。
保留：P7 原文；检查清单表；微信运行时说明、一键部署调试段、时长预期、失败 / 限流提示；§4.3 与 §4.4 全部内容（风险四级、Playwright 报告、微信运行时问题、没全绿怎么办、真实案例引用块、覆盖率示例引用块与 4×3 表、清单怎么用、确认点）；占位 T13–T16、S11 与图片 S11（原样）；互引改新号——「0.4 节」→「1.4 节」、「根据 3.1 拿到」→「根据 4.1 拿到」、「按 0.1、0.4 装好」→「按 1.1、1.4 装好」、「见 4.4」→「见 5.4」。按 §5.5 通俗化（如「覆盖对账」→「核对一下哪些没测到」但保留 `coverage.md` 文件名）。

- [ ] **Step 3: 自查互引**

Run: `grep -nE "见 ?[0-9]+\.[0-9]+|第 [0-9]+ 篇|[0-9]+\.[0-9]+ ?(节|的)" docs/new-hire-manual/chapters/04-开发.md docs/new-hire-manual/chapters/05-测试.md`
Expected: 无旧号；引用落在新编号的小节上。

- [ ] **Step 4: 构建与单测**

Run: `cd docs/new-hire-manual && python tools/build.py` → `[OK] …（… 行，图片 6 张，待截图 23 处）`；`python -m unittest discover -s tools -p "test_*.py"` → `15 tests OK`。

- [ ] **Step 5: 提交**

```bash
git add -- docs/new-hire-manual/chapters/04-开发.md docs/new-hire-manual/chapters/05-测试.md docs/new-hire-manual/新手上路操作手册.md
git commit -m "docs：手册上篇改写——第 4 章开发、第 5 章测试通俗化并顺延为 4.x/5.x" -- docs/new-hire-manual/chapters/04-开发.md docs/new-hire-manual/chapters/05-测试.md docs/new-hire-manual/新手上路操作手册.md
```

---

### Task 5: 上篇第 6 章审查与收尾 + 第 7 章交付

**Files:**
- Modify: `docs/new-hire-manual/chapters/06-审查与收尾.md`、`07-交付.md`、`新手上路操作手册.md`

**Interfaces:**
- Consumes: `chapter_prompts`（06→P8/P9；07→P10/P11）。
- Produces: `06` H1 `# 上篇 6 审查与收尾`（6.1–6.3）；`07` H1 `# 上篇 7 交付（可选）`（7.1–7.2）。

- [ ] **Step 1: 改写 `06-审查与收尾.md`**

H1 `# 上篇 6 审查与收尾`；小节：`## 6.1 代码审查（提示词 P8）`、`## 6.2 按审查意见修复（提示词 P9，有才做）`、`## 6.3 收尾检查`。
保留：P8 / P9 原文；审查报告摘录引用块与四级表；T17、T18 占位；修复后的测试提醒；四道门表与「被拦了怎么办」；末尾「为什么提示词里都带着『先不要……』」的说明。互引改：「第 5 篇的修复闭环规矩」→「第 5 章的修复闭环规矩」；「把 3.2 的手动检查」→「把 4.2 的手动检查」；「跑过 5.1 的审查」→「跑过 6.1 的审查」。章首加 1 行 skill 提示（`fullstack-review`，更多说法见下篇 13.1）。

- [ ] **Step 2: 改写 `07-交付.md`**

H1 `# 上篇 7 交付（可选）`；小节：`## 7.1 生成文档（提示词 P10）`、`## 7.2 转 Word（提示词 P11）`。
保留：P10 / P11 原文；「转 Word 依赖 Python，见 1.1 的选装项」（原 0.1）；收尾一句改成指路「下篇 13 讲这两个 skill 还能怎么说；下篇 14 是进阶内容（原型分支、模板升级、Token 分析、数字孪生）；卡住翻附录」。章首加 1 行 skill 提示（`thirdnet-doc-generator` / `md-to-word`，更多说法见下篇 13.3、13.4）。

- [ ] **Step 3: 自查互引**

Run: `grep -nE "见 ?[0-9]+\.[0-9]+|第 [0-9]+ 篇|[0-9]+\.[0-9]+ ?(节|的)" docs/new-hire-manual/chapters/06-审查与收尾.md docs/new-hire-manual/chapters/07-交付.md`
Expected: 无旧号。

- [ ] **Step 4: 构建与单测**

Run: `cd docs/new-hire-manual && python tools/build.py` → `[OK] …`；`python -m unittest discover -s tools -p "test_*.py"` → `15 tests OK`。

- [ ] **Step 5: 提交**

```bash
git add -- docs/new-hire-manual/chapters/06-审查与收尾.md docs/new-hire-manual/chapters/07-交付.md docs/new-hire-manual/新手上路操作手册.md
git commit -m "docs：手册上篇改写——第 6 章审查与收尾、第 7 章交付通俗化并顺延为 6.x/7.x" -- docs/new-hire-manual/chapters/06-审查与收尾.md docs/new-hire-manual/chapters/07-交付.md docs/new-hire-manual/新手上路操作手册.md
```

---

### Task 6: 下篇第 8 章「先认识 skill 和提示词」

**Files:**
- Modify: `docs/new-hire-manual/chapters/08-下篇导读与skill总表.md`、`tools/contract.json`、`新手上路操作手册.md`

**Interfaces:**
- Consumes: 24 个 skill 名单（Global Constraints）。
- Produces: `08` H1 `# 下篇 8 先认识 skill 和提示词`；小节 8.1–8.5；`contract.required_strings["08-下篇导读与skill总表.md"]` = `["skill", "提示词"]` + 24 个 skill 名（逐个列入数组）。

- [ ] **Step 1: 先加必含串（应失败）**

`required_strings` 加 `"08-下篇导读与skill总表.md": ["skill", "提示词", "admin-template-setup", "api-typescript-spec", "backend-workflow", "design-apple", "e2e-testing", "frontend-workflow", "fullstack-review", "md-to-word", "net-api-developer", "net-auth", "net-background-job", "net-cache-use", "net-efcore-developer", "net-enum-dict", "net-microservice-generator", "proto-workflow", "thirdnet-digital-twin", "thirdnet-doc-generator", "thirdnet-fullstack", "thirdnet-mcp-setup", "thirdnet-template-upgrade", "token-usage-analysis", "uniapp-template-setup", "vue-enum-dict"]`。跑 build，Expected: `[FAIL] 必含字符串…未出现在 08-下篇导读与skill总表.md`。

- [ ] **Step 2: 写 `08-下篇导读与skill总表.md`**

H1 `# 下篇 8 先认识 skill 和提示词`。开头一段「说明」：上篇 12 条主线提示词已经实跑过；下篇的示例是按 skill 的说明写的、还没逐条实跑，照着说一般没问题；如果 AI 没按预期响应，换成上篇的写法或点名 skill。然后是：

- `## 8.1 三个词：插件、skill、提示词`：表 `| 词 | 大白话 |`（插件 / skill / 提示词）。
- `## 8.2 一张地图：每个阶段谁在干活`：
  - 阶段地图表 `| 阶段 | 你可以直接对话的 skill | 背后自动帮忙的 skill | 去哪章细看 |`（建项→9、需求→10、开发→11、测试→12、审查与交付→13、进阶与专项→14）。
  - 24 个 skill 总表，分 5 组（总入口 1 / 前端 6 / 后端 8 / 质量与交付 4 / 专项工具 5），列 `| skill | 白话说明 | 去哪章细看 |`：
    - 总入口：`thirdnet-fullstack`（全栈开发总入口：建项、需求、开发全流程）；
    - 前端：`frontend-workflow`（前端开发流程与规范）、`api-typescript-spec`（前端接口契约层，假数据和真接口可切换）、`admin-template-setup`（管理后台模板与页面）、`uniapp-template-setup`（小程序模板与页面）、`vue-enum-dict`（前端枚举字典和自定义字典）、`design-apple`（Apple 风格视觉规范）；
    - 后端：`backend-workflow`（后端开发入口与流程）、`net-api-developer`（Controller / Service / DTO 接口开发）、`net-efcore-developer`（实体、数据库迁移、批量操作）、`net-auth`（登录认证与权限）、`net-cache-use`（Redis 缓存）、`net-background-job`（后台任务）、`net-enum-dict`（后端枚举字典和自定义字典）、`net-microservice-generator`（新建微服务）；
    - 质量与交付：`e2e-testing`（E2E 测试）、`fullstack-review`（全栈代码审查）、`thirdnet-doc-generator`（交付文档）、`md-to-word`（Markdown 转 Word）；
    - 专项工具：`proto-workflow`（原型分支同步）、`thirdnet-template-upgrade`（模板升级）、`token-usage-analysis`（Token 消耗分析）、`thirdnet-digital-twin`（园区数字孪生）、`thirdnet-mcp-setup`（数据库 MCP）。
  - 末尾一句：另有 6 个外部通用技能（装插件时一起装的 vue-* 等）AI 会自己参考，不用你点名。
- `## 8.3 让 skill 干活的三种方式`：
  1. 直接说要做的事（最常用）：示例 ` ```text ` 块「跑一下 E2E」「审查一下这次改动」；
  2. 点名 skill：`/thirdnet-fullstack:<skill 名>`，示例 ` ```text ` 块 `/thirdnet-fullstack:thirdnet-template-upgrade` 与 `/thirdnet-fullstack:thirdnet-fullstack 创建一个社区项目的基础框架，包含后端、管理后台和微信小程序三部分。`；
  3. 什么都不说，AI 也会自动用上：改代码前先加载对应技能、改完给规范提醒、收尾检查（四道门）。
- `## 8.4 把话说清楚的四个要素`：做什么 / 范围 / 规则 / 到哪停；给通用模板 ` ```text ` 块（含 `<尖括号>`）；再给 3 条「停一下 / 继续」的常用说法（如「先不要写代码」「先不要跑测试和代码审查」「继续」）。
- `## 8.5 示例怎么读`：每章开头的全貌表、每个 skill 的「什么时候用 / 可以这样说 / 说完会发生什么 / 小提醒」、章末速查表；示例前那句「什么时候用」；`<尖括号>` 换自己的。

- [ ] **Step 3: 核对与构建**

逐条对照 `plugins/thirdnet-fullstack/skills/<skill>/SKILL.md` 的 description，确认示例说法不超出 skill 能力。
Run: `cd docs/new-hire-manual && python tools/build.py` → `[OK] …`；`python -m unittest discover -s tools -p "test_*.py"` → `15 tests OK`。
Run: `grep -c '^```text' docs/new-hire-manual/chapters/08-下篇导读与skill总表.md` → 至少 4。

- [ ] **Step 4: 提交**

```bash
git add -- docs/new-hire-manual/chapters/08-下篇导读与skill总表.md docs/new-hire-manual/tools/contract.json docs/new-hire-manual/新手上路操作手册.md
git commit -m "docs：手册下篇新写——第 8 章先认识 skill 和提示词（24 个 skill 总表、三种用法、四要素模板）" -- docs/new-hire-manual/chapters/08-下篇导读与skill总表.md docs/new-hire-manual/tools/contract.json docs/new-hire-manual/新手上路操作手册.md
```

---

### Task 7: 下篇第 9 章「建项阶段」

**Files:**
- Modify: `docs/new-hire-manual/chapters/09-建项阶段.md`、`tools/contract.json`、`新手上路操作手册.md`

**Interfaces:**
- Consumes: `08` 的 skill 名单与称呼。
- Produces: `09` H1 不变；小节 9.1–9.4；`required_strings["09-建项阶段.md"] = ["thirdnet-fullstack", "admin-template-setup", "backend-workflow", "uniapp-template-setup", "net-microservice-generator", "thirdnet-mcp-setup"]`。

- [ ] **Step 1: 先加必含串（应失败）**，跑 build 看到 FAIL。
- [ ] **Step 2: 写 `09-建项阶段.md`**

H1 `# 下篇 9 建项阶段：从空目录到能跑的项目`；章首段说什么时候翻（第一次建项目 / 只想建其中一块 / 装数据库 MCP）。小节：

- `## 9.1 全栈建项：thirdnet-fullstack`：什么时候用；「可以这样说」至少 2 条 ` ```text `（P1 全文；变体「创建一个「商城」项目的基础框架，包含后端、管理后台和微信小程序三部分。」）；「说完会发生什么」（反问参数 → 装模板建三端 → 问连真实后端还是先看界面 / 假数据 → 启动数据库和后端）；小提醒。
- `## 9.2 只建其中一块`：每个 skill 一小段（什么时候用 + 示例 ` ```text `）——`admin-template-setup`「用 create-thirdnet-admin 模板新建一个管理后台前端项目。」；`backend-workflow`「只创建一个 .NET Admin 后端项目（thirdnet-admin 模板），项目名 Community。」；`uniapp-template-setup`「用 thirdnet 小程序模板创建一个小程序项目。」；`net-microservice-generator`「在这个 Admin 解决方案里新建一个「订单」微服务。」
- `## 9.3 数据库 MCP：thirdnet-mcp-setup`：什么时候用；示例「给项目装一个 Postgres 数据库 MCP，让 AI 能直接查数据库。」；建 Admin 时默认装好。
- `## 9.4 本阶段提示词示例速查`：表 `| 想做什么 | 可以这样说 | 用的 skill |`，≥ 8 行（全栈建项、只建管理后台、只建后端、只建小程序、新建微服务、装数据库 MCP 等）。

- [ ] **Step 3: 核对与构建**：逐条对照 `SKILL.md` description；`grep -c '^```text' chapters/09-建项阶段.md` ≥ 4；build → `[OK] …`；unittest → 15 OK。
- [ ] **Step 4: 提交**：`git add -- chapters/09-建项阶段.md tools/contract.json 新手上路操作手册.md`；`git commit -m "docs：手册下篇新写——第 9 章建项阶段（skill 与提示词示例）" -- <同上>`。

---

### Task 8: 下篇第 10 章「需求阶段」

**Files:**
- Modify: `docs/new-hire-manual/chapters/10-需求阶段.md`、`tools/contract.json`、`新手上路操作手册.md`

**Interfaces:**
- Produces: `10` H1 不变；小节 10.1–10.4；`required_strings["10-需求阶段.md"] = ["thirdnet-fullstack", "frontend-workflow", "backend-workflow"]`。

- [ ] **Step 1: 先加必含串（应失败）**，跑 build 看到 FAIL。
- [ ] **Step 2: 写 `10-需求阶段.md`**

H1 `# 下篇 10 需求阶段：把想法说成 AI 听得懂的需求`；章首段。小节：

- `## 10.1 好需求的四样东西`：表（给谁用、要哪些页面、每个页面有什么、有什么规则）+ 一句提醒（规则越具体，返工越少；想不清楚就让 AI 反问你）。
- `## 10.2 需求澄清与规格文档：thirdnet-fullstack`：什么时候用；「可以这样说」3 条 ` ```text `（P3 全文；「给这个项目加一个「公告管理」功能，先不要写代码：\n1. 管理后台：公告管理页面——新增、编辑、删除、发布、取消发布。公告只有「草稿」和「已发布」两种状态。\n2. 小程序：公告列表、公告详情。\n3. 规则：只有已发布的公告小程序能看到；已发布的公告不能编辑。\n不清楚的地方先问我，然后出计划和规格文档给我审。」；「先别写代码，帮我出一份「XX」的规格文档给我审。」）；「说完会发生什么」（反问几轮、每轮最多 4 题每题 2–4 选项、写 plan/spec/changelog、列位置表、停下来等你审）；小提醒（选 AI 标「推荐」的选项；背后 `frontend-workflow` / `backend-workflow` 也会按文档驱动流程配合）。
- `## 10.3 改规格`：2–3 条 ` ```text ` 示例：P4；「报名名单和导出我没要过，删掉。先更新规格文档，不要改代码。」；「把「开始时间」改成必填，先更新规格文档，不要改代码。」
- `## 10.4 本阶段提示词示例速查`：表 ≥ 6 行。

- [ ] **Step 3: 核对与构建**：对照 `thirdnet-fullstack`、`frontend-workflow`、`backend-workflow` 的 description；`grep -c '^```text'` ≥ 4；build `[OK]`；unittest 15 OK。
- [ ] **Step 4: 提交**（消息：`docs：手册下篇新写——第 10 章需求阶段（skill 与提示词示例）`）。

---

### Task 9: 下篇第 11 章「开发阶段」

**Files:**
- Modify: `docs/new-hire-manual/chapters/11-开发阶段.md`、`tools/contract.json`、`新手上路操作手册.md`

**Interfaces:**
- Produces: `11` H1 不变；小节 11.1–11.6；`required_strings["11-开发阶段.md"] = ["thirdnet-fullstack", "frontend-workflow", "api-typescript-spec", "admin-template-setup", "uniapp-template-setup", "vue-enum-dict", "design-apple", "backend-workflow", "net-api-developer", "net-efcore-developer", "net-auth", "net-cache-use", "net-background-job", "net-enum-dict"]`。

- [ ] **Step 1: 先加必含串（应失败）**，跑 build 看到 FAIL。
- [ ] **Step 2: 写 `11-开发阶段.md`**

H1 `# 下篇 11 开发阶段：按规格写代码、改功能`；章首段。小节：

- `## 11.1 串行还是并行：thirdnet-fullstack`：什么时候用；「可以这样说」2 条 ` ```text `：P5 全文；「按规格开始开发，这次并行执行。」；「说完会发生什么」（先定接口约定和假数据 → 弹窗问并行（推荐）/ 串行 → 并行时 AI 派出两个子任务：`frontend-developer` 做页面、`backend-developer` 写接口 → 最后核对）；小提醒（小改直接串行；并行失败会退回串行；同一时间只有一个后端写者）。
- `## 11.2 迭代改需求`：什么时候用；` ```text ` 示例 4–5 条：「首页的卡片布局改成列表形式」「订单列表增加按时间筛选的功能」「整体配色换成深色主题」「给活动管理页面加一个按状态筛选的下拉框」「报名成功后名额数没刷新，修一下」；说明流程和主线一样（改规格 → 改代码 → 自己点一遍 → 跑测试 → 审查）。
- `## 11.3 前端专项 skill`：表 + 示例——`frontend-workflow`（前端开发流程与规范；「给小程序加一个「我的报名」页面，先出页面规格。」）、`api-typescript-spec`（接口契约层；「给活动接口补一个导出接口的契约（Real 和 Mock 都写）。」）、`admin-template-setup`（「在管理后台加一个「公告管理」页面（列表、新增、编辑、删除）。」）、`uniapp-template-setup`（「给小程序加一个「我的报名」页面。」）、`vue-enum-dict`（「给活动状态加一个枚举字典，并在列表和筛选里用上。」）、`design-apple`（「把活动管理页面的配色、圆角和按钮改成 Apple 风格。」）。
- `## 11.4 后端专项 skill`：表 + 示例——`backend-workflow`（「后端加一个公告管理模块（实体、接口、权限）。」）、`net-api-developer`（「给活动加一个报名接口（Controller + Service + DTO）。」）、`net-efcore-developer`（「给活动表加一个报名人数字段，并生成数据库迁移。」）、`net-auth`（「给活动管理接口加权限控制，只有有活动管理权限的角色能操作。」）、`net-cache-use`（「给活动列表接口加缓存。」）、`net-background-job`（「加一个每天凌晨清理过期活动的后台任务。」）、`net-enum-dict`（「加一个活动状态的枚举字典，接口返回状态名称。」）；`net-microservice-generator` 一句「新建微服务见 9.2」。
- `## 11.5 开发完怎么验收`：「可测清单」是什么；P6 全文（` ```text `）；照 4.2 的清单点一遍。
- `## 11.6 本阶段提示词示例速查`：表 `| 想做什么 | 可以这样说 | 用的 skill |`，≥ 10 行。

- [ ] **Step 3: 核对与构建**：逐条对照各 `SKILL.md` description；`grep -c '^```text' chapters/11-开发阶段.md` ≥ 8；build `[OK]`；unittest 15 OK。
- [ ] **Step 4: 提交**（消息：`docs：手册下篇新写——第 11 章开发阶段（串行并行、迭代、前后端专项 skill）`）。

---

### Task 10: 下篇第 12 章「测试阶段」

**Files:**
- Modify: `docs/new-hire-manual/chapters/12-测试阶段.md`、`tools/contract.json`、`新手上路操作手册.md`

**Interfaces:**
- Produces: `12` H1 不变；小节 12.1–12.5；`required_strings["12-测试阶段.md"] = ["e2e-testing"]`。

- [ ] **Step 1: 先加必含串（应失败）**，跑 build 看到 FAIL。
- [ ] **Step 2: 写 `12-测试阶段.md`**

H1 `# 下篇 12 测试阶段：补用例、跑全量、看覆盖率`；章首段。小节：

- `## 12.1 e2e-testing 能做什么`：一段白话（补业务用例、起隔离环境、后台跑、出报告与风险级别、覆盖对账、修复闭环；两条通道：模板项目自带 `e2e/` 的 TS 通道 / 非模板项目生成 `testing/` 的 Python 通道）。
- `## 12.2 跑测试的几种说法`：表 `| 你想干什么 | 可以这样说 | 会怎样 |`，至少 10 行：补用例并跑一轮（P7 全文放在表后的 ` ```text ` 块里）、全量回归「跑一下 E2E 全量回归」、只跑子集「给这次改动补用例，只跑子集」、只测不修「只测不修，出一份测试报告」、两轮并行「E2E 能不能两轮并行？」、问覆盖率「这次 E2E 覆盖率多少？哪些功能没测到？」、只要手工清单「剩下的我自己手工测」、换 H5「这一轮小程序用 H5 跑」、指定微信「小程序用例在微信开发者工具里跑」、一键部署「一键部署小程序测试环境」、清理「清理测试环境」、继续「继续」。再加「执行模式确认」小表（自动修复（默认）/ 只测不修）。
- `## 12.3 报告、覆盖率与未覆盖清单`：4 个先看的数（结论、风险级别、通过 / 失败数、覆盖率）；风险四级一句话表；覆盖率 / 未覆盖清单是什么（细读见 5.3、5.4）；「有用的没验证到」项。
- `## 12.4 小程序：微信运行时与一键部署`：微信运行时（默认）与 H5 的区别与说法；一键部署做什么 / 怎么测微信登录 / 清理；详见 5.2。
- `## 12.5 本阶段提示词示例速查`：表 ≥ 10 行。

- [ ] **Step 3: 核对与构建**：对照 `e2e-testing` 的 description（触发词如 只测不修 / 覆盖率多少 / 哪些没测到 / 未覆盖清单 / 剩下的我自己手工测 / 一键部署小程序测试环境 / 这一轮小程序用 H5 跑 / 能不能两轮并行 等）；`grep -c '^```text' chapters/12-测试阶段.md` ≥ 4；build `[OK]`；unittest 15 OK。
- [ ] **Step 4: 提交**（消息：`docs：手册下篇新写——第 12 章测试阶段（e2e-testing 的多种说法、覆盖率与微信调试）`）。

---

### Task 11: 下篇第 13 章「审查与交付阶段」

**Files:**
- Modify: `docs/new-hire-manual/chapters/13-审查与交付阶段.md`、`tools/contract.json`、`新手上路操作手册.md`

**Interfaces:**
- Produces: `13` H1 不变；小节 13.1–13.5；`required_strings["13-审查与交付阶段.md"] = ["fullstack-review", "thirdnet-doc-generator", "md-to-word"]`。

- [ ] **Step 1: 先加必含串（应失败）**，跑 build 看到 FAIL。
- [ ] **Step 2: 写 `13-审查与交付阶段.md`**

H1 `# 下篇 13 审查与交付阶段：最后把关、顺手出文档`；章首段。小节：

- `## 13.1 全栈代码审查：fullstack-review`：什么时候用；「可以这样说」` ```text ` 示例：P8；P9；「上线前帮我检查一下这个模块」；「只审查我最近一次提交的改动」；「说完会发生什么」（七个维度检查、生成 `review-report.md`、四级表 Critical/Major/Minor/Info 与怎么办）；小提醒（Critical / Major 必须修）。
- `## 13.2 收尾检查`：四道门表（文档门 / 注释门 / 审查门 / 测试门）；被拦了怎么说（「同步更新 spec 和 changelog」「跳过审查」「测试明天再跑」等）；详见 6.3。
- `## 13.3 交付文档：thirdnet-doc-generator`：什么时候用；示例 ` ```text `：P10；「生成全套交付文档：需求规格说明书、系统设计文档、用户手册、测试用例文档。」；「导出数据库表结构文档。」；会问你文档类型 / 范围 / 读者；输出在 `docs/`；数据库表结构文档需要 Postgres MCP（见 9.3）。
- `## 13.4 Markdown 转 Word：md-to-word`：示例 P11；「把 docs 目录下所有的 markdown 转成 Word。」；依赖 Python 与 `python-docx`（见 1.1 选装项）。
- `## 13.5 本阶段提示词示例速查`：表 ≥ 8 行。

- [ ] **Step 3: 核对与构建**：对照 `fullstack-review`、`thirdnet-doc-generator`、`md-to-word` 的 description；`grep -c '^```text' chapters/13-审查与交付阶段.md` ≥ 4；build `[OK]`；unittest 15 OK。
- [ ] **Step 4: 提交**（消息：`docs：手册下篇新写——第 13 章审查与交付阶段（fullstack-review、文档生成、转 Word）`）。

---

### Task 12: 下篇第 14 章「进阶与专项」

**Files:**
- Modify: `docs/new-hire-manual/chapters/14-进阶与专项.md`、`tools/contract.json`、`新手上路操作手册.md`

**Interfaces:**
- Consumes: 旧 `08-进阶.md` 的内容（现已在 `14-进阶与专项.md` 里）。
- Produces: `14` H1 `# 下篇 14 进阶与专项：按需再学`；小节 14.1–14.6；`required_strings["14-进阶与专项.md"] = ["proto-workflow", "thirdnet-template-upgrade", "token-usage-analysis", "thirdnet-digital-twin"]`。

- [ ] **Step 1: 先加必含串（应失败）**，跑 build 看到 FAIL。
- [ ] **Step 2: 重写 `14-进阶与专项.md`**

H1 改为 `# 下篇 14 进阶与专项：按需再学`；章首段（什么时候翻；旧 8.1 迭代改需求 → 见 11.2，旧 8.2 并行 → 见 11.1，旧 8.3 微信调试 → 见 12.4，旧 8.7 全套交付 → 见 13.3）。小节：

- `## 14.1 原型分支流程：proto-workflow`：旧 8.4 内容改写（什么时候用、前置条件 SVN 与命令行、三条提示词表：建原型分支 / 把主干最新代码同步进原型分支 / 把原型合并回主干；并行功能分支说法；注意：Mock 模式、`svn commit` 人工执行、冲突重点看工厂文件）。
- `## 14.2 模板升级：thirdnet-template-upgrade`：旧 8.5 内容；「升级模板」等价 `/thirdnet-fullstack:thirdnet-template-upgrade`。
- `## 14.3 Token 消耗分析：token-usage-analysis`：旧 8.6 内容；ZCode 直说「分析一下当前会话的 token 占用」；Claude Code 用 `/context` 复制粘贴；两个口径；常见优化。
- `## 14.4 数字孪生：thirdnet-digital-twin`：什么时候用（园区 / 园区 3D 大屏 / 社区驾驶舱）；示例 ` ```text `：「生成一个园区数字孪生 3D 大屏，赛博风格，包含 1～3 号楼和地下车库」「给现有数字孪生大屏加几个 POI 点位」「把大屏风格换成写实日景」；完整说明见《全栈开发手册》4.6。
- `## 14.5 其它专项 skill 速查`：表 `| skill | 什么时候用 | 去哪章看 |`（design-apple、vue-enum-dict、net-* 系列、thirdnet-mcp-setup、md-to-word、admin-template-setup、uniapp-template-setup、api-typescript-spec、frontend-workflow、backend-workflow → 指回 11 / 9 / 13）。
- `## 14.6 提示词示例速查`：表 `| 想做什么 | 可以这样说 | 用的 skill |`，≥ 10 行；末尾保留提醒：原型分支等进阶提示词来自《全栈开发手册》与技能文档，未在本次走查中实跑；`svn commit` 始终由你手动执行。

- [ ] **Step 3: 核对与构建**：对照各 `SKILL.md` description；`grep -c '^```text' chapters/14-进阶与专项.md` ≥ 6；build `[OK]`；unittest 15 OK。
- [ ] **Step 4: 提交**（消息：`docs：手册下篇新写——第 14 章进阶与专项（原型分支、模板升级、Token 分析、数字孪生）`）。

---

### Task 13: 附录 15 重写 + 术语表

**Files:**
- Modify: `docs/new-hire-manual/chapters/15-附录.md`、`tools/contract.json`、`新手上路操作手册.md`

**Interfaces:**
- Consumes: 18 条 FAQ 标题（contract 校验）；新章节号（5.4、1.4 等）。
- Produces: `15` H1 `# 附录`；`## A 常见问题`（18 条 `### n. 标题` 原样）、`## B 在 ZCode 等其它工具里用`、`## C 版本与更新记录`、`## D 术语表`、`## E 反馈`；`required_strings["15-附录.md"] = ["术语表"]`。

- [ ] **Step 1: 先加必含串（应失败）**，跑 build 看到 FAIL。
- [ ] **Step 2: 重写 `15-附录.md`**

1. `# 附录`；`## A 常见问题`：18 条标题一字不改（contract 校验），正文按 §5.5 通俗化改写；把旧章节号改新号：FAQ 6「0.4 节」→「1.4 节」；FAQ 8「3.2 启动的」→「4.2 启动的」；FAQ 11「见 5.3 的表」→「见 6.3 的表」；FAQ 14「见第 8 篇」→「见 14.2」；FAQ 16「按 0.1 安装」→「按 1.1 安装」；FAQ 18「详见 4.4」→「详见 5.4」；FAQ 17「见 4.2」等按新号改。其余内容（现象 / 原因 / 怎么办）保留全部事实。
2. `## B 在 ZCode 等其它工具里用`：差异表保留（「四道门拦（5.3）」→「（6.3）」），文字通俗化。
3. `## C 版本与更新记录`：表头「走查时的插件版本」改为「对应插件版本」；0.9 行把「补 4.4 覆盖率与未覆盖清单」改为「补覆盖率与未覆盖清单（5.4）」，其余保留；新增一行：`| 1.0 | 2026-12-17 | 重构为双篇（上篇跟做 / 下篇按阶段查 skill 与提示词）；全文通俗化；新增术语表 | 3.7.8（上篇主线提示词在 3.7.6 实跑） |`。
4. `## D 术语表`（新增）：表 `| 词 | 大白话 | 在哪儿细看 |`，≥ 12 行：skill、提示词、规格文档（spec）、计划（plan）、变更记录（changelog）、子代理、收尾检查、隔离环境、运行时（微信 / H5）、覆盖对账、未覆盖清单、一键部署、模拟数据（Mock）、接口约定（契约）、前端先行、数据库迁移。每条一句白话。
5. `## E 反馈`：保留。

- [ ] **Step 3: 校验与构建**

Run: `grep -nE "见 ?[0-9]+\.[0-9]+|[0-9]+\.[0-9]+ ?节|第 [0-9]+ 篇" docs/new-hire-manual/chapters/15-附录.md` → 只剩新编号（1.4、4.2、6.3、1.1、5.4、6.3 等），无 0.4 / 3.2 / 5.3 / 4.4 旧号（版本号如 0.0.74 不算引用）。
Run: `cd docs/new-hire-manual && python tools/build.py` → `[OK] …`；`python -m unittest discover -s tools -p "test_*.py"` → `15 tests OK`。

- [ ] **Step 4: 提交**

```bash
git add -- docs/new-hire-manual/chapters/15-附录.md docs/new-hire-manual/tools/contract.json docs/new-hire-manual/新手上路操作手册.md
git commit -m "docs：手册附录重写——常见问题通俗化与编号更新、版本记录改版、新增术语表" -- docs/new-hire-manual/chapters/15-附录.md docs/new-hire-manual/tools/contract.json docs/new-hire-manual/新手上路操作手册.md
```

---

### Task 14: 全书检查、飞书同步、Word 重导与收尾提交

**Files:**
- Modify: `docs/new-hire-manual/新手上路操作手册.md`（最终 build）
- Create（本地临时目录，不入库）：`C:/Users/pig_l/AppData/Local/Temp/feishu-upload/resync.js` 等
- Create（不入库）：`docs/new-hire-manual/dist/新手上路操作手册-草稿.docx`

**Interfaces:**
- Consumes: 前 13 个任务的全部章节；`upload.js` 的 Markdown→ops 逻辑；`md-to-word` 脚本。
- Produces: 一致的全书；飞书同链接的新正文；Word 草稿。

- [ ] **Step 1: 全书一致性检查**

Run（仓库根）：
```bash
grep -rnE "第 [0-9] 篇|见 ?[0-9]+\.[0-9]+|[0-9]+\.[0-9]+ ?(节|的)" docs/new-hire-manual/chapters/
```
逐条核对每个 `x.y` 引用都落在存在的节标题上（新编号 1.1–14.6）；把漏改的旧号修掉。
再核对：每章 H1 与 spec §5.1 一致；下篇 9–14 每章 `grep -c '^```text'` ≥ 4、至少有 1 张表、有速查表；第 8 章含 24 个 skill 名。

- [ ] **Step 2: 构建、单测与仓库检查**

Run: `cd docs/new-hire-manual && python tools/build.py` → `[OK] 新手上路操作手册.md（… 行，图片 6 张，待截图 23 处）`。
Run: `cd docs/new-hire-manual && python tools/build.py --final` → 只报 23 处待截图占位（草稿预期；不修）。
Run: `cd docs/new-hire-manual && python -m unittest discover -s tools -p "test_*.py"` → `15 tests OK`。
Run（仓库根）：`node scripts/check-layout.mjs`、`node --test scripts/check-layout.test.mjs`、`node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`、`node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`、`node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-coverage.test.mjs` → 全部通过。

- [ ] **Step 3: 飞书同链接更新**

在本地临时目录 `C:/Users/pig_l/AppData/Local/Temp/feishu-upload/`（不入库）操作：

1. 读 `新手上路操作手册.md`，删掉含「待截图」的行，写到临时文件 `manual-for-feishu.md`（确认 `grep -c 待截图 manual-for-feishu.md` 为 0；`library/` 图片引用仍指向 `docs/new-hire-manual/` 相对路径，脚本里用绝对 `MANUAL_DIR` 解析）。
2. 新建冒烟文档（`POST /docx/v1/documents`，标题 `zz-manual-重构冒烟`），插入若干块后调 `DELETE /docx/v1/documents/{doc}/blocks/{doc}/children`（body `{start_index, end_index}` 或按块删）试通「清空根下全部块」，校验子块为 0；随后 `DELETE /drive/v1/files/{doc}?type=docx` 移入回收站。
3. 用 `raw_content` 给正式文档 `Takpdrs1WoXGGhxZ9D5cxB3HnId` 存快照 `snapshot-before-refactor.txt`。
4. 复制 `upload.js` 为 `resync.js` 并改 main：不创建文档，复用 `docId = 'Takpdrs1WoXGGhxZ9D5cxB3HnId'`；先清空根下全部子块（分页/分段删）；再解析 `manual-for-feishu.md` 并 `runOps`（图片上传、表格、引用块与原来一致）；每次请求节流 ~300ms，429 重试。
5. 写入后校验（脚本内 + 读取）：根级块数正常；H1 顺序为 `新手上路操作手册`、`上篇 1 准备` … `下篇 14 进阶与专项：按需再学`、`附录`；`raw_content` 含「术语表」「5.4 看覆盖率」「下篇 9 建项阶段」「下篇 13 审查与交付阶段」等关键串；`待截图` 出现 0 次；图片块 6 个；表格块数 ≥ 15。

- [ ] **Step 4: 重导 Word**

在 `docs/new-hire-manual` 下：
```bash
python ../../plugins/thirdnet-fullstack/skills/md-to-word/scripts/md_to_docx.py 新手上路操作手册.md dist/新手上路操作手册-草稿.docx
python -c "import zipfile; z=zipfile.ZipFile('dist/新手上路操作手册-草稿.docx'); print(len([n for n in z.namelist() if n.startswith('word/media/')]))"
```
Expected: `6`。

- [ ] **Step 5: 最终提交**

```bash
git status --porcelain   # 确认只有 docs/new-hire-manual 下的改动（+ untracked tempcode/ 不提交）
git add -- docs/new-hire-manual
git commit -m "docs：手册重构收尾——全书校验、合并稿重建、飞书同链接同步、Word 草稿重导" -- docs/new-hire-manual
```

若 Task 14 只改了构建产物与（可能的）错号修正，该提交只含这些；`docs/superpowers/` 下的设计与计划文档在开工前已单独提交。
