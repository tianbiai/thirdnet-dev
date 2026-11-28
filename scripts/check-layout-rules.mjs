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
