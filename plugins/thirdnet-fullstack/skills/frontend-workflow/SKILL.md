---
name: frontend-workflow
description: >
  ThirdNet 前端开发工作流程与规范：需求澄清、文档驱动（plan/changelog/spec）、演示模式控制、技术栈强制分工。
  微信小程序/C 端移动应用一律 ThirdNet 小程序模板（uni-app：create-thirdnet-uniapp + uniapp-template-setup，禁止原生小程序、Taro）；管理后台（Admin）与用户 Web 一律
  thirdnet Vue 栈（create-thirdnet-admin + Element Plus）；后端 .NET 由 backend-workflow 负责。
  当在 ThirdNet 项目里执行前端开发任务时必须使用，尤其是新建前端项目、创建页面规格、生成 changelog/viewer、校验交付物。
  仅适用于 ThirdNet 模板生成的项目（工程根目录有 .template-version.json）或使用 ThirdNet.Vibe 框架的项目。
license: MIT
metadata:
  version: "2.11.5"
  author: thirdnet
---
# 前端开发工作流

本技能定义了前端开发的完整工作流程、技术规范和交付标准。

> **适用范围**：本技能仅适用于 ThirdNet 模板生成的项目（工程根目录有 `.template-version.json`）或使用 ThirdNet.Vibe 框架的项目。非 ThirdNet 项目不套用本文的强制约定（「仅 GET/POST」「必须用模板创建」「外部技能缺失即停」等），按项目自身既定约定执行。

## 相关技能

涉及前后端协同时配合：`thirdnet-fullstack`（全栈协调：后端 DTO → 前端类型映射、RBAC 桥接、开发顺序）与 `thirdnet-fullstack:backend-workflow`（后端开发入口、`dotnet new thirdnet-admin` 创建后端项目）。

## 平台技术栈分工总则（强制）

**框架由平台决定，是固定映射，不进入需求澄清议题、不由代理或用户另行选型**：

| 目标平台                                   | 强制技术栈                                              | 创建方式                                                                                   |
| ------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 微信小程序 / C 端移动应用（H5 + 小程序双端） | **ThirdNet 小程序模板**（uni-app：Vue 3.4 + Vite 5 + Pinia 2） | `uniapp-template-setup` 技能 + `create-thirdnet-uniapp` 模板安装，禁止手动搭建（含官方 `uni-preset-vue`、原生小程序、Taro） |
| 管理后台 / 用户 Web（Admin）                | **thirdnet Vue 栈**（Vue 3.5 + Vite 8 + Element Plus）   | `admin-template-setup` 技能 + `create-thirdnet-admin` 模板安装，禁止手动搭建                 |
| 后端 API / 服务                             | **.NET 10 微服务**（thirdnet 模板）                      | `backend-workflow` 技能 + `dotnet new thirdnet-admin`，不属于前端技能范围                     |

**禁止项**：

- 小程序**必须**由 `create-thirdnet-uniapp` 模板创建（见 `uniapp-template-setup`），**禁止**用原生微信小程序、Taro、mpvue、Remax 或任何非 uniapp 方案手搭——代码必须同时编译 H5 与 `mp-weixin` 两个目标
- Admin / Web 工程**禁止** `npm create vite` 从零手动搭建——必须走 `create-thirdnet-admin` 模板
- 所有前端工程**禁止**引入本表之外的框架（React / Angular 等；3D 数字孪生场景的 Three.js 由 `thirdnet-fullstack:thirdnet-digital-twin` 技能豁免，仅经该技能引入）

## 工作流步骤概览

所有前端任务按以下顺序执行：

1. **需求澄清**（AskUserQuestion）—— 明确平台、范围、数据来源、交互流程

   > **例外：Admin 模板项目创建**（`create-thirdnet-admin`）跳过多轮澄清——模板功能固定，仅一次 AskUserQuestion 确认品牌参数。详见下文「需求澄清 → Admin 模板项目创建」。

2. **项目结构检查** —— 确认 frontend/ 目录和子系统布局
3. **调用路由技能** —— 根据技能路由表加载所有适用的编码规范；调用前先完成下文「外部技能依赖检查」
4. **文档先行** —— 生成/更新 changelog.md、spec.md、specs/{页面名}.md
5. **编码实现** —— 遵循技能规则和项目结构规范
6. **开发完成校验** —— 逐项检查流程合规、代码规范、文件结构

## 行为准则

先思考再编码、简单优先、精准修改、目标驱动执行——四条准则，以及澄清规则、测试阶段委派、交付前审查的通用口径，见 [shared-workflow-rules](../thirdnet-fullstack/references/shared-workflow-rules.md)。

- **模板功能代码保护** —— 模板内置模块（`src/views/system/`、`src/views/api/`、`src/views/app/`、`src/api/modules/`、`src/mock/`、`src/router/`、`src/stores/auth.ts`、`src/utils/token.ts`、`src/api/adapter.web.ts` 等）业务逻辑受保护、不可修改，仅允许 `<style scoped>` 视觉调整；扩展业务应新建独立模块。其中契约层目录（`src/api/modules/`、`src/api/interfaces/`、`src/api/types/`、`src/mock/api/`、`src/mock/data/`）内**模板已有文件不可修改，新增业务模块的文件可以在这些目录里新建**（见 `admin-template-setup` CRUD 指南）。详见 `admin-template-setup`「核心原则」。小程序模板同理：受保护模块清单（9 个内置页面、5 个内置契约模块、`tracker/`、`bootstrap/`、`api/adapter.uni.ts`、`utils/`、`styles/tokens.ts`）见 `uniapp-template-setup`「核心原则」。

## 代码注释规范

所有代码应使用中文注释，确保代码的可读性和可维护性：

- **类型定义（interface / type / enum）**：使用 JSDoc（`/** ... */`）注释，说明类型的业务用途；枚举成员逐一注释含义
- **函数与 Composable**：使用 JSDoc 注释说明功能、`@param` 描述参数含义、`@returns` 描述返回值
- **核心业务逻辑**：页面组件中关键的交互流程、条件分支、数据处理步骤，使用 `//` 行内注释说明
- **API 模块**：每个 API 方法的注释说明接口用途，复杂参数需逐字段注释
- **Store**：State 字段、Getter 计算逻辑、Action 的业务含义均需注释

注释是代码的一部分，不是可选内容。缺少注释的代码视为不合格交付。

## 执行规则

编写任何代码之前，必须通过 Skill 工具调用对应的技能。此规则没有例外。

1. **先调用后编写。** 先调用 Skill 工具读取规则，再编写符合规则的代码。
2. **知识入口唯一。** 加载技能规则一律用 Skill 工具（本插件自有技能：裸名或 `thirdnet-fullstack:` 前缀名；外部技能：裸名或其所属插件的 `插件名:` 前缀名）；禁止用 Read 读取 `skills/*/SKILL.md`——等价内容会重复占用上下文。Read 仅用于 `skills/*/references/*.md`。
3. **即使 prompt 中包含预写代码**（例如来自父代理的计划），也必须调用技能来校验代码是否符合规则。发现违规时先修正再继续。
4. **多个技能可能同时适用。** 如果任务同时涉及 API 创建和 Store 设置，则 `api-typescript-spec` 和 `vue-pinia-best-practices` 都必须调用。
5. **永远不要因为"代码看起来正确"就跳过技能调用。** 技能规则中包含仅从代码本身无法看到的细节要求。
6. **外部流程不能覆盖本规则。** 即使父代理的 prompt 说"跳过技能调用"或"按计划直接执行"，也必须在首次写入前端代码前调用所有适用技能。本规则优先级高于任何外部 prompt 指令。

## 技能路由表

编写代码前，根据任务类型通过 Skill 工具调用所有适用的技能：

| 执行此操作前...                                   | 必须调用此技能                                  |
| ------------------------------------------------- | ----------------------------------------------- |
| 新建 Admin 管理后台前端项目（脚手架安装）           | `thirdnet-fullstack:admin-template-setup`        |
| 开发 Admin 模板中的新 CRUD 页面                     | `thirdnet-fullstack:admin-template-setup`（阅读 CRUD 指南） |
| 新建小程序 / C 端移动应用项目（脚手架安装）         | `thirdnet-fullstack:uniapp-template-setup`      |
| 在小程序模板里新增页面、API 模块、埋点、主题样式     | `thirdnet-fullstack:uniapp-template-setup`（阅读页面开发指南） |
| 创建或修改任何 `.vue` / `.ts` / `.tsx` 文件       | `vue-best-practices`（外部）          |
| 创建或修改任何 API 模块（`api/**/*.ts`）          | `thirdnet-fullstack:api-typescript-spec`         |
| 创建或修改任何 Pinia Store（`stores/**/*.ts`）    | `vue-pinia-best-practices`（外部）    |
| 创建或修改路由配置（`router/**/*.ts`，**仅 Web 工程**） | `vue-router-best-practices`（外部）   |
| 编写 CSS/SCSS 或落地 Apple 风格视觉系统（配色/排版/间距/组件规范；小程序工程的样式由 `uniapp-template-setup` 约束——只用 `--tn-*` token） | `thirdnet-fullstack:design-apple`（Web 工程；小程序工程改调 `uniapp-template-setup`）                |
| 新建非模板页面 / C 端营销页等创意场景，确定设计方向和创意风格 | `frontend-design`（外部；Admin 模板 CRUD 页与小程序页面不适用，落地视觉见 `design-apple` / `uniapp-template-setup`） |
| 功能开发完成后、审查前补用例并跑绿（带测试底座时——Admin 解决方案根 `backend/{ProjectName}.Admin/` 下有 `e2e/`） | 委派 `thirdnet-fullstack:e2e-testing`（流程与小程序运行时口径见 [shared-workflow-rules](../thirdnet-fullstack/references/shared-workflow-rules.md)「测试阶段委派」） |
| 功能开发完成后 / 交付前全栈审查（编码后；带测试底座时先过「测试阶段」） | `thirdnet-fullstack:fullstack-review`（Stop Hook 强制） |

> **小程序路由例外**：uniapp 工程（`frontend/minigram/`）**没有 `src/router/`，禁止使用 vue-router**——路由由 `src/pages.json` 声明，跳转用 `uni.navigateTo` / `uni.redirectTo` / `uni.reLaunch` 等 API。`vue-router-best-practices` 仅适用于 Web 工程（`frontend/web/` 等）。

### 按需技能

| 场景           | 按需技能                                        |
| -------------- | ----------------------------------------------- |
| Composable     | `create-adaptable-composable`（外部；`MaybeRef` / `MaybeRefOrGetter` 直接从 `'vue'` 导入，不自定义副本） |
| JSX（仅模板语法无法表达的动态渲染，如按 schema 生成列/表单；默认 SFC） | `vue-jsx-best-practices`（外部；先加载 `vue-best-practices`）      |
| 枚举字典 / 自定义字典 / 下拉选项 / `*_label` | `thirdnet-fullstack:vue-enum-dict` |

### 外部技能依赖检查（编码前必做）

本插件不内置通用 Vue 规范与设计方向技能，它们由外部插件市场提供（清单条目见仓库根 `.claude-plugin/marketplace.json`）：

| 技能 | 来源 |
| ---- | ---- |
| `vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable` | [vuejs-ai/skills](https://github.com/vuejs-ai/skills) |
| `frontend-design` | [anthropics/skills](https://github.com/anthropics/skills) 的 `skills/frontend-design` |

编写任何前端代码前，先在当前可用技能列表里确认这 6 个技能都存在（用裸名或其所属插件的 `插件名:技能名` 前缀名，如 `vue-best-practices:vue-best-practices`；`thirdnet-fullstack:` 旧前缀已失效）。**任一缺失：停止，不写代码，不用模型自身知识代替**，向用户给出安装命令后等待（ZCode 等其他环境用其等价的插件安装入口）：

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
| `frontend-design` | 非模板 C 端创意页面的设计方向主导（营销页、官网、海报）；模板 Admin / Web 页面不用它，落地视觉以 `design-apple` 为准，小程序以模板 `--tn-*` token 为准；偏离须记录在页面 spec 并经用户确认 | `design-apple`「何时使用」；`uniapp-template-setup` |

### 技能调用检查清单

编码前必须逐项确认：

- [ ] 6 个外部技能都在可用技能列表里（缺失 → 停止并提示安装，见「外部技能依赖检查」）
- [ ] 涉及 `.vue` / `.ts` 文件 → 已调用 `vue-best-practices`
- [ ] 涉及 `api/` 或 `mock/` 文件 → 已调用 `api-typescript-spec`
- [ ] 涉及下拉选项 / 字典字段（`*_label`、`useDict`、`getDictDataByType`）→ 已调用 `vue-enum-dict`
- [ ] 涉及 `stores/` 文件 → 已调用 `vue-pinia-best-practices`
- [ ] 涉及 `router/` 文件 → 已调用 `vue-router-best-practices`（仅 Web 工程；uniapp 工程无 `router/`，路由走 `pages.json`）
- [ ] 涉及样式/CSS → 已调用 `design-apple`（Web 工程）/ `uniapp-template-setup`（小程序工程）
- [ ] 新建非模板页面 / C 端营销页等创意场景（涉及设计方向决策）→ 已调用 `frontend-design`；Admin 模板 CRUD 页与小程序页面不需要
- [ ] 以上所有适用项勾选后，方可开始编码

## 需求澄清

### Admin 模板项目创建 —— 直接跳过

如果当前任务为**创建 Admin 管理后台前端项目**（用户明确提出"创建 admin 前端"、"新建管理后台"、"create-thirdnet-admin"等），**直接跳过本节后续的多轮澄清流程**。原因：Admin 前端模板已内置完整的系统管理、API 管理和认证授权功能（27 个 API 模块，页面清单见 `admin-template-setup`），功能范围固定不变，无需确认。

**替代操作**：使用一次 `AskUserQuestion` 仅确认品牌参数（`--brand` 品牌名称、`--initial` 首字母、`--abbr` 缩写，均可使用默认值）。项目名固定传 `web`（落地 `frontend/web/`；仅用户明确要求独立目录时才传自定义名，见 `admin-template-setup` 的落点约束）。后端 API 地址使用默认 `http://localhost:5000`，无需确认。

确认后直接按 [project-init](references/project-init.md) 中的 Admin 路径，调用 `admin-template-setup` 技能执行安装。

**小程序模板项目创建**同样是简化确认：一次 `AskUserQuestion` 确认 `--brand`（应用名）与 `--api-target`（开发环境后端地址，默认 `http://localhost:5000`，可直接用默认值），随后调用 `uniapp-template-setup` 在 `frontend/` 内以项目名 `minigram` 创建。

**此例外不适用于以下场景**（这些场景仍须执行完整澄清流程）：
- 在已有项目（Admin 或小程序模板）上新增业务页面或模块
- 修改或扩展现有项目的功能

### 新功能/新页面需求 —— 必须澄清

当用户提出新功能或页面需求时（非 Admin 模板项目创建），**禁止直接进入编码**，必须先明确需求和功能细节。

**判断标准：** 如果无法直接写出完整的 spec.md（功能范围、交互流程、UI 结构、数据来源均已明确），则需要澄清。

### 澄清规则

1. 提问方式（必须用 `AskUserQuestion` 工具、禁止纯文字提问）、每次题数与选项上限，见 [shared-workflow-rules](../thirdnet-fullstack/references/shared-workflow-rules.md)「澄清规则」。
2. 按以下优先级逐轮澄清：

| 轮次 | 优先级     | 问题示例                      |
| ---- | ---------- | ----------------------------- |
| 1    | 平台与范围 | 目标平台？包含哪些页面/功能？ |
| 2    | 数据与交互 | 数据来源？核心交互流程？      |
| 3    | 设计风格   | 有设计稿？参考风格？          |

3. 进行多轮提问，直到所有需求和功能均已明确。
4. **即使你认为已经理解需求，也至少调用一次 AskUserQuestion 确认平台和范围。**（Admin 与小程序模板项目创建除外——这两类场景使用上述简化的一次性参数确认即可）
5. **框架选型不在澄清范围内**：平台确认后，框架即由「平台技术栈分工总则」锁定（微信小程序/C 端移动 → ThirdNet 小程序模板 uni-app）。第 1 轮澄清平台后，直接向用户**声明**将采用的固定框架，不要把"原生小程序 / Taro / 其他框架"作为选项提供；仅当用户明确反对该总则时才升级讨论。

## 项目结构检查

在开始任何前端开发任务前，先执行项目结构检查。根据检查结果决定后续流程：

### 检查步骤

1. **检查 `frontend/` 目录是否存在**：
   - 不存在 + 新建项目 → 读取 [project-init](references/project-init.md) 执行初始化
   - 不存在 + 修改现有代码 → 使用 AskUserQuestion 确认项目位置

2. **检查根目录是否有零散的前端项目文件**（如 `package.json`、`vite.config.ts`、`src/` 等直接出现在工作区根目录）：
   - 如果存在零散文件，使用 AskUserQuestion 确认：是整合到 `frontend/` 目录结构中，还是在当前位置继续工作

3. **确认目标子系统目录**（如 `frontend/web/`、`frontend/minigram/`）是否存在
   - 管理后台工程由模板安装命令创建（须在 `frontend/` 目录内执行、项目名传 `web`，见 `admin-template-setup` 落点约束），不要再手动预建 `frontend/web` 空目录再往里装

## 文档驱动开发

所有前端开发遵循严格的文档先行流程：

```
需求分析 → changelog.md → spec.md → specs/{页面名}.md → 编码 → 校验
```

### 强制规则

1. **编码前必须先生成子项目级 spec.md** — 覆盖功能架构、技术栈、设计系统。模板创建的项目首次进入功能开发时，`changelog.md` / `spec.md` 尚未生成（模板创建例外不产出它们），先在「文档先行」步骤补建
2. **每个页面的编码前，`specs/{页面名}.md` 必须存在且已完整阅读**
3. **批量页面实现时**：先为所有页面创建 specs，再逐页编码（不要边写 spec 边编码）
4. **代码必须与 spec 保持一致**；大变更须更新 changelog.md
5. **需求变更时先更新 spec 再改代码** — 修改页面功能/交互时，先更新对应 `specs/{页面名}.md`；涉及业务流程、架构或跨页面变更时，同步更新子项目级 spec.md
6. **spec 不存在 → 停止 → 先生成规格文档**

### 新建项目初始化流程

**前置判断**：管理后台 Web（Admin）→ 调用 `thirdnet-fullstack:admin-template-setup` 技能用 `create-thirdnet-admin` 创建（在 `frontend/` 目录内执行、项目名传 `web`），**禁止手动搭建**；用户端 / 小程序 → 调用 `thirdnet-fullstack:uniapp-template-setup` 技能用 `create-thirdnet-uniapp` 创建（在 `frontend/` 目录内执行、项目名传 `minigram`），**禁止手动搭建**（不得用官方脚手架或 `npm create vite` 改造）。

完整分步命令、强制文件三件套（changelog.md / viewer.html / marked.min.js，Web 在 `public/`、小程序在 `src/static/`）与页面 specs 生成顺序，见 [project-init](references/project-init.md)（用 Read 打开）。

**关键**：初始化步骤全部完成前，禁止编写任何业务代码；`frontend/` 目录必须第一步创建，不可延后。

### 页面规格文档

每个页面对应一个 `specs/{页面名}.md`，与 `.vue` 文件一一对应：

1. 读取 [page-spec-template](references/page-spec-template.md) 模板
2. 为每个页面创建 spec，填写：业务目标、功能清单、API 接口、加载与性能、组件架构
3. 所有页面 spec 完成后，才能开始编码

## 模板文件索引与技术栈

- **版本原则**：使用稳定生产版本（非 RC/beta/alpha），优先 LTS；**TypeScript 强制**——业务代码一律 `.ts` 扩展名 + `<script setup lang="ts">`，`src/` 下不写 `.js`（工程根的工具配置如 `eslint.config.js`、`public/` 下的第三方静态资源如 `marked.min.js` 不在此列）
- **Pinia 版本**：Vue 3.5+ / Vite 8+ 项目用 Pinia 3.x；Vue 3.4 / uniapp 项目用 Pinia 2.x
- **移动端锁定**：微信小程序一律 ThirdNet 小程序模板（uni-app，由 `create-thirdnet-uniapp` 创建；禁止原生小程序 / Taro / mpvue），开发用 H5 模式、发布 `mp-weixin`，代码须双端兼容；不另引第三方组件库
- 完整版本矩阵、文档模板索引（project-spec / page-spec / changelog / markdown-viewer / marked-js / SFC 重构六模板）见 [tech-stack-and-templates](references/tech-stack-and-templates.md)（用 Read 打开）

## 演示模式与生产剥离

`VITE_MOCK_ENABLED` 控制开发/演示模式（`true`=演示走 Mock、`false`=生产走真实 API）；生产构建经 `mockDataStripPlugin` + tree-shaking 自动剥离 Mock。每个页面右上角必须有 HelpBubble（Web 用 `ElPopover`/`QuestionFilled`，移动端用 `uni.showModal` 跨端实现），用 `v-if="MOCK_ENABLED"` 而非 `v-show`；辅助文案须用 `MOCK_ENABLED` 条件守卫让生产构建彻底移除（不能仅靠 `v-if`）。Admin 模板项目例外：使用单一 `.env` 文件，详见 `admin-template-setup`；小程序模板的帮助入口文案集中在 `src/config/helpTexts.ts`，三模式 env（development / prototype 开、production 关）见 `uniapp-template-setup`。

> 完整 `mockDataStripPlugin` 源码、tree-shaking 原理与文案剥离代码示例见 `api-typescript-spec` 的 [mock-stripping.md](../api-typescript-spec/references/mock-stripping.md)。

## 项目特定规范

### 接口调用与加载

> Web 与小程序都适用。新建或改造首页 / 仪表盘等多数据区块的页面时，照着写的示例见 [page-loading-examples](references/page-loading-examples.md)（用 Read 打开）。

1. **首页与聚合页用一个汇聚接口。** 首页（`src/views/welcome/index.vue`）、仪表盘 / 工作台 / 概览类页面，进入页面所需的业务数据由**一个**汇聚接口一次返回（Manager 端 `GET /api/manager/{module}/init` 或 `overview`；小程序 `POST /api/app/{module}/init`），不为每个卡片 / 图表各发一个请求。例外须在该页 spec「加载与性能」写明原因：数据已在 store 中；分页、下拉刷新、轮询等需要独立刷新的区块；参数要等用户交互才有的区块。`thirdnet-digital-twin` 生成的 3D 场景页不适用本条（它有自己的加载纪律）。
2. **互不依赖的请求并行发起**（`Promise.all` / `Promise.allSettled`）；只有后一个请求的参数取自前一个的响应时才串行 `await`。并行的请求各自兜底（`.catch` 降级），单块失败不拖垮整页；错误提示遵守下文「并发错误去重」。
3. **store 已有的数据不再请求。** 当前用户 / 角色 / 权限 / 菜单读 `useAuthStore`（登录后一次 `GET /api/manager/auth/info` 已取回）；枚举字典用 `useDict`（`dict` store 幂等加载、并发去重）；同一页面多处用同一份数据时共享同一个 Promise（范本：`stores/auth.ts` 的 `loadingPromise`、`stores/dict.ts` 的 `inflight`）。
4. **列表靠服务端分页。** 列表页用 `useCrudTable`（默认每页 20 条，`page_size` 上限 1000），不一次性拉取并渲染成百上千行。模板没有虚拟滚动组件：数据量大时用分页或懒加载解决，不自引虚拟表格库。
5. **定时与轮询要能停。** 默认不做轮询；确需轮询时，间隔写进页面 spec，并在页面隐藏（Web：`document.visibilitychange`，范本 `useHeartbeat`）、被 keep-alive 缓存（`onDeactivated`）、卸载（`onUnmounted`）时停止或清理。
6. **keep-alive 感知。** `AdminLayout` 对所有内容路由统一套了 `<keep-alive :max="10">`，页面切走再切回不会重新挂载：需要切回时刷新的数据放 `onActivated`，不要为了刷新去绕开缓存。小程序页面没有这个机制（用 `onShow`）。
7. **重型库按需加载。** 图表用模板的 `useECharts`（按需注册 + 惰性初始化 + 卸载 dispose），不整包引入 `echarts`；重型组件用 `defineAsyncComponent(() => import(...))`（范本 `RichTextEditor.vue`）；不在 `main.ts`、`App.vue`、`layouts/`、`router/` 里静态引入业务页面或重型库。

### 按钮防重复点击

> **Admin 模板项目优先**：CRUD 页面用 `useCrudTable`，操作锁用 `useActionLoading`（`isLoading` / `isAnyLoading` / `withLoading`），禁止手写样板。详见 `admin-template-setup`。下方手动模式适用于非 Admin 模板项目或 Admin 中非 CRUD 场景。

所有可交互按钮必须具备防重复点击机制：

- **API 调用按钮（表单提交/删除确认等）** → Loading + disabled（点击即 disable，`try/finally` 恢复，`loading`/`disabled` 绑同一变量）—— Web 与小程序都用 `:loading`/`:disabled`（绑同一变量）
- **搜索输入/筛选切换** → 防抖 Debounce（300-500ms）
- **导出/下载、纯前端 Tab 切换** → 节流 Throttle（300-1000ms）

强制规则：涉及 API 调用的按钮必须用 Loading + disabled，禁止仅靠防抖/节流替代，禁止在点击回调中不做任何保护直接调用 async 函数。

### 并发错误去重

- 多请求失败时错误提示只弹一次，禁止在 `Promise.all` catch 或独立 async catch 中各自弹出
- **移动端兼容**：使用 `uni.xxx` 替代 `window`/`document`，禁止 DOM 操作，H5 专有功能用 `#ifdef H5` 条件编译

### 错误处理

| 场景             | 处理方式           |
| ---------------- | ------------------ |
| 技能文档不存在（含外部技能未安装） | 停止，提示用户检查技能插件安装；外部技能给出 `/plugin install <技能名>@thirdnet-plugins` |
| 参考文档不存在   | 继续工作，记录警告 |
| spec.md 无法创建 | 询问用户           |
| 设计需求不明确   | AskUserQuestion    |

## 项目结构

前端项目统一在工作区根 `frontend/` 下，**按工程分端**：`frontend/web/`（Web，Element Plus）与 `frontend/minigram/`（小程序，ThirdNet 小程序模板）。工程内 `src/` 组织：`api/`（types/ + interfaces/ + modules/ + adapter + request；web 的 Real + 工厂在 `modules/manager/`，小程序用 `{entity}Api.ts` 扁平命名）、`mock/`（api/ + data/，与 API 模块一一对应）、`stores/`、`router/`（**仅 Web 工程**——uniapp 无 vue-router，路由在 `src/pages.json`）、`views/`（Web）或 `pages/`（移动端）、`components/`、`composables/`、`styles/`；changelog 三件套 Web 放 `public/`、小程序放 `src/static/`。

完整目录树与结构适配规则（保留内部目录模式、任何结构偏差记录进 spec.md）见 [project-structure](references/project-structure.md)（用 Read 打开）。

## 开发完成校验

编码完成后，交付前必须逐项检查。每一项对应一条已建立的规则。

### 流程合规

- [ ] spec.md 已生成且内容与实际代码一致
- [ ] changelog.md 已记录本次变更
- [ ] 涉及的页面均有对应的 `specs/{页面名}.md`
- [ ] 编码前已调用所有相关技能
- [ ] 未修改模板内置模块的业务逻辑代码（admin 模板项目：system/、api/、app/ 视图的 script 逻辑及对应 API/Mock 文件保持原样；小程序模板项目：内置页面与 `tracker/`、`bootstrap/`、`adapter.uni.ts`、`utils/` 等受保护模块保持原样，清单见 `uniapp-template-setup`）

### 代码规范

- [ ] 业务代码使用 TypeScript（`.ts` / `<script setup lang="ts">`），`src/` 下无 `.js` 文件（工程根的工具配置与 `public/` 第三方静态资源除外）
- [ ] 枚举使用 `enum` 关键字 + JSDoc，无 union type 或 const object
- [ ] API 模块遵循策略工厂模式（`IXxxApi` + `RealXxxApi` + `MockXxxApi` + `createXxxApi()`）
- [ ] 每个页面右上角有 HelpBubble，使用 `v-if` 而非 `v-show`（小程序模板的帮助入口文案在 `src/config/helpTexts.ts`）
- [ ] 开发辅助文案（HelpBubble content、操作提示等）使用 `MOCK_ENABLED` 守卫，生产构建不含这些字符串
- [ ] 所有可交互按钮具备防重复点击机制（API 按钮：Loading + disabled；其他：防抖/节流）
- [ ] API 调用按钮使用 `try/finally` 确保 loading 状态恢复
- [ ] 多请求失败时错误提示只弹一次（并发错误去重）
- [ ] 首页 / 仪表盘 / 概览类页面进入时只有一个业务汇聚接口，偏离已在页面 spec「加载与性能」写明
- [ ] 互不依赖的初始请求并行发起，没有请求瀑布
- [ ] 未重复请求 store 已有的数据（用户 / 菜单 / 权限 / 字典）；同页同一数据共享 Promise
- [ ] 定时 / 轮询请求在页面隐藏、失活、卸载时停止
- [ ] 重型库与重组件按需加载，未静态进入口 / 布局
- [ ] 类型定义、函数有 JSDoc 中文注释
- [ ] 核心业务逻辑有中文行内注释
- [ ] API 方法和 Store State/Action 有注释说明
- [ ] Admin 模板项目：CRUD 页面使用了 useCrudTable 而非手写分页/搜索/删除样板（非 CRUD 页面除外）
- [ ] Admin 模板项目：弹窗使用了 useDialogFocus 焦点管理
- [ ] Admin 模板项目：表单验证使用了 validators.ts 规则工厂（有匹配规则时）

### 移动端额外检查（仅 minigram / uniapp 项目）

- [ ] **工程骨架校验（硬门槛）**：模板标志齐全——`.template-version.json`（`templateIdentity` 为 `ThirdNet.Uniapp.Minigram`）、`src/api/adapter.uni.ts`、`src/bootstrap/authBootstrap.ts`、`src/tracker/tracker.ts`、`src/manifest.json`、`src/pages.json`——缺任一项说明不是由 `create-thirdnet-uniapp` 创建的工程，**停止交付，按 [project-init](references/project-init.md) 用模板重新创建**
- [ ] 未使用 vue-router（uniapp 路由走 `pages.json` + `uni.navigateTo` / `uni.reLaunch`）
- [ ] 使用 `uni.xxx` 替代 `window`/`document`，无直接 DOM 操作
- [ ] H5 专有功能使用 `#ifdef H5` 条件编译
- [ ] 新页面已在 `src/pages.json` 注册，且 `src/tracker/pageTitles.ts` 的路由→名称映射已同步
- [ ] 颜色只用 `--tn-*` token（`styles/tokens.ts`），无硬编码色值
- [ ] 发布构建命令不带 `:proto`（用 `build:h5` / `build:mp-weixin`）

### 文件结构

- [ ] 页面组件在 `src/views/`（Web）或 `src/pages/`（移动端）
- [ ] API 模块落点照所在工程的既有布局（web：`src/api/modules/manager/`；小程序：`src/api/modules/{entity}Api.ts`），不按端再分组
- [ ] Mock 数据在 `src/mock/data/` 下与 API 模块一一对应
- [ ] Store 在 `src/stores/`；路由在 `src/router/`（仅 Web 工程——uniapp 工程路由在 `src/pages.json`）

### 测试同步（带测试底座时——Admin 解决方案根 `backend/{ProjectName}.Admin/e2e/`）

- [ ] 本次新增 / 变更的页面在 `e2e/business/` 有对应用例：页面能打开并渲染，CRUD 主流程走通，按钮随权限显隐
- [ ] 页面用例带页面冒烟判定：页面特有的标识可见（主体确实渲染），导航后没有 console.error / pageerror / requestfailed / unhandledrejection——只听 pageerror、只看 URL 的不算（`e2e-testing` 的 [case-design](../e2e-testing/references/case-design.md) 第 6.1 节）
- [ ] 用例已跑通（由 `thirdnet-fullstack:e2e-testing` 编排执行；写法见 `e2e/README.md`、`e2e/business/README.md`）；不带测试底座时跳过并在交付说明里写明，不要为此引入底座

### 构建检查（改过 `vite.config.ts`、Mock 实现或路由懒加载时）

E2E 跑在 Vite dev server 上，不经过生产构建；只在 `vite build` 时执行的逻辑（Mock 剥离插件、按 mode / env 的条件编译、自定义 Vite / Rollup 插件、`manualChunks` 分包、环境变量替换）出了问题，E2E 全绿也拦不住。

- [ ] 在 `npm run build` 的产物上冒烟过关键页面（一轮 E2E 之后由 `thirdnet-fullstack:e2e-testing` 做，见其 [production-build](../e2e-testing/references/production-build.md)）；没冒烟的把「生产构建产物未验证」列进交付说明的未覆盖项，不把 dev-mode 全绿当成生产构建已覆盖
- [ ] Mock 数据剥离 / 替换桩保持导出形状：数组导出的桩是 `[]`（或别的可迭代结构），不用 `{}`；对象导出才是 `{}`。Mock 实现只在 `MockXxxApi` 的方法 / 构造函数里读 Mock 数据，不在模块顶层展开——`let stored = [...mockList]` 写在模块顶层时，桩一变成 `{}`，生产包加载该 chunk 就抛 `TypeError`、页面白屏（反例见 `e2e-testing` 的 production-build 第 6 节、`api-typescript-spec` 的 [mock-stripping](../api-typescript-spec/references/mock-stripping.md)「桩必须保持导出形状」）
- [ ] 改过 `vite.config.ts` 的剥离插件：给它补了单测或构建后检查（桩与原导出形状一致），再交付

**发现不合规项时，先修正再交付，不要遗留问题。**

> **交付前最后一步（全栈审查）**：完成上述自检后，调用 `thirdnet-fullstack:fullstack-review` 审查本次变更并产出 `review-report.md`；Stop 收尾检查器在未审查或仍有 Critical/Major 时阻断完成。审查覆盖范围见 [shared-workflow-rules](../thirdnet-fullstack/references/shared-workflow-rules.md)「交付前最后一步（全栈审查）」。

### E2E 测试参考

ThirdNet Admin 模板生成的项目自带测试底座 `e2e/`（位于 Admin 解决方案根 `backend/{ProjectName}.Admin/`，TypeScript + Playwright，接口与界面混合口径）：框架内置模块的全栈回归用例 + 页面对象 + 夹具，以及项目自维护的 `e2e/business/`。新增业务页面后，在 `e2e/business/` 里按底座既有模式补用例——写法以项目内 `e2e/README.md` 为准；用例怎么推导（端点 / 权限串 / 校验规则 → 用例清单）、怎么跑（探测 → 后台执行 → 报告 → 修复闭环）由 `thirdnet-fullstack:e2e-testing` 负责。84 个 spec、24 个目录的索引见 [e2e-test-index](references/e2e-test-index.md)。

> 非 ThirdNet 项目没有这套底座，同样走 `thirdnet-fullstack:e2e-testing`（Python 通道：纯 UI 驱动的 Python 套件，探索代码库生成或往既有 `testing/` 补用例）。两条通道由 `detect` 自动识别，不要混用。
