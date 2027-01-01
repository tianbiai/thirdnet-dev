# Thirdnet Plugins

Claude Code / ZCode 全栈开发插件集合，为 .NET 后端和 Vue 前端提供专业开发辅助，并配套全栈协调与文档转换技能。

## 插件列表

### thirdnet-fullstack (v4.10.0)

ThirdNet 全栈 Admin 开发插件，是 ThirdNet 自有前后端开发技能的**唯一来源**——后端 .NET 10 微服务、前端 Vue 3 工程规范与全栈协调技能一体，统一 `thirdnet-fullstack:` 命名空间；通用 Vue 规范与设计方向技能（`vue-best-practices` 等 6 个）不内置，经插件市场引用外部插件，须另行安装。

**技能体系（四层加一组工具，共 35 个自有技能）**——按项目开发流程组织：

- **入口（1）** `thirdnet-fullstack`：流程总图（建项 → 规划 → 前端开发 → 后端开发 → 测试 → 审查验证 → 文档与交付 → 发布）、任务路由、任务分解
- **阶段（8）** `flow-scaffold` 建项 · `flow-plan` 规划 · `flow-frontend` 前端开发 · `flow-backend` 后端开发 · `flow-test` 测试 · `flow-review` 审查验证 · `flow-deliver` 文档与交付 · `flow-release` 发布（发布套的协调入口）
- **模块（11）** 后端 `be-api`（接口）、`be-data`（实体与查询）、`be-auth`（认证与授权）、`be-cache`（缓存域）、`be-job`（后台任务）、`be-dict`（字典）；前端 `fe-api`（契约层）、`fe-admin`（管理后台页面）、`fe-miniapp`（小程序页面）、`fe-dict`（字典使用）、`fe-style`（样式）
- **手册（1）** `framework-guide`：框架类库与各模板「提供了什么、结构在哪」
- **工具（14）** `tool-upgrade` 模板升级 · `tool-prototype` 原型分支同步 · `tool-mcp` Postgres MCP 装配 · `tool-token-usage` Token 消耗分析 · `tool-md-to-word` Markdown 转 Word · `tool-digital-twin` 园区数字孪生 · `tool-env-config-extract` 部署配置提取 · `tool-sec-test` 安全测试；发布运维六个（由 `flow-release` 协调）：`tool-svn-release` SVN 提交与发布分支 · `tool-config-export` 按环境配置交接单 · `tool-deploy-standard` 接入发布标准 · `tool-jenkins-admin` Jenkins 供给 · `tool-jenkins-release` Jenkins 构建与部署 · `tool-release-maintain` 发布运维

**文档驱动：** 所有功能变更必须同步更新对应的 `changelog.md` 与 `spec.md`（`plan.md` 须存在，只在变更影响服务拆分 / 开发顺序 / 里程碑时才要求本次已更新），Stop Hook 在文档未更新时阻断完成；Claude Code 的 PreToolUse 钩子按编辑文件类型核验对应技能是否已加载，未加载则拦截写入并提示调用（钩子不自动加载技能；ZCode 上不拦截，靠自觉）；Admin 解决方案根（`backend/{ProjectName}.Admin/`）带测试底座 `e2e/` 时，Stop Hook 还要求功能变更有对应用例与测试报告（测试门）。

**使用方式**：全栈场景由 `thirdnet-fullstack` 进入，按任务路由逐环节加载阶段技能（默认在主会话顺序推进，用户要求并行时才派发 `backend-developer` / `frontend-developer` 子代理）；纯后端 / 纯前端单侧任务直接用 `flow-backend` / `flow-frontend`，建项用 `flow-scaffold`，查框架与模板结构用 `framework-guide`；提交、发布、回滚、接入发布标准与发布运维由 `flow-release` 进入（审批只在 Jenkins 页面由人点击，技能只提醒）。写代码前用 Skill 工具加载对应技能；Claude Code 的 PreToolUse 钩子按文件类型核验，未加载会拦截写入（ZCode 上不拦截，靠自觉）。ZCode 当前版本给模型的技能清单不带描述、自动触发不可靠：任务开头点名 `/thirdnet-fullstack:<技能名>`；`flow-scaffold` 建项会在项目根生成 `AGENTS.md`（任务 → 该加载的技能），ZCode 每次会话与子代理都加载它，Claude Code 在项目没有 `CLAUDE.md` 时也读它。

### tool-md-to-word (v0.2.0)

将 Markdown 文件转换为 Word (.docx) 文件，支持标题、粗体、斜体、代码、列表、表格等格式。已并入 `thirdnet-fullstack` 插件（技能 `thirdnet-fullstack:tool-md-to-word`）。

### tool-upgrade (v0.15.0)

ThirdNet 模板升级操作指南（后端 Admin / Service 与前端 Admin / 小程序模板通用，AI 主导）。已并入 `thirdnet-fullstack` 插件（技能 `thirdnet-fullstack:tool-upgrade`）。

### tool-sec-test (v1.0.0)

安全测试：对跑着的实例做目标发现与授权门、自动基线探针、依赖漏洞扫描、ZAP / nuclei 扫描与按 OWASP 清单的 AI 探测，出安全报告并走修复闭环；只打授权目标、非测试库默认只读，不改产品代码（修复回 `flow-backend` / `flow-frontend`），不做代码审查与 DoS / 压测。已并入 `thirdnet-fullstack` 插件（技能 `thirdnet-fullstack:tool-sec-test`）。

## 安装

将本仓库克隆到本地，在 Claude Code 中以 marketplace 方式加载：

```bash
git clone https://github.com/tianbiai/thirdnet-dev.git
```

然后在 Claude Code 中执行 `claude` 打开后，通过 `/plugin marketplace add` 指向本仓库的 `.claude-plugin/marketplace.json`（或仓库根目录），再用 `/plugin install thirdnet-fullstack@thirdnet-plugins` 安装全栈开发插件。

安装 `thirdnet-fullstack` 后，还需安装它引用的 6 个外部技能（从 3.0.0 起不再随插件内置）：`/plugin install vue-best-practices@thirdnet-plugins`，其余 `vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`、`frontend-design` 同样格式。未安装时编辑前端代码会被 Claude Code 的合规门拦截，流程技能也会在编码前停下。安装外部技能需要能访问 GitHub；安装后须重启会话，调用名是 `插件名:技能名`（如 `vue-best-practices:vue-best-practices`）。已装官方市场 `frontend-design` 的机器不必重复安装它。

ZCode 没有 `/plugin` 命令：在「设置 → 插件管理 → 发现页」里先点 `+` 添加市场（GitHub 仓库 `tianbiai/thirdnet-dev`），再点 Get 安装 `thirdnet-fullstack` 与上面 6 个外部插件，装完重启会话。

## 目录结构

```
thirdnet-dev/
├── .claude-plugin/
│   └── marketplace.json              # 插件集合注册清单 (v0.118.3)
├── plugins/
│   └── thirdnet-fullstack/           # 全栈开发插件（v4.10.0）
│       ├── .claude-plugin/           # 只放清单与变更记录：plugin.json、CHANGELOG.md
│       ├── hooks/                    # 钩子注册与脚本（5 个：2 prompt + 3 command），必须在插件根
│       ├── agents/                   # 子代理：backend-developer / frontend-developer
│       ├── routing.json              # 路由单一出处：分层、环节、任务、模块与合规门「路径 → 必需技能」
│       ├── skills/                   # 自有技能 35 个：1 入口 + 8 阶段 + 11 模块 + 1 手册 + 14 工具
│       └── README.md
├── deploy-framework/                # 通用前后端发布标准（Jenkins）：项目模板、部署/回滚 Pipeline、目标侧脚本、测试与本地试验台
├── scripts/                          # 发版断言 check-layout.mjs（纯规则与测试同目录）、金丝雀配套 skill-canary.mjs
├── docs/
│   ├── 发布标准-*.md                  # 发布标准的接入与运维手册、Octopus 迁移盘点表
│   ├── 金丝雀行为回归.md               # 每次发版前全量跑的行为回归：做法、执行者提示词模板、用量
│   ├── new-hire-manual/              # 新手上路操作手册：chapters/ 分章源码 + tools/ 构建脚本，成品由章节合并生成
│   └── superpowers/                  # 设计文档与实施计划
├── 全栈开发手册.md
├── AGENTS.md                         # 给读 AGENTS.md 的宿主（ZCode 等）的精简版项目指令，细节指向 CLAUDE.md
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
