#!/usr/bin/env node
// Uploads a built mini-program (appType miniapp-wechat) to WeChat as a development version, through
// the official miniprogram-ci package. Runs on a Jenkins build node inside upload.Jenkinsfile: the
// upload key is a Jenkins secret-file credential bound to a temporary file, and its content never
// reaches this process's output.
//
// Usage:
//   node miniapp-upload.mjs --project-dir <解开的制品目录（project.config.json 所在处）> \
//     --project-json <部署包里的 project.json> --key-file <上传密钥文件> \
//     --env test|prod --build <构建号> [--version <版本号>] [--desc <备注>] [--out <结果文件>]
//
// miniprogram-ci 的安装位置：先看 MINIPROGRAM_CI_HOME（其 node_modules 里有 miniprogram-ci 的目录），
// 再按 Node 的常规规则解析，最后找全局安装目录（npm root -g）。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const APPID_RE = /^wx[0-9a-f]{16}$/;
const CREDENTIAL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const UPLOAD_TIMEOUT_MS = 10 * 60 * 1000;

function fail(message) {
  console.error(`[miniapp-upload][ERROR] ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) fail(`无法识别的参数: ${arg}`);
    const key = arg.slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) fail(`参数 --${key} 缺少值`);
    result[key] = value;
    i += 1;
  }
  return result;
}

function requireArg(args, name) {
  if (args[name] === undefined || args[name] === '') fail(`缺少必填参数 --${name}`);
  return args[name];
}

// One line of printable text: these values end up in the WeChat version list and in Jenkins.
function oneLine(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
}

function isRelativeDir(value) {
  const p = String(value);
  return p !== '' && !p.startsWith('/') && !/^[A-Za-z]:/.test(p) && !p.split(/[\\/]/).some((s) => !s || s === '.' || s === '..');
}

// Where miniprogram-ci is looked up, in order.
function candidateBases() {
  const bases = [];
  if (process.env.MINIPROGRAM_CI_HOME) bases.push(path.join(path.resolve(process.env.MINIPROGRAM_CI_HOME), 'package.json'));
  bases.push(SELF);
  let globalRoot = '';
  try {
    globalRoot = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['root', '-g'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: process.platform === 'win32', timeout: 20000,
    }).stdout.trim();
  } catch {
    globalRoot = '';
  }
  if (globalRoot) bases.push(path.join(globalRoot, 'package.json'));
  return bases;
}

export function loadCi() {
  for (const base of candidateBases()) {
    try {
      return createRequire(base)('miniprogram-ci');
    } catch {
      // try the next location
    }
  }
  fail('构建节点上没有安装 miniprogram-ci：请在该节点执行 npm install -g miniprogram-ci，或用 Jenkins 全局变量 MINIPROGRAM_CI_HOME 指出装有它的目录');
  return undefined;
}

export function uploadOptions(cfg, args) {
  if (!cfg || cfg.appType !== 'miniapp-wechat') fail(`project.json 的 appType 必须是 miniapp-wechat（现在是 ${cfg && cfg.appType}）`);
  const miniapp = cfg.miniapp;
  if (!miniapp || !APPID_RE.test(String(miniapp.appid))) fail('project.json 的 miniapp.appid 不合法（wx 开头，共 18 位）');
  const env = args['env'];
  if (!['test', 'prod'].includes(env)) fail('--env 只能是 test 或 prod');
  const robots = miniapp.robots && typeof miniapp.robots === 'object' ? miniapp.robots : {};
  const robot = robots[env] === undefined || robots[env] === null ? (env === 'prod' ? 1 : 2) : Number(robots[env]);
  if (!Number.isInteger(robot) || robot < 1 || robot > 30) fail(`miniapp.robots.${env} 必须是 1~30 的整数`);
  let setting;
  if (miniapp.setting && typeof miniapp.setting === 'object') {
    setting = {};
    for (const key of ['es6', 'es7', 'minifyJS', 'minifyWXML', 'minifyWXSS', 'minify', 'codeProtect', 'autoPrefixWXSS']) {
      if (typeof miniapp.setting[key] === 'boolean') setting[key] = miniapp.setting[key];
    }
  }
  return {
    appid: String(miniapp.appid),
    credentialId: miniapp.credentialId ? String(miniapp.credentialId) : '',
    robot,
    version: oneLine(args.version, 64) || `build-${requireArg(args, 'build')}`,
    desc: oneLine(args.desc, 200),
    projectDir: miniapp.projectPath ? path.join(args['project-dir'], miniapp.projectPath) : args['project-dir'],
    setting,
  };
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超过 ${Math.round(ms / 60000)} 分钟未完成`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const projectDir = path.resolve(requireArg(args, 'project-dir'));
  const projectJson = requireArg(args, 'project-json');
  const keyFile = path.resolve(requireArg(args, 'key-file'));
  requireArg(args, 'env');
  const cfg = JSON.parse(fs.readFileSync(projectJson, 'utf8'));
  const options = uploadOptions(cfg, args);

  if (!fs.existsSync(path.join(options.projectDir, 'project.config.json'))) {
    fail(`制品目录里没有 project.config.json（${options.projectDir}）；小程序目录不在制品根目录时，用 project.json 的 miniapp.projectPath 指出`);
  }
  let stat;
  try {
    stat = fs.statSync(keyFile);
  } catch {
    fail('上传密钥文件不存在：上传密钥要作为 Jenkins 的“机密文件”凭据保存（默认 ID：miniapp-upload-<project>-<component>）');
  }
  if (!stat.isFile() || stat.size === 0) fail('上传密钥文件是空的：请重新在小程序后台生成上传密钥并更新 Jenkins 凭据');
  // 只为了在出错时把它从错误信息里抹掉；绝不输出。
  const keyText = fs.readFileSync(keyFile, 'utf8').trim();
  const scrub = (text) => (keyText ? String(text).split(keyText).join('<redacted>') : String(text));

  const ci = loadCi();
  let result;
  try {
    const project = new ci.Project({
      appid: options.appid,
      type: 'miniProgram',
      projectPath: options.projectDir,
      privateKeyPath: keyFile,
      ignores: ['node_modules/**/*'],
    });
    result = await withTimeout(
      ci.upload({ project, version: options.version, desc: options.desc, robot: options.robot, ...(options.setting ? { setting: options.setting } : {}) }),
      UPLOAD_TIMEOUT_MS,
      '小程序上传',
    );
  } catch (err) {
    const message = scrub(err && err.message ? err.message : err).slice(0, 600);
    fail(`小程序上传失败（appid ${options.appid}，机器人 ${options.robot}）：${message}`);
  }

  const packages = Array.isArray(result && result.subPackageInfo)
    ? result.subPackageInfo.map((p) => ({ name: String(p && p.name), size: Number(p && p.size) }))
    : [];
  const summary = {
    ok: true, appid: options.appid, robot: options.robot, version: options.version, desc: options.desc,
    packages, credentialId: options.credentialId,
  };
  if (args.out) {
    fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
    fs.writeFileSync(args.out, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  }
  console.log(`uploaded appid=${options.appid} robot=${options.robot} version=${options.version} packages=${packages.length}`);
}

main().catch((err) => fail(err && err.message ? err.message : err));
