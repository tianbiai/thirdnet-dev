#!/usr/bin/env node
// 试验台插件安装辅助：从 Jenkins 的 JSON 接口结果里算缺哪些插件、依赖闭包是什么、装到哪一步了。
// 供 lib.sh 的 plugins_ensure 调用；零依赖，只读 JSON 文件。
//   missing <pluginManager.json> <plugin...>      输出当前未生效的插件名（空格分隔）
//   closure <updateSite.json> <plugin...>         输出完整依赖闭包的 id=version 行（含入参）
//   status  <updateCenter.json> <plugin...>       输出 ok | pending | fail <原因>
import fs from 'fs';

const [cmd, file, ...plugins] = process.argv.slice(2);
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));

if (cmd === 'missing') {
  const data = readJson(file);
  const active = new Set((data.plugins || []).filter(p => p.enabled !== false && !p.hasDynamicLoadException && p.active !== false).map(p => p.shortName || p.shortname));
  const missing = plugins.filter(p => !active.has(p));
  process.stdout.write(missing.join(' '));
  process.exit(0);
}

if (cmd === 'closure') {
  const data = readJson(file);
  const availables = data.availables || [];
  const byName = new Map(availables.map(p => [p.name, p]));
  const versionOf = new Map(availables.map(p => [p.name, p.version]));
  const result = new Map();
  const queue = [...plugins];
  while (queue.length) {
    const name = queue.shift();
    if (result.has(name)) continue;
    const pkg = byName.get(name);
    if (!pkg) {
      console.error(`更新站里找不到插件：${name}`);
      process.exit(1);
    }
    result.set(name, pkg.version || versionOf.get(name));
    for (const dep of Object.keys(pkg.dependencies || {})) {
      if (!result.has(dep)) queue.push(dep);
    }
  }
  for (const [name, version] of result) console.log(`${name}=${version}`);
  process.exit(0);
}

if (cmd === 'status') {
  const data = readJson(file);
  const latest = new Map();
  for (const job of data.jobs || []) {
    if (job.type !== 'InstallationJob' && !String(job._class || '').includes('InstallationJob')) continue;
    if (!job.name) continue;
    latest.set(job.name, job);
  }
  const failed = [];
  for (const [name, job] of latest) {
    const st = job.status;
    if (!st) continue;
    // 排队 / 下载中的状态 type 是 Pending/Running，success 此时也是 false；只有 Failed 或带 error 才算失败
    if (st.success === true) continue;
    const type = String(st.type || '');
    if (type.includes('Failed') || st.error) {
      const msg = typeof st.error === 'string' ? st.error : (st.error && (st.error.message || JSON.stringify(st.error))) || type;
      failed.push(`${name}: ${msg}`);
    }
  }
  if (failed.length) {
    process.stdout.write('fail ' + failed.join('; '));
    process.exit(0);
  }
  const notDone = plugins.filter(name => {
    const job = latest.get(name);
    return !job || !job.status || job.status.success !== true;
  });
  if (data.restartRequiredForCompletion && notDone.length === 0) {
    process.stdout.write('ok');
    process.exit(0);
  }
  if (notDone.length === 0) {
    process.stdout.write('ok');
    process.exit(0);
  }
  process.stdout.write('pending ' + notDone.join(' '));
  process.exit(0);
}

console.error('用法：plugins-ensure.mjs missing|closure|status <json> <plugin...>');
process.exit(2);
