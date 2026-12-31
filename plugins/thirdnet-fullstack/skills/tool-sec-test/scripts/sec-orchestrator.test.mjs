// sec-orchestrator.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-orchestrator.test.mjs
// target 子命令的接线：探活用注入的假 fetch、底座 detect 用注入的假 capture、监听端口用注入的假 listPorts——
// 不发真实网络请求、不起真实子进程；项目结构用临时目录搭（mkdtempSync，finally 里删掉）。
// 判定规则本身在 sec-target / sec-scope，各自的测试文件里已钉。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  IMPLEMENTED_COMMANDS,
  e2eOrchestratorPath,
  ignoreWarning,
  main,
  orderCandidates,
  orchestratorPorts,
  parseArgs,
  targetSources,
} from './sec-orchestrator.mjs'
import { readScope, runRoot } from './sec-scope.mjs'

/** probeHttp 认的响应形状：带整数 status 就是活 */
const alive = status => ({ status, headers: {} })
const dead = () => ({ status: null })
/** 底座 detect 起不来 / 解析不了时的返回值 */
const DETECT_DEAD = { ok: false, code: 1, stdout: '', stderr: '', timedOut: false }
/** 占位连接串：库名写着 xxx（模板占位描述 → 库名读不到，known=false） */
const PLACEHOLDER_CONN = 'Server=127.0.0.1;Database=xxx;User Id=<占位符>;Password=<占位符>;'

/** 临时目录：用完删掉 */
function makeDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

/**
 * 最小项目：backend/Demo.Admin/Properties/launchSettings.json（applicationUrl http://localhost:5000）
 * 与 backend/Demo.Admin/Demo.APIService/appsettings.json（占位连接串）。appsettings 里可补 / 覆盖
 * （键即文件名）别的 appsettings*.json；serviceLaunchSettings 给工程层的 Properties/launchSettings.json
 * （targetSources 认的位置）。
 */
function makeProject({ appsettings = {}, serviceLaunchSettings = null } = {}) {
  const project = makeDir('sec-orch-')
  const solution = path.join(project.dir, 'backend', 'Demo.Admin')
  fs.mkdirSync(path.join(solution, 'Properties'), { recursive: true })
  fs.writeFileSync(path.join(solution, 'Properties', 'launchSettings.json'),
    JSON.stringify({ profiles: { http: { applicationUrl: 'http://localhost:5000' } } }))
  const service = path.join(solution, 'Demo.APIService')
  fs.mkdirSync(service, { recursive: true })
  fs.writeFileSync(path.join(service, 'appsettings.json'), JSON.stringify({ ConnectionString: PLACEHOLDER_CONN }))
  for (const [name, text] of Object.entries(appsettings)) fs.writeFileSync(path.join(service, name), text)
  if (serviceLaunchSettings !== null) {
    fs.mkdirSync(path.join(service, 'Properties'), { recursive: true })
    fs.writeFileSync(path.join(service, 'Properties', 'launchSettings.json'), JSON.stringify(serviceLaunchSettings))
  }
  return project
}

/** Vite 配置写到 targetSources 找得到的惯例位置（frontend/web/vite.config.ts） */
function writeVite(projectDir, port, proxyTarget) {
  const web = path.join(projectDir, 'frontend', 'web')
  fs.mkdirSync(web, { recursive: true })
  fs.writeFileSync(path.join(web, 'vite.config.ts'),
    `export default { server: { port: ${port}, proxy: { '/api': { target: '${proxyTarget}' } } } }\n`)
}

/** 编排器的 deps：home 指到临时目录，capture / fetch / listPorts 全是假的（默认探活都活） */
function depsFor(homeDir, { capture = async () => DETECT_DEAD, fetch = async () => alive(200), listPorts = async () => [{ port: 5000, process: 'Demo.APIService.exe' }] } = {}) {
  return { home: homeDir, capture, fetch, listPorts }
}

/** 运行目录：<运行根>/sec */
function runDirOf(homeDir, projectDir) {
  return path.join(runRoot(projectDir, { home: homeDir }).root, 'sec')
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
    const scope = readScope(path.join(runDirOf(home.dir, projectDir), 'r1'))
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
    assert.equal(fs.existsSync(path.join(runDirOf(home.dir, projectDir), 'r2', 'scope.json')), false)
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
    assert.equal(r.code, 0); assert.equal(readScope(path.join(runDirOf(home.dir, projectDir), 'r3')).mode, 'write')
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
    assert.equal(fs.existsSync(path.join(runDirOf(home.dir, projectDir), 'r4', 'scope.json')), false)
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

// ---- 参数解析与忽略规则提醒 ----

test('parseArgs：未知命令与未知选项都报 USAGE；--run-id 不许路径字符', () => {
  assert.throws(() => parseArgs(['scan', '/p']), /USAGE/); assert.throws(() => parseArgs(['detect', '/p', '--force']), /USAGE/)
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
    const dir = path.join(runDirOf(home.dir, projectDir), 'creds1')
    const scope = readScope(dir)
    assert.deepEqual(scope.accounts, [{ alias: 'A', source: 'user' }, { alias: 'B', source: 'user' }])
    assert.equal(scope.credentialsFile, creds)
    const text = fs.readFileSync(path.join(dir, 'scope.json'), 'utf8')
    assert.ok(!text.includes('pw-secret-') && !text.includes('user-a-alice') && !text.includes('user-b-bob'), 'scope.json 里不得出现凭据')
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
    assert.equal(fs.existsSync(path.join(runDirOf(home.dir, projectDir), 'auth-x', 'scope.json')), false)
    const bad = path.join(projectDir, 'creds.json')
    fs.writeFileSync(bad, '[]')
    const r2 = await main(['target', projectDir, '--url', 'http://127.0.0.1:5000', '--credentials-file', bad, '--run-id', 'creds-x'], deps)
    assert.equal(r2.code, 2)
    const out2 = JSON.parse(r2.stdout)
    assert.equal(out2.code, 'USAGE'); assert.match(out2.message, /凭据文件/); assert.match(out2.message, /creds\.json/)
    assert.equal(fs.existsSync(path.join(runDirOf(home.dir, projectDir), 'creds-x', 'scope.json')), false)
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
    const scope1 = readScope(path.join(runDirOf(home.dir, mixed.dir), 'mixed1'))
    assert.equal(scope1.database.known, true)
    assert.deepEqual(scope1.database.names.sort(), ['app_dev', 'thirdnet_e2e'])
    assert.equal(scope1.database.isTest, false); assert.equal(scope1.mode, 'readonly')
    const r2 = await main(['target', allTest.dir, '--url', 'http://127.0.0.1:5000', '--run-id', 'alltest1'], deps)
    assert.equal(r2.code, 0)
    const scope2 = readScope(path.join(runDirOf(home.dir, allTest.dir), 'alltest1'))
    assert.equal(scope2.database.isTest, true); assert.equal(scope2.mode, 'write')
  } finally {
    mixed.cleanup(); allTest.cleanup(); home.cleanup()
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
    assert.equal(readScope(path.join(runDirOf(home.dir, dev.dir), 'env1')).target.environment, 'Development')
    const r2 = await main(['target', unclear.dir, '--run-id', 'env2'], { ...deps, fetch: async (url) => String(url).endsWith(':5006') ? alive(200) : dead(), listPorts: async () => [{ port: 5006, process: 'Demo.APIService.exe' }] })
    assert.equal(r2.code, 0)
    assert.equal(readScope(path.join(runDirOf(home.dir, unclear.dir), 'env2')).target.environment, 'unknown')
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
    assert.equal(fs.existsSync(path.join(runDirOf(home.dir, projectDir), 'r9', 'scope.json')), false)
  } finally {
    project.cleanup(); home.cleanup()
  }
})

// ---- targetSources ----

test('targetSources：launchSettings / targetJson 的位置；webDir——底座 layout.web 优先、自己找走惯例位置，.env* 一并给出', () => {
  const project = makeProject()
  try {
    const projectDir = project.dir
    const web = path.join(projectDir, 'frontend', 'web')
    fs.mkdirSync(web, { recursive: true })
    fs.writeFileSync(path.join(web, 'vite.config.ts'), "export default { server: { port: 5002, proxy: { '/api': { target: 'http://127.0.0.1:5000' } } } }")
    fs.writeFileSync(path.join(web, '.env.local'), 'VITE_API_TARGET=http://127.0.0.1:5000\n')
    const found = targetSources(projectDir, { detectOutput: null })
    assert.equal(found.launchSettings, null, 'launchSettings 在后端工程目录的 Properties/ 下，解决方案根层的不算')
    assert.equal(found.targetJson, null)
    assert.equal(found.webDir, path.resolve(web))
    assert.match(found.vite, /port: 5002/)
    assert.deepEqual(found.dotenvs, ['VITE_API_TARGET=http://127.0.0.1:5000\n'])
    const other = path.join(projectDir, 'web-admin')
    fs.mkdirSync(other, { recursive: true })
    fs.writeFileSync(path.join(other, 'vite.config.mjs'), 'export default { server: { port: 5003 } }')
    const fromDetect = targetSources(projectDir, { detectOutput: { projectRoot: projectDir, layout: { web: 'web-admin' } } })
    assert.equal(fromDetect.webDir, path.resolve(other), '底座 layout.web 优先于自己找')
    assert.match(fromDetect.vite, /5003/)
    assert.deepEqual(fromDetect.dotenvs, [])
  } finally {
    project.cleanup()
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
