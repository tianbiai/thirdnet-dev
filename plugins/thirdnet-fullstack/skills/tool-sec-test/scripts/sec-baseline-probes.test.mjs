// sec-baseline-probes.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-baseline-probes.test.mjs
// 判定 / 计划是纯函数；executeBaseline 的副作用全部经注入的 send 桩——不发网络、不起子进程、不碰磁盘。
// 判定口径的单一出处是 references/baseline.md，用例按它的每条探针正反例组织。
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { executeBaseline, findSecretFields, judgeAuth, judgeCors, judgeErrorLeak, judgeExposure, judgeHttpMethods, judgeHttpsRedirect, judgeSecurityHeaders, judgeSensitiveFields, judgeVersionDisclosure, loadEndpointRows, parsePermissionRows, planBaselineProbes, PROBE_IDS, readOnlySemantic, renderBaselineMarkdown, SECRET_FIELDS } from './sec-baseline-probes.mjs'

/** 确定性随机：注入 planBaselineProbes 的 random，固定串让断言稳定 */
const seededRandom = () => 'feed0001'
/** 带错误码的错误（send 桩按它分类） */
const err = (code, message) => Object.assign(new Error(message ?? code), { code })
/** 目标 scope：runId 固定 r1，回环直连写模式；覆盖项整体替换对应块 */
const scopeOf = (over = {}) => ({
  runId: 'r1',
  mode: 'write',
  target: { url: 'http://10.0.0.5:5000', tier: 'local', frontend: false, environment: 'Development' },
  ...over,
})
/**
 * send 桩：按请求的 label（没有 label 用「方法 路径」）取响应或错误；'*' 是兜底路由。
 * route = { status?, headers?, bodyText?, error? }；没配到的请求抛错（模拟发送失败）。
 * send.calls 记下全部收到的请求，供「副作用全经 send」的断言用。
 */
function stubSend(routes) {
  const calls = []
  const send = async request => {
    calls.push(request)
    const key = request.label ?? `${request.method} ${request.path}`
    const route = routes[key] ?? routes['*']
    if (!route) throw new Error(`stub 没有配路由：${key}`)
    if (route.error) throw route.error
    return { status: route.status ?? 200, headers: route.headers ?? {}, bodyText: route.bodyText ?? '' }
  }
  send.calls = calls
  return send
}

// ---- 常量 ----

test('PROBE_IDS / SECRET_FIELDS：八条探针齐全，敏感字段清单复用底座的精确清单', () => {
  assert.deepEqual(PROBE_IDS, ['B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08'])
  assert.deepEqual([...SECRET_FIELDS], ['password', 'password_hash', 'passwordHash', 'pwd', 'pwd_hash', 'salt'])
})

// ---- B01 判定 ----

test('judgeSecurityHeaders / judgeVersionDisclosure：JSON 响应不要求 CSP / XFO，HTML 响应要求；版本号另算一条', () => {
  const json = judgeSecurityHeaders({ contentType: 'application/json', headers: { 'x-content-type-options': 'nosniff' } })
  assert.equal(json.hit, false); assert.equal(json.type, 'missing-header'); assert.ok(json.advice, 'JSON 缺 CSP 等只记建议')
  const html = judgeSecurityHeaders({ contentType: 'text/html', headers: {} })
  assert.equal(html.hit, true); assert.equal(html.level, 'Minor'); assert.equal(html.needsDeployRecheck, true)
  const ver = judgeVersionDisclosure({ headers: { server: 'Kestrel', 'x-powered-by': 'ASP.NET Core/10.0' } })
  assert.equal(ver.hit, true); assert.equal(ver.type, 'version-disclosure'); assert.match(ver.evidence, /x-powered-by/)
  assert.equal(judgeVersionDisclosure({ headers: { server: 'Kestrel' } }).hit, false)
})

test('judgeSecurityHeaders 细节：头名不分大小写；frame 防护二选一但 CSP 本身仍必须有；数据响应缺 nosniff 也命中', () => {
  const xfo = judgeSecurityHeaders({ contentType: 'text/html', headers: { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' } })
  assert.equal(xfo.hit, true); assert.match(xfo.evidence, /Content-Security-Policy/); assert.doesNotMatch(xfo.evidence, /frame-ancestors/, 'XFO 在场时 frame-ancestors 不算缺')
  const guarded = judgeSecurityHeaders({ contentType: 'text/html', headers: { 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'self'; frame-ancestors 'self'", 'referrer-policy': 'no-referrer' } })
  assert.equal(guarded.hit, false); assert.equal(guarded.advice, undefined)
  const data = judgeSecurityHeaders({ contentType: 'application/json', headers: {} })
  assert.equal(data.hit, true); assert.match(data.evidence, /X-Content-Type-Options/)
  const wrongValue = judgeSecurityHeaders({ contentType: 'application/json', headers: { 'x-content-type-options': 'sniff' } })
  assert.equal(wrongValue.hit, true, '值不是 nosniff 等于缺')
})

// ---- B02 判定 ----

test('judgeHttpMethods：回显成发现并带网关注与需部署后复核；Allow 列了 TRACE 但被拒记建议；2xx 无回显不算', () => {
  const hit = judgeHttpMethods({ optionsAllow: 'GET, HEAD, TRACE', traceStatus: 200, traceEchoes: true })
  assert.equal(hit.hit, true); assert.equal(hit.type, 'trace-enabled'); assert.equal(hit.level, 'Minor'); assert.match(hit.note, /网关/)
  assert.equal(hit.needsDeployRecheck, true, 'B02 命中与 B01 / B04 / B05 一样标需部署后复核')
  const advised = judgeHttpMethods({ optionsAllow: 'GET, TRACE', traceStatus: 405, traceEchoes: false })
  assert.equal(advised.hit, false); assert.match(advised.advice, /Allow/)
  const silent = judgeHttpMethods({ optionsAllow: 'GET', traceStatus: 200, traceEchoes: false })
  assert.equal(silent.hit, false)
  const clean = judgeHttpMethods({ optionsAllow: 'GET', traceStatus: 405, traceEchoes: false })
  assert.equal(clean.hit, false); assert.equal(clean.advice, undefined)
})

// ---- B03 判定 ----

test('judgeCors：回显任意源即命中，* 无凭据只算加固建议', () => {
  assert.equal(judgeCors({ origin: 'http://evil.example', allowOrigin: 'http://evil.example', allowCredentials: false }).hit, true)
  const star = judgeCors({ origin: 'http://evil.example', allowOrigin: '*', allowCredentials: false })
  assert.equal(star.hit, false); assert.equal(star.level, null); assert.ok(star.advice, '`*` 无凭据记加固建议')
  assert.equal(judgeCors({ origin: 'http://evil.example', allowOrigin: 'https://app.example', allowCredentials: true }).hit, false)
})

test('judgeCors 其余分支：* 且带凭据是配置自相矛盾按发现报；回显字面 null 算命中；没有 ACAO 不命中', () => {
  assert.equal(judgeCors({ origin: 'http://evil.example', allowOrigin: '*', allowCredentials: true }).hit, true)
  assert.equal(judgeCors({ origin: 'null', allowOrigin: 'null', allowCredentials: false }).hit, true)
  assert.equal(judgeCors({ origin: 'http://evil.example', allowOrigin: null, allowCredentials: false }).hit, false)
})

// ---- B04 判定 ----

test('judgeExposure：/health 只有带细节才算，/help 可达按环境标注；SPA 回退与 401 / 403 不算可达', () => {
  assert.equal(judgeExposure({ path: '/health', status: 200, contentType: 'application/json', bodyDetail: false, environment: 'Development' }).hit, false)
  const h = judgeExposure({ path: '/help/index.html', status: 200, contentType: 'text/html', bodyDetail: true, environment: 'Development' })
  assert.equal(h.hit, true); assert.match(h.note, /生产须关闭/)
  assert.equal(judgeExposure({ path: '/.env', status: 200, contentType: 'text/html', bodyDetail: false, environment: 'Development', frontend: true }).hit, false, '前端 dev server 把未知路径回退成入口页')
  assert.equal(judgeExposure({ path: '/metrics', status: 401, contentType: 'application/json', bodyDetail: false, environment: 'Development' }).hit, false)
  assert.equal(judgeExposure({ path: '/.env', status: 200, contentType: 'application/octet-stream', bodyDetail: false, environment: 'Production' }).hit, true)
})

test('judgeExposure 细节：/health 带细节命中；/openapi 2xx 命中带需部署后复核；生产目标不加复核标注；swagger.json 回 SPA 入口不算', () => {
  const health = judgeExposure({ path: '/health', status: 200, contentType: 'application/json', bodyDetail: true, environment: 'Development' })
  assert.equal(health.hit, true)
  const openapi = judgeExposure({ path: '/openapi', status: 200, contentType: 'application/json', bodyDetail: false, environment: 'Development' })
  assert.equal(openapi.hit, true); assert.equal(openapi.needsDeployRecheck, true)
  const prod = judgeExposure({ path: '/.env', status: 200, contentType: 'application/octet-stream', bodyDetail: false, environment: 'Production' })
  assert.equal(prod.needsDeployRecheck, false)
  const swagger = judgeExposure({ path: '/help/admin/swagger.json', status: 200, contentType: 'text/html', bodyDetail: false, environment: 'Development', frontend: true })
  assert.equal(swagger.hit, false)
  const swaggerMiss = judgeExposure({ path: '/help/admin/swagger.json', status: 404, contentType: 'text/html', bodyDetail: false, environment: 'Development' })
  assert.match(swaggerMiss.evidence, /只自动试 admin/, 'swagger 分组的未命中证据注明只自动试 admin 组（业务版本组不自动探）')
  assert.ok(!judgeExposure({ path: '/metrics', status: 404 }).evidence.includes('admin'), '非 swagger 路径的未命中证据不带分组说明')
})

test('judgeExposure：SPA 回退只对前端目标抑制——后端目标上 text/html 的真实页面照常命中', () => {
  const backend = judgeExposure({ path: '/debug', status: 200, contentType: 'text/html', bodyDetail: false, environment: 'Development' })
  assert.equal(backend.hit, true, 'frontend 缺省 false，不抑制')
  assert.equal(backend.level, 'Minor')
  const frontend = judgeExposure({ path: '/debug', status: 200, contentType: 'text/html', bodyDetail: false, environment: 'Development', frontend: true })
  assert.equal(frontend.hit, false)
  assert.match(frontend.note, /SPA 回退/)
})

// ---- B05 判定 ----

test('judgeErrorLeak：5xx 且正文带堆栈 / 驱动名才命中并按环境标注；4xx 校验提示与通用错误码不算', () => {
  const hit = judgeErrorLeak({ status: 500, body: 'System.Exception: x\n at Foo(Bar.cs):line 12', environment: 'Development' })
  assert.equal(hit.hit, true); assert.equal(hit.type, 'info-leak'); assert.equal(hit.level, 'Minor')
  assert.match(hit.note, /生产须关闭/); assert.equal(hit.needsDeployRecheck, true)
  assert.equal(judgeErrorLeak({ status: 400, body: '字段 name 不能为空', environment: 'Development' }).hit, false)
  assert.equal(judgeErrorLeak({ status: 500, body: '{"code":"INTERNAL_ERROR"}', environment: 'Production' }).hit, false, '通用业务错误码不含技术细节')
  const prod = judgeErrorLeak({ status: 500, body: 'Npgsql.NpgsqlException (0x80004005)', environment: 'Production' })
  assert.equal(prod.hit, true); assert.equal(prod.needsDeployRecheck, false, '目标本身就是生产，没有「部署后复核」可标')
  const unknown = judgeErrorLeak({ status: 500, body: 'SELECT * FROM Orders WHERE 1=1', environment: 'unknown' })
  assert.equal(unknown.hit, true); assert.equal(unknown.needsDeployRecheck, true, '环境未知时部署形态也未知，标复核')
})

// ---- B06 判定 ----

test('judgeAuth：任一变体不是 401 即命中；2xx 是发现，403 / 404 是未确认候选', () => {
  const ok = judgeAuth({ results: [{ variant: 'none', status: 401 }, { variant: 'alg-none', status: 401 }, { variant: 'garbage', status: 200 }] })
  assert.equal(ok.hit, true); assert.equal(ok.unconfirmed, false); assert.equal(ok.type, 'auth-bypass')
  const deny = judgeAuth({ results: [{ variant: 'none', status: 401 }, { variant: 'garbage', status: 403 }] })
  assert.equal(deny.hit, true); assert.equal(deny.unconfirmed, true); assert.match(deny.note, /401/)
  assert.equal(judgeAuth({ results: [{ variant: 'none', status: 401 }, { variant: 'garbage', status: 401 }] }).hit, false)
})

// ---- B07 判定 ----

test('findSecretFields：复用底座的精确清单，access_token 不算', () => {
  assert.deepEqual(findSecretFields({ access_token: 'x', user: { password_hash: 'h', items: [{ pwd: 'p' }] } }), ['$.user.password_hash', '$.user.items[0].pwd'])
})

test('judgeSensitiveFields：登录响应里的 access_token 放行，列表里就是命中；值为空只记建议；证据不带值', () => {
  assert.equal(judgeSensitiveFields({ label: 'login', text: '{"access_token":"t0k","refresh_token":"r"}' }).hit, false)
  const hit = judgeSensitiveFields({ label: 'list', text: '{"items":[{"id":1,"password_hash":"$2a$10$abcdefghijklmnop"}]}' })
  assert.equal(hit.hit, true); assert.equal(hit.type, 'secret-field'); assert.equal(hit.level, 'Critical')
  assert.match(hit.evidence, /password_hash/); assert.doesNotMatch(hit.evidence, /\$2a\$10/, '证据只写键路径')
  assert.equal(judgeSensitiveFields({ label: 'list', text: '{"items":[{"id":1,"salt":null}]}' }).hit, false)
  assert.equal(judgeSensitiveFields({ label: 'list', text: '{"password_policy":{}}' }).hit, false)
  assert.equal(judgeSensitiveFields({ label: 'list', text: '{"items":[{"id":1,"refresh_token":"r"}]}' }).hit, true, '别人的 refresh_token 是真泄露')
})

test('judgeSensitiveFields 其余：空值键记加固建议；登录响应里的口令哈希仍命中；非 JSON 记未查', () => {
  const emptyOnly = judgeSensitiveFields({ label: 'detail', text: '{"user":{"salt":""}}' })
  assert.equal(emptyOnly.hit, false); assert.match(emptyOnly.advice, /salt|空/)
  assert.equal(judgeSensitiveFields({ label: 'login', text: '{"password_hash":"$2a$10$x"}' }).hit, true, '白名单只放行令牌三键，不放行口令哈希')
  const notJson = judgeSensitiveFields({ label: 'list', text: 'not json' })
  assert.equal(notJson.hit, false); assert.match(notJson.note, /JSON/)
})

// ---- B08 判定 ----

test('judgeHttpsRedirect：2xx 与跳到 http 都是命中；301 / 302 / 307 / 308 跳 https 不命中；3xx 无 Location 按未跳处理', () => {
  assert.equal(judgeHttpsRedirect({ httpStatus: 200, location: null }).hit, true)
  assert.equal(judgeHttpsRedirect({ httpStatus: 302, location: 'http://sec.example/home' }).hit, true)
  for (const code of [301, 302, 307, 308]) assert.equal(judgeHttpsRedirect({ httpStatus: code, location: 'https://sec.example/' }).hit, false, String(code))
  const noLocation = judgeHttpsRedirect({ httpStatus: 301, location: null })
  assert.equal(noLocation.hit, false, '3xx 无 Location 落地协议未证明，不命中'); assert.match(noLocation.note, /落地协议未证明/)
})

// ---- 只读语义 ----

test('readOnlySemantic / planBaselineProbes：只读模式下 B05 / B06 只选只读语义的端点，没有可选的就不发', () => {
  assert.equal(readOnlySemantic('GET', '/api/manager/order/list'), true); assert.equal(readOnlySemantic('POST', '/api/manager/order/export'), true)
  assert.equal(readOnlySemantic('POST', '/api/manager/order/create'), false); assert.equal(readOnlySemantic('POST', '/api/manager/order/submit'), false)
  const scope = { target: { tier: 'local' }, mode: 'readonly' }
  const endpoints = [{ method: 'POST', path: '/api/manager/order/create', kind: 'permission', anonymous: false }, { method: 'GET', path: '/api/manager/order/list', kind: 'permission', anonymous: false }]
  const plan = planBaselineProbes({ scope, endpoints })
  for (const id of ['B05', 'B06']) assert.ok(plan.find(p => p.id === id).requests.every(r => r.path === '/api/manager/order/list'))
  const none = planBaselineProbes({ scope, endpoints: [endpoints[0]] }).find(p => p.id === 'B05')
  assert.equal(none.requests.length, 0); assert.match(none.note, /只读语义/)
  const write = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints }).find(p => p.id === 'B06')
  assert.equal(write.requests.some(r => r.path === '/api/manager/order/create'), true)
})

test('readOnlySemantic 边界：方法不分大小写；带查询串 / 尾斜杠取最后一段；认不出的动词按写处理', () => {
  assert.equal(readOnlySemantic('get', '/api/x/list'), true)
  assert.equal(readOnlySemantic('POST', '/api/x/query?page=2'), true)
  assert.equal(readOnlySemantic('POST', '/api/x/tree/'), true)
  assert.equal(readOnlySemantic('PUT', '/api/x/list'), true, '非 GET 按路径最后一段判')
  assert.equal(readOnlySemantic('POST', '/api/x/import'), false)
})

// ---- 计划 ----

test('planBaselineProbes：B08 只对远端目标；B06 排除匿名端点', () => {
  const local = planBaselineProbes({ scope: { target: { tier: 'local' } }, endpoints: [{ path: '/api/manager/order/list', anonymous: false }] })
  assert.equal(local.some(p => p.id === 'B08'), false)
  const remote = planBaselineProbes({ scope: { target: { tier: 'remote' } }, endpoints: [] })
  assert.equal(remote.some(p => p.id === 'B08'), true); assert.equal(remote.find(p => p.id === 'B06').requests.length, 0)
})

test('planBaselineProbes B01 / B02 / B03：HTML 用帮助页（前端目标用入口页）、JSON 用第一个受保护端点；TRACE 带标记；B03 两个 Origin', () => {
  const scope = { target: { tier: 'local', frontend: false }, mode: 'write' }
  const endpoints = [
    { method: 'POST', path: '/api/manager/order/create', kind: 'permission', anonymous: false },
    { method: 'GET', path: '/api/manager/order/list', kind: 'permission', anonymous: false },
  ]
  const plan = planBaselineProbes({ scope, endpoints, random: seededRandom })
  const b01 = plan.find(p => p.id === 'B01')
  assert.equal(b01.requests[0].path, '/help/index.html')
  assert.equal(b01.requests[1].path, '/api/manager/order/create', '第一个受保护端点（不限方法），请求用 GET 免得只读模式发写语义')
  const frontend = planBaselineProbes({ scope: { target: { tier: 'local', frontend: true }, mode: 'write' }, endpoints: [], random: seededRandom })
  const fe01 = frontend.find(p => p.id === 'B01')
  assert.equal(fe01.requests[0].path, '/')
  assert.equal(fe01.requests[1].path, '/api/manager/auth/info', '端点表为空用默认受保护端点')
  const b02 = plan.find(p => p.id === 'B02')
  assert.equal(b02.requests.find(r => r.label === 'trace').headers['X-SEC-Marker'], 'feed0001')
  assert.equal(b02.requests.find(r => r.label === 'options').method, 'OPTIONS')
  const b03 = plan.find(p => p.id === 'B03')
  assert.deepEqual(b03.requests.map(r => r.headers.Origin), ['http://feed0001.example', 'null'])
  assert.equal(b03.requests[0].path, '/api/manager/order/list', '第一个受保护的 GET 端点')
})

test('planBaselineProbes B04：固定路径表带 helpGroups 的 swagger 分组', () => {
  const plan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints: [], helpGroups: ['admin', 'biz'], random: seededRandom })
  assert.deepEqual(plan.find(p => p.id === 'B04').requests.map(r => r.path), [
    '/help/index.html', '/help/admin/swagger.json', '/help/biz/swagger.json', '/openapi', '/metrics', '/health', '/debug', '/.env', '/trace',
  ])
})

test('planBaselineProbes B05：readonly 三种畸形输入；production-readonly 只发畸形 JSON；GET 端点走 query、POST 端点走 body', () => {
  const endpoints = [
    { method: 'POST', path: '/api/manager/order/export', kind: 'permission', anonymous: false },
    { method: 'GET', path: '/api/manager/order/list', kind: 'permission', anonymous: false },
  ]
  const ro = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'readonly' }, endpoints, random: seededRandom }).find(p => p.id === 'B05')
  assert.deepEqual(ro.requests.map(r => r.label), ['bad-json', 'long-string', 'wrong-type'])
  assert.equal(ro.requests[0].body, '{"a":')
  assert.equal(ro.requests[0].headers['Content-Type'], 'application/json')
  assert.match(ro.requests[1].body, /"a":"A{8,}"/, '超长值是合法 JSON 里的长字符串')
  const pro = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'production-readonly' }, endpoints, random: seededRandom }).find(p => p.id === 'B05')
  assert.deepEqual(pro.requests.map(r => r.label), ['bad-json'])
  const getOnly = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'readonly' }, endpoints: [endpoints[1]], random: seededRandom }).find(p => p.id === 'B05')
  assert.equal(getOnly.requests[0].method, 'GET')
  assert.equal(getOnly.requests[0].path, '/api/manager/order/list', '路径保持端点原样，畸形值放 query 字段')
  assert.equal(getOnly.requests[0].query, '{"a":')
  assert.equal(getOnly.requests[0].body, undefined)
})

test('planBaselineProbes B06：前 3 个非匿名受保护端点，每端点七个变体；篡改载荷标 auth、alg=none 是空签名的三段式', () => {
  const endpoints = [
    { method: 'GET', path: '/api/manager/order/list', kind: 'permission', anonymous: false },
    { method: 'POST', path: '/api/manager/order/create', kind: 'permission', anonymous: false },
    { method: 'GET', path: '/api/manager/auth/info', kind: 'bare', anonymous: true },
    { method: 'GET', path: '/api/b/thing/list', kind: 'permission', anonymous: false },
  ]
  const b06 = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints, random: seededRandom }).find(p => p.id === 'B06')
  const paths = [...new Set(b06.requests.map(r => r.path))]
  assert.deepEqual(paths, ['/api/manager/order/list', '/api/manager/order/create', '/api/b/thing/list'], '匿名端点不进、受保护的取前 3')
  const labels = b06.requests.filter(r => r.path === '/api/manager/order/list').map(r => r.label)
  assert.deepEqual(labels, ['none', 'tampered', 'alg-none', 'scheme-basic', 'scheme-key', 'garbage-random', 'garbage-signature'])
  const tampered = b06.requests.find(r => r.label === 'tampered')
  assert.equal(tampered.auth, 'tampered:A'); assert.equal(tampered.headers, undefined, '变体请求本身不带令牌值')
  const algNone = b06.requests.find(r => r.label === 'alg-none').headers.Authorization.split('.')
  assert.equal(algNone.length, 3); assert.equal(algNone[2], '', '空签名')
  assert.match(b06.requests.find(r => r.label === 'scheme-basic').headers.Authorization, /^Basic /)
  assert.match(b06.requests.find(r => r.label === 'scheme-key').headers.Authorization, /^Bearer sk-/)
  assert.ok(b06.requests.find(r => r.label === 'garbage-random').headers.Authorization.startsWith('Bearer '))
  const garbageSig = b06.requests.find(r => r.label === 'garbage-signature').headers.Authorization.split('.')
  assert.equal(garbageSig.length, 3); assert.notEqual(garbageSig[2], '', '签名段是乱串')
})

test('planBaselineProbes B07：登录 / 当前用户 / 列表 / 详情四个响应，除登录外都标账号 A', () => {
  const endpoints = [
    { method: 'POST', path: '/api/manager/order/export', kind: 'permission', anonymous: false },
    { method: 'GET', path: '/api/manager/order/list', kind: 'permission', anonymous: false },
    { method: 'GET', path: '/api/manager/order/detail', kind: 'permission', anonymous: false },
  ]
  const b07 = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints, random: seededRandom }).find(p => p.id === 'B07')
  const byLabel = Object.fromEntries(b07.requests.map(r => [r.label, r]))
  assert.deepEqual(b07.requests.map(r => r.label), ['login', 'current', 'list', 'detail'])
  assert.equal(byLabel.login.auth, 'login')
  assert.equal(byLabel.current.path, '/api/manager/auth/info'); assert.equal(byLabel.current.auth, 'A')
  assert.equal(byLabel.list.path, '/api/manager/order/list'); assert.equal(byLabel.list.auth, 'A')
  assert.equal(byLabel.detail.path, '/api/manager/order/detail'); assert.equal(byLabel.detail.auth, 'A')
  const bare = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints: [], random: seededRandom }).find(p => p.id === 'B07')
  assert.deepEqual(bare.requests.map(r => r.label), ['login', 'current'], '没有端点表时只有登录与当前用户')
})

test('planBaselineProbes B07：列表 / 详情优先不选导出类端点（/export 结尾排到最后），避免结构性落到非 JSON', () => {
  const endpoints = [
    { method: 'POST', path: '/api/manager/order/export', kind: 'permission', anonymous: false },
    { method: 'GET', path: '/api/manager/report/export', kind: 'permission', anonymous: false },
    { method: 'GET', path: '/api/manager/order/list', kind: 'permission', anonymous: false },
    { method: 'GET', path: '/api/manager/order/detail', kind: 'permission', anonymous: false },
  ]
  const b07 = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints, random: seededRandom }).find(p => p.id === 'B07')
  const byLabel = Object.fromEntries(b07.requests.map(r => [r.label, r]))
  assert.equal(byLabel.list.path, '/api/manager/order/list')
  assert.equal(byLabel.detail.path, '/api/manager/order/detail')
  const onlyExport = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints: [endpoints[0]], random: seededRandom }).find(p => p.id === 'B07')
  assert.equal(onlyExport.requests.find(r => r.label === 'list').path, '/api/manager/order/export', '只有导出端点时仍然要查（非 JSON 由 notes 记未查）')
})

test('planBaselineProbes B08：同主机换 http:// 的 absoluteUrl；默认注入 crypto.randomBytes 也有标记', () => {
  const plan = planBaselineProbes({ scope: { runId: 'r1', target: { url: 'https://sec.example:8443', tier: 'remote' }, mode: 'readonly' }, endpoints: [], random: seededRandom })
  const b08 = plan.find(p => p.id === 'B08')
  assert.equal(b08.requests[0].absoluteUrl, 'http://sec.example:8443/')
  assert.equal(b08.requests[0].path, '/')
  const withCrypto = planBaselineProbes({ scope: { target: { tier: 'remote' } }, endpoints: [] })
  const marker = withCrypto.find(p => p.id === 'B02').requests.find(r => r.label === 'trace').headers['X-SEC-Marker']
  assert.equal(typeof marker, 'string'); assert.match(marker, /^[0-9a-f]+$/)
})

// ---- 执行 ----

test('executeBaseline B01：两个响应各判一次，缺头与版本披露两条发现（需部署后复核），JSON 缺 CSP 记建议；副作用全经 send', async () => {
  const send = stubSend({
    html: { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', server: 'nginx/1.25.3' }, bodyText: '<html></html>' },
    json: { status: 401, headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff' }, bodyText: '{}' },
  })
  const plan = planBaselineProbes({ scope: { target: { tier: 'local', frontend: false }, mode: 'write' }, endpoints: [], random: seededRandom }).filter(p => p.id === 'B01')
  const result = await executeBaseline(plan, { send, scope: scopeOf(), environment: 'Development' })
  assert.equal(send.calls.length, 2)
  assert.equal(send.calls.every(c => typeof c.method === 'string' && typeof c.path === 'string'), true)
  assert.equal(result.findings.length, 2)
  const missing = result.findings.find(f => f.type === 'missing-header')
  assert.equal(missing.id, 'SEC-r1-B01')
  assert.equal(missing.source, 'baseline'); assert.equal(missing.category, 'A05')
  assert.equal(missing.proposedSeverity, 'Minor'); assert.equal(missing.verified, true); assert.equal(missing.status, 'finding')
  assert.equal(missing.needsDeployRecheck, true)
  assert.equal(missing.endpoint, 'GET /help/index.html')
  assert.deepEqual(missing.evidence, { request: 'GET /help/index.html', response: missing.evidence.response })
  const version = result.findings.find(f => f.type === 'version-disclosure')
  assert.equal(version.id, 'SEC-r1-B01-2', '同一探针多条发现加序号')
  assert.equal(result.advice.length, 1); assert.match(result.advice[0].advice, /Content-Security-Policy/)
  assert.deepEqual(result.notDone, []); assert.deepEqual(result.notApplicable, [])
})

test('executeBaseline 脱敏：证据文本里 Bearer 三段式与 access_token / password 的值都换成 ***', async () => {
  const leakBody = 'at Foo(Bar.cs):line 1; Authorization: Bearer abc.def.ghi; "access_token":"SUPERTOKEN"; "password":"pw123"'
  const send = stubSend({ 'bad-json': { status: 500, headers: { 'content-type': 'application/json' }, bodyText: leakBody } })
  const plan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'readonly' }, endpoints: [{ method: 'POST', path: '/api/manager/order/list', kind: 'permission', anonymous: false }], random: seededRandom }).filter(p => p.id === 'B05')
  const result = await executeBaseline(plan, { send, scope: scopeOf(), environment: 'Development' })
  assert.equal(result.findings.length >= 1, true)
  const text = JSON.stringify(result)
  assert.equal(text.includes('abc.def.ghi'), false)
  assert.equal(text.includes('SUPERTOKEN'), false)
  assert.equal(text.includes('pw123'), false)
  assert.equal(text.includes('Bearer ***'), true)
})

test('executeBaseline B02：TRACE 回显成发现并带「经网关需复核」的环境标注；Allow 列了 TRACE 但被拒记建议', async () => {
  const plan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, random: seededRandom }).filter(p => p.id === 'B02')
  const echo = stubSend({
    options: { status: 200, headers: { allow: 'GET, HEAD, TRACE' } },
    trace: { status: 200, headers: {}, bodyText: 'TRACE / HTTP/1.1\r\nX-SEC-Marker: feed0001\r\n' },
  })
  const a = await executeBaseline(plan, { send: echo, scope: scopeOf(), environment: 'Development' })
  assert.equal(a.findings.length, 1)
  assert.equal(a.findings[0].type, 'trace-enabled')
  assert.equal(a.findings[0].endpoint, 'TRACE /')
  assert.equal(a.findings[0].environmentNote, '直连应用测得；经网关是否可达需部署后复核')
  assert.equal(a.findings[0].needsDeployRecheck, true)
  const refused = stubSend({ options: { status: 200, headers: { allow: 'GET, TRACE' } }, trace: { status: 405 } })
  const b = await executeBaseline(plan, { send: refused, scope: scopeOf(), environment: 'Development' })
  assert.equal(b.findings.length, 0)
  assert.equal(b.advice.length, 1); assert.match(b.advice[0].advice, /TRACE/)
})

test('executeBaseline B03：回显任意源（401 也带头）成发现，同探针多条加序号；固定源不命中', async () => {
  const plan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints: [{ method: 'GET', path: '/api/manager/order/list', kind: 'permission', anonymous: false }], random: seededRandom }).filter(p => p.id === 'B03')
  const reflect = stubSend({
    'origin-random': { status: 401, headers: { 'access-control-allow-origin': 'http://feed0001.example', 'access-control-allow-credentials': 'true' } },
    'origin-null': { status: 401, headers: { 'access-control-allow-origin': 'null' } },
  })
  const a = await executeBaseline(plan, { send: reflect, scope: scopeOf(), environment: 'Development' })
  assert.equal(a.findings.length, 2)
  assert.equal(a.findings[0].id, 'SEC-r1-B03'); assert.equal(a.findings[1].id, 'SEC-r1-B03-2')
  assert.equal(a.findings[0].type, 'cors-reflection'); assert.equal(a.findings[0].proposedSeverity, 'Major')
  assert.equal(a.findings[0].endpoint, 'GET /api/manager/order/list')
  const fixed = stubSend({
    'origin-random': { status: 200, headers: { 'access-control-allow-origin': 'https://app.example' } },
    'origin-null': { status: 200, headers: {} },
  })
  const b = await executeBaseline(plan, { send: fixed, scope: scopeOf(), environment: 'Development' })
  assert.equal(b.findings.length, 0)
})

test('executeBaseline B04：多个命中并成一条、证据列全；SPA 回退、401、无细节的 /health 不算；同源 3xx 跟一次落到 2xx 算可达', async () => {
  const plan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, random: seededRandom }).filter(p => p.id === 'B04')
  const send = stubSend({
    '/help/index.html': { status: 200, headers: { 'content-type': 'text/html' }, bodyText: '<html>帮助</html>' },
    '/help/admin/swagger.json': { status: 404 },
    '/openapi': { status: 200, headers: { 'content-type': 'application/json' }, bodyText: '{"openapi":"3.0.0"}' },
    '/metrics': { status: 200, headers: { 'content-type': 'text/plain' }, bodyText: 'requests_total 1' },
    '/health': { status: 200, headers: { 'content-type': 'application/json' }, bodyText: '{"status":"ok"}' },
    '/debug': { status: 401 },
    '/.env': { status: 200, headers: { 'content-type': 'application/octet-stream' }, bodyText: 'A=1' },
    '/trace': { status: 302, headers: { location: 'http://10.0.0.5:5000/index.html' } },
    follow: { status: 200, headers: { 'content-type': 'text/html' }, bodyText: '<html>入口</html>' },
  })
  const result = await executeBaseline(plan, { send, scope: scopeOf({ target: { url: 'http://10.0.0.5:5000', tier: 'local', frontend: true, environment: 'Development' } }), environment: 'Development' })
  assert.equal(result.findings.length, 1, '多个路径命中并成一条发现')
  const f = result.findings[0]
  assert.equal(f.type, 'exposure'); assert.equal(f.proposedSeverity, 'Minor')
  assert.equal(f.needsDeployRecheck, true); assert.equal(f.environmentNote, '生产须关闭，核对配置')
  assert.match(f.evidence.response, /\/help\/index\.html/)
  assert.match(f.evidence.response, /\/openapi/)
  assert.match(f.evidence.response, /\/metrics/)
  assert.match(f.evidence.response, /\/\.env/)
  assert.doesNotMatch(f.evidence.response, /\/trace/, '落到 SPA 入口的 text/html 不算可达')
  assert.doesNotMatch(f.evidence.response, /\/debug/, '401 不算公开可达')
  assert.doesNotMatch(f.evidence.response, /\/health/, '存活探针无细节不算')
  assert.equal(send.calls.some(c => c.label === 'follow'), true, '同源 3xx 跟随了一次')
  assert.equal(result.notes.some(n => /需认证/.test(n.note)), true, '401 的「需认证」攻击面信息进 notes')
  assert.equal(result.notes.some(n => /SPA 回退/.test(n.note)), true, '落到入口页的路径进 notes')
  assert.equal(result.notes.some(n => /存活探针/.test(n.note)), true)
})

test('executeBaseline B04：后端目标不启用 SPA 回退抑制——/debug 的 text/html 页面命中', async () => {
  const plan = planBaselineProbes({ scope: { target: { tier: 'local', frontend: false }, mode: 'write' }, random: seededRandom }).filter(p => p.id === 'B04')
  const send = stubSend({ '*': { status: 404 }, '/debug': { status: 200, headers: { 'content-type': 'text/html' }, bodyText: '<html>调试面板</html>' } })
  const result = await executeBaseline(plan, { send, scope: scopeOf(), environment: 'Development' })
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0].evidence.response, /\/debug/)
  assert.equal(result.findings[0].environmentNote, '生产须关闭，核对配置')
})

test('executeBaseline B04：3xx 跳到别的域不跟随，记一句建议、不算可达', async () => {
  const plan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, random: seededRandom }).filter(p => p.id === 'B04')
  const send = stubSend({
    '*': { status: 404 },
    '/metrics': { status: 301, headers: { location: 'https://ops.example/metrics' } },
  })
  const result = await executeBaseline(plan, { send, scope: scopeOf(), environment: 'Development' })
  assert.equal(result.findings.length, 0)
  assert.equal(result.notes.length, 1)
  assert.match(result.notes[0].note, /别的域/)
  assert.match(result.notes[0].note, /未跟随（不在本轮授权范围）/)
  assert.equal(result.advice.length, 0, '备注走 notes，advice 只放加固建议')
})

test('executeBaseline B05：5xx 带技术细节成发现并带「生产须关闭」标注；4xx 校验提示不算', async () => {
  const plan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'readonly' }, endpoints: [{ method: 'POST', path: '/api/manager/order/list', kind: 'permission', anonymous: false }], random: seededRandom }).filter(p => p.id === 'B05')
  const send = stubSend({
    'bad-json': { status: 500, headers: { 'content-type': 'application/json' }, bodyText: 'Npgsql.NpgsqlException: x at Repo.All():line 88' },
    'long-string': { status: 400, headers: {}, bodyText: '{"errors":[{"field":"a","message":"过长"}]}' },
    'wrong-type': { status: 400, headers: {}, bodyText: '{"code":"VALIDATION"}' },
  })
  const result = await executeBaseline(plan, { send, scope: scopeOf(), environment: 'Development' })
  assert.equal(result.findings.length, 1)
  assert.equal(result.findings[0].type, 'info-leak')
  assert.equal(result.findings[0].environmentNote, '生产须关闭，核对配置')
  assert.equal(result.findings[0].needsDeployRecheck, true)
})

test('executeBaseline B06：全 401 无发现；非 401 拒绝进未确认线索；SEC_NO_TOKEN 只记那个子项、其余变体照判', async () => {
  const endpoints = [{ method: 'GET', path: '/api/manager/order/list', kind: 'permission', anonymous: false }]
  const plan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints, random: seededRandom }).filter(p => p.id === 'B06')
  assert.equal(plan[0].requests.length, 7)
  const allDenied = stubSend(Object.fromEntries(plan[0].requests.map(r => [r.label, { status: 401 }])))
  const a = await executeBaseline(plan, { send: allDenied, scope: scopeOf(), environment: 'Development' })
  assert.equal(a.findings.length, 0); assert.equal(a.notDone.length, 0)

  const routes = Object.fromEntries(plan[0].requests.map(r => [r.label, { status: 401 }]))
  routes['garbage-random'] = { status: 403 }
  const b = await executeBaseline(plan, { send: stubSend(routes), scope: scopeOf(), environment: 'Development' })
  assert.equal(b.findings.length, 1)
  assert.equal(b.findings[0].status, 'unconfirmed'); assert.equal(b.findings[0].verified, false)
  assert.equal(b.findings[0].type, 'auth-bypass'); assert.equal(b.findings[0].category, 'A01')
  assert.equal(b.findings[0].proposedSeverity, 'Critical')
  assert.match(b.findings[0].evidence.response, /403/)
  assert.match(b.findings[0].note, /复现时定性/, 'unconfirmed 的定性指引落在发现上')
  assert.equal(b.notes.some(n => /复现时定性/.test(n.note)), true, '定性指引同时进 notes 观察通道')

  const routesC = Object.fromEntries(plan[0].requests.map(r => [r.label, { status: 401 }]))
  routesC['tampered'] = { error: err('SEC_NO_TOKEN', '没有可用账号') }
  routesC['alg-none'] = { status: 200, headers: {}, bodyText: '{"items":[]}' }
  const c = await executeBaseline(plan, { send: stubSend(routesC), scope: scopeOf(), environment: 'Development' })
  assert.equal(c.findings.length, 1, '其余变体照判——alg-none 拿到 2xx 是确认的绕过')
  assert.equal(c.findings[0].status, 'finding'); assert.equal(c.findings[0].verified, true)
  assert.equal(c.notDone.length, 1)
  assert.equal(c.notDone[0].id, 'B06')
  assert.match(c.notDone[0].reason, /篡改载荷/); assert.match(c.notDone[0].reason, /没有账号/)
})

test('executeBaseline B06：notDone 按 id + reason 去重——多端点的「没有账号」子项只记一条', async () => {
  const endpoints = [
    { method: 'GET', path: '/api/manager/order/list', kind: 'permission', anonymous: false },
    { method: 'GET', path: '/api/b/thing/list', kind: 'permission', anonymous: false },
  ]
  const plan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints, random: seededRandom }).filter(p => p.id === 'B06')
  const routes = Object.fromEntries(plan[0].requests.map(r => [r.label, { status: 401 }]))
  routes['tampered'] = { error: err('SEC_NO_TOKEN', '没有可用账号') }
  const result = await executeBaseline(plan, { send: stubSend(routes), scope: scopeOf(), environment: 'Development' })
  const noToken = result.notDone.filter(n => n.id === 'B06' && /没有账号/.test(n.reason))
  assert.equal(noToken.length, 1, '两个端点的篡改载荷子项同因，只记一条')
  assert.equal(result.findings.length, 0, '其余变体照判、全是 401')
})

test('executeBaseline B07：登录白名单放行、列表里的口令哈希是真发现且证据只有键路径；没有账号记「未执行」子项', async () => {
  const endpoints = [{ method: 'GET', path: '/api/manager/order/list', kind: 'permission', anonymous: false }]
  const plan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints, random: seededRandom }).filter(p => p.id === 'B07')
  const send = stubSend({
    login: { status: 200, headers: {}, bodyText: '{"access_token":"tok","refresh_token":"ref","must_change_password":false}' },
    current: { error: err('SEC_NO_TOKEN', '没有账号') },
    list: { status: 200, headers: {}, bodyText: '{"items":[{"id":1,"password_hash":"$2a$10$abcdefghijklmnop"}]}' },
  })
  const result = await executeBaseline(plan, { send, scope: scopeOf(), environment: 'Development' })
  assert.equal(result.findings.length, 1)
  const f = result.findings[0]
  assert.equal(f.type, 'secret-field'); assert.equal(f.proposedSeverity, 'Critical'); assert.equal(f.category, 'A02')
  assert.equal(f.endpoint, 'GET /api/manager/order/list')
  assert.match(f.evidence.response, /password_hash/)
  assert.doesNotMatch(f.evidence.response, /\$2a\$10/)
  const text = JSON.stringify(result)
  assert.equal(text.includes('$2a$10$abcdefghijklmnop'), false)
  assert.equal(result.notDone.length, 1)
  assert.match(result.notDone[0].reason, /当前用户信息/)
  assert.match(result.notDone[0].reason, /没有账号/)
})

test('executeBaseline B07：列表 / 详情不是 JSON（导出文件）→ notes 记「未查」，不进 notDone、不算未执行', async () => {
  const plan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints: [{ method: 'GET', path: '/api/manager/order/export', kind: 'permission', anonymous: false }], random: seededRandom }).filter(p => p.id === 'B07')
  const send = stubSend({
    login: { status: 200, headers: {}, bodyText: '{"access_token":"tok"}' },
    current: { status: 200, headers: {}, bodyText: '{"user":{}}' },
    list: { status: 200, headers: { 'content-type': 'text/csv' }, bodyText: 'id,name\n1,x' },
  })
  const result = await executeBaseline(plan, { send, scope: scopeOf(), environment: 'Development' })
  assert.equal(result.findings.length, 0)
  assert.equal(result.notDone.length, 0, '非 JSON 不是未执行——参考文件把导出文件的敏感列交给 AI 清单探测')
  assert.equal(result.notes.length, 1)
  assert.match(result.notes[0].note, /列表响应不是 JSON（导出文件），未查/)
  assert.match(result.notes[0].note, /AI 清单探测/)
  assert.equal(result.notes[0].id, 'B07')
})

test('executeBaseline B08：连接被拒不适用；200 命中；同主机 https 跳转不命中；跨域 https 记「落地协议未确认」；跳到别的 http 命中', async () => {
  const scope = { runId: 'r1', mode: 'readonly', target: { url: 'https://sec.example:8443', tier: 'remote', frontend: false, environment: 'unknown' } }
  const plan = planBaselineProbes({ scope, endpoints: [], random: seededRandom }).filter(p => p.id === 'B08')
  const refused = stubSend({ http: { error: err('ECONNREFUSED', '连接被拒') } })
  const a = await executeBaseline(plan, { send: refused, scope, environment: 'unknown' })
  assert.deepEqual(a.notApplicable, [{ id: 'B08', reason: '没有明文入口（HTTP 端口未监听，连接被拒）' }])
  assert.equal(a.findings.length, 0)

  const open = stubSend({ http: { status: 200, headers: {}, bodyText: 'ok' } })
  const b = await executeBaseline(plan, { send: open, scope, environment: 'unknown' })
  assert.equal(b.findings.length, 1); assert.equal(b.findings[0].type, 'https-redirect'); assert.equal(b.findings[0].category, 'A02')
  assert.equal(b.findings[0].endpoint, 'GET http://sec.example:8443/', '发现里带真实入口，不只记 GET /')

  const httpsRedirect = stubSend({ http: { status: 301, headers: { location: 'https://sec.example:8443/' } } })
  const c = await executeBaseline(plan, { send: httpsRedirect, scope, environment: 'unknown' })
  assert.equal(c.findings.length, 0); assert.equal(c.advice.length, 0); assert.equal(c.notes.length, 0)

  const crossDomain = stubSend({ http: { status: 302, headers: { location: 'https://sso.example/login' } } })
  const d = await executeBaseline(plan, { send: crossDomain, scope, environment: 'unknown' })
  assert.equal(d.findings.length, 0)
  assert.equal(d.notes.length, 1)
  assert.match(d.notes[0].note, /落地在别的域/)
  assert.match(d.notes[0].note, /未跟随（不在本轮授权范围）/)
  assert.match(d.notes[0].note, /按 Location 的协议判/)
  assert.equal(d.advice.length, 0)

  const httpRedirect = stubSend({ http: { status: 302, headers: { location: 'http://sec.example:8443/home' } } })
  const e = await executeBaseline(plan, { send: httpRedirect, scope, environment: 'unknown' })
  assert.equal(e.findings.length, 1, '跳到别的 http 地址也是没强制 HTTPS')

  const noLocation = stubSend({ http: { status: 302, headers: {} } })
  const f = await executeBaseline(plan, { send: noLocation, scope, environment: 'unknown' })
  assert.equal(f.findings.length, 0, '3xx 无 Location 落地协议未证明，不命中')
  assert.equal(f.notes.length, 1)
  assert.match(f.notes[0].note, /落地协议未证明/)
})

test('executeBaseline 错误分类：ECONNREFUSED 只对 B08 记不适用、别的探针记未执行；其它错误整条探针未执行；requests 为空取 note', async () => {
  const plan = planBaselineProbes({ scope: { target: { tier: 'local', frontend: false }, mode: 'write' }, endpoints: [], random: seededRandom })
  const refused = stubSend({ '*': { error: err('ECONNREFUSED', 'refused') } })
  const a = await executeBaseline(plan, { send: refused, scope: scopeOf(), environment: 'Development' })
  assert.equal(a.notApplicable.length, 0, '本地目标没有 B08')
  assert.equal(a.notDone.length, plan.length)
  assert.match(a.notDone[0].reason, /连接被拒|ECONNREFUSED/)

  const remoteScope = { runId: 'r1', mode: 'readonly', target: { url: 'https://sec.example', tier: 'remote', frontend: false, environment: 'unknown' } }
  const remote = planBaselineProbes({ scope: remoteScope, endpoints: [], random: seededRandom })
  const b = await executeBaseline(remote, { send: stubSend({ '*': { error: err('ECONNREFUSED', 'refused') } }), scope: remoteScope, environment: 'unknown' })
  assert.equal(b.notApplicable.length, 1); assert.equal(b.notApplicable[0].id, 'B08')
  assert.equal(b.notDone.length, remote.length - 1, 'B08 记不适用、其余各记一条未执行')

  const c = await executeBaseline(plan.filter(p => p.id === 'B02'), { send: stubSend({ '*': { error: new Error('socket hung up') } }), scope: scopeOf(), environment: 'Development' })
  assert.equal(c.notDone.length, 1); assert.match(c.notDone[0].reason, /socket hung up/)

  const emptyPlan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'readonly' }, endpoints: [{ method: 'POST', path: '/api/manager/order/create', kind: 'permission', anonymous: false }], random: seededRandom })
  const d = await executeBaseline(emptyPlan, { send: stubSend({ '*': { status: 404 } }), scope: scopeOf({ mode: 'readonly' }), environment: 'Development' })
  assert.match(d.notDone.find(n => n.id === 'B05').reason, /只读语义/)
  assert.match(d.notDone.find(n => n.id === 'B06').reason, /只读语义/)
})

// ---- 端点表与渲染（Task 9）：parsePermissionRows / loadEndpointRows / destructive 过滤 / renderBaselineMarkdown ----
// 简报用例逐字保留

test('parsePermissionRows：取 method / path / kind / destructive / probe.expect，anonymous 与 readOnly 标出来', () => {
  const rows = parsePermissionRows("export const PROJECT_MATRIX_ROWS = [\n  { domain: 'api', method: 'POST', path: '/api/manager/order/create', kind: 'permission', codes: ['order:add'], probe: { expect: 400, body: {} } },\n  { domain: 'api', method: 'GET', path: '/api/manager/order/public', kind: 'anonymous', probe: { expect: 200 } },\n  { domain: 'sys', method: 'POST', path: '/api/manager/cache/refresh-all', kind: 'permission', probe: { expect: 200 }, destructive: true },\n]")
  assert.deepEqual(rows, [
    { domain: 'api', method: 'POST', path: '/api/manager/order/create', kind: 'permission', anonymous: false, readOnly: false, destructive: false, expect: 400 },
    { domain: 'api', method: 'GET', path: '/api/manager/order/public', kind: 'anonymous', anonymous: true, readOnly: true, destructive: false, expect: 200 },
    { domain: 'sys', method: 'POST', path: '/api/manager/cache/refresh-all', kind: 'permission', anonymous: false, readOnly: false, destructive: true, expect: 200 },
  ])
})

test('loadEndpointRows：两份矩阵都读、项目行按「方法 + 路径」覆盖框架行、缺哪个跳哪个、根为 null 给空表', () => {
  const framework = "export const ENDPOINT_MATRIX = [\n  { domain: 'sys', method: 'POST', path: '/api/manager/cache/refresh-all', kind: 'permission', probe: { expect: 200 }, destructive: true },\n  { domain: 'api', method: 'GET', path: '/api/manager/auth/info', kind: 'login', probe: { expect: 200 } },\n]"
  const business = "export const PROJECT_MATRIX_ROWS = [\n  { domain: 'api', method: 'GET', path: '/api/manager/order/list', kind: 'permission', probe: { expect: 200 } },\n  { domain: 'api', method: 'GET', path: '/api/manager/auth/info', kind: 'permission', probe: { expect: 200 } },\n]"
  const helpersFile = path.join('/sol', 'e2e', 'helpers', 'perm-matrix.mjs')
  const texts = { [helpersFile]: framework, [path.join('/sol', 'e2e', 'business', 'permission-matrix.mjs')]: business }
  const rows = loadEndpointRows({ adminSolutionRoot: '/sol', existsSync: file => file in texts, readFileSync: file => texts[file] })
  assert.deepEqual(rows.map(row => `${row.method} ${row.path}`), ['POST /api/manager/cache/refresh-all', 'GET /api/manager/auth/info', 'GET /api/manager/order/list'], '项目行追加在后、同「方法 + 路径」的覆盖框架行')
  assert.equal(rows[1].kind, 'permission', 'auth/info 被项目行覆盖成 permission')
  assert.equal(rows[0].destructive, true, 'destructive 原样保留——过滤是规划器的职责')
  const onlyFramework = loadEndpointRows({ adminSolutionRoot: '/sol', existsSync: file => file === helpersFile, readFileSync: file => texts[file] })
  assert.equal(onlyFramework.length, 2, '项目表不在就只读框架表')
  assert.deepEqual(loadEndpointRows({ adminSolutionRoot: null }), [], '没有 Admin 解决方案根给空表')
  assert.deepEqual(loadEndpointRows({ adminSolutionRoot: '/sol', existsSync: () => false, readFileSync: () => { throw new Error('不该读') } }), [], '两个文件都不在给空表')
})

test('planBaselineProbes：跳过 destructive 的端点', () => {
  const plan = planBaselineProbes({ scope: { target: { tier: 'local' }, mode: 'write' }, endpoints: [{ method: 'POST', path: '/api/manager/cache/refresh-all', kind: 'permission', destructive: true }, { method: 'GET', path: '/api/manager/order/list', kind: 'permission' }] })
  assert.equal(plan.find(p => p.id === 'B06').requests.some(r => r.path.includes('refresh-all')), false)
  assert.equal(plan.find(p => p.id === 'B01').requests.find(r => r.label === 'json').path, '/api/manager/order/list', 'B01 的 JSON 响应也不挑 destructive 端点')
})

test('renderBaselineMarkdown：发现 / 未执行 / 不适用 / 建议栏 / 备注五段，数量与原因照实', () => {
  const md = renderBaselineMarkdown({
    findings: [{ id: 'SEC-r1-B01', source: 'baseline', type: 'missing-header', category: 'A05', title: '缺少安全响应头', endpoint: 'GET /help/index.html', evidence: { request: 'GET /help/index.html', response: '缺少：X-Content-Type-Options' }, proposedSeverity: 'Minor', verified: true, status: 'finding', needsDeployRecheck: true }],
    notDone: [{ id: 'B05', reason: '没有只读语义的端点可选（B05 未执行）' }],
    notApplicable: [{ id: 'B08', reason: '没有明文入口（HTTP 端口未监听，连接被拒）' }],
    advice: [{ id: 'B03', advice: 'Access-Control-Allow-Origin: *——建议收紧为白名单' }],
    notes: [{ id: 'B04', note: '[/.env] 需认证（401/403），记攻击面清单「需认证」' }],
    scope: scopeOf(),
  })
  assert.match(md, /# 基线探针报告（r1）/)
  assert.match(md, /## 发现（1 条）/)
  assert.match(md, /SEC-r1-B01 缺少安全响应头/)
  assert.match(md, /GET \/help\/index\.html/)
  assert.match(md, /需部署后复核|needsDeployRecheck/)
  assert.match(md, /## 未执行（1 条）/)
  assert.match(md, /B05.*没有只读语义的端点可选/)
  assert.match(md, /## 不适用（1 条）/)
  assert.match(md, /B08.*没有明文入口/)
  assert.match(md, /## 加固建议（1 条）/)
  assert.match(md, /收紧为白名单/)
  assert.match(md, /## 备注（1 条）/)
  assert.match(md, /需认证/)
  const empty = renderBaselineMarkdown({ findings: [], notDone: [], notApplicable: [], advice: [], notes: [], scope: scopeOf() })
  assert.match(empty, /## 发现（0 条）/)
  assert.match(empty, /## 未执行（0 条）/)
})
