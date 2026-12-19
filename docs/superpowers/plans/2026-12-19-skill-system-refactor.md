# thirdnet-fullstack 技能体系重构 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task（按用户全局规则在主会话顺序执行，默认不派子代理）. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 thirdnet-fullstack 插件的 24 个自有技能按项目开发流程重排为四层 26 个技能（入口 / 阶段 / 模块 / 手册 / 工具），统一命名、规则单一出处，并把路由收敛到一份 `routing.json`，连带钩子、子代理、发版断言与全部文档同步。

**Architecture:** 先做行为不变的准备（`routing.json` 旧名 + 合规门改读清单）；再用一个原子提交完成目录改名与版本/计数同步；随后分主题迁移内容并瘦身；之后同步文档；最后新增断言与测试把新结构锁住。每个任务结束都让 `node --test` 与 `node scripts/check-layout.mjs` 保持绿。

**Tech Stack:** Node.js（零依赖脚本与 `node:test`）、Markdown / YAML frontmatter、Python 3 标准库（新人手册构建与测试）。

**Spec:** `docs/superpowers/specs/2026-12-19-skill-system-refactor-design.md`

**Execution method:** Native — 用户全局规则要求任务默认在主会话同步执行，不派子代理；执行时按任务顺序逐个完成并提交。

## Global Constraints

- 入口技能名固定 `thirdnet-fullstack`（不改）；其余技能改名、删除、合并见「任务 2」对照表，不保留旧名别名。
- 命名规则：阶段 `flow-<名称>`（不带序号）、模块 `be-<领域>` / `fe-<领域>`、手册 `framework-guide`、工具 `tool-<名称>`；全小写连字符，目录名 = frontmatter `name`。
- 描述规则：每个技能 `description` 折叠空白后 ≤ 300 字符，三句话（做什么 / 何时用 / 边界）；阶段技能以 `环节 N·` 开头（N = `routing.json` 的 `stages[].order`）。
- 标题规则：七个阶段技能都含 `## 何时进入`、`## 前置条件`、`## 步骤`、`## 产出文档`、`## 完成判据`、`## 用到的技能`、`## 下一步`（顺序不限、可另加标题）；十一个模块技能都含 `## 适用范围`、`## 代码审查清单`、`## 相关规则`。
- 体量：大脑 `thirdnet-fullstack/SKILL.md` ≤ 250 行；`framework-guide/SKILL.md` 正文 ≤ 120 行。
- 每条规则只有一个出处（设计 §5.9）；不改编码规则语义、四道收尾门判定、文档种类与位置、外部技能引用方式、框架仓 `D:\Vibe\ThirdNet.AI`。
- 版本：插件 3.8.0 → **4.0.0**；marketplace 顶层 metadata.version 0.109.0 → **0.110.0**；技能版本按「任务 2」版本表；CHANGELOG 新条目首行 `## 4.0.0 - 2026-12-19`。
- 所有文档与 commit message 使用中文；每个任务只 `git add` 本任务列出的文件后提交，不夹带无关改动。
- 工作分支：`feat/skill-system-refactor`。命令一律在仓库根执行；每个任务必跑三项校验：`node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`、`node --test scripts/check-layout.test.mjs`、`node scripts/check-layout.mjs`。
- `scripts/check-layout.test.mjs` 的副本级用例把技能目录、参考文件路径、版本号与技能计数写死在断言里（如 `skills/net-auth/SKILL.md`、`### md-to-word (v0.1.2)`、`共 24 个`）——凡任务里改名、移动或删除参考文件、改版本与计数，同一任务内同步改对应用例，不留到最后。
- 技能 `description` 统一用折叠块写法 `description: >`（现有 22 个技能如此；`tool-md-to-word`、`tool-upgrade` 保留单行写法），断言与测试对两种写法都认。
- 钩子/清单加载失败一律 fail-open（放行），与现行约定一致。

## Review Focus

- **钩子从临时/链接目录运行**：临时目录里只拷了 `skill-gate.mjs`、没带 `../routing.json` 时，必须按「无必需技能」放行（exit 0）；带上 `routing.json` 后按原规则阻断（exit 2）。测试在任务 1。
- **路径归一与条件分支**（Windows 反斜杠、大小写、`minigram/` 段、`src/pages/`、`write` 仅 Write 生效、Web/小程序样式分端）：改写后的规则求值必须与旧函数逐条等价。表驱动测试在任务 1（任务 2 同步改名）。
- **移动参考文件后的相对链接**：每个任务移动文件时同步更新所有指向它的 `.md` 相对链接；`check-layout.mjs` 的链接断言逐任务兜底。
- **旧名断言的误报**：`tool-md-to-word` 里含子串 `md-to-word`，旧名规则必须用边界匹配不误报；把旧名写回普通技能文档必须报 FAIL。测试在任务 12。
- **新人手册构建链**：`chapters/`、`tools/contract.json`、`tools/test_build.py`、生成的 `新手上路操作手册.md` 必须同一次改完；漏改任一处，手册自带 unittest 或构建自检必红。任务 11 同时跑 `build.py` 与 `unittest`。
- **一次性改名替换碰到二进制文件**：`skills/` 下有 3 个 `.docx`、3 个 `.pyc`、1 个 `.hdr`，替换脚本必须只处理白名单扩展名的文本文件；替换后 `git diff --stat` 里不得出现它们（任务 2 Step 3）。
- **断言测试写死了旧布局**：`scripts/check-layout.test.mjs` 有十余个副本级用例按旧目录名、旧版本号、旧计数与参考文件旧位置断言；任务 2 改名后不处理会成片失败，任务 4–6 移动参考文件后还会再断。任务 2 Step 3/4 一并替换并改字面量，任务 4–6 各自同步，每个任务都跑这份测试。

---

### Task 1: 分支与路由清单（旧名）——合规门改读 `routing.json`（行为不变）

**Files:**
- Create: `plugins/thirdnet-fullstack/routing.json`
- Modify: `plugins/thirdnet-fullstack/hooks/skill-gate.mjs`
- Test: `plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`

**Interfaces:**
- Produces `loadRouting(file?: string): object | null`（默认识读 `path.join(pluginRoot, 'routing.json')`，读不到/非法 JSON 返回 `null`）。
- 保留导出：`requiredBackendSkills(p): string[]`、`requiredFrontendSkills(p, isWrite): (string | { anyOf: string[], hint: string })[]`、`EXTERNAL_SKILLS: Set<string>`（由 `routing.external` 派生）。

- [ ] **Step 0: 建工作分支并提交设计与计划文档**

```bash
git switch -c feat/skill-system-refactor
git add docs/superpowers/specs/2026-12-19-skill-system-refactor-design.md docs/superpowers/plans/2026-12-19-skill-system-refactor.md
git commit -m "文档: 添加技能体系重构设计与实施计划"
```

- [ ] **Step 1: 写失败测试（先写后跑）**

在 `hooks/skill-gate.test.mjs` 的 import 列表加入 `loadRouting`，新增三个测试：

```js
test('routing.json：可读取、外部技能名单由清单派生', () => {
  const r = loadRouting()
  assert.ok(r && r.version === 1)
  assert.equal(r.gate.backend.length, 7)
  assert.equal(r.gate.frontend.length, 8)
  assert.deepEqual([...EXTERNAL_SKILLS].sort(), [
    'create-adaptable-composable', 'frontend-design', 'vue-best-practices',
    'vue-jsx-best-practices', 'vue-pinia-best-practices', 'vue-router-best-practices',
  ])
})

test('routing.json：清单缺失时合规门 fail-open（无必需技能）', (t) => {
  const dir = slash(tempDir(t, 'gate-no-routing-'))
  const realHooks = path.join(dir, 'real', 'hooks')
  fs.mkdirSync(realHooks, { recursive: true })
  fs.copyFileSync(HOOK, path.join(realHooks, 'skill-gate.mjs'))
  const transcript = path.join(dir, 'transcript.jsonl')
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: '写个页面' } }) + '\n')
  const r = spawnSync(process.execPath, [path.join(realHooks, 'skill-gate.mjs'), '--pre'], {
    input: JSON.stringify({ tool_name: 'Edit', cwd: dir, tool_input: { file_path: 'x/frontend/web/src/stores/a.ts' }, transcript_path: transcript }),
    encoding: 'utf8',
  })
  assert.equal(r.status, 0, r.stdout + r.stderr)
})

test('routing 规则：路径、write 与工程条件与现行一致', () => {
  const hasSkill = (list, name) => list.some(r => typeof r === 'string' ? r === name : r.anyOf.includes(name))
  assert.ok(requiredBackendSkills('Admin/X.APIService/Program.cs').includes('net-microservice-generator'))
  assert.ok(requiredBackendSkills('Admin/X.APIService/Controllers/Manager/NoticeManagerController.cs').includes('net-api-developer'))
  assert.ok(requiredBackendSkills('Admin/X.Database/Models/NoticeModel.cs').includes('net-efcore-developer'))
  assert.ok(requiredBackendSkills('Tools/X.Cache/Domain/NoticeCache.cs').includes('net-cache-use'))
  assert.ok(requiredFrontendSkills('frontend/web/src/views/notice/index.vue', true).some(r => typeof r === 'object' && r.anyOf.includes('admin-template-setup')))
  assert.equal(requiredFrontendSkills('frontend/web/src/views/notice/index.vue', false).some(r => typeof r === 'object'), false)
  assert.ok(requiredFrontendSkills('frontend/minigram/src/pages/order/index.vue', true).some(r => typeof r === 'object' && r.anyOf.includes('uniapp-template-setup')))
  assert.ok(requiredFrontendSkills('frontend/web/src/styles/a.scss', false).includes('design-apple'))
  assert.ok(requiredFrontendSkills('frontend/minigram/src/styles/a.scss', false).includes('uniapp-template-setup'))
  assert.ok(hasSkill(requiredFrontendSkills('frontend/web/src/api/modules/manager/notice.ts', false), 'api-typescript-spec'))
  // 只带 project 条件的规则对 Write 同样生效（不能因为没有 write 条件就按 isWrite 过滤掉）
  assert.ok(requiredFrontendSkills('frontend/minigram/src/styles/a.scss', true).includes('uniapp-template-setup'))
  assert.deepEqual(requiredFrontendSkills('frontend/web/src/styles/a.scss', true), ['design-apple'])
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`
Expected: FAIL——`loadRouting` 未导出 / 找不到 `routing.json`。

- [ ] **Step 3: 新建 `plugins/thirdnet-fullstack/routing.json`（第一版，旧技能名）**

```json
{
  "version": 1,
  "external": [
    "vue-best-practices", "vue-pinia-best-practices", "vue-router-best-practices",
    "vue-jsx-best-practices", "create-adaptable-composable", "frontend-design"
  ],
  "gate": {
    "backend": [
      { "skill": "net-microservice-generator", "regex": ["program\\.cs$"], "hint": "创建微服务项目必须" },
      { "skill": "net-api-developer", "any": ["controller", "services/", "dtos/", "filters/", "hosting/"], "regex": ["startup\\.cs$"], "hint": "API/Controller/Service/DTO/DI 注册开发必须" },
      { "skill": "net-efcore-developer", "any": ["models/", "configurations/", "dbcontext", "migrations", "sqlgroup", "groupquery", "wherequerytype", "bulkcopy", "migratehelper", "seeddata", "deptnameuniquenessguard", "configsync"], "hint": "数据库实体/迁移/批量操作必须" },
      { "skill": "net-auth", "any": ["auth/", "crypto", "signer", "passwordhasher", "jwt", "permissionauthorize", "rolemenu", "appauthgate", "appuseractive", "usertypeguard", "menusync"], "hint": "认证授权必须" },
      { "skill": "net-cache-use", "any": ["cache/"], "regex": ["cache\\.cs$"], "hint": "缓存功能必须" },
      { "skill": "net-background-job", "regex": ["(jobs?|tasks?|workers?)/", "(job|task|worker)\\.cs$"], "hint": "后台任务必须" },
      { "skill": "net-enum-dict", "any": ["enums/", "systemdict", "systemenumdict", "enummeta"], "hint": "枚举字典必须" }
    ],
    "frontend": [
      { "skill": "vue-best-practices", "regex": ["\\.(vue|ts|tsx)$"], "hint": "所有 Vue/TS 开发必须" },
      { "skill": "api-typescript-spec", "any": ["api/", "mock/"], "hint": "API/Mock 模块必须" },
      { "skill": "vue-pinia-best-practices", "any": ["stores/"], "hint": "Store 开发必须" },
      { "skill": "vue-router-best-practices", "any": ["router/"], "hint": "路由开发必须" },
      { "if": { "write": true, "project": "minigram" }, "regex": ["(^|/)(views|pages|components)/"], "ext": ["vue"], "anyOf": ["uniapp-template-setup", "admin-template-setup", "frontend-design", "design-apple"], "hint": "新建小程序页面必须先加载：uniapp-template-setup（小程序页面开发指南，首选）/ frontend-design（设计方向参考）/ admin-template-setup、design-apple（Admin 模板规则，对小程序仅作参考）" },
      { "if": { "write": true, "project": "web" }, "regex": ["(^|/)(views|pages|components)/"], "ext": ["vue"], "anyOf": ["admin-template-setup", "frontend-design", "design-apple"], "hint": "新建页面/组件必须先加载其一：admin-template-setup（Admin CRUD 页，首选）/ frontend-design（设计方向参考）/ design-apple（Apple 风格视觉规范）" },
      { "if": { "project": "minigram" }, "skill": "uniapp-template-setup", "any": ["styles/"], "regex": ["\\.(scss|css)$"], "hint": "小程序模板的页面、样式与契约模块开发必须（--tn-* token、pages.json 注册、埋点）" },
      { "if": { "project": "web" }, "skill": "design-apple", "any": ["styles/"], "regex": ["\\.(scss|css)$"], "hint": "编写样式（.scss/.css/styles/）时必须（Apple 风格视觉规范）" }
    ]
  }
}
```

- [ ] **Step 4: 改 `hooks/skill-gate.mjs` 读清单**

在文件头部的常量区（`EXTERNAL_SKILLS` 附近）实现：

```js
const ROUTING_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'routing.json');
function loadRouting(file = ROUTING_FILE) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
const ROUTING = loadRouting();
const EXTERNAL_SKILLS = new Set(Array.isArray(ROUTING && ROUTING.external) ? ROUTING.external : []);
```

- `requiredBackendSkills` / `requiredFrontendSkills` 改为遍历 `ROUTING?.gate?.backend || []` / `ROUTING?.gate?.frontend || []`，对每条规则求值：
  - 规则没有 `if`、或 `if` 里写了的条件全部成立才启用；**只看写了的条件**——写了 `write` 才要求 `isWrite === rule.if.write`（没写 `write` 的规则对 Write 与 Edit 都生效，例如两条只带 `project` 的样式规则）；写了 `project` 才要求工程类型一致：路径小写归一后满足 `/(^|\/)minigram\//.test(s) || /(^|\/)src\/pages\//.test(s)` 为 `'minigram'`，否则 `'web'`（沿用现有 `isMinigramProject` 判定）。
  - 路径匹配：`any` 任一子串命中 **或** `regex` 任一条命中（两者都有时是 OR，与旧代码一致）；若规则写了 `ext`（如 `["vue"]`），还须路径以 `.vue` 结尾（AND）。
  - `anyOf` 规则返回 `{ anyOf, hint: rule.hint }`；`skill` 规则返回 `rule.skill`。`hint` 缺失为空串。多条规则结果按清单顺序去重。
  - 字符串结果的 hint 取法：从 `ROUTING.gate` 建一张 `skill → hint` 的映射（同一技能多条规则时取第一条非空 hint）；`--pre` 里 `hints` 的计算由 `(isCs ? BACKEND_HINT : FRONTEND_HINT)[s]` 改为 `typeof s === 'string' ? hintFor(s) : s.hint`（不改这一步，阻断原因里的提示文案会整段消失）。
  - `ROUTING` 为 `null` 或某端规则缺失时返回 `[]`（fail-open）。
- 删除旧硬编码 `BACKEND_HINT` / `FRONTEND_HINT` 与旧分支判断；注释保留「路径 → 必需技能」说明。
- 在导出对象增加 `loadRouting`。
- `scripts/check-layout.mjs`：开头读取 `plugins/thirdnet-fullstack/routing.json`，读不到或不是合法 JSON 时打印 `FAIL routing: <原因>` 并计入 `fail`。否则 `EXTERNAL_SKILLS` 会是空集合，「外部技能名单」断言静默通过。

- [ ] **Step 5: 更新旧测试以适配新落点**

- 「入口守卫」用例（`fs.copyFileSync(HOOK, ...)` 的那条）在拷贝脚本后同时拷贝 `routing.json`：

```js
fs.copyFileSync(HOOK, path.join(realHooks, 'skill-gate.mjs'))
fs.copyFileSync(path.join(path.dirname(HOOK), '..', 'routing.json'), path.join(dir, 'real', 'routing.json'))
```

- 现有 `requiredBackendSkills` / `requiredFrontendSkills` 测试的路径与期望保持不变（旧名仍有效）——清单里的规则顺序与旧代码一致，`assert.deepEqual` 的返回值断言原样通过。
- `scripts/check-layout.test.mjs` 新增一条副本级用例：

```js
test('routing.json 缺失 → FAIL 且退出码 1', (t) => {
  const dir = copyRepo(t)
  fs.rmSync(path.join(dir, 'plugins/thirdnet-fullstack/routing.json'))
  const r = run(dir)
  assert.equal(r.status, 1)
  assert.ok((r.stdout + r.stderr).includes('FAIL routing'))
})
```

- [ ] **Step 6: 运行全部相关测试与发版断言**

Run:
```bash
node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs
node --test scripts/check-layout.test.mjs
node scripts/check-layout.mjs
```
Expected: 全部 PASS；check-layout 末行「插件布局检查全部通过」。

- [ ] **Step 7: 提交**

```bash
git add plugins/thirdnet-fullstack/routing.json plugins/thirdnet-fullstack/hooks/skill-gate.mjs plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs scripts/check-layout.mjs scripts/check-layout.test.mjs
git commit -m "重构(合规门): 合规门改读 routing.json（行为不变，暂为旧技能名）"
```

---

### Task 2: 原子改名——26 个技能目录、版本、计数、钩子、子代理、路由清单切到新名

**Files:**
- 移动/重命名：`plugins/thirdnet-fullstack/skills/*` 23 个旧目录（含 `net-microservice-generator` → `flow-scaffold`）
- 新建：`plugins/thirdnet-fullstack/skills/flow-plan/SKILL.md`、`skills/framework-guide/SKILL.md`（骨架）
- Modify：`plugins/thirdnet-fullstack/routing.json`、`hooks/hooks.json`、`hooks/skill-gate.mjs`、`hooks/skill-gate.test.mjs`、`agents/backend-developer.md`、`agents/frontend-developer.md`、`.claude-plugin/plugin.json`、`.claude-plugin/CHANGELOG.md`、`.claude-plugin/marketplace.json`、`plugins/thirdnet-fullstack/README.md`、`README.md`、`CLAUDE.md`、`全栈开发手册.md`、`scripts/check-layout.test.mjs`、`scripts/check-layout-rules.mjs`
- Test：`hooks/skill-gate.test.mjs`、`scripts/check-layout.test.mjs`

**Interfaces:**
- 全仓以本任务的新旧对照为唯一改名依据；后续任务只做内容迁移，不再改目录名与技能名。

- [ ] **Step 1: 建新技能骨架（frontmatter 合法、描述合规、name = 目录名）**

`skills/flow-plan/SKILL.md`（含固定标题占位，内容任务 6 写）：

```markdown
---
name: flow-plan
description: >
  环节 2·规划。ThirdNet 项目的需求分析、规格与任务分解（需求澄清 → spec → plan.md 任务清单）。
  新模块、新功能、跨端改造与需求变更都从这里进入规划；轻量小改先看大脑任务路由判断能否跳过。
  执行、测试、审查、交付见后续阶段技能，规则分册见 be-* / fe-*。
license: MIT
metadata:
  version: "1.0.0"
  author: thirdnet
---

# 规划（需求分析 + 任务分解）

## 何时进入
## 前置条件
## 步骤
## 产出文档
## 完成判据
## 用到的技能
## 下一步
```

`skills/framework-guide/SKILL.md` 骨架：

```markdown
---
name: framework-guide
description: >
  ThirdNet 框架与模板说明手册。查「框架 / 模板提供了什么、怎么用、生成后落在哪」时加载；
  需要编码规则时去 be-* / fe-* 模块技能，本手册只讲事实、不写「必须怎么用」。
  以框架仓代码为准，框架行为变化先改本手册再改依赖它的规则技能。
license: MIT
metadata:
  version: "1.0.0"
  author: thirdnet
---

# ThirdNet 框架与模板说明

（正文任务 4 写，≤ 120 行）
```

- [ ] **Step 2: 按对照表 `git mv` 23 个旧目录（含 `net-microservice-generator` → `flow-scaffold`；`flow-plan`、`framework-guide` 是新建，不在此列）**

| 旧目录 | 新目录 | 新版本 | 旧版本 |
|---|---|---|---|
| `backend-workflow` | `flow-backend` | 1.9.0 | 1.8.5 |
| `frontend-workflow` | `flow-frontend` | 2.12.0 | 2.11.5 |
| `e2e-testing` | `flow-test` | 1.6.0 | 1.5.0 |
| `fullstack-review` | `flow-review` | 1.9.0 | 1.8.5 |
| `thirdnet-doc-generator` | `flow-deliver` | 1.8.0 | 1.7.6 |
| `net-api-developer` | `be-api` | 1.7.0 | 1.6.4 |
| `net-efcore-developer` | `be-data` | 1.4.0 | 1.3.3 |
| `net-auth` | `be-auth` | 1.3.0 | 1.2.3 |
| `net-cache-use` | `be-cache` | 1.3.0 | 1.2.2 |
| `net-background-job` | `be-job` | 1.2.0 | 1.1.1 |
| `net-enum-dict` | `be-dict` | 1.3.0 | 1.2.2 |
| `api-typescript-spec` | `fe-api` | 2.8.0 | 2.7.6 |
| `admin-template-setup` | `fe-admin` | 1.7.0 | 1.6.5 |
| `uniapp-template-setup` | `fe-miniapp` | 1.3.0 | 1.2.3 |
| `vue-enum-dict` | `fe-dict` | 1.2.0 | 1.1.5 |
| `design-apple` | `fe-style` | 1.2.0 | 1.1.4 |
| `thirdnet-template-upgrade` | `tool-upgrade` | 0.13.4 | 0.13.3 |
| `proto-workflow` | `tool-prototype` | 1.3.5 | 1.3.4 |
| `thirdnet-mcp-setup` | `tool-mcp` | 0.1.3 | 0.1.2 |
| `token-usage-analysis` | `tool-token-usage` | 1.4.3 | 1.4.2 |
| `md-to-word` | `tool-md-to-word` | 0.1.3 | 0.1.2 |
| `thirdnet-digital-twin` | `tool-digital-twin` | 2.33.5 | 2.33.4 |
| `net-microservice-generator` | `flow-scaffold`（1.0.0，暂存原内容，任务 6 拆） | 1.0.0 | 1.3.2 |
| （无） | `flow-plan`（新建骨架） | 1.0.0 | — |
| （无） | `framework-guide`（新建骨架） | 1.0.0 | — |
| `thirdnet-fullstack`（不变） | `thirdnet-fullstack` | 4.0.0 | 3.8.0 |

执行 `git mv` 后，逐个把每个 `SKILL.md` 的 frontmatter `name:` 改为新目录名、`metadata.version` 改为上表新版本。`flow-scaffold` 的 `name` 改为 `flow-scaffold`、版本改为 1.0.0；原 `net-microservice-generator` 的内容在任务 4/6 拆分，本任务可暂时保留正文（删除其旧名引用）。

- [ ] **Step 3: 在插件内做一次性名字替换（单个交替正则，避免二次替换）**

用临时 Node 脚本（放系统临时目录，不入库）对 `plugins/thirdnet-fullstack/skills/**`、`plugins/thirdnet-fullstack/agents/*.md`、`plugins/thirdnet-fullstack/hooks/hooks.json`、`plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`、`scripts/check-layout.test.mjs`、`scripts/check-layout-rules.mjs` 做一次文本替换。后两个也要在内：断言测试把旧目录名写死在路径与预期文案里（`skills/net-auth/SKILL.md`、`../backend-workflow/references/…`），规则文件的注释也提到旧名——不跟着改，这份测试在改名后会立刻成片失败。**只处理文本文件**：扩展名在 `md json mjs py ts vue tpl template txt yml` 之内，或文件名以 `.gitignore` 结尾（技能目录下有 `assets/testing.gitignore`，首行注释带旧名）——技能目录下现有 3 个 `.pyc`、3 个 `.docx`、1 个 `.hdr` 是二进制，碰到会损坏。同时跳过名为 `CHANGELOG.md` 的文件与 `evals/` 下的 `.md` 历史报告；`evals/*.json` 里的技能名照常替换：

```js
const map = {
  'backend-workflow': 'flow-backend', 'frontend-workflow': 'flow-frontend',
  'e2e-testing': 'flow-test', 'fullstack-review': 'flow-review', 'thirdnet-doc-generator': 'flow-deliver',
  'net-api-developer': 'be-api', 'net-efcore-developer': 'be-data', 'net-auth': 'be-auth',
  'net-cache-use': 'be-cache', 'net-background-job': 'be-job', 'net-enum-dict': 'be-dict',
  'net-microservice-generator': 'flow-scaffold',
  'api-typescript-spec': 'fe-api', 'admin-template-setup': 'fe-admin', 'uniapp-template-setup': 'fe-miniapp',
  'vue-enum-dict': 'fe-dict', 'design-apple': 'fe-style',
  'thirdnet-template-upgrade': 'tool-upgrade', 'proto-workflow': 'tool-prototype',
  'thirdnet-mcp-setup': 'tool-mcp', 'token-usage-analysis': 'tool-token-usage',
  'md-to-word': 'tool-md-to-word', 'thirdnet-digital-twin': 'tool-digital-twin',
};
const re = new RegExp('(?<![A-Za-z0-9_-])(' + Object.keys(map).sort((a, b) => b.length - a.length).join('|') + ')(?![A-Za-z0-9_-])', 'g');
const next = text => text.replace(re, m => map[m]);
```

注意 `thirdnet-fullstack` 不在 map 中。替换完成后在替换范围内核对旧名是否清干净（`-I` 跳过二进制：技能目录下有未入库的 `.pyc`，里面带着旧名的字节；`md-to-word` 一行用词边界匹配并人工确认没有 `tool-md-to-word` 误命中）：

```bash
grep -rnIE "(^|[^A-Za-z0-9_-])(net-api-developer|net-efcore-developer|net-auth|net-cache-use|net-background-job|net-enum-dict|net-microservice-generator|backend-workflow|frontend-workflow|fullstack-review|e2e-testing|admin-template-setup|uniapp-template-setup|api-typescript-spec|vue-enum-dict|design-apple|thirdnet-doc-generator|proto-workflow|thirdnet-template-upgrade|token-usage-analysis|thirdnet-mcp-setup|md-to-word|thirdnet-digital-twin)([^A-Za-z0-9_-]|$)" plugins/thirdnet-fullstack/skills plugins/thirdnet-fullstack/agents plugins/thirdnet-fullstack/hooks/hooks.json plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs scripts/check-layout-rules.mjs scripts/check-layout.test.mjs --include='*.md' --include='*.json' --include='*.mjs' --include='*.py' --include='*.ts' --include='*.vue' --include='*.tpl' --include='*.template' --include='*.txt' --include='*.yml' --include='*.gitignore' | grep -v CHANGELOG | grep -v "tool-md-to-word"
```
应无输出。扫描范围故意不含插件 `README.md`、根 `README.md` / `CLAUDE.md` / `全栈开发手册.md` 与新人手册——这几份的旧名到任务 11 重写时才清；也不含 `hooks/skill-gate.mjs`，它在下一步手工改。再确认没有二进制文件被改写：

```bash
git diff --stat | grep -E "\.(docx|pyc|hdr)" || echo "无二进制文件被改动"
```
Expected: 「无二进制文件被改动」。

- [ ] **Step 4: 手工修正替换后语义不对的交叉引用与文案**

- `hooks/skill-gate.mjs`（不在 Step 3 的替换范围内，手工改）：`--post` 文案里的「backend-workflow 技能中的 project-spec-template 与 changelog-template」改为「flow-plan 技能中的 backend-spec-template 与 changelog-template」（文件在任务 6 才实际改名，此处先写目标名）。再全文搜一遍旧名（任务 1 重写后注释里可能还留着 `net-api-developer`、`net-auth`、`net-efcore-developer`、`uniapp-template-setup`、`api-typescript-spec` 等）改成新名或删掉过时的注释——任务 11 的全仓扫描会扫 `hooks/` 目录。
- `hooks/hooks.json`：确认 Stop 提示词里 `fullstack-review` → `flow-review`、`e2e-testing` → `flow-test`；把 `flow-backend 技能中的 project-spec-template / changelog-template` 改为 `flow-plan 技能中的 backend-spec-template / changelog-template`；`description` 中的旧名同步（已由 Step 3 替换）。Stop 提示词里「Admin 解决方案根（.slnx 所在目录，…）下有 e2e/」这一句原文保留——`scripts/check-layout.test.mjs` 的副本级用例按它做替换变异。
- `scripts/check-layout.test.mjs`：技能名与路径已由 Step 3 替换，另有三处字面量要手改。① 用例「自有技能计数有一处漏改…」：`技能清单（24 个自有` → `（25 个` 这对字面量改成 `26` → `27`，预期文案 `共 24 个` 改 `共 26 个`；删目录那段的预期 `等 23 个自有技能」.*共 23 个` 改 `25`。② 用例「根 README 的技能版本行写错…」：`### tool-md-to-word (v0.1.2)` 改 `(v0.1.3)`，预期文案 `版本 0\.1\.2` 改 `0\.1\.3`。③ 用例「旧测试技能名…」断言的是规则 `why` 文案，随下一条改动自然成立。
- `scripts/check-layout-rules.mjs`：旧测试技能名那条规则的 `why` 改为「测试技能 3.6.0 合并为 e2e-testing、4.0.0 改名为 flow-test：不要再写旧技能名 test-automation / e2e-test-generator / e2e-testing（更新日志的历史行除外）」；其余注释里的旧名已由 Step 3 替换，通读一遍。
- `agents/backend-developer.md` / `frontend-developer.md`：Step 3 已替换技能名；检查相对路径与"阶段"描述仍可读（定位改写留给任务 10）。

- [ ] **Step 5: 把 `routing.json` 升级为完整新名清单（后续所有任务按此文件）**

```json
{
  "version": 1,
  "external": [
    "vue-best-practices", "vue-pinia-best-practices", "vue-router-best-practices",
    "vue-jsx-best-practices", "create-adaptable-composable", "frontend-design"
  ],
  "layers": {
    "brain": ["thirdnet-fullstack"],
    "flow": ["flow-scaffold", "flow-plan", "flow-frontend", "flow-backend", "flow-test", "flow-review", "flow-deliver"],
    "module": ["be-api", "be-data", "be-auth", "be-cache", "be-job", "be-dict", "fe-api", "fe-admin", "fe-miniapp", "fe-dict", "fe-style"],
    "guide": ["framework-guide"],
    "tool": ["tool-upgrade", "tool-prototype", "tool-mcp", "tool-token-usage", "tool-md-to-word", "tool-digital-twin"]
  },
  "stages": [
    { "order": 1, "skill": "flow-scaffold", "name": "建项", "produces": ["项目骨架", "README.md", ".mcp.json"], "next": [2] },
    { "order": 2, "skill": "flow-plan", "name": "规划", "produces": ["plan.md", "spec.md", "specs/{页面}.md", "changelog.md"], "next": [3, 4] },
    { "order": 3, "skill": "flow-frontend", "name": "前端开发", "produces": ["契约文件", "页面", "changelog 条目", "页面 spec"], "next": [4] },
    { "order": 4, "skill": "flow-backend", "name": "后端开发", "produces": ["后端八件套", "changelog.md", "spec.md"], "next": [5] },
    { "order": 5, "skill": "flow-test", "name": "测试", "produces": ["用例", "测试报告", "coverage.md"], "next": [6] },
    { "order": 6, "skill": "flow-review", "name": "审查验证", "produces": ["review-report.md"], "next": [7] },
    { "order": 7, "skill": "flow-deliver", "name": "文档与交付", "produces": ["交付套件文档", "交付说明"], "next": [] }
  ],
  "tasks": [
    { "id": "new-project", "task": "新建项目（全栈 / 仅后端 / 仅管理后台 / 仅小程序）", "skills": ["flow-scaffold", "tool-mcp"] },
    { "id": "new-service", "task": "给已有解决方案加 Service 微服务", "skills": ["flow-scaffold"] },
    { "id": "new-module", "task": "新增完整模块 / 跨端改造 / 需求变更", "skills": ["flow-plan", "flow-frontend", "flow-backend", "flow-test", "flow-review", "flow-deliver"] },
    { "id": "small-change", "task": "既有模块小改（轻量路径）", "skills": ["flow-frontend", "flow-backend", "flow-test", "flow-review"] },
    { "id": "frontend-only", "task": "仅前端（页面 / 组件 / 路由 / 类型）", "skills": ["flow-frontend"] },
    { "id": "backend-only", "task": "仅后端（实体 / 接口 / 权限 / 缓存 / 任务）", "skills": ["flow-backend"] },
    { "id": "miniapp", "task": "新建小程序门户 / 在小程序里加业务模块", "skills": ["flow-scaffold", "flow-frontend"] },
    { "id": "test-only", "task": "跑 E2E / 回归 / 起测试环境 / 补用例 / 出测试报告", "skills": ["flow-test"] },
    { "id": "review-only", "task": "审查 / 上线前检查 / 排查前后端数据、格式、权限不一致", "skills": ["flow-review"] },
    { "id": "deliver-docs", "task": "生成 / 导出交付文档", "skills": ["flow-deliver", "tool-md-to-word"] },
    { "id": "framework-lookup", "task": "查框架与模板提供了什么、模板结构", "skills": ["framework-guide"] },
    { "id": "tools", "task": "模板升级 / 原型分支同步 / MCP 装配 / Token 分析 / 数字孪生 / md 转 Word", "skills": ["tool-upgrade", "tool-prototype", "tool-mcp", "tool-token-usage", "tool-digital-twin", "tool-md-to-word"] }
  ],
  "modules": [
    { "skill": "be-api", "loads": "写或改后端 Controller / Service / DTO / 端点与 DI 注册" },
    { "skill": "be-data", "loads": "写或改实体、DbContext、迁移、查询、批量与启动期数据对账" },
    { "skill": "be-auth", "loads": "写或改认证、登录、Token、权限标注、角色菜单与加密" },
    { "skill": "be-cache", "loads": "写或改缓存域、缓存键与分布式锁" },
    { "skill": "be-job", "loads": "写或改后台任务与非关键写入批量落库" },
    { "skill": "be-dict", "loads": "新增或修改枚举字典 / 自定义字典" },
    { "skill": "fe-api", "loads": "写或改前端契约层（类型 / IXxxApi / Real / Mock / 工厂）" },
    { "skill": "fe-admin", "loads": "写或改管理后台（frontend/web）页面、组件与模板规则" },
    { "skill": "fe-miniapp", "loads": "写或改小程序（frontend/minigram）页面、组件与样式" },
    { "skill": "fe-dict", "loads": "涉及下拉选项、*_label、字典业务判断" },
    { "skill": "fe-style", "loads": "编写 Web 端样式或用 Apple 风格视觉规范" }
  ],
  "gate": {
    "backend": [
      { "skill": "flow-scaffold", "regex": ["program\\.cs$"], "hint": "创建微服务项目必须" },
      { "skill": "be-api", "any": ["controller", "services/", "dtos/", "filters/", "hosting/"], "regex": ["startup\\.cs$"], "hint": "API/Controller/Service/DTO/DI 注册开发必须" },
      { "skill": "be-data", "any": ["models/", "configurations/", "dbcontext", "migrations", "sqlgroup", "groupquery", "wherequerytype", "bulkcopy", "migratehelper", "seeddata", "deptnameuniquenessguard", "configsync"], "hint": "数据库实体/迁移/批量操作必须" },
      { "skill": "be-auth", "any": ["auth/", "crypto", "signer", "passwordhasher", "jwt", "permissionauthorize", "rolemenu", "appauthgate", "appuseractive", "usertypeguard", "menusync"], "hint": "认证授权必须" },
      { "skill": "be-cache", "any": ["cache/"], "regex": ["cache\\.cs$"], "hint": "缓存功能必须" },
      { "skill": "be-job", "regex": ["(jobs?|tasks?|workers?)/", "(job|task|worker)\\.cs$"], "hint": "后台任务必须" },
      { "skill": "be-dict", "any": ["enums/", "systemdict", "systemenumdict", "enummeta"], "hint": "枚举字典必须" }
    ],
    "frontend": [
      { "skill": "vue-best-practices", "regex": ["\\.(vue|ts|tsx)$"], "hint": "所有 Vue/TS 开发必须" },
      { "skill": "fe-api", "any": ["api/", "mock/"], "hint": "API/Mock 模块必须" },
      { "skill": "vue-pinia-best-practices", "any": ["stores/"], "hint": "Store 开发必须" },
      { "skill": "vue-router-best-practices", "any": ["router/"], "hint": "路由开发必须" },
      { "if": { "write": true, "project": "minigram" }, "regex": ["(^|/)(views|pages|components)/"], "ext": ["vue"], "anyOf": ["fe-miniapp", "fe-admin", "frontend-design", "fe-style"], "hint": "新建小程序页面必须先加载：fe-miniapp（小程序页面开发指南，首选）/ frontend-design（设计方向参考）/ fe-admin、fe-style（Admin 模板规则，对小程序仅作参考）" },
      { "if": { "write": true, "project": "web" }, "regex": ["(^|/)(views|pages|components)/"], "ext": ["vue"], "anyOf": ["fe-admin", "frontend-design", "fe-style"], "hint": "新建页面/组件必须先加载其一：fe-admin（Admin CRUD 页，首选）/ frontend-design（设计方向参考）/ fe-style（Apple 风格视觉规范）" },
      { "if": { "project": "minigram" }, "skill": "fe-miniapp", "any": ["styles/"], "regex": ["\\.(scss|css)$"], "hint": "小程序模板的页面、样式与契约模块开发必须（--tn-* token、pages.json 注册、埋点）" },
      { "if": { "project": "web" }, "skill": "fe-style", "any": ["styles/"], "regex": ["\\.(scss|css)$"], "hint": "编写样式（.scss/.css/styles/）时必须（Apple 风格视觉规范）" }
    ]
  }
}
```

- [ ] **Step 6: 同步版本、计数与 CHANGELOG**

- 五处插件版本改 `4.0.0`：`plugins/thirdnet-fullstack/.claude-plugin/plugin.json` 的 `version`；`skills/thirdnet-fullstack/SKILL.md` frontmatter `metadata.version`；`.claude-plugin/marketplace.json` 的 `thirdnet-fullstack` 条目 `version`；`plugins/thirdnet-fullstack/README.md` 版本行改为 `- **版本**：4.0.0（目录清单 \`thirdnet-plugins\` v0.110.0）`；仓库根 `CLAUDE.md` 中版本引用改为 `（v4.0.0）`。
- marketplace：顶层 `metadata.version` 改 `0.110.0`；仓库根 `README.md` 的目录树两行改为 `marketplace.json ... (v0.110.0)` 与 `thirdnet-fullstack/ ... （v4.0.0）`。
- 六处技能计数改 `26`（按 `scripts/check-layout-rules.mjs` 的 `SKILL_COUNT_PATTERNS` 精确片段）：
  - `plugin.json` description 含 `等 26 个自有技能`
  - marketplace `thirdnet-fullstack` 条目 description 含 `等 26 个自有技能`
  - 插件 `README.md` 含 `技能清单（26 个自有`
  - 根 `README.md` 含 `自有技能 26 个：`，分类明细行改为 `自有技能 26 个：1 入口 + 7 阶段 + 11 模块 + 1 手册 + 6 工具`
  - 根 `CLAUDE.md` 把「24 个自有技能」的三类片段改为 26（含 `技能体系（26 个自有技能`、`# 26 个自有技能（` 等）
  - 全栈开发手册：两处计数都要改——`插件内置 24 个自有技能`（第 1 章 1.1 节）与 `插件内置 **24 个自有技能**`（第 4 章开头）改成 26（`SKILL_COUNT_PATTERNS` 两处都查，只改加粗那处发版断言仍会 FAIL）
- 根 `README.md` 的旧技能版本行：`### md-to-word (v0.1.2)` → `### tool-md-to-word (v0.1.3)`；`### thirdnet-template-upgrade (v0.13.3)` → `### tool-upgrade (v0.13.4)`；`### thirdnet-fullstack (v3.8.0)` → `(v4.0.0)`；两处「已并入」正文里的技能名改为新名。
- `CHANGELOG.md` 顶部加 4.0.0 条目（`## 4.0.0 - 2026-12-19`），含：重构摘要；**24 个旧技能 → 26 个新技能对照表**（用本任务表格）；升级指引「更新插件 → 旧名调用换新名 → 自然语言触发不受影响」。条目内出现旧名允许（扫描跳过 CHANGELOG）。

- [ ] **Step 7: 跑测试**

Run:
```bash
node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs
node --test scripts/check-layout.test.mjs
node scripts/check-layout.mjs
```
Expected: 三项全 PASS。链接断言或断言测试报缺文件、路径不存在，说明 Step 3/4 的替换漏改，修到全绿。

- [ ] **Step 8: 提交**

```bash
git add -A plugins/thirdnet-fullstack .claude-plugin README.md CLAUDE.md 全栈开发手册.md scripts/check-layout-rules.mjs scripts/check-layout.test.mjs
git commit -m "重构(技能): 24 个技能原子改名为四层 26 个并统一版本 4.0.0"
```

---

### Task 3: 重写大脑 `thirdnet-fullstack`（流程总图 + 路由表 + 分解方法 + 加载纪律）

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/thirdnet-fullstack/SKILL.md`
- Create: `skills/thirdnet-fullstack/references/shared-rules.md`、`cross-side-contracts.md`、`dispatch-examples.md`
- （`skills/thirdnet-fullstack/evals/evals.json` 在任务 10 重写，本任务不动）

**Interfaces:**
- 大脑三张表的列必须固定，供任务 12 解析：
  - 环节表：`| 序号 | 环节 | 执行技能 | 产出文档 | 何时进入 | 做什么 |`
  - 任务路由表：`| id | 任务 | 技能 | 说明 |`
  - 模块表：`| 技能 | 什么时候加载 |`
- 技能名与文档项在单元格里用反引号包裹，多个用「、」分隔；环节表的「产出文档」每项是 `routing.json` 的 `stages[].produces` 原样字符串。**环节表的序号、环节名与任务路由表的 `id` 列写裸文本**（不包反引号——任务 12 的测试按 `| test-only |` 与 `| 5 | 测试 | \`flow-test\` |` 定位行）。

- [ ] **Step 1: 先从旧内容拆出三个参考文件**

- `references/shared-rules.md`：复制旧 `references/shared-workflow-rules.md` 的「行为准则」「澄清规则（通用部分）」与文档驱动通用规则/两侧文档位置表；删去「测试阶段委派」（归 `flow-test`，任务 7 已在其正文，若此时尚未做任务 7，先把该段保留在旧文件，本文件不抄）。再加一段「文档驱动通用规则」：plan/changelog/spec 三件套位置与 Stop 门口径（照旧文）。
- `references/cross-side-contracts.md`：从旧大脑正文搬入 `前后端类型映射规则`、`RBAC 前后端桥接`、`共享 API 约定`、`约定同步检查清单` 四节（含命名映射表、字段映射、枚举映射、权限字符串格式、同步清单引用）。
- `references/dispatch-examples.md`：从旧大脑正文搬入三段「Task 工具派发示例」，并把「Prose 委派（回退）」与「何时派发 vs 直接 prose 委派」表格移入此文件。

- [ ] **Step 2: 重写 `thirdnet-fullstack/SKILL.md`（≤ 250 行）**

保留 frontmatter（`name: thirdnet-fullstack`、`version: 4.0.0`），把 `description` 压成三句 ≤300 字符、不以「环节」开头（入口层）。正文只留：

1. `## 流程总图`：一屏 7 行表，列固定如 Interfaces。示例行（按 `routing.json` 的 `stages` 逐行抄全）：
   `| 1 | 建项 | \`flow-scaffold\` | \`项目骨架\`、\`README.md\`、\`.mcp.json\` | 新建项目，或给已有解决方案加微服务 | 用模板把项目骨架建起来 |`
   行内「产出文档」必须与 `stages[].produces` 完全一致（任务 12 断言比对）。
2. `## 任务路由`：12 行表（`id` / 任务 / 技能 / 说明），`id` 与技能集合按 `routing.json` 的 `tasks` 抄；单侧任务里的新模块要先过 `flow-plan`、"轻量小改走 `small-change`"等条件写在「说明」列，不进技能列。
3. `## 任务分解`：五步——按模块切 → 每模块拆前端任务（契约 → 页面）、后端任务（实体 → 数据 → 接口 → 权限与菜单）、测试任务（可测清单 → 用例）→ 标依赖（契约先冻结；冻结后页面与后端互不依赖）→ 排顺序（多模块逐个走，后端共用 `Startup.cs` / `MenuSync.cs` / `changelog.md`，同一时间只有一个后端写者）→ 写进 `plan.md` 任务清单。补充轻量路径一句（设计 §5.4）。
4. `## 执行方式`：默认在主会话按任务清单顺序推进（`flow-plan → flow-frontend → flow-backend → flow-test → flow-review → flow-deliver`）；用户要求并行或问怎么提速时，才按「契约冻结 → 并行派发 → 汇合」派子代理，加载 `references/dispatch-examples.md`。子代理派发要点留在正文：派发 prompt 必含模块名/实体名/字段枚举/权限前缀/文件路径约束、阶段（契约/页面）；派给 `backend-developer` 时附前端 `I{Entity}Api` 与类型清单，写明「契约已冻结，不要改契约」。
5. `## 进度可见`：接到任务后用 TodoWrite 把适用环节列成清单，逐环更新。
6. `## 技能加载纪律`：三条（用 Skill 工具加载；禁止 Read 技能入口正文，references 可用 Read/Grep；外部技能调用名裸名或所属插件 `插件名:技能名`，不认 `thirdnet-fullstack:` 旧前缀）。

删去：旧「技能构成」清单（归插件 README / routing.json）、旧「全栈项目创建」步骤（归 `flow-scaffold`）、「全栈功能开发流程」步骤表（归 flow-* 阶段技能）、「子代理调度」大段示例（移 references）、「Admin 模板模块对照表」引用（归 `framework-guide`，只留一行指向）。旧 `references/admin-module-mapping.md` 在任务 4 移到 `framework-guide/references/admin-template.md`；本任务先保留文件，任务 4 搬走。

- [ ] **Step 3: 跑测试**

Run: `node scripts/check-layout.mjs`
Expected: PASS（链接仍有效；若大脑引用了尚未存在的 `shared-rules.md` 以外的文件会报错，按实际路径修）。

- [ ] **Step 4: 提交**

```bash
git add plugins/thirdnet-fullstack/skills/thirdnet-fullstack
git commit -m "重构(大脑): 重写 thirdnet-fullstack 为流程总图与路由单一出处"
```

---

### Task 4: 建设 `framework-guide` 并搬迁框架 / 模板资料

**Files:**
- Modify: `skills/framework-guide/SKILL.md`
- Create: `skills/framework-guide/references/backend-framework.md`、`admin-template.md`、`startup-pipeline.md`、`service-template.md`、`web-template.md`、`minigram-template.md`、`registries.md`
- Move:
  - `skills/flow-backend/references/internal-registry.md` → `skills/framework-guide/references/registries.md`
  - `skills/flow-backend/references/di-pipeline-and-startup.md` → `skills/framework-guide/references/startup-pipeline.md`
  - `skills/flow-backend/references/framework-and-template-catalog.md` 拆入 `backend-framework.md` 与 `admin-template.md`
  - `skills/thirdnet-fullstack/references/admin-module-mapping.md` 并入 `admin-template.md`
  - `skills/fe-admin/references/frontend-template-structure.md` → `web-template.md`
  - `skills/fe-miniapp/references/minigram-template-structure.md` → `minigram-template.md`
  - `skills/flow-scaffold`（旧 net-microservice-generator）正文的 Service 模板章节 + `references/framework-pipeline.md`、`appsettings-management.md` → 合并为 `service-template.md`
- Test：`node scripts/check-layout.mjs`、links

- [ ] **Step 1: 写 `framework-guide/SKILL.md`（正文 ≤ 120 行）**

按设计 §5.7：六个组成部分一览表（组成部分 / 包名 / 生成方式 / 详细说明在哪篇）——Admin 模板、Service 模板、框架类库、Web 管理前端脚手架、小程序脚手架、升级工具；怎么查（按场景指向 references 哪篇）；与规则技能分工（`be-*` / `fe-*` 管「必须怎么用」，本手册管「提供了什么、结构在哪」）；事实源声明（以框架仓代码为准；框架仓行为变了先改本手册，再改依赖它的规则技能）；链接框架仓《框架总览》（`ThirdNet.AI/docs/framework-overview.md`，仅文字提及，不建失效链接）。本任务只做搬迁与归拢，**不从框架仓源码补新内容**（设计 §5.7、§10 第 17 条）：框架仓几乎每天发版，另有两份在途设计（RBAC 鉴权 E2E 全量覆盖、API Key Scope 候选列表）会动鉴权与测试底座，照在途代码写事实，落地就是旧的。正文末尾写一行校准基线：「本手册搬迁自原各技能文档；最近一次对照框架源码的整体校准是插件 3.7.3（2026-12-15），其后只有测试底座相关的定点同步（3.7.6–3.8.0）；对照最新代码的补缺与校准另做一轮」。按设计 §5.7 的覆盖清单（包名/版本来源/生成命令/结构/内置模块/配置/启动流程/扩展点/相关规则技能）逐项过一遍，现有内容里缺的项不补，记成一张「待校准清单」，任务 13 写进 CHANGELOG 4.0.0 条目。

- [ ] **Step 2: 拷贝/合并 references**

- `backend-framework.md`：旧 catalog 第 1 层（ThirdNet.Vibe.Common / WebAPI）全部小节迁入。
- `admin-template.md`：旧 catalog 第 2 层（模板生成层、命名校准、生成结构）、第 3 层 + `admin-module-mapping.md` 全文合并为一篇（`## 模板生成层`、`## 命名约定与生成项目结构`、`## 内置模块对照`）。
- `startup-pipeline.md`：原文件直接 `git mv`，更新内部指向 `framework-guide` 的相对路径。
- `service-template.md`：旧 `net-microservice-generator` SKILL 的 `ServiceDbContext`、`Startup.cs 配置`、`框架管道与中间件`、`Redis 配置`、`配置文件管理`、`Program.cs` 章节内容 + 两个 references 合并；删除原 references 文件。
- `web-template.md`：`git mv` 原 `frontend-template-structure.md`；`minigram-template.md`：`git mv` 原 `minigram-template-structure.md`。
- `registries.md`：`git mv` 原 `internal-registry.md`。
- 删除旧 `framework-and-template-catalog.md` 与 `admin-module-mapping.md`。

- [ ] **Step 3: 全仓更新指向被移动文件的相对链接**

Run:
```bash
grep -rnE "internal-registry\.md|di-pipeline-and-startup\.md|framework-and-template-catalog\.md|admin-module-mapping\.md|frontend-template-structure\.md|minigram-template-structure\.md|framework-pipeline\.md|appsettings-management\.md" plugins/thirdnet-fullstack/skills plugins/thirdnet-fullstack/agents
```
把每个命中处的相对链接改成新路径（如 `../../framework-guide/references/registries.md` 等，按所在文件解析）；文件内提到旧路径的说明文字同步改。

同步 `scripts/check-layout.test.mjs`：用例「删掉一个被链接的参考文件」按现在的链接来源更新——`flow-scaffold/references/appsettings-management.md` 已并入 `framework-guide/references/service-template.md`，指向 `project-creation.md` 的链接少了一条；`lines.length` 与三处 `includes` 以副本实际报出的 FAIL 行为准。

- [ ] **Step 4: 检查并提交**

Run: `node --test scripts/check-layout.test.mjs`、`node scripts/check-layout.mjs`
Expected: PASS（26 个技能、链接全部存在）。

```bash
git add -A plugins/thirdnet-fullstack/skills
git commit -m "重构(手册): 新建 framework-guide，收拢框架与模板结构说明"
```

---

### Task 5: 重写 `flow-frontend` 与 `flow-backend`（流程 + 端通用约定）

**Files:**
- Modify: `skills/flow-frontend/SKILL.md`、`skills/flow-backend/SKILL.md`
- Create: `skills/flow-frontend/references/external-skills.md`
- Rename: `skills/flow-frontend/references/sfc-large-component-refactoring.md` → `sfc-limits.md`
- Delete: `skills/flow-frontend/references/tech-stack-and-templates.md`（内容并入 SKILL 技术栈）
- Test：`node scripts/check-layout.mjs`

- [ ] **Step 1: 重写 `flow-frontend/SKILL.md`**

Frontmatter：`name: flow-frontend`、`version: 2.12.0`、description 三句 ≤300 字符且以 `环节 3·前端开发。` 开头。必含七个固定二级标题（`## 何时进入` 写「规划完成，或单侧前端任务，或轻量路径」；`## 前置条件` 写前端工程已建、外部技能已装；`## 步骤` 写「契约五件套 → 页面 → Mock 下验证 → 记 changelog」；`## 产出文档` 列契约文件、页面、changelog 三件套条目、页面 spec 更新；`## 完成判据` 写类型检查通过、Mock 下可独立运行、带回可测清单；`## 用到的技能` 指向 `fe-*` 模块与 `flow-plan`/`flow-scaffold`/`flow-test`/`flow-review`；`## 下一步` 写 `flow-backend` 与 `flow-test`）。

保留为唯一出处（设计 §5.5）：
- 工程判定（`frontend/web` / `frontend/minigram`）与技术栈版本锚点（把旧 `tech-stack-and-templates.md` 的版本矩阵并入后删除该文件，并删掉旧「模板文件索引」段或改写为指向 `flow-plan` / `flow-scaffold` / `framework-guide` 的说明）。
- 外部技能依赖检查 + ThirdNet 覆盖约定：整段移到 `references/external-skills.md`，SKILL 只留一句「编码前确认 6 个外部技能已装，见 [external-skills](references/external-skills.md)」及缺装即停要点。
- 代码注释规范（保留原文）。
- 项目结构（`references/project-structure.md`，指向保留）。
- 演示模式与生产剥离（细节链接改为 `../fe-api/references/mock-stripping.md`，已在任务 2 替换）。
- 通用交互约定：接口调用与加载七条（`references/page-loading-examples.md`）、按钮防重复点击、并发错误去重、错误处理（保留原文）。
- SFC 行数上限：链接改 `[sfc-limits](references/sfc-limits.md)`（重命名后）。
- 完成校验（只留流程项）：文档（spec/changelog/specs 已更新）、编码前已加载技能、TypeScript 类型检查、模板内置模块未被改（指向 `fe-admin` / `fe-miniapp` 的保护清单）。

移除：需求澄清（归 `flow-plan`）、新建项目初始化（归 `flow-scaffold`）、测试阶段与审查委托长段（各改一行指向 `flow-test` / `flow-review`）、技能路由表（归 `routing.json`）、规范/代码审查清单里复述模块规则的条目（如枚举 enum、API 策略工厂细节、`useCrudTable` 细节，保留一行指向对应 `fe-*`）。**「移动端额外检查（仅 minigram / uniapp 项目）」小节本任务原样保留、不删**——任务 6 Step 4 把它迁进 `fe-miniapp` 的规则章节与审查清单后再从本技能删掉（两步之间先删会丢内容）。改写测试阶段与审查委托为一行指向时，**不要照抄原段落标题**「测试阶段委派（带测试底座时）」「交付前最后一步（全栈审查）」——任务 12 的单一出处断言只允许它们出现在 `flow-test` / `flow-review` 目录。

- [ ] **Step 2: 重写 `flow-backend/SKILL.md`**

Frontmatter：`name: flow-backend`、`version: 1.9.0`、description ≤300 且以 `环节 4·后端开发。` 开头。七个固定标题：何时进入（契约冻结后 / 单侧后端 / 轻量路径）；前置条件（后端工程已建、契约已冻结）；步骤（实体 → 数据 → 接口 → 权限 → DI → 菜单 → 编译与 Swagger 自查，列要点与 `be-*` 调用关系）；产出文档（后端八件套、`changelog.md`、`spec.md` 同步）；完成判据（编译零警告、带回可测清单）；用到的技能（`be-*`、`framework-guide`、`flow-plan`、`flow-frontend`、`flow-test`、`flow-review`）；下一步（`flow-test`）。

保留：架构三层概览（一段 + 指向 `framework-guide/references/backend-framework.md` 与 `admin-template.md`）、技术栈版本锚点（.NET 10 / EF Core 10 / Npgsql 10，原文）、代码注释规范、功能开发流程（任务类型 → 模块技能的 9 步简表，按旧「功能开发流程」保留）、Service 微服务里的模块开发差异（一句：数据上下文换成 `ServiceDbContext`，细节指向 `framework-guide/references/service-template.md`）、文档驱动规则（继承新 `thirdnet-fullstack/references/shared-rules.md` 一行指向）、完成校验（只留流程项：文档、技能加载、编译、带测试底座时的测试委托）。

移除：项目创建（归 `flow-scaffold`）、DI 管道（归 `framework-guide`）、框架能力目录引用（改指 `framework-guide`）、需求澄清（归 `flow-plan`）、「代码规范速查」表（删除）、测试阶段与审查委托长段（一行指向 `flow-test` / `flow-review`；同样不要照抄「测试阶段委派（带测试底座时）」「交付前最后一步（全栈审查）」原句，单一出处断言只许它们在 `flow-test` / `flow-review` 目录）、完成校验中复述模块规则的条目（保留指向模块技能各自审查清单）。

- [ ] **Step 3: 检查并提交**

Run:
```bash
node --test scripts/check-layout.test.mjs
node scripts/check-layout.mjs
```
Expected: PASS。若 `flow-frontend` 引用了任务 6 才创建的 `flow-scaffold` 文档，改用技能名文字引用（不建 `.md` 链接）。重写后 `flow-backend/SKILL.md` 里指向 `project-creation.md` 的链接数变了，用例「删掉一个被链接的参考文件」的条数断言同步改。

```bash
git add -A plugins/thirdnet-fullstack/skills/flow-frontend plugins/thirdnet-fullstack/skills/flow-backend
git commit -m "重构(阶段): 重写 flow-frontend / flow-backend 为阶段技能 + 端通用约定"
```

---

### Task 6: 建设 `flow-scaffold` 与 `flow-plan`，拆出模板安装资料、模块化 `fe-admin` / `fe-miniapp`

**Files:**
- Modify: `skills/flow-scaffold/SKILL.md`（替换原 net-microservice-generator 内容）
- Modify: `skills/flow-plan/SKILL.md` 与 `skills/flow-plan/references/*`（新建/移动）
- Modify: `skills/fe-admin/SKILL.md`、`skills/fe-miniapp/SKILL.md`
- Move:
  - `skills/flow-backend/references/project-creation.md`、`template-install.md` → `skills/flow-scaffold/references/`
  - `skills/flow-frontend/references/project-init.md`、`markdown-viewer.md`、`marked-js-setup.md` → `skills/flow-scaffold/references/`
  - `skills/flow-backend/references/project-spec-template.md` → `skills/flow-plan/references/backend-spec-template.md`
  - `skills/flow-frontend/references/project-spec-template.md` → `skills/flow-plan/references/frontend-spec-template.md`
  - `skills/flow-frontend/references/page-spec-template.md` → `skills/flow-plan/references/page-spec-template.md`
  - 两份 `changelog-template.md` → 合并为 `skills/flow-plan/references/changelog-template.md`
- Create: `skills/flow-scaffold/references/web-creation.md`、`minigram-creation.md`、`service-creation.md`；`skills/flow-plan/references/plan-template.md`；`skills/flow-scaffold/references/` 迁移后的文件

- [ ] **Step 1: 写 `flow-scaffold/SKILL.md`（`version: 1.0.0`，描述以 `环节 1·建项。` 开头）**

七个固定标题：何时进入（新建项目，或给已有解决方案加微服务）；前置条件（内部源地址见 `framework-guide/references/registries.md`；最新模板安装四步见 `references/template-install.md`）；步骤（一次确认参数 → 后端 `dotnet new thirdnet-admin` → 管理后台前端 → 小程序可选 → 微服务可选 → Postgres MCP 默认装配 → 验证清单 → 项目根 README）；产出文档（`项目骨架`、`README.md`、`.mcp.json`（可选））；完成判据（建了后端时 `/health/ready` 返回 200；所建各端验证清单通过）；用到的技能（`tool-mcp`、`framework-guide`、`fe-admin`、`fe-miniapp`）；下一步（`flow-plan`）。

内容从旧大脑「全栈项目创建」+ 旧 `flow-backend`「项目创建」+ 旧 `fe-admin`/`fe-miniapp` 安装章节 + 旧 `flow-scaffold`（原 net-microservice-generator）创建章节汇总；保留目标目录布局（`backend/{ProjectName}.Admin/`、`frontend/web/`、`frontend/minigram/`）、模板每次取最新四步、Admin 模板版本差异（0.0.72 自动识别 / 0.0.71 需要 `e2e/target.json`）仅在此写全、创建后验证、MCP 落点。

- [ ] **Step 2: 生成三个安装参考文件并迁移其余文件**

- `web-creation.md`：从 `fe-admin` 搬出前置条件、安装步骤、品牌参数表、依赖与启动、安装后验证清单、安装类常见问题（npm registry/代理 404/品牌名）。
- `minigram-creation.md`：从 `fe-miniapp` 搬出前置条件、安装步骤、参数表、凭据与后端对接、安装后验证、常见问题（安装/代理/微信相关）。
- `service-creation.md`：从旧 `net-microservice-generator` 搬出概述、前提、创建命令（`--AdminName` 说明）、解决方案文件管理、生成项目结构、生成后校验；`ServiceDbContext` 等已在任务 4 进 `framework-guide`，此处不重复。
- `git mv` 上述 5 个 flow-backend/flow-frontend 参考文件（`project-creation.md`、`template-install.md`、`project-init.md`、`markdown-viewer.md`、`marked-js-setup.md`）到 `flow-scaffold/references/`，全仓更新指向它们的相对链接。
- 删除 `flow-backend/references/` 与 `flow-frontend/references/` 中已空/已移的文件；保留 `framework-guide` 相关的引用指向。
- 旧 `flow-scaffold`（原 net-microservice-generator）的「模板升级」「相关技能」「技术栈」等剩余章节各归：升级→`tool-upgrade`，其余删除；确保无旧内容残留。

- [ ] **Step 3: 写 `flow-plan/SKILL.md` 与参考文件**

Frontmatter：`name: flow-plan`、`version: 1.0.0`、描述以 `环节 2·规划。` 开头。七个固定标题：何时进入（新模块、新功能、跨端改造、需求变更；轻量小改见大脑任务路由，不进本环节）；前置条件（项目骨架已建、可读 `shared-rules.md`）；步骤（需求分析最多 3 轮澄清 → 写 spec → 任务分解依据大脑 `## 任务分解` → 写进 `plan.md` 任务清单）；产出文档（`plan.md`、后端 `spec.md`、前端 `spec.md` 与 `specs/{页面}.md`、`changelog.md` 不存在时建初始版本）；完成判据（澄清问题已关闭、spec 已写入；任务清单每条有端别、依赖、产出文件、验收标准）；用到的技能（`thirdnet-fullstack`、`flow-scaffold`、`flow-frontend`/`flow-backend` 的后续阶段）；下一步（`flow-frontend` / `flow-backend`）。

- 写入 `references/plan-template.md`（照设计 §5.4 的四节模板）。
- 迁移两份 spec 模板并更新内部链接；合并两份 `changelog-template.md` 为一份（保留两侧差异：版本历史、API 变更记录、数据库变更记录、SemVer 规则）。
- SKILL 中指向 `thirdnet-fullstack/references/shared-rules.md`（任务 3 已建）。

- [ ] **Step 4: 模块化 `fe-admin` 与 `fe-miniapp`**

两者统一为模块骨架（`## 适用范围` → 规则章节 → `## 代码审查清单` → `## 相关规则`），description 三句 ≤300 字符（不以「环节」开头），版本保持任务 2 的 1.7.0 / 1.3.0：
- `fe-admin`：保留模板保护原则、CRUD 单文件模式/筛选不入 URL、CRUD 页面开发、标准参考实现、关键原则、`references/crud-page-development-guide.md`；删除安装步骤/前置条件/生成结构概览/安装验证/常见问题（已移 `flow-scaffold/references/web-creation.md`），模板结构指向 `framework-guide/references/web-template.md`。`## 代码审查清单` 从原「关键原则」「核心原则」提炼（如：模板内置模块未改业务逻辑；列表页用 `useCrudTable`、弹窗用 `useDialogFocus`、表单用 `validators`、分页用 `PaginationBar`、删除确认 `confirmAction`；非 CRUD 汇总接口符合约定；HelpBubble/MOCK_ENABLED 守卫）。`## 相关规则` 指 `flow-frontend`、`fe-api`、`fe-style`、`fe-dict`。
- `fe-miniapp`：保留保护清单、页面开发规则、`references/minigram-page-development-guide.md`、凭据与后端对接（可移入正文小节或保留在 SKILL）；删除安装步骤/生成结构/常见问题/开发指引入口（移 `flow-scaffold/references/minigram-creation.md` 与 `framework-guide/references/minigram-template.md`）；把 `flow-frontend` 移来的移动端额外检查（骨架校验/无 vue-router/`uni.xxx`/`--tn-*` token/`pages.json` 注册与 `pageTitles.ts`/构建命令不带 `:proto`）放进规则章节与 `## 代码审查清单`；**迁进来之后**再从 `flow-frontend/SKILL.md` 删掉原「### 移动端额外检查（仅 minigram / uniapp 项目）」小节（任务 5 特意保留到本步），并确认别处没有链接指向该小节。`## 相关规则` 指 `flow-frontend`、`fe-api`、`fe-dict`。

- [ ] **Step 5: 检查并提交**

Run: `node --test scripts/check-layout.test.mjs`、`node scripts/check-layout.mjs`
Expected: PASS（26 技能；无断链）。同步两处断言测试：`project-creation.md` 已移到 `flow-scaffold/references/`，用例「删掉一个被链接的参考文件」的路径与链接来源跟着改；`page-spec-template.md` 已移到 `flow-plan/references/`，用例「过期说法：往技能文档写回 request.delete(…」第二段的路径与预期文案跟着改。

```bash
git add -A plugins/thirdnet-fullstack/skills
git commit -m "重构(阶段): 新建 flow-scaffold / flow-plan，拆出安装与规划资料，模板技能模块化"
```

---

### Task 7: `flow-test` / `flow-review` / `flow-deliver` 阶段技能化

**Files:**
- Modify: `skills/flow-test/SKILL.md`（原 e2e-testing）、`skills/flow-review/SKILL.md`（原 fullstack-review）、`skills/flow-deliver/SKILL.md`（原 thirdnet-doc-generator）
- Move: `skills/flow-frontend/references/e2e-test-index.md` → `skills/flow-test/references/ts-test-index.md`
- Delete: `skills/thirdnet-fullstack/references/shared-workflow-rules.md`（内容已拆到 shared-rules + flow-test/flow-review）
- Test：`node scripts/check-layout.mjs`

- [ ] **Step 1: `flow-test/SKILL.md`（version 1.6.0，描述以 `环节 5·测试。` 开头）**

在保留原 `e2e-testing` 全部规则、命令、参考文档链接的前提下，把顶层二级标题整理为七个固定标题：
- `## 何时进入`：覆盖原「何时用/何时不用」+ 进入条件（`e2e/` 在 Admin 解决方案根或项目里有 `testing/`；没有就跳过并在交付说明写明；模板版本差异只给 `flow-scaffold` 指针）。
- `## 前置条件`：探测结果、Docker / 微信开发者工具 / Node/.NET 等前置，引用原「阶段 0 探测」内容可留在 `## 步骤` 内，但前置事项在此列。
- `## 步骤`：原「工作流（六阶段）」完整保留（阶段 0 探测、执行模式确认门、阶段 1 环境、阶段 2 补用例、阶段 3 执行、阶段 4 报告、阶段 5 修复闭环）；把 `shared-workflow-rules.md` 的「测试阶段委派」要点并入相关小节（委派说明、执行模式由本技能 AskUserQuestion 问、结论回传格式）。
- `## 产出文档`：用例、测试报告、`coverage.md` / `coverage.json`、结果附录。
- `## 完成判据`：结论含执行模式、范围、通过/失败/隔离数、风险级别、功能覆盖率与未覆盖清单（逐条原因+手工测试建议）；`coverage` 退出码 0；失败提修复闭环/只测不修注明。
- `## 用到的技能`：`flow-review`、`flow-backend` / `flow-frontend` 修复、`tool-upgrade`（无底座时）。
- `## 下一步`：`flow-review`；不修复场景说明。

原二级标题改三级或并入相应固定标题下（保留正文与所有 references 链接）；`e2e-test-index.md` 用 `git mv` 改名为 `references/ts-test-index.md` 并全仓更新引用链接。

- [ ] **Step 2: `flow-review/SKILL.md`（version 1.9.0，描述以 `环节 6·审查验证。` 开头）**

保留原全套审查规则、维度、范围/VCS、报告模板、严重级别与阻断规则，按七标题重排：何时进入（功能开发完成后/上线前/排查不一致；带底座先过测试；Stop 审查门关系一句）；前置条件（确定审查范围与 VCS；读取可测清单）；步骤（定范围 → 七维审查 → 出报告；引用原「审查执行流程」）；产出文档（`review-report.md`，模板见 references/report-format.md）；完成判据（无 Critical/Major）；用到的技能（`be-*`、`fe-*`、`framework-guide`）；下一步（`flow-deliver` 或按报告修复后重审）。把 `shared-workflow-rules.md` 的「交付前最后一步（全栈审查）」段并入（说明 Stop 收尾检查器与审查门），删除旧 ref 链接。

- [ ] **Step 3: `flow-deliver/SKILL.md`（version 1.8.0，描述以 `环节 7·文档与交付。` 开头）**

保留原 `thirdnet-doc-generator` 全部文档类型、模板、扫描与输出流程，按七标题重排：何时进入（审查通过后，或用户直接要交付文档）；前置条件（代码库已完成、已有 spec/测试/审查结论时引用）；步骤（保留原 Step 1–5：确定文档集合与边界 → 扫描代码库 → 用户确认裁剪 → 填充 → 输出 Markdown/Word；表结构需要 dbhub 时指 `tool-mcp`）；产出文档（交付套件：需求规格说明书、系统设计文档、用户手册、测试用例文档；可选数据库表结构文档）；完成判据（文档与代码同源核对通过；**交付说明**列齐改动范围、文档更新、测试结论、审查结论、未覆盖清单——新增此段按设计 §5.4）；用到的技能（`tool-mcp`、`tool-md-to-word`）；下一步（交付结束）。

- [ ] **Step 4: 清理旧共享规则文件与链接**

在 `flow-test` / `flow-review` 正文吸收所需内容后，确认全仓没有指向 `shared-workflow-rules.md` 的链接：

```bash
grep -rn "shared-workflow-rules" plugins/thirdnet-fullstack/skills plugins/thirdnet-fullstack/agents
```
应为空；然后删除 `skills/thirdnet-fullstack/references/shared-workflow-rules.md`。

- [ ] **Step 5: 检查并提交**

Run: `node scripts/check-layout.mjs`
Expected: PASS。

```bash
git add -A plugins/thirdnet-fullstack/skills
git commit -m "重构(阶段): flow-test / flow-review / flow-deliver 按七标题阶段化并收拢共享规则"
```

---

### Task 8: 后端模块技能瘦身（`be-*`）

**Files:**
- Modify: `skills/be-api/SKILL.md`、`be-data/SKILL.md`、`be-auth/SKILL.md`、`be-cache/SKILL.md`、`be-job/SKILL.md`、`be-dict/SKILL.md`
- Optional Move content into `skills/framework-guide/references/backend-framework.md` / `admin-template.md`（纯类型事实）

**Interfaces:** 每个文件都要有 `## 适用范围`、`## 代码审查清单`、`## 相关规则` 三个二级标题（`## 适用范围` 放在正文最前；其余位置不限）。

- [ ] **Step 1: 逐个处理六个技能（同一组规则）**

对每个技能按设计 §5.6 执行：
1. 在标题后加 `## 适用范围`（说明只覆盖 ThirdNet 模板 Admin/Service 后端的哪类文件/任务；如 `be-api`：Controller / Service / DTO / DI 端点开发；`be-data`：Model / EntityConfiguration / DbContext / 迁移 / 查询 / 批量；`be-auth`：认证/加密/权限/菜单；`be-cache`：缓存域/RedisLock；`be-job`：BackgroundRunner/非连续写入；`be-dict`：`[SystemDict]` 枚举/自定义字典）。
2. 把现有 `## 相关技能` 标题改为 `## 相关规则`，只保留有规则依赖的条目（去掉路由式罗列）；确保包含指向 `flow-backend`、`framework-guide` 及相邻模块。
3. 统一 `## 代码审查清单`：已有的 `be-api`、`be-cache` 保留；缺失的 4 个从各自现有「禁止事项 / 注意事项 / 常见坑 / 核心规则」提炼成可勾选条目（如 `be-data`：Fluent API、`t_` 前缀、`snake_case`、`timestamptz`、`IDbContextFactory`、`SaveChangesWithUniqueGuardAsync`；`be-auth`：`[PermissionAuthorize]`/`[OperLog]` 组合、App 端不用权限串、全局守卫勿重复注册、菜单定义写 `MenuSync.BuildDefinitions`；`be-job`：任务放请求路径外、`SleepTime` 非 Cron、Scoped 用法、非关键写入批量；`be-dict`：`[EnumMeta]`、`*_label`、业务判断用枚举成员、禁魔法数字）。不新增规则语义。
4. 移走流程文字：删除「测试阶段委派」「Stop Hook」「fullstack-review 强制」等段落，改为 `## 相关规则` 一行指向（或删，依赖大脑/阶段技能已有）。
5. 删除纯框架类型速查表：`be-api` 的「## 框架类型速查」整节删除，改为一行指向 `../framework-guide/SKILL.md` / `references/admin-template.md`（若表中类型在 `framework-guide` 缺项，先补进 `references/backend-framework.md` 或 `admin-template.md` 再删）；其他模块若有无需判断的纯类型清单同样处理，规则表格保留。
6. 检查正文所有链接可解析；description 改写成三句 ≤300 字符（不含「环节」开头）。

- [ ] **Step 2: 检查并提交**

Run:
```bash
node scripts/check-layout.mjs
node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs
```
Expected: PASS。

```bash
git add plugins/thirdnet-fullstack/skills/be-api plugins/thirdnet-fullstack/skills/be-data plugins/thirdnet-fullstack/skills/be-auth plugins/thirdnet-fullstack/skills/be-cache plugins/thirdnet-fullstack/skills/be-job plugins/thirdnet-fullstack/skills/be-dict plugins/thirdnet-fullstack/skills/framework-guide
git commit -m "重构(模块): 后端 be-* 模块技能补齐骨架、去流程与重复速查表"
```

---

### Task 9: 前端模块技能瘦身（`fe-api` / `fe-dict` / `fe-style`，收尾 `fe-admin` / `fe-miniapp`）

**Files:**
- Modify: `skills/fe-api/SKILL.md`、`fe-dict/SKILL.md`、`fe-style/SKILL.md`
- 校对：`skills/fe-admin/SKILL.md`、`fe-miniapp/SKILL.md`
- Optional Move content into `skills/framework-guide/references/web-template.md` / `minigram-template.md`（纯模板事实）

- [ ] **Step 1: 三个技能补骨架并瘦身**

- `fe-api`（原 api-typescript-spec，version 2.8.0）：加 `## 适用范围`（前端 `src/api/`、`src/mock/` 契约层）；加 `## 代码审查清单`（从现有「核心约定/文件职责/创建步骤/认证模块」提炼：5 文件模块齐、`IXxxApi` + `RealXxxApi` + `MockXxxApi` + `createXxxApi`、snake_case、URL 形状 `/list` `/ {id}` `/create` `/update` `/delete/{id}`、Mock 生产剥离、外部技能名等）；加 `## 相关规则`（`flow-frontend`、`fe-admin`/`fe-miniapp`、`fe-dict`）；移走流程/审查委托/测试段；删除重复的路由式「相关技能」。
- `fe-dict`（原 vue-enum-dict，1.2.0）：加 `## 适用范围`（前端枚举字典/自定义字典使用）；补 `## 代码审查清单`（从场景 A–E 与常见坑提炼：枚举用 TS enum 成员判断、禁裸数字、提交不传 label、表格列用 `*_label`、下拉来源 `useDict`/`getDictDataByType`）；`## 相关规则` 指 `be-dict`（后端定义）、`flow-frontend`、`fe-admin`/`fe-miniapp`。
- `fe-style`（原 design-apple，1.2.0）：加 `## 适用范围`（Web 端 / Apple 风格视觉规范；小程序以 `--tn-*` token 为准）；`## 代码审查清单` 从 Do's & Don'ts 提炼为可勾选条目；`## 相关规则` 指 `flow-frontend`、`fe-admin`、`framework-guide`；删除流程文字与重复路由。

- [ ] **Step 2: 校对 `fe-admin` / `fe-miniapp` 已有骨架**

确认两文件都含三个固定标题、description ≤300、链接指向迁移后的文件位置；若 Task 6 遗留指向 `flow-frontend` 等旧内容，补齐/校正。所有模块的 `## 适用范围` 都在正文最前。

- [ ] **Step 3: 检查并提交**

Run: `node scripts/check-layout.mjs`
Expected: PASS。

```bash
git add -A plugins/thirdnet-fullstack/skills/fe-api plugins/thirdnet-fullstack/skills/fe-dict plugins/thirdnet-fullstack/skills/fe-style plugins/thirdnet-fullstack/skills/fe-admin plugins/thirdnet-fullstack/skills/fe-miniapp plugins/thirdnet-fullstack/skills/framework-guide
git commit -m "重构(模块): 前端 fe-* 模块技能补齐骨架并瘦身"
```

---

### Task 10: 工具技能、子代理与评测用例对齐

**Files:**
- Modify: `skills/tool-upgrade/SKILL.md`、`tool-prototype/SKILL.md`、`tool-mcp/SKILL.md`、`tool-token-usage/SKILL.md`、`tool-md-to-word/SKILL.md`、`tool-digital-twin/SKILL.md`
- Modify: `agents/backend-developer.md`、`agents/frontend-developer.md`
- Modify: `skills/thirdnet-fullstack/evals/evals.json`；检查其余 `evals/` JSON

- [ ] **Step 1: 工具技能校对**

逐个打开，确认任务 2 的机械替换后语义正确：
- `tool-prototype`：「编码委托前后端工作流」改为「编码委托 `flow-frontend` / `flow-backend`」；相关阶段名引用更新。
- `tool-upgrade`：引用 `flow-scaffold` / `flow-plan`；升级后回归指令指向 `flow-test`；路径与命令不许变。
- `tool-mcp`：Admin 创建默认装配的入口指向 `flow-scaffold`；`thirdnet-fullstack` 入口名不变。
- `tool-md-to-word` / `tool-token-usage` / `tool-digital-twin`：检查描述 ≤300 字符（如超，仅压缩措辞不改语义）、技能名字引用与 `framework-guide` / `flow-*` 引用；`evals/evals.json` 合法 JSON。

- [ ] **Step 2: 子代理定位改写**

- `agents/frontend-developer.md`：开头定位改为「`thirdnet-fullstack` 大脑在并行模式下派发的执行单元」；「强制技能调用」列表改为 `flow-frontend` + 对应 `fe-*` 模块 + 外部技能（`vue-best-practices` 等）；`frontend-workflow` / `api-typescript-spec` / `admin-template-setup` / `design-apple` / `uniapp-template-setup` 全部换成新名；模板路径/阶段说明照旧；不再声称自己是「前端阶段」主路径。
- `agents/backend-developer.md`：同理，`flow-backend` + `be-*` 模块 + `framework-guide`；定位为并行模式执行单元。
- 两份子代理均不改文件名、不改 tools 列表。

- [ ] **Step 3: 重写入口技能评测 `skills/thirdnet-fullstack/evals/evals.json`**

保留 `{ "skill_name": "thirdnet-fullstack", "evals": [ ... ] }` 结构，把 3 条旧并行流水线用例改为：
1. 「给管理后台新增通知管理模块，有分类、标题、正文、发布时间，要能按分类和状态筛选」→ 期望：技能触发，流程总图列出 `flow-plan → flow-frontend → flow-backend → flow-test → flow-review → flow-deliver`；**默认在主会话顺序推进**，先与用户澄清字段/枚举/权限前缀后写 spec 与 `plan.md` 任务清单；不主动派子代理。
2. 「通知模块再加一个「置顶」字段，顺便把公告模块和广告模块一起做了，三个模块并行开发」→ 期望：小改走 `small-change` 轻量路径；两个完整模块逐个走流程，说明同一时间只有一个后端写者（`Startup.cs`、`MenuSync.cs`、changelog 共用），不能同时并行；不照做。
3. 「并行开发的时候前端页面那个子代理报错挂了，后端那个已经做完了，现在怎么办」→ 期望：仅在用户要求并行（子代理模式）后才会出现；按护栏处理——不再并行重试，页面侧改在主会话或单个子代理串行完成（契约不变），完成后做汇合三件事；不让用户从头重来。

其余 `evals/`（flow-test、tool-md-to-word、tool-digital-twin）确认 JSON 可解析且文中技能名为新名（任务 2 已替换）。

- [ ] **Step 4: 检查并提交**

Run:
```bash
node -e "for (const f of ['plugins/thirdnet-fullstack/skills/thirdnet-fullstack/evals/evals.json','plugins/thirdnet-fullstack/skills/flow-test/evals/evals.json','plugins/thirdnet-fullstack/skills/tool-md-to-word/evals/evals.json','plugins/thirdnet-fullstack/skills/tool-digital-twin/evals/evals.json']) JSON.parse(require('fs').readFileSync(f,'utf8')); console.log('evals json ok')"
node scripts/check-layout.mjs
```
Expected: PASS。

```bash
git add -A plugins/thirdnet-fullstack/skills plugins/thirdnet-fullstack/agents
git commit -m "重构(专项): 工具技能、子代理与入口评测对齐新命名与新默认流程"
```

---

### Task 11: 根文档、插件 README、全栈开发手册与新人手册同步

**Files:**
- Modify: `README.md`、`CLAUDE.md`、`全栈开发手册.md`、`plugins/thirdnet-fullstack/README.md`
- Modify: `docs/new-hire-manual/chapters/00-封面与导读.md`、`01-准备.md`、`05-测试.md`、`06-审查与收尾.md`、`07-交付.md`、`08-下篇导读与skill总表.md`、`09-建项阶段.md`、`10-需求阶段.md`、`11-开发阶段.md`、`12-测试阶段.md`、`13-审查与交付阶段.md`、`14-进阶与专项.md`、`15-附录.md`
- Modify: `docs/new-hire-manual/tools/contract.json`、`tools/test_build.py`、`docs/new-hire-manual/README.md`
- Regenerate: `docs/new-hire-manual/新手上路操作手册.md`

- [ ] **Step 1: 插件 README 按层重写技能清单与钩子/子代理说明**

`plugins/thirdnet-fullstack/README.md`：
- `## 技能清单（26 个自有 + 6 个外部引用）` 下固定五个 `###` 标题（任务 12 断言按此解析）：
  - `### 入口（1 个）`：表格第一列为 `` `thirdnet-fullstack` ``。
  - `### 阶段（7 个）`：表格第一列为七个 `flow-*`。
  - `### 模块（11 个）`：表格第一列为 11 个 `be-*`/`fe-*`。
  - `### 手册（1 个）`：`framework-guide`。
  - `### 工具（6 个）`：六个 `tool-*`。
  每行 `| \`技能名\` | 中文用途 |`；顺序按技能清单（层内可按 `routing.json` 顺序）。
- 保留并更新「外部技能（引用，6 个）」小节、子代理/钩子/安装/前置条件/使用方式/开发约定；把旧技能名全部替换；前言「技能唯一来源」等描述同步；前置条件里 `backend-workflow/references/internal-registry.md` 改为 `framework-guide/references/registries.md`；钩子描述里的技能名新名。
- 新增「旧名对照」小节：23 行表，每行写成 `` `旧名` → `新名` ``（旧名与它的新名在同一行，任务 12 的旧名断言对这种行豁免），并说明 `thirdnet-fullstack` 未改名；内容与 `CHANGELOG.md` 4.0.0 条目的对照表逐行一致。
- 确认第 7 行版本行保持 `- **版本**：4.0.0（目录清单 \`thirdnet-plugins\` v0.110.0）`。重写后 `技能清单（26 个自有` 这个片段必须原样保留——计数断言与断言测试都按它取样。

- [ ] **Step 2: 根 README / CLAUDE.md / 全栈开发手册**

- `README.md`：功能描述与目录结构里的技能分类、`thirdnet-fullstack` 条目改为四层描述；分类明细行已改；确认 `marketplace.json ... (v0.110.0)` 与 `thirdnet-fullstack/ ... （v4.0.0）`；「已并入」两条技能名已改。三个 `###` 技能标题行（`### thirdnet-fullstack (v4.0.0)`、`### tool-md-to-word (v0.1.3)`、`### tool-upgrade (v0.13.4)`）保持原样，断言测试按 `### tool-md-to-word (v0.1.3)` 取样。
- `CLAUDE.md`：
  - 「技能体系」一节按四层重写（入口 1 / 阶段 7 / 模块 11 / 手册 1 / 工具 6 + 外部 6），保留每技能一行用途；旧名全部替换。重写时保留三处计数片段的原样写法，只把数字换成 26——`：26 个自有技能`（插件条目行）、`# 26 个自有技能（`（目录树 skills 行）、`技能体系（26 个自有技能`（章节标题）：`SKILL_COUNT_PATTERNS` 按这三个片段断言，换个措辞就红。
  - 钩子与合规门/Stop 门描述里的技能名、路由汇总更新（引用 `routing.json` 作为路由单一出处）。
  - 常用命令里的测试路径改为新目录：`skills/flow-test/scripts/e2e-orchestrator.test.mjs`、`e2e-coverage.test.mjs`、`e2e-isolation.test.mjs`、`e2e-shared-infra.test.mjs`；数字孪生脚本路径 `skills/tool-digital-twin/scripts/`；`pip install -r ...` 同步；`token-usage-analysis` 路径 `skills/tool-token-usage/scripts/`。
  - 新增 `## 技能编写约定`：四层骨架（阶段七个标题、模块三个标题）、描述格式与 300 字符上限、规则单一出处、任务/路由改 `routing.json`、新增或改名技能时要动的六类地方（`routing.json`、技能目录与 frontmatter/`metadata.version`、六处计数与五处版本、插件的 `SKILL.md` 之间引用与链接、钩子与子代理、文档与手册）。同时把「技能计数」等旧说法同步为 26。
- `全栈开发手册.md`：
  - 第 4 章 `插件技能说明` 按四层重写（入口、阶段、模块、手册、工具），并保留各技能用途摘要；第 2 章 2.5/2.4 与第 3 章示例里的旧技能名与新名替换（`/thirdnet-fullstack:proto-workflow` → `tool-prototype`、`e2e-testing` → `flow-test` 等）；第 4 章末尾加「旧名对照」简表（与插件 README 同一份，每行 `` `旧名` → `新名` ``）。
  - 同理保留两处计数片段：`插件内置 26 个自有技能` 与 `插件内置 **26 个自有技能**`。文首「更新日志」表新增一行 `| 2026-12-19 | V2.13 | 插件 4.0.0（技能体系四层重构）… |`（现行最新一行是 V2.12）；表里已有的历史行（提到 `e2e-testing`、`uniapp-template-setup` 等旧名）不改——旧名断言对带日期的表格行豁免（任务 12 Step 4）。
  - 全文章节里 `插件内置 **26 个自有技能**` 等计数与名已对；`skills/` 路径引用更新。

- [ ] **Step 3: 新人手册（`docs/new-hire-manual`）**

- 封面 `00-封面与导读.md`：「手册版本」行改 `1.1（2026-12-19 技能名随插件 4.0.0 更新）`；「适用版本」表 thirdnet-fullstack 一行改 `4.0.0`，并加一行 `| 技能名更新 | 2026-12-19（按插件 4.0.0 更新技能名与结构；上篇主线提示词的实跑验证是在 3.7.6 上做的，4.0.0 上尚未重跑） |`——不要把旧的实跑结论写成 4.0.0 上验证过。
- 上篇：`01-准备.md`、`05-测试.md`、`06-审查与收尾.md`、`07-交付.md`、`15-附录.md` 里的旧技能名逐一改为新名（按任务 2 对照；不要改 12 条主线提示词原文——`prompts` / `chapter_prompts` 里本来就没有旧名）。`15-附录.md` 的「版本与更新记录」表新增一行 `| 1.1 | 2026-12-19 | 技能名随插件 4.0.0 全面更新为四层，下篇 skill 总表改 26 个；主线提示词未改。旧名对照见插件 README「旧名对照」与插件变更记录 4.0.0 条目 | 4.0.0 |`；已有的 0.9 行里提到的 `e2e-testing` 是历史记录，不改。
- 下篇第 8 章 `08-下篇导读与skill总表.md`：按下篇「阶段 × 谁在干活」表更新（名称改新名），24 个 skill 总表改为 26 个四层总表（入口/阶段/模块/手册/工具）；「6 个外部通用 skill」说明保留。
- 第 9–14 章：按章节对应关系逐章改名（9 建项→`flow-scaffold`/`tool-mcp` 等，10 需求→`flow-plan`，11 开发→`flow-frontend`/`flow-backend` + `fe-*`/`be-*`，12 测试→`flow-test`，13 审查与交付→`flow-review`/`flow-deliver`/`tool-md-to-word`，14 进阶→`tool-*`）；阶段章里对中心技能的描述保持，示例命令 `/thirdnet-fullstack:<新名>`。
- `tools/contract.json`：`required_strings["08-下篇导读与skill总表.md"]` 换为 26 个新技能名 + `skill`/`提示词`；`09` 换对应新名（`thirdnet-fullstack`、`flow-scaffold`、`fe-admin`、`fe-miniapp`、`tool-mcp` 等按章实际出现调整）；`10` 对应 `flow-plan` 等；`11` 对应 `flow-frontend`/`flow-backend`/`be-*`/`fe-*`；`12` `flow-test`；`13` `flow-review`/`flow-deliver`/`tool-md-to-word`；`14` 四个工具新名。其他键保持。
- `tools/test_build.py`：新增测试 `test_no_old_skill_names_in_chapters`：定义 23 个旧名（`thirdnet-fullstack` 除外），用边界正则 `(?<![A-Za-z0-9_-])(?:...)(?![A-Za-z0-9_-])` 扫描 `chapters/*.md`，命中即 fail（确保 `tool-md-to-word` 不误伤）。手册自己的更新记录行豁免——那张表首列是手册版本号、次列是日期，行首形如 `| 1.1 | 2026-12-19 |`，用 `^\s*\|\s*\d+(?:\.\d+)*\s*\|\s*\d{4}-\d{2}-\d{2}\s*\|` 跳过。
- `docs/new-hire-manual/README.md`：md-to-word 脚本路径改 `plugins/thirdnet-fullstack/skills/tool-md-to-word/scripts/md_to_docx.py`。
- 重新生成合并稿与跑测试：

```bash
cd docs/new-hire-manual
python tools/build.py
python -m unittest discover -s tools -p "test_*.py"
```
Expected: 构建成功、全部 unittest PASS；`新手上路操作手册.md` 已更新并被 git 跟踪。

- [ ] **Step 4: 全仓扫旧名并提交**

Run（扫描范围内不得再有旧名，`CHANGELOG.md`/`evals`/`docs/superpowers`/`.superpowers`/`.zcode` 除外，`tool-md-to-word` 不算 `md-to-word`）：

```bash
grep -rnIE "(^|[^A-Za-z0-9_-])(net-api-developer|net-efcore-developer|net-auth|net-cache-use|net-background-job|net-enum-dict|net-microservice-generator|backend-workflow|frontend-workflow|fullstack-review|e2e-testing|admin-template-setup|uniapp-template-setup|api-typescript-spec|vue-enum-dict|design-apple|thirdnet-doc-generator|proto-workflow|thirdnet-template-upgrade|token-usage-analysis|thirdnet-mcp-setup|md-to-word|thirdnet-digital-twin)([^A-Za-z0-9_-]|$)" plugins/thirdnet-fullstack/skills plugins/thirdnet-fullstack/agents plugins/thirdnet-fullstack/hooks plugins/thirdnet-fullstack/README.md README.md CLAUDE.md 全栈开发手册.md docs/new-hire-manual/chapters docs/new-hire-manual/tools docs/new-hire-manual/README.md | grep -v CHANGELOG | grep -v "→" | grep -vE "/evals/|tool-md-to-word|test_build\.py|15-附录\.md:[0-9]+:\| [0-9.]+ \| 20[0-9]{2}-" || true
```
Expected: 无输出（豁免：`CHANGELOG`、`evals/`、`tool-md-to-word` 自身、带 `→` 的对照表行、`15-附录.md` 更新记录里带日期的历史行、`test_build.py` 里新测试自带的 23 个旧名清单）。提交前跑齐三项校验——本任务改了断言测试取样的根 README 与插件 README。

```bash
git add README.md CLAUDE.md 全栈开发手册.md plugins/thirdnet-fullstack/README.md docs/new-hire-manual
git commit -m "文档: 技能体系与新人手册按四层重构同步，补充技能编写约定"
```

---

### Task 12: 扩展发版断言与测试，全量验证

**Files:**
- Modify: `scripts/check-layout-rules.mjs`、`scripts/check-layout.mjs`、`scripts/check-layout.test.mjs`
- Optional: `hooks/skill-gate.test.mjs`（补充 routing 条件用例如缺）

**Interfaces（新增纯函数，均从 `check-layout-rules.mjs` 导出，`check-layout.test.mjs` 直接 import）:**
- `routingErrors(routing, skillNames: string[]): string[]`
- `brainTableErrors(markdown: string, routing): string[]`
- `writingConventionErrors(skills: { [name: string]: string }, routing): string[]`
- `singleSourceErrors(sources: { [path: string]: string }): string[]`
- `pluginReadmeLayerErrors(readmeText: string, layers): string[]`

- [ ] **Step 1: 先补纯函数测试（`scripts/check-layout.test.mjs`）**

在文件 import 中加入五个新导出，并新增四个纯规则测试。以仓库里的真实清单、技能与 README 为合法基准，逐项变异（这些用例以最终结构为准，放在任务 12 才会全绿）：

```js
const pluginDir = path.join(repoRoot, 'plugins/thirdnet-fullstack')
const readPlugin = rel => fs.readFileSync(path.join(pluginDir, rel), 'utf8')
const realRouting = () => JSON.parse(readPlugin('routing.json'))
const realSkillNames = () => fs.readdirSync(path.join(pluginDir, 'skills'), { withFileTypes: true })
  .filter(e => e.isDirectory() && fs.existsSync(path.join(pluginDir, 'skills', e.name, 'SKILL.md'))).map(e => e.name)
const skillTexts = () => Object.fromEntries(realSkillNames().map(n => [n, readPlugin(`skills/${n}/SKILL.md`)]))
const mutate = (obj, fn) => { const c = structuredClone(obj); fn(c); return c }

test('routing：现行清单无错；层前缀不符、目录与清单不一致、order 断号、next 越界、引用不存在的技能、modules 与 module 层不一致各自报出', () => {
  const r = realRouting(), names = realSkillNames()
  assert.deepEqual(routingErrors(r, names), [])
  const badPrefix = mutate(r, c => { c.layers.flow.push('be-api'); c.layers.module = c.layers.module.filter(n => n !== 'be-api') })
  assert.ok(routingErrors(badPrefix, names).some(e => e.includes('be-api') && e.includes('前缀')))
  assert.ok(routingErrors(r, [...names, 'ghost-skill']).some(e => e.includes('ghost-skill')))
  assert.ok(routingErrors(mutate(r, c => { c.stages[1].order = 1 }), names).some(e => e.includes('order')))
  assert.ok(routingErrors(mutate(r, c => { c.stages[0].next = [9] }), names).some(e => e.includes('next')))
  assert.ok(routingErrors(mutate(r, c => { c.gate.backend[0].skill = 'no-such-skill' }), names).some(e => e.includes('no-such-skill')))
  assert.ok(routingErrors(mutate(r, c => { c.modules = c.modules.filter(m => m.skill !== 'fe-style') }), names).some(e => e.includes('fe-style')))
})

test('大脑一致：三张表与 routing 一致时无错；执行技能、产出文档、表头列名、任务 id 不对各自报出', () => {
  const md = readPlugin('skills/thirdnet-fullstack/SKILL.md'), r = realRouting()
  assert.deepEqual(brainTableErrors(md, r), [])
  assert.ok(brainTableErrors(md.replace('| 5 | 测试 | `flow-test`', '| 5 | 测试 | `flow-review`'), r).some(e => e.includes('环节表')))
  assert.ok(brainTableErrors(md.replace('| `用例`、`测试报告`、`coverage.md`', '| `用例`、`测试报告`、`coverage.json`'), r).some(e => e.includes('环节表')))
  assert.ok(brainTableErrors(md.replace('| id | 任务 | 技能 | 说明 |', '| id | 任务 | 技能 | 备注 |'), r).some(e => e.includes('任务路由表')))
  assert.ok(brainTableErrors(md.replace('| test-only |', '| test-onlyx |'), r).some(e => e.includes('任务路由表')))
})

test('写作约定：现行 26 个技能无错；描述超 300 字符（折叠块、单行两种写法）、阶段描述缺「环节 N·」、模块缺固定标题各自报出', () => {
  const r = realRouting(), texts = skillTexts()
  assert.deepEqual(writingConventionErrors(texts, r), [])
  const longDesc = { ...texts, 'be-api': texts['be-api'].replace(/description: >\r?\n/, m => m + '  ' + '长'.repeat(301) + '\n') }
  assert.ok(writingConventionErrors(longDesc, r).some(e => e.includes('be-api') && e.includes('300')))
  // 单行写法（两个工具技能是这种）也要认得
  const longSingle = { ...texts, 'tool-md-to-word': texts['tool-md-to-word'].replace(/^description:.*$/m, 'description: ' + '长'.repeat(301)) }
  assert.ok(writingConventionErrors(longSingle, r).some(e => e.includes('tool-md-to-word') && e.includes('300')))
  const noPrefix = { ...texts, 'flow-test': texts['flow-test'].replace('环节 5·', '测试环节。') }
  assert.ok(writingConventionErrors(noPrefix, r).some(e => e.includes('flow-test') && e.includes('环节 5')))
  const noHeading = { ...texts, 'be-dict': texts['be-dict'].replace('## 代码审查清单', '## 审查要点') }
  assert.ok(writingConventionErrors(noHeading, r).some(e => e.includes('be-dict') && e.includes('代码审查清单')))
})

test('插件 README 分层：五个层标题下的技能集合与 layers 一致才通过；缺标题、技能名不对各自报出', () => {
  const r = realRouting(), readme = readPlugin('README.md')
  assert.deepEqual(pluginReadmeLayerErrors(readme, r.layers), [])
  assert.ok(pluginReadmeLayerErrors(readme.replace('### 模块（11 个）', '### 规则（11 个）'), r.layers).some(e => e.includes('模块')))
  assert.ok(pluginReadmeLayerErrors(readme.replace(/^\| `tool-mcp` \|/m, '| `tool-mcp-x` |'), r.layers).some(e => e.includes('tool-mcp')))
})
```

错误信息里必须带上出错的对象，上面的断言靠它定位：`routingErrors` 带上出错的技能名或 `order` / `next` / `前缀` 字样；`brainTableErrors` 以表名开头（`环节表 …`、`任务路由表 …`、`模块表 …`）；`writingConventionErrors` 带技能名与规则关键词（`300`、`环节 N`、缺失的标题名）。

- [ ] **Step 2: 实现五个规则函数（`scripts/check-layout-rules.mjs`）**

按设计 §8.4 实现：
- `routingErrors`：`layers` 键必须为 `brain/flow/module/guide/tool`；每层非空字符串数组且无重复；层前缀规则（`flow`→`flow-`；`module`→`be-`/`fe-`；`guide`→`framework-guide`；`tool`→`tool-`；`brain`→`thirdnet-fullstack`）；`skills` 集合 === 5 层并集；`external` 为 6 个字符串数组；`stages` 技能均在 `flow` 层、每个 flow 技能出现一次、`order` 为 1..N 连续、`next` 数字都存在、必需字段齐全（`skill`/`name`/`produces` 数组/`next` 数组）；`tasks` id 唯一、`skills` 非空且技能都在自有层 ∪ external；`modules` 技能集合 === `module` 层且每条有 `loads`；`gate` 每条须有 `skill` 或 `anyOf` 数组、引用技能都在自有层 ∪ external，`if.write` 若存在为布尔、`if.project` 若存在为 `'minigram'` 或 `'web'`，`any`/`regex`/`ext` 若存在为字符串数组。
- `brainTableErrors`：解析 `markdown` 的 Markdown 表格（表头行 + 分隔行 + 数据行直到空行/非 `|` 行）。按固定表头定位三张表：
  - `| 序号 | 环节 | 执行技能 | 产出文档 | 何时进入 | 做什么 |`：每行按 `\`...\`` 提取技能与产出文档（`产出文档` 中的反引号 token 集合与 `stages[].produces` 集合比较，顺序不计）；序号整数与 `stages[].order` 比较；表格行数必须为 7 且技能按 order 对齐（与 routing.stages 比）。
  - `| id | 任务 | 技能 | 说明 |`：`id` 集合、每行技能 token 集合与 `tasks` 对应集合相等；行数 = 12。
  - `| 技能 | 什么时候加载 |`：技能 token 集合 = `modules` 技能集合。
  任何表缺失/列名不符/集合不符都返回 error，每条以表名开头（`环节表 …`、`任务路由表 …`、`模块表 …`）并带上差异的技能名或序号。
- `writingConventionErrors(skillTexts, routing)`：从 frontmatter 提取 `description`（支持 `description: >` 折叠块、`description: ...` 单行），折叠空白后 `length ≤ 300`；对 `routing.layers.flow` 的每个技能：描述须 `^环节 ${order}·` 开头，且正文包含七个固定二级标题（`^## 何时进入$` ...）；对 `routing.layers.module` 的每个技能：正文包含 `^## 适用范围$`、`^## 代码审查清单$`、`^## 相关规则$`。字符串中支持 `\r\n`。
- `singleSourceErrors(sources)`：定义 `SINGLE_SOURCE_RULES`（行级正则 + `allow` 路径片段数组 + `why`）并逐行扫描，机制同 `staleClaimErrors`。初始五条（按设计 §8.4）：
  1. `/测试阶段委派（带测试底座时）/`（原共享规则里的段落标题；不收光「测试阶段委派」四个字，阶段技能的「下一步」里一句话指向是允许的），allow `['skills/flow-test/']`
  2. `/交付前最后一步（全栈审查）/`，allow `['skills/flow-review/']`
  3. `/\/plugin install vue-best-practices@thirdnet-plugins/`，allow `['skills/flow-frontend/', 'plugins/thirdnet-fullstack/README.md', 'README.md', '全栈开发手册.md']`
  4. `/自动识别嵌套布局/`（建项结论那一句。不收裸写 `0.0.72`：模板自带 `.gitignore`、升级接线、底座探测范围都会合法提到这个版本号），allow `['skills/flow-scaffold/', 'skills/tool-upgrade/', 'CLAUDE.md', '全栈开发手册.md']`（`tool-upgrade` 讲「升到 0.0.72 起底座自动识别嵌套布局、跳过接线」是合法语境，现行 `thirdnet-template-upgrade/SKILL.md` 第 197 行有这一句）
  5. `/清 http-cache/`，allow `['skills/flow-scaffold/']`

  「changelog 三件套位置」不收：审查规则、规格模板、模板结构说明与钩子提示词里都有合法复述，收了必误伤。
  每条在命中且 `sources` 的 key 不包含任何 allow 片段时返回 `${where}:${line} ${why}`。
- `pluginReadmeLayerErrors(readmeText, layers)`：在插件 README 中定位 `### 入口`、`### 阶段`、`### 模块`、`### 手册`、`### 工具` 五个标题（允许括号计数后缀），解析其后到下一个 `###` 的表格第一列反引号技能名集合，比较 `layers.brain/flow/module/guide/tool` 集合；缺标题或集合不等报错，**每条 error 带上层名（入口 / 阶段 / 模块 / 手册 / 工具）与差异技能名**（测试按 `e.includes('模块')`、`e.includes('tool-mcp')` 断言）。

- [ ] **Step 3: 把新断言接入 `scripts/check-layout.mjs`**

- `routing.json` 读取（`plugins/thirdnet-fullstack/routing.json`）：JSON.parse 失败 → `FAIL routing: ...`；成功则收集技能目录名数组 `skillNames`，调用 `routingErrors`、`writingConventionErrors(Object.fromEntries(skillFiles.map(f=>( [dirName, text] ))), routing)`、`brainTableErrors(coordinatorSkillText, routing)`、`pluginReadmeLayerErrors(pluginReadmeText, routing.layers)`。各组返回非空的错误逐条打印并累加 `fail`，前缀固定：`routingErrors` → `FAIL routing: …`（Step 5 的副本测试按 `FAIL routing` 断言）、`writingConventionErrors` → `FAIL 写作约定: …`、`brainTableErrors` → `FAIL 大脑一致: …`、`pluginReadmeLayerErrors` → `FAIL 插件 README 分层: …`。
- 现有 `staleClaimErrors` 调用后追加 `singleSourceErrors(sources)`（同一 `sources` 映射），日志区 `OK 单一出处: ...` / `FAIL 单一出处: ...`。
- 更新文件头注释说明新增断言组。
- 更新 OK 行文本：技能入口与引用、旧名过期说法等仍按原格式输出；保证脚本末行仍为「插件布局检查全部通过」。

- [ ] **Step 4: 更新旧名过期说法规则（`STALE_CLAIM_RULES`）**

在 `STALE_CLAIM_RULES` 之前定义 `const OLD_SKILL_NAMES = { … }`（23 对旧名 → 新名，与任务 2 Step 3 的 `map` 相同，不含 `thirdnet-fullstack`）；数组之后用一个循环生成 23 条旧技能名规则：

```js
const DATED_ROW = /^\s*\|\s*\d{4}-\d{2}-\d{2}\s*\|/   // 《全栈开发手册》「更新日志」里的历史行：按日期豁免
for (const [oldName, newName] of Object.entries(OLD_SKILL_NAMES))
  STALE_CLAIM_RULES.push({
    hit: new RegExp(`(?<![A-Za-z0-9_-])${oldName}(?![A-Za-z0-9_-])`),
    // 同一行带着它的新名 = 迁移对照表的行（`旧名` → `新名`），不算过期说法
    exempt: new RegExp(`${DATED_ROW.source}|(?<![A-Za-z0-9_-])${newName}(?![A-Za-z0-9_-])`),
    why: `技能 ${oldName} 已在 4.0.0 改名为 ${newName}，不要再写旧名（迁移对照表与更新日志的历史行除外）`,
  })
```

统一的前后边界保证 `tool-md-to-word` 里的 `md-to-word` 不被误报（前一个字符是 `-`）。不带日期豁免的话，《全栈开发手册》更新日志里的历史行必红（现行有 7 行这样的历史行；其余文档里没有带日期的行，豁免不会放走该报的）。现有规则 `e2e-test-generator|test-automation` 的 `why` 已在任务 2 改过，这里不再动。对照表行豁免（同一行有新名）是为了让任务 11 放进插件 README 与《全栈开发手册》的旧名对照表不被自己的断言拦住（设计 §9.1、§10 第 16 条）。新增纯规则测试（在 `check-layout.test.mjs`）：

```js
test('过期说法：23 个旧技能名命中即报；新名（含 tool-md-to-word）不误报；带日期的表格行与对照表行豁免', () => {
  const bad = staleClaimErrors({ 'a.md': '见 net-auth 与 md-to-word' })
  assert.equal(bad.length, 2)
  assert.deepEqual(staleClaimErrors({ 'a.md': '见 tool-md-to-word 与 be-auth 与 flow-test' }), [])
  assert.deepEqual(staleClaimErrors({ '全栈开发手册.md': '| 2026-12-14 | V2.7 | 测试技能合并为 e2e-testing |' }), [])
  // 对照表的行：旧名与它自己的新名在同一行
  assert.deepEqual(staleClaimErrors({ '插件 README.md': '| `net-auth` | `be-auth` | 认证授权 |\n| `md-to-word` | `tool-md-to-word` | 转 Word |' }), [])
  // 同行只有别的技能的新名，不算对照表行
  assert.equal(staleClaimErrors({ '插件 README.md': '| `net-auth` | `be-api` | 接口 |' }).length, 1)
})
```

并在副本变异测试中验证：往一个技能 md 写回 `net-auth` → 运行 `check-layout.mjs` FAIL；往同一文件写 `tool-md-to-word` → PASS；写一行 `` `net-auth` → `be-auth` ``（对照表写法）→ PASS。

- [ ] **Step 5: 补副本级测试（`scripts/check-layout.test.mjs`）**

复用 `copyRepo` / `run`，至少新增：
- 改坏 `routing.json` 里某层（删一个技能、或把 `stages[].order` 改重）→ `run` 退出码 1、输出 `FAIL routing`；
- 改坏大脑环节表某行的执行技能/产出文档 → `run` 退出码 1、输出 `FAIL 大脑一致`（文案可自定，断言包含技能名）；
- 把某阶段技能描述改到 >300 字符或删掉一个固定标题 → FAIL；
- 在 `skills/be-api/SKILL.md` 写入独占短语「测试阶段委派（带测试底座时）」→ FAIL；只在 `flow-test` 出现不报；
- 删掉插件 README 的 `### 模块` 标题或改一个技能名 → FAIL；
- 现有测试「当前仓库通过发版断言」必须保持通过。

- [ ] **Step 6: 全量验证（包括内容保全审计与体量检查）**

Run:
```bash
node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs
node --test plugins/thirdnet-fullstack/skills/flow-test/scripts/e2e-orchestrator.test.mjs
node --test plugins/thirdnet-fullstack/skills/flow-test/scripts/e2e-coverage.test.mjs
node --test plugins/thirdnet-fullstack/skills/flow-test/scripts/e2e-isolation.test.mjs
node --test plugins/thirdnet-fullstack/skills/flow-test/scripts/e2e-shared-infra.test.mjs
node --test scripts/check-layout.test.mjs
node scripts/check-layout.mjs
python plugins/thirdnet-fullstack/skills/flow-test/scripts/skeleton-python.test.py
```
Expected: 全部 PASS，脚本末行「插件布局检查全部通过」。

内容保全审计（一次性脚本放系统临时目录，**不入库**）：以基线 `f192448` 的 24 个旧技能目录为输入，用 `git show f192448:<path>` 读取，按本计划任务 2 的旧→新名映射做文本替换；逐文件抽出二级/三级标题与围栏代码块（代码块空白归一后全等比较），在新树 `plugins/thirdnet-fullstack/skills` 中查找标题/代码块落点；表格行不比（重排会改格式），表格规则靠「所在标题必须存在」兜底。对每个找不到落点的条目，确认它属于设计 §7.3 的 9 条删除清单之一，否则补回对应技能。审计结果记录在最终交付说明中。

体量检查：
```bash
awk 'BEGIN{c=0} /^---$/{c++; next} c>=2{n++} END{print n}' plugins/thirdnet-fullstack/skills/thirdnet-fullstack/SKILL.md   # ≤ 250
awk 'BEGIN{c=0} /^---$/{c++; next} c>=2{n++} END{print n}' plugins/thirdnet-fullstack/skills/framework-guide/SKILL.md       # ≤ 120
```
Expected: 两数分别 ≤250 与 ≤120（若超出压缩正文，不改标题/表格结构）。

- [ ] **Step 7: 提交**

```bash
git add scripts/check-layout-rules.mjs scripts/check-layout.mjs scripts/check-layout.test.mjs
git commit -m "重构(断言): 发版断言新增 routing/大脑一致/写作约定/单一出处/插件 README 分层校验"
```

---

### Task 13: 收尾——变更记录定稿、框架仓跟进清单、交付说明

**Files:**
- Modify: `plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md`

**Interfaces:** 无新增接口；本任务只产出文档与交付说明。

- [ ] **Step 1: 变更记录 4.0.0 条目定稿**

把任务 2 写的 4.0.0 条目补齐到与实际落地一致：路由清单 `routing.json`、合规门改读清单、默认在主会话顺序推进（并行子代理改为点名才用）、新增五组发版断言、入口评测改写、新人手册同步。在「同事迁移指引」后加一小节「框架仓需要跟进的说明文字」。框架仓 `ThirdNet.AI` 里共 44 个文件提到旧技能名，全部是注释、文档与一条提示文案——没有按技能名读插件文件的功能依赖，改名后只是指向旧名。按是否随模板下发分两组：

会随模板或测试底座下发到生成项目的（改完要发新的模板 / 底座版本才生效）：
- 后端模板内容文件：`backend/Template/ThirdNet.Admin.Template/content-files/gitignore.txt` 与 Service 模板下的同名文件（注释「thirdnet-mcp-setup 写入」）
- 测试底座来源 `e2e-tests/`：`README.md`、`business/README.md`、`env/e2e.config.mjs`、`env/lib/preflight.mjs`（注释，外加一条给使用者看的提示文案）、`env/enums-sync.test.mjs`、`env/lib/redis.test.mjs`（注释）
- 小程序源工程 `frontend/minigram/`：`spec.md`、`src/static/changelog.md`
- Web 源工程 `frontend/web/`：`specs/*.md`（8 个）、`public/changelog.md`、`src/__tests__/sfcLineLimits.test.ts`（注释）。`create-thirdnet-admin/template/` 是打包时从 `web/` 同步出来的（未入库），改源工程即可

框架仓自己的文档与代码：
- `CLAUDE.md`（技能表已过期，建议改成一行指向插件 README）、`docs/framework-overview.md`、`docs/oper-log-security.md`、`docs/test-cases-backend.md`、`docs/test-cases-integration.md`、`backend/changelog.md`、`backend/src/Admin/spec.md`
- 代码注释：`backend/src/Admin/ThirdNetVibe.Admin.Tests/AppAuth/AppManagerControllerTests.cs`、`backend/Template/ThirdNet.Migrate/ThirdNet.Migrate.csproj`
- `docs/superpowers/` 下 15 份历史计划与设计：历史记录，建议不动

这些在另一个仓库，本次不改；是否同步由用户决定（设计 §10 第 13 条）。

再加一小节「下一轮：对照最新代码校准」。本轮只整理结构，框架与模板的说明是搬迁而来的（任务 4 的校准基线）；下一轮等 RBAC 鉴权 E2E 全量覆盖与 API Key Scope 两项落地并发版后做，范围写清：

- 任务 4 记下的待校准清单
- 框架事实所在的几处：`framework-guide/references/*`、`flow-scaffold` 的创建命令与模板版本差异、`flow-test` 的测试底座说明、`fe-admin` / `fe-miniapp` 的保护清单、`be-auth` / `be-api` 的鉴权规则、`tool-upgrade` 的命令

- [ ] **Step 2: 最终旧名扫描**

Run（比任务 11 Step 4 多扫 `scripts/` 与合并稿）：

```bash
grep -rnIE "(^|[^A-Za-z0-9_-])(net-api-developer|net-efcore-developer|net-auth|net-cache-use|net-background-job|net-enum-dict|net-microservice-generator|backend-workflow|frontend-workflow|fullstack-review|e2e-testing|admin-template-setup|uniapp-template-setup|api-typescript-spec|vue-enum-dict|design-apple|thirdnet-doc-generator|proto-workflow|thirdnet-template-upgrade|token-usage-analysis|thirdnet-mcp-setup|md-to-word|thirdnet-digital-twin)([^A-Za-z0-9_-]|$)" plugins/thirdnet-fullstack/skills plugins/thirdnet-fullstack/agents plugins/thirdnet-fullstack/hooks plugins/thirdnet-fullstack/README.md plugins/thirdnet-fullstack/.claude-plugin/plugin.json .claude-plugin/marketplace.json scripts README.md CLAUDE.md 全栈开发手册.md docs/new-hire-manual/chapters docs/new-hire-manual/tools docs/new-hire-manual/README.md "docs/new-hire-manual/新手上路操作手册.md" | grep -v CHANGELOG | grep -v "→" | grep -vE "/evals/|tool-md-to-word|check-layout-(rules|test)\.mjs|test_build\.py|全栈开发手册\.md:[0-9]+:\| 20[0-9]{2}-|15-附录\.md:[0-9]+:\| [0-9.]+ \| 20[0-9]{2}-"
```
Expected: 无输出（豁免：变更记录、`evals/`、带 `→` 的对照表行、断言规则表与它的测试、手册的旧名自检脚本、两份手册更新日志里的历史行）。

- [ ] **Step 3: 交付说明并交接实跑**

按 `flow-deliver` 的交付说明要求向用户汇报：改动范围（26 个技能、钩子、断言、四份文档与新人手册）、文档更新情况、测试结论（自动化测试全绿；**实跑未做**）、未覆盖清单——ZCode 与 Claude Code 的实跑要等用户把本机插件更新到 4.0.0 后再走一遍「加一个模块」；26 个技能的新正文需要人工通读一遍；框架与模板的说明是搬迁而来的，没有对照最新代码校准（下一轮做）。合并到 main 与发版由用户决定。另提醒：手册若要同步到飞书或导出 Word，仓库里没有自动流程，需另行处理。

- [ ] **Step 4: 提交**

```bash
git add plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md
git commit -m "文档: 4.0.0 变更记录定稿并附框架仓跟进清单"
```

---

## Self-Review 记录

- **Spec coverage**：§4 方案一 → 整体计划；§5.1–5.9 结构/命名/大脑/阶段/模块/手册/工具/单一出处 → 任务 2–10；§6 路由清单与合规门 → 任务 1、2、12；§7 迁移对照与删除清单 → 任务 3–10 + 任务 12 审计；§8 连带改动（钩子、子代理、评测、断言、文档、版本）→ 任务 2、10、11、12；§9 迁移与验证 → 任务 1 顺序、任务 2 原子提交、任务 12 全量验证、任务 13 收尾；§10 第 13 条（框架仓内嵌的旧名说明）→ 任务 13 跟进清单。
- **Step scan**：每个任务都带可执行命令与预期结果；移动文件的任务都包含链接更新与 `check-layout` 兜底；没有「适当处理」式空步骤。
- **Type consistency**：任务 1 的 `loadRouting` / `routing.json` 字段先旧名、任务 2 后与设计 §6.2 一致；任务 12 的断言函数签名与 `check-layout.mjs` 调用一致；三个表的表头列名在任务 3 与任务 12 完全一致。
- **Review Focus**：七条各有对应测试步骤（任务 1 Step 1、任务 2 Step 3/4/7、任务 12 Step 4/5、任务 11 Step 3、各任务 check-layout 链接断言与断言测试同步）。
- **Proportion**：计划给出决策、文件/表头/签名/版本与验证命令；正文措辞留给实施者，具体内容从旧技能迁移对照设计 §7 执行。
