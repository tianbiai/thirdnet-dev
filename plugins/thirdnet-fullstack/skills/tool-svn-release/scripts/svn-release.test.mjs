import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectLayout, branchUrlFor, resolveBranchUrl, parseSvnInfoXml, parseSvnStatusXml,
  parseSvnListXml, parseSvnLogXml, classifyRejected, scanSecretText, buildCommitPlan,
  deriveCommitMessage, formatDate, validateBranchName, committedRevision, expandUnversioned, svnAuthArgs,
  outdatedFromStatus, CODE_EXT, parsePathFilter, underAny, GLOBAL_IGNORES,
} from './svn-release.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(__dirname, 'svn-release.mjs');

const tmpDir = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'svn-release-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

// ---- 纯函数 ----

test('detectLayout：trunk 布局的 trunk / branches / tags 都归到同一项目根', () => {
  const a = detectLayout('svn://host/repo/demo/trunk');
  assert.equal(a.layout, 'trunk');
  assert.equal(a.projectRoot, 'svn://host/repo/demo');
  assert.equal(detectLayout('svn://host/repo/demo/branches/release-20261222').projectRoot, 'svn://host/repo/demo');
  assert.equal(detectLayout('svn://host/repo/demo/branches/release-20261222').branchName, 'release-20261222');
  assert.equal(detectLayout('svn://host/repo/demo/tags/2026.12.1').projectRoot, 'svn://host/repo/demo');
});

test('detectLayout：同级目录布局识别主项目与 .Proto / .Release 分支', () => {
  const main = detectLayout('svn://host/repo/apps/Portal');
  assert.equal(main.layout, 'sibling');
  assert.equal(main.parentUrl, 'svn://host/repo/apps');
  assert.equal(main.projectName, 'Portal');
  assert.equal(main.mainUrl, 'svn://host/repo/apps/Portal');
  const proto = detectLayout('svn://host/repo/apps/Portal.Proto.Alarm');
  assert.equal(proto.layout, 'sibling');
  assert.equal(proto.projectName, 'Portal');
  assert.equal(proto.branchName, 'Portal.Proto.Alarm');
});

test('branchUrlFor / resolveBranchUrl：两种布局的命名与校验', () => {
  const trunk = detectLayout('svn://host/repo/demo/trunk');
  const sibling = detectLayout('svn://host/repo/apps/Portal');
  assert.equal(branchUrlFor(trunk, 'release-20261222'), 'svn://host/repo/demo/branches/release-20261222');
  assert.equal(branchUrlFor(sibling, 'release-20261222'), 'svn://host/repo/apps/Portal.Release-20261222');
  assert.equal(resolveBranchUrl(trunk, 'main'), 'svn://host/repo/demo/trunk');
  assert.equal(resolveBranchUrl(sibling, 'release-20261222'), 'svn://host/repo/apps/Portal.Release-20261222');
  assert.equal(resolveBranchUrl(trunk, 'svn://x/y'), 'svn://x/y');
  assert.throws(() => validateBranchName('../bad'), /不合法/);
  assert.equal(formatDate(new Date(2026, 11, 22)), '20261222');
});

test('parseSvnInfoXml / parseSvnStatusXml / parseSvnListXml / parseSvnLogXml', () => {
  const info = parseSvnInfoXml(`<?xml version="1.0"?><info><entry kind="dir" path="." revision="7"><url>svn://host/repo/demo/trunk</url><relative-url>^/demo/trunk</relative-url><repository><root>svn://host/repo</root></repository><wc-info><wcroot-abspath>/work/demo</wcroot-abspath></wc-info></entry></info>`);
  assert.deepEqual(info, { url: 'svn://host/repo/demo/trunk', revision: '7', lastChanged: '', wcRoot: '/work/demo', repoRoot: 'svn://host/repo', relativeUrl: '^/demo/trunk' });
  // svn info -r HEAD <url>：revision 是版本库当前修订号，commit revision 才是这条路径最后一次改动的修订号
  const head = parseSvnInfoXml(`<?xml version="1.0"?><info><entry kind="dir" path="svn://host/repo/demo/trunk" revision="9"><url>svn://host/repo/demo/trunk</url><commit revision="7"><author>lab</author></commit></entry></info>`);
  assert.equal(head.revision, '9');
  assert.equal(head.lastChanged, '7');
  const st = parseSvnStatusXml(`<status><target path="."><entry path="src/a.cs"><wc-status props="none" item="modified" revision="6"/></entry><entry path="new.txt"><wc-status item="unversioned"/></entry><entry path="x"><wc-status item="conflicted" tree-conflicted="true"/></entry></target></status>`);
  assert.equal(st.length, 3);
  assert.equal(st[0].item, 'modified');
  assert.equal(st[1].item, 'unversioned');
  assert.equal(st[2].treeConflicted, true);
  // svn status -u：repos-status 不是 none 的条目就是远端有、本地没有的更新；普通 status 的输出里没有这个元素
  const up = parseSvnStatusXml('<status against="9"><target path="."><entry path="src/b.cs"><wc-status item="normal" props="none" revision="6"></wc-status><repos-status item="modified" props="none"></repos-status></entry><entry path="conf"><wc-status item="normal" props="none" revision="6"></wc-status><repos-status item="none" props="modified"></repos-status></entry><entry path="ok.txt"><wc-status item="normal" props="none" revision="6"></wc-status><repos-status item="none" props="none"></repos-status></entry></target></status>');
  assert.deepEqual(outdatedFromStatus(up), ['src/b.cs', 'conf']);
  assert.deepEqual(outdatedFromStatus(st), []);
  assert.deepEqual(outdatedFromStatus(null), []);
  assert.deepEqual(parseSvnListXml('<lists><list path="x"><entry kind="dir"><name>release-1</name></entry></list></lists>'), ['release-1']);
  const log = parseSvnLogXml('<log><logentry revision="8"><author>dev</author><date>2026-12-22T00:00:00Z</date><msg>feat: x</msg></logentry></log>');
  assert.equal(log[0].revision, '8');
  // 提交修订号只认英文客户端的「Committed revision N.」；本地化输出返回空串，由调用方改查版本库
  assert.equal(committedRevision('Sending        ci/Jenkinsfile\nTransmitting file data .done\nCommitted revision 12.\n'), '12');
  assert.equal(committedRevision('提交后的版本为 12。\n'), '');
  assert.equal(log[0].author, 'dev');
});

test('classifyRejected 与 scanSecretText：拒绝名单、私钥、明文敏感键；不回显值', () => {
  assert.ok(GLOBAL_IGNORES.includes('.zcode'), '全局忽略清单要含 .zcode 目录');
  assert.ok(classifyRejected('deploy/.env'));
  assert.ok(classifyRejected('config/env/test/app.env'));
  assert.ok(classifyRejected('backend/Admin/appsettings.Development.json'));
  // 小程序代码上传密钥（private.<appid>.key）只能存进 Jenkins 凭据，不能进版本库
  assert.match(classifyRejected('ci/keys/private.wx0123456789abcdef.key'), /私钥/);
  assert.ok(classifyRejected('cert/server.pfx'));
  assert.equal(classifyRejected('deploy/.env.example'), null);
  assert.equal(classifyRejected('deploy/project.json'), null);
  assert.equal(classifyRejected('src/Program.cs'), null);
  // ZCode 的 MCP 配置目录（tool-mcp 在里面写真实连接串）：整目录拒绝，忽略规则没生效时也进不了提交计划
  assert.match(classifyRejected('.zcode/config.json'), /\.zcode\/ 不入库/);
  assert.match(classifyRejected('sub/.zcode/config.json'), /\.zcode\/ 不入库/);
  assert.equal(classifyRejected('src/zcode.ts'), null);
  const zcodePlan = buildCommitPlan({ changes: [{ path: '.zcode/config.json', item: 'unversioned' }], rootDir: null });
  assert.equal(zcodePlan.clean, false);
  assert.deepEqual(zcodePlan.rejected.map(x => x.path), ['.zcode/config.json']);
  const secret = 'super-secret-value-987';
  const hits = scanSecretText(`-----BEGIN RSA PRIVATE KEY-----\nabc\nDatabase__Password=${secret}\n`, 'deploy/app.env');
  assert.ok(hits.some(h => h.includes('私钥块')));
  assert.ok(hits.some(h => h.includes('Database__Password')));
  assert.ok(!JSON.stringify(hits).includes(secret), '扫描结果不能包含密钥值');
  assert.deepEqual(scanSecretText('Database__Password=<DB_PASSWORD>\nTZ=Asia/Shanghai\n', 'deploy/.env.example'), []);
  // 连接串：整体不是占位，但密码部分是 <…>——值里任何位置带占位就不算明文
  assert.deepEqual(scanSecretText('ConnectionStrings__Default=Host=postgres;Port=5432;Database=app;Username=app;Password=<DB_PASSWORD>\n', 'deploy/.env.example'), []);
  assert.deepEqual(scanSecretText('API_KEY=<在此填写>=', 'config/env/example.env'), []);
  // 真正的明文（含尖括号的 HTML 片段、SQL 片段）仍然拦：尖括号里必须有占位的样子（不含空白之外的锚定不做限制，只要求成对）
  assert.ok(scanSecretText('DB_PASSWORD=pa55w0rd!<x>\n', 'deploy/.env.example').length === 0, '成对尖括号一律视为占位（宁可放过也不回显）');
  assert.ok(scanSecretText('DB_PASSWORD=hunter2\n', 'deploy/.env.example').some(h => h.includes('非占位值')));
  assert.ok(scanSecretText('DB_PASSWORD=a < b\n', 'deploy/.env.example').some(h => h.includes('非占位值')), '不成对的 < 不算占位');
});

test('parsePathFilter / underAny：归一成相对根、越界与空值报错、子路径命中', () => {
  const root = path.resolve('/wc');
  assert.equal(parsePathFilter(undefined, root), null);
  assert.equal(parsePathFilter('', root), null);
  assert.deepEqual(parsePathFilter('ci, deploy/,src/app/', root), ['ci', 'deploy', 'src/app']);
  assert.deepEqual(parsePathFilter(path.join(root, 'ci', 'Jenkinsfile'), root), ['ci/Jenkinsfile']);
  assert.throws(() => parsePathFilter('../outside', root), /超出工作副本/);
  assert.throws(() => parsePathFilter(',', root), /没有有效的路径/);
  assert.equal(underAny('ci/Jenkinsfile', ['ci']), true);
  assert.equal(underAny('ci', ['ci']), true);
  assert.equal(underAny('cix/a', ['ci']), false, '前缀相同但不是子路径');
  assert.equal(underAny('src/a', ['ci']), false);
});

test('buildCommitPlan --paths：范围外的改动不进计划、不参与阻断；范围只提交所选路径', (t) => {
  const dir = tmpDir(t);
  const read = f => fs.readFileSync(f, 'utf8');
  const mk = (rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  mk('changelog.md', '# changelog\n\n- 新增活动管理\n');
  mk('src/a.cs', 'class A {}\n');
  mk('src/b.cs', 'class B {}\n');
  mk('docs/x.md', 'x\n');
  const changes = [
    { path: 'src/a.cs', item: 'modified' }, { path: 'src/b.cs', item: 'modified' },
    { path: 'changelog.md', item: 'modified' }, { path: 'docs/x.md', item: 'modified' },
    // 范围外的冲突与明文密钥：不提交它们，所以不该拦这次提交
    { path: 'docs/y.md', item: 'conflicted' },
    { path: 'deploy/.env', item: 'modified' },
  ];
  mk('deploy/.env', 'DB_PASSWORD=hunter2\n');
  const full = buildCommitPlan({ changes, rootDir: dir, readFile: read });
  assert.ok(!full.clean, '整库提交时范围外的冲突/密钥应当阻断');
  const part = buildCommitPlan({ changes, rootDir: dir, read, paths: ['src'] });
  assert.deepEqual(part.modify.sort(), ['src/a.cs', 'src/b.cs']);
  // 范围外的四项：changelog.md、docs/x.md、冲突的 docs/y.md、deploy/.env
  assert.equal(part.skipped, 4);
  assert.deepEqual(part.blockers, ['改了代码但没有更新 changelog.md / spec（确认无需更新可加 --allow-no-changelog）']);
  // 把 changelog 带进范围就干净了；或者确认无需更新时用 --allow-no-changelog 放行
  const both = buildCommitPlan({ changes, rootDir: dir, read, paths: ['src', 'changelog.md'] });
  assert.equal(both.clean, true, both.blockers.join(';'));
  assert.equal(buildCommitPlan({ changes, rootDir: dir, read, paths: ['src'], allowNoChangelog: true }).clean, true);
  // 范围内的密钥照拦（参数名是 readFile：传错键名会让函数退回到「文件存在才读」，测试里必须用对）
  const leak = buildCommitPlan({ changes: [{ path: 'src/secret.env', item: 'modified' }], rootDir: dir, readFile: () => 'DB_PASSWORD=hunter2\n', paths: ['src'] });
  assert.ok(!leak.clean, JSON.stringify(leak));
  assert.match(leak.blockers.join(';'), /src\/secret\.env：键 DB_PASSWORD 有非占位值/);
  // --paths 不能成为绕过拒绝名单的后门：拒绝文件（deploy/.env）只要落在所选范围内就照拦，不论范围写成
  // 它的上级目录（deploy）还是和别的目录并列（ci,deploy）；只有范围明确不含它时它才不在计划里——那时它也不会被提交
  const withReject = [{ path: 'ci', item: 'unversioned' }, { path: 'deploy/.env', item: 'unversioned' }, { path: 'deploy/README.md', item: 'unversioned' }];
  for (const paths of [['ci', 'deploy'], ['deploy']]) {
    const r = buildCommitPlan({ changes: withReject, rootDir: null, paths });
    assert.equal(r.clean, false, `--paths ${paths.join(',')}：范围内的拒绝文件必须拦`);
    assert.deepEqual(r.rejected.map(x => x.path), ['deploy/.env']);
  }
  const onlyCi = buildCommitPlan({ changes: withReject, rootDir: null, paths: ['ci'] });
  assert.equal(onlyCi.clean, true);
  assert.deepEqual(onlyCi.add, ['ci'], '只提交 ci：deploy 下的东西不进计划');
  // 前面几处也都把 readFile 写成了 read：那些断言依赖的是磁盘上真实存在的文件（走默认读取分支），恰好成立；
  // 这里改成正确的键名，让它们走注入的读取器
});

test('CLI：commit --paths 只提交所选路径；新加入的 deploy/、config/ 在同一次提交里设好 svn:ignore', (t) => {
  const dir = tmpDir(t);
  const wc = path.join(dir, 'wc');
  const w = (rel, text) => { const f = path.join(wc, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  w('changelog.md', '# changelog\n\n- 新增活动管理\n');
  w('src/a.cs', 'class A {}\n');
  w('docs/x.md', 'x\n');
  w('ci/Jenkinsfile', 'pipeline { agent any }\n');
  w('deploy/README.md', 'deploy\n');
  w('deploy/project.json', '{}\n');
  w('config/README.md', 'config\n');
  const state = { ...baseState(wc), status: [
    { path: 'src/a.cs', item: 'modified' }, { path: 'changelog.md', item: 'modified' }, { path: 'docs/x.md', item: 'modified' },
    { path: 'ci', item: 'unversioned' }, { path: 'deploy', item: 'unversioned' }, { path: 'config', item: 'unversioned' },
  ] };
  const fake = makeFakeSvn(dir, state);
  // plan：显示只提交的范围与其余未纳入的数量
  let r = fake.cli(['commit', 'plan', '--path', wc, '--paths', 'ci,deploy,config', '--message', 'feat: 接入发布标准']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /只提交：ci、deploy、config/);
  assert.match(r.stdout, /其余 3 项改动不在范围内/);
  assert.doesNotMatch(r.stdout, /新增：src/);
  // apply：commit 的目标是三个目录，不是工作副本根；svn:ignore 在 add 之后、commit 之前设到 deploy/ 与 config/
  r = fake.cli(['commit', 'apply', '--path', wc, '--paths', 'ci,deploy,config', '--message', 'feat: 接入发布标准', '--yes', '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.paths, ['ci', 'deploy', 'config']);
  const cmds = fake.readLog().map(a => a[0]);
  const iAdd = cmds.lastIndexOf('add'), iPropset = cmds.indexOf('propset'), iCommit = cmds.lastIndexOf('commit');
  assert.ok(iAdd >= 0 && iCommit > iAdd, cmds.join(','));
  assert.ok(iPropset > iAdd && iPropset < iCommit, `propset 应在 add 之后、commit 之前：${cmds.join(',')}`);
  const commitCall = fake.readLog().filter(a => a[0] === 'commit').at(-1);
  assert.ok(commitCall.includes(path.join(wc, 'ci')) && commitCall.includes(path.join(wc, 'deploy')) && commitCall.includes(path.join(wc, 'config')), commitCall.join(' '));
  assert.ok(!commitCall.includes(path.join(wc, 'src')), '范围外的路径不应出现在 commit 目标里');
  const props = JSON.parse(fs.readFileSync(fake.stateFile, 'utf8')).props || {};
  assert.equal(props['svn:ignore@' + path.join(wc, 'deploy')], '.env');
  assert.equal(props['svn:ignore@' + path.join(wc, 'config')], 'env');
  // 不带 --paths：提交目标仍是工作副本根（向后兼容）——目标里有 wc 根，且不带任何子目录
  const fake2 = makeFakeSvn(dir, state);
  r = fake2.cli(['commit', 'apply', '--path', wc, '--message', 'feat: 接入发布标准', '--yes', '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const commit2 = fake2.readLog().filter(a => a[0] === 'commit').at(-1);
  assert.ok(commit2.includes(wc), commit2.join(' '));
  assert.ok(!commit2.some(a => a.startsWith(wc + path.sep)), '不带 --paths 时不应出现子目录目标：' + commit2.join(' '));
});

test('CLI：ignores ensure——目录未入库时提示可以用 commit 一次搞定，不必先提交两次', (t) => {
  const dir = tmpDir(t);
  const wc = path.join(dir, 'wc');
  // 「还没入库」的目录在磁盘上存在，只是 svn info 查不到；磁盘上没有的目录另有一条用例（不算待办）
  fs.mkdirSync(path.join(wc, 'config'), { recursive: true });
  const fake = makeFakeSvn(dir, { ...baseState(wc), failInfo: path.join(wc, 'config') });
  let r = fake.cli(['ignores', 'ensure', '--path', wc, '--yes']);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /待办：config\/ 还没提交进版本库/);
  assert.match(r.stdout, /commit apply 会在把它加入版本库的同一次提交里顺带设好 svn:ignore/);
  assert.match(r.stdout, /--paths deploy,config/);
});

test('buildCommitPlan：干净计划、冲突、缺 changelog、密钥阻断、allowNoChangelog', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'svn-plan-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'a.cs'), 'class A {}\n');
  fs.writeFileSync(path.join(root, 'changelog.md'), '# changelog\n\n- 新增活动管理\n');
  fs.writeFileSync(path.join(root, 'deploy.env'), 'Database__Password=leak\n');
  try {
    const clean = buildCommitPlan({ changes: [{ path: 'src/a.cs', item: 'modified' }, { path: 'changelog.md', item: 'modified' }], rootDir: root });
    assert.equal(clean.clean, true);
    assert.deepEqual(clean.modify, ['src/a.cs', 'changelog.md']);
    assert.equal(clean.message, 'feat: 新增活动管理');

    const noDoc = buildCommitPlan({ changes: [{ path: 'src/a.cs', item: 'modified' }], rootDir: root });
    assert.equal(noDoc.clean, false);
    assert.ok(noDoc.blockers.some(b => b.includes('changelog.md')));
    const allowed = buildCommitPlan({ changes: [{ path: 'src/a.cs', item: 'modified' }], rootDir: root, allowNoChangelog: true });
    assert.equal(allowed.clean, true);
    // 「改了代码」只认源文件扩展名：页面、样式、脚本、SQL 都算；清单、锁文件这类 json 与 md 不算
    for (const f of ['site/index.html', 'src/App.vue', 'pages/index.wxml', 'db/migrate.sql', 'build.ps1']) {
      const p = buildCommitPlan({ changes: [{ path: f, item: 'modified' }], rootDir: root });
      assert.equal(p.clean, false, f);
      assert.ok(p.blockers.some(b => b.includes('changelog.md')), f);
    }
    assert.equal(buildCommitPlan({ changes: [{ path: 'ci/release-manifest.json', item: 'modified' }, { path: 'README.md', item: 'modified' }], rootDir: root }).clean, true);

    const conflict = buildCommitPlan({ changes: [{ path: 'src/a.cs', item: 'conflicted' }], rootDir: root });
    assert.ok(conflict.blockers.some(b => b.includes('冲突')));

    const secretPlan = buildCommitPlan({ changes: [{ path: 'deploy.env', item: 'unversioned' }], rootDir: root });
    assert.ok(secretPlan.blockers.some(b => b.includes('deploy.env')));
    assert.ok(!JSON.stringify(secretPlan).includes('leak'));
    assert.deepEqual(deriveCommitMessage('# x\n\n- 修复登录'), 'fix: 修复登录');
    assert.equal(deriveCommitMessage('# x\ny=1'), 'chore: 提交改动');

    // 只有属性改动的条目（忽略规则）：svn 报 item="normal" props="modified"，要进计划的 props 列表而不是被漏掉
    const parsed = parseSvnStatusXml('<?xml version="1.0"?><status><target path="wc"><entry path="wc"><wc-status item="normal" revision="2" props="modified"></wc-status></entry><entry path="wc\\deploy"><wc-status item="normal" revision="2" props="modified"></wc-status></entry><entry path="wc\\changelog.md"><wc-status item="modified" props="none"></wc-status></entry></status>');
    assert.deepEqual(parsed.map(e => [e.item, e.props]), [['normal', 'modified'], ['normal', 'modified'], ['modified', 'none']]);
    const propPlan = buildCommitPlan({ changes: parsed.map(e => ({ path: e.path, item: e.item, props: e.props })), rootDir: root, message: 'chore: 补忽略规则' });
    assert.equal(propPlan.clean, true);
    assert.deepEqual(propPlan.modify, ['wc/changelog.md']);
    assert.deepEqual(propPlan.props, ['wc', 'wc/deploy']);
    const onlyProps = buildCommitPlan({ changes: [{ path: 'wc/deploy', item: 'normal', props: 'modified' }], rootDir: root, message: 'chore: 补忽略规则' });
    assert.equal(onlyProps.clean, true);
    assert.deepEqual(onlyProps.props, ['wc/deploy']);
    assert.equal(onlyProps.add.length + onlyProps.modify.length + onlyProps.remove.length, 0);
    // 只有属性改动又没给提交说明：不拿 changelog 的第一条（会和上一次提交撞成同一句）
    assert.equal(buildCommitPlan({ changes: [{ path: 'wc/deploy', item: 'normal', props: 'modified' }], rootDir: root }).message, 'chore: 补齐 SVN 忽略规则');

    // 未纳管的新目录：svn status 只给一条目录项，svn add 却会整目录加入——必须展开到文件做拒绝名单与内容扫描
    fs.mkdirSync(path.join(root, 'deploy', 'ssl', 'sub'), { recursive: true });
    fs.mkdirSync(path.join(root, 'deploy', 'node_modules', 'x'), { recursive: true });
    fs.writeFileSync(path.join(root, 'deploy', 'ssl', 'server.key'), '-----BEGIN RSA PRIVATE KEY-----\nabc\n');
    fs.writeFileSync(path.join(root, 'deploy', 'ssl', 'sub', 'a.txt'), 'hello\n');
    fs.writeFileSync(path.join(root, 'deploy', 'ssl', 'notes.md'), 'token is AKIAABCDEFGHIJKLMNOP here\n');
    fs.writeFileSync(path.join(root, 'deploy', 'node_modules', 'x', 'server.key'), '-----BEGIN RSA PRIVATE KEY-----\nignored dir\n');
    assert.deepEqual(expandUnversioned('deploy/ssl', root), ['deploy/ssl/notes.md', 'deploy/ssl/server.key', 'deploy/ssl/sub/a.txt']);
    const newDir = buildCommitPlan({ changes: [{ path: 'deploy/ssl', item: 'unversioned' }], rootDir: root, message: 'chore: 新目录' });
    assert.equal(newDir.clean, false);
    assert.deepEqual(newDir.add, ['deploy/ssl']);
    // 新目录里的文件记进 newFiles：计划里要让用户看清 svn add 会加进去什么
    assert.deepEqual(newDir.newFiles, { 'deploy/ssl': ['deploy/ssl/notes.md', 'deploy/ssl/server.key', 'deploy/ssl/sub/a.txt'] });
    assert.deepEqual(newDir.rejected.map(r => r.path), ['deploy/ssl/server.key']);
    assert.deepEqual(newDir.secrets.map(s => [s.path, s.reason]), [['deploy/ssl/notes.md', '包含疑似访问令牌'], ['deploy/ssl/server.key', '包含私钥块']]);
    assert.ok(!JSON.stringify(newDir).includes('AKIAABCDEFGHIJKLMNOP'), '计划里不能出现密钥值');
    // 干净的新目录不受影响；已纳管目录里的既有文件不重复扫描
    fs.rmSync(path.join(root, 'deploy', 'ssl'), { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'deploy', 'ssl'));
    fs.writeFileSync(path.join(root, 'deploy', 'ssl', 'a.txt'), 'hello\n');
    const cleanDir = buildCommitPlan({ changes: [{ path: 'deploy/ssl', item: 'unversioned' }], rootDir: root, message: 'chore: 新目录' });
    assert.equal(cleanDir.clean, true);
    fs.rmSync(path.join(root, 'deploy', 'ssl'), { recursive: true, force: true });
    const newFile = buildCommitPlan({ changes: [{ path: 'deploy/ssl', item: 'unversioned' }], rootDir: root, message: 'chore: 不存在的路径' });
    assert.equal(newFile.clean, true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---- 假 svn 桩的 CLI 测试 ----

function makeFakeSvn(dir, initialState) {
  const script = path.join(dir, 'fake-svn.mjs');
  const stateFile = path.join(dir, 'fake-state.json');
  const logFile = path.join(dir, 'fake-log.jsonl');
  fs.writeFileSync(stateFile, JSON.stringify(initialState));
  fs.writeFileSync(script, `
import fs from 'node:fs';
const stateFile = process.env.FAKE_SVN_STATE;
const logFile = process.env.FAKE_SVN_LOG;
const args = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
fs.appendFileSync(logFile, JSON.stringify(args) + '\\n');
if (args.includes('--password-from-stdin')) fs.appendFileSync(logFile, JSON.stringify(['STDIN', fs.readFileSync(0, 'utf8')]) + '\\n');
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const argValue = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : ''; };
const targetArg = () => args.filter(a => !a.startsWith('--') && !['info','status','propget','propset','update','add','commit','copy','ls','merge','log','-m','-r','-F'].includes(a) && !args[args.indexOf('-m') + 1] && !args[args.indexOf('-r') + 1] && !args[args.indexOf('-F') + 1]).pop() || '';
if (args[0] === 'info') {
  const target = args.filter(a => !a.startsWith('-') && a !== 'info' && args[args.indexOf('-r') + 1] !== a).pop() || '';
  if (state.failInfo && target.includes(state.failInfo)) { process.stderr.write('svn: E160013: not found\\n'); process.exit(1); }
  const isRemote = args.includes('-r') && args.includes('HEAD');
  const rev = isRemote && state.remoteRevision ? state.remoteRevision : state.revision;
  process.stdout.write('<?xml version="1.0"?><info><entry kind="dir" path="." revision="' + rev + '"><url>' + xml(state.url) + '</url><repository><root>' + xml(state.repoRoot || state.url) + '</root></repository><wc-info><wcroot-abspath>' + xml(state.wcRoot) + '</wcroot-abspath></wc-info></entry></info>');
  process.exit(0);
}
if (args[0] === 'status') {
  // -u（联系版本库）：state.outdated 里的条目带上 repos-status；state.failStatusU 模拟版本库连不上
  if (args.includes('-u') && state.failStatusU) { process.stderr.write('svn: E170013: Unable to connect\\n'); process.exit(1); }
  const entries = (state.status || []).map(e => '<entry path="' + xml(e.path) + '"><wc-status props="' + (e.props || 'none') + '" item="' + e.item + '"' + (e.treeConflicted ? ' tree-conflicted="true"' : '') + '/>' + (args.includes('-u') && (state.outdated || []).includes(e.path) ? '<repos-status item="modified" props="none"></repos-status>' : '') + '</entry>').join('');
  process.stdout.write('<?xml version="1.0"?><status><target path=".">' + entries + '</target></status>');
  process.exit(0);
}
if (args[0] === 'propget') {
  const key = args[1] + '@' + args[2];
  const value = (state.props || {})[key];
  if (!value) process.exit(1);
  process.stdout.write(value);
  process.exit(0);
}
if (args[0] === 'propset') {
  state.props = state.props || {};
  state.props[args[1] + '@' + args[3]] = args[2];
  save();
  process.stdout.write('property set\\n');
  process.exit(0);
}
if (args[0] === 'update') { process.stdout.write('At revision ' + state.revision + '.\\n'); process.exit(0); }
if (args[0] === 'add') { process.stdout.write('A ' + args[2] + '\\n'); process.exit(0); }
if (args[0] === 'commit') {
  state.revision = String(Number(state.revision) + 1);
  save();
  process.stdout.write('Committed revision ' + state.revision + '.\\n');
  process.exit(0);
}
if (args[0] === 'copy') { process.stdout.write('Committed revision ' + (Number(state.revision) + 1) + '.\\n'); process.exit(0); }
if (args[0] === 'ls') { process.stdout.write(state.ls || ''); process.exit(0); }
if (args[0] === 'merge') { process.stdout.write(state.mergeOutput || ''); process.exit(state.mergeStatus || 0); }
if (args[0] === 'log') { process.stdout.write(state.logXml || '<log></log>'); process.exit(0); }
process.stderr.write('unknown svn command: ' + args.join(' ') + '\\n'); process.exit(1);
`);
  const readLog = () => fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  const cli = (args, extraEnv = {}, input) => spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    input,
    env: { ...process.env, SVN_RELEASE_SVN: script, FAKE_SVN_STATE: stateFile, FAKE_SVN_LOG: logFile, ...extraEnv },
  });
  return { cli, readLog, script, stateFile, logFile };
}

function baseState(wcRoot) {
  return {
    url: 'svn://lab/demo/trunk', repoRoot: 'svn://lab', wcRoot, revision: '3', remoteRevision: '3',
    status: [{ path: 'src/a.cs', item: 'modified' }, { path: 'changelog.md', item: 'modified' }],
    props: {},
  };
}

test('CLI：status --json 与 commit plan/apply 通过假 svn 桩走通，且按顺序 update → add → commit', (t) => {
  const dir = tmpDir(t);
  const wc = path.join(dir, 'wc');
  fs.mkdirSync(path.join(wc, 'src'), { recursive: true });
  fs.writeFileSync(path.join(wc, 'src', 'a.cs'), 'class A {}\n');
  fs.writeFileSync(path.join(wc, 'changelog.md'), '# changelog\n\n- 新增活动管理\n');
  const fake = makeFakeSvn(dir, baseState(wc));
  const st = fake.cli(['status', '--path', wc, '--json']);
  assert.equal(st.status, 0, st.stderr);
  const obj = JSON.parse(st.stdout);
  assert.equal(obj.layout, 'trunk');
  assert.equal(obj.revision, 3);
  assert.equal(obj.pendingCount, 2);
  const plan = fake.cli(['commit', 'plan', '--path', wc]);
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /提交说明：feat: 新增活动管理/);
  const apply = fake.cli(['commit', 'apply', '--path', wc, '--yes']);
  assert.equal(apply.status, 0, apply.stderr);
  assert.match(apply.stdout, /已提交修订号 r4/);
  const cmds = fake.readLog().map(a => a[0]);
  const iUpdate = cmds.lastIndexOf('update');
  const iCommit = cmds.lastIndexOf('commit');
  assert.ok(iUpdate >= 0 && iCommit > iUpdate, cmds.join(','));
});

test('CLI：密钥文件阻断提交，apply --yes 也拒绝', (t) => {
  const dir = tmpDir(t);
  const wc = path.join(dir, 'wc');
  fs.mkdirSync(path.join(wc, 'deploy'), { recursive: true });
  fs.writeFileSync(path.join(wc, 'deploy', '.env'), 'Database__Password=leakme\n');
  const state = baseState(wc);
  state.status = [{ path: 'deploy/.env', item: 'unversioned' }, { path: 'changelog.md', item: 'modified' }];
  const fake = makeFakeSvn(dir, state);
  const res = fake.cli(['commit', 'apply', '--path', wc, '--yes', '--message', 'config: 更新配置']);
  assert.equal(res.status, 2);
  assert.match(res.stdout, /阻断/);
  assert.ok(!res.stdout.includes('leakme'));
  assert.ok(!fake.readLog().some(a => a[0] === 'commit'), '有阻断时不应执行 svn commit');
});

test('CLI：ignores check/ensure 只补缺、需 --yes 才写属性', (t) => {
  const dir = tmpDir(t);
  const wc = path.join(dir, 'wc');
  fs.mkdirSync(path.join(wc, 'deploy'), { recursive: true });
  fs.mkdirSync(path.join(wc, 'config'), { recursive: true });
  const state = baseState(wc);
  const fake = makeFakeSvn(dir, state);
  const check = fake.cli(['ignores', 'check', '--path', wc]);
  assert.equal(check.status, 1);
  assert.match(check.stdout, /svn:global-ignores/);
  const dry = fake.cli(['ignores', 'ensure', '--path', wc]);
  assert.equal(dry.status, 2);
  assert.ok(!fake.readLog().some(a => a[0] === 'propset'));
  const yes = fake.cli(['ignores', 'ensure', '--path', wc, '--yes']);
  assert.equal(yes.status, 0, yes.stderr);
  assert.ok(fake.readLog().filter(a => a[0] === 'propset').length >= 3);
  const again = fake.cli(['ignores', 'check', '--path', wc]);
  assert.equal(again.status, 0, again.stdout + again.stderr);
});

test('CLI：ignores——config/ 还没入库时先写能写的并列出待办；不带 --yes 也先出计划', (t) => {
  const dir = tmpDir(t);
  const wc = path.join(dir, 'wc');
  fs.mkdirSync(path.join(wc, 'deploy'), { recursive: true });
  fs.mkdirSync(path.join(wc, 'config'), { recursive: true });
  const fake = makeFakeSvn(dir, { ...baseState(wc), failInfo: 'config' });
  const check = fake.cli(['ignores', 'check', '--path', wc]);
  assert.equal(check.status, 1);
  assert.match(check.stdout, /待办：config\/ 还没提交进版本库/);
  const dry = fake.cli(['ignores', 'ensure', '--path', wc]);
  assert.equal(dry.status, 2);
  assert.match(dry.stdout, /svn:global-ignores/);
  assert.match(dry.stdout, /加 --yes 才会写入以上属性/);
  assert.ok(!fake.readLog().some(a => a[0] === 'propset'));
  const yes = fake.cli(['ignores', 'ensure', '--path', wc, '--yes']);
  assert.equal(yes.status, 2, yes.stderr);
  assert.match(yes.stdout, /已补齐 2 处属性/);
  assert.match(yes.stdout, /待办：config\/ 还没提交进版本库/);
  // 写入的只有版本库根的 svn:global-ignores 与 deploy/ 的 svn:ignore
  const sets = fake.readLog().filter(a => a[0] === 'propset').map(a => [a[1], a[3].replace(/\\/g, '/').slice(wc.replace(/\\/g, '/').length)]);
  assert.deepEqual(sets, [['svn:global-ignores', ''], ['svn:ignore', '/deploy']]);
});

test('CLI：ignores——磁盘上没有 config/ 的项目（如纯前端静态站）不算待办，补齐后 check 退出码 0', (t) => {
  // 目录不存在与「目录在、还没入库」此前落在同一个分支：没 config/ 的项目每次检查都有一条消不掉的待办（技能评测里复现）
  const dir = tmpDir(t);
  const wc = path.join(dir, 'wc');
  fs.mkdirSync(path.join(wc, 'deploy'), { recursive: true });
  const fake = makeFakeSvn(dir, { ...baseState(wc), failInfo: 'config' });
  const check = fake.cli(['ignores', 'check', '--path', wc]);
  assert.equal(check.status, 1); // 仍缺版本库根的全局忽略与 deploy/ 的 svn:ignore
  assert.doesNotMatch(check.stdout, /config\/ 还没提交进版本库/);
  const yes = fake.cli(['ignores', 'ensure', '--path', wc, '--yes']);
  assert.equal(yes.status, 0, yes.stderr);
  assert.doesNotMatch(yes.stdout, /config\/ 还没提交进版本库/);
  const again = fake.cli(['ignores', 'check', '--path', wc]);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.match(again.stdout, /忽略规则已齐全/);
  // 不对不存在的目录跑 svn info
  assert.ok(!fake.readLog().some(a => a.join(' ').includes(path.join(wc, 'config'))));
});

test('CLI：commit plan 把新目录展开到文件；只有属性改动时提交说明默认「补齐 SVN 忽略规则」', (t) => {
  const dir = tmpDir(t);
  const wc = path.join(dir, 'wc');
  fs.mkdirSync(path.join(wc, 'ci'), { recursive: true });
  fs.writeFileSync(path.join(wc, 'ci', 'Jenkinsfile'), 'pipeline { agent any }\n');
  fs.writeFileSync(path.join(wc, 'ci', 'release-manifest.json'), '{}\n');
  const state = { ...baseState(wc), status: [{ path: path.join(wc, 'ci'), item: 'unversioned' }] };
  const fake = makeFakeSvn(dir, state);
  const plan = fake.cli(['commit', 'plan', '--path', wc]);
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /新增：ci（2 个文件：ci\/Jenkinsfile、ci\/release-manifest\.json）/);
  state.status = [{ path: path.join(wc, 'config'), item: 'normal', props: 'modified' }];
  fs.writeFileSync(fake.stateFile, JSON.stringify(state));
  const props = fake.cli(['commit', 'plan', '--path', wc]);
  assert.equal(props.status, 0, props.stderr);
  assert.match(props.stdout, /提交说明：chore: 补齐 SVN 忽略规则/);
  assert.match(props.stdout, /属性改动（svn commit 会一并提交）：config/);
});

test('CLI：落后远端按 svn status -u 判断；远端连不上时写明未检查、不算落后', (t) => {
  const dir = tmpDir(t);
  const wc = path.join(dir, 'wc');
  fs.mkdirSync(path.join(wc, 'src'), { recursive: true });
  fs.writeFileSync(path.join(wc, 'src', 'a.cs'), 'class A {}\n');
  // 本地修订号 3 比远端最后改动 5 小：只是混合修订号（提交只让改动到的节点前进），不是落后
  const state = { ...baseState(wc), status: [{ path: 'src/a.cs', item: 'modified' }], remoteRevision: '5' };
  const fake = makeFakeSvn(dir, state);
  const mixed = JSON.parse(fake.cli(['status', '--path', wc, '--json']).stdout);
  assert.deepEqual([mixed.revision, mixed.remoteRevision, mixed.behind, mixed.behindKnown, mixed.outdated], [3, 5, false, true, []]);
  state.outdated = ['src/a.cs'];
  fs.writeFileSync(fake.stateFile, JSON.stringify(state));
  const behind = fake.cli(['status', '--path', wc]);
  assert.equal(behind.status, 2);
  assert.match(behind.stdout, /r3（远端该路径最后改动 r5；落后远端 1 处，先 svn update）/);
  assert.match(behind.stdout, /远端有更新\t/);
  const bj = JSON.parse(fake.cli(['status', '--path', wc, '--json']).stdout);
  assert.deepEqual([bj.behind, bj.behindKnown, bj.outdated], [true, true, ['src/a.cs']]);
  delete state.outdated;
  state.failStatusU = true;
  fs.writeFileSync(fake.stateFile, JSON.stringify(state));
  const down = fake.cli(['status', '--path', wc]);
  assert.equal(down.status, 0, down.stderr);
  assert.match(down.stdout, /未检查是否落后/);
  assert.doesNotMatch(down.stdout, /落后远端/);
  assert.equal(JSON.parse(fake.cli(['status', '--path', wc, '--json']).stdout).behindKnown, false);
});

test('CLI：branch create 计划与 --yes；merge plan 遇冲突返回 2', (t) => {
  const dir = tmpDir(t);
  const wc = path.join(dir, 'wc');
  fs.mkdirSync(wc, { recursive: true });
  const state = baseState(wc);
  state.failInfo = 'branches/';
  state.ls = '<lists><list path="x"><entry kind="dir"><name>release-20261222/</name></entry></list></lists>';
  state.mergeOutput = ' C src/a.cs\nSummary of conflicts:\n  Text conflicts: 1\n';
  state.mergeStatus = 0;
  const fake = makeFakeSvn(dir, state);
  const dry = fake.cli(['branch', 'create', '--path', wc, '--name', 'release-20261222']);
  assert.equal(dry.status, 2, '计划模式（还差 --yes）退出码 2，与文档的退出码约定一致');
  assert.match(dry.stdout, /加 --yes 才会执行/);
  assert.match(dry.stdout, /branches\/release-20261222/);
  assert.ok(!fake.readLog().some(a => a[0] === 'copy'));
  const created = fake.cli(['branch', 'create', '--path', wc, '--name', 'release-20261222', '--from', 'main', '--rev', '3', '--yes']);
  assert.equal(created.status, 0, created.stderr);
  assert.match(created.stdout, /已创建发布分支/);
  const copy = fake.readLog().find(a => a[0] === 'copy');
  assert.ok(copy);
  assert.equal(copy[2], 'svn://lab/demo/trunk@3');
  assert.equal(copy[3], 'svn://lab/demo/branches/release-20261222');
  const merge = fake.cli(['merge', 'plan', '--path', wc, '--from', 'release-20261222']);
  assert.equal(merge.status, 2);
  assert.match(merge.stdout, /发现冲突/);
});

test('CLI：tag create 与 merge apply 不带 --yes 同样只出计划、退出码 2，不碰版本库与工作副本；tag create --yes 才打标签', (t) => {
  const dir = tmpDir(t);
  const wc = path.join(dir, 'wc');
  fs.mkdirSync(wc, { recursive: true });
  const fake = makeFakeSvn(dir, { ...baseState(wc), failInfo: 'tags/' });
  const tag = fake.cli(['tag', 'create', '--path', wc, '--name', 'v1.0.0']);
  assert.equal(tag.status, 2, tag.stdout + tag.stderr);
  assert.match(tag.stdout, /将打标签：svn:\/\/lab\/demo\/trunk → svn:\/\/lab\/demo\/tags\/v1\.0\.0[\s\S]*加 --yes 才会执行/);
  assert.ok(!fake.readLog().some(a => a[0] === 'copy'), '计划模式不打标签');
  const tagged = fake.cli(['tag', 'create', '--path', wc, '--name', 'v1.0.0', '--yes']);
  assert.equal(tagged.status, 0, tagged.stderr);
  assert.match(tagged.stdout, /已打标签：svn:\/\/lab\/demo\/tags\/v1\.0\.0/);
  assert.equal(fake.readLog().find(a => a[0] === 'copy')[3], 'svn://lab/demo/tags/v1.0.0');
  const apply = fake.cli(['merge', 'apply', '--path', wc, '--from', 'release-20261222']);
  assert.equal(apply.status, 2, apply.stdout + apply.stderr);
  assert.match(apply.stdout, /加 --yes 才会执行/);
  assert.ok(!fake.readLog().some(a => a[0] === 'merge'), '计划模式不碰工作副本');
});

test('凭据：所有调用带 --non-interactive；SVN_USERNAME 进参数；密码只经 svn 的标准输入，不进参数与输出', (t) => {
  const dir = tmpDir(t);
  const wc = path.join(dir, 'wc');
  fs.mkdirSync(wc, { recursive: true });
  const fake = makeFakeSvn(dir, { ...baseState(wc), status: [] });
  // 默认：只用缓存认证
  let r = fake.cli(['status', '--path', wc, '--json']);
  assert.equal(r.status, 0, r.stderr);
  let calls = fake.readLog();
  assert.ok(calls.length >= 2);
  for (const c of calls) {
    assert.equal(c[c.length - 1], '--non-interactive');
    assert.ok(!c.includes('--password-from-stdin'));
  }
  // 显式用户 + 密码走标准输入（日志是累积的，只看这次调用新增的行）
  const logged = fake.readLog().length;
  r = fake.cli(['status', '--path', wc, '--json', '--password-from-stdin'], { SVN_USERNAME: 'lab' }, 'topsecret\n');
  assert.equal(r.status, 0, r.stderr);
  calls = fake.readLog().slice(logged);
  const svnCalls = calls.filter(c => c[0] !== 'STDIN');
  assert.ok(svnCalls.length >= 2);
  for (const c of svnCalls) {
    assert.ok(c.includes('--username') && c[c.indexOf('--username') + 1] === 'lab');
    assert.ok(c.includes('--password-from-stdin'));
    assert.ok(c.includes('--no-auth-cache'), '显式给密码时不写认证缓存');
    assert.ok(!c.some(a => String(a).includes('topsecret')), '密码不能出现在命令行参数里');
  }
  const stdinLines = calls.filter(c => c[0] === 'STDIN');
  assert.equal(stdinLines.length, svnCalls.length, '每个 svn 调用都经标准输入拿到密码');
  assert.ok(stdinLines.every(c => c[1] === 'topsecret'), 'svn 收到的是去掉行尾换行的密码本身');
  assert.ok(!(r.stdout + r.stderr).includes('topsecret'), '密码不能出现在输出里');
  assert.deepEqual(svnAuthArgs({}), ['--non-interactive']);
  assert.deepEqual(svnAuthArgs({ SVN_USERNAME: 'u', SVN_RELEASE_PASSWORD: 'p' }), ['--non-interactive', '--username', 'u', '--password-from-stdin', '--no-auth-cache']);
  // 要了密码方式但标准输入为空：报错，不调用 svn
  const before = fake.readLog().length;
  r = fake.cli(['status', '--path', wc, '--json', '--password-from-stdin'], {}, '');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /标准输入里没有密码/);
  assert.equal(fake.readLog().length, before);
});
