import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJenkinsfileParams, buildScmJobXml, buildInlineJobXml, opsJobXmls, projectJobXmls, pipelineSvnUrlOf, componentAppType } from './job-config.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = path.resolve(__dirname, '..');

test('parseJenkinsfileParams：string / choice / boolean 都能解析并保持顺序', () => {
  const text = `properties([parameters([\n  string(name: 'PROJECT', defaultValue: '', description: '项目名（小写）'),\n  choice(name: 'ENV', choices: ['test', 'prod'], description: '目标环境'),\n  booleanParam(name: 'SKIP_TEST_GATE', defaultValue: false, description: '跳过门槛')\n])])`;
  const p = parseJenkinsfileParams(text);
  assert.deepEqual(p.map(x => x.name), ['PROJECT', 'ENV', 'SKIP_TEST_GATE']);
  assert.deepEqual(p[1].choices, ['test', 'prod']);
  assert.equal(p[1].type, 'choice');
  assert.equal(p[2].type, 'boolean');
  assert.equal(p[2].defaultValue, false);
});

test('parseJenkinsfileParams：解析框架 deploy/rollback 模板参数', () => {
  const deploy = parseJenkinsfileParams(fs.readFileSync(path.join(SKILL_DIR, 'assets/framework/pipelines/deploy.Jenkinsfile'), 'utf8'));
  assert.deepEqual(deploy.map(p => p.name), ['PROJECT', 'COMPONENT', 'ENV', 'BUILD_NUMBER', 'TARGETS', 'REMARK', 'SKIP_TEST_GATE']);
  const rollback = parseJenkinsfileParams(fs.readFileSync(path.join(SKILL_DIR, 'assets/framework/pipelines/rollback.Jenkinsfile'), 'utf8'));
  assert.deepEqual(rollback.map(p => p.name), ['PROJECT', 'COMPONENT', 'ENV', 'BUILD_NUMBER', 'REASON']);
});

test('buildScmJobXml / buildInlineJobXml：参数、SCM、scriptPath、CopyArtifact 授权、转义', () => {
  const xml = buildScmJobXml({
    description: 'demo <site>', params: parseJenkinsfileParams(`string(name: 'BRANCH', defaultValue: '/trunk', description: '分支')`),
    scmRemote: 'svn://lab/demo/trunk', credentialsId: 'svn-readonly', scriptPath: 'ci/Jenkinsfile',
    copyArtifactPermissions: ['demo-site-deploy'],
  });
  assert.ok(xml.includes('<flow-definition>'));
  assert.ok(xml.includes('<remote>svn://lab/demo/trunk</remote>'));
  assert.ok(xml.includes('<scriptPath>ci/Jenkinsfile</scriptPath>'));
  assert.ok(xml.includes('<projectNameList>'));
  assert.ok(xml.includes('<string>demo-site-deploy</string>'));
  assert.ok(xml.includes('demo &lt;site&gt;'));
  assert.ok(xml.includes('<name>BRANCH</name>'));
  const inline = buildInlineJobXml({ description: 'ops', params: [], script: "echo 'hi'" });
  assert.ok(inline.includes('<script>echo &apos;hi&apos;</script>'));
  assert.ok(inline.includes('CpsFlowDefinition'));
});

test('opsJobXmls / projectJobXmls：生成 4 个运维 Job 与 3 个项目 Job，默认分支/项目名回填', (t) => {
  const ops = opsJobXmls();
  assert.deepEqual(ops.map(j => j.name), ['ops-backup', 'ops-framework-install', 'ops-inspect', 'ops-inventory-put']);
  assert.ok(ops.find(j => j.name === 'ops-framework-install').xml.includes('<name>FRAMEWORK_VERSION</name>'));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jobcfg-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.mkdirSync(path.join(d, 'ci'), { recursive: true });
  fs.writeFileSync(path.join(d, 'ci/Jenkinsfile'), fs.readFileSync(path.join(SKILL_DIR, '../tool-deploy-standard/assets/templates/project/ci/Jenkinsfile'), 'utf8'));
  const manifest = {
    schemaVersion: 1, project: 'demo', repoLayout: 'trunk', projectSvnUrl: 'svn://lab/demo', frameworkSvnUrl: 'svn://lab/deploy-framework',
    svnCredentialsId: 'svn-readonly', defaultBranch: '/trunk',
    components: [{ component: 'site', componentDir: '', buildJenkinsfile: 'ci/Jenkinsfile', jobs: { build: 'demo-site-build', deploy: 'demo-site-deploy', rollback: 'demo-site-rollback' } }],
  };
  const jobs = projectJobXmls({ manifest, projectDir: d });
  assert.deepEqual(jobs.map(j => j.name), ['demo-site-build', 'demo-site-deploy', 'demo-site-rollback']);
  const build = jobs.find(j => j.kind === 'build');
  assert.ok(build.xml.includes('<defaultValue>/trunk</defaultValue>'));
  assert.ok(build.xml.includes('<string>demo-site-deploy</string>'));
  const deploy = jobs.find(j => j.kind === 'deploy');
  assert.ok(deploy.xml.includes('<defaultValue>demo</defaultValue>'));
  assert.ok(deploy.xml.includes('<defaultValue>site</defaultValue>'));
  // 旧 manifest 没有 pipelineSvnUrl：按 <frameworkSvnUrl>/trunk 取部署 Pipeline
  assert.ok(deploy.xml.includes('<remote>svn://lab/deploy-framework/trunk</remote>'));
  assert.ok(deploy.xml.includes('<scriptPath>pipelines/deploy.Jenkinsfile</scriptPath>'));
  const buildRemote = build.xml.match(/<remote>([^<]+)<\/remote>/)[1];
  assert.equal(buildRemote, 'svn://lab/demo/trunk');
  // 显式给了 pipelineSvnUrl 就以它为准（框架仓库布局不是 trunk + tags 时）
  const pinned = projectJobXmls({ manifest: { ...manifest, pipelineSvnUrl: 'svn://lab/deploy-framework/branches/stable' }, projectDir: d });
  assert.ok(pinned.find(j => j.kind === 'rollback').xml.includes('<remote>svn://lab/deploy-framework/branches/stable</remote>'));
  assert.equal(pipelineSvnUrlOf({ frameworkSvnUrl: 'svn://lab/fw/' }), 'svn://lab/fw/trunk');
});

test('小程序组件（miniapp-wechat）：只有 build 与 upload 两个 Job，构建产物只授权给 upload 拷贝', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jobcfg-mini-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.mkdirSync(path.join(d, 'ci'), { recursive: true });
  fs.mkdirSync(path.join(d, 'deploy'), { recursive: true });
  fs.writeFileSync(path.join(d, 'ci/Jenkinsfile'), fs.readFileSync(path.join(SKILL_DIR, '../tool-deploy-standard/assets/templates/project/ci/Jenkinsfile'), 'utf8'));
  fs.writeFileSync(path.join(d, 'deploy/project.json'), JSON.stringify({
    project: 'demo-miniapp', component: 'shop', appType: 'miniapp-wechat', frameworkVersion: '2026.12.2', miniapp: { appid: 'wx0123456789abcdef' },
  }));
  const manifest = {
    project: 'demo-miniapp', projectSvnUrl: 'svn://lab/demo-miniapp', frameworkSvnUrl: 'svn://lab/deploy-framework', defaultBranch: '/trunk',
    components: [{ component: 'shop', componentDir: '', buildJenkinsfile: 'ci/Jenkinsfile', jobs: { build: 'demo-miniapp-shop-build', upload: 'demo-miniapp-shop-upload' } }],
  };
  const jobs = projectJobXmls({ manifest, projectDir: d });
  assert.deepEqual(jobs.map(j => j.name), ['demo-miniapp-shop-build', 'demo-miniapp-shop-upload']);
  const build = jobs.find(j => j.kind === 'build');
  assert.ok(build.xml.includes('<string>demo-miniapp-shop-upload</string>'));
  assert.ok(!build.xml.includes('-deploy</string>'));
  const upload = jobs.find(j => j.kind === 'upload');
  assert.ok(upload.xml.includes('<scriptPath>pipelines/upload.Jenkinsfile</scriptPath>'));
  assert.ok(upload.xml.includes('<defaultValue>demo-miniapp</defaultValue>'));
  assert.ok(upload.xml.includes('<name>BUILD_NUMBER</name>'));
  // 没有 project.json 的旧组件仍按 build / deploy / rollback 处理
  assert.equal(componentAppType(d, 'missing'), null);
});
