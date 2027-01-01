// sec-scanner-adapters.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-scanner-adapters.test.mjs
// 全部是纯函数用例：不发网络、不起 docker / nuclei / ZAP、不碰磁盘（fs 只读 fixtures/ 下的夹具）。
// 夹具用原型产物的脱敏样本（zap-alerts-sample.json；zap-messages / zap-scanners / zap-urls / nuclei 按原型报告的
// 字段形状手写，值全假），断言钉住：三平台地址改写、{id} 放宽、排除端点 0 次才算完成、落盘文件 0 令牌命中。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { assessZapRun, compareScannerIds, contextRegexes, contextXml, DEFAULT_EXCLUDE, DEFAULT_ZAP_RULES, deriveExcludePaths, enabledScannerIds, endpointCoverage, EXPECTED_401, expected401For, maskLocalPaths, OAST_ZAP_RULES, parseNucleiJsonl, parseZapAlerts, planZapPolicy, rewriteTargetForDocker, sanitizeScannerText, tokenHits, ZAP_PLUGIN_CATEGORY, zapMessagesToHistory } from './sec-scanner-adapters.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
/** fixtures/ 下的夹具文本 */
const fixture = name => path.join(scriptDir, 'fixtures', name)

// ---- 地址改写 ----

test('rewriteTargetForDocker：三平台与回环 / 非回环', () => {
  assert.deepEqual(rewriteTargetForDocker('http://127.0.0.1:5000', { platform: 'win32' }), { containerUrl: 'http://host.docker.internal:5000', mode: 'host-gateway' })
  assert.deepEqual(rewriteTargetForDocker('http://localhost:5000', { platform: 'darwin' }), { containerUrl: 'http://host.docker.internal:5000', mode: 'host-gateway' })
  assert.deepEqual(rewriteTargetForDocker('http://127.0.0.1:5000', { platform: 'linux' }), { containerUrl: 'http://127.0.0.1:5000', mode: 'network-host' })
  assert.deepEqual(rewriteTargetForDocker('http://10.0.0.8:5000', { platform: 'win32' }), { containerUrl: 'http://10.0.0.8:5000', mode: 'none' })
})

test('rewriteTargetForDocker：::1 / 0.0.0.0 也算回环；协议、端口与路径保留；localhost 子域不算回环；坏输入原样 none', () => {
  assert.deepEqual(rewriteTargetForDocker('http://[::1]:5000', { platform: 'win32' }), { containerUrl: 'http://host.docker.internal:5000', mode: 'host-gateway' })
  assert.deepEqual(rewriteTargetForDocker('http://0.0.0.0:5000', { platform: 'darwin' }), { containerUrl: 'http://host.docker.internal:5000', mode: 'host-gateway' })
  assert.deepEqual(rewriteTargetForDocker('https://localhost:8443', { platform: 'win32' }), { containerUrl: 'https://host.docker.internal:8443', mode: 'host-gateway' })
  assert.deepEqual(rewriteTargetForDocker('http://localhost:5000/api/manager/demo', { platform: 'win32' }), { containerUrl: 'http://host.docker.internal:5000/api/manager/demo', mode: 'host-gateway' })
  assert.deepEqual(rewriteTargetForDocker('https://127.0.0.1:8443', { platform: 'linux' }), { containerUrl: 'https://127.0.0.1:8443', mode: 'network-host' })
  assert.deepEqual(rewriteTargetForDocker('http://localhost.example.com:5000', { platform: 'win32' }), { containerUrl: 'http://localhost.example.com:5000', mode: 'none' })
  assert.deepEqual(rewriteTargetForDocker('不是地址', { platform: 'win32' }), { containerUrl: '不是地址', mode: 'none' })
})

test('rewriteTargetForDocker：从解析结果重组 URL——大写主机、userinfo、路径与查询串都不落空', () => {
  // WHATWG 把主机与协议小写化：不能拿原文做字符串替换，否则 mode 说改写了、URL 里还是原主机
  assert.deepEqual(rewriteTargetForDocker('HTTP://LocalHost:5000', { platform: 'win32' }), { containerUrl: 'http://host.docker.internal:5000', mode: 'host-gateway' })
  // userinfo 不进重组结果（扫描目标的凭据不属于地址；令牌只经文件进容器）
  assert.deepEqual(rewriteTargetForDocker('http://user:pass@127.0.0.1:5000', { platform: 'win32' }), { containerUrl: 'http://host.docker.internal:5000', mode: 'host-gateway' })
  assert.deepEqual(rewriteTargetForDocker('http://localhost:5000/api/manager/demo/list?page=2#top', { platform: 'win32' }), { containerUrl: 'http://host.docker.internal:5000/api/manager/demo/list?page=2#top', mode: 'host-gateway' })
})

// ---- 排除集合 ----

test('deriveExcludePaths：无端点表也有默认排除；有端点表时并上 destructive 行', () => {
  assert.deepEqual(deriveExcludePaths({}), [...DEFAULT_EXCLUDE])
  const rows = [{ method: 'POST', path: '/api/manager/cache/refresh-all', destructive: true }, { method: 'POST', path: '/api/manager/menu/delete/{id}', destructive: true }, { method: 'GET', path: '/api/manager/user/list' }]
  assert.deepEqual(deriveExcludePaths({ endpointRows: rows }), [...DEFAULT_EXCLUDE, '/api/manager/cache/refresh-all', '/api/manager/menu/delete/{id}'])
})

test('deriveExcludePaths：extra 并入并去重（保持先后），重复的 destructive 行只记一条', () => {
  assert.deepEqual(deriveExcludePaths({ extra: ['/api/manager/auth/logout', '/api/manager/demo/rebuild-index'] }), [...DEFAULT_EXCLUDE, '/api/manager/demo/rebuild-index'])
  const rows = [{ method: 'POST', path: '/api/manager/demo/rebuild-index', destructive: true }, { method: 'POST', path: '/api/manager/demo/rebuild-index', destructive: true }]
  assert.deepEqual(deriveExcludePaths({ endpointRows: rows, extra: ['/api/manager/demo/rebuild-index'] }), [...DEFAULT_EXCLUDE, '/api/manager/demo/rebuild-index'])
})

// ---- context ----

test('contextRegexes / contextXml：include 带尾 .*、exclude 每路径一条、{id} 放宽、XML 不含令牌', () => {
  const r = contextRegexes('http://host.docker.internal:5000', ['/api/manager/auth/logout', '/api/manager/menu/delete/{id}'])
  assert.equal(r.include, 'https?://host\\.docker\\.internal:5000.*')
  assert.equal(r.exclude[0], 'https?://host\\.docker\\.internal:5000/api/manager/auth/logout.*')
  assert.equal(r.exclude[1], 'https?://host\\.docker\\.internal:5000/api/manager/menu/delete/[^/]+.*')
  const xml = contextXml({ name: 'sec', containerUrl: 'http://host.docker.internal:5000', excludePaths: ['/api/manager/auth/logout'], userName: 'sec' })
  assert.match(xml, /<incregexes>https\?:\/\/host\\\.docker\\\.internal:5000\.\*<\/incregexes>/)
  assert.match(xml, /<authentication>\s*<type>0<\/type>/); assert.match(xml, /<user>0;true;[A-Za-z0-9+/=]+;0;<\/user>/)
  assert.equal(/Bearer|eyJ/.test(xml), false)
})

test('contextRegexes / contextXml：linux 回环主机同样出 include；XML 有排除、forceduser、tech 与解析器（结构照原型导出）', () => {
  assert.equal(contextRegexes('http://127.0.0.1:5000', []).include, 'https?://127\\.0\\.0\\.1:5000.*')
  const xml = contextXml({ name: 'sec', containerUrl: 'http://host.docker.internal:5000', excludePaths: ['/api/manager/menu/delete/{id}'], userName: 'sec' })
  assert.match(xml, /<name>sec<\/name>/)
  assert.match(xml, /<excregexes>https\?:\/\/host\\\.docker\\\.internal:5000\/api\/manager\/menu\/delete\/\[\^\/\]\+\.\*<\/excregexes>/)
  assert.match(xml, /<forceduser>-1<\/forceduser>/)
  assert.match(xml, /<include>Db<\/include>/)
  assert.match(xml, /StandardParameterParser/)
})

test('contextRegexes / contextXml：IPv6 主机的方括号转义；正则行过 XML 转义（路径含 & 不生成非法 XML）', () => {
  // [::1] 不转义会变成字符类，include 匹配不到任何真实 URL
  assert.equal(contextRegexes('http://[::1]:5000', []).include, 'https?://\\[::1\\]:5000.*')
  const xml = contextXml({ name: 'sec', containerUrl: 'http://host.docker.internal:5000', excludePaths: ['/api/manager/demo/list?type=a&b=1'], userName: 'sec' })
  assert.match(xml, /<excregexes>https\?:\/\/host\\\.docker\\\.internal:5000\/api\/manager\/demo\/list\?type=a&amp;b=1\.\*<\/excregexes>/)
  assert.equal(/type=a&b=1/.test(xml), false, '裸 & 不出现在正则行里')
})

// ---- 策略 ----

test('规则清单：默认 22 条 = API-Minimal 的 21 条 + 40012（OAST 三条在默认集里；降级预案实测无效，见 DEFAULT_ZAP_RULES 注释）', () => {
  assert.equal(DEFAULT_ZAP_RULES.length, 22); assert.ok(DEFAULT_ZAP_RULES.includes('40012'))
  assert.deepEqual(DEFAULT_ZAP_RULES.filter(r => OAST_ZAP_RULES.includes(r)).length, 3, 'OAST 三条在默认集里')
  assert.deepEqual(OAST_ZAP_RULES, ['7', '20019', '90036'])
  assert.deepEqual(enabledScannerIds(fs.readFileSync(fixture('zap-scanners-sample.json'), 'utf8')), ['40012', '40018'])
})

test('enabledScannerIds：按数值升序；enabled 不是字符串 true 的不算；坏输入空数组', () => {
  assert.deepEqual(enabledScannerIds('{"scanners":[{"id":"40018","enabled":"true"},{"id":"7","enabled":"true"},{"id":"40012","enabled":"true"},{"id":"6","enabled":"false"}]}'), ['7', '40012', '40018'])
  assert.deepEqual(enabledScannerIds('{"scanners":[{"id":"6","enabled":true},{"id":"7","enabled":"True"}]}'), [])
  assert.deepEqual(enabledScannerIds('坏输入'), [])
})

test('compareScannerIds：数值优先升序、非数值按字符串序（enabledScannerIds 与 sec-zap 策略验证共用这一支，升序口径只写此处）', () => {
  assert.deepEqual(['40012', '7', '0', '30001', '40018'].sort(compareScannerIds), ['0', '7', '30001', '40012', '40018'])
  assert.deepEqual(['b', 'a', '10'].sort(compareScannerIds), ['10', 'a', 'b'])
  assert.deepEqual([...DEFAULT_ZAP_RULES].sort(compareScannerIds), [...DEFAULT_ZAP_RULES].sort((a, b) => Number(a) - Number(b)), '默认规则集全数值，与数值排序一致')
})

test('planZapPolicy：裸建 → 全禁 → 只开指定 → 逐条设阈值 → 验证', () => {
  const steps = planZapPolicy({ policyName: 'sec-r1', rules: ['40012', '40018'] })
  assert.deepEqual(steps[0], { action: 'addScanPolicy', params: { scanPolicyName: 'sec-r1' } })
  assert.equal(steps[1].action, 'disableAllScanners')
  assert.deepEqual(steps[2].params, { ids: '40012,40018', scanPolicyName: 'sec-r1' })
  assert.deepEqual(steps.filter(s => s.action === 'setScannerAlertThreshold').map(s => s.params.id), ['40012', '40018'])
  assert.deepEqual(steps.at(-1).params, { scanPolicyName: 'sec-r1' }); assert.equal(steps.at(-1).action, 'scanners')
  assert.equal(planZapPolicy({ policyName: 'p' }).filter(s => s.action === 'setScannerAlertThreshold').length, DEFAULT_ZAP_RULES.length)
  assert.equal(planZapPolicy({ policyName: 'p' }).some(s => s.action === 'setScannerEnabled'), false)
})

// ---- 解析 ----

test('parseZapAlerts：样本 → 候选（字符串级别规范化、分类、不带令牌）', () => {
  const cands = parseZapAlerts(fs.readFileSync(fixture('zap-alerts-sample.json'), 'utf8'))
  const xss = cands.find(c => c.category === 'xss')
  assert.ok(xss && /^zap:40012:\/api\/manager\/demo/.test(xss.id) && ['High', 'Medium'].includes(xss.rawSeverity))
  assert.ok(cands.some(c => c.category === 'sqli')); assert.ok(cands.some(c => c.category === 'other'))
  assert.ok(cands.every(c => c.source === 'zap' && ['Confirmed', 'High', 'Medium', 'Low', 'Unknown'].includes(c.confidence)))
  assert.equal(cands.some(c => /Bearer|eyJ/.test(JSON.stringify(c))), false)
})

test('parseZapAlerts：裸数组输入、坏输入空数组、级别规范化不分大小写、evidence 截断 400', () => {
  assert.deepEqual(parseZapAlerts('不是 JSON'), [])
  assert.deepEqual(parseZapAlerts(null), [])
  assert.deepEqual(parseZapAlerts({ alerts: '不是数组' }), [])
  const long = 'x'.repeat(500)
  const cands = parseZapAlerts([
    { pluginId: '40012', name: 'XSS', risk: 'high', confidence: 'CONFIRMED', url: 'http://host.docker.internal:5000/api/manager/demo/echo', method: 'GET', param: 'q', attack: long, evidence: long, inputVector: 'querystring', sourceid: '1' },
    { pluginId: '40018', name: 'SQL Injection', risk: 'Informational', confidence: 'Unknown', url: 'http://host.docker.internal:5000/api/manager/demo/list', method: 'GET', param: '', attack: '', evidence: '', inputVector: '', sourceid: '2' },
  ])
  assert.equal(cands[0].rawSeverity, 'High'); assert.equal(cands[0].confidence, 'Confirmed')
  assert.ok(cands[0].evidence.length <= 400, 'evidence 截到 400 以内')
  assert.equal(cands[1].rawSeverity, 'Informational'); assert.equal(cands[1].confidence, 'Unknown')
  assert.equal(cands[1].category, 'sqli')
})

test('parseNucleiJsonl / endpointCoverage', () => {
  const n = parseNucleiJsonl(fs.readFileSync(fixture('nuclei-sample.jsonl'), 'utf8'), { rewriteHost: { from: 'host.docker.internal', to: '127.0.0.1' } })
  assert.equal(n.length, 2); assert.ok(n.every(c => c.source === 'nuclei' && ['Critical', 'High', 'Medium', 'Low', 'Info', 'Unknown'].includes(c.rawSeverity)))
  assert.deepEqual(endpointCoverage([{ method: 'GET', path: '/api/manager/demo/list' }, { method: 'POST', path: '/api/manager/demo/delete/{id}' }, { method: 'GET', path: '/api/manager/missing' }], JSON.parse(fs.readFileSync(fixture('zap-urls-sample.json'), 'utf8')).urls), { rows: 3, covered: 2 })
})

test('parseNucleiJsonl / endpointCoverage：坏行跳过、rewriteHost 不改路径、覆盖按整行锚定（父路径不算）', () => {
  assert.deepEqual(parseNucleiJsonl('不是 JSON'), [])
  const jsonl = '{"template-id":"a","info":{"name":"A","severity":"high"},"matched-at":"http://host.docker.internal:5000/api/manager/demo/list","matcher-name":"x"}\n不是 JSON 的一行\n'
  const parsed = parseNucleiJsonl(jsonl)
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].id, 'nuclei:a:/api/manager/demo/list')
  assert.equal(parsed[0].rawSeverity, 'High'); assert.equal(parsed[0].title, 'A'); assert.equal(parsed[0].evidence, 'x'); assert.equal(parsed[0].category, 'other'); assert.equal(parsed[0].confidence, 'Unknown')
  const rewritten = parseNucleiJsonl(jsonl, { rewriteHost: { from: 'host.docker.internal', to: '127.0.0.1' } })
  assert.deepEqual(rewritten.map(c => c.endpoint), parsed.map(c => c.endpoint))
  const shredded = parseNucleiJsonl(jsonl, { rewriteHost: { from: '', to: 'x' } })
  assert.deepEqual(shredded.map(c => c.endpoint), parsed.map(c => c.endpoint), 'from 是空串时不改写（split(\'\') 会把 matched-at 拆碎）')
  const urls = JSON.parse(fs.readFileSync(fixture('zap-urls-sample.json'), 'utf8')).urls
  assert.deepEqual(endpointCoverage([{ method: 'GET', path: '/api/manager/demo' }], urls), { rows: 1, covered: 0 }, '父路径 /api/manager/demo 不覆盖子路径')
  assert.deepEqual(endpointCoverage([{ method: 'GET', path: '/api/manager/demo/echo' }], urls), { rows: 1, covered: 1 })
})

// ---- 历史 ----

test('zapMessagesToHistory：只留请求行 + 状态 + rtt，结构节点记 0，头与体不输出', () => {
  const hist = zapMessagesToHistory(fs.readFileSync(fixture('zap-messages-sample.json'), 'utf8'))
  const lines = hist.trim().split('\n')
  assert.equal(lines.length, 4); assert.match(lines[0], /^GET 200 \d+ \/api\/manager\/demo\/list$/)
  assert.ok(lines.some(l => /^GET 0 - \/api\/manager\/demo$/.test(l)))
  assert.equal(tokenHits(hist, 'eyJhbGciOiJIUzI1NiJ9'), 0); assert.equal(/Bearer|password|sid=/.test(hist), false)
})

test('zapMessagesToHistory：坏输入空串；缺 requestHeader 的消息跳过；查询串原样保留', () => {
  assert.equal(zapMessagesToHistory('坏输入'), '')
  assert.equal(zapMessagesToHistory({ messages: [{ responseHeader: 'HTTP/1.1 200 OK' }] }), '')
  const text = zapMessagesToHistory({ messages: [{ requestHeader: 'POST /api/manager/demo/submit?q=1 HTTP/1.1' }] })
  assert.equal(text.trim(), 'POST 0 - /api/manager/demo/submit?q=1')
})

// ---- 脱敏 ----

test('sanitizeScannerText：令牌与头值不落盘，请求行保留', () => {
  const dirty = 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.eyJzaWduIjoiYWJjZGVmZ2hpamtsbW5vcA.c2lnbmF0dXJl\nGET 200 12 /api/manager/demo\nSet-Cookie: sid=abc; Path=/'
  const clean = sanitizeScannerText(dirty)
  assert.equal(tokenHits(clean, 'eyJhbGciOiJIUzI1NiJ9'), 0)
  assert.equal(/sid=abc/.test(clean), false)
  assert.equal(/GET 200 12 \/api\/manager\/demo/.test(clean), true)
})

test('sanitizeScannerText：Cookie 头整行抹值、裸 JWT 形态串抹掉；tokenHits 按出现次数计数', () => {
  const dirty = 'Cookie: session=abcdef123456; Path=/\nGET 200 3 /api/manager/demo/detail/3\ntoken=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXZhbHVl\n'
  const clean = sanitizeScannerText(dirty)
  assert.equal(tokenHits(clean, 'eyJhbGciOiJIUzI1NiJ9'), 0)
  assert.equal(/abcdef123456/.test(clean), false)
  assert.match(clean, /Cookie: \*\*\*/)
  assert.equal(/GET 200 3 \/api\/manager\/demo\/detail\/3/.test(clean), true)
  assert.equal(tokenHits(dirty, 'abcdef123456'), 1)
  assert.equal(tokenHits('x ty ty x', 'ty'), 2)
  assert.equal(tokenHits('anything', ''), 0)
})

// ---- 本机路径打码 ----

test('maskLocalPaths：Windows 盘符（两种斜杠）、UNC、Git Bash、常见 Unix 根整体替换成 <路径>', () => {
  assert.equal(maskLocalPaths('容器起不来：C:\\Users\\someone\\run\\zap-mount: no such file'), '容器起不来：<路径> no such file')
  assert.equal(maskLocalPaths('docker: create C:/Users/someone/run/zap-mount: 另一种盘符形态'), 'docker: create <路径> 另一种盘符形态')
  assert.equal(maskLocalPaths('共享不可达 \\\\host\\share\\dir'), '共享不可达 <路径>')
  assert.equal(maskLocalPaths('Git Bash 的挂载源 /c/Users/someone/run/zap-mount 也打掉'), 'Git Bash 的挂载源 <路径> 也打掉')
  for (const root of ['/home/u/e2e', '/Users/u/e2e', '/root/x', '/tmp/sec-x', '/private/var/folders/ab/x', '/var/folders/ab/x']) {
    assert.equal(maskLocalPaths(`跑不了 ${root}`), '跑不了 <路径>', root)
  }
  assert.equal(maskLocalPaths('C:\\Users\\x:/zap/wrk:rw 的挂载参数整段算路径'), '<路径> 的挂载参数整段算路径')
  assert.equal(maskLocalPaths(null), '', '非字符串输入按空串口径')
})

test('maskLocalPaths：不误伤 URL 路径段与接口路径；替换幂等', () => {
  assert.equal(maskLocalPaths('http://host.docker.internal:5000/api/manager/demo/list?page=2'), 'http://host.docker.internal:5000/api/manager/demo/list?page=2')
  assert.equal(maskLocalPaths('POST /JSON/core/view/version/ -> http://127.0.0.1:8090/JSON/core/view/alerts/'), 'POST /JSON/core/view/version/ -> http://127.0.0.1:8090/JSON/core/view/alerts/')
  assert.equal(maskLocalPaths('/api/manager/auth/info 与 /help/1.0/swagger.json 不动'), '/api/manager/auth/info 与 /help/1.0/swagger.json 不动')
  assert.equal(maskLocalPaths('context /e2e/.e2e-runtime 与 /health 不动'), 'context /e2e/.e2e-runtime 与 /health 不动')
  assert.equal(maskLocalPaths('zap.sh -daemon -host 0.0.0.0 -port 8090 -config api.disablekey=true'), 'zap.sh -daemon -host 0.0.0.0 -port 8090 -config api.disablekey=true')
  const once = maskLocalPaths('起不来：C:\\Users\\someone\\run\\zap-mount 与 /c/Users/someone/run/zap-mount')
  assert.equal(maskLocalPaths(once), once, '幂等：<路径> 不会被再次替换')
  assert.equal(maskLocalPaths('混着来：C:\\x 与 /home/u 与 /api/manager/list'), '混着来：<路径> 与 <路径> 与 /api/manager/list')
})

// ---- 完成判定 ----

test('assessZapRun：四项都过才算完成；任一不过 → 未完成并写明', () => {
  const ok = 'POST 200 5 /api/manager/demo\nGET 200 7 /api/manager/auth/info\nGET 401 3 /api/app/auth/refresh\nGET 0 - /api/manager'
  const P = ['/api/manager/auth/info']
  assert.deepEqual(assessZapRun({ historyText: ok, excludePaths: ['/api/manager/auth/logout'], protectedPaths: P }), { complete: true, checks: { excluded: true, protected: true, unauthorized: true, coverage: true }, reason: null })
  const selfLogout = 'POST 200 5 /api/manager/auth/logout\nGET 200 7 /api/manager/auth/info\n'
  const r1 = assessZapRun({ historyText: selfLogout, excludePaths: ['/api/manager/auth/logout'], protectedPaths: P })
  assert.equal(r1.complete, false); assert.equal(r1.checks.excluded, false); assert.match(r1.reason, /logout/)
  const stray401 = 'GET 200 7 /api/manager/auth/info\nGET 401 3 /api/manager/user/list\n'
  const r2 = assessZapRun({ historyText: stray401, excludePaths: [], protectedPaths: P })
  assert.equal(r2.checks.unauthorized, false); assert.match(r2.reason, /401/)
  const opsSecret = 'GET 200 7 /api/manager/auth/info\nGET 401 3 /api/admin/config/reload\n'
  assert.equal(assessZapRun({ historyText: opsSecret, excludePaths: [], protectedPaths: P, expected401: expected401For([{ method: 'GET', path: '/api/admin/config/reload', kind: 'ops-secret' }]) }).checks.unauthorized, true)
  const lowCov = assessZapRun({ historyText: ok, excludePaths: [], protectedPaths: P, coverage: { rows: 10, covered: 5 } })
  assert.equal(lowCov.checks.coverage, false); assert.match(lowCov.reason, /覆盖/)
})

test('assessZapRun：排除端点带 {id} 按前缀匹配（历史里出现 1 次就不过）；受保护端点带 {id} 放宽', () => {
  const hist = 'POST 200 5 /api/manager/menu/delete/12\nGET 200 7 /api/manager/demo/detail/3\n'
  const r = assessZapRun({ historyText: hist, excludePaths: ['/api/manager/menu/delete/{id}'], protectedPaths: ['/api/manager/demo/detail/{id}'] })
  assert.equal(r.complete, false)
  assert.equal(r.checks.excluded, false)
  assert.equal(r.checks.protected, true)
  assert.match(r.reason, /menu\/delete/)
})

test('expected401For：只收名单里的 kind；{id} 整行匹配；extra 追加；EXPECTED_401 覆盖登录 / 刷新 / 小程序态 / 运维密钥', () => {
  assert.ok(EXPECTED_401.every(re => re instanceof RegExp))
  assert.equal(EXPECTED_401.some(re => re.test('/api/manager/auth/login')), true)
  assert.equal(EXPECTED_401.some(re => re.test('/api/manager/auth/public-refresh')), true)
  assert.equal(EXPECTED_401.some(re => re.test('/api/app/auth/refresh')), true)
  assert.equal(EXPECTED_401.some(re => re.test('/api/admin/config/reload')), true)
  assert.equal(EXPECTED_401.some(re => re.test('/api/manager/user/list')), false)
  const patterns = expected401For([
    { method: 'GET', path: '/api/manager/user/list', kind: 'permission' },
    { method: 'GET', path: '/api/manager/provider/key/{id}', kind: 'provider-apikey' },
  ], ['/api/manager/ops/reload'])
  const hist = 'GET 401 3 /api/manager/provider/key/3\nGET 401 3 /api/manager/provider/key/3/sub\nGET 401 3 /api/manager/user/list\nGET 401 3 /api/manager/ops/reload\n'
  const r = assessZapRun({ historyText: hist, excludePaths: [], protectedPaths: [], expected401: patterns })
  assert.equal(r.checks.unauthorized, false)
  assert.match(r.reason, /provider\/key\/3\/sub/, '整行锚定：子路径不算预期')
  assert.match(r.reason, /user\/list/, 'kind 不在名单里的行不进预期表')
  assert.doesNotMatch(r.reason, /ops\/reload/, 'extra 追加的路径算预期')
})

test('assessZapRun：coverage 的 covered 缺失 / 非数时 reason 不出现 undefined', () => {
  const r = assessZapRun({ historyText: 'GET 200 5 /api/manager/demo\n', excludePaths: [], protectedPaths: [], coverage: { rows: 10 } })
  assert.equal(r.checks.coverage, false)
  assert.doesNotMatch(r.reason, /undefined/)
  assert.match(r.reason, /\?\/10/)
})

test('ZAP_PLUGIN_CATEGORY：设计点名的 id 归类，其余按 other', () => {
  assert.equal(ZAP_PLUGIN_CATEGORY['40012'], 'xss'); assert.equal(ZAP_PLUGIN_CATEGORY['40014'], 'xss'); assert.equal(ZAP_PLUGIN_CATEGORY['40016'], 'xss'); assert.equal(ZAP_PLUGIN_CATEGORY['40026'], 'xss')
  assert.equal(ZAP_PLUGIN_CATEGORY['40018'], 'sqli'); assert.equal(ZAP_PLUGIN_CATEGORY['40019'], 'sqli'); assert.equal(ZAP_PLUGIN_CATEGORY['40027'], 'sqli')
  assert.equal(ZAP_PLUGIN_CATEGORY['20019'], 'open-redirect'); assert.equal(ZAP_PLUGIN_CATEGORY['7'], 'rfi')
  assert.equal(ZAP_PLUGIN_CATEGORY['90020'], 'command-injection'); assert.equal(ZAP_PLUGIN_CATEGORY['90019'], 'code-injection')
  assert.equal(ZAP_PLUGIN_CATEGORY['6'], 'path-traversal'); assert.equal(ZAP_PLUGIN_CATEGORY['100000'], 'server-error')
  assert.equal(ZAP_PLUGIN_CATEGORY['10021'], undefined, '未点名的 id 不在表里，解析时落 other')
})
