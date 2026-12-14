# 用例设计（阶段 2）——从端点、权限标注与校验规则推导业务用例

只做一件事：把**本次改动**写成 `e2e/business/` 里可执行的用例。不为没改动的功能补用例，不改框架用例。
产物是一份「用例清单」（写进报告的「覆盖与缺口」）和落地的 spec 文件。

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
| 模块规格 | `backend/src/Admin/spec.md`、前端流程产出的页面规格（`specs/*.md`，有就读） | 业务规则、状态流转、页面该有的交互 |
| Controller | `[Route]` / `[Http*]`、`[PermissionAuthorize("…")]`、`[OperLog]`、`[ProducesResponseType]` | 端点清单、权限串（可写多个——**任一满足即通过**）、哪些写接口落操作日志 |
| Service | 创建 / 更新 / 删除里的每个校验分支（抛 400 / 403 / 404 的每一处）、事务、缓存失效 | 负向用例；并发与缓存相关的用例 |
| 前端页面 | `v-permission`、表单校验规则、路由与菜单 | 界面入口是否可见、提交前有没有界面拦截 |
| 菜单与权限数据 | 菜单同步（`MenuSync`）里的权限标识 | 权限串挂在哪个菜单下——造「有权限 / 没权限」的角色时要用 |

读不到规格就以代码为准，并在清单里注明「依据：代码」。

## 3. 推导规则

从上表的每一项至少推出下面的用例。不设条数指标，设的是「每个来源都有交代」——推不出的写进缺口。

| 来源 | 至少要有 | 断言要点 |
|---|---|---|
| 每个端点 | 一条正向 | 接口返回符合 `ProducesResponseType`；写操作后**回读**（详情 / 列表）与提交的一致 |
| 界面能走到的功能 | 一条界面正向 | 从侧边栏进页面 → 操作 → 界面回读（表格、详情、提示条），不只测接口 |
| `[PermissionAuthorize("x:y:z")]` | 一条权限负向 | 不授该权限的账号：接口 403；界面上入口 `toBeHidden()`（`v-permission` 是 `display:none`，元素还在 DOM 里，不能用数量为 0） |
| 多个 `[PermissionAuthorize]` | 一条「只授其一」 | 只授其中一个权限串也应通过（任一满足即通过） |
| 权限串挂在菜单下 | （随上一行） | 受限账号通过「角色 → 菜单」造出来：`createRole` + `assignRoleMenus` + `createUser` + `activateUser`（骨架里有） |
| Service 的每个校验分支 | 每个分支一条字段负向 | 传非法值 → 4xx + 接口的错误说明；界面上提交被拦、提示文案对得上 |
| 数据范围（部门范围） | 一条越范围 | 只能看到 / 操作自己范围内的数据：拿范围外的 ID 查不到或被拒 |
| 唯一性约束 | 一条重复提交 | 第二次被拒（409 / 400），数据不重复 |
| 被引用的记录 | 一条删除保护 | 被引用时删除被拒（若后端有此守卫） |
| 状态流转 | 每个分支一条 | Service 里每个 `if` / `switch` 分支至少一条：允许的流转成功，不允许的被拒 |
| `[OperLog]` | 一条日志核对 | 操作日志里出现对应记录（后台批量落库，用 `helpers/oper-log.ts` 的 `waitForOperLog`，超时已放宽）。挑记录的谓词用 ASCII 标识——`request_url` 里的路径 + 新建记录的 id；别用中文去匹配 `request_param`（后端序列化时中文不保真，实测按中文名匹配永远不命中） |
| 微服务端点 | 同上 | 起环境时加 `--with-service`，地址取 `buildConfig().service.baseUrl` |

**断言的是行为，不是实现**：断言「提交后列表里出现这一条」，不断言「调用了哪个 Service 方法」。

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
// 项目的业务端点在这里包。ApiClient 没覆盖的用 getRaw / postRaw（路径相对后端基地址），
// PUT / DELETE 用 Playwright 的 request 夹具带 adminApi.getAccessToken() 自己发。
import type { APIRequestContext } from '@playwright/test'
import { buildConfig } from '../env/e2e.config.mjs'
import type { ApiClient } from '../helpers/api-client'

export function orderApi(adminApi: ApiClient, request: APIRequestContext) {
  const base = buildConfig().backend.baseUrl
  const auth = { Authorization: `Bearer ${adminApi.getAccessToken()}` }
  return {
    create: (payload: object) => adminApi.postRaw('/api/manager/order/create', payload),
    detail: (id: number) => adminApi.getRaw(`/api/manager/order/${id}`),
    async remove(id: number): Promise<void> {
      await request.delete(`${base}/api/manager/order/delete/${id}`, { headers: auth })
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
    const api = orderApi(adminApi, request)
    const orderNo = `E2E-${uniqueId()}`
    const created = await api.create({ order_no: orderNo, amount: 100 })
    expect(created.status()).toBe(200)
    const id = ((await created.json()) as { id: number }).id
    cleanups.push(() => api.remove(id))

    expect(((await (await api.detail(id)).json()) as { order_no: string }).order_no).toBe(orderNo)
  })

  test('BIZ-ORDER-002: 界面新增订单后，按编号搜出来只有这一条', async ({ adminApi, adminPage, request }) => {
    const api = orderApi(adminApi, request)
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

## 7. 覆盖与缺口清单（交给报告）

用例清单是一张表，写进报告的「覆盖与缺口」一节：

| 编号 | 用例 | 类型 | 依据 | 状态 |
|---|---|---|---|---|
| BIZ-ORDER-001 | 新增订单后列表与详情回读一致 | 正向 | `OrderController.Create` | 已落地 / 已通过 |
| BIZ-ORDER-003 | 无权限账号看不到入口、接口 403 | 权限负向 | `[PermissionAuthorize("order:add")]` | 已隔离（缺陷 PD1） |

缺口同样要列并写原因（常见原因与写法见 [report-format](report-format.md)「覆盖与缺口」）。
「可枚举但没测」不算覆盖，如实写「未覆盖」。

## 8. 自检清单

- [ ] 可测清单里的每个端点都有至少一条正向用例，带权限串的都有权限负向
- [ ] Service 里每个校验分支都有对应用例，或写进了缺口清单
- [ ] 编号 `BIZ-` 前缀、全项目唯一、标题一句话说清前提与预期
- [ ] spec 平铺在 `e2e/business/`（或 `business/minigram/`），辅助文件是非 spec 文件
- [ ] `tsc` 0 错误、编号守护通过
- [ ] 只动了 `e2e/business/` 与 `e2e/target.json`
- [ ] 子集跑过：`start <项目根> --grep BIZ-ORDER --project=admin`（小程序侧加 `--project=minigram`）
