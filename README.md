# Thirdnet Plugins

Claude Code 全栈开发插件集合，为 .NET 后端和 Vue 前端提供专业开发辅助，并配套全栈协调与文档转换技能。

## 插件列表

### thirdnet-fullstack (v3.7.8)

ThirdNet 全栈 Admin 开发插件，是 ThirdNet 自有前后端开发技能的**唯一来源**——后端 .NET 10 微服务、前端 Vue 3 工程规范与全栈协调技能一体，统一 `thirdnet-fullstack:` 命名空间；通用 Vue 规范与设计方向技能（`vue-best-practices` 等 6 个）不内置，经插件市场引用外部插件，须另行安装。

**后端（.NET 10 微服务）：**

- 微服务项目脚手架生成（Common、Cache、API、Database 分层）
- API 接口开发（仅 GET/POST，Controller 按端分类）
- EF Core 实体模型与 Fluent API 配置
- JWT/Bearer 认证 + RBAC 权限体系（module:entity:action）
- Redis 缓存域（Read-Through + DB 回退，缓存域按 Reader / Remove / Query 三区域组织）
- 后台定时任务（BackgroundRunner）
- PostgreSQL 批量数据操作（BulkCopy）
- 枚举字典自动同步（`[SystemDict]` 反射入库）

**前端（Vue 3，Web + 移动端）：**

- Vue 3 Composition API 开发（`<script setup lang="ts">`）
- Element Plus 组件开发（Web 端）
- 小程序 / H5 双端开发（ThirdNet uni-app 模板 `create-thirdnet-uniapp`，不引第三方组件库）
- TypeScript API 策略工厂模式（接口契约 + Real/Mock 无缝切换）
- Admin 模板 CRUD 页面开发（useCrudTable + PaginationBar + validators）
- 枚举规范（enum + JSDoc）
- Pinia 状态管理 + Vue Router 路由管理
- 设计规范（Apple 设计规范 `design-apple`；创意设计经外部技能 `frontend-design`）

**全栈协调：** 前端先行开发顺序、Admin 模板 CRUD 页面模式、前后端类型映射、RBAC 权限桥接、共享 API 约定同步、全栈项目目录布局、子代理调度（`backend-developer` / `frontend-developer`，隔离重型阶段）、新增模块先冻结契约再让页面开发与后端实现并行。

**文档驱动：** 所有功能变更强制同步 `plan.md → changelog.md → spec.md`，Stop Hook 在文档未更新时阻断完成；PreToolUse 钩子按编辑文件类型强制调用对应技能；Admin 解决方案根（`backend/{ProjectName}.Admin/`）带测试底座 `e2e/` 时，Stop Hook 还要求功能变更有对应用例与测试报告（测试门）。

**使用方式**：全栈场景由 `thirdnet-fullstack` 协调技能进入（可派发 `backend-developer` / `frontend-developer` 子代理）；纯后端/纯前端单侧任务直接用对应 `backend-workflow` / `frontend-workflow` 技能。技能可被 PreToolUse 钩子按文件类型自动触发，或用 Skill 工具手动调用。

### md-to-word (v0.1.2)

将 Markdown 文件转换为 Word (.docx) 文件，支持标题、粗体、斜体、代码、列表、表格等格式。已并入 `thirdnet-fullstack` 插件（技能 `thirdnet-fullstack:md-to-word`）。

### thirdnet-template-upgrade (v0.13.3)

ThirdNet 模板升级操作指南（后端 Admin / Service 与前端 Admin / 小程序模板通用，AI 主导）。已并入 `thirdnet-fullstack` 插件（技能 `thirdnet-fullstack:thirdnet-template-upgrade`）。

## 安装

将本仓库克隆到本地，在 Claude Code 中以 marketplace 方式加载：

```bash
git clone https://github.com/tianbiai/thirdnet-dev.git
```

然后在 Claude Code 中执行 `claude` 打开后，通过 `/plugin marketplace add` 指向本仓库的 `.claude-plugin/marketplace.json`（或仓库根目录），再用 `/plugin install thirdnet-fullstack@thirdnet-plugins` 安装全栈开发插件。

安装 `thirdnet-fullstack` 后，还需安装它引用的 6 个外部技能（从 3.0.0 起不再随插件内置）：`/plugin install vue-best-practices@thirdnet-plugins`，其余 `vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`、`frontend-design` 同样格式。未安装时编辑前端代码会被合规门拦截。安装外部技能需要能访问 GitHub；安装后须重启会话，调用名是 `插件名:技能名`（如 `vue-best-practices:vue-best-practices`）。已装官方市场 `frontend-design` 的机器不必重复安装它。

## 目录结构

```
thirdnet-dev/
├── .claude-plugin/
│   └── marketplace.json              # 插件集合注册清单 (v0.108.0)
├── plugins/
│   └── thirdnet-fullstack/           # 全栈开发插件（v3.7.8）
│       ├── .claude-plugin/           # 只放清单与变更记录：plugin.json、CHANGELOG.md
│       ├── hooks/                    # 钩子注册与脚本（5 个：2 prompt + 3 command），必须在插件根
│       ├── agents/                   # 子代理：backend-developer / frontend-developer
│       ├── skills/                   # 自有技能 24 个：8 后端 + 6 前端 + 1 协调 + 1 审查 + 1 测试 + 7 专项与工具
│       └── README.md
├── scripts/                          # 发版断言 check-layout.mjs（纯规则与测试同目录）
├── docs/superpowers/                 # 设计文档与实施计划
├── 全栈开发手册.md
└── CLAUDE.md
```

## 核心约定

本插件强制执行文档驱动开发流程：

```
需求分析 → 生成 plan.md → 生成 changelog.md → 生成 spec.md → 开发代码 → 同步更新文档
```

所有功能变更必须同步更新文档，Stop Hook 会在文档未更新时阻断完成。Admin 解决方案根带测试底座 `e2e/`（或项目里有 Python 套件 `testing/`）时，功能变更还要有对应用例与晚于它的测试报告，否则同样阻断（测试门）。

## 许可证

MIT License
