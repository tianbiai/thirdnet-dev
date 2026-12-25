import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareJenkinsfiles, extractEnvironmentValue, artifactExtensionWarnings, checkOnboarding, classifySvnLs, svnReachability, defaultSvnRunner } from './check-onboarding.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(__dirname, 'check-onboarding.mjs');
const SCAFFOLD = path.join(__dirname, 'scaffold.mjs');
const SKILL_DIR = path.resolve(__dirname, '..');

const tmpDir = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'onboarding-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
// 本机有 svn 时默认的连通性检查会真的去连 svn://lab/demo（假地址），每条用例要等连接超时；
// 现有用例注入「一切正常」的桩，只验证原有的静态检查。连通性本身的分级另有用例。
const svnOk = () => ({ status: 0, stdout: '', stderr: '' });
const scaffoldProject = (dir) => spawnSync(process.execPath, [SCAFFOLD,
  '--project', 'demo', '--component', 'site', '--app-type', 'linux-static',
  '--project-svn-url', 'svn://lab/demo', '--framework-svn-url', 'svn://lab/deploy-framework',
  '--build-commands', 'echo ok', '--healthcheck-url', 'http://site/', '--project-dir', dir,
], { encoding: 'utf8' });

test('compareJenkinsfiles：只允许 5 个环境值与 label 不同；其他差异报出', () => {
  const tpl = fs.readFileSync(path.join(SKILL_DIR, 'assets/templates/project/ci/Jenkinsfile'), 'utf8');
  const same = tpl
    .replace("PROJECT_SVN_URL = 'REPLACE_ME'", "PROJECT_SVN_URL = 'svn://x'")
    .replace("FRAMEWORK_SVN_URL = 'REPLACE_ME'", "FRAMEWORK_SVN_URL = 'svn://f'")
    .replace("SVN_CREDENTIALS_ID = 'svn-readonly'", "SVN_CREDENTIALS_ID = 'cred'")
    .replace("PROJECT_BUILD_COMMANDS = 'REPLACE_ME'", "PROJECT_BUILD_COMMANDS = 'echo hi'")
    .replace("COMPONENT_DIR = ''", "COMPONENT_DIR = 'sub'")
    .replace("agent { label 'build' }", "agent { label 'build-node' }");
  assert.deepEqual(compareJenkinsfiles(tpl, same), []);
  assert.equal(extractEnvironmentValue(same, 'COMPONENT_DIR'), 'sub');
  const changed = same.replace("build/${env.COMPONENT_NAME}-${buildNumber}.*", "build/other-${buildNumber}.*");
  assert.ok(compareJenkinsfiles(tpl, changed).length > 0);
});

test('artifactExtensionWarnings：appType 与构建命令扩展名不匹配时告警', () => {
  assert.deepEqual(artifactExtensionWarnings('linux-static', 'echo ok && tar -czf build/x.tar.gz .', null), []);
  assert.ok(artifactExtensionWarnings('windows-iis', 'tar -czf build/x.tar.gz .', null).length === 1);
  assert.deepEqual(artifactExtensionWarnings('linux-docker', 'docker save -o build/x.tar', 'image-tar'), []);
});

test('check-onboarding：干净项目通过；破坏 Jenkinsfile / 占位符 / manifest Job 名时失败', (t) => {
  const dir = tmpDir(t);
  assert.equal(scaffoldProject(dir).status, 0);
  let res = checkOnboarding({ dir, runSvn: svnOk });
  assert.deepEqual(res.errors, [], res.errors.join('\n'));

  const jf = path.join(dir, 'ci/Jenkinsfile');
  const orig = fs.readFileSync(jf, 'utf8');
  fs.writeFileSync(jf, orig.replace("stage('Archive')", "stage('ArchiveX')"));
  res = checkOnboarding({ dir, runSvn: svnOk });
  assert.ok(res.errors.some(e => e.includes('与模板不一致')));
  fs.writeFileSync(jf, orig.replace("PROJECT_SVN_URL = 'svn://lab/demo'", "PROJECT_SVN_URL = 'REPLACE_ME'"));
  res = checkOnboarding({ dir, runSvn: svnOk });
  assert.ok(res.errors.some(e => e.includes('占位符')));
  fs.writeFileSync(jf, orig);

  const mf = path.join(dir, 'ci/release-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
  manifest.components[0].jobs.deploy = 'wrong-name';
  fs.writeFileSync(mf, JSON.stringify(manifest, null, 2));
  res = checkOnboarding({ dir, runSvn: svnOk });
  assert.ok(res.errors.some(e => e.includes('jobs.deploy')));
});

test('check-onboarding：框架版本不同时跳过 Jenkinsfile 比对并告警；CLI 退出码', (t) => {
  const dir = tmpDir(t);
  assert.equal(scaffoldProject(dir).status, 0);
  const pj = path.join(dir, 'deploy/project.json');
  const obj = JSON.parse(fs.readFileSync(pj, 'utf8'));
  obj.frameworkVersion = '2026.11.9';
  fs.writeFileSync(pj, JSON.stringify(obj, null, 2));
  const res = checkOnboarding({ dir, runSvn: svnOk });
  assert.ok(res.warnings.some(w => w.includes('跳过 Jenkinsfile 逐行比对')));
  assert.deepEqual(res.errors, []);
  const cli = spawnSync(process.execPath, [SCRIPT, '--dir', dir, '--no-svn'], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
});

test('默认健康检查（exit 0 恒通过）：scaffold 提示、check-onboarding 告警；换成真实检查后不再提', (t) => {
  const dir = tmpDir(t);
  const sc = spawnSync(process.execPath, [SCAFFOLD, '--project', 'demo', '--component', 'site', '--app-type', 'linux-static',
    '--project-svn-url', 'svn://lab/demo', '--framework-svn-url', 'svn://lab/deploy-framework',
    '--build-commands', 'echo ok', '--project-dir', dir], { encoding: 'utf8' });
  assert.equal(sc.status, 0, sc.stderr);
  assert.match(sc.stdout, /健康检查是默认的 exit 0/);
  const res = checkOnboarding({ dir, runSvn: svnOk });
  assert.deepEqual(res.errors, [], res.errors.join('\n'));
  assert.ok(res.warnings.some(w => w.includes('健康检查是脚手架默认的 exit 0')));
  const cli = spawnSync(process.execPath, [SCRIPT, '--dir', dir, '--no-svn'], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /告警：deploy\/project\.json 的健康检查是脚手架默认的 exit 0/);
  // 手改 deploy/project.json 换成 url 型或命令型的真实检查（接入后允许的做法）后不再告警
  const pj = path.join(dir, 'deploy/project.json');
  const obj = JSON.parse(fs.readFileSync(pj, 'utf8'));
  for (const hc of [{ url: 'http://site/', command: '' }, { url: '', command: 'curl -fsS http://127.0.0.1:8080/health' }]) {
    fs.writeFileSync(pj, JSON.stringify({ ...obj, healthcheck: { ...hc, timeoutSeconds: 120, intervalSeconds: 5 } }, null, 2));
    const after = checkOnboarding({ dir, runSvn: svnOk });
    assert.deepEqual(after.errors, [], after.errors.join('\n'));
    assert.ok(!after.warnings.some(w => w.includes('exit 0')));
  }
});

test('classifySvnLs：按 svn 的退出码与错误码分级', () => {
  assert.equal(classifySvnLs({ status: 0 }), 'ok');
  assert.equal(classifySvnLs({ status: 1, stderr: 'svn: E160013: Unable to connect to a repository at URL \'svn://host/x\'\nsvn: E160013: \'svn://host/x\' path not found\n' }), 'not-found');
  assert.equal(classifySvnLs({ status: 1, stderr: "svn: E170000: Unrecognized URL scheme for 'htp://x'\n" }), 'not-found');
  assert.equal(classifySvnLs({ status: 1, stderr: 'svn: E170001: Authentication failed\n' }), 'auth');
  assert.equal(classifySvnLs({ status: 1, stderr: 'svn: E215004: Authentication failed\n' }), 'auth');
  assert.equal(classifySvnLs({ status: 1, stderr: 'svn: E170013: Unable to connect to a repository at URL \'svn://host/x\'\n' }), 'unreachable');
  assert.equal(classifySvnLs({ status: 1, stderr: 'svn: E730061: 连接被拒绝\n' }), 'unreachable');
  assert.equal(classifySvnLs({ error: { code: 'ENOENT' } }), 'no-svn');
  assert.equal(classifySvnLs({ error: { code: 'ETIMEDOUT' } }), 'timeout');
  // 认不出的失败：不误报成「地址写错」
  assert.equal(classifySvnLs({ status: 1, stderr: 'something odd' }), 'unreachable');
});

test('svnReachability：检查项目默认分支与框架标签；不存在是错误，认证/连不上/无 svn 是告警；URL 拼法与 Jenkinsfile 一致', (t) => {
  const dir = tmpDir(t);
  assert.equal(scaffoldProject(dir).status, 0);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'ci/release-manifest.json'), 'utf8'));
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'deploy/project.json'), 'utf8'));
  const calls = [];
  const byUrl = {};
  const runner = resultFor => args => { const url = args.at(-1); calls.push(url); return resultFor(url); };
  const ok = () => ({ status: 0, stdout: '', stderr: '' });
  const nf = () => ({ status: 1, stderr: "svn: E160013: 'x' path not found\n" });

  // 全部可达：无错误无告警；两个 URL 的拼法 = <地址去掉尾部斜杠> + <defaultBranch> 与 <地址>/tags/<frameworkVersion>
  let r = svnReachability(manifest, cfg, runner(ok));
  assert.deepEqual(r, { errors: [], warnings: [] });
  assert.deepEqual(calls, ['svn://lab/demo/trunk', `svn://lab/deploy-framework/tags/${cfg.frameworkVersion}`]);
  assert.ok(calls[0].includes('svn://lab/demo/trunk'), 'trunk 布局：projectSvnUrl + defaultBranch');
  // 尾部斜杠不多不少
  r = svnReachability({ ...manifest, projectSvnUrl: 'svn://lab/demo/', frameworkSvnUrl: 'svn://lab/deploy-framework/' }, cfg, runner(ok));
  assert.deepEqual(r, { errors: [], warnings: [] });
  // 同级目录布局：defaultBranch 以 / 开头，直接拼在父目录后面
  const seen = [];
  svnReachability({ ...manifest, projectSvnUrl: 'svn://lab/park', defaultBranch: '/Park' }, cfg, args => { seen.push(args.at(-1)); return ok(); });
  assert.equal(seen[0], 'svn://lab/park/Park');

  // 项目地址不存在 → 错误（要点名 projectSvnUrl / defaultBranch）；框架标签不存在 → 错误（点名 frameworkSvnUrl）
  r = svnReachability(manifest, cfg, runner(url => url.includes('/tags/') ? ok() : nf()));
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /项目 SVN 地址 svn:\/\/lab\/demo\/trunk 在版本库里不存在.*projectSvnUrl \/ defaultBranch/);
  assert.deepEqual(r.warnings, []);
  r = svnReachability(manifest, cfg, runner(url => url.includes('/tags/') ? nf() : ok()));
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /框架 SVN 标签 .*\/tags\/.* 在版本库里不存在.*frameworkSvnUrl/);
  // 带 svn 的原始错误行，便于定位
  assert.match(r.errors[0], /svn ls：svn: E160013/);

  // 需要认证 → 告警，不是错误（本机没缓存凭据不代表地址错）
  r = svnReachability(manifest, cfg, runner(() => ({ status: 1, stderr: 'svn: E170001: Authentication failed\n' })));
  assert.deepEqual(r.errors, []);
  assert.equal(r.warnings.length, 2);
  assert.match(r.warnings[0], /需要认证/);
  // 连不上 → 告警，且说明「无法确认地址是否正确」
  r = svnReachability(manifest, cfg, runner(() => ({ status: 1, stderr: "svn: E170013: Unable to connect to a repository at URL 'x'\n" })));
  assert.deepEqual(r.errors, []);
  assert.equal(r.warnings.length, 2);
  assert.match(r.warnings[0], /无法访问.*无法确认地址是否正确/);
  // 本机没有 svn：只提示一次，不重复
  r = svnReachability(manifest, cfg, runner(() => ({ error: { code: 'ENOENT' } })));
  assert.deepEqual(r.errors, []);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /本机没有 svn 命令.*--no-svn/);
  // 超时 → 告警
  r = svnReachability(manifest, cfg, runner(() => ({ error: { code: 'ETIMEDOUT' } })));
  assert.deepEqual(r.errors, []);
  assert.equal(r.warnings.length, 2);

  // 接进 checkOnboarding：默认开，错误进 errors、退出码 1；--no-svn 时完全不调 svn
  let res = checkOnboarding({ dir, runSvn: runner(url => url.includes('/tags/') ? ok() : nf()) });
  assert.ok(res.errors.some(e => e.includes('项目 SVN 地址') && e.includes('在版本库里不存在')), res.errors.join('\n'));
  const cliBad = spawnSync(process.execPath, [SCRIPT, '--dir', dir], { encoding: 'utf8', env: { ...process.env, PATH: path.join(dir, 'nobin') } });
  // 上面的 CLI 把 PATH 清空 → 找不到 svn → 一条告警、退出码 0（不是错误）
  assert.equal(cliBad.status, 0, cliBad.stdout + cliBad.stderr);
  assert.match(cliBad.stdout, /告警：本机没有 svn 命令/);
  let asked = 0;
  res = checkOnboarding({ dir, 'no-svn': true, runSvn: () => { asked++; return ok(); } });
  assert.equal(asked, 0);
  assert.deepEqual(res.errors, []);
  const cliSkip = spawnSync(process.execPath, [SCRIPT, '--dir', dir, '--no-svn'], { encoding: 'utf8' });
  assert.equal(cliSkip.status, 0, cliSkip.stdout + cliSkip.stderr);
  assert.doesNotMatch(cliSkip.stdout, /svn 命令|在版本库里不存在|无法访问/);
});

test('svnReachability：真实 svn 客户端的错误输出也能归类（本机有 svn 时才跑）', (t) => {
  const dir = tmpDir(t);
  // 造一个本地仓库：存在 a/，不存在 b/
  const repo = path.join(dir, 'repo');
  const made = spawnSync('svnadmin', ['create', repo], { encoding: 'utf8' });
  if (made.status !== 0) { t.diagnostic('本机没有 svnadmin，跳过'); return; }
  const fileUrl = `file:///${repo.replace(/\\/g, '/')}`;
  const mk = spawnSync('svn', ['mkdir', '--non-interactive', '-m', 'x', `${fileUrl}/a`], { encoding: 'utf8' });
  if (mk.status !== 0) { t.diagnostic('无法写入临时仓库，跳过：' + mk.stderr); return; }
  const run = args => defaultSvnRunner(args);
  assert.equal(classifySvnLs(run(['ls', `${fileUrl}/a`])), 'ok');
  assert.equal(classifySvnLs(run(['ls', `${fileUrl}/b`])), 'not-found');
});
