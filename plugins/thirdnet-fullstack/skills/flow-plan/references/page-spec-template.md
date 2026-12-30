# [页面名称]

> 页面级规格说明，与 `[页面名].vue` 一一对应。

## 必读技能文档

| 优先级 | 技能 | 适用场景 |
|--------|------|----------|
| ⭐⭐⭐ | `vue-best-practices` | Vue 组件设计原则 |
| ⭐⭐ | `fe-style` | 落地视觉与 CSS/SCSS 规范（模板 Admin / Web 工程强制） |
| ⭐⭐ | `frontend-design` | 仅非模板的 C 端创意页面（营销页、官网、海报）确定设计方向时；Admin 模板页面不需要 |

---

## 业务与功能

### 核心目标

[该页面解决什么问题？用户价值是什么？]

### 功能清单

| 优先级 | 功能 | 描述 |
|--------|------|------|
| P0 | [功能1] | [描述] |
| P0 | [功能2] | [描述] |
| P1 | [功能3] | [描述] |

### 强制要求

> ⚠️ 页面页头必须有帮助入口：`HelpBubble`（Mock 模式的开发帮助）与 `ModuleHelp`（非 Mock 模式、给使用者看的模块帮助）两个都接，点击显示页面说明。

**帮助气泡规范**（由 `MOCK_ENABLED` 控制；Admin 模板用现成的 `HelpBubble` / `ModuleHelp` 组件，放在 `page-header` 里，照 `src/views/api/blacklist/index.vue` 写）：
- **两个组件同时接入、按模式互斥渲染**：`HelpBubble` 给开发看（Mock 模式），`ModuleHelp`（`moduleHelp = { purpose, scenarios }`）给使用者看（非 Mock 模式）——任一模式下页头只有一个问号。内容阈值由参考工程的覆盖守护 `src/__tests__/components/moduleHelp.test.ts` 把关（生成项目不带测试、没有 `npm test`）（用途不少于 20 字、场景不少于 3 条），写法与要求见 `fe-admin`「ModuleHelp」
- **条件渲染**：`HelpBubble` 组件内部已用 `v-if="MOCK_ENABLED"`（`@/config` 导出的常量）守卫，演示模式显示，生产模式完全移除（DOM 中无残留）
- **图标**：`QuestionFilled` 或类似图标
- **交互**：点击弹出帮助内容（气泡/Popover/Drawer）
- **小程序工程的做法**：右上角帮助入口是 `<view v-if="XXX_HELP" @tap="onHelpTap">?</view>`，点击用 `uni.showModal` 弹出；文案集中在 `src/config/helpTexts.ts`（`INDEX_HELP`、`LOGIN_HELP` 等常量，同样用 `MOCK_ENABLED` 守卫）——小程序新增页面时在该文件登记文案，不在页面里写字面量（见 `fe-miniapp`）
- **内容**：页面功能说明、业务流程、注意事项
- **安全**：禁止使用 `v-show`，必须用 `v-if` 确保生产环境无信息泄露
- **文案剥离**：帮助文案必须通过 `MOCK_ENABLED` 条件守卫定义，生产环境 `MOCK_ENABLED` 静态为 `false`，触发 tree-shaking 彻底移除字符串：
  ```typescript
  // ✅ 正确
  const helpContent = MOCK_ENABLED ? '页面说明文字' : ''
  // ❌ 错误：字符串会进入生产 bundle
  const helpContent = '页面说明文字'
  ```

### 交互要点

| 触发条件 | 响应行为 |
|----------|----------|
| [交互1] | [响应] |
| [交互2] | [响应] |

---

## 内容规划

### 信息架构

```
[页面名称]
├── [模块A]
│   ├── [子模块A1]
│   └── [子模块A2]
├── [模块B]
└── [模块C]
```

### 数据来源

- **数据类型**：[列表/单据/配置/...]
- **数据源**：Mock 数据 ←→ API 接口 ←→ DTO（落点按工程：web `mock/data/manager/{模块名}.ts`、`api/modules/manager/{模块名}.ts`、`api/types/{模块名}.ts`；小程序 `mock/data/{实体}.ts`、`api/modules/{实体}Api.ts`、`api/types/{实体}.ts`）
- **关键字段**：`field1`: [说明], `field2`: [说明]

#### API 接口规范

> 遵循 `fe-api` 技能规范
> - API 模块（web `api/modules/manager/{module}.ts`；小程序 `api/modules/{entity}Api.ts`）采用策略工厂模式：定义 `IXxxApi` 接口契约 + `RealXxxApi`（HTTP）+ `MockXxxApi`（本地数据）+ `createXxxApi()` 工厂函数
> - Mock 数据（web `mock/data/manager/{module}.ts`；小程序 `mock/data/{entity}.ts`）使用 `import type` 保证类型一致，枚举使用 `import` 引入
> - DTO 类型 `api/types/{module}.ts`（小程序为 `{entity}.ts`），通用类型 `api/types/common.ts`（web 另有 `enums.ts`）
> - 路径 `/api/{endpoint}/{模块名}/{操作}`，`{endpoint}` 由工程所属端决定（admin=`manager`、小程序=`app`、第三方=`third`），直接返回数据或 `PaginatedResponse<T>`，禁止 `code` 字段
> - **小程序工程的业务端点一律 POST + JSON body**（列表、详情也是），URL 前缀 `/api/app`
> - **字段命名强制 snake_case**：所有 API 入参、出参、Mock 数据的字段名必须使用 `snake_case`（如 `order_id`、`created_at`、`user_name`），与后端 DTO 保持一致，禁止使用 `camelCase`
> - 通过 `.env` 中 `VITE_MOCK_ENABLED=true/false` 无缝切换 Real/Mock，业务代码零修改

| 接口 | 方法 | 路径 | 入参 | 出参 | Mock 数据文件 |
|------|------|------|------|------|--------------|
| [接口1] | GET/POST | `/api/{endpoint}/{module}/list` | `{ param_name }` | `{ field_name }` | `mock/data/{module}.ts` |
| [接口2] | GET/POST | `/api/{endpoint}/{module}/list` | `{ param_name }` | `{ field_name }` | `mock/data/{module}.ts` |

#### 加载与性能

> 规则见 `flow-frontend`「通用交互约定 → 接口调用与加载」；审查时按本节的声明对照代码。

- **页面类型**：[CRUD 列表 / 表单 / 首页·仪表盘·概览 / 其他]
- **进入页面时的业务请求数**：[N]（store 已缓存的不计；首页 / 仪表盘 / 概览类须为 1 个汇聚接口）
- **偏离说明**：[请求数 > 1 的原因；无则填「—」]
- **并行 / 串行**：[互不依赖的请求用 `Promise.all`；串行处写明依赖关系]
- **复用的 store 数据**：[`useAuthStore` 的用户 / 菜单 / 权限、`useDict` 的字典 …]
- **定时 / 轮询**：[无 / 间隔；页面隐藏、失活、卸载时如何停止]

---

## 布局与组件

> 必须遵循 `vue-best-practices` 核心原则：单一数据源、Props down/Events up、组件小型化。

### 整体布局

- **布局模式**：[单栏/双栏/网格/自由]
- **容器宽度**：[固定/流式/混合]

### 组件架构

```
[页面名].vue
├── [子组件A].vue    # 职责：[描述]
├── [子组件B].vue    # 职责：[描述]
└── composables/
    ├── use[A].ts    # 职责：[描述]
    └── use[B].ts    # 职责：[描述]
```

> Admin 模板 CRUD 页采用单文件模式（`index.vue` + `useCrudTable`），不强制按组件拆分；下列检查适用于复杂自研页面与大型组件重构，其中 SFC 行数上限对两者都适用（见 `fe-admin`「核心原则」）。

**组件拆分检查**：
- [ ] 已拆分为小型、专注的组件
- [ ] 复杂逻辑已提取到 composables
- [ ] UI 部分已拆分为子组件（props in, events out）
- [ ] 所有 `.vue` 文件不超过 300 行（详见 [sfc-limits](../../flow-frontend/references/sfc-limits.md)）
- [ ] 父组件是薄组合层，无业务逻辑

### 响应式适配

> 小程序项目（uni-app）必须以 H5 模式开发和验证，代码需兼容微信小程序（mp-weixin）；尺寸用 rpx，颜色只用 `--tn-*` token

- **桌面端（≥1200px，模板 `--breakpoint-xl`）**：[布局描述]
- **平板端（768-1199px，`--breakpoint-md` 起）**：[布局调整]
- **移动端（<768px）**：[布局调整]

---

## 视觉规范

> Web 工程的落地视觉以 `fe-style` 为强制规范；非模板的 C 端创意页面遵循 `frontend-design` 技能规范、避免通用 AI 美学；小程序只用模板的 `--tn-*` token。偏离须记录在本 spec 并经用户确认。

### 设计风格

- **设计目的**：[这个界面解决什么问题？]
- **设计基调**：[极简主义/极繁主义/复古未来主义/...]
- **差异化亮点**：[什么让这个设计难以忘怀？]

### 严禁使用

> 同子项目 spec.md 设计系统的"严禁使用"规范（通用字体、紫色渐变、预测性布局等）

### 组件状态

| 状态 | 描述 |
|------|------|
| 默认态 | [描述] |
| 悬停态 | [描述] |
| 激活态 | [描述] |
| 禁用态 | [描述] |
| 加载态 | [描述] |

### 动画效果

- **页面加载**：[描述]
- **列表过渡**：[描述]
- **悬停微交互**：[描述]
