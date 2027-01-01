#!/usr/bin/env node
// ============================================================================
// e2e-orchestrator.mjs — flow-test 技能的统一编排器（只编排，不重写套件）
// ============================================================================
// 两条通道，由 detect 自动识别：
//   TS 通道——ThirdNet Admin 模板随包下发的测试底座 e2e/（<项目根> 指向 Admin 解决方案根；
//            直接给套件目录 e2e/ 也行，框架仓里给 e2e-tests/ 同样可用——那时测的是参考实现）；
//   Python 通道——本技能生成的纯 UI 套件 testing/（run_all.py 分阶段调度；项目根给项目根，
//            直接给 testing/ 目录也行）。
// 用法：
//   node e2e-orchestrator.mjs detect  <项目根>
//       只读探测：走哪条通道、底座与项目布局是否完整、依赖是否就绪、有没有上一轮的残留。
//       输出 JSON，零副作用。
//   node e2e-orchestrator.mjs start   <项目根> [--grep 文本]... [--project 名]... [--workers N]
//                                            [--with-service] [--force] [-- <playwright 参数>]
//       先做 detect 的全部检查，再后台起一轮并立即返回 runId。
//       输出落到套件目录下 .e2e-runtime/orchestrator/<runId>/output.log。
//       TS 通道默认 4 个 worker（--workers 覆盖；Python 通道不认这个选项）。
//   node e2e-orchestrator.mjs start|detect <项目根> --remote-target [--remote-credentials 文件]
//       远程目标（仅 TS 通道，底座带 remoteTarget 能力标记起）：对已部署的测试平台跑只读的 @remote 档
//       （部署后冒烟）。不起本地环境、不需要 Docker；地址与账号口令临时写进 e2e/.e2e-runtime/e2e.local.env
//       （先备份，cleanup 恢复），口令不进命令行、不进输出。detect 只做 GET 探活、不试登。
//   node e2e-orchestrator.mjs status  <项目根> [--run-id ID]
//       查一轮的状态，不等待。
//   node e2e-orchestrator.mjs wait    <项目根> [--run-id ID] [--timeout 秒] [--interval 秒]
//       阻塞到这一轮结束。放进执行环境的后台任务里跑，用它的退出作完成通知。
//   node e2e-orchestrator.mjs report  <项目根> [--run-id ID]
//       由 Playwright 的 JSON 报告生成结果附录（Markdown），写进这一轮的运行目录。
//   node e2e-orchestrator.mjs coverage <项目根> [--run-id ID] [--notes 文件]
//       覆盖对账（实现在 e2e-coverage.mjs）：清单（Controller 端点 / 界面入口 / notes 补充的业务流程）
//       × 本轮全量用例台账，端点按「用例源码里引用了它的路径」、界面入口按「页面对象 / 路由字面量 / 菜单文字」归属，
//       写 coverage.md / coverage.json。
//       未覆盖 / 待对账的项写进 <轮次目录>/coverage-notes.json（原因编码 + 手工测试建议）后再跑一次，
//       退出码 0 才算对账完成（1 = 还有没交代的项，或 notes 写错了）。
//   node e2e-orchestrator.mjs cleanup <项目根>
//       关环境，并确认没有残留的进程、端口与容器（TS 通道）。顺序：先结束本项目还在跑的编排轮次（在它的
//       output.log 里留一行标记），再调底座的 env:down，最后按底座的启动签名清掉登记之外的残留服务进程
//       （两轮并发时登记按服务名互相覆盖，留下的进程 env:down 停不到）；使用者自己起的 dev 服务器不碰。
//       Python 通道只停本轮接管的 compose，在跑的轮次只报告、不强杀。
//   node e2e-orchestrator.mjs deploy  <项目根> [--mp-runtime wechat|h5|auto]
//       一键部署（给人工测试）：转调底座的 deploy——起隔离环境、备好可直接登录的测试账号，
//       在开发者工具里打开小程序。同步长命令（不产生 runId、不后台），底座的人读卡片原样转出；
//       环境保持运行、没有跑任何用例，测完由 cleanup 收尾。
//   node e2e-orchestrator.mjs env     <项目根> external --pg-host 主机 --redis-host 主机 [选项]
//       把外部模式的测试组件配置（PostgreSQL + Redis）写进 e2e/.e2e-runtime/e2e.local.env：
//       两组必须都给；文件已存在时拒绝，--force 先备份再只覆盖给定的键。输出里密码打码。
//   node e2e-orchestrator.mjs infra   [status|up|down] [--purge]
//       多项目并行的共享测试基础设施（PostgreSQL + Redis，compose 项目 thirdnet-e2e-shared）：只读查看（缺省 status）、
//       拉起并等就绪（up）、停止（down；--purge 连数据卷一起删）。start / deploy 会自动拉起，单个项目的 cleanup 从不停它。
//
// 多项目并行（底座带 env/base-capabilities.json 时启用；未升级的老底座按原方式一轮一台机器）：
//   每个项目分到一个槽位，由槽位派生互不冲突的应用端口、测试库名与 Redis 键前缀，写进
//   e2e/.e2e-runtime/e2e.isolated.env（优先级低于 e2e.local.env）；数据层共用上面那套共享基础设施。
//   机器级状态在 ~/.thirdnet-e2e（E2E_ORCHESTRATOR_STATE_DIR 可覆盖）：槽位占用 + 每一轮的并发租约，
//   默认 worker 数按「其他项目在跑几轮」分摊（总预算 4）。实现见 e2e-isolation.mjs / e2e-shared-infra.mjs。
//
// 退出码：0 目标达成（探测正常 / 这一轮全绿 / 清理干净）；1 这一轮有失败或跳过、或仍有残留；
//        2 用法或环境错误；3（status / wait）这一轮还在跑——wait 是等满了 --timeout 仍没结束，
//        再执行一次继续等。
//
// 微信运行时（底座带 mp:doctor / deploy 两个脚本时）：detect 经底座的 mp-doctor --quick --json
//   做只读探测（无副作用）；状态细分 not-installed / installed-cli-missing / port-closed /
//   installed / custom / error。完整检测会启动开发者工具主进程，技能不直接调——由底座在
//   start / deploy / up 的预检里做。detect 输出 features.mpRuntime / mpRuntime /
//   prerequisites.wechatDevtools（含 cliPath / cliPathHint / hint / downloadUrl）。
//   只有真 not-installed 才给下载链接并让 start 拒绝（除非显式 --mp-runtime h5）——先问用户，
//   不悄悄退到 H5；其余状态交给底座完整预检按状态引导，不误报成未安装。
//
// 与底座的接口只有契约层的几样（e2e/README.md），不做代码级共享：
//   e2e/package.json 的 test:isolated / env:down 脚本、e2e/env/e2e-env.mjs、e2e/env/base-capabilities.json、
//   e2e/.e2e-runtime/{e2e.local.env, e2e.isolated.env, meta/meta.json, processes.json}、e2e/test-results/results.json、
//   用例标题开头的编号（数字后可跟一个小写字母，基号后可跟字母后缀）。
//   远程目标（Admin 模板 0.0.89 起）另有：子命令 run-remote、出口行「[test:remote] Playwright 退出码：N」、
//   配置键 TEST_BACKEND_URL / TEST_WEB_URL / TEST_ADMIN_USER / TEST_ADMIN_PASSWORD（+ 可选 TEST_AUTH_CLIENT_ID）、
//   产物 test-results/remote/results.json、playwright-report/remote/、meta/meta-remote.json。
//   任何一样对不上都按「底座版本不匹配」报出来，不猜。
// 另可选借用 e2e/env/lib/machine-hygiene.mjs（底座的机器卫生预检模块，随较新的模板下发）：detect / start 借它
//   查「本套件没登记的 Playwright」与过高的 CPU 基线（probeMachine + assessMachine，只看不动）；模块不在、
//   导出对不上或读不到进程清单都静默跳过，不挡一轮——权威的预检仍在底座 up 里，这里只是把那几行提前带出来。
// 另读 e2e/.e2e-runtime/logs/web.log（底座的管理后台服务日志：每轮起环境时上一轮的改名成 web.prev.log，本轮的首行带启动时间）
//   做 web 入口闸——只在 wait 的环境阶段看，读不到或对不上就跳过，见 enforceWebGate。
// 另读 <管理后台前端>/node_modules/.vite/lock/*.json（Vite 8 的 command-lock 记录）：同一工程同时只能跑一个 Vite dev，
//   有活着的 dev 记录时 start 直接拒绝（起轮也会停在「启动管理后台」），见 viteDevLocks。
// ============================================================================

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCoverage } from './e2e-coverage.mjs'
import {
  ISOLATION,
  buildIdentity,
  canonicalPath,
  defaultPortInUse,
  defaultWorkersForConcurrency,
  ensureIdentity,
  isTestDatabaseName,
  listSlotClaims,
  mergeEffectiveEnv,
  portEntries,
  pruneRunLeases,
  renderIsolatedEnv,
  stateDir,
  writeRunLease,
} from './e2e-isolation.mjs'
import { ensureSharedInfra, sharedInfraStatus, stopSharedInfra } from './e2e-shared-infra.mjs'

export const VERSION = '0.11.0'

/** 底座的固定测试端口（契约默认值；e2e.local.env 里的 E2E_*_PORT 会覆盖） */
const DEFAULT_PORTS = { backend: 5100, web: 3100, minigram: 5273, pg: 55432, redis: 56379 }

/** 底座 compose 项目的默认名 */
const DEFAULT_COMPOSE_PROJECT = 'thirdnet-e2e'

/**
 * 远程目标（底座契约，Admin 模板 0.0.89 起）：只读的 @remote 档，对已部署的测试平台做部署后冒烟。
 * 入口子命令与出口行、产物落点都与本地轮分开；配置键三个必填、两个可选，经 e2e.local.env 或进程环境变量交给底座。
 */
const REMOTE = {
  command: 'run-remote',
  label: 'test:remote',
  project: 'remote',
  requiredKeys: ['TEST_BACKEND_URL', 'TEST_WEB_URL', 'TEST_ADMIN_PASSWORD'],
  optionalKeys: ['TEST_ADMIN_USER', 'TEST_AUTH_CLIENT_ID'],
  order: ['TEST_BACKEND_URL', 'TEST_WEB_URL', 'TEST_ADMIN_USER', 'TEST_ADMIN_PASSWORD', 'TEST_AUTH_CLIENT_ID'],
  results: 'test-results/remote/results.json',
  htmlReportDir: 'playwright-report/remote',
  metaName: 'meta-remote.json',
  // 开发端口连的是共享开发库，两种模式下底座都拒；编排器在写盘前先拦一道
  devPorts: [5000, 3000],
  probeTimeoutMs: 10_000,
}

/**
 * TS 通道的默认 worker 数。Playwright 的默认值是逻辑核数的一半（常见 6 ~ 10 个）；机器吃紧时
 * 开发服务器现场编译页面模块会成为瓶颈，界面用例成片超时假失败（实测同一子集默认并发跑 3 遍红 2 遍，
 * 4 个 worker 跑 2 遍全绿），红了再降等于白赔一轮。4 与底座 smoke 的发版口径一致。
 * 只收紧全局 worker 池：项目级的 workers: 1（微信运行时下的小程序、admin-config）是另一道上限，不受它影响。
 * 显式 --workers 优先。只在 startRun 的 TS 分支生效，parseArgs / buildBaseArgs 不带默认值。
 */
const DEFAULT_TS_WORKERS = 4

/** e2e/ 下不算用例的目录 */
const IGNORED_DIRS = new Set(['node_modules', '.e2e-runtime', 'test-results', 'playwright-report'])

/** 微信开发者工具下载页（底座契约固定值） */
const WECHAT_DEVTOOLS_DOWNLOAD_URL = 'https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html'

/** 识别前端目录时不进的目录（契约：跳过 Admin、Tools、e2e、node_modules、bin、obj 与点开头的目录） */
const LAYOUT_SKIP_DIRS = new Set(['admin', 'tools', 'e2e', 'e2e-tests', 'node_modules', 'bin', 'obj'])

/** 前端目录的判据依赖（契约）：管理后台用 element-plus，小程序用 @dcloudio/uni-app */
const WEB_DEPENDENCY = 'element-plus'
const MINIGRAM_DEPENDENCY = '@dcloudio/uni-app'

const COMMANDS = ['detect', 'start', 'status', 'wait', 'report', 'coverage', 'cleanup', 'env', 'deploy', 'infra']

const USAGE = [
  '用法：',
  '  node e2e-orchestrator.mjs detect  <项目根>',
  '                                    （远程目标：加 --remote-target [--remote-credentials 文件] 探测已部署的测试平台，只 GET 探活、不试登）',
  '  node e2e-orchestrator.mjs start   <项目根> [--grep 文本]... [--project 名]... [--workers N] [--with-service] [--force] [-- <playwright 参数>]',
  '                                    （Python 通道：[--stage N] [--only 模块[,模块]] [--compose [--compose-service a,b]] [--env KEY=VALUE]... [--python 解释器]）',
  '                                    （微信运行时：[--mp-runtime wechat|h5]，要放在 -- 之前）',
  '                                    （TS 通道默认 4 个 worker，--workers N 覆盖；Python 通道不认）',
  '                                    （远程目标：[--remote-target [--remote-credentials 文件]]——仅 TS 通道，只跑 @remote 只读档、并发 1，',
  '                                      不起本地环境；与 --compose / --mp-runtime / --with-service / --env 等同用退出 2）',
  '  node e2e-orchestrator.mjs deploy  <项目根> [--mp-runtime wechat|h5|auto]',
  '                                    一键部署：同步起好隔离环境与测试数据并在开发者工具里打开小程序（底座的人读卡片原样转出）；',
  '                                    环境保持运行、不跑用例，测完执行 cleanup',
  '  node e2e-orchestrator.mjs status  <项目根> [--run-id ID]',
  '  node e2e-orchestrator.mjs wait    <项目根> [--run-id ID] [--timeout 秒] [--interval 秒]',
  '                                    等待期间带一道 web 入口闸：环境阶段管理后台起不来（转译错误、另一个 Vite dev 占着本工程）就中止本轮、',
  '                                    点名原因与处置（底座的就绪探测只看 GET / 返回 200）；status / report 不触发',
  '  node e2e-orchestrator.mjs report  <项目根> [--run-id ID]',
  '  node e2e-orchestrator.mjs coverage <项目根> [--run-id ID] [--notes 文件]',
  '                                    覆盖对账：清单（端点 / 界面入口 / notes 补充的业务流程）× 本轮用例台账，写 coverage.md；',
  '                                    未覆盖 / 待对账的项写进 <轮次目录>/coverage-notes.json 后再跑一次，退出码 0 才算对账完成',
  '  node e2e-orchestrator.mjs cleanup <项目根>',
  '  node e2e-orchestrator.mjs env     <项目根> external --pg-host 主机 --redis-host 主机 [--pg-port N] [--pg-user 用户] [--pg-password 密码]',
  '                                    [--redis-port N] [--redis-password 密码] [--redis-db N] [--pg-db thirdnet_e2e[_<后缀>]] [--force]   写入外部模式的 e2e.local.env',
  '  node e2e-orchestrator.mjs infra   [status|up|down] [--purge]',
  '                                    多项目并行的共享测试基础设施（PostgreSQL + Redis）：status 只读查看（默认）；up 拉起并等就绪；',
  '                                    down 停掉（保留数据卷），down --purge 连数据卷一起删。单个项目的 cleanup 从不停它',
].join('\n')

// ----------------------------------------------------------------------------
// 纯函数（单测直接引用）
// ----------------------------------------------------------------------------

/** 去掉终端控制序列（Playwright 重定向到文件时仍会输出颜色码与光标码） */
export function stripAnsi(text) {
  return String(text ?? '').replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
}

/**
 * 从一轮运行的输出里取 Playwright 的汇总行（底座重定向到文件时，Playwright 会自动附带列表报告器）。
 * 底座的环境脚本在 Playwright 退出后会打印「[test:isolated] Playwright 退出码：N」（远程轮是 [test:remote]），以它为准。
 */
export function parseRunOutput(text) {
  const plain = stripAnsi(text)
  const summary = { passed: 0, failed: 0, skipped: 0, flaky: 0, didNotRun: 0 }
  const keyOf = { passed: 'passed', failed: 'failed', skipped: 'skipped', flaky: 'flaky', 'did not run': 'didNotRun' }
  for (const line of plain.split(/\r?\n/)) {
    const hit = line.match(/^\s*(\d+)\s+(did not run|passed|failed|skipped|flaky)\b/)
    if (hit) summary[keyOf[hit[2]]] = Number(hit[1])
  }
  const exit = plain.match(/\[test:(?:isolated|remote)\] Playwright 退出码：(-?\d+)/)
  return { summary, envExitCode: exit ? Number(exit[1]) : null }
}

/**
 * 从一轮的日志里取底座预检的「机器卫生」行与 env:up 失败块（纯函数，collectStatus 与结果附录都用它）。
 *   机器卫生块——「[预检] 机器卫生」开头 + 其后的缩进行（CPU 基线、最吃 CPU 的进程清单）；
 *   失败块——「[env:up] 失败：」开头 + 其后的缩进 / 「结束办法」行（被 Playwright 残留拦下时，说明带 PID 与 taskkill 办法）。
 * 底座没带机器卫生预检、或本轮没走到预检时两块都是空的。pids 取自失败块（被拦时该结束的进程号）。
 */
export function extractPreflight(text) {
  const lines = stripAnsi(String(text ?? '')).split(/\r?\n/)
  const hygieneLines = []
  const failureLines = []
  let section = null
  for (const line of lines) {
    if (line.startsWith('[预检] 机器卫生')) { section = 'hygiene'; hygieneLines.push(line); continue }
    if (line.startsWith('[env:up] 失败：')) { section = 'failure'; failureLines.push(line); continue }
    if (section !== null && (/^\s/.test(line) || (section === 'failure' && /^结束办法/.test(line)))) {
      (section === 'hygiene' ? hygieneLines : failureLines).push(line)
      continue
    }
    section = null
  }
  const pids = [...new Set(failureLines.join('\n').match(/PID (\d+)/g)?.map(m => Number(m.slice(4))) ?? [])]
  return { hygieneLines, failureLines, pids }
}

/** web 日志里「启动 web」的头行（底座 startService 写的，时间是 UTC） */
const WEB_LOG_HEADER = /^===== (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) 启动 web[：:]/gm

/**
 * Vite 报转译错误的那一行：时刻 + [vite] +（client / server 标签）+ Internal server error / Pre-transform error；
 * 启动失败的 error when starting dev server；原生解析器的 PARSE_ERROR
 */
const WEB_ERROR_LINE = /^(?:(?:\d{1,2}:\d{2}:\d{2})(?:\s?[AP]M)?\s+)?\[vite\]\s+(?:\([a-z]+\)\s+)?(?:Internal server error|Pre-transform error)\b|^error when starting dev server:|PARSE_ERROR/
/** 启动失败的触发行（不是转译错误：开发服务器根本没起来——配置加载失败、端口被占、另一个 Vite dev 占着本工程） */
const WEB_START_FAIL_LINE = /^error when starting dev server:/
/** 触发行里冒号后的标题（Internal server error 的消息；error when starting dev server 的消息） */
const WEB_ERROR_HEADLINE = /\[vite\]\s+(?:\([a-z]+\)\s+)?(?:Internal server error|Pre-transform error):\s*(.*)$|^error when starting dev server:\s*(.*)$/
/** 错误块里不是消息的行：插件名、文件、栈、代码帧、消息里自带位置的 At file: */
const WEB_ERROR_NOT_MESSAGE = /^\s*(?:Plugin:|File:|At file:|at\s|[│╭╰─╷╵]|\d+ │)/

/**
 * 从管理后台开发服务器的日志里取转译错误（纯函数）。Vite 8 真实的报错块（单测夹具是真机轮次抄来的）：
 * 「<时刻> [vite] (client) Pre-transform error: <标题>」或「<时刻> [vite] Internal server error: <标题>」起头，空一行是
 * 解析器的「[PARSE_ERROR] <详情>」与带「╭─[ <文件>:<行>:<列> ]」的代码帧，末尾是缩进的「Plugin:」「File: <文件>」与栈
 * （File: 只有文件、没有行列）。同一个错误两种形态各打一遍，按位置去重。Sass 弃用警告、configLoader 警告、启动横幅
 * 都不长这样，不会误判。
 * @returns {{ file: string, line: number|null, column: number|null, message: string }[]}
 */
export function webTransformErrors(text) {
  const lines = stripAnsi(String(text ?? '')).split(/\r?\n/)
  const errors = []
  const seen = new Set()
  const locate = block => {
    const fileLine = block.map(l => l.match(/^\s*File:\s*(.+?)\s*$/)).find(Boolean)
    const positioned = fileLine?.[1].match(/^(.*):(\d+):(\d+)$/)
    if (positioned) return { file: positioned[1], line: Number(positioned[2]), column: Number(positioned[3]) }
    // 消息里自带位置的两种形态：原生诊断的 ╭─[…]、PARSE_ERROR 的 At file: …（位置前是文件、后是行与列，文件名里的冒号不算）
    const inline = block.join('\n').match(/╭─\[\s*(.+?):(\d+):(\d+)|At file:\s*(.+?):(\d+):(\d+)/)
    if (inline) return { file: (inline[1] ?? inline[4]).trim(), line: Number(inline[2] ?? inline[5]), column: Number(inline[3] ?? inline[6]) }
    return fileLine ? { file: fileLine[1], line: null, column: null } : { file: '', line: null, column: null }
  }
  for (let i = 0; i < lines.length; i++) {
    const trigger = lines[i]
    if (!WEB_ERROR_LINE.test(trigger)) continue
    // 启动失败的报错（error when starting dev server）不是转译错误：后面按类给处置
    const startup = WEB_START_FAIL_LINE.test(trigger)
    // 错误块：到下一个头行或下一行 Vite 输出为止（标题后面的空行是块的一部分，详情在空行之后）
    const block = [trigger]
    let j = i + 1
    for (; j < lines.length && block.length < 80; j++) {
      if (/^=====/.test(lines[j]) || /\[vite\]/.test(lines[j])) break
      block.push(lines[j])
    }
    i = j - 1
    const headline = trigger.match(WEB_ERROR_HEADLINE)
    const title = (headline?.[1] ?? headline?.[2] ?? '').trim()
    const detail = block.slice(1).map(l => l.trim()).find(l => l !== '' && !WEB_ERROR_NOT_MESSAGE.test(l))
    const message = title
      ? (detail ? `${title}${title.endsWith(':') ? ' ' : ' — '}${detail}` : title)
      : [block[0].trim(), detail].filter(Boolean).join(' ')
    const { file, line, column } = locate(block)
    const key = `${file}:${line}:${column}`
    if (seen.has(key)) continue
    seen.add(key)
    errors.push(startup ? { file, line, column, message, startup: true } : { file, line, column, message })
  }
  return errors
}

/** web 入口闸的失败块首行里带的标记：nextStepOf 与「已经写过块」的判断都认它 */
const WEB_GATE_MARK = 'web 入口模块转译错误'
/** 开发服务器起不来（不是转译错误）时失败块首行的标记 */
const WEB_GATE_START_MARK = 'web 开发服务器启动失败'
/** 失败块已经写过（上次轮询没结束掉进程）：两种标记都认，wait 只再试结束、不重复追加 */
const WEB_GATE_WRITTEN = /\[env:up\] 失败：web (?:入口模块转译错误|开发服务器启动失败)——编排器在 wait 里中止了本轮/
/** Vite 8 的 command-lock 报错：同一工程（root + config + mode）已有一个 dev 在跑，带上那个进程的进程号 */
const WEB_LOCK_ERROR = /Found another Vite dev process[\s\S]*?\(PID (\d+)\)/

/**
 * web 入口闸的失败属于哪一类（纯函数，失败块与下一步提示共用）：
 *   lock——另一个 Vite dev 占着管理后台工程（上一轮残留的，或使用者自己开的 dev 服务器）：结束那个进程，不改文件；
 *   generic——开发服务器起不来的其它原因（配置加载失败、端口被占）：按提示处理；
 *   file——入口模块的转译错误：照点名的文件与行修。
 * @returns {{ kind: 'lock' | 'generic' | 'file', lockPid: number | null }}
 */
export function webGateKind(errors) {
  const list = Array.isArray(errors) ? errors : []
  const startup = list.filter(error => error?.startup)
  if (startup.length === 0) return { kind: 'file', lockPid: null }
  for (const error of startup) {
    const hit = String(error.message ?? '').match(WEB_LOCK_ERROR)
    if (hit) return { kind: 'lock', lockPid: Number(hit[1]) }
  }
  return { kind: 'generic', lockPid: null }
}

/**
 * web 入口闸的失败块（纯函数）：沿用底座 env:up 失败块的形状——「[env:up] 失败：」开头，其后是缩进明细与「结束办法」行，
 * extractPreflight / collectStatus / writeReport 原样识别；首行按类带标记，「结束办法」按类给处置；
 * 进程没能结束时带上本轮的 PID，结束办法改成先手动结束本轮的办法。
 */
export function webGateFailureLines(errors, { pid, killed = true } = {}) {
  const { kind, lockPid } = webGateKind(errors)
  // 「结束办法」里要做什么：三类各说各的，锁那一类点名要结束的进程
  const fix = kind === 'lock'
    ? `另一个 Vite dev 占着管理后台工程（上一轮残留的，或你自己开的 npm run dev）——先结束它：Windows \`taskkill /PID ${lockPid} /T /F\`，其它平台 \`kill ${lockPid}\`；再执行 cleanup 后重新 start，不用改文件。`
    : kind === 'generic'
      ? '执行 cleanup 收掉本轮留下的服务；按上面提示处理好管理后台的启动问题后，再重新 start。'
      : '执行 cleanup 收掉本轮留下的服务；修掉上面点名的文件、看着该端的静态检查完整输出通过，再重新 start。'
  const brief = kind === 'lock' ? `结束占着工程的 Vite dev（PID ${lockPid}）` : kind === 'generic' ? '按上面提示处理' : '修掉上面点名的文件'
  return [
    `[env:up] 失败：${kind === 'file' ? WEB_GATE_MARK : WEB_GATE_START_MARK}——编排器在 wait 里中止了本轮（没等界面用例超时）`,
    ...errors.map(e => `  - ${e.file}${e.line === null ? '' : `:${e.line}:${e.column}`}  ${e.message}`),
    ...(killed ? [] : [`  - 本轮进程 PID ${pid} 没能结束，它还占着本轮的隔离槽位`]),
    killed
      ? `结束办法：${fix}`
      : `结束办法：Windows \`taskkill /PID ${pid} /T /F\`，其它平台 \`kill ${pid}\`；然后执行 cleanup，${brief}后重新 start。`,
  ]
}

/**
 * 被 web 入口闸中止的轮次下一步该做什么（纯函数，nextStepOf 调用）：按失败块里的标记与内容分三类，与失败块的「结束办法」同一口径。
 * 不含闸的标记时返回 null。
 */
export function webGateNextStep(failureText) {
  const text = String(failureText ?? '')
  if (!WEB_GATE_WRITTEN.test(text)) return null
  const lock = text.match(WEB_LOCK_ERROR)
  if (lock) {
    return `这一轮被编排器的 web 入口闸中止：另一个 Vite dev 占着管理后台工程（PID ${lock[1]}，上一轮残留的或你自己开的 dev 服务器），不是文件问题。先结束它（Windows \`taskkill /PID ${lock[1]} /T /F\`，其它平台 \`kill ${lock[1]}\`），再执行 cleanup 后重新 start。`
  }
  if (text.includes(WEB_GATE_START_MARK)) {
    return '这一轮被编排器的 web 入口闸中止：管理后台的开发服务器起不来，原因在 logTail 里。先执行 cleanup，按提示处理好启动问题后再重新 start。'
  }
  return '这一轮被编排器的 web 入口闸中止：管理后台的入口模块有转译错误，出错的文件与行在 logTail 里点名。先执行 cleanup 收掉本轮留下的服务；修掉那个文件、看着该端的静态检查完整输出通过后，再重新 start。'
}

/**
 * 用例编号：按底座的编号规范，编号写在标题开头；基号的数字段后可直接跟一个小写字母（FLOW-VLOG-001d），
 * 基号之后还可以跟字母后缀（FLOW-GW-003-CIDR、APP-001-a）。完整编号 = 基号 + 后缀，
 * 与底座的编号守护用的是同一个正则、同一种拼法。
 * 取不到返回 null（业务用例没按规范编号时，报告里退回「文件 + 标题」）。
 */
export function extractTestId(title) {
  const hit = String(title ?? '').match(/^\s*((?:[A-Z][A-Z0-9]*)(?:-[A-Z][A-Z0-9]*)*-\d{2,3}[a-z]?)(?:-([A-Za-z]+(?:-[A-Za-z]+)*))?(?![0-9A-Za-z-])/)
  if (!hit) return null
  return hit[2] ? `${hit[1]}-${hit[2]}` : hit[1]
}

/**
 * 解析 e2e/.e2e-runtime/e2e.local.env（契约：每行 KEY=VALUE 的本地凭据文件，# 开头是注释）。
 */
export function parseLocalEnv(text) {
  const values = {}
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const equals = line.indexOf('=')
    if (equals <= 0) continue
    let value = line.slice(equals + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    values[line.slice(0, equals).trim()] = value
  }
  return values
}

/**
 * 这一轮会占用的本机测试端口。设了 E2E_PG_HOST 或 E2E_REDIS_HOST 是外部模式——库连的是现成的测试服务器，
 * 底座不在本机起容器，PostgreSQL / Redis 两个端口不查；被测项目没有小程序前端时底座也不查 5273。
 * 给了 slot（多项目并行时分到的槽位）时改为返回该槽位的全部应用端口：微信接口桩、Service、微信自动化
 * 这几个端口也是本项目这一轮起的，残留检查不能漏。
 */
export function resolvePorts(localEnv = {}, { withMinigram = true, slot = null } = {}) {
  if (slot !== null && slot !== undefined) {
    return portEntries(slot, localEnv, { withMinigram }).map(entry => ({ name: entry.name, port: entry.port }))
  }
  const pick = (key, fallback) => {
    const value = Number(localEnv[key])
    return Number.isInteger(value) && value > 0 && value < 65536 ? value : fallback
  }
  const ports = [
    { name: '后端', port: pick('E2E_BACKEND_PORT', DEFAULT_PORTS.backend) },
    { name: '管理后台', port: pick('E2E_WEB_PORT', DEFAULT_PORTS.web) },
  ]
  if (withMinigram) ports.push({ name: '小程序 H5', port: pick('E2E_MINIGRAM_PORT', DEFAULT_PORTS.minigram) })
  if (!localEnv.E2E_PG_HOST && !localEnv.E2E_REDIS_HOST) {
    ports.push({ name: 'PostgreSQL', port: pick('E2E_PG_PORT', DEFAULT_PORTS.pg) })
    ports.push({ name: 'Redis', port: pick('E2E_REDIS_PORT', DEFAULT_PORTS.redis) })
  }
  return ports
}

function lastResultOf(testCase) {
  return (testCase.results ?? []).at(-1) ?? null
}

function firstErrorOf(result) {
  if (!result) return '（报告里没有这一条的结果）'
  const error = result.error ?? (result.errors ?? [])[0]
  if (error?.message) return stripAnsi(error.message).split('\n')[0]
  return result.status === 'timedOut' ? '用例超时' : '（报告里没有错误信息）'
}

/** 跳过原因：test.fixme / test.skip 写的说明。没带说明的跳过与没执行的用例都没有 */
function skipReasonOf(testCase) {
  return (testCase.annotations ?? [])
    .filter(note => (note.type === 'fixme' || note.type === 'skip') && note.description)
    .map(note => note.description)
    .join('；')
}

/** 跳过带说明时用的是哪种标记：有 fixme 标注记 fixme，否则记 skip；没带说明为空串 */
function skipKindOf(testCase) {
  const notes = (testCase.annotations ?? []).filter(note => (note.type === 'fixme' || note.type === 'skip') && note.description)
  return notes.some(note => note.type === 'fixme') ? 'fixme' : notes.length > 0 ? 'skip' : ''
}

/**
 * 底座两种「本轮没纳入」的跳过，原因的前缀是底座契约（Admin 模板 0.0.81 起）：
 *   未带 --with-service —— helpers/service.ts 的 requireService()：只在连了微服务时才成立的用例，没连就带原因跳过
 *   仅微信运行时       —— minigram/runtime 的 wechatOnly()：仅微信的用例在 H5 运行时下带原因跳过
 */
const SCOPED_SKIP_PREFIXES = ['未带 --with-service', '仅微信运行时']

/**
 * 一条「跑了但跳过」的用例算哪一类（Python 通道没有跳过，只对 TS 通道的 JSON 报告有意义）：
 *   notRun      没有运行记录——未执行，不是跳过
 *   unexplained 没写原因
 *   scoped      本轮没纳入的专用档 / 运行时分支（见 SCOPED_SKIP_PREFIXES）
 *   base        底座自带的隔离：框架用例里的 test.fixme——项目不改框架用例，它只能是底座登记的已知缺陷
 *               （编号 D 系列，记在 e2e/README.md「产品缺陷记录」），不是本轮查出的
 *   isolated    本项目的隔离：business/ 里带说明的 test.fixme；其它带说明的跳过口径不变，也按隔离计
 */
export function classifySkip(item) {
  if (!item.ran) return 'notRun'
  const reason = String(item.reason ?? '')
  if (!reason) return 'unexplained'
  if (SCOPED_SKIP_PREFIXES.some(prefix => reason.startsWith(prefix))) return 'scoped'
  if (item.kind === 'fixme' && !/(^|[\\/])business[\\/]/.test(String(item.location ?? ''))) return 'base'
  return 'isolated'
}

/** 一组跳过里各类的条数（只数跑过的；键同 classifySkip 的返回值） */
export function countSkips(skipped) {
  const counts = { notRun: 0, unexplained: 0, scoped: 0, base: 0, isolated: 0 }
  for (const item of skipped ?? []) counts[classifySkip(item)] += 1
  return counts
}

/** 失败现场（截图 / 录像 / 出错时的页面快照）的路径，落在本轮 e2e/ 下的转成相对路径 */
function artifactsOf(result, relative) {
  if (!result) return []
  const keep = new Set(['screenshot', 'video', 'error-context'])
  return [...new Set((result.attachments ?? [])
    .filter(item => item.path && keep.has(item.name))
    .map(item => `${item.name}: ${relative(item.path)}`))]
}

/**
 * 把 Playwright 的 JSON 报告（底座配置的 json reporter）归集成：按项目统计 + 失败 / 跳过清单。
 * 报告缺失或结构不对时返回空结构，不抛错。
 *   - spec.line 是从 1 起的行号，与 Playwright 列表输出里的「文件:行:列」一致；
 *   - 没执行的用例（依赖项目有失败、同文件 serial 组的前序用例失败）在报告里 status 也是 skipped，
 *     但没有运行记录——用 ran 区分，别和真正的跳过混在一起。
 *   - 跳过项带 reason（说明）、kind（fixme / skip）与 ran；算本项目的隔离、底座自带的隔离还是本轮未纳入，
 *     由 classifySkip 按「说明 + 用例所在文件」判（分级与附录第 5 节都按它的结论走）。
 *   - stats（Playwright 的起止与总时长）与 actualWorkers（config.metadata 里它实际用上的 worker 数）
 *     原样带出，供耗时构成用。
 *   - projectTiming 按项目累计每条结果的耗时与起止（重试也计入；duration > 0 才算执行耗时；
 *     起止取结果的 startTime 的最早 / 最晚，缺 startTime 的结果不参与起止），供耗时构成按项目拆。
 */
export function summarizeResults(report, { rootDir } = {}) {
  const out = { stats: null, actualWorkers: null, total: 0, projects: {}, projectTiming: {}, failures: [], skipped: [] }
  if (!report || typeof report !== 'object' || !Array.isArray(report.suites)) return out
  out.stats = report.stats ?? null
  out.actualWorkers = report.config?.metadata?.actualWorkers ?? null
  const toPosix = value => String(value).split(path.sep).join('/')
  const relative = value => {
    if (!rootDir || !path.isAbsolute(value)) return toPosix(value)
    const inside = path.relative(rootDir, value)
    return inside && !inside.startsWith('..') ? toPosix(inside) : toPosix(value)
  }
  const walk = (suite, inheritedFile) => {
    const file = suite.file || inheritedFile || ''
    for (const spec of suite.specs ?? []) {
      for (const testCase of spec.tests ?? []) {
        out.total += 1
        const project = testCase.projectName ?? '（未知项目）'
        const entry = (out.projects[project] ??= { passed: 0, failed: 0, skipped: 0, flaky: 0 })
        const item = {
          id: extractTestId(spec.title),
          title: spec.title,
          project,
          location: `${file}:${spec.line ?? '?'}`,
        }
        const timingEntry = (out.projectTiming[project] ??= { durationMs: 0, executed: 0, firstStart: null, lastEnd: null })
        for (const run of testCase.results ?? []) {
          const runMs = typeof run.duration === 'number' && run.duration > 0 ? run.duration : 0
          if (runMs > 0) { timingEntry.durationMs += runMs; timingEntry.executed += 1 }
          const started = Date.parse(run.startTime ?? '')
          if (Number.isFinite(started)) {
            if (timingEntry.firstStart === null || started < timingEntry.firstStart) timingEntry.firstStart = started
            const ended = started + runMs
            if (timingEntry.lastEnd === null || ended > timingEntry.lastEnd) timingEntry.lastEnd = ended
          }
        }
        const result = lastResultOf(testCase)
        if (testCase.status === 'expected') entry.passed += 1
        else if (testCase.status === 'unexpected') {
          entry.failed += 1
          const at = result?.errorLocation
          out.failures.push({
            ...item,
            error: firstErrorOf(result),
            at: at?.file ? `${toPosix(at.file)}:${at.line ?? '?'}` : '',
            duration: result?.duration ?? null,
            artifacts: artifactsOf(result, relative),
          })
        } else if (testCase.status === 'flaky') entry.flaky += 1
        else {
          entry.skipped += 1
          out.skipped.push({ ...item, reason: skipReasonOf(testCase), kind: skipKindOf(testCase), ran: (testCase.results ?? []).length > 0 })
        }
      }
    }
    for (const child of suite.suites ?? []) walk(child, file)
  }
  for (const suite of report.suites) walk(suite, '')
  return out
}

/**
 * 从 Python 通道（run_all.py）的输出里取退出码行「[run_all] 退出码：N」——
 * 与 TS 底座的「[test:isolated] Playwright 退出码：N」同一约定。
 */
export function parsePythonRunOutput(text) {
  const plain = stripAnsi(text)
  const exit = plain.match(/\[run_all\] 退出码：(-?\d+)/)
  return { exitCode: exit ? Number(exit[1]) : null }
}

/**
 * Python 通道的结果归集：把 reports/findings.json（results + findings + state）与 reports/plan.json
 * （本轮声明的阶段与模块）归集成与 TS 通道 summarizeResults 相同的结构。「项目」一维对应「阶段」。
 *   - 未执行 = 声明了但没有任何结果的「模块」（按模块计——一个模块可含多条用例）；结果缺 module
 *     字段（旧骨架生成的套件）时算不出，notRunModules 为空并在调用方标注「未知」。
 *   - at 取 traceback 的最后一帧（离抛出点最近），artifacts 取结果里记录的失败截图。
 */
export function summarizePythonResults(findings, plan, { rootDir } = {}) {
  const out = { stats: null, total: 0, projects: {}, failures: [], skipped: [], notRunModules: [], moduleKnown: true }
  const results = Array.isArray(findings?.results) ? findings.results : []
  const stages = Array.isArray(plan?.stages) ? plan.stages : []
  const toPosix = value => String(value).split(path.sep).join('/')
  const relative = value => {
    if (!rootDir || !path.isAbsolute(value)) return toPosix(value)
    const inside = path.relative(rootDir, value)
    return inside && !inside.startsWith('..') ? toPosix(inside) : toPosix(value)
  }
  const lastFrameOf = error => {
    const frames = [...String(error ?? '').matchAll(/File "([^"]+)", line (\d+)/g)]
    const last = frames.at(-1)
    return last ? `${relative(last[1])}:${last[2]}` : ''
  }
  const moduleCount = {}
  for (const rec of results) {
    out.total += 1
    const project = rec?.stage_name ?? '（未知阶段）'
    const entry = (out.projects[project] ??= { passed: 0, failed: 0, skipped: 0, flaky: 0 })
    if (rec?.status === 'pass') {
      entry.passed += 1
    } else {
      entry.failed += 1
      out.failures.push({
        id: rec?.id ?? null,
        title: rec?.name ?? '（没有用例名）',
        project,
        location: rec?.module ?? '',
        error: String(rec?.error ?? '').split('\n')[0] || '（结果里没有错误信息）',
        at: lastFrameOf(rec?.error),
        duration: rec?.duration ?? null,
        artifacts: Array.isArray(rec?.artifacts) ? rec.artifacts : [],
      })
    }
    if (typeof rec?.module === 'string' && rec.module !== '') moduleCount[rec.module] = (moduleCount[rec.module] ?? 0) + 1
    else out.moduleKnown = false
  }
  if (stages.length > 0 && out.moduleKnown) {
    for (const stage of stages) {
      for (const module of stage.modules ?? []) {
        if (!moduleCount[module]) out.notRunModules.push(`${stage.stage_name ?? ''} ${module}`.trim())
      }
    }
  }
  return out
}

/** 项目根下的 compose 文件（找不到返回 null） */
export function findComposeFile(root) {
  for (const name of ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']) {
    const file = path.join(root, name)
    if (fs.existsSync(file)) return file
  }
  return null
}

/**
 * Python 通道的解释器探测：--python 指定 > 套件目录的 .venv > PATH 上的 python / python3 / py -3。
 * 以「--version 能成功退出」为准；全部失败返回 null。
 */
export async function resolvePythonInterpreter(suiteDir, custom = '', run = capture) {
  const candidates = []
  if (custom) candidates.push([custom])
  else {
    const venvPython = process.platform === 'win32'
      ? path.join(suiteDir, '.venv', 'Scripts', 'python.exe')
      : path.join(suiteDir, '.venv', 'bin', 'python')
    candidates.push([venvPython], ['python'], ['python3'], ['py', '-3'])
  }
  for (const argv of candidates) {
    const probe = await run(argv[0], [...argv.slice(1), '--version'], 10000)
    if (probe.ok) return { command: argv[0], args: argv.slice(1), version: probe.stdout || probe.stderr || '' }
  }
  return null
}

/**
 * 自动风险分级——只看客观结果，归因之后由报告人按 report-format.md 调整：
 *   P0 阻断：有失败
 *   P1 高：没有失败，但有未执行或没写原因的跳过
 *   P2 中：只有带说明的跳过（本项目隔离中的产品缺陷）
 *   P3 低：全部按预期通过
 *   未分级：这一轮没跑到测试（notRun），或退出码异常（abnormalExit——不是 0/1，说明环境或
 *   用法出了问题，哪怕有一份结果文件也不可信，两通道同判），全是 0 不等于通过
 * baseIsolated（底座自带的隔离）与 scopedSkips（本轮没纳入的专用档 / 运行时分支）不参与定级：
 * 前者是框架已登记的已知缺陷（Admin 模板 0.0.81 的底座没有——此前登记的缺陷都已修复转正；框架日后登记新缺陷时才有，项目修不了），后者本轮范围本来就不含——
 * 都只在理由里交代条数，报告里单列。
 */
export function classifyRisk({ notRun = false, abnormalExit = false, failures = 0, didNotRun = 0, unexplainedSkips = 0, explainedSkips = 0, baseIsolated = 0, scopedSkips = 0 } = {}) {
  if (notRun) return { level: '—', label: '未分级', reason: '这一轮没有跑到测试，没有可分级的结果；处理环境问题后重新起一轮' }
  if (abnormalExit) return { level: '—', label: '未分级', reason: '退出码不是 0/1（环境或用法错误），本轮结果不可信：先看日志定位为什么异常退出，处理后再起一轮' }
  if (failures > 0) return { level: 'P0', label: '阻断', reason: `有 ${failures} 条失败，归因并处理之前不能交付` }
  const unclear = didNotRun + unexplainedSkips
  if (unclear > 0) {
    return { level: 'P1', label: '高', reason: `有 ${unclear} 条没有执行或没写原因的跳过，覆盖面不完整` }
  }
  if (explainedSkips > 0) return { level: 'P2', label: '中', reason: `有 ${explainedSkips} 条用例处于隔离，对应的产品缺陷待修` }
  const aside = []
  if (baseIsolated > 0) aside.push(`${baseIsolated} 条底座自带的隔离（框架已登记的缺陷，见附录第 5 节）`)
  if (scopedSkips > 0) aside.push(`${scopedSkips} 条本轮未纳入的用例（专用档 / 运行时分支）`)
  return { level: 'P3', label: '低', reason: aside.length > 0 ? `全部按预期通过；另有${aside.join('、')}，不计入分级` : '全部按预期通过' }
}

const cell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

/** 毫秒 → 人读时长（保留一位小数）：不足 1 分钟写「12.3 秒」，否则「1 分 24.7 秒」；缺值、负值、非数都返回 null */
function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null
  let minutes = Math.floor(ms / 60_000)
  let seconds = Number(((ms - minutes * 60_000) / 1000).toFixed(1))
  if (seconds >= 60) { minutes += 1; seconds = 0 }
  return `${minutes > 0 ? `${minutes} 分 ` : ''}${seconds.toFixed(1)} 秒`
}

/**
 * 这一轮的耗时构成（毫秒；算不出的项为 null——没有可用的 JSON 报告、缺起止时间都这样）：
 *   totalMs         整轮：编排器起进程到日志最后一次写入
 *   envSetupMs      起环境：起进程到 Playwright 开始跑（JSON 报告的 stats.startTime）
 *   playwrightMs    Playwright 运行段（stats.duration，含 globalSetup / globalTeardown）
 *   teardownMs      收尾：Playwright 结束到日志最后一次写入
 *   actualWorkers   实际用上的 worker 数：Playwright 取全局 worker 数与可并行的用例组数两者的较小值，
 *                   小子集会小于配置值
 *   projects        按项目的耗时拆分（TS 通道有 JSON 报告时才有内容；按 durationMs 降序）：
 *                   executed 该项目执行过的结果数（重试也算）、durationMs 用例耗时合计、
 *                   share 占各项目合计的比例（合计为 0 时 null；各项目相加是 100%）、
 *                   startOffsetMs / endOffsetMs 该项目最早开始 / 最晚结束相对运行段起点的偏移
 *                   （各项目并行跑，区间可重叠；缺 startTime 的项目为 null）
 * 一轮慢在哪先看这里。整轮远大于 Playwright 运行段，时间花在起环境 / 收尾上——那是模板底座的事
 * （tool-upgrade），不在本技能里改底座。Python 套件不记录分段耗时，只有整轮（projects 为空数组）。
 */
export function timingsOf({ run, stats, actualWorkers, projectTiming } = {}) {
  const startedAt = Date.parse(run?.startedAt)
  const finishedAt = Date.parse(run?.finishedAt)
  const testStartedAt = Date.parse(stats?.startTime)
  const playwrightMs = typeof stats?.duration === 'number' && stats.duration >= 0 ? stats.duration : null
  const span = (from, to) => (Number.isFinite(from) && Number.isFinite(to) && to >= from ? to - from : null)
  const testEndedAt = Number.isFinite(testStartedAt) && playwrightMs !== null ? testStartedAt + playwrightMs : NaN
  const entries = Object.entries(projectTiming ?? {})
  const sumMs = entries.reduce((sum, [, entry]) => sum + entry.durationMs, 0)
  const projects = entries
    .map(([project, entry]) => ({
      project,
      executed: entry.executed,
      durationMs: entry.durationMs,
      share: sumMs > 0 ? entry.durationMs / sumMs : null,
      startOffsetMs: Number.isFinite(testStartedAt) && Number.isFinite(entry.firstStart) ? entry.firstStart - testStartedAt : null,
      endOffsetMs: Number.isFinite(testStartedAt) && Number.isFinite(entry.lastEnd) ? entry.lastEnd - testStartedAt : null,
    }))
    .sort((a, b) => b.durationMs - a.durationMs)
  return {
    totalMs: span(startedAt, finishedAt),
    envSetupMs: span(startedAt, testStartedAt),
    playwrightMs,
    teardownMs: span(testEndedAt, finishedAt),
    actualWorkers: Number.isInteger(actualWorkers) && actualWorkers > 0 ? actualWorkers : null,
    projects,
  }
}

/** 结果附录（Markdown）：只陈述结果，归因与结论由报告人写在正式报告里。channel 决定表头与环境节。
 * timings 可传入（writeReport 算好给 report 的输出用同一份）；不传时由 run 与 results.stats 现算。
 * preflight 是 extractPreflight 的结果（writeReport 从 status 带出）：有机器卫生行 / 预检失败块时写进环境表 */
export function renderResultsMarkdown({ run, output, results, risk, meta, channel = 'ts', timings, preflight } = {}) {
  const { summary, envExitCode } = output
  const verdict = judgeVerdict({ envExitCode, summary })
  const verdictText = { green: '全绿', amber: '有跳过或偶发', red: '有失败或有未执行', error: '环境未正常收尾' }[verdict]
  const byDimension = channel === 'python' ? '阶段' : '项目'
  const timing = timings ?? timingsOf({ run, stats: results.stats, actualWorkers: results.actualWorkers, projectTiming: results.projectTiming })
  const duration = value => formatDuration(value) ?? '—'
  const lines = []
  lines.push(`# E2E 结果附录 — ${run.runId}`)
  lines.push('')
  lines.push('> 由 flow-test 的 e2e-orchestrator.mjs 生成，只陈述结果；归因与结论见正式报告。')
  lines.push('')
  lines.push('## 1 概览')
  lines.push('')
  lines.push('| 项 | 值 |')
  lines.push('| --- | --- |')
  lines.push(`| 结论 | ${verdictText} |`)
  lines.push(`| 运行参数 | \`${cell((run.args ?? []).join(' ') || '（全量）')}\` |`)
  lines.push(`| 开始 | ${run.startedAt} |`)
  if (run.finishedAt) lines.push(`| 结束 | ${run.finishedAt} |`)
  // 没有任何测试结果时这组 0 容易被读成「没有失败」
  const counts = `${summary.passed} / ${summary.failed} / ${summary.skipped} / ${summary.flaky} / ${summary.didNotRun}`
  const noResults = Object.keys(results.projects).length === 0 && Object.values(summary).every(count => count === 0)
  lines.push(`| 通过 / 失败 / 跳过 / 偶发 / 未执行 | ${noResults ? `${counts}（这一轮没有测试结果，这组 0 不表示通过）` : counts} |`)
  lines.push(`| 退出码 | ${envExitCode ?? '（输出里没有，环境可能在预检阶段就失败了）'} |`)
  lines.push(`| 自动风险分级 | ${risk.level} ${risk.label} — ${cell(risk.reason)} |`)
  if (channel === 'python') {
    lines.push(`| 耗时构成 | 整轮 ${duration(timing.totalMs)}（Python 套件不记录分段耗时） |`)
  } else if (timing.playwrightMs === null) {
    lines.push(`| 耗时构成 | 整轮 ${duration(timing.totalMs)}（没有可用的 JSON 报告，分不出耗时） |`)
  } else {
    lines.push(`| 耗时构成 | 整轮 ${duration(timing.totalMs)}：起环境 ${duration(timing.envSetupMs)} / Playwright 运行段 ${duration(timing.playwrightMs)} / 收尾 ${duration(timing.teardownMs)} |`)
    lines.push(`| 实际 worker 数 | ${timing.actualWorkers ?? '（报告里没有）'} |`)
  }
  lines.push('')
  lines.push('## 2 环境')
  lines.push('')
  lines.push('| 项 | 值 |')
  lines.push('| --- | --- |')
  if (channel === 'python') {
    lines.push(`| 通道 | Python 套件（run_all.py 分阶段调度） |`)
    lines.push(`| 解释器 | ${cell(meta?.interpreter ?? '（未记录）')} |`)
    lines.push(`| compose | ${cell(meta?.compose ? `${meta.compose.file}（${meta.compose.startedByRun ? `本轮起了 ${meta.compose.startedServices.join('、')}` : '目标服务已在跑，未接管'}）` : '（未使用）')} |`)
    lines.push(`| 操作系统 / Node（编排器） | ${cell(meta?.os)} / ${cell(meta?.node)} |`)
  } else if (meta) {
    const templates = Object.entries(meta.templates ?? {})
      .filter(([, version]) => version)
      .map(([name, version]) => `${name} ${version}`)
      .join('，') || '（无）'
    // 远程轮的被测目标模式在下面单独写（带平台地址），这里不重复
    if (run.mode !== 'remote') lines.push(`| 被测目标模式 | ${meta.mode === 'project' ? '项目（模板生成的项目）' : meta.mode === 'reference' ? '参考实现（框架仓）' : meta.mode ?? '（未知）'} |`)
    lines.push(`| 模板版本 | ${cell(templates)} |`)
    if (typeof meta.mpRuntime === 'string') lines.push(`| 小程序运行时 | ${cell(meta.mpRuntime)} |`)
    lines.push(`| 操作系统 / Node | ${cell(meta.os)} / ${cell(meta.node)} |`)
    lines.push(`| 未纳入本次运行 | ${cell((meta.excluded ?? []).join('、') || '（无）')} |`)
  } else {
    lines.push('| 运行元数据 | 这一轮没有写出 meta.json（环境没走到 Playwright，或底座版本不带这一项） |')
  }
  // 远程目标轮（run.json 的 remoteTarget，start 时就定了）：写明平台地址与「部署后冒烟」定位，不含口令
  if (channel !== 'python' && run.mode === 'remote') {
    const target = run.remoteTarget ?? {}
    lines.push(`| 被测目标模式 | 远程目标（非隔离）——已部署的测试平台，部署后冒烟；不替代本地全量回归 |`)
    lines.push(`| 平台地址 | 后端 ${cell(target.backendUrl)}；管理后台 ${cell(target.webUrl)} |`)
    lines.push(`| 管理员 | ${cell(target.adminUser ?? 'admin')}（只试登一次，不回退种子口令、不改密） |`)
  }
  // 底座机器卫生预检的行（detect / start 借底座的模块带出来；被拦的说明见下一行）。老底座没有这一步，日志里也就没有这些行
  if (channel !== 'python') {
    const hygiene = preflight?.hygieneLines ?? []
    const failure = preflight?.failureLines ?? []
    if (hygiene.length > 0) lines.push(`| 预检 · 机器卫生 | ${cell(hygiene.join(' / '))} |`)
    if (failure.length > 0) lines.push(`| 预检失败 | ${cell(failure.join(' / '))} |`)
    if (hygiene.length === 0 && failure.length === 0) lines.push('| 预检 · 机器卫生 | 底座没带机器卫生预检，或本轮日志里没有它的行 |')
  }
  // 多项目并行的一轮：隔离身份在 start 时就定了（run.json 的 isolation），report 不重新探测项目
  if (channel !== 'python' && run.isolation) {
    const { isolation } = run
    const portsText = (isolation.ports ?? []).map(entry => `${entry.name} ${entry.port}`).join(' / ')
    const dataText = isolation.manualExternal
      ? `数据层：手工外部模式${isolation.dbName ? `，测试库 ${isolation.dbName}` : ''}${isolation.redisPrefix ? `，Redis 前缀 ${isolation.redisPrefix}` : ''}`
      : `测试库 ${isolation.dbName}；Redis 前缀 ${isolation.redisPrefix}`
    lines.push(`| 测试环境隔离 | 槽位 ${isolation.slot}${isolation.moved ? '（本轮由别的槽位换过来）' : ''}；${portsText}；${dataText} |`)
  }
  lines.push('')
  lines.push(`## 3 按${byDimension}`)
  lines.push('')
  // TS 通道按项目拆耗时：timing.projects 由 timingsOf 算好（share 合计 100%；起止相对运行段起点，并行项目可重叠）。
  // Python 通道不记录分段耗时，表保持原样
  const timingByProject = new Map((channel === 'ts' ? timing.projects : []).map(entry => [entry.project, entry]))
  const timingCells = name => {
    const entry = timingByProject.get(name)
    if (!entry) return '- | - | -'
    const share = entry.share === null ? '—' : `${Math.round(entry.share * 1000) / 10}%`
    const span = entry.startOffsetMs === null || entry.endOffsetMs === null
      ? '—'
      : `${duration(entry.startOffsetMs)} ~ ${duration(entry.endOffsetMs)}`
    return `${duration(entry.durationMs)} | ${share} | ${span}`
  }
  if (channel === 'ts') {
    lines.push(`| ${byDimension} | 通过 | 失败 | 跳过 | 偶发 | 用例耗时 | 占比 | 起止（相对运行段） |`)
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |')
  } else {
    lines.push(`| ${byDimension} | 通过 | 失败 | 跳过 | 偶发 |`)
    lines.push('| --- | ---: | ---: | ---: | ---: |')
  }
  const projects = Object.entries(results.projects)
  if (projects.length === 0) {
    lines.push(channel === 'ts'
      ? '| （没有可用的 JSON 报告） | - | - | - | - | - | - | - |'
      : `| （没有可用的结果） | - | - | - | - |`)
  }
  for (const [name, entry] of projects) {
    lines.push(channel === 'ts'
      ? `| ${cell(name)} | ${entry.passed} | ${entry.failed} | ${entry.skipped} | ${entry.flaky} | ${timingCells(name)} |`
      : `| ${cell(name)} | ${entry.passed} | ${entry.failed} | ${entry.skipped} | ${entry.flaky} |`)
  }
  lines.push('')
  lines.push('## 4 失败明细')
  lines.push('')
  lines.push('| 编号 | 用例 | 项目 | 位置 | 出错处 | 首行错误 | 现场 |')
  lines.push('| --- | --- | --- | --- | --- | --- | --- |')
  if (results.failures.length === 0) lines.push('| - | （无） | | | | | |')
  for (const item of results.failures) {
    const field = value => cell(value) || '-'
    lines.push(`| ${field(item.id)} | ${cell(item.title)} | ${cell(item.project)} | ${cell(item.location)} | ${field(item.at)} | ${cell(item.error)} | ${field((item.artifacts ?? []).join('；'))} |`)
  }
  lines.push('')
  lines.push('## 5 跳过与未执行')
  lines.push('')
  lines.push('| 编号 | 用例 | 项目 | 说明 |')
  lines.push('| --- | --- | --- | --- |')
  const notRun = results.skipped.filter(item => !item.ran).length
  if (results.skipped.length === 0 && summary.didNotRun === 0 && (results.notRunModules ?? []).length === 0) lines.push('| - | （无） | | |')
  // 底座自带的隔离与本轮未纳入的用例加标签：它们不是本轮查出的隔离，分级不计，报告里单列（见 classifySkip）
  const SKIP_TAGS = { base: '底座自带的隔离', scoped: '本轮未纳入' }
  for (const item of results.skipped) {
    const note = item.reason || (item.ran
      ? '没有写原因的跳过：test.skip() 没带说明，按规范应写明原因或改成 test.fixme(原因, 日期, 缺陷编号)'
      : '未执行（没有运行记录）：多半是依赖项目有失败导致整个项目没跑，或同文件 serial 组里前序用例失败')
    const tag = SKIP_TAGS[classifySkip(item)]
    lines.push(`| ${cell(item.id ?? '-')} | ${cell(item.title)} | ${cell(item.project)} | ${tag ? `【${tag}】${cell(note)}` : cell(note)} |`)
  }
  // 「JSON 报告里没有对应条目」是 Playwright 报告（TS 通道）的形态；Python 通道未执行已按模块逐条列出
  if (channel !== 'python' && summary.didNotRun > notRun) {
    lines.push(`| - | 另有 ${summary.didNotRun - notRun} 条未执行（JSON 报告里没有对应条目） | | Playwright 汇总为 did not run |`)
  }
  for (const module of results.notRunModules ?? []) {
    lines.push(`| - | ${cell(module)} | | 声明了但没有任何结果（按模块计）：这一轮没跑到它 |`)
  }
  const skipCounts = countSkips(results.skipped)
  if (skipCounts.base > 0) {
    lines.push('')
    lines.push(`底座自带的隔离 ${skipCounts.base} 条：框架已登记的已知缺陷（编号 D 系列，记在 \`e2e/README.md\`「产品缺陷记录」），随模板下发、每轮都在——不是本轮查出的，项目不改框架用例，不修、不解除、不往 \`e2e/business/README.md\` 登记；不计入分级，报告里单列交代。`)
  }
  if (skipCounts.scoped > 0) {
    lines.push('')
    lines.push(`本轮未纳入 ${skipCounts.scoped} 条：没带 \`--with-service\` 时只在微服务里才成立的用例、H5 运行时下仅微信的用例——要测就带 \`--with-service\` 或用微信运行时另跑一轮；不计入分级，报告「范围与环境」的「没纳入本轮的」里写明。`)
  }
  lines.push('')
  return lines.join('\n')
}

/** 解析命令行参数；Playwright 自己的参数放在 -- 之后原样透传 */
export function parseArgs(argv) {
  const [command, ...rest] = argv
  const options = {
    command: command ?? '',
    envSub: '',
    projectRoot: '',
    grep: [],
    project: [],
    workers: null,
    withService: false,
    force: false,
    runId: '',
    timeoutSec: 5400,
    intervalSec: 15,
    passthrough: [],
    pgHost: '', pgPort: '', pgUser: '', pgPassword: '', pgDb: '',
    redisHost: '', redisPort: '', redisPassword: '', redisDb: '',
    stage: null,
    only: '',
    compose: false,
    composeService: '',
    env: [],
    python: '',
    notes: '',
    remoteTarget: false,
    remoteCredentials: '',
  }
  if (!COMMANDS.includes(options.command)) {
    throw new Error(`缺少或无法识别的子命令「${options.command}」。\n${USAGE}`)
  }
  if (options.command === 'env') {
    // 子命令 external 允许在任意位置（env <项目根> external … 或 env external <项目根> … 都收）
    const subIndex = rest.indexOf('external')
    if (subIndex === -1) {
      throw new Error(`env 的子命令是 external：node e2e-orchestrator.mjs env <项目根> external --pg-host … --redis-host …\n${USAGE}`)
    }
    rest.splice(subIndex, 1)
    options.envSub = 'external'
  }
  let passthrough = false
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]
    if (passthrough) {
      // 两种写法都拦：透传之后它们会原样到达底座（底座的 run-isolated 认 --mp-runtime=<值>），绕过下面的三条校验
      if (arg === '--mp-runtime' || arg.startsWith('--mp-runtime=')) {
        throw new Error('--mp-runtime 是编排器的选项，要放在 -- 之前：-- 之后原样透传给 Playwright，它会当成自己的参数。正确写法：start <项目根> --mp-runtime wechat -- <playwright 参数>。')
      }
      options.passthrough.push(arg)
      continue
    }
    if (arg === '--') {
      passthrough = true
      continue
    }
    if (arg === '--with-service') {
      options.withService = true
      continue
    }
    if (arg === '--compose') {
      options.compose = true
      continue
    }
    if (arg === '--force') {
      options.force = true
      continue
    }
    // 远程目标只属于 start / detect（两个子命令之外的在 parseRemoteOptions 里拦）
    if (arg === '--remote-target') {
      options.remoteTarget = true
      continue
    }
    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=')
      const flag = equals === -1 ? arg : arg.slice(0, equals)
      const read = () => {
        if (equals !== -1) return arg.slice(equals + 1)
        const next = rest[i + 1]
        if (next === undefined || next.startsWith('--')) throw new Error(`${flag} 后面要跟一个值。\n${USAGE}`)
        i += 1
        return next
      }
      if (flag === '--grep') options.grep.push(read())
      else if (flag === '--mp-runtime' && equals === -1) {
        // 只认「选项 + 值」两段写法（--mp-runtime=wechat 是底座脚本的形态，编排器不认）
        const value = read()
        if (value !== 'wechat' && value !== 'h5') {
          throw new Error(`--mp-runtime 只认 wechat 或 h5（不给就由底座按 auto 判定），收到的是「${value}」。`)
        }
        options.mpRuntime = value
      }
      else if (flag === '--project') options.project.push(read())
      else if (flag === '--run-id') options.runId = read()
      else if (flag === '--pg-host') options.pgHost = read()
      else if (flag === '--pg-port') options.pgPort = read()
      else if (flag === '--pg-user') options.pgUser = read()
      else if (flag === '--pg-password') options.pgPassword = read()
      else if (flag === '--pg-db') options.pgDb = read()
      else if (flag === '--redis-host') options.redisHost = read()
      else if (flag === '--redis-port') options.redisPort = read()
      else if (flag === '--redis-password') options.redisPassword = read()
      else if (flag === '--redis-db') options.redisDb = read()
      else if (flag === '--stage') {
        const value = Number(read())
        if (!Number.isInteger(value) || value <= 0) throw new Error(`--stage 要是正整数（从第几个阶段开始），收到的是「${rest[i]}」。\n${USAGE}`)
        options.stage = value
      } else if (flag === '--only') options.only = read()
      else if (flag === '--compose-service') options.composeService = read()
      else if (flag === '--env') options.env.push(read())
      else if (flag === '--python') options.python = read()
      else if (flag === '--notes') options.notes = read()
      else if (flag === '--remote-credentials') options.remoteCredentials = read()
      else if (flag === '--workers' || flag === '--timeout' || flag === '--interval') {
        const value = Number(read())
        if (!Number.isFinite(value) || value <= 0) throw new Error(`${flag} 要跟一个正数，收到的是「${rest[i]}」。\n${USAGE}`)
        if (flag === '--workers') options.workers = Math.trunc(value)
        else if (flag === '--timeout') options.timeoutSec = value
        else options.intervalSec = value
      } else throw new Error(`无法识别的参数「${arg}」。Playwright 自己的参数放在 -- 之后。\n${USAGE}`)
      continue
    }
    if (!options.projectRoot) {
      options.projectRoot = arg
      continue
    }
    throw new Error(`多出来一个位置参数「${arg}」：只接受一个 <项目根>。\n${USAGE}`)
  }
  if (!options.projectRoot) throw new Error(`缺少 <项目根>：指向 dotnet new thirdnet-admin 生成的项目根目录。\n${USAGE}`)
  if (options.notes && options.command !== 'coverage') {
    throw new Error(`--notes 只属于 coverage 子命令（指到一份沿用上一轮判定的 coverage-notes.json），收到它的子命令是「${options.command}」。\n${USAGE}`)
  }
  // 轮次在后台跑、没有人盯着：交互式的调试方式挂上就永远不结束
  const interactive = options.passthrough.filter(arg => arg === '--debug' || arg === '--ui')
  if (interactive.length > 0) {
    throw new Error(`后台轮次不能带 ${interactive.join(' / ')}（它们要人盯着调试界面，挂上就不会结束）。要保留现场用 -- --trace on，失败用例自带截图、录像与页面快照。`)
  }
  validateRemoteOptions(options)
  return options
}

/**
 * 远程目标的选项约束（纯函数，供单测）：只属于 start / detect；远程档是底座的独立配置
 * （单工程 remote、不起本地环境），与本地轮的子集 / 运行时 / 数据层选项互斥，同用就说不清跑的是哪一份。
 * --env 是 Python 通道的选项，不能拿来传远程凭据（口令会留在命令行与进程清单里）。
 */
export function validateRemoteOptions(options) {
  if (options.remoteCredentials && !options.remoteTarget) {
    throw new Error(`--remote-credentials 要和 --remote-target 一起用（远程目标的凭据文件）。收到它的子命令是「${options.command}」。`)
  }
  if (!options.remoteTarget) return
  if (options.command !== 'start' && options.command !== 'detect') {
    throw new Error(`--remote-target 只属于 start / detect（远程目标由 start 起一轮、detect 探测平台），收到它的子命令是「${options.command}」。wait / report / coverage / cleanup 按轮次自动识别远程轮，不用带它。`)
  }
  const conflicts = []
  if (options.compose || options.composeService) conflicts.push('--compose / --compose-service')
  if (options.mpRuntime) conflicts.push('--mp-runtime')
  if (options.withService) conflicts.push('--with-service')
  if (options.stage != null || options.only || (options.env?.length > 0) || options.python) conflicts.push('--stage / --only / --env / --python')
  if (conflicts.length > 0) {
    throw new Error(`--remote-target 与 ${conflicts.join('、')} 不能同用：远程目标不起本地环境、不跑小程序、不连微服务，凭据经 --remote-credentials 文件或进程环境变量给出。`)
  }
  const badProjects = (options.project ?? []).filter(name => name !== REMOTE.project)
  if (badProjects.length > 0) {
    throw new Error(`远程档只有一个工程「${REMOTE.project}」，--project 收到的是「${badProjects.join('、')}」（admin / minigram / *-config 是本地全量的工程名）。要只跑几条用 --grep。`)
  }
  const configArg = (options.passthrough ?? []).find(arg => arg === '--config' || arg.startsWith('--config='))
  if (configArg) {
    throw new Error(`远程目标不能带 --config：底座固定用 playwright.remote.config.ts（只放行 @remote 用例），换配置会越过只读档的保证。要只跑几条用 --grep 或 -- -g "<编号>"。`)
  }
}

/**
 * deploy 子命令的参数（导出，供单测）：只认 <项目根> 与 --mp-runtime 两段写法。
 * 与 start 的取值不同：缺省 wechat（一键部署默认打在产品的最终形态上），auto 也按 wechat 处理——
 * 部署给人工测试，没装开发者工具要显式选 h5，不悄悄降级。
 */
export function parseDeployArgs(argv) {
  const [command, ...rest] = argv
  if (command !== 'deploy') {
    throw new Error(`parseDeployArgs 只处理 deploy 子命令，收到的是「${command ?? ''}」。\n${USAGE}`)
  }
  let root = ''
  let mpRuntime
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]
    if (arg === '--mp-runtime') {
      const value = rest[i + 1]
      if (value === undefined || value.startsWith('--')) throw new Error(`--mp-runtime 后面要跟一个值（wechat / h5 / auto）。\n${USAGE}`)
      i += 1
      mpRuntime = value
      continue
    }
    if (arg.startsWith('--')) {
      throw new Error(`deploy 不认参数「${arg}」：只接受 <项目根> 与 --mp-runtime <wechat|h5|auto>。--grep / --project / Playwright 参数属于 start。\n${USAGE}`)
    }
    if (!root) {
      root = arg
      continue
    }
    throw new Error(`多出来一个位置参数「${arg}」：只接受一个 <项目根>。\n${USAGE}`)
  }
  if (!root) throw new Error(`缺少 <项目根>：指向 Admin 解决方案根（e2e/ 所在目录）。\n${USAGE}`)
  if (mpRuntime === undefined || mpRuntime === 'auto') mpRuntime = 'wechat'
  if (mpRuntime !== 'wechat' && mpRuntime !== 'h5') {
    throw new Error(`--mp-runtime 只认 wechat 或 h5（auto 按微信处理），收到的是「${mpRuntime}」。\n${USAGE}`)
  }
  return { root, mpRuntime }
}

/** 组装交给底座环境脚本的参数（run-isolated 之后的部分）。--mp-runtime 是底座契约旗标，放在最前、第一个 -- 之前
 * 远程轮（options.remoteTarget）只带子集与并发：远程档是独立配置，没有 --mp-runtime / --with-service / --project 这些本地轮的选项 */
export function buildBaseArgs(options) {
  const args = []
  if (options.mpRuntime) args.push(`--mp-runtime=${options.mpRuntime}`)
  if (options.grep.length > 0) args.push(`--grep=${options.grep.join('|')}`)
  if (!options.remoteTarget) for (const project of options.project) args.push(`--project=${project}`)
  if (options.workers) args.push(`--workers=${options.workers}`)
  if (options.withService && !options.remoteTarget) args.push('--with-service')
  return [...args, ...options.passthrough]
}

/**
 * infra 子命令的参数（导出，供单测）：动作缺省 status，只认 status / up / down；
 * --purge 只属于 down（连数据卷一起删），别的动作带上就报错。
 */
export function parseInfraArgs(argv) {
  const [command, ...rest] = argv
  if (command !== 'infra') {
    throw new Error(`parseInfraArgs 只处理 infra 子命令，收到的是「${command ?? ''}」。\n${USAGE}`)
  }
  let action = ''
  let purge = false
  for (const arg of rest) {
    if (arg === '--purge') {
      purge = true
      continue
    }
    if (arg.startsWith('--')) {
      throw new Error(`infra 不认参数「${arg}」：只接受动作 status | up | down，以及 down 的 --purge。\n${USAGE}`)
    }
    if (!action) {
      action = arg
      continue
    }
    throw new Error(`多出来一个位置参数「${arg}」：infra 只接一个动作（status | up | down）。\n${USAGE}`)
  }
  action ||= 'status'
  if (!['status', 'up', 'down'].includes(action)) {
    throw new Error(`infra 的动作只认 status / up / down，收到的是「${action}」。\n${USAGE}`)
  }
  if (purge && action !== 'down') {
    throw new Error(`--purge 只属于 infra down（连数据卷一起删）：infra ${action} 不认它。\n${USAGE}`)
  }
  return { command: 'infra', action, purge }
}

// ----------------------------------------------------------------------------
// 文件与进程
// ----------------------------------------------------------------------------

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** 文件的修改时间（毫秒）；不存在或读不到返回 null */
function fileMtime(file) {
  try {
    return fs.statSync(file).mtimeMs
  } catch {
    return null
  }
}

export function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/** 日志多久没有新内容了（毫秒）；读不到按「很久」算 */
function logAgeMs(logFile) {
  try {
    return Date.now() - fs.statSync(logFile).mtimeMs
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

/** 进程号比这一轮起得晚多少毫秒以上，就认定是被复用了 */
const PID_REUSE_TOLERANCE_MS = 1000

const bornAtCache = new Map()

/**
 * 进程的创建时间（毫秒时间戳），查不到返回 null。只用来防进程号被复用，所以调用方在查不到时照旧只看进程号。
 * Windows 上问一次 PowerShell 约 0.3 秒，同一个进程号在一次调用里只问一次。
 */
export function processStartedAt(pid) {
  if (bornAtCache.has(pid)) return bornAtCache.get(pid)
  let text = ''
  if (process.platform === 'win32') {
    const out = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `try { (Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o') } catch {}`],
    { encoding: 'utf8', timeout: 10_000, windowsHide: true })
    if (out.status === 0) text = out.stdout.trim()
  } else {
    // ps 的 lstart 是本地时间，形如「Sun Dec 14 08:02:25 2026」
    const out = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 10_000 })
    if (out.status === 0) text = out.stdout.trim()
  }
  const bornAt = text ? Date.parse(text) : NaN
  const value = Number.isFinite(bornAt) ? bornAt : null
  bornAtCache.set(pid, value)
  return value
}

/**
 * 一轮是否还在跑。进程还在就算在跑——环境脚本打印退出码之后还要收尾（关服务、销毁容器），
 * 这段时间不能开下一轮。两道防线防进程号被复用：
 *   - 退出码已经打印、且日志超过 90 秒没有新内容，就按已结束处理（Python 通道认 [run_all] 的退出码行）；
 *   - 占着这个进程号的进程比这一轮起得晚，它就不是这一轮的。预检就失败的轮次日志里没有退出码那一行，
 *     只靠上一条防不住：进程号被分给别的进程之后，它会被当成「一直在跑」，cleanup 清不掉、start 只能带 --force。
 */
export function isRunAlive(run, { bornAt = processStartedAt } = {}) {
  if (!isAlive(run.pid)) return false
  const exitSeen = (run.channel ?? 'ts') === 'python'
    ? parsePythonRunOutput(readOutput(run)).exitCode !== null
    : parseRunOutput(readOutput(run)).envExitCode !== null
  if (exitSeen && logAgeMs(run.logFile) > 90_000) return false
  const started = bornAt(run.pid)
  return started === null || started - Date.parse(run.startedAt) <= PID_REUSE_TOLERANCE_MS
}

/**
 * 底座的运行元数据与 JSON 报告都在固定路径上，每一轮覆盖上一轮的。共享的那份得写在这一轮的起止之间才算这一轮的：
 * 早于开始的是上一轮留下的，晚于结束的是之后哪一轮写的，两头都要卡。
 */
function isWithinRun(sharedFile, run, finishedAt) {
  const mtime = fileMtime(sharedFile)
  return mtime !== null
    && mtime >= Date.parse(run.startedAt) - 2000
    && (finishedAt === null || mtime <= Date.parse(finishedAt) + 2000)
}

/**
 * 这一轮的运行元数据或 JSON 报告。共享的那份还属于这一轮时，顺手在轮次目录里留一份副本——之后别的轮次跑过，
 * 再给这一轮补 report，用的就是副本，不会拿到别人的。共享的不属于这一轮、又没有副本（这一轮结束后没人来看过它，
 * 或它根本没跑到 Playwright）返回 null。
 */
function readRunFile(paths, run, sharedFile, name, finishedAt) {
  if (!isWithinRun(sharedFile, run, finishedAt)) return readJson(path.join(paths.runsDir, run.runId, name))
  const archived = path.join(paths.runsDir, run.runId, name)
  if (!fs.existsSync(archived)) {
    try {
      fs.copyFileSync(sharedFile, archived)
    } catch {
      // 副本没留成不影响这一次读
    }
  }
  return readJson(sharedFile)
}

/**
 * 结束一轮的后台进程连同它的子进程（预热用的无头浏览器、已经在跑的 Playwright）。Windows 用 taskkill /T；
 * 类 Unix 上底座进程是 detached 派生的、自成进程组，先给整组发 SIGTERM，不是组长再只发给它自己。
 * 返回是否确认结束。
 */
export function killRunTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    return result.status === 0
  }
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, 'SIGTERM')
      return true
    } catch {
      // 不是进程组（或组已不在）就只发给它自己
    }
  }
  return false
}

/**
 * 本轮的 web 日志正文：只取最后一个「启动 web」头之后的内容。头的时间早于这一轮开始（上一轮留下的——
 * 底座每轮起环境时把上一轮的改名成 web.prev.log，改名失败时本轮会接着往旧文件里追加）、没有头行或文件不存在，都返回 null。
 */
function currentWebLog(readFile, paths, run) {
  let text
  try {
    text = stripAnsi(readFile(path.join(paths.runtimeDir, 'logs', 'web.log')))
  } catch {
    return null
  }
  // 闸读的是正在写的活日志：末尾没有换行的最后一行可能只写了一半，不参与判断
  const body = text.endsWith('\n') ? text : text.slice(0, text.lastIndexOf('\n') + 1)
  const head = [...body.matchAll(WEB_LOG_HEADER)].at(-1)
  if (!head) return null
  const startedAt = Date.parse(run.startedAt)
  if (!Number.isFinite(startedAt) || Date.parse(head[1]) < startedAt - 5000) return null
  return body.slice(head.index)
}

/**
 * web 入口闸（只在 wait 的轮询里调用）：环境阶段里管理后台的开发服务器日志出现转译错误，就判这一轮在环境阶段失败——
 * 把失败块追加进本轮的 output.log，再结束本轮的进程树；之后 collectStatus 见进程已结束、又没有退出码行，判 error，
 * 失败块由 extractPreflight 置顶带出。底座的就绪探测只看 GET / 返回 200、预热失败只警告不抛，入口模块图坏了它照样报就绪，
 * 随后整轮界面用例超时白跑——这道闸把那种轮次拦在环境阶段。
 * 只在环境阶段生效：output.log 里出现「[test:isolated] 第 2 步」（测试开始）或退出码行之后不再管，免得把跑了一半的轮次杀掉。
 * 失败块已经写过（上次轮询没结束掉进程）时只再试一次结束，不重复追加。读不到日志、头行对不上一律不动，不挡一轮。
 * @returns {Promise<boolean>} 是否触发
 */
export async function enforceWebGate(paths, run, {
  readFile = file => fs.readFileSync(file, 'utf8'),
  appendFile = (file, text) => fs.appendFileSync(file, text),
  kill = killRunTree,
} = {}) {
  if ((run.channel ?? 'ts') !== 'ts') return false
  // 远程轮不起本地管理后台，没有 web 日志可看
  if (run.mode === 'remote') return false
  let output
  try {
    output = stripAnsi(readFile(run.logFile))
  } catch {
    return false
  }
  if (/\[test:isolated\] (?:第 2 步|Playwright 退出码)/.test(output)) return false
  if (WEB_GATE_WRITTEN.test(output)) {
    endRun(run, kill)
    return true
  }
  const log = currentWebLog(readFile, paths, run)
  const errors = log === null ? [] : webTransformErrors(log)
  if (errors.length === 0) return false
  appendFile(run.logFile, `\n${webGateFailureLines(errors, { pid: run.pid, killed: endRun(run, kill) }).join('\n')}\n`)
  return true
}

/** 结束本轮的进程树；结束不了或结束时报错都按没结束处理（失败块会带上手动结束的办法，不挡 wait） */
function endRun(run, kill) {
  try {
    return kill(run.pid) === true
  } catch {
    return false
  }
}

/** 由环境脚本的退出码与 Playwright 汇总得出结论 */
export function judgeVerdict({ envExitCode, summary }) {
  if (envExitCode === null || (envExitCode !== 0 && envExitCode !== 1)) return 'error'
  if (summary.failed > 0 || summary.didNotRun > 0) return 'red'
  if (summary.skipped > 0 || summary.flaky > 0) return 'amber'
  return envExitCode === 0 ? 'green' : 'red'
}

export const VERDICT_NOTE = {
  green: '全绿',
  amber: '没有失败，但有跳过或偶发',
  red: '有失败或有未执行',
  error: '环境没有正常收尾（预检、起环境或清理阶段失败），看日志尾部',
}

function portInUse(port) {
  return new Promise(resolve => {
    const socket = net.connect({ port, host: '127.0.0.1' })
    socket.setTimeout(600)
    socket.on('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.on('timeout', () => {
      socket.destroy()
      resolve(false)
    })
    socket.on('error', () => resolve(false))
  })
}

/** 跑一条探测命令并收集输出；超时或不存在都返回 ok=false，不抛错。cwd 是子进程的工作目录（探测底座脚本时用） */
function capture(command, args, timeoutMs = 8000, cwd = undefined) {
  return new Promise(resolve => {
    let done = false
    const finish = value => {
      if (done) return
      done = true
      resolve(value)
    }
    let child
    try {
      child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      return finish({ ok: false, stdout: '', stderr: String(error?.message ?? error) })
    }
    const timer = setTimeout(() => {
      child.kill()
      finish({ ok: false, stdout: '', stderr: `超过 ${timeoutMs} 毫秒没有返回` })
    }, timeoutMs)
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => {
      stdout += chunk
    })
    child.stderr.on('data', chunk => {
      stderr += chunk
    })
    child.on('error', error => {
      clearTimeout(timer)
      finish({ ok: false, stdout, stderr: String(error?.message ?? error) })
    })
    child.on('close', code => {
      clearTimeout(timer)
      finish({ ok: code === 0, code, stdout: stdout.trim(), stderr: stderr.trim() })
    })
  })
}

/**
 * 借用底座的机器卫生模块探测一次（detect / start 共用；只对 TS 通道调用）。
 * 底座没有 env/lib/machine-hygiene.mjs、导出对不上、超时或读不到进程清单时返回 { skipped: true, reason }——
 * 绝不抛错、绝不挡一轮：编排器这边只是旁路信息，底座自己 up 预检里的机器卫生才是权威的。
 * 实现：起一个子进程 import 底座模块（probeMachine + assessMachine，只看不动），stdout 打一行 JSON。
 */
export async function probeMachineHygiene(e2eDir, { capture: captureImpl = capture, timeoutMs = 60_000 } = {}) {
  const moduleFile = path.join(e2eDir, 'env', 'lib', 'machine-hygiene.mjs')
  if (!fs.existsSync(moduleFile)) {
    return { skipped: true, reason: '底座没有机器卫生预检（env/lib/machine-hygiene.mjs 不存在，多半是未升级的老底座）' }
  }
  const script = [
    "const { pathToFileURL } = require('node:url')",
    'import(pathToFileURL(process.argv[1]).href)',
    '  .then(async mod => {',
    "    if (typeof mod.probeMachine !== 'function' || typeof mod.assessMachine !== 'function') {",
    "      console.log(JSON.stringify({ skipped: true, reason: '底座机器卫生模块没有 probeMachine / assessMachine 导出' }))",
    '      return',
    '    }',
    '    const machine = await mod.probeMachine()',
    '    if (machine === null) {',
    "      console.log(JSON.stringify({ skipped: true, reason: '读不到进程清单，机器卫生这项跳过' }))",
    '      return',
    '    }',
    '    const verdict = mod.assessMachine({ ...machine, suiteDir: process.argv[2] })',
    "    console.log(JSON.stringify({ skipped: false, loadHigh: verdict.loadHigh, busyRatio: machine.busyRatio, stray: verdict.stray, lines: verdict.lines, message: verdict.message }))",
    '  })',
    '  .catch(error => {',
    "    console.log(JSON.stringify({ skipped: true, reason: '机器卫生探测失败：' + String((error && error.message) ?? error) }))",
    '  })',
  ].join('\n')
  const probed = await captureImpl(process.execPath, ['-e', script, moduleFile, e2eDir], timeoutMs)
  try {
    return JSON.parse(probed.stdout)
  } catch {
    return { skipped: true, reason: `机器卫生探测输出不是约定的 JSON（${probed.stderr || probed.stdout || '空输出'}）` }
  }
}

/**
 * 底座 --list 收集的用例条数（全量 start 前现算，给提示用；失败返回 null，不挡一轮）。
 * 直接调 e2e/ 里自带的 @playwright/test CLI——npx 会拖 npm 的启动开销；--list 只收集不执行。
 */
export async function countPlaywrightTests(e2eDir, { capture: captureImpl = capture, timeoutMs = 30_000 } = {}) {
  const cli = path.join(e2eDir, 'node_modules', '@playwright', 'test', 'cli.js')
  if (!fs.existsSync(cli)) return null
  const probed = await captureImpl(process.execPath, [cli, 'test', '--list'], timeoutMs, e2eDir)
  const hit = stripAnsi(probed.stdout).match(/Total:\s*(\d+)\s+tests?/)
  return hit ? Number(hit[1]) : null
}

/**
 * 本项目上一轮跑完的全量（从编排器的轮次归档里取，纯只读）：整轮耗时与运行时，供 start 的全量提示引用。
 * 只认「真的跑完了」的 TS 轮次——run.json 在、日志文件在、args 不带 --grep / --project / --with-service；
 * 优先挑与当前模板版本相同的一轮，没有再看最近跑完的全量。取不到返回 null（提示里就不写耗时）。
 */
export function lastFullRun(e2eDir, templateVersion = null, { readJson: readJsonImpl = readJson } = {}) {
  const runsDir = path.join(e2eDir, '.e2e-runtime', 'orchestrator')
  const isFullArgs = args => (args ?? []).every(arg => !/^--grep/.test(String(arg)) && !/^--project/.test(String(arg)))
    && !(args ?? []).includes('--with-service')
  const candidates = []
  for (const run of listRuns(runsDir)) {
    if ((run.channel ?? 'ts') !== 'ts' || !isFullArgs(run.args)) continue
    const logStat = fs.statSync(run.logFile, { throwIfNoEntry: false })
    const startedAt = Date.parse(run.startedAt)
    if (!logStat || !Number.isFinite(startedAt)) continue
    const totalMs = logStat.mtimeMs - startedAt
    if (!(totalMs > 0)) continue
    const meta = readJsonImpl(path.join(runsDir, run.runId, 'meta.json'))
    candidates.push({ runId: run.runId, startedAt, totalMs, mpRuntime: meta?.mpRuntime ?? null, templateVersion: meta?.templates?.admin ?? null })
  }
  if (candidates.length === 0) return null
  const ordered = candidates.sort((a, b) => b.startedAt - a.startedAt)
  return (templateVersion && ordered.find(entry => entry.templateVersion === templateVersion)) ?? ordered[0]
}

function listSpecs(dir, base = dir, found = []) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return found
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) listSpecs(path.join(dir, entry.name), base, found)
    } else if (entry.name.endsWith('.spec.ts')) {
      found.push(path.relative(base, path.join(dir, entry.name)).split(path.sep).join('/'))
    }
  }
  return found
}

function countPythonTests(dir, depth = 0, found = 0) {
  if (depth > 4) return found
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return found
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (['.venv', 'venv', 'node_modules', '__pycache__', '.git', '.svn'].includes(entry.name)) continue
      found = countPythonTests(path.join(dir, entry.name), depth + 1, found)
    } else if (/^test_.*\.py$/.test(entry.name)) found += 1
  }
  return found
}

function findFile(dir, predicate, maxDepth) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    if (!entry.isDirectory() && predicate(entry.name)) return path.join(dir, entry.name)
  }
  if (maxDepth <= 1) return null
  for (const entry of entries) {
    if (!entry.isDirectory() || LAYOUT_SKIP_DIRS.has(entry.name.toLowerCase()) || entry.name.startsWith('.')) continue
    const hit = findFile(path.join(dir, entry.name), predicate, maxDepth - 1)
    if (hit) return hit
  }
  return null
}

function dependsOn(dir, dependency) {
  const pkg = readJson(path.join(dir, 'package.json'))
  return Boolean(pkg?.dependencies?.[dependency] || pkg?.devDependencies?.[dependency])
}

/**
 * 嵌套布局的前端回退（契约，底座 Admin 模板 0.0.72 起同款）：解决方案根生成在项目根的
 * backend/{名称}.Admin/、e2e/ 在这一层时，两个前端按惯例在项目根的 frontend/web、frontend/minigram——
 * 相对解决方案根是上两级。目录存在且 package.json 声明了指定依赖才采用，否则返回 null。
 */
export function nestedFrontendDir(root, name, dependency) {
  const dir = path.resolve(root, '..', '..', 'frontend', name)
  try {
    return fs.existsSync(dir) && fs.statSync(dir).isDirectory() && dependsOn(dir, dependency) ? dir : null
  } catch {
    return null
  }
}

const WECHAT_DEVTOOLS_STATES = new Set([
  'not-installed', 'installed-cli-missing', 'port-closed', 'installed', 'custom',
  'error', 'ok', 'not-logged-in',
])

/** 旧底座/旧文档里的 port-disabled 归并为 port-closed */
function normalizeWechatDevtoolsState(raw) {
  return raw === 'port-disabled' ? 'port-closed' : raw
}

/** detect 阶段的开发者工具提示文案：按状态分级；只有 not-installed 给下载链接，任何状态都不诱导重装 */
function wechatDevtoolsHint(state, { cliPath = null, cliPathHint = null } = {}) {
  const where = cliPathHint || cliPath
  switch (state) {
    case 'not-installed':
      return `没有找到微信开发者工具。请到官方下载页安装：${WECHAT_DEVTOOLS_DOWNLOAD_URL}；安装后打开工具用微信扫码登录，并在「设置 → 安全设置」开启「服务端口」，装好重新 detect 再跑。`
    case 'installed-cli-missing':
      return (cliPath
        ? `已找到微信开发者工具 CLI（${cliPath}），但工具尚未初始化（通常是首次打开工具前）。`
        : `已找到微信开发者工具痕迹${where ? `（${where}）` : ''}，但缺少或尚未初始化 cli.bat（通常是安装后还没打开过工具）。`) +
        '请依次：① 打开微信开发者工具完成首次初始化并扫码登录；② 进入「设置 → 安全设置」开启「服务端口」；③ 重跑 detect。非默认路径可在 e2e/.e2e-runtime/e2e.local.env 配置 E2E_MP_CLI_PATH 指向 cli.bat。'
    case 'port-closed':
      return `已找到微信开发者工具 CLI${cliPath ? `（${cliPath}）` : ''}，但当前检测不到开发者工具的服务端口（工具未打开或服务端口未开启）。请依次：① 打开微信开发者工具；② 进入「设置 → 安全设置」开启「服务端口」；③ 重跑 detect。`
    case 'custom':
      return `正在使用 E2E_MP_CLI_PATH 指定的自定义 CLI${cliPath ? `（${cliPath}）` : ''}，已跳过路径探测。若启动失败，请确认工具已打开并在「设置 → 安全设置」开启「服务端口」，再重跑 detect。`
    case 'installed':
      return `已找到微信开发者工具命令行${cliPath ? `（${cliPath}）` : ''}；登录与服务端口状态由 start / deploy 的完整检测确认。`
    case 'not-logged-in':
      return '微信开发者工具未登录：请打开工具用微信扫码登录，然后重新执行。'
    case 'ok':
      return '微信开发者工具已就绪（已登录、服务端口已开启）。'
    case 'error':
    default:
      return '微信开发者工具探测异常（error ≠ 未安装，多数是首次未启动初始化或自定义路径配置有误）。请先打开工具完成初始化、核对 E2E_MP_CLI_PATH 后重跑 detect；不要按未安装处理。'
  }
}

function truncateForNote(text, max = 260) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (value === '') return ''
  return value.length > max ? `${value.slice(0, max)}…` : value
}

/**
 * 微信运行时的能力与开发者工具状态归并（纯函数，供单测）：
 *   - 项目没有小程序前端 → 不算缺口，不做探测（wechatDevtools 为 null，无 note；能力如实按 feature 报）；
 *   - 底座不带该能力（mp:doctor / deploy 两个脚本缺任何一个，半升级同判）→ mpRuntime: false，提示升级模板；
 *   - quick 探测失败或输出不是底座约定的 JSON → state: error，不猜；notes 明写 error ≠ 未安装；
 *   - 已知状态归一化透传（含旧 port-disabled → port-closed），hint / notes 按状态分级；
 *     只有 not-installed 给 downloadUrl，其余状态为 null。
 */
export function describeMpRuntime({ feature, doctor, minigramDir, probeError = '' } = {}) {
  const notes = []
  if (!minigramDir) {
    return { features: { mpRuntime: Boolean(feature) }, prerequisites: { wechatDevtools: null }, mpRuntime: { requested: 'auto', effective: null }, notes }
  }
  if (!feature) {
    notes.push('底座版本不含微信小程序运行时：升级模板后可用（tool-upgrade），不要手工拷入。没升级之前小程序用例只能在 H5 上跑——先问用户这一轮怎么跑。')
    return { features: { mpRuntime: false }, prerequisites: { wechatDevtools: null }, mpRuntime: { requested: 'auto', effective: null }, notes }
  }
  const devtools = doctor?.devtools
  const usable = Boolean(
    devtools && typeof devtools.state === 'string'
    && doctor.mpRuntime && typeof doctor.mpRuntime.requested === 'string',
  )
  if (!usable) {
    const detail = truncateForNote(probeError)
    notes.push(`无法读取底座的 mp-doctor 输出（命令失败或输出不是约定 JSON）${detail ? `：${detail}` : ''}。微信开发者工具状态未知——error ≠ 未安装，多数是首次未启动初始化或自定义路径配置有误。不影响 H5 运行时的常规一轮；要用微信时先打开工具完成初始化、核对 E2E_MP_CLI_PATH 后重跑 detect，不要按未安装处理。`)
    return {
      features: { mpRuntime: true },
      prerequisites: {
        wechatDevtools: {
          state: 'error',
          cliPath: null,
          cliPathHint: null,
          hint: wechatDevtoolsHint('error'),
          downloadUrl: null,
        },
      },
      mpRuntime: { requested: 'auto', effective: null },
      notes,
    }
  }

  const rawState = devtools.state
  const normalizedState = normalizeWechatDevtoolsState(rawState)
  const state = WECHAT_DEVTOOLS_STATES.has(normalizedState) ? normalizedState : 'error'
  const cliPath = devtools.cliPath ?? null
  const cliPathHint = devtools.cliPathHint ?? null
  const where = cliPathHint || cliPath

  if (!WECHAT_DEVTOOLS_STATES.has(normalizedState)) {
    notes.push(`底座的 mp-doctor 返回了未识别的开发者工具状态「${rawState}」：按 error 处理——error ≠ 未安装，多数是首次未启动初始化或自定义路径配置有误。先打开工具完成初始化、核对 E2E_MP_CLI_PATH 后重跑 detect，不要按未安装处理。`)
  } else if (state === 'not-installed' && doctor.mpRuntime.requested !== 'h5') {
    // 只有真未安装才让用户选「安装工具」还是「本轮用 H5」；本地配置指定 h5 视作长期确认，不再问
    notes.push('微信开发者工具未安装：小程序工程默认跑微信运行时，不会悄悄退到 H5——先问用户：按 references/wechat-devtools.md 引导安装（装好重新 detect 再跑），还是这一轮改用 --mp-runtime h5（用户主动提出或确认后）。用 H5 跑的轮次，报告的『范围与环境』要写明运行时，并把『未在产品的最终形态上验证小程序界面』记进缺口。')
  } else if (state === 'installed-cli-missing') {
    notes.push(`微信开发者工具${cliPath ? `已找到 CLI（${cliPath}）但工具尚未初始化` : `已找到活动痕迹${where ? `（${where}）` : ''}，但缺少或尚未初始化 cli.bat`}：不是未安装，不要按未安装引导处理。请按 references/wechat-devtools.md 分步处理：打开工具完成初始化 → 设置 → 安全设置 → 开启服务端口 → 重跑 detect；非默认路径可把 cli.bat 的完整路径写进 e2e/.e2e-runtime/e2e.local.env 的 E2E_MP_CLI_PATH。`)
  } else if (state === 'port-closed') {
    notes.push(`微信开发者工具 CLI 在${where ? `（${where}）` : ''}，但当前检测不到服务端口（工具未打开或服务端口未开启）：不是未安装。请按 references/wechat-devtools.md 分步处理：打开工具 → 设置 → 安全设置 → 开启服务端口 → 重跑 detect。`)
  } else if (state === 'custom') {
    notes.push(`已按 E2E_MP_CLI_PATH 使用自定义微信开发者工具 CLI${where ? `（${where}）` : ''}，已跳过路径探测。`)
  } else if (state === 'error') {
    const detail = truncateForNote([probeError, devtools.detail].filter(Boolean).join('；'))
    notes.push(`微信开发者工具探测异常（error ≠ 未安装，多数是首次未启动初始化或自定义路径配置有误）${detail ? `：${detail}` : ''}。先打开工具完成初始化、核对 E2E_MP_CLI_PATH 后重跑 detect，不要按未安装处理。`)
  }

  return {
    features: { mpRuntime: true },
    prerequisites: {
      wechatDevtools: {
        state,
        cliPath,
        cliPathHint,
        hint: wechatDevtoolsHint(state, { cliPath, cliPathHint }),
        downloadUrl: state === 'not-installed' ? (devtools.downloadUrl || WECHAT_DEVTOOLS_DOWNLOAD_URL) : null,
      },
    },
    mpRuntime: { requested: doctor.mpRuntime.requested, effective: doctor.mpRuntime.effective ?? null },
    notes,
  }
}

/**
 * Docker 不可用时的阻断文案，按三种情况区分（capture 的返回能区分它们）：
 *   not-installed —— spawn 报 ENOENT，docker 命令根本不存在；
 *   daemon-down   —— 命令存在但 docker version 非零退出（守护进程没启动 / 权限 / context 不对）；
 *   timeout       —— 探测超时（Docker 可能正在启动）。
 * 返回 { state, message }；docker 正常或外部模式跳过了探测时返回 null。
 */
export function describeDockerProblem(docker) {
  if (!docker || docker.ok || docker.skipped) return null
  const stderr = String(docker.stderr ?? '')
  const stdout = String(docker.stdout ?? '')
  if (/ENOENT/.test(stderr)) {
    return {
      state: 'not-installed',
      message: `没有安装 Docker（${stderr}）。底座用一次性容器起 PostgreSQL 与 Redis：Windows / macOS 安装 Docker Desktop（Windows 需先启用 WSL2），Linux 安装 Docker Engine 并带上 compose 插件。装不了或不想装，也可以改用外部测试组件：给编排器 env external 提供 PostgreSQL 与 Redis 的地址（详见技能的 references/environment.md）。`,
    }
  }
  if (/没有返回/.test(stderr)) {
    return {
      state: 'timeout',
      message: `docker 命令探测超时（${stderr}）：Docker 可能正在启动，或宿主机负载很高。确认 Docker 正常运行后重跑 detect。`,
    }
  }
  return {
    state: 'daemon-down',
    message: `Docker 已安装但守护进程没有响应（${stderr || stdout || 'docker version 非零退出'}）。请先启动 Docker Desktop（Windows / macOS）或系统 docker 服务（Linux），再重跑 detect。`,
  }
}

/**
 * 外部模式配置的完整性检查（detect 阶段提前拦；底座要到 env:up 才拒绝，那时排查更绕）。
 * 底座的规则：设置了任一 E2E_PG_HOST / E2E_REDIS_HOST 就整体进入外部模式——所以只给一组时，
 * 缺的那组会落回本机默认地址（127.0.0.1:55432 / 56379），连不上还不好归因，必须两组都给。
 */
export function externalModeProblem(localEnv = {}) {
  const problems = []
  const pgHost = localEnv.E2E_PG_HOST
  const redisHost = localEnv.E2E_REDIS_HOST
  if (!pgHost && !redisHost) return problems
  if (!pgHost) problems.push('只配置了 E2E_REDIS_HOST，没有 E2E_PG_HOST：底座只要见到一个 HOST 就整体进入外部模式，缺的这组会落回本机默认地址 127.0.0.1:55432 导致连不上。用 env external 把两组一起写进 e2e.local.env。')
  if (!redisHost) problems.push('只配置了 E2E_PG_HOST，没有 E2E_REDIS_HOST：底座只要见到一个 HOST 就整体进入外部模式，缺的这组会落回本机默认地址 127.0.0.1:56379 导致连不上。用 env external 把两组一起写进 e2e.local.env。')
  if (localEnv.E2E_PG_DB && !isTestDatabaseName(localEnv.E2E_PG_DB)) {
    problems.push(`E2E_PG_DB 是「${localEnv.E2E_PG_DB}」：测试库只能是 thirdnet_e2e 或受控的派生名 thirdnet_e2e_<后缀>（小写字母 / 数字 / 下划线，以字母或数字开头），配置成别的库会被底座的防呆红线拒绝启动。`)
  }
  if (localEnv.E2E_REDIS_DB !== undefined && localEnv.E2E_REDIS_DB !== '') {
    const redisDb = Number(localEnv.E2E_REDIS_DB)
    if (!Number.isInteger(redisDb) || redisDb < 0 || redisDb > 15) {
      problems.push(`E2E_REDIS_DB 是「${localEnv.E2E_REDIS_DB}」：Redis 逻辑库号必须是 0–15 的整数。`)
    }
  }
  if (pgHost || redisHost) {
    for (const [key, value] of Object.entries(localEnv)) {
      if (!/_PORT$/.test(key) || value === undefined || value === '') continue
      const port = Number(value)
      if (!Number.isInteger(port) || port <= 0 || port >= 65536) {
        problems.push(`${key} 是「${value}」：端口必须是 1–65535 的整数。`)
      }
    }
  }
  return problems
}

/**
 * 进程环境里的 E2E_* 覆盖本地文件（底座的优先级是「本地文件 < 进程环境」，编排器原先只读文件，
 * shell 里 export 过变量时探测结果会与底座实际行为不一致）。空字符串不算设置。
 */
export function overlayProcessEnv(localEnv, procEnv = process.env) {
  const out = { ...localEnv }
  for (const [key, value] of Object.entries(procEnv ?? {})) {
    if (key.startsWith('E2E_') && value) out[key] = value
  }
  return out
}

/** 密码打码：只留首尾各 2 个字符，短的整个打掉 */
function maskValue(value) {
  const text = String(value ?? '')
  return text.length <= 4 ? '***' : `${text.slice(0, 2)}***${text.slice(-2)}`
}

const EXTERNAL_ENV_ORDER = [
  'E2E_PG_HOST', 'E2E_PG_PORT', 'E2E_PG_USER', 'E2E_PG_PASSWORD', 'E2E_PG_DB',
  'E2E_REDIS_HOST', 'E2E_REDIS_PORT', 'E2E_REDIS_PASSWORD', 'E2E_REDIS_DB', 'E2E_REDIS_KEY_PREFIX',
]

/**
 * 生成 e2e.local.env 的文件内容（新建文件时用）：注释头 + 给定的键，键按固定顺序排。
 * 只包含 values 里出现的键——没有给的键不写（外部模式靠 HOST 的存在与否判定，缺省值由底座兜）。
 */
export function renderLocalEnv(values, { now = new Date() } = {}) {
  const pad = n => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  const lines = [
    '# e2e/.e2e-runtime/e2e.local.env —— 外部模式的测试组件配置（由 flow-test 的编排器 env external 写入）',
    `# 写入时间：${stamp}`,
    '# 设置了 E2E_PG_HOST 或 E2E_REDIS_HOST 即为外部模式（两组必须都给，缺的那组会落回本机默认地址）。',
    '# 每次起环境都会清空配置的测试库（thirdnet_e2e 或受控的派生名 thirdnet_e2e_<后缀>）与 E2E_REDIS_KEY_PREFIX 前缀范围内的 Redis 数据。',
    '# 回到 docker 模式：删除本文件（或删掉 E2E_PG_HOST / E2E_REDIS_HOST 两行）后重跑 detect；',
    '#   若项目里有编排器生成的 .e2e-runtime/e2e.isolated.env，也要一并删除——它的优先级更低，但只要还在就仍是外部模式。',
    '# 凭据只放测试专用的——本文件被 .gitignore 忽略，不会入库，但会出现在执行命令的会话记录里。',
  ]
  for (const key of EXTERNAL_ENV_ORDER) {
    if (values[key] !== undefined && values[key] !== '') lines.push(`${key}=${values[key]}`)
  }
  for (const [key, value] of Object.entries(values)) {
    if (!EXTERNAL_ENV_ORDER.includes(key) && value !== undefined && value !== '') lines.push(`${key}=${value}`)
  }
  return `${lines.join('\n')}\n`
}

/**
 * 往现有 e2e.local.env 的行里合并给定的键（--force 时用）：同名键替换值、注释与其它行原样保留、
 * 新键追加在末尾。返回新行数组；写回由调用方负责。
 */
export function mergeLocalEnvLines(lines, values) {
  const pending = { ...values }
  const out = lines.map(line => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) return line
    const equals = trimmed.indexOf('=')
    if (equals <= 0) return line
    const key = trimmed.slice(0, equals).trim()
    if (!(key in pending)) return line
    const value = pending[key]
    delete pending[key]
    return `${key}=${value}`
  })
  for (const key of EXTERNAL_ENV_ORDER) {
    if (key in pending && pending[key] !== undefined && pending[key] !== '') {
      out.push(`${key}=${pending[key]}`)
      delete pending[key]
    }
  }
  for (const [key, value] of Object.entries(pending)) {
    if (value !== undefined && value !== '') out.push(`${key}=${value}`)
  }
  return out
}

/**
 * env external 的值校验（纯函数，供单测）：必填项齐全、值里没有换行、不带首尾空白与引号、
 * 端口 / 库号是合法整数。返回 { values, masked }；有问题时抛中文错误。
 */
export function buildExternalValues(options = {}) {
  const missing = []
  if (!options.pgHost) missing.push('--pg-host')
  if (!options.redisHost) missing.push('--redis-host')
  if (missing.length > 0) {
    throw new Error(`缺少必填项：${missing.join('、')}。外部模式必须同时给 PostgreSQL 与 Redis 两组地址——底座只要见到一个 HOST 就整体进入外部模式，缺的那组会落回本机默认地址。`)
  }
  const values = {}
  const put = (key, raw) => {
    if (raw === undefined || raw === null || String(raw) === '') return
    const value = String(raw)
    if (/[\r\n]/.test(value)) throw new Error(`${key} 的值不能包含换行（本文件每行一条 KEY=VALUE）。`)
    if (value !== value.trim()) throw new Error(`${key} 的值不能以空白开头或结尾：底座读取时会 trim，写进去会对不上。`)
    if (/^["']|["']$/.test(value)) throw new Error(`${key} 的值不能以引号开头或结尾：本仓库解析器会脱引号而底座不会，两边会对不上。`)
    values[key] = value
  }
  put('E2E_PG_HOST', options.pgHost)
  put('E2E_PG_PORT', options.pgPort)
  put('E2E_PG_USER', options.pgUser)
  put('E2E_PG_PASSWORD', options.pgPassword)
  put('E2E_REDIS_HOST', options.redisHost)
  put('E2E_REDIS_PORT', options.redisPort)
  put('E2E_REDIS_PASSWORD', options.redisPassword)
  // parseArgs 把没给的选项初始化成空字符串：兜底要用 ||（?? 挡不住 ''，不带 --pg-db 会被当成非法库名拦下）
  values.E2E_PG_DB = options.pgDb || 'thirdnet_e2e'
  // 库名红线与 externalModeProblem 同一条：写入前就拦，别让用户被自己刚写的配置挡在 detect 上
  if (!isTestDatabaseName(values.E2E_PG_DB)) {
    throw new Error(`--pg-db 要是 thirdnet_e2e 或受控的派生名 thirdnet_e2e_<后缀>（小写字母 / 数字 / 下划线，以字母或数字开头），收到的是「${values.E2E_PG_DB}」。配置成别的库会被底座的防呆红线拒绝启动。`)
  }
  values.E2E_REDIS_DB = options.redisDb || '0'
  for (const [key, min, max] of [['E2E_PG_PORT', 1, 65535], ['E2E_REDIS_PORT', 1, 65535], ['E2E_REDIS_DB', 0, 15]]) {
    if (values[key] === undefined || values[key] === '') continue
    const value = Number(values[key])
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(`${key} 要是 ${min}–${max} 的整数，收到的是「${values[key]}」。`)
    }
  }
  const masked = {}
  for (const key of ['E2E_PG_PASSWORD', 'E2E_REDIS_PASSWORD']) {
    if (values[key] !== undefined) masked[key] = maskValue(values[key])
  }
  return { values, masked }
}

/** 远程目标的凭据文件（--remote-credentials）：KEY=VALUE 每行一条，# 开头是注释。只认 REMOTE.order 里的键，别的键报错 */
export function parseRemoteCredentials(text) {
  const values = {}
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const equals = line.indexOf('=')
    if (equals <= 0) throw new Error(`凭据文件里有一行不是 KEY=VALUE：「${line}」。`)
    const key = line.slice(0, equals).trim()
    if (!REMOTE.order.includes(key)) {
      throw new Error(`凭据文件里出现了远程目标不认的键「${key}」。只认 ${REMOTE.order.join(' / ')}；本地外部模式的 E2E_PG_* / E2E_REDIS_* 不属于远程目标。`)
    }
    values[key] = line.slice(equals + 1).trim()
  }
  return values
}

/**
 * 远程目标这一轮生效的配置（纯函数，供单测）：按 e2e.local.env < 凭据文件 < 进程环境变量 合并，
 * 三个必填键缺哪个报哪个，地址必须是 http / https 的绝对地址、不能落在开发端口上，口令与账号名不做换行 / 引号。
 * 返回 { values, masked, remoteTarget }：values 是要写进 e2e.local.env 的键（只含远程键），
 * masked 是口令掩码，remoteTarget 是记进 run.json 与报告的公开信息（不含口令）。
 */
export function buildRemoteValues({ localEnv = {}, credentials = {}, processEnv = {} } = {}) {
  const merged = {}
  for (const key of REMOTE.order) {
    const value = processEnv[key] ?? credentials[key] ?? localEnv[key]
    if (value !== undefined && value !== null && String(value) !== '') merged[key] = String(value)
  }
  const missing = REMOTE.requiredKeys.filter(key => merged[key] === undefined)
  if (missing.length > 0) {
    throw new Error(`远程目标缺必填项：${missing.join('、')}。地址与账号口令经 --remote-credentials 文件或进程环境变量给出（不要写进命令行、不要贴进对话）；文件里每行 KEY=VALUE。`)
  }
  const values = {}
  for (const key of REMOTE.order) {
    if (merged[key] === undefined) continue
    const value = merged[key]
    if (/[\r\n]/.test(value)) throw new Error(`${key} 的值不能包含换行（e2e.local.env 每行一条 KEY=VALUE）。`)
    if (value !== value.trim()) throw new Error(`${key} 的值不能以空白开头或结尾：底座读取时会 trim，写进去会对不上。`)
    if (/^["']|["']$/.test(value)) throw new Error(`${key} 的值不能以引号开头或结尾：本仓库解析器会脱引号而底座不会，两边会对不上。`)
    values[key] = value
  }
  for (const key of ['TEST_BACKEND_URL', 'TEST_WEB_URL']) {
    let url
    try {
      url = new URL(values[key])
    } catch {
      throw new Error(`${key}「${values[key]}」不是合法的地址：远程目标要 http / https 的绝对地址。`)
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error(`${key}「${values[key]}」只认 http / https。`)
    }
    if (REMOTE.devPorts.includes(Number(url.port))) {
      throw new Error(`${key}「${values[key]}」指向开发端口（${url.port}）：那连的是共享开发库，底座在两种模式下都拒绝。远程目标只能指已部署的测试平台。`)
    }
  }
  if (!values.TEST_ADMIN_USER) values.TEST_ADMIN_USER = 'admin'
  const masked = { TEST_ADMIN_PASSWORD: maskValue(values.TEST_ADMIN_PASSWORD) }
  const remoteTarget = {
    backendUrl: values.TEST_BACKEND_URL,
    webUrl: values.TEST_WEB_URL,
    adminUser: values.TEST_ADMIN_USER,
    ...(values.TEST_AUTH_CLIENT_ID ? { authClientId: values.TEST_AUTH_CLIENT_ID } : {}),
  }
  return { values, masked, remoteTarget }
}

/** 凭据文件在 git 仓库里时必须是 ignored 的；返回 { warnings }，没被忽略直接抛错（非 git 仓库只警告） */
export function assertCredentialsIgnored(file) {
  const dir = path.dirname(path.resolve(file))
  const check = spawnSync('git', ['-C', dir, 'check-ignore', '-q', path.resolve(file)], { windowsHide: true })
  if (check.status === 0) return { warnings: [] }
  if (check.status === 1) {
    throw new Error(`凭据文件「${file}」会被 git 跟踪：口令不能放进版本库。移到仓库外，或加进 .gitignore 后重试。`)
  }
  return { warnings: [`凭据文件所在目录不是 git 仓库（check-ignore 不可用）：确认「${file}」不会进版本库后再继续。`] }
}

/**
 * 被测项目根下两层内依赖了指定包的目录（契约里的自动识别规则）；target.json 指定了目录就只认它。
 * 两层内扫不到时回退到解决方案根上两级的 frontend/<nestedName>（嵌套布局，底座 0.0.72 起同款）。
 */
function findFrontendDirs(root, target, key, dependency, nestedName) {
  if (target?.[key]) return dependsOn(path.resolve(root, target[key]), dependency) ? [path.resolve(root, target[key])] : []
  const found = []
  const scan = (dir, depth) => {
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || LAYOUT_SKIP_DIRS.has(entry.name.toLowerCase()) || entry.name.startsWith('.')) continue
      const full = path.join(dir, entry.name)
      if (dependsOn(full, dependency)) found.push(full)
      else if (depth < 2) scan(full, depth + 1)
    }
  }
  scan(root, 1)
  if (found.length === 0 && nestedName) {
    const nested = nestedFrontendDir(root, nestedName, dependency)
    if (nested !== null) found.push(nested)
  }
  return found
}

export function e2ePaths(e2eDir) {
  const runtimeDir = path.join(e2eDir, '.e2e-runtime')
  return {
    e2eDir,
    entry: path.join(e2eDir, 'env', 'e2e-env.mjs'),
    runtimeDir,
    runsDir: path.join(runtimeDir, 'orchestrator'),
    registry: path.join(runtimeDir, 'processes.json'),
    localEnv: path.join(runtimeDir, 'e2e.local.env'),
    // 编排器为多项目并行生成的隔离配置（优先级低于 e2e.local.env，见 e2e-isolation.mjs）
    isolatedEnv: path.join(runtimeDir, 'e2e.isolated.env'),
    results: path.join(e2eDir, 'test-results', 'results.json'),
    htmlReport: path.join(e2eDir, 'playwright-report', 'index.html'),
    meta: path.join(runtimeDir, 'meta', 'meta.json'),
    // 远程目标轮（run.mode === 'remote'）的产物与本地轮分开落、互不覆盖，见 e2ePathsFor
    remoteResults: path.join(e2eDir, ...REMOTE.results.split('/')),
    remoteHtmlReport: path.join(e2eDir, ...REMOTE.htmlReportDir.split('/'), 'index.html'),
    remoteMeta: path.join(runtimeDir, 'meta', REMOTE.metaName),
  }
}

/** 按轮次取产物落点：远程轮读嵌套目录与 meta-remote.json，本地轮与 Python 轮照旧 */
export function resultPathsFor(paths, run) {
  if (run?.mode === 'remote') {
    return { results: paths.remoteResults, htmlReport: paths.remoteHtmlReport, meta: paths.remoteMeta }
  }
  return { results: paths.results, htmlReport: paths.htmlReport, meta: paths.meta }
}

/**
 * 把项目看一遍（只读）：走哪条通道、套件在不在，被测目标是参考实现还是模板生成的项目，布局认不认得，
 * 这一轮会用哪些端口。给的路径是套件目录（e2e/ 或 testing/）本身时，项目根取它的上一级。
 * 通道判据（契约）：e2e/ 有 env/e2e-env.mjs → TS；testing/ 有 run_all.py + config.py → Python。
 */
function inspectProject(projectRoot) {
  const given = path.resolve(projectRoot)
  if (!fs.existsSync(given) || !fs.statSync(given).isDirectory()) {
    throw new Error(`项目根不存在或不是目录：${given}`)
  }
  const tsSuiteGiven = fs.existsSync(path.join(given, 'env', 'e2e-env.mjs'))
  const pySuiteGiven = fs.existsSync(path.join(given, 'run_all.py')) && fs.existsSync(path.join(given, 'config.py'))
  const root = tsSuiteGiven || pySuiteGiven ? path.dirname(given) : given
  let channel = 'none'
  let suiteDir = null
  if (tsSuiteGiven) {
    channel = 'ts'
    suiteDir = given
  } else if (pySuiteGiven) {
    channel = 'python'
    suiteDir = given
  } else if (fs.existsSync(path.join(root, 'e2e', 'env', 'e2e-env.mjs'))) {
    channel = 'ts'
    suiteDir = path.join(root, 'e2e')
  } else if (fs.existsSync(path.join(root, 'testing', 'run_all.py'))) {
    channel = 'python'
    suiteDir = path.join(root, 'testing')
  }
  const paths = e2ePaths(suiteDir ?? path.join(root, 'e2e'))
  const pkg = readJson(path.join(paths.e2eDir, 'package.json'))
  const scripts = pkg?.scripts ?? {}
  const entryExists = fs.existsSync(paths.entry)
  const target = readJson(path.join(paths.e2eDir, 'target.json'))
  const marker = readJson(path.join(root, '.template-version.json'))
  // 被测目标（契约）：从套件向上最多两层找得到参考仓判据文件，测的就是参考实现；否则按模板生成的项目处理
  const referenceMarker = path.join('backend', 'src', 'Admin', 'ThirdNetVibe.Admin.APIService', 'ThirdNetVibe.Admin.APIService.csproj')
  const reference = [root, path.dirname(root)].some(dir => fs.existsSync(path.join(dir, referenceMarker)))
  // 前端布局只对 TS 通道有意义；Python 通道的被测系统地址由用户或 compose 提供
  const show = dirs => (dirs.length === 1 ? path.relative(root, dirs[0]).split(path.sep).join('/') || '.' : null)
  const layout = channel === 'ts'
    ? (() => {
      const webDirs = findFrontendDirs(root, target, 'webDir', WEB_DEPENDENCY, 'web')
      const minigramDirs = findFrontendDirs(root, target, 'minigramDir', MINIGRAM_DEPENDENCY, 'minigram')
      return {
        backend: Boolean(target?.backendCsproj
          ? fs.existsSync(path.resolve(root, target.backendCsproj))
          : findFile(path.join(root, 'Admin'), name => name.endsWith('.Admin.APIService.csproj'), 3)),
        web: show(webDirs),
        webCandidates: webDirs.map(dir => path.relative(root, dir).split(path.sep).join('/')),
        minigram: show(minigramDirs),
        minigramCandidates: minigramDirs.map(dir => path.relative(root, dir).split(path.sep).join('/')),
      }
    })()
    : { backend: null, web: null, minigram: null, webCandidates: [], minigramCandidates: [] }
  const fileEnv = parseLocalEnv(readText(paths.localEnv))
  const isolatedEnv = parseLocalEnv(readText(paths.isolatedEnv))
  const localEnv = overlayProcessEnv(fileEnv)
  const baseCapabilities = readJson(path.join(paths.e2eDir, 'env', 'base-capabilities.json'))
  return {
    root,
    paths,
    channel,
    suiteDir,
    pkg,
    scripts,
    entryExists,
    target,
    mode: reference ? 'reference' : 'project',
    // 完整的 TS 底座 = 入口脚本 + 两个脚本名（契约）；少任何一样都按旧测试代码处理，本技能不迁移
    baseComplete: entryExists && typeof scripts['test:isolated'] === 'string' && typeof scripts['env:down'] === 'string',
    // 微信运行时能力（契约）：mp:doctor 与 deploy 两个脚本都是字符串才算带——半升级（只有一个）按不带处理
    mpFeature: typeof scripts['mp:doctor'] === 'string' && typeof scripts['deploy'] === 'string',
    marker,
    // 三层配置（优先级从低到高）：编排器生成的隔离文件 < e2e.local.env < 进程环境变量。
    // localEnv 保持「文件 + 进程环境」的旧语义；effectiveEnv 才是底座实际会生效的那份
    fileEnv,
    isolatedEnv,
    localEnv,
    effectiveEnv: mergeEffectiveEnv({ isolated: isolatedEnv, local: fileEnv, processEnv: process.env }),
    // 底座能力标记（契约）：env/base-capabilities.json 声明它支持隔离配置与受控派生库名；老底座没有这个文件
    baseCapabilities,
    supportsIsolation: channel === 'ts' && baseCapabilities?.isolatedEnv === true && baseCapabilities?.scopedTestDatabase === true,
    // 远程目标能力（契约，Admin 模板 0.0.89 起）：baseCapabilitiesVersion 2 带 remoteTarget，且有 run-remote 入口脚本
    supportsRemote: channel === 'ts' && baseCapabilities?.remoteTarget === true && typeof scripts['test:remote'] === 'string',
    // 手工外部模式：e2e.local.env / 进程环境里自己给了数据层地址，编排器不再接管数据层
    manualExternal: Boolean(localEnv.E2E_PG_HOST || localEnv.E2E_REDIS_HOST),
    layout,
    python: channel === 'python'
      ? {
        runAll: path.join(suiteDir, 'run_all.py'),
        findings: path.join(suiteDir, 'reports', 'findings.json'),
        plan: path.join(suiteDir, 'reports', 'plan.json'),
      }
      : null,
    composeFile: findComposeFile(root),
  }
}

/** 开跑前就能看出来的布局问题（契约里的自动识别规则），每条都写清怎么指定 */
function describeLayoutProblem(info) {
  const { root, layout } = info
  const problems = []
  if (info.mode === 'project') {
    if (!info.marker) problems.push(`项目根 ${root} 下没有 .template-version.json：底座只认 dotnet new thirdnet-admin 生成的项目。`)
    if (!layout.backend) {
      problems.push(`项目根的 Admin/ 下没找到 *.Admin.APIService.csproj。布局不是模板的标准布局时，在 e2e/target.json 里用 backendCsproj 指定（相对项目根 ${root}）。`)
    }
  }
  if (!layout.web) {
    problems.push(layout.webCandidates.length > 1
      ? `找到多个管理后台前端目录（${layout.webCandidates.join('、')}）。在 e2e/target.json 里用 webDir 指定一个。`
      : `没找到管理后台前端目录（项目根下两层内、或上两级 frontend/web，package.json 依赖 ${WEB_DEPENDENCY} 的目录）。目录名特殊时在 e2e/target.json 里用 webDir 指定。`)
  }
  if (layout.minigramCandidates.length > 1) {
    problems.push(`找到多个小程序前端目录（${layout.minigramCandidates.join('、')}）。在 e2e/target.json 里用 minigramDir 指定一个，或删掉不用的那个。`)
  }
  for (const [label, dirs] of [['管理后台前端', layout.webCandidates], ['小程序前端', layout.minigramCandidates]]) {
    if (dirs.length === 1 && !fs.existsSync(path.join(root, dirs[0], 'node_modules'))) {
      problems.push(`${label}（${dirs[0]}）还没 npm install：开发服务器起不来。先在该目录下执行 npm install。`)
    }
  }
  return problems
}

function listRuns(runsDir) {
  let entries
  try {
    entries = fs.readdirSync(runsDir, { withFileTypes: true })
  } catch {
    return []
  }
  const runs = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const run = readJson(path.join(runsDir, entry.name, 'run.json'))
    if (run) runs.push(run)
  }
  return runs.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)))
}

function readOutput(run) {
  try {
    return fs.readFileSync(run.logFile, 'utf8')
  } catch {
    return ''
  }
}

/**
 * 残留：底座登记过且仍存活的进程、仍被监听的测试端口、仍在跑的编排轮次、底座 compose 项目下仍在运行的容器。
 * 外部模式（库连现成的测试服务器）不查容器；docker 命令本身不可用时容器情况记为「无法确认」。
 * Python 通道只查仍在跑的轮次——端口 / 容器 / 进程登记都是 TS 底座的概念，套件自己的 compose
 * 由 cleanup 按本轮 run.json 的接管记录去停。
 */
export async function findLeftovers(paths, { ports = resolvePorts({}), composeProject = DEFAULT_COMPOSE_PROJECT, external = false, channel = 'ts' } = {}) {
  if (channel === 'python') {
    const running = listRuns(paths.runsDir).filter(run => isRunAlive(run)).map(run => run.runId)
    return { liveProcesses: [], ports: [], runningRuns: running, containers: [], containersUnknown: false, empty: running.length === 0 }
  }
  const registry = readJson(paths.registry)
  const liveProcesses = (Array.isArray(registry) ? registry : [])
    .filter(record => record && isAlive(record.pid))
    .map(record => `${record.name}（PID ${record.pid}）`)
  const inUse = []
  for (const { name, port } of ports) {
    if (await portInUse(port)) inUse.push(`${name} ${port}`)
  }
  const running = listRuns(paths.runsDir).filter(run => isRunAlive(run)).map(run => run.runId)
  const containers = []
  let containersUnknown = false
  if (!external) {
    const listed = await capture('docker', ['ps', '--filter', `label=com.docker.compose.project=${composeProject}`, '--format', '{{.Names}}'], 15000)
    if (listed.ok) containers.push(...listed.stdout.split(/\r?\n/).map(name => name.trim()).filter(Boolean))
    else containersUnknown = true
  }
  return {
    liveProcesses,
    ports: inUse,
    runningRuns: running,
    containers,
    containersUnknown,
    empty: liveProcesses.length === 0 && inUse.length === 0 && running.length === 0 && containers.length === 0,
  }
}

function describeLeftovers(leftovers) {
  const parts = []
  if (leftovers.liveProcesses.length > 0) parts.push(`底座登记的服务进程还活着：${leftovers.liveProcesses.join('、')}`)
  if (leftovers.ports.length > 0) parts.push(`测试端口仍被占用：${leftovers.ports.join('、')}`)
  if (leftovers.runningRuns.length > 0) parts.push(`已有编排轮次在跑：${leftovers.runningRuns.join('、')}`)
  if (leftovers.containers.length > 0) parts.push(`底座的一次性容器还在运行：${leftovers.containers.join('、')}`)
  return parts.join('；')
}

/** 路径比较用的键：解析成绝对路径，Windows 不分大小写、分隔符统一 */
function pathKey(value) {
  const resolved = path.resolve(String(value ?? ''))
  return process.platform === 'win32' ? resolved.toLowerCase().replace(/\\/g, '/') : resolved
}

/**
 * 管理后台工程上还活着的 Vite dev（纯读盘）。Vite 8 的 command-lock 插件给每个 dev / preview / build 在
 * <web>/node_modules/.vite/lock/ 下写一份记录（pid、root、configFile、mode）；同一工程（root + config + mode）
 * 已有一个 dev 在跑时再起一个直接报错退出——底座起的管理后台就是这样停在「启动管理后台」的，不拦要等到就绪超时才暴露
 * （真实项目验证：上一轮残留的 Vite，或使用者自己开着的 npm run dev）。
 * 只认 command=dev、root 是这个目录、进程还活着的记录（进程已退出的 Vite 自己会清）；目录不存在（工程没装依赖、
 * Vite 版本不带这个插件）、文件读坏了都当没有，不挡一轮。
 * @param {string} webDir 管理后台前端目录（绝对路径）
 * @returns {{ pid: number, url: string | null }[]}
 */
export function listViteDevLocks(webDir, { isAlive: alive = isAlive } = {}) {
  let names
  try {
    names = fs.readdirSync(path.join(webDir, 'node_modules', '.vite', 'lock'))
  } catch {
    return []
  }
  const webKey = pathKey(webDir)
  const found = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const record = readJson(path.join(webDir, 'node_modules', '.vite', 'lock', name))
    if (!record || record.command !== 'dev' || !Number.isInteger(record.pid)) continue
    if (pathKey(record.root) !== webKey) continue
    if (!alive(record.pid)) continue
    found.push({ pid: record.pid, url: record.urls?.local?.[0] ?? null })
  }
  return found
}

/** 另一个 Vite dev 占着管理后台工程时的提示：detect 的警告与 start 的拒绝共用 */
function describeViteDevLocks(locks) {
  const who = locks.map(lock => `PID ${lock.pid}${lock.url ? `，${lock.url}` : ''}`).join('、')
  return `管理后台工程有另一个 Vite dev 在跑（${who}）：同一工程同时只能跑一个 Vite dev，起轮会停在「启动管理后台」。上一轮残留的执行 cleanup（会结束它）；你自己开的 dev 服务器自己停掉。`
}

// ----------------------------------------------------------------------------
// detect
// ----------------------------------------------------------------------------

/** 只读探测。返回 JSON 结构；blocking 非空表示不能开跑。
 * deps 可注入（单测）：sharedInfraStatus 换掉对共享基础设施的真实探测，stateDir 换掉机器级状态目录，
 * machineHygiene 换掉底座机器卫生模块的借用探测（不注入且底座没有该模块时静默跳过）；
 * remoteTarget = true 时按远程目标探测（只 GET 探活、不试登；Docker / 隔离 / 共享实例 / 本地起环境前提标「不适用」），
 * remoteProbe 换掉真实探活（单测注入） */
export async function detectProject(projectRoot, { python: customInterpreter = '', sharedInfraStatus: probe = sharedInfraStatus, stateDir: stateDirPath, machineHygiene: hygieneProbe = probeMachineHygiene, remoteTarget: wantRemote = false, remoteProbe = probeRemoteTarget, remoteOptions = {} } = {}) {
  const info = inspectProject(projectRoot)
  const { root, paths, scripts, baseComplete, target, layout, channel } = info
  const blocking = []
  const warnings = []
  const notes = []
  const testingDir = path.join(root, 'testing')
  const pythonTests = fs.existsSync(testingDir) ? countPythonTests(testingDir) : 0

  const specs = fs.existsSync(paths.e2eDir) && channel === 'ts' ? listSpecs(paths.e2eDir) : []
  const frameworkSpecs = specs.filter(file => !file.startsWith('business/')).length
  const businessSpecs = specs.length - frameworkSpecs

  // 远程目标（仅请求时才做；没请求时只在输出里报能力标记）
  const remote = { supported: info.supportsRemote, requested: wantRemote }
  if (wantRemote) {
    if (channel !== 'ts') {
      blocking.push(`--remote-target 只适用于 TS 底座（e2e/）：${channel === 'python' ? 'Python 通道' : '这个项目'}没有远程目标能力。`)
    } else if (!info.supportsRemote) {
      blocking.push('底座版本不支持远程目标（没有 env/base-capabilities.json 的 remoteTarget 标记，或 package.json 没有 test:remote 脚本）：升级模板后可用（tool-upgrade，Admin 模板 0.0.89 起）。')
    } else {
      try {
        // detect 不落盘：只把凭据文件 / 环境变量 / 现有 e2e.local.env 里的远程键读出来校验并探活
        const values = loadRemoteValues({ remoteCredentials: remoteOptions.remoteCredentials ?? '' }, info)
        remote.target = values.remoteTarget
        remote.configured = true
        remote.probe = await remoteProbe(values.remoteTarget)
        if (!remote.probe.ready) {
          blocking.push(...[remote.probe.backend, remote.probe.web].filter(item => !item.ok).map(item => item.detail))
        }
      } catch (error) {
        // 配置不齐 / 格式不对 / 凭据文件没被忽略：detect 阶段就拦下，别等到 start 才报
        blocking.push(error.message)
        remote.configProblem = error.message
      }
    }
  }
  if (channel === 'ts' && !baseComplete && specs.length > 0) {
    blocking.push(
      `e2e/ 目录里有 ${specs.length} 个 spec，但不是完整的测试底座（缺 env/e2e-env.mjs，或 package.json 里没有 test:isolated / env:down 脚本）。` +
        '多半是升级前的旧测试代码：本技能不做迁移，请人工确认后删除或迁移到新底座。',
    )
  }
  if (channel === 'none' && pythonTests > 0) {
    blocking.push(`testing/ 里有 ${pythonTests} 个 test_*.py，但没有本技能骨架的 run_all.py + config.py：编排器跑不了它（不是本技能生成的套件）。用本技能的 Python 通道重新生成，或人工确认目录结构。`)
  }
  if (channel === 'none' && info.marker) {
    blocking.push('这是 ThirdNet 模板生成的项目（有 .template-version.json）但 Admin 解决方案根没有测试底座 e2e/：用 tool-upgrade 升级模板即可获得；不要手工拷入，也不要另建 testing/。')
  } else if (channel === 'none' && pythonTests === 0 && !info.marker) {
    notes.push('没有现成的测试套件：可以用本技能的 Python 通道为这个代码库首次生成一套（落 testing/），生成后再用本编排器执行。')
  }

  // 有效配置 = 隔离文件 < e2e.local.env < 进程环境变量（底座实际生效的那份）。
  // 多项目并行（底座带能力标记、且不是手工外部模式）时数据层走编排器管理的共享基础设施：
  // 本机仍要 Docker，残留检查只看本项目的槽位端口与进程登记，不看容器（共享容器不是谁的残留）
  const effectiveEnv = info.effectiveEnv
  const external = Boolean(effectiveEnv.E2E_PG_HOST || effectiveEnv.E2E_REDIS_HOST)
  // 远程目标不起本地环境：隔离槽位与共享实例都不适用
  const remoteRun = wantRemote && channel === 'ts'
  const sharedInfraMode = channel === 'ts' && info.supportsIsolation && !info.manualExternal && !remoteRun
  const stateRoot = stateDirPath ?? stateDir()
  const projectKey = canonicalPath(paths.e2eDir)
  const claim = listSlotClaims(stateRoot).find(item => item.projectKey === projectKey) ?? null
  const slot = claim?.slot ?? null
  const composeProject = effectiveEnv.E2E_COMPOSE_PROJECT || DEFAULT_COMPOSE_PROJECT
  const ports = resolvePorts(effectiveEnv, { withMinigram: Boolean(layout.minigram), slot })

  const playwrightPkg = readJson(path.join(paths.e2eDir, 'node_modules', '@playwright', 'test', 'package.json'))
  const browsersDir = process.env.PLAYWRIGHT_BROWSERS_PATH
    || (process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'ms-playwright')
      : path.join(os.homedir(), '.cache', 'ms-playwright'))
  const chromiumReady = fs.existsSync(browsersDir)
    && fs.readdirSync(browsersDir).some(name => name.startsWith('chromium-'))

  const nodeMajor = Number(process.versions.node.split('.')[0])
  // 远程目标不起本地环境：不查 Docker 与 .NET，也不起任何本地服务
  const dotnet = remoteRun ? { ok: false, skipped: true, stdout: '', stderr: '远程目标不需要' } : await capture('dotnet', ['--version'])
  // 手工外部模式不需要 Docker（库连现成的测试服务器）；共享基础设施模式仍要本机 Docker
  const docker = remoteRun || (channel === 'ts' && external && !sharedInfraMode) ? { ok: false, skipped: true } : await capture('docker', ['version', '--format', '{{.Server.Version}}'], 15000)
  const composePlugin = docker.ok ? await capture('docker', ['compose', 'version', '--short'], 15000) : { ok: false }
  const composeStandalone = docker.ok && !composePlugin.ok ? await capture('docker-compose', ['version', '--short'], 15000) : { ok: false }
  const vcs = fs.existsSync(path.join(root, '.git')) ? 'git' : fs.existsSync(path.join(root, '.svn')) ? 'svn' : '无'

  const runAllText = channel === 'python' ? readText(info.python.runAll) : ''
  let interpreter = null
  let playwrightImportOk = null
  if (channel === 'python') {
    interpreter = await resolvePythonInterpreter(info.suiteDir, customInterpreter)
    if (!interpreter) {
      blocking.push('没找到可用的 Python 解释器（试过 testing/.venv、python、python3、py -3）。装 Python 3.10+ 后重试，或用 --python 指定解释器路径。')
    } else {
      const pw = await capture(interpreter.command, [...interpreter.args, '-c', 'import playwright.sync_api'], 30000)
      playwrightImportOk = pw.ok
      if (!pw.ok) warnings.push('解释器里 import playwright.sync_api 失败：开跑前先在 testing/ 下执行 pip install playwright && playwright install chromium。')
      if (!/\[run_all\] 退出码：/.test(runAllText)) {
        blocking.push('testing/run_all.py 不是本技能当前骨架的形态（结尾没有「[run_all] 退出码：N」行）：编排器判不了这一轮的成败。'
          + '把技能骨架 run_all.py.tpl 的收尾（try/except + 打印退出码行）补进项目里的 run_all.py，或用本技能重新生成套件。')
      }
    }
    notes.push(info.composeFile
      ? `项目根有 compose 文件（${path.relative(root, info.composeFile).split(path.sep).join('/')}）：带 --compose 可让编排器起依赖（起前确认三点：测试专用、端口不冲突、结束只 stop，见 environment.md）。`
      : '项目根没有 compose 文件：被测系统由你自己起好，或用 --env KEY=VALUE 把地址传给本轮。')
    if (interpreter && playwrightImportOk) notes.push(`Python 解释器：${interpreter.command}（${interpreter.version.split('\n')[0]}）。`)
  }

  if (channel === 'ts') {
    if (nodeMajor < 22) blocking.push(`Node 版本是 ${process.version}，底座要求 22 及以上。请升级 Node 后重试。`)
    if (remoteRun) {
      // 远程目标：.NET、Docker、本地布局与外部模式配置都是起本地环境的前提，这一轮都不需要
      if (!playwrightPkg) warnings.push('e2e/ 里还没装依赖：远程轮也要在 e2e/ 下执行 npm install（Playwright 在本机跑）。')
      if (!chromiumReady) warnings.push('还没安装 Playwright 的 Chromium：开跑前先在 e2e/ 下执行 npx playwright install chromium。')
      if (target?.exclude?.length) notes.push(`e2e/target.json 排除了 ${target.exclude.length} 组框架用例，远程轮同样生效（平台删了菜单、改了授权后不再适用的用例从那里退出）。`)
      notes.push('远程目标：不起本地环境、不需要 Docker 与 .NET、不分配隔离槽位、不动共享实例；本机只跑 Playwright。验证码开关、须改密状态由底座的全局准备在起跑前拦下。')
    } else {
    if (!dotnet.ok) blocking.push(`没有可用的 .NET SDK（dotnet --version 失败：${dotnet.stderr || '命令不存在'}）。底座要 dotnet publish 被测后端，请安装 .NET 10 SDK 并确认 NuGet 源已配置。`)
    if (!external) {
      const dockerProblem = describeDockerProblem(docker)
      if (dockerProblem) blocking.push(dockerProblem.message)
      else if (!composePlugin.ok && !composeStandalone.ok) warnings.push('docker compose 与 docker-compose 两种形态都没探测到：底座内置了两种形态的自适应，若起环境失败，先确认 Compose 已安装。')
    } else {
      blocking.push(...externalModeProblem(effectiveEnv))
    }
    if (!playwrightPkg) warnings.push('e2e/ 里还没装依赖：开跑前先在 e2e/ 下执行 npm install。')
    if (!chromiumReady) warnings.push('还没安装 Playwright 的 Chromium：开跑前先在 e2e/ 下执行 npx playwright install chromium。')
    if (scripts['test:isolated'] !== 'node env/e2e-env.mjs run-isolated') {
      warnings.push(`e2e/package.json 的 test:isolated 脚本不是底座的默认写法（实际是「${scripts['test:isolated']}」）。本脚本直接调 env/e2e-env.mjs run-isolated，与该脚本的行为可能有出入。`)
    }
    blocking.push(...describeLayoutProblem(info))
    if (layout.minigram) notes.push(`找到小程序前端（${layout.minigram}）：四个项目都会跑。`)
    else notes.push('没找到小程序前端：只跑 admin 与 admin-config 两个项目，小程序用例不执行。')
    if (target?.exclude?.length) notes.push(`e2e/target.json 排除了 ${target.exclude.length} 组框架用例（${target.exclude.slice(0, 3).join('、')}${target.exclude.length > 3 ? '…' : ''}），全量结果不包含它们。`)
    if (external && !sharedInfraMode) notes.push(`外部模式：测试库与 Redis 用的是现成的测试服务器（e2e.local.env / 进程环境里配置），本机不起容器；每次 env:up 仍会清空配置的测试库 ${effectiveEnv.E2E_PG_DB ?? 'thirdnet_e2e'} 与键前缀范围内的 Redis 数据。`)
    }
  }

  // 多项目并行：本项目的隔离身份与共享基础设施状态（只读——占用文件与隔离配置到 start / deploy 才落）
  const identity = slot !== null ? buildIdentity({ slot, suiteDir: paths.e2eDir }) : null
  const isolation = {
    supported: info.supportsIsolation,
    enabled: sharedInfraMode,
    manualExternal: info.manualExternal,
    projectKey,
    slot,
    dbName: identity?.dbName ?? null,
    redisPrefix: identity?.redisPrefix ?? null,
    ports: identity ? portEntries(slot, effectiveEnv, { withMinigram: Boolean(layout.minigram) }) : [],
  }
  let sharedInfra = null
  if (remoteRun) {
    sharedInfra = { state: 'skipped', ready: false, detail: '远程目标：不起本地环境，数据层与共享实例都不适用' }
  } else if (channel === 'ts' && !info.supportsIsolation && baseComplete) {
    notes.push('底座不支持多项目并行隔离（没有 env/base-capabilities.json）：同一台机器上仍只按一轮编排。用 tool-upgrade 升级模板后，编排器会为这个项目分配独立的端口 / 测试库 / Redis 键前缀，可与其他项目同时跑。')
  } else if (info.supportsIsolation) {
    if (info.manualExternal) {
      sharedInfra = { state: 'skipped', ready: false, detail: '手工外部模式：数据层用 e2e.local.env / 进程环境里配置的组件，不由编排器管理' }
      notes.push('手工外部模式：编排器只为本项目分配应用端口，数据层沿用 e2e.local.env 里的配置；与其他项目并行时要自己保证库名（thirdnet_e2e_<后缀>）与 Redis 键前缀互不相同。')
    } else {
      if (!docker.ok) sharedInfra = { state: 'unknown', ready: false, detail: docker.stderr || docker.stdout || 'Docker 不可用' }
      else sharedInfra = await probe()
      const infraText = sharedInfra.state === 'running' && sharedInfra.ready
        ? '共享测试基础设施（thirdnet-e2e-shared，127.0.0.1:55450 / 56395）在运行，start 直接复用；cleanup 不会停它，只有 infra down 才停。'
        : sharedInfra.state === 'running'
          ? '共享测试基础设施（thirdnet-e2e-shared，127.0.0.1:55450 / 56395）还在启动，start 时会等它就绪；不用手工处理。'
          : sharedInfra.state === 'unknown'
            ? `共享测试基础设施（thirdnet-e2e-shared，127.0.0.1:55450 / 56395）状态未知${sharedInfra.detail ? `（${sharedInfra.detail}）` : ''}：开跑前先确认 Docker 在运行、Docker Compose 可用。`
            : `共享测试基础设施（thirdnet-e2e-shared，127.0.0.1:55450 / 56395）${sharedInfra.state === 'stopped' ? '已停止' : '还没创建'}，start / deploy 时自动拉起，不用手工处理。`
      const portsText = isolation.ports.map(item => `${item.name} ${item.port}`).join(' / ')
      if (identity) {
        notes.push(`多项目并行：本项目槽位 ${slot}（${portsText}），测试库 ${identity.dbName}，Redis 键前缀 ${identity.redisPrefix}——每次起环境只清空这两样，不碰别的项目。数据层走编排器管理的${infraText}`)
      } else {
        notes.push(`多项目并行：本项目还没分到槽位，首次 start / deploy 时自动分配（端口 / 测试库 / Redis 键前缀）。数据层走编排器管理的${infraText}`)
      }
    }
  }

  // 远程轮没有本机端口与容器可查（不分配槽位、不起 compose），只看仍在跑的编排轮次
  const leftovers = fs.existsSync(paths.runtimeDir)
    ? await findLeftovers(paths, remoteRun ? { ports: [], external: true, channel } : { ports, composeProject, external, channel })
    : { liveProcesses: [], ports: [], runningRuns: [], containers: [], containersUnknown: false, empty: true }
  if (!leftovers.empty) warnings.push(`发现上一轮的残留——${describeLeftovers(leftovers)}。开跑前先执行 cleanup。`)

  // 管理后台工程上另一个 Vite dev（上一轮残留的，或使用者自己开着的 npm run dev）：底座起的管理后台会因它起不来。
  // 本项目有轮次在跑时那个 dev 就是那一轮的，不算；远程轮不起本地管理后台，与它无关
  const viteDevLocks = channel === 'ts' && !remoteRun && layout.web && leftovers.runningRuns.length === 0
    ? listViteDevLocks(path.resolve(root, layout.web))
    : []
  if (viteDevLocks.length > 0) warnings.push(describeViteDevLocks(viteDevLocks))

  // 机器卫生（只 TS 通道）：借用底座的模块查「本套件没登记的 Playwright」与过高的 CPU 基线（底座 up 预检的同一套行）。
  // 本项目自己的编排轮次在跑时，它的 Playwright 是「在跑的那一轮」的子进程，不算残留——只提示，不进阻断项
  let machineHygiene = null
  if (channel === 'ts') {
    machineHygiene = await hygieneProbe(paths.e2eDir)
    if (machineHygiene?.skipped) {
      notes.push(`机器卫生预检跳过：${machineHygiene.reason}`)
    } else if (machineHygiene) {
      if (machineHygiene.loadHigh) warnings.push(...(machineHygiene.lines ?? []))
      const strayCount = (machineHygiene.stray ?? []).length
      if (strayCount > 0) {
        if ((leftovers.runningRuns ?? []).length > 0) {
          warnings.push(`[预检] 机器卫生：探测到本套件的 Playwright 进程 ${strayCount} 个，但本项目已有编排轮次在跑（${leftovers.runningRuns.join('、')}）——大概率是那一轮的子进程，不算残留。`)
        } else {
          blocking.push(`[预检] 机器卫生：${machineHygiene.message}`)
        }
      }
    }
  }

  // 微信运行时：能力判定 + quick 探测（--quick 档无副作用；探测失败不抛错，落到 error 分支）。远程轮不跑小程序，不探测
  let mp = { features: { mpRuntime: false }, prerequisites: { wechatDevtools: null }, mpRuntime: { requested: 'auto', effective: null }, notes: [] }
  if (channel === 'ts') {
    let doctor = null
    let probeError = ''
    if (info.mpFeature && layout.minigram && !remoteRun) {
      // quick 探测可能触发注册表/进程只读查询（首次启动 PowerShell 约数秒），留足 15s；超时/非 JSON 不猜
      const probed = await capture(process.execPath, ['env/e2e-env.mjs', 'mp-doctor', '--quick', '--json'], 15000, paths.e2eDir)
      if (probed.ok) {
        try {
          doctor = JSON.parse(probed.stdout)
        } catch {
          doctor = null
          probeError = `输出不是约定的 JSON：${probed.stdout || '（空输出）'}`
        }
      } else {
        probeError = probed.stderr || probed.stdout || 'mp-doctor 命令失败或超时'
      }
    }
    mp = describeMpRuntime({ feature: info.mpFeature, doctor, minigramDir: layout.minigram, probeError })
  }
  notes.push(...mp.notes)

  const marker = info.marker
  return {
    orchestratorVersion: VERSION,
    projectRoot: root,
    suiteDir: info.suiteDir,
    e2eDir: paths.e2eDir,
    mode: info.mode,
    channel,
    channelNote: channel === 'ts'
      ? info.mode === 'reference'
        ? '走 TS 通道：用这份套件测参考实现（框架仓自己）'
        : '走 TS 通道：用项目内的 e2e/ 底座'
      : channel === 'python'
        ? '走 Python 通道：testing/ 套件（run_all.py 分阶段调度，纯 UI 驱动）'
        : '没有可编排的测试（有 .template-version.json 而没有 e2e/ 是阻断项，其余情形见 notes）',
    template: marker
      ? { found: true, identity: marker.templateIdentity ?? null, version: marker.templateVersion ?? null, sourceName: marker.sourceName ?? null }
      : { found: false },
    e2e: {
      baseComplete,
      entry: info.entryExists ? 'env/e2e-env.mjs' : null,
      baseVersion: info.pkg?.version ?? null,
      playwrightInstalled: Boolean(playwrightPkg),
      playwrightVersion: playwrightPkg?.version ?? null,
      chromiumReady,
      frameworkSpecs,
      businessSpecs,
      excludedByTarget: target?.exclude ?? [],
    },
    pythonSuite: channel === 'python'
      ? { runAll: info.python.runAll, hasExitCodeLine: /\[run_all\] 退出码：/.test(runAllText), interpreter: interpreter?.version.split('\n')[0] ?? null, playwrightImportOk, composeFile: info.composeFile }
      : null,
    layout: { backend: info.mode === 'project' && channel === 'ts' ? layout.backend : null, web: layout.web, minigram: layout.minigram },
    features: { ...mp.features, remoteTarget: info.supportsRemote },
    mpRuntime: mp.mpRuntime,
    // 远程目标：supported 读能力标记（任何一次 detect 都报）；requested 时带配置与探活结果
    remoteTarget: remote,
    env: {
      mode: remoteRun ? 'remote' : channel === 'python' ? (info.composeFile ? 'compose-available' : 'none') : external ? 'external' : 'docker',
      composeProject,
      ports: remoteRun ? [] : ports,
      // true = 数据层走编排器管理的共享 PostgreSQL / Redis（多项目并行）
      sharedInfra: sharedInfraMode && !remoteRun,
    },
    // 多项目并行的隔离身份与共享基础设施状态（不支持隔离的底座 / Python 通道：supported=false、sharedInfra=null）
    isolation,
    sharedInfra,
    testing: { dir: testingDir, exists: fs.existsSync(testingDir), testFiles: pythonTests },
    prerequisites: {
      node: { version: process.version, ok: nodeMajor >= 22 },
      dotnet: { version: dotnet.ok ? dotnet.stdout : null, ok: dotnet.ok, skipped: Boolean(dotnet.skipped), detail: dotnet.ok ? '' : dotnet.stderr || '命令不存在' },
      wechatDevtools: mp.prerequisites.wechatDevtools,
      docker: {
        version: docker.ok ? docker.stdout : null,
        ok: docker.ok,
        state: docker.ok ? 'ok' : docker.skipped ? 'skipped' : describeDockerProblem(docker)?.state ?? 'unknown',
        detail: docker.skipped ? (remoteRun ? '远程目标不需要' : '外部模式不需要') : docker.ok ? '' : docker.stderr || '命令不存在',
      },
      compose: composePlugin.ok ? `docker compose ${composePlugin.stdout}` : composeStandalone.ok ? `docker-compose ${composeStandalone.stdout}` : null,
      python: channel === 'python'
        ? { interpreter: interpreter?.version.split('\n')[0] ?? null, ok: Boolean(interpreter), playwrightImportOk }
        : null,
      vcs,
    },
    leftovers,
    viteDevLocks,
    machineHygiene,
    blocking,
    warnings,
    notes,
  }
}

// ----------------------------------------------------------------------------
// env external —— 把外部模式的测试组件配置写进 e2e/.e2e-runtime/e2e.local.env
// ----------------------------------------------------------------------------

/**
 * env external：校验 → （必要时备份合并）→ 确认凭据文件会被 git 忽略 → 写入。
 * 技能不替用户编凭据，但用户明确给了测试专用 PostgreSQL / Redis 时，由这里代写，
 * 免去手写 KEY=VALUE 文件格式出错（首尾引号、行中 # 之类的坑都在 buildExternalValues 拦下）。
 */
function envExternal(options) {
  const info = inspectProject(options.projectRoot)
  const { paths } = info
  if (!info.baseComplete) {
    throw new Error(`「${paths.e2eDir}」不是完整的测试底座（缺 env/e2e-env.mjs 或 package.json 脚本），外部模式配置无从谈起。`)
  }
  const { values, masked } = buildExternalValues(options)
  const existed = fs.existsSync(paths.localEnv)
  let backup = null
  let content
  if (existed) {
    if (!options.force) {
      throw new Error(`「${paths.localEnv}」已存在。先看现有内容；确认要改再带 --force（会先备份为 e2e.local.env.bak-<时间>，只覆盖这次给的键，其余键与注释保留）。`)
    }
    backup = `${paths.localEnv}.bak-${stamp()}`
    fs.copyFileSync(paths.localEnv, backup)
    content = `${mergeLocalEnvLines(readText(paths.localEnv).split(/\r?\n/), values).join('\n').replace(/\n*$/, '\n')}`
  } else {
    content = renderLocalEnv(values)
  }
  // 写入前确认 .e2e-runtime/ 不会被 git 跟踪。底座的 .gitignore 在 npm install 的 postinstall
  // 或 env:up 时才补写——没装依赖时这里会拦下，先把依赖装上。
  const warnings = []
  const check = spawnSync('git', ['-C', paths.e2eDir, 'check-ignore', '-q', path.join('.e2e-runtime', 'e2e.local.env')], { windowsHide: true })
  if (check.status === 1) {
    throw new Error('e2e/.gitignore 还没有忽略 .e2e-runtime/（多半是依赖没装、底座的 postinstall 没跑）：凭据不能在未忽略时落盘。先在 e2e/ 下执行 npm install，再重跑本命令。')
  } else if (check.status !== 0) {
    warnings.push('这里不是 git 仓库（check-ignore 不可用）：确认 .e2e-runtime/ 不进版本库后再继续。')
  }
  fs.mkdirSync(path.dirname(paths.localEnv), { recursive: true })
  fs.writeFileSync(paths.localEnv, content)
  // 项目之前由编排器隔离过（有 e2e.isolated.env）：留着它，数据层就成了半套——HOST 来自这份手工配置，
  // 端口 / 口令 / 库名却还是共享实例的。直接移走；下次 start / deploy 按手工外部模式重新生成（只含应用端口）
  if (fs.existsSync(paths.isolatedEnv)) {
    fs.rmSync(paths.isolatedEnv)
    warnings.push('已移除编排器生成的 e2e.isolated.env：数据层改用这份手工配置。下次 start / deploy 会按手工外部模式重新生成它（只含应用端口）。')
  }
  return {
    file: paths.localEnv,
    mode: 'external',
    existed,
    backup,
    updatedKeys: Object.keys(values),
    masked,
    warnings,
    note: `每次起环境都会清空测试库 ${values.E2E_PG_DB} 与 E2E_REDIS_KEY_PREFIX 前缀范围内的 Redis 数据；凭据只放测试专用的——命令行传入会留在会话记录里。`,
    next: `重跑 detect 确认 env.mode=external 且没有阻断项；要回到 docker 模式就删掉 ${paths.localEnv}。`,
  }
}

// ----------------------------------------------------------------------------
// 远程目标 —— 地址与账号口令临时写进 e2e.local.env，cleanup 恢复
// ----------------------------------------------------------------------------

/** 远程轮的注释头：说明这些键只在远程轮期间存在、cleanup 会恢复，口令别外传 */
function renderRemoteEnvHead(values) {
  return [
    '# e2e/.e2e-runtime/e2e.local.env —— 远程目标（部署后冒烟）的地址与账号，由 flow-test 的编排器临时写入',
    '# 只跑带 @remote 标签的只读用例：不起本地环境、不清库、不改平台配置；cleanup 会把本文件恢复成远程轮之前的样子。',
    '# 本文件被 .gitignore 忽略，不会入库；口令不要贴进对话、不要写进报告。',
    `# 远程轮结束后若本地隔离轮读到下面的 TEST_*_URL，会被底座的隔离守卫拦下（地址不在本机）——cleanup 没跑成时手工删掉这几个键。`,
  ]
}

/**
 * 远程轮的 e2e.local.env 内容（纯函数）：没有原文件就新建一份只含远程键的；有原文件时把远程键合并进去
 * （同名替换、其余键与注释保留）。返回 { content, existed }。
 */
export function renderRemoteLocalEnv(existingText, values) {
  if (existingText === null || existingText === undefined) {
    return { content: `${[...renderRemoteEnvHead(), ...REMOTE.order.filter(key => values[key] !== undefined).map(key => `${key}=${values[key]}`)].join('\n')}\n`, existed: false }
  }
  const lines = mergeLocalEnvLines(String(existingText).split(/\r?\n/), values)
  return { content: `${lines.join('\n').replace(/\n*$/, '\n')}`, existed: true }
}

/**
 * 读远程凭据：--remote-credentials 文件（必须是 ignored 的）→ 与现有 e2e.local.env、进程环境变量合并校验。
 * 返回 buildRemoteValues 的结果，外加 warnings（非 git 仓库时的一条）。
 */
export function loadRemoteValues(options, info) {
  let credentials = {}
  const warnings = []
  if (options.remoteCredentials) {
    const file = path.resolve(options.remoteCredentials)
    if (!fs.existsSync(file)) throw new Error(`--remote-credentials 指向的文件不存在：${file}`)
    warnings.push(...assertCredentialsIgnored(file).warnings)
    credentials = parseRemoteCredentials(fs.readFileSync(file, 'utf8'))
  }
  const built = buildRemoteValues({ localEnv: info.fileEnv, credentials, processEnv: pickRemoteProcessEnv(process.env) })
  return { ...built, warnings }
}

/** 进程环境变量里的远程键（只取 REMOTE.order 里的，别的键不碰） */
function pickRemoteProcessEnv(env) {
  const out = {}
  for (const key of REMOTE.order) {
    if (env[key]) out[key] = env[key]
  }
  return out
}

/**
 * 为远程轮准备 e2e.local.env：备份原文件 → 写入远程键 → 确认 .e2e-runtime/ 被 git 忽略。
 * 返回 { values, masked, remoteTarget, backup, existed, warnings }；记进 run.json 供 cleanup 恢复。
 * 写入前的检查失败时不落盘（备份文件也不留）。
 */
export function stageRemoteEnv(info, options) {
  const { paths } = info
  const loaded = loadRemoteValues(options, info)
  // 写入前确认 .e2e-runtime/ 不会被 git 跟踪：底座的 .gitignore 在 npm install 的 postinstall 或 env:up 时才补写
  const check = spawnSync('git', ['-C', paths.e2eDir, 'check-ignore', '-q', path.join('.e2e-runtime', 'e2e.local.env')], { windowsHide: true })
  if (check.status === 1) {
    throw new Error('e2e/.gitignore 还没有忽略 .e2e-runtime/（多半是依赖没装、底座的 postinstall 没跑）：凭据不能在未忽略时落盘。先在 e2e/ 下执行 npm install，再重跑本命令。')
  } else if (check.status !== 0) {
    loaded.warnings.push('这里不是 git 仓库（check-ignore 不可用）：确认 .e2e-runtime/ 不进版本库后再继续。')
  }
  const existing = fs.existsSync(paths.localEnv) ? fs.readFileSync(paths.localEnv, 'utf8') : null
  const { content, existed } = renderRemoteLocalEnv(existing, valuesOf(loaded))
  let backup = null
  if (existed) {
    backup = `${paths.localEnv}.bak-${stamp()}`
    fs.writeFileSync(backup, existing)
  }
  fs.mkdirSync(path.dirname(paths.localEnv), { recursive: true })
  fs.writeFileSync(paths.localEnv, content)
  return { ...loaded, backup, existed }
}

function valuesOf(loaded) {
  return loaded.values
}

/** 远程轮收尾：把 e2e.local.env 恢复成远程轮之前的样子（有备份就还原并删备份；本轮新建的就删掉）。
 * 返回 { restored, note }；文件已不在或已被恢复过时什么都不做 */
export function restoreRemoteEnv(info, record) {
  if (!record) return { restored: false, note: '' }
  const { paths } = info
  if (record.backup && fs.existsSync(record.backup)) {
    fs.copyFileSync(record.backup, paths.localEnv)
    fs.rmSync(record.backup)
    return { restored: true, note: 'e2e.local.env 已恢复成远程轮之前的内容。' }
  }
  if (!record.existed && !record.backup && fs.existsSync(paths.localEnv)) {
    fs.rmSync(paths.localEnv)
    return { restored: true, note: '远程轮新建的 e2e.local.env 已删除。' }
  }
  return { restored: false, note: record.existed ? 'e2e.local.env 原有的内容还在（本轮没有留备份）' : '' }
}

/**
 * 远程目标探活（只 GET、不试登——试登失败会在平台记一次登录失败，默认 5 次锁号）：
 * 后端 /health/ready 与管理后台首页各 200 一次即就绪。与底座 global-setup 的远程探活同一口径，
 * 这里只提前把「地址不通」在 detect 阶段暴露，省得白起一轮。
 * @returns {Promise<{ready: boolean, backend: {ok, status, detail}, web: {ok, status, detail}}>}
 */
export async function probeRemoteTarget({ backendUrl, webUrl }, { fetchImpl = fetch, timeoutMs = REMOTE.probeTimeoutMs } = {}) {
  const probeOne = async (label, url) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: controller.signal })
      return { ok: res.status === 200, status: res.status, detail: res.status === 200 ? '' : `${label} ${url} 回的是 HTTP ${res.status}（要 200）` }
    } catch (error) {
      const reason = error?.name === 'AbortError' ? `超过 ${timeoutMs} 毫秒没有响应` : String(error?.cause?.code ?? error?.message ?? error)
      return { ok: false, status: null, detail: `${label} ${url} 连不上：${reason}——确认地址、网络与证书（自签名证书首版不支持），平台是否在跑` }
    } finally {
      clearTimeout(timer)
    }
  }
  const backend = await probeOne('后端', `${backendUrl.replace(/\/+$/, '')}/health/ready`)
  const web = await probeOne('管理后台', webUrl)
  return { ready: backend.ok && web.ok, backend, web }
}

// ----------------------------------------------------------------------------
// start / status / wait / report / cleanup
// ----------------------------------------------------------------------------

function stamp() {
  const now = new Date()
  const pad = (value, size = 2) => String(value).padStart(size, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/** 全量提示的规模与耗时片段（现算，不写死数字）。返回 { text, total }：total 是底座 --list 的收集数
 * （默认全量里只在微服务里才成立的用例带原因跳过，带 --with-service 才全跑——所以收集数不等于执行数），
 * 也记进 run.json；耗时与运行时取本项目上一轮跑完的全量归档（优先同模板版本）。取不到的部分就不写，不凑数字。 */
async function fullRunScaleText(e2eDir, templateVersion, { countTests = countPlaywrightTests, lastFull = lastFullRun } = {}) {
  const parts = []
  const total = await countTests(e2eDir).catch(() => null)
  parts.push(Number.isInteger(total) && total > 0
    ? `底座收集 ${total} 条用例（默认全量里只在微服务里才成立的用例带原因跳过，带 --with-service 才全跑；规模与耗时随模板版本变）`
    : '规模与耗时随模板版本变（本轮实际条数以 wait 结束后的报告为准）')
  // lastFullRun 是同步函数（取不到返回 null，读盘出错同步抛）：先包成 Promise 再兜底——直接 .catch 会在
  // 「本项目还没有跑完过的全量」时对 null 取 .catch 崩掉，而不带 --grep / --project 的第一次全量 start 正是这种情况
  const last = await Promise.resolve().then(() => lastFull(e2eDir, templateVersion)).catch(() => null)
  if (last && Number.isFinite(last.totalMs) && last.totalMs > 0) {
    const runtime = last.mpRuntime === 'h5' ? 'H5' : '微信'
    const origin = `${last.runId}${last.templateVersion ? `，模板 ${last.templateVersion}` : ''}`
    parts.push(`上一轮全量（${origin}）整轮 ${formatDuration(last.totalMs)}、${runtime}运行时`)
  }
  return { text: `${parts.join('；')}。`, total: Number.isInteger(total) && total > 0 ? total : null }
}

/** 开跑前的检查（detect 的阻断项 + 残留）。返回提示、探测结果与 --list 收集的条数——后两者供 --mp-runtime 的能力校验与 run.json。
 * deps 可注入（单测）：detect / countTests / lastFull 换掉真实探测 */
export async function checkBeforeStart(projectRoot, options, deps = {}) {
  const detect = deps.detect ?? detectProject
  const detected = await detect(projectRoot, { python: options.python, remoteTarget: options.remoteTarget, remoteProbe: deps.remoteProbe, remoteOptions: { remoteCredentials: options.remoteCredentials } })
  if (detected.blocking.length > 0) {
    throw new Error(`项目还不具备开跑条件，先处理下面 ${detected.blocking.length} 项：\n- ${detected.blocking.join('\n- ')}`)
  }
  // 本项目还在跑的轮次与占着管理后台工程的 Vite dev：--force 也越不过——带着它们起轮必败，还会留下谁也停不到的孤儿进程
  const live = detected.leftovers.runningRuns ?? []
  if (live.length > 0) {
    throw new Error(`本项目的编排轮次还在跑（${live.join('、')}）：同一套件目录同一时间只跑一轮——等它结束，或执行 cleanup（会先结束它）再 start；--force 越不过这一条`)
  }
  if ((detected.viteDevLocks ?? []).length > 0) {
    throw new Error(`${describeViteDevLocks(detected.viteDevLocks)}--force 越不过这一条。`)
  }
  if (!detected.leftovers.empty && !options.force) {
    throw new Error(`开跑前先清理残留——${describeLeftovers(detected.leftovers)}。执行 cleanup 后重试；确认那些进程、端口与本项目的测试无关，可以加 --force。`)
  }
  const hints = [...detected.warnings, ...detected.notes]
  let discoveredTotal = null
  if (options.remoteTarget) {
    // 远程轮：只读档、并发 1、没有本地环境可起，也没有「先子集后全量」——它本身就是部署后冒烟，不替代本地全量
    hints.push('远程目标轮：只跑带 @remote 标签的只读用例（部署后冒烟），默认并发 1；不起本地环境、不清库、不改平台配置，结论不能替代本地全量回归。')
    if (detected.remoteTarget?.probe) {
      const probe = detected.remoteTarget.probe
      if (!probe.ready) hints.push(`平台探活未就绪（${probe.detail}）：这一轮多半在全局准备阶段就失败，看日志里的原因。`)
    }
    return { hints, detected, discoveredTotal }
  }
  if (detected.channel === 'ts') {
    if (options.grep.length > 0 && options.project.length === 0) {
      hints.push('只给了 --grep：命中的用例只要落在 admin-config / minigram-config 里（标题多含「登录」），Playwright 会把它们依赖的 admin / minigram 整体拉进来，等于全量。只想跑子集请加 --project=admin 或 --project=minigram。')
    }
    if (options.project.length > 0 && options.grep.length === 0) {
      hints.push('只给了 --project（没带 --grep）：这是所点名的项目自己的全量；没点名的项目（小程序、admin-config）不在本轮，报告的「范围与环境」要写明。')
    }
    // 只跑后台时底座起环境仍会启动小程序（第 6 步），与 --project 无关：开发者工具没就绪就得用 H5 起环境，否则停在那一步
    const devtools = detected.prerequisites?.wechatDevtools?.state
    if (options.project.length > 0 && !options.project.includes('minigram') && detected.layout?.minigram
      && options.mpRuntime !== 'h5' && detected.mpRuntime?.requested !== 'h5'
      && devtools != null && devtools !== 'ok') {
      hints.push('本轮不跑小程序用例，但底座起环境仍会启动小程序（第 6 步）：微信开发者工具没就绪时这一轮要带 --mp-runtime h5（用户确认后），否则会停在小程序那一步。')
    }
    if (options.project.length === 0 && options.grep.length === 0) {
      // 支持隔离的项目：别的项目可以并行（编排器隔离 + worker 分摊）；老底座仍是一台机器一轮
      const { text: scale, total } = await fullRunScaleText(detected.e2eDir, detected.template?.version ?? null, deps)
      hints.push(detected.isolation?.enabled
        ? `这一轮是全量：${scale}同一套件目录同一时间只跑一轮；其他项目的 E2E 可由编排器隔离后并行（worker 自动分摊）。跑的期间不要在本机跑构建、单测，否则界面用例会因等待超时而假失败。`
        : `这一轮是全量：${scale}跑的期间同一台机器上不要再跑构建、单测或另一轮 E2E，否则界面用例会因等待超时而假失败。`)
      discoveredTotal = total
    }
  } else if (detected.channel === 'python') {
    if ((options.stage != null && options.stage > 1) || options.only) {
      hints.push('子集 / 续跑依赖 run_state.json 里的前置主数据（前几阶段建好的账号与实体）。换了测试环境时先清掉 run_state.json 或从头跑，否则用例会因缺前置数据失败。')
    }
    if (!options.stage && !options.only) {
      hints.push('这一轮是全量（E2E_MODE=3 一气跑完）。跑的期间同一台机器上不要再跑构建、单测或另一轮 E2E。')
    }
  }
  return { hints, detected, discoveredTotal }
}

/** compose 命令的两种形态：先 docker compose 插件，退回独立版 docker-compose。都不可用返回 null */
async function resolveComposeRun() {
  const plugin = await capture('docker', ['compose', 'version', '--short'], 15000)
  if (plugin.ok) return async (args, timeoutMs) => capture('docker', ['compose', ...args], timeoutMs)
  const standalone = await capture('docker-compose', ['version', '--short'], 15000)
  if (standalone.ok) return async (args, timeoutMs) => capture('docker-compose', args, timeoutMs)
  return null
}

/**
 * Python 通道的 compose 接管（environment.md 的确认三点由技能在带 --compose 前问过）：
 * 目标服务已在跑的不接管（是用户自己的实例，结束时不 stop）；只起没在跑的，cleanup 只 stop 本轮起的——
 * 永不 down、永不 -v（down 会删掉该项目下用户自己的容器与网络）。
 * runCompose 可注入（单测）；缺省现场探测。up 失败时把这一把起的服务 stop 回去再抛——
 * 不停的话，下一轮 --compose 会把它们当成「用户自己在跑的实例」，cleanup 也永远停不到。
 */
export async function composeTakeOver(root, options, runCompose) {
  const composeFile = findComposeFile(root)
  if (!composeFile) {
    throw new Error('--compose 需要项目根下有 compose 文件（compose.yaml / compose.yml / docker-compose.yaml / docker-compose.yml），没找到。自己起好依赖后去掉 --compose，或先写好 compose 文件。')
  }
  if (runCompose === undefined) runCompose = await resolveComposeRun()
  if (!runCompose) {
    throw new Error('--compose 需要 Docker Compose（docker compose 插件或独立版 docker-compose），都没探测到。装 Docker / Compose，或不带 --compose 自己起依赖。')
  }
  let targets = options.composeService
    ? options.composeService.split(',').map(service => service.trim()).filter(Boolean)
    : null
  if (!targets) {
    const config = await runCompose(['-f', composeFile, 'config', '--services'], 30000)
    if (!config.ok) {
      throw new Error(`读不出 compose 服务清单（${config.stderr || config.stdout || 'config --services 失败'}）：确认 compose 文件合法，或用 --compose-service 显式指定要起的服务。`)
    }
    targets = config.stdout.split(/\r?\n/).map(service => service.trim()).filter(Boolean)
  }
  if (targets.length === 0) throw new Error('compose 文件里没有定义任何服务。')
  const ps = await runCompose(['-f', composeFile, 'ps', '--services', '--status', 'running'], 30000)
  const running = ps.ok ? ps.stdout.split(/\r?\n/).map(service => service.trim()).filter(Boolean) : []
  const startedServices = targets.filter(service => !running.includes(service))
  const startedByRun = startedServices.length > 0
  if (startedByRun) {
    const up = await runCompose(['-f', composeFile, 'up', '-d', ...startedServices], 600_000)
    if (!up.ok) {
      const undo = await runCompose(['-f', composeFile, 'stop', ...startedServices], 120_000)
      const undoNote = undo.ok ? '' : `（回停也没停干净：${undo.stderr || undo.stdout || 'stop 失败'}，确认后手动 stop 这些服务。）`
      throw new Error(`compose 起依赖失败（${up.stderr || up.stdout || 'up -d 失败'}）。首次可能要拉镜像：先手动执行拉镜像命令再重试，或按报错处理网络问题。${undoNote}`)
    }
  }
  return { file: composeFile, services: targets, startedByRun, startedServices }
}

/** 撤销一次 compose 接管：stop 本轮自己起的服务（永不 down、永不 -v）。只 best-effort——
 * 它只被用在「本来就有一处更原始的错误要抛」的路径上，失败不能盖住那个错误。 */
export async function undoComposeTakeOver(compose, runCompose) {
  if (!compose?.startedByRun) return
  if (runCompose === undefined) runCompose = await resolveComposeRun()
  if (!runCompose) return
  try {
    await runCompose(['-f', compose.file, 'stop', ...(compose.startedServices ?? [])], 120_000)
  } catch {
    // 吞掉：调用方马上要抛的是更原始的错误
  }
}

/**
 * Python 通道 start 的准备阶段（解释器、透传环境变量、compose 接管）：不起进程、不建目录。
 * 接管（compose up -d）完成在这里——失败直接抛，套件还没起跑、轮次目录还没建；
 * runCompose 可注入（单测），缺省现场探测 compose 命令。
 */
export async function preparePythonRun(info, options, hints, runCompose) {
  const { suiteDir, python } = info
  const interpreter = await resolvePythonInterpreter(suiteDir, options.python)
  if (!interpreter) {
    throw new Error('没找到可用的 Python 解释器（试过 testing/.venv、python、python3、py -3）。装 Python 或用 --python 指定解释器路径。')
  }
  const envOverrides = { E2E_MODE: '3' }
  if (options.stage != null) envOverrides.E2E_START = String(options.stage)
  if (options.only) envOverrides.E2E_ONLY = options.only
  for (const pair of options.env) {
    const equals = pair.indexOf('=')
    if (equals <= 0) {
      throw new Error(`--env 要 KEY=VALUE 形式，收到「${pair}」。`)
    }
    envOverrides[pair.slice(0, equals)] = pair.slice(equals + 1)
  }
  // Windows 下 Python 的 stdout 重定向到文件时默认走本地代码页（GBK），退出码行会被 UTF-8 读取打碎——
  // 强制子进程用 UTF-8 输出（[run_all] 退出码行、findings/plan 都靠它）
  const childEnv = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', ...envOverrides }
  const args = [...interpreter.args, python.runAll, ...options.passthrough]
  let compose = null
  if (options.compose) {
    compose = await composeTakeOver(info.root, options, runCompose)
    hints.push(compose.startedByRun
      ? `已用项目 compose 起依赖（${compose.startedServices.join('、')}）；cleanup 时会 stop 这些服务（不 down、不删数据卷）。`
      : `compose 目标服务已在跑（${compose.services.join('、')}），不是本轮起的：结束时不 stop。`)
  }
  return { interpreter, childEnv, args, envKeys: Object.keys(envOverrides), compose }
}

/** 选项按通道校验：两边的子集写法不同，给错了立刻说清（不能静默跑成全量）。
 * info 是 detectProject 的结果（可选）：给了才校验 --mp-runtime 的四条——通道、底座能力、要微信但没装、没装又没显式选 H5 */
export function validateOptionsForChannel(channel, options, info) {
  // 远程轮的选项约束由 validateRemoteOptions 在 parseArgs 里把关（只属于 TS 通道）；这里只拦「Python 通道要远程」
  if (options.remoteTarget) {
    if (channel !== 'ts') {
      throw new Error(`--remote-target 只适用于 TS 底座（e2e/）：远程目标是 Admin 模板 e2e 底座的能力，${channel === 'python' ? 'Python 通道' : '这个项目'}没有。`)
    }
    if (info && info.features?.remoteTarget !== true) {
      throw new Error('底座版本不支持远程目标（没有 remoteTarget 能力标记或 test:remote 脚本）：升级模板后可用（tool-upgrade，Admin 模板 0.0.89 起）。')
    }
    return
  }
  if (options.mpRuntime != null && channel !== 'ts') {
    throw new Error('--mp-runtime 只适用于 TS 底座（e2e/）的 start：Python 通道没有小程序运行时。')
  }
  if (channel === 'ts') {
    if (options.mpRuntime != null && info && info.features?.mpRuntime !== true) {
      throw new Error('底座版本不含微信小程序运行时：升级模板后可用（tool-upgrade）。')
    }
    if (options.mpRuntime === 'wechat' && info?.prerequisites?.wechatDevtools?.state === 'not-installed') {
      throw new Error(`微信开发者工具还没安装，跑不了微信运行时。去官方下载页安装并用微信扫码登录：${WECHAT_DEVTOOLS_DOWNLOAD_URL}（安装路径不是默认位置时把 cli 路径写进 e2e/.e2e-runtime/e2e.local.env 的 E2E_MP_CLI_PATH），或改用 --mp-runtime h5。`)
    }
    // ④ 没装开发者工具、又没显式选 H5：这一轮会跑到小程序，不能悄悄退到 H5——先问用户（装工具，还是这一轮改用 h5）。
    // 本地配置指定 h5 视作长期确认；只跑后台子集（--project=admin）时这一轮不跑小程序，不拦
    const project = options.project ?? []
    const runsMinigram = project.length === 0 || project.includes('minigram')
    if (
      info?.prerequisites?.wechatDevtools?.state === 'not-installed'
      && options.mpRuntime !== 'h5'
      && info?.mpRuntime?.requested !== 'h5'
      && runsMinigram
    ) {
      throw new Error(`微信开发者工具未安装：小程序工程默认跑微信运行时，不会悄悄退到 H5。先问用户：① 按 references/wechat-devtools.md 引导安装（下载页：${WECHAT_DEVTOOLS_DOWNLOAD_URL}），装好重新 detect 再跑；② 这一轮改用 --mp-runtime h5（用户主动提出或确认后）。非默认路径可在 e2e/.e2e-runtime/e2e.local.env 配置 E2E_MP_CLI_PATH。`)
    }
    if (options.stage != null || options.only || options.compose || options.composeService || (options.env?.length > 0) || options.python) {
      throw new Error('--stage / --only / --compose / --compose-service / --env / --python 是 Python 通道（testing/）的选项，TS 底座不认。TS 的子集用 --grep + --project。')
    }
    if (options.project?.some(name => name === 'admin-config' || name === 'minigram-config')) {
      throw new Error('不要点名 admin-config / minigram-config：它们依赖 admin 与 minigram，依赖项目一律全量跑。只跑某几条请用 --grep 并写 --project=admin 或 --project=minigram。')
    }
  } else if (channel === 'python') {
    if (options.grep?.length > 0 || options.project?.length > 0 || options.workers || options.withService) {
      throw new Error('--grep / --project / --workers / --with-service 是 TS 底座（e2e/）的选项，Python 通道不认。子集用 --only 模块[,模块]，起始阶段用 --stage N。')
    }
    if (options.stage != null || options.only) {
      const text = readText(inspectProject(options.projectRoot).python.runAll)
      if (options.stage != null && !/E2E_START/.test(text)) {
        throw new Error('这个 run_all.py 不认 E2E_START（不是本技能当前骨架生成的）：--stage 会被静默忽略、跑成全量，所以拒绝执行。先按骨架补运行器，或去掉 --stage。')
      }
      if (options.only && !/E2E_ONLY/.test(text)) {
        throw new Error('这个 run_all.py 不认 E2E_ONLY（不是本技能当前骨架生成的）：--only 会被静默忽略、跑成全量，所以拒绝执行。先按骨架补运行器，或去掉 --only。')
      }
    }
  } else {
    throw new Error('这个项目没有可执行的测试通道（既没有 TS 底座 e2e/，也没有 Python 套件 testing/）。先用本技能生成或升级模板。')
  }
}

/** 底座登记的服务进程（processes.json）里还有活着的：崩溃后残留的进程也算本项目自己的，不能当成「无关进程」 */
function registryHasLiveProcess(registryFile) {
  const registry = readJson(registryFile)
  return (Array.isArray(registry) ? registry : []).some(record => record && isAlive(record.pid))
}

/** 并发租约的存活判据：与编排轮次同一套（进程还在 + 进程号没被复用）；日志那一项对租约不适用 */
function leaseAlive(lease) {
  return isRunAlive({ pid: lease.pid, startedAt: lease.startedAt, channel: 'ts', logFile: '' })
}

/**
 * 为支持隔离的底座准备这一轮的隔离身份：定槽位（端口被占且允许时换槽）→ 写 e2e.isolated.env。
 * 「本项目自己还在跑」的三种痕迹任一存在就不换槽——换了等于偷改正在跑的那一轮的配置：
 * 存活的编排轮次、底座登记的服务进程、本项目自己的存活租约（run.json 缺失 / 损坏时仍认得出）。
 * 返回 ensureIdentity 的结果，外加 ownActive。
 */
async function prepareIsolation(info, { isPortBusy = defaultPortInUse, stateDirPath } = {}) {
  const { paths } = info
  const stateRoot = stateDirPath ?? stateDir()
  const projectKey = canonicalPath(paths.e2eDir)
  const ownLeases = pruneRunLeases(stateRoot, { isAlive: leaseAlive })
  const ownActive = listRuns(paths.runsDir).some(run => isRunAlive(run))
    || registryHasLiveProcess(paths.registry)
    || ownLeases.some(lease => lease.projectKey === projectKey)
  // 显式覆盖只认 e2e.local.env 与进程环境变量——隔离文件里的端口本来就是公式值，这次重算
  const overrides = mergeEffectiveEnv({ local: info.fileEnv, processEnv: process.env })
  const ensured = await ensureIdentity({ suiteDir: paths.e2eDir, overrides, dir: stateRoot, isPortBusy, allowMove: !ownActive })
  fs.mkdirSync(paths.runtimeDir, { recursive: true })
  fs.writeFileSync(paths.isolatedEnv, renderIsolatedEnv(ensured.identity, { manualExternal: info.manualExternal }))
  return { ...ensured, ownActive }
}

/**
 * 这一轮的隔离留痕（run.json 的 isolation）与「本轮隔离身份」提示。
 * 手工外部模式下数据层不是编排器定的：只标明模式与 e2e.local.env 里显式给了的库名 / 前缀，不写槽位公式值冒充。
 */
function isolationRecord(identity, info, moved) {
  const ports = portEntries(identity.slot, info.effectiveEnv, { withMinigram: Boolean(info.layout.minigram) })
    .map(entry => ({ name: entry.name, port: entry.port }))
  const portsText = ports.map(entry => `${entry.name} ${entry.port}`).join(' / ')
  if (info.manualExternal) {
    const record = { slot: identity.slot, ports, moved, manualExternal: true }
    if (info.effectiveEnv.E2E_PG_DB) record.dbName = info.effectiveEnv.E2E_PG_DB
    if (info.effectiveEnv.E2E_REDIS_KEY_PREFIX) record.redisPrefix = info.effectiveEnv.E2E_REDIS_KEY_PREFIX
    return { record, hint: `本轮隔离身份：槽位 ${identity.slot}；端口 ${portsText}；数据层走手工外部模式（e2e.local.env 的配置，不由编排器隔离）。` }
  }
  return {
    record: { slot: identity.slot, ports, dbName: identity.dbName, redisPrefix: identity.redisPrefix, moved },
    hint: `本轮隔离身份：槽位 ${identity.slot}；端口 ${portsText}；测试库 ${identity.dbName}；Redis 前缀 ${identity.redisPrefix}。`,
  }
}

/** 后台起一轮：派生进程、输出重定向到文件、登记 run.json，立即返回。
 * deps 可注入（单测）：check 换掉 detect 预检，spawnImpl / runCompose 换掉真进程与 compose 命令，
 * ensureInfra / isPortBusy / stateDir 换掉共享基础设施与机器级状态目录。 */
export async function startRun(projectRoot, options, deps = {}) {
  const { check = checkBeforeStart, spawnImpl = spawn } = deps
  let info = inspectProject(projectRoot)
  validateOptionsForChannel(info.channel, options)
  const remoteRun = Boolean(options.remoteTarget)
  // 多项目并行：支持隔离的底座先定槽位、写隔离配置，再重读一遍——后面的预检与参数都按新配置走（远程轮不起本地环境，不分配槽位）
  let isolation = null
  if (info.channel === 'ts' && info.supportsIsolation && !remoteRun) {
    isolation = await prepareIsolation(info, { isPortBusy: deps.isPortBusy, stateDirPath: deps.stateDir })
    info = inspectProject(projectRoot)
  }
  const { hints, detected, discoveredTotal } = await check(projectRoot, options)
  // --mp-runtime 的四条校验要探测结果（底座能力、开发者工具状态），detect 之后补做；
  // 不做完整探测（那会启动开发者工具）——登录与端口由底座 up 的预检负责
  validateOptionsForChannel(info.channel, options, detected)
  const { paths, channel, suiteDir } = info
  if (isolation?.busy) {
    const busyText = isolation.busyPorts.map(entry => `${entry.name} ${entry.port}`).join('、')
    hints.push(`本项目还有轮次或服务在跑，槽位 ${isolation.identity.slot} 的端口被占（${busyText}）：本轮不换槽，沿用同一套端口与测试库。同一套件目录同一时间只跑一轮——确认那不是另一轮 E2E 再继续。`)
  }
  if (isolation?.moved) {
    hints.push(`原槽位的端口被占，本轮换到槽位 ${isolation.identity.slot}：测试库与 Redis 键前缀随槽位变化，原槽位的数据不再使用。`)
  }
  // 数据层：共享的 PostgreSQL / Redis 归编排器管（已在运行且就绪就复用）；手工外部模式用的是现成组件，不碰
  if (isolation && !info.manualExternal) {
    const ensured = deps.ensureInfra ? await deps.ensureInfra() : await ensureSharedInfra({ runCompose: deps.runCompose })
    hints.push(`共享测试基础设施已就绪（${ensured.reused ? '复用正在运行的实例' : '已创建'}）。`)
  }
  // 远程轮：地址与账号口令临时写进 e2e.local.env（先备份、只合并远程键），run.json 记下备份路径供 cleanup 恢复
  let remoteStage = null
  if (remoteRun) {
    remoteStage = stageRemoteEnv(info, options)
    hints.push(`远程目标：后端 ${remoteStage.remoteTarget.backendUrl}，管理后台 ${remoteStage.remoteTarget.webUrl}，管理员 ${remoteStage.remoteTarget.adminUser}（口令 ${remoteStage.masked.TEST_ADMIN_PASSWORD}）；配置临时写进 e2e.local.env${remoteStage.existed ? '（原文件已备份，cleanup 恢复）' : '（本轮新建，cleanup 删除）'}。`)
    hints.push(...remoteStage.warnings)
  }
  // 并发预算：所有 TS 轮次（含未升级的老底座）都在机器级状态目录留一份租约，
  // 默认 worker 数按「其他项目在跑几轮」分摊；显式 --workers 优先。远程轮不占预算（底座默认并发 1），也不登记租约
  const stateRoot = deps.stateDir ?? stateDir()
  const projectKey = channel === 'ts' ? canonicalPath(paths.e2eDir) : ''
  let otherActive = 0
  let defaultWorkers = DEFAULT_TS_WORKERS
  let isolationTrace = null
  if (channel === 'ts' && !remoteRun) {
    const alive = pruneRunLeases(stateRoot, { isAlive: leaseAlive })
    otherActive = alive.filter(lease => lease.projectKey !== projectKey).length
    if (otherActive > 0) defaultWorkers = defaultWorkersForConcurrency(otherActive)
    if (isolation) {
      isolationTrace = isolationRecord(isolation.identity, info, isolation.moved)
      hints.push(isolationTrace.hint)
    }
  }
  // 准备阶段（解释器、环境变量、compose 接管）先于落地——这一步失败时还没有轮次目录，
  // 更没有已在跑的套件进程，报错文案里的「去掉 --compose 重试」才是真的成立
  const prepared = channel === 'python'
    ? await preparePythonRun(info, options, hints, deps.runCompose)
    : null
  const runId = stamp()
  const runDir = path.join(paths.runsDir, runId)
  fs.mkdirSync(runDir, { recursive: true })
  const logFile = path.join(runDir, 'output.log')
  const output = fs.openSync(logFile, 'a')
  let child
  let run
  try {
    if (channel === 'ts' && remoteRun) {
      // 远程轮：底座的 run-remote 不起环境、不查 Docker、不写进程登记；参数只有子集、显式并发与透传，并发默认由底座的 1 兜底
      const args = buildBaseArgs({ ...options, workers: options.workers })
      child = spawnImpl(process.execPath, [paths.entry, REMOTE.command, ...args], {
        cwd: paths.e2eDir,
        detached: true,
        stdio: ['ignore', output, output],
        windowsHide: true,
        env: { ...process.env },
      })
      run = {
        runId,
        pid: child.pid,
        startedAt: new Date().toISOString(),
        finishedAt: null,
        channel: 'ts',
        mode: 'remote',
        args,
        logFile,
        cwd: paths.e2eDir,
        // 公开的远程目标信息（不含口令）+ e2e.local.env 的备份记录（cleanup 恢复用）
        remoteTarget: remoteStage.remoteTarget,
        remoteEnv: { backup: remoteStage.backup, existed: remoteStage.existed },
      }
    } else if (channel === 'ts') {
      // 默认 worker 数（DEFAULT_TS_WORKERS，有其他项目在跑时下调）：只在这一处补，parseArgs / buildBaseArgs 不带默认值——
      // Python 通道的选项校验见不得 workers；run.json 的 args 也因此如实记下这一轮实际用了几个
      const workers = options.workers ?? defaultWorkers
      const args = buildBaseArgs({ ...options, workers })
      if (!options.workers) {
        hints.push(otherActive > 0
          ? `检测到其他项目有 ${otherActive} 轮在跑，本轮按默认 ${workers} 个 worker 跑（总预算 ${DEFAULT_TS_WORKERS}）。要改并发，下次 start 带 --workers N。`
          : `本轮按默认 ${workers} 个 worker 跑；要改并发，下次 start 带 --workers N。`)
      }
      // 微信开发者工具是单实例的：别的项目有轮次在跑、本轮又要跑小程序时提醒一句（只提醒，不拦）
      const runsMinigram = Boolean(info.layout.minigram) && (options.project.length === 0 || options.project.includes('minigram'))
      const wechatRequested = options.mpRuntime === 'wechat'
        || (options.mpRuntime == null && info.effectiveEnv.E2E_MP_RUNTIME !== 'h5')
      if (otherActive > 0 && runsMinigram && wechatRequested) {
        hints.push('微信开发者工具同一台机器同一时刻只能跑一个小程序项目：检测到其他项目有轮次在跑，本轮走微信运行时可能互相干扰；可错开运行，或本轮改用 --mp-runtime h5 / 只跑 --project=admin。')
      }
      // 无人值守跑微信运行时必须开 E2E_MP_DEVTOOLS_RAISE（底座默认关）：项目窗口被收起 / 被盖住时开发者工具不渲染，
      // 压栈路由探针不通过，界面用例会成片假失败。三层配置（isolated / local / 进程环境）都没写才由编排器补 1，
      // 用户显式配过（含配成关）就尊重；只对这一轮真要跑微信运行时的子进程生效
      const childEnv = { ...process.env }
      if (runsMinigram && wechatRequested && !String(info.effectiveEnv.E2E_MP_DEVTOOLS_RAISE ?? '').trim()) {
        childEnv.E2E_MP_DEVTOOLS_RAISE = '1'
        hints.push('本轮无人值守跑微信运行时：没配 E2E_MP_DEVTOOLS_RAISE，编排器已按 1 注入（开发者工具项目窗口会被提到前台并置顶，整轮保持）。要关掉，在 e2e/.e2e-runtime/e2e.local.env 显式写 E2E_MP_DEVTOOLS_RAISE=0。')
      }
      child = spawnImpl(process.execPath, [paths.entry, 'run-isolated', ...args], {
        cwd: paths.e2eDir,
        detached: true,
        stdio: ['ignore', output, output],
        windowsHide: true,
        env: childEnv,
      })
      run = {
        runId,
        pid: child.pid,
        startedAt: new Date().toISOString(),
        finishedAt: null,
        channel: 'ts',
        args,
        logFile,
        cwd: paths.e2eDir,
        // 全量 start 时 --list 收集到的条数（checkBeforeStart 现算；子集 / 取不到时没有这个字段）
        ...(Number.isInteger(discoveredTotal) && discoveredTotal > 0 ? { discoveredTotal } : {}),
        // 多项目并行的一轮记下隔离身份：report 的结果附录直接读它，不重新探测
        ...(isolationTrace ? { isolation: isolationTrace.record } : {}),
      }
    } else {
      const { interpreter, childEnv, args, envKeys, compose } = prepared
      child = spawnImpl(interpreter.command, args, {
        cwd: suiteDir,
        detached: true,
        stdio: ['ignore', output, output],
        windowsHide: true,
        env: childEnv,
      })
      run = {
        runId,
        pid: child.pid,
        startedAt: new Date().toISOString(),
        finishedAt: null,
        channel: 'python',
        interpreter: `${interpreter.command} ${interpreter.args.join(' ')}`.trim(),
        compose,
        envKeys,
        args: [
          ...(options.stage != null ? [`--stage ${options.stage}`] : []),
          ...(options.only ? [`--only ${options.only}`] : []),
          ...(options.compose ? ['--compose'] : []),
          ...options.passthrough,
        ],
        logFile,
        cwd: suiteDir,
      }
    }
  } catch (error) {
    // 落地失败：run.json 还没写——关日志、拆掉刚建的轮次目录、回停本轮接管的服务、恢复远程轮的 e2e.local.env，再原样抛出。
    // 不回滚的话这轮就成了 cleanup 找不到的孤儿进程（listRuns 只认带 run.json 的目录）。
    fs.closeSync(output)
    fs.rmSync(runDir, { recursive: true, force: true })
    if (prepared?.compose) await undoComposeTakeOver(prepared.compose, deps.runCompose)
    if (remoteStage) restoreRemoteEnv(info, remoteStage)
    throw error
  }
  fs.writeFileSync(path.join(runDir, 'run.json'), `${JSON.stringify(run, null, 2)}\n`)
  // 并发租约（TS 本地轮次）：别的项目按它下调默认 worker。写不进去不拖累这一轮，只是少了预算分摊的依据。远程轮不占预算，不登记
  if (channel === 'ts' && !remoteRun && Number.isInteger(run.pid) && run.pid > 0) {
    try {
      writeRunLease(stateRoot, { projectKey, pid: run.pid, runId, workers: options.workers ?? defaultWorkers, startedAt: run.startedAt })
    } catch {
      // 租约只影响别的项目的 worker 预算
    }
  }
  child.unref()
  fs.closeSync(output)
  return { run, hints }
}

/**
 * 一键部署（给人工测试）：转调底座的 deploy——同步长命令（发布后端、构建小程序、打开开发者工具），
 * stdio inherit 让底座的人读卡片原样到达终端。不产生 runId、不后台执行；环境保持运行、没有跑任何用例，
 * 测完由 cleanup 收。info 是 detectProject 的结果（channel / e2eDir / features / prerequisites）。
 * deps 可注入（单测）：spawnImpl 换掉真进程，ensureInfra / isPortBusy / runCompose / stateDir 换掉共享基础设施与状态目录。
 */
export async function deployProject(info, { mpRuntime = 'wechat', spawnImpl = spawn, ensureInfra, isPortBusy, runCompose, stateDir: stateDirPath } = {}) {
  if (info.channel !== 'ts') {
    throw new Error('deploy 只支持 TS 底座（e2e/）：Python 通道与没有测试底座的项目没有一键部署。')
  }
  if (info.features?.mpRuntime !== true) {
    throw new Error('底座版本不支持一键部署：升级模板后可用（tool-upgrade）。')
  }
  if (mpRuntime === 'wechat' && info.prerequisites?.wechatDevtools?.state === 'not-installed') {
    throw new Error(`微信开发者工具还没安装，一键部署打不开模拟器。去官方下载页安装并用微信扫码登录：${WECHAT_DEVTOOLS_DOWNLOAD_URL}（非默认路径可在 e2e/.e2e-runtime/e2e.local.env 配置 E2E_MP_CLI_PATH），或改用 deploy --mp-runtime h5。`)
  }
  // 能力校验通过之后才动现场（隔离配置、共享基础设施）：不支持部署的项目不留副作用
  let e2eDir = info.e2eDir
  if (info.projectRoot) {
    const fresh = inspectProject(info.projectRoot)
    e2eDir = fresh.paths.e2eDir
    if (fresh.supportsIsolation) {
      // 与 start 同一套判定：本项目有轮次 / 登记服务在跑时不换槽、不偷改 e2e.isolated.env
      await prepareIsolation(fresh, { isPortBusy, stateDirPath })
      // 数据层：共享的 PostgreSQL / Redis 归编排器管；手工外部模式用的是现成组件，不碰
      if (!fresh.manualExternal) {
        if (ensureInfra) await ensureInfra()
        else await ensureSharedInfra({ runCompose })
      }
    }
  }
  const code = await new Promise(resolve => {
    let child
    try {
      child = spawnImpl(process.execPath, ['env/e2e-env.mjs', 'deploy', `--mp-runtime=${mpRuntime}`], {
        cwd: e2eDir,
        stdio: 'inherit',
        windowsHide: true,
      })
    } catch {
      return resolve(1)
    }
    child.on('error', () => resolve(1))
    child.on('close', code => resolve(code ?? 1))
  })
  if (code === 0) {
    process.stdout.write('一键部署完成：环境保持运行，没有执行任何用例。测完请执行 cleanup。\n')
  }
  return code
}

function pickRun(paths, runId) {
  const runs = listRuns(paths.runsDir)
  if (runs.length === 0) throw new Error(`「${paths.runsDir}」下没有任何轮次。先用 start 起一轮。`)
  const run = runId ? runs.find(item => item.runId === runId) : runs.at(-1)
  if (!run) throw new Error(`找不到轮次「${runId}」。已有的轮次：${runs.map(item => item.runId).join('、')}。`)
  return run
}

/** 一轮的状态：在跑 / 已结束（含汇总、结果归集、结论）。TS 读 Playwright 报告，Python 读 findings/plan */
export async function collectStatus(paths, run) {
  if (isRunAlive(run)) {
    const quietSeconds = Math.round(logAgeMs(run.logFile) / 1000)
    return {
      runId: run.runId,
      state: 'running',
      pid: run.pid,
      startedAt: run.startedAt,
      logFile: run.logFile,
      ...(quietSeconds > 300 ? { note: `日志已经 ${Math.round(quietSeconds / 60)} 分钟没有新内容。环境可能卡住了：看日志尾部，必要时 cleanup。` } : {}),
    }
  }
  const channel = run.channel ?? 'ts'
  let finishedAt = run.finishedAt
  try {
    finishedAt ??= fs.statSync(run.logFile).mtime.toISOString()
  } catch {
    finishedAt = null
  }
  if (channel === 'python') {
    const { exitCode } = parsePythonRunOutput(readOutput(run))
    const findings = readRunFile(paths, run, path.join(paths.e2eDir, 'reports', 'findings.json'), 'findings.json', finishedAt)
    const plan = readRunFile(paths, run, path.join(paths.e2eDir, 'reports', 'plan.json'), 'plan.json', finishedAt)
    const results = summarizePythonResults(findings, plan, { rootDir: paths.e2eDir })
    const passed = Object.values(results.projects).reduce((sum, entry) => sum + entry.passed, 0)
    const failed = Object.values(results.projects).reduce((sum, entry) => sum + entry.failed, 0)
    const summary = { passed, failed, skipped: 0, flaky: 0, didNotRun: results.notRunModules.length }
    const verdict = judgeVerdict({ envExitCode: exitCode, summary })
    return {
      runId: run.runId,
      state: 'finished',
      channel: 'python',
      startedAt: run.startedAt,
      finishedAt,
      args: run.args ?? [],
      logFile: run.logFile,
      verdict,
      verdictNote: VERDICT_NOTE[verdict],
      summary,
      envExitCode: exitCode,
      reportAvailable: results.total > 0,
      htmlReport: null,
      projects: results.projects,
      failures: results.failures,
      skipped: [],
      notRunModules: results.notRunModules,
      ...(results.total === 0 && plan && !results.moduleKnown ? { note: '这份套件的结果不带 module 字段（旧骨架生成），算不出「声明了但没跑到」的模块；只按退出码定结论。' } : {}),
      meta: {
        os: `${os.type()} ${os.arch()}`,
        node: process.version,
        interpreter: run.interpreter ?? null,
        compose: run.compose ?? null,
      },
      logTail: verdict === 'error' ? stripAnsi(readOutput(run)).trim().split(/\r?\n/).slice(-15) : [],
    }
  }
  const rawLog = readOutput(run)
  const output = parseRunOutput(rawLog)
  // 本地轮与远程轮的产物落在不同位置（远程在嵌套目录、meta-remote.json），按这一轮的模式取
  const artifacts = resultPathsFor(paths, run)
  const sharedFresh = isWithinRun(artifacts.results, run, finishedAt)
  const report = readRunFile(paths, run, artifacts.results, 'results.json', finishedAt)
  const results = summarizeResults(report, { rootDir: paths.e2eDir })
  const meta = readRunFile(paths, run, artifacts.meta, run.mode === 'remote' ? REMOTE.metaName : 'meta.json', finishedAt)
  const { summary, envExitCode } = output
  const verdict = judgeVerdict({ envExitCode, summary })
  // 底座机器卫生预检的行与被拦的说明（老底座 / 没走到预检的轮次两块都空）；被拦的行排在 logTail 最前面——
  // 这种轮次没有测试结果，日志尾部的大段起环境输出反而把关键行埋掉
  const preflight = extractPreflight(rawLog)
  const baseTail = verdict === 'error' ? stripAnsi(rawLog).trim().split(/\r?\n/).slice(-15) : []
  return {
    runId: run.runId,
    state: 'finished',
    channel: 'ts',
    startedAt: run.startedAt,
    finishedAt,
    args: run.args,
    logFile: run.logFile,
    verdict,
    verdictNote: VERDICT_NOTE[verdict],
    summary,
    envExitCode,
    // 耗时构成的原料：JSON 报告不在本轮起止之间时都是 null / 空（那一轮没有可用的报告）
    stats: results.stats ?? null,
    actualWorkers: results.actualWorkers ?? null,
    projectTiming: results.projectTiming ?? {},
    reportAvailable: results.total > 0,
    htmlReport: sharedFresh && fs.existsSync(artifacts.htmlReport) ? artifacts.htmlReport : null,
    projects: results.projects,
    failures: results.failures,
    skipped: results.skipped,
    meta,
    preflight,
    logTail: [...preflight.hygieneLines, ...preflight.failureLines, ...baseTail],
  }
}

export async function writeReport(paths, run, status) {
  const { summary } = status
  const ranSkips = status.skipped.filter(item => item.ran)
  // 没有可用的测试结果（预检或起环境就失败、--grep 没命中任何用例）就不分级——哪怕退出码是 0/1，
  // 「全是 0」也不表示通过；退出码不是 0/1（环境或用法错误）同样不分级——哪怕带着一份结果文件也不可信（两通道同判）
  const abnormalExit = status.envExitCode !== null && status.envExitCode !== 0 && status.envExitCode !== 1
  const risk = !status.reportAvailable
    ? classifyRisk({ notRun: true })
    : abnormalExit
      ? classifyRisk({ abnormalExit: true })
      : classifyRisk({
        failures: Math.max(summary.failed, status.failures.length),
        didNotRun: Math.max(summary.didNotRun, status.skipped.length - ranSkips.length),
        // 跑过但跳过的按类分（classifySkip）：本项目隔离 / 底座自带 / 本轮未纳入 / 没写原因，四类互斥
        unexplainedSkips: ranSkips.filter(item => classifySkip(item) === 'unexplained').length,
        explainedSkips: ranSkips.filter(item => classifySkip(item) === 'isolated').length,
        baseIsolated: ranSkips.filter(item => classifySkip(item) === 'base').length,
        scopedSkips: ranSkips.filter(item => classifySkip(item) === 'scoped').length,
      })
  const finishedRun = { ...run, finishedAt: status.finishedAt }
  // 算一次，附录与 report 的输出共用同一份
  const timings = timingsOf({ run: finishedRun, stats: status.stats, actualWorkers: status.actualWorkers, projectTiming: status.projectTiming })
  const markdown = renderResultsMarkdown({
    run: finishedRun,
    output: { summary, envExitCode: status.envExitCode },
    results: {
      projects: status.projects,
      failures: status.failures,
      skipped: status.skipped,
      notRunModules: status.notRunModules ?? [],
    },
    risk,
    meta: status.meta,
    channel: status.channel ?? 'ts',
    timings,
    preflight: status.preflight,
  })
  const reportFile = path.join(paths.runsDir, run.runId, 'results.md')
  fs.writeFileSync(reportFile, markdown)
  return { reportFile, risk, timings }
}

/**
 * 这一轮「有跳过」是不是只因为底座自带的隔离与本轮未纳入的用例（没有本项目隔离、没写原因的跳过、未执行与偶发）。
 * 只在 amber 结论下问；跳过清单缺失（没有可用的 JSON 报告）时按「不是」处理——拿不准就走修复闭环的归因。
 */
export function onlyAsideSkips(status) {
  if (status.verdict !== 'amber') return false
  if ((status.summary?.flaky ?? 0) > 0) return false
  const skipped = status.skipped
  if (!Array.isArray(skipped) || skipped.length === 0) return false
  return skipped.every(item => {
    const kind = classifySkip(item)
    return kind === 'base' || kind === 'scoped'
  })
}

/** report 之后该做什么：三种结论各说各的，预检就失败的那一种要指出路；本轮跑在 H5 上时一律补一句记缺口 */
export function nextStepOf(status) {
  // 底座机器卫生预检拦下的轮次（本套件还有没登记的 Playwright）：这种轮次没有测试结果，不走修复闭环——先清残留再重来
  const failureText = (status.preflight?.failureLines ?? []).join('\n')
  if (/Playwright 还在跑/.test(failureText)) {
    const pids = status.preflight.pids ?? []
    const kill = pids.length > 0
      ? `按预检输出里的 PID 结束它们（Windows \`taskkill /PID ${pids.join(' /PID ')} /T /F\`）`
      : '按预检输出里的 PID 结束它们（Windows `taskkill /PID <PID> /T /F`）'
    return `这一轮被底座的机器卫生预检拦下：本套件还有没登记的 Playwright 在跑，新一轮会和它抢同一个测试库。${kill}，上一轮是编排轮次的话直接执行 cleanup；结束后再跑 detect，确认 machineHygiene 的 stray 已清空，然后重新 start——不要用 --force 硬闯。`
  }
  // 编排器的 web 入口闸中止的轮次（环境阶段管理后台起不来）：没有测试结果，不走修复闭环——按类处置后重来
  const gate = webGateNextStep(failureText)
  if (gate) return gate
  // 被 cleanup 主动结束的轮次（cleanup 先结束本项目还在跑的轮次，并在它的日志里留了标记）：不是故障
  if ((status.logTail ?? []).join('\n').includes(CLEANUP_MARK)) {
    return '这一轮是被 cleanup 主动结束的（见 logTail 末尾），不算一次有效的执行，也不是故障：需要结果就重新 start。'
  }
  let text
  // 测试跑过了就有可对账的用例：覆盖对账在 cleanup 之前做（只读、秒级），报告的覆盖率与未覆盖清单取自它
  const coverage = '先执行 coverage 做覆盖对账（覆盖率与未覆盖清单，退出码 0 才算完成），再 '
  if (status.verdict === 'green') {
    text = `全绿。${coverage}执行 cleanup 收尾，把结论写进报告（格式见 report-format.md）。`
  } else if (status.verdict === 'error') {
    if ((status.channel ?? 'ts') === 'python') {
      text = status.reportAvailable
        ? '测试跑过了，但退出码异常（不是 0/1）：看 logTail 定位（多半是收尾阶段或环境问题），处理后重新起一轮——结果已按不可信处理，不分级。'
        : '这一轮没有跑到测试，不算一次有效的执行：退出码 2 多半是 playwright 没装（pip install playwright && playwright install chromium）或某个用例模块导入失败；看 logTail 定位，处理后重新 start。'
    } else {
      text = status.reportAvailable
        ? '测试跑过了，但环境没有正常收尾：看 logTail 处理收尾阶段的报错，执行 cleanup，确认没有残留后再决定要不要重跑。'
        : '这一轮没有跑到测试，不算一次有效的执行：看 logTail。报「端口被占用…约 1 分钟后释放」是上一轮的端口还在释放期，'
          + '等约 1 分钟重新 start（不要用 --force）；别的报错先修环境再重新 start。'
    }
  } else if (onlyAsideSkips(status)) {
    // 「有跳过」只因为底座自带的隔离 / 本轮未纳入的用例（没带 --with-service 或用 H5 的全量里都有）：不是本轮的问题，不进修复闭环
    const counts = countSkips(status.skipped)
    const parts = []
    if (counts.base > 0) parts.push(`${counts.base} 条底座自带的隔离`)
    if (counts.scoped > 0) parts.push(`${counts.scoped} 条本轮未纳入的用例`)
    text = `没有失败，也没有本项目新增的隔离：跳过的 ${status.skipped.length} 条全是${parts.join('、')}——按本轮范围算全绿，不进修复闭环。${coverage}执行 cleanup 收尾，报告里把这两类单列交代（report-format.md 第 2、4 节）。`
  } else {
    text = `没有全绿。${coverage}按 fix-loop.md 归因：产品问题回工作流修，用例问题改用例；改完先重跑受影响的子集，再跑全量。`
  }
  // 本轮实际跑在 H5 上（meta.json 的 mpRuntime 是权威值）：不管结论如何，报告都要写明运行时并记缺口
  if (status.meta?.mpRuntime === 'h5') {
    text += ' 本轮小程序用例在 H5 运行时上跑：报告的『范围与环境』写明运行时；覆盖对账的 coverage-notes.json 里用 add 加一条「未在产品的最终形态上验证小程序界面」（原因 env-missing，手工测试建议写明要在开发者工具里验哪些页面），未覆盖清单与交付说明都会带上。'
  }
  return text
}

/** cleanup 在被它结束的轮次的 output.log 里留的标记：nextStepOf 认它，报告里不把这种轮次当故障 */
const CLEANUP_MARK = '[orchestrator] 本轮在 cleanup 里被结束'

/** 等进程退出（每 100ms 看一次）；上限用完还活着返回 false */
async function waitProcessExit(pid, pause, timeoutMs = 10_000) {
  for (let waited = 0; waited < timeoutMs && isAlive(pid); waited += 100) await pause(100)
  return !isAlive(pid)
}

/**
 * 本项目还在跑的编排轮次：结束它的进程树、等它真退出，并在它的日志里留一行标记。
 * 不结束它的话，接下来的 env:down 停掉的是它已经起的服务，它的 env:up 接着还会往下拉；底座的进程登记又是按服务名覆盖的，
 * 两轮并发会把对方的服务登记抹掉，留下谁也停不到的孤儿进程（真实项目验证：四轮环境失败的根因）。
 * @returns {Promise<string[]>} 确认结束的 runId
 */
async function stopLiveRuns(paths, { kill = killRunTree, pause = sleep } = {}) {
  const stopped = []
  for (const run of listRuns(paths.runsDir)) {
    if (!isRunAlive(run)) continue
    try {
      fs.appendFileSync(run.logFile, `\n${CLEANUP_MARK}（PID ${run.pid}）——不是故障；要结果就重新 start。\n`)
    } catch {
      // 日志写不进去不影响结束进程
    }
    if (endRun(run, kill) && await waitProcessExit(run.pid, pause)) stopped.push(run.runId)
  }
  return stopped
}

/**
 * 全机进程清单 [{ pid, command }]：Windows 走 PowerShell 的 CIM（wmic 在新系统上已移除），类 Unix 走 ps。
 * 取不到（命令不存在、超时、输出不是约定的格式）返回 null——调用方只记 note，不挡 cleanup。
 */
async function listAllProcesses() {
  if (process.platform === 'win32') {
    const out = await capture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_Process -Property ProcessId,CommandLine | ConvertTo-Json -Compress'], 30000)
    if (!out.ok) return null
    try {
      const parsed = JSON.parse(out.stdout)
      const rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : []
      return rows.map(row => ({ pid: row.ProcessId, command: String(row.CommandLine ?? '') }))
    } catch {
      return null
    }
  }
  const out = await capture('ps', ['-eo', 'pid=,args='], 15000)
  if (!out.ok) return null
  return out.stdout.split(/\r?\n/)
    .map(line => line.trim().match(/^(\d+)\s+(.+)$/))
    .filter(Boolean)
    .map(hit => ({ pid: Number(hit[1]), command: hit[2] }))
}

/** 命令行的可执行文件名（小写、不含目录）：第一个词，带引号时到引号为止 */
function executableOf(command) {
  const text = String(command ?? '').trim()
  const token = text.startsWith('"') ? (text.slice(1).match(/^[^"]*/)?.[0] ?? '') : (text.match(/^\S*/)?.[0] ?? '')
  return token.replace(/^.*[\\/]/, '').toLowerCase()
}

/**
 * 从全机进程清单里挑出「底座为这个项目起的服务进程」（纯函数）。processList 是 listAllProcesses 的输出；dirs 是本项目的
 * 绝对路径（项目根、e2e 目录、管理后台与小程序前端——嵌套布局里前端不在项目根下面），Windows 不分大小写。
 * 签名按底座的启动方式（契约：底座 lib/services.mjs 的启动描述）分两类：
 *   命令行带项目路径的——node + env/lib/wechat-stub.mjs（微信接口桩）、带 --strictPort 的前端开发服务器（底座一律带；
 *   使用者自己 npm run dev 不带，不会被挑中）、e2e/node_modules 下的 Playwright（用例进程）；
 *   命令行不带路径的——后端与 Service 是以发布目录为 cwd 起的 `dotnet <程序集>.dll`，按 dllNames（发布目录顶层的 *.dll）认；
 *   别的 dotnet（build / publish / MSBuild 节点）的程序集不在发布目录里，不挑。
 * 可执行文件这一层不能省：排障用的 shell 命令行里也常有项目路径和 .e2e-runtime。自己与父进程不挑。
 * @param {{ pid: number, command: string }[]} processList
 * @param {string[]} dirs
 * @param {{ dllNames?: Iterable<string>, e2eDir?: string, minigramDir?: string }} [options] dllNames 不给就不按程序集名认 dotnet
 * @returns {{ pid: number, kind: 'backend' | 'wechat-stub' | 'web' | 'minigram' | 'playwright' }[]}
 */
export function matchProjectProcesses(processList, dirs, { dllNames = [], e2eDir, minigramDir } = {}) {
  const win = process.platform === 'win32'
  const norm = value => (win ? String(value).toLowerCase() : String(value)).replace(/\\/g, '/')
  const keys = (Array.isArray(dirs) ? dirs : []).map(dir => norm(pathKey(dir)))
  const dlls = new Set([...dllNames].map(name => norm(String(name).replace(/^.*[\\/]/, ''))))
  const miniKey = minigramDir ? norm(pathKey(minigramDir)) : null
  const playwrightKeys = e2eDir ? ['playwright/', '@playwright/test/'].map(seg => `${norm(pathKey(e2eDir))}/node_modules/${seg}`) : []
  const found = []
  for (const item of Array.isArray(processList) ? processList : []) {
    const pid = item?.pid
    const command = String(item?.command ?? '')
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || pid === process.ppid || !command) continue
    const exe = executableOf(command)
    const kind = exe === 'dotnet' || exe === 'dotnet.exe' ? backendKind(command)
      : exe === 'node' || exe === 'node.exe' ? nodeKind(norm(command)) : null
    if (kind) found.push({ pid, kind })
  }
  return found

  /** `dotnet <程序集>.dll`：程序集是发布目录顶层的才认（命令行里没有项目路径，别的项目同名的不在本项目的发布目录里） */
  function backendKind(command) {
    const arg = (command.trim().replace(/^"[^"]*"\s*/, '').replace(/^\S*\s+/, '').match(/^\S+/)?.[0] ?? '').replace(/^"|"$/g, '')
    return /\.dll$/i.test(arg) && dlls.has(norm(arg.replace(/^.*[\\/]/, ''))) ? 'backend' : null
  }
  function nodeKind(text) {
    if (!keys.some(key => text.includes(key))) return null
    if (/[\\/]env[\\/]lib[\\/]wechat-stub\.mjs\b/.test(text)) return 'wechat-stub'
    if (playwrightKeys.some(key => text.includes(key))) return 'playwright'
    if (/--strictPort\b/i.test(text)) return miniKey && text.includes(miniKey) ? 'minigram' : 'web'
    return null
  }
}

/** 本项目的绝对路径（项目根、e2e 目录、管理后台与小程序前端），连同真实路径——进程命令行里出现哪个都算本项目 */
function projectProcessDirs(info) {
  const dirs = new Set([info.root, info.paths.e2eDir])
  for (const rel of [info.layout?.web, info.layout?.minigram]) if (rel) dirs.add(path.resolve(info.root, rel))
  for (const dir of [...dirs]) {
    try {
      dirs.add(fs.realpathSync.native(dir))
    } catch {
      // 目录不存在就按原样比
    }
  }
  return [...dirs]
}

/** 发布目录顶层的程序集名：底座以发布目录为 cwd 起 `dotnet <程序集>.dll`（后端与 Service），命令行里没有路径，按它认 */
function publishedDllNames(info) {
  try {
    return fs.readdirSync(path.join(info.paths.e2eDir, '.e2e-runtime', 'backend')).filter(name => /\.dll$/i.test(name))
  } catch {
    return []
  }
}

/**
 * 按底座的启动签名结束登记之外的本项目服务进程（env:down 之后还活着的那些）。
 * listProcesses / kill / sleep 可注入（单测）。列不出进程返回 unknown，不挡 cleanup。
 */
async function sweepProjectProcesses(info, { listProcesses: list = listAllProcesses, kill = killRunTree, pause = sleep } = {}) {
  let processes
  try {
    processes = await list()
  } catch {
    processes = null
  }
  if (!Array.isArray(processes)) return { killed: [], failed: false, unknown: true }
  const killed = []
  let failed = false
  const options = { dllNames: publishedDllNames(info), e2eDir: info.paths.e2eDir, minigramDir: info.layout?.minigram ? path.resolve(info.root, info.layout.minigram) : undefined }
  for (const item of matchProjectProcesses(processes, projectProcessDirs(info), options)) {
    let done = false
    try {
      done = kill(item.pid) === true && await waitProcessExit(item.pid, pause)
    } catch {
      done = false
    }
    if (done) killed.push(`${item.kind}（PID ${item.pid}）`)
    else failed = true
  }
  return { killed, failed, unknown: false }
}

export async function cleanupProject(projectRoot, {
  runCompose, stateDir: stateDirPath, listProcesses, kill = killRunTree, sleep: pause = sleep,
} = {}) {
  const info = inspectProject(projectRoot)
  const { paths } = info
  if (info.channel === 'python') {
    // Python 通道：只停本轮接管的 compose 服务（run.json 里 startedByRun 为真才停；stop 幂等，重复无害），
    // 不碰底座的端口 / 容器 / 进程登记——那些是 TS 底座的概念。仍在跑的轮次只报告，不强杀。
    const notes = []
    const latest = listRuns(paths.runsDir).at(-1)
    let composeStopped = []
    let stopFailed = false
    if (latest?.compose?.startedByRun && latest.compose.file) {
      if (runCompose === undefined) runCompose = await resolveComposeRun()
      if (!runCompose) {
        stopFailed = true
        notes.push('compose 命令不可用，没法停本轮起的依赖服务；确认后手动 stop（不要 down）。')
      } else {
        const stop = await runCompose(['-f', latest.compose.file, 'stop', ...(latest.compose.startedServices ?? [])], 120_000)
        if (!stop.ok) {
          stopFailed = true
          notes.push(`compose stop 失败（${stop.stderr || stop.stdout || '未知错误'}）：确认这些服务是否需要手动停。`)
        } else {
          composeStopped = latest.compose.startedServices ?? []
        }
      }
    }
    const leftovers = await findLeftovers(paths, { channel: 'python' })
    if (leftovers.runningRuns.length > 0) notes.push(`还有编排轮次在跑（${leftovers.runningRuns.join('、')}）：等它结束或确认卡死后手动结束进程，再确认无残留。`)
    return {
      downExitCode: 0,
      composeStopped,
      leftovers,
      notes,
      // 停不掉本轮起的服务也算没清干净（退出码 1，notes 里有原因）；停成功不算残留
      empty: leftovers.empty && !stopFailed,
    }
  }
  if (!info.entryExists) {
    throw new Error(`「${paths.e2eDir}」下没有 env/e2e-env.mjs，不是完整的测试底座，无法调用 env:down。请人工确认没有残留的测试进程与容器。`)
  }
  // 1. 本项目还在跑的编排轮次：先结束（在它的日志里留标记），等它真退出再关环境
  const stoppedRuns = await stopLiveRuns(paths, { kill, pause })
  // 远程轮（最近一轮 run.json 的 mode === 'remote'）：没有本地环境可关——不调 env:down、不扫本机端口 / 服务、不向平台发任何请求，
  // 只结束在跑的轮次、把 e2e.local.env 恢复成远程轮之前的样子、核对本机无残留进程。
  // 只看最近一轮：远程轮之后又跑过本地轮的，环境是本地轮的，照常 env:down
  const latest = listRuns(paths.runsDir).at(-1)
  if (latest?.mode === 'remote') {
    const restored = restoreRemoteEnv(info, latest.remoteEnv)
    const leftovers = await findLeftovers(paths, { ports: [], external: true, channel: 'ts' })
    const notes = []
    if (stoppedRuns.length > 0) notes.push(`已先结束本项目还在跑的远程轮次（${stoppedRuns.join('、')}）：它们的 output.log 里有「${CLEANUP_MARK}」标记，不算故障。`)
    if (restored.note) notes.push(restored.note)
    notes.push('远程目标轮没有本地环境：不调 env:down、不碰共享实例、不向平台发请求；本机只确认没有残留的编排进程。')
    if (leftovers.liveProcesses.length > 0) notes.push(`底座登记的进程还活着（${leftovers.liveProcesses.join('、')}）：多半是别的本地轮留下的，与远程轮无关；确认后手动结束。`)
    return {
      downExitCode: 0,
      stoppedRuns,
      killedProcesses: [],
      leftovers,
      notes,
      empty: leftovers.empty,
    }
  }
  // 2. 底座的 env:down：按登记停服务
  const down = spawnSync(process.execPath, [paths.entry, 'down'], { cwd: paths.e2eDir, stdio: 'inherit', windowsHide: true })
  // 3. 登记之外的残留：按底座的启动签名结束本项目的服务进程（两轮并发时登记互相覆盖留下的）；使用者自己起的 dev 服务器不在签名之内
  const sweep = await sweepProjectProcesses(info, { listProcesses, kill, pause })
  // 按底座实际生效的配置查残留（隔离文件 < e2e.local.env < 进程环境变量）；多项目并行的项目连同槽位派生的
  // 微信接口桩 / Service / 微信自动化端口一起查
  const effectiveEnv = info.effectiveEnv
  const external = Boolean(effectiveEnv.E2E_PG_HOST || effectiveEnv.E2E_REDIS_HOST)
  const sharedInfraMode = info.supportsIsolation && !info.manualExternal
  const slot = info.supportsIsolation
    ? (listSlotClaims(stateDirPath ?? stateDir()).find(claim => claim.projectKey === canonicalPath(paths.e2eDir))?.slot ?? null)
    : null
  const leftovers = await findLeftovers(paths, {
    ports: resolvePorts(effectiveEnv, { withMinigram: Boolean(info.layout.minigram), slot }),
    composeProject: effectiveEnv.E2E_COMPOSE_PROJECT || DEFAULT_COMPOSE_PROJECT,
    external,
  })
  const notes = []
  if (stoppedRuns.length > 0) notes.push(`已先结束本项目还在跑的编排轮次（${stoppedRuns.join('、')}）：它们的 output.log 里有「${CLEANUP_MARK}」标记，不算故障。`)
  if (sweep.killed.length > 0) notes.push(`已结束进程登记之外的本项目服务进程：${sweep.killed.join('、')}（多半是两轮并发时登记互相覆盖留下的）。`)
  if (sweep.failed) notes.push('有登记之外的本项目服务进程没能结束（多半没权限）：按下面的端口 / 进程提示手动结束。')
  if (sweep.unknown) notes.push('列不出全机进程（PowerShell / ps 不可用）：没法按启动签名清登记之外的残留；下一轮起不来时先查 .e2e-runtime 下被占用的目录与端口。')
  if (sharedInfraMode) {
    notes.push('共享测试基础设施（thirdnet-e2e-shared，127.0.0.1:55450 / 56395）由编排器统一管理，cleanup 不停止它——别的项目可能正在用。确认所有项目都跑完、要释放端口时执行 infra down。')
  }
  if (leftovers.containersUnknown && !external) notes.push('docker 命令不可用，没法确认底座的一次性容器是否已经销毁。')
  if (leftovers.liveProcesses.length > 0) notes.push('env:down 已经执行，但底座登记的进程还活着：多半是别的套件目录起的，确认后手动结束。')
  if (leftovers.ports.length > 0) notes.push('端口仍被占用：用 netstat -ano | findstr :<端口> 找到占用进程，确认与本项目无关后结束它；刚被正常关闭的连接约 1 分钟后自行释放。只按端口 / 进程号结束，不要 taskkill /IM 按映像名全杀。')
  return { downExitCode: down.status ?? 1, stoppedRuns, killedProcesses: sweep.killed, leftovers, notes, empty: leftovers.empty && !sweep.failed }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function emit(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

function fail(error) {
  process.stderr.write(`${stripAnsi(error?.message ?? String(error))}\n`)
  process.exitCode = 2
}

/**
 * infra 子命令：共享测试基础设施的查看 / 拉起 / 停止。返回 { exitCode, output }，由 main 负责输出。
 * down 时机器上还有存活的 E2E 轮次不拦——照样停，notes 里点名（调用方看过后自己决定要不要重来）。
 * deps 可注入（单测）：runCompose / isPortBusy / sleep 换掉真实 compose 与端口探测，stateDir 换掉状态目录。
 */
export async function runInfraAction({ action, purge = false }, { runCompose, isPortBusy, sleep, stateDir: stateDirPath } = {}) {
  const infra = ISOLATION.sharedInfra
  const base = { command: 'infra', action, composeProject: infra.composeProject }
  const endpoints = { postgres: `${infra.pgHost}:${infra.pgPort}`, redis: `${infra.redisHost}:${infra.redisPort}` }
  if (action === 'status') {
    const status = await sharedInfraStatus({ runCompose })
    const next = status.state === 'running'
      ? (status.ready ? '已在运行且就绪：直接 start / deploy，会复用它。' : '还在启动：start / deploy 会等它就绪，不用手工处理。')
      : status.state === 'unknown'
        ? '状态未知：确认 Docker 在运行、Docker Compose 可用后重跑 infra status。'
        : 'start / deploy 时会自动拉起，不必手工 up。'
    return { exitCode: status.state === 'unknown' ? 2 : 0, output: { ...base, ...status, endpoints, notes: [], next } }
  }
  if (action === 'up') {
    const ensured = await ensureSharedInfra({ runCompose, isPortBusy, sleep })
    return {
      exitCode: 0,
      output: { ...base, state: ensured.state, ready: true, reused: ensured.reused, started: ensured.started, endpoints, notes: [], next: '直接 start / deploy：它们会复用这套实例。' },
    }
  }
  const alive = pruneRunLeases(stateDirPath ?? stateDir(), { isAlive: leaseAlive })
  const stopped = await stopSharedInfra({ purge, runCompose })
  const notes = []
  if (alive.length > 0) {
    const suites = [...new Set(alive.map(lease => path.basename(path.dirname(lease.projectKey)) || lease.projectKey))]
    notes.push(`机器上还有 ${alive.length} 轮 E2E 在跑（套件目录：${suites.join('、')}）：共享的 PostgreSQL / Redis 停掉后它们会连不上数据层。确认这些轮次可以作废再执行；要等它们结束就先别 down。`)
  }
  if (purge) notes.push('--purge 连数据卷一起删：所有项目的测试库都没了，下次 start 会重新建库并重跑数据初始化。')
  return {
    exitCode: stopped.stopped ? 0 : 2,
    output: { ...base, ...stopped, endpoints, notes, next: stopped.stopped ? '共享测试基础设施已停止；单个项目的 cleanup 从不停它。' : '' },
  }
}

// ----------------------------------------------------------------------------
// 入口
// ----------------------------------------------------------------------------

export async function main(argv, { stdout = emit, webGate = enforceWebGate } = {}) {
  // deploy 在 parseArgs 之前分流：它的 --mp-runtime 认 auto（按 wechat 处理），与 start 的取值校验不同
  if ((argv[0] ?? '') === 'deploy') {
    const deploy = parseDeployArgs(argv)
    const detected = await detectProject(deploy.root)
    // 不做 detect 阻断项前置：环境检查交给底座 deploy 自己的预检，老底座的「不支持一键部署」不会被别的阻断项盖住
    const code = await deployProject(detected, { mpRuntime: deploy.mpRuntime })
    process.exitCode = code
    return { projectRoot: detected.projectRoot, e2eDir: detected.e2eDir, mpRuntime: deploy.mpRuntime, exitCode: code }
  }
  // infra 同样在 parseArgs 之前分流：它没有 <项目根>，也不属于哪一个项目
  if ((argv[0] ?? '') === 'infra') {
    const { exitCode, output } = await runInfraAction(parseInfraArgs(argv))
    stdout(output)
    process.exitCode = exitCode
    return output
  }
  const options = parseArgs(argv)
  if (options.command === 'detect') {
    const detected = await detectProject(options.projectRoot, {
      python: options.python,
      remoteTarget: options.remoteTarget,
      remoteOptions: { remoteCredentials: options.remoteCredentials },
    })
    stdout(detected)
    process.exitCode = detected.blocking.length > 0 ? 2 : 0
    return detected
  }
  if (options.command === 'env') {
    const done = envExternal(options)
    stdout(done)
    process.exitCode = 0
    return done
  }
  const paths = inspectProject(options.projectRoot).paths
  if (options.command === 'start') {
    const { run, hints } = await startRun(options.projectRoot, options)
    const started = {
      ...run,
      state: 'running',
      hints,
      next: `轮次已后台启动。用 wait --run-id ${run.runId} 等它结束（放进后台任务），结束后依次执行 report、cleanup。`,
    }
    stdout(started)
    process.exitCode = 0
    return started
  }
  if (options.command === 'cleanup') {
    const cleaned = await cleanupProject(options.projectRoot)
    stdout(cleaned)
    process.exitCode = cleaned.downExitCode === 0 && cleaned.empty ? 0 : 1
    return cleaned
  }
  if (options.command === 'coverage') {
    // 覆盖对账的实现都在 e2e-coverage.mjs；这里只把它要用的几个内部函数交过去（读项目、挑轮次、取结果）
    const covered = await runCoverage(options.projectRoot, { runId: options.runId, notes: options.notes }, { inspectProject, pickRun, collectStatus, readRunFile, extractTestId, resultPathsFor })
    stdout(covered)
    process.exitCode = covered.exitCode
    return covered
  }
  const deadline = Date.now() + options.timeoutSec * 1000
  // 轮次在进入循环前定下来：等待期间若有人又起了一轮，不能悄悄换成那一轮
  const run = pickRun(paths, options.runId)
  let status
  for (;;) {
    status = await collectStatus(paths, run)
    if (status.state === 'finished' || options.command !== 'wait') break
    // web 入口闸：环境阶段发现入口模块转译错误就中止本轮。中止后等进程真的退出（最多几秒）立刻重取状态，不让 wait 白等一个轮询间隔；
    // 没结束掉就照常走下面的等待，下次轮询再试
    if (await webGate(paths, run)) {
      for (let waited = 0; waited < 5 && isAlive(run.pid); waited++) await sleep(1000)
      if (!isAlive(run.pid)) continue
    }
    if (Date.now() >= deadline) {
      stdout({ ...status, waitedSeconds: Math.round(options.timeoutSec), next: '等满了 --timeout 这一轮还没结束：再执行一次 wait 继续等，不要重复 start。' })
      process.exitCode = 3
      return status
    }
    await sleep(Math.max(1, options.intervalSec) * 1000)
  }
  if (options.command === 'report') {
    if (status.state === 'running') throw new Error(`轮次 ${run.runId} 还在跑，等它结束后再出报告。`)
    const { reportFile, risk, timings } = await writeReport(paths, run, status)
    const reported = {
      runId: run.runId,
      reportFile,
      verdict: status.verdict,
      verdictNote: status.verdictNote,
      summary: status.summary,
      risk,
      timings,
      htmlReport: status.htmlReport,
      failures: status.failures,
      skipped: status.skipped,
    logTail: status.logTail,
    next: nextStepOf(status),
  }
    stdout(reported)
    process.exitCode = status.verdict === 'green' ? 0 : 1
    return reported
  }
  stdout(status)
  process.exitCode = status.state === 'running' ? 3 : status.verdict === 'green' ? 0 : 1
  return status
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (invokedDirectly) {
  main(process.argv.slice(2)).catch(fail)
}
