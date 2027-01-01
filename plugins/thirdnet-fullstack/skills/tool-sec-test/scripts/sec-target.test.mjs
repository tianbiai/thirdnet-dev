// sec-target.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-target.test.mjs
// 全是纯函数：探活用注入的假 fetch（不发网络请求），项目探测用内存里的假文件系统（不碰磁盘）。
// 工具探测：capture 注入假的不起真子进程，文件系统注入假的不碰磁盘。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  ZAP_IMAGE,
  candidateTargets,
  classifyTarget,
  detectProject,
  detectTools,
  extractDatabaseNames,
  isolatedRuntimeOf,
  isLoopbackHost,
  isLoopbackUrl,
  isTestDatabaseName,
  nucleiTemplatesDir,
  nucleiTemplatesInfo,
  parseDotEnv,
  parseLaunchSettingsUrls,
  parseViteConfig,
  probeHttp,
  readDatabaseNamesFromSettings,
  resolveViteProxyTarget,
} from './sec-target.mjs'

/** 内存里的假文件系统：files 是 { 路径: 文本 }，目录由路径推出来；injectable 的三个函数同 fs 的同步版 */
function fakeFs(files) {
  const sep = path.sep
  const prefixOf = dir => (dir.endsWith(sep) ? dir : dir + sep)
  const isDir = dir => Object.keys(files).some(file => file.startsWith(prefixOf(dir)))
  return {
    existsSync: target => target in files || isDir(target),
    readdirSync: dir => {
      if (!(dir in files) && !isDir(dir)) throw Object.assign(new Error(`ENOENT: ${dir}`), { code: 'ENOENT' })
      const prefix = prefixOf(dir)
      const names = new Set()
      for (const file of Object.keys(files)) {
        if (!file.startsWith(prefix)) continue
        const rest = file.slice(prefix.length)
        names.add(rest.includes(sep) ? rest.slice(0, rest.indexOf(sep)) : rest)
      }
      return [...names].sort()
    },
    readFileSync: file => {
      if (!(file in files)) throw Object.assign(new Error(`ENOENT: ${file}`), { code: 'ENOENT' })
      return files[file]
    },
  }
}

/** 探活失败时的返回值 */
const probeFailed = { ok: false, status: null, server: null, contentType: null, headers: {} }

/** 给可能挂死的调用兜底：这么久还没结果就用 'HUNG' 代替，测试好歹能失败而不是一直等；有结果了就把计时器清掉，进程好立刻退出 */
function within(promise, ms = 3000) {
  let timer
  const timeout = new Promise(resolve => { timer = setTimeout(() => resolve('HUNG'), ms) })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

// ---- 回环判定 ----

test('isLoopbackHost：字面不是 127.0.0.1 的本机地址也算回环', () => {
  for (const h of ['127.0.0.1', '127.1', 'localhost', 'localhost.', '0.0.0.0', '[::1]', '::1']) assert.equal(isLoopbackHost(h), true, h)
  for (const h of ['10.0.0.8', 'example.com', 'host.docker.internal']) assert.equal(isLoopbackHost(h), false, h)
})

test('isLoopbackHost：其它写法——127. 段内任意地址、大小写、IPv6 全写法、尾点都算；以 127. 开头的域名、localhost 子域、残缺输入不算', () => {
  for (const h of ['127.0.0.2', '127.255.255.254', '127.0.0.1.', 'LOCALHOST', 'LocalHost.', '[0:0:0:0:0:0:0:1]', '0x7f.1']) assert.equal(isLoopbackHost(h), true, h)
  for (const h of ['127.example.com', '127.0.0.1.evil.example', 'foo.localhost', 'localhost.example.com', '0.0.0.1', '127.0.0.1.5', '[::]', '::', '', '   ', null, undefined, 5000]) {
    assert.equal(isLoopbackHost(h), false, h)
  }
})

test('isLoopbackUrl：按 URL 解析出的主机名判；解析不了的不算', () => {
  for (const u of ['http://127.0.0.1:5000', 'http://127.1:5000', 'http://localhost.:5000', 'http://[::1]:5000', 'http://0.0.0.0:5000', 'https://localhost', 'http://127.0.0.1:5000/api?x=1']) {
    assert.equal(isLoopbackUrl(u), true, u)
  }
  for (const u of ['http://10.0.0.8:5000', 'http://127.example.com:5000', 'http://127.0.0.1@10.0.0.8:5000', 'http://[::]:5000', 'not a url', 'http://', '', undefined, null]) {
    assert.equal(isLoopbackUrl(u), false, u)
  }
})

// ---- 目标分类 ----

test('classifyTarget：回环但 Vite 代理指向远端 → remote', () => {
  assert.deepEqual(classifyTarget({ url: 'http://127.0.0.1:3009', proxyTarget: 'http://10.0.0.8:5000' }),
    { loopback: true, viaForwarder: false, viaRemoteProxy: true, tier: 'remote' })
})

test('classifyTarget：回环但监听进程是转发器 → remote；直连 → local', () => {
  assert.equal(classifyTarget({ url: 'http://127.0.0.1:5000', listenerProcess: 'ssh.exe' }).tier, 'remote')
  assert.equal(classifyTarget({ url: 'http://127.0.0.1:5000', listenerProcess: 'Demo.ApiService.exe' }).tier, 'local')
})

test('classifyTarget：取不到监听进程名（没给、空串）→ 确认不了直连，按非回环；viaForwarder 只在确认是转发器时为真', () => {
  assert.deepEqual(classifyTarget({ url: 'http://127.0.0.1:5000' }), { loopback: true, viaForwarder: false, viaRemoteProxy: false, tier: 'remote' })
  assert.deepEqual(classifyTarget({ url: 'http://127.0.0.1:5000', listenerProcess: '' }), { loopback: true, viaForwarder: false, viaRemoteProxy: false, tier: 'remote' })
  assert.deepEqual(classifyTarget({ url: 'http://127.0.0.1:5000', listenerProcess: null, proxyTarget: 'http://localhost:5000' }),
    { loopback: true, viaForwarder: false, viaRemoteProxy: false, tier: 'remote' })
})

test('classifyTarget：直连的三个条件——回环、监听进程已知且不是转发器、没有代理或代理目标也回环', () => {
  assert.deepEqual(classifyTarget({ url: 'http://127.0.0.1:3009', proxyTarget: 'http://localhost:5000', listenerProcess: 'node.exe' }),
    { loopback: true, viaForwarder: false, viaRemoteProxy: false, tier: 'local' })
  assert.deepEqual(classifyTarget({ url: 'http://localhost:5000', listenerProcess: 'Demo.ApiService' }),
    { loopback: true, viaForwarder: false, viaRemoteProxy: false, tier: 'local' })
})

test('classifyTarget：转发器名单里的进程（带不带扩展名、不分大小写）；非回环地址怎么配都是 remote', () => {
  for (const p of ['ssh', 'docker-proxy.exe', 'cloudflared', 'ngrok.EXE']) assert.equal(classifyTarget({ url: 'http://127.0.0.1:5000', listenerProcess: p }).viaForwarder, true, p)
  assert.deepEqual(classifyTarget({ url: 'http://10.0.0.8:5000', listenerProcess: 'Demo.ApiService.exe' }),
    { loopback: false, viaForwarder: false, viaRemoteProxy: false, tier: 'remote' })
})

test('classifyTarget：代理目标是解析不了的值（不是 URL）→ viaRemoteProxy', () => {
  assert.deepEqual(classifyTarget({ url: 'http://127.0.0.1:3009', proxyTarget: 'unknown', listenerProcess: 'node.exe' }),
    { loopback: true, viaForwarder: false, viaRemoteProxy: true, tier: 'remote' })
})

// ---- 配置解析 ----

test('parseLaunchSettingsUrls：每个 profile 的 applicationUrl，分号分隔的拆开、去空白；没有的 profile 跳过', () => {
  const text = JSON.stringify({
    profiles: {
      http: { commandName: 'Project', applicationUrl: 'http://localhost:5000 ; http://127.0.0.1:3009;' },
      https: { commandName: 'Project', applicationUrl: 'https://localhost:5000' },
      'IIS Express': { commandName: 'IISExpress' },
    },
  })
  assert.deepEqual(parseLaunchSettingsUrls(text), ['http://localhost:5000', 'http://127.0.0.1:3009', 'https://localhost:5000'])
})

test('parseLaunchSettingsUrls：不是 JSON、没有 profiles → 空数组，不抛错', () => {
  assert.deepEqual(parseLaunchSettingsUrls('{ "profiles": { "http": { "applicationUrl": "http://localhost:5000" } } // 带注释'), [])
  assert.deepEqual(parseLaunchSettingsUrls('{ "profiles": null }'), [])
  assert.deepEqual(parseLaunchSettingsUrls('[]'), [])
  assert.deepEqual(parseLaunchSettingsUrls(''), [])
  assert.deepEqual(parseLaunchSettingsUrls(null), [])
  assert.deepEqual(parseLaunchSettingsUrls(undefined), [])
})

test('parseViteConfig：代理目标的字面默认值与环境变量名分开', () => {
  const r = parseViteConfig("server: { port: 3009, proxy: { '/api/manager': { target: env.VITE_API_TARGET || 'http://localhost:5000' } } }")
  assert.equal(r.port, 3009); assert.deepEqual(r.proxies[0], { context: '/api/manager', target: 'http://localhost:5000', targetFromEnv: 'VITE_API_TARGET' })
})

test('parseViteConfig：模板形态——正则键、注释里有引号和花括号、process.env、条目体里带函数、目标读不出', () => {
  const text = [
    "import { defineConfig, loadEnv } from 'vite'",
    'export default defineConfig(({ mode }) => {',
    "  const env = loadEnv(mode, process.cwd(), '')",
    '  return {',
    '    server: { // 这一行注释里有个 }',
    '      port: 3009,',
    '      proxy: {',
    "        // 代理键照 '^/api/app(/|$)' 的写法",
    "        '^/api/manager(/|$)': { target: env.VITE_API_TARGET || 'http://localhost:5000', changeOrigin: true },",
    "        \"/uploads\": { target: process.env.VITE_API_TARGET || 'http://localhost:5000', rewrite: p => p.replace(/^\\/uploads/, '') },",
    "        '/ws': { target: backendUrl, ws: true, configure: (proxy) => { proxy.on('error', () => {}) } },",
    '        \'/only-env\': { target: import.meta.env.API_TARGET },',
    '      },',
    '    },',
    '  }',
    '})',
  ].join('\n')
  assert.deepEqual(parseViteConfig(text), {
    port: 3009,
    proxies: [
      { context: '^/api/manager(/|$)', target: 'http://localhost:5000', targetFromEnv: 'VITE_API_TARGET' },
      { context: '/uploads', target: 'http://localhost:5000', targetFromEnv: 'VITE_API_TARGET' },
      { context: '/ws', target: null, targetFromEnv: null },
      { context: '/only-env', target: null, targetFromEnv: 'API_TARGET' },
    ],
  })
})

test('parseViteConfig：target 的字面值只认 http(s) 地址——别的字符串不当目标', () => {
  const r = parseViteConfig("server: { port: 3009, proxy: { '/a': { target: process.env['VITE_API_TARGET'] || 'http://localhost:5000' }, '/b': { target: label } } }")
  assert.equal(r.proxies[0].target, 'http://localhost:5000')
  // 括号成员访问里的环境变量名要取到：取错了运行时会查空、永远落回字面默认值，静态分析就把远端报成回环
  assert.equal(r.proxies[0].targetFromEnv, 'VITE_API_TARGET')
  assert.deepEqual(r.proxies[1], { context: '/b', target: null, targetFromEnv: null })
})

test('parseViteConfig：读不出就给空——没有 server 块、端口不是字面量、不是配置文本；server 外的 port 不认', () => {
  assert.deepEqual(parseViteConfig('export default { plugins: [vue()], preview: { port: 3009 } }'), { port: null, proxies: [] })
  assert.deepEqual(parseViteConfig('server: { port: Number(env.PORT) || 3009, proxy: {} }'), { port: null, proxies: [] })
  assert.deepEqual(parseViteConfig('server: { port: 99999 }'), { port: null, proxies: [] })
  assert.deepEqual(parseViteConfig('server: { port: 3009, proxy: { /* 空的 */ } }'), { port: 3009, proxies: [] })
  assert.deepEqual(parseViteConfig(''), { port: null, proxies: [] })
  assert.deepEqual(parseViteConfig(null), { port: null, proxies: [] })
  assert.deepEqual(parseViteConfig(undefined), { port: null, proxies: [] })
})

test('parseDotEnv：忽略注释与空行，去掉成对引号，值里的等号保留，空值保留', () => {
  assert.deepEqual(parseDotEnv([
    '# 注释行',
    '',
    '   ',
    'VITE_MOCK_ENABLED=false',
    '  VITE_API_TARGET = "http://localhost:5000"  ',
    "VITE_TITLE='a = b'",
    'VITE_EMPTY=',
  ].join('\n')), { VITE_MOCK_ENABLED: 'false', VITE_API_TARGET: 'http://localhost:5000', VITE_TITLE: 'a = b', VITE_EMPTY: '' })
  assert.deepEqual(parseDotEnv(''), {})
  assert.deepEqual(parseDotEnv(null), {})
})

// ---- e2e 隔离环境的运行时配置 ----

test('isolatedRuntimeOf：两键齐全 → 都取到；文件里其余的键（含假口令）不进返回值', () => {
  const text = [
    '# 槽位 6（编排器幂等重写，勿手改）',
    'E2E_BACKEND_PORT=5000',
    'E2E_WEB_PORT=3100',
    'E2E_PG_HOST=127.0.0.1',
    'E2E_PG_PORT=15432',
    'E2E_PG_USER=e2e_demo_admin',
    'E2E_PG_PASSWORD=fake-password',
    'E2E_PG_DB=thirdnet_e2e_demo_admin_000000_01',
    'E2E_REDIS_PASSWORD=fake-password',
  ].join('\n')
  assert.deepEqual(isolatedRuntimeOf([text]), { backendPort: 5000, database: 'thirdnet_e2e_demo_admin_000000_01' })
  const json = JSON.stringify(isolatedRuntimeOf([text]))
  assert.ok(!json.includes('fake-password'), '假口令不进返回值')
  assert.ok(!json.includes('E2E_'), '除认的两个键的值外，任何键名不进返回值')
})

test('isolatedRuntimeOf：只有其一 → 另一个是 null；端口不是 1–65535 的整数 → 取不到；库名空白 → 取不到', () => {
  assert.deepEqual(isolatedRuntimeOf(['E2E_BACKEND_PORT=5100']), { backendPort: 5100, database: null })
  assert.deepEqual(isolatedRuntimeOf(['E2E_PG_DB=thirdnet_e2e_demo_admin_000000_01']), { backendPort: null, database: 'thirdnet_e2e_demo_admin_000000_01' })
  for (const port of ['0', '70000', 'abc', '', '5000.5', '0x1F90']) {
    assert.equal(isolatedRuntimeOf([`E2E_BACKEND_PORT=${port}`]), null, port)
  }
  assert.deepEqual(isolatedRuntimeOf(['E2E_BACKEND_PORT=5000', 'E2E_PG_DB=   ']), { backendPort: 5000, database: null }, '库名空白不算非空字符串')
})

test('isolatedRuntimeOf：缺 E2E_PG_DB 而别的键都在 → database null，口令不进返回值', () => {
  const text = ['E2E_BACKEND_PORT=5000', 'E2E_PG_HOST=127.0.0.1', 'E2E_PG_PASSWORD=fake-password', 'E2E_REDIS_DB=0'].join('\n')
  const runtime = isolatedRuntimeOf([text])
  assert.deepEqual(runtime, { backendPort: 5000, database: null })
  assert.ok(!JSON.stringify(runtime).includes('fake-password'), '假口令不进返回值')
})

test('isolatedRuntimeOf：空数组、全是注释、没有等号的行、不是数组 → null', () => {
  assert.equal(isolatedRuntimeOf([]), null)
  assert.equal(isolatedRuntimeOf(['# 槽位 6', '', '   ', '# E2E_BACKEND_PORT=5000']), null)
  assert.equal(isolatedRuntimeOf(['garbage-without-equals']), null)
  assert.equal(isolatedRuntimeOf(null), null)
  assert.equal(isolatedRuntimeOf(undefined), null)
})

test('isolatedRuntimeOf：两份文本后者覆盖前者（isolated 在前、local 覆盖它）', () => {
  const isolated = ['E2E_BACKEND_PORT=5000', 'E2E_PG_DB=thirdnet_e2e_demo_admin_000000_01'].join('\n')
  assert.deepEqual(isolatedRuntimeOf([isolated, 'E2E_BACKEND_PORT=5100']), { backendPort: 5100, database: 'thirdnet_e2e_demo_admin_000000_01' })
  assert.deepEqual(isolatedRuntimeOf([isolated, 'E2E_BACKEND_PORT=5000\nE2E_PG_DB=thirdnet_e2e_demo_admin_000000_02']),
    { backendPort: 5000, database: 'thirdnet_e2e_demo_admin_000000_02' })
})

test('resolveViteProxyTarget：环境变量有值就用它（空白算没有），否则用字面默认值；都没有 → null', () => {
  const proxy = { context: '/api', target: 'http://localhost:5000', targetFromEnv: 'VITE_API_TARGET' }
  assert.equal(resolveViteProxyTarget(proxy, { VITE_API_TARGET: 'http://10.0.0.8:5000' }), 'http://10.0.0.8:5000')
  assert.equal(resolveViteProxyTarget(proxy, { VITE_API_TARGET: '  ' }), 'http://localhost:5000')
  assert.equal(resolveViteProxyTarget(proxy, {}), 'http://localhost:5000')
  assert.equal(resolveViteProxyTarget(proxy, null), 'http://localhost:5000')
  assert.equal(resolveViteProxyTarget({ context: '/api', target: null, targetFromEnv: 'VITE_API_TARGET' }, {}), null)
  assert.equal(resolveViteProxyTarget({ context: '/api', target: null, targetFromEnv: 'VITE_API_TARGET' }, { VITE_API_TARGET: '' }), null)
  assert.equal(resolveViteProxyTarget({ context: '/api', target: 'http://localhost:5000', targetFromEnv: null }, {}), 'http://localhost:5000')
  assert.equal(resolveViteProxyTarget(null, {}), null)
})

// ---- 候选目标 ----

test('candidateTargets：按 orchestrator → launchSettings → vite → targetJson 排；Vite 条目带解析后的代理目标（后面的 .env 优先）', () => {
  const r = candidateTargets({
    orchestratorPorts: [{ name: '后端', port: 5000, url: 'http://127.0.0.1:5000' }, { name: '管理后台', port: 3009, frontend: true }],
    launchSettings: '{ "profiles": { "http": { "applicationUrl": "http://localhost:5000" } } }',
    vite: "server: { port: 3009, proxy: { '/api/manager': { target: env.VITE_API_TARGET || 'http://localhost:5000' } } }",
    dotenvs: ['VITE_API_TARGET=http://localhost:5000\n', { VITE_API_TARGET: 'http://10.0.0.8:5000' }],
    targetJson: '{ "url": "http://127.0.0.1:5000", "webDir": "../frontend/web", "exclude": ["01-auth"] }',
  })
  assert.deepEqual(r, [
    { url: 'http://127.0.0.1:5000', source: 'orchestrator', frontend: false, proxyTarget: null },
    { url: 'http://localhost:3009', source: 'orchestrator', frontend: true, proxyTarget: null },
    { url: 'http://localhost:5000', source: 'launchSettings', frontend: false, proxyTarget: null },
    { url: 'http://localhost:3009', source: 'vite', frontend: true, proxyTarget: 'http://10.0.0.8:5000' },
    { url: 'http://127.0.0.1:5000', source: 'targetJson', frontend: false, proxyTarget: null },
  ])
})

test('candidateTargets：Vite 没有代理规则 → proxyTarget 为 null；有规则但目标都解不出 → unknown；多条里有一条远端就取远端', () => {
  assert.deepEqual(candidateTargets({ vite: 'server: { port: 3009 }' }),
    [{ url: 'http://localhost:3009', source: 'vite', frontend: true, proxyTarget: null }])
  assert.deepEqual(candidateTargets({ vite: "server: { port: 3009, proxy: { '/api': { target: env.VITE_API_TARGET }, '/uploads': { target: backendUrl } } }", dotenvs: ['VITE_API_TARGET=\n'] }),
    [{ url: 'http://localhost:3009', source: 'vite', frontend: true, proxyTarget: 'unknown' }])
  assert.deepEqual(candidateTargets({ vite: "server: { port: 3009, proxy: { '/api/manager': { target: 'http://localhost:5000' }, '/uploads': { target: 'http://10.0.0.8:5000' } } }" }),
    [{ url: 'http://localhost:3009', source: 'vite', frontend: true, proxyTarget: 'http://10.0.0.8:5000' }])
  // 端口读不出就不出 Vite 条目（没有地址可探）
  assert.deepEqual(candidateTargets({ vite: "server: { proxy: { '/api': { target: 'http://localhost:5000' } } }" }), [])
})

test('candidateTargets：部分规则解不出、解出的全是回环 → unknown（解不出的可能打到远端，不当成已确认回环）', () => {
  // 真实模板的形态：/api/manager 有字面默认值（回环），/ws 的 target 是裸变量、运行时可能指到远端
  assert.deepEqual(candidateTargets({ vite: "server: { port: 3009, proxy: { '/api/manager': { target: env.VITE_API_TARGET || 'http://localhost:5000' }, '/ws': { target: backendUrl } } }" }),
    [{ url: 'http://localhost:3009', source: 'vite', frontend: true, proxyTarget: 'unknown' }])
  // 字面默认值被 .env 覆盖成回环、另一条解不出 → 仍是 unknown
  assert.deepEqual(candidateTargets({ vite: "server: { port: 3009, proxy: { '/api/manager': { target: env.VITE_API_TARGET || 'http://localhost:5000' }, '/uploads': { target: import.meta.env.API_TARGET } } }", dotenvs: ['VITE_API_TARGET=http://localhost:5000'] }),
    [{ url: 'http://localhost:3009', source: 'vite', frontend: true, proxyTarget: 'unknown' }])
})

test('candidateTargets：写了 proxy 却一条规则都解不出（函数、展开）→ unknown，不当成没有代理', () => {
  assert.deepEqual(candidateTargets({ vite: 'server: { port: 3009, proxy: proxyTable(env) }' }),
    [{ url: 'http://localhost:3009', source: 'vite', frontend: true, proxyTarget: 'unknown' }])
  assert.deepEqual(candidateTargets({ vite: 'server: { port: 3009, proxy: { ...baseProxy } }' }),
    [{ url: 'http://localhost:3009', source: 'vite', frontend: true, proxyTarget: 'unknown' }])
})

test('candidateTargets：没有可用输入 → 空数组；端口不合法的条目跳过；targetJson 给对象或文本都行，只取 http(s) 地址', () => {
  assert.deepEqual(candidateTargets(), [])
  assert.deepEqual(candidateTargets({}), [])
  assert.deepEqual(candidateTargets({ orchestratorPorts: [{ name: 'x', port: 0 }, { name: 'y', port: 70000 }, { name: 'z' }, null, 'junk'], launchSettings: 'not json', vite: 'garbage', targetJson: 'not json', dotenvs: 'junk' }), [])
  assert.deepEqual(candidateTargets({ orchestratorPorts: [{ name: '后端', port: 5000 }], targetJson: { nested: { baseUrl: 'https://example.com/api' }, webDir: 'frontend/web' } }), [
    { url: 'http://localhost:5000', source: 'orchestrator', frontend: false, proxyTarget: null },
    { url: 'https://example.com/api', source: 'targetJson', frontend: false, proxyTarget: null },
  ])
})

// ---- 探活 ----

test('probeHttp：拿到响应就 ok，带状态码、Server、Content-Type 与响应头（键小写、set-cookie 不带）；只发一个 GET、不跟随重定向', async () => {
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push({ url, options })
    return new Response('', { status: 200, headers: { Server: 'Kestrel', 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': 'sid=secret', 'X-Frame-Options': 'SAMEORIGIN' } })
  }
  const r = await probeHttp('http://127.0.0.1:5000/', { fetchImpl })
  assert.deepEqual(r, { ok: true, status: 200, server: 'Kestrel', contentType: 'text/html; charset=utf-8', headers: { server: 'Kestrel', 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'SAMEORIGIN' } })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'http://127.0.0.1:5000/')
  assert.equal(calls[0].options.method, 'GET'); assert.equal(calls[0].options.redirect, 'manual'); assert.ok(calls[0].options.signal instanceof AbortSignal)
})

test('probeHttp：3xx / 4xx / 5xx 也是活着（取第一个活的，不按状态码筛）；假 fetch 给普通对象当响应头也认', async () => {
  assert.deepEqual(await probeHttp('http://127.0.0.1:5000/x', { fetchImpl: async () => new Response(null, { status: 404 }) }), { ok: true, status: 404, server: null, contentType: null, headers: {} })
  assert.deepEqual(await probeHttp('http://127.0.0.1:5000/x', { fetchImpl: async () => ({ status: 503, headers: { Server: 'nginx' } }) }), { ok: true, status: 503, server: 'nginx', contentType: null, headers: { server: 'nginx' } })
  assert.deepEqual(await probeHttp('http://127.0.0.1:5000/x', { fetchImpl: async () => new Response(null, { status: 302, headers: { Location: 'http://10.0.0.8:5000/' } }) }),
    { ok: true, status: 302, server: null, contentType: null, headers: { location: 'http://10.0.0.8:5000/' } })
})

test('probeHttp：请求失败（拒绝、超时、不认信号一直挂着）→ ok=false、status=null，不抛错', async () => {
  assert.deepEqual(await probeHttp('http://127.0.0.1:5000', { fetchImpl: async () => { throw new Error('ECONNREFUSED') } }), probeFailed)
  assert.deepEqual(await probeHttp('not a url', { fetchImpl: async () => { throw new TypeError('fetch failed') } }), probeFailed)
  const abortsOnSignal = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
  assert.deepEqual(await within(probeHttp('http://127.0.0.1:5000', { fetchImpl: abortsOnSignal, timeoutMs: 20 })), probeFailed)
  const ignoresSignal = () => new Promise(() => {})
  assert.deepEqual(await within(probeHttp('http://127.0.0.1:5000', { fetchImpl: ignoresSignal, timeoutMs: 20 })), probeFailed)
  // fetchImpl 没给出带状态码的响应（返回了别的东西）也按失败算
  assert.deepEqual(await probeHttp('http://127.0.0.1:5000', { fetchImpl: async () => undefined }), probeFailed)
  assert.deepEqual(await probeHttp('http://127.0.0.1:5000', { fetchImpl: async () => ({}) }), probeFailed)
})

// ---- 测试库判定 ----

test('isTestDatabaseName：thirdnet_e2e 系与分段 test / e2e 算，contest 不算', () => {
  assert.equal(isTestDatabaseName('thirdnet_e2e'), true); assert.equal(isTestDatabaseName('thirdnet_e2e_smoke_1a2b3c'), true)
  assert.equal(isTestDatabaseName('app_test'), true); assert.equal(isTestDatabaseName('e2e-admin'), true)
  assert.equal(isTestDatabaseName('contest'), false); assert.equal(isTestDatabaseName('latest'), false)
})

test('isTestDatabaseName：独立段才算——test / tests / e2e 前后是下划线、连字符、数字或首尾；大小写不限', () => {
  for (const n of ['test', 'tests', 'e2e', 'TEST', 'Tests', 'test1', 'my-test_x', 'x_tests2_y', 'e2e_tests', 'app-e2e', 'thirdnet_e2e2', 'Thirdnet_E2E_Demo']) assert.equal(isTestDatabaseName(n), true, n)
  for (const n of ['testing', 'mytest', 'latest', 'contest', 'attestation', 'lateste2e', 'e2ex', 'thirdnet_e2ex', 'thirdnet_e2ex_y', '', null, undefined, 42]) assert.equal(isTestDatabaseName(n), false, n)
})

test('extractDatabaseNames：只取 Database=（不分大小写、允许空白、只认第一个），占位描述与环境变量引用不算', () => {
  assert.deepEqual(extractDatabaseNames('Host=x;Database=thirdnet_e2e_demo;Username=u'), ['thirdnet_e2e_demo'])
  assert.deepEqual(extractDatabaseNames('Host=y; database = cfg ;Database=c'), ['cfg'])
  assert.deepEqual(extractDatabaseNames('Host=y;Database=x;Initial Catalog=z'), ['x'])
  assert.deepEqual(extractDatabaseNames('Host=y;Username=u'), [])
  assert.deepEqual(extractDatabaseNames('Host=y;Initial Catalog=z'), [])
  assert.deepEqual(extractDatabaseNames('业务数据库连接字符串（Host=localhost;Database=xxx）'), [])
  assert.deepEqual(extractDatabaseNames('Host=x;Database=XXX;Username=u'), [])
  assert.deepEqual(extractDatabaseNames('Host=${PGHOST};Database=${PGDATABASE}'), [])
  assert.deepEqual(extractDatabaseNames('Host=x;Database=%PGDATABASE%;Username=u'), [])
  assert.deepEqual(extractDatabaseNames(''), [])
  assert.deepEqual(extractDatabaseNames(null), [])
  assert.deepEqual(extractDatabaseNames(undefined), [])
})

test('readDatabaseNamesFromSettings：占位描述与真实值分开，只取 Database=', () => {
  assert.deepEqual(readDatabaseNamesFromSettings(['{ "ConnectionString": "Host=x;Database=thirdnet_e2e_demo;Username=u" }']),
    { known: true, names: ['thirdnet_e2e_demo'], placeholder: false })
  assert.deepEqual(readDatabaseNamesFromSettings(['{ "ConnectionString": "业务数据库连接字符串（Host=localhost;Database=xxx）" }']),
    { known: false, names: [], placeholder: true })
  assert.deepEqual(readDatabaseNamesFromSettings(['{ "DefaultConnectionString": "Host=y;Database=cfg;Database=c" }']).names, ['cfg'])
})

test('readDatabaseNamesFromSettings：带注释的配置也读；空值（连接串来自环境变量）→ 读不到但不算占位；别的键不读；多个文件去重', () => {
  const committed = [
    '{',
    '  // 连接串不在仓库里存值：由环境变量或 appsettings.Development.json 提供',
    '  "DefaultConnectionString": "",',
    '  "ConnectionString": "",',
    '  "Cache": { "Connection": "Host=x;Database=cache_cfg" },',
    '}',
  ].join('\n')
  const local = '{ "ConnectionString": "Host=y;Database=cfg;Database=c" }'
  assert.deepEqual(readDatabaseNamesFromSettings([committed]), { known: false, names: [], placeholder: false })
  assert.deepEqual(readDatabaseNamesFromSettings([committed, local]), { known: true, names: ['cfg'], placeholder: false })
  assert.deepEqual(readDatabaseNamesFromSettings([local, '{ "ConnectionString": "Host=y;Database=cfg" }']), { known: true, names: ['cfg'], placeholder: false })
  assert.deepEqual(readDatabaseNamesFromSettings(['{ "ConnectionString": "Host=y;Database=${PGDATABASE}" }']), { known: false, names: [], placeholder: true })
  assert.deepEqual(readDatabaseNamesFromSettings([]), { known: false, names: [], placeholder: false })
  assert.deepEqual(readDatabaseNamesFromSettings(null), { known: false, names: [], placeholder: false })
})

// ---- 项目形态 ----

test('detectProject：backend/<名>.Admin 带 e2e/ → e2e；后端工程目录与它下面的 appsettings*.json（bin / obj 里的不读）', () => {
  const root = path.resolve('sec-target-demo')
  const solution = path.join(root, 'backend', 'Demo.Admin')
  const api = path.join(solution, 'Admin', 'Demo.Admin.APIService')
  const files = {
    [path.join(solution, 'e2e', 'env', 'e2e-env.mjs')]: '',
    [path.join(solution, 'e2e', 'target.json')]: '{ "webDir": "../../frontend/web" }',
    [path.join(api, 'Demo.Admin.APIService.csproj')]: '<Project />',
    [path.join(api, 'Properties', 'launchSettings.json')]: '{ "profiles": {} }',
    [path.join(api, 'appsettings.json')]: '{ "ConnectionString": "" }',
    [path.join(api, 'appsettings.Development.json')]: '{ "ConnectionString": "Host=x;Database=thirdnet_e2e_demo" }',
    [path.join(api, 'bin', 'Debug', 'appsettings.json')]: '{ "ConnectionString": "Host=x;Database=bin_copy" }',
    [path.join(api, 'obj', 'appsettings.project.json')]: '{}',
    [path.join(solution, 'Tools', 'Demo.Tools', 'appsettings.json')]: '{ "ConnectionString": "Host=x;Database=tools_cfg" }',
    [path.join(root, 'frontend', 'web', 'vite.config.ts')]: 'export default {}',
  }
  const r = detectProject(root, fakeFs(files))
  assert.equal(r.shape, 'e2e')
  assert.equal(r.adminSolutionRoot, solution)
  assert.equal(r.backendDir, api)
  assert.deepEqual(r.settingsTexts, ['{ "ConnectionString": "Host=x;Database=thirdnet_e2e_demo" }', '{ "ConnectionString": "" }'])
})

test('detectProject：没有 e2e/ 时看 testing/ → testing；都没有 → none；不是 .Admin 后缀的目录不认', () => {
  const root = path.resolve('sec-target-shapes')
  const mk = extra => fakeFs(Object.fromEntries([
    [path.join(root, 'backend', 'Demo.Admin', 'Demo.slnx'), ''],
    ...Object.entries(extra),
  ]))
  const testing = detectProject(root, mk({ [path.join(root, 'testing', 'run_all.py')]: '' }))
  assert.equal(testing.shape, 'testing'); assert.equal(testing.adminSolutionRoot, path.join(root, 'backend', 'Demo.Admin'))
  const none = detectProject(root, mk({}))
  assert.equal(none.shape, 'none'); assert.equal(none.backendDir, null); assert.deepEqual(none.settingsTexts, [])
  const notAdmin = detectProject(root, fakeFs({ [path.join(root, 'backend', 'Demo.Service', 'Program.cs')]: '' }))
  assert.equal(notAdmin.adminSolutionRoot, null); assert.equal(notAdmin.shape, 'none')
})

test('detectProject：项目根不存在 → 全空；读不了的配置文件跳过；projectRoot 不是字符串 → 全空', () => {
  const missing = detectProject(path.resolve('sec-target-missing'), fakeFs({}))
  assert.deepEqual(missing, { backendDir: null, adminSolutionRoot: null, shape: 'none', settingsTexts: [] })
  const root = path.resolve('sec-target-unreadable')
  const api = path.join(root, 'backend', 'Demo.Admin', 'Admin', 'Demo.Admin.APIService')
  const files = {
    [path.join(api, 'appsettings.json')]: '{ "ConnectionString": "" }',
    [path.join(api, 'appsettings.Development.json')]: 'UNREADABLE',
  }
  const fs = { ...fakeFs(files), readFileSync: file => { if (file.endsWith('Development.json')) throw new Error('EACCES'); return files[file] } }
  assert.deepEqual(detectProject(root, fs).settingsTexts, ['{ "ConnectionString": "" }'])
  assert.deepEqual(detectProject(null, fakeFs({})), missing)
  assert.deepEqual(detectProject('', fakeFs({})), missing)
  assert.deepEqual(detectProject(undefined), missing)
})

// ---- 工具探测（detect 子命令用；capture 注入假的不起真子进程，文件系统注入假的或空目录）----

/**
 * 假 capture：键是「命令 参数」用空格隔开的字符串，按令牌在实参里的连续子序列匹配（--no-install 这种
 * 探测开关不参与匹配，Windows 上经 cmd.exe 转一手也能认出）；登记值是 { code, stdout?, stderr?, timedOut? }，
 * 补全成 capture 的返回形状。没登记到的命令按「找不到命令」处理（code null）。
 */
function fakeCapture(registrations) {
  return async (command, args) => {
    const tokens = [command, ...args].filter(token => token !== '--no-install')
    for (const [key, given] of Object.entries(registrations)) {
      const wanted = key.split(' ')
      const at = tokens.indexOf(wanted[0])
      if (at < 0 || !wanted.every((token, offset) => tokens[at + offset] === token)) continue
      const code = given.code ?? 0
      return { ok: code === 0, code, stdout: given.stdout ?? '', stderr: given.stderr ?? '', timedOut: given.timedOut ?? false }
    }
    return { ok: false, code: null, stdout: '', stderr: '', timedOut: false }
  }
}

test('detectTools：按各命令的退出码与模板目录判状态', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'))
  try {
    const t = await detectTools({ captureImpl: fakeCapture({ 'docker version': { code: 1 }, 'docker image inspect': { code: 0 }, 'nuclei -version': { code: 0 }, 'npm --version': { code: 0 }, 'dotnet --version': { code: 0 }, 'npx playwright --version': { code: 1 } }), home })
    assert.deepEqual(t, { docker: 'daemon-down', zap: 'image', nuclei: 'no-templates', npm: 'ok', dotnet: 'ok', playwright: 'missing' })
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('detectTools：找不到命令（code null）→ missing；Docker 不可用但 PATH 上有 zap → local', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'))
  try {
    const t = await detectTools({
      captureImpl: fakeCapture({ 'docker version': { code: 1 }, 'npx playwright --version': { code: 1 } }),
      home,
      platform: 'win32',
      appData: path.join('A:', 'appdata'),
      pathEnv: 'C:\\tools;C:\\Windows',
      existsSync: target => target === path.join('C:\\tools', 'zap.cmd'),
      projectRoot: null,
    })
    assert.deepEqual(t, { docker: 'daemon-down', zap: 'local', nuclei: 'missing', npm: 'missing', dotnet: 'missing', playwright: 'missing' })
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('detectTools：nuclei 在且模板目录里有 yaml → ok；工具齐全 → 全 ok（zap 走镜像）', async () => {
  const home = path.resolve('sec-target-tools-home')
  const t = await detectTools({
    captureImpl: fakeCapture({ 'docker version': { code: 0 }, 'docker image inspect': { code: 0 }, 'nuclei -version': { code: 0 }, 'npm --version': { code: 0 }, 'dotnet --version': { code: 0 }, 'npx playwright --version': { code: 0 } }),
    home,
    platform: 'linux',
    pathEnv: '',
    existsSync: target => target === path.join(home, 'nuclei-templates'),
    readdirSync: dir => dir === path.join(home, 'nuclei-templates') ? ['http'] : ['cve-2024-1.yaml', 'info.yaml'],
    readFileSync: () => { throw new Error('没有配置文件') },
  })
  assert.deepEqual(t, { docker: 'ok', zap: 'image', nuclei: 'ok', npm: 'ok', dotnet: 'ok', playwright: 'ok' })
})

test('detectTools：探测命令的原样——npx 带 --no-install、六条并发各带超时、不传 env、Windows 上 npm / npx 经 cmd.exe', async () => {
  const calls = []
  const captureImpl = async (command, args, options) => {
    calls.push({ argv: [command, ...args], env: options?.env, timeoutMs: options?.timeoutMs })
    return { ok: false, code: null, stdout: '', stderr: '', timedOut: false }
  }
  await detectTools({ captureImpl, home: path.join('H:', 'h'), platform: 'win32', projectRoot: null, pathEnv: '', appData: '' })
  const commandLines = calls.map(call => call.argv.join(' '))
  assert.ok(commandLines.includes('docker version'))
  assert.ok(commandLines.includes(`docker image inspect ${ZAP_IMAGE}`))
  assert.ok(commandLines.includes('nuclei -version'))
  assert.ok(commandLines.includes('cmd.exe /d /s /c npm --version'))
  assert.ok(commandLines.includes('dotnet --version'))
  assert.ok(commandLines.includes('cmd.exe /d /s /c npx --no-install playwright --version'))
  assert.equal(calls.length, 6, '六条探测')
  assert.ok(calls.every(call => call.env === undefined), 'capture 的 env 是整个替换、不继承——探测一律不传')
  assert.ok(calls.every(call => Number.isInteger(call.timeoutMs) && call.timeoutMs > 0), '每条探测都给超时')
})

test('nucleiTemplatesDir：配置里的 nuclei-templates-directory 优先；没配 / 解析不了 / 键无效回退 <home>/nuclei-templates；home 不可用 → null', () => {
  const home = path.resolve('sec-target-nuclei-cfg')
  const configText = JSON.stringify({ 'nuclei-templates-directory': 'D:\\nuclei-templates-custom' })
  const readFileSync = file => {
    if (file === path.join('A:\\appdata', 'nuclei', '.templates-config.json')) return configText
    throw new Error('ENOENT')
  }
  assert.equal(nucleiTemplatesDir({ home, platform: 'win32', appData: 'A:\\appdata', readFileSync }), 'D:\\nuclei-templates-custom')
  const info = nucleiTemplatesInfo({ home, platform: 'win32', appData: 'A:\\appdata', readFileSync, existsSync: () => false, readdirSync: () => [] })
  assert.equal(info.source, 'config'); assert.equal(info.exists, false); assert.equal(info.templateCount, 0)
  const broken = nucleiTemplatesDir({ home, platform: 'win32', appData: 'A:\\appdata', readFileSync: () => '{{{' })
  assert.equal(broken, path.join(home, 'nuclei-templates'), '解析不了回退默认目录')
  const missingConfig = nucleiTemplatesDir({ home, platform: 'linux', readFileSync: () => { throw new Error('ENOENT') } })
  assert.equal(missingConfig, path.join(home, 'nuclei-templates'), '没配回退默认目录')
  const posixConfig = nucleiTemplatesDir({
    home,
    platform: 'linux',
    readFileSync: file => file === path.join(home, '.config', 'nuclei', '.templates-config.json')
      ? '{"nuclei-templates-directory":"/opt/templates"}'
      : (() => { throw new Error('ENOENT') })(),
  })
  assert.equal(posixConfig, '/opt/templates', '非 Windows 的配置在 <home>/.config/nuclei/')
  assert.equal(nucleiTemplatesDir({ home: '  ', platform: 'linux' }), null, 'home 不可用 → null')
})

test('nucleiTemplatesInfo：数 yaml / yml（递归）；目录不存在 templateCount 0', () => {
  const home = path.resolve('sec-target-nuclei-count')
  const dir = path.join(home, 'nuclei-templates')
  const fake = fakeFs({
    [path.join(dir, 'README.md')]: '',
    [path.join(dir, 'top.yaml')]: '',
    [path.join(dir, 'http', 'a.yml')]: '',
    [path.join(dir, 'http', 'cves', '2024', 'deep.yaml')]: '',
  })
  const info = nucleiTemplatesInfo({ home, platform: 'linux', readFileSync: fake.readFileSync, existsSync: fake.existsSync, readdirSync: fake.readdirSync })
  assert.deepEqual(info, { dir, source: 'default', exists: true, templateCount: 3 })
  const gone = nucleiTemplatesInfo({ home, platform: 'linux', readFileSync: fake.readFileSync, existsSync: () => false, readdirSync: fake.readdirSync })
  assert.deepEqual(gone, { dir, source: 'default', exists: false, templateCount: 0 })
})

test('detectTools：Playwright 工作目录——底座 e2e/ 带 package.json 才用，没有就退回项目根', async () => {
  const root = path.resolve('sec-target-pw-cwd')
  const solution = path.join(root, 'backend', 'Demo.Admin')
  const probe = files => {
    const fake = fakeFs(files)
    const seen = []
    const captureImpl = async (command, args, options) => {
      if (args.includes('playwright')) seen.push(options?.cwd)
      return { ok: false, code: null, stdout: '', stderr: '', timedOut: false }
    }
    return { fake, seen, captureImpl }
  }
  const withPkg = probe({ [path.join(solution, 'Demo.slnx')]: '', [path.join(solution, 'e2e', 'package.json')]: '{}' })
  const withoutPkg = probe({ [path.join(solution, 'Demo.slnx')]: '', [path.join(solution, 'e2e', 'target.json')]: '{}' })
  await detectTools({ captureImpl: withPkg.captureImpl, home: path.join('H:', 'h'), platform: 'win32', projectRoot: root, pathEnv: '', ...withPkg.fake })
  await detectTools({ captureImpl: withoutPkg.captureImpl, home: path.join('H:', 'h'), platform: 'win32', projectRoot: root, pathEnv: '', ...withoutPkg.fake })
  assert.deepEqual(withPkg.seen, [path.join(solution, 'e2e')], 'e2e/ 带 package.json → 用它当工作目录')
  assert.deepEqual(withoutPkg.seen, [root], 'e2e/ 没有 package.json → 退回项目根')
})

test('detectTools：PATH 项带成对双引号也认（Windows 合法写法）', async () => {
  const t = await detectTools({
    captureImpl: fakeCapture({ 'docker version': { code: 1 } }),
    home: path.join('H:', 'h'),
    platform: 'win32',
    appData: path.join('A:', 'appdata'),
    pathEnv: '"C:\\tools with space";C:\\other',
    existsSync: target => target === path.join('C:\\tools with space', 'zap.exe'),
    projectRoot: null,
  })
  assert.equal(t.docker, 'daemon-down')
  assert.equal(t.zap, 'local', '带引号的 PATH 项去掉引号后再查 zap')
})
