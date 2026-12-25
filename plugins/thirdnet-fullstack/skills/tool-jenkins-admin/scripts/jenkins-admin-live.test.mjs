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
// 请求体（--data-urlencode name@file 的 @file 已展开）落到 <日志>.<序号>.body，响应体写到 -o 指定的文件
// 注意：这段是 JS 模板字符串，bash 里不要写 ${…} 形式的参数展开（会被 JS 当成插值）
const FAKE_CURL = String.raw`#!/usr/bin/env bash
LOG="$FAKE_CURL_LOG"
url=""; method="GET"; outfile=""; body=""; n=0
while [ $# -gt 0 ]; do
  case "$1" in
    -K) cat >/dev/null; shift 2 ;;           # -K -：认证配置走标准输入，丢掉（连同参数 - 一起）
    -o) outfile="$2"; shift 2 ;;
    -w|-D|-m) shift 2 ;;                     # 其余带值的选项：跳过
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
case "$url" in
  */job/*/api/json)
    # job_exists：只有被 createItem 创建过的 Job 才存在
    name="$(basename "$(dirname "$(dirname "$url")")")"
    if [ -f "$FAKE_CURL_JOBS/$name" ]; then [ -n "$outfile" ] && printf '{}' > "$outfile"; printf '200'
    else [ -n "$outfile" ] && printf '404' > "$outfile"; printf '404'; fi ;;
  */createItem*)
    name="$(printf '%s' "$url" | sed -n 's/.*[?&]name=\([^&]*\).*/\1/p')"
    : > "$FAKE_CURL_JOBS/$name"; [ -n "$outfile" ] && printf '' > "$outfile"; printf '200' ;;
  */whoAmI/api/json) [ -n "$outfile" ] && printf '{"name":"admin","anonymous":false}' > "$outfile"; printf '200' ;;
  *) [ -n "$outfile" ] && printf 'OK_LIVE' > "$outfile"; printf '200' ;;
esac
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
  };
  const run = args => spawnSync('bash', [ADMIN, ...args], { encoding: 'utf8', env });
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
