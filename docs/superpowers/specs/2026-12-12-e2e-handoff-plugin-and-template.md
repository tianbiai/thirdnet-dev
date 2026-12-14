# 自动化测试体系改造交接文档（插件仓 + 模板仓合并改造）

- 日期：2026-12-12
- 状态：阶段性成果交接，供两个仓库**同时**改造升级使用
- 2026-12-14 更新：插件侧的 P1–P6 已随 thirdnet-fullstack 3.4.0 实施（见插件 CHANGELOG 3.4.0），第 1 节需求表里的「待做」与第 3.3 节的滞后点不再反映现状。本文档之后只作决策依据与证据索引，进度看 [后续开发路线图](../plans/2026-12-14-followup-roadmap.md)。
- 涉及仓库：`D:\Vibe\thirdnet-dev`（插件仓 thirdnet-fullstack）、`D:\Vibe\ThirdNet.AI`（模板仓）
- 基线：模板仓 `main@7198c96`（2026-12-11，工作区干净）；插件仓 `main@275384a`（thirdnet-fullstack 3.3.0）
- 本文档性质：需求、已定决策、已核验事实、实测数据、两仓各自的改造清单与接口契约

---

## 0. 一页速览

| 项 | 结论 |
|---|---|
| 需求可行性 | **可行**。领导点名的每项能力模板仓已有实现，本机实测 472/472 全绿（6.6 分钟） |
| 交付形态（已定） | **测试随模板/脚手架下发，项目自维护**；框架仓保留自己的套件做冒烟与框架回归 |
| 执行主体（已定） | **AI 在会话内自己起环境、跑到绿**；修复走 Write/Edit 过合规门 + 每轮确认门 |
| 两仓分工 | 模板仓：测试底座随模板下发 + 存量项目引导；插件仓：技能与流程接入、强制点、文档同步 |
| 本文档要解决的问题 | 模板仓已有的 `2026-12-12-generated-project-e2e-design.md` §4.1/§4.2 与本文档决策**相反**，需按本文档修订 |

---

## 1. 需求（领导原话，逐句拆解）

> 现在希望新增一个自动化测试的skill，在全栈流程中增加自动化测试的流程。每次新增功能模块或修改业务流程时，同步添加和修改自动化测试。针对功能模块形成测试用例，确保覆盖大部分的业务分支和场景，后端组件（数据库、缓存）等通过本地docker部署，调用本地接口，并自动化操作浏览器界面完成测试用例。也可以单独使用，针对老项目，生成完整的测试用例和自动化测试流程。最后给出测试报告 和 风险问题，进行修复。

| # | 需求句 | 状态 | 落点 |
|---|---|---|---|
| 1 | 新增一个自动化测试的 skill | 待做 | 插件仓：新技能（编排层） |
| 2 | 在全栈流程中增加自动化测试的流程 | 待做 | 插件仓：协调技能 + 两个工作流 + 子代理定义 |
| 3 | 每次新增模块或改业务流程时同步添加/修改自动化测试 | 待做 | 插件仓：变更→受影响用例映射 + 强制点 |
| 4 | 针对功能模块形成测试用例 | 部分有 | 插件仓：业务模块用例设计方法 |
| 5 | 确保覆盖大部分业务分支和场景 | 待做 | 插件仓：覆盖矩阵（可枚举分母 + 缺口清单） |
| 6 | 后端组件（数据库、缓存）通过本地 docker 部署 | **已有** | 模板仓：随包 compose + 隔离环境 compose |
| 7 | 调用本地接口 | **已有** | 模板仓：api-client.ts / app-api-client.ts |
| 8 | 自动化操作浏览器界面完成测试用例 | **已有** | 模板仓：81 个 spec 的 Playwright 套件 |
| 9 | 可单独使用，针对老项目生成完整测试用例与自动化流程 | 部分有 | 插件仓：老项目一次性引导 |
| 10 | 最后给出测试报告 | 部分有 | 模板仓：HTML/JSON 报告；插件仓：风险分级 + 阻断结论 |
| 11 | 风险问题进行修复 | 待做 | 插件仓：修复闭环（回工作流 → 重跑 → 审查） |

---

## 2. 已定决策（含决策依据，请照此执行）

### D1. 交付形态：测试随模板/脚手架下发，项目自维护

**决策**：
- 新生成的项目自带测试底座与用例（随 `dotnet new thirdnet-admin` / `create-thirdnet-admin` / `create-thirdnet-uniapp` 下发）。
- 项目人员自行维护自己的测试，包括框架用例的本地适配。
- 框架仓 `D:\Vibe\ThirdNet.AI\frontend\e2e-tests` 保留，作为**框架作者自用**的发版冒烟与框架回归工具，与项目无关（现状已如此）。
- 存量/老项目走**一次性引导**：把测试底座拷进项目 + 参数适配，之后同样项目自维护。这是插件技能的入口。

**决策依据（使用者明确的事实前提）**：
1. 项目安装模板后就自行维护，很少升级，出重大问题才升级。
2. 升级时**跑项目内自己的用例**，红哪里就是哪里升级不兼容——这比「用外部最新套件测老项目」的信号更准，因为后者测的是最新框架用例在老代码上的版本漂移噪声。

**这对既有设计文档的影响**：`docs/superpowers/specs/2026-12-12-generated-project-e2e-design.md` §4.1 否决了「内嵌模板」，理由是升级 diff 合并面（F8）与用例版本冻结；§4.2 选定 TS 单通道 npm 工具包模式。该文档状态为「待批准」且注明「异议随时可改」。**在「项目基本不升级」的运作方式下，这两条理由不再成立**，该文档的交付形态一节需按本文档修订；其阶段 0（解绑）、阶段 1（生成项目编排）、阶段 3（CI）、阶段 4（覆盖补齐）与本文档决策兼容，可保留。

**建议的目录约定**（缓解万一将来真的要升级时的合并面）：
```
<项目根>/e2e/
├── framework/     # 随模板下发的框架用例（整体机械可替换）
├── business/      # 项目人员自维护的业务用例
└── README.md      # 写用例的约定、编号规范、怎么跑
```
框架用例与业务用例分目录，将来升级时框架目录可整体替换，合并面收敛到一个目录。

### D2. 执行主体：AI 在会话内自己起环境、跑到绿

**决策**：技能负责拉起隔离环境 → 跑用例 → 出报告 → 修到绿；不把执行甩给人工。

**已由本机实测证实可行**（见第 4 节）。

**带来的硬性设计约束（必须写进技能）**：
- 全量一次 4–7 分钟，逼近单条命令 10 分钟上限 → **必须后台执行 + 轮询**，不能前台阻塞。
- 环境起的服务是常驻后台进程（`process.mjs` 登记 PID + 启动时间双核对）→ **会话被中断时必须能清理**；开跑前先探残留。
- 修复只能走 Write/Edit（`hooks/hooks.json:18` 的 PreToolUse 匹配器只覆盖 Write|Edit，用 Bash 改码会绕过合规门）；修复前先确保对应 `net-*` / `vue-*` 技能已在会话内加载过（合规门按会话内全部代理合并核验）。
- 每轮修复前给确认门（列改动范围与影响面），修完**重跑受影响的用例子集**而非全量，最后再全量一次。

### D3. 现有 Python 通道保留，不退役

`e2e-test-generator`（Python Playwright）在本机已有真实演进先例：`D:\Vibe\AI-Q\ThirdNet.AI.Harness\testing` 有 19 个 `test_*.py`、8 个阶段、`reports/stage_01…08` 与 `TEST_REPORT.md`（2026-09-18：16 用例 13 通过 3 失败），且 `run_all.py` 已被加过非交互参数与自动起环境（`E2E_MODE` / `E2E_START` / `E2E_ONLY` / `_ensure_env`）。

**定位调整**：
- **ThirdNet 模板系项目** → TS 通道（复用模板仓底座与夹具）。
- **非 ThirdNet 项目 / 旧登录代际项目** → Python 通道保留。
- 铁律边界（必须改）：「测试绝不从测试代码直连后端」这条**只约束 Python 通道自己的套件**（其 `references/verification.md:99` 的 grep 自检也限定到该目录）；TS 通道的 `api-client.ts` 直连后端造数是既有事实。
- 2026-12-14 更新（插件 3.6.0）：两个技能已并为统一的 `e2e-testing`——Python 通道保留但不再独立成技能，两条通道共用探测 → 环境 → 补用例 → 执行 → 报告 → 修复闭环，环境 Docker 优先（详见插件 CHANGELOG 3.6.0）。本节其余内容仍成立。

---

## 3. 已核验事实（模板仓 `main@7198c96`，全部带证据）

### 3.1 已有的测试资产

| 资产 | 内容 | 证据 |
|---|---|---|
| 模板内置开发环境 | 随包 `docker-compose.yml`（postgres:16-alpine@15432 / redis:7-alpine@16379，带 healthcheck）+ 填好的 `appsettings.Development.json` + 三步上手 README | `backend/Template/ThirdNet.Admin.Template/content-files/`；提交 `bd3b6f1`(12-09)、`4937289`(端口改 15432/16379) |
| E2E 一键隔离环境 | `frontend/e2e-tests/env/e2e-env.mjs` 8 个子命令（up/down/reset/status/db-reset/db-status/run-isolated/run-ratelimit）；一次性容器、清库清 Redis、库名防呆（只许 `thirdnet_e2e`）、进程登记防误杀、失败自动收尾 | 提交 `cf7181b`(12-02)、`c1f5877`、`9587ec8`；`env/lib/{docker,db,redis,process,preflight,ports,wait}.mjs` |
| E2E 套件 | 81 个 spec、472 条用例（admin / minigram / admin-config / minigram-config 四项目 + 依赖编排）；页面对象 28 个；`helpers` 2689 行 | `frontend/e2e-tests/`；`playwright.config.ts:12-65` |
| 自动引导 | `global-setup.ts` 自动完成：admin 首登强制改密、建框架应用、绑 admin 角色、建 App 记录、建通配权限菜单 | `global-setup.ts:204-429` |
| 脚手架产物测试 | `frontend/e2e-template/`：pack → 生成 → 装依赖 → type-check → 起 dev → Playwright，5 条 TPL- 用例守护「开箱即用」 | `frontend/e2e-template/env/template-env.mjs` |
| CI | `azure-pipelines.yml` 六个 job：后端三组（SQLite 全量 / 框架库+Migrate / 真 PG13）+ 前端类型门禁+单测+构建 + 两个模板包 | 提交 `63a97af`(11-30)；**无 E2E job** |

### 3.2 关键缺口

| 缺口 | 影响 | 证据 |
|---|---|---|
| **底座不进生成项目** | 生成项目零测试 | `frontend/create-thirdnet-admin/scripts/sync-template.js:27-34` 的 `EXCLUDE_DIRS` 含 `e2e`、`__tests__`，`EXCLUDE_FILES` 含 `playwright.config.ts`；`lib/constants.js:42-67` 同理 |
| **底座不随模板包分发** | 模板用户拿不到 | `backend/Template/ThirdNet.Admin.Template/ThirdNet.Admin.Template.csproj:23-79` 打包清单无 e2e/docs/tests |
| **升级通道也不送测试** | 存量项目永远收不到 | `thirdnet-template-upgrade` 的升级收尾只有 check/build/test/type-check，**无任何运行期验证**（`skills/thirdnet-template-upgrade/SKILL.md:182-199`） |
| **编排写死布局** | 不能直接指向任意生成项目 | `env/lib/services.mjs:87` 后端路径 `../../backend/src/Admin/ThirdNetVibe.Admin.APIService`、`:120` dll 名、`:146/:175` web/minigram 目录；`env/e2e.config.mjs:63-71` 端口 5100/3100/5273 常量；`env/lib/db.mjs:21` 库名 `thirdnet_e2e` |
| **compose 形态写死子命令** | 本机（只有独立版）跑不起来 | `env/lib/docker.mjs:45-50` 只 spawn `docker compose`；`backend/.../content-files/README.md:9,44` 同样写死 |
| **干净检出缺配置** | 后端起不来 | `appsettings.Development.json` 被 gitignore（`.gitignore:4`）；`backendEnv()`（`env/e2e.config.mjs:140-156`）未注入 `JwtOptions`/`CryptoOptions`/`HelpPage.Url`；`PhoneCipher.Configure` 显式拒绝占位串 |
| **无业务模块用例方法** | 领导第 4、5 条需求无落点 | 现有 81 个 spec 只覆盖框架系统模块 |
| **无用例编号唯一性/结果元数据** | 做不了跨版本对比 | 编号嵌在标题里且撞号（FLOW-GW-004）；结果 JSON 不带模板版本 |
| **无「同步补测试」强制点** | 必然回退到零测试 | 插件 `hooks/hooks.json:10` 的 Stop 步骤 0 明确豁免「仅测试修改」；`fullstack-review/SKILL.md:81` 把跑测试列为「（可选）运行校验」 |
| **E2E 不进 CI** | 没有流水线兜底 | `azure-pipelines.yml` 全文无 e2e/playwright |
| **微服务无测试路径** | `thirdnet-service` 项目完全没测 | `Service.Template` 的 content-files 只有 README 与 dev 配置；`frontend/e2e-tests` 全目录 grep microservice 零命中 |

### 3.3 插件侧相对模板的滞后点（改造时一并修）

| 滞后点 | 现状 | 证据 |
|---|---|---|
| 「模板配置仅占位符」的说法过时 | 模板 ≥0.0.68 已随包下发可运行开发配置 | 插件 `skills/backend-workflow/SKILL.md:86`、`:169`；`skills/thirdnet-fullstack/SKILL.md:180` |
| 建项流程要求手填 appsettings + 先跑 `dotnet ef` | 模板启动即自动迁移播种 | 插件 `skills/backend-workflow/references/project-creation.md:39-47` |
| 审查规则说「生成项目不分发这些测试」 | 与新流程相反 | 插件 `skills/fullstack-review/references/review-rules.md:193` |
| E2E 索引过期 | 写的是 48 个测试 / 18 目录 / `code/frontend/e2e-tests`；实际 81 spec / 23 目录 | 插件 `skills/frontend-workflow/references/e2e-test-index.md:5,16,22`；`skills/admin-template-setup/SKILL.md:210`；`skills/frontend-workflow/SKILL.md:362-364` |
| Python 骨架与模板事实不符 | 权限按钮实际是 `display:none`（元素仍在 DOM），插件却断言 `to_have_count(0)`；首登强制改密无 UI 引导；默认端口/密码过时 | `frontend/web/src/directives/permission.ts:24,76`（`el.style.display='none'`）；插件 `e2e-test-generator/assets/adapt-skeletons/web_login.py.tpl:23-27`、`assets/lib-skeletons/config.py.tpl:14,23-27` |
| 插件与模板的版本锚点 | 插件对齐点 `a8d93e3`(12-01)，此后模板 81 个提交 | `git rev-list --count a8d93e3..7198c96` = 81 |

---

## 4. 本机实测数据（2026-12-12，模板仓 `main@7198c96`）

> 全程未修改任何入库文件。唯一写入：`backend/src/Admin/ThirdNetVibe.Admin.APIService/appsettings.Development.json`（gitignored，从模板 content-files 拷贝）。

| 步骤 | 结果 | 耗时 |
|---|---|---|
| `npm install` × 3（e2e-tests / web / minigram） | 成功 | — |
| `docker pull postgres:13` / `redis:7-alpine` | 成功（本机原无此二镜像） | — |
| `npx playwright install chromium` | 成功 | — |
| `npm run test:unit`（env 脚本自检） | **16/16 通过** | 13.5 s |
| `npm run env:up` | **一次通过**：容器 → 清库 → 发布并起后端(5100) → web(3100) → 小程序 H5(5273)，全部就绪 | — |
| global-setup 自动引导 | 零手工步骤完成（首登改密、建框架应用、绑角色、建 App、建通配菜单） | — |
| 单 spec 冒烟（`01-auth/login.spec.ts`） | **6/6 通过** | 22.6 s |
| **全量 `npx playwright test --workers=4`** | **472/472 全绿，退出码 0** | **6.6 分钟** |
| `npm run env:down` | 端口 5100/3100/5273/55432/56379 全部释放，容器与卷零残留 | — |

**环境适配只有两件事**（这正是将来技能预检要自动封装的）：
1. **`docker compose` 子命令垫片**：本机 Windows 侧只有独立版 `docker-compose.exe` v5.8.1（`docker compose version` → `unknown command`），五个 cli-plugins 目录均不存在。**不改机器全局配置**的解法：临时 `DOCKER_CONFIG` 目录放 `config.json` = `{"cliPluginsExtraDirs": ["D:/DockerCLI"]}` → `docker compose version` 输出 `Docker Compose version v5.8.1`。
2. **补 gitignored 的本地开发配置**（`appsettings.Development.json`）。

**「AI 在会话内自己起环境跑到绿」已被实证可行。**

---

## 5. 模板仓改造清单（`D:\Vibe\ThirdNet.AI`）

### T1. 解绑套件与参考实现（前置，其余都依赖它）

- 新增目标配置模块 `frontend/e2e-tests/env/target.mjs`，两种预设：
  - `reference`（默认，现状）：后端 `backend/src/Admin/ThirdNetVibe.Admin.APIService`、`frontend/web`、`frontend/minigram`。
  - `generated`：指向任意生成项目——后端 `{target}/Admin/{Name}.Admin.APIService`（dll 名从 csproj 推导）、前端按 create-* 生成布局。
- 目标经环境变量 / 本地 env 文件指定（`E2E_TARGET`、`E2E_PROJECT_ROOT`、目录与 dll 名逐项可覆盖）。
- 改 `env/lib/services.mjs:87,120,146,150,175` 读目标配置；`90-env-specific/multi-instance-token.spec.ts:72` 的第二实例 spawn 同步改。
- `helpers/enums.ts:10-19` 的四处源码级 import（`export ... from '../../web/src/api/types/enums'`）必须内联进套件，否则打包必断；加一个 node --test 守护用例比对内联副本与参考工程枚举 deep-equal。

### T2. 底座随模板/脚手架下发（**本次决策的核心新增**）

- **脚手架**：`frontend/create-thirdnet-admin/scripts/sync-template.js:27-34` 与 `lib/constants.js:42-67` 的排除清单需放行测试资产（`e2e/`、`playwright.config.ts` 模板、`env/` 编排脚本），或改为**可选带入**（默认不带，`--with-e2e` 之类开关）。
- **模板包**：若走 nupkg 路线，`backend/Template/ThirdNet.Admin.Template/ThirdNet.Admin.Template.csproj:23-79` 的 `Content Include` 需加测试资产与打包路径。
- **升级通道**：`thirdnet-template-upgrade` 的升级收尾要能带进新增的测试目录（当前只比版本字符串 + check/build/test/type-check，**无运行期验证**）。建议：框架用例目录在升级时可**整体替换**，业务用例目录不动（对齐 D1 的目录约定）。
- **打包守护**：`ThirdNet.Vibe.Template.Tests/Packaging/` 已有 PACK-009~014 守护先例，新增测试资产后需补守护用例（防止打包清单与实际不符）。

### T3. 生成项目可一键跑（`generated-env.mjs`）

新建 `frontend/e2e-tests/env/generated-env.mjs`（形态照 `frontend/e2e-template/env/template-env.mjs`，复用 `lib/*`）：
```
node env/generated-env.mjs run --project-root <生成项目根> [--with-service]
  1) 预检：Docker（两种 compose 形态自适应）、端口空闲、目标结构合法（认 .template-version.json）
  2) 拉起隔离环境（复用 env:up，目标预设 = generated，空库）
  3) 全量 Playwright（admin + minigram + 两个 config 项目；90-env-specific 不在内）
  4) Service 冒烟（默认关，--with-service 开）：发布 → 起 5101 → /health/ready 200 → 停
  5) 不论成败 env:down
```

### T4. 环境脚本的健壮性修补

- **compose 形态自适应**（T1 之外的必修项）：先试 `docker compose`，失败回退 `docker-compose`，缓存决策；两者都不可用时给中文提示。
- **测试密钥注入按检测驱动**：启动前读目标的有效配置（`appsettings.Development.json` 叠 `appsettings.json`），`JwtOptions`/`CryptoOptions`/`HelpPage.Url` **缺失或仍为占位串**时才注入固定测试值并打一行 WARN；合法则不覆盖。干净检出不再依赖任何人的本地文件。
- **PG 版本对齐**：E2E 隔离 compose 从 `postgres:13` 升 `postgres:16-alpine`，与模板开发 compose 同大版本（测试环境 = 用户实际运行环境）；CI 服务容器同步升。清库脚本对两版均适用。
- **端口与库名参数化**：服务端口 5100/3100/5273 与库名 `thirdnet_e2e` 当前写死（`env/e2e.config.mjs:63-71`、`env/lib/db.mjs:21`），至少让 PG/Redis 端口可经环境变量覆盖（现已支持 `E2E_PG_PORT`/`E2E_REDIS_PORT`），服务端口改为可配。
- **Redis 清理范围**：当前是整逻辑库 `FLUSHDB`，不按 `KeyPrefix=admin.e2e` 限定（`env/lib/redis.mjs:38-46`）；外部模式下须限定，否则会清空共享逻辑库。
- **依赖漂移钉版**：生成前端不带 lockfile、按 caret 装最新，页面对象又依赖 Element Plus 内部 DOM 细节 → 漂移红会污染「红=升级工作」的口径。安装生成项目依赖时按参考工程 `frontend/web/package-lock.json` 钉版（先核对模板 `package.json.tmpl` 与 web 依赖集，分歧项单独处理）。

### T5. 用例编号唯一化 + 结果元数据

- 框架套件存量用例补齐编号、消除撞号（FLOW-GW-004 等）；新增编号规则写进 README（模块前缀表）。
- 结果 JSON 附 `meta.json`：admin/service/web/minigram 四个模板版本（读各项目根 `.template-version.json`）、工具/底座版本、宿主 OS、运行时间、排除项（90-env-specific 不在内）。
- 对比脚本 `env/compare-runs.mjs` 入库，按用例编号比对两轮状态（支撑 D1 的「升级后跑项目内用例看哪里不兼容」）。

### T6. 覆盖补齐（领导第 4、5 条）

- 以 MenuSync 125 条菜单定义、32 个 Controller、App 端 11 接口、小程序 9 页为底账生成**覆盖矩阵**，登记进 `docs/test-cases-integration.md`；每项标注 已覆盖/部分/空白 + spec 路径。
- 已知空白优先：API Key 页（`system/api-key`）零用例；小程序「全部应用」「公告列表/详情」「文档」页与主题切换无 spec 引用。
- 覆盖率度量口径：**报「已覆盖 / 可枚举 / 缺口」三列 + 缺口清单**，首版不设硬阈值（避免为凑数字写无意义用例）；P0 业务流与权限矩阵的缺口列为 Major 风险。

### T7. CI

- `azure-pipelines.yml` 新增 job `e2e-generated`：checkout → .NET 10 + Node 22 → `npm ci` → `npx playwright install --with-deps chromium` → 临时目录生成项目（本地 pack 的模板 + nuget.config 双源）→ `generated-env.mjs run` → 发布 HTML 报告 + results.json + meta.json + 环境日志（成败都发）。
- **第 0 步是连通性 spike**：微软托管 ubuntu-latest 能否直连外网 NuGet 源 `61.164.57.61:8088`（HTTP）与 npm 源 `61.164.57.61:14873`，先发试验 branch 手工触发验证；不通则回退自托管代理。
- 观察期 → 阻塞的切换条件沿用 12-02 设计的既定策略（连续 5 次结果一致）。

### T8. 测试底座直接识别嵌套布局（2026-12-14 登记）

- **现状**：底座（`e2e/env/target.mjs` 的 `resolveTarget()` 与插件编排器的 `detect`）在项目模式下只在解决方案根下两层内自动识别前端工程。插件强制全栈用嵌套布局——后端在 `backend/{ProjectName}.Admin/`，前端在 `frontend/web/` 与 `frontend/minigram/`，落在解决方案根**外面**两层，自动识别够不着，`detect` 报「没找到管理后台前端目录」。
- **插件侧权宜（thirdnet-fullstack 3.5.1 已做）**：建项时在 `e2e/target.json` 写 `{ "webDir": "../../frontend/web", "minigramDir": "../../frontend/minigram" }`（后者仅在该目录存在时写，否则起环境时报目录不存在）。已在临时骨架上验到 `detect` 通过、`resolveTarget` 能解析到根外目录；没有真正起环境跑用例。
- **模板侧建议**：让底座直接认得这种布局，插件就不必写 `target.json`。两种做法择一——① `resolveTarget()` 的自动识别增加一条回退：解决方案根往上两层有 `frontend/web`（依赖 `element-plus`）、`frontend/minigram`（依赖 `@dcloudio/uni-app`）时自动采用；② 模板随包直接下发一份 `e2e/target.json`。做法 ① 要同步改插件的 `skills/test-automation/scripts/e2e-orchestrator.mjs`（`findFrontendDirs`）。模板侧做完任一种后，把插件里的 `target.json` 指引降级为「布局特殊时才写」。

---

## 6. 插件仓改造清单（`D:\Vibe\thirdnet-dev`，插件 thirdnet-fullstack）

### P1. 新增编排技能（新建技能目录）

建议名 `thirdnet-fullstack:test-automation`（暂定），职责**只做编排，不重写底座**：
- 阶段 0 探测（只读、零副作用）：项目形态（`.template-version.json`、模板版本、布局）、现有测试资产（`e2e/`、`testing/`、`__tests__/`）、登录通道代际、端口、compose 形态、镜像可用性。
- 阶段 1 环境：调模板仓的编排脚本（`generated-env.mjs run`）；**本机只有独立版 docker-compose 的垫片**（DOCKER_CONFIG 临时 config.json）作为预检的一环；缺失本地开发配置时按检测注入测试密钥。
- 阶段 2 用例设计：从项目 `spec.md` / `specs/{页面}.md` / Controller 的权限标注与 Service 分支推导业务分支清单 → 生成用例（TS 通道，thirdnet 项目）/ 保留 Python 通道（非 thirdnet 项目）。
- 阶段 3 执行：后台执行 + 轮询 + 结束必清理（开跑前探残留）。
- 阶段 4 报告与风险：范围与环境、覆盖矩阵与缺口、执行结果（含跳过项及原因）、被动发现、四级风险、阻断结论。
- 阶段 5 修复闭环：Critical/Major 进修复循环（每轮确认门）→ 修复回 `backend-workflow`/`frontend-workflow`（Write/Edit 过合规门）→ 重跑受影响子集 → 重跑 `fullstack-review`。
- 深度内容下沉 `references/`，可执行件放 `scripts/`（仓库既有惯例：`thirdnet-digital-twin/scripts`、`token-usage-analysis/scripts`、`md-to-word/scripts`）。

### P2. 现有 e2e-test-generator 的调整（0.5.2 → 0.6.0）

- 铁律段（`SKILL.md:23-27`、`:42`）加边界句：本铁律只约束本技能生成的 Python UI 套件；`references/verification.md:99` 的 grep 自检范围限定到该目录。
- 定位改为「非 ThirdNet 项目的纯 UI 黑盒通道」，description 补排除项。
- 按模板 7198c96 修正骨架：`config.py.tpl:14,23-27,53`（默认端口/凭据/健康检查判据）、`harness.py:167`（就绪判据把 4xx 当就绪）、`web_login.py.tpl:23-27`（首登强制改密引导）、`negative-testing.md:5-21`（`v-permission` 是 display:none，`to_have_count(0)` 断言会误报）。
- 修 `assets/lib-skeletons/__pycache__/`（未跟踪但随目录存在，应清掉并加 .gitignore）。
- `evals/evals.json:7,19` 的期望输出还写「生成阶段不连接待测系统」，与 `SKILL.md:14-18`「默认就连真实 UI 自检」相反，改技能后无法用它验收 → 一并修正。

### P3. 流程接入（**不改这些等于没接**）

| 位置 | 现状 | 动作 |
|---|---|---|
| `skills/thirdnet-fullstack/SKILL.md:32` | 「E2E 测试生成」条目只描述 Python 纯 UI 生成器 | 改写为测试体系入口（两通道 + 环境编排 + 报告 + 修复闭环） |
| 同上 `:48-59` 任务路由表 | 无测试行（只有 fullstack-review `:56`、doc-generator `:57`） | 加一行：「功能开发完成 → 测试阶段」路由到新技能 |
| 同上 `:192-235` 全栈功能开发流程 | 止于「前端切换 VITE_MOCK_ENABLED=false 即可对接真实 API」 | 在后端阶段之后、审查之前加「测试阶段」步骤 |
| `skills/backend-workflow/SKILL.md:148` | 技能路由表只列 fullstack-review | 加测试行 |
| 同上 `:265` 开发完成校验「编译与运行」 | 只有 build / 启动 / Swagger | 加「用例已同步且跑通」项 |
| `skills/frontend-workflow/SKILL.md:99` | 同 backend | 同上 |
| 同上 `:307` 开发完成校验、`:362-364` E2E 测试参考 | 引用过期的 `code/frontend/e2e-tests` 索引 | 改为指向新底座；索引文件按 81 spec / 23 目录重写 |
| **`agents/backend-developer.md` / `agents/frontend-developer.md`** | grep「测试」命中 **0** | **必须改**：协调技能 `:72` 的推荐派发路径会整体绕过只在 SKILL.md 里写的测试要求；两个子代理的「首次写入代码前必须调用技能」清单要加测试技能，并把「返回摘要」里加上「可测的端点/权限串/字段」 |
| `skills/fullstack-review/SKILL.md:56` | 「模块完整产物」= 前端 5 类契约 + 页面 + 后端 8 件套，**无测试产物** | 加测试产物定义（按项目形态：TS `e2e/` 或 Python `testing/`） |
| 同上 `:81` | 「（可选）运行校验」 | 升为必查项或明确指向新技能 |
| `skills/fullstack-review/references/review-rules.md:193` | 「生成项目不分发这些测试，按行为描述核对」 | 与新流程相反，改写 |
| `skills/thirdnet-template-upgrade/SKILL.md:182-199` | 升级收尾无运行期验证 | 加：「升级后跑项目内用例（框架目录整体替换后）→ 失败用例 × `thirdnet-migrate diff` 的 userModified 清单交叉引用 → 升级报告附回归结论与版本对照」 |

### P4. 强制点（Stop 收尾门）

- 现状：`hooks/hooks.json` 的 Stop 是 **prompt 型**（`:9-11`，timeout 30），三门 = 文档门 + 注释门 + 审查门；步骤 0 明确豁免「仅文档/注释/配置/**测试修改**」。
- **可做（与文档门同级的产物门）**：在 Stop prompt 加「测试门」——存在功能性变更时，核验 `e2e/`（或 `testing/`）下有本次变更对应的用例文件、报告存在且已更新、报告无 Critical/Major；用户明确说「跳过测试」时放行。可信度与现有文档门同级（都是「模型自述 + 文件存在性」）。
- **不可做（v1）**：机器验证的「跑测门」——command 型钩子在本仓库的超时只有 10/10/15 秒（`hooks.json:23,43,55`），跑不了 docker/dotnet/playwright；且本仓库无 command 型 Stop 先例、ZCode 侧行为未验证。留作 v2。
- 注意：检查脚本须基于**版本库工作副本**的变更集（`svn status`/`git status`），不能基于会话 transcript（ZCode 可能给空 transcript 导致 fail-open）。

### P5. 文档与发版同步（发版断言会查）

- **五处版本号**必须一致：`plugins/thirdnet-fullstack/.claude-plugin/plugin.json:3`、`.claude-plugin/marketplace.json:18`（`thirdnet-fullstack` 条目）、`skills/thirdnet-fullstack/SKILL.md` frontmatter `metadata.version`、插件 `README.md:7`、仓库根 `CLAUDE.md:12`（含「（vX.Y.Z）」）。
- **「24 个自有技能」计数 8 处**（新增技能则变 25）：`CLAUDE.md:12`、`:17`、`:66`、插件 `README.md:16`、根 `README.md:70`、`plugin.json:4`、`marketplace.json:15`、`全栈开发手册.md:35`、`:398`。（这些**无脚本校验**，漏改不会报错。）
- 顶层 `metadata.version` 0.94.0 → 0.95.0（新增技能按既有先例可不 bump 顶层，但本轮改动面大，建议 bump）。
- `plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md` 记录条目。
- `scripts/check-layout.mjs` 的断言只覆盖：钩子位置、五处版本号、外部技能名单一致性、外部条目 source 结构。**它不检查技能内容与模板的一致性**——若插件内保存了模板底座的副本，需要另加同步断言，否则会静默过期。
- `全栈开发手册.md:450-455`（4.4 质量保障与测试）需改写。
- `scripts/check-layout.test.mjs`、`hooks/skill-gate.test.mjs` 保持通过。

### P6. 触发词边界（description 写法）

插件里「测试」相关技能已有四个，新技能 description 必须切分清楚，避免抢触发：
- `e2e-test-generator`（Python 纯 UI 套件生成）→ 非 ThirdNet 项目
- `fullstack-review`（代码审查）→ 审查
- `thirdnet-doc-generator`（**含「测试用例/测试文档」触发词**）→ 文档交付
- `webapp-testing`（外部插件，一次性浏览器验证）→ 不入库

---

## 7. 两仓接口契约（技能与底座靠契约对齐，不做代码级共享）

放在模板仓 `frontend/e2e-tests/README.md`（或随底座下发的 `e2e/README.md`），插件技能引用它：

1. **`e2e/` 目录约定**：thirdnet 项目的测试落点（框架用例 `e2e/framework/`、业务用例 `e2e/business/`）。
2. **可用夹具与辅助函数 API**：登录会话、造数工厂、`waitForElMessage` 等 Element Plus 约定、页面对象基类。
3. **用例编号规范**：模块前缀表、编号唯一性规则。
4. **`meta.json` 格式**：四个模板版本、底座版本、宿主 OS、运行时间、排除项。
5. **运行入口**：`node env/generated-env.mjs run --project-root <根>`（或随底座下发的等价命令）。

---

## 8. 待定项与默认建议（未拍板，按默认走也可开工）

| # | 待定 | 默认建议 | 影响 |
|---|---|---|---|
| 1 | 单测/组件测试是否纳入 | **v1 不纳入**（模板的 vitest 与 xUnit 都不随包，生成项目 `npm test` 空转）；v2 再议 | 范围大小 |
| 2 | 微服务（`thirdnet-service`）怎么测 | **v1 只做接口层冒烟**（`--with-service`），不做 UI；Service 模板暂不下发测试底座 | 范围大小 |
| 3 | 「同步补测试」的强制强度 | **产物门**（与文档门同级）+ 允许用户明示延后并登记 changelog；**不做**机器跑测门 | 是否会卡死收尾 |
| 4 | 老项目首期范围 | 新生成项目 + 近版本仅 web 的项目（EdgeBox 类，0.0.67）；社区类（0.0.56，无 VCS、前端 Mock=true、后端 README 自述从未跑通）走一次性引导或先升级模板 | 工期 |
| 5 | 修复授权边界 | Critical/Major 进修复循环但**每轮前给确认门**（列改动范围与影响面）；Minor 需确认；Info 不动；跨模块/改契约的改动必须用户确认 | 与 `fullstack-review` 的「默认只报告」定位如何区分 |
| 6 | 底座在插件侧是否留副本 | **不留**。底座随模板下发，插件只写编排与流程；插件内保存副本会带来漂移 | 长期维护成本 |
| 7 | 报告受众 | 技术报告为主；若需业务版走 `thirdnet-doc-generator` + `md-to-word` | 交付物形态 |

---

## 9. 风险清单

| 风险 | 应对 |
|---|---|
| 两个仓同时改，接口漂移 | 先定第 7 节的契约文档；插件侧按契约写，不等模板实现 |
| 插件侧文档滞后（现已滞后 81 个模板提交） | 本轮一并修（P3/P5）；后续加「插件内容与模板一致性」的同步断言 |
| 底座随模板下发 → 项目仓库体积变大（约 1.7 MB 文本 + 1.5 万行用例） | 用例是文本资产、体积可接受；如担心，可在脚手架做成**可选带入** |
| 生成前端依赖漂移 → 页面对象假红 | T4 的钉版安装 |
| 项目人员改坏框架用例 → 红用例归因混乱 | 用例分目录 + 报告标注本地改动（借 `thirdnet-migrate diff` 的 userModified 清单交叉引用） |
| 升级时测试目录的合并面 | 框架用例目录整体替换，业务目录不动；升级通道要带得进新增目录 |
| 会话内执行残留服务/容器 | 后台执行 + try/finally 清理 + 开跑前探残留 |
| 「假绿」（前端悄悄走 Mock） | 环境预检断言「本轮有真实 `/api/manager` 响应」，零真实响应即判环境失败 |
| AI 密集步骤再撞限流（本次实测撞过 429） | 并发 ≤2，机械改动直接编辑 |
| Windows 行尾（CRLF）混入 | 改写行尾的工具用后逐文件确认 |
| 端口与常量写死导致多项目并存冲突 | T4 的端口/库名参数化 |

---

## 10. 建议的推进顺序

**第 0 步（两仓并行，各自可独立开工）**
- 模板仓：T1（解绑）+ T4（环境健壮性）——这两项是所有后续的前置。
- 插件仓：P2（e2e-test-generator 定位与骨架修正）+ P3（流程接入，先只改 SKILL.md 与子代理定义，不动钩子）。

**第 1 步**
- 模板仓：T2（底座下发）+ T3（生成项目一键跑）+ T5（编号与元数据）。
- 插件仓：P1（新技能骨架 + 阶段 0/1/3）+ P4（产物门）。

**第 2 步**
- 模板仓：T6（覆盖补齐）+ T7（CI，含连通性 spike）。
- 插件仓：P1 阶段 2/4/5（用例设计、报告与修复闭环）+ P5（发版同步）。

**第 3 步**：老项目一次性引导（在任意一个老项目上验证引导流程可用）。

---

## 11. 本文档引用的证据位置索引

- 模板仓：`D:\Vibe\ThirdNet.AI`（`main@7198c96`）
  - `frontend/e2e-tests/env/e2e-env.mjs`、`env/e2e.config.mjs`、`env/lib/{docker,db,redis,process,preflight,ports,wait,services}.mjs`
  - `frontend/e2e-tests/global-setup.ts`、`playwright.config.ts`、`helpers/{api-client,app-api-client,enums}.ts`、`pages/`
  - `frontend/e2e-template/env/template-env.mjs`、`specs/{template-admin,template-app}.spec.ts`
  - `frontend/create-thirdnet-admin/scripts/sync-template.js`、`lib/constants.js`
  - `backend/Template/ThirdNet.Admin.Template/{ThirdNet.Admin.Template.csproj,content-files/*}`
  - `azure-pipelines.yml`、`docs/test-cases-{backend,frontend,integration}.md`
  - `docs/superpowers/specs/2026-12-12-generated-project-e2e-design.md`（另一会话的设计，§4.1/§4.2 需按本文档修订）
- 插件仓：`D:\Vibe\thirdnet-dev`（`main@275384a`，thirdnet-fullstack 3.3.0）
  - `plugins/thirdnet-fullstack/skills/{thirdnet-fullstack,backend-workflow,frontend-workflow,fullstack-review,thirdnet-template-upgrade,e2e-test-generator}/SKILL.md`
  - `plugins/thirdnet-fullstack/skills/fullstack-review/references/review-rules.md`
  - `plugins/thirdnet-fullstack/skills/frontend-workflow/references/e2e-test-index.md`
  - `plugins/thirdnet-fullstack/skills/e2e-test-generator/{SKILL.md,references/*,assets/*,evals/evals.json}`
  - `plugins/thirdnet-fullstack/agents/{backend-developer,frontend-developer}.md`
  - `plugins/thirdnet-fullstack/hooks/{hooks.json,skill-gate.mjs,skill-gate.test.mjs}`
  - `scripts/{check-layout.mjs,check-layout-rules.mjs,check-layout.test.mjs}`
  - `CLAUDE.md`、`README.md`、`全栈开发手册.md`
- 真实项目样本（本机）：`D:\Vibe\社区`（0.0.56/0.0.32）、`D:\Vibe\山东济南智慧楼宇原型`（0.0.46/0.0.25）、`D:\Vibe\thirdnet-tokenhub`（0.0.56/0.0.32）、`D:\Vibe\设备\ThirdNet.EdgeBox`（0.0.67/0.0.42，自带 7 个测试工程 + compose）、`D:\Vibe\AI-Q\ThirdNet.AI.Harness`（Python E2E 19 文件，先例）
