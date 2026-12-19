# 生产构建产物冒烟与页面冒烟判定（阶段 2、阶段 4）

> 何时读：补页面用例时（第 2 节的判定标准）；一轮 `report` 之后（第 3、4 节：在构建产物上验证）；
> 归因「构建产物上红、dev server 上绿」的失败时（第 5 节）；改过 `vite.config.ts` 或 Mock 实现时（第 6 节的反例）。

## 1. dev-mode 全绿不代表生产构建可用

TS 通道的默认 E2E 跑在底座起的 Vite dev server 上。下面这些逻辑只在 `vite build` 时才执行，dev server 一条都不跑：

| build-only 逻辑 | 在哪 | dev server 上的表现 |
|---|---|---|
| Mock 数据剥离 | `vite.config.ts` 的 `mockDataStripPlugin`——Admin 模板与小程序模板都带：`vite build` 且 Mock 关闭时把 `/mock/data/**` 换成桩模块 | 插件不挂载，Mock 数据原样加载 |
| 条件编译与死代码消除 | `import.meta.env.MODE`、`MOCK_ENABLED` 守卫的分支、演示用的帮助文案 | 开发模式为真的分支照常执行 |
| 自定义 Vite / Rollup 插件 | 压缩、删演示文件、别名改写等 | 多数只在 `command === 'build'` 时挂载 |
| 分包 | `build.rollupOptions.output.manualChunks`、路由懒加载 | 页面模块由 dev server 现场编译、逐个加载，没有 chunk |
| 环境变量替换 | `define`、`.env.production`、生产 mode 下的 `import.meta.env.*` | 用的是开发模式的值 |

所以 **TS 通道按「前端有 build-only 逻辑」处理，不用逐项确认**——模板自带的 Mock 剥离与路由懒加载分包就已经是了。
只有前端确实没有任何构建期转换（纯静态页）才不适用。

漏检过一次的形态：模板升级把 Mock 剥离桩从 `[]` 换成 `{}`，某个 Mock API 模块顶层有 `let stored = [...mockList]`，
生产包里成了 `[...{}]`——用户打开该页面，chunk 一求值就抛 `TypeError: {} is not iterable`，白屏。而 E2E 全绿：

- dev server 上不跑剥离插件，这条路径根本没被执行；
- 部署环境的页面冒烟虽然进过这个页面，但只监听 `pageerror`、只看 URL 有没有被弹走、接口有没有 4xx、有没有错误提示。
  chunk 求值失败走的是 `console.error` 与 `unhandledrejection`，`pageerror` 没触发；白屏时 `body` 是空的，也没有断言拦。

两处都要补：**页面冒烟的判定标准**（第 2 节，两条通道通用）与**在构建产物上真的跑一遍**（第 3、4 节）。

## 2. 页面冒烟判定标准（两条通道通用）

页面冒烟 = 「打开一个页面，确认它真的能用」。凡是这类检查——逐页冒烟用例、生产构建产物冒烟、对已部署环境的冒烟——
下面四条缺一不可：

| # | 要求 | 为什么 |
|---|---|---|
| ① | 导航**之前**挂好收集器：`pageerror`、console 的 `error`、`requestfailed` | `pageerror` 只覆盖未捕获异常。chunk 的 404 是 `requestfailed` 加浏览器打的 console error；被路由器接住的导航错误只有 console.error |
| ② | 捕获 unhandledrejection：初始化脚本监听 `window` 的 `unhandledrejection`，转成带标记的 `console.error` | 动态 import 的 chunk 求值时抛错，错误以 rejection 的形式回到路由器，不是未捕获异常 |
| ③ | 断言页面主体确实渲染：应用根节点（`#app` 或项目实际的根）非空，**并且**这个页面特有的标识可见（页面标题、主内容容器）——标识要限定在主内容区 | 「URL 没被弹走」「没有错误提示」在白屏时照样成立；侧边栏、顶栏哪个页面都有，路由组件没渲染时外壳照样在。侧边栏的菜单文字还与页面标题同名：`text=订单管理` 这种不限定区域的文字标识，在一个主内容为空的页面上照样「可见」（实测过） |
| ④ | 白屏、chunk 加载失败、路由组件加载失败一律判失败 | 不能从「没报错」推出「页面可用」 |

三条口径：

- **白名单显式维护**。可忽略的 console error / `requestfailed` 每条带子串与原因，只放确认与被测行为无关的第三方噪音
  （如测试环境不可达的统计脚本）。`is not iterable`、`Failed to fetch dynamically imported module`、脚本与样式的
  `requestfailed` 这类不许进白名单。白名单按整行匹配（报错原文加来源 URL）：浏览器打的「Failed to load resource」原文里没有地址，
  只按原文匹配就没法只放行指定的那个第三方资源。白名单消不掉白屏——③ 独立于 ①②④。
- **脚本与样式的 4xx 不是噪音**。图片、字体、图标、source map 缺失可以忽略；`*.js` / `*.css` 的 404 就是 chunk 加载失败。
- **离开页面时在途请求被取消**（`net::ERR_ABORTED`）不算失败——但只限「被一次整页导航取消的」：请求发起在导航之前、取消发生在
  导航之后。非脚本资源直接忽略；脚本、样式的按这条分，当前页面发起后加载失败的才算。现成实现都做了这一步，别简化成
  「`ERR_ABORTED` 一律忽略」——chunk 取不到时浏览器报的就是 `ERR_ABORTED`。

判定有现成的实现，照用，不自己发明：

| 用在哪 | 实现 | 用法 |
|---|---|---|
| TS 业务用例（`e2e/business/`） | `page-health.ts` 辅助（骨架见 [case-design](case-design.md) 第 6.1 节） | `const health = await trackPageHealth(page, …)` → 导航 → `health.expectRendered(标识)` → `health.assertHealthy()` |
| Python 套件（`testing/`） | `harness.Findings` 的 `mark()` / `assert_clean_since()`（骨架 `assets/lib-skeletons/harness.py`） | `mark = h.findings.mark()` → 导航 + DOM 渲染断言 → `h.findings.assert_clean_since(mark, allow=…)` |
| TS 的生产构建产物冒烟 | `assets/build-smoke/build-smoke.mjs` | 第 4 节；每条路由必须有页面特有的标识（`--content <主内容区容器>` 加简写，或标识自带主内容区），缺了不跑 |

Python 通道的渲染断言照既有原子写（`expect(…).to_be_visible()`，标识用页面特有的元素、限定在主内容区），`mark()` 在导航**之前**取；
取之前先做一次会让出事件循环的调用（`page.wait_for_timeout(0)`）——Python 同步 API 的监听器事件要到下一次 Playwright 调用才派发，
不先落账，上一个页面攒着的报错会算到这个页面头上。
既有套件的通用层是生成时拷进去的旧版、没有这些捕获时（看 `lib/harness.py` 的 `attach` 与 `Findings`），不擅自替换通用层
（铁律 1）：把缺口写进 README「已知边界」与报告「被动发现」，由用户决定是否按新骨架更新。更新就是拿新骨架的 `lib/harness.py`
整体替换旧的（通用层本来就按原样拷入）：既有用例不会因此变红（新断言 `assert_clean_since` 只有调用了才生效），报告里只是多出
被动捕获的条目。旧版还有一个只有真实浏览器才暴露的缺陷：console 监听器把 `location` 当对象取 `.url`，而 Python 版 Playwright 给的是字典，
监听器每次都抛异常、console error 从来没被记下来——旧套件报告里「控制台报错 0」不可信，替换后才作数。

## 3. 在构建产物上验证：两条通道各怎么做

**TS 通道**：底座的 Playwright 只认 dev server，构建产物另起一轮冒烟——第 4 节的五个步骤，在一轮 `report` 之后、
`coverage` 定稿之前做（`cleanup` 之前，环境还在）。做不成的列入未覆盖（下表）。

**Python 通道**：套件连的是「已经可达的被测系统」，地址只是一个配置。

- 被测地址本来就是构建产物（已部署环境、静态服务）：正常一轮就是在构建产物上验证，报告「范围与环境」写明「被测物是构建产物」。
- 前端有 build-only 逻辑、而当前被测地址是 dev server：先按第 4 节第 1、2 步构建并起静态服务，再把套件的冒烟阶段指向
  静态服务地址重跑：`node $ORCH start <项目根> --stage <冒烟阶段> --env E2E_WEB_URL=<静态服务地址>`（键名以套件 `config.py` 为准）。
  那一轮自己走 `report` → `coverage` → `cleanup`，报告第 2 节写明「构建产物冒烟：轮次 <runId>」。
- 套件里保留一个「逐页冒烟」阶段：每个页面打开一次，③ 加收尾断言，不做业务操作——换成哪个地址都能复用它。放在第 1 阶段
  或不依赖前置数据的位置，换地址重跑才不用从头走。

**小程序工程**（TS 通道的小程序用例默认跑在微信开发者工具里）同样带 Mock 剥离这类 build-only 逻辑（`api-typescript-spec` 的
[mock-stripping](../../api-typescript-spec/references/mock-stripping.md)「Web 与小程序端一致性」）。构建产物上怎么验，看底座在微信运行时
加载的是哪一种构建（`e2e/README.md` 与 `deploy` 的输出里有）：就是发版构建，等于已经验证过，报告里写明；不是的话分两种——
H5 的发版构建按本节步骤冒烟（路由取 `pages.json` 的页面路径，标识照 H5 的 DOM 写）；微信小程序包没法用 Playwright 打开，
相关页面（`mp-page:…`）列进未覆盖（`env-missing`），手工测试建议写清在开发者工具里验哪些页面、预期看到什么。

**没做成的三种情况**——都不算已覆盖，对账写法见 [coverage](coverage.md) 第 4 节：

| 情况 | 怎么记 |
|---|---|
| 没跑（没时间、用户说先不跑、环境起不了静态服务） | 相关页面按 `env-missing` 列进未覆盖清单；手工测试建议写清构建口径、从哪个入口进、预期看到什么 |
| 构建失败 | 「生产构建失败」是失败项：附构建日志末尾，进报告第 4 节，按产品缺陷定级（P0）——Playwright 全绿盖不过它。没能冒烟到的页面本身列未覆盖（`env-missing`，备注写「生产构建失败」）：它们不是「验证过没通过」，是「没验成」 |
| 冒烟有页面失败 | 失败的页面改判 `failed`：逐条带原因（白屏 / 内容缺失 / console.error 原文与 chunk 地址 / requestfailed），进报告第 4 节，第 7 节归因；冒烟通过的页面维持原判定 |

## 4. TS 通道：生产构建产物冒烟的五个步骤

**时机**：一轮 `report` 之后、`coverage` 定稿之前，`cleanup` 之前——后端与测试数据都还在（真实后端）。不要在一轮还在跑时
构建（铁律 3：机器一慢，界面用例会假失败）；同一台机器上别的项目还有 E2E 在跑时同样先别构建，等它跑完——它的界面用例也会被拖慢。
除冒烟记录外不在项目树里留东西（铁律 4）。

### ① 构建

在前端工程目录（`detect` 输出的 `layout.web`；协调技能建的嵌套布局里是 Admin 解决方案根上两级的 `frontend/web`），
按**发版口径**构建，产物落轮次目录：

```bash
npm run build -- --outDir "<套件目录>/.e2e-runtime/orchestrator/<runId>/dist" --emptyOutDir
```

- 发版口径 = 生产 mode、Mock 关闭（正式 / 测试环境）。Admin 模板脚手架的 `.env` 默认就是关（连真实 API），直接构建即可；
  项目的 `.env` 是演示口径（Mock 开启）时，剥离插件根本不挂载，这次冒烟验证不了剥离逻辑：命令前加 `VITE_MOCK_ENABLED=false`
  （进程环境变量优先于 `.env`）按发版口径构建，不改项目的 `.env` 与 `vite.config.ts`；两种口径都要验就各构建一次。
  实际的构建口径写进报告。`VAR=value command` 这种前置写法只有 bash / Git Bash 认：PowerShell 先 `$env:VITE_MOCK_ENABLED='false'`，
  cmd 先 `set VITE_MOCK_ENABLED=false &&`（本文后面带环境变量的命令同理；换行续写符 `\` 也只有 bash 认，别的 shell 写成一行）。
- 构建脚本不认 `--outDir` 时，产物落在项目默认位置（`dist/`）——那是正常构建产物，照常用它冒烟，不提交（确认已被忽略）。
- 构建脚本带类型检查（`vue-tsc -b`）时会写出 `.tsbuildinfo`：和 `bin/`、`obj/` 一样是正常构建产物，不算改动被测项目。
- **构建失败本身就是结果**：记「生产构建失败」（第 3 节的表），不进入后面几步。

### ② 起静态服务

产物里的接口请求是相对路径（`/api/…`）时，由静态服务把接口反代到**本轮后端**——用项目自己的 Vite：
`preview` 缺省沿用 `server.proxy`，代理目标照项目 `vite.config.ts` 的读法指到本轮后端端口（Admin 模板读 `.env` 的
`VITE_API_TARGET`）。

```bash
# 前端工程目录下；<本轮后端端口> 取 detect 的 env.ports 或 start 的 hints。放后台任务跑，记下进程
VITE_API_TARGET=http://127.0.0.1:<本轮后端端口> \
  npx vite preview --outDir "<dist 目录>" --port <空闲端口> --strictPort --host 127.0.0.1
```

PowerShell / cmd 下先设环境变量再执行（同一行）：

```bash
# PowerShell
$env:VITE_API_TARGET='http://127.0.0.1:<本轮后端端口>'; npx vite preview --outDir "<dist 目录>" --port <空闲端口> --strictPort --host 127.0.0.1
# cmd
set VITE_API_TARGET=http://127.0.0.1:<本轮后端端口> && npx vite preview --outDir "<dist 目录>" --port <空闲端口> --strictPort --host 127.0.0.1
```

- 项目自带 nginx 配置就用 nginx（`/api` 反代到本轮后端）；两者都不适用时用任意静态服务，前提是产物的接口基地址能指到本轮后端。
- 产物把接口写成指向别的环境的绝对地址、又改不了：这轮冒烟**不算数**（连的不是本轮后端，数据与配置都对不上），按「没跑」处理并写明原因。
- `--strictPort`：端口被占会直接退出，换一个再来；避开槽位端口段（底座默认值 + 槽位 × 10）。

### ③ 冒烟

把 `assets/build-smoke/build-smoke.mjs` 拷进轮次目录，在轮次目录里准备三个 JSON 文件后运行（都是纯 JSON，不能带注释）：

`routes.json`——登录之后整页进入的路由。至少：首页 / 工作台、本次改动涉及的页面、标了 `critical` 的业务流经过的页面；
时间允许就把有菜单的页面全部列上（成本主要在构建，每页一两秒）。路由可以从 `coverage.md` 的全量测点台账里取（界面入口一行一个）。
**不列 `/login`**：登录页由登录步骤本身验证（表单元素找不到就是登录失败），登录之后再访问它多半被弹回首页，列了反而误报：

```json
["/dashboard", "/order/list"]
```

`login.json`——登录页的真实 DOM：选择器照底座的登录页面对象或前端登录页写；账号用底座预置的测试账号（见 `e2e/README.md`）。
`success` 写登录之后才会出现的东西（别用侧边栏 / 顶栏上哪个页面都有的文字）：

```json
{ "path": "/login", "user": "input[placeholder=\"账号\"]", "password": "input[type=\"password\"]",
  "submit": "button:has-text(\"登录\")", "success": "main h1:has-text(\"工作台\")" }
```

`expect.json`——每个路由「页面特有的标识」（③ 的第二半）。**每条路由都要有**：缺了脚本直接报用法错误、一条都不跑——
布局外壳在主内容为空时照样渲染，只看根节点非空会把页面放过去。两种写法二选一：

- 加 `--content <主内容区容器>`（底座 `AdminLayout` 页面对象里的主内容区，或页面骨架里的内容容器）：标识自动限定在它里面，
  写 `text=订单管理` 这种简写就行；
- 不加 `--content`：标识自己带上主内容区，如 `main h1:has-text("订单管理")`。

```json
{ "/dashboard": "text=工作台", "/order/list": "text=订单管理" }
```

```bash
# 轮次目录下。账号口令只走环境变量；--allow 每条对应一个确认过的第三方噪音（可写 URL 片段），原因记进冒烟记录
E2E_SMOKE_USERNAME=<账号> E2E_SMOKE_PASSWORD=<口令> \
  node build-smoke.mjs --base http://127.0.0.1:<空闲端口> --e2e-dir <e2e 目录> \
  --routes routes.json --login login.json --expect expect.json --content "<主内容区容器>" \
  [--allow "<噪音子串或 URL 片段>"] --out build-smoke.json
```

- Git Bash 会把 `/order/list` 这种 `--route` 参数当成路径改写：路由用 `--routes` 传，或命令前加 `MSYS_NO_PATHCONV=1`
  （那时其它路径参数写 Windows 形式）。脚本遇到被改写的路由会直接报用法错误。
- PowerShell / cmd 不认 `VAR=value command` 这种前置写法，也没有 `\` 续行：先在同一行设环境变量再执行——PowerShell
  `$env:E2E_SMOKE_USERNAME='<账号>'; $env:E2E_SMOKE_PASSWORD='<口令>'; node build-smoke.mjs …`，cmd
  `set E2E_SMOKE_USERNAME=<账号>& set E2E_SMOKE_PASSWORD=<口令> & node build-smoke.mjs …`。
- 底座那份 Playwright 对应的浏览器没装时，加 `E2E_SMOKE_CHANNEL=chrome`（或 `msedge`）走系统浏览器。
- 登录页有验证码等自动化过不去的障碍、底座也没有可复用的登录态时：按「没跑」处理，原因写明。
- 白名单按整行匹配（报错原文加来源 URL）：浏览器打的「Failed to load resource: net::ERR_…」原文里没有地址，
  要放行某个第三方资源就写它的 URL 片段。脚本会把「别的路由的标识在本页也可见」的标识列进「提示」——那不是页面特有的标识，
  按提示把它限定到主内容区。

退出码：0 全部通过；1 有页面失败；2 用法或前置条件错误（找不到 playwright、路由缺页面标识、登录没成功、静态服务没起来）。
给了 `--out` 时脚本把冒烟记录同时写成同名 `.md`（UTF-8），不用 shell 重定向（PowerShell 的 `>` 会写成 UTF-16）；
标准输出也会打印一份，明细在 `build-smoke.json`。

实测输出（Vue 后台夹具：带布局外壳、路由器注册了 `onError`；`/order/list` 是第 1 节那次的缺陷形态，`/report` 是条件编译
导致生产包渲染为空，`/stock/list` 是 chunk 取不到）：

```
# 生产构建产物冒烟

被测：http://127.0.0.1:3301；路由 4 条；通过 1 / 失败 3

| 路由 | 页面主体 | console.error | pageerror | requestfailed | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| /dashboard | 已渲染 | 0 | 0 | 0 | 通过 |
| /order/list | 白屏 | 0 | 0 | 0 | 失败 |
| /report | 内容缺失 | 0 | 0 | 0 | 失败 |
| /stock/list | 白屏 | 1 | 0 | 1 | 失败 |

## 失败明细

### /order/list

- 页面主体未渲染（白屏：#app 不存在或为空）
- 没有捕获到任何报错——常见原因：路由器注册了 onError（如接了监控上报）时，首次导航失败的错误不往控制台打，整页进入连外壳都不渲染；也可能 --root 写得不对（页面其实渲染了）。看监控上报，或临时在 onError 里 console.error，拿原始报错

### /report

- 页面标识不可见：main h1:has-text("报表中心")——主内容区没有这个页面该有的东西

### /stock/list

- 页面主体未渲染（白屏：#app 不存在或为空）
- console.error：Failed to load resource: the server responded with a status of 404 (Not Found)（http://127.0.0.1:3301/assets/Stock-Bjv5kHXU.js）
- requestfailed：GET script http://127.0.0.1:3301/assets/Stock-Bjv5kHXU.js → net::ERR_ABORTED
```

注意 `/order/list` 这一行：四类信号全是 0——路由器把错误接走了，收集器一个都收不到，只有渲染断言拦得住它。这就是③不能省的原因。

### ④ 记录与对账

- `build-smoke.md` 进轮次目录；报告第 2 节写构建口径（mode、Mock 开关、被测地址）与路由数，第 4 节贴失败明细，写法见
  [report-format](report-format.md)。
- 对账（[coverage](coverage.md) 第 4 节）：冒烟通过的页面维持机械判定；没冒烟到的页面改判未覆盖；冒烟失败的页面改判
  `failed`。逐页都过的那种，界面的缺口就只剩没进路由清单的页面。「提示」里点名「不是页面特有」的标识，先限定到主内容区再重跑，
  那条路由的通过才算数。

### ⑤ 收尾

停掉本轮起的静态服务（只停自己起的那个进程），再 `cleanup`。`dist` 在轮次目录里，随轮次目录保留（已被忽略）。

## 5. 「构建产物上红、dev server 上绿」怎么归因

这是产品缺陷里最好认的一类：同一份代码，差别只在有没有经过生产构建。归到**产品缺陷（构建专属逻辑）**，证据是冒烟记录里
的 console.error / requestfailed 与 chunk 地址。往哪修看文件归谁：

| 出问题的文件 | 去处 |
|---|---|
| 项目自己的代码——Mock 实现在模块顶层读了数据、页面模块顶层有依赖构建结果的语句 | 回 `frontend-workflow`（先过确认门），见第 6 节 |
| 模板下发的 `vite.config.ts`（脚手架 override，含 `mockDataStripPlugin`） | 根源不在项目里改——它是模板的 brand 文件，升级时会把模板的版本再合并进来：记「被动发现」回报用户，由模板仓修；要不要先在项目里临时修由用户在确认门决定 |

修复后重跑的顺序：构建产物冒烟先过，再按 [fix-loop](fix-loop.md) 第 4 节重跑受影响的子集与全量。

## 6. 反例：构建专属逻辑的改动必须保持运行时契约

构建插件、条件编译改的是「同一个 import 在生产包里变成什么」。改之前先问：消费方按什么形状用它？替换物保持这个形状了吗。

**Mock 数据剥离 / 替换桩必须保持导出形状。** `mockDataStripPlugin` 把 `/mock/data/**` 换成桩模块时，桩的值按原导出的形状给：

- 数组导出 → `[]`（或别的可迭代结构）。给 `{}` 时，`[...mockList]`、`mockList.map(…)` 都会在 chunk 求值时抛 `TypeError`；
- 对象导出 → `{}`。给 `[]` 会破坏按对象访问的消费方；
- 其余（函数、`[].map(…)` 这类以字面量开头的表达式）读不出形状：不剥离、报构建错误——宁可构建失败，不要生产包白屏。
  怎么判断形状、实现上的坑见 `api-typescript-spec` 的 [mock-stripping](../../api-typescript-spec/references/mock-stripping.md)「桩必须保持导出形状」。

「桩值无所谓——`MOCK_ENABLED=false` 时那段是死代码」是错的：死代码消除只删得掉**不可达**的代码。模块顶层的
`let stored = [...mockList]` 是一条可能抛错的语句，打包器不会删，它所在的 chunk 一被加载就执行——用户打开这个页面，白屏。

两道防线，缺一不可：

1. **构建产物冒烟**（第 4 节）——这类错误只在生产包出现，dev server 上永远复现不了。
2. **给构建配置加静态检查或单测**，让改插件、模板升级时先红：
   - 单测：对一个同时含数组、对象导出与读不出形状的导出的夹具 mock 文件调用插件的 `load`，断言每个桩与原导出形状一致
     （数组导出的桩可迭代）、读不出形状的让构建报错；
   - 构建后检查：在 `dist/assets/*.js` 里 grep `[...{}]` 这类展开空对象的写法——未压缩的产物上有效，压缩后变量名会变，不能只靠它；
   - 从源头规避：Mock 实现只在 `MockXxxApi` 的方法 / 构造函数里读 Mock 数据，不在模块顶层展开——Mock 分支被消除时语句一起消失。

## 7. 自检

- [ ] 前端有 build-only 逻辑：结论轮做了生产构建产物冒烟，或相关页面已列进未覆盖清单（`env-missing`，带手工测试建议）
- [ ] 按发版口径构建（Mock 关闭），产物的接口连的是本轮后端；实际口径写进了报告
- [ ] 路由清单覆盖首页、本次改动的页面、`critical` 业务流经过的页面（不含 `/login`，它由登录步骤验证）
- [ ] 每条路由都有限定在主内容区的标识；冒烟记录的「提示」里没有未处理的「不是页面特有」
- [ ] 每条页面冒烟（两条通道）都满足第 2 节的四条；白名单每条有原因，没有 chunk 加载失败类的报错
- [ ] 冒烟失败、构建失败已进报告第 4 节与结论，没被 Playwright 的全绿盖过去
- [ ] 本轮起的静态服务已停，`cleanup` 退出码 0
