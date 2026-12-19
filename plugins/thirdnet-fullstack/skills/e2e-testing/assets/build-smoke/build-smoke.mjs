// build-smoke.mjs —— 生产构建产物冒烟（TS 通道；Playwright 跑在底座的 Vite dev server 上，不经过生产构建）。
// 从技能的 assets/build-smoke/ 拷进轮次目录再跑，判定不要改写——标准与步骤见 references/production-build.md。
// 用法：node build-smoke.mjs --base <静态服务地址> --e2e-dir <e2e 目录> --route <路由> [--route …]
//       [--routes <routes.json>] --expect <expect.json> [--content <主内容区容器>] [--login <login.json>]
//       [--root "#app"] [--allow <子串>…] [--out <build-smoke.json>]
// 账号口令只走环境变量 E2E_SMOKE_USERNAME / E2E_SMOKE_PASSWORD（命令行传口令会留在会话记录里）。
// 浏览器用 e2e/ 那份 Playwright 自带的；本机没装它对应的浏览器版本时，用 E2E_SMOKE_CHANNEL=chrome（或 msedge）走系统浏览器。
// 退出码：0 全部通过；1 有页面冒烟失败；2 用法或前置条件错误（找不到 playwright、路由缺页面标识、登录没成功）。
import { createRequire } from 'node:module'
import path from 'node:path'
import fs from 'node:fs'

const REJECTION_TAG = '[e2e-unhandledrejection]'
// 动态 import 的 chunk 求值时抛错，错误以 rejection 的形式回到路由器，不触发 pageerror——
// 用初始化脚本把 unhandledrejection 转成带标记的 console.error，和路由器自己打的 console.error 一起收
const REJECTION_HOOK = `window.addEventListener('unhandledrejection', event => {
  const reason = event.reason
  const detail = reason instanceof Error ? (reason.stack || reason.message) : String(reason)
  console.error(${JSON.stringify(REJECTION_TAG)} + ' ' + detail)
})`

const TIMEOUT_MS = 15000
const KEYS = {
  '--base': 'base',
  '--e2e-dir': 'e2eDir',
  '--routes': 'routesFile',
  '--login': 'loginFile',
  '--expect': 'expectFile',
  '--content': 'content',
  '--root': 'root',
  '--out': 'out',
}

function parseArgs(argv) {
  const args = { route: [], allow: [] }
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]
    const value = argv[i + 1]
    if (key === '--route' || key === '--allow') args[key.slice(2)].push(value)
    else if (KEYS[key]) args[KEYS[key]] = value
    else throw new Error(`不认识的参数：${key}（每个参数都带一个值）`)
  }
  return args
}

function readJson(file, what) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`${what}读不出来（${file}）：${error.message}`)
  }
}

// playwright 从被测项目的 e2e/ 里解析（那里一定装了）；本脚本放在轮次目录，自己不带依赖
function loadPlaywright(e2eDir) {
  const require = createRequire(path.join(path.resolve(e2eDir), 'package.json'))
  for (const name of ['playwright', '@playwright/test']) {
    try {
      return require(name)
    } catch {
      // 换下一个包名
    }
  }
  throw new Error(`在 ${e2eDir} 下找不到 playwright / @playwright/test：先在 e2e/ 里 npm install`)
}

// 四类信号：console error、pageerror、requestfailed、unhandledrejection（经钩子转成 console error）。
// 白名单按整行匹配（报错原文加来源 URL）：浏览器打的「Failed to load resource」原文里没有地址，只按原文匹配就放行不了指定的第三方资源
function createHealth(page, allow) {
  const state = { consoleErrors: [], pageErrors: [], requestFailures: [] }
  const ignored = line => allow.some(sub => line.includes(sub))
  // 主框架每导航一次换一个文档代号。上一个文档还在途的请求会被这次导航取消（net::ERR_ABORTED），不算这个页面的；
  // 真正加载失败的 chunk 是当前文档发起的。取消事件可能先于导航提交到达，所以导航发起时（leave）就先换代号
  let generation = 0
  const requestGeneration = new Map()
  const release = request => requestGeneration.delete(request)
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) generation += 1
  })
  page.on('request', request => requestGeneration.set(request, generation))
  page.on('requestfinished', release)
  page.on('console', message => {
    if (message.type() !== 'error') return
    const location = message.location()
    // 浏览器给 favicon 的 404 与被测前端无关；别的「Failed to load resource」不放过——chunk 的 404 就是这个样子
    if (/\/favicon\.ico$/.test(location.url ?? '')) return
    const line = `${message.text()}${location.url ? `（${location.url}${location.lineNumber ? `:${location.lineNumber}` : ''}）` : ''}`
    if (ignored(line)) return
    state.consoleErrors.push(line)
  })
  page.on('pageerror', error => state.pageErrors.push(String(error.stack || error)))
  page.on('requestfailed', request => {
    const fromPreviousDocument = (requestGeneration.get(request) ?? generation) < generation
    release(request)
    const error = request.failure()?.errorText ?? ''
    const type = request.resourceType()
    // 被取消的请求不算缺陷的情况：非脚本 / 样式，或属于上一个文档。当前文档的脚本 / 样式加载失败是 chunk 加载失败的直接信号，不放过
    if (error.includes('ERR_ABORTED') && (!['script', 'stylesheet'].includes(type) || fromPreviousDocument)) return
    const line = `${request.method()} ${type} ${request.url()} → ${error}`
    if (ignored(line)) return
    state.requestFailures.push(line)
  })
  return {
    reset: () => {
      for (const list of Object.values(state)) list.length = 0
    },
    leave: () => {
      generation += 1
    },
    problems: () => [
      ...state.consoleErrors.map(text => `console.error：${text}`),
      ...state.pageErrors.map(text => `pageerror：${text}`),
      ...state.requestFailures.map(text => `requestfailed：${text}`),
    ],
  }
}

// 轮询等节点有内容：应用启动、路由 chunk 加载都要时间，只看一眼会把启动慢的页面误判成白屏
async function hasContent(locator) {
  const deadline = Date.now() + TIMEOUT_MS
  do {
    const filled = await locator
      .first()
      .evaluate(el => el.children.length > 0 || el.textContent.trim().length > 0, undefined, { timeout: Math.max(0, deadline - Date.now()) })
      .catch(() => false)
    if (filled === true) return true
    await new Promise(resolve => setTimeout(resolve, 200))
  } while (Date.now() < deadline)
  return false
}

// URL 落在预期页面不算渲染：应用根节点要有内容，主内容区有这个页面特有的标识。
// 标识限定在主内容区（--content）——布局外壳、侧边栏在主内容为空时照样渲染，侧边栏的菜单文字还与页面标题同名
async function renderProblems(page, { root, content, marker }, notes) {
  if (!(await hasContent(page.locator(root)))) return [`页面主体未渲染（白屏：${root} 不存在或为空）`]
  const area = content ? page.locator(content) : null
  if (area && !(await hasContent(area))) return [`主内容区未渲染（${content} 不存在或为空）：外壳渲染了，这个页面没有`]
  const target = (area ?? page).locator(marker)
  const visible = await target.first().waitFor({ state: 'visible', timeout: TIMEOUT_MS }).then(() => true, () => false)
  if (!visible) {
    return [
      `页面标识不可见：${marker}——主内容区没有这个页面该有的东西${content ? `（已限定在 ${content} 内，标识里不要再重复写主内容区容器；侧边栏的菜单文字同名，不能当标识）` : ''}`,
    ]
  }
  const matches = await target.count()
  if (matches > 1) notes.push(`标识「${marker}」匹配到 ${matches} 个元素：确认它指的是主内容区，不是侧边栏 / 标签页上的同名文字`)
  return []
}

const count = (problems, kind) => problems.filter(problem => problem.startsWith(kind)).length
const brief = text => (text.length > 300 ? `${text.slice(0, 300)}…` : text)

function renderMarkdown(base, rows) {
  const failed = rows.filter(row => !row.ok)
  const notes = rows.flatMap(row => row.notes.map(note => `- ${row.route}：${note}`))
  const lines = [
    '# 生产构建产物冒烟',
    '',
    `被测：${base}；路由 ${rows.length} 条；通过 ${rows.length - failed.length} / 失败 ${failed.length}`,
    '',
    '| 路由 | 页面主体 | console.error | pageerror | requestfailed | 结论 |',
    '| --- | --- | --- | --- | --- | --- |',
  ]
  for (const row of rows) {
    lines.push(`| ${row.route} | ${row.pageState} | ${count(row.problems, 'console.error')} | ${count(row.problems, 'pageerror')} | ${count(row.problems, 'requestfailed')} | ${row.ok ? '通过' : '失败'} |`)
  }
  if (failed.length > 0) {
    lines.push('', '## 失败明细', '')
    for (const row of failed) {
      lines.push(`### ${row.route}`, '', ...row.problems.map(problem => `- ${brief(problem)}`), '')
    }
  }
  if (notes.length > 0) lines.push('## 提示', '', ...notes, '')
  return lines.join('\n')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.base || !args.e2eDir) {
    throw new Error('用法：node build-smoke.mjs --base <静态服务地址> --e2e-dir <e2e 目录> --route <路由> [--route …] --expect <expect.json>')
  }
  const base = args.base.replace(/\/+$/, '')
  if (args.route.length === 0 && !args.routesFile) throw new Error('没给路由：用 --route <路由>（可多次），或 --routes 指一个字符串数组')
  const routes = args.route.length > 0 ? args.route : readJson(args.routesFile, '路由清单')
  if (!Array.isArray(routes) || routes.length === 0) throw new Error('路由清单是空的：用 --route 给，或 --routes 指一个字符串数组')
  for (const route of routes) {
    if (typeof route !== 'string' || !route.startsWith('/')) {
      const rewritten = /^[A-Za-z]:[\\/]/.test(String(route))
      throw new Error(`路由要以 / 开头：${String(route)}${rewritten ? '（Git Bash 把 / 开头的参数当成路径改写了——路由改用 --routes <routes.json> 传，或命令前加 MSYS_NO_PATHCONV=1）' : ''}`)
    }
  }
  // 每条路由都要有页面特有的标识：没有它只能看根节点非空，而布局外壳在主内容为空时照样渲染——那种页面会被判成通过
  const expect = args.expectFile ? readJson(args.expectFile, '页面标识表') : {}
  const missing = routes.filter(route => typeof expect[route] !== 'string' || expect[route].trim() === '')
  if (missing.length > 0) {
    throw new Error(
      `这些路由没有页面特有的标识（expect.json），没法判断主内容区渲染了没有：${missing.join('、')}——给每条路由补一个` +
        `（加 --content <主内容区容器> 后写 text=订单管理 即可；不加就写成 main h1:has-text("订单管理")。侧边栏的菜单文字同名，不能当标识），` +
        `或把验不了的路由从清单里去掉（去掉的页面算没冒烟）`,
    )
  }
  const login = args.loginFile ? readJson(args.loginFile, '登录配置') : null
  const root = args.root ?? '#app'
  const content = args.content

  const { chromium } = loadPlaywright(args.e2eDir)
  const browser = await chromium.launch({ headless: true, ...(process.env.E2E_SMOKE_CHANNEL ? { channel: process.env.E2E_SMOKE_CHANNEL } : {}) })
  try {
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
    await context.addInitScript(REJECTION_HOOK)
    const page = await context.newPage()
    const health = createHealth(page, args.allow)

    if (login) {
      const username = process.env[login.usernameEnv ?? 'E2E_SMOKE_USERNAME']
      const password = process.env[login.passwordEnv ?? 'E2E_SMOKE_PASSWORD']
      if (!username || !password) throw new Error('没给账号口令：用环境变量 E2E_SMOKE_USERNAME / E2E_SMOKE_PASSWORD 传')
      await page.goto(base + login.path, { waitUntil: 'domcontentloaded' }).catch(error => {
        throw new Error(`打不开登录页 ${base}${login.path}：${error.message.split('\n')[0]}（静态服务没起来，或 --base 写错了）`)
      })
      // 表单元素可见可操作才算登录页渲染了：找不到就是失败，连同登录页上收到的报错一起报
      const step = (what, run) =>
        run().catch(error => {
          throw new Error(`登录页上${what}失败：${error.message.split('\n')[0]}——核对 login.json 的选择器。控制台报错：${health.problems().join('；') || '无'}`)
        })
      await step('填账号', () => page.fill(login.user, username))
      await step('填口令', () => page.fill(login.password, password))
      await step('点登录', () => page.click(login.submit))
      const landed = await (login.success
        ? page.locator(login.success).first().waitFor({ state: 'visible', timeout: TIMEOUT_MS })
        : page.waitForURL(url => !url.pathname.startsWith(login.path), { timeout: TIMEOUT_MS })
      ).then(() => true, () => false)
      if (!landed) {
        throw new Error(`登录没有成功（没跳离登录页${login.success ? `，也没见到 ${login.success}` : ''}）——核对登录配置的选择器与账号口令。控制台报错：${health.problems().join('；') || '无'}`)
      }
    }

    const rows = []
    const notes = new Map(routes.map(route => [route, []]))
    const scope = () => (content ? page.locator(content) : page)
    for (const route of routes) {
      health.reset()
      // 整页进入（不是站内跳转）：和用户直接打开这个地址一样，页面 chunk 是现场加载的
      health.leave()
      const opened = await page.goto(base + route, { waitUntil: 'domcontentloaded' }).then(
        () => [],
        error => [`导航失败：${base}${route} → ${error.message.split('\n')[0]}`],
      )
      const problems = [...opened, ...(opened.length === 0 ? await renderProblems(page, { root, content, marker: expect[route] }, notes.get(route)) : [])]
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {})
      const all = [...problems, ...health.problems()]
      if (opened.length === 0 && all.length === 1 && all[0].startsWith('页面主体未渲染')) {
        all.push('没有捕获到任何报错——常见原因：路由器注册了 onError（如接了监控上报）时，首次导航失败的错误不往控制台打，整页进入连外壳都不渲染；也可能 --root 写得不对（页面其实渲染了）。看监控上报，或临时在 onError 里 console.error，拿原始报错')
      }
      const blank = problems.some(problem => problem.startsWith('页面主体未渲染'))
      const missingMarker = problems.some(problem => problem.startsWith('主内容区未渲染') || problem.startsWith('页面标识不可见'))
      const pageState = opened.length > 0 ? '未打开' : blank ? '白屏' : missingMarker ? '内容缺失' : '已渲染'
      rows.push({ route, pageState, ok: all.length === 0, problems: all, notes: notes.get(route) })
      if (opened.length > 0) continue
      // 别的路由的标识在本页也可见，说明它不是那个页面特有的（多半匹配到了侧边栏 / 标签页上的同名文字）
      for (const other of routes) {
        if (other === route || notes.get(other).some(note => note.includes('上也可见'))) continue
        const alsoHere = await scope().locator(expect[other]).first().isVisible().catch(() => false)
        if (alsoHere) notes.get(other).push(`标识「${expect[other]}」在 ${route} 上也可见：它不是 ${other} 特有的，证明不了 ${other} 渲染了——把它限定到主内容区（--content，或标识里带上主内容区容器）`)
      }
    }

    const markdown = renderMarkdown(base, rows)
    if (args.out) {
      fs.writeFileSync(args.out, JSON.stringify({ base, routes, rows }, null, 2), 'utf8')
      // 冒烟记录由脚本自己落盘：不走 shell 重定向（PowerShell 的 > 会写成 UTF-16）
      fs.writeFileSync(`${args.out.replace(/\.json$/i, '')}.md`, `${markdown}\n`, 'utf8')
    }
    console.log(markdown)
    return rows.every(row => row.ok) ? 0 : 1
  } finally {
    await browser.close()
  }
}

main().then(
  code => {
    process.exitCode = code
  },
  error => {
    console.error(error.message)
    process.exitCode = 2
  },
)
