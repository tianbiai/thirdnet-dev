# thirdnet-fullstack

ThirdNet 全栈 Admin 开发插件—— Claude Code / ZCode 插件，为后端 .NET 10 微服务 + 前端 Vue 3 全栈开发提供技能（领域知识）、子代理（并行模式下的执行单元）与钩子（合规与文档门）。

是 ThirdNet 自有前后端开发技能的**唯一来源**：后端 .NET 微服务与 ThirdNet 前端工程规范收录于此，统一 `thirdnet-fullstack:` 命名空间；通用 Vue 规范与设计方向技能不内置，经插件市场引用 6 个外部技能（见下「外部技能（引用，6 个）」），安装本插件后需另行安装。

- **版本**：4.11.0（目录清单 `thirdnet-plugins` v0.118.4）
- **许可**：MIT（仅指 ThirdNet 自有技能；外部技能沿用各自上游许可）

## 技术栈

- **后端**：.NET 10 + PostgreSQL + EF Core；ThirdNet.Vibe 框架（自定义模板）；Redis 缓存 + JWT（国密 SM2）认证；仅允许 GET/POST 方法（网关限制）
- **前端**：Vue 3 + Element Plus + Vite（Web 端）；uni-app 小程序模板（H5 + 微信小程序 mp-weixin 双端，`create-thirdnet-uniapp`）
- **全栈协调**：按「建项 → 规划 → 前端开发 → 后端开发 → 测试 → 审查验证 → 文档与交付 → 发布」八个环节推进；前端先行、Admin CRUD 页面模式、前后端类型映射、RBAC 权限桥接、共享 API 约定同步；新增模块先冻结契约。默认在主会话顺序推进，用户要求并行时才用 `backend-developer` / `frontend-developer` 两个子代理同时做页面与后端

## 技能清单（35 个自有 + 6 个外部引用）

自有技能分四层，另有工具技能：**入口**负责流程总图与路由，**阶段**一个环节一个技能，**模块**按端与领域讲编码规则，**手册**讲框架与模板「提供了什么、在哪」，**工具**按需加载（其中 6 个发布运维工具是一套，由阶段 `flow-release` 协调）。「做什么事 → 加载哪些技能」的唯一出处是插件根的 `routing.json`，下面各表的顺序照它排。

### 入口（1 个）
| 技能 | 用途 |
|------|------|
| `thirdnet-fullstack` | 全栈开发总入口：流程总图（八个环节各产出什么）、任务路由（这件事该走哪几步、加载哪些技能）、任务分解（怎么拆成写进 `plan.md` 的任务清单）；默认在主会话顺序推进，用户要求并行时才派子代理 |

### 阶段（8 个）
| 技能 | 用途 |
|------|------|
| `flow-scaffold` | 建项：用模板把项目骨架建起来——后端 `dotnet new thirdnet-admin`、管理后台前端、小程序（可选）、微服务（可选），默认装配 Postgres MCP，写项目根 README 与 `AGENTS.md` 路由，并做建后验证 |
| `flow-plan` | 规划：需求澄清（最多 3 轮）、写后端 `spec.md` / 前端 `spec.md` 与页面规格、把需求分解成任务清单写进 `plan.md`；各类文档模板在这里 |
| `flow-frontend` | 前端开发：契约五件套并冻结 → 页面 → Mock 下验证 → 记 changelog，带回可测清单；另有前端工程的通用约定（接口调用与加载、按钮防重复点击、SFC 行数上限、外部技能依赖） |
| `flow-backend` | 后端开发：按契约实现——实体 → 数据 → 接口 → 权限 → DI → 菜单 → 编译与 Swagger 自查，带回可测清单；另有后端工程的通用约定（架构三层、技术栈版本锚点、配置文件约定、代码注释） |
| `flow-test` | 测试：跑一轮 E2E 并出报告。ThirdNet 项目的 Admin 解决方案根带测试底座 `e2e/` 时只编排——补用例（先出用例清单给用户确认，再落 spec）→ 起隔离环境（Docker 优先）→ 后台执行（先子集后全量）→ 报告与风险分级 → 覆盖对账（功能覆盖率与未覆盖清单）→ 修复闭环；非 ThirdNet 项目生成纯 UI 驱动的 Playwright（Python）套件 `testing/`。**执行前先问执行模式**：自动修复（默认）或只测不修。用户点名「测测试平台」时可对已部署的测试平台跑部署后冒烟（Admin 模板 0.0.89 起，只读档） |
| `flow-review` | 审查验证：功能开发完成后的全栈代码审查（七个维度：前后端规范、跨端契约、业务正确性、性能、安全、文档与流程），产出 `review-report.md` |
| `flow-deliver` | 文档与交付：基于代码库生成交付套件（需求规格 / 系统设计 / 用户手册 / 测试用例，可选数据库表结构文档），输出 Markdown 可转 Word，最后给出交付说明 |
| `flow-release` | 发布（发布套的协调入口）：先定位状态（是否已接入、SVN 待提交、配置是否就绪、最近构建），再按场景编排 SVN 提交与发布分支、按环境配置交接单、Jenkins 构建与部署（测试 → 审批提醒 → 正式）、小程序上传到微信、回滚，最后给出发布回执；不代点审批、不在目标机上执行命令 |

### 模块（11 个）
| 技能 | 用途 |
|------|------|
| `be-api` | 后端接口：Controller / Service / DTO / API 端点（按端分层 Manager / App / Cockpit / Third / Shared，含首页 / 仪表盘汇聚接口写法） |
| `be-data` | 实体 / DbContext / 迁移 / 批量操作（含 PostgreSQL 最佳实践、统计与复杂查询的选型） |
| `be-auth` | 认证（JWT/Basic/ApiKey，API Key 走 `Authorization: Bearer sk-…`）与授权（RBAC / `[PermissionAuthorize]`、终端策略 `ManagerUser` / `ApiKey`、签名换令牌端点专用的 `ApplicationSignature`（只认应用签名，登录令牌不作凭据）、scope 范围授权 `[ProviderAuthorize]`）；需改密令牌服务端强制（`pwd_change_required`、白名单、`ThirdNetGuardOptions`）与框架全局守卫 |
| `be-cache` | Redis 缓存域 / 缓存决策（什么数据必须缓存）/ 分布式锁 |
| `be-job` | 后台任务（BackgroundRunner）/ 非关键写入异步批量落库 |
| `be-dict` | 枚举字典 / 自定义字典的后端写法（`[SystemDict]`、响应 DTO 带 `*_label`、业务判断用枚举成员） |
| `fe-api` | API 接口 TypeScript 规范（策略工厂模式 `IXxxApi`、契约五件套的落点、URL 与 DTO 命名） |
| `fe-admin` | 管理后台前端的页面规则（模板内置模块的保护清单、CRUD 页面开发） |
| `fe-miniapp` | 小程序（uni-app）的页面开发规则与模板内置模块保护 |
| `fe-dict` | 前端枚举字典 / 自定义字典使用（下拉、提交、表格列、筛选、业务判断） |
| `fe-style` | Apple 风格设计系统与 CSS/SCSS 规范 |

### 手册（1 个）
| 技能 | 用途 |
|------|------|
| `framework-guide` | 框架与模板说明书：框架类库与各模板「提供了什么、结构在哪」——Admin 模板、Service 模板、框架类库、管理后台前端脚手架、小程序脚手架与升级工具的包名、目录结构、内置模块、配置节与启动流程；编码规则在模块技能与阶段技能的通用约定里，这里不讲 |

### 工具（14 个）
| 技能 | 用途 |
|------|------|
| `tool-upgrade` | 前后端模板升级（`thirdnet-migrate` / `create-thirdnet-admin` / `create-thirdnet-uniapp`），工具出 diff、AI 全量判定并直接升级 |
| `tool-prototype` | 原型分支同步编排（固定命名 `.Proto` 分支 + `svn merge` 双向同步；支持 `.Proto.{Feature}` 并行功能分支与选择性合并，六确认门 A–F） |
| `tool-mcp` | Postgres MCP 装配（Admin 创建时默认挂 `@bytebase/dbhub`，连接串从 appsettings 读取） |
| `tool-token-usage` | 当前会话 Token 消耗统计分析（解析 ZCode 会话日志 / Claude Code·WorkBuddy(CLI) 的 /context 与 transcript，先给消耗是否正常的体检总评与异常过大项识别，再给分类占比 + 子代理汇总 + 节省优化建议） |
| `tool-md-to-word` | Markdown 转 Word（.docx）转换工具 |
| `tool-digital-twin` | 园区 3D 数字孪生模块生成（Vue 3 + Three.js，1920×1080 舞台 + 楼栋切换器 + POI 打点 + 地下车库剖面，多视觉风格 token） |
| `tool-env-config-extract` | 部署配置提取：扫描 Admin 主工程、各 Service 与前端的配置来源，生成带注释的 `deploy/.env.example`（敏感值全是占位符，标明必填 / 可选 / 必须沿用旧值）与 `docs/deployment-config.md`；前端 `VITE_*` 构建时变量单独列出；旧服务器配置可逐键对比迁移 |
| `tool-svn-release` | SVN 提交与分支：核对/补齐忽略规则、提交（计划 → 用户确认 → 执行，回报修订号）、按需建发布分支、合并、打标签、发布日志；原型分支不归这里 |
| `tool-config-export` | 配置交接：从 `deploy/.env.example` 按环境生成空值填写件、检查未填项（只列键名）、对比键变化、导出不含任何值的配置交接单 |
| `tool-deploy-standard` | 接入发布标准：用框架的项目模板生成 `deploy/project.json`、`ci/Jenkinsfile[.<component>]`、`ci/release-manifest.json` 与运维清单，做静态自检；可执行框架留在仓库根 / 运维受控目录 |
| `tool-jenkins-admin` | Jenkins 供给：插件、脚本批准、凭据、用户令牌、角色、全局变量、节点、项目 Job、框架版本、环境清单、备份，以及配置快照与漂移比对；写操作先展示计划，确认后执行 |
| `tool-jenkins-release` | Jenkins 发布：触发构建 / 部署 / 回滚（必填参数显式传齐）、等待（成功 0 / 失败 2 / 挂起审批 10 / 超时 11）、读状态与日志、查待审批输入；不审批 |
| `tool-release-maintain` | 发布运维：巡检、按 Jenkins 构建记录做发布审计、备份与恢复演练、框架升级与目标机变更编排、排障、新项目接入与 Octopus 迁移的验收；目标机只出命令清单 |
| `tool-sec-test` | 安全测试：对跑着的实例做授权门、自动基线探针、依赖漏洞、ZAP / nuclei 扫描与 OWASP 清单的 AI 探测，出安全报告并走修复闭环；只打授权目标、非测试库默认只读，不改产品代码 |

### 外部技能（引用，6 个 · 不随插件内置）

经仓库根 `.claude-plugin/marketplace.json` 引用，安装本插件后须另行安装；前端开发环节会在编码前检验是否已安装。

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

安装后须重启会话；调用名是 `插件名:技能名`（如 `vue-best-practices:vue-best-practices`）。已装官方市场 `frontend-design` 的机器不必重复安装它。安装外部技能需要能访问 GitHub；市场尚未登记时先 `/plugin marketplace add tianbiai/thirdnet-dev`。ZCode 没有 `/plugin` 命令：在「设置 → 插件管理 → 发现页」里先点 `+` 添加市场 `tianbiai/thirdnet-dev`，再逐个点 Get 安装，装完重启会话。

外部技能内容随上游更新，本仓库不做修改；ThirdNet 对它们的适用范围约定见 `flow-frontend`「外部技能依赖」。

## 旧名对照

4.0.0 把 24 个技能按项目开发流程重排为四层加一组工具、共 26 个，入口 `thirdnet-fullstack` 没有改名，其余 23 个改名如下（另有 `flow-plan`、`framework-guide` 两个新技能没有旧名）。旧名不再保留别名，按旧名调用会失败。

| 旧名 → 新名 | 说明 |
|------|------|
| `backend-workflow` → `flow-backend` | 后端开发环节；其中的需求规划拆入 `flow-plan` |
| `frontend-workflow` → `flow-frontend` | 前端开发环节；其中的需求规划拆入 `flow-plan` |
| `net-microservice-generator` → `flow-scaffold` | 并入建项环节的微服务创建步骤 |
| `admin-template-setup` → `fe-admin` | 安装章节并入 `flow-scaffold`，模板结构说明并入 `framework-guide` |
| `uniapp-template-setup` → `fe-miniapp` | 同上 |
| `net-api-developer` → `be-api` | — |
| `net-efcore-developer` → `be-data` | — |
| `net-auth` → `be-auth` | — |
| `net-cache-use` → `be-cache` | — |
| `net-background-job` → `be-job` | — |
| `net-enum-dict` → `be-dict` | — |
| `api-typescript-spec` → `fe-api` | — |
| `vue-enum-dict` → `fe-dict` | — |
| `design-apple` → `fe-style` | — |
| `fullstack-review` → `flow-review` | 审查验证环节 |
| `e2e-testing` → `flow-test` | 测试环节 |
| `thirdnet-doc-generator` → `flow-deliver` | 文档与交付环节 |
| `thirdnet-template-upgrade` → `tool-upgrade` | — |
| `proto-workflow` → `tool-prototype` | — |
| `thirdnet-mcp-setup` → `tool-mcp` | — |
| `token-usage-analysis` → `tool-token-usage` | — |
| `md-to-word` → `tool-md-to-word` | — |
| `thirdnet-digital-twin` → `tool-digital-twin` | — |

## 子代理（2 个 · `agents/`）

两个子代理都是 `thirdnet-fullstack` 在**并行模式**（用户明确要求用子代理并行时）下派发的执行单元；默认流程在主会话顺序推进，不派发它们。

| 子代理 | 职责 |
|--------|------|
| `backend-developer` | 按前端已冻结的契约实现后端模块（强制先调 `flow-backend` 与 `be-*` 模块技能），带回端点清单与可测清单 |
| `frontend-developer` | 前端先行：产出契约 + CRUD 页面（强制先调 `flow-frontend`、`fe-*` 模块技能与外部技能），带回接口契约、类型清单与可测清单 |

## 钩子（插件根 `hooks/hooks.json`，2 个 prompt 钩子 + 3 个 command 钩子）

- **PreToolUse**：①`Write|Edit` 技能合规门（仅 Claude Code 拦截写入；command 型 `hooks/skill-gate.mjs --pre`，零模型 token：按会话 transcript（主记录 ∪ 同会话 `subagents/` 子代理记录）核验必需技能的 Skill 调用记录，带错误结果的失败调用不计，自有技能认裸名与 `thirdnet-fullstack:` 前缀名；外部技能的调用名是裸名或其所属插件的 `插件名:技能名` 前缀名（实现兼容其他 `插件名:` 别名），不认已失效的 `thirdnet-fullstack:` 旧名，缺失则阻断（阻断原因同时写 stdout JSON 与 stderr：Claude Code 取前者，ZCode 在 exit 2 路径上只取后者）；「路径 → 必需技能」的规则取自插件根 `routing.json`，清单缺失或不是合法 JSON 时放行；小程序工程的新建页面要求 `fe-miniapp` / `frontend-design` 任一，样式要求 `fe-miniapp`；transcript 缺失、为空或无可识别行时放行（fail-open）——ZCode 传给钩子的是空的临时 transcript，合规门在 ZCode 上不拦截，技能调用靠执行者自觉）；②`Skill` 重复调用守卫（prompt 型：技能正文仍完整可见时阻断重复注入，防上下文等量重复占用；已被压缩/摘要化则放行重调）；③`Read` 拦截（command 型 `hooks/skill-gate.mjs --read`，零模型 token：工作区外的本插件自有技能与 6 个外部技能的 `skills/<名>/SKILL.md` 禁止 Read，改走 Skill 工具；其他插件的技能与用户级技能不受限；工作区内放行以支持插件源码维护；阻断原因同样走 stdout JSON + stderr 双通道）。
- **PostToolUse**（command 型 `--post`，零模型 token）：编辑功能性代码后输出软规范告警（仅 GET/POST、匿名对象返回、路由格式、Fluent API、单文件单类型、契约层五件套配套检查、文档同步提醒），不阻断。改了入库的 `appsettings*.json`（开发 / 生产 / 预发 / 测试等各环境配置文件除外）、Dockerfile、compose 文件时另提示「交付前用 `tool-env-config-extract` 刷新 `deploy/.env.example`」。检查范围按工具划分：片段内可直接判定的违规（禁用动词、匿名对象返回、不合规 `[Route(`、模型文件的定长 varchar 与数据注解）对 Write 与 Edit 都查，Edit 的 `new_string` 里出现即告警；「缺 `[ProducesResponseType]`、缺权限标注」这类属性存在性检查与「DbContext ApplyConfiguration 与 Fluent API 拆分、单文件单类型、前端 Real + 工厂」这类整文件完整性检查只对 Write 生效——Edit 传入的是片段，属性可能标在片段外，按片段判缺失是误报（数据注解的 `[DbBulk]` 例外按落盘后的整文件判断，读不到文件时只看片段）。
- **Stop**（1 个 prompt 型，四门合一）：文档门（功能性变更须同步前后端 spec/changelog，脚手架产物与纯 Bug 修复/重构豁免）+ 注释门（中文注释完整性）+ 审查门（功能性变更须通过 `flow-review` 且无 Critical/Major；用户明确要求跳过则豁免）+ 测试门（Admin 解决方案根有 `e2e/` 或项目里有 `testing/` 才查：以工作副本变更集为准，功能性变更须有对应用例（Admin 模板 0.0.81 起，新增 / 变更的端点还须登记在 `e2e/business/permission-matrix.mjs`）与晚于它的测试报告，且没有未归因的失败、没有本项目自己隔离的 Critical / Major 产品缺陷（底座自带的隔离不算——有没有、有几条以结果附录第 5 节的【底座自带的隔离】标签为准，随模板版本变）；用户明确要求跳过或延后则放行，经确认门选「只测不修」且失败都已归因时按延后修复放行；由 `flow-test` 产出）。

## 安装

本插件经仓库根 `.claude-plugin/marketplace.json` 注册（`source: ./plugins/thirdnet-fullstack`）。在 Claude Code 中添加本仓库为 marketplace 后启用 `thirdnet-fullstack` 即可；或本地测试：

```bash
claude --plugin-dir /path/to/thirdnet-dev/plugins/thirdnet-fullstack
```

安装本插件后，还需安装它引用的 6 个外部技能（命令见「外部技能（引用，6 个）」）。以 `--plugin-dir` 本地加载时 `thirdnet-plugins` 市场尚未登记，安装外部技能前先执行 `/plugin marketplace add tianbiai/thirdnet-dev`，安装后重启会话。

## 前置条件

- **后端**：.NET 10 SDK（`net10.0`）、EF Core CLI（`dotnet ef`）；Docker（`docker compose` 插件或独立版 `docker-compose`）——模板自带的本地环境（PostgreSQL 16 + Redis 7）靠它起；可访问内部 NuGet 源（地址见 `framework-guide/references/registries.md`，HTTP 源在 .NET 10 SDK 下添加时要带 `--allow-insecure-connections`）
- **前端**：Node.js（Vite 8 / Vue 3.5）；可访问内部 npm 源（同上）
- **tool-md-to-word**：Python 3 + `python-docx` / `Pillow`（`pip install python-docx Pillow`）
- **tool-token-usage**：Python 3（仅标准库，无需安装依赖）
- **发布套**（`tool-svn-release`、`tool-config-export`、`tool-deploy-standard`、`tool-jenkins-admin`、`tool-jenkins-release`、`tool-release-maintain`）：Node.js（零依赖脚本）+ 命令行 `svn` 1.9+（提交与分支）+ `bash` 与 `curl`（调 Jenkins）；发布凭据经环境变量或用户级文件提供，不进项目。接入发布标准还需要公司侧的 Jenkins（必需插件见运维手册）与 SVN；技能本身不连目标机
- **外部技能**：需可访问 GitHub 安装 6 个外部插件

## 使用方式

- **全栈场景**：由 `thirdnet-fullstack` 进入，按它的任务路由逐环节加载阶段技能（默认在主会话顺序推进；用户要求并行时才派发 `backend-developer` / `frontend-developer`）。
- **建项**：`flow-scaffold`；**纯后端 / 纯前端单侧任务**：直接用 `flow-backend` / `flow-frontend`；**查框架与模板结构**：`framework-guide`。
- **提交、发布、回滚、接入发布标准、发布运维**：由 `flow-release` 进入，按它的场景编排加载发布工具；审批只在 Jenkins 页面由人点击，技能只提醒。
- **写代码前须用 Skill 工具加载对应技能**；Claude Code 上 PreToolUse 钩子按编辑的文件类型核验，未加载对应技能时拦截写入并提示调用（钩子不自动加载技能）；ZCode 上没有这道拦截，是否加载靠自觉（差异见仓库根 `CLAUDE.md`「已知差异」）。另：ZCode 当前版本给模型的技能清单不带 description（只有技能名与路径），技能不会自动触发——任务开头点名 `/thirdnet-fullstack:<技能名>`，或靠 `flow-scaffold` 建项时在项目根生成的 `AGENTS.md`（任务 → 该加载的技能，取自 `routing.json`；ZCode 每次会话与子代理都加载它，Claude Code 在项目没有 `CLAUDE.md` 时默认读它，已有 `CLAUDE.md` 时由脚本补一行 `@AGENTS.md`；已有项目在项目根跑 `node <技能目录>/scripts/gen-agents-md.mjs` 补一份，`<技能目录>` 指插件里 `flow-scaffold` 的目录）。

## 开发约定

- 所有文档与 commit message 使用中文。
- 修改插件内容后，**同步更新版本号于五处**并保持一致：`plugin.json`、入口技能 `SKILL.md` 的 `metadata.version`、`marketplace.json` 中 `thirdnet-fullstack` 条目 `version`、本 `README.md` 版本行、仓库根 `CLAUDE.md` 的版本引用；每次改动在 `CHANGELOG.md` 记录条目，marketplace 顶层 `metadata.version` 与之锁步。发版前在仓库根运行 `node scripts/check-layout.mjs`，断言钩子位置、版本号五处一致（插件 README 版本行按格式断言，含目录清单版本；CHANGELOG 首个版本标题须等于 plugin.json 的版本，首个版本条目须含「### 测试」「### 未验证」两节）、自有技能计数、外部技能条目与「过期说法」——框架 / 模板侧已改掉、技能里却照旧口径写回去的说法（菜单对账方式、日期时间格式、类型检查命令、代理占位符位置、Service 目录组织、`e2e/` 所在目录、小程序 web-view 取址、Mock 开关常量、e2e 请求写法等）会直接 FAIL；扫描范围是技能目录下的 `.md`、子代理、仓库级文档、插件 README、清单与钩子的 description、prompt 型钩子的提示词，命中式、豁免词与现行口径逐条列在 `scripts/check-layout-rules.mjs` 的 `STALE_CLAIM_RULES`。同一扫描另有「不写死」一组（`VOLATILE_FACT_RULES`）：随发版变化的事实不写死——测试底座的规模与耗时只在 flow-test 的 ts-test-index.md（快照），「现行基线」说法只在 framework-guide「校准基线」，手册里的清单计数不写。4.0.0 起还断言技能体系结构：`routing.json` 合法、入口技能三张表与清单一致、发布编排（4.2.0：`flow-release` 场景编排表里的任务 id 都在清单的 `tasks` 里）、技能写作约定（描述三句、≤ 300 字符）、执行规则一致（flow-backend / flow-frontend 逐字相同）、插件 README 五层技能清单与 `layers` 一致，以及规则的单一出处（九条内容只许出现在归属文件，见 `SINGLE_SOURCE_RULES`）与参考文件孤儿（每个技能 `references/` 下的文件须被本技能引用）；23 个旧技能名按过期说法处理（迁移对照表与带日期的历史行除外）。4.4.0 再加两组：「宿主中立」（`HOST_NEUTRAL_RULES`——派子代理的工具名两种宿主各写一个、命令用 `<技能目录>` 而不用 `${CLAUDE_PLUGIN_ROOT}`、技能不自己写 `svn commit -m` 步骤）与「篇幅」（`SKILL_SIZE_BUDGET`——逐技能记入口正文与 `references/` 的字符数预算，超出即 FAIL）。「环境信息」的项目名单同批扩到框架仓库名与个人机器路径。4.5.1 另断言「金丝雀用例」的结构：各技能 `evals/evals.json` 里 `canary: true` 的用例（每次发版前全量跑的行为回归）字段齐、断言类型认识、沙箱夹具在位、总数 8–12 条；做法见仓库 `docs/金丝雀行为回归.md`。
- 新增或改名技能时要动哪些地方、技能骨架与描述怎么写，见仓库根 `CLAUDE.md` 的「技能编写约定」。
- 变更历史见 [`.claude-plugin/CHANGELOG.md`](.claude-plugin/CHANGELOG.md)。
