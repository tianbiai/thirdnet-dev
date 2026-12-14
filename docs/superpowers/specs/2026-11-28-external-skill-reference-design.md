# 设计：thirdnet-fullstack 第三方技能去内置化（改为插件市场引用）

- 日期：2026-11-28
- 状态：**已确认（2026-11-28），已实施**（确认前已做实施者检查并据此修订）——Task 1–7 已合入 main（`d35f28d` … `3df7157`）。Task 8 安装验证：2026-12-14 核对后关闭——本机 ZCode 与 Claude Code 的插件缓存里都已有 6 个外部技能条目（`thirdnet-plugins` 市场下），ZCode 会话的技能列表里也能按 `插件名:技能名` 调到它们；没有另做端到端的「编辑前端代码、合规门放行」实测。实施后的一处变更：vuejs-ai 5 条最终直接采用 §6.2 的 `git-subdir` 回退写法——上游清单里仓库根对应的是合集 `vue-skills-bundle`，按仓库根引用会把整个合集带进来（见插件 CHANGELOG 3.0.1）。
- 基线：分支 `feature/uniapp-template-skills`（基于 main `b3e2830`），插件 2.56.0，清单 0.88.0
- 规模：删除 43 个文件，修改约 20 个文件；不新增脚本（现有两个脚本各加一段）

## 1. 意图

插件目前把 6 个源自外部仓库的技能拷贝进来随包分发。本次改为：**仓库只保留 ThirdNet 自有技能，这 6 个技能经插件市场按引用安装**（自动跟随上游），并由流程技能在使用前检验它们是否已装好。

已由你明确的决定：

1. 去掉内置的下载副本，不再随插件分发。
2. 5 个 vuejs-ai 技能引用 `https://github.com/vuejs-ai/skills.git`；`frontend-design` 引用 `https://github.com/anthropics/skills.git`。
3. 流程技能负责检验本地是否已安装插件市场的对应插件。

其余取舍由我做出，列在 §9，请过目。

## 2. 现状（2026-11-28 调研）

### 2.1 六个副本与上游的差距

| 技能 | 上游 | 本地版本 | 上游版本（main） | 本地相对上游的改动 |
|------|------|----------|------------------|--------------------|
| `vue-best-practices` | vuejs-ai/skills | 18.2.0 | **19.1.0** | 顶部 ThirdNet 注记；`references/sfc.md` 末尾并入一节 ThirdNet 规范（第 312–399 行） |
| `vue-pinia-best-practices` | vuejs-ai/skills | 1.1.0 | 1.0.0 | 版本约束注记；CRUD 页 URL 筛选例外 |
| `vue-router-best-practices` | vuejs-ai/skills | 1.0.1 | 1.0.0 | description 与正文加「仅 Web 工程」 |
| `vue-jsx-best-practices` | vuejs-ai/skills | 2.0.0 | 2.0.0 | 加「默认 SFC、JSX 按需」注记 |
| `create-adaptable-composable` | vuejs-ai/skills | 17.0.0 | 17.0.0 | `MaybeRef` 类型改为从 `'vue'` 导入 |
| `frontend-design` | anthropics/skills（`skills/frontend-design`） | 1.1.0（author 改成 thirdnet） | 无版本号，**正文已整篇重写** | 旧版正文的 frontmatter 重写 + 顶部 ThirdNet 优先级注记；license 由 Apache-2.0 改为 MIT |

合计 43 个文件、7791 行。`vue-enum-dict` 名字以 `vue-` 开头，但是 ThirdNet 自有技能，上游没有，**不在范围内**。

三个事实说明现状该改：

- **副本已经滞后。** 上游 `vue-best-practices` 19.x 重写了组件拆分一节，并更新了 3 篇参考（`component-data-flow`、`composables`、`perf-v-once-v-memo-directives`）；上游 `frontend-design` 已从「大胆、醒目、避免 AI 味」改成一套克制的设计流程。本地两者都是旧内容。
- **副本里混着 ThirdNet 自己的规范。** 约 50 行带中文的本地改动，而 [README.md:46](../../../plugins/thirdnet-fullstack/README.md#L46) 写的是「保持上游原样」。这些约定是 ThirdNet 规则，随副本删除就会丢失，必须有新去处（见 §6.4）。
- **许可归属有瑕疵。** `frontend-design` 上游是 Apache-2.0（`LICENSE.txt`），副本把 license 改成 MIT、作者改成 thirdnet，且未附许可证与修改声明；vuejs-ai 技能是 MIT（Copyright (c) 2025 hyf0, SerKo），仓库未附版权与许可声明。改为引用后本仓库不再分发这些内容，问题自然消失。（这是合规风险观察，不是法律结论。）

### 2.2 改动会波及的两处现有机制

- **合规门只认两种调用名。** [skill-gate.mjs:115](../../../plugins/thirdnet-fullstack/hooks/skill-gate.mjs#L115) 的 `has()` 只接受裸名与 `thirdnet-fullstack:` 前缀名。技能外移后调用名变成 `插件名:技能名`，不改这里，所有 `.vue` / `.ts` / `.tsx` 写入都会被拦。
- **清单里引用外部插件已有两种写法，本次各用一种。**

  | 写法 | 现有例子 | 适用条件 |
  |------|----------|----------|
  | 仓库根 `source: "url"` | `superpowers`、`ui-ux-pro-max` | 上游市场按名暴露该插件 |
  | `source: "git-subdir"` 直指技能子目录 + `"skills": ["./"]` | `webapp-testing`、`supabase-postgres-best-practices` | 上游已把它并进合集，按名解析不到 |

  上游 vuejs-ai/skills 的市场名是 `vue-skills`，每个技能是一个独立插件，另有合集 `vue-skills-bundle`，适用第一种（但上游仓库没有 `plugin.json`，该写法若装不上有回退，见 §6.2）。上游 anthropics/skills 的市场名是 `anthropic-agent-skills`，只暴露 5 个合集插件，`frontend-design` 在 `example-skills` 内，适用第二种（与现有 `webapp-testing` 条目同构）。

  Claude Code 与 ZCode 在本机都从同一个 `thirdnet-plugins` 市场安装，两种写法的插件在两边都已装着（`superpowers`、`webapp-testing`），机制可用。

## 3. 目标 / 非目标 / 反目标

**目标**

1. 仓库不再含这 6 个技能的副本。
2. 这 6 个技能经仓库根 `.claude-plugin/marketplace.json` 的外部条目安装，Claude Code 与 ZCode 都能用。
3. 流程技能在前端编码前检验外部技能是否已安装；未安装则停止并给出安装命令，不得用模型自身知识代替。
4. 合规门继续生效：外部调用名被正确识别，拦截提示里带安装命令。
5. ThirdNet 的适用范围约定不丢失，迁入自有技能。
6. 文档、版本号、CHANGELOG 同步，如实描述「不再自包含」。

**非目标**

- 不改 ThirdNet 自有技能的实质规范，只做搬家与改引用名。
- 不写安装检查脚本（§5 的方案 B 暂不做），也不改钩子解析器对「调用失败」的处理（§4）。
- 不改 CHANGELOG 历史条目与历史评估报告里的旧名称。
- 不向上游贡献 ThirdNet 约定，也不在本地修改上游内容。
- 不改 Stop 钩子与 PostToolUse 规范告警。

**反目标（即使技术上跑通也算失败）**

- 外部技能未安装时，流程技能凭记忆继续编码。
- 删除副本后钩子把前端写入全拦死，提示里却没有安装命令。
- SFC 行数上限、Admin CRUD 单文件模式、视觉规范优先级这三条 ThirdNet 约定随副本一起消失。

## 4. 约束

- **没有「插件依赖自动安装」。** 本机 plugin-dev 技能文档里查不到依赖或自动安装字段（仅据文档缺失判断，未找到官方否定说明），所以检验只能落在流程技能与钩子提示上。
- **调用名按技能名尾部识别。** 按 Claude Code「插件名:技能名」规则，单独安装时应为 `vue-best-practices:vue-best-practices`（与本机 `supabase-postgres-best-practices:supabase-postgres-best-practices` 同构），**尚未实际安装核实**；装上游合集则为 `vue-skills-bundle:vue-best-practices`；官方市场的 `frontend-design` 与本次条目同名。因此钩子与流程技能都只认技能名，文档正文写裸名，示例里才写全名。
- **钩子记录的是调用尝试，不是调用成功。** 现有解析器只统计 transcript 里的 Skill 调用，调用失败同样计入。这是既有行为，但外部技能「未安装」时调用必然失败，所以本次至少排除已失效的旧名 `thirdnet-fullstack:<技能名>`（§6.3）；「未安装」的主要防线是流程技能按可用列表做的检验。让解析器识别失败结果要改解析与缓存结构，本次不做（§9 第 11 条）。
- **ZCode 现状不变。** 它不加载 prompt 型钩子，command 型钩子拿到空 transcript 时 fail-open；那里只能靠流程技能的检验。
- **安装外部插件需要 GitHub 可达。** 调研当天本机直连 GitHub 被重置，上游内容是经 CDN 镜像只读取得的。
- 仓库约定：文档与 commit message 用中文；版本号五处同步；`node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs`（基线 17 用例全过）与 `node scripts/check-layout.mjs`（基线通过）须保持通过。

## 5. 方案比较

| 方案 | 做法 | 代价 | 结论 |
|------|------|------|------|
| **A（采用）** | 清单登记外部条目 + 流程技能文本检验 + 钩子兜底 | 检验靠模型读自己的可用技能列表，不是确定性脚本 | 零新脚本，两种工具通用；硬保证仍由合规门提供 |
| B | A + 一个检查脚本，读 Claude Code 与 ZCode 的 `installed_plugins.json` 报缺失 | 要绑定两套互不相同的私有登记格式（一边是对象表、一边是数组），格式一变就坏；每次会话多一次调用 | 暂不做，A 的检验不够可靠时再补 |
| C | 保留副本，只写脚本同步上游并重放 ThirdNet 补丁 | 正是要结束的拷贝；补丁已漂移一个大版本，要永远维护 | 不采用 |

方案 A 与 B 之间你没有明确二选一；本设计按推荐的 A 起草，要 B 请指出。

## 6. 设计

### 6.1 外部技能清单（全文的事实来源）

| 技能名 | 上游 | 清单条目写法 |
|--------|------|--------------|
| `vue-best-practices` | vuejs-ai/skills | `url`，仓库根，`ref: main`（装不上则回退 `git-subdir`，见 §6.2） |
| `vue-pinia-best-practices` | vuejs-ai/skills | 同上 |
| `vue-router-best-practices` | vuejs-ai/skills | 同上 |
| `vue-jsx-best-practices` | vuejs-ai/skills | 同上 |
| `create-adaptable-composable` | vuejs-ai/skills | 同上 |
| `frontend-design` | anthropics/skills `skills/frontend-design` | `git-subdir` |

安装命令（Claude Code；ZCode 用其等价的插件安装入口）：

```text
/plugin marketplace update thirdnet-plugins
/plugin install vue-best-practices@thirdnet-plugins
/plugin install vue-pinia-best-practices@thirdnet-plugins
/plugin install vue-router-best-practices@thirdnet-plugins
/plugin install vue-jsx-best-practices@thirdnet-plugins
/plugin install create-adaptable-composable@thirdnet-plugins
/plugin install frontend-design@thirdnet-plugins
```

等价途径写进文档备选：上游合集 `/plugin marketplace add vuejs-ai/skills` 后 `/plugin install vue-skills-bundle@vue-skills`（一次装齐，但多带 `vue-debug-guides`、`vue-options-api-best-practices`、`vue-testing-best-practices` 三个技能描述进每个会话）；已装官方 `frontend-design@claude-plugins-official` 的机器不必重复安装。安装后须重启会话，技能才会出现在可用列表里。

### 6.2 `.claude-plugin/marketplace.json`

- 新增 5 个 vuejs-ai 条目，与 `superpowers` 条目同构，另加 `strict: false`（上游仓库没有 `plugin.json`）：

  ```json
  {
    "name": "vue-best-practices",
    "description": "<照抄上游 marketplace.json 中该插件的 description>",
    "author": { "name": "vuejs-ai", "url": "https://github.com/vuejs-ai" },
    "category": "development",
    "strict": false,
    "source": { "source": "url", "url": "https://github.com/vuejs-ai/skills.git", "ref": "main" },
    "homepage": "https://github.com/vuejs-ai/skills"
  }
  ```

- 新增 1 个 `frontend-design` 条目，与 `webapp-testing` 条目同构：

  ```json
  {
    "name": "frontend-design",
    "description": "<照抄上游>",
    "author": { "name": "Anthropic", "url": "https://github.com/anthropics" },
    "category": "development",
    "strict": false,
    "source": { "source": "git-subdir", "url": "https://github.com/anthropics/skills.git", "path": "skills/frontend-design", "ref": "main" },
    "skills": ["./"],
    "homepage": "https://github.com/anthropics/skills/tree/main/skills/frontend-design"
  }
  ```

- **回退写法**：若安装验证（§8.6）发现这 5 条装不上——按名解析到无清单插件在本仓库没有先例——改成与 `frontend-design` 条目同构的 `git-subdir` 写法（`path` 为 `skills/<技能名>`，`"skills": ["./"]`）。调用名不变，钩子与检验文字按技能名匹配，不受影响。
- `thirdnet-fullstack` 条目的 `description` 去掉「自包含」「30 个技能」，改为「24 个自有技能 + 经插件市场引用 6 个外部技能（须先安装）」；`version` 见 §6.6。
- 顶层 `metadata.version` 0.88.0 → 0.89.0。
- 条目名必须等于上游技能名：技能的调用命名空间就是它自己。

### 6.3 删除副本与合规门

**删除** 6 个技能目录。先完成 §6.4 的搬家再删；删除前的内容随时可从提交前的 HEAD 找回。

**`hooks/skill-gate.mjs`**

- 新增外部技能名单并放行任意插件前缀，自有技能保持严格：

  ```js
  // 外部技能：不在本插件内，由外部插件市场提供（条目见仓库根 .claude-plugin/marketplace.json）。
  // 调用名形如 `插件名:技能名`——单独安装为 `vue-best-practices:vue-best-practices`，
  // 装上游合集则为 `vue-skills-bundle:vue-best-practices`。
  const EXTERNAL_SKILLS = new Set([
    'vue-best-practices', 'vue-pinia-best-practices', 'vue-router-best-practices',
    'vue-jsx-best-practices', 'create-adaptable-composable', 'frontend-design',
  ]);

  function has(called, name) {
    const external = EXTERNAL_SKILLS.has(name);
    for (const c of called) {
      if (c === name) return true; // 裸名
      // 自有技能：thirdnet-fullstack: 前缀。外部技能：这个前缀是 3.0.0 已失效的旧名，按它调用会失败，
      // 而失败的调用同样写进 transcript——不能据此放行。
      if (c === 'thirdnet-fullstack:' + name) return !external;
      if (external && c.endsWith(':' + name)) return true; // 外部技能：任意其他插件前缀
    }
    return false;
  }
  ```

- `has` 与 `EXTERNAL_SKILLS` 加入文件末尾的导出，供测试与 `check-layout.mjs` 使用。
- 缺失项里有外部技能时，阻断原因追加一句（文字可润色，意思不变）：

  > 其中外部技能由插件市场提供，调用名为 `插件名:技能名`。若可用技能列表里没有它，说明尚未安装：先执行 `/plugin install <技能名>@thirdnet-plugins` 并重启会话，不要凭模型自身知识代替。

- 路由规则、`anyOf` 分组、`FRONTEND_HINT` 一律不变。`frontend-design` 仍在新建页面的 `anyOf` 组里，由外部调用名满足。

**`hooks/hooks.json`**

- `description` 补一句「外部技能接受 `插件名:` 前缀」。
- Read 拦截的阻断原因里「裸名或 thirdnet-fullstack: 前缀名均可」改为「裸名或 `插件名:技能名`」，因为被拦的现在也可能是外部技能的 SKILL.md。

**`hooks/skill-gate.test.mjs`**（17 → 23 用例）

- 现有夹具里的 `thirdnet-fullstack:vue-best-practices` 改为外部调用名，另保留一条裸名用例。
- 新增：① `vue-best-practices:vue-best-practices` 写 `.vue` 放行；② `vue-skills-bundle:vue-best-practices` 放行；③ 只加载 `frontend-design:frontend-design` 时新建页面放行；④ 自有技能不放宽——`foo:admin-template-setup` 不满足新建页面的 `anyOf`；⑤ 未加载外部技能时阻断原因含 `/plugin install` 与 `@thirdnet-plugins`；⑥ 旧名不再放行——transcript 里只有 `thirdnet-fullstack:vue-best-practices` 时写 `.vue` 仍被拦，且原因含安装提示。

**`scripts/check-layout.mjs`** 增加一条发版断言，防止名单与清单漂移：

- 从 `skill-gate.mjs` 导入 `EXTERNAL_SKILLS`（入口守卫保证 import 时不执行 `main()`）。
- 断言每个名字在 `marketplace.json` 里有一条非本地 `source` 的条目，且 `plugins/thirdnet-fullstack/skills/<名字>` 目录不存在。

### 6.4 ThirdNet 覆盖层：约定搬家表

原则：**上游内容一字不改；ThirdNet 约定只存在于自有技能里，冲突时以自有技能为准。**

| 现在的位置 | 约定内容 | 新位置 |
|------------|----------|--------|
| `vue-best-practices/references/sfc.md` 第 312–399 行 | 「SFC 行数上限与大型组件拆分」：`.vue` 300 行 / `<script setup>` 200 行 / `<template>` 150 行 / `<style scoped>` 100 行硬上限、诊断、四步拆分法、feature folder | 原样迁回 `frontend-workflow/references/sfc-large-component-refactoring.md`（现为 11 行指针文件）。`page-spec-template.md:118` 与 `tech-stack-and-templates.md:32` 已指向该文件，无需改 |
| `vue-best-practices/SKILL.md:10` 注记 | ① Admin 模板 CRUD 页以 `admin-template-setup` 的单文件模式为准，组件拆分建议不强制适用于模板 CRUD 页；② 小程序模板锁定 Vue 3.4，不用 `useTemplateRef`、`useId`、响应式 props 解构 | ① 写进 `admin-template-setup`「核心原则」；①② 都列入 `frontend-workflow` 的覆盖约定表 |
| `vue-pinia-best-practices/SKILL.md:11` 注记 | Web 用 Pinia 3.x，小程序用 Pinia 2.x | 已在 `frontend-workflow:214` 与 `uniapp-template-setup:107`，只列入覆盖约定表 |
| `vue-pinia-best-practices/SKILL.md:22` 括注 | Admin CRUD 页筛选由 `useCrudTable` 的 `defaultQuery` 内存管理，不入 URL | 写进 `admin-template-setup`，并列入覆盖约定表 |
| `vue-router-best-practices/SKILL.md:9` 注记 | 仅 Web 工程；小程序禁止 vue-router；无 `src/router/` 则跳过 | 已在 `frontend-workflow:101`，只列入覆盖约定表 |
| `vue-jsx-best-practices/SKILL.md:9` 注记 | 默认 SFC；仅模板语法无法表达的动态渲染才用 `.tsx`，且先加载 `vue-best-practices` | `frontend-workflow`「按需技能」的 JSX 行 + 覆盖约定表 |
| `create-adaptable-composable/SKILL.md` | `MaybeRef` / `MaybeRefOrGetter` 直接从 `'vue'` 导入，不自定义副本（上游至今仍自定义） | `frontend-workflow`「按需技能」的 Composable 行 + 覆盖约定表 |
| `frontend-design/SKILL.md:10` 注记 | 仅作创意探索参考；Web 落地视觉以 `design-apple` 为强制规范，小程序以模板 `--tn-*` token 为准；偏离须记录在页面 spec 并经用户确认；主要适用于 C 端营销页、官网、海报 | 优先级已在 `design-apple:16`；「适用场景」与「小程序看 token」列入覆盖约定表。`design-apple`、`uniapp-template-setup` 本身不改 |

`frontend-workflow/SKILL.md` 因此新增一张「ThirdNet 覆盖约定」表（6 行，每行：外部技能 / ThirdNet 约定 / 权威出处），放在技能路由表之后。这是读外部技能时唯一需要配套看的 ThirdNet 立场。

### 6.5 流程技能的安装检验

统一的检验文字（各处按自身语境缩写，意思不变）：

> 编写任何前端代码前，先在当前可用技能列表里确认 `vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`、`frontend-design` 存在（任意 `插件名:` 前缀均可）。**任一缺失：停止，不写代码，不用模型自身知识代替**，向用户给出安装命令：`/plugin install <技能名>@thirdnet-plugins`（完整清单与来源见 `frontend-workflow`「外部技能依赖检查」）。

| 文件 | 改动 |
|------|------|
| `skills/frontend-workflow/SKILL.md` | 新增「外部技能依赖检查」一节（含 6 个技能的来源表与完整安装命令，是全文权威出处）；「工作流步骤概览」第 3 步注明先做此检查；路由表、按需技能、调用检查清单里的 `thirdnet-fullstack:vue-*` 等旧名改为裸名；「错误处理」表「技能文档不存在」一行补上外部技能的安装提示 |
| `skills/thirdnet-fullstack/SKILL.md` | 第 29 行「前端技能」拆成自有与外部两份；派发 `frontend-developer` 与进入前端阶段前先做检验；第 115、150、207 行旧名改裸名 |
| `agents/frontend-developer.md` | 第 29、31、32、50 行的旧调用名改裸名，并注明「任意 `插件名:` 前缀均可」。不写死全名：装上游合集的机器上前缀是 `vue-skills-bundle`，写死会让子代理误报缺失。另加一句：外部技能不在可用列表时停止并向父代理回报缺失清单 |
| `skills/fullstack-review/SKILL.md`、`references/report-format.md` | `report-format.md:179` 旧名改裸名；审查前做检验，缺失时不得给出「通过」结论，在报告中写明哪些规则源无法核对并附安装命令；删除 `SKILL.md:120`「`vue-jsx-best-practices` 用单数 `reference/` 目录」——该说明随副本作废 |
| `skills/thirdnet-digital-twin/SKILL.md:50` | 两个旧调用名改裸名，并带同一句缺失即停的约定 |

`page-spec-template.md`、`project-spec-template.md`、`review-rules.md`、`design-apple`、`uniapp-template-setup`、`vue-enum-dict` 里用的都是裸名，仍然有效，不改。

### 6.6 文档、版本与 CHANGELOG

**版本：插件 2.56.0 → 3.0.0，主版本。** 依据是本仓库自己的约定：CHANGELOG 的 2.0.0 条目把主版本定义为「插件成为完全自包含的全栈开发技能全集，不再依赖任何外部技能目录」。本次正好反转它，且旧调用名失效、升级须额外安装，都该由主版本表达。（我上一轮口头说的 2.57.0 作废。）

| 位置 | 改动 |
|------|------|
| `.claude-plugin/plugin.json` | `version` 3.0.0；`description` 去掉「自包含」「30 个技能」 |
| 协调技能 `thirdnet-fullstack/SKILL.md` | `metadata.version` 3.0.0 |
| `marketplace.json` | 条目 `version` 3.0.0；顶层 0.89.0 |
| 插件 `README.md` | 版本行；「自包含」「唯一来源」改写为「ThirdNet 自有技能的唯一来源，通用 Vue 与设计技能经插件市场引用」；技能清单 30 → 24、前端 12 → 6，新增「外部技能（引用，6 个）」小节；删掉「保持上游原样」注记；钩子描述补外部调用名；「安装」「前置条件」加外部插件；「许可」注明 MIT 仅指自有部分 |
| 仓库根 `CLAUDE.md` | 目录树注释（30 → 24）；「核心架构」里 plugin / skill 的「自包含、唯一来源」表述；外部插件说明段加这 6 个与两种写法；合规门描述与前端路由表补外部调用名规则；「技能体系（30 个」→ 24，前端列表与外部技能条目；版本引用 v3.0.0 |
| 仓库根 `README.md` | 「自包含、唯一来源」一句；「安装」小节加外部插件一步 |
| `全栈开发手册.md` | 第 4 章技能数 30 → 24；§4.3 表拆出自有 6 个与外部 6 个；§2.3「插件安装」加外部插件步骤；更新日志加一行 |
| `.claude-plugin/CHANGELOG.md` | 新增 `## 3.0.0` 条目，**首段为升级须知**（须安装 6 个外部插件、旧调用名失效、内容随上游变化的要点），其后按现有 Added / Changed / Removed / 版本同步 结构 |

被改动技能各自升版本：`frontend-workflow` 2.8.0 → 2.9.0，`fullstack-review` 1.4.0 → 1.5.0，`admin-template-setup` 1.4.0 → 1.5.0，`thirdnet-digital-twin` 2.33.0 → 2.33.1（并在它自己的 CHANGELOG 记一条）。

**不改的历史内容**：`.claude-plugin/CHANGELOG.md` 的既有条目、`thirdnet-digital-twin/evals/review-report-2026-07-23.md`。

## 7. 升级影响（写进升级须知）

1. **须先安装 6 个外部插件**，否则 `.vue` / `.ts` / `.tsx` 写入会被合规门拦截（提示里带安装命令），流程技能也会在编码前停下。
2. **旧调用名失效**：`thirdnet-fullstack:vue-best-practices` 等 6 个名字不再存在，按旧名调用不会让合规门放行。
3. **内容随上游变化**（因为副本原本滞后）：
   - `vue-best-practices` 19.x 不再要求「CRUD 至少拆 4 组件」，改为按职责划界，行数与区块数只作评审信号。ThirdNet 自己的 SFC 行数硬上限不受影响，继续有效。
   - `frontend-design` 换成新版：克制、有意图的设计流程（计划 → 对照 brief 评审 → 实现）加文案指引。它要求「brief 钉定的视觉方向严格遵守」，与「`design-apple` / `--tn-*` token 是强制规范」相容。
   - `create-adaptable-composable` 回到上游写法，仍自定义 `MaybeRef` 类型；ThirdNet 约定「从 `'vue'` 导入」改由覆盖约定表约束。

## 8. 验证

实施后逐项执行，全部通过才算完成：

1. `node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs` —— 23 个用例全过。
2. `node scripts/check-layout.mjs` —— 版本五处一致，外部技能名单与清单条目一致，`skills/` 下无残留副本。
3. 名称残留检查：`git grep -E 'thirdnet-fullstack:(vue-best-practices|vue-pinia-best-practices|vue-router-best-practices|vue-jsx-best-practices|create-adaptable-composable|frontend-design)'` 只命中 CHANGELOG 历史条目与历史评估报告。
4. `marketplace.json` 可解析；6 个新条目名与 §6.1 一致。
5. 搬家完整性：`sfc-large-component-refactoring.md` 含四项硬上限与四步拆分法；§6.4 表格每一行的约定都能在「新位置」列找到。
6. **安装验证（需 GitHub 可达）**：`/plugin marketplace update thirdnet-plugins` 后逐个安装 6 个条目，确认可用技能列表里出现它们，并记下实际调用名；若与 §4 的推断不符，只需改文档示例里的全名，钩子与检验文字按技能名匹配、不受影响。若 5 个 vuejs-ai 条目按 `url` 写法装不上，按 §6.2 回退成 `git-subdir` 写法后重验。Claude Code 与 ZCode 各验一次。
7. **端到端门禁**：新会话里不加载技能直接写 `.vue` → 被拦且原因含安装命令；加载 `vue-best-practices` 后放行。另验「装了 3.0.0 但未装外部插件」：流程技能停下并给出安装命令，没有产出代码。

第 6 项若因网络做不了，其余各项照常验证，但发版前必须补做。

## 9. 我的取舍（请核对）

| # | 取舍 | 理由 |
|---|------|------|
| 1 | 按方案 A 起草 | 你未在 A / B 间二选一；A 无新脚本、两种工具通用 |
| 2 | 范围是 6 个：含 `create-adaptable-composable`，不含 `vue-enum-dict` | 前者与 4 个 vue 技能同源同处理；后者是 ThirdNet 自有 |
| 3 | 版本升 3.0.0 | 见 §6.6；修正我上一轮的 2.57.0 |
| 4 | 5 个单独条目，不用 `vue-skills-bundle` | 合集会多带 3 个技能描述进每个会话 |
| 5 | `ref: main`，跟随上游 | 与现有外部条目一致，也是改为引用的目的 |
| 6 | ThirdNet 约定迁回自有技能，不丢弃 | 避免「删副本」变成「悄悄改规范」 |
| 7 | 合规门 `anyOf` 分组不变 | 数字孪生等流程靠 `frontend-design` 满足新建页面要求；本次只改引用来源，不改门禁语义 |
| 8 | `check-layout.mjs` 加外部技能断言 | 本仓库已有「多处同步、发版断言」的做法（版本五处、钩子位置） |
| 9 | 文档与子代理指令里外部技能一律写裸名 | 实际调用名尚未核实，且合集安装时前缀不同；裸名两种情况都成立 |
| 10 | 设计文档放 `docs/superpowers/specs/` | 你调用的 brainstorming 流程对软件仓库的默认位置；该目录是新建的，尚未提交 |
| 11 | 不让钩子识别「调用失败」，只排除旧名 | 要改解析器与增量缓存结构，超出「改引用」的范围；未安装的主要防线是流程检验。可作后续独立改进 |
| 12 | vuejs-ai 5 条先用 `url` 写法，装不上再回退 `git-subdir` | 上游按名暴露插件，符合仓库根 CLAUDE.md 的现有约定；回退写法调用名相同，切换零成本 |

实施时建议从当前分支 HEAD 另开分支（如 `feature/external-skill-reference`），让 `feature/uniapp-template-skills` 保持可独立发布为 2.56.0；是否提交、如何拆分提交由你决定。

## 10. 留给实施者

- 各处检验文字与覆盖约定表的具体措辞。
- 测试用例代码与断言细节。
- 编辑顺序（搬家先于删除即可）与提交拆分。
- 文档改写时，凡本设计只给了「改写方向」的句子，保持原文风格，用中文。
- 上游 description 以实施当天上游 `marketplace.json` 为准。

实施中如发现 §4 的调用名推断有误，或某个约定在「新位置」已有等效表述，按实际情况处理并在 CHANGELOG 里写明。
