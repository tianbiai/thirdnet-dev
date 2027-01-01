// 发版断言的纯规则（无副作用，可被 node:test import；check-layout.mjs 顶层直接执行，不能被 import）。
// 清单里对象形 source 的条目须是本仓库实际使用的两种形态之一：
//   { "source": "git-subdir", "url", "path", "ref" } —— 上游仓库的子目录（如 anthropics/skills、vuejs-ai/skills 的单个技能）
//   { "source": "url", "url", "ref" }                —— 整个仓库即一个插件（如 obra/superpowers）
// strict 是条目级字段（与 source 平级），若出现须为布尔。
// 返回 null 表示合法，否则返回中文原因。
const isText = v => typeof v === 'string' && v.trim() !== ''

function externalSourceError(entry) {
  const src = entry && entry.source
  if (!src || typeof src !== 'object' || Array.isArray(src)) return 'source 须为非空对象'
  if (src.source === 'git-subdir') {
    if (!isText(src.url)) return 'git-subdir 形态缺 url'
    if (!isText(src.path)) return 'git-subdir 形态缺 path'
  } else if (src.source === 'url') {
    if (!isText(src.url)) return 'url 形态缺 url'
  } else {
    return `source.source 应为 git-subdir 或 url，实际为 ${JSON.stringify(src.source)}`
  }
  if (!isText(src.ref)) return '缺 ref'
  if ('strict' in entry && typeof entry.strict !== 'boolean') return `strict 须为布尔，实际为 ${JSON.stringify(entry.strict)}`
  return null
}

export { externalSourceError }

// 自有技能计数：skills/ 下带 SKILL.md 的目录个数，须与各处文档里写的「N 个自有技能」一致。
// 新增 / 删除技能时要改六处文字，此前没有任何脚本校验，漏改不会报错。
//   SKILL_COUNT_PATTERNS：给定实际个数，返回该处文档必须出现的文本片段
//   skillCountErrors(actual, sources)：sources 是 { 位置: 文本 }；全部一致返回 []，否则返回每处的原因
const SKILL_COUNT_PATTERNS = {
  'plugin.json description': n => [`等 ${n} 个自有技能`],
  'marketplace 条目 description': n => [`等 ${n} 个自有技能`],
  '插件 README.md': n => [`技能清单（${n} 个自有`],
  '仓库根 README.md': n => [`自有技能 ${n} 个：`],
  '仓库根 CLAUDE.md': n => [`：${n} 个自有技能`, `# ${n} 个自有技能（`, `技能体系（${n} 个自有技能`],
  '全栈开发手册.md': n => [`插件内置 ${n} 个自有技能`, `插件内置 **${n} 个自有技能**`],
}

function skillCountErrors(actual, sources) {
  const errors = []
  for (const [where, fragmentsOf] of Object.entries(SKILL_COUNT_PATTERNS)) {
    const text = sources[where]
    if (typeof text !== 'string') { errors.push(`${where}: 读不到`); continue }
    const missing = fragmentsOf(actual).filter(fragment => !text.includes(fragment))
    if (missing.length > 0) errors.push(`${where}: 应含「${missing.join('」「')}」`)
  }
  // 根 README 的分类明细（8 后端 + 6 前端 + …）各项之和也要等于实际个数
  const breakdown = typeof sources['仓库根 README.md'] === 'string' && sources['仓库根 README.md'].match(/自有技能 (\d+) 个：([^\n]*)/)
  if (breakdown) {
    const parts = breakdown[2].split('+').map(part => part.trim()).filter(Boolean)
    const sum = parts.reduce((total, part) => total + (Number(/^(\d+)\s/.exec(part)?.[1]) || 0), 0)
    if (sum !== actual) errors.push(`仓库根 README.md: 分类明细「${breakdown[2].trim()}」之和为 ${sum}，应为 ${actual}`)
  }
  return errors
}

export { skillCountErrors }

// JSON 重复键：JSON.parse 对重复键只保留最后一个，写重的键既不报错也看不出来
// （marketplace 的 thirdnet-fullstack 条目里 category / strict 曾各重复过一次，没有任何断言拦住）。
// 不依赖解析器，自己做一遍词法扫描，返回同一对象里出现两次的键（带路径，如 plugins[].category）。
function duplicateJsonKeys(text) {
  if (typeof text !== 'string') return []
  const dups = []
  // 根帧 isObject=false、path=''；进入对象 / 数组时压栈，键的路径由父帧的 pendingPath 推出
  const root = () => ({ isObject: false, path: '', pendingPath: '', keys: new Set() })
  const stack = [root()]
  const top = () => stack[stack.length - 1]
  // 子值的路径：对象的属性取 pendingPath，数组的元素在父路径后加 []
  const childPath = array => {
    const p = top()
    if (p.isObject) return p.pendingPath === '' ? '' : `${p.pendingPath}${array ? '[]' : ''}`
    return p.path
  }
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== '"') { if (text[j] === '\\') j++; j++ }
      const raw = text.slice(i, j + 1)
      i = j + 1
      let k = i
      while (k < text.length && /\s/.test(text[k])) k++
      const frame = top()
      if (k < text.length && text[k] === ':' && frame.isObject) {
        // 是键：同一对象里第二次出现就记下来
        let key = raw
        try { key = JSON.parse(raw) } catch { /* 非法转义时按原文比较 */ }
        const fullPath = frame.path === '' ? key : `${frame.path}.${key}`
        if (frame.keys.has(key)) dups.push(fullPath)
        frame.keys.add(key)
        frame.pendingPath = fullPath
        i = k + 1
      } else {
        // 是值：清掉待定的键，后续嵌套不再挂在这个键下面
        frame.pendingPath = ''
      }
      continue
    }
    if (ch === '{' || ch === '[') {
      stack.push({ isObject: ch === '{', path: childPath(ch === '['), pendingPath: '', keys: new Set() })
    } else if (ch === '}' || ch === ']') {
      if (stack.length > 1) stack.pop()
    } else if (ch === ',') {
      top().pendingPath = ''
    }
    i++
  }
  return dups
}

export { duplicateJsonKeys }

// 技能入口的 frontmatter：name 须等于目录名（ZCode / Claude Code 按目录名登记技能，两边不一致时
// 钩子路由、Read 拦截名单与文档里的调用名都会对不上）。返回 null 表示一致，否则返回中文原因。
function frontmatterNameError(dirName, skillText) {
  const fm = typeof skillText === 'string' && skillText.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  const name = fm && fm[1].match(/^name:[ \t]*(\S+)[ \t]*$/m)
  if (!name) return 'frontmatter 里找不到 name'
  return name[1] === dirName ? null : `frontmatter name 为「${name[1]}」，目录名为「${dirName}」`
}

// frontmatter 的 metadata.version（本仓库约定写成带引号的字符串）；找不到返回 null
function frontmatterVersion(skillText) {
  const fm = typeof skillText === 'string' && skillText.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  const version = fm && fm[1].match(/version:[ \t]*"([^"]+)"/)
  return version ? version[1] : null
}

// frontmatter 顶层重复键：不同 YAML 解析器对重复键的处理不一致（报错或取最后一个），重复的 description
// 会让技能描述与发版断言看到的不是同一份；键名重复即报。返回 null 表示无重复。
function frontmatterDuplicateKeyError(skillText) {
  const fm = typeof skillText === 'string' && skillText.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!fm) return null
  const seen = new Set(), dups = []
  for (const line of fm[1].split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_-]+):/)
    if (!m) continue
    if (seen.has(m[1])) { if (!dups.includes(m[1])) dups.push(m[1]) } else seen.add(m[1])
  }
  return dups.length ? `frontmatter 键${dups.map(k => `「${k}」`).join('、')}重复` : null
}

export { frontmatterNameError, frontmatterVersion, frontmatterDuplicateKeyError }

// Markdown 里指向 .md 文件的相对链接（代码块围栏内不算）。只取 .md：文档模板里给生成文档用的占位写法
// （如 [截图](images/...)、[链接](url)）指的不是插件内的文件，不在检查范围内。
// 返回链接目标原文（含 #锚点），由调用方相对所在文件解析后判断目标是否存在。
function markdownDocLinks(text) {
  const out = []
  let fence = null
  const link = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
  for (const line of String(text).split(/\r?\n/)) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)
    if (mark) {
      const ch = mark[1][0]
      if (fence === null) fence = ch
      else if (fence === ch) fence = null
      continue
    }
    if (fence !== null) continue
    let m
    while ((m = link.exec(line)) !== null) {
      const target = m[1]
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target) || target.startsWith('#')) continue // 外部地址、页内锚点
      if (/\.md$/i.test(target.split('#')[0])) out.push(target)
    }
  }
  return out
}

export { markdownDocLinks }

// 仓库根 README 单独列出某个技能时写成「### <技能名> (vX.Y.Z)」，版本须等于该技能 frontmatter 的版本。
// versionsBySkill：{ 技能目录名: 版本 }；标题名不在其中的（不是技能）跳过。全部一致返回 []。
function readmeSkillVersionErrors(readmeText, versionsBySkill) {
  const errors = []
  const heading = /^#{2,4}[ \t]+([A-Za-z0-9_-]+)[ \t]+\(v([0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?)\)[ \t]*$/gm
  let m
  while ((m = heading.exec(String(readmeText))) !== null) {
    const actual = versionsBySkill[m[1]]
    if (actual == null) continue
    if (actual !== m[2]) errors.push(`仓库根 README.md: 「${m[0].trim()}」与技能 ${m[1]} 的版本 ${actual} 不一致`)
  }
  return errors
}

export { readmeSkillVersionErrors }

// 版本引用的格式断言：只查「README 里出现过这个版本号」太松——旧版本号留在别的句子里也算通过。
//   插件 README：  「- **版本**：X.Y.Z（目录清单 `thirdnet-plugins` vA.B.C）」——插件版本与 marketplace 顶层 metadata.version 各占一位
//   仓库根 README：marketplace.json 一行的「(vA.B.C)」、thirdnet-fullstack/ 一行的「（vX.Y.Z）」
// versionRefErrors({ pluginReadme, rootReadme }, { plugin, marketplace })：全部一致返回 []，否则返回每处的原因。
function versionRefErrors(docs, versions) {
  const errors = []
  const pluginReadme = String(docs?.pluginReadme ?? '')
  const rootReadme = String(docs?.rootReadme ?? '')
  const semver = '(\\d+\\.\\d+\\.\\d+)'
  const expected = '- **版本**：X.Y.Z（目录清单 `thirdnet-plugins` vA.B.C）'
  const pluginLine = pluginReadme.match(/^- \*\*版本\*\*：[^\n]*/m)
  if (!pluginLine) {
    errors.push(`插件 README.md: 找不到「${expected}」版本行`)
  } else {
    const m = new RegExp(`^- \\*\\*版本\\*\\*：${semver}（目录清单 \`thirdnet-plugins\` v${semver}）[ \\t]*$`).exec(pluginLine[0])
    if (!m) errors.push(`插件 README.md: 版本行格式应为「${expected}」，实际为「${pluginLine[0].trim()}」`)
    else {
      if (m[1] !== versions.plugin) errors.push(`插件 README.md: 版本行为 ${m[1]}，plugin.json 为 ${versions.plugin}`)
      if (m[2] !== versions.marketplace) errors.push(`插件 README.md: 版本行引用的目录清单为 v${m[2]}，marketplace 顶层 metadata.version 为 ${versions.marketplace}`)
    }
  }
  const rootMarketplace = rootReadme.match(new RegExp(`^[^\\n]*marketplace\\.json[^\\n]*\\(v${semver}\\)[^\\n]*$`, 'm'))
  if (!rootMarketplace) errors.push('仓库根 README.md: 找不到 marketplace.json 一行的「(vA.B.C)」')
  else if (rootMarketplace[1] !== versions.marketplace) errors.push(`仓库根 README.md: marketplace.json 一行写的是 (v${rootMarketplace[1]})，marketplace 顶层 metadata.version 为 ${versions.marketplace}`)
  const rootPlugin = rootReadme.match(new RegExp(`^[^\\n]*thirdnet-fullstack/[^\\n]*（v${semver}）[^\\n]*$`, 'm'))
  if (!rootPlugin) errors.push('仓库根 README.md: 找不到 thirdnet-fullstack/ 一行的「（vX.Y.Z）」')
  else if (rootPlugin[1] !== versions.plugin) errors.push(`仓库根 README.md: thirdnet-fullstack/ 一行写的是（v${rootPlugin[1]}），plugin.json 为 ${versions.plugin}`)
  return errors
}

export { versionRefErrors }

// CHANGELOG 的版本标题：首个标题须等于 plugin.json 的版本（发版只改了一边时拦住），同一版本不得有两个标题
// （2.20.0 曾分两段各带一个标题记了两次）。changelogVersionErrors(text, pluginVersion)：无问题返回 []。
function changelogVersionErrors(changelogText, pluginVersion) {
  const errors = []
  const headings = [...String(changelogText ?? '').matchAll(/^## (\d+\.\d+\.\d+) - \d{4}-\d{2}-\d{2}[ \t]*\r?$/gm)].map(m => m[1])
  if (headings.length === 0) return ['CHANGELOG.md: 找不到「## X.Y.Z - YYYY-MM-DD」形式的版本标题']
  if (headings[0] !== pluginVersion) errors.push(`CHANGELOG.md: 首个版本标题为 ${headings[0]}，plugin.json 为 ${pluginVersion}`)
  const seen = new Set()
  for (const v of headings) {
    if (seen.has(v)) errors.push(`CHANGELOG.md: 版本标题 ${v} 出现了不止一次`)
    seen.add(v)
  }
  return errors
}

export { changelogVersionErrors }

// CHANGELOG 首个版本条目必须带「### 测试」与「### 未验证」两节（4.4.1 起）：只记改了什么、不记测过什么与什么没验证，
// 事后读变更记录答不出「这一版验证到哪一步」。没有未验证项就写「无」，小节不能省；小节名固定，写成「### 测试记录」这类变体同样算缺。
// changelogSectionsErrors(changelogText)：只看首个「## X.Y.Z - YYYY-MM-DD」条目（到下一个 ## 标题为止）；
// 找不到版本标题时不在这里报（由 changelogVersionErrors 报）。
function changelogSectionsErrors(changelogText) {
  const text = String(changelogText ?? '').replace(/\r\n?/g, '\n')
  const m = /^## (\d+\.\d+\.\d+) - \d{4}-\d{2}-\d{2}[ \t]*$/m.exec(text)
  if (!m) return []
  const rest = text.slice(m.index + m[0].length)
  const next = /^## /m.exec(rest)
  const entry = next ? rest.slice(0, next.index) : rest
  const errors = []
  if (!/^### 测试[ \t]*$/m.test(entry)) errors.push(`CHANGELOG.md: 首个版本条目（${m[1]}）缺少「### 测试」一节：写明做了哪些验证（命令与结果）；没做的写明原因`)
  if (!/^### 未验证[ \t]*$/m.test(entry)) errors.push(`CHANGELOG.md: 首个版本条目（${m[1]}）缺少「### 未验证」一节：没验证到的逐条写清；没有就写「无」`)
  return errors
}

export { changelogSectionsErrors }

// ---- 金丝雀用例（4.5.1）----
// 技能改完后要跑的行为回归只留一小套「金丝雀」，登记在各技能 evals/evals.json 里 canary: true 的用例上：
// 期望拆成逐条断言（assertions）——机械的由 scripts/skill-canary.mjs 核对，判断类的交给独立评审（judge）。
// 这里只管结构：evals.json 是合法 JSON、字段齐、断言类型认识（与脚本共用下面这张表）、沙箱用例的夹具在位、总数保持小套。
// sources 是 { 路径: 文本 }，只看 plugins/<插件>/skills/<技能>/evals/evals.json；exists 用来查夹具目录。
const CANARY_KINDS = ['answer', 'sandbox', 'routing']
const CANARY_ASSERTION_TYPES = [
  'contains', 'not_contains', 'regex', 'not_regex',                                        // 看执行记录（run.md）的文本
  'head', 'log', 'log_count', 'exists', 'not_exists', 'ls', 'copy_from', 'same_copy', 'rev_paths', 'cat',  // 查版本库
  'prop', 'wc_status', 'unchanged', 'trunk_url',                                            // 查工作副本
  'no_secret_echo', 'cmd', 'workdir_empty',                                                 // 密钥值不回显；在沙箱里跑一条命令；问答类没落盘文件
  'judge',                                                                                  // 交给独立评审的判断点
]
const CANARY_TOTAL = [8, 12]

function canaryCases(sources) {
  const out = []
  for (const [rel, text] of Object.entries(sources || {})) {
    const m = /^plugins\/[^/]+\/skills\/([^/]+)\/evals\/evals\.json$/.exec(rel)
    if (!m) continue
    let json
    try { json = JSON.parse(text) } catch { continue }
    const evals = Array.isArray(json.evals) ? json.evals : []
    evals.forEach((c, i) => { if (c && c.canary === true) out.push({ skill: m[1], rel, id: c.id ?? i + 1, case: c }) })
  }
  return out
}

function canaryCasesErrors(sources, exists = () => true) {
  const errors = []
  const parsed = {}
  for (const [rel, text] of Object.entries(sources || {})) {
    if (!/^plugins\/[^/]+\/skills\/[^/]+\/evals\/evals\.json$/.test(rel)) continue
    // 先验 JSON 合法性；通过的原文本再交给 canaryCases（它自己解析）
    try { JSON.parse(text); parsed[rel] = text } catch (e) { errors.push(`${rel}: 不是合法 JSON（${e.message}）`) }
  }
  const cases = canaryCases(parsed)
  for (const { skill, rel, id, case: c } of cases) {
    const at = `${rel} 第 ${id} 条`
    if (!CANARY_KINDS.includes(c.kind)) errors.push(`${at}：金丝雀用例的 kind 须为 ${CANARY_KINDS.join(' / ')}`)
    if (!isText(c.prompt) || !isText(c.expected_output)) errors.push(`${at}：金丝雀用例须有 prompt 与 expected_output`)
    const assertions = Array.isArray(c.assertions) ? c.assertions : []
    if (assertions.length === 0) errors.push(`${at}：金丝雀用例须有逐条 assertions`)
    for (const a of assertions) {
      if (!a || !CANARY_ASSERTION_TYPES.includes(a.type)) {
        errors.push(`${at}：断言类型「${a && a.type}」不认识（可用：${CANARY_ASSERTION_TYPES.join('、')}）`)
        continue
      }
      if (a.phase !== undefined && a.phase !== 1 && a.phase !== 2) errors.push(`${at}：断言 ${a.type} 的 phase 须为 1 或 2`)
      if (a.type === 'judge' && !isText(a.value)) errors.push(`${at}：judge 断言须写明判断点`)
    }
    const fixture = c.setup && c.setup.fixture
    if (c.kind === 'sandbox') {
      if (!isText(fixture)) errors.push(`${at}：沙箱用例须有 setup.fixture（相对 evals/ 的夹具目录）`)
      else {
        const base = `${rel.slice(0, rel.lastIndexOf('/skills/'))}/skills/${skill}/evals/${fixture}`
        if (!exists(`${base}/manifest.json`)) errors.push(`${at}：夹具目录 ${base} 不存在（或缺 manifest.json）`)
        if (!(Array.isArray(c.files) && c.files.includes(`${fixture}/manifest.json`))) errors.push(`${at}：沙箱用例的 files 须登记夹具清单 ${fixture}/manifest.json`)
      }
    } else if (c.setup) errors.push(`${at}：只有沙箱用例才有 setup`)
  }
  if (cases.length > 0 && (cases.length < CANARY_TOTAL[0] || cases.length > CANARY_TOTAL[1])) {
    errors.push(`金丝雀用例共 ${cases.length} 条，须在 ${CANARY_TOTAL[0]}–${CANARY_TOTAL[1]} 条：这是每次发版前全量跑的小套，要加就先把别的降成普通用例（去掉 canary）`)
  }
  return errors
}

export { canaryCases, canaryCasesErrors, CANARY_ASSERTION_TYPES, CANARY_KINDS }

// 过期说法：框架 / 模板侧已经改掉、技能里却容易照旧口径再写回去的地方（3.5.1 整体审查修过一批，
// 根因都是同一事实在多个技能里各写一份，框架改了插件没跟上）。每条规则给三样：
//   hit    命中正则（行内出现即命中）
//   exempt 豁免正则（同一行出现即不算——写明否定的句子可以提旧说法）；null 表示没有豁免
//   exemptBefore  true 时豁免词须出现在命中之前（默认整行任一位置都算）：豁免词跟在命中后面的，
//                 可能只是句子的另一半（「任意 前缀均可；旧前缀已失效」——整句仍是错口径）
//   why    报出的原因（写清现行口径，改的人不用再翻别处）
// staleClaimErrors(sources)：sources 是 { 路径: 文本 }，逐行判断，返回「路径:行号 原因」。
const NOT_ISO = /不是|非(?=\s*ISO)|没有|不带|不含|不用|不要|不使用|禁止|而非/
// 「独立脚手架」豁免：tool-digital-twin 的独立工程是单一 tsconfig，那里的 vue-tsc --noEmit 是有效的
const NOT_WEB_TYPECHECK = /不是|空跑|不适用|只适用|无效|失效|不要|禁止|而非|没有|不会|不对|小程序|minigram|uni-?app|mp-weixin|独立脚手架/
// 4.0.0 改名的 23 个旧技能名 → 新名（入口 thirdnet-fullstack 没改名，不在其中）。旧名不再保留别名，
// 按旧名调用会失败；技能、子代理、钩子提示词与文档里再写旧名，就是把人往不存在的技能上引
const OLD_SKILL_NAMES = {
  'backend-workflow': 'flow-backend', 'frontend-workflow': 'flow-frontend', 'net-microservice-generator': 'flow-scaffold',
  'admin-template-setup': 'fe-admin', 'uniapp-template-setup': 'fe-miniapp', 'net-api-developer': 'be-api',
  'net-efcore-developer': 'be-data', 'net-auth': 'be-auth', 'net-cache-use': 'be-cache', 'net-background-job': 'be-job',
  'net-enum-dict': 'be-dict', 'api-typescript-spec': 'fe-api', 'vue-enum-dict': 'fe-dict', 'design-apple': 'fe-style',
  'fullstack-review': 'flow-review', 'e2e-testing': 'flow-test', 'thirdnet-doc-generator': 'flow-deliver',
  'thirdnet-template-upgrade': 'tool-upgrade', 'proto-workflow': 'tool-prototype', 'thirdnet-mcp-setup': 'tool-mcp',
  'token-usage-analysis': 'tool-token-usage', 'md-to-word': 'tool-md-to-word', 'thirdnet-digital-twin': 'tool-digital-twin',
}
// 《全栈开发手册》「更新日志」这类表格里以日期开头的行是历史记录：按日期豁免
const DATED_ROW = /^\s*\|\s*\d{4}-\d{2}-\d{2}\s*\|/
// 历史记录行的另一种形态：日期在第二格（新人手册的「版本与更新记录」「适用版本」表，第一格是手册版本或订正名）
const HISTORY_ROW = /^\s*\|(?:[^|\n]*\|)?\s*\d{4}-\d{2}-\d{2}/
// 4.3.0「IP 黑名单」规则的两个构件：话题词与旧短语。旧短语用拼接写法——它们是发版验收要清零的旧口径，
// 规则文件与测试夹具里都不留连写的字面量（验收的 grep 连脚本一起扫）
const IP_BLACKLIST_TOPIC = '(?:BlackIpMiddleware|IP\\s*黑名单)'
const IP_BLACKLIST_STALE = '(?:需显式接入中间' + '件管道|未自动' + '挂载)'
const STALE_CLAIM_RULES = [
  { hit: /INSERT\s+INTO\s+admin\.t_sys_menu/i, exempt: null,
    why: '菜单是代码定义（Data/MenuSync.cs 的 BuildDefinitions，启动自动对账入库），不手写 INSERT INTO admin.t_sys_menu' },
  { hit: /菜单.*数据配置|数据配置.*菜单/, exempt: null,
    why: '菜单是代码定义（MenuSync.BuildDefinitions），不是「数据配置」' },
  { hit: /ISO\s?8601/, exempt: NOT_ISO,
    why: '后端日期时间序列化为本地时间 yyyy-MM-dd HH:mm:ss，不是 ISO 8601（要提 ISO 8601 须在同一行写明否定）' },
  { hit: /vue-tsc\s+--noEmit/, exempt: NOT_WEB_TYPECHECK,
    why: 'Web 工程的 tsconfig 是方案式，vue-tsc --noEmit 是空跑：类型检查用 npm run type-check（vue-tsc -b），--noEmit 只适用于小程序工程' },
  { hit: /VITE_API_TARGET\s*\|\|\s*['"`]__API_PROXY_TARGET__['"`]/, exempt: null,
    why: '--api-target 的占位符在 override 的 .env 里（脚手架 0.0.44 起），vite.config.ts 读 env.VITE_API_TARGET、不含占位符' },
  { hit: /Services\/\{Endpoint\}\//, exempt: null,
    why: 'Service 按业务域归档到 Services/{Domain}/、类名带端段，不按端分目录' },
  { hit: /项目根[^，。；、\n]{0,12}?有\s*`?e2e\/|根目录有\s*`?e2e\/|项目根[^，。；、\n]{0,12}?e2e\/\s*目录/,
    exempt: /解决方案根|不是项目根|不在\s*\**项目根/,
    why: '测试底座 e2e/ 在 Admin 解决方案根（.slnx 所在目录），不在项目根（用本插件建项的嵌套布局）' },
  // 「项目有 / 项目自带 e2e/」不写位置同样会被当成在项目最外层（3.7.3）：同一行写了「解决方案根」才算
  { hit: /项目\s*(?:自|里|内)?\s*的?\s*(?:有|带)\s*(?:测试底座\s*)?`?e2e\//,
    exempt: /解决方案根|不是项目根|不在\s*\**项目根/,
    why: '测试底座 e2e/ 在 Admin 解决方案根（backend/{ProjectName}.Admin/）：写「项目有 / 项目自带 e2e/」须在同一行写明位置' },
  { hit: /指路|登记前端工程位置|\.\.\/\.\.\/frontend\/(web|minigram)|用\s*`?webDir`?[^\n]{0,30}指向前端/,
    exempt: /0\.0\.72|0\.0\.71\s*(及更早|才|需要)|仅 0\.0\.71|更早|旧模板/,
    why: '测试底座从 Admin 模板 0.0.72 起自动识别嵌套布局（两层内扫不到时回退上两级 frontend/），建项不再写 e2e/target.json——只有 0.0.71 及更早的模板才需要；提「target.json 指路」必须带版本限定' },
  { hit: /e2e-test-generator|test-automation/, exempt: /^\s*\|\s*\d{4}-\d{2}-\d{2}\s*\|/,
    why: '测试技能 3.6.0 合并为 e2e-testing、4.0.0 改名为 flow-test：不要再写旧技能名 test-automation / e2e-test-generator / e2e-testing（更新日志的历史行除外）' },
  // 小程序用例的现行口径（3.7.0）：运行时可选（微信开发者工具为默认、产品的最终形态；H5 为界面演示），
  // 一套用例两个运行时，跑哪端由底座决定——「只跑 H5」「微信运行时自动化不做」是 12-02 被改判的旧口径
  { hit: /小程序(用例|界面用例)[^\n。]{0,12}(只|仅)?跑(在)?\s*H5|微信运行时自动化\s*(不做|不采用)/, exempt: /CHANGELOG|原口径|改判|历史/,
    why: '小程序用例的运行时可选，默认微信（3.7.0 起，H5 只作界面演示）：不要再写「小程序用例只跑 H5」的旧口径；提旧说法须在同一行写明是历史口径或已改判' },
  // 外部技能的调用名（3.7.1）：只认「裸名或其所属插件的 `插件名:技能名` 前缀名」，`thirdnet-fullstack:` 旧前缀已失效——
  // 「任意 `插件名:` 前缀均可」会让代理按可用技能列表里没有的调用名去调，Skill 调用直接失败
  // 豁免词须在命中之前：跟在后面的「旧 / 失效」往往只是句子的另一半（「任意 前缀均可；旧前缀已失效」整句仍是错口径）
  { hit: /任意\s*`?插件名:`?\s*前缀/, exempt: /不要|禁止|不再|删掉|删去|旧|失效|历史|改判|原口径|CHANGELOG/, exemptBefore: true,
    why: '外部技能的调用名是「裸名或其所属插件的 `插件名:技能名` 前缀名」（入口技能「技能加载纪律」、hooks/skill-gate.mjs）；`thirdnet-fullstack:` 旧前缀已失效——不要再写「任意 `插件名:` 前缀均可」' },
  // 详情接口的返回类型（3.7.1）：前端 `{Entity}Detail` ↔ 后端 `{Entity}Detail{Endpoint}Map`；写「返回 Item」会让前端契约少一个类型
  { hit: /get\w*Detail\(\)[^\n。]{0,10}返回\s*`?(?:\{Entity\})?Item\b/, exempt: /CHANGELOG|原口径|改判|历史|已改|不再|不要|禁止/,
    why: '详情接口的返回类型是 `{Entity}Detail`（前端）↔ `{Entity}Detail{Endpoint}Map`（后端），不是 `{Entity}Item`（3.7.1 起）；不要再写「getXxxDetail() 返回 Item」' },
  // ---- 3.7.3：对照框架仓源码整体审核后加的四条 ----
  // 小程序 web-view 取址：域名白名单已删除，改为 ?app_id= 反查（fe-miniapp）
  { hit: /webviewAllowlist|isAllowedWebUrl/, exempt: /已删除|已随白名单删除|无\s*`?webviewAllowlist|不要|禁止|不再|原口径|历史口径|旧口径|CHANGELOG/,
    why: '小程序 web-view 没有域名白名单：`config/webviewAllowlist.ts` 与 `isAllowedWebUrl` 已随白名单删除，取址是 `?app_id=` 经 `utils/appJump.ts` 的 `resolveWebviewUrl(apps, appId)` 反查（只放行 https）' },
  // Admin 模板的 Mock 开关是 @/config 导出的常量，框架仓里没有 isMockEnabled
  { hit: /isMockEnabled/, exempt: /不要|禁止|不再|已删|已改|改名|原口径|历史口径|旧口径|CHANGELOG/,
    why: 'Admin 模板的 Mock 开关是 `@/config` 导出的常量 `MOCK_ENABLED`，框架里没有 `isMockEnabled`——条件渲染写 `v-if="MOCK_ENABLED"`' },
  // e2e 骨架的请求写法：ThirdNet 端点只有 GET / POST，删除与状态变更也是 POST（flow-test）
  { hit: /request\.(?:delete|put)\(/, exempt: /不要|禁止|不再|原口径|历史口径|旧口径|CHANGELOG/,
    why: 'ThirdNet 端点只有 GET / POST（删除、状态变更也是 POST），e2e 骨架没有 `request.delete` / `request.put`——用 `adminApi.postRaw(url, body)`' },
  // SVN 不读 .gitignore（4.0.0 二次评审）：SVN 工程要设 svn:global-ignores / svn:ignore
  { hit: /SVN\s*提交[^\n。]{0,16}按\s*`?\.gitignore`?/, exempt: /不读|不按|不会按/,
    why: 'SVN 不读 .gitignore：git 工程用 .gitignore，SVN 工程设 svn:global-ignores / svn:ignore（flow-scaffold「忽略规则」）' },
  // ---- 4.0.0 三次评审：对照框架仓 feature/rbac-e2e-coverage 分支（2026-12-21 已合入 main，授权模型那一批变更随 WebAPI 0.0.41 / Admin 模板 0.0.81 / Service 模板 0.0.67 发布）加的四条 ----
  // 授权模型重构后的旧说法。豁免词：写明「已停收 / 已删除 / 不再 / 旧口径」或带「及更早」版本限定的行可以提旧说法——
  // 手册要交代升级前后两版各自的行为，这类行是合法的；只拦把旧说法当现行口径写回去的行
  { hit: /X-API-Key/i,
    exempt: /已停收|停收|已删除|不再|旧口径|历史口径|0\.0\.(?:39|78|65)\s*(?:及更早|及以前)|≤\s*0\.0\.(?:39|78|65)|(?:不要|不要用|不用|禁止|别再|不得|无需|不必|别用|仍在用|还在用|还在发|替代(?![成为])|替换(?![成为])|取代)[^\n，。；]{0,3}`?\[?X-API-Key|X-API-Key[^\n，。；]{0,8}(?:不要|不用|禁止|别再|不得|改成|改为|换成|换为|已改|已迁移)/i,
    why: 'API Key 从 WebAPI 0.0.41 起走 Authorization: Bearer sk-…，X-API-Key 请求头已停收（be-auth「API Key 认证」）；提旧请求头须在同一行写明已停收、旧客户端/迁移语境或带版本限定（0.0.39 / 0.0.78 / 0.0.65 及更早）' },
  { hit: /ManagerUserTypeGuard|AllowMiniAppUser|EnableUserTypeGuard|InvalidUserTypeErrorCode|InvalidUserTypeMessage/,
    exempt: /已删除|已随[^。；\n]{0,12}删除|不再|旧口径|历史口径|0\.0\.(?:39|78|65)\s*(?:及更早|及以前)|≤\s*0\.0\.(?:39|78|65)|(?:不要|不要用|不用|禁止|别再|不得|无需|不必|别用|仍在用|还在用|还在发|替代(?![成为])|替换(?![成为])|取代)[^\n，。；]{0,3}`?\[?(?:ManagerUserTypeGuard|AllowMiniAppUser|EnableUserTypeGuard|InvalidUserTypeErrorCode|InvalidUserTypeMessage)|(?:ManagerUserTypeGuard|AllowMiniAppUser|EnableUserTypeGuard|InvalidUserTypeErrorCode|InvalidUserTypeMessage)[^\n，。；]{0,8}(?:不要|不用|禁止|别再|不得|去掉|移除|清理|残留|改成|改为|换成|换为|已改|已迁移)/,
    why: '终端守卫 ManagerUserTypeGuardAttribute 与放行标记 [AllowMiniAppUser] 已删除（WebAPI 0.0.41 起）：终端隔离由 AdminControllerBase 上的 ManagerUser 策略表达，ThirdNetGuard 节只剩密码守卫三项（be-auth「App 用户认证体系」「需改密令牌服务端强制」）；提旧守卫须写明已删除或带版本限定（0.0.39 / 0.0.78 / 0.0.65 及更早）' },
  { hit: /不调 Admin 的 InitializeFunctionTableAsync|Service[^\n。；]{0,30}(?<!不)只调\s*`?InitializeDatabasesAsync/,
    exempt: /0\.0\.65\s*(?:及更早|及以前)|≤\s*0\.0\.65|不再|已改|不只|不是只|并非只/,
    why: 'Service 的 Program.cs 从 Service 模板 0.0.67 起也调三项启动同步（InitializeFunctionTableAsync / InitializePermissionCatalogTableAsync / InitializeScopeCatalogTableAsync，按服务域分区）；只有 0.0.65 及更早才只迁移（framework-guide service-template「Program.cs」）' },
  // 模板版本的查看命令（2026-12-20 实测）：dotnet new list 不带版本，本机装了哪版模板要用不带参数的 dotnet new uninstall 看
  { hit: /版本[^\n]*dotnet new list|dotnet new list[^\n]*版本/,
    exempt: /不显示版本|不带版本|没有版本|不列出?版本|看不到版本|不包含版本|不含版本|只列模板名|只显示模板名|只确认模板|(?:不用|不要用|别用|别拿|不能|无法|不可)[^\n，。；]{0,4}dotnet new list/,
    why: 'dotnet new list 只列模板名、短名、语言与标记，不带版本：本机装了哪版模板用不带参数的 dotnet new uninstall 看（flow-scaffold「模板安装」、framework-guide「包版本从哪里看」）' },
  // ---- 4.0.0 四次评审：改了一处、漏了同一事实在别处的出处，补三条 ----
  // 全局守卫只剩需改密令牌一项：拒收小程序令牌的守卫随 WebAPI 0.0.41 删除后，不再有「两个守卫」
  { hit: /两个(?:全局)?守卫/,
    exempt: /0\.0\.39|及更早|已删除/,
    why: '框架全局守卫只有 PasswordChangeRequiredAttribute 一项（WebAPI 0.0.41 起），拒收小程序令牌的 ManagerUserTypeGuardAttribute 已删除（be-auth「需改密令牌服务端强制」、framework-guide backend-framework「过滤器」）；提「两个守卫」须带版本限定（0.0.39 及更早）或写明已删除' },
  // IAccountTokenTimeCache 的框架默认实现恒返回未命中，不是内存实现（Admin / Service 都换成 TokenCache）
  { hit: /DefaultAccountTokenTimeCache[^\n]{0,16}内存实现|内存实现[^\n]{0,16}DefaultAccountTokenTimeCache/,
    exempt: null,
    why: '框架默认的 DefaultAccountTokenTimeCache 恒返回未命中（失效检查永不命中），不是内存实现；Admin 与 Service 都经 AddAdminCacheServices() 换成 TokenCache（framework-guide backend-framework「可复用扩展点」）' },
  // JwtOptions.type 没有读取点：签名算法由模板固定按国密注册，不读这个键
  { hit: /`type`[^\n]{0,8}\|[^\n]{0,6}(?:密钥|加密算法)类型/,
    exempt: null,
    why: 'JwtOptions.type 没有读取点、不参与签名算法选择：模板固定按国密注册签名器（AddThirdNetJwt(config, CryptoStandard.NationalStandard)，framework-guide admin-template 的 JwtOptions 行）' },
  // ---- 4.0.0 框架合入 main 后的复核：校准分支已删除、测试底座规模已变，补三条；4.2.1 把「0.0.79 不得写成起」扩成空号规则 ----
  // 框架仓 2026-12-23 发版把有变更的包在准备过的版本号上各加一位：WebAPI 0.0.41 / Admin 模板 0.0.81 / Service 模板 0.0.67 /
  // create-thirdnet-admin 0.0.51；准备过、没有推送的 0.0.40 / 0.0.79 / 0.0.80 / 0.0.66 / 0.0.50 在服务器上不存在（空号）——
  // 「X 起」「X 的底座」写发布号。豁免：同一行写明「空号 / 未发布 / 没推送」；带「→」的基线迁移历史行直接用前瞻排除在命中之外，
  // 不靠整行豁免（整行豁免会把「……0.0.79 → 0.0.80）；Admin 模板 0.0.79 起……」这样的错口径一起放过）；
  // 表格前两格是日期的历史行（更新日志、手册的版本记录与适用版本表）可以照实记当时的基线
  { hit: /(?:Admin 模板|WebAPI|Service 模板)\s*`?0\.0\.(?:79|80|40|66)(?!\s*→)|create-thirdnet-admin`?\s*0\.0\.50(?!\s*→)/,
    exempt: new RegExp('空号|未发布|没发布|没有发布|从未发布|没有推送|没推送|' + HISTORY_ROW.source),
    why: '框架仓 2026-12-23 发版：WebAPI 0.0.41 / Admin 模板 0.0.81 / Service 模板 0.0.67 / create-thirdnet-admin 0.0.51；0.0.40 / 0.0.79 / 0.0.80 / 0.0.66 / 0.0.50 从未发布（空号），「X 起」「X 的底座」写发布号，提空号须在同一行写明「空号 / 未发布」' },
  // 校准基线是框架仓 main：feature/rbac-e2e-coverage 已于 2026-12-21 合入并删除，不再有「按这个分支校准」
  { hit: /feature\/rbac-e2e-coverage/,
    exempt: /合入|已删除/,
    why: '校准基线是框架仓 main（feature/rbac-e2e-coverage 已于 2026-12-21 合入并删除）：不要再写「按这个分支校准」' },
  // 测试底座的规模与耗时随模板版本变（现行数字只在 flow-test/references/ts-test-index.md 的快照里）。豁免词须在命中之前；
  // 「6~8 分钟」的波浪号两侧空格可有可无、半角全角都算（全栈开发手册写 6~8，新人手册写 6～8——只认带空格的写法时两处都漏网）；
  // 500 / 506 / 666 / 660 条与 6 ~ 8 分钟是历史口径；现行数字的写死由下面「不写死」规则组拦（那里允许快照文件）
  { hit: /500 条上下|约 500 条|506 条|6\s*[~～]\s*8\s*分钟|666 条|约 660 条|660 多条/,
    exempt: new RegExp('0\\.0\\.7\\d|及更早|' + HISTORY_ROW.source),
    exemptBefore: true,
    why: '测试底座的规模与耗时随模板版本变（现行数字见 flow-test/references/ts-test-index.md 的快照）：旧的 500 / 506 / 666 / 660 条与 6 ~ 8 分钟不要再写' },
  // ---- 4.3.0：对照框架仓 main 的校准——IP 黑名单由框架自动挂载、Mock 剥离插件的导入解析变了 ----
  // IP 黑名单：UseThirdNetMvc 自动挂 BlackIpMiddleware（WebAPI 0.0.41 起，IpBlackList:Enabled 默认 true），项目里不要再手动接。
  // 命中落在「要显式接入」那半句上（前后 80 字内出现 BlackIpMiddleware / IP 黑名单），豁免词须在命中之前——
  // 两个旧短语用拼接写法：它们正是发版验收要清零的旧口径，规则文件里不留连写的字面量
  { hit: new RegExp(`(?<=${IP_BLACKLIST_TOPIC}[^\\n]{0,80})${IP_BLACKLIST_STALE}|${IP_BLACKLIST_STALE}(?=[^\\n]{0,80}${IP_BLACKLIST_TOPIC})`),
    exempt: /及更早|此前|旧口径|历史口径|原口径|已改|不再|不要/,
    exemptBefore: true,
    why: 'IP 黑名单由 UseThirdNetMvc 自动挂载（WebAPI 0.0.41 起：BlackIpMiddleware 排在 ForwardedHeaders 之后、RateLimiter 之前，IpBlackList:Enabled 默认 true），项目里不要手动再接；「要显式开启 / 接入」是 WebAPI 0.0.39 及更早的旧口径（默认关闭、要显式开启的是限流）' },
  // Mock 剥离插件的导入解析（create-thirdnet-admin 0.0.52 起）：候选扩展名按 Vite 的顺序 .mjs / .js / .mts / .ts / .jsx / .tsx，
  // 再试目录下的 index.*；读不到原文件即构建失败（[mock-data-strip] 开头的错误，列出导入与已试路径）。
  // 0.0.51 及更早才是只试原路径 / .ts / .js、读不到回空对象——提旧口径把「0.0.51 及更早」写在命中之前
  { hit: /原路径[^\n。；]{0,6}\.ts[^\n。；]{0,6}\.js|候选扩展名[^\n。；]{0,6}\.ts|(?:读不到|找不到)[^\n。；]{0,20}export \{\}/,
    exempt: /及更早|此前|旧口径|历史口径|原口径|已改|不再|不要/,
    exemptBefore: true,
    why: '管理后台 Mock 剥离插件的导入解析（create-thirdnet-admin 0.0.52 起）：候选扩展名按 Vite 的顺序 .mjs / .js / .mts / .ts / .jsx / .tsx，再试 index.*；读不到原文件即构建失败（[mock-data-strip] 开头的错误，列出导入与已试路径）；只试 .ts / .js、读不到回 export {} 是 0.0.51 及更早的旧口径' },
  // ---- 同日：对照框架当前的 Mock 剥离实现。管理后台工程的桩按原导出的形状生成（create-thirdnet-admin 0.0.49 起）；
  // 「一律空对象桩」「桩值不影响正确性」是 0.0.48 及更早的旧口径，也是 2026-12-19 白屏回归的来由。
  // 豁免词须在命中之前：现行口径那一行常常自带「0.0.48 及更早一律 {}」的历史半句，整行豁免会把写错的现行口径一起放过 ----
  { hit: /桩值不影响正确性|替换为空对象桩|生成空对象桩|均为空对象|真实模板为空对象|空桩（模板为/,
    exempt: /及更早|此前/,
    exemptBefore: true,
    why: '管理后台工程的 Mock 剥离按原导出的形状生成空桩（vite-plugins/mock-data-strip-plugin.ts + mock-data-stub.ts，create-thirdnet-admin 0.0.49 起）：「一律空对象桩」「桩值不影响正确性」是 0.0.48 及更早的旧口径（桩的形状对不上时页面 chunk 一加载就白屏）。小程序工程自 create-thirdnet-uniapp 0.0.11 起同实现（见下面 4.10.0 那条）；写历史版本要写「0.0.48 及更早一律 {}」，不写「替换为空对象桩」' },
  // ---- 4.1.0：生产配置以环境变量覆盖为主（tool-env-config-extract）。「CI/CD 直接替换 JSON 属性值」「用真实值覆盖 appsettings.json」
  // 是 4.1.0 之前的口径：替换过的文件要随镜像一起发布，真实值容易进构建产物。现行写法「直接替换 JSON 属性值只作兼容方式」
  // 用前瞻直接排除在命中之外，不靠整行豁免——整行豁免会把「CI/CD 直接替换 JSON 属性值，环境变量只作兼容」这种把主次写反的句子一起放过 ----
  { hit: /(?:(?:直接替换|(?:CI\/CD|Jenkins|流水线)[^\n。；，]{0,16}替换)\s*`?(?:JSON|appsettings)|真实值[^\n。；，]{0,6}覆盖\s*`?appsettings)(?![^\n。；，]{0,8}\s*[，,]?\s*(?:(?:只|仅)[^\n。；，]{0,6})?兼容)/i,
    exempt: /不要|不再|不直接|别再|禁止|不采用|废弃|已删|去掉|旧口径|历史口径|原口径|改为|已改|降为|CHANGELOG/,
    why: '生产配置以环境变量覆盖为主（服务器 deploy/.env 经 Docker Compose env_file 注入；flow-backend「配置文件约定」、tool-env-config-extract）：CI/CD 直接替换 JSON 属性值、用真实值覆盖 appsettings.json 只是兼容方式，提它须写明「只作兼容方式」，现行做法按环境变量口径写' },
  // 4.3.1：Jenkins 地址的协议要求。内网 Jenkins 常用 HTTP，4.3.1 起两个脚本都放行 http://（只拒写错的协议），
  //    「非本机必须 HTTPS」是旧口径。测试替身模拟错误场景的文案不算（那是在伪造 jenkins.sh 的报错）。
  //    「非本机」是 Jenkins 地址语境的专属前缀：带上它的 HTTPS 要求一律是旧口径（含省略成「非本机 HTTPS」的）；
  //    不带前缀的只认点名了 JENKINS_URL 的，别的「必须是 http(s) 地址」是格式说明（如 --api-target），不归这条管。
  { hit: /非本机[^\n。；]{0,24}HTTPS?\b|JENKINS_URL[^\n。；]{0,24}必须(?:用|是)\s*`?HTTPS?\b|不是本机地址时必须用\s*`?HTTPS?\b/i,
    exempt: /不再|已改|改为|旧口径|历史口径|原口径|4\.3\.1|CHANGELOG|STUB_JENKINS|echo "/,
    why: 'Jenkins 地址的协议：4.3.1 起 http:// 与 https:// 都放行（内网 Jenkins 常用 HTTP，令牌明文的风险由使用方接受），只拒绝写错的协议；「非本机必须 HTTPS」是旧口径' },
  // 4.6.0：dotnet nuget locals 清缓存是选项 --clear（或 -c），不是位置参数。位置参数写法在 .NET 10 SDK 上报
  //    「'clear' was not matched」退出 1——命令后面接了管道时失败被吞，「取最新」的前提就落空（flow-scaffold「模板安装」）。
  //    命中式与测试夹具都不留连写的旧命令字面量（发版验收的 grep 连脚本一起扫）。
  { hit: /locals\s+http-cache\s+clear\b/i,
    exempt: /--clear|旧写法|旧口径|已改|改为|不要|CHANGELOG/,
    why: 'dotnet nuget locals 清缓存是选项 --clear（或 -c），不是位置参数：位置参数写法在 .NET 10 SDK 上报「\'clear\' was not matched」退出 1（flow-scaffold「模板安装」）' },
  // ---- 4.7.0：对照框架仓 12-26 发版的模板（create-thirdnet-uniapp 0.0.11 / create-thirdnet-admin 0.0.54 / Admin 模板 0.0.86）收口的五条过渡口径。
  //      提旧口径须写明「此前 / 旧口径 / 没升级」或带版本限定；现行口径的那一行自带豁免词，不靠它放过写反的句子 ----
  // 小程序生产构建的守卫（IM-29）：没注入 VITE_API_TARGET / VITE_APP_KEY / VITE_APP_SECRET 时 build:h5 / build:mp-weixin 在构建期
  // 直接退出 1，不再静默产出登录必然失败的包——无凭据环境的编译验证走 `:proto` 演示构建
  { hit: /\[ \]\s*`?npm run build:mp-weixin`?\s*成功|npm run build:h5\s*&&\s*npm run build:mp-weixin(?![^\n]{0,2}:proto)|未注入即构建[^\n。；]{0,12}登录必然失败/,
    exempt: /旧口径|历史口径|此前|已改|改为|不再|0\.0\.10\s*(?:及更早|及以前)|≤\s*0\.0\.10|CHANGELOG/,
    why: '小程序生产构建有守卫（IM-29，create-thirdnet-uniapp 0.0.11 起）：没注入 VITE_API_TARGET / VITE_APP_KEY / VITE_APP_SECRET 时 build:h5 / build:mp-weixin 在构建期直接退出 1，不再静默产出登录必然失败的包——编译验证走 `:proto` 演示构建（flow-scaffold「建小程序工程」、tool-upgrade「升级后验证」）' },
  // 操作日志参数：OperLogFilter 序列 Action 参数前剔除 CancellationToken（Admin 模板 0.0.86 / Service 模板 0.0.70 起），Action 可以按惯例声明
  { hit: /Action[^\n。；]{0,16}不声明\s*`?CancellationToken/,
    exempt: /更早|早于|旧口径|历史口径|此前|已改|改为|不再|≤\s*0\.0\.(?:85|69)|CHANGELOG/,
    why: 'Admin 模板 0.0.86 / Service 模板 0.0.70 起 OperLogFilter 序列 Action 参数前会剔除 CancellationToken，Action 可以按惯例声明；「不声明」只对更早的模板成立，提它须带版本限定（be-api「操作日志」）' },
  // 操作日志脱敏：Admin 模板 0.0.86 起 OperLogRedactor 覆盖常见 PII 字段名后缀（*phone / *mobile / *idcard）与裸值，不再只按字段名匹配
  { hit: /不指望(?:日志)?脱敏兜底|脱敏按字段名匹配/,
    exempt: /旧口径|历史口径|此前|已改|改为|不再|0\.0\.85\s*(?:及更早|及以前)|≤\s*0\.0\.85|CHANGELOG/,
    why: '操作日志的脱敏不只按字段名匹配（Admin 模板 0.0.86 起 OperLogRedactor 覆盖 *phone / *mobile / *idcard 后缀、精确 PII 键与裸值）；签发令牌 / 密钥与带 PII 的端点仍标 `RecordResponse = false` 作为第一道防线（be-api「敏感响应」）' },
  // 管理后台的菜单 Mock 只有一份数据源：menu.ts 的 mockMenuList，auth.ts 的 mockMenuTree 由它投影（create-thirdnet-admin 0.0.54 起）
  { hit: /两份数据源/,
    exempt: /0\.0\.53\s*(?:及更早|及以前)|≤\s*0\.0\.53|旧口径|历史口径|此前|已改|改为|不再|投影|CHANGELOG/,
    why: '管理后台的菜单 Mock 只有一份数据源：`menu.ts` 的 `mockMenuList`，`auth.ts` 的 `mockMenuTree` 由它投影而来（create-thirdnet-admin 0.0.54 起）——新增模块只改 `mockMenuList`（flow-frontend mock-sync-checklist ②）' },
  // 测试底座按行声明的 scopes 各造一把 API Key（Admin 模板 0.0.86 随包下发的底座）：业务自定义 scope 写在那一行的 scopes 里，
  // 不再登记 knownDefects
  { hit: /E2E-LIM-001/,
    exempt: /没升级|更早|旧底座|旧口径|历史口径|此前|已改|改为|不再|不用再|0\.0\.85\s*(?:及更早|及以前)|≤\s*0\.0\.85|CHANGELOG/,
    why: '测试底座按行的 scopes 为每组 scope 组合各造一把 API Key（Admin 模板 0.0.86 随包下发的底座）：业务自定义 scope 写在那一行的 `scopes` 里，不再登记 `knownDefects` 的 `E2E-LIM-001`——只有没升级的底座才登记（flow-test case-design「业务自定义 scope」）' },
  // ---- 4.8.0：第三轮真实项目验证（Admin 模板 0.0.86）挖出的过期说法。模板 appsettings.json 里 HelpPage 的注释仍是旧的
  //      /swagger/ 写法——照抄注释就会把人引到 404；现行口径的那一行不带 `/swagger/{…}/swagger.json`，不靠豁免词放过写反的句子。
  //      4.8.1 起分组名不限写法（带点号的版本号、中文占位都算），命中式只要求「/swagger/ + 一段非空白非斜杠 + /swagger.json」 ----
  { hit: /\/swagger\/[^\s/`|)]+\/swagger\.json/,
    exempt: /404|旧地址|旧口径|旧写法|此前|已改|不再|CHANGELOG/,
    why: '帮助页在 /help/（框架 SwaggerHelper：RoutePrefix help、RouteTemplate help/{documentName}/swagger.json）：UI 是 /help/index.html，分组文档是 /help/{分组名}/swagger.json——分组名一是 API 版本组（业务接口文档），二是 HelpPage:Versions 的键（模板值 admin，指框架自己的运维接口）；/swagger/* 全部 404（framework-guide admin-template「配置节」）' },
  // 缓存 TTL 的档位只在 be-cache 的 admin-cache-domains.md 写全；「会话 10min」是 4.6.0 删掉的查无出处的档，审查清单里曾残留
  { hit: /会话\s*10\s*(?:min|分钟)/,
    exempt: /旧口径|此前|已删|已改|CHANGELOG/,
    why: '缓存 TTL 档位里没有「会话 10 分钟」这一档（be-cache 的 admin-cache-domains.md「TTL 约定」是唯一出处）；别处写 TTL 只指向那张表，不复述数字' },
  // ---- 4.10.0：对照框架仓 12-26 → 12-31 四批发版的整体校准（WebAPI 0.0.42 / 0.0.43、Admin 模板 0.0.85 ~ 0.0.88、Service 模板 0.0.69 ~ 0.0.71、
  //      Common 0.0.32、Migrate 0.0.34、create-thirdnet-admin 0.0.53 ~ 0.0.56、create-thirdnet-uniapp 0.0.11）。提旧口径须把版本限定
  //      （「X 及更早」）或「此前 / 旧口径」写在命中之前；现行口径的那一行自带豁免词，不靠它放过写反的句子 ----
  // Basic 签名的时间戳校验默认开启（WebAPI 0.0.42 起），缺 timestamp 或超出 ±300 秒即拒绝；显式关闭时启动告警一次
  { hit: /Timestamp[.:]Check`?[^\n。；]{0,24}默认\s*`?false/,
    exempt: /更早|此前|旧口径|历史口径|原口径|已改|CHANGELOG/,
    exemptBefore: true,
    why: 'Basic 签名的时间戳校验默认开启（WebAPI 0.0.42 起 `Timestamp:Check` 默认 true，缺 timestamp 或超出 ±300 秒即拒绝；显式配 false 时启动告警一次）——「默认 false」是 0.0.41 及更早的口径，提它须带版本限定（be-auth「Basic 认证」）' },
  // API Key 校验器的覆盖下沉在 AddAdminCacheServices（Admin 模板 0.0.85 / Service 模板 0.0.69 起），两个宿主同样生效
  { hit: /(?<![A-Za-z])(?:Service|微服务)[^\n。；]{0,40}(?:不|没有)\*{0,2}注册\s*\*{0,2}`?IApiKeyValidator|微服务[^\n。；]{0,30}自行注册了?\s*\*{0,2}`?IApiKeyValidator|(?<![A-Za-z])(?:Service|微服务)[^\n。；]{0,12}不(?:替换|覆盖)/,
    exempt: /更早|此前|旧口径|历史口径|原口径|已改|不再|CHANGELOG/,
    exemptBefore: true,
    why: 'API Key 校验器的覆盖下沉在 `AddAdminCacheServices`（Admin 模板 0.0.85 / Service 模板 0.0.69 起）：Admin 与 Service 两个宿主同样生效，微服务不必再自行注册 `IApiKeyValidator`；「Service 不注册、Key 认证一律失败」是 Service 模板 0.0.68 及更早的口径（be-auth「API Key 认证」、framework-guide service-template / backend-framework / startup-pipeline）' },
  // Service 宿主也接入了操作日志与时区校验（Service 模板 0.0.69 起）
  { hit: /(?:Service|微服务)[^\n。；]{0,24}(?:不|没有)注册\s*\*{0,2}`?OperLogFilter`?|(?:Service|微服务)[^\n。；]{0,24}端点[^\n。；]{0,8}不[加标][^\n。；]{0,6}`?\[OperLog\]`?|操作日志统一由 Admin 处理/,
    exempt: /更早|此前|旧口径|历史口径|原口径|已改|不再|CHANGELOG/,
    exemptBefore: true,
    why: 'Service 宿主也接入了操作日志与时区校验（Service 模板 0.0.69 起）：`AddDatabaseOperLog()` + `AddAdminCommonControllers` 里挂 `OperLogFilter`，带 `[OperLog]` 的业务接口写框架库 admin.t_sys_oper_log；「Service 不注册 OperLogFilter、操作日志统一由 Admin 处理」是 0.0.68 及更早的口径（framework-guide service-template、flow-review review-rules）' },
  // ServiceDbContext 的默认 schema 按程序集名推导（Service 模板 0.0.69 起）；存量项目升级时保留 HasDefaultSchema("service")
  { hit: /模板值\s*`service`|默认(?:的)?\s*schema\s*(?:是|为)\s*`?service`?/i,
    exempt: /更早|此前|旧口径|历史口径|原口径|已改|不再|CHANGELOG/,
    exemptBefore: true,
    why: 'Service 模板 0.0.69 起 ServiceDbContext 的默认 schema 按程序集名推导（`ServiceSchema.Resolve`），不再写死 service；存量项目（表已在 service 里）升级时保留原来的 `HasDefaultSchema("service")`——「模板值 / 默认 schema 是 service」是 0.0.68 及更早的口径（be-data、framework-guide service-template）' },
  // Swagger 帮助页的基本认证 fail-closed（WebAPI 0.0.42 起）
  { hit: /任一为空则[^\n。；]{0,24}(?:不启用|关闭)/,
    exempt: /更早|此前|旧口径|历史口径|原口径|已改|不再|CHANGELOG/,
    exemptBefore: true,
    why: 'Swagger 帮助页的基本认证 fail-closed（WebAPI 0.0.42 起）：`SwaggerAuth` 未配置时只有 Development 匿名放行，其余环境一律 401——「任一为空则基本认证不启用」是 0.0.41 及更早的口径，提它须带版本限定（tool-env-config-extract known-keys）' },
  // Migrate 0.0.34 起 --nupkg / --base-nupkg 只用于单实例模式，多实例下带这两个参数直接报错退出。
  // 命中窗口里不许出现「更早」：现行口径那一行常自带「更早的版本是多实例下被忽略」的历史半句，窗口跨过去就把整行判成旧口径
  { hit: /多实例(?![^\n。；]{0,40}更早)[^\n。；]{0,40}(?:被忽略|照常联网|照常查询)|多实例分支不读这两个参数/,
    exempt: /更早|此前|旧口径|历史口径|原口径|已改|不再|CHANGELOG/,
    exemptBefore: true,
    why: 'Migrate 0.0.34 起 `--nupkg` / `--base-nupkg` 只用于单实例模式：多实例下带这两个参数直接报错退出（`check` / `init-config` 一律不接受，`init-manifest` 接受 `--base-nupkg`）；单 / 多实例的分界是「发现 Service 实例就走多实例」。「多实例下被忽略、照常联网」是 0.0.33 及更早的口径（tool-upgrade commands）' },
  // 小程序工程的 Mock 剥离与管理后台同实现（create-thirdnet-uniapp 0.0.11 起），不再内联无参插件、不再一律 {}。
  // 「仍一律 {}」前面紧挨着「及更早 / 更早的 / 此前」的是带版本限定的历史半句（后行断言排除）；同一行更前面的历史半句不算豁免——
  // 现行口径那一行常常自带「0.0.43 及更早一律 []」，整行豁免会把写错的现行口径一起放过
  { hit: /小程序工程[^\n。；]{0,12}(?<!及更早|更早的|此前)仍(?:是)?一律\s*`?\{\}`?|(?<!及更早|更早的|此前)内联一份无参的\s*`?mockDataStripPlugin/,
    exempt: /CHANGELOG/,
    exemptBefore: true,
    why: '小程序工程的 Mock 剥离与管理后台同实现（create-thirdnet-uniapp 0.0.11 起：vite-plugins/ 下的 mock-data-strip-plugin.ts + mock-data-stub.ts，桩按原导出形状生成、读不到原文件即构建失败；三份副本由 vite-plugins-sync.test.js 守卫逐字一致）——「小程序仍一律 {}、vite.config.ts 内联无参插件」是 0.0.10 及更早的口径（fe-api mock-stripping）' },
  // 两个前端脚手架生成的项目都不带测试与 lint 工具（create-thirdnet-admin 0.0.53 / create-thirdnet-uniapp 0.0.11 起）：
  // package.json 只有 dev / build / :proto / type-check，没有 test 脚本、vitest、eslint；守护测试只在框架仓参考工程
  { hit: /^[├└]─+\s*eslint\.config\.js|^\|\s*`npm test`|^\s*npm test\s+#|测试基建[^\n。；]{0,80}随模板分发/,
    exempt: /参考工程|框架仓|不随|此前|旧口径|已改|不再|CHANGELOG/,
    exemptBefore: true,
    why: '两个前端脚手架生成的项目都不带测试与 lint 工具（create-thirdnet-admin 0.0.53 / create-thirdnet-uniapp 0.0.11 起：package.json 只有 dev / build / :proto / type-check，没有 test 脚本、vitest、eslint）——守护测试只在框架仓参考工程，别让 AI 在生成项目里跑 `npm test`；「模板带 eslint.config.js / npm test、测试基建随模板分发」是旧口径（framework-guide web-template / minigram-template、fe-miniapp、tool-upgrade）' },
]
for (const [oldName, newName] of Object.entries(OLD_SKILL_NAMES)) {
  STALE_CLAIM_RULES.push({
    // 前后边界保证 tool-md-to-word 里的 md-to-word 不被误报（前一个字符是 -）
    hit: new RegExp(`(?<![A-Za-z0-9_-])${oldName}(?![A-Za-z0-9_-])`),
    // 同一行带着它自己的新名 = 迁移对照表的行（`旧名` → `新名`），不算过期说法
    exempt: new RegExp(`${DATED_ROW.source}|(?<![A-Za-z0-9_-])${newName}(?![A-Za-z0-9_-])`),
    why: `技能 ${oldName} 已在 4.0.0 改名为 ${newName}，不要再写旧名（迁移对照表与更新日志的历史行除外）`,
  })
}

function staleClaimErrors(sources) {
  const errors = []
  for (const [where, text] of Object.entries(sources || {})) {
    if (typeof text !== 'string') continue
    String(text).split(/\r?\n/).forEach((line, i) => {
      for (const rule of STALE_CLAIM_RULES) {
        const m = rule.hit.exec(line)
        if (!m) continue
        if (rule.exempt && rule.exempt.test(rule.exemptBefore ? line.slice(0, m.index) : line)) continue
        errors.push(`${where}:${i + 1} ${rule.why}`)
      }
    })
  }
  return errors
}

export { staleClaimErrors }

// ---- 不写死（4.2.1）----
// 随框架 / 模板发版变化的事实不写死在技能与手册里：测试底座的规模与耗时、「现行基线」式的版本说法、手册里的清单计数。
// 基线挪动要全库平移同一批句子（4.2.1 前后两次都是），说明这类数字写在哪里就烂在哪里——收进断言，让下一次挪基线只剩快照一处。
// 规则形状同过期说法（hit / exempt / exemptBefore / why），另加 allow：命中式只允许出现在这些路径片段（单一出处的机制）。
// 豁免带日期的历史行（HISTORY_ROW——更新日志、手册的版本记录可以照实记当时的数）；规模那条另豁免命中之前带
// 版本限定（0.0.7x / 及更早）的行——带版本限定的历史举例（如「0.0.73 底座 523 条」的走查样本）是合法的。
// volatileFactErrors(sources)：sources 是 { 路径: 文本 }（与过期说法共用），返回「路径:行号 原因」。
const VOLATILE_FACT_RULES = [
  // 1. 测试规模与耗时：现行数字只在 flow-test/references/ts-test-index.md（带日期的快照，规模 694 为主、括注 --with-service 的 704）。
  //    其余地方写「几百条、远超单条命令的时限」：实际条数由编排器 start 时现算（--list）并在提示里给出，实际耗时看上一轮归档与结果附录。
  //    「N 条微服务 / 仅微信」「微服务域横扫」同理——自带跳过的条数随模板变，按跳过原因前缀与附录标签判断，不记数字与编号。
  { hit: /(?:全量|框架用例|底座)[^。\n]{0,24}\d{1,4}\s*条|\d{1,4}\s*条(?:上下)?[^。\n]{0,10}(?:微服务|仅微信)|微服务域横扫|微信运行时[^。\n]{0,6}约\s*\d+\s*分钟|整轮[^。\n]{0,4}\d+\s*分钟|\d+\s*个框架\s*spec/,
    allow: ['skills/flow-test/references/ts-test-index.md'],
    exempt: new RegExp('0\\.0\\.7\\d|及更早|' + HISTORY_ROW.source),
    exemptBefore: true,
    why: '测试底座的规模与耗时随模板版本变，不要写死：现行数字只在 flow-test/references/ts-test-index.md（带日期的快照）；别处写「几百条、远超单条命令的时限」，实际条数看 start 的提示、耗时看结果附录' },
  // 2. 「现行基线」式的版本说法：基线挪动时要全库平移的那批句子（「0.0.NN 的底座 / 源码」「基线：…」「表里的键是 …」「按 … 0.0.NN 整理」）。
  //    只允许 framework-guide「校准基线」与 ts-test-index 的统计口径行；别处写「以框架仓 main 源码为准」或一行指向，不带具体版本号。
  //    「X 起」「X 及更早」是引入标记、不会过期，不在命中范围（前瞻 / 措辞上排除）。
  { hit: /基线[：是][^。\n]*0\.0\.\d+|(?:Admin 模板|WebAPI|Service 模板|create-thirdnet-admin|Common|ThirdNet\.Migrate)\s*`?0\.0\.\d+`?\s*的(?:底座|源码|Startup|配置)|现行底座（[^）]*0\.0\.\d+[^）]*）|表里的键是[^。\n]*0\.0\.\d+|按\s*(?:Admin 模板|Service 模板|WebAPI)\s*`?0\.0\.\d+`?\s*(?![起及])/,
    allow: ['skills/framework-guide/SKILL.md', 'skills/flow-test/references/ts-test-index.md'],
    exempt: new RegExp(HISTORY_ROW.source),
    why: '「现行基线」式的版本说法只在 framework-guide「校准基线」写（发版挪基线时只改那一处）；别处以「框架仓 main 源码」为口径或一行指向，不带具体版本号' },
  // 3. 清单计数：手册里的「N 个控制器 / 顶层键 / 组件…」随模板升级必变——清单由表格逐行列出，不写总数。
  //    两种语序都认（「29 个 Manager 控制器」「API 模块 27 个」）；中文数字只认两到十，不认「一」（「新增一个顶层键」这类泛指不算计数）。
  { hit: new RegExp('(?:\\d{1,4}|[二三四五六七八九十])\\s*(?:个|条)\\s*(?:(?:Manager|App|业务|范例|内置|公共|通用)\\s*)?(?:控制器|顶层键|配置键|公共组件|组合式函数|Composable|中间件|DbSet|缓存域|API\\s*模块|内置按钮|按钮标识|菜单定义|范例接口)|(?:控制器|顶层键|配置键|公共组件|组合式函数|Composable|中间件|DbSet|缓存域|API\\s*模块|内置按钮|按钮标识|菜单定义|范例接口)\\s*(?:\\d{1,4}|[二三四五六七八九十])\\s*(?:个|条)'),
    allow: [],
    exempt: new RegExp(HISTORY_ROW.source),
    why: '手册里的清单计数随模板升级必变，不要写死：清单由表格逐行列出，版本差异写成「X 起 新增 / 删除 Y」，需要提总数时写「以生成代码实际为准」' },
]

function volatileFactErrors(sources) {
  const errors = []
  for (const [where, text] of Object.entries(sources || {})) {
    if (typeof text !== 'string') continue
    String(text).split(/\r?\n/).forEach((line, i) => {
      for (const rule of VOLATILE_FACT_RULES) {
        const m = rule.hit.exec(line)
        if (!m) continue
        if ((rule.allow ?? []).some(fragment => where.includes(fragment))) continue
        if (rule.exempt && rule.exempt.test(rule.exemptBefore ? line.slice(0, m.index) : line)) continue
        errors.push(`${where}:${i + 1} ${rule.why}`)
      }
    })
  }
  return errors
}

export { volatileFactErrors }

// ---- 环境信息不写死（4.3.1）----
// 技能是通用的、仓库是公开的：具体环境的信息不进技能与发布框架——IPv4 字面量（私网段、公网段各一条规则）、具体项目名。
// 4.3.1 之前 framework-guide 的 registries.md 写着公司 NuGet / npm 源的真实地址（内网段、外网段都有），构建 Pipeline 的
// 注释里写着具体项目名；两处都是「顺手把眼前环境记进去」，收进断言让它进不来。
// 机制同「不写死」：hit 命中即报，allow 是允许出现的路径片段，exempt 豁免同一行的说明性措辞。
// 放行的：回环地址 127.0.0.1（本机 mock / 默认值）、RFC 1918 的示例段 10.0.0.x / 172.28-29.x（文档与测试夹具里的
// 占位示例，不是任何真实环境）、CORS 通配符写法里的 192.168.1.*、掩码与组播段（255.x、224-239.x）、任一段超出 255 的
// 四段式编号（那是版本号，不是地址）。
// 规则与测试夹具里同样不写真实地址或网段前缀：公网地址不按前缀认，按「不是回环、私网、掩码 / 组播、全零的 IPv4 字面量」认；
// 测试用 RFC 5737 文档段当合成的公网地址。
// 扫描范围见 inEnvScan。envInfoErrors(sources)：sources 是 { 路径: 文本 }，返回「路径:行号 原因」。
const ENV_INFO_RULES = [
  // 私网地址：192.168.x.x（通配符写法 192.168.1.* 除外）、10.x.x.x（示例段 10.0.0.x 除外）、172.16–27 与 30–31.x.x（示例段 172.28–29.x 除外）、169.254 链路本地
  { hit: /192\.168\.\d{1,3}\.\d{1,3}(?!\s*\*)|(?<![\d.])10\.(?!0\.0\.)\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2[0-7]|3[01])\.\d{1,3}\.\d{1,3}|(?<![\d.])169\.254\.\d{1,3}\.\d{1,3}/,
    // 全栈开发手册 §5.1 / 5.2 的三条内部资料链接是已知项：它们是面向新人的真实下载地址，改成占位符会让新人打不开，
    // 处理方式（把手册移出公开仓库 / 资料搬家）待定，先在这里登记而不是让发版断言一直红着
    allow: ['CHANGELOG.md', '全栈开发手册.md'],
    exempt: /192\.168\.1\.\*|通配符|已去掉|不再写|旧口径|原口径/,
    why: '私网地址属于具体环境，不进技能与发布框架：示例用 127.0.0.1、10.0.0.x 这类占位段或 <占位符>；真实地址放本机配置（如 ~/.config/thirdnet/）或问发布管理员' },
  // 公网 IPv4 字面量：内部源的外网地址、资料服务器这类真实地址属于这一类。写成 URL、带端口、不带协议单独列在表格里都一样；
  // 私网段由上一条报，这里不重复。每一段都须是合法的 0–255。放行项同上（已知项）；docs/superpowers/ 是镜像对话的设计文档
  { hit: /(?<![\d.])(?!(?:0|10|127|255|22[4-9]|23\d)\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?!\.?\d)/,
    allow: ['CHANGELOG.md', 'docs/superpowers/', '全栈开发手册.md'],
    why: '真实 IP 不进仓库：内部源（NuGet / npm）等环境地址只在本机配置文件里，技能里写取值方法与 <占位符>；示例主机用域名、127.0.0.1 或 10.0.0.x' },
  { hit: /AI-Q(?![A-Za-z0-9])/,
    allow: ['CHANGELOG.md', 'docs/superpowers/'],
    why: '具体项目名不进技能与发布框架：说明做法时写条件与原因（如「应小型项目简化流程的需要」），不写哪个项目' },
  // 4.4.0：清单扩充——当示例用过的工程名、框架仓库名、SVN 上的业务目录、模板作者机器上的路径。端名（Cockpit 等）、配置键、
  // 园区领域词不在其列；「SVN/future」在正文里多写成 ^/future/<项目>，所以按「路径分隔符 + future + 分隔符 + 字母」认
  { hit: /(?<![A-Za-z])protohub(?![A-Za-z])|(?<![A-Za-z])smartpark(?![A-Za-z])|ThirdNet\.AI|[\/\\]future[\/\\][A-Za-z_]|e:\\test\\pic/i,
    allow: ['CHANGELOG.md', 'docs/superpowers/'],
    why: '具体项目名、框架仓库名与个人机器路径不进技能与发布框架：示例用 {Project}、<项目名> 这类占位，仓库写「框架仓」，本机路径写「模板作者机器上的路径」' },
]
function envInfoErrors(sources) {
  const errors = []
  for (const [where, text] of Object.entries(sources || {})) {
    if (typeof text !== 'string') continue
    String(text).split(/\r?\n/).forEach((line, i) => {
      for (const rule of ENV_INFO_RULES) {
        const m = rule.hit.exec(line)
        if (!m) continue
        if ((rule.allow ?? []).some(fragment => where.includes(fragment))) continue
        if (rule.exempt && rule.exempt.test(line)) continue
        errors.push(`${where}:${i + 1} ${rule.why}`)
      }
    })
  }
  return errors
}
// 「环境信息」这组扫哪些文件（传入相对仓库根的正斜杠路径，true 表示要扫）：技能目录与 deploy-framework 里的全部文本文件——
// 脚本、模板、Pipeline、清单和文档一样查，地址写死在哪都一样。不扫的：测试夹具、更新日志的历史条目、框架的测试与本地试验台
// （deploy-framework/tests/）、隐藏目录与 node_modules（.tmp、.secrets 这类本地产物）、二进制与密钥文件（不读进来）
const ENV_SKIP_EXT = /\.(?:test|spec)\.[a-z0-9]+$|\.(?:png|jpe?g|gif|ico|webp|woff2?|ttf|eot|zip|7z|gz|tar|docx|xlsx|pptx|pdf|exe|dll|so|dylib|class|jar|snk|pfx|p12|pem|key|cer|crt)$/i
function inEnvScan(rel) {
  if (/(^|\/)\.[^/]+\//.test(rel)) return false
  if (/(^|\/)node_modules\//.test(rel)) return false
  if (/(^|\/)CHANGELOG\.md$/.test(rel)) return false
  if (ENV_SKIP_EXT.test(rel)) return false
  return !rel.startsWith('deploy-framework/tests/')
}

export { envInfoErrors, ENV_INFO_RULES, inEnvScan }

// ---- 宿主中立（4.4.0）----
// 插件同时在 Claude Code 与 ZCode 上使用，两边的工具名与环境变量并不相同：派子代理的工具前者叫 Task、后者叫 Agent；
// CLAUDE_PLUGIN_ROOT 只在钩子命令里由宿主展开，技能正文里的命令写了它，在 ZCode 上会按字面执行而失败。
// 另有一条技能自己的约定：提交一律经 tool-svn-release（计划 → 用户确认 → 执行），别的技能不该出现自己执行 svn commit -m 的步骤。
// 4.3.1 之前这几类写法散在 flow-review / flow-deliver / flow-test / tool-md-to-word / tool-token-usage / tool-prototype 里，
// 发版断言与测试全绿却查不出来，收进这里。hostNeutralErrors(sources)：sources 是 { 路径: 文本 }（与过期说法共用），
// 只看技能目录（SKILL.md 与 references/）与 agents/*.md，返回「路径:行号 原因」。
// hit 命中即报；allow 是允许出现的路径片段；exempt 豁免同一行的说明性措辞（「不直接 svn commit」「交给 tool-svn-release」这类）。
const HOST_NEUTRAL_RULES = [
  { hit: /Task 工具|Task 派发|Task →|两个 Task|(?<![A-Za-z0-9_.])Task\(/,
    exempt: /Agent/,
    why: '派子代理的工具名随宿主变（Claude Code 是 Task，ZCode 是 Agent）：正文写「派子代理」，要点明工具时两种宿主各写一个' },
  { hit: /\$\{CLAUDE_PLUGIN_ROOT\}/,
    why: 'CLAUDE_PLUGIN_ROOT 只在钩子命令里由宿主展开，技能正文里的命令用它会在 ZCode 上按字面执行而失败：写成 <技能目录>/scripts/…（hooks.json 不受此限）' },
  { hit: /svn commit[^\n]*?\s-m\b/,
    allow: ['skills/tool-svn-release/'],
    exempt: /不直接|不执行|不自动|交给|由它/,
    why: '技能自己不执行 svn commit -m：提交交给 tool-svn-release（计划 → 用户确认 → 执行）' },
]
function hostNeutralErrors(sources) {
  const errors = []
  for (const [where, text] of Object.entries(sources || {})) {
    if (!/\/skills\/[^/]+\/(?:SKILL\.md|references\/.+\.md)$/.test(where) && !/\/agents\/[^/]+\.md$/.test(where)) continue
    if (typeof text !== 'string') continue
    String(text).split(/\r?\n/).forEach((line, i) => {
      for (const rule of HOST_NEUTRAL_RULES) {
        if (!rule.hit.test(line)) continue
        if ((rule.allow ?? []).some(fragment => where.includes(fragment))) continue
        if (rule.exempt && rule.exempt.test(line)) continue
        errors.push(`${where}:${i + 1} ${rule.why}`)
      }
    })
  }
  return errors
}

// ---- 篇幅预算（4.4.0）----
// 技能正文要短：每次只替换不追加，细节放 references/，同一句话只写一处。4.0.x 两轮评审瘦身后到 4.3.1，26 个老技能的
// 入口正文又涨了 8.6%、参考文件涨了 10.1%——每修一轮长一点，此前没有任何检查管这件事。
// SKILL_SIZE_BUDGET 记每个技能入口正文（SKILL.md）与参考文件（references/ 下全部 .md）各自的字符数上限（换行统一按 LF 计），
// 取值是 4.10.0 改完后的实测值。超出即 FAIL：把细节移到 references/ 或删减；确需增长时改这里并在变更记录里写明原因。
// 新增技能时在这里登记；技能改名或删除时同步删条目。
const SKILL_SIZE_BUDGET = {
  'be-api': { entry: 23291, refs: 30750 },
  'be-auth': { entry: 27786, refs: 20081 },
  'be-cache': { entry: 13160, refs: 11261 },
  'be-data': { entry: 20955, refs: 61368 },
  'be-dict': { entry: 13526, refs: 3035 },
  'be-job': { entry: 14156, refs: 0 },
  'fe-admin': { entry: 5831, refs: 13776 },
  'fe-api': { entry: 17301, refs: 29912 },
  'fe-dict': { entry: 11475, refs: 0 },
  'fe-miniapp': { entry: 4022, refs: 6414 },
  'fe-style': { entry: 6324, refs: 11852 },
  'flow-backend': { entry: 11815, refs: 0 },
  'flow-deliver': { entry: 16042, refs: 29991 },
  'flow-frontend': { entry: 14252, refs: 14780 },
  'flow-plan': { entry: 4836, refs: 19812 },
  'flow-release': { entry: 9134, refs: 15081 },
  'flow-review': { entry: 14329, refs: 44871 },
  'flow-scaffold': { entry: 7767, refs: 32871 },
  'flow-test': { entry: 21909, refs: 103960 },
  'framework-guide': { entry: 10036, refs: 116018 },
  'thirdnet-fullstack': { entry: 8850, refs: 12171 },
  'tool-config-export': { entry: 3220, refs: 2579 },
  'tool-deploy-standard': { entry: 8544, refs: 87217 },
  'tool-digital-twin': { entry: 13400, refs: 117780 },
  'tool-env-config-extract': { entry: 9841, refs: 26515 },
  'tool-jenkins-admin': { entry: 6368, refs: 10009 },
  'tool-jenkins-release': { entry: 6069, refs: 7385 },
  'tool-mcp': { entry: 5533, refs: 8934 },
  'tool-md-to-word': { entry: 2627, refs: 0 },
  'tool-prototype': { entry: 12079, refs: 8100 },
  'tool-release-maintain': { entry: 3327, refs: 12020 },
  'tool-sec-test': { entry: 14262, refs: 42465 },
  'tool-svn-release': { entry: 4376, refs: 6426 },
  'tool-token-usage': { entry: 7470, refs: 7058 },
  'tool-upgrade': { entry: 16632, refs: 22588 },
}
// skillSizeErrors(sources)：sources 是 { 路径: 文本 }，按「plugins/<插件>/skills/<技能>/SKILL.md」与「…/references/**/*.md」
// 归集后逐技能比预算，只比 sources 里出现的技能。返回「路径 原因」。
function skillSizeErrors(sources) {
  const errors = []
  const used = {}
  for (const [where, text] of Object.entries(sources || {})) {
    const m = /^plugins\/[^/]+\/skills\/([^/]+)\/(SKILL\.md|references\/.+\.md)$/.exec(where)
    if (!m || typeof text !== 'string') continue
    const slot = m[2] === 'SKILL.md' ? 'entry' : 'refs'
    used[m[1]] ??= { entry: 0, refs: 0, entryPath: `skills/${m[1]}/SKILL.md`, refsPath: `skills/${m[1]}/references/` }
    used[m[1]][slot] += text.replace(/\r\n?/g, '\n').length
  }
  for (const [skill, u] of Object.entries(used)) {
    const budget = SKILL_SIZE_BUDGET[skill]
    if (!budget) { errors.push(`${u.entryPath} 不在篇幅预算表里：新增技能时在 SKILL_SIZE_BUDGET 登记入口正文与参考文件的字符数`); continue }
    for (const slot of ['entry', 'refs']) {
      const over = u[slot] - budget[slot]
      if (over > 0) errors.push(`${u[`${slot}Path`]} 超出篇幅预算 ${over} 字符（预算 ${budget[slot]}，现 ${u[slot]}）：把细节移到 references/ 或删减；确需增长时改 SKILL_SIZE_BUDGET 并在变更记录里写明原因`)
    }
  }
  return errors
}
// skillSizeBudgetStaleErrors(sources)：预算表里有、sources 里却没有入口正文的技能（改名或删除后忘了同步预算表）。
function skillSizeBudgetStaleErrors(sources) {
  const present = new Set(Object.keys(sources || {}).map(w => /^plugins\/[^/]+\/skills\/([^/]+)\/SKILL\.md$/.exec(w)?.[1]).filter(Boolean))
  return Object.keys(SKILL_SIZE_BUDGET).filter(skill => !present.has(skill))
    .map(skill => `skills/${skill}/ 篇幅预算表里有它、技能目录里没有：技能改名或删除后同步删掉 SKILL_SIZE_BUDGET 的条目`)
}

export { hostNeutralErrors, HOST_NEUTRAL_RULES, skillSizeErrors, skillSizeBudgetStaleErrors, SKILL_SIZE_BUDGET }

// ---- 规则的单一出处（4.0.0）----
// 同一段内容只在它的归属技能里写全，别处一行指向。机制同过期说法：每条给命中式、允许出现的路径片段与原因，
// 命中式出现在允许清单之外的文件即报。「changelog 三件套位置」不收——审查规则、规格模板、模板结构说明与
// 钩子提示词里都有合法复述，收了必误伤。
// singleSourceErrors(sources)：sources 是 { 路径: 文本 }（与过期说法共用），返回「路径:行号 原因」。
const SINGLE_SOURCE_RULES = [
  // 原共享规则里的段落标题；不收光「测试阶段委派」几个字——阶段技能的「下一步」里一句话指向是允许的
  { hit: /测试阶段委派（带测试底座时）/, allow: ['skills/flow-test/'],
    why: '「测试阶段委派」的完整做法只在 flow-test（「何时进入」下）；别的技能与文档只写一行指向' },
  { hit: /交付前最后一步（全栈审查）/, allow: ['skills/flow-review/'],
    why: '「交付前最后一步（全栈审查）」只在 flow-review 写；别的技能与文档只写一行指向' },
  { hit: /\/plugin install vue-best-practices@thirdnet-plugins/, allow: ['skills/flow-frontend/', 'plugins/thirdnet-fullstack/README.md', 'README.md', '全栈开发手册.md'],
    why: '外部技能的安装命令块只在 flow-frontend「外部技能依赖」与三份安装说明里（插件 README、仓库根 README、全栈开发手册）；别处写「安装命令见 flow-frontend」' },
  // 不收裸写 0.0.72：模板自带 .gitignore、升级接线、底座探测范围都会合法提到这个版本号
  { hit: /自动识别嵌套布局/, allow: ['skills/flow-scaffold/', 'skills/tool-upgrade/', 'CLAUDE.md', '全栈开发手册.md'],
    why: '「Admin 模板 0.0.72 起自动识别嵌套布局」的完整说明只在 flow-scaffold（步骤 → 测试底座接线）与 tool-upgrade 的升级接线里；别处一行指向并带模板版本限定' },
  { hit: /清 http-cache/, allow: ['skills/flow-scaffold/'],
    why: '模板安装步骤（含「清 http-cache」）只在 flow-scaffold；别的技能与文档只写一行指向' },
  { hit: /必须严格按以下顺序操作——先在 `appsettings\.json`/, allow: ['skills/flow-backend/'],
    why: '配置文件的新增配置项顺序只在 flow-backend「配置文件约定」写全；framework-guide 手册只留事实与一行指向' },
  // 轻量路径的定义（4.0.0 二次评审）：只在入口技能写全，阶段技能只写一行指向
  { hit: /不新增模块(?:或页面)?的修改/, allow: ['skills/thirdnet-fullstack/'],
    why: '轻量路径的定义只在入口技能「任务分解」末尾写全；阶段技能只写一行指向入口技能' },
  // 4.10.0：用例清单确认门的完整做法只在 flow-test「步骤」里写（小节标题），别处（入口技能、手册、钩子提示词）用普通说法「先出用例清单再落 spec」
  { hit: /^### 用例清单确认门/, allow: ['skills/flow-test/'],
    why: '「用例清单确认门」的完整做法只在 flow-test（「步骤」下）；别的技能与文档只写一行指向或用普通说法，不另起同名小节' },
  // 4.10.0：页面路由不落接口前缀（Admin 模板 0.0.88 起「API 管理」目录 path 为 open）的完整规则只在 framework-guide 手册 web-template 写，
  // 同手册的 admin-template 与 be-auth / flow-review / tool-upgrade 只指向；命中式是框架仓 docs/framework-overview.md §2.4 的小节标题，别处不照抄这一句。
  // 允许清单只给 web-template.md 一个文件——放宽到整个 skills/framework-guide/ 会让 admin-template 抄全句也拦不住
  { hit: /页面路由不要放在接口前缀下/, allow: ['skills/framework-guide/references/web-template.md'],
    why: '「页面路由不要放在接口前缀下」的完整规则只在 framework-guide 手册 web-template「本地启动」下；别的技能与文档（含同手册的 admin-template）一行指向它' },
]

function singleSourceErrors(sources) {
  const errors = []
  for (const [where, text] of Object.entries(sources || {})) {
    if (typeof text !== 'string') continue
    String(text).split(/\r?\n/).forEach((line, i) => {
      for (const rule of SINGLE_SOURCE_RULES) {
        if (!rule.hit.test(line)) continue
        if (rule.allow.some(fragment => where.includes(fragment))) continue
        errors.push(`${where}:${i + 1} ${rule.why}`)
      }
    })
  }
  return errors
}

export { singleSourceErrors }

// ---- 路由清单 routing.json（4.0.0）----
// routing.json 是路由的单一出处：分层、环节、任务 → 技能、模块加载时机、合规门的「路径 → 必需技能」都在这里，
// 技能正文只指向它。结构错了（层前缀不符、环节与目录对不上、order 断号、引用了不存在的技能）时，
// 读它的技能、钩子与下面的大脑一致断言都会跟着错，所以先在这里拦住。
// routingErrors(routing, skillNames)：skillNames 是 skills/ 下带 SKILL.md 的目录名；无问题返回 []。
const LAYER_PREFIXES = {
  brain: ['thirdnet-fullstack'],
  flow: ['flow-'],
  module: ['be-', 'fe-'],
  guide: ['framework-guide'],
  tool: ['tool-'],
}
const isStrArray = v => Array.isArray(v) && v.every(x => typeof x === 'string' && x.trim() !== '')
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x))
const diffNames = (a, b) => [...new Set([...a.filter(x => !b.includes(x)), ...b.filter(x => !a.includes(x))])]

function routingErrors(routing, skillNames) {
  const errors = []
  const r = routing && typeof routing === 'object' ? routing : {}
  const layers = r.layers && typeof r.layers === 'object' ? r.layers : {}
  const layerKeys = Object.keys(layers)
  for (const key of Object.keys(LAYER_PREFIXES)) if (!layerKeys.includes(key)) errors.push(`layers 缺「${key}」层`)
  for (const key of layerKeys) if (!(key in LAYER_PREFIXES)) errors.push(`layers 多出未知层「${key}」`)
  const own = new Set()
  for (const [layer, prefixes] of Object.entries(LAYER_PREFIXES)) {
    const list = layers[layer]
    if (!isStrArray(list) || list.length === 0) { errors.push(`layers.${layer} 须为非空字符串数组`); continue }
    for (const name of list) {
      if (own.has(name)) errors.push(`技能「${name}」在 layers 里出现了不止一次`)
      own.add(name)
      // 以 - 结尾的是前缀（flow- / be- / fe- / tool-），其余须完全相等
      if (!prefixes.some(p => (p.endsWith('-') ? name.startsWith(p) : name === p))) {
        errors.push(`技能「${name}」放在 ${layer} 层，命名前缀不符（应为 ${prefixes.join(' / ')} 起）`)
      }
    }
  }
  const dirs = Array.isArray(skillNames) ? skillNames : []
  for (const name of dirs) if (!own.has(name)) errors.push(`技能目录「${name}」不在 routing.json 的 layers 里`)
  for (const name of own) if (!dirs.includes(name)) errors.push(`layers 里的「${name}」在 skills/ 下没有对应目录`)
  // 外部技能名单由合规门从 external 读取；条数与 marketplace 外部条目、各处文档里的「6 个外部技能」一致
  if (!isStrArray(r.external) || r.external.length === 0) errors.push('external 须为非空字符串数组')
  else if (r.external.length !== 6 || new Set(r.external).size !== r.external.length) errors.push(`external 须为 6 个不重复的外部技能名，实际为 ${r.external.length} 个${new Set(r.external).size !== r.external.length ? '（有重复）' : ''}`)

  const known = new Set([...own, ...(isStrArray(r.external) ? r.external : [])])
  const flow = isStrArray(layers.flow) ? layers.flow : []
  const stages = Array.isArray(r.stages) ? r.stages : []
  if (stages.length === 0) errors.push('stages 为空')
  const staged = new Set()
  const orders = new Set()
  stages.forEach((s, i) => {
    if (!s || typeof s !== 'object') { errors.push(`stages[${i}] 不是对象`); return }
    if (!isText(s.skill)) { errors.push(`stages[${i}] 缺 skill`); return }
    if (!flow.includes(s.skill)) errors.push(`环节技能「${s.skill}」不在 layers.flow 里`)
    if (staged.has(s.skill)) errors.push(`环节技能「${s.skill}」在 stages 里出现了不止一次`)
    staged.add(s.skill)
    if (typeof s.order !== 'number') errors.push(`环节「${s.skill}」的 order 须为数字`)
    if (!isText(s.name)) errors.push(`环节「${s.skill}」缺 name`)
    if (!Array.isArray(s.produces)) errors.push(`环节「${s.skill}」的 produces 须为数组`)
    if (!Array.isArray(s.next)) errors.push(`环节「${s.skill}」的 next 须为数组`)
    orders.add(s.order)
  })
  for (const name of flow) if (!staged.has(name)) errors.push(`layers.flow 里的「${name}」在 stages 里没有对应环节`)
  if (stages.length > 0) {
    const counts = new Map()
    for (const s of stages) counts.set(s && s.order, (counts.get(s && s.order) || 0) + 1)
    const dup = [...counts].filter(([, n]) => n > 1).map(([o]) => o)
    if (dup.length > 0) errors.push(`stages 的 order 有重号：${dup.join('、')}`)
    const missing = []
    for (let k = 1; k <= stages.length; k++) if (!orders.has(k)) missing.push(k)
    if (missing.length > 0) errors.push(`stages 的 order 须为 1..${stages.length} 连续，缺 ${missing.join('、')}`)
  }
  for (const s of stages) {
    for (const n of (s && Array.isArray(s.next) ? s.next : [])) {
      if (!orders.has(n)) errors.push(`环节「${s.skill}」的 next 指向不存在的 order ${n}`)
    }
  }

  const tasks = Array.isArray(r.tasks) ? r.tasks : []
  if (tasks.length === 0) errors.push('tasks 为空')
  const ids = new Set()
  tasks.forEach((t, i) => {
    if (!t || typeof t !== 'object') { errors.push(`tasks[${i}] 不是对象`); return }
    if (!isText(t.id)) { errors.push(`tasks[${i}] 缺 id`); return }
    if (ids.has(t.id)) errors.push(`任务 id「${t.id}」重复`)
    ids.add(t.id)
    if (!isText(t.task)) errors.push(`任务「${t.id}」缺 task`)
    if (!isStrArray(t.skills) || t.skills.length === 0) { errors.push(`任务「${t.id}」的 skills 须为非空字符串数组`); return }
    for (const s of t.skills) if (!known.has(s)) errors.push(`任务「${t.id}」引用了不存在的技能「${s}」`)
  })

  const modules = Array.isArray(r.modules) ? r.modules : []
  const moduleLayer = isStrArray(layers.module) ? layers.module : []
  const listed = new Set()
  modules.forEach((m, i) => {
    if (!m || typeof m !== 'object') { errors.push(`modules[${i}] 不是对象`); return }
    if (!isText(m.skill)) { errors.push(`modules[${i}] 缺 skill`); return }
    if (!moduleLayer.includes(m.skill)) errors.push(`modules 里的「${m.skill}」不在 layers.module 里`)
    if (listed.has(m.skill)) errors.push(`modules 里的「${m.skill}」出现了不止一次`)
    listed.add(m.skill)
    if (!isText(m.loads)) errors.push(`modules 里的「${m.skill}」缺 loads`)
  })
  for (const name of moduleLayer) if (!listed.has(name)) errors.push(`layers.module 里的「${name}」在 modules 里没有对应条目`)

  const gate = r.gate && typeof r.gate === 'object' ? r.gate : {}
  for (const side of ['backend', 'frontend']) {
    const rules = Array.isArray(gate[side]) ? gate[side] : []
    if (rules.length === 0) errors.push(`gate.${side} 为空`)
    rules.forEach((g, i) => {
      const label = `gate.${side}[${i}]`
      if (!g || typeof g !== 'object') { errors.push(`${label} 不是对象`); return }
      const refs = []
      if (g.skill !== undefined) {
        if (!isText(g.skill)) errors.push(`${label} 的 skill 须为非空字符串`)
        else refs.push(g.skill)
      }
      if (g.anyOf !== undefined) {
        if (!isStrArray(g.anyOf) || g.anyOf.length === 0) errors.push(`${label} 的 anyOf 须为非空字符串数组`)
        else refs.push(...g.anyOf)
      }
      if (g.skill === undefined && g.anyOf === undefined) errors.push(`${label} 须有 skill 或 anyOf`)
      for (const s of refs) if (!known.has(s)) errors.push(`${label} 引用了不存在的技能「${s}」`)
      for (const key of ['any', 'regex', 'ext']) {
        if (g[key] !== undefined && !isStrArray(g[key])) errors.push(`${label} 的 ${key} 须为字符串数组`)
      }
      if (g.if !== undefined) {
        if (!g.if || typeof g.if !== 'object') errors.push(`${label} 的 if 须为对象`)
        else {
          if (g.if.write !== undefined && typeof g.if.write !== 'boolean') errors.push(`${label} 的 if.write 须为布尔`)
          if (g.if.project !== undefined && !['minigram', 'web'].includes(g.if.project)) errors.push(`${label} 的 if.project 须为 minigram 或 web`)
        }
      }
    })
  }
  return errors
}

export { routingErrors }

// ---- 大脑三张表 ↔ routing.json（4.0.0）----
// 大脑（入口技能 SKILL.md）里环节表、任务路由表、模块表的列固定，内容照 routing.json 抄；
// 两边各写一份就会各自走样，这里逐格比。技能名与产出文档在单元格里用反引号包裹，多个用「、」分隔。
// brainTableErrors(markdown, routing)：三张表都一致返回 []；每条错误以表名开头。
const BRAIN_STAGE_HEADER = ['序号', '环节', '执行技能', '产出文档', '何时进入', '做什么']
const BRAIN_TASK_HEADER = ['id', '任务', '技能', '说明']
const BRAIN_MODULE_HEADER = ['技能', '什么时候加载']

// Markdown 表格：表头行 + 分隔行 + 数据行（到空行或非 | 行为止）；单元格按 | 切开并去掉首尾空白
function markdownTables(markdown) {
  const lines = String(markdown).split(/\r?\n/)
  const isRow = line => /^\s*\|/.test(line)
  const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
  const tables = []
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i]) || !isRow(lines[i + 1] ?? '')) continue
    if (!cells(lines[i + 1]).every(c => /^:?-{3,}:?$/.test(c))) continue
    const rows = []
    let j = i + 2
    while (j < lines.length && isRow(lines[j])) { rows.push(cells(lines[j])); j++ }
    tables.push({ header: cells(lines[i]), rows })
    i = j - 1
  }
  return tables
}
const backtickTokens = cell => [...cell.matchAll(/`([^`]+)`/g)].map(m => m[1])
const headerText = header => `| ${header.join(' | ')} |`

function brainTableErrors(markdown, routing) {
  const errors = []
  const r = routing && typeof routing === 'object' ? routing : {}
  const tables = markdownTables(markdown)
  const find = header => tables.filter(t => t.header.length === header.length && t.header.every((h, i) => h === header[i]))
  const stages = Array.isArray(r.stages) ? r.stages : []
  const tasks = Array.isArray(r.tasks) ? r.tasks : []
  const modules = Array.isArray(r.modules) ? r.modules : []

  const stageTables = find(BRAIN_STAGE_HEADER)
  if (stageTables.length === 0) errors.push(`环节表 找不到表头「${headerText(BRAIN_STAGE_HEADER)}」`)
  for (const table of stageTables) {
    if (stageTables.length > 1) errors.push(`环节表 出现了 ${stageTables.length} 张`)
    if (table.rows.length !== stages.length) errors.push(`环节表 有 ${table.rows.length} 行，routing.json 的 stages 有 ${stages.length} 个环节`)
    const rowOrders = new Set()
    table.rows.forEach((cells, i) => {
      const order = Number(cells[0])
      const stage = stages.find(s => s && s.order === order)
      if (!stage) { errors.push(`环节表 第 ${i + 1} 行的序号「${cells[0]}」不在 routing.json 的 stages 里`); return }
      if (rowOrders.has(order)) errors.push(`环节表 序号 ${order} 出现了不止一次`)
      rowOrders.add(order)
      const skill = backtickTokens(cells[2] ?? '')
      if (skill.length !== 1 || skill[0] !== stage.skill) {
        errors.push(`环节表 序号 ${order} 的执行技能为「${(cells[2] ?? '').trim() || '空'}」，routing.json 为「${stage.skill}」`)
      }
      const produces = backtickTokens(cells[3] ?? '')
      const expected = Array.isArray(stage.produces) ? stage.produces : []
      if (!sameSet(produces, expected)) errors.push(`环节表 序号 ${order} 的产出文档与 routing.json 不一致（差：${diffNames(produces, expected).join('、') || '重复项'}）`)
    })
    for (const s of stages) if (s && !rowOrders.has(s.order)) errors.push(`环节表 缺序号 ${s.order} 的行`)
  }

  const taskTables = find(BRAIN_TASK_HEADER)
  if (taskTables.length === 0) errors.push(`任务路由表 找不到表头「${headerText(BRAIN_TASK_HEADER)}」`)
  for (const table of taskTables) {
    if (taskTables.length > 1) errors.push(`任务路由表 出现了 ${taskTables.length} 张`)
    if (table.rows.length !== tasks.length) errors.push(`任务路由表 有 ${table.rows.length} 行，routing.json 的 tasks 有 ${tasks.length} 条`)
    const rowIds = new Set()
    table.rows.forEach((cells, i) => {
      const id = (cells[0] ?? '').trim()
      const task = tasks.find(t => t && t.id === id)
      if (!task) { errors.push(`任务路由表 第 ${i + 1} 行的 id「${id}」不在 routing.json 的 tasks 里`); return }
      if (rowIds.has(id)) errors.push(`任务路由表 id「${id}」出现了不止一次`)
      rowIds.add(id)
      const skills = backtickTokens(cells[2] ?? '')
      const expected = Array.isArray(task.skills) ? task.skills : []
      if (!sameSet(skills, expected)) errors.push(`任务路由表 ${id} 的技能与 routing.json 不一致（差：${diffNames(skills, expected).join('、') || '重复项'}）`)
    })
    for (const t of tasks) if (t && !rowIds.has(t.id)) errors.push(`任务路由表 缺 id「${t.id}」的行`)
  }

  const moduleTables = find(BRAIN_MODULE_HEADER)
  if (moduleTables.length === 0) errors.push(`模块表 找不到表头「${headerText(BRAIN_MODULE_HEADER)}」`)
  for (const table of moduleTables) {
    if (moduleTables.length > 1) errors.push(`模块表 出现了 ${moduleTables.length} 张`)
    const firstCol = table.rows.map(c => (c[0] ?? '').trim())
    const bare = firstCol.filter(c => !/^`[^`]+`$/.test(c))
    if (bare.length > 0) errors.push(`模块表 第一列须写成反引号包裹的技能名：${bare.join('、')}`)
    const names = [...new Set(firstCol.flatMap(backtickTokens))]
    const expected = [...new Set(modules.map(m => m && m.skill).filter(Boolean))]
    if (!sameSet(names, expected)) errors.push(`模块表 的技能集合与 routing.json 的 modules 不一致（差：${diffNames(names, expected).join('、') || '重复项'}）`)
  }
  return errors
}

export { brainTableErrors }

// ---- 发布编排（4.2.0）----
// flow-release 是发布套的协调入口：它的「场景编排」表把每个场景指到 routing.json 的任务 id 上，读者从场景
// 找到任务、再从入口的任务路由表找到技能。任务 id 两边各写一份就会各自走样，这里逐格比：恰好一张表头为
// 「场景 | 任务 id | 说明」的表，第二列是反引号包裹的任务 id（多个用「、」分隔），每个 id 都在 tasks 里。
// releaseFlowErrors(markdown, routing)：一致返回 []；每条错误以「场景编排表」开头。正文为空（技能还没写）、
// routing 无效时不在这里报——它们各自有专门的断言。代码围栏里的示例表不算。
const RELEASE_SCENARIO_HEADER = ['场景', '任务 id', '说明']

function releaseFlowErrors(markdown, routing) {
  if (!isText(markdown)) return []
  if (!routing || typeof routing !== 'object' || Array.isArray(routing) || !Array.isArray(routing.tasks)) return []
  const ids = routing.tasks.map(t => t && t.id).filter(isText)
  // 去掉代码围栏（``` 或 ~~~）里的行：教人怎么写这张表的示例不算正文里的表
  const lines = []
  let fence = ''
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^\s*(`{3,}|~{3,})/.exec(line)
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = ''
      continue
    }
    if (m) { fence = m[1]; continue }
    lines.push(line)
  }
  const isScenario = t => t.header.includes('场景') || t.header.includes('任务 id')
  const candidates = markdownTables(lines.join('\n')).filter(isScenario)
  const exact = candidates.filter(t => sameSet(t.header, RELEASE_SCENARIO_HEADER) && t.header.length === RELEASE_SCENARIO_HEADER.length)
  const errors = []
  if (candidates.length === 0) errors.push(`场景编排表 找不到表头「${headerText(RELEASE_SCENARIO_HEADER)}」`)
  for (const t of candidates) {
    if (exact.includes(t)) continue
    errors.push(`场景编排表 的列应为「${headerText(RELEASE_SCENARIO_HEADER)}」，实际「${headerText(t.header)}」`)
  }
  if (exact.length > 1) errors.push(`场景编排表 出现了 ${exact.length} 张`)
  for (const table of exact) {
    if (table.rows.length === 0) errors.push('场景编排表 没有数据行')
    table.rows.forEach((cells, i) => {
      if (cells.length !== RELEASE_SCENARIO_HEADER.length) {
        errors.push(`场景编排表 第 ${i + 1} 行有 ${cells.length} 列，应为 ${RELEASE_SCENARIO_HEADER.length} 列`)
        return
      }
      const cell = cells[1]
      const tokens = backtickTokens(cell)
      const bare = cell.replace(/`[^`]+`/g, '').replace(/[、\s]/g, '')
      if (tokens.length === 0 && bare === '') { errors.push(`场景编排表 第 ${i + 1} 行没有任务 id`); return }
      if (bare !== '') {
        errors.push(`场景编排表 第 ${i + 1} 行的任务 id 须写成反引号包裹的 id（多个用「、」分隔）：「${cell}」`)
        return
      }
      for (const id of tokens) if (!ids.includes(id)) errors.push(`场景编排表 第 ${i + 1} 行引用了 routing.json 里没有的任务 id「${id}」`)
    })
  }
  return errors
}

export { releaseFlowErrors }

// ---- 技能写作约定（4.0.0）----
// 阶段技能固定七个二级标题、模块技能固定三个（顺序不限，可另加标题）；description 折叠空白后不超过 300 字符、
// 以「。」结尾且恰好三句；阶段技能以「环节 N·」开头（N = routing.json 的 order），非阶段技能不以「环节」开头。
// writingConventionErrors(skillTexts, routing)：skillTexts 是 { 技能目录名: SKILL.md 全文 }；无问题返回 []。
const STAGE_HEADINGS = ['何时进入', '前置条件', '步骤', '产出文档', '完成判据', '用到的技能', '下一步']
const MODULE_HEADINGS = ['适用范围', '代码审查清单', '相关规则']
const DESCRIPTION_MAX = 300

// frontmatter 的 description：折叠块（description: > 之后各个缩进行）与单行（description: …）两种写法都认；找不到返回 null
function frontmatterDescription(skillText) {
  const fm = typeof skillText === 'string' && skillText.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!fm) return null
  const lines = fm[1].split(/\r?\n/)
  const i = lines.findIndex(l => /^description:/.test(l))
  if (i < 0) return null
  const first = lines[i].replace(/^description:/, '').trim()
  if (!/^[>|][-+]?$/.test(first)) return first
  const folded = []
  for (let j = i + 1; j < lines.length && /^[ \t]+/.test(lines[j]); j++) folded.push(lines[j].trim())
  return folded.join(' ')
}

function writingConventionErrors(skillTexts, routing) {
  const errors = []
  const r = routing && typeof routing === 'object' ? routing : {}
  const texts = skillTexts && typeof skillTexts === 'object' ? skillTexts : {}
  const flow = isStrArray(r.layers?.flow) ? r.layers.flow : []
  const module = isStrArray(r.layers?.module) ? r.layers.module : []
  const stages = Array.isArray(r.stages) ? r.stages : []
  for (const name of new Set([...Object.keys(texts), ...flow, ...module])) {
    const text = texts[name]
    if (typeof text !== 'string') { errors.push(`${name}: 读不到 SKILL.md`); continue }
    const raw = frontmatterDescription(text)
    if (raw == null) errors.push(`${name}: frontmatter 里找不到 description`)
    // 缺描述时标题照查：一次把问题报全，不让改的人改一处再跑一遍
    const description = (raw ?? '').replace(/\s+/g, ' ').trim()
    if (description.length > DESCRIPTION_MAX) errors.push(`${name}: description 折叠空白后 ${description.length} 字符，超过 ${DESCRIPTION_MAX} 字符上限`)
    if (raw != null) {
      if (!description.endsWith('。')) errors.push(`${name}: description 须以「。」结尾`)
      const sentences = description.split('。').filter(s => s.trim().length > 0)
      if (sentences.length !== 3) errors.push(`${name}: description 须为三句（做什么、何时用、边界），实际 ${sentences.length} 句`)
      if (!flow.includes(name) && description.startsWith('环节')) errors.push(`${name}: 只有阶段技能（flow-*）的描述以「环节」开头`)
    }
    if (!flow.includes(name) && !module.includes(name)) continue
    const headings = new Set(text.split(/\r?\n/).filter(l => /^## /.test(l)).map(l => l.replace(/^## /, '').trim()))
    if (flow.includes(name)) {
      const stage = stages.find(s => s && s.skill === name)
      if (!stage) errors.push(`${name}: routing.json 的 stages 里没有这个环节`)
      else if (raw != null && !description.startsWith(`环节 ${stage.order}·`)) errors.push(`${name}: description 须以「环节 ${stage.order}·」开头（与 routing.json 的 order 一致）`)
      for (const h of STAGE_HEADINGS) if (!headings.has(h)) errors.push(`${name}: 缺固定标题「## ${h}」`)
    }
    if (module.includes(name)) {
      for (const h of MODULE_HEADINGS) if (!headings.has(h)) errors.push(`${name}: 缺固定标题「## ${h}」`)
    }
  }
  return errors
}

// ---- 执行规则一致（4.0.0 复审）----
// flow-backend / flow-frontend 的「## 执行规则」必须逐字相同：两段曾只差前后端示例句，改一处容易不同步；
// 合规门核验的是 Skill 调用记录，不读正文，两段留在阶段技能里是为了随技能一起加载。
function sectionByHeading(markdown, heading) {
  if (typeof markdown !== 'string') return null
  const lines = markdown.split(/\r?\n/)
  const start = lines.findIndex(l => l.trim() === `## ${heading}`)
  if (start < 0) return null
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l))
  return lines.slice(start + 1, end === -1 ? lines.length : end).join('\n').trim()
}

function executionRuleSyncErrors(skillTexts) {
  const texts = skillTexts && typeof skillTexts === 'object' ? skillTexts : {}
  const names = ['flow-backend', 'flow-frontend']
  const sections = {}
  const errors = []
  for (const name of names) {
    const section = sectionByHeading(texts[name], '执行规则')
    if (section == null) errors.push(`${name}: 缺「## 执行规则」小节`)
    else sections[name] = section
  }
  if (errors.length === 0 && sections['flow-backend'] !== sections['flow-frontend']) {
    errors.push('flow-backend / flow-frontend 的「## 执行规则」须逐字相同（改一处要两处同改）')
  }
  return errors
}

// ---- 参考文件孤儿（4.0.0 复审）----
// 每个技能 references/ 下的文件须在本技能自己的 SKILL.md 或其他参考文件中出现（按文件名含 .md 匹配）；
// 只在本技能范围内查：不同技能可有同名参考文件（如 flow-test 与 flow-review 都有 report-format.md），跨技能查会互相掩盖。
// orphanReferenceErrors(skills)：skills 是 { 技能名: { 相对技能目录的 md 路径: 文本 } }；无问题返回 []。
function orphanReferenceErrors(skills) {
  const errors = []
  for (const [skill, files] of Object.entries(skills || {})) {
    if (!files || typeof files !== 'object') continue
    for (const [rel] of Object.entries(files)) {
      if (!/^references\/.+\.md$/.test(rel)) continue
      const base = rel.split('/').pop()
      const referenced = Object.entries(files).some(([other, text]) =>
        other !== rel && typeof text === 'string' && text.includes(base))
      if (!referenced) errors.push(`${skill}: ${rel} 没有被本技能的 SKILL.md 或其他参考文件引用`)
    }
  }
  return errors
}

export { writingConventionErrors, executionRuleSyncErrors, orphanReferenceErrors }

// ---- 插件 README 的技能清单 ↔ routing.json 的 layers（4.0.0）----
// README 按层分五节（### 入口 / ### 阶段 / ### 模块 / ### 手册 / ### 工具），每节一张表、第一列是反引号包裹的技能名；
// 与 layers 对不上就是新增或改名技能时漏改了 README。pluginReadmeLayerErrors(readmeText, layers)：无问题返回 []。
const README_LAYERS = [['入口', 'brain'], ['阶段', 'flow'], ['模块', 'module'], ['手册', 'guide'], ['工具', 'tool']]

function pluginReadmeLayerErrors(readmeText, layers) {
  const errors = []
  const lines = String(readmeText ?? '').split(/\r?\n/)
  for (const [label, key] of README_LAYERS) {
    // 层标题允许带括号计数后缀（### 阶段（7 个））
    const heading = new RegExp(`^### ${label}(?:[（(][^（）()\\n]*[）)])?[ \\t]*$`)
    const start = lines.findIndex(l => heading.test(l))
    if (start < 0) { errors.push(`插件 README.md: 找不到「### ${label}」层标题`); continue }
    let end = lines.length
    for (let i = start + 1; i < lines.length; i++) {
      if (/^#{1,3} /.test(lines[i])) { end = i; break }
    }
    const firstCol = lines.slice(start + 1, end).filter(l => /^\s*\|/.test(l)).map(l => l.trim().replace(/^\|/, '').split('|')[0].trim())
    const names = [...new Set(firstCol.filter(c => /^`[^`]+`$/.test(c)).map(c => c.slice(1, -1)))]
    const expected = Array.isArray(layers?.[key]) ? layers[key] : []
    if (!sameSet(names, expected)) errors.push(`插件 README.md: 「### ${label}」下的技能与 layers.${key} 不一致（差：${diffNames(names, expected).join('、') || '重复项'}）`)
  }
  return errors
}

export { pluginReadmeLayerErrors }
