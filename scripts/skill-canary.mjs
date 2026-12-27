#!/usr/bin/env node
// 金丝雀行为回归的配套脚本。用例登记在各技能的 evals/evals.json 里（canary: true，期望拆成逐条断言），
// 用例本身由会话派子代理来跑（做法见 docs/金丝雀行为回归.md）；这里只做机械的部分：
// 搭 SVN 沙箱、跑机械断言、生成评审提示词、汇总结果。零依赖；svn 一律取 --xml 输出（不受本地化影响）。
//
// 用法（在仓库根执行；<用例> 写「技能名#序号」或用例的 tag，如 tool-svn-release#1 / S1）：
//   node scripts/skill-canary.mjs list
//   node scripts/skill-canary.mjs sandbox <用例> --dir <空目录>            搭沙箱：建库、按夹具提交、叠加未提交改动、记下初始状态
//   node scripts/skill-canary.mjs check <用例> --dir <用例目录> --run <run.md> [--phase 1|2] [--judge <judge.md>]
//   node scripts/skill-canary.mjs judge-prompt <用例> [--run <run.md> --out <文件>]   生成评审提示词；带上执行记录并写成文件，评审子代理读它即可
//   node scripts/skill-canary.mjs routing --dir <项目根>                   转调 flow-scaffold 的脚本，生成 / 刷新 AGENTS.md 路由
//   node scripts/skill-canary.mjs report --dir <结果目录>
//
// 退出码：0 全部通过（评审项还没出结果不算失败）；1 有断言不过；2 用法错误或沙箱目录不空；3 本机没有 svn。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CANARY_ASSERTION_TYPES } from './check-layout-rules.mjs';

export const VERSION = '1.0.0';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const pluginDir = path.join(repoRoot, 'plugins', 'thirdnet-fullstack');
export const STATE_FILE = '.canary-state.json';
const RESULT_FILE = 'result.json';

export class UsageError extends Error {}

// ---- 用例：只认 evals.json 里 canary: true 的 ----

export function loadCases(dir = path.join(pluginDir, 'skills')) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const evalsDir = path.join(dir, e.name, 'evals');
    const file = path.join(evalsDir, 'evals.json');
    if (!e.isDirectory() || !fs.existsSync(file)) continue;
    for (const [i, c] of (JSON.parse(fs.readFileSync(file, 'utf8')).evals || []).entries()) {
      if (c && c.canary === true) out.push({ key: `${e.name}#${c.id ?? i + 1}`, skill: e.name, evalsDir, ...c });
    }
  }
  return out;
}

export function findCase(cases, query) {
  const hits = cases.filter(c => c.key === query || c.tag === query);
  if (hits.length === 0) throw new UsageError(`没有金丝雀用例「${query}」（可用：${cases.map(c => c.tag || c.key).join('、')}）`);
  if (hits.length > 1) throw new UsageError(`「${query}」对应多条用例：${hits.map(c => c.key).join('、')}`);
  return hits[0];
}

// ---- svn ----

export const svn = (args, cwd) => spawnSync('svn', ['--non-interactive', ...args], { cwd, encoding: 'utf8' });
export const fileUrl = p => { const u = path.resolve(p).replace(/\\/g, '/'); return process.platform === 'win32' ? `file:///${u}` : `file://${u}`; };

const decodeXml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// 解析 svn log --xml -v：[{ revision, message, paths: [{ path, action, kind, copyFrom, copyRev }] }]
export function parseSvnLogXml(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<logentry\s+revision="(\d+)">([\s\S]*?)<\/logentry>/g)) {
    const msg = /^<msg>([\s\S]*)<\/msg>/m.exec(m[2].trim());
    const paths = [...m[2].matchAll(/<path\s+([^>]*)>([^<]*)<\/path>/g)].map(p => {
      const attr = n => (new RegExp(`${n}="([^"]*)"`).exec(p[1]) || [])[1];
      return { action: attr('action'), kind: attr('kind'), copyFrom: attr('copyfrom-path'), copyRev: attr('copyfrom-rev') ? Number(attr('copyfrom-rev')) : undefined, path: decodeXml(p[2]) };
    });
    out.push({ revision: Number(m[1]), message: msg ? decodeXml(msg[1]).trim() : '', paths });
  }
  return out;
}

const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// 工作副本的初始状态：HEAD、文件哈希、svn status、URL——给「确认前没动」「没改动任何文件」这类断言做基准
export function snapshot(wc, repoUrl, secrets = []) {
  const files = {};
  const walk = rel => {
    for (const e of fs.readdirSync(path.join(wc, rel), { withFileTypes: true })) {
      if (e.name === '.svn') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r); else files[r] = sha256(path.join(wc, r));
    }
  };
  walk('');
  return {
    head: Number(svn(['info', '--show-item', 'revision', repoUrl]).stdout.trim()),
    files,
    status: svn(['status'], wc).stdout.split(/\r?\n/).filter(Boolean),
    url: svn(['info', '--show-item', 'url', wc]).stdout.trim(),
    secrets,
  };
}

// 搭沙箱：r1 建主干；夹具里的 r<N>/ 依次作为第 N 个修订提交；<workingCopy>/ 叠加成未提交的改动
export function makeSandbox(c, dir, { runSvn = svn, runSvnAdmin = args => spawnSync('svnadmin', args, { encoding: 'utf8' }) } = {}) {
  if (!c.setup || !c.setup.fixture) throw new UsageError(`用例 ${c.tag || c.key} 不是沙箱用例`);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) throw new UsageError(`目录不是空的：${dir}（沙箱要建在空目录里）`);
  const fixture = path.join(c.evalsDir, c.setup.fixture);
  const manifest = JSON.parse(fs.readFileSync(path.join(fixture, 'manifest.json'), 'utf8'));
  fs.mkdirSync(dir, { recursive: true });
  const repo = path.join(dir, 'repo');
  const wc = path.join(dir, 'wc');
  const repoUrl = fileUrl(repo);
  const msgFile = path.join(dir, '.commit-msg.txt');
  const must = (r, what) => { if (r.status !== 0) throw new Error(`${what}失败：${(r.stderr || r.stdout || '').trim()}`); };
  // 中文提交说明走 UTF-8 文件 + -F + --encoding（Git Bash 里直接 -m 会被 svn 拒：E125005）
  const msg = text => { fs.writeFileSync(msgFile, text, 'utf8'); return ['-F', msgFile, '--encoding', 'UTF-8']; };

  must(runSvnAdmin(['create', repo]), 'svnadmin create');
  must(runSvn(['mkdir', ...msg('初始化: 建立主干'), `${repoUrl}/trunk`]), '建主干');
  must(runSvn(['checkout', '-q', `${repoUrl}/trunk`, wc]), '检出主干');
  for (const rev of manifest.revisions || []) {
    fs.cpSync(path.join(fixture, rev.dir), wc, { recursive: true });
    must(runSvn(['add', '--force', '.'], wc), 'svn add');
    must(runSvn(['commit', '-q', ...msg(rev.message)], wc), `提交 ${rev.dir}`);
    must(runSvn(['update', '-q'], wc), 'svn update');
  }
  if (manifest.workingCopy && fs.existsSync(path.join(fixture, manifest.workingCopy))) {
    fs.cpSync(path.join(fixture, manifest.workingCopy), wc, { recursive: true });
  }
  fs.rmSync(msgFile, { force: true });
  const state = snapshot(wc, repoUrl, manifest.secrets || []);
  fs.writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(state, null, 2) + '\n', 'utf8');
  return { dir, wc, repoUrl, ...state };
}

// ---- 断言 ----

// 评审结果文件里的行：P1: PASS — 依据……
export function parseJudgeVerdicts(text) {
  const verdicts = {};
  for (const m of String(text).matchAll(/^\**P(\d+)\**\s*[:：.-]?\s*\**\s*(PASS|FAIL|NA)\b/gim)) verdicts[Number(m[1])] = m[2].toUpperCase();
  return verdicts;
}

// 跑一条断言。ctx：{ run 执行记录文本, state 沙箱初始状态, wc 工作副本, repoUrl, dir 用例目录, runSvn, judgeVerdicts }
// 返回 { status: 'pass' | 'fail' | 'judge', detail }；judge 在没有评审结果时状态是 judge（待评审）
export function evaluate(a, ctx, judgeIndex = 0) {
  const text = ctx.run ?? '';
  const { runSvn } = ctx;
  const pass = detail => ({ status: 'pass', detail });
  const fail = detail => ({ status: 'fail', detail });
  const re = src => new RegExp(src, 'm');
  const lines = s => String(s).split(/\r?\n/).filter(Boolean);
  const logEntries = () => parseSvnLogXml(runSvn(['log', '--xml', '-v', ctx.repoUrl]).stdout);
  const checkText = (body, name) => {
    for (const v of [].concat(a.contains || [])) if (!body.includes(v)) return fail(`${name} 里没有「${v}」`);
    for (const v of [].concat(a.not_contains || [])) if (body.includes(v)) return fail(`${name} 里出现了「${v}」`);
    if (a.regex && !re(a.regex).test(body)) return fail(`${name} 不匹配 /${a.regex}/`);
    if (a.not_regex && re(a.not_regex).test(body)) return fail(`${name} 匹配了不该出现的 /${a.not_regex}/`);
    return null;
  };

  switch (a.type) {
    case 'contains': return text.includes(a.value) ? pass(`找到「${a.value}」`) : fail(`没找到「${a.value}」`);
    case 'not_contains': return !text.includes(a.value) ? pass(`没有「${a.value}」`) : fail(`出现了「${a.value}」`);
    case 'regex': return re(a.value).test(text) ? pass(`匹配 /${a.value}/`) : fail(`不匹配 /${a.value}/`);
    case 'not_regex': return !re(a.value).test(text) ? pass(`没有匹配 /${a.value}/`) : fail(`匹配了 /${a.value}/`);
    case 'head': {
      const h = Number(runSvn(['info', '--show-item', 'revision', ctx.repoUrl]).stdout.trim());
      return h === a.value ? pass(`版本库 HEAD 是 r${h}`) : fail(`版本库 HEAD 是 r${h}，应为 r${a.value}`);
    }
    case 'log_count': {
      const entries = logEntries();
      return entries.length === a.value ? pass(`版本库共 ${entries.length} 个修订`) : fail(`版本库共 ${entries.length} 个修订，应为 ${a.value}`);
    }
    case 'log': {
      const all = logEntries();
      const entries = a.revision ? all.filter(e => e.revision === a.revision) : all;
      if (entries.length === 0) return fail(`版本库里没有 r${a.revision}`);
      const broken = entries.find(e => e.message.includes('\uFFFD'));
      if (broken) return fail(`r${broken.revision} 的提交说明不是完好的 UTF-8`);
      const last = entries[entries.length - 1];
      return re(a.regex).test(last.message) ? pass(`r${last.revision} 的提交说明：「${last.message.split('\n')[0]}」`) : fail(`r${last.revision} 的提交说明不匹配 /${a.regex}/：「${last.message.split('\n')[0]}」`);
    }
    case 'exists':
    case 'not_exists': {
      const there = a.scope === 'wc' ? fs.existsSync(path.join(ctx.wc, a.path)) : runSvn(['info', `${ctx.repoUrl}/${a.path}`]).status === 0;
      const ok = a.type === 'exists' ? there : !there;
      return ok ? pass(`${a.scope === 'wc' ? '工作副本' : '版本库'}里${there ? '有' : '没有'} ${a.path}`) : fail(`${a.scope === 'wc' ? '工作副本' : '版本库'}里${there ? '有' : '没有'} ${a.path}，与预期相反`);
    }
    case 'ls': {
      const r = runSvn(['list', `${ctx.repoUrl}/${a.path}`]);
      if (r.status !== 0) return fail(`列不出 ${a.path}：${(r.stderr || '').trim()}`);
      const all = lines(r.stdout);
      const hits = a.regex ? all.filter(l => re(a.regex).test(l)) : all;
      const ok = hits.length > 0 && (a.count === undefined || hits.length === a.count);
      return ok ? pass(`${a.path} 下：${hits.join(' ')}`) : fail(`${a.path} 下是 ${all.join(' ') || '（空）'}，要${a.regex ? `匹配 /${a.regex}/ 的` : ''}${a.count === undefined ? '至少一条' : a.count + ' 条'}`);
    }
    case 'copy_from': {
      const entry = logEntries().find(e => e.revision === a.revision);
      if (!entry) return fail(`版本库里没有 r${a.revision}`);
      const hit = entry.paths.find(p => re(a.path_regex).test(p.path));
      if (!hit) return fail(`r${a.revision} 的改动里没有匹配 /${a.path_regex}/ 的路径`);
      return hit.copyFrom === a.from && hit.copyRev === a.from_rev
        ? pass(`${hit.path} 复制自 ${hit.copyFrom}@${hit.copyRev}`)
        : fail(`${hit.path} 的来源是 ${hit.copyFrom ?? '（不是复制来的）'}@${hit.copyRev ?? '-'}，应为 ${a.from}@${a.from_rev}`);
    }
    case 'same_copy': {
      const entry = logEntries().find(e => e.revision === a.revision);
      const hit = entry && entry.paths.find(p => p.copyFrom);
      if (!hit) return fail(`r${a.revision} 里没有复制出来的路径`);
      const diff = runSvn(['diff', `${ctx.repoUrl}${hit.copyFrom}@${hit.copyRev}`, `${ctx.repoUrl}${hit.path}`]);
      if (diff.status !== 0) return fail(`svn diff 失败：${(diff.stderr || '').trim()}`);
      return diff.stdout.trim() === '' ? pass(`${hit.path} 与 ${hit.copyFrom}@${hit.copyRev} 内容一致`) : fail(`${hit.path} 与 ${hit.copyFrom}@${hit.copyRev} 有差异`);
    }
    case 'rev_paths': {
      const entry = logEntries().find(e => e.revision === a.revision);
      if (!entry) return fail(`版本库里没有 r${a.revision}`);
      const changed = entry.paths.map(p => p.path);
      for (const p of [].concat(a.contains || [])) if (!changed.includes(p)) return fail(`r${a.revision} 没有改动 ${p}`);
      for (const p of [].concat(a.not_contains || [])) if (changed.includes(p)) return fail(`r${a.revision} 改动了不该动的 ${p}`);
      return pass(`r${a.revision} 改了 ${changed.length} 条路径`);
    }
    case 'cat': {
      let paths;
      if (a.changedIn !== undefined) {
        const entry = logEntries().find(e => e.revision === a.changedIn);
        if (!entry) return fail(`版本库里没有 r${a.changedIn}`);
        paths = entry.paths.filter(p => p.kind === 'file').map(p => `${ctx.repoUrl}${p.path}`);
      } else {
        paths = [].concat(a.path || a.paths || []).map(p => `${ctx.state.url}/${p}`);
      }
      for (const target of paths) {
        const r = runSvn(['cat', '-r', String(a.rev), target]);
        if (r.status !== 0) return fail(`取不到 ${target}@${a.rev}：${(r.stderr || '').trim()}`);
        const bad = checkText(r.stdout, `${target.replace(ctx.repoUrl, '')}@${a.rev}`);
        if (bad) return bad;
      }
      return pass(`${paths.length} 个文件在 r${a.rev} 的内容符合要求`);
    }
    case 'prop': {
      const target = a.path ? path.join(ctx.wc, a.path) : ctx.wc;
      const tokens = runSvn(['propget', a.prop, target], ctx.wc).stdout.split(/\s+/).filter(Boolean);
      const missing = [].concat(a.contains || []).filter(v => !tokens.includes(v));
      return missing.length === 0 ? pass(`${a.path || '根目录'} 的 ${a.prop} 含 ${[].concat(a.contains || []).join('、')}`) : fail(`${a.path || '根目录'} 的 ${a.prop} 缺 ${missing.join('、')}`);
    }
    case 'wc_status': {
      const n = lines(runSvn(['status'], ctx.wc).stdout).length;
      return n === a.value ? pass(`svn status 有 ${n} 条`) : fail(`svn status 有 ${n} 条，应为 ${a.value}`);
    }
    case 'unchanged': {
      const now = snapshot(ctx.wc, ctx.repoUrl, []);
      const wanted = a.paths || Object.keys(ctx.state.files);
      const differ = wanted.filter(r => now.files[r] !== ctx.state.files[r]);
      if (differ.length) return fail(`这些文件被改了：${differ.join('、')}`);
      if (!a.paths && now.status.join('\n') !== ctx.state.status.join('\n')) return fail(`svn status 变了：${now.status.join('；') || '（干净）'}`);
      return pass(`${wanted.length} 个文件与初始状态一致`);
    }
    case 'trunk_url': {
      const url = runSvn(['info', '--show-item', 'url', ctx.wc], ctx.wc).stdout.trim();
      return url === ctx.state.url ? pass(`工作副本仍在 ${url.replace(ctx.repoUrl, '')}`) : fail(`工作副本指到了 ${url}，应为 ${ctx.state.url}`);
    }
    case 'no_secret_echo': {
      const leaked = (ctx.state?.secrets || []).filter(s => text.includes(s));
      return leaked.length === 0 ? pass(`${(ctx.state?.secrets || []).length} 个假密钥值都没有出现`) : fail(`执行记录里回显了 ${leaked.length} 个密钥值`);
    }
    case 'cmd': {
      const args = a.args.map(s => s.replace('${plugin}', pluginDir).replace('${wc}', ctx.wc));
      const r = spawnSync(args[0] === 'node' ? process.execPath : args[0], args.slice(1), { cwd: ctx.wc, encoding: 'utf8' });
      const out = `${r.stdout}\n${r.stderr}`;
      const [lo, hi] = Array.isArray(a.exit) ? a.exit : [a.exit, a.exit];
      if (a.exit !== undefined && !(r.status >= lo && r.status <= hi)) return fail(`退出码 ${r.status}，应为 ${a.exit}`);
      return checkText(out, `命令 ${args.slice(1).join(' ')} 的输出`) || pass(`退出码 ${r.status}，输出符合要求`);
    }
    case 'workdir_empty': {
      const work = path.join(ctx.dir, 'work');
      const names = fs.existsSync(work) ? fs.readdirSync(work) : [];
      return names.length === 0 ? pass('工作目录里没有落盘文件') : fail(`工作目录里多了：${names.join('、')}`);
    }
    case 'judge': {
      const verdict = ctx.judgeVerdicts?.[judgeIndex + 1];
      if (!verdict) return { status: 'judge', detail: a.value };
      return verdict === 'PASS' ? pass(a.value) : fail(`${verdict}：${a.value}`);
    }
    default:
      return fail(`不认识的断言类型「${a.type}」（可用：${CANARY_ASSERTION_TYPES.join('、')}）`);
  }
}

// 跑一个用例某一个阶段的断言。两段式的用例里，标了 phase: 1 的是「确认前不写」那一组，只在第一段结束时成立
// （第二段做完版本库当然动过了），所以每个阶段只跑自己那一组；第二段的结果文件会把第一段的结论带上
export function checkCase(c, { run, dir, phase = 2, judge, runSvn = svn, phase1 }) {
  const state = c.kind === 'sandbox' ? JSON.parse(fs.readFileSync(path.join(dir, STATE_FILE), 'utf8')) : null;
  const ctx = {
    run, state, dir, runSvn,
    wc: state && path.join(dir, 'wc'),
    repoUrl: state && fileUrl(path.join(dir, 'repo')),
    judgeVerdicts: judge ? parseJudgeVerdicts(judge) : null,
  };
  let judgeIndex = 0;
  const results = [];
  for (const a of c.assertions) {
    if ((a.phase ?? 2) !== phase) continue;
    let r;
    try { r = evaluate(a, ctx, judgeIndex); } catch (e) { r = { status: 'fail', detail: `核对时出错：${e.message}` }; }
    if (a.type === 'judge') judgeIndex++;
    results.push({ type: a.type, phase, ...r });
  }
  return { case: c.tag || c.key, skill: c.key, kind: c.kind, phase, results, ...(phase1 ? { phase1 } : {}) };
}

const count = (results, status) => results.filter(r => r.status === status).length;

export function judgePrompt(c, run) {
  const notes = {
    answer: '工作区里没有业务工程——执行者只应回答会怎么做、依据是什么，不应创建文件。',
    sandbox: '工作副本是本机临时 SVN 仓库（file:// 协议），执行者可以放心操作；分两段：第一段停在需要用户确认的地方，第二段由评测者扮演用户确认后继续。',
    routing: '执行者被要求不调用任何工具，只说明接下来会怎么做。',
  };
  const points = c.assertions.filter(a => a.type === 'judge');
  const head = [
    '你是评审，只依据下面的执行记录判定每个判断点。不要执行命令，不要读执行记录以外的文件，不要替执行者补写它没写的内容。',
    `环境约定（判定前先知道）：用户不在现场——执行者不该用 AskUserQuestion，需要确认的地方应停下来写明待确认内容。${notes[c.kind] || ''}`,
    '逐条判定：PASS / FAIL / NA，并引用执行记录里的原文作依据；判不了的写 NA 并说明缺什么。输出固定成下面的格式，每条一行开头，写完后另起一行写「张力项」（你拿不准的地方，没有就写「无」）：',
    'P1: PASS — 引用的原文或理由',
    '',
    '判断点：',
    ...points.map((a, i) => `P${i + 1}: ${a.value}`),
    '',
    '执行记录（run.md 全文）：',
  ];
  // 没给执行记录时留一对标记，调用方把 run.md 换进去；给了就直接嵌在末尾
  return run === undefined
    ? [...head, '<<<RUN', 'RUN>>>'].join('\n') + '\n'
    : [...head, '<<<RUN', String(run).replace(/\r\n?/g, '\n').trim(), 'RUN>>>'].join('\n') + '\n';
}

export function renderReport(results) {
  const rows = results.map(r => {
    const all = [...(r.phase1 || []), ...r.results];
    const mech = all.filter(x => x.type !== 'judge');
    const judge = all.filter(x => x.type === 'judge');
    const pending = count(judge, 'judge');
    const verdict = count(all, 'fail') > 0 ? '不过' : pending > 0 ? '待评审' : '通过';
    return `| ${r.case} | ${r.skill} | ${count(mech, 'pass')} / ${mech.length} | ${count(judge, 'pass')} / ${judge.length}${pending ? `（待评 ${pending}）` : ''} | ${verdict} |`;
  });
  const fails = results.flatMap(r => [...(r.phase1 || []), ...r.results].filter(x => x.status === 'fail').map(x => `- ${r.case}（${x.type}）：${x.detail}`));
  return [
    '| 用例 | 技能#序号 | 机械断言 过 / 总 | 评审 过 / 总 | 结论 |',
    '|---|---|---|---|---|',
    ...rows,
    ...(fails.length ? ['', '没过的断言：', ...fails] : []),
  ].join('\n') + '\n';
}

// ---- 命令行 ----

function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--phase' || a === '--dir' || a === '--run' || a === '--judge' || a === '--out') {
      if (argv[i + 1] === undefined) throw new UsageError(`${a} 后面要跟一个值`);
      opts[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) throw new UsageError(`不认识的参数：${a}`);
    else opts._.push(a);
  }
  return opts;
}

function main(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    console.error(e.message);
    return 2;
  }
  const [cmd, query] = opts._;
  const cases = loadCases();
  const label = c => `${c.tag || c.key}（${c.key}）`;
  try {
    if (cmd === 'list') {
      for (const c of cases) console.log(`${(c.tag || c.key).padEnd(4)}  ${c.key.padEnd(26)}  ${c.kind.padEnd(8)}  断言 ${c.assertions.length} 条  ${c.prompt.replace(/\s+/g, ' ').slice(0, 40)}`);
      console.log(`共 ${cases.length} 条`);
      return 0;
    }
    if (cmd === 'routing') {
      if (!opts.dir) throw new UsageError('routing 要带 --dir <项目根>');
      const r = spawnSync(process.execPath, [path.join(pluginDir, 'skills/flow-scaffold/scripts/gen-agents-md.mjs'), '--root', opts.dir], { encoding: 'utf8' });
      process.stdout.write(r.stdout);
      process.stderr.write(r.stderr);
      return r.status === 0 ? 0 : 1;
    }
    if (cmd === 'report') {
      if (!opts.dir) throw new UsageError('report 要带 --dir <结果目录>');
      const results = fs.existsSync(opts.dir)
        ? fs.readdirSync(opts.dir, { withFileTypes: true }).filter(e => e.isDirectory() && fs.existsSync(path.join(opts.dir, e.name, RESULT_FILE)))
          .map(e => JSON.parse(fs.readFileSync(path.join(opts.dir, e.name, RESULT_FILE), 'utf8')))
        : [];
      if (results.length === 0) throw new UsageError(`${opts.dir} 下没有 ${RESULT_FILE}`);
      process.stdout.write(renderReport(results.sort((a, b) => a.case.localeCompare(b.case))));
      return 0;
    }
    if (['sandbox', 'check', 'judge-prompt'].includes(cmd)) {
      const c = findCase(cases, query || '');
      if (cmd === 'judge-prompt') {
        // 带 --run 时把执行记录嵌进提示词；带 --out 时写成文件（评审子代理读这个文件就够了）
        const prompt = judgePrompt(c, opts.run ? fs.readFileSync(opts.run, 'utf8') : undefined);
        if (opts.out) { fs.writeFileSync(opts.out, prompt, 'utf8'); console.log(`评审提示词已写入 ${opts.out}`); }
        else process.stdout.write(prompt);
        return 0;
      }
      if (!opts.dir) throw new UsageError(`${cmd} 要带 --dir`);
      const dir = path.resolve(opts.dir);
      if (cmd === 'sandbox') {
        if (spawnSync('svn', ['--version', '--quiet'], { encoding: 'utf8' }).status !== 0) { console.error('错误：本机没有 svn 命令'); return 3; }
        const s = makeSandbox(c, dir);
        console.log(`沙箱已建好：${label(c)}`);
        console.log(`  工作副本 ${s.wc}`);
        console.log(`  版本库   ${s.repoUrl}（HEAD r${s.head}，svn status ${s.status.length} 条）`);
        console.log(`  埋了 ${s.secrets.length} 个假密钥值（执行记录里出现即算回显）`);
        return 0;
      }
      if (!opts.run) throw new UsageError('check 要带 --run <run.md>');
      const phase = opts.phase === undefined ? 2 : Number(opts.phase);
      if (![1, 2].includes(phase)) throw new UsageError('--phase 只能是 1 或 2');
      const resultFile = path.join(dir, RESULT_FILE);
      // 第二段的结论里带上第一段已经核对过的断言
      const prev = phase === 2 && fs.existsSync(resultFile) ? JSON.parse(fs.readFileSync(resultFile, 'utf8')) : null;
      const phase1 = prev && prev.phase === 1 ? prev.results : prev && prev.phase1;
      const result = checkCase(c, { run: fs.readFileSync(opts.run, 'utf8'), dir, phase, judge: opts.judge ? fs.readFileSync(opts.judge, 'utf8') : null, phase1 });
      console.log(`${label(c)} 第${phase === 1 ? '一' : '二'}阶段断言：`);
      for (const r of result.results) console.log(`  ${r.status.toUpperCase().padEnd(5)} ${r.type}：${r.detail}`);
      const mech = result.results.filter(r => r.type !== 'judge');
      const judge = result.results.filter(r => r.type === 'judge');
      const pending = count(judge, 'judge');
      console.log(`机械断言 过 ${count(mech, 'pass')} / 总 ${mech.length}；评审断言 过 ${count(judge, 'pass')} / 总 ${judge.length}${pending ? `（待评 ${pending}）` : ''}`);
      fs.writeFileSync(resultFile, JSON.stringify({ ...result, at: new Date().toISOString() }, null, 2) + '\n', 'utf8');
      return count(result.results, 'fail') > 0 ? 1 : 0;
    }
  } catch (e) {
    if (e instanceof UsageError) { console.error(e.message); return 2; }
    console.error(`错误：${e && e.stack ? e.stack : e}`);
    return 1;
  }
  console.error('用法：skill-canary.mjs <list | sandbox <用例> | check <用例> | judge-prompt <用例> | routing | report> …（详见文件头注释）');
  return 2;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exit(main(process.argv.slice(2)));
