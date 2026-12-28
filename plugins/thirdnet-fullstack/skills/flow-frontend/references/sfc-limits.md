# SFC 大型组件拆分（行数上限与四步拆分法）

> ThirdNet 自有规范。原先并入内置的 `vue-best-practices` 副本；该技能改为插件市场引用后迁回本文件，ThirdNet 工程的行数上限以本文件为准。

## SFC 行数上限与大型组件拆分

> 本节定义 `.vue` 文件的强制行数上限、诊断方法和四步拆分法。任何 SFC 触发拆分时都必须遵守。

### 强制行数上限

| 指标 | 警告值 | 必须重构 |
|------|--------|----------|
| 单个 `.vue` 文件总行数 | > 200 行 | > **300 行** |
| `<script>` 块行数（含 `<script setup>`） | > 100 行 | > **200 行** |
| `<template>` 行数 | > 80 行 | > **150 行** |
| `<style>` 块行数（含 `<style scoped>`） | > 60 行 | > **100 行** |

当任何指标达到"必须重构"列时，禁止继续在该文件中添加新功能，必须先完成拆分。

**数行口径**（与守护测试 `countSfc` 一致）：总行数 = 文件按换行切分后的行数，空行、注释、块的首尾标签行都算，文件以换行结尾时再多算 1 行；块行数从任意 `<script>` / `<template>` / `<style>` 起始标签开始计，同类多块累加（不是只数 `<script setup>` / `<style scoped>`）；恰好等于上限不算超，超出才算。守护测试在框架仓参考工程的 `src/__tests__/sfcLineLimits.test.ts`（Web 与小程序各一份，`npm test` 跑，vitest），**不随脚手架包分发**——生成的项目里没有这道自动检查，按本口径自查。

### 诊断 — 为什么文件这么大？

动手拆分前先判断根因：上帝组件（数据+状态+逻辑+UI 混在一起）、重复模板块（应用子组件或 `v-for`）、内联样式膨胀（应提取设计令牌/全局样式）、混合关注点（筛选+排序+分页+表单+弹窗同处一组件）。

### 四步拆分法

1. **状态和副作用 → Composable**：每个独立关注点提取为 `useXxx()`，父组件变成"薄组合层"，只做导入与接线。

   ```vue
   <script setup lang="ts">
   import { useItemList } from './composables/useItemList'
   import { useSearchFilter } from './composables/useSearchFilter'
   import { usePagination } from './composables/usePagination'
   import { useSelection } from './composables/useSelection'
   import { useDetailModal } from './composables/useDetailModal'

   const { items, loading } = useItemList()
   const { searchQuery, statusFilter, filteredItems } = useSearchFilter(items)
   const { currentPage, paginatedItems, totalPages, goToPage } = usePagination(filteredItems)
   const { selectedIds, toggleSelect, bulkDelete } = useSelection()
   const { showDetail, detailItem, openDetail, closeDetail } = useDetailModal()
   </script>
   ```

2. **UI 区域 → 子组件**：模板拆为专注子组件，props in / events out（SearchBar、FilterPanel、DataTable、PaginationBar、DetailModal 等）。Admin 模板工程按 fe-admin「页面壳拆分」的接口约定拆。

3. **跨组件状态 → Pinia Store**：状态被多个非父子组件共享时，移入 Pinia store。

4. **CSS 精简**：`<style scoped>` 超 100 行时，公共样式→全局 CSS、复杂样式→独立 `.css`（`<style scoped src="./X.css">`）、优先通过拆分子组件自然分散样式。

### feature folder 目录结构

**Admin 模板工程**（`frontend/web`）：页面留在 `src/views/{模块路径}/index.vue`——菜单的 `component` 字段只按 `src/views/**` 解析，页面放到别处路由不到；拆出去的子组件与 composable 放同目录的 `components/`、`composables/`（如 `views/app/analytics/` 下两者都有）。`src/components/` 只放跨模块共享的组件（如 `PaginationBar`、`HelpBubble`）。

**非模板工程**需要 2+ 组件的功能使用 feature folder 布局：

```
src/
├── components/
│   └── item-list/                  # 功能目录
│       ├── ItemListPage.vue        # 薄组合层（≤150行）
│       ├── ItemListSearch.vue      # 搜索 UI
│       ├── ItemListTable.vue       # 数据表格 UI
│       ├── ItemListPagination.vue  # 分页 UI
│       ├── ItemListDetail.vue      # 详情弹窗
│       └── composables/
│           ├── useItemList.ts      # 数据获取
│           ├── useSearchFilter.ts  # 搜索筛选
│           ├── usePagination.ts    # 分页逻辑
│           └── useSelection.ts     # 选择逻辑
├── composables/                    # 跨功能共享 composables
├── stores/                         # Pinia stores
├── styles/                         # 全局样式、设计令牌
└── utils/                          # 纯工具函数（无响应式状态）
```

### 常见反模式

| 反模式 | 问题 | 正确做法 |
|--------|------|----------|
| 只搬模板不搬逻辑 | 父组件仍然是巨型 script | 搬模板的同时把对应逻辑也移入 composable 或子组件 |
| 把纯函数包装成 composable | 无响应式状态、无生命周期钩子 | 纯函数放在 `utils/` 目录，不要伪装成 composable |
| 过度拆分小组件 | 20 行的组件没必要再拆 | 只在达到阈值时拆分 |
| 拆分后 props 层层传递 | props 穿透 3+ 层 | 改用 provide/inject 或 Pinia store |

### 拆分检查清单

- [ ] 没有任何 `.vue` 文件超过 300 行
- [ ] 没有 `<script setup>` 超过 200 行
- [ ] 没有 `<style scoped>` 超过 100 行
- [ ] 每个组件职责可以用一句话描述
- [ ] 父组件是薄组合层（仅导入和接线，无业务逻辑）
- [ ] composable 有明确单一职责（数据获取 / 筛选 / 分页 / ...）
- [ ] 跨组件共享状态已移入 Pinia store

