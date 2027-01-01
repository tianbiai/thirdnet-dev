# detect 输出逐项处置

> 本文件是 `flow-test`「阶段 0——探测」排障表的全量版：`detect` 的输出里看到什么、怎么做。正文只留通道、阻断项、Docker、残留与微信开发者工具未安装这几行高频的；其余的查这里。退出码 2 表示有阻断项，按输出逐项判断，不猜。

| 看到什么 | 怎么做 |
|---|---|
| `channel` = `none` 且 `template.found` | ThirdNet 项目没有底座：升级模板（`tool-upgrade`），不手工拷入 |
| `blocking`：`e2e/` 有 spec 但不是完整底座 | 升级前的旧测试代码，本技能不迁移——请用户确认后人工删除或迁移 |
| `blocking`：外部模式配置不完整 | 两组 HOST 必须都给（缺的会落回本机默认地址）；库名 / 库号 / 端口范围照提示改 |
| `blocking`：Python 解释器 / playwright / 退出码行 | 照提示装解释器或补依赖；`run_all.py` 缺退出码行按提示补骨架收尾 |
| `blocking`：没找到管理后台前端目录（TS） | 先核对前端已建、且在底座的识别范围内（识别范围随模板版本不同，见 `flow-scaffold`「步骤 → 测试底座接线」）；位置特殊才在 `e2e/target.json` 写 `webDir`（小程序同 `minigramDir`）后重跑 `detect`。旧底座没有这条回退——`detect` 过了、起环境时仍会报，同样写键后重新 `start` |
| 起环境报 `E2E_WEB_DIR` / `E2E_MINIGRAM_DIR 指向的目录不存在` | `target.json` 目录写错或小程序没建就写了：核对路径（相对 Admin 解决方案根），不存在的项删掉——`minigramDir` 这项 `detect` 不拦、起环境才报 |
| `machineHygiene.skipped` = `true` | 底座没带机器卫生预检（`env/lib/machine-hygiene.mjs` 不存在，老底座常见）或读不到进程清单：跳过，不挡开跑；要这套检查用 `tool-upgrade` |
| `machineHygiene.loadHigh` = `true` | 机器 CPU 基线过高（`warnings` 里有「[预检] 机器卫生」的行，列出最吃 CPU 的进程）：先结束不该在跑的进程再开一轮，否则界面用例容易假失败；确实要带着负载跑，归因失败时把这一条记下来 |
| 阻断项：「本套件上一轮的 Playwright 还在跑」 | 底座机器卫生预检发现没登记的 Playwright（`machineHygiene.stray`，`start` 同样会被拦）：先 `cleanup`（按签名结束本套件没登记的 Playwright），还在的按 PID 结束（Windows `MSYS_NO_PATHCONV=1 taskkill /PID <PID> /T /F`，见铁律 11）后重跑 `detect`，不要用 `--force` 硬闯。本项目自己的编排轮次在跑时编排器不会误报 |
| `features.mpRuntime` = `false` 且 `layout.minigram` 非空 | 底座版本不含微信小程序运行时：提示用 `tool-upgrade` 升级模板获得，不手工拷入；没有小程序前端的项目不用管 |
| `prerequisites.wechatDevtools.state` = `custom` / `error` | `custom`：正在用 `E2E_MP_CLI_PATH` 指定 CLI，按 `notes` 说明；启动失败再查工具/服务端口。`error`：**error ≠ 未安装**，多数是首次未启动初始化或自定义路径有误——先打开工具完成初始化、核对 `E2E_MP_CLI_PATH` 后重跑 `detect`，不要转述成未安装或建议重装。用户选「等初始化后跑微信」：小程序部分挂起，其间 admin 全量照跑——`--project=admin --mp-runtime h5`（H5 只用来起环境、不跑小程序用例，说清并取得同意） |
| 用户点名要在微信开发者工具里测 / 要一键部署小程序测试环境 | 走 `references/wechat-devtools.md` 的引导流程（重新探测 → 问「自动跑还是一键部署」→ 执行 → 回报）。`mpRuntime.requested` = `wechat` 不用走这条：默认一轮已经跑微信，没装按正文那一行问用户 |
| `layout.minigram` 为 `null`（TS） | 没有小程序前端，只跑 `admin` 与 `admin-config`——写进报告，不算缺口 |
| `isolation.supported` = `false`（TS 底座完整） | 老底座（没有 `env/base-capabilities.json`）不支持多项目并行：仍是默认端口 + `thirdnet_e2e`，一台机器一次只能跑它这一轮。要用并行能力，`tool-upgrade`；`notes` 里有同一条 |
| `isolation.enabled` = `true` | 多项目并行已启用。`isolation.slot` 是本项目的槽位（还没 `start` / `deploy` 过时为 `null`，届时自动分配），`isolation.dbName` / `isolation.redisPrefix` 是它每次起环境**清空的范围**，`env.ports` 是槽位端口（后端 = 5100 + 槽位 × 10）。不用手工分配——`start` 的 `hints` 与 `run.json` 的 `isolation` 里有本轮身份 |
| `isolation.manualExternal` = `true` | 手工外部模式：`e2e.local.env` / 进程环境里自己给了数据层地址，优先于编排器的共享实例。编排器只给本项目分配应用端口；与其他项目并行时要自己保证库名与 `E2E_REDIS_KEY_PREFIX` 互不相同 |
| `sharedInfra.state` = `running` 且 `ready` = `true` | 共享的 PostgreSQL / Redis（`thirdnet-e2e-shared`，`127.0.0.1:55450` / `56395`）在运行：`start` 直接复用 |
| `sharedInfra.state` = `running` 未就绪 / `stopped` / `absent` | 共享实例还在启动、已停止或还没创建：`start` / `deploy` 时自动等就绪或拉起（首次要拉镜像），不用手工处理；想看一眼用 `infra status` |
| `sharedInfra.state` = `unknown` | Docker 或 Docker Compose 不可用：按 Docker 那一行排障后重跑（`detail` 里有原因） |
| `env.mode` = `external` | 数据层不在本机起容器。`env.sharedInfra` = `true` 时是编排器管理的共享实例，清空的只是本项目槽位自己的测试库与键前缀范围（`isolation.dbName` / `isolation.redisPrefix`），不碰别的项目；否则是手工外部模式（`e2e/.e2e-runtime/e2e.local.env`），提醒用户：每次起环境都会清空那里配置的测试库（缺省 `thirdnet_e2e`）与键前缀范围内的 Redis 数据 |
| `features.remoteTarget` = `false`（TS） | 老底座没有远程目标能力：用户要测平台时先 `tool-upgrade`（Admin 模板 0.0.89 起），别硬跑 |
| `remoteTarget.probe` 未就绪（`--remote-target`） | 后端 `/health/ready` 或管理后台首页没回 200：阻断项里写了地址与原因——核对地址、网络、证书与平台在不在跑；验证码 / 须改密由底座全局准备拦 |
| `env.mode` = `remote`（`--remote-target`） | `prerequisites.docker` / `dotnet` 为 `skipped`、`isolation.ports` 空、`sharedInfra.state` = `skipped` 都是**不适用**；仍要 Node、Playwright 与 Chromium，仍受同套件目录一轮限制 |

高频的几行（通道判定、Node / .NET、Docker 三态、残留与 Vite dev、微信开发者工具未安装 / 需初始化）留在正文「阶段 0——探测」的表里。
