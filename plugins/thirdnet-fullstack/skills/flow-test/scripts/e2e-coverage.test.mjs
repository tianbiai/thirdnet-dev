// e2e-coverage.mjs 的单测：node --test skills/flow-test/scripts/e2e-coverage.test.mjs
// 覆盖对账的每个环节都是纯函数，这里逐个对着真实形态验：Controller 源码按模板写法写，
// 套件源码按 case-design.md 的骨架写，Playwright JSON 报告的形状与编排器单测里的样例一致
// （spec.line 从 1 起，与源码里的用例声明行同口径）。最后用 main(['coverage', …]) 在临时目录搭最小项目走通两个通道。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { extractTestId, main, parseArgs, nextStepOf } from './e2e-orchestrator.mjs'
import {
  attributeEndpoints,
  attributePages,
  buildCoverage,
  caseLedgerOf,
  caseTotals,
  enclosingName,
  endpointMatcher,
  importClosure,
  ledgerFromPython,
  ledgerFromReport,
  listPages,
  parseControllers,
  parseSuiteSources,
  renderCoverageMarkdown,
  renderReportBlock,
  runCoverage,
  scopeOf,
  summarizeCoverage,
} from './e2e-coverage.mjs'

const idOf = extractTestId
const write = (root, rel, text) => {
  const file = path.join(root, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  return file
}
const tmp = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix))
const lineOf = (text, needle) => {
  const index = text.split('\n').findIndex(line => line.includes(needle))
  assert.ok(index >= 0, `样例里找不到「${needle}」`)
  return index + 1
}

const CONTROLLERS = `using Microsoft.AspNetCore.Mvc;

namespace Demo.Admin.APIService.Controllers.Manager
{
    /// <summary>
    /// 订单管理控制器
    /// </summary>
    [Route("api/manager/order")]
    public class OrderManagerController : AdminControllerBase
    {
        private const int MaxRows = 5000;

        public OrderManagerController(OrderService service) { }

        [ProducesResponseType(typeof(PageListInfo<List<OrderItem>>), 200)]
        [PermissionAuthorize("order:list")]
        [HttpGet("list")]
        public async Task<IActionResult> GetList([FromQuery] OrderQuery query, CancellationToken ct)
        {
            var result = await _service.GetList(query, ct);
            if (result == null) { return BadRequest(new { message = "{HttpGet(\\"fake\\")}" }); }
            return Ok(result);
        }

        [PermissionAuthorize("order:query")]
        [HttpGet("{id}")]
        public async Task<IActionResult> Detail(long id) => Ok(await _service.Get(id));

        // [HttpGet("list-all")]
        // [PermissionAuthorize("order:all")]
        // public async Task<IActionResult> ListAll() => Ok("")

        /* [HttpGet("commented")] public IActionResult Commented() => Ok(null) */

        [PermissionAuthorize("order:add", "order:edit")]
        [HttpPost("create")]
        public async Task<IActionResult> Create([FromBody] OrderCreate input) => Ok(new { id = 1 });

        [HttpPost("delete/{id}")]
        public async Task<IActionResult> Delete(long id) => Ok(null);

        private sealed record TempRow(long Id, string Name);

        [HttpPut("legacy")]
        public async Task<IActionResult> Legacy() => Ok(null);

        [ProducesResponseType(
            typeof(PageListInfo<List<OrderItem>>), 200)]
        [HttpGet("multi")]
        public async Task<IActionResult> Multi() => Ok(null);
    }

    public abstract class AdminControllerBase : ControllerBase
    {
        [HttpGet("ping")]
        public IActionResult Ping() => Ok(1)
    }

    [Route("api/app/[controller]")]
    public class AppBoardController : ControllerBase
    {
        [AllowAnonymous]
        [HttpPost]
        public IActionResult Board() => Ok(null)
    }

    public class NoRouteController : ControllerBase
    {
        [HttpGet("relative")]
        public IActionResult X() => Ok(null)
    }
}`

const endpointsOfOrder = () => parseControllers([{ file: 'Controllers/Manager/OrderManagerController.cs', text: CONTROLLERS }]).flatMap(item => item.endpoints)

test('parseControllers：类路由 + 动作模板 + 权限串；抽象类、注释掉的不算；[controller] 与无模板动作；拼不出路由的记 problem', () => {
  const controllers = parseControllers([{ file: 'Controllers/Manager/OrderManagerController.cs', text: CONTROLLERS }])
  const byName = Object.fromEntries(controllers.map(item => [item.controller, item]))
  assert.deepEqual(Object.keys(byName).sort(), ['AppBoardController', 'NoRouteController', 'OrderManagerController'])

  const order = byName.OrderManagerController.endpoints
  assert.deepEqual(order.map(item => `${item.method} ${item.route}`), [
    'GET /api/manager/order/list',
    'GET /api/manager/order/{id}',
    'POST /api/manager/order/create',
    'POST /api/manager/order/delete/{id}',
    'PUT /api/manager/order/legacy',
    'GET /api/manager/order/multi',
  ])
  assert.deepEqual(order[0].permissions, ['order:list'])
  assert.equal(order[0].action, 'GetList')
  assert.deepEqual(order[2].permissions, ['order:add', 'order:edit'])
  assert.deepEqual(order[3].permissions, [])
  // 抽象基类不产出端点（整个类都不出现在清单里）
  assert.equal(byName.AdminControllerBase, undefined)
  assert.ok(!controllers.some(item => item.endpoints.some(endpoint => endpoint.route.endsWith('/ping'))))
  // [controller] 记号换成类名去掉 Controller；[HttpPost] 不带模板时路由就是类路由
  assert.deepEqual(byName.AppBoardController.endpoints.map(item => `${item.method} ${item.route} ${item.allowAnonymous}`), ['POST /api/app/AppBoard true'])
  // 没有类路由、动作模板又不是绝对路径：进 problems，不进清单
  assert.deepEqual(byName.NoRouteController.endpoints, [])
  assert.equal(byName.NoRouteController.problems.length, 1)
  assert.ok(byName.NoRouteController.problems[0].includes('没有 [Route]'))
})

test('endpointMatcher：参数段吃掉一段，但不吃同级静态兄弟；前后要有边界；路径中间出现的不算', () => {
  const siblings = ['/api/manager/order/list', '/api/manager/order/{id}', '/api/manager/order/create']
  const detail = endpointMatcher('/api/manager/order/{id}', siblings)
  assert.ok(detail.test("getRaw(`/api/manager/order/${created}`)"))
  assert.ok(detail.test("'/api/manager/order/123'"))
  assert.ok(!detail.test("'/api/manager/order/list'"), 'list 是另一个端点，不算命中 {id}')
  assert.ok(!detail.test("'/api/manager/order/undefined'"))
  // 更长的兄弟路径（/order/delete/{id}）开头那段也不能当成 {id}
  assert.ok(!endpointMatcher('/api/manager/order/{id}', [...siblings, '/api/manager/order/delete/{id}']).test('`/api/manager/order/delete/${1}`'))
  assert.ok(!detail.test("'/api/manager/order/123/roles'"), '参数段后面不能再往下一层')
  const list = endpointMatcher('/api/manager/order/list', siblings)
  assert.ok(list.test('`/api/manager/order/list${queryString(params)}`'))
  assert.ok(list.test("'/api/manager/order/list?page=1'"))
  assert.ok(!list.test("'/api/manager/order/list-all'"), '后面接单词字符是更长的路径')
  assert.ok(!list.test("'/x/api/manager/order/list'"), '前面紧贴路径字符不算')
  assert.ok(list.test('`${baseUrl}/api/manager/order/list`'))
  assert.ok(endpointMatcher('/api/manager/user/{id}/roles', []).test('`/api/manager/user/${userId}/roles`'))
  assert.ok(!endpointMatcher('/api/manager/user/{id}/roles', []).test('`/api/manager/user/${userId}`'))
})

test('parseSuiteSources：用例声明行与编号、路径字面量、相对导入解析、pages/ 下的页面对象；describe / use / step 不算用例', () => {
  const files = [
    { file: 'business/order.spec.ts', text: [
      "import { test, expect } from '../fixtures'",
      "import { orderApi } from './order-api'",
      "import { OrderPage } from './pages/OrderPage'",
      "import { URLS } from '../helpers/urls'",
      "test.describe('BIZ-ORDER — 订单管理', () => {",
      "  test.use({ viewport: { width: 1280 } })",
      "  test.beforeAll(async () => {})",
      "  test('BIZ-ORDER-001: 新增订单后详情回读一致', async ({ adminApi }) => {",
      "    const created = await adminApi.postRaw('/api/manager/order/create', { order_no: 'E2E-1' })",
      "    test.step('内部步骤', async () => {})",
      "    const detail = await adminApi.getRaw(`/api/manager/order/${created}`)",
      "  })",
      "  test(`BIZ-ORDER-002: 界面新增订单`, async ({ adminPage }) => {",
      "    const page = new OrderPage(adminPage)",
      "    await adminPage.goto(URLS.root)",
      "  })",
      '})',
    ].join('\n') },
    { file: 'business/order-api.ts', text: "import type { ApiClient } from '../helpers/api-client'\nimport x from './missing'\nexport const BOARD_URL = '/api/app/AppBoard'\n" },
    { file: 'helpers/urls.ts', text: "export const URLS = { root: '/system/user' }\n" },
    { file: 'business/pages/OrderPage.ts', text: "import type { Locator, Page } from '@playwright/test'\nexport class OrderPage {\n  constructor(page) {}\n}\n" },
    { file: 'minigram/pages/HomePage.ts', text: 'export class HomePage {}\n' },
    { file: 'helpers/api-client.ts', text: 'export class ApiClient {}\n' },
  ]
  const suite = parseSuiteSources(files, { idOf })
  const spec = suite.specs.find(item => item.file === 'business/order.spec.ts')
  assert.deepEqual(spec.tests.map(item => item.id), ['BIZ-ORDER-001', 'BIZ-ORDER-002'])
  assert.equal(spec.tests[0].line, 8)
  assert.equal(spec.tests[1].line, 13)
  const literals = suite.literals.filter(item => item.file === 'business/order.spec.ts').map(item => item.text)
  assert.ok(literals.includes('/api/manager/order/create'))
  assert.ok(literals.includes('/api/manager/order/${created}'))
  assert.ok(suite.literals.some(item => item.file === 'helpers/urls.ts' && item.text === '/system/user'))
  // 相对导入能解析的落到具体文件；解析不了的（./missing）不进 imports；包名不解析
  assert.deepEqual(suite.imports['business/order.spec.ts'], ['business/order-api.ts', 'business/pages/OrderPage.ts', 'helpers/urls.ts'])
  assert.deepEqual(suite.imports['business/order-api.ts'], ['helpers/api-client.ts'])
  assert.deepEqual(suite.pageObjects.map(item => `${item.area}:${item.name}`), ['admin:OrderPage', 'minigram:HomePage'])
  const closure = importClosure(suite)
  assert.deepEqual([...closure['business/order.spec.ts']].sort(), ['business/order-api.ts', 'business/pages/OrderPage.ts', 'helpers/api-client.ts', 'helpers/urls.ts'])
})

test('enclosingName：同一行的对象成员 / 方法名优先，否则取上一行缩进更浅的具名声明，遇到无名的结构行就是文件级', () => {
  const lines = [
    "import type { ApiClient } from './api-client'",
    'export function employeeApi(adminApi: ApiClient) {',
    '  return {',
    '    detail: (id) => adminApi.getRaw(`/api/x/${id}`),',
    '    list: (params) =>',
    '      adminApi.getRaw(`/api/x/list${params}`),',
    '  }',
    '}',
    'export const csvHeader = () =>',
    "  'a,b'",
    'const BASE =',
    "  '/api/y'",
    'export function setup(api) {',
    '  return {',
    "    health: api.getRaw('/api/y/health'),",
    '  }',
    '}',
  ]
  assert.deepEqual(enclosingName(lines, 3), { name: 'detail', kind: 'call' })
  assert.deepEqual(enclosingName(lines, 5), { name: 'list', kind: 'call' })
  assert.deepEqual(enclosingName(lines, 8), { name: 'csvHeader', kind: 'call' })
  assert.deepEqual(enclosingName(lines, 10), { name: 'BASE', kind: 'value' })
  assert.deepEqual(enclosingName(lines, 13), { name: 'setup', kind: 'call' }, '无名结构行（return {）自身往上仍能找到函数名')
  assert.equal(enclosingName(lines, 14), null, '字面量落在 return { 里面的匿名成员上：文件级')
})

/** 按给定的「文件 + 行 + 状态」拼一份 Playwright JSON 报告（不给状态就是通过） */
const reportOf = rawItems => {
  const items = rawItems.map(item => ({ ...item, status: item.status ?? 'expected' }))
  return {
    stats: { startTime: '2026-12-17T12:00:00.000Z', duration: 1000, expected: items.length, skipped: 0, unexpected: 0, flaky: 0 },
    suites: items.map(item => ({
      title: item.file,
      file: item.file,
      column: 0,
      line: 0,
      suites: [{
        title: '组',
        suites: [{
          title: '子组',
          specs: [{
            title: item.title,
            ok: item.status === 'expected',
            line: item.line,
            column: 3,
            tests: [{
              projectName: item.project ?? 'admin',
              status: item.status,
              annotations: item.annotations ?? [],
              results: item.ran === false ? [] : [{ status: item.status === 'expected' ? 'passed' : 'failed', duration: 1 }],
            }],
          }],
        }],
      }],
    })),
  }
}

const ORDER_SPEC = [
  "import { test, expect } from '../fixtures'",
  "import { orderApi } from './order-api'",
  '',
  "test.describe('BIZ-ORDER — 订单管理', () => {",
  "  test('BIZ-ORDER-001: 新增订单后详情回读一致', async ({ adminApi }) => {",
  "    const created = await adminApi.postRaw('/api/manager/order/create', { order_no: 'E2E-1' })",
  "    const detail = await adminApi.getRaw(`/api/manager/order/${created}`)",
  '  })',
  '',
  "  test('BIZ-ORDER-002: 列表', async ({ adminPage }) => {",
  "    await adminPage.waitForResponse(res => res.url().includes('/api/manager/order/list'))",
  '  })',
  '',
  "  test('BIZ-ORDER-003: 删除', async ({ adminApi }) => {",
  '    await adminApi.postRaw(`/api/manager/order/delete/${1}`, {})',
  '  })',
  '',
  "  test('BIZ-ORDER-004: 没有新增权限的账号调接口是 403', async ({ adminApi }) => {",
  "    const denied = await adminApi.postRaw('/api/manager/order/create', {})",
  '  })',
  '})',
].join('\n')
const ORDER_API = [
  "import type { ApiClient } from '../helpers/api-client'",
  '',
  'export function orderApi(adminApi: ApiClient) {',
  '  return {',
  '    list: (params) => adminApi.getRaw(`/api/manager/order/list${queryString(params)}`),',
  "    create: (payload) => adminApi.postRaw('/api/manager/order/create', payload),",
  '  }',
  '}',
  '',
  'export async function legacyPut(adminApi: ApiClient) {',
  "  return adminApi.postRaw('/api/manager/order/legacy', {})",
  '}',
  '',
  'export function setup(adminApi: ApiClient) {',
  '  return {',
  "    health: adminApi.getRaw('/api/manager/order/multi'),",
  '  }',
  '}',
].join('\n')
const HELPER_SPEC = [
  "import { test } from '../fixtures'",
  "import { legacyPut, orderApi, setup } from './order-api'",
  '',
  "test('BIZ-ORDER-010: 经 helper 新增', async ({ adminApi }) => {",
  '  await orderApi(adminApi).create({ order_no: "E2E-2" })',
  '})',
  '',
  "test('BIZ-ORDER-011: 经 helper 列表', async ({ adminApi }) => {",
  '  await orderApi(adminApi).list({})',
  '})',
  '',
  "test('BIZ-ORDER-012: 经 helper 调旧接口', async ({ adminApi }) => {",
  '  await legacyPut(adminApi)',
  '})',
  '',
  "test('BIZ-ORDER-013: setup', async ({ adminApi }) => {",
  '  await setup(adminApi)',
  '})',
].join('\n')

const suiteFixture = () => parseSuiteSources([
  { file: 'business/order.spec.ts', text: ORDER_SPEC },
  { file: 'business/order-helper.spec.ts', text: HELPER_SPEC },
  { file: 'business/order-api.ts', text: ORDER_API },
], { idOf })
/** 报告里的一条用例：needle 用来在源码里定位用例声明行，标题取该行的第一个字符串（编号从标题里来） */
const at = (text, file, needle, extra = {}) => {
  const line = lineOf(text, needle)
  const title = (text.split('\n')[line - 1].match(/['"`](.*?)['"`]/) ?? [, ''])[1]
  return { file, line, title, ...extra }
}

test('attributeEndpoints：用例体里的路径按行号精确归属；helper 里的按「具名声明 + 调用」推断；对不到用例的退到导入文件并标低置信', () => {
  const suite = suiteFixture()
  const ledger = ledgerFromReport(reportOf([
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-001"),
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-002"),
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-003"),
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-004"),
    at(HELPER_SPEC, 'business/order-helper.spec.ts', "test('BIZ-ORDER-010"),
    at(HELPER_SPEC, 'business/order-helper.spec.ts', "test('BIZ-ORDER-011"),
    at(HELPER_SPEC, 'business/order-helper.spec.ts', "test('BIZ-ORDER-012"),
    at(HELPER_SPEC, 'business/order-helper.spec.ts', "test('BIZ-ORDER-013"),
  ]), { idOf })
  const rows = attributeEndpoints({ endpoints: endpointsOfOrder(), suite, ledger })
  const byKey = Object.fromEntries(rows.map(row => [row.key, row]))
  // 精确归属：001 调了 create 与 {id}；004 也调了 create（负向 403，同样是命中）；010 经 helper 调了 create
  assert.equal(byKey['POST /api/manager/order/create'].status, 'covered')
  assert.equal(byKey['POST /api/manager/order/create'].evidence, 'literal')
  assert.deepEqual(byKey['POST /api/manager/order/create'].by, ['BIZ-ORDER-001', 'BIZ-ORDER-004', 'BIZ-ORDER-010'])
  assert.equal(byKey['POST /api/manager/order/create'].byCount, 3)
  assert.equal(byKey['GET /api/manager/order/{id}'].status, 'covered')
  assert.deepEqual(byKey['GET /api/manager/order/{id}'].by, ['BIZ-ORDER-001'])
  // 列表在 002 的用例体里（字面量），也在 helper 的 list 里（010/011 所在的 spec 调用了 list）
  assert.equal(byKey['GET /api/manager/order/list'].status, 'covered')
  assert.equal(byKey['GET /api/manager/order/list'].evidence, 'literal')
  assert.equal(byKey['POST /api/manager/order/delete/{id}'].by[0], 'BIZ-ORDER-003')
  // helper 推断：legacy 只被 012 调用 → 归到 012
  assert.equal(byKey['PUT /api/manager/order/legacy'].status, 'covered')
  assert.equal(byKey['PUT /api/manager/order/legacy'].evidence, 'helper')
  assert.deepEqual(byKey['PUT /api/manager/order/legacy'].by, ['BIZ-ORDER-012'])
  // low confidence：multi 的字面量在无名结构行（return {）里 → 退到导入它的两个 spec 的全部用例（4 + 4）
  assert.equal(byKey['GET /api/manager/order/multi'].status, 'covered')
  assert.equal(byKey['GET /api/manager/order/multi'].evidence, 'helper-file')
  assert.equal(byKey['GET /api/manager/order/multi'].byCount, 8)
  assert.deepEqual(byKey['GET /api/manager/order/list'].permissions, ['order:list'])
})

test('attributeEndpoints：没有任何用例源码引用的端点是未覆盖；只在被排除的 spec 里引用的是未纳入', () => {
  const suite = suiteFixture()
  const ledger = ledgerFromReport(reportOf([
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-001"),
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-002"),
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-003"),
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-004"),
  ]), { idOf })
  const endpoints = [...endpointsOfOrder(), { controller: 'OrderManagerController', method: 'POST', route: '/api/manager/order/heartbeat', permissions: [] }]
  const rows = attributeEndpoints({ endpoints, suite, ledger })
  const byKey = Object.fromEntries(rows.map(row => [row.key, row]))
  assert.equal(byKey['POST /api/manager/order/heartbeat'].status, 'uncovered')
  assert.equal(byKey['POST /api/manager/order/heartbeat'].refs, 0)
  // legacy / multi 只在 helper 里被引用，而调用它们的 spec 没在本轮（这里它不在报告里）→ 引用它的用例不在报告
  assert.equal(byKey['PUT /api/manager/order/legacy'].status, 'notRun')

  const excluded = attributeEndpoints({ endpoints, suite, ledger, excludedFiles: new Set(['business/order-helper.spec.ts']) })
  const legacy = excluded.find(row => row.key === 'PUT /api/manager/order/legacy')
  assert.equal(legacy.status, 'excluded')
  assert.equal(legacy.cause, 'excluded')
  assert.ok(legacy.note.includes('排除'))
})

test('attributeEndpoints：失败 / 隔离的用例不算覆盖——只有失败用例引用的是「有用例未通过」，只有 fixme 引用的是「隔离中」并带出原因；子集轮里没跑的是「本轮未执行」', () => {
  const suite = parseSuiteSources([
    { file: 'business/order.spec.ts', text: ORDER_SPEC },
    { file: 'business/order-api.ts', text: ORDER_API },
  ], { idOf })
  const endpoints = endpointsOfOrder()
  // 全量轮：003（删除）失败；004（create 的负向）被隔离；001 通过（也引用 create）
  const ledger = ledgerFromReport(reportOf([
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-001"),
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-002"),
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-003", { status: 'unexpected' }),
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-004", { status: 'skipped', ran: false, annotations: [{ type: 'fixme', description: 'PD1：权限校验漏了，2026-12-17' }] }),
  ]), { idOf })
  const rows = attributeEndpoints({ endpoints, suite, ledger })
  const byKey = Object.fromEntries(rows.map(row => [row.key, row]))
  assert.equal(byKey['POST /api/manager/order/delete/{id}'].status, 'failed')
  assert.deepEqual(byKey['POST /api/manager/order/delete/{id}'].by, ['BIZ-ORDER-003'])
  assert.equal(byKey['POST /api/manager/order/create'].status, 'covered', '001 也引用了 create，仍然算覆盖')
  assert.equal(byKey['GET /api/manager/order/{id}'].status, 'covered')

  const onlyIsolated = ledgerFromReport(reportOf([
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-003", { status: 'skipped', ran: false, annotations: [{ type: 'fixme', description: 'PD2：删除保护缺失，2026-12-17' }] }),
  ]), { idOf })
  const isolated = attributeEndpoints({ endpoints, suite, ledger: onlyIsolated })
  const deleteRow = isolated.find(row => row.key === 'POST /api/manager/order/delete/{id}')
  assert.equal(deleteRow.status, 'isolated')
  assert.ok(deleteRow.reason.includes('PD2'))

  // 子集轮：--grep 只跑了 001 → 别的端点有用例但本轮没跑
  const subsetLedger = ledgerFromReport(reportOf([
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-001"),
  ]), { idOf })
  const subset = attributeEndpoints({ endpoints, suite, ledger: subsetLedger, subset: true })
  const subsetByKey = Object.fromEntries(subset.map(row => [row.key, row]))
  assert.equal(subsetByKey['POST /api/manager/order/create'].status, 'covered')
  assert.equal(subsetByKey['GET /api/manager/order/list'].status, 'notRun')
  assert.equal(subsetByKey['GET /api/manager/order/list'].cause, 'subset')
  // 跑完后改过用例文件：报告里的行号在源码里对不上 → 源码对不上，不是覆盖；同文件别的用例在报告里，所以是「跑完后改过」
  const stale = ledgerFromReport(reportOf([
    { file: 'business/order.spec.ts', line: 999, title: 'BIZ-ORDER-001: 新增订单后详情回读一致' },
  ]), { idOf })
  const staleRows = attributeEndpoints({ endpoints, suite, ledger: stale })
  assert.equal(staleRows.find(row => row.key === 'POST /api/manager/order/create').status, 'notRun')
  assert.equal(staleRows.find(row => row.key === 'POST /api/manager/order/create').cause, 'drift')
  // 自定义配置把整个文件过滤掉：这个用例文件在本轮报告里一条都没有 → 被配置过滤（另有专用跑法的并入那一轮）
  const filteredRows = attributeEndpoints({ endpoints, suite, ledger: ledgerFromReport(reportOf([
    { file: 'business/other.spec.ts', line: 3, title: 'BIZ-OTHER-001: 别的文件里的用例' },
  ]), { idOf }) })
  assert.equal(filteredRows.find(row => row.key === 'POST /api/manager/order/create').status, 'notRun')
  assert.equal(filteredRows.find(row => row.key === 'POST /api/manager/order/create').cause, 'config')
})

test('attributeEndpoints：helper 里的路径沿调用链追到用例（spec 内的局部函数、页面对象的方法各算一层）；全仓没人调用的 helper 方法等价于没有引用；同名的外人不算', () => {
  const api = [
    "import type { APIResponse } from '@playwright/test'",
    'export class ApiClient {',
    '  async getCacheKeys(pattern: string) {',
    "    return this.get('/api/manager/order/multi', { pattern })",
    '  }',
    '  async updateMenu() {',
    "    await this.post('/api/manager/order/legacy', {})",
    '  }',
    '}',
  ].join('\n')
  const chainSpec = [
    "import { test } from '../fixtures'",
    "import { ApiClient } from '../helpers/api'",
    "import { CacheManagementPage } from '../pages/system/CacheManagementPage'",
    '',
    'async function listKeys(api: ApiClient) {',
    "  return api.getCacheKeys('a')",
    '}',
    '',
    "test('BIZ-CHAIN-001: 查缓存键', async () => {",
    '  const api = new ApiClient()',
    '  await listKeys(api)',
    '})',
    '',
    "test('BIZ-CHAIN-002: 缓存页', async ({ page }) => {",
    '  await new CacheManagementPage(page).loadKeys(new ApiClient())',
    '})',
  ].join('\n')
  const pageObject = [
    "import { ApiClient } from '../../helpers/api'",
    'export class CacheManagementPage {',
    '  async loadKeys(api: ApiClient) {',
    "    return api.getCacheKeys('x')",
    '  }',
    '}',
  ].join('\n')
  const otherSpec = [
    "import { test } from '../fixtures'",
    "import { Other } from '../helpers/other'",
    '',
    "test('OTHER-001: 别人的 updateMenu', async () => {",
    '  await new Other().updateMenu()',
    '})',
  ].join('\n')
  const other = 'export class Other {\n  async updateMenu() { return 1 }\n}\n'
  const minigram = "import { test } from '../../fixtures'\ntest('MP-TOKEN-001: 令牌', async ({ mp }) => {\n  await mp.accessToken('/api/manager/order/create')\n})\n"
  const suite = parseSuiteSources([
    { file: 'helpers/api.ts', text: api },
    { file: 'business/chain.spec.ts', text: chainSpec },
    { file: 'pages/system/CacheManagementPage.ts', text: pageObject },
    { file: 'helpers/other.ts', text: other },
    { file: 'business/other.spec.ts', text: otherSpec },
    { file: 'minigram/token.spec.ts', text: minigram },
  ], { idOf })
  const ledger = ledgerFromReport(reportOf([
    at(chainSpec, 'business/chain.spec.ts', "test('BIZ-CHAIN-001"),
    at(chainSpec, 'business/chain.spec.ts', "test('BIZ-CHAIN-002"),
    at(otherSpec, 'business/other.spec.ts', "test('OTHER-001"),
  ]), { idOf })
  const endpoints = endpointsOfOrder().filter(item => /multi|legacy|create/.test(item.route))
  const rows = attributeEndpoints({ endpoints, suite, ledger, hasProject: name => ledger.some(entry => entry.project === name) })
  const byKey = Object.fromEntries(rows.map(row => [row.key, row]))
  // 局部函数 listKeys → ApiClient.getCacheKeys → 用例 001；页面对象 loadKeys → getCacheKeys → 用例 002
  assert.equal(byKey['GET /api/manager/order/multi'].status, 'covered')
  assert.equal(byKey['GET /api/manager/order/multi'].evidence, 'helper')
  assert.deepEqual([...byKey['GET /api/manager/order/multi'].by].sort(), ['BIZ-CHAIN-001', 'BIZ-CHAIN-002'])
  // updateMenu 只有声明没有调用：不是「待对账」，是未覆盖，note 里说清楚
  assert.equal(byKey['PUT /api/manager/order/legacy'].status, 'uncovered')
  assert.equal(byKey['PUT /api/manager/order/legacy'].refs, 1)
  assert.ok(byKey['PUT /api/manager/order/legacy'].note.includes('沿调用链找不到调用它的用例'))
  assert.ok(byKey['PUT /api/manager/order/legacy'].note.includes('updateMenu'))
  // 小程序的 spec 在、报告里没有 minigram 项目 → 本轮未执行，原因点名
  assert.equal(byKey['POST /api/manager/order/create'].status, 'notRun')
  assert.equal(byKey['POST /api/manager/order/create'].cause, 'minigram')
  assert.ok(byKey['POST /api/manager/order/create'].note.includes('小程序用例本轮没有运行'))
})

test('ledgerFromReport / ledgerFromPython：全量台账带通过与未执行；Python 的未跑模块逐条列为未执行', () => {
  const ledger = ledgerFromReport(reportOf([
    { file: '02/a.spec.ts', line: 9, title: 'FLOW-X-001: 通过的用例' },
    { file: '02/a.spec.ts', line: 19, title: 'FLOW-X-002: 失败的用例', status: 'unexpected' },
    { file: '02/a.spec.ts', line: 29, title: 'FLOW-X-003: 隔离', status: 'skipped', ran: false, annotations: [{ type: 'fixme', description: 'D1' }] },
    { file: '02/a.spec.ts', line: 39, title: 'FLOW-X-004: 没执行', status: 'skipped', ran: false },
    { file: '02/a.spec.ts', line: 49, title: 'FLOW-X-005: 偶发', status: 'flaky' },
    { file: 'business/b.spec.ts', line: 5, title: '没有编号的用例' },
  ]), { idOf })
  assert.deepEqual(ledger.map(entry => `${entry.id}|${entry.status}|${entry.reason}`), [
    'FLOW-X-001|passed|', 'FLOW-X-002|failed|', 'FLOW-X-003|skipped|D1', 'FLOW-X-004|didNotRun|', 'FLOW-X-005|flaky|', 'null|passed|',
  ])
  assert.equal(ledger[0].file, '02/a.spec.ts')
  const python = ledgerFromPython(
    { results: [{ id: 'TC-S1-01', name: '首页', status: 'pass', module: 'tests.test_s1_a', stage_name: 'S1 基础' }, { id: 'TC-S1-02', name: '设置', status: 'fail', module: 'tests.test_s1_a', stage_name: 'S1 基础' }] },
    { stages: [{ stage_idx: 1, stage_name: 'S1 基础', modules: ['tests.test_s1_a', 'tests.test_s1_b'] }] },
  )
  assert.deepEqual(python.map(entry => `${entry.id}|${entry.status}|${entry.module}`), ['TC-S1-01|passed|tests.test_s1_a', 'TC-S1-02|failed|tests.test_s1_a', 'null|didNotRun|tests.test_s1_b'])
})

test('scopeOf：带 --grep / --project / --stage / --only 的是子集；自定义 --config 给提醒', () => {
  assert.equal(scopeOf(['--workers=4']).scope, 'full')
  assert.equal(scopeOf([]).scope, 'full')
  const subset = scopeOf(['--grep=BIZ-CLOG-101|BIZ-CH-110', '--project=admin', '--workers=4'])
  assert.equal(subset.scope, 'subset')
  assert.deepEqual(subset.args, ['--grep=BIZ-CLOG-101|BIZ-CH-110', '--project=admin'])
  assert.equal(scopeOf(['--config=business/playwright.full.config.ts']).note, '带了自定义 --config：实际范围以本轮结果为准')
  assert.equal(scopeOf(['--workers=4']).note, '')
})

test('listPages：views 下的页面（不含 components）+ 小程序 pages.json（含分包）', () => {
  const webDir = tmp('e2e-cov-web-')
  const mpDir = tmp('e2e-cov-mp-')
  try {
    write(webDir, 'src/views/system/user/index.vue', '<template />')
    write(webDir, 'src/views/system/user/components/Dialog.vue', '<template />')
    write(webDir, 'src/views/api/role/index.vue', '<template />')
    write(webDir, 'src/views/welcome/index.vue', '<template />')
    write(webDir, 'src/views/channel/ChannelRoot.vue', '<template />')
    write(webDir, 'src/views/channel/ChannelRoot.spec.ts', 'export {}')
    write(webDir, 'src/views/error/404.vue', '<template />')
    write(webDir, 'src/views/redirect/index.vue', '<template />')
    // 静态路由表：视图目录不等于路由的页面在这里对上（views/error/404.vue 挂在 /404；带参数段的路由只取到参数前）
    write(webDir, 'src/router/index.ts', [
      'export const staticRoutes = [',
      "  { path: '/login', name: 'Login', component: () => import('@/views/login/index.vue'), meta: { title: '登录' } },",
      "  { path: '/redirect', component: () => import('@/layouts/AdminLayout.vue'), children: [{ path: '/redirect/:path(.*)', component: () => import('@/views/redirect/index.vue') }] },",
      "  { path: '/404', name: 'NotFound', component: () => import('@/views/error/404.vue'), meta: { title: '404' } },",
      "  { path: 'welcome', name: 'Welcome', component: () => import('@/views/welcome/index.vue') },",
      ']',
    ].join('\n'))
    write(mpDir, 'src/pages.json', JSON.stringify({ pages: [{ path: 'pages/home/index' }, { path: 'pages/mine/index' }], subPackages: [{ root: 'pkg/a', pages: [{ path: 'detail' }] }] }))
    const menuText = [
      'list.Add(Page("sys", "用户管理", "user", "system/user/index", "sys:user", "user", 1));',
      'list.Add(Page("sys", "权限查看", "permission", "system/permission/index", "sys:permission", "lock", 5,',
      '    VisibleEnum.Show, StatusEnum.Normal, false));',
      'list.Add(Page("x", "同名", "a", "welcome/index", "x:a", "x", 1));',
      'list.Add(Page("y", "同名", "b", "api/role/index", "y:b", "y", 2));',
    ].join('\n')
    const { pages, problems } = listPages({ webDir, minigramDir: mpDir, menuSources: [{ file: 'Admin/X.Admin.APIService/Data/MenuSync.cs', text: menuText }] })
    assert.deepEqual(pages.map(page => page.key).sort(), ['mp-page:pages/home/index', 'mp-page:pages/mine/index', 'mp-page:pkg/a/detail', 'view:api/role', 'view:channel/ChannelRoot', 'view:error/404', 'view:redirect', 'view:system/user', 'view:welcome'])
    assert.equal(pages.find(page => page.key === 'view:api/role').module, 'api')
    assert.equal(pages.find(page => page.key === 'view:welcome').module, 'welcome')
    assert.deepEqual(problems, [])
    const routesOf = key => pages.find(page => page.key === key).routes
    assert.deepEqual(routesOf('view:error/404'), ['/error/404', '/404'])
    assert.deepEqual(routesOf('view:redirect'), ['/redirect'])
    assert.deepEqual(routesOf('view:welcome'), ['/welcome'])
    assert.deepEqual(routesOf('view:system/user'), ['/system/user'])
    assert.equal(pages.find(page => page.key === 'mp-page:pages/home/index').routes, undefined)
    // 菜单名 → 页面（Data/MenuSync.cs 的 Page(目录, 菜单名, 路径, 组件)）；同名菜单指向不同页面的有歧义，不用
    const menusOf = key => pages.find(page => page.key === key).menus
    assert.deepEqual(menusOf('view:system/user'), ['用户管理'])
    assert.deepEqual(menusOf('view:api/role'), [])
    assert.deepEqual(menusOf('view:welcome'), [])
    const none = listPages({ webDir, minigramDir: null })
    assert.equal(none.pages.filter(page => page.area === 'minigram').length, 0)
    const missing = listPages({ webDir: path.join(webDir, 'nowhere'), minigramDir: mpDir })
    assert.equal(missing.problems.length, 1)
    assert.ok(missing.problems[0].includes('src/views'))
  } finally {
    fs.rmSync(webDir, { recursive: true, force: true })
    fs.rmSync(mpDir, { recursive: true, force: true })
  }
})

test('attributePages：页面对象按名称配对（有歧义时用上级目录收窄），被通过的用例用到才算覆盖；没对上 / 没人用的留待对账', () => {
  const specText = [
    "import { test } from '../fixtures'",
    "import { RoleManagementPage } from '../pages/system/RoleManagementPage'",
    "import { ApiRolePage } from '../pages/api/ApiRolePage'",
    '',
    "test('ROLE-001: 角色页', async ({ page }) => {",
    '  const role = new RoleManagementPage(page)',
    '})',
    '',
    "test('APIROLE-001: 接口角色页', async ({ page }) => {",
    '  const role = new ApiRolePage(page)',
    '})',
  ].join('\n')
  const suite = parseSuiteSources([
    { file: '02-role/role.spec.ts', text: specText },
    { file: 'pages/system/UserManagementPage.ts', text: 'export class UserManagementPage {}\n' },
    { file: 'pages/system/RoleManagementPage.ts', text: 'export class RoleManagementPage {}\n' },
    { file: 'pages/api/ApiRolePage.ts', text: 'export class ApiRolePage {}\n' },
    { file: 'business/pages/ChannelPage.ts', text: 'export class ChannelPage {}\n' },
    { file: 'minigram/pages/HomePage.ts', text: 'export class HomePage {}\n' },
  ], { idOf })
  const ledger = ledgerFromReport(reportOf([
    at(specText, '02-role/role.spec.ts', "test('ROLE-001"),
    at(specText, '02-role/role.spec.ts', "test('APIROLE-001", { status: 'unexpected' }),
  ]), { idOf })
  const pages = [
    { key: 'view:system/role', kind: 'page', area: 'admin', name: 'system/role', module: 'system' },
    { key: 'view:api/role', kind: 'page', area: 'admin', name: 'api/role', module: 'api' },
    { key: 'view:system/user', kind: 'page', area: 'admin', name: 'system/user', module: 'system' },
    { key: 'view:channel', kind: 'page', area: 'admin', name: 'channel', module: 'channel' },
    { key: 'view:welcome', kind: 'page', area: 'admin', name: 'welcome', module: 'welcome' },
    { key: 'mp-page:pages/home/index', kind: 'page', area: 'minigram', name: 'pages/home/index', module: '小程序' },
  ]
  const rows = attributePages({ pages, suite, ledger })
  const byKey = Object.fromEntries(rows.map(row => [row.key, row]))
  // 同名两个页面对象（ApiRolePage / RoleManagementPage）：按上级目录（api / system）收窄，各归各
  assert.equal(byKey['view:system/role'].pageObject, 'RoleManagementPage')
  assert.equal(byKey['view:system/role'].status, 'covered')
  assert.deepEqual(byKey['view:system/role'].by, ['ROLE-001'])
  assert.equal(byKey['view:api/role'].pageObject, 'ApiRolePage')
  assert.equal(byKey['view:api/role'].status, 'failed')
  // 对上了页面对象但没有用例用它
  assert.equal(byKey['view:system/user'].status, 'pending')
  assert.ok(byKey['view:system/user'].hint.includes('UserManagementPage'))
  // 没有同名页面对象
  assert.equal(byKey['view:welcome'].status, 'pending')
  assert.deepEqual(byKey['view:welcome'].suggest, [])
  // 小程序的页只跟小程序的页面对象配（首页 index 用上一级目录名 home 去对）
  assert.equal(byKey['mp-page:pages/home/index'].pageObject, 'HomePage')
  assert.equal(byKey['mp-page:pages/home/index'].status, 'pending')
})

test('attributePages：没有页面对象时，用例体里的路由字面量（字符串 / 正则）与按菜单文字进入的调用都算命中，「\\/ai\\/call-log」的第二个斜杠不算；待对账的页面给出文件名相近的候选用例', () => {
  const errorText = [
    "import { test } from '../fixtures'",
    '',
    "test('ERROR-002: 返回首页', async ({ adminPage }) => {",
    "  await adminPage.goto('/nonexistent-page-xyz')",
    "  await adminPage.locator('.error-page button', { hasText: '返回首页' }).click()",
    '  await expect(adminPage).toHaveURL(/\\/welcome$/)',
    '})',
    '',
    "test('TAGS-001: 页签', async ({ adminPage }) => {",
    "  await adminPage.goto('/welcome?from=tags')",
    '})',
    '',
    "test('ERROR-004: 带查询参数的 404', async ({ adminPage }) => {",
    '  await expect(adminPage).toHaveURL(/\\/404\\?tab=1$/)',
    '})',
    '',
    "test('HANDOFF-001: 交接（跑完后改过用例文件）', async ({ adminPage }) => {",
    "  expect(res.url().includes('/api/manager/call-log/list')).toBe(true)",
    '  await expect(adminPage).toHaveURL(/\\/ai\\/call-log\\?/)',
    '})',
  ].join('\n')
  const callLogText = [
    "import { test } from '../fixtures'",
    "import { AdminLayout } from '../pages/AdminLayout'",
    '',
    "test('BIZ-CLG-001: 调用日志页', async ({ adminPage }) => {",
    "  await new AdminLayout(adminPage).navigateToMenuByText('调用日志')",
    '})',
  ].join('\n')
  // 按菜单文字进入的调用写在 describe 里的局部函数：沿调用链追到调用它的用例
  const alertText = [
    "import { test } from '../fixtures'",
    "import { AdminLayout } from '../pages/AdminLayout'",
    '',
    "test.describe('BIZ-ALT — 告警管理界面', () => {",
    '  async function openAlertPage(page) {',
    "    await new AdminLayout(page).navigateToMenuByText('告警管理')",
    '  }',
    '',
    "  test('BIZ-ALT-101: 规则配置', async ({ adminPage }) => {",
    '    await openAlertPage(adminPage)',
    '  })',
    "  test('BIZ-ALT-102: 测试通知', async ({ adminPage }) => {",
    '    await openAlertPage(adminPage)',
    '  })',
    '})',
  ].join('\n')
  const auditText = [
    "import { test } from '../fixtures'",
    '',
    "test('BIZ-ADT-101: 业务审计页', async ({ adminPage }) => {",
    '  await openByIndex(adminPage, 9)',
    '})',
  ].join('\n')
  const suite = parseSuiteSources([
    { file: '18-error-pages/404.spec.ts', text: errorText },
    { file: 'business/alert-ui.spec.ts', text: alertText },
    { file: 'business/call-log-ui.spec.ts', text: callLogText },
    { file: 'business/audit-ui.spec.ts', text: auditText },
  ], { idOf })
  const ledger = ledgerFromReport(reportOf([
    at(errorText, '18-error-pages/404.spec.ts', "test('ERROR-002"),
    at(errorText, '18-error-pages/404.spec.ts', "test('TAGS-001"),
    at(errorText, '18-error-pages/404.spec.ts', "test('ERROR-004"),
    at(alertText, 'business/alert-ui.spec.ts', "test('BIZ-ALT-101"),
    at(alertText, 'business/alert-ui.spec.ts', "test('BIZ-ALT-102"),
    at(callLogText, 'business/call-log-ui.spec.ts', "test('BIZ-CLG-001"),
    at(auditText, 'business/audit-ui.spec.ts', "test('BIZ-ADT-101"),
  ]), { idOf })
  const pages = [
    { key: 'view:welcome', kind: 'page', area: 'admin', name: 'welcome', module: 'welcome' },
    // 路由与菜单名来自清单阶段：视图目录路径 + 静态路由表对上的真实路由；MenuSync.cs 里的菜单名
    { key: 'view:error/404', kind: 'page', area: 'admin', name: 'error/404', module: 'error', routes: ['/error/404', '/404'] },
    { key: 'view:call-log', kind: 'page', area: 'admin', name: 'call-log', module: 'call-log', menus: ['调用日志'] },
    { key: 'view:alert', kind: 'page', area: 'admin', name: 'alert', module: 'alert', menus: ['告警管理'] },
    // 对不上页面对象、没有路由字面量、也没有按菜单文字进入的调用：留待对账
    { key: 'view:audit', kind: 'page', area: 'admin', name: 'audit', module: 'audit' },
  ]
  const rows = attributePages({ pages, suite, ledger })
  const byKey = Object.fromEntries(rows.map(row => [row.key, row]))
  // 字符串 '/welcome?from=tags' 与正则 /\/welcome$/ 都算；证据标 literal，引用位置指向用例所在文件
  assert.equal(byKey['view:welcome'].status, 'covered')
  assert.equal(byKey['view:welcome'].evidence, 'literal')
  assert.deepEqual([...byKey['view:welcome'].by].sort(), ['ERROR-002', 'TAGS-001'])
  assert.deepEqual(byKey['view:welcome'].where, ['18-error-pages/404.spec.ts'])
  assert.equal(byKey['view:error/404'].status, 'covered')
  assert.deepEqual(byKey['view:error/404'].by, ['ERROR-004'])
  // 「\/ai\/call-log」的第二个斜杠不是路由开头，API 路径里的 /call-log/ 也不算：call-log 页只由按菜单文字进入的那条用例命中，
  // 没被那条没跑的用例带成「本轮未执行」
  assert.equal(byKey['view:call-log'].status, 'covered')
  assert.equal(byKey['view:call-log'].evidence, 'menu')
  assert.deepEqual(byKey['view:call-log'].by, ['BIZ-CLG-001'])
  assert.deepEqual(byKey['view:call-log'].where, ['business/call-log-ui.spec.ts:5'])
  // 调用写在局部函数里：沿调用链追到调用它的两条用例
  assert.equal(byKey['view:alert'].status, 'covered')
  assert.equal(byKey['view:alert'].evidence, 'menu-helper')
  assert.deepEqual(byKey['view:alert'].by, ['BIZ-ALT-101', 'BIZ-ALT-102'])
  assert.deepEqual(byKey['view:alert'].where, ['business/alert-ui.spec.ts:6'])
  // 机械对不上的留待对账，但把文件名相近的 spec 与本轮通过的用例列出来
  assert.equal(byKey['view:audit'].status, 'pending')
  assert.ok(byKey['view:audit'].hint.includes('文件名相近的用例：business/audit-ui.spec.ts（本轮通过 BIZ-ADT-101）'), byKey['view:audit'].hint)
  assert.deepEqual(byKey['view:audit'].candidates, [{ file: 'business/audit-ui.spec.ts', ids: ['BIZ-ADT-101'], passed: 1 }])
  const { todo } = buildCoverage({ autoRows: rows, ledger })
  assert.equal(todo.find(item => item.key === 'view:audit').candidates[0].file, 'business/audit-ui.spec.ts')
})

test('buildCoverage：已覆盖必须指到本轮通过的用例；未覆盖必须带原因编码与手工测试建议；算数时未纳入不进分母', () => {
  const ledger = [
    { id: 'BIZ-A-001', status: 'passed' }, { id: 'BIZ-A-002', status: 'failed' },
    { id: 'BIZ-A-003', status: 'skipped', reason: 'PD1' },
  ]
  const autoRows = [
    { key: 'GET /api/a/list', kind: 'endpoint', module: 'AController', status: 'covered', by: ['BIZ-A-001'], byCount: 1 },
    { key: 'GET /api/a/export', kind: 'endpoint', module: 'AController', status: 'uncovered', by: [], permissions: [] },
    { key: 'GET /api/a/rate', kind: 'endpoint', module: 'AController', status: 'excluded', note: '所在用例被排除出本轮' },
    { key: 'GET /api/b/list', kind: 'endpoint', module: 'BController', status: 'uncovered', by: [], permissions: [] },
  ]
  // 没有 notes：两个未覆盖项缺原因与建议 → todo；未纳入自带说明不用补
  const first = buildCoverage({ autoRows, ledger, notes: {} })
  assert.deepEqual(first.todo.map(item => `${item.key}:${item.need.join('+')}`), ['GET /api/a/export:reason+manual', 'GET /api/b/list:reason+manual'])
  assert.equal(first.summary.counted, 3, '未纳入的不进分母')
  assert.equal(first.summary.covered, 1)
  assert.equal(first.summary.rate, 1 / 3)
  assert.equal(first.summary.modulesTotal, 2)
  assert.equal(first.summary.modulesCovered, 1)

  const good = buildCoverage({ autoRows, ledger, notes: {
    decide: {
      'GET /api/a/export': { status: 'uncovered', reason: 'todo', manual: '进「A 管理」→ 点「导出」→ 下载的 CSV 表头与列表一致' },
      'GET /api/b/list': { status: 'excluded', reason: 'product-constraint', note: '本项目没有启用 B 模块' },
      'GET /api/a/export-copy': { status: 'uncovered', reason: 'todo', manual: 'x' },
    },
    add: [
      { key: 'flow:a-create', kind: 'flow', module: 'A', name: '新建 A 的界面流程', status: 'covered', by: ['BIZ-A-001'], critical: true },
      { key: 'job:a-sync', kind: 'job', module: 'A', name: 'A 同步任务', status: 'uncovered', reason: 'non-deterministic', manual: '等到凌晨任务跑完后看列表是否出现昨天的数据' },
      { key: 'flow:a-bad', kind: 'flow', module: 'A', name: '引用了失败的用例', status: 'covered', by: ['BIZ-A-002'] },
      { key: 'flow:a-none', kind: 'flow', module: 'A', name: '没给 by', status: 'covered' },
      { key: 'other:x', kind: 'nope', module: '', name: '类型不认识', status: 'uncovered', reason: 'accepted-risk', manual: '人工抽查' },
    ],
  } })
  const byKey = Object.fromEntries(good.rows.map(row => [row.key, row]))
  // flow:a-none 没给 by → 留在待对账
  assert.deepEqual(good.todo.map(item => item.key), ['flow:a-none'])
  assert.equal(good.problems.length, 4, '不存在的键 / 引用失败用例 / 没给 by / 类型不认识——每条都要点名')
  assert.ok(good.problems.some(problem => problem.includes('GET /api/a/export-copy')))
  assert.ok(good.problems.some(problem => problem.includes('BIZ-A-002:failed') && problem.includes('flow:a-bad')))
  assert.equal(byKey['flow:a-bad'].status, 'failed', '引用的用例没通过：按用例的实际状态改判，不算已覆盖')
  assert.equal(byKey['flow:a-none'].status, 'pending')
  assert.equal(byKey['flow:a-create'].status, 'covered')
  assert.equal(byKey['other:x'].kind, 'other')
  assert.equal(byKey['other:x'].module, '（未分组）')
  assert.equal(byKey['GET /api/a/export'].auto, false)
  // 9 行，2 行未纳入（rate、b/list）→ 分母 7；已覆盖 2（a/list、flow:a-create）
  assert.equal(good.summary.total, 9)
  assert.equal(good.summary.excluded, 2)
  assert.equal(good.summary.counted, 7)
  assert.equal(good.summary.covered, 2)
  assert.equal(good.summary.byKind.flow.counted, 3)
  assert.equal(good.summary.byKind.job.uncovered, 1)
  assert.equal(good.summary.modules.find(item => item.module === 'A').counted, 4)
})

test('buildCoverage：原因编码不认识、待对账不能当最终状态、add 的 key 重复都要报；覆盖已自动判定的项也走同一套校验', () => {
  const ledger = [{ id: 'X-001', status: 'passed' }]
  const autoRows = [{ key: 'GET /api/a/list', kind: 'endpoint', module: 'A', status: 'covered', by: ['X-001'], byCount: 1 }]
  const result = buildCoverage({ autoRows, ledger, notes: {
    decide: { 'GET /api/a/list': { status: 'pending', reason: 'whatever', manual: 'x' } },
    add: [
      { key: 'GET /api/a/list', kind: 'flow', name: '撞了已有测点', status: 'uncovered', reason: 'todo', manual: 'x' },
      { key: 'flow:dup', kind: 'flow', name: '第一条', status: 'uncovered', reason: 'todo', manual: 'x' },
      { key: 'flow:dup', kind: 'flow', name: '第二条', status: 'uncovered', reason: 'todo', manual: 'x' },
      { name: '缺 key', status: 'uncovered', reason: 'todo', manual: 'x' },
    ],
  } })
  assert.ok(result.problems.some(problem => problem.includes('不是允许的状态')))
  assert.ok(result.problems.some(problem => problem.includes('原因编码「whatever」不认识')))
  assert.ok(result.problems.some(problem => problem.includes('与已有测点重复')))
  assert.ok(result.problems.some(problem => problem.includes('缺 key')))
  // 状态不合法时原因编码照样校验，所以这条判定的两个错误都报出来
  assert.equal(result.problems.length, 5)
  assert.equal(result.rows.find(row => row.key === 'flow:dup').name, '第一条')
})

test('buildCoverage：decide 能改判同一份 notes 里 add 出来的测点（同键以 decide 为准）；不存在的键照样报；null 判定不炸', () => {
  const ledger = [
    { id: 'MP-RT-101', status: 'passed' }, { id: 'MP-RT-102', status: 'passed' }, { id: 'MP-RT-103', status: 'passed' },
    { id: 'MP-PAGES-011', status: 'flaky' }, { id: 'MP-RT-200', status: 'failed' },
  ]
  const autoRows = [{ key: 'GET /api/mp/info', kind: 'endpoint', module: 'MpController', status: 'covered', by: ['MP-RT-101'], byCount: 1 }]
  const addRow = { key: 'mp-runtime:wechat-final-form', kind: 'other', module: '小程序', name: '未在产品的最终形态上验证小程序界面' }
  // H5 轮留下的 add 条目（uncovered / env-missing）+ 本轮在 decide 里判已覆盖：先建行再合并判定，problems 为空
  const good = buildCoverage({ autoRows, ledger, notes: {
    add: [{ ...addRow, status: 'uncovered', reason: 'env-missing', manual: '在微信开发者工具里跑一遍' }],
    decide: { 'mp-runtime:wechat-final-form': { status: 'covered', by: ['MP-RT-101', 'MP-RT-102', 'MP-RT-103', 'MP-PAGES-011'], note: '微信全量轮实跑通过' } },
  } })
  assert.deepEqual(good.problems, [], good.problems)
  const row = good.rows.find(item => item.key === 'mp-runtime:wechat-final-form')
  assert.equal(row.status, 'covered')
  assert.equal(row.evidence, 'notes')
  assert.equal(row.auto, false)
  assert.deepEqual(row.by, ['MP-RT-101', 'MP-RT-102', 'MP-RT-103'], 'by 只保留前三条')
  assert.equal(row.byCount, 4, '偶发（flaky）也算通过：byCount 是全部命中的条数')
  assert.equal(row.reason, '')
  assert.equal(row.manual, '')
  assert.equal(row.note, '微信全量轮实跑通过')
  assert.deepEqual(good.todo, [])
  assert.equal(good.summary.covered, 2)
  assert.equal(good.summary.byKind.other.covered, 1)

  // 同键：add 条目自带一份错的判定（covered 但 by 指向失败的用例），decide 写了对的 → 以 decide 为准，add 的状态字段不校验
  const conflict = buildCoverage({ autoRows, ledger, notes: {
    add: [{ ...addRow, status: 'covered', by: ['MP-RT-200'] }],
    decide: { 'mp-runtime:wechat-final-form': { status: 'covered', by: ['MP-RT-101'] } },
  } })
  const conflictRow = conflict.rows.find(item => item.key === 'mp-runtime:wechat-final-form')
  assert.equal(conflictRow.status, 'covered')
  assert.deepEqual(conflictRow.by, ['MP-RT-101'])
  assert.equal(conflictRow.byCount, 1)
  assert.ok(!conflict.problems.some(problem => problem.includes('与已有测点重复')), conflict.problems)
  assert.ok(!conflict.problems.some(problem => problem.includes('MP-RT-200:failed')), conflict.problems)

  // decide 引用既不在机械清单也不在 add 的键：仍然报「不在清单里」
  const unknown = buildCoverage({ autoRows, ledger, notes: {
    add: [{ ...addRow, status: 'uncovered', reason: 'env-missing', manual: 'x' }],
    decide: { 'mp-runtime:nope': { status: 'covered', by: ['MP-RT-101'] } },
  } })
  assert.equal(unknown.problems.length, 1, unknown.problems)
  assert.ok(unknown.problems[0].includes('decide 里的「mp-runtime:nope」不在清单里'))

  // decide 的值是 null：按「不是允许的状态」报出来，不抛错
  const nullDecision = buildCoverage({ autoRows, ledger, notes: {
    add: [{ ...addRow, status: 'uncovered', reason: 'env-missing', manual: 'x' }],
    decide: { 'mp-runtime:wechat-final-form': null },
  } })
  assert.ok(nullDecision.problems.some(problem => problem.includes('status「」不是允许的状态')), nullDecision.problems)
  assert.ok(nullDecision.todo.some(item => item.key === 'mp-runtime:wechat-final-form'))
})

test('caseLedgerOf / summarizeCoverage / render：业务用例按 BIZ 前缀、框架用例按顶层目录归并；渲染七节齐全、报告片段可直接粘贴', () => {
  const ledger = [
    { id: 'BIZ-EMP-040', file: 'business/employee.spec.ts', line: 3, status: 'passed' },
    { id: 'BIZ-EMP-041', file: 'business/employee-api.spec.ts', line: 8, status: 'failed' },
    { id: 'BIZ-MP-ORDER-001', file: 'business/minigram/order.spec.ts', line: 2, status: 'passed' },
    { id: 'USER-003', file: '02-user-lifecycle/user-crud.spec.ts', line: 10, status: 'skipped' },
    { id: null, file: 'business/legacy.spec.ts', line: 4, status: 'passed' },
    { id: 'ROLE-UI-001', file: '03-role-lifecycle/role.spec.ts', line: 6, status: 'didNotRun' },
  ]
  const grouped = caseLedgerOf(ledger, 'ts')
  assert.deepEqual(grouped, [
    { name: 'BIZ-EMP', passed: 1, failed: 1, skipped: 0, didNotRun: 0 },
    { name: 'BIZ-MP-ORDER', passed: 1, failed: 0, skipped: 0, didNotRun: 0 },
    { name: '02-user-lifecycle', passed: 0, failed: 0, skipped: 1, didNotRun: 0 },
    { name: 'legacy', passed: 1, failed: 0, skipped: 0, didNotRun: 0 },
    { name: '03-role-lifecycle', passed: 0, failed: 0, skipped: 0, didNotRun: 1 },
  ])
  assert.deepEqual(caseLedgerOf([{ id: 'TC-1', module: 'tests.test_s1_a', stage: 'S1', status: 'passed' }], 'python'), [{ name: 'S1 / test_s1_a', passed: 1, failed: 0, skipped: 0, didNotRun: 0 }])

  const rows = [
    { key: 'GET /api/a/list', kind: 'endpoint', module: 'AController', status: 'covered', by: ['X-001'], byCount: 1, evidence: 'literal', where: ['a.spec.ts:3'], permissions: ['a:list'] },
    { key: 'GET /api/a/export', kind: 'endpoint', module: 'AController', status: 'uncovered', reason: 'todo', manual: '点「导出」看表头', by: [], permissions: [] },
    { key: 'GET /api/a/rate', kind: 'endpoint', module: 'AController', status: 'excluded', note: '所在用例被排除出本轮', by: [], permissions: [] },
    { key: 'view:welcome', kind: 'page', module: 'welcome', status: 'pending', suggest: [], by: [], permissions: [] },
    { key: 'flow:x', kind: 'flow', module: 'X', name: '跨端流程', status: 'uncovered', reason: 'external-dependency', note: '要真实支付回调', manual: '走一遍支付', critical: true, by: [], permissions: [] },
  ]
  const summary = summarizeCoverage(rows)
  assert.equal(summary.total, 5)
  assert.equal(summary.counted, 4)
  assert.equal(summary.covered, 1)
  assert.equal(summary.moduleRate, 1 / 3)
  assert.equal(summary.byKind.page.pending, 1)
  const todo = [{ key: 'view:welcome', module: 'welcome', kind: 'page', status: 'pending', need: ['status', 'reason', 'manual'], suggest: [] }]
  const markdown = renderCoverageMarkdown({ runId: 'r1', channel: 'ts', scope: { scope: 'full', args: [], note: '' }, rows, summary, problems: ['notes 写错了'], todo, caseLedger: grouped, inventoryProblems: ['XController：类上没有 [Route]'], warnings: [], notesPath: 'r1/coverage-notes.json' })
  for (const heading of ['## 1 概览', '## 2 按模块', '## 3 用例台账', '## 4 未覆盖清单（手工验证用）', '## 5 有用例但本轮没有验证到', '## 6 待对账', '## 7 全量测点台账']) assert.ok(markdown.includes(heading), heading)
  assert.ok(markdown.includes('| 测点覆盖 | 1 / 4（25.0%）：端点 1/2，界面入口 0/1，业务流程 0/1 |'))
  assert.ok(markdown.includes('| 模块覆盖 | 1 / 3（33.3%） |'))
  assert.ok(markdown.includes('| flow:x ⚠ P0 业务流 | X | 外部依赖（短信、支付、第三方回调等，隔离环境里不可达或不可控） | 要真实支付回调 | 走一遍支付 |'))
  assert.ok(markdown.includes('| GET /api/a/export | AController | 待补用例（可测但还没写用例，没有客观障碍） |  | 点「导出」看表头 |'))
  assert.ok(markdown.includes('| BIZ-EMP | 1 | 1 | 0 | 0 |'))
  assert.ok(markdown.includes('| view:welcome | welcome | 待对账 | 给出最终状态 + 原因编码（reason） + 手工测试建议（manual） |'))
  assert.ok(markdown.includes('- notes 写错了'))
  assert.ok(markdown.includes('- XController：类上没有 [Route]'))
  const block = renderReportBlock({ summary, rows, todo, problems: [], scope: { scope: 'full' } })
  assert.ok(block.startsWith('覆盖率（功能覆盖，取自 coverage.md）：测点 1 / 4（25.0%）——端点 1/2，界面入口 0/1，业务流程 0/1；模块 1 / 3（33.3%）（对账未完成：还有 1 项待补判定，数字还会变）'))
  // P0 业务流排最前；原因汇总与清单同序；有用例但本轮没验证到的单列一行
  assert.ok(block.includes('未覆盖 2 项（外部依赖 1、待补用例 1），待对账 1 项'), block)
  assert.ok(block.indexOf('| flow:x ⚠ P0 业务流 |') < block.indexOf('| GET /api/a/export |'), block)
  assert.ok(block.includes('有用例但本轮没验证到 1 项（未通过 0 / 隔离 0 / 本轮未执行 0 / 未纳入 1）'), block)
  // 有用例但本轮没验证到的逐项点名（状态、原因、用例），不只给个数字
  assert.ok(block.includes('| 有用例但本轮没验证到 | 状态、原因与用例 |'), block)
  assert.equal(block.split('\n').filter(line => /^\| [^|]+ \| (未纳入|本轮未执行|有用例未通过|隔离中)/.test(line)).length, 1, block)
  // 用例构成一行：给了 cases 才有（报告第 1 节的范围与结果从这里取）
  const withCases = renderReportBlock({ summary, rows, todo, problems: [], scope: { scope: 'full' }, cases: { total: 9, passed: 8, flaky: 0, failed: 0, skipped: 1, didNotRun: 0, framework: 4, business: 5 } })
  assert.ok(withCases.includes('\n用例 9 条（框架 4 / 业务 5）：通过 8 / 失败 0 / 偶发 0 / 跳过 1 / 未执行 0\n'), withCases)
  assert.equal(caseTotals([
    { file: 'business/a.spec.ts', status: 'passed' }, { file: 'business/a.spec.ts', status: 'failed' },
    { file: '01-auth/x.spec.ts', status: 'passed' }, { file: '01-auth/x.spec.ts', status: 'didNotRun' },
    { file: '01-auth/x.spec.ts', status: 'skipped' }, { file: '01-auth/x.spec.ts', status: 'flaky' },
  ], 'ts').business, 2)
  assert.equal(caseTotals([{ file: 'tests/test_s1_a.py', status: 'passed' }], 'python').framework, undefined)
  const clean = renderReportBlock({ summary: summarizeCoverage([rows[0]]), rows: [rows[0]], todo: [], problems: [], scope: { scope: 'full' } })
  assert.ok(clean.endsWith('未覆盖：无'))
})

const deadPid = () => spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid

/** 在临时目录搭一个最小的 TS 通道项目 + 一个已经跑完的轮次 */
function makeTsProject() {
  const root = tmp('e2e-cov-ts-')
  write(root, '.template-version.json', JSON.stringify({ templateIdentity: 'thirdnet-admin', templateVersion: '0.0.73' }))
  write(root, 'Admin/Demo.Admin.APIService/Controllers/Manager/OrderManagerController.cs', CONTROLLERS)
  write(root, 'Admin/Demo.Admin.APIService/Demo.Admin.APIService.csproj', '<Project />')
  write(root, '.tw/reference/Admin/Demo.Admin.APIService/Controllers/Manager/GhostController.cs', '[Route("api/manager/ghost")]\npublic class GhostController : ControllerBase { [HttpGet("x")] public IActionResult X() => Ok(null) }')
  write(root, 'e2e/env/e2e-env.mjs', '')
  write(root, 'e2e/package.json', JSON.stringify({ version: '0.0.73', scripts: { 'test:isolated': 'node env/e2e-env.mjs run-isolated', 'env:down': 'node env/e2e-env.mjs down' } }))
  write(root, 'e2e/env/e2e.config.mjs', "export const url = '/api/manager/order/create'\n")
  write(root, 'e2e/business/order.spec.ts', ORDER_SPEC)
  write(root, 'e2e/business/order-helper.spec.ts', HELPER_SPEC)
  write(root, 'e2e/business/order-api.ts', ORDER_API)
  write(root, 'e2e/pages/system/UserManagementPage.ts', 'export class UserManagementPage {}\n')
  write(root, 'e2e/business/pages/OrderPage.ts', 'export class OrderPage {}\n')
  write(root, 'e2e/90-env-specific/rate.spec.ts', "import { test } from '../fixtures'\ntest('RATE-001: 限流', async ({ adminApi }) => {\n  await adminApi.postRaw('/api/manager/order/list', {})\n})\n")
  write(root, 'frontend/web/package.json', JSON.stringify({ dependencies: { 'element-plus': '^2.9.0' } }))
  write(root, 'frontend/web/src/views/order/index.vue', '<template />')
  write(root, 'frontend/web/src/views/welcome/index.vue', '<template />')
  // 轮次：全量、全绿；startedAt 取一分钟前，结果文件的修改时间落在轮次之内
  const runId = '20261217-120000'
  const runDir = path.join(root, 'e2e/.e2e-runtime/orchestrator', runId)
  const startedAt = new Date(Date.now() - 60_000).toISOString()
  write(root, `e2e/.e2e-runtime/orchestrator/${runId}/run.json`, JSON.stringify({ runId, pid: deadPid(), startedAt, finishedAt: null, args: ['--workers=4'], channel: 'ts', logFile: path.join(runDir, 'output.log') }))
  write(root, `e2e/.e2e-runtime/orchestrator/${runId}/output.log`, '  4 passed (1.0m)\n[test:isolated] Playwright 退出码：0\n')
  const report = reportOf([
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-001"),
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-002"),
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-003"),
    at(ORDER_SPEC, 'business/order.spec.ts', "test('BIZ-ORDER-004"),
    at(HELPER_SPEC, 'business/order-helper.spec.ts', "test('BIZ-ORDER-010"),
    at(HELPER_SPEC, 'business/order-helper.spec.ts', "test('BIZ-ORDER-011"),
    at(HELPER_SPEC, 'business/order-helper.spec.ts', "test('BIZ-ORDER-012"),
    at(HELPER_SPEC, 'business/order-helper.spec.ts', "test('BIZ-ORDER-013"),
  ])
  write(root, 'e2e/test-results/results.json', JSON.stringify(report))
  write(root, 'e2e/.e2e-runtime/meta/meta.json', JSON.stringify({ mode: 'project', excluded: ['90-env-specific'], templates: { admin: '0.0.73' } }))
  return { root, runId }
}

async function callMain(argv) {
  const before = process.exitCode
  try {
    const out = []
    const result = await main(argv, { stdout: value => out.push(value) })
    return { result: out.at(-1) ?? result, exitCode: process.exitCode }
  } finally {
    process.exitCode = before
  }
}

test('coverage 子命令（TS 通道）：端到端——第一次跑列出待补项并退出 1；写了 notes 再跑退出 0，coverage.md / coverage.json 落在轮次目录', async () => {
  const { root, runId } = makeTsProject()
  try {
    const first = await callMain(['coverage', root])
    assert.equal(first.exitCode, 1)
    assert.equal(first.result.runId, runId)
    assert.equal(first.result.scope.scope, 'full')
    assert.equal(first.result.notesLoaded, false)
    const byKey = Object.fromEntries(first.result.todo.map(item => [item.key, item]))
    // 没有任何用例引用的端点 → 待补原因与建议；90-env-specific 里的引用由底座默认排除 → 未纳入（自带说明，不用补）
    assert.ok(byKey['POST /api/manager/order/create'] === undefined)
    assert.ok(byKey['GET /api/manager/order/multi'] === undefined, 'helper 文件级引用 + 导入文件全绿 → 已覆盖')
    assert.deepEqual(byKey['GET /api/manager/order/list']?.need ?? [], [], '90-env-specific 也引用了 list，但 002 的用例体里就有 → 已覆盖')
    assert.ok(first.result.uncovered.every(item => item.key !== 'GET /api/manager/order/list'))
    // .tw/reference 下的副本 Controller 不算；env/ 下的脚本里的路径不算用例引用
    assert.ok(!first.result.summary.modules.some(item => item.module === 'GhostController'))
    // 界面入口：order 对上 OrderPage（没人用 → 待对账）、welcome 没有页面对象（待对账）
    assert.equal(byKey['view:order'].status, 'pending')
    assert.ok(byKey['view:order'].hint.includes('OrderPage'))
    assert.equal(byKey['view:welcome'].status, 'pending')
    assert.equal(first.result.caseLedger.find(item => item.name === 'BIZ-ORDER').passed, 8)
    assert.ok(fs.existsSync(first.result.coverageFile) && fs.existsSync(first.result.ledgerFile))
    assert.ok(fs.readFileSync(first.result.coverageFile, 'utf8').includes('## 4 未覆盖清单'))
    assert.ok(first.result.next.includes('coverage-notes.json'))
    // 拼不出路由的控制器是清单问题：没交代之前一直拦着（退出码 1）
    assert.ok(first.result.problems.some(problem => problem.includes('NoRouteController：类上没有 [Route]')))

    // 写 notes：给待补项判定、补一条业务流程、点名已知的清单问题，再跑一次
    const notes = {
      acknowledge: ['NoRouteController'],
      decide: {
        'view:order': { status: 'covered', by: ['BIZ-ORDER-001'], note: '页面由 BIZ-ORDER-001 的界面步骤走到' },
        'view:welcome': { status: 'uncovered', reason: 'product-constraint', manual: '登录后看首页欢迎页能渲染、无报错' },
      },
      add: [
        { key: 'flow:order-create', kind: 'flow', module: 'OrderManagerController', name: '下单主流程（界面）', status: 'covered', by: ['BIZ-ORDER-001'], critical: true },
      ],
    }
    for (const item of first.result.todo) {
      if (item.key.startsWith('view:')) continue
      notes.decide[item.key] = { status: 'uncovered', reason: 'implicit-only', manual: `打开浏览器开发者工具的网络面板，操作一遍 ${item.key} 对应的页面，确认请求返回 200` }
    }
    write(root, `e2e/.e2e-runtime/orchestrator/${runId}/coverage-notes.json`, JSON.stringify(notes, null, 2))
    const second = await callMain(['coverage', root, '--run-id', runId])
    assert.equal(second.exitCode, 0, JSON.stringify(second.result.problems))
    assert.equal(second.result.notesLoaded, true)
    assert.equal(second.result.todo.length, 0)
    assert.equal(second.result.problems.length, 0)
    assert.equal(second.result.summary.byKind.flow.covered, 1)
    assert.ok(second.result.reportBlock.startsWith('覆盖率（功能覆盖，取自 coverage.md）：测点'))
    assert.ok(second.result.next.includes('reportBlock'))
    const markdown = fs.readFileSync(second.result.coverageFile, 'utf8')
    assert.ok(markdown.includes('| 判定方式 | 机械判定 ') && markdown.includes('notes：`'))
    assert.ok(markdown.includes('| flow:order-create | OrderManagerController | 业务流程 |'))
    const stored = JSON.parse(fs.readFileSync(second.result.ledgerFile, 'utf8'))
    assert.equal(stored.runId, runId)
    assert.equal(stored.rows.length, second.result.summary.total)

    // --notes 指到别处也能用（沿用上一轮的判定）；子集轮的覆盖范围如实标出
    const other = path.join(root, 'e2e/.e2e-runtime/orchestrator', runId, 'notes-elsewhere.json')
    fs.copyFileSync(second.result.notesFile, other)
    const third = await callMain(['coverage', root, '--run-id', runId, '--notes', other])
    assert.equal(third.exitCode, 0)
    assert.equal(third.result.notesFile, other)
    const subsetDir = path.join(root, 'e2e/.e2e-runtime/orchestrator', '20261217-130000')
    write(root, 'e2e/.e2e-runtime/orchestrator/20261217-130000/run.json', JSON.stringify({ runId: '20261217-130000', pid: deadPid(), startedAt: new Date().toISOString(), finishedAt: null, args: ['--grep=BIZ-ORDER-010', '--workers=4'], channel: 'ts', logFile: path.join(subsetDir, 'output.log') }))
    write(root, 'e2e/.e2e-runtime/orchestrator/20261217-130000/output.log', '  1 passed\n[test:isolated] Playwright 退出码：0\n')
    write(root, 'e2e/test-results/results.json', JSON.stringify(reportOf([at(HELPER_SPEC, 'business/order-helper.spec.ts', "test('BIZ-ORDER-010")])))
    const subset = await callMain(['coverage', root, '--run-id', '20261217-130000', '--notes', other])
    assert.equal(subset.result.scope.scope, 'subset')
    assert.deepEqual(subset.result.scope.args, ['--grep=BIZ-ORDER-010'])
    assert.ok(fs.readFileSync(subset.result.coverageFile, 'utf8').includes('子集（`--grep=BIZ-ORDER-010`）'))
    const subsetByKey = Object.fromEntries(subset.result.notGreen.map(item => [item.key, item]))
    assert.equal(subsetByKey['POST /api/manager/order/delete/{id}'].status, 'notRun')
    assert.equal(subsetByKey['POST /api/manager/order/delete/{id}'].cause, 'subset')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('coverage 子命令（Python 通道）：清单由 notes 的 add 给，by 指向本轮通过的用例才算已覆盖；没有可对账的结果、还在跑、没有轮次都报用法错误', async () => {
  const root = tmp('e2e-cov-py-')
  try {
    write(root, 'testing/run_all.py', 'print("[run_all] 退出码：0")\n')
    write(root, 'testing/config.py', 'BASE_URL = ""\n')
    write(root, 'testing/TEST_PLAN.md', '# TEST_PLAN\n')
    const runId = '20261217-140000'
    const runDir = path.join(root, 'testing/.e2e-runtime/orchestrator', runId)
    write(root, `testing/.e2e-runtime/orchestrator/${runId}/run.json`, JSON.stringify({ runId, pid: deadPid(), startedAt: new Date(Date.now() - 60_000).toISOString(), finishedAt: null, args: [], channel: 'python', logFile: path.join(runDir, 'output.log') }))
    write(root, `testing/.e2e-runtime/orchestrator/${runId}/output.log`, '[run_all] 退出码：0\n')
    write(root, 'testing/reports/findings.json', JSON.stringify({ results: [
      { id: 'TC-S1-01', name: '首页加载', status: 'pass', error: '', duration: 1, stage_idx: 1, stage_name: 'S1 基础', module: 'tests.test_s1_web' },
      { id: 'TC-S1-02', name: '设置抽屉', status: 'fail', error: 'x', duration: 1, stage_idx: 1, stage_name: 'S1 基础', module: 'tests.test_s1_web' },
    ] }))
    write(root, 'testing/reports/plan.json', JSON.stringify({ stages: [{ stage_idx: 1, stage_name: 'S1 基础', modules: ['tests.test_s1_web'] }] }))
    const empty = await callMain(['coverage', root])
    assert.equal(empty.exitCode, 1, '清单为空 → 没法对账')
    assert.ok(empty.result.problems.some(problem => problem.includes('清单为空')))
    assert.deepEqual(empty.result.caseLedger, [{ name: 'S1 基础 / test_s1_web', passed: 1, failed: 1, skipped: 0, didNotRun: 0 }])
    write(root, `testing/.e2e-runtime/orchestrator/${runId}/coverage-notes.json`, JSON.stringify({
      add: [
        { key: 'page:home', kind: 'page', module: 'Web', name: '首页', status: 'covered', by: ['TC-S1-01'] },
        { key: 'page:settings', kind: 'page', module: 'Web', name: '设置抽屉', status: 'covered', by: ['TC-S1-02'] },
        { key: 'flow:chat', kind: 'flow', module: 'Web', name: '对话流', status: 'uncovered', reason: 'external-dependency', manual: '配好真实模型 Key 后发一条消息，看回复流式返回' },
      ],
    }))
    const done = await callMain(['coverage', root])
    assert.equal(done.exitCode, 1, '设置抽屉引用的用例本轮失败 → 不算已覆盖，要改判')
    assert.ok(done.result.problems.some(problem => problem.includes('TC-S1-02:failed')))
    write(root, `testing/.e2e-runtime/orchestrator/${runId}/coverage-notes.json`, JSON.stringify({
      add: [
        { key: 'page:home', kind: 'page', module: 'Web', name: '首页', status: 'covered', by: ['TC-S1-01'] },
        { key: 'page:settings', kind: 'page', module: 'Web', name: '设置抽屉', status: 'failed', by: ['TC-S1-02'] },
        { key: 'flow:chat', kind: 'flow', module: 'Web', name: '对话流', status: 'uncovered', reason: 'external-dependency', manual: '配好真实模型 Key 后发一条消息，看回复流式返回' },
      ],
    }))
    const final = await callMain(['coverage', root])
    assert.equal(final.exitCode, 0, JSON.stringify(final.result.problems))
    assert.equal(final.result.summary.covered, 1)
    assert.equal(final.result.summary.failed, 1)
    assert.equal(final.result.summary.uncovered, 1)
    assert.equal(final.result.summary.rate, 1 / 3)
    assert.equal(final.result.channel, 'python')
    assert.ok(fs.readFileSync(final.result.coverageFile, 'utf8').includes('## 3 用例台账（按阶段 / 模块）'))

    // 没有 results 的轮次 / 不存在的轮次：用法错误（抛错，由入口转成退出码 2）
    write(root, 'testing/.e2e-runtime/orchestrator/20261217-150000/run.json', JSON.stringify({ runId: '20261217-150000', pid: deadPid(), startedAt: new Date().toISOString(), finishedAt: null, args: [], channel: 'python', logFile: path.join(root, 'testing/.e2e-runtime/orchestrator/20261217-150000/output.log') }))
    write(root, 'testing/.e2e-runtime/orchestrator/20261217-150000/output.log', 'Traceback\n[run_all] 退出码：2\n')
    write(root, 'testing/reports/findings.json', '{"results": []}')
    write(root, 'testing/reports/plan.json', '{"stages": []}')
    await assert.rejects(() => callMain(['coverage', root, '--run-id', '20261217-150000']), error => error.message.includes('没有测试结果'))
    await assert.rejects(() => callMain(['coverage', root, '--run-id', 'nope']), error => error.message.includes('找不到轮次'))
    await assert.rejects(() => callMain(['coverage', path.join(root, 'empty')]), error => error.message.includes('项目根不存在'))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('coverage 的参数：--notes 只属于 coverage；report 之后提示先做覆盖对账', () => {
  const options = parseArgs(['coverage', 'D:/proj', '--run-id', 'r1', '--notes', 'prev/coverage-notes.json'])
  assert.equal(options.command, 'coverage')
  assert.equal(options.runId, 'r1')
  assert.equal(options.notes, 'prev/coverage-notes.json')
  assert.equal(parseArgs(['coverage', 'D:/proj']).notes, '')
  assert.throws(() => parseArgs(['report', 'D:/proj', '--notes', 'x.json']), error => error.message.includes('--notes 只属于 coverage'))
  assert.throws(() => parseArgs(['coverage', 'D:/proj', '--notes']), error => error.message.includes('后面要跟一个值'))
  assert.throws(() => parseArgs(['cover', 'D:/proj']), error => error.message.includes('coverage'))
  for (const status of [{ verdict: 'green' }, { verdict: 'red' }, { verdict: 'amber' }]) {
    assert.ok(nextStepOf(status).includes('coverage'), status.verdict)
  }
  assert.ok(nextStepOf({ verdict: 'green' }).includes('执行 cleanup 收尾'))
})
