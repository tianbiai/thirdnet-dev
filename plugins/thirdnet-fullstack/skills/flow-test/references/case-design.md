# 用例设计（阶段 2）——从端点、权限标注与校验规则推导业务用例

只做一件事：把**本次改动**写成 `e2e/business/` 里可执行的用例。不为没改动的功能补用例，不改框架用例。
产物两份：先出一份「用例清单」（`e2e/business/cases.md`，**落 spec 之前**给用户过确认门——见 SKILL.md「用例清单确认门」），确认后按清单落地 spec 文件。

## 1. 先定范围

| 问题 | 判据 |
|---|---|
| 这次改了什么 | 两个子代理返回的「可测清单」（新增 / 变更的端点、权限串、有校验的字段）；用户直接说的改动点 |
| 走哪个项目 | 管理后台的功能 → `e2e/business/<模块>.spec.ts`（`admin` 项目）；小程序侧 → `e2e/business/minigram/<模块>.spec.ts`（`minigram` 项目，运行时可选、默认微信） |
| 已有用例要不要动 | `e2e/business/` 里已有同模块 spec 就往里加；行为变了的老用例按新行为改，并在清单里标「变更」 |
| 框架行为被项目改了 | 不改框架用例——把对应用例列进 `e2e/target.json` 的 `exclude`，在清单里写明原因 |

## 2. 读什么（输入与用途）

| 输入 | 在哪 | 用来确定 |
|---|---|---|
| 可测清单 | `backend-developer` / `frontend-developer` 的返回摘要 | 端点、权限串、有校验的字段——清单的起点 |
| 模块规格 | Admin 解决方案根的 `spec.md`（`backend/{ProjectName}.Admin/spec.md`）、前端流程产出的页面规格（`specs/*.md`，有就读） | 业务规则、状态流转、页面该有的交互 |
| Controller | `[Route]` / `[Http*]`、`[PermissionAuthorize("…")]`、`[OperLog]`、`[ProducesResponseType]` | 端点清单、权限串（可写多个——**任一满足即通过**）、哪些写接口落操作日志 |
| Service | 创建 / 更新 / 删除里的每个校验分支（抛 400 / 403 / 404 的每一处）、事务、缓存失效 | 负向用例；并发与缓存相关的用例 |
| 前端页面 | `v-permission`、表单校验规则、路由与菜单 | 界面入口是否可见、提交前有没有界面拦截 |
| 数据定义 | DTO 校验特性、实体配置（`HasMaxLength` / `HasPrecision`）、库列类型与长度 | 字段的输入域边界（长度 / 范围 / 精度），见下文「输入域与边界推导」 |
| 菜单与权限数据 | 菜单同步（`MenuSync`）里的权限标识 | 权限串挂在哪个菜单下——造「有权限 / 没权限」的角色时要用 |

读不到规格就以代码为准，并在清单里注明「依据：代码」。

## 3. 推导规则

从上表的每一项至少推出下面的用例。不设条数指标，设的是「每个来源都有交代」——推不出的交给覆盖对账：`coverage` 会把没有
用例引用的端点找出来，你在 `coverage-notes.json` 里写原因编码与手工测试建议。

| 来源 | 至少要有 | 断言要点 |
|---|---|---|
| 每个端点 | 一条正向 | 接口返回符合 `ProducesResponseType`；写操作后**回读**（详情 / 列表）与提交的一致 |
| 新增 / 变更的端点（Admin 模板 0.0.81 起） | 一行登记 | 在 `e2e/business/permission-matrix.mjs` 的 `PROJECT_MATRIX_ROWS` 加一行（写法见下文「登记端点表」）。不登记：对账用例 `PERM-LEDGER-002` 变红，这个端点也没有任何 401 / 403 断言 |
| 界面能走到的功能 | 一条界面正向 | 从侧边栏进页面 → 操作 → 界面回读（表格、详情、提示条），不只测接口 |
| `[PermissionAuthorize("x:y:z")]` | 一条权限负向 | 不授该权限的账号：接口 403 由横扫逐格断言（登记之后自动有，见下文）；自己写的是界面上入口 `toBeHidden()`（`v-permission` 是 `display:none`，元素还在 DOM 里，不能用数量为 0） |
| 多个 `[PermissionAuthorize]` | 一条「只授其一」 | 只授其中一个权限串也应通过（任一满足即通过）；登记行的 `codes` 要写全部守护码 |
| 权限串挂在菜单下 | （随上一行） | 受限账号通过「角色 → 菜单」造出来：`createRole` + `assignRoleMenus` + `createUser` + `activateUser`（骨架里有）。新权限码必须定义在某个菜单 / 按钮上，否则 `PERM-LEDGER-001`（权限码对账）红 |
| Service 的每个校验分支 | 每个分支一条字段负向 | 传非法值 → 4xx + 接口的错误说明；界面上提交被拦、提示文案对得上 |
| 受约束的字段（长度 / 范围 / 精度 / 必填 / 枚举） | 输入域边界变体 | 按数据定义取上下限两侧的值，写法见下文「输入域与边界推导」；规格没写约束的标「规格缺口」交确认门 |
| 数据范围（部门范围） | 一条越范围 | 只能看到 / 操作自己范围内的数据：拿范围外的 ID 查不到或被拒 |
| 唯一性约束 | 一条重复提交 | 第二次被拒（409 / 400），数据不重复 |
| 被引用的记录 | 一条删除保护 | 被引用时删除被拒（若后端有此守卫） |
| 状态流转 | 每个分支一条 | Service 里每个 `if` / `switch` 分支至少一条：允许的流转成功，不允许的被拒 |
| `[OperLog]` | 一条日志核对 | 操作日志里出现对应记录（后台按批次周期落库，用 `helpers/oper-log.ts` 的 `waitForOperLog`；一条用例连等两条以上必超时，见第 6 节「操作日志」）。挑记录的谓词用 ASCII 标识——`request_url` 里的路径 + 新建记录的 id；别用中文去匹配 `request_param`（后端序列化时中文不保真，实测按中文名匹配永远不命中） |
| 微服务端点 | 同上 | 起环境时加 `--with-service`；用例体第一行 `const service = requireService()`（从 `../helpers/service` 导入——没连微服务时带原因跳过，不静默通过），基地址用 `service.baseUrl`；登记行写 `domain: 'service'` 并加 `onlyWithService: true` |

**断言的是行为，不是实现**：断言「提交后列表里出现这一条」，不断言「调用了哪个 Service 方法」。

### 安全用例推导

权限横扫断言的是「有没有权限码」的 401 / 403，断不出「有权限的人拿别人的 ID」——按端点形态再补一层安全负向。编号照常
`BIZ-<模块>-NNN`，安全用例不用另起前缀（`SEC-` 归框架；底座的编号守护只认这个形态），靠**标题标签**识别与对账：编号后写
`[越权] <方法> <路径>`，方法与路径照登记行原样写、路由参数保持 `{id}` 写法（对账按「方法 + 路径」相等匹配），例：
`BIZ-ORDER-004: [越权] GET /api/manager/order/{id} 乙的令牌读甲的单据 403/404 且数据未变`。

| 端点形态 | 至少要有 | 断言要点与标题示例 |
|---|---|---|
| `path` 带对象 ID（详情 / 更新 / 删除 / 导出 / 批量） | 一条越权负向 | 乙的令牌 × 甲的对象 ID → 403 / 404 且数据未变（乙是与甲互不从属部门的已激活账号）。夹具造两条**分属互不从属（兄弟）部门**的数据——框架按部门过滤数据范围且含子部门，同部门或上下级的 200 是合法结果，会误报 |
| 请求体里带对象 ID（受理 / 派单类，`path` 里没有 `{id}`） | 同上，先手工登记 | 登记行的 `path` 没有 `{id}`，对账扫不到——在 `e2e/business/security-matrix.mjs` 补一行 `verdict: 'body'` 才进对账。例：`BIZ-ORDER-005: [越权] POST /api/manager/order/accept 乙的令牌受理甲的单据 403/404 且状态未变` |
| `{id}` 不属任何人（字典编码这类） | 一条豁免，不是用例 | 在 `security-matrix.mjs` 标 `verdict: 'none'` + 原因，不豁免对账必红。例：`{ method: 'GET', path: '/api/manager/dict/options/{id}', verdict: 'none', reason: '{id} 是字典编码，不属任何人' }` |
| 自由文本字段 | 一条载荷用例 | 注入串 + XSS 串 + 超长 → 无 5xx；存储后界面上只作文字显示。例：`BIZ-ORDER-006: 备注填注入串、XSS 串与超长值——无 5xx，存储后只作文字显示` |
| 列表 / 查询 | 一条越范围 | 范围外数据不出现在结果里（口径即推导规则表的「数据范围（部门范围）」一行）。例：`BIZ-ORDER-007: 乙的令牌查订单列表，甲部门的单据不在结果里` |
| 文件名 / 路径参数 | 一条穿越负向 | `../` 组合被拒，取不到目录外的文件。例：`BIZ-ORDER-008: 附件下载参数传 ../ 穿越组合被拒，文件内容未泄露` |
| 接受 URL 的端点 | 一条 SSRF 负向 | 回环与内网地址被拒。例：`BIZ-ORDER-009: 回调地址填 127.0.0.1 与 10.0.0.x 被拒，不向内网发请求` |

带 `[越权]` 标签的用例体必须真的断言 403 或 404——对账会逐条抽检，只贴标签不断言的会被点名。对账见
`security-ledger.spec.ts`（项目自维护，首次带同名 .d.mts 从 `assets/ts/` 拷入 `e2e/business/`）；
候选是登记行里 `path` 带 `{id}` 的端点加上面手工登记的请求体 ID 端点，每一行候选都要在 `security-matrix.mjs` 有对应行
（缺省即 `idor`）。载荷 / 穿越 / SSRF 类取决于 DTO 字段，登记行里看不出来，不进对账，靠第 8 节自检清单把关。

### 输入域与边界推导

「每个校验分支一条负向」只管**校验在不在**，管不到**边界对不对**（上限 100 时 100 该过、101 该拒）。清单里把每个受约束字段的输入域边界列全，
由确认门决定落多少。

**先读数据定义，不凭感觉填值**：DTO 校验特性（`[Required]` / `[StringLength]` / `[Range]`）、实体配置（`HasMaxLength` / `HasPrecision`）、库列类型与长度、
前端表单规则、`spec.md` / 页面规格里的业务范围——以这些为准；几处不一致本身就是发现，记进清单「依据」列。

| 字段类型 | 变体（全部列进清单） | 例子（上限 100 的金额） |
|---|---|---|
| 数值 | 0、最小 / 最大合法值、最小值 −1、最大值 +1、小数位多一位、负数 | `0`、`0.01`、`100`、`100.01`、`-1` |
| 字符串 | 空、纯空格、长度 = 上限 −1 / 上限 / 上限 +1、emoji 与全角 | 上限 50：49 / 50 / 51 个字符 |
| 必填 | 缺字段、`null`、空串 | 三种都试，有的只拒其中一两种 |
| 枚举 / 字典 | 每个合法值、未定义的值 | `status: 99` |
| ID 引用 | `0`、负数、不存在 / 已删除对象的 ID | `dept_id: 0` |
| 分页 | `page_index = 0`、`page_size = 0 / 1 / 上限 / 上限 + 1` | 上限按后端分页配置 |
| 日期区间 | 同一天、止早于起、跨年、起止都空 | — |

**规格缺口不自动判失败**：字段没有上限 / 范围校验（DTO、实体、规格都没约束）时，清单标「规格缺口（待确认）」而不是直接写「传 101 应 400」——
那是你猜的规则。交确认门定：默认 `accepted-risk` + 手工建议，或回 `flow-backend` 补校验后再写；**只有规格明确要求被拒时才写 4xx 断言**。

**落地形态**：

- 每个变体一条子用例，标题用**引号字面量**、编号后缀只用字母——底座的编号守护只认 `test('…')` 字面量、后缀不认数字：`BIZ-ORDER-004-a`、`-min`、`-max`，
  不要 `-1`，也不要模板字符串循环生成。子用例共用一个局部断言函数，接口级打（`adminApi`）、不起浏览器；有前端校验的字段另留 **1 条**界面用例核对两端提示一致。
  例：`BIZ-ORDER-004-min: 金额填 0.01 提交成功、回读一致`、`BIZ-ORDER-004-a: 金额填 100.01 被拒 400，提示「金额不能超过 100」`。
- 与单测的分工：项目有测试工程时边界矩阵进 xUnit（`flow-backend` 步骤 11），E2E 只留每个校验分支一条 + 每个边界字段的上下限各一条，清单里标
  「单测已覆盖：<类名.方法>」；没有测试工程按确认结果全落。注入 / XSS / 超长归「安全用例推导」，这里不重复。
- Python 通道是纯 UI（铁律 8）：边界变体只能「填表 → 提交 → 断言 DOM」（被拦看提示文案、通过看列表回显），断言不了接口 4xx，也不为此直连后端。

### 登记端点表（Admin 模板 0.0.81 起，新增 / 变更端点必做）

底座有一套**权限矩阵**：把每个接口逐个归类，用十二种凭据（未登录、零权限令牌、只有某一个权限码的令牌、小程序令牌、API Key、
应用签名、需改密令牌……）逐格断言它是确定的 401 / 403 / 放行（`09-permission-matrix/endpoint-matrix-<域>.spec.ts`）。它扫的是一张
端点表 = 框架表（`helpers/perm-matrix.mjs`，归模板）+ 项目的 **`business/permission-matrix.mjs`**（归项目所有，升级不触碰）。对账用例
`PERM-LEDGER-002` 默认开启：项目自己的接口没登记就红，失败信息里附一段可照抄的登记示例——照抄进来，按实际改 `kind`、`codes`、`probe`。

```js
// e2e/business/permission-matrix.mjs —— 项目的端点登记，归项目所有，升级不触碰
export const PROJECT_MATRIX_ROWS = [
  { domain: 'api', method: 'GET', path: '/api/manager/order/list', kind: 'permission', codes: ['order:list'], probe: { expect: 200 } },
  { domain: 'api', method: 'POST', path: '/api/manager/order/create', kind: 'permission', codes: ['order:add'], probe: { expect: 400, body: {} } },
]
```

| 字段 | 写什么 |
|---|---|
| `domain` | 只决定由哪个域的横扫用例扫它。对账示例按这个规则猜：`/api/manager/auth/` → `auth`；权限码以 `sys:` 开头 → `sys`；`/api/app/*` 或权限码以 `app:` 开头 → `app`；其余 → `api`；只在微服务里的 → `service` |
| `method` / `path` | 运行时路径，小写、补首斜杠；路由参数一律写 `{id}` |
| `kind` | 按端点的标注选：`permission`（标了 `[PermissionAuthorize]`，`codes` 写**全部**守护码、顺序不限，与标注对不上 `PERM-LEDGER-001` 会红）、`login`（只需登录、继承 `AdminControllerBase`）、`bare`（只需登录、不继承基类）、`anonymous`、`miniapp-user` / `miniapp-signature`（App 端两类）、`provider` / `provider-manager` / `provider-miniapp` / `provider-apikey`（标了 `[ProviderAuthorize]` 或叠加 `ApiKey` 策略，`scopes` 写声明的 scope，按控制器归属与同时标注的策略选一种）、`apikey`（只标 `ApiKey` 策略）、`manager-signature`、`ops-secret`。完整说明见 `helpers/perm-matrix.d.mts` 的 `EndpointRow` |
| `probe` | 正向探测怎么打：`expect` 是放行时应得的状态码，不能是 401 / 403——读接口取 200，写接口给不合法的请求体取 400，指向不存在目标的取 404；路由参数用 `id` 给值 |

登记之后，这个接口就被对应域的横扫用例逐格断言（账号由用例自己造，每个权限码一个），接口侧的 401 / 403 不用再手写。与框架表同
「方法 + 路径」的行以项目行为准（例如你改了框架接口的权限码），其余追加在后。只想跳过对账：在 `target.json` 的 `exclude` 里写
`"09-permission-matrix/endpoint-ledger.spec.ts"`。

**登记不等于覆盖**：覆盖对账只沿静态导入追调用链，追不到横扫用例——只登记、没有任何用例引用这个路径的端点仍会列在未覆盖清单里
（备注「沿调用链找不到调用它的用例」）。要么按上表写正向用例，要么在 `coverage-notes.json` 里写原因编码与手工测试建议。

**业务自定义 scope**：业务端点声明了自己的 scope（如 `biz:order:create`）时，在那一行的 `scopes` 里原样写上——底座（Admin 模板 ≥ 0.0.86 随包下发）会为每组 scope 组合各造一把 API Key、按行换 Key 横扫，不用再登记 `knownDefects`；没升级的底座才按已知缺陷登记 `E2E-LIM-001`，并在业务用例里钉住真实行为（无 / 错 scope → 401 / 403）。边界：管理端 / 小程序两枚带 scope 的令牌仍只按 `demo:echo` 造。

## 4. 编号与落点

- **编号**：`BIZ-<模块>-NNN`，如 `BIZ-ORDER-001`。模块段 1 ~ 3 段大写字母 / 数字，全项目内不重复；避开框架占用的前缀
  （`FLOW-` / `APP-` / `MP-` / `SEC-` / `LOG-` / `PERM-` / `CONC-` / `I18N-` 等——拿不准就在 `e2e/` 下 `grep` 一遍已有用例的标题）。
  同一基号下的子用例用字母后缀：`BIZ-ORDER-001-a`、`BIZ-ORDER-001-b`。
- **完整编号唯一**。`node --test env/test-id-uniqueness.test.mjs` 会连同 `business/` 一起扫，撞号即红——所以新编号先
  `grep` 一遍前缀，从该模块现有最大号往后排，不跳号复用。
- **标题**：编号写在标题开头，后接一句话说清「前提 + 预期」——`BIZ-ORDER-003: 金额为负时提交被拒，提示「金额必须大于 0」`。
  没有编号的用例在跨轮比对与报告里只能按「文件 + 标题」对齐，容易错位。
- **落点平铺**：spec 直接放在 `e2e/business/` 或 `e2e/business/minigram/` 下，不要再往下分子目录（守护不扫更深的子目录，
  Playwright 却照样会跑）。项目自有的辅助放在 `e2e/business/` 下的非 spec 文件里（如 `business/order-api.ts`、`business/pages/OrderPage.ts`）。
- **前缀登记**：在 `e2e/business/README.md` 里记一张本项目的模块前缀表（这个文件归项目），新人接手时不用翻代码。

## 5. 文件骨架

以「订单管理」为例。业务接口、页面、字段按项目实际替换；夹具、造数、等待的用法照抄。

```ts
// e2e/business/order-api.ts —— 订单模块的业务接口封装。helpers/ 归模板所有，不要往里加方法；
// 项目的业务端点在这里包。ApiClient 没覆盖的用 getRaw / postRaw（路径相对后端基地址）。
// 后端只允许 GET / POST（删除也是 POST /delete/{id}），不需要 PUT / DELETE。
import type { ApiClient } from '../helpers/api-client'

export function orderApi(adminApi: ApiClient) {
  return {
    create: (payload: object) => adminApi.postRaw('/api/manager/order/create', payload),
    detail: (id: number) => adminApi.getRaw(`/api/manager/order/${id}`),
    // 清理钩子的类型是 () => Promise<void>：这里把响应丢掉，别把 APIResponse 塞进 cleanups
    remove: async (id: number): Promise<void> => {
      await adminApi.postRaw(`/api/manager/order/delete/${id}`, {})
    },
  }
}
```

```ts
// e2e/business/order.spec.ts
import { test, expect } from '../fixtures'
import { activateUser, createDept } from '../helpers/accounts'
import { createTestRole, createTestUser, TEST_PASSWORD, uniqueId } from '../helpers/test-data'
import { waitForElMessage } from '../helpers/wait'
import { AdminLayout } from '../pages/AdminLayout'
import { OrderPage } from './pages/OrderPage'
import { orderApi } from './order-api'

test.describe('BIZ-ORDER — 订单管理', () => {
  const cleanups: (() => Promise<void>)[] = []
  // 清理钩子写成幂等：全并行下同一文件的 afterAll 可能跑多次，逐条删除各带 catch
  test.afterAll(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup().catch(() => {})
  })

  test('BIZ-ORDER-001: 新增订单后详情回读一致', async ({ adminApi, request }) => {
    const api = orderApi(adminApi)
    const orderNo = `E2E-${uniqueId()}`
    const created = await api.create({ order_no: orderNo, amount: 100 })
    expect(created.status()).toBe(200)
    const id = ((await created.json()) as { id: number }).id
    cleanups.push(() => api.remove(id))

    expect(((await (await api.detail(id)).json()) as { order_no: string }).order_no).toBe(orderNo)
  })

  test('BIZ-ORDER-002: 界面新增订单后，按编号搜出来只有这一条', async ({ adminApi, adminPage, request }) => {
    const api = orderApi(adminApi)
    const orderNo = `E2E-${uniqueId()}`
    await new AdminLayout(adminPage).navigateToMenuByText('订单管理') // 等路由落地、菜单激活才返回
    const page = new OrderPage(adminPage)

    // 提示条约 3 秒消失：等待要在触发动作【之前】创建
    const saved = waitForElMessage(adminPage, '操作成功')
    const created = adminPage.waitForResponse(res => res.url().includes('/api/manager/order/create') && res.request().method() === 'POST')
    await page.fillForm({ order_no: orderNo, amount: 100 })
    await page.submit()
    await saved
    const orderId = ((await (await created).json()) as { id: number }).id
    cleanups.push(() => api.remove(orderId))

    // 「列表 == 某个集合」用页面自己那次请求的响应体，不拿两次请求之间的世界做断言
    const listed = adminPage.waitForResponse(res => res.url().includes('/api/manager/order/list') && res.request().method() === 'GET')
    await page.search(orderNo)
    const body = (await (await listed).json()) as { list: { order_no: string }[] }
    expect(body.list.map(row => row.order_no)).toEqual([orderNo])
  })

  test('BIZ-ORDER-003: 没有「新增」权限的账号进得了页面、看不到「新增」按钮，直接调接口是 403', async ({ adminApi, request, authenticatedPage }) => {
    // 受限账号：临时部门 → 只挂「订单管理」所在目录与页面菜单、不挂「新增」按钮的角色 → 用户 → 激活
    //（后台新建的用户首登强制改密，改密前鉴权接口一律 403）
    const deptId = await createDept(adminApi)
    const orderMenu = (await adminApi.getMenuList()).find(menu => menu.menu_name === '订单管理')
    if (!orderMenu) throw new Error('菜单里找不到「订单管理」：先确认菜单已同步')
    const role = await adminApi.createRole({ ...createTestRole(), dept_id: deptId })
    await adminApi.assignRoleMenus(role.id, [orderMenu.parent_id, orderMenu.id].filter(id => id > 0))
    const user = createTestUser({ dept_id: deptId, role_ids: [role.id] })
    await adminApi.createUser(user)
    const userId = (await adminApi.getUserList({ user_name: user.user_name })).list[0]?.id
    if (!userId) throw new Error(`用户 ${String(user.user_name)} 没建出来`)
    cleanups.push(() => adminApi.deleteUser(userId), () => adminApi.deleteRole(role.id), () => adminApi.deleteDept(deptId))

    const limited = await activateUser(request, String(user.user_name), TEST_PASSWORD)
    const denied = await limited.api.postRaw('/api/manager/order/create', { order_no: `E2E-${uniqueId()}`, amount: 100 })
    expect(denied.status()).toBe(403)

    const { page } = await authenticatedPage(String(user.user_name), limited.password)
    await new AdminLayout(page).navigateToMenuByText('订单管理')
    const orderPage = new OrderPage(page)
    await orderPage.container.waitFor({ state: 'visible' })
    await expect(orderPage.addButton).toBeHidden() // v-permission 是 display:none，元素还在 DOM 里
  })
})
```

骨架里业务相关的三样按项目实际替换：`order-api.ts` 里的端点路径与字段、`OrderPage`（项目自有的页面对象，放 `business/pages/`，
写法参照框架的 `pages/system/`）里的定位器与操作方法、菜单名「订单管理」。夹具、造数、等待、受限账号的造法照抄——
这段骨架对底座的夹具与辅助 API 做过类型检查，照抄不会在 `tsc` 上出错。

项目自有的页面对象最小形态：

```ts
// e2e/business/pages/OrderPage.ts
import type { Locator, Page } from '@playwright/test'
import { confirmMessageBox } from '../../helpers/wait'

export class OrderPage {
  readonly container: Locator
  readonly addButton: Locator

  constructor(private readonly page: Page) {
    this.container = this.page.locator('.order-page')
    this.addButton = this.page.getByRole('button', { name: '新增' })
  }

  async fillForm(_data: { order_no: string; amount: number }): Promise<void> {
    /* 按 label / placeholder 填表，定位器从真实 DOM 里读 */
  }

  async submit(): Promise<void> {
    /* 点「确定」；弹窗关闭要等表单卸载干净（toHaveCount(0)） */
  }

  async search(_keyword: string): Promise<void> {
    /* 填关键字 → 点搜索；先等这次查询的列表请求返回，再等加载遮罩消失 */
  }

  /** 带二次确认的启停：点行内按钮 → 确认框里点确定 → 请求才发出（点完直接等接口会等到超时） */
  async toggleActive(rowId: number, enable: boolean): Promise<void> {
    const row = this.page.locator('.el-table__row').filter({ hasText: String(rowId) })
    await row.getByRole('button', { name: enable ? '启用' : '停用' }).click()
    await confirmMessageBox(this.page)
  }
}
```

### 小程序业务用例骨架

小程序用例与页面对象只通过 `mp` 夹具与底座的 `MpRuntime` 操作界面，不区分运行时——跑微信还是 H5 由底座决定
（默认微信，见 SKILL.md 的微信运行时引导）。spec 平铺在 `e2e/business/minigram/`，页面对象放
`e2e/business/pages/minigram/`：

```ts
// e2e/business/minigram/order.spec.ts
import { test } from '../../fixtures'
import { MinigramLoginPage } from '../../minigram/pages/LoginPage'
import { OrderPage } from '../pages/minigram/OrderPage'

test('BIZ-MP-ORDER-001: 登录后进入订单页能看到列表', async ({ mp, adminApi, request }) => {
  // 造数与登录照框架的写法；mp 是全新会话，运行时由底座决定
})
```

```ts
// e2e/business/pages/minigram/OrderPage.ts
import type { MpRuntime } from '../../../minigram/runtime'

export class OrderPage {
  constructor(private readonly mp: MpRuntime) {}
  open() { return this.mp.open('/pages/order/index') }
  expectVisible() { return this.mp.expectVisible({ selector: '.order-page' }) }
  expectRow(text: string) { return this.mp.expectVisible({ selector: '.order-row', text }) }
}
```

`MpRuntime` 的操作清单（接口定义在底座的 `minigram/runtime/types.ts`，随模板下发——永远以项目里那份为准）：

| 操作 | 说明 |
|---|---|
| `open(path, query?)` | 进入某页，页面栈只剩该页 |
| `reenter()` | 重新进入当前页 |
| `expectPath(pattern)` | 断言当前路径 |
| `count / texts` | 取元素数量 / 文本列表 |
| `expectVisible / expectHidden / expectCount / expectText / expectTextContains` | 元素断言，都接收 `{ selector, text? }` 与可选的页面根选择器 |
| `tap` | 点元素 |
| `input(placeholder, value)` | 按占位符填输入框 |
| `accessToken / refreshToken` | 取当前会话的两枚令牌 |
| `waitApiResponse(method, 路径片段)` | 等接口返回——Promise 要在触发动作**之前**创建 |
| `expectToast(文本)` | 断言提示条，动作之后**立刻**调用 |
| `pickActionSheet(触发元素, 选项文字)` | 触发动作面板并选中选项 |
| `captchaImageToken()` | 取验证码图「换一张就会变的标识」 |
| `screenshot(path?)` | 截图 |
| `kind` | `'h5' \| 'wechat'`，只用于报告与诊断文案 |

## 6. 写法约定（底座契约，必须遵守）

来自 `e2e/README.md`「写用例的约定」，都是并行 + Element Plus 下踩出来的：

- **不拿两次请求之间的世界做断言**：并行时别的 worker 随时在增删数据。列表 == 集合，用页面自己那次请求的响应体。
- **不用固定等待**（`waitForTimeout`），不把步骤包进 `if (await xxx.isVisible())`——条件不满足时用例什么也不做就通过了。
  等界面用自动重试的 `expect`；前置数据用接口造，取不到直接报错。
- **提示条**（ElMessage）约 3 秒消失：`waitForElMessage(page, text)` 在触发动作**之前**创建。
- **进页面**用 `AdminLayout.navigateToMenu / navigateToMenuByText`（内部等路由落地）。路由页面是懒加载的，点完菜单立刻读页面
  会读到上一个页面；`networkidle` 与菜单激活态都不代表路由已经切换。
- **权限指令** `v-permission` 无权限时是 `display:none`：断言 `toBeHidden()`，不是数量为 0。
- **令牌作废类**用例（改权限、停用后页面被踢）：先 `waitPastTokenIssuedSecond` 等过页面会话 access 与 refresh 两枚令牌的签发秒。
- **清理钩子幂等**，不依赖 `beforeAll` 建的共享数据跨用例存活。
- **断言写枚举成员**（`helpers/enums.ts`），不写 `=== 0` 这类裸数字。
- **不出现开发端口字面量**（`localhost:5000` 等）：`global-setup` 的静态守卫会拒绝运行。地址一律取 `buildConfig()`。
- **树形表格**折叠的子行在 DOM 里只是不可见（断言 `toBeHidden()`）；`el-tree` 折叠的子节点不在 DOM 里（取全量要先展开）；
  树形下拉用 `waitForTreeSelectPanel(select)`。
- **`el-select` 连选**：点候选前等可见下拉只剩 1 个（`await expect(page.locator('.el-select-dropdown:visible')).toHaveCount(1)`），选后等它归 0
  再碰下一个下拉。上一个下拉的离场过渡期里它仍是 `:visible`，「可见下拉里的候选」取 `.first()` 会解析到旧下拉里的同名候选
  （两个下拉都有 `10:00` 时必现），而且之后不会重新解析。
- **带二次确认的按钮**（启停、删除、批量操作）：点完先 `confirmMessageBox(page)`（`helpers/wait.ts`）再等接口——
  照抄「点行内按钮 → 等接口」会一直等到超时。页面对象里的启停写法见第 5 节骨架。
- **操作日志**：后台任务按批次周期落库，`waitForOperLog` 的等待上限比用例默认超时宽，所以一条用例连等两条以上必超时。
  这类用例在开头 `test.setTimeout(<毫秒>)`，预算按「等待条数 × 批次周期」放大（现行数字见 [ts-test-index](ts-test-index.md) 的时序快照）。
- 产品缺陷按惯例隔离：用例体第一行 `test.fixme(true, '<原因，日期，缺陷编号>')`；禁止 `test.skip()`，禁止放宽断言。

**小程序侧**（`business/minigram/` 与 `business/pages/minigram/`）：

- **只写一份**：小程序用例通过 `mp` 夹具与页面对象操作界面，不直接用 Playwright 的 `page` / `browser`，也不按
  运行时写分支；跑哪一端由底座决定（默认微信）。
- **需要新的界面操作**：加到底座的 `MpRuntime` 接口并同时实现两端——那是框架文件，项目里不改；把自己的需要记进
  报告「被动发现」，用例里先用已有的操作组合。
- **仅微信的功能**：用例体第一行 `wechatOnly(mp, '<原因>')`（从 `minigram/runtime` 导入）；H5 运行时下它会带着
  原因显示为跳过——这是对「禁止 test.skip()」的唯一例外，只能经这个声明表达。
- **页面对象放哪**：`e2e/business/pages/minigram/`，构造函数只接收 `MpRuntime`；spec 仍平铺在 `e2e/business/minigram/`。

写完过两道静态检查（在 `e2e/` 下）：

```bash
npx tsc --noEmit -p tsconfig.json            # 0 错误
node --test env/test-id-uniqueness.test.mjs  # 编号唯一
```

## 7. 用例清单与缺口（`cases.md` → 确认门 → 覆盖对账）

用例清单写进 `e2e/business/cases.md`（归项目所有），**先于 spec 存在**：确认门前状态是「待确认」，确认后按结果落地、状态改「已落地」或
`accepted-risk`（用户砍掉的、单测已覆盖的）。落地后它是工作文件，结果状态以 report / coverage 为准，不回头维护；下一轮在同一份上增量。

| 编号 | 用例 | 类型 | 依据 | 状态 |
|---|---|---|---|---|
| BIZ-ORDER-001 | 新增订单后列表与详情回读一致 | 正向 | `OrderController.Create` | 已落地 |
| BIZ-ORDER-003 | 无权限账号看不到入口、接口 403 | 权限负向 | `[PermissionAuthorize("order:add")]` | 已落地 |
| BIZ-ORDER-004-b | 备注 51 字被拒 | 边界 | `OrderModel.Remark` `HasMaxLength(50)` | accepted-risk（用户：本期不测） |

推不出的缺口不用自己另列清单——`coverage` 会把「没有任何用例引用的端点」机械地找出来，你只要在 `coverage-notes.json` 里
给它们写原因编码与手工测试建议（见 [coverage](coverage.md)）；本次改动涉及的跨模块流程用 `add` 加进清单，清单里标 `accepted-risk`
的项也用 `add` 登记成测点。「可枚举但没测」不算覆盖，如实写「未覆盖」。

## 8. 自检清单

- [ ] 用例清单（`cases.md`）已过确认门：给用户看过，落地结果与确认一致；砍掉的项标 `accepted-risk`
- [ ] 可测清单里的每个端点都有至少一条正向用例，带权限串的都有权限负向
- [ ] 每个受约束的字段都有边界变体（或有「单测已覆盖」/「规格缺口」的标注）
- [ ] 新增 / 变更的端点都登记进了 `e2e/business/permission-matrix.mjs`，`codes` 与标注一致、权限码都定义在菜单 / 按钮上（`PERM-LEDGER-001 / 002` 不红）
- [ ] 按 ID 操作的端点都有 `[越权]` 用例，或在 `security-matrix.mjs` 标了 `none` + 原因
- [ ] Service 里每个校验分支都有对应用例，或在 `coverage-notes.json` 里给了原因编码与手工测试建议
- [ ] 编号 `BIZ-` 前缀、全项目唯一、标题一句话说清前提与预期
- [ ] spec 平铺在 `e2e/business/`（或 `business/minigram/`），辅助文件是非 spec 文件
- [ ] `tsc` 0 错误、编号守护通过
- [ ] 只动了 `e2e/business/` 与 `e2e/target.json`
- [ ] 子集跑过：`start <项目根> --grep BIZ-ORDER --project=admin`（小程序侧加 `--project=minigram`）
