// sec-zap.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-zap.test.mjs
// 全部经假 Docker（fixtures/fake-zap-docker.mjs 的 fakeDocker）走：不起真容器、不发真请求；磁盘只写 os.tmpdir()
// 下的临时运行目录。断言钉住：容器命令不发布端口、不带令牌；令牌只经两个文件载体；十步 REST 的顺序与参数名
// （原型 api-log 口径）；落盘文件 0 令牌命中；完成 / 未完成 / 失败的归类与「先存日志再删容器」的收尾顺序。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { SecError } from './sec-scope.mjs'
import { DEFAULT_EXCLUDE, DEFAULT_ZAP_RULES, deriveExcludePaths, expected401For, parseZapAlerts, tokenHits } from './sec-scanner-adapters.mjs'
import {
  applyPolicy,
  containerCommand,
  containerName,
  DEFAULT_SWAGGER_PATHS,
  exportAlerts,
  exportHistory,
  exportUrls,
  importOpenApi,
  mountArg,
  mountDir,
  runActiveScan,
  runZapScan,
  saveContainerLogs,
  stopContainer,
  waitForZap,
  writeNucleiHeader,
  writeReplacerFile,
  ZAP_IMAGE,
  zapApi,
  zapCall,
} from './sec-zap.mjs'
import { fakeDocker, makeClock } from './fixtures/fake-zap-docker.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
/** fixtures/ 下的夹具路径与文本 */
const fixture = name => path.join(scriptDir, 'fixtures', name)
const fixtureText = name => fs.readFileSync(fixture(name), 'utf8')
const sleepNoop = async () => {}

// ---- 容器命令与路径（简报 Step 1 的测试，逐字保留） ----

test('containerCommand：不发布端口、不带令牌、名字与挂载对得上、宿主网络只绑回环', () => {
  const cmd = containerCommand({ runId: 'r1', mountDir: 'C:\\tmp\\x\\zap-mount' })
  assert.equal(cmd[cmd.indexOf('--name') + 1], 'sec-r1')
  assert.equal(cmd.some(a => a === '-p' || a === '--publish'), false); assert.equal(cmd.join(' ').includes('token'), false)
  assert.equal(cmd[cmd.indexOf('-v') + 1], 'C:/tmp/x/zap-mount:/zap/wrk:rw')
  assert.equal(cmd[cmd.indexOf('-host') + 1], '0.0.0.0'); assert.equal(cmd.some(a => a === '--network'), false)
  const host = containerCommand({ runId: 'r1', mountDir: '/tmp/x', networkHost: true })
  assert.equal(host[host.indexOf('--network') + 1], 'host'); assert.equal(host[host.indexOf('-host') + 1], '127.0.0.1')
})

test('令牌载体：repl 无尾换行、头文件带尾换行、没有裸 token.txt、坏令牌拒绝', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-zap-'))
  const r = writeReplacerFile(dir, { token: 'T0K' }); const h = writeNucleiHeader(dir, { token: 'T0K' })
  assert.equal(fs.readFileSync(r.replacerFile, 'utf8'), 'Bearer T0K'); assert.equal(path.basename(r.replacerFile), 'repl.txt'); assert.equal(path.basename(path.dirname(r.replacerFile)), 'zap-mount')
  assert.equal(fs.readFileSync(h.headerFile, 'utf8'), 'Authorization: Bearer T0K\n'); assert.equal(path.basename(h.headerFile), 'hdr-nuclei.txt')
  assert.equal(fs.existsSync(path.join(dir, 'token.txt')), false)
  assert.throws(() => writeReplacerFile(dir, { token: 'a b' }), /USAGE/); assert.throws(() => writeNucleiHeader(dir, { token: '' }), /USAGE/)
})

test('containerName / mountDir / mountArg / DEFAULT_SWAGGER_PATHS / ZAP_IMAGE：与计划 02 的容器清点与挂载约定对得上', () => {
  assert.equal(containerName('r1'), 'sec-r1')
  assert.equal(mountDir(path.join('run', 'dir')), path.join('run', 'dir', 'zap-mount'))
  assert.equal(mountArg('C:\\tmp\\x\\zap-mount'), 'C:/tmp/x/zap-mount:/zap/wrk:rw')
  assert.equal(mountArg('/tmp/x'), '/tmp/x:/zap/wrk:rw')
  assert.deepEqual(DEFAULT_SWAGGER_PATHS, ['/help/1.0/swagger.json'])
  assert.equal(ZAP_IMAGE, 'ghcr.io/zaproxy/zaproxy:stable')
})

// ---- zapApi / zapCall（简报 Step 1 的测试，逐字保留） ----

test('zapApi：表单经 --data-urlencode、@文件 不进命令行、错误形状；zapCall 有错就抛', async () => {
  const seen = []
  const ok = async (cmd, args) => { seen.push(args); return { ok: true, code: 0, stdout: '{"Result":"OK"}\n200\n', stderr: '', timedOut: false } }
  const r = await zapApi({ container: 'c', captureImpl: ok, path: 'replacer/action/addRule/', form: { matchType: 'REQ_HEADER', replacement: '@repl.txt' } })
  assert.equal(r.httpStatus, 200); assert.deepEqual(r.json, { Result: 'OK' }); assert.equal(r.error, null)
  const argv = seen[0].join(' ')
  assert.match(argv, /exec c curl .*-X POST .*--data-urlencode matchType=REQ_HEADER --data-urlencode replacement@\/zap\/wrk\/repl\.txt http:\/\/127\.0\.0\.1:8090\/JSON\/replacer\/action\/addRule\//)
  const bad = await zapApi({ container: 'c', captureImpl: async () => ({ ok: false, code: 0, stdout: '{"code":"bad_action","message":"…"}\n400\n', stderr: '', timedOut: false }), path: 'ascan/action/setScannerEnabled/' })
  assert.equal(bad.httpStatus, 400); assert.equal(bad.error, 'api:bad_action')
  await assert.rejects(() => zapCall({ container: 'c', captureImpl: async () => ({ ok: false, code: 1, stdout: '', stderr: 'Cannot connect', timedOut: false }), path: 'core/view/version/' }), /ZAP_API/)
  const g = await zapApi({ container: 'c', captureImpl: ok, path: 'core/view/urls/', params: { start: 0 } })
  assert.equal(g.error, null); assert.match(seen.at(-1).join(' '), /http:\/\/127\.0\.0\.1:8090\/JSON\/core\/view\/urls\/\?start=0/)
  assert.equal(seen.at(-1).join(' ').includes('--data-urlencode'), false)
})

test('zapApi：有表单时查询参数也全进体（原型实测混用会丢体）；onCall 收到安全记录行（FROM-FILE 与脱敏后的正文）', async () => {
  const seen = []
  const lines = []
  const ok = async (cmd, args) => { seen.push(args); return { ok: true, code: 0, stdout: '{"Result":"OK"}\n200\n', stderr: '', timedOut: false } }
  await zapApi({ container: 'c', captureImpl: ok, path: 'replacer/action/addRule/', params: { enabled: 'true' }, form: { description: 'sec-scan', replacement: '@repl.txt' }, onCall: line => lines.push(line) })
  const argv = seen[0].join(' ')
  assert.equal(argv.includes('?enabled=true'), false, 'URL 上不能有查询串')
  assert.match(argv, /--data-urlencode enabled=true --data-urlencode description=sec-scan --data-urlencode replacement@\/zap\/wrk\/repl\.txt http:\/\/127\.0\.0\.1:8090\/JSON\/replacer\/action\/addRule\/$/)
  assert.equal(lines.length, 1)
  assert.match(lines[0], /POST \/JSON\/replacer\/action\/addRule\/ enabled=true description=sec-scan replacement=<FROM-FILE:repl\.txt> -> \{"Result":"OK"\}$/)
  const dirty = async () => ({ ok: true, code: 0, stdout: 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.aaa.bbb\n200\n', stderr: '', timedOut: false })
  const masked = []
  await zapApi({ container: 'c', captureImpl: dirty, path: 'core/view/version/', onCall: line => masked.push(line) })
  assert.equal(tokenHits(masked[0], 'eyJhbGciOiJIUzI1NiJ9'), 0, '正文前 400 字过 sanitizeScannerText')
})

// ---- 等绪 / 导入 / 策略 / 扫描（Interfaces 各导出的直接用例） ----

test('waitForZap：前两次连接拒绝、第三次拿到版本即绪；一直不绪 → 到 deadline 返回 ok:false', async () => {
  const clock = makeClock()
  const ready = fakeDocker()
  const r = await waitForZap({ container: 'c', captureImpl: ready.capture, deadline: clock() + 600000, sleep: sleepNoop, now: clock })
  assert.equal(r.ok, true); assert.equal(r.version, '2.17.1'); assert.ok(r.elapsedMs >= 0)
  assert.equal(ready.order.filter(key => key === 'core/view/version').length, 3)
  const clock2 = makeClock()
  const stuck = fakeDocker({ neverReady: true })
  const r2 = await waitForZap({ container: 'c', captureImpl: stuck.capture, deadline: clock2() + 70000, sleep: sleepNoop, now: clock2 })
  assert.equal(r2.ok, false); assert.equal(r2.version, null)
  assert.equal(stuck.order.filter(key => key === 'core/view/version').length >= 6, true, '就绪轮询要一直走到 deadline')
})

test('importOpenApi：逐个 importUrl 后轮询，计数连续两次相同即稳定；到 deadline 按当时计数返回', async () => {
  const clock = makeClock()
  const fake = fakeDocker()
  const r = await importOpenApi({ container: 'c', captureImpl: fake.capture, swaggerUrls: ['http://host.docker.internal:5000/help/1.0/swagger.json'], deadline: clock() + 600000, sleep: sleepNoop, now: clock })
  assert.equal(r.urls, 7)
  assert.equal(fake.order[0], 'openapi/action/importUrl')
  assert.equal(fake.order.filter(key => key === 'core/view/urls').length, 3)
  const clock2 = makeClock()
  const changing = fakeDocker({ urlsKeepChanging: true })
  const r2 = await importOpenApi({ container: 'c', captureImpl: changing.capture, swaggerUrls: ['http://host.docker.internal:5000/help/1.0/swagger.json'], deadline: clock2() + 60000, sleep: sleepNoop, now: clock2 })
  const polls = changing.order.filter(key => key === 'core/view/urls').length
  assert.ok(polls >= 6, '到 deadline 前一直轮询')
  assert.equal(r2.urls, 3 + polls - 1, '返回最后一次轮询的计数')
})

test('applyPolicy：按 planZapPolicy 逐步 zapCall 后验证恰好等于规则集；多启用一条 → SecError ZAP_POLICY', async () => {
  const ok = fakeDocker()
  const r = await applyPolicy({ container: 'c', captureImpl: ok.capture, policyName: 'sec-r1', rules: DEFAULT_ZAP_RULES })
  assert.equal(ok.order[0], 'ascan/action/addScanPolicy')
  assert.equal(ok.order[1], 'ascan/action/disableAllScanners')
  assert.equal(ok.order[2], 'ascan/action/enableScanners')
  assert.equal(ok.order.at(-1), 'ascan/view/scanners')
  assert.deepEqual(r.enabled.slice().sort(), [...DEFAULT_ZAP_RULES].sort())
  const bad = fakeDocker({ policyMismatch: true })
  await assert.rejects(
    () => applyPolicy({ container: 'c', captureImpl: bad.capture, policyName: 'sec-r1', rules: DEFAULT_ZAP_RULES }),
    error => error instanceof SecError && error.code === 'ZAP_POLICY',
  )
})

test('runActiveScan：scan 起扫拿到 id、status 到 100 为完成；到 deadline 未完成时带最后的进度', async () => {
  const clock = makeClock()
  const fake = fakeDocker()
  const r = await runActiveScan({ container: 'c', captureImpl: fake.capture, containerUrl: 'http://host.docker.internal:5000', policyName: 'sec-r1', deadline: clock() + 600000, sleep: sleepNoop, now: clock })
  assert.deepEqual(r, { scanId: '0', finished: true, progress: 100 })
  assert.equal(fake.order[0], 'ascan/action/scan')
  const clock2 = makeClock()
  const slow = fakeDocker({ neverFinishes: true })
  const t = await runActiveScan({ container: 'c', captureImpl: slow.capture, containerUrl: 'http://host.docker.internal:5000', policyName: 'sec-r1', deadline: clock2() + 60000, sleep: sleepNoop, now: clock2 })
  assert.equal(t.finished, false); assert.equal(t.progress, 50)
})

// ---- 取证导出（分页取全、只留十一个键、历史只留请求行与状态） ----

test('exportAlerts / exportHistory / exportUrls：分页取全、每条告警只留十一个键、历史 0 令牌命中', async () => {
  const fake = fakeDocker({ smallPages: true, tokenInMessages: true })
  const { alerts } = await exportAlerts({ container: 'c', captureImpl: fake.capture, baseUrl: 'http://host.docker.internal:5000' })
  assert.equal(alerts.length, parseZapAlerts(fixtureText('zap-alerts-sample.json')).length)
  assert.equal(fake.order.filter(key => key === 'core/view/alerts').length, 4, '3 + 3 + 1 + 空页收尾')
  const alertKeys = new Set(['pluginId', 'name', 'risk', 'confidence', 'url', 'method', 'param', 'attack', 'evidence', 'inputVector', 'sourceid'])
  assert.ok(alerts.length > 0 && alerts.every(alert => Object.keys(alert).every(key => alertKeys.has(key))), '夹具的冗余键（nodeName 等）被滤掉')
  const history = await exportHistory({ container: 'c', captureImpl: fake.capture })
  const lines = history.trim().split('\n')
  assert.equal(lines.length, 5)
  assert.equal(lines.some(line => /^GET 200 \d+ \/api\/manager\/auth\/info$/.test(line)), true, '受保护端点的合成 200 要在历史里')
  assert.equal(tokenHits(history, 'T0K'), 0, '消息头里的令牌不能进历史（历史只读请求行）')
  assert.equal(fake.order.filter(key => key === 'core/view/messages').length, 4, '2 + 2 + 1 + 空页收尾')
  // 真实流程里导出 URL 树发生在导入轮询之后（假 urls 计数器第一次回 3 条、之后回全量）
  const clock = makeClock()
  await importOpenApi({ container: 'c', captureImpl: fake.capture, swaggerUrls: ['http://host.docker.internal:5000/help/1.0/swagger.json'], deadline: clock() + 600000, sleep: sleepNoop, now: clock })
  const urls = await exportUrls({ container: 'c', captureImpl: fake.capture })
  assert.equal(urls.length, 7)
})

// ---- 容器日志与停容器 ----

test('saveContainerLogs / stopContainer：日志过 sanitize（裸令牌留给落盘自查）；容器不在 rm 也算停成功', async () => {
  const fake = fakeDocker({ tokenInLogs: true })
  await fake.capture('docker', ['run', '-d', '--name', 'sec-x', ZAP_IMAGE])
  const logs = await saveContainerLogs({ container: 'sec-x', captureImpl: fake.capture })
  assert.match(logs, /Active scan finished/)
  assert.equal(/Bearer T0K/.test(logs), false, 'Bearer 形态在 sanitize 就抹掉')
  assert.equal(tokenHits(logs, 'T0K'), 1, '裸令牌 sanitize 抹不掉——由 runZapScan 的落盘自查替换')
  const gone = fakeDocker({ containerGone: true })
  assert.equal(await stopContainer({ container: 'sec-x', captureImpl: gone.capture }), true)
  const normal = fakeDocker()
  await normal.capture('docker', ['run', '-d', '--name', 'sec-x', ZAP_IMAGE])
  assert.equal(await stopContainer({ container: 'sec-x', captureImpl: normal.capture }), true)
  assert.equal(normal.order.at(-1), 'rm')
})

// ---- runZapScan（简报 Step 1 的两条测试，逐字保留） ----

test('runZapScan：顺序 Replacer → context → 导入 → 策略 → 扫描 → 取证 → 存日志 → rm；默认 22 条规则验证通过；令牌不进任何落盘文件', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-zap-'))
  const ROWS = [{ method: 'GET', path: '/api/manager/demo/list', kind: 'permission', expect: 200 }]   // 与假 URL 树的第一条对得上
  const fake = fakeDocker({ tokenInLogs: true, tokenInMessages: true })
  const r = await runZapScan({ runDir: dir, runId: 'r1', targetUrl: 'http://127.0.0.1:5000', token: 'T0K', endpointRows: ROWS, excludePaths: deriveExcludePaths({ endpointRows: ROWS }), protectedPaths: ['/api/manager/auth/info'], expected401: expected401For(ROWS), captureImpl: fake.capture, platform: 'win32', sleep: async () => {}, now: makeClock() })
  const o = fake.order
  assert.ok(o.indexOf('replacer/action/addRule') < o.indexOf('context/action/importContext')); assert.ok(o.indexOf('context/action/importContext') < o.indexOf('openapi/action/importUrl'))
  assert.ok(o.indexOf('openapi/action/importUrl') < o.indexOf('ascan/action/addScanPolicy')); assert.ok(o.indexOf('ascan/action/scan') < o.indexOf('core/view/alerts'))
  assert.deepEqual(o.slice(-2), ['logs', 'rm'])
  assert.deepEqual(fake.enabledIds.slice().sort(), [...DEFAULT_ZAP_RULES].sort())
  assert.equal(r.outcome.status, 'completed'); assert.equal(r.outcome.stats.urls, 7); assert.equal(r.candidates.length, parseZapAlerts(fixtureText('zap-alerts-sample.json')).length)
  const ctx = fs.readFileSync(path.join(dir, 'zap-mount', 'context.xml'), 'utf8')
  assert.match(ctx, /<name>sec-r1<\/name>/); assert.match(ctx, /<incregexes>https\?:\/\/host\\.docker\\.internal:5000\.\*<\/incregexes>/); assert.equal(ctx.includes('T0K'), false)
  for (const f of ['zap-alerts.json', 'zap-history.txt', 'zap-api.log', 'zap.log']) assert.equal(tokenHits(fs.readFileSync(path.join(dir, f), 'utf8'), 'T0K'), 0, f)
  assert.match(fs.readFileSync(path.join(dir, 'zap-api.log'), 'utf8'), /replacement=<FROM-FILE:repl\.txt>/)
})

test('runZapScan：策略验证不过 → failed，仍存日志并删容器；扫描不到 100 → incomplete 且写明超时', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-zap-'))
  const bad = fakeDocker({ policyMismatch: true })
  const r = await runZapScan({ runDir: dir, runId: 'r2', targetUrl: 'http://127.0.0.1:5000', token: 'T0K', endpointRows: [], excludePaths: [...DEFAULT_EXCLUDE], protectedPaths: [], captureImpl: bad.capture, platform: 'win32', sleep: async () => {}, now: makeClock() })
  assert.equal(r.outcome.status, 'failed'); assert.match(r.outcome.reason, /ZAP_POLICY/); assert.deepEqual(bad.order.slice(-2), ['logs', 'rm'])
  assert.equal(fs.existsSync(path.join(dir, 'zap.log')), true)
  const slow = fakeDocker({ neverFinishes: true })
  const t = await runZapScan({ runDir: path.join(dir, 'r3'), runId: 'r3', targetUrl: 'http://127.0.0.1:5000', token: 'T0K', endpointRows: [], excludePaths: [...DEFAULT_EXCLUDE], protectedPaths: [], captureImpl: slow.capture, platform: 'win32', sleep: async () => {}, now: makeClock(), timeoutMs: 600000 })
  assert.equal(t.outcome.status, 'incomplete'); assert.match(t.outcome.reason, /超时/); assert.deepEqual(slow.order.slice(-2), ['logs', 'rm'])
})

// ---- runZapScan 的归类与收尾（Interfaces 补齐的用例） ----

test('runZapScan：容器起不来 → incomplete（写明 stderr 首行），仍先存日志再删容器，logsSaved 0', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-zap-'))
  const fake = fakeDocker({ startFails: true })
  const r = await runZapScan({ runDir: dir, runId: 'r4', targetUrl: 'http://127.0.0.1:5000', token: 'T0K', endpointRows: [], excludePaths: [...DEFAULT_EXCLUDE], protectedPaths: [], captureImpl: fake.capture, platform: 'win32', sleep: async () => {}, now: makeClock() })
  assert.equal(r.outcome.status, 'incomplete')
  assert.match(r.outcome.reason, /容器起不来/)
  assert.equal(r.outcome.stats.logsSaved, 0)
  assert.equal(r.outcome.stats.version, null)
  assert.deepEqual(fake.order, ['run', 'logs', 'rm'])
  assert.equal(fs.existsSync(path.join(dir, 'zap.log')), true)
  assert.equal(r.candidates.length, 0)
})

test('runZapScan：ZAP 到 deadline 仍不就绪 → incomplete 且写明秒数', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-zap-'))
  const fake = fakeDocker({ neverReady: true })
  const r = await runZapScan({ runDir: dir, runId: 'r5', targetUrl: 'http://127.0.0.1:5000', token: 'T0K', endpointRows: [], excludePaths: [...DEFAULT_EXCLUDE], protectedPaths: [], captureImpl: fake.capture, platform: 'win32', sleep: async () => {}, now: makeClock(), timeoutMs: 120000 })
  assert.equal(r.outcome.status, 'incomplete')
  assert.match(r.outcome.reason, /未在 120 秒内就绪/)
  assert.deepEqual(fake.order.slice(-2), ['logs', 'rm'])
})

test('runZapScan：导入 0 个 URL → incomplete（写明 swagger 地址），跳过策略与扫描但告警与历史照常取证', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-zap-'))
  const fake = fakeDocker({ importsNothing: true })
  const r = await runZapScan({ runDir: dir, runId: 'r6', targetUrl: 'http://127.0.0.1:5000', token: 'T0K', endpointRows: [], excludePaths: [...DEFAULT_EXCLUDE], protectedPaths: [], captureImpl: fake.capture, platform: 'win32', sleep: async () => {}, now: makeClock(), timeoutMs: 120000 })
  assert.equal(r.outcome.status, 'incomplete')
  assert.match(r.outcome.reason, /导入 0 个 URL/)
  assert.equal(r.outcome.stats.urls, 0)
  assert.equal(fake.order.includes('ascan/action/scan'), false, '导入 0 个时跳过策略与扫描')
  assert.equal(r.candidates.length, parseZapAlerts(fixtureText('zap-alerts-sample.json')).length, '照常取证')
  assert.equal(fs.existsSync(path.join(dir, 'zap-alerts.json')), true)
  assert.equal(fs.existsSync(path.join(dir, 'zap-history.txt')), true)
  assert.deepEqual(fake.order.slice(-2), ['logs', 'rm'])
})

test('runZapScan：zap.log 里的裸令牌由落盘自查替换成 <REDACTED>，次数记进 stats.redacted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-zap-'))
  const ROWS = [{ method: 'GET', path: '/api/manager/demo/list', kind: 'permission', expect: 200 }]
  const fake = fakeDocker({ tokenInLogs: true })
  const r = await runZapScan({ runDir: dir, runId: 'r7', targetUrl: 'http://127.0.0.1:5000', token: 'T0K', endpointRows: ROWS, excludePaths: deriveExcludePaths({ endpointRows: ROWS }), protectedPaths: ['/api/manager/auth/info'], captureImpl: fake.capture, platform: 'win32', sleep: async () => {}, now: makeClock() })
  assert.equal(r.outcome.status, 'completed')
  const zapLog = fs.readFileSync(path.join(dir, 'zap.log'), 'utf8')
  assert.equal(tokenHits(zapLog, 'T0K'), 0)
  assert.match(zapLog, /<REDACTED>/)
  assert.equal(r.outcome.stats.redacted, 1)
  assert.equal(fs.readFileSync(path.join(dir, 'zap-mount', 'repl.txt'), 'utf8'), 'Bearer T0K', '令牌载体本身保持原样')
})

test('runZapScan：告警正文回显的裸令牌在落盘与返回候选里都被替换（候选与 zap-alerts.json 同源）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-zap-'))
  const fake = fakeDocker({ tokenInAlertAttack: true })
  const r = await runZapScan({ runDir: dir, runId: 'r9', targetUrl: 'http://127.0.0.1:5000', token: 'T0K', endpointRows: [], excludePaths: [...DEFAULT_EXCLUDE], protectedPaths: [], captureImpl: fake.capture, platform: 'win32', sleep: async () => {}, now: makeClock() })
  assert.equal(r.outcome.status, 'completed')
  for (const cand of r.candidates) {
    for (const key of ['evidence', 'endpoint', 'title']) assert.equal(tokenHits(String(cand[key] ?? ''), 'T0K'), 0, `${key} 不带令牌`)
  }
  assert.ok(r.candidates.some(cand => String(cand.evidence).includes('<REDACTED>')), 'attack 里的令牌进了候选 evidence 的脱敏值')
  assert.equal(r.outcome.stats.redacted, 2, '一处是 zap-alerts.json，一处是 zap-api.log 的正文预览（同一令牌经 onCall 进了记录行）')
  assert.equal(tokenHits(fs.readFileSync(path.join(dir, 'zap-alerts.json'), 'utf8'), 'T0K'), 0)
  assert.equal(tokenHits(fs.readFileSync(path.join(dir, 'zap-api.log'), 'utf8'), 'T0K'), 0)
  assert.match(fs.readFileSync(path.join(dir, 'zap-api.log'), 'utf8'), /<REDACTED>/)
})

test('exportAlerts / exportHistory：分页不前进 → 超过硬上限抛 SecError ZAP_API（不静默截断）', async () => {
  const stuckAlerts = fakeDocker({ paginationStuck: true })
  await assert.rejects(
    () => exportAlerts({ container: 'c', captureImpl: stuckAlerts.capture, baseUrl: 'http://host.docker.internal:5000' }),
    error => error instanceof SecError && error.code === 'ZAP_API' && /分页取全超过上限/.test(error.message),
  )
  const stuckMessages = fakeDocker({ paginationStuck: true })
  await assert.rejects(
    () => exportHistory({ container: 'c', captureImpl: stuckMessages.capture }),
    error => error instanceof SecError && error.code === 'ZAP_API',
  )
})

test('exportAlerts / exportHistory：恰好 100000 条不算超上限——取完终止空批正常收尾（真机修订：>= 会把恰好的轮次误伤）', async () => {
  const fake = fakeDocker({ paginationExactLimit: 100000 })
  const { alerts } = await exportAlerts({ container: 'c', captureImpl: fake.capture, baseUrl: 'http://host.docker.internal:5000' })
  assert.equal(alerts.length, 100000)
  const history = await exportHistory({ container: 'c', captureImpl: fake.capture })
  assert.equal(history.split('\n').filter(line => line.trim() !== '').length, 100000)
})

test('runZapScan：分页不前进 → failed（reason 写明上限），仍先存日志再删容器', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-zap-'))
  const fake = fakeDocker({ paginationStuck: true })
  const r = await runZapScan({ runDir: dir, runId: 'r10', targetUrl: 'http://127.0.0.1:5000', token: 'T0K', endpointRows: [], excludePaths: [...DEFAULT_EXCLUDE], protectedPaths: [], captureImpl: fake.capture, platform: 'win32', sleep: async () => {}, now: makeClock(), timeoutMs: 120000 })
  assert.equal(r.outcome.status, 'failed')
  assert.match(r.outcome.reason, /ZAP_API/)
  assert.match(r.outcome.reason, /分页取全超过上限/)
  assert.deepEqual(fake.order.slice(-2), ['logs', 'rm'])
  assert.equal(fs.existsSync(path.join(dir, 'zap.log')), true)
})

test('runZapScan：ScanOutcome 的形状与 stats 计数（urls / requests / alerts / rows / covered / scanSeconds）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-zap-'))
  const ROWS = [{ method: 'GET', path: '/api/manager/demo/list', kind: 'permission', expect: 200 }]
  const fake = fakeDocker()
  const r = await runZapScan({ runDir: dir, runId: 'r8', targetUrl: 'http://127.0.0.1:5000', token: 'T0K', endpointRows: ROWS, excludePaths: deriveExcludePaths({ endpointRows: ROWS }), protectedPaths: ['/api/manager/auth/info'], captureImpl: fake.capture, platform: 'win32', sleep: async () => {}, now: makeClock() })
  assert.deepEqual(
    { tool: r.outcome.tool, status: r.outcome.status, reason: r.outcome.reason },
    { tool: 'zap', status: 'completed', reason: null },
  )
  assert.match(r.outcome.startedAt, /^\d{4}-\d{2}-\d{2}T/); assert.match(r.outcome.finishedAt, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(r.outcome.stats.version, '2.17.1')
  assert.equal(r.outcome.stats.urls, 7)
  assert.equal(r.outcome.stats.requests, 4, '夹具 4 条非结构消息 + 合成 200，结构节点不计')
  assert.equal(r.outcome.stats.alerts, 7)
  assert.deepEqual({ rows: r.outcome.stats.rows, covered: r.outcome.stats.covered }, { rows: 1, covered: 1 })
  assert.ok(r.outcome.stats.scanSeconds > 0)
  assert.equal(r.outcome.stats.redacted, 0); assert.equal(r.outcome.stats.logsSaved, 1)
  assert.equal(r.assessment.complete, true)
  assert.deepEqual(r.assessment.checks, { excluded: true, protected: true, unauthorized: true, coverage: true })
})
