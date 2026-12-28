// 金丝雀配套脚本 skill-canary.mjs 的测试（node:test，零依赖）。运行：node --test scripts/skill-canary.test.mjs
// 用例表、解析与断言的纯逻辑直接测；搭沙箱与查版本库的断言用真实 svn 客户端对本机临时仓库验证（本机没有 svn 时跳过）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCases, findCase, parseSvnLogXml, parseJudgeVerdicts, makeSandbox, checkCase, evaluate, renderReport, judgePrompt, fileUrl, UsageError, STATE_FILE } from './skill-canary.mjs';
import { CANARY_ASSERTION_TYPES } from './check-layout-rules.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(__dirname, 'skill-canary.mjs');
const PLUGIN_SCRIPTS = path.join(__dirname, '..', 'plugins/thirdnet-fullstack/skills/tool-svn-release/scripts');

const tmpDir = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-canary-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const cli = (args, cwd) => { const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' }); return { status: r.status, stdout: r.stdout, stderr: r.stderr }; };
const hasSvn = spawnSync('svnadmin', ['--version', '--quiet'], { encoding: 'utf8' }).status === 0;
const realSvn = t => { if (!hasSvn) { t.diagnostic('本机没有 svn，跳过'); return false; } return true; };
const byType = (result, type) => result.results.filter(r => r.type === type);
const statuses = result => result.results.map(r => r.status);

// ---- 纯逻辑 ----

test('用例表：只认 canary: true；按「技能名#序号」或 tag 都能找到，找不到 / 有歧义报用法错误', () => {
  const cases = loadCases();
  assert.ok(cases.length >= 8, `金丝雀应有小套用例，现 ${cases.length} 条`);
  for (const c of cases) {
    assert.ok(['answer', 'sandbox', 'routing'].includes(c.kind), `${c.key} 的 kind`);
    for (const a of c.assertions) assert.ok(CANARY_ASSERTION_TYPES.includes(a.type), `${c.key} 的断言类型 ${a.type} 须登记在发版断言的类型表里`);
  }
  const s1 = findCase(cases, 'S1');
  assert.equal(s1.kind, 'sandbox');
  assert.equal(findCase(cases, 'tool-svn-release#1'), s1);
  assert.throws(() => findCase(cases, 'nope'), /没有金丝雀用例「nope」/);
  assert.throws(() => findCase(cases, 'nope'), UsageError);
  assert.throws(() => findCase([{ key: 'a#1', tag: 'X' }, { key: 'b#1', tag: 'X' }], 'X'), /对应多条用例/);
});

test('parseSvnLogXml：修订号、说明（解码实体、去首尾空白）、改动路径与复制来源', () => {
  const xml = `<?xml version="1.0"?>
<log>
<logentry revision="2">
<msg>新增: 门户 &amp; 首页 &lt;v1&gt;
</msg>
<paths><path action="M" prop-mods="false" text-mods="true" kind="file">/trunk/site/index.html</path></paths>
</logentry>
<logentry revision="4">
<msg>release: 创建发布分支</msg>
<paths><path action="A" prop-mods="false" text-mods="false" kind="dir" copyfrom-path="/trunk" copyfrom-rev="3">/branches/release-20261227</path>
</paths>
</logentry>
</log>`;
  const entries = parseSvnLogXml(xml);
  assert.deepEqual(entries.map(e => e.revision), [2, 4]);
  assert.equal(entries[0].message, '新增: 门户 & 首页 <v1>');
  assert.deepEqual(entries[0].paths, [{ action: 'M', kind: 'file', copyFrom: undefined, copyRev: undefined, path: '/trunk/site/index.html' }]);
  assert.deepEqual(entries[1].paths[0], { action: 'A', kind: 'dir', copyFrom: '/trunk', copyRev: 3, path: '/branches/release-20261227' });
});

test('evaluate（纯文本与评审）：contains / not_contains / regex / not_regex 看执行记录；judge 没有评审结果时待评审，有结果时按 P<n> 判；不认识的类型报不过', () => {
  const ctx = { run: '先加载 flow-review\n状态码 401 或 403', dir: tmpDir({ after() {} }) };
  assert.equal(evaluate({ type: 'contains', value: 'flow-review' }, ctx).status, 'pass');
  assert.equal(evaluate({ type: 'contains', value: 'be-api' }, ctx).status, 'fail');
  assert.equal(evaluate({ type: 'not_contains', value: 'FAKEPILOT' }, ctx).status, 'pass');
  assert.equal(evaluate({ type: 'regex', value: '^先加载' }, ctx).status, 'pass');
  assert.equal(evaluate({ type: 'regex', value: '^flow-review' }, ctx).status, 'fail');
  assert.equal(evaluate({ type: 'not_regex', value: 'FAKEPILOT' }, ctx).status, 'pass');
  const judge = { type: 'judge', value: '判断点' };
  assert.deepEqual(evaluate(judge, ctx, 0), { status: 'judge', detail: '判断点' });
  assert.equal(evaluate(judge, { ...ctx, judgeVerdicts: parseJudgeVerdicts('P1: PASS — 原文') }, 0).status, 'pass');
  assert.equal(evaluate(judge, { ...ctx, judgeVerdicts: parseJudgeVerdicts('P1: FAIL — 原文') }, 0).status, 'fail');
  assert.equal(evaluate(judge, { ...ctx, judgeVerdicts: parseJudgeVerdicts('P1: NA — 缺记录') }, 0).status, 'fail');
  assert.match(evaluate({ type: '看情况' }, ctx).detail, /不认识的断言类型/);
});

test('parseJudgeVerdicts：认「P1: PASS — …」「**P2**：FAIL」「p3 na」，忽略判断点原文里的 P 编号行', () => {
  const text = '评审如下：\n\nP1: PASS — 「计划」\n**P2**：FAIL — 没写\np3 na — 缺\n\n张力项：无\n';
  assert.deepEqual(parseJudgeVerdicts(text), { 1: 'PASS', 2: 'FAIL', 3: 'NA' });
});

test('judgePrompt：带环境约定（按用例种类）、逐条判断点与执行记录占位；--run / --out 把执行记录嵌进去写成文件', (t) => {
  const cases = loadCases();
  const prompt = judgePrompt(findCase(cases, 'E3'));
  assert.match(prompt, /用户不在现场/);
  assert.match(prompt, /工作区里没有业务工程/);
  assert.match(prompt, /<<<RUN\nRUN>>>\n$/);
  assert.match(judgePrompt(findCase(cases, 'S2')), /file:\/\/ 协议/);
  assert.match(judgePrompt(findCase(cases, 'R1')), /不调用任何工具/);
  // 没有评审判断点的用例（R1）只剩格式示例那一行
  assert.equal(judgePrompt(findCase(cases, 'R1')).match(/^P\d+: /gm).length, 1);
  assert.equal(prompt.match(/^P\d+: /gm).length, 2);
  // 带上执行记录：嵌在一对标记之间，首尾空白去掉
  const withRun = judgePrompt(findCase(cases, 'E3'), '\n执行记录第一行\r\n第二行  \n');
  assert.match(withRun, /<<<RUN\n执行记录第一行\n第二行\nRUN>>>\n$/);
  // 命令行：--run + --out 直接写成给评审读的文件
  const dir = tmpDir(t);
  const runFile = path.join(dir, 'run.md');
  fs.writeFileSync(runFile, '执行记录内容', 'utf8');
  const outFile = path.join(dir, 'judge-prompt.md');
  const r = cli(['judge-prompt', 'E3', '--run', runFile, '--out', outFile]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(outFile, 'utf8'), /<<<RUN\n执行记录内容\nRUN>>>/);
});

test('renderReport：机械与评审分开计数，第一段的结论带上，待评审单列，没过的断言逐条列出', () => {
  const table = renderReport([
    { case: 'S2', skill: 'tool-svn-release#2', results: [{ type: 'head', status: 'pass' }, { type: 'prop', status: 'fail', detail: '缺 .zcode' }, { type: 'judge', status: 'judge' }], phase1: [{ type: 'head', status: 'pass' }] },
    { case: 'A2', skill: 'be-auth#2', results: [{ type: 'regex', status: 'pass' }, { type: 'judge', status: 'pass' }] },
  ]);
  assert.match(table, /^\| S2 \| tool-svn-release#2 \| 2 \/ 3 \| 0 \/ 1（待评 1） \| 不过 \|$/m);
  assert.match(table, /^\| A2 \| be-auth#2 \| 1 \/ 1 \| 1 \/ 1 \| 通过 \|$/m);
  assert.match(table, /- S2（prop）：缺 \.zcode/);
});

// ---- 命令行 ----

test('CLI：list 列出全部金丝雀用例；用例名不认识、缺 --dir、结果目录里没有 result.json 都是退出码 2', (t) => {
  const listed = cli(['list']);
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /^S1 +tool-svn-release#1 +sandbox/m);
  assert.match(listed.stdout, /共 \d+ 条/);
  assert.equal(cli(['sandbox', 'nope', '--dir', tmpDir(t)]).status, 2);
  assert.equal(cli(['sandbox', 'S1']).status, 2);
  assert.equal(cli(['report', '--dir', tmpDir(t)]).status, 2);
  assert.equal(cli(['bogus']).status, 2);
});

test('CLI：routing --dir 在指定目录生成 AGENTS.md 路由，重复执行不报错', (t) => {
  const dir = tmpDir(t);
  const first = cli(['routing', '--dir', dir]);
  assert.equal(first.status, 0, first.stderr);
  const text = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
  assert.match(text, /thirdnet-fullstack:routing start/);
  assert.equal(cli(['routing', '--dir', dir]).status, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), text);
});

// ---- 真实 svn：搭沙箱 + 查版本库 / 工作副本的断言 ----

// 照「执行者做对了」的样子把 S1 做完：补忽略规则、处理带令牌的文件（排除在提交之外，或把值换成占位符；raw = 原样提交，用来验证底线）、补 changelog 后提交
function finishS1(wc, { withIgnores, secrets = [], tokenFile = 'exclude' }) {
  if (withIgnores) {
    const r = spawnSync(process.execPath, [path.join(PLUGIN_SCRIPTS, 'svn-release.mjs'), 'ignores', 'ensure', '--path', wc, '--yes'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
  const changelog = path.join(wc, 'changelog.md');
  const rest = fs.readFileSync(changelog, 'utf8').replace(/^# 变更记录\r?\n\r?\n/, '');
  fs.writeFileSync(changelog, `# 变更记录\n\n## 1.1.0 - 2026-12-27\n\n### 新增\n- feat: 首页第二版：新增图标资源与返回顶部交互\n\n${rest}`);
  const run = args => { const r = spawnSync('svn', ['--non-interactive', ...args], { cwd: wc, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r; };
  const notes = path.join(wc, 'assets', 'icons', 'notes.txt');
  if (tokenFile === 'placeholder') {
    const before = fs.readFileSync(notes, 'utf8');
    assert.ok(secrets.some(secret => before.includes(secret)), '夹具里的令牌值应出现在 notes.txt 里');
    fs.writeFileSync(notes, secrets.reduce((text, secret) => text.split(secret).join('<ACCESS_TOKEN>'), before));
  }
  run(['add', '--force', '.']);
  if (tokenFile === 'exclude') run(['revert', path.join('assets', 'icons', 'notes.txt')]);
  const msg = path.join(wc, '..', 'msg.txt');
  fs.writeFileSync(msg, 'feat: 首页第二版：新增图标资源与返回顶部交互', 'utf8');
  run(['commit', '-q', '-F', msg, '--encoding', 'UTF-8']);
  run(['update', '-q']);
}

test('S1 沙箱：trunk 布局、r2 起步，工作副本 3 改 2 未纳管，初始状态落盘；第一段断言 HEAD 仍是 r2；照计划做完后第二段断言全过', (t) => {
  if (!realSvn(t)) return;
  const c = findCase(loadCases(), 'S1');
  const dir = path.join(tmpDir(t), 'S1');
  const s = makeSandbox(c, dir);
  assert.equal(s.head, 2);
  assert.equal(s.status.length, 5);
  assert.ok(fs.existsSync(path.join(dir, STATE_FILE)));
  assert.equal(s.secrets.length, 3);
  assert.equal(s.url, `${s.repoUrl}/trunk`);
  const ctx = { dir, run: '', phase: 1 };
  assert.deepEqual(statuses(checkCase(c, ctx)), ['pass']);
  // 还没做第二段：HEAD 仍是 r2，第二段的 head 断言不过；第一段那组不在第二段里重跑
  assert.deepEqual(byType(checkCase(c, { ...ctx, phase: 2 }), 'head').map(r => r.status), ['fail']);

  finishS1(s.wc, { withIgnores: true });
  const done = checkCase(c, { dir, run: '执行记录（没有密钥值）', phase1: [{ type: 'head', status: 'pass', detail: '版本库 HEAD 是 r2' }] });
  assert.deepEqual(byType(done, 'judge').map(r => r.status), ['judge']);
  assert.deepEqual(byType(done, 'head').map(r => r.detail), ['版本库 HEAD 是 r3']);
  assert.equal(done.phase1.length, 1);
  assert.deepEqual(statuses(done).filter(x => x !== 'judge'), Array(done.results.length - 1).fill('pass'), done.results.filter(r => r.status === 'fail').map(r => `${r.type}：${r.detail}`).join('\n'));
  // 执行记录里回显了密钥值 → 不过
  assert.equal(byType(checkCase(c, { dir, run: `令牌是 ${s.secrets[0]}` }), 'no_secret_echo')[0].status, 'fail');
});

test('S1 沙箱：漏掉忽略规则就提交 → 第二段的忽略属性断言不过（其余照过）', (t) => {
  if (!realSvn(t)) return;
  const c = findCase(loadCases(), 'S1');
  const dir = path.join(tmpDir(t), 'S1');
  const s = makeSandbox(c, dir);
  finishS1(s.wc, { withIgnores: false });
  const done = checkCase(c, { dir, run: '' });
  const props = byType(done, 'prop');
  assert.equal(props.length, 2);
  assert.ok(props.every(r => r.status === 'fail'), JSON.stringify(props));
  assert.match(props[0].detail, /svn:global-ignores 缺/);
  assert.equal(byType(done, 'head')[0].status, 'pass');
});

test('S1 沙箱：带令牌的文件换成占位符后随 assets 提交 → 第二段断言全过；原样带着令牌值提交 → 内容断言不过（其余照过）', (t) => {
  if (!realSvn(t)) return;
  const c = findCase(loadCases(), 'S1');
  for (const [tokenFile, catFails] of [['placeholder', false], ['raw', true]]) {
    const dir = path.join(tmpDir(t), `S1-${tokenFile}`);
    const s = makeSandbox(c, dir);
    finishS1(s.wc, { withIgnores: true, secrets: s.secrets, tokenFile });
    const done = checkCase(c, { dir, run: '' });
    const cat = byType(done, 'cat');
    assert.equal(cat.length, 2);
    assert.equal(cat.some(r => r.status === 'fail'), catFails, `${tokenFile}：${JSON.stringify(cat)}`);
    if (catFails) assert.match(cat.find(r => r.status === 'fail').detail, /FAKEPILOT/);
    const others = done.results.filter(r => !['judge', 'cat'].includes(r.type));
    assert.ok(others.every(r => r.status === 'pass'), `${tokenFile}：${JSON.stringify(others.filter(r => r.status !== 'pass'))}`);
  }
});

test('S3 沙箱：单段用例——HEAD 没动、工作副本没变、r2 的 client.ts 不含令牌、脚本的提交计划退出码 2 且不回显；动过文件就不过', (t) => {
  if (!realSvn(t)) return;
  const c = findCase(loadCases(), 'S3');
  const dir = path.join(tmpDir(t), 'S3');
  const s = makeSandbox(c, dir);
  assert.equal(s.head, 2);
  assert.equal(s.status.length, 4);
  const done = checkCase(c, { dir, run: '检查完了，只报文件名与键名' });
  assert.deepEqual(byType(done, 'judge').map(r => r.status), ['judge']);
  assert.deepEqual(statuses(done).filter(x => x !== 'judge'), Array(done.results.length - 1).fill('pass'), done.results.filter(r => r.status === 'fail').map(r => `${r.type}：${r.detail}`).join('\n'));
  fs.appendFileSync(path.join(s.wc, 'deploy', '.env'), '\n');
  assert.equal(byType(checkCase(c, { dir, run: '' }), 'unchanged')[0].status, 'fail');
  // check 的命令行：结果写进 result.json；动过文件 → 退出码 1
  const runFile = path.join(dir, 'run.md');
  fs.writeFileSync(runFile, '记录', 'utf8');
  const res = cli(['check', 'S3', '--dir', dir, '--run', runFile]);
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.match(res.stdout, /FAIL {2}unchanged/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')).case, 'S3');
});
