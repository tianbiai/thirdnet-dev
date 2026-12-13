#!/usr/bin/env node
// 发版断言：本地插件布局符合 Claude Code 约定——钩子必须在 <插件根>/hooks/hooks.json，
// .claude-plugin/ 只放 plugin.json 清单。thirdnet-fullstack ≤2.55.1 曾因钩子放在
// .claude-plugin/hooks/ 而整组静默失效（Claude Code 从不读取该位置），此脚本防止复发。
// 另断言 thirdnet-fullstack 版本号在 plugin.json / marketplace 条目 / 协调技能 frontmatter /
// README.md / 仓库根 CLAUDE.md 五处一致（2.55.3 曾出现 CLAUDE.md 版本引用滞后）。
// 另断言清单里对象形 source 的条目结构合法（规则见 check-layout-rules.mjs，带测试 check-layout.test.mjs），
// 以及合规门放行的外部技能名单 ↔ marketplace 外部条目 ↔ 插件内无残留副本。
// 另断言自有技能计数：skills/ 目录数 ↔ 六处文档里的「N 个自有技能」（新增技能时漏改此前不会报错）。
// 用法：在仓库根运行 node scripts/check-layout.mjs；失败时退出码 1。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { EXTERNAL_SKILLS } from '../plugins/thirdnet-fullstack/hooks/skill-gate.mjs';
import { externalSourceError, skillCountErrors } from './check-layout-rules.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const marketplace = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin/marketplace.json'), 'utf8'));
const localPlugins = (marketplace.plugins || []).filter(p => typeof p.source === 'string' && p.source.startsWith('./'));

let fail = 0;
for (const p of localPlugins) {
  const dir = path.resolve(repoRoot, p.source);
  const name = p.name;
  const manifestOk = fs.existsSync(path.join(dir, '.claude-plugin/plugin.json')) || fs.existsSync(path.join(dir, 'plugin.json'));
  if (!manifestOk) { console.error(`FAIL ${name}: 找不到 plugin.json 清单（.claude-plugin/plugin.json 或根 plugin.json）`); fail++; }
  const deadHooks = path.join(dir, '.claude-plugin/hooks');
  if (fs.existsSync(deadHooks)) {
    console.error(`FAIL ${name}: 存在 .claude-plugin/hooks/ ——Claude Code 不读取该位置，钩子会静默失效！应移至插件根 hooks/`);
    fail++;
  }
  const hooksFile = path.join(dir, 'hooks/hooks.json');
  if (fs.existsSync(hooksFile)) {
    const text = fs.readFileSync(hooksFile, 'utf8');
    let jsonOk = true;
    try { JSON.parse(text); } // 顺带断言合法 JSON
    catch (e) { jsonOk = false; console.error(`FAIL ${name}: hooks/hooks.json 不是合法 JSON —— ${e.message}`); fail++; }
    if (text.includes('.claude-plugin/hooks')) {
      console.error(`FAIL ${name}: hooks/hooks.json 内仍引用 .claude-plugin/hooks 路径`);
      fail++;
    }
    if (jsonOk) console.log(`OK   ${name}: hooks/hooks.json 位于插件根且合法`);
  } else {
    console.log(`OK   ${name}: 无钩子（hooks/hooks.json 不存在，跳过钩子断言）`);
  }
}

// ---- 版本号同步断言（thirdnet-fullstack：plugin.json / marketplace 条目 / 协调技能 frontmatter / README / 仓库根 CLAUDE.md）----
const tf = localPlugins.find(p => p.name === 'thirdnet-fullstack');
if (tf) {
  const dir = path.resolve(repoRoot, tf.source);
  try {
    const v = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin/plugin.json'), 'utf8')).version;
    const mism = [];
    if (tf.version !== v) mism.push(`marketplace 条目 version=${tf.version}`);
    const skillText = fs.readFileSync(path.join(dir, 'skills/thirdnet-fullstack/SKILL.md'), 'utf8');
    const fm = skillText.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    const fmVer = fm && fm[1].match(/version:\s*"([^"]+)"/);
    if (!fmVer || fmVer[1] !== v) mism.push(`协调技能 frontmatter metadata.version=${fmVer ? fmVer[1] : '未找到'}`);
    const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    if (!readme.includes(v)) mism.push(`README.md 版本行未包含 ${v}`);
    const claudeMd = fs.readFileSync(path.join(repoRoot, 'CLAUDE.md'), 'utf8');
    if (!claudeMd.includes(`（v${v}）`)) mism.push(`仓库根 CLAUDE.md 版本引用未更新（应含「（v${v}）」）`);
    if (mism.length) {
      console.error(`FAIL 版本同步: plugin.json=${v}，不一致 → ${mism.join('；')}`);
      fail++;
    } else {
      console.log(`OK   版本同步: thirdnet-fullstack ${v}（plugin.json / marketplace 条目 / 协调技能 frontmatter / README / CLAUDE.md）`);
    }
  } catch (e) {
    console.error(`FAIL 版本同步: 读取失败 ${e.message}`);
    fail++;
  }
}
// ---- 自有技能计数断言：skills/ 下带 SKILL.md 的目录数 = 六处文档里写的「N 个自有技能」----
if (tf) {
  const dir = path.resolve(repoRoot, tf.source);
  try {
    const skillsDir = path.join(dir, 'skills');
    const actual = fs.readdirSync(skillsDir, { withFileTypes: true })
      .filter(e => e.isDirectory() && fs.existsSync(path.join(skillsDir, e.name, 'SKILL.md'))).length;
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin/plugin.json'), 'utf8'));
    const readRepo = file => fs.readFileSync(path.join(repoRoot, file), 'utf8');
    const errors = skillCountErrors(actual, {
      'plugin.json description': manifest.description,
      'marketplace 条目 description': tf.description,
      '插件 README.md': fs.readFileSync(path.join(dir, 'README.md'), 'utf8'),
      '仓库根 README.md': readRepo('README.md'),
      '仓库根 CLAUDE.md': readRepo('CLAUDE.md'),
      '全栈开发手册.md': readRepo('全栈开发手册.md'),
    });
    if (errors.length) {
      for (const e of errors) console.error(`FAIL 自有技能计数: ${e}（skills/ 下带 SKILL.md 的目录共 ${actual} 个）`);
      fail++;
    } else {
      console.log(`OK   自有技能计数: ${actual}（skills/ 目录数 = plugin.json / marketplace 条目 / 插件 README / 仓库根 README / 仓库根 CLAUDE.md / 全栈开发手册）`);
    }
  } catch (e) {
    console.error(`FAIL 自有技能计数: 读取失败 ${e.message}`);
    fail++;
  }
}
// ---- 外部条目结构断言：清单里所有对象形 source 的条目（含 superpowers 等非名单条目）都须是本仓库用到的两种形态 ----
// 拼错一个字段要等用户装不上才会被发现，所以在发版前拦住
let extFail = 0;
for (const p of marketplace.plugins || []) {
  if (!p || !p.source || typeof p.source !== 'object') continue;
  const err = externalSourceError(p);
  if (err) { console.error(`FAIL ${p.name}: source 结构不合法——${err}`); fail++; extFail++; }
}
// ---- 外部技能一致性断言：合规门放行的外部技能名单 ↔ marketplace 外部条目 ↔ 插件内无残留副本 ----
for (const name of EXTERNAL_SKILLS) {
  const entry = (marketplace.plugins || []).find(p => p.name === name && p.source && typeof p.source === 'object');
  if (!entry) { console.error(`FAIL 外部技能 ${name}: marketplace.json 没有对应的外部条目（source 须为对象形式且结构合法），/plugin install ${name}@thirdnet-plugins 会失败`); fail++; extFail++; }
  if (fs.existsSync(path.join(repoRoot, 'plugins/thirdnet-fullstack/skills', name))) { console.error(`FAIL 外部技能 ${name}: plugins/thirdnet-fullstack/skills/ 下仍有内置副本，应已删除`); fail++; extFail++; }
}
if (extFail === 0) console.log(`OK   外部技能名单: ${[...EXTERNAL_SKILLS].join(' / ')}`);
if (fail) { console.error(`\n${fail} 项布局检查未通过`); process.exit(1); }
console.log('插件布局检查全部通过');
