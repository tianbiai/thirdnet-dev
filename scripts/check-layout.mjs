#!/usr/bin/env node
// 发版断言：本地插件布局符合 Claude Code 约定——钩子必须在 <插件根>/hooks/hooks.json，
// .claude-plugin/ 只放 plugin.json 清单。thirdnet-fullstack ≤2.55.1 曾因钩子放在
// .claude-plugin/hooks/ 而整组静默失效（Claude Code 从不读取该位置），此脚本防止复发。
// 另断言 thirdnet-fullstack 版本号在 plugin.json / marketplace 条目 / 入口技能 frontmatter /
// README.md / 仓库根 CLAUDE.md 五处一致（2.55.3 曾出现 CLAUDE.md 版本引用滞后）；插件 README 的版本行按格式断言
// （插件版本与 marketplace 顶层 metadata.version 各占一位，根 README 的两处引用同步），CHANGELOG 首个版本标题
// 须等于 plugin.json 的版本、同一版本不得有两个标题（2.20.0 曾记了两次）；首个版本条目须含「### 测试」与「### 未验证」
// 两节（4.4.1 起：4.4.0 的条目只有 Added / Changed / Fixed，事后读变更记录答不出「验证到哪一步」）。
// 另断言清单里对象形 source 的条目结构合法（规则见 check-layout-rules.mjs，带测试 check-layout.test.mjs），
// 以及合规门放行的外部技能名单 ↔ marketplace 外部条目 ↔ 插件内无残留副本。
// 另断言自有技能计数：skills/ 目录数 ↔ 六处文档里的「N 个自有技能」（新增技能时漏改此前不会报错）。
// 另断言 JSON 无重复键（marketplace.json、plugin.json、hooks.json）、技能入口 frontmatter 的 name 等于目录名、
// 技能正文与 references/ 里指向 .md 的相对链接目标存在、仓库根 README 的技能版本行与技能版本一致。
// 另断言过期说法：技能 / 子代理 / 仓库级文档（含新人手册 docs/new-hire-manual 的各章与《截图清单》）、清单与钩子的 description、
// prompt 型钩子的提示词里不得再出现已纠正的旧口径（框架改了、插件没跟上的那几类，规则见 check-layout-rules.mjs 的 STALE_CLAIM_RULES）。
// 另断言不写死（4.2.1，VOLATILE_FACT_RULES）：随框架 / 模板发版变化的事实——底座规模与耗时、「现行基线」式的版本说法、
// 手册里的清单计数——只许出现在各自的快照 / 归属文件（规模在 flow-test 的 ts-test-index.md，基线在 framework-guide「校准基线」），别处写死即 FAIL。
// 另断言路由清单：带合规门钩子的本地插件须有可读取的合法 routing.json（合规门的规则与外部技能名单由它派生）。
// 另断言技能体系结构（4.0.0）：routing.json 自身合法（分层、环节、任务、模块、合规门规则引用），入口技能三张表与清单一致，
// 发布编排（4.2.0：flow-release 的场景编排表里的任务 id 都在清单的 tasks 里），
// 技能写作约定（描述 ≤ 300 字符、以「。」结尾且恰好三句、阶段技能以「环节 N·」开头、阶段七个与模块三个固定标题），
// 执行规则一致（flow-backend / flow-frontend 逐字相同），插件 README 分层与 layers 一致；
// 另断言环境信息（4.3.1）：IPv4 字面量与具体项目名不进技能与 deploy-framework 的文本文件（规则 ENV_INFO_RULES，4.4.0 扩充项目名单）。
// 另断言宿主中立（4.4.0）：技能目录与 agents 里不写「Task 工具」、技能正文命令里不用 ${CLAUDE_PLUGIN_ROOT}、别的技能不出现自己 svn commit -m 的步骤
// （规则 HOST_NEUTRAL_RULES）；另断言篇幅预算（4.4.0）：每个技能的入口正文与参考文件字符数不超过 SKILL_SIZE_BUDGET。
// 同一扫描范围里另查规则的单一出处（九条内容只许出现在归属文件）与 23 个旧技能名（迁移对照表与更新日志的历史行除外）。
// 用法：在仓库根运行 node scripts/check-layout.mjs；失败时退出码 1。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { EXTERNAL_SKILLS } from '../plugins/thirdnet-fullstack/hooks/skill-gate.mjs';
import { externalSourceError, skillCountErrors, duplicateJsonKeys, frontmatterNameError, frontmatterVersion, frontmatterDuplicateKeyError, markdownDocLinks, readmeSkillVersionErrors, versionRefErrors, changelogVersionErrors, changelogSectionsErrors, staleClaimErrors, singleSourceErrors, volatileFactErrors, envInfoErrors, inEnvScan, routingErrors, brainTableErrors, releaseFlowErrors, writingConventionErrors, executionRuleSyncErrors, orphanReferenceErrors, pluginReadmeLayerErrors, hostNeutralErrors, skillSizeErrors, skillSizeBudgetStaleErrors, SKILL_SIZE_BUDGET, canaryCases, canaryCasesErrors } from './check-layout-rules.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const marketplace = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin/marketplace.json'), 'utf8'));
const localPlugins = (marketplace.plugins || []).filter(p => typeof p.source === 'string' && p.source.startsWith('./'));
const relPosix = file => path.relative(repoRoot, file).split(path.sep).join('/');
// 目录下全部 .md（跳过 node_modules 与 evals——后者是带日期的评审记录；各级 CHANGELOG.md 是历史条目，同样不改也不查）
const mdFilesUnder = (dir, skip = ['node_modules', 'evals']) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? (skip.includes(e.name) ? [] : mdFilesUnder(p, skip)) : (e.name.endsWith('.md') && e.name !== 'CHANGELOG.md' ? [p] : []);
});
// 目录下全部文件（不做筛选；「环境信息」由 inEnvScan 决定扫不扫）
const allFilesUnder = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? allFilesUnder(p) : [p];
});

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
// ---- 路由清单断言：带合规门钩子（hooks/skill-gate.mjs）的本地插件须有可读取的合法 routing.json ----
// 合规门的「路径 → 必需技能」规则与外部技能名单由它派生；读不到时 EXTERNAL_SKILLS 是空集合，
// 下面的「外部技能名单」断言会静默通过，所以这里单独拦住
for (const p of localPlugins) {
  const dir = path.resolve(repoRoot, p.source);
  if (!fs.existsSync(path.join(dir, 'hooks/skill-gate.mjs'))) continue;
  const file = path.join(dir, 'routing.json');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { console.error(`FAIL routing: ${relPosix(file)} 读取失败 —— ${e.message}`); fail++; continue; }
  let routing;
  try { routing = JSON.parse(text); console.log(`OK   routing: ${relPosix(file)} 可读取且是合法 JSON`); }
  catch (e) { console.error(`FAIL routing: ${relPosix(file)} 不是合法 JSON —— ${e.message}`); fail++; continue; }
  // 清单可读之后比六组结构（4.0.0；发布编排 4.2.0）：清单自身、入口技能三张表、发布编排、技能写作约定、执行规则一致、插件 README 分层；规则与测试在 scripts/
  const readOrEmpty = f => fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  const skillsDir = path.join(dir, 'skills');
  const skillNames = fs.existsSync(skillsDir)
    ? fs.readdirSync(skillsDir, { withFileTypes: true }).filter(e => e.isDirectory() && fs.existsSync(path.join(skillsDir, e.name, 'SKILL.md'))).map(e => e.name)
    : [];
  const brain = Array.isArray(routing?.layers?.brain) ? routing.layers.brain[0] : 'thirdnet-fullstack';
  const allSkillTexts = Object.fromEntries(skillNames.map(n => [n, readOrEmpty(path.join(skillsDir, n, 'SKILL.md'))]));
  const groups = [
    ['routing', routingErrors(routing, skillNames)],
    ['大脑一致', brainTableErrors(readOrEmpty(path.join(skillsDir, brain, 'SKILL.md')), routing)],
    ['发布编排', releaseFlowErrors(allSkillTexts['flow-release'] ?? '', routing)],
    ['写作约定', writingConventionErrors(allSkillTexts, routing)],
    ['执行规则一致', executionRuleSyncErrors(allSkillTexts)],
    ['插件 README 分层', pluginReadmeLayerErrors(readOrEmpty(path.join(dir, 'README.md')), routing?.layers)],
  ].filter(([, list]) => list.length > 0);
  for (const [label, list] of groups) for (const e of list) console.error(`FAIL ${label}: ${e}`);
  if (groups.length === 0) console.log(`OK   技能体系结构: routing.json 结构、入口技能三张表、发布编排、技能写作约定、执行规则一致、插件 README 分层互相对得上（${skillNames.length} 个技能）`);
  else fail++;
}

// ---- 版本号同步断言（thirdnet-fullstack：plugin.json / marketplace 条目 / 入口技能 frontmatter / README / 仓库根 CLAUDE.md）----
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
    if (!fmVer || fmVer[1] !== v) mism.push(`入口技能 frontmatter metadata.version=${fmVer ? fmVer[1] : '未找到'}`);
    const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    const marketplaceVersion = (marketplace.metadata || {}).version;
    if (typeof marketplaceVersion !== 'string') mism.push('marketplace.json 顶层 metadata.version 缺失');
    else mism.push(...versionRefErrors(
      { pluginReadme: readme, rootReadme: fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8') },
      { plugin: v, marketplace: marketplaceVersion },
    ));
    const claudeMd = fs.readFileSync(path.join(repoRoot, 'CLAUDE.md'), 'utf8');
    if (!claudeMd.includes(`（v${v}）`)) mism.push(`仓库根 CLAUDE.md 版本引用未更新（应含「（v${v}）」）`);
    const changelogFile = path.join(dir, '.claude-plugin/CHANGELOG.md');
    if (fs.existsSync(changelogFile)) {
      const changelogText = fs.readFileSync(changelogFile, 'utf8');
      mism.push(...changelogVersionErrors(changelogText, v), ...changelogSectionsErrors(changelogText));
    }
    if (mism.length) {
      console.error(`FAIL 版本同步: plugin.json=${v}，不一致 → ${mism.join('；')}`);
      fail++;
    } else {
      console.log(`OK   版本同步: thirdnet-fullstack ${v}（plugin.json / marketplace 条目 / 入口技能 frontmatter / README / CLAUDE.md / CHANGELOG 首版本与测试 / 未验证两节；目录清单 ${marketplaceVersion} 的引用同步）`);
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
// ---- 自有技能入口与交叉引用：frontmatter name = 目录名；SKILL.md 与 references/ 里指向 .md 的相对链接目标存在 ----
// 文档模板里给生成文档用的占位链接（images/...、(url)）不是插件内的引用，只查指向 .md 的链接
const skillVersions = {};
if (tf) {
  const skillsDir = path.join(repoRoot, tf.source, 'skills');
  let entryFail = 0, entryCount = 0, linkCount = 0;
  const skillMdFiles = {};
  try {
    for (const e of fs.readdirSync(skillsDir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const entryFile = path.join(skillsDir, e.name, 'SKILL.md');
      if (!fs.existsSync(entryFile)) continue;
      entryCount++;
      const entryText = fs.readFileSync(entryFile, 'utf8');
      const nameErr = frontmatterNameError(e.name, entryText);
      if (nameErr) { console.error(`FAIL 自有技能入口: skills/${e.name}/SKILL.md ${nameErr}`); entryFail++; }
      const dupKeyErr = frontmatterDuplicateKeyError(entryText);
      if (dupKeyErr) { console.error(`FAIL 自有技能入口: skills/${e.name}/SKILL.md ${dupKeyErr}`); entryFail++; }
      skillVersions[e.name] = frontmatterVersion(entryText);
      const refsDir = path.join(skillsDir, e.name, 'references');
      const refFiles = fs.existsSync(refsDir) ? mdFilesUnder(refsDir) : [];
      skillMdFiles[e.name] = { 'SKILL.md': entryText };
      for (const file of refFiles) {
        const rel = path.relative(path.join(skillsDir, e.name), file).split(path.sep).join('/');
        skillMdFiles[e.name][rel] = fs.readFileSync(file, 'utf8');
      }
      for (const file of [entryFile, ...refFiles]) {
        for (const target of markdownDocLinks(fs.readFileSync(file, 'utf8'))) {
          linkCount++;
          let rel = target.split('#')[0];
          try { rel = decodeURI(rel); } catch { /* 非法转义按原文解析 */ }
          if (!fs.existsSync(path.resolve(path.dirname(file), rel))) {
            console.error(`FAIL 技能引用: ${path.relative(repoRoot, file).split(path.sep).join('/')} 的链接（${target}）目标不存在`);
            entryFail++;
          }
        }
      }
    }
    const orphanErrors = orphanReferenceErrors(skillMdFiles);
    for (const e of orphanErrors) console.error(`FAIL 参考文件孤儿: ${e}`);
    entryFail += orphanErrors.length;
  } catch (e) {
    console.error(`FAIL 自有技能入口与引用: 读取失败 ${e.message}`);
    entryFail++;
  }
  if (entryFail === 0) console.log(`OK   自有技能入口与引用: ${entryCount} 个技能的 name 与目录名一致，${linkCount} 条指向 .md 的相对链接目标均存在，无参考文件孤儿`);
  fail += entryFail;
}
// ---- 金丝雀用例断言：evals.json 里 canary: true 的用例字段齐、断言类型认识、沙箱夹具在位、总数保持小套（4.5.1）----
{
  const skillsDir = tf ? path.join(repoRoot, tf.source, 'skills') : null
  const sources = {}
  if (skillsDir && fs.existsSync(skillsDir)) {
    for (const e of fs.readdirSync(skillsDir, { withFileTypes: true })) {
      const file = path.join(skillsDir, e.name, 'evals', 'evals.json')
      if (e.isDirectory() && fs.existsSync(file)) sources[relPosix(file)] = fs.readFileSync(file, 'utf8')
    }
  }
  const errors = canaryCasesErrors(sources, rel => fs.existsSync(path.join(repoRoot, rel)))
  for (const e of errors) console.error(`FAIL 金丝雀用例: ${e}`)
  if (errors.length === 0) {
    const cases = canaryCases(sources)
    const by = kind => cases.filter(c => c.case.kind === kind).length
    console.log(`OK   金丝雀用例: ${cases.length} 条（问答 ${by('answer')} / 沙箱 ${by('sandbox')} / 路由 ${by('routing')}），evals.json 合法、字段齐、断言类型认识、夹具在位`)
  }
  fail += errors.length;
}
// ---- 过期说法断言：技能 / 子代理 / 仓库级文档与 Stop 提示词里不得再出现已纠正的旧口径 ----
// 同一事实曾在多个技能里各写一份，框架侧改了插件没跟上（3.5.1 整体审查修了一批）；这里逐行拦，规则与豁免词见 check-layout-rules.mjs
if (tf) {
  const pluginDir = path.join(repoRoot, tf.source);
  const sources = {};
  let staleFail = 0;
  try {
    for (const file of mdFilesUnder(path.join(pluginDir, 'skills'))) sources[relPosix(file)] = fs.readFileSync(file, 'utf8');
    const agentsDir = path.join(pluginDir, 'agents');
    if (fs.existsSync(agentsDir)) {
      for (const e of fs.readdirSync(agentsDir, { withFileTypes: true })) {
        if (e.isFile() && e.name.endsWith('.md')) sources[relPosix(path.join(agentsDir, e.name))] = fs.readFileSync(path.join(agentsDir, e.name), 'utf8');
      }
    }
    // 仓库级文档含 AGENTS.md（4.5.0 起：ZCode 等宿主读它当项目指令，和 CLAUDE.md 一样属于对外口径）
    for (const file of ['CLAUDE.md', 'AGENTS.md', 'README.md', '全栈开发手册.md', `${tf.source}/README.md`]) {
      if (fs.existsSync(path.join(repoRoot, file))) sources[relPosix(path.join(repoRoot, file))] = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    }
    // 新人手册的分章源码与《截图清单》同样在范围内：成品 新手上路操作手册.md 由章节合并生成，不重复扫
    const manualDir = path.join(repoRoot, 'docs/new-hire-manual');
    if (fs.existsSync(path.join(manualDir, 'chapters'))) {
      for (const file of [...mdFilesUnder(path.join(manualDir, 'chapters')), path.join(manualDir, '截图清单.md')]) {
        if (fs.existsSync(file)) sources[relPosix(file)] = fs.readFileSync(file, 'utf8');
      }
    }
    // hooks.json 的 description 与各 prompt 型钩子的提示词、plugin.json 与 marketplace 条目 / 顶层的 description
    // 都是对外口径，同样逐行查（JSON 字符串的换行是转义的，按解码后的文本查）；hooks.json 不是合法 JSON 时已由钩子位置断言报过，这里跳过
    // description 是没有换行的整段文本：按句切开再查，否则一处豁免词（如前半句的「Admin 解决方案根」）会放过同一行后面的错口径
    const bySentence = text => String(text).split(/(?<=[。；])/).map(s => s.trim()).filter(Boolean).join('\n');
    const hooksFile = path.join(pluginDir, 'hooks/hooks.json');
    if (fs.existsSync(hooksFile)) {
      try {
        const hooks = JSON.parse(fs.readFileSync(hooksFile, 'utf8'));
        if (typeof hooks.description === 'string') sources[`${relPosix(hooksFile)}（description，按句）`] = bySentence(hooks.description);
        for (const [event, groups] of Object.entries(hooks.hooks || {})) {
          for (const group of groups || []) {
            for (const h of (group && group.hooks) || []) {
              if (typeof h.prompt === 'string') sources[`${relPosix(hooksFile)}（${event} 提示词）`] = h.prompt;
            }
          }
        }
      } catch { /* 已由上面的钩子断言报错 */ }
    }
    const manifestFile = path.join(pluginDir, '.claude-plugin/plugin.json');
    if (fs.existsSync(manifestFile)) {
      try {
        const { description } = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
        if (typeof description === 'string') sources[`${relPosix(manifestFile)}（description，按句）`] = bySentence(description);
      } catch { /* 已由 JSON 重复键 / 版本同步断言报错 */ }
    }
    if (typeof tf.description === 'string') sources['.claude-plugin/marketplace.json（thirdnet-fullstack 条目 description，按句）'] = bySentence(tf.description);
    if (typeof (marketplace.metadata || {}).description === 'string') sources['.claude-plugin/marketplace.json（metadata.description，按句）'] = bySentence(marketplace.metadata.description);
    // 「环境信息」的扫描范围比过期说法更宽：技能目录与 deploy-framework 里的脚本、模板、Pipeline、清单和文档一样查
    // （地址写死在哪都一样），另加运维手册的源文件；测试夹具、更新日志、deploy-framework/tests/ 与隐藏目录由 inEnvScan 排除
    const envSources = { ...sources };
    for (const dir of [path.join(pluginDir, 'skills'), path.join(repoRoot, 'deploy-framework')]) {
      if (!fs.existsSync(dir)) continue;
      for (const file of allFilesUnder(dir)) {
        const rel = relPosix(file);
        if (!(rel in envSources) && inEnvScan(rel)) envSources[rel] = fs.readFileSync(file, 'utf8');
      }
    }
    for (const rel of ['docs/发布标准-接入与运维手册.md']) {
      const file = path.join(repoRoot, rel);
      if (!(rel in envSources) && fs.existsSync(file) && inEnvScan(rel)) envSources[rel] = fs.readFileSync(file, 'utf8');
    }
    const stale = staleClaimErrors(sources);
    const single = singleSourceErrors(sources);
    const volatile = volatileFactErrors(sources);
    const envInfo = envInfoErrors(envSources);
    for (const e of stale) console.error(`FAIL 过期说法: ${e}`);
    for (const e of single) console.error(`FAIL 单一出处: ${e}`);
    for (const e of volatile) console.error(`FAIL 不写死: ${e}`);
    for (const e of envInfo) console.error(`FAIL 环境信息: ${e}`);
    if (stale.length === 0) console.log(`OK   过期说法: ${Object.keys(sources).length} 份文档里没有已纠正的旧口径`);
    if (single.length === 0) console.log(`OK   单一出处: ${Object.keys(sources).length} 份文档里，九条规则只出现在归属的文件`);
    if (volatile.length === 0) console.log(`OK   不写死: ${Object.keys(sources).length} 份文档里没有随发版写死的规模、基线与清单计数`);
    if (envInfo.length === 0) console.log(`OK   环境信息: ${Object.keys(envSources).length} 份文档里没有真实 IP（私网与公网）与具体项目名`);
    staleFail += stale.length + single.length + volatile.length + envInfo.length;
    // 宿主中立（4.4.0）：技能与子代理里的工具名、环境变量写法不绑定单一宿主，别的技能不出现自己 svn commit -m 的步骤；范围同过期说法的技能目录与 agents/
    const host = hostNeutralErrors(sources);
    // 篇幅预算（4.4.0）：每个技能的入口正文与参考文件字符数不超过 SKILL_SIZE_BUDGET（只减不增，要涨须有意改预算）
    const size = [...skillSizeErrors(sources), ...skillSizeBudgetStaleErrors(sources)];
    for (const e of host) console.error(`FAIL 宿主中立: ${e}`);
    for (const e of size) console.error(`FAIL 篇幅: ${e}`);
    if (host.length === 0) console.log(`OK   宿主中立: 技能目录与 agents 里没有绑定单一宿主的工具名、环境变量写法，也没有技能自己执行 svn commit -m 的步骤`);
    if (size.length === 0) console.log(`OK   篇幅: ${Object.keys(SKILL_SIZE_BUDGET).length} 个技能的入口正文与参考文件都在篇幅预算内`);
    staleFail += host.length + size.length;
  } catch (e) {
    console.error(`FAIL 过期说法: 读取失败 ${e.message}`);
    staleFail++;
  }
  fail += staleFail;
}
// ---- 仓库根 README 的技能版本行：「### <技能名> (vX.Y.Z)」须等于该技能 frontmatter 的版本 ----
{
  const errors = readmeSkillVersionErrors(fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8'), skillVersions);
  for (const e of errors) console.error(`FAIL 仓库根 README 技能版本行: ${e}`);
  if (errors.length === 0) console.log('OK   仓库根 README 技能版本行: 与各技能 frontmatter 的版本一致');
  fail += errors.length;
}
// ---- JSON 重复键断言：marketplace.json、各本地插件的 plugin.json 与 hooks/hooks.json ----
// JSON.parse 对重复键只保留最后一个，写重的键不报错也看不出来（marketplace 条目里 category / strict 曾各重复过一次）
{
  const files = [['marketplace.json', path.join(repoRoot, '.claude-plugin/marketplace.json')]];
  for (const p of localPlugins) {
    const dir = path.resolve(repoRoot, p.source);
    const manifest = [path.join(dir, '.claude-plugin/plugin.json'), path.join(dir, 'plugin.json')].find(f => fs.existsSync(f));
    if (manifest) files.push([`${p.name}: plugin.json`, manifest]);
    const hooksFile = path.join(dir, 'hooks/hooks.json');
    if (fs.existsSync(hooksFile)) files.push([`${p.name}: hooks/hooks.json`, hooksFile]);
  }
  let dupFail = 0;
  for (const [where, file] of files) {
    let dups;
    try { dups = duplicateJsonKeys(fs.readFileSync(file, 'utf8')); }
    catch (e) { console.error(`FAIL JSON 重复键: ${where} 读取失败 ${e.message}`); dupFail++; continue; }
    if (dups.length > 0) {
      console.error(`FAIL JSON 重复键: ${where} 里${dups.map(k => `「${k}」`).join('、')}出现了两次`);
      dupFail++;
    }
  }
  if (dupFail === 0) console.log(`OK   JSON 重复键: ${files.map(f => f[0]).join('、')} 均无重复键`);
  fail += dupFail;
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
