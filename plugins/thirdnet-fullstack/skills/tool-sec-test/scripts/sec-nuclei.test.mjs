// sec-nuclei.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-nuclei.test.mjs
// 不起真 nuclei（本机没装）：captureImpl 全部用假替身，磁盘只写 os.tmpdir() 下的临时运行目录。断言钉住：
// 命令参数按 nuclei 3.11.1（-etags 排除侵入性标签、没有不存在的参数、令牌只以 -header <路径> 出现）；
// 完成判定按末条统计 JSON（percent 100 才算完，-mt 到点与 capture 到时都算未完成）；结果文件落盘前
// 令牌自查（自查令牌从 headerFile 读进内存，命中替换 <REDACTED>）；nuclei 的任何异常都转成 outcome 不外抛。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { tokenHits } from './sec-scanner-adapters.mjs'
import { MAX_TIME_REACHED, NUCLEI_EXCLUDE_TAGS, nucleiArgs, nucleiTargetUrl, parseNucleiStats, parseNucleiVersion, runNuclei } from './sec-nuclei.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
/** fixtures/ 下的夹具文本（与 sec-zap.test.mjs 同形态） */
const fixtureText = name => fs.readFileSync(path.join(scriptDir, 'fixtures', name), 'utf8')
/** 假时钟：now() 每次调用前进 10 秒（不真等）——与 fixtures/fake-zap-docker.mjs 的 makeClock 同形态 */
const makeClock = () => {
  let current = 0
  return () => {
    current += 10_000
    return current
  }
}
/** 一行 -stats -si 60 的统计 JSON（原型 6A-2 实测形状，第 k 档：percent=k、requests 随比例，100 档即 17873 / 5m8s / errors 86） */
const STATS = k => JSON.stringify({
  duration: `${Math.floor(Math.round(k * 3.08) / 60)}m${Math.round(k * 3.08) % 60}s`,
  errors: Math.round(k * 0.86),
  hosts: 1,
  matched: 0,
  percent: k,
  requests: Math.round(17873 * k / 100),
  rps: 58,
  startedAt: '2026-12-31T14:46:00Z',
  templates: 7343,
  total: 17809,
})
/** fs 替身：只包 runNuclei 用到的读 / 写 / 删三个方法，failWrite / failUnlink 时抛错（审阅 I-2 用，不靠平台权限差异） */
const makeFs = ({ failWrite = false, failUnlink = false } = {}) => ({
  readFileSync: (file, encoding) => fs.readFileSync(file, encoding),
  writeFileSync: (file, text, encoding) => {
    if (failWrite) throw new Error('EACCES: 写入被拒（假替身）')
    fs.writeFileSync(file, text, encoding)
  },
  unlinkSync: file => {
    if (failUnlink) throw new Error('EBUSY: 删除被拒（假替身）')
    fs.unlinkSync(file)
  },
})

// ---- nucleiArgs / parseNucleiStats（简报 Step 1 的测试，逐字保留） ----

test('nucleiArgs：铁律 3 的参数齐全、令牌只以文件路径出现、没有不存在的参数', () => {
  const a = nucleiArgs({ targetUrl: 'http://127.0.0.1:5000', headerFile: '/r/hdr-nuclei.txt', outputFile: '/r/nuclei.jsonl', maxMinutes: 10 })
  const j = a.join(' ')
  for (const f of ['-ni', '-duc', '-omit-raw', '-jsonl', '-stats']) assert.ok(a.includes(f), f)
  assert.deepEqual(a.slice(a.indexOf('-etags'), a.indexOf('-etags') + 2), ['-etags', 'dos,local,fuzz,bruteforce,txt-service'])
  assert.deepEqual(a.slice(a.indexOf('-header'), a.indexOf('-header') + 2), ['-header', '/r/hdr-nuclei.txt'])
  assert.deepEqual(a.slice(a.indexOf('-mt'), a.indexOf('-mt') + 2), ['-mt', '10m'])
  assert.deepEqual(a.slice(a.indexOf('-severity'), a.indexOf('-severity') + 2), ['-severity', 'critical,high,medium'])
  for (const bad of ['-ir ', '-headers-file', '-sf ', '-json ', '-r ']) assert.equal(j.includes(bad), false, bad)
  assert.equal(nucleiArgs({ targetUrl: 'http://127.0.0.1:5000', outputFile: '/r/nuclei.jsonl' }).includes('-header'), false)
})
test('parseNucleiStats：取最后一条统计 JSON 行（3.11.1 实测在 stderr 侧，stdout 只是兜底）', () => {
  const out = ['[INF] Templates loaded for current scan: 7343', JSON.stringify({ duration: '1m0s', errors: 20, hosts: 1, matched: 0, percent: 23, requests: 4207, rps: 69, startedAt: '2026-12-31T14:46:00Z', templates: 7343, total: 17809 }), JSON.stringify({ duration: '5m8s', errors: 86, hosts: 1, matched: 0, percent: 100, requests: 17873, rps: 58, startedAt: '2026-12-31T14:46:00Z', templates: 7343, total: 17809 }), '[INF] Executing 7343 signed templates'].join('\n')
  assert.deepEqual(parseNucleiStats(out), { requests: 17873, templates: 7343, percent: 100, duration: '5m8s', rps: 58, errors: 86 })
  assert.deepEqual(parseNucleiStats(''), { requests: null, templates: null, percent: null, duration: null, rps: null, errors: null })
})

// ---- runNuclei（简报 Step 1 的测试，逐字保留） ----

test('runNuclei：正常结束（末条统计 percent 100）→ completed，结果文件脱敏后解析成候选', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  fs.writeFileSync(path.join(dir, 'hdr-nuclei.txt'), 'Authorization: Bearer T0K\n')
  const captureImpl = async () => {
    fs.writeFileSync(path.join(dir, 'nuclei.jsonl'), fixtureText('nuclei-sample.jsonl').trimEnd() + '\n' + JSON.stringify({ 'template-id': 'echo-token', info: { name: 'x', severity: 'high' }, 'matched-at': 'http://127.0.0.1:5000/x?T0K=1' }) + '\n')
    return { ok: true, code: 0, stdout: STATS(100), stderr: '', timedOut: false }
  }
  const r = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', headerFile: path.join(dir, 'hdr-nuclei.txt'), captureImpl, now: makeClock() })
  assert.equal(r.outcome.status, 'completed'); assert.equal(r.candidates.length, 3)
  assert.equal(r.outcome.stats.requests, 17873); assert.equal(r.outcome.stats.percent, 100); assert.equal(r.outcome.stats.redacted, 1)
  const text = fs.readFileSync(path.join(dir, 'nuclei.jsonl'), 'utf8')
  assert.equal(tokenHits(text, 'T0K'), 0); assert.match(text, /<REDACTED>=1/)
})
test('runNuclei：percent 不到 100 / 到 -mt 上限 / capture 超时 → incomplete；退出码 2 → failed；没有候选也不抛', async () => {
  const mk = (code, stdout, stderr, timedOut = false) => async () => ({ ok: !timedOut && code === 0, code, stdout, stderr, timedOut })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  const a = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: mk(0, STATS(71), ''), now: makeClock() })
  assert.equal(a.outcome.status, 'incomplete'); assert.match(a.outcome.reason, /percent/)
  const b = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: mk(0, '', 'INF Maximum execution time reached\n'), now: makeClock() })
  assert.equal(b.outcome.status, 'incomplete'); assert.match(b.outcome.reason, /-mt/)
  const c = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: mk(null, '', '', true), now: makeClock() })
  assert.equal(c.outcome.status, 'incomplete'); assert.match(c.outcome.reason, /超时/)
  const f = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: mk(2, '', 'ERR flag provided but not defined: -ir'), now: makeClock() })
  assert.equal(f.outcome.status, 'failed'); assert.match(f.outcome.reason, /退出码 2/)
  assert.deepEqual(a.candidates, [])
})

// ---- Interfaces 补齐的用例 ----

test('NUCLEI_EXCLUDE_TAGS / MAX_TIME_REACHED：排除标签冻结；到点正则按文档措辞收紧（3.11.1 真机：-mt 到点不生效、无到点提示原文——真 stderr 样本不命中）', () => {
  assert.deepEqual([...NUCLEI_EXCLUDE_TAGS], ['dos', 'local', 'fuzz', 'bruteforce', 'txt-service'])
  assert.equal(Object.isFrozen(NUCLEI_EXCLUDE_TAGS), true)
  assert.equal(MAX_TIME_REACHED.test('INF Maximum execution time reached'), true, '文档式到点文案（未来版本兜底）')
  assert.equal(MAX_TIME_REACHED.test('[INF] max scan time reached'), true)
  assert.equal(MAX_TIME_REACHED.test('scan timed out after 10m'), true)
  assert.equal(MAX_TIME_REACHED.test('[ERR] Get "http://127.0.0.1:5000/x": context deadline exceeded (Client.Timeout exceeded while awaiting headers)'), false, '单请求超时文案不再命中')
  assert.equal(MAX_TIME_REACHED.test('[INF] Templates loaded for current scan: 7343'), false)
  // 3.11.1 真机 stderr 样本（Task 7 实测原文，令牌已脱、端口改示例值 5000）：到点提示不存在，整段不命中
  const real = [
    '[INF] Current nuclei-templates version: v10.5.5 (unknown) - remove \'-duc\' flag to enable update checks',
    '[INF] Templates loaded for current scan: 7343',
    '[INF] Skipped localhost:5000 from target list as found unresponsive permanently: Post "http://localhost:5000/seeyon/htmlofficeservlet": cause="no address found for host"',
    '{"duration":"0:00:03","errors":"10","hosts":"1","matched":"0","percent":"0","requests":"8","rps":"2","startedAt":"2027-01-01T12:15:21.0319916+08:00","templates":"7343","total":"17809"}',
    '[INF] Scan completed in 3.1113604s. No results found.',
    '[INF] CTRL+C pressed: Exiting',
    '[INF] Attempting graceful shutdown...',
    '[INF] Scan completed in 5m. 0 matches found.',
  ].join('\n')
  assert.equal(MAX_TIME_REACHED.test(real), false, '真机 stderr 全文（含 -mt 1m 跑满全程的样本）不应命中到点正则')
})

test('nucleiArgs：-rl / -c 可调、-si 60 收统计、-o 与 -u 的值跟入参对得上', () => {
  const a = nucleiArgs({ targetUrl: 'http://127.0.0.1:5000', outputFile: '/r/nuclei.jsonl' })
  assert.deepEqual(a.slice(a.indexOf('-rl'), a.indexOf('-rl') + 2), ['-rl', '50'])
  assert.deepEqual(a.slice(a.indexOf('-c'), a.indexOf('-c') + 2), ['-c', '5'])
  assert.deepEqual(a.slice(a.indexOf('-si'), a.indexOf('-si') + 2), ['-si', '60'])
  assert.equal(a[a.indexOf('-u') + 1], 'http://127.0.0.1:5000')
  assert.equal(a[a.indexOf('-o') + 1], '/r/nuclei.jsonl')
  const b = nucleiArgs({ targetUrl: 'http://127.0.0.1:5000', outputFile: '/r/nuclei.jsonl', rateLimit: 20, concurrency: 3, maxMinutes: 30 })
  assert.deepEqual(b.slice(b.indexOf('-rl'), b.indexOf('-rl') + 2), ['-rl', '20'])
  assert.deepEqual(b.slice(b.indexOf('-c'), b.indexOf('-c') + 2), ['-c', '3'])
  assert.deepEqual(b.slice(b.indexOf('-mt'), b.indexOf('-mt') + 2), ['-mt', '30m'])
})

test('parseNucleiStats：键缺失记 null、requests 不是数字的行不算统计行、坏行跳过', () => {
  const noRequests = JSON.stringify({ duration: '1m0s', percent: 40 })
  const good = JSON.stringify({ requests: 10, percent: 40 })
  assert.deepEqual(parseNucleiStats(`${noRequests}\n${good}\n[INF] x`), { requests: 10, templates: null, percent: 40, duration: null, rps: null, errors: null })
  assert.deepEqual(parseNucleiStats('not json\n{"requests":"12"}'), { requests: 12, templates: null, percent: null, duration: null, rps: null, errors: null }, '纯数字字符串也算统计行（3.11.1 真机形态）')
  assert.deepEqual(parseNucleiStats('not json\n{"requests":"abc"}'), { requests: null, templates: null, percent: null, duration: null, rps: null, errors: null })
})

test('parseNucleiStats：3.11.1 真机统计行的数字键是字符串（Task 7 实测原文）——照解析成数字', () => {
  const real = '{"duration":"0:00:03","errors":"10","hosts":"1","matched":"0","percent":"0","requests":"8","rps":"2","startedAt":"2027-01-01T12:15:21.0319916+08:00","templates":"7343","total":"17809"}'
  assert.deepEqual(parseNucleiStats(real), { requests: 8, templates: 7343, percent: 0, duration: '0:00:03', rps: 2, errors: 10 })
  const full = parseNucleiStats(real.replace('"percent":"0"', '"percent":"100"'))
  assert.equal(full.percent, 100)
  assert.deepEqual(parseNucleiStats('{"requests":8,"percent":0}'), { requests: 8, templates: null, percent: 0, duration: null, rps: null, errors: null }, '数字形态也认')
  assert.deepEqual(parseNucleiStats('{"requests":"x"}'), { requests: null, templates: null, percent: null, duration: null, rps: null, errors: null }, '非数字串不算统计行')
})

test('nucleiTargetUrl：localhost 改写成 127.0.0.1（真机实测：Go 解析器解不出 hosts 注释掉的 localhost，目标被标 unresponsive 全模板跳过）；其余原样', () => {
  assert.equal(nucleiTargetUrl('http://localhost:5000/api/manager'), 'http://127.0.0.1:5000/api/manager')
  assert.equal(nucleiTargetUrl('http://LOCALHOST:5000'), 'http://127.0.0.1:5000')
  assert.equal(nucleiTargetUrl('http://localhost:5000/x?q=1#f'), 'http://127.0.0.1:5000/x?q=1#f')
  assert.equal(nucleiTargetUrl('http://localhost.:5000'), 'http://127.0.0.1:5000', '主机名尾点形态也改写（WHATWG 保留尾点，Go 同样解不出）')
  assert.equal(nucleiTargetUrl('http://localhost..:5000/x'), 'http://127.0.0.1:5000/x', '多个尾点一样剥掉')
  assert.equal(nucleiTargetUrl('http://localhost.evil.com.:5000'), 'http://localhost.evil.com.:5000', '剥尾点不误伤子域')
  assert.equal(nucleiTargetUrl('http://127.0.0.1:5000'), 'http://127.0.0.1:5000', '已是回环不变')
  assert.equal(nucleiTargetUrl('http://[::1]:5000'), 'http://[::1]:5000', 'IPv6 回环原样')
  assert.equal(nucleiTargetUrl('https://demo.example.com'), 'https://demo.example.com', '非回环原样')
  assert.equal(nucleiTargetUrl('not a url'), 'not a url', '解析不了原样返回')
})

test('nucleiArgs：-u 的值经 nucleiTargetUrl 改写（localhost → 127.0.0.1）', () => {
  const a = nucleiArgs({ targetUrl: 'http://localhost:5000', outputFile: '/r/nuclei.jsonl' })
  assert.equal(a[a.indexOf('-u') + 1], 'http://127.0.0.1:5000')
})

test('runNuclei：末条统计 percent 是字符串 "0"（目标被 nuclei 标 unresponsive 的真机形态）→ incomplete，不再误判 completed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  const stderr = '[INF] Templates loaded for current scan: 7343\n[INF] Skipped localhost:5000 from target list as found unresponsive permanently: no address found for host\n{"duration":"0:00:03","errors":"10","hosts":"1","matched":"0","percent":"0","requests":"8","rps":"2","startedAt":"2027-01-01T12:15:21.0319916+08:00","templates":"7343","total":"17809"}\n[INF] Scan completed in 3.1113604s. No results found.\n'
  const r = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: async () => ({ ok: true, code: 0, stdout: '', stderr, timedOut: false }), now: makeClock() })
  assert.equal(r.outcome.status, 'incomplete')
  assert.match(r.outcome.reason, /percent 0/)
  assert.equal(r.outcome.stats.percent, 0)
  assert.equal(r.outcome.stats.requests, 8)
  assert.equal(r.outcome.stats.templates, 7343)
})

test('runNuclei：stderr 命中 found unresponsive 且拿不到统计行 → incomplete「目标不可达」（审阅修正轮的兜底；夹具是 r1 真机 stderr 原文的脱敏形态）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  const real = fixtureText('nuclei-unresponsive-stderr.txt')
  // 主形态（终值统计行 percent "0" 在）走 percent 一路——保持现状，不受兜底影响
  const withStats = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: async () => ({ ok: true, code: 0, stdout: '', stderr: real, timedOut: false }), now: makeClock() })
  assert.equal(withStats.outcome.status, 'incomplete')
  assert.match(withStats.outcome.reason, /没跑完：末条统计 percent 0/)
  // 未来版本形态（完全没有统计行、percent null）走 unresponsive 兜底：退出码 0 也不许放行成 completed。
  // reason 后缀取命中 found unresponsive 的那一行（真机原文的首行与首个非空行都是空行 / ASCII 横幅，不可用）
  const stderrNoStats = real.split(/\r?\n/).filter(line => !line.trim().startsWith('{')).join('\n')
  const noStats = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: async () => ({ ok: true, code: 0, stdout: '', stderr: stderrNoStats, timedOut: false }), now: makeClock() })
  assert.equal(noStats.outcome.status, 'incomplete')
  assert.match(noStats.outcome.reason, /nuclei 判定目标不可达（全部模板被跳过）/)
  assert.match(noStats.outcome.reason, /Skipped/)
  assert.match(noStats.outcome.reason, /unresponsive/i)
  assert.equal(noStats.outcome.stats.percent, null)
})

test('parseNucleiVersion / stats.version：stderr 启动横幅给版本号、找不到记 null；统计 JSON 行不参与（原文 Task 7 实测后收紧）', async () => {
  assert.equal(parseNucleiVersion('[INF] Nuclei Engine Version: v3.11.1'), '3.11.1')
  assert.equal(parseNucleiVersion('Nuclei Engine Version: 3.11.1'), '3.11.1', 'v 可有可无')
  assert.equal(parseNucleiVersion('[INF] nuclei engine version V3.2.0'), '3.2.0', '大小写不敏感')
  assert.equal(parseNucleiVersion('[INF] Templates loaded for current scan: 7343'), null)
  assert.equal(parseNucleiVersion(JSON.stringify({ duration: '1m0s', requests: 10, percent: 5 })), null, '统计 JSON 行不参与')
  assert.equal(parseNucleiVersion(''), null)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  const withBanner = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: async () => ({ ok: true, code: 0, stdout: STATS(100), stderr: '[INF] Nuclei Engine Version: v3.11.1\n', timedOut: false }), now: makeClock() })
  assert.equal(withBanner.outcome.stats.version, '3.11.1')
  const withoutBanner = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: async () => ({ ok: true, code: 0, stdout: STATS(100), stderr: '', timedOut: false }), now: makeClock() })
  assert.equal(withoutBanner.outcome.stats.version, null)
})

test('runNuclei：capture 收到 nuclei 与完整参数、cwd 是运行目录、超时比 -mt 多 2 分钟；stdout 不落盘', async () => {
  const seen = []
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  const r = await runNuclei({
    runDir: dir, targetUrl: 'http://127.0.0.1:5000', maxMinutes: 5,
    captureImpl: async (command, args, options) => {
      seen.push({ command, args, options })
      return { ok: true, code: 0, stdout: STATS(100), stderr: '', timedOut: false }
    },
    now: makeClock(),
  })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].command, 'nuclei')
  assert.equal(seen[0].args[seen[0].args.indexOf('-u') + 1], 'http://127.0.0.1:5000')
  assert.equal(seen[0].args[seen[0].args.indexOf('-o') + 1], path.join(dir, 'nuclei.jsonl'))
  assert.equal(seen[0].options.cwd, dir)
  assert.equal(seen[0].options.timeoutMs, 7 * 60000)
  assert.equal(r.outcome.status, 'completed')
  assert.equal(r.outcome.tool, 'nuclei')
  assert.match(r.outcome.startedAt, /^\d{4}-\d{2}-\d{2}T/); assert.match(r.outcome.finishedAt, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(fs.readdirSync(dir).includes('nuclei.jsonl'), false, '没有 -o 文件时不造空产物（stdout 只有统计，不落盘）')
  assert.deepEqual(Object.keys(r.outcome.stats), ['findings', 'seconds', 'requests', 'templates', 'percent', 'errors', 'redacted', 'version'])
})

test('runNuclei：headerFile 缺文件或没有 Bearer 形态 → 当没有令牌、不报错（redacted 0、文件原样）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  const dirty = async () => {
    fs.writeFileSync(path.join(dir, 'nuclei.jsonl'), JSON.stringify({ 'template-id': 't', info: { name: 'x', severity: 'high' }, 'matched-at': 'http://127.0.0.1:5000/x?T0K=1' }) + '\n')
    return { ok: true, code: 0, stdout: STATS(100), stderr: '', timedOut: false }
  }
  const missing = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', headerFile: path.join(dir, 'no-such-file.txt'), captureImpl: dirty, now: makeClock() })
  assert.equal(missing.outcome.status, 'completed')
  assert.equal(missing.outcome.stats.redacted, 0)
  assert.equal(tokenHits(fs.readFileSync(path.join(dir, 'nuclei.jsonl'), 'utf8'), 'T0K'), 1, '没有自查令牌就没有替换（文件里留着也无从泄起）')
  const noBearer = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', headerFile: path.join(dir, 'hdr-basic.txt'), captureImpl: async () => {
    fs.writeFileSync(path.join(dir, 'hdr-basic.txt'), 'Authorization: Basic abcdef\n')
    return { ok: true, code: 0, stdout: STATS(100), stderr: '', timedOut: false }
  }, now: makeClock() })
  assert.equal(noBearer.outcome.status, 'completed'); assert.equal(noBearer.outcome.stats.redacted, 0)
})

test('runNuclei：到点（percent 不到 100 / 超时 / 退出码非零）也自查 -o 文件并解析候选（未完成 ≠ 无发现）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  fs.writeFileSync(path.join(dir, 'hdr-nuclei.txt'), 'Authorization: Bearer T0K\n')
  const writeDirty = () => fs.writeFileSync(path.join(dir, 'nuclei.jsonl'), fixtureText('nuclei-sample.jsonl').trimEnd() + '\n' + JSON.stringify({ 'template-id': 'echo-token', info: { name: 'x', severity: 'high' }, 'matched-at': 'http://127.0.0.1:5000/x?T0K=1' }) + '\n')
  const short = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', headerFile: path.join(dir, 'hdr-nuclei.txt'), captureImpl: async () => { writeDirty(); return { ok: true, code: 0, stdout: STATS(71), stderr: '', timedOut: false } }, now: makeClock() })
  assert.equal(short.outcome.status, 'incomplete'); assert.equal(short.candidates.length, 3); assert.equal(short.outcome.stats.redacted, 1)
  assert.equal(tokenHits(fs.readFileSync(path.join(dir, 'nuclei.jsonl'), 'utf8'), 'T0K'), 0)
  const killed = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', headerFile: path.join(dir, 'hdr-nuclei.txt'), captureImpl: async () => { writeDirty(); return { ok: false, code: null, stdout: '', stderr: '', timedOut: true } }, now: makeClock() })
  assert.equal(killed.outcome.status, 'incomplete'); assert.equal(killed.candidates.length, 3)
  assert.equal(tokenHits(fs.readFileSync(path.join(dir, 'nuclei.jsonl'), 'utf8'), 'T0K'), 0)
  const refused = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', headerFile: path.join(dir, 'hdr-nuclei.txt'), captureImpl: async () => { writeDirty(); return { ok: false, code: 1, stdout: '', stderr: 'runtime error', timedOut: false } }, now: makeClock() })
  assert.equal(refused.outcome.status, 'failed'); assert.equal(refused.candidates.length, 3)
  assert.equal(tokenHits(fs.readFileSync(path.join(dir, 'nuclei.jsonl'), 'utf8'), 'T0K'), 0)
})

test('runNuclei：captureImpl 抛异常 → failed（不 reject），候选为空，finishedAt 照记', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  const r = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: async () => { throw new Error('spawn nuclei ENOENT') }, now: makeClock() })
  assert.equal(r.outcome.status, 'failed')
  assert.match(r.outcome.reason, /spawn nuclei ENOENT/)
  assert.deepEqual(r.candidates, [])
  assert.match(r.outcome.finishedAt, /^\d{4}-\d{2}-\d{2}T/)
})

test('runNuclei：命令没起来（code null、非到时）→ failed「退出码 null」；reason 里的 stderr 首行先过脱敏', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  const noSpawn = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: async () => ({ ok: false, code: null, stdout: '', stderr: 'spawn nuclei ENOENT', timedOut: false }), now: makeClock() })
  assert.equal(noSpawn.outcome.status, 'failed')
  assert.match(noSpawn.outcome.reason, /退出码 null/)
  assert.match(noSpawn.outcome.reason, /ENOENT/)
  assert.deepEqual(noSpawn.candidates, [])
  const leaky = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: async () => ({ ok: false, code: 1, stdout: '', stderr: 'Error: Authorization: Bearer T0K\nsecond line', timedOut: false }), now: makeClock() })
  assert.equal(leaky.outcome.status, 'failed')
  assert.equal(leaky.outcome.reason.includes('T0K'), false, 'stderr 首行先过 sanitizeScannerText 才进 reason')
  assert.match(leaky.outcome.reason, /Authorization: \*\*\*/)
})

// ---- 修正轮 1（审阅 I-1 / I-2 / M-1 / M-2） ----

test('runNuclei：percent 100 完成证据优先——stderr 的 Client.Timeout 字样不再翻成未完成（审阅 I-1）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  const r = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: async () => ({ ok: true, code: 0, stdout: STATS(100), stderr: '[ERR] Get "http://127.0.0.1:5000/x": context deadline exceeded (Client.Timeout exceeded while awaiting headers)', timedOut: false }), now: makeClock() })
  assert.equal(r.outcome.status, 'completed', '跑满的轮次不看 stderr 的到点正则（它很宽，会命中单请求超时文案）')
  assert.equal(r.outcome.reason, null)
  assert.equal(r.outcome.stats.percent, 100)
})

test('runNuclei：写回失败尽力删文件、候选为空；删不掉时 reason 点名手工删除（审阅 I-2，fsImpl 注入不靠平台权限）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  fs.writeFileSync(path.join(dir, 'hdr-nuclei.txt'), 'Authorization: Bearer T0K\n')
  const writeDirty = () => fs.writeFileSync(path.join(dir, 'nuclei.jsonl'), fixtureText('nuclei-sample.jsonl').trimEnd() + '\n' + JSON.stringify({ 'template-id': 'echo-token', info: { name: 'x', severity: 'high' }, 'matched-at': 'http://127.0.0.1:5000/x?T0K=1' }) + '\n')
  const capture = async () => {
    writeDirty()
    return { ok: true, code: 0, stdout: STATS(100), stderr: '', timedOut: false }
  }
  const removed = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', headerFile: path.join(dir, 'hdr-nuclei.txt'), captureImpl: capture, fsImpl: makeFs({ failWrite: true }), now: makeClock() })
  assert.equal(removed.outcome.status, 'failed')
  assert.equal(removed.outcome.reason, '结果文件脱敏失败，已删除')
  assert.equal(fs.existsSync(path.join(dir, 'nuclei.jsonl')), false, '含令牌的未脱敏原文件已被删掉')
  assert.deepEqual(removed.candidates, [])
  assert.equal(removed.outcome.stats.findings, 0)
  const kept = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', headerFile: path.join(dir, 'hdr-nuclei.txt'), captureImpl: capture, fsImpl: makeFs({ failWrite: true, failUnlink: true }), now: makeClock() })
  assert.equal(kept.outcome.status, 'failed')
  assert.equal(kept.outcome.reason, '结果文件脱敏失败且删不掉：nuclei.jsonl——手工删除，它含令牌')
  assert.equal(fs.existsSync(path.join(dir, 'nuclei.jsonl')), true, '删不掉时文件还在，reason 点名手工删（不写绝对路径）')
  assert.deepEqual(kept.candidates, [])
  const clean = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', headerFile: path.join(dir, 'hdr-nuclei.txt'), captureImpl: capture, fsImpl: makeFs(), now: makeClock() })
  assert.equal(clean.outcome.status, 'completed', 'fsImpl 不注入失败时一切照旧')
  assert.equal(clean.outcome.stats.redacted, 1)
})

test('runNuclei：maxMinutes 非法时 -mt 与 capture 上限都用清洗后的值（审阅 M-1）', async () => {
  const seen = []
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', maxMinutes: 0, captureImpl: async (command, args, options) => {
    seen.push({ args, options })
    return { ok: true, code: 0, stdout: STATS(100), stderr: '', timedOut: false }
  }, now: makeClock() })
  assert.deepEqual(seen[0].args.slice(seen[0].args.indexOf('-mt'), seen[0].args.indexOf('-mt') + 2), ['-mt', '10m'], 'argv 里不能出现清洗前的 -mt 0m')
  assert.equal(seen[0].options.timeoutMs, 12 * 60000)
})

test('runNuclei：超时分支也把统计记进 stats（审阅 M-2，保留「跑到哪」的排查信息）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-nu-'))
  const r = await runNuclei({ runDir: dir, targetUrl: 'http://127.0.0.1:5000', captureImpl: async () => ({ ok: false, code: null, stdout: STATS(71), stderr: '', timedOut: true }), now: makeClock() })
  assert.equal(r.outcome.status, 'incomplete')
  assert.match(r.outcome.reason, /超时/)
  assert.equal(r.outcome.stats.requests, 12690)
  assert.equal(r.outcome.stats.percent, 71)
  assert.equal(r.outcome.stats.templates, 7343)
  assert.equal(r.outcome.stats.errors, 61)
  assert.equal(r.outcome.stats.version, null)
})
