import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fillJenkinsfile, buildProjectJson, validateComponentDir, renderOpsOnboarding } from './scaffold.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(__dirname, 'scaffold.mjs');
const SKILL_DIR = path.resolve(__dirname, '..');
const VALIDATE = path.join(SKILL_DIR, 'assets/framework/scripts/validate-project-config.mjs');

const tmpDir = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-standard-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

function runScaffold(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

test('fillJenkinsfile：只替换 5 个值与构建节点标签；单引号与反斜杠转义', () => {
  const template = fs.readFileSync(path.join(SKILL_DIR, 'assets/templates/project/ci/Jenkinsfile'), 'utf8');
  const out = fillJenkinsfile(template, {
    PROJECT_SVN_URL: 'svn://host/repo/demo', FRAMEWORK_SVN_URL: 'svn://host/repo/deploy-framework',
    SVN_CREDENTIALS_ID: 'svn-readonly', PROJECT_BUILD_COMMANDS: "printf 'hi'", COMPONENT_DIR: 'site',
  }, 'build-node');
  assert.ok(out.includes("PROJECT_SVN_URL = 'svn://host/repo/demo'"));
  assert.ok(out.includes("PROJECT_BUILD_COMMANDS = 'printf \\'hi\\''"));
  assert.ok(out.includes("COMPONENT_DIR = 'site'"));
  assert.ok(out.includes("agent { label 'build-node' }"));
  assert.ok(out.includes('validate-project-config.mjs "$PROJECT_JSON"'));
  assert.throws(() => fillJenkinsfile(template, { PROJECT_SVN_URL: 'a\nb' }, ''), /换行/);
});

test('buildProjectJson / validateComponentDir：按 appType 生成合法配置', () => {
  const docker = buildProjectJson({ project: 'demo', component: 'api', 'app-type': 'linux-docker', 'frontend-config-mode': 'null' });
  assert.equal(docker.docker.artifactKind, 'image-tar');
  assert.equal(docker.docker.composeFile, 'docker-compose.yml');
  const win = buildProjectJson({ project: 'demo', component: 'web', 'app-type': 'windows-iis', 'healthcheck-url': 'http://127.0.0.1/' });
  assert.equal(win.windows.appPool, 'demo-web');
  assert.equal(win.healthcheck.command, '');
  assert.throws(() => buildProjectJson({ project: 'Demo', component: 'x', 'app-type': 'linux-static' }), /小写/);
  assert.throws(() => validateComponentDir('../x'), /相对目录/);
  assert.equal(validateComponentDir('sub/dir/'), 'sub/dir');
});

test('scaffold CLI：生成全部接入文件，manifest 正确，check-onboarding 通过', (t) => {
  const dir = tmpDir(t);
  const r = runScaffold([
    '--project', 'demo', '--component', 'site', '--app-type', 'linux-static',
    '--project-svn-url', 'svn://lab/demo', '--framework-svn-url', 'svn://lab/deploy-framework',
    '--default-branch', '/trunk', '--build-commands', 'echo ok && tar -czf build/site-${BUILD_NUMBER}.tar.gz .',
    '--healthcheck-url', 'http://site/', '--project-dir', dir,
  ]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  for (const rel of ['ci/Jenkinsfile', 'ci/release-manifest.json', 'deploy/project.json', 'deploy/README.md', 'deploy/ops-onboarding.md', 'config/README.md']) {
    assert.ok(fs.existsSync(path.join(dir, rel)), `missing ${rel}`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'ci/release-manifest.json'), 'utf8'));
  assert.equal(manifest.project, 'demo');
  assert.equal(manifest.components[0].jobs.deploy, 'demo-site-deploy');
  assert.equal(manifest.components[0].buildJenkinsfile, 'ci/Jenkinsfile');
  const proj = JSON.parse(fs.readFileSync(path.join(dir, 'deploy/project.json'), 'utf8'));
  assert.equal(proj.project, 'demo');
  assert.equal(proj.appType, 'linux-static');
  assert.equal(proj.healthcheck.url, 'http://site/');
  const v = spawnSync(process.execPath, [VALIDATE, path.join(dir, 'deploy/project.json')], { encoding: 'utf8' });
  assert.equal(v.status, 0, v.stderr);
  const ops = fs.readFileSync(path.join(dir, 'deploy/ops-onboarding.md'), 'utf8');
  assert.ok(ops.includes('demo-site-build'));
  assert.ok(!ops.includes('{{'));
  const check = spawnSync(process.execPath, [path.join(__dirname, 'check-onboarding.mjs'), '--dir', dir], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stdout + check.stderr);
  // 幂等重跑：无变化、不重复组件
  const again = runScaffold([
    '--project', 'demo', '--component', 'site', '--app-type', 'linux-static',
    '--project-svn-url', 'svn://lab/demo', '--framework-svn-url', 'svn://lab/deploy-framework',
    '--default-branch', '/trunk', '--build-commands', 'echo ok && tar -czf build/site-${BUILD_NUMBER}.tar.gz .',
    '--healthcheck-url', 'http://site/', '--project-dir', dir,
  ]);
  assert.equal(again.status, 0, again.stderr);
  const manifest2 = JSON.parse(fs.readFileSync(path.join(dir, 'ci/release-manifest.json'), 'utf8'));
  assert.equal(manifest2.components.length, 1);
});

test('scaffold 多组件：componentDir 子目录组件文件、根 ci/Jenkinsfile.<component>、manifest 合并', (t) => {
  const dir = tmpDir(t);
  const common = ['--project', 'demo', '--app-type', 'linux-static', '--project-svn-url', 'svn://lab/demo', '--framework-svn-url', 'svn://lab/deploy-framework', '--build-commands', 'echo ok', '--project-dir', dir];
  let r = runScaffold([...common, '--component', 'site']);
  assert.equal(r.status, 0, r.stderr);
  r = runScaffold([...common, '--component', 'admin', '--component-dir', 'apps/admin', '--healthcheck-url', 'http://site/']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(fs.existsSync(path.join(dir, 'apps/admin/deploy/project.json')));
  assert.ok(fs.existsSync(path.join(dir, 'ci/Jenkinsfile.admin')));
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'ci/release-manifest.json'), 'utf8'));
  assert.equal(m.components.length, 2);
  assert.equal(m.components.find(c => c.component === 'admin').componentDir, 'apps/admin');
});

test('renderOpsOnboarding 替换占位符，小程序与普通组件各留一套段落', () => {
  const tpl = fs.readFileSync(path.join(SKILL_DIR, 'assets/ops-onboarding.md.template'), 'utf8');
  const base = { project: 'p', component: 'c', frameworkVersion: '2026.12.2', projectSvnUrl: 'u', frameworkSvnUrl: 'f', defaultBranch: '/trunk', repoLayout: 'trunk', buildJenkinsfile: 'ci/Jenkinsfile', pipelineSvnUrl: 'f/trunk' };
  const site = renderOpsOnboarding(tpl, { ...base, appType: 'linux-static' });
  assert.ok(!site.includes('{{'));
  assert.ok(site.includes('## 2. 目标机准备（运维）') && site.includes('init-target.sh --project p --env test'));
  assert.ok(site.includes('`p-c-rollback`（框架 `pipelines/rollback.Jenkinsfile`）'));
  assert.ok(!site.includes('miniprogram-ci') && !site.includes('-upload`'));
  const mini = renderOpsOnboarding(tpl, { ...base, appType: 'miniapp-wechat' });
  assert.ok(!mini.includes('{{'));
  assert.ok(mini.includes('## 2. 上传密钥与上传节点') && mini.includes('miniapp-upload-p-c') && mini.includes('miniprogram-ci'));
  assert.ok(mini.includes('`p-c-upload`（框架 `pipelines/upload.Jenkinsfile`；没有 deploy / rollback）'));
  assert.ok(!mini.includes('init-target') && !mini.includes('inventory') && !/\n{3,}/.test(mini));
});

test('scaffold 小程序：--appid 生成 miniapp 段与 build/upload 两个 Job，运维清单不含目标机', (t) => {
  const dir = tmpDir(t);
  const r = runScaffold([
    '--project', 'mini', '--component', 'shop', '--app-type', 'miniapp-wechat', '--appid', 'wx0123456789abcdef',
    '--project-svn-url', 'svn://lab/mini', '--framework-svn-url', 'svn://lab/deploy-framework',
    '--default-branch', '/trunk', '--frontend-config-mode', 'build-time', '--build-commands', 'echo ok', '--project-dir', dir,
  ]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'ci/release-manifest.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest.components[0].jobs), ['build', 'upload']);
  assert.equal(manifest.components[0].appType, 'miniapp-wechat');
  const proj = JSON.parse(fs.readFileSync(path.join(dir, 'deploy/project.json'), 'utf8'));
  assert.deepEqual(proj.miniapp, { appid: 'wx0123456789abcdef' });
  assert.equal(proj.keepReleases, undefined);
  const v = spawnSync(process.execPath, [VALIDATE, path.join(dir, 'deploy/project.json')], { encoding: 'utf8' });
  assert.equal(v.status, 0, v.stderr);
  const ops = fs.readFileSync(path.join(dir, 'deploy/ops-onboarding.md'), 'utf8');
  assert.ok(ops.includes('miniapp-upload-mini-shop') && !ops.includes('init-target') && !ops.includes('{{'));
  const bad = runScaffold(['--project', 'mini', '--component', 'shop', '--app-type', 'miniapp-wechat', '--appid', 'wx123', '--project-dir', dir]);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /appid/);
});
