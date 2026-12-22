import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRAMEWORK = path.resolve(__dirname, '..');
const SCRIPT = path.join(FRAMEWORK, 'scripts', 'write-release-meta.mjs');
const FRAMEWORK_VERSION = fs.readFileSync(path.join(FRAMEWORK, 'VERSION'), 'utf8').trim();

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

function baseArgs(tmp) {
  const artifact = path.join(tmp, 'admin-api-128.tar.gz');
  const bundle = path.join(tmp, 'deploy-128.tar.gz');
  fs.writeFileSync(artifact, 'artifact-bytes');
  fs.writeFileSync(bundle, 'bundle-bytes');
  return {
    artifact,
    bundle,
    out: path.join(tmp, 'release-128.json'),
    args: [
      '--project', 'demo',
      '--component', 'admin-api',
      '--app-type', 'linux-docker',
      '--build', '128',
      '--branch', '/trunk',
      '--svn-revision', '3467',
      '--remark', '修复登录验证码',
      '--artifact', artifact,
      '--deploy-bundle', bundle,
      '--out', path.join(tmp, 'release-128.json'),
    ],
  };
}

test('writes release.json with defaults and sha256 values', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-meta-'));
  const { args, artifact, bundle, out } = baseArgs(tmp);
  const res = run(args);
  assert.equal(res.status, 0, res.stderr);
  const obj = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(obj.schemaVersion, 1);
  assert.equal(obj.project, 'demo');
  assert.equal(obj.component, 'admin-api');
  assert.equal(obj.appType, 'linux-docker');
  assert.equal(obj.build, 128);
  assert.equal(obj.branch, '/trunk');
  assert.equal(obj.svnRevision, '3467');
  assert.equal(obj.buildEnv, null);
  assert.equal(obj.version, null);
  assert.equal(obj.frameworkVersion, FRAMEWORK_VERSION);
  assert.equal(obj.remark, '修复登录验证码');
  assert.equal(obj.artifact, 'admin-api-128.tar.gz');
  assert.equal(obj.sha256, sha256(artifact));
  assert.equal(obj.deployBundle, 'deploy-128.tar.gz');
  assert.equal(obj.deployBundleSha256, sha256(bundle));
  assert.match(obj.builtAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.ok(obj.job !== undefined);
});

test('rejects an archive format the target cannot extract', () => {
  // Linux adapters extract with tar -xzf, Windows with Expand-Archive: a mismatched extension
  // would only fail on the target, after the previous version had already been staged.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-meta-'));
  const zipped = path.join(tmp, 'admin-api-128.zip');
  fs.writeFileSync(zipped, 'artifact-bytes');
  const { args } = baseArgs(tmp);
  const withZip = args.map((a, i) => (i > 0 && args[i - 1] === '--artifact' ? zipped : a));
  const linux = run(withZip);
  assert.notEqual(linux.status, 0);
  assert.match(linux.stderr, /\.tar\.gz 或 \.tar/);

  // Windows only takes zip: the bundle is still a tar.gz.
  const windows = run(withZip.map((a, i) => (i > 0 && args[i - 1] === '--app-type' ? 'windows-iis' : a)));
  assert.notEqual(windows.status, 0);
  assert.match(windows.stderr, /部署包 .*\.zip/);

  // The mini-program upload runs on a Linux build node, so it takes the Linux formats too.
  const mini = run(args.map((a, i) => (i > 0 && args[i - 1] === '--app-type' ? 'miniapp-wechat' : a)));
  assert.equal(mini.status, 0, mini.stderr);
});

test('keeps a single-line version and leaves it null when blank', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-meta-'));
  const { args, out } = baseArgs(tmp);
  assert.equal(run([...args, '--version', ' 1.2.3\n']).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).version, '1.2.3');

  assert.equal(run([...args, '--version', '']).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).version, null);

  assert.equal(run([...args, '--version', '1.2.3\r\nbuild 9']).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).version, '1.2.3 build 9');
});

test('keeps explicit build-env and rejects unknown build-env', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-meta-'));
  const { args, out } = baseArgs(tmp);
  const ok = run([...args, '--build-env', 'test']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).buildEnv, 'test');

  const bad = run([...args, '--build-env', 'uat']);
  assert.notEqual(bad.status, 0);
});

test('fails when required args or files are missing', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-meta-'));
  const { args } = baseArgs(tmp);
  const noProject = args.filter((a, i) => {
    if (a === '--project') return false;
    if (i > 0 && args[i - 1] === '--project') return false;
    return true;
  });
  assert.notEqual(run(noProject).status, 0);

  const idx = args.indexOf('--artifact');
  const missingArtifact = args.slice();
  missingArtifact[idx + 1] = path.join(tmp, 'does-not-exist.tar.gz');
  assert.notEqual(run(missingArtifact).status, 0);

  assert.notEqual(run([...args.slice(0, 4), '--build', 'abc']).status, 0);
});

test('refuses values that would reach a path or a script name unchecked', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-meta-'));
  const { args } = baseArgs(tmp);
  const swap = (flag, value) => args.map((a, i) => (i > 0 && args[i - 1] === flag ? value : a));
  assert.notEqual(run(swap('--project', 'Demo')).status, 0);
  assert.notEqual(run(swap('--component', '../x')).status, 0);
  assert.notEqual(run(swap('--app-type', '../../etc/passwd')).status, 0);
  // HEAD is a moving target: the recorded revision must be the number actually checked out.
  assert.notEqual(run(swap('--svn-revision', 'HEAD')).status, 0);
});

test('hashes a multi-megabyte artifact correctly', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-meta-'));
  const artifact = path.join(tmp, 'image.tar.gz');
  const size = 6 * 1024 * 1024 + 12345;
  const buf = Buffer.allocUnsafe(size);
  for (let i = 0; i < size; i += 1) buf[i] = (i * 2654435761 + 12345) >>> 24;
  fs.writeFileSync(artifact, buf);
  const { args, bundle, out } = baseArgs(tmp);
  const res = run(args.map((a, i) => (i > 0 && args[i - 1] === '--artifact' ? artifact : a)));
  assert.equal(res.status, 0, res.stderr);
  const obj = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(obj.artifact, 'image.tar.gz');
  assert.equal(obj.sha256, crypto.createHash('sha256').update(buf).digest('hex'));
  assert.equal(obj.deployBundleSha256, sha256(bundle));
});
