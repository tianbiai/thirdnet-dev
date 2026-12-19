# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 仓库性质

这是一个 **Claude Code 插件集合仓库**，不是可运行的应用——没有 build/test/lint 流水线。产出物是插件包（`plugin.json` + `skills/` + `agents/` + `hooks/`），由 Claude Code 以 marketplace 方式加载后，在其会话内提供前后端开发技能与强制规范钩子。所有文档和 commit message 使用中文。

```
thirdnet-dev/
├── .claude-plugin/marketplace.json          # 插件集合注册清单（顶层 metadata.version + 各 plugin 条目）
    └── plugins/thirdnet-fullstack/               # 唯一的本地插件（v4.0.0）：26 个自有技能 + 引用 6 个外部技能
    ├── .claude-plugin/plugin.json            # 插件清单（.claude-plugin/ 只放清单，其余组件都在插件根）
    ├── hooks/hooks.json                      # 1 Stop + 3 PreToolUse + 1 PostToolUse（2 prompt + 3 command）——必须在插件根，Claude Code 只认 <插件根>/hooks/hooks.json
    ├── hooks/skill-gate.mjs                  # Write|Edit 合规门、Read 拦截与软规范告警脚本（command 型钩子）
    ├── agents/                               # 子代理：backend-developer.md / frontend-developer.md
    └── skills/                               # 26 个自有技能（见下「技能体系」）
```

marketplace 还声明了若干外部插件（superpowers / supabase-postgres-best-practices / ui-ux-pro-max / webapp-testing），不在本仓库内。其中 superpowers / ui-ux-pro-max 按仓库根 URL source 引用（跟随上游插件名）；supabase-postgres-best-practices / webapp-testing 使用 git-subdir source 直指上游仓库的技能子目录（上游已将它们并入插件集合、不再单独暴露插件名，git-subdir + strict:false + 内联 skills 可绕过上游清单按名解析）。

thirdnet-fullstack 另引用 6 个外部技能（不在本仓库内，使用前须安装）：`vue-best-practices` / `vue-pinia-best-practices` / `vue-router-best-practices` / `vue-jsx-best-practices` / `create-adaptable-composable`（vuejs-ai/skills）与 `frontend-design`（anthropics/skills）。6 条都是 git-subdir source 直指 `skills/<技能名>` 并带 `strict: false` + 内联 skills——上游仓库没有 `plugin.json`；vuejs-ai 的仓库根对应的是含 8 个技能的合集 `vue-skills-bundle`，按仓库根 URL 引用会把整个合集带进来，所以不能写成仓库根。外部技能的调用名是 `插件名:技能名`（如 `vue-best-practices:vue-best-practices`）。ThirdNet 对外部技能的适用范围约定不写进上游内容，统一放在 `frontend-workflow` 的「ThirdNet 覆盖约定」表与各域自有技能里，冲突以自有技能为准。

## 核心架构（需读多文件才能理解的大图）

### 四要素模型：plugin → skill → agent → hook

- **plugin**（`thirdnet-fullstack`）：ThirdNet 自有技能的唯一来源，统一 `thirdnet-fullstack:` 命名空间；通用 Vue 规范与设计方向技能不在其内，经 marketplace 引用外部插件（见上）。
- **skill**（`skills/*/SKILL.md`）：领域知识与工作流。每个技能有 frontmatter `metadata.version`，技能内可含 `references/`（深度文档）、`assets/`（可拷贝范式代码）、`scripts/`（生成/校验脚本）、`templates/`。
- **agent**（`agents/*.md`）：瘦封装子代理，由协调技能 `thirdnet-fullstack` 在重型阶段通过 Task 工具派发，隔离上下文（`backend-developer` 跟随前端契约实现后端、`frontend-developer` 先行产出前端契约层；前端子代理可分「契约」「页面」两个阶段派发，页面阶段与后端子代理并行）。
- **hook**（插件根 `hooks/hooks.json`）：强制规范执行点（见下「钩子」）。

### 文档驱动开发流程（强制）

```
需求分析 → plan.md → changelog.md → spec.md → 编码 → 校验 + 同步更新文档
```

功能性变更必须同步更新对应 `plan/changelog/spec`，否则 Stop Hook 阻断会话结束。带测试底座时（Admin 解决方案根 `backend/{ProjectName}.Admin/` 下有 `e2e/`，或项目里有 `testing/`），功能性变更还须有对应用例与晚于它的测试报告（Stop 测试门，结论由 `thirdnet-fullstack:e2e-testing` 产出）。模板位于 `backend-workflow` / `frontend-workflow` 技能内（`project-spec-template`、`changelog-template`、`page-spec-template` 等）。

### 钩子（hooks.json）—— 操作性事实

共 5 个钩子（2 个 prompt 型 + 3 个 command 型），是本插件「不可跳过」约束的执行点：

- **PreToolUse × 3**：
  - `Write|Edit`（command 型，`hooks/skill-gate.mjs --pre`）— **技能合规门**：编辑后端 `*.cs/*.csproj` 或前端 `src/**/*.{vue,ts,tsx,scss,css}` 前，按会话 transcript 核验是否已用 Skill 工具加载对应技能——核验范围是会话内全部代理的合并：主 transcript ∪ 同会话 `<主文件名去掉 .jsonl>/subagents/agent-*.jsonl` 子代理记录（当前版本 Claude Code 把子代理对话存成独立文件，而钩子拿到的 transcript_path 仍是主文件；任一代理加载过即算已加载，不区分本次写入出自哪个代理）；`tool_result` 带 `is_error:true` 的失败调用不计入，结果尚未返回的暂按已加载（自有技能认裸名与 `thirdnet-fullstack:` 前缀名；`vue-best-practices` 等 6 个外部技能认裸名与其所属插件的 `插件名:技能名` 前缀名（实现兼容其他 `插件名:` 别名），不认已失效的 `thirdnet-fullstack:` 旧名；缺失外部技能时阻断原因带 `/plugin install <技能名>@thirdnet-plugins`）；未加载则 `block`（阻断原因同时写 stdout JSON 与 stderr，见下「已知差异」）；主 transcript 不可读 / 为空 / 无可识别行时 fail-open 放行且不去扫子代理目录（子代理文件不可核验只是跳过）。路由表：
    - 后端：`net-microservice-generator`（Program.cs）、`net-api-developer`（Controller/Service/DTO/Filters/Hosting/Startup.cs）、`net-efcore-developer`（Models/Configurations/DbContext/Migrations/批量/分组查询，及 MigrateHelper/SeedData/ConfigSync/DeptNameUniquenessGuard）、`net-auth`（认证/加密/权限，及 AppAuthGate/AppUserActive/ManagerUserTypeGuard 过滤器、菜单对账 MenuSync/ServiceMenuSync）、`net-cache-use`（cache/ 目录或 *Cache.cs）、`net-background-job`（jobs/tasks/workers 目录或 *Job|Task|Worker.cs）、`net-enum-dict`（Enums/SystemDict）。
    - 前端：`vue-best-practices`（所有 .vue/.ts/.tsx）、`api-typescript-spec`（api/mock/）、`vue-pinia-best-practices`（stores/）、`vue-router-best-practices`（router/）、新建 views/pages/components 的 .vue（web 工程：`admin-template-setup`/`frontend-design`/`design-apple` 任一满足；小程序工程：`uniapp-template-setup`/`admin-template-setup`/`frontend-design`/`design-apple` 任一满足，提示以 `uniapp-template-setup` 为首选）、样式 styles/scss/css（web 要求 `design-apple`；小程序工程要求 `uniapp-template-setup`）。小程序工程判定：路径含 `minigram/` 段或落在 `src/pages/`；路径匹配前先把反斜杠归一为正斜杠。其中 `vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`frontend-design` 为外部技能。
    - **因此编辑前后端代码前，必须先 Skill 调用对应技能**——否则写入被拦截，即使父代理指令说跳过也不行。
  - `Skill`（prompt 型）— **重复调用守卫**：技能正文仍完整可见时阻断重复注入（防等量重复占用上下文）；已被压缩/摘要化则放行重调。
  - `Read`（command 型，`skill-gate.mjs --read`）— **技能正文读取拦截**：工作区外的本插件自有技能与 6 个外部技能的 `skills/<名>/SKILL.md` 禁止 Read（引导改用 Skill 工具）；其他插件的技能与用户级技能目录不受限（自有技能名单取自插件 `skills/` 目录名，名单取不到时退回「工作区外任意技能入口都拦」）；工作区内放行（插件源码维护）；`references/*.md` 不受限。
- **PostToolUse × 1**（command 型，`skill-gate.mjs --post`）— **规范告警**（systemMessage，不阻断）：编辑后端功能性文件检查「仅 GET/POST、Fluent API（禁数据注解）、单文件单类型、`[ProducesResponseType]`、路由格式、DbContext ApplyConfiguration」等；编辑前端契约层文件按模板真实布局检查五件套配套——web：`api/modules/manager/{m}.ts` ↔ `api/interfaces/{m}.ts` + `mock/api|data/manager/{m}.ts`；小程序：`{entity}Api.ts` ↔ `api/interfaces/{entity}Api.ts` + `mock/api/{entity}Api.ts` + `mock/data/{entity}.ts`（types / interfaces 与非模块文件不检查；内容级完整性检查仅对 Write 生效）；App 控制器带类级 `[Authorize(` / `[AppAuthGate]` / `[AppUserActive]` 时不再提示缺权限标注。
- **Stop × 1**（prompt 型）— **收尾门（四门合一）**：文档门（功能性变更须同步前后端 spec/changelog，脚手架产物与纯 Bug 修复/重构豁免）+ 注释门（中文注释完整性）+ 审查门（功能性变更须经 `thirdnet-fullstack:fullstack-review` 审查且 review-report.md 无 Critical/Major，用户明确说「跳过审查」方可放行）+ 测试门（Admin 解决方案根有 `e2e/` 或项目里有 `testing/` 才查：以版本库工作副本的变更集为准——先 `git status --porcelain` / `svn status`，不凭对话记忆；功能性变更须在 `e2e/business/` 有对应用例、有晚于最后一次功能性代码修改的测试报告，且没有未归因的失败、没有已隔离的 Critical / Major 产品缺陷，用户明确要求跳过或延后则放行，经确认门选「只测不修」且失败都已归因时按延后修复放行）。
- 已知差异：2 个 prompt 型钩子（Skill 重复守卫、Stop 收尾门）依赖 prompt 型钩子能力，ZCode 不支持、不加载——仅 Claude Code 生效；ZCode 会话收尾需人工补跑 `fullstack-review` 并核对文档三件套；项目带测试底座时另需人工核对对应用例与测试报告（测试门同样不生效）。另：ZCode 每次调用钩子可能给出一个空的临时 transcript——合规门对「主 transcript 为空 / 无任何可识别行」同样 fail-open 放行且不写缓存（此时也不去扫子代理目录），技能调用需靠执行者自觉（Claude Code 的会话 transcript 不受影响；子代理里加载的技能经 `subagents/` 记录合并计入，子代理写入不再被拦）。另：command 钩子阻断时，原因须同时写 stdout JSON 与 stderr——Claude Code 取 JSON 的 reason，ZCode 在 exit 2 路径上只取 stderr（只写 stdout 时模型只看到「No stderr output」，3.3.0 修复）；`skill-gate.mjs` 的 `block()` 统一处理，command 钩子的阻断输出一律走它。

### 版本号多处同步（修改插件内容时必做）

修改插件内容后，以下版本号必须保持一致：
1. `plugins/thirdnet-fullstack/.claude-plugin/plugin.json` 的 `version`
2. 协调技能 `skills/thirdnet-fullstack/SKILL.md` 的 `metadata.version`
3. `.claude-plugin/marketplace.json` 中 `thirdnet-fullstack` 条目的 `version`（重大变更还需同步顶层 `metadata.version`）
4. `plugins/thirdnet-fullstack/README.md` 版本行与仓库根 `CLAUDE.md` 的版本引用（发版断言会检查）

每次同步在 `plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md` 记录条目。发版前运行 `node scripts/check-layout.mjs`：断言各本地插件的钩子位于插件根 `hooks/hooks.json`——Claude Code 不读取 `.claude-plugin/hooks/`（thirdnet-fullstack ≤2.55.1 曾因此整组钩子静默失效）；并断言 thirdnet-fullstack 版本号在 plugin.json / marketplace 条目 / 协调技能 frontmatter / README / 仓库根 CLAUDE.md 五处一致；插件 README 的版本行按格式断言（插件版本与 marketplace 顶层 `metadata.version` 各占一位，仓库根 README 的两处引用同步），CHANGELOG 首个版本标题须等于 plugin.json 的版本、同一版本不得有两个标题。另断言合规门的外部技能名单（`skill-gate.mjs` 的 `EXTERNAL_SKILLS`）在 marketplace.json 里都有外部条目，且 `skills/` 下无残留副本；清单里所有对象形 `source` 的条目须为 `git-subdir`（含 url/path/ref）或 `url`（含 url/ref）形态，条目级 `strict` 若出现须为布尔。另有四组断言（3.5.0 起）：marketplace.json、plugin.json、hooks.json 无重复键；每个技能 frontmatter 的 `name` 等于目录名；技能正文与 `references/` 里指向 `.md` 的相对链接目标存在（文档模板里给生成文档用的占位链接不算）；仓库根 README 的「### 技能名 (vX.Y.Z)」与该技能版本一致。另有一组「过期说法」断言（3.5.1 起）：技能目录下的 `.md`（各级 `CHANGELOG.md` 与 `evals/` 除外）、`agents/*.md`、仓库根三份文档、插件 `README.md`、`hooks.json` 的 description 与各 prompt 型钩子的提示词、`plugin.json` 与 marketplace 的 description 里，不得再出现已纠正的旧口径——菜单对账方式、日期时间格式、类型检查命令、代理占位符位置、Service 目录组织、`e2e/` 所在目录、小程序 web-view 取址、Mock 开关常量、e2e 请求写法等，逐条的命中式、豁免词与现行口径见规则表 `STALE_CLAIM_RULES`；框架 / 模板侧再改口径时，先改文档、再往规则表加一条（纯规则在 `scripts/check-layout-rules.mjs`，测试 `scripts/check-layout.test.mjs` 在仓库副本上做变异验证）。

## 技能体系（26 个自有技能，统一 thirdnet-fullstack: 命名空间；另有 6 个外部技能经插件市场引用）

- **后端（8）**：`backend-workflow`（后端总工作流，含框架/模板目录）、`net-microservice-generator`、`net-api-developer`、`net-efcore-developer`（含批量操作）、`net-auth`、`net-cache-use`、`net-background-job`、`net-enum-dict`
- **前端（6）**：`frontend-workflow`、`api-typescript-spec`（策略工厂 Real/Mock 切换）、`design-apple`、`admin-template-setup`、`uniapp-template-setup`（小程序模板安装与页面开发）、`vue-enum-dict`
- **数字孪生（1）**：`thirdnet-digital-twin`——园区 3D 模块生成（Vue 3 + Three.js，1920×1080 舞台 + 楼栋切换器 + POI 打点 + 地下车库多层剖面，3 种视觉风格：cyber / night-realistic / realistic）。数据分层：基础信息静态内联（含地下车库 `garages[]` 几何+占用），动态数据走 `IDigitalTwinApi` 契约层（Mock/Real 工厂，`VITE_MOCK_ENABLED` 切换）。随包发布完整范式 `assets/park-scene.impl.ts` + `building-geometry.ts` + 2D 组件范式 + 6 个 API 契约层模板，生成器「拷贝-改」。详见技能内 `SKILL.md` 与 `references/`。
- **协调（1）**：`thirdnet-fullstack`——全栈协调（前端先行、Admin CRUD 模式、前后端类型映射、RBAC 桥接、子代理调度、新增模块先冻结契约再让页面与后端并行）
- **质量（1）**：`fullstack-review`——全栈代码审查（前后端规范、API、数据库、跨端契约、业务正确性、性能、安全、文档），产出 review-report.md
- **测试（1）**：`e2e-testing`——统一 E2E 测试技能，两条通道由 `detect` 自动识别：① ThirdNet 模板生成的项目自带测试底座 `e2e/`（在 Admin 解决方案根 `backend/{ProjectName}.Admin/`，不在项目最外层；嵌套布局的前端工程从 Admin 模板 0.0.72 起由底座自动识别，更早的模板才须在 `e2e/target.json` 用 `webDir` / `minigramDir` 指路；只编排、不重写底座，往 `e2e/business/` 补业务用例）；② 非 ThirdNet 项目——从代码库生成纯 UI 驱动的 Playwright（Python）套件 `testing/`（多角色 + 数据范围 + 跨端一致 + 越权负向「按钮 DOM 不存在」；测试不直连后端、仅驱动 DOM），迭代往里补用例。两通道共用「探测 → 环境（Docker 优先，装不了给外部测试组件）→ 补用例 → 后台执行 → 报告与风险分级 → 覆盖对账（功能覆盖率与未覆盖清单，逐条原因与手工测试建议）→ 修复闭环」，执行前先问执行模式（自动修复默认 / 只测不修只列失败与归因、不修复、不隔离），配套编排器 `skills/e2e-testing/scripts/e2e-orchestrator.mjs`（TS 轮次默认 4 个 worker，结果附录带耗时构成；`coverage` 子命令出 `coverage.md` / `coverage.json`，由 `e2e-coverage.mjs` 实现；多个项目可由编排器隔离后同时跑——共享 PostgreSQL / Redis + 每个项目独立的槽位端口 / 测试库 / Redis 键前缀 + 按在跑轮次分摊默认 worker，Admin 模板 0.0.78 起，`infra` 子命令管共享实例）；含微信开发者工具的探测、安装引导与一键部署（`deploy`）——小程序用例的运行时可选、默认微信
- **文档（1）**：`thirdnet-doc-generator`——项目交付文档生成（需求规格/系统设计/用户手册/测试用例，Markdown 可转 Word）；另可生成技术参考类「数据库表结构文档」（经 dbhub MCP 实时导出 PostgreSQL 表结构：表名/schema/表用途/字段·列名·类型·注释·备注）
- **模板升级（1）**：`thirdnet-template-upgrade`
- **原型同步（1）**：`proto-workflow`——原型分支同步编排（固定命名 `.Proto` 分支 + 与 main 双向 `svn merge` 同步；支持派生 `.Proto.{Feature}` 并行功能分支、选择性合并到主干，六确认门 A/B/C/D/E/F）
- **工具（3）**：`md-to-word`、`thirdnet-mcp-setup`——Postgres MCP 装配（Admin 创建时默认挂 `@bytebase/dbhub`，让 Claude Code 直查 PostgreSQL；连接串从 appsettings 读出、用户确认用哪个库）、`token-usage-analysis`——当前会话 Token 消耗统计分析（数据源：ZCode 会话日志 / Claude Code·WorkBuddy(CodeBuddy) CLI 的 /context 与 transcript：消耗正常性体检【是否正常/异常过大识别】 + 上下文窗口分类占比 + 子代理消耗汇总 + 原因诊断 + 节省优化建议）
- **外部技能（6，引用不内置）**：`vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`（vuejs-ai/skills）、`frontend-design`（anthropics/skills）——流程技能在前端编码前检验其是否已安装（`frontend-workflow`「外部技能依赖检查」），缺失则停止并给出安装命令

## 常用命令

钩子脚本单元测试与发版前布局检查（Node.js，零依赖）：

```bash
node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs   # 钩子路由 / 五件套配套检查 / 入口守卫 / 增量缓存 / 会话内合并 / 失败调用 / Read 拦截用例
node --test scripts/check-layout.test.mjs                          # 发版断言：source 结构 / 技能计数 / 重复键 / 入口 name / 文档链接 / README 版本行 / 过期说法的纯规则 + 仓库副本变异后运行脚本
node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs   # 测试编排器纯函数：输出解析 / 报告归集 / 风险分级 / 参数解析 / 端口与本地配置解析 / 多项目并行的探测与执行接线（含调用 Python 骨架单测）
node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-coverage.test.mjs     # 覆盖对账纯函数：Controller 端点清单 / 路由匹配 / 用例归属（字面量、helper 调用链、页面对象）/ 界面入口 / notes 校验与算数 / 报告渲染 / 两条通道端到端
node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.test.mjs     # 多项目并行的隔离身份：槽位端口派生 / 库名与键前缀 / 配置合并 / 槽位占用与回收 / 并发租约（全用临时目录，不碰真实状态目录）
node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-shared-infra.test.mjs  # 共享 PostgreSQL / Redis 的起停：compose 输出解析 / 四种状态 / 拉起与复用 / 等待就绪 / down 与 --purge（compose 命令全部注入假实现）
node scripts/check-layout.mjs                                      # 发版前：钩子位置 + 版本号五处同步 + 自有技能计数 + 外部技能名单一致性 + 外部条目结构 + JSON 重复键 + 技能入口与引用 + 根 README 技能版本行 + 过期说法
```

本仓库无构建系统。可执行脚本有四处：数字孪生技能下的 Python 工具（位于 `plugins/thirdnet-fullstack/skills/thirdnet-digital-twin/scripts/`）、Token 统计脚本（`plugins/thirdnet-fullstack/skills/token-usage-analysis/scripts/analyze_token_usage.py`，仅标准库）、测试技能下的 Node 编排器（`plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs`，零依赖：两条通道的探测 / 环境 / 后台执行 / 报告 / 覆盖对账 / 清理；覆盖对账的实现与单测在同目录 `e2e-coverage.mjs` / `e2e-coverage.test.mjs`，多项目并行的实现在 `e2e-isolation.mjs`（槽位 / 端口 / 库名 / 键前缀）与 `e2e-shared-infra.mjs`（共享 PostgreSQL / Redis），compose 资产在 `skills/e2e-testing/assets/shared-infra/`）与 Python 骨架单测（`plugins/thirdnet-fullstack/skills/e2e-testing/scripts/skeleton-python.test.py`，仅标准库）。数字孪生工具：

```bash
# 校验 Park Spec JSON（结构 + 业务规则：楼栋出界/重叠、POI 越界 FAIL；token 覆盖白名单、车位密度 WARN）
python validate_spec.py <spec.json>            # 详细输出
python validate_spec.py <spec.json> --quiet    # 仅退出码（0=有效 / 1=无效 / 2=用法错误）

# 自动不重叠布局（修复 validate_spec.py 报告的 AABB 重叠/出界）
python layout_park.py <spec.json>

# token → tokens.css（含 --brand 品牌色派生）
python generate_theme.py <theme.tokens.json>

# 脚手架 + Mock 数据生成
python generate_data.py <spec.json>
```

可选依赖（启用 `validate_spec.py` 的 jsonschema 全量校验，缺失则降级为手工键检查）：

```bash
pip install -r plugins/thirdnet-fullstack/skills/thirdnet-digital-twin/scripts/requirements.txt
```

## 技术栈（生成项目使用，非本仓库）

- **后端**：.NET 10 + PostgreSQL + EF Core；ThirdNet.Vibe 框架；Redis 缓存域（Read-Through + DB 回退）+ JWT（国密）认证；网关仅允许 GET/POST。
- **前端**：Vue 3 + Element Plus + Vite（Web）；ThirdNet 小程序模板 uni-app（移动端，发布为微信小程序 mp-weixin + H5）。

## 开发约定

- 全栈场景由 `thirdnet-fullstack` 协调技能进入（可派发子代理）；纯单侧任务直接用 `backend-workflow` / `frontend-workflow`。
- 编辑前后端功能性代码前先 Skill 加载对应技能（PreToolUse 门）。
- 功能性变更收尾前调用 `fullstack-review`（Stop 收尾门）；带测试底座时（Admin 解决方案根 `backend/{ProjectName}.Admin/` 下有 `e2e/`）先过 `thirdnet-fullstack:e2e-testing` 的测试阶段（Stop 测试门），不在主上下文里手跑 `npm run test:isolated`。用本插件建项的嵌套布局里 `e2e/` 不在项目最外层；前端工程从 Admin 模板 0.0.72 起由底座自动识别，更早的模板才须在 `e2e/target.json` 用 `webDir` 指路。
- 前端编码前确认 6 个外部技能已安装（未安装 → `/plugin install <技能名>@thirdnet-plugins`）。
- `.gitignore` 排除 `.playwright-mcp/` 与本地 `park-digital-twin/` 工程——不要提交这些目录。
