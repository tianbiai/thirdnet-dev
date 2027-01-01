// 发版断言脚本 check-layout.mjs 的测试（node:test，零依赖）
// 运行：node --test scripts/check-layout.test.mjs
// 纯规则直接 import；脚本本身顶层直接执行、不可 import，所以把仓库拷到临时目录、做变异后以子进程方式运行。
// 4.0.0 的技能体系结构断言（路由清单 / 入口技能三张表 / 写作约定 / 执行规则一致 / 单一出处 / 插件 README 分层 / 参考文件孤儿 / 旧技能名）
// 以仓库里的真实清单、技能与 README 为合法基准，纯规则与副本变异各测一遍。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { externalSourceError, skillCountErrors, duplicateJsonKeys, frontmatterNameError, frontmatterDuplicateKeyError, markdownDocLinks, readmeSkillVersionErrors, versionRefErrors, changelogVersionErrors, changelogSectionsErrors, staleClaimErrors, singleSourceErrors, volatileFactErrors, envInfoErrors, inEnvScan, routingErrors, brainTableErrors, releaseFlowErrors, writingConventionErrors, executionRuleSyncErrors, orphanReferenceErrors, pluginReadmeLayerErrors, hostNeutralErrors, skillSizeErrors, skillSizeBudgetStaleErrors, canaryCases, canaryCasesErrors, CANARY_ASSERTION_TYPES, SKILL_SIZE_BUDGET } from './check-layout-rules.mjs'

const SCRIPT = fileURLToPath(new URL('./check-layout.mjs', import.meta.url))
const repoRoot = path.resolve(path.dirname(SCRIPT), '..')

// 把仓库（不含版本库与本地缓存目录）拷到临时目录，供变异后运行脚本；脚本的仓库根由自身位置推导，拷过去即可工作
function copyRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const skip = new Set(['.git', 'node_modules', '__pycache__', '.playwright-mcp', '.superpowers', '.zcode'])
  fs.cpSync(repoRoot, dir, {
    recursive: true,
    filter: s => !path.relative(repoRoot, s).split(path.sep).some(part => skip.has(part)),
  })
  return dir
}

// 在副本上运行脚本，返回 { status, out, err }
function run(dir) {
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts', 'check-layout.mjs')], { encoding: 'utf8' })
  return { status: r.status, out: r.stdout, err: r.stderr }
}

// 往技能正文 / 参考文件里追加内容、又指望脚本全绿的对照用例：篇幅预算（SKILL_SIZE_BUDGET）是实测值，一追加就超，
// 所以先把副本里该技能的预算抬高，只让被测的那一组断言发声
function withSizeSlack(dir, skill) {
  const file = path.join(dir, 'scripts', 'check-layout-rules.mjs')
  const re = new RegExp(`('${skill}': \\{ entry: )(\\d+), refs: (\\d+) \\},`)
  const src = fs.readFileSync(file, 'utf8')
  assert.match(src, re, `副本里找不到 ${skill} 的篇幅预算行`)
  fs.writeFileSync(file, src.replace(re, (_, a, e, r) => `${a}${Number(e) + 5000}, refs: ${Number(r) + 5000} },`))
  return dir
}

// 读写副本里的清单
function editMarketplace(dir, fn) {
  const file = path.join(dir, '.claude-plugin', 'marketplace.json')
  const j = JSON.parse(fs.readFileSync(file, 'utf8'))
  fn(j)
  fs.writeFileSync(file, JSON.stringify(j, null, 2) + '\n')
}

// ---- 纯规则：对象形 source 的条目结构 ----

const gitSubdir = { name: 'x', source: { source: 'git-subdir', url: 'https://example.com/a.git', path: 'skills/x', ref: 'main' }, strict: false }
const urlSource = { name: 'y', source: { source: 'url', url: 'https://example.com/b.git', ref: 'main' } }

test('source 结构：git-subdir（含 url / path / ref）与 url（含 url / ref）两种形态合法', () => {
  assert.equal(externalSourceError(gitSubdir), null)
  assert.equal(externalSourceError(urlSource), null)
})

test('source 结构：缺字段、形态未知或类型不对时返回原因', () => {
  const without = (entry, key) => { const c = structuredClone(entry); delete c.source[key]; return c }
  assert.match(externalSourceError(without(gitSubdir, 'path')), /git-subdir.*缺 path/)
  assert.match(externalSourceError(without(gitSubdir, 'url')), /缺 url/)
  assert.match(externalSourceError(without(gitSubdir, 'ref')), /缺 ref/)
  assert.match(externalSourceError(without(urlSource, 'url')), /缺 url/)
  assert.match(externalSourceError({ name: 'z', source: { source: 'github', url: 'https://example.com/c.git', ref: 'main' } }), /git-subdir 或 url/)
  assert.match(externalSourceError({ ...urlSource, strict: 'false' }), /strict 须为布尔/)
  assert.match(externalSourceError({ name: 'a', source: [] }), /source 须为非空对象/)
  assert.match(externalSourceError({ name: 'b', source: null }), /source 须为非空对象/)
})

// ---- 纯规则：自有技能计数 ----

// 六处文档在各处写法不同，这里按实际写法拼出「全部写 n」的一组样例
function skillCountDocs(n) {
  return {
    'plugin.json description': `…Token 统计分析等 ${n} 个自有技能，统一 thirdnet-fullstack: 命名空间；…`,
    'marketplace 条目 description': `…Token 统计分析等 ${n} 个自有技能，统一 thirdnet-fullstack: 命名空间；…`,
    '插件 README.md': `## 技能清单（${n} 个自有 + 6 个外部引用）`,
    '仓库根 README.md': `│       ├── skills/                   # 自有技能 ${n} 个：1 入口 + 7 阶段 + 11 模块 + 1 手册 + ${n - 20} 工具`,
    '仓库根 CLAUDE.md': `# 唯一的本地插件（v3.4.0）：${n} 个自有技能 + 引用 6 个外部技能\n# ${n} 个自有技能（见下「技能体系」）\n## 技能体系（${n} 个自有技能，统一 thirdnet-fullstack: 命名空间）`,
    '全栈开发手册.md': `3. **插件技能说明**（第 4 章）：插件内置 ${n} 个自有技能（另引用 6 个外部技能）\nthirdnet-fullstack 插件内置 **${n} 个自有技能**（另有 6 个…）`,
  }
}

test('自有技能计数：六处文档与实际个数一致时无错', () => {
  assert.deepEqual(skillCountErrors(25, skillCountDocs(25)), [])
})

test('自有技能计数：漏改的每一处各自报出，改对了的不报', () => {
  const stale = skillCountDocs(24)
  stale['仓库根 README.md'] = skillCountDocs(25)['仓库根 README.md'] // 只有这一处改对了
  const errors = skillCountErrors(25, stale)
  assert.equal(errors.length, 5)
  assert.deepEqual(errors.filter(e => e.includes('仓库根 README.md')), [])
  assert.match(errors[0], /plugin\.json description: 应含「等 25 个自有技能」/)
  assert.match(errors.find(e => e.startsWith('仓库根 CLAUDE.md')), /「：25 个自有技能」「# 25 个自有技能（」「技能体系（25 个自有技能」/)
})

test('自有技能计数：根 README 的分类明细之和不等于个数、或某处读不到，都报出', () => {
  const wrongSum = skillCountDocs(25)
  wrongSum['仓库根 README.md'] = '# 自有技能 25 个：1 入口 + 7 阶段 + 11 模块 + 1 手册 + 4 工具'
  assert.match(skillCountErrors(25, wrongSum).join('\n'), /分类明细.*之和为 24，应为 25/)
  assert.equal(skillCountErrors(25, {}).length, 6)
  assert.ok(skillCountErrors(25, {}).every(e => e.endsWith(': 读不到')))
})

// ---- 脚本行为：对仓库副本做变异后运行 ----

test('当前仓库通过发版断言', (t) => {
  const r = run(copyRepo(t))
  assert.equal(r.status, 0, r.out + r.err)
  assert.ok(r.out.includes('插件布局检查全部通过'))
})

test('外部条目缺 path 或 strict 不是布尔 → FAIL 且退出码 1', (t) => {
  for (const mutate of [
    j => { delete j.plugins.find(p => p.name === 'frontend-design').source.path },
    j => { j.plugins.find(p => p.name === 'vue-best-practices').strict = 'false' },
  ]) {
    const dir = copyRepo(t)
    editMarketplace(dir, mutate)
    const r = run(dir)
    assert.equal(r.status, 1, r.out + r.err)
    assert.match(r.err + r.out, /FAIL \S+: source 结构不合法/)
    assert.equal(r.out.includes('OK   外部技能名单'), false)
  }
})

test('外部技能名单缺条目 → FAIL，且不再同屏打印 OK 行', (t) => {
  const dir = copyRepo(t)
  editMarketplace(dir, j => { j.plugins = j.plugins.filter(p => p.name !== 'frontend-design') })
  const r = run(dir)
  assert.equal(r.status, 1)
  assert.match(r.err, /FAIL 外部技能 frontend-design/)
  assert.equal(r.out.includes('OK   外部技能名单'), false)
})

test('hooks.json 不是合法 JSON → 打印 FAIL 行，不抛未捕获异常', (t) => {
  const dir = copyRepo(t)
  fs.writeFileSync(path.join(dir, 'plugins/thirdnet-fullstack/hooks/hooks.json'), '{ 不是 JSON')
  const r = run(dir)
  assert.equal(r.status, 1)
  assert.match(r.err + r.out, /FAIL thirdnet-fullstack.*hooks\.json/)
  assert.equal((r.err + r.out).includes('    at '), false)
})

test('routing.json 缺失或不是合法 JSON → FAIL routing 且退出码 1', (t) => {
  // 清单读不到时合规门的外部技能名单会是空集合，「外部技能名单」断言会静默通过，所以这里单独拦
  const dir = copyRepo(t)
  fs.rmSync(path.join(dir, 'plugins/thirdnet-fullstack/routing.json'))
  let r = run(dir)
  assert.equal(r.status, 1)
  assert.ok((r.out + r.err).includes('FAIL routing'), r.out + r.err)

  const dir2 = copyRepo(t)
  fs.writeFileSync(path.join(dir2, 'plugins/thirdnet-fullstack/routing.json'), '{ 不是 JSON')
  r = run(dir2)
  assert.equal(r.status, 1)
  assert.ok((r.out + r.err).includes('FAIL routing'), r.out + r.err)
})

test('自有技能计数有一处漏改 → FAIL 且退出码 1；删掉一个技能目录而文档不改同样 FAIL', (t) => {
  const dir = copyRepo(t)
  const readme = path.join(dir, 'plugins/thirdnet-fullstack/README.md')
  fs.writeFileSync(readme, fs.readFileSync(readme, 'utf8').replace('技能清单（35 个自有', '技能清单（36 个自有'))
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 自有技能计数: 插件 README\.md: 应含「技能清单（35 个自有」.*共 35 个/)
  assert.equal(r.out.includes('OK   自有技能计数'), false)

  const dir2 = copyRepo(t)
  fs.rmSync(path.join(dir2, 'plugins/thirdnet-fullstack/skills/fe-admin'), { recursive: true, force: true })
  const r2 = run(dir2)
  assert.equal(r2.status, 1, r2.out + r2.err)
  assert.match(r2.err, /FAIL 自有技能计数: plugin\.json description: 应含「等 34 个自有技能」.*共 34 个/)
})

// ---- 纯规则：JSON 重复键 ----

test('JSON 重复键：无重复返回空；不同对象里的同名键不算重复', () => {
  assert.deepEqual(duplicateJsonKeys('{"a":1,"b":{"c":1},"d":[{"e":1},{"e":2}]}'), [])
  assert.deepEqual(duplicateJsonKeys(''), [])
  assert.deepEqual(duplicateJsonKeys(null), [])
})

test('JSON 重复键：同一对象里写重的键带路径报出，数组元素与嵌套都认得出', () => {
  assert.deepEqual(duplicateJsonKeys('{"a":1,"b":{"x":1,"x":2},"a":3}').sort(), ['a', 'b.x'])
  assert.deepEqual(duplicateJsonKeys('{"plugins":[{"strict":false,"category":"development","strict":false}]}'), ['plugins[].strict'])
})

test('JSON 重复键：字符串里的花括号、转义引号与冒号不会被当成结构', () => {
  assert.deepEqual(duplicateJsonKeys('{"p":"{\\"a\\":1} {\\"a\\":2}","q":"x","q":"y"}'), ['q'])
  assert.deepEqual(duplicateJsonKeys('{"prompt":"步骤 → {\\"decision\\":\\"approve\\"}","n":1}'), [])
})

// ---- 纯规则：技能入口 frontmatter ----

test('技能入口 name：与目录名一致返回 null，不一致或找不到时返回原因', () => {
  const ok = '---\nname: be-auth\ndescription: x\nmetadata:\n  version: "1.2.0"\n---\n# 正文\n'
  assert.equal(frontmatterNameError('be-auth', ok), null)
  assert.match(frontmatterNameError('be-auth', ok.replace('name: be-auth', 'name: net-authx')), /name 为「net-authx」，目录名为「be-auth」/)
  assert.match(frontmatterNameError('be-auth', ok.replace('name: be-auth\n', '')), /找不到 name/)
})

test('Markdown 链接：只取指向 .md 的相对链接，代码块、外部地址、锚点与模板占位都不算', () => {
  const text = [
    '正文 [a](references/a.md) 与 [b](../b/SKILL.md#用法) 与 ![图](images/x.md)。',
    '外部 [c](https://example.com/x.md)、锚点 [d](#节)、占位 [e](images/...)、[f](url)、非文档 [g](scripts/x.mjs)。',
    '```md',
    '[h](references/does-not-exist.md)',
    '```',
    '围栏之后 [i](references/i.md "标题")。',
    '~~~',
    '[j](references/j.md)',
    '~~~',
  ].join('\n')
  assert.deepEqual(markdownDocLinks(text), ['references/a.md', '../b/SKILL.md#用法', 'images/x.md', 'references/i.md'])
})

test('根 README 技能版本行：与技能版本不一致才报，不是技能的标题跳过', () => {
  const versions = { 'tool-md-to-word': '0.1.1', 'thirdnet-fullstack': '3.5.0' }
  const readme = [
    '### thirdnet-fullstack (v3.5.0)',
    '### tool-md-to-word (v0.1.0)',
    '### 不是技能的名字 (v9.9.9)',
    '#### tool-md-to-word (v0.1.1)',
  ].join('\n')
  assert.deepEqual(readmeSkillVersionErrors(readme, versions), ['仓库根 README.md: 「### tool-md-to-word (v0.1.0)」与技能 tool-md-to-word 的版本 0.1.1 不一致'])
  assert.deepEqual(readmeSkillVersionErrors('### tool-md-to-word (v0.1.1)', versions), [])
})

// ---- 纯规则：版本引用与 CHANGELOG 版本标题 ----

const versionDocs = {
  pluginReadme: '- **版本**：3.7.3（目录清单 `thirdnet-plugins` v0.103.0）\n\n旧版本 2.56.0 起插件不再自包含\n',
  rootReadme: '│   ├── .claude-plugin/\n│   │   └── marketplace.json   # 插件集合注册清单 (v0.103.0)\n│   └── thirdnet-fullstack/      # 全栈开发插件（v3.7.3）\n',
}
const versionRefs = { plugin: '3.7.3', marketplace: '0.103.0' }

test('版本引用：插件 README 版本行与根 README 两处引用都一致时无错', () => {
  assert.deepEqual(versionRefErrors(versionDocs, versionRefs), [])
})

test('版本引用：插件版本、目录清单版本各漏改一处各自报出；版本号只是出现在别的句子里不算', () => {
  // plugin.json 与 marketplace 顶层都升了，README 两处没跟
  const docs = {
    pluginReadme: versionDocs.pluginReadme.replace('（目录清单 `thirdnet-plugins` v0.103.0）', '（目录清单 `thirdnet-plugins` v0.102.0）')
      + '\n- 仓库根 README 与 CLAUDE.md 的版本引用同步（3.7.4 / 0.104.0）\n',
    rootReadme: versionDocs.rootReadme.replace('（v3.7.3）', '（v3.7.2）'),
  }
  assert.deepEqual(versionRefErrors(docs, { plugin: '3.7.4', marketplace: '0.104.0' }), [
    '插件 README.md: 版本行为 3.7.3，plugin.json 为 3.7.4',
    '插件 README.md: 版本行引用的目录清单为 v0.102.0，marketplace 顶层 metadata.version 为 0.104.0',
    '仓库根 README.md: marketplace.json 一行写的是 (v0.103.0)，marketplace 顶层 metadata.version 为 0.104.0',
    '仓库根 README.md: thirdnet-fullstack/ 一行写的是（v3.7.2），plugin.json 为 3.7.4',
  ])
})

test('版本引用：版本行格式不对或读不到时报出原因，不抛异常', () => {
  const badLine = versionRefErrors({ pluginReadme: '- **版本**：v3.7.3（目录清单 v0.103.0）\n', rootReadme: '' }, versionRefs)
  assert.match(badLine.join('\n'), /插件 README\.md: 版本行格式应为「- \*\*版本\*\*：X\.Y\.Z（目录清单 `thirdnet-plugins` vA\.B\.C）」，实际为「- \*\*版本\*\*：v3\.7\.3（目录清单 v0\.103\.0）」/)
  assert.match(badLine.join('\n'), /仓库根 README\.md: 找不到 marketplace\.json 一行的「\(vA\.B\.C\)」/)
  assert.match(badLine.join('\n'), /仓库根 README\.md: 找不到 thirdnet-fullstack\/ 一行的「（vX\.Y\.Z）」/)
  assert.deepEqual(versionRefErrors({ pluginReadme: '没有版本行\n', rootReadme: '' }, versionRefs).filter(e => e.startsWith('插件 README.md')),
    ['插件 README.md: 找不到「- **版本**：X.Y.Z（目录清单 `thirdnet-plugins` vA.B.C）」版本行'])
  // 不传任何文档也不抛（脚本里读不到的情况由各自的 try/catch 处理）
  assert.equal(versionRefErrors({}, versionRefs).length, 3)
})

test('CHANGELOG 版本标题：首版本与 plugin.json 一致、无重复时无错；不一致、重复、找不到各自报出', () => {
  const text = '# Changelog\n\n## 3.7.3 - 2026-12-15\n\n### Fixed\n\n- x\n\n## 3.7.2 - 2026-12-15\n'
  assert.deepEqual(changelogVersionErrors(text, '3.7.3'), [])
  assert.deepEqual(changelogVersionErrors(text, '3.7.4'), ['CHANGELOG.md: 首个版本标题为 3.7.3，plugin.json 为 3.7.4'])
  // 2.20.0 曾分两段各带一个标题记了两次；只看「## X.Y.Z - 日期」形式的标题，### 小标题不算
  const dup = '## 3.7.3 - 2026-12-15\n\n### Changed\n## 2.20.0 - 2026-07-23\n\n### Changed (v2.12.1 增量)\n- a\n## 2.20.0 - 2026-07-23\n\n### Changed\n- b\n## 2.19.0 - 2026-07-23\r\n'
  assert.deepEqual(changelogVersionErrors(dup, '3.7.3'), ['CHANGELOG.md: 版本标题 2.20.0 出现了不止一次'])
  assert.deepEqual(changelogVersionErrors('# Changelog\n', '3.7.3'), ['CHANGELOG.md: 找不到「## X.Y.Z - YYYY-MM-DD」形式的版本标题'])
  assert.deepEqual(changelogVersionErrors(null, '3.7.3'), ['CHANGELOG.md: 找不到「## X.Y.Z - YYYY-MM-DD」形式的版本标题'])
})

test('CHANGELOG 版本条目：首个版本须有「### 测试」与「### 未验证」两节；缺哪节报哪节，只看首个版本条目', () => {
  const ok = '# Changelog\n\n## 3.7.4 - 2026-12-16\n\n### Fixed\n\n- x\n\n### 测试\n\n- y\n\n### 未验证\n\n无\n\n## 3.7.3 - 2026-12-15\n\n### Fixed\n'
  assert.deepEqual(changelogSectionsErrors(ok), [])
  // 只记了改了什么（Added / Changed / Fixed）、没记测过什么与什么没验证：事后读变更记录答不出来
  const none = '## 3.7.4 - 2026-12-16\r\n\r\n### Added\r\n- a\r\n\r\n### Changed\r\n- b\r\n'
  assert.deepEqual(changelogSectionsErrors(none), [
    'CHANGELOG.md: 首个版本条目（3.7.4）缺少「### 测试」一节：写明做了哪些验证（命令与结果）；没做的写明原因',
    'CHANGELOG.md: 首个版本条目（3.7.4）缺少「### 未验证」一节：没验证到的逐条写清；没有就写「无」',
  ])
  assert.deepEqual(changelogSectionsErrors('## 3.7.4 - 2026-12-16\n\n### 测试\n- y\n'), ['CHANGELOG.md: 首个版本条目（3.7.4）缺少「### 未验证」一节：没验证到的逐条写清；没有就写「无」'])
  // 两节只写在旧版本条目里不算；写成「### 测试记录」这类变体也不算（小节名固定，方便检索）
  const onlyOld = '## 3.7.4 - 2026-12-16\n\n### Fixed\n\n- x\n\n## 3.7.3 - 2026-12-15\n\n### 测试\n- y\n\n### 未验证\n\n无\n'
  assert.equal(changelogSectionsErrors(onlyOld).length, 2)
  const variant = '## 3.7.4 - 2026-12-16\n\n### 测试记录\n- y\n\n### 未验证项\n\n无\n'
  assert.equal(changelogSectionsErrors(variant).length, 2)
  // 找不到版本标题时不在这里报（由 changelogVersionErrors 报）
  assert.deepEqual(changelogSectionsErrors('# Changelog\n'), [])
  assert.deepEqual(changelogSectionsErrors(null), [])
})

// ---- 纯规则：过期说法 ----

test('过期说法：已纠正的旧口径各自命中，带路径与行号报出', () => {
  const errors = staleClaimErrors({
    'a.md': "正文\nINSERT INTO admin.t_sys_menu (menu_name) VALUES ('x')\n",
    'b.md': '菜单/路由为**数据配置**（非技能）\n',
    'c.md': 'created_time:string(ISO 8601)',
    'd.md': '前端 `vue-tsc --noEmit` / `vite build` 通过',
    'e.md': "target: env.VITE_API_TARGET || '__API_PROXY_TARGET__'",
    'f.md': 'Services/{Endpoint}/Xxx{Endpoint}Service.cs',
    'g.md': '项目根有 `e2e/` 时先过测试阶段\n项目根下有 e2e/（ThirdNet 测试底座）才查',
    'h.md': '根目录有 `e2e/` 目录',
    'i.md': '入口技能建项的嵌套布局要在 e2e/target.json 里指路',
    'j.md': '第 8 步要在 e2e/target.json 里给底座登记前端工程位置',
    'k.md': '在其下写 target.json——`{ "webDir": "../../frontend/web" }`',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]),
    ['a.md:2', 'b.md:1', 'c.md:1', 'd.md:1', 'e.md:1', 'f.md:1', 'g.md:1', 'g.md:2', 'h.md:1', 'i.md:1', 'j.md:1', 'k.md:1'])
  assert.match(errors[0], /菜单是代码定义/)
  assert.match(errors[2], /yyyy-MM-dd HH:mm:ss，不是 ISO 8601/)
  assert.match(errors[3], /npm run type-check/)
  assert.match(errors[6], /Admin 解决方案根/)
  assert.match(errors[9], /0\.0\.72 起自动识别/)
  // 大小写不敏感的写法也算（insert into ADMIN.T_SYS_MENU）
  assert.equal(staleClaimErrors({ 'x.md': 'insert into ADMIN.T_SYS_MENU values (1)' }).length, 1)
})

test('过期说法：旧测试技能名（test-automation / e2e-test-generator）命中即报；更新日志的历史行豁免', () => {
  const errors = staleClaimErrors({
    'a.md': '委派 `thirdnet-fullstack:test-automation` 跑回归',
    'b.md': '非 ThirdNet 项目走 e2e-test-generator。',
    'c.md': '| 2026-12-13 | V2.4 | 新增 test-automation 测试编排技能 |',
    'd.md': '| 2026-12-14 | V2.7 | test-automation 与 e2e-test-generator 并为 flow-test |',
    'e.md': '统一的 flow-test 技能',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), ['a.md:1', 'b.md:1'])
  assert.match(errors[0], /flow-test/)
})

test('过期说法：小程序运行时——「只跑 H5」旧口径命中即报，现行口径与豁免词不报', () => {
  const errors = staleClaimErrors({
    'a.md': '小程序用例只跑 H5，别想微信',
    'b.md': '小程序界面用例仅跑在 H5',
    'c.md': '微信运行时自动化不做，太麻烦',
    'd.md': '小程序用例运行时可选，默认微信',
    'e.md': '历史口径：小程序用例只跑 H5（已改判）',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), ['a.md:1', 'b.md:1', 'c.md:1'])
  assert.match(errors[0], /运行时可选，默认微信/)
})

test('过期说法：写回「SVN 提交会按 .gitignore 自动忽略」命中即报；现行口径与豁免词不报', () => {
  const errors = staleClaimErrors({
    'a.md': 'Git / SVN 提交会按 `.gitignore` 自动忽略该文件',
    'b.md': 'SVN 提交会按 .gitignore 自动忽略开发配置',
    'c.md': 'SVN 不读 .gitignore：要设 svn:global-ignores',
    'd.md': 'Git 工程靠 .gitignore；SVN 工程不按 .gitignore 忽略',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), ['a.md:1', 'b.md:1'])
  assert.match(errors[0], /SVN 不读 \.gitignore/)
})

test('过期说法：授权模型重构后的旧说法（X-API-Key、已删除的终端守卫与放行标记、Service 只迁移不报清单、dotnet new list 看版本）命中即报；现行口径与豁免词不报', () => {
  const errors = staleClaimErrors({
    'a.md': 'API Key 的请求头：`X-API-Key: {api_key}`',
    'b.md': '有意接受 miniapp 令牌的控制器标 `[AllowMiniAppUser]`',
    'c.md': '全局守卫 `ManagerUserTypeGuardAttribute` / `PasswordChangeRequiredAttribute` 由框架默认注册',
    'd.md': 'Service 只调 `InitializeDatabasesAsync()`（迁移 ServiceDbContext + 菜单对账）',
    'e.md': '实际版本以 `dotnet new list` 与解决方案根的 `.template-version.json` 为准',
    'f.md': '`dotnet new list thirdnet-*` 核对已安装的模板版本',
    'g.md': 'API Key 走 `Authorization: Bearer sk-…`；`X-API-Key` 请求头已停收',
    'h.md': '该过滤器与放行标记 `[AllowMiniAppUser]` 已删除；WebAPI 0.0.39 及更早靠 `ManagerUserTypeGuardAttribute` 拦截',
    'i.md': 'Service 的 `Program.cs` 同样四项启动调用；0.0.65 及更早只有第一项',
    'j.md': '`dotnet new list` 只列模板名、短名、语言与标记，不带版本',
    'k.md': '不带参数的 `dotnet new uninstall` 列出各模板包的版本（`dotnet new list` 只确认模板已注册，不显示版本）',
    'l.md': '已装过的用 `dotnet new list thirdnet-admin` 确认模板还在',
    'm.md': '版本不要用 `dotnet new list` 看',
    'n.md': '还在发 `X-API-Key` 的旧客户端需要改用 `Authorization: Bearer sk-…`',
    'o.md': '不要再加 `[AllowMiniAppUser]`',
    'p.md': 'Service 不只调 `InitializeDatabasesAsync()`',
    'q.md': 'Admin 模板 0.0.78 及更早靠 `ManagerUserTypeGuardAttribute` 拒收',
    'q2.md': 'WebAPI 0.0.41 起没有 `ManagerUserTypeGuardAttribute`（0.0.39 及更早有它，已删除）',
    'r.md': '把 `X-API-Key` 改成 `Authorization: Bearer sk-…`',
    's.md': '不要发 Basic，改用 `X-API-Key` 请求头',
    't.md': '沿用旧的 `X-API-Key` 请求头即可',
    'u.md': '`X-API-Key` 已删除',
    'v.md': '把请求头从 Bearer 改成 `X-API-Key`',
    'w.md': '用 `Authorization: Bearer sk-…` 替代 `X-API-Key` 请求头',
    'x.md': '`X-API-Key` 请求头不用再带',
    'y.md': '替换成 `X-API-Key` 请求头',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), ['a.md:1', 'b.md:1', 'c.md:1', 'd.md:1', 'e.md:1', 'f.md:1', 's.md:1', 't.md:1', 'v.md:1', 'y.md:1'])
  assert.match(errors[0], /Authorization: Bearer sk-…/)
  assert.match(errors[1], /ManagerUser/)
  assert.match(errors[3], /InitializeScopeCatalogTableAsync/)
  assert.match(errors[4], /dotnet new uninstall/)
})

test('过期说法：「两个守卫」、令牌失效缓存的默认实现「内存实现」、JwtOptions 的 type 当密钥类型命中即报；现行口径与豁免词不报', () => {
  const errors = staleClaimErrors({
    'a.md': '| 需改密令牌可访问的非白名单端点 | `be-auth` | 对照白名单清单核端点特性；两个守卫为框架级，Service 宿主同样生效 |',
    'b.md': 'WebAPI 0.0.39 及更早有两个守卫：`PasswordChangeRequiredAttribute` 与 `ManagerUserTypeGuardAttribute`',
    'c.md': '两个守卫（拒收小程序令牌的那个已删除）只剩一个',
    'd.md': '| `IAccountTokenTimeCache` | 存取失效时间戳（`DefaultAccountTokenTimeCache` 为内存实现）。 |',
    'e.md': '内存实现：`DefaultAccountTokenTimeCache`',
    'f.md': '| `IAccountTokenTimeCache` | 框架默认的 `DefaultAccountTokenTimeCache` 恒返回未命中；Admin 与 Service 都换成 `TokenCache` |',
    'g.md': '| `JwtOptions` | `type` | 密钥类型（SM2/RSA） |',
    'h.md': '| `JwtOptions` | `type` | 加密算法类型 |',
    'i.md': '| `JwtOptions` | `type` | 模板值 `SM2`；代码没有读取点，签名算法由 `AddAdminCommonInfrastructure` 固定按国密注册 |',
    'j.md': 'TokenCache 用内存实现做读缓存',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), ['a.md:1', 'd.md:1', 'e.md:1', 'g.md:1', 'h.md:1'])
  assert.match(errors[0], /只有 PasswordChangeRequiredAttribute 一项/)
  assert.match(errors[1], /恒返回未命中/)
  assert.match(errors[3], /没有读取点/)
})

test('过期说法：把空号（Admin 模板 0.0.79 / 0.0.80、WebAPI 0.0.40、Service 模板 0.0.66、create-thirdnet-admin 0.0.50）写成「起」、按已删除的分支名校准、旧的底座规模（500 / 506 / 666 条、6 ~ 8 分钟）命中即报；写明空号的、基线迁移与带日期的历史行、现行口径不报', () => {
  // 新人手册 05-测试.md 的真实行（原先写「约 500 条」）：章节改了口径就同步这里，末尾的同步断言会在它不再是章节原文时报错
  const manualLine = '先跑新功能的子集，绿了再跑全量回归（几百条、含小程序用例，实际条数看 AI 给的提示）'
  const errors = staleClaimErrors({
    // 空号写成「起」：框架仓 2026-12-23 发版跳过了准备过的 0.0.40 / 0.0.79 / 0.0.80 / 0.0.66 / 0.0.50，服务器上没有这几个号
    'a.md': 'ThirdNet Admin 模板 0.0.79 起内置 29 个 Manager 控制器（26 个业务 + 3 个范例）',
    'b.md': '（Admin 模板 0.0.79 起；Admin 模板 0.0.78 及更早，对应 WebAPI 0.0.39）',
    'c.md': '> 基线：授权口径按框架仓 `feature/rbac-e2e-coverage` 分支校准（2026-12-20）',
    'd.md': '一轮全量约 6 ~ 8 分钟（TS 500 条上下），超过执行环境单条命令的时限',
    'e.md': '点名配置项目、或过滤条件碰到它们，都会变成 506 条全量',
    'f.md': manualLine,
    'g.md': '只改到 Admin 模板 0.0.79 为止，之后的版本不再提',
    'h.md': '（产品代码没有再变，只变了版本号：Admin 模板 0.0.79 → 0.0.80）',
    'i.md': '**2026-12-20 按框架仓 `feature/rbac-e2e-coverage` 分支源码做了第二次整体校准；2026-12-21 该分支合入 `main` 后按 `main` 复核了一遍**',
    'j.md': '> 基线：授权口径按框架仓 `main` 源码校准（WebAPI 0.0.41 / Admin 模板 0.0.81 起，2026-12-23 复核）。',
    'k.md': '一轮全量 666 条上下（Admin 模板 0.0.81 的底座），微信运行时下实测 25 分钟上下、H5 下短得多',
    'l.md': '上一版（Admin 模板 0.0.78 及更早）的底座 6 ~ 8 分钟能跑完',
    // 豁免词跟在命中后面：多半只是同一行的另一个事实，现行口径照样写错了
    'm.md': '一轮全量约 6 ~ 8 分钟（Admin 模板 0.0.78 起支持多项目并行）',
    'n.md': 'Admin 模板 0.0.79 起内置四个范例接口（版本号 Admin 模板 0.0.79 → 0.0.80）',
    // 波浪号两侧不带空格、或用全角波浪号的「6~8 分钟」同样是旧口径（全栈开发手册与新人手册的写法，只认带空格的半角写法时漏网）
    'o.md': '全量一轮 6~8 分钟',
    'p.md': '说好 6～8 分钟，跑了一轮全量却要 20 多分钟',
    // 空号规则的另三种包名写法：WebAPI 0.0.40 与「Admin 模板 0.0.80 起」同在一行（4.2.1 之前 be-auth 的基线行）
    'q.md': '> 基线：授权口径按框架仓 `main` 源码校准（WebAPI 0.0.40 / Admin 模板 0.0.80 起，2026-12-21 复核）',
    'r.md': 'Scope 候选下拉（create-thirdnet-admin 0.0.50 起）',
    's.md': 'Service 模板 `0.0.66` 起中间件有 9 个',
    // 「及更早」的边界写到了空号上，同样是错口径（空号规则不拿「及更早」豁免）
    'x.md': 'Admin 模板 0.0.80 及更早要显式接入 IP 黑名单',
    // 同一行写明是空号 / 没发布的可以提（整行豁免）
    't.md': '当时基线是 Admin 模板 0.0.80，这一号从未推送，是空号',
    'u.md': '中间准备过的 WebAPI 0.0.40 没有发布，不能写成「起」',
    // 带日期的历史行（日期在第一格或第二格）照实记当时的基线与规模
    'v.md': '| 2026-12-21 | 校准 | Admin 模板 0.0.80 起，全量 666 条 |',
    'w.md': '| 1.4 | 2026-12-21（按 Admin 模板 0.0.80 复核，全量 666 条） |',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), ['a.md:1', 'b.md:1', 'c.md:1', 'd.md:1', 'e.md:1', 'g.md:1', 'k.md:1', 'm.md:1', 'n.md:1', 'o.md:1', 'p.md:1', 'q.md:1', 'r.md:1', 's.md:1', 'x.md:1'])
  assert.match(errors[0], /从未发布/)
  assert.match(errors[2], /合入并删除/)
  assert.match(errors[3], /现行数字见 flow-test\/references\/ts-test-index\.md 的快照/)
  assert.match(errors[6], /旧的 500 \/ 506 \/ 666 \/ 660 条/)
  assert.match(errors[11], /从未发布/)
  assert.ok(fs.readFileSync(path.join(repoRoot, 'docs/new-hire-manual/chapters/05-测试.md'), 'utf8').includes(manualLine),
    '回归组里的 f.md 已不是新人手册 05-测试.md 的原文，改完章节要同步这里')
})

test('不写死：规模与耗时、「现行基线」说法、清单计数——快照与基线归属文件允许，带日期的历史行与带版本限定的历史举例豁免', () => {
  const snap = 'plugins/thirdnet-fullstack/skills/flow-test/references/ts-test-index.md'
  // 规模与耗时：条数、自带跳过的条数、耗时都拦
  assert.ok(volatileFactErrors({ 'a.md': '全量一轮 704 条上下' }).some(e => e.includes('a.md:1')))
  assert.ok(volatileFactErrors({ 'a.md': '没带 --with-service 时 10 条微服务用例带原因跳过' }).length > 0)
  assert.ok(volatileFactErrors({ 'a.md': '微信运行时下实测约 26 分钟、整轮 30 分钟上下' }).length > 0)
  assert.ok(volatileFactErrors({ 'a.md': '微服务域横扫（09-x/endpoint-matrix-service.spec.ts，6 条）' }).length > 0)
  // 快照文件是唯一允许写现行数字的地方（694 为主、括注 704）
  assert.deepEqual(volatileFactErrors({ [snap]: '全量 694 条（带 --with-service 704 条，--list 收集 704）' }), [])
  // 带日期的历史行豁免；命中之前带版本限定（0.0.7x）的历史举例豁免
  assert.deepEqual(volatileFactErrors({ 'a.md': '| 2026-12-23 | V2.18 | 全量 704 条、约 26 分钟 |' }), [])
  assert.deepEqual(volatileFactErrors({ 'a.md': '0.0.73 底座走查样本 523 条' }), [])
  // 「现行基线」：基线行、归属句、对照源码、按版本整理都拦；归属文件允许
  assert.ok(volatileFactErrors({ 'a.md': '基线：授权口径按框架仓 main 源码校准（WebAPI 0.0.41 / Admin 模板 0.0.81 起）' }).length > 0)
  assert.ok(volatileFactErrors({ 'a.md': '表里的键是 Admin 模板 0.0.81 的' }).length > 0)
  assert.ok(volatileFactErrors({ 'a.md': '对照 Admin 模板 0.0.81 的源码' }).length > 0)
  assert.ok(volatileFactErrors({ 'a.md': 'known-keys.md 按 Admin 模板 0.0.81 整理' }).length > 0)
  assert.deepEqual(volatileFactErrors({ [snap]: '下表的数字按 Admin 模板 0.0.81 的底座统计' }), [])
  // 「X 起」「X 及更早」是引入标记，不命中；空号句归空号规则管，这里不碰
  assert.deepEqual(volatileFactErrors({ 'a.md': '多项目并行（Admin 模板 0.0.78 起）' }), [])
  assert.deepEqual(volatileFactErrors({ 'a.md': '旧口径是 WebAPI 0.0.39 及更早的行为' }), [])
  assert.deepEqual(volatileFactErrors({ 'a.md': '0.0.80 没有发布，是空号' }), [])
  // 清单计数：两种语序、阿拉伯与中文数字（两到十）都认；「一」与清单名词之外的说法不认；带日期的历史行豁免
  assert.ok(volatileFactErrors({ 'a.md': '内置 29 个 Manager 控制器' }).length > 0)
  assert.ok(volatileFactErrors({ 'a.md': 'API 模块 27 个、Composable 14 个' }).length > 0)
  assert.ok(volatileFactErrors({ 'a.md': 'appsettings.json 有 19 个顶层键' }).length > 0)
  assert.ok(volatileFactErrors({ 'a.md': 'UseThirdNetMvc（10 个中间件的执行顺序）' }).length > 0)
  assert.ok(volatileFactErrors({ 'a.md': 'Admin 内置 11 个缓存域' }).length > 0)
  assert.ok(volatileFactErrors({ 'a.md': '禁改 96 条内置按钮的标识' }).length > 0)
  assert.deepEqual(volatileFactErrors({ 'a.md': '新增一个顶层键时同步登记' }), [])
  assert.deepEqual(volatileFactErrors({ 'a.md': '三个具名策略与两个终端策略' }), [])
  assert.deepEqual(volatileFactErrors({ 'a.md': '| 1.2 | 2026-12-21 | 对照 Admin 模板 0.0.80 订正 29 个控制器 |' }), [])
})

test('过期说法：Jenkins 地址「非本机必须 HTTPS」是旧口径（4.3.1 起 http:// 与 https:// 都放行）；现行口径、豁免说明与测试替身的报错文案不报', () => {
  const src = { 'a.md': '' }
  const catches = text => staleClaimErrors({ ...src, 'a.md': text }).some(e => e.includes('a.md:1') && e.includes('协议'))
  // 原文档里的几种写法（含省略成「非本机 HTTPS」的）
  assert.ok(catches('- 非本机 `JENKINS_URL` 必须是 HTTPS。'))
  assert.ok(catches('- 非本机 `JENKINS_URL` 必须是 HTTPS。技能不持有审批人凭据'))
  assert.ok(catches('| `doctor` | 体检：管理员认证、非本机 HTTPS、7 个必需插件'))
  assert.ok(catches('JENKINS_URL 不是本机地址时必须用 HTTPS：http://x'))
  // 现行口径、带「已改 / 不再 / 旧口径」的说明、带版本号的迁移说明
  assert.deepEqual(staleClaimErrors({ 'a.md': '- `JENKINS_URL` 支持 `http://` 与 `https://`，内网可用 HTTP（令牌明文传输的风险由使用方接受）。' }), [])
  assert.deepEqual(staleClaimErrors({ 'a.md': '| `doctor` | 体检：`JENKINS_URL` 协议、管理员认证、' }), [])
  assert.deepEqual(staleClaimErrors({ 'a.md': '非本机地址不再要求 HTTPS（4.3.1 起放行 http://）' }), [])
  assert.deepEqual(staleClaimErrors({ 'a.md': '「非本机必须 HTTPS」是旧口径，已改' }), [])
  // 与 Jenkins 地址无关的「必须是 http(s) 地址」是格式说明，不归这条管（框架小程序模板的 --api-target 说明）；其它 HTTPS（NuGet、agent 出站）同理
  assert.deepEqual(staleClaimErrors({ 'a.md': '| `--api-target` | 必须是 http(s) 地址，不含空白与控制字符 |' }), [])
  assert.deepEqual(staleClaimErrors({ 'a.md': 'NuGet 源是 HTTP：.NET 10 SDK 下要带 --allow-insecure-connections，否则报「NuGet 需要 HTTPS 源」' }), [])
  // 测试替身伪造 jenkins.sh 的报错文案（flow-release 的 release-status.test.mjs）；agent 出站要求不是 JENKINS_URL 的协议要求
  assert.deepEqual(staleClaimErrors({ 'a.test.mjs': '  down) echo "错误：JENKINS_URL 不是 HTTPS" >&2; exit 1 ;;' }), [])
  assert.deepEqual(staleClaimErrors({ 'a.md': 'Agent 离线：出站 443/HTTPS 到 Jenkins、代理/证书' }), [])
})

test('过期说法：dotnet nuget locals 清缓存写成位置参数是旧写法（现行是选项 --clear / -c）命中即报；现行写法、带「已改 / 旧写法」的说明不报', () => {
  const old = text => staleClaimErrors({ 'a.md': text }).some(e => /a\.md:\d+ /.test(e) && e.includes('--clear'))
  // 旧写法用拼接写法，规则文件与本夹具里都不留连写的字面量
  assert.ok(old('dotnet nuget locals http-cache ' + 'clear'))
  assert.ok(old('dotnet nuget locals http-cache ' + 'CLEAR'))
  assert.ok(old('# 2. 安装最新模板\ndotnet nuget locals http-cache ' + 'clear\ndotnet new install ThirdNet.Admin.Template --force'))
  // 现行写法不报（长选项、短选项、列出路径）
  assert.deepEqual(staleClaimErrors({ 'a.md': 'dotnet nuget locals http-cache --clear' }), [])
  assert.deepEqual(staleClaimErrors({ 'a.md': 'dotnet nuget locals http-cache -c' }), [])
  assert.deepEqual(staleClaimErrors({ 'a.md': 'dotnet nuget locals http-cache --list' }), [])
  // 说明性的提及：同一行写明旧写法 / 已改 / --clear 的不报
  assert.ok(!old('旧写法 `dotnet nuget locals http-cache ' + 'clear` 已改为 `--clear`'))
  assert.ok(!old('不要再写 dotnet nuget locals http-cache ' + 'clear'))
})

test('过期说法：4.7.0 收口的五条过渡口径——小程序生产构建「未注入即构建登录必然失败 / build:mp-weixin 成功」、Action 不声明 CancellationToken、不指望日志脱敏兜底、菜单 Mock 两份数据源、业务 scope 登记 E2E-LIM-001——写回即报；现行口径与带版本限定的说法不报', () => {
  const hit = (text, word) => staleClaimErrors({ 'a.md': text }).some(e => /^a\.md:\d+ /.test(e) && e.includes(word))
  // 旧口径（取自 4.6.0 的正文）
  assert.ok(hit('**操作日志参数**：Action 不声明 `CancellationToken` 参数（框架 `OperLogFilter` 修复前）——它逐个序列化 Action 参数', 'CancellationToken'))
  assert.ok(hit('| ② | 菜单——**两份数据源都要加** | `menu.ts` 的 `mockMenuList`', 'mockMenuList'))
  assert.ok(hit("这一行登记 `knownDefects: [{ credential: 'apiKey', id: 'E2E-LIM-001' }]`（底座机制，按已知缺陷计、不红）", 'scopes'))
  assert.ok(hit('- [ ] `npm run build:mp-weixin` 成功', ':proto'))
  assert.ok(hit('npm run build:h5 && npm run build:mp-weixin   # 双端构建通过', ':proto'))
  assert.ok(hit('未注入即构建则登录必然失败（模板刻意让配置缺失显性化）', ':proto'))
  assert.ok(hit('不指望日志脱敏兜底（脱敏按字段名匹配，`contact_phone` 这类业务字段名不一定命中）', 'RecordResponse'))
  // 带版本限定的历史说法不报
  for (const line of [
    'create-thirdnet-uniapp 0.0.10 及更早没有守卫：未注入即构建则登录必然失败',
    'Admin 模板 0.0.85 及更早的 OperLogFilter 有缺陷：Action 不声明 `CancellationToken` 参数',
    'create-thirdnet-admin 0.0.53 及更早菜单是两份数据源，都要加',
  ]) assert.deepEqual(staleClaimErrors({ 'a.md': line }), [], line)
  // 现行口径（取自 4.7.0 的正文；正文改了这些行时同步这里）不报
  for (const line of [
    '**操作日志参数**：Action 可以声明 `CancellationToken` 参数（Admin 模板 ≥ 0.0.86 / Service 模板 ≥ 0.0.70 起 `OperLogFilter` 序列前会剔除）；更早的模板不要声明——序列化抛异常被整体吞掉，**该 Action 的操作日志整条丢失，接口照常 200**。',
    '- [ ] 签发令牌 / 密钥或响应带手机号、证件号等 PII 的端点 `[OperLog]` 标 `RecordResponse = false`；登录类端点一律标 `RecordFailure = true`；模板早于 Admin 0.0.86 / Service 0.0.70 时 Action 不声明 `CancellationToken`',
    '**敏感响应**：签发令牌、密钥的端点，`[OperLog]` 必须标 `RecordResponse = false`——可复用的凭据不落日志；响应带手机号、证件号等 PII 的端点同样标上（Admin 模板 ≥ 0.0.86 起 `OperLogRedactor` 已覆盖常见 PII 字段名与裸值，这里仍标上作为第一道防线）。',
    '| ② | 菜单 | `menu.ts` 的 `mockMenuList`（`MenuItem[]`，菜单管理页读；`auth.ts` 的 `mockMenuTree` 由它投影而来，侧边栏与动态路由读的就是这份投影——create-thirdnet-admin ≥ 0.0.54 起只改这一处） | 页面没有路由，访问 `/模块/页面` 直接 `No match` |',
    '`mock/data/manager/auth.ts`（`mockCurrentUser`、`mockMenuTree`——由 `menu.ts` 的 `mockMenuList` 投影而来，侧边栏与动态路由读的就是它；',
    '**业务自定义 scope**：不用再登记 `knownDefects`；没升级的底座才按已知缺陷登记 `E2E-LIM-001`，并在业务用例里钉住真实行为（无 / 错 scope → 401 / 403）。',
    '- [ ] `npm run build:mp-weixin:proto` 成功（编译验证用演示构建：直接跑 `build:mp-weixin` 会被脚手架 ≥ 0.0.11 的 `build-guards` 拒绝',
    'npm run build:h5:proto && npm run build:mp-weixin:proto   # 双端编译验证走演示构建；生产构建要先注入 VITE_* 三个变量，否则被 build-guards 拒绝',
    '未注入 `VITE_API_TARGET` / `VITE_APP_KEY` / `VITE_APP_SECRET` 即构建会被 `build-guards` 在构建期拒绝（脚手架 ≥ 0.0.11 起；此前是静默产出登录必然失败的包）',
    '- 凭据分层：演示凭据只落 `.env.development` / `.env.prototype`；`.env` 与 `.env.production` 留空，未注入即构建会被 `build-guards` 在构建期拒绝并点名缺哪几个变量（刻意让配置缺失显性化）；无后端的演示包走 `:proto` 脚本。',
    'public override async Task WorkAsync(CancellationToken cancellationToken)',
  ]) assert.deepEqual(staleClaimErrors({ 'a.md': line }), [], line)
})

test('过期说法：4.8.0 收口的两条——帮助页的旧地址 /swagger/{key}/swagger.json、缓存 TTL 的「会话 10min」——写回即报；现行口径与带否定的说法不报', () => {
  const hit = (text, word) => staleClaimErrors({ 'a.md': text }).some(e => /^a\.md:\d+ /.test(e) && e.includes(word))
  // 旧口径（取自 4.7.0 的正文与模板 appsettings.json 的注释）
  assert.ok(hit('| `HelpPage` | `CompanyName` / `Versions` | Swagger 帮助页；`Versions` 是「路由前缀 → 版本标识」分组（模板值 `admin`），访问地址 `/swagger/{key}/swagger.json` |', '/help/'))
  assert.ok(hit('访问地址格式：/swagger/{key}/swagger.json', '/help/'))
  assert.ok(hit('分组文档在 /swagger/{version}/swagger.json', '/help/'))
  // 4.8.1：命中式放宽——分组名带点号（版本号）或是中文占位时同样算旧地址
  assert.ok(hit('分组文档在 /swagger/1.0/swagger.json', '/help/'))
  assert.ok(hit('访问地址 /swagger/{分组名}/swagger.json', '/help/'))
  assert.ok(hit('| TTL 取值符合数据类型（用户/权限 8h、引用数据 24h、token 7d、会话 10min、验证码 5min） | `be-cache` |', 'admin-cache-domains'))
  assert.ok(hit('会话 10 分钟', 'admin-cache-domains'))
  // 带否定 / 版本限定的说法不报
  for (const line of [
    '`/swagger/{key}/swagger.json` 是旧地址，现行模板上 404',
    '此前写的 /swagger/{key}/swagger.json 已改为 /help/{分组名}/swagger.json',
  ]) assert.deepEqual(staleClaimErrors({ 'a.md': line }), [], line)
  // 现行口径（取自 4.8.0 的正文；正文改了这些行时同步这里）不报
  for (const line of [
    '| `HelpPage` | `CompanyName` / `Versions` | Swagger 帮助页：UI 在 `/help/index.html`，分组文档在 `/help/{分组名}/swagger.json`——分组名一是 API 版本组（业务接口文档），二是 `Versions` 配的键（模板值 `admin`，指框架自己的运维接口）；`/swagger/*` 全部 404 |',
    '**10. 编译与 Swagger 自查**：`dotnet build` 零警告；启动后直连后端的帮助页（`/help`）逐个调用本次端点，别经 Vite dev server 访问（它只代理 `/api/manager` 与 `/uploads`，其它路径回 SPA 页）；`/swagger` 开头的旧地址 404 属正常。',
    '| TTL 取值符合数据类型（用户/权限 8h、引用数据 24h、token 7d、验证码 5min、在线 540s；全表见 `be-cache` 的 admin-cache-domains.md） | `be-cache` | TTL 常量与表一致 |',
  ]) assert.deepEqual(staleClaimErrors({ 'a.md': line }), [], line)
})

test('过期说法：4.10.0 对照框架 12-26 → 12-31 发版收口的八条——时间戳校验默认 false、Service 不注册 IApiKeyValidator / 须自行注册 / 不覆盖、Service 不注册 OperLogFilter、schema 模板值 service、SwaggerAuth 任一为空不启用、--nupkg 多实例被忽略、小程序 Mock 剥离仍一律 {} / 内联无参插件、模板带 eslint.config.js / npm test / 测试基建——写回即报；现行口径与带版本限定的说法不报', () => {
  const hit = (text, word) => staleClaimErrors({ 'a.md': text }).some(e => /^a\.md:\d+ /.test(e) && e.includes(word))
  // 旧口径（取自 4.9.0 的正文）
  assert.ok(hit('`timestamp` 仅在启用时间戳校验（`DefaultOptions.Timestamp.Check`，默认 `false`）时必须携带', '时间戳校验默认开启'))
  assert.ok(hit('Service 微服务的 Startup **没有**注册 `IApiKeyValidator`（只注册了 `IPermissionProvider`），API Key 认证一律失败', 'AddAdminCacheServices'))
  assert.ok(hit('接受 API Key 的微服务自行注册了 `IApiKeyValidator`（不开放的无需注册）', 'AddAdminCacheServices'))
  assert.ok(hit('Admin 项目用 `CachedApiKeyValidator` 覆盖，Service 模板不覆盖。', 'AddAdminCacheServices'))
  assert.ok(hit('Singleton）；Service 不替换 | API Key 校验。不替换时 Key 认证一律失败 |', 'AddAdminCacheServices'))
  assert.ok(hit('| Service **不**注册 `OperLogFilter`、端点**不**加 `[OperLog]`（操作日志统一由 Admin 处理） |', '也接入了操作日志'))
  assert.ok(hit('靠 `HasDefaultSchema` 定 schema（模板值 `service`）', '按程序集名推导'))
  assert.ok(hit('与 Admin 的差别有两点：默认 schema 是 `service`（`HasDefaultSchema` 自动作用于所有', '按程序集名推导'))
  assert.ok(hit('任一为空则 Swagger 的基本认证**不启用**。生产上不想把 Swagger 裸露就两个都设', 'fail-closed'))
  assert.ok(hit('# 用途：Swagger 基本认证——任一为空则不启用，生产上不想裸露 Swagger 就两个都设', 'fail-closed'))
  assert.ok(hit('**仅单实例模式生效**：多实例（Admin + Service 共享根）下被忽略，工具照常联网', 'Migrate 0.0.34'))
  assert.ok(hit('多实例分支不读这两个参数，照常查询 NuGet', 'Migrate 0.0.34'))
  assert.ok(hit('0.0.43 及更早一律 `[]`；**小程序工程目前仍一律 `{}`**）', '同实现'))
  assert.ok(hit('小程序工程目前仍是一律 `{}`，靠「Mock 数据只在方法里读」不出事', '同实现'))
  assert.ok(hit('小程序工程的剥离目前仍一律 `{}`，靠的就是这一条', '同实现'))
  assert.ok(hit('内联一份无参的 `mockDataStripPlugin()`——用正则提导出名，每个具名导出的桩是 `{}`', '同实现'))
  assert.ok(hit('├── eslint.config.js      # ESLint flat config（注意：不是 .eslintrc.c）', '不带测试与 lint'))
  assert.ok(hit('| `npm test` / `npm run test:coverage` | Vitest 单测 / 覆盖率 |', '不带测试与 lint'))
  assert.ok(hit('npm test                               # Vitest 通过', '不带测试与 lint'))
  assert.ok(hit('**测试**：测试基建（`vitest.config.ts`、Vitest + happy-dom + `@vue/test-utils`、`npm test`）随模板分发', '不带测试与 lint'))
  // 同一行更前面的历史半句不算豁免：现行口径照样写错了（「仍」前面不是「及更早 / 更早的 / 此前」）
  assert.ok(hit('0.0.43 及更早一律 `[]`；小程序工程仍一律 `{}`', '同实现'))
  // HostedService 里的 Service 不是宿主名
  assert.deepEqual(staleClaimErrors({ 'a.md': '| `IVisitLogger` | WebAPI `Logging/` | `NpgsqlVisitLoggerRunner`（Singleton + HostedService） | 模板不替换 | 访问日志落库 |' }), [])
  // 现行口径（取自 4.10.0 的正文；正文改了这些行时同步这里）不报
  for (const line of [
    '- `timestamp` 必须携带（时间戳校验 `DefaultOptions.Timestamp.Check`，WebAPI 0.0.42 起默认 `true`；显式关闭时启动告警一次），须在 `ValidSeconds`（默认 300 秒）内有效。',
    '`IApiKeyValidator` → `CachedApiKeyValidator` 的覆盖在 `AddAdminCacheServices` 里（Admin 模板 0.0.85 / Service 模板 0.0.69 起），两个宿主同样生效，微服务不必再自行注册；目标端点同样按上面的规则标注。更早的 Service 模板（0.0.68 及更早）须自行注册（写法见 auth-endpoints「API Key 认证」）。',
    '| `IApiKeyValidator` / `ApiKeyValidationResult` | ApiKey/ | `ValidateAsync(apiKeyPlain)`；框架默认注册 `DefaultApiKeyValidator`（no-op，Key 认证一律失败），`AddAdminCacheServices` 里覆盖为 `CachedApiKeyValidator`（Admin 模板 0.0.85 / Service 模板 0.0.69 起两个宿主同样生效）。 |',
    '| `IApiKeyValidator` | WebAPI `Authentication/ApiKey/` | `DefaultApiKeyValidator`（Transient，no-op） | Admin 与 Service：`AddAdminCacheServices` 里替换为 `CachedApiKeyValidator`（Admin 模板 0.0.85 / Service 模板 0.0.69 起） | API Key 校验。不替换时 Key 认证一律失败 |',
    '- Service 宿主也接入操作日志与时区校验（Service 模板 0.0.69 起）：`AddDatabaseOperLog()`、`OperLogFilter`。更早的 Service 模板（0.0.68 及更早）不注册 `OperLogFilter`、操作日志统一由 Admin 处理',
    '靠 `HasDefaultSchema` 定 schema（Service 模板 0.0.69 起按程序集名推导；存量项目仍是 `service`）',
    '默认 schema 按程序集名推导（Service 模板 0.0.69 起 `ServiceSchema.Resolve`；更早的模板默认 schema 是 `service`）',
    '| `SwaggerAuth:Username` / `Password` | 都为空 | WebAPI 0.0.42 起未配置时只有 Development 匿名放行，其余环境一律 401（更早的版本是任一为空则基本认证不启用） |',
    '**仅单实例模式可用**：Migrate 0.0.34 起多实例下报错退出（更早的版本是多实例下被忽略、照常联网）',
    '多实例项目：0.0.33 及更早是多实例分支不读这两个参数、照常查询 NuGet',
    '脚手架模板自 `create-thirdnet-admin` 0.0.49 起，0.0.44 ~ 0.0.48 一律 `{}`；小程序工程自 `create-thirdnet-uniapp` 0.0.11 起同实现',
    '小程序工程自 `create-thirdnet-uniapp` 0.0.11 起同实现（更早的小程序模板仍是一律 `{}`）',
    'create-thirdnet-uniapp 0.0.10 及更早内联一份无参的 `mockDataStripPlugin()`，每个具名导出的桩是 `{}`',
    '守护测试在框架仓参考工程的 `src/__tests__/sfcLineLimits.test.ts`（Web 与小程序各一份，`npm test` 跑），不随脚手架包分发',
    '生成的项目不带测试基建（`create-thirdnet-uniapp` 0.0.11 起 `package.json` 只有 dev / build / `:proto` / type-check）',
  ]) assert.deepEqual(staleClaimErrors({ 'a.md': line }), [], line)
})

test('环境信息：私网与公网 IP 字面量、具体项目名不进技能与发布框架；回环、占位示例段、掩码与组播、通配符写法、版本号与登记的已知项不报', () => {
  const doc = { 'plugins/thirdnet-fullstack/skills/x/SKILL.md': '' }
  const sk = text => envInfoErrors({ ...doc, 'plugins/thirdnet-fullstack/skills/x/SKILL.md': text })
  const catches = (text, why) => sk(text).some(e => e.includes('SKILL.md:1') && e.includes(why))
  // 私网地址：三类网段都认；第二行报第二行的行号（夹具地址都是合成的）
  assert.ok(catches('内部 Jenkins 在 http://192.168.10.20:8080 上', '私网地址'))
  assert.ok(catches('目标机是 10.20.1.11', '私网地址'))
  assert.ok(catches('172.16.0.5 / 172.31.255.1 / 169.254.1.1', '私网地址'))
  assert.ok(sk('正常一行\n192.168.10.21').some(e => e.includes('SKILL.md:2')), '报的行号要是命中的那一行')
  // 公网 IP 字面量：不按前缀认，写成 URL、带端口、表格里单列、括号里都算（RFC 5737 文档段是合成的公网地址）
  assert.ok(catches('外网源 http://203.0.113.10:8088/nuget', '真实 IP'))
  assert.ok(catches('npm --registry http://203.0.113.10:14873/', '真实 IP'))
  assert.ok(catches('| 备用源 | 203.0.113.20 | 平时不用 |', '真实 IP'))
  assert.ok(catches('资料见（203.0.113.20）', '真实 IP'))
  assert.ok(catches('备用源 198.51.100.7', '真实 IP'))
  // 私网地址在 URL / 带端口路径里也归「私网地址」
  assert.ok(catches('NuGet 源 http://192.168.10.21:8088/nuget', '私网地址'))
  // 边界：私网示例段的边沿、掩码与组播、全零、超过 255 的四段编号与五段串都不报
  assert.deepEqual(sk('JENKINS_URL=${JENKINS_URL:-http://127.0.0.1:8080}'), [])
  assert.deepEqual(sk('"KnownProxies": ["10.0.0.1"]  prod 172.28.0.0/16  备用 172.29.1.1'), [])
  assert.deepEqual(sk('掩码 255.255.255.0，组播 224.0.0.1，任意 0.0.0.0'), [])
  assert.deepEqual(sk('构建号 2026.12.25.1，版本串 1.2.3.4.5'), [])
  assert.ok(catches('172.30.0.1', '私网地址'), '172.30 起不在示例段里')
  assert.ok(catches('10.1.0.1', '私网地址'), '10.x 只有 10.0.0.x 是示例段')
  assert.deepEqual(sk('支持通配符（*.example.com、192.168.1.*）'), [])
  assert.deepEqual(sk('框架版本 2026.12.3，Jenkins 2.541.3'), [])
  // 具体项目名（后面不能再跟字母数字，AI-Quality 这种不算）
  assert.ok(catches('按 AI-Q 的要求加入', '具体项目名'))
  assert.deepEqual(sk('AI-Quality 是另一个词'), [])
  // 放行：取值方法本身（占位符、本机配置文件路径）
  assert.deepEqual(sk('source ~/.config/thirdnet/registries.env 后用 $NUGET_INTERNAL；地址向发布管理员索取'), [])
  // 放行：登记的已知项——更新日志的历史行、全栈开发手册的内部资料链接（处理方式待定，见规则里的说明）、设计文档里的网段规划
  assert.deepEqual(envInfoErrors({ 'plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md': '统一到 internal-registry.md（含 npm 外网端口 14873）' }), [])
  assert.deepEqual(envInfoErrors({ '全栈开发手册.md': '- 介绍视频：<http://203.0.113.20:9876/manager/x.mp4>' }), [])
  assert.deepEqual(envInfoErrors({ 'plugins/thirdnet-fullstack/skills/tool-deploy-standard/references/design.md': '| 端口/网段 | prod 8080/172.28.0.0/16 |' }), [])
  // deploy-framework 本身也在范围内：Pipeline 注释里不得出现具体项目名
  assert.ok(envInfoErrors({ 'deploy-framework/pipelines/deploy.Jenkinsfile': '// 2026-12-24 按 AI-Q 用户要求加入' }).some(e => e.includes('具体项目名')))
})

test('环境信息扫描范围（inEnvScan）：技能目录与 deploy-framework 的脚本、模板、Pipeline、文档都扫；测试夹具、更新日志、隐藏目录与二进制不扫', () => {
  for (const rel of [
    'plugins/thirdnet-fullstack/skills/x/SKILL.md',
    'plugins/thirdnet-fullstack/skills/tool-jenkins-admin/scripts/jenkins-admin.sh',
    'plugins/thirdnet-fullstack/skills/tool-jenkins-admin/assets/groovy/snapshot.groovy',
    'deploy-framework/README.md',
    'deploy-framework/templates/project/ci/Jenkinsfile',
    'deploy-framework/pipelines/deploy.Jenkinsfile',
    'deploy-framework/scripts/release-status.sh',
    'docs/发布标准-接入与运维手册.md',
  ]) assert.equal(inEnvScan(rel), true, rel)
  for (const rel of [
    'plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md',
    'plugins/thirdnet-fullstack/skills/y/CHANGELOG.md',
    'plugins/thirdnet-fullstack/skills/y/scripts/a.test.mjs',
    'deploy-framework/tests/test-pipelines.sh',
    'deploy-framework/tests/manual/lab/README.md',
    'deploy-framework/tests/manual/lab/.tmp/state.json',
    'plugins/thirdnet-fullstack/skills/y/.secrets/admin.env',
    'plugins/thirdnet-fullstack/skills/y/node_modules/a/index.js',
    'deploy-framework/templates/logo.png',
    'deploy-framework/scripts/a.spec.mjs',
  ]) assert.equal(inEnvScan(rel), false, rel)
})

test('环境信息扫描接入 check-layout：写在 deploy-framework 文档或技能脚本里的真实 IP 会 FAIL，写在测试夹具里的不报', (t) => {
  // 变异的地址用 RFC 5737 文档段，仓库里的夹具同样不留真实地址
  let dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'deploy-framework/README.md'), '\n内部源：http://203.0.113.10:8088/nuget\n')
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/tool-jenkins-admin/scripts/jenkins-admin.sh'), '\n# 备用源 203.0.113.20\n')
  let r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 环境信息: deploy-framework\/README\.md:\d+ 真实 IP/)
  assert.match(r.err, /FAIL 环境信息: plugins\/thirdnet-fullstack\/skills\/tool-jenkins-admin\/scripts\/jenkins-admin\.sh:\d+ 真实 IP/)
  dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'deploy-framework/tests/manual/lab/README.md'), '\n内部源：http://203.0.113.10:8088/nuget\n')
  r = run(dir)
  assert.equal(r.status, 0, r.out + r.err)
  assert.doesNotMatch(r.err, /FAIL 环境信息/)
})

test('过期说法：IP 黑名单写成「要显式接入 / 未挂载」、Mock 剥离写成「只试 .ts / .js」「读不到回空对象」命中即报；自动挂载与 0.0.52 起的现行口径、带版本限定的历史说法不报', () => {
  // 两个旧短语用拼接写法：验收的 grep 连测试文件一起扫，夹具里不留连写的字面量
  const explicit = '需显式接入中间' + '件管道'
  const unmounted = '未自动' + '挂载'
  const errors = staleClaimErrors({
    // 4.2.0 及更早的技能原文（flow-backend 与 framework-guide backend-framework）
    'a.md': `限流（\`RateLimiting:Enabled\` 默认 \`false\`）与 IP 黑名单（\`BlackIpMiddleware\` ${explicit}，现行模板${unmounted}）要显式开启 / 接入`,
    'b.md': `\`BlackIpMiddleware\`（CIDR 黑名单，403——**${explicit}**，现行模板的 \`UseThirdNetMvc\` ${unmounted}）`,
    'c.md': `限流与 IP 黑名单不是开箱即用：${unmounted}，要显式开启`,
    'd.md': `IP 黑名单：${explicit}（见 UseThirdNetMvc）`,
    // 现行口径
    'e.md': 'IP 黑名单由 `UseThirdNetMvc` 自动挂载（WebAPI 0.0.41 起，`IpBlackList:Enabled` 默认 `true`），项目里不要再手动 `UseMiddleware<BlackIpMiddleware>`；限流（`RateLimiting:Enabled` 默认 `false`）仍要显式开启',
    // 不相干的「未挂载」：同一行没有话题词
    'f.md': `限流中间件默认${unmounted}，要显式开启`,
    // 历史说法：版本限定或「此前」写在命中之前才算豁免
    'g.md': `IP 黑名单（WebAPI ${'0.0.' + '39'} 及更早${explicit}，0.0.41 起由 UseThirdNetMvc 自动挂载）`,
    'h.md': `IP 黑名单由此前${unmounted}改为自动挂载`,
    // 豁免词跟在命中后面：现行口径照样写错了
    'i.md': `IP 黑名单${explicit}（WebAPI 0.0.41 起才是自动挂载）`,
    // 4.2.0 及更早 fe-api mock-stripping「通用性」的原文与同义写法
    'j.md': '- 候选扩展名 `.ts` / `.js`；读不到原文件时桩为 `export {}`。',
    'k.md': '候选依次是原路径、`.ts`、`.js`，都读不到时静默返回 `export {}`',
    'l.md': '生产构建下 Mock 数据模块读不到，插件回一个 `export {}` 的空桩，不报错',
    // 现行口径（create-thirdnet-admin 0.0.52 起）
    'm.md': '候选扩展名按 Vite 的解析顺序 `.mjs` / `.js` / `.mts` / `.ts` / `.jsx` / `.tsx`，再试目录下的 `index.*`；读不到原文件即构建失败（`[mock-data-strip]` 开头的错误，列出导入与已试路径）',
    'n.md': '`create-thirdnet-admin` 0.0.51 及更早只试原路径、`.ts`、`.js`，读不到原文件时静默回 `export {}`',
    // 豁免词跟在命中后面
    'o.md': '只试原路径、`.ts`、`.js`（0.0.51 及更早的旧口径），0.0.52 起候选扩到六个扩展名',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), ['a.md:1', 'b.md:1', 'c.md:1', 'd.md:1', 'i.md:1', 'j.md:1', 'k.md:1', 'l.md:1', 'o.md:1'])
  assert.match(errors[0], /自动挂载/)
  assert.match(errors[5], /导入解析/)
})

test('过期说法：Mock 剥离「一律空对象桩」「桩值不影响正确性」命中即报；按形状生成的现行口径与带版本限定的历史说法不报', () => {
  const errors = staleClaimErrors({
    'a.md': '生产构建（`vite build`）且 Mock 关闭时，自定义 Vite 插件 `mockDataStripPlugin()` 拦截 `/mock/data/` 导入替换为空对象桩（`export const xxx = {}`），配合 `MOCK_ENABLED` 静态为 `false`',
    'b.md': '      // 生成空桩 —— 桩值不影响正确性：该分支为死代码（MOCK_ENABLED=false 时永不执行），仅为占位。',
    'c.md': '为每个具名导出生成空对象桩模块（export const xxx = {}），配合 `VITE_MOCK_ENABLED=false` + tree-shaking 彻底移除 Mock 代码',
    'd.md': '- `/mock/data/**`：被替换为空桩模块（真实模板为空对象 `{}`，上文通用示例为 `[]`），真实 Mock 数据不进生产包。',
    'e.md': '- **桩值**：本块为空数组 `[]`；`frontend/web/vite.config.ts` 与脚手架所用 `frontend/create-thirdnet-admin/overrides/vite.config.ts` 均为空对象 `{}`',
    'f.md': '替换为「每个具名导出 = 空桩（模板为 `{}`）」的虚拟桩模块。',
    'g.md': '按原导出的形状替换为空桩（数组 → `[]`、对象 → `{}`、函数 / 类 → 空壳、`Map` / `Set` → 空容器；管理后台工程的实现是 `vite-plugins/` 下的两个文件，脚手架模板自 `create-thirdnet-admin` 0.0.49 起，0.0.48 及更早一律 `{}`；小程序工程自 `create-thirdnet-uniapp` 0.0.11 起同实现）',
    'h.md': '脚手架模板自 `create-thirdnet-admin` 0.0.49 起，0.0.48 及更早一律 `{}`',
    // 4.10.0：小程序工程的旧实现（vite.config.ts 内联无参插件、桩一律 {}）——create-thirdnet-uniapp 0.0.11 起同实现，写回即报
    'i.md': '内联一份无参的 `mockDataStripPlugin()`——用正则提导出名，每个具名导出的桩是 `{}`；文件注释写「移植自 web 工程 vite.config.ts，行为一致」',
    'j.md': '2026-12-19 的回归（影响 `create-thirdnet-admin` 0.0.44 ~ 0.0.48）：剥离插件一律生成 `{}`，而某个 Mock API 模块顶层写了 `let stored = [...mockList]`',
    // 历史说法：版本限定或「此前」写在命中之前才算豁免
    'k.md': '0.0.48 及更早：替换为空对象桩',
    'l.md': '此前替换为空对象桩，现在按形状生成',
    // 豁免词跟在命中后面：多半只是同一行的历史半句，现行口径照样写错了
    'm.md': '替换为空对象桩（脚手架模板自 `create-thirdnet-admin` 0.0.49 起按形状生成；0.0.48 及更早一律 `{}`）',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), ['a.md:1', 'b.md:1', 'c.md:1', 'd.md:1', 'e.md:1', 'f.md:1', 'i.md:1', 'm.md:1'])
  assert.match(errors[0], /按原导出的形状/)
  assert.match(errors[1], /白屏/)
  assert.match(errors[6], /同实现/)
})

test('过期说法：把「CI/CD 直接替换 JSON 属性值」「用真实值覆盖 appsettings.json」写成现行注入方式命中即报；写明「只作兼容方式」的现行口径、否定句与历史说法不报', () => {
  const errors = staleClaimErrors({
    // 4.1.0 之前两处技能文档与「配置口径」的原文
    'a.md': '生产配置由 CI/CD 直接替换 JSON 属性值',
    'b.md': '部署时用真实值覆盖 appsettings.json 或用环境变量',
    'c.md': 'CI/CD 替换 appsettings.json 中的占位符后再构建镜像',
    'd.md': '流水线直接替换 appsettings.json 属性值',
    // 主次写反：豁免词跟在命中后面、说的是另一种方式，照样报
    'e.md': 'CI/CD 直接替换 JSON 属性值，环境变量只作兼容',
    'f.md': '用真实值覆盖 appsettings.json，环境变量只作兼容',
    // 现行口径（flow-backend「配置文件约定」的写法，带逗号 / 带括号 / 带破折号的变体都认）
    'g.md': '由 CI/CD 直接替换 JSON 属性值只作为兼容方式保留（改了文件要与镜像一起发布，容易把真实值带进构建产物）',
    'h.md': '直接替换 JSON 属性值只作兼容方式',
    'i.md': 'CI/CD 直接替换 JSON 属性值，只作兼容方式',
    'j.md': '由 CI/CD 直接替换 JSON 属性值（兼容旧部署）',
    'k.md': '用真实值覆盖 appsettings.json 只作兼容方式',
    // 否定句与历史说法
    'l.md': '不要再用 CI/CD 直接替换 JSON 属性值',
    'm.md': '「CI/CD 直接替换 JSON 属性值」改为以环境变量覆盖为主',
    'n.md': '升级工具不直接替换 appsettings.json，而是逐项提示合并',
    // 不相干的「替换」「真实值」
    'o.md': '换 HDRI 直接替换该文件（同文件名即可）',
    'p.md': '`appsettings.Development.json`（本地开发真实值，覆盖模板对应项，不入库）',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), ['a.md:1', 'b.md:1', 'c.md:1', 'd.md:1', 'e.md:1', 'f.md:1'])
  assert.match(errors[0], /以环境变量覆盖为主/)
  assert.match(errors[1], /只是兼容方式/)
})

test('过期说法：修后的真实技能文档行不误报（与技能正文同步）', () => {
  // 取自技能正文、含受控关键词（X-API-Key / 终端守卫与放行标记 / JwtOptions.type / DefaultAccountTokenTimeCache / 两个守卫）的整行。
  // 正文改了这些行时同步这里；末尾的同步断言会在它们不再是正文整行时报错
  const ok = [
    "| API Key 走 `Authorization: Bearer sk-…`（WebAPI 0.0.41 起），`X-API-Key` 请求头已停收 | `be-auth` | grep `X-API-Key` → 命中即违例（调用方文档、HttpClient 默认头、测试代码都要改） |",
    "| 管理端业务控制器继承 `AdminControllerBase`（类上 `ManagerUser` 策略，WebAPI 0.0.41 起）；不继承它的只有两类——登录 / 刷新这类不经过管理端登录令牌的控制器，和给 API Key 调、按 scope 开放的控制器（动作标 `[ProviderAuthorize]` 或叠加 `ApiKey` 策略）；四种组合见 `be-auth`「范围授权」 | `be-auth` / `be-api` | `Controllers/Manager/` 下不继承 `AdminControllerBase` 的控制器逐个核对属于哪一类；没有已删除的 `[AllowMiniAppUser]` 与 `ManagerUserTypeGuardAttribute` 残留 |",
    "| App 端两层认证：登录前端点 `[Authorize(AuthenticationSchemes = AppAuthSchemes.AppBasic)]`，用户态端点 `[Authorize(Policy = AppAuthSchemes.AppUserPolicy)]`；miniapp 令牌、API Key 与应用签名打管理端业务端点，由 `AdminControllerBase` 类上的 `ManagerUser` 策略拒绝（WebAPI 0.0.41 起；401 / 403 的区分、叠加 `[ProviderAuthorize]` 时的情况与 0.0.39 及更早的旧守卫见 be-auth「认证」「范围授权」）。`PasswordChangeRequiredAttribute` 是框架级全局守卫（`AddThirdNetDefaultMvc` 随 `AddMvc` 默认注册），Service 宿主同样生效 | `be-auth` | App 控制器只用 `AppAuthSchemes` 常量；Startup 注册 `AppBasic` scheme 与 `AppUserPolicy`；Service 的 Startup 不应重复注册守卫，微服务的管理端业务控制器同样继承 `AdminControllerBase` |",
    "| 需改密令牌可访问的非白名单端点（守卫未在该宿主生效 / 端点误标 `[AllowDuringPasswordChange]` / 改用 `[AllowAnonymous]` 规避） | `be-auth` | 对照 `be-auth` 白名单清单核端点特性；守卫是框架级的，Service 宿主同样生效、Startup 未重复注册 |",
    "- 全局守卫只剩这一项（WebAPI 0.0.41 起）。WebAPI 0.0.41 起没有按命名空间拒收小程序令牌的 `ManagerUserTypeGuardAttribute`（0.0.39 及更早有，已删除）：终端隔离改由模板 `AdminControllerBase` 上的 `ManagerUser` 策略表达（见 [admin-template.md](admin-template.md)「控制器基类与操作者上下文」），不继承该基类、走默认策略的管理端接口对小程序令牌返回 403——拦它的是授权层的应用角色检查（小程序令牌没有应用角色声明），响应体为空，0.0.39 及更早也是这样；旧守卫是动作过滤器，授权放行后才执行，0.0.39 及更早带小程序令牌访问管理端的匿名接口时才由它拒绝（403 `invalid_user_type`），现在匿名接口带小程序令牌访问则放行；只标 `[ProviderAuthorize]` 的接口按 scope 判定（带该 scope 的小程序令牌也放行）；现在只有刷新接口在「请求体里的刷新令牌属于另一个终端」时仍返回 401 `invalid_user_type`。",
    "- 请求头（WebAPI 0.0.41 起）：`Authorization: Bearer sk-…`，值为明文 API Key（如 `sk-a1b2c3d4...`）。JWT 的 `OnMessageReceived` 遇到 `sk-` 前缀就跳过，由 `ApiKeyAuthenticationHandler.TryExtractBearerApiKey` 从 Bearer 里取 Key；`X-API-Key` 请求头已停收，还发旧请求头的调用方按未带凭据处理（Key 不用重新生成）。令牌、Key、应用签名都走 `Authorization` 头，一个请求只能带一种凭据。",
    "- **与管理员体系双向隔离**（WebAPI 0.0.41 起）：管理端业务控制器继承 `AdminControllerBase`，类上的 `ManagerUser` 策略只收管理端登录令牌（Bearer，`user_type` 缺省或为 admin）——不叠 `[ProviderAuthorize]` 时，小程序令牌打这类端点是 403，API Key 与管理端应用签名是 401；不继承该基类、仍走默认策略的管理端接口对小程序令牌也是 403——拦它的是默认策略的应用角色检查（读令牌的应用角色声明，小程序令牌没有），授权层拒绝的响应体为空，0.0.39 及更早同样如此（`AuthManagerController` 从 WebAPI 0.0.41 起已不走默认策略：`login` / `refresh` 标只认应用签名的 `ApplicationSignature`，任何令牌都是 401；`info` / `logout` / `reissue` 标 `ManagerUser`，小程序令牌 403）；只标 `[ProviderAuthorize]` 的接口按 scope 判定，带该 scope 的小程序令牌放行（见下文「范围授权」）；匿名端点带小程序令牌访问照常放行（WebAPI 0.0.39 及更早带小程序令牌访问管理端的匿名端点，由全局动作过滤器 `ManagerUserTypeGuardAttribute` 拦下，403 `invalid_user_type`；该过滤器与放行标记 `[AllowMiniAppUser]` 已删除；现在只有刷新接口在「请求体里的刷新令牌属于另一个终端」时仍返回 401 `invalid_user_type`）。manager 令牌打 `/api/app/*` 拒收（refresh 链路校验 `user_type=miniapp` + `app_id` 归属）。微服务宿主同理：管理端业务控制器继承自带 Common 副本里的 `AdminControllerBase`。",
    "- **选项 `ThirdNetGuardOptions`**（配置节 `ThirdNetGuard`，未配置的项取默认值）：`EnablePasswordChangeGuard`（默认 true，关闭位只用于个别宿主的临时豁免）；错误码与文案 `PasswordChangeRequiredErrorCode`（`password_change_required`）/ `PasswordChangeRequiredMessage`（请先修改密码后再继续操作）。被拦抛 `WebApiException(403)`，由 `CustomExceptionFilter` 转为结构化错误，前端按 `error` 码分流。WebAPI 0.0.39 及更早另有 `EnableUserTypeGuard` / `InvalidUserTypeErrorCode` / `InvalidUserTypeMessage` 三项，已随终端守卫删除，留在配置里没有影响。",
    "| `IAccountTokenTimeCache` | 存取失效时间戳。框架默认的 `DefaultAccountTokenTimeCache` 恒返回未命中（失效检查永不生效）；Admin 与 Service 都经 `AddAdminCacheServices()` 换成模板生成层的 `TokenCache`（见 framework-guide 手册 [backend-framework.md](../../framework-guide/references/backend-framework.md)「可复用扩展点」）。 |",
    "- [ ] 管理端业务控制器继承 `AdminControllerBase`——终端隔离靠它类上的 `ManagerUser` 策略（WebAPI 0.0.41 起；不再有 `[AllowMiniAppUser]` 与用户类型守卫），给 API Key 调的接口放在不继承它的控制器上并标 `[ProviderAuthorize]` 或 `ApiKey` 策略；「应用签名换令牌」的端点标 `ApplicationSignature`，没有只在类上挂默认 `[Authorize]`",
    "| `AdminControllerBase` | `{ProjectName}.Common.Controllers` | `Tools/{ProjectName}.Common/Controllers/AdminControllerBase.cs` | 抽象 `[ApiController]` + `[Authorize(Policy = ThirdNetPolicies.ManagerUser)]`（Admin 模板 0.0.81 起；Admin 模板 0.0.78 及更早，对应 WebAPI 0.0.39 及更早，是不带策略的 `[Authorize]`——默认策略收 API Key（ApiKey 身份跳过角色检查），API Key 与管理端应用签名能进管理端业务接口；小程序令牌过不了默认策略的应用角色检查，另由全局过滤器 `ManagerUserTypeGuardAttribute` 按控制器命名空间拒收（403 `invalid_user_type`；该过滤器与放行标记 `[AllowMiniAppUser]` 已随 WebAPI 0.0.41 删除））。`ManagerUser` 只接受管理端登录令牌（Bearer 方案，`user_type` 缺省或为 admin），小程序令牌、API Key、管理端应用签名在授权层被拒。属性 `CurrentUserId`/`CurrentUserName`/`CurrentDeptId`；`IActionFilter` 在 Action 前自动 `IOperatorContext.Initialize(CurrentUserId, User.GetUserType())`。 |",
    "- `IApiKeyValidator` → `CachedApiKeyValidator` 的覆盖在 `AddAdminCacheServices` 里（Admin 模板 0.0.85 / Service 模板 0.0.69 起），两个宿主同样生效，不必自行注册；目标端点仍标 `[ProviderAuthorize]` 或 `ApiKey` 策略（WebAPI 0.0.41 起默认策略不再收 API Key）；请求头是 `Authorization: Bearer sk-…`，`X-API-Key` 已停收（见 be-auth）。更早的 Service 模板不覆盖 `IApiKeyValidator`、Key 认证一律失败",
    "> **全局守卫不需要在 Service 里添加**：框架已随 `AddMvc` 默认注册 `PasswordChangeRequiredAttribute`（`AddThirdNetDefaultMvc` 内；Service 经第 1 步 `AddAdminCommonInfrastructure` → `AddThirdNetMvcWithPostgresql` 间接调用），Service 的 Startup 保持上面第 7 步的 `AddAdminCommonControllers(...)`（只挂 `OperLogFilter`）即可。行为影响：需改密的管理员令牌调 Service 端点返回 403 `password_change_required`；登录后自服务端点须在强制改密期间可用的，标 `[AllowDuringPasswordChange]`，或在该 Service 的 appsettings 配 `ThirdNetGuard:EnablePasswordChangeGuard=false`（优先用特性豁免）。终端隔离不走过滤器：微服务自己的管理端业务控制器继承自带 Common 副本里的 `AdminControllerBase`（类上 `ManagerUser` 策略，随模板下发的 `HealthManagerController` 就是这么写的），就拒收小程序令牌、API Key 与管理端应用签名（状态码见 be-auth「认证」）；匿名端点带小程序令牌访问照常放行；刷新接口在「请求体里的刷新令牌属于另一个终端」时仍返回 401 `invalid_user_type`（管理端 `refresh` / `public-refresh` 与小程序 `/api/app/auth/refresh`，均在 Admin）。规则与白名单清单见 be-auth「需改密令牌服务端强制」「认证」。",
    "| MVC | `PasswordChangeRequiredAttribute` | **框架全局守卫**（`Filters/`）：需改密令牌（`pwd_change_required` 声明）只放行标 `[AllowDuringPasswordChange]` 的端点（403 `password_change_required`，匿名端点自动豁免）。Admin / Service 等全部宿主自动获得，**Startup 不要重复注册**。WebAPI 0.0.41 起只有这一项；0.0.39 及更早另有一项拒收小程序令牌的 `ManagerUserTypeGuardAttribute`，已删除 |",
    "| 授权 | 默认策略 + 三个具名策略 | 默认策略（不带参数的 `[Authorize]`）只收 Basic 与 Bearer；`ManagerUser` 只收管理端登录令牌、`ApiKey` 只收 API Key、`ApplicationSignature` 只认应用签名（登录令牌不是凭据，带令牌调是 401；给「应用签名换令牌」的端点用，WebAPI 0.0.41 起）（策略名在 `ThirdNetPolicies`）。WebAPI 0.0.41 起没有 `Logon` / `Basic` / `Both` 三个旧策略（0.0.39 及更早有，已删除） |",
    "| `JwtOptions` | `type` | 模板值 `SM2`；代码没有读取点，签名算法由 `AddAdminCommonInfrastructure` 固定按国密注册（与 Admin 相同，见 [admin-template.md](admin-template.md) 的 `JwtOptions` 行） |",
    "> - **升级顺序先 Admin 后微服务**（WebAPI 0.0.41 / Service 模板 0.0.67 起）：`t_scope_catalog` 的建表迁移在 Admin 的框架库迁移里；微服务先重启时表还不存在，那一次 scope 同步会跳过并记一条错误日志，Admin 升级后要把微服务再重启一次。0.0.65 及更早的 `Program.cs` 在 `InitializeDatabasesAsync` 之后直接 `RunAsync`——只把 NuGet 版本调上去不会带来这三行，用 `thirdnet-migrate` 升级时没改过的 `Program.cs` 会自动带上，改过的要手工合并。",
    "- 内置 `[ApiController]` 和 `[Authorize(Policy = ThirdNetPolicies.ManagerUser)]`（WebAPI 0.0.41 / Admin 模板 0.0.81 起；WebAPI 0.0.39 / Admin 模板 0.0.78 及更早是不带策略的 `[Authorize]`）——`ManagerUser` 只收管理端登录令牌，小程序令牌、API Key、管理端应用签名在授权层就被拒，这是终端隔离的落点",
    "// （只迁移 ServiceDbContext，再由 ServiceMenuSync 对账本服务菜单）；0.0.65 及更早只有第一项",
    "**scope 目录**（WebAPI 0.0.41 / Admin 模板 0.0.81 起）：`[ProviderAuthorize]` 声明的 scope 不用手工登记——各服务启动时 `InitializeScopeCatalogTableAsync()` 反射收集本服务的 `[ProviderAuthorize]`，按服务域（进程名小写）同步进框架库的 `t_scope_catalog(domain, scope)`（只增删本域的行；表结构与升级顺序见 framework-guide [backend-framework.md](../framework-guide/references/backend-framework.md)「scope 目录」）。候选接口 `GET /api/manager/api-key/scopes`（`api:key:list` / `api:key:add` / `api:key:edit` 任一权限）返回按 scope 去重的候选与所属服务域，按 scope 升序、不缓存；前端的 API Key 管理与应用管理两个弹窗的候选下拉读它，未声明的值可手填、保存前确认（见 framework-guide [web-template.md](../framework-guide/references/web-template.md)）。目录里只有各服务 `[ProviderAuthorize]` 声明过的 scope：模板直接生成的项目没有业务声明，目录表里只有范例接口的 `demo:echo`——这时手填的其它 scope 都算「未声明」，保存前弹一次确认，保存了也不会放开任何接口（设计如此，不是缺陷；这些范例接口是 E2E 权限矩阵的被测对象，不要为了「目录太空」删掉）。API Key 的 scope 不必填（`ApiKeyCreateMap.scopes` 没有必填校验）；接入应用页的候选把 `offline_access` 与 `*` 按约定值豁免，不算未声明。",
    // 4.1.0：生产配置的注入方式（flow-backend「配置文件约定」、flow-plan 的 backend-spec-template）
    "- **CI/CD**：构建使用 `appsettings.json` 模板；生产配置以环境变量（服务器 `.env` 经 Docker Compose `env_file` 注入）覆盖为主，变量名把配置键的 `:` 换成 `__`，优先级 `appsettings.json` < `appsettings.{Environment}.json` < 环境变量。由 CI/CD 直接替换 JSON 属性值只作为兼容方式保留（改了文件要与镜像一起发布，容易把真实值带进构建产物），部署后检查启动日志确认配置已注入。清单与配置说明由 `tool-env-config-extract` 生成。",
    "- **生产注入**：以环境变量覆盖为主——服务器 `deploy/.env` 经 Docker Compose `env_file` 注入，变量名把配置键的 `:` 换成 `__`，优先级 `appsettings.json` < `appsettings.{Environment}.json` < 环境变量；直接替换 JSON 属性值只作兼容方式",
    "分页（`ToPageListAsync`）、文件上传（`MultipartData`）、访问日志（`RequestLoggerMiddleware`）、分布式锁（`RedisLock`）等框架已内置，遇到对应需求直接用，不要自己实现；模板升级用 `thirdnet-migrate`（**非数据库迁移工具**，流程在 `tool-upgrade`）。限流（`RateLimiting:Enabled`）默认关闭、要用就显式开启；IP 黑名单相反，由 `UseThirdNetMvc` 自动挂载、默认启用，**不要把限流当成默认已生效的防护**，也不要再手动挂 `BlackIpMiddleware`。各项开关、管线顺序与升级提醒见 `framework-guide` 手册的 [backend-framework.md](../framework-guide/references/backend-framework.md) 与 [admin-template.md](../framework-guide/references/admin-template.md)。",
    "**IP 黑名单（WebAPI 0.0.41 起真正拦截）**：名单来自 `IpBlackListCache`（框架注册的单例、兼作后台服务，从框架库加载），命中且未过期（`Time` 加 `Duration` 小时）时回 403、不写响应体；排在限流之前，被封禁的来源不占限流配额；**`/health*` 不豁免**——健康检查的豁免只在限流器里，封禁了探活来源时健康检查也会 403。管理接口在 Admin 模板：`api/manager/api-blacklist`（`list` / `create` / `update` / `delete/{ip}`，权限 `api:blacklist:list` / `add` / `edit` / `remove`）。项目里不要再手动 `UseMiddleware<BlackIpMiddleware>`。从 Admin 模板 0.0.78 及更早升级：库里有未过期封禁记录的来源升级后立即被拦，上线前核对黑名单表。",
    "| `ThirdNetApplicationBuilderExtensions` | `.../ThirdNetApplicationBuilderExtensions.cs` | `UseThirdNetMvc()` 管线顺序：ForwardedHeaders → IpBlackList（`UseThirdNetIpBlackList` / `BlackIpMiddleware`，WebAPI 0.0.41 起；`IpBlackList:Enabled` 为 `false` 时不注册）→ RateLimiter（只在宿主注册了 `RateLimiterOptions` 时才挂，WebAPI 0.0.42 起）→ ExceptionHandler → Routing → RequestLogger → Authentication → Authorization → AccountTokenCheck → MapControllers；帮助页由宿主的 `UseAdminCommonMiddleware` 排在 `UseThirdNetMvc` 之后（Admin 模板 0.0.85 / Service 模板 0.0.69 起，见 [service-template.md](service-template.md)「中间件执行顺序」）。 |",
    "`AccountTokenCheckMiddleware`（Token `nbf` 与缓存失效时间比对，过期抛 `WebApiException(Unauthorized,\"token_need_change\")`）、`BlackIpMiddleware`（IP 黑名单：来源 IP 命中未过期的精确地址或 CIDR 网段〔网段只认 IPv4 来源〕时回 403、不写响应体；**由 `UseThirdNetMvc` 自动注册**——WebAPI 0.0.41 起排在 `UseForwardedHeaders` 之后（看到的是代理还原后的客户端 IP）、RateLimiter 之前；开关 `IpBlackList:Enabled` 默认 `true`，设为 `false` 时不注册、黑名单只保留管理功能；`/health*` 不豁免，`IpWhiteListCache` 同）、`RequestLoggerMiddleware`（经 `IVisitLogger` 记访问日志）；配套 `IAccountTokenTimeCache`/`DefaultAccountTokenTimeCache`、`IGetAccountTokenKey`/`DefaultGetAccountTokenKey`。",
    "| IP 黑名单由框架自动挂载（`UseThirdNetMvc` 内，WebAPI 0.0.41 起，`IpBlackList:Enabled` 默认 `true`），项目里不手动再接 `BlackIpMiddleware`；要显式开启的只有限流 | `framework-guide` | `Startup.cs` / `Program.cs` 里 grep `BlackIpMiddleware`，应没有手动注册 |",
    "版本差异：`create-thirdnet-admin` 0.0.51 及更早只试原路径、`.ts`、`.js` 三个候选，读不到原文件时静默回 `export {}`——消费方的具名导入要到链接期才报「is not exported by」，报错落在消费方、指不到真正读不到的那个文件；那时也不摘 query，带 `?raw` 的导入同样落到「读不到」。0.0.52 起按上面的口径解析与失败，脚手架模板随 `frontend/create-thirdnet-admin/overrides/vite.config.ts` 下发（Web 前端 v0.3.32）。",
    "- 候选扩展名按 Vite 默认的 `resolve.extensions` 同一组、同一顺序（`.mjs` / `.js` / `.mts` / `.ts` / `.jsx` / `.tsx`），再试目录下的 `index.*`；交不出同形状的桩（读不到原文件、`?raw` 以外的 query、`.json` 模块）就让构建失败并点名这条导入——见上文「导入路径怎么解析」（`create-thirdnet-admin` 0.0.52 起）。",
    "生产构建（`vite build`）**且 Mock 关闭**时，自定义 Vite 插件 `mockDataStripPlugin()` 拦截 `/mock/data/` 导入，按原导出的形状替换为空桩（数组 → `[]`、对象 → `{}`、函数 / 类 → 空壳、`Map` / `Set` → 空容器；管理后台工程的实现是 `vite-plugins/` 下的两个文件，脚手架模板自 `create-thirdnet-admin` 0.0.49 起，0.0.44 ~ 0.0.48 一律 `{}`、0.0.43 及更早一律 `[]`；小程序工程自 `create-thirdnet-uniapp` 0.0.11 起同实现），配合 `MOCK_ENABLED` 静态为 `false` 让 `new MockXxxApi()` 分支成为死代码被打包器 tree-shaking 移除；开发模式与 Mock 开启的生产构建（原型/演示）插件不启用。交不出同形状的桩就让构建失败并点名这条导入（导入路径怎么解析、读不到时的报错，详见 [mock-stripping.md](references/mock-stripping.md)「导入路径怎么解析」）。",
    "| `utils/scopes.ts` | 三个纯函数：`parseScopes`（拆逗号串，不去重）、`joinScopes`（拼回逗号串）、`normalizeScopes`（去空白、去空、去重、保序）。与后端 `ScopeResolver.ParseWhitelist` 同一口径。`parseScopes` 的入参可空（`string \\| null \\| undefined`，按空串处理；`create-thirdnet-admin` 0.0.51 及更早直接 `.split(',')`，拿到 null 会抛 `TypeError`）；应用列表接口对库里为 NULL 的 `scopes` / `remark` 回空串 `\"\"`（Admin 模板 0.0.83 起；0.0.82 及更早原样回 `null`，那时列表页的 Scope 单元格渲染失败、后面的列整体左移） |",
    "| `IpBlackList:Enabled` | 框架默认 `true`；Admin 模板文件写 `true`、Service 模板文件没写（两个宿主都启用）。WebAPI 0.0.41 起 `UseThirdNetMvc` 自动挂 `BlackIpMiddleware` | 一般不用动；要关设为 `false`（只保留管理功能、不拦截）。**升级提醒**：从 Admin 模板 0.0.78 及更早升上来，库里有未过期封禁记录的来源升级后立即被拦，上线前核对黑名单表。`/health*` 不豁免——封禁了探活来源时健康检查也会 403 |",
    "| `IpBlackList` | `Enabled` | IP 黑名单拦截开关（Admin 模板 0.0.81 起，模板值 `true`，与框架默认一致）：WebAPI 0.0.41 起 `UseThirdNetMvc` 自动挂 `BlackIpMiddleware`（Admin 与微服务都生效，排在限流之前），来源 IP 命中未过期的精确地址或 CIDR 网段时回 403、不写响应体。置 `false` 只保留黑名单的管理功能、不拦截请求（`api/manager/api-blacklist`）；`/health*` **不**豁免——限流豁免探活路径，黑名单不豁免。从 Admin 模板 0.0.78 及更早升上来时，库里已有的未过期封禁记录升级后立即被拦，上线前先核对黑名单表 |",
    "ThirdNet Admin 模板生成的项目自带测试底座 `e2e/`（位于 Admin 解决方案根 `backend/{ProjectName}.Admin/`）：TypeScript + Playwright，接口与界面混合口径——框架内置模块的全栈回归用例、权限矩阵的端点横扫与对账、页面对象、夹具、环境编排脚本，加上项目自维护的 `e2e/business/`。下表的数字按 **Admin 模板 0.0.83** 的底座统计（2026-12-24 对照框架仓 `main` 核对：137 个 spec——框架 135 个加 `business/` 2 个占位示例——24 个目录；`npx playwright test --list` 收集 705 条用例，默认全量跑 695 条、另 10 条微服务用例带原因跳过，带 `--with-service` 时 705 条全跑；0.0.81 / 0.0.82 的底座是 704 条——框架仓三次发版前门的实测数——0.0.83 多一条 `FLOW-APPSCOPE-005`。逐目录的条数取框架仓实跑记录，静态数 `test(` 声明与实际收集数有出入：`09-permission-matrix` 的端点横扫按「凭据 × 端点」循环生成，声明数少于实际收集数），随模板版本变，以项目内 `npx playwright test --list` 的数为准。写法与跑法以项目内 `e2e/README.md` 为准，它是底座与技能之间的契约。",
    "四个项目与依赖关系（条数取框架仓 704 条那版底座的实跑记录）：`admin`（H5 下 611 条、微信运行时下 610 条）与 `minigram`（H5 下 67 条、微信运行时下 68 条——`OPELOG-APP-001` 在微信运行时下归它；运行时可选、默认微信，项目没有小程序前端时不启用）并行跑；`admin-config`（19 条：`01-auth/config-*.spec.ts` 四个、`config-heartbeat`、`config-upload-policy`）等 admin / minigram 全部跑完才启动；`minigram-config`（7 条）再等它。0.0.83 起 `FLOW-APPSCOPE-005` 归 `admin`，它的两个数各多 1。逐目录相加与按项目的实跑数差 1 条（admin 少 1、minigram 多 1），拿不准时以项目内 `npx playwright test --list` 为准。依赖项目一律全量跑、不受 `--grep` 与文件过滤影响——只跑某几条时显式写 `--project=admin` / `--project=minigram` 再加 `--grep`；点名配置项目、或过滤条件碰到它们，都会把依赖的 `admin` 与 `minigram` 整体拉进来，等于全量（默认全量跑 695 条，另 10 条微服务用例带原因跳过；带 `--with-service` 时 705 条全跑——0.0.81 / 0.0.82 的底座分别是 694 / 704 条；微信运行时下 Playwright 约 26 ~ 33 分钟、整轮 30 分钟上下）。",
    "**底座自带的跳过**：现行底座（Admin 模板 0.0.83 的底座，0.0.84 未动 `e2e/`）没有框架 `test.fixme`——此前按 `test.fixme` 钉住的 D15 ~ D21 回归用例已全部修复转正（`e2e/README.md`「产品缺陷记录」记 D1 ~ D22 全部已修复），框架日后登记新缺陷时才会再出现（记在 `e2e/README.md`「产品缺陷记录」）。没带 `--with-service` 时 10 条微服务用例带原因跳过（微服务域横扫 6 条 + `FLOW-SVC-001 ~ 004`），H5 下另有 3 条仅微信用例（`MP-RT-101 ~ 103`）。它们不是本轮查出的，`thirdnet-fullstack:flow-test` 的编排器在结果附录里给它们打标签、不计入分级；条数随模板版本变，以附录为准。",
    "| 【底座自带的隔离】 | 框架用例里的 `test.fixme`：框架已登记缺陷的回归用例，现象与证据记在 `e2e/README.md`「产品缺陷记录」。现行底座有没有这一组随模板版本变（以结果附录第 5 节的标签为准；框架日后登记新缺陷时才会出现） | 不修（修在框架库，回 `flow-backend` 修不了）、不解除、不改用例、不往 `e2e/business/README.md` 登记；风险分级不计入；报告第 4 节单列「底座已知缺陷」，交付说明里交代一句。条数随模板版本变，以附录为准 |",
    "## 0. 先认底座自带的跳过（没带 `--with-service` 或用 H5 的全量里都有）",
    "   没写原因的跳过与未执行在风险分级里一律按 P1 起算。**底座自带的跳过不是本轮查出的**：没带 `--with-service` 时只在微服务里",
    "- **跳过的全是底座自带的隔离与本轮未纳入的用例**（没带 `--with-service` 或用 H5 的全量里都有）→ 编排器已按 P3 给（理由里带两类条数）；第 4 节把这两类",
  ].join('\n')
  assert.deepEqual(staleClaimErrors({ 'x.md': ok }), [])

  // 同步断言：ok 的每一行都还是技能正文（skills 下的 .md，不含 evals 与各级 CHANGELOG）里的整行
  const skillsDir = path.join(repoRoot, 'plugins', 'thirdnet-fullstack', 'skills')
  const mdLines = new Set()
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (!['node_modules', 'evals'].includes(e.name)) walk(p)
      } else if (e.name.endsWith('.md') && e.name !== 'CHANGELOG.md') {
        fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach(l => mdLines.add(l))
      }
    }
  }
  walk(skillsDir)
  assert.deepEqual(ok.split('\n').filter(l => !mdLines.has(l)), [], '回归组里的行已不是技能正文的原行，改完正文要同步这里')
})

test('过期说法：外部技能「任意 插件名: 前缀」与「详情接口返回 Item」命中即报，现行口径与豁免词不报', () => {
  const errors = staleClaimErrors({
    'a.md': '外部技能用裸名或任意 `插件名:` 前缀均可',
    'b.md': '（任意 插件名: 前缀，裸名也可）',
    'c.md': '前端详情接口 `getXxxDetail()` 同样返回 `{Entity}Item`',
    'd.md': '含详情接口 `getXxxDetail()` 返回 `Item`）',
    'e.md': '外部技能：用裸名或其所属插件的 `插件名:技能名` 前缀名；`thirdnet-fullstack:` 旧前缀已失效',
    'f.md': '`getXxxDetail()` 返回 `{Entity}Detail`（可 `extends {Entity}Item` 补详情独有字段）',
    'g.md': '不要再写「任意 `插件名:` 前缀均可」',
    'h.md': '历史口径：详情接口 getXxxDetail() 返回 Item（3.7.1 已改）',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), ['a.md:1', 'b.md:1', 'c.md:1', 'd.md:1'])
  assert.match(errors[0], /裸名或其所属插件/)
  assert.match(errors[2], /\{Entity\}Detail/)
})

test('过期说法：同一行写明否定、小程序语境或独立脚手架的不算；读不到的来源跳过', () => {
  const ok = [
    '框架输出进程本地时间 `yyyy-MM-dd HH:mm:ss`（不是 ISO 8601，没有时区后缀）',
    '序列化为 `yyyy-MM-dd HH:mm:ss` 本地时间，非 ISO 8601',
    '直接跑 `vue-tsc --noEmit` 对方案式 tsconfig 是空跑，只适用于小程序工程',
    '小程序工程的 `npm run type-check` 是 vue-tsc --noEmit，0 错误',
    '脚本：`build`（`vue-tsc --noEmit && vite build`）——独立脚手架默认',
    '用本插件建项时 e2e/ 在 Admin 解决方案根，不是项目根有 e2e/',
    '**不要**往 admin.t_sys_menu 手插数据（不写 INSERT 语句）',
    '菜单是代码定义：目录 / 页面 / 按钮写在 BuildDefinitions() 里',
    '嵌套布局的前端工程从 Admin 模板 0.0.72 起由底座自动识别，更早的旧模板才须在 e2e/target.json 用 webDir 指路',
    '（仅 Admin 模板 0.0.71 需要）给测试底座登记前端工程位置',
    '只建了管理后台（仅 0.0.71 需要）：{ "webDir": "../../frontend/web" }',
    '布局问题用 e2e/target.json 的 backendCsproj 指定',
  ].join('\n')
  assert.deepEqual(staleClaimErrors({ 'x.md': ok }), [])
  assert.deepEqual(staleClaimErrors({}), [])
  assert.deepEqual(staleClaimErrors({ 'x.md': null, 'y.md': 42 }), [])
})

test('过期说法：web-view 白名单、isMockEnabled、request.delete / put、不写位置的「项目有 e2e/」命中即报；现行口径与豁免词不报', () => {
  const errors = staleClaimErrors({
    'a.md': 'web-view 只放行命中 `config/webviewAllowlist.ts`（`isAllowedWebUrl`）的地址',
    'b.md': '- **条件渲染**：使用 `v-if="isMockEnabled"`，演示模式显示',
    'c.md': 'await request.delete(`${base}/api/manager/order/delete/${id}`)\nawait request.put(`${base}/api/manager/order/${id}`, body)',
    'd.md': 'ThirdNet 模板生成的项目自带 e2e/ 走 TS 通道\n项目有 `e2e/` 时先过测试阶段\n项目里带测试底座 e2e/ 的走 TS 通道',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), ['a.md:1', 'b.md:1', 'c.md:1', 'c.md:2', 'd.md:1', 'd.md:2', 'd.md:3'])
  assert.match(errors[0], /小程序 web-view 没有域名白名单.*resolveWebviewUrl/)
  assert.match(errors[1], /Admin 模板的 Mock 开关是 `@\/config` 导出的常量 `MOCK_ENABLED`/)
  assert.match(errors[2], /ThirdNet 端点只有 GET \/ POST.*adminApi\.postRaw/)
  assert.match(errors[4], /测试底座 e2e\/ 在 Admin 解决方案根（backend\/\{ProjectName\}\.Admin\/）/)
  // 写明现行口径、豁免词、或否定 / 别的语境的不算
  const ok = [
    'web-view 取址：`?app_id=` 经 `utils/appJump.resolveWebviewUrl` 反查，工程内无域名白名单',
    '原 `webviewAllowlist.test.ts` 已随白名单删除；结构树里写「(无 webviewAllowlist：…)」',
    '不要再写 `isMockEnabled`，模板的 Mock 开关是 `@/config` 的 `MOCK_ENABLED`',
    'HelpBubble 组件内部 `v-if="MOCK_ENABLED"`',
    '旧口径：await request.delete(url)——现行骨架用 adminApi.postRaw',
    'Python 通道用 `requests.delete(url)`，不在本规则内',
    'ThirdNet 模板生成的项目自带测试底座 e2e/（在 Admin 解决方案根）时只编排',
    '用本插件建项时 e2e/ 在 Admin 解决方案根，不是项目根有 e2e/',
    '项目没有 `e2e/` 时跳过测试阶段',
    '带测试底座的项目（Admin 解决方案根有 `e2e/`）才做这一阶段',
  ].join('\n')
  assert.deepEqual(staleClaimErrors({ 'x.md': ok }), [])
})

test('过期说法：「任意 插件名: 前缀」的豁免词须在命中之前——跟在后面的「旧 / 已失效」可能只是句子的另一半', () => {
  const errors = staleClaimErrors({
    'a.md': '外部技能用裸名或任意 `插件名:` 前缀均可；`thirdnet-fullstack:` 旧前缀已失效',
    'b.md': '（原口径）外部技能用任意 `插件名:` 前缀均可——已改判',
    'c.md': '不要再写「任意 `插件名:` 前缀均可」',
    'd.md': 'CHANGELOG 历史行：外部技能曾允许任意 `插件名:` 前缀（3.7.1 起收回）',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), ['a.md:1'])
})

test('过期说法：23 个旧技能名命中即报；新名（含 tool-md-to-word）不误报；带日期的表格行与对照表行豁免', () => {
  const bad = staleClaimErrors({ 'a.md': '见 net-auth 与 md-to-word' })
  assert.equal(bad.length, 2)
  assert.deepEqual(staleClaimErrors({ 'a.md': '见 tool-md-to-word 与 be-auth 与 flow-test' }), [])
  assert.deepEqual(staleClaimErrors({ '全栈开发手册.md': '| 2026-12-14 | V2.7 | 测试技能合并为 e2e-testing |' }), [])
  // 对照表的行：旧名与它自己的新名在同一行
  assert.deepEqual(staleClaimErrors({ '插件 README.md': '| `net-auth` | `be-auth` | 认证授权 |\n| `md-to-word` | `tool-md-to-word` | 转 Word |' }), [])
  // 同一行只有别的技能的新名，不算对照表行
  assert.equal(staleClaimErrors({ '插件 README.md': '| `net-auth` | `be-api` | 接口 |' }).length, 1)
})

test('过期说法：23 个旧技能名逐个都能报出，报文带旧名与新名；调用名形式（thirdnet-fullstack:旧名）同样算', () => {
  // 旧名 → 新名（与 check-layout-rules.mjs 的 OLD_SKILL_NAMES、插件 README「旧名对照」一致；增删时同步改这里）
  const names = {
    'backend-workflow': 'flow-backend', 'frontend-workflow': 'flow-frontend', 'net-microservice-generator': 'flow-scaffold',
    'admin-template-setup': 'fe-admin', 'uniapp-template-setup': 'fe-miniapp', 'net-api-developer': 'be-api',
    'net-efcore-developer': 'be-data', 'net-auth': 'be-auth', 'net-cache-use': 'be-cache', 'net-background-job': 'be-job',
    'net-enum-dict': 'be-dict', 'api-typescript-spec': 'fe-api', 'vue-enum-dict': 'fe-dict', 'design-apple': 'fe-style',
    'fullstack-review': 'flow-review', 'e2e-testing': 'flow-test', 'thirdnet-doc-generator': 'flow-deliver',
    'thirdnet-template-upgrade': 'tool-upgrade', 'proto-workflow': 'tool-prototype', 'thirdnet-mcp-setup': 'tool-mcp',
    'token-usage-analysis': 'tool-token-usage', 'md-to-word': 'tool-md-to-word', 'thirdnet-digital-twin': 'tool-digital-twin',
  }
  assert.equal(Object.keys(names).length, 23)
  for (const [oldName, newName] of Object.entries(names)) {
    const errors = staleClaimErrors({ 'x.md': `按 thirdnet-fullstack:${oldName} 的说明做` })
    assert.equal(errors.length, 1, oldName)
    assert.equal(errors[0], `x.md:1 技能 ${oldName} 已在 4.0.0 改名为 ${newName}，不要再写旧名（迁移对照表与更新日志的历史行除外）`)
  }
})

// ---- 纯规则：4.0.0 技能体系结构（以仓库里的真实清单、技能与 README 为合法基准）----

const pluginDir = path.join(repoRoot, 'plugins/thirdnet-fullstack')
const readPlugin = rel => fs.readFileSync(path.join(pluginDir, rel), 'utf8')
const realRouting = () => JSON.parse(readPlugin('routing.json'))
const realSkillNames = () => fs.readdirSync(path.join(pluginDir, 'skills'), { withFileTypes: true })
  .filter(e => e.isDirectory() && fs.existsSync(path.join(pluginDir, 'skills', e.name, 'SKILL.md'))).map(e => e.name)
const skillTexts = () => Object.fromEntries(realSkillNames().map(n => [n, readPlugin(`skills/${n}/SKILL.md`)]))
const mutate = (obj, fn) => { const c = structuredClone(obj); fn(c); return c }

test('routing：现行清单无错；层前缀不符、目录与清单不一致、order 断号、next 越界、引用不存在的技能、modules 与 module 层不一致各自报出', () => {
  const r = realRouting(), names = realSkillNames()
  assert.deepEqual(routingErrors(r, names), [])
  const badPrefix = mutate(r, c => { c.layers.flow.push('be-api'); c.layers.module = c.layers.module.filter(n => n !== 'be-api') })
  assert.ok(routingErrors(badPrefix, names).some(e => e.includes('be-api') && e.includes('前缀')))
  assert.ok(routingErrors(r, [...names, 'ghost-skill']).some(e => e.includes('ghost-skill')))
  assert.ok(routingErrors(mutate(r, c => { c.stages[1].order = 1 }), names).some(e => e.includes('order')))
  assert.ok(routingErrors(mutate(r, c => { c.stages[0].next = [9] }), names).some(e => e.includes('next')))
  assert.ok(routingErrors(mutate(r, c => { c.gate.backend[0].skill = 'no-such-skill' }), names).some(e => e.includes('no-such-skill')))
  assert.ok(routingErrors(mutate(r, c => { c.modules = c.modules.filter(m => m.skill !== 'fe-style') }), names).some(e => e.includes('fe-style')))
})

test('routing：缺层、层为空、环节缺字段、任务 id 重复或引用未知技能、模块缺 loads、合规门规则的类型不对，各自报出', () => {
  const r = realRouting(), names = realSkillNames()
  const cases = [
    [c => { delete c.layers.guide }, /layers 缺「guide」层/],
    [c => { c.layers.tool = [] }, /layers\.tool 须为非空字符串数组/],
    [c => { c.layers.extra = ['x-skill'] }, /^layers 多出未知层「extra」$/],
    [c => { c.layers.flow = c.layers.flow.filter(n => n !== 'flow-test') }, /技能目录「flow-test」不在 routing\.json 的 layers 里[\s\S]*环节技能「flow-test」不在 layers\.flow 里/],
    [c => { delete c.stages[2].produces }, /环节「flow-frontend」的 produces 须为数组/],
    [c => { c.stages[6].next = 'end' }, /环节「flow-deliver」的 next 须为数组/],
    [c => { c.tasks.push({ ...c.tasks.find(t => t.id === 'test-only'), skills: ['no-such-skill'] }) }, /任务 id「test-only」重复[\s\S]*任务「test-only」引用了不存在的技能「no-such-skill」/],
    [c => { c.tasks[0].skills = [] }, /任务「new-project」的 skills 须为非空字符串数组/],
    [c => { c.tasks[1].skills.push('frontend-design') }, null], // 外部技能在 tasks 里合法
    [c => { delete c.modules[3].loads }, /modules 里的「be-cache」缺 loads/],
    [c => { c.gate.frontend[6].if.project = 'h5' }, /gate\.frontend\[6\] 的 if\.project 须为 minigram 或 web/],
    [c => { c.gate.frontend[4].if.write = 'yes' }, /gate\.frontend\[4\] 的 if\.write 须为布尔/],
    [c => { c.gate.frontend[5].anyOf = 'fe-admin' }, /gate\.frontend\[5\] 的 anyOf 须为非空字符串数组/],
    [c => { c.gate.backend[2].any = 'models/' }, /gate\.backend\[2\] 的 any 须为字符串数组/],
    [c => { c.gate.backend[0] = { regex: ['x.cs$'] } }, /gate\.backend\[0\] 须有 skill 或 anyOf/],
    [c => { c.gate.frontend[0].skill = 'vue-best-practices' }, null], // 外部技能在合规门规则里合法
    [c => { c.external = 'vue-best-practices' }, /external 须为非空字符串数组/],
    [c => { c.external = c.external.slice(0, 5) }, /external 须为 6 个不重复的外部技能名，实际为 5 个/],
    [c => { c.external = [...c.external.slice(0, 5), 'vue-best-practices'] }, /external 须为 6 个不重复的外部技能名，实际为 6 个（有重复）/],
  ]
  for (const [fn, expected] of cases) {
    const errors = routingErrors(mutate(r, fn), names)
    if (expected === null) { assert.deepEqual(errors, [], String(fn)); continue }
    assert.match(errors.join('\n'), expected, String(fn))
  }
  // 结构不对的输入也不抛异常
  assert.ok(routingErrors(null, null).length > 0)
  assert.ok(routingErrors({ layers: 'x', stages: 'y', gate: [] }, undefined).length > 0)
})

test('大脑一致：三张表与 routing 一致时无错；执行技能、产出文档、表头列名、任务 id 不对各自报出', () => {
  const md = readPlugin('skills/thirdnet-fullstack/SKILL.md'), r = realRouting()
  assert.deepEqual(brainTableErrors(md, r), [])
  assert.ok(brainTableErrors(md.replace('| 5 | 测试 | `flow-test`', '| 5 | 测试 | `flow-review`'), r).some(e => e.includes('环节表')))
  assert.ok(brainTableErrors(md.replace('| `用例`、`测试报告`、`coverage.md`', '| `用例`、`测试报告`、`coverage.json`'), r).some(e => e.includes('环节表')))
  assert.ok(brainTableErrors(md.replace('| id | 任务 | 技能 | 说明 |', '| id | 任务 | 技能 | 备注 |'), r).some(e => e.includes('任务路由表')))
  assert.ok(brainTableErrors(md.replace('| test-only |', '| test-onlyx |'), r).some(e => e.includes('任务路由表')))
})

test('大脑一致：模块表的技能不对、表缺失、任务技能集合不对，错误以表名开头并带差异项；CRLF 也认', () => {
  const md = readPlugin('skills/thirdnet-fullstack/SKILL.md'), r = realRouting()
  const moduleBad = brainTableErrors(md.replace('| `be-cache` | 写或改缓存域', '| `be-cache-x` | 写或改缓存域'), r)
  assert.deepEqual(moduleBad, ['模块表 的技能集合与 routing.json 的 modules 不一致（差：be-cache-x、be-cache）'])
  assert.deepEqual(
    brainTableErrors(md.replace('| `flow-scaffold`、`tool-mcp` | 用模板建项', '| `flow-scaffold` | 用模板建项'), r),
    ['任务路由表 new-project 的技能与 routing.json 不一致（差：tool-mcp）'],
  )
  // 删掉模块表（表头到最后一行）后三张表里少一张
  const noModule = md.replace(/^模块技能什么时候加载[\s\S]*?\| `fe-style` \|[^\n]*\n/m, '')
  assert.ok(noModule.length < md.length, '应删掉模块表')
  assert.deepEqual(brainTableErrors(noModule, r), ['模块表 找不到表头「| 技能 | 什么时候加载 |」'])
  // 每条错误都以表名开头
  const all = [
    ...brainTableErrors(noModule, r),
    ...brainTableErrors(md.replace('| 5 | 测试 | `flow-test`', '| 5 | 测试 | `flow-review`'), r),
    ...brainTableErrors(md.replace('| test-only |', '| test-onlyx |'), r),
  ]
  assert.equal(all.length, 4)
  assert.ok(all.every(e => /^(环节表|任务路由表|模块表)/.test(e)), all.join('\n'))
  // CRLF 换行的同一份正文照样能解析
  assert.deepEqual(brainTableErrors(md.replace(/\n/g, '\r\n'), r), [])
  assert.equal(brainTableErrors('', r).length, 3)
})

// ---- 纯规则：发布编排（4.2.0，flow-release 的场景编排表 ↔ routing.json 的 tasks）----

const RELEASE_ROUTING = { tasks: [{ id: 'release' }, { id: 'release-rollback' }, { id: 'svn-release' }] }
const SCENARIO_ROWS = [
  '| 把改动提交并固定修订号 | `svn-release` | 计划 → 确认 → 提交 |',
  '| 发到测试或正式环境 | `release` | 构建时配置前端按环境分别构建 |',
  '| 回滚 | `release`、`release-rollback` | 任选其一 |',
]
const scenarioTable = rows => `| 场景 | 任务 id | 说明 |\n|---|---|---|\n${rows.join('\n')}`
const scenarioMd = table => `# 发布\n\n## 何时进入\n\nx\n\n## 场景编排\n\n${table}\n\n## 前置条件\n\ny\n`

test('发布编排：场景编排表第二列都是 routing.json 里的任务 id 时无错；空正文、无效 routing 返回空', () => {
  const md = scenarioMd(scenarioTable(SCENARIO_ROWS))
  assert.deepEqual(releaseFlowErrors(md, RELEASE_ROUTING), [])
  // CRLF 换行的同一份正文照样能解析
  assert.deepEqual(releaseFlowErrors(md.replace(/\n/g, '\r\n'), RELEASE_ROUTING), [])
  // 代码块围栏里的示例表不算（正文里教人怎么写这张表时用）
  assert.deepEqual(releaseFlowErrors(`\`\`\`markdown\n${scenarioTable(SCENARIO_ROWS)}\n\`\`\`\n`, RELEASE_ROUTING), ['场景编排表 找不到表头「| 场景 | 任务 id | 说明 |」'])
  for (const empty of ['', '   ', null, undefined, 42]) assert.deepEqual(releaseFlowErrors(empty, RELEASE_ROUTING), [])
  for (const bad of [null, undefined, 'routing', 42, [], { tasks: 'x' }, { layers: {} }]) assert.deepEqual(releaseFlowErrors(md, bad), [])
})

test('发布编排：缺表、多张表、列不对、没有数据行，各自报出；每条错误以「场景编排表」开头', () => {
  const errors = [
    ...releaseFlowErrors('# 发布\n\n## 场景编排\n\n没有表\n', RELEASE_ROUTING),
    ...releaseFlowErrors(scenarioMd(`${scenarioTable(SCENARIO_ROWS)}\n\n${scenarioTable(SCENARIO_ROWS.slice(1))}`), RELEASE_ROUTING),
    ...releaseFlowErrors(scenarioMd('| 场景 | 说明 |\n|---|---|\n| 回滚 | 说明 |'), RELEASE_ROUTING),
    ...releaseFlowErrors(scenarioMd('| 场景 | 任务 id | 说明 | 备注 |\n|---|---|---|---|\n| 回滚 | `release-rollback` | 说明 | 备注 |'), RELEASE_ROUTING),
    ...releaseFlowErrors(scenarioMd('| 场景 | 任务 id | 说明 |\n|---|---|---|'), RELEASE_ROUTING),
  ]
  assert.deepEqual(errors, [
    '场景编排表 找不到表头「| 场景 | 任务 id | 说明 |」',
    '场景编排表 出现了 2 张',
    '场景编排表 的列应为「| 场景 | 任务 id | 说明 |」，实际「| 场景 | 说明 |」',
    '场景编排表 的列应为「| 场景 | 任务 id | 说明 |」，实际「| 场景 | 任务 id | 说明 | 备注 |」',
    '场景编排表 没有数据行',
  ])
  assert.ok(errors.every(e => e.startsWith('场景编排表')))
  // 列不对的那张只报「列不对」，不再叠一条「找不到表头」
  assert.deepEqual(releaseFlowErrors(scenarioMd('| 场景 | 说明 |\n|---|---|\n| 回滚 | 说明 |'), RELEASE_ROUTING).length, 1)
})

test('发布编排：任务 id 不在清单里、第二列没写成反引号、一行列数不对，各自报出并带行号', () => {
  const md = rows => scenarioMd(scenarioTable(rows))
  assert.deepEqual(
    releaseFlowErrors(md(['| 回滚 | `release-x` | 说明 |']), RELEASE_ROUTING),
    ['场景编排表 第 1 行引用了 routing.json 里没有的任务 id「release-x」'],
  )
  assert.deepEqual(
    releaseFlowErrors(md(['| 回滚 | `release`、`rollback` | 说明 |']), RELEASE_ROUTING),
    ['场景编排表 第 1 行引用了 routing.json 里没有的任务 id「rollback」'],
  )
  assert.deepEqual(
    releaseFlowErrors(md(['| 提交 | `svn-release` | 说明 |', '| 回滚 | release-rollback | 说明 |']), RELEASE_ROUTING),
    ['场景编排表 第 2 行的任务 id 须写成反引号包裹的 id（多个用「、」分隔）：「release-rollback」'],
  )
  assert.deepEqual(
    releaseFlowErrors(md(['| 回滚 | | 说明 |']), RELEASE_ROUTING),
    ['场景编排表 第 1 行没有任务 id'],
  )
  assert.deepEqual(
    releaseFlowErrors(md(['| 回滚 | `release-rollback` 说明 | 说明 |']), RELEASE_ROUTING),
    ['场景编排表 第 1 行的任务 id 须写成反引号包裹的 id（多个用「、」分隔）：「`release-rollback` 说明」'],
  )
  assert.deepEqual(
    releaseFlowErrors(md(['| 回滚 | `release-rollback` | 说明 | 多出来的一列 |']), RELEASE_ROUTING),
    ['场景编排表 第 1 行有 4 列，应为 3 列'],
  )
  // 同一个任务 id 出现在多行是正常的（不同场景可以指向同一个任务）
  assert.deepEqual(releaseFlowErrors(md(['| 回滚（Jenkins） | `release-rollback` | 说明 |', '| 回滚（目标机） | `release-rollback` | 说明 |']), RELEASE_ROUTING), [])
})

test('写作约定：现行 35 个技能无错；描述超 300 字符（折叠块、单行两种写法）、阶段描述缺「环节 N·」、模块缺固定标题各自报出', () => {
  const r = realRouting(), texts = skillTexts()
  assert.equal(Object.keys(texts).length, 35)
  assert.deepEqual(writingConventionErrors(texts, r), [])
  const longDesc = { ...texts, 'be-api': texts['be-api'].replace(/description: >\r?\n/, m => m + '  ' + '长'.repeat(301) + '\n') }
  assert.ok(writingConventionErrors(longDesc, r).some(e => e.includes('be-api') && e.includes('300')))
  // 单行写法（两个工具技能是这种）也要认得
  const longSingle = { ...texts, 'tool-md-to-word': texts['tool-md-to-word'].replace(/^description:.*$/m, 'description: ' + '长'.repeat(301)) }
  assert.ok(writingConventionErrors(longSingle, r).some(e => e.includes('tool-md-to-word') && e.includes('300')))
  const noPrefix = { ...texts, 'flow-test': texts['flow-test'].replace('环节 5·', '测试环节。') }
  assert.ok(writingConventionErrors(noPrefix, r).some(e => e.includes('flow-test') && e.includes('环节 5')))
  const noHeading = { ...texts, 'be-dict': texts['be-dict'].replace('## 代码审查清单', '## 审查要点') }
  assert.ok(writingConventionErrors(noHeading, r).some(e => e.includes('be-dict') && e.includes('代码审查清单')))
  // 阶段技能缺一个固定标题同样报出；描述没改的技能不报
  const stageNoHeading = { ...texts, 'flow-plan': texts['flow-plan'].replace('## 前置条件', '## 开始之前') }
  const stageErrors = writingConventionErrors(stageNoHeading, r)
  assert.deepEqual(stageErrors, ['flow-plan: 缺固定标题「## 前置条件」'])
})

test('写作约定：描述须三句、以「。」结尾；非阶段技能不以「环节」开头', () => {
  const r = realRouting()
  const stageHeadings = ['何时进入', '前置条件', '步骤', '产出文档', '完成判据', '用到的技能', '下一步'].map(h => `## ${h}\n`).join('')
  const stage = d => `---\nname: flow-test\ndescription: ${d}\nlicense: MIT\n---\n${stageHeadings}`
  const only = (name, errors) => errors.filter(e => e.startsWith(`${name}: `))
  assert.deepEqual(only('flow-test', writingConventionErrors({ 'flow-test': stage('环节 5·甲。乙。丙') }, r)), ['flow-test: description 须以「。」结尾'])
  assert.deepEqual(only('flow-test', writingConventionErrors({ 'flow-test': stage('环节 5·甲。乙。') }, r)), ['flow-test: description 须为三句（做什么、何时用、边界），实际 2 句'])
  assert.deepEqual(
    only('thirdnet-fullstack', writingConventionErrors({ 'thirdnet-fullstack': '---\nname: thirdnet-fullstack\ndescription: 环节一。何时用。边界。\n---\n' }, r)),
    ['thirdnet-fullstack: 只有阶段技能（flow-*）的描述以「环节」开头'],
  )
})

test('写作约定：恰好 300 字符与 CRLF 的折叠块都认；缺 description、读不到的技能、模块缺两个标题各自报出', () => {
  const r = realRouting()
  const stageHeadings = ['何时进入', '前置条件', '步骤', '产出文档', '完成判据', '用到的技能', '下一步'].map(h => `## ${h}\r\n`).join('')
  const stage = d => `---\r\nname: flow-test\r\ndescription: >\r\n  ${d}\r\nlicense: MIT\r\n---\r\n# x\r\n${stageHeadings}`
  const exactly = `环节 5·甲。乙。${'长'.repeat(290)}。`
  assert.equal(exactly.length, 300)
  // 只传部分技能时，其余环节与模块技能会报「读不到」——下面的断言只看被测技能自己的那几条
  const only = (name, errors) => errors.filter(e => e.startsWith(`${name}: `))
  assert.deepEqual(only('flow-test', writingConventionErrors({ 'flow-test': stage(exactly) }, r)), [])
  const over = `环节 5·甲。乙。${'长'.repeat(291)}。`
  assert.deepEqual(only('flow-test', writingConventionErrors({ 'flow-test': stage(over) }, r)), ['flow-test: description 折叠空白后 301 字符，超过 300 字符上限'])
  assert.deepEqual(
    only('flow-test', writingConventionErrors({ 'flow-test': '---\nname: flow-test\nlicense: MIT\n---\n' }, r)),
    ['flow-test: frontmatter 里找不到 description', ...['何时进入', '前置条件', '步骤', '产出文档', '完成判据', '用到的技能', '下一步'].map(h => `flow-test: 缺固定标题「## ${h}」`)],
  )
  assert.equal(writingConventionErrors({}, r).filter(e => e.endsWith(': 读不到 SKILL.md')).length, 8 + 11)
  assert.deepEqual(
    only('be-dict', writingConventionErrors({ 'be-dict': '---\r\nname: be-dict\r\ndescription: 做什么。何时用。边界。\r\n---\r\n## 适用范围\r\n' }, r)),
    ['be-dict: 缺固定标题「## 代码审查清单」', 'be-dict: 缺固定标题「## 相关规则」'],
  )
  // 入口、手册与工具技能只查描述长度与描述三句：超了才报
  assert.deepEqual(only('thirdnet-fullstack', writingConventionErrors({ 'thirdnet-fullstack': '---\nname: thirdnet-fullstack\ndescription: 做什么。何时用。边界。\n---\n' }, r)), [])
  assert.deepEqual(only('tool-mcp', writingConventionErrors({ 'tool-mcp': '---\nname: tool-mcp\ndescription: 做。用。' + '长'.repeat(296) + '。\n---\n' }, r)), ['tool-mcp: description 折叠空白后 301 字符，超过 300 字符上限'])
})

test('单一出处：九条内容出现在归属文件之外才报，带路径与行号；归属文件、一句话指向、读不到的来源不报', () => {
  const P = 'plugins/thirdnet-fullstack/'
  const errors = singleSourceErrors({
    [`${P}skills/be-api/SKILL.md`]: '补用例后起环境。\n### 测试阶段委派（带测试底座时）\n先清 http-cache 再装模板\n',
    [`${P}skills/flow-backend/SKILL.md`]: '交付前最后一步（全栈审查）通过后收工',
    [`${P}skills/be-data/SKILL.md`]: '未装时执行 /plugin install vue-best-practices@thirdnet-plugins\n模板 0.0.72 起自动识别嵌套布局',
    [`${P}agents/backend-developer.md`]: '审查：交付前最后一步（全栈审查）',
  })
  assert.deepEqual(errors.map(e => e.split(' ')[0]), [
    `${P}skills/be-api/SKILL.md:2`, `${P}skills/be-api/SKILL.md:3`, `${P}skills/flow-backend/SKILL.md:1`,
    `${P}skills/be-data/SKILL.md:1`, `${P}skills/be-data/SKILL.md:2`, `${P}agents/backend-developer.md:1`,
  ])
  assert.match(errors[0], /「测试阶段委派」的完整做法只在 flow-test/)
  assert.match(errors[1], /模板安装步骤（含「清 http-cache」）只在 flow-scaffold/)
  assert.match(errors[2], /「交付前最后一步（全栈审查）」只在 flow-review 写/)
  assert.match(errors[3], /安装命令块只在 flow-frontend/)
  assert.match(errors[4], /完整说明只在 flow-scaffold（步骤 → 测试底座接线）与 tool-upgrade/)
  // 钩子提示词这类必须复述的地方要进允许清单，否则照报（键名带括号后缀也按路径片段判断）
  assert.equal(singleSourceErrors({ [`${P}hooks/hooks.json（Stop 提示词）`]: '交付前最后一步（全栈审查）' }).length, 1)
  const ok = {
    [`${P}skills/flow-test/SKILL.md`]: '### 测试阶段委派（带测试底座时）',
    [`${P}skills/flow-test/references/ts-test-index.md`]: '测试阶段委派（带测试底座时）的做法',
    [`${P}skills/flow-review/SKILL.md`]: '交付前最后一步（全栈审查）',
    [`${P}skills/flow-frontend/references/external-skills.md`]: '/plugin install vue-best-practices@thirdnet-plugins',
    [`${P}skills/flow-scaffold/references/project-creation.md`]: '先清 http-cache；0.0.72 起自动识别嵌套布局',
    [`${P}skills/tool-upgrade/SKILL.md`]: '升到 0.0.72 起底座自动识别嵌套布局',
    [`${P}README.md`]: '/plugin install vue-best-practices@thirdnet-plugins',
    'README.md': '/plugin install vue-best-practices@thirdnet-plugins',
    '全栈开发手册.md': '| 2026-12-14 | V2.6 | 模板 0.0.72 起自动识别嵌套布局 |\n/plugin install vue-best-practices@thirdnet-plugins',
    'CLAUDE.md': '前端工程从 Admin 模板 0.0.72 起由底座自动识别嵌套布局',
    // 一句话指向不算复述：不收光「测试阶段委派」几个字
    [`${P}skills/flow-backend/SKILL.md`]: '带测试底座时按 flow-test「何时进入」的测试阶段委派走',
  }
  assert.deepEqual(singleSourceErrors(ok), [])
  assert.deepEqual(singleSourceErrors({}), [])
  assert.deepEqual(singleSourceErrors({ 'a.md': null, 'b.md': 42 }), [])
  // 新增配置项顺序只在 flow-backend「配置文件约定」写全，写回 framework-guide 手册即报
  const configLine = '必须严格按以下顺序操作——先在 `appsettings.json` 添加模板版本'
  assert.match(singleSourceErrors({ [`${P}skills/framework-guide/references/service-template.md`]: configLine }).join('\n'), /新增配置项顺序只在 flow-backend/)
  assert.deepEqual(singleSourceErrors({ [`${P}skills/flow-backend/SKILL.md`]: configLine }), [])
  // 轻量路径的定义只在入口技能写全，写回阶段技能即报
  const lightLine = '需求一句话能说清、不新增模块或页面的修改'
  assert.match(singleSourceErrors({ [`${P}skills/flow-frontend/SKILL.md`]: lightLine }).join('\n'), /轻量路径的定义只在入口技能/)
  assert.deepEqual(singleSourceErrors({ [`${P}skills/thirdnet-fullstack/SKILL.md`]: lightLine }), [])
  // 4.10.0：「用例清单确认门」的小节标题只在 flow-test 的「步骤」下；别的技能、手册、钩子提示词另起同名小节即报，普通说法不报
  const gateHeading = '### 用例清单确认门（阶段 2，落 spec 之前）'
  assert.deepEqual(singleSourceErrors({ [`${P}skills/flow-test/SKILL.md`]: gateHeading }), [])
  assert.deepEqual(singleSourceErrors({ [`${P}skills/flow-test/references/case-design.md`]: '过用例清单确认门后再落 spec' }), [])
  const gateErr = singleSourceErrors({
    [`${P}skills/flow-backend/SKILL.md`]: '正文\n### 用例清单确认门\n先出清单',
    'docs/new-hire-manual/chapters/05-测试.md': '## 5.2 补用例\n### 用例清单确认门',
  })
  assert.deepEqual(gateErr.map(e => e.split(' ')[0]), [`${P}skills/flow-backend/SKILL.md:2`, 'docs/new-hire-manual/chapters/05-测试.md:2'])
  assert.match(gateErr[0], /「用例清单确认门」的完整做法只在 flow-test/)
  // 钩子提示词这类必须复述的地方要进允许清单，否则照报（键名带空格，只数条数）
  assert.equal(singleSourceErrors({ [`${P}hooks/hooks.json（Stop 提示词）`]: '### 用例清单确认门' }).length, 1)
  // 不以「###」开头的行不算小节标题：正文里一句话指向、表格里的提法都不报
  assert.deepEqual(singleSourceErrors({ [`${P}skills/flow-backend/SKILL.md`]: '先过 flow-test 的「用例清单确认门」', 'CLAUDE.md': '补用例前先出用例清单确认，详见 flow-test「用例清单确认门」' }), [])
  // 4.10.0：页面路由不落接口前缀的完整规则只在 framework-guide 手册的 web-template.md（允许清单只给这一个文件——放宽到整个手册，
  // 同手册的 admin-template 抄全句就拦不住）；别的技能、admin-template、文档照抄这句即报，一行指向不报
  const routeRule = '### 页面路由不要放在接口前缀下'
  assert.deepEqual(singleSourceErrors({ [`${P}skills/framework-guide/references/web-template.md`]: routeRule }), [])
  const routeErr = singleSourceErrors({
    [`${P}skills/framework-guide/references/admin-template.md`]: '页面路由不要放在接口前缀下：目录 path 加页面 path',
    [`${P}skills/be-auth/SKILL.md`]: '页面路由不要放在接口前缀下',
    [`${P}skills/tool-upgrade/SKILL.md`]: '升到 Admin 模板 0.0.88 时：页面路由不要放在接口前缀下',
    'docs/new-hire-manual/chapters/04-开发.md': '页面路由不要放在接口前缀下',
  })
  assert.deepEqual(routeErr.map(e => e.split(' ')[0]), [
    `${P}skills/framework-guide/references/admin-template.md:1`, `${P}skills/be-auth/SKILL.md:1`,
    `${P}skills/tool-upgrade/SKILL.md:1`, 'docs/new-hire-manual/chapters/04-开发.md:1',
  ])
  assert.match(routeErr[0], /「页面路由不要放在接口前缀下」的完整规则只在 framework-guide 手册 web-template/)
  // 一行指向（带手册文件名）、只提路由不落在保留前缀下这类说法都不报
  assert.deepEqual(singleSourceErrors({
    [`${P}skills/framework-guide/references/admin-template.md`]: '目录 path 加页面 path 拼出的路由不要落在接口前缀下（见 [web-template.md](web-template.md)）',
    [`${P}skills/flow-review/references/review-rules.md`]: '拼出的路由首段不是 api / uploads / health（见 framework-guide 手册 web-template.md）',
    'CLAUDE.md': '页面路由与接口前缀的规则见 framework-guide 手册 web-template.md',
  }), [])
})

test('执行规则一致：flow-backend 与 flow-frontend 的执行规则逐字相同才通过；缺小节或改一处各自报出', () => {
  const texts = skillTexts()
  assert.deepEqual(executionRuleSyncErrors(texts), [])
  const changed = { ...texts, 'flow-frontend': texts['flow-frontend'].replace('首次写入代码前', '首次写入前端代码前') }
  assert.deepEqual(executionRuleSyncErrors(changed), ['flow-backend / flow-frontend 的「## 执行规则」须逐字相同（改一处要两处同改）'])
  const missing = { ...texts, 'flow-backend': texts['flow-backend'].replace('## 执行规则', '## 规则') }
  assert.deepEqual(executionRuleSyncErrors(missing), ['flow-backend: 缺「## 执行规则」小节'])
})

test('参考文件孤儿：本技能内被引用不报；未被引用报出；同名参考文件不能跨技能掩盖', () => {
  const skills = {
    'flow-a': { 'SKILL.md': '[x](references/a.md)', 'references/a.md': '# a' },
    'flow-b': { 'SKILL.md': '没有链接', 'references/report-format.md': '# b' },
    'flow-c': { 'SKILL.md': '提及 report-format.md', 'references/report-format.md': '# c' },
  }
  assert.deepEqual(orphanReferenceErrors(skills), ['flow-b: references/report-format.md 没有被本技能的 SKILL.md 或其他参考文件引用'])
  assert.deepEqual(orphanReferenceErrors({ 'flow-a': { 'SKILL.md': 'x', 'references/self.md': 'self.md' } }), ['flow-a: references/self.md 没有被本技能的 SKILL.md 或其他参考文件引用'])
  assert.deepEqual(orphanReferenceErrors({}), [])
})

test('插件 README 分层：五个层标题下的技能集合与 layers 一致才通过；缺标题、技能名不对各自报出', () => {
  const r = realRouting(), readme = readPlugin('README.md')
  assert.deepEqual(pluginReadmeLayerErrors(readme, r.layers), [])
  for (const [heading, label] of [['### 入口（1 个）', '入口'], ['### 阶段（8 个）', '阶段'], ['### 模块（11 个）', '模块'], ['### 手册（1 个）', '手册'], ['### 工具（14 个）', '工具']]) {
    assert.ok(readme.includes(heading), `插件 README 应有「${heading}」`)
    assert.deepEqual(pluginReadmeLayerErrors(readme.replace(heading, `### 其它（${label}）`), r.layers), [`插件 README.md: 找不到「### ${label}」层标题`])
  }
  assert.ok(pluginReadmeLayerErrors(readme.replace('### 模块（11 个）', '### 规则（11 个）'), r.layers).some(e => e.includes('模块')))
  assert.ok(pluginReadmeLayerErrors(readme.replace(/^\| `tool-mcp` \|/m, '| `tool-mcp-x` |'), r.layers).some(e => e.includes('tool-mcp')))
  assert.deepEqual(
    pluginReadmeLayerErrors(readme.replace(/^\| `flow-test` \|/m, '| flow-test |'), r.layers),
    ['插件 README.md: 「### 阶段」下的技能与 layers.flow 不一致（差：flow-test）'],
  )
  // 「外部技能」表在 ### 工具 之后，不算进工具层；CRLF 也认
  assert.deepEqual(pluginReadmeLayerErrors(readme.replace(/\n/g, '\r\n'), r.layers), [])
  assert.equal(pluginReadmeLayerErrors('', r.layers).length, 5)
  assert.equal(pluginReadmeLayerErrors(readme, undefined).length, 5)
})

// ---- 脚本行为：新断言对仓库副本做变异后运行 ----

test('JSON 重复键：清单里写重一个键 → FAIL 且退出码 1', (t) => {
  const dir = copyRepo(t)
  const file = path.join(dir, '.claude-plugin', 'marketplace.json')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"strict": false,', '"strict": false,\n      "strict": false,'))
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL JSON 重复键: marketplace\.json 里「plugins\[\]\.strict」出现了两次/)
  assert.equal(r.out.includes('OK   JSON 重复键'), false)
})

test('技能入口 name 与目录名不一致 → FAIL 且退出码 1', (t) => {
  const dir = copyRepo(t)
  const file = path.join(dir, 'plugins/thirdnet-fullstack/skills/be-auth/SKILL.md')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('name: be-auth\n', 'name: net-authx\n'))
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 自有技能入口: skills\/be-auth\/SKILL\.md frontmatter name 为「net-authx」，目录名为「be-auth」/)
  assert.equal(r.out.includes('OK   自有技能入口与引用'), false)
})

test('技能入口 frontmatter 重复键 → FAIL 且退出码 1；纯规则对重复 description 报出', (t) => {
  assert.equal(frontmatterDuplicateKeyError('---\nname: x\ndescription: a\ndescription: b\n---\n'), 'frontmatter 键「description」重复')
  assert.equal(frontmatterDuplicateKeyError('---\nname: x\ndescription: a\nmetadata:\n  version: "1.0.0"\n---\n'), null)
  const dir = copyRepo(t)
  const file = path.join(dir, 'plugins/thirdnet-fullstack/skills/be-api/SKILL.md')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('license: MIT', 'description: 重复描述。\nlicense: MIT'))
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 自有技能入口: skills\/be-api\/SKILL\.md frontmatter 键「description」重复/)
  assert.equal(r.out.includes('OK   自有技能入口与引用'), false)
})

test('删掉一个被链接的参考文件 → 引用它的链接全部报 FAIL 且退出码 1', (t) => {
  const dir = copyRepo(t)
  fs.rmSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-scaffold/references/project-creation.md'))
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  const lines = r.err.split(/\r?\n/).filter(l => l.startsWith('FAIL 技能引用:'))
  // 同技能内的引用与跨技能的引用（../… 与 ../../… 两种深度）都要报出来
  // 条数 = 当前全仓指向 project-creation.md 的链接数（flow-scaffold/SKILL.md 2 条 + tool-mcp/SKILL.md 1 条 + framework-guide/references/service-template.md 1 条 + flow-backend/SKILL.md 1 条 + tool-env-config-extract/SKILL.md 2 条）；增删链接时同步改这里
  assert.equal(lines.length, 7, r.err)
  assert.ok(lines.every(l => /的链接（[^）]*project-creation\.md）目标不存在$/.test(l)), r.err)
  assert.ok(lines.some(l => l.includes('flow-scaffold/SKILL.md 的链接（references/project-creation.md）')), r.err)
  assert.ok(lines.some(l => l.includes('tool-mcp/SKILL.md 的链接（../flow-scaffold/references/project-creation.md）')), r.err)
  assert.ok(lines.some(l => l.includes('framework-guide/references/service-template.md 的链接（../../flow-scaffold/references/project-creation.md）')), r.err)
  assert.ok(lines.some(l => l.includes('flow-backend/SKILL.md 的链接（../flow-scaffold/references/project-creation.md）')), r.err)
  assert.ok(lines.some(l => l.includes('tool-env-config-extract/SKILL.md 的链接（../flow-scaffold/references/project-creation.md）')), r.err)
  assert.equal(r.out.includes('OK   自有技能入口与引用'), false)
})

test('参考文件孤儿：新增一个未被本技能引用的参考文件 → FAIL 参考文件孤儿且退出码 1', (t) => {
  const dir = copyRepo(t)
  fs.writeFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/be-api/references/orphan.md'), '# orphan\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 参考文件孤儿: be-api: references\/orphan\.md 没有被本技能的 SKILL\.md 或其他参考文件引用/)
  assert.equal(r.out.includes('OK   自有技能入口与引用'), false)
})

test('执行规则一致：只改 flow-frontend 的执行规则 → FAIL 执行规则一致且退出码 1', (t) => {
  const dir = copyRepo(t)
  const file = path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-frontend/SKILL.md')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('首次写入代码前', '首次写入前端代码前'))
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 执行规则一致: flow-backend \/ flow-frontend 的「## 执行规则」须逐字相同/)
  assert.equal(r.out.includes('OK   技能体系结构'), false)
})

test('根 README 的技能版本行写错 → FAIL 且退出码 1', (t) => {
  // 版本号从技能 frontmatter 取，不写死：技能升版后这条测试不用跟着改
  const dir = copyRepo(t)
  const current = fs.readFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/tool-md-to-word/SKILL.md'), 'utf8').match(/^ {2}version: "([^"]+)"/m)[1]
  const file = path.join(dir, 'README.md')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(`### tool-md-to-word (v${current})`, '### tool-md-to-word (v0.0.0)'))
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, new RegExp(`FAIL 仓库根 README 技能版本行: 仓库根 README\\.md: 「### tool-md-to-word \\(v0\\.0\\.0\\)」与技能 tool-md-to-word 的版本 ${current.replaceAll('.', '\\.')} 不一致`))
  assert.equal(r.out.includes('OK   仓库根 README 技能版本行'), false)
})

test('过期说法：往副本的参考文档写回「INSERT INTO admin.t_sys_menu」 → FAIL 且退出码 1，报出路径与行号', (t) => {
  const dir = copyRepo(t)
  const file = path.join(dir, 'plugins/thirdnet-fullstack/skills/be-auth/references/rbac-flow.md')
  fs.appendFileSync(file, "\n旧做法：\n```sql\nINSERT INTO admin.t_sys_menu (menu_name) VALUES ('x');\n```\n")
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/be-auth\/references\/rbac-flow\.md:\d+ 菜单是代码定义/)
  assert.equal(r.out.includes('OK   过期说法'), false)
})

test('过期说法：往技能文档写回「小程序用例只跑 H5」 → FAIL 且退出码 1；现行口径不报', (t) => {
  const dir = copyRepo(t)
  const file = path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-test/SKILL.md')
  fs.appendFileSync(file, '\n小程序用例只跑 H5。\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/flow-test\/SKILL\.md:\d+ 小程序用例的运行时/)
  assert.equal(r.out.includes('OK   过期说法'), false)

  const dir2 = withSizeSlack(copyRepo(t), 'flow-test')
  const file2 = path.join(dir2, 'plugins/thirdnet-fullstack/skills/flow-test/SKILL.md')
  fs.appendFileSync(file2, '\n小程序用例运行时可选，默认微信。\n')
  const r2 = run(dir2)
  assert.equal(r2.status, 0, r2.out + r2.err)
})

test('过期说法：Stop 提示词写回「项目根下有 e2e/」 → FAIL；子代理、仓库级文档与新人手册各章同样在扫描范围内', (t) => {
  // ① hooks.json 的 Stop 提示词（JSON 字符串，按解码后的段落逐行查）
  const dir = copyRepo(t)
  const hooksFile = path.join(dir, 'plugins/thirdnet-fullstack/hooks/hooks.json')
  const hooks = JSON.parse(fs.readFileSync(hooksFile, 'utf8'))
  hooks.hooks.Stop[0].hooks[0].prompt = hooks.hooks.Stop[0].hooks[0].prompt
    .replace('Admin 解决方案根（.slnx 所在目录，如 backend/{ProjectName}.Admin/；用本插件建项时 e2e/ 在这一层，不在项目最外层）下有 e2e/', '项目根下有 e2e/')
  fs.writeFileSync(hooksFile, JSON.stringify(hooks, null, 2) + '\n')
  let r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/hooks\/hooks\.json（Stop 提示词）:\d+ 测试底座 e2e\/ 在 Admin 解决方案根/)
  assert.equal(r.out.includes('OK   过期说法'), false)

  // ② 子代理文档
  const dir2 = copyRepo(t)
  const agent = path.join(dir2, 'plugins/thirdnet-fullstack/agents/backend-developer.md')
  fs.appendFileSync(agent, '\n- 审查时跑 `vue-tsc --noEmit` 确认类型无误\n')
  r = run(dir2)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/agents\/backend-developer\.md:\d+ Web 工程的 tsconfig 是方案式/)

  // ③ 仓库级文档（根 CLAUDE.md）
  const dir3 = copyRepo(t)
  const claude = path.join(dir3, 'CLAUDE.md')
  fs.appendFileSync(claude, '\n- 项目根有 `e2e/` 时先过测试阶段\n')
  r = run(dir3)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: CLAUDE\.md:\d+ 测试底座 e2e\/ 在 Admin 解决方案根/)

  // ④ 新人手册的分章源码（成品 新手上路操作手册.md 由章节合并生成，不重复扫）与《截图清单》
  const dir4 = copyRepo(t)
  fs.appendFileSync(path.join(dir4, 'docs/new-hire-manual/chapters/12-测试阶段.md'), '\n小程序用例只跑 H5。\n')
  r = run(dir4)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: docs\/new-hire-manual\/chapters\/12-测试阶段\.md:\d+ 小程序用例的运行时/)
  const dir5 = copyRepo(t)
  fs.appendFileSync(path.join(dir5, 'docs/new-hire-manual/截图清单.md'), '\n| T19 | 5.2 | 跑全量时 | 一轮全量约 6~8 分钟 | images/tool/T19.png | ☐ |\n')
  r = run(dir5)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: docs\/new-hire-manual\/截图清单\.md:\d+ 测试底座的规模与耗时随模板版本变/)
})

test('不写死：往技能文档写回底座规模 / 现行基线 / 清单计数 → FAIL 不写死 且退出码 1', (t) => {
  // 规模与耗时写回 flow-test（快照文件之外）
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-test/SKILL.md'), '\n这一轮是全量：底座收集 704 条用例、约 26 分钟。\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 不写死: plugins\/thirdnet-fullstack\/skills\/flow-test\/SKILL\.md:\d+ 测试底座的规模与耗时随模板版本变/)
  assert.equal(r.out.includes('OK   不写死'), false)

  // 「现行基线」写回别的技能
  const dir2 = copyRepo(t)
  fs.appendFileSync(path.join(dir2, 'plugins/thirdnet-fullstack/skills/be-auth/SKILL.md'), '\n表里的键是 Admin 模板 0.0.81 的。\n')
  const r2 = run(dir2)
  assert.equal(r2.status, 1, r2.out + r2.err)
  assert.match(r2.err, /FAIL 不写死: plugins\/thirdnet-fullstack\/skills\/be-auth\/SKILL\.md:\d+ 「现行基线」/)

  // 清单计数写回手册
  const dir3 = copyRepo(t)
  fs.appendFileSync(path.join(dir3, 'plugins/thirdnet-fullstack/skills/framework-guide/references/admin-template.md'), '\n模板内置 29 个 Manager 控制器。\n')
  const r3 = run(dir3)
  assert.equal(r3.status, 1, r3.out + r3.err)
  assert.match(r3.err, /FAIL 不写死: .*admin-template\.md:\d+ 手册里的清单计数/)
})

test('过期说法：清单 description 与钩子的 description / 提示词写回旧口径 → FAIL 且报出来源（此前只扫 Stop 提示词）', (t) => {
  // ① plugin.json 的 description（整段单行文本，按句切开查）
  const dir = copyRepo(t)
  const manifest = path.join(dir, 'plugins/thirdnet-fullstack/.claude-plugin/plugin.json')
  const j = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  j.description += '页面用 v-if="isMockEnabled" 控制演示数据。'
  fs.writeFileSync(manifest, JSON.stringify(j, null, 2) + '\n')
  let r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/\.claude-plugin\/plugin\.json（description，按句）:\d+ Admin 模板的 Mock 开关是/)
  assert.equal(r.out.includes('OK   过期说法'), false)

  // ② hooks.json 顶层 description 与 Skill 重复调用守卫（PreToolUse × Skill）的提示词
  // description 前半句本来就有「Admin 解决方案根」这个豁免词——按句切开后，末句的错口径不会被它放过
  const dir2 = copyRepo(t)
  const hooksFile = path.join(dir2, 'plugins/thirdnet-fullstack/hooks/hooks.json')
  const hooks = JSON.parse(fs.readFileSync(hooksFile, 'utf8'))
  hooks.description += '测试门：项目根下有 e2e/ 才查。'
  hooks.hooks.PreToolUse[1].hooks[0].prompt += '\n补充：小程序 web-view 只放行命中 config/webviewAllowlist.ts 的地址。'
  fs.writeFileSync(hooksFile, JSON.stringify(hooks, null, 2) + '\n')
  r = run(dir2)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/hooks\/hooks\.json（description，按句）:\d+ 测试底座 e2e\/ 在 Admin 解决方案根/)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/hooks\/hooks\.json（PreToolUse 提示词）:\d+ 小程序 web-view 没有域名白名单/)
})

test('过期说法：往技能文档写回 request.delete( / isMockEnabled / 不写位置的「项目自带 e2e/」 → FAIL 且退出码 1；写明位置的不报', (t) => {
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-test/references/case-design.md'), '\n      await request.delete(`/api/manager/order/delete/${id}`)\n')
  let r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/flow-test\/references\/case-design\.md:\d+ ThirdNet 端点只有 GET \/ POST/)
  assert.equal(r.out.includes('OK   过期说法'), false)

  const dir2 = copyRepo(t)
  fs.appendFileSync(path.join(dir2, 'plugins/thirdnet-fullstack/skills/flow-plan/references/page-spec-template.md'), '\n- **条件渲染**：使用 `v-if="isMockEnabled"`，演示模式显示\n')
  r = run(dir2)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/flow-plan\/references\/page-spec-template\.md:\d+ Admin 模板的 Mock 开关是/)

  const dir3 = copyRepo(t)
  fs.appendFileSync(path.join(dir3, 'plugins/thirdnet-fullstack/skills/flow-test/references/verification.md'), '\nThirdNet 模板生成的项目自带 e2e/ 时走 TS 通道。\n')
  r = run(dir3)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/flow-test\/references\/verification\.md:\d+ 测试底座 e2e\/ 在 Admin 解决方案根（backend/)

  const dir4 = withSizeSlack(copyRepo(t), 'flow-test')
  fs.appendFileSync(path.join(dir4, 'plugins/thirdnet-fullstack/skills/flow-test/references/verification.md'), '\nThirdNet 模板生成的项目自带 e2e/（Admin 解决方案根 `backend/{ProjectName}.Admin/`）时走 TS 通道。\n')
  assert.equal(run(dir4).status, 0)
})

test('过期说法：往 flow-backend 写回「SVN 提交会按 .gitignore 自动忽略」→ FAIL 且退出码 1', (t) => {
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-backend/SKILL.md'), '\nGit / SVN 提交会按 `.gitignore` 自动忽略该文件。\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/flow-backend\/SKILL\.md:\d+ SVN 不读 \.gitignore/)
})

test('过期说法：往 flow-backend 写回「CI/CD 直接替换 JSON 属性值」→ FAIL 且退出码 1；现行口径整份仓库不报', (t) => {
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-backend/SKILL.md'), '\n生产配置由 CI/CD 直接替换 JSON 属性值。\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/flow-backend\/SKILL\.md:\d+ 生产配置以环境变量覆盖为主/)
  assert.equal(r.out.includes('OK   过期说法'), false)
})

test('过期说法：往 flow-scaffold 的参考文档写回位置参数写法的清缓存命令 → FAIL 且退出码 1', (t) => {
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-scaffold/references/project-creation.md'), '\ndotnet nuget locals http-cache ' + 'clear\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/flow-scaffold\/references\/project-creation\.md:\d+ dotnet nuget locals 清缓存是选项 --clear/)
  assert.equal(r.out.includes('OK   过期说法'), false)
})

test('过期说法：往 be-api 与 case-design 写回 4.7.0 收口的旧口径（Action 不声明 CancellationToken、登记 E2E-LIM-001）→ FAIL、退出码 1 并报出两处；现行口径整份仓库不报', (t) => {
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/be-api/SKILL.md'), '\n**操作日志参数**：Action 不声明 `CancellationToken` 参数（框架 `OperLogFilter` 修复前）。\n')
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-test/references/case-design.md'), "\n这一行登记 `knownDefects: [{ credential: 'apiKey', id: 'E2E-LIM-001' }]`（底座机制）。\n")
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/be-api\/SKILL\.md:\d+ Admin 模板 0\.0\.86 \/ Service 模板 0\.0\.70 起 OperLogFilter/)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/flow-test\/references\/case-design\.md:\d+ 测试底座按行的 scopes 为每组 scope 组合各造一把 API Key/)
  assert.equal(r.out.includes('OK   过期说法'), false)
})

test('过期说法：往 be-api 写回「create-thirdnet-admin 0.0.50 起」这类空号 → FAIL 且退出码 1；现行口径整份仓库不报', (t) => {
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/be-api/SKILL.md'), '\nScope 候选下拉（create-thirdnet-admin 0.0.50 起）。\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/be-api\/SKILL\.md:\d+ 框架仓 2026-12-23 发版：WebAPI 0\.0\.41 \/ Admin 模板 0\.0\.81/)
  assert.equal(r.out.includes('OK   过期说法'), false)
  })

test('过期说法：往 admin-template 与 review-rules 写回 4.8.0 收口的旧口径（帮助页 /swagger/{key}/swagger.json、TTL 会话 10min）→ FAIL、退出码 1 并报出两处；现行口径整份仓库不报', (t) => {
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/framework-guide/references/admin-template.md'), '\n| `HelpPage` | `Versions` | Swagger 帮助页，访问地址 `/swagger/{key}/swagger.json` |\n')
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-review/references/review-rules.md'), '\n| TTL 取值（用户/权限 8h、引用数据 24h、token 7d、会话 10min） | `be-cache` | 常量与表一致 |\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/framework-guide\/references\/admin-template\.md:\d+ 帮助页在 \/help\//)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/flow-review\/references\/review-rules\.md:\d+ 缓存 TTL 档位里没有「会话 10 分钟」/)
  assert.equal(r.out.includes('OK   过期说法'), false)
})

test('过期说法：往 flow-backend 写回「IP 黑名单要显式接入中间件管道」→ FAIL 且退出码 1；现行口径整份仓库不报', (t) => {
  const dir = copyRepo(t)
  // 旧短语用拼接写法：验收的 grep 连测试文件一起扫
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-backend/SKILL.md'), `\nIP 黑名单（\`BlackIpMiddleware\` ${'需显式接入中间' + '件管道'}，现行模板${'未自动' + '挂载'}）要显式接入。\n`)
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/flow-backend\/SKILL\.md:\d+ IP 黑名单由 UseThirdNetMvc 自动挂载/)
  assert.equal(r.out.includes('OK   过期说法'), false)
})

test('过期说法：往 fe-api 写回「候选扩展名 .ts / .js；读不到时桩为 export {}」→ FAIL 且退出码 1', (t) => {
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/fe-api/references/mock-stripping.md'), '\n- 候选扩展名 `.ts` / `.js`；读不到原文件时桩为 `export {}`。\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/fe-api\/references\/mock-stripping\.md:\d+ 管理后台 Mock 剥离插件的导入解析/)
})

test('CHANGELOG 版本标题重复 → FAIL 且退出码 1；首个版本与 plugin.json 不一致同样 FAIL', (t) => {
  const dir = copyRepo(t)
  const file = path.join(dir, 'plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md')
  const text = fs.readFileSync(file, 'utf8')
  const first = /^## (\d+\.\d+\.\d+) - \d{4}-\d{2}-\d{2}$/m.exec(text)
  assert.ok(first, 'CHANGELOG 应有版本标题')
  // 把首个版本标题原样再写一遍（同版本两个标题，即 2.20.0 当时的记法）
  fs.writeFileSync(file, text.replace(first[0], `${first[0]}\n\n### Changed\n\n- 重复条目\n${first[0]}`))
  let r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, new RegExp(`FAIL 版本同步: .*CHANGELOG\\.md: 版本标题 ${first[1].replace(/\./g, '\\.')} 出现了不止一次`))
  assert.equal(r.out.includes('OK   版本同步'), false)

  const dir2 = copyRepo(t)
  const manifest = path.join(dir2, 'plugins/thirdnet-fullstack/.claude-plugin/plugin.json')
  const m = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  m.version = '9.9.9'
  fs.writeFileSync(manifest, JSON.stringify(m, null, 2) + '\n')
  r = run(dir2)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /CHANGELOG\.md: 首个版本标题为 [\d.]+，plugin\.json 为 9\.9\.9/)
})

// 读写副本里的路由清单
const editRouting = (dir, fn) => {
  const file = path.join(dir, 'plugins/thirdnet-fullstack/routing.json')
  const j = JSON.parse(fs.readFileSync(file, 'utf8'))
  fn(j)
  fs.writeFileSync(file, JSON.stringify(j, null, 2) + '\n')
}

test('routing：清单里删掉一个层内技能、或把环节 order 改重 → FAIL routing 且退出码 1，不再打印结构 OK 行', (t) => {
  let dir = copyRepo(t)
  editRouting(dir, j => { j.layers.tool = j.layers.tool.filter(n => n !== 'tool-mcp') })
  let r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL routing: .*「tool-mcp」/)
  assert.equal(r.out.includes('OK   技能体系结构'), false)

  dir = copyRepo(t)
  editRouting(dir, j => { j.stages[1].order = 1 })
  r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL routing: .*order 有重号：1/)
  assert.match(r.err, /FAIL routing: .*order 须为 1\.\.8 连续，缺 2/)
})

test('大脑一致：改坏环节表的执行技能或产出文档 → FAIL 大脑一致且退出码 1，报出差异项', (t) => {
  for (const [from, to, expected] of [
    ['| 5 | 测试 | `flow-test`', '| 5 | 测试 | `flow-review`', 'FAIL 大脑一致: 环节表 序号 5 的执行技能为「`flow-review`」，routing.json 为「flow-test」'],
    ['| `用例`、`测试报告`、`coverage.md`', '| `用例`、`测试报告`、`coverage.json`', 'FAIL 大脑一致: 环节表 序号 5 的产出文档与 routing.json 不一致（差：coverage.json、coverage.md）'],
  ]) {
    const dir = copyRepo(t)
    const file = path.join(dir, 'plugins/thirdnet-fullstack/skills/thirdnet-fullstack/SKILL.md')
    const text = fs.readFileSync(file, 'utf8')
    assert.ok(text.includes(from), '大脑里应有这一行')
    fs.writeFileSync(file, text.replace(from, to))
    const r = run(dir)
    assert.equal(r.status, 1, r.out + r.err)
    assert.ok(r.err.includes(expected), r.err)
    assert.equal(r.out.includes('OK   技能体系结构'), false)
  }
})

test('发布编排：flow-release 场景编排表的任务 id 不在 routing.json 的 tasks 里、或整张表被删 → FAIL 发布编排且退出码 1', (t) => {
  for (const [mutate, expected] of [
    [text => text.replace('| `release` | 构建 →（构建时配置前端先按 prod 重建）', '| `release-x` | 构建 →（构建时配置前端先按 prod 重建）'),
      /FAIL 发布编排: 场景编排表 第 \d+ 行引用了 routing\.json 里没有的任务 id「release-x」/],
    [text => text.replace(/\| 场景 \| 任务 id \| 说明 \|\r?\n[\s\S]*?(?=\r?\n\r?\n)/, ''),
      /FAIL 发布编排: 场景编排表 找不到表头「\| 场景 \| 任务 id \| 说明 \|」/],
  ]) {
    const dir = copyRepo(t)
    const file = path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-release/SKILL.md')
    const text = fs.readFileSync(file, 'utf8')
    const mutated = mutate(text)
    assert.notEqual(mutated, text, '变异应改动文件')
    fs.writeFileSync(file, mutated)
    const r = run(dir)
    assert.equal(r.status, 1, r.out + r.err)
    assert.match(r.err, expected)
    assert.equal(r.out.includes('OK   技能体系结构'), false)
  }
})

test('写作约定：阶段技能描述超过 300 字符、或模块技能删掉一个固定标题 → FAIL 写作约定且退出码 1', (t) => {
  let dir = copyRepo(t)
  const file = path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-plan/SKILL.md')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^(description: >\r?\n)/m, `$1  ${'长'.repeat(301)}\n`))
  let r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 写作约定: flow-plan: description 折叠空白后 \d+ 字符，超过 300 字符上限/)
  assert.equal(r.out.includes('OK   技能体系结构'), false)

  dir = copyRepo(t)
  const file2 = path.join(dir, 'plugins/thirdnet-fullstack/skills/be-dict/SKILL.md')
  fs.writeFileSync(file2, fs.readFileSync(file2, 'utf8').replace('## 代码审查清单', '## 审查要点'))
  r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 写作约定: be-dict: 缺固定标题「## 代码审查清单」/)
})

test('单一出处：往 be-api 写入「测试阶段委派（带测试底座时）」 → FAIL 单一出处且退出码 1；过期说法的 OK 行照常打印', (t) => {
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/be-api/SKILL.md'), '\n### 测试阶段委派（带测试底座时）\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 单一出处: plugins\/thirdnet-fullstack\/skills\/be-api\/SKILL\.md:\d+ 「测试阶段委派」的完整做法只在 flow-test/)
  assert.equal(r.out.includes('OK   单一出处'), false)
  assert.ok(r.out.includes('OK   过期说法'))
})

test('单一出处：往 framework-guide 手册写回新增配置项顺序 → FAIL 单一出处且退出码 1', (t) => {
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/framework-guide/references/service-template.md'), '\n必须严格按以下顺序操作——先在 `appsettings.json` 添加模板版本。\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 单一出处: plugins\/thirdnet-fullstack\/skills\/framework-guide\/references\/service-template\.md:\d+ 配置文件的新增配置项顺序只在 flow-backend/)
  assert.equal(r.out.includes('OK   单一出处'), false)
})

test('单一出处：往 flow-frontend 写回轻量路径定义 → FAIL 单一出处且退出码 1', (t) => {
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/flow-frontend/SKILL.md'), '\n- 轻量路径：需求一句话能说清、不新增模块或页面的修改。\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 单一出处: plugins\/thirdnet-fullstack\/skills\/flow-frontend\/SKILL\.md:\d+ 轻量路径的定义只在入口技能/)
  assert.equal(r.out.includes('OK   单一出处'), false)
})

test('单一出处：根 README 里写出「自动识别嵌套布局」整句 → FAIL；写一行指向并带版本限定不报', (t) => {
  const dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'README.md'), '\n嵌套布局的前端工程从 Admin 模板 0.0.72 起由底座自动识别嵌套布局。\n')
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 单一出处: README\.md:\d+ .*完整说明只在 flow-scaffold/)
  assert.equal(r.out.includes('OK   单一出处'), false)

  const dir2 = copyRepo(t)
  fs.appendFileSync(path.join(dir2, 'README.md'), '\n测试底座怎么找前端工程随模板版本而变，完整说明见 flow-scaffold「步骤 → 测试底座接线」。\n')
  assert.equal(run(dir2).status, 0)
})

test('插件 README 分层：删掉「### 模块」层标题、或改一个技能名 → FAIL 插件 README 分层且退出码 1', (t) => {
  let dir = copyRepo(t)
  let file = path.join(dir, 'plugins/thirdnet-fullstack/README.md')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('### 模块（11 个）', '### 规则（11 个）'))
  let r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 插件 README 分层: 插件 README\.md: 找不到「### 模块」层标题/)
  assert.equal(r.out.includes('OK   技能体系结构'), false)

  dir = copyRepo(t)
  file = path.join(dir, 'plugins/thirdnet-fullstack/README.md')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^\| `tool-mcp` \|/m, '| `tool-mcp-x` |'))
  r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 插件 README 分层: 插件 README\.md: 「### 工具」下的技能与 layers\.tool 不一致（差：tool-mcp-x、tool-mcp）/)
})

test('过期说法：往技能文档写回旧技能名 net-auth → FAIL 且退出码 1；写 tool-md-to-word、或写成对照表行 → PASS', (t) => {
  const add = (dir, line) => fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/be-auth/references/rbac-flow.md'), `\n${line}\n`)
  let dir = copyRepo(t)
  add(dir, '鉴权规则照 net-auth 的写法。')
  let r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: plugins\/thirdnet-fullstack\/skills\/be-auth\/references\/rbac-flow\.md:\d+ 技能 net-auth 已在 4\.0\.0 改名为 be-auth/)
  assert.equal(r.out.includes('OK   过期说法'), false)

  dir = withSizeSlack(copyRepo(t), 'be-auth')
  add(dir, '交付文档转 Word 用 tool-md-to-word。')
  assert.equal(run(dir).status, 0)

  dir = withSizeSlack(copyRepo(t), 'be-auth')
  add(dir, '| `net-auth` → `be-auth` | 认证授权 |')
  assert.equal(run(dir).status, 0)

  // 同一行只有别的技能的新名，不算对照表行
  dir = copyRepo(t)
  add(dir, '| `net-auth` | `be-api` | 接口 |')
  r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 过期说法: .*net-auth 已在 4\.0\.0 改名为 be-auth/)
})

test('插件 README 版本行或根 README 的版本引用漏改 → FAIL 且退出码 1', (t) => {
  // ① 插件 README：目录清单版本没跟 marketplace 顶层（只查「README 里出现过版本号」时这一处不会报）
  const dir = copyRepo(t)
  const mv = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin/marketplace.json'), 'utf8')).metadata.version
  const readme = path.join(dir, 'plugins/thirdnet-fullstack/README.md')
  fs.writeFileSync(readme, fs.readFileSync(readme, 'utf8').replace(`（目录清单 \`thirdnet-plugins\` v${mv}）`, '（目录清单 `thirdnet-plugins` v0.0.1）'))
  let r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, new RegExp(`FAIL 版本同步: .*插件 README\\.md: 版本行引用的目录清单为 v0\\.0\\.1，marketplace 顶层 metadata\\.version 为 ${mv.replace(/\./g, '\\.')}`))
  assert.equal(r.out.includes('OK   版本同步'), false)

  // ② 根 README：marketplace.json 一行的版本没跟
  const dir2 = copyRepo(t)
  const rootReadme = path.join(dir2, 'README.md')
  fs.writeFileSync(rootReadme, fs.readFileSync(rootReadme, 'utf8').replace(/(marketplace\.json[^\n]*\(v)[\d.]+(\))/, (_, before, after) => `${before}0.0.1${after}`))
  r = run(dir2)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, new RegExp(`FAIL 版本同步: .*仓库根 README\\.md: marketplace\\.json 一行写的是 \\(v0\\.0\\.1\\)，marketplace 顶层 metadata\\.version 为 ${mv.replace(/\./g, '\\.')}`))
})

// ---- 宿主中立与篇幅预算（4.4.0）----

test('宿主中立：「Task 工具」等写法、技能正文命令里的 ${CLAUDE_PLUGIN_ROOT}、别的技能自己 svn commit -m 的步骤命中即报；否定句、两种宿主的对照写法与 tool-svn-release 自身不报', () => {
  const doc = 'plugins/thirdnet-fullstack/skills/x/SKILL.md'
  const sk = text => hostNeutralErrors({ [doc]: text })
  const tool = /SKILL\.md:1 .*工具名随宿主变/
  assert.match(sk('通过 Task 工具并行派发审查子代理').join('\n'), tool)
  assert.match(sk('参照入口技能的 Task 派发模式').join('\n'), tool)
  assert.match(sk('| 整段后端模块实现 | Task → `backend-developer` |').join('\n'), tool)
  assert.match(sk('派发示例：\nTask(\n  description: "x"\n)').join('\n'), /SKILL\.md:2 .*工具名随宿主变/)
  assert.deepEqual(sk('var item = new DataSyncTask(id)'), [], 'DataSyncTask( 是业务代码，不是派子代理的工具')
  assert.deepEqual(sk('async Task<IActionResult> List() => Ok();'), [], 'C# 的 Task 类型不报')
  assert.deepEqual(sk('用派子代理（Claude Code 的 Task、ZCode 的 Agent）扫描'), [], '两种宿主各写一个的对照写法不报')
  assert.deepEqual(sk('点明工具时写「Claude Code 的 Task 工具、ZCode 的 Agent 工具」'), [], '同一行点了 Agent 的两种宿主对照不报')
  assert.match(sk('node ${CLAUDE_PLUGIN_ROOT}/skills/x/scripts/a.mjs').join('\n'), /SKILL\.md:1 .*CLAUDE_PLUGIN_ROOT/)
  assert.deepEqual(sk('node <技能目录>/scripts/a.mjs'), [])
  assert.match(sk('15. **冲突检测 + 确认后提交**：`svn commit -m "merge: 合并 回 main"`。').join('\n'), /SKILL\.md:1 .*svn commit -m/)
  assert.deepEqual(sk('本技能不执行 `svn commit`——提交交给 `tool-svn-release`'), [])
  assert.match(sk('也可以用 `tool-svn-release`：3. 执行 `svn commit -m "feat: x"`').join('\n'), /SKILL\.md:1 .*svn commit -m/, '同一行只提到 tool-svn-release 不算豁免')
  assert.deepEqual(sk('| 提交合并 / 改动 | `svn commit -m "..."` | 交给 `tool-svn-release`（计划 → 用户确认 → 执行） |'), [])
  assert.deepEqual(hostNeutralErrors({ 'plugins/thirdnet-fullstack/skills/tool-svn-release/SKILL.md': '`commit apply --yes`：执行 `svn commit -m "…"`' }), [], 'tool-svn-release 自己就是执行提交的技能')
  // 范围：agents/ 与技能的 references/ 在内；钩子提示词、清单 description 与仓库级文档不在内
  assert.equal(hostNeutralErrors({ 'plugins/thirdnet-fullstack/agents/backend-developer.md': '用 Task 工具派发' }).length, 1)
  assert.equal(hostNeutralErrors({ 'plugins/thirdnet-fullstack/skills/x/references/a.md': '推荐通过 Task 工具派发' }).length, 1)
  assert.deepEqual(hostNeutralErrors({ 'plugins/thirdnet-fullstack/hooks/hooks.json（Stop 提示词）': 'Task 工具 ${CLAUDE_PLUGIN_ROOT}', 'README.md': 'Task 工具' }), [])
})

test('篇幅预算：入口正文或参考文件超出预算即报并指出超了多少；换行按 LF 计；预算表里没有的技能、表里有而目录里没有的技能各有一种报法', () => {
  const tiny = SKILL_SIZE_BUDGET['tool-md-to-word']
  const doc = 'plugins/thirdnet-fullstack/skills/tool-md-to-word/SKILL.md'
  const x = n => 'x'.repeat(n)
  assert.deepEqual(skillSizeErrors({ [doc]: x(tiny.entry) }), [])
  assert.match(skillSizeErrors({ [doc]: x(tiny.entry + 1) })[0], /skills\/tool-md-to-word\/SKILL\.md 超出篇幅预算 1 字符（预算 \d+，现 \d+）.*确需增长时改 SKILL_SIZE_BUDGET/)
  // 一个 CRLF 算一个字符：原始长度 = 预算 + 1，按 LF 归一化后正好等于预算 → 不报；不归一化就会超 1 字符
  assert.deepEqual(skillSizeErrors({ [doc]: x(tiny.entry - 1) + '\r\n' }), [], '一个 CRLF 算一个字符')
  assert.match(skillSizeErrors({ [doc]: x(tiny.entry) + '\r\n' })[0], /超出篇幅预算 1 字符/)
  assert.match(skillSizeErrors({ [doc]: x(tiny.entry - 1), 'plugins/thirdnet-fullstack/skills/tool-md-to-word/references/a.md': 'abc' })[0], /skills\/tool-md-to-word\/references\/ 超出篇幅预算 3 字符/)
  assert.match(skillSizeErrors({ 'plugins/thirdnet-fullstack/skills/new-skill/SKILL.md': 'abc' })[0], /skills\/new-skill\/SKILL\.md 不在篇幅预算表里/)
  assert.deepEqual(skillSizeErrors({}), [], '没有技能文本时无从比较')
  // 预算表自洽：每个登记的技能各给一份刚好到预算的文本，不报；抽掉一个技能的入口就报「表里有、目录里没有」
  const full = {}
  for (const [skill, b] of Object.entries(SKILL_SIZE_BUDGET)) {
    full[`plugins/thirdnet-fullstack/skills/${skill}/SKILL.md`] = x(b.entry)
    if (b.refs > 0) full[`plugins/thirdnet-fullstack/skills/${skill}/references/a.md`] = x(b.refs)
  }
  assert.deepEqual(skillSizeErrors(full), [])
  assert.deepEqual(skillSizeBudgetStaleErrors(full), [])
  delete full['plugins/thirdnet-fullstack/skills/be-cache/SKILL.md']
  assert.deepEqual(skillSizeErrors(full), [], '少了入口正文的技能仍按它已有的文本比预算')
  assert.deepEqual(skillSizeBudgetStaleErrors(full), ['skills/be-cache/ 篇幅预算表里有它、技能目录里没有：技能改名或删除后同步删掉 SKILL_SIZE_BUDGET 的条目'])
  // 参考文件按目录归集：两份文件各占一半与一份文件占满等价
  assert.deepEqual(skillSizeErrors({ [doc]: x(tiny.entry - 1), 'plugins/thirdnet-fullstack/skills/be-api/references/a.md': x(10), 'plugins/thirdnet-fullstack/skills/be-api/references/nested/b.md': x(SKILL_SIZE_BUDGET['be-api'].refs - 10) }).filter(e => !e.includes('tool-md-to-word')), [])
})

test('环境信息（4.4.0 扩充项目名单）：原型示例用过的工程名、框架仓库名、SVN 业务目录与模板作者机器路径命中即报；端名、配置键与园区领域词不报', () => {
  const sk = text => envInfoErrors({ 'plugins/thirdnet-fullstack/skills/x/SKILL.md': text })
  const catches = text => sk(text).some(e => e.includes('SKILL.md:1') && e.includes('具体项目名、框架仓库名'))
  assert.ok(catches('多端工程如 protohub 另按端建子目录'))
  assert.ok(catches('事实源：框架仓 `ThirdNet.AI/backend/src/Admin/spec.md`'))
  assert.ok(catches('工作副本路径（如 `e:/SVN/future/Park`）'))
  assert.ok(catches('仓库路径如 `^/future/Park`'), '正文里多写成 ^/future/<项目>')
  assert.ok(catches('模板值是 ' + String.raw`e:\test\pic`))
  assert.ok(catches('按 SmartPark 的做法'))
  assert.deepEqual(sk('端：Manager / App / Cockpit / Third；配置键 Storage:EnterpriseRoot'), [])
  assert.deepEqual(sk('园区 Park Spec：ParkScene、park-scene.impl.ts'), [])
  assert.deepEqual(sk('SmartParking 是另一个词'), [])
  assert.deepEqual(sk('SVN 上的业务目录按项目约定'), [])
})

test('宿主中立与篇幅接入 check-layout：往技能里写回「Task 工具」、${CLAUDE_PLUGIN_ROOT}、svn commit -m 步骤，或把入口正文写长 → FAIL 宿主中立 / FAIL 篇幅 且退出码 1', (t) => {
  const dir = copyRepo(t)
  const skills = path.join(dir, 'plugins/thirdnet-fullstack/skills')
  fs.appendFileSync(path.join(skills, 'be-cache/SKILL.md'), '\n通过 Task 工具派发。\n')
  fs.appendFileSync(path.join(skills, 'be-dict/SKILL.md'), '\n```bash\nnode ${CLAUDE_PLUGIN_ROOT}/skills/be-dict/scripts/x.mjs\n```\n')
  fs.appendFileSync(path.join(skills, 'tool-prototype/SKILL.md'), '\n16. **提交**：`svn commit -m "merge: 回 main"`。\n')
  fs.appendFileSync(path.join(skills, 'be-job/SKILL.md'), `\n${'补'.repeat(200)}\n`)
  const r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 宿主中立: plugins\/thirdnet-fullstack\/skills\/be-cache\/SKILL\.md:\d+ .*工具名随宿主变/)
  assert.match(r.err, /FAIL 宿主中立: plugins\/thirdnet-fullstack\/skills\/be-dict\/SKILL\.md:\d+ .*CLAUDE_PLUGIN_ROOT/)
  assert.match(r.err, /FAIL 宿主中立: plugins\/thirdnet-fullstack\/skills\/tool-prototype\/SKILL\.md:\d+ .*svn commit -m/)
  assert.match(r.err, /FAIL 篇幅: skills\/be-job\/SKILL\.md 超出篇幅预算 \d+ 字符/)
  assert.equal(r.out.includes('OK   宿主中立'), false)
  assert.equal(r.out.includes('OK   篇幅'), false)
})

test('篇幅接入 check-layout：参考文件写长同样 FAIL；仓库不改时两组都 OK', (t) => {
  let dir = copyRepo(t)
  fs.appendFileSync(path.join(dir, 'plugins/thirdnet-fullstack/skills/tool-mcp/references/mcp-deep-dive.md'), '\n' + '补'.repeat(50) + '\n')
  let r = run(dir)
  assert.equal(r.status, 1, r.out + r.err)
  assert.match(r.err, /FAIL 篇幅: skills\/tool-mcp\/references\/ 超出篇幅预算 \d+ 字符/)
  assert.equal(r.out.includes('OK   篇幅'), false)
  r = run(copyRepo(t))
  assert.equal(r.status, 0, r.out + r.err)
  assert.match(r.out, /OK   宿主中立: /)
  assert.match(r.out, /OK   篇幅: 35 个技能/)
})

test('CHANGELOG 两节接入 check-layout：首个版本条目把「### 测试」「### 未验证」改了名 → FAIL 版本同步 且退出码 1；仓库不改时 OK', (t) => {
  const dir = copyRepo(t)
  const file = path.join(dir, 'plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md')
  // 只动首个版本条目里的两个小标题；旧版本条目原样保留，所以「两节写在旧条目里」不被误放行
  const src = fs.readFileSync(file, 'utf8')
  const m = /^## \d+\.\d+\.\d+ - \d{4}-\d{2}-\d{2}[ \t]*\r?$/m.exec(src)
  assert.ok(m, '副本的 CHANGELOG 里找不到版本标题')
  const rest = src.slice(m.index + m[0].length)
  const next = /^## /m.exec(rest)
  const entryEnd = next ? m.index + m[0].length + next.index : src.length
  const entry = src.slice(m.index + m[0].length, entryEnd)
  assert.match(entry, /^### 测试[ \t]*\r?$/m, '仓库里最新的版本条目应带「### 测试」')
  assert.match(entry, /^### 未验证[ \t]*\r?$/m, '仓库里最新的版本条目应带「### 未验证」')
  fs.writeFileSync(file, src.slice(0, m.index + m[0].length)
    + entry.replace(/^### 测试([ \t]*)\r?$/m, '### 测试记录$1').replace(/^### 未验证([ \t]*)\r?$/m, '### 未验证项$1')
    + src.slice(entryEnd))
  const bad = run(dir)
  assert.equal(bad.status, 1, bad.out + bad.err)
  assert.match(bad.err, /FAIL 版本同步: .*首个版本条目（[\d.]+）缺少「### 测试」一节/)
  assert.match(bad.err, /.*首个版本条目（[\d.]+）缺少「### 未验证」一节/)
  const ok = run(copyRepo(t))
  assert.equal(ok.status, 0, ok.out + ok.err)
  assert.doesNotMatch(ok.out + ok.err, /缺少「### (测试|未验证)」一节/)
})

test('仓库根 AGENTS.md 接入 check-layout：往里写一个私网地址 → FAIL 环境信息 且退出码 1；仓库不改时 OK', (t) => {
  // AGENTS.md 是 ZCode 等宿主读的项目指令，和 CLAUDE.md / README 一样属于对外口径：过期说法、单一出处、不写死、环境信息四组一并扫
  const dir = copyRepo(t)
  const file = path.join(dir, 'AGENTS.md')
  fs.appendFileSync(file, '\n部署机：192.168.1.5\n')
  const bad = run(dir)
  assert.equal(bad.status, 1, bad.out + bad.err)
  assert.match(bad.err, /FAIL 环境信息: [^\n]*AGENTS\.md/)
  const ok = run(copyRepo(t))
  assert.equal(ok.status, 0, ok.out + ok.err)
})

// ---- 金丝雀用例（4.5.1）：evals.json 里 canary: true 的用例结构 ----

const evalsPath = skill => `plugins/thirdnet-fullstack/skills/${skill}/evals/evals.json`
const canaryEval = (over = {}) => ({ id: 1, canary: true, kind: 'answer', prompt: '问', expected_output: '答', files: [], assertions: [{ type: 'contains', value: '甲' }, { type: 'judge', value: '判断点' }], ...over })

test('金丝雀用例（纯规则）：合法用例不报；kind / 断言类型 / phase / 夹具 / 判断点缺一样报一样；总数须在 8–12 条', () => {
  const eleven = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [evalsPath(`s${i}`), JSON.stringify({ skill_name: `s${i}`, evals: [canaryEval()] })]))
  assert.deepEqual(canaryCasesErrors(eleven), [])
  assert.equal(canaryCases(eleven).length, 11)
  // 只有 canary: true 的才算
  const plain = { [evalsPath('x')]: JSON.stringify({ evals: [{ id: 1, prompt: 'p', expected_output: 'e', files: [] }] }) }
  assert.deepEqual(canaryCasesErrors(plain), [])
  assert.equal(canaryCases(plain).length, 0)
  const one = (over, exists) => canaryCasesErrors({ ...eleven, [evalsPath('s0')]: JSON.stringify({ evals: [canaryEval(over)] }) }, exists)
  assert.match(one({ kind: '沙箱' }).join('\n'), /kind 须为 answer \/ sandbox \/ routing/)
  assert.match(one({ prompt: '' }).join('\n'), /须有 prompt 与 expected_output/)
  assert.match(one({ assertions: [] }).join('\n'), /须有逐条 assertions/)
  assert.match(one({ assertions: [{ type: '看情况' }] }).join('\n'), /断言类型「看情况」不认识/)
  assert.match(one({ assertions: [{ type: 'contains', value: 'a', phase: 3 }] }).join('\n'), /phase 须为 1 或 2/)
  assert.match(one({ assertions: [{ type: 'judge' }] }).join('\n'), /judge 断言须写明判断点/)
  assert.match(one({ kind: 'sandbox' }).join('\n'), /沙箱用例须有 setup\.fixture/)
  assert.match(one({ kind: 'sandbox', setup: { fixture: 'fixtures/S1' } }, () => false).join('\n'), /夹具目录.*fixtures\/S1 不存在/)
  assert.match(one({ kind: 'sandbox', setup: { fixture: 'fixtures/S1' }, files: [] }).join('\n'), /files 须登记夹具清单 fixtures\/S1\/manifest\.json/)
  assert.doesNotMatch(one({ kind: 'sandbox', setup: { fixture: 'fixtures/S1' }, files: ['fixtures/S1/manifest.json'] }).join('\n'), /金丝雀|夹具/)
  assert.match(one({ setup: { fixture: 'x' } }).join('\n'), /只有沙箱用例才有 setup/)
  const few = { [evalsPath('s0')]: JSON.stringify({ evals: [canaryEval()] }) }
  assert.match(canaryCasesErrors(few).join('\n'), /金丝雀用例共 1 条，须在 8–12 条/)
  assert.match(canaryCasesErrors({ [evalsPath('s0')]: '{ 不是 JSON' }).join('\n'), /不是合法 JSON/)
  // 类型表与脚本用同一份：脚本认识的断言类型都在这里登记
  for (const type of ['head', 'prop', 'no_secret_echo', 'judge']) assert.ok(CANARY_ASSERTION_TYPES.includes(type), type)
})

test('金丝雀用例接入 check-layout：把一条金丝雀用例的断言类型改成不认识的 → FAIL 金丝雀用例 且退出码 1；仓库不改时 OK', (t) => {
  const dir = copyRepo(t)
  const file = path.join(dir, evalsPath('be-auth'))
  const json = JSON.parse(fs.readFileSync(file, 'utf8'))
  const c = json.evals.find(e => e.canary === true)
  assert.ok(c, 'be-auth 的 evals 里应有金丝雀用例')
  c.assertions[0].type = '看情况'
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n')
  const bad = run(dir)
  assert.equal(bad.status, 1, bad.out + bad.err)
  assert.match(bad.err, /FAIL 金丝雀用例: [^\n]*断言类型「看情况」不认识/)
  const ok = run(copyRepo(t))
  assert.equal(ok.status, 0, ok.out + ok.err)
  assert.match(ok.out, /OK   金丝雀用例: \d+ 条/)
})
