#!/usr/bin/env node
// jenkins-admin.sh 的 JSON 处理辅助：插件缺失/依赖闭包/安装状态、snapshot 提取与 diff、doctor 分析。
// 零依赖，只读本地文件，不连 Jenkins。
import fs from 'node:fs';
import path from 'node:path';
import { componentAppType, jobKindsFor } from './job-config.mjs';

const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const [cmd, ...args] = process.argv.slice(2);
const out = s => process.stdout.write(s.endsWith('\n') ? s : s + '\n');

if (cmd === 'missing') {
  const [file, ...plugins] = args;
  const data = readJson(file);
  const active = new Set((data.plugins || []).filter(p => p.enabled !== false && p.active !== false && !p.hasDynamicLoadException).map(p => p.shortName || p.shortname));
  process.stdout.write(plugins.filter(p => !active.has(p)).join(' '));
  process.exit(0);
}

if (cmd === 'closure') {
  const [file, ...plugins] = args;
  const data = readJson(file);
  const availables = data.availables || [];
  const byName = new Map(availables.map(p => [p.name, p]));
  const result = new Map();
  const queue = [...plugins];
  while (queue.length) {
    const name = queue.shift();
    if (result.has(name)) continue;
    const pkg = byName.get(name);
    if (!pkg) { console.error(`更新站里找不到插件：${name}`); process.exit(1); }
    result.set(name, pkg.version);
    for (const dep of Object.keys(pkg.dependencies || {})) if (!result.has(dep)) queue.push(dep);
  }
  for (const [name, version] of result) console.log(`${name}=${version}`);
  process.exit(0);
}

if (cmd === 'status') {
  const [file, ...plugins] = args;
  const data = readJson(file);
  const latest = new Map();
  for (const job of data.jobs || []) {
    if (!String(job._class || '').includes('InstallationJob') && job.type !== 'InstallationJob') continue;
    if (job.name) latest.set(job.name, job);
  }
  const failed = [];
  for (const [name, job] of latest) {
    const st = job.status;
    if (!st || st.success === true) continue;
    const type = String(st.type || '');
    if (type.includes('Failed') || st.error) {
      const msg = typeof st.error === 'string' ? st.error : (st.error && (st.error.message || JSON.stringify(st.error))) || type;
      failed.push(`${name}: ${msg}`);
    }
  }
  if (failed.length) { process.stdout.write('fail ' + failed.join('; ')); process.exit(0); }
  const notDone = plugins.filter(name => { const j = latest.get(name); return !j || !j.status || j.status.success !== true; });
  process.stdout.write(notDone.length ? 'pending ' + notDone.join(' ') : 'ok');
  process.exit(0);
}

if (cmd === 'snapshot-extract') {
  const text = fs.readFileSync(args[0], 'utf8');
  const m = /BEGIN_SNAPSHOT_JSON\s*\n([\s\S]*?)\nEND_SNAPSHOT_JSON/.exec(text);
  if (!m) { console.error('Groovy 输出里没有快照 JSON'); process.exit(1); }
  console.log(JSON.stringify(JSON.parse(m[1]), null, 2));
  process.exit(0);
}

if (cmd === 'doctor') {
  const [snapshotFile, pluginManagerFile, manifestFile] = args;
  const snap = readJson(snapshotFile);
  const pm = readJson(pluginManagerFile);
  const required = ['workflow-aggregator', 'subversion', 'copyartifact', 'lockable-resources', 'pipeline-utility-steps', 'role-strategy', 'credentials-binding'];
  const active = new Set((pm.plugins || []).filter(p => p.enabled !== false && p.active !== false).map(p => p.shortName || p.shortname));
  let fails = 0;
  const ok = s => console.log(`OK   ${s}`);
  const warn = s => console.log(`WARN ${s}`);
  const fail = s => { console.log(`FAIL ${s}`); fails++; };
  const missing = required.filter(p => !active.has(p));
  if (missing.length) fail(`缺少必需插件：${missing.join('、')}（可用 plugins ensure 安装）`);
  else ok(`必需插件齐全（${required.length} 个）`);
  const builtIn = (snap.nodes || []).find(n => n.name === 'built-in' || n.displayName === 'Built-In Node');
  if (!builtIn) warn('快照里找不到 built-in 控制器执行器信息');
  else if ((builtIn.numExecutors || 0) < 1) fail('控制器 built-in 执行器为 0：框架 Prepare 阶段默认跑在 built-in，需至少 1 个执行器（prereqs ensure）');
  else ok(`控制器 built-in 执行器：${builtIn.numExecutors}`);
  const offline = (snap.nodes || []).filter(n => n.name !== 'built-in' && n.offline);
  if (offline.length) warn(`离线节点：${offline.map(n => n.name).join('、')}`);
  else ok(`节点在线：${(snap.nodes || []).filter(n => n.name !== 'built-in').map(n => n.name).join('、') || '无（仅 built-in）'}`);
  // FRAMEWORK_ROOT 的可写性是在控制器上测的。Prepare 阶段不在控制器上（CONTROLLER_AGENT_LABEL 不是 built-in）时，
  // 快照把它记为 null——控制器上测不出那个节点的情况，这不是「不可写」，降为告警并说明去哪里验证。
  const controllerLabel = String(Object.fromEntries((snap.globals || []).map(g => [g.name, g.value ?? ''])).CONTROLLER_AGENT_LABEL || 'built-in').trim();
  if (snap.frameworkRootWritable === false) fail(`FRAMEWORK_ROOT ${snap.frameworkRoot} 对 Jenkins 不可写`);
  else if (snap.frameworkRootWritable === true) ok(`FRAMEWORK_ROOT ${snap.frameworkRoot} 可写；已装框架版本：${(snap.frameworkVersions || []).join('、') || '无'}`);
  else warn(`FRAMEWORK_ROOT ${snap.frameworkRoot} 的可写性未检查：Prepare 阶段跑在节点「${controllerLabel}」上，控制器上测不出来；请到该节点以运行 Agent 的账号验证它可写（测试门槛证据写在这里）`);
  // SVN 只读凭据：给了 manifest 就查清单里登记的 svnCredentialsId（项目可能改过 ID），没给才退回约定值 svn-readonly
  let manifest = null;
  if (manifestFile) {
    try { manifest = readJson(manifestFile); } catch (e) { fail(`manifest 无法读取：${e.message}`); }
  }
  const svnCredentialId = String((manifest && manifest.svnCredentialsId) || 'svn-readonly');
  if (!(snap.credentials || []).includes(svnCredentialId)) fail(`缺少 SVN 只读凭据 ID ${svnCredentialId}（credentials ensure-username-password 创建${manifest ? '；ID 取自 manifest 的 svnCredentialsId' : ''}）`);
  else ok(`SVN 只读凭据 ${svnCredentialId} 已存在${manifest ? '（ID 取自 manifest）' : ''}`);
  // 脚本批准：框架的部署 / 回滚 Pipeline 要用 getBuildCauses 取触发人、JsonOutput.toJson 序列化目标清单。沙箱里
  // 首次运行后签名才进入待批准列表，之前没有可批的；全新接入时 doctor 报一条告警，告诉管理员先跑一次再放行。
  const approvals = snap.scriptApprovals;
  if (Array.isArray(approvals && approvals.pending) && Array.isArray(approvals.approved)) {
    const frameworkSigs = s => /^method hudson\.model\.Run getBuildCauses |^staticMethod groovy\.json\.JsonOutput toJson /.test(s);
    const pendingFramework = approvals.pending.filter(frameworkSigs);
    const approvedFramework = approvals.approved.filter(frameworkSigs);
    if (pendingFramework.length) {
      warn(`框架 Pipeline 的脚本签名待批准（首次运行后的预期状态）：${pendingFramework.join('、')}；执行 approvals approve --yes 放行后重试`);
    }
    if (approvedFramework.length) ok(`框架 Pipeline 的脚本签名已批准：${approvedFramework.join('、')}`);
    else if (!pendingFramework.length) warn('框架 Pipeline 的脚本签名尚未批准也不在待批准列表：这是全新接入的正常状态——先运行一次 deploy Job（会被脚本安全拒绝），再执行 approvals approve --yes 放行');
  }
  // Jenkins 的 input 只认用户名和组、不认角色：发布 Pipeline 从两份全局名单里找审批人 / 确认人。
  const globals = Object.fromEntries((snap.globals || []).map(g => [g.name, String(g.value ?? '')]));
  const names = key => (globals[key] || '').split(/[\s,]+/).filter(Boolean);
  const approvers = names('RELEASE_APPROVERS'), engineers = names('RELEASE_ENGINEERS');
  if (!approvers.length) fail('未配置审批人名单 RELEASE_APPROVERS：prod 部署会直接失败，不会挂起审批（roles ensure --approver-user <账号>）');
  else ok(`审批人名单 RELEASE_APPROVERS：${approvers.join('、')}`);
  if (!approvers.length && !engineers.length) fail('未配置确认人名单：prod 回滚需要 RELEASE_ENGINEERS 或 RELEASE_APPROVERS 至少一份');
  else ok(`确认人名单 RELEASE_ENGINEERS：${engineers.join('、') || '（空，prod 回滚由审批人确认）'}`);
  const roleMembers = name => ((snap.roles || []).find(r => r.type === 'Project' && r.name === name)?.sids || [])
    .filter(s => !String(s).startsWith('GROUP:')).map(s => String(s).replace(/^USER:/, ''));
  const roleApprovers = roleMembers('release-approvers'), roleEngineers = roleMembers('release-engineers');
  const unreachable = roleApprovers.filter(m => !approvers.includes(m));
  if (unreachable.length) warn(`角色 release-approvers 的成员不在名单里，能打开 Job 却无法批准：${unreachable.join('、')}`);
  const outside = approvers.filter(m => !roleApprovers.includes(m));
  if (outside.length) warn(`名单 RELEASE_APPROVERS 里的账号不是角色 release-approvers 的成员，没有 Job 权限：${outside.join('、')}`);
  if (approvers.length && !unreachable.length && !outside.length) ok('审批人名单与角色 release-approvers 的成员一致');
  const engOutside = engineers.filter(m => !roleEngineers.includes(m));
  if (engOutside.length) warn(`名单 RELEASE_ENGINEERS 里的账号不是角色 release-engineers 的成员：${engOutside.join('、')}`);
  if (manifest) {
    {
      const projectDir = path.dirname(path.dirname(path.resolve(manifestFile)));
      const jobs = new Map((snap.jobs || []).map(j => [j.name, j]));
      const credentialIds = snap.credentials || [];
      for (const c of manifest.components || []) {
        const kinds = jobKindsFor(componentAppType(projectDir, c.componentDir));
        const expected = kinds.map(kind => c.jobs?.[kind] || `${manifest.project}-${c.component}-${kind}`);
        for (const name of expected) {
          const j = jobs.get(name);
          if (!j) fail(`缺少 Job：${name}`);
          else if (!(j.parameters || []).length) fail(`Job ${name} 没有预置参数（首次运行前无法带参触发）`);
          else ok(`Job ${name} 存在且预置参数 ${(j.parameters || []).map(p => p.name).join('/')}`);
        }
        if (kinds.includes('upload')) {
          // 小程序：上传密钥是机密文件凭据（默认 ID miniapp-upload-<project>-<component>）
          let credentialId = `miniapp-upload-${manifest.project}-${c.component}`;
          try {
            const cfg = readJson(path.join(projectDir, ...(c.componentDir ? c.componentDir.split('/') : []), 'deploy', 'project.json'));
            if (cfg.miniapp?.credentialId) credentialId = String(cfg.miniapp.credentialId);
          } catch (e) { /* 没有 project.json 时按默认 ID 检查 */ }
          if (!credentialIds.includes(credentialId)) fail(`缺少上传密钥凭据 ${credentialId}（机密文件：credentials ensure-secret-file --id ${credentialId} --file <上传密钥>）`);
          else ok(`上传密钥凭据 ${credentialId} 已存在（内容不核对）`);
          if (!globals.MINIPROGRAM_CI_HOME) warn('未设置全局变量 MINIPROGRAM_CI_HOME：上传脚本按构建节点上的全局安装查找 miniprogram-ci');
        }
      }
      for (const inv of snap.inventories || []) {
        if (manifest.project && inv.startsWith(`${manifest.project}/`)) ok(`环境清单存在：inventory/${inv}`);
      }
    }
  }
  process.exit(fails ? 1 : 0);
}

if (cmd === 'snapshot-diff') {
  const [baseFile, curFile] = args;
  const a = readJson(baseFile), b = readJson(curFile);
  const lines = [];
  const mapBy = (list, key) => new Map((list || []).map(x => [x[key], x]));
  const diffList = (label, al, bl, key, fmt) => {
    const am = mapBy(al, key), bm = mapBy(bl, key);
    for (const [k, v] of bm) if (!am.has(k)) lines.push(`${label} 新增：${k}${fmt ? '（' + fmt(v) + '）' : ''}`);
    for (const [k, v] of am) if (!bm.has(k)) lines.push(`${label} 删除：${k}${fmt ? '（' + fmt(v) + '）' : ''}`);
    for (const [k, v] of bm) {
      if (!am.has(k)) continue;
      const va = JSON.stringify(am.get(k)), vb = JSON.stringify(v);
      if (va !== vb) lines.push(`${label} 变化：${k}${fmt ? '（' + fmt(v) + '）' : ''}`);
    }
  };
  diffList('Job', a.jobs, b.jobs, 'name', j => `${(j.parameters || []).map(p => p.name).join('/')} | ${j.scmRemote || ''} | ${j.scriptPath || ''}`);
  diffList('节点', a.nodes, b.nodes, 'name', n => `label=${n.label} executors=${n.numExecutors} offline=${n.offline}`);
  diffList('插件', a.plugins, b.plugins, 'shortName', p => p.version);
  diffList('凭据 ID', (a.credentials || []).map(id => ({ id })), (b.credentials || []).map(id => ({ id })), 'id');
  diffList('角色', (a.roles || []).map(r => ({ id: `${r.type}:${r.name}` })), (b.roles || []).map(r => ({ id: `${r.type}:${r.name}` })), 'id', r => r.pattern || '');
  diffList('全局变量', a.globals, b.globals, 'name', g => g.value);
  diffList('已装框架版本', (a.frameworkVersions || []).map(id => ({ id })), (b.frameworkVersions || []).map(id => ({ id })), 'id');
  diffList('环境清单', (a.inventories || []).map(id => ({ id })), (b.inventories || []).map(id => ({ id })), 'id');
  if (lines.length) { for (const l of lines) console.log(l); process.exit(2); }
  console.log('无差异');
  process.exit(0);
}

if (cmd === 'manifest-jobs') {
  const manifest = readJson(args[0]);
  const projectDir = path.dirname(path.dirname(path.resolve(args[0])));
  for (const c of manifest.components || []) {
    for (const kind of jobKindsFor(componentAppType(projectDir, c.componentDir))) {
      const name = c.jobs?.[kind] || `${manifest.project}-${c.component}-${kind}`;
      console.log(`${kind}\t${name}`);
    }
  }
  process.exit(0);
}

console.error('用法：admin-helpers.mjs missing|closure|status|snapshot-extract|doctor|snapshot-diff|manifest-jobs ...');
process.exit(2);
