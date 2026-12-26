import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseEnvExample, discoverExamples, fillFileRel, isPlaceholder, parseFillFile,
  evaluateFill, diffExamples, buildHandover, renderHandover, renderFillFile, appendMissingKeys,
} from './config-export.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(__dirname, 'config-export.mjs');

const EXAMPLE = `# ============================================================================
# Demo 宿主部署配置示例
# ============================================================================

# ============ 一、生产必填 ============

# 用途：业务库连接串
# 必填 / 可选：必填（缺失即启动失败）
# 对应 appsettings：ConnectionString
# 来源：appsettings.json
# 敏感：是
# 沿用：建议沿用
ConnectionString=Host=<DB_HOST>;Password=<DB_PASSWORD>;Database=demo

# 用途：运行环境
# 必填 / 可选：可选（默认 Production）
# 敏感：否
# 沿用：可重新生成
#ASPNETCORE_ENVIRONMENT=Production

# ============ 三、Compose 部署变量 ============

# 用途：时区
# 必填 / 可选：必填（容器日志时间）
# 敏感：否
# 沿用：可重新生成
TZ=Asia/Shanghai
`;

const tmpProject = t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-export-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.mkdirSync(path.join(d, 'deploy'), { recursive: true });
  fs.writeFileSync(path.join(d, 'deploy', '.env.example'), EXAMPLE);
  return d;
};

test('parseEnvExample：分组、必填/可选、敏感、沿用、用途与注释块', () => {
  const groups = parseEnvExample(EXAMPLE);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].title, '一、生产必填');
  assert.deepEqual(groups[0].items.map(i => i.key), ['ConnectionString', 'ASPNETCORE_ENVIRONMENT']);
  const cs = groups[0].items[0];
  assert.equal(cs.required, true);
  assert.equal(cs.sensitive, true);
  assert.equal(cs.keep, '建议沿用');
  assert.equal(cs.commented, false);
  const envItem = groups[0].items[1];
  assert.equal(envItem.required, false);
  assert.equal(envItem.commented, true);
  assert.equal(groups[1].items[0].key, 'TZ');
});

test('discoverExamples / fillFileRel / isPlaceholder', (t) => {
  const dir = tmpProject(t);
  fs.writeFileSync(path.join(dir, 'deploy', 'payment.env.example'), EXAMPLE);
  const ex = discoverExamples(dir);
  assert.deepEqual(ex.map(e => e.host), ['app', 'payment']);
  assert.equal(fillFileRel('test', 'app'), 'config/env/test/app.env');
  assert.equal(fillFileRel('prod', 'payment'), 'config/env/prod/payment.env');
  assert.equal(isPlaceholder(''), true);
  assert.equal(isPlaceholder('<DB_PASSWORD>'), true);
  assert.equal(isPlaceholder('Host=<DB_HOST>;Port=5432'), true);
  assert.equal(isPlaceholder('127.0.0.1'), false);
});

test('gen：生成空值填写件；已有文件只追加新键，不覆盖已有值', (t) => {
  const dir = tmpProject(t);
  const gen = spawnSync(process.execPath, [SCRIPT, 'gen', '--env', 'test', '--dir', dir], { encoding: 'utf8' });
  assert.equal(gen.status, 0, gen.stderr);
  const file = path.join(dir, 'config', 'env', 'test', 'app.env');
  assert.ok(fs.existsSync(file));
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes('ConnectionString='));
  assert.ok(text.includes('#ASPNETCORE_ENVIRONMENT='));
  assert.ok(!text.includes('<DB_PASSWORD>'), '填写件不应包含示例占位值');
  // 用户填值
  fs.writeFileSync(file, text.replace('ConnectionString=', 'ConnectionString=postgres://db.local').replace('TZ=', 'TZ=Asia/Shanghai'));
  // 新 example 增加一个键
  fs.appendFileSync(path.join(dir, 'deploy', '.env.example'), '\n# 用途：日志级别\n# 必填 / 可选：必填（排查用）\n# 敏感：否\n# 沿用：可重新生成\nLogging__Level=Information\n');
  const gen2 = spawnSync(process.execPath, [SCRIPT, 'gen', '--env', 'test', '--dir', dir], { encoding: 'utf8' });
  assert.equal(gen2.status, 0, gen2.stderr);
  const text2 = fs.readFileSync(file, 'utf8');
  assert.ok(text2.includes('postgres://db.local'), '已有值不能被覆盖');
  assert.ok(text2.includes('Logging__Level='));
  assert.match(gen2.stdout, /Logging__Level/);
});

test('check：只报未填键名（必填退出 1），绝不输出值', (t) => {
  const dir = tmpProject(t);
  fs.mkdirSync(path.join(dir, 'config', 'env', 'test'), { recursive: true });
  const fill = path.join(dir, 'config', 'env', 'test', 'app.env');
  fs.writeFileSync(fill, 'ConnectionString=\nTZ=Asia/Shanghai\n');
  const r = spawnSync(process.execPath, [SCRIPT, 'check', '--env', 'test', '--dir', dir], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /必填未填（1）：ConnectionString/);
  assert.ok(!r.stdout.includes('Asia/Shanghai'), 'check 不能回显值');
  fs.writeFileSync(fill, 'ConnectionString=postgres://real-secret\nTZ=Asia/Shanghai\n');
  const ok = spawnSync(process.execPath, [SCRIPT, 'check', '--env', 'test', '--dir', dir], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.ok(!ok.stdout.includes('real-secret'));
});

test('diff 与 handover：比对键说明、交接单不含值、基线标新增', (t) => {
  const newer = EXAMPLE.replace('TZ=Asia/Shanghai', 'TZ=Asia/Shanghai\nNewKey=x');
  const d = diffExamples(EXAMPLE, newer);
  assert.deepEqual(d.added, ['NewKey']);
  assert.deepEqual(d.removed, []);
  const h = buildHandover({ env: 'prod', host: 'app', exampleText: newer, fillText: 'ConnectionString=postgres://secret\nTZ=Asia/Shanghai\n', baselineText: EXAMPLE });
  const md = renderHandover([h], 'prod');
  assert.ok(md.includes('`ConnectionString`'));
  assert.ok(md.includes('新增/变更'));
  assert.ok(!md.includes('postgres://secret'), '交接单不能包含任何值');
  assert.ok(!md.includes('Asia/Shanghai'), '交接单不能包含值');
  // CLI handover 写文件
  const dir = tmpProject(t);
  fs.mkdirSync(path.join(dir, 'config', 'env', 'prod'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'config', 'env', 'prod', 'app.env'), 'ConnectionString=postgres://secret\nTZ=Asia/Shanghai\n');
  const r = spawnSync(process.execPath, [SCRIPT, 'handover', '--env', 'prod', '--dir', dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes('将覆盖'), '首次生成交接单不提示覆盖');
  const again = spawnSync(process.execPath, [SCRIPT, 'handover', '--env', 'prod', '--dir', dir], { encoding: 'utf8' });
  assert.equal(again.status, 0, again.stderr);
  assert.ok(again.stdout.includes('将覆盖：deploy/config-handover-prod.md'), '覆盖已有交接单要提示');
  const out = fs.readFileSync(path.join(dir, 'deploy', 'config-handover-prod.md'), 'utf8');
  assert.ok(out.includes('配置交接单（prod 环境）'));
  assert.ok(!out.includes('postgres://secret'));
});

test('零配置：键清单里没有键时 gen 不生成填写件、check 直接通过、handover 不生成交接单', (t) => {
  const dir = tmpProject(t);
  fs.writeFileSync(path.join(dir, 'deploy', '.env.example'), [
    '# ============================================================================',
    '# site 静态站（demo / site，appType=linux-static）部署配置示例',
    '# 说明：本组件是纯静态站，没有运行时配置键',
    '',
    '# ============ 一、生产必填 ============',
    '# （无）',
    '',
    '# ============ 二、按现场可选 ============',
    '# （无）',
    '',
  ].join('\n'));
  const gen = spawnSync(process.execPath, [SCRIPT, 'gen', '--env', 'test', '--dir', dir], { encoding: 'utf8' });
  assert.equal(gen.status, 0, gen.stderr);
  assert.match(gen.stdout, /\[app\] 没有配置键（零配置）：不生成填写件/);
  assert.ok(!fs.existsSync(path.join(dir, 'config', 'env', 'test', 'app.env')), '零配置不留下只有文件头的填写件');
  const check = spawnSync(process.execPath, [SCRIPT, 'check', '--env', 'test', '--dir', dir], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.match(check.stdout, /\[app\] 没有配置键（零配置）：不需要填写件与交接单/);
  const h = spawnSync(process.execPath, [SCRIPT, 'handover', '--env', 'test', '--dir', dir], { encoding: 'utf8' });
  assert.equal(h.status, 0, h.stderr);
  assert.match(h.stdout, /没有配置键（零配置）：不需要交接单，未生成文件/);
  assert.ok(!fs.existsSync(path.join(dir, 'deploy', 'config-handover-test.md')));
});

test('多宿主：deploy/<Service>.env.example 生成独立填写件；renderFillFile/appendMissingKeys 纯函数', () => {
  const text = renderFillFile(EXAMPLE, 'test', 'app');
  assert.ok(text.includes('ConnectionString='));
  const appended = appendMissingKeys('ConnectionString=x\n', EXAMPLE);
  assert.deepEqual(appended.added, ['ASPNETCORE_ENVIRONMENT', 'TZ']);
  assert.ok(appended.text.includes('ConnectionString=x'));
  assert.ok(appended.text.includes('#ASPNETCORE_ENVIRONMENT='));
  assert.equal(parseFillFile('A=1\n#B=2\n').get('B').active, false);
  const ev = evaluateFill(EXAMPLE, 'ConnectionString=ok\n#ASPNETCORE_ENVIRONMENT=Production\nTZ=Asia/Shanghai\n');
  assert.deepEqual(ev.unfilledRequired, []);
  assert.deepEqual(ev.unfilledOptional, ['ASPNETCORE_ENVIRONMENT']);
});
