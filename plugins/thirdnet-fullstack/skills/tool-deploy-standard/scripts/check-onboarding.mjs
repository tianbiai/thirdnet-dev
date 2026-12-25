#!/usr/bin/env node
// tool-deploy-standard：接入自检。子进程跑框架校验脚本副本，逐行比对 Jenkinsfile 模板（只允许 5 个环境值、BRANCH 参数
// 默认值与构建节点标签不同），检查占位符、制品扩展名、Job 命名、compose 变量与非空密码。只读，不改项目文件。
// 默认还做 SVN 连通性检查（svn ls 项目默认分支与框架标签）：地址写错时自检不再全绿。--no-svn 跳过。
//
// 用法：node check-onboarding.mjs [--dir <项目根>] [--project-json <path>] [--no-svn] [--json]
// 退出码：0 通过（可有告警）；1 有错误。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDefaultHealthcheck } from './scaffold.mjs';

export const VERSION = '0.2.0';
const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_VERSION = fs.readFileSync(path.join(SKILL_DIR, 'VERSION'), 'utf8').trim();
const ENV_KEYS = ['PROJECT_SVN_URL', 'FRAMEWORK_SVN_URL', 'SVN_CREDENTIALS_ID', 'PROJECT_BUILD_COMMANDS', 'COMPONENT_DIR'];
export const APP_TYPES = ['linux-docker', 'linux-static', 'linux-systemd', 'windows-iis', 'windows-service', 'miniapp-wechat'];
// 组件类型决定 Job 形态：小程序（miniapp-wechat）没有目标机，只有构建和上传两个 Job
export const jobKindsFor = appType => (appType === 'miniapp-wechat' ? ['build', 'upload'] : ['build', 'deploy', 'rollback']);
const BRANCH_LINE = /^\s*string\(name: 'BRANCH', defaultValue: '((?:\\.|[^'\\])*)'\s*,\s*description:/;

const read = f => fs.readFileSync(f, 'utf8');
const normalize = text => String(text).replace(/\r\n/g, '\n');

// ---- SVN 连通性 ----

// 默认的 svn 调用：node 的 spawnSync 跑本机 svn。--non-interactive：认证缺失时直接报错而不是卡在提示上
export const defaultSvnRunner = (args, cwd) => spawnSync('svn', ['--non-interactive', ...args], { encoding: 'utf8', cwd, timeout: 30000 });

// 把一次 svn ls 的结果归类：
//   ok            — 路径存在
//   not-found     — 版本库里没有这条路径（E160013 / E170000 / W160013…）：几乎总是地址写错，按错误处理
//   auth          — 需要认证或凭据不对（E170001 / E215004）：本机没缓存凭据，不是地址问题，按告警处理
//   unreachable   — 连不上（E170013 / E7300xx / E670002… 或进程根本起不来）：告警
//   no-svn        — 本机没有 svn 命令：告警
//   timeout       — 超时：告警
export function classifySvnLs(result) {
  if (result.error && result.error.code === 'ENOENT') return 'no-svn';
  const text = `${result.stderr || ''}\n${result.stdout || ''}`;
  if (result.status === 0) return 'ok';
  if (result.error && result.error.code === 'ETIMEDOUT') return 'timeout';
  if (/\bE170001\b|\bE215004\b|\bE215003\b/.test(text)) return 'auth';
  if (/\bE160013\b|\bE170000\b|\bW160013\b|\bE200009\b|path not found/i.test(text)) return 'not-found';
  if (/\bE7[0-9]{5}\b|\bE6[0-9]{5}\b|Unable to connect|Can't connect|Could not resolve|Connection refused|timed out/i.test(text) || result.error) return 'unreachable';
  // 认不出的失败（本地化输出、别的错误码）：当作连不上，按告警处理而不是误报成「地址写错」
  return 'unreachable';
}

// 连通性检查：返回 { errors, warnings }。每一项检查一个 URL；任一失败只记一条，detail 是 svn 的原始错误行（便于定位）
export function svnReachability(manifest, cfg, runSvn = defaultSvnRunner) {
  const errors = [], warnings = [];
  const targets = [];
  if (manifest && manifest.projectSvnUrl) {
    const base = String(manifest.projectSvnUrl).replace(/\/+$/, '');
    const branch = manifest.defaultBranch ? String(manifest.defaultBranch) : '';
    // defaultBranch 的写法与 Jenkinsfile 一致：以 / 开头的分支路径拼在地址后面；没有就以项目地址本身为准
    targets.push({ label: '项目 SVN 地址', url: branch ? `${base}${branch.startsWith('/') ? '' : '/'}${branch}` : base, isProject: true });
  }
  if (manifest && manifest.frameworkSvnUrl) {
    const ver = cfg && cfg.frameworkVersion ? String(cfg.frameworkVersion) : '';
    if (ver) targets.push({ label: '框架 SVN 标签', url: `${String(manifest.frameworkSvnUrl).replace(/\/+$/, '')}/tags/${ver}`, isFramework: true });
  }
  let svnMissingReported = false;
  for (const t of targets) {
    const r = runSvn(['ls', t.url]);
    const kind = classifySvnLs(r);
    if (kind === 'ok') continue;
    const detail = String(r.stderr || r.stdout || (r.error && r.error.message) || '').trim().split(/\r?\n/)[0] || '';
    if (kind === 'no-svn') {
      if (!svnMissingReported) { warnings.push('本机没有 svn 命令，未检查 SVN 连通性（项目 SVN 地址与框架标签是否真的存在）——装 svn 命令行后重跑，或加 --no-svn 明确跳过'); svnMissingReported = true; }
      continue;
    }
    const what = `${t.label} ${t.url}`;
    if (kind === 'not-found') errors.push(`${what} 在版本库里不存在（svn ls：${detail}）——检查 release-manifest.json 的 ${t.isProject ? 'projectSvnUrl / defaultBranch' : 'frameworkSvnUrl'} 是否写错（大小写、多/少一段路径）`);
    else if (kind === 'auth') warnings.push(`${what} 需要认证（svn ls：${detail}）——本机先 svn ls 一次缓存凭据后再自检，或确认 Jenkins 侧的只读凭据能读它`);
    else warnings.push(`${what} 无法访问（svn ls：${detail || classifySvnLs(r)}）——网络或本机凭据问题，无法确认地址是否正确`);
  }
  return { errors, warnings };
}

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
  // SVN 连通性（默认开；--no-svn 跳过）：地址写错时自检不能全绿。分级见 svnReachability。
  // 只有清单与 project.json 都读到了才查——前面的结构错误已经报过了，这里不重复报。
  if (!opts['no-svn'] && manifest) {
    const reach = svnReachability(manifest, cfg, opts.runSvn || defaultSvnRunner);
    errors.push(...reach.errors);
    warnings.push(...reach.warnings);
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
