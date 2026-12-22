#!/usr/bin/env node
// release-status.mjs —— 发布前只读状态汇总（环节 8·发布的第一步「定位状态」）。
// 一次收齐判断「现在能不能发、下一步做什么」要用的四项事实：项目是否已接入发布标准、SVN 工作副本状态、
// 目标环境的配置填写件是否填齐、（可选）Jenkins 上各组件最近一次构建与待审批输入。
// 只读：不提交、不触发、不写文件、不回显任何配置值。SVN 与配置两段调用兄弟技能的只读命令
// （tool-svn-release 的 status、tool-config-export 的 check），Jenkins 段调用 tool-jenkins-release 的
// status / pending-input；兄弟脚本不在或执行失败时该段降级为「未检查」并写明原因，其余各段照常。
// 用法：node release-status.mjs --path <工作副本> [--env test|prod] [--jenkins] [--json] [--skills-dir <技能目录>]
// 退出码：0 汇总完成且没有阻断项；1 用法错误或工作副本目录不存在；2 有阻断项（冲突、不该入库的文件、落后远端、必填配置未填）。
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

export const VERSION = '0.2.0';
export const ENVS = ['test', 'prod'];
export const USAGE = '用法：release-status.mjs --path <工作副本> [--env test|prod] [--jenkins] [--json] [--skills-dir <技能目录>]';

const here = path.dirname(fileURLToPath(import.meta.url));
export class StatusError extends Error {}

const rel = p => String(p).replace(/\\/g, '/');
// 兄弟脚本失败时取它 stderr 的第一行当原因，去掉兄弟脚本自己加的「错误：」前缀
const firstLine = text => String(text || '').split(/\r?\n/).map(l => l.trim()).find(Boolean) || '';
const reasonOf = (stderr, stdout, fallback) => firstLine(stderr).replace(/^错误：/, '') || firstLine(stdout) || fallback;

export function parseArgs(argv) {
  const valueFlags = new Set(['path', 'env', 'skills-dir']);
  const opts = { path: '.', env: 'test', jenkins: false, json: false, skillsDir: path.resolve(here, '..', '..') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new StatusError(`未知参数：${a}\n${USAGE}`);
    const key = a.slice(2);
    if (!valueFlags.has(key) && key !== 'jenkins' && key !== 'json') throw new StatusError(`未知参数：${a}\n${USAGE}`);
    if (valueFlags.has(key)) {
      if (i + 1 >= argv.length || String(argv[i + 1]).startsWith('--')) throw new StatusError(`--${key} 缺少取值\n${USAGE}`);
      opts[key === 'skills-dir' ? 'skillsDir' : key] = argv[++i];
    } else opts[key] = true;
  }
  if (opts.path.trim() === '') throw new StatusError(`--path 不能为空\n${USAGE}`);
  opts.path = path.resolve(opts.path);
  if (!ENVS.includes(opts.env)) throw new StatusError(`--env 须为 ${ENVS.join('|')}\n${USAGE}`);
  opts.skillsDir = path.resolve(opts.skillsDir);
  return opts;
}

// 兄弟技能脚本的默认位置：插件 skills/ 目录下的同名技能；--skills-dir 可改（测试与脚手架用）
export function siblingPaths(skillsDir) {
  return {
    svn: path.join(skillsDir, 'tool-svn-release', 'scripts', 'svn-release.mjs'),
    config: path.join(skillsDir, 'tool-config-export', 'scripts', 'config-export.mjs'),
    jenkins: path.join(skillsDir, 'tool-jenkins-release', 'scripts', 'jenkins.sh'),
  };
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout || '', stderr: (r.stderr || '').trim(), error: r.error ? r.error.message : '' };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// 接入状态：优先读 ci/release-manifest.json（项目、布局、默认分支、各组件的 Jenkinsfile 与 Job 名）；
// 没有清单时只看根目录的 ci/Jenkinsfile 与 deploy/project.json
export function onboardingState(root) {
  const state = { root, name: path.basename(root), onboarded: false, manifest: false, missing: [], components: [], layout: '', defaultBranch: '', project: '' };
  const manifest = readJson(path.join(root, 'ci', 'release-manifest.json'));
  if (!manifest || typeof manifest !== 'object') {
    state.missing.push('ci/release-manifest.json');
    const jenkinsfile = fs.existsSync(path.join(root, 'ci', 'Jenkinsfile'));
    const projectJson = fs.existsSync(path.join(root, 'deploy', 'project.json'));
    if (!jenkinsfile) state.missing.push('ci/Jenkinsfile');
    if (!projectJson) state.missing.push('deploy/project.json');
    state.onboarded = jenkinsfile && projectJson;
    if (state.onboarded) {
      const pj = readJson(path.join(root, 'deploy', 'project.json'));
      state.project = pj && typeof pj.project === 'string' ? pj.project : state.name;
      state.components.push({ component: pj && typeof pj.component === 'string' ? pj.component : '', componentDir: '', buildJenkinsfile: 'ci/Jenkinsfile', jobs: null });
    }
    return state;
  }
  state.manifest = true;
  state.project = typeof manifest.project === 'string' ? manifest.project : state.name;
  state.layout = typeof manifest.repoLayout === 'string' ? manifest.repoLayout : '';
  state.defaultBranch = typeof manifest.defaultBranch === 'string' ? manifest.defaultBranch : '';
  const components = Array.isArray(manifest.components) ? manifest.components : [];
  for (const c of components) {
    if (!c || typeof c !== 'object') continue;
    const componentDir = typeof c.componentDir === 'string' ? c.componentDir : '';
    const buildJenkinsfile = typeof c.buildJenkinsfile === 'string' ? c.buildJenkinsfile : 'ci/Jenkinsfile';
    const dir = componentDir ? path.join(root, componentDir) : root;
    if (!fs.existsSync(path.join(root, buildJenkinsfile))) state.missing.push(buildJenkinsfile);
    if (!fs.existsSync(path.join(dir, 'deploy', 'project.json'))) state.missing.push(rel(path.join(componentDir || '.', 'deploy', 'project.json')));
    state.components.push({ component: String(c.component || ''), componentDir, buildJenkinsfile, jobs: c.jobs && typeof c.jobs === 'object' ? c.jobs : null });
  }
  if (!components.length) state.missing.push('ci/release-manifest.json 的 components');
  state.onboarded = state.missing.length === 0 && components.length > 0;
  return state;
}

// SVN 段：tool-svn-release 的 status --json（它在有冲突或落后远端时退出码为 2，但 JSON 照常输出；是否落后由它用 svn status -u 判断）
export function svnSection(script, wcPath) {
  if (!fs.existsSync(script)) return { available: false, reason: '缺少 tool-svn-release 的脚本（svn-release.mjs）' };
  const r = run(process.execPath, [script, 'status', '--path', wcPath, '--json']);
  if (r.error) return { available: false, reason: `无法启动 svn-release.mjs：${r.error}` };
  const out = (r.stdout || '').trim();
  const start = out.indexOf('{');
  if ((r.status !== 0 && r.status !== 2) || start < 0) return { available: false, reason: reasonOf(r.stderr, r.stdout, `svn-release.mjs status 退出码 ${r.status}`) };
  try {
    const j = JSON.parse(out.slice(start));
    return {
      available: true, url: String(j.url || ''), revision: Number(j.revision) || 0,
      remoteRevision: Number.isFinite(Number(j.remoteRevision)) && j.remoteRevision !== null ? Number(j.remoteRevision) : null,
      behind: !!j.behind, behindKnown: j.behindKnown !== false, outdatedCount: Array.isArray(j.outdated) ? j.outdated.length : 0,
      layout: String(j.layout || ''), pendingCount: Number(j.pendingCount) || 0,
      conflictCount: Number(j.conflictCount) || 0, rejectedCount: Number(j.rejectedCount) || 0,
    };
  } catch (e) {
    return { available: false, reason: `svn-release.mjs status 的输出不是 JSON：${e.message}` };
  }
}

// 配置段：解析 tool-config-export 的 check 输出（每行「[宿主] …」，只含键名）
export function parseConfigCheck(text) {
  const hosts = new Map();
  const ensure = host => {
    if (!hosts.has(host)) hosts.set(host, { host, state: 'ok', requiredMissing: [], optionalMissing: [] });
    return hosts.get(host);
  };
  const keys = s => String(s || '').split(/[、,，\s]+/).map(k => k.trim()).filter(Boolean);
  for (const raw of String(text || '').split(/\r?\n/)) {
    const m = /^\[([^\]]+)\]\s*(.*)$/.exec(raw.trim());
    if (!m) continue;
    const h = ensure(m[1]);
    let mm;
    if (/^缺少填写件/.test(m[2])) h.state = 'missing';
    else if (/^没有配置键/.test(m[2])) h.state = 'nokeys';
    else if ((mm = /^必填未填（\d+）：(.*)$/.exec(m[2]))) { h.state = 'unfilled'; h.requiredMissing = keys(mm[1]); }
    else if ((mm = /^可选未填（\d+）：(.*)$/.exec(m[2]))) h.optionalMissing = keys(mm[1]);
  }
  return [...hosts.values()];
}

export function configSection(script, root, env) {
  const out = { available: true, env, hosts: [], ready: false, reason: '', handover: fs.existsSync(path.join(root, 'deploy', `config-handover-${env}.md`)) };
  if (!fs.existsSync(script)) return { ...out, available: false, reason: '缺少 tool-config-export 的脚本（config-export.mjs）' };
  const r = run(process.execPath, [script, 'check', '--env', env, '--dir', root]);
  if (r.error) return { ...out, available: false, reason: `无法启动 config-export.mjs：${r.error}` };
  out.hosts = parseConfigCheck(r.stdout);
  if (r.status !== 0 && !out.hosts.length) return { ...out, reason: reasonOf(r.stderr, r.stdout, `config-export.mjs check 退出码 ${r.status}`) };
  // 必填未填或缺填写件时 check 退出 1；这两个状态都算「配置未就绪」，不是脚本故障。没有配置键（零配置项目）算就绪
  out.ready = r.status === 0 && out.hosts.length > 0 && out.hosts.every(h => h.state === 'ok' || h.state === 'nokeys');
  return out;
}

// Jenkins 段：解析 tool-jenkins-release 的 status / pending-input 文本输出
export function parseJenkinsStatus(text) {
  const out = { number: null, status: '', url: '', description: '', revision: '' };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const m = /^(构建号|状态|地址|描述|参数)：(.*)$/.exec(raw.trim());
    if (!m) continue;
    const value = m[2].trim();
    if (m[1] === '构建号') out.number = Number(value.replace(/^#/, '')) || null;
    else if (m[1] === '状态') out.status = value;
    else if (m[1] === '地址') out.url = value;
    else if (m[1] === '描述') out.description = value;
    else {
      const rev = /(?:^|\s)REVISION=(\S+)/.exec(value);
      if (rev) out.revision = rev[1];
    }
  }
  return out;
}
export function parsePendingInput(text) {
  const m = /有待审批输入：(\S+)/.exec(String(text || ''));
  return m ? { pending: true, url: m[1] } : { pending: false, url: '' };
}

// 普通组件的发布 Job 是 deploy，小程序（appType miniapp-wechat）是 upload；两者都没有说明清单不完整
const releaseJob = c => (c.jobs && (c.jobs.deploy || c.jobs.upload)) || '';

export function jenkinsSection(script, project, env) {
  const out = { requested: true, available: false, reason: '', items: [] };
  if (!fs.existsSync(script)) return { ...out, reason: '缺少 tool-jenkins-release 的脚本（jenkins.sh）' };
  if (!project.components.length || project.components.some(c => !c.jobs || !c.jobs.build || !releaseJob(c))) {
    return { ...out, reason: 'ci/release-manifest.json 里没有完整的 components[].jobs（build 与 deploy / upload），不知道该查哪个 Job' };
  }
  for (const c of project.components) {
    const build = run('bash', [script, 'status', '--job', c.jobs.build]);
    const item = { component: c.component, jobs: c.jobs, build: null, pendingInput: null, note: '', error: '' };
    if (build.status === 0 && /构建号：#\d+/.test(build.stdout)) item.build = parseJenkinsStatus(build.stdout);
    else if (build.status === 0 && /还没有构建记录/.test(build.stdout + build.stderr)) item.note = '构建 Job 还没有构建记录';
    else {
      // 查询失败（凭据没配、Job 不存在、连不上）不算「没有构建」：整个 Jenkins 段按未检查处理，不参与下一步判断
      item.error = `查询构建状态失败：${reasonOf(build.stderr, build.stdout, `退出码 ${build.status}`)}`;
      out.items.push(item);
      continue;
    }
    // 只有部署 Job 有审批环节；小程序的上传 Job 不设审批，不查待审批输入
    if (c.jobs.deploy) {
      const pending = run('bash', [script, 'pending-input', '--job', c.jobs.deploy]);
      if (pending.status === 0) item.pendingInput = parsePendingInput(pending.stdout);
      else item.error = `查询待审批输入失败：${reasonOf(pending.stderr, pending.stdout, `退出码 ${pending.status}`)}`;
    }
    out.items.push(item);
  }
  // 每个组件都查到了才算这一段可用；任一组件查询失败就整段降级，免得把「没查到」当成「没有构建」
  out.available = out.items.length > 0 && out.items.every(i => !i.error);
  if (!out.available) out.reason = out.items.map(i => i.error).find(Boolean) || '';
  return out;
}

// 建议下一步：按「接入 → 提交 → 配置 → 构建 → 发布」取第一个没完成的；阻断项与提醒单列。
// 修订号只在「提醒」里比，不参与判断：工作副本是混合修订号时，根目录的修订号可能小于刚提交的修订号，
// 要发的修订号以 tool-svn-release 提交回报的为准。
export function decide({ project, svn, config, jenkins }) {
  const blockers = [];
  const notes = [];
  if (!project.onboarded) return { next: 'onboard', blockers, notes };
  if (svn.available) {
    if (svn.conflictCount) blockers.push(`SVN 工作副本有 ${svn.conflictCount} 项冲突，先解决再提交`);
    if (svn.rejectedCount) blockers.push(`待提交里有 ${svn.rejectedCount} 个不该入库的文件（密钥 / 环境配置），先移出工作副本或补忽略规则`);
    if (svn.behind) blockers.push(`工作副本落后于远端（${svn.outdatedCount || '若干'} 处更新还没取回），先 svn update`);
  }
  if (config.available && !config.ready && config.hosts.some(h => h.state !== 'ok' && h.state !== 'nokeys')) {
    const hosts = config.hosts.filter(h => h.state !== 'ok' && h.state !== 'nokeys');
    const n = hosts.reduce((s, h) => s + (h.state === 'missing' ? 1 : h.requiredMissing.length), 0);
    blockers.push(`环境 ${config.env} 的必填配置未就绪（${hosts.map(h => h.host).join('、')} 共 ${n} 项），由人在编辑器里填写填写件`);
  }
  if (svn.available && (svn.pendingCount > 0 || svn.conflictCount > 0)) return { next: 'commit', blockers, notes };
  if (config.available && !config.ready) return { next: 'config', blockers, notes };
  if (jenkins && jenkins.requested && jenkins.available) {
    const builds = jenkins.items.filter(i => i.build);
    if (!builds.length || builds.some(b => b.build.status !== 'SUCCESS')) return { next: 'build', blockers, notes };
    // 走到这里时工作副本没有待提交改动、也不落后：它的内容就是远端这条路径最后一次改动（混合修订号时根目录的修订号偏小，不能拿它比）
    const wcRevision = svn.available ? (svn.remoteRevision !== null && svn.remoteRevision !== undefined ? svn.remoteRevision : svn.revision) : null;
    if (wcRevision !== null && builds.some(b => b.build.revision && Number(String(b.build.revision).replace(/^r/, '')) !== wcRevision)) {
      notes.push(`最近构建的 REVISION 与工作副本当前内容（r${wcRevision}）不同：要发的是刚提交的修订号就重新构建，发已有的构建就不用`);
    }
  }
  return { next: 'release', blockers, notes };
}

export const NEXT_LABEL = {
  onboard: '先接入发布标准（任务 deploy-onboard，加载 tool-deploy-standard）',
  commit: '先提交改动拿到修订号（任务 svn-release，加载 tool-svn-release）',
  config: '先准备配置：生成 / 填写 / 检查填写件并导出交接单（任务 deploy-config，加载 tool-config-export）',
  build: '先构建：还没有成功的构建（任务 release，加载 tool-jenkins-release）',
  release: '没有待提交改动、配置就绪，可以按场景进入构建 / 部署（任务 release）',
};

export function render(report) {
  const { project, svn, config, jenkins } = report;
  const decision = { next: report.next, blockers: report.blockers || [], notes: report.notes || [] };
  const lines = [];
  // 项目名以清单 / project.json 里的 project 为准；工作副本目录名（wc、trunk 之类）只在它不一样时顺带写出
  const title = project.project && project.project !== project.name ? `${project.project}（目录 ${project.name}）` : project.name;
  lines.push(`项目：${title}（${rel(project.root)}）`);
  if (project.onboarded) {
    const source = project.manifest ? '按 ci/release-manifest.json' : '没有 ci/release-manifest.json，按根目录的 ci/Jenkinsfile 与 deploy/project.json 判断';
    const comps = project.components.map(c => c.component).filter(Boolean);
    const facts = [`组件 ${comps.join('、') || '（未写名）'}`];
    if (project.layout) facts.push(`布局 ${project.layout}`);
    if (project.defaultBranch) facts.push(`默认分支 ${project.defaultBranch}`);
    lines.push(`接入：已接入发布标准（${source}）；${facts.join('；')}`);
  } else lines.push(`接入：未接入（缺 ${project.missing.join('、')}）`);
  if (svn.available) {
    const remote = svn.remoteRevision !== null && svn.remoteRevision !== undefined ? `，远端该路径最后改动 r${svn.remoteRevision}` : '';
    const behindNote = !svn.behindKnown ? '；远端不可达，未检查是否落后' : svn.behind ? `（本地落后${svn.outdatedCount ? ` ${svn.outdatedCount} 处` : ''}）` : '';
    const layout = svn.layout ? `；${svn.layout === 'trunk' ? 'trunk' : svn.layout} 布局` : '';
    lines.push(`SVN：${svn.url || '（读不到 URL）'}；修订号 r${svn.revision}${remote}${behindNote}${layout}；待提交 ${svn.pendingCount} 项，冲突 ${svn.conflictCount} 项，不该入库 ${svn.rejectedCount} 项`);
  } else lines.push(`SVN：未检查——${svn.reason}`);
  if (!config.available) lines.push(`配置（${config.env}）：未检查——${config.reason}`);
  else if (!config.hosts.length) lines.push(`配置（${config.env}）：未检查——${config.reason || '没有可检查的宿主'}`);
  else {
    const parts = config.hosts.map(h => h.state === 'missing' ? `${h.host} 缺少填写件`
      : h.state === 'unfilled' ? `${h.host} 必填未填 ${h.requiredMissing.length} 项：${h.requiredMissing.join('、')}`
        : h.state === 'nokeys' ? `${h.host} 没有配置键（不需要填写件与交接单）`
          : `${h.host} 必填项已填齐${h.optionalMissing.length ? `，可选未填 ${h.optionalMissing.length} 项` : ''}`);
    lines.push(`配置（${config.env}）：${parts.join('；')}；交接单${config.handover ? '已' : '未'}导出`);
  }
  if (!jenkins.requested) lines.push('Jenkins：未检查（加 --jenkins 查最近构建与待审批输入，需要已配置发布凭据）');
  else if (!jenkins.available) lines.push(`Jenkins：未检查——${jenkins.reason}`);
  else for (const i of jenkins.items) {
    const b = i.build;
    const build = b ? `最近构建 #${b.number} ${b.status}${b.revision ? `（REVISION=${b.revision}）` : ''}` : '没有构建记录';
    const pending = i.pendingInput ? (i.pendingInput.pending ? `部署 Job 有待审批输入：${i.pendingInput.url}` : '部署 Job 没有待审批输入')
      : (i.jobs && i.jobs.upload && !i.jobs.deploy ? '上传 Job 不设审批' : '');
    lines.push(`Jenkins：${i.component} — ${[build, pending, i.note].filter(Boolean).join('；')}`);
  }
  if (decision.blockers.length) {
    lines.push('阻断项：');
    for (const b of decision.blockers) lines.push(`  - ${b}`);
  }
  for (const n of decision.notes) lines.push(`提醒：${n}`);
  lines.push(`建议下一步：${NEXT_LABEL[decision.next]}${decision.blockers.length ? '（先处理上面的阻断项）' : ''}`);
  return lines.join('\n');
}

export function collect(opts) {
  const scripts = siblingPaths(opts.skillsDir);
  const project = onboardingState(opts.path);
  const svn = svnSection(scripts.svn, opts.path);
  const config = configSection(scripts.config, opts.path, opts.env);
  const jenkins = opts.jenkins ? jenkinsSection(scripts.jenkins, project) : { requested: false, available: false, reason: '', items: [] };
  const decision = decide({ project, svn, config, jenkins });
  return { ok: true, version: VERSION, project, svn, config, jenkins, next: decision.next, blockers: decision.blockers, notes: decision.notes };
}

export function main(argv = process.argv.slice(2)) {
  let opts;
  try { opts = parseArgs(argv); }
  catch (e) {
    if (!(e instanceof StatusError)) throw e;
    console.error(`错误：${e.message}`);
    return 1;
  }
  if (!fs.existsSync(opts.path) || !fs.statSync(opts.path).isDirectory()) {
    console.error(`错误：工作副本目录不存在：${opts.path}`);
    return 1;
  }
  const report = collect(opts);
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else console.log(render(report));
  return report.blockers.length ? 2 : 0;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exit(main());

