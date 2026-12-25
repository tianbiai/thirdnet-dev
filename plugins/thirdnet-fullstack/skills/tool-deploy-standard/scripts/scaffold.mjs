#!/usr/bin/env node
// tool-deploy-standard：把框架（版本见技能目录 VERSION）的项目模板落到项目里（ci/Jenkinsfile、deploy/、config/README.md、
// ci/release-manifest.json、deploy/ops-onboarding.md）。只替换 Jenkinsfile 的 5 个环境值、BRANCH 参数默认值与构建节点标签；
// 不连 Jenkins、不连 SVN、不碰目标机。
//
// 用法：
//   node scaffold.mjs --project demo --component site --app-type linux-static \
//     --project-svn-url svn://host/repo/demo --framework-svn-url svn://host/repo/deploy-framework \
//     [--repo-layout trunk|sibling] [--default-branch /trunk] [--svn-credentials-id svn-readonly] \
//     [--pipeline-svn-url <框架 SVN 上部署/回滚 Pipeline 所在路径>] \
//     [--component-dir ''] [--build-commands "<命令>"] [--build-label build] \
//     [--healthcheck-url <url>] [--healthcheck-command <cmd>] [--frontend-config-mode null|build-time|runtime] \
//     [--keep-releases 10] [--framework-version 2026.12.3] [--project-dir .] [--manifest-only] [--force]
//   小程序（--app-type miniapp-wechat）：--appid <wx…> [--credential-id <id>] [--robots-test 2] [--robots-prod 1] [--project-path <制品内目录>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.1.0';
const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 技能副本对应的框架版本：新项目默认钉这个版本（技能 assets 是它的逐字节副本，见 framework-sync.test.mjs）
export const FRAMEWORK_VERSION = fs.readFileSync(path.join(SKILL_DIR, 'VERSION'), 'utf8').trim();
const NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;
export const APP_TYPES = ['linux-docker', 'linux-static', 'linux-systemd', 'windows-iis', 'windows-service', 'miniapp-wechat'];
// 小程序没有目标机：发布是上传到微信平台的开发版本，Job 只有构建和上传两个
export const MINIAPP = 'miniapp-wechat';
export const jobKindsFor = appType => (appType === MINIAPP ? ['build', 'upload'] : ['build', 'deploy', 'rollback']);
const APPID_RE = /^wx[0-9a-f]{16}$/;
const CREDENTIAL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const FRONT_MODES = [null, 'build-time', 'runtime'];

export class ScaffoldError extends Error {}

function parseArgv(argv) {
  const opts = {};
  const valueFlags = new Set([
    'project', 'component', 'app-type', 'framework-version', 'project-svn-url', 'framework-svn-url', 'pipeline-svn-url',
    'repo-layout', 'default-branch', 'svn-credentials-id', 'component-dir', 'build-commands',
    'build-label', 'healthcheck-url', 'healthcheck-command', 'frontend-config-mode',
    'keep-releases', 'project-dir', 'docker-service', 'compose-file', 'image-repository', 'artifact-kind', 'dockerfile',
    'appid', 'credential-id', 'robots-test', 'robots-prod', 'project-path',
  ]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (valueFlags.has(key)) {
        if (i + 1 >= argv.length) throw new ScaffoldError(`--${key} 缺少取值`);
        opts[key] = argv[++i];
      } else opts[key] = true;
    } else throw new ScaffoldError(`不认识的参数：${a}`);
  }
  return opts;
}

const groovyEscape = s => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export function validateComponentDir(dir) {
  const d = String(dir ?? '').trim().replace(/\/+$/, '');
  if (!d) return '';
  if (d.startsWith('/') || /^[A-Za-z]:/.test(d) || d.split('/').some(s => !s || s === '.' || s === '..')) {
    throw new ScaffoldError(`COMPONENT_DIR 必须是检出根下的相对目录：'${dir}'`);
  }
  return d;
}

// SVN 分支路径：以 / 开头的相对版本库路径（如 /trunk、/branches/release-20261222、/<Project>），不能带引号或换行
export function validateDefaultBranch(value) {
  const v = String(value ?? '').trim();
  if (!/^\/[^'\r\n]+$/.test(v) || v.split('/').some(s => s === '..')) {
    throw new ScaffoldError(`默认分支必须是以 / 开头的 SVN 路径（如 /trunk 或 /branches/release）：'${value}'`);
  }
  return v;
}

export function fillJenkinsfile(template, values, buildLabel) {
  let text = String(template).replace(/\r\n/g, '\n');
  for (const key of ['PROJECT_SVN_URL', 'FRAMEWORK_SVN_URL', 'SVN_CREDENTIALS_ID', 'PROJECT_BUILD_COMMANDS', 'COMPONENT_DIR']) {
    const re = new RegExp(`^(\\s*${key} = )'[^']*'(\\s*)$`, 'm');
    if (!re.test(text)) throw new ScaffoldError(`Jenkinsfile 模板缺少 environment.${key}`);
    const value = String(values[key] ?? '');
    if (/[\r\n]/.test(value)) throw new ScaffoldError(`${key} 不能包含换行`);
    text = text.replace(re, `$1'${groovyEscape(value)}'$2`);
  }
  // BRANCH 参数的默认值按项目布局填写：Pipeline 头部的 parameters 声明在 Job 第一次运行后会覆盖 Jenkins 里预填的默认值，
  // 所以模板里的 /trunk 必须在这里换成项目自己的默认分支（没给时保留模板原值）。
  const branchRe = /^(\s*string\(name: 'BRANCH', defaultValue: ')((?:\\.|[^'\\])*)('\s*,\s*description:)/m;
  if (!branchRe.test(text)) throw new ScaffoldError('Jenkinsfile 模板缺少 BRANCH 参数');
  if (values.BRANCH_DEFAULT !== undefined) {
    text = text.replace(branchRe, (_m, pre, _old, post) => `${pre}${groovyEscape(validateDefaultBranch(values.BRANCH_DEFAULT))}${post}`);
  }
  if (buildLabel) {
    if (!/^[A-Za-z0-9._-]+$/.test(buildLabel)) throw new ScaffoldError(`构建节点标签不合法：'${buildLabel}'`);
    if (!/agent \{ label 'build' \}/.test(text)) throw new ScaffoldError('Jenkinsfile 模板缺少 agent { label \'build\' }');
    text = text.replace(/agent \{ label 'build' \}/, `agent { label '${buildLabel}' }`);
  }
  return text;
}

export function buildProjectJson(opts) {
  const project = String(opts.project ?? '');
  const component = String(opts.component ?? '');
  if (!NAME_RE.test(project)) throw new ScaffoldError(`project 只能是小写字母、数字、_、-，并以字母或数字开头：'${project}'`);
  if (!NAME_RE.test(component)) throw new ScaffoldError(`component 只能是小写字母、数字、_、-，并以字母或数字开头：'${component}'`);
  const appType = String(opts['app-type'] ?? '');
  if (!APP_TYPES.includes(appType)) throw new ScaffoldError(`appType 必须是 ${APP_TYPES.join(' / ')} 之一：'${appType}'`);
  const frameworkVersion = String(opts['framework-version'] || FRAMEWORK_VERSION);
  if (!/^\d{4}\.\d{2}\.\d+/.test(frameworkVersion)) throw new ScaffoldError(`frameworkVersion 不合法：'${frameworkVersion}'`);
  let mode = opts['frontend-config-mode'];
  if (mode === undefined) mode = null;
  if (mode === 'null') mode = null;
  if (!FRONT_MODES.includes(mode)) throw new ScaffoldError(`frontendConfigMode 只能是 null / build-time / runtime：'${opts['frontend-config-mode']}'`);
  if (appType === MINIAPP) {
    // 小程序没有目标机：没有版本保留数、没有健康检查；“发布”是用上传密钥把制品传成微信的开发版本
    const appid = String(opts.appid ?? '');
    if (!APPID_RE.test(appid)) throw new ScaffoldError(`小程序 appid 必须是 wx 开头、共 18 位：'${appid}'`);
    const miniapp = { appid };
    if (opts['credential-id']) {
      if (!CREDENTIAL_ID_RE.test(String(opts['credential-id']))) throw new ScaffoldError(`credential-id 不合法：'${opts['credential-id']}'`);
      miniapp.credentialId = String(opts['credential-id']);
    }
    const robots = {};
    for (const env of ['test', 'prod']) {
      const raw = opts[`robots-${env}`];
      if (raw === undefined) continue;
      const robot = Number(raw);
      if (!Number.isInteger(robot) || robot < 1 || robot > 30) throw new ScaffoldError(`robots-${env} 必须是 1~30 的整数：'${raw}'`);
      robots[env] = robot;
    }
    if (Object.keys(robots).length) miniapp.robots = robots;
    if (opts['project-path']) {
      const p = String(opts['project-path']);
      if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split(/[\\/]/).some(s => !s || s === '.' || s === '..')) {
        throw new ScaffoldError(`project-path 必须是制品内的相对目录：'${p}'`);
      }
      miniapp.projectPath = p;
    }
    return { project, component, appType, frameworkVersion, frontendConfigMode: mode, miniapp };
  }
  const keep = Number(opts['keep-releases'] || 10);
  if (!Number.isInteger(keep) || keep < 1) throw new ScaffoldError(`keepReleases 必须是正整数：'${opts['keep-releases']}'`);
  const url = String(opts['healthcheck-url'] ?? '').trim();
  const command = String(opts['healthcheck-command'] ?? (url ? '' : 'exit 0')).trim();
  if (!url && !command) throw new ScaffoldError('healthcheck 的 url 与 command 至少一个非空');
  const hc = { url, command, timeoutSeconds: 120, intervalSeconds: 5 };
  const obj = {
    project, component, appType, frameworkVersion, keepReleases: keep,
    frontendConfigMode: mode, healthcheck: hc,
  };
  if (appType === 'linux-docker') {
    const artifactKind = String(opts['artifact-kind'] || 'image-tar');
    if (!['image-tar', 'app-tar'].includes(artifactKind)) throw new ScaffoldError(`docker.artifactKind 只能是 image-tar / app-tar：'${artifactKind}'`);
    obj.docker = {
      service: String(opts['docker-service'] || component),
      composeFile: String(opts['compose-file'] || 'docker-compose.yml'),
      imageRepository: String(opts['image-repository'] || `${project}-${component}`),
      artifactKind,
    };
    if (artifactKind === 'app-tar') obj.docker.dockerfile = String(opts.dockerfile || 'Dockerfile');
  } else if (appType === 'linux-systemd') {
    obj.systemd = { unit: `${project}-${component}.service` };
  } else if (appType === 'windows-iis') {
    obj.windows = { appPool: `${project}-${component}` };
  } else if (appType === 'windows-service') {
    obj.windows = { serviceName: `${project}-${component}` };
  }
  // 保持与模板一致的字段顺序：project/component/appType/frameworkVersion/keepReleases/frontendConfigMode/healthcheck/类型字段
  return obj;
}

// 健康检查还是脚手架的默认值（没给 --healthcheck-url / --healthcheck-command 时写入 exit 0，永远通过）：
// 测试环境可以先用，发正式前必须换成真实检查，scaffold 与 check-onboarding 都会提示
export function isDefaultHealthcheck(cfg) {
  const hc = cfg && cfg.healthcheck;
  if (!hc || typeof hc !== 'object') return false;
  return !String(hc.url || '').trim() && /^\s*exit\s+0\s*;?\s*$/.test(String(hc.command || ''));
}

function writeFileReport(file, content, { force = false, projectDir = '.' } = {}) {
  const rel = path.relative(projectDir, file).replace(/\\/g, '/');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) {
    const old = fs.readFileSync(file, 'utf8');
    if (old === content) return { rel, action: 'unchanged' };
    if (!force) return { rel, action: 'skipped-existing' };
    fs.writeFileSync(file, content, 'utf8');
    return { rel, action: 'overwritten' };
  }
  fs.writeFileSync(file, content, 'utf8');
  return { rel, action: 'created' };
}

export function upsertManifest(existing, data) {
  const base = existing && typeof existing === 'object' ? { ...existing } : { schemaVersion: 1, components: [] };
  if (base.schemaVersion === undefined) base.schemaVersion = 1;
  if (!Array.isArray(base.components)) base.components = [];
  base.project = data.project;
  base.repoLayout = data.repoLayout;
  base.projectSvnUrl = data.projectSvnUrl;
  base.frameworkSvnUrl = data.frameworkSvnUrl;
  // 部署/回滚 Job 从框架 SVN 读 Pipeline 脚本：框架仓库是 trunk + tags 布局时指向 trunk；没给就沿用已有值
  if (data.pipelineSvnUrl !== undefined) base.pipelineSvnUrl = data.pipelineSvnUrl;
  base.svnCredentialsId = data.svnCredentialsId;
  base.defaultBranch = data.defaultBranch;
  // Job 形态随组件类型：普通组件 build / deploy / rollback，小程序 build / upload
  const entry = {
    component: data.component,
    componentDir: data.componentDir,
    buildJenkinsfile: data.buildJenkinsfile,
    appType: data.appType,
    jobs: Object.fromEntries(jobKindsFor(data.appType).map(kind => [kind, `${data.project}-${data.component}-${kind}`])),
  };
  const idx = base.components.findIndex(c => c && c.component === data.component);
  if (idx >= 0) base.components[idx] = entry; else base.components.push(entry);
  return base;
}

// 小程序没有目标机、Agent 与回滚 Job，运维清单与普通组件差得多：模板里用 {{#MINIAPP}}…{{/MINIAPP}} 与
// {{#NOT_MINIAPP}}…{{/NOT_MINIAPP}} 标出两套段落，按 appType 留一套、删一套（标记所在的行一起删）。
function applyVariantBlocks(text, isMiniApp) {
  const keep = isMiniApp ? 'MINIAPP' : 'NOT_MINIAPP';
  const drop = isMiniApp ? 'NOT_MINIAPP' : 'MINIAPP';
  const block = (name) => new RegExp(`^[ \\t]*\\{\\{#${name}\\}\\}\\n([\\s\\S]*?)\\{\\{/${name}\\}\\}[ \\t]*\\n`, 'gm');
  // 先删掉不要的那一套（连同标记行），再去掉留下的那一套的标记行
  return text.replace(block(drop), '').replace(block(keep), '$1').replace(/\n{3,}/g, '\n\n');
}

export function renderOpsOnboarding(template, data) {
  const map = {
    PROJECT: data.project, COMPONENT: data.component, APP_TYPE: data.appType,
    FRAMEWORK_VERSION: data.frameworkVersion, PROJECT_SVN_URL: data.projectSvnUrl,
    FRAMEWORK_SVN_URL: data.frameworkSvnUrl, PIPELINE_SVN_URL: data.pipelineSvnUrl, DEFAULT_BRANCH: data.defaultBranch,
    REPO_LAYOUT: data.repoLayout, BUILD_JENKINSFILE: data.buildJenkinsfile,
  };
  const text = String(template).replace(/\r\n/g, '\n').replace(/\{\{([A-Z_]+)\}\}/g, (m, key) => key in map ? String(map[key]) : m);
  return applyVariantBlocks(text, data.appType === MINIAPP);
}

export function scaffold(opts) {
  const projectDir = path.resolve(opts['project-dir'] || '.');
  const project = String(opts.project ?? '');
  const component = String(opts.component ?? '');
  if (!NAME_RE.test(project)) throw new ScaffoldError(`project 只能是小写字母、数字、_、-，并以字母或数字开头：'${project}'`);
  if (!NAME_RE.test(component)) throw new ScaffoldError(`component 只能是小写字母、数字、_、-，并以字母或数字开头：'${component}'`);
  const appType = String(opts['app-type'] ?? '');
  if (!APP_TYPES.includes(appType)) throw new ScaffoldError(`appType 必须是 ${APP_TYPES.join(' / ')} 之一：'${appType}'`);
  const repoLayout = String(opts['repo-layout'] || 'trunk');
  if (!['trunk', 'sibling'].includes(repoLayout)) throw new ScaffoldError(`repoLayout 只能是 trunk / sibling：'${repoLayout}'`);
  const componentDir = validateComponentDir(opts['component-dir'] ?? '');
  const frameworkVersion = String(opts['framework-version'] || FRAMEWORK_VERSION);
  const projectSvnUrl = String(opts['project-svn-url'] || 'REPLACE_ME');
  const frameworkSvnUrl = String(opts['framework-svn-url'] || 'REPLACE_ME');
  // 框架按「trunk + tags/<版本>」发布：构建按标签检出框架脚本，部署/回滚 Pipeline 每次读主干上的当前版本
  const pipelineSvnUrl = opts['pipeline-svn-url'] !== undefined
    ? String(opts['pipeline-svn-url'])
    : (frameworkSvnUrl === 'REPLACE_ME' ? 'REPLACE_ME' : frameworkSvnUrl.replace(/\/+$/, '') + '/trunk');
  const svnCredentialsId = String(opts['svn-credentials-id'] || 'svn-readonly');
  const defaultBranch = validateDefaultBranch(opts['default-branch'] || '/trunk');
  const buildLabel = opts['build-label'] ? String(opts['build-label']) : '';
  const buildCommands = opts['build-commands'] !== undefined ? String(opts['build-commands']) : 'REPLACE_ME';
  const buildJenkinsfile = componentDir ? `ci/Jenkinsfile.${component}` : 'ci/Jenkinsfile';

  const data = {
    project, component, appType, frameworkVersion, repoLayout, projectSvnUrl, frameworkSvnUrl, pipelineSvnUrl,
    svnCredentialsId, defaultBranch, componentDir, buildJenkinsfile,
  };
  const results = [];

  const manifestFile = path.join(projectDir, 'ci', 'release-manifest.json');
  let existingManifest = null;
  if (fs.existsSync(manifestFile)) {
    try { existingManifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); }
    catch (e) { throw new ScaffoldError(`已有 ci/release-manifest.json 不是合法 JSON：${e.message}`); }
    if (existingManifest.project && existingManifest.project !== project) throw new ScaffoldError(`已有 manifest 的项目是 ${existingManifest.project}，与 --project ${project} 不一致`);
  }
  const manifest = upsertManifest(existingManifest, data);
  // manifest 是合并写（同一项目多组件各加一条），不受「已存在不覆盖」限制
  results.push(writeFileReport(manifestFile, JSON.stringify(manifest, null, 2) + '\n', { force: true, projectDir }));
  if (opts['manifest-only']) return { results, manifest };

  // Jenkinsfile
  const templateJenkinsfile = fs.readFileSync(path.join(SKILL_DIR, 'assets/templates/project/ci/Jenkinsfile'), 'utf8');
  const jenkinsfile = fillJenkinsfile(templateJenkinsfile, {
    PROJECT_SVN_URL: projectSvnUrl,
    FRAMEWORK_SVN_URL: frameworkSvnUrl,
    SVN_CREDENTIALS_ID: svnCredentialsId,
    PROJECT_BUILD_COMMANDS: buildCommands,
    COMPONENT_DIR: componentDir,
    BRANCH_DEFAULT: defaultBranch,
  }, buildLabel);
  results.push(writeFileReport(path.join(projectDir, buildJenkinsfile), jenkinsfile, { force: Boolean(opts.force), projectDir }));

  // 多组件同库时，组件自己的 deploy/ 在 COMPONENT_DIR 子目录下；config/ 与项目级运维清单仍在项目根
  const componentRoot = componentDir ? path.join(projectDir, ...componentDir.split('/')) : projectDir;

  // deploy/project.json
  const projectJson = buildProjectJson({ ...opts, 'framework-version': frameworkVersion });
  results.push(writeFileReport(path.join(componentRoot, 'deploy', 'project.json'), JSON.stringify(projectJson, null, 2) + '\n', { force: Boolean(opts.force), projectDir }));

  // deploy/README.md
  const deployReadme = fs.readFileSync(path.join(SKILL_DIR, 'assets/templates/project/deploy/README.md'), 'utf8');
  results.push(writeFileReport(path.join(componentRoot, 'deploy', 'README.md'), deployReadme, { force: Boolean(opts.force), projectDir }));

  // config/README.md（占位 config/ 以设置 svn:ignore）
  const configReadme = fs.readFileSync(path.join(SKILL_DIR, 'assets/templates/project/config/README.md'), 'utf8');
  results.push(writeFileReport(path.join(projectDir, 'config', 'README.md'), configReadme, { force: Boolean(opts.force), projectDir }));

  // linux-docker 的 compose
  if (appType === 'linux-docker') {
    const composeName = projectJson.docker.composeFile;
    const compose = fs.readFileSync(path.join(SKILL_DIR, 'assets/templates/project/deploy/runtime/docker-compose.yml.example'), 'utf8');
    results.push(writeFileReport(path.join(componentRoot, 'deploy', composeName), compose, { force: Boolean(opts.force), projectDir }));
  }

  // deploy/ops-onboarding.md（项目级）
  const opsTemplate = fs.readFileSync(path.join(SKILL_DIR, 'assets/ops-onboarding.md.template'), 'utf8');
  results.push(writeFileReport(path.join(projectDir, 'deploy', 'ops-onboarding.md'), renderOpsOnboarding(opsTemplate, { ...data, appType }), { force: Boolean(opts.force), projectDir }));

  return { results, manifest, projectJson };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const opts = parseArgv(argv);
    const out = scaffold(opts);
    for (const r of out.results) console.log(`${r.action === 'created' ? '已生成' : r.action === 'unchanged' ? '已存在且与生成结果一致（无变化）' : r.action === 'overwritten' ? '已覆盖' : '已存在未覆盖（加 --force 覆盖）'}：${r.rel}`);
    if (opts['manifest-only']) console.log('只更新了 ci/release-manifest.json');
    else if (out.projectJson && isDefaultHealthcheck(out.projectJson)) console.log('提示：没有给 --healthcheck-url / --healthcheck-command，deploy/project.json 的健康检查是默认的 exit 0（永远通过）；发正式前换成真实的检查');
    return 0;
  } catch (e) {
    if (e instanceof ScaffoldError) { console.error(`错误：${e.message}`); return 1; }
    console.error(`错误：${e && e.stack ? e.stack : e}`);
    return 1;
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exit(main());
