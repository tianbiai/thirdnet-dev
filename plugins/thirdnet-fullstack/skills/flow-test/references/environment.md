# 环境——Docker 优先，装不了就给外部测试组件

环境阶段的决策树与红线。编排器负责探测与落地（`detect` / `env external` / `infra`），本文件是「为什么这么判」和「用户要给什么」的依据。

## 一条红线：被测环境必须测试专用

两条通道、任何模式下都成立：套件会写入带 `E2E_` 前缀的数据并**清空**测试库与缓存，绝不允许指向开发库或别人在用的共享库。用户给地址与凭据时先确认这一点；含糊时问清楚再继续。

## ThirdNet 通道（TS 底座）

底座每次起环境都从空库开始：清**本轮测试库**的全部非系统 schema、清（前缀范围内的）Redis。本轮测试库是 `thirdnet_e2e`，
多项目并行时是本项目自己的派生库 `thirdnet_e2e_<后缀>`（见下文「多项目并行与共享基础设施」）。数据层有三种形态：

```
Docker 可用（守护进程在跑，docker compose / docker-compose 任一形态）
 ├─ 是 → docker 模式（默认）：一次性容器起 PostgreSQL + Redis，无需任何配置
 │       （Admin 模板 0.0.78 起、由编排器 start / deploy 的项目改为共享实例 + 项目槽位，见下文「多项目并行」）
 └─ 否 → detect 阻断，prerequisites.docker.state 指明是哪一种：
      not-installed（没装）→ 问用户：装 Docker，还是给外部测试组件？
      daemon-down（装了没启动）→ 请用户启动 Docker Desktop / 服务后重跑 detect
      timeout（探测超时）→ 确认 Docker 正常后重跑 detect
```

**装 Docker**（按平台给指引）：
- Windows：Docker Desktop（需 WSL2 后端），装完启动它；
- macOS：Docker Desktop；
- Linux：Docker Engine + compose 插件（`docker-compose-plugin` 包）。

**外部测试组件**：用户没有 Docker 或不想装时，请用户提供两组地址（**必须都给**——底座只要见到一个 `*_HOST` 就整体进入外部模式，缺的那组会落回本机默认地址 `127.0.0.1:55432/56379`，连不上还不好归因）：

| 组件 | 要什么 | 底座的硬性要求 |
|---|---|---|
| PostgreSQL | 主机、端口、账号、密码 | 库名只能是 `thirdnet_e2e` 或受控的派生名 `thirdnet_e2e_<后缀>`（小写字母 / 数字 / 下划线，以字母或数字开头，总长不超过 63；配置成别的库会被防呆红线拒绝）；账号要能在该库 public schema 建表（迁移需要）。库不存在时：账号有建库权限就开跑时自动创建，没有权限要请 DBA 预先建好（预检会明说） |
| Redis | 主机、端口、密码（如有）、逻辑库号（默认 0） | 库号 0–15；外部模式只清 `E2E_REDIS_KEY_PREFIX`（默认 `admin.e2e`）前缀的键 |

多个项目共用同一套外部测试组件时，每个项目各给一个派生库名与一个键前缀（`--pg-db thirdnet_e2e_<项目名>`、在 `e2e.local.env` 里写 `E2E_REDIS_KEY_PREFIX`），否则两轮会互相清对方的数据。

拿到后执行（凭据经命令行传入会留在会话记录里，只能是测试专用的）：

```bash
node $ORCH env <项目根> external --pg-host <主机> --pg-port <端口> --pg-user <用户> --pg-password <密码> \
  --redis-host <主机> --redis-port <端口> [--redis-password <密码>] [--redis-db <库号>] [--pg-db thirdnet_e2e_<后缀>]
```

编排器会：校验值（拒绝换行 / 首尾空白 / 首尾引号）、确认 `e2e/.gitignore` 已忽略 `.e2e-runtime/`（没装依赖时拒绝写入，先 `npm install`）、文件已存在时要求 `--force`（先备份再只覆盖给定的键）、输出里密码打码。项目之前由编排器隔离过（有 `e2e.isolated.env`）时，一并把它移走——留着的话 HOST 来自这份手工配置、端口 / 口令 / 库名却还是共享实例的；下次 `start` / `deploy` 会按手工外部模式重新生成（只含应用端口）。写完重跑 `detect`，确认 `env.mode = external`、`isolation.manualExternal = true` 且无阻断。

**要如实告知用户**：外部模式下每次起环境仍会清空配置的测试库（缺省 `thirdnet_e2e`）与键前缀范围内的 Redis 数据。

## 多项目并行与共享基础设施（ThirdNet 通道，Admin 模板 0.0.78 起）

同一条命令、不用配置：`start` / `deploy` 发现底座带 `env/base-capabilities.json`（`detect` 里 `isolation.supported = true`）就自动做下面这些，老底座照旧走 docker 模式。

**槽位与隔离身份**（实现在 `scripts/e2e-isolation.mjs`）。每个项目（按套件目录识别）分到一个槽位 1 ~ 19，由它派生一整套互不冲突的值，写进 `e2e/.e2e-runtime/e2e.isolated.env`（每次 `start` / `deploy` 幂等重写，勿手改）：

| 项 | 取值 | 槽位 1 的例子 |
|---|---|---|
| 应用端口 | 底座默认值 + 槽位 × 10 | 后端 5110、管理后台 3110、小程序 H5 5283、微信接口桩 5118、Service 5111、微信自动化 9430 |
| 测试库 | `thirdnet_e2e_<项目短名>_<槽位>` | `thirdnet_e2e_tokenhub_1a2b3c_01` |
| Redis 键前缀 | `admin.e2e.<项目短名>.<槽位>` | `admin.e2e.tokenhub_1a2b3c.01` |

项目短名 = 套件上一级目录名清洗后 + 规范路径的 6 位哈希（同名目录的不同项目靠哈希区分）。槽位号两位零填充，Redis 前缀按 `<前缀>*` 匹配删除时不会让 `.01` 误删 `.10`。配置优先级：`e2e.isolated.env` < `e2e.local.env` < 进程环境变量——手工给的同名键（比如 `E2E_WEB_PORT`）仍然优先，这种显式端口不参与槽位分配，被占就直接报错、不换槽。

- **清理边界**：每个项目起环境只清自己的测试库与自己前缀范围内的 Redis 键，不碰别的项目。
- **槽位什么时候变**：项目已有的槽位端口被占（别的进程占了）且本项目没有轮次 / 登记服务在跑时，自动换到下一个空闲槽位——测试库与前缀随槽位变，旧槽位的数据不再用。本项目自己还在跑（轮次、`processes.json` 里活着的进程、存活租约任一）时不换槽，也不改正在跑的那一轮的配置。
- **机器级状态**在 `~/.thirdnet-e2e`（`E2E_ORCHESTRATOR_STATE_DIR` 可改）：`slots/slot-<n>.json` 是槽位占用，`runs/` 是每一轮的并发租约。套件目录已删除、也没有存活租约的项目会在下次分配时自动回收；端口都被占、19 个槽位分不出时报中文错误并指明登记目录。

**共享的 PostgreSQL / Redis**（实现在 `scripts/e2e-shared-infra.mjs`，compose 文件 `assets/shared-infra/docker-compose.yml`）。所有项目共用一套：compose 项目 `thirdnet-e2e-shared`，`127.0.0.1:55450`（PostgreSQL 16）与 `127.0.0.1:56395`（Redis 7），带 healthcheck；测试口令是固定的一次性测试值。

- **生命周期只归编排器**：`start` / `deploy` 时在运行且就绪就复用，还在启动就等，已停止或没创建就拉起来再等就绪（首次要拉镜像）；单个项目的 `cleanup` 从不停它——别的项目可能正在用。要停用 `infra down`（保留数据卷）或 `infra down --purge`（连数据卷一起删，所有项目的测试库都没了；不可恢复，先向用户确认）。`infra down` 时机器上还有轮次在跑不拦，输出 `notes` 里会点名——看过再决定。
- **与老底座并存**：共享实例的端口与老底座 docker 模式的 55432 / 56379、槽位 0（底座默认端口 5100 / 3100 …）刻意错开，未升级的项目仍按原方式起自己的一次性容器，两类项目可以同时在这台机器上。
- **手工外部模式优先**：`e2e.local.env` / 进程环境里给了 `E2E_PG_HOST` / `E2E_REDIS_HOST`，数据层就用那套组件，编排器只给项目分配应用端口、不碰共享实例（`detect` 里 `isolation.manualExternal = true`、`sharedInfra.state = skipped`）。
- **并发预算**：机器总预算 4 个 worker，按「其他项目在跑几轮」分摊（`max(1, floor(4 / (k + 1)))`），显式 `--workers` 优先；未升级的老底座轮次也登记租约、同样计入。
- **微信运行时单实例**：微信开发者工具同一台机器同一时刻只能跑一个小程序项目。别的项目有轮次在跑、本轮又走微信运行时时 `start` 的 `hints` 会提醒——错开跑，或改用 `--mp-runtime h5`。
- **绕过编排器手跑**：底座自己不会拉起共享实例。在 `e2e/` 下直接 `npm run env:up` / `npm run deploy` 之前先 `infra up`；连接不上时底座预检的报错里也带着这句提示。
- **机器卫生预检**：带 `env/lib/machine-hygiene.mjs` 的底座（随较新的模板下发，老底座没有）会在 up 的预检里查两样——本套件没登记的
  Playwright 还在跑（拦下，说明里带 PID 与 `taskkill` 结束办法）、CPU 基线过高（只警告并列出最吃 CPU 的进程）。编排器的 `detect` / `start`
  借用同一模块把这几行带出来（`machineHygiene`；被拦的整块在 `report` 里见 `preflight`），老底座静默跳过这一步。
- **回到 docker 模式**：删掉 `e2e.isolated.env`（以及 `e2e.local.env` 里的两个 HOST）后重跑 `detect`。

## 连 Service 微服务一起测（ThirdNet 通道，`--with-service`）

生成项目里默认**不起** Service 微服务。本次改动涉及微服务时给 `start` 加 `--with-service`（编排器透传给底座的 `run-isolated`；
`deploy` 不带这个选项）：

- 底座按 `thirdnet-migrate` 同一套规则发现微服务——项目根的直接子目录同时含 `<名称>.API.csproj` 与 `<名称>.Database.csproj`
  （平铺或嵌套一层），且 API 工程引用共享 Tools——把它连进隔离环境：与 Admin 同库、同 Redis、同键前缀（菜单对账的前提），端口默认
  5101（`E2E_SERVICE_PORT` 覆盖；多项目并行时随槽位错开，槽位 1 是 5111）。发现不了就在起环境前报错：核对布局，或去掉 `--with-service`。
- 微服务探活通过后，底座把服务名与地址写进 `e2e/.e2e-runtime/service.json`；`env:up` 开头与 `env:down` 都会删它。Playwright 侧只读这个
  文件：`connectedService()` 返回它或 `null`，`requireService()` 在没连时带原因跳过当前用例——只在连了微服务时才成立的用例必须在用例体
  第一行调它，否则没连时会「什么都没做就算通过」。
- 没带 `--with-service` 的轮次：只在微服务里才成立的用例（微服务域的横扫与 `FLOW-SVC` 系列，`requireService()` 起作用的那批）
  带原因「未带 --with-service…」跳过，编排器归为「本轮未纳入」（fix-loop.md 第 0 节），不计入分级；对账用例对只在微服务里的行
  （`onlyWithService`）这时也不比。
- 框架仓的发版前门（`node env/generated-env.mjs smoke`）默认带 `--with-service`；生成项目的常规一轮不带。

## Python 通道（testing/ 套件）

Python 套件没有自己的环境脚本——它连一个「已经可达」的被测系统。环境的两条路：

1. **项目根带 compose 文件**（`compose.yaml|yml` / `docker-compose.yaml|yml`）且 Docker 可用 → 提议用 compose 起依赖。用户确认三点后才动手：
   - compose 里的服务是**测试专用**实例（连的库、卷都不是开发环境）；
   - 宿主机端口不与别的在跑服务冲突；
   - 结束后编排器只 `stop` 本轮起的服务——**永不 `down`、永不 `-v`**（`down` 会删掉该项目的全部容器与网络，包括用户自己建的）。
   执行时给 `start` 带 `--compose [--compose-service 服务1,服务2]`；`cleanup` 只停本轮自己起的（`run.json` 里 `compose.startedByRun` 为真才停）。
   接管发生在套件起跑之前——起依赖失败直接报错，不留已在跑的套件进程；`cleanup` 停不掉时退出码 1（`notes` 说明原因）。
2. **没有 compose，或 Docker 不可用且用户不想装** → 用户提供可达的测试地址与各角色账密（原方式，继续有效）：阶段 0 必问 Web URL / 移动端 URL / 各角色账密，填进生成套件的 `config.py` 默认值或用 `--env KEY=VALUE` 传给编排器。

被测系统怎么起（用户自己起、compose、还是现成环境）不影响套件本身；编排器只负责在 `--compose` 时接管起停。

## 已知边界：底座只隔离 PostgreSQL 与 Redis

ThirdNet 底座的隔离范围就是这两个容器。项目自己引入的其它组件（对象存储、消息队列、第三方沙箱等）不在隔离范围内：两种模式下它们都由项目自己的配置指向真实地址，用例会**真实访问**它们。环境阶段要提醒用户确认这些是测试专用实例；跑完在报告的「被动发现」一节里如实列出本轮用到了哪些外部组件。Python 通道用 compose 时可以覆盖任意组件，但 compose 里写什么由项目自己维护。
