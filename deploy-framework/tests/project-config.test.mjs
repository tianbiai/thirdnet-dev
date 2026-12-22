import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRAMEWORK = path.resolve(__dirname, '..');
const SCRIPT = path.join(FRAMEWORK, 'scripts', 'validate-project-config.mjs');

function validate(obj) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'project-config-'));
  const file = path.join(tmp, 'project.json');
  fs.writeFileSync(file, JSON.stringify(obj));
  return spawnSync(process.execPath, [SCRIPT, file], { encoding: 'utf8' });
}

function validConfig() {
  return {
    project: 'demo',
    component: 'api',
    appType: 'linux-docker',
    frameworkVersion: '2026.12.1',
    keepReleases: 10,
    frontendConfigMode: null,
    healthcheck: { url: 'http://127.0.0.1:5000/health/ready', command: '', timeoutSeconds: 120, intervalSeconds: 5 },
    docker: {
      service: 'api',
      composeFile: 'docker-compose.yml',
      imageRepository: 'example-api',
      artifactKind: 'image-tar',
    },
  };
}

test('accepts the documented linux-docker config', () => {
  const res = validate(validConfig());
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /^ok\s*$/);
});

test('rejects unknown appType', () => {
  const cfg = validConfig();
  cfg.appType = 'unknown';
  assert.notEqual(validate(cfg).status, 0);
});

test('rejects missing frameworkVersion and non-positive keepReleases', () => {
  const noVersion = validConfig();
  delete noVersion.frameworkVersion;
  assert.notEqual(validate(noVersion).status, 0);

  const zeroKeep = validConfig();
  zeroKeep.keepReleases = 0;
  assert.notEqual(validate(zeroKeep).status, 0);
});

test('rejects empty healthcheck url and command', () => {
  const cfg = validConfig();
  cfg.healthcheck = { url: '', command: '', timeoutSeconds: 1, intervalSeconds: 1 };
  assert.notEqual(validate(cfg).status, 0);
});

test('rejects a framework-read key that appears more than once in the file', () => {
  // Target-side scripts read values by flat key name (first match wins), so a second "url"
  // anywhere in the file would silently change which value a health check uses.
  const cfg = validConfig();
  cfg.notes = { url: 'https://example.invalid/docs' };
  const res = validate(cfg);
  assert.notEqual(res.status, 0);
  assert.match(res.stdout + res.stderr, /url/);
});

test('requires type-specific fields', () => {
  const svc = validConfig();
  svc.appType = 'windows-service';
  svc.windows = { appPool: 'unused' };
  assert.notEqual(validate(svc).status, 0);

  const appTar = validConfig();
  appTar.docker.artifactKind = 'app-tar';
  assert.notEqual(validate(appTar).status, 0);
  appTar.docker.dockerfile = 'Dockerfile';
  assert.equal(validate(appTar).status, 0);
});

test('requires lowercase identifier names for project and component', () => {
  // The names reach the target as directory parts and as the Compose project name.
  const upper = validConfig();
  upper.project = 'Demo';
  assert.notEqual(validate(upper).status, 0);
  const traversal = validConfig();
  traversal.component = '../x';
  assert.notEqual(validate(traversal).status, 0);
});

test('rejects config values that would reach a path or a command unchecked', () => {
  const compose = validConfig();
  compose.docker.composeFile = '../../etc/docker-compose.yml';
  assert.notEqual(validate(compose).status, 0);

  const repo = validConfig();
  repo.docker.imageRepository = 'demo/api; rm -rf /';
  assert.notEqual(validate(repo).status, 0);

  const unit = validConfig();
  unit.appType = 'linux-systemd';
  delete unit.docker;
  unit.systemd = { unit: '../../../tmp/x.service' };
  assert.notEqual(validate(unit).status, 0);
  unit.systemd = { unit: 'demo.service' };
  assert.equal(validate(unit).status, 0);

  const pool = validConfig();
  pool.appType = 'windows-iis';
  delete pool.docker;
  pool.windows = { appPool: 'Demo"; calc' };
  assert.notEqual(validate(pool).status, 0);

  const svc = validConfig();
  svc.appType = 'windows-service';
  delete svc.docker;
  svc.windows = { serviceName: 'Demo Service' };
  assert.equal(validate(svc).status, 0);
});

test('miniapp-wechat needs only the appid: no target machine, so no health check or retention', () => {
  const mini = {
    project: 'demo',
    component: 'shop',
    appType: 'miniapp-wechat',
    frameworkVersion: '2026.12.2',
    frontendConfigMode: 'build-time',
    miniapp: { appid: 'wx0123456789abcdef', robots: { test: 5, prod: 1 }, setting: { minify: true } },
  };
  const ok = validate(mini);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);

  // An optional health check is still validated when present.
  const withCheck = { ...mini, healthcheck: { url: '', command: '' } };
  assert.notEqual(validate(withCheck).status, 0);

  // appid, robots, setting and projectPath are validated: they reach the WeChat API and a path.
  const noMini = { ...mini };
  delete noMini.miniapp;
  assert.notEqual(validate(noMini).status, 0);
  assert.notEqual(validate({ ...mini, miniapp: { ...mini.miniapp, appid: 'wx123' } }).status, 0);

  const badAppid = validate({ ...mini, miniapp: { ...mini.miniapp, appid: 'wx0123456789ABCDEF; rm -rf /' } });
  assert.notEqual(badAppid.status, 0);
  assert.match(badAppid.stderr, /miniapp\.appid/);

  const badRobot = validate({ ...mini, miniapp: { ...mini.miniapp, robots: { prod: 31 } } });
  assert.notEqual(badRobot.status, 0);
  assert.match(badRobot.stderr, /miniapp\.robots\.prod/);

  const badSetting = validate({ ...mini, miniapp: { ...mini.miniapp, setting: { minify: 'yes' } } });
  assert.notEqual(badSetting.status, 0);

  const badPath = validate({ ...mini, miniapp: { ...mini.miniapp, projectPath: '../other' } });
  assert.notEqual(badPath.status, 0);
  assert.equal(validate({ ...mini, miniapp: { ...mini.miniapp, projectPath: 'dist/build/mp-weixin' } }).status, 0);

  // Other app types still need their health check and retention.
  const noCheck = validConfig();
  delete noCheck.healthcheck;
  assert.notEqual(validate(noCheck).status, 0);
});
