# 环境——Docker 优先，装不了就给外部测试组件

环境阶段的决策树与红线。编排器负责探测与落地（`detect` / `env external`），本文件是「为什么这么判」和「用户要给什么」的依据。

## 一条红线：被测环境必须测试专用

两条通道、任何模式下都成立：套件会写入带 `E2E_` 前缀的数据并**清空**测试库与缓存，绝不允许指向开发库或别人在用的共享库。用户给地址与凭据时先确认这一点；含糊时问清楚再继续。

## ThirdNet 通道（TS 底座）

底座每次起环境都从空库开始：清 `thirdnet_e2e` 库的全部非系统 schema、清（前缀范围内的）Redis。环境只有两种形态：

```
Docker 可用（守护进程在跑，docker compose / docker-compose 任一形态）
 ├─ 是 → docker 模式（默认）：一次性容器起 PostgreSQL + Redis，无需任何配置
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
| PostgreSQL | 主机、端口、账号、密码 | 库名固定 `thirdnet_e2e`（配置成别的库会被防呆红线拒绝）；账号要能在该库 public schema 建表（迁移需要） |
| Redis | 主机、端口、密码（如有）、逻辑库号（默认 0） | 库号 0–15；外部模式只清 `E2E_REDIS_KEY_PREFIX`（默认 `admin.e2e`）前缀的键 |

拿到后执行（凭据经命令行传入会留在会话记录里，只能是测试专用的）：

```bash
node $ORCH env <项目根> external --pg-host <主机> --pg-port <端口> --pg-user <用户> --pg-password <密码> \
  --redis-host <主机> --redis-port <端口> [--redis-password <密码>] [--redis-db <库号>]
```

编排器会：校验值（拒绝换行 / 首尾空白 / 首尾引号）、确认 `e2e/.gitignore` 已忽略 `.e2e-runtime/`（没装依赖时拒绝写入，先 `npm install`）、文件已存在时要求 `--force`（先备份再只覆盖给定的键）、输出里密码打码。写完重跑 `detect`，确认 `env.mode = external` 且无阻断。

**要如实告知用户**：外部模式下每次起环境仍会清空测试库 `thirdnet_e2e` 与键前缀范围内的 Redis 数据。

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
