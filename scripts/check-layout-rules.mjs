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

export { frontmatterNameError, frontmatterVersion }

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

// 过期说法：框架 / 模板侧已经改掉、技能里却容易照旧口径再写回去的地方（3.5.1 整体审查修过一批，
// 根因都是同一事实在多个技能里各写一份，框架改了插件没跟上）。每条规则给三样：
//   hit    命中正则（行内出现即命中）
//   exempt 豁免正则（同一行出现即不算——写明否定的句子可以提旧说法）；null 表示没有豁免
//   exemptBefore  true 时豁免词须出现在命中之前（默认整行任一位置都算）：豁免词跟在命中后面的，
//                 可能只是句子的另一半（「任意 前缀均可；旧前缀已失效」——整句仍是错口径）
//   why    报出的原因（写清现行口径，改的人不用再翻别处）
// staleClaimErrors(sources)：sources 是 { 路径: 文本 }，逐行判断，返回「路径:行号 原因」。
const NOT_ISO = /不是|非(?=\s*ISO)|没有|不带|不含|不用|不要|不使用|禁止|而非/
// 「独立脚手架」豁免：thirdnet-digital-twin 的独立工程是单一 tsconfig，那里的 vue-tsc --noEmit 是有效的
const NOT_WEB_TYPECHECK = /不是|空跑|不适用|只适用|无效|失效|不要|禁止|而非|没有|不会|不对|小程序|minigram|uni-?app|mp-weixin|独立脚手架/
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
    why: '测试技能已合并为统一的 e2e-testing（3.6.0，两条通道由 detect 自动识别）：不要再写旧技能名 test-automation / e2e-test-generator（更新日志的历史行除外）' },
  // 小程序用例的现行口径（3.7.0）：运行时可选（微信开发者工具为默认、产品的最终形态；H5 为界面演示），
  // 一套用例两个运行时，跑哪端由底座决定——「只跑 H5」「微信运行时自动化不做」是 12-02 被改判的旧口径
  { hit: /小程序(用例|界面用例)[^\n。]{0,12}(只|仅)?跑(在)?\s*H5|微信运行时自动化\s*(不做|不采用)/, exempt: /CHANGELOG|原口径|改判|历史/,
    why: '小程序用例的运行时可选，默认微信（3.7.0 起，H5 只作界面演示）：不要再写「小程序用例只跑 H5」的旧口径；提旧说法须在同一行写明是历史口径或已改判' },
  // 外部技能的调用名（3.7.1）：只认「裸名或其所属插件的 `插件名:技能名` 前缀名」，`thirdnet-fullstack:` 旧前缀已失效——
  // 「任意 `插件名:` 前缀均可」会让代理按可用技能列表里没有的调用名去调，Skill 调用直接失败
  // 豁免词须在命中之前：跟在后面的「旧 / 失效」往往只是句子的另一半（「任意 前缀均可；旧前缀已失效」整句仍是错口径）
  { hit: /任意\s*`?插件名:`?\s*前缀/, exempt: /不要|禁止|不再|删掉|删去|旧|失效|历史|改判|原口径|CHANGELOG/, exemptBefore: true,
    why: '外部技能的调用名是「裸名或其所属插件的 `插件名:技能名` 前缀名」（协调技能「技能加载纪律」、hooks/skill-gate.mjs）；`thirdnet-fullstack:` 旧前缀已失效——不要再写「任意 `插件名:` 前缀均可」' },
  // 详情接口的返回类型（3.7.1）：前端 `{Entity}Detail` ↔ 后端 `{Entity}Detail{Endpoint}Map`；写「返回 Item」会让前端契约少一个类型
  { hit: /get\w*Detail\(\)[^\n。]{0,10}返回\s*`?(?:\{Entity\})?Item\b/, exempt: /CHANGELOG|原口径|改判|历史|已改|不再|不要|禁止/,
    why: '详情接口的返回类型是 `{Entity}Detail`（前端）↔ `{Entity}Detail{Endpoint}Map`（后端），不是 `{Entity}Item`（3.7.1 起）；不要再写「getXxxDetail() 返回 Item」' },
  // ---- 3.7.3：对照框架仓源码整体审核后加的四条 ----
  // 小程序 web-view 取址：域名白名单已删除，改为 ?app_id= 反查（uniapp-template-setup）
  { hit: /webviewAllowlist|isAllowedWebUrl/, exempt: /已删除|已随白名单删除|无\s*`?webviewAllowlist|不要|禁止|不再|原口径|历史口径|旧口径|CHANGELOG/,
    why: '小程序 web-view 没有域名白名单：`config/webviewAllowlist.ts` 与 `isAllowedWebUrl` 已随白名单删除，取址是 `?app_id=` 经 `utils/appJump.ts` 的 `resolveWebviewUrl(apps, appId)` 反查（只放行 https）' },
  // Admin 模板的 Mock 开关是 @/config 导出的常量，框架仓里没有 isMockEnabled
  { hit: /isMockEnabled/, exempt: /不要|禁止|不再|已删|已改|改名|原口径|历史口径|旧口径|CHANGELOG/,
    why: 'Admin 模板的 Mock 开关是 `@/config` 导出的常量 `MOCK_ENABLED`，框架里没有 `isMockEnabled`——条件渲染写 `v-if="MOCK_ENABLED"`' },
  // e2e 骨架的请求写法：ThirdNet 端点只有 GET / POST，删除与状态变更也是 POST（e2e-testing）
  { hit: /request\.(?:delete|put)\(/, exempt: /不要|禁止|不再|原口径|历史口径|旧口径|CHANGELOG/,
    why: 'ThirdNet 端点只有 GET / POST（删除、状态变更也是 POST），e2e 骨架没有 `request.delete` / `request.put`——用 `adminApi.postRaw(url, body)`' },
]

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
