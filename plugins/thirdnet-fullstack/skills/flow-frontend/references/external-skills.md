# 外部技能依赖与 ThirdNet 覆盖约定

> 本文件是 `flow-frontend` 技能的附属参考，编码前用 Read 打开：6 个外部技能的来源与安装命令，以及 ThirdNet 对它们的适用范围约定。技能正文只留一句「适用范围内 6 个都装了才能写代码，缺就停」。

## 外部技能依赖检查（编码前必做）

本插件不内置通用 Vue 规范与设计方向技能，它们由外部插件市场提供（清单条目见仓库根 `.claude-plugin/marketplace.json`）：

| 技能 | 来源 |
| ---- | ---- |
| `vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable` | [vuejs-ai/skills](https://github.com/vuejs-ai/skills) |
| `frontend-design` | [anthropics/skills](https://github.com/anthropics/skills) 的 `skills/frontend-design` |

编写适用范围内的前端代码前，先在当前可用技能列表里确认这 6 个技能都存在（用裸名或其所属插件的 `插件名:技能名` 前缀名，如 `vue-best-practices:vue-best-practices`；`thirdnet-fullstack:` 旧前缀已失效）。**任一缺失：停止，不写代码，不用模型自身知识代替**，向用户给出安装命令后等待（Claude Code 的安装命令如下；ZCode 的入口见本段之后）：

```text
/plugin marketplace update thirdnet-plugins
/plugin install vue-best-practices@thirdnet-plugins
/plugin install vue-pinia-best-practices@thirdnet-plugins
/plugin install vue-router-best-practices@thirdnet-plugins
/plugin install vue-jsx-best-practices@thirdnet-plugins
/plugin install create-adaptable-composable@thirdnet-plugins
/plugin install frontend-design@thirdnet-plugins
```

ZCode 没有 `/plugin` 命令，在「设置 → 插件管理 → 发现页」里操作：市场列表里没有 `thirdnet-plugins` 时先点 `+` 添加（填 GitHub 仓库 `tianbiai/thirdnet-dev`），再逐个点 Get 安装这六个插件。

安装后须重启会话。备选：`/plugin marketplace add vuejs-ai/skills` 后 `/plugin install vue-skills-bundle@vue-skills` 一次装齐前 5 个（会多装 3 个技能）；已装官方 `frontend-design@claude-plugins-official` 的机器不必重复安装。

**参考文件在哪个目录**：本仓按 git-subdir 引用这 5 个 vuejs-ai 技能，每个技能的目录就是它那个插件的根（没有 `skills/<名>/` 这一层）。`vue-best-practices` 的参考文件在它 `SKILL.md` 同一层的 `references/`（复数），`vue-pinia` / `vue-router` / `vue-jsx` 三个是 `reference/`（单数），`create-adaptable-composable` 没有参考文件。读它们的参考文件时，以技能清单给出的 `SKILL.md` 所在目录拼相对路径，不要另外假设一层技能目录。

## ThirdNet 覆盖约定

外部技能的内容随上游更新，本仓库不修改。下表是 ThirdNet 对它们的适用范围约定，**冲突时以本表为准**：

| 外部技能 | ThirdNet 约定 | 权威出处 |
| -------- | ------------- | -------- |
| `vue-best-practices` | ① Admin 模板 CRUD 页以单文件模式（`src/views/{module}/index.vue` + `useCrudTable`）为准，其组件拆分建议不强制适用于模板 CRUD 页；拆分适用于非模板项目、复杂自研页面与大型组件重构。② SFC 行数硬上限继续有效：`.vue` > 300 行、`<script setup>` > 200 行、`<template>` > 150 行、`<style scoped>` > 100 行必须重构。③ 小程序模板锁定 Vue 3.4：不用 `useTemplateRef`、`useId`、响应式 props 解构。④ 它标为「必读」的核心 references 不强制通读：以本表与自有技能为准，按需查阅，跳过不算偏离 | ① `fe-admin`「核心原则」；② [sfc-limits](sfc-limits.md)；③ `fe-miniapp`；④ 本表 |
| `vue-pinia-best-practices` | Web 用 Pinia 3.x，小程序用 Pinia 2.x（不用 Pinia 3 专属用法）；Admin CRUD 页筛选由 `useCrudTable` 的 `defaultQuery` 内存管理，不入 URL | SKILL「技术栈与工程判定」；`fe-admin` |
| `vue-router-best-practices` | 仅 Web 工程；小程序禁止 vue-router（`pages.json` + `uni.navigateTo` 等）；无 `src/router/` 时跳过 | SKILL「技术栈与工程判定」的小程序路由例外 |
| `vue-jsx-best-practices` | 默认 SFC；仅模板语法无法表达的动态渲染才用 `.tsx`，且先加载 `vue-best-practices` | SKILL「用到的技能」 |
| `create-adaptable-composable` | `MaybeRef` / `MaybeRefOrGetter` 直接从 `'vue'` 导入（Vue 3.3+ 内置），不自定义类型副本 | 本表 |
| `frontend-design` | 非模板 C 端创意页面的设计方向主导（营销页、官网、海报）；模板 Admin / Web 页面不用它，落地视觉以 `fe-style` 为准，小程序以模板 `--tn-*` token 为准；偏离须记录在页面 spec 并经用户确认 | `fe-style`「何时使用」；`fe-miniapp` |
