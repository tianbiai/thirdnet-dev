# 后续开发路线图：thirdnet-fullstack

- 日期：2026-12-14
- 基线：`main@d0181eb`（thirdnet-fullstack 3.4.0，清单 0.95.0）
- 状态：批次 1 已实施（3.5.0，结果见插件 CHANGELOG 3.5.0）；整体审查确认的 12 项不一致已在 3.5.1 修复（见 1.5 与插件 CHANGELOG 3.5.1）；批次 2–5 未开始
- 相关文档：[外部技能去内置化设计](../specs/2026-11-28-external-skill-reference-design.md)、[测试体系交接文档](../specs/2026-12-12-e2e-handoff-plugin-and-template.md)

本文件是插件仓后续工作的唯一进度表：做完一项就在这里划掉，新发现的欠账也记进来。

---

## 1. 排查结论（2026-12-14）

对 3.4.0 做了一轮只读排查（文件、文档、模板仓源码与已发布的模板包），结论分四类。

### 1.1 已在批次 1 处理

| # | 问题 | 证据 |
|---|---|---|
| 1 | **Admin 建项流程与模板不符。** 模板 0.0.68 起随包带可运行的开发配置，启动时自动迁移、对账、播种；插件仍要求先手填 `appsettings.json` 再执行 `dotnet ef database update` | `backend-workflow/SKILL.md`、`references/project-creation.md`、`thirdnet-fullstack/SKILL.md`；模板仓 `content-files/README.md`、`docs/superpowers/specs/2026-12-09-docker-dev-env-design.md` |
| 2 | **重复的解决方案文件。** Admin 模板 0.0.60 起自带 `{ProjectName}.slnx`（含 4 个工程）；插件的步骤 4 仍手动 `dotnet new sln -n {ProjectName}.Admin`。在隔离环境里按插件步骤实际生成，目录里出现 `Smoke.slnx` 与 `Smoke.Admin.slnx` 两份 | 实施中发现；模板仓提交 `56fa0c4` |
| 3 | **微服务的生成位置、目录层级、工程数都不对，且「生成后修复 A / B」已过时。** 模板把微服务生成在 Admin 解决方案根内，两层目录，共 4 个工程（API、Database 加自带的 Common / Cache 副本）；插件写在 `backend/` 下生成、三层目录、2 个工程，并要求手工改 ProjectReference 路径、替换残留字面量。用已发布的 Service 模板 0.0.62 实际生成：引用路径正确、无残留字面量 | 实施中发现；`net-microservice-generator/SKILL.md` |
| 4 | **审查规则里一条同源断言**（「微服务引用 Admin.Common + Admin.Cache」），照它审查会把现行模板的正确结构判成问题 | `fullstack-review/references/review-rules.md` A6 |
| 5 | **NuGet 源命令在 .NET 10 SDK 上直接失败。** 不带 `--allow-insecure-connections` 报「NuGet 需要 HTTPS 源」（SDK 10.0.301 实测） | `backend-workflow/references/internal-registry.md` |
| 6 | **「开发配置已加入 .gitignore」不成立。** 两个模板包里都没有 `.gitignore`，生成出来的项目也没有 | Admin 0.0.70、Service 0.0.62 的 nupkg；`net-microservice-generator/references/appsettings-management.md` |
| 7 | **发版断言的漏网**：marketplace 条目里 `category`、`strict` 各重复一次；仓库根 README 的技能版本行写旧（`thirdnet-template-upgrade` v0.12.1，实际 0.13.0）；根 README 仍写「Redis 三层缓存」 | 3.5.0 修复，并加了四组断言防止复发 |
| 8 | **Token 脚本没有 GLM-5.4 的窗口映射**，窗口类检查全部降级为「不可得」 | `token-usage-analysis/scripts/analyze_token_usage.py` |

### 1.2 已排除

- **多个 `--grep` 用 `|` 拼接会被 cmd 吃掉**（模板仓 12-13 遗留清单 P1-1）：底座改为不经 shell 启动 Playwright 的提交（`7df7f97`）早于套件随模板下发（`15d0f7c`）与版本号升到 0.0.71（`fe1efc9`），所以任何带 `e2e/` 的模板都含这处修复。不必单独立项，批次 2 实跑时顺手跑一次多 `--grep` 即可。
- **3.2.0 留给模板仓的三项**：uniapp 脚手架登记改密页（现 0.0.6 已登记）、admin 脚手架适配器改正则版（现 0.0.44 已是正则版）已解决；第三项「框架库守卫发版」仍未核对，记入 1.4。
- **3.3.0 的 ZCode 线上回归**：2026-12-14 在 ZCode 会话里 Read 缓存内的自有技能 `SKILL.md`，被拦截且原因全文可见；Read 其他插件的技能放行。通过。
- **外部技能安装验证**（设计文档 Task 8）：本机 ZCode 与 Claude Code 的插件缓存里都已有 6 个外部技能条目，ZCode 会话的技能列表里也能调到。关闭。

### 1.3 仍待处理

| # | 问题 | 落到哪一批 |
|---|---|---|
| A | 3.4.0 的四条「未验证」：技能经插件加载后的触发与路由、业务用例只实跑过有限类型、修复闭环三个分支没触发、Stop 测试门没跑过真实会话 | 批次 2 |
| B | ZCode 不加载 prompt 型钩子，收尾门四道门在 ZCode 全部不生效 | 批次 3 |
| C | 老项目路径没落地：交接文档第 10 节「在真实老项目上验证引导流程」没做；领导需求第 9 条只满足了一部分 | 批次 4 |
| D | 覆盖的「可枚举分母加缺口清单」口径是否已写进技能文档，没有核对 | 批次 4 |
| E | 仓库没有 CI；六个 Python 脚本没有自动化测试 | 批次 5 |
| F | 技能入口文件偏大（协调技能、`net-api-developer`、`net-auth`、`frontend-workflow` 各 34–36 KB），是否该瘦身缺少数据 | 批次 5 |
| G | 示例里的字段名与框架约定不一致：多处示意性示例的时间字段叫 `created_at` / `updated_at`，框架审计字段是 `created_time` / `updated_time`（`api-typescript-spec`、`net-efcore-developer/references/cte-batch-patterns.md`、两个 spec 模板）；示例主键 `order_id` 与「主键 `long id`」的约定也不一致 | 下一小版本 |
| H | 技能描述常驻上下文：25 个技能的 description 合计约 16.8 KB，每次会话都在；核心流程技能没有评测集 | 批次 5 |

### 1.4 待定夺的旧遗留

| 项 | 记录于 | 建议 |
|---|---|---|
| PostToolUse 没有端类型目录校验 | CHANGELOG 2.41.0「注意（后续）」 | 做，并入批次 3 的钩子改动（路径不含端类型目录时软告警） |
| Service 微服务装配 MCP | CHANGELOG 2.34.0「创建 Admin 管理后台项目」条目 | 降为在 `net-microservice-generator` 加一行指引，不单独做技能 |
| 数字孪生：god ray（realistic）因 WebGL 黑底 bug 暂禁、water UV 漂移只挂状态、skill 模板回写 | CHANGELOG 2.28.0「已知遗留」 | 先确认是否仍是问题，不是就关闭 |
| 一致性复核里评为 75–79 分的 10 条（如 300 行 SFC 上限与受保护模板页面的冲突、生成项目无 `build:proto` 脚本、钩子 `auth/` 关键词的覆盖面） | CHANGELOG 3.0.2 | 清单文件已不在模板仓工作区，需从模板仓 git 历史找回后逐条裁决 |
| 框架库 `ThirdNet.Vibe.WebAPI` 的守卫是否已随版本发布 | CHANGELOG 3.2.0 | 核对已发布的框架包版本 |

### 1.5 整体审查（2026-12-14，已在 3.5.1 修复）

对照框架仓源码把插件的技能整体过了一遍，确认 12 项不一致，全部在 3.5.1 修复，并加了一组「过期说法」发版断言防止复发（细节、依据的框架仓文件与未验证项见插件 CHANGELOG 3.5.1）。根因是同一个事实在多个技能里各写一份，框架侧改了、插件没跟上。

| # | 问题 | 严重度 | 修复落点 |
|---|---|---|---|
| 1 | 新模块的菜单登记方式过时：多处写「往 `t_sys_menu` 插数据」，框架实际是代码定义 + 启动对账（`MenuSync.Definitions`） | 高 | 能力目录新增「菜单对账（Data/）」作单一出处；`net-auth`、协调技能、后端子代理、`backend-workflow`、`fullstack-review` 改写 |
| 2 | 测试底座认不出插件强制的嵌套布局（`e2e/` 在 Admin 解决方案根，前端在外面两层） | 高 | 统一「Admin 解决方案根带测试底座」的说法；建项时写 `e2e/target.json`；Stop 提示词与钩子测试同步 |
| 3 | MCP 技能把两个库的内容写反（`t_sys_*` 系统表在 admin schema） | 中 | `thirdnet-mcp-setup` 两处表对调 |
| 4 | `vue-tsc --noEmit` 对 Web 工程是空跑（方案式 tsconfig） | 中 | 改为 `npm run type-check`（`vue-tsc -b`） |
| 5 | 日期时间写成 ISO 8601（框架输出 `yyyy-MM-dd HH:mm:ss`） | 中 | 协调技能、审查技能、`api-typescript-spec` 的示例 |
| 6 | `--api-target` 的行为描述过期（脚手架 0.0.44 起写入 `.env`） | 中 | `admin-template-setup` |
| 7 | `SaveChangesWithUniqueGuardAsync` 一处说在框架库、一处说在模板层 | 低 | 归位到模板层，同层补 `ConfigureAuditFields()` |
| 8 | 受保护视图清单漏 `src/views/app/` | 中 | `frontend-workflow`、`review-rules.md` |
| 9 | 「依赖缺失提醒」已过期（模板依赖随脚手架合并） | 低 | 删除 |
| 10 | `.mcp.json` 落点写成解决方案根（全栈布局下不会被加载） | 中 | 改为用户打开项目的那一层 |
| 11 | 框架仓 `CLAUDE.md` 的插件章节仍写 `thirdnet-backend` / `thirdnet-frontend` | 低 | 框架仓 `CLAUDE.md`「插件系统」重写 |
| 12 | 技能间小矛盾（DTO 目录树、Service 目录写法、后端文档路径、迁移口径等） | 低 | 逐条改正 |

另：`api-typescript-spec` 与 `frontend-workflow` 原先没有适用域声明，已各补一句（仅适用于 ThirdNet 模板生成的项目或使用 ThirdNet.Vibe 框架的项目）。

---

## 2. 路线图

| 批次 | 内容 | 版本 | 前置条件 | 状态 |
|---|---|---|---|---|
| 1 | 一致性欠账、文档收口、发版护栏、Token 窗口映射 | 3.5.0 | 无 | 已实施 |
| 合并 | 测试技能合并：`test-automation` + `e2e-test-generator` → `e2e-testing`（两通道统一执行、环境 Docker 优先、env external、Python 骨架非交互化） | 3.6.0 | 无 | 已实施（2026-12-14，见插件 CHANGELOG 3.6.0；外部模式真跑 / compose 接管真跑 / 新会话触发路由三项未验证） |
| 2 | 把 3.4.0 的「未验证」逐条验实；嵌套布局下带 `e2e/target.json` 实跑一轮 | 修复视情况 3.6.x | 两端插件先更新到 3.5.1 | 未开始 |
| 3 | ZCode 上的收尾门（command 型 Stop 钩子） | 3.7.0 | 批次 2 完成；先做最小试验 | 未开始 |
| 4 | 老项目路径与覆盖矩阵（其中 Python 通道相关的「一次性引导」已由 3.6.0 的 e2e-testing Python 通道承接） | 3.8.0 | 一个真实老项目样本 | 未开始 |
| 5 | CI、Python 单测、技能加载开销归因（e2e-testing 的 skeleton-python.test.py 已先行落地一例标准库 unittest） | 3.9.0 | 无 | 未开始 |

版本号按届时实际顺延。

### 批次 1（已实施，3.5.0）

做了什么、验证到哪一步，见插件 CHANGELOG 3.5.0。两点要记住：

- 建项流程的依据是**实际生成**：用本机已发布的 Admin 0.0.70 与 Service 0.0.62 模板包，在隔离的模板 hive 与临时目录里生成过。没有编译、没有起容器、没有启动服务。
- 所以批次 2 里要加一项：**在一台干净机器（或清空本机模板缓存后）按新文档从头走一遍 Admin 建项**——`docker compose up -d` → `dotnet run` → `health/ready` 返回 200 → 登录。这是新流程第一次端到端实跑。

### 批次 2：验实 3.4.0 与新的建项流程

前置：ZCode 与 Claude Code 各把插件更新到 3.5.1 并重启会话；准备一个带 `e2e/` 的模板生成项目（Admin 模板 ≥ 0.0.71）。

- **建项流程端到端**（见上）。另跑一次微服务创建：在 Admin 解决方案根内生成、加入解决方案、`dotnet sln list` 看到 8 个工程、`dotnet build` 通过、`:5001/health/ready` 返回 200。
- **嵌套布局 + `target.json`**：按协调技能建一个全栈项目（前端在 `frontend/web/`），确认建项时写入了 `backend/{ProjectName}.Admin/e2e/target.json`，`test-automation` 的 `detect` 不再报「没找到管理后台前端目录」，跑一轮子集。没有小程序时确认没写 `minigramDir`（写了会在起环境时报目录不存在）。3.5.1 只在临时骨架上验到「探测通过、底座能解析到根外目录」，没有真正起环境。
- **两条修复的走查**：新会话里用「给通知管理加个模块」「跑一下 e2e」两个提示词走一遍，看菜单是否写进 `Data/MenuSync.cs` 的 `BuildDefinitions()`（不是手插库）、`target.json` 的指引是否被照做。
- **路由与触发**：新会话只给业务需求，走协调技能、两个子代理、`test-automation`、`fullstack-review`。通过标准：技能经 Skill 工具加载；子代理返回的摘要含「可测清单」；审查结论与测试报告一致。ZCode 侧由代理在更新后的新会话里配合走；Claude Code 侧需要人来跑，代理提供步骤与判定标准。
- **Stop 测试门**（仅 Claude Code）：三种情形各跑一次。有功能性改动但没补用例，应被拦并列出缺口；补齐后放行；说「先不跑测试」放行并写进交付说明。
- **补实跑的用例类型**：页面提交并等提示条、`request` 夹具的 PUT / DELETE、小程序侧（`--project=minigram`）、`--with-service`、外部模式。顺带跑一次多 `--grep`。
- **修复闭环没触发的分支**：因负载降并发重跑、模板升级「两轮协议」、同一问题修两轮仍不过时停下回报。
- **可选**：在同事的 WorkBuddy / CodeBuddy CLI 上确认插件能装、`test-automation` 能触发，记录 prompt 型钩子是否生效。

验证中发现的问题按 3.5.x 修。

### 批次 3：ZCode 上的收尾门

- **先做最小试验**：写一个只回显输入的 command 型 Stop 钩子装进 ZCode，确认三件事：stdin 给了哪些字段（工作目录、会话标识）；退出码 2 是否让模型继续且看得到原因；Claude Code 下与 prompt 型同时存在是否互相干扰。结果先给人看，再决定怎么做。
- **实现**：`hooks/skill-gate.mjs` 加 `--stop`，只做机器能核验的部分——按版本库变更集判断有没有功能性代码改动；文档（spec.md、changelog 等）存在且不早于最后一次功能性代码修改；`review-report.md` 存在、不早于最后一次修改且结论无 Critical / Major；带 `e2e/` 或 `testing/` 的项目有用例与晚于修改的测试报告。阻断复用现有的 `block()`。注释门与「纯 Bug 修复豁免」机器判断不了，留给 prompt 型。
- **防误拦**：项目里完全没有文档时只提示不阻断；每道门每次会话最多拦一次，第二次放行并附提醒。
- **配套**：`hooks.json` 在现有 prompt 型 Stop 旁加一条 command 型；单测加进 `hooks/skill-gate.test.mjs`；同步 `CLAUDE.md`、两个 README、`全栈开发手册.md` 的钩子描述。
- 试验结论不支持阻断的话，退一步只做不阻断的提醒。
- 并入：PostToolUse 端类型目录校验（软告警）。

### 批次 4：老项目路径

- 在真实老项目上走一遍模板升级，确认是否把 `e2e/` 带进项目、第一次跑的结果怎么定性。交接文档里列的本机样本是 `D:\Vibe\设备\ThirdNet.EdgeBox`（0.0.67）与 `D:\Vibe\thirdnet-tokenhub`（0.0.56）。据此给 `thirdnet-template-upgrade` 的「升级后回归」补上「首次带入底座后的基线轮」。
- 核对 `test-automation/references/case-design.md` 与 `report-format.md` 有没有「可枚举分母加缺口清单」，没有就补（领导需求第 5 条）。
- 独立的「一次性引导」暂不做，等出现不升级模板却要上测试的真实项目再说。

### 批次 5：工程护栏

- **CI**：新增 `.github/workflows/ci.yml`，在 Windows 与 Ubuntu 上各跑一遍三个 `node --test`、`node scripts/check-layout.mjs`、Python 单测。仓库托管在 GitHub，所以默认用 Actions；团队若统一用 Azure Pipelines 则改用它。
- **Python 单测**（标准库 unittest）：
  - `analyze_token_usage.py`：分级边界、无窗口与无子代理、增量消息重组、Claude 去重与压缩截断、日志目录回退
  - 数字孪生 `validate_spec.py`、`layout_park.py`：通过与失败、退出码
- **Token 技能加「技能加载开销归因」**：把 Skill 调用返回的正文按技能名归类，报告哪个技能注入了多少 token。入口文件是否瘦身，用这项数据来定。

---

## 3. 暂不纳入

- 第三方技能的内容（跟随上游）
- 模板仓自身的改造清单（交接文档 T1–T7）
- WorkBuddy IDE 版的原生支持（它没有 `/context`，也没有可解析的本地日志）

## 4. 每批收尾

- 版本同步：`plugin.json`、marketplace 条目与顶层、协调技能 frontmatter、插件 README、仓库根 `CLAUDE.md`；受影响的技能各自升版本。CHANGELOG 条目带「测试」「未验证」「版本同步」三节。
- 跑三个 `node --test` 与 `node scripts/check-layout.mjs`；有 Python 改动时跑 Python 单测（批次 5 之后才有）。
- 主会话顺序执行，不派子代理。
- 默认停在未提交状态，确认后再提交推送。
