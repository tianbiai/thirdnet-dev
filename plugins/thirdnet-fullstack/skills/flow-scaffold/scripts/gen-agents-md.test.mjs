import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderRoutingBlock, upsertBlock, START, END } from './gen-agents-md.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(__dirname, 'gen-agents-md.mjs');
const ROUTING = path.join(__dirname, '..', '..', '..', 'routing.json');

const tmpDir = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gen-agents-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
// 在 root 里跑脚本，返回 { status, stdout, stderr }
const run = (root, args = []) => { const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: root, encoding: 'utf8' }); return { status: r.status, stdout: r.stdout, stderr: r.stderr }; };
const read = (root, name) => fs.readFileSync(path.join(root, name), 'utf8');

// ---- 纯函数 ----

test('renderRoutingBlock：任务表与模块表的每一行都来自 routing.json，技能名都写成反引号，首尾带标记', () => {
  const routing = JSON.parse(fs.readFileSync(ROUTING, 'utf8'));
  const block = renderRoutingBlock(routing);
  assert.ok(block.startsWith(START + '\n') && block.endsWith('\n' + END));
  for (const t of routing.tasks) {
    assert.ok(block.includes(`| ${t.task} | ${t.skills.map(s => `\`${s}\``).join('、')} |`), `缺任务行：${t.task}`);
  }
  for (const m of routing.modules) {
    assert.ok(block.includes(`| ${m.loads} | \`${m.skill}\` |`), `缺模块行：${m.skill}`);
  }
  // 表里的技能名只来自清单：块里出现的反引号技能名都是清单里的（入口技能那一句除外）
  const known = new Set([...routing.tasks.flatMap(t => t.skills), ...routing.modules.map(m => m.skill)]);
  for (const [, name] of block.matchAll(/`([a-z][a-z0-9-]+)`/g)) assert.ok(known.has(name) || name === 'thirdnet-fullstack' || name.includes('<'), `块里出现清单之外的技能名：${name}`);
  assert.match(block, /拿不准就加载 `thirdnet-fullstack:thirdnet-fullstack`/);
});

test('renderRoutingBlock：单元格里的竖线转义、换行压成空格；tasks / modules 不是非空数组时报错', () => {
  const block = renderRoutingBlock({ tasks: [{ task: '甲 | 乙\n丙', skills: ['be-api'] }], modules: [{ skill: 'fe-api', loads: 'a|b' }] });
  assert.ok(block.includes('| 甲 \\| 乙 丙 | `be-api` |'));
  assert.ok(block.includes('| a\\|b | `fe-api` |'));
  assert.throws(() => renderRoutingBlock({ tasks: [], modules: [] }), /tasks \/ modules 须为非空数组/);
  assert.throws(() => renderRoutingBlock({}), /tasks \/ modules 须为非空数组/);
});

test('upsertBlock：有标记就只换那一段（不动别的内容），没有就追加在末尾；换行风格跟随原文件', () => {
  const block = renderRoutingBlock({ tasks: [{ task: 'T1', skills: ['be-api'] }], modules: [{ skill: 'fe-api', loads: 'L1' }] });
  const fresh = upsertBlock(null, block);
  assert.equal(fresh, `# AGENTS.md\n\n${block}\n`);
  const appended = upsertBlock('# 我的项目\n\n自己的约定。\n', block);
  assert.ok(appended.startsWith('# 我的项目\n\n自己的约定。\n\n') && appended.endsWith('\n' + END + '\n'));
  const next = renderRoutingBlock({ tasks: [{ task: 'T2', skills: ['be-data'] }], modules: [{ skill: 'fe-api', loads: 'L1' }] });
  const replaced = upsertBlock(appended, next);
  assert.ok(replaced.startsWith('# 我的项目\n\n自己的约定。\n\n'));
  assert.ok(replaced.includes('| T2 |') && !replaced.includes('| T1 |'));
  assert.equal(upsertBlock(replaced, next), replaced);
  // CRLF 文件：换行统一成 CRLF
  const crlf = upsertBlock('# x\r\n\r\n自己的约定。\r\n', block);
  assert.doesNotMatch(crlf, /(^|[^\r])\n/);
  assert.ok(crlf.endsWith('\r\n' + END + '\r\n'));
});

// ---- CLI ----

test('CLI：空目录里新建 AGENTS.md（标题 + 路由段），不建 CLAUDE.md；重跑字节不变', (t) => {
  const root = tmpDir(t);
  const first = run(root);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /已新建 AGENTS\.md/);
  const text = read(root, 'AGENTS.md');
  assert.ok(text.startsWith('# AGENTS.md\n\n' + START) && text.endsWith(END + '\n'));
  assert.match(text, /\| 新建项目（全栈 \/ 仅后端 \/ 仅管理后台 \/ 仅小程序） \| `flow-scaffold`、`tool-mcp` \|/);
  assert.match(text, /\| 写或改后端 Controller \/ Service \/ DTO \/ 端点与 DI 注册 \| `be-api` \|/);
  assert.ok(!fs.existsSync(path.join(root, 'CLAUDE.md')));
  const again = run(root);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /已刷新 AGENTS\.md 的路由段/);
  assert.equal(read(root, 'AGENTS.md'), text);
});

test('CLI：已有 AGENTS.md（没有标记）时原内容原样保留、路由段追加在末尾；清单变了重跑只换那一段', (t) => {
  const root = tmpDir(t);
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# 旧项目的约定\n\n提交前跑测试。\n');
  const first = run(root);
  assert.equal(first.status, 0, first.stderr);
  const text = read(root, 'AGENTS.md');
  assert.ok(text.startsWith('# 旧项目的约定\n\n提交前跑测试。\n\n' + START));
  // 清单少一个任务：只换路由段
  const routing = JSON.parse(fs.readFileSync(ROUTING, 'utf8'));
  const dropped = routing.tasks[routing.tasks.length - 1];
  const shrunk = path.join(root, 'routing.json');
  fs.writeFileSync(shrunk, JSON.stringify({ ...routing, tasks: routing.tasks.slice(0, -1) }, null, 2));
  const second = run(root, ['--routing', shrunk]);
  assert.equal(second.status, 0, second.stderr);
  const after = read(root, 'AGENTS.md');
  assert.ok(after.startsWith('# 旧项目的约定\n\n提交前跑测试。\n\n' + START));
  assert.ok(!after.includes(`| ${dropped.task} |`) && text.includes(`| ${dropped.task} |`));
  assert.equal(fs.readdirSync(root).filter(f => f !== 'routing.json').length, 1);
});

test('CLI：项目根已有 CLAUDE.md 时末尾补一行 @AGENTS.md（只补一次）；--stdout 只打印不写文件；清单缺失退出码 1、参数不认识退出码 2', (t) => {
  const root = tmpDir(t);
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# 项目说明\n\n先读 README。\n');
  const first = run(root);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /末尾补了一行 @AGENTS\.md/);
  assert.equal(read(root, 'CLAUDE.md'), '# 项目说明\n\n先读 README。\n\n@AGENTS.md\n');
  run(root);
  assert.equal(read(root, 'CLAUDE.md'), '# 项目说明\n\n先读 README。\n\n@AGENTS.md\n');

  const peek = tmpDir(t);
  const out = run(peek, ['--stdout']);
  assert.equal(out.status, 0, out.stderr);
  assert.ok(out.stdout.startsWith(START) && out.stdout.trimEnd().endsWith(END));
  assert.deepEqual(fs.readdirSync(peek), []);

  const missing = run(peek, ['--routing', path.join(peek, 'nope.json')]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /nope\.json/);
  assert.deepEqual(fs.readdirSync(peek), []);
  assert.equal(run(peek, ['--bogus']).status, 2);
});
