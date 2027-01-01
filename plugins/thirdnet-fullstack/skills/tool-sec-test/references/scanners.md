# 扫描器的门、跑法、完成判定与排障（scanners）

第 4 步 `scan` 用：什么时候跑哪个、ZAP / nuclei 怎么跑、结果怎么判、出事怎么办。授权与模式只在入口铁律 1 / 4 与 [target-and-authorization](target-and-authorization.md)，级别映射只在 [report-format](report-format.md)；**扫描器的规则只在本文**——入口只说「什么时候跑、产物是什么」。口径落地在 `sec-zap.mjs` / `sec-nuclei.mjs` / `sec-scanner-adapters.mjs` / `sec-orchestrator.mjs`。

## 1. 什么时候跑哪个

环境 × 工具（授权与模式在铁律 1 / 4、破坏性边界在铁律 3）：

| 环境 | ZAP | nuclei |
|---|---|---|
| 隔离测试库（`isTest === true` 且非生产） | 接口扫描跑（含 `-S` 的场景也过门） | 跑，带 `-header` |
| 非测试库（含本机开发库、库名无从得知） | **不跑**：`ZAP 接口扫描只在隔离测试库环境跑（含 -S：导入会对每个写端点各发一次带令牌的请求）`（生产即使被标成测试库也不跑） | 跑，带 `-header` |
| 生产只读 | 不跑（隔离库门，见上行固定文案） | 照跑但**不带 `-header`**（不登录，防锁号），覆盖矩阵与报告记「未认证」 |

`detect` 状态 → `scan` 动作（按 want 顺序 zap → nuclei，每工具第一条命中即 skipped；文案照 `scanCommand` 原文）：

| 工具 | 状态 | 动作 / skipped 原因 |
|---|---|---|
| Docker | `ok` | 可起 ZAP 容器 |
| | `missing` / `daemon-down` | `Docker 不可用（<状态>）：本轮不跑 ZAP` |
| ZAP | `image` | 跑 |
| | `local` | `本机 ZAP 不在当前驱动的支持范围（只支持 Docker 镜像）：本轮不跑 ZAP` |
| | `missing` | `ZAP 未安装（Docker 里没有镜像）：本轮不跑 ZAP` |
| nuclei | `ok` | 跑（模板目录非空） |
| | `no-templates` | `nuclei 没有模板：本轮不跑 nuclei`（原因见第 8 节） |
| | `missing` | `nuclei 未安装：本轮不跑 nuclei` |

`--only` 只能收窄。**令牌只在有工具要跑时才登录一次**——都被门拦下就不登录。

来源：设计 §6.5「主动 vs 被动」、§4；门文案与顺序以 `scanCommand` 为准。

## 2. ZAP：守护进程 + REST

容器命令（与 `containerCommand` 一致；**不发布端口**——API 无鉴权，一律容器内 `docker exec <容器> curl http://127.0.0.1:8090/JSON/...`）：

```
docker run -d --name sec-<runId> [--network host] -v <运行目录>/zap-mount:/zap/wrk:rw ghcr.io/zaproxy/zaproxy:stable zap.sh -daemon -host <0.0.0.0 | 127.0.0.1> -port 8090 -config api.disablekey=true -config api.addrs.addr.name=.* -config api.addrs.addr.regex=true -config api.file.check=false -silent
```

- 无 `-p`、只挂 `zap-mount/` 子目录（scope、凭据、审计不进容器）。Docker Desktop 绑 `0.0.0.0`（容器内没有 `-p` 到不了外面）；Linux `--network host` 时只绑 `127.0.0.1`（无鉴权的 API 不落宿主网卡）。

十步序列（有表单参数时**全部参数放 POST 体**——查询串与体混用会丢体）：

| 步 | REST 调用 | 要点与坑 |
|---|---|---|
| 1 就位 | —（写文件） | `repl.txt`（= `Bearer <令牌>`）与 `context.xml` 起容器前落挂载目录 |
| 2 起容器 | — | 失败按未完成（「容器起不来：…」），收尾照常 |
| 3 等绪 | `core/view/version/` | 每 2 s 轮询；启动期连接拒绝是预期，继续轮 |
| 4 Replacer | `replacer/action/addRule/` → `replacer/view/rules/` | 令牌经 `replacement=@repl.txt` 由容器读文件（不进命令行）；按 description 核对在列表里 |
| 5 导入 context | `context/action/importContext/` | include / exclude 正则在导入前已写进文件（第 3、4 节） |
| 6 导入接口定义 | `openapi/action/importUrl/` → 每 5 s 轮询 `core/view/urls/` | **异步**：计数连续两次相同且 > 0 视稳定；导入 0 个 → 未完成，跳过策略与扫描，照常取证 |
| 7 策略 | `addScanPolicy`（裸建）→ `disableAllScanners` → `enableScanners(ids=…)` → 逐条设阈值 / 强度 → `view/scanners` 验证（都在 `ascan/` 下） | 2.17.1 **没有** `setScannerEnabled`（回 `bad_action`）；`addScanPolicy` 带阈值参数回 `does_not_exist`；验证步的启用 id 集与规则集不等 → 策略失败 |
| 8 扫描 | `ascan/action/scan/?url=<容器内 origin>&recurse=true&inScopeOnly=true&scanPolicyName=<策略>` → 每 5 s 轮询 `ascan/view/status/` | status 到 100 才算扫完；到点没到 100 按未完成（reason 带进度） |
| 9 取证 | `core/view/urls/`（覆盖率）、`alerts/` 与 `messages/`（分页 1000 / 500） | alerts 每条只留十一个取证键；messages 对象**没有** method / url / 状态码字段——从 requestHeader / responseHeader 首行解析，状态 0 是站点树节点（不计请求）；`jsonreport` 回 `no_implementor` |
| 10 收尾 | — | 先落 `zap-api.log`（REST 安全请求行 + 状态码，令牌项记 `<FROM-FILE>`）与 `zap.log` 再 `docker rm -f`——无论怎么走，顺序固定 |

除两个令牌载体（第 11 节）外，每个产物写前过令牌自查：命中就替换成 `<REDACTED>` 再脱敏一遍，次数记 `stats.redacted`。

真机实测（Task 7，守护进程 + REST、隔离测试库）：ZAP 起容器到 rm 22 条档 2m16s（扫描本体 78 s）、19 条档 1m56s（70 s）；导入 235 个 URL，历史 18,582 / 17,879 个请求（5xx 按状态列 91 / 94，全落在注入类目标），覆盖率 157/175 = 89.7%；两轮都把后端打出拒连窗口（约 22 s / 15 s，`Connection refused` 6,434 → 6,283 次，后端进程未重启、扫后自愈，`auth/info` 仍 200）——降级预案实测无效，见第 6 节。

来源：设计 §4（原型实测）、§6.5；步骤落地在 `runZapScan`。

## 3. 地址改写（容器怎么访问目标）

| 平台 | 回环目标 | 非回环目标 |
|---|---|---|
| Docker Desktop（win32 / darwin） | 改写成 `host.docker.internal`（镜像自带解析，不加 `--add-host`） | 原样（先过授权门） |
| Linux | 不改写，容器走 `--network host`（宿主回环就是容器回环），ZAP 只绑回环 | 原样 |

- context 的 include 正则必须写 `https?://<主机名>:<端口>.*`（带尾斜杠会让裸主机根不在 context 里，扫描直接 `url_not_in_context`）；exclude 正则同形（主机段 + 路径 + `.*`）。
- 前端 dev server 只绑 IPv6 回环时容器扫不到——**扫描目标是后端 API**。

来源：设计 §4、§6.5；落地在 `rewriteTargetForDocker` / `contextRegexes`。

## 4. 排除集合

- 默认三条（没有端点表也要有）：`/api/manager/auth/logout`、`/api/manager/auth/refresh`、`/api/manager/auth/reissue`——会注销 / 刷新会话的框架端点。
- 加上端点表 `destructive: true` 的行（按表序）；没给运维密钥时 `ops-secret` 行的路径也在排除里（只导入、不打）。路径里的 `{id}` 放宽成 `[^/]+`。
- **必须在导入接口定义之前写进 context 的 exclude**：导入本身就带令牌、对每个写端点各发一次请求（原型 6A-2 实测）；不先排除，扫描会用有效令牌打登出端点——把自己登出后整轮 401，而扫描照样「正常完成」（最危险的静默失败）。不先排除的配方对照留档仍在设计 §9 未验证；Task 7 落盘的是排除后的正向证据：两轮 `zap-history.txt` 里三条默认排除 0 次命中。

来源：设计 §4、§6.5；落地在 `DEFAULT_EXCLUDE` / `deriveExcludePaths`。

## 5. 认证与令牌

- 令牌只经文件进容器 / nuclei：`zap-mount/repl.txt`（挂载进容器，Replacer 的替换值）与 `hdr-nuclei.txt`（宿主侧，nuclei 的 `-header` 文件）。磁盘上没有第三个带令牌的文件。
- **不得经 `-config` / `-configfile` 传令牌**：值会原样回显进容器 stdout（`docker logs`）——泄漏通道；非敏感的键（API 开关）才用 `-config`。
- ZAP 的 API 无鉴权所以**不发布端口**（无 `-p`），一律 `docker exec` 打容器内回环地址。
- `scan` 只在有工具要跑时才登录一次；生产只读模式不登录（防锁号）——nuclei 照跑但不带 `-header`，覆盖矩阵与报告记「未认证」。

来源：设计 §4「认证机制」、§6.5；落地在 `writeReplacerFile` / `writeNucleiHeader` 与 `scanCommand` 的令牌段。

## 6. 规则集

默认 22 条 = `API-Minimal` 启用的 21 条 + `40012`（反射型 XSS，打包脚本默认策略报不出它）。名称 + id：`40018` SQL 注入、`7` RFI、`20019` External Redirect、`40009` SSI 注入、`90019` 代码注入、`90020` 命令注入、`90021` XPath 注入、`90023` XXE、`90034` Cloud Metadata、`90035` SSTI、`90036` SSTI（盲）、`0` 目录浏览、`40003` CRLF 注入、`40008` 参数篡改、`40042` Spring Actuator、`40044` Billion Laughs、`90017` XSLT 注入、`30001` Buffer Overflow、`30002` Format String Error、`90026` SOAP Action Spoofing、`90029` SOAP XML Injection（后四条名称为 Task 7 真机 `ascan/view/scanners/` 原样返回）。

- **降级预案实测无效（Task 7 真机，默认集保持 22 条）**：OAST 三条（`7` RFI / `20019` External Redirect / `90036` SSTI 盲）会向公网 OAST 服务发探测载荷（仅打隔离测试库，可接受，设计 §6.5）；实测去掉它们对拒连几乎无效（`Connection refused` 6,434 → 6,283 次，−2.3%，窗口约 22 s → 15 s）却丢 20019 的开放重定向覆盖——默认集不动；降负载时可经 `--zap-rules` 显式去掉这三条（仅限隔离测试库）。
- **全规则（52 条）不默认**：约 14 分钟、DOM XSS 逐节点起浏览器、把后端打出拒连（原型实测）。
- `--zap-rules <id,id,…>`：阳性对照只开 `40012` / `40018`；写错在起容器前就被取值校验拦下（只认数字列表）。
- 「21 + 1」的守护进程组合已实测（Task 7）：22 条档扫描本体 78 s / 18,582 请求、19 条档 70 s / 17,879 请求——完成判定四项与 XSS 对照在两档都过。

来源：设计 §4、§6.5；落地在 `DEFAULT_ZAP_RULES` / `OAST_ZAP_RULES` / `planZapPolicy`。

## 7. 完成判定与「未完成」

扫描 status 到 100 **且**四项全过才算完成（`assessZapRun`）：

| 项 | 判定 | 不过说明什么 |
|---|---|---|
| a 排除端点 | 在历史里 0 次请求 | 扫描把自己登出了 |
| b 受保护端点 | 每个都有 200 | 令牌没带上或会话被扫掉 |
| c 401 分布 | 只落在「预期要别的凭据」的端点（默认表：小程序态、登录、公开刷新、运维密钥组；加端点表里相应 kind 的行） | 凭据被扫描打掉了 |
| d 覆盖率 | 端点表 covered / rows ≥ 80%（没有端点表视为通过） | 接口没扫到（swagger 没导入等） |

- 任一项不过 / 超时 / 容器起不来 / 导入 0 个 URL → `'incomplete'`，reason 写明哪一项（第一个失败点优先，根因不被覆盖）；REST 步骤抛错 → `'failed'`。
- **退出码、HTTP 状态都不代表令牌全程有效**——判定前看排除端点计数与 401 分布。
- **未完成 ≠ 无发现**：告警照取、候选照出；`report` 按 P1「未完成」算（[report-format](report-format.md) 第 2 节），不写成「扫描完成、0 发现」。

来源：设计 §6.5；落地在 `assessZapRun` / `EXPECTED_401` / `expected401For`。

## 8. nuclei

命令（与 `nucleiArgs` 一致；参数名按 3.11.1 的 help）：

```
nuclei -u <目标> -severity critical,high,medium -etags dos,local,fuzz,bruteforce,txt-service -ni -duc -rl 50 -c 5 -mt <分钟>m -jsonl -omit-raw -redact Authorization -nc -o <运行目录>/nuclei.jsonl -stats -si 60 [-header <运行目录>/hdr-nuclei.txt]
```

- 目标是 `localhost` 时**必须改写成 `127.0.0.1`**（`nucleiTargetUrl`，实现在 `nucleiArgs` 的 `-u`）：3.11.1 的 Go 解析器解不出 hosts 文件里被注释掉的 `localhost`（Windows 默认如此），目标被打上「unresponsive permanently」后**全部模板跳过、3 秒「正常完成」0 发现**（stderr：`Skipped localhost:<端口> … no address found for host`）；curl / 浏览器不受影响。
- `-severity critical,high,medium`：只报中危及以上，低危不进扫描器候选。`-etags` 五标签：铁律 3 的侵入性类别不跑（7,343 个生效模板来自 14,955 个文件）。
- `-ni`：关 OAST（默认把探测载荷发往公网 OAST 服务）；`-duc`：关更新检查（不带时每次外连一次）。
- `-rl 50 -c 5`：限速与并发（实测 rps 58–78，高于 `-rl 50`——不是硬上限）。限速是 `-rl` **不是 `-r`**（`-r` 是 DNS 解析器文件）。
- `-mt <分钟>m`：到点**不会**自动终止（3.11.1 真机实测：`-mt 1m` 两轮都跑满全程——技能编排一轮被 3 分钟 capture 上限杀掉时 percent 52；分离进程一轮跑满 5m06s、percent 100），stderr 也**没有**任何到点提示原文。真正的到点是编排器的 capture 上限（`-mt` + 2 分钟，reason「超时：N 分钟仍未退出」）；到点按未完成。
- `-jsonl -omit-raw -redact Authorization`：发现逐行 JSON 写进 `-o`；`-irr`（请求 / 响应原文进输出）默认 true、原文里有令牌，**必须关**；`-redact` 再抹一层。
- `-header <文件>`：令牌只以文件路径进命令行（一行 `Authorization: Bearer …`）；实现里它在参数表末尾（`-stats -si 60` 之后）。
- `-stats -si 60`：统计 JSON 行在 **stderr 侧**（stdout 无），数字键是**字符串形态**（如 `"requests":"17873"`、`"percent":"100"`）；不足 60 秒只有结束时的一行终值（键 `duration / errors / hosts / matched / percent / requests / rps / startedAt / templates / total`）；**末条 `percent` 不到 100 也按未完成**。默认在 `127.0.0.1:9092` 开指标端口（只绑回环、退出即关）。
- 不存在就退出码 2 的参数别用：`-json`、`-sar`、`-safe`、`-dry-run`、`-headers-file`；`-nt` 是「只跑新模板」不要传。启动横幅原文：`[INF] Nuclei Engine Version: v3.11.1`（stderr 侧），`stats.version` 从本轮输出取（真机两轮都取到 3.11.1）。
- 模板目录按 `nuclei/.templates-config.json` 的 `nuclei-templates-directory`（回退 `<home>/nuclei-templates`）；更新要访问 GitHub，可能被拦。**目录为空时 nuclei 会自己联网装模板（约 280 秒）**——所以 `detect` 判 `no-templates` 就不跑，这道门是唯一防线。
- **模板会探目标主机的其它端口**（实测）——「只打目标端口」不是 nuclei 保证的；只打 `-u` 这一个地址，不做子域发现。
- 7,343 个生效模板在 `-rl 50 -c 5` 下 5m09s、17,873 个请求（Task 7 实测）；**0 发现不等于没漏洞**——nuclei 只认已知模板。

来源：设计 §4、§6.5；落地在 `nucleiTargetUrl` / `nucleiArgs` / `runNuclei`。

## 9. 候选怎么处理

统一形状（`ScannerCandidate`，`toFinding` 转成 Finding 追加进 `findings.json`）：

```
{ id, source: 'zap'|'nuclei', category, title, endpoint, evidence, confidence, rawSeverity }
```

- id：`zap:<pluginId>:<路径>:<参数>` / `nuclei:<模板 id>:<路径>`；endpoint 取 URL 路径；evidence 截 400 字符。
- **全部以「未确认线索」进 `findings.json`**（`unconfirmed`、`verified: false`），交 AI 复现、定级（铁律 6）；复现不了的不进「发现」。
- 候选级别按 [report-format](report-format.md) 第 1 节的两张表取——类型键对得上按类型键，对不上按原始级别；**ZAP 置信度 Low 直接留在线索**。
- **`SQL Injection`（40018）confidence Medium 且落在参数校验严格的端点 → 先复现再报**（原型：导入占位值 `John Doe` 引起的疑似误报，复现时四次响应体相同）。
- 覆盖矩阵里扫描器那一行标「ZAP 规则、未人工复核」。

来源：设计 §6.5「统一候选清单」；级别映射只在 [report-format](report-format.md) 第 1 节；落地在 `parseZapAlerts` / `parseNucleiJsonl` / `toFinding`。

## 10. 已知局限

- **路径段 SQL 注入不报**：ZAP 把路径里的空格编码成 `+`、ASP.NET Core 路由不解码，载荷全 500 无从判定——阳性对照必须用**查询参数注入 + 预置数据**。
- **`-S` 不是只读**：导入仍对每个写端点各发一次带令牌的请求（占位值）——这就是接口扫描（含 `-S`）只在隔离测试库跑的原因。
- 只导入框架的 swagger 分组 `/help/1.0/swagger.json`；其它分组不自动导入，覆盖率按端点表核对。
- 本机 ZAP 不支持（只支持 Docker 镜像，第 1 节）。
- 守护进程下 HTML 报告**可得**（Task 7 实测：`OTHER/core/other/htmlreport/` 回 200，空站点也有 17.9 KB）——取证仍只用 alerts + messages（告警的权威证据），HTML 报告不进 v1 产物。

来源：设计 §4「扫描器事实」、§6.5「原型验收」。

## 11. 清理

- 两个令牌载体（第 5 节）都落在 `repl*` / `hdr*` 通配里：`zap-mount/repl.txt`、`hdr-nuclei.txt`。
- `cleanup` 清：`sec-<runId>` 容器、`pids/` 进程、`created.json` 记录的 `SEC_` 对象、原始产物与令牌载体（`context*` / `zap-alerts*` / `zap-history*` / `nuclei*` / `token*` / `hdr*` / `repl*` 通配，含 `zap-mount/` 子目录一层）；清不掉的按固定种类列残留；**只在隔离测试库上才宣称「干净」**。
- 归档编排器 / 工具的标准输出前先滤掉凭据行（原型教训：`deploy` 的标准输出带测试账号口令）。

来源：设计 §6.5「原始产物清理」、[target-and-authorization](target-and-authorization.md) 第 7 节；落地在 `sec-cleanup.mjs`。

## 12. 排障表

| 症状 | 原因 | 处理 |
|---|---|---|
| `url_not_in_context` | include 正则写法不对（带尾斜杠 → 裸主机根不在 context） | 第 3 节的写法 |
| `missing_parameter` | 查询串与 POST 体混用（体被丢） | 全部参数放体 |
| `bad_action` | 用了不存在的 action（如 `setScannerEnabled`，2.17.1 没有） | 按「裸建 → 全禁 → 开指定 → 逐条阈值」建策略 |
| `does_not_exist` | `addScanPolicy` 带了阈值 / 强度参数 | 只能裸建，阈值与强度逐条另设 |
| `no_implementor` | 守护进程下调 `jsonreport` | 取证用 alerts + messages |
| 容器连不上宿主目标 | 未改写 `host.docker.internal` / Linux 忘了 `--network host` / 目标只绑 IPv6 回环 | 第 3 节；确认扫描目标是后端 API |
| nuclei 数秒「正常完成」0 发现 | 目标是 `localhost`：Go 解析器解不出 hosts 注释掉的 localhost，目标被标「unresponsive permanently」全模板跳过（stderr 有 `Skipped … unresponsive permanently`） | `-u` 用 `127.0.0.1`（实现已自动改写，第 8 节） |
| 导入计数停在 0 | swagger 地址不对或没就绪 | 核对分组地址；按未完成处理但照常取证 |
| 整轮 401 | 令牌被扫描自己作废（排除集合没先写）或登录失败 | 核对排除端点在历史 0 次、401 分布（第 4、7 节） |
| 扫描进度卡住 | 目标慢或策略重 | 看 `zap.log`；到点按未完成（reason 带进度） |

来源：设计 §4；错误分级落地在 `zapApi` / `zapCall`。
