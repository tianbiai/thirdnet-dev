# 多项目并行 E2E 测试设计（共享数据层 + 每项目独立身份）

- 日期：2026-12-19
- 状态：待批准
- 涉及仓库：
  - 插件仓 `thirdnet-dev`：`plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs`、技能文档、插件版本与 CHANGELOG
  - 模板仓 `ThirdNet.AI`：`e2e-tests/`（测试底座源码，随 Admin 模板打包下发到生成项目的 `e2e/`）
- 基线：两个仓库当前工作副本（插件 `thirdnet-fullstack` 3.7.8，模板仓 `e2e-tests/` 现行底座）

## 1. 意图（为什么做）

同一台机器上两个不同项目的 E2E 目前会互相冲突：端口相同、Compose 项目名相同、测试库同名，编排器还会把对方正在跑的环境当成自己的「上一轮残留」拒绝启动。目标是：

- 用户对不同项目分别执行编排器 `start`，两轮可以**同时运行**，不需要手工改端口、改配置、加 `--force`。
- 每个项目的测试数据完全隔离：清库、清 Redis、停止服务都只影响自己。
- 共享一套 PostgreSQL 与 Redis 实例（省容器、省端口），由编排器按需创建、存在即复用，项目结束不销毁它。

## 2. 已核实的现状

- 底座默认端口固定（`env/e2e.config.mjs`）：后端 `5100`、Service `5101`、微信接口桩 `5108`、管理后台 `3100`、小程序 H5 `5273`、PostgreSQL `55432`、Redis `56379`、微信自动化 `9420`；Compose 项目名默认 `thirdnet-e2e`。
- 每次 `env:up` 会清空固定测试库 `thirdnet_e2e`（删全部非系统 schema + public 表）并清 Redis；docker 模式对逻辑库执行 `FLUSHDB`，外部模式只删 `E2E_REDIS_KEY_PREFIX` 前缀的键。`env:down` 在 docker 模式执行 `compose down -v --remove-orphans`。
- 底座支持用 `e2e/.e2e-runtime/e2e.local.env` 覆盖端口、Compose 项目名、外部库与 Redis 配置；设置了 `E2E_PG_HOST` 或 `E2E_REDIS_HOST` 即为「外部模式」：底座不起停容器，每次 up 只清自己的库、只删自己前缀的键（该语义正好符合共享实例）。
- 底座把测试库名硬编码为 `thirdnet_e2e`，`env/lib/db.mjs` 与 `env/lib/preflight.mjs` 都会拒绝其他库名。
- 编排器的 `resolvePorts` / `findLeftovers` 只读本项目 `e2e.local.env`，把被占的端口与默认 Compose 项目 `thirdnet-e2e` 下仍在运行的容器判为残留；`start` 有残留即拒绝。
- 技能铁律 3 禁止同一台机器同时跑两轮 E2E（worker 叠加导致冷启动假失败）。

## 3. 目标、非目标、反目标

**目标**

- 插件编排器维护一套机器级共享 PostgreSQL 16 + Redis 7（Docker），首次需要时创建，已在运行则复用；单个项目的 `cleanup` 不停止、不删除它。
- 每个项目有独立的测试库名（如 `thirdnet_e2e_<项目>_<槽位>`）、独立的 Redis 键前缀、独立的应用服务端口与 Compose 归属性，数据互不影响。
- 编排器的探测、残留检查、清理、报告全部按该项目的独立身份工作；另一个项目在跑时不会被误报成残留。
- 多个 TS 轮次同时运行时，默认 worker 预算自动分摊，降低成片超时假失败；技能规则允许不同项目并行。
- 老底座项目（未升级模板）退回今天的单实例行为并提示可升级，不能因为编排器升级而跑挂。

**非目标**

- 不改变 Python 通道（`testing/`）的运行方式和环境语义。
- 不允同一个套件目录并发两轮（运行产物仍写在套件目录固定位置，这条不变）。
- 不做排队/调度器、不做 CI 接入、不做跨机器编排。
- 不改被测项目源码、配置、依赖（只写 `e2e/.e2e-runtime/` 下的忽略文件）。

**反目标（失败条件）**

- 为了并行放宽清库/清 Redis 的边界，导致误清他人数据库或非本项目前缀的键。
- 影响单项目现有使用方式（单项目仍按熟悉的默认端口开箱即用）。
- 共享基础设施指向开发库/开发 compose（必须 127.0.0.1、测试专用固定口令）。

## 4. 约束

- 两仓协同：端口/库名/清库逻辑在模板仓底座（`ThirdNet.AI/e2e-tests/`），编排与分配在插件仓；底座变更随 Admin 模板下发，**已有项目需要升级模板才能获得并行隔离能力**。
- 编排器与底座两个进程都要能读到同一份项目身份配置；底座现有的 `e2e.local.env` 默认值读取顺序不能被破坏。
- 编排器零依赖（Node 22+），跨 Windows / macOS / Linux；Docker Compose 插件与独立版 `docker-compose` 都要能用。
- 遵循插件仓版本同步、CHANGELOG、`scripts/check-layout.mjs` 与模板仓自己的版本/打包/文档规则。

## 5. 方案与决策

### 5.1 考虑过的方案

| 方案 | 做法 | 取舍 | 结论 |
|---|---|---|---|
| A 每项目各自一套 PG/Redis 容器 | 槽位错开全部端口 + 每项目 Compose 项目名；库名可改不同 | 不改共享实例语义，但每项目多两个容器、多 3 个端口；库名不同仍需改底座防呆 | 备选（本次不采用） |
| B 编排器管理的共享 PG/Redis + 每项目独立身份 | 一套共享数据层，项目间只错开应用端口、测试库名、Redis 前缀 | 容器/端口最少；直接复用底座的「外部模式」语义；编排器要增基础设施生命周期与槽位分配 | **采用** |
| C 只手改配置与报错 | 人工在各项目 `e2e.local.env` 填端口/库名，编排器放宽判断 | 改动小但易漏配，漏一项会清掉别人数据 | 放弃 |

### 5.2 共享基础设施（PostgreSQL + Redis）

- 资产：编排器技能目录下放一份 compose 文件（如 `assets/shared-infra/docker-compose.yml`），定义：
  - `postgres`：`postgres:16-alpine`，`127.0.0.1:55450:5432`，固定测试口令（与现有底座 docker 模式相同的 `e2e_pg_secret`），初始维护库 `postgres`，healthcheck；
  - `redis`：`redis:7-alpine`，`127.0.0.1:56395:6379`，固定测试口令 `e2e_redis_secret`，healthcheck；
  - Compose 项目名 `thirdnet-e2e-shared`，PG 数据用具名卷持久化（项目退出不丢其它项目正在用的库）。
  - **端口与旧底座刻意错开**：旧底座 docker 模式仍用 `55432` / `56379`（以及其单测的 55442–55444 / 56389–56391）。共享基础设施占用 55450 / 56395，因此它在后台常驻时，未升级模板的老项目仍可按旧行为起自己的容器（见 5.6）。
- 生命周期（**只有编排器拥有生命周期**）：
  - 新增子命令 `infra`：`infra status`（默认只读查看）、`infra up`（创建或复用）、`infra down [--purge]`（停止并删除容器，默认保留数据卷，`--purge` 才删卷）。
  - TS 通道的 `start` 与 `deploy` 在起跑前自动 `ensureSharedInfra()`：容器已在运行→复用；已存在但停止→启动/拉起；不存在→`docker compose up -d` 并等两个 healthcheck 就绪；失败给中文原因（Docker 不可用、端口被占、拉镜像失败等）。
  - 底座**不**起停共享基础设施，只读 `e2e.isolated.env` 连过去；在项目里直接 `npm run env:up` 时若共享基础设施没在跑，预检按外部模式报连接失败并提示先用编排器 `infra up`/`start`（错误信息里给出这条指引）；若项目还没有 `e2e.isolated.env`（从没被编排器跑过），直接 `npm run env:up` 仍走旧的 docker 模式默认端口，不与共享基础设施端口冲突。
  - `detect` 只读：报告共享基础设施状态（running / stopped / absent）与问题，不主动创建。
  - 单个项目的 `cleanup` **不碰共享基础设施**；输出里写明共享基础设施仍在运行（不是残留）。只有显式 `infra down` 才停。
- Docker 不可用：与今天一致阻断，提示装 Docker 或用 `env external` 手工外部组件；共享基础设施方案要求本机 Docker。

### 5.3 项目独立身份

**槽位与端口**

- 槽位 `1..19`（**槽位 0 保留不分配**：它对应旧默认端口 5100 / 3100 / 5273 / 55432 / 56379，留给未升级模板的老项目 docker 模式，让老项目能与共享基础设施、已升级项目的槽位错开并行共存）；应用端口按 `默认值 + 槽位 * 10` 计算，覆盖底座所有本机监听端口：
  - 后端 `5100`、Service `5101`、微信接口桩 `5108`、管理后台 `3100`、小程序 H5 `5273`、微信自动化 `9420`。
  - 校验：同一槽位/跨槽位不会撞（各端口族模 10 互不相同，Service/Stub 与后端差 1/8，H5 与后端差 173）。
  - 槽位 1 = 5110 / 3110 / 5283 / 5111 / 5118 / 9430（第一个被编排器接管的项目），槽位 2 = 5120 / 3120 / 5293 / 5121 / 5128 / 9440，依此类推。
- **端口以用户覆盖后的有效值为准**：有效端口 = `e2e.isolated.env`（槽位公式默认值） < `e2e.local.env` 覆盖 < 进程环境变量覆盖。槽位文件记录槽位与公式端口；编排器的残留检查、报告与预检提示一律使用合并后的**有效端口**。槽位分配/重分配只对公式派生的端口生效；用户显式覆盖的端口视为固定值，被占时直接报错提示改覆盖值或释放端口，不尝试换槽位。
- 机器级状态目录默认 `~/.thirdnet-e2e/`（可用环境变量 `E2E_ORCHESTRATOR_STATE_DIR` 覆盖，供测试与多用户隔离）：
  - `slots/slot-<n>.json`：原子占用（独占创建 `wx`），内容 `{ slot, projectKey, suiteDir, dbName, redisPrefix, formulaPorts, createdAt }`；`projectKey` 取套件目录的规范绝对路径（realpath）。
  - 首次分配：依次扫描 1..19，跳过已被其他项目占用的槽位，检查候选槽位的有效端口（含本项目 localEnv 覆盖后）空闲，独占写入占用文件；全满/全被占报中文错误并提示清理状态目录或释放端口。
  - 已分配槽位固定复用；之后若发现本项目槽位的公式端口被无关进程占用且本项目没有活轮次，自动换到下一个空闲槽位并重写配置；本项目仍有活轮次则按正常残留流程处理。
  - 状态目录缺槽位文件但项目配置存在时，可重新认领同一槽位（若已被别的项目占用则重新分配）。

**生成的项目配置**

- 写入 `e2e/.e2e-runtime/e2e.isolated.env`（已被 `.gitignore` 忽略；文件头注明由编排器生成、勿手改；每次 `start`/`deploy` 幂等重写）：
  - 应用端口：`E2E_BACKEND_PORT`、`E2E_SERVICE_PORT`、`E2E_WECHAT_STUB_PORT`、`E2E_WEB_PORT`、`E2E_MINIGRAM_PORT`、`E2E_MP_AUTOPORT`
  - PostgreSQL：`E2E_PG_HOST=127.0.0.1`、`E2E_PG_PORT=55450`、`E2E_PG_USER=postgres`、`E2E_PG_PASSWORD=e2e_pg_secret`、`E2E_PG_DB=thirdnet_e2e_<slug>_<NN>`
  - Redis：`E2E_REDIS_HOST=127.0.0.1`、`E2E_REDIS_PORT=56395`、`E2E_REDIS_PASSWORD=e2e_redis_secret`、`E2E_REDIS_DB=0`、`E2E_REDIS_KEY_PREFIX=admin.e2e.<slug>.<NN>`
- `<NN>` 是两位零填充的槽位号（`01`..`19`）；`<slug>` = 套件上一级目录名取小写字母/数字/下划线并截断 + 规范路径短哈希（如 6 位十六进制），保证同名目录的不同项目也不撞、数据库名合法且 ≤63 字符。
- **Redis 前缀边界**：底座外部模式按 `SCAN MATCH <prefix>*` 删键，因此前缀必须固定宽度且互不为前缀——两位零填充槽位号 + 路径哈希 slug（`admin.e2e.<slug>.01` 不会匹配 `admin.e2e.<slug>.10`）；底座单测必须覆盖 `.01` 与 `.10` 不互删。数据库名同样带槽位号，槽位在机器级唯一，故库名唯一。
- **配置优先级**：底座与编排器都按 `e2e.isolated.env` < `e2e.local.env` < 进程环境变量 合并。
  - 用户显式配置优先：若 `e2e.local.env` 里已有 `E2E_PG_HOST` 或 `E2E_REDIS_HOST`（手工外部模式），编排器不在 isolated 文件里写数据层键（只写应用端口），也不为它拉起共享基础设施（避免无谓启动）；库名/Redis 前缀由用户自己按新规则配置；原有「两组 HOST 必须都给」的校验仍生效。
- **底座能力标记**：底座新增一个随包下发的能力清单（如 `env/base-capabilities.json`：`{ "isolatedEnv": true, "scopedTestDatabase": true }`）。编排器探测到标记才启用共享基础设施与槽位隔离；老底座没有标记时完全退回今天的行为（docker 模式、默认端口、单轮），并在输出里提示用 `thirdnet-template-upgrade` 升级模板后可获得多项目并行；此时共享基础设施因端口错开也不影响老项目运行。

**编排器行为调整**

- 有效配置解析：`inspectProject` 同时读取 `e2e.isolated.env`（最低优先级）、`e2e.local.env`、`process.env`；`resolvePorts`、残留检查、`cleanup`、`detect` 都按合并后的有效配置算（外部模式下不再检查 PG/Redis 端口与项目容器）。
- 残留检查只针对自己的有效端口、本套件 `processes.json`、本套件轮次目录；另一个项目在跑时无端口/容器/进程落在本项目名下，因此不会误报。
- `detect`：展示本项目槽位身份（有效端口、库名、Redis 前缀）与共享基础设施状态；旧底座给出升级提示。
- `start` / `deploy`：若项目不是手工外部模式则先确保共享基础设施 → 确保项目身份并写 `e2e.isolated.env` → 以现有入口启动底座（底座自己读 isolated 文件；手动在项目里 `npm run env:up` 也自动生效，但共享基础设施要先由编排器启动，见 5.2）。
- `cleanup`：调用底座 `env:down`（外部模式只停本项目进程，不删库、不碰容器），再按本项目有效端口检查残留；共享基础设施不算残留。
- **并发 worker 预算**：共享状态目录 `runs/` 下每轮写一个租约文件，记录 `pid`、`projectKey`、`runId`、`workers`、`startedAt`；启动时清理死租约（pid 已退出或 run 已完成）。TS 轮次若用户未显式传 `--workers`：
  - 记当前存活的其他轮次数为 `k`，默认 `workers = max(1, floor(4 / (k + 1)))`（单独跑 4 个；已有 1 轮在跑则 2 个；已有 2 轮则 1 个）；提示里说明因并发自动下调。
  - 用户显式传 `--workers` 时尊重用户值。
  - 已起跑的轮次不动态改 worker；`run.json` 如实记录实际 worker 数。

### 5.4 底座改动（模板仓 `ThirdNet.AI/e2e-tests/`）

1. **读取 `e2e.isolated.env`**：`buildConfig` 无参调用时按 `isolated < localEnv < process.env` 合并；显式传 env 对象时只看传入对象（保持现有契约）。
2. **测试库名规则**：`env/lib/db.mjs` 与 `env/lib/preflight.mjs` 的统一校验从「必须等于 `thirdnet_e2e`」改为允许受控前缀名：
   - 形如 `^thirdnet_e2e(_[a-z0-9][a-z0-9_]{0,40})?$` 且长度 ≤63；
   - 保留 `thirdnet_e2e` 本身合法（向后兼容）；连接数据库之前校验，沿用带引号标识符，错误信息、README、测试同步更新。
3. **外部模式预检缺库**：`preflight.mjs` 保持只读——先查连接账号是否具备建库权限（`rolcreatedb` / 超级用户）；有权限时打印「测试库不存在，开跑时自动创建」并放行（`resetSchemas` 已有建库逻辑），无权限时给出原来的 DBA 预建提示。库存在时照旧检查 public schema 建表权限。外部模式连不上 PG/Redis 时的错误信息补一句指引：若使用编排器的共享测试基础设施，先在项目外执行编排器 `infra up` / `start`（底座自身不自动拉起共享基础设施）。
4. **Redis 清理边界**：维持外部模式按 `E2E_REDIS_KEY_PREFIX` 前缀删除；补单测证明前缀不互匹配（如 `admin.e2e.foo.01` 与 `admin.e2e.foo.10`），并确认后端写入的键都带配置的 `RedisExtension__KeyPrefix`。
5. **能力清单**：随底座下发 `env/base-capabilities.json`，声明 `isolatedEnv`、`scopedTestDatabase`；编排器只读判断。
6. README 更新：`e2e.isolated.env` 与优先级、测试库名规则、外部模式多项目用法；模板打包与版本记录按模板仓规则同步（确保新文件随 Admin 模板下发）。

### 5.5 插件仓改动（`thirdnet-dev`）

- 编排器：共享基础设施增强与 `infra` 子命令；槽位分配与 `e2e.isolated.env` 读写；有效配置合并；残留/探测定界；worker 预算与共享租约；旧底座降级；相应单元测试（注入假 docker/compose 与临时状态目录，全程不起真进程）。
- 技能文档：`SKILL.md` 铁律 3 改为「同一套件目录同一时间只跑一轮；不同项目可并行（由编排器隔离与分摊 worker）」；`references/environment.md` 说明共享基础设施、槽位身份、`cleanup` 不停共享基础设施、清库/清 Redis 边界（自己的库、自己的前缀）、手工外部模式优先级；`references/fix-loop.md` 等提及端口释放/并发的表述同步核对。
- 版本同步：插件 `plugin.json` / marketplace / 协调技能 frontmatter / README / 根 `CLAUDE.md`、CHANGELOG；通过 `node scripts/check-layout.mjs` 与插件单测。

### 5.6 边界与限制（写进文档并在报错/提示中体现）

- **微信运行时同一台机器同一时刻只能一个项目**：开发者工具是单实例；其他项目同时跑时必须走 H5 或只跑后台项目。自动化端口仍按槽位分配，但不承诺两个微信模拟器并行。
- **共享基础设施要求本机 Docker**；没有 Docker 的项目仍走手工 `env external`（用户自己保证库名/前缀不同，新底座已允许受控库名）。
- **老底座项目**：未升级模板前按原单实例行为运行（默认端口 5100/3100/5273，docker 容器端口 55432/56379，Compose 项目 `thirdnet-e2e`）；升级后获得并行能力。共享基础设施端口（55450/56395）与升级项目的槽位端口（从槽位 1 起 +10）都刻意避开旧默认值，所以老项目在共享基础设施常驻时仍能跑自己的单轮；同一台机器上老项目（docker 模式）之间仍按旧规则互斥。
- **同一套件目录**：仍禁止并发两轮（运行产物路径固定的既有约束）。
- **Python 通道**：不变，不参与共享基础设施与槽位体系。
- **单机资源**：worker 预算只能缓解不能消除并发资源竞争；大范围全量并发仍建议错峰或缩范围，文档如实说明。

## 6. 验收场景（用户可见行为）

1. 两个升级后的模板项目 A、B，不手工写任何端口/库配置。
2. 先 `start A`：自动拉起共享 PG/Redis 容器（`thirdnet-e2e-shared`，端口 55450 / 56395），A 分到槽位 1（5110 / 3110 / 5283 / 5111 / 5118 / 9430），`E2E_PG_DB=thirdnet_e2e_<slugA>_01`，Redis 前缀 `admin.e2e.<slugA>.01`。
3. A 运行中 `start B`：共享基础设施复用；B 分到槽位 2（5120 / 3120 / 5293 / 5121 / 5128 / 9440），库名与前缀独立；B 的 `detect` 无 A 的残留告警；B 默认 worker 降至 2。
4. 两轮并行执行互不干扰；`cleanup A` 不影响 B 与共享基础设施；`cleanup B` 后共享基础设施保持运行。
5. `infra status` 显示运行中；`infra down` 停止容器（保留数据卷），`infra down --purge` 连数据卷清除。
6. 升级前的老底座项目：编排器仍按原行为（默认端口 5100/3100/5273、docker 容器 55432/56379）可跑单轮，与共享基础设施及升级项目不撞端口；并提示升级模板后可并行。
7. 手工外部模式项目：`e2e.local.env` 的 E2E_PG_HOST/E2E_REDIS_HOST 优先，编排器只分配应用端口、不拉起共享基础设施；库名与前缀由用户按新规则配。
8. 回归：单项目默认体验（自动分槽位、默认 4 worker）不变；现有插件单测、底座单测、`check-layout` 全绿。

## 7. 已定决策与留给实现者的部分

**已定（本设计确定，实现不得偏离）**

- 共享一套 PG/Redis，由编排器创建/复用（端口 55450 / 56395，与旧底座 55432 / 56379 错开），项目 `cleanup` 不停它；显式 `infra down` 才停；底座不拉起共享基础设施，直接 `npm run env:up` 前需共享基础设施已运行，否则给出明确指引。
- 槽位 `1..19`（槽位 0 保留给旧底座默认端口）、端口偏移 `slot * 10`、状态目录与优先级（isolated < localEnv < process.env）；端口以覆盖后的有效值为准，覆盖端口冲突报错不换槽。
- `e2e/.e2e-runtime/e2e.isolated.env` 文件名与键集合；`<slug>` 含路径短哈希、槽位号两位零填充（Redis 前缀不互匹配）；`thirdnet_e2e` 受控后缀库名规则；`env/base-capabilities.json` 能力标记与旧底座降级（含与共享基础设施并存的端口分隔）。
- 手工外部模式项目优先于共享基础设施：编排器不写数据层键、不拉起共享基础设施；worker 默认分摊公式；WeChat / Python / 同套件目录的边界。

**留给实现者**

- 代码拆分与函数命名、错误与提示文案、compose 健康等待细节、租约清理方式、状态目录重置/排障入口、文档措辞、测试用例组织，以及两仓各自的版本号与 CHANGELOG 条目。
