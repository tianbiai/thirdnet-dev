# 新手上路操作手册 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 产出一本让新员工在 VS Code + Claude Code 里、只照提示词操作就能走通「需求 → 开发 → 测试」的《新手上路操作手册》：先交付走查前的草稿包，走查后交付定稿 Word。

**Architecture:** 手册源放在插件仓库之外的本地目录，分 10 个章节文件写作，由零依赖的构建脚本合并成主文档并自检。提示词原文、各章必含的提示词、必写的常见问题标题登记在一份契约文件里，构建脚本据此校验，章节、清单、提示词不会走样。产品截图由执行者用 Playwright MCP 从示例项目的模拟数据模式截，工具界面截图由走查的真人截。

**Tech Stack:** Markdown；Python 3 标准库（unittest、subprocess、zipfile）；Playwright MCP；插件自带的 md-to-word（python-docx）；git。

**Spec:** `docs/superpowers/specs/2026-12-16-new-hire-operations-manual-design.md`

## Global Constraints

- 手册目录是 `D:\Vibe\新手操作手册\`，本地 git 仓库、不配置远程。手册与图片不进 `tianbiai/thirdnet-dev`（公开仓库）；设计与计划文档在该仓库的 `docs/new-hire-manual` 分支上提交。
- 不修改 `D:\SVN\CommuniQA` 和 `D:\Vibe\社区` 的任何源码与配置文件。
- 全程在主会话同步执行，不派子代理。
- 主线只写串行；并行只在进阶篇说明。
- 密钥、令牌、微信测试号 AppID（`wx` 开头 18 位）、个人账号名不得出现在文字与截图里。模板默认种子账号 `admin` / `admin@2026` 可以写（已核对模板 `SeedData.cs` 第 29、93 行）。
- 提示词 P1～P11 以 `tools/contract.json` 的登记为准，章节逐字照抄。
- 截图文件名用英文小写加连字符：`images/tool/T01-….png`、`images/product/S01-….png`。视口：管理后台 1440×900，小程序 390×844。
- 每个操作步骤按五段写：做什么 / 输入提示词 / 你会看到 / 确认点 / 可能遇到（有才写）。
- 封面基线版本：插件 3.7.5、Claude Code 2.1.177、Admin 模板 0.0.73、web 0.0.45、小程序 0.0.7（2026-12-15 的版本；走查后按当天实际更新）。
- Word 导出命令：`python /d/Vibe/thirdnet-dev/plugins/thirdnet-fullstack/skills/md-to-word/scripts/md_to_docx.py <输入.md> <输出.docx>`。
- 手册仓库的提交说明用中文，前缀 `手册：`。

## Review Focus

读者使用手册时最可能被绊倒、而各任务的常规校验又覆盖不到的五种情况。每条钉在拥有它的任务上：

1. **开发做完后 AI 不停、自己接着跑测试和审查**（收尾门没认「先不要……」）。读者应当知道怎么打断并让它停住。钉在 Task 6：04 章必含「Esc」（契约 `required_strings`）。
2. **读者用了自己的项目名或品牌**，AI 的反问与手册的示例答案对不上。手册应当说明回答可以不同、怎么选。钉在 Task 4：02 章必含「按自己的情况回答」。
3. **机器内存不足、Docker 或微信开发者工具没开**，测试在起环境阶段就失败。读者应当能自己对上原因。钉在 Task 7：05 章必含「内存」「Docker」；Task 9 的常见问题 6、7、16。
4. **中途被限流或断网**，读者以为要从头来。钉在 Task 7 与 Task 9：05 章必含「继续」；常见问题 12。
5. **截图带出 AppID、账号或令牌**。钉在 Task 11 与 Task 14：清单必含「打码」；定稿前逐张目检。

## 文件结构

```
D:\Vibe\新手操作手册\
├── README.md                    # 目录说明：怎么改、怎么构建、怎么导出
├── 新手上路操作手册.md           # 构建产物，不手改
├── chapters\                    # 分章源文件
│   ├── 00-封面与导读.md
│   ├── 01-准备.md               # 步骤 0.1～0.5
│   ├── 02-建项.md               # 步骤 1.1～1.4，P1 P2a P2b
│   ├── 03-需求.md               # 步骤 2.1～2.3，P3 P4
│   ├── 04-开发.md               # 步骤 3.1～3.2，P5 P6
│   ├── 05-测试.md               # 步骤 4.1～4.3，P7
│   ├── 06-审查与收尾.md          # 步骤 5.1～5.3，P8 P9
│   ├── 07-交付.md               # 步骤 6.1～6.2，P10 P11
│   ├── 08-进阶.md
│   └── 09-附录.md               # 常见问题 / ZCode 差异 / 版本记录 / 反馈
├── images\tool\                 # T01～T18，走查时真人截
├── images\product\              # S01～S11
├── 截图清单.md
├── 走查记录.md
├── tools\
│   ├── contract.json            # 提示词原文、各章必含项、常见问题标题
│   ├── build.py                 # 合并章节 + 自检
│   ├── test_build.py
│   ├── transcript_prompts.py    # 走查后从 Claude Code 会话记录里列出敲入的提示词
│   └── test_transcript_prompts.py
└── dist\                        # Word 产物
```

章节里的截图占位统一写成一行引用块，格式固定：

```text
> 📷 待截图 T05：文件 `images/tool/T05-create-params-dialog.png`。画面：……
```

截到图后换成 `![说明](images/tool/T05-create-params-dialog.png)`，下一行写图注。

截图文件名（Task 11、Task 12 与各章共用）：

| 编号 | 文件名 | 编号 | 文件名 |
|------|--------|------|--------|
| T01 | `images/tool/T01-plugin-marketplace.png` | T10 | `images/tool/T10-permission-prompt.png` |
| T02 | `images/tool/T02-plugins-installed.png` | T11 | `images/tool/T11-subagent-running.png` |
| T03 | `images/tool/T03-wechat-devtools-security.png` | T12 | `images/tool/T12-dev-done-summary.png` |
| T04 | `images/tool/T04-vscode-empty-project.png` | T13 | `images/tool/T13-e2e-start.png` |
| T05 | `images/tool/T05-create-params-dialog.png` | T14 | `images/tool/T14-ask-appid.png` |
| T06 | `images/tool/T06-create-done.png` | T15 | `images/tool/T15-e2e-background-running.png` |
| T07 | `images/tool/T07-requirement-clarify-dialog.png` | T16 | `images/tool/T16-e2e-failure-triage.png` |
| T08 | `images/tool/T08-spec-in-editor.png` | T17 | `images/tool/T17-review-done.png` |
| T09 | `images/tool/T09-parallel-or-serial-dialog.png` | T18 | `images/tool/T18-stop-gate-blocked.png` |
| S01 | `images/product/S01-admin-login.png` | S07 | `images/product/S07-minigram-home.png` |
| S02 | `images/product/S02-first-login-change-password.png` | S08 | `images/product/S08-minigram-activity-list.png` |
| S03 | `images/product/S03-admin-home.png` | S09 | `images/product/S09-minigram-activity-detail.png` |
| S04 | `images/product/S04-activity-list.png` | S10 | `images/product/S10-minigram-signup-success.png` |
| S05 | `images/product/S05-activity-add-dialog.png` | S11 | `images/product/S11-playwright-report.png` |
| S06 | `images/product/S06-activity-publish-confirm.png` | | |

T09、T16、T18 是「出现才截」；S02 在模拟数据模式下多半不出现。没截到的，定稿时删掉对应图文。

---

### Task 1: 工作目录、契约与构建脚本

**Files:**
- Create: `D:\Vibe\新手操作手册\README.md`
- Create: `D:\Vibe\新手操作手册\.gitignore`
- Create: `D:\Vibe\新手操作手册\tools\contract.json`
- Create: `D:\Vibe\新手操作手册\tools\build.py`
- Create: `D:\Vibe\新手操作手册\tools\test_build.py`
- Create: `D:\Vibe\新手操作手册\chapters\` 下 10 个章节骨架

**Interfaces:**
- Consumes: 无。
- Produces: 命令 `python tools/build.py [--final] [--root DIR] [--out FILE]`；退出码 0 通过、1 有问题；通过时 stdout 以 `[OK]` 开头，失败时每条问题一行、以 `[FAIL]` 开头。`contract.json` 的键：`document`、`chapters`、`prompts`、`chapter_prompts`、`faq_titles`、`required_strings`。后续所有章节任务的验证都靠这条命令。

- [ ] **Step 1: 建目录与本地仓库**

```bash
mkdir -p /d/Vibe/新手操作手册/{chapters,images/tool,images/product,tools,dist}
cd /d/Vibe/新手操作手册 && git init -b main
```

`.gitignore` 两行：`dist/`、`__pycache__/`。`README.md` 写明：章节在 `chapters/` 改，主文档是构建产物不要手改，`python tools/build.py` 构建加自检、加 `--final` 做定稿检查，Word 导出命令见 Global Constraints。

- [ ] **Step 2: 写契约文件 `tools/contract.json`**

内容如下，逐字写入。提示词原文以这份文件为唯一来源，章节从这里抄：

```json
{
  "document": "新手上路操作手册.md",
  "chapters": [
    "00-封面与导读.md",
    "01-准备.md",
    "02-建项.md",
    "03-需求.md",
    "04-开发.md",
    "05-测试.md",
    "06-审查与收尾.md",
    "07-交付.md",
    "08-进阶.md",
    "09-附录.md"
  ],
  "prompts": {
    "P1": "/thirdnet-fullstack:thirdnet-fullstack 创建一个社区项目的基础框架，包含后端、管理后台和微信小程序三部分。",
    "P2a": "启动项目管理后台",
    "P2b": "启动小程序的 H5 预览",
    "P3": "给这个项目加一个「社区活动」功能，先不要写代码：\n1. 管理后台：活动管理页面——新增、编辑、删除活动，发布活动，查看详情。活动只有「草稿」和「已发布」两种状态，已发布的不能再改、不能再删。\n2. 小程序：活动列表、活动详情、报名。\n3. 规则：只有已发布的活动小程序能看到；名额满了或者过了结束时间不能报名；同一个人不能重复报名。\n不清楚的地方先问我，然后出计划和规格文档给我审。",
    "P4": "活动标题限制在 30 个字以内，先更新规格文档，不要改代码。",
    "P5": "规格没问题，按规格开始开发，这次串行执行。开发完成后停下来向我汇报，先不要跑测试和代码审查，我手动验证后再让你继续。",
    "P6": "启动项目，我要在浏览器里实际点一遍活动管理和小程序报名。",
    "P7": "跑一下 E2E：给这次新增的活动管理功能补业务用例，跑到全绿并出测试报告。出完报告停下来向我汇报，先不做代码审查。",
    "P8": "对本次活动管理模块的改动做一次全栈代码审查。",
    "P9": "按审查报告修复 Major 和 Minor 问题，修完重新审查。",
    "P10": "基于当前项目生成用户手册和测试用例文档。",
    "P11": "把 docs 目录下的用户手册和测试用例文档转成 Word。"
  },
  "chapter_prompts": {
    "02-建项.md": ["P1", "P2a", "P2b"],
    "03-需求.md": ["P3", "P4"],
    "04-开发.md": ["P5", "P6"],
    "05-测试.md": ["P7"],
    "06-审查与收尾.md": ["P8", "P9"],
    "07-交付.md": ["P10", "P11"]
  },
  "faq_titles": [
    "后端首次启动就崩溃",
    "端口被旧项目占用",
    "docker compose 命令报错",
    "首次登录被要求改密码",
    "小程序测试要用测试号 AppID",
    "微信开发者工具状态异常",
    "跑测试时内存不足",
    "自己的开发服务器和测试环境抢端口",
    "两轮测试之间端口没释放",
    "全量测试比想象中慢",
    "AI 收工时被拦住了",
    "会话中断或被限流后怎么继续",
    "npm 或 NuGet 源连不上",
    "模板不是最新版",
    "数据库迁移没有自动执行",
    "Docker 没开或没装"
  ],
  "required_strings": {
    "02-建项.md": ["按自己的情况回答"],
    "04-开发.md": ["Esc"],
    "05-测试.md": ["内存", "Docker", "继续"],
    "截图清单.md": ["打码"]
  }
}
```

- [ ] **Step 3: 写 10 个章节骨架**

每个文件只有一行一级标题，标题文字为文件名去掉序号，例如 `# 准备`、`# 审查与收尾`。

- [ ] **Step 4: 写失败的测试 `tools/test_build.py`**

用 unittest，只用标准库。辅助函数 `make_tree(tmp)` 在临时目录里照契约生成一棵干净树：复制 `tools/contract.json`；按 `chapters` 建章节，把 `chapter_prompts` 里每条提示词的每一行写进对应章节，把 `faq_titles` 全部写进 `09-附录.md`，`截图清单.md` 写入 `required_strings` 里要求的字符串（如「打码」），不含任何截图编号。每个用例调 `run_build(tmp, *args)`（`subprocess.run([sys.executable, build.py 路径, "--root", tmp, *args])`）并断言退出码与输出。用例与断言：

- `test_clean_tree_passes`：退出码 0，stdout 以 `[OK]` 开头。
- `test_merge_follows_filename_order`：`01-准备.md` 写「甲」、`02-建项.md` 写「乙」→ 主文档里「甲」的下标小于「乙」。
- `test_missing_chapter_fails`：删掉 `05-测试.md` → 退出码 1，输出含 `05-测试.md`。
- `test_missing_image_fails`：某章加 `![x](images/product/S01-admin-login.png)`，文件不存在 → 退出码 1，输出含 `S01-admin-login.png`。
- `test_placeholder_must_be_in_checklist`：某章加 `> 📷 待截图 T05：文件 \`images/tool/T05-create-params-dialog.png\`。画面：x`，清单为空 → 退出码 1，输出含 `T05`。
- `test_final_rejects_placeholders`：同上但清单含 `T05`，加 `--final` → 退出码 1，输出含 `待截图`。
- `test_final_accepts_resolved_images`：占位换成 `![x](images/tool/T05-create-params-dialog.png)` 并建该文件，清单含 `T05`，加 `--final` → 退出码 0。
- `test_product_placeholder_round_trips`：占位 `待截图 S04` 且清单含 `S04` → 不加 `--final` 退出码 0。
- `test_prompt_line_missing_fails`：从 `05-测试.md` 删掉 P7 那一行 → 退出码 1，输出含 `P7`。
- `test_required_string_missing_fails`：从 `04-开发.md` 删掉 `Esc` → 退出码 1，输出含 `Esc`。
- `test_faq_title_missing_fails`：从 `09-附录.md` 删掉 `跑测试时内存不足` → 退出码 1，输出含该标题。
- `test_sensitive_appid_fails`：某章放 `wx0123456789abcdef` → 退出码 1，输出含 `敏感`。
- `test_sensitive_user_path_fails`：某章放 `C:\Users\zhangsan\.claude.json` → 退出码 1，输出含 `敏感`。

- [ ] **Step 5: 运行测试，确认失败**

Run: `cd /d/Vibe/新手操作手册 && python -m unittest discover -s tools -p "test_*.py"`
Expected: 全部 ERROR（`build.py` 不存在）。

- [ ] **Step 6: 实现 `tools/build.py`**

只做下面八项检查，顺序即输出顺序：

1. **章节齐全**：`chapters` 列出的文件都存在。
2. **合并**：按文件名升序拼接章节，两章之间空一行，写到 `--out`（默认 `root/document`）。
3. **图片引用存在**：正则 `!\[[^\]]*\]\((images/[^)\s]+)\)` 的每个目标文件存在。
4. **截图编号对得上**：正文里的占位编号（正则 `待截图\s*([TS]\d{2})`）与已入位图片的编号（文件名里的 `[TS]\d{2}`）合起来，必须等于 `截图清单.md` 里出现的全部 `[TS]\d{2}`（两边都不能多、不能少）。加 `--final` 时正文不得有任何占位。
5. **提示词原文**：`chapter_prompts` 每章的每条提示词，其每个非空行都作为完整的一行出现在该章文件里（比较前去掉行尾空白）。
6. **必含字符串**：`required_strings` 列出的字符串出现在对应文件里（文件可以是章节，也可以是根目录下的 `截图清单.md`）。
7. **常见问题齐全**：`faq_titles` 每个标题都出现在合并后的正文里。
8. **敏感信息**：对合并后的正文、`截图清单.md`、`走查记录.md`（存在才查）跑四条正则，命中即报 `敏感信息`：
   - `wx[0-9a-f]{16}`
   - `eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{10,}`
   - `\bsk-[A-Za-z0-9]{16,}`
   - `[A-Za-z]:\\Users\\(?!<)[^\\\s<>"']+`

通过时输出一行 `[OK] <主文档>（N 行，图片 X 张，待截图 Y 处）`。

- [ ] **Step 7: 运行测试，确认通过**

Run: `cd /d/Vibe/新手操作手册 && python -m unittest discover -s tools -p "test_*.py"`
Expected: `Ran 13 tests`、`OK`。再跑 `python tools/build.py`，Expected: 以 `[OK]` 开头、`待截图 0 处`。

- [ ] **Step 8: 提交**

```bash
cd /d/Vibe/新手操作手册 && git add -A && git commit -m "手册：搭目录、契约与构建自检脚本"
```

---

### Task 2: 封面与导读

**Files:**
- Create（改写骨架）: `chapters/00-封面与导读.md`

**Interfaces:**
- Consumes: Task 1 的 `python tools/build.py`。

- [ ] **Step 1: 写封面与导读**，必含：
  - 标题下一行版本：`手册版本：0.9（草稿，待走查）`；走查后改 `1.0`。
  - **适用版本**表：走查日期（草稿期写「待走查」）、插件版本、Claude Code 版本、Admin 模板、web 模板、小程序模板，值取 Global Constraints 的基线。
  - **这本手册管什么**：第一次上手的完整流程。**不管什么**：查某个技能怎么用、看框架细节——去《全栈开发手册》第 4、5 章。
  - **全流程一览**表：篇 | 这一步做什么 | 提示词编号 | 参考耗时。参考耗时取自 2026-12-15 的实跑：建项约 20 分钟、需求约 15 分钟、开发约 30 分钟、测试 1～2 小时、审查约 10 分钟；准备篇另算，约 1 小时；主线合计约 3 小时。
  - **怎么用**：提示词整段复制；`<尖括号>` 里是要替换的；「示例回答」只是例子；截图编号对应《截图清单》。

- [ ] **Step 2: 构建自检**

Run: `cd /d/Vibe/新手操作手册 && python tools/build.py`
Expected: `[OK]`。

- [ ] **Step 3: 提交**：`手册：封面与导读`

---

### Task 3: 准备篇

**Files:**
- Modify: `chapters/01-准备.md`

**Interfaces:**
- Consumes: Task 1 的构建命令；事实来源——《全栈开发手册》2.1～2.6（安装、配置、装插件、免确认），`plugins/thirdnet-fullstack/skills/e2e-testing/references/wechat-devtools.md` 第 2 节（微信开发者工具一次性准备）。

- [ ] **Step 1: 写步骤 0.1～0.5**，必含：
  - **0.1 装软件**：表格五列——软件 | 用途 | 去哪装 | 验证命令 | 期望输出。行：VS Code（扩展 `claude`、`svn`、中文语言包）、Git、Node.js（写「装 LTS 版；示例机器 v24.13.0」）、.NET 10 SDK（`dotnet --version`，示例 `10.0.301`）、Docker Desktop（`docker info --format "{{.ServerVersion}}"` 输出版本号即正常）、微信开发者工具、SVN 命令行（选装，进阶篇用）、Python 3（选装，交付篇转 Word 用，装后执行 `pip install python-docx markdown Pillow`）。末尾一行：`dotnet new list thirdnet` 应列出 `thirdnet-admin` 与 `thirdnet-service` 两个模板，没有也不必手装，建项时 AI 会自动装最新。
  - **0.2 配置 Claude Code**：照《全栈开发手册》2.2，配置值一律写占位（`<模型地址>`、`<密钥>`）。确认点：输入「你好」有回复。
  - **0.3 装插件**：照《全栈开发手册》2.3，界面操作为主线（占位 T01、T02），命令行方式作备选。确认点：对 AI 说「列出当前可用的 thirdnet 技能」，能看到 `thirdnet-fullstack` 下的一批技能。末尾一段「免确认」提示，照《全栈开发手册》2.6，注明按公司约定决定。
  - **0.4 微信开发者工具一次性准备**：打开 → 扫码登录 → 设置 → 安全设置 → 开启「服务端口」（占位 T03）；回首页点「测试号」看 AppID（`wx` 开头 18 位），记在本地备忘，测试篇要用，不要发群、不要写进任何文档。
  - **0.5 环境自检表**：把上面各验证命令合成一张表，逐条跑，全过再往下。

- [ ] **Step 2: 构建自检**

Run: `cd /d/Vibe/新手操作手册 && python tools/build.py`
Expected: `[OK]`，`待截图 3 处`。

- [ ] **Step 3: 提交**：`手册：准备篇`

---

### Task 4: 建项篇

**Files:**
- Modify: `chapters/02-建项.md`

**Interfaces:**
- Consumes: Task 1 的构建命令；事实来源——《全栈开发手册》3.1、3.2，`D:\SVN\CommuniQA\README.md`（目录布局与端口）。

- [ ] **Step 1: 写步骤 1.1～1.4**，五段式逐步写，必含：
  - **1.1** 新建空目录（示例 `D:\work\Community`，建议英文、无空格），VS Code 打开文件夹，首次提示是否信任文件夹选信任，右上角打开 Claude Code 面板（占位 T04）。
  - **1.2** 提示词 P1。AI 会反问几个参数，给「示例回答」表：项目名 `Community`、管理后台品牌用默认、小程序应用名「幸福社区」、数据库 MCP 选跳过。**钉住 Review Focus 第 2 条**：表下写明——这些回答按自己的情况回答即可，取值不同只影响名字和界面文案，不影响后面的步骤。
    讲清等待期间 AI 在做什么（装最新模板、建三端、起数据库容器、启动后端，约 20 分钟）。占位 T05、T06。目录结构用文字树，标出测试底座 `e2e/` 在 `backend/Community.Admin/` 这一层。确认点：AI 汇报创建完成，且它给出的健康检查地址在浏览器里能打开。「可能遇到」指向常见问题 1、2、3、14。
  - **1.3** 提示词 P2a。浏览器打开管理后台（默认 `http://localhost:3000`），种子账号 `admin` / `admin@2026`，首次登录强制改密。占位 S01、S02、S03。确认点：进入首页。
  - **1.4** 提示词 P2b。浏览器打开小程序 H5 预览（默认 `http://localhost:5173`，模拟数据模式）。占位 S07。

- [ ] **Step 2: 构建自检**

Run: `cd /d/Vibe/新手操作手册 && python tools/build.py`
Expected: `[OK]`；P1、P2a、P2b 与「按自己的情况回答」的检查都过。

- [ ] **Step 3: 提交**：`手册：建项篇`

---

### Task 5: 需求篇

**Files:**
- Modify: `chapters/03-需求.md`

**Interfaces:**
- Consumes: Task 1 的构建命令；事实来源——`plugins/thirdnet-fullstack/skills/frontend-workflow/SKILL.md` 的「需求澄清」「文档驱动开发」两节，`D:\SVN\CommuniQA` 的 `frontend/web/specs/activity.md`、`backend/Community.Admin/plan.md`（看规格文档长什么样）。

- [ ] **Step 1: 写步骤 2.1～2.3**，必含：
  - **2.1 需求怎么写**：四要素模板——给谁用、在哪个端；要哪些页面；每个页面有什么；有什么规则。填好的例子就是 P3。
  - **2.2** 提示词 P3（整段放进代码块）。AI 会反问：给三轮的典型问题表（平台与范围 → 数据与交互 → 设计风格；每轮 2～4 题、每题 2～4 个选项），配示例回答，并说明答不上来可以直接选它的推荐项。答完 AI 先出文档再写代码，给文档位置表：后端 `backend/Community.Admin/` 下的 `plan.md`、`spec.md`、`changelog.md`；管理后台 `frontend/web/` 下的 `spec.md`、`specs/活动管理.md`；小程序 `frontend/minigram/` 下同名文件。占位 T07。
  - **2.3 审文档**：看三处——功能清单、字段表、规则。要改就发 P4（可选）。占位 T08。确认点：规格与你想的一致。附一句可选提示：想更稳，可以先用计划模式（Shift+Tab 切换）只出计划。

- [ ] **Step 2: 构建自检**

Run: `cd /d/Vibe/新手操作手册 && python tools/build.py`
Expected: `[OK]`；P3、P4 的逐行检查过。

- [ ] **Step 3: 提交**：`手册：需求篇`

---

### Task 6: 开发篇

**Files:**
- Modify: `chapters/04-开发.md`

**Interfaces:**
- Consumes: Task 1 的构建命令；事实来源——`plugins/thirdnet-fullstack/skills/thirdnet-fullstack/SKILL.md` 的「全栈功能开发流程」「前端阶段」「后端阶段」，`D:\SVN\CommuniQA\frontend\web\src\views\activity\index.vue`（按钮文字）、`frontend\minigram\src\pages\activity\detail.vue`（报名按钮三态）、`frontend\minigram\src\mock\data\activity.ts`（模拟数据里的活动名）。

- [ ] **Step 1: 写步骤 3.1～3.2**，必含：
  - **3.1** 提示词 P5。AI 可能先问并行还是串行——选串行，两句话讲清区别（并行更快，但同时跑多个代理、更吃额度；新手先选串行，看得清每一步）。占位 T09。接着讲画面上会依次出现什么：权限确认（占位 T10）、子代理运行（占位 T11，解释前端先定接口约定、模拟数据和页面，后端再照约定实现）、开发完成的汇报（占位 T12，解释「可测清单」是下一阶段写测试用例的依据）。约 30 分钟。AI 中途可能反问的典型情况表（缓存要不要建、端口怎么定、迁移没自动执行），一般选推荐项。
    **钉住 Review Focus 第 1 条**：单独一段「AI 停不下来怎么办」——按 Esc 打断，再说一遍「先停在这里，我手动验证后再让你继续」。
  - **3.2** 提示词 P6。手动走一遍，操作清单：管理后台进「活动管理」→ 新增 → 填写 → 确定 → 发布 → 确认；小程序进活动列表 → 点进详情 → 立即报名 → 看到「报名成功」→ 再报一次看到已报名的提示。占位 S04、S05、S06、S08、S09、S10，标注「走查时顺手截」。确认点：两端都走通。

- [ ] **Step 2: 构建自检**

Run: `cd /d/Vibe/新手操作手册 && python tools/build.py`
Expected: `[OK]`；P5、P6 与 `Esc` 的检查过。

- [ ] **Step 3: 提交**：`手册：开发篇`

---

### Task 7: 测试篇

**Files:**
- Modify: `chapters/05-测试.md`

**Interfaces:**
- Consumes: Task 1 的构建命令；事实来源——`plugins/thirdnet-fullstack/skills/e2e-testing/SKILL.md` 的「铁律」「工作流（六阶段）」与 `references/fix-loop.md`，`D:\SVN\CommuniQA\backend\Community.Admin\e2e\.e2e-runtime\orchestrator\20261215-211914\report.md`（报告样式）。

- [ ] **Step 1: 写步骤 4.1～4.3**，必含：
  - **4.1 测试前检查清单**（五项，逐项写怎么做）：停掉自己开的开发服务器（对 AI 说「停掉开发服务器」）；空闲内存 8GB 以上（任务管理器看）；Docker Desktop 开着；微信开发者工具开着且已登录；测试号 AppID 在手边。
  - **4.2** 提示词 P7。AI 依次做：探测环境（占位 T13）→ 给这次改动补测试用例 → 后台起一套隔离环境先跑子集、再跑全量（占位 T15）。它可能向你要测试号 AppID（占位 T14）——把准备篇记下的那个告诉它，它只写进本机测试目录下的本地配置，不进代码库。时长预期：首轮连起环境约 10 分钟，全量含小程序 20～25 分钟；期间别让电脑睡眠、别跑别的重活。
    **钉住 Review Focus 第 3、4 条**：这一节要讲清——如果连测试都没开始跑就失败了，多半是内存不足、Docker 或微信开发者工具没开，对着常见问题 6、7、16 处理；中途被限流或断网，在同一会话说「继续」就行，不用重来。
  - **4.3 读报告**：AI 汇报的测试结论里先看风险级别和通过、失败数；报告在 `backend/Community.Admin/e2e/.e2e-runtime/orchestrator/<轮次>/report.md`，摘录 CommuniQA 那份报告第 1 节的结论代码块作样子；Playwright 的 HTML 报告在 `e2e/playwright-report/index.html`（占位 S11）。没全绿时 AI 会先归因——用例自身的问题、产品的缺陷、环境问题三类——改产品代码前会先征求同意（占位 T16，出现才截）。放一个真实案例框：2026-12-15 的测试抓到一个会让报名接口直接报错的缺陷。确认点：结论「通过」、风险级别低。

- [ ] **Step 2: 构建自检**

Run: `cd /d/Vibe/新手操作手册 && python tools/build.py`
Expected: `[OK]`；P7 与「内存」「Docker」「继续」的检查过。

- [ ] **Step 3: 提交**：`手册：测试篇`

---

### Task 8: 审查收尾篇与交付篇

**Files:**
- Modify: `chapters/06-审查与收尾.md`、`chapters/07-交付.md`

**Interfaces:**
- Consumes: Task 1 的构建命令；事实来源——`plugins/thirdnet-fullstack/hooks/hooks.json` 的 Stop 提示词（四道门的原文），`skills/fullstack-review/SKILL.md` 的「严重级别与阻断规则」「报告输出」，`D:\SVN\CommuniQA\review-report.md` 第 1、2 节。

- [ ] **Step 1: 写步骤 5.1～5.3**，必含：
  - **5.1** 提示词 P8。审查报告在项目根 `review-report.md`，摘录 CommuniQA 那份的概要段与严重级别统计表作样子，讲四个级别（Critical、Major、Minor、Info）各自要不要改。占位 T17。
  - **5.2** 有 Critical 或 Major 时发 P9，修完 AI 会重新审查。
  - **5.3 收尾门**：用一张表讲四道门（文档、注释、审查、测试）各查什么；被拦时画面上会出现什么（占位 T18，出现才截）、怎么照提示补（例如「同步更新 spec 和 changelog」）。末尾解释：为什么前面每条提示词都带着「先不要……」——不让它停，AI 就会自己一路做到审查完。

- [ ] **Step 2: 写步骤 6.1～6.2（交付篇，可选）**，必含：P10 生成用户手册与测试用例文档到 `docs/`；P11 转 Word；一句说明这一步可跳过，不影响前面任何验收。

- [ ] **Step 3: 构建自检**

Run: `cd /d/Vibe/新手操作手册 && python tools/build.py`
Expected: `[OK]`；P8～P11 的检查过。

- [ ] **Step 4: 提交**：`手册：审查收尾篇与交付篇`

---

### Task 9: 进阶篇与附录

**Files:**
- Modify: `chapters/08-进阶.md`、`chapters/09-附录.md`

**Interfaces:**
- Consumes: Task 1 的构建命令；事实来源——契约 `faq_titles`；2026-12-15 会话与 `D:\Vibe\社区\backend\CommunityActivity.Admin\e2e\.e2e-runtime\orchestrator\20261214-205226\report.md` 第 5 节（踩坑素材）；`D:\Vibe\thirdnet-dev\CLAUDE.md` 的「已知差异」；《全栈开发手册》3.4.3、3.5、3.6、3.7。

- [ ] **Step 1: 写进阶篇**：主题表四列——主题 | 什么时候用 | 怎么开始 | 详见。行：迭代改需求（例句「首页的卡片布局改成列表形式」，见《全栈开发手册》3.3）、并行开发、原型分支流程（给出 3.6.2 的提示词表，注明本章未在本次走查中实跑）、模板升级（3.5）、Token 消耗分析（3.7）、全套交付文档（thirdnet-doc-generator）。开头写明可跳过。

- [ ] **Step 2: 写附录**
  - **A 常见问题**：契约里 16 个标题各一条，每条三小段——现象 / 原因 / 怎么办。逐条对照素材核实，不凭印象写。
  - **B ZCode 差异对照**：表两列——事项 | 在 ZCode 里怎么办。至少四行：自动收尾检查不生效（手动跑全栈审查、核对文档、核对测试报告）、技能调用靠自觉、其余以《全栈开发手册》为准、截图界面不同。
  - **C 版本与更新记录**：表四列——手册版本 | 日期 | 改了什么 | 走查时的插件版本。首行填 0.9。
  - **D 反馈**：发现手册和实际对不上，记下步骤号和现象，交给维护人（姓名待定，写 `<维护人>`）。

- [ ] **Step 3: 构建自检**

Run: `cd /d/Vibe/新手操作手册 && python tools/build.py`
Expected: `[OK]`；16 个常见问题标题的检查过。

- [ ] **Step 4: 提交**：`手册：进阶篇与附录`

---

### Task 10: 产品截图

**Files:**
- Create: `images/product/` 下 S01、S03、S07、S08、S09、S11 六张（S02 出现就一并截，共七张）
- Modify: 各章里对应编号的占位

**Interfaces:**
- Consumes: `D:\SVN\CommuniQA` 的前端工程与现成报告；只读不改。
- Produces: 六到七张 PNG，文件名见本计划开头的表。

- [ ] **Step 1: 起管理后台（模拟数据模式）**

```bash
cd /d/SVN/CommuniQA/frontend/web && VITE_MOCK_ENABLED=true npm run dev
```

后台运行。轮询 `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000`，直到 200。3000 被占就加 `-- --port 3001`，后面地址跟着换。

- [ ] **Step 2: 起小程序 H5（默认就是模拟数据模式）**

```bash
cd /d/SVN/CommuniQA/frontend/minigram && npm run dev:h5
```

后台运行。地址以启动日志打印的为准，默认 `http://localhost:5173`。

- [ ] **Step 3: 用 Playwright MCP 截管理后台**

`browser_resize` 到 1440×900。打开 `http://localhost:3000/`，登录页稳定后截 S01。填任意账号密码登录；若弹出首次改密窗口，截 S02；进入首页后截 S03。两张都只截视口，不截整页。

- [ ] **Step 4: 截小程序**

`browser_resize` 到 390×844。打开首页截 S07；打开 `#/pages/activity/list` 截 S08；点第一张活动卡片进详情，截 S09。

- [ ] **Step 5: 截 Playwright 报告**

```bash
cd /d/SVN/CommuniQA/backend/Community.Admin/e2e/playwright-report && python -m http.server 8765
```

后台运行。`browser_resize` 回 1440×900，打开 `http://localhost:8765/`，等数字渲染完截 S11。

- [ ] **Step 6: 入位并逐张目检**

截图时把 Playwright MCP 的 `filename` 指成 `.playwright-mcp/<文件名>`（插件仓库已忽略该目录，不会进仓库），截完按文件名表移动到 `images/product/`。用 Read 打开每一张，确认：页宽下文字可读、没有密钥、账号、AppID。

- [ ] **Step 7: 收尾**

停掉三个后台服务，确认 3000、5173、8765 端口已释放。若之后启动报有残留锁，按报错提示删锁文件。

- [ ] **Step 8: 换占位**

把 S01、S03、S07、S08、S09、S11（有 S02 也一样）的占位行换成图片引用加图注；S04、S05、S06、S10（以及没截到的 S02）保留占位。

- [ ] **Step 9: 构建自检**

Run: `cd /d/Vibe/新手操作手册 && python tools/build.py`
Expected: `[OK]`，`图片` 数等于入位数，`待截图` 数等于 18 加保留的产品占位数。

- [ ] **Step 10: 提交**：`手册：产品截图入位`

---

### Task 11: 截图清单与走查记录

**Files:**
- Create: `D:\Vibe\新手操作手册\截图清单.md`、`D:\Vibe\新手操作手册\走查记录.md`

**Interfaces:**
- Consumes: Task 10 结束时正文里剩下的占位编号。
- Produces: 走查人照着用的两份文件；`截图清单.md` 里的编号集合必须与正文占位加已入位图片的编号集合相等（Task 1 检查 4）。

- [ ] **Step 1: 写《截图清单.md》**，必含：
  - 开头三段：怎么截（`Win+Shift+S`，只框与这一步有关的区域）；存到哪、叫什么名（`images/tool/` 或 `images/product/`，文件名见表）；**打码**要求——密钥、令牌、AppID、个人账号名出现就涂掉。
  - 表六列：编号 | 步骤 | 什么时候截 | 画面要求 | 文件名 | 已截（空方框）。行覆盖正文里全部占位编号，画面要求一句。T09、T16、T18 标「出现才截」。

**钉住 Review Focus 第 5 条**：打码要求必须写进去。

- [ ] **Step 2: 写《走查记录.md》**，必含：表头——走查人、日期、开始与结束时间、当天的插件版本与 Claude Code 版本、三端模板版本、新建的项目目录；取值表——项目名、品牌、小程序应用名实际填了什么；记录表四列——步骤号 | 现象（卡住、看不懂、和手册不一样） | 截图了吗 | 备注。

- [ ] **Step 3: 构建自检**

Run: `cd /d/Vibe/新手操作手册 && python tools/build.py`
Expected: `[OK]`（清单编号与正文一致、含「打码」）。

- [ ] **Step 4: 提交**：`手册：截图清单与走查记录`

---

### Task 12: 首版打包与移交

**Files:**
- Create: `dist/新手上路操作手册-草稿.docx`

- [ ] **Step 1: 导出 Word 草稿**

```bash
cd /d/Vibe/新手操作手册 && python /d/Vibe/thirdnet-dev/plugins/thirdnet-fullstack/skills/md-to-word/scripts/md_to_docx.py 新手上路操作手册.md dist/新手上路操作手册-草稿.docx
```

Expected: 控制台无报错，文件生成。

- [ ] **Step 2: 核对图片嵌入**

```bash
python -c "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); print(len([n for n in z.namelist() if n.startswith('word/media/')]))" dist/新手上路操作手册-草稿.docx
```

Expected: 等于正文里的图片引用数（Task 10 Step 9 输出的「图片 X 张」）。

- [ ] **Step 3: 交给自己过一遍**

从封面读到附录，只看三件事：提示词块是否醒目、占位行是否说清了要截什么、表格有没有串列；页数目标 25～40 页，超出就压缩重复的话和过长的说明。发现问题改章节后重跑 Step 1、2。

- [ ] **Step 4: 打标签并移交**

```bash
cd /d/Vibe/新手操作手册 && git tag v0.9-draft
```

向用户报告三样东西的位置：`新手上路操作手册.md`、`截图清单.md`、`走查记录.md`，并说明走查约 3 小时、需要一台按准备篇装好环境的机器。

---

### 人工环节：走查（约 3 小时，不在本计划内执行）

真人按草稿在 VS Code + Claude Code 里走一遍，截工具界面的图，随手记卡点。结束时告知执行者，并提供走查时新建的项目目录路径。发现插件或模板本身的缺陷，记下交给维护人，修完只重走受影响的步骤。

---

### Task 13: 校对修正（走查后）

**Files:**
- Create: `tools/transcript_prompts.py`、`tools/test_transcript_prompts.py`
- Modify: 全部章节、`images/`、`截图清单.md`、`走查记录.md`

**Interfaces:**
- Consumes: 走查产生的 Claude Code 会话记录（`~/.claude/projects/<项目路径编码>/<会话>.jsonl`）与走查人的新项目。
- Produces: 命令 `python tools/transcript_prompts.py <jsonl> [--out FILE]`，按时间顺序输出 `[序号] 时间 原文`。

- [ ] **Step 1: 找到会话记录**

`ls -t ~/.claude/projects/*/*.jsonl | head`，按走查日期和项目目录认出那一份；认不出就问用户走查时的项目路径。

- [ ] **Step 2: 写 `transcript_prompts.py`（先测后写）**

测试 `test_lists_typed_prompts_only`：一段合成 JSONL，含一条用户敲入的消息、一条工具结果回传（`content` 是数组且含 `tool_result`）、一条元消息（`isMeta` 为真）、一条子代理消息（`isSidechain` 为真）、一条以 `<` 开头的系统注入文本 → 只输出那一条用户敲入的，格式含序号与时间。脚本只认 `type` 为 `user`、排除上述四类，取 `content` 为字符串或数组里 `type` 为 `text` 的文本。

Run: `cd /d/Vibe/新手操作手册 && python -m unittest discover -s tools -p "test_*.py"`
Expected: 全部通过。

- [ ] **Step 3: 逐条核对提示词**

对 P1～P11 每条判三种情况之一：与实际敲入的一致；措辞不同但意思一样——以实际敲入的为准改契约和章节；没敲或卡住——按走查记录修订该步。改了契约就重跑构建，保证逐行检查仍然通过。

- [ ] **Step 4: 按走查记录修订章节**

每条记录要么改手册、要么归为插件缺陷（写进给维护人的清单，不改手册）。新踩到的坑补进常见问题，并同步加进契约 `faq_titles`。

- [ ] **Step 5: 工具截图入位**

`images/tool/` 里有图的占位换成图片引用加图注；T09、T16、T18 没图的删掉占位行及对应说明。清单同步。

- [ ] **Step 6: 产品截图对照新项目重核**

逐张对比走查产生的新项目；界面不同的，按 Task 10 的办法从该项目上重截（模拟数据模式，或走查人已顺手截的图）。占位全部清掉。

- [ ] **Step 7: 更新封面与更新记录**

走查日期、当天的插件版本、Claude Code 版本、三端模板版本改为实际值；手册版本改 `1.0`；附录 C 加一行。

- [ ] **Step 8: 定稿检查**

Run: `cd /d/Vibe/新手操作手册 && python tools/build.py --final`
Expected: `[OK]`，`待截图 0 处`。

- [ ] **Step 9: 提交**：`手册：走查校对修正，版本 1.0`

---

### Task 14: 定稿与分发

**Files:**
- Create: `dist/新手上路操作手册-v1.0.docx`
- Modify: `D:\Vibe\thirdnet-dev\全栈开发手册.md`（第 5 章加一行链接与更新日志一行）

- [ ] **Step 1: 导出并核对**

同 Task 12 的 Step 1、2，输出 `dist/新手上路操作手册-v1.0.docx`；`word/media/` 的文件数等于正文图片引用数。

- [ ] **Step 2: 逐张目检工具截图**

用 Read 打开 `images/tool/` 下每一张，确认没有 AppID、账号、令牌；有就请走查人重截或打码后替换，重跑 Step 1。**钉住 Review Focus 第 5 条。**

- [ ] **Step 3: 对验收标准**

对照 Spec 第 9 节五条逐条打勾，结果写进给用户的报告。

- [ ] **Step 4: 上传与加链接**

把 Word 交用户上传到内部服务器（位置由用户提供）。在《全栈开发手册》第 5 章加一小节指向它，更新日志加一行；在 `docs/new-hire-manual` 分支按路径提交。合并到 main 由用户决定。

- [ ] **Step 5: 提交并打标签**：手册仓库 `git tag v1.0`。
