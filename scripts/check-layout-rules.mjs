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
