import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// miniapp-upload.mjs is exercised against a stand-in for miniprogram-ci (the real package talks to
// WeChat with a real upload key; see the lab README for what that means for verification). The
// stand-in records what it was given, so the test can pin the arguments and the secret handling.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRAMEWORK = path.resolve(__dirname, '..');
const SCRIPT = path.join(FRAMEWORK, 'scripts', 'miniapp-upload.mjs');
const APPID = 'wx0123456789abcdef';

// A fake miniprogram-ci: writes the Project options and the upload options to <record>, then
// returns what <behavior> says ({"ok":true} or an error message to throw).
const FAKE_CI = `
const fs = require('fs');
let projectOptions = null;
module.exports = {
  Project: class { constructor(options) { projectOptions = options; } },
  upload: async (options) => {
    fs.writeFileSync(process.env.FAKE_CI_RECORD, JSON.stringify({ projectOptions, options: {
      version: options.version, desc: options.desc, robot: options.robot, setting: options.setting,
      hasProject: Boolean(options.project),
    } }));
    const behavior = JSON.parse(fs.readFileSync(process.env.FAKE_CI_BEHAVIOR, 'utf8'));
    if (behavior.error) throw new Error(behavior.error);
    return { subPackageInfo: [{ name: '__FULL__', size: 2048 }] };
  },
};
`;

function fixture(t, { projectJson, behavior = {}, envName = 'test', extraArgs = [] } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'miniapp-upload-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const ciHome = path.join(tmp, 'ci-home');
  fs.mkdirSync(path.join(ciHome, 'node_modules', 'miniprogram-ci'), { recursive: true });
  fs.writeFileSync(path.join(ciHome, 'node_modules', 'miniprogram-ci', 'index.js'), FAKE_CI);
  fs.writeFileSync(path.join(ciHome, 'node_modules', 'miniprogram-ci', 'package.json'), '{"name":"miniprogram-ci","version":"0.0.0-fake"}');

  const app = path.join(tmp, 'app');
  fs.mkdirSync(path.join(app, 'pages', 'index'), { recursive: true });
  fs.writeFileSync(path.join(app, 'project.config.json'), '{"appid":"' + APPID + '"}');
  fs.writeFileSync(path.join(app, 'app.json'), '{"pages":["pages/index/index"]}');
  fs.writeFileSync(path.join(app, 'app.js'), '');

  const cfgFile = path.join(tmp, 'project.json');
  fs.writeFileSync(cfgFile, JSON.stringify(projectJson || {
    project: 'demo', component: 'shop', appType: 'miniapp-wechat', frameworkVersion: '2026.12.2',
    miniapp: { appid: APPID },
  }));

  const key = path.join(tmp, 'private.key');
  fs.writeFileSync(key, 'FAKE-UPLOAD-KEY-CONTENT-5f1e\n');
  const record = path.join(tmp, 'record.json');
  const behaviorFile = path.join(tmp, 'behavior.json');
  fs.writeFileSync(behaviorFile, JSON.stringify(behavior));
  const out = path.join(tmp, 'result.json');
  const args = [
    SCRIPT, '--project-dir', app, '--project-json', cfgFile, '--key-file', key,
    '--env', envName, '--build', '42', '--out', out, ...extraArgs,
  ];
  const run = () => spawnSync(process.execPath, args, {
    encoding: 'utf8',
    env: { ...process.env, MINIPROGRAM_CI_HOME: ciHome, FAKE_CI_RECORD: record, FAKE_CI_BEHAVIOR: behaviorFile },
  });
  return { run, record, out, tmp, key, app, cfgFile };
}

test('uploads with the appid from project.json and the default robots (test 2, prod 1)', async (t) => {
  const f = fixture(t, { extraArgs: ['--version', '1.4.0', '--desc', 'build 42 /trunk@77 修复首页'] });
  const res = f.run();
  assert.equal(res.status, 0, res.stderr);
  const recorded = JSON.parse(fs.readFileSync(f.record, 'utf8'));
  assert.equal(recorded.projectOptions.appid, APPID);
  assert.equal(recorded.projectOptions.type, 'miniProgram');
  assert.equal(recorded.projectOptions.privateKeyPath, f.key);
  assert.equal(recorded.options.version, '1.4.0');
  assert.equal(recorded.options.desc, 'build 42 /trunk@77 修复首页');
  assert.equal(recorded.options.robot, 2);
  assert.equal(recorded.options.setting, undefined);
  const result = JSON.parse(fs.readFileSync(f.out, 'utf8'));
  assert.equal(result.ok, true);
  assert.deepEqual(result.packages, [{ name: '__FULL__', size: 2048 }]);
  assert.match(res.stdout, /uploaded appid=wx0123456789abcdef robot=2 version=1\.4\.0/);

  const prod = fixture(t, { envName: 'prod' });
  assert.equal(prod.run().status, 0);
  assert.equal(JSON.parse(fs.readFileSync(prod.record, 'utf8')).options.robot, 1);
});

test('honours miniapp.robots, miniapp.setting and miniapp.projectPath, and falls back to build-N', async (t) => {
  const f = fixture(t, {
    projectJson: {
      project: 'demo', component: 'shop', appType: 'miniapp-wechat', frameworkVersion: '2026.12.2',
      miniapp: { appid: APPID, robots: { test: 7 }, setting: { minify: true, es6: false }, projectPath: 'dist' },
    },
  });
  fs.mkdirSync(path.join(f.app, 'dist'));
  fs.writeFileSync(path.join(f.app, 'dist', 'project.config.json'), '{}');
  const res = f.run();
  assert.equal(res.status, 0, res.stderr);
  const recorded = JSON.parse(fs.readFileSync(f.record, 'utf8'));
  assert.equal(recorded.options.robot, 7);
  assert.deepEqual(recorded.options.setting, { minify: true, es6: false });
  assert.equal(recorded.projectOptions.projectPath, path.join(f.app, 'dist'));
  assert.equal(recorded.options.version, 'build-42');
});

test('refuses anything it cannot upload safely', async (t) => {
  const wrongType = fixture(t, { projectJson: { project: 'demo', component: 'shop', appType: 'linux-static' } });
  const r1 = wrongType.run();
  assert.notEqual(r1.status, 0);
  assert.match(r1.stderr, /miniapp-wechat/);

  const badAppid = fixture(t, { projectJson: { appType: 'miniapp-wechat', miniapp: { appid: 'wx123' } } });
  assert.match(badAppid.run().stderr, /miniapp\.appid/);

  const badEnv = fixture(t, { envName: 'uat' });
  assert.match(badEnv.run().stderr, /--env 只能是 test 或 prod/);

  // No project.config.json in the artifact root.
  const noConfig = fixture(t);
  fs.rmSync(path.join(noConfig.app, 'project.config.json'));
  const r4 = noConfig.run();
  assert.notEqual(r4.status, 0);
  assert.match(r4.stderr, /project\.config\.json/);

  // Missing or empty key file: the message says where the key belongs, never what it is.
  const noKey = fixture(t, { extraArgs: [] });
  const missing = spawnSync(process.execPath, [SCRIPT, '--project-dir', noKey.app, '--project-json', noKey.cfgFile,
    '--key-file', path.join(noKey.tmp, 'nope.key'), '--env', 'test', '--build', '1'], { encoding: 'utf8' });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /机密文件/);
});

test('never prints the upload key, even when miniprogram-ci quotes it in an error', async (t) => {
  const f = fixture(t, { behavior: { error: 'request failed for key FAKE-UPLOAD-KEY-CONTENT-5f1e (invalid ip)' } });
  const res = f.run();
  assert.notEqual(res.status, 0);
  assert.doesNotMatch(res.stdout + res.stderr, /FAKE-UPLOAD-KEY-CONTENT-5f1e/);
  assert.match(res.stderr, /<redacted>/);
  assert.match(res.stderr, /invalid ip/);
  assert.equal(fs.existsSync(f.out), false);
});

test('fails with install instructions when miniprogram-ci is nowhere to be found', async (t) => {
  // Whether a global install exists depends on the machine: only assert when there is none.
  const { createRequire } = await import('node:module');
  let globallyInstalled = false;
  try {
    const root = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['root', '-g'], { encoding: 'utf8', shell: process.platform === 'win32' }).stdout.trim();
    globallyInstalled = Boolean(root) && fs.existsSync(path.join(root, 'miniprogram-ci'));
  } catch {
    globallyInstalled = false;
  }
  let locallyInstalled = false;
  try {
    createRequire(SCRIPT).resolve('miniprogram-ci');
    locallyInstalled = true;
  } catch {
    locallyInstalled = false;
  }
  if (globallyInstalled || locallyInstalled) return;

  const f = fixture(t);
  const emptyHome = path.join(f.tmp, 'empty-home');
  fs.mkdirSync(emptyHome);
  const res = spawnSync(process.execPath, [SCRIPT, '--project-dir', f.app, '--project-json', f.cfgFile,
    '--key-file', f.key, '--env', 'test', '--build', '1'], {
    encoding: 'utf8',
    env: { ...process.env, MINIPROGRAM_CI_HOME: emptyHome, FAKE_CI_RECORD: f.record },
  });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /npm install -g miniprogram-ci/);
  assert.match(res.stderr, /MINIPROGRAM_CI_HOME/);
});
