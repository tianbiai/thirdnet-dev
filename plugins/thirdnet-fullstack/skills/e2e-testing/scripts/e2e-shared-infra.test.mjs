// e2e-shared-infra.mjs 的单测：node --test skills/e2e-testing/scripts/e2e-shared-infra.test.mjs
// compose 命令全部注入假实现（args 以子命令开头：ps / up / down），全程不碰 Docker；
// 资产文件是真实的——端口与口令是契约值，改了要让这里红。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  ensureSharedInfra,
  parseComposePs,
  sharedInfraComposeFile,
  sharedInfraStatus,
  stopSharedInfra,
} from './e2e-shared-infra.mjs'

test('资产文件使用固定端口与测试口令', () => {
  const text = fs.readFileSync(sharedInfraComposeFile(), 'utf8')
  assert.match(text, /127\.0\.0\.1:55450:5432/)
  assert.match(text, /127\.0\.0\.1:56395:6379/)
  assert.match(text, /e2e_pg_secret/)
  assert.match(text, /e2e_redis_secret/)
  assert.match(text, /postgres:16-alpine/)
  assert.match(text, /redis:7-alpine/)
})

test('parseComposePs：兼容 JSON 数组与逐行 JSON', () => {
  const one = JSON.stringify([{ Service: 'postgres', State: 'running', Health: 'healthy' }, { Service: 'redis', State: 'running' }])
  assert.deepEqual(parseComposePs(one), [
    { service: 'postgres', state: 'running', health: 'healthy' },
    { service: 'redis', state: 'running', health: '' },
  ])
  const lines = `${JSON.stringify({ Service: 'postgres', State: 'exited' })}\n${JSON.stringify({ Service: 'redis', State: 'exited' })}`
  assert.equal(parseComposePs(lines).length, 2)
  assert.deepEqual(parseComposePs(''), [])
  assert.deepEqual(parseComposePs('not json\n'), [])
})

const HEALTHY = JSON.stringify([
  { Service: 'postgres', State: 'running', Health: 'healthy' },
  { Service: 'redis', State: 'running', Health: 'healthy' },
])
const STARTING = JSON.stringify([
  { Service: 'postgres', State: 'running', Health: 'starting' }, { Service: 'redis', State: 'running', Health: 'healthy' },
])

test('sharedInfraStatus：absent / stopped / running+ready / running 未就绪 / unknown', async () => {
  assert.deepEqual(await sharedInfraStatus({ runCompose: async () => ({ ok: true, stdout: '', stderr: '' }) }),
    { state: 'absent', ready: false, detail: '' })
  const stopped = await sharedInfraStatus({ runCompose: async () => ({ ok: true, stdout: JSON.stringify([
    { Service: 'postgres', State: 'exited' }, { Service: 'redis', State: 'exited' },
  ]), stderr: '' }) })
  assert.equal(stopped.state, 'stopped'); assert.equal(stopped.ready, false)
  const starting = await sharedInfraStatus({ runCompose: async () => ({ ok: true, stdout: JSON.stringify([
    { Service: 'postgres', State: 'running', Health: 'starting' }, { Service: 'redis', State: 'running', Health: 'healthy' },
  ]), stderr: '' }) })
  assert.equal(starting.state, 'running'); assert.equal(starting.ready, false)
  const healthy = await sharedInfraStatus({ runCompose: async () => ({ ok: true, stdout: HEALTHY, stderr: '' }) })
  assert.equal(healthy.state, 'running'); assert.equal(healthy.ready, true)
  const unknown = await sharedInfraStatus({ runCompose: async () => ({ ok: false, stdout: '', stderr: 'docker 不可用' }) })
  assert.equal(unknown.state, 'unknown'); assert.match(unknown.detail, /docker 不可用/)
})

test('ensureSharedInfra：running 复用；absent 拉起并等 healthy；端口被占/up 失败报错', async () => {
  const calls = []
  const running = async args => {
    calls.push(args)
    return { ok: true, stdout: HEALTHY, stderr: '' }
  }
  assert.deepEqual(await ensureSharedInfra({ runCompose: running, isPortBusy: async () => false }), { reused: true, started: false, state: 'running' })
  assert.deepEqual(calls.map(a => a[0]), ['ps'])

  const seq = []
  calls.length = 0
  const absentThenUp = async args => {
    seq.push(args[0])
    if (args[0] === 'ps') {
      const n = seq.filter(v => v === 'ps').length
      if (n === 1) return { ok: true, stdout: '', stderr: '' }
      if (n === 2) return { ok: true, stdout: JSON.stringify([
        { Service: 'postgres', State: 'running', Health: 'starting' }, { Service: 'redis', State: 'running', Health: 'healthy' },
      ]), stderr: '' }
      return { ok: true, stdout: HEALTHY, stderr: '' }
    }
    return { ok: true, stdout: '', stderr: '' }
  }
  const res = await ensureSharedInfra({ runCompose: absentThenUp, isPortBusy: async () => false, sleep: async () => {} })
  assert.deepEqual(res, { reused: false, started: true, state: 'running' })
  assert.equal(seq.includes('up'), true)

  await assert.rejects(
    ensureSharedInfra({ runCompose: async () => ({ ok: true, stdout: '', stderr: '' }), isPortBusy: async p => p === 55450 }),
    err => err.message.includes('55450') && err.message.includes('共享测试基础设施'),
  )
  await assert.rejects(
    ensureSharedInfra({
      runCompose: async args => args[0] === 'ps'
        ? { ok: true, stdout: '', stderr: '' }
        : { ok: false, stdout: '', stderr: '拉镜像失败' },
      isPortBusy: async () => false,
    }),
    /拉镜像失败/,
  )
})

test('ensureSharedInfra：running 未就绪只等待不 up；等待超时报错', async () => {
  const calls = []
  let psCalls = 0
  const startingThenHealthy = async args => {
    calls.push(args[0])
    psCalls += 1
    return { ok: true, stdout: psCalls === 1 ? STARTING : HEALTHY, stderr: '' }
  }
  assert.deepEqual(
    await ensureSharedInfra({ runCompose: startingThenHealthy, isPortBusy: async () => { throw new Error('running 未就绪时不该查端口') }, sleep: async () => {} }),
    { reused: true, started: false, state: 'running' },
  )
  assert.equal(calls.includes('up'), false)
  const alwaysStarting = async () => ({ ok: true, stdout: STARTING, stderr: '' })
  await assert.rejects(
    ensureSharedInfra({ runCompose: alwaysStarting, sleep: async () => {}, timeoutMs: 0 }),
    err => err.message.includes('没有就绪') && err.message.includes('starting'),
  )
})

test('ensureSharedInfra：未知状态立即报中文错误（不尝试 up）；并发首次 up 撞名时复查到 running 视为成功', async () => {
  const unknownCalls = []
  await assert.rejects(
    ensureSharedInfra({
      runCompose: async args => { unknownCalls.push(args[0]); return { ok: false, stdout: '', stderr: 'spawn docker ENOENT' } },
      isPortBusy: async () => false,
    }),
    err => err.message.includes('共享测试基础设施状态未知') && err.message.includes('Docker'),
  )
  assert.deepEqual(unknownCalls, ['ps'])

  let upCalls = 0
  let psCalls = 0
  const raceRun = async args => {
    if (args[0] === 'up') {
      upCalls += 1
      return { ok: false, stdout: '', stderr: 'Conflict. The container name "/thirdnet-e2e-shared-postgres-1" is already in use' }
    }
    psCalls += 1
    if (psCalls === 1) return { ok: true, stdout: '', stderr: '' }
    return { ok: true, stdout: HEALTHY, stderr: '' }
  }
  const raced = await ensureSharedInfra({ runCompose: raceRun, isPortBusy: async () => false, sleep: async () => {} })
  assert.deepEqual(raced, { reused: true, started: false, state: 'running' })
  assert.equal(upCalls, 1)
})

test('stopSharedInfra：默认 down，purge 时 down -v；失败时 stopped=false 并带回原因', async () => {
  const calls = []
  const run = async args => { calls.push(args); return { ok: true, stdout: '', stderr: '' } }
  assert.deepEqual(await stopSharedInfra({ runCompose: run }), { stopped: true, purge: false })
  assert.deepEqual(calls.at(-1), ['down'])
  await stopSharedInfra({ runCompose: run, purge: true })
  assert.deepEqual(calls.at(-1), ['down', '-v'])
  const failed = await stopSharedInfra({ runCompose: async () => ({ ok: false, stdout: '', stderr: 'daemon 下线了' }) })
  assert.equal(failed.stopped, false)
  assert.match(failed.error, /daemon 下线了/)
})
