// sec-orchestrator.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-orchestrator.test.mjs
// target 子命令的接线：探活用注入的假 fetch、底座 detect 用注入的假 capture、监听端口用注入的假 listPorts——
// 不发真实网络请求、不起真实子进程；项目结构用临时目录搭（mkdtempSync，finally 里删掉）。
// 判定规则本身在 sec-target / sec-scope，各自的测试文件里已钉。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  IMPLEMENTED_COMMANDS,
  e2eOrchestratorPath,
  extractCreatedId,
  ignoreWarning,
  main,
  makeSender,
  mergeScannerFindings,
  opsSecretPaths,
  orderCandidates,
  orchestratorPorts,
  parseArgs,
  protectedPathsOf,
  rawHttpRequest,
  reportCommand,
  scanCommand,
  targetSources,
  toFinding,
} from './sec-orchestrator.mjs'
import { executeBaseline, loadEndpointRows } from './sec-baseline-probes.mjs'
import { parseZapAlerts, tokenHits } from './sec-scanner-adapters.mjs'
import { buildScope, readScope, requireScope, runRoot, writeScope } from './sec-scope.mjs'
import { fakeDocker } from './fixtures/fake-zap-docker.mjs'

/** probeHttp 认的响应形状：带整数 status 就是活 */
const alive = status => ({ status, headers: {} })
const dead = () => ({ status: null })
/** 底座 detect 起不来 / 解析不了时的返回值 */
const DETECT_DEAD = { ok: false, code: 1, stdout: '', stderr: '', timedOut: false }
/** 占位连接串：库名写着 xxx（模板占位描述 → 库名读不到，known=false） */
const PLACEHOLDER_CONN = 'Server=127.0.0.1;Database=xxx;User Id=<占位符>;Password=<占位符>;'

/**
 * e2e.isolated.env 的夹具（编排器幂等重写出来的形态）：键名与真实文件一致，库名用占位、端口用示例值、
 * 口令用明显的假值——假口令与其它键名是用来断言「不泄漏」的。
 */
const ISOLATED_ENV_TEXT = [
  '# 槽位 6（编排器在 start / deploy 时幂等重写，勿手改）',
  '# 测试库名 thirdnet_e2e_demo_admin_000000_01；Redis 前缀 admin.e2e.demo_admin_000000.06',
  'E2E_BACKEND_PORT=5000',
  'E2E_WEB_PORT=3100',
  'E2E_MINIGRAM_PORT=3200',
  'E2E_WECHAT_STUB_PORT=5168',
  'E2E_SERVICE_PORT=5161',
  'E2E_MP_AUTOPORT=1',
  'E2E_PG_HOST=127.0.0.1',
  'E2E_PG_PORT=15432',
  'E2E_PG_USER=e2e_demo_admin',
  'E2E_PG_PASSWORD=fake-password',
  'E2E_PG_DB=thirdnet_e2e_demo_admin_000000_01',
  'E2E_REDIS_HOST=127.0.0.1',
  'E2E_REDIS_PORT=16379',
  'E2E_REDIS_PASSWORD=fake-password',
  'E2E_REDIS_DB=0',
  'E2E_REDIS_KEY_PREFIX=admin.e2e.demo_admin_000000.06',
].join('\n')

/** 运行时配置写到解决方案根下的惯例位置：<解决方案根>/e2e/.e2e-runtime/<名字> */
function writeRuntimeEnv(projectDir, name, text) {
  const runtime = path.join(projectDir, 'backend', 'Demo.Admin', 'e2e', '.e2e-runtime')
  fs.mkdirSync(runtime, { recursive: true })
  fs.writeFileSync(path.join(runtime, name), text)
  return runtime
}

/** 临时目录：用完删掉 */
function makeDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

/**
 * 最小项目：backend/Demo.Admin/Demo.APIService/{Properties/launchSettings.json, appsettings.json}——
 * launchSettings 在后端工程目录的 Properties/ 下（targetSources 认的位置），applicationUrl http://localhost:5000，
 * serviceLaunchSettings 可整体替换它；appsettings 里可补 / 覆盖（键即文件名）别的 appsettings*.json。
 */
function makeProject({ appsettings = {}, serviceLaunchSettings = null } = {}) {
  const project = makeDir('sec-orch-')
  const service = path.join(project.dir, 'backend', 'Demo.Admin', 'Demo.APIService')
  fs.mkdirSync(path.join(service, 'Properties'), { recursive: true })
  fs.writeFileSync(path.join(service, 'Properties', 'launchSettings.json'),
    JSON.stringify(serviceLaunchSettings ?? { profiles: { http: { applicationUrl: 'http://localhost:5000' } } }))
  fs.writeFileSync(path.join(service, 'appsettings.json'), JSON.stringify({ ConnectionString: PLACEHOLDER_CONN }))
  for (const [name, text] of Object.entries(appsettings)) fs.writeFileSync(path.join(service, name), text)
  return project
}

/** Vite 配置写到 targetSources 找得到的惯例位置（frontend/web/vite.config.ts） */
function writeVite(projectDir, port, proxyTarget) {
  const web = path.join(projectDir, 'frontend', 'web')
  fs.mkdirSync(web, { recursive: true })
  fs.writeFileSync(path.join(web, 'vite.config.ts'),
    `export default { server: { port: ${port}, proxy: { '/api': { target: '${proxyTarget}' } } } }\n`)
}

/** 编排器的 deps：home 指到临时目录，capture / fetch / listPorts 全是假的（默认探活都活）；
 * rawRequest（TRACE 的 node:http 原始传输）也是假的——默认回 405 无 Allow（不构成发现也不构成建议），
 * 防旧用例的假目标把 TRACE 发到真网络上去 */
function depsFor(homeDir, {
  capture = async () => DETECT_DEAD,
  fetch = async () => alive(200),
  listPorts = async () => [{ port: 5000, process: 'Demo.APIService.exe' }],
  rawRequest = async () => ({ status: 405, headers: {}, bodyText: '' }),
} = {}) {
  return { home: homeDir, capture, fetch, listPorts, rawRequest }
}

/** 运行目录：<运行根>/sec（简报口径：第一参项目根、第二参 home——计划 03 Task 4 的 scan 用例按这个顺序传） */
function runDirOf(projectRoot, homeDir) {
  return path.join(runRoot(projectRoot, { home: homeDir }).root, 'sec')
}

// ---- target：授权门与 scope.json ----

test('target：--url 回环直连、库名未知 → readonly 并写 scope.json', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    const r = await main(['target', projectDir, '--url', 'http://127.0.0.1:5000', '--run-id', 'r1'], deps)
    assert.equal(r.code, 0)
    const scope = readScope(path.join(runDirOf(projectDir, home.dir), 'r1'))
    assert.equal(scope.mode, 'readonly'); assert.equal(scope.target.tier, 'local'); assert.equal(scope.database.known, false)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('target：非回环且没有授权文件 → 退出 2，不写 scope.json', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    const r = await main(['target', projectDir, '--url', 'http://10.0.0.8:5000', '--run-id', 'r2'], deps)
    assert.equal(r.code, 2); assert.equal(JSON.parse(r.stdout).code, 'NOT_AUTHORIZED')
    assert.equal(fs.existsSync(path.join(runDirOf(projectDir, home.dir), 'r2', 'scope.json')), false)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('target：授权文件勾选开发库写类 → write', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    const auth = path.join(projectDir, 'auth.json'); fs.writeFileSync(auth, JSON.stringify({ authorized: true, environmentType: 'test', allowDevDbWrite: true }))
    const r = await main(['target', projectDir, '--url', 'http://127.0.0.1:5000', '--authorization-file', auth, '--run-id', 'r3'], deps)
    assert.equal(r.code, 0); assert.equal(readScope(path.join(runDirOf(projectDir, home.dir), 'r3')).mode, 'write')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- 候选顺序 ----

test('orderCandidates：底座只取「后端」；端口与 Vite 相同的候选是同一台 dev server；前端排最后', () => {
  const orchestratorPorts = [{ name: '后端', port: 5001 }, { name: '管理后台', port: 5002 }, { name: 'PostgreSQL', port: 5003 }]
  const vite = "export default { server: { port: 5002, proxy: { '/api': { target: 'http://10.0.0.9:5004' } } } }"
  const ordered = orderCandidates({ orchestratorPorts, vite, targetJson: JSON.stringify({ targets: ['http://localhost:5002'] }) })
  assert.deepEqual(ordered.map(c => [c.source, c.frontend, c.proxyTarget]), [['orchestrator', false, null], ['vite', true, 'http://10.0.0.9:5004']])
  assert.deepEqual(orderCandidates({ url: 'http://127.0.0.1:5002', vite }), [{ url: 'http://127.0.0.1:5002', source: 'user', frontend: true, proxyTarget: 'http://10.0.0.9:5004' }])
  assert.deepEqual(orderCandidates({ url: 'http://127.0.0.1:5000', vite }).map(c => c.proxyTarget), [null])
})

test('target：--url 指向 Vite dev server、代理是远端 → 按非回环，没有授权文件退 2', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    writeVite(projectDir, 5002, 'http://10.0.0.9:5004')
    const r = await main(['target', projectDir, '--url', 'http://localhost:5002', '--run-id', 'r4'], deps)
    assert.equal(r.code, 2); assert.equal(JSON.parse(r.stdout).code, 'NOT_AUTHORIZED')
    assert.equal(fs.existsSync(path.join(runDirOf(projectDir, home.dir), 'r4', 'scope.json')), false)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('target：不给 --url——底座的「后端」条目最先探活并被选中', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    writeVite(projectDir, 5002, 'http://localhost:5004')
    const capture = async (cmd, args) => JSON.stringify(args).includes('detect')
      ? { ok: true, code: 0, stdout: JSON.stringify({ env: { ports: [{ name: '后端', port: 5001 }, { name: '管理后台', port: 5002 }] } }), stderr: '', timedOut: false }
      : { ok: false, code: 1, stdout: '', stderr: '', timedOut: false }
    const fetch = async (url) => String(url).endsWith(':5001') ? alive(200) : dead()
    const r = await main(['target', projectDir, '--run-id', 'r5'], { ...deps, capture, fetch, listPorts: () => [{ port: 5001, process: 'Demo.APIService.exe' }] })
    assert.equal(r.code, 0)
    const out = JSON.parse(r.stdout)
    assert.equal(out.chosen.source, 'orchestrator'); assert.equal(out.chosen.frontend, false); assert.equal(out.mode, 'readonly')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- 监听进程是 node：按前端 dev server 看待（参考文件第 2 节第 3 条）----

test('target：监听进程是 node 的端口按前端 dev server 看待——Vite 端口读不出就按非回环', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    writeVite(projectDir, null, 'http://10.0.0.9:5004')   // 配置在、没写 server.port
    const r = await main(['target', projectDir, '--url', 'http://localhost:5002', '--run-id', 'r6'], { ...deps, listPorts: () => [{ port: 5002, process: 'node.exe' }] })
    assert.equal(r.code, 2); assert.equal(JSON.parse(r.stdout).code, 'NOT_AUTHORIZED')
    assert.ok(JSON.parse(r.stdout).notes.some(note => note.includes('按前端 dev server 看待')), 'notes 说明 node 规则')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('target：node 监听但端口与 Vite 配置对得上、代理目标是回环 → 照常 local（不被 node 规则误伤）', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    writeVite(projectDir, 5002, 'http://127.0.0.1:5000')
    const r = await main(['target', projectDir, '--url', 'http://localhost:5002', '--run-id', 'r7'], { ...deps, listPorts: () => [{ port: 5002, process: 'node.exe' }] })
    assert.equal(r.code, 0)
    const scope = readScope(path.join(runDirOf(projectDir, home.dir), 'r7'))
    assert.equal(scope.target.tier, 'local')
    assert.equal(scope.target.viaRemoteProxy, false)
    assert.equal(JSON.parse(r.stdout).chosen.proxyTarget, 'http://127.0.0.1:5000')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- launchSettings 候选：底座不可用时也能选中 ----

test('target：底座不可用、不给 --url——launchSettings 候选被探活选中，监听进程非 node → local 退 0', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    // depsFor 的默认：capture 回非 0（底座不可用）、fetch 探活全活、listPorts 是非 node 的进程名
    const r = await main(['target', projectDir, '--run-id', 'ls1'], depsFor(home.dir))
    assert.equal(r.code, 0)
    const out = JSON.parse(r.stdout)
    assert.equal(out.chosen.source, 'launchSettings')
    assert.equal(out.chosen.tier, 'local')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- 参数解析与忽略规则提醒 ----

test('parseArgs：未知命令与未知选项都报 USAGE；--run-id 不许路径字符', () => {
  assert.throws(() => parseArgs(['scans', '/p']), /USAGE/); assert.throws(() => parseArgs(['detect', '/p', '--force']), /USAGE/)
  assert.throws(() => parseArgs(['target', '/p', '--run-id', '../escape']), /USAGE/); assert.equal(parseArgs(['target', '/p', '--run-id', 'r-1_a']).options.runId, 'r-1_a')
})

test('ignoreWarning：运行根在仓库里又没被忽略 → 提醒；在仓库外 → null', () => {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-ign-'))
  try {
    fs.mkdirSync(path.join(p, 'testing'), { recursive: true })
    assert.match(ignoreWarning({ kind: 'testing', root: path.join(p, 'testing', '.e2e-runtime'), projectRoot: p }), /未被忽略规则盖住/)
    fs.writeFileSync(path.join(p, '.gitignore'), 'testing/.e2e-runtime/\n')
    assert.equal(ignoreWarning({ kind: 'testing', root: path.join(p, 'testing', '.e2e-runtime'), projectRoot: p }), null)
    assert.equal(ignoreWarning({ kind: 'home', root: path.join(p, 'x'), projectRoot: p }), null)
  } finally {
    fs.rmSync(p, { recursive: true, force: true })
  }
})

test('ignoreWarning：gitignore 通配——单星不跨目录分隔符、双星才跨', () => {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-ign-star-'))
  try {
    fs.mkdirSync(path.join(p, 'sec', 'e2e-runtime'), { recursive: true })
    const call = root => ignoreWarning({ kind: 'e2e', root, projectRoot: p })
    fs.writeFileSync(path.join(p, '.gitignore'), 'sec*runtime\n')
    assert.notEqual(call(path.join(p, 'sec', 'e2e-runtime')), null, '单星不该盖住跨了目录分隔符的相对路径（要提醒）')
    assert.equal(call(path.join(p, 'secXruntime')), null, '单星在同一段内通配照常')
    fs.writeFileSync(path.join(p, '.gitignore'), 'sec**runtime\n')
    assert.equal(call(path.join(p, 'sec', 'e2e-runtime')), null, '双星才跨目录分隔符')
  } finally {
    fs.rmSync(p, { recursive: true, force: true })
  }
})

// ---- 凭据不落盘 ----

test('target：凭据文件只投影别名——口令与用户名不进 scope.json 与任何输出', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const creds = path.join(projectDir, 'creds.json')
    fs.writeFileSync(creds, JSON.stringify({
      loginPath: '/api/auth/login',
      accounts: {
        A: { userName: 'user-a-alice', password: 'pw-secret-A' },
        B: { userName: 'user-b-bob', password: 'pw-secret-B' },
        C: { userName: 'user-c', password: 'pw-secret-C' },
      },
    }))
    const r = await main(['target', projectDir, '--url', 'http://127.0.0.1:5000', '--credentials-file', creds, '--run-id', 'creds1'], depsFor(home.dir))
    assert.equal(r.code, 0)
    assert.ok(!r.stdout.includes('pw-secret-A') && !r.stdout.includes('user-a-alice'), '输出里不得出现凭据')
    const dir = path.join(runDirOf(projectDir, home.dir), 'creds1')
    const scope = readScope(dir)
    assert.deepEqual(scope.accounts, [{ alias: 'A', source: 'user' }, { alias: 'B', source: 'user' }])
    assert.equal(scope.credentialsFile, creds)
    const text = fs.readFileSync(path.join(dir, 'scope.json'), 'utf8')
    assert.ok(!text.includes('pw-secret-') && !text.includes('user-a-alice') && !text.includes('user-b-bob'), 'scope.json 里不得出现凭据')
    const out = JSON.parse(r.stdout)
    assert.ok(out.notes.some(note => note.includes('C')), 'notes 提到被丢弃的别名（只列键名）')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- 报错不回显文件内容（解析器的报错会带输入开头一段字符，凭据文件开头是口令就泄漏了）----

test('target：文件解析失败的 USAGE 报错不回显文件内容——凭据文件与授权文件开头非法也不泄漏', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    const credsMarker = '凭据文件内容如下：'
    const secret = 'pw-leak-canary-1'
    const creds = path.join(projectDir, 'creds.json')
    fs.writeFileSync(creds, `${credsMarker}{"A": {"userName": "u", "password": "${secret}"}}`)
    const r1 = await main(['target', projectDir, '--url', 'http://127.0.0.1:5000', '--credentials-file', creds, '--run-id', 'leak1'], deps)
    assert.equal(r1.code, 2)
    assert.equal(JSON.parse(r1.stdout).code, 'USAGE')
    assert.ok(!r1.stdout.includes(credsMarker), '输出不得回显文件内容')
    assert.ok(!r1.stdout.includes(secret), '输出不得出现口令字串')
    const authMarker = '授权文件内容如下：'
    const auth = path.join(projectDir, 'auth-bad.json')
    fs.writeFileSync(auth, `${authMarker}{"authorized": true}`)
    const r2 = await main(['target', projectDir, '--url', 'http://127.0.0.1:5000', '--authorization-file', auth, '--run-id', 'leak2'], deps)
    assert.equal(r2.code, 2)
    assert.equal(JSON.parse(r2.stdout).code, 'USAGE')
    assert.ok(!r2.stdout.includes(authMarker), '输出不得回显文件内容')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- 文件读不了要显式失败 ----

test('target：授权文件 / 凭据文件读不了或不是 JSON 对象 → 退 2 USAGE 并点名文件，不写 scope.json', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    const missing = path.join(projectDir, 'decision.json')
    const r1 = await main(['target', projectDir, '--url', 'http://127.0.0.1:5000', '--authorization-file', missing, '--run-id', 'auth-x'], deps)
    assert.equal(r1.code, 2)
    const out1 = JSON.parse(r1.stdout)
    assert.equal(out1.code, 'USAGE'); assert.match(out1.message, /授权文件/); assert.match(out1.message, /decision\.json/)
    assert.equal(fs.existsSync(path.join(runDirOf(projectDir, home.dir), 'auth-x', 'scope.json')), false)
    const bad = path.join(projectDir, 'creds.json')
    fs.writeFileSync(bad, '[]')
    const r2 = await main(['target', projectDir, '--url', 'http://127.0.0.1:5000', '--credentials-file', bad, '--run-id', 'creds-x'], deps)
    assert.equal(r2.code, 2)
    const out2 = JSON.parse(r2.stdout)
    assert.equal(out2.code, 'USAGE'); assert.match(out2.message, /凭据文件/); assert.match(out2.message, /creds\.json/)
    assert.equal(fs.existsSync(path.join(runDirOf(projectDir, home.dir), 'creds-x', 'scope.json')), false)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- 测试库判定（every）----

test('target：多个库名一真一假 → 不算测试库；全是测试库 → write', async () => {
  const mixed = makeProject({
    appsettings: { 'appsettings.json': JSON.stringify({ ConnectionString: 'Server=127.0.0.1;Database=thirdnet_e2e;User Id=<占位符>;Password=<占位符>;' }), 'appsettings.Development.json': JSON.stringify({ ConnectionString: 'Server=127.0.0.1;Database=app_dev;User Id=<占位符>;Password=<占位符>;' }) },
  })
  const allTest = makeProject({
    appsettings: { 'appsettings.json': JSON.stringify({ ConnectionString: 'Server=127.0.0.1;Database=thirdnet_e2e;User Id=<占位符>;Password=<占位符>;' }), 'appsettings.Development.json': JSON.stringify({ ConnectionString: 'Server=127.0.0.1;Database=thirdnet_e2e_b;User Id=<占位符>;Password=<占位符>;' }) },
  })
  const home = makeDir('sec-orch-home-')
  try {
    const deps = depsFor(home.dir)
    const r1 = await main(['target', mixed.dir, '--url', 'http://127.0.0.1:5000', '--run-id', 'mixed1'], deps)
    assert.equal(r1.code, 0)
    const scope1 = readScope(path.join(runDirOf(mixed.dir, home.dir), 'mixed1'))
    assert.equal(scope1.database.known, true)
    assert.deepEqual(scope1.database.names.sort(), ['app_dev', 'thirdnet_e2e'])
    assert.equal(scope1.database.isTest, false); assert.equal(scope1.mode, 'readonly')
    const r2 = await main(['target', allTest.dir, '--url', 'http://127.0.0.1:5000', '--run-id', 'alltest1'], deps)
    assert.equal(r2.code, 0)
    const scope2 = readScope(path.join(runDirOf(allTest.dir, home.dir), 'alltest1'))
    assert.equal(scope2.database.isTest, true); assert.equal(scope2.mode, 'write')
  } finally {
    mixed.cleanup(); allTest.cleanup(); home.cleanup()
  }
})

// ---- e2e 隔离环境的库名（运行时覆盖：只认 E2E_BACKEND_PORT 与 E2E_PG_DB，其余键不读、不进输出）----

test('target：选中的目标是隔离槽位后端（端口 = E2E_BACKEND_PORT）→ 库名取运行时配置，isTest true、mode write、source e2e-runtime，note 在；scope.json 过 requireScope', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    writeRuntimeEnv(project.dir, 'e2e.isolated.env', ISOLATED_ENV_TEXT)
    const r = await main(['target', project.dir, '--url', 'http://127.0.0.1:5000', '--run-id', 'e2e1'], depsFor(home.dir))
    assert.equal(r.code, 0)
    const out = JSON.parse(r.stdout)
    assert.deepEqual(out.database, { known: true, names: ['thirdnet_e2e_demo_admin_000000_01'], placeholder: false, isTest: true, source: 'e2e-runtime' })
    assert.ok(out.notes.some(note => note.includes('库名取自 e2e 隔离环境的运行时配置（e2e/.e2e-runtime/e2e.isolated.env）：thirdnet_e2e_demo_admin_000000_01')
      && note.includes('静态 appsettings 里的库名不是它实际连的库')), 'note 说清库名来自运行时配置')
    assert.equal(out.mode, 'write')
    assert.equal(out.authorization.askDevDbWrite, false, '测试库不问开发库写类')
    // scope.json 带 source 键也过得了 requireScope 的硬校验（isScopeShape 只要求 database 是对象且 isTest 是布尔）
    const run = path.join(runDirOf(project.dir, home.dir), 'e2e1')
    const scope = requireScope(run, { need: 'write' })
    assert.equal(scope.database.source, 'e2e-runtime'); assert.equal(scope.database.isTest, true)
    const scopeText = fs.readFileSync(path.join(run, 'scope.json'), 'utf8')
    assert.ok(!r.stdout.includes('fake-password'), 'stdout 不出现夹具里的假口令')
    assert.ok(!scopeText.includes('fake-password'), 'scope.json 不出现假口令')
    assert.ok(!r.stdout.includes('E2E_PG_PASSWORD') && !scopeText.includes('E2E_PG_PASSWORD'), '键名不进输出与 scope.json')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('target：文件在、库名读得到但选中的目标端口对不上 → 不覆盖（database 与改动前逐字相同、无 source），note 提示', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    writeRuntimeEnv(project.dir, 'e2e.isolated.env', ISOLATED_ENV_TEXT.replace('E2E_BACKEND_PORT=5000', 'E2E_BACKEND_PORT=5100'))
    const r = await main(['target', project.dir, '--url', 'http://127.0.0.1:5000', '--run-id', 'e2e2'], depsFor(home.dir))
    assert.equal(r.code, 0)
    const out = JSON.parse(r.stdout)
    assert.deepEqual(out.database, { known: false, names: [], placeholder: true, isTest: false }, '与改动前的 database 逐字相同，不加 source')
    assert.ok(out.notes.some(note => note.includes('e2e 隔离环境配置在（后端端口 5100）')
      && note.includes('但选中的目标不是它') && note.includes('库名仍按 appsettings 判')), 'note 提示端口对不上')
    assert.equal(out.mode, 'readonly')
    assert.equal(out.authorization.askDevDbWrite, true)
    assert.ok(!r.stdout.includes('fake-password'), '未命中时口令也不进输出')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('target：运行时配置文件不存在 → 输出与改动前逐字相同', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const r = await main(['target', project.dir, '--url', 'http://127.0.0.1:5000', '--run-id', 'e2e3'], depsFor(home.dir))
    assert.equal(r.code, 0)
    assert.deepEqual(JSON.parse(r.stdout), {
      runId: 'e2e3',
      candidates: [{ url: 'http://127.0.0.1:5000', source: 'user', frontend: false, alive: true, status: 200 }],
      chosen: { url: 'http://127.0.0.1:5000', source: 'user', frontend: false, proxyTarget: null, listenerProcess: 'Demo.APIService.exe', loopback: true, viaForwarder: false, viaRemoteProxy: false, tier: 'local' },
      database: { known: false, names: [], placeholder: true, isTest: false },
      authorization: { askAuthorization: false, askEnvironmentType: false, askDevDbWrite: true },
      mode: 'readonly',
      scopePath: path.join(runDirOf(project.dir, home.dir), 'e2e3', 'scope.json'),
      notes: [],
    }, '与改动前的输出逐字相同')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('target：两份运行时文件经注入的 readFile 读取（isolated 在前、local 覆盖），库名取合并后的', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const runtime = writeRuntimeEnv(project.dir, 'e2e.isolated.env', ['E2E_BACKEND_PORT=5000', 'E2E_PG_DB=thirdnet_e2e_demo_admin_000000_01'].join('\n'))
    writeRuntimeEnv(project.dir, 'e2e.local.env', ['E2E_PG_DB=thirdnet_e2e_demo_admin_000000_02'].join('\n'))
    const readFiles = []
    const deps = { ...depsFor(home.dir), readFile: file => { readFiles.push(String(file)); return fs.readFileSync(file, 'utf8') } }
    const r = await main(['target', project.dir, '--url', 'http://127.0.0.1:5000', '--run-id', 'e2e4'], deps)
    assert.equal(r.code, 0)
    assert.deepEqual(readFiles, [path.join(runtime, 'e2e.isolated.env'), path.join(runtime, 'e2e.local.env')], '存在哪个读哪个，isolated 在前')
    const out = JSON.parse(r.stdout)
    assert.deepEqual(out.database.names, ['thirdnet_e2e_demo_admin_000000_02'], '库名取合并后的（local 覆盖 isolated）')
    assert.equal(out.database.source, 'e2e-runtime')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('target：运行时库名不是测试库 → isTest 仍按库名规则算 false（不因来自编排器判真）', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    writeRuntimeEnv(project.dir, 'e2e.isolated.env', ['E2E_BACKEND_PORT=5000', 'E2E_PG_DB=thirdnet_dev'].join('\n'))
    const r = await main(['target', project.dir, '--url', 'http://127.0.0.1:5000', '--run-id', 'e2e5'], depsFor(home.dir))
    assert.equal(r.code, 0)
    const out = JSON.parse(r.stdout)
    assert.deepEqual(out.database, { known: true, names: ['thirdnet_dev'], placeholder: false, isTest: false, source: 'e2e-runtime' })
    assert.equal(out.mode, 'readonly')
    assert.equal(out.authorization.askDevDbWrite, true, '不是测试库照旧问开发库写类')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- 环境标注（只进报告，不决定授权；判不出记 unknown）----

test('target：环境标注取自 launchSettings profile 的 ASPNETCORE_ENVIRONMENT，判不出记 unknown（不猜）', async () => {
  const dev = makeProject({ serviceLaunchSettings: { profiles: { http: { applicationUrl: 'http://localhost:5005', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } } } } })
  const unclear = makeProject({ serviceLaunchSettings: { profiles: { http: { applicationUrl: 'http://localhost:5006', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Staging' } } } } })
  const home = makeDir('sec-orch-home-')
  try {
    const deps = depsFor(home.dir)
    const r1 = await main(['target', dev.dir, '--run-id', 'env1'], { ...deps, fetch: async (url) => String(url).endsWith(':5005') ? alive(200) : dead(), listPorts: async () => [{ port: 5005, process: 'Demo.APIService.exe' }] })
    assert.equal(r1.code, 0)
    const out1 = JSON.parse(r1.stdout)
    assert.equal(out1.chosen.source, 'launchSettings')
    assert.equal(readScope(path.join(runDirOf(dev.dir, home.dir), 'env1')).target.environment, 'Development')
    const r2 = await main(['target', unclear.dir, '--run-id', 'env2'], { ...deps, fetch: async (url) => String(url).endsWith(':5006') ? alive(200) : dead(), listPorts: async () => [{ port: 5006, process: 'Demo.APIService.exe' }] })
    assert.equal(r2.code, 0)
    assert.equal(readScope(path.join(runDirOf(unclear.dir, home.dir), 'env2')).target.environment, 'unknown')
  } finally {
    dev.cleanup(); unclear.cleanup(); home.cleanup()
  }
})

// ---- 没有可达目标 ----

test('target：候选全都不活 → 退 2 USAGE，message 点名先把项目跑起来并列出探过的地址', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const r = await main(['target', projectDir, '--url', 'http://127.0.0.1:5000', '--run-id', 'r9'], depsFor(home.dir, { fetch: async () => dead() }))
    assert.equal(r.code, 2)
    const out = JSON.parse(r.stdout)
    assert.equal(out.code, 'USAGE')
    assert.match(out.message, /先把项目跑起来/)
    assert.match(out.message, /127\.0\.0\.1:5000/)
    assert.equal(fs.existsSync(path.join(runDirOf(projectDir, home.dir), 'r9', 'scope.json')), false)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- targetSources ----

test('targetSources：launchSettings / targetJson 的位置；webDir——底座 layout.web 优先、自己找走惯例位置，.env* 一并给出', () => {
  const bare = makeDir('sec-orch-src-')
  const project = makeProject()
  try {
    const projectDir = bare.dir
    const web = path.join(projectDir, 'frontend', 'web')
    fs.mkdirSync(web, { recursive: true })
    fs.writeFileSync(path.join(web, 'vite.config.ts'), "export default { server: { port: 5002, proxy: { '/api': { target: 'http://127.0.0.1:5000' } } } }")
    fs.writeFileSync(path.join(web, '.env.local'), 'VITE_API_TARGET=http://127.0.0.1:5000\n')
    const found = targetSources(projectDir, { detectOutput: null })
    assert.equal(found.launchSettings, null, '没有后端工程就没有 launchSettings')
    assert.equal(found.targetJson, null)
    assert.equal(found.webDir, path.resolve(web))
    assert.match(found.vite, /port: 5002/)
    assert.deepEqual(found.dotenvs, ['VITE_API_TARGET=http://127.0.0.1:5000\n'])
    const withProject = targetSources(project.dir, { detectOutput: null })
    assert.match(withProject.launchSettings, /localhost:5000/, 'launchSettings 在后端工程目录的 Properties/ 下')
    assert.equal(withProject.targetJson, null)
    const other = path.join(projectDir, 'web-admin')
    fs.mkdirSync(other, { recursive: true })
    fs.writeFileSync(path.join(other, 'vite.config.mjs'), 'export default { server: { port: 5003 } }')
    const fromDetect = targetSources(projectDir, { detectOutput: { projectRoot: projectDir, layout: { web: 'web-admin' } } })
    assert.equal(fromDetect.webDir, path.resolve(other), '底座 layout.web 优先于自己找')
    assert.match(fromDetect.vite, /5003/)
    assert.deepEqual(fromDetect.dotenvs, [])
  } finally {
    bare.cleanup(); project.cleanup()
  }
})

// ---- 底座接线 ----

test('orchestratorPorts：env.ports 原样返回；起不了 / 解析不了 / 没有解决方案根 → []（后者不起底座）', async () => {
  assert.ok(e2eOrchestratorPath('/skills').endsWith(path.join('flow-test', 'scripts', 'e2e-orchestrator.mjs')))
  const ports = await orchestratorPorts('/skills', path.join('/proj', 'backend', 'Demo.Admin'), {
    captureImpl: async () => ({ ok: true, code: 0, stdout: JSON.stringify({ env: { ports: [{ name: '后端', port: 5001 }, { name: 'PostgreSQL', port: 5003 }] } }), stderr: '', timedOut: false }),
  })
  assert.deepEqual(ports, [{ name: '后端', port: 5001 }, { name: 'PostgreSQL', port: 5003 }])
  const deadOutput = await orchestratorPorts('/skills', path.join('/proj', 'backend', 'Demo.Admin'), { captureImpl: async () => DETECT_DEAD })
  assert.deepEqual(deadOutput, [])
  const broken = await orchestratorPorts('/skills', path.join('/proj', 'backend', 'Demo.Admin'), {
    captureImpl: async () => ({ ok: true, code: 0, stdout: '不是 JSON', stderr: '', timedOut: false }),
  })
  assert.deepEqual(broken, [])
  let calls = 0
  const none = await orchestratorPorts('/skills', null, { captureImpl: async () => { calls++; return DETECT_DEAD } })
  assert.deepEqual(none, [])
  assert.equal(calls, 0, '没有 Admin 解决方案根不起底座')
})

// ---- 速查 = CLI 契约（已实现的命令都要在 SKILL.md 编排器速查里；反向留待收尾任务）----

test('已实现的命令都出现在 SKILL.md 的编排器速查里', () => {
  const skill = fs.readFileSync(new URL('../SKILL.md', import.meta.url), 'utf8')
  for (const command of IMPLEMENTED_COMMANDS) assert.match(skill, new RegExp(`sec-orchestrator\\.mjs\\s+${command}\\s`))
})

// ---- detect：候选发现（与 target 共用）+ 工具探测，产出「能不能开始、缺什么」----

test('detect：没有可达的候选目标 → blocking 带原因，退出 2，stdout 附 code NO_TARGET', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    const r = await main(['detect', projectDir], { ...deps, fetch: async () => { throw new Error('ECONNREFUSED') } })
    assert.equal(r.code, 2); assert.match(JSON.parse(r.stdout).blocking.join(), /先把项目跑起来/)
    assert.equal(JSON.parse(r.stdout).code, 'NO_TARGET', '门拦类输出带 code（{ code, message, … } 契约）')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('detect：目标可达 → 退 0，候选带 tier，notes 提示会问什么与缺什么工具；不写 scope、不建运行目录', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    const r = await main(['detect', projectDir], deps)
    assert.equal(r.code, 0)
    const out = JSON.parse(r.stdout)
    assert.equal(out.shape, 'none')
    assert.equal(path.resolve(out.projectRoot), path.resolve(projectDir))
    assert.deepEqual(out.candidates, [
      { url: 'http://localhost:5000', source: 'launchSettings', frontend: false, alive: true, status: 200, tier: 'local' },
    ])
    assert.deepEqual(out.blocking, [])
    assert.equal(out.database.known, false, '占位连接串 → 库名读不到')
    assert.equal(out.tools.docker, 'daemon-down', 'depsFor 的假 capture 对 docker version 回非 0')
    assert.equal(out.tools.npm, 'missing')
    assert.ok(out.notes.some(note => note.includes('默认只读')), '库名读不到 → 默认只读的提醒')
    assert.ok(out.notes.some(note => note.includes('未安装')), '不可用的工具各一句')
    assert.ok(!out.notes.some(note => note.includes('两问')), '回环直连不用问授权两问')
    const runtimeRoot = runRoot(projectDir, { home: home.dir }).root
    assert.equal(fs.existsSync(runtimeRoot), false, 'detect 不建运行目录')
    assert.equal(fs.existsSync(path.join(runtimeRoot, 'sec', 'x', 'scope.json')), false, '不写 scope.json')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('detect：候选非回环 → tier remote、notes 提两问；blocking 列出探过的地址与来源', async () => {
  const project = makeProject({ serviceLaunchSettings: { profiles: { http: { applicationUrl: 'http://10.0.0.8:5000' } } } })
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    const r = await main(['detect', projectDir], deps)
    assert.equal(r.code, 0)
    const out = JSON.parse(r.stdout)
    assert.equal(out.candidates[0].tier, 'remote')
    assert.ok(out.notes.some(note => note.includes('两问')), '非回环 → 提醒跑 target 前要问两问')
    const dead = await main(['detect', projectDir], { ...deps, fetch: async () => ({ status: null }) })
    assert.equal(dead.code, 2)
    assert.match(JSON.parse(dead.stdout).blocking.join(''), /http:\/\/10\.0\.0\.8:5000（launchSettings）/)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- 顺手修（Task 6 复审留下的小项）----

test('target：给了 --url，Vite 提醒不再误报「未找到配置」；没有 Vite 配置时干脆不提', async () => {
  const withVite = makeProject()
  const bare = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const deps = depsFor(home.dir)
    writeVite(withVite.dir, 5002, 'http://127.0.0.1:5000')
    const r1 = await main(['target', withVite.dir, '--url', 'http://127.0.0.1:5000', '--run-id', 'u1'], deps)
    assert.equal(r1.code, 0)
    const notes1 = JSON.parse(r1.stdout).notes
    assert.ok(!notes1.some(note => note.includes('未找到管理后台前端的 Vite 配置')), '配置明明在，不该说未找到')
    assert.ok(notes1.some(note => note.includes('--url')), '换一种措辞说明 Vite 不在候选')
    const r2 = await main(['target', bare.dir, '--url', 'http://127.0.0.1:5000', '--run-id', 'u2'], deps)
    assert.equal(r2.code, 0)
    assert.ok(!JSON.parse(r2.stdout).notes.some(note => note.includes('Vite')), '没有 Vite 配置且给了 --url 就不提 Vite')
  } finally {
    withVite.cleanup(); bare.cleanup(); home.cleanup()
  }
})

test('target：PRODUCTION_REFUSED 的输出也带 notes（与 NOT_AUTHORIZED 对称）', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    writeVite(projectDir, 5002, 'http://127.0.0.1:5000')
    const auth = path.join(projectDir, 'auth-prod.json')
    fs.writeFileSync(auth, JSON.stringify({ authorized: true, environmentType: 'production' }))
    const r = await main(['target', projectDir, '--url', 'http://10.0.0.8:5000', '--authorization-file', auth, '--run-id', 'prod1'], deps)
    assert.equal(r.code, 2)
    const out = JSON.parse(r.stdout)
    assert.equal(out.code, 'PRODUCTION_REFUSED')
    assert.ok(Array.isArray(out.notes) && out.notes.length > 0, '被门拦也带 notes')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('target：死候选的端口被 node 占着——选中的是活的后端时，node 提醒不发', async () => {
  const project = makeProject({ serviceLaunchSettings: { profiles: { http: { applicationUrl: 'http://localhost:5000;http://localhost:5002' } } } })
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const deps = depsFor(home.dir)
    const fetch = async (url) => String(url).endsWith(':5000') ? alive(200) : dead()
    const r = await main(['target', projectDir, '--run-id', 'node2'], { ...deps, fetch, listPorts: async () => [{ port: 5000, process: 'Demo.APIService.exe' }, { port: 5002, process: 'node.exe' }] })
    assert.equal(r.code, 0)
    const out = JSON.parse(r.stdout)
    assert.equal(out.chosen.url, 'http://localhost:5000')
    assert.ok(!out.notes.some(note => note.includes('按前端 dev server 看待')), '死候选（:5002）的 node 端口不该触发提醒')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- probe 子命令：令牌由脚本持有、目标白名单、写闸、限速、审计脱敏 ----

const PROBE_PW = 'pw-probe-leak-9'
const PROBE_TOKEN = 'tok-probe-leak-7'

/** probe 的假 fetch：登录回令牌、其余回 JSON；calls 记录每一次调用（url 与 init） */
function probeFetch(calls, { loginStatus = 200, loginBody = null, status = 200, body = 'ok', fail = false } = {}) {
  return async (url, init) => {
    calls.push({ url: String(url), init })
    if (fail) throw new Error('目标不响应')
    if (String(url).includes('/public-login')) {
      return new Response(loginBody ?? JSON.stringify({ access_token: PROBE_TOKEN, must_change_password: false }), { status: loginStatus })
    }
    return new Response(body, { status, headers: { 'content-type': 'application/json', 'x-not-allowed': 'strip-me' } })
  }
}

/** probe 用例的公共准备：建项目、写凭据文件（可带自定义 loginPath）、跑 target 写 scope.json（授权文件可选）；
 * listPorts 传给 depsFor——目标端口不在监听清单里会被判成 remote（探测用例的假端口要与它对上） */
async function prepareProbeRun(homeDir, { runId, appsettings = {}, credentials = true, url = 'http://127.0.0.1:5000', authorizationFile = null, loginPath = null, listPorts = null } = {}) {
  const project = makeProject({ appsettings })
  const credsFile = path.join(project.dir, 'creds.json')
  const accounts = { A: { userName: 'user-a-probe', password: PROBE_PW }, B: { userName: 'user-b-probe', password: 'pw-b-probe' } }
  fs.writeFileSync(credsFile, JSON.stringify(loginPath === null ? { accounts } : { loginPath, accounts }))
  const args = ['target', project.dir, '--url', url, '--run-id', runId]
  if (credentials) args.push('--credentials-file', credsFile)
  if (authorizationFile !== null) args.push('--authorization-file', authorizationFile)
  const r = await main(args, listPorts === null ? depsFor(homeDir) : depsFor(homeDir, { listPorts }))
  assert.equal(r.code, 0, `target 准备应成功：${r.stdout}`)
  return { project, runDir: path.join(runDirOf(project.dir, homeDir), runId) }
}

test('parseArgs：probe 的必需选项与布尔开关', () => {
  assert.throws(() => parseArgs(['probe', '/p']), /USAGE/)
  assert.throws(() => parseArgs(['probe', '/p', '--run-id', 'r']), /USAGE/, '缺 --as --method --path')
  assert.throws(() => parseArgs(['probe', '/p', '--run-id', 'r', '--as', 'A']), /USAGE/)
  assert.throws(() => parseArgs(['probe', '/p', '--run-id', 'r', '--as', 'A', '--method', 'GET']), /USAGE/)
  const parsed = parseArgs(['probe', '/p', '--run-id', 'r', '--as', 'A', '--method', 'POST', '--path', '/x', '--created', '--read-only'])
  assert.equal(parsed.options.created, true)
  assert.equal(parsed.options.readOnly, true)
  assert.equal(parsed.options.maxBodyChars, undefined)
})

test('probe：只读模式 GET 带 --as——登录一次、退 0、输出只留白名单头；audit.jsonl 全文不含口令与令牌', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'pa1' })
  try {
    const calls = []
    const r = await main(['probe', project.dir, '--run-id', 'pa1', '--as', 'A', '--method', 'GET', '--path', '/api/manager/order/list'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 0, r.stdout)
    const out = JSON.parse(r.stdout)
    assert.equal(out.status, 200)
    assert.deepEqual(Object.keys(out.headers).sort(), ['content-type'], '输出头只留 content-type / content-length / server / location')
    assert.equal(out.body, 'ok')
    assert.equal(out.truncated, false)
    assert.ok(typeof out.durationMs === 'number' && out.durationMs >= 0)
    assert.ok(!r.stdout.includes(PROBE_PW) && !r.stdout.includes(PROBE_TOKEN), '输出不含口令与令牌')
    assert.equal(calls.length, 2, '登录一次 + 请求一次')
    assert.match(String(calls[0].init.body), /"user_name":"user-a-probe"/, '凭据由脚本从文件读出拼进登录体')
    assert.equal(calls[1].init.headers.authorization, `Bearer ${PROBE_TOKEN}`, '令牌由脚本拼进请求头')
    const auditText = fs.readFileSync(path.join(runDir, 'audit.jsonl'), 'utf8')
    assert.ok(!auditText.includes(PROBE_PW) && !auditText.includes(PROBE_TOKEN), 'audit.jsonl 全文不含口令与令牌')
    const lines = auditText.trim().split('\n').map(line => JSON.parse(line))
    assert.equal(lines.length, 2, '登录与请求各一条审计')
    assert.equal(lines[0].method, 'POST')
    assert.equal(lines[0].path, '/api/manager/auth/public-login')
    assert.match(lines[0].body, /"password":"\*\*\*"/, '登录体里的口令脱敏')
    assert.equal(lines[1].method, 'GET')
    assert.equal(lines[1].as, 'A')
    assert.equal(lines[1].readOnly, false)
    assert.equal(lines[1].status, 200)
    assert.ok(!('authorization' in lines[1].headers), '请求头里的令牌被去掉')
    assert.equal(fs.existsSync(path.join(runDir, 'created.json')), false, '没带 --created 不写 created.json')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('probe：--as A POST 登录路径——响应体出 stdout 前掩码（access_token / refresh_token / token / password → ***），stdout 不含令牌', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'pa6' })
  try {
    const calls = []
    const loginEcho = JSON.stringify({ access_token: PROBE_TOKEN, refresh_token: 'rft-leak-2', token: 'tkn-leak-3', password: 'pw-leak-4', keep: 'plain' })
    const r = await main(['probe', project.dir, '--run-id', 'pa6', '--as', 'A', '--method', 'POST', '--path', '/api/manager/auth/public-login'],
      { ...depsFor(home.dir), fetch: probeFetch(calls, { loginBody: loginEcho }), perSecond: 1000 })
    assert.equal(r.code, 0, r.stdout)
    const out = JSON.parse(r.stdout)
    assert.match(out.body, /"access_token":"\*\*\*"/, 'access_token 的值掩码')
    assert.match(out.body, /"refresh_token":"\*\*\*"/, 'refresh_token 的值掩码')
    assert.match(out.body, /"token":"\*\*\*"/, '裸 token 的值掩码')
    assert.match(out.body, /"password":"\*\*\*"/, 'password 的值掩码')
    assert.match(out.body, /"keep":"plain"/, '无关字段原样保留')
    assert.ok(!r.stdout.includes(PROBE_TOKEN) && !r.stdout.includes('rft-leak-2') && !r.stdout.includes('tkn-leak-3') && !r.stdout.includes('pw-leak-4'), 'stdout 不含任何令牌与口令')
    assert.equal(calls.length, 2, '登录一次 + 登录路径的探测请求一次')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('probe：只读模式非 GET 没带 --read-only → 退 2 MODE_INSUFFICIENT，一个包都不发、不留审计', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'pa2' })
  try {
    const calls = []
    const r = await main(['probe', project.dir, '--run-id', 'pa2', '--as', 'A', '--method', 'POST', '--path', '/api/manager/order/create'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 2)
    assert.equal(JSON.parse(r.stdout).code, 'MODE_INSUFFICIENT')
    assert.equal(calls.length, 0, '门先于一切外发请求')
    assert.equal(fs.existsSync(path.join(runDir, 'audit.jsonl')), false, '没有外发请求就没有审计')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('probe：只读模式非 GET 带 --read-only（声明只读语义）→ 退 0，审计记 readOnly=true', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'pa3' })
  try {
    const calls = []
    const r = await main(['probe', project.dir, '--run-id', 'pa3', '--as', 'A', '--method', 'POST', '--path', '/api/manager/order/list', '--read-only'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 0, r.stdout)
    const lines = fs.readFileSync(path.join(runDir, 'audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.equal(lines[0].readOnly, false, '登录请求不算只读语义')
    assert.equal(lines[1].readOnly, true, '声明随审计留痕')
    assert.equal(lines[1].method, 'POST')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('probe：生产只读下 --read-only 不生效——非 GET 退 2 MODE_INSUFFICIENT，不发包', async () => {
  const home = makeDir('sec-orch-home-')
  const auth = path.join(home.dir, 'auth-prod.json')
  fs.writeFileSync(auth, JSON.stringify({ authorized: true, environmentType: 'production', productionAcknowledged: true, statement: '测试用生产声明' }))
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'pa4', url: 'http://10.0.0.8:5000', authorizationFile: auth })
  try {
    assert.equal(readScope(runDir).mode, 'production-readonly')
    const calls = []
    const r = await main(['probe', project.dir, '--run-id', 'pa4', '--as', 'A', '--method', 'POST', '--path', '/api/manager/order/list', '--read-only'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 2)
    assert.equal(JSON.parse(r.stdout).code, 'MODE_INSUFFICIENT')
    assert.equal(calls.length, 0)
    assert.equal(fs.existsSync(path.join(runDir, 'audit.jsonl')), false)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('probe：生产只读下 --as 也拦在登录（登录尝试就是锁号风险）', async () => {
  const home = makeDir('sec-orch-home-')
  const auth = path.join(home.dir, 'auth-prod.json')
  fs.writeFileSync(auth, JSON.stringify({ authorized: true, environmentType: 'production', productionAcknowledged: true, statement: '测试用生产声明' }))
  const { project } = await prepareProbeRun(home.dir, { runId: 'pa5', url: 'http://10.0.0.8:5000', authorizationFile: auth })
  try {
    const calls = []
    const r = await main(['probe', project.dir, '--run-id', 'pa5', '--as', 'A', '--method', 'GET', '--path', '/api/manager/order/list'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 2)
    assert.equal(JSON.parse(r.stdout).code, 'MODE_INSUFFICIENT')
    assert.equal(calls.length, 0, '登录 POST 在生产只读下被拦，一个包都不发')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('probe：写模式 POST 带 --created——created.json 记 { method, path, at, id }；GET 带 --created 退 2 USAGE', async () => {
  const home = makeDir('sec-orch-home-')
  const testDb = { appsettings: { 'appsettings.json': JSON.stringify({ ConnectionString: 'Server=127.0.0.1;Database=thirdnet_e2e;User Id=<占位符>;Password=<占位符>;' }) } }
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'pw1', appsettings: testDb.appsettings })
  try {
    const calls = []
    const r = await main(['probe', project.dir, '--run-id', 'pw1', '--as', 'A', '--method', 'POST', '--path', '/api/manager/secobj/create', '--created'],
      { ...depsFor(home.dir), fetch: probeFetch(calls, { body: '{"data":{"id":42}}' }), perSecond: 1000 })
    assert.equal(r.code, 0, r.stdout)
    const created = JSON.parse(fs.readFileSync(path.join(runDir, 'created.json'), 'utf8'))
    assert.equal(created.length, 1)
    assert.equal(created[0].method, 'POST')
    assert.equal(created[0].path, '/api/manager/secobj/create')
    assert.match(created[0].at, /^20\d{2}-/, 'at 是 ISO 时间')
    const r2 = await main(['probe', project.dir, '--run-id', 'pw1', '--as', 'A', '--method', 'GET', '--path', '/api/manager/order/list', '--created'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r2.code, 2)
    assert.equal(JSON.parse(r2.stdout).code, 'USAGE')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('probe：--body-file 原样作请求体（POST 补 content-type）；文件不存在与 GET 带体都退 2 USAGE', async () => {
  const home = makeDir('sec-orch-home-')
  const { project } = await prepareProbeRun(home.dir, { runId: 'pb1' })
  try {
    const bodyFile = path.join(project.dir, 'body.json')
    fs.writeFileSync(bodyFile, '{"name":"SEC_probe_body"}')
    const calls = []
    const r = await main(['probe', project.dir, '--run-id', 'pb1', '--as', 'A', '--method', 'POST', '--path', '/api/manager/order/list', '--read-only', '--body-file', bodyFile],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 0, r.stdout)
    assert.equal(calls[1].init.body, '{"name":"SEC_probe_body"}', '文件内容原样作 body')
    assert.equal(calls[1].init.headers['content-type'], 'application/json', '带体的 POST 补 content-type')
    const r2 = await main(['probe', project.dir, '--run-id', 'pb1', '--as', 'A', '--method', 'POST', '--path', '/api/manager/order/list', '--read-only', '--body-file', path.join(project.dir, 'nope.json')],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r2.code, 2)
    assert.equal(JSON.parse(r2.stdout).code, 'USAGE')
    const r3 = await main(['probe', project.dir, '--run-id', 'pb1', '--as', 'A', '--method', 'GET', '--path', '/api/manager/order/list', '--body-file', bodyFile],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r3.code, 2, 'GET 不带请求体')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('probe：scope 没有凭据文件时 --as 退 2 USAGE；--as 名单外也 USAGE', async () => {
  const home = makeDir('sec-orch-home-')
  const { project } = await prepareProbeRun(home.dir, { runId: 'pc1', credentials: false })
  try {
    const calls = []
    const r = await main(['probe', project.dir, '--run-id', 'pc1', '--as', 'A', '--method', 'GET', '--path', '/api/manager/order/list'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 2)
    assert.equal(JSON.parse(r.stdout).code, 'USAGE')
    assert.match(JSON.parse(r.stdout).message, /没有凭据文件/)
    const r2 = await main(['probe', project.dir, '--run-id', 'pc1', '--as', 'Z', '--method', 'GET', '--path', '/api/manager/order/list'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r2.code, 2)
    assert.match(JSON.parse(r2.stdout).message, /A、B/)
    assert.equal(calls.length, 0, '用法错误不发包')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('probe：登录失败只试一次——退 2、信息只有状态码不带正文；审计仍记这条失败的请求', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'pd1' })
  try {
    const calls = []
    const r = await main(['probe', project.dir, '--run-id', 'pd1', '--as', 'A', '--method', 'GET', '--path', '/api/manager/order/list'],
      { ...depsFor(home.dir), fetch: probeFetch(calls, { loginStatus: 401, loginBody: '账号或口令不对的具体正文-leak-marker' }), perSecond: 1000 })
    assert.equal(r.code, 2)
    const out = JSON.parse(r.stdout)
    assert.equal(out.code, 'USAGE')
    assert.match(out.message, /HTTP 401/)
    assert.match(out.message, /不重试/)
    assert.ok(!out.message.includes('leak-marker'), '登录失败的信息不带响应正文')
    assert.ok(!r.stdout.includes(PROBE_PW), '输出不含口令')
    assert.equal(calls.length, 1, '登录只发一次（连续失败会锁号）')
    const lines = fs.readFileSync(path.join(runDir, 'audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.equal(lines.length, 1)
    assert.equal(lines[0].status, 401)
    assert.match(lines[0].body, /"password":"\*\*\*"/, '失败的登录体也脱敏')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('probe：目标不响应（fetch 抛错）→ 退 2，审计仍记一条 status=null 的请求', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'pe1' })
  try {
    const calls = []
    const r = await main(['probe', project.dir, '--run-id', 'pe1', '--as', 'A', '--method', 'GET', '--path', '/api/manager/order/list'],
      { ...depsFor(home.dir), fetch: probeFetch(calls, { fail: true }), perSecond: 1000 })
    assert.equal(r.code, 2)
    assert.match(JSON.parse(r.stdout).message, /意外失败/)
    const lines = fs.readFileSync(path.join(runDir, 'audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.equal(lines.length, 1)
    assert.equal(lines[0].status, null)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('probe：--max-body-chars 截断大响应；非法值退 2 USAGE；--path 带 origin 一律 USAGE', async () => {
  const home = makeDir('sec-orch-home-')
  const { project } = await prepareProbeRun(home.dir, { runId: 'pf1' })
  try {
    const calls = []
    const r = await main(['probe', project.dir, '--run-id', 'pf1', '--as', 'A', '--method', 'GET', '--path', '/api/manager/order/list', '--max-body-chars', '2'],
      { ...depsFor(home.dir), fetch: probeFetch(calls, { body: 'x'.repeat(50) }), perSecond: 1000 })
    assert.equal(r.code, 0, r.stdout)
    const out = JSON.parse(r.stdout)
    assert.equal(out.body, 'xx')
    assert.equal(out.truncated, true)
    const r2 = await main(['probe', project.dir, '--run-id', 'pf1', '--as', 'A', '--method', 'GET', '--path', '/api/manager/order/list', '--max-body-chars', 'abc'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r2.code, 2)
    assert.equal(JSON.parse(r2.stdout).code, 'USAGE')
    const r3 = await main(['probe', project.dir, '--run-id', 'pf1', '--as', 'A', '--method', 'GET', '--path', 'http://10.0.0.9/x'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r3.code, 2, '路径必须以 / 开头——origin 由本轮 scope 决定')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('probe：--path 被 Git Bash 的 MSYS 路径转换改写（盘符形态 / 含 Git/）→ USAGE 带改写说明与 MSYS_NO_PATHCONV=1 提示', async () => {
  const home = makeDir('sec-orch-home-')
  const { project } = await prepareProbeRun(home.dir, { runId: 'pm1' })
  try {
    const calls = []
    // 真机现象：Git Bash 里 --path /api/... 被改写成 <Git 安装路径>/api/...，报 USAGE 时要告诉使用者怎么解
    const r = await main(['probe', project.dir, '--run-id', 'pm1', '--as', 'A', '--method', 'GET', '--path', 'C:/Program Files/Git/api/manager/order/list'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 2)
    const out = JSON.parse(r.stdout)
    assert.equal(out.code, 'USAGE')
    assert.match(out.message, /--path 必须是以 \/ 开头的相对路径/)
    assert.match(out.message, /参数被 Git Bash 的 MSYS 路径转换改写了：命令前加 MSYS_NO_PATHCONV=1 再跑/)
    const r2 = await main(['probe', project.dir, '--run-id', 'pm1', '--as', 'A', '--method', 'GET', '--path', 'Git/api/manager/order/list'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r2.code, 2)
    assert.match(JSON.parse(r2.stdout).message, /MSYS_NO_PATHCONV=1/, '含 Git/ 的形态同样提示')
    const r3 = await main(['probe', project.dir, '--run-id', 'pm1', '--as', 'A', '--method', 'GET', '--path', '/api/manager/order/list'],
      { ...depsFor(home.dir), fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r3.code, 0, r3.stdout, '正常的 / 开头路径不受影响')
    assert.equal(JSON.parse(r3.stdout).createdNote, undefined, '非 --created 请求没有 createdNote 字段')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- 修正轮 1：--created 记录对象 ID、need 按凭据文件的 loginPath 算 ----

test('probe：--created 从创建响应取对象 ID——{"data":{"id":42}} → 42；{"ok":true} → null；不是 JSON → null', () => {
  // 单元级：候选顺序（id → data.id → 标量 data）、键名不分大小写、类型过滤（字符串与数字才记）
  assert.equal(extractCreatedId('{"data":{"id":42}}'), 42)
  assert.equal(extractCreatedId('{"id":"SEC_1"}'), 'SEC_1')
  assert.equal(extractCreatedId('{"Data":{"ID":"SEC_2"}}'), 'SEC_2', '键名不分大小写')
  assert.equal(extractCreatedId('{"data":"SEC_3"}'), 'SEC_3', 'data 是标量时取 data')
  assert.equal(extractCreatedId('{"id":true,"data":7}'), 7, '布尔不算 ID，跳到下一个候选')
  assert.equal(extractCreatedId('{"ok":true}'), null)
  assert.equal(extractCreatedId('{"id":true}'), null, '布尔不算 ID')
  assert.equal(extractCreatedId('[1,2]'), null, '顶层不是对象')
  assert.equal(extractCreatedId('不是 JSON'), null)
})

test('probe：--created 落盘的条目带 id——只在创建成功（2xx 且取到非空对象 ID）时记', async () => {
  const home = makeDir('sec-orch-home-')
  try {
    const testDb = { appsettings: { 'appsettings.json': JSON.stringify({ ConnectionString: 'Server=127.0.0.1;Database=thirdnet_e2e;User Id=<占位符>;Password=<占位符>;' }) } }
    const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'pi1', appsettings: testDb.appsettings })
    try {
      const calls = []
      const r = await main(['probe', project.dir, '--run-id', 'pi1', '--as', 'A', '--method', 'POST', '--path', '/api/manager/secobj/create', '--created'],
        { ...depsFor(home.dir), fetch: probeFetch(calls, { body: '{"data":{"id":42}}' }), perSecond: 1000 })
      assert.equal(r.code, 0, r.stdout)
      const created = JSON.parse(fs.readFileSync(path.join(runDir, 'created.json'), 'utf8'))
      assert.equal(created[0].id, 42, '2xx 且取到 ID → 记对象 ID')
      assert.equal(created[0].method, 'POST')
      assert.match(created[0].at, /^20\d{2}-/, 'at 是 ISO 时间')
      assert.ok(!JSON.stringify(created).includes('{"data":{"id":42}}'), '响应正文本身不落盘，只留对象 ID')
      assert.equal(JSON.parse(r.stdout).createdNote, undefined, '记了就不加提示行')
    } finally {
      project.cleanup()
    }
  } finally {
    home.cleanup()
  }
})

test('probe：--created 创建未成功不记 created.json——4xx 输出「创建未成功（HTTP 400）」；2xx 取不到 ID 同样不记并输出提示行', async () => {
  const home = makeDir('sec-orch-home-')
  const projects = []
  try {
    const testDb = { appsettings: { 'appsettings.json': JSON.stringify({ ConnectionString: 'Server=127.0.0.1;Database=thirdnet_e2e;User Id=<占位符>;Password=<占位符>;' }) } }
    for (const [runId, fetchOpts, notePattern] of [
      ['pi2', { status: 400, body: '{"message":"参数无效"}' }, /创建未成功（HTTP 400），未记入 created\.json/],
      ['pi3', { body: '{"ok":true}' }, /创建响应里取不到对象 ID（HTTP 200），未记入 created\.json/],
      ['pi4', { body: '不是 JSON' }, /创建响应里取不到对象 ID（HTTP 200），未记入 created\.json/],
    ]) {
      const { project, runDir } = await prepareProbeRun(home.dir, { runId, appsettings: testDb.appsettings })
      projects.push(project)
      const calls = []
      const r = await main(['probe', project.dir, '--run-id', runId, '--as', 'A', '--method', 'POST', '--path', '/api/manager/secobj/create', '--created'],
        { ...depsFor(home.dir), fetch: probeFetch(calls, fetchOpts), perSecond: 1000 })
      assert.equal(r.code, 0, r.stdout)
      assert.equal(fs.existsSync(path.join(runDir, 'created.json')), false, `HTTP ${fetchOpts.status ?? 200} + ${fetchOpts.body} → 不写 created.json`)
      assert.match(String(JSON.parse(r.stdout).createdNote), notePattern, '输出里写明为什么没记')
    }
  } finally {
    for (const project of projects) project.cleanup()
    home.cleanup()
  }
})

test('probe：凭据文件的自定义 loginPath 参与 need 计算——只读模式 POST 登录路径不用 --read-only 就放行', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'pg1', loginPath: '/api/auth/login' })
  try {
    const calls = []
    const fetch = async (url, init) => {
      calls.push({ url: String(url), init })
      if (String(url).includes('/api/auth/login')) return new Response(JSON.stringify({ access_token: 'tok-custom' }), { status: 200 })
      return new Response('ok', { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const r = await main(['probe', project.dir, '--run-id', 'pg1', '--as', 'A', '--method', 'POST', '--path', '/api/auth/login'],
      { ...depsFor(home.dir), fetch, perSecond: 1000 })
    assert.equal(r.code, 0, r.stdout)
    assert.equal(calls.length, 2, '登录一次 + 请求一次')
    const lines = fs.readFileSync(path.join(runDir, 'audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.equal(lines[0].path, '/api/auth/login', '登录走凭据文件的 loginPath')
    assert.equal(lines[1].path, '/api/auth/login')
    assert.equal(lines[1].readOnly, false, '登录路径不需要 --read-only 声明')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- baseline 子命令（Task 9）：简报用例逐字保留 ----

test('makeSender：超时抛错，由 executeBaseline 记未执行', async () => {
  const send = makeSender({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' } }, fetchImpl: async () => { throw new Error('timeout') }, timeoutMs: 10, limiter: { wait: async () => {} }, audit: [], tokenOf: () => null })
  await assert.rejects(() => send({ method: 'GET', path: '/' }))
})

test('executeBaseline：请求失败进 notDone，不记通过', async () => {
  const plan = [{ id: 'B02', requests: [{ method: 'OPTIONS', path: '/' }] }]
  const r = await executeBaseline(plan, { send: async () => { throw new Error('ECONNREFUSED') }, scope: { target: { tier: 'local' } }, environment: 'Development' })
  assert.equal(r.findings.length, 0); assert.equal(r.notDone[0].id, 'B02'); assert.match(r.notDone[0].reason, /ECONNREFUSED/)
})

test('executeBaseline：没有请求的探针进 notDone，不记通过', async () => {
  const r = await executeBaseline([{ id: 'B05', requests: [], note: '没有只读语义的端点可选' }], { send: async () => { throw new Error('不该发') }, scope: { target: { tier: 'local' }, mode: 'readonly' }, environment: 'Development' })
  assert.equal(r.findings.length, 0); assert.equal(r.notDone[0].id, 'B05'); assert.match(r.notDone[0].reason, /只读语义/)
})

test('baseline：scope 不存在 → 退出 2 且不发请求', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    let calls = 0
    const r = await main(['baseline', projectDir, '--run-id', 'nope'], { ...depsFor(home.dir), fetch: async () => { calls++; return new Response('{}') } })
    assert.equal(r.code, 2); assert.equal(calls, 0); assert.equal(JSON.parse(r.stdout).code, 'SCOPE_MISSING')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- makeSender 契约：令牌只在进程内、不经 guardWrite、白名单先于一切外发 ----

test('makeSender：auth 换 Bearer 头、tampered 只改载荷段不动签名；follow 与无 auth 不带凭据；query URL 编码；审计脱敏；manual 重定向', async () => {
  const calls = []
  const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhLW1hbmFnZXIifQ.c2lnbmF0dXJlLXNpZ25hdHVyZQ'
  const fetchImpl = async (url, init) => { calls.push({ url: String(url), init }); return new Response('ok', { status: 200, headers: { 'content-type': 'application/json' } }) }
  const audit = []
  const send = makeSender({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' } }, fetchImpl, timeoutMs: 500, limiter: { wait: async () => {} }, audit, tokenOf: alias => (alias === 'A' ? token : null) })
  await send({ method: 'GET', path: '/api/manager/auth/info', auth: 'A', label: 'current' })
  assert.equal(calls[0].init.headers.authorization, `Bearer ${token}`, 'auth A → 甲的真令牌')
  assert.equal(calls[0].init.redirect, 'manual', '一律 manual 重定向')
  await send({ method: 'GET', path: '/api/manager/auth/info', auth: 'tampered:A' })
  const [head1, payload1, sign1] = token.split('.')
  const [head2, payload2, sign2] = calls[1].init.headers.authorization.slice('Bearer '.length).split('.')
  assert.equal(head2, head1); assert.notEqual(payload2, payload1, '载荷段改掉了 1–2 个字符'); assert.equal(sign2, sign1, '签名不动')
  assert.match(payload2, /^[A-Za-z0-9_-]+$/, '载荷段保持 base64url 字符集')
  await send({ method: 'GET', path: '/api/manager/order/list', query: '{"a":' })
  assert.ok(calls[2].url.endsWith('/api/manager/order/list?%7B%22a%22%3A'), 'query URL 编码后追加')
  await send({ method: 'GET', path: '/x', label: 'follow' })
  assert.equal(calls[3].init.headers.authorization, undefined, 'follow 是裸 GET 不带凭据')
  await send({ method: 'POST', path: '/api/x', body: '{"password":"pw-base-1"}', headers: { 'content-type': 'application/json' } })
  const entry = audit[audit.length - 1]
  assert.ok(!('authorization' in entry.headers), 'Authorization 头整个去掉')
  assert.match(entry.body, /"password":"\*\*\*"/, '审计里的体已脱敏')
  assert.equal(entry.status, 200)
  assert.ok(!JSON.stringify(entry).includes('pw-base-1'), '口令不进审计')
  assert.ok(!('responseBody' in entry) && !('bodyText' in entry), '响应体不进审计')
})

test('makeSender：没有账号抛 SEC_NO_TOKEN；同主机换 scheme 的 absoluteUrl 按它发、别的主机拒发；ECONNREFUSED 从 cause.code 取', async () => {
  const calls = []
  const fetchImpl = async url => { calls.push(String(url)); return new Response('ok', { status: 200 }) }
  const refusing = async url => {
    if (String(url).includes('/refuse-me')) throw new Error('fetch failed', { cause: { code: 'ECONNREFUSED' } })
    return fetchImpl(url)
  }
  const send = makeSender({ baseUrl: 'http://127.0.0.1:5000', scope: { target: { url: 'http://127.0.0.1:5000' } }, fetchImpl: refusing, timeoutMs: 500, limiter: { wait: async () => {} }, audit: [], tokenOf: () => null })
  await assert.rejects(() => send({ method: 'GET', path: '/', auth: 'A' }), error => error.code === 'SEC_NO_TOKEN')
  await assert.rejects(() => send({ method: 'GET', path: '/', auth: 'tampered:A' }), error => error.code === 'SEC_NO_TOKEN')
  assert.equal(calls.length, 0, '没有令牌就不发包')
  await assert.rejects(() => send({ method: 'GET', path: '/refuse-me' }), error => error.code === 'ECONNREFUSED')
  await assert.rejects(() => send({ method: 'GET', path: '/', absoluteUrl: 'http://10.0.0.9:5000/x' }), error => error.code === 'TARGET_NOT_ALLOWED', '别的主机拒发')
  assert.equal(calls.length, 0, '白名单外的 absoluteUrl 不发包')
  const httpsSend = makeSender({ baseUrl: 'https://10.0.0.5:5002', scope: { target: { url: 'https://10.0.0.5:5002' } }, fetchImpl, timeoutMs: 500, limiter: { wait: async () => {} }, audit: [], tokenOf: () => null })
  await httpsSend({ method: 'GET', path: '/', absoluteUrl: 'http://10.0.0.5:5002/', label: 'http' })
  assert.ok(calls.includes('http://10.0.0.5:5002/'), 'B08 的同主机换 scheme 入口按它发（origin 不同但同主机）')
  await assert.rejects(() => httpsSend({ method: 'GET', path: '/', absoluteUrl: 'http://10.0.0.6:5002/' }), error => error.code === 'TARGET_NOT_ALLOWED')
  await assert.rejects(() => send({ method: 'GET', path: '/', absoluteUrl: 'http://127.0.0.1:5000@10.0.0.9/' }), error => error.code === 'TARGET_NOT_ALLOWED', 'userinfo 伪装不了——host 是 10.0.0.9 不是本轮目标')
  await send({ method: 'GET', path: '/', absoluteUrl: 'http://x@127.0.0.1:5000/' })
  assert.ok(calls.includes('http://x@127.0.0.1:5000/'), 'userinfo 在前但 host 是本轮目标——不被白名单拦')
})

/** 本地 node:http 服务：TRACE 按 handler 回、其余按 defaultResponder；listen(0) 取临时端口 */
async function startLocalHttpServer(handler) {
  const server = http.createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}`
  const close = () => {
    server.closeAllConnections?.()
    server.closeIdleConnections?.()
    server.close()
  }
  return { server, url, close }
}

test('makeSender：TRACE 走 node:http 原始请求——200 与标记回显进 bodyText、审计同记；连接被拒与超时的错误归类同 fetch 路径', async () => {
  const { url, close } = await startLocalHttpServer((req, res) => {
    if (req.url === '/hold') return                       // 收到但不回——给超时用
    if (req.method === 'TRACE') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(JSON.stringify(req.headers)) }
    res.writeHead(200, { allow: 'GET, HEAD, OPTIONS' }); res.end()
  })
  try {
    const audit = []
    const send = makeSender({ baseUrl: url, scope: { target: { url } }, timeoutMs: 5000, limiter: { wait: async () => {} }, audit, tokenOf: () => null })
    const trace = await send({ method: 'TRACE', path: '/', headers: { 'X-SEC-Marker': 'sec-marker-1' } })
    assert.equal(trace.status, 200, 'fetch 禁发的 TRACE 经原始请求发得出去')
    assert.ok(trace.bodyText.includes('sec-marker-1'), '正文回显了请求头里的标记（judgeHttpMethods 判回显的依据）')
    assert.ok(audit.some(entry => entry.method === 'TRACE' && entry.path === '/' && entry.status === 200), '审计照记这条原始请求')
    const closed = await startLocalHttpServer(() => {})
    closed.close()
    const refused = makeSender({ baseUrl: closed.url, scope: { target: { url: closed.url } }, timeoutMs: 5000, limiter: { wait: async () => {} }, audit: [], tokenOf: () => null })
    await assert.rejects(() => refused({ method: 'TRACE', path: '/' }), error => error.code === 'ECONNREFUSED', '连接被拒带出 code')
    const { url: holdUrl, close: holdClose } = await startLocalHttpServer((req, res) => {
      if (req.url === '/hold') return
      res.writeHead(200); res.end()
    })
    try {
      const holdSend = makeSender({ baseUrl: holdUrl, scope: { target: { url: holdUrl } }, timeoutMs: 60, limiter: { wait: async () => {} }, audit: [], tokenOf: () => null })
      await assert.rejects(() => holdSend({ method: 'TRACE', path: '/hold' }), undefined, '超时到点 destroy 并抛错')
    } finally {
      holdClose()
    }
  } finally {
    close()
  }
})

// ---- baseline 集成：账号、令牌不落盘、只读端点、coverage、重跑幂等 ----

/** baseline 的假 fetch：登录路径回令牌、其余回带安全头的 401（默认不构成任何发现）；calls 记录每次调用 */
function baselineFetch(calls, { loginStatus = 200, loginBody = JSON.stringify({ access_token: 'T0K' }), status = 401, body = '需要登录', headers = {} } = {}) {
  const secure = { 'content-type': 'application/json', 'x-content-type-options': 'nosniff', server: 'Kestrel', ...headers }
  return async (url, init) => {
    calls.push({ url: String(url), init })
    if (String(url).includes('/public-login')) return new Response(loginBody, { status: loginStatus, headers: { 'content-type': 'application/json' } })
    return new Response(body, { status, headers: secure })
  }
}

/** baseline 用例的公共准备：prepareProbeRun + 混合端点表（只读 list 在前——create / refresh-all 不该被打到）；
 * listPorts 原样传给 prepareProbeRun（本地真服务的用例要把服务端口写进监听清单，否则被判 remote） */
async function prepareBaselineRun(homeDir, { runId, endpoints = null, credentials = true, url = 'http://127.0.0.1:5000', authorizationFile = null, listPorts = null } = {}) {
  const rows = endpoints ?? [
    { domain: 'api', method: 'GET', path: '/api/manager/order/list', kind: 'permission', probe: { expect: 200 } },
    { domain: 'api', method: 'POST', path: '/api/manager/order/create', kind: 'permission', probe: { expect: 400, body: {} } },
    { domain: 'sys', method: 'POST', path: '/api/manager/cache/refresh-all', kind: 'permission', probe: { expect: 200 }, destructive: true },
    { domain: 'api', method: 'GET', path: '/api/manager/order/public', kind: 'anonymous', probe: { expect: 200 } },
  ]
  const { project, runDir } = await prepareProbeRun(homeDir, { runId, credentials, url, authorizationFile, listPorts })
  const endpointsFile = path.join(project.dir, 'endpoints.json')
  fs.writeFileSync(endpointsFile, JSON.stringify(rows))
  return { project, runDir, endpointsFile }
}

/** B02 集成用例的 deps：fetch 用真的（回包前记 calls——OPTIONS 与其余探针照走 fetch）；TRACE 走真原始传输
 * （显式传 rawHttpRequest，盖掉 depsFor 默认的假 rawRequest） */
function b02Deps(homeDir, calls) {
  return { ...depsFor(homeDir), fetch: async (url, init) => { calls.push({ url: String(url), init }); return fetch(url, init) }, rawRequest: rawHttpRequest, perSecond: 1000 }
}

test('baseline：B02 的 TRACE 经 node:http 原始请求打到真服务——200 且回显标记 → 记发现（需部署后复核）、coverage done、OPTIONS 照走 fetch', async () => {
  const home = makeDir('sec-orch-home-')
  const seenTraceHeaders = []
  const { url, close } = await startLocalHttpServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(200, { allow: 'GET, HEAD, OPTIONS' }); return res.end() }
    if (req.method === 'TRACE') { seenTraceHeaders.push(req.headers); res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(JSON.stringify(req.headers)) }
    // 401 带齐安全头（CSP / XFO / Referrer-Policy / nosniff）——B01 不产生发现也不产生建议，别混进 B02 的断言
    res.writeHead(401, { 'content-type': 'application/json', 'x-content-type-options': 'nosniff', 'content-security-policy': "frame-ancestors 'none'", 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' })
    res.end('{"message":"需要登录"}')
  })
  try {
    const { port } = new URL(url)
    const { project, runDir, endpointsFile } = await prepareBaselineRun(home.dir, { runId: 'b02h', credentials: false, url, listPorts: async () => [{ port: Number(port), process: 'Demo.APIService.exe' }] })
    try {
      const calls = []
      const r = await main(['baseline', project.dir, '--run-id', 'b02h', '--endpoints-file', endpointsFile], b02Deps(home.dir, calls))
      assert.equal(r.code, 1, r.stdout)
      const data = JSON.parse(fs.readFileSync(path.join(runDir, 'baseline.json'), 'utf8'))
      assert.equal(data.findings.length, 1, `只有 B02 命中一条发现（其余探针的 401 不构成发现）：${JSON.stringify(data.findings.map(f => f.type))}`)
      const b02 = data.findings[0]
      assert.match(b02.id, /-B02$/)
      assert.equal(b02.type, 'trace-enabled')
      assert.equal(b02.endpoint, 'TRACE /')
      assert.equal(b02.status, 'finding')
      assert.equal(b02.needsDeployRecheck, true, '直连测得的 TRACE 可用带网关注与需部署后复核')
      assert.match(b02.evidence.response, /TRACE 200/)
      assert.ok(seenTraceHeaders.length === 1 && seenTraceHeaders[0]['x-sec-marker'] !== undefined, '标记头经原始请求真的到了服务')
      assert.ok(data.notDone.length > 0 && data.notDone.every(entry => entry.id === 'B06' || entry.id === 'B07'), '无凭据的带令牌子项照旧未执行')
      const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
      const row = coverage.find(entry => entry.id === 'B02')
      assert.equal(row.status, 'done')
      assert.match(row.note, /计划 2 个请求/); assert.match(row.note, /发现 1 条/)
      assert.ok(calls.some(call => call.init.method === 'OPTIONS'), 'OPTIONS 照走 fetch')
      assert.ok(!calls.some(call => call.init.method === 'TRACE'), 'TRACE 不走 fetch（undici 禁发——真机会报 method unsupported）')
      const audit = fs.readFileSync(path.join(runDir, 'audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
      assert.ok(audit.some(entry => entry.method === 'TRACE' && entry.status === 200), 'TRACE 的原始请求也落审计')
    } finally {
      project.cleanup()
    }
  } finally {
    home.cleanup(); close()
  }
})

test('baseline：B02 的 TRACE 被真服务 405 拒、OPTIONS 的 Allow 列了 TRACE → 记加固建议不记发现，coverage done', async () => {
  const home = makeDir('sec-orch-home-')
  const { url, close } = await startLocalHttpServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(200, { allow: 'GET, HEAD, TRACE' }); return res.end() }
    if (req.method === 'TRACE') { res.writeHead(405, { 'content-type': 'text/plain' }); return res.end('Method Not Allowed') }
    // 401 带齐安全头（CSP / XFO / Referrer-Policy / nosniff）——B01 不产生发现也不产生建议，别混进 B02 的断言
    res.writeHead(401, { 'content-type': 'application/json', 'x-content-type-options': 'nosniff', 'content-security-policy': "frame-ancestors 'none'", 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' })
    res.end('{"message":"需要登录"}')
  })
  try {
    const { port } = new URL(url)
    const { project, runDir, endpointsFile } = await prepareBaselineRun(home.dir, { runId: 'b02r', credentials: false, url, listPorts: async () => [{ port: Number(port), process: 'Demo.APIService.exe' }] })
    try {
      const calls = []
      const r = await main(['baseline', project.dir, '--run-id', 'b02r', '--endpoints-file', endpointsFile], b02Deps(home.dir, calls))
      assert.equal(r.code, 1, r.stdout)
      const data = JSON.parse(fs.readFileSync(path.join(runDir, 'baseline.json'), 'utf8'))
      assert.equal(data.findings.length, 0, '被拒不记发现')
      assert.equal(data.advice.length, 1)
      assert.equal(data.advice[0].id, 'B02')
      assert.match(data.advice[0].advice, /Allow 里列了 TRACE 但实际被拒/)
      const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
      const row = coverage.find(entry => entry.id === 'B02')
      assert.equal(row.status, 'done')
      assert.match(row.note, /发现 0 条/); assert.match(row.note, /加固建议 1 条/)
      const audit = fs.readFileSync(path.join(runDir, 'audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
      assert.ok(audit.some(entry => entry.method === 'TRACE' && entry.status === 405), '被拒的原始请求同样落审计')
    } finally {
      project.cleanup()
    }
  } finally {
    home.cleanup(); close()
  }
})

test('baseline：没有凭据文件——B06 变体 2 与 B07 带令牌子项记未执行（原因含「没有账号」），其余探针照发；有未执行退 1', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir, endpointsFile } = await prepareBaselineRun(home.dir, { runId: 'bn1', credentials: false })
  try {
    const calls = []
    const traceCalls = []
    const r = await main(['baseline', project.dir, '--run-id', 'bn1', '--endpoints-file', endpointsFile],
      { ...depsFor(home.dir), fetch: baselineFetch(calls), rawRequest: async (url, init) => { traceCalls.push({ url: String(url), init }); return { status: 405, headers: {}, bodyText: '' } }, perSecond: 1000 })
    assert.equal(r.code, 1, '有未执行 → 1（退出码契约「完成但有发现或未执行」）')
    const data = JSON.parse(fs.readFileSync(path.join(runDir, 'baseline.json'), 'utf8'))
    const b06 = data.notDone.filter(entry => entry.id === 'B06')
    const b07 = data.notDone.filter(entry => entry.id === 'B07')
    assert.ok(b06.some(entry => /没有账号/.test(entry.reason) && /变体 2/.test(entry.reason)), 'B06 变体 2 记未执行')
    assert.equal(b06.filter(entry => !/变体 2/.test(entry.reason)).length, 0, 'B06 其它变体照发、不记未执行')
    assert.equal(b07.length, 4, '登录 / 当前用户 / 列表 / 详情四个带凭据子项都记未执行')
    assert.ok(b07.every(entry => /没有账号/.test(entry.reason)))
    const urls = calls.map(call => call.url)
    assert.ok(urls.some(url => url.includes('/api/manager/order/list')), 'B01 / B03 / B05 / B06 照发（打到只读列表端点）')
    assert.ok(urls.some(url => url.includes('/health')), 'B04 照发')
    assert.ok(traceCalls.some(call => call.init.method === 'TRACE'), 'B02 的 TRACE 照发（走原始请求传输）')
    assert.ok(!calls.some(call => call.init.method === 'TRACE'), 'TRACE 不走 fetch（undici 禁发）')
    assert.ok(calls.some(call => call.init.method === 'OPTIONS'), 'B02 的 OPTIONS 照走 fetch')
    assert.ok(!urls.some(url => url.includes('refresh-all')), 'destructive 端点不发')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('baseline：有凭据文件（登录回 T0K 令牌）——运行目录任何文件与 stdout 都不含令牌', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir, endpointsFile } = await prepareBaselineRun(home.dir, { runId: 'bn2' })
  try {
    const calls = []
    const r = await main(['baseline', project.dir, '--run-id', 'bn2', '--endpoints-file', endpointsFile], { ...depsFor(home.dir), fetch: baselineFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 0, r.stdout)
    assert.ok(!r.stdout.includes('T0K'), 'stdout 不含令牌')
    const files = fs.readdirSync(runDir)
    assert.ok(files.includes('baseline.json') && files.includes('baseline.md') && files.includes('audit.jsonl') && files.includes('coverage.json') && files.includes('findings.json'), '产物都在')
    for (const name of files) {
      assert.ok(!fs.readFileSync(path.join(runDir, name), 'utf8').includes('T0K'), `${name} 不含令牌`)
    }
    const bn2Data = JSON.parse(fs.readFileSync(path.join(runDir, 'baseline.json'), 'utf8'))
    assert.equal(bn2Data.findings.length, 0, '夹具不构成发现')
    assert.equal(bn2Data.notDone.length, 0, '凭据齐全 → 无未执行')
    assert.equal(r.code, 0, '无未执行、零命中 → 0（与 bn1 的「有未执行 → 1」成对照）')
    const lines = fs.readFileSync(path.join(runDir, 'audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.ok(lines.some(line => line.path === '/api/manager/auth/public-login' && line.status === 200), '登录请求记了一条审计')
    const withToken = calls.filter(call => typeof call.init.headers?.authorization === 'string' && call.init.headers.authorization.startsWith('Bearer '))
    assert.ok(withToken.some(call => call.init.headers.authorization === 'Bearer T0K'), 'auth A 带真令牌发出（只在进程内拼进头）')
    assert.ok(withToken.some(call => call.init.headers.authorization !== 'Bearer T0K'), '变体 2 带篡改载荷的令牌发出')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('baseline：只读模式 + 混合端点表——请求只落在只读语义端点；coverage 行带 id、B08 对回环目标记 n/a', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir, endpointsFile } = await prepareBaselineRun(home.dir, { runId: 'bn3' })
  try {
    const calls = []
    const r = await main(['baseline', project.dir, '--run-id', 'bn3', '--endpoints-file', endpointsFile], { ...depsFor(home.dir), fetch: baselineFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 0, r.stdout)
    assert.equal(readScope(runDir).mode, 'readonly', '本用例的只读前提——模式计算变了这里先红')
    const sentPaths = calls.map(call => new URL(call.url).pathname)
    assert.ok(sentPaths.includes('/api/manager/order/list'), '只读语义端点被打到')
    assert.ok(!sentPaths.includes('/api/manager/order/create'), '写端点不发')
    assert.ok(!sentPaths.includes('/api/manager/cache/refresh-all'), 'destructive 端点不发')
    const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    assert.ok(coverage.every(row => typeof row.id === 'string' && row.by === 'baseline'), '基线行都带 id 与 by')
    assert.deepEqual(coverage.map(row => row.id).sort(), ['B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08'])
    const b08 = coverage.find(row => row.id === 'B08')
    assert.equal(b08.status, 'n/a'); assert.match(b08.note, /回环/)
    assert.equal(coverage.find(row => row.id === 'B01').area, 'A05')
    assert.equal(coverage.find(row => row.id === 'B06').area, 'A01')
    assert.equal(coverage.find(row => row.id === 'B07').area, 'A02')
    assert.equal(coverage.find(row => row.id === 'B06').status, 'done')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('baseline：重跑幂等——findings.json 的 baseline 条目整组替换不翻倍，其它来源的条目不动', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir, endpointsFile } = await prepareBaselineRun(home.dir, { runId: 'bn4' })
  try {
    fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify([
      { id: 'AI-1', source: 'ai', type: 'sqli', category: 'A03', title: 'AI 候选', endpoint: 'POST /api/x', evidence: { request: 'x', response: 'y' }, proposedSeverity: 'Critical', verified: false, status: 'unconfirmed' },
      { id: 'SEC-old-B01', source: 'baseline', type: 'missing-header', category: 'A05', title: '上一轮的旧条目', endpoint: 'GET /old', evidence: { request: 'x', response: 'y' }, proposedSeverity: 'Minor', verified: true, status: 'finding' },
    ], null, 2))
    const args = ['baseline', project.dir, '--run-id', 'bn4', '--endpoints-file', endpointsFile]
    // 无 nosniff + Server 带版本号 → B01 每个响应各出一条缺头与版本披露
    const leakHeaders = { 'content-type': 'application/json', server: 'Kestrel/12.1' }
    const r1 = await main(args, { ...depsFor(home.dir), fetch: baselineFetch([], { headers: leakHeaders }), perSecond: 1000 })
    assert.equal(r1.code, 1, '有发现退 1')
    const after1 = JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8'))
    const baseline1 = after1.filter(entry => entry.source === 'baseline')
    assert.ok(baseline1.length >= 2, '本轮基线发现已并入')
    assert.ok(after1.every(entry => entry.id !== 'SEC-old-B01'), '旧的 baseline 条目被整组替换')
    const r2 = await main(args, { ...depsFor(home.dir), fetch: baselineFetch([], { headers: leakHeaders }), perSecond: 1000 })
    assert.equal(r2.code, 1)
    const after2 = JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8'))
    assert.deepEqual(after2.filter(entry => entry.source === 'baseline').map(entry => entry.id), baseline1.map(entry => entry.id), '重跑 baseline 条目不翻倍')
    assert.deepEqual(after2.find(entry => entry.id === 'AI-1'), after1.find(entry => entry.id === 'AI-1'), '其它来源的条目原样保留')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('baseline：生产只读下 B05 的畸形 JSON 照发（发送方不经写闸，裁定 R6）；不调登录——带凭据子项按未执行、原因写明生产只读', async () => {
  const home = makeDir('sec-orch-home-')
  const auth = path.join(home.dir, 'auth-prod.json')
  fs.writeFileSync(auth, JSON.stringify({ authorized: true, environmentType: 'production', productionAcknowledged: true, statement: '测试用生产声明' }))
  const rows = [{ domain: 'api', method: 'POST', path: '/api/manager/order/list', kind: 'permission', probe: { expect: 200 } }]
  const { project, runDir, endpointsFile } = await prepareBaselineRun(home.dir, { runId: 'bn5', endpoints: rows, url: 'http://10.0.0.8:5000', authorizationFile: auth })
  try {
    assert.equal(readScope(runDir).mode, 'production-readonly')
    const calls = []
    const r = await main(['baseline', project.dir, '--run-id', 'bn5', '--endpoints-file', endpointsFile], { ...depsFor(home.dir), fetch: baselineFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 1, r.stdout)
    const post = calls.find(call => call.init.method === 'POST' && String(call.url).includes('/api/manager/order/list'))
    assert.ok(post !== undefined, '只读语义的 POST（B05 畸形 JSON）在生产只读下也发得出去')
    assert.equal(post.init.body, '{"a":', '生产只读只发畸形 JSON 一种')
    assert.ok(!calls.some(call => String(call.url).includes('/public-login')), '生产只读不调登录：fetch 一次都没收到登录路径')
    const data = JSON.parse(fs.readFileSync(path.join(runDir, 'baseline.json'), 'utf8'))
    const withAuth = data.notDone.filter(entry => entry.id === 'B06' || entry.id === 'B07')
    assert.ok(withAuth.length > 0, '带凭据的子项记了未执行')
    assert.ok(withAuth.every(entry => entry.reason.includes('生产只读') && !entry.reason.includes('没有账号')), '未执行原因写明生产只读（防锁号），不是「没有账号」')
    assert.ok(data.notes.some(entry => entry.note.includes('生产只读')), 'notes 的登录归因同义写明生产只读')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('baseline：coverage 里 deps 的 D01 行（by baseline、area A06）不被冲掉——B01–B08 照常写入', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir, endpointsFile } = await prepareBaselineRun(home.dir, { runId: 'bn6' })
  try {
    // D01 是 deps 写的基线行（同 by: 'baseline'）——先跑 deps 再跑 baseline，它必须原样保留
    const d01 = { area: 'A06', by: 'baseline', status: 'done', note: 'D01：依赖漏洞', id: 'D01' }
    fs.writeFileSync(path.join(runDir, 'coverage.json'), JSON.stringify([d01], null, 2))
    const calls = []
    const r = await main(['baseline', project.dir, '--run-id', 'bn6', '--endpoints-file', endpointsFile], { ...depsFor(home.dir), fetch: baselineFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 0, r.stdout)
    const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    assert.deepEqual(coverage.find(row => row.id === 'D01'), d01, 'D01 行原样保留（整组替换不能冲掉 deps 的行）')
    assert.equal(coverage.filter(row => /^B\d\d$/.test(row.id)).length, 8, 'B01–B08 照常写入')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('baseline：coverage 重跑幂等——行数不变、按 id 排序后逐行一致；scanner / ai 的预置行两次都不动', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir, endpointsFile } = await prepareBaselineRun(home.dir, { runId: 'bn7' })
  try {
    const foreign = [{ area: 'A03', by: 'scanner', status: 'not_done', note: '扫描器不可用' }, { area: 'A01', by: 'ai', status: 'done', note: '越权已做' }]
    fs.writeFileSync(path.join(runDir, 'coverage.json'), JSON.stringify(foreign, null, 2))
    const args = ['baseline', project.dir, '--run-id', 'bn7', '--endpoints-file', endpointsFile]
    await main(args, { ...depsFor(home.dir), fetch: baselineFetch([]), perSecond: 1000 })
    const after1 = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    await main(args, { ...depsFor(home.dir), fetch: baselineFetch([]), perSecond: 1000 })
    const after2 = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    assert.equal(after2.length, after1.length, '重跑行数不变')
    const sorted = rows => [...rows].sort((a, b) => String(a.id ?? a.area).localeCompare(String(b.id ?? b.area)))
    assert.deepEqual(sorted(after2), sorted(after1), '按 id 排序后逐行一致')
    assert.deepEqual(after2.filter(row => row.by === 'scanner'), foreign.filter(row => row.by === 'scanner'), 'scanner 行两次都不动')
    assert.deepEqual(after2.filter(row => row.by === 'ai'), foreign.filter(row => row.by === 'ai'), 'ai 行两次都不动')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- 第 2 轮修正：未执行原因分清登录失败、coverage 备注分开计数、端点表按「方法 + 路径」归并 ----

test('baseline：登录 401——带凭据子项记「登录失败（HTTP 401）」而非「没有账号」，notes 归因，口令不落盘；有未执行退 1', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir, endpointsFile } = await prepareBaselineRun(home.dir, { runId: 'bn8' })
  try {
    const calls = []
    const r = await main(['baseline', project.dir, '--run-id', 'bn8', '--endpoints-file', endpointsFile],
      { ...depsFor(home.dir), fetch: baselineFetch(calls, { loginStatus: 401 }), perSecond: 1000 })
    assert.equal(r.code, 1, '登录失败 → 子项未执行 → 1')
    const data = JSON.parse(fs.readFileSync(path.join(runDir, 'baseline.json'), 'utf8'))
    const b06 = data.notDone.filter(entry => entry.id === 'B06')
    const b07 = data.notDone.filter(entry => entry.id === 'B07')
    assert.equal(b06.length, 1)
    assert.ok(b06[0].reason.includes('登录失败') && b06[0].reason.includes('HTTP 401') && !b06[0].reason.includes('没有账号'), '变体 2 的原因指向登录失败')
    assert.equal(b07.length, 4, '登录 / 当前用户 / 列表 / 详情四个子项都记未执行')
    assert.ok(b07.every(entry => entry.reason.includes('登录失败（HTTP 401）') && !entry.reason.includes('没有账号')), 'B07 的原因都指向登录失败')
    assert.ok(data.notes.some(entry => entry.note.includes('账号 A 登录失败（HTTP 401）')), 'notes 里有一条登录失败归因')
    assert.ok(data.notes.every(entry => !entry.note.includes(PROBE_PW) && !entry.note.includes('T0K')), '归因与备注不带凭据')
    for (const name of fs.readdirSync(runDir)) {
      assert.ok(!fs.readFileSync(path.join(runDir, name), 'utf8').includes(PROBE_PW), `${name} 不含凭据文件里的口令`)
    }
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('baseline：coverage 的 done note 分开计数——「发现 M 条（含未确认 K 条）」，K 为 0 不加括号', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir, endpointsFile } = await prepareBaselineRun(home.dir, { runId: 'bn9' })
  try {
    const calls = []
    // 403 → B06 的七个变体全是「拒绝但不是 401」→ 一条未确认候选；B01 只有加固建议
    const r = await main(['baseline', project.dir, '--run-id', 'bn9', '--endpoints-file', endpointsFile],
      { ...depsFor(home.dir), fetch: baselineFetch(calls, { status: 403, body: 'forbidden' }), perSecond: 1000 })
    assert.equal(r.code, 1, r.stdout)
    const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    const b06 = coverage.find(row => row.id === 'B06')
    assert.equal(b06.status, 'done')
    assert.match(b06.note, /发现 1 条（含未确认 1 条）/, '未确认单独点出，不计成已证实发现')
    const b01 = coverage.find(row => row.id === 'B01')
    assert.match(b01.note, /发现 0 条、/)
    assert.ok(!b01.note.includes('含未确认'), 'K 为 0 不加括号')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('baseline：--endpoints-file 行覆盖矩阵里同「方法 + 路径」的行——标注用文件行的，B06 对该路径只按文件行发', async () => {
  const home = makeDir('sec-orch-home-')
  // 测试库连接串 → write 模式（readonly 过滤不参与，B06 的行为只由 kind 标注决定）
  const project = makeProject({ appsettings: { 'appsettings.json': JSON.stringify({ ConnectionString: 'Server=127.0.0.1;Database=thirdnet_e2e;User Id=<占位符>;Password=<占位符>;' }) } })
  try {
    // 矩阵文件要先落盘：e2e/ 一旦存在，运行根在 <解决方案根>/e2e/.e2e-runtime——target 与 baseline 必须同处
    const matrix = path.join(project.dir, 'backend', 'Demo.Admin', 'e2e', 'helpers', 'perm-matrix.mjs')
    fs.mkdirSync(path.dirname(matrix), { recursive: true })
    fs.writeFileSync(matrix, "export const ENDPOINT_MATRIX = [\n  { domain: 'api', method: 'GET', path: '/api/manager/order/list', kind: 'permission', probe: { expect: 200 } },\n]\n")
    const credsFile = path.join(project.dir, 'creds.json')
    fs.writeFileSync(credsFile, JSON.stringify({ accounts: { A: { userName: 'user-a-probe', password: PROBE_PW } } }))
    const t = await main(['target', project.dir, '--url', 'http://127.0.0.1:5000', '--credentials-file', credsFile, '--run-id', 'bn10'], depsFor(home.dir))
    assert.equal(t.code, 0, t.stdout)
    const runDir = path.join(runDirOf(project.dir, home.dir), 'bn10')
    assert.equal(readScope(runDir).mode, 'write')
    // 文件行同方法同路径，但标 anonymous——覆盖后 B06 不该再抽它
    const endpointsFile = path.join(project.dir, 'endpoints.json')
    fs.writeFileSync(endpointsFile, JSON.stringify([
      { domain: 'api', method: 'GET', path: '/api/manager/order/list', kind: 'anonymous', probe: { expect: 200 } },
      { domain: 'api', method: 'GET', path: '/api/manager/order/public', kind: 'anonymous', probe: { expect: 200 } },
    ]))
    const calls = []
    const r = await main(['baseline', project.dir, '--run-id', 'bn10', '--endpoints-file', endpointsFile], { ...depsFor(home.dir), fetch: baselineFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 1, 'B06 没有可选端点记未执行 → 1（退出码契约「完成但有发现或未执行」）')
    const onList = calls.filter(call => new URL(call.url).pathname === '/api/manager/order/list')
    const hasAuthHeader = call => Object.keys(call.init.headers ?? {}).some(key => key.toLowerCase() === 'authorization')
    assert.equal(onList.filter(call => !String(call.url).includes('?') && !hasAuthHeader(call)).length, 0, '文件行的 anonymous 标注生效——B06 不对 list 发变体（旧实现会发变体）')
    assert.equal(onList.filter(call => String(call.url).includes('?')).length, 3, 'list 仍是只读语义端点——B05 的三个畸形输入照打（行没被丢掉，只是换了标注）')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- deps 子命令（Task 10）：不碰实例、不需要 scope，运行目录自建；发现与覆盖 D01 行按裁定 R3 幂等并入 ----

/** fixtures/ 下的夹具文本 */
const fixtureOf = name => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
/** 干净的 npm audit 输出（没有告警） */
const NPM_AUDIT_CLEAN = '{"vulnerabilities":{},"metadata":{"vulnerabilities":{"total":0,"critical":0,"high":0,"moderate":0,"low":0}}}'
/** prod 侧有一条 critical 直接依赖的输出 */
const NPM_AUDIT_PROD_HIT = '{"vulnerabilities":{"left-pad":{"name":"left-pad","severity":"critical","isDirect":true,"via":[{"title":"示例公告"}],"range":"<1.3.0"}},"metadata":{"vulnerabilities":{"total":1,"critical":1,"high":0,"moderate":0,"low":0}}}'

/** capture 的成功返回 */
const capturedOk = stdout => ({ ok: true, code: 0, stdout, stderr: '', timedOut: false })

/**
 * deps 用例的公共准备：临时项目（frontend/web/package-lock.json + backend/Demo.Admin/Demo.APIService 工程与
 * obj/project.assets.json，均可关掉），deps 不碰实例、不写 scope.json——没有它也必须能跑。
 */
function makeDepsProject({ lock = true, csproj = true, restored = true } = {}) {
  const project = makeDir('sec-orch-deps-')
  const root = project.dir
  if (lock) {
    const lockFile = path.join(root, 'frontend', 'web', 'package-lock.json')
    fs.mkdirSync(path.dirname(lockFile), { recursive: true })
    fs.writeFileSync(lockFile, '{}')
  }
  if (csproj) {
    const csprojFile = path.join(root, 'backend', 'Demo.Admin', 'Demo.APIService', 'Demo.APIService.csproj')
    fs.mkdirSync(path.dirname(csprojFile), { recursive: true })
    fs.writeFileSync(csprojFile, '<Project />')
    if (restored) {
      fs.mkdirSync(path.join(path.dirname(csprojFile), 'obj'), { recursive: true })
      fs.writeFileSync(path.join(path.dirname(csprojFile), 'obj', 'project.assets.json'), '{}')
    }
  }
  return project
}

/** deps 的假 capture：npm 全量回 npmAll、--omit=dev 回 npmProd、dotnet 回 dotnetText */
function depsCapture({ npmAll = NPM_AUDIT_CLEAN, npmProd = NPM_AUDIT_CLEAN, dotnetText = fixtureOf('dotnet-package-list.json') } = {}) {
  return async (command, args) => {
    const line = args.join(' ')
    if (command === 'npm' || (command === 'cmd.exe' && line.includes('npm'))) return capturedOk(line.includes('--omit=dev') ? npmProd : npmAll)
    if (command === 'dotnet') return capturedOk(dotnetText)
    return { ok: false, code: null, stdout: '', stderr: '', timedOut: false }
  }
}

test('deps：没有 scope.json 也能跑——运行目录自建、干净结果退 0，deps.json / deps.md / coverage 的 D01 行都在', async () => {
  const project = makeDepsProject()
  const home = makeDir('sec-orch-deps-home-')
  try {
    const projectDir = project.dir
    const r = await main(['deps', projectDir, '--run-id', 'dp1'], { home: home.dir, capture: depsCapture() })
    assert.equal(r.code, 0, r.stdout)
    const runDir = path.join(runDirOf(projectDir, home.dir), 'dp1')
    assert.equal(fs.existsSync(path.join(runDir, 'scope.json')), false, 'deps 不写 scope、也不要求它存在')
    const data = JSON.parse(fs.readFileSync(path.join(runDir, 'deps.json'), 'utf8'))
    assert.equal(data.runId, 'dp1'); assert.deepEqual(data.findings, []); assert.deepEqual(data.notRun, [])
    const out = JSON.parse(r.stdout)
    assert.deepEqual(out.counts, { finding: 0, lead: 0, notRun: 0 }, '线索数在 stdout 输出里')
    assert.equal(fs.existsSync(out.reportPath), true, 'deps.md 在')
    const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    assert.equal(coverage.length, 1)
    assert.deepEqual(coverage[0].id, 'D01'); assert.equal(coverage[0].area, 'A06'); assert.equal(coverage[0].by, 'baseline')
    assert.equal(coverage[0].status, 'done'); assert.match(coverage[0].note, /^D01：依赖漏洞/)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('deps：prod 的 critical 与 dotnet 的 High → 退 1，findings.json 有 source deps 条目（形状按裁定），线索不进 findings.json', async () => {
  const project = makeDepsProject()
  const home = makeDir('sec-orch-deps-home-')
  try {
    const projectDir = project.dir
    const capture = depsCapture({ npmAll: fixtureOf('npm-audit.json'), npmProd: NPM_AUDIT_PROD_HIT, dotnetText: fixtureOf('dotnet-package-list-vuln.json') })
    const r = await main(['deps', projectDir, '--run-id', 'dp2'], { home: home.dir, capture })
    assert.equal(r.code, 1, r.stdout)
    const out = JSON.parse(r.stdout)
    assert.equal(out.counts.finding, 2, 'npm 的 critical + dotnet 的 High 各一条')
    assert.equal(out.counts.lead, 1, 'eslint-plugin-x（dev-only）是线索')
    const runDir = path.join(runDirOf(projectDir, home.dir), 'dp2')
    const findings = JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8'))
    assert.equal(findings.length, 2, '线索不进 findings.json')
    assert.deepEqual(findings.map(entry => entry.id), ['SEC-dp2-D01', 'SEC-dp2-D01-2'])
    for (const entry of findings) {
      assert.equal(entry.source, 'deps'); assert.equal(entry.category, 'A06')
      assert.equal(entry.status, 'unconfirmed'); assert.equal(entry.verified, false)
      assert.equal(entry.needsDeployRecheck, false)
      assert.ok(entry.proposedSeverity === 'Major', '级别查 sec-severity 的映射（dep-* → Major）')
    }
    assert.ok(findings[0].evidence.request.includes('--omit=dev'), '发现注明来自 prod 侧')
    assert.ok(!r.stdout.includes('workspace/SecSample'), 'stdout 不回显细节（明细在 deps.md）')
    const md = fs.readFileSync(path.join(runDir, 'deps.md'), 'utf8')
    assert.match(md, /## 发现（2 条）/); assert.match(md, /## 线索（1 条）/)
    assert.ok(!JSON.stringify(findings).includes(os.tmpdir()), 'findings.json 不写本机绝对路径')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('deps：coverage 预置 B 行与 ai 行 → 跑 deps 后 B 行原样、ai 行原样，D01 行只有一条且 by 仍是 baseline', async () => {
  const project = makeDepsProject()
  const home = makeDir('sec-orch-deps-home-')
  try {
    const projectDir = project.dir
    const runDir = path.join(runDirOf(projectDir, home.dir), 'dp3')
    fs.mkdirSync(runDir, { recursive: true })
    const b01 = { id: 'B01', area: 'A05', by: 'baseline', status: 'done', note: '计划 2 个请求，发现 0 条、加固建议 1 条' }
    const ai = { area: 'A01', by: 'ai', status: 'done', note: '越权已做' }
    const staleD01 = { id: 'D01', area: 'A06', by: 'baseline', status: 'not_done', note: '上一轮的旧原因' }
    fs.writeFileSync(path.join(runDir, 'coverage.json'), JSON.stringify([b01, ai, staleD01], null, 2))
    const r = await main(['deps', projectDir, '--run-id', 'dp3'], { home: home.dir, capture: depsCapture() })
    assert.equal(r.code, 0, r.stdout)
    const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    const d01Rows = coverage.filter(row => row.id === 'D01')
    assert.equal(d01Rows.length, 1, 'D01 行替换后只有一条（旧行不残留）')
    assert.equal(d01Rows[0].by, 'baseline', 'by 仍是 baseline（报告矩阵的 by 只有三种）')
    assert.equal(d01Rows[0].status, 'done')
    assert.deepEqual(coverage.filter(row => /^B\d\d$/.test(row.id)), [b01], 'B01–B08 的行一条都不动')
    assert.deepEqual(coverage.filter(row => row.by === 'ai'), [ai], '其它手段的行原样')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('deps：重跑幂等——findings 的 deps 条目不翻倍、baseline 来源的条目不动；coverage 的 D01 行不叠加', async () => {
  const project = makeDepsProject()
  const home = makeDir('sec-orch-deps-home-')
  try {
    const projectDir = project.dir
    const runDir = path.join(runDirOf(projectDir, home.dir), 'dp4')
    fs.mkdirSync(runDir, { recursive: true })
    const oldFindings = [
      { id: 'SEC-dp4-B01', source: 'baseline', type: 'missing-header', category: 'A05', title: '上一轮基线条目', endpoint: 'GET /x', evidence: { request: 'q', response: 's' }, proposedSeverity: 'Minor', verified: true, status: 'finding' },
      { id: 'AI-1', source: 'ai', type: 'sqli', category: 'A03', title: 'AI 候选', endpoint: 'POST /x', evidence: { request: 'q', response: 's' }, proposedSeverity: 'Critical', verified: false, status: 'unconfirmed' },
      { id: 'SEC-old-D01', source: 'deps', type: 'dep-high', category: 'A06', title: '上一轮 deps 条目', endpoint: 'old', evidence: { request: 'q', response: 's' }, proposedSeverity: 'Major', verified: false, status: 'unconfirmed' },
    ]
    fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify(oldFindings, null, 2))
    fs.writeFileSync(path.join(runDir, 'coverage.json'), JSON.stringify([{ id: 'B01', area: 'A05', by: 'baseline', status: 'done', note: '上一轮' }], null, 2))
    const capture = depsCapture({ npmProd: NPM_AUDIT_PROD_HIT, dotnetText: fixtureOf('dotnet-package-list-vuln.json') })
    const args = ['deps', projectDir, '--run-id', 'dp4']
    const r1 = await main(args, { home: home.dir, capture })
    assert.equal(r1.code, 1, r1.stdout)
    const after1 = JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8'))
    assert.equal(after1.filter(entry => entry.source === 'deps').length, 2, '旧 deps 条目整组替换，本轮 2 条')
    assert.ok(after1.every(entry => entry.id !== 'SEC-old-D01'), '旧的 deps 条目不残留')
    assert.deepEqual(after1.filter(entry => entry.source === 'baseline'), [oldFindings[0]], 'baseline 来源的条目不动')
    assert.deepEqual(after1.filter(entry => entry.source === 'ai'), [oldFindings[1]], '其它来源的条目不动')
    const r2 = await main(args, { home: home.dir, capture })
    assert.equal(r2.code, 1)
    const after2 = JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8'))
    assert.deepEqual(after2.filter(entry => entry.source === 'deps').map(entry => entry.id), after1.filter(entry => entry.source === 'deps').map(entry => entry.id), '重跑 findings 不翻倍')
    const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    assert.equal(coverage.filter(row => row.id === 'D01').length, 1, 'D01 行不叠加')
    assert.equal(coverage.filter(row => /^B\d\d$/.test(row.id)).length, 1, 'B 行不动')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('deps：什么都没跑成（没锁文件、没工程）→ 退 1，coverage 的 D01 行 not_done 写原因——「未执行」不是「无漏洞」', async () => {
  const project = makeDepsProject({ lock: false, csproj: false })
  const home = makeDir('sec-orch-deps-home-')
  try {
    const projectDir = project.dir
    let calls = 0
    const r = await main(['deps', projectDir, '--run-id', 'dp5'], { home: home.dir, capture: async () => { calls++; return capturedOk('{}') } })
    assert.equal(r.code, 1, r.stdout)
    assert.equal(calls, 0, '没锁没工程就没有可跑的命令')
    const out = JSON.parse(r.stdout)
    assert.equal(out.counts.notRun, 2, 'npm 与 dotnet 各一条未执行')
    const runDir = path.join(runDirOf(projectDir, home.dir), 'dp5')
    const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    const d01 = coverage.find(row => row.id === 'D01')
    assert.equal(d01.status, 'not_done')
    assert.match(d01.note, /没找到 package-lock\.json/)
    const md = fs.readFileSync(path.join(runDir, 'deps.md'), 'utf8')
    assert.match(md, /## 未执行（2 条）/); assert.match(md, /不代表依赖没有漏洞/)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('deps：findings.json 不是合法数组 → 退 2 USAGE 点名文件且不回显内容；缺 --run-id → USAGE', async () => {
  const project = makeDepsProject()
  const home = makeDir('sec-orch-deps-home-')
  try {
    const projectDir = project.dir
    const runDir = path.join(runDirOf(projectDir, home.dir), 'dp6')
    fs.mkdirSync(runDir, { recursive: true })
    const marker = 'findings 内容如下：'
    fs.writeFileSync(path.join(runDir, 'findings.json'), `${marker}{"broken": true}`)
    const r = await main(['deps', projectDir, '--run-id', 'dp6'], { home: home.dir, capture: depsCapture() })
    assert.equal(r.code, 2)
    const out = JSON.parse(r.stdout)
    assert.equal(out.code, 'USAGE'); assert.match(out.message, /findings\.json/)
    assert.ok(!out.message.includes(marker), '报错不回显文件内容')
    const r2 = await main(['deps', projectDir], { home: home.dir, capture: depsCapture() })
    assert.equal(r2.code, 2)
    assert.equal(JSON.parse(r2.stdout).code, 'USAGE')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('deps：只有线索（dev-only 与 moderate）→ 退 0，findings.json 没有发现条目、D01 行 done', async () => {
  const project = makeDepsProject()
  const home = makeDir('sec-orch-deps-home-')
  try {
    const npmProdModerate = '{"vulnerabilities":{"minor-pkg":{"name":"minor-pkg","severity":"moderate","isDirect":true,"via":[{"title":"示例公告"}],"range":"<2.0.0"}},"metadata":{"vulnerabilities":{"total":1,"critical":0,"high":0,"moderate":1,"low":0}}}'
    const capture = depsCapture({ npmAll: fixtureOf('npm-audit.json'), npmProd: npmProdModerate, dotnetText: fixtureOf('dotnet-package-list.json') })
    const r = await main(['deps', project.dir, '--run-id', 'dp7'], { home: home.dir, capture })
    assert.equal(r.code, 0, r.stdout)
    const out = JSON.parse(r.stdout)
    assert.deepEqual(out.counts, { finding: 0, lead: 3, notRun: 0 }, '左 / 2 条 dev-only + 1 条 moderate 都是线索；退出条件不含线索数')
    const runDir = path.join(runDirOf(project.dir, home.dir), 'dp7')
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8')), [], 'findings.json 没有发现条目')
    const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    assert.equal(coverage.find(row => row.id === 'D01').status, 'done', '只有线索也是「做了」，不算未执行')
    const md = fs.readFileSync(path.join(runDir, 'deps.md'), 'utf8')
    assert.match(md, /## 发现（0 条）/); assert.match(md, /## 线索（3 条）/)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('deps：npm 回合法 JSON 但缺 vulnerabilities（{"foo":1}）→ 退 1、D01 行 not_done，findings.json 没有新条目', async () => {
  const project = makeDepsProject()
  const home = makeDir('sec-orch-deps-home-')
  try {
    const capture = depsCapture({ npmAll: '{"foo":1}', npmProd: '{"foo":1}', dotnetText: fixtureOf('dotnet-package-list.json') })
    const r = await main(['deps', project.dir, '--run-id', 'dp8'], { home: home.dir, capture })
    assert.equal(r.code, 1, r.stdout, '没跑成绝不落成「干净、退 0」')
    const out = JSON.parse(r.stdout)
    assert.equal(out.counts.finding, 0)
    assert.equal(out.counts.notRun, 2, '全量与 prod 各记一条未执行')
    const runDir = path.join(runDirOf(project.dir, home.dir), 'dp8')
    const data = JSON.parse(fs.readFileSync(path.join(runDir, 'deps.json'), 'utf8'))
    assert.ok(data.notRun.every(entry => entry.reason.includes('输出不是预期的 JSON 形状')), '原因写「形状」——JSON 合法但缺预期键')
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8')), [], 'findings.json 没有新条目')
    const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    const d01 = coverage.find(row => row.id === 'D01')
    assert.equal(d01.status, 'not_done')
    assert.match(d01.note, /输出不是预期的 JSON 形状/)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('deps：全量那条没跑成、prod 跑成 → 退 1、D01 行 not_done', async () => {
  const project = makeDepsProject()
  const home = makeDir('sec-orch-deps-home-')
  try {
    let allCalls = 0
    const capture = async (command, args) => {
      if (command === 'dotnet') return capturedOk(fixtureOf('dotnet-package-list.json'))
      if (args.join(' ').includes('--omit=dev')) return capturedOk(NPM_AUDIT_CLEAN)
      allCalls++
      return { ok: false, code: null, stdout: '', stderr: '', timedOut: false }
    }
    const r = await main(['deps', project.dir, '--run-id', 'dp9'], { home: home.dir, capture })
    assert.equal(r.code, 1, r.stdout)
    const out = JSON.parse(r.stdout)
    assert.equal(out.counts.notRun, 1, '只有全量那条记未执行（prod 跑成的不记）')
    const runDir = path.join(runDirOf(project.dir, home.dir), 'dp9')
    const data = JSON.parse(fs.readFileSync(path.join(runDir, 'deps.json'), 'utf8'))
    assert.match(data.notRun[0].reason, /命令不可用/)
    assert.equal(allCalls, 1, '全量命令只发一次')
    const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    assert.equal(coverage.find(row => row.id === 'D01').status, 'not_done')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('deps：npm 回 {"vulnerabilities":{"a":"text"}}（条目形状坏）→ 退 1、D01 行 not_done，不落成干净', async () => {
  const project = makeDepsProject()
  const home = makeDir('sec-orch-deps-home-')
  try {
    const entryBad = '{"vulnerabilities":{"a":"text"}}'
    const capture = depsCapture({ npmAll: entryBad, npmProd: entryBad, dotnetText: fixtureOf('dotnet-package-list.json') })
    const r = await main(['deps', project.dir, '--run-id', 'dp10'], { home: home.dir, capture })
    assert.equal(r.code, 1, r.stdout)
    const out = JSON.parse(r.stdout)
    assert.equal(out.counts.finding, 0)
    assert.equal(out.counts.notRun, 2, '全量与 prod 各记一条未执行')
    const runDir = path.join(runDirOf(project.dir, home.dir), 'dp10')
    const data = JSON.parse(fs.readFileSync(path.join(runDir, 'deps.json'), 'utf8'))
    assert.ok(data.notRun.every(entry => entry.reason.includes('输出不是预期的 JSON 形状')), '条目「在但形状不对」走同一条形状口径')
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8')), [])
    const coverage = JSON.parse(fs.readFileSync(path.join(runDir, 'coverage.json'), 'utf8'))
    assert.equal(coverage.find(row => row.id === 'D01').status, 'not_done')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- report 子命令（Task 12）：渲染七节、P0–P3 结论、conclusion-file 覆盖写回、幂等 ----

/** report 集成用例的项目补依赖文件（deps 的 findDependencyFiles 要找得到锁文件与已还原的工程） */
function addDependencyFiles(projectDir) {
  const lockFile = path.join(projectDir, 'frontend', 'web', 'package-lock.json')
  fs.mkdirSync(path.dirname(lockFile), { recursive: true })
  fs.writeFileSync(lockFile, '{}')
  const csprojFile = path.join(projectDir, 'backend', 'Demo.Admin', 'Demo.APIService', 'Demo.APIService.csproj')
  fs.mkdirSync(path.join(path.dirname(csprojFile), 'obj'), { recursive: true })
  fs.writeFileSync(csprojFile, '<Project />')
  fs.writeFileSync(path.join(path.dirname(csprojFile), 'obj', 'project.assets.json'), '{}')
}

/** report 集成用例的公共准备：target + baseline（403 → B06 未确认候选）+ deps（夹具 → 2 条依赖候选） */
async function prepareReportRun(homeDir, runId) {
  const { project, runDir, endpointsFile } = await prepareBaselineRun(homeDir, { runId })
  addDependencyFiles(project.dir)
  const deps = depsFor(homeDir)
  const fetch = baselineFetch([], { status: 403, body: 'forbidden' })
  const b = await main(['baseline', project.dir, '--run-id', runId, '--endpoints-file', endpointsFile], { ...deps, fetch, perSecond: 1000 })
  assert.equal(b.code, 1, `baseline 准备应出未确认候选：${b.stdout}`)
  const d = await main(['deps', project.dir, '--run-id', runId],
    { home: homeDir, capture: depsCapture({ npmAll: fixtureOf('npm-audit.json'), npmProd: NPM_AUDIT_PROD_HIT, dotnetText: fixtureOf('dotnet-package-list-vuln.json') }) })
  assert.equal(d.code, 1, `deps 准备应出候选：${d.stdout}`)
  return { project, runDir }
}

/** 固定的生成时间：同输入两次渲染一致靠它 */
const REPORT_NOW = () => new Date('2026-12-31T08:00:00.000Z')

test('report：target + baseline + deps 后退 1（未确认线索）——七节齐、矩阵 30 格、交付摘要七行、json 可解析且不带绝对路径', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareReportRun(home.dir, 'rp1')
  try {
    const r = await main(['report', project.dir, '--run-id', 'rp1'], { home: home.dir, now: REPORT_NOW })
    assert.equal(r.code, 1, r.stdout)
    const out = JSON.parse(r.stdout)
    assert.equal(out.command, 'report')
    assert.equal(out.level, 'P1'); assert.equal(out.verdict, '未完成')
    assert.deepEqual(out.counts, { Critical: 0, Major: 0, Minor: 0, Info: 0, unconfirmed: 3, excluded: 0, fixed: 0, deferred: 0 }, 'B06 的 1 条候选 + deps 的 2 条')
    assert.equal(fs.existsSync(out.reportPath), true)
    const md = fs.readFileSync(path.join(runDir, 'security-report.md'), 'utf8')
    for (const heading of ['## 1. 结论', '## 2. 范围与环境', '## 3. 攻击面摘要', '## 4. 发现清单', '## 5. 已排除的告警', '## 6. 覆盖矩阵', '## 7. 修复建议']) {
      assert.ok(md.includes(heading), `缺节：${heading}`)
    }
    assert.equal(md.split('\n').filter(line => /^\| A\d\d /.test(line)).length, 10, '矩阵表十行（30 格）')
    assert.match(md, /未确认线索（3 条）/)
    assert.match(md, /未执行（10 项）/, 'AI 十格没有任何登记行 → 十条「未登记」进未执行清单')
    assert.match(md, /依赖线索（分诊前、不计入结论）/)
    assert.match(md, /\[npm\] eslint-plugin-x（high）：dev-only/, 'deps.json 的 leads 单列、不计入结论')
    assert.match(md, /没做：未登记/, 'AI 行没登记的格补 not_done')
    assert.match(md, /初始账号未自动探测/, '未纳入项固定带初始账号')
    assert.match(md, /目标地址只留在本机报告里/, '目标 URL 留在本机报告')
    const json = JSON.parse(fs.readFileSync(path.join(runDir, 'security-report.json'), 'utf8'))
    assert.equal(json.conclusion.level, 'P1')
    assert.equal(json.coverage.length, 30, 'json 的 coverage 是补齐的 30 格')
    assert.equal(json.deliverySummary.split('\n').length, 7, '交付摘要七行')
    assert.match(json.deliverySummary.split('\n')[0], /安全结论：未完成（P1：未执行 10 项、未确认线索 3 条）/)
    assert.ok(!('projectRoot' in json.scope) && !('credentialsFile' in json.scope), 'scope 的本机路径字段不进交接产物')
    assert.ok(!md.includes(home.dir) && !md.includes(project.dir), '报告不写本机绝对路径')
    assert.ok(!JSON.stringify(json).includes(home.dir) && !JSON.stringify(json).includes(project.dir), 'security-report.json 不写本机绝对路径')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('report：--conclusion-file 把 unconfirmed 改成 excluded 并写回 findings.json；重跑沿用、渲染幂等', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareReportRun(home.dir, 'rp2')
  try {
    const conclusionFile = path.join(project.dir, 'conclusion.json')
    fs.writeFileSync(conclusionFile, JSON.stringify({ statuses: { 'SEC-rp2-B06': 'excluded' }, notes: { 'SEC-rp2-B06': '复现不成立：响应体没有数据、写操作未生效' } }))
    const r1 = await main(['report', project.dir, '--run-id', 'rp2', '--conclusion-file', conclusionFile], { home: home.dir, now: REPORT_NOW })
    assert.equal(r1.code, 1, r1.stdout)
    assert.equal(JSON.parse(r1.stdout).counts.excluded, 1, '覆盖后的条目按已排除计数')
    const after = JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8'))
    const excludedFinding = after.find(entry => entry.id === 'SEC-rp2-B06')
    assert.equal(excludedFinding.status, 'excluded', '覆盖结果写回 findings.json')
    assert.equal(excludedFinding.exclusionReason, '复现不成立：响应体没有数据、写操作未生效', 'note 落进 exclusionReason')
    // 不带参数重跑仍为 excluded；再跑一次 md 逐字一致（同输入幂等）
    const r2 = await main(['report', project.dir, '--run-id', 'rp2'], { home: home.dir, now: REPORT_NOW })
    assert.equal(r2.code, 1)
    assert.equal(JSON.parse(r2.stdout).counts.excluded, 1, '重跑沿用写回的状态（幂等）')
    assert.equal(JSON.parse(r2.stdout).counts.unconfirmed, 2, '只剩 deps 的 2 条候选')
    const mdAfterR2 = fs.readFileSync(path.join(runDir, 'security-report.md'), 'utf8')
    assert.match(mdAfterR2, /复现不成立：响应体没有数据、写操作未生效/, '已排除的进第 5 节带原因')
    await main(['report', project.dir, '--run-id', 'rp2'], { home: home.dir, now: REPORT_NOW })
    const mdAfterR3 = fs.readFileSync(path.join(runDir, 'security-report.md'), 'utf8')
    assert.equal(mdAfterR3, mdAfterR2, '同输入两次渲染结果一致')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('report：conclusion-file 含 findings.json 没有的 id → 退 2 并列出；不是合法 JSON → 退 2 且不回显文件内容；覆盖没过校验不写回', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareReportRun(home.dir, 'rp3')
  try {
    const conclusionFile = path.join(project.dir, 'conclusion.json')
    fs.writeFileSync(conclusionFile, JSON.stringify({ statuses: { 'SEC-rp3-B06': 'fixed', 'SEC-nope-1': 'deferred' }, notes: { 'SEC-rp3-B06': '重验 403', 'SEC-nope-1': '延后' } }))
    const r1 = await main(['report', project.dir, '--run-id', 'rp3', '--conclusion-file', conclusionFile], { home: home.dir })
    assert.equal(r1.code, 2)
    const out1 = JSON.parse(r1.stdout)
    assert.equal(out1.code, 'USAGE'); assert.match(out1.message, /SEC-nope-1/, '列出找不到的 id')
    const badFile = path.join(project.dir, 'conclusion-bad.json')
    const marker = '结论文件内容如下：'
    fs.writeFileSync(badFile, `${marker}{"statuses": {`)
    const r2 = await main(['report', project.dir, '--run-id', 'rp3', '--conclusion-file', badFile], { home: home.dir })
    assert.equal(r2.code, 2)
    const out2 = JSON.parse(r2.stdout)
    assert.equal(out2.code, 'USAGE'); assert.match(out2.message, /结论文件/)
    assert.ok(!out2.message.includes(marker), '报错不回显文件内容')
    const wrongStatus = path.join(project.dir, 'conclusion-wrong.json')
    fs.writeFileSync(wrongStatus, JSON.stringify({ statuses: { 'SEC-rp3-B06': 'approved' }, notes: {} }))
    const r3 = await main(['report', project.dir, '--run-id', 'rp3', '--conclusion-file', wrongStatus], { home: home.dir })
    assert.equal(r3.code, 2)
    assert.match(JSON.parse(r3.stdout).message, /fixed \/ deferred \/ excluded/, 'statuses 的值出了名单 → 形状不对')
    // notes 里只出现、不在 statuses 里的 id → 退 2 并列出（不让输入静默失效）
    const notesOnly = path.join(project.dir, 'conclusion-notes-only.json')
    fs.writeFileSync(notesOnly, JSON.stringify({ statuses: {}, notes: { 'SEC-rp3-B06': '只写了 note' } }))
    const r4 = await main(['report', project.dir, '--run-id', 'rp3', '--conclusion-file', notesOnly], { home: home.dir })
    assert.equal(r4.code, 2)
    assert.match(JSON.parse(r4.stdout).message, /SEC-rp3-B06/, 'notes-only 的 id 逐个列出')
    // 覆盖结果没过校验（fixed 没 note）→ 先校验再写回：退 2 且 findings.json 字节不变
    const noNote = path.join(project.dir, 'conclusion-nonote.json')
    fs.writeFileSync(noNote, JSON.stringify({ statuses: { 'SEC-rp3-B06': 'fixed' }, notes: {} }))
    const findingsBefore = fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8')
    const r5 = await main(['report', project.dir, '--run-id', 'rp3', '--conclusion-file', noNote], { home: home.dir })
    assert.equal(r5.code, 2)
    assert.match(JSON.parse(r5.stdout).message, /fixedNote/, '校验错误逐条列出')
    assert.equal(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8'), findingsBefore, '校验不过不写回——findings.json 原样不动（坏状态不落盘）')
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('report：门与校验——没有 scope.json 退 2；缺 coverage → P1（AI 十格未登记）；findings.json 不是合法数组退 2；条目没过校验退 2 并列出错误', async () => {
  const project = makeProject()
  const home = makeDir('sec-orch-home-')
  try {
    const projectDir = project.dir
    const r1 = await main(['report', projectDir, '--run-id', 'nope'], depsFor(home.dir))
    assert.equal(r1.code, 2); assert.equal(JSON.parse(r1.stdout).code, 'SCOPE_MISSING')
    const { project: withScope, runDir } = await prepareProbeRun(home.dir, { runId: 'rv1' })
    const r2 = await main(['report', withScope.dir, '--run-id', 'rv1'], { home: home.dir, now: REPORT_NOW })
    assert.equal(r2.code, 1, '缺 coverage → AI 十格没有任何登记行 → P1（漏做的检查不许被「不适用」盖过去，不许出 P3）')
    const out2 = JSON.parse(r2.stdout)
    assert.equal(out2.level, 'P1'); assert.equal(out2.verdict, '未完成')
    assert.deepEqual(out2.counts, { Critical: 0, Major: 0, Minor: 0, Info: 0, unconfirmed: 0, excluded: 0, fixed: 0, deferred: 0 }, 'findings / baseline / deps 缺视为空')
    const md2 = fs.readFileSync(path.join(runDir, 'security-report.md'), 'utf8')
    assert.match(md2, /未执行：A01（ai）：未登记/, '第 1 节的原因写缺什么（AI 探测十格未登记）')
    assert.equal(md2.split('\n').filter(line => /没做：未登记/.test(line)).length, 10, '矩阵与结论用同一份判定——十格都标未登记')
    assert.match(JSON.parse(fs.readFileSync(path.join(runDir, 'security-report.json'), 'utf8')).deliverySummary.split('\n')[0], /安全结论：未完成（P1：未执行 10 项、未确认线索 0 条）/)
    fs.writeFileSync(path.join(runDir, 'findings.json'), 'findings 内容如下：{"broken": true}')
    const r3 = await main(['report', withScope.dir, '--run-id', 'rv1'], { home: home.dir })
    assert.equal(r3.code, 2)
    const out3 = JSON.parse(r3.stdout)
    assert.equal(out3.code, 'USAGE'); assert.match(out3.message, /findings\.json/)
    assert.ok(!out3.message.includes('findings 内容如下'), '报错不回显文件内容')
    fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify([
      { id: 'SEC-rv1-001', source: 'ai', type: 'idor-write', category: 'A01', title: 't', endpoint: 'POST /x', evidence: { request: 'r', response: 's' }, proposedSeverity: 'Major', verified: false, status: 'finding' },
    ]))
    const r4 = await main(['report', withScope.dir, '--run-id', 'rv1'], { home: home.dir })
    assert.equal(r4.code, 2)
    assert.match(JSON.parse(r4.stdout).message, /verified: true/, '校验错误逐条列出')
    withScope.cleanup()
  } finally {
    project.cleanup(); home.cleanup()
  }
})

test('report：AI 行十格全登记（done / n/a）、基线全 done、没有未确认 → P3 退 0（放行路径不被未登记堵死）', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'rv2' })
  try {
    const areas = ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10']
    const rows = [
      ...areas.map(area => ({ area, by: 'ai', status: area === 'A08' ? 'n/a' : 'done', note: area === 'A08' ? '本技能未覆盖；归 flow-review 静态检查' : 'AI 探测已做' })),
      ...areas.map(area => ({ area, by: 'baseline', status: 'done', note: '基线已做' })),
    ]
    fs.writeFileSync(path.join(runDir, 'coverage.json'), JSON.stringify(rows, null, 2))
    const r = await main(['report', project.dir, '--run-id', 'rv2'], { home: home.dir, now: REPORT_NOW })
    assert.equal(r.code, 0, r.stdout)
    const out = JSON.parse(r.stdout)
    assert.equal(out.level, 'P3'); assert.equal(out.verdict, '通过')
    const md = fs.readFileSync(path.join(runDir, 'security-report.md'), 'utf8')
    assert.ok(!md.includes('未登记'), '显式登记过的格（含 A08 的 n/a）不再补「未登记」')
    assert.match(md, /该手段不涉及此类/, 'scanner 十格没登记仍按「该手段不涉及此类」补 n/a——不触发 P1')
    const json = JSON.parse(fs.readFileSync(path.join(runDir, 'security-report.json'), 'utf8'))
    assert.equal(json.coverage.length, 30)
    assert.match(json.deliverySummary.split('\n')[0], /安全结论：通过（P3）/)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- cleanup 子命令（Task 13）：停容器、收进程、删数据与产物、残留清单——全部走注入的假实现 ----

/** 测试库连接串（thirdnet_e2e → 库名已知且是测试库 → write 模式；与 baseline 用例同一写法） */
const CLEANUP_TEST_CONN = 'Server=127.0.0.1;Database=thirdnet_e2e;User Id=<占位符>;Password=<占位符>;'

/** cleanup 用例的公共准备：测试库连接串（write 模式）+ 端点表删除行 + 凭据 + 跑 target——
 *  e2e/ 一旦存在，运行根就换到 <解决方案根>/e2e/.e2e-runtime，所以矩阵文件必须在 target 之前落盘 */
async function prepareCleanupRun(homeDir, runId) {
  const project = makeProject({ appsettings: { 'appsettings.json': JSON.stringify({ ConnectionString: CLEANUP_TEST_CONN }) } })
  const matrix = path.join(project.dir, 'backend', 'Demo.Admin', 'e2e', 'helpers', 'perm-matrix.mjs')
  fs.mkdirSync(path.dirname(matrix), { recursive: true })
  fs.writeFileSync(matrix, "export const ENDPOINT_MATRIX = [\n  { domain: 'api', method: 'POST', path: '/api/manager/order/delete/{id}', kind: 'permission' },\n]\n")
  const credsFile = path.join(project.dir, 'creds.json')
  fs.writeFileSync(credsFile, JSON.stringify({ accounts: { A: { userName: 'user-a-clean', password: PROBE_PW } } }))
  const t = await main(['target', project.dir, '--url', 'http://127.0.0.1:5000', '--credentials-file', credsFile, '--run-id', runId], depsFor(homeDir))
  assert.equal(t.code, 0, `target 准备应成功：${t.stdout}`)
  const runDir = path.join(runDirOf(project.dir, homeDir), runId)
  assert.equal(readScope(runDir).mode, 'write', '本用例的 write 前提——模式计算变了这里先红')
  return { project, runDir }
}

/** cleanup 的假 capture：docker ps 按 --format 回「ID 名字」行、rm 记录被删的 ID；其余命令失败 */
function cleanupCapture({ psStdout = 'aaa111222333b sec-cl1\n' } = {}) {
  const dockerCalls = []
  const dockerRm = []
  const capture = async (command, args) => {
    dockerCalls.push([command, args])
    if (command === 'docker' && args[0] === 'ps') return { ok: true, code: 0, stdout: psStdout, stderr: '', timedOut: false }
    if (command === 'docker' && args[0] === 'rm') { dockerRm.push(args[2]); return { ok: true, code: 0, stdout: args[2], stderr: '', timedOut: false } }
    return { ok: false, code: 1, stdout: '', stderr: 'unexpected', timedOut: false }
  }
  return { capture, dockerCalls, dockerRm }
}

/** 递归读运行目录下的每个文件，断言都不含令牌与口令 */
function assertNoSecrets(runDir) {
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const child = path.join(current, entry.name)
      if (entry.isDirectory()) walk(child)
      else assert.ok(!fs.readFileSync(child, 'utf8').includes(PROBE_TOKEN) && !fs.readFileSync(child, 'utf8').includes(PROBE_PW), `${path.basename(child)} 不含令牌与口令`)
    }
  }
  walk(runDir)
}

test('cleanup：write + 隔离测试库——杀对上 bornAt 的进程并删 .pid、bornAt 对不上不杀进残留、令牌载体与产物删净、按 created.json 调删除接口、退 0', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareCleanupRun(home.dir, 'cl1')
  try {
    fs.writeFileSync(path.join(runDir, 'created.json'), JSON.stringify([{ method: 'POST', path: '/api/manager/order/create', at: 't', id: 7 }], null, 2))
    for (const [name, text] of Object.entries({ 'context.xml': '<ctx/>', 'zap-alerts.json': '[]', 'zap-history.txt': 'history', 'nuclei.jsonl': '{}\n', 'token.txt': PROBE_TOKEN, 'hdr-auth.txt': `Authorization: Bearer ${PROBE_TOKEN}`, 'repl.txt': `token=${PROBE_TOKEN}` })) {
      fs.writeFileSync(path.join(runDir, name), text)
    }
    fs.mkdirSync(path.join(runDir, 'pids'), { recursive: true })
    const bornOkAt = new Date('2027-01-01T00:00:00.000Z')
    fs.writeFileSync(path.join(runDir, 'pids', 'zap-ok-20270101-000000-0000.pid'), `${JSON.stringify({ pid: 424242, label: 'zap-ok', bornAt: bornOkAt.toISOString() })}\n`)
    fs.writeFileSync(path.join(runDir, 'pids', 'zap-bad-20270101-120000-0000.pid'), `${JSON.stringify({ pid: 424243, label: 'zap-bad', bornAt: '2027-01-01T12:00:00.000Z' })}\n`)
    // name 过滤是子串匹配：sec-cl1 也能命中 sec-cl10——ps 按 --format 回「ID 名字」，实现必须按名字全等核对
    const { capture, dockerCalls, dockerRm } = cleanupCapture({ psStdout: 'aaa111222333b sec-cl1\nbbb222333444a sec-cl10\n' })
    const calls = []
    const killed = []
    const r = await main(['cleanup', project.dir, '--run-id', 'cl1'], {
      home: home.dir,
      capture,
      fetch: probeFetch(calls),
      perSecond: 1000,
      isAlive: () => true,
      startedAt: async () => new Date(bornOkAt.getTime() + 1000),
      kill: async pid => { killed.push(pid); return { ok: true, method: 'taskkill' } },
    })
    assert.equal(r.code, 0, r.stdout)
    const out = JSON.parse(r.stdout)
    assert.equal(out.command, 'cleanup'); assert.equal(out.runId, 'cl1')
    assert.equal(out.done, 10, '7 产物 + 容器 + 数据 + 进程'); assert.equal(out.failed, 0); assert.equal(out.residue, 1)
    assert.equal(fs.existsSync(out.reportPath), true)
    assert.ok(fs.existsSync(path.join(runDir, 'cleanup.md')) && fs.existsSync(path.join(runDir, 'cleanup.json')))
    // 容器：ps 带 --format 回「ID 名字」逐行核对，名字与本轮 sec-cl1 全等的才 rm——
    // 子串命中（name=sec-cl1 也匹配 sec-cl10）的 sec-cl10 的 ID 一次都不许出现
    assert.ok(dockerCalls.some(([command, args]) => command === 'docker' && args[0] === 'ps'
      && args[2] === 'name=sec-cl1' && args[3] === '--format' && args[4] === '{{.ID}} {{.Names}}'))
    assert.deepEqual(dockerRm, ['aaa111222333b'])
    assert.ok(dockerCalls.every(([, args]) => !args.includes('bbb222333444a')), 'sec-cl10 的容器 ID 一次都没出现')
    // 令牌载体（三类通配）与原始产物删净
    for (const name of ['context.xml', 'zap-alerts.json', 'zap-history.txt', 'nuclei.jsonl', 'token.txt', 'hdr-auth.txt', 'repl.txt']) {
      assert.equal(fs.existsSync(path.join(runDir, name)), false, `${name} 已删`)
    }
    // 进程：对上 bornAt 的杀了、.pid 删了；对不上的没杀、.pid 留着、进残留
    assert.deepEqual(killed, [424242])
    assert.equal(fs.existsSync(path.join(runDir, 'pids', 'zap-ok-20270101-000000-0000.pid')), false, '杀掉的进程删掉 .pid 文件')
    assert.equal(fs.existsSync(path.join(runDir, 'pids', 'zap-bad-20270101-120000-0000.pid')), true, '没杀的不删')
    // 数据项：登录一次 + 按 created.json 的 id 调同模块删除行
    const deleteCalls = calls.filter(call => String(call.url).includes('/api/manager/order/delete/'))
    assert.equal(deleteCalls.length, 1)
    assert.ok(String(deleteCalls[0].url).endsWith('/api/manager/order/delete/7'))
    assert.equal(deleteCalls[0].init.method, 'POST')
    assert.equal(deleteCalls[0].init.headers.authorization, `Bearer ${PROBE_TOKEN}`)
    // cleanup.json / cleanup.md：隔离测试库不写提示、固定种类逐类、残留一条
    const json = JSON.parse(fs.readFileSync(path.join(runDir, 'cleanup.json'), 'utf8'))
    assert.equal(json.runId, 'cl1'); assert.equal(json.isTestDatabase, true)
    assert.equal(json.done.length, 10); assert.equal(json.failed.length, 0)
    assert.deepEqual(json.residue.filter(entry => entry.note !== '无').map(entry => entry.kind), ['process'])
    assert.ok(json.residue.some(entry => entry.note.includes('424243') && entry.note.includes('未杀')))
    const md = fs.readFileSync(path.join(runDir, 'cleanup.md'), 'utf8')
    for (const kind of ['操作日志（OperLog）', '审计日志', '软删除行', '上传文件', '缓存键']) assert.ok(md.includes(`${kind}：`), `固定种类逐类：${kind}`)
    assert.ok(!md.includes('非隔离测试库'), '隔离测试库不写提示')
    assert.match(md, /## 残留清单（1 条）/)
    // 全程运行目录任何文件不含令牌 / 口令；stdout 也不含
    assertNoSecrets(runDir)
    assert.ok(!r.stdout.includes(PROBE_TOKEN) && !r.stdout.includes(PROBE_PW))
  } finally { project.cleanup(); home.cleanup() }
})

test('cleanup：没有 scope.json——进程 / 容器 / 产物照清、数据项进残留「没有 scope，未删」、退 0、md 注明非隔离测试库', async () => {
  const home = makeDir('sec-orch-home-')
  const project = makeProject()
  try {
    const runDir = path.join(runDirOf(project.dir, home.dir), 'cl2')
    fs.mkdirSync(runDir, { recursive: true })
    fs.writeFileSync(path.join(runDir, 'created.json'), JSON.stringify([{ method: 'POST', path: '/api/manager/order/create', at: 't', id: 3 }]))
    fs.writeFileSync(path.join(runDir, 'token.txt'), PROBE_TOKEN)
    const { capture } = cleanupCapture({ psStdout: '  \n' })
    const calls = []
    const r = await main(['cleanup', project.dir, '--run-id', 'cl2'], { home: home.dir, capture, fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 0, r.stdout)
    assert.equal(calls.length, 0, '没有 scope 不登录、一个包都不发')
    assert.equal(fs.existsSync(path.join(runDir, 'token.txt')), false, '令牌载体照删')
    const json = JSON.parse(fs.readFileSync(path.join(runDir, 'cleanup.json'), 'utf8'))
    assert.equal(json.isTestDatabase, null)
    assert.ok(json.residue.some(entry => entry.kind === 'data' && /没有 scope，未删/.test(entry.note)))
    assert.match(fs.readFileSync(path.join(runDir, 'cleanup.md'), 'utf8'), /非隔离测试库，残留如实列出，由用户决定是否手工清/)
    assert.equal(JSON.parse(r.stdout).residue, 1)
  } finally { project.cleanup(); home.cleanup() }
})

test('cleanup：只读模式——数据项进残留「只读模式不删」、不登录不发请求、退 0', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'cl3' })
  try {
    fs.writeFileSync(path.join(runDir, 'created.json'), JSON.stringify([{ method: 'POST', path: '/api/manager/order/create', at: 't', id: 3 }]))
    const { capture } = cleanupCapture({ psStdout: '' })
    const calls = []
    const r = await main(['cleanup', project.dir, '--run-id', 'cl3'], { home: home.dir, capture, fetch: probeFetch(calls), perSecond: 1000 })
    assert.equal(r.code, 0, r.stdout)
    assert.equal(calls.length, 0, '只读模式不删数据、不登录')
    const json = JSON.parse(fs.readFileSync(path.join(runDir, 'cleanup.json'), 'utf8'))
    assert.equal(json.isTestDatabase, false, '占位连接串 → 库名未知 → 非隔离测试库')
    assert.ok(json.residue.some(entry => entry.kind === 'data' && /只读模式不删/.test(entry.note)))
    assert.match(fs.readFileSync(path.join(runDir, 'cleanup.md'), 'utf8'), /非隔离测试库/)
  } finally { project.cleanup(); home.cleanup() }
})

test('cleanup：docker 不可用——不碰任何容器、残留「容器无法核对（docker 不可用）」、其余照做退 0', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'cl4' })
  try {
    const dockerCalls = []
    const capture = async (command, args) => { dockerCalls.push([command, args]); return { ok: false, code: null, stdout: '', stderr: 'docker: command not found', timedOut: false } }
    const r = await main(['cleanup', project.dir, '--run-id', 'cl4'], { home: home.dir, capture })
    assert.equal(r.code, 0, r.stdout)
    assert.equal(dockerCalls.filter(([command, args]) => command === 'docker' && args[0] === 'rm').length, 0, '容器一个都不碰')
    const json = JSON.parse(fs.readFileSync(path.join(runDir, 'cleanup.json'), 'utf8'))
    assert.ok(json.residue.some(entry => entry.kind === 'container' && entry.note.includes('容器无法核对（docker 不可用）')))
    assert.equal(json.done.filter(entry => entry.kind === 'container').length, 0)
  } finally { project.cleanup(); home.cleanup() }
})

test('cleanup：docker ps 名字全等核对——子串命中的别的轮次容器（xsec-cl6y）不碰、也不算本轮残留', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'cl6' })
  try {
    // name 过滤是子串匹配：xsec-cl6y 也会被 ps 回来——名字不全等 sec-cl6y 的绝不碰，且不是本轮的残留
    const { capture, dockerRm } = cleanupCapture({ psStdout: 'cccc111222333a xsec-cl6y\n' })
    const r = await main(['cleanup', project.dir, '--run-id', 'cl6'], { home: home.dir, capture })
    assert.equal(r.code, 0, r.stdout)
    assert.deepEqual(dockerRm, [], '名字不全等的容器一个都不碰')
    const json = JSON.parse(fs.readFileSync(path.join(runDir, 'cleanup.json'), 'utf8'))
    assert.equal(json.residue.filter(entry => entry.kind === 'container' && entry.note !== '无').length, 0, '别人的容器不算本轮残留')
  } finally { project.cleanup(); home.cleanup() }
})

test('cleanup：docker ps 回的名字带前导斜杠（/sec-<runId> 形态）——剥掉后全等照样收进 rm', async () => {
  const home = makeDir('sec-orch-home-')
  const { project } = await prepareProbeRun(home.dir, { runId: 'cl8' })
  try {
    const { capture, dockerRm } = cleanupCapture({ psStdout: 'eeee111222333f /sec-cl8\n' })
    const r = await main(['cleanup', project.dir, '--run-id', 'cl8'], { home: home.dir, capture })
    assert.equal(r.code, 0, r.stdout)
    assert.deepEqual(dockerRm, ['eeee111222333f'], '带前导斜杠的本轮容器名剥掉后照样被收进')
  } finally { project.cleanup(); home.cleanup() }
})

test('cleanup：docker ps 输出行不是「ID 名字」形状（混入警告 / 本轮名字但 ID 形状不对）——不碰、计残留', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareProbeRun(home.dir, { runId: 'cl7' })
  try {
    const { capture, dockerRm } = cleanupCapture({ psStdout: 'warning: something odd\nzz-not-hex sec-cl7\nddd111222333a sec-cl7\n' })
    const r = await main(['cleanup', project.dir, '--run-id', 'cl7'], { home: home.dir, capture })
    assert.equal(r.code, 0, r.stdout)
    assert.deepEqual(dockerRm, ['ddd111222333a'], '只有「ID 名字」形状且名字全等、ID 形状合法的行交给 rm')
    const json = JSON.parse(fs.readFileSync(path.join(runDir, 'cleanup.json'), 'utf8'))
    const note = json.residue.find(entry => entry.kind === 'container' && entry.note !== '无')
    assert.ok(note !== undefined && note.note.includes('『ID 名字』形状（可能混入警告）'), JSON.stringify(json.residue))
    assert.ok(note.note.includes('2'), '两行无法识别的都计入')
  } finally { project.cleanup(); home.cleanup() }
})

test('cleanup：删除接口回 500 → failed 带状态码、退 1；随后 report 的第 7 节摘出残留摘要（不再是占位文案）', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareCleanupRun(home.dir, 'cl5')
  try {
    fs.writeFileSync(path.join(runDir, 'created.json'), JSON.stringify([{ method: 'POST', path: '/api/manager/order/create', at: 't', id: 7 }]))
    const calls = []
    const fetch = async (url, init) => {
      calls.push({ url: String(url), init })
      if (String(url).includes('/public-login')) return new Response(JSON.stringify({ access_token: PROBE_TOKEN }), { status: 200, headers: { 'content-type': 'application/json' } })
      return new Response('服务器错误', { status: 500 })
    }
    const { capture } = cleanupCapture({ psStdout: '' })
    const r = await main(['cleanup', project.dir, '--run-id', 'cl5'], { home: home.dir, capture, fetch, perSecond: 1000, isAlive: () => false })
    assert.equal(r.code, 1, r.stdout)
    const out = JSON.parse(r.stdout)
    assert.equal(out.failed, 1); assert.equal(out.done, 0); assert.equal(out.residue, 0)
    const json = JSON.parse(fs.readFileSync(path.join(runDir, 'cleanup.json'), 'utf8'))
    assert.deepEqual(json.failed, [{ kind: 'data', action: 'delete', target: '/api/manager/order/delete/7', error: 'HTTP 500' }])
    // 随后 report：第 7 节残留清单摘 cleanup.json（删不成的也是残留）
    const rep = await main(['report', project.dir, '--run-id', 'cl5'], { home: home.dir, now: REPORT_NOW })
    assert.equal(rep.code, 1, rep.stdout)
    const md = fs.readFileSync(path.join(runDir, 'security-report.md'), 'utf8')
    assert.ok(md.includes('### 残留清单'))
    assert.match(md, /清理：完成 0 项、失败 1 项、残留 1 条（详见 cleanup\.md）/)
    assert.match(md, /- \[data\] delete \/api\/manager\/order\/delete\/7 失败：HTTP 500/)
    assert.ok(!md.includes('（cleanup 执行后摘 cleanup.md 的残留清单）'), '不再是占位文案')
    assert.ok(!md.includes(PROBE_TOKEN) && !md.includes(PROBE_PW), '摘要不带令牌与口令')
    // 没跑 cleanup 的轮次保持占位文案（同一项目另一个 runId）
    const { project: p2, runDir: runDir2 } = await prepareProbeRun(home.dir, { runId: 'cl5b' })
    try {
      const rep2 = await main(['report', p2.dir, '--run-id', 'cl5b'], { home: home.dir, now: REPORT_NOW })
      assert.match(fs.readFileSync(path.join(runDir2, 'security-report.md'), 'utf8'), /（cleanup 执行后摘 cleanup\.md 的残留清单）/, '没有 cleanup.json 保持占位')
    } finally { p2.cleanup() }
  } finally { project.cleanup(); home.cleanup() }
})

test('cleanup：重跑幂等——第一次删除 200、第二次对已删对象回 404 记「已不存在」进 done、两次都退 0，created.json 不被改动', async () => {
  const home = makeDir('sec-orch-home-')
  const { project, runDir } = await prepareCleanupRun(home.dir, 'cl8')
  try {
    fs.writeFileSync(path.join(runDir, 'created.json'), JSON.stringify([{ method: 'POST', path: '/api/manager/order/create', at: 't', id: 7 }], null, 2))
    const { capture } = cleanupCapture({ psStdout: '' })
    const fetchOf = status => async (url, init) => {
      if (String(url).includes('/public-login')) return new Response(JSON.stringify({ access_token: PROBE_TOKEN }), { status: 200, headers: { 'content-type': 'application/json' } })
      return new Response(status === 200 ? 'ok' : 'not found', { status })
    }
    const first = await main(['cleanup', project.dir, '--run-id', 'cl8'], { home: home.dir, capture, fetch: fetchOf(200), perSecond: 1000 })
    assert.equal(first.code, 0, first.stdout)
    assert.equal(JSON.parse(first.stdout).done, 1, '第一次真删成')
    const createdBefore = fs.readFileSync(path.join(runDir, 'created.json'), 'utf8')
    const second = await main(['cleanup', project.dir, '--run-id', 'cl8'], { home: home.dir, capture, fetch: fetchOf(404), perSecond: 1000 })
    assert.equal(second.code, 0, second.stdout)
    const out = JSON.parse(second.stdout)
    assert.equal(out.failed, 0, '已不在不算 failed')
    assert.equal(out.done, 1); assert.equal(out.residue, 0)
    const json = JSON.parse(fs.readFileSync(path.join(runDir, 'cleanup.json'), 'utf8'))
    assert.deepEqual(json.done, [{ kind: 'data', action: 'delete', target: '/api/manager/order/delete/7', note: '已不存在（HTTP 404）' }])
    assert.deepEqual(json.failed, [])
    assert.equal(fs.readFileSync(path.join(runDir, 'created.json'), 'utf8'), createdBefore, 'created.json 是本轮证据，cleanup 不清不改')
    const md = fs.readFileSync(path.join(runDir, 'cleanup.md'), 'utf8')
    assert.match(md, /已不存在（HTTP 404）/)
    assert.match(md, /软删除行：无/, '「已不存在」的条目没真删过，不推定软删除残留')
  } finally { project.cleanup(); home.cleanup() }
})

test('cleanup：运行目录不存在 → 退 2；缺 --run-id → 退 2', async () => {
  const home = makeDir('sec-orch-home-')
  const project = makeProject()
  try {
    const r = await main(['cleanup', project.dir, '--run-id', 'cl9'], depsFor(home.dir))
    assert.equal(r.code, 2)
    assert.equal(JSON.parse(r.stdout).code, 'USAGE')
    assert.match(JSON.parse(r.stdout).message, /运行目录不存在/)
    const r2 = await main(['cleanup', project.dir], depsFor(home.dir))
    assert.equal(r2.code, 2)
  } finally { project.cleanup(); home.cleanup() }
})

// ---- scan 子命令（计划 03 Task 4）：门、端点表排除、令牌经文件、候选并入 findings ----

/** scan 用例共用的项目根：只是 runRoot 的输入（本轮 home 每次现建，运行目录不会带着 scope.json） */
const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-orch-proj-'))
/** scan 用例的凭据文件：scope.credentialsFile 指过去，账号 A 由 loadCredentials 现读（凭据不进 scope.json） */
const credFile = (() => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sec-orch-cred-')), 'creds.json')
  fs.writeFileSync(file, JSON.stringify({ accounts: { A: { userName: 'a', password: 'p' } } }))
  return file
})()
/** scan 的假登录：登录路径回固定令牌 T0K（简报口径），其余请求回 200 */
const fakeLogin = async url => String(url).includes('/public-login')
  ? new Response(JSON.stringify({ access_token: 'T0K', must_change_password: false }), { status: 200 })
  : new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
/** fixtures/ 下的夹具路径与文本（与 sec-zap.test.mjs 同款） */
const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const fixtureText = name => fs.readFileSync(path.join(scriptDir, 'fixtures', name), 'utf8')

test('loadEndpointRows / protectedPathsOf / opsSecretPaths', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-rows-'))
  fs.mkdirSync(path.join(dir, 'e2e', 'helpers'), { recursive: true }); fs.mkdirSync(path.join(dir, 'e2e', 'business'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'e2e', 'helpers', 'perm-matrix.mjs'), "export const ENDPOINT_MATRIX = [\n  { domain: 'auth', method: 'POST', path: '/api/manager/auth/logout', kind: 'bare', destructive: true },\n  { domain: 'sys', method: 'GET', path: '/api/manager/user/list', kind: 'permission', probe: { expect: 200 } },\n  { domain: 'api', method: 'GET', path: '/api/admin/config/reload', kind: 'ops-secret' },\n]")
  fs.writeFileSync(path.join(dir, 'e2e', 'business', 'permission-matrix.mjs'), "export const PROJECT_MATRIX_ROWS = [\n  { domain: 'sys', method: 'GET', path: '/api/manager/user/list', kind: 'login', probe: { expect: 200 }, note: '覆盖' },\n  { domain: 'sys', method: 'GET', path: '/api/manager/report/list', kind: 'permission', probe: { expect: 200 } },\n]")
  const rows = loadEndpointRows({ adminSolutionRoot: dir })
  assert.equal(rows.length, 4); assert.equal(rows.find(r => r.path === '/api/manager/user/list').kind, 'login')
  assert.deepEqual(protectedPathsOf(rows).sort(), ['/api/manager/report/list', '/api/manager/user/list'])
  assert.deepEqual(protectedPathsOf([]), ['/api/manager/auth/info'])
  assert.deepEqual(opsSecretPaths(rows), ['/api/admin/config/reload']); assert.deepEqual(opsSecretPaths(rows, { opsSecret: 'x' }), [])
})
test('toFinding / mergeScannerFindings：候选进 findings 为未确认；只替换本轮跑过的工具', () => {
  const zap = [{ id: 'zap:40012:/x:q', source: 'zap', category: 'xss', title: 't', endpoint: '/x', evidence: 'e', confidence: 'Medium', rawSeverity: 'High' }]
  const nuc = [{ id: 'nuclei:tpl:/y', source: 'nuclei', category: 'other', title: 'n', endpoint: '/y', evidence: 'e', confidence: 'High', rawSeverity: 'Critical' }]
  const old = [{ id: 'SEC-old-n', source: 'nuclei', status: 'unconfirmed' }, { id: 'SEC-old-ai', source: 'ai', status: 'finding' }]
  const merged = mergeScannerFindings(old, [{ tool: 'zap', candidates: zap }], 'r1')
  assert.deepEqual(merged.map(f => f.id), ['SEC-old-n', 'SEC-old-ai', 'SEC-r1-S001'])
  const f = merged[2]
  assert.equal(f.source, 'zap'); assert.equal(f.type, 'xss'); assert.equal(f.category, 'A03'); assert.equal(f.proposedSeverity, 'Major'); assert.equal(f.verified, false); assert.equal(f.status, 'unconfirmed'); assert.equal(f.candidateId, 'zap:40012:/x:q')
  const both = mergeScannerFindings(merged, [{ tool: 'zap', candidates: zap }, { tool: 'nuclei', candidates: nuc }], 'r1')
  assert.deepEqual(both.map(x => x.id), ['SEC-old-ai', 'SEC-r1-S001', 'SEC-r1-S002']); assert.equal(both[2].proposedSeverity, 'Critical')
  const again = mergeScannerFindings(both, [{ tool: 'zap', candidates: zap }, { tool: 'nuclei', candidates: nuc }], 'r1')
  assert.equal(again.length, 3); assert.equal(again.filter(x => x.source === 'nuclei').length, 1)
})
test('toFinding：evidence 非空原样进 request、空 / 空白则占位文本——扫描器没给证据的候选也要能进报告', () => {
  // report 的校验要求 evidence 的 request / response 至少一个非空：占位兜底是这条主链路的守门
  const withEvidence = toFinding({ id: 'zap:40012:/a', source: 'zap', category: 'xss', title: 't', endpoint: '/a', evidence: 'GET /a inputVector=param attack=<x>', confidence: 'Medium', rawSeverity: 'High' }, 'rx', 1)
  assert.equal(withEvidence.evidence.request, 'GET /a inputVector=param attack=<x>'); assert.equal(withEvidence.evidence.response, '')
  const empty = toFinding({ id: 'zap:6:/b', source: 'zap', category: 'path-traversal', title: 'u', endpoint: '/b', evidence: '', confidence: 'Unknown', rawSeverity: 'High' }, 'rx', 2)
  assert.equal(empty.evidence.request, '<扫描器未给出证据文本>'); assert.equal(empty.category, 'A03')
  const blank = toFinding({ id: 'nuclei:tpl:/c', source: 'nuclei', category: 'other', title: 'v', endpoint: '/c', evidence: '   ', confidence: 'Unknown', rawSeverity: 'Unknown' }, 'rx', 3)
  assert.equal(blank.evidence.request, '<扫描器未给出证据文本>')
  assert.equal(blank.proposedSeverity, 'Info', '原始级别认不出落 Info——validateFindings 的四级之内')
})
test('scan：非测试库 → ZAP skipped（固定文案）、nuclei 带头文件照跑、退出 0、coverage 记 scanner 行、report 给 P1', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-home-')); const dir = path.join(runDirOf('/p', home), 'r1')
  writeScope(dir, buildScope({ runId: 'r1', projectRoot: '/p', target: { url: 'http://127.0.0.1:5000', tier: 'local', environment: 'Development' }, database: { known: true, names: ['app_dev'], isTest: false, placeholder: false }, credentialsFile: credFile }))
  const calls = []
  const capture = async (cmd, args) => { calls.push([cmd, fs.existsSync(path.join(dir, 'hdr-nuclei.txt'))]); return { ok: true, code: 0, stdout: JSON.stringify({ duration: '1m0s', errors: 0, hosts: 1, matched: 0, percent: 100, requests: 12, rps: 1, startedAt: '', templates: 10, total: 12 }), stderr: '', timedOut: false } }
  const deps = { capture, fetch: fakeLogin, home, tools: { docker: 'ok', zap: 'image', nuclei: 'ok' } }
  const r = await scanCommand({ projectRoot: '/p', options: { runId: 'r1' }, deps })
  assert.equal(r.code, 0); assert.deepEqual(calls, [['nuclei', true]])
  assert.deepEqual(r.output.ran, ['nuclei']); assert.match(r.output.skipped[0].reason, /只在隔离测试库环境跑/)
  const cov = JSON.parse(fs.readFileSync(path.join(dir, 'coverage.json'), 'utf8')).filter(c => c.by === 'scanner')
  assert.deepEqual(cov.map(c => c.status).sort(), ['done', 'not_done'])
  const rep = await reportCommand({ projectRoot: '/p', options: { runId: 'r1' }, deps })
  assert.equal(rep.output.level, 'P1'); assert.equal(rep.output.verdict, '未完成')
  const md = fs.readFileSync(rep.output.reportPath, 'utf8')
  assert.match(md, /ZAP：未完成（ZAP 接口扫描只在隔离测试库环境跑/); assert.match(md, /nuclei：完成/); assert.doesNotMatch(md, /无（AI 探测与基线照跑）/)
})
test('scan --only zap（隔离测试库）：ZAP 经 runZapScan 跑通——候选并入 findings、coverage 记 done、令牌只在两个载体文件里、先存日志再删容器', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-home-')); const dir = path.join(runDirOf('/p', home), 'r4')
  writeScope(dir, buildScope({ runId: 'r4', projectRoot: '/p', target: { url: 'http://127.0.0.1:5000', tier: 'local', environment: 'Development' }, database: { known: true, names: ['app_e2e'], isTest: true, placeholder: false }, credentialsFile: credFile }))
  const docker = fakeDocker()
  const r = await scanCommand({ projectRoot: '/p', options: { runId: 'r4', only: 'zap' }, deps: { capture: docker.capture, fetch: fakeLogin, home, tools: { docker: 'ok', zap: 'image', nuclei: 'ok' }, sleep: async () => {}, platform: 'win32' } })
  assert.equal(r.code, 0); assert.deepEqual(r.output.ran, ['zap']); assert.equal(r.output.candidates.zap, parseZapAlerts(fixtureText('zap-alerts-sample.json')).length)
  const findings = JSON.parse(fs.readFileSync(path.join(dir, 'findings.json'), 'utf8'))
  assert.ok(findings.length > 0 && findings.every(f => f.source === 'zap' && f.status === 'unconfirmed' && f.verified === false))
  const scan = JSON.parse(fs.readFileSync(path.join(dir, 'scan.json'), 'utf8'))
  assert.equal(scan.outcomes.length, 1); assert.equal(scan.outcomes[0].tool, 'zap'); assert.equal(scan.outcomes[0].stats.urls, 7)
  const cov = JSON.parse(fs.readFileSync(path.join(dir, 'coverage.json'), 'utf8')).filter(c => c.by === 'scanner')
  assert.deepEqual(cov.map(c => [c.area, c.status]), [['all', scan.outcomes[0].status === 'completed' ? 'done' : 'not_done']]); assert.match(cov[0].note, /ZAP：\d+ 个 URL/)
  assert.ok(fs.existsSync(path.join(dir, 'zap-mount', 'repl.txt'))); assert.ok(!fs.existsSync(path.join(dir, 'hdr-nuclei.txt')))
  for (const name of ['zap-api.log', 'zap-history.txt', 'zap.log', 'scan.json', 'scan.md']) assert.equal(tokenHits(fs.readFileSync(path.join(dir, name), 'utf8'), 'T0K'), 0, name)
  assert.ok(docker.order.lastIndexOf('rm') > docker.order.lastIndexOf('logs'))
  // 修正轮 1：候选 → report 的全链路——findings.json 里的扫描器候选要能进报告（未确认线索条数对上候选数、
  // 「扫描器与版本」一行按 scannerLines 的词汇写）；报告非 P3 退 1
  const rep = await reportCommand({ projectRoot: '/p', options: { runId: 'r4' }, deps: { home } })
  assert.equal(rep.code, 1)
  assert.equal(rep.output.level, 'P1'); assert.equal(rep.output.verdict, '未完成')
  const reportMd = fs.readFileSync(rep.output.reportPath, 'utf8')
  assert.match(reportMd, new RegExp(`未确认线索（${r.output.candidates.zap} 条）`))
  assert.match(reportMd, /- \*\*SEC-r4-S001\*\*/, '第一条候选进未确认线索清单')
  assert.match(reportMd, /扫描器与版本：ZAP 2\.17\.1：完成/)
})
test('scan --only nuclei：nuclei 不可用 → skipped、不登录（没有要跑的工具就不取令牌）、什么都没跑、退出 0；没有 scope.json → 退 2', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-home-')); const dir = path.join(runDirOf('/p', home), 'r2')
  writeScope(dir, buildScope({ runId: 'r2', projectRoot: '/p', target: { url: 'http://127.0.0.1:5000', tier: 'local', environment: 'Development' }, database: { known: true, names: ['app_e2e'], isTest: true, placeholder: false }, credentialsFile: credFile }))
  let logins = 0; const fetch = async (url) => { if (String(url).endsWith('/public-login')) logins++; return new Response(JSON.stringify({ access_token: 'T0K', must_change_password: false }), { status: 200 }) }
  const capture = async () => { throw new Error('不该跑') }
  const r = await scanCommand({ projectRoot: '/p', options: { runId: 'r2', only: 'nuclei' }, deps: { capture, fetch, home, tools: { docker: 'ok', zap: 'image', nuclei: 'missing' } } })
  assert.equal(r.code, 0); assert.deepEqual(r.output.ran, []); assert.equal(logins, 0); assert.match(r.output.skipped[0].reason, /nuclei 未安装/)
  const r2 = await main(['scan', projectDir, '--run-id', 'nope'], { capture, fetch: fakeLogin, home })
  assert.equal(r2.code, 2); assert.equal(JSON.parse(r2.stdout).code, 'SCOPE_MISSING')
})
test('scan：生产只读不登录（防锁号）——ZAP 被环境门挡下，nuclei 不带头文件照跑，tokenReason 记明', async () => {
  // scope 照 baseline 用例里「生产只读」的夹具写：非回环 + 生产声明与授权 → production-readonly
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-home-')); const dir = path.join(runDirOf('/p', home), 'r5')
  writeScope(dir, buildScope({
    runId: 'r5', projectRoot: '/p',
    target: { url: 'http://10.0.0.8:5000', tier: 'remote', environment: 'Production' },
    database: { known: false, names: [], placeholder: true, isTest: false },
    decision: { authorized: true, environmentType: 'production', productionAcknowledged: true, statement: '测试用生产声明' },
    credentialsFile: credFile,
  }))
  const calls = []
  const capture = async (cmd, args) => { calls.push([cmd, fs.existsSync(path.join(dir, 'hdr-nuclei.txt'))]); return { ok: true, code: 0, stdout: JSON.stringify({ duration: '1m0s', errors: 0, hosts: 1, matched: 0, percent: 100, requests: 12, rps: 1, startedAt: '', templates: 10, total: 12 }), stderr: '', timedOut: false } }
  let logins = 0
  const fetch = async (url) => { if (String(url).includes('/public-login')) logins++; return new Response(JSON.stringify({ access_token: 'T0K' }), { status: 200 }) }
  const r = await scanCommand({ projectRoot: '/p', options: { runId: 'r5' }, deps: { capture, fetch, home, tools: { docker: 'ok', zap: 'image', nuclei: 'ok' } } })
  assert.equal(r.code, 0)
  assert.equal(logins, 0, '生产只读不发登录请求：fetch 没收到登录路径')
  assert.match(r.output.skipped[0].reason, /只在隔离测试库环境跑/)
  assert.ok(r.output.ran.includes('nuclei'))
  assert.deepEqual(calls, [['nuclei', false]], 'capture 收到 nuclei 调用时 hdr-nuclei.txt 不存在（没令牌就不写头文件）')
  const scan = JSON.parse(fs.readFileSync(path.join(dir, 'scan.json'), 'utf8'))
  assert.equal(scan.tokenReason, '生产只读模式下不发登录请求（防锁号）')
  const scannerRows = JSON.parse(fs.readFileSync(path.join(dir, 'coverage.json'), 'utf8')).filter(c => c.by === 'scanner' && c.area === 'all')
  const nucleiRow = scannerRows.filter(c => String(c.note).startsWith('nuclei'))
  assert.match(nucleiRow[0].note, /未认证/)
  const zapRow = scannerRows.filter(c => String(c.note).startsWith('ZAP：'))
  assert.match(zapRow[0].note, /^ZAP：ZAP 接口扫描只在隔离测试库环境跑/, 'coverage 未完成 / 没跑成的备注以工具名开头（与 completed 的备注、scannerLines 同一写法）')
})
test('scan --only zap：Docker 不可用 / 镜像缺失 / 只有本机 ZAP / 没有凭据文件 → 各自的固定文案，什么都没跑', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-home-')); const dir = path.join(runDirOf('/p', home), 'r3')
  for (const [tools, cred, re] of [
    [{ docker: 'daemon-down', zap: 'image', nuclei: 'ok' }, credFile, /Docker 不可用（daemon-down）/],
    [{ docker: 'ok', zap: 'missing', nuclei: 'ok' }, credFile, /ZAP 未安装/],
    [{ docker: 'ok', zap: 'local', nuclei: 'ok' }, credFile, /只支持 Docker 镜像/],
    [{ docker: 'ok', zap: 'image', nuclei: 'ok' }, null, /没有凭据文件/],
  ]) {
    writeScope(dir, buildScope({ runId: 'r3', projectRoot: '/p', target: { url: 'http://127.0.0.1:5000', tier: 'local', environment: 'Development' }, database: { known: true, names: ['app_e2e'], isTest: true, placeholder: false }, credentialsFile: cred }))
    const r = await scanCommand({ projectRoot: '/p', options: { runId: 'r3', only: 'zap' }, deps: { capture: async () => { throw new Error('不该跑') }, fetch: fakeLogin, home, tools } })
    assert.equal(r.code, 0); assert.deepEqual(r.output.ran, []); assert.match(r.output.skipped[0].reason, re)
  }
})
test('parseArgs：scan 的五个选项（分钟数转成正整数）；取值不对 / 未知命令仍 USAGE', () => {
  const p = parseArgs(['scan', '/p', '--run-id', 'r1', '--only', 'zap', '--zap-rules', '40012,40018', '--zap-timeout', '20', '--nuclei-timeout', '5'])
  assert.equal(p.command, 'scan'); assert.deepEqual([p.options.only, p.options.zapRules, p.options.zapTimeout, p.options.nucleiTimeout], ['zap', '40012,40018', 20, 5])
  for (const bad of [['scans', '/p'], ['scan', '/p'], ['scan', '/p', '--only', 'burp'], ['scan', '/p', '--run-id', 'r1', '--zap-timeout', '0'], ['scan', '/p', '--run-id', 'r1', '--zap-timeout', 'x'], ['scan', '/p', '--run-id', 'r1', '--nuclei-timeout', '2.5'], ['scan', '/p', '--run-id', 'r1', '--zap-rules', '40012,x'], ['scan', '/p', '--run-id', 'r1', '--endpoints-file', 'x.json']]) {
    assert.throws(() => parseArgs(bad), /USAGE/, bad.join(' '))
  }
})
test('scan --only nuclei（隔离测试库）：令牌只在 hdr-nuclei.txt——findings / coverage / scan.json / scan.md / stdout 全部 0 命中', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-home-')); const dir = path.join(runDirOf('/p', home), 'r6')
  writeScope(dir, buildScope({ runId: 'r6', projectRoot: '/p', target: { url: 'http://127.0.0.1:5000', tier: 'local', environment: 'Development' }, database: { known: true, names: ['app_e2e'], isTest: true, placeholder: false }, credentialsFile: credFile }))
  // 上一轮的旧条目里埋着令牌：只替换跑过的工具的旧条目，正好把它们清出去
  fs.writeFileSync(path.join(dir, 'findings.json'), JSON.stringify([
    { id: 'SEC-r6-old', source: 'nuclei', type: 'other', category: null, title: '带令牌的旧候选 T0K', endpoint: '/x', evidence: { request: 'Bearer T0K', response: '' }, proposedSeverity: 'Info', verified: false, status: 'unconfirmed' },
  ], null, 2))
  fs.writeFileSync(path.join(dir, 'coverage.json'), JSON.stringify([{ area: 'all', by: 'scanner', status: 'not_done', note: '上一轮：Bearer T0K' }], null, 2))
  const capture = async () => ({ ok: true, code: 0, stdout: JSON.stringify({ duration: '1m0s', errors: 0, hosts: 1, matched: 0, percent: 100, requests: 12, rps: 1, startedAt: '', templates: 10, total: 12 }), stderr: '', timedOut: false })
  const r = await main(['scan', '/p', '--run-id', 'r6', '--only', 'nuclei'], { capture, fetch: fakeLogin, home, tools: { docker: 'ok', zap: 'image', nuclei: 'ok' } })
  assert.equal(r.code, 0, r.stdout)
  assert.equal(tokenHits(r.stdout, 'T0K'), 0, 'stdout 不含令牌')
  assert.equal(fs.readFileSync(path.join(dir, 'hdr-nuclei.txt'), 'utf8'), 'Authorization: Bearer T0K\n', '唯一的令牌载体是 nuclei 的头文件')
  for (const name of ['findings.json', 'coverage.json', 'scan.json', 'scan.md']) {
    assert.equal(tokenHits(fs.readFileSync(path.join(dir, name), 'utf8'), 'T0K'), 0, `${name} 0 命中（旧条目里的令牌被整组替换掉）`)
  }
})
test('scan：门按序第一条命中——Docker 门 / 镜像门与环境门同时成立时，skipped 只有工具门那一条', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-home-')); const dir = path.join(runDirOf('/p', home), 'r8')
  // 库门与环境门也命中（environment 'Production' 且 isTest false）——按序 Docker 门 / 镜像门在前，第一条命中即定
  for (const [tools, re] of [
    [{ docker: 'daemon-down', zap: 'image', nuclei: 'ok' }, /^Docker 不可用（daemon-down）：本轮不跑 ZAP$/],
    [{ docker: 'ok', zap: 'missing', nuclei: 'ok' }, /^ZAP 未安装（Docker 里没有镜像）：本轮不跑 ZAP$/],
  ]) {
    writeScope(dir, buildScope({ runId: 'r8', projectRoot: '/p', target: { url: 'http://127.0.0.1:5000', tier: 'local', environment: 'Production' }, database: { known: true, names: ['app_prod'], isTest: false, placeholder: false }, credentialsFile: credFile }))
    const r = await scanCommand({ projectRoot: '/p', options: { runId: 'r8', only: 'zap' }, deps: { capture: async () => { throw new Error('不该跑') }, fetch: fakeLogin, home, tools } })
    assert.equal(r.code, 0); assert.deepEqual(r.output.ran, [])
    assert.equal(r.output.skipped.length, 1, '只记按序第一条命中的门')
    assert.match(r.output.skipped[0].reason, re)
  }
})
test('scan --only zap：容器起不来且 stderr 带本机绝对路径——scan.json / scan.md / coverage.json / stdout 四处都打码成 <路径>', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-home-')); const dir = path.join(runDirOf('/p', home), 'r7')
  writeScope(dir, buildScope({ runId: 'r7', projectRoot: '/p', target: { url: 'http://127.0.0.1:5000', tier: 'local', environment: 'Development' }, database: { known: true, names: ['app_e2e'], isTest: true, placeholder: false }, credentialsFile: credFile }))
  // 假 docker 的 run 失败、stderr 首行同时带两种形态的本机路径（Windows 盘符与 Git Bash 风格）——
  // fixtures/fake-zap-docker.mjs 的 startFails 是固定文案，这里包一层只改 run 的回答，其余交给夹具
  const docker = fakeDocker()
  const capture = async (cmd, args) => args[0] === 'run'
    ? { ok: false, code: 125, stdout: '', stderr: 'docker: Error response from daemon: create C:\\Users\\someone\\run\\zap-mount: "/c/Users/someone/run/zap-mount" includes invalid characters for a local volume name', timedOut: false }
    : docker.capture(cmd, args)
  const r = await scanCommand({ projectRoot: '/p', options: { runId: 'r7', only: 'zap' }, deps: { capture, fetch: fakeLogin, home, tools: { docker: 'ok', zap: 'image', nuclei: 'ok' }, sleep: async () => {}, platform: 'win32' } })
  assert.equal(r.code, 0, r.stdout)
  assert.equal(r.output.incomplete.length, 1); assert.match(r.output.incomplete[0].reason, /容器起不来/); assert.match(r.output.incomplete[0].reason, /<路径>/)
  const stdout = JSON.stringify(r.output)
  assert.ok(!stdout.includes('Users'), 'stdout 不含本机路径段'); assert.ok(stdout.includes('<路径>'))
  for (const name of ['scan.json', 'scan.md', 'coverage.json']) {
    const text = fs.readFileSync(path.join(dir, name), 'utf8')
    assert.ok(!text.includes('Users'), `${name} 不含本机路径段`)
    assert.ok(text.includes('<路径>'), `${name} 带占位`)
  }
})
