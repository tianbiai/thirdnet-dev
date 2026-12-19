# thirdnet-fullstack

ThirdNet 全栈 Admin 开发插件—— Claude Code 插件，为后端 .NET 10 微服务 + 前端 Vue 3 全栈开发提供技能（领域知识）、子代理（重型阶段隔离）与钩子（合规与文档门）。

是 ThirdNet 自有前后端开发技能的**唯一来源**：后端 .NET 微服务与 ThirdNet 前端工程规范收录于此，统一 `thirdnet-fullstack:` 命名空间；通用 Vue 规范与设计方向技能不内置，经插件市场引用 6 个外部技能（见下「外部技能（引用，6 个）」），安装本插件后需另行安装。

- **版本**：3.8.0（目录清单 `thirdnet-plugins` v0.109.0）
- **许可**：MIT（仅指 ThirdNet 自有技能；外部技能沿用各自上游许可）

## 技术栈

- **后端**：.NET 10 + PostgreSQL + EF Core；ThirdNet.Vibe 框架（自定义模板）；Redis 缓存 + JWT（国密 SM2）认证；仅允许 GET/POST 方法（网关限制）
- **前端**：Vue 3 + Element Plus + Vite（Web 端）；uni-app 小程序模板（H5 + 微信小程序 mp-weixin 双端，`create-thirdnet-uniapp`）
- **全栈协调**：前端先行、Admin CRUD 页面模式、前后端类型映射、RBAC 权限桥接、共享 API 约定同步；新增模块先冻结契约，再让页面开发与后端实现并行；含 `backend-developer` / `frontend-developer` 两个子代理隔离重型阶段

## 技能清单（24 个自有 + 6 个外部引用）

### 后端（8 个 · `.NET`）
| 技能 | 用途 |
|------|------|
| `backend-workflow` | 后端开发入口与路由器、文档驱动开发流程 |
| `net-microservice-generator` | `dotnet new thirdnet-service` 创建微服务 |
| `net-api-developer` | Controller / Service / DTO / API 端点（含首页 / 仪表盘汇聚接口写法） |
| `net-efcore-developer` | 实体 / DbContext / 迁移 / 批量操作（含 PostgreSQL 最佳实践、统计与复杂查询的选型） |
| `net-auth` | 认证（JWT/Basic/ApiKey）与授权（RBAC / `[PermissionAuthorize]`）；需改密令牌服务端强制（`pwd_change_required`、白名单、`ThirdNetGuardOptions`）与框架全局守卫 |
| `net-cache-use` | Redis 缓存域 / 缓存决策（什么数据必须缓存）/ 分布式锁 |
| `net-background-job` | 后台任务（BackgroundRunner）/ 非关键写入异步批量落库 |
| `net-enum-dict` | 枚举字典 / 自定义字典（`[SystemDict]`） |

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

安装后须重启会话；调用名是 `插件名:技能名`（如 `vue-best-practices:vue-best-practices`）。已装官方市场 `frontend-design` 的机器不必重复安装它。安装外部技能需要能访问 GitHub；市场尚未登记时先 `/plugin marketplace add tianbiai/thirdnet-dev`。

外部技能内容随上游更新，本仓库不做修改；ThirdNet 对它们的适用范围约定见 `frontend-workflow` 的「ThirdNet 覆盖约定」。

### 全栈协调（1 个）
| 技能 | 用途 |
|------|------|
| `thirdnet-fullstack` | 全栈功能开发协调——前端先行顺序、类型映射、RBAC 桥接、共享 API 约定同步、子代理调度 |

### 质量保障（1 个）
| 技能 | 用途 |
|------|------|
| `fullstack-review` | 功能开发完成后的全栈代码审查与验证（7 维度），产出 `review-report.md` |

### 测试（1 个）
| 技能 | 用途 |
|------|------|
| `e2e-testing` | 统一 E2E 测试（两条通道，`detect` 自动识别）：ThirdNet 项目的 Admin 解决方案根带测试底座 `e2e/` 时编排——往 `e2e/business/` 补业务用例 → 起隔离环境 → 后台执行（先子集后全量，TS 轮次默认 4 个 worker）→ 报告与风险分级（附录带耗时构成）→ 覆盖对账（功能覆盖率与未覆盖清单，逐条带原因与手工测试建议）→ 修复闭环，只编排、不改底座；**执行前先问执行模式**：自动修复（默认，走修复闭环）或只测不修（列失败与归因、不修复、不隔离）；非 ThirdNet 项目——探索代码库生成纯 UI 驱动的 Playwright（Python）套件 `testing/`（多角色 + 数据范围 + 越权负向，不直连后端），迭代往里补用例。环境 Docker 优先，装不了改配外部测试组件；多个项目可由编排器隔离后同时跑（共享 PostgreSQL / Redis + 每个项目独立的槽位端口 / 测试库 / Redis 键前缀，Admin 模板 0.0.78 起）。小程序用例的运行时可选、默认微信——含微信开发者工具的探测、安装引导与一键部署（`deploy`） |

### 文档交付（1 个）
| 技能 | 用途 |
|------|------|
| `thirdnet-doc-generator` | 基于代码库生成项目交付文档（需求规格 / 系统设计 / 用户手册 / 测试用例，输出 Markdown 可转 Word） |

### 数字孪生（1 个）
| 技能 | 用途 |
|------|------|
| `thirdnet-digital-twin` | 园区 3D 数字孪生模块生成（Vue 3 + Three.js，1920×1080 舞台 + 楼栋切换器 + POI 打点 + 地下车库剖面，多视觉风格 token） |

### 模板升级（1 个）
| 技能 | 用途 |
|------|------|
| `thirdnet-template-upgrade` | 前后端模板升级（`thirdnet-migrate` / `create-thirdnet-admin` / `create-thirdnet-uniapp`），工具出 diff、AI 全量判定并直接升级 |

### 原型同步（1 个）
| 技能 | 用途 |
|------|------|
| `proto-workflow` | 原型分支同步编排（固定命名 `.Proto` 分支 + `svn merge` 双向同步；支持 `.Proto.{Feature}` 并行功能分支与选择性合并，六确认门 A–F） |

### 工具（3 个）
| 技能 | 用途 |
|------|------|
| `md-to-word` | Markdown 转 Word（.docx）转换工具 |
| `thirdnet-mcp-setup` | Postgres MCP 装配（Admin 创建时默认挂 `@bytebase/dbhub`，连接串从 appsettings 读取） |
| `token-usage-analysis` | 当前会话 Token 消耗统计分析（解析 ZCode 会话日志 / Claude Code·WorkBuddy(CLI) 的 /context 与 transcript，先给消耗是否正常的体检总评与异常过大项识别，再给分类占比 + 子代理汇总 + 节省优化建议） |

## 子代理（2 个 · `agents/`）

| 子代理 | 职责 |
|--------|------|
| `backend-developer` | 由协调技能在「后端阶段」派发，按前端契约实现后端模块（强制先调后端技能） |
| `frontend-developer` | 由协调技能在「前端阶段」派发，前端先行产出契约 + CRUD 页面 |

## 钩子（插件根 `hooks/hooks.json`，2 个 prompt 钩子 + 3 个 command 钩子）

- **PreToolUse**：①`Write|Edit` 技能合规门（command 型 `hooks/skill-gate.mjs --pre`，零模型 token：按会话 transcript（主记录 ∪ 同会话 `subagents/` 子代理记录）核验必需技能的 Skill 调用记录，带错误结果的失败调用不计，自有技能认裸名与 `thirdnet-fullstack:` 前缀名；外部技能的调用名是裸名或其所属插件的 `插件名:技能名` 前缀名（实现兼容其他 `插件名:` 别名），不认已失效的 `thirdnet-fullstack:` 旧名，缺失则阻断（阻断原因同时写 stdout JSON 与 stderr：Claude Code 取前者，ZCode 在 exit 2 路径上只取后者）；主 transcript 不可读 / 为空时 fail-open；小程序工程的新建页面要求 `uniapp-template-setup` / `admin-template-setup` / `frontend-design` / `design-apple` 任一，样式要求 `uniapp-template-setup`）；②`Skill` 重复调用守卫（prompt 型：技能正文仍完整可见时阻断重复注入，防上下文等量重复占用；已被压缩/摘要化则放行重调）；③`Read` 拦截（command 型 `hooks/skill-gate.mjs --read`，零模型 token：工作区外的本插件自有技能与 6 个外部技能的 `skills/<名>/SKILL.md` 禁止 Read，改走 Skill 工具；其他插件的技能与用户级技能不受限；工作区内放行以支持插件源码维护；阻断原因同样走 stdout JSON + stderr 双通道）。
- **PostToolUse**（command 型 `--post`，零模型 token）：编辑功能性代码后输出软规范告警（仅 GET/POST、类型化 DTO、Fluent API、单文件单类型、契约层五件套配套检查、文档同步提醒），不阻断。
- **Stop**（1 个 prompt 型，四门合一）：文档门（功能性变更须同步前后端 spec/changelog，脚手架产物与纯 Bug 修复/重构豁免）+ 注释门（中文注释完整性）+ 审查门（功能性变更须通过 `fullstack-review` 且无 Critical/Major；用户明确要求跳过则豁免）+ 测试门（Admin 解决方案根有 `e2e/` 或项目里有 `testing/` 才查：以工作副本变更集为准，功能性变更须有对应用例与晚于它的测试报告，且没有未归因的失败、没有已隔离的 Critical / Major 产品缺陷；用户明确要求跳过或延后则放行，经确认门选「只测不修」且失败都已归因时按延后修复放行；由 `e2e-testing` 产出）。

## 安装

本插件经仓库根 `.claude-plugin/marketplace.json` 注册（`source: ./plugins/thirdnet-fullstack`）。在 Claude Code 中添加本仓库为 marketplace 后启用 `thirdnet-fullstack` 即可；或本地测试：

```bash
claude --plugin-dir /path/to/thirdnet-dev/plugins/thirdnet-fullstack
```

安装本插件后，还需安装它引用的 6 个外部技能（命令见「外部技能（引用，6 个）」）。以 `--plugin-dir` 本地加载时 `thirdnet-plugins` 市场尚未登记，安装外部技能前先执行 `/plugin marketplace add tianbiai/thirdnet-dev`，安装后重启会话。

## 前置条件

- **后端**：.NET 10 SDK（`net10.0`）、EF Core CLI（`dotnet ef`）；Docker（`docker compose` 插件或独立版 `docker-compose`）——模板自带的本地环境（PostgreSQL 16 + Redis 7）靠它起；可访问内部 NuGet 源（地址见 `backend-workflow/references/internal-registry.md`，HTTP 源在 .NET 10 SDK 下添加时要带 `--allow-insecure-connections`）
- **前端**：Node.js（Vite 8 / Vue 3.5）；可访问内部 npm 源（同上）
- **md-to-word**：Python 3 + `python-docx` / `markdown` / `Pillow`（`pip install python-docx markdown Pillow`）
- **token-usage-analysis**：Python 3（仅标准库，无需安装依赖）
- **外部技能**：需可访问 GitHub 安装 6 个外部插件

## 使用方式

- **全栈场景**：由 `thirdnet-fullstack` 协调技能进入（可派发 `backend-developer` / `frontend-developer` 子代理隔离重型阶段）。
- **纯后端 / 纯前端单侧任务**：直接用 `backend-workflow` / `frontend-workflow` 技能。
- **技能可被 PreToolUse 钩子按编辑的文件类型自动触发**，或用 Skill 工具手动调用。

## 开发约定

- 所有文档与 commit message 使用中文。
- 修改插件内容后，**同步更新版本号于五处**并保持一致：`plugin.json`、协调技能 `SKILL.md` 的 `metadata.version`、`marketplace.json` 中 `thirdnet-fullstack` 条目 `version`、本 `README.md` 版本行、仓库根 `CLAUDE.md` 的版本引用；每次改动在 `CHANGELOG.md` 记录条目，marketplace 顶层 `metadata.version` 与之锁步。发版前在仓库根运行 `node scripts/check-layout.mjs`，断言钩子位置、版本号五处一致（插件 README 版本行按格式断言，含目录清单版本；CHANGELOG 首个版本标题须等于 plugin.json 的版本）、自有技能计数、外部技能条目与「过期说法」——框架 / 模板侧已改掉、技能里却照旧口径写回去的说法（菜单对账方式、日期时间格式、类型检查命令、代理占位符位置、Service 目录组织、`e2e/` 所在目录、小程序 web-view 取址、Mock 开关常量、e2e 请求写法等）会直接 FAIL；扫描范围是技能目录下的 `.md`、子代理、仓库级文档、插件 README、清单与钩子的 description、prompt 型钩子的提示词，命中式、豁免词与现行口径逐条列在 `scripts/check-layout-rules.mjs` 的 `STALE_CLAIM_RULES`。
- 变更历史见 [`.claude-plugin/CHANGELOG.md`](.claude-plugin/CHANGELOG.md)。
