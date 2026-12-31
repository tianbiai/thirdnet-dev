# 自动基线探针与依赖漏洞（baseline）

入口「自动基线探针」表是概览；本文件是 `baseline` / `deps` 两个子命令与 `sec-baseline-probes.mjs` / `sec-deps.mjs` 的判定口径——每条探针怎么发、怎么判、默认级别、是否计入结论、环境标注、常见误报。判定函数是纯函数：输入响应，输出 `{ id, hit, level, title, evidence, needsDeployRecheck, note }`；单测给正反例。

## 共同口径

- **命中**：`hit: true` 且有级别 → 写进 `baseline.json` 并追加到 `findings.json`（`source: 'baseline'`、`status: 'finding'`、`verified: true`——基线的请求 / 响应本身就是复现证据）；级别仍是候选，见下。
- **加固建议**：`hit: true` 但 `level: null`——不算发现、不计入结论，只在 `baseline.md` 的建议栏与报告第 7 节列一行。
- **默认级别都是候选**：类型键见各探针，级别查 [report-format](report-format.md) 的映射表；复现验证后定性。
- **未执行**：请求抛错、超时、目标不响应 → 该探针记「未执行 + 原因」（`notDone`），覆盖矩阵 `not_done`，结论 P1；不记通过、不删候选。
- **令牌**：基线请求一律不带令牌，B06 的「篡改载荷」与 B07 例外（要甲的账号）。全部经脚本发出，限速与超时固定。
- **端点从哪来**：Admin 解决方案根带 `e2e/` 时取 `e2e/business/permission-matrix.mjs`（`parsePermissionRows`：`method` / `path` / `kind`，`anonymous` 行标出来），并上 `--endpoints-file`（JSON 数组，同形状）；都没有时 B05 / B06 无端点可选 → 记未执行。
- **只读模式下的写请求**：`readonly` / `production-readonly` 下，B05 / B06 只打只读语义的端点（查询 / 列表 / 详情 / 导出）——写端点不假设「服务器会拒绝」（铁律 4）。
- **覆盖矩阵落点**：B01–B05 → A05，B06 → A01，B07 / B08 → A02，D01 → A06；B08 对回环目标 `n/a`，离线或命令不可用 `not_done`。

## B01 安全响应头

- **请求**：取两个响应的头——一个 HTML / 文档响应（`/help/index.html`，或前端目标的入口页；都没有 → HTML 部分记「不适用」），一个 JSON 响应（任一接口）。只看响应头。
- **判定**（按响应类型分两套）：
  - 任意响应：缺 `X-Content-Type-Options: nosniff` → 命中；`Server` / `X-Powered-By` 带版本号 → 命中（类型键 `version-disclosure`）；只有产品名、没有版本号 → 不算，记加固建议。
  - HTML / 文档响应另查：`X-Frame-Options` 或 CSP 的 `frame-ancestors`（有其一即可）、`Referrer-Policy`、`Content-Security-Policy`——缺任一 → 命中（类型键 `missing-header`）。
  - JSON / 纯数据响应不要求 CSP、`X-Frame-Options`、`Referrer-Policy`：缺了只记加固建议。
  - 同一响应缺多个头记一条发现，证据里列全。
- **默认级别 / 计入结论**：Minor；计入。
- **环境标注**：本机没有反向代理，生产由网关 / 代理加的头这里测不出——命中项 `needsDeployRecheck: true`，报告标「需部署后复核」。
- **常见误报**：JSON 接口缺 CSP / `X-Frame-Options`（设计如此）；有 CSP `frame-ancestors` 没 `X-Frame-Options`（合格，二选一）；前端 dev server 的响应头（由 dev server 决定，不代表部署形态——标「需部署后复核」）；`X-Powered-By` 只有产品名。

## B02 HTTP 方法

- **请求**：对目标根路径（或任一已知端点）发一次 `OPTIONS`，读 `Allow`；再发一次 `TRACE`，请求头里带一个可识别的标记（如 `X-SEC-Marker: <随机串>`）。
- **判定**：`TRACE` 返回 2xx 且正文 / 响应头回显了请求内容（能找到标记）→ 命中（类型键 `trace-enabled`）；`TRACE` 被 405 / 404 / 501 拒绝 → 不命中，即使 `Allow` 里列了它（记加固建议：从 `Allow` 里去掉）。`OPTIONS` 的 `Allow` 只记进攻击面清单，不判。
- **默认级别 / 计入结论**：Minor；计入。
- **环境标注**：经网关部署时 TRACE 通常到不了应用——命中项注明「直连应用测得；经网关是否可达需部署后复核」。
- **常见误报**：`OPTIONS` 2xx 是正常的预检响应；返回的是通用错误页而不是请求本身的回显；框架 / 代理把 TRACE 改写成 GET 返回入口页（回显的不是请求）。

## B03 CORS

- **请求**：对一个带 CORS 响应头的端点（受保护的 GET 即可，401 也带头）发两次 GET，各带 `Origin`：① 本轮随机生成、不可能在白名单里的源（`http://<随机串>.example`）；② 字面 `null`。读 `Access-Control-Allow-Origin` 与 `Access-Control-Allow-Credentials`。
- **判定**：`Allow-Origin` 原样回显了任意源或 `null`（无论是否带凭据）→ 命中；`Allow-Origin: *` 且 `Allow-Credentials: true` → 命中；`Allow-Origin: *` 且不带凭据 → 不算发现，记加固建议；`Allow-Origin` 是固定源、不随请求变 → 不命中。类型键 `cors-reflection`。
- **默认级别 / 计入结论**：Major（候选）；计入。
- **环境标注**：无。
- **常见误报**（含复现时怎么定性）：
  - 框架走 Bearer 头、不走 Cookie：攻击页拿不到受害者的令牌，回显源真正暴露的往往只是匿名可达的数据——复现时若确认只能跨域读到匿名响应，按「信息泄露类」降为 Minor 并写明理由；发现 Cookie 认证的端点才测 CSRF，那种端点上的回显保持 Major。
  - `*` + 凭据的组合浏览器本身会拒绝，实际不可利用，但配置自相矛盾——按发现报，复现后可定 Minor。
- **已知局限**：只验「任意源」与 `null` 两种，不验后缀 / 前缀匹配的缺陷（如 `evil-<域名>` 冒充白名单域）——AI 清单探测阶段对域名类规则补测；预检请求（`Access-Control-Allow-Methods` / `-Headers`）不判。

## B04 暴露面

- **请求**：逐个 GET 固定路径表：`/help/index.html`、`/help/{分组名}/swagger.json`（分组名 = `HelpPage:Versions` 的键：admin 与业务版本组，从配置读，默认先试 `admin`）、`/openapi`、`/metrics`、`/health`、`/debug`、`/.env`、`/trace`。记状态码与内容类型；`/health` 另看正文。
- **判定**：路径可达（2xx，或 3xx 后落到 2xx）→ 命中（类型键 `exposure`）；`/health` 只有正文带细节（依赖清单、组件版本、连接信息、机器名）才命中，单纯 200 的存活探针不算；返回 401 / 403 → 不算公开可达，记进攻击面清单「需认证」。`/.env`、`/debug`、`/trace`、`/metrics` 可达不因 Development 豁免。多个路径命中记一条发现，证据里列全路径。
- **默认级别 / 计入结论**：Minor；计入。
- **环境标注**：Development 下帮助页 / OpenAPI 可达属预期——命中项 `environmentNote` 写「生产须关闭，核对配置」，同时 `needsDeployRecheck: true`；目标本身是预发 / 生产环境时可达就不是环境标注能了的，按发现报、建议立即关闭。
- **常见误报**：前端 dev server 对未知路径回退到入口页（200、`text/html`、正文是 SPA 入口）——不算可达，前端目标上只认 `/api/**` 代理到的响应；分组名猜错得到 404 不代表没暴露，以配置为准。

## B05 报错信息泄露

- **请求**：挑一个只读语义的已知端点（查询 / 列表 / 详情），发三种畸形输入：① 畸形 JSON（截断的 `{"a":`）；② 超长值（远超字段上限的字符串）；③ 错类型（数字字段给对象 / 数组、标量给嵌套结构）。`production-readonly` 下只发 ①——它在模型绑定前就被拦下，到不了业务代码；`readonly` 下三种都可以发。
- **判定**：响应 5xx 且正文含任一 → 命中（类型键 `info-leak`）：堆栈帧（`at …(…): line N`、`Exception` 字样）、源码路径（`.cs:行号`、绝对路径）、SQL 语句（`SELECT … FROM` 等）、数据库驱动名 / 版本号。4xx 的校验提示（带字段名、错误消息）不算。
- **默认级别 / 计入结论**：Minor；计入。
- **环境标注**：Development 下报错带堆栈属预期——`environmentNote`「生产须关闭，核对配置」，`needsDeployRecheck: true`。
- **常见误报**：400 / 415 的参数校验正文；404 路由不存在；自定义错误处理返回的业务错误码 + 消息（不含技术细节）；畸形 JSON 被框架拦成 400——这不算数，要换「合法但错类型」再试，错类型才走得到业务代码。

## B06 认证基础

- **请求**：抽 3 个受保护端点（`kind` 不是 `anonymous`，以管理端 Bearer 令牌保护的为主：`permission` / `login` / `bare`；只读模式下只抽只读语义的），每个发五种变体，记状态码：
  1. 无令牌（不带 `Authorization`）；
  2. 篡改载荷——拿甲的真令牌改掉载荷段里的一两个字符、签名不动（需要账号）；
  3. `alg=none`——头部 `{"alg":"none"}` + 任意载荷 + 空签名；
  4. 错误方案——`Authorization: Basic <无效凭据>`、`Authorization: Bearer sk-<无效值>`（冒充 API Key）；
  5. 乱码——`Bearer <随机串>`、三段式但签名是乱的。

  写端点只在 `write` 模式下抽，且请求体为空或必填项全缺——鉴权万一失效也过不了参数校验，不会落库。没有账号时变体 2 记未执行，其余四种照发（都不需要真令牌）。
- **判定**：任一变体的响应不是 401 → 命中（类型键 `auth-bypass`）。403 / 404 也算命中，进候选后复现时定性。
- **默认级别 / 计入结论**：Critical（候选）；计入。
- **环境标注**：无。
- **常见误报**（含复现时怎么定性）：403 / 404 的拒绝（策略拒绝、终端隔离）——复现时确认响应体没有数据、写操作没有生效 → 归「已排除：拒绝但状态码不是 401」，在报告「已排除的告警」里留一行；HTTP 200 但正文是「未登录」的业务码——看实际有没有拿到数据；小程序令牌打管理端端点 403、API Key 打只收管理端令牌的端点 401，是设计行为（`be-auth`「四种组合与 401 / 403」）。
- **不测的**：「过期令牌」——没有签名密钥造不出，覆盖矩阵写明。有底座项目的权限矩阵横扫结果只在同目标、同代码版本时可以引用，否则重测。

## B07 敏感字段

- **请求**（查哪些响应）：登录响应、当前用户信息、一个列表、一个详情——四个响应的正文，递归遍历全部键名（含嵌套对象与数组）。除登录响应外都要甲的令牌。没有账号 → 登录之外的三个响应拿不到，记「未执行：没有账号」。
- **判定**：键名**精确等于**清单之一 → 命中（类型键 `info-leak`）：`password`、`password_hash`、`passwordHash`、`pwd`、`pwd_hash`、`salt`（复用底座 `SEC-AUTH-005` 的精确清单，不做子串匹配）。白名单（登录响应的预期键，不算）：`access_token`、`refresh_token`、`must_change_password`。
- **默认级别 / 计入结论**：Minor（候选）；计入。
- **环境标注**：无。
- **常见误报**（含复现时怎么定性）：清单键的值为空（`null` / 空串）——说明序列化没裁掉这个字段，但没泄露材料，复现后归加固建议；`password_policy`、`hasPassword` 这类含子串的键名不算；改密端点**请求**里的 `password` 不查（只查响应）；响应不是 JSON（导出文件）→ 该项记「未查（非 JSON）」，导出文件的敏感列归 AI 清单探测的「敏感信息」。复现时看值：口令哈希 / 盐有值 → 与 `flow-review`「`View` 含 `password_hash`」那条静态检查同级（Critical）；值为空 → 加固建议。

## B08 HTTPS

- **请求**：仅非回环目标（`tier: remote`）：把目标地址换成同主机的 `http://` 发一次 GET，看是否 301 / 302 / 307 / 308 跳到 `https://`，跟随一次确认落地页是 HTTPS。回环目标不发。
- **判定**：不跳（200，或跳到别的 `http://` 地址）→ 命中；跳了 → 不命中。HTTP 端口没监听（连接被拒）→ 不适用（没有明文入口）；超时或其它网络错误 → 未执行。类型键 `https-redirect`（映射表里没有这一项，按候选级别定）。
- **默认级别 / 计入结论**：Minor（测试环境不跳记低级别）；计入。
- **环境标注**：回环目标「不适用」（覆盖矩阵 `n/a`）——本机没有 TLS。
- **常见误报**：目标本来就是 `https://` 且不提供 HTTP；跳转到别的域（SSO 域）——只要落地是 HTTPS 就算跳了。

## D01 依赖漏洞

**请求**——`deps <项目根> --run-id <id>`：不碰实例、不需要 scope，任何模式都可跑。找依赖文件时跳过 `node_modules` / `bin` / `obj`；每个锁文件、每个工程各跑一次：

| 命令 | 说明 |
|---|---|
| `npm audit --json`（跑两次：全量、`--omit=dev`） | 区分 prod / dev：只出现在全量结果里的是 dev-only；**有发现时退出码 1 不算错误**，按成功解析 |
| `dotnet package list <工程> --format json --vulnerable --include-transitive` | .NET 10 的新命令；参数以实施时 `-h` 为准；只读工程文件，不还原、不构建 |

- **判定**（分诊）：
  - prod 依赖的 high / critical → 候选发现（类型键 `dep-high` / `dep-critical`，`verified: false`、`status: 'unconfirmed'`，先进「未确认线索」）→ **可达性分诊**后定性：组件进了生产产物、漏洞代码路径能被请求触达 → 发现，定 Major；不可达 → 线索并写明依据；分不清 → 留在未确认线索（结论 P1）。
  - moderate / low、dev-only → 线索（`leads`），不进发现。
- **默认级别 / 计入结论**：候选 Major；分诊确认为发现后计入（Major → P0）。
- **环境标注**：生产镜像里的依赖以镜像内的锁文件为准——本仓库的锁文件与镜像不一致时（构建时重装）标「需部署后复核」。
- **未执行**：离线（取不到公告库）、`npm` / `dotnet` 不可用、输出不是预期的 JSON、没有锁文件 / 工程没有还原产物 → 该项记「未执行 + 原因」（`notRun`），覆盖矩阵 `not_done`；**「未执行」不是「无漏洞」**——0 发现只在命令真的跑完且解析成功时才成立。
- **常见误报**：dev-only 的构建工具 / lint / 测试框架告警；同一公告经多条传递依赖重复出现（按包 + 公告去重）；公告库滞后或已修复但锁文件没更新（看 `fixAvailable`）；`npm audit` 退出码 1。

## 不做自动探针的项

| 项 | 为什么不自动 | 改成什么 |
|---|---|---|
| 初始账号（原 B09，不设） | 隔离环境里种子管理员必然存在、必然是初始密码——每轮必报是噪音；共享 / 测试环境又不该由脚本去试登录（连续失败会锁号，见 `be-auth` 的 auth-endpoints「IAccountValidator 与 ICheckClient」） | **上线前手工核对项**：每个共享 / 测试 / 生产环境逐个核对——模板 / 种子管理员的初始密码已改、改密流程可用（底座密码策略流程已覆盖）、没有多余的闲置账号。报告第 2 节「未纳入项」写「初始账号：未自动探测，上线前手工核对」，不算通过 |

越权、注入、SSRF 等业务类探测不在基线里——归 [pentest-checklist](pentest-checklist.md)。
