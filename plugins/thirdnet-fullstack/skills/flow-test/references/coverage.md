# 覆盖对账（阶段 4，`report` 之后、写正式报告之前）

一轮跑完、结果附录出来之后，回答三个问题：**这次到底测到了多少、哪些没测到、没测到的为什么、怎么手工补**。
入口是编排器的 `coverage` 子命令，数字和清单都从它的产出里取，不凭印象写。

```bash
ORCH=<技能目录>/scripts/e2e-orchestrator.mjs    # <技能目录>：flow-test 技能目录
node $ORCH coverage <项目根> --run-id <runId>     # ① 草稿：清单 × 本轮用例台账；todo 列出还没交代的测点
#   → 把 todo 写进 <轮次目录>/coverage-notes.json（格式见下）
node $ORCH coverage <项目根> --run-id <runId>     # ② 合并 notes 再算；退出码 0 才算对账完成
```

退出码：0 对账完成；1 还有没交代的项（`todo`）或 notes 写错了（`problems`，逐条点名）；2 用法或环境错误（没有轮次、
还在跑、这一轮没有测试结果）。只读、秒级（700 条的全量轮半秒内），每一轮 `report` 之后都做；正式报告引用的覆盖率
取自**结论所依据的那一轮**（通常是最后的全量轮）。上一轮的判定要显式 `--notes <上一轮轮次目录>/coverage-notes.json` 才沿用（不传则 `notesLoaded: false`）；页面文件拆分或移动后，旧 notes 里的 `view:` 键会报「不在清单里」，删掉旧键再跑。

## 1. 口径（写进报告时要原样交代）

这是**功能覆盖，不是代码行覆盖**——代码行 / 分支覆盖要给被测项目插桩，违反「被测项目零改动」；Python 通道纯 UI 驱动，也拿不到。

| 概念 | 含义 |
|---|---|
| 测点 | 可从代码与规格枚举出来的功能单元。TS 通道：Controller 的每个端点、界面入口（`views/` 下的页面、小程序 `pages.json` 的页）、业务流程（你按 `spec.md` / 页面规格补）；Python 通道：`TEST_PLAN.md` 功能清单里的每个功能点 |
| 已覆盖 | 本轮至少有一条**通过**的用例命中它。失败 / 隔离 / 本轮没跑的用例不算 |
| 测点覆盖率 | 已覆盖 /（测点总数 − 未纳入） |
| 模块覆盖率 | 有测点被覆盖的模块 / 全部模块（TS：每个 Controller 一个模块，页面按上级目录分组；Python：你给的 `module`） |

**不设硬阈值，不用覆盖率定风险级别。** 它的用途是给出完整的缺口清单与手工测试交接，不是考核数字——为了凑数字写
没有意义的用例比缺口的危害更大。风险分级仍按 `report-format.md` 第 6 节；但 P0 业务流的缺口要在报告里单独点名
（notes 里给这类流程打 `critical: true`，清单里带 ⚠）。

## 2. 编排器机械做了什么（你不用重做）

1. **清单（分母）**：按行扫 Admin 解决方案根下的 `*Controller.cs`——类上的 `[Route]`、动作上的 `[HttpGet("x")]` /
   `[HttpPost]`、同一属性块里的 `[PermissionAuthorize]`（抽象基类不算）；界面入口取前端 `src/views/**`（不含
   `components/`）与小程序 `src/pages.json`（含分包）。拼不出路由的控制器、没找到 views / pages.json 都在 `problems` 里点名。
2. **用例台账**：本轮 JSON 报告（Python：`reports/findings.json` + `plan.json`）里的每一条用例与状态——`report` 只带
   失败与跳过，这里要全量。
3. **归属**：端点按「用例源码里引用了它的路径」对到用例，证据分三级，台账里逐行标注——
   - `literal`：路径写在 spec 的用例体里，按行号落到那条用例；
   - `helper`：写在 helper / 页面对象 / 用例体之外，按「最近的具名声明 → 谁调用了这个名字」沿调用链追到用例（最多 4 层，
     只走导入关系上够得着的调用点）；
   - `helper-file`：所在行没有名字（`return {` 之类），退到「导入了这个文件的 spec 的全部用例」，置信最低。
   界面入口按三种线索归属，命中它的用例就是覆盖它的用例：
   - 页面对象（`page-object`）：名称能唯一对上的自动配对（有歧义时用上级目录收窄）；
   - 用例体里的路由字面量（`literal`）：`'/system/user'`、正则 `/\/welcome$/`。路由不只看视图目录——静态路由表
     （`src/router` 里 `path` + `import('@/views/…')` 的对子）对上的真实路由也算（如 `views/error/404.vue` 挂在 `/404`）；
   - 按菜单文字进入（`menu` / `menu-helper`）：底座 `AdminLayout.navigateToMenuByText('告警管理')` ↔ 后端 `Data/MenuSync.cs`
     里 `Page(目录, 菜单名, 路径, 组件)` 的菜单名；调用写在用例体里直接算，写在局部函数里就沿调用链追到调用它的用例。
   三种都对不上的留待对账，`todo` 里列出**候选用例**——文件名与页面同名的 spec（`alert-ui.spec.ts` ↔ `alert`）里本轮通过的
   用例编号：确认它们走到了这个页面就写 `covered` + `by`，否则写 `uncovered` + 原因。
4. **状态**：`covered` / `failed`（有用例未通过）/ `isolated`（只有 `test.fixme` 的用例引用）/ `notRun`（本轮未执行，带原因：
   子集、被 `target.json` 或底座排除、小程序用例没跑、**被配置过滤**——所在用例文件在本轮报告里一条都没有：自定义 `--config` 的
   `testIgnore` / `testMatch`、`--project`，或跑完后才新增的文件；**跑完后改过用例**——同文件别的用例在报告里、这一条对不上）/
   `uncovered`（套件源码里没有任何地方引用它，或只在没人调用的 helper 方法里出现）/ `excluded`（只在被排除的 spec 里引用）/
   `pending`（留给你判定）。

认不出的写法（字符串拼接的路径、跑完后改过的用例文件）只会让测点落到「未覆盖 / 本轮未执行」，不会凭空多算覆盖——
方向是保守的；看到了就用 notes 改判。

## 3. 你要做的：写 `coverage-notes.json`

第一次 `coverage` 的输出里，`todo` 列出每个还没交代的测点缺什么，`problems` 列出 notes 里写错的地方。按下面的格式写进
`<轮次目录>/coverage-notes.json`，再跑一次 `coverage`：

```json
{
  "decide": {
    "GET /api/manager/dict/options/{dict_type}": {
      "status": "uncovered",
      "reason": "implicit-only",
      "note": "由前端下拉自动调用，没有独立入口",
      "manual": "系统管理 → 字典管理 → 任意下拉框能展开并显示字典项"
    },
    "view:report": { "status": "covered", "by": ["BIZ-RPT-UI-001"], "note": "报表页由界面用例走到" },
    "GET /api/manager/call-log/export": { "status": "excluded", "reason": "external-dependency", "note": "导出要走对象存储，本轮没起" }
  },
  "add": [
    { "key": "flow:order-create", "kind": "flow", "module": "订单管理", "name": "下单主流程（界面）", "status": "covered", "by": ["BIZ-ORDER-002"], "critical": true },
    { "key": "job:quota-enforce", "kind": "job", "module": "用量限额", "name": "限额到期自动停用", "status": "uncovered", "reason": "non-deterministic", "manual": "把一把令牌的限额改成低于已用量，等任务跑完后看它是否被停用" }
  ],
  "acknowledge": ["NoRouteController"]
}
```

| 键 | 用在哪 | 说明 |
|---|---|---|
| `decide` | 清单里已有的测点——机械清单里的，或同一份 notes 里 `add` 补的（键原样抄：端点是 `方法 路由`，页面是 `view:…` / `mp-page:…`） | 机械判定不对、或测点还是「待对账 / 未覆盖」时给最终状态。**已覆盖必须给 `by`**（命中的用例编号），工具会核对这些用例本轮确实通过——引用了失败 / 没跑的用例会被改判并在 `problems` 里点名 |
| `add` | 清单里没有的测点 | 业务流程、后台任务、纯界面交互、Python 通道的全部功能点。`kind` 取 `flow` / `page` / `api` / `job` / `other`；条目可以直接带状态（如上例），也可以只登记测点、把判定写进 `decide`——**同一键两处都有时以 `decide` 为准**；已覆盖同样要 `by` |
| `acknowledge` | 清单问题（拼不出路由的控制器等） | 点名之后算已交代——缺的测点记得用 `add` 人工补上 |
| `critical` | 任意一行 | `true` 表示 P0 业务流，未覆盖时在清单里带 ⚠ 并排在最前 |

未覆盖 / 待对账的行**必须**有 `reason` 与 `manual`，未纳入的行必须有 `reason` 或 `note`，否则留在 `todo` 里、退出码 1。
`status` 只能是 `covered` / `failed` / `isolated` / `notRun` / `uncovered` / `excluded`（待对账不能当最终状态）。

工具的合并顺序是**先按 `add` 建行、再合并 `decide`**，所以 `decide` 可以改判同一份 notes 里 `add` 出来的测点。典型场景——
H5 轮把「小程序没在微信运行时验过」登记成缺口：`add` 一行 `mp-runtime:wechat-final-form`（`uncovered`，原因 `env-missing`）；
之后在微信开发者工具里跑了全量轮，沿用这份 notes（`--notes`）并把判定写进 `decide`：

```json
"decide": {
  "mp-runtime:wechat-final-form": { "status": "covered", "by": ["MP-RT-101", "MP-RT-102", "MP-RT-103", "MP-PAGES-011"], "note": "微信全量轮 <runId> 在开发者工具里实跑通过" }
}
```

`add` 条目原样留着，同一键以 `decide` 为准——不要把状态直接改写进 `add` 条目去「绕开」校验。

### 原因编码（`reason` 只写编码，报告里自动换成文字）

| 编码 | 含义 | 典型例子 |
|---|---|---|
| `external-dependency` | 外部依赖，隔离环境里不可达或不可控 | 短信、支付回调、真实 IM、对象存储 |
| `non-deterministic` | 触发方式不确定 | 时序、并发、定时任务 |
| `product-constraint` | 产品约束 | 没有删除接口、只读字段、页面只是重定向 |
| `env-missing` | 本轮环境缺组件 | 没装微信开发者工具而跑 H5、没起专用栈 |
| `out-of-scope` | 有意不纳入 | `target.json` 排除、`90-env-specific` 独立跑法、非本项目功能 |
| `base-capability` | 底座能力不足 | 需要底座没有的小程序界面操作，或要改框架文件 |
| `implicit-only` | 仅隐式调用，没有可独立断言的入口 | 心跳、前端自动拉的下拉数据 |
| `todo` | 待补用例——可测但还没写，没有客观障碍 | 漏掉的端点、没对上的页面 |
| `accepted-risk` | 风险接受，用户 / 团队决定不测 | — |

`todo` 是唯一「应该转成自动化」的编码：交付说明里把这一类单独点出来，问用户要不要现在补；其余编码是手工验证的清单。
`manual` 写给没看过代码的人：从哪个入口进、做什么操作、预期看到什么。一行一条，不要写「手动测试一下」。

`accepted-risk` 的两个来源与写法（TS 通道）：① 用例清单确认门里被用户砍掉的边界项——清单（`cases.md`）里标了 `accepted-risk` 的，这里用 `add`
登记成测点（`kind: 'other'`，按字段 / 端点聚合成一行，`note` 写「用例清单确认门：用户决定不测」）；② 单测已覆盖的校验分支——`note` 写
`单测已覆盖：<类名.方法>`，`manual` 写 `无需手工：已由单测 <名> 覆盖`。两种都 `status: 'uncovered'` + `reason: 'accepted-risk'`，**不写 `by`**
（`by` 只认本轮通过的 E2E 用例），不另造状态。

## 4. 两条通道各补什么

**TS 通道**——机械部分已覆盖端点与界面入口，你补的是：
- `todo` 里每一条未覆盖端点的原因与手工建议——先在前端源码里 grep 这个路径（`src/api/modules/**` 与用到它的
  `views/**`），确认是哪个页面 / 按钮触发的，`manual` 从那个入口写起；没有界面入口的（纯接口、定时任务、第三方回调）写明。
  `todo`（可测但没写）与 `implicit-only`（只被页面自动调用）的区分标准：能不能写出一条**以它为目标**的用例——详情 / 下拉 /
  心跳这类页面一打开就自动发生的，算隐式调用；要点某个按钮、提交某个表单才会发生的，算待补用例；
- 机械对不上的界面入口（`todo` 里状态是「待对账」的页面）：先看 `candidates` 列出的候选用例，核对它们确实走到了这个页面
  就给 `covered` + `by`；没走过的给 `uncovered` + 原因。按菜单文字进页面的用例通常已经自动对上，不用再判；
- 登记过端点表的端点也会出现在未覆盖里（Admin 模板 0.0.81 起）：`business/permission-matrix.mjs` 是底座动态加载的，登记行沿
  静态导入追不到横扫用例，备注写「沿调用链找不到调用它的用例」。横扫只证明这个端点的 401 / 403 / 放行被逐格断言过，不算功能
  覆盖——本次改动的端点仍要有自己的正向用例（`todo`），确实不写的手工建议照给；
- 业务流程：读 `spec.md` / `specs/*.md`（有就读）与 `e2e/business/README.md` 的模块登记表，把**跨模块或有状态流转**的流程
  逐条加进 `add`（端点覆盖不等于流程走通：新增 / 编辑 / 删除各有一接口用例，不代表「下单 → 支付 → 发货」这条线有人走过）。
  P0 业务流打 `critical: true`。

**Python 通道**——任意技术栈枚举不了清单，分母完全由你给：按 `python-bootstrap.md` 第 2 步写进 `TEST_PLAN.md` 的功能清单，
把探索时发现的每个模块 / 页面 / 业务流写进 `add`（**包括当时决定不自动化的**，原因编码 + 手工建议），`by` 指向本轮通过的
用例编号。台账按阶段 / 模块给出，`by` 会逐条核对。既有套件没有功能清单的，先对照探索结果与 `TEST_PLAN.md` 补一份。
后续轮次沿用这份 notes 时 `add` 原样保留，本轮的状态与 `by` 写进 `decide`（Python 通道没有机械清单，清单里的测点都来自 `add`）。

**多档位的套件**（标准全量之外另有专用跑法：自定义 `--config` 用 `testIgnore` 排掉的 spec、要 `--workers=1` 串行的、要任务档环境的）：

- 「全量」到底是多大，先看本轮 `start` 的参数与包装配置（`playwright.*.config.ts` 的 `testIgnore` / `grepInvert` / `testMatch`）、
  `e2e/README.md` 与 `e2e/business/README.md` 登记的专用跑法——不要默认一轮 `start` 跑完了所有用例。对账里「被配置过滤」的
  本轮未执行项就是线索。
- 结论轮次是最后的**标准全量轮**；专用档各自成轮，每个档位都做 `report` + `coverage` + `cleanup`。不同轮次的数字**不相加**
  当覆盖率：报告第 2 节逐档写范围与轮次、第 4 节按档位列结果，第 3 节把专用档的覆盖数字单列一行并注明轮次。
- 对账绑定单轮，`by` 只认本轮通过的用例。只在专用档里跑到的测点，在结论轮的 notes 里用 `decide` 写 `notRun`，说明里写
  「由专用轮 <runId> 的 <用例编号> 覆盖」（这种行不用原因编码）；再到专用档那一轮的 notes 里把它们标成已覆盖并指到该轮的
  用例。跨档位的业务流程同理：拆成两步，各自指向各自轮次里通过的用例。

## 5. 产物与去向

| 产物（都在 `<套件目录>/.e2e-runtime/orchestrator/<runId>/`） | 内容 |
|---|---|
| `coverage.md` | 覆盖对账：概览（测点 / 模块覆盖率、按类型）→ 按模块 → 用例台账 → **未覆盖清单（手工验证用）** → 有用例但本轮没验证到 → 待对账 → 全量测点台账 |
| `coverage.json` | 同一份内容的机器可读版 |
| `coverage-notes.json` | 你写的判定，随轮次目录保留，可 `--notes` 沿用 |

去向：`report.md` 第 3 节「覆盖率与未覆盖清单」粘 `reportBlock`（`coverage` 输出里现成的一段：覆盖率与用例构成两行数字 +
未覆盖清单表 + 有用例但本轮没验证到的逐项表；「用例构成」一行是报告第 1 节范围与结果的数字来源），
按模块表只摘不完整的；交付说明的测试结论加一行覆盖率与未覆盖项；**最后的回复里把未覆盖清单原样告诉用户**（测点、原因、
手工测试建议），这是用户接着手工测试的输入——不要只报一个百分比。清单的顺序是固定的：P0 业务流最前，待补用例（`todo`）
排在手工验证项之前，其余按原因编码归堆——照原样贴，不要自己重排。

子集轮也跑 `coverage`（看本轮改动波及的测点有没有对上），但它的数字只反映本轮范围，`coverage.md` 会标「子集」，不进正式报告的结论。
