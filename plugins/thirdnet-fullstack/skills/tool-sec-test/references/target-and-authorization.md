# 目标发现、授权门与数据守则（target-and-authorization）

规则在入口「铁律」1 / 4 / 7；本文件写怎么落地——第 0 步 `detect`、第 1 步 `target` 读什么、怎么判，两问怎么问、答案落在哪，以及写类探测、数据清理与进程收尾的细则。**发包之前先读完。**

## 1. 目标发现顺序

`--url` 给了就只用它（来源记 `user`）；没给时按下表找候选，**后端候选在前、前端 dev server 的最后**，逐个探活，**取第一个活的**。只有前端 dev server 活着时才以它为目标——此时 `/api/**` 实际打到代理目标，回环与否按代理目标判（第 2 节）；端口与 Vite dev server 相同的候选（含 `--url`）就是那台 dev server。

| 优先级 | 来源（`scope.target.source`） | 读什么 |
|---|---|---|
| 1 | 底座编排器（`orchestrator`） | `flow-test` 的 `e2e-orchestrator.mjs detect` 输出的 `env.ports`，**只取「后端」条目**（其余条目不当候选） |
| 2 | `launchSettings.json`（`launchSettings`） | 各 profile 的 `applicationUrl`（可含多个，分号分隔） |
| 3 | Vite 配置与 `.env*`（`vite`） | dev server 端口；代理规则里 `/api/**` 的 `target`（`env.VITE_API_TARGET || <字面默认值>`），再读 `.env`、`.env.local`、`.env.development` 等文件里的 `VITE_API_TARGET` |
| 4 | `e2e/target.json`（`targetJson`） | Admin 解决方案根带 `e2e/` 时底座登记的目标 |

- 探活只发一个 GET、几秒超时，不带任何载荷。全部探不到 → `detect` 的 `blocking` 写「先把项目跑起来」并列出从配置探到的端口；**本技能不代起**（第 7 节）。
- 环境模式（Development / Production / 未知）由 `detect` 从目标配置与探活响应判断，取不到记「未知」。它只决定结论里的环境标注（铁律 10），不决定授权——授权只看第 2–4 节。
- `detect` 顺带探工具（Docker、ZAP、nuclei、npm、dotnet、Playwright）：结果只决定扫描器跑不跑，缺了不阻断，AI 探测与基线照跑。

## 2. 回环直连的判定

三个条件**全部**成立才算「回环直连」（`tier: local`）；任一不成立就按非回环（`tier: remote`）走两问。

1. **地址是回环**：`127.0.0.1`、`127.` 开头的任意写法（如 `127.1`）、`localhost`（带尾点也算）、`0.0.0.0`、`[::1]` / `::1`。字面不是 `127.0.0.1` 却指向本机的，一律按回环看待。
2. **监听该端口的进程不是转发器**：监听进程名（去扩展名、小写）是 `ssh`、`docker-proxy`、`com.docker.backend`（Docker Desktop 发布端口）、`cloudflared`、`ngrok` 这类端口转发 / 隧道工具 → `viaForwarder`，按非回环。取不到进程名（权限不足、容器网络）同样按非回环。
3. **没有代理，或代理目标也是回环**：目标是 Vite dev server 时读它的代理目标（第 1 节第 3 行）；监听进程是 `node` 的端口按前端 dev server 看待（Vite / uni-app 的 dev server 都是 node 在听）——端口与 Vite 配置对得上就用解出的目标，对不上或端口读不出一律按 `viaRemoteProxy`；代理目标非回环，或 `.env*` / 代理配置读不出、解析不了 → `viaRemoteProxy`，按非回环。

**生产 > 回环**：两问里用户答了「生产」，生产规则就生效，地址看起来是不是本机不影响。回环直连的目标不问授权（`required: false`），环境类型记 `local`。

> 看起来是回环、其实经代理转发到远端，是对未授权地址发包的头一种来由——确认不了直连，就当非回环。

## 3. 测试库判定

- **只读、不回显凭据**：只读目标配置（`appsettings*.json`）里 `ConnectionString` / `DefaultConnectionString` 的值，只取 `Database=` 后面的库名；连接串里的主机、账号、密码不进任何输出与报告。
- **算测试库**：库名是 `thirdnet_e2e` 或以 `thirdnet_e2e_` 开头，或库名里有独立的 `test` / `tests` / `e2e` 段（前后是下划线、连字符、数字或串的首尾）。`contest`、`latest` 这类只含子串的不算。底座编排器起的库本身就是测试库。
- **读不到**（没有连接串、值是模板里的占位描述、值来自环境变量）→ `known: false`，**按非测试库处理**（默认只读），报告第 2 节写「库名未能确认」。
- **隔离环境看运行时配置**：项目带 e2e 底座、且选中的目标是隔离槽位的后端（端口等于 `e2e/.e2e-runtime/e2e.isolated.env` 的 `E2E_BACKEND_PORT`；同目录有 `e2e.local.env` 则它覆盖前者）时，库名取其中的 `E2E_PG_DB`（`scope.database.source` 记 `e2e-runtime`）——隔离环境的库是编排器用环境变量覆盖上去的，静态 appsettings 里看不到；那些文件里有数据库口令，脚本只读这两个键。

## 4. 两问式授权与 `--authorization-file`

非回环目标在 `target` 之前用 AskUserQuestion 问两问；回环直连不问。

1. **这是你有权测试的环境吗**——答「否」或没有明确答「是」→ 不探测，如实写「待用户授权」。
2. **环境类型**——测试 / 预发 / 生产。

问完由 AI 把回答写成 JSON，经 `--authorization-file <文件>` 交给 `target`：

```json
{
  "authorized": true,
  "environmentType": "test",
  "allowDevDbWrite": false,
  "statement": null,
  "productionAcknowledged": false
}
```

| 字段 | 写什么 |
|---|---|
| `authorized` | 第一问，答「是」才 `true`；否则 `target` 退出 2（`NOT_AUTHORIZED`），不写 `scope.json`、不发包 |
| `environmentType` | `test` / `staging` / `production`，照第二问填 |
| `productionAcknowledged` | 环境类型是生产时必填：用户明确说了「我知道这是生产环境、已获授权」才 `true`，否则 `target` 退出 2（`PRODUCTION_REFUSED`） |
| `statement` | 生产声明的原话，报告第 2 节原样记录；没有写 `null` |
| `allowDevDbWrite` | 「是否允许在本机开发库做写类」的回答，见下 |

**开发库写类这一问独立于两问**：目标读到的库是非测试库 / 未知时才需要问（测试库本来就是 `write`）。该问哪个由脚本按目标与库判定（`askAuthorization` / `askEnvironmentType` / `askDevDbWrite` 三个标记）；该问而没问就跑 `target`，会被门拦（退出 2）——按 `code` 补问、写授权文件、重跑。答「允许」才 `true`——放开后写类仍只打 `SEC_` 一次性对象、锁号类只用一次性账号、主动扫描器仍只在隔离环境。用户不在场（子代理等）→ 保持 `false`，写类不做。

**授权按轮**：每个 `runId` 一份 `scope.json`，不跨轮复用——`runId` 变了就重问、重跑 `target`。

**脚本硬校验**：会发包的子命令（`baseline` / `probe`，接入后的 `scan` 同）先过 `requireScope`；被拦时退出码 2、stdout 输出 `{ code, message, … }`：

| `code` | 含义 | 怎么办 |
|---|---|---|
| `SCOPE_MISSING` | 本轮没有 `scope.json` | 先跑 `target` |
| `NOT_AUTHORIZED` | 非回环目标没有本轮授权 | 问两问、写授权文件、重跑 `target` |
| `PRODUCTION_REFUSED` | 生产环境没有明确声明 | 拿到声明，或换目标 |
| `MODE_INSUFFICIENT` | 模式不够——只读模式下发了没声明只读语义的非 GET 请求 | 只读语义的请求加 `--read-only` 重发；真是写请求 → 回到 `target` 补「开发库写类」一问，生产只读模式无解 |
| `SCOPE_INVALID` | `scope.json` 被手改过——脚本用同样的输入重算模式，与文件里的不一致 | 不手改；重跑 `target` |
| `TARGET_NOT_ALLOWED` | 请求的 origin 不是 `scope.target.url` 的 origin | 只打本轮目标；别的地址另起一轮 |

`deps` 不碰实例、不向目标发包，不过这道门。

`scope.json` 无凭据；核心是五段：`target`（地址、来源、环境模式、`tier`、是否经转发 / 代理）、`database`（库名是否已知、是否测试库）、`authorization`（两问的回答、开发库写类、生产声明）、`accounts`（别名与来源）、`mode`（另有 `version` / `runId` / `projectRoot` / `createdAt` / `credentialsFile` 几个脚本字段）。

## 5. 模式矩阵

`scope.mode` 三种：`write` / `readonly` / `production-readonly`。下表是「目标 × 库 × 环境」→ 模式与允许的探测类；表里没有的组合不存在。

| 目标 | 库 | 环境 | 要问什么 | 模式 | 只读类 | 写类 | 锁号类 | 主动扫描器 |
|---|---|---|---|---|---|---|---|---|
| 回环直连 | 测试库 | — | 不问 | `write` | 允许 | 允许，只打 `SEC_` 一次性对象 | 只用一次性账号 | 仅隔离测试库 |
| 回环直连 | 非测试库 / 未知 | — | 问「开发库写类」 | 默认 `readonly`，答允许后 `write` | 允许 | 默认不做；允许后同上 | 默认不做；允许后只用一次性账号 | 不跑 |
| 非回环 | 测试库 | 测试 / 预发 | 两问 | 授权后 `write` | 允许 | 允许，只打 `SEC_` 一次性对象 | 只用一次性账号 | 默认不跑 |
| 非回环 | 非测试库 / 未知 | 测试 / 预发 | 两问 + 问「开发库写类」 | 默认 `readonly`，答允许后 `write` | 允许 | 默认不做；允许后同上 | 默认不做；允许后只用一次性账号 | 不跑 |
| 任意 | 任意 | 生产 | 两问 + 明确声明 | 默认拒绝；声明后 `production-readonly` | 只读基线与静态配置核对 | 禁止 | 禁止 | 禁止 |

- 只读类 = 只读基线（[baseline](baseline.md)）、只读越权（详情 / 导出 / 列表筛选；其中的 POST 端点经 `probe … --read-only` 发，见第 7 节）、只读边界；写类 = 更新 / 删除 / 批量 / 批量赋值 / 状态机 / 竞态；锁号类 = 试账号锁定。
- `production-readonly` 禁止主动扫描与任何写类载荷；基线里只有 B05 收窄（只发畸形 JSON）。
- 依赖漏洞扫描（`deps`）不碰实例，任何模式都可跑。扫描器在哪种环境、用什么参数见 `scanners.md`。

## 6. 账号与 `--credentials-file`

- **来源**：有底座的隔离环境用底座夹具账号（须跨部门）；否则向用户要。不替用户编凭据、不回显、不试默认口令。
- **数量**：两个各带数据的账号——甲（`A`）、乙（`B`），**分属不同部门**且数据范围为「本部门」（框架按部门过滤，同部门的 200 是合法结果，会误报）；可选一个低权限账号（`low`）。只给一个 → 水平越权标「未执行」（结论 P1）；没有低权限账号 → 垂直越权标「未执行」（有底座且同目标、同代码版本时可引用横扫结果）。
- **账号要能用**：已完成初始改密（带需改密标记的令牌除白名单端点外都是 403，见 `be-auth`「需改密令牌服务端强制」）；每人对得上至少一条自己创建的数据。
- **文件格式**（JSON；由用户写在本机，不放进运行目录与交付文档）：

```json
{
  "loginPath": "/api/manager/auth/public-login",
  "accounts": {
    "A": { "userName": "<占位符>", "password": "<占位符>" },
    "B": { "userName": "<占位符>", "password": "<占位符>" },
    "low": { "userName": "<占位符>", "password": "<占位符>" }
  }
}
```

`loginPath` 可省（默认管理端 `public-login`），非 ThirdNet 目标按它的登录端点填；`low` 可省。令牌由脚本登录后只存内存，AI 只用 `--as A|B|low` 指定身份——令牌不进命令行、不进上下文、不进审计日志。不反复试登录：连续失败会锁号（阈值见 `be-auth` 的 auth-endpoints「IAccountValidator 与 ICheckClient」）。`scope.json` 里只记账号别名与来源。

## 7. 数据守则细则与进程收尾

**写类探测**

- 本轮新建的一次性对象，可读的名称字段一律以 `SEC_` 开头（后面可带 `runId` 便于辨认）。每个新建请求带 `--created`，这条请求（方法、路径、时间）追加进 `created.json`——更新 / 删除 / 批量 / 批量赋值 / 状态机 / 竞态都只打这些对象；已存在的对象只做只读探测（详情 / 导出 / 列表筛选）。
- 写请求的请求体也要「成功也无害」：只含 `SEC_` 对象的 ID 与可还原的字段值——不假设「服务器会拒绝」（铁律 4）。
- `probe` 的三道闸：模式（**按只读语义、不按方法**——非 `write` 模式下，非 GET 且非登录的请求要带 `--read-only` 声明「只读语义」才放行，否则 `MODE_INSUFFICIENT`（`production-readonly` 下声明也不放行，非 GET 一律拦）；铁律 4 允许只读模式下做只读越权，详情 / 导出 / 列表很多是 POST；声明记进审计条目）、目标白名单（origin 必须等于本轮目标的 origin）、审计（每条外发请求脱敏后追加进 `audit.jsonl`）。**声明是承诺**：`--read-only` 只给真的不改数据的请求；写类请求不带它去绕闸——绕过去就是违反铁律 4。
- 锁号类只用本轮新建的一次性账号去试，不碰真实账号。

**残留与 `cleanup`**

- `cleanup` 按 `created.json` 记录的对象 ID 调删除接口，再按 `pids/` 的 PID 文件收进程、停容器、删原始扫描产物与含令牌的文件。
- 清不掉的残留按固定种类列出：操作日志（OperLog）/ 审计日志、软删除行、上传文件、缓存键——`cleanup.md` 逐类写「无」或说明；只读模式下数据不删（记「只读模式不删」）。
- **只在隔离测试库上才宣称「干净」**；开发库、共享库上的残留如实列出，由用户决定要不要手工清。

**被测实例谁起、进程谁收**（铁律 7）

- 本技能不代起被测实例：只探活，探不到给指引（让用户自己 `dotnet run` / `npm run dev`）并列出从配置探到的端口。
- 例外：Admin 解决方案根带 `e2e/` 且底座带小程序一键部署能力（`e2e/package.json` 有 `mp:doctor` / `deploy` 脚本）时，可用底座编排器的 `deploy --mp-runtime h5`（或已装微信开发者工具）起隔离环境——它是「一键部署」，不是通用的起环境入口。
- 自己起的进程自己收：ZAP 容器（`sec-<runId>`）、nuclei、探针进程的 PID 记进 `pids/` 下带时间戳的唯一文件（同 `flow-test` 铁律 11 的做法）；结束按 PID 文件逐个核对，再按脚本名过滤命令行列一遍，确认没有残留。
