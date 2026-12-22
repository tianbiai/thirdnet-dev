#!/usr/bin/env node
// Writes release-<build>.json: the immutable record of one build (what it is, where it came
// from, and the hashes of what it produced). Values are validated here because they later reach
// paths and script names on deployment targets.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRAMEWORK_DIR = path.resolve(__dirname, '..');
const APP_TYPES = new Set(['linux-docker', 'linux-static', 'linux-systemd', 'windows-iis', 'windows-service', 'miniapp-wechat']);
// Windows 目标只认 zip；Linux 目标与小程序上传只认 tar（目标侧适配器用 tar -xzf 解包）。
// 在这里拦住，比等到目标机解包失败再回滚要便宜得多。
function expectedExtensions(appType) {
  return appType.startsWith('windows-') ? ['.zip'] : ['.tar.gz', '.tar'];
}
const NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;

function fail(message) {
  console.error(`[release-meta][ERROR] ${message}`);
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

// Streamed: image archives can be hundreds of megabytes and must not be held in memory whole.
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

function readDefaultFrameworkVersion() {
  const file = path.join(FRAMEWORK_DIR, 'VERSION');
  if (!fs.existsSync(file)) fail(`找不到框架版本文件: ${file}`);
  return fs.readFileSync(file, 'utf8').trim();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const project = requireArg(args, 'project');
  const component = requireArg(args, 'component');
  const appType = requireArg(args, 'app-type');
  const buildRaw = requireArg(args, 'build');
  const branch = requireArg(args, 'branch');
  const svnRevision = requireArg(args, 'svn-revision');
  const artifact = requireArg(args, 'artifact');
  const deployBundle = requireArg(args, 'deploy-bundle');
  const out = requireArg(args, 'out');

  if (!NAME_RE.test(project)) fail(`--project 只能是小写字母、数字、'_'、'-'，并以字母或数字开头: ${project}`);
  if (!NAME_RE.test(component)) fail(`--component 只能是小写字母、数字、'_'、'-'，并以字母或数字开头: ${component}`);
  if (!APP_TYPES.has(appType)) fail(`--app-type 不受支持: ${appType}`);
  if (!/^[1-9][0-9]*$/.test(buildRaw)) fail(`--build 必须是正整数: ${buildRaw}`);
  const build = Number(buildRaw);
  if (!/^[0-9]+$/.test(svnRevision)) fail(`--svn-revision 必须是实际检出的修订号（数字），不能是 HEAD: ${svnRevision}`);

  const buildEnv = args['build-env'] === undefined || args['build-env'] === '' ? null : args['build-env'];
  if (buildEnv !== null && buildEnv !== 'test' && buildEnv !== 'prod') {
    fail(`--build-env 只能是 test 或 prod: ${buildEnv}`);
  }

  if (!fs.existsSync(artifact) || !fs.statSync(artifact).isFile()) fail(`制品文件不存在: ${artifact}`);
  if (!fs.existsSync(deployBundle) || !fs.statSync(deployBundle).isFile()) fail(`部署包不存在: ${deployBundle}`);
  const extensions = expectedExtensions(appType);
  for (const [label, file] of [['制品', artifact], ['部署包', deployBundle]]) {
    if (!extensions.some((ext) => file.endsWith(ext))) {
      fail(`${label} ${path.basename(file)} 的扩展名应是 ${extensions.join(' 或 ')}（appType ${appType}）`);
    }
  }
  // 版本号会显示在小程序后台的版本列表里：只留一行可打印文本。
  const versionRaw = args.version === undefined ? '' : String(args.version);
  const version = versionRaw.trim() === '' ? null : versionRaw.replace(/[\r\n]+/g, ' ').trim();

  const frameworkVersion = args['framework-version'] || readDefaultFrameworkVersion();
  if (!/^\d{4}\.\d{2}\.\d+$/.test(frameworkVersion)) fail(`框架版本必须形如 YYYY.MM.N: ${frameworkVersion}`);
  const remark = args.remark ?? '';

  const meta = {
    schemaVersion: 1,
    project,
    component,
    appType,
    build,
    branch,
    svnRevision,
    buildEnv,
    remark,
    version,
    frameworkVersion,
    builtAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    job: args.job || `${process.env.JOB_NAME || `${project}-${component}-build`}/${build}`,
    artifact: path.basename(artifact),
    sha256: await sha256File(artifact),
    deployBundle: path.basename(deployBundle),
    deployBundleSha256: await sha256File(deployBundle),
  };

  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  const tmp = `${out}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, out);
  console.log(`wrote ${out}`);
}

main().catch((err) => fail(err.message));
