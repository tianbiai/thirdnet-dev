import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareJenkinsfiles, extractEnvironmentValue, artifactExtensionWarnings, checkOnboarding } from './check-onboarding.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(__dirname, 'check-onboarding.mjs');
const SCAFFOLD = path.join(__dirname, 'scaffold.mjs');
const SKILL_DIR = path.resolve(__dirname, '..');

const tmpDir = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'onboarding-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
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
  let res = checkOnboarding({ dir });
  assert.deepEqual(res.errors, [], res.errors.join('\n'));

  const jf = path.join(dir, 'ci/Jenkinsfile');
  const orig = fs.readFileSync(jf, 'utf8');
  fs.writeFileSync(jf, orig.replace("stage('Archive')", "stage('ArchiveX')"));
  res = checkOnboarding({ dir });
  assert.ok(res.errors.some(e => e.includes('与模板不一致')));
  fs.writeFileSync(jf, orig.replace("PROJECT_SVN_URL = 'svn://lab/demo'", "PROJECT_SVN_URL = 'REPLACE_ME'"));
  res = checkOnboarding({ dir });
  assert.ok(res.errors.some(e => e.includes('占位符')));
  fs.writeFileSync(jf, orig);

  const mf = path.join(dir, 'ci/release-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
  manifest.components[0].jobs.deploy = 'wrong-name';
  fs.writeFileSync(mf, JSON.stringify(manifest, null, 2));
  res = checkOnboarding({ dir });
  assert.ok(res.errors.some(e => e.includes('jobs.deploy')));
});

test('check-onboarding：框架版本不同时跳过 Jenkinsfile 比对并告警；CLI 退出码', (t) => {
  const dir = tmpDir(t);
  assert.equal(scaffoldProject(dir).status, 0);
  const pj = path.join(dir, 'deploy/project.json');
  const obj = JSON.parse(fs.readFileSync(pj, 'utf8'));
  obj.frameworkVersion = '2026.11.9';
  fs.writeFileSync(pj, JSON.stringify(obj, null, 2));
  const res = checkOnboarding({ dir });
  assert.ok(res.warnings.some(w => w.includes('跳过 Jenkinsfile 逐行比对')));
  assert.deepEqual(res.errors, []);
  const cli = spawnSync(process.execPath, [SCRIPT, '--dir', dir], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
});

test('默认健康检查（exit 0 恒通过）：scaffold 提示、check-onboarding 告警；换成真实检查后不再提', (t) => {
  const dir = tmpDir(t);
  const sc = spawnSync(process.execPath, [SCAFFOLD, '--project', 'demo', '--component', 'site', '--app-type', 'linux-static',
    '--project-svn-url', 'svn://lab/demo', '--framework-svn-url', 'svn://lab/deploy-framework',
    '--build-commands', 'echo ok', '--project-dir', dir], { encoding: 'utf8' });
  assert.equal(sc.status, 0, sc.stderr);
  assert.match(sc.stdout, /健康检查是默认的 exit 0/);
  const res = checkOnboarding({ dir });
  assert.deepEqual(res.errors, [], res.errors.join('\n'));
  assert.ok(res.warnings.some(w => w.includes('健康检查是脚手架默认的 exit 0')));
  const cli = spawnSync(process.execPath, [SCRIPT, '--dir', dir], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /告警：deploy\/project\.json 的健康检查是脚手架默认的 exit 0/);
  // 手改 deploy/project.json 换成 url 型或命令型的真实检查（接入后允许的做法）后不再告警
  const pj = path.join(dir, 'deploy/project.json');
  const obj = JSON.parse(fs.readFileSync(pj, 'utf8'));
  for (const hc of [{ url: 'http://site/', command: '' }, { url: '', command: 'curl -fsS http://127.0.0.1:8080/health' }]) {
    fs.writeFileSync(pj, JSON.stringify({ ...obj, healthcheck: { ...hc, timeoutSeconds: 120, intervalSeconds: 5 } }, null, 2));
    const after = checkOnboarding({ dir });
    assert.deepEqual(after.errors, [], after.errors.join('\n'));
    assert.ok(!after.warnings.some(w => w.includes('exit 0')));
  }
});
