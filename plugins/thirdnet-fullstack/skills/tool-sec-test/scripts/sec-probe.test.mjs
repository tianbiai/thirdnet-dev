// sec-probe.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-probe.test.mjs
// 全部外发请求都走注入的 fetchImpl，不发真实网络请求；需要落盘的用例（loadCredentials）用临时目录，finally 里删掉。
// 出错的四种方式各有专项用例钉住：令牌 / 口令进输出或审计、写闸被绕、登录被反复尝试、凭据文件报错回显文件内容。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { SecError } from './sec-scope.mjs'
import {
  DEFAULT_LOGIN_PATH,
  RateLimiter,
  Session,
  assertTargetAllowed,
  guardWrite,
  isLoginPath,
  loadCredentials,
  parseLoginResponse,
  sanitizeEntry,
} from './sec-probe.mjs'

// ---- 简报用例 ----

test('sanitizeEntry：去凭据头、掩码密码与令牌', () => {
  const e = sanitizeEntry({ method: 'POST', path: '/api/manager/auth/public-login', headers: { authorization: 'Bearer abc.def', cookie: 'x=1' }, body: '{"user_name":"a","password":"p@ss"}' })
  assert.equal(e.headers.authorization, undefined); assert.equal(e.headers.cookie, undefined); assert.match(e.body, /"password":"\*\*\*"/)
})

test('assertTargetAllowed / guardWrite：白名单与只读模式', () => {
  const scope = { target: { url: 'http://127.0.0.1:5000' }, mode: 'readonly' }
  assert.throws(() => assertTargetAllowed('http://127.0.0.1:5001/x', scope), /TARGET_NOT_ALLOWED/)
  assert.throws(() => guardWrite(scope, 'POST', '/api/manager/order/create'), /MODE_INSUFFICIENT/)
  assert.doesNotThrow(() => guardWrite(scope, 'POST', '/api/manager/order/list', { readOnly: true }), '只读语义的 POST 声明后放行')
  assert.throws(() => guardWrite({ target: { url: 'http://127.0.0.1:5000' }, mode: 'production-readonly' }, 'POST', '/api/manager/order/list', { readOnly: true }), /MODE_INSUFFICIENT/, '生产只读下 --read-only 不生效')
  assert.doesNotThrow(() => guardWrite(scope, 'POST', '/api/manager/auth/public-login', { isLogin: true }))
})

test('Session：带令牌、截断、审计已脱敏', async () => {
  const calls = []; const audit = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    if (String(url).endsWith('/public-login')) return new Response(JSON.stringify({ access_token: 't0k', refresh_token: 'r', must_change_password: false }), { status: 200 })
    return new Response('x'.repeat(100), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const s = new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'readonly' }, fetchImpl, perSecond: 1000, audit })
  await s.login('A', { userName: 'a', password: 'p' })
  const r = await s.request({ method: 'GET', path: '/api/manager/order/list', as: 'A', maxBodyChars: 10 })
  assert.equal(r.truncated, true); assert.equal(r.body.length, 10)
  assert.equal(calls[1].init.headers.authorization, 'Bearer t0k')
  assert.equal(JSON.stringify(audit).includes('t0k'), false)
})

// ---- sanitizeEntry：令牌形态的串（专项）----

test('sanitizeEntry：Bearer 串、三段式 JWT、access_token / refresh_token / 裸 token 的值都替换为 ***', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXNpZ25hdHVyZQ'
  const e = sanitizeEntry({
    method: 'GET',
    path: '/api/manager/file/download?access_token=t0k3n&x=1',
    headers: { 'content-type': 'application/json', 'x-echo': `Bearer ${jwt}` },
    body: `{"access_token":"${jwt}","refresh_token":"r3fr3sh","token":"pl4in-t0k","note":"Bearer ${jwt}","raw":"${jwt}"}`,
  })
  assert.match(e.body, /"access_token":"\*\*\*"/)
  assert.match(e.body, /"refresh_token":"\*\*\*"/)
  assert.match(e.body, /"token":"\*\*\*"/, '裸 token 键的值也掩码')
  assert.match(e.body, /"note":"\*\*\*"/, 'Bearer 串整体替换为 ***')
  assert.match(e.body, /"raw":"\*\*\*"/, '三段式 JWT 形态的串替换为 ***')
  assert.match(e.path, /access_token=\*\*\*/)
  assert.equal(e.headers['x-echo'], '***')
  const text = JSON.stringify(e)
  assert.ok(!text.includes('t0k3n') && !text.includes('r3fr3sh') && !text.includes('pl4in-t0k') && !text.includes(jwt), '任何令牌形态的串都不留在审计条目里')
})

test('sanitizeEntry：不改输入对象，非字符串的 body 先序列化再掩码', () => {
  const input = { method: 'POST', path: '/x', headers: { authorization: 'Bearer t' }, body: { password: 'pw-in-object' } }
  const e = sanitizeEntry(input)
  assert.equal(input.body.password, 'pw-in-object', '入参原样')
  assert.match(e.body, /"password":"\*\*\*"/)
})

// ---- 白名单与写闸（专项）----

test('assertTargetAllowed：同 origin 放行；不同 origin、协议不同、解析不了、不透明 origin 一律拒', () => {
  const scope = { target: { url: 'http://127.0.0.1:5000' }, mode: 'readonly' }
  assert.doesNotThrow(() => assertTargetAllowed('http://127.0.0.1:5000/api/x', scope))
  assert.doesNotThrow(() => assertTargetAllowed('http://127.0.0.1:5000', scope))
  assert.throws(() => assertTargetAllowed('https://127.0.0.1:5000/api/x', scope), /TARGET_NOT_ALLOWED/, '协议不同 origin 也不同')
  assert.throws(() => assertTargetAllowed('not a url', scope), /TARGET_NOT_ALLOWED/)
  assert.throws(() => assertTargetAllowed('http://127.0.0.1:5000http://evil.example', scope), /TARGET_NOT_ALLOWED/, '拼出来的非法 URL 一律拒（fail closed）')
  assert.throws(() => assertTargetAllowed('data:text/plain,x', scope), /TARGET_NOT_ALLOWED/, '不透明 origin 不是本轮目标')
  assert.throws(() => assertTargetAllowed('http://127.0.0.1:5000/x', null), /TARGET_NOT_ALLOWED/, '没有 scope 也拒')
})

test('guardWrite：write 模式放行一切；默认登录路径不用声明也按 isLogin；方法不分大小写', () => {
  const write = { target: { url: 'http://127.0.0.1:5000' }, mode: 'write' }
  assert.doesNotThrow(() => guardWrite(write, 'DELETE', '/api/manager/order/delete'))
  assert.doesNotThrow(() => guardWrite(write, 'get', '/x'))
  const ro = { target: { url: 'http://127.0.0.1:5000' }, mode: 'readonly' }
  assert.doesNotThrow(() => guardWrite(ro, 'POST', DEFAULT_LOGIN_PATH), '登录路径自动识别（调用方不声明也放行）')
  assert.throws(() => guardWrite(ro, 'post', '/api/manager/order/create'), /MODE_INSUFFICIENT/)
})

test('guardWrite：production-readonly 下登录 POST 也拦（锁号风险，非 GET 一律拦）', () => {
  const prod = { target: { url: 'http://127.0.0.1:5000' }, mode: 'production-readonly' }
  assert.doesNotThrow(() => guardWrite(prod, 'GET', '/api/manager/order/list'))
  assert.throws(() => guardWrite(prod, 'POST', DEFAULT_LOGIN_PATH, { isLogin: true }), /MODE_INSUFFICIENT/)
})

// ---- isLoginPath / parseLoginResponse ----

test('isLoginPath：默认路径、尾斜杠与查询串不影响，别的路径与自定义登录路径各归各', () => {
  assert.equal(isLoginPath('/api/manager/auth/public-login'), true)
  assert.equal(isLoginPath('/api/manager/auth/public-login/'), true)
  assert.equal(isLoginPath('/api/manager/auth/public-login?code=1'), true)
  assert.equal(isLoginPath('/api/manager/auth/public-loginx'), false)
  assert.equal(isLoginPath('/api/manager/order/list'), false)
  assert.equal(isLoginPath('/api/auth/login', '/api/auth/login'), true, '自定义登录路径')
  assert.equal(isLoginPath('/api/manager/auth/public-login', '/api/auth/login'), false)
})

test('parseLoginResponse：取 access_token 与 must_change_password；缺字段、非 JSON、空串都是 null', () => {
  assert.deepEqual(parseLoginResponse('{"access_token":"t","must_change_password":true}'), { accessToken: 't', mustChangePassword: true })
  assert.deepEqual(parseLoginResponse('{"access_token":"t"}'), { accessToken: 't', mustChangePassword: null })
  assert.deepEqual(parseLoginResponse('{"must_change_password":false}'), { accessToken: null, mustChangePassword: false })
  assert.deepEqual(parseLoginResponse('{"access_token":""}'), { accessToken: null, mustChangePassword: null }, '空串不算令牌')
  assert.deepEqual(parseLoginResponse('不是 JSON'), { accessToken: null, mustChangePassword: null })
  assert.deepEqual(parseLoginResponse(''), { accessToken: null, mustChangePassword: null })
})

// ---- loadCredentials ----

test('loadCredentials：合法文件给出账号与 loginPath；名单外别名忽略；loginPath 缺省用默认', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-probe-creds-'))
  try {
    const file = path.join(dir, 'creds.json')
    fs.writeFileSync(file, JSON.stringify({
      loginPath: '/api/auth/login',
      accounts: {
        A: { userName: 'ua', password: 'pa' },
        B: { userName: 'ub', password: 'pb' },
        low: { userName: 'ul', password: 'pl' },
        C: { userName: 'uc', password: 'pc' },
      },
    }))
    const loaded = loadCredentials(file)
    assert.deepEqual(Object.keys(loaded.accounts).sort(), ['A', 'B', 'low'])
    assert.deepEqual(loaded.accounts.A, { userName: 'ua', password: 'pa' })
    assert.equal(loaded.loginPath, '/api/auth/login')
    const file2 = path.join(dir, 'creds2.json')
    fs.writeFileSync(file2, JSON.stringify({ accounts: { A: { userName: 'ua', password: 'pa' } } }))
    const loaded2 = loadCredentials(file2)
    assert.equal(loaded2.loginPath, DEFAULT_LOGIN_PATH)
    assert.deepEqual(Object.keys(loaded2.accounts), ['A'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('loadCredentials：读不了 / 不是 JSON / 不是对象 / 缺 accounts / 账号字段缺——USAGE 只点名文件与原因类别', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-probe-creds-bad-'))
  try {
    const file = path.join(dir, 'creds.json')
    assert.throws(() => loadCredentials(path.join(dir, 'nope.json')), error => {
      assert.ok(error instanceof SecError); assert.equal(error.code, 'USAGE'); assert.match(error.message, /nope\.json/)
      return true
    }, '读不了')
    const canary = '口令在文件开头 pw-leak-canary-2'
    fs.writeFileSync(file, `${canary} 这不是 JSON`)
    assert.throws(() => loadCredentials(file), error => {
      assert.equal(error.code, 'USAGE'); assert.match(error.message, /creds\.json/)
      assert.ok(!error.message.includes('pw-leak-canary-2') && !error.message.includes('口令在文件开头'), '解析器的报错会回显文件开头——message 不得带文件内容')
      return true
    }, '不是合法 JSON')
    fs.writeFileSync(file, '[]')
    assert.throws(() => loadCredentials(file), /USAGE/, '不是 JSON 对象')
    fs.writeFileSync(file, '{"loginPath": "/api/x"}')
    assert.throws(() => loadCredentials(file), /USAGE/, '缺 accounts')
    fs.writeFileSync(file, '{"accounts": {"A": {"userName": "ua"}}}')
    assert.throws(() => loadCredentials(file), error => {
      assert.equal(error.code, 'USAGE'); assert.match(error.message, /A/); assert.match(error.message, /creds\.json/)
      return true
    }, '账号缺 password')
    fs.writeFileSync(file, '{"accounts": {"A": {"userName": "ua", "password": ""}}}')
    assert.throws(() => loadCredentials(file), /USAGE/, 'password 空串')
    fs.writeFileSync(file, '{"accounts": {"A": {"userName": "ua", "password": 123}}}')
    assert.throws(() => loadCredentials(file), /USAGE/, 'password 非字符串')
    fs.writeFileSync(file, '{"loginPath": 5, "accounts": {"A": {"userName": "ua", "password": "pa"}}}')
    assert.throws(() => loadCredentials(file), /USAGE/, 'loginPath 不合法')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// ---- Session：白名单与写闸先于一切外发 ----

/** 全部用例共用的假 fetch：记录调用、回 200 空正文 */
const recordingFetch = calls => async (url, init) => { calls.push({ url: String(url), init }); return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }) }

test('Session：baseUrl 与 scope.target.url 不同 origin → TARGET_NOT_ALLOWED，fetch 未被调', async () => {
  const calls = []
  const s = new Session({ baseUrl: 'http://127.0.0.1:5001', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'write' }, fetchImpl: recordingFetch(calls), perSecond: 1000 })
  await assert.rejects(() => s.request({ method: 'GET', path: '/x' }), /TARGET_NOT_ALLOWED/)
  assert.equal(calls.length, 0, '白名单先于一切外发请求')
})

test('Session：只读模式未声明只读语义的非 GET → MODE_INSUFFICIENT，fetch 未被调；声明后放行且默认 manual', async () => {
  const calls = []
  const mk = () => new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'readonly' }, fetchImpl: recordingFetch(calls), perSecond: 1000 })
  await assert.rejects(() => mk().request({ method: 'POST', path: '/api/manager/order/create' }), /MODE_INSUFFICIENT/)
  assert.equal(calls.length, 0, '写闸先于一切外发请求')
  const r = await mk().request({ method: 'POST', path: '/api/manager/order/list', readOnly: true })
  assert.equal(r.status, 200)
  assert.equal(calls[0].init.redirect, 'manual', '默认不跟随重定向')
})

test('Session：未登录的 as → USAGE', async () => {
  const s = new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'write' }, fetchImpl: async () => new Response('{}'), perSecond: 1000 })
  await assert.rejects(() => s.request({ method: 'GET', path: '/x', as: 'A' }), /USAGE/)
})

test('Session.request：maxBodyChars 必须是非负整数', async () => {
  const s = new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'write' }, fetchImpl: async () => new Response('{}'), perSecond: 1000 })
  await assert.rejects(() => s.request({ method: 'GET', path: '/x', maxBodyChars: -1 }), /USAGE/)
  await assert.rejects(() => s.request({ method: 'GET', path: '/x', maxBodyChars: 1.5 }), /USAGE/)
  await assert.rejects(() => s.request({ method: 'GET', path: '/x', maxBodyChars: 'abc' }), /USAGE/)
})

// ---- Session：登录只试一次 ----

test('Session.login：失败只试一次，报错只有状态码、不带响应正文；has 仍为 false', async () => {
  let count = 0
  const fetchImpl = async () => { count++; return new Response('账号或口令不对的具体正文-leak-marker', { status: 401 }) }
  const s = new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'write' }, fetchImpl, perSecond: 1000 })
  await assert.rejects(() => s.login('A', { userName: 'a', password: 'p' }), error => {
    assert.ok(error instanceof SecError); assert.equal(error.code, 'USAGE')
    assert.match(error.message, /HTTP 401/); assert.match(error.message, /不重试/)
    assert.ok(!error.message.includes('leak-marker'), '登录失败的信息不带响应正文')
    return true
  })
  assert.equal(count, 1, '登录只发一次（连续失败会锁号）')
  assert.equal(s.has('A'), false)
})

test('Session.login：200 但缺 access_token 也算失败，一次即止', async () => {
  let count = 0
  const fetchImpl = async () => { count++; return new Response('{"error":"no-token"}', { status: 200 }) }
  const s = new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'write' }, fetchImpl, perSecond: 1000 })
  await assert.rejects(() => s.login('A', { userName: 'a', password: 'p' }), error => {
    assert.equal(error.code, 'USAGE'); assert.match(error.message, /HTTP 200/)
    assert.ok(!error.message.includes('no-token'), '不带响应正文')
    return true
  })
  assert.equal(count, 1)
})

// ---- Session：3xx 与审计 ----

test('Session.request：3xx 原样返回状态与 location（manual 不跟随）', async () => {
  const calls = []
  const fetchImpl = async (url, init) => { calls.push({ url: String(url), init }); return new Response('', { status: 302, headers: { location: 'http://127.0.0.1:5000/login', 'content-type': 'text/plain' } }) }
  const s = new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'write' }, fetchImpl, perSecond: 1000 })
  const r = await s.request({ method: 'GET', path: '/old' })
  assert.equal(r.status, 302)
  assert.equal(r.headers.location, 'http://127.0.0.1:5000/login')
  assert.equal(r.truncated, false)
  assert.equal(calls[0].init.redirect, 'manual')
})

test('Session：审计逐条含 at / method / path / as / readOnly / status / durationMs 与脱敏后的请求头、请求体；响应体不进审计', async () => {
  const audit = []
  const fetchImpl = async (url) => String(url).includes('/public-login')
    ? new Response(JSON.stringify({ access_token: 'tok-x', must_change_password: true }), { status: 200 })
    : new Response('resp-body-not-for-audit', { status: 200, headers: { 'content-type': 'application/json' } })
  const s = new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'write' }, fetchImpl, perSecond: 1000, audit })
  await s.login('A', { userName: 'ua', password: 'pw-x' })
  await s.request({ method: 'GET', path: '/api/x', as: 'A' })
  assert.equal(audit.length, 2, '登录与请求各一条')
  const loginEntry = audit[0]
  assert.equal(loginEntry.method, 'POST'); assert.equal(loginEntry.as, 'A'); assert.equal(loginEntry.readOnly, false)
  assert.equal(loginEntry.status, 200); assert.ok(typeof loginEntry.durationMs === 'number')
  assert.match(String(loginEntry.at), /^20\d{2}-/)
  assert.match(loginEntry.body, /"password":"\*\*\*"/)
  assert.match(loginEntry.body, /"user_name":"ua"/, 'user_name 不是口令，照记')
  assert.equal(loginEntry.headers['content-type'], 'application/json')
  assert.ok(!('authorization' in audit[1].headers), '请求头里的令牌被去掉')
  const text = JSON.stringify(audit)
  assert.ok(!text.includes('tok-x'), '令牌不进审计')
  assert.ok(!text.includes('pw-x'), '口令不进审计')
  assert.ok(!text.includes('resp-body-not-for-audit'), '响应体不进审计')
})

test('Session：外发失败的请求也留审计（status null）', async () => {
  const audit = []
  const fetchImpl = async () => { throw new Error('ECONNREFUSED') }
  const s = new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'write' }, fetchImpl, perSecond: 1000, audit })
  await assert.rejects(() => s.request({ method: 'GET', path: '/x' }))
  assert.equal(audit.length, 1)
  assert.equal(audit[0].status, null)
  assert.equal(audit[0].method, 'GET')
})

// ---- RateLimiter ----

test('RateLimiter：首个放行不等间隔，后续按固定间隔排队；perSecond 非法当场抛', async () => {
  assert.throws(() => new RateLimiter({ perSecond: 0 }), TypeError)
  assert.throws(() => new RateLimiter({ perSecond: -1 }), TypeError)
  const limiter = new RateLimiter({ perSecond: 50 })
  const t0 = Date.now()
  await limiter.wait()
  const first = Date.now() - t0
  await limiter.wait()
  await limiter.wait()
  const total = Date.now() - t0
  assert.ok(first < 30, `首次放行不该等间隔（实际 ${first}ms）`)
  assert.ok(total >= 38, `两次后续放行应各等一个间隔（20ms，实际总 ${total}ms）`)
  assert.ok(total < 2000, '间隔不该放大到秒级')
})

// ---- 修正轮 1：登录路径校验、audit 形状校验、fullBody ----

test('Session：login 的 per-call loginPath 不是本会话的登录路径 → 按普通请求处理（只读拦 MODE_INSUFFICIENT、写模式拦未登录），都不发包', async () => {
  const calls = []
  const readonly = new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'readonly' }, fetchImpl: recordingFetch(calls), perSecond: 1000 })
  await assert.rejects(() => readonly.login('A', { userName: 'a', password: 'p', loginPath: '/api/manager/order/create' }), /MODE_INSUFFICIENT/)
  assert.equal(calls.length, 0, '任意 loginPath 不再是 readonly 下免声明 POST 的口子')
  const callsWrite = []
  const write = new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'write' }, fetchImpl: recordingFetch(callsWrite), perSecond: 1000 })
  await assert.rejects(() => write.login('A', { userName: 'a', password: 'p', loginPath: '/api/manager/order/create' }), /还没有登录/)
  assert.equal(callsWrite.length, 0, '写模式下也按普通请求先过未登录检查')
})

test('Session：audit 传了但没有 push 方法 → 构造期 TypeError（不静默跳过审计）', () => {
  const mk = audit => () => new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'write' }, fetchImpl: async () => new Response('{}'), audit })
  assert.throws(mk({}), TypeError)
  assert.throws(mk('audit'), TypeError)
  assert.throws(mk(123), TypeError)
  assert.doesNotThrow(mk(undefined), '不传 audit 合法')
  assert.doesNotThrow(mk([]), '数组合法')
  assert.doesNotThrow(mk({ push: () => {} }), '带 push 的落盘对象合法')
})

test('Session.request：fullBody 给完整响应体（--created 从中取对象 ID 用；body 仍按 maxBodyChars 截断）', async () => {
  const fetchImpl = async () => new Response('x'.repeat(100), { status: 200, headers: { 'content-type': 'application/json' } })
  const s = new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'write' }, fetchImpl, perSecond: 1000 })
  const r = await s.request({ method: 'GET', path: '/x', maxBodyChars: 10 })
  assert.equal(r.fullBody.length, 100, 'fullBody 是截断前的完整正文')
  assert.equal(r.body.length, 10)
})

// ---- Task 9：Session.tokenOf——基线发送方与计划 03 的头文件写入都在进程内取令牌 ----

test('Session.tokenOf：登录后给令牌、未登录回 null；令牌不进字符串化结果与键清单', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ access_token: 'tok-visibility-9' }), { status: 200 })
  const s = new Session({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' }, mode: 'readonly' }, fetchImpl, perSecond: 1000, audit: [] })
  assert.equal(s.tokenOf('A'), null, '未登录回 null')
  await s.login('A', { userName: 'a', password: 'p' })
  assert.equal(s.tokenOf('A'), 'tok-visibility-9', '登录后是令牌本身')
  assert.equal(s.tokenOf('B'), null, '没登录的身份回 null')
  assert.ok(!JSON.stringify(s).includes('tok-visibility-9'), '字符串化实例看不到令牌')
  assert.ok(!JSON.stringify(Object.keys(s)).includes('tok-visibility-9'), '键清单看不到令牌')
})
