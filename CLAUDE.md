# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 仓库性质

这是一个 **Claude Code 插件集合仓库**，不是可运行的应用——没有 build/test/lint 流水线。产出物是插件包（`plugin.json` + `skills/` + `agents/` + `hooks/`），由 Claude Code 以 marketplace 方式加载后，在其会话内提供前后端开发技能与强制规范钩子。所有文档和 commit message 使用中文。

```
thirdnet-dev/
├── .claude-plugin/
│   └── marketplace.json                      # 插件集合注册清单（顶层 metadata.version + 各 plugin 条目）
├── plugins/
│   └── thirdnet-fullstack/                   # 唯一的本地插件（v4.8.1）：35 个自有技能 + 引用 6 个外部技能
│       ├── .claude-plugin/plugin.json        # 插件清单（.claude-plugin/ 只放清单，其余组件都在插件根）
│       ├── hooks/hooks.json                  # 1 Stop + 3 PreToolUse + 1 PostToolUse（2 prompt + 3 command）——必须在插件根，Claude Code 只认 <插件根>/hooks/hooks.json
│       ├── hooks/skill-gate.mjs              # Write|Edit 合规门、Read 拦截与软规范告警脚本（command 型钩子）
│       ├── agents/                           # 子代理：backend-developer.md / frontend-developer.md
│       ├── routing.json                      # 路由单一出处：分层、环节、任务 → 技能、模块、合规门「路径 → 必需技能」
│       └── skills/                           # 35 个自有技能（见下「技能体系」）
├── scripts/                                  # 发版断言 check-layout.mjs（纯规则与测试同目录）与金丝雀配套 skill-canary.mjs
├── docs/
│   ├── 金丝雀行为回归.md                      # 每次发版前全量跑的行为回归：做法、执行者提示词模板、用量
│   ├── new-hire-manual/                      # 新手上路操作手册：chapters/ 分章源码 + tools/ 构建脚本，成品由章节合并生成
│   └── superpowers/                          # 设计文档与实施计划
├── 全栈开发手册.md
├── AGENTS.md                                 # 给读 AGENTS.md 的宿主（ZCode 等）的精简版项目指令：只列每次会话都要照做的规矩，细节仍指向本文件
└── CLAUDE.md
```

marketplace 还声明了若干外部插件（superpowers / supabase-postgres-best-practices / ui-ux-pro-max / webapp-testing），不在本仓库内。其中 superpowers / ui-ux-pro-max 按仓库根 URL source 引用（跟随上游插件名）；supabase-postgres-best-practices / webapp-testing 使用 git-subdir source 直指上游仓库的技能子目录（上游已将它们并入插件集合、不再单独暴露插件名，git-subdir + strict:false + 内联 skills 可绕过上游清单按名解析）。

thirdnet-fullstack 另引用 6 个外部技能（不在本仓库内，使用前须安装）：`vue-best-practices` / `vue-pinia-best-practices` / `vue-router-best-practices` / `vue-jsx-best-practices` / `create-adaptable-composable`（vuejs-ai/skills）与 `frontend-design`（anthropics/skills）。6 条都是 git-subdir source 直指 `skills/<技能名>` 并带 `strict: false` + 内联 skills——上游仓库没有 `plugin.json`；vuejs-ai 的仓库根对应的是含 8 个技能的合集 `vue-skills-bundle`，按仓库根 URL 引用会把整个合集带进来，所以不能写成仓库根。外部技能的调用名是 `插件名:技能名`（如 `vue-best-practices:vue-best-practices`）。ThirdNet 对外部技能的适用范围约定不写进上游内容，统一放在 `flow-frontend`「外部技能依赖」（`references/external-skills.md` 的「ThirdNet 覆盖约定」表）与各域模块技能里，冲突以自有技能为准。

## 核心架构（需读多文件才能理解的大图）

### 四要素模型：plugin → skill → agent → hook

- **plugin**（`thirdnet-fullstack`）：ThirdNet 自有技能的唯一来源，统一 `thirdnet-fullstack:` 命名空间；通用 Vue 规范与设计方向技能不在其内，经 marketplace 引用外部插件（见上）。
- **skill**（`skills/*/SKILL.md`）：领域知识与工作流。每个技能有 frontmatter `metadata.version`，技能内可含 `references/`（深度文档）、`assets/`（可拷贝范式代码）、`scripts/`（生成/校验脚本）、`templates/`。
- **agent**（`agents/*.md`）：瘦封装子代理，是入口技能 `thirdnet-fullstack` 在并行模式（用户明确要求时）下派发的执行单元，用来隔离上下文（`backend-developer` 跟随前端契约实现后端、`frontend-developer` 先行产出前端契约层与页面；前端子代理可分「契约」「页面」两个阶段派发，页面阶段与后端子代理并行）；默认流程在主会话顺序推进，不派发它们。
- **hook**（插件根 `hooks/hooks.json`）：强制规范执行点（见下「钩子」）。

### 文档驱动开发流程（强制）

```
需求分析 → plan.md → changelog.md → spec.md → 编码 → 校验 + 同步更新文档
```

功能性变更必须同步更新对应 `changelog/spec`（`plan.md` 须存在，项目首次功能开发时先补建；仅当变更影响服务拆分 / 开发顺序 / 里程碑时才要求本次已更新），否则 Stop Hook 阻断会话结束。带测试底座时（Admin 解决方案根 `backend/{ProjectName}.Admin/` 下有 `e2e/`，或项目里有 `testing/`），功能性变更还须有对应用例与晚于它的测试报告（Stop 测试门，结论由 `thirdnet-fullstack:flow-test` 产出）。模板位于 `flow-plan` 技能内（`references/` 下的 `backend-spec-template`、`frontend-spec-template`、`page-spec-template`、`plan-template`、`changelog-template`）。

### 钩子（hooks.json）—— 操作性事实

共 5 个钩子（2 个 prompt 型 + 3 个 command 型），是本插件「不可跳过」约束的执行点：

- **PreToolUse × 3**：
  - `Write|Edit`（command 型，`hooks/skill-gate.mjs --pre`）— **技能合规门**（Claude Code 上生效，ZCode 上的差异见下「已知差异」）：编辑后端 `*.cs/*.csproj` 或前端 `src/**/*.{vue,ts,tsx,scss,css}` 前，按会话 transcript 核验是否已用 Skill 工具加载对应技能——核验范围是会话内全部代理的合并：主 transcript ∪ 同会话 `<主文件名去掉 .jsonl>/subagents/agent-*.jsonl` 子代理记录（当前版本 Claude Code 把子代理对话存成独立文件，而钩子拿到的 transcript_path 仍是主文件；任一代理加载过即算已加载，不区分本次写入出自哪个代理）；`tool_result` 带 `is_error:true` 的失败调用不计入，结果尚未返回的暂按已加载（自有技能认裸名与 `thirdnet-fullstack:` 前缀名；`vue-best-practices` 等 6 个外部技能认裸名与其所属插件的 `插件名:技能名` 前缀名（实现兼容其他 `插件名:` 别名），不认已失效的 `thirdnet-fullstack:` 旧名；缺失外部技能时阻断原因带 `/plugin install <技能名>@thirdnet-plugins`）；未加载则 `block`（阻断原因同时写 stdout JSON 与 stderr，见下「已知差异」）；主 transcript 不可读 / 为空 / 无可识别行时 fail-open 放行且不去扫子代理目录（子代理文件不可核验只是跳过）。路由表（「路径 → 必需技能」规则的唯一出处是插件根 `routing.json` 的 `gate` 段，这里是摘要）：
    - 后端：`flow-scaffold`（Program.cs）、`be-api`（Controller/Service/DTO/Filters/Hosting/Startup.cs）、`be-data`（Models/Configurations/DbContext/Migrations/批量/分组查询，及 MigrateHelper/SeedData/ConfigSync/DeptNameUniquenessGuard/DeptNameConflict/AppWeChatAppIdBackfill）、`be-auth`（认证/加密/权限，及 AuthService/AuthManagerController、App 认证体系 AppAuth*、API Key 的 ApiKey*、用户 / 角色 / 菜单的 SysUser·SysRole·SysMenu、AppAuthGate/AppUserActive 过滤器、已删除的 ManagerUserTypeGuard 文件（老项目仍在，关键词保留）、菜单对账 MenuSync/ServiceMenuSync）、`be-cache`（cache/ 目录或 *Cache.cs）、`be-job`（jobs/tasks/workers 目录或 *Job|Task|Worker.cs）、`be-dict`（Enums/、SystemDict、自定义字典的 SysDict*/DictManager 等）。
    - 前端：`vue-best-practices`（所有 .vue/.ts/.tsx）、`fe-api`（src/api/、src/mock/；`views/api/` 这类「API 管理」页面不在内）、`vue-pinia-best-practices`（stores/）、`vue-router-best-practices`（router/）、新建 views/pages/components 的 .vue（web 工程：`fe-admin`/`frontend-design`/`fe-style` 任一满足；小程序工程：`fe-miniapp`/`frontend-design` 任一满足，提示以 `fe-miniapp` 为首选）、样式 styles/scss/css（web 要求 `fe-style`；小程序工程要求 `fe-miniapp`）。小程序工程判定：路径含 `minigram/` 段或落在 `src/pages/`；路径匹配前先把反斜杠归一为正斜杠。其中 `vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`frontend-design` 为外部技能。
    - **因此编辑前后端代码前，必须先 Skill 调用对应技能**——否则写入被拦截，即使父代理指令说跳过也不行。
  - `Skill`（prompt 型）— **重复调用守卫**：技能正文仍完整可见时阻断重复注入（防等量重复占用上下文）；已被压缩/摘要化则放行重调。
  - `Read`（command 型，`skill-gate.mjs --read`）— **技能正文读取拦截**：工作区外的本插件自有技能与 6 个外部技能的 `skills/<名>/SKILL.md` 禁止 Read（引导改用 Skill 工具）；其他插件的技能与用户级技能目录不受限（自有技能名单取自插件 `skills/` 目录名，名单取不到时退回「工作区外任意技能入口都拦」）；工作区内放行（插件源码维护）；`references/*.md` 不受限。
- **PostToolUse × 1**（command 型，`skill-gate.mjs --post`）— **规范告警**（systemMessage，不阻断）：编辑后端功能性文件检查「仅 GET/POST、匿名对象返回、Fluent API（禁数据注解）、单文件单类型、`[ProducesResponseType]`、路由格式、DbContext ApplyConfiguration」等；编辑前端契约层文件按模板真实布局检查五件套配套——web：`api/modules/manager/{m}.ts` ↔ `api/interfaces/{m}.ts` + `mock/api|data/manager/{m}.ts`；小程序：`{entity}Api.ts` ↔ `api/interfaces/{entity}Api.ts` + `mock/api/{entity}Api.ts` + `mock/data/{entity}.ts`（types / interfaces 与非模块文件不检查）；App 控制器带类级 `[Authorize(` / `[AppAuthGate]` / `[AppUserActive]` 时不再提示缺权限标注。检查范围按工具划分：片段内可直接判定的违规（禁用动词、匿名对象返回、不合规 `[Route(`、模型文件的定长 varchar 与数据注解）对 Write 与 Edit 都查，Edit 的 `new_string` 里出现即告警；「缺 `[ProducesResponseType]`、缺权限标注」这类属性存在性检查与「DbContext ApplyConfiguration 与 Fluent API 拆分、单文件单类型、前端 Real + 工厂」这类整文件完整性检查只对 Write 生效——Edit 传入的是片段，属性可能标在片段外，按片段判缺失是误报（数据注解的 `[DbBulk]` 例外按落盘后的整文件判断，读不到文件时只看片段）。4.1.0 起另有一条配置清单软提醒：改了入库的 `appsettings*.json`（各环境配置文件除外）、`Dockerfile`、compose 文件时提示交付前用 `thirdnet-fullstack:tool-env-config-extract` 刷新 `deploy/.env.example` 与配置说明，同样不阻断。
- **Stop × 1**（prompt 型）— **收尾门（四门合一）**：文档门（功能性变更须同步前后端 spec/changelog，脚手架产物与纯 Bug 修复/重构豁免）+ 注释门（中文注释完整性）+ 审查门（功能性变更须经 `thirdnet-fullstack:flow-review` 审查且 review-report.md 无 Critical/Major，用户明确说「跳过审查」方可放行）+ 测试门（Admin 解决方案根有 `e2e/` 或项目里有 `testing/` 才查：以版本库工作副本的变更集为准——先 `git status --porcelain` / `svn status`，不凭对话记忆；功能性变更须在 `e2e/business/` 有对应用例（Admin 模板 0.0.81 起，新增 / 变更的端点还须登记在 `e2e/business/permission-matrix.mjs`）、有晚于最后一次功能性代码修改的测试报告，且没有未归因的失败、没有本项目自己隔离的 Critical / Major 产品缺陷（底座自带的隔离不算——有没有、有几条以结果附录第 5 节的【底座自带的隔离】标签为准，随模板版本变），用户明确要求跳过或延后则放行，经确认门选「只测不修」且失败都已归因时按延后修复放行）。
- 已知差异：2 个 prompt 型钩子（Skill 重复守卫、Stop 收尾门）依赖 prompt 型钩子能力，ZCode 不支持、不加载——仅 Claude Code 生效；ZCode 会话收尾需人工补跑 `flow-review` 并核对文档三件套；项目带测试底座时另需人工核对对应用例与测试报告（测试门同样不生效）。另：ZCode 每次调用钩子可能给出一个空的临时 transcript——合规门对「主 transcript 为空 / 无任何可识别行」同样 fail-open 放行且不写缓存（此时也不去扫子代理目录），技能调用需靠执行者自觉（Claude Code 的会话 transcript 不受影响；子代理里加载的技能经 `subagents/` 记录合并计入，子代理写入不再被拦）。另：command 钩子阻断时，原因须同时写 stdout JSON 与 stderr——Claude Code 取 JSON 的 reason，ZCode 在 exit 2 路径上只取 stderr（只写 stdout 时模型只看到「No stderr output」，3.3.0 修复）；`skill-gate.mjs` 的 `block()` 统一处理，command 钩子的阻断输出一律走它。另：transcript 增量解析缓存存于 `os.tmpdir()/thirdnet-skillgate-*.json`，写缓存时顺带清理 7 天未更新的旧缓存（每个缓存文件至多每 24 小时触发一次，失败静默）。另：ZCode 给模型的技能清单只有技能名与路径、不带 description（各插件皆然，2026-12 实测；官方 zcode-guide 说触发靠 name + description + when_to_use），技能不会自动触发——任务开头点名 `/thirdnet-fullstack:<技能名>`；`flow-scaffold` 建项时在项目根生成 `AGENTS.md`（任务 → 该加载的技能，ZCode 主会话与子代理都加载它）。项目指令文件同理：ZCode 读 `AGENTS.md`、不读本文件，所以仓库根另有一份精简版 `AGENTS.md`。

### 版本号多处同步（修改插件内容时必做）

修改插件内容后，以下版本号必须保持一致：
1. `plugins/thirdnet-fullstack/.claude-plugin/plugin.json` 的 `version`
2. 入口技能 `skills/thirdnet-fullstack/SKILL.md` 的 `metadata.version`
3. `.claude-plugin/marketplace.json` 中 `thirdnet-fullstack` 条目的 `version`（顶层 `metadata.version` 与本插件版本锁步，见插件 README）
4. `plugins/thirdnet-fullstack/README.md` 版本行与仓库根 `CLAUDE.md` 的版本引用（发版断言会检查）

每次同步在 `plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md` 记录条目。发版前运行 `node scripts/check-layout.mjs`：断言各本地插件的钩子位于插件根 `hooks/hooks.json`——Claude Code 不读取 `.claude-plugin/hooks/`（thirdnet-fullstack ≤2.55.1 曾因此整组钩子静默失效）；并断言 thirdnet-fullstack 版本号在 plugin.json / marketplace 条目 / 入口技能 frontmatter / README / 仓库根 CLAUDE.md 五处一致；插件 README 的版本行按格式断言（插件版本与 marketplace 顶层 `metadata.version` 各占一位，仓库根 README 的两处引用同步），CHANGELOG 首个版本标题须等于 plugin.json 的版本、同一版本不得有两个标题，首个版本条目须含「### 测试」与「### 未验证」两节（4.4.1 起；没有未验证项就写「无」）。另断言合规门的外部技能名单（`skill-gate.mjs` 的 `EXTERNAL_SKILLS`）在 marketplace.json 里都有外部条目，且 `skills/` 下无残留副本；清单里所有对象形 `source` 的条目须为 `git-subdir`（含 url/path/ref）或 `url`（含 url/ref）形态，条目级 `strict` 若出现须为布尔。另有四组断言（3.5.0 起）：marketplace.json、plugin.json、hooks.json 无重复键，技能 frontmatter 无重复键；每个技能 frontmatter 的 `name` 等于目录名；技能正文与 `references/` 里指向 `.md` 的相对链接目标存在（文档模板里给生成文档用的占位链接不算）；仓库根 README 的「### 技能名 (vX.Y.Z)」与该技能版本一致。另有一组「过期说法」断言（3.5.1 起）：技能目录下的 `.md`（各级 `CHANGELOG.md` 与 `evals/` 除外）、`agents/*.md`、仓库根四份文档（4.5.0 起含 `AGENTS.md`——ZCode 等宿主读它当项目指令）、插件 `README.md`、新人手册 `docs/new-hire-manual` 的各章与《截图清单》、`hooks.json` 的 description 与各 prompt 型钩子的提示词、`plugin.json` 与 marketplace 的 description 里，不得再出现已纠正的旧口径——菜单对账方式、日期时间格式、类型检查命令、代理占位符位置、Service 目录组织、`e2e/` 所在目录、小程序 web-view 取址、Mock 开关常量、e2e 请求写法、清 NuGet http-cache 的命令写法（4.6.0）、对照框架 12-26 发版收口的五条过渡口径（小程序生产构建的守卫、操作日志的参数与脱敏、菜单 Mock 的数据源、业务 scope 的已知缺陷登记，4.7.0）等，逐条的命中式、豁免词与现行口径见规则表 `STALE_CLAIM_RULES`；4.0.0 三次评审另加授权模型的三条（API Key 的旧请求头、已删除的终端守卫与放行标记、微服务只迁移不上报清单的旧启动流程）与模板版本查看命令的一条（`dotnet new list` 不带版本），四次评审再加三条（全局守卫的数量、`IAccountTokenTimeCache` 框架默认实现的性质、`JwtOptions` 的 `type` 不参与算法选择——都是改了一处、漏了同一事实在别处的出处），框架合入 `main` 后的复核再加三条（框架仓里没发布过的中间版本——如 Admin 模板的 0.0.79——不得写成「起」、已删除的校准分支名、旧的测试底座规模——基线挪动时同一事实在各处的出处要一起改），清理分支时再加一条（Mock 剥离桩的形状：「一律空对象桩」是 `create-thirdnet-admin` 0.0.48 及更早的旧口径），4.1.0 再加一条（生产配置的注入方式以环境变量为主，在流水线里替换 JSON 属性值的做法只作兼容方式），4.2.1 把「没发布过的中间版本」那条扩成空号规则（框架仓 2026-12-23 发版跳过的 WebAPI 0.0.40 / Admin 模板 0.0.79 与 0.0.80 / Service 模板 0.0.66 / `create-thirdnet-admin` 0.0.50 不得写成「起」或「及更早」的边界——同一行写明「空号 / 未发布」、带「→」的基线迁移与带日期的历史行除外；底座规模那条的现行口径挪进按快照文件走的「不写死」规则组）。同日再加一组「不写死」断言（`VOLATILE_FACT_RULES`）：随框架 / 模板发版变化的事实不写死在技能与手册里——测试底座的规模与耗时只许出现在 flow-test 的 ts-test-index.md（带日期的快照），「现行基线」式的版本说法只许出现在 framework-guide「校准基线」，手册里的清单计数（控制器数、顶层键数、组件数等）一律不写。4.3.0 对照框架仓校准再加两条（IP 黑名单由框架自动挂载，「要显式接入」是 WebAPI 0.0.41 之前的旧口径；Mock 剥离插件的导入解析——`create-thirdnet-admin` 0.0.52 起读不到原文件即构建失败）。4.3.1 再加一条（Jenkins 地址的协议——「非本机必须 HTTPS」是旧口径，http:// 与 https:// 都放行；规则只认「非本机」前缀或点名 `JENKINS_URL` 的写法，别的「必须是 http(s) 地址」是格式说明，不归它管）。框架 / 模板侧再改口径时，先改文档、再往规则表加一条（纯规则在 `scripts/check-layout-rules.mjs`，测试 `scripts/check-layout.test.mjs` 在仓库副本上做变异验证）。4.3.1 另加第八组「环境信息不写死」（`ENV_INFO_RULES`）：技能是通用的、仓库是公开的，IPv4 字面量（私网地址 `192.168.x.x`、`10.x.x.x` 除示例段 `10.0.0.x`、`172.16–27` 与 `30–31.x.x` 除示例段 `172.28–29.x.x`、`169.254.x.x`；公网地址按「不是回环 / 私网 / 掩码与组播 / 全零」通用识别，不写死任何网段前缀，测试夹具用 RFC 5737 文档段）、具体项目名不得出现在技能与 `deploy-framework/` 里——示例用 `127.0.0.1`、`10.0.0.x`、域名或 `<占位符>`，真实地址放本机不入库的配置（如 `~/.config/thirdnet/registries.env`，framework-guide 的 registries.md 只写取值方法）。扫描范围（`inEnvScan`）：技能目录与 `deploy-framework/` 里的全部文本文件（脚本、模板、Pipeline、清单、文档都查）另加运维手册源文件；测试夹具、更新日志、`deploy-framework/tests/`、隐藏目录与二进制不扫。登记的已知项：更新日志的历史行、`全栈开发手册.md` §5.1 / 5.2 的三条内部资料链接（面向新人的真实下载地址，改成占位符会让新人打不开，处理方式待定）。4.4.0 再加两组：「宿主中立」（`HOST_NEUTRAL_RULES`——技能与子代理里派子代理的工具名两种宿主各写一个、命令用 `<技能目录>` 而不用 `${CLAUDE_PLUGIN_ROOT}`、技能不自己写 `svn commit -m` 步骤）与「篇幅」（`SKILL_SIZE_BUDGET`——逐技能记入口正文与 `references/` 的字符数预算，超出即 FAIL；预算只随正文实测下调，确需上调时在变更记录里写原因）。「环境信息」的项目名单同批扩到框架仓库名与个人机器路径。

4.0.0 起另有六组技能体系结构断言，4.2.0 加第七组「发布编排」：`routing.json` 自身合法（分层前缀、环节 order / next、任务与合规门规则引用的技能都存在）；入口技能三张表（环节表、任务路由表、模块表）与清单逐格一致；发布编排（`flow-release` 的场景编排表恰好一张、列为「场景 / 任务 id / 说明」、任务 id 都在清单的 `tasks` 里）；技能写作约定（描述 ≤ 300 字符、以「。」结尾且恰好三句、阶段技能以「环节 N·」开头、阶段七个与模块三个固定标题）；执行规则一致（flow-backend / flow-frontend 的「执行规则」逐字相同）；规则的单一出处（七条内容只许出现在归属文件，命中式与允许清单见 `SINGLE_SOURCE_RULES`）；插件 README 五个层标题下的技能集合等于 `layers`。另有参考文件孤儿断言（每个技能 `references/` 下的文件须被本技能引用）。4.5.1 另加「金丝雀用例」一组：各技能 `evals/evals.json` 须是合法 JSON，其中 `canary: true` 的用例（每次发版前全量跑的行为回归，做法见 `docs/金丝雀行为回归.md`）字段齐（`kind`、`prompt`、`expected_output`、逐条 `assertions`）、断言类型在 `CANARY_ASSERTION_TYPES` 里、沙箱用例的夹具目录与 `files` 登记在位、总数 8–12 条。23 个旧技能名也进了过期说法规则（迁移对照表与带日期的历史行除外）。改技能结构时按「先改 `routing.json` → 再改入口技能与插件 README → 最后改技能」的顺序，每一步都跑上面三份校验。

## 技能体系（35 个自有技能，统一 thirdnet-fullstack: 命名空间；另有 6 个外部技能经插件市场引用）

自有技能按项目开发流程分四层，另有一组工具技能：**入口**讲流程总图与路由，**阶段**一个环节一个技能，**模块**按端与领域讲编码规则，**手册**讲框架与模板「提供了什么、在哪」，**工具**按需加载（发布运维六个工具是一套，由阶段 `flow-release` 协调，共用规则——凭据、确认、四眼、密钥、目标机只出清单——只在它的 `references/shared-rules.md` 写全）。「做什么事 → 加载哪些技能」的唯一出处是插件根 `routing.json`；每条规则只有一个出处（是什么归手册；领域规则「必须怎么用」留模块；端的通用约定如配置、注释留在对应阶段技能；阶段技能只写流程、通用约定与指向）。旧名对照见插件 `README.md`。

- **入口（1）**
  - `thirdnet-fullstack`——全栈开发总入口：流程总图（建项 → 规划 → 前端开发 → 后端开发 → 测试 → 审查验证 → 文档与交付 → 发布，八个环节各产出什么）、任务路由（这件事该走哪几步、加载哪些技能）、任务分解（怎么拆成写进 `plan.md` 的任务清单）。前端先行、Admin CRUD 模式、前后端类型映射、RBAC 桥接、新增模块先冻结契约；默认在主会话顺序推进、同一时间只有一个后端写者，用户要求并行时才按「契约冻结 → 并行派发 → 汇合」把页面与后端同时派给子代理
- **阶段（8）**
  - `flow-scaffold`——建项：用模板把项目骨架建起来（后端 `dotnet new thirdnet-admin`、管理后台前端、小程序与微服务可选），默认装配 Postgres MCP，写项目根 README，并做建后验证
  - `flow-plan`——规划：需求澄清（最多 3 轮）、写后端 `spec.md` / 前端 `spec.md` 与页面规格、把需求分解成任务清单写进 `plan.md`；各类文档模板在这里
  - `flow-frontend`——前端开发：契约五件套并冻结 → 页面 → Mock 下验证 → 记 changelog，带回可测清单；另有前端工程的通用约定（接口调用与加载、按钮防重复点击、SFC 行数上限、外部技能依赖）
  - `flow-backend`——后端开发：按契约实现（实体 → 数据 → 接口 → 权限 → DI → 菜单 → 编译与 Swagger 自查），带回可测清单；另有后端工程的通用约定（架构三层、技术栈版本锚点、配置文件约定、代码注释）
  - `flow-test`——统一 E2E 测试技能，两条通道由 `detect` 自动识别：① ThirdNet 模板生成的项目自带测试底座 `e2e/`（在 Admin 解决方案根 `backend/{ProjectName}.Admin/`，不在项目最外层；嵌套布局的前端工程从 Admin 模板 0.0.72 起由底座自动识别，更早的模板才须在 `e2e/target.json` 用 `webDir` / `minigramDir` 指路；只编排、不重写底座，往 `e2e/business/` 补业务用例）；② 非 ThirdNet 项目——从代码库生成纯 UI 驱动的 Playwright（Python）套件 `testing/`（多角色 + 数据范围 + 跨端一致 + 越权负向「按钮 DOM 不存在」；测试不直连后端、仅驱动 DOM），迭代往里补用例。两通道共用「探测 → 环境（Docker 优先，装不了给外部测试组件）→ 补用例 → 后台执行 → 报告与风险分级 → 覆盖对账（功能覆盖率与未覆盖清单，逐条原因与手工测试建议）→ 修复闭环」，执行前先问执行模式（自动修复默认 / 只测不修只列失败与归因、不修复、不隔离），配套编排器 `skills/flow-test/scripts/e2e-orchestrator.mjs`（TS 轮次默认 4 个 worker，结果附录带耗时构成；`coverage` 子命令出 `coverage.md` / `coverage.json`，由 `e2e-coverage.mjs` 实现；多个项目可由编排器隔离后同时跑——共享 PostgreSQL / Redis + 每个项目独立的槽位端口 / 测试库 / Redis 键前缀 + 按在跑轮次分摊默认 worker，Admin 模板 0.0.78 起，`infra` 子命令管共享实例）；含微信开发者工具的探测、安装引导与一键部署（`deploy`）——小程序用例的运行时可选、默认微信
  - `flow-review`——审查验证：全栈代码审查（七个维度：前后端规范、跨端契约、业务正确性、性能、安全、文档与流程），产出 review-report.md
  - `flow-deliver`——文档与交付：项目交付文档生成（需求规格/系统设计/用户手册/测试用例，Markdown 可转 Word），最后给出交付说明；另可生成技术参考类「数据库表结构文档」（经 dbhub MCP 实时导出 PostgreSQL 表结构：表名/schema/表用途/字段·列名·类型·注释·备注）；交付说明六项（含「发布就绪」）
  - `flow-release`——发布（发布套的协调入口）：先 `release-status` 定位状态（是否已接入、SVN 待提交、配置是否就绪、最近构建），再按场景编排表调用发布工具——SVN 提交与发布分支、按环境配置交接单、Jenkins 构建 → 部署测试 → 审批提醒 → 正式、小程序上传到微信、回滚——最后给出发布回执；不代点审批、不在目标机上执行命令。共用规则在它的 `references/shared-rules.md`
- **模块（11）**
  - `be-api`——后端接口：Controller / Service / DTO / API 端点（按端分层 Manager / App / Cockpit / Third / Shared，含首页 / 仪表盘汇聚接口写法）
  - `be-data`——实体 / DbContext / 迁移 / 批量操作（含 PostgreSQL 最佳实践、统计与复杂查询的选型）
  - `be-auth`——认证（JWT/Basic/ApiKey，API Key 走 `Authorization: Bearer sk-…`）与授权（RBAC / `[PermissionAuthorize]`、终端策略 `ManagerUser` / `ApiKey`、签名换令牌端点专用的 `ApplicationSignature`（只认应用签名，登录令牌不作凭据）、scope 范围授权 `[ProviderAuthorize]`）；需改密令牌服务端强制（`pwd_change_required`、白名单、`ThirdNetGuardOptions`）与框架全局守卫
  - `be-cache`——Redis 缓存域 / 缓存决策（什么数据必须缓存）/ 分布式锁
  - `be-job`——后台任务（BackgroundRunner）/ 非关键写入异步批量落库
  - `be-dict`——枚举字典 / 自定义字典的后端写法（`[SystemDict]`、响应 DTO 带 `*_label`、业务判断用枚举成员）
  - `fe-api`——API 接口 TypeScript 规范（策略工厂模式 `IXxxApi`、Real/Mock 切换、契约五件套的落点、URL 与 DTO 命名）
  - `fe-admin`——管理后台前端的页面规则（模板内置模块的保护清单、CRUD 页面开发）
  - `fe-miniapp`——小程序（uni-app）的页面开发规则与模板内置模块保护
  - `fe-dict`——前端枚举字典 / 自定义字典使用（下拉、提交、表格列、筛选、业务判断）
  - `fe-style`——Apple 风格设计系统与 CSS/SCSS 规范
- **手册（1）**
  - `framework-guide`——框架与模板说明书：框架类库与各模板「提供了什么、结构在哪」（Admin 模板、Service 模板、框架类库、管理后台前端脚手架、小程序脚手架与升级工具的包名、目录结构、内置模块、配置节与启动流程）；编码规则在模块技能与阶段技能的通用约定里，这里不讲
- **工具（14）**
  - `tool-upgrade`——前后端模板升级（`thirdnet-migrate` / `create-thirdnet-admin` / `create-thirdnet-uniapp`）：工具只做 diff 对比，由 AI 逐文件判定并直接改文件
  - `tool-prototype`——原型分支同步编排（固定命名 `.Proto` 分支 + 与 main 双向 `svn merge` 同步；支持派生 `.Proto.{Feature}` 并行功能分支、选择性合并到主干，六确认门 A/B/C/D/E/F）
  - `tool-mcp`——Postgres MCP 装配（Admin 创建时默认挂 `@bytebase/dbhub`，让 AI 助手直查 PostgreSQL（Claude Code 与 ZCode 各写各的项目级配置）；连接串从 appsettings 读出、用户确认用哪个库）
  - `tool-token-usage`——当前会话 Token 消耗统计分析（数据源：ZCode 会话日志 / Claude Code·WorkBuddy(CodeBuddy) CLI 的 /context 与 transcript：消耗正常性体检【是否正常/异常过大识别】 + 上下文窗口分类占比 + 子代理消耗汇总 + 原因诊断 + 节省优化建议）
  - `tool-md-to-word`——Markdown 转 Word（.docx）
  - `tool-digital-twin`——园区 3D 模块生成（Vue 3 + Three.js，1920×1080 舞台 + 楼栋切换器 + POI 打点 + 地下车库多层剖面，3 种视觉风格：cyber / night-realistic / realistic）。数据分层：基础信息静态内联（含地下车库 `garages[]` 几何+占用），动态数据走 `IDigitalTwinApi` 契约层（Mock/Real 工厂，`VITE_MOCK_ENABLED` 切换）。随包发布完整范式 `assets/park-scene.impl.ts` + `building-geometry.ts` + 2D 组件范式 + 6 个 API 契约层模板，生成器「拷贝-改」。详见技能内 `SKILL.md` 与 `references/`
  - `tool-env-config-extract`——部署配置提取：扫描项目各宿主的 `appsettings*.json`、代码里的配置读取点与环境变量读取，AI 复核补全后生成 `deploy/.env.example`（按模块分组、每个变量带用途 / 必填 / 是否敏感 / 是否沿用旧值的注释，敏感值只用占位符）与 `docs/deployment-config.md`；前端的 `VITE_*` 单独成清单（会打进浏览器，不能当保密凭据）；给了旧服务器配置时逐键出差异表与迁移建议，必须沿用旧值的键（加密密钥、JWT 密钥对等）单独标注。配套扫描脚本 `scan-config-usage.mjs`（零依赖：`scan` / `verify` / `diff`，只做辅助，结果须经 AI 结合代码复核）
  - `tool-svn-release`——SVN 提交与分支：核对/补齐忽略规则、提交（`commit plan` → 用户确认 → `commit apply --yes`，回报修订号）、按需建发布分支、合并、打标签、发布日志；原型分支 `.Proto` 不归它；分支模型与提交说明类型的唯一出处在它的 `references/svn-conventions.md`
  - `tool-config-export`——配置交接：从 `deploy/.env.example` 按环境生成空值填写件 `config/env/<env>/`（被忽略）、检查未填项（只列键名）、对比键变化、导出不含任何值的配置交接单 `deploy/config-handover-<env>.md`
  - `tool-deploy-standard`——接入发布标准：用仓库根 `deploy-framework/` 的项目模板生成 `deploy/project.json`、`ci/Jenkinsfile[.<component>]`、`ci/release-manifest.json`、`deploy/README.md`、`config/README.md` 与运维清单 `deploy/ops-onboarding.md`，再做静态自检；可执行框架不进技能（技能里只有模板与校验脚本的副本，并注明框架版本）
  - `tool-jenkins-admin`——Jenkins 供给：`doctor` 体检、插件、脚本批准、凭据、用户令牌、角色、全局变量、节点、项目 Job（按 `ci/release-manifest.json`）、框架版本、环境清单、备份，以及配置快照 `export snapshot|diff`；写操作先出计划、确认后 `--yes`，用管理员凭据
  - `tool-jenkins-release`——Jenkins 发布：`probe` / `trigger`（必填参数显式传齐，先预览后 `--yes`）/ `wait`（成功 0 / 失败 2 / 挂起审批 10 / 超时 11）/ `status` / `console` / `pending-input`，用只属于 `release-engineers` 的发布账号；不审批
  - `tool-release-maintain`——发布运维：巡检（九项）、按 Jenkins 构建记录做发布审计、备份与季度恢复演练、框架升级与目标机变更编排、排障、新项目接入与 Octopus 迁移的验收；没有自己的脚本，复用上面两个 Jenkins 工具的命令，目标机只出命令清单
  - `tool-sec-test`——安全测试：目标发现与授权门（回环确认直连、非回环两问授权、生产只读）、自动基线探针（安全响应头 / HTTP 方法 / CORS / 暴露面 / 报错泄露 / 认证基础 / 敏感字段 / HTTPS）、依赖漏洞扫描、ZAP / nuclei 扫描与按 OWASP 清单的 AI 探测，经脚本 `probe` 发包（令牌不进命令行与上下文），每条发现复现验证，出 `security-report.json` 由 `flow-review` 并入审查报告；只打授权目标、非测试库默认只读、写类只打 `SEC_` 一次性对象，不改产品代码
- **外部技能（6，引用不内置）**：`vue-best-practices`、`vue-pinia-best-practices`、`vue-router-best-practices`、`vue-jsx-best-practices`、`create-adaptable-composable`（vuejs-ai/skills）、`frontend-design`（anthropics/skills）——前端开发环节在编码前检验其是否已安装（`flow-frontend`「外部技能依赖」），缺失则停止并给出安装命令（Claude Code 用 `/plugin`，ZCode 在「设置 → 插件管理 → 发现页」）

## 技能编写约定

- **骨架**：阶段技能必须含七个二级标题「何时进入 / 前置条件 / 步骤 / 产出文档 / 完成判据 / 用到的技能 / 下一步」，顺序不限、可另加标题（环节专属内容建议挂在相应固定标题下，如 `flow-test` 的「测试阶段委派」在「何时进入」下、`flow-deliver` 的「交付说明」在「产出文档」下，但不禁止另起章节）；模块技能必须含「适用范围 / 代码审查清单 / 相关规则」三个二级标题，规则章节写在中间；入口、手册与工具技能不强制。
- **描述**：frontmatter `description` 写三句——做什么、何时用（带触发词）、边界（不做什么、该用谁），每句以「。」结尾，折叠空白后不超过 300 字符；阶段技能以「环节 N·X。」开头（这个句号算一句），非阶段技能不以「环节」开头。
- **技能版本**：技能正文有实质内容变化（新增、删除或修改带内容的章节 / 规则 / 流程）时 bump 该技能 `metadata.version`——新增章节或规则升 MINOR，其余实质修订升 PATCH；错字、术语替换、纯指向 / 锚点修正与空节清理不动。入口技能跟随插件版本；根 `README.md` 已有的技能版本行随之同步。
- **规则单一出处**：一条规则只写一处——「是什么」（框架 / 模板提供了什么、结构在哪）归 `framework-guide`，「必须怎么用」留在模块技能，端级通用约定留在对应阶段技能（如 `flow-backend`「配置文件约定」）；阶段技能写流程与这些约定，用「用到的技能」表指向模块与手册；同一内容不要在两个技能里各抄一份。
- **篇幅**：技能正文要短——改技能只替换不追加，细节进 `references/`，同一句话只写一处、别处一行指向。每个技能的入口正文与 `references/` 各有字符数预算（`SKILL_SIZE_BUDGET`，发版断言「篇幅」拦超出）；确需变长时单个技能入口正文一轮改动增幅不超过 3%、参考文件合计不超过 0.5%，并在变更记录里写明原因；确需超出这两条上限的（如 4.8.0 的参考文件 +4.25%）须在变更记录里写明原因并经用户确认。
- **随发版变的事实不写死**：测试底座的规模与耗时只写在 `flow-test/references/ts-test-index.md`（带日期的快照），别处写「几百条、远超单条命令的时限」；「现行基线」式的版本说法（「0.0.NN 的底座 / 源码」）只写在 framework-guide「校准基线」；手册里的清单计数（控制器数、顶层键数、组件数等）不写——清单由表格逐行列出，版本差异写成「X 起 新增 / 删除 Y」。「X 起」「X 及更早」是引入标记，不受此限。发版断言的「不写死」组（`VOLATILE_FACT_RULES`）拦违规。
- **路由**：任务 → 技能的映射、合规门的「路径 → 必需技能」规则只在 `routing.json` 里改，技能正文与其他文档只指向它，不复述整表。
- **术语**：运行时文本统一称「入口技能」（`thirdnet-fullstack`）；发版断言的「大脑一致」标签里「大脑」即指它。
- **新增或改名技能时要动的地方**：① `routing.json`；② 技能目录、frontmatter `name`（须等于目录名）与 `metadata.version`；③ 插件版本号五处（见上「版本号多处同步」）与「N 个自有技能」计数六处（`plugin.json` 与 marketplace 条目的 description、插件 README、仓库根 README、仓库根 `CLAUDE.md`、`全栈开发手册.md`）；④ 其他 `SKILL.md` 里对它的引用与相对链接；⑤ `hooks/`（合规门名单与提示）与 `agents/`（子代理强制调用的技能）；⑥ 文档与手册（插件 README 的技能清单与旧名对照、`CHANGELOG.md`、`全栈开发手册.md`、`docs/new-hire-manual`）。
- **发版前自检**：跑「常用命令」里的 `node scripts/check-layout.mjs` 与各份 `node --test`；改了技能正文或脚本时把金丝雀整套跑一遍（`docs/金丝雀行为回归.md`）；每条新约定先补断言与测试，再改正文。

## 常用命令

钩子脚本单元测试与发版前布局检查（Node.js，零依赖）：

```bash
node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs   # 钩子路由 / 五件套配套检查 / 入口守卫 / 增量缓存 / 会话内合并 / 失败调用 / Read 拦截用例
node --test scripts/check-layout.test.mjs                          # 发版断言：source 结构 / 技能计数 / 重复键 / 入口 name / 文档链接 / README 版本行 / 变更记录两节 / 金丝雀用例结构 / 过期说法 / 不写死 / 环境信息（后三组连仓库根 AGENTS.md 一起扫）/ 技能体系结构（路由清单、入口技能三张表、发布编排、写作约定、执行规则一致、单一出处、插件 README 分层）与参考文件孤儿的纯规则 + 仓库副本变异后运行脚本
node --test plugins/thirdnet-fullstack/skills/flow-test/scripts/e2e-orchestrator.test.mjs   # 测试编排器纯函数：输出解析 / 报告归集 / 风险分级 / 参数解析 / 端口与本地配置解析 / 多项目并行的探测与执行接线（含调用 Python 骨架单测）
node --test plugins/thirdnet-fullstack/skills/flow-test/scripts/e2e-coverage.test.mjs     # 覆盖对账纯函数：Controller 端点清单 / 路由匹配 / 用例归属（字面量、helper 调用链、页面对象）/ 界面入口 / notes 校验与算数 / 报告渲染 / 两条通道端到端
node --test plugins/thirdnet-fullstack/skills/flow-test/scripts/e2e-isolation.test.mjs     # 多项目并行的隔离身份：槽位端口派生 / 库名与键前缀 / 配置合并 / 槽位占用与回收 / 并发租约（全用临时目录，不碰真实状态目录）
node --test plugins/thirdnet-fullstack/skills/flow-test/scripts/e2e-shared-infra.test.mjs  # 共享 PostgreSQL / Redis 的起停：compose 输出解析 / 四种状态 / 拉起与复用 / 等待就绪 / down 与 --purge（compose 命令全部注入假实现）
node --test plugins/thirdnet-fullstack/skills/tool-env-config-extract/scripts/scan-config-usage.test.mjs   # 部署配置扫描：JSONC 解析 / 值分类 / 配置读取点与 Options 绑定 / 前端与部署资产 / 覆盖率 / 清单校验 / 新旧配置对比（值不回显）/ 端到端
node --test plugins/thirdnet-fullstack/skills/flow-release/scripts/release-status.test.mjs            # 发布状态汇总：参数 / 接入状态 / 配置与 Jenkins 文本解析 / 下一步判断 / 渲染；桩兄弟脚本下跑通整条汇总与逐段降级（含 --jenkins）
node --test plugins/thirdnet-fullstack/skills/tool-svn-release/scripts/svn-release.test.mjs           # SVN 提交与分支（假 svn 桩）：忽略规则 / 提交计划与密钥拦截 / 新目录展开 / 属性改动 / 分支与合并 / 修订号回报 / 凭据经标准输入
node --test plugins/thirdnet-fullstack/skills/flow-scaffold/scripts/gen-agents-md.test.mjs            # 建项路由文件：渲染（任务 / 模块两表取自 routing.json、竖线转义）/ 写入与刷新（新建、只换自己那一段、跟随 CRLF）/ CLAUDE.md 补一行桥接 / --stdout / 退出码
node --test scripts/skill-canary.test.mjs                            # 金丝雀配套脚本：用例表 / svn log --xml 解析 / 断言与评审结论的解析 / 评审提示词与汇总表 / 命令行；用真实 svn 搭沙箱后做两段式核对（S1 漏了忽略规则会报缺、S3 动过文件会报不过；没有 svn 时跳过）
node scripts/skill-canary.mjs list                                   # 金丝雀：list / sandbox <tag> / check <tag> / judge-prompt <tag> / routing / report，做法见 docs/金丝雀行为回归.md
node --test plugins/thirdnet-fullstack/skills/tool-config-export/scripts/config-export.test.mjs       # 配置交接：填写件生成与只追加缺失键 / 未填检查（不回显值）/ 键差异 / 交接单不含值
node --test plugins/thirdnet-fullstack/skills/tool-deploy-standard/scripts/scaffold.test.mjs plugins/thirdnet-fullstack/skills/tool-deploy-standard/scripts/check-onboarding.test.mjs plugins/thirdnet-fullstack/skills/tool-deploy-standard/scripts/framework-sync.test.mjs   # 接入发布标准：脚手架替换值与清单 / 自检（含 SVN 连通性的分级，用真实 svn 客户端对本地临时仓库验证）/ 技能内副本与 deploy-framework 源一致（源不在时跳过）
node --test plugins/thirdnet-fullstack/skills/tool-jenkins-admin/scripts/jenkins-admin.test.mjs plugins/thirdnet-fullstack/skills/tool-jenkins-admin/scripts/job-config.test.mjs plugins/thirdnet-fullstack/skills/tool-jenkins-admin/scripts/jenkins-admin-live.test.mjs   # Jenkins 供给：admin-helpers doctor（凭据 ID 取清单 / FRAMEWORK_ROOT 分级 / 脚本签名）、Job 配置生成（SCM、参数、制品复制授权）；live 用假 curl 走 --yes 路径（节点默认 EXCLUSIVE、jobs apply 首次运行提示、doctor 协议校验先于请求）
node --test plugins/thirdnet-fullstack/skills/tool-jenkins-release/scripts/jenkins-release.test.mjs   # Jenkins 发布（内置 mock Jenkins）：探测 / 计划模式与必填守卫 / 中文参数按 UTF-8 到达 / 无参 Job / wait 的 0·2·10·11 / 待审批查询
node --test "plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/*.test.mjs"   # 安全测试编排器纯函数：目标发现 / 授权与 scope / 工具探测 / 进程与端口 / 基线探针与级别映射 / 依赖解析 / 会话与写闸 / 报告与清理——子进程、docker、fetch 全部注入假实现
node scripts/check-layout.mjs                                      # 发版前：钩子位置 + 版本号五处同步 + 自有技能计数 + 技能体系结构 + 外部技能名单一致性 + 外部条目结构 + JSON 重复键 + 技能入口与引用（含参考文件孤儿） + 过期说法 + 单一出处 + 根 README 技能版本行
```

本仓库无构建系统。可执行脚本有九处：数字孪生技能下的 Python 工具（位于 `plugins/thirdnet-fullstack/skills/tool-digital-twin/scripts/`）、Token 统计脚本（`plugins/thirdnet-fullstack/skills/tool-token-usage/scripts/analyze_token_usage.py`，仅标准库）、Markdown 转 Word 脚本（`plugins/thirdnet-fullstack/skills/tool-md-to-word/scripts/md_to_docx.py`，用法与依赖见该技能）、部署配置扫描脚本（`plugins/thirdnet-fullstack/skills/tool-env-config-extract/scripts/scan-config-usage.mjs`，零依赖：`scan` 列配置来源 / `verify` 校验 `.env.example` / `diff` 对比旧配置，输出里不回显任何配置值）、测试技能下的 Node 编排器（`plugins/thirdnet-fullstack/skills/flow-test/scripts/e2e-orchestrator.mjs`，零依赖：两条通道的探测 / 环境 / 后台执行 / 报告 / 覆盖对账 / 清理；覆盖对账的实现与单测在同目录 `e2e-coverage.mjs` / `e2e-coverage.test.mjs`，多项目并行的实现在 `e2e-isolation.mjs`（槽位 / 端口 / 库名 / 键前缀）、`e2e-shared-infra.mjs`（共享 PostgreSQL / Redis），compose 资产在 `skills/flow-test/assets/shared-infra/`）与 Python 骨架单测（`plugins/thirdnet-fullstack/skills/flow-test/scripts/skeleton-python.test.py`，仅标准库）、发布套的零依赖 Node 脚本（都在各自技能的 `scripts/` 下：`flow-release/release-status.mjs` 发布状态汇总，`tool-svn-release/svn-release.mjs` 提交与分支，`tool-config-export/config-export.mjs` 配置交接，`tool-deploy-standard/scaffold.mjs` 与 `check-onboarding.mjs` 接入脚手架与自检，`tool-jenkins-admin/job-config.mjs` 与 `jenkins-admin.sh`（bash + curl）Jenkins 供给，`tool-jenkins-release/jenkins.sh` 发布触发与等待；写操作默认只出计划，带 `--yes` 才执行，输出里不含任何凭据）、建项路由文件生成脚本（`plugins/thirdnet-fullstack/skills/flow-scaffold/scripts/gen-agents-md.mjs`，零依赖：在项目根写 / 刷新 `AGENTS.md` 的「任务 → 该加载的技能」一段，内容取自 `routing.json`，重跑只换自己那一段；项目根已有 `CLAUDE.md` 时补一行 `@AGENTS.md`）、安全测试编排器脚本（`plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-orchestrator.mjs`，零依赖 Node：`detect` 探测项目形态 / 目标候选 / 工具与阻断项，`target` 写本轮授权与模式的 `scope.json`，`baseline` 跑自动基线探针，`deps` 汇总依赖漏洞，`probe` 代理 AI 的外发探测请求（授权与限速），`report` 渲染安全报告，`cleanup` 收进程、删 `SEC_` 数据与列残留）。数字孪生工具（以下命令与下文的 pip 命令均在仓库根执行；脚本在 `plugins/thirdnet-fullstack/skills/tool-digital-twin/scripts/` 下，用变量 `DT` 代指该路径）：

```bash
DT=plugins/thirdnet-fullstack/skills/tool-digital-twin/scripts

# 校验 Park Spec JSON（结构 + 业务规则：楼栋出界/重叠、POI 越界 FAIL；token 覆盖白名单、车位密度 WARN）
python $DT/validate_spec.py <spec.json>            # 详细输出
python $DT/validate_spec.py <spec.json> --quiet    # 仅退出码（0=有效 / 1=无效 / 2=用法错误）

# 自动不重叠布局（修复 validate_spec.py 报告的 AABB 重叠/出界）
python $DT/layout_park.py <spec.json>

# token → tokens.css（含 --brand 品牌色派生）：<style> 为 cyber / realistic / night-realistic，
# 输出默认写到 src/styles/tokens.css（相对当前目录），指定 token 文件用 --tokens <theme.tokens.json>
python $DT/generate_theme.py <style> --out <项目根>/src/styles/tokens.css

# 脚手架 + Mock 数据生成
python $DT/generate_data.py <spec.json>
```

可选依赖（启用 `validate_spec.py` 的 jsonschema 全量校验，缺失则降级为手工键检查）：

```bash
pip install -r plugins/thirdnet-fullstack/skills/tool-digital-twin/scripts/requirements.txt
```

## 技术栈（生成项目使用，非本仓库）

- **后端**：.NET 10 + PostgreSQL + EF Core；ThirdNet.Vibe 框架；Redis 缓存域（Read-Through + DB 回退）+ JWT（国密）认证；网关仅允许 GET/POST。
- **前端**：Vue 3 + Element Plus + Vite（Web）；ThirdNet 小程序模板 uni-app（移动端，发布为微信小程序 mp-weixin + H5）。

## 开发约定

- 全栈场景由入口技能 `thirdnet-fullstack` 进入（默认在主会话顺序推进，用户要求并行时才派发子代理）；建项用 `flow-scaffold`，纯单侧任务直接用 `flow-backend` / `flow-frontend`，查框架与模板结构用 `framework-guide`。
- 编辑前后端功能性代码前先 Skill 加载对应技能（PreToolUse 门）。
- 功能性变更收尾前调用 `flow-review`（Stop 收尾门）；带测试底座时（Admin 解决方案根 `backend/{ProjectName}.Admin/` 下有 `e2e/`）先过 `thirdnet-fullstack:flow-test` 的测试环节（Stop 测试门），不在主上下文里手跑 `npm run test:isolated`。用本插件建项的嵌套布局里 `e2e/` 不在项目最外层；前端工程从 Admin 模板 0.0.72 起由底座自动识别，更早的模板才须在 `e2e/target.json` 用 `webDir` 指路。
- 前端编码前确认 6 个外部技能已安装（未安装 → `/plugin install <技能名>@thirdnet-plugins`）。
- `.gitignore` 排除 `.playwright-mcp/` 与本地 `park-digital-twin/` 工程——不要提交这些目录。
