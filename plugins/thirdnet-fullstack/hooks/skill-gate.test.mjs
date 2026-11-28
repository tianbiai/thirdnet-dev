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
  has,
  requiredFrontendSkills,
  companionPaths,
  isFunctionalFrontendPath,
  needsPermissionWarn,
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

// 以钩子的真实调用方式跑一次 --pre，返回 { status, out, reason }（Edit 不触发新建页面的任一技能组）
function runPre(cwd, file_path, transcript, tool_name = 'Write') {
  const r = spawnSync(process.execPath, [HOOK, '--pre'], {
    input: JSON.stringify({ tool_name, cwd, tool_input: { file_path }, transcript_path: transcript }),
    encoding: 'utf8',
  })
  const out = r.stdout.trim()
  return { status: r.status, out, reason: out ? JSON.parse(out).reason : '' }
}

// 一行可被钩子识别的 Skill 调用记录
const skillCall = name => JSON.stringify({ type: 'assistant', message: { content: [
  { type: 'tool_use', name: 'Skill', input: { skill: name } },
] } }) + '\n'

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
    { type: 'tool_use', name: 'Skill', input: { skill: 'api-typescript-spec' } },
  ] } }) + '\n')
  const called = collectSkillCalls(file)
  assert.ok(called.has('vue-best-practices:vue-best-practices'))
  assert.ok(called.has('api-typescript-spec'))
})

test('反斜杠与正斜杠路径得到相同的路由', () => {
  assert.deepEqual(
    requiredFrontendSkills('D:\\x\\frontend\\web\\src\\stores\\a.ts', false),
    requiredFrontendSkills('D:/x/frontend/web/src/stores/a.ts', false),
  )
})

test('小程序工程：新建页面与样式路由到 uniapp-template-setup，web 规则不变', () => {
  // 新建小程序页面：anyOf 组加入 uniapp-template-setup，提示以它为首选
  const page = requiredFrontendSkills('x/frontend/minigram/src/pages/order/index.vue', true)
  const group = page.find(s => typeof s === 'object' && Array.isArray(s.anyOf))
  assert.ok(group, '应包含 anyOf 组')
  assert.deepEqual(group.anyOf, ['uniapp-template-setup', 'admin-template-setup', 'frontend-design', 'design-apple'])
  assert.ok(group.hint.includes('uniapp-template-setup（小程序页面开发指南，首选）'))

  // 小程序样式：由 uniapp-template-setup 约束（--tn-* token），不再要求 design-apple
  const scss = requiredFrontendSkills('x/frontend/minigram/src/styles/themes.scss', false)
  assert.ok(scss.includes('uniapp-template-setup'))
  assert.equal(scss.includes('design-apple'), false)
  assert.ok(requiredFrontendSkills('x/frontend/minigram/src/uni.scss', false).includes('uniapp-template-setup'))

  // web 样式与 web 新建页面保持原规则
  assert.deepEqual(requiredFrontendSkills('x/frontend/web/src/styles/a.scss', false), ['design-apple'])
  const webGroup = requiredFrontendSkills('x/frontend/web/src/views/notice/index.vue', true)
    .find(s => typeof s === 'object')
  assert.deepEqual(webGroup.anyOf, ['admin-template-setup', 'frontend-design', 'design-apple'])
  assert.equal(webGroup.hint.includes('uniapp-template-setup'), false)

  // 反斜杠路径与相对路径同样识别小程序工程
  assert.ok(requiredFrontendSkills('D:\\x\\frontend\\minigram\\src\\pages\\a.vue', true)
    .some(s => typeof s === 'object' && s.anyOf[0] === 'uniapp-template-setup'))
  assert.ok(requiredFrontendSkills('src/pages/a/index.vue', true)
    .some(s => typeof s === 'object' && s.anyOf[0] === 'uniapp-template-setup'))
})

test('--pre 端到端：小程序新建页面未加载技能时阻断并点名 uniapp-template-setup，加载后放行', (t) => {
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
  assert.ok(reason.includes('uniapp-template-setup'))
  assert.ok(reason.includes('vue-best-practices'))

  // 加载 vue-best-practices 与 uniapp-template-setup 后放行
  fs.appendFileSync(transcript, skillCall('vue-best-practices:vue-best-practices') + skillCall('uniapp-template-setup'))
  const passed = run()
  assert.equal(passed.status, 0)
  assert.equal(passed.out, '')
})

test('入口守卫：经目录链接（junction / symlink）调用时同样执行——合规门不得静默失效', (t) => {
  const dir = slash(tempDir(t, 'gate-link-'))
  // 钩子自包含（只依赖 node 内置模块），可整体拷到临时目录经链接目录调用
  const realHooks = path.join(dir, 'real', 'hooks')
  fs.mkdirSync(realHooks, { recursive: true })
  fs.copyFileSync(HOOK, path.join(realHooks, path.basename(HOOK)))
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
  assert.equal(has(new Set(['net-api-developer']), 'net-api-developer'), true)
  assert.equal(has(new Set(['thirdnet-fullstack:admin-template-setup']), 'admin-template-setup'), true)
  assert.equal(has(new Set(['foo:admin-template-setup']), 'admin-template-setup'), false)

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
  fs.writeFileSync(transcript, skillCall('vue-best-practices:vue-best-practices') + skillCall('foo:admin-template-setup'))
  const r = runPre(dir, 'x/frontend/web/src/views/notice/index.vue', transcript)
  assert.equal(r.status, 2)
  assert.ok(r.reason.includes('admin-template-setup'))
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
