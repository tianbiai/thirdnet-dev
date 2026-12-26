#!/usr/bin/env node
// tool-svn-release：SVN 提交 / 忽略规则 / 按需建发布分支 / 合并 / 打标签 / 发布日志。
// 零依赖，解析 svn 的 --xml 输出（不受本地化影响）。写操作默认只出计划，带 --yes 才执行。
//
// 用法：
//   node svn-release.mjs status [--path <wc>] [--layout trunk|sibling] [--json]
//   node svn-release.mjs ignores check [--path <wc>]
//   node svn-release.mjs ignores ensure [--path <wc>] [--yes]
//   node svn-release.mjs commit plan [--path <wc>] [--paths <路径,路径>] [--message <msg>] [--allow-no-changelog] [--json]
//   node svn-release.mjs commit apply --yes [--path <wc>] [--paths <路径,路径>] [--message <msg>] [--allow-no-changelog]
//   node svn-release.mjs branch list [--path <wc>] [--layout ...]
//   node svn-release.mjs branch create [--path <wc>] [--name release-YYYYMMDD] [--from main|<branch>] [--rev N] [--yes]
//   node svn-release.mjs merge plan --from <branch|url> [--path <wc>] [--json]
//   node svn-release.mjs merge apply --yes --from <branch|url> [--path <wc>]
//   node svn-release.mjs tag create --name <tag> [--path <wc>] [--rev N] [--yes]
//   node svn-release.mjs log --from rA --to rB [--path <wc>] [--json]
//   任何命令都可加 --password-from-stdin：密码从本脚本的标准输入读（用户用环境变量 SVN_USERNAME 指定），不落盘、不进日志
//
// 退出码：0 成功；1 用法或 svn 错误；2 计划有阻断（冲突 / 密钥 / 需要 --yes / 落后远端）。
// status 有冲突或落后远端时退出码 2；ignores ensure --yes 在有目录还没入库（部分写入）时退出码 2，待办会打印出来。密钥值永不输出。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.4.1';

export const GLOBAL_IGNORES = [
  'bin', 'obj', '.vs', '*.user', '*.lscache', 'uploads', 'node_modules', 'dist',
  'test-results', 'playwright-report', '.env.local',
  'appsettings.Development.json', 'appsettings.Production.json', '.mcp.json',
  // ZCode 的工作区配置目录：tool-mcp 在 ZCode 上把数据库连接串写进 .zcode/config.json，按目录名整体忽略
  '.zcode',
];
export const DIR_IGNORES = { deploy: ['.env'], config: ['env'] };
const REJECT_BASENAMES = new Set(['.env', '.env.local', 'appsettings.Development.json', 'appsettings.Production.json', '.mcp.json']);
const REJECT_EXT = /\.(pfx|p12|pem|key|jks|keystore)$/i;
const COMMIT_TYPES = ['feat', 'fix', 'config', 'docs', 'release', 'chore'];
// 「改了代码却没更新 changelog / spec」只认这些源文件扩展名（与 references/svn-conventions.md 的清单一致）；
// json / xml / md 等不算：清单、锁文件、文档的改动不该被这条拦住
export const CODE_EXT = /\.(cs|ts|tsx|js|jsx|mjs|cjs|vue|html|htm|wxml|wxss|cshtml|razor|css|scss|less|py|sql|ps1|sh)$/i;
const TOKEN_PATTERNS = [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, /\bghp_[A-Za-z0-9]{20,}\b/, /\bsk-[A-Za-z0-9]{20,}\b/];

export class SvnError extends Error {}

const normalizeRel = p => String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
const decodeXml = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export function formatDate(date = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}`;
}

// ---- 输出 / 参数 ----

function parseArgv(argv) {
  const positional = [];
  const opts = {};
  const valueFlags = new Set(['path', 'paths', 'layout', 'message', 'name', 'from', 'rev', 'to', 'out']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (valueFlags.has(key)) {
        if (i + 1 >= argv.length) throw new SvnError(`--${key} 缺少取值`);
        opts[key] = argv[++i];
      } else {
        opts[key] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, opts };
}

// ---- svn 执行 ----

// 凭据：默认用本机 svn 客户端缓存认证。显式给用户时用环境变量 SVN_USERNAME；密码只经标准输入交给 svn
// （SVN_RELEASE_PASSWORD 由本脚本在收到 --password-from-stdin 时从自己的标准输入读入后放在这里），
// 不进命令行参数、不写文件（--no-auth-cache）、不进日志。所有调用都带 --non-interactive，认证缺失时直接报错而不是卡在提示上。
export function svnAuthArgs(env) {
  const extra = ['--non-interactive'];
  if (env.SVN_USERNAME) extra.push('--username', env.SVN_USERNAME);
  if (env.SVN_RELEASE_PASSWORD !== undefined) extra.push('--password-from-stdin', '--no-auth-cache');
  return extra;
}

export function makeSvnRunner(env = process.env) {
  const cmd = env.SVN_RELEASE_SVN;
  let base;
  if (!cmd) base = ['svn'];
  else if (/\.(mjs|cjs|js)$/i.test(cmd)) base = [process.execPath, cmd];
  else base = [cmd];
  // 全局选项放在子命令之后：svn 允许，测试里的假 svn 桩也能继续按下标取参数
  const extra = svnAuthArgs(env);
  const password = env.SVN_RELEASE_PASSWORD !== undefined ? String(env.SVN_RELEASE_PASSWORD) : undefined;
  return (args, opts = {}) => spawnSync(base[0], [...base.slice(1), ...args, ...extra], {
    encoding: 'utf8',
    cwd: opts.cwd,
    input: opts.input !== undefined ? opts.input : password,
    env: { ...process.env, ...(opts.env || {}) },
    maxBuffer: 64 * 1024 * 1024,
  });
}

function runSvn(run, args, opts = {}) {
  const r = run(args, opts);
  if (r.error) throw new SvnError(`无法执行 svn：${r.error.message}`);
  if (r.status !== 0 && !opts.allowFail) {
    const err = (r.stderr || r.stdout || '').trim();
    throw new SvnError(`svn ${args.slice(0, 2).join(' ')} 失败（退出码 ${r.status}）：${err}`);
  }
  return r;
}

// ---- 纯解析与规划函数 ----

export function detectLayout(url, override) {
  let u = String(url ?? '').trim();
  if (!u) throw new SvnError('缺少 SVN URL（工作副本是否未纳入版本控制？）');
  if (override && override !== 'trunk' && override !== 'sibling') throw new SvnError('--layout 只能是 trunk 或 sibling');
  if (override === 'trunk' || override === 'sibling') {
    const segs = u.replace(/^[a-z+]+:\/\//i, '').split('/').filter(Boolean);
    const last = segs[segs.length - 1] || '';
    if (override === 'trunk') {
      const idx = segs.lastIndexOf('trunk');
      const bidx = segs.lastIndexOf('branches');
      const tidx = segs.lastIndexOf('tags');
      let cut = -1;
      if (idx >= 0) cut = idx; else if (bidx >= 0) cut = bidx; else if (tidx >= 0) cut = tidx;
      const prefix = u.replace(/\/+$/, '').split('/');
      // 保留协议与空段，按 URL 构造 projectRoot 更可靠
      const root = cut >= 0 ? prefix.slice(0, prefix.length - (segs.length - cut)).join('/') : u.replace(/\/+$/, '');
      return { layout: 'trunk', url: u, projectRoot: root, mainUrl: `${root}/trunk`, projectName: '', parentUrl: '', branchName: '' };
    }
    const parentUrl = u.replace(/\/+$/, '').split('/').slice(0, -1).join('/');
    const projectName = String(last).split('.')[0];
    return { layout: 'sibling', url: u, projectRoot: '', mainUrl: `${parentUrl}/${projectName}`, projectName, parentUrl, branchName: last };
  }
  const clean = u.replace(/\/+$/, '');
  const parts = clean.split('/');
  const segs = clean.replace(/^[a-z+]+:\/\//i, '').split('/').filter(Boolean);
  const trunkIdx = segs.lastIndexOf('trunk');
  const branchesIdx = segs.lastIndexOf('branches');
  const tagsIdx = segs.lastIndexOf('tags');
  if (trunkIdx >= 0 || branchesIdx >= 0 || tagsIdx >= 0) {
    const cut = Math.max(trunkIdx, branchesIdx, tagsIdx);
    const drop = segs.length - cut;
    const projectRoot = parts.slice(0, parts.length - drop).join('/');
    const branchName = branchesIdx >= 0 && segs[branchesIdx + 1] ? segs.slice(branchesIdx + 1).join('/') : (tagsIdx >= 0 && segs[tagsIdx + 1] ? segs.slice(tagsIdx + 1).join('/') : '');
    return { layout: 'trunk', url: clean, projectRoot, mainUrl: `${projectRoot}/trunk`, projectName: '', parentUrl: '', branchName };
  }
  const last = parts[parts.length - 1];
  const parentUrl = parts.slice(0, -1).join('/');
  const projectName = last.split('.')[0];
  return { layout: 'sibling', url: clean, projectRoot: '', mainUrl: `${parentUrl}/${projectName}`, projectName, parentUrl, branchName: last };
}

export function validateBranchName(name) {
  const n = String(name ?? '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n)) throw new SvnError(`分支名不合法：'${name}'（只允许字母、数字、.、_、-，且不能以符号开头）`);
  return n;
}

export function branchUrlFor(info, name) {
  const n = validateBranchName(name);
  if (info.layout === 'trunk') return `${info.projectRoot}/branches/${n}`;
  const suffix = n.startsWith('release-') ? n.slice('release-'.length) : n;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(suffix)) throw new SvnError(`分支名不合法：'${name}'`);
  return `${info.parentUrl}/${info.projectName}.Release-${suffix}`;
}

export function resolveBranchUrl(info, ref) {
  const r = String(ref ?? '').trim();
  if (/^[a-z+]+:\/\//i.test(r) || r.startsWith('^/')) return r;
  if (r === 'main' || r === 'trunk') return info.mainUrl;
  return branchUrlFor(info, r);
}

export function parseSvnInfoXml(xml) {
  const text = String(xml ?? '');
  const entryTag = /<entry\b[^>]*>/.exec(text);
  const revision = entryTag ? (/\brevision="(\d+)"/.exec(entryTag[0]) || [])[1] || '' : '';
  // <commit revision>：该路径最后一次被改动的修订号（只用于显示；是否落后要看 svn status -u，见 outdatedEntries）
  const lastChanged = (/<commit\b[^>]*\brevision="(\d+)"/.exec(text) || [])[1] || '';
  const tag = name => {
    const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(text);
    return m ? decodeXml(m[1]).trim() : '';
  };
  return { url: tag('url'), revision, lastChanged, wcRoot: tag('wcroot-abspath'), repoRoot: tag('root'), relativeUrl: tag('relative-url') };
}

export function parseSvnStatusXml(xml) {
  const text = String(xml ?? '');
  const entries = [];
  const re = /<entry\s+path="([^"]*)"[^>]*>([\s\S]*?)<\/entry>/g;
  let m;
  const attrOf = (attrs, name) => (new RegExp(`\\b${name}="([^"]+)"`).exec(attrs) || [])[1] || 'none';
  while ((m = re.exec(text))) {
    const body = m[2];
    const wc = /<wc-status\b([^>]*)>/.exec(body);
    const attrs = wc ? wc[1] : '';
    const item = attrOf(attrs, 'item');
    const props = attrOf(attrs, 'props');
    const treeConflicted = /tree-conflicted="true"/.test(attrs);
    // repos-status 只在 svn status -u（联系版本库）的输出里有：远端相对本地有变化时 item / props 不是 none
    const repos = /<repos-status\b([^>]*)>/.exec(body);
    entries.push({
      path: decodeXml(m[1]), item, props, treeConflicted,
      reposItem: repos ? attrOf(repos[1], 'item') : '',
      reposProps: repos ? attrOf(repos[1], 'props') : '',
    });
  }
  return entries;
}

// svn status -u 的输出里，远端有、本地没有的条目（别人提交了新的改动）。传普通 status 的 XML 时 repos-status 不存在，返回空
export function outdatedFromStatus(entries) {
  return (Array.isArray(entries) ? entries : [])
    .filter(e => (e.reposItem && e.reposItem !== 'none') || (e.reposProps && e.reposProps !== 'none'))
    .map(e => e.path);
}

export function parseSvnListXml(xml) {
  const names = [];
  const re = /<entry\b[^>]*>([\s\S]*?)<\/entry>/g;
  let m;
  while ((m = re.exec(String(xml ?? '')))) {
    const n = /<name>([^<]*)<\/name>/.exec(m[1]);
    if (n) names.push(decodeXml(n[1]).trim());
  }
  return names;
}

export function classifyRejected(relPath) {
  const norm = normalizeRel(relPath);
  const base = norm.split('/').pop() || '';
  const segs = norm.split('/').filter(Boolean);
  if (segs.includes('.zcode')) return 'ZCode 工作区配置 .zcode/ 不入库（tool-mcp 在里面写数据库连接串）';
  if (segs.includes('config') && segs.includes('env')) return '配置文件填写件目录 config/env/ 不入库';
  if (/(^|\/)deploy\/\.env$/.test(norm)) return 'deploy/.env 不入库';
  if (REJECT_BASENAMES.has(base)) return `拒绝提交的文件 ${base}`;
  if (REJECT_EXT.test(base)) return '证书/私钥文件不入库';
  return null;
}

export function scanSecretText(text, relPath) {
  const hits = [];
  const content = String(text ?? '');
  const norm = normalizeRel(relPath);
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(content)) hits.push('包含私钥块');
  for (const re of TOKEN_PATTERNS) if (re.test(content)) hits.push('包含疑似访问令牌');
  if (/(^|\/)(\.env($|\.)|deploy\/\.env|config\/)/.test(norm) || /\.env$/i.test(norm)) {
    for (const line of content.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!m) continue;
      const key = m[1], val = m[2].trim();
      if (!/(PASSWORD|SECRET|TOKEN|PRIVATE|CONNECTION|API_KEY|SIGNING)/i.test(key)) continue;
      // 占位：空值、CHANGE_ME，或值里任何位置带 <…>。后者是连接串的写法——
      // Host=postgres;Port=5432;Password=<DB_PASSWORD> 整体不是占位，但其中的密码是，不能当成明文拦下。
      if (!val || /^CHANGE_ME$/i.test(val) || /<[^<>]*>/.test(val)) continue;
      hits.push(`键 ${key} 有非占位值`);
    }
  }
  return hits;
}

export function committedRevision(output) {
  const m = /Committed revision (\d+)\./.exec(String(output ?? ''));
  return m ? m[1] : '';
}

export function validateCommitMessage(message) {
  const msg = String(message ?? '').trim();
  if (!new RegExp(`^(?:${COMMIT_TYPES.join('|')}):\\s+\\S`).test(msg)) {
    throw new SvnError(`提交说明格式应为「<类型>: <概要>」，类型为 ${COMMIT_TYPES.join(' / ')}：'${msg}'`);
  }
  return msg;
}

export function deriveCommitMessage(changelogText, explicit) {
  if (explicit) return validateCommitMessage(explicit);
  const text = String(changelogText ?? '');
  const lines = text.split(/\r?\n/).map(l => l.trim());
  let summary = '';
  for (const line of lines) {
    if (!line || /^#{1,6}\s+/.test(line)) continue;
    const m = /^[-*]\s+(.+)$/.exec(line);
    if (m) { summary = m[1].replace(/[*`]/g, '').trim(); break; }
  }
  if (!summary) return 'chore: 提交改动';
  if (summary.length > 60) summary = summary.slice(0, 60);
  let type = 'chore';
  if (/^(新增|添加)/.test(summary)) type = 'feat';
  else if (/^(修复|修正|修正缺陷)/.test(summary)) type = 'fix';
  else if (/^(文档|更新文档)/.test(summary)) type = 'docs';
  else if (/^(配置|部署配置)/.test(summary)) type = 'config';
  else if (/^(发布|上线)/.test(summary)) type = 'release';
  return `${type}: ${summary}`;
}

// 未纳管的新目录在 svn status 里只有一条目录项（--no-ignore 也不展开），svn add 却会把里面的文件整目录加进去。
// 所以要自己遍历磁盘，把里面的文件逐个过拒绝名单与内容扫描；本身在全局忽略名单里的目录（node_modules 等）svn add 不会加，跳过。
export function expandUnversioned(rel, rootDir, stat = p => fs.statSync(p)) {
  const full = path.isAbsolute(rel) ? rel : path.join(rootDir || '.', rel);
  let st;
  try { st = stat(full); } catch { return []; }
  if (!st.isDirectory()) return [];
  const files = [];
  const walk = (dir, prefix) => {
    let names = [];
    try { names = fs.readdirSync(dir).sort(); } catch { return; }
    for (const name of names) {
      if (name === '.svn' || GLOBAL_IGNORES.includes(name)) continue;
      const childRel = `${prefix}/${name}`;
      let cst;
      try { cst = stat(path.join(dir, name)); } catch { continue; }
      if (cst.isDirectory()) walk(path.join(dir, name), childRel); else files.push(childRel);
    }
  };
  walk(full, normalizeRel(rel));
  return files;
}

// 读文件内容做扫描；超过 2MB 只读开头（防止把大二进制整个读进内存）
function readTextCapped(full, limit = 2 * 1024 * 1024) {
  const fd = fs.openSync(full, 'r');
  try {
    const buf = Buffer.alloc(limit);
    const n = fs.readSync(fd, buf, 0, limit, null);
    return buf.subarray(0, n).toString('utf8');
  } finally { fs.closeSync(fd); }
}

// --paths a,b：只提交这些路径（及其子路径）下的改动。归一成相对工作副本根的形式，并挡住越界与空值。
export function parsePathFilter(raw, wcRoot) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const root = path.resolve(wcRoot);
  const list = [];
  for (const piece of String(raw).split(',')) {
    const p = piece.trim();
    if (!p) continue;
    const abs = path.resolve(root, p);
    const rel = path.relative(root, abs).replace(/\\/g, '/');
    if (rel === '' || rel.startsWith('../') || path.isAbsolute(rel)) throw new SvnError(`--paths 里有超出工作副本的路径：${p}`);
    list.push(rel.replace(/\/+$/, ''));
  }
  if (!list.length) throw new SvnError('--paths 后面没有有效的路径');
  return list;
}

// 一条相对路径是否落在所选路径之下（本身或子路径）
export function underAny(rel, prefixes) {
  const r = normalizeRel(rel);
  return prefixes.some(p => r === p || r.startsWith(`${p}/`));
}

export function buildCommitPlan({ changes, rootDir, readFile, message, allowNoChangelog = false, paths = null }) {
  const add = [], modify = [], remove = [], propOnly = [], rejected = [], secrets = [], blockers = [];
  let changelogText = '';
  const pending = [];
  // 未纳管的新目录在 svn status 里只有一条目录项；记下它里面的文件，计划里给用户看清楚 svn add 会加进去什么
  const newFiles = {};
  let skipped = 0;
  for (const c of changes || []) {
    const rel = normalizeRel(c.path);
    const item = c.item || 'none';
    if (item === 'ignored' || item === 'external' || item === 'none') continue;
    // 只提交指定路径：其余改动不进计划、不参与阻断判断（它们这次不提交，轮不到它们拦）
    if (paths && !underAny(rel, paths)) { if (item !== 'normal' || c.props === 'modified') skipped++; continue; }
    if (item === 'conflicted' || item === 'tree-conflicted' || c.treeConflicted) {
      blockers.push(`存在冲突：${rel}`);
      continue;
    }
    if (item === 'unversioned') {
      add.push(rel); pending.push({ rel, item });
      const inner = rootDir ? expandUnversioned(rel, rootDir) : [];
      if (inner.length) newFiles[rel] = inner;
    }
    else if (item === 'added') { add.push(rel); pending.push({ rel, item }); }
    else if (item === 'modified' || item === 'replaced') { modify.push(rel); pending.push({ rel, item }); }
    else if (item === 'deleted' || item === 'missing') remove.push(rel);
    // 只有属性改动（忽略规则等）：svn commit 会一并提交，计划里必须如实列出
    else if (item === 'normal' && c.props === 'modified') propOnly.push(rel);
  }
  for (const { rel, item } of pending) {
    // 新目录：逐个检查里面的文件（已纳管目录的改动只看它自己）
    const files = item === 'unversioned' ? [rel, ...expandUnversioned(rel, rootDir)] : [rel];
    for (const file of files) {
      const why = classifyRejected(file);
      if (why) rejected.push({ path: file, reason: why });
      let content = '';
      try {
        const full = path.isAbsolute(file) ? file : path.join(rootDir || '.', file);
        content = readFile ? readFile(full) : (fs.existsSync(full) ? readTextCapped(full) : '');
      } catch { content = ''; }
      if (/changelog\.md$/i.test(file) && content) changelogText = content;
      for (const hit of scanSecretText(content, file)) secrets.push({ path: file, reason: hit });
    }
  }
  for (const r of rejected) blockers.push(`${r.path}：${r.reason}`);
  for (const s of secrets) blockers.push(`${s.path}：${s.reason}`);
  const allChanged = [...add, ...modify, ...remove];
  const codeChanged = allChanged.some(p => CODE_EXT.test(p));
  const docChanged = allChanged.some(p => /(^|\/)(changelog|spec)\.md$/i.test(p) || /(^|\/)specs\//.test(p));
  if (codeChanged && !docChanged && !allowNoChangelog) blockers.push('改了代码但没有更新 changelog.md / spec（确认无需更新可加 --allow-no-changelog）');
  if (!changelogText && rootDir) {
    for (const cand of ['changelog.md', path.join('docs', 'changelog.md')]) {
      try {
        const full = path.join(rootDir, cand);
        if (fs.existsSync(full)) { changelogText = fs.readFileSync(full, 'utf8'); break; }
      } catch { /* ignore */ }
    }
  }
  let commitMessage;
  try { commitMessage = deriveCommitMessage(changelogText, message); }
  catch (e) { blockers.push(e.message); commitMessage = String(message ?? '').trim(); }
  // 只有忽略规则这类属性改动：不拿 changelog 的第一条当提交说明（会和上一次提交撞成同一句）
  if (!String(message ?? '').trim() && !add.length && !modify.length && !remove.length && propOnly.length) commitMessage = 'chore: 补齐 SVN 忽略规则';
  return { message: commitMessage, add, modify, remove, props: propOnly, rejected, secrets, blockers, newFiles, skipped, paths, clean: blockers.length === 0 };
}

// ---- 命令实现 ----

function wcInfo(run, p, opts = {}) {
  const args = ['info', '--xml'];
  if (opts.rev) args.push('-r', String(opts.rev));
  args.push(p);
  const r = runSvn(run, args, { allowFail: opts.allowFail });
  if (r.status !== 0) return null;
  return parseSvnInfoXml(r.stdout);
}

function statusEntries(run, p, noIgnore = false) {
  const args = ['status', '--xml'];
  if (noIgnore) args.push('--no-ignore');
  args.push(p);
  const r = runSvn(run, args);
  return parseSvnStatusXml(r.stdout);
}

// 是否落后远端：svn status -u 联系版本库逐条比对，返回远端有、本地没有的条目；联系不上返回 null（按未检查处理）
function outdatedEntries(run, p) {
  const r = runSvn(run, ['status', '--xml', '-u', p], { allowFail: true });
  if (r.status !== 0) return null;
  return outdatedFromStatus(parseSvnStatusXml(r.stdout));
}

// 文件清单的显示：最多列 20 个，再多只报总数
function fileList(files, limit = 20) {
  const list = Array.isArray(files) ? files : [];
  return list.length > limit ? `${list.slice(0, limit).join('、')} …共 ${list.length} 个` : list.join('、');
}

function resolveWcRoot(run, p) {
  const info = wcInfo(run, p);
  if (!info || !info.url) throw new SvnError(`不是 SVN 工作副本：${p}`);
  return { info, wcRoot: info.wcRoot || path.resolve(p) };
}

function toRelPath(wcRoot, p, base = '.') {
  // svn status --xml <目标> 报的路径：已纳管的是相对于「目标参数」的路径，未纳管的可能是绝对路径。
  // 所以相对路径要按目标参数（base）解析，不能按进程的当前目录——--path 指到别处时按 cwd 解析会算出
  // 跨盘的「相对路径」（../../../../../别处/ci），svn add 就会去加错的东西。统一成相对工作副本根的路径。
  const s = String(p ?? '');
  const abs = path.isAbsolute(s) ? s : path.resolve(base, s);
  return path.relative(path.resolve(wcRoot), abs).replace(/\\/g, '/');
}

function printPlan(plan, json) {
  if (json) { console.log(JSON.stringify(plan, null, 2)); return; }
  console.log(`提交计划：${plan.clean ? '可提交' : '有阻断项'}`);
  if (plan.paths) console.log(`  只提交：${plan.paths.join('、')}${plan.skipped ? `（其余 ${plan.skipped} 项改动不在范围内，本次不提交）` : ''}`);
  console.log(`  提交说明：${plan.message}`);
  if (plan.add.length) console.log(`  新增：${plan.add.map(a => { const f = plan.newFiles && plan.newFiles[a]; return f && f.length ? `${a}（${f.length} 个文件：${fileList(f)}）` : a; }).join('、')}`);
  if (plan.modify.length) console.log(`  修改：${plan.modify.join('、')}`);
  if (plan.remove.length) console.log(`  删除：${plan.remove.join('、')}`);
  if (plan.props && plan.props.length) console.log(`  属性改动（svn commit 会一并提交）：${plan.props.map(p => p || '.').join('、')}`);
  if (!plan.add.length && !plan.modify.length && !plan.remove.length && !(plan.props && plan.props.length)) console.log('  没有待提交的改动');
  for (const b of plan.blockers) console.log(`  阻断：${b}`);
}

function cmdStatus(run, opts) {
  const p = opts.path || '.';
  const { info, wcRoot } = resolveWcRoot(run, p);
  const layout = detectLayout(info.url, opts.layout);
  const changes = statusEntries(run, p).map(c => ({ ...c, path: toRelPath(wcRoot, c.path, p) }));
  // 待提交 = 内容有改动的条目 + 只有属性改动的条目（svn status 对后者报 item="normal" props="modified"）
  const pending = changes.filter(c => !['none', 'ignored', 'external'].includes(c.item) || c.props === 'modified');
  const conflicts = pending.filter(c => c.item === 'conflicted' || c.treeConflicted);
  const rejected = [];
  for (const c of pending) {
    // 未纳管的新目录要展开到文件，否则里面的私钥 / 生产配置不会出现在拒绝提示里
    const files = c.item === 'unversioned' ? [c.path, ...expandUnversioned(c.path, wcRoot)] : [c.path];
    for (const file of files) {
      const reason = classifyRejected(file);
      if (reason) rejected.push({ path: normalizeRel(file), reason });
    }
  }
  // 落后远端只能问 svn status -u（它逐条比对工作副本与版本库）。不能拿修订号比：提交只让改动到的节点前进修订号，
  // 工作副本是混合修订号，根目录的修订号会小于远端这条路径最后改动的修订号，但其实没有落后。
  const outdated = outdatedEntries(run, p);
  const behind = outdated !== null && outdated.length > 0;
  let remoteRevision = null;
  try {
    // 远端这条路径最后一次改动的修订号：只用于显示，不参与落后判断
    const remote = wcInfo(run, info.url, { rev: 'HEAD', allowFail: true });
    const head = remote && (remote.lastChanged || remote.revision);
    if (head) remoteRevision = Number(head);
  } catch { /* 远端不可达时忽略 */ }
  const rev = Number(info.revision || 0);
  const result = {
    url: info.url, revision: rev, layout: layout.layout,
    projectRoot: layout.projectRoot || '', projectName: layout.projectName || '', parentUrl: layout.parentUrl || '',
    wcRoot, pendingCount: pending.length, conflictCount: conflicts.length,
    rejectedCount: rejected.length, behind, behindKnown: outdated !== null, outdated: outdated || [],
    remoteRevision, layoutInfo: layout,
  };
  if (opts.json) { console.log(JSON.stringify(result, null, 2)); return conflicts.length || behind ? 2 : 0; }
  const remoteNote = outdated === null ? '远端不可达，未检查是否落后'
    : behind ? `落后远端 ${outdated.length} 处，先 svn update`
      : remoteRevision !== null && remoteRevision > rev ? '本地是混合修订号，不是落后（svn update 可对齐）' : '';
  console.log(`URL：${result.url}`);
  console.log(`修订号：r${result.revision}${result.remoteRevision !== null ? `（远端该路径最后改动 r${result.remoteRevision}${remoteNote ? `；${remoteNote}` : ''}）` : remoteNote ? `（${remoteNote}）` : ''}`);
  console.log(`布局：${result.layout === 'trunk' ? 'trunk' : `同级目录（项目 ${result.projectName}，父目录 ${result.parentUrl}）`}`);
  console.log(`待提交：${result.pendingCount} 项${result.conflictCount ? `，冲突 ${result.conflictCount} 项` : ''}`);
  if (pending.length) for (const c of pending) {
    const inner = c.item === 'unversioned' ? expandUnversioned(c.path, wcRoot) : [];
    console.log(`  ${c.item === 'normal' ? 'props' : c.item}\t${c.path}${inner.length ? `（${inner.length} 个文件）` : ''}`);
  }
  if (rejected.length) for (const r of rejected) console.log(`  拒绝：${r.path}（${r.reason}）`);
  if (outdated && outdated.length) for (const o of outdated) console.log(`  远端有更新\t${toRelPath(wcRoot, o, p)}`);
  return conflicts.length || behind ? 2 : 0;
}

function propGet(run, target, prop) {
  const r = runSvn(run, ['propget', prop, target], { allowFail: true });
  if (r.status !== 0) return '';
  return r.stdout.replace(/\r\n/g, '\n').trim();
}

function propSet(run, target, prop, value) {
  return runSvn(run, ['propset', prop, value, target]);
}

function cmdIgnores(run, mode, opts) {
  const p = opts.path || '.';
  const { info, wcRoot } = resolveWcRoot(run, p);
  const plan = [];
  const issues = [];
  // 版本库根：svn:global-ignores
  const globalExisting = propGet(run, wcRoot, 'svn:global-ignores').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const globalAdd = GLOBAL_IGNORES.filter(x => !globalExisting.includes(x));
  if (globalAdd.length) plan.push({ target: wcRoot, prop: 'svn:global-ignores', add: globalAdd, existing: globalExisting, value: [...globalExisting, ...globalAdd].join('\n') });
  // deploy/ 与 config/：svn:ignore
  for (const [dirName, wanted] of Object.entries(DIR_IGNORES)) {
    const dir = path.join(p, dirName);
    // 磁盘上没有这个目录（如纯前端项目没有 config/）不算待办；只有目录在、还没入库才列待办
    if (!fs.existsSync(dir)) continue;
    const dinfo = wcInfo(run, dir, { allowFail: true });
    if (!dinfo || !dinfo.url) {
      issues.push(`${dirName}/ 还没提交进版本库：不用先单独提交一次——commit apply 会在把它加入版本库的同一次提交里顺带设好 svn:ignore（--paths ${Object.keys(DIR_IGNORES).join(',')} 可只提交这几个目录），之后再跑 ignores ensure 应当显示齐全`);
      continue;
    }
    const existing = propGet(run, dir, 'svn:ignore').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const add = wanted.filter(x => !existing.includes(x));
    if (add.length) plan.push({ target: dir, prop: 'svn:ignore', add, existing, value: [...existing, ...add].join('\n') });
  }
  if (opts.json) console.log(JSON.stringify({ plan, issues }, null, 2));
  else {
    if (plan.length === 0 && issues.length === 0) console.log('忽略规则已齐全');
    for (const item of plan) console.log(`${item.prop} @ ${item.target}：需要补 ${item.add.join('、')}`);
    for (const issue of issues) console.log(`待办：${issue}`);
  }
  if (mode === 'check') return plan.length || issues.length ? 1 : 0;
  if (!opts.yes) {
    if (!opts.json) console.log(plan.length ? '加 --yes 才会写入以上属性' : '无需写入属性');
    return plan.length || issues.length ? 2 : 0;
  }
  // 能写的先写（新接入时 config/ 等目录还没入库，设不了属性，留作待办，入库后再跑一次）
  for (const item of plan) propSet(run, item.target, item.prop, item.value);
  if (!opts.json) console.log(plan.length ? `已补齐 ${plan.length} 处属性；请把属性改动随下次提交一起提交` : '无需修改');
  return issues.length ? 2 : 0;
}

function changeListForCommit(run, p, wcRoot) {
  const entries = statusEntries(run, p, true);
  return entries.map(e => ({ ...e, path: toRelPath(wcRoot, e.path, p) }));
}

function makePlan(run, p, opts) {
  const { info, wcRoot } = resolveWcRoot(run, p);
  const changes = changeListForCommit(run, p, wcRoot);
  const paths = parsePathFilter(opts.paths, wcRoot);
  const plan = buildCommitPlan({ changes, rootDir: wcRoot, message: opts.message, allowNoChangelog: Boolean(opts['allow-no-changelog']), paths });
  return { info, wcRoot, plan, paths };
}

// 首次接入时 deploy/、config/ 还没入库，svn:ignore 设不上（属性只能挂在已纳管的目录上），以前要先提交一次再回来补，
// 形成两次提交的先后依赖。这里在本次提交把这两个目录（根级、新加入版本库的）纳管后、提交前直接把 svn:ignore 设好，
// 属性改动随同一次提交入库。已入库的目录不动（它们的忽略规则归 ignores ensure 管）。
function setIgnoresOnNewDirs(run, wcRoot, addList) {
  const done = [];
  for (const [dirName, wanted] of Object.entries(DIR_IGNORES)) {
    if (!addList.includes(dirName)) continue;
    const dir = path.join(wcRoot, dirName);
    try {
      if (!fs.statSync(dir).isDirectory()) continue;
    } catch { continue; }
    const existing = propGet(run, dir, 'svn:ignore').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const add = wanted.filter(x => !existing.includes(x));
    if (add.length) {
      propSet(run, dir, 'svn:ignore', [...existing, ...add].join('\n'));
      done.push(`${dirName}/（${add.join('、')}）`);
    }
  }
  return done;
}

function cmdCommit(run, mode, opts) {
  const p = opts.path || '.';
  const { info, wcRoot, plan, paths } = makePlan(run, p, opts);
  if (mode === 'plan') { printPlan(plan, opts.json); return plan.clean ? 0 : 2; }
  if (!opts.yes) { printPlan(plan, opts.json); console.log('加 --yes 才会执行提交'); return plan.clean ? 2 : 2; }
  if (!plan.clean) { printPlan(plan, opts.json); return 2; }
  if (!plan.add.length && !plan.modify.length && !plan.remove.length && !plan.props.length) { console.log('没有待提交的改动'); return 0; }
  runSvn(run, ['update', '--non-interactive', wcRoot], { allowFail: true });
  const afterUpdate = makePlan(run, p, opts);
  if (!afterUpdate.plan.clean) { printPlan(afterUpdate.plan, opts.json); console.log('svn update 后出现新的阻断项，已中止'); return 2; }
  for (const rel of afterUpdate.plan.add) {
    // 不加 --force：忽略规则里的文件不应被顺带加入版本库
    runSvn(run, ['add', '--parents', path.join(wcRoot, rel)]);
  }
  const newDirIgnores = setIgnoresOnNewDirs(run, wcRoot, afterUpdate.plan.add);
  // 提交目标：不带 --paths 时是整个工作副本根（行为不变）；带了就只提交所选路径，其余改动留在工作副本里。
  // 属性改动（svn:ignore）挂在目录上，所以目标用路径而不是只列文件。
  const targets = afterUpdate.paths ? afterUpdate.paths.map(rel => path.join(wcRoot, rel)) : [wcRoot];
  const msgFile = path.join(os.tmpdir(), `svn-release-msg-${process.pid}-${Date.now()}.txt`);
  try {
    fs.writeFileSync(msgFile, `${afterUpdate.plan.message}\n`, { encoding: 'utf8', mode: 0o600 });
    // 提交说明文件按 UTF-8 写入，显式告诉 svn 编码：Windows 中文系统默认按 GBK 解读，中文说明会变成乱码
    const r = runSvn(run, ['commit', '--non-interactive', '--encoding', 'UTF-8', '-F', msgFile, ...targets]);
    // 修订号：先取提交输出里的「Committed revision N」，认不出（本地化输出）就查这条路径在版本库里最后被改动的修订号。
    // 不能拿 svn info <工作副本根> 的修订号：update 后工作副本是混合修订号，只改子文件时根目录的修订号不会前进。
    const head = wcInfo(run, afterUpdate.info.url, { rev: 'HEAD', allowFail: true });
    const rev = committedRevision(r.stdout) || (head && head.lastChanged) || '';
    if (opts.json) console.log(JSON.stringify({ committed: true, revision: rev, message: afterUpdate.plan.message, paths: afterUpdate.paths, ignoresSetOn: newDirIgnores }));
    else console.log(`已提交修订号 r${rev}：${afterUpdate.plan.message}${r.stdout.trim() ? `\n${r.stdout.trim()}` : ''}`);
    return 0;
  } finally {
    try { fs.unlinkSync(msgFile); } catch { /* ignore */ }
  }
}

function listBranches(run, info) {
  if (info.layout === 'trunk') {
    const r = runSvn(run, ['ls', '--xml', `${info.projectRoot}/branches/`], { allowFail: true });
    if (r.status !== 0) return [];
    return parseSvnListXml(r.stdout).map(n => n.replace(/\/$/, ''));
  }
  const r = runSvn(run, ['ls', '--xml', `${info.parentUrl}/`], { allowFail: true });
  if (r.status !== 0) return [];
  const prefix = `${info.projectName}.Release-`;
  return parseSvnListXml(r.stdout).map(n => n.replace(/\/$/, '')).filter(n => n.startsWith(prefix));
}

function cmdBranch(run, action, opts) {
  const p = opts.path || '.';
  const { info } = resolveWcRoot(run, p);
  const layout = detectLayout(info.url, opts.layout);
  if (action === 'list') {
    const branches = listBranches(run, layout);
    if (opts.json) { console.log(JSON.stringify({ layout: layout.layout, branches })); return 0; }
    if (!branches.length) console.log('没有发布分支');
    else console.log(branches.join('\n'));
    return 0;
  }
  if (action !== 'create') throw new SvnError('未知 branch 子命令（list | create）');
  const name = validateBranchName(opts.name || `release-${formatDate()}`);
  const target = branchUrlFor(layout, name);
  const from = opts.from || 'main';
  const source = resolveBranchUrl(layout, from);
  const sourceWithRev = opts.rev ? `${source}@${opts.rev}` : source;
  const exists = wcInfo(run, target, { allowFail: true });
  if (exists && exists.url) throw new SvnError(`分支已存在：${target}`);
  const msg = `release: 创建发布分支 ${name}`;
  if (!opts.yes) {
    console.log(`将创建发布分支：${sourceWithRev} → ${target}`);
    console.log(`提交说明：${msg}`);
    console.log('加 --yes 才会执行');
    return 2;
  }
  runSvn(run, ['copy', '--parents', sourceWithRev, target, '-m', msg]);
  if (opts.json) console.log(JSON.stringify({ created: true, name, url: target })); else console.log(`已创建发布分支：${target}`);
  return 0;
}

function mergeConflictLines(output) {
  const text = String(output ?? '');
  return text.split(/\r?\n/).filter(l => /^\s*(?:C|!|\s+C)\s/.test(l) || /^Summary of conflicts:/i.test(l) || /Text conflicts:|Tree conflicts:/i.test(l)).map(l => l.trim()).filter(Boolean);
}

function cmdMerge(run, action, opts) {
  const p = opts.path || '.';
  const { info, wcRoot } = resolveWcRoot(run, p);
  const layout = detectLayout(info.url, opts.layout);
  if (!opts.from) throw new SvnError('merge 需要 --from <分支名或 URL>');
  const source = resolveBranchUrl(layout, opts.from);
  if (action === 'plan') {
    const r = runSvn(run, ['merge', '--dry-run', source, wcRoot], { allowFail: true });
    const conflicts = mergeConflictLines(r.stdout + '\n' + r.stderr);
    if (opts.json) console.log(JSON.stringify({ source, wcRoot, conflicts, output: r.stdout, ok: r.status === 0 }));
    else { console.log(`合并预演：${source} → ${wcRoot}`); console.log(r.stdout.trim() || (r.status === 0 ? '无改动' : r.stderr.trim())); if (conflicts.length) console.log('发现冲突'); }
    return r.status !== 0 || conflicts.length ? 2 : 0;
  }
  if (action !== 'apply') throw new SvnError('未知 merge 子命令（plan | apply）');
  if (!opts.yes) { console.log(`将执行合并（只改工作副本、不提交）：${source} → ${wcRoot}`); console.log('加 --yes 才会执行'); return 2; }
  const r = runSvn(run, ['merge', '--non-interactive', '--accept', 'postpone', source, wcRoot], { allowFail: true });
  const conflicts = mergeConflictLines(r.stdout + '\n' + r.stderr);
  if (opts.json) console.log(JSON.stringify({ merged: r.status === 0 && conflicts.length === 0, source, conflicts, output: r.stdout }));
  else {
    console.log(r.stdout.trim());
    if (conflicts.length) console.log('存在冲突：请人工解决后，用 tool-svn-release 的提交流程提交');
    else if (r.status === 0) console.log('合并已应用到工作副本（未提交）。接下来用 commit plan / commit apply 提交。');
    else console.log(r.stderr.trim());
  }
  return r.status !== 0 || conflicts.length ? 2 : 0;
}

function cmdTag(run, action, opts) {
  if (action !== 'create') throw new SvnError('未知 tag 子命令（create）');
  const p = opts.path || '.';
  const { info } = resolveWcRoot(run, p);
  const layout = detectLayout(info.url, opts.layout);
  if (layout.layout !== 'trunk') throw new SvnError('tag create 只支持 trunk 布局（branches/tags/trunk）；同级目录布局请用 branch create。');
  if (!opts.name) throw new SvnError('tag create 需要 --name <标签名>');
  const name = validateBranchName(opts.name);
  const target = `${layout.projectRoot}/tags/${name}`;
  const source = opts.rev ? `${layout.projectRoot}/trunk@${opts.rev}` : `${layout.projectRoot}/trunk`;
  const exists = wcInfo(run, target, { allowFail: true });
  if (exists && exists.url) throw new SvnError(`标签已存在：${target}`);
  const msg = `release: 打标签 ${name}`;
  if (!opts.yes) { console.log(`将打标签：${source} → ${target}`); console.log(`提交说明：${msg}`); console.log('加 --yes 才会执行'); return 2; }
  runSvn(run, ['copy', '--parents', source, target, '-m', msg]);
  if (opts.json) console.log(JSON.stringify({ created: true, name, url: target })); else console.log(`已打标签：${target}`);
  return 0;
}

export function parseSvnLogXml(xml) {
  const entries = [];
  const re = /<logentry\b[^>]*\brevision="(\d+)"[^>]*>([\s\S]*?)<\/logentry>/g;
  let m;
  while ((m = re.exec(String(xml ?? '')))) {
    const body = m[2];
    const get = tag => { const x = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(body); return x ? decodeXml(x[1]).trim() : ''; };
    entries.push({ revision: m[1], author: get('author'), date: get('date'), msg: get('msg') });
  }
  return entries;
}

function cmdLog(run, opts) {
  const p = opts.path || '.';
  const { info } = resolveWcRoot(run, p);
  if (!opts.from || !opts.to) throw new SvnError('log 需要 --from <修订号> --to <修订号>');
  const r = runSvn(run, ['log', '--xml', '-r', `${opts.from}:${opts.to}`, info.url]);
  const entries = parseSvnLogXml(r.stdout);
  if (opts.json) { console.log(JSON.stringify(entries, null, 2)); return 0; }
  if (!entries.length) console.log('该区间没有提交');
  for (const e of entries) console.log(`- r${e.revision} ${e.date || ''} ${e.author || ''}: ${(e.msg || '').split(/\r?\n/)[0]}`);
  return 0;
}

// ---- 入口 ----

export function main(argv = process.argv.slice(2), env = process.env, stdin = null) {
  let run;
  try {
    const { positional, opts } = parseArgv(argv);
    // --password-from-stdin：从本脚本的标准输入读一次密码，之后每个 svn 调用经它自己的标准输入拿到
    if (opts['password-from-stdin']) {
      let pw = stdin !== null ? stdin : '';
      if (stdin === null) { try { pw = fs.readFileSync(0, 'utf8'); } catch { pw = ''; } }
      pw = String(pw).replace(/\r?\n$/, '');
      if (!pw) throw new SvnError('--password-from-stdin：标准输入里没有密码');
      env = { ...env, SVN_RELEASE_PASSWORD: pw };
    }
    run = makeSvnRunner(env);
    const [cmd, sub] = positional;
    switch (cmd) {
      case 'status': return cmdStatus(run, opts);
      case 'ignores': {
        if (sub !== 'check' && sub !== 'ensure') throw new SvnError('用法：ignores check|ensure [--path <wc>] [--yes]');
        return cmdIgnores(run, sub, opts);
      }
      case 'commit': {
        if (sub !== 'plan' && sub !== 'apply') throw new SvnError('用法：commit plan|apply [--yes]');
        return cmdCommit(run, sub, opts);
      }
      case 'branch': return cmdBranch(run, sub || 'list', opts);
      case 'merge': return cmdMerge(run, sub || 'plan', opts);
      case 'tag': return cmdTag(run, sub, opts);
      case 'log': return cmdLog(run, opts);
      case '--version':
      case 'version': console.log(VERSION); return 0;
      default: throw new SvnError('用法：svn-release.mjs <status|ignores|commit|branch|merge|tag|log> ...');
    }
  } catch (e) {
    if (e instanceof SvnError) { console.error(`错误：${e.message}`); return 1; }
    console.error(`错误：${e && e.stack ? e.stack : e}`);
    return 1;
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exit(main());
