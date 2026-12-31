// sec-deps.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-deps.test.mjs
// 解析 / 分类 / 找文件 / 计划 / 执行全是注入式纯函数：文件系统经 readdirSync / existsSync 注入、子进程经
// captureImpl 注入，不发真实网络请求、不起真实 npm / dotnet。命令输出的样本用 fixtures/ 下的夹具：
// npm audit --json 按官方 v2 形状手写；dotnet package list 的字段名按真实输出核对（.NET 10：topLevelPackages /
// transitivePackages / advisoryurl 全小写键）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  classifyDependencyFindings,
  findDependencyFiles,
  parseDotnetVulnerable,
  parseNpmAudit,
  planDependencyCommands,
  renderDepsMarkdown,
  runDependencyScans,
} from './sec-deps.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const fixture = name => path.join(scriptDir, 'fixtures', name)
const readFixture = name => fs.readFileSync(fixture(name), 'utf8')

/** 临时目录：用完删掉 */
function makeDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

/** capture 的成功返回 */
const okOut = stdout => ({ ok: true, code: 0, stdout, stderr: '', timedOut: false })

/** 依赖扫描的假 capture：npm 全量回夹具、--omit=dev 回指定内容、dotnet 回指定内容；calls 记录每次调用 */
function depsCapture(calls, { npm = readFixture('npm-audit.json'), npmProd = '', dotnet = readFixture('dotnet-package-list.json') } = {}) {
  return async (command, args, options) => {
    calls.push({ command, args, options })
    const line = args.join(' ')
    if ((command === 'npm' || (command === 'cmd.exe' && line.includes('npm')))) {
      return okOut(line.includes('--omit=dev') ? npmProd : npm)
    }
    if (command === 'dotnet') return okOut(dotnet)
    return { ok: false, code: null, stdout: '', stderr: '', timedOut: false }
  }
}

// ---- parseNpmAudit：统计与逐条（简报用例逐字保留）----

test('parseNpmAudit：统计与逐条', () => {
  const r = parseNpmAudit(readFixture('npm-audit.json'))
  assert.equal(r.ok, true); assert.equal(r.total, 2); assert.equal(r.bySeverity.critical, 1)
  assert.deepEqual(r.items.map(i => [i.name, i.severity, i.isDirect]), [['left-pad', 'critical', true], ['eslint-plugin-x', 'high', false]])
})

test('parseNpmAudit：缺 vulnerabilities 键的合法 JSON 不是干净结果 → ok false（v1 老输出、形状漂移不许落成 0 发现）', () => {
  for (const bad of ['不是 JSON', '[]', 'null', '{}', '{"foo":1}', '{"advisories":{"a":1},"metadata":{"vulnerabilities":{"total":3,"critical":3}}}', '{"vulnerabilities":[]}', '{"vulnerabilities":null}']) {
    const r = parseNpmAudit(bad)
    assert.equal(r.ok, false, bad)
    assert.deepEqual(r.items, [], bad)
  }
  const clean = parseNpmAudit('{"vulnerabilities":{},"metadata":{"vulnerabilities":{"total":0,"critical":0,"high":0,"moderate":0,"low":0}}}')
  assert.deepEqual(clean, { ok: true, total: 0, bySeverity: { critical: 0, high: 0, moderate: 0, low: 0 }, items: [] }, 'vulnerabilities 在（哪怕是空对象）才是干净形状——npm audit v2 的 0 告警输出带这个键')
})

test('parseNpmAudit：vulnerabilities 的条目不是普通对象 → 整体 ok false（条目结构坏 = 没读懂这一部分，不静默丢条目）', () => {
  for (const bad of ['{"vulnerabilities":{"a":"text"}}', '{"vulnerabilities":{"a":null}}', '{"vulnerabilities":{"a":1}}', '{"vulnerabilities":{"a":[]}}']) {
    assert.equal(parseNpmAudit(bad).ok, false, bad)
  }
})

test('parseNpmAudit：{"error": …} 的错误对象（audit 端点取不到时 npm 的输出）不是干净结果 → ok false', () => {
  const errorJson = JSON.stringify({ error: { summary: 'audit endpoint returned an error', detail: '404' } })
  const r = parseNpmAudit(errorJson)
  assert.equal(r.ok, false, '错误对象当成干净会把没跑成记成无漏洞')
  assert.deepEqual(r.items, [])
})

test('parseNpmAudit：via 的对象条目归一成字符串（标题优先），公告地址单独带走；metadata 缺了按条目计数', () => {
  const text = JSON.stringify({
    vulnerabilities: {
      pkg: {
        name: 'pkg', severity: 'high', isDirect: false,
        via: ['别的包', { source: 1, name: 'pkg', title: '示例公告标题', severity: 'high', url: 'https://example.com/a' }],
        range: '<2.0.0',
      },
    },
  })
  const r = parseNpmAudit(text)
  assert.equal(r.total, 1, 'metadata 缺失按条目数')
  assert.deepEqual(r.bySeverity, { critical: 0, high: 1, moderate: 0, low: 0 })
  assert.deepEqual(r.items[0].via, ['别的包', '示例公告标题'])
  assert.equal(r.items[0].url, 'https://example.com/a')
  assert.equal(r.items[0].range, '<2.0.0')
})

// ---- parseDotnetVulnerable：无漏洞样本 ok 且空，有漏洞样本逐条（简报用例逐字保留）----

test('parseDotnetVulnerable：无漏洞样本 ok 且空，有漏洞样本逐条', () => {
  assert.deepEqual(parseDotnetVulnerable(readFixture('dotnet-package-list.json')), { ok: true, items: [] })
  const r = parseDotnetVulnerable(readFixture('dotnet-package-list-vuln.json'))
  assert.equal(r.items[0].severity, 'High'); assert.equal(r.items[0].transitive, true)
  assert.equal(r.items[0].name, 'Newtonsoft.Json'); assert.equal(r.items[0].version, '12.0.1')
  assert.equal(r.items[0].framework, 'net10.0')
  assert.equal(r.items[0].advisoryUrl, 'https://github.com/advisories/GHSA-5crp-9r3c-p9vr', 'advisoryurl 全小写键认得')
})

test('parseDotnetVulnerable：直接依赖条目 transitive false；不是 JSON / 不是对象 → ok false；一条包两条公告出两条', () => {
  const direct = parseDotnetVulnerable(JSON.stringify({
    projects: [{ path: 'p.csproj', frameworks: [{ framework: 'net10.0', topLevelPackages: [{ id: 'A.B', resolvedVersion: '1.0.0', vulnerabilities: [{ severity: 'Critical', advisoryurl: 'https://example.com/x' }] }] }] }],
  }))
  assert.equal(direct.items[0].transitive, false)
  assert.equal(direct.items[0].severity, 'Critical')
  const twoAdvisories = parseDotnetVulnerable(JSON.stringify({
    projects: [{ frameworks: [{ topLevelPackages: [{ id: 'A.B', resolvedVersion: '1.0.0', vulnerabilities: [{ severity: 'High', advisoryurl: 'https://example.com/1' }, { severity: 'Moderate' }] }] }] }],
  }))
  assert.equal(twoAdvisories.items.length, 2, '一条包两条公告 → 两条（级别各自带走）')
  assert.equal(twoAdvisories.items[1].advisoryUrl, null, '没有公告地址记 null')
  for (const bad of ['不是 JSON', '[]', '{}', '{"version":1,"problems":["示例问题"]}', '{"projects":{}}']) assert.equal(parseDotnetVulnerable(bad).ok, false, bad)
})

test('parseDotnetVulnerable：条目级「在但形状不对」→ 整体 ok false（不静默丢条目）；frameworks 缺键维持干净', () => {
  const badCases = [
    '{"projects":["text"]}',
    '{"projects":[{"path":"p.csproj","frameworks":"text"}]}',
    '{"projects":[{"frameworks":["text"]}]}',
    '{"projects":[{"frameworks":[{"framework":"net10.0","topLevelPackages":"text"}]}]}',
    '{"projects":[{"frameworks":[{"transitivePackages":{}}]}]}',
    '{"projects":[{"frameworks":[{"topLevelPackages":["text"]}]}]}',
    '{"projects":[{"frameworks":[{"topLevelPackages":[{"id":"A","vulnerabilities":"text"}]}]}]}',
    '{"projects":[{"frameworks":[{"topLevelPackages":[{"id":"A","vulnerabilities":["text"]}]}]}]}',
  ]
  for (const bad of badCases) assert.equal(parseDotnetVulnerable(bad).ok, false, bad)
  const noFrameworks = parseDotnetVulnerable('{"projects":[{"path":"p.csproj"}]}')
  assert.deepEqual(noFrameworks, { ok: true, items: [] }, 'frameworks 缺键 = 真实无漏洞形状，维持干净')
})

// ---- classifyDependencyFindings：prod 的 high 计候选 Major，dev-only 与 low 记线索（简报用例逐字保留）----

test('classifyDependencyFindings：prod 的 high 计候选 Major，dev-only 与 low 记线索', () => {
  const npmAll = parseNpmAudit(readFixture('npm-audit.json'))
  const npmProd = { ok: true, total: 1, bySeverity: { critical: 1, high: 0, moderate: 0, low: 0 }, items: [{ name: 'left-pad', severity: 'critical', isDirect: true, via: [], range: '*' }] }
  const r = classifyDependencyFindings({ npmAll, npmProd, dotnet: { ok: true, items: [] } })
  assert.deepEqual(r.findings.map(f => [f.type, f.proposedSeverity, f.verified]), [['dep-critical', 'Major', false]])
  assert.deepEqual(r.leads.map(l => [l.name, l.reason]), [['eslint-plugin-x', 'dev-only']])
})

test('classifyDependencyFindings：Finding 的形状与 id——source deps、category A06、unconfirmed、needsDeployRecheck false、id 稳定且多条按序号排', () => {
  const npmAll = parseNpmAudit(readFixture('npm-audit.json'))
  const npmProd = { ok: true, items: [{ name: 'left-pad', severity: 'critical', isDirect: true, via: ['示例公告'], range: '<1.3.0', url: 'https://example.com/a', project: 'frontend/web' }] }
  const dotnet = parseDotnetVulnerable(readFixture('dotnet-package-list-vuln.json'))
  const a = classifyDependencyFindings({ npmAll, npmProd, dotnet, runId: 'r1' })
  const b = classifyDependencyFindings({ npmAll, npmProd, dotnet, runId: 'r1' })
  assert.deepEqual(a.findings.map(f => f.id), b.findings.map(f => f.id), '同样的输入两次跑出同样的 id')
  assert.deepEqual(a.findings.map(f => f.id), ['SEC-r1-D01', 'SEC-r1-D01-2'], '第一条 SEC-<runId>-D01，其余加序号')
  for (const finding of a.findings) {
    assert.equal(finding.source, 'deps')
    assert.equal(finding.category, 'A06')
    assert.equal(finding.status, 'unconfirmed')
    assert.equal(finding.verified, false)
    assert.equal(finding.needsDeployRecheck, false)
    assert.ok(typeof finding.title === 'string' && finding.title.includes(finding.id === 'SEC-r1-D01' ? 'left-pad' : 'Newtonsoft.Json'))
    assert.ok(finding.evidence.request !== '' && finding.evidence.response !== '', '证据两段都非空')
    assert.ok(!JSON.stringify(finding).includes(os.tmpdir()), '证据里不写本机绝对路径')
  }
  const npmFinding = a.findings[0]
  assert.ok(npmFinding.evidence.response.includes('直接依赖'), '直接 / 传递写进详情')
  assert.ok(npmFinding.evidence.response.includes('<1.3.0'), '漏洞范围写进详情')
  assert.ok(npmFinding.evidence.response.includes('frontend/web'), '工程写进详情（相对路径）')
  const dotnetFinding = a.findings[1]
  assert.equal(dotnetFinding.type, 'dep-high', 'dotnet 的 High → dep-high')
  assert.ok(dotnetFinding.evidence.response.includes('传递依赖'), 'transitivePackages 的条目是传递依赖')
  assert.equal(dotnetFinding.endpoint, 'workspace/SecSample/SecSample.csproj', 'endpoint 带工程相对路径')
})

test('classifyDependencyFindings：dotnet 的 Critical / High 计发现，Moderate / Low 记线索；同一公告多工程重复按「包 + 公告」去重', () => {
  const dotnet = { ok: true, items: [
    { project: 'a/A.csproj', framework: 'net10.0', name: 'Vuln.High', version: '1.0.0', severity: 'High', advisoryUrl: 'https://example.com/h', transitive: true },
    { project: 'b/B.csproj', framework: 'net10.0', name: 'Vuln.High', version: '1.0.0', severity: 'High', advisoryUrl: 'https://example.com/h', transitive: true },
    { project: 'a/A.csproj', framework: 'net10.0', name: 'Vuln.Moderate', version: '2.0.0', severity: 'Moderate', advisoryUrl: null, transitive: false },
    { project: 'a/A.csproj', framework: 'net10.0', name: 'Vuln.Low', version: '3.0.0', severity: 'Low', advisoryUrl: null, transitive: true },
    { project: 'a/A.csproj', framework: 'net10.0', name: 'Vuln.Critical', version: '4.0.0', severity: 'Critical', advisoryUrl: 'https://example.com/c', transitive: true },
  ] }
  const r = classifyDependencyFindings({ npmAll: { ok: true, items: [] }, npmProd: { ok: true, items: [] }, dotnet, runId: 'r2' })
  assert.deepEqual(r.findings.map(f => f.type), ['dep-critical', 'dep-high'], 'Critical / High 各成发现，id 序按名字排')
  assert.equal(r.findings.filter(f => f.name === 'Vuln.High' || f.title.includes('Vuln.High')).length, 1, '同一公告经两条工程只记一条')
  const high = r.findings.find(f => f.type === 'dep-high')
  assert.ok(high.evidence.response.includes('b/B.csproj'), '被去重的另一处工程写进详情')
  assert.deepEqual(r.leads.map(l => [l.ecosystem, l.name, l.reason]), [['dotnet', 'Vuln.Moderate', '级别 Moderate'], ['dotnet', 'Vuln.Low', '级别 Low']])
})

test('classifyDependencyFindings：npm prod 的 moderate / low 只记线索不进发现；npmProd 与 npmAll 都空 → 全空', () => {
  const npmProd = { ok: true, items: [{ name: 'minor-pkg', severity: 'moderate', isDirect: true, via: [], range: '*' }] }
  const r = classifyDependencyFindings({ npmAll: { ok: true, items: [] }, npmProd, dotnet: { ok: true, items: [] } })
  assert.equal(r.findings.length, 0)
  assert.deepEqual(r.leads, [{ ecosystem: 'npm', name: 'minor-pkg', severity: 'moderate', reason: '级别 moderate' }])
  const empty = classifyDependencyFindings({ npmAll: { ok: true, items: [] }, npmProd: { ok: true, items: [] }, dotnet: { ok: true, items: [] } })
  assert.deepEqual(empty, { findings: [], leads: [] })
})

test('classifyDependencyFindings：prod 侧没跑成（整体没跑或该锁 prod 没跑）→ 全量侧线索不冒充 dev-only，reason 指向归属未知', () => {
  const npmAll = parseNpmAudit(readFixture('npm-audit.json'))
  // prod 整体没跑成（ok false）——「是否 dev-only」无从判断
  const r1 = classifyDependencyFindings({ npmAll, npmProd: { ok: false, items: [] }, dotnet: { ok: true, items: [] } })
  assert.equal(r1.findings.length, 0)
  assert.deepEqual(r1.leads.map(l => [l.name, l.reason]), [['left-pad', 'prod 侧未执行，dev / prod 归属未知'], ['eslint-plugin-x', 'prod 侧未执行，dev / prod 归属未知']])
  // 该锁的 prod 没跑成（runDependencyScans 在条目上标 prodRan: false）——同样不冒充
  const r2 = classifyDependencyFindings({
    npmAll: { ok: true, items: [{ name: 'x', severity: 'high', isDirect: false, via: [], range: '*', url: null, project: 'web', prodRan: false }] },
    npmProd: { ok: true, items: [] },
    dotnet: { ok: true, items: [] },
  })
  assert.deepEqual(r2.leads.map(l => [l.name, l.reason]), [['x', 'prod 侧未执行，dev / prod 归属未知']])
  // prod 跑成了 → 照旧标 dev-only
  const r3 = classifyDependencyFindings({
    npmAll,
    npmProd: { ok: true, items: [{ name: 'left-pad', severity: 'critical', isDirect: true, via: [], range: '*' }] },
    dotnet: { ok: true, items: [] },
  })
  assert.deepEqual(r3.leads.map(l => [l.name, l.reason]), [['eslint-plugin-x', 'dev-only']], 'prod 跑成时维持 dev-only 口径')
})

// ---- findDependencyFiles：跳过 node_modules / bin / obj 与隐藏目录 ----

test('findDependencyFiles：找到 package-lock.json 与 *.csproj，跳过 node_modules / bin / obj / 隐藏目录', () => {
  const project = makeDir('sec-deps-files-')
  try {
    const root = project.dir
    for (const rel of [
      'frontend/web/package-lock.json',
      'frontend/web/sub/package-lock.json',
      'backend/Sec.Api/Sec.Api.csproj',
      'backend/Sec.Api/nested/Other.csproj',
      'frontend/web/node_modules/left-pad/package-lock.json',
      'backend/Sec.Api/obj/Never.csproj',
      'backend/Sec.Api/bin/Never.csproj',
      '.hidden/package-lock.json',
    ]) {
      fs.mkdirSync(path.join(root, ...path.posix.dirname(rel).split('/')), { recursive: true })
      fs.writeFileSync(path.join(root, ...rel.split('/')), '{}')
    }
    const found = findDependencyFiles(root, { readdirSync: fs.readdirSync })
    assert.deepEqual(found.npmLocks, [path.join(root, 'frontend', 'web', 'package-lock.json'), path.join(root, 'frontend', 'web', 'sub', 'package-lock.json')], '锁按名字序、跳过 node_modules')
    assert.deepEqual(found.dotnetProjects, [path.join(root, 'backend', 'Sec.Api', 'Sec.Api.csproj'), path.join(root, 'backend', 'Sec.Api', 'nested', 'Other.csproj')], '工程按名字序、跳过 bin / obj')
  } finally {
    project.cleanup()
  }
})

test('findDependencyFiles：readdirSync 抛错的条目按文件处理（按名字收），抛 ENOENT 的同名条目忽略；根读不了 → 两手空空不抛错', () => {
  const project = makeDir('sec-deps-walk-')
  try {
    const root = project.dir
    const readdirSync = dir => {
      const p = String(dir)
      if (p === root) return ['package-lock.json', 'App.csproj', 'sub', 'gone']
      if (p === path.join(root, 'package-lock.json') || p === path.join(root, 'App.csproj')) {
        throw Object.assign(new Error('ENOTDIR'), { code: 'ENOTDIR' })
      }
      if (p === path.join(root, 'gone')) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      if (p === path.join(root, 'sub')) return ['inner.csproj']
      if (p === path.join(root, 'sub', 'inner.csproj')) throw Object.assign(new Error('ENOTDIR'), { code: 'ENOTDIR' })
      return []
    }
    const found = findDependencyFiles(root, { readdirSync })
    assert.deepEqual(found.npmLocks, [path.join(root, 'package-lock.json')], '抛 ENOTDIR 的条目按文件收')
    assert.deepEqual(found.dotnetProjects, [path.join(root, 'App.csproj'), path.join(root, 'sub', 'inner.csproj')])
    assert.deepEqual(findDependencyFiles(path.join(root, 'nope'), { readdirSync: () => { throw new Error('ENOENT') } }), { npmLocks: [], dotnetProjects: [] })
  } finally {
    project.cleanup()
  }
})

test('findDependencyFiles：目录符号链接不跟随（注入 Dirent 形条目钉住；真实 junction 建得起来也验一遍）', () => {
  const project = makeDir('sec-deps-sym-')
  try {
    const root = project.dir
    fs.writeFileSync(path.join(root, 'App.csproj'), '<Project />')
    const readdirSync = (dir, options) => {
      const p = String(dir)
      if (p === root) {
        return [
          { name: 'loop', isDirectory: () => true, isSymbolicLink: () => true },
          { name: 'App.csproj', isDirectory: () => false, isSymbolicLink: () => false },
        ]
      }
      if (p === path.join(root, 'loop')) return [{ name: 'Nested.csproj', isDirectory: () => false, isSymbolicLink: () => false }]
      return []
    }
    const found = findDependencyFiles(root, { readdirSync })
    assert.deepEqual(found.dotnetProjects, [path.join(root, 'App.csproj')], '符号链接目录整棵跳过（loop 里的工程不收、也不成环）')
    let linked = false
    try {
      fs.symlinkSync(root, path.join(root, 'selfloop'), process.platform === 'win32' ? 'junction' : 'dir')
      linked = true
    } catch { /* Windows 没权限建不了就跳过这半段——注入那条已钉住行为 */ }
    if (linked) {
      const real = findDependencyFiles(root, { readdirSync: fs.readdirSync })
      assert.deepEqual(real.dotnetProjects, [path.join(root, 'App.csproj')], '真实符号链接同样不跟随（只收根下的 App.csproj，绕 selfloop 不重复）')
    }
  } finally {
    project.cleanup()
  }
})

test('findDependencyFiles：递归限深——深处的锁不收、不会无限走下去', () => {
  const deep = makeDir('sec-deps-deep-')
  try {
    const base = deep.dir
    const readdirSync = dir => {
      const p = String(dir)
      if (p === base) return ['a']
      const depth = p.slice(base.length + 1).split(path.sep).length
      return depth >= 15 ? ['package-lock.json'] : ['a']
    }
    const found = findDependencyFiles(base, { readdirSync })
    assert.deepEqual(found, { npmLocks: [], dotnetProjects: [] }, '超过限深的层级不再遍历')
  } finally {
    deep.cleanup()
  }
})

// ---- planDependencyCommands：npm 每个锁两条、dotnet 每个工程一条 ----

test('planDependencyCommands：npm 每个锁两条（全量 + --omit=dev），dotnet 每个工程一条且 --project 指到工程', () => {
  const lock = path.join('/p', 'frontend', 'web', 'package-lock.json')
  const csproj = path.join('/p', 'backend', 'Sec.Api', 'Sec.Api.csproj')
  const posixPlans = planDependencyCommands({ npmLocks: [lock], dotnetProjects: [csproj] }, { platform: 'linux' })
  assert.equal(posixPlans.length, 3)
  assert.deepEqual(posixPlans[0], { tool: 'npm', command: 'npm', args: ['audit', '--json'], cwd: path.dirname(lock), kind: 'npm-all' })
  assert.deepEqual(posixPlans[1], { tool: 'npm', command: 'npm', args: ['audit', '--json', '--omit=dev'], cwd: path.dirname(lock), kind: 'npm-prod' })
  assert.equal(posixPlans[2].tool, 'dotnet')
  assert.equal(posixPlans[2].command, 'dotnet')
  assert.deepEqual(posixPlans[2].args, ['package', 'list', '--project', csproj, '--format', 'json', '--vulnerable', '--include-transitive'])
  assert.equal(posixPlans[2].cwd, path.dirname(csproj))
  const winPlans = planDependencyCommands({ npmLocks: [lock], dotnetProjects: [] }, { platform: 'win32' })
  assert.deepEqual(winPlans[0].command, 'cmd.exe', 'Windows 上 npm 是 .cmd，经 cmd.exe 转一手')
  assert.deepEqual(winPlans[0].args.slice(0, 4), ['/d', '/s', '/c', 'npm'])
  assert.ok(winPlans[0].args.includes('--omit=dev') === false && winPlans[1].args.includes('--omit=dev'), '第二条带 --omit=dev')
})

// ---- runDependencyScans：注入 capture 的执行与 notRun 分类 ----

test('runDependencyScans：正常路径——npm 全量 / prod 合并（条目带相对工程目录）、dotnet 条目改相对路径；env 整体传入', async () => {
  const project = makeDir('sec-deps-run-')
  try {
    const root = project.dir
    const lock = path.join(root, 'frontend', 'web', 'package-lock.json')
    const csproj = path.join(root, 'backend', 'Sec.Api', 'Sec.Api.csproj')
    fs.mkdirSync(path.dirname(lock), { recursive: true }); fs.writeFileSync(lock, '{}')
    fs.mkdirSync(path.join(path.dirname(csproj), 'obj'), { recursive: true }); fs.writeFileSync(path.join(path.dirname(csproj), 'obj', 'project.assets.json'), '{}')
    const calls = []
    const r = await runDependencyScans({
      projectRoot: root,
      captureImpl: depsCapture(calls, {
        npmProd: '{"vulnerabilities":{},"metadata":{"vulnerabilities":{"total":0,"critical":0,"high":0,"moderate":0,"low":0}}}',
        dotnet: readFixture('dotnet-package-list-vuln.json'),
      }),
      files: { npmLocks: [lock], dotnetProjects: [csproj] },
    })
    assert.deepEqual(r.notRun, [], '全跑成没有未执行')
    assert.equal(calls.length, 3, 'npm 两条 + dotnet 一条')
    for (const call of calls) {
      assert.ok(call.options && typeof call.options.env === 'object', 'capture 的 env 整体传入')
      assert.equal(call.options.timeoutMs, 120000, '默认超时分钟级')
    }
    assert.equal(r.npmAll.ok, true)
    assert.deepEqual(r.npmAll.items.map(item => item.project), ['frontend/web', 'frontend/web'], 'npm 条目带相对项目根的工程目录（夹具两条）')
    assert.equal(r.npmProd.ok, true)
    assert.deepEqual(r.dotnet.items[0].project, 'workspace/SecSample/SecSample.csproj', 'dotnet 条目的工程路径保持相对（真实输出是根下绝对路径，会被改成相对项目根）')
    assert.deepEqual({ ...r.scanned }, { npmLocks: 1, dotnetProjects: 1 }, 'scanned 报告做了什么（coverage 的 done 备注用）')
  } finally {
    project.cleanup()
  }
})

test('runDependencyScans：npm 退出码 1（有发现）按成功解析；命令不可用 / 超时 / 输出不是 JSON 各进 notRun 带原因', async () => {
  const project = makeDir('sec-deps-nr-')
  try {
    const root = project.dir
    const auditText = '{"vulnerabilities":{"left-pad":{"name":"left-pad","severity":"critical","isDirect":true,"via":[{"title":"t"}],"range":"<1.3.0"}},"metadata":{"vulnerabilities":{"total":1,"critical":1,"high":0,"moderate":0,"low":0}}}'
    const audit = '{"vulnerabilities":{},"metadata":{"vulnerabilities":{"total":0,"critical":0,"high":0,"moderate":0,"low":0}}}'
    // 三个锁，按「全量、prod」成对消费：锁 1 全量解析成功、prod 命令不可用；锁 2 超时 + 非 JSON；锁 3 两次都不可用
    const queue = [
      { ok: false, code: 1, stdout: auditText, stderr: '', timedOut: false },
      { ok: false, code: null, stdout: '', stderr: 'spawn ENOENT', timedOut: false },
      { ok: false, code: null, stdout: '部分输出', stderr: '', timedOut: true },
      { ok: false, code: 7, stdout: ' Fatal error:', stderr: '', timedOut: false },
      { ok: false, code: null, stdout: '', stderr: '', timedOut: false },
      { ok: false, code: null, stdout: '', stderr: '', timedOut: false },
    ]
    const locks = ['l1', 'l2', 'l3'].map(name => {
      const lock = path.join(root, name, 'package-lock.json')
      fs.mkdirSync(path.dirname(lock), { recursive: true }); fs.writeFileSync(lock, '{}')
      return lock
    })
    const r = await runDependencyScans({
      projectRoot: root,
      captureImpl: async () => queue.shift(),
      files: { npmLocks: locks, dotnetProjects: [] },
    })
    assert.equal(r.npmAll.ok, true, '退出码 1 按成功解析（有发现不算错误）')
    assert.equal(r.npmAll.total, 1)
    assert.equal(r.npmProd.ok, false, 'prod 侧没有一次解析成功')
    const npmReasons = r.notRun.filter(entry => entry.tool === 'npm').map(entry => entry.reason)
    assert.ok(npmReasons.some(reason => /命令不可用/.test(reason) && reason.includes('l1')), '命令不可用点名工程')
    assert.ok(npmReasons.some(reason => /超时/.test(reason)), '超时进未执行')
    assert.ok(npmReasons.some(reason => /输出不是预期的 JSON/.test(reason)), '非 JSON 进未执行')
    assert.ok(!r.notRun.some(entry => entry.reason.includes('spawn ENOENT') || entry.reason.includes('Fatal error')), 'stderr / 原始 stdout 不进原因')
  } finally {
    project.cleanup()
  }
})

test('runDependencyScans：npm 经 cmd.exe 转手时退出码 9009 也算命令不可用', async () => {
  const project = makeDir('sec-deps-cmd-')
  try {
    const root = project.dir
    const lock = path.join(root, 'package-lock.json')
    fs.writeFileSync(lock, '{}')
    const r = await runDependencyScans({
      projectRoot: root,
      captureImpl: async (command, args) => command === 'cmd.exe'
        ? { ok: false, code: 9009, stdout: '', stderr: '', timedOut: false }
        : { ok: true, code: 0, stdout: '{}', stderr: '', timedOut: false },
      files: { npmLocks: [lock], dotnetProjects: [] },
      platform: 'win32',
    })
    assert.match(r.notRun[0].reason, /命令不可用/, 'cmd.exe 找不到 npm 时退出码是 9009')
    assert.equal(r.npmAll.ok, false, '没解析成任何结果')
  } finally {
    project.cleanup()
  }
})

test('runDependencyScans：npm 回 {"error": …}（公告库取不到）→ notRun 写「公告库取不到」，不记成干净', async () => {
  const project = makeDir('sec-deps-off-')
  try {
    const root = project.dir
    const lock = path.join(root, 'package-lock.json')
    fs.writeFileSync(lock, '{}')
    const errorJson = JSON.stringify({ error: { summary: 'audit endpoint returned an error' } })
    const r = await runDependencyScans({
      projectRoot: root,
      captureImpl: async () => ({ ok: false, code: 1, stdout: errorJson, stderr: '', timedOut: false }),
      files: { npmLocks: [lock], dotnetProjects: [] },
    })
    const npmNotRun = r.notRun.filter(entry => entry.tool === 'npm')
    assert.equal(npmNotRun.length, 2, '全量与 prod 两次各记一条')
    for (const entry of npmNotRun) {
      assert.match(entry.reason, /公告库取不到/)
      assert.ok(!entry.reason.includes('）（'), '括号不叠层：工程名单独一层，不出现「）（」相连')
    }
    assert.equal(r.npmAll.ok, false)
  } finally {
    project.cleanup()
  }
})

test('runDependencyScans：合法 JSON 缺预期键（{"foo":1}）→ notRun「输出不是预期的 JSON 形状」，npm 与 dotnet 同口径', async () => {
  const project = makeDir('sec-deps-shape-')
  try {
    const root = project.dir
    const lock = path.join(root, 'package-lock.json')
    const csproj = path.join(root, 'App.csproj')
    fs.writeFileSync(lock, '{}')
    fs.writeFileSync(csproj, '<Project />')
    fs.mkdirSync(path.join(root, 'obj'), { recursive: true })
    fs.writeFileSync(path.join(root, 'obj', 'project.assets.json'), '{}')
    const r = await runDependencyScans({
      projectRoot: root,
      captureImpl: async () => ({ ok: true, code: 0, stdout: '{"foo":1}', stderr: '', timedOut: false }),
      files: { npmLocks: [lock], dotnetProjects: [csproj] },
    })
    assert.equal(r.npmAll.ok, false, '缺 vulnerabilities 键不是干净')
    assert.equal(r.dotnet.ok, false, '缺 projects 键不是干净')
    const npmReasons = r.notRun.filter(entry => entry.tool === 'npm')
    assert.equal(npmReasons.length, 2, '全量与 prod 各一条')
    for (const entry of npmReasons) assert.match(entry.reason, /输出不是预期的 JSON 形状/)
    assert.match(r.notRun.find(entry => entry.tool === 'dotnet').reason, /输出不是预期的 JSON 形状/)
  } finally {
    project.cleanup()
  }
})

test('runDependencyScans：全量跑成、该锁 prod 没跑成 → notRun 非空、条目标 prodRan false（归属未知给 classify 用）', async () => {
  const project = makeDir('sec-deps-prodran-')
  try {
    const root = project.dir
    const lock = path.join(root, 'package-lock.json')
    fs.writeFileSync(lock, '{}')
    const auditText = '{"vulnerabilities":{"dev-dep":{"name":"dev-dep","severity":"high","isDirect":false,"dev":true,"via":[{"title":"示例公告"}],"range":"<2.0.0"}},"metadata":{"vulnerabilities":{"total":1,"critical":0,"high":1,"moderate":0,"low":0}}}'
    let calls = 0
    const r = await runDependencyScans({
      projectRoot: root,
      captureImpl: async () => {
        calls++
        return calls === 1
          ? { ok: true, code: 0, stdout: auditText, stderr: '', timedOut: false }
          : { ok: false, code: null, stdout: '', stderr: '', timedOut: false }
      },
      files: { npmLocks: [lock], dotnetProjects: [] },
    })
    assert.equal(r.npmAll.ok, true)
    assert.equal(r.npmProd.ok, false)
    assert.ok(r.notRun.length >= 1, 'prod 没跑成进 notRun')
    assert.equal(r.npmAll.items[0].prodRan, false, '该锁的 prod 侧没跑成——条目带标注')
  } finally {
    project.cleanup()
  }
})

test('runDependencyScans：全量没跑成、该锁 prod 跑成 → notRun 非空、npmProd 照常并入（npmAll 不含该锁）', async () => {
  const project = makeDir('sec-deps-allfail-')
  try {
    const root = project.dir
    const lock = path.join(root, 'package-lock.json')
    fs.writeFileSync(lock, '{}')
    const auditClean = '{"vulnerabilities":{},"metadata":{"vulnerabilities":{"total":0,"critical":0,"high":0,"moderate":0,"low":0}}}'
    let calls = 0
    const r = await runDependencyScans({
      projectRoot: root,
      captureImpl: async () => {
        calls++
        return calls === 1
          ? { ok: false, code: null, stdout: '', stderr: '', timedOut: false }
          : { ok: true, code: 0, stdout: auditClean, stderr: '', timedOut: false }
      },
      files: { npmLocks: [lock], dotnetProjects: [] },
    })
    assert.equal(r.npmAll.ok, false, '全量那条没跑成')
    assert.equal(r.npmProd.ok, true, 'prod 侧照常解析并入')
    const npmNotRun = r.notRun.filter(entry => entry.tool === 'npm')
    assert.equal(npmNotRun.length, 1, '只有全量那条记未执行（dotnet 没工程文件的另一条不算）')
    assert.match(npmNotRun[0].reason, /命令不可用/)
  } finally {
    project.cleanup()
  }
})

test('runDependencyScans：项目根之外的工程只留工程文件名——任何情况下不写绝对路径', async () => {
  const project = makeDir('sec-deps-root-')
  try {
    const outside = path.join(os.tmpdir(), `sec-deps-outside-${Date.now()}`, 'Elsewhere.csproj')
    const r = await runDependencyScans({
      projectRoot: project.dir,
      captureImpl: async () => ({
        ok: true, code: 0,
        stdout: JSON.stringify({ projects: [{ path: outside, frameworks: [{ framework: 'net10.0', topLevelPackages: [{ id: 'A.B', resolvedVersion: '1.0.0', vulnerabilities: [{ severity: 'High', advisoryurl: 'https://example.com/x' }] }] }] }] }),
        stderr: '', timedOut: false,
      }),
      files: { npmLocks: [], dotnetProjects: [outside] },
      existsSync: () => true,
    })
    assert.equal(r.dotnet.items[0].project, 'Elsewhere.csproj', '根外的工程只留文件名')
    assert.ok(!JSON.stringify(r.dotnet).includes('sec-deps-outside-'), '整份扫描结果不含根外绝对路径片段')
    const { findings } = classifyDependencyFindings({ npmAll: { ok: true, items: [] }, npmProd: { ok: true, items: [] }, dotnet: r.dotnet, runId: 'r-out' })
    assert.ok(!JSON.stringify(findings).includes('sec-deps-outside-'), 'finding 里不出现绝对路径')
  } finally {
    project.cleanup()
  }
})

test('runDependencyScans：没锁文件 → npm 不跑记「没找到 package-lock.json」；工程未还原 → dotnet 不跑记「工程未还原」；解析失败 → 输出不是预期的 JSON', async () => {
  const project = makeDir('sec-deps-miss-')
  try {
    const root = project.dir
    const csproj = path.join(root, 'App.csproj')
    fs.writeFileSync(csproj, '<Project />')
    fs.mkdirSync(path.join(root, 'obj'), { recursive: true })
    fs.writeFileSync(path.join(root, 'obj', 'project.assets.json'), '{}')
    const calls = []
    const r = await runDependencyScans({
      projectRoot: root,
      captureImpl: depsCapture(calls, { dotnet: '不是 JSON' }),
      files: { npmLocks: [], dotnetProjects: [csproj] },
    })
    assert.equal(calls.length, 1, 'npm 没锁就不跑，dotnet 还原产物在才跑')
    assert.match(r.notRun[0].reason, /没找到 package-lock\.json/)
    assert.equal(r.notRun[0].tool, 'npm')
    assert.match(r.notRun[1].reason, /输出不是预期的 JSON/)
    assert.equal(r.dotnet.ok, false)
    const unrestored = await runDependencyScans({
      projectRoot: root,
      captureImpl: depsCapture([], {}),
      files: { npmLocks: [], dotnetProjects: [csproj] },
      existsSync: () => false,
    })
    const dotnetNotRun = unrestored.notRun.find(entry => entry.tool === 'dotnet')
    assert.ok(dotnetNotRun !== undefined, '工程未还原进 dotnet 的未执行')
    assert.match(dotnetNotRun.reason, /工程未还原（先 dotnet restore）/, '不跑 dotnet restore，没还原记未执行')
    assert.ok(dotnetNotRun.reason.includes('App.csproj'), '原因点名工程（相对路径）')
  } finally {
    project.cleanup()
  }
})

// ---- renderDepsMarkdown：三段渲染、不含原始输出 ----

test('renderDepsMarkdown：发现 / 线索 / 未执行三段；发现带编号与未确认标注；未执行提醒「不是无漏洞」', () => {
  const r = classifyDependencyFindings({
    npmAll: parseNpmAudit(readFixture('npm-audit.json')),
    npmProd: { ok: true, items: [{ name: 'left-pad', severity: 'critical', isDirect: true, via: [], range: '<1.3.0', project: 'frontend/web' }] },
    dotnet: parseDotnetVulnerable(readFixture('dotnet-package-list-vuln.json')),
    runId: 'r9',
  })
  const md = renderDepsMarkdown({ runId: 'r9', findings: r.findings, leads: r.leads, notRun: [{ tool: 'npm', reason: '超时（frontend/web）' }] })
  assert.match(md, /# 依赖漏洞报告（r9）/)
  assert.match(md, /## 发现（2 条）/)
  assert.match(md, /### SEC-r9-D01 /, '发现带编号')
  assert.match(md, /unconfirmed/, '未确认状态进报告')
  assert.match(md, /\[npm\] eslint-plugin-x（high）：dev-only/, '线索逐条带生态 / 名字 / 原因')
  assert.match(md, /## 未执行（1 条）/)
  assert.match(md, /超时（frontend\/web）/)
  assert.match(md, /不代表依赖没有漏洞/, '未执行不是无漏洞的提醒')
  assert.ok(!md.includes('npm notice'), '原始 stdout / stderr 不进报告')
  const clean = renderDepsMarkdown({ runId: 'r9', findings: [], leads: [], notRun: [] })
  assert.ok(clean.endsWith('\n'), '未执行 0 条时报告也以换行收尾（LF + 尾换行）')
})
