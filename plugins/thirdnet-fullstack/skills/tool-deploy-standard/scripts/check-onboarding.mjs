#!/usr/bin/env node
// tool-deploy-standard：接入自检。子进程跑框架校验脚本副本，逐行比对 Jenkinsfile 模板（只允许 5 个环境值、BRANCH 参数
// 默认值与构建节点标签不同），检查占位符、制品扩展名、Job 命名、compose 变量与非空密码。只读，不改项目文件。
//
// 用法：node check-onboarding.mjs [--dir <项目根>] [--project-json <path>] [--json]
// 退出码：0 通过（可有告警）；1 有错误。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDefaultHealthcheck } from './scaffold.mjs';

export const VERSION = '0.1.0';
const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_VERSION = fs.readFileSync(path.join(SKILL_DIR, 'VERSION'), 'utf8').trim();
const ENV_KEYS = ['PROJECT_SVN_URL', 'FRAMEWORK_SVN_URL', 'SVN_CREDENTIALS_ID', 'PROJECT_BUILD_COMMANDS', 'COMPONENT_DIR'];
export const APP_TYPES = ['linux-docker', 'linux-static', 'linux-systemd', 'windows-iis', 'windows-service', 'miniapp-wechat'];
// 组件类型决定 Job 形态：小程序（miniapp-wechat）没有目标机，只有构建和上传两个 Job
export const jobKindsFor = appType => (appType === 'miniapp-wechat' ? ['build', 'upload'] : ['build', 'deploy', 'rollback']);
const BRANCH_LINE = /^\s*string\(name: 'BRANCH', defaultValue: '((?:\\.|[^'\\])*)'\s*,\s*description:/;

const read = f => fs.readFileSync(f, 'utf8');
const normalize = text => String(text).replace(/\r\n/g, '\n');

export function compareJenkinsfiles(templateText, projectText) {
  const t = normalize(templateText).split('\n');
  const p = normalize(projectText).split('\n');
  const diffs = [];
  if (t.length !== p.length) diffs.push(`行数不同：模板 ${t.length} 行，项目 ${p.length} 行`);
  const n = Math.min(t.length, p.length);
  const envLine = line => {
    for (const k of ENV_KEYS) if (new RegExp(`^\\s*${k} = '.*'\\s*$`).test(line)) return k;
    return null;
  };
  for (let i = 0; i < n; i++) {
    if (t[i] === p[i]) continue;
    const tk = envLine(t[i]), pk = envLine(p[i]);
    if (tk && tk === pk) continue;
    // BRANCH 参数的默认值与构建节点标签是项目值（Pipeline 的 parameters 声明会覆盖 Jenkins 里预填的默认值）
    if (BRANCH_LINE.test(t[i]) && BRANCH_LINE.test(p[i])) continue;
    if (/^\s*agent \{ label '.*' \}\s*$/.test(t[i]) && /^\s*agent \{ label '.*' \}\s*$/.test(p[i])) continue;
    diffs.push(`第 ${i + 1} 行不同：模板「${t[i].trim()}」 / 项目「${p[i].trim()}」`);
    if (diffs.length >= 8) { diffs.push('……（只列前 8 处）'); break; }
  }
  return diffs;
}

export function extractEnvironmentValue(jenkinsText, key) {
  const m = new RegExp(`^\\s*${key} = '((?:\\\\.|[^'\\\\])*)'\\s*$`, 'm').exec(normalize(jenkinsText));
  if (!m) return null;
  return m[1].replace(/\\(['\\\\])/g, '$1');
}

export function extractBranchDefault(jenkinsText) {
  const m = new RegExp(BRANCH_LINE.source, 'm').exec(normalize(jenkinsText));
  return m ? m[1].replace(/\\(['\\\\])/g, '$1') : null;
}

export function artifactExtensionWarnings(appType, buildCommands, dockerArtifactKind) {
  const warnings = [];
  if (!buildCommands || buildCommands === 'REPLACE_ME') return warnings;
  const cmd = String(buildCommands);
  // 与框架 write-release-meta.mjs 的规则一致：Windows 目标只认 zip，Linux 目标与小程序上传只认 tar（.tar.gz / .tar）
  const expect = appType === 'linux-docker' ? (dockerArtifactKind === 'app-tar' ? ['.tar.gz'] : ['.tar']) : (appType.startsWith('windows') ? ['.zip'] : appType === 'miniapp-wechat' ? ['.tar.gz', '.tar'] : ['.tar.gz']);
  const hasAny = /\.(tar\.gz|tar|zip)\b/.test(cmd);
  if (hasAny && !expect.some(ext => cmd.includes(ext))) {
    warnings.push(`构建命令的制品扩展名与 appType ${appType} 预期（${expect.join('/')}）不一致，请确认产物命名`);
  }
  return warnings;
}

export function checkOnboarding(opts = {}) {
  const dir = path.resolve(opts.dir || '.');
  const errors = [];
  const warnings = [];
  const manifestFile = path.join(dir, 'ci', 'release-manifest.json');
  let manifest = null;
  if (fs.existsSync(manifestFile)) {
    try { manifest = JSON.parse(read(manifestFile)); }
    catch (e) { errors.push(`ci/release-manifest.json 不是合法 JSON：${e.message}`); }
  } else warnings.push('缺少 ci/release-manifest.json（可选；新项目建议用 scaffold 生成，Jenkins 管理技能读取它创建 Job）');

  if (manifest) {
    if (manifest.schemaVersion !== 1) errors.push('release-manifest.json 的 schemaVersion 应为 1');
    if (!manifest.project) errors.push('release-manifest.json 缺少 project');
    if (!['trunk', 'sibling'].includes(manifest.repoLayout)) errors.push('release-manifest.json 的 repoLayout 应为 trunk 或 sibling');
    if (!manifest.projectSvnUrl) errors.push('release-manifest.json 缺少 projectSvnUrl');
    if (!manifest.frameworkSvnUrl) errors.push('release-manifest.json 缺少 frameworkSvnUrl');
    if (!manifest.pipelineSvnUrl) warnings.push('release-manifest.json 缺少 pipelineSvnUrl（部署/回滚 Pipeline 所在的 SVN 路径；jobs apply 会按 <frameworkSvnUrl>/trunk 处理）');
    if (!manifest.defaultBranch) errors.push('release-manifest.json 缺少 defaultBranch');
    if (!manifest.svnCredentialsId) errors.push('release-manifest.json 缺少 svnCredentialsId');
    if (!Array.isArray(manifest.components) || !manifest.components.length) errors.push('release-manifest.json 缺少 components');
    for (const c of manifest.components || []) {
      if (!c || !c.component) { errors.push('release-manifest.json 有缺少 component 的条目'); continue; }
      // Job 名是约定（<project>-<component>-<kind>），manifest 里只能照此登记
      const expectedJobs = jobKindsFor(c.appType).map(kind => [kind, `${manifest.project}-${c.component}-${kind}`]);
      for (const [k, v] of expectedJobs) {
        if (!c.jobs || c.jobs[k] !== v) errors.push(`release-manifest.json 组件 ${c.component} 的 jobs.${k} 应为 ${v}`);
      }
      if (!c.buildJenkinsfile) errors.push(`release-manifest.json 组件 ${c.component} 缺少 buildJenkinsfile`);
      else if (!fs.existsSync(path.join(dir, c.buildJenkinsfile))) errors.push(`找不到构建 Pipeline：${c.buildJenkinsfile}`);
      if (c.componentDir && (c.componentDir.startsWith('/') || c.componentDir.split('/').some(s => !s || s === '.' || s === '..'))) errors.push(`组件 ${c.component} 的 componentDir 必须是相对目录：'${c.componentDir}'`);
    }
  }

  // 定位 project.json：优先 --project-json / 根 deploy/project.json；多组件时按 manifest 唯一 componentDir 找
  let projectJsonFile = opts['project-json'] ? path.resolve(opts['project-json']) : path.join(dir, 'deploy', 'project.json');
  if (!fs.existsSync(projectJsonFile) && manifest && manifest.components && manifest.components.length === 1 && manifest.components[0].componentDir) {
    const alt = path.join(dir, ...manifest.components[0].componentDir.split('/'), 'deploy', 'project.json');
    if (fs.existsSync(alt)) projectJsonFile = alt;
  }
  let cfg = null;
  if (!fs.existsSync(projectJsonFile)) errors.push(`找不到 deploy/project.json（${projectJsonFile}）`);
  else {
    const validateScript = path.join(SKILL_DIR, 'assets/framework/scripts/validate-project-config.mjs');
    const r = spawnSync(process.execPath, [validateScript, projectJsonFile], { encoding: 'utf8' });
    if (r.status !== 0) errors.push(`project.json 校验失败：${(r.stderr || r.stdout || '').trim()}`);
    try { cfg = JSON.parse(read(projectJsonFile)); }
    catch (e) { errors.push(`project.json 无法解析：${e.message}`); }
  }

  if (cfg) {
    if (!APP_TYPES.includes(cfg.appType)) errors.push(`project.json 的 appType 不在支持列表：${cfg.appType}`);
    if (isDefaultHealthcheck(cfg)) warnings.push('deploy/project.json 的健康检查是脚手架默认的 exit 0（永远通过，部署失败也查不出来）：发正式前换成真实的 --healthcheck-url / --healthcheck-command 并重新自检');
    if (manifest && manifest.project && cfg.project !== manifest.project) errors.push(`manifest.project（${manifest.project}）与 project.json 的 project（${cfg.project}）不一致`);
    if (manifest && Array.isArray(manifest.components)) {
      const hit = manifest.components.find(c => c.component === cfg.component);
      if (!hit) errors.push(`release-manifest.json 没有组件 ${cfg.component} 的条目`);
    }
    // Jenkinsfile 模板比对与占位符检查
    const jenkinsRel = manifest && manifest.components && manifest.components.find(c => c.component === cfg.component)?.buildJenkinsfile
      || (cfg.component && fs.existsSync(path.join(dir, 'ci', `Jenkinsfile.${cfg.component}`)) ? `ci/Jenkinsfile.${cfg.component}` : 'ci/Jenkinsfile');
    const jenkinsFile = path.join(dir, jenkinsRel);
    if (!fs.existsSync(jenkinsFile)) errors.push(`找不到构建 Pipeline：${jenkinsRel}`);
    else {
      const jText = read(jenkinsFile);
      // 只看 environment 的取值是否还有占位符（模板正文里有一处判断 PROJECT_BUILD_COMMANDS == 'REPLACE_ME' 的守护代码）
      for (const key of ['PROJECT_SVN_URL', 'FRAMEWORK_SVN_URL', 'SVN_CREDENTIALS_ID', 'PROJECT_BUILD_COMMANDS', 'COMPONENT_DIR']) {
        const v = extractEnvironmentValue(jText, key);
        if (v === null) errors.push(`${jenkinsRel} 的 environment 缺少或格式不对：${key}`);
        else if (key !== 'COMPONENT_DIR' && (!v.trim() || v === 'REPLACE_ME')) errors.push(`${jenkinsRel} 的 ${key} 仍是占位符或为空`);
      }
      const commands = extractEnvironmentValue(jText, 'PROJECT_BUILD_COMMANDS');
      if (commands === 'REPLACE_ME') errors.push(`${jenkinsRel} 的 PROJECT_BUILD_COMMANDS 仍是 REPLACE_ME`);
      if (cfg.frameworkVersion !== SKILL_VERSION) {
        warnings.push(`项目钉的框架版本 ${cfg.frameworkVersion} 与技能模板副本 ${SKILL_VERSION} 不同，跳过 Jenkinsfile 逐行比对`);
      } else {
        const template = read(path.join(SKILL_DIR, 'assets/templates/project/ci/Jenkinsfile'));
        const diffs = compareJenkinsfiles(template, jText);
        if (diffs.length) errors.push(`${jenkinsRel} 与模板不一致：${diffs.join('；')}`);
      }
      // BRANCH 默认值按项目布局填写（模板里是 /trunk）；与接入清单登记的默认分支不一致时，页面上手动构建会用错分支
      const branchDefault = extractBranchDefault(jText);
      if (branchDefault === null) errors.push(`${jenkinsRel} 缺少 BRANCH 参数`);
      else if (manifest && manifest.defaultBranch && branchDefault !== manifest.defaultBranch) {
        errors.push(`${jenkinsRel} 的 BRANCH 默认值 ${branchDefault} 与 release-manifest.json 的 defaultBranch ${manifest.defaultBranch} 不一致`);
      }
      warnings.push(...artifactExtensionWarnings(cfg.appType, commands, cfg.docker && cfg.docker.artifactKind));
      if (/password\s*[:=]\s*[^<\s#'"]/i.test(jText)) errors.push(`${jenkinsRel} 里疑似有非占位密码赋值`);
    }
    // 小程序：上传密钥是 Jenkins 的机密文件凭据，不进项目仓库
    if (cfg.appType === 'miniapp-wechat') {
      const credentialId = cfg.miniapp && cfg.miniapp.credentialId ? cfg.miniapp.credentialId : `miniapp-upload-${cfg.project}-${cfg.component}`;
      warnings.push(`小程序上传密钥由项目负责人在小程序后台下载后交给运维录入 Jenkins 机密文件凭据 ${credentialId}（不进 SVN）`);
      const keyFiles = [];
      const walkFor = (d, depth) => {
        if (depth > 4 || !fs.existsSync(d)) return;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.name === '.svn' || e.name === 'node_modules') continue;
          const p = path.join(d, e.name);
          if (e.isDirectory()) walkFor(p, depth + 1);
          else if (/(^|\/)private\.[^.\\/]+\.key$|\.(pem|p12|pfx)$/.test(p.replace(/\\/g, '/').slice(dir.length))) keyFiles.push(p);
        }
      };
      walkFor(dir, 0);
      for (const k of keyFiles) errors.push(`疑似上传密钥文件出现在项目里：${path.relative(dir, k).replace(/\\/g, '/')}（密钥只能存进 Jenkins 凭据）`);
    }
    // compose 变量（linux-docker）
    if (cfg.appType === 'linux-docker') {
      const compDir = manifest && manifest.components && manifest.components.find(c => c.component === cfg.component)?.componentDir || '';
      const composeFile = path.join(dir, ...(compDir ? compDir.split('/') : []), 'deploy', cfg.docker && cfg.docker.composeFile || 'docker-compose.yml');
      if (!fs.existsSync(composeFile)) errors.push(`linux-docker 缺少 compose 文件：${path.relative(dir, composeFile).replace(/\\/g, '/')}`);
      else {
        const ct = read(composeFile);
        if (!ct.includes('${DEPLOY_IMAGE}')) errors.push(`${cfg.docker.composeFile} 缺少 \${DEPLOY_IMAGE}`);
        if (!ct.includes('${DEPLOY_CONFIG_DIR}/app.env')) errors.push(`${cfg.docker.composeFile} 缺少 \${DEPLOY_CONFIG_DIR}/app.env`);
      }
    }
    // 配置示例与文档
    if (!fs.existsSync(path.join(dir, 'config', 'README.md'))) warnings.push('缺少 config/README.md（占位 config/ 以设置 svn:ignore env）');
    if (!fs.existsSync(path.join(dir, 'deploy', 'README.md'))) warnings.push('缺少 deploy/README.md');
    if (!fs.existsSync(path.join(dir, 'deploy', '.env.example'))) warnings.push('缺少 deploy/.env.example（跑 tool-env-config-extract 生成键清单）');
  }
  // deploy/ 下非空密码赋值
  const deployDir = fs.existsSync(path.join(dir, 'deploy')) ? path.join(dir, 'deploy') : null;
  if (deployDir) {
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => {
      const p = path.join(d, e.name);
      if (e.isDirectory()) return walk(p);
      return /\.(md|json|yml|yaml|example|env|txt)$/i.test(e.name) && e.name !== '.env' ? [p] : [];
    });
    for (const f of walk(deployDir)) {
      const t = read(f);
      if (/password\s*[:=]\s*[^<\s#'"$]/i.test(t)) errors.push(`${path.relative(dir, f).replace(/\\/g, '/')} 里疑似有非占位密码赋值`);
    }
  }
  return { errors, warnings, projectJson: cfg, jenkinsfile: manifest && manifest.components && cfg ? manifest.components.find(c => c.component === cfg.component)?.buildJenkinsfile : null };
}

function parseArgv(argv) {
  const opts = {};
  const valueFlags = new Set(['dir', 'project-json']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (valueFlags.has(k)) { if (i + 1 >= argv.length) throw new Error(`--${k} 缺少取值`); opts[k] = argv[++i]; }
      else opts[k] = true;
    }
  }
  return opts;
}

export function main(argv = process.argv.slice(2)) {
  try {
    const opts = parseArgv(argv);
    const res = checkOnboarding(opts);
    if (opts.json) { console.log(JSON.stringify({ errors: res.errors, warnings: res.warnings }, null, 2)); return res.errors.length ? 1 : 0; }
    for (const w of res.warnings) console.log(`告警：${w}`);
    for (const e of res.errors) console.log(`错误：${e}`);
    if (!res.errors.length) console.log('接入检查通过（无错误）');
    else console.log(`接入检查未通过：${res.errors.length} 个错误，${res.warnings.length} 个告警`);
    return res.errors.length ? 1 : 0;
  } catch (e) {
    console.error(`错误：${e.message}`);
    return 1;
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exit(main());
