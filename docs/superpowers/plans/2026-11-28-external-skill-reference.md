# 外部技能去内置化（插件市场引用）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 删除 thirdnet-fullstack 内置的 6 个第三方技能副本，改为经 `.claude-plugin/marketplace.json` 引用安装；流程技能在编码前检验安装，合规门识别外部调用名，ThirdNet 约定迁回自有技能，版本升 3.0.0。

**Architecture:** 插件只保留 24 个自有技能；6 个外部技能以 marketplace 外部条目（5 个 `url` + 1 个 `git-subdir`）引用。`hooks/skill-gate.mjs` 新增 `EXTERNAL_SKILLS` 名单与放行规则，`scripts/check-layout.mjs` 断言名单与清单一致。ThirdNet 对外部技能的覆盖约定集中在 `frontend-workflow`。

**Tech Stack:** Node.js（node:test，零依赖）；Claude Code 插件清单 JSON；Markdown 技能文档。

**Spec:** `docs/superpowers/specs/2026-11-28-external-skill-reference-design.md`

## Global Constraints

- 路径前缀 `P = plugins/thirdnet-fullstack`。计划里的行号都是**改动前**的行号。
- 外部技能名单（6 个，顺序固定）：`vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`、`frontend-design`。`vue-enum-dict` 是自有技能，不动。
- 外部技能的调用名：裸名或任意 `插件名:技能名` 前缀；唯独 `thirdnet-fullstack:<外部技能>` 不算已加载（旧名已失效，按它调用会失败）。
- 文档与子代理指令里外部技能一律写裸名，只有在「示例」里写全名（如 `vue-best-practices:vue-best-practices`）。
- 上游：前 5 个 `https://github.com/vuejs-ai/skills.git`（市场名 `vue-skills`，整仓无 `plugin.json`）；`frontend-design` 为 `https://github.com/anthropics/skills.git` 的 `skills/frontend-design`（上游只在 `example-skills` 合集内，按名解析不到）。`ref` 一律 `main`。
- 版本：插件 2.56.0 → **3.0.0**；marketplace 顶层 0.88.0 → **0.89.0**；`frontend-workflow` 2.8.0 → 2.9.0；`admin-template-setup` 1.4.0 → 1.5.0；`fullstack-review` 1.4.0 → 1.5.0；`thirdnet-digital-twin` 2.33.0 → 2.33.1。
- 测试基线：`node --test P/hooks/skill-gate.test.mjs` 现为 17 用例全过，完成后 23；`node scripts/check-layout.mjs` 现为通过，全程保持通过。
- 文件 UTF-8、行尾 LF（仓库 `.gitattributes` 已统一）。文档与 commit message 用中文。
- `hooks/hooks.json` 里 Read 钩子的字符串在 shell 双引号内，**不能出现反引号**（会被当成命令替换）。
- Bash 工具不保留上一次调用的变量，每条校验命令都要自带路径。
- 分支：从 `feature/uniapp-template-skills` 的 HEAD 新建 `feature/external-skill-reference`；每个任务一次提交。
- 不改：`.claude-plugin/CHANGELOG.md` 的既有条目、`P/skills/thirdnet-digital-twin/evals/review-report-2026-07-23.md`、`design-apple`、`uniapp-template-setup`、`vue-enum-dict`、`page-spec-template.md`、`project-spec-template.md`、`review-rules.md`、合规门的 `anyOf` 分组、Stop 与 PostToolUse 钩子。
- 搬家先于删除：Task 4 才删副本，Task 1 从副本里取内容。
- 仓库根 `README.md` 与插件 `README.md` 的其他滞后内容（如根 README 标题里的 v2.2.0、目录树里的旧钩子位置与技能拆分，插件 README「版本号同步于三处」的旧说法）不在本次范围，不要顺手改。
- 本计划凡是用「」或围栏块给出的文字，都是要原样写入目标文件的内容（其中的反引号也是文件内容）。

## Review Focus

1. 模型先按旧名调用失败、随后按正确外部名调用成功 → 应放行。测试在 Task 3 的 `has()` 矩阵。
2. 旧名不只是 `vue-best-practices`：`thirdnet-fullstack:frontend-design` 同样不放行。测试在 Task 3 的 `has()` 矩阵。
3. 文档统一写裸名，所以裸名调用外部技能必须放行。测试在 Task 3 的 `has()` 矩阵。
4. 新建页面只差「任一技能组」且组内含外部技能 → 阻断原因要带安装命令。测试在 Task 3 的端到端用例。
5. 清单里外部条目的 `source` 若写成本地字符串（`"./…"`），会出现「名单里有、却装不了」→ 发版断言必须失败。验证在 Task 4 的反向步骤。

---

### Task 1: ThirdNet 规则正文迁回自有技能

**Files:**
- Create（整文件替换）: `P/skills/frontend-workflow/references/sfc-large-component-refactoring.md`
- Modify: `P/skills/frontend-workflow/SKILL.md:10`（版本号）
- Modify: `P/skills/admin-template-setup/SKILL.md:12`（版本号）、`:26` 之后（核心原则新增两条）
- 只读来源（Task 4 才删）: `P/skills/vue-best-practices/references/sfc.md:312-399`

**Interfaces:**
- Produces: 文档 `frontend-workflow/references/sfc-large-component-refactoring.md`，含 7 个标题（见 Step 2 校验），供 Task 2 的覆盖约定表按名引用。

- [ ] **Step 1: 建分支，并把 SFC 行数规范整段迁回**

  来源第 312–399 行不含任何链接或对已删目录的引用，可原样搬。用命令拼装，避免手抄走样：

  ```bash
  git switch -c feature/external-skill-reference
  f=plugins/thirdnet-fullstack/skills/frontend-workflow/references/sfc-large-component-refactoring.md
  src=plugins/thirdnet-fullstack/skills/vue-best-practices/references/sfc.md
  { printf '%s\n\n' '# SFC 大型组件拆分（行数上限与四步拆分法）'
    printf '%s\n\n' '> ThirdNet 自有规范。原先并入内置的 `vue-best-practices` 副本；该技能改为插件市场引用后迁回本文件，ThirdNet 工程的行数上限以本文件为准。'
    sed -n '312,399p' "$src"; } > "$f"
  ```

- [ ] **Step 2: 校验迁入结果**

  ```bash
  f=plugins/thirdnet-fullstack/skills/frontend-workflow/references/sfc-large-component-refactoring.md
  grep -c -E '^## SFC 行数上限与大型组件拆分$|^### (强制行数上限|诊断|四步拆分法|feature folder 目录结构|常见反模式|拆分检查清单)' $f; wc -l < $f; grep -c '](' $f
  ```

  Expected: 依次输出 `7`、`92`、`0`（7 个标题、92 行、无链接）。最后一条计数为 0 时 grep 的退出码是 1，属正常。

- [ ] **Step 3: `admin-template-setup` 加两条原则，两个技能升版本**

  在 `P/skills/admin-template-setup/SKILL.md` 第 26 行（以「这条规则的目的是保证模板升级时不会与用户定制代码冲突。」结尾）之后插入：

  ```markdown
  - **CRUD 页面采用单文件模式**——`src/views/{module}/index.vue` 配 `useCrudTable` / `PaginationBar` / `validators` 即为一个完整模块，不强制按组件拆分。外部技能 `vue-best-practices` 的组件拆分建议不适用于模板 CRUD 页，只适用于非模板项目、复杂自研页面与大型组件重构（ThirdNet 的 SFC 行数上限见 `frontend-workflow` 的 `sfc-large-component-refactoring.md`）
  - **CRUD 页筛选状态不入 URL**——由 `useCrudTable` 的 `defaultQuery` 内存管理；外部技能 `vue-pinia-best-practices` 的 URL 筛选建议不适用于 CRUD 页
  ```

  版本号：`admin-template-setup/SKILL.md:12` 的 `"1.4.0"` → `"1.5.0"`；`frontend-workflow/SKILL.md:10` 的 `"2.8.0"` → `"2.9.0"`。

- [ ] **Step 4: 回归**

  Run: `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs 2>&1 | tail -8; node scripts/check-layout.mjs | tail -3`
  Expected: `pass 17` / `fail 0`；「插件布局检查全部通过」。

- [ ] **Step 5: Commit**

  ```bash
  git add docs/ plugins/thirdnet-fullstack/skills/frontend-workflow plugins/thirdnet-fullstack/skills/admin-template-setup
  git commit -m "$(cat <<'EOF'
  thirdnet-fullstack ThirdNet 约定迁回自有技能：SFC 行数上限与大型组件拆分迁回 frontend-workflow 的 sfc-large-component-refactoring.md，Admin CRUD 单文件模式与筛选不入 URL 写进 admin-template-setup 核心原则（frontend-workflow 2.9.0、admin-template-setup 1.5.0）；随带入库外部技能引用的设计文档与实施计划

  Co-Authored-By: Claude Code <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 2: frontend-workflow 成为外部技能的入口

**Files:**
- Modify: `P/skills/frontend-workflow/SKILL.md:47`、`:77`、`:93`、`:95`、`:96`、`:107`、`:108`、`:109` 之后（新增两节）、`:115` 之前（检查清单首项）、`:247`

**Interfaces:**
- Consumes: Task 1 的 `sfc-large-component-refactoring.md`。
- Produces: 两个章节标题，后续任务按名引用——「外部技能依赖检查」（6 个技能来源表 + 完整安装命令，全文权威出处）、「ThirdNet 覆盖约定」（6 行表）。

- [ ] **Step 1: 旧调用名改裸名，两行按需技能补条件**

  | 行 | 改动 |
  |----|------|
  | 47 | 句末加「；调用前先完成下文「外部技能依赖检查」」 |
  | 77 | 括号内改为「本插件自有技能：裸名或 `thirdnet-fullstack:` 前缀名；外部技能：裸名或其所属插件的 `插件名:` 前缀名」 |
  | 93 / 95 / 96 | 技能列的 `thirdnet-fullstack:vue-best-practices` 等全名依次改为 `vue-best-practices`（外部）、`vue-pinia-best-practices`（外部）、`vue-router-best-practices`（外部） |
  | 98 | `thirdnet-fullstack:frontend-design` | `frontend-design`（外部） |
  | 107 | 技能列改为 `create-adaptable-composable`（外部；`MaybeRef` / `MaybeRefOrGetter` 直接从 `'vue'` 导入，不自定义副本） |
  | 108 | 场景列改为「JSX（仅模板语法无法表达的动态渲染，如按 schema 生成列/表单；默认 SFC）」；技能列改为 `vue-jsx-best-practices`（外部；先加载 `vue-best-practices`） |

- [ ] **Step 2: 在「按需技能」表之后、「### 技能调用检查清单」之前插入两节**

````markdown
### 外部技能依赖检查（编码前必做）

本插件不内置通用 Vue 规范与设计方向技能，它们由外部插件市场提供（清单条目见仓库根 `.claude-plugin/marketplace.json`）：

| 技能 | 来源 |
| ---- | ---- |
| `vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable` | [vuejs-ai/skills](https://github.com/vuejs-ai/skills) |
| `frontend-design` | [anthropics/skills](https://github.com/anthropics/skills) 的 `skills/frontend-design` |

编写任何前端代码前，先在当前可用技能列表里确认这 6 个技能都存在（调用名是 `插件名:技能名`，如 `vue-best-practices:vue-best-practices`；任意 `插件名:` 前缀均可，裸名也可）。**任一缺失：停止，不写代码，不用模型自身知识代替**，向用户给出安装命令后等待（ZCode 等其他环境用其等价的插件安装入口）：

```text
/plugin marketplace update thirdnet-plugins
/plugin install vue-best-practices@thirdnet-plugins
/plugin install vue-pinia-best-practices@thirdnet-plugins
/plugin install vue-router-best-practices@thirdnet-plugins
/plugin install vue-jsx-best-practices@thirdnet-plugins
/plugin install create-adaptable-composable@thirdnet-plugins
/plugin install frontend-design@thirdnet-plugins
```

安装后须重启会话。备选：`/plugin marketplace add vuejs-ai/skills` 后 `/plugin install vue-skills-bundle@vue-skills` 一次装齐前 5 个（会多装 3 个技能）；已装官方 `frontend-design@claude-plugins-official` 的机器不必重复安装。

### ThirdNet 覆盖约定

外部技能的内容随上游更新，本仓库不修改。下表是 ThirdNet 对它们的适用范围约定，**冲突时以本表为准**：

| 外部技能 | ThirdNet 约定 | 权威出处 |
| -------- | ------------- | -------- |
| `vue-best-practices` | ① Admin 模板 CRUD 页以单文件模式（`src/views/{module}/index.vue` + `useCrudTable`）为准，其组件拆分建议不强制适用于模板 CRUD 页；拆分适用于非模板项目、复杂自研页面与大型组件重构。② SFC 行数硬上限继续有效：`.vue` > 300 行、`<script setup>` > 200 行、`<template>` > 150 行、`<style scoped>` > 100 行必须重构。③ 小程序模板锁定 Vue 3.4：不用 `useTemplateRef`、`useId`、响应式 props 解构 | ① `admin-template-setup`「核心原则」；② [sfc-large-component-refactoring](references/sfc-large-component-refactoring.md)；③ `uniapp-template-setup` |
| `vue-pinia-best-practices` | Web 用 Pinia 3.x，小程序用 Pinia 2.x（不用 Pinia 3 专属用法）；Admin CRUD 页筛选由 `useCrudTable` 的 `defaultQuery` 内存管理，不入 URL | 本文「模板文件索引与技术栈」；`admin-template-setup` |
| `vue-router-best-practices` | 仅 Web 工程；小程序禁止 vue-router（`pages.json` + `uni.navigateTo` 等）；无 `src/router/` 时跳过 | 本文「小程序路由例外」 |
| `vue-jsx-best-practices` | 默认 SFC；仅模板语法无法表达的动态渲染才用 `.tsx`，且先加载 `vue-best-practices` | 本文「按需技能」 |
| `create-adaptable-composable` | `MaybeRef` / `MaybeRefOrGetter` 直接从 `'vue'` 导入（Vue 3.3+ 内置），不自定义类型副本 | 本文「按需技能」 |
| `frontend-design` | 仅作创意探索参考。Web 落地视觉以 `design-apple` 为强制规范，小程序以模板 `--tn-*` token 为准；偏离须记录在页面 spec 并经用户确认。主要适用于 C 端营销页、官网、海报等创意场景 | `design-apple`「何时使用」；`uniapp-template-setup` |
````

- [ ] **Step 3: 检查清单与错误处理**

  在「技能调用检查清单」第一项（`- [ ] 涉及 .vue / .ts 文件 → …`）之前插入一行：

  ```markdown
  - [ ] 6 个外部技能都在可用技能列表里（缺失 → 停止并提示安装，见「外部技能依赖检查」）
  ```

  第 247 行改为：

  ```markdown
  | 技能文档不存在（含外部技能未安装） | 停止，提示用户检查技能插件安装；外部技能给出 `/plugin install <技能名>@thirdnet-plugins` |
  ```

- [ ] **Step 4: 校验**

  ```bash
  f=plugins/thirdnet-fullstack/skills/frontend-workflow/SKILL.md
  grep -c -E '^### (外部技能依赖检查|ThirdNet 覆盖约定)' $f; grep -c -E 'thirdnet-fullstack:(vue-best-practices|vue-pinia-best-practices|vue-router-best-practices|vue-jsx-best-practices|create-adaptable-composable|frontend-design)' $f; grep -c '/plugin install' $f
  ```

  Expected: `2`、`0`、`8`（6 行安装命令 + 备选一句 + 错误处理表 1 行）。

- [ ] **Step 5: Commit**

  ```bash
  git add plugins/thirdnet-fullstack/skills/frontend-workflow/SKILL.md
  git commit -m "$(cat <<'EOF'
  thirdnet-fullstack frontend-workflow 增加「外部技能依赖检查」与「ThirdNet 覆盖约定」：编码前检验 6 个外部技能是否已安装（缺失即停并给安装命令），ThirdNet 对外部技能的适用范围约定集中成表；路由表、按需技能与检查清单里的外部技能改用裸名

  Co-Authored-By: Claude Code <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 3: 合规门识别外部调用名

**Files:**
- Modify: `P/hooks/skill-gate.test.mjs`（辅助函数、2 处既有夹具、新增 6 个用例）
- Modify: `P/hooks/skill-gate.mjs:7`（头注释）、`:115`（`has`）、`--pre` 的阻断原因、文件末尾导出
- Modify: `P/hooks/hooks.json`（`description`、Read 钩子的阻断原因）

**Interfaces:**
- Produces: `export const EXTERNAL_SKILLS: Set<string>`（Global Constraints 的 6 个名字）；`export function has(called: Set<string>, name: string): boolean`。Task 4 的 `check-layout.mjs` 导入 `EXTERNAL_SKILLS`。

- [ ] **Step 1: 写会失败的测试**

  在 `runPost` 之后加两个模块级辅助函数，并把第 125–127 行的局部 `skillCall` 删掉（原用例改用模块级的）：

  ```js
  // 以钩子的真实调用方式跑一次 --pre，返回 { status, out, reason }（Edit 不触发新建页面的任一技能组）
  function runPre(cwd, file_path, transcript, tool_name = 'Write') {
    const r = spawnSync(process.execPath, [HOOK, '--pre'], {
      input: JSON.stringify({ tool_name, cwd, tool_input: { file_path }, transcript_path: transcript }),
      encoding: 'utf8',
    })
    const out = r.stdout.trim()
    return { status: r.status, out, reason: out ? JSON.parse(out).reason : '' }
  }

  // 一行可被钩子识别的 Skill 调用记录
  const skillCall = name => JSON.stringify({ type: 'assistant', message: { content: [
    { type: 'tool_use', name: 'Skill', input: { skill: name } },
  ] } }) + '\n'
  ```

  导入列表加 `has`。第 72–77 行用例改为同时覆盖外部全名与裸名：

  ```js
  test('能识别 Skill 调用（裸名与前缀名）', (t) => {
    const file = tempTranscript(t, JSON.stringify({ type: 'assistant', message: { content: [
      { type: 'tool_use', name: 'Skill', input: { skill: 'vue-best-practices:vue-best-practices' } },
      { type: 'tool_use', name: 'Skill', input: { skill: 'api-typescript-spec' } },
    ] } }) + '\n')
    const called = collectSkillCalls(file)
    assert.ok(called.has('vue-best-practices:vue-best-practices'))
    assert.ok(called.has('api-typescript-spec'))
  })
  ```

  第 138 行的 `skillCall('thirdnet-fullstack:vue-best-practices')` 改为 `skillCall('vue-best-practices:vue-best-practices')`。文件末尾追加：

  ```js
  // ---- 外部技能调用名（技能由外部插件提供后，调用名为 `插件名:技能名`）----

  test('has()：自有技能只认裸名与 thirdnet-fullstack: 前缀，外部技能认裸名与任意其他插件前缀', () => {
    assert.equal(has(new Set(['net-api-developer']), 'net-api-developer'), true)
    assert.equal(has(new Set(['thirdnet-fullstack:admin-template-setup']), 'admin-template-setup'), true)
    assert.equal(has(new Set(['foo:admin-template-setup']), 'admin-template-setup'), false)

    const ext = new Set([
      'vue-best-practices', 'vue-best-practices:vue-best-practices', 'vue-skills-bundle:vue-pinia-best-practices',
      'frontend-design:frontend-design',
    ])
    assert.equal(has(ext, 'vue-best-practices'), true)
    assert.equal(has(ext, 'vue-pinia-best-practices'), true)
    assert.equal(has(ext, 'frontend-design'), true)
    assert.equal(has(ext, 'vue-router-best-practices'), false)

    // 已失效的旧名：按它调用会失败，失败记录不算已加载
    assert.equal(has(new Set(['thirdnet-fullstack:vue-best-practices']), 'vue-best-practices'), false)
    assert.equal(has(new Set(['thirdnet-fullstack:frontend-design']), 'frontend-design'), false)
    // 先按旧名失败、再按正确名成功 → 放行
    assert.equal(has(new Set(['thirdnet-fullstack:vue-best-practices', 'vue-best-practices:vue-best-practices']), 'vue-best-practices'), true)
  })

  test('--pre 端到端：外部技能带插件前缀的调用名放行（单独安装与合集安装）', (t) => {
    for (const name of ['vue-best-practices:vue-best-practices', 'vue-skills-bundle:vue-best-practices']) {
      const dir = slash(tempDir(t, 'gate-ext-'))
      const transcript = path.join(dir, 'transcript.jsonl')
      t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
      fs.writeFileSync(transcript, skillCall(name))
      const r = runPre(dir, 'x/frontend/web/src/a.vue', transcript, 'Edit')
      assert.equal(r.status, 0, name + ' 应放行：' + r.out)
    }
  })

  test('--pre 端到端：frontend-design 的外部调用名满足新建页面的任一技能组', (t) => {
    const dir = slash(tempDir(t, 'gate-ext-fd-'))
    const transcript = path.join(dir, 'transcript.jsonl')
    t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
    fs.writeFileSync(transcript, skillCall('vue-best-practices:vue-best-practices') + skillCall('frontend-design:frontend-design'))
    const r = runPre(dir, 'x/frontend/web/src/views/notice/index.vue', transcript)
    assert.equal(r.status, 0, r.out)
  })

  test('--pre 端到端：自有技能不因陌生插件前缀放行，且任一技能组未满足时阻断原因带安装命令', (t) => {
    const dir = slash(tempDir(t, 'gate-own-'))
    const transcript = path.join(dir, 'transcript.jsonl')
    t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
    fs.writeFileSync(transcript, skillCall('vue-best-practices:vue-best-practices') + skillCall('foo:admin-template-setup'))
    const r = runPre(dir, 'x/frontend/web/src/views/notice/index.vue', transcript)
    assert.equal(r.status, 2)
    assert.ok(r.reason.includes('admin-template-setup'))
    assert.ok(r.reason.includes('/plugin install'))
    assert.ok(r.reason.includes('@thirdnet-plugins'))
  })

  test('--pre 端到端：外部技能未加载时阻断并给出安装命令', (t) => {
    const dir = slash(tempDir(t, 'gate-hint-'))
    const transcript = path.join(dir, 'transcript.jsonl')
    t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
    fs.writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: '改个页面' } }) + '\n')
    const r = runPre(dir, 'x/frontend/web/src/a.vue', transcript, 'Edit')
    assert.equal(r.status, 2)
    assert.ok(r.reason.includes('/plugin install'))
    assert.ok(r.reason.includes('@thirdnet-plugins'))
  })

  test('--pre 端到端：旧名 thirdnet-fullstack: 前缀的外部技能视为未加载，仍阻断', (t) => {
    const dir = slash(tempDir(t, 'gate-old-'))
    const transcript = path.join(dir, 'transcript.jsonl')
    t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
    fs.writeFileSync(transcript, skillCall('thirdnet-fullstack:vue-best-practices'))
    const r = runPre(dir, 'x/frontend/web/src/a.vue', transcript, 'Edit')
    assert.equal(r.status, 2)
    assert.ok(r.reason.includes('/plugin install'))
  })
  ```

- [ ] **Step 2: 跑测试，确认失败**

  Run: `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs 2>&1 | tail -12`
  Expected: FAIL——导入 `has` 失败（`does not provide an export named 'has'`）。

- [ ] **Step 3: 实现**

  在 `P/hooks/skill-gate.mjs` 第 115 行原 `const has = …` 的位置放名单、函数与提示常量。`has` 的函数体由 Step 1 的矩阵用例唯一确定；`EXTERNAL_HINT` 的文字是 Spec 固定的，原样使用：

  ```js
  // 外部技能：不在本插件内，由外部插件市场提供（条目见仓库根 .claude-plugin/marketplace.json）。
  // 调用名形如 `插件名:技能名`——单独安装为 `vue-best-practices:vue-best-practices`，
  // 装上游合集则为 `vue-skills-bundle:vue-best-practices`。
  const EXTERNAL_SKILLS = new Set([
    'vue-best-practices', 'vue-pinia-best-practices', 'vue-router-best-practices',
    'vue-jsx-best-practices', 'create-adaptable-composable', 'frontend-design',
  ]);

  function has(called, name) { /* 让 Step 1 的矩阵用例通过 */ }

  // 缺失项（含「任一技能组」的成员）里有外部技能时，追加到阻断原因
  const EXTERNAL_HINT = '其中外部技能由插件市场提供，调用名为 `插件名:技能名`。若可用技能列表里没有它，说明尚未安装：先执行 `/plugin install <技能名>@thirdnet-plugins` 并重启会话，不要凭模型自身知识代替。';
  ```

  `--pre` 分支的阻断原因做两处改动：括号里的「裸名或 thirdnet-fullstack: 前缀名均可」改为「裸名或所属插件的 `插件名:技能名` 前缀名均可」；在「（提示）」之后、「。请先调用对应 Skill 工具」之前，当 `missing` 里有外部技能（字符串项在名单内，或 `anyOf` 组含名单内成员）时插入 `EXTERNAL_HINT`。

  文件末尾的导出加 `has`、`EXTERNAL_SKILLS`。第 7 行头注释的「裸名与 thirdnet-fullstack: 前缀名视为同一技能」之后补一句：「外部技能（`EXTERNAL_SKILLS`）另认任意 `插件名:` 前缀，唯独不认已失效的 `thirdnet-fullstack:` 旧名」。

- [ ] **Step 4: 跑测试，确认通过**

  Run: `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs 2>&1 | tail -8`
  Expected: `tests 23`、`pass 23`、`fail 0`。

- [ ] **Step 5: `hooks.json` 两处文字**

  - `description` 末尾（句号前）加：「外部技能（vue-best-practices 等 6 个，见 marketplace.json 外部条目）接受任意 `插件名:` 前缀，不认已失效的 `thirdnet-fullstack:` 旧名」。
  - Read 钩子里的「（裸名或 thirdnet-fullstack: 前缀名均可）」改为「（裸名或所属插件的 插件名:技能名 前缀名均可）」——这一处在 shell 双引号内，不加反引号。

  Run: `node scripts/check-layout.mjs | head -3`
  Expected: `OK   thirdnet-fullstack: hooks/hooks.json 位于插件根且合法`。

- [ ] **Step 6: Commit**

  ```bash
  git add plugins/thirdnet-fullstack/hooks
  git commit -m "$(cat <<'EOF'
  thirdnet-fullstack 合规门识别外部技能调用名：EXTERNAL_SKILLS 六个外部技能接受任意插件前缀、不认已失效的 thirdnet-fullstack: 旧名，阻断原因带安装命令（钩子用例 17→23）

  Co-Authored-By: Claude Code <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 4: 清单登记外部条目、删除副本、发版断言

**Files:**
- Modify: `scripts/check-layout.mjs`（顶部导入；末尾 `if (fail)` 之前加断言）
- Modify: `.claude-plugin/marketplace.json`（`webapp-testing` 条目之后加 6 条；`thirdnet-fullstack` 条目的 `description`）
- Delete: `P/skills/` 下名单里 6 个技能的目录（43 个文件）

**Interfaces:**
- Consumes: Task 3 的 `EXTERNAL_SKILLS`。
- Produces: marketplace 里 6 个外部条目，条目名等于技能名（决定调用命名空间）；Task 6 改 `version` 与顶层 `metadata.version`，Task 8 做安装验证。

- [ ] **Step 1: 先写发版断言**

  `scripts/check-layout.mjs` 顶部加 `import { EXTERNAL_SKILLS } from '../plugins/thirdnet-fullstack/hooks/skill-gate.mjs';`，在末尾 `if (fail)` 之前加：

  ```js
  // ---- 外部技能一致性断言：合规门放行的外部技能名单 ↔ marketplace 外部条目 ↔ 插件内无残留副本 ----
  for (const name of EXTERNAL_SKILLS) {
    const entry = (marketplace.plugins || []).find(p => p.name === name && p.source && typeof p.source === 'object');
    if (!entry) { console.error(`FAIL 外部技能 ${name}: marketplace.json 没有对应的外部条目（source 须为对象形式），/plugin install ${name}@thirdnet-plugins 会失败`); fail++; }
    if (fs.existsSync(path.join(repoRoot, 'plugins/thirdnet-fullstack/skills', name))) { console.error(`FAIL 外部技能 ${name}: plugins/thirdnet-fullstack/skills/ 下仍有内置副本，应已删除`); fail++; }
  }
  console.log(`OK   外部技能名单: ${[...EXTERNAL_SKILLS].join(' / ')}`);
  ```

- [ ] **Step 2: 运行，确认失败**

  Run: `node scripts/check-layout.mjs 2>&1 | grep -c '^FAIL'`
  Expected: `12`（6 个「没有对应的外部条目」+ 6 个「仍有内置副本」）。

- [ ] **Step 3: 加 6 个清单条目**

  `description` 取自 2026-11-28 的上游清单；实施时若上游已变，以上游为准。前 5 条同构，第 1 条：

  ```json
  {
    "name": "vue-best-practices",
    "description": "A collection of best practices and tips for developing applications using Vue.js. MUST be used when developing, refactoring, or reviewing Vue.js and Nuxt tasks.",
    "author": { "name": "vuejs-ai", "url": "https://github.com/vuejs-ai" },
    "category": "development",
    "strict": false,
    "source": { "source": "url", "url": "https://github.com/vuejs-ai/skills.git", "ref": "main" },
    "homepage": "https://github.com/vuejs-ai/skills"
  }
  ```

  其余 4 条只有 `name` 与 `description` 不同：

  | name | description |
  |------|-------------|
  | `vue-pinia-best-practices` | Pinia stores, state management patterns, store setup, and reactivity with stores. |
  | `vue-router-best-practices` | Vue Router 4 patterns, navigation guards, route params, and route-component lifecycle interactions. |
  | `vue-jsx-best-practices` | JSX syntax in Vue (e.g., class vs className, JSX plugin config). |
  | `create-adaptable-composable` | Create a library-grade Vue composable that accepts maybe-reactive inputs (MaybeRef / MaybeRefOrGetter) so callers can pass a plain value, ref, or getter. Normalize inputs with toValue()/toRef() inside reactive effects (watch/watchEffect) to keep behavior predictable and reactive. Use this skill when user asks for creating adaptable or reusable composables. |

  第 6 条与 `webapp-testing` 条目同构：

  ```json
  {
    "name": "frontend-design",
    "description": "Guidance for distinctive, intentional visual design when building new UI or reshaping an existing one. Helps with aesthetic direction, typography, and making choices that don't read as templated defaults.",
    "author": { "name": "Anthropic", "url": "https://github.com/anthropics" },
    "category": "development",
    "strict": false,
    "source": { "source": "git-subdir", "url": "https://github.com/anthropics/skills.git", "path": "skills/frontend-design", "ref": "main" },
    "skills": ["./"],
    "homepage": "https://github.com/anthropics/skills/tree/main/skills/frontend-design"
  }
  ```

  `thirdnet-fullstack` 条目的 `description` 改为下面这句（`version` 留到 Task 6）：

  ```text
  ThirdNet 全栈开发插件：.NET 10 后端 + Vue 3 前端 + 协调/全栈审查/E2E 测试/文档交付/模板升级/原型同步/MCP 装配/文档转换/Token 统计分析等 24 个自有技能，统一 thirdnet-fullstack: 命名空间；另经插件市场引用 6 个外部技能（Vue/Pinia/Router/JSX 最佳实践、Composable 设计、frontend-design），须先安装；含前后端开发子代理（backend-developer / frontend-developer）与技能合规（含技能正文 Read 拦截、Skill 重复调用守卫）、文档门、全栈审查收尾等钩子。
  ```

- [ ] **Step 4: 删除六个副本**

  ```bash
  git rm -r -q plugins/thirdnet-fullstack/skills/{vue-best-practices,vue-pinia-best-practices,vue-router-best-practices,vue-jsx-best-practices,create-adaptable-composable,frontend-design}
  git ls-files plugins/thirdnet-fullstack/skills | cut -d/ -f4 | sort -u | wc -l
  ```

  Expected: `24`。

- [ ] **Step 5: 运行，确认通过；再做一次反向验证**

  Run: `node scripts/check-layout.mjs 2>&1 | tail -4`
  Expected: 含 `OK   外部技能名单: vue-best-practices / … / frontend-design` 与「插件布局检查全部通过」。

  反向验证（Review Focus 第 5 条）：临时把 `vue-best-practices` 条目的 `source` 改成字符串 `"./x"`，再运行 → 出现 `FAIL 外部技能 vue-best-practices: marketplace.json 没有对应的外部条目` 且退出码 1；改回后再运行 → 通过。

- [ ] **Step 6: 回归并提交**

  Run: `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs 2>&1 | tail -8`
  Expected: `pass 23` / `fail 0`。

  ```bash
  git add -A .claude-plugin/marketplace.json scripts/check-layout.mjs plugins/thirdnet-fullstack/skills
  git commit -m "$(cat <<'EOF'
  thirdnet-fullstack 清单登记 6 个外部技能条目并删除内置副本（技能数 30→24）：vuejs-ai 五个按仓库根 URL source 引用（上游无 plugin.json，带 strict:false），frontend-design 按 git-subdir 引用 anthropics/skills；check-layout 增加外部技能名单一致性断言（名单 ↔ 清单条目 ↔ 无残留副本）

  Co-Authored-By: Claude Code <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 5: 流程技能接线

**Files:**
- Modify: `P/skills/thirdnet-fullstack/SKILL.md:29`、`:88` 之后、`:115`、`:150`、`:207`
- Modify: `P/agents/frontend-developer.md:29`、`:31`、`:32` 之后
- Modify: `P/skills/fullstack-review/SKILL.md:12`、`:120-121`；`P/skills/fullstack-review/references/report-format.md:179-181`
- Modify: `P/skills/thirdnet-digital-twin/SKILL.md:11`、`:50`；`P/skills/thirdnet-digital-twin/CHANGELOG.md:5` 之后

**Interfaces:**
- Consumes: Task 2 的两个章节名「外部技能依赖检查」「ThirdNet 覆盖约定」，按名引用。
- Produces: 无（本任务只改文字）。

- [ ] **Step 1: 协调技能 `thirdnet-fullstack/SKILL.md`**

  第 29 行「前端技能」拆成两行：

  ```markdown
  - **前端技能（本插件自有）**：`frontend-workflow`、`api-typescript-spec`、`admin-template-setup`、`uniapp-template-setup`、`vue-enum-dict`、`design-apple`
  - **前端技能（外部插件提供，使用前须安装）**：`vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`、`frontend-design`——来源、安装命令与缺失时的处理见 `frontend-workflow`「外部技能依赖检查」
  ```

  「派发前必须留在主上下文的工作」列表（第 86–88 行）加第 4 项：

  ```markdown
  4. **外部技能安装检查**（派发前端任务前）——在可用技能列表里确认上面 6 个外部前端技能都在；任一缺失则停止，告知用户安装命令（`/plugin install <技能名>@thirdnet-plugins`），不派发、不编码
  ```

  其余三处：

  | 行 | 现有片段 | 改为 |
  |----|----------|------|
  | 115 | `` +thirdnet-fullstack:vue-best-practices 产出 `` | `` + vue-best-practices（外部技能，调用名带插件前缀，如 `vue-best-practices:vue-best-practices`）产出 `` |
  | 150 | `` `thirdnet-fullstack:vue-best-practices` 等 `` | `` `vue-best-practices`（外部）等 `` |
  | 207 | `` + `thirdnet-fullstack:vue-best-practices` `` | `` + `vue-best-practices`（外部） `` |

- [ ] **Step 2: 子代理 `agents/frontend-developer.md`**

  第 29、31 行替换，第 32 行之后加一段：

  ```markdown
  - `vue-best-practices`（外部技能）—— 涉及 `.vue` / `.ts` / `.tsx` 文件时
  ```

  ```markdown
  - `frontend-design`（外部技能）—— 涉及页面/组件视觉设计风格（新建 `.vue` 页面时钩子强制要求，必查）。ThirdNet 工程的落地视觉仍以 `design-apple`（Web）或模板 `--tn-*` token（小程序）为准，见 `frontend-workflow`「ThirdNet 覆盖约定」
  ```

  ```markdown
  > 标注「外部技能」的技能与上一行里的 `vue-pinia-best-practices` / `vue-router-best-practices` / `create-adaptable-composable` / `vue-jsx-best-practices` 都由外部插件提供，不在本插件内：用裸名或任意 `插件名:` 前缀调用（如 `vue-best-practices:vue-best-practices`）。**任一外部技能不在可用技能列表里 → 停止，不写代码，不用自身知识代替，向父代理回报缺失清单**（安装命令见 `frontend-workflow`「外部技能依赖检查」）。
  ```

- [ ] **Step 3: `fullstack-review`**

  - `SKILL.md:12` 的 `"1.4.0"` → `"1.5.0"`。
  - 删除第 120 行（「`vue-jsx-best-practices` 用单数 `reference/` 目录」），第 121 行的编号 `6.` 改 `5.`。
  - `report-format.md` 第 179–181 行改为：

    ```markdown
    0. 先确认 6 个外部前端技能（`vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`、`frontend-design`）在可用技能列表里；**任一缺失：不得给出「通过」结论**，在报告开头写明哪些规则源无法核对并附安装命令（`/plugin install <技能名>@thirdnet-plugins`，清单见 `frontend-workflow`「外部技能依赖检查」）。
    1. 先通过 Skill 工具调用 thirdnet-fullstack:api-typescript-spec、vue-best-practices、
       thirdnet-fullstack:admin-template-setup、thirdnet-fullstack:vue-enum-dict 读取规范；
       调用 thirdnet-fullstack:frontend-workflow 读取「开发完成校验」。
    ```

- [ ] **Step 4: `thirdnet-digital-twin`**

  - `SKILL.md:11` 的 `"2.33.0"` → `"2.33.1"`。
  - 第 50 行改为：

    ```markdown
    > 首次 Write `src/` 下任何文件前，先通过 Skill 工具调用 `vue-best-practices` 与 `thirdnet-fullstack:api-typescript-spec`（新建 `.vue` 组件另需 `frontend-design`），满足本插件 PreToolUse 钩子的技能强制要求。`vue-best-practices` 与 `frontend-design` 由外部插件提供（调用名带 `插件名:` 前缀，如 `vue-best-practices:vue-best-practices`）；可用技能列表里没有时停止并提示用户安装（`/plugin install <技能名>@thirdnet-plugins`），不要凭自身知识代替。
    ```

  - `CHANGELOG.md` 的 `---` 之后加一条 `## v2.33.1（<实施日期>）`，一段话：「`vue-best-practices` / `frontend-design` 改为外部插件技能后，技能调用名与缺失时的处理说明同步更新；生成逻辑不变。」

- [ ] **Step 5: 校验**

  ```bash
  git grep -n -E 'thirdnet-fullstack:(vue-best-practices|vue-pinia-best-practices|vue-router-best-practices|vue-jsx-best-practices|create-adaptable-composable|frontend-design)' -- plugins/thirdnet-fullstack/skills/thirdnet-fullstack plugins/thirdnet-fullstack/agents plugins/thirdnet-fullstack/skills/fullstack-review plugins/thirdnet-fullstack/skills/thirdnet-digital-twin/SKILL.md
  ```

  Expected: 无输出。

- [ ] **Step 6: Commit**

  ```bash
  git add plugins/thirdnet-fullstack/skills/thirdnet-fullstack plugins/thirdnet-fullstack/agents plugins/thirdnet-fullstack/skills/fullstack-review plugins/thirdnet-fullstack/skills/thirdnet-digital-twin
  git commit -m "$(cat <<'EOF'
  thirdnet-fullstack 流程技能接线外部技能：协调技能、frontend-developer 子代理、fullstack-review、thirdnet-digital-twin 的外部技能改裸名并加安装检验（缺失即停并给安装命令；审查缺失时不得给出通过结论）（fullstack-review 1.5.0、thirdnet-digital-twin 2.33.1）

  Co-Authored-By: Claude Code <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 6: 版本 3.0.0 与 CHANGELOG

**Files:**
- Modify: `P/.claude-plugin/plugin.json:3-4`
- Modify: `.claude-plugin/marketplace.json:9`（顶层 `metadata.version`）与 `thirdnet-fullstack` 条目的 `version`
- Modify: `P/skills/thirdnet-fullstack/SKILL.md:12`
- Modify: `P/README.md:7`
- Modify: `CLAUDE.md:12`（只改括号里的版本）
- Modify: `P/.claude-plugin/CHANGELOG.md:3` 之前（新条目）

- [ ] **Step 1: 五处版本与清单顶层版本**

  `plugin.json` 的 `version` → `"3.0.0"`，`description` 改为 Task 4 Step 3 给出的那句话（与清单条目一致）。`marketplace.json`：顶层 `0.88.0` → `0.89.0`，`thirdnet-fullstack` 条目 `version` → `"3.0.0"`。协调技能 frontmatter 的 `version: "2.56.0"` → `version: "3.0.0"`。`P/README.md:7` 的「2.56.0 … v0.88.0」改为「3.0.0 … v0.89.0」。根 `CLAUDE.md:12` 的「（v2.56.0）」改为「（v3.0.0）」。

- [ ] **Step 2: 发版断言**

  Run: `node scripts/check-layout.mjs | tail -3`
  Expected: `OK   版本同步: thirdnet-fullstack 3.0.0（…）` 与「插件布局检查全部通过」。

- [ ] **Step 3: CHANGELOG 新条目**

  在文件头 `# Changelog` 之后插入 `## 3.0.0 - <实施日期>`，沿用现有条目的分节风格，内容要点依次为：

  - **升级须知**（放在最前）：① 升级后须安装 6 个外部技能（列出 `/plugin install …@thirdnet-plugins` 六行），否则前端写入被合规门拦截、流程技能编码前停下；② 旧调用名 `thirdnet-fullstack:vue-best-practices` 等 6 个失效，按旧名调用不会让合规门放行；③ 内容随上游变化的要点——`vue-best-practices` 19.x 不再要求「CRUD 至少拆 4 组件」，`frontend-design` 换成新版设计流程，`create-adaptable-composable` 回到上游写法。
  - **Removed**：6 个第三方技能副本（43 个文件）及理由各一句——副本滞后（`vue-best-practices` 上游 19.1.0 对本地 18.2.0、`frontend-design` 上游整篇重写）、副本里混有 ThirdNet 约定、许可归属瑕疵（`frontend-design` 上游 Apache-2.0 而副本改成 MIT）。
  - **Changed**：合规门（Task 3）、`frontend-workflow`（2.8.0 → 2.9.0）、`admin-template-setup`（1.4.0 → 1.5.0）、`fullstack-review`（1.4.0 → 1.5.0）、`thirdnet-digital-twin`（2.33.0 → 2.33.1）、协调技能与 `agents/frontend-developer.md`，各一句。
  - **Added**：marketplace 6 个外部条目（两种写法及理由）、`check-layout.mjs` 外部技能断言、钩子用例 17 → 23。
  - **版本同步**：五处 2.56.0 → 3.0.0；清单 0.88.0 → 0.89.0；技能数 30 → 24（另 6 个外部引用）。

- [ ] **Step 4: Commit**

  ```bash
  git add -A .claude-plugin plugins/thirdnet-fullstack/.claude-plugin plugins/thirdnet-fullstack/skills/thirdnet-fullstack plugins/thirdnet-fullstack/README.md CLAUDE.md
  git commit -m "$(cat <<'EOF'
  thirdnet-fullstack 版本 2.56.0→3.0.0：插件不再自包含，6 个第三方技能改为插件市场引用；CHANGELOG 增加升级须知（清单 0.88.0→0.89.0）

  Co-Authored-By: Claude Code <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 7: 文档同步

**Files:**
- Modify: `P/README.md:3`、`:5`、`:8`、`:16`、`:30-46`、`:99`、`:103-116`
- Modify: `README.md:9`、`:47-55`、`:64`
- Modify: `CLAUDE.md:12`、`:17`、`:20` 之后、`:26`、`:44`、`:46`、`:62`、`:64`、`:67`、`:75` 之后、`:83`、`:118` 之后
- Modify: `全栈开发手册.md:17` 之前（更新日志）、`:33`、`:99-100`、`:118-119`、`:122`、`:383`、`:413-428`

**Interfaces:**
- Consumes: Task 2 的章节名；Task 4 的安装命令与条目；Task 6 的版本号。
- Produces: 无。

- [ ] **Step 1: 插件 `P/README.md`**

  - 第 3 行去掉「（自包含）」。第 5 行改为：

    ```markdown
    是 ThirdNet 自有前后端开发技能的**唯一来源**：后端 .NET 微服务与 ThirdNet 前端工程规范收录于此，统一 `thirdnet-fullstack:` 命名空间；通用 Vue 规范与设计方向技能不内置，经插件市场引用 6 个外部技能（见下「外部技能（引用，6 个）」），安装本插件后需另行安装。
    ```

  - 第 8 行改为「- **许可**：MIT（仅指 ThirdNet 自有技能；外部技能沿用各自上游许可）」。第 16 行改为「## 技能清单（24 个自有 + 6 个外部引用）」。
  - 第 30–46 行（前端表与 ⭐ 注记）整体替换为：

    ````markdown
    ### 前端（6 个 · `Vue`）
    | 技能 | 用途 |
    |------|------|
    | `frontend-workflow` | 前端开发完整工作流与规范 |
    | `api-typescript-spec` | API 接口 TypeScript 全流程规范（策略工厂模式 `IXxxApi`） |
    | `admin-template-setup` | Admin 管理后台前端模板安装与 CRUD 页面开发 |
    | `uniapp-template-setup` | 小程序（uni-app）模板安装与页面开发（`create-thirdnet-uniapp`） |
    | `vue-enum-dict` | 前端枚举字典 / 自定义字典使用 |
    | `design-apple` | Apple 风格设计系统与 CSS/SCSS 规范 |

    ### 外部技能（引用，6 个 · 不随插件内置）

    经仓库根 `.claude-plugin/marketplace.json` 引用，安装本插件后须另行安装；流程技能会在前端编码前检验是否已安装。

    | 技能 | 用途 | 来源 |
    |------|------|------|
    | `vue-best-practices` | Vue 3 最佳实践（英文） | [vuejs-ai/skills](https://github.com/vuejs-ai/skills) |
    | `vue-pinia-best-practices` | Pinia 最佳实践（英文） | 同上 |
    | `vue-router-best-practices` | Vue Router 最佳实践（英文，仅 Web 工程） | 同上 |
    | `vue-jsx-best-practices` | Vue JSX 语法（英文） | 同上 |
    | `create-adaptable-composable` | 可适配 Composable 设计（英文） | 同上 |
    | `frontend-design` | 设计方向与创意风格决策（英文） | [anthropics/skills](https://github.com/anthropics/skills) |

    ```text
    /plugin marketplace update thirdnet-plugins
    /plugin install vue-best-practices@thirdnet-plugins
    /plugin install vue-pinia-best-practices@thirdnet-plugins
    /plugin install vue-router-best-practices@thirdnet-plugins
    /plugin install vue-jsx-best-practices@thirdnet-plugins
    /plugin install create-adaptable-composable@thirdnet-plugins
    /plugin install frontend-design@thirdnet-plugins
    ```

    外部技能内容随上游更新，本仓库不做修改；ThirdNet 对它们的适用范围约定见 `frontend-workflow` 的「ThirdNet 覆盖约定」。
    ````

  - 第 99 行的「裸名/`thirdnet-fullstack:` 前缀名均认」改为「裸名/所属插件的 `插件名:技能名` 前缀名均认；外部技能接受任意 `插件名:` 前缀，不认已失效的 `thirdnet-fullstack:` 旧名」。
  - 「安装」小节末尾加一句：「安装本插件后，还需安装它引用的 6 个外部技能（命令见「外部技能（引用，6 个）」）。」「前置条件」列表加一行：`- **外部技能**：需可访问 GitHub 安装 6 个外部插件`。

- [ ] **Step 2: 仓库根 `README.md`**

  第 9 行改为：

  ```markdown
  ThirdNet 全栈 Admin 开发插件，是 ThirdNet 自有前后端开发技能的**唯一来源**——后端 .NET 10 微服务、前端 Vue 3 工程规范与全栈协调技能一体，统一 `thirdnet-fullstack:` 命名空间；通用 Vue 规范与设计方向技能（`vue-best-practices` 等 6 个）不内置，经插件市场引用外部插件，须另行安装。
  ```

  - 第 64 行目录树注释里的「全栈开发插件（自包含，v2.2.0）」改为「全栈开发插件（v3.0.0）」。
  - 「安装」小节末尾加一段：

  ```markdown
  安装 `thirdnet-fullstack` 后，还需安装它引用的 6 个外部技能（从 3.0.0 起不再随插件内置）：`/plugin install vue-best-practices@thirdnet-plugins`，其余 `vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`、`frontend-design` 同样格式。未安装时编辑前端代码会被合规门拦截。
  ```

- [ ] **Step 3: 仓库根 `CLAUDE.md`**

  | 行 | 改动 |
  |----|------|
  | 12 | 注释改为「唯一的本地插件（v3.0.0）：24 个自有技能 + 引用 6 个外部技能」 |
  | 17 | 注释改为「24 个自有技能（见下「技能体系」）」 |
  | 20 之后 | 新增一段（见下） |
  | 26 | 改为「- **plugin**（`thirdnet-fullstack`）：ThirdNet 自有技能的唯一来源，统一 `thirdnet-fullstack:` 命名空间；通用 Vue 规范与设计方向技能不在其内，经 marketplace 引用外部插件（见上）。」 |
  | 44 | 括号内改为「自有技能认裸名与 `thirdnet-fullstack:` 前缀名；`vue-best-practices` 等 6 个外部技能认裸名与任意 `插件名:` 前缀，唯独不认已失效的 `thirdnet-fullstack:` 旧名——按旧名调用会失败，失败记录不算已加载；缺失外部技能时阻断原因带 `/plugin install <技能名>@thirdnet-plugins`」 |
  | 46 | 行末追加「。其中 `vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`frontend-design` 为外部技能」 |
  | 62 | 「五处一致。」之后加「另断言合规门的外部技能名单（`skill-gate.mjs` 的 `EXTERNAL_SKILLS`）在 marketplace.json 里都有外部条目，且 `skills/` 下无残留副本。」 |
  | 64 | 标题改为「## 技能体系（24 个自有技能，统一 thirdnet-fullstack: 命名空间；另有 6 个外部技能经插件市场引用）」 |
  | 67 | 改为「- **前端（6）**：`frontend-workflow`、`api-typescript-spec`（策略工厂 Real/Mock 切换）、`design-apple`、`admin-template-setup`、`uniapp-template-setup`（小程序模板安装与页面开发）、`vue-enum-dict`」 |
  | 75 之后 | 新增一行（见下） |
  | 83 | 注释改为「# 发版前：钩子位置 + 版本号五处同步 + 外部技能名单一致性」 |
  | 118 之后 | 新增「- 前端编码前确认 6 个外部技能已安装（未安装 → `/plugin install <技能名>@thirdnet-plugins`）。」 |

  第 20 行之后的新段：

  ```markdown
  thirdnet-fullstack 另引用 6 个外部技能（不在本仓库内，使用前须安装）：`vue-best-practices` / `vue-pinia-best-practices` / `vue-router-best-practices` / `vue-jsx-best-practices` / `create-adaptable-composable`（vuejs-ai/skills，按仓库根 URL source 引用并带 `strict: false`——上游仓库没有 `plugin.json`，若按名解析装不上则回退为 git-subdir）与 `frontend-design`（anthropics/skills 的 `skills/frontend-design`，git-subdir）。外部技能的调用名是 `插件名:技能名`（如 `vue-best-practices:vue-best-practices`）。ThirdNet 对外部技能的适用范围约定不写进上游内容，统一放在 `frontend-workflow` 的「ThirdNet 覆盖约定」表与各域自有技能里，冲突以自有技能为准。
  ```

  第 75 行之后的新行：

  ```markdown
  - **外部技能（6，引用不内置）**：`vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`（vuejs-ai/skills）、`frontend-design`（anthropics/skills）——流程技能在前端编码前检验其是否已安装（`frontend-workflow`「外部技能依赖检查」），缺失则停止并给出安装命令
  ```

- [ ] **Step 4: `全栈开发手册.md`**

  - 更新日志表首行之前加一行：`| <实施日期> | V2.2 | 第 4 章技能数 30 → 24（另有 6 个外部技能改为插件市场引用、不再内置）；2.3 插件安装补充外部技能安装步骤 |`
  - 第 33 行的「插件内置 30 个技能的分类速查」改为「插件内置 24 个自有技能（另引用 6 个外部技能）的分类速查」。
  - 方式一第 4 步之后加一步，原第 5 步顺延为第 6 步：

    ```markdown
    5. thirdnet-fullstack 3.0.0 起不再内置通用 Vue / 设计技能，还需在 **Plugins** 选项卡安装它引用的 6 个外部技能：vue-best-practices、vue-pinia-best-practices、vue-router-best-practices、vue-jsx-best-practices、create-adaptable-composable、frontend-design。
    ```

  - 方式二的命令块里，`claude plugin install thirdnet-fullstack@thirdnet-plugins --scope project …` 那行之后加 6 行，格式 `claude plugin install <技能名>@thirdnet-plugins   # 外部技能（3.0.0 起须另行安装）`。第 122 行句末加：「从 2.56.0 及更早版本升级到 3.0.0 后，同样要补装这 6 个外部技能（命令同方式二）。」
  - 第 383 行改为：

    ```markdown
    thirdnet-fullstack 插件内置 **24 个自有技能**（另有 6 个通用 Vue / 设计技能经插件市场引用，不内置，见 4.3），覆盖后端、前端、全栈协调、质量审查、E2E 测试、文档交付、Token 分析等完整开发链路，按下文分类列出。
    ```

  - 4.3 节引言改为「面向 Vue 3 前端开发，自有 6 个；另有 6 个通用技能来自上游开源项目，经插件市场引用、不随插件内置（英文，AI 开发时自动参考使用，**须先安装**，命令见 2.3）：」。表格只保留自有 6 行；其后加第二张表「外部技能（引用）」，列为 `技能 | 用途 | 来源`，6 行数据同 Step 1 插件 README 的外部技能表。

- [ ] **Step 5: 校验**

  ```bash
  git grep -n -E '30 个技能|（30 个|自包含' -- README.md CLAUDE.md 全栈开发手册.md plugins/thirdnet-fullstack/README.md plugins/thirdnet-fullstack/.claude-plugin/plugin.json .claude-plugin/marketplace.json
  git grep -c -E 'thirdnet-fullstack:(vue-best-practices|vue-pinia-best-practices|vue-router-best-practices|vue-jsx-best-practices|create-adaptable-composable|frontend-design)'
  node scripts/check-layout.mjs | tail -2
  ```

  Expected: 第一条无输出；第二条只命中 `plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md`、`skills/thirdnet-digital-twin/evals/`、`hooks/skill-gate.test.mjs`（旧名反例用例）与 `docs/superpowers/`（设计、计划文本）；第三条输出「插件布局检查全部通过」。

- [ ] **Step 6: Commit**

  ```bash
  git add README.md CLAUDE.md 全栈开发手册.md plugins/thirdnet-fullstack/README.md
  git commit -m "$(cat <<'EOF'
  文档同步：插件 README、仓库根 README 与 CLAUDE.md、全栈开发手册改述「24 个自有技能 + 6 个外部引用」，补充外部技能安装步骤与合规门的外部调用名规则

  Co-Authored-By: Claude Code <noreply@anthropic.com>
  EOF
  )"
  ```

---

### Task 8: 安装验证与门禁端到端（发布门槛，需你操作）

本任务会改动本机的插件安装状态，且清单条目要先推送到 GitHub 的 main 才能被 `thirdnet-plugins` 市场看到。合并与推送由你决定后执行。

- [ ] **Step 1: 刷新市场并安装 6 个条目**（需 GitHub 可达）

  ```bash
  claude plugin marketplace update thirdnet-plugins
  claude plugin install vue-best-practices@thirdnet-plugins
  claude plugin install vue-pinia-best-practices@thirdnet-plugins
  claude plugin install vue-router-best-practices@thirdnet-plugins
  claude plugin install vue-jsx-best-practices@thirdnet-plugins
  claude plugin install create-adaptable-composable@thirdnet-plugins
  claude plugin install frontend-design@thirdnet-plugins
  claude plugin list
  ```

  Expected: 6 个都安装成功。若前 5 个报按名解析失败（上游无 `plugin.json`），把清单里这 5 条改成与 `frontend-design` 条目同构的 `git-subdir` 写法（`path` 为 `skills/<技能名>`，`"skills": ["./"]`），重跑 Task 4 Step 5 的两条命令与 `check-layout`，补一个提交，然后重试。调用名不受影响。

- [ ] **Step 2: 核对实际调用名**

  重启 Claude Code，在可用技能列表里找这 6 个技能，记下显示的名字。预期形如 `vue-best-practices:vue-best-practices`。若与预期不符，只改文档「示例」里的全名（`frontend-workflow`、`thirdnet-digital-twin`、协调技能各一处）；钩子与检验文字按技能名匹配，不用动。

- [ ] **Step 3: 门禁端到端**

  在一个临时前端工程里（任意含 `src/` 的目录）：
  1. 不加载任何技能，直接写 `src/a.vue` → 被拦，原因含 `/plugin install` 与 `@thirdnet-plugins`。
  2. 调用 `Skill` 加载 `vue-best-practices` 后再写 → 放行。
  3. 临时卸载一个外部技能后，说「帮我加个页面」走 `frontend-workflow` → 停下并给出安装命令，没有产出代码。

- [ ] **Step 4: ZCode 验证**

  在 ZCode 里做 Step 1 与 Step 2 的等价操作（用它的插件安装入口），确认 6 个技能出现在可用列表。

- [ ] **Step 5: 收尾核对**

  Run: `git log --oneline main..HEAD`
  Expected: 能看到 Task 1–7 的提交。再对照 Spec §3 的 6 条目标与 §8 的 7 项验证逐条核对，重点看 `has()` 的旧名排除与 `sfc-large-component-refactoring.md` 的搬家完整性（Spec §6.4 表每一行都能在「新位置」找到）。
