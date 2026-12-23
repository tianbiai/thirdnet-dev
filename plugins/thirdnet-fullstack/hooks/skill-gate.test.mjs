// skill-gate.mjs 的纯函数测试（node:test，零依赖）
// 运行：node --test hooks/skill-gate.test.mjs   （或从仓库根：node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  collectSkillCalls,
  parseSkillCallsFromText,
  newFileState,
  liveSkills,
  CACHE_MAX_AGE_MS,
  sweepStaleCaches,
  has,
  requiredBackendSkills,
  requiredFrontendSkills,
  companionPaths,
  isFunctionalFrontendPath,
  needsPermissionWarn,
  configChangeReminder,
  skillEntryName,
  readBlockReason,
  ownSkillNames,
  EXTERNAL_SKILLS,
  loadRouting,
} from './skill-gate.mjs'

const HOOK = fileURLToPath(new URL('./skill-gate.mjs', import.meta.url))

// 建一个临时目录并在用例结束后清理
function tempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

// 写文件到 dir/relPath，自动创建嵌套目录
function put(dir, relPath, content = '') {
  const abs = path.join(dir, relPath)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content)
}

// 以钩子的真实调用方式（node skill-gate.mjs --post，stdin 喂 hook 输入）跑一次，返回解析后的输出
function runPost(input) {
  const r = spawnSync(process.execPath, [HOOK, '--post'], { input: JSON.stringify(input), encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim() ? JSON.parse(r.stdout) : null
}

// 以钩子的真实调用方式跑一次 --pre，返回 { status, out, reason, err }（Edit 不触发新建页面的任一技能组）
function runPre(cwd, file_path, transcript, tool_name = 'Write') {
  const r = spawnSync(process.execPath, [HOOK, '--pre'], {
    input: JSON.stringify({ tool_name, cwd, tool_input: { file_path }, transcript_path: transcript }),
    encoding: 'utf8',
  })
  const out = r.stdout.trim()
  return { status: r.status, out, reason: out ? JSON.parse(out).reason : '', err: r.stderr.trim() }
}

// 以钩子的真实调用方式跑一次 --read，返回 { status, out, err }（out / err 为 stdout / stderr 去首尾空白）
function runRead(cwd, file_path) {
  const r = spawnSync(process.execPath, [HOOK, '--read'], {
    input: JSON.stringify({ tool_name: 'Read', cwd, tool_input: { file_path } }),
    encoding: 'utf8',
  })
  return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim() }
}

// 一行可被钩子识别的 Skill 调用记录；传入 id 时带 tool_use_id（不传时输出与不带 id 时逐字节相同）
const skillCall = (name, id) => JSON.stringify({ type: 'assistant', message: { content: [
  { type: 'tool_use', id, name: 'Skill', input: { skill: name } },
] } }) + '\n'

// 一行工具结果记录；isError 为 true 时带 is_error:true（技能不存在、被钩子拦截等失败结果）
const toolResult = (id, isError = false) => JSON.stringify({ type: 'user', message: { role: 'user', content: [
  { type: 'tool_result', tool_use_id: id, content: isError ? 'No such skill available' : 'loaded', ...(isError ? { is_error: true } : {}) },
] } }) + '\n'

// 一行不含 Skill 调用的用户消息
const userLine = (text = '写个页面') => JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n'

// 与脚本内缓存文件名同一算法
const cacheFile = (t) => path.join(os.tmpdir(),
  'thirdnet-skillgate-' + crypto.createHash('sha1').update(t).digest('hex').slice(0, 16) + '.json')

// 建一个临时 transcript（及其缓存）并在用例结束后清理
function tempTranscript(t, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'))
  const file = path.join(dir, 'transcript.jsonl')
  fs.rmSync(cacheFile(file), { force: true })
  if (content !== undefined) fs.writeFileSync(file, content)
  t.after(() => {
    fs.rmSync(cacheFile(file), { force: true })
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return file
}

const bytes = s => Buffer.byteLength(s, 'utf8')

// 会话布局：主记录 <dir>/transcript.jsonl；子代理记录在 <dir>/transcript/subagents/ 下（当前版本 Claude Code 的落盘位置）
const subFile = (file, name) => path.join(path.dirname(file), path.basename(file).replace(/\.jsonl$/i, ''), 'subagents', name)

// 建一个会话夹具（主记录 + subagents/ 下的子代理记录），并在用例结束后清理主记录与全部子代理记录的缓存
function tempSession(t, main, subs = {}) {
  const dir = slash(tempDir(t, 'gate-session-'))
  const file = path.join(dir, 'transcript.jsonl')
  if (main !== undefined) put(dir, 'transcript.jsonl', main)
  for (const [name, content] of Object.entries(subs)) put(dir, 'transcript/subagents/' + name, content)
  t.after(() => {
    fs.rmSync(cacheFile(file), { force: true })
    let names = []
    try { names = fs.readdirSync(path.dirname(subFile(file, 'x'))) } catch { /* 无子代理目录 */ }
    for (const n of names) if (/^agent-.*\.jsonl$/i.test(n)) fs.rmSync(cacheFile(subFile(file, n)), { force: true })
  })
  return file
}

test('transcript 为空文件：fail-open 返回 null 且不写缓存', (t) => {
  const file = tempTranscript(t, '')
  assert.equal(collectSkillCalls(file), null)
  assert.equal(fs.existsSync(cacheFile(file)), false)
})

test('内容非空但无任何可识别行：同样 fail-open 且不写缓存', (t) => {
  // ZCode 等 harness 的 transcript 格式未知时，不得一律拦截
  const file = tempTranscript(t, 'not json at all\n')
  assert.equal(collectSkillCalls(file), null)
  assert.equal(fs.existsSync(cacheFile(file)), false)
})

test('能识别 Skill 调用（裸名与前缀名）', (t) => {
  const file = tempTranscript(t, JSON.stringify({ type: 'assistant', message: { content: [
    { type: 'tool_use', name: 'Skill', input: { skill: 'vue-best-practices:vue-best-practices' } },
    { type: 'tool_use', name: 'Skill', input: { skill: 'fe-api' } },
  ] } }) + '\n')
  const called = collectSkillCalls(file)
  assert.ok(called.has('vue-best-practices:vue-best-practices'))
  assert.ok(called.has('fe-api'))
})

// ---- 增量缓存规则（钉住 skill-gate.mjs 头注释里声明的行为）----

test('增量缓存：末行撕裂时不纳入解析、不推进偏移，补全后下次读到', (t) => {
  const head = userLine() + skillCall('vue-best-practices:vue-best-practices')
  const full = skillCall('fe-api', 'toolu_torn')
  const torn = full.slice(0, 20) // 半行：不含 "Skill" 子串，正则兜底也不会命中
  assert.equal(torn.includes('Skill'), false)
  const file = tempTranscript(t, head + torn)
  let called = collectSkillCalls(file)
  assert.ok(called.has('vue-best-practices:vue-best-practices'))
  assert.equal(called.has('fe-api'), false)
  assert.equal(JSON.parse(fs.readFileSync(cacheFile(file), 'utf8')).size, bytes(head))

  fs.appendFileSync(file, full.slice(20))
  called = collectSkillCalls(file)
  assert.ok(called.has('fe-api'))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile(file), 'utf8')).size, fs.statSync(file).size)
})

test('增量缓存：transcript 变小时回退全量解析，不残留旧集合', (t) => {
  const long = userLine('旧会话的第一条消息，占一些长度') + skillCall('be-api') + userLine('再来一行让文件更长一些') + skillCall('be-data')
  const short = userLine('新') + skillCall('be-auth')
  assert.ok(bytes(short) < bytes(long))
  const file = tempTranscript(t, long)
  assert.ok(collectSkillCalls(file).has('be-api'))

  fs.writeFileSync(file, short)
  const called = collectSkillCalls(file)
  assert.equal(called.has('be-api'), false)
  assert.equal(called.has('be-data'), false)
  assert.ok(called.has('be-auth'))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile(file), 'utf8')).size, bytes(short))
})

test('增量缓存：已有缓存时追加无法识别的内容，沿用缓存集合而不 fail-open', (t) => {
  const body = userLine() + skillCall('be-cache')
  const file = tempTranscript(t, body)
  collectSkillCalls(file)
  fs.appendFileSync(file, 'garbage that is not json\n{"type":"user","mess') // 一行垃圾 + 一段撕裂残片

  const called = collectSkillCalls(file)
  assert.ok(called instanceof Set)
  assert.ok(called.has('be-cache'))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile(file), 'utf8')).size, bytes(body + 'garbage that is not json\n'))
})

test('缓存清扫：只删除过期且匹配缓存命名的普通文件；跳过新缓存、其他文件与当前文件；目录不可读不抛错', (t) => {
  const dir = tempDir(t, 'skillgate-sweep-')
  const now = 1_000_000_000_000
  const old = now - CACHE_MAX_AGE_MS - 1000
  const fresh = now - 1000
  const seed = (name, mtime) => {
    const f = path.join(dir, name)
    fs.writeFileSync(f, '{}')
    fs.utimesSync(f, new Date(mtime), new Date(mtime))
    return f
  }
  const oldCache = seed('thirdnet-skillgate-0123456789abcdef.json', old)
  const keptCache = seed('thirdnet-skillgate-fedcba9876543210.json', fresh)
  const otherFile = seed('other.json', old)
  const shortName = seed('thirdnet-skillgate-short.json', old)
  fs.mkdirSync(path.join(dir, 'thirdnet-skillgate-aaaaaaaaaaaaaaaa.json'))
  const removed = sweepStaleCaches(dir, now, CACHE_MAX_AGE_MS)
  assert.equal(removed, 1)
  assert.equal(fs.existsSync(oldCache), false)
  assert.ok(fs.existsSync(keptCache))
  assert.ok(fs.existsSync(otherFile))
  assert.ok(fs.existsSync(shortName))
  assert.ok(fs.existsSync(path.join(dir, 'thirdnet-skillgate-aaaaaaaaaaaaaaaa.json')))
  // keepPath 指向的文件即使过期也跳过
  const skipped = seed('thirdnet-skillgate-bbbbbbbbbbbbbbbb.json', old)
  assert.equal(sweepStaleCaches(dir, now, CACHE_MAX_AGE_MS, skipped), 0)
  assert.ok(fs.existsSync(skipped))
  assert.equal(sweepStaleCaches(path.join(dir, 'missing-dir'), now, CACHE_MAX_AGE_MS), 0)
})

test('增量缓存：单行完整 JSON 且无结尾换行时可识别', (t) => {
  const file = tempTranscript(t, skillCall('be-dict').trimEnd())
  let called = collectSkillCalls(file)
  assert.ok(called && called.has('be-dict'))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile(file), 'utf8')).size, fs.statSync(file).size)

  fs.appendFileSync(file, '\n' + skillCall('be-auth'))
  called = collectSkillCalls(file)
  assert.ok(called.has('be-dict') && called.has('be-auth'))
})

test('反斜杠与正斜杠路径得到相同的路由', () => {
  assert.deepEqual(
    requiredFrontendSkills('D:\\x\\frontend\\web\\src\\stores\\a.ts', false),
    requiredFrontendSkills('D:/x/frontend/web/src/stores/a.ts', false),
  )
})

// ---- 后端路由：按模板真实布局（backend/src、backend/Library、backend/Template 下的 .cs）核对 ----
const be = p => requiredBackendSkills('E:/x/backend/' + p)
const ADMIN_API = 'src/Admin/ThirdNetVibe.Admin.APIService/'

test('后端路由：模板真实文件——原先不命中任何关键字（可零技能写入）的落点各有必需技能', () => {
  // 每条新增关键字一个正例
  assert.deepEqual(be('Library/ThirdNet.Vibe.WebAPI/Filters/CustomExceptionFilter.cs'), ['be-api']) // filters/
  assert.deepEqual(be(ADMIN_API + 'Hosting/DisplayTimeZoneValidator.cs'), ['be-api']) // hosting/
  assert.deepEqual(be(ADMIN_API + 'Filters/AppAuthGateAttribute.cs'), ['be-api', 'be-auth']) // appauth
  assert.deepEqual(be(ADMIN_API + 'Filters/AppUserActiveAttribute.cs'), ['be-api', 'be-auth']) // appuseractive
  assert.deepEqual(be(ADMIN_API + 'Data/MenuSync.cs'), ['be-auth']) // menusync
  assert.deepEqual(be('src/Service/ThirdNetVibe.Service.API/Data/ServiceMenuSync.cs'), ['be-auth'])
  assert.deepEqual(be('Template/ThirdNet.Service.Template/src/ThirdNetVibe.Service.API/Data/ServiceMenuSync.cs'), ['be-auth'])
  assert.deepEqual(be(ADMIN_API + 'MigrateHelper.cs'), ['be-data']) // migratehelper
  assert.deepEqual(be('src/Service/ThirdNetVibe.Service.API/MigrateHelper.cs'), ['be-data'])
  assert.deepEqual(be('src/Admin/ThirdNetVibe.Admin.Database/SeedData.cs'), ['be-data']) // seeddata
  assert.deepEqual(be(ADMIN_API + 'Data/ConfigSync.cs'), ['be-data']) // configsync
  assert.deepEqual(be(ADMIN_API + 'Data/DeptNameUniquenessGuard.cs'), ['be-data']) // deptnameuniquenessguard
  assert.deepEqual(be(ADMIN_API + 'Data/DeptNameConflict.cs'), ['be-data']) // deptnameconflict（守卫的冲突行结果项）
  assert.deepEqual(be(ADMIN_API + 'Data/AppWeChatAppIdBackfill.cs'), ['be-data']) // appwechatappidbackfill（Admin 启动段的回填任务）
  assert.deepEqual(be(ADMIN_API + 'Data/SystemEnumDictSync.cs'), ['be-dict']) // systemenumdict（原 systemdict 关键字覆盖不到）
  // 核心认证文件：原先只要求 be-api / be-data，不加载 be-auth 也能改
  assert.deepEqual(be(ADMIN_API + 'Services/AuthService.cs'), ['be-api', 'be-auth']) // authservice
  assert.deepEqual(be(ADMIN_API + 'Controllers/Manager/AuthManagerController.cs'), ['be-api', 'be-auth']) // authmanager
  assert.deepEqual(be(ADMIN_API + 'Controllers/App/AppAuthController.cs'), ['be-api', 'be-auth']) // appauth（含 AppAuthGate 过滤器）
  assert.deepEqual(be(ADMIN_API + 'Services/ApiKeyService.cs'), ['be-api', 'be-auth']) // apikey
  assert.deepEqual(be(ADMIN_API + 'DTOs/ApiKeyCreateMap.cs'), ['be-api', 'be-auth']) // apikey
  assert.deepEqual(be('src/Admin/ThirdNetVibe.Admin.Database/Models/SysRoleModel.cs'), ['be-data', 'be-auth']) // sysrole
  assert.deepEqual(be('src/Admin/ThirdNetVibe.Admin.Database/Models/SysUserModel.cs'), ['be-data', 'be-auth']) // sysuser
  assert.deepEqual(be('src/Admin/ThirdNetVibe.Admin.Database/Models/SysMenuModel.cs'), ['be-data', 'be-auth']) // sysmenu
  // 自定义字典的管理文件：原先不要求 be-dict（规则只覆盖枚举字典）
  assert.deepEqual(be(ADMIN_API + 'Services/SysDictService.cs'), ['be-api', 'be-dict']) // sysdict
  assert.deepEqual(be('src/Admin/ThirdNetVibe.Admin.Database/Models/SysDictTypeModel.cs'), ['be-data', 'be-dict']) // sysdict
  assert.deepEqual(be(ADMIN_API + 'Controllers/Manager/DictManagerController.cs'), ['be-api', 'be-dict']) // dictmanager
  assert.deepEqual(be(ADMIN_API + 'DTOs/System/DictDataCreateMap.cs'), ['be-api', 'be-dict']) // dictdata
  assert.deepEqual(be('src/Tools/ThirdNetVibe.Cache/Domain/ApiKeyCache.cs'), ['be-auth', 'be-cache']) // apikey 与缓存域叠加
  // 反斜杠路径与正斜杠路径同路由
  assert.deepEqual(requiredBackendSkills('E:\\x\\backend\\src\\Admin\\ThirdNetVibe.Admin.APIService\\Data\\MenuSync.cs'), ['be-auth'])
})

test('后端路由：已删除的终端守卫文件（老项目仍在）仍路由到 be-auth——不属于「模板真实文件」', () => {
  // ManagerUserTypeGuardAttribute.cs 已随 WebAPI 0.0.41 删除（框架仓 e3dd07d，Admin 模板 0.0.81 的 Filters/ 下只有 AppAuthGate 与 AppUserActive）；
  // 用 WebAPI 0.0.39 及更早模板建的老项目里还有它，关键字保留，改它照样要求先加载 be-auth
  assert.deepEqual(be(ADMIN_API + 'Filters/ManagerUserTypeGuardAttribute.cs'), ['be-api', 'be-auth']) // usertypeguard
})

test('后端路由：新增关键字不改变既有路由（控制器 / DTO / Service / 迁移 / DbContext / Program.cs / 枚举字典 / 缓存）', () => {
  assert.deepEqual(be(ADMIN_API + 'Controllers/Manager/MenuManagerController.cs'), ['be-api'])
  assert.deepEqual(be(ADMIN_API + 'DTOs/Manager/AppAuth/AppQueryManagerMap.cs'), ['be-api', 'be-auth'])
  assert.deepEqual(be(ADMIN_API + 'Services/AppAuth/AppAuthService.cs'), ['be-api', 'be-auth'])
  // apikey / authservice 不误伤「API 管理」的 Service 与 DTO（apiservice、applicationkey 都不含这两个子串）
  assert.deepEqual(be(ADMIN_API + 'Services/ApiServiceService.cs'), ['be-api'])
  assert.deepEqual(be(ADMIN_API + 'DTOs/ApiServiceCreateMap.cs'), ['be-api'])
  assert.deepEqual(be(ADMIN_API + 'DTOs/Framework/ApplicationKeyMap.cs'), ['be-api'])
  assert.deepEqual(be(ADMIN_API + 'Startup.cs'), ['be-api'])
  assert.deepEqual(be(ADMIN_API + 'Data/Migrations/ThirdNetDb/20260608015218_InitialThirdNetDbMigration.cs'), ['be-data'])
  // 迁移名里带 AppAuth 的（给 App 认证体系建表）同时要求 be-auth：appauth 是子串匹配，这类迁移改的正是认证表
  assert.deepEqual(be('src/Admin/ThirdNetVibe.Admin.Database/Migrations/Admin/20261120054059_AddAppAuthTables.cs'), ['be-data', 'be-auth'])
  assert.deepEqual(be('src/Admin/ThirdNetVibe.Admin.Database/DbContext/AdminDbContext.cs'), ['be-data'])
  assert.deepEqual(be('src/Tools/ThirdNetVibe.Common/Enums/SystemDictAttribute.cs'), ['be-dict'])
  assert.deepEqual(be('src/Tools/ThirdNetVibe.Cache/View/RoleMenuIdsView.cs'), ['be-auth', 'be-cache'])
  assert.deepEqual(be(ADMIN_API + 'Program.cs'), ['flow-scaffold'])
})

test('--pre 端到端：模板真实后端文件（菜单对账 / 迁移助手 / 认证过滤器 / 登录服务）未加载对应技能时阻断，加载后放行', (t) => {
  const dir = slash(tempDir(t, 'gate-pre-be-'))
  const transcript = path.join(dir, 'transcript.jsonl')
  t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
  const cases = [
    ['backend/src/Admin/ThirdNetVibe.Admin.APIService/Data/MenuSync.cs', ['be-auth']],
    ['backend/src/Admin/ThirdNetVibe.Admin.APIService/MigrateHelper.cs', ['be-data']],
    ['backend/src/Admin/ThirdNetVibe.Admin.APIService/Filters/AppAuthGateAttribute.cs', ['be-api', 'be-auth']],
    ['backend/src/Admin/ThirdNetVibe.Admin.APIService/Services/AuthService.cs', ['be-api', 'be-auth']],
  ]
  for (const [file, skills] of cases) {
    // transcript 可核验且没有任何 Skill 调用 → 阻断，原因点名全部必需技能
    fs.writeFileSync(transcript, userLine('改后端文件'))
    const blocked = runPre(dir, file, transcript, 'Edit')
    assert.equal(blocked.status, 2, file + ' 应阻断')
    for (const s of skills) assert.ok(blocked.reason.includes(s), file + ' 应点名 ' + s + '：' + blocked.reason)
    // 加载全部必需技能后放行
    fs.writeFileSync(transcript, userLine('改后端文件') + skills.map(s => skillCall(s)).join(''))
    const passed = runPre(dir, file, transcript, 'Edit')
    assert.equal(passed.status, 0, file + ' 应放行：' + passed.out)
  }
})

test('小程序工程：新建页面与样式路由到 fe-miniapp，web 规则不变', () => {
  // 新建小程序页面：anyOf 组为 fe-miniapp / frontend-design，提示以 fe-miniapp 为首选
  const page = requiredFrontendSkills('x/frontend/minigram/src/pages/order/index.vue', true)
  const group = page.find(s => typeof s === 'object' && Array.isArray(s.anyOf))
  assert.ok(group, '应包含 anyOf 组')
  assert.deepEqual(group.anyOf, ['fe-miniapp', 'frontend-design'])
  assert.ok(group.hint.includes('fe-miniapp（小程序页面开发指南，首选）'))

  // 小程序样式：由 fe-miniapp 约束（--tn-* token），不再要求 fe-style
  const scss = requiredFrontendSkills('x/frontend/minigram/src/styles/themes.scss', false)
  assert.ok(scss.includes('fe-miniapp'))
  assert.equal(scss.includes('fe-style'), false)
  assert.ok(requiredFrontendSkills('x/frontend/minigram/src/uni.scss', false).includes('fe-miniapp'))

  // web 样式与 web 新建页面保持原规则
  assert.deepEqual(requiredFrontendSkills('x/frontend/web/src/styles/a.scss', false), ['fe-style'])
  const webGroup = requiredFrontendSkills('x/frontend/web/src/views/notice/index.vue', true)
    .find(s => typeof s === 'object')
  assert.deepEqual(webGroup.anyOf, ['fe-admin', 'frontend-design', 'fe-style'])
  assert.equal(webGroup.hint.includes('fe-miniapp'), false)

  // 反斜杠路径与相对路径同样识别小程序工程
  assert.ok(requiredFrontendSkills('D:\\x\\frontend\\minigram\\src\\pages\\a.vue', true)
    .some(s => typeof s === 'object' && s.anyOf[0] === 'fe-miniapp'))
  assert.ok(requiredFrontendSkills('src/pages/a/index.vue', true)
    .some(s => typeof s === 'object' && s.anyOf[0] === 'fe-miniapp'))
})

test('--pre 端到端：小程序新建页面未加载技能时阻断并点名 fe-miniapp，加载后放行', (t) => {
  const dir = slash(tempDir(t, 'gate-pre-mp-'))
  const transcript = path.join(dir, 'transcript.jsonl')
  t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
  const run = () => {
    const r = spawnSync(process.execPath, [HOOK, '--pre'], {
      input: JSON.stringify({ tool_name: 'Write', cwd: dir, tool_input: { file_path: 'src/pages/order/index.vue' }, transcript_path: transcript }),
      encoding: 'utf8',
    })
    return { status: r.status, out: r.stdout.trim() }
  }

  // transcript 可核验且没有任何 Skill 调用 → 阻断，原因点名首选技能
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: '新增订单页' } }) + '\n')
  const blocked = run()
  assert.equal(blocked.status, 2)
  const reason = JSON.parse(blocked.out).reason
  assert.ok(reason.includes('fe-miniapp'))
  assert.ok(reason.includes('vue-best-practices'))

  // 加载 vue-best-practices 与 fe-miniapp 后放行
  fs.appendFileSync(transcript, skillCall('vue-best-practices:vue-best-practices') + skillCall('fe-miniapp'))
  const passed = run()
  assert.equal(passed.status, 0)
  assert.equal(passed.out, '')
})

test('--pre 端到端：小程序新建页面只加载 fe-admin / fe-style 仍阻断；加载 frontend-design 放行', (t) => {
  const dir = slash(tempDir(t, 'gate-pre-mp-strict-'))
  const transcript = path.join(dir, 'transcript.jsonl')
  t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
  const run = () => spawnSync(process.execPath, [HOOK, '--pre'], {
    input: JSON.stringify({ tool_name: 'Write', cwd: dir, tool_input: { file_path: 'src/pages/order/index.vue' }, transcript_path: transcript }),
    encoding: 'utf8',
  })
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: '新增订单页' } }) + '\n'
    + skillCall('vue-best-practices:vue-best-practices') + skillCall('fe-admin') + skillCall('fe-style'))
  const blocked = run()
  assert.equal(blocked.status, 2, blocked.stdout)
  assert.ok(blocked.stdout.includes('fe-miniapp'))
  fs.appendFileSync(transcript, skillCall('frontend-design:frontend-design'))
  const passed = run()
  assert.equal(passed.status, 0, passed.stdout)
})

test('入口守卫：经目录链接（junction / symlink）调用时同样执行——合规门不得静默失效', (t) => {
  const dir = slash(tempDir(t, 'gate-link-'))
  // 钩子只依赖 node 内置模块与插件根的 routing.json：两者一并拷到临时插件目录，再经链接目录调用
  const realHooks = path.join(dir, 'real', 'hooks')
  fs.mkdirSync(realHooks, { recursive: true })
  fs.copyFileSync(HOOK, path.join(realHooks, path.basename(HOOK)))
  fs.copyFileSync(path.join(path.dirname(HOOK), '..', 'routing.json'), path.join(dir, 'real', 'routing.json'))
  // 经链接目录调用时：process.argv[1] 是链接路径，import.meta.url 是真实路径——不能靠字面比较判定是否直接执行
  fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
  const transcript = path.join(dir, 'transcript.jsonl')
  t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: '写个页面' } }) + '\n')

  const r = spawnSync(process.execPath, [path.join(dir, 'link', 'hooks', 'skill-gate.mjs'), '--pre'], {
    input: JSON.stringify({ tool_name: 'Edit', cwd: dir, tool_input: { file_path: 'x/frontend/web/src/stores/a.ts' }, transcript_path: transcript }),
    encoding: 'utf8',
  })

  // 未加载必需技能 → 必须阻断（exit 2）；若入口守卫误判，钩子不运行并以 0 放行
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.ok(JSON.parse(r.stdout.trim()).reason.includes('vue-pinia-best-practices'))
})

// ---- 五件套配套检查（按模板真实布局：web 在 manager/ 子目录，小程序用 {entity}Api.ts）----

const slash = p => p.split(path.sep).join('/')

// ---- 路由清单 routing.json：合规门的路径规则与外部技能名单由它派生（单一出处）----

test('routing.json：可读取、外部技能名单由清单派生', () => {
  const r = loadRouting()
  assert.ok(r && r.version === 1)
  assert.equal(r.gate.backend.length, 7)
  assert.equal(r.gate.frontend.length, 8)
  assert.deepEqual([...EXTERNAL_SKILLS].sort(), [
    'create-adaptable-composable', 'frontend-design', 'vue-best-practices',
    'vue-jsx-best-practices', 'vue-pinia-best-practices', 'vue-router-best-practices',
  ])
})

test('routing.json：清单缺失时合规门 fail-open（无必需技能）', (t) => {
  const dir = slash(tempDir(t, 'gate-no-routing-'))
  // 只拷脚本、不带 ../routing.json：钩子不再是单文件自包含，读不到清单时必须按「无必需技能」放行
  const realHooks = path.join(dir, 'real', 'hooks')
  fs.mkdirSync(realHooks, { recursive: true })
  fs.copyFileSync(HOOK, path.join(realHooks, 'skill-gate.mjs'))
  const transcript = path.join(dir, 'transcript.jsonl')
  t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: '写个页面' } }) + '\n')
  const r = spawnSync(process.execPath, [path.join(realHooks, 'skill-gate.mjs'), '--pre'], {
    input: JSON.stringify({ tool_name: 'Edit', cwd: dir, tool_input: { file_path: 'x/frontend/web/src/stores/a.ts' }, transcript_path: transcript }),
    encoding: 'utf8',
  })
  assert.equal(r.status, 0, r.stdout + r.stderr)
})

test('routing 规则：路径、write 与工程条件与现行一致', () => {
  const hasSkill = (list, name) => list.some(r => typeof r === 'string' ? r === name : r.anyOf.includes(name))
  assert.ok(requiredBackendSkills('Admin/X.APIService/Program.cs').includes('flow-scaffold'))
  assert.ok(requiredBackendSkills('Admin/X.APIService/Controllers/Manager/NoticeManagerController.cs').includes('be-api'))
  assert.ok(requiredBackendSkills('Admin/X.Database/Models/NoticeModel.cs').includes('be-data'))
  assert.ok(requiredBackendSkills('Tools/X.Cache/Domain/NoticeCache.cs').includes('be-cache'))
  assert.ok(requiredFrontendSkills('frontend/web/src/views/notice/index.vue', true).some(r => typeof r === 'object' && r.anyOf.includes('fe-admin')))
  assert.equal(requiredFrontendSkills('frontend/web/src/views/notice/index.vue', false).some(r => typeof r === 'object'), false)
  assert.ok(requiredFrontendSkills('frontend/minigram/src/pages/order/index.vue', true).some(r => typeof r === 'object' && r.anyOf.includes('fe-miniapp')))
  assert.ok(requiredFrontendSkills('frontend/web/src/styles/a.scss', false).includes('fe-style'))
  assert.ok(requiredFrontendSkills('frontend/minigram/src/styles/a.scss', false).includes('fe-miniapp'))
  assert.ok(hasSkill(requiredFrontendSkills('frontend/web/src/api/modules/manager/notice.ts', false), 'fe-api'))
  // 只带 project 条件的规则对 Write 同样生效（不能因为没有 write 条件就按 isWrite 过滤掉）
  assert.ok(requiredFrontendSkills('frontend/minigram/src/styles/a.scss', true).includes('fe-miniapp'))
  assert.deepEqual(requiredFrontendSkills('frontend/web/src/styles/a.scss', true), ['fe-style'])
})

test('前端路由：fe-api 只认 src/api/ 与 src/mock/——「API 管理」页面（views/api/）不再被当成契约层', () => {
  // Admin 模板的 API 管理页面：路径里带 api/ 但不是契约层，照旧只按页面 / 样式规则路由
  const page = requiredFrontendSkills('x/frontend/web/src/views/api/application/index.vue', true)
  assert.equal(page.includes('fe-api'), false)
  assert.ok(page.includes('vue-best-practices'))
  assert.ok(page.some(s => typeof s === 'object' && s.anyOf[0] === 'fe-admin'))
  assert.deepEqual(requiredFrontendSkills('x/frontend/web/src/views/api/application/formOptions.ts', true), ['vue-best-practices'])
  assert.deepEqual(requiredFrontendSkills('x/frontend/web/src/views/api/application/index.scss', false), ['fe-style'])
  // 契约层本身照常要求 fe-api（web 的 manager/ 布局与小程序的 {entity}Api.ts 布局，Mock 两侧同理）
  assert.deepEqual(requiredFrontendSkills('x/frontend/web/src/api/modules/manager/api-key.ts', true), ['vue-best-practices', 'fe-api'])
  assert.deepEqual(requiredFrontendSkills('x/frontend/web/src/mock/api/manager/api-key.ts', true), ['vue-best-practices', 'fe-api'])
  assert.deepEqual(requiredFrontendSkills('x/frontend/minigram/src/api/modules/userApi.ts', true), ['vue-best-practices', 'fe-api'])
  assert.deepEqual(requiredFrontendSkills('x/frontend/minigram/src/mock/data/user.ts', true), ['vue-best-practices', 'fe-api'])
})

test('routing 规则：字符串技能的提示文案来自清单的 hint，阻断原因里照常带出（行为不变）', (t) => {
  const dir = slash(tempDir(t, 'gate-hint-routing-'))
  const transcript = path.join(dir, 'transcript.jsonl')
  t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
  const cases = [
    ['backend/src/Admin/X.Admin.APIService/Data/MenuSync.cs', '认证授权必须'],
    ['x/frontend/web/src/stores/a.ts', 'Store 开发必须'],
    ['x/frontend/web/src/views/a/index.vue', '新建页面/组件必须先加载其一'],
    // 小程序样式规则的提示只说样式（页面开发由上面「新建页面」一组负责，规则本身不命中 pages/ 与契约模块）
    ['x/frontend/minigram/src/styles/themes.scss', '小程序样式开发必须'],
  ]
  for (const [file, hint] of cases) {
    fs.writeFileSync(transcript, userLine('改文件'))
    const blocked = runPre(dir, file, transcript, 'Write')
    assert.equal(blocked.status, 2, file + ' 应阻断')
    assert.ok(blocked.reason.includes(hint), file + ' 的阻断原因应带提示「' + hint + '」：' + blocked.reason)
  }
})

test('配套检查：web 的 manager/ 布局', () => {
  const r = companionPaths('D:/p/frontend/web/src/api/modules/manager/notice.ts')
  assert.equal(r.root, 'D:/p/frontend/web')
  assert.deepEqual(r.files, [
    'src/api/interfaces/notice.ts',
    'src/mock/api/manager/notice.ts',
    'src/mock/data/manager/notice.ts',
  ])
})

test('配套检查：小程序的 {entity}Api.ts 布局（反斜杠输入同样识别）', () => {
  const r = companionPaths('D:\\p\\frontend\\minigram\\src\\api\\modules\\noticeApi.ts')
  assert.equal(r.root, 'D:/p/frontend/minigram')
  assert.deepEqual(r.files, [
    'src/api/interfaces/noticeApi.ts',
    'src/mock/api/noticeApi.ts',
    'src/mock/data/notice.ts',
  ])
})

test('配套检查：其余扁平命名按 {module}.ts 三件套', () => {
  assert.deepEqual(companionPaths('D:/p/app/src/api/modules/order.ts').files, [
    'src/api/interfaces/order.ts',
    'src/mock/api/order.ts',
    'src/mock/data/order.ts',
  ])
})

test('配套检查：mock 侧反查——web 的 manager/ 与小程序的 {entity}Api.ts', () => {
  assert.deepEqual(companionPaths('D:/p/frontend/web/src/mock/api/manager/notice.ts').files, [
    'src/api/modules/manager/notice.ts',
    'src/mock/data/manager/notice.ts',
  ])
  assert.deepEqual(companionPaths('D:/p/frontend/web/src/mock/data/manager/notice.ts').files, [
    'src/api/modules/manager/notice.ts',
    'src/mock/api/manager/notice.ts',
  ])
  assert.deepEqual(companionPaths('D:/p/frontend/minigram/src/mock/api/noticeApi.ts').files, [
    'src/api/modules/noticeApi.ts',
    'src/mock/data/notice.ts',
  ])
})

test('配套检查：mock/data/{x}.ts 按同目录下是否有 {x}Api.ts 判定命名', (t) => {
  const dir = slash(tempDir(t, 'gate-companion-'))
  // 只有 src/api/modules/noticeApi.ts 存在 → 小程序命名
  put(dir, 'src/api/modules/noticeApi.ts')
  assert.deepEqual(companionPaths(dir + '/src/mock/data/notice.ts').files, [
    'src/api/modules/noticeApi.ts',
    'src/mock/api/noticeApi.ts',
  ])
  // 没有 {x}Api.ts → 扁平命名
  assert.deepEqual(companionPaths(dir + '/src/mock/data/order.ts').files, [
    'src/api/modules/order.ts',
    'src/mock/api/order.ts',
  ])
})

test('配套检查：types / interfaces 与非模块文件不检查', () => {
  assert.equal(companionPaths('D:/p/frontend/web/src/api/types/notice.ts'), null)
  assert.equal(companionPaths('D:/p/frontend/minigram/src/api/interfaces/authApi.ts'), null)
  // web 的 mock/api/helpers.ts 不是契约模块，不得被当成缺配套的模块误报
  assert.equal(companionPaths('D:/p/frontend/web/src/mock/api/helpers.ts'), null)
  assert.equal(companionPaths('D:/p/frontend/web/src/stores/user.ts'), null)
})

test('--post 端到端：五件套齐全的 web 模块不再被告警，缺文件时点名缺失项', (t) => {
  const dir = slash(tempDir(t, 'gate-post-'))
  const module = 'src/api/modules/manager/notice.ts'
  const edit = { tool_name: 'Edit', cwd: dir, tool_input: { file_path: dir + '/' + module, old_string: 'a', new_string: 'b' }, transcript_path: '' }

  const files = companionPaths(dir + '/' + module).files.filter(f => f !== module)
  put(dir, module, 'export const x = 1')
  for (const f of files) put(dir, f)
  let out = runPost(edit)
  const messages = () => (out && out.systemMessage) || ''
  assert.ok(messages().includes('前端功能性变更'), '功能性变更的文档提醒应保留')
  assert.equal(messages().includes('API 策略工厂架构不完整'), false)

  fs.rmSync(path.join(dir, 'src/mock/data/manager/notice.ts'))
  out = runPost(edit)
  assert.ok(messages().includes('API 策略工厂架构不完整，缺：src/mock/data/manager/notice.ts'))
})

test('--post 端到端：小程序 {entity}Api.ts 五件套齐全时不被告警', (t) => {
  const dir = slash(tempDir(t, 'gate-post-mp-'))
  const module = 'src/api/modules/orderApi.ts'
  put(dir, module, 'export const x = 1')
  for (const f of ['src/api/interfaces/orderApi.ts', 'src/mock/api/orderApi.ts', 'src/mock/data/order.ts']) put(dir, f)
  const out = runPost({ tool_name: 'Edit', cwd: dir, tool_input: { file_path: dir + '/' + module, old_string: 'a', new_string: 'b' }, transcript_path: '' })
  assert.equal(((out && out.systemMessage) || '').includes('API 策略工厂架构不完整'), false)
})

// ---- --post 部署配置清单提醒（4.1.0）：改了入库配置或部署资产时提醒刷新 deploy/.env.example，不阻断 ----

test('configChangeReminder：入库的 appsettings*.json 命中；开发 / 生产 / 预发 / 测试环境文件不命中（它们不是清单的来源）', () => {
  for (const f of ['appsettings.json', 'Admin/X.APIService/appsettings.json', 'appsettings.Custom.json']) {
    assert.equal(configChangeReminder(f), configChangeReminder('appsettings.json'), f)
    assert.ok(configChangeReminder(f).includes('tool-env-config-extract'), f)
  }
  for (const f of ['appsettings.Development.json', 'appsettings.Production.json', 'appsettings.Staging.json', 'appsettings.Test.json',
    'Admin/X.APIService/appsettings.Development.json']) {
    assert.equal(configChangeReminder(f), '', f)
  }
})

test('configChangeReminder：Dockerfile 与 compose 文件命中（各种命名与扩展名，路径分隔符归一）', () => {
  for (const f of ['Dockerfile', 'deploy/admin-api.Dockerfile', 'deploy/Dockerfile.prod', 'docker-compose.yml', 'docker-compose.yaml',
    'compose.yml', 'compose.yaml', 'deploy\\docker-compose.yml', 'D:\\x\\deploy\\admin-api.Dockerfile']) {
    assert.ok(configChangeReminder(f).includes('tool-env-config-extract'), f)
  }
})

test('configChangeReminder：其它文件不命中——源码、前端 env、模板副本、Jenkinsfile', () => {
  for (const f of ['Startup.cs', 'Program.cs', 'frontend/web/.env', 'frontend/web/.env.production', 'deploy/.env.example', 'deploy/.env',
    'appsettings.json.bak', 'appsettings.json.example', 'docker-compose.yml.bak', 'Jenkinsfile', 'deploy/README.md', 'compose.md']) {
    assert.equal(configChangeReminder(f), '', f)
  }
})

test('configChangeReminder：文案指向新技能且点明为什么要刷新', () => {
  const m = configChangeReminder('appsettings.json')
  assert.ok(m.includes('deploy/.env.example'))
  assert.ok(m.includes('新增的配置键'))
})

test('--post 端到端：改 appsettings.json 时提醒刷新部署清单；改 appsettings.Development.json 时不提醒；与其它告警并存', (t) => {
  const dir = slash(tempDir(t, 'gate-post-config-'))
  const rel = 'Admin/X.APIService/appsettings.json'
  put(dir, rel, '{}')
  const out = postMessages({ tool_name: 'Edit', cwd: dir, tool_input: { file_path: dir + '/' + rel, old_string: 'a', new_string: '"Cors": {}' }, transcript_path: '' })
  assert.ok(out.includes('tool-env-config-extract'), out)
  assert.ok(out.includes('deploy/.env.example'), out)
  // 开发配置不是清单来源
  const dev = 'Admin/X.APIService/appsettings.Development.json'
  put(dir, dev, '{}')
  assert.equal(postMessages({ tool_name: 'Edit', cwd: dir, tool_input: { file_path: dir + '/' + dev, old_string: 'a', new_string: 'b' }, transcript_path: '' }), '')
  // 后端功能性文件的文档提醒照常出现，不带配置提醒（与文件类型无关的配置提醒不会误触发）
  const cs = 'Admin/X.APIService/Controllers/Manager/NoticeManagerController.cs'
  put(dir, cs, '[Route("api/manager/notice")][PermissionAuthorize("sys:notice:list")][ProducesResponseType(typeof(int), 200)]public class A { [HttpGet("list")] public int L() => 1; }')
  const csMsg = postMessages({ tool_name: 'Edit', cwd: dir, tool_input: { file_path: dir + '/' + cs, old_string: 'a', new_string: 'b' }, transcript_path: '' })
  assert.ok(csMsg.includes('spec.md'), csMsg)
  assert.equal(csMsg.includes('tool-env-config-extract'), false, csMsg)
})

// ---- --post 后端规范告警：Write 与 Edit 的检查范围 ----
// Edit 的 new_string 只是片段，类级 [PermissionAuthorize]、别的方法上的 [ProducesResponseType]、DbContext 里的
// ApplyConfiguration 都可能标在片段外：这些「缺某个属性」与整文件完整性的检查只对 Write 生效。
// 片段内可直接判定的真实违规（禁用动词、匿名对象返回、不合规路由、定长 varchar、数据注解）对 Write 与 Edit 都查。
const CONTROLLER = 'Admin/Demo.Admin.APIService/Controllers/Manager/NoticeManagerController.cs'
const postMessages = input => (runPost(input)?.systemMessage) || ''

test('--post：Edit 只改端点片段时不误报缺权限标注与缺 ProducesResponseType（属性标在片段外）', (t) => {
  const dir = slash(tempDir(t, 'gate-post-edit-'))
  put(dir, CONTROLLER, [
    '[Route("api/manager/notice")]',
    '[PermissionAuthorize("sys:notice:list")]',
    'public class NoticeManagerController : AdminControllerBase',
    '{',
    '  [HttpGet("list")]',
    '  [ProducesResponseType(typeof(PageListInfo<List<NoticeItemManagerMap>>), 200)]',
    '  public async Task<IActionResult> GetList() => Ok();',
    '}',
  ].join('\n'))
  const msgs = postMessages({ tool_name: 'Edit', cwd: dir, transcript_path: '', tool_input: {
    file_path: dir + '/' + CONTROLLER,
    old_string: 'GetList() => Ok();',
    new_string: '[HttpGet("list")]\n  public async Task<IActionResult> GetList() => Ok(await _service.ListAsync());',
  } })
  assert.equal(msgs.includes('[ProducesResponseType]'), false)
  assert.equal(msgs.includes('[PermissionAuthorize]'), false)
})

test('--post：Edit 片段里写了匿名对象返回仍然告警（片段内可判定的违规不区分 Write / Edit）', (t) => {
  const dir = slash(tempDir(t, 'gate-post-edit-anon-'))
  const msgs = postMessages({ tool_name: 'Edit', cwd: dir, transcript_path: '', tool_input: {
    file_path: dir + '/' + CONTROLLER,
    old_string: 'return Ok(new { ok = true });\n// 旧注释',
    new_string: 'return Ok(new { ok = true });\n// 新注释',
  } })
  assert.ok(msgs.includes('禁止匿名对象返回'))
  // 片段没有 HTTP 动词特性，也不触发属性存在性检查
  assert.equal(msgs.includes('[ProducesResponseType]'), false)
})

test('--post：Edit 新增的禁用动词与不合规路由照常告警', (t) => {
  const dir = slash(tempDir(t, 'gate-post-edit-route-'))
  const verb = postMessages({ tool_name: 'Edit', cwd: dir, transcript_path: '', tool_input: {
    file_path: dir + '/' + CONTROLLER, new_string: '[HttpPut("update")]\npublic IActionResult Update() => Ok();' } })
  assert.ok(verb.includes('HttpPut/HttpDelete/HttpPatch'))
  const route = postMessages({ tool_name: 'Edit', cwd: dir, transcript_path: '', tool_input: {
    file_path: dir + '/' + CONTROLLER, new_string: '[Route("api/v1/notice")]' } })
  assert.ok(route.includes('路由应遵循'))
})

test('--post：Edit 不做整文件完整性检查（DbContext ApplyConfiguration / Fluent API 拆分、单文件单类型）', (t) => {
  const dir = slash(tempDir(t, 'gate-post-edit-whole-'))
  const dbContext = postMessages({ tool_name: 'Edit', cwd: dir, transcript_path: '', tool_input: {
    file_path: dir + '/Admin/Demo.Admin.Database/DbContext/AdminDbContext.cs',
    new_string: 'modelBuilder.Entity<NoticeModel>(b =>\n{\n    b.ToTable("t_notice");\n});' } })
  assert.equal(dbContext.includes('ApplyConfiguration'), false)
  assert.equal(dbContext.includes('拆分到独立 Configuration'), false)
  const twoTypes = postMessages({ tool_name: 'Edit', cwd: dir, transcript_path: '', tool_input: {
    file_path: dir + '/Admin/Demo.Admin.APIService/Services/NoticeSharedService.cs',
    new_string: 'public class NoticeSharedService { }\npublic class NoticeRow { }' } })
  assert.equal(twoTypes.includes('单个 .cs 文件'), false)
})

test('--post：数据注解检查的 [DbBulk] 例外看落盘后的整文件——例外标在片段外不误报，文件读不到只看片段', (t) => {
  const dir = slash(tempDir(t, 'gate-post-dbbulk-'))
  const model = 'Admin/Demo.Admin.Database/Models/ImportRowModel.cs'
  put(dir, model, '[DbBulk("t_import_row")]\npublic class ImportRowModel\n{\n    public long id { get; set; }\n}')
  const fragment = '    [Table("t_import_row")]\n    public string name { get; set; }'
  const exempt = postMessages({ tool_name: 'Edit', cwd: dir, transcript_path: '', tool_input: { file_path: dir + '/' + model, new_string: fragment } })
  assert.equal(exempt.includes('禁止数据注解'), false)
  const missing = postMessages({ tool_name: 'Edit', cwd: dir, transcript_path: '', tool_input: { file_path: dir + '/Admin/Demo.Admin.Database/Models/MissingModel.cs', new_string: fragment } })
  assert.ok(missing.includes('禁止数据注解'))
})

test('--post：Write 仍然报出全部违规，合规的整文件没有 API / EF 规范告警', (t) => {
  const dir = slash(tempDir(t, 'gate-post-write-'))
  const write = (rel, content) => postMessages({ tool_name: 'Write', cwd: dir, transcript_path: '', tool_input: { file_path: dir + '/' + rel, content } })
  const controller = write(CONTROLLER, [
    '[Route("api/v1/notice")]',
    'public class NoticeManagerController : AdminControllerBase',
    '{',
    '  [HttpPut("update")]',
    '  public IActionResult Update() { return Ok(new { ok = true }); }',
    '  [HttpPost("add")]',
    '  public IActionResult Add() => Ok();',
    '}',
  ].join('\n'))
  for (const part of ['HttpPut/HttpDelete/HttpPatch', '禁止匿名对象返回', '[ProducesResponseType]', '[PermissionAuthorize]', '路由应遵循']) {
    assert.ok(controller.includes(part), '应报出：' + part)
  }
  const dbContext = write('Admin/Demo.Admin.Database/DbContext/AdminDbContext.cs', 'protected override void OnModelCreating(ModelBuilder modelBuilder)\n{\n    modelBuilder.Entity<NoticeModel>(b => { });\n}')
  assert.ok(dbContext.includes('ApplyConfiguration'))
  assert.ok(dbContext.includes('拆分到独立 Configuration'))
  assert.ok(write('Admin/Demo.Admin.Database/Models/NoticeModel.cs', '[Table("t_notice")]\npublic class NoticeModel\n{\n    public string name { get; set; }\n}').includes('禁止数据注解'))
  assert.ok(write('Admin/Demo.Admin.Database/Models/NoticeModel.cs', 'public class NoticeModel\n{\n    public string name { get; set; } // varchar(50)\n}').includes('定长 varchar'))
  assert.ok(write('Admin/Demo.Admin.APIService/Services/Pair.cs', 'public class A { }\npublic class B { }').includes('单个 .cs 文件'))
  // 合规：类级权限标注 + 端点有 ProducesResponseType + 规范路由，没有任何 API 规范告警
  const good = write(CONTROLLER, [
    '[Route("api/manager/notice")]',
    '[PermissionAuthorize("sys:notice:list")]',
    'public class NoticeManagerController : AdminControllerBase',
    '{',
    '  [HttpGet("list")]',
    '  [ProducesResponseType(typeof(PageListInfo<List<NoticeItemManagerMap>>), 200)]',
    '  public async Task<IActionResult> GetList() => Ok();',
    '}',
  ].join('\n'))
  assert.equal(/API 规范/.test(good), false)
})

test('功能性目录含 tracker / bootstrap 等内置模块目录', () => {
  assert.equal(isFunctionalFrontendPath('x/src/tracker/tracker.ts'), true)
  assert.equal(isFunctionalFrontendPath('x/src/bootstrap/authBootstrap.ts'), true)
  assert.equal(isFunctionalFrontendPath('x/src/utils/appJump.ts'), true)
  assert.equal(isFunctionalFrontendPath('D:\\x\\src\\layouts\\index.vue'), true)
  assert.equal(isFunctionalFrontendPath('x/src/whatever.txt'), false)
})

test('App 控制器不再被提示缺权限标注', () => {
  assert.equal(needsPermissionWarn('[Authorize(Policy = AppAuthSchemes.AppUserPolicy)]\n[AppAuthGate]\n[HttpPost("list")]'), false)
  assert.equal(needsPermissionWarn('[Authorize]\n[AppUserActive]\n[HttpPost("list")]'), false)
  assert.equal(needsPermissionWarn('[HttpPost("list")]'), true)
})

// ---- 外部技能调用名（技能由外部插件提供后，调用名为 `插件名:技能名`）----

test('has()：自有技能只认裸名与 thirdnet-fullstack: 前缀，外部技能认裸名与任意其他插件前缀', () => {
  assert.equal(has(new Set(['be-api']), 'be-api'), true)
  assert.equal(has(new Set(['thirdnet-fullstack:fe-admin']), 'fe-admin'), true)
  assert.equal(has(new Set(['foo:fe-admin']), 'fe-admin'), false)

  const ext = new Set([
    'vue-best-practices', 'vue-best-practices:vue-best-practices', 'vue-skills-bundle:vue-pinia-best-practices',
    'frontend-design:frontend-design',
  ])
  assert.equal(has(ext, 'vue-best-practices'), true)
  assert.equal(has(ext, 'vue-pinia-best-practices'), true)
  assert.equal(has(ext, 'frontend-design'), true)
  assert.equal(has(ext, 'vue-router-best-practices'), false)

  // 已失效的旧名：按它调用会失败，失败记录不算已加载
  assert.equal(has(new Set(['thirdnet-fullstack:vue-best-practices']), 'vue-best-practices'), false)
  assert.equal(has(new Set(['thirdnet-fullstack:frontend-design']), 'frontend-design'), false)
  // 先按旧名失败、再按正确名成功 → 放行
  assert.equal(has(new Set(['thirdnet-fullstack:vue-best-practices', 'vue-best-practices:vue-best-practices']), 'vue-best-practices'), true)
})

test('--pre 端到端：外部技能带插件前缀的调用名放行（单独安装与合集安装）', (t) => {
  for (const name of ['vue-best-practices:vue-best-practices', 'vue-skills-bundle:vue-best-practices']) {
    const dir = slash(tempDir(t, 'gate-ext-'))
    const transcript = path.join(dir, 'transcript.jsonl')
    t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
    fs.writeFileSync(transcript, skillCall(name))
    const r = runPre(dir, 'x/frontend/web/src/a.vue', transcript, 'Edit')
    assert.equal(r.status, 0, name + ' 应放行：' + r.out)
  }
})

test('--pre 端到端：frontend-design 的外部调用名满足新建页面的任一技能组', (t) => {
  const dir = slash(tempDir(t, 'gate-ext-fd-'))
  const transcript = path.join(dir, 'transcript.jsonl')
  t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
  fs.writeFileSync(transcript, skillCall('vue-best-practices:vue-best-practices') + skillCall('frontend-design:frontend-design'))
  const r = runPre(dir, 'x/frontend/web/src/views/notice/index.vue', transcript)
  assert.equal(r.status, 0, r.out)
})

test('--pre 端到端：自有技能不因陌生插件前缀放行，且任一技能组未满足时阻断原因带安装命令', (t) => {
  const dir = slash(tempDir(t, 'gate-own-'))
  const transcript = path.join(dir, 'transcript.jsonl')
  t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
  fs.writeFileSync(transcript, skillCall('vue-best-practices:vue-best-practices') + skillCall('foo:fe-admin'))
  const r = runPre(dir, 'x/frontend/web/src/views/notice/index.vue', transcript)
  assert.equal(r.status, 2)
  assert.ok(r.reason.includes('fe-admin'))
  assert.ok(r.reason.includes('/plugin install'))
  assert.ok(r.reason.includes('@thirdnet-plugins'))
})

test('--pre 端到端：外部技能未加载时阻断并给出安装命令', (t) => {
  const dir = slash(tempDir(t, 'gate-hint-'))
  const transcript = path.join(dir, 'transcript.jsonl')
  t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: '改个页面' } }) + '\n')
  const r = runPre(dir, 'x/frontend/web/src/a.vue', transcript, 'Edit')
  assert.equal(r.status, 2)
  assert.ok(r.reason.includes('/plugin install'))
  assert.ok(r.reason.includes('@thirdnet-plugins'))
})

test('--pre 端到端：旧名 thirdnet-fullstack: 前缀的外部技能视为未加载，仍阻断', (t) => {
  const dir = slash(tempDir(t, 'gate-old-'))
  const transcript = path.join(dir, 'transcript.jsonl')
  t.after(() => fs.rmSync(cacheFile(transcript), { force: true }))
  fs.writeFileSync(transcript, skillCall('thirdnet-fullstack:vue-best-practices'))
  const r = runPre(dir, 'x/frontend/web/src/a.vue', transcript, 'Edit')
  assert.equal(r.status, 2)
  assert.ok(r.reason.includes('/plugin install'))
})

// ---- 会话内合并：核验范围 = 主 transcript ∪ 同会话 subagents/agent-*.jsonl ----

test('会话内合并：子代理加载、主代理未加载的技能计入', (t) => {
  const file = tempSession(t, userLine(), {
    'agent-a1.jsonl': userLine('子任务') + skillCall('vue-best-practices:vue-best-practices', 's1') + toolResult('s1'),
  })
  assert.ok(has(collectSkillCalls(file), 'vue-best-practices:vue-best-practices'))
})

test('会话内合并：主与子代理都没加载则不含；两份缓存各写各的偏移', (t) => {
  const main = userLine()
  const sub = userLine('子任务')
  const file = tempSession(t, main, { 'agent-a1.jsonl': sub })
  assert.equal(has(collectSkillCalls(file), 'vue-best-practices'), false)
  const subPath = subFile(file, 'agent-a1.jsonl')
  assert.ok(fs.existsSync(cacheFile(subPath)))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile(subPath), 'utf8')).size, bytes(sub))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile(file), 'utf8')).size, bytes(main))
})

test('会话内合并：会话中途才出现的子代理记录，下次收集即并入', (t) => {
  const file = tempSession(t, userLine())
  assert.equal(has(collectSkillCalls(file), 'be-auth'), false)
  put(path.dirname(file), 'transcript/subagents/agent-late.jsonl', skillCall('be-auth'))
  assert.ok(has(collectSkillCalls(file), 'be-auth'))
})

test('会话内合并：主记录与每个子代理记录各自推进偏移', (t) => {
  const main = userLine() + skillCall('be-api')
  const sub = userLine('子任务') + skillCall('be-auth', 's1')
  const file = tempSession(t, main, { 'agent-a1.jsonl': sub })
  const subPath = subFile(file, 'agent-a1.jsonl')
  const called = collectSkillCalls(file)
  assert.ok(called.has('be-api') && called.has('be-auth'))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile(file), 'utf8')).size, bytes(main))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile(subPath), 'utf8')).size, bytes(sub))

  fs.appendFileSync(subPath, skillCall('be-cache', 's2'))
  assert.ok(collectSkillCalls(file).has('be-cache'))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile(file), 'utf8')).size, bytes(main))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile(subPath), 'utf8')).size, fs.statSync(subPath).size)
})

test('会话内合并：transcript_path 为空或主记录不存在时返回 null，不去扫子代理目录', (t) => {
  const dir = slash(tempDir(t, 'gate-noscan-'))
  put(dir, 'nope/subagents/agent-1.jsonl', skillCall('be-auth')) // 旁边有可识别的子代理记录，也不得被读取
  const missing = path.join(dir, 'nope.jsonl')
  t.after(() => fs.rmSync(cacheFile(missing), { force: true }))
  assert.equal(collectSkillCalls(missing), null)
  assert.equal(collectSkillCalls(''), null)
  assert.equal(collectSkillCalls(undefined), null)
  assert.equal(fs.existsSync(cacheFile(missing)), false)
})

test('会话内合并：主记录不可核验则整体 fail-open，任何缓存都不写', (t) => {
  const file = tempSession(t, '', { 'agent-1.jsonl': skillCall('be-auth') })
  assert.equal(collectSkillCalls(file), null)
  assert.equal(fs.existsSync(cacheFile(file)), false)
  assert.equal(fs.existsSync(cacheFile(subFile(file, 'agent-1.jsonl'))), false)
})

test('会话内合并：子代理记录不可核验只是跳过该文件', (t) => {
  const file = tempSession(t, userLine(), { 'agent-empty.jsonl': '', 'agent-junk.jsonl': 'not json at all\n' })
  assert.ok(collectSkillCalls(file) instanceof Set)
  assert.equal(fs.existsSync(cacheFile(subFile(file, 'agent-empty.jsonl'))), false)
  assert.equal(fs.existsSync(cacheFile(subFile(file, 'agent-junk.jsonl'))), false)
  assert.ok(fs.existsSync(cacheFile(file)))
})

test('会话内合并：只认 subagents/ 下的 agent-*.jsonl 文件', (t) => {
  const file = tempSession(t, userLine(), {
    'agent-1.jsonl': skillCall('be-auth'),
    'notes.jsonl': skillCall('be-dict'),
  })
  put(path.dirname(file), 'transcript/subagents/agent-dir.jsonl/x.jsonl', skillCall('be-cache')) // 同名的是目录，不是文件
  const called = collectSkillCalls(file)
  assert.ok(called.has('be-auth'))
  assert.equal(called.has('be-dict'), false)
  assert.equal(called.has('be-cache'), false)
})

test('--pre 端到端：子代理加载了技能后写 src 下的文件不再被拦（复现子代理被误拦的场景）', (t) => {
  const file = tempSession(t, userLine('做任务'))
  const dir = slash(path.dirname(file))
  let r = runPre(dir, 'src/x.test.ts', file)
  assert.equal(r.status, 2)

  // 子代理在自己的记录里加载了技能；钩子拿到的 transcript_path 仍是主记录
  put(dir, 'transcript/subagents/agent-1.jsonl', userLine('子任务') + skillCall('vue-best-practices:vue-best-practices', 's1') + toolResult('s1'))
  r = runPre(dir, 'src/x.test.ts', file)
  assert.equal(r.status, 0, r.out)
  assert.equal(r.out, '')
})

test('--pre 端到端：有子代理记录但没有 Skill 调用，仍然阻断', (t) => {
  const file = tempSession(t, userLine('做任务'), { 'agent-1.jsonl': userLine('子任务') })
  const r = runPre(path.dirname(slash(file)), 'src/x.test.ts', file)
  assert.equal(r.status, 2)
  assert.ok(r.reason.includes('vue-best-practices'))
})

// ---- 失败的调用不计：tool_result 带 is_error:true 的 Skill 调用不算已加载 ----

test('失败的调用不计：同一技能先失败后成功，只计成功的那次', (t) => {
  const file = tempTranscript(t, userLine()
    + skillCall('thirdnet-fullstack:vue-best-practices', 't1') + toolResult('t1', true)
    + skillCall('vue-best-practices:vue-best-practices', 't2') + toolResult('t2'))
  const called = collectSkillCalls(file)
  assert.equal(called.has('thirdnet-fullstack:vue-best-practices'), false)
  assert.ok(called.has('vue-best-practices:vue-best-practices'))
})

test('失败的调用不计：结果后到时增量撤回', (t) => {
  const file = tempTranscript(t, userLine() + skillCall('be-auth', 't1'))
  assert.ok(collectSkillCalls(file).has('be-auth')) // 结果尚未返回：暂按已加载
  fs.appendFileSync(file, toolResult('t1', true))
  assert.equal(collectSkillCalls(file).has('be-auth'), false)
  assert.ok(JSON.parse(fs.readFileSync(cacheFile(file), 'utf8')).failed.includes('t1'))
})

test('失败的调用不计：Write 被钩子拦截留下的错误结果不影响已加载的技能', (t) => {
  const writeUse = JSON.stringify({ type: 'assistant', message: { content: [
    { type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: 'x/src/a.ts' } },
  ] } }) + '\n'
  const file = tempTranscript(t, userLine() + skillCall('be-auth', 't1') + toolResult('t1') + writeUse + toolResult('w1', true))
  assert.ok(collectSkillCalls(file).has('be-auth'))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile(file), 'utf8')).failed.length, 0)
})

test('--pre 端到端：子代理的 Skill 调用失败则仍阻断，追加成功调用后放行', (t) => {
  const file = tempSession(t, userLine('做任务'))
  const dir = slash(path.dirname(file))
  const sub = subFile(file, 'agent-1.jsonl')
  put(dir, 'transcript/subagents/agent-1.jsonl', skillCall('vue-best-practices:vue-best-practices', 's1') + toolResult('s1', true))
  assert.equal(runPre(dir, 'src/x.test.ts', file).status, 2)
  fs.appendFileSync(sub, skillCall('vue-best-practices:vue-best-practices', 's2') + toolResult('s2'))
  const r = runPre(dir, 'src/x.test.ts', file)
  assert.equal(r.status, 0, r.out)
})

test('--pre 端到端：主代理里自有技能调用失败同样不计', (t) => {
  const file = tempTranscript(t, userLine() + skillCall('be-api', 'm1') + toolResult('m1', true))
  const dir = slash(path.dirname(file))
  const target = 'x/Admin/Controllers/NoticeController.cs'
  let r = runPre(dir, target, file, 'Edit')
  assert.equal(r.status, 2)
  assert.ok(r.reason.includes('be-api'))
  fs.appendFileSync(file, skillCall('be-api', 'm2') + toolResult('m2'))
  r = runPre(dir, target, file, 'Edit')
  assert.equal(r.status, 0, r.out)
})

// ---- 小修 ----

test('配套检查：测试文件（*.test.ts / *.spec.ts）不是契约模块', () => {
  assert.equal(companionPaths('D:/p/frontend/web/src/api/modules/manager/notice.test.ts'), null)
  assert.equal(companionPaths('D:/p/frontend/web/src/mock/api/manager/notice.spec.ts'), null)
  assert.equal(companionPaths('D:\\p\\frontend\\minigram\\src\\api\\modules\\orderApi.test.ts'), null)
})

test('--pre 端到端：阻断文案不出现「。。」', (t) => {
  const file = tempTranscript(t, userLine())
  const r = runPre(slash(path.dirname(file)), 'x/frontend/web/src/a.vue', file, 'Edit')
  assert.equal(r.status, 2)
  assert.equal(r.reason.includes('。。'), false)
  assert.ok(r.reason.includes('代替。请先调用对应 Skill 工具加载规则'))
})

test('hooks.json：Skill 重复调用守卫把外部技能的裸名与其插件前缀名视为同一技能', () => {
  const hooks = JSON.parse(fs.readFileSync(new URL('./hooks.json', import.meta.url), 'utf8'))
  const guard = hooks.hooks.PreToolUse.find(h => h.matcher === 'Skill').hooks[0].prompt
  assert.ok(guard.includes('外部技能的裸名与其所属插件的'))
  assert.equal(guard.includes('（裸名与 thirdnet-fullstack: 前缀名视为同一技能）'), false)
})

// ---- 缓存格式（带版本号；旧格式 / 损坏 / 偏移越界一律忽略后重算）----

test('缓存格式：旧格式缓存（无版本号）忽略后重算，并覆盖为新格式', (t) => {
  const file = tempTranscript(t, userLine() + skillCall('be-auth', 't1'))
  fs.writeFileSync(cacheFile(file), JSON.stringify({ size: fs.statSync(file).size, set: ['be-dict'] })) // 旧格式：伪造一个没调用过的技能
  const called = collectSkillCalls(file)
  assert.ok(called.has('be-auth'))
  assert.equal(called.has('be-dict'), false)
  const c = JSON.parse(fs.readFileSync(cacheFile(file), 'utf8'))
  assert.equal(c.v, 2)
  assert.ok(c.byId.some(pair => pair[0] === 't1' && pair[1] === 'be-auth'))
})

test('缓存格式：损坏、偏移越界或字段类型不对的缓存一律忽略', (t) => {
  const file = tempTranscript(t, userLine() + skillCall('be-auth', 't1'))
  const bad = ['{not json',
    JSON.stringify({ v: 2, size: 100000, byId: [], noId: [], failed: [] }),
    JSON.stringify({ v: 2, size: 0, byId: 'x', noId: [], failed: [] })]
  for (const content of bad) {
    fs.writeFileSync(cacheFile(file), content)
    assert.ok(collectSkillCalls(file).has('be-auth'), content)
  }
})

test('失败的调用不计：parseSkillCallsFromText 区分结果出错、正常、未返回与正则兜底四种情形', () => {
  // 不完整的 JSON 行只能走正则兜底，拿不到 id
  const tornLine = '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t4","name":"Skill","input":{"skill":"be-job"\n'
  const st = newFileState()
  parseSkillCallsFromText(skillCall('be-auth', 't1') + toolResult('t1', true)
    + skillCall('be-cache', 't2') + toolResult('t2')
    + skillCall('be-dict', 't3')
    + tornLine + toolResult('t4', true), st)
  const live = liveSkills(st)
  assert.equal(live.has('be-auth'), false) // 结果是错误：不计
  assert.ok(live.has('be-cache')) // 结果正常
  assert.ok(live.has('be-dict')) // 结果尚未返回：暂按已加载
  assert.ok(live.has('be-job')) // 正则兜底行拿不到 id，撤不回
  assert.deepEqual([...st.failed], ['t1'])
})

// ---- Read 拦截（--read）：工作区外的本插件自有技能 / 6 个外部技能的 skills/<名>/SKILL.md 禁止 Read ----
// 钩子只看路径，不要求文件存在。CACHE 模仿 ZCode 插件缓存布局（<缓存根>/thirdnet-plugins/<插件名>/<版本>/skills/…），
// WORKSPACE 是工作区外的一个假想 cwd；两者都在 os.tmpdir() 下，天然位于仓库目录之外
const CACHE = slash(path.join(os.tmpdir(), 'gate-read-cache'))
const WORKSPACE = slash(path.join(os.tmpdir(), 'gate-read-workspace'))
const OWN = CACHE + '/thirdnet-plugins/thirdnet-fullstack/3.3.0/skills'
const OTHER = CACHE + '/thirdnet-plugins/superpowers/7.0.2/skills/brainstorming/SKILL.md'
const toBackslash = p => p.split('/').join('\\')
const userSkill = name => slash(path.join(os.homedir(), '.agents', 'skills', name, 'SKILL.md'))

test('Read 拦截：skillEntryName 只认 skills/<名>/SKILL.md（大小写不敏感、反斜杠归一）', () => {
  assert.equal(skillEntryName(OWN + '/be-auth/SKILL.md'), 'be-auth')
  assert.equal(skillEntryName(toBackslash(OWN) + '\\BE-Auth\\skill.md'), 'be-auth')
  assert.equal(skillEntryName('skills/foo/SKILL.md'), 'foo') // 相对路径
  assert.equal(skillEntryName('C:/x/.claude/skills/banner-design/SKILL.md'), 'banner-design')
  // 非技能入口一律返回 ''
  for (const p of [
    OWN + '/be-auth/references/a.md', OWN + '/be-auth/README.md', OWN + '/be-auth/SKILL.md.bak',
    OWN + '/be-auth/sub/SKILL.md', 'C:/x/myskills/foo/SKILL.md', 'README.md',
  ]) assert.equal(skillEntryName(p), '', p)
  assert.equal(skillEntryName(''), '')
  assert.equal(skillEntryName(undefined), '')
  assert.equal(skillEntryName(null), '')
})

test('Read 拦截：ownSkillNames 取自插件 skills/ 目录名——覆盖全部自有技能，不含外部技能', () => {
  const own = ownSkillNames()
  assert.ok(own instanceof Set)
  for (const name of ['be-auth', 'flow-frontend', 'thirdnet-fullstack', 'flow-review', 'tool-token-usage']) {
    assert.ok(own.has(name), name)
  }
  for (const name of EXTERNAL_SKILLS) assert.equal(own.has(name), false, name)
})

test('Read 拦截：readBlockReason——工作区内放行；工作区外只拦自有技能与 6 个外部技能', () => {
  const own = ownSkillNames()
  // 工作区外：自有技能与外部技能逐个都拦，文案是同一份
  const reason = readBlockReason(OWN + '/be-auth/SKILL.md', WORKSPACE, own)
  assert.ok(reason.includes('请改用 Skill 工具'))
  for (const name of [...own, ...EXTERNAL_SKILLS]) {
    assert.equal(readBlockReason(CACHE + '/x-plugin/1.0.0/skills/' + name + '/SKILL.md', WORKSPACE, own), reason, name)
  }
  // 工作区外：其他插件的技能、用户级技能目录（含与外部技能只差版本段的目录名）、非入口文件放行
  assert.equal(readBlockReason(OTHER, WORKSPACE, own), '')
  assert.equal(readBlockReason(userSkill('brainstorming-1.0.0'), WORKSPACE, own), '')
  assert.equal(readBlockReason(userSkill('frontend-design-3-0.1.0'), WORKSPACE, own), '')
  assert.equal(readBlockReason(OWN + '/be-auth/references/a.md', WORKSPACE, own), '')
  // 工作区内：插件源码维护场景照常可读
  const pluginRoot = OWN.slice(0, -'/skills'.length)
  assert.equal(readBlockReason(OWN + '/be-auth/SKILL.md', pluginRoot, own), '')
  // 前缀同级目录不算工作区内（/a/b 不得豁免 /a/bc/…）；cwd 是文件系统根时整个盘都算工作区内
  assert.ok(readBlockReason(OWN + '/be-auth/SKILL.md', pluginRoot.slice(0, -1), own))
  const root = path.parse(path.resolve(os.tmpdir())).root
  assert.equal(readBlockReason(path.join(root, 'x', 'skills', 'be-auth', 'SKILL.md'), root, own), '')
  // 名单取不到（null）或为空：退回宽口径「工作区外任意技能入口都拦」，不让守卫静默失效
  assert.ok(readBlockReason(OTHER, WORKSPACE, null))
  assert.ok(readBlockReason(userSkill('brainstorming-1.0.0'), WORKSPACE, new Set()))
  // Windows 下 tool_input.file_path 的真实形态是反斜杠；大小写差异不影响判定
  if (process.platform === 'win32') {
    assert.equal(readBlockReason(toBackslash(OWN) + '\\be-auth\\SKILL.md', pluginRoot.toUpperCase(), own), '')
    assert.ok(readBlockReason(toBackslash(OWN) + '\\be-auth\\SKILL.md', WORKSPACE, own))
  }
})

test('--read 端到端：工作区外的自有技能与外部技能被拦，阻断原因同时出现在 stdout JSON 与 stderr', (t) => {
  const dir = slash(tempDir(t, 'gate-read-block-')) // 工作区
  const blocked = [
    OWN + '/be-auth/SKILL.md', // 自有技能，缓存布局
    CACHE + '/thirdnet-plugins/vue-best-practices/0.0.0/skills/vue-best-practices/SKILL.md', // 6 个外部技能之一
    dir + '-backup/plugins/thirdnet-fullstack/skills/flow-frontend/SKILL.md', // cwd 的前缀同级目录
  ]
  if (process.platform === 'win32') blocked.push(toBackslash(OWN) + '\\be-auth\\SKILL.md')
  for (const file_path of blocked) {
    const r = runRead(dir, file_path)
    assert.equal(r.status, 2, file_path + ' 应阻断')
    const parsed = JSON.parse(r.out)
    assert.equal(parsed.decision, 'block')
    // ZCode 在 exit 2 路径上只取 stderr：stderr 必须是同一份完整文案
    assert.equal(r.err, parsed.reason)
    assert.ok(r.err.includes('请改用 Skill 工具'), r.err)
  }
})

test('--read 端到端：其他插件的技能、用户级技能、工作区内副本与非入口文件静默放行', (t) => {
  const dir = slash(tempDir(t, 'gate-read-pass-'))
  const allowed = [
    OTHER, // 其他插件的技能
    CACHE + '/zcode-plugins-official/browser-use/0.5.3/skills/control-browser/SKILL.md',
    userSkill('brainstorming-1.0.0'), // 用户级技能目录
    dir + '/plugins/thirdnet-fullstack/skills/be-auth/SKILL.md', // 工作区内副本（插件源码维护）
    OWN + '/be-auth/references/x.md', // 附属参考文档
    OWN + '/be-auth/README.md', // 技能目录下的非入口文件
    dir + '/README.md',
  ]
  for (const file_path of allowed) {
    const r = runRead(dir, file_path)
    assert.equal(r.status, 0, file_path + ' 应放行：' + r.out + r.err)
    assert.equal(r.out, '', file_path)
    assert.equal(r.err, '', file_path)
  }
})

test('--read 端到端：stdin 不是合法 JSON 时 fail-open（静默放行）', () => {
  const r = spawnSync(process.execPath, [HOOK, '--read'], { input: 'not json', encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '')
  assert.equal(r.stderr, '')
})

test('--pre 端到端：阻断原因同时写 stderr（与 stdout JSON 的 reason 逐字相同）', (t) => {
  const file = tempTranscript(t, userLine())
  const r = runPre(slash(path.dirname(file)), 'x/frontend/web/src/a.vue', file, 'Edit')
  assert.equal(r.status, 2)
  assert.equal(r.err, r.reason)
  assert.ok(r.err.includes('请先调用对应 Skill 工具加载规则'))
})

test('hooks.json：Read 拦截指向 skill-gate.mjs --read，不再内联 node -e 脚本', () => {
  const hooks = JSON.parse(fs.readFileSync(new URL('./hooks.json', import.meta.url), 'utf8'))
  const read = hooks.hooks.PreToolUse.find(h => h.matcher === 'Read').hooks[0]
  assert.equal(read.type, 'command')
  assert.equal(read.command, 'node "${CLAUDE_PLUGIN_ROOT}/hooks/skill-gate.mjs" --read')
  assert.equal(JSON.stringify(hooks).includes('node -e'), false)
})

test('hooks.json：Stop 收尾门含测试门——有底座才查、以工作副本变更集为准、保留「仅测试修改」豁免、用户明示延后可放行', () => {
  const hooks = JSON.parse(fs.readFileSync(new URL('./hooks.json', import.meta.url), 'utf8'))
  const stop = hooks.hooks.Stop[0].hooks[0]
  assert.equal(stop.type, 'prompt')
  const prompt = stop.prompt
  assert.ok(prompt.includes('文档门 + 注释门 + 审查门 + 测试门'))
  // 前置条件：有测试底座才查，无底座的老项目不被卡死（C10）；e2e/ 在 Admin 解决方案根（.slnx 所在目录），
  // 用本插件建项的嵌套布局下它不在项目最外层——不能再写成「项目根下有 e2e/」
  assert.ok(prompt.includes('.slnx 所在目录'))
  assert.ok(prompt.includes('不在项目最外层'))
  assert.equal(prompt.includes('项目根下有 e2e/'), false)
  assert.ok(prompt.includes('或项目里有 testing/'))
  assert.ok(prompt.includes('没有就跳过本门'))
  // 以版本库工作副本的变更集为准，不基于会话 transcript
  assert.ok(prompt.includes('git status --porcelain'))
  assert.ok(prompt.includes('svn status'))
  assert.ok(prompt.includes('不凭对话记忆'))
  // 核验：对应用例、晚于最后一次功能性代码修改的报告、没有未归因的失败
  assert.ok(prompt.includes('e2e/business/'))
  assert.ok(prompt.includes('report.md'))
  assert.ok(prompt.includes('没有未归因的失败'))
  // 3.7.3：隔离了 Critical / Major 产品缺陷同样阻断——只看「没有失败」会把已隔离的严重缺陷放过去
  assert.ok(prompt.includes('没有本项目自己隔离的 Critical / Major 产品缺陷——隔离了 Critical / Major 仍是阻断'))
  // 4.0.0 起：底座自带的隔离（框架日后登记的已知缺陷，结果附录带【底座自带的隔离】标签）不算本项目隔离，不能让收尾门误拦——
  // Admin 模板 0.0.81 的底座没有这类隔离；
  // 新增 / 变更的端点须登记在 e2e/business/permission-matrix.mjs（没登记时全量里的对账用例是红的）
  assert.ok(prompt.includes('底座自带的隔离不算'))
  assert.ok(prompt.includes('e2e/business/permission-matrix.mjs'))
  // 既有的「仅测试修改」豁免保持；用户明示跳过 / 延后可放行
  assert.ok(prompt.includes('仅文档/注释/配置/测试修改'))
  assert.ok(prompt.includes('先不跑测试'))
  // 3.6.0 测试技能合并：统一指到 flow-test；旧技能名不得再出现
  assert.ok(prompt.includes('thirdnet-fullstack:flow-test'))
  assert.ok(prompt.includes('testing/reports/TEST_REPORT.md'))
  assert.equal(prompt.includes('thirdnet-fullstack:test-automation'), false)
  assert.equal(prompt.includes('e2e-test-generator'), false)
  assert.ok(hooks.description.includes('文档门+注释门+审查门+测试门'))
})
