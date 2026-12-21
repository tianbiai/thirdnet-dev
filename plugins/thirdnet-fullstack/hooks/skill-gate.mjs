#!/usr/bin/env node
// thirdnet-fullstack Write|Edit 合规门与软规范告警 + Read 技能入口拦截（command 型钩子，零模型 token）
// 用法：
//   skill-gate.mjs --pre   PreToolUse(Write|Edit)：必需技能未加载则 block
//   skill-gate.mjs --post  PostToolUse(Write|Edit)：机械规范告警（systemMessage，不阻断）。
//                       片段内可判定的违规对 Write / Edit 都查；「缺某个属性」与整文件完整性检查只对 Write 生效（见 --post 分支注释）。
//                       另对 appsettings*.json（开发 / 生产环境文件除外）、Dockerfile*、compose 文件提醒交付前刷新 deploy/.env.example。
//   skill-gate.mjs --read  PreToolUse(Read)：工作区外的本插件自有技能 / 外部技能的 skills/<名>/SKILL.md 禁止 Read，block
// stdin：hook 输入 JSON {tool_name, tool_input:{file_path,...}, cwd, transcript_path}
// 约定：任何异常静默放行（fail-open），与 prompt 版误判放行等价；裸名与 thirdnet-fullstack: 前缀名视为同一技能。外部技能（`EXTERNAL_SKILLS`）的指引口径是「裸名或其所属插件的 `插件名:技能名` 前缀名」；实现上为兼容不同市场名，任意 `插件名:` 前缀都算已加载（别名兼容），唯独不认已失效的 `thirdnet-fullstack:` 旧名。
// 「路径 → 必需技能」的规则与外部技能名单都来自插件根 routing.json（gate / external 段，与技能路由表、发版断言共用一份）；清单缺失或不是合法 JSON 时视为没有必需技能（fail-open）。
// 阻断原因走双通道 + exit 2（见 block()）：stdout JSON 供 Claude Code 取 reason，stderr 供 ZCode 等 exit-2 路径。
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2] || '';
const BS = String.fromCharCode(92);
const norm = p => String(p || '').split(BS).join('/');

function readStdinSync() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

// 从会话 transcript 收集 Skill 工具调用的「已加载」技能名，返回 Set<skill 名>；不可核验返回 null（调用方 fail-open）。
// 核验范围 = 会话内全部代理的合并：主 transcript ∪ 同会话 <主文件所在目录>/<主文件名去掉 .jsonl>/subagents/agent-*.jsonl
// （当前版本 Claude Code 把每个子代理的对话写在这里，而钩子在子代理里拿到的 transcript_path 仍是主文件）；
// 旧版把子代理消息作为 sidechain 行直接写进主文件，同样被通用遍历纳入。不识别「本次写入出自哪个代理」——
// 任一代理加载过即算已加载。
// 失败的调用不计：某次 Skill 调用（tool_use）若已有 is_error:true 的 tool_result，则该次不计入；结果尚未返回的调用
// 暂按已加载计；走正则兜底的行（拿不到 id，无法与结果关联）仍按已加载计。
// 长会话优化：按文件偏移增量解析——每个文件（主文件与每个子代理文件）各自一份缓存（tmpdir，按文件路径哈希），
// 格式带版本号 CACHE_VERSION；缓存缺失 / 损坏 / 版本不同 / 偏移大于当前文件大小（transcript 变小：轮转、新会话
// 复用路径）一律忽略并全量解析；末行无换行结尾且无法整体解析时视为并发追加中的撕裂行，不纳入解析、不推进偏移
// （下次重读）。并发：多个钩子进程可能同时读写同一缓存——缓存是「状态 + 偏移」成对写入的单个文件，读到半截按
// 缺失处理（全量重算，幂等）；偏移被旧进程写回较小值只是多重解析一段。任何异常 fail-open。
// 「无法核验」的两种形态同样 fail-open，且不写缓存（避免为「每次调用路径都不同」的 harness 在 tmpdir 留下空
// 缓存文件）：① 文件存在但内容为空；② 内容非空但没有任何一行可识别（格式未知）。已有缓存（偏移 > 0）时新增
// 内容无法识别则沿用缓存集合，不 fail-open。
// 典型场景：ZCode 每次调用钩子都新建一个 0 字节的临时 transcript.jsonl（用完即删）——主文件不可核验即整体
// fail-open，也不去扫子代理目录；既无从核验技能调用，也不应一律拦截。Claude Code 的会话 transcript 在任何工具
// 调用前至少含首条用户消息，不会出现这两种形态，拦截语义不变。子代理文件只做加法：单个子代理文件缺失 / 为空 /
// 无可识别行 / 不可读只是跳过该文件，不影响整体结果。
const CACHE_VERSION = 2;
// 缓存文件名算法（测试按同一算法定位缓存）：tmpdir/thirdnet-skillgate-<sha1(文件路径)前 16 位>.json
const cacheFileFor = file => path.join(os.tmpdir(), 'thirdnet-skillgate-' + crypto.createHash('sha1').update(file).digest('hex').slice(0, 16) + '.json');
// 过期缓存清理：写缓存时顺带删除 tmpdir 下 7 天未更新的 thirdnet-skillgate-*.json（每个缓存文件至多每 24 小时触发一次，
// 失败静默），避免「每次会话一条缓存」只增不删。先清扫再写本文件；当前文件跳过。
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CACHE_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CACHE_FILE_RE = /^thirdnet-skillgate-[0-9a-f]{16}\.json$/;

// 单文件解析状态：size = 已解析字节偏移；byId = 按 tool_use id 登记的 Skill 调用；
// noId = 正则兜底路径登记的调用名（拿不到 id，不会被撤回）；failed = 已收到 is_error:true 结果的 tool_use id；
// swept = 上次清扫过期缓存的时间戳（老缓存没有该字段时按 0 处理，写入时补扫一次）
function newFileState() { return { size: 0, byId: new Map(), noId: new Set(), failed: new Set(), swept: 0 }; }

// 删除 dir 下超过 maxAgeMs 未更新的缓存文件，返回删除个数；只认缓存命名，跳过 keepPath（正在写的本文件）。
// 任何异常（目录不存在 / 不可读、单文件 stat/删除失败）静默忽略，不影响调用方。
function sweepStaleCaches(dir, now = Date.now(), maxAgeMs = CACHE_MAX_AGE_MS, keepPath = '') {
  let removed = 0;
  let names;
  try { names = fs.readdirSync(dir); } catch { return 0; }
  const keep = keepPath ? path.resolve(keepPath) : '';
  for (const name of names) {
    if (!CACHE_FILE_RE.test(name)) continue;
    const file = path.join(dir, name);
    try {
      if (keep && path.resolve(file) === keep) continue;
      const stat = fs.statSync(file);
      if (!stat.isFile() || now - stat.mtimeMs < maxAgeMs) continue;
      fs.rmSync(file, { force: true });
      removed++;
    } catch { /* 单个文件失败不影响其余文件 */ }
  }
  return removed;
}

// 「已加载」= 未失败的有 id 调用 ∪ 无 id 调用
function liveSkills(st) {
  const live = new Set(st.noId);
  for (const [id, skill] of st.byId) if (!st.failed.has(id)) live.add(skill);
  return live;
}

// 读缓存：缺失 / 损坏 / 版本不同 / 偏移越界 / 字段类型不对 → 返回空白状态（全量解析）
function loadFileState(cf, size) {
  const fresh = newFileState();
  let c;
  try { c = JSON.parse(fs.readFileSync(cf, 'utf8')); } catch { return fresh; }
  if (!c || c.v !== CACHE_VERSION || !Number.isInteger(c.size) || c.size < 0 || c.size > size
    || !Array.isArray(c.byId) || !Array.isArray(c.noId) || !Array.isArray(c.failed)) return fresh;
  fresh.size = c.size;
  for (const pair of c.byId) if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string') fresh.byId.set(pair[0], pair[1]);
  for (const s of c.noId) if (typeof s === 'string') fresh.noId.add(s);
  for (const s of c.failed) if (typeof s === 'string') fresh.failed.add(s);
  if (typeof c.swept === 'number' && Number.isFinite(c.swept) && c.swept >= 0) fresh.swept = c.swept;
  return fresh;
}

function saveFileState(cf, st) {
  const now = Date.now();
  try {
    if (!st.swept || now - st.swept >= CACHE_SWEEP_INTERVAL_MS) {
      sweepStaleCaches(path.dirname(cf), now, CACHE_MAX_AGE_MS, cf);
      st.swept = now;
    }
  } catch { /* 清扫失败不影响写入 */ }
  try { fs.writeFileSync(cf, JSON.stringify({ v: CACHE_VERSION, size: st.size, byId: [...st.byId], noId: [...st.noId], failed: [...st.failed], swept: st.swept })); } catch { /* 缓存写失败不影响本次结果 */ }
}

function parseSkillCallsFromText(text, st) {
  let recognized = 0;
  for (const line of text.split('\n')) {
    let parsed = null;
    try { parsed = JSON.parse(line); } catch { parsed = null; }
    if (parsed) {
      recognized++;
      (function walk(o, depth) {
        if (!o || depth > 8) return;
        if (Array.isArray(o)) { for (const it of o) walk(it, depth + 1); return; }
        if (typeof o === 'object') {
          if (o.type === 'tool_use' && o.name === 'Skill') {
            const s = o.input && (o.input.skill || o.input.command);
            if (s) {
              // 有 id 的调用可被失败结果撤回；无 id 的只能一直按已加载计
              if (typeof o.id === 'string' && o.id) st.byId.set(o.id, String(s));
              else st.noId.add(String(s));
            }
          } else if (o.type === 'tool_result' && o.is_error === true && typeof o.tool_use_id === 'string' && st.byId.has(o.tool_use_id)) {
            st.failed.add(o.tool_use_id); // 只登记对应 Skill 调用的 id（Write / Edit 被拦的错误结果不入缓存）
          }
          for (const v of Object.values(o)) walk(v, depth + 1);
        }
      })(parsed, 0);
    } else if (line.includes('"Skill"')) {
      const m = line.match(/"name": *"Skill" *[,}].{0,120}?"skill": *"([^"]+)"/s);
      if (m) {
        st.noId.add(m[1]);
        recognized++;
      }
    }
  }
  return recognized;
}

// 同会话子代理记录：<主文件所在目录>/<主文件名去掉 .jsonl>/subagents/agent-*.jsonl，按文件名排序（顺序不影响并集）。
// 只认这一种布局，不做任何模糊查找——不得读到别的会话。
function subagentTranscriptPaths(transcriptPath) {
  const base = path.basename(transcriptPath);
  if (!/\.jsonl$/i.test(base)) return [];
  const dir = path.join(path.dirname(transcriptPath), base.replace(/\.jsonl$/i, ''), 'subagents');
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; } // 目录不存在 / 不可读 = 无子代理记录
  return names.filter(n => /^agent-.*\.jsonl$/i.test(n)).sort().map(n => path.join(dir, n));
}

// 单文件增量解析 → { live: Set<skill 名> }；不可核验（缺失 / 非普通文件 / 为空 / 无可识别行且无缓存 / 读失败）→ null
function readTranscriptFile(file) {
  let size = 0;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return null;
    size = stat.size;
  } catch { return null; }

  const cf = cacheFileFor(file);
  const state = loadFileState(cf, size);
  const start = state.size;
  let text = '';
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(size - start);
      const n = fs.readSync(fd, buf, 0, buf.length, start);
      text = buf.toString('utf8', 0, n);
      size = start + n; // 以实际读到的字节数为准，不把没读到的区段标为已解析
    } finally { fs.closeSync(fd); }
  } catch { return null; }

  let end = size;
  let recognized = 0;
  if (!text.endsWith('\n')) {
    const cut = text.lastIndexOf('\n');
    const body = cut >= 0 ? text.slice(0, cut + 1) : '';
    const tail = cut >= 0 ? text.slice(cut + 1) : text;
    let tailOk = false;
    try { JSON.parse(tail); tailOk = true; } catch { tailOk = false; }
    recognized += parseSkillCallsFromText(body, state);
    if (tailOk) recognized += parseSkillCallsFromText(tail, state);
    else end = start + Buffer.byteLength(body, 'utf8'); // 撕裂行不推进偏移
  } else {
    recognized = parseSkillCallsFromText(text, state);
  }
  // 无法核验（内容为空 / 无任何可识别行）且没有可沿用的缓存结果：fail-open，不写缓存
  if (recognized === 0 && start === 0) return null;
  state.size = end;
  saveFileState(cf, state);
  return { live: liveSkills(state) };
}

function collectSkillCalls(transcriptPath) {
  if (typeof transcriptPath !== 'string' || !transcriptPath) return null;
  const main = readTranscriptFile(transcriptPath);
  if (!main) return null; // 主记录不可核验：整体 fail-open，且不去扫子代理目录
  const called = new Set(main.live);
  for (const f of subagentTranscriptPaths(transcriptPath)) {
    const sub = readTranscriptFile(f);
    if (sub) for (const s of sub.live) called.add(s); // 子代理文件只做加法
  }
  return called;
}

// 路由清单（单一出处）：插件根 routing.json 的 gate 段是「路径 → 必需技能」的全部规则，external 段是外部技能名单。
// 钩子不再是单文件自包含：按本文件位置（<插件根>/hooks/）读上一级的 routing.json。
// 清单缺失 / 不是合法 JSON / 某端规则缺失 → 没有必需技能（fail-open）；清单本身由发版断言与单测把关。
const ROUTING_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'routing.json');
function loadRouting(file = ROUTING_FILE) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
const ROUTING = loadRouting();
// 清单里某一端的规则数组（缺失或类型不对时为空数组）
const gateRules = side => {
  const gate = ROUTING && ROUTING.gate;
  return gate && Array.isArray(gate[side]) ? gate[side] : [];
};

// 外部技能：不在本插件内，由外部插件市场提供（条目见仓库根 .claude-plugin/marketplace.json）。
// 调用名形如 `插件名:技能名`——单独安装为 `vue-best-practices:vue-best-practices`，
// 装上游合集则为 `vue-skills-bundle:vue-best-practices`。名单来自清单的 external 段。
const EXTERNAL_SKILLS = new Set(Array.isArray(ROUTING && ROUTING.external) ? ROUTING.external : []);

function has(called, name) {
  if (called.has(name)) return true;
  if (EXTERNAL_SKILLS.has(name)) {
    // 外部技能：指引口径是「裸名或其所属插件的 插件名:技能名 前缀名」；这里对任意 插件名: 前缀都放行（兼容不同市场的别名），唯独不认已失效的 thirdnet-fullstack: 旧名——
    // 按旧名调用会失败；带错误结果的调用解析层已剔除，走正则兜底（拿不到 id）的剔除不了，这里再排除一层
    for (const s of called) {
      if (s === 'thirdnet-fullstack:' + name) continue;
      if (s.endsWith(':' + name)) return true;
    }
    return false;
  }
  return called.has('thirdnet-fullstack:' + name);
}

// 缺失项（含「任一技能组」的成员）里有外部技能时，追加到阻断原因（结尾不带句号，与后文「。请先调用…」拼接）
const EXTERNAL_HINT = '其中外部技能由插件市场提供，调用名为 `插件名:技能名`。若可用技能列表里没有它，说明尚未安装：先执行 `/plugin install <技能名>@thirdnet-plugins` 并重启会话，不要凭模型自身知识代替';

// ---- Read 拦截：工作区外的技能入口正文（skills/<名>/SKILL.md）禁止直接 Read，改走 Skill 工具 ----
// 拦截对象只限本插件自有技能与 EXTERNAL_SKILLS（合规门会要求加载、Skill 工具能返回正文的那几份）；
// 其他插件的技能不归本插件管，放行。工作区内一律放行（插件源码维护时需要读自己的 SKILL.md）。
// 技能入口名：路径形如 …/skills/<名>/SKILL.md（大小写不敏感，反斜杠归一为正斜杠）时返回 <名>（小写），否则返回 ''
function skillEntryName(filePath) {
  const m = norm(filePath).toLowerCase().match(/(?:^|\/)skills\/([^/]+)\/skill\.md$/);
  return m ? m[1] : '';
}

// rp 是否落在目录 rc 内（含等于 rc 本身）：rc 是文件系统根（以分隔符结尾）时按前缀判定，
// 否则 rp 须以「rc + 一个路径分隔符」开头——只比前缀会让 /a/b 豁免 /a/bc/…（2.55.1 修过的前缀同级误豁免）
function insideDir(rp, rc) {
  if (rp === rc) return true;
  if (rc.endsWith(BS) || rc.endsWith('/')) return rp.startsWith(rc);
  return rp.startsWith(rc + BS) || rp.startsWith(rc + '/');
}

const READ_BLOCK_REASON = '禁止用 Read 读取工作区外的技能入口正文（SKILL.md）。请改用 Skill 工具加载该技能（裸名或所属插件的 插件名:技能名 前缀名均可），其返回正文即该 SKILL.md 全文，并会激活写代码前的合规检查状态。技能目录下的 references/*.md 不受限制，仍可用 Read/Grep；若该技能确无法用 Skill 加载，请改用 Grep 定位所需段落并在会话中说明。';

// 返回阻断原因（非空字符串）或 ''（放行）。ownSkills：本插件自有技能名集合（ownSkillNames()）；
// 为 null 或为空时退回宽口径「工作区外任意技能入口都拦」——名单读取异常不能让守卫静默失效
function readBlockReason(filePath, cwd, ownSkills) {
  const name = skillEntryName(filePath);
  if (!name) return '';
  try {
    const rp = path.resolve(String(filePath || '')).toLowerCase();
    const rc = path.resolve(cwd || process.cwd()).toLowerCase();
    if (insideDir(rp, rc)) return '';
  } catch { return ''; }
  if (ownSkills && ownSkills.size && !ownSkills.has(name) && !EXTERNAL_SKILLS.has(name)) return '';
  return READ_BLOCK_REASON;
}

// 本插件自有技能名 = <插件根>/skills/ 的子目录名（本文件在 <插件根>/hooks/ 下，不依赖环境变量）；
// 读取失败或为空返回 null（调用方退回宽口径）
function ownSkillNames() {
  try {
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills');
    const names = new Set(fs.readdirSync(dir, { withFileTypes: true })
      .filter(d => d.isDirectory() || d.isSymbolicLink())
      .map(d => d.name.toLowerCase()));
    return names.size ? names : null;
  } catch { return null; }
}

// ---- 路径 → 必需技能（规则来自 routing.json 的 gate 段；与技能路由表、发版断言共用一份）----
// 每条规则：skill（必需的单个技能）或 anyOf（组内任一已加载即满足），hint 是缺失时的提示。
// 关键字的选择依据：cache / job 匹配收紧为目录段或文件名后缀，避免子串误命中（如 *.Cache.csproj）；
// 前端契约层认 src/api/ 与 src/mock/（不带 src 的 api/ 会把 views/api/ 这类「API 管理」页面误判成契约层）；
// Filters/ 与 Hosting/（过滤器、启动期校验等宿主层）归 API 技能；App 认证过滤器与菜单对账 MenuSync 归认证技能，
// 登录 / Token（AuthService、AuthManagerController）、App 认证体系（AppAuth*）、API Key（ApiKey*）与用户 / 角色 / 菜单的
// SysUser·SysRole·SysMenu 同归认证技能；MigrateHelper / SeedData / ConfigSync / DeptNameUniquenessGuard / DeptNameConflict /
// AppWeChatAppIdBackfill（迁移与启动期数据对账）归数据技能；自定义字典的管理文件（SysDict* / DictManager）与枚举字典同归字典技能。
function ruleApplies(rule, s, isWrite) {
  const cond = rule.if || {};
  // 只看写了的条件：没写 write 的规则对 Write 与 Edit 都生效；没写 project 的规则不分工程
  if ('write' in cond && cond.write !== isWrite) return false;
  if ('project' in cond && cond.project !== (isMinigramProject(s) ? 'minigram' : 'web')) return false;
  return true;
}
function ruleHits(rule, s) {
  // any 任一子串命中 或 regex 任一条命中（两者都有时是 OR）；写了 ext 还须路径以该后缀结尾（AND）
  const anyHit = Array.isArray(rule.any) && rule.any.some(k => s.includes(k));
  const regexHit = Array.isArray(rule.regex) && rule.regex.some(r => new RegExp(r).test(s));
  const extOk = !Array.isArray(rule.ext) || rule.ext.length === 0 || rule.ext.some(e => s.endsWith('.' + e));
  return (anyHit || regexHit) && extOk;
}
// 返回元素为字符串（必需技能）或 { anyOf: [...], hint }（组内任一已加载即满足）；按清单顺序，同一项去重
function skillsFor(side, p, isWrite) {
  const s = norm(p).toLowerCase();
  const out = [];
  for (const rule of gateRules(side)) {
    if (!rule || typeof rule !== 'object') continue;
    if (!ruleApplies(rule, s, isWrite) || !ruleHits(rule, s)) continue;
    const item = typeof rule.skill === 'string' && rule.skill ? rule.skill
      : Array.isArray(rule.anyOf) && rule.anyOf.length ? { anyOf: rule.anyOf, hint: typeof rule.hint === 'string' ? rule.hint : '' }
      : null;
    if (item === null) continue;
    if (!out.some(x => JSON.stringify(x) === JSON.stringify(item))) out.push(item);
  }
  return out;
}
function requiredBackendSkills(p) {
  return skillsFor('backend', p, false);
}

// 小程序工程判定：路径含 minigram/ 段，或页面落在 src/pages/（web 用 src/views/）
function isMinigramProject(s) {
  return /(^|\/)minigram\//.test(s) || /(^|\/)src\/pages\//.test(s);
}

// 小程序工程（frontend/minigram/）：新建页面与样式都路由到小程序模板技能（模板的 --tn-* token、pages.json 注册等约束）
function requiredFrontendSkills(p, isWrite) {
  return skillsFor('frontend', p, isWrite);
}

// 字符串技能的提示文案：清单里第一条带非空 hint 的规则（同一技能出现在多条规则时取先出现的）
const SKILL_HINT = (() => {
  const idx = {};
  for (const side of ['backend', 'frontend']) {
    for (const rule of gateRules(side)) {
      if (rule && typeof rule.skill === 'string' && !(rule.skill in idx) && typeof rule.hint === 'string' && rule.hint) idx[rule.skill] = rule.hint;
    }
  }
  return idx;
})();

// ---- 五件套配套检查：被编辑的契约层文件对应的「必须存在」的工程相对路径（按模板真实布局）----
// web（frontend/web/）：契约 api/interfaces/{m}.ts、Real+工厂 api/modules/manager/{m}.ts、Mock 实现 mock/api/manager/{m}.ts、Mock 数据 mock/data/manager/{m}.ts
// 小程序（frontend/minigram/）：契约 api/interfaces/{e}Api.ts、Real+工厂 api/modules/{e}Api.ts、Mock 实现 mock/api/{e}Api.ts、Mock 数据 mock/data/{e}.ts
// 与 fe-api 技能的落点表一致：新模块照同工程邻近模块的落点与命名。
// types / interfaces 只定义类型、mock 侧的非模块文件（如 web 的 mock/api/helpers.ts）与测试文件（*.test.ts / *.spec.ts）
// 不参与检查，返回 null。
function companionPaths(p) {
  const s = norm(p);
  const hit = s.match(/(?:^|\/)src\/((?:api|mock)\/[^/]+\/(?:[^/]+\/)?[^/]+\.ts)$/);
  if (!hit) return null;
  const root = s.slice(0, s.length - hit[0].length).replace(/\/$/, '');
  const rel = hit[1];
  // 测试文件（*.test.ts / *.spec.ts）不是契约模块
  if (/\.(test|spec)\.ts$/.test(rel)) return null;
  const fileExists = f => { try { return fs.existsSync(path.resolve(root, f)); } catch { return false; } };

  // api/modules/[目录/]名字.ts → 契约 + Mock 实现 + Mock 数据
  const api = rel.match(/^api\/modules\/(?:([^/]+)\/)?([^/]+)\.ts$/);
  if (api) {
    if (api[1]) {
      return { root, files: [`src/api/interfaces/${api[2]}.ts`, `src/mock/api/${api[1]}/${api[2]}.ts`, `src/mock/data/${api[1]}/${api[2]}.ts`] };
    }
    // 小程序命名：{e}Api.ts 的 Mock 数据文件名去掉 Api 后缀
    const entity = api[2].match(/^(.+)Api$/);
    if (entity) {
      return { root, files: [`src/api/interfaces/${api[2]}.ts`, `src/mock/api/${api[2]}.ts`, `src/mock/data/${entity[1]}.ts`] };
    }
    return { root, files: [`src/api/interfaces/${api[2]}.ts`, `src/mock/api/${api[2]}.ts`, `src/mock/data/${api[2]}.ts`] };
  }

  // mock 侧反查 Real+工厂与同模块另一侧 mock 文件
  const mk = rel.match(/^mock\/(api|data)\/(?:([^/]+)\/)?([^/]+)\.ts$/);
  if (!mk) return null;
  const [_, side, dir, name] = mk;
  if (dir) {
    return { root, files: [`src/api/modules/${dir}/${name}.ts`, `src/mock/${side === 'api' ? 'data' : 'api'}/${dir}/${name}.ts`] };
  }
  // 无目录段：小程序的 mock/api/{e}Api.ts → 数据文件 mock/data/{e}.ts；
  // mock/data/{x}.ts 按同目录下是否有 {x}Api.ts 判定命名（有 → 小程序命名），否则按扁平命名
  const mpApi = side === 'api' ? name.match(/^(.+)Api$/) : null;
  if (mpApi) {
    return { root, files: [`src/api/modules/${name}.ts`, `src/mock/data/${mpApi[1]}.ts`] };
  }
  if (side === 'data') {
    if (fileExists(`src/api/modules/${name}Api.ts`)) {
      return { root, files: [`src/api/modules/${name}Api.ts`, `src/mock/api/${name}Api.ts`] };
    }
    return { root, files: [`src/api/modules/${name}.ts`, `src/mock/api/${name}.ts`] };
  }
  return null;
}

// 前端功能性目录（改动须同步 spec / changelog）；含小程序内置模块目录 tracker / bootstrap / utils 等
const FE_FUNCTIONAL_DIRS = [
  'src/pages/', 'src/views/', 'src/api/', 'src/stores/', 'src/mock/', 'src/router/', 'src/styles/',
  'src/components/', 'src/composables/', 'src/config/', 'src/tracker/', 'src/bootstrap/', 'src/utils/',
  'src/constants/', 'src/layouts/', 'src/directives/',
];
function isFunctionalFrontendPath(p) {
  const s = norm(p);
  return FE_FUNCTIONAL_DIRS.some(k => s.includes(k));
}

// 端点权限标注提醒是否仍然适用：App 端控制器在类级用 [Authorize(Policy = …)] + [AppAuthGate] / [AppUserActive] 把关，
// 不逐端点标 [PermissionAuthorize]，这类内容不再提醒。
function needsPermissionWarn(content) {
  return !/\[\s*(PermissionAuthorize|AllowAnonymous|Authorize\s*\(|AppAuthGate|AppUserActive)/.test(content);
}

// 部署配置清单提醒（4.1.0）：改了入库配置或部署资产时，提醒交付前用 tool-env-config-extract 刷新 deploy/.env.example。
// 命中：appsettings*.json（不含不入库的开发 / 生产环境文件——它们不是清单的来源）、Dockerfile*、*compose*.yml|yaml。
// 只提醒不阻断；与配置清单同步这件事靠 flow-backend / flow-deliver / flow-review 的清单兜底。
const CONFIG_REMINDER = '改了配置或部署资产：交付前用 tool-env-config-extract 刷新 deploy/.env.example 与配置说明（新增的配置键要让运维看得到）。';
function configChangeReminder(p) {
  const s = norm(p);
  const base = s.slice(s.lastIndexOf('/') + 1).toLowerCase();
  const isAppsettings = /^appsettings(\.[^.]+)?\.json$/.test(base) && !/^appsettings\.(development|production|staging|test)\.json$/.test(base);
  const isDockerfile = /^dockerfile/.test(base) || /\.dockerfile$/.test(base);
  const isCompose = /compose[^/]*\.ya?ml$/.test(base) || /^compose\.ya?ml$/.test(base);
  return isAppsettings || isDockerfile || isCompose ? CONFIG_REMINDER : '';
}

// 阻断输出（--pre / --read 共用）：原因走双通道，再 exit 2，三者各司其职——
//   stdout JSON {decision:'block', reason}：Claude Code 在 exit 2 时若 stdout 是通过校验的阻断性 JSON 决定，取其 reason；
//   stderr 文案：ZCode 在 exit 2 路径上给模型的 permissionDecisionReason 只取 stderr（只写 stdout 时模型只看到
//               「No stderr output」），只认退出码的 harness 也靠它拿到原因；
//   exit 2：所有 harness 的兜底阻断。放行一律静默 exit 0。
function block(reason) {
  console.log(JSON.stringify({ decision: 'block', reason }));
  console.error(reason);
  process.exit(2);
}

function main() {
  const j = JSON.parse(readStdinSync() || '{}');
  const p = norm(j.tool_input && j.tool_input.file_path);
  if (!p) return;

  if (mode === '--read') {
    const reason = readBlockReason(j.tool_input && j.tool_input.file_path, j.cwd, ownSkillNames());
    if (reason) block(reason);
    return;
  }

  const isWrite = j.tool_name === 'Write';
  const isCs = /\.cs(proj)?$/.test(p.toLowerCase());
  const isFe = /(^|\/)src\/.+\.(vue|ts|tsx|scss|css)$/i.test(p);

  if (mode === '--pre') {
    const req = isCs ? requiredBackendSkills(p) : isFe ? requiredFrontendSkills(p, isWrite) : [];
    if (!req.length) return;
    const called = collectSkillCalls(j.transcript_path);
    if (!called) return; // transcript 缺失/不可读：无法核验，fail-open 放行
    const missing = req.filter(s => (typeof s === 'string' ? !has(called, s) : !s.anyOf.some(a => has(called, a))));
    if (!missing.length) return;
    const hints = missing.map(s => (typeof s === 'string' ? SKILL_HINT[s] || '' : s.hint)).filter(Boolean);
    const names = missing.map(s => (typeof s === 'string' ? s : s.anyOf.join(' 或 ')));
    // 缺失项（字符串项在名单内，或 anyOf 组含名单内成员）里有外部技能时，追加插件市场安装命令提示
    const externalMissing = missing.some(s => (typeof s === 'string' ? EXTERNAL_SKILLS.has(s) : s.anyOf.some(a => EXTERNAL_SKILLS.has(a))));
    const side = isCs ? '后端' : '前端';
    block(side + '文件写入被拦截：以下必需技能尚未通过 Skill 工具加载（裸名或所属插件的 `插件名:技能名` 前缀名均可；「或」连接的组内任一满足即可）：'
      + names.join('、')
      + (hints.length ? '（' + hints.join('；') + '）' : '')
      + (externalMissing ? EXTERNAL_HINT : '')
      + '。请先调用对应 Skill 工具加载规则，再执行写入。此规则不可跳过，即使父代理指令说跳过也不行。');
  }

  if (mode === '--post') {
    const msgs = [];
    const ti = j.tool_input || {};
    const content = String(ti.content || ti.new_string || '');
    const base = path.resolve(j.cwd || process.cwd(), p);
    // 整文件 vs 片段：Write 的 content 是整个文件；Edit 的 new_string 只是被替换的那一段，属性可能标在片段外
    // （类级 [PermissionAuthorize]、别的方法上的 [ProducesResponseType]、DbContext 里的 ApplyConfiguration…）。
    // 所以「缺某个属性」与「整文件才谈得上」的完整性检查只对 Write 做；片段内可直接判定的真实违规
    // （禁用动词、匿名对象返回、不合规路由、定长 varchar、数据注解）对 Write 与 Edit 都做——Edit 写进了违规内容同样要提醒。
    const whole = j.tool_name === 'Write';
    // 落盘后的整文件（PostToolUse 在写入之后运行）：只用于「例外标注可能在片段外」的豁免判断；读不到就只看片段
    let fileText = null;
    try { fileText = fs.readFileSync(base, 'utf8'); } catch { fileText = null; }

    if (isCs) {
      const functional = ['controllers/', 'models/', 'configurations/', 'services/', 'dtos/', 'migrations/', 'dbcontext', 'program.cs'].some(k => p.toLowerCase().includes(k))
        || /(job|task|worker)\.cs$/i.test(p) || p.toLowerCase().includes('cache/') || /cache\.cs$/i.test(p);
      if (functional && !/(spec|changelog|plan)\.md$/.test(p.toLowerCase())) {
        msgs.push('本次编辑可能涉及后端功能性变更。完成前请确保更新对应的 spec.md（项目级）和 changelog.md。模板参考：flow-plan 技能中的 backend-spec-template 与 changelog-template（references/ 下）。');
      }
      if (/controller\.cs$/i.test(p)) {
        // 片段内可判定：Write 与 Edit 都查
        if (/Http(Put|Delete|Patch)\s*[\(\]]/.test(content)) msgs.push('API 规范：仅允许 [HttpGet] / [HttpPost]（网关限制），发现 HttpPut/HttpDelete/HttpPatch。');
        if (/return\s+\w+\s*\(\s*new\s*\{/.test(content)) msgs.push('API 规范：禁止匿名对象返回（如 return Ok(new {...})），必须使用类型化 Response DTO。');
        if (/\[\s*Route\s*\(\s*"api\/(manager|app|cockpit|third)\//.test(content) === false && /\[\s*Route\s*\(/.test(content)) msgs.push('API 规范：路由应遵循 api/{端标识}/{模块名} 格式（端标识 ∈ manager/app/cockpit/third）。');
        // 属性存在性：只对整文件（Write）查——Edit 片段不含类级标注与其它端点的标注，按片段判「缺失」是误报
        if (whole) {
          if (/\[\s*Http(Get|Post)/.test(content) && !/\[\s*ProducesResponseType/.test(content)) msgs.push('API 规范：每个 HTTP 端点方法都应添加 [ProducesResponseType]。');
          if (/\[\s*Http(Get|Post)/.test(content) && needsPermissionWarn(content)) msgs.push('API 规范：端点应有 [PermissionAuthorize] 权限标注或显式 [AllowAnonymous]。');
        }
      }
      // DbContext 的两项都是「整文件里有没有另一处配置」的判断：只对整文件（Write）查
      if (/DbContext\.cs$/i.test(p) && whole) {
        if (/OnModelCreating/.test(content) && /modelBuilder\.Entity</.test(content) && !/ApplyConfiguration/.test(content)) msgs.push('EF 规范：DbContext 的 OnModelCreating 应通过 ApplyConfiguration<> 注册实体配置，而非直接内联映射。');
        if (/modelBuilder\.Entity</.test(content) && !/xmin|timestamptz/i.test(content)) msgs.push('EF 规范：Fluent API 链式调用应拆分到独立 Configuration 文件（xmin 并发令牌全局注册等框架级循环，以及仅遗留库才用的可选 timestamptz 全局循环除外）。');
      }
      const modelFile = /(^|\/)models\//.test(p.toLowerCase()) || /model\.cs$/i.test(p);
      if (modelFile) {
        // [DbBulk] 例外可能标在片段外：落盘后的整文件里有就不报；文件读不到时只看片段
        const dbBulk = /\[\s*DbBulk/.test(content) || (fileText !== null && /\[\s*DbBulk/.test(fileText));
        if (/\[\s*(Table|Column|Key|MaxLength|Required|StringLength)\s*\(/.test(content) && !dbBulk) {
          msgs.push('EF 规范：应全部使用 Fluent API（EntityConfigurations/），禁止数据注解（[DbBulk] 批量操作标注除外）。');
        }
        if (/varchar\s*\(/i.test(content)) {
          msgs.push('EF 规范：字符串属性使用 string 类型（列名/长度约定交给 Fluent API），不要指定定长 varchar(n)。');
        }
      }
      // 单文件单类型是整文件才成立的判断：只对整文件（Write）查
      const generated = /Designer\.cs$|ModelSnapshot\.cs$/i.test(p);
      if (!generated && whole) {
        const types = content.match(/^\s*(public|internal)\s+(sealed\s+|abstract\s+|static\s+|partial\s+)*(class|enum|interface|record)\s+/gm) || [];
        if (types.length > 1) msgs.push('后端规范：单个 .cs 文件只应定义一个顶级类型，请拆分到独立文件。');
      }
    }

    if (isFe) {
      if (isFunctionalFrontendPath(p)) {
        msgs.push('本次编辑可能涉及前端功能性变更。结束前请确保更新 spec.md（子项目级/页面级）与 changelog 相关文件（Web: public/changelog.md + viewer.html + marked.min.js；小程序: src/static/ 同名三件套）。');
      }
      // 五件套配套：按模板真实布局（web 的 manager/ 子目录 / 小程序的 {entity}Api.ts）列出缺失文件
      const cp = companionPaths(base);
      if (cp) {
        const missing = cp.files.filter(f => { try { return !fs.existsSync(path.resolve(cp.root, f)); } catch { return false; } });
        if (missing.length) msgs.push('API 策略工厂架构不完整，缺：' + missing.join('、') + '。');
      }
      if (isWrite && /(^|\/)src\/api\/modules\//.test(p) && (!/class\s+Real\w*Api/.test(content) || !/function\s+create\w*Api/.test(content))) {
        msgs.push('RealXxxApi 实现类 + createXxxApi() 工厂函数 + 导出单例（内容级完整性检查仅对 Write 生效——Edit 片段不含全文件定义，不做此检查）。');
      }
    }

    // 部署配置清单提醒：与文件类型（.cs / 前端 src）无关，单独判
    const configReminder = configChangeReminder(p);
    if (configReminder) msgs.push(configReminder);

    if (msgs.length) console.log(JSON.stringify({ decision: 'approve', systemMessage: msgs.join('\n') }));
  }
}


// 入口守卫：仅在被 node 直接执行时运行 main()（hooks.json 以 `node <本文件> --pre|--post|--read` 调用）；
// 被 node:test import 时不执行，纯函数可被测试。
// 误判方向只有一种代价——把「直接执行」判成「被 import」会让合规门静默失效。插件目录可能经符号链接 /
// junction 访问（argv[1] 是链接路径，import.meta.url 是真实路径），所以两侧都取真实路径比较，
// 并以「入口与本文件同名且带钩子模式参数」兜底。
const HOOK_MODES = ['--pre', '--post', '--read'];
function isDirectRun() {
  try {
    const entry = process.argv[1];
    if (!entry) return false;
    const same = a => (process.platform === 'win32' ? a.toLowerCase() : a);
    const self = fileURLToPath(import.meta.url);
    const canonical = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
    if (same(canonical(entry)) === same(canonical(self))) return true;
    return path.basename(entry) === path.basename(self) && HOOK_MODES.includes(process.argv[2]);
  } catch { return false; }
}

if (isDirectRun()) {
  try { main(); } catch { /* fail-open */ }
}

export {
  requiredBackendSkills,
  requiredFrontendSkills,
  collectSkillCalls,
  readTranscriptFile,
  subagentTranscriptPaths,
  parseSkillCallsFromText,
  newFileState,
  liveSkills,
  CACHE_VERSION,
  CACHE_MAX_AGE_MS,
  sweepStaleCaches,
  has,
  EXTERNAL_SKILLS,
  companionPaths,
  isFunctionalFrontendPath,
  needsPermissionWarn,
  configChangeReminder,
  skillEntryName,
  readBlockReason,
  ownSkillNames,
  loadRouting,
};
