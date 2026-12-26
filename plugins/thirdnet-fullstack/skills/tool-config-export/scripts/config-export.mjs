#!/usr/bin/env node
// tool-config-export：按环境生成配置填写件、检查未填项、比对配置键、导出配置交接单。
// 输入唯一出处是 deploy/.env.example（多宿主时 deploy/<Service>.env.example，由 tool-env-config-extract 生成）。
// 只输出键名与说明，绝不输出、回显或写回任何配置值。
//
// 用法：
//   node config-export.mjs gen --env test|prod [--host <name>] [--dir <project>]
//   node config-export.mjs check --env test|prod [--host <name>] [--dir <project>]
//   node config-export.mjs diff --old <old .env.example> --new <new .env.example>
//   node config-export.mjs handover --env test|prod [--host <name>] [--dir <project>] [--out <file>] [--baseline <old .env.example>]
//
// 退出码：0 成功/检查通过；1 检查未通过或用法错误。键清单里没有键（零配置）时 gen 不生成文件、check 直接通过、handover 不生成交接单。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.1.2';

export class ConfigExportError extends Error {}

const cleanLines = text => String(text ?? '').replace(/\r\n/g, '\n').split('\n');

// 解析 .env.example：三段分组 + 每键注释块（用途/必填/可选/敏感/沿用）+ KEY= 行或 #KEY= 可选行
export function parseEnvExample(text) {
  const lines = cleanLines(text);
  const groups = [];
  let current = { title: '默认分组', items: [] };
  groups.push(current);
  let block = [];
  for (const line of lines) {
    const header = /^#\s*=+\s*([^=\s].*?)\s*=+\s*$/.exec(line.trim());
    if (header) {
      const title = header[1].trim();
      current = { title, items: [] };
      groups.push(current);
      block = [];
      continue;
    }
    let m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    let commented = false;
    if (!m) {
      m = /^#\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
      if (m) commented = true;
    }
    if (m) {
      const meta = parseMetaBlock(block);
      current.items.push({ key: m[1], commented, ...meta, metaLines: block.slice() });
      block = [];
      continue;
    }
    if (/^\s*#/.test(line)) block.push(line);
    else if (line.trim() === '') block = [];
    else block = [];
  }
  return groups.filter(g => g.items.length || (g.title && g.title !== '默认分组'));
}

function parseMetaBlock(block) {
  const out = { purpose: '', required: null, sensitive: false, keep: '' };
  for (const raw of block) {
    const line = raw.replace(/^#\s?/, '').trim();
    let m;
    if ((m = /^用途：(.+)$/.exec(line))) out.purpose = m[1].trim();
    else if ((m = /^必填\s*\/\s*可选：(.+)$/.exec(line))) {
      const v = m[1].trim();
      if (/^必填/.test(v)) out.required = true;
      else if (/^可选/.test(v)) out.required = false;
    } else if ((m = /^敏感：\s*(.+)$/.exec(line))) out.sensitive = /^是/.test(m[1].trim());
    else if ((m = /^沿用：(.+)$/.exec(line))) out.keep = m[1].trim();
  }
  if (out.required === null) out.required = false;
  return out;
}

export function discoverExamples(projectDir = '.') {
  const deploy = path.join(projectDir, 'deploy');
  if (!fs.existsSync(deploy)) return [];
  const out = [];
  for (const name of fs.readdirSync(deploy).sort()) {
    let host = null;
    if (name === '.env.example') host = 'app';
    else {
      const m = /^(.+)\.env\.example$/.exec(name);
      if (m) host = m[1];
    }
    if (host) out.push({ host, file: path.join(deploy, name), rel: path.join('deploy', name).replace(/\\/g, '/') });
  }
  return out;
}

export function fillFileRel(env, host) {
  if (!/^[a-z][a-z0-9_-]*$/.test(env)) throw new ConfigExportError(`环境名不合法：'${env}'（小写字母、数字、_、-）`);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(host)) throw new ConfigExportError(`宿主名不合法：'${host}'`);
  return `config/env/${env}/${host === 'app' ? 'app.env' : `${host}.env`}`;
}

export function isPlaceholder(value) {
  const v = String(value ?? '').trim();
  if (!v) return true;
  if (/^<[^>]*>$/.test(v)) return true;
  if (/<[^>]+>/.test(v)) return true;
  if (/^CHANGE_ME$/i.test(v)) return true;
  return false;
}

export function parseFillFile(text) {
  const map = new Map();
  for (const line of cleanLines(text)) {
    let m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (m) { map.set(m[1], { value: m[2], active: true }); continue; }
    m = /^#\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (m && !map.has(m[1])) map.set(m[1], { value: m[2], active: false });
  }
  return map;
}

function hostTitle(groupTitle) { return String(groupTitle ?? '').trim(); }

export function renderFillFile(exampleText, env, host) {
  const groups = parseEnvExample(exampleText);
  const out = [];
  out.push(`# ${host} 宿主 · ${env} 环境配置填写件`);
  out.push('# 由 tool-config-export 从 deploy/.env.example 生成；所有值留空，请在编辑器里填写，不要把值发到对话里。');
  out.push('# 必填键：直接填在 = 后面；可选键：去掉行首 # 后再填。填完运行 check 核对未填键。');
  for (const g of groups) {
    if (!g.items.length) continue;
    out.push('');
    out.push(`# ============ ${g.title} ============`);
    for (const item of g.items) {
      out.push('');
      for (const ml of item.metaLines) out.push(ml);
      out.push(`${item.commented ? '#' : ''}${item.key}=`);
    }
  }
  return out.join('\n') + '\n';
}

export function appendMissingKeys(existingText, exampleText) {
  const existing = parseFillFile(existingText);
  const groups = parseEnvExample(exampleText);
  const additions = [];
  for (const g of groups) {
    const missing = g.items.filter(it => !existing.has(it.key));
    if (!missing.length) continue;
    additions.push('', `# ============ ${g.title}（新增键） ============`);
    for (const item of missing) {
      additions.push('');
      for (const ml of item.metaLines) additions.push(ml);
      additions.push(`${item.commented ? '#' : ''}${item.key}=`);
    }
  }
  if (!additions.length) return { text: existingText, added: [] };
  const added = groups.flatMap(g => g.items.filter(it => !existing.has(it.key)).map(it => it.key));
  const base = existingText.endsWith('\n') ? existingText : `${existingText}\n`;
  return { text: base + additions.join('\n').replace(/^\n/, '\n') + '\n', added };
}

function selectExamples(examples, host) {
  const list = host ? examples.filter(e => e.host === host) : examples;
  if (!list.length) {
    throw new ConfigExportError(host ? `找不到宿主 ${host} 的 deploy/*.env.example` : '找不到 deploy/.env.example；先运行 tool-env-config-extract 生成键清单');
  }
  return list;
}

function readText(file) { return fs.readFileSync(file, 'utf8'); }

export function evaluateFill(exampleText, fillText) {
  const groups = parseEnvExample(exampleText);
  const fill = fillText === null ? new Map() : parseFillFile(fillText);
  const unfilledRequired = [];
  const unfilledOptional = [];
  const filled = [];
  for (const g of groups) for (const item of g.items) {
    const entry = fill.get(item.key);
    const ok = entry && entry.active && !isPlaceholder(entry.value);
    if (ok) filled.push(item.key);
    else if (item.required) unfilledRequired.push(item.key);
    else unfilledOptional.push(item.key);
  }
  return { unfilledRequired, unfilledOptional, filled };
}

export function diffExamples(oldText, newText) {
  const flat = text => { const map = new Map(); for (const g of parseEnvExample(text)) for (const it of g.items) map.set(it.key, it); return map; };
  const a = flat(oldText), b = flat(newText);
  const added = [...b.keys()].filter(k => !a.has(k));
  const removed = [...a.keys()].filter(k => !b.has(k));
  const changed = [];
  for (const [k, nb] of b) {
    if (!a.has(k)) continue;
    const oa = a.get(k);
    const fields = ['required', 'sensitive', 'keep', 'purpose'];
    if (fields.some(f => oa[f] !== nb[f])) changed.push({ key: k, fields: fields.filter(f => oa[f] !== nb[f]) });
  }
  return { added, removed, changed };
}

export function buildHandover({ env, host, exampleText, fillText, baselineText }) {
  const groups = parseEnvExample(exampleText);
  const fill = fillText === null ? new Map() : parseFillFile(fillText);
  const baseline = baselineText ? new Set([...diffExamples(baselineText, exampleText).added, ...diffExamples(baselineText, exampleText).changed.map(c => c.key)]) : new Set();
  const rows = [];
  for (const g of groups) for (const item of g.items) {
    const entry = fill.get(item.key);
    let status;
    if (item.required) status = entry && entry.active && !isPlaceholder(entry.value) ? '已填' : '未填';
    else if (!entry) status = '未启用（可选）';
    else if (!entry.active) status = '未启用（可选）';
    else status = !isPlaceholder(entry.value) ? '已填' : '未填（可选）';
    rows.push({
      group: g.title, key: item.key, required: item.required,
      purpose: item.purpose || '—', sensitive: item.sensitive ? '是' : '否',
      keep: item.keep || '—', status, baseline: baseline.has(item.key) ? '新增/变更' : '',
    });
  }
  const counts = {
    requiredTotal: rows.filter(r => r.required).length,
    requiredFilled: rows.filter(r => r.required && r.status === '已填').length,
    optionalTotal: rows.filter(r => !r.required).length,
    optionalFilled: rows.filter(r => !r.required && r.status === '已填').length,
  };
  return { env, host, rows, counts };
}

export function renderHandover(sections, env) {
  const out = [];
  out.push(`# 配置交接单（${env} 环境）`);
  out.push('');
  out.push('> 本文件只列键名、说明与填写状态，**不含任何配置值**。运维按状态为「已填」的键填写件把值落到目标机 `config/app.env`（Linux 权限 `600`，属主为部署账号）；填写件本身在 `config/env/<env>/`，已被忽略不入 SVN。');
  out.push('');
  for (const s of sections) {
    out.push(`## 宿主 ${s.host}`);
    out.push('');
    out.push(`必填 ${s.counts.requiredFilled}/${s.counts.requiredTotal} 已填，可选 ${s.counts.optionalFilled}/${s.counts.optionalTotal} 已填。`);
    out.push('');
    out.push('| 键名 | 必填/可选 | 用途 | 敏感 | 沿用 | 填写状态 | 相对基线 |');
    out.push('|---|---|---|---|---|---|---|');
    for (const r of s.rows) out.push(`| \`${r.key}\` | ${r.required ? '必填' : '可选'} | ${r.purpose} | ${r.sensitive} | ${r.keep} | ${r.status} | ${r.baseline || ''} |`);
    out.push('');
  }
  return out.join('\n');
}

function parseArgv(argv) {
  const positional = [];
  const opts = {};
  const valueFlags = new Set(['env', 'host', 'dir', 'old', 'new', 'out', 'baseline']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (valueFlags.has(key)) {
        if (i + 1 >= argv.length) throw new ConfigExportError(`--${key} 缺少取值`);
        opts[key] = argv[++i];
      } else opts[key] = true;
    } else positional.push(a);
  }
  return { positional, opts };
}

// 键清单里一个键都没有（纯静态站这类零配置项目）：没有东西可填、可交接，gen / check / handover 对它是空操作
const hasKeys = exampleText => parseEnvExample(exampleText).some(g => g.items.length);

function cmdGen(opts) {
  const projectDir = opts.dir || '.';
  const env = opts.env || '';
  const examples = selectExamples(discoverExamples(projectDir), opts.host);
  for (const ex of examples) {
    const rel = fillFileRel(env, ex.host);
    const file = path.join(projectDir, rel);
    const exampleText = readText(ex.file);
    if (!hasKeys(exampleText)) { console.log(`[${ex.host}] 没有配置键（零配置）：不生成填写件`); continue; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, renderFillFile(exampleText, env, ex.host), 'utf8');
      console.log(`已生成：${rel}`);
    } else {
      const res = appendMissingKeys(readText(file), exampleText);
      if (res.added.length) {
        fs.writeFileSync(file, res.text, 'utf8');
        console.log(`已追加 ${res.added.length} 个新增键到 ${rel}：${res.added.join('、')}`);
      } else {
        console.log(`已存在且无新增键：${rel}`);
      }
    }
  }
  return 0;
}

function cmdCheck(opts) {
  const projectDir = opts.dir || '.';
  const env = opts.env || '';
  const examples = selectExamples(discoverExamples(projectDir), opts.host);
  let failed = false;
  for (const ex of examples) {
    const rel = fillFileRel(env, ex.host);
    const file = path.join(projectDir, rel);
    const exampleText = readText(ex.file);
    if (!hasKeys(exampleText)) { console.log(`[${ex.host}] 没有配置键（零配置）：不需要填写件与交接单`); continue; }
    if (!fs.existsSync(file)) { console.log(`[${ex.host}] 缺少填写件：${rel}（先运行 gen --env ${env}）`); failed = true; continue; }
    const ev = evaluateFill(exampleText, readText(file));
    if (ev.unfilledRequired.length) { console.log(`[${ex.host}] 必填未填（${ev.unfilledRequired.length}）：${ev.unfilledRequired.join('、')}`); failed = true; }
    else console.log(`[${ex.host}] 必填项已填齐（${ev.filled.length} 个键已填）`);
    if (ev.unfilledOptional.length) console.log(`[${ex.host}] 可选未填（${ev.unfilledOptional.length}）：${ev.unfilledOptional.join('、')}`);
  }
  return failed ? 1 : 0;
}

function cmdDiff(opts) {
  if (!opts.old || !opts.new) throw new ConfigExportError('diff 需要 --old <旧 .env.example> --new <新 .env.example>');
  const d = diffExamples(readText(opts.old), readText(opts.new));
  console.log(`新增键（${d.added.length}）：${d.added.join('、') || '无'}`);
  console.log(`删除键（${d.removed.length}）：${d.removed.join('、') || '无'}`);
  console.log(`说明变化（${d.changed.length}）：${d.changed.map(c => `${c.key}（${c.fields.join('/')}）`).join('、') || '无'}`);
  return 0;
}

function cmdHandover(opts) {
  const projectDir = opts.dir || '.';
  const env = opts.env || '';
  const examples = selectExamples(discoverExamples(projectDir), opts.host);
  const baselineText = opts.baseline ? readText(opts.baseline) : null;
  const sections = [];
  for (const ex of examples) {
    const exampleText = readText(ex.file);
    if (!hasKeys(exampleText)) { console.log(`[${ex.host}] 没有配置键（零配置）：不写进交接单`); continue; }
    const rel = fillFileRel(env, ex.host);
    const file = path.join(projectDir, rel);
    const fillText = fs.existsSync(file) ? readText(file) : null;
    sections.push(buildHandover({ env, host: ex.host, exampleText, fillText, baselineText }));
  }
  if (!sections.length) { console.log('没有配置键（零配置）：不需要交接单，未生成文件'); return 0; }
  const outRel = opts.out || `deploy/config-handover-${env}.md`;
  const outFile = path.join(projectDir, outRel);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  // 覆盖已有交接单先提示：交接单常常已经发给运维，静默换掉会让两边拿到的版本对不上
  if (fs.existsSync(outFile)) console.log(`[提示] 交接单已存在，将覆盖：${outRel}（要保留旧的一份，用 --out 指定新文件名）`);
  fs.writeFileSync(outFile, renderHandover(sections, env), 'utf8');
  for (const s of sections) console.log(`[${s.host}] 必填 ${s.counts.requiredFilled}/${s.counts.requiredTotal} 已填，可选 ${s.counts.optionalFilled}/${s.counts.optionalTotal} 已填`);
  console.log(`已生成交接单：${outRel}`);
  return 0;
}

export function main(argv = process.argv.slice(2)) {
  try {
    const { positional, opts } = parseArgv(argv);
    const [cmd] = positional;
    if (cmd === 'gen') return cmdGen(opts);
    if (cmd === 'check') return cmdCheck(opts);
    if (cmd === 'diff') return cmdDiff(opts);
    if (cmd === 'handover') return cmdHandover(opts);
    if (cmd === 'version' || cmd === '--version') { console.log(VERSION); return 0; }
    throw new ConfigExportError('用法：config-export.mjs gen|check|diff|handover ...');
  } catch (e) {
    if (e instanceof ConfigExportError) { console.error(`错误：${e.message}`); return 1; }
    console.error(`错误：${e && e.stack ? e.stack : e}`);
    return 1;
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exit(main());
