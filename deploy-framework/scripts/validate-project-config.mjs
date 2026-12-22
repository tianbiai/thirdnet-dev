#!/usr/bin/env node
// Validates a project's deploy/project.json before anything is built or deployed.
// Usage: node validate-project-config.mjs <project.json>   (prints "ok" and exits 0 when valid)
import fs from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('用法: node validate-project-config.mjs <project.json>');
  process.exit(1);
}

function fail(message) {
  console.error(`project.json 无效: ${message}`);
  process.exit(1);
}

let cfg;
try {
  cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (err) {
  fail(`无法读取或解析 JSON: ${err.message}`);
}

const APP_TYPES = ['linux-docker', 'linux-static', 'linux-systemd', 'windows-iis', 'windows-service', 'miniapp-wechat'];
// project / component reach the target as directory parts and form the Compose project name.
const NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;
// A file name that is joined to a directory: no path separators, no traversal.
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// The Bash target scripts read these keys by flat name and take the first match in the file, so
// each of them must occur exactly once anywhere in the document.
const FLAT_KEYS = [
  'project', 'component', 'appType', 'keepReleases',
  'url', 'command', 'timeoutSeconds', 'intervalSeconds',
  'service', 'composeFile', 'imageRepository', 'artifactKind', 'dockerfile',
  'unit', 'appPool', 'serviceName',
];

function matches(re, value) {
  return typeof value === 'string' && re.test(value);
}

function expectMatch(obj, key, re, label) {
  if (!matches(re, obj?.[key])) fail(`${label} 不符合要求: '${obj?.[key]}'`);
}

function requireNonNegativeInt(obj, key, label = key) {
  if (!obj || !Number.isInteger(obj[key]) || obj[key] < 0) fail(`${label} 必须是非负整数`);
}

if (!matches(NAME_RE, cfg.project)) fail(`project 只能是小写字母、数字、'_'、'-'，并以字母或数字开头: '${cfg.project}'`);
if (!matches(NAME_RE, cfg.component)) fail(`component 只能是小写字母、数字、'_'、'-'，并以字母或数字开头: '${cfg.component}'`);
if (!APP_TYPES.includes(cfg.appType)) fail(`appType 不受支持: ${cfg.appType}`);
if (!matches(/^\d{4}\.\d{2}\.\d+$/, cfg.frameworkVersion)) fail('frameworkVersion 必须形如 YYYY.MM.N');

// 小程序（miniapp-wechat）没有目标机：没有版本目录、没有健康检查，“发布”是上传到微信平台。
const isMiniApp = cfg.appType === 'miniapp-wechat';

if (!isMiniApp || cfg.keepReleases !== undefined) {
  if (!Number.isInteger(cfg.keepReleases) || cfg.keepReleases < 1) fail('keepReleases 必须是正整数');
}

if (!isMiniApp || cfg.healthcheck !== undefined) {
  if (!cfg.healthcheck || typeof cfg.healthcheck !== 'object') fail('缺少 healthcheck 对象');
  if (!cfg.healthcheck.url && !cfg.healthcheck.command) fail('healthcheck.url 与 healthcheck.command 至少一个非空');
  requireNonNegativeInt(cfg.healthcheck, 'timeoutSeconds', 'healthcheck.timeoutSeconds');
  requireNonNegativeInt(cfg.healthcheck, 'intervalSeconds', 'healthcheck.intervalSeconds');
}

if (cfg.frontendConfigMode !== undefined && cfg.frontendConfigMode !== null) {
  if (cfg.frontendConfigMode !== 'build-time' && cfg.frontendConfigMode !== 'runtime') {
    fail('frontendConfigMode 只能是 build-time 或 runtime');
  }
}

if (isMiniApp) {
  const m = cfg.miniapp;
  if (!m || typeof m !== 'object') fail('miniapp-wechat 需要 miniapp 对象（至少含 appid）');
  expectMatch(m, 'appid', /^wx[0-9a-f]{16}$/, 'miniapp.appid（wx 开头，共 18 位）');
  // 上传密钥是 Jenkins 的机密文件凭据；不写时默认 miniapp-upload-<project>-<component>。
  if (m.credentialId !== undefined && m.credentialId !== null) {
    expectMatch(m, 'credentialId', /^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'miniapp.credentialId');
  }
  // ci 机器人编号：每个编号对应后台“开发版本”列表里的一个上传身份；不写时 test 用 2、prod 用 1。
  if (m.robots !== undefined && m.robots !== null) {
    if (!m.robots || typeof m.robots !== 'object') fail('miniapp.robots 必须是对象，如 {"test": 2, "prod": 1}');
    for (const env of ['test', 'prod']) {
      const robot = m.robots[env];
      if (robot === undefined) continue;
      if (!Number.isInteger(robot) || robot < 1 || robot > 30) fail(`miniapp.robots.${env} 必须是 1~30 的整数`);
    }
  }
  // 制品根目录不是小程序目录时，用它指出 project.config.json 所在的相对目录。
  if (m.projectPath !== undefined && m.projectPath !== null) {
    const p = String(m.projectPath);
    if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split(/[\\/]/).some((s) => !s || s === '.' || s === '..')) {
      fail(`miniapp.projectPath 必须是制品内的相对目录：'${p}'`);
    }
  }
  if (m.setting !== undefined && m.setting !== null) {
    const allowed = ['es6', 'es7', 'minifyJS', 'minifyWXML', 'minifyWXSS', 'minify', 'codeProtect', 'autoPrefixWXSS'];
    if (!m.setting || typeof m.setting !== 'object') fail('miniapp.setting 必须是对象');
    for (const [key, value] of Object.entries(m.setting)) {
      if (!allowed.includes(key)) fail(`miniapp.setting 不支持 ${key}（可选：${allowed.join(' / ')}）`);
      if (typeof value !== 'boolean') fail(`miniapp.setting.${key} 必须是 true 或 false`);
    }
  }
}

switch (cfg.appType) {
  case 'linux-docker': {
    const d = cfg.docker;
    if (!d || typeof d !== 'object') fail('linux-docker 需要 docker 对象');
    expectMatch(d, 'service', /^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'docker.service');
    expectMatch(d, 'composeFile', FILE_NAME_RE, 'docker.composeFile（只能是文件名，不能带路径）');
    expectMatch(d, 'imageRepository', /^[a-z0-9][A-Za-z0-9._/:-]*$/, 'docker.imageRepository');
    if (d.artifactKind !== 'image-tar' && d.artifactKind !== 'app-tar') {
      fail('docker.artifactKind 只能是 image-tar 或 app-tar');
    }
    if (d.artifactKind === 'app-tar') expectMatch(d, 'dockerfile', FILE_NAME_RE, 'docker.dockerfile（app-tar 必填，只能是文件名）');
    break;
  }
  case 'linux-systemd': {
    if (!cfg.systemd || typeof cfg.systemd !== 'object') fail('linux-systemd 需要 systemd 对象');
    expectMatch(cfg.systemd, 'unit', /^[A-Za-z0-9][A-Za-z0-9._@:-]*\.service$/, 'systemd.unit');
    break;
  }
  case 'windows-iis': {
    if (!cfg.windows || typeof cfg.windows !== 'object') fail('windows-iis 需要 windows 对象');
    expectMatch(cfg.windows, 'appPool', /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/, 'windows.appPool');
    break;
  }
  case 'windows-service': {
    if (!cfg.windows || typeof cfg.windows !== 'object') fail('windows-service 需要 windows 对象');
    expectMatch(cfg.windows, 'serviceName', /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/, 'windows.serviceName');
    break;
  }
  default:
    break;
}

const occurrences = new Map();
function walk(node) {
  if (Array.isArray(node)) {
    node.forEach(walk);
    return;
  }
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      occurrences.set(key, (occurrences.get(key) || 0) + 1);
      walk(value);
    }
  }
}
walk(cfg);
for (const key of FLAT_KEYS) {
  const count = occurrences.get(key) || 0;
  if (count > 1) {
    fail(`键 "${key}" 在文件中出现了 ${count} 次；目标侧脚本按扁平键名取第一个匹配，所以这些键在文件内必须唯一（换个键名存放其他数据）`);
  }
}

console.log('ok');
