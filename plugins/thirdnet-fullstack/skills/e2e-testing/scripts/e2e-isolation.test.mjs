// e2e-isolation.mjs 的单测：node --test skills/e2e-testing/scripts/e2e-isolation.test.mjs
// 全部是纯函数与状态目录读写的单测：不起进程、不连 Docker；端口占用用注入的 isPortBusy 代替。
// 涉及状态目录的用例各建自己的临时目录（E2E_ORCHESTRATOR_STATE_DIR 的等价物：直接把 dir 传进去）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  ISOLATION,
  buildIdentity,
  canonicalPath,
  claimSlot,
  defaultPortInUse,
  defaultWorkersForConcurrency,
  effectiveAppPorts,
  ensureIdentity,
  isTestDatabaseName,
  leasesDir,
  listSlotClaims,
  mergeEffectiveEnv,
  portEntries,
  projectSlug,
  pruneRunLeases,
  reclaimStaleSlotClaims,
  releaseSlotClaim,
  renderIsolatedEnv,
  isolatedEnvValues,
  slotAppPorts,
  stateDir,
  writeRunLease,
} from './e2e-isolation.mjs'

test('slotAppPorts：槽位 1/2 按 +10 偏移；有效端口可被 E2E_*_PORT 覆盖', () => {
  assert.deepEqual(slotAppPorts(1), { backend: 5110, service: 5111, wechatStub: 5118, web: 3110, minigram: 5283, mpAutoPort: 9430 })
  assert.deepEqual(slotAppPorts(2), { backend: 5120, service: 5121, wechatStub: 5128, web: 3120, minigram: 5293, mpAutoPort: 9440 })
  const eff = effectiveAppPorts(1, { E2E_BACKEND_PORT: '6100', E2E_WEB_PORT: 'abc' })
  assert.equal(eff.backend, 6100); assert.equal(eff.web, 3110)
  assert.deepEqual(portEntries(1, { E2E_BACKEND_PORT: '6100' }).map(e => [e.key, e.port, e.overridden]), [
    ['E2E_BACKEND_PORT', 6100, true], ['E2E_WEB_PORT', 3110, false], ['E2E_MINIGRAM_PORT', 5283, false],
    ['E2E_WECHAT_STUB_PORT', 5118, false], ['E2E_SERVICE_PORT', 5111, false], ['E2E_MP_AUTOPORT', 9430, false],
  ])
})

test('槽位端口在 1..19 内互不重叠，也不压到共享基础设施与旧底座 docker 端口', () => {
  const seen = new Map()
  for (let slot = ISOLATION.slotMin; slot <= ISOLATION.slotMax; slot += 1) {
    for (const [name, port] of Object.entries(slotAppPorts(slot))) {
    assert.ok(!seen.has(port), `槽位 ${slot} 的 ${name} 端口 ${port} 与 ${seen.get(port)} 撞了`)
      seen.set(port, `槽位 ${slot} 的 ${name}`)
    }
  }
  for (const reserved of [55432, 56379, 55450, 56395, 5100, 3100, 5273, 5101, 5108, 9420]) {
    assert.ok(!seen.has(reserved), `保留端口 ${reserved} 不该被槽位占用`)
  }
})

test('projectSlug / buildIdentity：同名目录不撞、库名合法、Redis 前缀两位槽位不互匹配', () => {
  const a = buildIdentity({ slot: 1, suiteDir: 'D:/tmp/a/Smoke.Admin/e2e' })
  const b = buildIdentity({ slot: 1, suiteDir: 'D:/tmp/b/Smoke.Admin/e2e' })
  assert.notEqual(a.dbName, b.dbName)
  assert.match(a.dbName, /^thirdnet_e2e_[a-z0-9][a-z0-9_]*_01$/)
  assert.match(a.dbName, /^thirdnet_e2e_[a-z0-9][a-z0-9_]{0,40}$/)
  assert.ok(a.dbName.length <= 63)
  assert.equal(a.redisPrefix, `admin.e2e.${projectSlug('D:/tmp/a/Smoke.Admin/e2e')}.01`)
  const ten = buildIdentity({ slot: 10, suiteDir: 'D:/tmp/a/Smoke.Admin/e2e' })
  assert.equal(ten.redisPrefix.endsWith('.10'), true)
  assert.equal('admin.e2e.slug.10:key'.startsWith(a.redisPrefix), false)
  assert.equal('admin.e2e.slug.01:key'.startsWith(ten.redisPrefix), false)
  assert.equal(isTestDatabaseName(a.dbName), true)
  assert.equal(isTestDatabaseName('thirdnet_e2e_x;DROP'), false)
  assert.equal(a.slot, 1)
  assert.equal(a.projectKey, canonicalPath('D:/tmp/a/Smoke.Admin/e2e'))
  assert.deepEqual(a.formulaPorts, slotAppPorts(1))
})

test('projectSlug：中文/符号/下划线开头的目录名也生成底座认可的库名', () => {
  for (const dir of ['D:/tmp/项目A/e2e', 'D:/tmp/---/e2e', 'D:/tmp/_tmp/e2e', 'D:/tmp/___/e2e']) {
    const slug = projectSlug(dir)
    assert.match(slug, /^[a-z0-9][a-z0-9_]*$/, `${dir} → ${slug}`)
    const id = buildIdentity({ slot: 1, suiteDir: dir })
    assert.equal(isTestDatabaseName(id.dbName), true, `${dir} → ${id.dbName}`)
    assert.ok(id.dbName.length <= 63)
  }
  assert.notEqual(projectSlug('D:/tmp/项目A/e2e'), projectSlug('D:/tmp/项目B/e2e'))
  assert.equal(projectSlug('D:/tmp/Very.Long.Project.Name.That.Keeps.Going/e2e').length <= 31, true)
})

test('canonicalPath：不存在的目录回退 path.resolve，不抛错；分隔符统一', () => {
  const missing = path.join(os.tmpdir(), 'iso-not-here-' + Date.now(), 'e2e')
  assert.equal(canonicalPath(missing), path.resolve(missing))
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-canonical-'))
  try {
    const viaRelative = canonicalPath(path.join(real, 'sub', '..', '.'))
    assert.equal(typeof viaRelative, 'string')
    assert.equal(viaRelative.endsWith('.'), false)
  } finally { fs.rmSync(real, { recursive: true, force: true }) }
})

test('isolatedEnvValues / renderIsolatedEnv：完整键集；manualExternal 只写应用端口', () => {
  const id = buildIdentity({ slot: 1, suiteDir: 'D:/tmp/a/Smoke.Admin/e2e' })
  const values = isolatedEnvValues(id)
  assert.equal(values.E2E_BACKEND_PORT, '5110')
  assert.equal(values.E2E_WEB_PORT, '3110')
  assert.equal(values.E2E_MINIGRAM_PORT, '5283')
  assert.equal(values.E2E_WECHAT_STUB_PORT, '5118')
  assert.equal(values.E2E_SERVICE_PORT, '5111')
  assert.equal(values.E2E_MP_AUTOPORT, '9430')
  assert.equal(values.E2E_PG_HOST, '127.0.0.1')
  assert.equal(values.E2E_PG_PORT, '55450')
  assert.equal(values.E2E_PG_USER, 'postgres')
  assert.equal(values.E2E_PG_PASSWORD, 'e2e_pg_secret')
  assert.equal(values.E2E_PG_DB, id.dbName)
  assert.equal(values.E2E_REDIS_HOST, '127.0.0.1')
  assert.equal(values.E2E_REDIS_PORT, '56395')
  assert.equal(values.E2E_REDIS_PASSWORD, 'e2e_redis_secret')
  assert.equal(values.E2E_REDIS_DB, '0')
  assert.equal(values.E2E_REDIS_KEY_PREFIX, id.redisPrefix)
  const text = renderIsolatedEnv(id)
  assert.match(text, /^#/)
  assert.match(text, /E2E_PG_DB=thirdnet_e2e_/)
  assert.match(text, /由 e2e-testing 的编排器生成/)
  assert.ok(text.endsWith('\n'))
  // 渲染出来的文件能被同一个 KEY=VALUE 解析器读回，值不丢
  const parsed = Object.fromEntries(text.split(/\r?\n/).filter(line => line && !line.startsWith('#')).map(line => {
    const eq = line.indexOf('=')
    return [line.slice(0, eq), line.slice(eq + 1)]
  }))
  assert.deepEqual(parsed, values)
  const external = isolatedEnvValues(id, { manualExternal: true })
  assert.equal(Object.keys(external).some(k => k.startsWith('E2E_PG_') || k.startsWith('E2E_REDIS_')), false)
  assert.equal(external.E2E_BACKEND_PORT, '5110')
  assert.match(renderIsolatedEnv(id, { manualExternal: true }), /手工外部模式/)
})

test('mergeEffectiveEnv：isolated < local < processEnv（只认 E2E_* 且非空）', () => {
  const out = mergeEffectiveEnv({
    isolated: { E2E_BACKEND_PORT: '5110', E2E_PG_HOST: '127.0.0.1' },
    local: { E2E_BACKEND_PORT: '5200' },
    processEnv: { E2E_REDIS_HOST: '10.0.0.8', PATH: 'x' },
  })
  assert.equal(out.E2E_BACKEND_PORT, '5200')
  assert.equal(out.E2E_PG_HOST, '127.0.0.1')
  assert.equal(out.E2E_REDIS_HOST, '10.0.0.8')
  assert.equal(out.PATH, undefined)
})

test('stateDir：默认 ~/.thirdnet-e2e，可用 E2E_ORCHESTRATOR_STATE_DIR 覆盖', () => {
  assert.equal(stateDir({}), path.join(os.homedir(), '.thirdnet-e2e'))
  assert.equal(stateDir({ E2E_ORCHESTRATOR_STATE_DIR: 'D:/state' }), 'D:/state')
})

// ---- 槽位占用与 ensureIdentity（用真实临时目录作 suiteDir，免得被失效回收当成已删除项目） ----

/** 建一套临时项目目录：root/<name>/e2e */
function makeSuiteDirs(names) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-suites-'))
  const dirs = {}
  for (const name of names) {
    dirs[name] = path.join(root, name, 'e2e')
    fs.mkdirSync(dirs[name], { recursive: true })
  }
  return { root, dirs }
}

test('ensureIdentity：首个项目拿槽位 1；不同项目拿不同槽位；同项目复用', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-slots-'))
  const { root, dirs } = makeSuiteDirs(['a', 'b'])
  try {
    const busy = async () => false
    const a = await ensureIdentity({ suiteDir: dirs.a, dir, isPortBusy: busy })
    const b = await ensureIdentity({ suiteDir: dirs.b, dir, isPortBusy: busy })
    assert.equal(a.identity.slot, 1); assert.equal(a.reused, false)
    assert.equal(b.identity.slot, 2)
    const again = await ensureIdentity({ suiteDir: dirs.a, dir, isPortBusy: busy })
    assert.equal(again.identity.slot, 1); assert.equal(again.reused, true); assert.equal(again.moved, false)
    assert.deepEqual(listSlotClaims(dir).map(c => c.slot).sort(), [1, 2])
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }) }
})

test('ensureIdentity：原槽位端口被无关进程占用且 allowMove → 换槽并释放旧槽', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-move-'))
  const { root, dirs } = makeSuiteDirs(['a'])
  try {
    const a = await ensureIdentity({ suiteDir: dirs.a, dir, isPortBusy: async () => false })
    const moved = await ensureIdentity({
      suiteDir: dirs.a, dir, allowMove: true,
      isPortBusy: async port => port === a.identity.formulaPorts.backend,
    })
    assert.equal(moved.moved, true); assert.equal(moved.identity.slot, 2)
    assert.deepEqual(listSlotClaims(dir).map(c => c.projectKey), [moved.identity.projectKey])
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }) }
})

test('ensureIdentity：覆盖端口被占直接报错（不换槽）；allowMove=false 时不改槽', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-override-'))
  const { root, dirs } = makeSuiteDirs(['a'])
  try {
    await assert.rejects(
      ensureIdentity({ suiteDir: dirs.a, dir, overrides: { E2E_BACKEND_PORT: '6999' }, isPortBusy: async p => p === 6999 }),
      err => err.message.includes('E2E_BACKEND_PORT') && err.message.includes('6999'),
    )
    assert.deepEqual(listSlotClaims(dir), [])
    const a = await ensureIdentity({ suiteDir: dirs.a, dir, isPortBusy: async () => false })
    const held = await ensureIdentity({
      suiteDir: dirs.a, dir, allowMove: false,
      isPortBusy: async port => port === a.identity.formulaPorts.backend,
    })
    assert.equal(held.identity.slot, 1); assert.equal(held.moved, false); assert.equal(held.busy, true)
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }) }
})

test('ensureIdentity：并发首次分配不会撞到同一槽位', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-race-'))
  const { root, dirs } = makeSuiteDirs(['a', 'b', 'c'])
  try {
    const results = await Promise.all(['a', 'b', 'c'].map(name =>
      ensureIdentity({ suiteDir: dirs[name], dir, isPortBusy: async () => false })))
    const slots = results.map(r => r.identity.slot)
    assert.equal(new Set(slots).size, 3)
    assert.deepEqual(listSlotClaims(dir).map(c => c.slot).sort(), [...slots].sort())
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }) }
})

test('ensureIdentity：已删除项目的槽位占用会被回收，新项目复用该槽位', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-reclaim-'))
  const { root, dirs } = makeSuiteDirs(['gone', 'fresh'])
  try {
    const a = await ensureIdentity({ suiteDir: dirs.gone, dir, isPortBusy: async () => false })
    assert.equal(a.identity.slot, 1)
    fs.rmSync(path.join(root, 'gone'), { recursive: true, force: true })
    assert.deepEqual(reclaimStaleSlotClaims(dir), [1])
    const b = await ensureIdentity({ suiteDir: dirs.fresh, dir, isPortBusy: async () => false })
    assert.equal(b.identity.slot, 1)
    assert.deepEqual(listSlotClaims(dir).map(c => c.slot), [1])
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }) }
})

test('槽位全被占用时报中文错误并点名状态目录；占用不是本项目的不能释放', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-full-'))
  const names = Array.from({ length: ISOLATION.slotMax }, (_, i) => `p${i}`)
  const { root, dirs } = makeSuiteDirs(names)
  const extraRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-extra-'))
  try {
    for (const name of names) await ensureIdentity({ suiteDir: dirs[name], dir, isPortBusy: async () => false })
    const extra = path.join(extraRoot, 'e2e')
    fs.mkdirSync(extra)
    await assert.rejects(
      ensureIdentity({ suiteDir: extra, dir, isPortBusy: async () => false }),
      err => /槽位/.test(err.message) && /19/.test(err.message) && err.message.includes(dir),
    )
    assert.equal(releaseSlotClaim(dir, 1, 'not-this-project'), false)
    // listSlotClaims 本身按槽位号升序返回（不能再 .sort()：那会把 10 排到 2 前面）
    assert.deepEqual(listSlotClaims(dir).map(c => c.slot), names.map((_, i) => i + 1))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(extraRoot, { recursive: true, force: true })
  }
})

test('defaultPortInUse：没有监听者的端口是空闲的', async () => {
  // 向系统要一个空闲端口：先监听再关掉，拿到号后立刻探测
  const free = await new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
  assert.equal(await defaultPortInUse(free), false)
})

// ---- 租约与 worker 预算 ----

test('租约与 worker 预算：死租约与超龄租约被清理，默认 4 / 2 / 1', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-lease-'))
  try {
    const now = new Date().toISOString()
    writeRunLease(dir, { projectKey: 'a', pid: process.pid, runId: 'r1', workers: 4, startedAt: now })
    writeRunLease(dir, { projectKey: 'b', pid: 999_999_999, runId: 'r2', workers: 2, startedAt: now })
    writeRunLease(dir, { projectKey: 'c', pid: process.pid, runId: 'r3', workers: 2, startedAt: new Date(Date.now() - 13 * 3600_000).toISOString() })
    const alive = pruneRunLeases(dir)
    assert.equal(alive.length, 1); assert.equal(alive[0].projectKey, 'a')
    assert.equal(defaultWorkersForConcurrency(0), 4)
    assert.equal(defaultWorkersForConcurrency(1), 2)
    assert.equal(defaultWorkersForConcurrency(2), 1)
    assert.equal(defaultWorkersForConcurrency(5), 1)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('租约：同一项目同一进程重复写按 runId 各留一份；isAlive 可注入', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-lease2-'))
  try {
    const now = new Date().toISOString()
    writeRunLease(dir, { projectKey: 'a', pid: process.pid, runId: 'r1', workers: 4, startedAt: now })
    writeRunLease(dir, { projectKey: 'a', pid: process.pid, runId: 'r2', workers: 2, startedAt: now })
    assert.equal(pruneRunLeases(dir).length, 2)
    assert.equal(pruneRunLeases(dir, { isAlive: () => false }).length, 0)
    assert.deepEqual(fs.readdirSync(leasesDir(dir)), [])
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
