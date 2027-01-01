# 编排器命令全表

> 本文件是 `flow-test`「编排器速查」的全量版：每个子命令的选项、退出码与产物位置。正文只留一行一个子命令的精简表；要看某个选项的含义、退出码各表示什么时查这里。脚本在 `<技能目录>/scripts/e2e-orchestrator.mjs`（`<技能目录>`：本技能 SKILL.md 所在目录）。

| 子命令 | 作用 | 退出码 |
|---|---|---|
| `detect <项目根>` | 只读探测：通道、套件完整性、依赖、Docker 三态、外部模式配置、残留、管理后台工程的另一个 Vite dev（`viteDevLocks`）、多项目并行的隔离身份（`isolation`）、共享基础设施状态（`sharedInfra`）与机器卫生（`machineHygiene`：底座「机器卫生」预检的行、CPU 基线、本套件没登记的 Playwright）；`--remote-target` 时只 GET 探活、不试登，本地前提标「不适用」（`remoteTarget`） | 0 正常；2 有阻断项 |
| `start <项目根> [选项]` | 预检后后台起一轮，立即返回 `runId`；TS 子集 `--grep/--project`，连 Service 微服务 `--with-service`（默认不连）；全量时现算规模提示（`--list` 条数 + 上一轮全量耗时，取不到就不写）；默认 4 个 worker，其他项目有 E2E 在跑时自动下调（`--workers` 覆盖）；隔离底座先定槽位、拉起 / 复用共享的 PostgreSQL / Redis；小程序工程默认跑微信运行时，确认用 H5 时加 `--mp-runtime h5`；Python `--stage/--only/--compose/--env`；**远程目标** `--remote-target [--remote-credentials 文件]`：只跑 `@remote` 只读档、并发 1、不起本地环境（见 environment.md） | 0；2 不具备条件（阻断项、残留、机器卫生拦下、选项与通道不匹配，没装微信开发者工具且没显式选 h5，或共享基础设施拉不起来；本项目上一轮还在跑、管理后台工程有另一个 Vite dev 时 `--force` 也越不过；远程目标与本地轮选项同用、透传带 `--config`、探活不通） |
| `deploy <项目根> [--mp-runtime]` | 一键部署：同步转调底座（起环境 + 测试数据 + 在开发者工具打开小程序），不跑用例，环境保持运行；隔离底座同样先定槽位、备好共享实例 | 0 成功；2 用法或前置不满足（老底座、未安装）；其余为底座退出码 |
| `status / wait` | 查一轮状态 / 阻塞到结束 | 3 在跑；0 / 1 已结束；2 出错 |
| `report <项目根> [--run-id]` | 由结果生成结果附录 `results.md`，输出带耗时构成 `timings` 与预检的机器卫生行；远程轮的环境表写「远程目标（非隔离）」与平台地址 | 0 全绿；1 非绿 |
| `coverage <项目根> [--run-id] [--notes 文件]` | 覆盖对账：测点清单（Controller 端点 / 界面入口 / notes 补的流程）× 本轮用例台账，写 `coverage.md` / `coverage.json`；输出里的 `reportBlock` 是给正式报告第 3 节的现成一段 | 0 对账完成；1 还有没交代的项（`todo`）或 notes 写错了（`problems`） |
| `cleanup <项目根>` | TS 先结束本项目还在跑的轮次，再关环境、按底座的启动签名清登记之外的残留并确认（不停共享的 PostgreSQL / Redis；自己 `npm run dev` 的不在签名内）；最近一轮是远程目标时不调 `env:down`、不向平台发请求，只恢复 `e2e.local.env`；Python 停本轮接管的 compose 服务（在跑的轮次只报告） | 0 干净；1 仍有残留（含本轮起的 compose 服务没停成，notes 说明原因） |
| `env external <项目根> …` | 写入外部模式凭据（密码打码、`--force` 备份合并）；项目已被编排器隔离过时一并移走 `e2e.isolated.env` 的数据层配置 | 0；2 校验或前置不满足 |
| `infra [status\|up\|down] [--purge]` | 多项目并行的共享测试基础设施（`thirdnet-e2e-shared`，`127.0.0.1:55450` / `56395`）：`status` 只读查看（缺省）；`up` 拉起并等就绪；`down` 停掉（保留数据卷），`--purge` 连数据卷一起删（不可恢复，先确认）。日常不用碰——`start` / `deploy` 自动拉起，`cleanup` 从不停它 | 0 成功；2 状态未知 / 停止失败 / 用法错误 |

产物都在 `<套件目录>/.e2e-runtime/orchestrator/<runId>/` 下（已被忽略）：`run.json`（多项目并行的一轮带 `isolation`：
槽位、端口、测试库、Redis 前缀；远程轮带 `mode: remote`、`remoteTarget`——平台地址与管理员，不含口令）、`output.log`、
`results.md`、`coverage.md` / `coverage.json` 与你写的 `coverage-notes.json`，以及你写的 `report.md`。TS 的 HTML 报告在
`e2e/playwright-report/index.html`（远程轮 `playwright-report/remote/`），失败现场在 `e2e/test-results/<用例>/`（远程轮 `test-results/remote/`）；Python 的失败截图在
`testing/artifacts/screenshots/`。
