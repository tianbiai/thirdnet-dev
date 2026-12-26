import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(__dirname, 'jenkins.sh');
const AUTH = `Basic ${Buffer.from('rel-eng:tok').toString('base64')}`;

// 内置 mock Jenkins：只实现 jenkins.sh 用到的端点；行为由 state 控制，测试在两次调用之间改 state
async function startMock() {
  const state = {
    queueSeq: 10, buildSeq: { }, received: [], builds: {},
    // builds[job][n] = { building, result, input, console }
  };
  const nextBuild = job => { state.buildSeq[job] = (state.buildSeq[job] || 0) + 1; return state.buildSeq[job]; };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://mock');
    const send = (code, body, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', 'X-Jenkins': '2.541.3', ...headers }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    if (url.pathname === '/api/json') return send(200, {});
    if (url.pathname === '/whoAmI/api/json') {
      if (req.headers.authorization === AUTH) return send(200, { name: 'rel-eng', anonymous: false });
      return send(403, { name: 'anonymous', anonymous: true });
    }
    if (!req.headers.authorization) return send(403, {});
    let m;
    if (req.method === 'POST' && (m = /^\/job\/([^/]+)\/buildWithParameters$/.exec(url.pathname))) {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        if (m[1] === 'noparam') return send(400, '<h2>HTTP ERROR 400 noparam is not parameterized</h2>', { 'Content-Type': 'text/html' });
        const params = Object.fromEntries(new URLSearchParams(body));
        state.received.push({ job: m[1], params, endpoint: 'buildWithParameters' });
        const id = ++state.queueSeq;
        state.queue = { id, job: m[1], cancelled: m[1] === 'cancelled-job' };
        send(201, '', { Location: `http://127.0.0.1:${server.address().port}/queue/item/${id}/` });
      });
      return;
    }
    if (req.method === 'POST' && (m = /^\/job\/([^/]+)\/build$/.exec(url.pathname))) {
      state.received.push({ job: m[1], params: {}, endpoint: 'build' });
      const id = ++state.queueSeq;
      state.queue = { id, job: m[1] };
      return send(201, '', { Location: `http://127.0.0.1:${server.address().port}/queue/item/${id}/` });
    }
    if (req.method === 'GET' && (m = /^\/queue\/item\/(\d+)\/api\/json$/.exec(url.pathname))) {
      const q = state.queue;
      if (!q || String(q.id) !== m[1]) return send(404, {});
      if (q.cancelled) return send(200, { cancelled: true });
      if (!q.build) q.build = nextBuild(q.job);
      return send(200, { executable: { number: q.build }, cancelled: false });
    }
    if (req.method === 'GET' && (m = /^\/job\/([^/]+)\/(lastBuild|\d+)\/api\/json$/.exec(url.pathname))) {
      const job = m[1];
      const n = m[2] === 'lastBuild' ? state.buildSeq[job] : Number(m[2]);
      const b = state.builds[job] && state.builds[job][n];
      if (!b) return send(404, {});
      return send(200, { building: b.building, result: b.result, url: `http://127.0.0.1:${server.address().port}/job/${job}/${n}/`, displayName: `#${n} x`, number: n,
        actions: b.params ? [{ parameters: Object.entries(b.params).map(([name, value]) => ({ name, value })) }] : [] });
    }
    if (req.method === 'GET' && (m = /^\/job\/([^/]+)\/(\d+|lastBuild)\/input\/$/.exec(url.pathname))) {
      const job = m[1];
      const n = m[2] === 'lastBuild' ? state.buildSeq[job] : Number(m[2]);
      const b = state.builds[job] && state.builds[job][n];
      if (!b || !b.input) return send(404, {});
      return send(200, '<form method="post" name="f" action="abc123/submit" class="jenkins-form"><button name="proceed" value="Proceed"> Proceed</button></form>', { 'Content-Type': 'text/html' });
    }
    if (req.method === 'GET' && (m = /^\/job\/([^/]+)\/(\d+)\/consoleText$/.exec(url.pathname))) {
      const b = state.builds[m[1]] && state.builds[m[1]][Number(m[2])];
      if (!b) return send(404, {});
      return send(200, b.console || '', { 'Content-Type': 'text/plain' });
    }
    send(404, {});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, state, port: server.address().port };
}

const run = (script, args, env) => new Promise(resolve => {
  // 必须异步：spawnSync 会阻塞 node 事件循环，同进程里的 mock 服务就永远无法响应
  const child = spawn('bash', [script, ...args], { env });
  let stdout = '', stderr = '';
  child.stdout.on('data', c => { stdout += c; });
  child.stderr.on('data', c => { stderr += c; });
  child.on('close', status => resolve({ status, stdout, stderr }));
});
const tmpDir = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jrel-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('jenkins.sh：probe / trigger 计划模式与必填守卫 / 中文参数编码 / 无参 Job 走 /build', async t => {
  const { server, state, port } = await startMock();
  t.after(() => server.close());
  const d = tmpDir(t);
  const env = { ...process.env, JENKINS_URL: `http://127.0.0.1:${port}`, JENKINS_USER: 'rel-eng', JENKINS_TOKEN: 'tok', JENKINS_RELEASE_ENV_FILE: path.join(d, 'none.env'), JENKINS_RELEASE_POLL: '0.1' };
  const sh = (args, extra = {}) => run(SCRIPT, args, { ...env, ...extra });
  const deployArgs = ['trigger', '--job', 'demo-site-deploy', '--param', 'PROJECT=demo', '--param', 'COMPONENT=site', '--param', 'ENV=prod', '--param', 'BUILD_NUMBER=7', '--param', 'REMARK=正式发布：中文备注'];

  let r = await sh(['probe']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Jenkins 2\.541\.3.*发布账号 rel-eng 认证通过/);
  r = await sh(['probe'], { JENKINS_TOKEN: 'wrong' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /发布账号认证失败/);
  // 协议校验：内网 Jenkins 常用 HTTP，http:// 与 https:// 都放行（令牌明文的风险由使用方承担）；只拒写错的协议。
  // 校验在主流程里做：协议不对时只报一次错、退出 1，之后不再发任何请求（以前 die 困在 $(...) 子 shell 里，拦不住）
  r = await sh(['probe'], { JENKINS_URL: 'ftp://jenkins.example.com' });
  assert.equal(r.status, 1);
  const lines = r.stderr.trim().split('\n');
  assert.equal(lines.length, 2, '协议不对时只报原因与结论两行，不应带出后续请求的错误：' + JSON.stringify(r.stderr));
  assert.match(lines[0], /JENKINS_URL 必须是 http:\/\/ 或 https:\/\/ 地址：ftp:\/\/jenkins\.example\.com/);
  assert.match(lines[1], /未发出任何请求/);
  assert.doesNotMatch(r.stderr, /HTTPS|无法访问 Jenkins/);
  r = await sh(['trigger', '--job', 'demo-site-build', '--param', 'REVISION=5', '--param', 'REMARK=x', '--yes'], { JENKINS_URL: 'jenkins.example.com' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /必须是 http:\/\/ 或 https:\/\/ 地址/);
  assert.equal(state.received.length, 0);
  // 缺凭据同样是主流程里拦：只报一次，不带出「无法访问 Jenkins（HTTP ）」这种二次错误
  r = await sh(['probe'], { JENKINS_USER: '', JENKINS_TOKEN: '' });
  assert.equal(r.status, 1);
  const credLines = r.stderr.trim().split('\n');
  assert.equal(credLines.length, 2, JSON.stringify(r.stderr));
  assert.match(credLines[0], /缺少 JENKINS_USER \/ JENKINS_TOKEN/);
  assert.match(credLines[1], /未发出任何请求/);
  // 非回环的 http:// 地址不再被协议校验拦下。用 localhost 代替真实内网主机名：测试不依赖网络，
  // 且它与 mock 监听的 127.0.0.1 等价，能证明放行后请求照常完成
  r = await sh(['probe'], { JENKINS_URL: `http://localhost:${port}` });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // trigger 的计划模式不需要凭据，也不受协议校验影响（本来就不发请求）
  r = await sh(deployArgs, { JENKINS_URL: 'ftp://jenkins.example.com', JENKINS_USER: '', JENKINS_TOKEN: '' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /加 --yes 才会触发构建/);

  // 计划模式：只打印，不发请求
  r = await sh(deployArgs);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /加 --yes 才会触发构建/);
  assert.match(r.stdout, /REMARK=正式发布：中文备注/);
  assert.equal(state.received.length, 0);

  // 必填守卫：deploy Job 缺 PROJECT 等，即使 --yes 也不触发
  r = await sh(['trigger', '--job', 'demo-site-deploy', '--param', 'BUILD_NUMBER=7', '--yes']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /缺少必填参数： PROJECT COMPONENT ENV REMARK/);
  // 构建 Job 的备注可省（框架 2026.12.2 起留空不再失败）；小程序上传 Job 必须带 PROJECT / COMPONENT / ENV / BUILD_NUMBER
  r = await sh(['trigger', '--job', 'demo-site-build', '--param', 'REVISION=5']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /加 --yes 才会触发构建/);
  // 构建 Job 必须带 REVISION（不传会构建默认分支的 HEAD）：即使 --yes 也拒绝，不发请求
  r = await sh(['trigger', '--job', 'demo-site-build', '--param', 'REMARK=x', '--yes']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /缺少必填参数： REVISION/);
  r = await sh(['trigger', '--job', 'demo-miniapp-shop-upload', '--param', 'ENV=test', '--yes']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /缺少必填参数： PROJECT COMPONENT BUILD_NUMBER/);
  r = await sh(['trigger', '--job', 'demo-site-rollback', '--param', 'PROJECT=demo', '--param', 'COMPONENT=site', '--param', 'ENV=prod', '--param', 'BUILD_NUMBER=6', '--yes']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /REASON/);
  assert.equal(state.received.length, 0);

  // 触发：表单按 UTF-8 编码（Git Bash 下 curl.exe 的命令行参数会被转成 GBK，所以不能直接 --data-urlencode）
  r = await sh([...deployArgs, '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /已触发：demo-site-deploy 队列号 11/);
  assert.equal(state.received.length, 1);
  assert.equal(state.received[0].endpoint, 'buildWithParameters');
  assert.equal(state.received[0].params.REMARK, '正式发布：中文备注');
  assert.equal(state.received[0].params.PROJECT, 'demo');

  // 没有参数的 Job：2.541 对 buildWithParameters 报 400 "is not parameterized"，脚本改走 /build
  r = await sh(['trigger', '--job', 'ops-inspect', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(state.received[1].endpoint, 'build');
  assert.equal(state.received[1].job, 'ops-inspect');

  // build Job 不传 BRANCH 只提示，不算错
  r = await sh(['trigger', '--job', 'demo-site-build', '--param', 'REVISION=5', '--param', 'REMARK=x']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /未传 BRANCH/);
});

test('jenkins.sh：wait 成功 0 / 失败 2 / 挂起审批 10 / 超时 11；status、console、pending-input', async t => {
  const { server, state, port } = await startMock();
  t.after(() => server.close());
  const d = tmpDir(t);
  const env = { ...process.env, JENKINS_URL: `http://127.0.0.1:${port}`, JENKINS_USER: 'rel-eng', JENKINS_TOKEN: 'tok', JENKINS_RELEASE_ENV_FILE: path.join(d, 'none.env'), JENKINS_RELEASE_POLL: '0.1' };
  const sh = args => run(SCRIPT, args, env);
  const queueFor = (job, build) => { state.queue = { id: ++state.queueSeq, job, build, cancelled: job === 'cancelled-job' }; return state.queue.id; };

  state.builds.ok = { 1: { building: false, result: 'SUCCESS', console: 'line1\nline2\nline3', params: { REMARK: '备注' } } };
  let r = await sh(['wait', '--job', 'ok', '--build', '1']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Job ok #1 成功/);

  state.builds.bad = { 3: { building: false, result: 'FAILURE' } };
  r = await sh(['wait', '--job', 'bad', '--build', '3']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /结果：FAILURE/);

  state.builds.stuck = { 4: { building: true, result: null } };
  r = await sh(['wait', '--job', 'stuck', '--build', '4', '--timeout', '0']);
  assert.equal(r.status, 11);
  assert.match(r.stderr, /超时/);

  // 经队列号等：队列指向一个挂起在 input 的构建 → 10 并输出 pending-input 地址
  state.builds.approve = { 9: { building: true, result: null, input: true } };
  r = await sh(['wait', '--job', 'approve', '--queue', String(queueFor('approve', 9))]);
  assert.equal(r.status, 10, r.stdout + r.stderr);
  assert.match(r.stdout, /pending-input=http:\/\/127\.0\.0\.1:\d+\/job\/approve\/9\//);
  assert.match(r.stdout, /本工具不代点/);
  // 队列被取消 → 2
  r = await sh(['wait', '--job', 'cancelled-job', '--queue', String(queueFor('cancelled-job'))]);
  assert.equal(r.status, 2);

  r = await sh(['pending-input', '--job', 'approve', '--build', '9']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /有待审批输入/);
  r = await sh(['pending-input', '--job', 'approve']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /有待审批输入/);
  r = await sh(['pending-input', '--job', 'ok', '--build', '1']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /没有待审批输入/);

  r = await sh(['status', '--job', 'ok', '--build', '1']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /构建号：#1/);
  assert.match(r.stdout, /状态：SUCCESS/);
  assert.match(r.stdout, /参数：REMARK=备注/);
  r = await sh(['status', '--job', 'never']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /还没有构建记录/);

  r = await sh(['console', '--job', 'ok', '--build', '1', '--tail', '2']);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'line2\nline3');
  r = await sh(['console', '--job', 'ok', '--build', '1']);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'line1\nline2\nline3');

  r = await sh(['wait', '--job', 'ok']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /需要 --build 或 --queue/);
  r = await sh(['bogus']);
  assert.equal(r.status, 1);
  r = await sh(['help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /退出码：0 成功；1 用法\/连接错误；2 构建失败\/不稳定\/中止；10 挂起等待审批；11 等待超时/);
});
