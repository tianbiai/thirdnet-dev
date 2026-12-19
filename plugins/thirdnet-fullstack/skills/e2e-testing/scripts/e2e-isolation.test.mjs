// e2e-isolation.mjs 的单测：node --test skills/e2e-testing/scripts/e2e-isolation.test.mjs
// 全部是纯函数与状态目录读写的单测：不起进程、不连 Docker；端口占用用注入的 isPortBusy 代替。
// 涉及状态目录的用例各建自己的临时目录（E2E_ORCHESTRATOR_STATE_DIR 的等价物：直接把 dir 传进去）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  ISOLATION,
  buildIdentity,
  canonicalPath,
  effectiveAppPorts,
  isTestDatabaseName,
  mergeEffectiveEnv,
  portEntries,
  projectSlug,
  renderIsolatedEnv,
  isolatedEnvValues,
  slotAppPorts,
  stateDir,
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
