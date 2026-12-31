// sec-scope.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-scope.test.mjs
// buildScope / modeOf / defaultAuthorization / SecError 是纯函数；runRoot 经注入的 home 与临时目录搭的最小项目
// 结构验三种落点；writeScope / readScope / requireScope 在临时目录里写读真实文件。不发网络请求、不起子进程。
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  SecError,
  buildScope,
  defaultAuthorization,
  modeOf,
  readScope,
  requireScope,
  runDir,
  runRoot,
  scopePath,
  writeScope,
} from './sec-scope.mjs'

/** 本机回环直连的目标（tier 换成 remote 就当非回环用）；5000 是示例端口 */
const T = (tier = 'local') => ({ url: 'http://127.0.0.1:5000', tier, environment: 'Development' })
/** 库：isTest 为真叫测试库的占位名，为假叫开发库的占位名 */
const DB = (isTest) => ({ known: true, names: [isTest ? 'thirdnet_e2e' : 'app_dev'], isTest, placeholder: false })

/** 临时目录：用完删掉 */
function makeDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

/** 两个路径是不是同一处：Windows 不分大小写 */
function samePath(a, b) {
  const norm = value => (process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value))
  return norm(a) === norm(b)
}

/** 手改 scope.json 的一处：读出 → 改 → 写回 */
function tamperScope(dir, change) {
  const scope = JSON.parse(fs.readFileSync(scopePath(dir), 'utf8'))
  fs.writeFileSync(scopePath(dir), JSON.stringify(change(scope), null, 2))
}

// ---- SecError ----

test('SecError：七个 code 都能构造，code 与 message 原样带上、字符串形式里带 code；名单外的 code 当场 TypeError', () => {
  for (const code of ['USAGE', 'SCOPE_MISSING', 'SCOPE_INVALID', 'NOT_AUTHORIZED', 'MODE_INSUFFICIENT', 'PRODUCTION_REFUSED', 'TARGET_NOT_ALLOWED']) {
    const error = new SecError(code, '说明')
    assert.equal(error.code, code)
    assert.equal(error.message, '说明')
    assert.equal(error.name, 'SecError')
    assert.ok(error instanceof Error)
    assert.match(String(error), new RegExp(`\\[${code}\\]`))
  }
  assert.throws(() => new SecError('NOT_IN_LIST', 'x'), TypeError)
})

// ---- runRoot：三种落点 ----

test('runRoot：Admin 解决方案根带 e2e/ → <解决方案根>/e2e/.e2e-runtime（kind e2e）', () => {
  const project = makeDir('sec-scope-e2e-')
  const home = makeDir('sec-scope-home-')
  try {
    const solution = path.join(project.dir, 'backend', 'Demo.Admin')
    fs.mkdirSync(path.join(solution, 'e2e'), { recursive: true })
    const r = runRoot(project.dir, { home: home.dir })
    assert.equal(r.kind, 'e2e')
    assert.ok(samePath(r.root, path.join(solution, 'e2e', '.e2e-runtime')))
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('runRoot：项目有 testing/ → <项目根>/testing/.e2e-runtime（kind testing，不需要 Admin 根）', () => {
  const project = makeDir('sec-scope-testing-')
  const home = makeDir('sec-scope-home-')
  try {
    fs.mkdirSync(path.join(project.dir, 'testing'), { recursive: true })
    const r = runRoot(project.dir, { home: home.dir })
    assert.equal(r.kind, 'testing')
    assert.ok(samePath(r.root, path.join(project.dir, 'testing', '.e2e-runtime')))
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('runRoot：都没有 → home，<home>/.thirdnet-sec/<清洗的目录名>_<路径 sha1 前 6 位>；同样输入结果稳定', () => {
  const project = makeDir('sec-scope-none-')
  const home = makeDir('sec-scope-home-')
  try {
    const r = runRoot(project.dir, { home: home.dir })
    assert.equal(r.kind, 'home')
    const hash = crypto.createHash('sha1').update(path.resolve(project.dir)).digest('hex').slice(0, 6)
    const expectedName = `${path.basename(project.dir).replace(/[^A-Za-z0-9._-]+/g, '-')}_${hash}`
    assert.ok(samePath(r.root, path.join(home.dir, '.thirdnet-sec', expectedName)), r.root)
    assert.deepEqual(runRoot(project.dir, { home: home.dir }), r)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('runRoot：stateDir 参数优先于 SEC_ORCHESTRATOR_STATE_DIR；环境变量空串当没设', () => {
  const project = makeDir('sec-scope-state-')
  const home = makeDir('sec-scope-home-')
  const previous = process.env.SEC_ORCHESTRATOR_STATE_DIR
  try {
    process.env.SEC_ORCHESTRATOR_STATE_DIR = 'from-env'
    const given = runRoot(project.dir, { home: home.dir, stateDir: 'given-dir' })
    assert.ok(samePath(path.dirname(given.root), path.join(home.dir, 'given-dir')))
    const fromEnv = runRoot(project.dir, { home: home.dir })
    assert.ok(samePath(path.dirname(fromEnv.root), path.join(home.dir, 'from-env')))
    process.env.SEC_ORCHESTRATOR_STATE_DIR = ''
    const fallback = runRoot(project.dir, { home: home.dir })
    assert.ok(samePath(path.dirname(fallback.root), path.join(home.dir, '.thirdnet-sec')))
  } finally {
    if (previous === undefined) delete process.env.SEC_ORCHESTRATOR_STATE_DIR
    else process.env.SEC_ORCHESTRATOR_STATE_DIR = previous
    project.cleanup(); home.cleanup()
  }
})

test('runRoot：目录名清洗——空格压成连字符；同名目录不同路径靠哈希分开；项目根不存在也落 home', () => {
  const outer = makeDir('sec-scope-roots-')
  const home = makeDir('sec-scope-home-')
  try {
    const first = path.join(outer.dir, 'one', 'demo project')
    const second = path.join(outer.dir, 'two', 'demo project')
    const a = runRoot(first, { home: home.dir })
    const b = runRoot(second, { home: home.dir })
    assert.equal(a.kind, 'home')
    assert.equal(b.kind, 'home')
    assert.equal(path.basename(a.root), `demo-project_${crypto.createHash('sha1').update(path.resolve(first)).digest('hex').slice(0, 6)}`)
    assert.notEqual(a.root, b.root)
    assert.equal(runRoot(path.join(outer.dir, 'gone'), { home: home.dir }).kind, 'home')
  } finally {
    outer.cleanup(); home.cleanup()
  }
})

// ---- runDir / scopePath ----

test('runDir / scopePath：<root>/sec/<runId>、<dir>/scope.json', () => {
  assert.equal(runDir('/r', '20260101-000000'), path.join('/r', 'sec', '20260101-000000'))
  assert.equal(scopePath('/r/sec/x'), path.join('/r/sec/x', 'scope.json'))
})

// ---- defaultAuthorization：该问哪些 ----

test('defaultAuthorization：模式矩阵的四行——回环不问授权、非测试库问开发库写类、非回环问两问', () => {
  assert.deepEqual(defaultAuthorization(T('local'), DB(true)), { askAuthorization: false, askEnvironmentType: false, askDevDbWrite: false })
  assert.deepEqual(defaultAuthorization(T('local'), DB(false)), { askAuthorization: false, askEnvironmentType: false, askDevDbWrite: true })
  assert.deepEqual(defaultAuthorization(T('remote'), DB(true)), { askAuthorization: true, askEnvironmentType: true, askDevDbWrite: false })
  assert.deepEqual(defaultAuthorization(T('remote'), DB(false)), { askAuthorization: true, askEnvironmentType: true, askDevDbWrite: true })
})

test('defaultAuthorization：库名读不到（known=false）按非测试库要问开发库写类；tier 取不到按非回环——确认不了就当要问', () => {
  assert.equal(defaultAuthorization(T('local'), { known: false, names: [], isTest: false, placeholder: true }).askDevDbWrite, true)
  assert.deepEqual(defaultAuthorization({}, DB(true)), { askAuthorization: true, askEnvironmentType: true, askDevDbWrite: false })
  assert.deepEqual(defaultAuthorization(undefined, DB(true)), { askAuthorization: true, askEnvironmentType: true, askDevDbWrite: false })
  assert.equal(defaultAuthorization(T('local'), undefined).askDevDbWrite, true)
})

// ---- modeOf：模式矩阵 ----

test('modeOf：测试库或答了允许 → write；非测试库默认 readonly；生产声明过 → production-readonly（不随库变）', () => {
  const make = (target, database, authorization) => ({ target, database, authorization })
  const local = T('local')
  const remote = T('remote')
  const auth = (over = {}) => ({ required: false, granted: true, authorized: false, environmentType: 'local', allowDevDbWrite: false, statement: null, productionAcknowledged: false, ...over })
  assert.equal(modeOf(make(local, DB(true), auth())), 'write')
  assert.equal(modeOf(make(local, DB(false), auth())), 'readonly')
  assert.equal(modeOf(make(local, DB(false), auth({ allowDevDbWrite: true }))), 'write')
  assert.equal(modeOf(make(remote, DB(true), auth({ required: true, granted: true, authorized: true, environmentType: 'test' }))), 'write')
  assert.equal(modeOf(make(remote, DB(false), auth({ required: true, granted: true, authorized: true, environmentType: 'test', allowDevDbWrite: true }))), 'write')
  assert.equal(modeOf(make(remote, DB(true), auth({ required: true, granted: true, authorized: true, environmentType: 'production', productionAcknowledged: true }))), 'production-readonly')
  assert.equal(modeOf(make(remote, DB(false), auth({ required: true, granted: true, authorized: true, environmentType: 'production', allowDevDbWrite: true, productionAcknowledged: true }))), 'production-readonly')
  // 回环直连不问授权：环境类型记 local，就算带着生产的回答也按回环的库规则算
  assert.equal(modeOf(make(local, DB(true), auth({ environmentType: 'production' }))), 'write')
})

// ---- buildScope：两问的回答 → authorization 与 mode ----

test('buildScope：本机直连 + 测试库 → write，不问', () => {
  const s = buildScope({ runId: 'r', projectRoot: '/p', target: T(), database: DB(true) })
  assert.equal(s.mode, 'write'); assert.equal(s.authorization.required, false)
})

test('buildScope：本机直连 + 非测试库 → 默认 readonly，勾选后 write', () => {
  assert.equal(buildScope({ runId: 'r', projectRoot: '/p', target: T(), database: DB(false) }).mode, 'readonly')
  assert.equal(buildScope({ runId: 'r', projectRoot: '/p', target: T(), database: DB(false), decision: { allowDevDbWrite: true } }).mode, 'write')
})

test('buildScope：非回环必须授权；生产没有明确声明就拒绝', () => {
  const s = buildScope({ runId: 'r', projectRoot: '/p', target: T('remote'), database: DB(true), decision: { authorized: true, environmentType: 'test' } })
  assert.equal(s.authorization.required, true); assert.equal(s.mode, 'write')
  assert.throws(() => buildScope({ runId: 'r', projectRoot: '/p', target: T('remote'), database: DB(false), decision: { authorized: true, environmentType: 'production' } }), /PRODUCTION_REFUSED/)
  const p = buildScope({ runId: 'r', projectRoot: '/p', target: T('remote'), database: DB(false), decision: { authorized: true, environmentType: 'production', productionAcknowledged: true, statement: '我知道这是生产环境、已获授权' } })
  assert.equal(p.mode, 'production-readonly')
})

test('buildScope：authorization 记第一问的原话回答（authorized）与算出的 granted；statement / 生产确认 / 开发库写类逐字回显；账号只记别名与来源', () => {
  const s = buildScope({
    runId: 'r1',
    projectRoot: '/p',
    target: T('remote'),
    database: DB(true),
    decision: { authorized: true, environmentType: 'staging', allowDevDbWrite: false, statement: null, productionAcknowledged: false },
    accounts: [{ alias: 'A', source: 'harness' }, { alias: 'low', source: 'user' }],
    credentialsFile: '/credentials/sec-accounts.json',
  })
  assert.equal(s.version, 1)
  assert.equal(s.runId, 'r1')
  assert.equal(s.projectRoot, '/p')
  assert.match(s.createdAt, /^\d{4}-\d{2}-\d{2}T/)
  assert.deepEqual(s.target, T('remote'))
  assert.deepEqual(s.database, DB(true))
  assert.deepEqual(s.authorization, { required: true, granted: true, authorized: true, environmentType: 'staging', allowDevDbWrite: false, statement: null, productionAcknowledged: false })
  assert.deepEqual(s.accounts, [{ alias: 'A', source: 'harness' }, { alias: 'low', source: 'user' }])
  assert.equal(s.credentialsFile, '/credentials/sec-accounts.json')
  assert.equal(s.mode, 'write')
})

test('buildScope：accounts 只投影别名与来源——userName / password 之类的凭据字段落不进 scope，alias 不是非空字符串的条目丢掉', () => {
  const s = buildScope({
    runId: 'r',
    projectRoot: '/p',
    target: T(),
    database: DB(true),
    accounts: [
      { alias: 'A', source: 'credentialsFile', userName: 'u-xyz', password: 'pw-DO-NOT-LEAK-7f3a' },
      { userName: 'u-no-alias', password: 'pw-also-dropped' },
      { alias: '', source: 'user' },
      { alias: 42, source: 'user' },
      null,
      'junk',
    ],
    credentialsFile: '/credentials/sec-accounts.json',
  })
  assert.deepEqual(s.accounts, [{ alias: 'A', source: 'credentialsFile' }])
  // 落盘之后的文件文本里同样没有凭据
  const dir = makeDir('sec-scope-cred-')
  try {
    const text = fs.readFileSync(writeScope(dir.dir, s), 'utf8')
    for (const leaked of ['pw-DO-NOT-LEAK-7f3a', 'u-xyz', 'pw-also-dropped', 'u-no-alias']) {
      assert.ok(!text.includes(leaked), `scope.json 不应含 ${leaked}`)
    }
  } finally {
    dir.cleanup()
  }
})

test('buildScope：没答的按默认记——authorized 假、environmentType 记 test、statement 空；environmentType 不是三值之一也当没答', () => {
  const s = buildScope({ runId: 'r', projectRoot: '/p', target: T('remote'), database: DB(true), decision: {} })
  assert.deepEqual(s.authorization, { required: true, granted: false, authorized: false, environmentType: 'test', allowDevDbWrite: false, statement: null, productionAcknowledged: false })
  // mode 的推导对回环与非回环一个口径（与参考文件第 5 节的模式矩阵一致）：测试库就 write，哪怕还没授权
  assert.equal(s.mode, 'write')
  const junk = buildScope({ runId: 'r', projectRoot: '/p', target: T('remote'), database: DB(true), decision: { authorized: true, environmentType: 'local' } })
  assert.equal(junk.authorization.environmentType, 'test')
})

test('buildScope：回环直连不问授权——decision 里就算写了生产也不影响（环境类型记 local、按库算模式）', () => {
  const s = buildScope({ runId: 'r', projectRoot: '/p', target: T('local'), database: DB(true), decision: { authorized: true, environmentType: 'production', productionAcknowledged: true } })
  assert.deepEqual(s.authorization, { required: false, granted: true, authorized: true, environmentType: 'local', allowDevDbWrite: false, statement: null, productionAcknowledged: true })
  assert.equal(s.mode, 'write')
})

// ---- writeScope / readScope ----

test('writeScope / readScope：目录不存在就建，写进去的原样读回来；scope.json 里没有凭据字样', () => {
  const dir = makeDir('sec-scope-rw-')
  try {
    const s = buildScope({
      runId: 'r',
      projectRoot: '/p',
      target: T('remote'),
      database: DB(true),
      decision: { authorized: true, environmentType: 'test' },
      accounts: [{ alias: 'A', source: 'harness' }],
      credentialsFile: '/credentials/sec-accounts.json',
    })
    const file = writeScope(dir.dir, s)
    assert.equal(file, scopePath(dir.dir))
    assert.ok(fs.existsSync(file))
    const text = fs.readFileSync(file, 'utf8')
    assert.ok(!/password|token|secret/i.test(text), 'scope.json 不应有凭据字样')
    assert.deepEqual(readScope(dir.dir), s)
    assert.deepEqual(readScope(path.join(dir.dir, 'no-such')), null)
  } finally {
    dir.cleanup()
  }
})

test('readScope：不是 JSON、是数组、是字符串 → null（不是对象就不是 scope）', () => {
  const dir = makeDir('sec-scope-bad-')
  try {
    fs.mkdirSync(dir.dir, { recursive: true })
    for (const text of ['NOT JSON', '[1,2]', '"scope"']) {
      fs.writeFileSync(scopePath(dir.dir), text)
      assert.equal(readScope(dir.dir), null, text)
    }
  } finally {
    dir.cleanup()
  }
})

// ---- requireScope：授权门 ----

test('requireScope：没有 scope.json、未授权、模式不足各报各的码', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-scope-'))
  try {
    assert.throws(() => requireScope(dir), /SCOPE_MISSING/)
    writeScope(dir, buildScope({ runId: 'r', projectRoot: '/p', target: T('remote'), database: DB(true), decision: {} }))
    assert.throws(() => requireScope(dir), /NOT_AUTHORIZED/)
    writeScope(dir, buildScope({ runId: 'r', projectRoot: '/p', target: T(), database: DB(false) }))
    assert.throws(() => requireScope(dir, { need: 'write' }), /MODE_INSUFFICIENT/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('requireScope：手改 scope.json 提权 → SCOPE_INVALID', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-scope-'))
  try {
    const s = buildScope({ runId: 'r', projectRoot: '/p', target: T(), database: DB(false) })
    writeScope(dir, { ...s, mode: 'write' })
    assert.throws(() => requireScope(dir, { need: 'write' }), /SCOPE_INVALID/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('requireScope：回环 write 的正常路径放行，need 缺省 read，返回读到的 scope', () => {
  const dir = makeDir('sec-scope-ok-')
  try {
    const s = buildScope({ runId: 'r', projectRoot: '/p', target: T(), database: DB(true) })
    writeScope(dir.dir, s)
    assert.deepEqual(requireScope(dir.dir), s)
    assert.deepEqual(requireScope(dir.dir, { need: 'write' }), s)
  } finally {
    dir.cleanup()
  }
})

test('requireScope：非回环授权过 write 放行；生产只读 read 放行、write 拦下（生产只读无解）', () => {
  const dir = makeDir('sec-scope-ok2-')
  try {
    const s = buildScope({ runId: 'r', projectRoot: '/p', target: T('remote'), database: DB(true), decision: { authorized: true, environmentType: 'test' } })
    writeScope(dir.dir, s)
    assert.deepEqual(requireScope(dir.dir, { need: 'write' }), s)
    const p = buildScope({ runId: 'r', projectRoot: '/p', target: T('remote'), database: DB(true), decision: { authorized: true, environmentType: 'production', productionAcknowledged: true, statement: '我知道这是生产环境、已获授权' } })
    writeScope(dir.dir, p)
    assert.deepEqual(requireScope(dir.dir), p)
    assert.throws(() => requireScope(dir.dir, { need: 'write' }), /MODE_INSUFFICIENT/)
  } finally {
    dir.cleanup()
  }
})

test('requireScope：手改 granted（假改真、真改假）都过不了重算——授权不是文件里说真就真', () => {
  const dir = makeDir('sec-scope-grant-')
  try {
    // 非回环 + 测试库 + 没答第一问：granted=false（编排器不会把这种 scope 写出来，写出来也只能被 NOT_AUTHORIZED 拦）
    const s = buildScope({ runId: 'r', projectRoot: '/p', target: T('remote'), database: DB(true), decision: {} })
    writeScope(dir.dir, s)
    tamperScope(dir.dir, scope => ({ ...scope, authorization: { ...scope.authorization, granted: true } }))
    assert.throws(() => requireScope(dir.dir), /SCOPE_INVALID/)
    // 反向（真改假）同样是手改
    const a = buildScope({ runId: 'r', projectRoot: '/p', target: T('remote'), database: DB(true), decision: { authorized: true, environmentType: 'test' } })
    writeScope(dir.dir, a)
    tamperScope(dir.dir, scope => ({ ...scope, authorization: { ...scope.authorization, granted: false } }))
    assert.throws(() => requireScope(dir.dir), /SCOPE_INVALID/)
  } finally {
    dir.cleanup()
  }
})

test('requireScope：手改 isTest（非测试库改测试库）→ 模式重算对不上 → SCOPE_INVALID', () => {
  const dir = makeDir('sec-scope-db-')
  try {
    const s = buildScope({ runId: 'r', projectRoot: '/p', target: T(), database: DB(false) })
    writeScope(dir.dir, s)
    tamperScope(dir.dir, scope => ({ ...scope, database: { ...scope.database, isTest: true } }))
    assert.throws(() => requireScope(dir.dir), /SCOPE_INVALID/)
  } finally {
    dir.cleanup()
  }
})

test('requireScope：手改 tier / environmentType 也过不了——回环与非回环的咬合在形状里就卡住；改成生产没声明按 PRODUCTION_REFUSED 拒', () => {
  const dir = makeDir('sec-scope-tier-')
  try {
    const s = buildScope({ runId: 'r', projectRoot: '/p', target: T('remote'), database: DB(true), decision: { authorized: true, environmentType: 'test' } })
    writeScope(dir.dir, s)
    // 非回环改成回环：required / environmentType 不咬合
    tamperScope(dir.dir, scope => ({ ...scope, target: { ...scope.target, tier: 'local' } }))
    assert.throws(() => requireScope(dir.dir), /SCOPE_INVALID/)
    // 环境类型改成生产但没带声明：重算直接 PRODUCTION_REFUSED——失败也要关死这条门
    writeScope(dir.dir, s)
    tamperScope(dir.dir, scope => ({ ...scope, authorization: { ...scope.authorization, environmentType: 'production' } }))
    assert.throws(() => requireScope(dir.dir), /PRODUCTION_REFUSED/)
  } finally {
    dir.cleanup()
  }
})

test('requireScope：形状不对的 scope.json（环境类型越界、mode 越界、缺段）→ SCOPE_INVALID；need 不是 read/write → USAGE', () => {
  const dir = makeDir('sec-scope-shape-')
  try {
    const s = buildScope({ runId: 'r', projectRoot: '/p', target: T(), database: DB(true) })
    writeScope(dir.dir, { ...s, authorization: { ...s.authorization, environmentType: 'nowhere' } })
    assert.throws(() => requireScope(dir.dir), /SCOPE_INVALID/)
    writeScope(dir.dir, { ...s, mode: 'superuser' })
    assert.throws(() => requireScope(dir.dir), /SCOPE_INVALID/)
    writeScope(dir.dir, { version: 1, runId: 'r' })
    assert.throws(() => requireScope(dir.dir), /SCOPE_INVALID/)
    writeScope(dir.dir, s)
    assert.throws(() => requireScope(dir.dir, { need: 'admin' }), /USAGE/)
  } finally {
    dir.cleanup()
  }
})

test('requireScope：scope.json 读不到或不是 JSON → SCOPE_MISSING（重跑 target 就好）', () => {
  const dir = makeDir('sec-scope-miss-')
  try {
    assert.throws(() => requireScope(dir.dir), /SCOPE_MISSING/)
    fs.mkdirSync(dir.dir, { recursive: true })
    fs.writeFileSync(scopePath(dir.dir), '{oops')
    assert.throws(() => requireScope(dir.dir), /SCOPE_MISSING/)
  } finally {
    dir.cleanup()
  }
})
