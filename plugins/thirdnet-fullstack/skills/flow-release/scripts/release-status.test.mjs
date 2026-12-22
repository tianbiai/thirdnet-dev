// release-status.mjs 的单测：纯函数（参数、接入状态、两段文本解析、下一步判断）+ 用桩脚本跑通整条汇总与降级。
// 运行：node --test plugins/thirdnet-fullstack/skills/flow-release/scripts/release-status.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, onboardingState, siblingPaths, parseConfigCheck, parseJenkinsStatus, parsePendingInput, decide, render, main } from './release-status.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'release-status-'));
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, 'utf8'); };
const hasBash = spawnSync('bash', ['-c', 'exit 0']).status === 0;
// 截住 console.log / console.error 的输出，脚本不另开输出通道
function capture(fn) {
  const out = { out: '', err: '' };
  const log = console.log, error = console.error;
  console.log = (...a) => { out.out += `${a.join(' ')}\n`; };
  console.error = (...a) => { out.err += `${a.join(' ')}\n`; };
  try { out.code = fn(); } finally { console.log = log; console.error = error; }
  return out;
}
function withEnv(vars, fn) {
  const saved = Object.fromEntries(Object.keys(vars).map(k => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return fn(); } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}

const MANIFEST = {
  schemaVersion: 1, project: 'demo', repoLayout: 'trunk', defaultBranch: '/trunk',
  components: [{ component: 'site', componentDir: '', buildJenkinsfile: 'ci/Jenkinsfile', jobs: { build: 'demo-site-build', deploy: 'demo-site-deploy', rollback: 'demo-site-rollback' } }],
};
function project({ manifest = true, deploy = true } = {}) {
  const dir = tmp();
  if (manifest) write(path.join(dir, 'ci/release-manifest.json'), JSON.stringify(MANIFEST));
  write(path.join(dir, 'ci/Jenkinsfile'), 'pipeline { agent any }\n');
  if (deploy) write(path.join(dir, 'deploy/project.json'), JSON.stringify({ project: 'demo', component: 'site' }));
  write(path.join(dir, 'deploy/.env.example'), '# DB_PASSWORD=\n');
  return dir;
}

// 桩：三个兄弟脚本按环境变量 STUB_SVN / STUB_CONFIG / STUB_JENKINS 输出各自的「真实输出格式」
function stubSkills() {
  const dir = tmp();
  write(path.join(dir, 'tool-svn-release', 'scripts', 'svn-release.mjs'), `
const c = process.env.STUB_SVN || 'clean';
if (c === 'fail') { console.error('svn: E155007: 不是工作副本'); process.exit(1); }
const base = { url: 'svn://lab/demo/trunk', revision: 7, remoteRevision: 7, behind: false, behindKnown: true, outdated: [], layout: 'trunk', pendingCount: 0, conflictCount: 0, rejectedCount: 0 };
const v = c === 'pending' ? { pendingCount: 3 } : c === 'conflict' ? { pendingCount: 2, conflictCount: 1 }
  : c === 'secret' ? { pendingCount: 1, rejectedCount: 1 } : c === 'behind' ? { remoteRevision: 9, behind: true, outdated: ['src/b.cs'] }
  : c === 'unreachable' ? { remoteRevision: null, behindKnown: false }
  : c === 'mixed' ? { revision: 6, remoteRevision: 7 } : {};
console.log(JSON.stringify({ ...base, ...v }));
process.exit(c === 'conflict' ? 2 : 0);
`);
  write(path.join(dir, 'tool-config-export', 'scripts', 'config-export.mjs'), `
const c = process.env.STUB_CONFIG || 'unfilled';
const env = process.argv[process.argv.indexOf('--env') + 1];
const host = env === 'prod' ? 'app@prod' : 'app';
if (c === 'none') { console.error('错误：找不到 deploy/.env.example；先运行 tool-env-config-extract 生成键清单'); process.exit(1); }
if (c === 'ok') { console.log('[' + host + '] 必填项已填齐（5 个键已填）'); process.exit(0); }
if (c === 'nokeys') { console.log('[' + host + '] 没有配置键（零配置）：不需要填写件与交接单'); process.exit(0); }
console.log('[' + host + '] 必填未填（2）：DB_PASSWORD、JWT_SECRET');
console.log('[api] 缺少填写件：config/env/' + env + '/api.env（先运行 gen --env ' + env + '）');
process.exit(1);
`);
  write(path.join(dir, 'tool-jenkins-release', 'scripts', 'jenkins.sh'), `#!/usr/bin/env bash
case "$1" in
  status)
    case "$STUB_JENKINS" in
      no-build) echo "Job $3 还没有构建记录"; exit 0 ;;
      fail) echo "Job：demo-site-build"; echo "构建号：#4"; echo "状态：FAILURE"; echo "参数：PROJECT=demo REVISION=r7 REMARK=修 bug"; exit 0 ;;
      down) echo "错误：JENKINS_URL 不是 HTTPS" >&2; exit 1 ;;
      same) echo "Job：demo-site-build"; echo "构建号：#6"; echo "状态：SUCCESS"; echo "地址：http://127.0.0.1:18080/job/demo-site-build/6/"; echo "描述：r7 | approvedBy=rel-approver"; echo "参数：PROJECT=demo REVISION=r7 REMARK=发测试"; exit 0 ;;
    esac
    echo "Job：demo-site-build"; echo "构建号：#5"; echo "状态：SUCCESS"; echo "地址：http://127.0.0.1:18080/job/demo-site-build/5/"; echo "参数：PROJECT=demo REVISION=r6 REMARK=发测试"; exit 0 ;;
  pending-input)
    if [ "$STUB_JENKINS" = "pending" ]; then echo "有待审批输入：http://127.0.0.1:18080/job/demo-site-deploy/3/input/"; exit 0; fi
    echo "没有待审批输入（HTTP 404）"; exit 0 ;;
esac
echo "错误：用法" >&2; exit 1
`);
  return dir;
}

test('参数：默认工作副本为当前目录、环境 test；--env 只认 test|prod；未知参数、缺取值都报用法', () => {
  const d = parseArgs([]);
  assert.equal(d.path, path.resolve('.'));
  assert.equal(d.env, 'test');
  assert.equal(d.jenkins, false);
  assert.equal(d.json, false);
  assert.equal(d.skillsDir, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));
  const full = parseArgs(['--path', 'wc', '--env', 'prod', '--jenkins', '--json', '--skills-dir', 'skills']);
  assert.deepEqual([full.path, full.env, full.jenkins, full.json, full.skillsDir], [path.resolve('wc'), 'prod', true, true, path.resolve('skills')]);
  for (const bad of [['--bogus'], ['--env'], ['--path', '--json'], ['--env', 'staging'], ['positional']]) assert.throws(() => parseArgs(bad), /用法：release-status\.mjs/);
  assert.equal(siblingPaths(path.join('x', 'skills')).svn, path.join('x', 'skills', 'tool-svn-release', 'scripts', 'svn-release.mjs'));
});

test('接入状态：空目录、只有根目录两件套、有清单、清单里组件缺文件，各自判断', () => {
  const empty = onboardingState(tmp());
  assert.equal(empty.onboarded, false);
  assert.deepEqual(empty.missing, ['ci/release-manifest.json', 'ci/Jenkinsfile', 'deploy/project.json']);
  const bare = tmp();
  write(path.join(bare, 'ci/Jenkinsfile'), 'x');
  write(path.join(bare, 'deploy/project.json'), JSON.stringify({ project: 'demo', component: 'site' }));
  const b = onboardingState(bare);
  assert.equal(b.onboarded, true);
  assert.equal(b.manifest, false);
  assert.equal(b.project, 'demo');
  assert.deepEqual(b.components, [{ component: 'site', componentDir: '', buildJenkinsfile: 'ci/Jenkinsfile', jobs: null }]);
  const ok = onboardingState(project());
  assert.equal(ok.onboarded, true);
  assert.equal(ok.manifest, true);
  assert.equal(ok.project, 'demo');
  assert.equal(ok.layout, 'trunk');
  assert.equal(ok.defaultBranch, '/trunk');
  assert.deepEqual(ok.components[0].jobs, MANIFEST.components[0].jobs);
  const noDeploy = onboardingState(project({ deploy: false }));
  assert.equal(noDeploy.onboarded, false);
  assert.deepEqual(noDeploy.missing, ['deploy/project.json']);
  // 多组件：组件目录下的 deploy/project.json 与各自的 Jenkinsfile
  const multi = tmp();
  write(path.join(multi, 'ci/release-manifest.json'), JSON.stringify({ ...MANIFEST, components: [
    { component: 'site', componentDir: '', buildJenkinsfile: 'ci/Jenkinsfile' },
    { component: 'api', componentDir: 'backend/api', buildJenkinsfile: 'ci/Jenkinsfile.api', jobs: { build: 'demo-api-build', deploy: 'demo-api-deploy', rollback: 'demo-api-rollback' } },
  ] }));
  write(path.join(multi, 'ci/Jenkinsfile'), 'x');
  write(path.join(multi, 'ci/Jenkinsfile.api'), 'x');
  write(path.join(multi, 'deploy/project.json'), '{}');
  write(path.join(multi, 'backend/api/deploy/project.json'), '{}');
  const m = onboardingState(multi);
  assert.equal(m.onboarded, true);
  assert.deepEqual(m.components.map(c => c.component), ['site', 'api']);
  fs.rmSync(path.join(multi, 'ci/Jenkinsfile.api'));
  assert.deepEqual(onboardingState(multi).missing, ['ci/Jenkinsfile.api']);
});

test('文本解析：配置 check 的四种行、Jenkins status 的字段与 REVISION、待审批输入地址', () => {
  assert.deepEqual(parseConfigCheck('[app] 必填项已填齐（5 个键已填）\n[app] 可选未填（2）：OPT_A、OPT_B\n[api] 缺少填写件：config/env/test/api.env（先运行 gen --env test）\n[node] 必填未填（1）：TOKEN\r\n'), [
    { host: 'app', state: 'ok', requiredMissing: [], optionalMissing: ['OPT_A', 'OPT_B'] },
    { host: 'api', state: 'missing', requiredMissing: [], optionalMissing: [] },
    { host: 'node', state: 'unfilled', requiredMissing: ['TOKEN'], optionalMissing: [] },
  ]);
  assert.deepEqual(parseConfigCheck(''), []);
  assert.deepEqual(parseConfigCheck('[app] 必填未填（2）：A、B\n[app] 可选未填（1）：C')[0], { host: 'app', state: 'unfilled', requiredMissing: ['A', 'B'], optionalMissing: ['C'] });
  // 零配置项目：没有配置键算就绪，不算「缺填写件」
  assert.deepEqual(parseConfigCheck('[app] 没有配置键（零配置）：不需要填写件与交接单\n'), [{ host: 'app', state: 'nokeys', requiredMissing: [], optionalMissing: [] }]);
  assert.deepEqual(parseJenkinsStatus('Job：demo-site-build\n构建号：#6\n状态：SUCCESS\n时间：2026-12-22T05:00:00.000Z\n地址：http://h/job/demo-site-build/6/\n描述：r7 | approvedBy=rel-approver\n参数：PROJECT=demo COMPONENT=site REVISION=r7 BUILD_ENV=test REMARK=修 登录 bug\n'), {
    number: 6, status: 'SUCCESS', url: 'http://h/job/demo-site-build/6/', description: 'r7 | approvedBy=rel-approver', revision: 'r7',
  });
  assert.deepEqual(parseJenkinsStatus('Job $3 还没有构建记录\n'), { number: null, status: '', url: '', description: '', revision: '' });
  assert.deepEqual(parsePendingInput('有待审批输入：http://h/job/demo-site-deploy/3/input/\n审批只能由审批人在 Jenkins 页面点击（本工具不调用 proceed）'), { pending: true, url: 'http://h/job/demo-site-deploy/3/input/' });
  assert.deepEqual(parsePendingInput('没有待审批输入（HTTP 404）'), { pending: false, url: '' });
});

test('下一步判断：接入 → 提交 → 配置 → 构建 → 发布依次取第一个没完成的；冲突、密钥、落后远端、必填未填是阻断项', () => {
  const good = {
    project: { onboarded: true },
    svn: { available: true, revision: 7, remoteRevision: 7, behind: false, pendingCount: 0, conflictCount: 0, rejectedCount: 0 },
    config: { available: true, env: 'test', ready: true, hosts: [{ host: 'app', state: 'ok', requiredMissing: [], optionalMissing: [] }] },
    jenkins: { requested: false, available: false, items: [] },
  };
  assert.deepEqual(decide(good), { next: 'release', blockers: [], notes: [] });
  assert.deepEqual(decide({ ...good, project: { onboarded: false } }), { next: 'onboard', blockers: [], notes: [] });
  const pending = decide({ ...good, svn: { ...good.svn, pendingCount: 3 } });
  assert.deepEqual([pending.next, pending.blockers], ['commit', []]);
  const unfilled = { ...good.config, ready: false, hosts: [{ host: 'app', state: 'unfilled', requiredMissing: ['A', 'B'], optionalMissing: [] }, { host: 'api', state: 'missing', requiredMissing: [], optionalMissing: [] }] };
  const config = decide({ ...good, config: unfilled });
  assert.equal(config.next, 'config');
  assert.deepEqual(config.blockers, ['环境 test 的必填配置未就绪（app、api 共 3 项），由人在编辑器里填写填写件']);
  const conflict = decide({ ...good, svn: { ...good.svn, pendingCount: 2, conflictCount: 1 }, config: unfilled });
  assert.deepEqual([conflict.next, conflict.blockers.length], ['commit', 2]);
  assert.match(conflict.blockers[0], /SVN 工作副本有 1 项冲突/);
  const secret = decide({ ...good, svn: { ...good.svn, pendingCount: 1, rejectedCount: 1 } });
  assert.match(secret.blockers[0], /不该入库的文件/);
  const behind = decide({ ...good, svn: { ...good.svn, remoteRevision: 9, behind: true, behindKnown: true, outdatedCount: 2 } });
  assert.deepEqual([behind.next, behind.blockers], ['release', ['工作副本落后于远端（2 处更新还没取回），先 svn update']]);
  // 是否落后没查到（远端不可达）：只标注未检查，不算阻断
  const unknown = decide({ ...good, svn: { ...good.svn, remoteRevision: null, behind: false, behindKnown: false } });
  assert.deepEqual(unknown, { next: 'release', blockers: [], notes: [] });
  // Jenkins 段只在 --jenkins 后参与：没有构建、最近一次失败 → 先构建；修订号不同只是提醒
  const jenkins = items => ({ requested: true, available: true, items });
  assert.equal(decide({ ...good, jenkins: jenkins([{ build: null, pendingInput: null, note: '' }]) }).next, 'build');
  assert.equal(decide({ ...good, jenkins: jenkins([{ build: { number: 4, status: 'FAILURE', revision: 'r7' }, pendingInput: null, note: '' }]) }).next, 'build');
  const old = decide({ ...good, jenkins: jenkins([{ build: { number: 5, status: 'SUCCESS', revision: 'r6' }, pendingInput: null, note: '' }]) });
  assert.deepEqual([old.next, old.blockers.length, old.notes.length], ['release', 0, 1]);
  assert.deepEqual(decide({ ...good, jenkins: jenkins([{ build: { number: 6, status: 'SUCCESS', revision: 'r7' }, pendingInput: null, note: '' }]) }), { next: 'release', blockers: [], notes: [] });
  // 混合修订号（根目录 r6、内容 r7）：与远端最后改动一致，不提醒
  const mixed = decide({ ...good, svn: { ...good.svn, revision: 6, remoteRevision: 7 }, jenkins: jenkins([{ build: { number: 6, status: 'SUCCESS', revision: 'r7' }, pendingInput: null, note: '' }]) });
  assert.deepEqual(mixed, { next: 'release', blockers: [], notes: [] });
  // 兄弟脚本缺失（available=false）的段不参与判断，也不报错
  assert.deepEqual(decide({ ...good, svn: { available: false, reason: 'x' }, config: { available: false, reason: 'y' } }), { next: 'release', blockers: [], notes: [] });
});

test('渲染：每段一行（Jenkins 每个组件一行），阻断项与提醒在最后', () => {
  const text = render({
    project: { root: path.join('x', 'demo'), name: 'demo', project: 'demo-site', onboarded: true, manifest: true, missing: [], components: [{ component: 'site' }], layout: 'trunk', defaultBranch: '/trunk' },
    svn: { available: true, url: 'svn://lab/demo/trunk', revision: 7, remoteRevision: 9, behind: true, behindKnown: true, outdatedCount: 3, layout: 'trunk', pendingCount: 2, conflictCount: 0, rejectedCount: 1 },
    config: { available: true, env: 'prod', hosts: [{ host: 'app', state: 'unfilled', requiredMissing: ['A'], optionalMissing: [] }], handover: true },
    jenkins: { requested: true, available: true, items: [{ component: 'site', build: { number: 5, status: 'SUCCESS', revision: 'r6' }, pendingInput: { pending: true, url: 'http://h/in/' }, note: '' }] },
    next: 'commit', blockers: ['b1'], notes: ['n1'],
  });
  const lines = text.split('\n');
  assert.equal(lines.length, 9);
  // 项目名以清单里的 project 为准；目录名不同时顺带写出
  assert.equal(lines[0], `项目：demo-site（目录 demo）（${path.join('x', 'demo').replace(/\\/g, '/')}）`);
  assert.match(lines[1], /^接入：已接入发布标准（按 ci\/release-manifest\.json）；组件 site；布局 trunk；默认分支 \/trunk$/);
  assert.equal(lines[2], 'SVN：svn://lab/demo/trunk；修订号 r7，远端该路径最后改动 r9（本地落后 3 处）；trunk 布局；待提交 2 项，冲突 0 项，不该入库 1 项');
  // 远端不可达：不写「落后」，写明未检查
  const unreachable = render({
    project: { root: 'x', name: 'x', onboarded: true, manifest: true, missing: [], components: [{ component: 'site' }] },
    svn: { available: true, url: 'u', revision: 7, remoteRevision: null, behind: false, behindKnown: false, layout: '', pendingCount: 0, conflictCount: 0, rejectedCount: 0 },
    config: { available: true, env: 'test', hosts: [{ host: 'app', state: 'ok', requiredMissing: [], optionalMissing: [] }], handover: false },
    jenkins: { requested: false, available: false, items: [] }, next: 'release', blockers: [], notes: [],
  }).split('\n');
  assert.equal(unreachable[2], 'SVN：u；修订号 r7；远端不可达，未检查是否落后；待提交 0 项，冲突 0 项，不该入库 0 项');
  assert.equal(lines[3], '配置（prod）：app 必填未填 1 项：A；交接单已导出');
  assert.equal(lines[4], 'Jenkins：site — 最近构建 #5 SUCCESS（REVISION=r6）；部署 Job 有待审批输入：http://h/in/');
  assert.deepEqual(lines.slice(5), ['阻断项：', '  - b1', '提醒：n1', '建议下一步：先提交改动拿到修订号（任务 svn-release，加载 tool-svn-release）（先处理上面的阻断项）']);
  const degraded = render({
    project: { root: 'y', name: 'y', onboarded: false, missing: ['ci/release-manifest.json'], components: [] },
    svn: { available: false, reason: '缺少 tool-svn-release 的脚本（svn-release.mjs）' },
    config: { available: false, env: 'test', hosts: [], reason: '找不到 deploy/.env.example' },
    jenkins: { requested: false, available: false, items: [] },
    next: 'onboard', blockers: [], notes: [],
  }).split('\n');
  assert.deepEqual(degraded, [
    '项目：y（y）',
    '接入：未接入（缺 ci/release-manifest.json）',
    'SVN：未检查——缺少 tool-svn-release 的脚本（svn-release.mjs）',
    '配置（test）：未检查——找不到 deploy/.env.example',
    'Jenkins：未检查（加 --jenkins 查最近构建与待审批输入，需要已配置发布凭据）',
    '建议下一步：先接入发布标准（任务 deploy-onboard，加载 tool-deploy-standard）',
  ]);
});

test('整条汇总：兄弟脚本全缺时逐段降级、不报错；未接入时建议先接入', () => {
  const r = capture(() => main(['--path', tmp(), '--skills-dir', tmp(), '--json']));
  assert.equal(r.code, 0);
  const report = JSON.parse(r.out);
  assert.equal(report.next, 'onboard');
  assert.equal(report.project.onboarded, false);
  assert.deepEqual([report.svn.available, report.config.available, report.jenkins.requested], [false, false, false]);
  assert.match(report.svn.reason, /缺少 tool-svn-release/);
});

test('整条汇总：有冲突 + 必填未填 → 退出码 2，文本里带阻断项；--json 输出同一份事实', () => {
  const dir = project();
  const skills = stubSkills();
  const r = withEnv({ STUB_SVN: 'conflict', STUB_CONFIG: 'unfilled' }, () => capture(() => main(['--path', dir, '--skills-dir', skills])));
  assert.equal(r.code, 2);
  assert.match(r.out, /^项目：[^（]+（/m);
  assert.match(r.out, /SVN：svn:\/\/lab\/demo\/trunk；修订号 r7，远端该路径最后改动 r7；trunk 布局；待提交 2 项，冲突 1 项，不该入库 0 项/);
  assert.match(r.out, /配置（test）：app 必填未填 2 项：DB_PASSWORD、JWT_SECRET；api 缺少填写件；交接单未导出/);
  assert.match(r.out, /建议下一步：先提交改动/);
  assert.match(r.out, /阻断项：\n {2}- SVN 工作副本有 1 项冲突，先解决再提交\n {2}- 环境 test 的必填配置未就绪（app、api 共 3 项）/);
  const j = withEnv({ STUB_SVN: 'conflict', STUB_CONFIG: 'unfilled' }, () => capture(() => main(['--path', dir, '--skills-dir', skills, '--json'])));
  const report = JSON.parse(j.out);
  assert.equal(report.blockers.length, 2);
  assert.deepEqual([report.svn.conflictCount, report.config.ready, report.config.hosts.map(h => h.state)], [1, false, ['unfilled', 'missing']]);
});

test('整条汇总：零配置项目（没有配置键）配置段写明、判就绪、不阻断', () => {
  const dir = project();
  const skills = stubSkills();
  const r = withEnv({ STUB_SVN: 'clean', STUB_CONFIG: 'nokeys' }, () => capture(() => main(['--path', dir, '--skills-dir', skills])));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /配置（test）：app 没有配置键（不需要填写件与交接单）；交接单未导出/);
  assert.match(r.out, /建议下一步：没有待提交改动、配置就绪/);
  const report = JSON.parse(withEnv({ STUB_SVN: 'clean', STUB_CONFIG: 'nokeys' }, () => capture(() => main(['--path', dir, '--skills-dir', skills, '--json']))).out);
  assert.deepEqual([report.config.ready, report.config.hosts.map(h => h.state), report.blockers], [true, ['nokeys'], []]);
});

test('整条汇总：落后远端是阻断项（退出码 2）；远端不可达时只标注未检查、不算阻断', () => {
  const dir = project();
  const skills = stubSkills();
  const behind = withEnv({ STUB_SVN: 'behind', STUB_CONFIG: 'ok' }, () => capture(() => main(['--path', dir, '--skills-dir', skills])));
  assert.equal(behind.code, 2);
  assert.match(behind.out, /修订号 r7，远端该路径最后改动 r9（本地落后 1 处）/);
  assert.match(behind.out, /阻断项：\n {2}- 工作副本落后于远端（1 处更新还没取回），先 svn update/);
  const unknown = withEnv({ STUB_SVN: 'unreachable', STUB_CONFIG: 'ok' }, () => capture(() => main(['--path', dir, '--skills-dir', skills])));
  assert.equal(unknown.code, 0, unknown.out);
  assert.match(unknown.out, /修订号 r7；远端不可达，未检查是否落后；trunk 布局/);
  assert.doesNotMatch(unknown.out, /阻断项/);
});

test('整条汇总：没有键清单时配置段写明原因；--env prod 原样传给配置检查；用法错误退出码 1', () => {
  const dir = project();
  const skills = stubSkills();
  const none = withEnv({ STUB_CONFIG: 'none' }, () => capture(() => main(['--path', dir, '--skills-dir', skills])));
  assert.equal(none.code, 0);
  assert.match(none.out, /配置（test）：未检查——找不到 deploy\/\.env\.example；先运行 tool-env-config-extract 生成键清单/);
  assert.match(none.out, /建议下一步：先准备配置/);
  const prod = withEnv({ STUB_CONFIG: 'ok' }, () => capture(() => main(['--path', dir, '--skills-dir', skills, '--env', 'prod'])));
  assert.equal(prod.code, 0);
  assert.match(prod.out, /配置（prod）：app@prod 必填项已填齐；交接单未导出/);
  assert.match(prod.out, /建议下一步：没有待提交改动、配置就绪/);
  const fail = withEnv({ STUB_SVN: 'fail', STUB_CONFIG: 'ok' }, () => capture(() => main(['--path', dir, '--skills-dir', skills])));
  assert.equal(fail.code, 0);
  assert.match(fail.out, /SVN：未检查——svn: E155007: 不是工作副本/);
  assert.equal(capture(() => main(['--bogus'])).code, 1);
  assert.equal(capture(() => main(['--path', path.join(tmp(), 'nope')])).code, 1);
});

test('整条汇总（--jenkins）：读各组件最近构建与待审批输入；凭据缺失时 Jenkins 段降级', { skip: !hasBash }, () => {
  const dir = project();
  const skills = stubSkills();
  const run = (jenkins, extra = []) => withEnv({ STUB_SVN: 'clean', STUB_CONFIG: 'ok', STUB_JENKINS: jenkins }, () => capture(() => main(['--path', dir, '--skills-dir', skills, '--jenkins', ...extra])));
  const same = run('same');
  assert.equal(same.code, 0);
  assert.match(same.out, /Jenkins：site — 最近构建 #6 SUCCESS（REVISION=r7）；部署 Job 没有待审批输入/);
  assert.match(same.out, /建议下一步：没有待提交改动、配置就绪/);
  const pending = run('pending');
  assert.match(pending.out, /Jenkins：site — 最近构建 #5 SUCCESS（REVISION=r6）；部署 Job 有待审批输入：http:\/\/127\.0\.0\.1:18080\/job\/demo-site-deploy\/3\/input\//);
  assert.match(pending.out, /提醒：最近构建的 REVISION 与工作副本当前内容（r7）不同/);
  // 混合修订号：根目录 r6、远端最后改动 r7，构建 REVISION=r7 → 不提醒
  const mixed = withEnv({ STUB_SVN: 'mixed', STUB_CONFIG: 'ok', STUB_JENKINS: 'same' }, () => capture(() => main(['--path', dir, '--skills-dir', skills, '--jenkins'])));
  assert.equal(mixed.code, 0, mixed.out);
  assert.match(mixed.out, /修订号 r6，远端该路径最后改动 r7；trunk 布局；待提交 0 项/);
  assert.doesNotMatch(mixed.out, /提醒/);
  const noBuild = run('no-build', ['--json']);
  assert.equal(noBuild.code, 0);
  const report = JSON.parse(noBuild.out);
  assert.equal(report.next, 'build');
  assert.deepEqual([report.jenkins.available, report.jenkins.items[0].build, report.jenkins.items[0].pendingInput, report.jenkins.items[0].note], [true, null, { pending: false, url: '' }, '构建 Job 还没有构建记录']);
  assert.equal(run('fail').code, 0);
  const failed = run('fail');
  assert.match(failed.out, /Jenkins：site — 最近构建 #4 FAILURE（REVISION=r7）/);
  assert.match(failed.out, /建议下一步：先构建/);
  const down = run('down');
  assert.match(down.out, /Jenkins：未检查——查询构建状态失败：JENKINS_URL 不是 HTTPS/);
  // 查不到不等于没有构建：Jenkins 段降级时不据此建议「先构建」
  assert.match(down.out, /建议下一步：没有待提交改动、配置就绪/);
  assert.equal(down.code, 0);
});

test('整条汇总（--jenkins）：小程序组件只有 build / upload，照常查构建但不查待审批输入', { skip: !hasBash }, () => {
  const dir = tmp();
  write(path.join(dir, 'ci/release-manifest.json'), JSON.stringify({
    ...MANIFEST, components: [{ component: 'shop', componentDir: '', buildJenkinsfile: 'ci/Jenkinsfile', appType: 'miniapp-wechat', jobs: { build: 'demo-shop-build', upload: 'demo-shop-upload' } }],
  }));
  write(path.join(dir, 'ci/Jenkinsfile'), 'pipeline { agent any }\n');
  write(path.join(dir, 'deploy/project.json'), JSON.stringify({ project: 'demo', component: 'shop', appType: 'miniapp-wechat', miniapp: { appid: 'wx0123456789abcdef' } }));
  const skills = stubSkills();
  const text = withEnv({ STUB_SVN: 'clean', STUB_CONFIG: 'ok', STUB_JENKINS: 'pending' }, () => capture(() => main(['--path', dir, '--skills-dir', skills, '--jenkins'])));
  assert.equal(text.code, 0, text.out);
  assert.match(text.out, /Jenkins：shop — 最近构建 #5 SUCCESS（REVISION=r6）；上传 Job 不设审批/);
  const json = withEnv({ STUB_SVN: 'clean', STUB_CONFIG: 'ok', STUB_JENKINS: 'same' }, () => capture(() => main(['--path', dir, '--skills-dir', skills, '--jenkins', '--json'])));
  const report = JSON.parse(json.out);
  assert.equal(report.jenkins.available, true);
  assert.equal(report.jenkins.items[0].pendingInput, null);
  assert.equal(report.jenkins.items[0].jobs.upload, 'demo-shop-upload');
});
