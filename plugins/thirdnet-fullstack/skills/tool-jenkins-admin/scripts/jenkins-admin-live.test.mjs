import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 走 --yes 路径的用例：把一个假的 curl 放到 PATH 最前面，记录它收到的参数与请求体，按 URL 回最小响应。
// 不连任何真实的 Jenkins。运行：node --test plugins/thirdnet-fullstack/skills/tool-jenkins-admin/scripts/jenkins-admin-live.test.mjs

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ADMIN = path.join(__dirname, 'jenkins-admin.sh');

// 假 curl：只实现 jenkins-admin.sh 用到的几种调用。每个请求在日志里记一行：序号 \t 方法 \t URL；
// 请求体（--data-urlencode name@file 的 @file 已展开）落到 <日志>.<序号>.body。响应体有 -o 就写文件、没有就打到标准输出，
// 状态码只在带了 -w 时才打印（与真实 curl 一致）；/scriptText 按请求体里的 Groovy 回最小响应
// 注意：这段是 JS 模板字符串，bash 里不要写 ${…} 形式的参数展开（会被 JS 当成插值）
const FAKE_CURL = String.raw`#!/usr/bin/env bash
LOG="$FAKE_CURL_LOG"
url=""; method="GET"; outfile=""; body=""; n=0; wcode=0; code=200
while [ $# -gt 0 ]; do
  case "$1" in
    -K) cat >/dev/null; shift 2 ;;           # -K -：认证配置走标准输入，丢掉（连同参数 - 一起）
    -o) outfile="$2"; shift 2 ;;
    -w) wcode=1; shift 2 ;;                   # -w '%{http_code}'：结束时把状态码打到标准输出
    -D|-m) shift 2 ;;                         # 其余带值的选项：跳过
    -g|-sS|-S|-s) shift ;;
    -X) method="$2"; shift 2 ;;
    --data) body="$2"; shift 2 ;;
    --data-binary) body="@<binary>"; shift 2 ;;
    --data-urlencode)
      arg="$2"
      case "$arg" in
        *@*) f="$(printf '%s' "$arg" | sed 's/^[^@]*@//')"; body="$(cat "$f")" ;;   # name@file：真实 curl 会读文件，这里照样展开
        *) body="$arg" ;;
      esac; shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
n=$(( $(wc -l < "$LOG") + 1 ))
printf '%s\t%s\t%s\t%s\n' "$n" "$method" "$url" "$body" > "$LOG.$n.body"
printf '%s\n' "$n" >> "$LOG"
[ -n "$outfile" ] && : > "$outfile"
respond() { if [ -n "$outfile" ]; then printf '%s' "$1" > "$outfile"; else printf '%s' "$1"; fi; }
case "$url" in
  */job/*/api/json)
    # job_exists：只有被 createItem 创建过的 Job 才存在
    name="$(basename "$(dirname "$(dirname "$url")")")"
    if [ -f "$FAKE_CURL_JOBS/$name" ]; then respond '{}'
    else respond '404'; code=404; fi ;;
  */createItem*)
    name="$(printf '%s' "$url" | sed -n 's/.*[?&]name=\([^&]*\).*/\1/p')"
    : > "$FAKE_CURL_JOBS/$name"; respond '' ;;
  */whoAmI/api/json) respond '{"name":"admin","anonymous":false}' ;;
  */scriptText)
    # 取节点 secret、生成 API Token 各有固定假值（由测试经环境变量给）
    case "$body" in
      *getJnlpMac*)
        if [ -n "$FAKE_CURL_SECRET_MISSING" ]; then respond 'NODE_NOT_FOUND'
        else respond "SECRET $FAKE_CURL_SECRET"; fi ;;
      *generateNewToken*) respond "TOKEN $FAKE_CURL_TOKEN" ;;
      *) respond 'OK_LIVE' ;;
    esac ;;
  *) respond 'OK_LIVE' ;;
esac
if [ "$wcode" = 1 ]; then printf '%s' "$code"; fi
`;

function fakeJenkins(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jadmin-live-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const bin = path.join(d, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'curl'), FAKE_CURL.replace(/\r\n/g, '\n'));
  fs.chmodSync(path.join(bin, 'curl'), 0o755);
  // 假 curl 是 bash 脚本：日志路径要用正斜杠
  const log = path.join(d, 'curl.log').replace(/\\/g, '/');
  fs.writeFileSync(log, '');
  // 假 Jenkins 的 Job 表：createItem 之后才有条目（文件名 = Job 名）
  const jobsDir = `${log}.jobs`;
  fs.mkdirSync(jobsDir);
  const env = {
    ...process.env,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    FAKE_CURL_LOG: log,
    FAKE_CURL_JOBS: jobsDir,
    JENKINS_URL: 'http://jenkins.example.com',
    JENKINS_ADMIN_ENV_FILE: path.join(d, 'none.env'),
    JENKINS_ADMIN_USER: 'admin',
    JENKINS_ADMIN_TOKEN: 'tok',
    FAKE_CURL_SECRET: 'node-secret-0123456789abcdef',
    FAKE_CURL_TOKEN: 'token-11',
  };
  const run = (args, extraEnv = {}) => spawnSync('bash', [ADMIN, ...args], { encoding: 'utf8', env: { ...env, ...extraEnv } });
  // 每个请求的记录在 <日志>.<序号>.body 里（一行：序号、方法、URL、请求体，tab 分隔）
  const requests = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(n => {
    const [seq, method, url, ...rest] = fs.readFileSync(`${log}.${n}.body`, 'utf8').split('\t');
    return { n: Number(seq), method, url, body: rest.join('\t') };
  });
  return { d, run, requests };
}

test('nodes register --yes：默认建 EXCLUSIVE 节点，--allow-shared 才建 NORMAL；凭据经标准输入不进参数', (t) => {
  const j = fakeJenkins(t);
  let r = j.run(['nodes', 'register', '--name', 'build-1', '--label', 'build', '--remote-fs', 'C:/jenkins/agent', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  let reqs = j.requests();
  const groovy = reqs.find(q => q.url.endsWith('/scriptText'));
  assert.ok(groovy, '应向 /scriptText 发过请求');
  assert.match(groovy.body, /Node\.Mode\.EXCLUSIVE/);
  assert.doesNotMatch(groovy.body, /Node\.Mode\.NORMAL/);
  assert.match(groovy.body, /'C:\/jenkins\/agent'/);
  // 令牌只经 curl 的标准输入（-K -），不出现在任何参数或请求体里
  assert.ok(!reqs.some(q => (q.url + q.body).includes('tok')));
  r = j.run(['nodes', 'register', '--name', 'shared-1', '--label', 'build', '--allow-shared', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const shared = j.requests().filter(q => q.url.endsWith('/scriptText')).at(-1);
  assert.match(shared.body, /Node\.Mode\.NORMAL/);
});

test('jobs apply --yes：创建后提示首次运行 deploy 需先放行脚本签名；计划模式不提示', (t) => {
  const j = fakeJenkins(t);
  const proj = path.join(j.d, 'proj');
  fs.mkdirSync(path.join(proj, 'ci'), { recursive: true });
  fs.mkdirSync(path.join(proj, 'deploy'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'ci', 'Jenkinsfile'), "pipeline { agent any }");
  fs.writeFileSync(path.join(proj, 'deploy', 'project.json'), JSON.stringify({ project: 'demo', component: 'site', appType: 'linux-static', frameworkVersion: '2026.12.3', keepReleases: 10, frontendConfigMode: null, healthcheck: { url: 'http://site/', command: '', timeoutSeconds: 120, intervalSeconds: 5 } }, null, 2));
  fs.writeFileSync(path.join(proj, 'ci', 'release-manifest.json'), JSON.stringify({
    schemaVersion: 1, project: 'demo', repoLayout: 'trunk', projectSvnUrl: 'svn://host/demo', frameworkSvnUrl: 'svn://host/fw',
    svnCredentialsId: 'svn-readonly', defaultBranch: '/trunk',
    components: [{ component: 'site', componentDir: '', buildJenkinsfile: 'ci/Jenkinsfile', jobs: { build: 'demo-site-build', deploy: 'demo-site-deploy', rollback: 'demo-site-rollback' } }],
  }, null, 2));
  const mf = path.join(proj, 'ci', 'release-manifest.json');
  let r = j.run(['jobs', 'apply', '--manifest', mf]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /共 3 个 Job；加 --yes 才会写入/);
  assert.doesNotMatch(r.stdout, /脚本安全拒绝/, '计划模式还没创建 Job，不该提示下一步');
  r = j.run(['jobs', 'apply', '--manifest', mf, '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /已创建 Job：demo-site-deploy/);
  assert.equal(j.requests().filter(q => q.method === 'POST' && /createItem/.test(q.url)).length, 3);
  assert.match(r.stdout, /首次运行 deploy Job 会被脚本安全拒绝.*approvals approve --yes/);
});

test('nodes secret：只写进 --write-file 指定的文件（权限 600），stdout / stderr 里没有 secret；缺 --write-file、文件已存在、节点不存在都拒绝', (t) => {
  const j = fakeJenkins(t);
  const SECRET = 'node-secret-0123456789abcdef';
  let r = j.run(['nodes', 'secret', '--name', 'build-1']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /缺少 --write-file/);
  const out = path.join(j.d, 'build-1.secret');
  r = j.run(['nodes', 'secret', '--name', 'build-1', '--write-file', out]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(out, 'utf8').trim(), SECRET, 'secret 只落在文件里');
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET), '任何输出都不带 secret');
  assert.match(r.stdout, /节点 secret 已写入 .*权限 600；不回显/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(out).mode & 0o777, 0o600);
  // 文件已存在：不覆盖、不再取
  const before = j.requests().length;
  r = j.run(['nodes', 'secret', '--name', 'build-1', '--write-file', out]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /目标文件已存在/);
  assert.equal(j.requests().length, before, '文件已存在时不应再向 Jenkins 取 secret');
  assert.equal(fs.readFileSync(out, 'utf8').trim(), SECRET);
  // 节点不存在：报错、不建文件
  const other = path.join(j.d, 'nope.secret');
  r = j.run(['nodes', 'secret', '--name', 'nope', '--write-file', other], { FAKE_CURL_SECRET_MISSING: '1' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /节点不存在：nope/);
  assert.equal(fs.existsSync(other), false);
});

test('safe-restart 与 tokens create：不带 --yes 只出计划、不发请求、不建文件；带 --yes 才执行，令牌只落文件不回显', (t) => {
  const j = fakeJenkins(t);
  let r = j.run(['safe-restart']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /将请求 Jenkins 安全重启[\s\S]*加 --yes 才会执行/);
  assert.equal(j.requests().length, 0, '计划模式不发任何请求');
  r = j.run(['safe-restart', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(j.requests().some(q => q.method === 'POST' && q.url.endsWith('/safeRestart')));
  const file = path.join(j.d, 'rel-eng.env');
  const planned = j.requests().length;
  r = j.run(['tokens', 'create', '--user', 'rel-eng', '--write-file', file]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /加 --yes 才会执行/);
  assert.equal(j.requests().length, planned, '计划模式不发任何请求');
  assert.equal(fs.existsSync(file), false, '计划模式不写文件');
  r = j.run(['tokens', 'create', '--user', 'rel-eng', '--write-file', file, '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const content = fs.readFileSync(file, 'utf8');
  assert.match(content, /JENKINS_USER=rel-eng\nJENKINS_TOKEN=token-11/);
  assert.doesNotMatch(r.stdout + r.stderr, /token-11/, '令牌不出现在任何输出里');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // 令牌只写一次：不带 --force 再跑会被拒，文件内容不变
  const before = j.requests().length;
  r = j.run(['tokens', 'create', '--user', 'rel-eng', '--write-file', file, '--yes']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /令牌只写一次/);
  assert.equal(j.requests().length, before);
  assert.equal(fs.readFileSync(file, 'utf8'), content);
});

test('doctor：协议校验在任何请求之前——ftp:// 与漏写协议被拒且不发请求；http:// 非本机地址放行', (t) => {
  const j = fakeJenkins(t);
  const env = { JENKINS_URL: 'ftp://jenkins.example.com' };
  let r = spawnSync('bash', [ADMIN, 'doctor'], { encoding: 'utf8', env: { ...process.env, PATH: `${path.join(j.d, 'bin')}${path.delimiter}${process.env.PATH}`, FAKE_CURL_LOG: path.join(j.d, 'curl.log'), JENKINS_ADMIN_ENV_FILE: path.join(j.d, 'none.env'), JENKINS_ADMIN_USER: 'admin', JENKINS_ADMIN_TOKEN: 'tok', ...env } });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /FAIL JENKINS_URL 必须是 http:\/\/ 或 https:\/\/ 地址：ftp:\/\/jenkins\.example\.com/);
  assert.equal(j.requests().length, 0, '协议不对时不应发出任何带令牌的请求');
  r = spawnSync('bash', [ADMIN, 'doctor'], { encoding: 'utf8', env: { ...process.env, PATH: `${path.join(j.d, 'bin')}${path.delimiter}${process.env.PATH}`, FAKE_CURL_LOG: path.join(j.d, 'curl.log'), JENKINS_ADMIN_ENV_FILE: path.join(j.d, 'none.env'), JENKINS_ADMIN_USER: 'admin', JENKINS_ADMIN_TOKEN: 'tok', JENKINS_URL: 'jenkins.example.com' } });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /FAIL JENKINS_URL 必须是 http:\/\/ 或 https:\/\/ 地址/);
  assert.equal(j.requests().length, 0);
  // 没有凭据：也在主流程里拦——只报一次「缺少…；未发出任何请求」，不像以前那样带着空凭据把请求发出去再报「认证失败（HTTP ）」
  const base = { ...process.env, PATH: `${path.join(j.d, 'bin')}${path.delimiter}${process.env.PATH}`, FAKE_CURL_LOG: path.join(j.d, 'curl.log').replace(/\\/g, '/'), FAKE_CURL_JOBS: `${path.join(j.d, 'curl.log').replace(/\\/g, '/')}.jobs`, JENKINS_ADMIN_ENV_FILE: path.join(j.d, 'none.env'), JENKINS_URL: 'http://jenkins.example.com' };
  r = spawnSync('bash', [ADMIN, 'doctor'], { encoding: 'utf8', env: { ...base, JENKINS_ADMIN_USER: '', JENKINS_ADMIN_TOKEN: '' } });
  assert.equal(r.status, 1);
  const lines = (r.stdout + r.stderr).trim().split('\n');
  assert.equal(lines.length, 1, '只报一条：' + JSON.stringify(lines));
  assert.match(lines[0], /FAIL 缺少 JENKINS_ADMIN_USER \/ JENKINS_ADMIN_TOKEN.*未发出任何请求/);
  assert.equal(j.requests().length, 0, '没有凭据时不应发出任何请求');
});
