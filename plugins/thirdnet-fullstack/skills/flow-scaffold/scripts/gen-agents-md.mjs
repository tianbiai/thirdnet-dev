#!/usr/bin/env node
// flow-scaffold：在项目根生成 / 刷新 AGENTS.md 里「任务 → 该加载的技能」一段，内容取自插件根 routing.json。
// 宿主每次会话（含子代理）都会加载 AGENTS.md，技能不必依赖自动触发；重复执行只替换自己那一段。
//
// 用法：
//   node gen-agents-md.mjs [--root <项目根>] [--routing <routing.json>] [--stdout]
//     --root     项目根，默认当前目录
//     --routing  路由清单，默认插件根的 routing.json（主要供测试用）
//     --stdout   只把路由段打印到标准输出，不写任何文件
//   项目根已有 CLAUDE.md 且没有 @AGENTS.md 时，在它末尾补这一行（Claude Code 由此读到 AGENTS.md）；
//   没有 CLAUDE.md 时不创建（Claude Code 默认读项目里的 AGENTS.md）。
//
// 退出码：0 成功；1 routing.json 缺失或不合法；2 用法错误。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '1.0.0';

export const START = '<!-- thirdnet-fullstack:routing start -->';
export const END = '<!-- thirdnet-fullstack:routing end -->';

const isText = v => typeof v === 'string' && v.trim() !== '';
const cell = s => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

class UsageError extends Error {}

// 路由段：两张表的每一行都来自清单的 tasks（任务 → 技能）与 modules（写或改什么 → 加载哪个）
export function renderRoutingBlock(routing) {
  const tasks = Array.isArray(routing && routing.tasks) ? routing.tasks : [];
  const modules = Array.isArray(routing && routing.modules) ? routing.modules : [];
  if (tasks.length === 0 || modules.length === 0) throw new Error('路由清单不合法：tasks / modules 须为非空数组');
  const taskRows = tasks.filter(t => t && isText(t.task) && Array.isArray(t.skills) && t.skills.length > 0)
    .map(t => `| ${cell(t.task)} | ${t.skills.map(s => `\`${s}\``).join('、')} |`);
  const moduleRows = modules.filter(m => m && isText(m.skill) && isText(m.loads))
    .map(m => `| ${cell(m.loads)} | \`${m.skill}\` |`);
  return [
    START,
    '## 技能路由',
    '',
    '本仓库用 `thirdnet-fullstack` 插件开发。开始一项任务前，先用 Skill 工具加载下表对应的技能（调用名 `thirdnet-fullstack:<技能名>`），再动手；同时匹配几行就都加载，拿不准就加载 `thirdnet-fullstack:thirdnet-fullstack`，由它分流。',
    '',
    '| 要做的事 | 先加载 |',
    '|---|---|',
    ...taskRows,
    '',
    '写到对应代码时再加载：',
    '',
    '| 写或改 | 加载 |',
    '|---|---|',
    ...moduleRows,
    END,
  ].join('\n');
}

// 把路由段放进 AGENTS.md：没有文件就新建（标题 + 路由段）；有标记就只换那一段；没标记就追加在末尾。换行跟随原文件
export function upsertBlock(existing, block) {
  if (existing === null || existing === undefined) return `# AGENTS.md\n\n${block}\n`;
  const eol = existing.includes('\r\n') ? '\r\n' : '\n';
  const blockEol = eol === '\n' ? block : block.split('\n').join(eol);
  const re = new RegExp(`${escapeRe(START)}[\\s\\S]*?${escapeRe(END)}`);
  if (re.test(existing)) return existing.replace(re, () => blockEol);
  const head = existing.replace(/(\r?\n)+$/, '');
  return `${head.trim() ? head : '# AGENTS.md'}${eol}${eol}${blockEol}${eol}`;
}

// 项目根已有 CLAUDE.md 且没有 @AGENTS.md 时补一行；没有这个文件就不动
function bridgeClaudeMd(root) {
  const file = path.join(root, 'CLAUDE.md');
  if (!fs.existsSync(file)) return '项目根没有 CLAUDE.md，不创建（Claude Code 默认读 AGENTS.md）';
  const text = fs.readFileSync(file, 'utf8');
  if (/^@AGENTS\.md[ \t]*\r?$/m.test(text)) return 'CLAUDE.md 已有 @AGENTS.md，不动';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  fs.writeFileSync(file, `${text.replace(/(\r?\n)+$/, '')}${eol}${eol}@AGENTS.md${eol}`, 'utf8');
  return 'CLAUDE.md 已存在：末尾补了一行 @AGENTS.md（Claude Code 由此读到 AGENTS.md）';
}

const USAGE = '用法：gen-agents-md.mjs [--root <项目根>] [--routing <routing.json>] [--stdout]';

function parseArgs(argv) {
  const opts = {
    root: process.cwd(),
    routing: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'routing.json'),
    stdout: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--stdout') opts.stdout = true;
    else if (a === '--root' || a === '--routing') {
      if (argv[i + 1] === undefined) throw new UsageError(`${a} 后面要跟一个路径`);
      opts[a.slice(2)] = path.resolve(argv[++i]);
    } else throw new UsageError(`不认识的参数：${a}`);
  }
  return opts;
}

function main(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    console.error(`${USAGE}\n${e.message}`);
    return 2;
  }
  let block;
  try { block = renderRoutingBlock(JSON.parse(fs.readFileSync(opts.routing, 'utf8'))); } catch (e) {
    console.error(`错误：读不到路由清单 ${opts.routing}（${e.message}）`);
    return 1;
  }
  if (opts.stdout) { process.stdout.write(block + '\n'); return 0; }

  const file = path.join(opts.root, 'AGENTS.md');
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const next = upsertBlock(existing, block);
  if (next !== existing) fs.writeFileSync(file, next, 'utf8');
  console.log(existing === null ? '已新建 AGENTS.md（任务 → 该加载的技能）'
    : existing.includes(START) ? '已刷新 AGENTS.md 的路由段' : 'AGENTS.md 已有内容：路由段追加在末尾');
  console.log(bridgeClaudeMd(opts.root));
  return 0;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exit(main(process.argv.slice(2)));
