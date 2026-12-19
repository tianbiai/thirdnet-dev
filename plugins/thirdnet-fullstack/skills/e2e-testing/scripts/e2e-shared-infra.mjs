// ============================================================================
// e2e-shared-infra.mjs — e2e-testing 技能托管的共享测试基础设施（PostgreSQL 16 + Redis 7）
// ============================================================================
// 多项目并行 E2E 时，所有项目共用这一套数据层：每个项目有自己的测试库与 Redis 键前缀
// （见 e2e-isolation.mjs），清库 / 清 Redis 只动自己的那份。底座走它既有的「外部模式」接入，
// 自己不起停这套容器。
//
// 生命周期只归编排器：
//   ensureSharedInfra  start / deploy 起跑前调用——已在运行且就绪则复用；未就绪只等待；
//                      不存在或已停止则 docker compose up -d 后等两个 healthcheck 就绪
//   sharedInfraStatus  detect / infra status 用——只读，返回 running / stopped / absent / unknown
//   stopSharedInfra    infra down [--purge]——down（默认保留数据卷），--purge 才 down -v
// 单个项目的 cleanup 不碰它：别的项目可能正在用。
//
// Compose 两种形态都认：docker compose 插件、独立版 docker-compose。compose 命令可注入（单测用假实现）。
// ============================================================================

import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ISOLATION, defaultPortInUse } from './e2e-isolation.mjs'

/** 共享基础设施的 compose 文件（随技能下发：assets/shared-infra/docker-compose.yml） */
export function sharedInfraComposeFile() {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'shared-infra', 'docker-compose.yml')
}

/**
 * 解析 `docker compose ps -a --format json` 的输出：数组或逐行一个对象都兼容，坏行跳过。
 * @param {string} text
 * @returns {{ service: string, state: string, health: string }[]}
 */
export function parseComposePs(text) {
  const entries = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue
    let parsed
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
      if (!item || typeof item !== 'object') continue
      entries.push({
        service: String(item.Service ?? item.service ?? ''),
        state: String(item.State ?? item.state ?? ''),
        health: String(item.Health ?? item.health ?? ''),
      })
    }
  }
  return entries
}

/** 跑一条命令只取退出码；命令不存在等启动失败按 1 处理 */
function runForCode(command, args) {
  return new Promise(resolve => {
    const child = spawn(command, args, { stdio: 'ignore', windowsHide: true })
    child.on('error', () => resolve(1))
    child.on('close', code => resolve(code ?? 1))
  })
}

function runCollect(command, args, timeoutMs) {
  return new Promise(resolve => {
    let done = false
    const finish = value => {
      if (done) return
      done = true
      resolve(value)
    }
    let child
    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      return finish({ ok: false, stdout: '', stderr: String(error?.message ?? error) })
    }
    const timer = setTimeout(() => {
      child.kill()
      finish({ ok: false, stdout: '', stderr: `超过 ${timeoutMs} 毫秒没有返回` })
    }, timeoutMs)
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', error => {
      clearTimeout(timer)
      finish({ ok: false, stdout, stderr: String(error?.message ?? error) })
    })
    child.on('close', code => {
      clearTimeout(timer)
      finish({ ok: code === 0, stdout: stdout.trim(), stderr: stderr.trim() })
    })
  })
}

/**
 * 这台机器上可用的 compose 执行器：先试 docker compose 插件，退回独立版 docker-compose。
 * 返回的函数接收去掉 -f / -p 的参数（以子命令开头），已固定指向共享基础设施的 compose 文件与项目名；
 * 都不可用返回 null。
 */
export async function resolveSharedInfraRun() {
  for (const [command, prefixArgs] of [['docker', ['compose']], ['docker-compose', []]]) {
    if ((await runForCode(command, [...prefixArgs, 'version', '--short'])) === 0) {
      return async (args, timeoutMs = 120_000) => runCollect(
        command,
        [...prefixArgs, '-f', sharedInfraComposeFile(), '-p', ISOLATION.sharedInfra.composeProject, ...args],
        timeoutMs,
      )
    }
  }
  return null
}

/** 详细状态（内部用，比 sharedInfraStatus 多带原始条目） */
async function inspect(run) {
  if (!run) {
    return { state: 'unknown', ready: false, detail: '没有可用的 Docker Compose（docker compose 插件与独立版 docker-compose 都没找到）', entries: [] }
  }
  const ps = await run(['ps', '-a', '--format', 'json'])
  if (!ps.ok) {
    return { state: 'unknown', ready: false, detail: ps.stderr || ps.stdout || 'compose ps 失败', entries: [] }
  }
  const entries = parseComposePs(ps.stdout)
  const detail = entries.map(entry => `${entry.service}:${entry.state}${entry.health ? `/${entry.health}` : ''}`).join('、')
  if (entries.length === 0) return { state: 'absent', ready: false, detail: '', entries }
  const services = new Set(entries.map(entry => entry.service))
  const allRunning = entries.every(entry => entry.state === 'running') && services.has('postgres') && services.has('redis')
  if (!allRunning) return { state: 'stopped', ready: false, detail, entries }
  // 旧版 compose 不带 Health 字段：进程在跑就当就绪
  const ready = entries.every(entry => entry.health === '' || entry.health === 'healthy')
  return { state: 'running', ready, detail, entries }
}

/**
 * 共享基础设施的只读状态：running（ready 另给）/ stopped / absent / unknown（Docker 或 compose 不可用）。
 * @param {{ runCompose?: (args: string[]) => Promise<{ ok: boolean, stdout: string, stderr: string }> }} [deps]
 */
export async function sharedInfraStatus({ runCompose } = {}) {
  const run = runCompose ?? await resolveSharedInfraRun()
  const { state, ready, detail } = await inspect(run)
  return { state, ready, detail }
}

/**
 * 确保共享基础设施在运行且就绪。
 *  - unknown → 立即报中文错误（不查端口、不 up）；
 *  - running 且就绪 → 复用；running 未就绪 → 只等待；
 *  - absent / stopped → 先确认端口没被别的进程占（已有自己的容器在跑时跳过），再 up -d；
 *    up 失败时复查——并发的另一个进程刚好拉起了它就算复用成功，否则重试一次，仍失败才报错；
 *  - 最后轮询到两个 healthcheck 就绪。
 * @param {{ runCompose?: Function, isPortBusy?: (port: number) => Promise<boolean>, sleep?: (ms: number) => Promise<void>, timeoutMs?: number, pollMs?: number }} [deps]
 * @returns {Promise<{ reused: boolean, started: boolean, state: 'running' }>}
 */
export async function ensureSharedInfra({
  runCompose,
  isPortBusy = defaultPortInUse,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  timeoutMs = 90_000,
  pollMs = 1_000,
} = {}) {
  const run = runCompose ?? await resolveSharedInfraRun()
  let status = await inspect(run)
  if (status.state === 'unknown') {
    throw new Error(
      `共享测试基础设施状态未知（${status.detail}）。` +
        '确认 Docker 已安装并启动、Docker Compose 可用（docker compose 插件或独立版 docker-compose）后重试。',
    )
  }
  if (status.state === 'running' && status.ready) return { reused: true, started: false, state: 'running' }

  let reused = status.state === 'running'
  let started = false
  if (status.state !== 'running') {
    // 已有自己的容器在跑（比如只起了 postgres）时端口本来就是自己占的，不算被别人占
    const ownRunning = status.entries.some(entry => entry.state === 'running')
    if (!ownRunning) {
      const busyPorts = []
      for (const port of [ISOLATION.sharedInfra.pgPort, ISOLATION.sharedInfra.redisPort]) {
        if (await isPortBusy(port)) busyPorts.push(port)
      }
      if (busyPorts.length > 0) {
        throw new Error(
          `共享测试基础设施的端口被占用：${busyPorts.join('、')}。` +
            '这两个端口留给编排器管理的共享 PostgreSQL / Redis，请结束占用它们的进程后重试。',
        )
      }
    }
    const up = await run(['up', '-d'], 600_000)
    if (up.ok) {
      started = true
    } else {
      const again = await inspect(run)
      if (again.state === 'running') {
        reused = true
      } else {
        const retry = await run(['up', '-d'], 600_000)
        if (!retry.ok) {
          throw new Error(
            `拉起共享测试基础设施失败（${retry.stderr || retry.stdout || 'compose up 失败'}）。` +
              '首次可能要拉镜像：确认 Docker 在运行、镜像源可达（postgres:16-alpine / redis:7-alpine）后重试。',
          )
        }
        started = true
      }
    }
  }

  const deadline = Date.now() + timeoutMs
  for (;;) {
    status = await inspect(run)
    if (status.state === 'running' && status.ready) return { reused: reused && !started, started, state: 'running' }
    if (Date.now() >= deadline) {
      throw new Error(
        `共享测试基础设施在 ${Math.round(timeoutMs / 1000)} 秒内没有就绪（${status.detail || status.state}）。` +
          `看容器日志定位：docker compose -p ${ISOLATION.sharedInfra.composeProject} logs --tail 50`,
      )
    }
    await sleep(pollMs)
  }
}

/**
 * 停止共享基础设施：down（默认保留数据卷），purge 时 down -v 连数据卷一起删。
 * @param {{ purge?: boolean, runCompose?: Function }} [deps]
 * @returns {Promise<{ stopped: boolean, purge: boolean, error?: string }>}
 */
export async function stopSharedInfra({ purge = false, runCompose } = {}) {
  const run = runCompose ?? await resolveSharedInfraRun()
  if (!run) return { stopped: false, purge, error: '没有可用的 Docker Compose' }
  const down = await run(purge ? ['down', '-v'] : ['down'], 180_000)
  if (!down.ok) return { stopped: false, purge, error: down.stderr || down.stdout || 'compose down 失败' }
  return { stopped: true, purge }
}
