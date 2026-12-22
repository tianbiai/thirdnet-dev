#!/usr/bin/env node
// 从 Jenkinsfile 解析参数，生成 Jenkins Pipeline Job 的 config.xml（参数预置，首次即可带参触发）。
// 供 jenkins-admin.sh jobs apply / ops-jobs ensure 使用；只生成本地文件，不连 Jenkins。
//
// 用法：
//   node job-config.mjs project-jobs --manifest <ci/release-manifest.json> --project-dir <项目工作副本> --out-dir <目录>
//   node job-config.mjs ops-jobs --out-dir <目录>
//
// 输出：stdout 打印 JSON 数组 [{ kind, name, file }]；文件写到 out-dir/<job>.xml。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.1.0';
const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const xmlEscape = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

// ---- 解析 Jenkinsfile 参数 ----
export function parseJenkinsfileParams(text) {
  const full = String(text ?? '').replace(/\r\n/g, '\n');
  // 只看 Job 级参数：脚本式 Pipeline 的 properties([parameters([...])])，或声明式 pipeline 的 parameters { ... }；
  // 排除 stage 里 input(parameters:[...]) 的审批说明参数（它们不是 Job 参数）。
  const propsBlock = /properties\s*\(\s*\[\s*parameters\s*\(\s*\[([\s\S]*?)\]\s*\)\s*\]\s*\)/.exec(full);
  const declBlock = /parameters\s*\{([\s\S]*?)\n\s*\}/.exec(full);
  const src = propsBlock ? propsBlock[1] : (declBlock ? declBlock[1] : full);
  const found = [];
  const unescape = s => String(s).replace(/\\(['\\])/g, '$1');
  const patterns = [
    { type: 'string', re: /\bstring\s*\(\s*name:\s*'([^']+)'\s*,\s*defaultValue:\s*'((?:\\'|[^'])*)'\s*,\s*description:\s*'((?:\\'|[^'])*)'\s*\)/g },
    { type: 'choice', re: /\bchoice\s*\(\s*name:\s*'([^']+)'\s*,\s*choices:\s*\[([^\]]*)\]\s*,\s*description:\s*'((?:\\'|[^'])*)'\s*\)/g },
    { type: 'boolean', re: /\bbooleanParam\s*\(\s*name:\s*'([^']+)'\s*,\s*defaultValue:\s*(true|false)\s*,\s*description:\s*'((?:\\'|[^'])*)'\s*\)/g },
  ];
  for (const { type, re } of patterns) {
    let m;
    while ((m = re.exec(src))) {
      const idx = m.index;
      if (type === 'choice') {
        const choices = [...m[2].matchAll(/'((?:\\'|[^'])*)'/g)].map(x => unescape(x[1]));
        found.push({ index: idx, type, name: m[1], choices, defaultValue: choices[0] || '', description: unescape(m[3]) });
      } else if (type === 'boolean') {
        found.push({ index: idx, type, name: m[1], defaultValue: m[2] === 'true', description: unescape(m[3]) });
      } else {
        found.push({ index: idx, type, name: m[1], defaultValue: unescape(m[2]), description: unescape(m[3]) });
      }
    }
  }
  found.sort((a, b) => a.index - b.index);
  const seen = new Set();
  return found.filter(p => { if (seen.has(p.name)) return false; seen.add(p.name); return true; });
}

export function parameterDefinitionXml(p) {
  if (p.type === 'choice') {
    return [
      '        <hudson.model.ChoiceParameterDefinition>',
      `          <name>${xmlEscape(p.name)}</name>`,
      `          <description>${xmlEscape(p.description || '')}</description>`,
      '          <choices class="java.util.Arrays$ArrayList">',
      '            <a class="string-array">',
      ...(p.choices || []).map(c => `              <string>${xmlEscape(c)}</string>`),
      '            </a>',
      '          </choices>',
      '        </hudson.model.ChoiceParameterDefinition>',
    ].join('\n');
  }
  if (p.type === 'boolean') {
    return [
      '        <hudson.model.BooleanParameterDefinition>',
      `          <name>${xmlEscape(p.name)}</name>`,
      `          <description>${xmlEscape(p.description || '')}</description>`,
      `          <defaultValue>${p.defaultValue ? 'true' : 'false'}</defaultValue>`,
      '        </hudson.model.BooleanParameterDefinition>',
    ].join('\n');
  }
  return [
    '        <hudson.model.StringParameterDefinition>',
    `          <name>${xmlEscape(p.name)}</name>`,
    `          <description>${xmlEscape(p.description || '')}</description>`,
    `          <defaultValue>${xmlEscape(p.defaultValue ?? '')}</defaultValue>`,
    '          <trim>true</trim>',
    '        </hudson.model.StringParameterDefinition>',
  ].join('\n');
}

function propertiesXml(params, copyArtifactPermissions = []) {
  const parts = [];
  if (params.length) {
    parts.push('    <hudson.model.ParametersDefinitionProperty>');
    parts.push('      <parameterDefinitions>');
    for (const p of params) parts.push(parameterDefinitionXml(p));
    parts.push('      </parameterDefinitions>');
    parts.push('    </hudson.model.ParametersDefinitionProperty>');
  }
  if (copyArtifactPermissions.length) {
    parts.push('    <hudson.plugins.copyartifact.CopyArtifactPermissionProperty>');
    parts.push('      <projectNameList>');
    for (const n of copyArtifactPermissions) parts.push(`        <string>${xmlEscape(n)}</string>`);
    parts.push('      </projectNameList>');
    parts.push('    </hudson.plugins.copyartifact.CopyArtifactPermissionProperty>');
  }
  return parts.length ? `<properties>\n${parts.join('\n')}\n  </properties>` : '<properties/>';
}

export function buildScmJobXml({ description = '', params = [], scmRemote, credentialsId = 'svn-readonly', scriptPath, copyArtifactPermissions = [] }) {
  if (!scmRemote) throw new Error('scmRemote 必填');
  if (!scriptPath) throw new Error('scriptPath 必填');
  return `<?xml version='1.1' encoding='UTF-8'?>
<flow-definition>
  <actions/>
  <description>${xmlEscape(description)}</description>
  <keepDependencies>false</keepDependencies>
  ${propertiesXml(params, copyArtifactPermissions)}
  <definition class="org.jenkinsci.plugins.workflow.cps.CpsScmFlowDefinition">
    <scm class="hudson.scm.SubversionSCM">
      <locations>
        <hudson.scm.SubversionSCM_-ModuleLocation>
          <remote>${xmlEscape(scmRemote)}</remote>
          <credentialsId>${xmlEscape(credentialsId)}</credentialsId>
          <local>.</local>
          <depthOption>infinity</depthOption>
          <ignoreExternalsOption>true</ignoreExternalsOption>
        </hudson.scm.SubversionSCM_-ModuleLocation>
      </locations>
    </scm>
    <scriptPath>${xmlEscape(scriptPath)}</scriptPath>
    <lightweight>true</lightweight>
  </definition>
  <triggers/>
  <disabled>false</disabled>
</flow-definition>
`;
}

export function buildInlineJobXml({ description = '', params = [], script }) {
  return `<?xml version='1.1' encoding='UTF-8'?>
<flow-definition>
  <actions/>
  <description>${xmlEscape(description)}</description>
  <keepDependencies>false</keepDependencies>
  ${propertiesXml(params)}
  <definition class="org.jenkinsci.plugins.workflow.cps.CpsFlowDefinition">
    <script>${xmlEscape(script)}</script>
    <sandbox>true</sandbox>
  </definition>
  <triggers/>
  <disabled>false</disabled>
</flow-definition>
`;
}

const joinUrl = (base, sub) => `${String(base).replace(/\/+$/, '')}/${String(sub).replace(/^\/+/, '')}`;

// 部署/回滚 Job 的 Jenkinsfile 取自框架 SVN 的主干（每次运行读当前版本）：manifest.pipelineSvnUrl，
// 旧 manifest 没有这个字段时按 <frameworkSvnUrl>/trunk 处理
export function pipelineSvnUrlOf(manifest) {
  return String(manifest.pipelineSvnUrl || joinUrl(manifest.frameworkSvnUrl || '', 'trunk')).replace(/\/+$/, '');
}

// 组件的 appType 取自它自己的 deploy/project.json（与构建 Jenkinsfile 同一来源）；没有这个文件时按普通组件处理
export function componentAppType(projectDir, componentDir = '') {
  const file = path.join(projectDir, ...(componentDir ? componentDir.split('/') : []), 'deploy', 'project.json');
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).appType || null; } catch { return null; }
}

// 组件类型决定 Job 形态：小程序（miniapp-wechat）没有目标机，只有构建和上传两个 Job。
export function jobKindsFor(appType) {
  return appType === 'miniapp-wechat' ? ['build', 'upload'] : ['build', 'deploy', 'rollback'];
}

export function projectJobXmls({ manifest, projectDir, frameworkPipelineDir }) {
  const jobs = [];
  const fwDir = frameworkPipelineDir || path.join(SKILL_DIR, 'assets/framework/pipelines');
  const deployParamsBase = parseJenkinsfileParams(fs.readFileSync(path.join(fwDir, 'deploy.Jenkinsfile'), 'utf8'));
  const rollbackParamsBase = parseJenkinsfileParams(fs.readFileSync(path.join(fwDir, 'rollback.Jenkinsfile'), 'utf8'));
  const uploadFile = path.join(fwDir, 'upload.Jenkinsfile');
  const uploadParamsBase = fs.existsSync(uploadFile) ? parseJenkinsfileParams(fs.readFileSync(uploadFile, 'utf8')) : [];
  const pipelineSvnUrl = pipelineSvnUrlOf(manifest);
  for (const c of manifest.components || []) {
    const buildFile = path.join(projectDir, c.buildJenkinsfile);
    if (!fs.existsSync(buildFile)) throw new Error(`找不到构建 Jenkinsfile：${c.buildJenkinsfile}`);
    const kinds = jobKindsFor(componentAppType(projectDir, c.componentDir));
    const buildParams = parseJenkinsfileParams(fs.readFileSync(buildFile, 'utf8')).map(p => {
      if (p.name === 'BRANCH') return { ...p, defaultValue: manifest.defaultBranch || p.defaultValue };
      return p;
    });
    const buildJob = c.jobs?.build || `${manifest.project}-${c.component}-build`;
    const deployJob = c.jobs?.deploy || `${manifest.project}-${c.component}-deploy`;
    const rollbackJob = c.jobs?.rollback || `${manifest.project}-${c.component}-rollback`;
    const uploadJob = c.jobs?.upload || `${manifest.project}-${c.component}-upload`;
    const setProjectDefaults = params => params.map(p => {
      if (p.name === 'PROJECT') return { ...p, defaultValue: manifest.project };
      if (p.name === 'COMPONENT') return { ...p, defaultValue: c.component };
      if (p.name === 'ENV' && !p.defaultValue) return { ...p, defaultValue: 'test' };
      return p;
    });
    // 构建产物只允许本项目自己的发布 Job 拷贝（Copy Artifact 授权）
    const consumers = kinds.includes('upload') ? [uploadJob] : [];
    if (kinds.includes('deploy')) consumers.push(deployJob);
    jobs.push({
      kind: 'build', name: buildJob,
      xml: buildScmJobXml({
        description: `发布标准构建：${manifest.project}/${c.component}`,
        params: buildParams,
        scmRemote: joinUrl(manifest.projectSvnUrl, manifest.defaultBranch),
        credentialsId: manifest.svnCredentialsId || 'svn-readonly',
        scriptPath: c.buildJenkinsfile,
        copyArtifactPermissions: consumers,
      }),
    });
    if (kinds.includes('deploy')) {
      jobs.push({
        kind: 'deploy', name: deployJob,
        xml: buildScmJobXml({
          description: `发布标准部署：${manifest.project}/${c.component}`,
          params: setProjectDefaults(deployParamsBase),
          scmRemote: pipelineSvnUrl,
          credentialsId: manifest.svnCredentialsId || 'svn-readonly',
          scriptPath: 'pipelines/deploy.Jenkinsfile',
        }),
      });
    }
    if (kinds.includes('rollback')) {
      jobs.push({
        kind: 'rollback', name: rollbackJob,
        xml: buildScmJobXml({
          description: `发布标准回滚：${manifest.project}/${c.component}`,
          params: setProjectDefaults(rollbackParamsBase),
          scmRemote: pipelineSvnUrl,
          credentialsId: manifest.svnCredentialsId || 'svn-readonly',
          scriptPath: 'pipelines/rollback.Jenkinsfile',
        }),
      });
    }
    if (kinds.includes('upload')) {
      jobs.push({
        kind: 'upload', name: uploadJob,
        xml: buildScmJobXml({
          description: `发布标准上传：${manifest.project}/${c.component}（小程序开发版本；不设审批）`,
          params: setProjectDefaults(uploadParamsBase),
          scmRemote: pipelineSvnUrl,
          credentialsId: manifest.svnCredentialsId || 'svn-readonly',
          scriptPath: 'pipelines/upload.Jenkinsfile',
        }),
      });
    }
  }
  return jobs;
}

export function opsJobXmls() {
  const dir = path.join(SKILL_DIR, 'assets/ops-jobs');
  const jobs = [];
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.Jenkinsfile')).sort()) {
    const name = file.replace(/\.Jenkinsfile$/, '');
    const script = fs.readFileSync(path.join(dir, file), 'utf8');
    const params = parseJenkinsfileParams(script);
    jobs.push({ kind: 'ops', name, xml: buildInlineJobXml({ description: `发布标准运维供给 Job：${name}`, params, script }) });
  }
  return jobs;
}

function parseArgv(argv) {
  const positional = [];
  const opts = {};
  const valueFlags = new Set(['manifest', 'project-dir', 'out-dir', 'framework-pipeline-dir']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (valueFlags.has(k)) { if (i + 1 >= argv.length) throw new Error(`--${k} 缺少取值`); opts[k] = argv[++i]; }
      else opts[k] = true;
    } else positional.push(a);
  }
  return { positional, opts };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const { positional, opts } = parseArgv(argv);
    const cmd = positional[0];
    if (!opts['out-dir']) throw new Error('需要 --out-dir <目录>');
    const outDir = path.resolve(opts['out-dir']);
    fs.mkdirSync(outDir, { recursive: true });
    let jobs;
    if (cmd === 'project-jobs') {
      if (!opts.manifest) throw new Error('需要 --manifest <ci/release-manifest.json>');
      const manifest = JSON.parse(fs.readFileSync(opts.manifest, 'utf8'));
      const projectDir = path.resolve(opts['project-dir'] || path.dirname(path.dirname(opts.manifest)));
      jobs = projectJobXmls({ manifest, projectDir, frameworkPipelineDir: opts['framework-pipeline-dir'] });
    } else if (cmd === 'ops-jobs') {
      jobs = opsJobXmls();
    } else {
      throw new Error('用法：job-config.mjs project-jobs|ops-jobs --out-dir <dir> ...');
    }
    const summary = [];
    for (const j of jobs) {
      const file = path.join(outDir, `${j.name}.xml`);
      fs.writeFileSync(file, j.xml, 'utf8');
      summary.push({ kind: j.kind, name: j.name, file });
    }
    console.log(JSON.stringify(summary, null, 2));
    return 0;
  } catch (e) {
    console.error(`错误：${e.message}`);
    return 1;
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exit(main());
