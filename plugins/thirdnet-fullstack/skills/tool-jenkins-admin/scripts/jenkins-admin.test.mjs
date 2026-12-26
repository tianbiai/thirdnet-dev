import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HELPERS = path.join(__dirname, 'admin-helpers.mjs');
const ADMIN = path.join(__dirname, 'jenkins-admin.sh');

const tmpDir = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jadmin-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const run = (args, env = {}) => spawnSync(process.execPath, [HELPERS, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

const snapshot = (over = {}) => ({
  jenkinsVersion: '2.541.3',
  jobs: [
    { name: 'demo-site-build', parameters: [{ name: 'BRANCH' }, { name: 'REVISION' }], scmRemote: 'svn://svn/demo/trunk', scriptPath: 'ci/Jenkinsfile', credentialsId: 'svn-readonly' },
    { name: 'demo-site-deploy', parameters: [{ name: 'PROJECT' }, { name: 'COMPONENT' }], scmRemote: 'svn://svn/deploy-framework', scriptPath: 'pipelines/deploy.Jenkinsfile' },
    { name: 'demo-site-rollback', parameters: [{ name: 'PROJECT' }], scmRemote: 'svn://svn/deploy-framework', scriptPath: 'pipelines/rollback.Jenkinsfile' },
  ],
  nodes: [{ name: 'built-in', displayName: 'Built-In Node', label: '', numExecutors: 1, offline: false }],
  plugins: [], credentials: ['svn-readonly'],
  // Jenkins 的 input 只认用户名和组、不认角色：审批人来自全局名单，角色只管谁能打开 Job
  roles: [
    { type: 'Project', name: 'release-engineers', pattern: '.*', sids: ['USER:rel-eng'] },
    { type: 'Project', name: 'release-approvers', pattern: '.*', sids: ['USER:rel-approver'] },
  ],
  globals: [{ name: 'FRAMEWORK_ROOT', value: '/opt/ci/deploy-framework' }, { name: 'RELEASE_ENGINEERS', value: 'rel-eng' }, { name: 'RELEASE_APPROVERS', value: 'rel-approver' }],
  frameworkRoot: '/opt/ci/deploy-framework',
  frameworkRootWritable: true, frameworkVersions: ['2026.12.1'], inventories: ['demo/test.json', 'demo/prod.json'], gateEvidence: [],
  ...over,
});
const pluginManager = () => ({
  plugins: ['workflow-aggregator', 'subversion', 'copyartifact', 'lockable-resources', 'pipeline-utility-steps', 'role-strategy', 'credentials-binding'].map(shortName => ({ shortName, enabled: true, active: true })),
});
const manifest = () => ({
  project: 'demo', components: [{ component: 'site', jobs: { build: 'demo-site-build', deploy: 'demo-site-deploy', rollback: 'demo-site-rollback' } }],
});

test('admin-helpers doctor：健康通过；缺插件 / 控制器执行器为 0 / 缺凭据 / 缺 Job 各自 FAIL', (t) => {
  const d = tmpDir(t);
  const write = (name, obj) => { const f = path.join(d, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
  const snap = write('snap.json', snapshot());
  const pm = write('pm.json', pluginManager());
  const mf = write('manifest.json', manifest());
  let r = run(['doctor', snap, pm, mf]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /OK   Job demo-site-build 存在且预置参数/);
  assert.match(r.stdout, /OK   审批人名单与角色 release-approvers 的成员一致/);
  // 没有审批人名单：prod 部署会在审批前直接失败，这是 FAIL；角色成员与名单对不上只是告警
  r = run(['doctor', write('snap-nolist.json', snapshot({ globals: [{ name: 'RELEASE_ENGINEERS', value: 'rel-eng' }] })), pm]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL 未配置审批人名单 RELEASE_APPROVERS/);
  r = run(['doctor', write('snap-drift.json', snapshot({ globals: [{ name: 'RELEASE_APPROVERS', value: 'someone-else' }] })), pm]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /WARN 角色 release-approvers 的成员不在名单里/);
  assert.match(r.stdout, /WARN 名单 RELEASE_APPROVERS 里的账号不是角色 release-approvers 的成员/);
  r = run(['doctor', snap, write('pm2.json', { plugins: [] })]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL 缺少必需插件/);
  r = run(['doctor', write('snap2.json', snapshot({ nodes: [{ name: 'built-in', numExecutors: 0, displayName: 'Built-In Node' }] })), pm]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL 控制器 built-in 执行器为 0/);
  r = run(['doctor', write('snap3.json', snapshot({ credentials: [] })), pm]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL 缺少 SVN 只读凭据/);
  r = run(['doctor', write('snap4.json', snapshot({ jobs: [] })), pm, mf]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL 缺少 Job：demo-site-build/);
});

test('admin-helpers doctor：SVN 凭据 ID 带 manifest 时取自清单的 svnCredentialsId，没带时仍是 svn-readonly', (t) => {
  const d = tmpDir(t);
  const write = (name, obj) => { const f = path.join(d, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
  const pm = write('pm.json', pluginManager());
  // 清单里登记的是项目自己起的凭据 ID：快照里只有它、没有 svn-readonly，按清单查才算对
  const m = write('m.json', { ...manifest(), svnCredentialsId: 'proj-svn-ro' });
  const credSnap = write('s1.json', snapshot({ credentials: ['proj-svn-ro'] }));
  let r = run(['doctor', credSnap, pm, m]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /OK   SVN 只读凭据 proj-svn-ro 已存在（ID 取自 manifest）/);
  // 快照里只有约定的 svn-readonly、清单里却是另一个 ID：缺的是清单里那个，报错要点名它
  r = run(['doctor', write('s2.json', snapshot()), pm, m]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL 缺少 SVN 只读凭据 ID proj-svn-ro.*svnCredentialsId/);
  // 不带 manifest：行为不变
  r = run(['doctor', write('s3.json', snapshot()), pm]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /OK   SVN 只读凭据 svn-readonly 已存在/);
  // 带了 manifest 但清单没写 svnCredentialsId：退回约定值
  r = run(['doctor', write('s4.json', snapshot()), pm, write('m2.json', { ...manifest(), svnCredentialsId: undefined })]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /OK   SVN 只读凭据 svn-readonly 已存在/);
});

test('admin-helpers doctor：FRAMEWORK_ROOT 可写性按 CONTROLLER_AGENT_LABEL 分级；脚本签名按批准状态提示', (t) => {
  const d = tmpDir(t);
  const write = (name, obj) => { const f = path.join(d, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
  const pm = write('pm.json', pluginManager());
  const fw = '/opt/ci/deploy-framework';
  const agentLabel = { name: 'CONTROLLER_AGENT_LABEL', value: 'ctrl-1' };
  const APPROVED = ['method hudson.model.Run getBuildCauses java.lang.String', 'staticMethod groovy.json.JsonOutput toJson java.lang.Object'];
  // 先套 over（其中可以带整份 globals），再追加额外的全局变量
  const snap2 = (over, extraGlobals = []) => { const s = { ...snapshot(), ...over }; s.globals = [...s.globals, ...extraGlobals]; return s; };

  // Prepare 在控制器上（默认）：可写 true → OK；false → FAIL（不变）
  let r = run(['doctor', write('a1.json', snap2({ frameworkRootWritable: true, scriptApprovals: { pending: [], approved: APPROVED } })), pm]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /OK   FRAMEWORK_ROOT \/opt\/ci\/deploy-framework 可写/);
  assert.match(r.stdout, /OK   框架 Pipeline 的脚本签名已批准/);
  r = run(['doctor', write('a2.json', snap2({ frameworkRootWritable: false })), pm]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL FRAMEWORK_ROOT .* 对 Jenkins 不可写/);
  // Prepare 在 agent 上：快照记 null（控制器上测不出）→ 降为 WARN、不中断、退出码 0，并点名该节点
  r = run(['doctor', write('a3.json', snap2({ frameworkRootWritable: null }, [agentLabel])), pm]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /WARN FRAMEWORK_ROOT .*可写性未检查.*节点「ctrl-1」/);
  // 待批准（首次运行后的预期状态）：WARN 并给出放行命令
  r = run(['doctor', write('a4.json', snap2({ scriptApprovals: { pending: APPROVED, approved: [] } })), pm]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /WARN 框架 Pipeline 的脚本签名待批准.*approvals approve --yes/);
  // 全新接入：既没批准也不在待批准里 → WARN 说明先跑一次
  r = run(['doctor', write('a5.json', snap2({ scriptApprovals: { pending: [], approved: [] } })), pm]);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /WARN 框架 Pipeline 的脚本签名尚未批准.*先运行一次 deploy Job/);
  // 旧快照没有 scriptApprovals 字段：跳过不报
  const legacy = snapshot();
  r = run(['doctor', write('a6.json', legacy), pm]);
  assert.doesNotMatch(r.stdout, /脚本签名/);
});

test('admin-helpers snapshot-diff：无差异退出 0，有差异列出并退出 2', (t) => {
  const d = tmpDir(t);
  const a = path.join(d, 'a.json'), b = path.join(d, 'b.json');
  fs.writeFileSync(a, JSON.stringify(snapshot()));
  fs.writeFileSync(b, JSON.stringify(snapshot()));
  let r = run(['snapshot-diff', a, b]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /无差异/);
  const changed = snapshot();
  changed.jobs.push({ name: 'new-job', parameters: [] });
  changed.nodes[0].numExecutors = 2;
  changed.credentials.push('new-cred');
  fs.writeFileSync(b, JSON.stringify(changed));
  r = run(['snapshot-diff', a, b]);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /Job 新增：new-job/);
  assert.match(r.stdout, /节点 变化：built-in/);
  assert.match(r.stdout, /凭据 ID 新增：new-cred/);
});

test('admin-helpers manifest-jobs 与插件解析', (t) => {
  const d = tmpDir(t);
  const mf = path.join(d, 'm.json');
  fs.writeFileSync(mf, JSON.stringify(manifest()));
  const r = run(['manifest-jobs', mf]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /build\tdemo-site-build/);
  assert.match(r.stdout, /deploy\tdemo-site-deploy/);
  assert.match(r.stdout, /rollback\tdemo-site-rollback/);
  const pm = path.join(d, 'pm.json');
  fs.writeFileSync(pm, JSON.stringify({ plugins: [{ shortName: 'subversion', enabled: true, active: true }] }));
  const miss = run(['missing', pm, 'subversion', 'copyartifact']);
  assert.equal(miss.stdout, 'copyartifact');
  const uc = path.join(d, 'uc.json');
  fs.writeFileSync(uc, JSON.stringify({ availables: [
    { name: 'a', version: '1', dependencies: { b: '1' } },
    { name: 'b', version: '2', dependencies: {} },
    { name: 'c', version: '3', dependencies: { a: '1' } },
  ] }));
  const cl = run(['closure', uc, 'c']);
  assert.equal(cl.status, 0);
  assert.deepEqual(cl.stdout.trim().split('\n').sort(), ['a=1', 'b=2', 'c=3']);
  const jobs = path.join(d, 'jobs.json');
  fs.writeFileSync(jobs, JSON.stringify({ jobs: [{ _class: 'x$InstallationJob', name: 'a', status: { success: true, type: 'Success' } }, { _class: 'x$InstallationJob', name: 'b', status: { success: true, type: 'SuccessButRequiresRestart' } }] }));
  assert.equal(run(['status', jobs, 'a', 'b']).stdout.trim(), 'ok');
  fs.writeFileSync(jobs, JSON.stringify({ jobs: [{ _class: 'x$InstallationJob', name: 'a', status: { success: false, type: 'Pending' } }] }));
  assert.match(run(['status', jobs, 'a']).stdout, /^pending a/);
});

test('jenkins-admin.sh：--help 不需要凭据；写操作默认只出计划；非法版本报错', (t) => {
  const baseEnv = { ...process.env, JENKINS_ADMIN_ENV_FILE: '/nonexistent/env', JENKINS_ADMIN_USER: '', JENKINS_ADMIN_TOKEN: '' };
  let r = spawnSync('bash', [ADMIN, '--help'], { encoding: 'utf8', env: baseEnv });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /用法：jenkins-admin\.sh/);
  r = spawnSync('bash', [ADMIN, 'framework', 'install', '--version', '2026.12.1', '--framework-svn-url', 'svn://x/fw'], { encoding: 'utf8', env: baseEnv });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /加 --yes 才执行/);
  r = spawnSync('bash', [ADMIN, 'framework', 'install', '--version', 'bad', '--framework-svn-url', 'svn://x/fw', '--yes'], { encoding: 'utf8', env: baseEnv });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /版本不合法/);
  r = spawnSync('bash', [ADMIN, 'jobs', 'delete', '--job', 'demo-site-build', '--confirm-name', 'wrong', '--yes'], { encoding: 'utf8', env: baseEnv });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /需要 --confirm-name/);
  // 没有凭据时计划模式照样能出：safe-restart / tokens create 不带 --yes 不发请求（发了会因缺凭据退出 1）
  r = spawnSync('bash', [ADMIN, 'safe-restart'], { encoding: 'utf8', env: baseEnv });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /加 --yes 才会执行/);
  const unused = path.join(tmpDir(t), 'token.env');
  r = spawnSync('bash', [ADMIN, 'tokens', 'create', '--user', 'rel-eng', '--write-file', unused], { encoding: 'utf8', env: baseEnv });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /加 --yes 才会执行/);
  assert.equal(fs.existsSync(unused), false, '计划模式不写文件');
  // 节点 secret 必须给 --write-file（它只写文件，不再打印）
  r = spawnSync('bash', [ADMIN, 'nodes', 'secret', '--name', 'build-1'], { encoding: 'utf8', env: baseEnv });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /缺少 --write-file/);
  assert.match(fs.readFileSync(ADMIN, 'utf8').match(/nodes secret --name <n>[^\n]*/)[0], /--write-file <path>/, '用法说明同步');
});
