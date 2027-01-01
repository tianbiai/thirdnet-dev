// sec-cleanup.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-cleanup.test.mjs
// 全部走注入的假实现：进程核对与结束注入假 isAlive / startedAt / kill，docker 与 PowerShell / ps 注入假 capture，
// 不跑 docker、不杀任何真实进程；文件副作用用临时目录（mkdtempSync，finally 里删掉）。
// 删除接口怎么推、残留分哪几类：规则出处 references/target-and-authorization.md 第 7 节。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  RESIDUE_KINDS,
  deleteRequestFor,
  executeCleanup,
  parsePowerShellCreationMs,
  parseProcessEtimesSeconds,
  planCleanup,
  processStartedAt,
  renderCleanupMarkdown,
} from './sec-cleanup.mjs'
import { listPidFiles } from './sec-process.mjs'

const onlyOnWindows = process.platform !== 'win32' && '只在 Windows 上验证过'

/** 临时目录：用完删掉 */
function makeDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

// ---- deleteRequestFor：从 created.json 条目推删除请求（不重放创建请求）----

test('deleteRequestFor：从创建路径推同模块的 /delete/{id} 行并代入 ID；没有 ID 或找不到行 → null', () => {
  const rows = [{ method: 'POST', path: '/api/manager/order/create', kind: 'permission' }, { method: 'POST', path: '/api/manager/order/delete/{id}', kind: 'permission' }]
  assert.deepEqual(deleteRequestFor({ method: 'POST', path: '/api/manager/order/create', at: 't', id: 42 }, rows), { method: 'POST', path: '/api/manager/order/delete/42' })
  assert.equal(deleteRequestFor({ method: 'POST', path: '/api/manager/order/create', at: 't', id: null }, rows), null)
  assert.equal(deleteRequestFor({ method: 'POST', path: '/api/manager/thing/create', at: 't', id: 1 }, rows), null)
})

test('deleteRequestFor：字符串 ID 同样代入、查询串与尾斜杠不碍事、不是 create 结尾的路径推不出、行缺 {id} 不认', () => {
  const rows = [{ method: 'DELETE', path: '/api/manager/file/delete/{id}/' }]
  assert.deepEqual(deleteRequestFor({ method: 'POST', path: '/api/manager/file/create?x=1', at: 't', id: 'abc-1' }, rows), { method: 'DELETE', path: '/api/manager/file/delete/abc-1/' })
  assert.equal(deleteRequestFor({ method: 'POST', path: '/api/manager/order/list', at: 't', id: 1 }, rows), null, '不是 create 结尾')
  assert.equal(deleteRequestFor({ method: 'POST', path: '/api/manager/order/create', at: 't', id: 1 }, [{ method: 'POST', path: '/api/manager/order/delete/other' }]), null, '删除行不含 {id} 不认')
  assert.equal(deleteRequestFor(null, rows), null)
  assert.equal(deleteRequestFor({ method: 'POST', path: '/api/manager/order/create', at: 't', id: 1 }, '不是数组'), null)
})

test('deleteRequestFor：id 代入经 encodeURIComponent——../、?、#、空白不改变删除路径的结构（同 origin 内不漂移）', () => {
  const rows = [{ method: 'POST', path: '/api/manager/order/delete/{id}', kind: 'permission' }]
  assert.deepEqual(deleteRequestFor({ method: 'POST', path: '/api/manager/order/create', at: 't', id: '../x' }, rows), { method: 'POST', path: '/api/manager/order/delete/..%2Fx' })
  assert.deepEqual(deleteRequestFor({ method: 'POST', path: '/api/manager/order/create', at: 't', id: 'a?b' }, rows), { method: 'POST', path: '/api/manager/order/delete/a%3Fb' })
  assert.deepEqual(deleteRequestFor({ method: 'POST', path: '/api/manager/order/create', at: 't', id: 'a#b c' }, rows), { method: 'POST', path: '/api/manager/order/delete/a%23b%20c' })
})

// ---- planCleanup：容器、进程、数据、产物四类计划与对应残留 ----

test('planCleanup：容器、存活进程、created.json、原始产物与令牌载体各一类；只读模式数据项进残留', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-clean-'))
  try {
    fs.writeFileSync(path.join(dir, 'created.json'), JSON.stringify([{ method: 'POST', path: '/api/manager/order/create', at: 't', id: 7 }]))
    for (const name of ['context.xml', 'zap-alerts.json', 'zap-history.txt', 'nuclei.jsonl', 'token.txt', 'hdr-auth.txt', 'repl.txt']) fs.writeFileSync(path.join(dir, name), '')
    const rows = [{ method: 'POST', path: '/api/manager/order/delete/{id}', kind: 'permission' }]
    const { plan, residue } = planCleanup({ runDir: dir, scope: { runId: 'r1', mode: 'write' }, endpointRows: rows, listPidFilesImpl: () => [] })
    const artifacts = plan.filter(p => p.kind === 'artifact').map(p => path.basename(p.target)).sort()
    assert.deepEqual(artifacts, ['context.xml', 'hdr-auth.txt', 'nuclei.jsonl', 'repl.txt', 'token.txt', 'zap-alerts.json', 'zap-history.txt'])
    assert.deepEqual(plan.map(p => p.kind).sort(), ['artifact', 'artifact', 'artifact', 'artifact', 'artifact', 'artifact', 'artifact', 'container', 'data'])
    assert.equal(plan.find(p => p.kind === 'data').target, '/api/manager/order/delete/7')
    const ro = planCleanup({ runDir: dir, scope: { runId: 'r1', mode: 'readonly' }, endpointRows: rows, listPidFilesImpl: () => [] })
    assert.equal(ro.plan.filter(p => p.kind === 'data').length, 0); assert.match(ro.residue.find(r => r.kind === 'data').note, /只读模式不删/)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('planCleanup：zap-mount/ 子目录里的令牌载体与 context 也在产物清单——target 用相对运行目录的路径', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-clean-mount-'))
  try {
    fs.mkdirSync(path.join(dir, 'zap-mount'))
    fs.writeFileSync(path.join(dir, 'zap-mount', 'repl.txt'), '')
    fs.writeFileSync(path.join(dir, 'zap-mount', 'context.xml'), '')
    fs.writeFileSync(path.join(dir, 'hdr-nuclei.txt'), '')
    const { plan } = planCleanup({ runDir: dir, scope: { runId: 'r13', mode: 'write' }, endpointRows: [], listPidFilesImpl: () => [] })
    const targets = plan.filter(p => p.kind === 'artifact').map(p => p.target).sort()
    assert.deepEqual(targets, ['hdr-nuclei.txt', 'zap-mount/context.xml', 'zap-mount/repl.txt'])
    assert.ok(targets.every(t => !path.isAbsolute(t)), 'target 是相对运行目录的路径')
    assert.ok(!targets.some(t => t.includes(dir)), 'target 不带本机绝对路径')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('planCleanup：zap-mount 本身是符号链接时不跟（没有假目录项就靠 readdir 的真实形态）、读不了也不炸', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-clean-mnt2-'))
  try {
    // 假 readdir：顶层只有符号链接形态的 zap-mount（isDirectory false）——不跟进去，也没有产物
    const dirent = name => ({ name, isFile: () => false, isDirectory: () => false, isSymbolicLink: () => true })
    const { plan, residue } = planCleanup({ runDir: dir, scope: { runId: 'r14', mode: 'write' }, listPidFilesImpl: () => [], readdirSyncImpl: () => [dirent('zap-mount')] })
    assert.equal(plan.filter(p => p.kind === 'artifact').length, 0)
    assert.equal(residue.filter(r => r.kind === 'artifact').length, 0, '符号链接目录本身不命中通配，不进残留')
    // readdir 抛错（目录不存在 / 权限）——静默返回空，不炸
    const quiet = planCleanup({ runDir: path.join(dir, 'missing'), scope: { runId: 'r15', mode: 'write' }, listPidFilesImpl: () => [] })
    assert.equal(quiet.plan.filter(p => p.kind === 'artifact').length, 0)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('planCleanup：scope 为 null——容器按 runId 选项算、产物与进程照计划、数据项进残留「没有 scope，未删」', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-clean-noscope-'))
  try {
    fs.writeFileSync(path.join(dir, 'created.json'), JSON.stringify([{ method: 'POST', path: '/api/manager/order/create', at: 't', id: 1 }]))
    fs.writeFileSync(path.join(dir, 'token.txt'), '')
    const { plan, residue } = planCleanup({ runDir: dir, scope: null, runId: 'r8', endpointRows: [{ method: 'POST', path: '/api/manager/order/delete/{id}' }], listPidFilesImpl: () => [] })
    assert.deepEqual(plan.filter(p => p.kind === 'container').map(p => p.target), ['sec-r8'])
    assert.equal(plan.filter(p => p.kind === 'data').length, 0)
    assert.equal(plan.filter(p => p.kind === 'artifact').length, 1, '产物照计划')
    assert.ok(residue.some(r => r.kind === 'data' && /没有 scope，未删/.test(r.note)))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('planCleanup：write 模式下推不出删除请求的条目进残留「无法确定删除接口 / 对象 ID」；created.json 损坏也进残留', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-clean-data-'))
  try {
    const rows = [{ method: 'POST', path: '/api/manager/order/delete/{id}', kind: 'permission' }]
    fs.writeFileSync(path.join(dir, 'created.json'), JSON.stringify([
      { method: 'POST', path: '/api/manager/order/create', at: 't', id: null },
      { method: 'POST', path: '/api/manager/thing/create', at: 't', id: 2 },
    ]))
    const { plan, residue } = planCleanup({ runDir: dir, scope: { runId: 'r7', mode: 'write' }, endpointRows: rows, listPidFilesImpl: () => [] })
    assert.equal(plan.filter(p => p.kind === 'data').length, 0)
    const notes = residue.filter(r => r.kind === 'data').map(r => r.note)
    assert.equal(notes.length, 2)
    assert.ok(notes.every(note => /无法确定删除接口 \/ 对象 ID/.test(note)), notes.join('；'))
    fs.writeFileSync(path.join(dir, 'created.json'), 'created 内容如下：{broken')
    const broken = planCleanup({ runDir: dir, scope: { runId: 'r7', mode: 'write' }, endpointRows: rows, listPidFilesImpl: () => [] })
    assert.ok(broken.residue.some(r => r.kind === 'data' && /created\.json/.test(r.note)), '损坏的 created.json 进残留、不悄悄当空')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('planCleanup：created.json 里形状不对的条目记残留、不静默跳过；其余条目照常计划', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-clean-mixed-'))
  try {
    const rows = [{ method: 'POST', path: '/api/manager/order/delete/{id}', kind: 'permission' }]
    fs.writeFileSync(path.join(dir, 'created.json'), JSON.stringify([null, 'x', { method: 'POST', path: '/api/manager/order/create', at: 't', id: 3 }]))
    const { plan, residue } = planCleanup({ runDir: dir, scope: { runId: 'r12', mode: 'write' }, endpointRows: rows, listPidFilesImpl: () => [] })
    assert.equal(plan.filter(p => p.kind === 'data').length, 1, '形状好的条目照常计划')
    const note = residue.find(r => r.kind === 'data' && r.note.includes('形状不对'))
    assert.ok(note !== undefined && note.note.includes('2') && note.note.includes('未处理'), JSON.stringify(residue))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('planCleanup：符号链接形态的产物不进删除计划、记残留「请手工核对指向」（readdir 注入假目录项，不依赖建链接的权限）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-clean-link-'))
  try {
    const dirent = name => ({ name, isFile: () => false, isDirectory: () => false, isSymbolicLink: () => true })
    const { plan, residue } = planCleanup({
      runDir: dir,
      scope: { runId: 'r11', mode: 'write' },
      listPidFilesImpl: () => [],
      readdirSyncImpl: () => [dirent('token.txt'), dirent('context.xml'), dirent('keep.txt')],
    })
    assert.equal(plan.filter(p => p.kind === 'artifact').length, 0, '符号链接不进删除计划')
    const notes = residue.filter(r => r.kind === 'artifact').map(r => r.note)
    assert.equal(notes.length, 2, JSON.stringify(notes))
    assert.ok(notes.every(note => note.includes('符号链接，未删（请手工核对指向）')))
    assert.ok(notes.some(note => note.includes('token.txt')) && notes.some(note => note.includes('context.xml')))
    assert.ok(!residue.some(r => r.note.includes('keep.txt')), '不命中通配的名字不管')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('planCleanup：存活的 PID 进 plan（带 pidFile）并带回记录；死进程不进；读不了的 PID 文件进残留（只点文件名）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-clean-pid-'))
  try {
    fs.mkdirSync(path.join(dir, 'pids'))
    fs.writeFileSync(path.join(dir, 'pids', 'zap-20270101-000000-0001.pid'), `${JSON.stringify({ pid: 111, label: 'zap', bornAt: '2027-01-01T00:00:00Z' })}\n`)
    fs.writeFileSync(path.join(dir, 'pids', 'zap-20270101-000000-0002.pid'), `${JSON.stringify({ pid: 222, label: 'zap', bornAt: '2027-01-01T00:00:00Z' })}\n`)
    fs.writeFileSync(path.join(dir, 'pids', 'bad-20270101-000000-0003.pid'), 'not json')
    const { plan, residue, pidFiles } = planCleanup({
      runDir: dir,
      scope: { runId: 'r9', mode: 'write' },
      listPidFilesImpl: () => listPidFiles(dir),
      isAliveImpl: pid => pid === 111,
    })
    assert.deepEqual(plan.filter(p => p.kind === 'process').map(p => p.target), [111])
    assert.equal(path.basename(plan.find(p => p.kind === 'process').pidFile), 'zap-20270101-000000-0001.pid')
    assert.deepEqual(pidFiles.map(r => r.pid), [111, 222], '两份可读记录都带回（bornAt 核对在 executeCleanup）')
    assert.ok(residue.some(r => r.kind === 'process' && r.note.includes('bad-20270101-000000-0003.pid')), '读不了的 PID 文件进残留')
    assert.ok(!residue.some(r => r.note.includes(dir)), '残留说明不写本机绝对路径')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

// ---- executeCleanup：核对 bornAt 再杀、失败进 failed、产物只删运行目录内的、数据项经 session 发 ----

test('executeCleanup：删不掉的进 failed，残留种类固定列出；bornAt 对不上不杀', async () => {
  const r = await executeCleanup([{ kind: 'container', action: 'rm', target: 'abc' }], { captureImpl: async () => ({ ok: false, code: 1, stdout: '', stderr: 'no such container', timedOut: false }) })
  assert.equal(r.done.length, 0); assert.equal(r.failed[0].target, 'abc'); assert.deepEqual(r.residue.map(x => x.kind), RESIDUE_KINDS)
  const killed = []
  const stale = await executeCleanup([{ kind: 'process', action: 'kill', target: 4242 }], { isAliveImpl: () => true, startedAtImpl: async () => new Date(Date.parse('2027-01-01T00:00:10Z')), pidFiles: [{ pid: 4242, label: 'x', bornAt: '2027-01-01T00:00:00Z' }], killImpl: (pid) => killed.push(pid) })
  assert.deepEqual(killed, []); assert.match(stale.residue.find(x => x.note.includes('4242')).note, /未杀/)
})

test('executeCleanup：bornAt 对得上（容差 2 秒内）才杀——杀掉后删对应 .pid 文件；正好 2 秒杀、超 2 秒不杀', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-clean-kill-'))
  try {
    fs.mkdirSync(path.join(dir, 'pids'))
    const bornAt = '2027-01-01T00:00:00.000Z'
    const fileOk = path.join(dir, 'pids', 'zap-20270101-000000-0001.pid')
    const fileSlow = path.join(dir, 'pids', 'zap-20270101-000000-0002.pid')
    fs.writeFileSync(fileOk, `${JSON.stringify({ pid: 5001, label: 'zap', bornAt })}\n`)
    fs.writeFileSync(fileSlow, `${JSON.stringify({ pid: 5002, label: 'zap', bornAt: '2027-01-01T00:00:02.001Z' })}\n`)
    const killed = []
    const r = await executeCleanup(
      [
        { kind: 'process', action: 'kill', target: 5001, pidFile: fileOk },
        { kind: 'process', action: 'kill', target: 5002, pidFile: fileSlow },
      ],
      {
        isAliveImpl: () => true,
        startedAtImpl: async () => new Date(Date.parse(bornAt)),
        killImpl: async pid => { killed.push(pid); return { ok: true, method: 'taskkill' } },
        pidFiles: [
          { pid: 5001, label: 'zap', bornAt, file: fileOk },
          { pid: 5002, label: 'zap', bornAt: '2027-01-01T00:00:02.001Z', file: fileSlow },
        ],
        runDir: dir,
      },
    )
    assert.deepEqual(killed, [5001], '正好 2 秒在容差内、杀；2001 毫秒不在、不杀')
    assert.equal(fs.existsSync(fileOk), false, '杀掉的进程删掉对应 .pid 文件')
    assert.equal(fs.existsSync(fileSlow), true, '没杀的不删 .pid 文件')
    assert.ok(r.done.some(d => d.kind === 'process' && d.target === 5001))
    assert.ok(r.residue.some(x => x.kind === 'process' && x.note.includes('5002') && x.note.includes('未杀')))
    assert.equal(r.failed.length, 0)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('executeCleanup：核对不了的（startedAt 取不到 / PID 文件没有 bornAt）不杀进残留；进程已不在记一句不杀', async () => {
  const killed = []
  const r = await executeCleanup(
    [
      { kind: 'process', action: 'kill', target: 6001 },
      { kind: 'process', action: 'kill', target: 6002 },
      { kind: 'process', action: 'kill', target: 6003 },
    ],
    {
      isAliveImpl: pid => pid !== 6003,
      startedAtImpl: async () => null,
      killImpl: async pid => { killed.push(pid); return { ok: true } },
      pidFiles: [{ pid: 6001, label: 'x', bornAt: '2027-01-01T00:00:00Z' }, { pid: 6002, label: 'x', bornAt: null }, { pid: 6003, label: 'x', bornAt: '2027-01-01T00:00:00Z' }],
    },
  )
  assert.deepEqual(killed, [])
  assert.equal(r.done.length, 0)
  const notes = r.residue.filter(x => x.kind === 'process').map(x => x.note)
  assert.ok(notes.some(note => note.includes('6001') && note.includes('未杀')), 'startedAt 取不到不杀')
  assert.ok(notes.some(note => note.includes('6002') && note.includes('未杀')), 'PID 文件没有 bornAt 不杀')
  assert.ok(notes.some(note => note.includes('6003') && note.includes('已不在')), '进程已退出不杀')
})

test('executeCleanup：容器——形状不对的 ID 不发命令；rm 失败带 docker 的 stderr 进 failed', async () => {
  const calls = []
  const capture = async (command, args) => { calls.push([command, args]); return { ok: false, code: 1, stdout: '', stderr: 'no such container', timedOut: false } }
  const bad = await executeCleanup([{ kind: 'container', action: 'rm', target: 'rm -rf /' }], { captureImpl: capture })
  assert.equal(calls.length, 0, '形状不对的 ID 不传给 docker')
  assert.match(bad.failed[0].error, /形状不对/)
  const r = await executeCleanup([{ kind: 'container', action: 'rm', target: 'abc123def456' }], { captureImpl: capture })
  assert.deepEqual(calls[calls.length - 1], ['docker', ['rm', '-f', 'abc123def456']])
  assert.equal(r.failed[0].target, 'abc123def456'); assert.match(r.failed[0].error, /no such container/)
  const ok = await executeCleanup([{ kind: 'container', action: 'rm', target: 'abc123def456' }], { captureImpl: async () => ({ ok: true, code: 0, stdout: 'abc123def456', stderr: '', timedOut: false }) })
  assert.deepEqual(ok.done, [{ kind: 'container', action: 'rm', target: 'abc123def456' }])
})

test('executeCleanup：产物只在运行目录内删——外面的目标不碰、进残留；目录内的删掉；已不在算删成；兄弟前缀目录不误判；runDir 缺省一律不删', async () => {
  const outer = makeDir('sec-clean-out-')
  const inner = makeDir('sec-clean-in-')
  const sibling = makeDir(`${path.basename(inner.dir)}10-`)
  try {
    const outside = path.join(outer.dir, 'token.txt')
    fs.writeFileSync(outside, 'SECRET')
    const r = await executeCleanup([{ kind: 'artifact', action: 'delete', target: outside }], { runDir: inner.dir })
    assert.equal(fs.existsSync(outside), true, '运行目录外的文件不碰')
    assert.ok(r.residue.some(x => x.kind === 'artifact' && x.note.includes('token.txt') && x.note.includes('不在运行目录内')))
    const inside = path.join(inner.dir, 'token.txt')
    fs.writeFileSync(inside, 'SECRET')
    const r2 = await executeCleanup([{ kind: 'artifact', action: 'delete', target: inside }, { kind: 'artifact', action: 'delete', target: path.join(inner.dir, 'gone.txt') }], { runDir: inner.dir })
    assert.equal(fs.existsSync(inside), false)
    assert.equal(r2.done.length, 2, '已不在（ENOENT）也算删成')
    assert.equal(r2.failed.length, 0)
    // 兄弟前缀：目录名互为前缀（sec-clean-in-XXX 与 sec-clean-in-XXX10-YYY）——朴素的 startsWith 前缀比较会把
    // 兄弟目录当成运行目录之内，这一组夹具在实现被改坏时会红
    const inSibling = path.join(sibling.dir, 'token.txt')
    fs.writeFileSync(inSibling, 'SECRET')
    const r4 = await executeCleanup([{ kind: 'artifact', action: 'delete', target: inSibling }], { runDir: inner.dir })
    assert.equal(fs.existsSync(inSibling), true, '兄弟目录（目录名前缀相同的 sibling）不删')
    assert.ok(r4.residue.some(x => x.kind === 'artifact' && x.note.includes('token.txt') && x.note.includes('不在运行目录内')))
    // runDir 缺省：无法核对目录归属 → 一律不删、记残留（这道硬闸不做「调用方大概传了」的假设）
    const ungated = path.join(inner.dir, 'token2.txt')
    fs.writeFileSync(ungated, 'SECRET')
    const r3 = await executeCleanup([{ kind: 'artifact', action: 'delete', target: ungated }], {})
    assert.equal(fs.existsSync(ungated), true, 'runDir 缺省时不删任何产物')
    assert.ok(r3.residue.some(x => x.kind === 'artifact' && x.note.includes('无法核对目录归属') && x.note.includes('token2.txt')))
    assert.equal(r3.done.length, 0)
  } finally { outer.cleanup(); inner.cleanup(); sibling.cleanup() }
})

test('executeCleanup：相对 target 按 runDir 落位删除（done 带回相对路径）；`..` 越出运行目录的不删进残留', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-clean-rel-'))
  const outside = makeDir('sec-clean-rel-out-')
  try {
    fs.mkdirSync(path.join(dir, 'zap-mount'))
    const inside = path.join(dir, 'zap-mount', 'repl.txt')
    fs.writeFileSync(inside, 'SECRET')
    const r = await executeCleanup([{ kind: 'artifact', action: 'delete', target: 'zap-mount/repl.txt' }], { runDir: dir })
    assert.equal(fs.existsSync(inside), false, '相对 target 落在运行目录内，删掉')
    assert.deepEqual(r.done, [{ kind: 'artifact', action: 'delete', target: 'zap-mount/repl.txt' }], 'done 带回相对路径，cleanup.md 里子目录看得见')
    const siblingFile = path.join(outside.dir, 'repl.txt')
    fs.writeFileSync(siblingFile, 'SECRET')
    const r2 = await executeCleanup([{ kind: 'artifact', action: 'delete', target: `../${path.basename(outside.dir)}/repl.txt` }], { runDir: dir })
    assert.equal(fs.existsSync(siblingFile), true, '`..` 越出运行目录的相对 target 不删')
    assert.ok(r2.residue.some(x => x.kind === 'artifact' && x.note.includes('不在运行目录内') && x.note.includes('repl.txt')))
  } finally { fs.rmSync(dir, { recursive: true, force: true }); outside.cleanup() }
})

test('executeCleanup：数据项删除回 404 / 410 记「已不存在」进 done（不计 failed）；其它非 2xx 仍 failed', async () => {
  const item = { kind: 'data', action: 'delete', method: 'POST', target: '/api/manager/order/delete/1', alias: 'A' }
  const gone404 = await executeCleanup([item], { session: { request: async () => ({ status: 404 }) } })
  assert.deepEqual(gone404.done, [{ kind: 'data', action: 'delete', target: '/api/manager/order/delete/1', note: '已不存在（HTTP 404）' }])
  assert.equal(gone404.failed.length, 0)
  const gone410 = await executeCleanup([item], { session: { request: async () => ({ status: 410 }) } })
  assert.match(gone410.done[0].note, /已不存在/)
  assert.equal(gone410.done[0].note, '已不存在（HTTP 410）')
  assert.equal(gone410.failed.length, 0)
  const serverError = await executeCleanup([item], { session: { request: async () => ({ status: 500 }) } })
  assert.equal(serverError.done.length, 0, '其它非 2xx 仍进 failed')
  assert.equal(serverError.failed[0].error, 'HTTP 500')
})

test('executeCleanup：数据项经 session.request 发——2xx 进 done、500 带 HTTP 500 进 failed、session 缺失进残留「无法登录，未删」', async () => {
  const requests = []
  const session = { request: async request => { requests.push(request); return { status: 500 } } }
  const item = { kind: 'data', action: 'delete', method: 'POST', target: '/api/manager/order/delete/1', alias: 'A' }
  const r = await executeCleanup([item], { session })
  assert.deepEqual(requests, [{ method: 'POST', path: '/api/manager/order/delete/1', as: 'A', maxBodyChars: 256 }])
  assert.equal(r.done.length, 0)
  assert.equal(r.failed[0].error, 'HTTP 500')
  const ok = await executeCleanup([item], { session: { request: async () => ({ status: 204 }) } })
  assert.deepEqual(ok.done, [{ kind: 'data', action: 'delete', target: '/api/manager/order/delete/1' }])
  const thrown = await executeCleanup([item], { session: { request: async () => { throw Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' }) } } })
  assert.equal(thrown.failed[0].error, 'ECONNREFUSED', '发包失败按错误类别记 failed')
  const noSession = await executeCleanup([item, { ...item, target: '/api/manager/order/delete/2' }], {})
  assert.deepEqual(noSession.residue.filter(x => x.kind === 'data').map(x => x.note), ['无法登录，未删（2 项）'])
})

// ---- processStartedAt：解析器纯函数跨平台钉；Windows 分支本机真跑一次 ----

test('processStartedAt 的两个解析器：PowerShell 毫秒数与 ps etimes 秒数（形状不对回 null）', () => {
  assert.equal(parsePowerShellCreationMs('1767225600000\n'), 1767225600000)
  assert.equal(parsePowerShellCreationMs('1767225600000.5'), 1767225600000.5)
  for (const bad of ['', 'abc', '-1', '1e9', 'No Match', null]) assert.equal(parsePowerShellCreationMs(bad), null, String(bad))
  assert.equal(parseProcessEtimesSeconds('42\n'), 42)
  for (const bad of ['', 'x', '1.5', '-3', null]) assert.equal(parseProcessEtimesSeconds(bad), null, String(bad))
})

test('processStartedAt：Windows 本机真跑——自身进程的启动时刻是过去不久的合法时刻；注入的 capture 按解析器回', { skip: onlyOnWindows }, async () => {
  const at = await processStartedAt(process.pid)
  assert.ok(at instanceof Date, 'Windows 分支回 Date')
  assert.ok(at.getTime() <= Date.now())
  assert.ok(Date.now() - at.getTime() < 24 * 3600 * 1000, '测试进程是刚起的')
  assert.equal(await processStartedAt(0), null, '非法进程号')
  const injected = await processStartedAt(4242, { captureImpl: async () => ({ ok: true, code: 0, stdout: '1767225600000\n', stderr: '', timedOut: false }) })
  assert.deepEqual(injected, new Date(1767225600000))
  const gone = await processStartedAt(4242, { captureImpl: async () => ({ ok: false, code: 1, stdout: '', stderr: 'No Match', timedOut: false }) })
  assert.equal(gone, null, '进程查不到回 null（调用方按「核对不了，不杀」处理）')
})

// ---- renderCleanupMarkdown：固定种类逐类、非隔离测试库提示、done / failed / 残留分节 ----

test('renderCleanupMarkdown：固定种类逐类写「无」或说明、isTestDatabase 不为 true 顶部提示、done/failed/残留分节', () => {
  const result = renderCleanupMarkdown({
    runId: 'r1',
    isTestDatabase: true,
    done: [
      { kind: 'data', action: 'delete', method: 'POST', target: '/api/manager/order/delete/7', alias: 'A' },
      { kind: 'data', action: 'delete', method: 'POST', target: '/api/manager/order/delete/9', note: '已不存在（HTTP 404）' },
      { kind: 'artifact', action: 'delete', target: 'zap-mount/repl.txt' },
    ],
    failed: [{ kind: 'container', action: 'rm', target: 'abc123def456', error: 'no such container' }],
    residue: [{ kind: 'process', note: 'PID 42 可能被复用 / 无法核对启动时刻，未杀' }],
  })
  assert.ok(!result.includes('非隔离测试库'), '隔离测试库不写提示')
  for (const kind of RESIDUE_KINDS) assert.ok(result.includes(`${kind}：`), `固定种类：${kind}`)
  assert.match(result, /软删除行：已删 1 项/, '删过数据 → 软删除行写说明；「已不存在」的条目没真删过、不计入')
  assert.match(result, /操作日志（OperLog）：本轮调用删除接口 1 次/, '删过数据 → OperLog 写说明')
  assert.match(result, /- \[数据\] POST \/api\/manager\/order\/delete\/7（以 A 身份）/)
  assert.match(result, /- \[数据\] POST \/api\/manager\/order\/delete\/9：已不存在（HTTP 404）/, '「已不存在」随条目写明')
  assert.match(result, /- \[产物\] 删除 zap-mount\/repl\.txt/, '产物按相对运行目录的路径写，子目录看得见')
  assert.match(result, /## 失败（1 项）/)
  assert.match(result, /- \[容器\] docker rm -f abc123def456：no such container/)
  assert.match(result, /## 残留清单（1 条）/)
  assert.match(result, /\[process\] PID 42/)
  const notTest = renderCleanupMarkdown({ runId: 'r2', isTestDatabase: false, done: [], failed: [], residue: [] })
  assert.match(notTest, /非隔离测试库，残留如实列出，由用户决定是否手工清/)
  assert.match(notTest, /## 已清理（0 项）/); assert.match(notTest, /## 失败（0 项）/)
  assert.match(notTest, /## 残留清单（0 条）/)
  const unknown = renderCleanupMarkdown({})
  assert.match(unknown, /非隔离测试库/, 'isTestDatabase 缺省（没有 scope）按非隔离提示，宁滥勿缺')
})
